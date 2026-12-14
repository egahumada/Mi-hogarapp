import {
  APP_VERSION,
  CATEGORY_MAP,
  MONTH_STATUS,
  PANTRY_CATEGORY_MAP,
  PRODUCT_STATUS,
  createEmptyCategoryBudgets,
  normalizeCategoryBudgets,
  normalizeShoppingCategory,
} from '../domain/constants.js';
import { parseQuantity, sanitizeCLP } from '../domain/currency.js';
import { formatMonthLabel, getCurrentMonthKey, isValidMonthKey } from '../domain/dates.js';

export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function createMonthRecord({
  id = generateId(),
  householdId = null,
  budgetId = null,
  monthKey = getCurrentMonthKey(),
  budget = 0,
  categoryBudgets = createEmptyCategoryBudgets(),
  status = MONTH_STATUS.ACTIVE,
  notes = '',
  userId = null,
  createdAt = new Date().toISOString(),
  updatedAt = new Date().toISOString(),
  closedAt = null,
} = {}) {
  const safeKey = isValidMonthKey(monthKey) ? monthKey : getCurrentMonthKey();
  const baseBudgets = normalizeCategoryBudgets(categoryBudgets);

  return {
    id,
    householdId: householdId || null,
    budgetId: budgetId || generateId(),
    monthKey: safeKey,
    label: formatMonthLabel(safeKey),
    budget: sanitizeCLP(budget),
    categoryBudgets: baseBudgets,
    status: status === MONTH_STATUS.CLOSED ? MONTH_STATUS.CLOSED : MONTH_STATUS.ACTIVE,
    notes: String(notes ?? '').trim(),
    userId,
    createdAt,
    updatedAt,
    closedAt,
  };
}

export function createProductRecord({
  id = generateId(),
  householdId = null,
  monthId,
  name,
  category = 'despensa',
  quantity = 1,
  unit = 'un',
  estimatedPrice = 0,
  actualPrice = null,
  status = PRODUCT_STATUS.PENDING,
  notes = '',
  version = 1,
  userId = null,
  updatedBy = null,
  purchasedBy = null,
  createdAt = new Date().toISOString(),
  updatedAt = new Date().toISOString(),
  purchasedAt = null,
} = {}) {
  if (!monthId) {
    throw new Error('Todo producto debe pertenecer a una lista mensual (monthId).');
  }
  const cleanName = String(name ?? '').trim();
  if (!cleanName) {
    throw new Error('El nombre del producto es obligatorio.');
  }
  const safeCategory = normalizeShoppingCategory(category);
  const isPurchased = status === PRODUCT_STATUS.PURCHASED;

  return {
    id,
    householdId: householdId || null,
    monthId,
    name: cleanName,
    category: safeCategory,
    quantity: parseQuantity(quantity),
    unit: String(unit || 'un').trim() || 'un',
    estimatedPrice: sanitizeCLP(estimatedPrice),
    actualPrice:
      actualPrice === null || actualPrice === undefined || actualPrice === ''
        ? null
        : sanitizeCLP(actualPrice),
    status: isPurchased ? PRODUCT_STATUS.PURCHASED : PRODUCT_STATUS.PENDING,
    notes: String(notes ?? '').trim(),
    version: Number(version) || 1,
    userId,
    updatedBy,
    purchasedBy: isPurchased ? purchasedBy : null,
    createdAt,
    updatedAt,
    purchasedAt: isPurchased ? purchasedAt || new Date().toISOString() : null,
  };
}

export function createHistorySnapshot({
  id,
  month,
  summary,
  savedAt = new Date().toISOString(),
} = {}) {
  return {
    id: id || month.id,
    householdId: month.householdId || null,
    monthId: month.id,
    monthKey: month.monthKey,
    label: month.label,
    budget: summary.totalBudget,
    spentReal: summary.spentReal,
    pendingEstimated: summary.pendingEstimated,
    availableBalance: summary.availableBalance,
    projectedBalance: summary.projectedBalance,
    savingsVsEstimated: summary.savingsVsEstimated,
    itemCount: summary.itemCount,
    purchasedCount: summary.purchasedCount,
    pendingCount: summary.pendingCount,
    categories: summary.categories.map((c) => ({
      id: c.id,
      label: c.label,
      budget: c.budget,
      spentReal: c.spentReal,
      pendingEstimated: c.pendingEstimated,
      itemCount: c.itemCount,
      purchasedCount: c.purchasedCount,
    })),
    userId: month.userId ?? null,
    savedAt,
  };
}

