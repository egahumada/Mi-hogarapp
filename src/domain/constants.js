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
    id: 'ropa',
    label: 'Ropa',
    color: '#6366f1',
    softBg: 'rgba(99, 102, 241, 0.12)',
    description: 'Vestuario, calzado y textiles del hogar',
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
    ropa: 0,
    cuidado_personal: 0,
  };
}
