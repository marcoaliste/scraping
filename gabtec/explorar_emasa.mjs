import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
for (const line of readFileSync(__dir + '/.env', 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

const browser = await chromium.launch({ headless: false });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

// 1. Ver la página de login
await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
await page.screenshot({ path: __dir + '/output/emasa_login.png', fullPage: true });

const loginFields = await page.evaluate(() =>
  Array.from(document.querySelectorAll('input, select, button')).map(el => ({
    tag: el.tagName, type: el.getAttribute('type'), name: el.getAttribute('name'),
    id: el.id, placeholder: el.getAttribute('placeholder'), value: el.tagName === 'INPUT' ? el.value?.substring(0,30) : el.innerText?.trim().substring(0,30)
  }))
);

console.log('=== Campos en login ===');
loginFields.forEach(f => console.log(JSON.stringify(f)));

// 2. Intentar login con las credenciales de gabtec (si son las mismas)
const emailInput = await page.$('input[type="email"], input[name*="user"], input[name*="email"], input[id*="user"], input[id*="email"]');
const passInput  = await page.$('input[type="password"]');

if (emailInput && passInput) {
  console.log('\nIntentando login...');
  await emailInput.fill(process.env.GABTEC_EMAIL || 'alistemarco@hotmail.com');
  await passInput.fill(process.env.GABTEC_PASSWORD || '1169');
  const submitBtn = await page.$('button[type="submit"], input[type="submit"], button:has-text("Ingresar"), button:has-text("Login"), button:has-text("Entrar")');
  if (submitBtn) {
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
      submitBtn.click(),
    ]);
    await page.waitForTimeout(2000);
  }
}

await page.screenshot({ path: __dir + '/output/emasa_post_login.png', fullPage: true });
console.log('\nURL tras login:', page.url());

// 3. Explorar la estructura del catálogo
const html = await page.content();
writeFileSync(__dir + '/output/emasa_post_login.html', html);

// Ver links del menú de navegación
const navLinks = await page.evaluate(() =>
  Array.from(document.querySelectorAll('a, button')).map(el => ({
    text: el.innerText?.trim().substring(0, 50),
    href: el.getAttribute('href'),
    onclick: el.getAttribute('onclick')?.substring(0, 80),
  })).filter(l => l.text && l.text.length > 1)
);

console.log('\n=== Links/botones disponibles ===');
navLinks.slice(0, 40).forEach(l => console.log(JSON.stringify(l)));

await page.waitForTimeout(5000); // dejar visible para inspección
await browser.close();
