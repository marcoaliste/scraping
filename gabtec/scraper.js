import { chromium } from 'playwright';
import { readFileSync, mkdirSync, writeFileSync, appendFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
for (const line of readFileSync(join(__dir, '.env'), 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

const EMAIL    = process.env.GABTEC_EMAIL;
const PASSWORD = process.env.GABTEC_PASSWORD;
const HEADLESS = process.env.HEADLESS !== 'false';
const BASE     = 'https://www.gabtec.cl/unificado';
const OUTPUT   = join(__dir, 'output');
mkdirSync(OUTPUT, { recursive: true });

// ─── parser de texto de producto ────────────────────────────────────────────
function parseProductText(nombre, infoText, idFromHref) {
  const lines = infoText.split('\n').map(l => l.trim()).filter(Boolean);

  const get = (label) => {
    const line = lines.find(l => l.toLowerCase().startsWith(label.toLowerCase()));
    return line ? line.split(':').slice(1).join(':').trim() : '';
  };

  // Segunda línea tiene "Marca / Modelo -- / 2010-2020 / Posición"
  const aplicLine = lines.find(l => l.includes(' / ')) || '';
  const parts = aplicLine.split('/').map(s => s.trim());
  const marca    = parts[0] || '';
  const modelo   = parts.length >= 4
    ? parts.slice(1, -2).join(' / ').replace(/--/, '').trim()
    : (parts[1] || '').replace(/--/, '').trim();
  const anio     = parts.length >= 4 ? parts[parts.length - 2] : (parts[2] || '');
  const posicion = parts.length >= 4 ? parts[parts.length - 1] : '';

  const especificacion = get('Especificación');
  const precioRaw = get('Precio');
  const precio = precioRaw
    ? parseInt(precioRaw.replace(/[^0-9]/g, ''), 10)
    : null;
  const id          = idFromHref || get('ID');
  const codProveedor = get('Cod.Prov');
  const stock       = get('Stock');

  return { nombre, marca, modelo, anio, posicion, especificacion, precio, id, codProveedor, stock };
}

// ─── extraer productos de .content-card ─────────────────────────────────────
async function extraerProductos(page) {
  return page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.content-card'));
    return cards.map(card => {
      // Nombre: link dentro de div-aplicaciones-caluga (primer link de texto, no imagen)
      const links = Array.from(card.querySelectorAll('a[href^="javascript:Busqueda"]'));
      const nombreLink = links.find(a => !a.querySelector('img'));
      const nombre = nombreLink?.innerText?.trim() || '';

      // ID desde el href del link: BusquedaPorCaluga('76091-9&tipbus=caluga', ...)
      const hrefRaw = nombreLink?.getAttribute('href') || '';
      const idMatch = hrefRaw.match(/BusquedaPorCaluga\('([^&']+)/);
      const id = idMatch ? idMatch[1] : '';

      // Imagen
      const img = card.querySelector('img.card-img-top');
      const imagen = img?.src || '';

      // Texto completo del card (incluye aplicación, precio, ID, stock)
      const infoText = card.innerText.trim();

      return { nombre, id, imagen, infoText };
    });
  });
}

// ─── login ──────────────────────────────────────────────────────────────────
async function login(page) {
  console.log('[1/4] Login...');
  await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
  await page.fill('#txtEmail', EMAIL);
  await page.fill('#txtPassword', PASSWORD);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
    page.click('button[name="btnIngresar"]'),
  ]);
  await page.waitForTimeout(1500);
  if (!page.url().includes('unificado')) {
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  }
  console.log(`    ✓ ${page.url()}`);
}

