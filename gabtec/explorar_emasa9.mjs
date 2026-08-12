import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const __dir = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/gabtec';
const RUT = '77026684', USER = 'MarcoAliste', PASS = 'P71v4t3.$$';

const browser = await chromium.launch({ headless: true });
const page    = await browser.newContext({ userAgent: 'Mozilla/5.0 Chrome/124' }).then(c => c.newPage());

// Capturar TODAS las respuestas emasa durante carga
const responses = [];
page.on('response', async resp => {
  const u = resp.url();
  if (u.includes('emasa.cl') && !u.match(/\.(png|jpg|css|gif|ico|woff|svg|js|json)(\?|$)/)) {
    try {
      const body = await resp.text();
      responses.push({ url: u.replace('https://ecommerce.emasa.cl/b2b/',''), status: resp.status(), size: body.length });
    } catch {}
  }
});

await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
await page.fill('#txtrut', RUT); await page.fill('#txtuser', USER); await page.fill('#txtpass', PASS);
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(()=>{}), page.click('input[name="btnlogin"]')]);
await page.waitForTimeout(1500);
responses.length = 0;

await page.goto('https://ecommerce.emasa.cl/b2b/resultado_busqueda.jsp?cod_familia=19&nombreMarca=SUSPENSION', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);

console.log('Responses durante carga de SUSPENSION:');
responses.forEach(r => console.log(` [${r.status}] ${r.url} (${r.size}b)`));

// Intentar set pageLength a 10000 para ver si DataTables muestra todos
const allData = await page.evaluate(() => {
  // DataTables API - obtener TODOS los datos internos
  try {
    const dt = $('#tblProd').DataTable();
    const allRows = dt.rows().data().toArray();
    return { count: allRows.length, sample: allRows.slice(0,3) };
  } catch(e) {
    return { error: e.message };
  }
});
console.log('\nDataTables internal data:', JSON.stringify(allData, null, 2));

// Cambiar pageLength a 1000 para cargar todo en el DOM
await page.evaluate(() => {
  try {
    const dt = $('#tblProd').DataTable();
    dt.page.len(1000).draw();
  } catch(e) {}
});
await page.waitForTimeout(1000);

const rowsAfter = await page.evaluate(() => document.querySelectorAll('#tblProd tbody tr').length);
console.log('\nFilas en DOM tras cambiar pageLength a 1000:', rowsAfter);

// Extraer todos si hay más
if (rowsAfter > 20) {
  const allProds = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#tblProd tbody tr')).map(tr => {
      const tds = [...tr.querySelectorAll('td')];
      return { nombre: tds[0]?.innerText?.trim().replace('\nOFERTA','').trim(), item: tds[2]?.innerText?.trim(), precio: tds[3]?.innerText?.trim() };
    }).filter(p => p.item)
  );
  writeFileSync(__dir + '/output/emasa_suspension_all.json', JSON.stringify(allProds, null, 2));
  console.log('Guardados:', allProds.length, 'productos');
}

await browser.close();
