/**
 * scraper_full.mjs — Scraping de gabtec.cl por categoría con checkpoint
 *
 * Por defecto solo raspa Amortiguadores (CLASIF=1).
 * Para otras combinaciones: CLASIF=1,18  o  CLASIF=all
 *
 * Uso:
 *   node scraper_full.mjs                   # solo Amortiguadores (default)
 *   CLASIF=1,18 node scraper_full.mjs       # Amortiguadores + Cazoletas
 *   CLASIF=all node scraper_full.mjs        # todas las categorías
 *   HEADLESS=false node scraper_full.mjs    # con browser visible
 */

import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
for (const line of readFileSync(join(__dir, '.env'), 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && !k.startsWith('#') && v.length) process.env[k.trim()] = v.join('=').trim();
}

const EMAIL    = process.env.GABTEC_EMAIL;
const PASSWORD = process.env.GABTEC_PASSWORD;
const HEADLESS = process.env.HEADLESS !== 'false';
const OUTPUT   = join(__dir, 'output');
mkdirSync(OUTPUT, { recursive: true });

const fecha           = new Date().toISOString().split('T')[0];
const CHECKPOINT_FILE = join(OUTPUT, `checkpoint_gabtec_${fecha}.json`);
const OUT_FILE        = join(OUTPUT, `gabtec_${fecha}.json`);
const RETRY_MAX       = 3;
const PAGE_DELAY      = 700;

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

// CLASIF=all → todas las categorías
// CLASIF=1,18 → solo esas
// sin CLASIF → default Amortiguadores (1)
const CLASIF_RAW = process.env.CLASIF;
const CLASIF_FILTER = CLASIF_RAW === 'all'
  ? null
  : CLASIF_RAW
    ? CLASIF_RAW.split(',').map(s => s.trim())
    : ['1'];

const categoriasAScrapear = CLASIF_FILTER
  ? CATEGORIAS.filter(c => CLASIF_FILTER.includes(c.value))
  : CATEGORIAS;

// ─── checkpoint ───────────────────────────────────────────────────────────────

function loadCheckpoint() {
  if (!existsSync(CHECKPOINT_FILE)) return { done: {}, products: {} };
  return JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf8'));
}

function saveCheckpoint(cp) {
  writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
}

// ─── parser de card ───────────────────────────────────────────────────────────

function parseCard(nombre, infoText, idFromHref, imagen) {
  const lines = infoText.split('\n').map(l => l.trim()).filter(Boolean);

  const get = (label) => {
    const line = lines.find(l => l.toLowerCase().startsWith(label.toLowerCase()));
    return line ? line.split(':').slice(1).join(':').trim() : '';
  };

  const aplicLine = lines.find(l => l.includes(' / ')) || '';
  const parts = aplicLine.split('/').map(s => s.trim());
  const marca    = parts[0] || '';
  const modelo   = parts.length >= 4
    ? parts.slice(1, -2).join(' / ').replace(/--/, '').trim()
    : (parts[1] || '').replace(/--/, '').trim();
  const anio     = parts.length >= 4 ? parts[parts.length - 2] : (parts[2] || '');
  const posicion = parts.length >= 4 ? parts[parts.length - 1] : '';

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

// ─── login ────────────────────────────────────────────────────────────────────

async function login(page) {
  await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });

  // Rellenar y enviar el formulario
  await page.fill('#txtEmail', EMAIL);
  await page.fill('#txtPassword', PASSWORD);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
    page.click('button[name="btnIngresar"]'),
  ]);
  await page.waitForTimeout(2000);
  console.log(`  Login URL final: ${page.url()}`);

  // Ver si hay mensaje de error en la página
  const mensajeError = await page.evaluate(() => {
    const alertEl = document.querySelector('.alert, .error, [class*="error"], [class*="alert"]');
    return alertEl?.innerText?.trim()?.slice(0, 200) ?? '';
  }).catch(() => '');
  if (mensajeError) console.log(`  Mensaje página: ${mensajeError}`);

  // Si no llegamos a /unificado, intentar navegar directamente
  if (!page.url().includes('unificado')) {
    await page.goto('https://www.gabtec.cl/unificado/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
  }

  // El formulario #txtEmail siempre está en DOM (modal oculto); verificar por logout
  const cerrarVisible = await page.isVisible('button:has-text("Cerrar Sesion"), a:has-text("Cerrar Sesion")').catch(() => false);
  const urlFinal = page.url();
  if (!cerrarVisible && !urlFinal.includes('unificado')) {
    console.warn(`  ⚠ Login podría haber fallado. URL: ${urlFinal}`);
  }
}

