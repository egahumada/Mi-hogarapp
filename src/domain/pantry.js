import { PANTRY_CATEGORIES, PANTRY_CATEGORY_MAP, normalizeShoppingCategory } from './constants.js';
import { normalizeText } from './calculations.js';

export function inferPantryCategory(name = '', shoppingCategory = null) {
  const n = normalizeText(name);

  if (
    /\b(leche|yogur|yogurt|queso|quesillo|mantequilla|margarina|crema|manjar|ricotta|kefir)\b/.test(n)
  ) {
    return 'lacteos';
  }
  if (
    /\b(congelad|helado|nugget|hamburguesa congelada|choclo congelado|arveja|papas fritas congel)\b/.test(n)
  ) {
    return 'congelados';
  }
  if (
    /\b(bebida|coca|pepsi|sprite|fanta|jugo|nectar|agua|cerveza|vino|te|cafe|mate|energetica|isotonica)\b/.test(n)
  ) {
    return 'bebidas';
  }
  if (
    /\b(pollo|pechuga|trutro|vacuno|carne|posta|lomo|asado|molida|cerdo|chuleta|pavo|salmon|merluza|reineta|pescado|atun|jamon|vienesa|salchicha|chorizo|longaniza)\b/.test(n)
  ) {
    return 'carnes';
  }
  if (
    /\b(papa|cebolla|tomate|lechuga|palta|limon|naranja|manzana|platano|banana|zanahoria|zapallo|cilantro|perejil|frutilla|uva|pera|mandarina|kiwi|choclo|brocoli|acelga|espinaca|ajo|pimenton|pepino|repollo|fruta|verdura)\b/.test(n)
  ) {
    return 'frutas_verduras';
  }
  if (
    /\b(detergente|cloro|lavaloza|limpiapiso|suavizante|esponja|basura|papel higienico|confort|nova|toalla papel|desinfectante|lysoform|quix|omo|ariel|jabon ropa)\b/.test(n)
  ) {
    return 'aseo';
  }

  if (shoppingCategory) {
    const norm = normalizeShoppingCategory(shoppingCategory);
    if (norm === 'feria_verduras') return 'frutas_verduras';
    if (norm === 'carnes') return 'carnes';
    if (norm === 'aseo_hogar') return 'aseo';
    if (norm === 'cuidado_personal') return 'otros';
    if (norm === 'despensa') return 'despensa';
  }

  return 'despensa';
}

export function mapPantryCategoryToShopping(pantryCatId) {
  const cat = PANTRY_CATEGORY_MAP[pantryCatId];
  return cat ? cat.shoppingCategory : 'despensa';
}

export function getTodayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getExpirationInfo(expirationDate, todayStr = getTodayIsoDate()) {
  if (!expirationDate || !/^\d{4}-\d{2}-\d{2}$/.test(expirationDate)) {
    return { status: 'none', daysLeft: null, label: '' };
  }

  const expMs = Date.parse(`${expirationDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const daysLeft = Math.round((expMs - todayMs) / 86400000);

  if (daysLeft < 0) {
    return {
      status: 'expired',
      daysLeft,
      label: `Vencido hace ${Math.abs(daysLeft)} ${Math.abs(daysLeft) === 1 ? 'día' : 'días'}`,
    };
  }
  if (daysLeft === 0) {
    return { status: 'expiring_soon', daysLeft: 0, label: 'Vence hoy' };
  }
  if (daysLeft <= 7) {
    return {
      status: 'expiring_soon',
      daysLeft,
      label: `Vence en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}`,
    };
  }
  return {
    status: 'fresh',
    daysLeft,
    label: `Vence el ${expirationDate.split('-').reverse().join('/')}`,
  };
}

export function getStockStatus(item) {
  const qty = Number(item?.quantity) || 0;
  const minStock = Math.max(0, Number(item?.minStock ?? 1));
  if (qty <= 0) return 'out';
  if (qty <= minStock) return 'low';
  return 'ok';
}

export function findMatchingPantryItem(pantryItems = [], { name = '', brand = '' } = {}) {
  const target = normalizeText(name);
  if (!target || target.length < 2) return null;

  const targetBrand = normalizeText(brand);
  const targetTokens = target.split(/\s+/).filter((t) => t.length >= 3);

  let best = null;
  let bestScore = 0;

  for (const item of pantryItems) {
    const itemName = normalizeText(item.name);
    if (!itemName) continue;

    if (itemName === target) {
      if (targetBrand && normalizeText(item.brand) === targetBrand) return item;
      return item;
    }

    const itemTokens = itemName.split(/\s+/).filter((t) => t.length >= 3);
    if (targetTokens.length === 0 || itemTokens.length === 0) continue;

    const overlap = targetTokens.filter((t) => itemTokens.includes(t)).length;
    const union = new Set([...targetTokens, ...itemTokens]).size;
    let score = union > 0 ? overlap / union : 0;

    if (itemName.includes(target) || target.includes(itemName)) {
      score = Math.max(score, 0.72);
    }

    if (score >= 0.65 && score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return best;
}

export function summarizePantry(items = [], todayStr = getTodayIsoDate()) {
  let totalItems = 0;
  let totalUnits = 0;
  let outOfStockCount = 0;
  let lowStockCount = 0;
  let expiringCount = 0;
  let expiredCount = 0;

  for (const item of items) {
    totalItems += 1;
    totalUnits += Math.max(0, Number(item.quantity) || 0);
    const stock = getStockStatus(item);
    if (stock === 'out') outOfStockCount += 1;
    else if (stock === 'low') lowStockCount += 1;

    if ((Number(item.quantity) || 0) > 0) {
      const exp = getExpirationInfo(item.expirationDate, todayStr);
      if (exp.status === 'expired') expiredCount += 1;
      else if (exp.status === 'expiring_soon') expiringCount += 1;
    }
  }

  return {
    totalItems,
    totalUnits,
    outOfStockCount,
    lowStockCount,
    expiringCount,
    expiredCount,
    alertCount: outOfStockCount + lowStockCount + expiringCount + expiredCount,
  };
}

export function filterPantryItems(
  items = [],
  { search = '', status = 'all', category = 'all', todayStr = getTodayIsoDate() } = {}
) {
  const q = normalizeText(search);
  return items.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;

    const stock = getStockStatus(item);
    const exp = getExpirationInfo(item.expirationDate, todayStr);

    if (status === 'expiring') {
      if ((Number(item.quantity) || 0) <= 0) return false;
      if (exp.status !== 'expiring_soon' && exp.status !== 'expired') return false;
    } else if (status === 'low_out') {
      if (stock !== 'out' && stock !== 'low') return false;
    } else if (status === 'out') {
      if (stock !== 'out') return false;
    }

    if (q) {
      const hay = normalizeText(`${item.name} ${item.brand || ''} ${item.notes || ''}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export { PANTRY_CATEGORIES };
