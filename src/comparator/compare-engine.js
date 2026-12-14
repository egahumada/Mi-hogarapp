import { normalizeText } from '../domain/calculations.js';
import { sanitizeCLP } from '../domain/currency.js';
import { computeNormalizedUnitPrice, isPriceStale, parseFormatSpec } from './normalization.js';

export const SUPERMARKETS = {
  lider: { code: 'lider', name: 'Líder', fullName: 'Líder Chile', color: '#0071ce' },
  tottus: { code: 'tottus', name: 'Tottus', fullName: 'Tottus Chile', color: '#16a34a' },
  jumbo: { code: 'jumbo', name: 'Jumbo', fullName: 'Jumbo Chile', color: '#15803d' },
  santa_isabel: { code: 'santa_isabel', name: 'Santa Isabel', fullName: 'Santa Isabel', color: '#dc2626' },
  unimarc: { code: 'unimarc', name: 'Unimarc', fullName: 'Unimarc', color: '#b91c1c' },
  acuenta: { code: 'acuenta', name: 'aCuenta', fullName: 'SuperBodega aCuenta', color: '#2563eb' },
  feria_libre: { code: 'feria_libre', name: 'Feria Libre', fullName: 'Feria Libre / Vega', color: '#65a30d' },
  other_store: { code: 'other_store', name: 'Otro comercio', fullName: 'Otro comercio', color: '#64748b' },
};

export const RESULT_TYPE_LABELS = {
  published_real: 'Precio real publicado',
  other_store: 'Precio de otra tienda',
  equivalent_product: 'Producto equivalente',
  regional_average: 'Precio promedio regional',
  household_history: 'Precio histórico del hogar',
};

export const MATCH_LEVEL_LABELS = {
  exact: 'Producto exacto',
  equivalent: 'Producto equivalente',
  similar: 'Producto similar',
  average_reference: 'Precio promedio de referencia',
  household_history: 'Historial de compras del hogar',
};

const STOP_WORDS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'sin', 'para', 'por', 'y', 'o']);

