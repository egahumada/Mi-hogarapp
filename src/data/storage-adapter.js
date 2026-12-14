/**
 * Contrato base de persistencia para Mi Hogar.
 * Permite intercambiar IndexedDBAdapter por SupabaseAdapter en Etapa 2 sin reescribir la app.
 */
export class StorageAdapter {
  get adapterName() {
    return 'StorageAdapter';
  }

  async init() {
    throw new Error('Not implemented: init()');
  }

  async getMonths() {
    throw new Error('Not implemented: getMonths()');
  }

  async getMonthById(_id) {
    throw new Error('Not implemented: getMonthById()');
  }

  async saveMonth(_month) {
    throw new Error('Not implemented: saveMonth()');
  }

  async deleteMonth(_id) {
    throw new Error('Not implemented: deleteMonth()');
  }

  async getProductsByMonth(_monthId) {
    throw new Error('Not implemented: getProductsByMonth()');
  }

  async getAllProducts() {
    throw new Error('Not implemented: getAllProducts()');
  }

  async getProductById(_id) {
    throw new Error('Not implemented: getProductById()');
  }

  async saveProduct(_product) {
    throw new Error('Not implemented: saveProduct()');
  }

  async saveProductsBulk(_products) {
    throw new Error('Not implemented: saveProductsBulk()');
  }

  async deleteProduct(_id) {
    throw new Error('Not implemented: deleteProduct()');
  }

  async getSnapshots() {
    throw new Error('Not implemented: getSnapshots()');
  }

  async saveSnapshot(_snapshot) {
    throw new Error('Not implemented: saveSnapshot()');
  }

  async getSettings() {
    throw new Error('Not implemented: getSettings()');
  }

  async saveSettings(_settings) {
    throw new Error('Not implemented: saveSettings()');
  }

  async exportAll() {
    throw new Error('Not implemented: exportAll()');
  }

  async importAll(_payload) {
    throw new Error('Not implemented: importAll()');
  }

  async clearAll() {
    throw new Error('Not implemented: clearAll()');
  }

  async getSyncQueue(_householdId) {
    return [];
  }

  async putSyncOp(op) {
    return op;
  }

  async deleteSyncOp(_opId) {}

  async getSyncMeta(_key) {
    return null;
  }

  async putSyncMeta(_key, _value) {}

  async remapMonthId(_oldMonthId, canonicalMonth) {
    return canonicalMonth;
  }

  async getPantryItems(_householdId = null) {
    return [];
  }

  async getPantryItemById(_id) {
    return null;
  }

  async savePantryItem(item) {
    return item;
  }

  async deletePantryItem(_id) {}

  async getReceipts(_householdId = null) {
    return [];
  }

  async getReceiptById(_id) {
    return null;
  }

  async saveReceipt(receipt) {
    return receipt;
  }

  async deleteReceipt(_id) {}
}
