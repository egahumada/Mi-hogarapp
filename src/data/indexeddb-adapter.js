import { StorageAdapter } from './storage-adapter.js';
import { compareMonthKeysDesc } from '../domain/dates.js';

const DB_NAME = 'mi_hogar_db';
const DB_VERSION = 1;

const STORES = {
  MONTHS: 'months',
  PRODUCTS: 'products',
  SNAPSHOTS: 'snapshots',
  SETTINGS: 'settings',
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

export class IndexedDBAdapter extends StorageAdapter {
  constructor(dbName = DB_NAME) {
    super();
    this.dbName = dbName;
    this.db = null;
  }

  get adapterName() {
    return 'IndexedDB (Local)';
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

        if (!db.objectStoreNames.contains(STORES.MONTHS)) {
          const monthStore = db.createObjectStore(STORES.MONTHS, { keyPath: 'id' });
          monthStore.createIndex('by_monthKey', 'monthKey', { unique: true });
        }

        if (!db.objectStoreNames.contains(STORES.PRODUCTS)) {
          const productStore = db.createObjectStore(STORES.PRODUCTS, { keyPath: 'id' });
          productStore.createIndex('by_monthId', 'monthId', { unique: false });
          productStore.createIndex('by_category', 'category', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.SNAPSHOTS)) {
          const snapStore = db.createObjectStore(STORES.SNAPSHOTS, { keyPath: 'id' });
          snapStore.createIndex('by_monthId', 'monthId', { unique: true });
        }

        if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
          db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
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

  async getMonths() {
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

  async getAllProducts() {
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

  async getSnapshots() {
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

  async exportAll() {
    const [months, products, snapshots, settings] = await Promise.all([
      this.getMonths(),
      this.getAllProducts(),
      this.getSnapshots(),
      this.getSettings(),
    ]);
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      months,
      products,
      snapshots,
      settings,
    };
  }

  async importAll(payload) {
    const db = await this.init();
    const tx = db.transaction(
      [STORES.MONTHS, STORES.PRODUCTS, STORES.SNAPSHOTS, STORES.SETTINGS],
      'readwrite'
    );

    const monthStore = tx.objectStore(STORES.MONTHS);
    const productStore = tx.objectStore(STORES.PRODUCTS);
    const snapStore = tx.objectStore(STORES.SNAPSHOTS);
    const settingsStore = tx.objectStore(STORES.SETTINGS);

    monthStore.clear();
    productStore.clear();
    snapStore.clear();
    settingsStore.clear();

    for (const m of payload.months || []) monthStore.put(m);
    for (const p of payload.products || []) productStore.put(p);
    for (const s of payload.snapshots || []) snapStore.put(s);
    if (payload.settings) {
      settingsStore.put({ ...payload.settings, key: 'app_settings' });
    }

    await transactionDone(tx);
  }

  async clearAll() {
    const db = await this.init();
    const tx = db.transaction(
      [STORES.MONTHS, STORES.PRODUCTS, STORES.SNAPSHOTS, STORES.SETTINGS],
      'readwrite'
    );
    tx.objectStore(STORES.MONTHS).clear();
    tx.objectStore(STORES.PRODUCTS).clear();
    tx.objectStore(STORES.SNAPSHOTS).clear();
    tx.objectStore(STORES.SETTINGS).clear();
    await transactionDone(tx);
  }
}
