/**
 * scrape-fichas.mjs — Scraping de fichas de producto en Emasa
 *
 * Para cada amortiguador KYB/BESTE sin vehículo conocido, visita
 * ficha_prod.jsp?codigo=ITEM y extrae:
 *   - Tabla APLICACIONES (marca, modelo, años)
 *   - Tabla EMBALAJE (tipo, ancho, largo, alto, peso, volumen)
 *
 * Guarda todo en output/fichas_FECHA.json con checkpoint para resumir.
 *
 * Uso:
 *   node scrape-fichas.mjs              # procesa KYB + BESTE
 *   FAMILIA=19 node scrape-fichas.mjs   # (igual, solo familia 19)
 *   HEADLESS=false node scrape-fichas.mjs
 */

import { chromium } from 'playwright';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const __dir  = '/Users/alistematelunamarco/Documents/marco/hypnos/scraping/emasa';
const OUTPUT = join(__dir, 'output');
mkdirSync(OUTPUT, { recursive: true });

const RUT      = '77026684';
const USER     = 'MarcoAliste';
const PASS     = 'P71v4t3.$$';
const HEADLESS = process.env.HEADLESS !== 'false';
const DELAY_MS = 400;

const fecha           = new Date().toISOString().split('T')[0];
const OUT_FILE        = join(OUTPUT, `fichas_${fecha}.json`);
const CHECKPOINT_FILE = join(OUTPUT, `checkpoint_fichas_${fecha}.json`);

// ─── Checkpoint ───────────────────────────────────────────────────────────────

function loadCheckpoint() {
  if (!existsSync(CHECKPOINT_FILE)) return { done: {}, fichas: {} };
  return JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf8'));
}
function saveCheckpoint(cp) {
  writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
}

// ─── Login ────────────────────────────────────────────────────────────────────

async function login(page) {
  await page.goto('https://ecommerce.emasa.cl/b2b/login.jsp', { waitUntil: 'networkidle' });
  await page.fill('#txtrut',  RUT);
  await page.fill('#txtuser', USER);
  await page.fill('#txtpass', PASS);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
    page.click('input[name="btnlogin"]'),
  ]);
  await page.waitForTimeout(1500);
  const ok = page.url().includes('buscador_googleo');
  console.log(ok ? '✓ Login OK' : `✗ Login fallido: ${page.url()}`);
  return ok;
}

// ─── Scraping de una ficha ────────────────────────────────────────────────────

async function scrapeFicha(page, item) {
  await page.goto(`https://ecommerce.emasa.cl/b2b/ficha_prod.jsp?codigo=${item}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForTimeout(600);

  return await page.evaluate(() => {
    // ── Aplicaciones (#tb1) ──────────────────────────────────────────────────
    const aplicaciones = [];
    const appRows = document.querySelectorAll('#tb1 tbody tr');
    for (const tr of appRows) {
      const tds = tr.querySelectorAll('td');
      if (tds.length < 3) continue;
      const marca  = tds[0]?.innerText?.trim() || '';
      const modelo = tds[1]?.innerText?.trim() || '';
      const anos   = tds[2]?.innerText?.trim() || '';
      if (marca || modelo) aplicaciones.push({ marca, modelo, anos });
    }

    // ── Embalaje (#tb6) ──────────────────────────────────────────────────────
    const embalaje = [];
    const embRows = document.querySelectorAll('#tb6 tbody tr');
    for (const tr of embRows) {
      const tds = tr.querySelectorAll('td');
      if (tds.length < 6) continue;
      embalaje.push({
        tipo:    tds[0]?.innerText?.trim() || '',
        ancho:   tds[1]?.innerText?.trim() || '',
        largo:   tds[2]?.innerText?.trim() || '',
        alto:    tds[3]?.innerText?.trim() || '',
        peso:    tds[4]?.innerText?.trim() || '',
        volumen: tds[5]?.innerText?.trim() || '',
      });
    }

    // ── Nombre en la ficha (para confirmar el producto) ──────────────────────
    const titulo = document.querySelector('.product-title, h4.product-title, h3')?.innerText?.trim() || '';

    return { aplicaciones, embalaje, titulo };
  });
}

// ─── main ─────────────────────────────────────────────────────────────────────

async function main() {
  // Leer el JSON de emasa para obtener los items a procesar
  const jsonFiles = (await import('fs')).readdirSync(OUTPUT)
    .filter(f => /^emasa_\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  if (!jsonFiles.length) { console.error('No se encontró JSON de emasa'); process.exit(1); }

  const emasaData = JSON.parse(readFileSync(join(OUTPUT, jsonFiles[jsonFiles.length - 1]), 'utf8'));

  // Filtrar amortiguadores KYB y BESTE (familiaId 19)
  const targets = emasaData.filter(p =>
    p.familiaId === '19' &&
    p.item &&
    (p.nombre.includes('KYB') || p.nombre.includes('BESTE'))
  );

  console.log(`\nFichas a scraping: ${targets.length} (KYB + BESTE)`);
  console.log(`Checkpoint: ${CHECKPOINT_FILE}`);
  console.log(`Salida:     ${OUT_FILE}\n`);

  const cp = loadCheckpoint();

  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  try {
    const loggedIn = await login(page);
    if (!loggedIn) { process.exit(1); }

    let done = 0;
    const total = targets.length;

    for (const prod of targets) {
      if (cp.done[prod.item]) { done++; continue; }

      try {
        const ficha = await scrapeFicha(page, prod.item);
        cp.fichas[prod.item] = {
          item:    prod.item,
          nombre:  prod.nombre,
          glosa:   prod.glosa,
          ...ficha,
        };
        cp.done[prod.item] = true;
      } catch (err) {
        cp.fichas[prod.item] = { item: prod.item, nombre: prod.nombre, error: err.message };
        cp.done[prod.item] = true;
      }

      done++;
      if (done % 20 === 0 || done === total) {
        saveCheckpoint(cp);
        const pct = ((done / total) * 100).toFixed(1);
        process.stdout.write(`\r  ${done}/${total} (${pct}%)   `);
      }

      await page.waitForTimeout(DELAY_MS);
    }

    console.log('');
    saveCheckpoint(cp);

    // Guardar JSON final con todas las fichas
    const resultado = Object.values(cp.fichas);
    writeFileSync(OUT_FILE, JSON.stringify(resultado, null, 2));

    const conApps    = resultado.filter(f => f.aplicaciones?.length > 0).length;
    const conEmbalaje = resultado.filter(f => f.embalaje?.length > 0).length;
    const sinApps    = resultado.filter(f => !f.aplicaciones?.length).length;

    console.log('\n═══ RESUMEN ═══');
    console.log(`  Total fichas      : ${resultado.length}`);
    console.log(`  Con aplicaciones  : ${conApps}`);
    console.log(`  Con embalaje      : ${conEmbalaje}`);
    console.log(`  Sin aplicaciones  : ${sinApps}`);
    console.log(`\n  Archivo: ${OUT_FILE}`);

    // Muestra de 3 con aplicaciones
    console.log('\nMuestra:');
    resultado.filter(f => f.aplicaciones?.length).slice(0, 3).forEach(f => {
      console.log(`  ${f.item} ${f.nombre}`);
      f.aplicaciones.slice(0, 2).forEach(a => console.log(`    → ${a.marca} ${a.modelo} [${a.anos}]`));
    });

  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error('Error fatal:', err); process.exit(1); });
