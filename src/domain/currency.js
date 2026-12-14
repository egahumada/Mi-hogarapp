/**
 * Utilidades para formato y parseo de Pesos Chilenos (CLP).
 * CLP no utiliza decimales y usa punto como separador de miles ($12.500).
 */

export function sanitizeCLP(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.round(value));
  }
  const digits = String(value ?? '').replace(/[^\d]/g, '');
  if (!digits) return 0;
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

export function formatCLP(amount) {
  const num = Number(amount);
  const safe = Number.isFinite(num) ? Math.round(num) : 0;
  const sign = safe < 0 ? '-' : '';
  const absStr = Math.abs(safe)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}$${absStr}`;
}

export function formatNumberInputCLP(amount) {
  const safe = sanitizeCLP(amount);
  if (safe === 0) return '';
  return safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function parseQuantity(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : 1;
  }
  const normalized = String(value ?? '').trim().replace(',', '.');
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return Math.round(parsed * 100) / 100;
}

export function formatQuantity(quantity, unit = 'un') {
  const q = parseQuantity(quantity);
  const displayQ = Number.isInteger(q) ? String(q) : String(q).replace('.', ',');
  return `${displayQ} ${unit}`;
}