export function normalizeSnapshotCategories(categories = []) {
  if (!Array.isArray(categories)) return [];
  const merged = new Map();
  for (const raw of categories) {
    if (!raw) continue;
    const normId = normalizeShoppingCategory(raw.id);
    const meta = CATEGORY_MAP[normId];
    const prev = merged.get(normId);
    if (!prev) {
      merged.set(normId, {
        ...raw,
        id: normId,
        label: meta?.label || raw.label || normId,
      });
    } else {
      merged.set(normId, {
        ...prev,
        budget: sanitizeCLP(prev.budget) + sanitizeCLP(raw.budget),
        spentReal: sanitizeCLP(prev.spentReal) + sanitizeCLP(raw.spentReal),
        pendingEstimated: sanitizeCLP(prev.pendingEstimated) + sanitizeCLP(raw.pendingEstimated),
        itemCount: (Number(prev.itemCount) || 0) + (Number(raw.itemCount) || 0),
        purchasedCount: (Number(prev.purchasedCount) || 0) + (Number(raw.purchasedCount) || 0),
      });
    }
  }
  return Array.from(merged.values());
}

export function createPantryItemRecord({
  id = generateId(),
  householdId = null,
  name,
  category = 'despensa',
  brand = '',
  quantity = 1,
  unit = 'un',
  minStock = 1,
  expirationDate = null,
  notes = '',
  version = 1,
  userId = null,
  updatedBy = null,
  createdAt = new Date().toISOString(),
  updatedAt = new Date().toISOString(),
} = {}) {
  const cleanName = String(name ?? '').trim();
  if (!cleanName) {
    throw new Error('El nombre del producto en despensa es obligatorio.');
  }
  const safeCategory = PANTRY_CATEGORY_MAP[category] ? category : 'despensa';
  const rawQty = Number(quantity);
  const safeQty = Number.isFinite(rawQty) && rawQty >= 0 ? Math.round(rawQty) : 0;
  const rawMin = Number(minStock);
  const safeMin = Number.isFinite(rawMin) && rawMin >= 0 ? Math.round(rawMin) : 1;
  const cleanExp =
    expirationDate && /^\d{4}-\d{2}-\d{2}$/.test(String(expirationDate).trim())
      ? String(expirationDate).trim()
      : null;

  return {
    id,
    householdId: householdId || null,
    name: cleanName,
    category: safeCategory,
    brand: String(brand ?? '').trim(),
    quantity: safeQty,
    unit: String(unit || 'un').trim() || 'un',
    minStock: safeMin,
    expirationDate: cleanExp,
    notes: String(notes ?? '').trim(),
    version: Number(version) || 1,
    userId,
    updatedBy,
    createdAt,
    updatedAt,
  };
}

export function createReceiptRecord({
  id = generateId(),
  householdId = null,
  monthId = null,
  supermarket = 'Otro supermercado',
  supermarketCode = 'other',
  receiptDate = new Date().toISOString().slice(0, 10),
  totalClp = 0,
  items = [],
  ocrEngine = 'manual',
  rawText = '',
  appliedToShopping = false,
  appliedToPantry = false,
  notes = '',
  userId = null,
  createdAt = new Date().toISOString(),
  updatedAt = new Date().toISOString(),
} = {}) {
  const safeItems = (Array.isArray(items) ? items : []).map((it) => ({
    id: it.id || generateId(),
    name: String(it.name ?? '').trim() || 'Producto',
    category: normalizeShoppingCategory(it.category),
    quantity: Math.max(1, parseQuantity(it.quantity ?? 1)),
    unit: String(it.unit || 'un').trim() || 'un',
    priceClp: sanitizeCLP(it.priceClp ?? it.totalClp ?? 0),
    matchedProductId: it.matchedProductId || null,
  }));

  const computedTotal = safeItems.reduce((sum, it) => sum + sanitizeCLP(it.priceClp), 0);
  const safeTotal = sanitizeCLP(totalClp) || computedTotal;
  const cleanDate =
    receiptDate && /^\d{4}-\d{2}-\d{2}$/.test(String(receiptDate).trim())
      ? String(receiptDate).trim()
      : new Date().toISOString().slice(0, 10);

  return {
    id,
    householdId: householdId || null,
    monthId: monthId || null,
    supermarket: String(supermarket || 'Otro supermercado').trim(),
    supermarketCode: String(supermarketCode || 'other').trim(),
    receiptDate: cleanDate,
    totalClp: safeTotal,
    itemCount: safeItems.length,
    items: safeItems,
    ocrEngine: String(ocrEngine || 'manual'),
    rawText: String(rawText || ''),
    appliedToShopping: Boolean(appliedToShopping),
    appliedToPantry: Boolean(appliedToPantry),
    notes: String(notes ?? '').trim(),
    userId,
    createdAt,
    updatedAt,
  };
}

export function createDefaultSettings(overrides = {}) {
  return {
    key: 'app_settings',
    appVersion: APP_VERSION,
    currency: 'CLP',
    locale: 'es-CL',
    theme: 'auto', // 'auto' | 'light' | 'dark'
    activeMonthId: null,
    copyUsesActualPrice: true,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}
