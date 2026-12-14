import test from 'node:test';
import assert from 'node:assert/strict';

import { SupabaseClient } from '../src/data/supabase-client.js';
import { HouseholdService } from '../src/data/household-service.js';
import { SupabaseCloudStore } from '../src/data/supabase-cloud-store.js';
import { SyncEngine } from '../src/data/sync-engine.js';
import { MiHogarRepository } from '../src/data/repository.js';
import { StorageAdapter } from '../src/data/storage-adapter.js';
import {
  detectLocalMigrationCandidate,
  migrateLocalDataToHousehold,
} from '../src/data/migration.js';
import { createMonthRecord, createProductRecord } from '../src/data/types.js';
import { PRODUCT_STATUS } from '../src/domain/constants.js';
import { startMockSupabaseServer } from './mock-supabase-server.mjs';

class FullInMemoryAdapter extends StorageAdapter {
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

test('Fase 4: Offline queue coalesces operations, syncs on reconnect, and resolves conflicts explicitly', async () => {
  const mock = startMockSupabaseServer();
  const baseUrl = await mock.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  let simulateOffline = false;
  const flakyFetch = async (...args) => {
    if (simulateOffline) {
      throw new Error('Failed to fetch');
    }
    return globalThis.fetch(...args);
  };

  const clientA = new SupabaseClient({
    url: baseUrl,
    anonKey,
    storageImpl: memStorage(),
    fetchImpl: flakyFetch,
  });
  const clientB = new SupabaseClient({
    url: baseUrl,
    anonKey,
    storageImpl: memStorage(),
  });

  await clientA.signUp({ email: 'a@offline.cl', password: 'secret123' });
  await clientB.signUp({ email: 'b@offline.cl', password: 'secret123' });

  const hhSvcA = new HouseholdService(clientA);
  const hhSvcB = new HouseholdService(clientB);
  const hh = await hhSvcA.createHousehold({ name: 'Hogar Offline' });
  const { invitation } = await hhSvcA.createInvitation({
    householdId: hh.id,
    invitedEmail: 'b@offline.cl',
  });
  await hhSvcB.acceptInvitation({ token: invitation.token });

  const adapterA = new FullInMemoryAdapter();
  const repoA = new MiHogarRepository(adapterA);
  const conflicts = [];

  const syncA = new SyncEngine({
    repository: repoA,
    cloudStore: new SupabaseCloudStore(clientA),
    realtimeClient: null,
    onConflict: (c) => conflicts.push(c),
  });

  const cloudB = new SupabaseCloudStore(clientB);

  try {
    repoA.setHouseholdScope(hh.id);
    await syncA.start(hh.id);
    await syncA.pullHousehold(hh.id);
    const bootA = await repoA.bootstrap(hh.id);

    // Create initial product online
    const arroz = await repoA.addProduct({
      monthId: bootA.activeMonth.id,
      name: 'Arroz',
      category: 'despensa',
      estimatedPrice: 3000,
    });

    // User A goes offline
    simulateOffline = true;

    // User A adds a new product offline AND edits it twice -> coalesced into 1 queued op
    const leche = await repoA.addProduct({
      monthId: bootA.activeMonth.id,
      name: 'Leche',
      category: 'despensa',
      estimatedPrice: 2000,
    });
    await repoA.markProductPurchased(leche.id, 1890);

    // User A also creates and deletes an offline temp item -> cancels out from queue!
    const tempItem = await repoA.addProduct({
      monthId: bootA.activeMonth.id,
      name: 'Temporal',
      category: 'despensa',
      estimatedPrice: 500,
    });
    await repoA.deleteProduct(tempItem.id);

    const queueWhileOffline = await adapterA.getSyncQueue(hh.id);
    assert.equal(queueWhileOffline.length, 1);
    assert.equal(queueWhileOffline[0].entityId, leche.id);

    // Meanwhile User B marks Arroz as purchased online ($2.850) with a newer timestamp
    await new Promise((r) => setTimeout(r, 15));
    await cloudB.upsertProduct(hh.id, {
      ...arroz,
      status: PRODUCT_STATUS.PURCHASED,
      actualPrice: 2850,
    });

    // User A modifies Arroz offline with an older timestamp than B's server update
    await adapterA.saveProduct({
      ...arroz,
      estimatedPrice: 3500,
      updatedAt: new Date(Date.now() - 5000).toISOString(),
    });
    await syncA.enqueueMutation({
      householdId: hh.id,
      entityType: 'product',
      action: 'upsert',
      entityId: arroz.id,
      payload: await adapterA.getProductById(arroz.id),
      baseUpdatedAt: arroz.updatedAt,
    });

    // User A comes back online and flushes queue
    simulateOffline = false;
    const flushRes = await syncA.flushQueue();
    assert.equal(flushRes.remaining, 0);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].winner, 'remote');

    // Remote now has exactly 2 products (Arroz purchased at 2850 + Leche purchased at 1890), zero duplicates!
    const remoteData = await cloudB.fetchHouseholdData(hh.id);
    assert.equal(remoteData.products.length, 2);
    const remoteArroz = remoteData.products.find((p) => p.id === arroz.id);
    assert.equal(remoteArroz.actualPrice, 2850);
  } finally {
    syncA.stop();
    await mock.stop();
  }
});

