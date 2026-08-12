/**
 * scraper.mjs — Scraping completo de ecommerce.emasa.cl
 *
 * Extrae todos los productos de cada familia del catálogo B2B.
 * Todos los datos están en el HTML (DataTables client-side) — no hay paginación AJAX.
 *
 * Uso:
 *   node scraper.mjs                         # todas las familias
 *   FAMILIA=19 node scraper.mjs              # solo SUSPENSION
 */

import { chromium } from 'playwright';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const __dir  = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/emasa';
const OUTPUT = join(__dir, 'output');
mkdirSync(OUTPUT, { recursive: true });

const RUT  = '77026684';
const USER = 'MarcoAliste';
const PASS = 'P71v4t3.$$';
const HEADLESS = process.env.HEADLESS !== 'false';

const fecha           = new Date().toISOString().split('T')[0];
const OUT_FILE        = join(OUTPUT, `emasa_${fecha}.json`);
const CHECKPOINT_FILE = join(OUTPUT, `checkpoint_emasa_${fecha}.json`);

// ─── Familias del catálogo ────────────────────────────────────────────────────
const FAMILIAS_ALL = [
  { id: '1F', nombre: 'ACCESORIOS' },
  { id: '12', nombre: 'BATERIAS' },
  { id: '17', nombre: 'CAR CARE' },
  { id: '14', nombre: 'DIESEL' },
  { id: '11', nombre: 'ELECTRICO' },
  { id: '50', nombre: 'ELECTROMOVILIDAD' },
  { id: '1L', nombre: 'ENERGY' },
  { id: '1C', nombre: 'EQUIPO DE TALLER' },
  { id: '1B', nombre: 'FILTROS' },
  { id: '1A', nombre: 'FRENOS' },
  { id: '1W', nombre: 'HERRAMIENTAS Y EQUIPOS' },
  { id: '1Q', nombre: 'ILUMINACION' },
  { id: '13', nombre: 'INYECCION Y ENCENDIDO' },
  { id: '1N', nombre: 'NEUMATICOS' },
  { id: '15', nombre: 'PLUMILLAS' },
  { id: '19', nombre: 'SUSPENSION' },
  { id: '1Y', nombre: 'TRANSMISIONES' },
  { id: '18', nombre: 'TRANSMISIONES Y EJES' },
];

const FAMILIA_FILTER = process.env.FAMILIA ? process.env.FAMILIA.split(',') : null;
const familias = FAMILIA_FILTER
  ? FAMILIAS_ALL.filter(f => FAMILIA_FILTER.includes(f.id))
  : FAMILIAS_ALL;

// ─── Checkpoint ───────────────────────────────────────────────────────────────
function loadCheckpoint() {
  if (!existsSync(CHECKPOINT_FILE)) return { done: [], products: {} };
  return JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf8'));
}
function saveCheckpoint(cp) {
  writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
}

// ─── Parser del nombre de producto ───────────────────────────────────────────
// Formato: "AMORTI [MARCA] [MODELO] [AÑOS?] [POSICION]"
// Ej: "AMORTI CHERY TIGGO 7/8 TRA", "AMORTI F150 15-20 4WD DEL", "FILTRO ACEITE TOYOTA COROLLA"

const POSICION_MAP = {
  'TRA': 'Trasero', 'TRAS': 'Trasero', 'TRASERO': 'Trasero',
  'DEL': 'Delantero', 'DELAN': 'Delantero', 'DELANTERO': 'Delantero',
  'DD': 'Delantero Derecho', 'DER': 'Derecho',
  'DI': 'Delantero Izquierdo', 'IZ': 'Izquierdo', 'IZQ': 'Izquierdo',
  'PORT': 'Portalón', 'PORTALON': 'Portalón',
};

const MARCAS_CONOCIDAS = [
  'TOYOTA','HONDA','HYUNDAI','KIA','NISSAN','FORD','CHEVROLET','SUZUKI',
  'MAZDA','MITSUBISHI','SUBARU','VOLKSWAGEN','BMW','MERCEDES','AUDI',
  'JEEP','RAM','DODGE','FIAT','RENAULT','PEUGEOT','CITROEN','OPEL',
  'CHERY','CHANGAN','BYD','GEELY','GREAT WALL','JAC','MAHINDRA',
  'ISUZU','DAIHATSU','DAEWOO','GMC','CHRYSLER','LAND ROVER','VOLVO',
  'F150','F250','F350', // Ford modelos sin marca explícita
];

