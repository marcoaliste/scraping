import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
for (const line of readFileSync(__dir + '/.env', 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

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

// 1. Ver todas las opciones de selectClasif
const clasifOptions = await page.evaluate(() =>
  Array.from(document.querySelectorAll('#selectClasif option')).map(o => ({
    value: o.value,
    text:  o.innerText.trim(),
  }))
);
console.log('=== Opciones de selectClasif ===');
clasifOptions.forEach(o => console.log(` ${o.value}: ${o.text}`));

// 2. Para cada categoría, contar cuántos productos tiene (vía paginacion.php)
console.log('\n=== Productos por categoría ===');
const resultados = [];

for (const opt of clasifOptions) {
  await page.selectOption('#selectClasif', opt.value);
  await page.waitForTimeout(300);

  let totalPags = 0;
  const paginP = page.waitForResponse(
    r => r.url().includes('paginacion.php'), { timeout: 15000 }
  ).then(async r => {
    const html = await r.text();
    const nums = [...html.matchAll(/irPaginaBusquedaIzq\((\d+)/g)].map(m => parseInt(m[1]));
    totalPags = nums.length ? Math.max(...nums) : 1;
  }).catch(() => null);

  const bP = page.waitForResponse(
    r => r.url().includes('busqueda.php'), { timeout: 15000 }
  ).catch(() => null);

  await page.click('button[name="btnBuscaInzq"]');
  await bP;
  await paginP;
  await page.waitForTimeout(800);

  // Contar cards en página 1
  const cardsP1 = await page.evaluate(() =>
    document.querySelectorAll('.content-card').length
  );

  const estimado = totalPags > 1 ? `${totalPags} págs (~${totalPags * 12} prods)` : `1 pág (${cardsP1} prods)`;
  console.log(` [${opt.value}] ${opt.text.padEnd(30)} → ${estimado}`);
  resultados.push({ value: opt.value, text: opt.text, pages: totalPags, estimatedProducts: totalPags * 12 });
}

writeFileSync(__dir + '/output/categorias_gabtec.json', JSON.stringify(resultados, null, 2));
console.log('\nGuardado en output/categorias_gabtec.json');
await browser.close();
