import {
  APP_VERSION,
  CATEGORY_MAP,
  MONTH_STATUS,
  PRODUCT_STATUS,
  createEmptyCategoryBudgets,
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
  const baseBudgets = createEmptyCategoryBudgets();
  for (const key of Object.keys(baseBudgets)) {
    baseBudgets[key] = sanitizeCLP(categoryBudgets?.[key] ?? 0);
  }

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
  const safeCategory = CATEGORY_MAP[category] ? category : 'despensa';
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