// ─── búsqueda inicial + total de páginas ─────────────────────────────────────
async function busquedaInicial(page) {
  console.log('[2/4] Búsqueda inicial...');

  let totalPaginas = 1;

  // Interceptar paginacion.php para saber el total
  const paginacionPromise = page.waitForResponse(
    r => r.url().includes('paginacion.php'),
    { timeout: 20000 }
  ).then(async r => {
    const html = await r.text();
    // Extraer todos los números de irPaginaBusquedaIzq y tomar el máximo
    const nums = [...html.matchAll(/irPaginaBusquedaIzq\((\d+)/g)].map(m => parseInt(m[1], 10));
    if (nums.length > 0) totalPaginas = Math.max(...nums);
    return html;
  }).catch(() => null);

  // Hacer la búsqueda — el botón llama validaSession → AJAX a busqueda.php
  // NO forzamos form.submit() para quedarnos en /unificado/ donde irPaginaBusquedaIzq existe
  await page.selectOption('#selectClasif', '0');
  await page.selectOption('#selectMarca', '0').catch(() => {});
  await page.selectOption('#selectAgno', '0').catch(() => {});

  const busquedaPromise = page.waitForResponse(
    r => r.url().includes('busqueda.php'),
    { timeout: 20000 }
  ).catch(() => null);

  await page.click('button[name="btnBuscaInzq"]');
  await busquedaPromise;
  await page.waitForTimeout(2000); // esperar que el DOM se actualice

  await paginacionPromise;
  console.log(`    URL: ${page.url()} — Total páginas: ${totalPaginas} (~${totalPaginas * 12} productos)`);
  return totalPaginas;
}

// ─── scraping de todas las páginas ──────────────────────────────────────────
async function scrapearTodo(page, totalPaginas) {
  console.log(`[3/4] Scrapeando ${totalPaginas} páginas...`);

  const fecha   = new Date().toISOString().split('T')[0];
  const outFile = join(OUTPUT, `gabtec_${fecha}.json`);
  const seen    = new Set();
  let total     = 0;
  const allProducts = [];

  for (let pag = 1; pag <= totalPaginas; pag++) {
    try {
      // Para página 1 ya está cargada; para el resto llamar irPaginaBusquedaIzq
      if (pag > 1) {
        const busquedaPromise = page.waitForResponse(
          r => r.url().includes('busqueda.php'),
          { timeout: 15000 }
        ).catch(() => null);

        await page.evaluate((p) => irPaginaBusquedaIzq(p, 12, 0, '0', 0, 0, 0), pag);
        await busquedaPromise;
        await page.waitForTimeout(800);
      }

      const rawCards = await extraerProductos(page);
      const products = rawCards
        .map(c => parseProductText(c.nombre, c.infoText, c.id))
        .filter(p => p.id && !seen.has(p.id));

      products.forEach(p => {
        seen.add(p.id);
        allProducts.push({ ...p, imagen: rawCards.find(c => c.id === p.id)?.imagen || '' });
      });

      total += products.length;

      if (pag % 10 === 0 || pag === totalPaginas) {
        // Guardar progreso cada 10 páginas
        writeFileSync(outFile, JSON.stringify(allProducts, null, 2));
        process.stdout.write(`\r    Página ${pag}/${totalPaginas} — ${total} productos únicos`);
      }
    } catch (err) {
      console.error(`\n    ✗ Error página ${pag}: ${err.message}`);
    }
  }

  console.log(''); // newline
  return allProducts;
}

// ─── main ────────────────────────────────────────────────────────────────────
async function main() {
  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  try {
    await login(page);
    const totalPaginas = await busquedaInicial(page);
    const products = await scrapearTodo(page, totalPaginas);

    const fecha   = new Date().toISOString().split('T')[0];
    const outFile = join(OUTPUT, `gabtec_${fecha}.json`);
    writeFileSync(outFile, JSON.stringify(products, null, 2));

    console.log(`\n[4/4] ═══ RESUMEN ═══`);
    console.log(`  Total páginas   : ${totalPaginas}`);
    console.log(`  Productos únicos: ${products.length}`);
    console.log(`  Archivo         : ${outFile}`);

    console.log('\nMuestra (primeros 3):');
    products.slice(0, 3).forEach(p => console.log(' ', JSON.stringify(p)));

  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error('Error fatal:', err); process.exit(1); });
