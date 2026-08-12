import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
const RUT = '77026684', USER = 'MarcoAliste', PASS = 'P71v4t3.$$';

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

// Capturar TODOS los requests y responses
const calls = [];
page.on('request', req => {
  if (!req.url().match(/\.(png|jpg|css|gif|ico|woff|svg)(\?|$)/) && !req.url().includes('google') && !req.url().includes('analytics')) {
    calls.push({ type: 'REQ', method: req.method(), url: req.url().replace('https://ecommerce.emasa.cl/b2b/',''), postData: req.postData()?.substring(0,200) });
  }
});
page.on('response', async resp => {
  const url = resp.url();
  if (!url.match(/\.(png|jpg|css|gif|ico|woff|svg)(\?|$)/) && !url.includes('google') && !url.includes('analytics') && url.includes('emasa')) {
    try {
      const text = await resp.text();
      calls.push({ type: 'RES', status: resp.status(), url: url.replace('https://ecommerce.emasa.cl/b2b/',''), size: text.length, body: text.substring(0,400) });
    } catch {}
  }
});

// Login
await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
await page.fill('#txtrut', RUT); await page.fill('#txtuser', USER); await page.fill('#txtpass', PASS);
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(()=>{}), page.click('input[name="btnlogin"]')]);
await page.waitForTimeout(2000);
calls.length = 0; // reset después del login

// Buscar amortiguador
console.log('Ejecutando búsqueda...');
await page.fill('#txtGoogleo', 'amortiguador');
await page.click('#btnBusca');
await page.waitForTimeout(3000);

// Ver todos los calls
console.log('\n=== Network calls tras búsqueda ===');
calls.forEach(c => {
  if (c.type === 'REQ') console.log(`  → ${c.method} ${c.url}${c.postData ? ' | POST: ' + c.postData : ''}`);
  else console.log(`  ← [${c.status}] ${c.url} (${c.size}b) | ${c.body.substring(0,200)}`);
});

// Estado del DOM después de la búsqueda
await page.screenshot({ path: __dir + '/output/emasa_ajax_result.png', fullPage: true });
const domInfo = await page.evaluate(() => {
  const body = document.body.innerText;
  return {
    url: location.href,
    bodyLength: body.length,
    hasTable: !!document.querySelector('table'),
    tableRows: document.querySelectorAll('tr').length,
    someText: body.substring(0, 500),
  };
});
console.log('\nDOM estado:', JSON.stringify(domInfo, null, 2));

await browser.close();
