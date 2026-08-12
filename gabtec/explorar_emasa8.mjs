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

await page.goto('https://ecommerce.emasa.cl/b2b/resultado_busqueda.jsp?cod_familia=19&nombreMarca=SUSPENSION', { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);

// Contar TODAS las filas (incluyendo ocultas)
const info = await page.evaluate(() => {
  const tbody = document.querySelector('#tblProd tbody');
  const allRows = tbody ? Array.from(tbody.querySelectorAll('tr')) : [];
  const visibles = allRows.filter(r => r.style.display !== 'none');
  const ocultas  = allRows.filter(r => r.style.display === 'none');

  // Extraer TODOS los productos (incluyendo ocultos)
  const todos = allRows.map(tr => {
    const tds = Array.from(tr.querySelectorAll('td'));
    return {
      nombre: tds[0]?.innerText?.trim().replace('\nOFERTA','') || '',
      glosa:  tds[1]?.innerText?.trim() || '',
      item:   tds[2]?.innerText?.trim() || '',
      precio: tds[3]?.innerText?.trim() || '',
      stock:  tds[4]?.innerText?.trim() || '',
    };
  });

  return {
    totalRows: allRows.length,
    visibles: visibles.length,
    ocultas: ocultas.length,
    muestra: todos.slice(0, 5),
    ultimo: todos[todos.length - 1],
    totalConDatos: todos.filter(r => r.item).length,
  };
});

console.log('Total filas en DOM:', info.totalRows);
console.log('Visibles:', info.visibles);
console.log('Ocultas:', info.ocultas);
console.log('Con ITEM code:', info.totalConDatos);
console.log('\nPrimeros 5:');
info.muestra.forEach(p => console.log(' ', JSON.stringify(p)));
console.log('Último:', JSON.stringify(info.ultimo));

// Si hay 752, guardar JSON con todos
if (info.totalRows > 100) {
  const allProds = await page.evaluate(() => {
    const tbody = document.querySelector('#tblProd tbody');
    return Array.from(tbody.querySelectorAll('tr')).map(tr => {
      const tds = Array.from(tr.querySelectorAll('td'));
      return {
        nombre: tds[0]?.innerText?.trim().replace('\nOFERTA','').trim() || '',
        glosa:  tds[1]?.innerText?.trim() || '',
        item:   tds[2]?.innerText?.trim() || '',
        precio: tds[3]?.innerText?.trim() || '',
        stock:  tds[4]?.innerText?.trim() || '',
      };
    }).filter(p => p.item);
  });
  writeFileSync(__dir + '/output/emasa_suspension_all.json', JSON.stringify(allProds, null, 2));
  console.log('\nGuardados', allProds.length, 'productos en emasa_suspension_all.json');
}

await browser.close();
