const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function getCurrentMonthKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function isValidMonthKey(monthKey) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthKey ?? ''));
}

export function parseMonthKey(monthKey) {
  if (!isValidMonthKey(monthKey)) {
    const now = getCurrentMonthKey();
    return parseMonthKey(now);
  }
  const [y, m] = monthKey.split('-').map((n) => Number.parseInt(n, 10));
  return { year: y, month: m };
}

export function getPreviousMonthKey(monthKey) {
  const { year, month } = parseMonthKey(monthKey);
  if (month === 1) {
    return `${year - 1}-12`;
  }
  return `${year}-${String(month - 1).padStart(2, '0')}`;
}

export function getNextMonthKey(monthKey) {
  const { year, month } = parseMonthKey(monthKey);
  if (month === 12) {
    return `${year + 1}-01`;
  }
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey) {
  const { year, month } = parseMonthKey(monthKey);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

export function formatShortMonthLabel(monthKey) {
  const { year, month } = parseMonthKey(monthKey);
  return `${MONTH_NAMES[month - 1].slice(0, 3)} ${String(year).slice(-2)}`;
}

export function compareMonthKeysDesc(a, b) {
  return String(b).localeCompare(String(a));
}

export function formatShortDate(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${d.getFullYear()}`;
}
