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

// Navegar directo a resultados de SUSPENSION
console.log('Navegando a SUSPENSION (familia 19)...');
await page.goto('https://ecommerce.emasa.cl/b2b/resultado_busqueda.jsp?cod_familia=19&nombreMarca=SUSPENSION', { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);
await page.screenshot({ path: __dir + '/output/emasa_suspension.png', fullPage: true });
const html1 = await page.content();
writeFileSync(__dir + '/output/emasa_suspension.html', html1);
console.log('URL:', page.url());

// Analizar la tabla de resultados
const resultados = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('table tbody tr, .producto, .item-resultado'));
  const headers = Array.from(document.querySelectorAll('table thead th, table thead td')).map(th => th.innerText.trim());
  const total = document.body.innerText.match(/(\d+)\s*(resultado|total|registro|producto)/i);
  const pagination = Array.from(document.querySelectorAll('[class*="pagi"] a, .pagination a, a[href*="pagina"], a[href*="page"]'))
    .map(a => ({ text: a.innerText.trim(), href: a.href }));
  const firstRows = rows.slice(0,3).map(r => ({
    cells: Array.from(r.querySelectorAll('td')).map(td => td.innerText.trim().substring(0,80)),
    links: Array.from(r.querySelectorAll('a')).map(a => ({ text: a.innerText.trim().substring(0,40), href: a.getAttribute('href') }))
  }));
  return { headers, total: total?.[0], pagination: pagination.slice(0,10), firstRows, rowCount: rows.length };
});

console.log('\nHeaders:', resultados.headers);
console.log('Total:', resultados.total);
console.log('Filas:', resultados.rowCount);
console.log('Paginación:', JSON.stringify(resultados.pagination));
console.log('\nPrimeras filas:');
resultados.firstRows.forEach((r, i) => {
  console.log(`  [${i}] cells: ${JSON.stringify(r.cells)}`);
  console.log(`       links: ${JSON.stringify(r.links)}`);
});

// Ver un producto en detalle
if (resultados.firstRows[0]?.links.length > 0) {
  const firstLink = resultados.firstRows[0].links.find(l => l.href);
  if (firstLink?.href) {
    console.log('\nNavegando al detalle:', firstLink.href);
    await page.goto(firstLink.href.startsWith('http') ? firstLink.href : 'https://ecommerce.emasa.cl/b2b/' + firstLink.href, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
    await page.screenshot({ path: __dir + '/output/emasa_detalle_prod.png', fullPage: true });
    writeFileSync(__dir + '/output/emasa_detalle_prod.html', await page.content());
    const detalle = await page.evaluate(() => ({
      url: location.href,
      title: document.title,
      text: document.body.innerText.substring(0, 800),
    }));
    console.log('Detalle producto:', JSON.stringify(detalle, null, 2));
  }
}

await browser.close();
