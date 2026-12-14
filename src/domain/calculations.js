import { CATEGORIES, PRODUCT_STATUS, normalizeShoppingCategory } from './constants.js';
import { sanitizeCLP } from './currency.js';

/**
 * Calcula todos los totales financieros de un mes sin duplicar gastos reales.
 * Regla única de verdad:
 * - Solo productos con status === 'purchased' suman a spentReal (una sola vez por producto ID).
 * - Solo productos con status === 'pending' suman a pendingEstimated.
 */
export function calculateMonthSummary(month, products = []) {
  const totalBudget = sanitizeCLP(month?.budget ?? 0);
  const categoryBudgets = month?.categoryBudgets || {};
  const fallbackLegacyRopaBudget =
    !categoryBudgets.feria_verduras && categoryBudgets.ropa ? sanitizeCLP(categoryBudgets.ropa) : 0;

  const seenIds = new Set();
  const byCategory = new Map(
    CATEGORIES.map((cat) => [
      cat.id,
      {
        ...cat,
        budget:
          cat.id === 'feria_verduras'
            ? sanitizeCLP(categoryBudgets[cat.id] ?? fallbackLegacyRopaBudget)
            : sanitizeCLP(categoryBudgets[cat.id] ?? 0),
        spentReal: 0,
        pendingEstimated: 0,
        totalEstimated: 0,
        purchasedEstimated: 0,
        itemCount: 0,
        purchasedCount: 0,
        pendingCount: 0,
      },
    ])
  );

  let spentReal = 0;
  let pendingEstimated = 0;
  let totalEstimated = 0;
  let purchasedEstimated = 0;
  let purchasedCount = 0;
  let pendingCount = 0;

  for (const product of products) {
    if (!product || !product.id) continue;
    if (month?.id && product.monthId !== month.id) continue;
    if (seenIds.has(product.id)) continue;
    seenIds.add(product.id);

    const est = sanitizeCLP(product.estimatedPrice);
    const normalizedCat = normalizeShoppingCategory(product.category);
    const catBucket = byCategory.get(normalizedCat) || byCategory.get('despensa');

    catBucket.itemCount += 1;
    catBucket.totalEstimated += est;
    totalEstimated += est;

    if (product.status === PRODUCT_STATUS.PURCHASED) {
      const real =
        product.actualPrice !== null && product.actualPrice !== undefined
          ? sanitizeCLP(product.actualPrice)
          : est;
      spentReal += real;
      purchasedEstimated += est;
      purchasedCount += 1;

      catBucket.spentReal += real;
      catBucket.purchasedEstimated += est;
      catBucket.purchasedCount += 1;
    } else {
      pendingEstimated += est;
      pendingCount += 1;

      catBucket.pendingEstimated += est;
      catBucket.pendingCount += 1;
    }
  }

  const categories = CATEGORIES.map((cat) => {
    const b = byCategory.get(cat.id);
    const available = b.budget > 0 ? b.budget - b.spentReal : null;
    const progressPercent =
      b.budget > 0
        ? Math.round((b.spentReal / b.budget) * 100)
        : spentReal > 0
        ? Math.round((b.spentReal / spentReal) * 100)
        : 0;

    return {
      ...b,
      available,
      progressPercent,
      isOverBudget: b.budget > 0 && b.spentReal > b.budget,
    };
  });

  const allocatedBudgetSum = categories.reduce((sum, c) => sum + c.budget, 0);
  const unallocatedBudget = totalBudget - allocatedBudgetSum;
  const availableBalance = totalBudget - spentReal;
  const projectedTotal = spentReal + pendingEstimated;
  const projectedBalance = totalBudget - projectedTotal;
  const savingsVsEstimated = purchasedEstimated - spentReal;
  const itemCount = purchasedCount + pendingCount;

  const progressPercent =
    totalBudget > 0
      ? Math.round((spentReal / totalBudget) * 100)
      : spentReal > 0
      ? 100
      : 0;

  return {
    totalBudget,
    spentReal,
    pendingEstimated,
    totalEstimated,
    purchasedEstimated,
    availableBalance,
    projectedTotal,
    projectedBalance,
    savingsVsEstimated,
    allocatedBudgetSum,
    unallocatedBudget,
    progressPercent,
    isOverBudget: totalBudget > 0 ? spentReal > totalBudget : spentReal > 0,
    isNearLimit: totalBudget > 0 && spentReal <= totalBudget && spentReal / totalBudget >= 0.85,
    itemCount,
    purchasedCount,
    pendingCount,
    categories,
  };
}

export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function filterProducts(products = [], { search = '', status = 'all', category = 'all' } = {}) {
  const query = normalizeText(search);

  return products.filter((item) => {
    if (status !== 'all' && item.status !== status) return false;
    if (category !== 'all' && normalizeShoppingCategory(item.category) !== category) return false;
    if (query) {
      const hay = normalizeText(`${item.name} ${item.notes ?? ''}`);
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}
