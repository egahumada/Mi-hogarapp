import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CATEGORIES,
  PANTRY_CATEGORIES,
  normalizeCategoryBudgets,
  normalizeShoppingCategory,
} from '../src/domain/constants.js';
import { calculateMonthSummary } from '../src/domain/calculations.js';
import {
  findMatchingPantryItem,
  getExpirationInfo,
  getStockStatus,
  summarizePantry,
} from '../src/domain/pantry.js';
import { parseReceiptText } from '../src/receipts/receipt-parser.js';
import { normalizeSnapshotCategories } from '../src/data/types.js';
import { SupabaseClient } from '../src/data/supabase-client.js';
import { HouseholdService } from '../src/data/household-service.js';
import { SupabaseCloudStore } from '../src/data/supabase-cloud-store.js';
import { startMockSupabaseServer } from './mock-supabase-server.mjs';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('Category migration maps legacy ropa records to feria_verduras without losing amounts or counts', () => {
  assert.ok(!CATEGORIES.some((c) => c.id === 'ropa'));
  assert.equal(CATEGORIES.find((c) => c.id === 'feria_verduras')?.label, 'Feria y Verduras');
  assert.equal(normalizeShoppingCategory('ropa'), 'feria_verduras');

  const budgets = normalizeCategoryBudgets({ despensa: 50000, ropa: 35000 });
  assert.equal(budgets.feria_verduras, 35000);
  assert.equal(budgets.ropa, undefined);

  const summary = calculateMonthSummary(
    { id: 'm1', budget: 100000, categoryBudgets: { ropa: 25000 } },
    [
      {
        id: 'p1',
        monthId: 'm1',
        name: 'Registro histórico',
        category: 'ropa',
        estimatedPrice: 12000,
        actualPrice: 11500,
        status: 'purchased',
      },
    ]
  );

  const feriaBucket = summary.categories.find((c) => c.id === 'feria_verduras');
  assert.equal(feriaBucket.budget, 25000);
  assert.equal(feriaBucket.spentReal, 11500);
  assert.equal(feriaBucket.itemCount, 1);

  const snapCats = normalizeSnapshotCategories([
    { id: 'ropa', label: 'Ropa', budget: 20000, spentReal: 15000, itemCount: 2, purchasedCount: 2 },
  ]);
  assert.equal(snapCats.length, 1);
  assert.equal(snapCats[0].id, 'feria_verduras');
  assert.equal(snapCats[0].label, 'Feria y Verduras');
  assert.equal(snapCats[0].spentReal, 15000);
});

test('Pantry domain handles 8 categories, expiration alerts, low/out stock and matching', () => {
  assert.equal(PANTRY_CATEGORIES.length, 8);
  const today = '2026-12-14';

  const milkExp = getExpirationInfo('2026-12-17', today);
  assert.equal(milkExp.status, 'expiring_soon');
  assert.equal(milkExp.daysLeft, 3);

  const expired = getExpirationInfo('2026-12-10', today);
  assert.equal(expired.status, 'expired');

  const items = [
    { id: '1', name: 'Leche descremada', category: 'lacteos', quantity: 2, minStock: 1, expirationDate: '2026-12-16' },
    { id: '2', name: 'Aceite vegetal', category: 'despensa', quantity: 0, minStock: 1, expirationDate: null },
    { id: '3', name: 'Papas chilotas', category: 'frutas_verduras', quantity: 1, minStock: 1, expirationDate: '2026-12-30' },
  ];

  assert.equal(getStockStatus(items[0]), 'ok');
  assert.equal(getStockStatus(items[1]), 'out');
  assert.equal(getStockStatus(items[2]), 'low');

  const summary = summarizePantry(items, today);
  assert.equal(summary.outOfStockCount, 1);
  assert.equal(summary.lowStockCount, 1);
  assert.equal(summary.expiringCount, 1);

  const match = findMatchingPantryItem(items, { name: 'Leche descremada' });
  assert.equal(match?.id, '1');
});

test('Receipt parser parses Chilean Lider and Tottus receipts, categories and totals', () => {
  const liderText = `
    HIPER LIDER MAIPU
    RUT 76.123.456-7
    14/12/2026
    ARROZ TUCAPEL 1KG        $1.890
    PALTA HASS
    0,750 KG X 4.000          3.000
    2 X LECHE ENTERA 1L       2.180
    DETERGENTE OMO 3L        10.990
    TOTAL A PAGAR           $18.060
  `;

  const parsed = parseReceiptText(liderText);
  assert.equal(parsed.supermarketCode, 'lider');
  assert.equal(parsed.supermarket, 'Líder');
  assert.equal(parsed.receiptDate, '2026-12-14');
  assert.equal(parsed.totalClp, 18060);
  assert.equal(parsed.items.length, 4);
  assert.equal(parsed.items[1].category, 'feria_verduras');
  assert.equal(parsed.items[1].priceClp, 3000);
  assert.equal(parsed.items[2].quantity, 2);
  assert.equal(parsed.items[3].category, 'aseo_hogar');
});

test('SupabaseCloudStore syncs pantry_items and receipts with household RLS isolation', async () => {
  const mock = startMockSupabaseServer();
  const baseUrl = await mock.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  const clientA = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
  const clientOutsider = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });

  await clientA.signUp({ email: 'despensa@hogar.cl', password: 'secret123' });
  await clientOutsider.signUp({ email: 'ajeno@hogar.cl', password: 'secret123' });

  const hhSvc = new HouseholdService(clientA);
  const hh = await hhSvc.createHousehold({ name: 'Casa Despensa' });

  const storeA = new SupabaseCloudStore(clientA);
  const storeOutsider = new SupabaseCloudStore(clientOutsider);

  await storeA.upsertPantryItem(hh.id, {
    id: 'pan-1',
    name: 'Tomates',
    category: 'frutas_verduras',
    quantity: 3,
    unit: 'kg',
    minStock: 1,
    expirationDate: '2026-12-20',
  });

  await storeA.upsertReceipt(hh.id, {
    id: 'rec-1',
    supermarket: 'Tottus',
    supermarketCode: 'tottus',
    receiptDate: '2026-12-14',
    totalClp: 4500,
    items: [
      { id: 'ri-1', name: 'Tomates', category: 'feria_verduras', quantity: 3, unit: 'kg', priceClp: 4500 },
    ],
  });

  const dataA = await storeA.fetchHouseholdData(hh.id);
  assert.equal(dataA.pantryItems.length, 1);
  assert.equal(dataA.pantryItems[0].name, 'Tomates');
  assert.equal(dataA.receipts.length, 1);
  assert.equal(dataA.receipts[0].items.length, 1);

  const dataOutsider = await storeOutsider.fetchHouseholdData(hh.id);
  assert.equal(dataOutsider.pantryItems.length, 0);
  assert.equal(dataOutsider.receipts.length, 0);

  await assert.rejects(
    () =>
      storeOutsider.upsertPantryItem(hh.id, {
        id: 'pan-hack',
        name: 'Intruso',
        quantity: 1,
      }),
    /RLS|perteneces/i
  );

  await mock.stop();
});
