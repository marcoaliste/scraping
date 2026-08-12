// Scrape un producto por ID y guarda un JSON compatible con el import script
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
for (const line of readFileSync(__dir + '/.env', 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

const PRODUCT_ID = process.argv[2];
if (!PRODUCT_ID) { console.error('Uso: node scrape_uno.mjs <ID>  Ej: node scrape_uno.mjs 70007-K'); process.exit(1); }

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
await page.fill('#txtEmail', process.env.GABTEC_EMAIL);
await page.fill('#txtPassword', process.env.GABTEC_PASSWORD);
await Promise.all([
  page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
  page.click('button[name="btnIngresar"]'),
]);
await page.waitForTimeout(1500);

await page.selectOption('#selectClasif', '0');
const r0 = page.waitForResponse(x => x.url().includes('busqueda.php'), { timeout: 20000 }).catch(() => null);
await page.click('button[name="btnBuscaInzq"]');
await r0;
await page.waitForTimeout(2000);

// Cargar detalle
await page.evaluate((id) => BusquedaPorCaluga(`${id}&tipbus=caluga`, 1, 12, 0, '0', 0,0,0,0,0,'busIzqui'), PRODUCT_ID);
await page.waitForFunction(
  (id) => Array.from(document.querySelectorAll('#Calugasproductos .letraGris')).some(el => el.innerText.trim() === `ID ${id}`),
  PRODUCT_ID, { timeout: 12000 }
).catch(() => null);

const data = await page.evaluate(() => {
  const container = document.querySelector('#Calugasproductos');
  const grays = container ? Array.from(container.querySelectorAll('.letraGris')) : [];
  const priceEl = container?.querySelector('.letraRoja b');
  const nameEl  = container?.querySelector('.letraAzul h6');
  const imgEl   = container?.querySelector('img.d-block, img.img-fluid');

  // Extraer cod proveedor (el .letraGris que no es ID ni Stock)
  const codEl = grays.find(e => {
    const t = e.innerText.trim();
    return t && !t.startsWith('ID ') && !t.startsWith('Stock:');
  });
  const stockEl = grays.find(e => e.innerText.trim().startsWith('Stock:'));

  const priceRaw = priceEl?.innerText?.replace(/[^0-9]/g,'') ?? '0';

  // Aplicaciones desde #home
  const aplicaciones = Array.from(document.querySelectorAll('#home table tbody tr')).map(tr => {
    const tds = [...tr.querySelectorAll('td')];
    return { marca: tds[0]?.innerText?.trim(), modelo: tds[1]?.innerText?.trim(),
             posicion: tds[2]?.innerText?.trim(), anioInicio: tds[3]?.innerText?.trim(), anioTermino: tds[4]?.innerText?.trim() };
  }).filter(a => a.marca);

  // Ficha técnica
  const fichaEl   = document.querySelector('.letraPlomaOscura');
  const fichaTabla = [...(fichaEl?.querySelectorAll('tr') || [])].map(tr => {
    const tds = [...tr.querySelectorAll('td')];
    return tds.length >= 2 ? [tds[0].innerText.trim(), tds[1].innerText.trim()] : null;
  }).filter(Boolean);
  const fichaTecnica = fichaTabla.length
    ? Object.fromEntries(fichaTabla)
    : (fichaEl?.innerText?.trim() || null);

  const oem = [...document.querySelectorAll('#contact table tbody tr')]
    .map(tr => [...tr.querySelectorAll('td')][1]?.innerText?.trim()).filter(Boolean);

  return {
    nombre:        nameEl?.innerText?.trim() ?? '',
    precio:        parseInt(priceRaw) || 0,
    codProveedor:  codEl?.innerText?.trim() ?? '',
    stock:         stockEl?.innerText?.replace('Stock:', '').trim() ?? '',
    imagen:        imgEl?.src ?? '',
    especificacion: 'Gas',
    aplicaciones,
    fichaTecnica,
    oem,
  };
});

await browser.close();

if (!data.nombre) { console.error('No se encontró el producto en gabtec'); process.exit(1); }

// Formato listing (compatible con import script)
const listing = [{
  nombre: data.nombre, marca: data.aplicaciones[0]?.marca ?? '',
  modelo: data.aplicaciones[0]?.modelo ?? '',
  anio: data.aplicaciones[0] ? `${data.aplicaciones[0].anioInicio}-${data.aplicaciones[0].anioTermino}` : '',
  posicion: data.aplicaciones[0]?.posicion ?? '',
  especificacion: data.especificacion,
  precio: data.precio, id: PRODUCT_ID,
  codProveedor: data.codProveedor, stock: data.stock, imagen: data.imagen,
}];

// Formato detalles (compatible con import script)
const detalles = [{
  id: PRODUCT_ID,
  aplicaciones: data.aplicaciones,
  fichaTecnica: data.fichaTecnica,
  oem: data.oem,
  refCruzada: [],
}];

const outListing = `output/single_${PRODUCT_ID.replace(/[^a-z0-9]/gi,'_')}_listing.json`;
const outDetail  = `output/single_${PRODUCT_ID.replace(/[^a-z0-9]/gi,'_')}_detail.json`;
writeFileSync(outListing, JSON.stringify(listing, null, 2));
writeFileSync(outDetail,  JSON.stringify(detalles, null, 2));

console.log(`✓ ${data.nombre}`);
console.log(`  CodProv: ${data.codProveedor} | Precio: $${data.precio} | Stock: ${data.stock}`);
console.log(`  Aplicaciones: ${data.aplicaciones.length} | OEM: ${data.oem.length}`);
console.log(`  Listing : ${outListing}`);
console.log(`  Detalles: ${outDetail}`);