function parsearNombre(nombre) {
  const n = nombre.trim().toUpperCase();
  const tokens = n.split(/\s+/);

  // Buscar posición al final
  let posicion = '';
  const lastTokens = tokens.slice(-2).join(' ');
  for (const [key, val] of Object.entries(POSICION_MAP)) {
    if (tokens[tokens.length - 1] === key || lastTokens.endsWith(key)) {
      posicion = val;
      break;
    }
  }

  // Detectar años: "15-20", "2015-2020", "19-24"
  const anioMatch = n.match(/\b(\d{2,4})-(\d{2,4})\b/);
  let anio = '';
  if (anioMatch) {
    const a1 = anioMatch[1].length === 2 ? '20' + anioMatch[1] : anioMatch[1];
    const a2 = anioMatch[2].length === 2 ? '20' + anioMatch[2] : anioMatch[2];
    anio = `${a1}-${a2}`;
  }

  return { posicion, anio, nombreCompleto: nombre.trim() };
}

function detectarPartType(nombre, familia) {
  const n = nombre.toUpperCase();
  if (familia === '19' || n.includes('AMORTI') || n.includes('SUSPENSION') || n.includes('CAZOLETA') || n.includes('BIELETA') || n.includes('ROTULA') || n.includes('TERMINAL') || n.includes('BANDEJA')) return 'SUSPENSION';
  if (familia === '1A' || n.includes('FRENO') || n.includes('PASTILLA') || n.includes('DISCO') || n.includes('TAMBOR') || n.includes('CALIPER')) return 'FRENOS';
  if (familia === '1B' || n.includes('FILTRO')) return 'FILTROS';
  if (familia === '12' || n.includes('BATERIA')) return 'BATERIAS';
  if (familia === '15' || n.includes('PLUMILLA') || n.includes('ESCOBILLA')) return 'PLUMILLAS';
  return familia;
}

// ─── Login ────────────────────────────────────────────────────────────────────
async function login(page) {
  await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
  await page.fill('#txtrut',  RUT);
  await page.fill('#txtuser', USER);
  await page.fill('#txtpass', PASS);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
    page.click('input[name="btnlogin"]'),
  ]);
  await page.waitForTimeout(1500);
  const ok = page.url().includes('buscador_googleo');
  console.log(ok ? '✓ Login OK' : `✗ Login fallido: ${page.url()}`);
  return ok;
}

// ─── Scrapear una familia ─────────────────────────────────────────────────────
async function scrapearFamilia(page, familia) {
  const url = `https://ecommerce.emasa.cl/b2b/resultado_busqueda.jsp?cod_familia=${familia.id}&nombreMarca=${encodeURIComponent(familia.nombre)}`;
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  // Cambiar pageLength a 10000 para que DataTables renderice todos en el DOM
  await page.evaluate(() => {
    try { $('#tblProd').DataTable().page.len(10000).draw(); } catch(e) {}
  });
  await page.waitForTimeout(1500);

  const productos = await page.evaluate((familiaId) => {
    const rows = Array.from(document.querySelectorAll('#tblProd tbody tr'));
    return rows.map(tr => {
      const tds = Array.from(tr.querySelectorAll('td'));

      // Nombre: primer td, limpiar el span OFERTA
      const nombreRaw = tds[0]?.innerText?.trim() || '';
      const nombre    = nombreRaw.replace(/\s*OFERTA\s*$/i, '').trim();
      const esOferta  = nombreRaw.toUpperCase().includes('OFERTA');

      // Glosa (descripción técnica adicional)
      const glosa = tds[1]?.innerText?.trim() || '';

      // ITEM: el link dentro del 3er td
      const itemLink = tds[2]?.querySelector('a');
      const item     = itemLink?.innerText?.trim() || tds[2]?.innerText?.trim() || '';
      const fichaUrl = itemLink?.getAttribute('data-src') || '';

      // Precio lista
      const precioListaRaw = tds[3]?.innerText?.trim() || '';
      const precioLista    = parseInt(precioListaRaw.replace(/[^0-9]/g, '')) || null;

      // Stock
      const stockText = tds[4]?.innerText?.trim() || '';

      return { nombre, glosa, item, precioLista, stockText, esOferta, fichaUrl, familiaId };
    }).filter(p => p.item && p.nombre);
  }, familia.id);

  return productos;
}

