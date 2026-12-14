import {
  PANTRY_CATEGORY_MAP,
  normalizeCategoryBudgets,
  normalizeShoppingCategory,
} from '../domain/constants.js';
import { parseQuantity, sanitizeCLP } from '../domain/currency.js';
import { compareMonthKeysDesc } from '../domain/dates.js';
import { generateId, normalizeSnapshotCategories } from './types.js';

export function mapRemoteListAndBudgetToMonth(listRow, budgetRow) {
  const baseBudgets = normalizeCategoryBudgets(budgetRow?.category_budgets || {});

  return {
    id: listRow.id,
    householdId: listRow.household_id,
    budgetId: budgetRow?.id || null,
    monthKey: listRow.month_key,
    label: listRow.label,
    budget: sanitizeCLP(budgetRow?.total_budget ?? 0),
    categoryBudgets: baseBudgets,
    status: listRow.status === 'closed' ? 'closed' : 'active',
    notes: listRow.notes || '',
    userId: listRow.created_by || null,
    createdAt: listRow.created_at,
    updatedAt: listRow.updated_at,
    closedAt: listRow.closed_at || null,
  };
}

export function mapRemoteProductToLocal(row) {
  return {
    id: row.id,
    householdId: row.household_id,
    monthId: row.shopping_list_id,
    name: row.name,
    category: normalizeShoppingCategory(row.category),
    quantity: parseQuantity(row.quantity),
    unit: row.unit || 'un',
    estimatedPrice: sanitizeCLP(row.estimated_price),
    actualPrice:
      row.actual_price === null || row.actual_price === undefined
        ? null
        : sanitizeCLP(row.actual_price),
    status: row.status === 'purchased' ? 'purchased' : 'pending',
    notes: row.notes || '',
    version: Number(row.version) || 1,
    userId: row.created_by || null,
    updatedBy: row.updated_by || null,
    purchasedBy: row.purchased_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    purchasedAt: row.purchased_at || null,
  };
}

export function mapRemoteHistoryToLocal(row) {
  return {
    id: row.id,
    householdId: row.household_id,
    monthId: row.shopping_list_id,
    monthKey: row.month_key,
    label: row.label,
    budget: sanitizeCLP(row.budget),
    spentReal: sanitizeCLP(row.spent_real),
    pendingEstimated: sanitizeCLP(row.pending_estimated),
    availableBalance: Number(row.available_balance) || 0,
    projectedBalance: Number(row.projected_balance) || 0,
    savingsVsEstimated: Number(row.savings_vs_estimated) || 0,
    itemCount: Number(row.item_count) || 0,
    purchasedCount: Number(row.purchased_count) || 0,
    pendingCount: Number(row.pending_count) || 0,
    categories: normalizeSnapshotCategories(row.categories),
    userId: row.created_by || null,
    savedAt: row.saved_at || row.updated_at,
  };
}

