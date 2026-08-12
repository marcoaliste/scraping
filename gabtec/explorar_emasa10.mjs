import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
const RUT = '77026684', USER = 'MarcoAliste', PASS = 'P71v4t3.$$';

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
await page.fill('#txtrut', RUT); await page.fill('#txtuser', USER); await page.fill('#txtpass', PASS);
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(()=>{}), page.click('input[name="btnlogin"]')]);
await page.waitForTimeout(1500);

// Ver ficha detalle del primer producto
console.log('=== Ficha producto 543440154 (AMORTI CHERY TIGGO 7/8 TRA) ===');
await page.goto('https://ecommerce.emasa.cl/b2b/ficha_prod.jsp?codigo=543440154', { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);
await page.screenshot({ path: __dir + '/output/emasa_ficha.png', fullPage: true });
writeFileSync(__dir + '/output/emasa_ficha.html', await page.content());

const ficha = await page.evaluate(() => ({
  title: document.title,
  text: document.body.innerText.substring(0, 2000),
  tables: Array.from(document.querySelectorAll('table')).map(t => t.innerText.trim().substring(0,400)),
  images: Array.from(document.querySelectorAll('img')).map(i => i.src),
}));
console.log('Texto:', ficha.text);
console.log('\nTablas:', ficha.tables.length);
ficha.tables.forEach((t,i) => console.log(`  [${i}]:`, t.substring(0,200)));
console.log('Imágenes:', ficha.images);

// Ver cuántos productos hay por familia
console.log('\n=== Conteo por familia ===');
const familias = [
  { id: '1F', nombre: 'ACCESORIOS' }, { id: '12', nombre: 'BATERIAS' },
  { id: '1B', nombre: 'FILTROS' }, { id: '1A', nombre: 'FRENOS' },
  { id: '19', nombre: 'SUSPENSION' }, { id: '13', nombre: 'INYECCION Y ENCENDIDO' },
  { id: '15', nombre: 'PLUMILLAS' }, { id: '18', nombre: 'TRANSMISIONES Y EJES' },
  { id: '1Y', nombre: 'TRANSMISIONES' },
];
for (const f of familias) {
  await page.goto(`https://ecommerce.emasa.cl/b2b/resultado_busqueda.jsp?cod_familia=${f.id}&nombreMarca=${encodeURIComponent(f.nombre)}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const total = await page.evaluate(() => {
    try { return $('#tblProd').DataTable().rows().count(); } catch(e) { return -1; }
  });
  console.log(`  [${f.id}] ${f.nombre}: ${total}`);
}

await browser.close();
