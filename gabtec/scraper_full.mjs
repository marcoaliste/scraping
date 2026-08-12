/**
 * scraper_full.mjs — Scraping completo de gabtec.cl por categoría
 *
 * Itera cada categoría del selectClasif de forma independiente,
 * con checkpoint y reintentos, para no perder productos.
 *
 * Uso:
 *   node scraper_full.mjs                         # todas las categorías
 *   CLASIF=1 node scraper_full.mjs               # solo Amortiguadores
 *   CLASIF=1,6,8 node scraper_full.mjs           # varias categorías
 */

import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
for (const line of readFileSync(__dir + '/.env', 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

const EMAIL    = process.env.GABTEC_EMAIL;
const PASSWORD = process.env.GABTEC_PASSWORD;
const HEADLESS = process.env.HEADLESS !== 'false';
const OUTPUT   = __dir + '/output';
mkdirSync(OUTPUT, { recursive: true });

const fecha           = new Date().toISOString().split('T')[0];
const CHECKPOINT_FILE = `${OUTPUT}/checkpoint_full_${fecha}.json`;
const OUT_FILE        = `${OUTPUT}/gabtec_full_${fecha}.json`;
const RETRY_MAX       = 3;
const PAGE_DELAY      = 700;   // ms entre páginas

// Categorías del sitio (obtenidas del diagnóstico)
const CATEGORIAS = [
  { value: '5',  label: 'Acc. Portalones' },
  { value: '4',  label: 'Accesorios' },
  { value: '1',  label: 'Amortiguadores' },
  { value: '8',  label: 'Axial' },
  { value: '6',  label: 'Bandeja de suspension' },
  { value: '17', label: 'Bieletas' },
  { value: '18', label: 'Cazoleta' },
  { value: '2',  label: 'Convertidores' },
  { value: '14', label: 'Discos' },
  { value: '19', label: 'Fuelle y tope' },
  { value: '16', label: 'Liquido de frenos' },
  { value: '12', label: 'Pastillas' },
  { value: '13', label: 'Patines' },
  { value: '7',  label: 'Rotula' },
  { value: '15', label: 'Tambores' },
  { value: '9',  label: 'Terminal' },
];

// Filtrar categorías si se pasó CLASIF=1,6,8
const CLASIF_FILTER = process.env.CLASIF ? process.env.CLASIF.split(',') : null;
const categoriasAScrapear = CLASIF_FILTER
  ? CATEGORIAS.filter(c => CLASIF_FILTER.includes(c.value))
  : CATEGORIAS;

// ─── checkpoint ──────────────────────────────────────────────────────────────

function loadCheckpoint() {
  if (!existsSync(CHECKPOINT_FILE)) return { done: {}, products: {} };
  return JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf8'));
}

function saveCheckpoint(cp) {
  writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
}

// ─── parser texto de card ────────────────────────────────────────────────────

function parseCard(nombre, infoText, idFromHref, imagen) {
  const lines = infoText.split('\n').map(l => l.trim()).filter(Boolean);

  const get = (label) => {
    const line = lines.find(l => l.toLowerCase().startsWith(label.toLowerCase()));
    return line ? line.split(':').slice(1).join(':').trim() : '';
  };

  const aplicLine = lines.find(l => l.includes(' / ')) || '';
  const parts = aplicLine.split('/').map(s => s.trim());
  const marca    = parts[0] || '';
  const modelo   = (parts[1] || '').replace(/--/, '').trim();
  const anio     = parts[2] || '';
  const posicion = parts.slice(3).join('/').trim();

  const especificacion = get('Especificación');
  const precioRaw      = get('Precio');
  const precio         = precioRaw ? parseInt(precioRaw.replace(/[^0-9]/g, ''), 10) : null;
  const id             = idFromHref || get('ID');
  const codProveedor   = get('Cod.Prov');
  const stock          = get('Stock');

  return { nombre, marca, modelo, anio, posicion, especificacion, precio, id, codProveedor, stock, imagen };
}

// ─── extraer productos de la página ──────────────────────────────────────────

async function extraerProductos(page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll('.content-card')).map(card => {
      const links    = Array.from(card.querySelectorAll('a[href^="javascript:Busqueda"]'));
      const nombreLink = links.find(a => !a.querySelector('img'));
      const nombre   = nombreLink?.innerText?.trim() || '';
      const hrefRaw  = nombreLink?.getAttribute('href') || '';
      const idMatch  = hrefRaw.match(/BusquedaPorCaluga\('([^&']+)/);
      const id       = idMatch ? idMatch[1] : '';
      const img      = card.querySelector('img.card-img-top');
      const imagen   = img?.src || '';
      const infoText = card.innerText.trim();
      return { nombre, id, imagen, infoText };
    });
  });
}

// ─── login ───────────────────────────────────────────────────────────────────