test('Fase 4: Local IndexedDB migration is idempotent, verified, and preserves local backup', async () => {
  const mock = startMockSupabaseServer();
  const baseUrl = await mock.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  const client = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
  await client.signUp({ email: 'migrador@casa.cl', password: 'secret123' });
  const hhSvc = new HouseholdService(client);
  const hh = await hhSvc.createHousehold({ name: 'Hogar Migrado' });

  const adapter = new FullInMemoryAdapter();
  const localRepo = new MiHogarRepository(adapter);
  const localBoot = await localRepo.bootstrap(null);
  await localRepo.updateMonthBudget(localBoot.activeMonth.id, { budget: 180000 });
  const p1 = await localRepo.addProduct({
    monthId: localBoot.activeMonth.id,
    name: 'Aceite',
    category: 'despensa',
    estimatedPrice: 4500,
  });
  await localRepo.markProductPurchased(p1.id, 4200);
  await localRepo.saveMonthSnapshot(localBoot.activeMonth.id, { closeMonth: false });

  try {
    const candidateBefore = await detectLocalMigrationCandidate(adapter, hh.id);
    assert.equal(candidateBefore.hasData, true);
    assert.equal(candidateBefore.alreadyMigrated, false);

    const cloudStore = new SupabaseCloudStore(client);
    const first = await migrateLocalDataToHousehold({
      adapter,
      cloudStore,
      householdId: hh.id,
    });
    assert.equal(first.verified, true);
    assert.equal(first.counts.products, 1);
    assert.equal(first.counts.snapshots, 1);

    // Run migration a second time -> must NOT duplicate products, budgets, or history
    const second = await migrateLocalDataToHousehold({
      adapter,
      cloudStore,
      householdId: hh.id,
    });
    assert.equal(second.verified, true);

    const remoteData = await cloudStore.fetchHouseholdData(hh.id);
    assert.equal(remoteData.months.length, 1);
    assert.equal(remoteData.months[0].budget, 180000);
    assert.equal(remoteData.products.length, 1);
    assert.equal(remoteData.products[0].actualPrice, 4200);
    assert.equal(remoteData.snapshots.length, 1);

    // Local Stage 1 data & backup remain intact
    const localMonthsAfter = await adapter.getMonths(null);
    const localProdsAfter = await adapter.getAllProducts(null);
    assert.equal(localMonthsAfter.length, 1);
    assert.equal(localProdsAfter.length, 1);
    const backup = await adapter.getSyncMeta(`backup_pre_migration:${hh.id}`);
    assert.ok(backup?.value?.savedAt);
  } finally {
    await mock.stop();
  }
});
