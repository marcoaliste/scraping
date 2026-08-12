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

await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
await page.fill('#txtEmail', process.env.GABTEC_EMAIL);
await page.fill('#txtPassword', process.env.GABTEC_PASSWORD);
await Promise.all([
  page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
  page.click('button[name="btnIngresar"]'),
]);
await page.waitForTimeout(1500);

console.log(`\nBuscando "${CODIGO}" con #txtRefCruzada...`);

// Buscar por código de referencia
await page.fill('#txtRefCruzada', CODIGO);

const resp = page.waitForResponse(r => r.url().includes('busqueda.php'), { timeout: 20000 }).catch(() => null);
const r = await resp; // esperar primero que se intercepte
await page.click('button[name="btnBuscaInzq"]');
const resp2 = await page.waitForResponse(r => r.url().includes('busqueda.php'), { timeout: 20000 }).catch(() => null);
await page.waitForTimeout(2000);

const cards = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.content-card')).map(card => {
    const link = card.querySelector('a[href^="javascript:Busqueda"]');
    const id = link?.getAttribute('href')?.match(/BusquedaPorCaluga\('([^&']+)/)?.[1] ?? '';
    return { id, nombre: link?.innerText?.trim() ?? '', texto: card.innerText?.trim() ?? '' };
  })
);

console.log(`Cards encontradas: ${cards.length}`);
cards.forEach(c => {
  console.log(`\n  ID: ${c.id}`);
  console.log(`  Nombre: ${c.nombre}`);
  console.log(`  Texto: ${c.texto.substring(0, 200)}`);
});

// También probar con txtTextoLibre2
if (cards.length === 0) {
  console.log(`\nIntentando con #txtTextoLibre2...`);
  await page.fill('#txtTextoLibre2', CODIGO);
  const r3 = page.waitForResponse(r => r.url().includes('busqueda.php'), { timeout: 20000 }).catch(() => null);
  await page.click('button[name="btnBuscaInzq"]');
  await r3;
  await page.waitForTimeout(2000);
  const cards2 = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.content-card')).map(card => {
      const link = card.querySelector('a[href^="javascript:Busqueda"]');
      const id = link?.getAttribute('href')?.match(/BusquedaPorCaluga\('([^&']+)/)?.[1] ?? '';
      return { id, nombre: link?.innerText?.trim() ?? '', texto: card.innerText?.trim() ?? '' };
    })
  );
  console.log(`Cards con txtTextoLibre2: ${cards2.length}`);
  cards2.forEach(c => {
    console.log(`\n  ID: ${c.id} | Nombre: ${c.nombre}`);
    console.log(`  ${c.texto.substring(0, 150)}`);
  });
}

await browser.close();
