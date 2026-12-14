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

async function setupUserAndSignUp(page, { supabaseUrl, anonKey, email, password, name }) {
  await page.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
  await page.click('#settings-supabase-config-btn');
  await page.fill('#sb-url-input', supabaseUrl);
  await page.fill('#sb-anon-input', anonKey);
  await page.click('#supabase-config-form button[type="submit"]');
  await page.waitForSelector('#settings-auth-btn:not([disabled])');

  await page.click('#settings-auth-btn');
  await page.click('[data-auth-tab="signup"]');
  await page.fill('#auth-name-input', name);
  await page.fill('#auth-email-input', email);
  await page.fill('#auth-pass-input', password);
  await page.click('#auth-modal-form button[type="submit"]');
  await page.waitForSelector('#settings-household-btn');
}

async function main() {
  const { server: appServer, url: appUrl } = await startStaticServer();
  const mockSupabase = startMockSupabaseServer();
  const supabaseUrl = await mockSupabase.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    const errors = [];
    for (const [label, p] of [['UserA', pageA], ['UserB', pageB]]) {
      p.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
      p.on('response', (res) => {
        if (res.status() >= 400 && res.url().startsWith(appUrl)) {
          errors.push(`${label} HTTP ${res.status()} on ${res.url()}`);
        }
      });
    }

    await pageA.goto(appUrl, { waitUntil: 'networkidle' });
    await pageA.waitForSelector('#hero-available');
    await setupUserAndSignUp(pageA, { supabaseUrl, anonKey, email: 'ana@despensa.cl', password: 'password123', name: 'Ana' });

    await pageA.click('#settings-household-btn');
    await pageA.click('#hh-open-create-btn');
    await pageA.fill('#hh-name-input', 'Familia Despensa');
    if (await pageA.locator('#hh-import-local-cb').count()) {
      await pageA.uncheck('#hh-import-local-cb');
    }
    await pageA.click('#create-household-form button[type="submit"]');
    await pageA.waitForSelector('.toast');

    await pageA.click('#settings-household-btn');
    await pageA.waitForSelector('#hh-invite-form');
    await pageA.fill('#hh-invite-email', 'luis@despensa.cl');
    await pageA.click('#hh-invite-form button[type="submit"]');
    await pageA.waitForSelector('#hh-copy-new-invite');
    await pageA.click('#modal-close-btn');

    await pageB.goto(appUrl, { waitUntil: 'networkidle' });
    await pageB.waitForSelector('#hero-available');
    await setupUserAndSignUp(pageB, { supabaseUrl, anonKey, email: 'luis@despensa.cl', password: 'password123', name: 'Luis' });
    await pageB.click('#settings-household-btn');
    await pageB.waitForSelector('[data-quick-accept-token]');
    await pageB.click('[data-quick-accept-token]');
    await pageB.waitForSelector('#settings-household-btn');

    // 1. User A navigates to Despensa & adds 2 items: expiring Leche (2 L) + exhausted Aceite (0 un)
    await pageA.locator('#bottom-nav .nav-item[data-tab="despensa"]').click();
    await pageA.click('#pantry-fab-add');
    const inTwoDays = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    await pageA.fill('#pan-name', 'Leche entera');
    await pageA.selectOption('#pan-category', 'lacteos');
    await pageA.fill('#pan-qty', '2');
    await pageA.selectOption('#pan-unit', 'L');
    await pageA.fill('#pan-exp', inTwoDays);
    await pageA.click('#pantry-item-form button[type="submit"]');
    await pageA.waitForSelector('.pantry-card:has-text("Leche entera")');

    await pageA.click('#pantry-fab-add');
    await pageA.fill('#pan-name', 'Aceite maravilla');
    await pageA.selectOption('#pan-category', 'despensa');
    await pageA.fill('#pan-qty', '0');
    await pageA.selectOption('#pan-unit', 'L');
    await pageA.click('#pantry-item-form button[type="submit"]');
    await pageA.waitForSelector('.pantry-card:has-text("Aceite maravilla")');

    // Verify expiration & exhausted alerts + User B Realtime sync!
    const textA = await pageA.textContent('#app-main');
    assert.ok(textA.includes('Vence en 2'));
    assert.ok(textA.includes('Agotado'));

    await pageB.locator('#bottom-nav .nav-item[data-tab="despensa"]').click();
    await pageB.waitForSelector('.pantry-card:has-text("Leche entera")', { timeout: 10000 });
    await pageB.waitForSelector('.pantry-card:has-text("Aceite maravilla")', { timeout: 10000 });

    // Consume 1 unit of Leche entera from User A
    await pageA.locator('.pantry-card', { hasText: 'Leche entera' }).locator('[data-pantry-dec]').click();
    await pageA.waitForSelector('.pantry-card:has-text("Leche entera") .pantry-step-val:has-text("1 L")');

    // 2. Add exhausted Aceite maravilla directly to Compras
    await pageA.locator('.pantry-card', { hasText: 'Aceite maravilla' }).locator('[data-pantry-to-shop]').click();
    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await pageA.waitForSelector('.product-card:has-text("Aceite maravilla")');

    // Verify Feria y Verduras replaced Ropa completely in Compras UI
    const comprasText = await pageA.textContent('#app-main');
    assert.ok(comprasText.includes('Feria y Verduras'));
    assert.ok(!comprasText.includes('Ropa'));

    // 3. Duplicate warning when adding item already in Despensa (Leche entera)
    await pageA.click('#compras-fab-add');
    await pageA.fill('#prod-name', 'Leche entera');
    await pageA.waitForSelector('#prod-pantry-warning:has-text("Ya disponible en Despensa")');
    await pageA.click('#prod-cancel-btn');

    // 4. Mark Aceite maravilla as purchased WITH explicit Despensa update checkbox
    await pageA.locator('.product-card', { hasText: 'Aceite maravilla' }).locator('[data-toggle-product]').click();
    await pageA.fill('#purchase-actual-input', '2890');
    await pageA.check('#purchase-update-pantry');
    await pageA.click('#purchase-form button[type="submit"]');
    await pageA.waitForSelector('.product-card.is-purchased:has-text("Aceite maravilla")');

    await pageA.locator('#bottom-nav .nav-item[data-tab="despensa"]').click();
    await pageA.waitForSelector('.pantry-card:has-text("Aceite maravilla") .pantry-step-val:has-text("1 L")');

    // 5. Scan receipt from text, manually edit price, save to history + pantry!
    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await pageA.click('#compras-scan-receipt-btn');
    await pageA.waitForSelector('#receipt-scanner-wrap');
    await pageA.click('#receipt-scanner-wrap summary');
    await pageA.waitForSelector('#receipt-raw-text');
    await pageA.fill(
      '#receipt-raw-text',
      'HIPER LIDER\n14/12/2026\nTOMATE LARGA VIDA 1KG   1.990\nTOTAL 1.990'
    );
    await pageA.click('#receipt-parse-text-btn');
    await pageA.waitForSelector('.rec-item-name');

    // Edit price manually before confirming
    await pageA.fill('.rec-item-price[data-idx="0"]', '2150');
    await pageA.check('#rec-apply-pantry');
    await pageA.click('#rec-save-btn');
    await pageA.waitForSelector('.product-card.is-purchased:has-text("Tomate larga vida")');

    // Verify receipt appears in Historial & product added to Despensa
    await pageA.locator('#bottom-nav .nav-item[data-tab="historial"]').click();
    await pageA.waitForSelector('text=Boletas escaneadas');
    await pageA.waitForSelector('text=Líder');

    await pageA.locator('#bottom-nav .nav-item[data-tab="despensa"]').click();
    await pageA.waitForSelector('.pantry-card:has-text("Tomate larga vida")');

    // Zero horizontal overflow on Despensa & Compras
    const ov = await pageA.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    assert.ok(ov.scrollW <= ov.innerW + 1, 'Horizontal overflow in Stage 4');

    assert.deepEqual(errors, []);
    console.log('PASS [E2E Stage 4]: Despensa, Realtime pantry sync, alerts, duplicate warning, receipt scan/edit/save, and Feria y Verduras passed.');
  } finally {
    await browser.close();
    await mockSupabase.stop();
    appServer.close();
  }
}

main().catch((err) => {
  console.error('STAGE 4 E2E FAILED:', err);
  process.exit(1);
});
