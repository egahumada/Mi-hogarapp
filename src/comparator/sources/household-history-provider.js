import { normalizeText } from '../../domain/calculations.js';
import { parseQuantity, sanitizeCLP } from '../../domain/currency.js';
import { PRODUCT_STATUS, normalizeShoppingCategory } from '../../domain/constants.js';
import { computeNormalizedUnitPrice, parseFormatSpec } from '../normalization.js';

function scoreNameMatch(queryText, targetText) {
  const qTokens = normalizeText(queryText)
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const tNorm = normalizeText(targetText);
  if (!tNorm) return 0;
  if (qTokens.length === 0) return 1;

  const hits = qTokens.filter((t) => tNorm.includes(t)).length;
  return hits / qTokens.length;
}

/**
 * Prioridad 5 + Aprendizaje del hogar:
 * Consulta las compras confirmadas y boletas escaneadas de la familia en Mi Hogar,
 * calcula el último precio pagado, fecha, comercio y variación respecto a compras anteriores.
 */
export class HouseholdHistoryProvider {
  async search({
    query = '',
    category = 'all',
    allProducts = [],
    receipts = [],
    months = [],
  } = {}) {
    const monthById = new Map((months || []).map((m) => [m.id, m]));
    const events = [];

    // 1. Eventos desde boletas escaneadas (tienen supermercado y fecha exacta)
    const seenReceiptProdIds = new Set();
    for (const rec of receipts || []) {
      const recDate = rec.receiptDate ? `${rec.receiptDate}T12:00:00Z` : rec.createdAt;
      const storeName = rec.supermarket || 'Compra en supermercado';
      for (const item of rec.items || []) {
        if (item.matchedProductId) seenReceiptProdIds.add(item.matchedProductId);
        const qty = Math.max(1, parseQuantity(item.quantity ?? 1));
        const totalPaid = sanitizeCLP(item.priceClp);
        if (totalPaid <= 0) continue;

        const unitPrice = Math.round(totalPaid / qty);
        const unit = item.unit || 'un';
        const measure = parseFormatSpec({ netContent: 1, contentUnit: unit, name: item.name });

        events.push({
          id: `hist:rec:${item.id}`,
          name: item.name,
          category: normalizeShoppingCategory(item.category),
          brand: '',
          quantity: qty,
          unit,
          formatLabel: `${qty} ${unit}`,
          totalPaidClp: totalPaid,
          priceClp: unitPrice,
          measure,
          normalizedPrice: computeNormalizedUnitPrice(totalPaid, parseFormatSpec({ netContent: qty, contentUnit: unit, name: item.name })),
          storeName,
          supermarket: rec.supermarketCode || 'household_history',
          fetchedAt: recDate,
          sourceCode: 'household_receipt_history',
          sourceName: `Boleta hogar · ${storeName}`,
          originLabel: 'Boleta registrada',
        });
      }
    }

    // 2. Eventos desde productos comprados en listas mensuales (evitando duplicar los ya vinculados a boleta)
    for (const p of allProducts || []) {
      if (p.status !== PRODUCT_STATUS.PURCHASED) continue;
      if (seenReceiptProdIds.has(p.id)) continue;
      const paid =
        p.actualPrice !== null && p.actualPrice !== undefined
          ? sanitizeCLP(p.actualPrice)
          : sanitizeCLP(p.estimatedPrice);
      if (paid <= 0) continue;

      const qty = Math.max(1, parseQuantity(p.quantity ?? 1));
      const unit = p.unit || 'un';
      const unitMeasure = parseFormatSpec({ netContent: 1, contentUnit: unit, name: p.name });
      const totalMeasure = parseFormatSpec({ netContent: qty, contentUnit: unit, name: p.name });
      const monthLabel = monthById.get(p.monthId)?.label || '';

      events.push({
        id: `hist:prod:${p.id}`,
        name: p.name,
        category: normalizeShoppingCategory(p.category),
        brand: '',
        quantity: qty,
        unit,
        formatLabel: `${qty} ${unit}`,
        totalPaidClp: paid,
        priceClp: Math.round(paid / qty),
        measure: unitMeasure,
        normalizedPrice: computeNormalizedUnitPrice(paid, totalMeasure),
        storeName: monthLabel ? `Lista ${monthLabel}` : 'Compra del hogar',
        supermarket: 'household_history',
        fetchedAt: p.purchasedAt || p.updatedAt || p.createdAt,
        sourceCode: 'household_purchase_history',
        sourceName: 'Historial de compras del hogar',
        originLabel: monthLabel || 'Compra anterior',
      });
    }

    // Filtrar por búsqueda y categoría, luego agrupar por producto normalizado para calcular variaciones
    const matching = events
      .filter((ev) => {
        if (category && category !== 'all' && ev.category !== category) return false;
        if (!query) return true;
        return scoreNameMatch(query, ev.name) >= 0.5;
      })
      .sort((a, b) => String(b.fetchedAt || '').localeCompare(String(a.fetchedAt || '')));

    const byKey = new Map();
    for (const ev of matching) {
      const k = `${normalizeText(ev.name)}::${ev.measure.dimension}`;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(ev);
    }

    const summarized = [];
    for (const group of byKey.values()) {
      const latest = group[0];
      const prior = group[1] || null;
      const latestMetric = latest.normalizedPrice ?? latest.priceClp;
      const priorMetric = prior ? prior.normalizedPrice ?? prior.priceClp : null;
      const variationClp = priorMetric !== null ? latestMetric - priorMetric : null;
      const variationPct =
        priorMetric && priorMetric > 0 ? Math.round(((latestMetric - priorMetric) / priorMetric) * 100) : null;
      const avgClp = Math.round(
        group.reduce((s, e) => s + (e.normalizedPrice ?? e.priceClp), 0) / group.length
      );

      summarized.push({
        ...latest,
        supermarket: 'household_history',
        isPrimaryStore: false,
        resultType: 'household_history',
        matchLevel: 'household_history',
        channel: 'household_history',
        priceTier: 'historical',
        isHistorical: true,
        isStale: false,
        purchaseCount: group.length,
        historicalAvgNormalized: avgClp,
        previousPriceClp: priorMetric,
        variationClp,
        variationPct,
        promoConditions:
          variationPct !== null
            ? variationClp > 0
              ? `Subió ${variationPct}% vs compra anterior`
              : variationClp < 0
              ? `Bajó ${Math.abs(variationPct)}% vs compra anterior`
              : 'Sin variación vs compra anterior'
            : `${group.length} ${group.length === 1 ? 'registro en historial' : 'registros en historial'}`,
      });
    }

    return summarized;
  }
}