export function tokenizeProductName(text) {
  return normalizeText(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

export function areMeasuresCompatible(a, b) {
  if (!a || !b) return false;
  return a.dimension === b.dimension;
}

/**
 * Calcula similitud entre un ítem de búsqueda/lista y una oferta de supermercado.
 * Exige compatibilidad de dimensión (peso vs peso, volumen vs volumen, unidad vs unidad)
 * cuando la consulta especifica un formato, para nunca comparar tamaños incompatibles sin normalizar.
 */
export function scoreProductMatch(querySpec, offer) {
  if (!offer) return 0;

  if (querySpec.barcode && offer.barcode && querySpec.barcode === offer.barcode) {
    return 1.0;
  }

  const qTokens = tokenizeProductName(querySpec.name || '');
  const oTokens = tokenizeProductName(`${offer.name || ''} ${offer.brand || ''}`);
  if (qTokens.length === 0 || oTokens.length === 0) return 0;

  const oSet = new Set(oTokens);
  let hits = 0;
  for (const t of qTokens) {
    if (oSet.has(t) || oTokens.some((ot) => ot.includes(t) || t.includes(ot))) {
      hits += 1;
    }
  }

  const recall = hits / qTokens.length;
  if (recall === 0) return 0;

  let brandBonus = 0;
  if (querySpec.brand && offer.brand) {
    if (normalizeText(querySpec.brand) === normalizeText(offer.brand)) {
      brandBonus = 0.15;
    }
  }

  let categoryBonus = 0;
  if (querySpec.category && offer.category && querySpec.category === offer.category) {
    categoryBonus = 0.05;
  }

  const qMeasure = querySpec.measure;
  const oMeasure = offer.measure;
  if (qMeasure && oMeasure && !areMeasuresCompatible(qMeasure, oMeasure)) {
    // Penalización fuerte si uno está en kg/L y otro en unidades sueltas sin equivalencia
    if (qMeasure.baseAmount !== 1 || qMeasure.baseUnit !== 'un') {
      return 0;
    }
  }

  return Math.min(1, recall * 0.8 + brandBonus + categoryBonus);
}

/**
 * Clasifica explícitamente el nivel de coincidencia sin confundir nombres parecidos con productos idénticos.
 * Devuelve { score, matchLevel }: 'exact' | 'equivalent' | 'similar' | 'average_reference' | 'household_history' | null.
 */
export function classifyMatch(querySpec, offer) {
  if (!offer) return { score: 0, matchLevel: null };

  if (offer.resultType === 'regional_average') {
    const score = scoreProductMatch(querySpec, offer);
    return { score, matchLevel: score >= 0.35 ? 'average_reference' : null };
  }

  if (offer.resultType === 'household_history') {
    const score = scoreProductMatch(querySpec, offer);
    return { score, matchLevel: score >= 0.4 ? 'household_history' : null };
  }

  if (querySpec.barcode && offer.barcode) {
    if (querySpec.barcode === offer.barcode) {
      return { score: 1.0, matchLevel: 'exact' };
    }
    return { score: 0.3, matchLevel: null };
  }

  const score = scoreProductMatch(querySpec, offer);
  if (score < 0.35) return { score, matchLevel: null };

  const qTokens = tokenizeProductName(querySpec.name || '');
  const oTokens = tokenizeProductName(`${offer.name || ''}`);
  const tokenHits = qTokens.filter((t) => oTokens.includes(t)).length;
  const qBrand = normalizeText(querySpec.brand || '');
  const oBrand = normalizeText(offer.brand || '');

  // Nunca considerar idénticos si tienen marcas distintas explícitas
  const brandsConflict = Boolean(qBrand && oBrand && qBrand !== oBrand);
  const brandMatches = Boolean(qBrand && oBrand && qBrand === oBrand);

  const qMeasure = querySpec.measure;
  const oMeasure = offer.measure;
  const sameDimension = areMeasuresCompatible(qMeasure, oMeasure);
  const sameSize =
    sameDimension &&
    Math.abs((qMeasure?.baseAmount || 1) - (oMeasure?.baseAmount || 1)) < 0.05;

  const isExact =
    !brandsConflict &&
    qTokens.length > 0 &&
    tokenHits === qTokens.length &&
    (!qMeasure || sameSize) &&
    (!qBrand || brandMatches);

  if (isExact && score >= 0.8) {
    return { score, matchLevel: 'exact' };
  }

  if ((!qMeasure || !oMeasure || sameDimension) && score >= 0.55) {
    return { score, matchLevel: 'equivalent' };
  }

  return { score, matchLevel: 'similar' };
}

export function buildFeriaComparisonSummary({
  primaryOffers = [],
  otherStoreOffers = [],
  regionalOffers = [],
  historyOffers = [],
} = {}) {
  const feriaRefs = regionalOffers.filter((r) => r.channelType === 'feria');
  const superRefs = regionalOffers.filter((r) => r.channelType === 'supermercado');
  const liveSuperOffers = [...primaryOffers, ...otherStoreOffers].filter(
    (o) => o.measure?.dimension === 'weight' || o.normalizedPrice > 0
  );

  if (feriaRefs.length === 0 && superRefs.length === 0) return null;

  const avgOf = (arr) =>
    arr.length > 0
      ? Math.round(arr.reduce((s, r) => s + (r.normalizedPrice || r.priceClp), 0) / arr.length)
      : null;

  const feriaAvg = avgOf(feriaRefs);
  const feriaMin = feriaRefs.length > 0 ? Math.min(...feriaRefs.map((r) => r.minPriceClp || r.priceClp)) : null;
  const feriaMax = feriaRefs.length > 0 ? Math.max(...feriaRefs.map((r) => r.maxPriceClp || r.priceClp)) : null;

  const odepaSuperAvg = avgOf(superRefs);
  const liveSuperAvg = avgOf(liveSuperOffers);
  const supermarketRefAvg = liveSuperAvg ?? odepaSuperAvg;

  const historyLatest = historyOffers[0] || null;
  const savingsAtFeriaPerUnit =
    feriaAvg && supermarketRefAvg && supermarketRefAvg > feriaAvg ? supermarketRefAvg - feriaAvg : 0;

  return {
    feriaCount: feriaRefs.length,
    feriaAvgClp: feriaAvg,
    feriaMinClp: feriaMin,
    feriaMaxClp: feriaMax,
    supermarketCount: superRefs.length + liveSuperOffers.length,
    odepaSuperAvgClp: odepaSuperAvg,
    liveSuperAvgClp: liveSuperAvg,
    supermarketRefAvgClp: supermarketRefAvg,
    historyLatest,
    savingsAtFeriaPerUnit,
    unitLabel: feriaRefs[0]?.measure?.baseUnit || superRefs[0]?.measure?.baseUnit || 'kg',
    fetchedAt: (feriaRefs[0] || superRefs[0])?.fetchedAt || null,
    regionLabel: (feriaRefs[0] || superRefs[0])?.regionName || 'Chile',
  };
}

/**
 * Selecciona la mejor oferta vigente para un supermercado dado un listado de ofertas normalizadas.
 */
export function enrichOffer(rawOffer, nowMs = Date.now()) {
  const measure =
    rawOffer.measure ||
    parseFormatSpec({
      netContent: rawOffer.netContent,
      contentUnit: rawOffer.contentUnit,
      formatLabel: rawOffer.formatLabel,
      name: rawOffer.name,
    });
  const priceClp = sanitizeCLP(rawOffer.priceClp);
  const normalizedPrice = computeNormalizedUnitPrice(priceClp, measure);
  const stale = isPriceStale(rawOffer.fetchedAt, 14, nowMs);

  return {
    ...rawOffer,
    priceClp,
    measure,
    normalizedPrice,
    isStale: stale,
  };
}

/**
 * Compara dos conjuntos de ofertas (Líder vs Tottus) para un producto equivalente.
 * Compara por precio normalizado (por kg, L o unidad) cuando los formatos difieren,
 * y nunca oculta la ausencia de datos en uno de los supermercados.
 */
export function compareProductAcrossStores(offers = [], { nowMs = Date.now(), allowStale = false } = {}) {
  const enriched = offers
    .map((o) => enrichOffer(o, nowMs))
    .filter((o) => o.priceClp > 0 && (allowStale || !o.isStale));

  const pickBestForStore = (storeCode) => {
    const candidates = enriched.filter((o) => o.supermarket === storeCode);
    if (candidates.length === 0) return null;
    return candidates.sort((a, b) => {
      // Prioriza precios vigentes sobre antiguos, luego menor precio normalizado
      if (a.isStale !== b.isStale) return a.isStale ? 1 : -1;
      return (a.normalizedPrice ?? a.priceClp) - (b.normalizedPrice ?? b.priceClp);
    })[0];
  };

  const lider = pickBestForStore('lider');
  const tottus = pickBestForStore('tottus');

  if (!lider && !tottus) {
    return {
      status: 'no_data',
      lider: null,
      tottus: null,
      cheapestStore: null,
      lowestPrice: null,
      normalizedDiff: null,
      priceDiff: null,
      potentialSavings: 0,
      comparableByNormalized: false,
      sameFormat: false,
    };
  }

  if (lider && !tottus) {
    return {
      status: 'partial_lider',
      lider,
      tottus: null,
      cheapestStore: 'lider',
      lowestPrice: lider.priceClp,
      normalizedDiff: null,
      priceDiff: null,
      potentialSavings: 0,
      comparableByNormalized: false,
      sameFormat: false,
    };
  }

  if (!lider && tottus) {
    return {
      status: 'partial_tottus',
      lider: null,
      tottus,
      cheapestStore: 'tottus',
      lowestPrice: tottus.priceClp,
      normalizedDiff: null,
      priceDiff: null,
      potentialSavings: 0,
      comparableByNormalized: false,
      sameFormat: false,
    };
  }

  const compatible = areMeasuresCompatible(lider.measure, tottus.measure);
  const sameFormat =
    compatible && Math.abs(lider.measure.baseAmount - tottus.measure.baseAmount) < 0.001;

  if (!compatible) {
    return {
      status: 'incompatible_formats',
      lider,
      tottus,
      cheapestStore: null,
      lowestPrice: null,
      normalizedDiff: null,
      priceDiff: null,
      potentialSavings: 0,
      comparableByNormalized: false,
      sameFormat: false,
    };
  }

  const liderMetric = lider.normalizedPrice;
  const tottusMetric = tottus.normalizedPrice;
  const normalizedDiff = Math.abs(liderMetric - tottusMetric);

  let cheapestStore = 'tie';
  if (liderMetric < tottusMetric) cheapestStore = 'lider';
  else if (tottusMetric < liderMetric) cheapestStore = 'tottus';

  const priceDiff = sameFormat ? Math.abs(lider.priceClp - tottus.priceClp) : null;
  const potentialSavings = sameFormat
    ? priceDiff
    : Math.round(normalizedDiff * Math.min(lider.measure.baseAmount, tottus.measure.baseAmount));

  return {
    status: 'compared',
    lider,
    tottus,
    cheapestStore,
    lowestPrice:
      cheapestStore === 'lider'
        ? lider.priceClp
        : cheapestStore === 'tottus'
        ? tottus.priceClp
        : Math.min(lider.priceClp, tottus.priceClp),
    normalizedDiff,
    priceDiff,
    potentialSavings,
    comparableByNormalized: true,
    sameFormat,
    baseUnit: lider.measure.baseUnit,
  };
}

/**
 * Compara todos los productos de una lista mensual de compras contra ofertas de Líder y Tottus.
 */
export function compareShoppingList(
  products = [],
  catalogOffers = [],
  { nowMs = Date.now(), regionalOffers = [], historyOffers = [] } = {}
) {
  const enrichedOffers = catalogOffers.map((o) => enrichOffer(o, nowMs));
  const enrichedRegional = regionalOffers.map((o) => enrichOffer(o, nowMs));
  const enrichedHistory = historyOffers.map((o) => enrichOffer(o, nowMs));

  const itemComparisons = [];
  let totalAllLider = 0;
  let totalAllTottus = 0;
  let totalMixedBest = 0;
  let totalBothMatchedLider = 0;
  let totalBothMatchedTottus = 0;
  let totalBothMatchedOptimal = 0;

  let liderAvailableCount = 0;
  let tottusAvailableCount = 0;
  let bothMatchedCount = 0;
  let missingCount = 0;
  let coveredAnySourceCount = 0;

  const recommendedForLider = [];
  const recommendedForTottus = [];

  for (const item of products) {
    const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
    const itemMeasure = parseFormatSpec({
      netContent: qty,
      contentUnit: item.unit || 'un',
      name: item.name,
    });

    const querySpec = {
      name: item.name,
      category: item.category,
      barcode: item.barcode || '',
      measure: itemMeasure,
    };

    const primaryAndAlt = enrichedOffers
      .map((offer) => ({ offer, cls: classifyMatch(querySpec, offer) }))
      .filter((x) => x.cls.score >= 0.45 && x.cls.matchLevel)
      .sort((a, b) => b.cls.score - a.cls.score);

    const primaryMatched = primaryAndAlt
      .filter((x) => x.offer.supermarket === 'lider' || x.offer.supermarket === 'tottus')
      .map((x) => ({ ...x.offer, matchLevel: x.cls.matchLevel }));

    const cmp = compareProductAcrossStores(primaryMatched, { nowMs, allowStale: true });

    // Prioridad 2: otras tiendas
    const otherStoreOffer =
      primaryAndAlt.find(
        (x) =>
          x.offer.supermarket !== 'lider' &&
          x.offer.supermarket !== 'tottus' &&
          x.offer.resultType !== 'regional_average' &&
          x.offer.resultType !== 'household_history'
      )?.offer || null;

    // Prioridad 3: equivalente / alternativa de otro tamaño o marca si falta alguno de Líder/Tottus
    const equivalentOffer =
      !cmp.lider || !cmp.tottus
        ? primaryAndAlt.find((x) => x.cls.matchLevel === 'equivalent' || x.cls.matchLevel === 'similar')
            ?.offer || null
        : null;

    // Prioridad 4: ODEPA regional (Feria libre vs Supermercado)
    const regMatches = enrichedRegional
      .map((r) => ({ r, score: scoreProductMatch(querySpec, r) }))
      .filter((x) => x.score >= 0.45)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.r);
    const odepaFeriaOffer = regMatches.find((r) => r.channelType === 'feria') || null;
    const odepaSuperOffer = regMatches.find((r) => r.channelType === 'supermercado') || null;

    // Prioridad 5: Historial del hogar
    const historyOffer =
      enrichedHistory
        .map((h) => ({ h, score: scoreProductMatch(querySpec, h) }))
        .filter((x) => x.score >= 0.45)
        .sort((a, b) => b.score - a.score)[0]?.h || null;

    const hasAnyData = Boolean(
      cmp.lider || cmp.tottus || otherStoreOffer || equivalentOffer || odepaFeriaOffer || odepaSuperOffer || historyOffer
    );
    if (hasAnyData) coveredAnySourceCount += 1;

    // Calcular costo para la cantidad de la lista
    const calcLineCost = (offer) => {
      if (!offer) return null;
      if (offer.measure.dimension === itemMeasure.dimension && itemMeasure.baseAmount > 0) {
        return Math.round((offer.normalizedPrice || offer.priceClp) * itemMeasure.baseAmount);
      }
      return offer.priceClp * qty;
    };

    const liderLineCost = calcLineCost(cmp.lider);
    const tottusLineCost = calcLineCost(cmp.tottus);

    if (liderLineCost !== null) {
      totalAllLider += liderLineCost;
      liderAvailableCount += 1;
    }
    if (tottusLineCost !== null) {
      totalAllTottus += tottusLineCost;
      tottusAvailableCount += 1;
    }

    let bestStore = cmp.cheapestStore;
    let bestLineCost = null;
    if (liderLineCost !== null && tottusLineCost !== null) {
      bothMatchedCount += 1;
      if (liderLineCost < tottusLineCost) {
        bestStore = 'lider';
        bestLineCost = liderLineCost;
        recommendedForLider.push({ item, cost: liderLineCost, savings: tottusLineCost - liderLineCost });
      } else if (tottusLineCost < liderLineCost) {
        bestStore = 'tottus';
        bestLineCost = tottusLineCost;
        recommendedForTottus.push({ item, cost: tottusLineCost, savings: liderLineCost - tottusLineCost });
      } else {
        bestStore = 'tie';
        bestLineCost = liderLineCost;
      }
      totalBothMatchedLider += liderLineCost;
      totalBothMatchedTottus += tottusLineCost;
      totalBothMatchedOptimal += bestLineCost;
      totalMixedBest += bestLineCost;
    } else if (liderLineCost !== null) {
      bestStore = 'lider';
      bestLineCost = liderLineCost;
      totalMixedBest += liderLineCost;
      recommendedForLider.push({ item, cost: liderLineCost, savings: 0 });
    } else if (tottusLineCost !== null) {
      bestStore = 'tottus';
      bestLineCost = tottusLineCost;
      totalMixedBest += tottusLineCost;
      recommendedForTottus.push({ item, cost: tottusLineCost, savings: 0 });
    } else {
      missingCount += 1;
    }

    itemComparisons.push({
      product: item,
      quantity: qty,
      liderOffer: cmp.lider,
      tottusOffer: cmp.tottus,
      liderLineCost,
      tottusLineCost,
      otherStoreOffer,
      equivalentOffer,
      odepaFeriaOffer,
      odepaSuperOffer,
      historyOffer,
      hasAnyData,
      bestStore,
      bestLineCost,
      lineSavings:
        liderLineCost !== null && tottusLineCost !== null
          ? Math.abs(liderLineCost - tottusLineCost)
          : 0,
      status: cmp.status,
    });
  }

  const singleStoreBestTotal =
    bothMatchedCount > 0 ? Math.min(totalBothMatchedLider, totalBothMatchedTottus) : 0;
  const potentialSavingsVsWorstSingle =
    bothMatchedCount > 0
      ? Math.max(totalBothMatchedLider, totalBothMatchedTottus) - totalBothMatchedOptimal
      : 0;
  const potentialSavingsMixedVsBestSingle =
    bothMatchedCount > 0 ? singleStoreBestTotal - totalBothMatchedOptimal : 0;

  return {
    items: itemComparisons,
    totalItems: products.length,
    liderAvailableCount,
    tottusAvailableCount,
    bothMatchedCount,
    missingCount,
    coveredAnySourceCount,
    totalAllLider,
    totalAllTottus,
    totalMixedBest,
    totalBothMatchedLider,
    totalBothMatchedTottus,
    totalBothMatchedOptimal,
    potentialSavings: potentialSavingsVsWorstSingle,
    potentialSavingsMixedVsBestSingle,
    recommendedStoreOverall:
      bothMatchedCount === 0
        ? null
        : totalBothMatchedLider < totalBothMatchedTottus
        ? 'lider'
        : totalBothMatchedTottus < totalBothMatchedLider
        ? 'tottus'
        : 'tie',
    recommendedForLider,
    recommendedForTottus,
  };
}
