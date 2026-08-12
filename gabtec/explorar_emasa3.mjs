import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';

const RUT    = '77026684';
const USER   = 'MarcoAliste';
const PASS   = 'P71v4t3.$$';

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

const ajaxCalls = [];
page.on('response', async resp => {
  const url = resp.url();
  if (url.includes('emasa') && !url.match(/\.(png|jpg|css|js|gif|ico|woff|svg|gtm)(\?|$)/)) {
    try {
      const text = await resp.text();
      ajaxCalls.push({ status: resp.status(), url: url.replace('https://ecommerce.emasa.cl/b2b/',''), size: text.length, preview: text.substring(0,300) });
    } catch {}
  }
});

// Login
await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
await page.fill('#txtrut',  RUT);
await page.fill('#txtuser', USER);
await page.fill('#txtpass', PASS);
await Promise.all([
  page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
  page.click('input[name="btnlogin"]'),
]);
await page.waitForTimeout(2000);

console.log('URL post-login:', page.url());
await page.screenshot({ path: __dir + '/output/emasa_logged.png', fullPage: true });

// Guardar HTML
const html = await page.content();
writeFileSync(__dir + '/output/emasa_logged.html', html);

// Ver selects/dropdowns disponibles
const selects = await page.evaluate(() =>
  Array.from(document.querySelectorAll('select')).map(s => ({
    id: s.id, name: s.name,
    options: Array.from(s.options).map(o => ({ v: o.value, t: o.text.trim() })).filter(o => o.t).slice(0, 20)
  }))
);
console.log('\n=== Selects disponibles tras login ===');
selects.forEach(s => { console.log(`\n[${s.id || s.name}]`); s.options.forEach(o => console.log(`  ${o.v}: ${o.t}`)); });

// Ver links de categorías/rubros
const links = await page.evaluate(() =>
  Array.from(document.querySelectorAll('a[href], button')).map(el => ({
    text: el.innerText?.trim().substring(0,60),
    href: el.getAttribute('href'),
    onclick: el.getAttribute('onclick')?.substring(0,80),
  })).filter(l => l.text && l.text.length > 1 && !l.text.includes('Toggle'))
    .slice(0, 60)
);
console.log('\n=== Links disponibles ===');
links.forEach(l => console.log(JSON.stringify(l)));

// Requests AJAX
console.log('\n=== AJAX calls ===');
ajaxCalls.forEach(a => console.log(` [${a.status}] ${a.url} (${a.size}b)`));

await browser.close();
