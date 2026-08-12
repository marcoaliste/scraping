import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

const requests = [];
page.on('request', req => {
  const url = req.url();
  if (!url.match(/\.(png|jpg|css|js|gif|ico|woff|svg)(\?|$)/)) {
    requests.push(`${req.method()} ${url.replace('https://ecommerce.emasa.cl/b2b/','')}`);
  }
});
page.on('response', async resp => {
  const url = resp.url();
  if (url.includes('emasa') && !url.match(/\.(png|jpg|css|js|gif|ico|woff|svg)(\?|$)/)) {
    try {
      const text = await resp.text();
      if (text.length < 5000 && (url.includes('jsp') || url.includes('ajax') || url.includes('json'))) {
        console.log(`RESP [${resp.status()}] ${url.replace('https://ecommerce.emasa.cl/b2b/','')} → ${text.substring(0,200)}`);
      }
    } catch {}
  }
});

await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
console.log('URL inicial:', page.url());

// Botón de RUBROS — ver qué carga
const rubrosBtn = await page.$('button[id*="rubro"], button:has-text("RUBRO"), select[id*="rubro"]');
console.log('Botón rubros encontrado:', !!rubrosBtn);

// Ver selects disponibles
const selects = await page.evaluate(() =>
  Array.from(document.querySelectorAll('select')).map(s => ({
    id: s.id, name: s.name, options: Array.from(s.options).map(o => ({ v: o.value, t: o.text.trim() })).slice(0,10)
  }))
);
console.log('\n=== Selects en la página ===');
selects.forEach(s => console.log(JSON.stringify(s)));

// Buscar sin login
console.log('\n=== Búsqueda "amortiguador" ===');
await page.fill('#txtGoogleo', 'amortiguador');
await Promise.all([
  page.waitForNavigation({ waitUntil: 'networkidle', timeout: 10000 }).catch(()=>null),
  page.click('#btnBusca'),
]);
await page.waitForTimeout(2000);
console.log('URL:', page.url());
const html = await page.content();
writeFileSync(__dir + '/output/emasa_busqueda.html', html);
await page.screenshot({ path: __dir + '/output/emasa_busqueda.png', fullPage: true });

console.log('\n=== Requests AJAX ===');
requests.forEach(r => console.log(' ', r));

await browser.close();
