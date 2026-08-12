import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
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
const OUTPUT   = join(__dir, 'output');
mkdirSync(OUTPUT, { recursive: true });

const WORKERS         = parseInt(process.env.WORKERS || '3', 10);
const BATCH           = 50;
const DELAY_MS        = 200;
const LIMIT           = process.env.LIMIT ? parseInt(process.env.LIMIT, 10) : null;
const INPUT_FILE      = process.env.INPUT_FILE || join(OUTPUT, 'gabtec_2026-05-30.json');
const CHECKPOINT_FILE = join(OUTPUT, 'checkpoint_detalles.json');
const fecha           = new Date().toISOString().split('T')[0];
const OUT_FILE        = join(OUTPUT, `gabtec_detalles_${fecha}.json`);
const UA              = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// ─── helpers ────────────────────────────────────────────────────────────────

function cargarCheckpoint() {
  if (!existsSync(CHECKPOINT_FILE)) return { done: new Set(), results: [] };
  const raw = JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf8'));
  return { done: new Set(raw.done), results: raw.results };
}

function guardarCheckpoint(done, results) {
  writeFileSync(CHECKPOINT_FILE, JSON.stringify({ done: [...done], results }, null, 2));
}

// Construye la aplicación desde los datos del listing (ya existentes en el JSON base)
function aplicacionDesdeListado(prod) {
  if (!prod.marca) return [];
  const match = prod.anio ? prod.anio.match(/^(\d{4})-(\d{4})$/) : null;
  return [{
    marca:       prod.marca,
    modelo:      prod.modelo || '',
    posicion:    prod.posicion || '',
    anioInicio:  match ? match[1] : prod.anio || '',
    anioTermino: match ? match[2] : prod.anio || '',
  }];
}

// ─── login ───────────────────────────────────────────────────────────────────

async function login(page, workerIdx) {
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
  console.log(`  [W${workerIdx}] Login OK: ${page.url()}`);
}

// ─── búsqueda inicial (carga el JS de BusquedaPorCaluga en la página) ────────

async function busquedaInicial(page, workerIdx) {
  await page.selectOption('#selectClasif', '0');
  const resp = page.waitForResponse(
    r => r.url().includes('busqueda.php'), { timeout: 20000 }
  ).catch(() => null);
  await page.click('button[name="btnBuscaInzq"]');
  await resp;
  await page.waitForTimeout(2000);
  console.log(`  [W${workerIdx}] Búsqueda inicial OK`);
}

// ─── cargar detalle ───────────────────────────────────────────────────────────

async function cargarDetalle(page, productId) {
  await page.evaluate((id) => {
    BusquedaPorCaluga(`${id}&tipbus=caluga`, 1, 12, 0, '0', 0, 0, 0, 0, 0, 'busIzqui');
  }, productId);

  // Esperar que el detalle de ESTE producto esté en el DOM:
  // el ID aparece como "ID 76091-9" (sin ":") en el span .letraGris del detalle,
  // distinto al listado que usa "ID: 76091-9" (con ":").
  await page.waitForFunction(
    (id) => Array.from(document.querySelectorAll('#Calugasproductos .letraGris'))
                 .some(el => el.innerText.trim() === `ID ${id}`),
    productId,
    { timeout: 12000 }
  ).catch(() => null);
}

// ─── parsear detalle: solo ficha técnica, OEM y ref cruzada ──────────────────
// Las aplicaciones vienen del listing (ya las tenemos); el detalle las confirma
// y puede tener más (Otras Aplicaciones).

async function parsearDetalle(page, listadoAplic) {
  return page.evaluate((listadoAplic) => {
    // Aplicaciones desde el detalle (puede tener más que el listado)
    const detalleRows = Array.from(
      document.querySelectorAll('#home table tbody tr')
    ).map(tr => {
      const tds = Array.from(tr.querySelectorAll('td'));
      return {
        marca:       tds[0]?.innerText?.trim() || '',
        modelo:      tds[1]?.innerText?.trim() || '',
        posicion:    tds[2]?.innerText?.trim() || '',
        anioInicio:  tds[3]?.innerText?.trim() || '',
        anioTermino: tds[4]?.innerText?.trim() || '',
      };
    }).filter(a => a.marca || a.modelo);

    // Si el detalle tiene más aplicaciones que el listado → usar detalle.
    // Si el detalle está vacío → usar datos del listado (ya los tenemos).
    const aplicaciones = detalleRows.length > 0 ? detalleRows : listadoAplic;

    // Ficha técnica
    const fichaEl = document.querySelector('.letraPlomaOscura');
    const fichaTabla = Array.from(fichaEl?.querySelectorAll('tr') || []).map(tr => {
      const tds = Array.from(tr.querySelectorAll('td'));
      return tds.length >= 2 ? { clave: tds[0].innerText.trim(), valor: tds[1].innerText.trim() } : null;
    }).filter(Boolean);
    const fichaTecnica = fichaTabla.length > 0
      ? Object.fromEntries(fichaTabla.map(({ clave, valor }) => [clave, valor]))
      : (fichaEl?.innerText?.trim() || null);

    // OEM
    const oem = Array.from(document.querySelectorAll('#contact table tbody tr'))
      .map(tr => Array.from(tr.querySelectorAll('td'))[1]?.innerText?.trim())
      .filter(Boolean);

    // Ref Cruzada
    const refCruzada = Array.from(document.querySelectorAll('#cruzada table tbody tr'))
      .map(tr => {
        const tds = Array.from(tr.querySelectorAll('td'));
        return { importadora: tds[0]?.innerText?.trim() || '', refCruzada: tds[1]?.innerText?.trim() || '' };
      }).filter(r => r.importadora || r.refCruzada);

    return { aplicaciones, fichaTecnica, oem, refCruzada };
  }, listadoAplic);
}

