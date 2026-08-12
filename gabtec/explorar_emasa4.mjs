import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
const RUT = '77026684', USER = 'MarcoAliste', PASS = 'P71v4t3.$$';

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

// Login
await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
await page.fill('#txtrut', RUT); await page.fill('#txtuser', USER); await page.fill('#txtpass', PASS);
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(()=>{}), page.click('input[name="btnlogin"]')]);
await page.waitForTimeout(1500);
console.log('Logueado en:', page.url());

// 1. Explorar Rubros - hacer clic en el dropdown de rubros
const ajaxResults = {};
page.on('response', async resp => {
  const url = resp.url();
  if (url.includes('emasa') && !url.match(/\.(png|jpg|css|js|gif|ico|woff)(\?|$)/)) {
    try { ajaxResults[url.replace('https://ecommerce.emasa.cl/b2b/','')] = (await resp.text()).substring(0,500); } catch {}
  }
});

// Buscar amortiguadores via texto libre
console.log('\n--- Buscando "amortiguador" ---');
await page.fill('#txtGoogleo', 'amortiguador');
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle', timeout: 10000 }).catch(()=>null), page.click('#btnBusca')]);
await page.waitForTimeout(2000);
console.log('URL resultado:', page.url());
await page.screenshot({ path: __dir + '/output/emasa_resultado.png', fullPage: true });

// Analizar el HTML del resultado
const resultInfo = await page.evaluate(() => {
  // Buscar filas de productos o cards
  const rows = document.querySelectorAll('tr, [class*="product"], [class*="resultado"], [class*="item"]');
  const headers = Array.from(document.querySelectorAll('th')).map(th => th.innerText.trim());
  const firstRows = Array.from(rows).slice(0,5).map(r => r.innerText?.trim().substring(0,200));
  const totalText = document.body.innerText.match(/(\d+)\s*(resultado|producto|registro)/i);
  const paginacion = Array.from(document.querySelectorAll('[class*="pagi"] a, [class*="page"] a')).map(a => ({ text: a.innerText?.trim(), href: a.href }));
  return { headers, firstRows: firstRows.filter(Boolean), totalText: totalText?.[0], paginacion, url: location.href };
});
console.log('\nHeaders tabla:', resultInfo.headers);
console.log('Total:', resultInfo.totalText);
console.log('Paginación:', resultInfo.paginacion);
console.log('Primeras filas:', resultInfo.firstRows.slice(0,2));

// Guardar HTML resultado
writeFileSync(__dir + '/output/emasa_resultado.html', await page.content());

// 2. Ver detalle de un producto
const primerProductoLink = await page.$('a[href*="detalle"], a[href*="producto"], table a, .resultado a');
if (primerProductoLink) {
  const href = await primerProductoLink.getAttribute('href');
  console.log('\nLink primer producto:', href);
  await page.goto('https://ecommerce.emasa.cl/b2b/' + href, { waitUntil: 'networkidle' }).catch(()=>{});
  await page.screenshot({ path: __dir + '/output/emasa_detalle.png', fullPage: true });
  writeFileSync(__dir + '/output/emasa_detalle.html', await page.content());
}

console.log('\n=== AJAX calls ===');
Object.entries(ajaxResults).forEach(([k,v]) => console.log(` ${k}: ${v.substring(0,150)}`));

await browser.close();
