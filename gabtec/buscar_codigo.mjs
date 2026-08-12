import { chromium } from 'playwright';
import { readFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
for (const line of readFileSync(__dir + '/.env', 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

const CODIGO = process.argv[2] ?? 'KB-4859';

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

// Login
await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
await page.fill('#txtEmail', process.env.GABTEC_EMAIL);
await page.fill('#txtPassword', process.env.GABTEC_PASSWORD);
await Promise.all([
  page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
  page.click('button[name="btnIngresar"]'),
]);
await page.waitForTimeout(1500);

// Búsqueda por código de proveedor usando el campo de búsqueda libre
await page.selectOption('#selectClasif', '0');
await page.waitForTimeout(500);

// Intentar el campo de búsqueda libre si existe
const inputSearch = await page.$('input[name="txtBuscar"], input[placeholder*="buscar"], input[placeholder*="código"], #txtBusqueda, #txtCodigo');
if (inputSearch) {
  await inputSearch.fill(CODIGO);
  console.log('Campo de búsqueda libre encontrado');
}

const resp = page.waitForResponse(r => r.url().includes('busqueda.php'), { timeout: 20000 }).catch(() => null);
await page.click('button[name="btnBuscaInzq"]');
await resp;
await page.waitForTimeout(2000);

const cards = await page.evaluate(() => {
  const results = [];
  document.querySelectorAll('.content-card').forEach(card => {
    const link = card.querySelector('a[href^="javascript:Busqueda"]');
    const id = link?.getAttribute('href')?.match(/BusquedaPorCaluga\('([^&']+)/)?.[1] ?? '';
    results.push({
      id,
      nombre: link?.innerText?.trim() ?? '',
      texto: card.innerText?.trim().substring(0, 300) ?? '',
    });
  });
  return results;
});

console.log(`\nBuscando: ${CODIGO}`);
console.log(`Cards encontradas: ${cards.length}`);

// Buscar el código en los resultados
const match = cards.filter(c => c.texto.includes(CODIGO));
if (match.length) {
  console.log('\n✓ ENCONTRADO:');
  match.forEach(c => console.log(JSON.stringify(c, null, 2)));
} else {
  console.log('\n✗ No aparece en búsqueda general');
  console.log('Primeros 3 cards:');
  cards.slice(0,3).forEach(c => console.log(' ', c.id, '|', c.nombre, '|', c.texto.substring(0,80)));
}

// Buscar también en la barra de búsqueda específica por código proveedor
const htmlPage = await page.content();
const hasField = htmlPage.includes('txtCodProv') || htmlPage.includes('codProveedor') || htmlPage.includes('Cod.Prov');
console.log('\nFormulario tiene campo Cod.Prov:', hasField);

await browser.close();