// ─── scrapear una categoría ───────────────────────────────────────────────────

async function scrapearCategoria(page, clasif, label, cp) {
  console.log(`\n  ▶ [${clasif}] ${label}`);

  // Resetear filtros de marca y año antes de seleccionar categoría
  await page.selectOption('#selectMarca', '0').catch(() => {});
  await page.selectOption('#selectAgno', '0').catch(() => {});
  await page.selectOption('#selectClasif', clasif);
  await page.waitForTimeout(300);

  let totalPaginas = 1;
  let paginationTail = null;

  const paginP = page.waitForResponse(
    r => r.url().includes('paginacion.php'), { timeout: 20000 }
  ).then(async r => {
    const html = await r.text();
    const calls = [...html.matchAll(/irPaginaBusquedaIzq\(([^)]*)\)/g)];
    const nums = calls.map(m => parseInt(m[1].split(',')[0].trim(), 10));
    if (nums.length) totalPaginas = Math.max(...nums);
    if (calls.length) {
      const args = calls[0][1].split(',').map(raw => {
        const value = raw.trim().replace(/^['"]|['"]$/g, '');
        return /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
      });
      paginationTail = args.slice(1);
    }
  }).catch(() => null);

  let busquedaRespuestaHtml = '';
  const bP = page.waitForResponse(
    r => r.url().includes('busqueda.php'), { timeout: 20000 }
  ).then(async r => {
    busquedaRespuestaHtml = await r.text().catch(() => '');
  }).catch(() => null);

  // Clickear el botón de búsqueda por aplicación (el primero dentro del form de aplicación)
  await page.locator('#selectClasif').locator('..').locator('..').locator('button[name="btnBuscaInzq"]').first().click().catch(async () => {
    // Fallback: click directo al primer btnBuscaInzq
    await page.click('button[name="btnBuscaInzq"]');
  });
  await bP;
  await paginP;

  // Diagnóstico de la respuesta de busqueda.php
  if (busquedaRespuestaHtml) {
    const tieneCards = busquedaRespuestaHtml.includes('content-card');
    const snippet = busquedaRespuestaHtml.slice(0, 300).replace(/\s+/g, ' ');
    console.log(`    busqueda.php → ${busquedaRespuestaHtml.length} bytes | content-card: ${tieneCards} | snippet: ${snippet}`);
  } else {
    console.warn('    ⚠ busqueda.php no respondió o fue interceptado antes de configurar el listener');
  }

  // Esperar a que el DOM renderice las tarjetas de producto
  await page.waitForSelector('.content-card', { timeout: 12000 }).catch(() => null);
  await page.waitForTimeout(500);

  console.log(`    Páginas: ${totalPaginas} (~${totalPaginas * 12} productos)`);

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
          if (!paginationTail) throw new Error('Gabtec no entregó argumentos de paginación');
          const bP2 = page.waitForResponse(
            r => r.url().includes('busqueda.php'), { timeout: 15000 }
          ).catch(() => null);
          await page.evaluate(
            ({ p, tail }) => irPaginaBusquedaIzq(p, ...tail),
            { p: pag, tail: paginationTail },
          );
          await bP2;
          await page.waitForSelector('.content-card', { timeout: 10000 }).catch(() => null);
          await page.waitForTimeout(PAGE_DELAY);
        }

        const rawCards = await extraerProductos(page);

        // Diagnóstico: si no hay tarjetas, loguear qué hay en el DOM
        if (rawCards.length === 0 && pag === 1) {
          const diagnostico = await page.evaluate(() => ({
            cards: document.querySelectorAll('.content-card').length,
            url: window.location.href,
            title: document.title,
            bodySnippet: document.body?.innerText?.slice(0, 200) ?? '',
          }));
          console.warn('\n    ⚠ Sin tarjetas. DOM:', JSON.stringify(diagnostico));
        }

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

    if (pag % 10 === 0 || pag === totalPaginas) {
      saveCheckpoint(cp);
      const total = Object.keys(cp.products).length;
      process.stdout.write(`\r    Pág ${pag}/${totalPaginas} | +${nuevos.length} nuevos | total: ${total} | err: ${errores}  `);
    }
  }

  console.log(`\n    ✓ [${clasif}] ${label}: ${nuevos.length} nuevos, ${errores} errores`);
  return nuevos.length;
}

// ─── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const categoriaLabels = categoriasAScrapear.map(c => `[${c.value}]${c.label}`).join(', ');
  console.log(`Categorías : ${categoriaLabels}`);
  console.log(`Checkpoint : ${CHECKPOINT_FILE}`);
  console.log(`Salida     : ${OUT_FILE}\n`);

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
