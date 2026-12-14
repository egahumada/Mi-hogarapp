import { IndexedDBAdapter } from './indexeddb-adapter.js';
import {
  createDefaultSettings,
  createHistorySnapshot,
  createMonthRecord,
  createProductRecord,
} from './types.js';
import { MONTH_STATUS, PRODUCT_STATUS, createEmptyCategoryBudgets } from '../domain/constants.js';
import { calculateMonthSummary, normalizeText } from '../domain/calculations.js';
import { parseQuantity, sanitizeCLP } from '../domain/currency.js';
import { getCurrentMonthKey, getPreviousMonthKey } from '../domain/dates.js';

export class MiHogarRepository {
  constructor(adapter = new IndexedDBAdapter()) {
    this.adapter = adapter;
    this.householdId = null; // null = modo local Etapa 1; UUID = hogar compartido Etapa 2
    this.mutationListeners = new Set();
  }

  get storageName() {
    return this.householdId
      ? `${this.adapter.adapterName} + Supabase`
      : this.adapter.adapterName;
  }

  setHouseholdScope(householdId = null) {
    this.householdId = householdId || null;
  }

  onLocalMutation(listener) {
    this.mutationListeners.add(listener);
    return () => this.mutationListeners.delete(listener);
  }

  async _emitMutation(event) {
    if (!this.householdId) return;
    for (const cb of this.mutationListeners) {
      await cb({ ...event, householdId: this.householdId });
    }
  }

  async init() {
    await this.adapter.init();
  }

  _scopeKey(householdId = this.householdId) {
    return householdId || 'local';
  }

  async bootstrap(householdId = this.householdId) {
    this.householdId = householdId || null;
    await this.init();
    let settings = await this.adapter.getSettings();
    if (!settings) {
      settings = createDefaultSettings();
      await this.adapter.saveSettings(settings);
    }

    const scopeKey = this._scopeKey(this.householdId);
    const activeByScope = { ...(settings.activeMonthByScope || {}) };
    if (settings.activeMonthId && !activeByScope.local) {
      activeByScope.local = settings.activeMonthId;
    }

    let months = await this.adapter.getMonths(this.householdId);
    if (months.length === 0) {
      const currentMonth = createMonthRecord({
        householdId: this.householdId,
        monthKey: getCurrentMonthKey(),
        budget: 0,
        categoryBudgets: createEmptyCategoryBudgets(),
      });
      await this.adapter.saveMonth(currentMonth);
      await this._emitMutation({
        entityType: 'shopping_list',
        action: 'upsert',
        entityId: currentMonth.id,
        payload: currentMonth,
      });
      await this._emitMutation({
        entityType: 'budget',
        action: 'upsert',
        entityId: currentMonth.id,
        payload: currentMonth,
      });
      months = [currentMonth];
    }

    const preferredId = activeByScope[scopeKey] || (scopeKey === 'local' ? settings.activeMonthId : null);
    const activeMonth = months.find((m) => m.id === preferredId) || months[0];

    if (activeByScope[scopeKey] !== activeMonth.id || (scopeKey === 'local' && settings.activeMonthId !== activeMonth.id)) {
      activeByScope[scopeKey] = activeMonth.id;
      settings = {
        ...settings,
        activeMonthId: scopeKey === 'local' ? activeMonth.id : settings.activeMonthId,
        activeMonthByScope: activeByScope,
        updatedAt: new Date().toISOString(),
      };
      await this.adapter.saveSettings(settings);
    }

    const [products, allProducts, snapshots] = await Promise.all([
      this.adapter.getProductsByMonth(activeMonth.id),
      this.adapter.getAllProducts(this.householdId),
      this.adapter.getSnapshots(this.householdId),
    ]);

    return {
      settings,
      months,
      activeMonth,
      products,
      allProducts,
      snapshots,
    };
  }

  async setActiveMonth(monthId) {
    const month = await this.adapter.getMonthById(monthId);
    if (!month) {
      throw new Error('La lista mensual seleccionada no existe.');
    }
    const currentSettings = (await this.adapter.getSettings()) || createDefaultSettings();
    const scopeKey = this._scopeKey(month.householdId || this.householdId);
    const activeByScope = { ...(currentSettings.activeMonthByScope || {}), [scopeKey]: month.id };

    const updated = {
      ...currentSettings,
      activeMonthId: scopeKey === 'local' ? month.id : currentSettings.activeMonthId,
      activeMonthByScope: activeByScope,
      updatedAt: new Date().toISOString(),
    };
    await this.adapter.saveSettings(updated);
    return updated;
  }

