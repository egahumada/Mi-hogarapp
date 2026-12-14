import { normalizeText } from '../domain/calculations.js';
import { sanitizeCLP } from '../domain/currency.js';
import { getTodayIsoDate } from '../domain/pantry.js';

const IGNORE_LINE_RE =
  /\b(subtotal|sub-total|neto|exento|i\.?v\.?a\.?|vuelto|efectivo|debito|credito|redcompra|transbank|tarjeta|cambio|boleta electronica|boleta afecta|s\.?i\.?i\.?|timbre|folio|cajero|caja\b|rut\b|giro|sucursal|direccion|telefono|comuna|fecha|hora\b|ahorro total|descuento total|total a pagar|monto total|total compra|total\b|pagado|cliente|puntos|cmr|mi club|gracias por su compra|copia cliente)\b/;

const TOTAL_LINE_RE =
  /\b(?:total\s*a\s*pagar|monto\s*total|total\s*compra|total\s*venta|total\s*boleta|total)\b[^\d\n]{0,20}(\$?\s*\d{1,3}(?:[.\s]\d{3})+|\$?\s*\d{3,7})/i;

export function detectSupermarket(rawText = '') {
  const n = normalizeText(rawText);
  if (n.includes('tottus') || n.includes('hipermercado tottus')) {
    return { code: 'tottus', name: 'Tottus' };
  }
  if (
    n.includes('lider') ||
    n.includes('hiper lider') ||
    n.includes('express de lider') ||
    n.includes('walmart chile') ||
    n.includes('administradora de supermercados hiper')
  ) {
    return { code: 'lider', name: 'Líder' };
  }
  if (n.includes('super bodega acuenta') || n.includes('acuenta')) {
    return { code: 'acuenta', name: 'SuperBodega aCuenta' };
  }
  if (n.includes('santa isabel')) {
    return { code: 'santa_isabel', name: 'Santa Isabel' };
  }
  if (n.includes('jumbo') || n.includes('cencosud')) {
    return { code: 'jumbo', name: 'Jumbo' };
  }
  if (n.includes('unimarc') || n.includes('smu')) {
    return { code: 'unimarc', name: 'Unimarc' };
  }
  if (n.includes('feria') || n.includes('verduleria') || n.includes('fruteria')) {
    return { code: 'feria', name: 'Feria / Verdulería' };
  }
  return { code: 'other', name: 'Otro supermercado' };
}

