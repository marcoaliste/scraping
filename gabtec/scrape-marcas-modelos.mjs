/**
 * scrape-marcas-modelos.mjs — Marcas y modelos desde gabtec.cl/unificado
 *
 * Extrae el listado completo de #selectMarca (marcas) y, para cada marca,
 * consulta listarSelect.php (el mismo endpoint que usa ListarModelos() en
 * el sitio) para obtener sus modelos asociados.
 *
 * Uso:
 *   node scrape-marcas-modelos.mjs
 */

import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
for (const line of readFileSync(join(__dir, '.env'), 'utf8').split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

const EMAIL    = process.env.GABTEC_EMAIL;
const PASSWORD = process.env.GABTEC_PASSWORD;
const HEADLESS = process.env.HEADLESS !== 'false';
const BASE     = 'https://www.gabtec.cl/unificado';
const OUTPUT   = join(__dir, 'output');
mkdirSync(OUTPUT, { recursive: true });

// ─── login ──────────────────────────────────────────────────────────────────
async function login(page) {
  console.log('[1/3] Login...');
  await page.goto('https://www.gabtec.cl', { waitUntil: 'networkidle' });
  await page.fill('#txtEmail', EMAIL);
  await page.fill('#txtPassword', PASSWORD);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {}),
    page.click('button[name="btnIngresar"]'),
  ]);
  await page.waitForTimeout(1500);
  if (!page.url().includes('unificado')) {
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  }
  console.log(`    ✓ ${page.url()}`);
}

// ─── marcas desde #selectMarca ────────────────────────────────────────────
async function extraerMarcas(page) {
  console.log('[2/3] Extrayendo marcas...');
  const marcas = await page.evaluate(() => {
    const opts = Array.from(document.querySelectorAll('#selectMarca option'));
    return opts
      .map(o => ({ id: parseInt(o.value, 10), nombre: o.textContent.trim() }))
      .filter(m => m.id && m.id !== 0);
  });
  console.log(`    ✓ ${marcas.length} marcas`);
  return marcas;
}

// ─── modelos por marca vía listarSelect.php (mismo endpoint que ListarModelos) ─
// El value de cada <option> es el NOMBRE del modelo (comillas simples), no un id numérico.
function parseOptions(html) {
  const re = /<option\s+value=['"]([^'"]*)['"][^>]*>([^<]*)<\/option>/gi;
  const out = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const codigo = m[1].trim();
    const nombre = m[2].trim();
    if (codigo && codigo !== '0' && nombre) out.push({ codigoGabtec: codigo, nombre });
  }
  return out;
}

async function obtenerModelos(page, marcaId) {
  const html = await page.evaluate((id_marca) => new Promise((resolve, reject) => {
    $.ajax({
      type: 'POST',
      url: 'listarSelect.php',
      data: `id_marca=${id_marca}&opcion=div-modelos`,
      success: (msg) => resolve(msg),
      error: (xhr) => reject(new Error(`HTTP ${xhr.status}`)),
    });
  }), marcaId);
  return parseOptions(html);
}

// ─── main ────────────────────────────────────────────────────────────────────
async function main() {
  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  try {
    await login(page);
    const marcas = await extraerMarcas(page);

    console.log(`[3/3] Consultando modelos por marca (${marcas.length})...`);
    const modelos = [];
    let sinModelos = 0;

    for (let i = 0; i < marcas.length; i++) {
      const marca = marcas[i];
      try {
        const modelosMarca = await obtenerModelos(page, marca.id);
        if (modelosMarca.length === 0) sinModelos++;
        modelosMarca.forEach(md => modelos.push({ ...md, marcaId: marca.id }));
      } catch (err) {
        console.error(`\n    ✗ Error marca ${marca.id} (${marca.nombre}): ${err.message}`);
      }

      if ((i + 1) % 10 === 0 || i === marcas.length - 1) {
        process.stdout.write(`\r    [${i + 1}/${marcas.length}] marcas — ${modelos.length} modelos acumulados`);
      }
      await page.waitForTimeout(150);
    }
    console.log('');

    const fecha   = new Date().toISOString().split('T')[0];
    const outFile = join(OUTPUT, `gabtec_marcas_modelos_${fecha}.json`);
    writeFileSync(outFile, JSON.stringify({ marcas, modelos }, null, 2));

    console.log(`\n═══ RESUMEN ═══`);
    console.log(`  Marcas               : ${marcas.length}`);
    console.log(`  Marcas sin modelos   : ${sinModelos}`);
    console.log(`  Modelos totales      : ${modelos.length}`);
    console.log(`  Archivo              : ${outFile}`);
    console.log('\nMuestra (marcas con modelos):');
    marcas.filter(m => modelos.some(md => md.marcaId === m.id)).slice(0, 3).forEach(m => {
      const ms = modelos.filter(md => md.marcaId === m.id).slice(0, 5);
      console.log(`  ${m.nombre} (${m.id}):`, ms.map(x => x.nombre).join(', '));
    });

  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error('Error fatal:', err); process.exit(1); });
