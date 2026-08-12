import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
for (const line of readFileSync(__dir + '/.env', 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

const CODIGO = process.argv[2] ?? 'KB-4859';

const browser = await chromium.launch({ headless: false });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
await page.fill('#txtEmail', process.env.GABTEC_EMAIL);
await page.fill('#txtPassword', process.env.GABTEC_PASSWORD);
await Promise.all([
  page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
  page.click('button[name="btnIngresar"]'),
]);
await page.waitForTimeout(1500);

// Inspeccionar todos los inputs del formulario
const inputs = await page.evaluate(() =>
  Array.from(document.querySelectorAll('input, select, textarea')).map(el => ({
    tag: el.tagName,
    id: el.id,
    name: el.getAttribute('name'),
    placeholder: el.getAttribute('placeholder'),
    type: el.getAttribute('type'),
    value: el.value?.substring(0, 30),
  }))
);

console.log('=== Campos del formulario en /unificado/ ===');
inputs.forEach(i => console.log(JSON.stringify(i)));

// Guardar HTML completo para inspección
const html = await page.content();
writeFileSync('output/unificado_form.html', html);
console.log('\nHTML guardado en output/unificado_form.html');

// Buscar en el HTML qué hay cerca de "Cod.Prov" o "proveedor"
const lines = html.split('\n');
const matches = lines.filter(l => l.toLowerCase().includes('codprov') || l.toLowerCase().includes('cod.prov') || l.toLowerCase().includes('proveedor'));
console.log('\nLíneas con "CodProv/proveedor":');
matches.forEach(l => console.log(' ', l.trim().substring(0,120)));

await browser.close();