// ─── Obtener precio neto y stock del detalle ──────────────────────────────────
async function obtenerDetalle(page, item) {
  try {
    await page.goto(`https://ecommerce.emasa.cl/b2b/ficha_prod.jsp?codigo=${item}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);

    return await page.evaluate(() => {
      const text = document.body.innerText;
      // Precio neto
      const netoMatch = text.match(/\$[\s]*([\d.]+)\s*\nPRECIO NETO/i)
                     || text.match(/PRECIO NETO[^\d]*([\d.]+)/i);
      const precioNeto = netoMatch ? parseInt(netoMatch[1].replace(/[^0-9]/g,'')) : null;

      // Precio con IVA
      const ivaMatch   = text.match(/\$[\s]*([\d.]+)\s*\nPRECIO CON IVA/i)
                      || text.match(/PRECIO CON IVA[^\d]*([\d.]+)/i);
      const precioIva  = ivaMatch ? parseInt(ivaMatch[1].replace(/[^0-9]/g,'')) : null;

      // Stock
      const enStock    = text.includes('STOCK DISPONIBLE');

      // Unidad mínima
      const unidadMin  = text.match(/Unidad M[íi]nima\s+(\d+)/i)?.[1];

      // Imagen
      const img = document.querySelector('img[src*="imgprod"]:not([src*="no_image"]):not([src*="no_disponible"])');
      const imagen = img?.src || null;

      return { precioNeto, precioIva, enStock, unidadMinima: unidadMin ? parseInt(unidadMin) : null, imagen };
    });
  } catch {
    return { precioNeto: null, precioIva: null, enStock: false, unidadMinima: null, imagen: null };
  }
}

// ─── main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\nEmasa scraper — ${familias.length} familias`);
  console.log(`Salida: ${OUT_FILE}\n`);

  const cp = loadCheckpoint();
  const productosMap = cp.products;   // id → producto
  const familiasDone = new Set(cp.done);

  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  try {
    const loggedIn = await login(page);
    if (!loggedIn) { console.error('No se pudo hacer login'); process.exit(1); }

    // ── Paso 1: Scrapear listings de todas las familias ──────────────────────
    for (const familia of familias) {
      if (familiasDone.has(`listing_${familia.id}`)) {
        console.log(`  [${familia.id}] ${familia.nombre} — ya scrapeado, saltando`);
        continue;
      }

      process.stdout.write(`  [${familia.id}] ${familia.nombre}... `);
      try {
        const prods = await scrapearFamilia(page, familia);
        let nuevos = 0;
        prods.forEach(p => {
          if (!productosMap[p.item]) {
            const parsed = parsearNombre(p.nombre);
            productosMap[p.item] = {
              ...p,
              ...parsed,
              familia:   familia.nombre,
              familiaId: familia.id,
              partType:  detectarPartType(p.nombre, familia.id),
            };
            nuevos++;
          }
        });
        familiasDone.add(`listing_${familia.id}`);
        cp.done  = [...familiasDone];
        cp.products = productosMap;
        saveCheckpoint(cp);
        console.log(`${prods.length} productos (${nuevos} nuevos), total: ${Object.keys(productosMap).length}`);
      } catch (err) {
        console.error(`ERROR: ${err.message}`);
      }
    }

    const allItems = Object.keys(productosMap);
    console.log(`\nTotal productos únicos: ${allItems.length}`);

    // ── Paso 2: Obtener detalles (precio neto, stock, imagen) ────────────────
    const sinDetalle = allItems.filter(item => !productosMap[item].detalleOk);
    console.log(`Productos sin detalle: ${sinDetalle.length}`);

    if (sinDetalle.length > 0) {
      console.log('Obteniendo detalles...');
      let i = 0;
      for (const item of sinDetalle) {
        const detalle = await obtenerDetalle(page, item);
        productosMap[item] = { ...productosMap[item], ...detalle, detalleOk: true };
        i++;

        if (i % 50 === 0 || i === sinDetalle.length) {
          cp.products = productosMap;
          saveCheckpoint(cp);
          const pct = ((i / sinDetalle.length) * 100).toFixed(1);
          process.stdout.write(`\r  Detalles: ${i}/${sinDetalle.length} (${pct}%)   `);
        }
        await page.waitForTimeout(300);
      }
      console.log('');
    }

    // ── Guardar JSON final ───────────────────────────────────────────────────
    const resultado = Object.values(productosMap);
    writeFileSync(OUT_FILE, JSON.stringify(resultado, null, 2));

    console.log(`\n═══ RESUMEN ═══`);
    console.log(`  Total productos   : ${resultado.length}`);
    console.log(`  Con precio neto   : ${resultado.filter(p => p.precioNeto).length}`);
    console.log(`  Con stock         : ${resultado.filter(p => p.enStock).length}`);
    console.log(`  En oferta         : ${resultado.filter(p => p.esOferta).length}`);
    const porFamilia = {};
    resultado.forEach(p => { porFamilia[p.familia] = (porFamilia[p.familia] || 0) + 1; });
    console.log(`  Por familia:`);
    Object.entries(porFamilia).sort((a,b) => b[1]-a[1]).forEach(([k,v]) => console.log(`    ${k}: ${v}`));
    console.log(`\n  Archivo: ${OUT_FILE}`);
    console.log('\nMuestra (primeros 3):');
    resultado.slice(0,3).forEach(p => console.log(' ', JSON.stringify({ nombre: p.nombre, item: p.item, precioNeto: p.precioNeto, precioLista: p.precioLista, posicion: p.posicion, familia: p.familia, enStock: p.enStock })));

  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error('Error fatal:', err); process.exit(1); });
