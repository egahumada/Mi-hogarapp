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
      // try next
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
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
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

async function configureAndSignUp(page, { supabaseUrl, anonKey, email, password, displayName }) {
  await page.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
  await page.click('#settings-supabase-config-btn');
  await page.fill('#sb-url-input', supabaseUrl);
  await page.fill('#sb-anon-input', anonKey);
  await page.click('#supabase-config-form button[type="submit"]');
  await page.waitForSelector('#settings-auth-btn:not([disabled])');

  await page.click('#settings-auth-btn');
  await page.click('[data-auth-tab="signup"]');
  await page.fill('#auth-name-input', displayName);
  await page.fill('#auth-email-input', email);
  await page.fill('#auth-pass-input', password);
  await page.click('#auth-modal-form button[type="submit"]');
  await page.waitForSelector('#settings-household-btn');
}

async function main() {
  const { server: appServer, url: appUrl } = await startStaticServer();
  const mockSupabase = startMockSupabaseServer({ emailConfigured: false });
  const supabaseUrl = await mockSupabase.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  console.log(`E2E Stage 2: App=${appUrl}, Supabase=${supabaseUrl}`);

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const ctxA = await browser.newContext({
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      isMobile: true,
    });
    const ctxB = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const ctxC = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });

    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const pageC = await ctxC.newPage();

    const errors = [];
    for (const [label, p] of [['UserA', pageA], ['UserB', pageB], ['UserC', pageC]]) {
      p.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
      p.on('console', (m) => {
        if (m.type() === 'error' && !m.text().includes('Failed to fetch') && !m.text().includes('ERR_INTERNET_DISCONNECTED')) {
          errors.push(`${label} console.error: ${m.text()}`);
        }
      });
    }

    // ---- Pre-Stage 2: User A has existing Stage 1 local data ----
    await pageA.goto(appUrl, { waitUntil: 'networkidle' });
    await pageA.waitForSelector('#hero-available');

    await pageA.locator('#bottom-nav .nav-item[data-tab="presupuesto"]').click();
    await pageA.fill('#budget-total-input', '200000');
    await pageA.click('#budget-save-btn');
    await pageA.waitForSelector('.toast');

    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await pageA.click('#compras-fab-add');
    await pageA.fill('#prod-name', 'Aceite vegetal');
    await pageA.fill('#prod-est', '4500');
    await pageA.click('#product-form button[type="submit"]');
    await pageA.waitForSelector('.product-card:has-text("Aceite vegetal")');
    await pageA.locator('.product-card', { hasText: 'Aceite vegetal' }).locator('[data-toggle-product]').click();
    await pageA.fill('#purchase-actual-input', '4300');
    await pageA.click('#purchase-form button[type="submit"]');
    await pageA.waitForSelector('.product-card.is-purchased');

    // Save local history snapshot
    await pageA.locator('#bottom-nav .nav-item[data-tab="historial"]').click();
    await pageA.click('[data-save-snapshot]');
    await pageA.waitForSelector('.toast');

    // ---- User A signs up, creates household, and migrates local data (H, J) ----
    await configureAndSignUp(pageA, {
      supabaseUrl,
      anonKey,
      email: 'usera@familia.cl',
      password: 'password123',
      displayName: 'Enzo',
    });

    await pageA.click('#settings-household-btn');
    await pageA.click('#hh-open-create-btn');
    await pageA.fill('#hh-name-input', 'Familia Perez');
    if (await pageA.locator('#hh-import-local-cb').count()) {
      await pageA.uncheck('#hh-import-local-cb');
    }
    await pageA.click('#create-household-form button[type="submit"]');
    await pageA.waitForSelector('.toast');

    // Trigger migration from Inicio banner
    await pageA.locator('#bottom-nav .nav-item[data-tab="inicio"]').click();
    await pageA.waitForSelector('#inicio-migrate-btn');
    await pageA.click('#inicio-migrate-btn');
    await pageA.click('#confirm-accept-btn');
    await pageA.waitForFunction(() => document.querySelector('#hero-spent')?.textContent?.trim() === '$4.300');
    assert.equal((await pageA.textContent('#hero-budget')).trim(), '$200.000');

    // Re-run migration from Ajustes -> must NOT duplicate product or spent (H)
    await pageA.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await pageA.click('#settings-migrate-btn');
    await pageA.click('#confirm-accept-btn');
    await pageA.waitForSelector('.toast');
    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    assert.equal(await pageA.locator('.product-card').count(), 1);
    console.log('PASS [H]: Idempotent local IndexedDB migration verified (no duplicates).');

    // ---- User A invites User B ----
    await pageA.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await pageA.click('#settings-household-btn');
    await pageA.fill('#hh-invite-email', 'userb@familia.cl');
    await pageA.click('#hh-invite-form button[type="submit"]');
    await pageA.waitForSelector('#hh-copy-new-invite');

    const inviteToken = await pageA.evaluate(() => {
      const code = document.querySelector('#hh-invite-feedback code')?.textContent || '';
      return new URL(code).searchParams.get('invite');
    });
    assert.ok(inviteToken && inviteToken.length > 10);
    await pageA.click('#modal-close-btn');

    // ---- User B signs up and accepts invitation (A) ----
    await pageB.goto(appUrl, { waitUntil: 'networkidle' });
    await configureAndSignUp(pageB, {
      supabaseUrl,
      anonKey,
      email: 'userb@familia.cl',
      password: 'password123',
      displayName: 'Camila',
    });

    await pageB.click('#settings-household-btn');
    await pageB.waitForSelector('[data-quick-accept-token]');
    await pageB.click('[data-quick-accept-token]');
    await pageB.waitForSelector('#settings-household-btn');

    await pageB.locator('#bottom-nav .nav-item[data-tab="inicio"]').click();
    await pageB.waitForFunction(() => document.querySelector('#hero-spent')?.textContent?.trim() === '$4.300');
    assert.equal((await pageB.textContent('#hero-budget')).trim(), '$200.000');
    console.log('PASS [A]: Two household members see shared household budget and products.');

    // ---- B: User A adds Arroz -> User B sees it in real time without reload ----
    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await pageB.locator('#bottom-nav .nav-item[data-tab="compras"]').click();

    await pageA.click('#compras-fab-add');
    await pageA.fill('#prod-name', 'Arroz grado 1');
    await pageA.fill('#prod-est', '5000');
    await pageA.click('#product-form button[type="submit"]');

    await pageB.waitForSelector('.product-card:has-text("Arroz grado 1")', { timeout: 5000 });
    console.log('PASS [B]: User A adds product and User B sees it via Realtime.');

    // ---- C & D: User B marks Arroz purchased ($4.600) -> User A sees purchase & updated totals ----
    await pageB.locator('.product-card', { hasText: 'Arroz grado 1' }).locator('[data-toggle-product]').click();
    await pageB.fill('#purchase-actual-input', '4600');
    await pageB.click('#purchase-form button[type="submit"]');

    await pageA.waitForSelector('.product-card:has-text("Arroz grado 1").is-purchased', { timeout: 5000 });
    await pageA.locator('#bottom-nav .nav-item[data-tab="inicio"]').click();
    await pageA.waitForFunction(() => document.querySelector('#hero-spent')?.textContent?.trim() === '$8.900');
    assert.equal((await pageA.textContent('#hero-available')).trim(), '$191.100');
    console.log('PASS [C & D]: Purchase status and budget/expense totals sync accurately across devices.');

    // ---- E & F: Outsider C cannot access household; Member B cannot access admin actions ----
    await pageC.goto(appUrl, { waitUntil: 'networkidle' });
    await configureAndSignUp(pageC, {
      supabaseUrl,
      anonKey,
      email: 'externo@otro.cl',
      password: 'password123',
      displayName: 'Externo',
    });
    const hhTextC = await pageC.textContent('#app-main');
    assert.ok(hhTextC.includes('Sin hogar familiar seleccionado'));

    // Member B opens household manager -> admin invite form must NOT exist, and direct RPC invite is rejected (403)
    await pageB.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await pageB.click('#settings-household-btn');
    assert.equal(await pageB.locator('#hh-invite-form').count(), 0);
    await pageB.click('#modal-close-btn');

    const bCreds = await pageB.evaluate(() => {
      const sess = JSON.parse(localStorage.getItem('mi_hogar_supabase_session'));
      const hhId = localStorage.getItem('mi_hogar_active_household_id');
      return { token: sess.access_token, hhId };
    });
    const resInv = await fetch(`${supabaseUrl}/rest/v1/rpc/create_household_invitation`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${bCreds.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_household_id: bCreds.hhId, p_invited_email: 'intruso@x.cl' }),
    });
    assert.equal(resInv.status, 403);
    console.log('PASS [E & F]: Outsider isolated and non-admin member blocked from admin actions.');

    // ---- G: Offline mode & Reconnect sync ----
    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await ctxA.setOffline(true);
    await pageA.evaluate(() => window.dispatchEvent(new Event('offline')));

    await pageA.click('#compras-fab-add');
    await pageA.fill('#prod-name', 'Leche descremada');
    await pageA.fill('#prod-est', '2400');
    await pageA.click('#product-form button[type="submit"]');
    await pageA.waitForSelector('.product-card:has-text("Leche descremada")');
    await pageA.waitForSelector('.sync-status-bar.is-offline');

    // Reconnect A -> queue flushes -> B receives Leche via Realtime
    await ctxA.setOffline(false);
    await pageA.evaluate(() => window.dispatchEvent(new Event('online')));
    await pageB.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await pageB.waitForSelector('.product-card:has-text("Leche descremada")', { timeout: 6000 });
    console.log('PASS [G]: Offline edits saved locally and synced automatically on reconnect.');

    // ---- I & J: Sign out preserves local data; sign back in preserves shared household & history ----
    await pageA.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await pageA.click('#settings-signout-btn');
    await pageA.waitForSelector('#settings-auth-btn');

    // Local Stage 1 data still exists when signed out
    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await pageA.waitForSelector('.product-card:has-text("Aceite vegetal")');

    // Sign back in -> household data & monthly history intact
    await pageA.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await pageA.click('#settings-auth-btn');
    await pageA.fill('#auth-email-input', 'usera@familia.cl');
    await pageA.fill('#auth-pass-input', 'password123');
    await pageA.click('#auth-modal-form button[type="submit"]');
    await pageA.waitForSelector('#settings-household-btn');

    await pageA.locator('#bottom-nav .nav-item[data-tab="historial"]').click();
    await pageA.waitForSelector('[data-history-month]');
    const histText = await pageA.textContent('#app-main');
    assert.ok(histText.includes('200.000'));
    console.log('PASS [I & J]: Sign-out preserves local data and sign-in restores shared household & monthly history.');

    // ---- K: Create new household (with importLocal checked), sync, reload, re-sync -> zero duplicate errors ----
    await pageA.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await pageA.click('#settings-household-btn');
    await pageA.click('#hh-open-create-btn');
    await pageA.fill('#hh-name-input', 'Hogar Recarga');
    await pageA.click('#create-household-form button[type="submit"]');
    await pageA.waitForSelector('.toast');

    await pageA.locator('#bottom-nav .nav-item[data-tab="compras"]').click();
    await pageA.click('#compras-fab-add');
    await pageA.fill('#prod-name', 'Yogurt natural');
    await pageA.fill('#prod-est', '1800');
    await pageA.click('#product-form button[type="submit"]');
    await pageA.waitForSelector('.product-card:has-text("Yogurt natural")');

    await pageA.reload({ waitUntil: 'networkidle' });
    await pageA.waitForSelector('#hero-available');
    await pageA.locator('#bottom-nav .nav-item[data-tab="ajustes"]').click();
    await pageA.click('#settings-sync-now-btn');
    await pageA.waitForSelector('.toast');

    assert.equal(await pageA.locator('.sync-status-bar.is-error').count(), 0);
    const recargaHh = mockSupabase.db.households.find((h) => h.name === 'Hogar Recarga');
    const recargaLists = mockSupabase.db.shopping_lists.filter((l) => l.household_id === recargaHh.id);
    const recargaProds = mockSupabase.db.products.filter((p) => p.household_id === recargaHh.id);
    assert.equal(recargaLists.length, 1);
    assert.equal(recargaProds.filter((p) => p.name === 'Yogurt natural').length, 1);
    console.log('PASS [K]: New household + reload + re-sync completed with zero UNIQUE constraint errors and zero duplicates.');

    assert.deepEqual(errors, [], `Unexpected errors: ${errors.join('; ')}`);
    console.log('ALL STAGE 2 E2E SCENARIOS (A-J) PASSED SUCCESSFULLY.');
  } finally {
    await browser.close();
    await mockSupabase.stop();
    appServer.close();
  }
}

main().catch((err) => {
  console.error('STAGE 2 E2E FAILED:', err);
  process.exit(1);
});