  async getMonthProducts(monthId) {
    return this.adapter.getProductsByMonth(monthId);
  }

  async getAllProducts() {
    return this.adapter.getAllProducts(this.householdId);
  }

  async getMonths() {
    return this.adapter.getMonths(this.householdId);
  }

  async getSnapshots() {
    return this.adapter.getSnapshots(this.householdId);
  }

  async updateSettings(patch) {
    const current = (await this.adapter.getSettings()) || createDefaultSettings();
    const updated = {
      ...current,
      ...patch,
      key: 'app_settings',
      updatedAt: new Date().toISOString(),
    };
    await this.adapter.saveSettings(updated);
    return updated;
  }

  async createMonthlyList({
    monthKey,
    budget = 0,
    categoryBudgets,
    copyFromMonthId = null,
    copyMode = 'all',
    useActualAsEstimated = true,
    activate = true,
  }) {
    const months = await this.adapter.getMonths(this.householdId);
    const existing = months.find((m) => m.monthKey === monthKey);
    if (existing) {
      throw new Error(`Ya existe una lista mensual para ${existing.label}.`);
    }

    let inheritedCategoryBudgets = categoryBudgets;
    if (!inheritedCategoryBudgets && copyFromMonthId) {
      const sourceMonth = months.find((m) => m.id === copyFromMonthId);
      if (sourceMonth?.categoryBudgets) {
        inheritedCategoryBudgets = { ...sourceMonth.categoryBudgets };
      }
    }

    const newMonth = createMonthRecord({
      householdId: this.householdId,
      monthKey,
      budget,
      categoryBudgets: inheritedCategoryBudgets || createEmptyCategoryBudgets(),
    });
    await this.adapter.saveMonth(newMonth);
    await this._emitMutation({
      entityType: 'shopping_list',
      action: 'upsert',
      entityId: newMonth.id,
      payload: newMonth,
    });
    await this._emitMutation({
      entityType: 'budget',
      action: 'upsert',
      entityId: newMonth.id,
      payload: newMonth,
    });

    let copiedCount = 0;
    if (copyFromMonthId) {
      const res = await this.copyProductsFromMonth({
        sourceMonthId: copyFromMonthId,
        targetMonthId: newMonth.id,
        copyMode,
        useActualAsEstimated,
        skipExistingNames: false,
      });
      copiedCount = res.copiedCount;
    }

    if (activate) {
      await this.setActiveMonth(newMonth.id);
    }

    return { month: newMonth, copiedCount };
  }

  async findPreviousMonth(referenceMonthKey) {
    const months = await this.adapter.getMonths(this.householdId);
    const exactPrevKey = getPreviousMonthKey(referenceMonthKey);
    const exact = months.find((m) => m.monthKey === exactPrevKey);
    if (exact) return exact;

    return months.find((m) => m.monthKey < referenceMonthKey) || null;
  }

  async copyProductsFromMonth({
    sourceMonthId,
    targetMonthId,
    copyMode = 'all',
    useActualAsEstimated = true,
    skipExistingNames = true,
  }) {
    if (!sourceMonthId || !targetMonthId || sourceMonthId === targetMonthId) {
      throw new Error('Selecciona un mes de origen válido diferente al mes actual.');
    }

    const [sourceProducts, targetProducts] = await Promise.all([
      this.adapter.getProductsByMonth(sourceMonthId),
      this.adapter.getProductsByMonth(targetMonthId),
    ]);

    const filteredSource = sourceProducts.filter((p) => {
      if (copyMode === 'purchased') return p.status === PRODUCT_STATUS.PURCHASED;
      if (copyMode === 'pending') return p.status === PRODUCT_STATUS.PENDING;
      return true;
    });

    const existingSignatures = new Set(
      targetProducts.map((p) => `${p.category}::${normalizeText(p.name)}`)
    );

    const toCreate = [];
    let skippedCount = 0;
    const now = new Date().toISOString();

    for (const src of filteredSource) {
      const sig = `${src.category}::${normalizeText(src.name)}`;
      if (skipExistingNames && existingSignatures.has(sig)) {
        skippedCount += 1;
        continue;
      }
      existingSignatures.add(sig);

      const nextEstimated =
        useActualAsEstimated && src.actualPrice !== null && src.actualPrice !== undefined
          ? sanitizeCLP(src.actualPrice)
          : sanitizeCLP(src.estimatedPrice);

      toCreate.push(
        createProductRecord({
          householdId: this.householdId,
          monthId: targetMonthId,
          name: src.name,
          category: src.category,
          quantity: src.quantity,
          unit: src.unit,
          estimatedPrice: nextEstimated,
          actualPrice: null,
          status: PRODUCT_STATUS.PENDING,
          notes: src.notes,
          createdAt: now,
          updatedAt: now,
          purchasedAt: null,
        })
      );
    }

    if (toCreate.length > 0) {
      await this.adapter.saveProductsBulk(toCreate);
      for (const item of toCreate) {
        await this._emitMutation({
          entityType: 'product',
          action: 'upsert',
          entityId: item.id,
          payload: item,
        });
      }
    }

    return {
      copiedCount: toCreate.length,
      skippedCount,
      products: toCreate,
    };
  }

