import { normalizeText } from '../domain/calculations.js';

/**
 * Extrae contenido neto y dimensión base para normalización de precios:
 * - Peso ('weight'): normalizado a kilogramos (1 kg)
 * - Volumen ('volume'): normalizado a litros (1 L)
 * - Unidad ('count'): normalizado a 1 unidad
 */
export function parseFormatSpec({ netContent = null, contentUnit = '', formatLabel = '', name = '' } = {}) {
  const explicitUnit = normalizeUnitToken(contentUnit);
  const explicitNum = Number(netContent);
  if (Number.isFinite(explicitNum) && explicitNum > 0 && explicitUnit) {
    return toCanonicalMeasure(explicitNum, explicitUnit);
  }

  const text = `${formatLabel || ''} ${name || ''}`.trim();
  // Soporta multipack tipo "2 x 500 g" o "6x1L"
  const multiMatch = text.match(/(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(kg|kilos?|g|grs?|gramos?|l|lt|lts|litros?|ml|cc|un|u|unidades?|paq)\b/i);
  if (multiMatch) {
    const mult = Number.parseFloat(multiMatch[1].replace(',', '.'));
    const each = Number.parseFloat(multiMatch[2].replace(',', '.'));
    const unit = normalizeUnitToken(multiMatch[3]);
    if (Number.isFinite(mult) && Number.isFinite(each) && mult > 0 && each > 0 && unit) {
      return toCanonicalMeasure(mult * each, unit);
    }
  }

  const singleMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|g|grs?|gramos?|l|lt|lts|litros?|ml|cc|un|u|unidades?|paq|rollos?)\b/i);
  if (singleMatch) {
    const val = Number.parseFloat(singleMatch[1].replace(',', '.'));
    const unit = normalizeUnitToken(singleMatch[2]);
    if (Number.isFinite(val) && val > 0 && unit) {
      return toCanonicalMeasure(val, unit);
    }
  }

  return {
    dimension: 'count',
    baseAmount: 1,
    baseUnit: 'un',
    displayLabel: '1 un',
  };
}

export function normalizeUnitToken(raw) {
  const t = normalizeText(raw);
  if (t === 'kg' || t === 'kilo' || t === 'kilos') return 'kg';
  if (t === 'g' || t === 'gr' || t === 'grs' || t === 'gramo' || t === 'gramos') return 'g';
  if (t === 'l' || t === 'lt' || t === 'lts' || t === 'litro' || t === 'litros') return 'L';
  if (t === 'ml' || t === 'cc') return 'ml';
  if (t === 'un' || t === 'u' || t === 'unidad' || t === 'unidades' || t === 'paq' || t === 'rollo' || t === 'rollos') {
    return 'un';
  }
  return '';
}

function toCanonicalMeasure(amount, unit) {
  if (unit === 'kg') {
    return {
      dimension: 'weight',
      baseAmount: amount,
      baseUnit: 'kg',
      displayLabel: `${formatMeasureNumber(amount)} kg`,
    };
  }
  if (unit === 'g') {
    const kg = amount / 1000;
    return {
      dimension: 'weight',
      baseAmount: kg,
      baseUnit: 'kg',
      displayLabel: amount >= 1000 ? `${formatMeasureNumber(kg)} kg` : `${formatMeasureNumber(amount)} g`,
    };
  }
  if (unit === 'L') {
    return {
      dimension: 'volume',
      baseAmount: amount,
      baseUnit: 'L',
      displayLabel: `${formatMeasureNumber(amount)} L`,
    };
  }
  if (unit === 'ml') {
    const liters = amount / 1000;
    return {
      dimension: 'volume',
      baseAmount: liters,
      baseUnit: 'L',
      displayLabel: amount >= 1000 ? `${formatMeasureNumber(liters)} L` : `${formatMeasureNumber(amount)} ml`,
    };
  }
  return {
    dimension: 'count',
    baseAmount: amount,
    baseUnit: 'un',
    displayLabel: `${formatMeasureNumber(amount)} un`,
  };
}

function formatMeasureNumber(num) {
  const rounded = Math.round(num * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace('.', ',');
}

/**
 * Calcula el precio normalizado por 1 kg, 1 L o 1 unidad en CLP enteros.
 */
export function computeNormalizedUnitPrice(priceClp, measure) {
  const p = Number(priceClp);
  if (!Number.isFinite(p) || p <= 0) return null;
  const amount = Number(measure?.baseAmount) || 1;
  return Math.round(p / amount);
}

export function isPriceStale(fetchedAt, maxAgeDays = 14, nowMs = Date.now()) {
  if (!fetchedAt) return true;
  const ts = new Date(fetchedAt).getTime();
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts > maxAgeDays * 86400000;
}
