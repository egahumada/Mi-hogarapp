export const APP_VERSION = '1.0.0';

export const CATEGORIES = [
  {
    id: 'despensa',
    label: 'Despensa',
    color: '#d97706',
    softBg: 'rgba(217, 119, 6, 0.12)',
    description: 'Abarrotes, granos, bebidas y básicos',
  },
  {
    id: 'carnes',
    label: 'Carnes',
    color: '#e11d48',
    softBg: 'rgba(225, 29, 72, 0.12)',
    description: 'Vacuno, pollo, cerdo, pescados y cecinas',
  },
  {
    id: 'aseo_hogar',
    label: 'Aseo del hogar',
    color: '#0284c7',
    softBg: 'rgba(2, 132, 199, 0.12)',
    description: 'Detergente, cloro, papel y limpieza',
  },
  {
    id: 'feria_verduras',
    label: 'Feria y Verduras',
    color: '#65a30d',
    softBg: 'rgba(101, 163, 13, 0.14)',
    description: 'Frutas, verduras, papas, cebollas, tomates, lechugas y feria',
  },
  {
    id: 'cuidado_personal',
    label: 'Cuidado personal',
    color: '#059669',
    softBg: 'rgba(5, 150, 105, 0.12)',
    description: 'Higiene, farmacia básica y cuidado diario',
  },
];

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export const LEGACY_CATEGORY_MAP = {
  ropa: 'feria_verduras',
};

export function normalizeShoppingCategory(category) {
  const mapped = LEGACY_CATEGORY_MAP[category] || category;
  return CATEGORY_MAP[mapped] ? mapped : 'despensa';
}

export const PANTRY_CATEGORIES = [
  { id: 'frutas_verduras', label: 'Frutas y verduras', color: '#65a30d', shoppingCategory: 'feria_verduras' },
  { id: 'carnes', label: 'Carnes', color: '#e11d48', shoppingCategory: 'carnes' },
  { id: 'lacteos', label: 'Lácteos', color: '#0ea5e9', shoppingCategory: 'despensa' },
  { id: 'despensa', label: 'Despensa', color: '#d97706', shoppingCategory: 'despensa' },
  { id: 'congelados', label: 'Congelados', color: '#06b6d4', shoppingCategory: 'despensa' },
  { id: 'bebidas', label: 'Bebidas', color: '#8b5cf6', shoppingCategory: 'despensa' },
  { id: 'aseo', label: 'Aseo', color: '#0284c7', shoppingCategory: 'aseo_hogar' },
  { id: 'otros', label: 'Otros', color: '#64748b', shoppingCategory: 'cuidado_personal' },
];

export const PANTRY_CATEGORY_MAP = Object.fromEntries(
  PANTRY_CATEGORIES.map((c) => [c.id, c])
);

export const UNITS = [
  { id: 'un', label: 'un (unidad)' },
  { id: 'kg', label: 'kg (kilos)' },
  { id: 'g', label: 'g (gramos)' },
  { id: 'L', label: 'L (litros)' },
  { id: 'ml', label: 'ml (mililitros)' },
  { id: 'paq', label: 'paq (paquete)' },
  { id: 'caja', label: 'caja' },
  { id: 'bolsa', label: 'bolsa' },
];

export const PRODUCT_STATUS = {
  PENDING: 'pending',
  PURCHASED: 'purchased',
};

export const MONTH_STATUS = {
  ACTIVE: 'active',
  CLOSED: 'closed',
};

export function createEmptyCategoryBudgets() {
  return {
    despensa: 0,
    carnes: 0,
    aseo_hogar: 0,
    feria_verduras: 0,
    cuidado_personal: 0,
  };
}

export function normalizeCategoryBudgets(rawBudgets = {}) {
  const next = createEmptyCategoryBudgets();
  for (const key of Object.keys(next)) {
    next[key] = Number(rawBudgets?.[key] ?? 0) || 0;
  }
  // Migrar saldo histórico de categoría legacy 'ropa' hacia 'feria_verduras' sin perder presupuesto
  if (rawBudgets && Number(rawBudgets.ropa) > 0 && !Number(rawBudgets.feria_verduras)) {
    next.feria_verduras = Number(rawBudgets.ropa) || 0;
  }
  return next;
}