  async updateMonthBudget(monthId, { budget, categoryBudgets, notes } = {}) {
    const month = await this.adapter.getMonthById(monthId);
    if (!month) throw new Error('Mes no encontrado.');

    const updated = {
      ...month,
      budget: budget !== undefined ? sanitizeCLP(budget) : month.budget,
      categoryBudgets: categoryBudgets
        ? Object.fromEntries(
            Object.keys(createEmptyCategoryBudgets()).map((k) => [
              k,
              sanitizeCLP(categoryBudgets[k] ?? 0),
            ])
          )
        : month.categoryBudgets,
      notes: notes !== undefined ? String(notes ?? '').trim() : month.notes,
      updatedAt: new Date().toISOString(),
    };

    await this.adapter.saveMonth(updated);
    await this._emitMutation({
      entityType: 'budget',
      action: 'upsert',
      entityId: updated.id,
      payload: updated,
      baseUpdatedAt: month.updatedAt,
    });
    if (notes !== undefined) {
      await this._emitMutation({
        entityType: 'shopping_list',
        action: 'upsert',
        entityId: updated.id,
        payload: updated,
        baseUpdatedAt: month.updatedAt,
      });
    }
    return updated;
  }

  async addProduct(input) {
    const product = createProductRecord({
      ...input,
      householdId: input.householdId ?? this.householdId,
      status: input.status || PRODUCT_STATUS.PENDING,
    });
    await this.adapter.saveProduct(product);
    await this._emitMutation({
      entityType: 'product',
      action: 'upsert',
      entityId: product.id,
      payload: product,
    });
    return product;
  }

  async updateProduct(productId, patch) {
    const existing = await this.adapter.getProductById(productId);
    if (!existing) throw new Error('Producto no encontrado.');

    const nextStatus = patch.status ?? existing.status;
    const isPurchased = nextStatus === PRODUCT_STATUS.PURCHASED;

    const updated = createProductRecord({
      ...existing,
      ...patch,
      id: existing.id,
      householdId: existing.householdId ?? this.householdId,
      monthId: existing.monthId,
      createdAt: existing.createdAt,
      version: existing.version || 1,
      quantity: patch.quantity !== undefined ? parseQuantity(patch.quantity) : existing.quantity,
      estimatedPrice:
        patch.estimatedPrice !== undefined
          ? sanitizeCLP(patch.estimatedPrice)
          : existing.estimatedPrice,
      actualPrice: isPurchased
        ? patch.actualPrice !== undefined && patch.actualPrice !== null
          ? sanitizeCLP(patch.actualPrice)
          : existing.actualPrice ?? existing.estimatedPrice
        : null,
      status: nextStatus,
      purchasedAt: isPurchased ? existing.purchasedAt || new Date().toISOString() : null,
      updatedAt: new Date().toISOString(),
    });

    await this.adapter.saveProduct(updated);
    await this._emitMutation({
      entityType: 'product',
      action: 'upsert',
      entityId: updated.id,
      payload: updated,
      baseUpdatedAt: existing.updatedAt,
      baseVersion: existing.version || 1,
    });
    return updated;
  }