async function login(page) {
  await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
  await page.fill('#txtEmail', EMAIL);
  await page.fill('#txtPassword', PASSWORD);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
    page.click('button[name="btnIngresar"]'),
  ]);
  await page.waitForTimeout(1500);
  if (!page.url().includes('unificado')) {
    await page.goto('https://www.gabtec.cl/unificado/', { waitUntil: 'networkidle' });
  }
}

// ─── scrapear una categoría ───────────────────────────────────────────────────

async function scrapearCategoria(page, clasif, label, cp) {
  console.log(`\n  ▶ [${clasif}] ${label}`);

  // Buscar con la categoría seleccionada
  await page.selectOption('#selectClasif', clasif);
  await page.waitForTimeout(300);

  let totalPaginas = 1;

  const paginP = page.waitForResponse(
    r => r.url().includes('paginacion.php'), { timeout: 20000 }
  ).then(async r => {
    const html = await r.text();
    const nums = [...html.matchAll(/irPaginaBusquedaIzq\((\d+)/g)].map(m => parseInt(m[1]));
    if (nums.length) totalPaginas = Math.max(...nums);
  }).catch(() => null);

  const bP = page.waitForResponse(
    r => r.url().includes('busqueda.php'), { timeout: 20000 }
  ).catch(() => null);

  await page.click('button[name="btnBuscaInzq"]');
  await bP;
  await paginP;
  await page.waitForTimeout(1000);

  console.log(`    Páginas: ${totalPaginas} (~${totalPaginas * 12} productos)`);

  // Páginas ya scrapeadas en este checkpoint
  const donePagesKey = `${clasif}`;
  const donePages = cp.done[donePagesKey] || [];
  const nuevos = [];
  let errores = 0;

  for (let pag = 1; pag <= totalPaginas; pag++) {
    if (donePages.includes(pag)) continue;

    let ok = false;
    for (let intento = 1; intento <= RETRY_MAX; intento++) {
      try {
        if (pag > 1) {
          const bP2 = page.waitForResponse(
            r => r.url().includes('busqueda.php'), { timeout: 15000 }
          ).catch(() => null);
          await page.evaluate((p) => irPaginaBusquedaIzq(p, 12, 0, '0', 0, 0, 0), pag);
          await bP2;
          await page.waitForTimeout(PAGE_DELAY);
        }

        const rawCards = await extraerProductos(page);
        rawCards.forEach(c => {
          if (!c.id) return;
          const prod = parseCard(c.nombre, c.infoText, c.id, c.imagen);
          if (prod.id && !cp.products[prod.id]) {
            cp.products[prod.id] = prod;
            nuevos.push(prod.id);
          }
        });

        donePages.push(pag);
        cp.done[donePagesKey] = donePages;
        ok = true;
        break;
      } catch (err) {
        if (intento === RETRY_MAX) {
          console.error(`    ✗ Pág ${pag} falló ${RETRY_MAX} veces: ${err.message}`);
          errores++;
        } else {
          await page.waitForTimeout(2000 * intento);
        }
      }
    }

    // Checkpoint cada 10 páginas
    if (pag % 10 === 0 || pag === totalPaginas) {
      saveCheckpoint(cp);
      const total = Object.keys(cp.products).length;
      process.stdout.write(`\r    Pág ${pag}/${totalPaginas} | +${nuevos.length} nuevos | total acum: ${total} | err: ${errores}  `);
    }
  }

  console.log(`\n    ✓ [${clasif}] ${label}: ${nuevos.length} nuevos, ${errores} errores`);
  return nuevos.length;
}

// ─── main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`Categorías a scrapear: ${categoriasAScrapear.map(c => `[${c.value}]${c.label}`).join(', ')}`);
  console.log(`Checkpoint: ${CHECKPOINT_FILE}`);
  console.log(`Salida    : ${OUT_FILE}\n`);

  const cp = loadCheckpoint();
  const productosIniciales = Object.keys(cp.products).length;
  console.log(`Productos en checkpoint: ${productosIniciales}`);

  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  try {
    await login(page);
    console.log('✓ Login OK');

    let totalNuevos = 0;
    for (const cat of categoriasAScrapear) {
      const nuevos = await scrapearCategoria(page, cat.value, cat.label, cp);
      totalNuevos += nuevos;
    }

    // Guardar JSON final
    const allProducts = Object.values(cp.products);
    writeFileSync(OUT_FILE, JSON.stringify(allProducts, null, 2));

    console.log(`\n═══ RESUMEN ═══`);
    console.log(`  Productos anteriores : ${productosIniciales}`);
    console.log(`  Productos nuevos     : ${totalNuevos}`);
    console.log(`  Total final          : ${allProducts.length}`);
    console.log(`  Archivo              : ${OUT_FILE}`);

  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error('Error fatal:', err); process.exit(1); });