export function extractReceiptDate(rawText = '', fallbackDate = getTodayIsoDate()) {
  const text = String(rawText || '');

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY
  const dmyMatch = text.match(
    /\b(0?[1-9]|[12]\d|3[01])[/-](0?[1-9]|1[0-2])[/-]((?:20)?\d{2})\b/
  );
  if (dmyMatch) {
    const year = dmyMatch[3].length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3];
    return `${year}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  return fallbackDate;
}

export function parseChileanAmount(rawAmount) {
  if (typeof rawAmount === 'number') return sanitizeCLP(rawAmount);
  const str = String(rawAmount || '').trim();
  if (!str) return 0;

  // Handle decimal price like 1890,00 -> drop ,00
  const withoutTrailingZeroDecimals = str.replace(/[.,]00$/, '');
  const digits = withoutTrailingZeroDecimals.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const val = Number.parseInt(digits, 10);
  if (!Number.isFinite(val) || val <= 0 || val > 10000000) return 0;
  return val;
}

export function classifyReceiptCategory(name = '') {
  const n = normalizeText(name);

  if (
    /\b(papa|papas|cebolla|cebollin|tomate|lechuga|palta|limon|naranja|manzana|platano|banana|zanahoria|zapallo|cilantro|perejil|frutilla|uva|pera|mandarina|kiwi|choclo|brocoli|acelga|espinaca|ajo|pimenton|pepino|repollo|betarraga|apio|verdura|fruta|feria|camote|alcachofa|esparrago|durazno|melon|sandia)\b/.test(
      n
    )
  ) {
    return 'feria_verduras';
  }

  if (
    /\b(pollo|pechuga|trutro|vacuno|carne|posta|lomo|asado|sobrecostilla|molida|cerdo|chuleta|costillar|pavo|salmon|merluza|reineta|jurel|pescado|marisco|camaron|jamon|vienesa|salchicha|chorizo|longaniza|mortadela|pate)\b/.test(
      n
    )
  ) {
    return 'carnes';
  }

  if (
    /\b(detergente|cloro|lavaloza|limpiapiso|suavizante|esponja|basura|papel higienico|confort|nova|toalla papel|servilleta|desinfectante|lysoform|quix|omo|ariel|drive|biofrescura|poett|cif|virutilla|escoba|trapero)\b/.test(
      n
    )
  ) {
    return 'aseo_hogar';
  }

  if (
    /\b(shampoo|acondicionador|jabon|pasta dental|colgate|pepsodent|cepillo|desodorante|crema|toalla femenina|cotidian|panal|pañal|alcohol gel|algodon|cotonito|prestobarba|rasuradora|protector solar|farmacia|paracetamol|ibuprofeno)\b/.test(
      n
    )
  ) {
    return 'cuidado_personal';
  }

  return 'despensa';
}

function inferUnitFromName(name = '') {
  const n = normalizeText(name);
  if (/\b\d*\s*kg\b|\bkilo/.test(n)) return 'kg';
  if (/\b\d*\s*(l|lt|lts|litro)\b/.test(n)) return 'L';
  if (/\b\d*\s*ml\b/.test(n)) return 'ml';
  if (/\b\d*\s*(g|gr|grs)\b/.test(n)) return 'g';
  if (/\bpack\b|\bpaq\b/.test(n)) return 'paq';
  if (/\bbolsa\b/.test(n)) return 'bolsa';
  if (/\bcaja\b/.test(n)) return 'caja';
  return 'un';
}

function toReadableTitle(rawName = '') {
  const cleaned = String(rawName || '')
    .replace(/^\d{7,14}\s+/, '') // strip leading EAN barcode
    .replace(/\s+\*+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

export function extractReceiptTotal(rawText = '') {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let bestTotal = 0;
  for (const line of lines) {
    const n = normalizeText(line);
    if (n.includes('subtotal') || n.includes('ahorro') || n.includes('descuento')) continue;
    const match = line.match(TOTAL_LINE_RE);
    if (match) {
      const parsed = parseChileanAmount(match[1]);
      if (parsed > 0) bestTotal = parsed;
    }
  }
  return bestTotal;
}

export function parseReceiptText(rawText = '') {
  const text = String(rawText || '').trim();
  const supermarketInfo = detectSupermarket(text);
  const receiptDate = extractReceiptDate(text);
  const explicitTotal = extractReceiptTotal(text);

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items = [];
  let pendingDescLine = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const norm = normalizeText(line);

    if (!norm || norm.length < 3) {
      pendingDescLine = null;
      continue;
    }
    if (IGNORE_LINE_RE.test(norm)) {
      pendingDescLine = null;
      continue;
    }

    // Líder / Tottus two-line multiplier format on second line:
    // e.g. "2 X 1.590   3.180" or "0,750 KG X 1.990   1.493" or "2 UN X $950  $1.900"
    const qtyDetailMatch = line.match(
      /^(\d+(?:[.,]\d+)?)\s*(?:kg|un|u|x)?\s*[xX*]\s*\$?\s*(\d{1,3}(?:[.\s]\d{3})*|\d+)(?:[^\d]*\$?\s*(\d{1,3}(?:[.\s]\d{3})*|\d+))?$/i
    );
    if (qtyDetailMatch && pendingDescLine) {
      const rawQty = Number.parseFloat(qtyDetailMatch[1].replace(',', '.'));
      const unitOrTotal = parseChileanAmount(qtyDetailMatch[3] || qtyDetailMatch[2]);
      const fallbackTotal = qtyDetailMatch[3]
        ? parseChileanAmount(qtyDetailMatch[3])
        : Math.round(rawQty * parseChileanAmount(qtyDetailMatch[2]));
      const priceClp = unitOrTotal > 0 ? unitOrTotal : fallbackTotal;
      const isWeight = /\bkg\b/i.test(line);
      const qty = isWeight ? 1 : Math.max(1, Math.round(rawQty || 1));

      if (priceClp >= 50) {
        const cleanName = toReadableTitle(pendingDescLine);
        if (cleanName && cleanName.length >= 2) {
          items.push({
            name: cleanName,
            quantity: qty,
            unit: isWeight ? 'kg' : inferUnitFromName(cleanName),
            category: classifyReceiptCategory(cleanName),
            priceClp,
          });
        }
      }
      pendingDescLine = null;
      continue;
    }

    // Single-line item ending with price: e.g. "2 X LECHE ENTERA 1L   $2.180" or "ARROZ TUCAPEL 1KG  1.890"
    const singleLineMatch = line.match(
      /^(?:(\d+)\s*[xX]\s+)?(.+?)\s{1,}\$?\s*(\d{1,3}(?:[.\s]\d{3})+|\d{3,6})(?:\s*[A-Z*]{0,3})?$/
    );
    if (singleLineMatch) {
      const rawPrefixQty = singleLineMatch[1] ? Number.parseInt(singleLineMatch[1], 10) : null;
      let descPart = singleLineMatch[2].trim();
      const priceClp = parseChileanAmount(singleLineMatch[3]);

      // Handle leading quantity without 'x': e.g. "2  YOGURT BATIDO   780"
      let qty = rawPrefixQty || 1;
      if (!rawPrefixQty) {
        const leadQtyMatch = descPart.match(/^(\d{1,2})\s+([A-Za-zÁÉÍÓÚÑáéíóúñ].+)$/);
        if (leadQtyMatch) {
          qty = Math.max(1, Number.parseInt(leadQtyMatch[1], 10));
          descPart = leadQtyMatch[2].trim();
        }
      }

      // Skip if description also contains an intermediate unit price that confused regex (still strip trailing unit price)
      descPart = descPart.replace(/\s+\$?\d{1,3}(?:[.\s]\d{3})+$/, '').trim();
      const cleanName = toReadableTitle(descPart);

      if (cleanName && /[a-záéíóúñ]/i.test(cleanName) && priceClp >= 50) {
        items.push({
          name: cleanName,
          quantity: Math.max(1, qty),
          unit: inferUnitFromName(cleanName),
          category: classifyReceiptCategory(cleanName),
          priceClp,
        });
        pendingDescLine = null;
        continue;
      }
    }

    // Otherwise, if the line has product-like letters (not just numbers/codes), hold as potential line 1 of a 2-line item
    if (/[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,}/.test(line) && !/^\d+$/.test(line.replace(/\s+/g, ''))) {
      pendingDescLine = line;
    } else {
      pendingDescLine = null;
    }
  }

  const itemsSum = items.reduce((sum, it) => sum + sanitizeCLP(it.priceClp), 0);

  return {
    supermarket: supermarketInfo.name,
    supermarketCode: supermarketInfo.code,
    receiptDate,
    totalClp: explicitTotal || itemsSum,
    recognizedTotalClp: explicitTotal,
    itemsSumClp: itemsSum,
    items,
    rawText: text,
  };
}