// ─── worker ──────────────────────────────────────────────────────────────────

async function worker(browser, chunk, workerIdx, shared) {
  const ctx  = await browser.newContext({ userAgent: UA });
  const page = await ctx.newPage();

  try {
    await login(page, workerIdx);
    await busquedaInicial(page, workerIdx);

    for (let i = 0; i < chunk.length; i++) {
      const prod = chunk[i];
      const listadoAplic = aplicacionDesdeListado(prod);

      try {
        await cargarDetalle(page, prod.id);
        const detalle = await parsearDetalle(page, listadoAplic);
        shared.results.push({ id: prod.id, ...detalle });
        shared.done.add(prod.id);
      } catch (err) {
        shared.errores++;
        shared.results.push({
          id: prod.id, error: err.message,
          aplicaciones: listadoAplic, fichaTecnica: null, oem: [], refCruzada: [],
        });
        shared.done.add(prod.id);
      }

      shared.counter++;

      if (shared.counter % BATCH === 0) {
        guardarCheckpoint(shared.done, shared.results);
      }

      if (i < chunk.length - 1) await page.waitForTimeout(DELAY_MS);
    }
  } finally {
    await ctx.close();
  }
}

// ─── main ────────────────────────────────────────────────────────────────────

async function main() {
  const productos = JSON.parse(readFileSync(INPUT_FILE, 'utf8'));
  const total     = productos.length;

  const { done, results } = cargarCheckpoint();
  let pendientes = productos.filter(p => !done.has(p.id));
  if (LIMIT) pendientes = pendientes.slice(0, LIMIT);

  console.log(`\nScraping detalles — ${WORKERS} workers paralelos`);
  console.log(`  Total     : ${total}`);
  console.log(`  Procesados: ${done.size}`);
  console.log(`  Pendientes: ${pendientes.length}`);
  console.log(`  Salida    : ${OUT_FILE}\n`);

  if (pendientes.length === 0) {
    console.log('✓ Todos los productos ya procesados.');
    writeFileSync(OUT_FILE, JSON.stringify(results, null, 2));
    return;
  }

  // Estado compartido entre workers (Node.js es single-threaded: sin race conditions)
  const shared = { done, results, counter: 0, errores: 0 };

  // Dividir pendientes en chunks por worker
  const chunkSize = Math.ceil(pendientes.length / WORKERS);
  const chunks    = Array.from({ length: WORKERS }, (_, i) =>
    pendientes.slice(i * chunkSize, (i + 1) * chunkSize)
  ).filter(c => c.length > 0);

  const browser   = await chromium.launch({ headless: HEADLESS });
  const startTime = Date.now();

  // Monitor de progreso (cada 3s)
  const monitor = setInterval(() => {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
    const rate    = shared.counter > 0
      ? (shared.counter / ((Date.now() - startTime) / 1000)).toFixed(2)
      : '?';
    const eta     = shared.counter > 0
      ? Math.round((pendientes.length - shared.counter) / (shared.counter / ((Date.now() - startTime) / 1000)))
      : '?';
    const pct     = ((shared.counter / pendientes.length) * 100).toFixed(1);
    process.stdout.write(
      `\r  [${shared.counter}/${pendientes.length}] ${pct}% | ${elapsed}s | ${rate} prod/s | ETA ${eta}s | errores: ${shared.errores}   `
    );
  }, 3000);

  try {
    await Promise.all(chunks.map((chunk, idx) => worker(browser, chunk, idx + 1, shared)));
  } finally {
    clearInterval(monitor);
    await browser.close();
  }

  // Guardar checkpoint y archivo final
  guardarCheckpoint(shared.done, shared.results);
  writeFileSync(OUT_FILE, JSON.stringify(shared.results, null, 2));

  console.log('\n');
  console.log(`═══ RESUMEN ═══`);
  console.log(`  Productos : ${shared.done.size}`);
  console.log(`  Con aplic : ${shared.results.filter(r => r.aplicaciones?.length > 0).length}`);
  console.log(`  Con ficha : ${shared.results.filter(r => r.fichaTecnica && (typeof r.fichaTecnica === 'object' ? Object.keys(r.fichaTecnica).length > 0 : r.fichaTecnica.length > 0)).length}`);
  console.log(`  Con OEM   : ${shared.results.filter(r => r.oem?.length > 0).length}`);
  console.log(`  Errores   : ${shared.errores}`);
  console.log(`  Archivo   : ${OUT_FILE}`);
  console.log('\nMuestra (primeros 3):');
  shared.results.slice(0, 3).forEach(r => console.log(' ', JSON.stringify(r)));
}

main().catch(err => { console.error('Error fatal:', err); process.exit(1); });
