import test from 'node:test';
import assert from 'node:assert/strict';

import { SupabaseClient } from '../src/data/supabase-client.js';
import { HouseholdService } from '../src/data/household-service.js';
import { SupabaseCloudStore } from '../src/data/supabase-cloud-store.js';
import { SupabaseRealtimeClient } from '../src/data/supabase-realtime.js';
import { SyncEngine } from '../src/data/sync-engine.js';
import { MiHogarRepository } from '../src/data/repository.js';
import { StorageAdapter } from '../src/data/storage-adapter.js';
import { calculateMonthSummary } from '../src/domain/calculations.js';
import { PRODUCT_STATUS } from '../src/domain/constants.js';
import { startMockSupabaseServer } from './mock-supabase-server.mjs';

class ScopedInMemoryAdapter extends StorageAdapter {
  constructor() {
    super();
    this.months = new Map();
    this.products = new Map();
    this.snapshots = new Map();
    this.settings = null;
    this.syncQueue = new Map();
    this.syncMeta = new Map();
  }
  async init() {}
  async getMonths(householdId = null) {
    return [...this.months.values()]
      .filter((m) => (m.householdId || null) === (householdId || null))
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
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
  async getAllProducts(householdId = null) {
    return [...this.products.values()].filter(
      (p) => (p.householdId || null) === (householdId || null)
    );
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
  async getSnapshots(householdId = null) {
    return [...this.snapshots.values()].filter(
      (s) => (s.householdId || null) === (householdId || null)
    );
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
  async replaceHouseholdCache(householdId, { months = [], products = [], snapshots = [] }) {
    for (const [k, m] of this.months.entries()) {
      if (m.householdId === householdId) this.months.delete(k);
    }
    for (const [k, p] of this.products.entries()) {
      if (p.householdId === householdId) this.products.delete(k);
    }
    for (const [k, s] of this.snapshots.entries()) {
      if (s.householdId === householdId) this.snapshots.delete(k);
    }
    for (const m of months) this.months.set(m.id, structuredClone({ ...m, householdId }));
    for (const p of products) this.products.set(p.id, structuredClone({ ...p, householdId }));
    for (const s of snapshots) this.snapshots.set(s.id, structuredClone({ ...s, householdId }));
  }
  async getSyncQueue(householdId = null) {
    const items = [...this.syncQueue.values()];
    return (householdId ? items.filter((i) => i.householdId === householdId) : items).sort((a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt))
    );
  }
  async putSyncOp(op) {
    this.syncQueue.set(op.opId, structuredClone(op));
    return op;
  }
  async deleteSyncOp(opId) {
    this.syncQueue.delete(opId);
  }
  async getSyncMeta(key) {
    return this.syncMeta.get(key) || null;
  }
  async putSyncMeta(key, value) {
    this.syncMeta.set(key, { key, value, updatedAt: new Date().toISOString() });
  }
}

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function waitFor(predicate, timeoutMs = 3000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        if (await predicate()) return resolve();
      } catch {
        // retry
      }
      if (Date.now() - start > timeoutMs) return reject(new Error('Timeout waiting for Realtime sync'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

test('Fase 3: Two household members sync budget, products, purchase status, and history via Realtime', async () => {
  const mock = startMockSupabaseServer();
  const baseUrl = await mock.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  const clientA = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
  const clientB = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });

  await clientA.signUp({ email: 'usera@casa.cl', password: 'secret123', displayName: 'Usuario A' });
  await clientB.signUp({ email: 'userb@casa.cl', password: 'secret123', displayName: 'Usuario B' });

  const hhSvcA = new HouseholdService(clientA);
  const hhSvcB = new HouseholdService(clientB);

  const hh = await hhSvcA.createHousehold({ name: 'Casa Compartida' });
  const { invitation } = await hhSvcA.createInvitation({
    householdId: hh.id,
    invitedEmail: 'userb@casa.cl',
    role: 'member',
  });
  await hhSvcB.acceptInvitation({ token: invitation.token });

  const repoA = new MiHogarRepository(new ScopedInMemoryAdapter());
  const repoB = new MiHogarRepository(new ScopedInMemoryAdapter());
  repoA.setHouseholdScope(hh.id);
  repoB.setHouseholdScope(hh.id);

  let bEvents = 0;
  let aEvents = 0;

  const syncA = new SyncEngine({
    repository: repoA,
    cloudStore: new SupabaseCloudStore(clientA),
    realtimeClient: new SupabaseRealtimeClient(clientA),
    onRemoteUpdate: () => {
      aEvents += 1;
    },
  });

  const syncB = new SyncEngine({
    repository: repoB,
    cloudStore: new SupabaseCloudStore(clientB),
    realtimeClient: new SupabaseRealtimeClient(clientB),
    onRemoteUpdate: () => {
      bEvents += 1;
    },
  });

  try {
    syncA.start(hh.id);
    await syncA.pullHousehold(hh.id);
    const bootA = await repoA.bootstrap(hh.id);

    syncB.start(hh.id);
    await syncB.pullHousehold(hh.id);
    const bootB = await repoB.bootstrap(hh.id);

    assert.equal(bootA.activeMonth.id, bootB.activeMonth.id);

    // Wait for Realtime WS connections
    await waitFor(() => syncA.realtime.ws?.readyState === 1 && syncB.realtime.ws?.readyState === 1);

    // A sets budget $250.000 and adds "Arroz grado 1"
    await repoA.updateMonthBudget(bootA.activeMonth.id, { budget: 250000 });
    const prodA = await repoA.addProduct({
      monthId: bootA.activeMonth.id,
      name: 'Arroz grado 1',
      category: 'despensa',
      quantity: 2,
      unit: 'kg',
      estimatedPrice: 5000,
    });

    // B receives both budget and product via Realtime without reload
    await waitFor(async () => {
      const prodsB = await repoB.getMonthProducts(bootB.activeMonth.id);
      const mB = await repoB.adapter.getMonthById(bootB.activeMonth.id);
      return prodsB.length === 1 && mB?.budget === 250000;
    });

    // B marks Arroz as purchased at $4.400
    await repoB.markProductPurchased(prodA.id, 4400);

    // A receives purchase update via Realtime and calculates updated expenses
    await waitFor(async () => {
      const prodsA = await repoA.getMonthProducts(bootA.activeMonth.id);
      return prodsA[0]?.status === PRODUCT_STATUS.PURCHASED;
    });

    const finalMonthA = await repoA.adapter.getMonthById(bootA.activeMonth.id);
    const finalProdsA = await repoA.getMonthProducts(bootA.activeMonth.id);
    const summaryA = calculateMonthSummary(finalMonthA, finalProdsA);
    assert.equal(summaryA.totalBudget, 250000);
    assert.equal(summaryA.spentReal, 4400);
    assert.equal(summaryA.availableBalance, 245600);
    assert.ok(aEvents >= 1 && bEvents >= 1);

    // A saves monthly history snapshot -> B sees it via Realtime
    await repoA.saveMonthSnapshot(bootA.activeMonth.id, { closeMonth: true });
    await waitFor(async () => {
      const snapsB = await repoB.getSnapshots();
      return snapsB.length === 1 && snapsB[0].spentReal === 4400;
    });
  } finally {
    syncA.stop();
    syncB.stop();
    await mock.stop();
  }
});
