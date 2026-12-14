import { StorageAdapter } from './storage-adapter.js';
import { compareMonthKeysDesc } from '../domain/dates.js';

const DB_NAME = 'mi_hogar_db';
const DB_VERSION = 3;

const STORES = {
  MONTHS: 'months',
  PRODUCTS: 'products',
  SNAPSHOTS: 'snapshots',
  SETTINGS: 'settings',
  SYNC_QUEUE: 'sync_queue',
  SYNC_META: 'sync_meta',
  PANTRY: 'pantry',
  RECEIPTS: 'receipts',
};

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Error en operación de IndexedDB.'));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Error en transacción de IndexedDB.'));
    tx.onabort = () => reject(tx.error || new Error('Transacción abortada en IndexedDB.'));
  });
}

function matchesScope(record, scopeId) {
  const recScope = record?.householdId || null;
  const targetScope = scopeId || null;
  return recScope === targetScope;
}

export class IndexedDBAdapter extends StorageAdapter {
  constructor(dbName = DB_NAME) {
    super();
    this.dbName = dbName;
    this.db = null;
  }

  get adapterName() {
    return 'IndexedDB (Local + Offline)';
  }

  async init() {
    if (this.db) return this.db;
    if (typeof indexedDB === 'undefined') {
      throw new Error('Este navegador no soporta IndexedDB.');
    }

    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        const tx = event.target.transaction;

        if (!db.objectStoreNames.contains(STORES.MONTHS)) {
          const monthStore = db.createObjectStore(STORES.MONTHS, { keyPath: 'id' });
          monthStore.createIndex('by_monthKey', 'monthKey', { unique: false });
          monthStore.createIndex('by_householdId', 'householdId', { unique: false });
        } else if (event.oldVersion < 2) {
          const monthStore = tx.objectStore(STORES.MONTHS);
          // Permitir el mismo monthKey en distintos hogares (Etapa 2)
          if (monthStore.indexNames.contains('by_monthKey')) {
            monthStore.deleteIndex('by_monthKey');
          }
          monthStore.createIndex('by_monthKey', 'monthKey', { unique: false });
          if (!monthStore.indexNames.contains('by_householdId')) {
            monthStore.createIndex('by_householdId', 'householdId', { unique: false });
          }
        }

        if (!db.objectStoreNames.contains(STORES.PRODUCTS)) {
          const productStore = db.createObjectStore(STORES.PRODUCTS, { keyPath: 'id' });
          productStore.createIndex('by_monthId', 'monthId', { unique: false });
          productStore.createIndex('by_category', 'category', { unique: false });
          productStore.createIndex('by_householdId', 'householdId', { unique: false });
        } else if (event.oldVersion < 2) {
          const productStore = tx.objectStore(STORES.PRODUCTS);
          if (!productStore.indexNames.contains('by_householdId')) {
            productStore.createIndex('by_householdId', 'householdId', { unique: false });
          }
        }

        if (!db.objectStoreNames.contains(STORES.SNAPSHOTS)) {
          const snapStore = db.createObjectStore(STORES.SNAPSHOTS, { keyPath: 'id' });
          snapStore.createIndex('by_monthId', 'monthId', { unique: true });
          snapStore.createIndex('by_householdId', 'householdId', { unique: false });
        } else if (event.oldVersion < 2) {
          const snapStore = tx.objectStore(STORES.SNAPSHOTS);
          if (!snapStore.indexNames.contains('by_householdId')) {
            snapStore.createIndex('by_householdId', 'householdId', { unique: false });
          }
        }

        if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
          db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains(STORES.SYNC_QUEUE)) {
          const qStore = db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'opId' });
          qStore.createIndex('by_entityKey', 'entityKey', { unique: false });
          qStore.createIndex('by_householdId', 'householdId', { unique: false });
          qStore.createIndex('by_createdAt', 'createdAt', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.SYNC_META)) {
          db.createObjectStore(STORES.SYNC_META, { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains(STORES.PANTRY)) {
          const pantryStore = db.createObjectStore(STORES.PANTRY, { keyPath: 'id' });
          pantryStore.createIndex('by_householdId', 'householdId', { unique: false });
          pantryStore.createIndex('by_category', 'category', { unique: false });
          pantryStore.createIndex('by_expirationDate', 'expirationDate', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.RECEIPTS)) {
          const receiptStore = db.createObjectStore(STORES.RECEIPTS, { keyPath: 'id' });
          receiptStore.createIndex('by_householdId', 'householdId', { unique: false });
          receiptStore.createIndex('by_receiptDate', 'receiptDate', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('No se pudo abrir IndexedDB.'));
    });

    return this.db;
  }

  async _store(storeName, mode = 'readonly') {
    const db = await this.init();
    const tx = db.transaction(storeName, mode);
    return { tx, store: tx.objectStore(storeName) };
  }

  async getMonths(householdId = null) {
    const { store } = await this._store(STORES.MONTHS, 'readonly');
    const items = await requestToPromise(store.getAll());
    return items
      .filter((m) => matchesScope(m, householdId))
      .sort((a, b) => compareMonthKeysDesc(a.monthKey, b.monthKey));
  }

  async getAllMonthsRaw() {
    const { store } = await this._store(STORES.MONTHS, 'readonly');
    const items = await requestToPromise(store.getAll());
    return items.sort((a, b) => compareMonthKeysDesc(a.monthKey, b.monthKey));
  }

  async getMonthById(id) {
    if (!id) return null;
    const { store } = await this._store(STORES.MONTHS, 'readonly');
    return (await requestToPromise(store.get(id))) || null;
  }

  async saveMonth(month) {
    const { tx, store } = await this._store(STORES.MONTHS, 'readwrite');
    store.put(month);
    await transactionDone(tx);
    return month;
  }

  async deleteMonth(id) {
    const db = await this.init();
    const tx = db.transaction([STORES.MONTHS, STORES.PRODUCTS, STORES.SNAPSHOTS], 'readwrite');

    const monthStore = tx.objectStore(STORES.MONTHS);
    const productStore = tx.objectStore(STORES.PRODUCTS);
    const snapStore = tx.objectStore(STORES.SNAPSHOTS);

    const monthProducts = await requestToPromise(productStore.index('by_monthId').getAll(id));
    for (const prod of monthProducts) {
      productStore.delete(prod.id);
    }

    const snap = await requestToPromise(snapStore.index('by_monthId').get(id));
    if (snap) {
      snapStore.delete(snap.id);
    }

    monthStore.delete(id);
    await transactionDone(tx);
  }

  async getProductsByMonth(monthId) {
    if (!monthId) return [];
    const { store } = await this._store(STORES.PRODUCTS, 'readonly');
    const items = await requestToPromise(store.index('by_monthId').getAll(monthId));
    return items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async getAllProducts(householdId = null) {
    const { store } = await this._store(STORES.PRODUCTS, 'readonly');
    const items = await requestToPromise(store.getAll());
    return items.filter((p) => matchesScope(p, householdId));
  }

  async getAllProductsRaw() {
    const { store } = await this._store(STORES.PRODUCTS, 'readonly');
    return requestToPromise(store.getAll());
  }

  async getProductById(id) {
    if (!id) return null;
    const { store } = await this._store(STORES.PRODUCTS, 'readonly');
    return (await requestToPromise(store.get(id))) || null;
  }

  async saveProduct(product) {
    const { tx, store } = await this._store(STORES.PRODUCTS, 'readwrite');
    store.put(product);
    await transactionDone(tx);
    return product;
  }

  async saveProductsBulk(products) {
    const { tx, store } = await this._store(STORES.PRODUCTS, 'readwrite');
    for (const product of products) {
      store.put(product);
    }
    await transactionDone(tx);
    return products;
  }

  async deleteProduct(id) {
    const { tx, store } = await this._store(STORES.PRODUCTS, 'readwrite');
    store.delete(id);
    await transactionDone(tx);
  }

  async getSnapshots(householdId = null) {
    const { store } = await this._store(STORES.SNAPSHOTS, 'readonly');
    const items = await requestToPromise(store.getAll());
    return items
      .filter((s) => matchesScope(s, householdId))
      .sort((a, b) => compareMonthKeysDesc(a.monthKey, b.monthKey));
  }

  async getAllSnapshotsRaw() {
    const { store } = await this._store(STORES.SNAPSHOTS, 'readonly');
    const items = await requestToPromise(store.getAll());
    return items.sort((a, b) => compareMonthKeysDesc(a.monthKey, b.monthKey));
  }

  async saveSnapshot(snapshot) {
    const { tx, store } = await this._store(STORES.SNAPSHOTS, 'readwrite');
    store.put(snapshot);
    await transactionDone(tx);
    return snapshot;
  }

  // ---- Pantry (Despensa inteligente) ----
  async getPantryItems(householdId = null) {
    const { store } = await this._store(STORES.PANTRY, 'readonly');
    const items = await requestToPromise(store.getAll());
    return items
      .filter((p) => matchesScope(p, householdId))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
  }

  async getAllPantryItemsRaw() {
    const { store } = await this._store(STORES.PANTRY, 'readonly');
    return requestToPromise(store.getAll());
  }

  async getPantryItemById(id) {
    if (!id) return null;
    const { store } = await this._store(STORES.PANTRY, 'readonly');
    return (await requestToPromise(store.get(id))) || null;
  }

  async savePantryItem(item) {
    const { tx, store } = await this._store(STORES.PANTRY, 'readwrite');
    store.put(item);
    await transactionDone(tx);
    return item;
  }

  async deletePantryItem(id) {
    const { tx, store } = await this._store(STORES.PANTRY, 'readwrite');
    store.delete(id);
    await transactionDone(tx);
  }

  // ---- Receipts (Boletas escaneadas) ----
  async getReceipts(householdId = null) {
    const { store } = await this._store(STORES.RECEIPTS, 'readonly');
    const items = await requestToPromise(store.getAll());
    return items
      .filter((r) => matchesScope(r, householdId))
      .sort((a, b) => String(b.receiptDate || b.createdAt).localeCompare(String(a.receiptDate || a.createdAt)));
  }

  async getAllReceiptsRaw() {
    const { store } = await this._store(STORES.RECEIPTS, 'readonly');
    return requestToPromise(store.getAll());
  }

  async getReceiptById(id) {
    if (!id) return null;
    const { store } = await this._store(STORES.RECEIPTS, 'readonly');
    return (await requestToPromise(store.get(id))) || null;
  }

  async saveReceipt(receipt) {
    const { tx, store } = await this._store(STORES.RECEIPTS, 'readwrite');
    store.put(receipt);
    await transactionDone(tx);
    return receipt;
  }

  async deleteReceipt(id) {
    const { tx, store } = await this._store(STORES.RECEIPTS, 'readwrite');
    store.delete(id);
    await transactionDone(tx);
  }

  async getSettings() {
    const { store } = await this._store(STORES.SETTINGS, 'readonly');
    return (await requestToPromise(store.get('app_settings'))) || null;
  }

  async saveSettings(settings) {
    const { tx, store } = await this._store(STORES.SETTINGS, 'readwrite');
    store.put({ ...settings, key: 'app_settings' });
    await transactionDone(tx);
    return settings;
  }

  /**
   * Reemplaza el caché local de un hogar específico sin tocar datos locales ('local') ni otros hogares.
   */
  async replaceHouseholdCache(
    householdId,
    { months = [], products = [], snapshots = [], pantryItems = null, receipts = null }
  ) {
    if (!householdId) return;
    const db = await this.init();
    const storeNames = [STORES.MONTHS, STORES.PRODUCTS, STORES.SNAPSHOTS];
    if (Array.isArray(pantryItems)) storeNames.push(STORES.PANTRY);
    if (Array.isArray(receipts)) storeNames.push(STORES.RECEIPTS);

    const tx = db.transaction(storeNames, 'readwrite');

    const monthStore = tx.objectStore(STORES.MONTHS);
    const productStore = tx.objectStore(STORES.PRODUCTS);
    const snapStore = tx.objectStore(STORES.SNAPSHOTS);

    const [allM, allP, allS] = await Promise.all([
      requestToPromise(monthStore.getAll()),
      requestToPromise(productStore.getAll()),
      requestToPromise(snapStore.getAll()),
    ]);

    for (const m of allM) {
      if (m.householdId === householdId) monthStore.delete(m.id);
    }
    for (const p of allP) {
      if (p.householdId === householdId) productStore.delete(p.id);
    }
    for (const s of allS) {
      if (s.householdId === householdId) snapStore.delete(s.id);
    }

    for (const m of months) monthStore.put({ ...m, householdId });
    for (const p of products) productStore.put({ ...p, householdId });
    for (const s of snapshots) snapStore.put({ ...s, householdId });

    if (Array.isArray(pantryItems)) {
      const pantryStore = tx.objectStore(STORES.PANTRY);
      const allPan = await requestToPromise(pantryStore.getAll());
      for (const item of allPan) {
        if (item.householdId === householdId) pantryStore.delete(item.id);
      }
      for (const item of pantryItems) pantryStore.put({ ...item, householdId });
    }

    if (Array.isArray(receipts)) {
      const receiptStore = tx.objectStore(STORES.RECEIPTS);
      const allRec = await requestToPromise(receiptStore.getAll());
      for (const rec of allRec) {
        if (rec.householdId === householdId) receiptStore.delete(rec.id);
      }
      for (const rec of receipts) receiptStore.put({ ...rec, householdId });
    }

    await transactionDone(tx);
  }

  // ---- Sync Queue (Fase 4 ready) ----
  async getSyncQueue(householdId = null) {
    const { store } = await this._store(STORES.SYNC_QUEUE, 'readonly');
    const items = await requestToPromise(store.getAll());
    const filtered = householdId
      ? items.filter((op) => op.householdId === householdId)
      : items;
    return filtered.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  async putSyncOp(op) {
    const { tx, store } = await this._store(STORES.SYNC_QUEUE, 'readwrite');
    store.put(op);
    await transactionDone(tx);
    return op;
  }

  async deleteSyncOp(opId) {
    const { tx, store } = await this._store(STORES.SYNC_QUEUE, 'readwrite');
    store.delete(opId);
    await transactionDone(tx);
  }

  async getSyncMeta(key) {
    const { store } = await this._store(STORES.SYNC_META, 'readonly');
    return (await requestToPromise(store.get(key))) || null;
  }

  async putSyncMeta(key, value) {
    const { tx, store } = await this._store(STORES.SYNC_META, 'readwrite');
    store.put({ key, value, updatedAt: new Date().toISOString() });
    await transactionDone(tx);
  }

  /**
   * Unifica un ID local provisional de lista mensual con el ID canónico existente en Supabase
   * sin perder productos, presupuesto, historial ni operaciones pendientes en cola.
   */
  async remapMonthId(oldMonthId, canonicalMonth) {
    if (!canonicalMonth?.id || !oldMonthId || oldMonthId === canonicalMonth.id) {
      if (canonicalMonth?.id) {
        await this.saveMonth(canonicalMonth);
      }
      return canonicalMonth;
    }

    const db = await this.init();
    const tx = db.transaction(
      [STORES.MONTHS, STORES.PRODUCTS, STORES.SNAPSHOTS, STORES.SYNC_QUEUE, STORES.SETTINGS],
      'readwrite'
    );

    const monthStore = tx.objectStore(STORES.MONTHS);
    const productStore = tx.objectStore(STORES.PRODUCTS);
    const snapStore = tx.objectStore(STORES.SNAPSHOTS);
    const queueStore = tx.objectStore(STORES.SYNC_QUEUE);
    const settingsStore = tx.objectStore(STORES.SETTINGS);

    const [oldMonth, existingCanonical, oldProducts, allSnaps, allQueue, settings] = await Promise.all([
      requestToPromise(monthStore.get(oldMonthId)),
      requestToPromise(monthStore.get(canonicalMonth.id)),
      requestToPromise(productStore.index('by_monthId').getAll(oldMonthId)),
      requestToPromise(snapStore.getAll()),
      requestToPromise(queueStore.getAll()),
      requestToPromise(settingsStore.get('app_settings')),
    ]);

    const mergedBudget =
      (existingCanonical?.budget || 0) > 0
        ? existingCanonical.budget
        : (canonicalMonth.budget || 0) > 0
        ? canonicalMonth.budget
        : oldMonth?.budget || 0;

    const mergedCategoryBudgets =
      (existingCanonical?.budget || 0) > 0
        ? existingCanonical.categoryBudgets
        : (canonicalMonth.budget || 0) > 0
        ? canonicalMonth.categoryBudgets
        : oldMonth?.categoryBudgets || canonicalMonth.categoryBudgets;

    const unifiedMonth = {
      ...canonicalMonth,
      budget: mergedBudget,
      categoryBudgets: mergedCategoryBudgets,
      budgetId: canonicalMonth.budgetId || existingCanonical?.budgetId || oldMonth?.budgetId || null,
    };

    if (oldMonth) {
      monthStore.delete(oldMonthId);
    }
    monthStore.put(unifiedMonth);

    for (const prod of oldProducts) {
      productStore.put({
        ...prod,
        monthId: canonicalMonth.id,
        householdId: canonicalMonth.householdId || prod.householdId || null,
      });
    }

    for (const snap of allSnaps) {
      if (snap.monthId === oldMonthId) {
        snapStore.delete(snap.id);
        snapStore.put({
          ...snap,
          id: canonicalMonth.id,
          monthId: canonicalMonth.id,
          householdId: canonicalMonth.householdId || snap.householdId || null,
        });
      }
    }

    for (const op of allQueue) {
      if (op.entityType === 'product' && op.payload?.monthId === oldMonthId) {
        queueStore.put({
          ...op,
          payload: { ...op.payload, monthId: canonicalMonth.id },
        });
      } else if (op.entityType === 'budget' && op.entityId === oldMonthId) {
        queueStore.put({
          ...op,
          entityId: canonicalMonth.id,
          entityKey: `${op.householdId}:budget:${canonicalMonth.id}`,
          payload: { ...op.payload, id: canonicalMonth.id, budgetId: unifiedMonth.budgetId },
        });
      } else if (op.entityType === 'monthly_history' && op.payload?.monthId === oldMonthId) {
        queueStore.put({
          ...op,
          entityId: canonicalMonth.id,
          entityKey: `${op.householdId}:monthly_history:${canonicalMonth.id}`,
          payload: { ...op.payload, id: canonicalMonth.id, monthId: canonicalMonth.id },
        });
      }
    }

    if (settings) {
      const nextByScope = { ...(settings.activeMonthByScope || {}) };
      let changed = false;
      for (const [k, v] of Object.entries(nextByScope)) {
        if (v === oldMonthId) {
          nextByScope[k] = canonicalMonth.id;
          changed = true;
        }
      }
      if (settings.activeMonthId === oldMonthId || changed) {
        settingsStore.put({
          ...settings,
          activeMonthId: settings.activeMonthId === oldMonthId ? canonicalMonth.id : settings.activeMonthId,
          activeMonthByScope: nextByScope,
        });
      }
    }

    await transactionDone(tx);
    return unifiedMonth;
  }

  async exportAll() {
    const [months, products, snapshots, pantry, receipts, settings] = await Promise.all([
      this.getAllMonthsRaw(),
      this.getAllProductsRaw(),
      this.getAllSnapshotsRaw(),
      this.getAllPantryItemsRaw(),
      this.getAllReceiptsRaw(),
      this.getSettings(),
    ]);
    return {
      schemaVersion: 3,
      exportedAt: new Date().toISOString(),
      months,
      products,
      snapshots,
      pantry,
      receipts,
      settings,
    };
  }

  async importAll(payload) {
    const db = await this.init();
    const tx = db.transaction(
      [STORES.MONTHS, STORES.PRODUCTS, STORES.SNAPSHOTS, STORES.PANTRY, STORES.RECEIPTS, STORES.SETTINGS],
      'readwrite'
    );

    const monthStore = tx.objectStore(STORES.MONTHS);
    const productStore = tx.objectStore(STORES.PRODUCTS);
    const snapStore = tx.objectStore(STORES.SNAPSHOTS);
    const pantryStore = tx.objectStore(STORES.PANTRY);
    const receiptStore = tx.objectStore(STORES.RECEIPTS);
    const settingsStore = tx.objectStore(STORES.SETTINGS);

    monthStore.clear();
    productStore.clear();
    snapStore.clear();
    pantryStore.clear();
    receiptStore.clear();
    settingsStore.clear();

    for (const m of payload.months || []) monthStore.put(m);
    for (const p of payload.products || []) productStore.put(p);
    for (const s of payload.snapshots || []) snapStore.put(s);
    for (const pan of payload.pantry || []) pantryStore.put(pan);
    for (const rec of payload.receipts || []) receiptStore.put(rec);
    if (payload.settings) {
      settingsStore.put({ ...payload.settings, key: 'app_settings' });
    }

    await transactionDone(tx);
  }

  async clearAll() {
    const db = await this.init();
    const tx = db.transaction(
      [
        STORES.MONTHS,
        STORES.PRODUCTS,
        STORES.SNAPSHOTS,
        STORES.PANTRY,
        STORES.RECEIPTS,
        STORES.SETTINGS,
        STORES.SYNC_QUEUE,
        STORES.SYNC_META,
      ],
      'readwrite'
    );
    tx.objectStore(STORES.MONTHS).clear();
    tx.objectStore(STORES.PRODUCTS).clear();
    tx.objectStore(STORES.SNAPSHOTS).clear();
    tx.objectStore(STORES.PANTRY).clear();
    tx.objectStore(STORES.RECEIPTS).clear();
    tx.objectStore(STORES.SETTINGS).clear();
    tx.objectStore(STORES.SYNC_QUEUE).clear();
    tx.objectStore(STORES.SYNC_META).clear();
    await transactionDone(tx);
  }
}