  async markProductPurchased(productId, actualPrice) {
    const existing = await this.adapter.getProductById(productId);
    if (!existing) throw new Error('Producto no encontrado.');

    const resolvedPrice =
      actualPrice !== undefined && actualPrice !== null && actualPrice !== ''
        ? sanitizeCLP(actualPrice)
        : sanitizeCLP(existing.estimatedPrice);

    const updated = {
      ...existing,
      status: PRODUCT_STATUS.PURCHASED,
      actualPrice: resolvedPrice,
      purchasedAt: existing.purchasedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await this.adapter.saveProduct(updated);
    await this._emitMutation({
      entityType: 'product',
      action: 'upsert',
      entityId: updated.id,
      payload: updated,
      baseUpdatedAt: existing.updatedAt,
      baseVersion: existing.version || 1,
    });
    return updated;
  }

  async markProductPending(productId) {
    const existing = await this.adapter.getProductById(productId);
    if (!existing) throw new Error('Producto no encontrado.');

    const updated = {
      ...existing,
      status: PRODUCT_STATUS.PENDING,
      actualPrice: null,
      purchasedAt: null,
      updatedAt: new Date().toISOString(),
    };

    await this.adapter.saveProduct(updated);
    await this._emitMutation({
      entityType: 'product',
      action: 'upsert',
      entityId: updated.id,
      payload: updated,
      baseUpdatedAt: existing.updatedAt,
      baseVersion: existing.version || 1,
    });
    return updated;
  }

  async deleteProduct(productId) {
    const existing = await this.adapter.getProductById(productId);
    await this.adapter.deleteProduct(productId);
    if (existing) {
      await this._emitMutation({
        entityType: 'product',
        action: 'delete',
        entityId: productId,
        payload: { id: productId, monthId: existing.monthId },
        baseUpdatedAt: existing.updatedAt,
      });
    }
  }

  async saveMonthSnapshot(monthId, { closeMonth = false } = {}) {
    const month = await this.adapter.getMonthById(monthId);
    if (!month) throw new Error('Lista mensual no encontrada.');

    const products = await this.adapter.getProductsByMonth(monthId);
    const summary = calculateMonthSummary(month, products);

    let updatedMonth = month;
    if (closeMonth) {
      updatedMonth = {
        ...month,
        status: MONTH_STATUS.CLOSED,
        closedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await this.adapter.saveMonth(updatedMonth);
      await this._emitMutation({
        entityType: 'shopping_list',
        action: 'upsert',
        entityId: updatedMonth.id,
        payload: updatedMonth,
      });
    }

    const snapshot = createHistorySnapshot({
      month: updatedMonth,
      summary,
      savedAt: new Date().toISOString(),
    });
    await this.adapter.saveSnapshot(snapshot);
    await this._emitMutation({
      entityType: 'monthly_history',
      action: 'upsert',
      entityId: snapshot.id,
      payload: snapshot,
    });
    return { month: updatedMonth, snapshot, summary };
  }

  async reopenMonth(monthId) {
    const month = await this.adapter.getMonthById(monthId);
    if (!month) throw new Error('Lista mensual no encontrada.');

    const updated = {
      ...month,
      status: MONTH_STATUS.ACTIVE,
      closedAt: null,
      updatedAt: new Date().toISOString(),
    };
    await this.adapter.saveMonth(updated);
    await this._emitMutation({
      entityType: 'shopping_list',
      action: 'upsert',
      entityId: updated.id,
      payload: updated,
    });
    return updated;
  }

  async deleteMonth(monthId) {
    const months = await this.adapter.getMonths(this.householdId);
    if (months.length <= 1) {
      throw new Error('Debe existir al menos una lista mensual.');
    }
    await this.adapter.deleteMonth(monthId);
    const remaining = await this.adapter.getMonths(this.householdId);
    const settings = await this.adapter.getSettings();
    if (settings?.activeMonthId === monthId && remaining[0]) {
      await this.setActiveMonth(remaining[0].id);
    }
  }

  async exportBackup() {
    return this.adapter.exportAll();
  }

  async importBackup(payload) {
    if (!payload || !Array.isArray(payload.months) || !Array.isArray(payload.products)) {
      throw new Error('El archivo de respaldo no tiene un formato válido de Mi Hogar.');
    }
    await this.adapter.importAll(payload);
    return this.bootstrap(this.householdId);
  }

  async resetAllData() {
    await this.adapter.clearAll();
    return this.bootstrap(this.householdId);
  }
}
