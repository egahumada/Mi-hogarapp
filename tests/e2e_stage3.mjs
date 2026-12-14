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
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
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

    // Configure Supabase + Sign up + Create Household
    await page.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await page.click('#settings-supabase-config-btn');
    await page.fill('#sb-url-input', supabaseUrl);
    await page.fill('#sb-anon-input', anonKey);
    await page.click('#supabase-config-form button[type="submit"]');
    await page.waitForSelector('#settings-auth-btn:not([disabled])');

    await page.click('#settings-auth-btn');
    await page.click('[data-auth-tab="signup"]');
    await page.fill('#auth-name-input', 'Enzo');
    await page.fill('#auth-email-input', 'enzo@cmp.cl');
    await page.fill('#auth-pass-input', 'password123');
    await page.click('#auth-modal-form button[type="submit"]');
    await page.waitForSelector('#settings-household-btn');

    await page.click('#settings-household-btn');
    await page.click('#hh-open-create-btn');
    await page.fill('#hh-name-input', 'Casa Comparador');
    await page.click('#create-household-form button[type="submit"]');
    await page.waitForSelector('.toast');

    // Add 2 products to shopping list
    await page.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await page.click('#compras-fab-add');
    await page.fill('#prod-name', 'Arroz grado 1');
    await page.fill('#prod-qty', '2');
    await page.selectOption('#prod-unit', 'kg');
    await page.fill('#prod-est', '4000');
    await page.click('#product-form button[type="submit"]');
    await page.waitForSelector('.product-card:has-text("Arroz grado 1")');

    // Record real prices in Comparador for Líder ($1.800/kg) and Tottus ($1.550/kg)
    await page.locator('#bottom-nav .nav-item[data-tab="comparador"]').click();
    await page.waitForSelector('#cmp-record-btn');

    await page.click('#cmp-record-btn');
    await page.fill('#rp-name', 'Arroz grado 1');
    await page.fill('#rp-brand', 'Tucapel');
    await page.fill('#rp-content', '1');
    await page.selectOption('#rp-unit', 'kg');
    await page.selectOption('#rp-store', 'lider');
    await page.fill('#rp-price', '1800');
    await page.click('#record-price-form button[type="submit"]');
    await page.waitForSelector('.cmp-store-box:has-text("Líder Chile")');

    await page.click('#cmp-record-btn');
    await page.fill('#rp-name', 'Arroz grado 1');
    await page.fill('#rp-brand', 'Tucapel');
    await page.fill('#rp-content', '1');
    await page.selectOption('#rp-unit', 'kg');
    await page.selectOption('#rp-store', 'tottus');
    await page.fill('#rp-price', '1550');
    await page.click('#record-price-form button[type="submit"]');
    await page.waitForSelector('.cmp-store-box.is-winner:has-text("Tottus Chile")');

    // Search by product name in Comparador
    await page.fill('#cmp-query', 'arroz');
    await page.click('#cmp-search-submit');
    await page.waitForSelector('.cmp-store-box.is-winner:has-text("Tottus Chile")');

    // Click "Comparar precios" button inside Compras -> opens Comparador Mi Lista with totals & savings!
    await page.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await page.click('#compras-compare-btn');
    await page.waitForSelector('text=Conviene en Tottus (1)');
    const mainText = await page.textContent('#app-main');
    assert.ok(mainText.includes('$3.600')); // 2kg * 1800 Lider
    assert.ok(mainText.includes('$3.100')); // 2kg * 1550 Tottus
    assert.ok(mainText.includes('$500'));   // Ahorro potencial

    // Verify no horizontal overflow in Comparador
    const ov = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    assert.ok(ov.scrollW <= ov.innerW + 1, 'Comparador horizontal overflow');

    assert.deepEqual(errors, []);
    console.log('PASS [E2E Stage 3]: Comparator search, real price recording, Compras integration, totals & savings passed.');
  } finally {
    await browser.close();
    await mockSupabase.stop();
    appServer.close();
  }
}

main().catch((err) => {
  console.error('STAGE 3 E2E FAILED:', err);
  process.exit(1);
});
