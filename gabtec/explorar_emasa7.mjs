import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
const RUT = '77026684', USER = 'MarcoAliste', PASS = 'P71v4t3.$$';

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

const calls = [];
page.on('request', req => {
  const u = req.url();
  if (u.includes('emasa') && !u.match(/\.(png|jpg|css|gif|ico|woff|svg|js)(\?|$)/)) {
    calls.push({ type:'REQ', method: req.method(), url: u.replace('https://ecommerce.emasa.cl/b2b/',''), post: req.postData() });
  }
});
page.on('response', async resp => {
  const u = resp.url();
  if (u.includes('emasa') && !u.match(/\.(png|jpg|css|gif|ico|woff|svg|js)(\?|$)/)) {
    try {
      const body = await resp.text();
      calls.push({ type:'RES', status: resp.status(), url: u.replace('https://ecommerce.emasa.cl/b2b/',''), size: body.length, body: body.substring(0,600) });
    } catch {}
  }
});

await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
await page.fill('#txtrut', RUT); await page.fill('#txtuser', USER); await page.fill('#txtpass', PASS);
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(()=>{}), page.click('input[name="btnlogin"]')]);
await page.waitForTimeout(1500);
calls.length = 0;

// Cargar resultados de SUSPENSION
await page.goto('https://ecommerce.emasa.cl/b2b/resultado_busqueda.jsp?cod_familia=19&nombreMarca=SUSPENSION', { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);
calls.length = 0; // limpiar tras cargar la página inicial

console.log('Haciendo clic en "Siguiente"...');
await page.click('#tblProd_next a');
await page.waitForTimeout(3000);

console.log('\n=== Requests al hacer clic en Siguiente ===');
calls.forEach(c => {
  if (c.type === 'REQ') console.log(`  → ${c.method} ${c.url}${c.post ? ' | ' + c.post.substring(0,200) : ''}`);
  else console.log(`  ← [${c.status}] ${c.url} (${c.size}b)\n    ${c.body.substring(0,300)}`);
});

// Ver cuántas filas ahora
const rowCount = await page.evaluate(() => document.querySelectorAll('#tblProd tbody tr').length);
const firstCells = await page.evaluate(() =>
  Array.from(document.querySelectorAll('#tblProd tbody tr')).slice(0,3).map(tr =>
    Array.from(tr.querySelectorAll('td')).map(td => td.innerText.trim().substring(0,60))
  )
);
console.log('\nFilas en DOM después de clic:', rowCount);
console.log('Primeras filas de página 2:', JSON.stringify(firstCells.slice(0,3)));

await browser.close();
