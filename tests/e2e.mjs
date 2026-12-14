import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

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
      // try next candidate
    }
  }
  throw new Error(
    'No se encontró Playwright. Instala playwright o define PLAYWRIGHT_PATH.'
  );
}

function resolveChromiumExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined; // Let Playwright use its bundled browser if available
}

const { chromium, webkit } = resolvePlaywright();
const CHROME_PATH = resolveChromiumExecutable();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.sql': 'text/plain; charset=utf-8',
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

async function runCoreFunctionalFlow(page, deviceLabel) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.goto(page._testBaseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('#hero-available');

  // 1. Verify bottom navigation has all 7 tabs and no horizontal overflow
  const navTabs = await page.locator('#bottom-nav .nav-item span').allTextContents();
  assert.deepEqual(navTabs, ['Inicio', 'Compras', 'Despensa', 'Comparador', 'Presupuesto', 'Historial', 'Ajustes']);

  const checkOverflow = async (tabName) => {
    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    assert.ok(
      overflow.scrollW <= overflow.innerW + 1,
      `[${deviceLabel}] Horizontal overflow on ${tabName}: scrollW=${overflow.scrollW}, innerW=${overflow.innerW}`
    );
  };

  await checkOverflow('Inicio');

  // 2. Configure budget in Presupuesto ($300.000)
  await page.locator('#bottom-nav .nav-item[data-tab="presupuesto"]').click();
  await page.waitForSelector('#budget-total-input');
  await checkOverflow('Presupuesto');
  await page.fill('#budget-total-input', '300000');
  await page.fill('[data-cat-budget="despensa"]', '120000');
  await page.fill('[data-cat-budget="carnes"]', '90000');
  await page.click('#budget-save-btn');
  await page.waitForSelector('.toast');

  // 3. Go to Compras, add two products (Despensa & Carnes)
  await page.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
  await page.waitForSelector('#compras-fab-add');
  await checkOverflow('Compras (empty)');

  // Product 1: Arroz 2 kg Est $5.000
  await page.click('#compras-fab-add');
  await page.fill('#prod-name', 'Arroz grado 1');
  await page.selectOption('#prod-category', 'despensa');
  await page.fill('#prod-qty', '2');
  await page.selectOption('#prod-unit', 'kg');
  await page.fill('#prod-est', '5000');
  await page.click('#product-form button[type="submit"]');
  await page.waitForSelector('.product-card');

  // Product 2: Posta negra 2 kg Est $15.000 (also verify decimal input is blocked -> integer only)
  await page.click('#compras-fab-add');
  await page.fill('#prod-name', 'Posta negra');
  await page.selectOption('#prod-category', 'carnes');
  await page.click('#prod-qty');
  await page.fill('#prod-qty', '');
  await page.type('#prod-qty', '2.5');
  const qtySanitized = await page.inputValue('#prod-qty');
  assert.equal(qtySanitized, '25'.slice(0, 2)); // '.' blocked, integer digits only
  await page.fill('#prod-qty', '2');
  await page.selectOption('#prod-unit', 'kg');
  await page.fill('#prod-est', '15000');
  await page.click('#product-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll('.product-card').length === 2);

  // 4. Mark Arroz as purchased with real price $4.500
  const arrozCard = page.locator('.product-card', { hasText: 'Arroz grado 1' });
  await arrozCard.locator('[data-toggle-product]').click();
  await page.waitForSelector('#purchase-actual-input');
  await page.fill('#purchase-actual-input', '4500');
  await page.click('#purchase-form button[type="submit"]');
  await page.waitForSelector('.product-card.is-purchased');

  // 5. Verify no duplication when toggling purchased -> pending -> purchased
  await arrozCard.locator('[data-toggle-product]').click(); // revert to pending
  await page.waitForFunction(() => document.querySelectorAll('.product-card.is-purchased').length === 0);

  await arrozCard.locator('[data-toggle-product]').click(); // mark purchased again with $4.800
  await page.waitForSelector('#purchase-actual-input');
  await page.fill('#purchase-actual-input', '4800');
  await page.click('#purchase-form button[type="submit"]');
  await page.waitForSelector('.product-card.is-purchased');

  // Verify dashboard calculations on Inicio: Budget $300.000, Spent $4.800, Available $295.200
  await page.locator('#bottom-nav .nav-item[data-tab="inicio"]').click();
  await page.waitForSelector('#hero-available');
  assert.equal((await page.textContent('#hero-budget')).trim(), '$300.000');
  assert.equal((await page.textContent('#hero-spent')).trim(), '$4.800');
  assert.equal((await page.textContent('#hero-available')).trim(), '$295.200');

  // 6. Test Edit & Delete in Compras
  await page.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
  const postaCard = page.locator('.product-card', { hasText: 'Posta negra' });
  await postaCard.locator('[data-edit-product]').click();
  await page.fill('#prod-name', 'Posta rosada');
  await page.click('#product-form button[type="submit"]');
  await page.waitForSelector('.product-card:has-text("Posta rosada")');

  // Search & Filter check
  await page.fill('#compras-search-input', 'posta');
  assert.equal(await page.locator('.product-card').count(), 1);
  await page.click('#compras-search-clear');
  assert.equal(await page.locator('.product-card').count(), 2);

  await page.click('[data-cat-filter="despensa"]');
  assert.equal(await page.locator('.product-card').count(), 1);
  await page.click('[data-cat-filter="all"]');

  // Delete Posta rosada
  await page.locator('.product-card', { hasText: 'Posta rosada' }).locator('[data-delete-product]').click();
  await page.click('#confirm-accept-btn');
  await page.waitForFunction(() => document.querySelectorAll('.product-card').length === 1);

  // 7. Reload page to prove IndexedDB persistence across app close/reopen
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#hero-available');
  assert.equal((await page.textContent('#hero-budget')).trim(), '$300.000');
  assert.equal((await page.textContent('#hero-spent')).trim(), '$4.800');
  assert.equal((await page.textContent('#hero-available')).trim(), '$295.200');

  // 8. Historial: save snapshot, create new month copying previous month
  await page.locator('#bottom-nav .nav-item[data-tab="historial"]').click();
  await page.waitForSelector('[data-close-month]');
  await checkOverflow('Historial');
  await page.click('[data-close-month]');
  await page.waitForSelector('.badge:has-text("Cerrado")');

  await page.click('#hist-new-month-btn');
  await page.waitForSelector('#new-month-form');
  await page.click('#new-month-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-history-month]').length === 2);

  // Verify copied product in new month is pending with $0 real spent
  await page.locator('#bottom-nav .nav-item[data-tab="inicio"]').click();
  await page.waitForSelector('#hero-spent');
  assert.equal((await page.textContent('#hero-spent')).trim(), '$0');

  // 9. Check Ajustes & PWA manifest/service worker fetch
  await page.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
  await page.waitForSelector('#settings-export-btn');
  await checkOverflow('Ajustes');

  const pwaCheck = await page.evaluate(async () => {
    const manifestRes = await fetch('./manifest.json');
    const swRes = await fetch('./sw.js');
    const manifest = await manifestRes.json();
    return {
      manifestOk: manifestRes.ok,
      swOk: swRes.ok,
      shortName: manifest.short_name,
      iconsCount: manifest.icons?.length || 0,
    };
  });
  assert.equal(pwaCheck.manifestOk, true);
  assert.equal(pwaCheck.swOk, true);
  assert.equal(pwaCheck.shortName, 'Mi Hogar');
  assert.ok(pwaCheck.iconsCount >= 3);

  assert.deepEqual(errors, [], `[${deviceLabel}] Unexpected browser errors: ${errors.join('; ')}`);
  console.log(`PASS [${deviceLabel}]: All persistence, math, deduplication, history, copy & layout checks passed.`);
}

