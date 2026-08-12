import { chromium } from 'playwright';
import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
for (const line of readFileSync(join(__dir, '.env'), 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}
mkdirSync(join(__dir, 'output'), { recursive: true });

async function main() {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' });
  const page = await context.newPage();

  // Login
  await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
  await page.fill('#txtEmail', process.env.GABTEC_EMAIL);
  await page.fill('#txtPassword', process.env.GABTEC_PASSWORD);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
    page.click('button[name="btnIngresar"]'),
  ]);
  await page.waitForTimeout(1500);

  // Buscar todos
  await page.selectOption('#selectClasif', '0');
  await page.click('button[name="btnBuscaInzq"]');
  await page.waitForTimeout(3000);
  if (!page.url().includes('busqueda')) {
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle', timeout: 20000 }).catch(() => {}),
      page.evaluate(() => document.getElementById('form1').submit()),
    ]);
  }
  await page.waitForTimeout(2000);

  // Volcar HTML de la página de resultados
  const html = await page.content();
  writeFileSync(join(__dir, 'output', 'busqueda.html'), html);
  console.log('HTML guardado en output/busqueda.html');

  // Ver info de paginación
  const pagInfo = await page.evaluate(() => {
    const allLinks = Array.from(document.querySelectorAll('a'));
    return {
      totalLinks: allLinks.length,
      linksConTexto: allLinks.map(a => ({
        text: a.innerText.trim().substring(0, 30),
        href: a.href,
        onclick: a.getAttribute('onclick'),
        classes: a.className,
      })).filter(a => a.text).slice(0, 50),
    };
  });
  writeFileSync(join(__dir, 'output', 'links_pagina1.json'), JSON.stringify(pagInfo, null, 2));
  console.log('Links guardados');

  await browser.close();
}
main().catch(console.error);
