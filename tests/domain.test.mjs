import test from 'node:test';
import assert from 'node:assert/strict';

import { CATEGORIES, MONTH_STATUS, PRODUCT_STATUS } from '../src/domain/constants.js';
import { formatCLP, parseQuantity, sanitizeCLP } from '../src/domain/currency.js';
import { formatMonthLabel, getNextMonthKey, getPreviousMonthKey } from '../src/domain/dates.js';
import { calculateMonthSummary, filterProducts } from '../src/domain/calculations.js';
import { StorageAdapter } from '../src/data/storage-adapter.js';
import { MiHogarRepository } from '../src/data/repository.js';
import { createMonthRecord, createProductRecord } from '../src/data/types.js';

class InMemoryAdapter extends StorageAdapter {
  constructor() {
    super();
    this.months = new Map();
    this.products = new Map();
    this.snapshots = new Map();
    this.settings = null;
  }
  async init() {}
  async getMonths() {
    return [...this.months.values()].sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }
  async getMonthById(id) {
    return this.months.get(id) || null;
  }
  async saveMonth(m) {
    this.months.set(m.id, structuredClone(m));
    return m;
  }
  async deleteMonth(id) {
    this.months.delete(id);
  }
  async getProductsByMonth(monthId) {
    return [...this.products.values()].filter((p) => p.monthId === monthId);
  }
  async getAllProducts() {
    return [...this.products.values()];
  }
  async getProductById(id) {
    return this.products.get(id) || null;
  }
  async saveProduct(p) {
    this.products.set(p.id, structuredClone(p));
    return p;
  }
  async saveProductsBulk(list) {
    for (const p of list) this.products.set(p.id, structuredClone(p));
    return list;
  }
  async deleteProduct(id) {
    this.products.delete(id);
  }
  async getSnapshots() {
    return [...this.snapshots.values()].sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }
  async saveSnapshot(s) {
    this.snapshots.set(s.id, structuredClone(s));
    return s;
  }
  async getSettings() {
    return this.settings ? structuredClone(this.settings) : null;
  }
  async saveSettings(s) {
    this.settings = structuredClone(s);
    return s;
  }
  async exportAll() {
    return {
      months: await this.getMonths(),
      products: await this.getAllProducts(),
      snapshots: await this.getSnapshots(),
      settings: this.settings,
    };
  }
  async importAll(payload) {
    await this.clearAll();
    for (const m of payload.months || []) await this.saveMonth(m);
    for (const p of payload.products || []) await this.saveProduct(p);
    for (const s of payload.snapshots || []) await this.saveSnapshot(s);
    if (payload.settings) await this.saveSettings(payload.settings);
  }
  async clearAll() {
    this.months.clear();
    this.products.clear();
    this.snapshots.clear();
    this.settings = null;
  }
}

test('CLP currency formatting and parsing', () => {
  assert.equal(formatCLP(0), '$0');
  assert.equal(formatCLP(12500), '$12.500');
  assert.equal(formatCLP(-4500), '-$4.500');
  assert.equal(sanitizeCLP('$12.500'), 12500);
  assert.equal(sanitizeCLP('1.250.990'), 1250990);
  assert.equal(sanitizeCLP(-500), 0);
  assert.equal(parseQuantity('1,01'), 1);
  assert.equal(parseQuantity('1,5'), 2);
  assert.equal(parseQuantity('3'), 3);
  assert.equal(parseQuantity('0'), 1);
});

test('Month key helpers work across year boundaries', () => {
  assert.equal(getPreviousMonthKey('2026-01'), '2025-12');
  assert.equal(getNextMonthKey('2026-12'), '2027-01');
  assert.equal(formatMonthLabel('2026-12'), 'Diciembre 2026');
});

test('Five exact categories are defined', () => {
  assert.deepEqual(
    CATEGORIES.map((c) => c.label),
    ['Despensa', 'Carnes', 'Aseo del hogar', 'Feria y Verduras', 'Cuidado personal']
  );
});