export function mapRemotePantryItemToLocal(row) {
  return {
    id: row.id,
    householdId: row.household_id,
    name: row.name,
    category: PANTRY_CATEGORY_MAP[row.category] ? row.category : 'despensa',
    brand: row.brand || '',
    quantity: Math.max(0, Math.round(Number(row.quantity) || 0)),
    unit: row.unit || 'un',
    minStock: Math.max(0, Math.round(Number(row.min_stock ?? 1))),
    expirationDate: row.expiration_date || null,
    notes: row.notes || '',
    version: Number(row.version) || 1,
    userId: row.created_by || null,
    updatedBy: row.updated_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapRemoteReceiptToLocal(row, itemsRows = []) {
  return {
    id: row.id,
    householdId: row.household_id,
    monthId: row.shopping_list_id || null,
    supermarket: row.supermarket || 'Otro supermercado',
    supermarketCode: row.supermarket_code || 'other',
    receiptDate: row.receipt_date || (row.created_at ? row.created_at.slice(0, 10) : ''),
    totalClp: sanitizeCLP(row.total_clp),
    itemCount: Number(row.item_count) || itemsRows.length,
    items: (itemsRows || []).map((it) => ({
      id: it.id,
      name: it.name,
      category: normalizeShoppingCategory(it.category),
      quantity: Math.max(1, parseQuantity(it.quantity ?? 1)),
      unit: it.unit || 'un',
      priceClp: sanitizeCLP(it.price_clp),
      matchedProductId: it.matched_product_id || null,
    })),
    ocrEngine: row.ocr_engine || 'manual',
    rawText: row.raw_text || '',
    appliedToShopping: Boolean(row.applied_to_shopping),
    appliedToPantry: Boolean(row.applied_to_pantry),
    notes: row.notes || '',
    userId: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isMissingTableError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    err?.status === 404 ||
    err?.code === '42P01' ||
    err?.code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

/**
 * Cliente de tablas compartidas en Supabase (shopping_lists, budgets, products, monthly_history, pantry_items, receipts).
 */
export class SupabaseCloudStore {
  constructor(client) {
    this.client = client;
  }

  async _safeOptionalRest(path) {
    try {
      return await this.client.rest(path);
    } catch (err) {
      if (isMissingTableError(err)) return null;
      throw err;
    }
  }

  async fetchHouseholdData(householdId) {
    const q = encodeURIComponent(householdId);
    const [lists, budgets, products, history, pantryRows, receiptRows, receiptItemRows] =
      await Promise.all([
        this.client.rest(`/shopping_lists?household_id=eq.${q}&select=*&order=month_key.desc`),
        this.client.rest(`/budgets?household_id=eq.${q}&select=*`),
        this.client.rest(`/products?household_id=eq.${q}&select=*&order=created_at.desc`),
        this.client.rest(`/monthly_history?household_id=eq.${q}&select=*&order=month_key.desc`),
        this._safeOptionalRest(`/pantry_items?household_id=eq.${q}&select=*&order=name.asc`),
        this._safeOptionalRest(`/receipts?household_id=eq.${q}&select=*&order=receipt_date.desc`),
        this._safeOptionalRest(`/receipt_items?household_id=eq.${q}&select=*`),
      ]);

    const budgetByList = new Map((budgets || []).map((b) => [b.shopping_list_id, b]));
    const months = (lists || [])
      .map((l) => mapRemoteListAndBudgetToMonth(l, budgetByList.get(l.id)))
      .sort((a, b) => compareMonthKeysDesc(a.monthKey, b.monthKey));

    const itemsByReceipt = new Map();
    if (Array.isArray(receiptItemRows)) {
      for (const it of receiptItemRows) {
        const arr = itemsByReceipt.get(it.receipt_id) || [];
        arr.push(it);
        itemsByReceipt.set(it.receipt_id, arr);
      }
    }

    return {
      months,
      products: (products || []).map(mapRemoteProductToLocal),
      snapshots: (history || []).map(mapRemoteHistoryToLocal),
      pantryItems: Array.isArray(pantryRows) ? pantryRows.map(mapRemotePantryItemToLocal) : null,
      receipts: Array.isArray(receiptRows)
        ? receiptRows.map((r) => mapRemoteReceiptToLocal(r, itemsByReceipt.get(r.id) || []))
        : null,
    };
  }

  async fetchShoppingListByMonthKey(householdId, monthKey) {
    const rows = await this.client.rest(
      `/shopping_lists?household_id=eq.${encodeURIComponent(householdId)}&month_key=eq.${encodeURIComponent(monthKey)}&select=*`
    );
    return rows?.[0] || null;
  }

  async fetchBudgetByListId(shoppingListId) {
    const rows = await this.client.rest(
      `/budgets?shopping_list_id=eq.${encodeURIComponent(shoppingListId)}&select=*`
    );
    return rows?.[0] || null;
  }

  /**
   * Operación idempotente que garantiza exactamente una lista por (household_id, month_key).
   * Si ya existe en Supabase, reutiliza su ID canónico sin violar la restricción UNIQUE.
   */
  async ensureShoppingList(householdId, month) {
    const existing = await this.fetchShoppingListByMonthKey(householdId, month.monthKey);
    if (existing) {
      if (existing.id === month.id) {
        const updatedRows = await this.client.rest(
          `/shopping_lists?id=eq.${encodeURIComponent(existing.id)}`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: {
              label: month.label,
              status: month.status === 'closed' ? 'closed' : 'active',
              notes: month.notes || '',
              closed_at: month.closedAt || null,
            },
          }
        );
        const row = Array.isArray(updatedRows) ? updatedRows[0] || existing : updatedRows || existing;
        return { row, canonicalMonthId: row.id, remappedFromId: null, existed: true };
      }

      // Ya existe otra lista con el mismo (household_id, month_key): reutilizamos su ID
      return {
        row: existing,
        canonicalMonthId: existing.id,
        remappedFromId: month.id,
        existed: true,
      };
    }

    const userId = this.client.getUser()?.id || null;
    const row = {
      id: month.id,
      household_id: householdId,
      month_key: month.monthKey,
      label: month.label,
      status: month.status === 'closed' ? 'closed' : 'active',
      notes: month.notes || '',
      created_by: month.userId || userId,
      closed_at: month.closedAt || null,
    };

    try {
      const res = await this.client.rest('/shopping_lists?on_conflict=household_id,month_key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: row,
      });
      const saved = Array.isArray(res) ? res[0] : res;
      if (saved?.id) {
        return {
          row: saved,
          canonicalMonthId: saved.id,
          remappedFromId: saved.id !== month.id ? month.id : null,
          existed: saved.id !== month.id,
        };
      }
    } catch (err) {
      const msg = String(err?.message || '').toLowerCase();
      if (
        err?.status === 409 ||
        err?.code === '23505' ||
        msg.includes('shopping_lists_household_id_month_key_key') ||
        msg.includes('duplicate key')
      ) {
        const winner = await this.fetchShoppingListByMonthKey(householdId, month.monthKey);
        if (winner) {
          return {
            row: winner,
            canonicalMonthId: winner.id,
            remappedFromId: winner.id !== month.id ? month.id : null,
            existed: true,
          };
        }
      }
      throw err;
    }

    return { row, canonicalMonthId: row.id, remappedFromId: null, existed: false };
  }

  async upsertShoppingList(householdId, month) {
    const res = await this.ensureShoppingList(householdId, month);
    return res.row;
  }

  async upsertBudget(householdId, month) {
    const userId = this.client.getUser()?.id || null;
    const listId = month.id;
    const existingBudget = await this.fetchBudgetByListId(listId);

    const row = {
      id: existingBudget?.id || month.budgetId || generateId(),
      household_id: householdId,
      shopping_list_id: listId,
      total_budget: sanitizeCLP(month.budget),
      category_budgets: month.categoryBudgets || createEmptyCategoryBudgets(),
      created_by: existingBudget?.created_by || userId,
    };

    const res = await this.client.rest('/budgets?on_conflict=shopping_list_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: row,
    });
    return Array.isArray(res) ? res[0] : res;
  }

  async fetchProductById(productId) {
    const rows = await this.client.rest(
      `/products?id=eq.${encodeURIComponent(productId)}&select=*`
    );
    return rows?.[0] ? mapRemoteProductToLocal(rows[0]) : null;
  }

  async upsertProduct(householdId, product) {
    const userId = this.client.getUser()?.id || null;
    const isPurchased = product.status === 'purchased';
    const row = {
      id: product.id,
      household_id: householdId,
      shopping_list_id: product.monthId,
      name: product.name,
      category: product.category,
      quantity: parseQuantity(product.quantity),
      unit: product.unit,
      estimated_price: sanitizeCLP(product.estimatedPrice),
      actual_price:
        isPurchased && product.actualPrice !== null && product.actualPrice !== undefined
          ? sanitizeCLP(product.actualPrice)
          : null,
      status: isPurchased ? 'purchased' : 'pending',
      notes: product.notes || '',
      created_by: product.userId || userId,
      updated_by: userId,
      purchased_by: isPurchased ? product.purchasedBy || userId : null,
      purchased_at: isPurchased ? product.purchasedAt || new Date().toISOString() : null,
    };

    const res = await this.client.rest('/products?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: row,
    });
    const saved = Array.isArray(res) ? res[0] : res;
    return saved ? mapRemoteProductToLocal(saved) : null;
  }

  async deleteProduct(productId) {
    await this.client.rest(`/products?id=eq.${encodeURIComponent(productId)}`, {
      method: 'DELETE',
    });
  }

  async upsertHistorySnapshot(householdId, snapshot) {
    const userId = this.client.getUser()?.id || null;
    const row = {
      id: snapshot.id,
      household_id: householdId,
      shopping_list_id: snapshot.monthId,
      month_key: snapshot.monthKey,
      label: snapshot.label,
      budget: sanitizeCLP(snapshot.budget),
      spent_real: sanitizeCLP(snapshot.spentReal),
      pending_estimated: sanitizeCLP(snapshot.pendingEstimated),
      available_balance: Number(snapshot.availableBalance) || 0,
      projected_balance: Number(snapshot.projectedBalance) || 0,
      savings_vs_estimated: Number(snapshot.savingsVsEstimated) || 0,
      item_count: Number(snapshot.itemCount) || 0,
      purchased_count: Number(snapshot.purchasedCount) || 0,
      pending_count: Number(snapshot.pendingCount) || 0,
      categories: snapshot.categories || [],
      created_by: snapshot.userId || userId,
      saved_at: snapshot.savedAt || new Date().toISOString(),
    };

    const res = await this.client.rest('/monthly_history?on_conflict=shopping_list_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: row,
    });
    const saved = Array.isArray(res) ? res[0] : res;
    return saved ? mapRemoteHistoryToLocal(saved) : null;
  }

  // ---- Pantry Items (Despensa compartida) ----
  async fetchPantryItemById(itemId) {
    const rows = await this._safeOptionalRest(
      `/pantry_items?id=eq.${encodeURIComponent(itemId)}&select=*`
    );
    return rows?.[0] ? mapRemotePantryItemToLocal(rows[0]) : null;
  }

  async upsertPantryItem(householdId, item) {
    const userId = this.client.getUser()?.id || null;
    const row = {
      id: item.id,
      household_id: householdId,
      name: item.name,
      category: item.category || 'despensa',
      brand: item.brand || '',
      quantity: Math.max(0, Math.round(Number(item.quantity) || 0)),
      unit: item.unit || 'un',
      min_stock: Math.max(0, Math.round(Number(item.minStock ?? 1))),
      expiration_date: item.expirationDate || null,
      notes: item.notes || '',
      created_by: item.userId || userId,
      updated_by: userId,
    };

    const res = await this.client.rest('/pantry_items?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: row,
    });
    const saved = Array.isArray(res) ? res[0] : res;
    return saved ? mapRemotePantryItemToLocal(saved) : null;
  }

  async deletePantryItem(itemId) {
    await this.client.rest(`/pantry_items?id=eq.${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
  }

  // ---- Receipts (Boletas escaneadas) ----
  async fetchReceiptById(receiptId) {
    const rows = await this._safeOptionalRest(
      `/receipts?id=eq.${encodeURIComponent(receiptId)}&select=*`
    );
    if (!rows?.[0]) return null;
    const itemRows = await this._safeOptionalRest(
      `/receipt_items?receipt_id=eq.${encodeURIComponent(receiptId)}&select=*`
    );
    return mapRemoteReceiptToLocal(rows[0], itemRows || []);
  }

  async upsertReceipt(householdId, receipt) {
    const userId = this.client.getUser()?.id || null;
    const items = Array.isArray(receipt.items) ? receipt.items : [];
    const row = {
      id: receipt.id,
      household_id: householdId,
      shopping_list_id: receipt.monthId || null,
      supermarket: receipt.supermarket || 'Otro supermercado',
      supermarket_code: receipt.supermarketCode || 'other',
      receipt_date: receipt.receiptDate || new Date().toISOString().slice(0, 10),
      total_clp: sanitizeCLP(receipt.totalClp),
      item_count: items.length,
      ocr_engine: receipt.ocrEngine || 'manual',
      raw_text: receipt.rawText || '',
      applied_to_shopping: Boolean(receipt.appliedToShopping),
      applied_to_pantry: Boolean(receipt.appliedToPantry),
      notes: receipt.notes || '',
      created_by: receipt.userId || userId,
    };

    const res = await this.client.rest('/receipts?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: row,
    });
    const savedRow = Array.isArray(res) ? res[0] : res || row;

    // Replace items cleanly for this receipt
    await this.client.rest(`/receipt_items?receipt_id=eq.${encodeURIComponent(savedRow.id)}`, {
      method: 'DELETE',
    });

    let savedItems = [];
    if (items.length > 0) {
      const itemPayload = items.map((it) => ({
        id: it.id || generateId(),
        receipt_id: savedRow.id,
        household_id: householdId,
        name: it.name,
        category: normalizeShoppingCategory(it.category),
        quantity: Math.max(1, parseQuantity(it.quantity ?? 1)),
        unit: it.unit || 'un',
        price_clp: sanitizeCLP(it.priceClp),
        matched_product_id: it.matchedProductId || null,
      }));
      const inserted = await this.client.rest('/receipt_items?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: itemPayload,
      });
      savedItems = Array.isArray(inserted) ? inserted : itemPayload;
    }

    return mapRemoteReceiptToLocal(savedRow, savedItems);
  }

  async deleteReceipt(receiptId) {
    await this.client.rest(`/receipts?id=eq.${encodeURIComponent(receiptId)}`, {
      method: 'DELETE',
    });
  }
}
