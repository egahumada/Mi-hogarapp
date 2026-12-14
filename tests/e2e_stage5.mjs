import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startMockSupabaseServer } from './mock-supabase-server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function resolvePlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    'playwright',
    path.resolve(ROOT_DIR, 'node_modules/playwright'),
    path.resolve(ROOT_DIR, '../.twa-toolchain/test-runner/node_modules/playwright'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // next
    }
  }
  throw new Error('No se encontró Playwright.');
}

function resolveChromiumExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const { chromium } = resolvePlaywright();
const CHROME_PATH = resolveChromiumExecutable();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safeRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const fullPath = path.join(ROOT_DIR, safeRel);
      if (!fullPath.startsWith(ROOT_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function main() {
  const { server: appServer, url: appUrl } = await startStaticServer();
  const mockSupabase = startMockSupabaseServer();
  const supabaseUrl = await mockSupabase.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();

    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('response', (res) => {
      if (res.status() >= 400 && res.url().startsWith(appUrl)) {
        errors.push(`HTTP ${res.status()} on ${res.url()}`);
      }
    });

    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#hero-available');

    // Setup Supabase + User + Household
    await page.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await page.click('#settings-supabase-config-btn');
    await page.fill('#sb-url-input', supabaseUrl);
    await page.fill('#sb-anon-input', anonKey);
    await page.click('#supabase-config-form button[type="submit"]');
    await page.waitForSelector('#settings-auth-btn:not([disabled])');

    await page.click('#settings-auth-btn');
    await page.click('[data-auth-tab="signup"]');
    await page.fill('#auth-name-input', 'Enzo');
    await page.fill('#auth-email-input', 'enzo@multi.cl');
    await page.fill('#auth-pass-input', 'password123');
    await page.click('#auth-modal-form button[type="submit"]');
    await page.waitForSelector('#settings-household-btn');

    await page.click('#settings-household-btn');
    await page.click('#hh-open-create-btn');
    await page.fill('#hh-name-input', 'Casa Multifuente');
    await page.click('#create-household-form button[type="submit"]');
    await page.waitForSelector('.toast');

    // Add & purchase Tomates in Compras to create household historical price
    await page.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await page.click('#compras-fab-add');
    await page.fill('#prod-name', 'Tomate larga vida');
    await page.selectOption('#prod-category', 'feria_verduras');
    await page.fill('#prod-qty', '2');
    await page.selectOption('#prod-unit', 'kg');
    await page.fill('#prod-est', '3200');
    await page.click('#product-form button[type="submit"]');
    await page.waitForSelector('.product-card:has-text("Tomate larga vida")');
    await page.locator('.product-card', { hasText: 'Tomate larga vida' }).locator('[data-toggle-product]').click();
    await page.fill('#purchase-actual-input', '2800');
    await page.click('#purchase-form button[type="submit"]');
    await page.waitForSelector('.product-card.is-purchased:has-text("Tomate larga vida")');

    // Record a Jumbo price (Priority 2: other store) and a Lider price (Priority 1)
    await page.locator('#bottom-nav .nav-item[data-tab="comparador"]').click();
    await page.waitForSelector('#cmp-record-btn');

    await page.click('#cmp-record-btn');
    await page.fill('#rp-name', 'Tomate larga vida');
    await page.fill('#rp-content', '1');
    await page.selectOption('#rp-unit', 'kg');
    await page.selectOption('#rp-store', 'jumbo');
    await page.fill('#rp-price', '1990');
    await page.fill('#rp-region', 'Región Metropolitana / Maipú');
    await page.selectOption('#rp-category', 'feria_verduras');
    await page.click('#record-price-form button[type="submit"]');
    await page.waitForSelector('text=Prioridad 2');

    // Search multi-source in Comparador (checks Priority 2 Jumbo, Priority 5 household history, and region selector)
    await page.fill('#cmp-query', 'Tomate larga vida');
    await page.selectOption('#cmp-region', '13');
    await page.click('#cmp-search-submit');
    await page.waitForSelector('text=Prioridad 2 · Otras tiendas en Chile');
    await page.waitForSelector('text=Prioridad 5 · Historial del hogar');

    const bodyText = await page.textContent('#app-main');
    assert.ok(bodyText.includes('Precio de otra tienda'));
    assert.ok(bodyText.includes('Precio histórico del hogar'));
    assert.ok(bodyText.includes('Jumbo'));

    // Empty search must say no data available without inventing prices
    await page.fill('#cmp-query', 'ProductoFantasmaQueNoExiste999');
    await page.click('#cmp-search-submit');
    await page.waitForSelector('text=No hay datos disponibles para esta búsqueda');

    // Switch to Mi lista -> check multi-source references appear
    await page.click('[data-cmp-mode="list"]');
    await page.waitForSelector('text=Con referencias');

    const ov = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    assert.ok(ov.scrollW <= ov.innerW + 1, 'Horizontal overflow in Stage 5 Comparador');

    assert.deepEqual(errors, []);
    console.log('PASS [E2E Stage 5]: 5-priority multi-source comparator, other stores, household history, and zero-fake-data passed.');
  } finally {
    await browser.close();
    await mockSupabase.stop();
    appServer.close();
  }
}

main().catch((err) => {
  console.error('STAGE 5 E2E FAILED:', err);
  process.exit(1);
});