test('Calculations prevent duplicate real expenses and compute balances accurately', () => {
  const month = createMonthRecord({
    id: 'm-1',
    monthKey: '2026-12',
    budget: 100000,
    categoryBudgets: {
      despensa: 40000,
      carnes: 30000,
      aseo_hogar: 10000,
      ropa: 10000,
      cuidado_personal: 10000,
    },
  });

  const p1 = createProductRecord({
    id: 'p-1',
    monthId: 'm-1',
    name: 'Arroz',
    category: 'despensa',
    quantity: 2,
    unit: 'kg',
    estimatedPrice: 4000,
    actualPrice: 3500,
    status: PRODUCT_STATUS.PURCHASED,
  });

  const p2 = createProductRecord({
    id: 'p-2',
    monthId: 'm-1',
    name: 'Pollo',
    category: 'carnes',
    quantity: 1,
    unit: 'kg',
    estimatedPrice: 6000,
    status: PRODUCT_STATUS.PENDING,
  });

  // Intentionally pass p1 twice to verify deduplication guard
  const summary = calculateMonthSummary(month, [p1, p1, p2]);
  assert.equal(summary.spentReal, 3500);
  assert.equal(summary.pendingEstimated, 6000);
  assert.equal(summary.availableBalance, 96500);
  assert.equal(summary.projectedTotal, 9500);
  assert.equal(summary.projectedBalance, 90500);
  assert.equal(summary.savingsVsEstimated, 500);
  assert.equal(summary.purchasedCount, 1);
  assert.equal(summary.pendingCount, 1);
});

test('Filter products supports accent-insensitive search, status and category', () => {
  const products = [
    createProductRecord({ monthId: 'm1', name: 'Azúcar Iansa', category: 'despensa', status: PRODUCT_STATUS.PENDING }),
    createProductRecord({ monthId: 'm1', name: 'Posta Negra', category: 'carnes', status: PRODUCT_STATUS.PURCHASED }),
  ];

  assert.equal(filterProducts(products, { search: 'azucar' }).length, 1);
  assert.equal(filterProducts(products, { status: PRODUCT_STATUS.PURCHASED }).length, 1);
  assert.equal(filterProducts(products, { category: 'carnes' }).length, 1);
});

test('Repository prevents expense duplication across status toggles and copies previous month cleanly', async () => {
  const repo = new MiHogarRepository(new InMemoryAdapter());
  const initial = await repo.bootstrap();
  const m1 = initial.activeMonth;

  await repo.updateMonthBudget(m1.id, { budget: 200000 });
  const prod = await repo.addProduct({
    monthId: m1.id,
    name: 'Detergente',
    category: 'aseo_hogar',
    quantity: 3,
    unit: 'L',
    estimatedPrice: 10000,
  });

  await repo.markProductPurchased(prod.id, 9200);
  await repo.markProductPending(prod.id);
  await repo.markProductPurchased(prod.id, 9500);

  let m1Products = await repo.getMonthProducts(m1.id);
  let summary = calculateMonthSummary(await repo.adapter.getMonthById(m1.id), m1Products);
  assert.equal(summary.spentReal, 9500);
  assert.equal(summary.availableBalance, 190500);

  // Save monthly history snapshot and close month
  const { month: closedM1, snapshot } = await repo.saveMonthSnapshot(m1.id, { closeMonth: true });
  assert.equal(closedM1.status, MONTH_STATUS.CLOSED);
  assert.equal(snapshot.spentReal, 9500);

  // Create next month copying products
  const nextKey = getNextMonthKey(m1.monthKey);
  const { month: m2, copiedCount } = await repo.createMonthlyList({
    monthKey: nextKey,
    budget: 210000,
    copyFromMonthId: m1.id,
    copyMode: 'all',
    useActualAsEstimated: true,
  });

  assert.equal(copiedCount, 1);
  const m2Products = await repo.getMonthProducts(m2.id);
  assert.equal(m2Products.length, 1);
  assert.equal(m2Products[0].status, PRODUCT_STATUS.PENDING);
  assert.equal(m2Products[0].actualPrice, null);
  assert.equal(m2Products[0].estimatedPrice, 9500);
});