async function main() {
  const { server, url } = await startStaticServer();
  console.log(`Serving Mi Hogar for E2E tests at ${url}`);

  try {
    // 1. Android (Chrome Pixel 7)
    const chromeBrowser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    try {
      const androidCtx = await chromeBrowser.newContext({
        viewport: { width: 412, height: 915 },
        hasTouch: true,
        isMobile: true,
      });
      const androidPage = await androidCtx.newPage();
      androidPage._testBaseUrl = url;
      await runCoreFunctionalFlow(androidPage, 'Android Pixel 7 (Chrome)');
      await androidCtx.close();
    } finally {
      await chromeBrowser.close();
    }

    // 2. iPhone 14 Pro & iPhone SE (WebKit)
    const webkitBrowser = await webkit.launch({ headless: true });
    try {
      const iphone14Ctx = await webkitBrowser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const iphone14Page = await iphone14Ctx.newPage();
      iphone14Page._testBaseUrl = url;
      await runCoreFunctionalFlow(iphone14Page, 'iPhone 14 Pro (WebKit)');
      await iphone14Ctx.close();

      // Quick layout & boot verification on compact iPhone SE (375x667)
      const iphoneSeCtx = await webkitBrowser.newContext({
        viewport: { width: 375, height: 667 },
        hasTouch: true,
        isMobile: true,
      });
      const sePage = await iphoneSeCtx.newPage();
      await sePage.goto(url, { waitUntil: 'networkidle' });
      await sePage.waitForSelector('#hero-available');
      for (const tab of ['inicio', 'compras', 'despensa', 'comparador', 'presupuesto', 'historial', 'ajustes']) {
        await sePage.locator(`#bottom-nav .nav-item[data-tab="${tab}"]`).click();
        const ov = await sePage.evaluate(() => ({
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
        }));
        assert.ok(ov.scrollW <= ov.innerW + 1, `iPhone SE overflow on ${tab}`);
      }
      console.log('PASS [iPhone SE 375x667 (WebKit)]: All 7 views fit with zero horizontal overflow.');
      await iphoneSeCtx.close();
    } finally {
      await webkitBrowser.close();
    }
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
