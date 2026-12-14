import { normalizeText } from '../domain/calculations.js';
import {
  buildFeriaComparisonSummary,
  classifyMatch,
  compareProductAcrossStores,
  compareShoppingList,
  enrichOffer,
} from './compare-engine.js';
import { parseFormatSpec } from './normalization.js';

/**
 * Servicio coordinador del Comparador Inteligente Multifonte (Prioridades 1 a 5):
 * 1. Coincidencia exacta en Líder y Tottus (Open Prices + Catálogo Supabase + Adaptador oficial).
 * 2. Otras tiendas chilenas en fuentes públicas autorizadas y registros del hogar (Jumbo, Unimarc, etc.).
 * 3. Productos equivalentes (otras marcas/tamaños comparados por precio normalizado).
 * 4. Referencias públicas regionales: ODEPA (Supermercados vs Ferias libres) y estado de SERNAC.
 * 5. Historial del hogar (compras y boletas previas con cálculo de variaciones).
 */
export class ComparatorService {
  constructor({
    openPricesProvider,
    catalogProvider,
    officialAdapter,
    odepaProvider = null,
    sernacProvider = null,
    householdHistoryProvider = null,
  }) {
    this.openPrices = openPricesProvider;
    this.catalog = catalogProvider;
    this.official = officialAdapter;
    this.odepa = odepaProvider;
    this.sernac = sernacProvider;
    this.history = householdHistoryProvider;
  }

  async searchProducts({
    householdId = null,
    query = '',
    brand = '',
    category = 'all',
    formatLabel = '',
    barcode = '',
    regionId = 'all',
    allProducts = [],
    receipts = [],
    months = [],
    allowStale = true,
  } = {}) {
    const warnings = [];
    const commercialOffers = [];
    let productMeta = null;

    const cleanQuery = String(query || '').trim();
    const shouldQueryOdepa = Boolean(
      this.odepa && (cleanQuery || category === 'feria_verduras' || category === 'carnes')
    );
    const odepaQuery =
      cleanQuery || (category === 'feria_verduras' ? 'Tomate' : category === 'carnes' ? 'Pollo' : '');

    const [catalogRes, openRes, officialRes, odepaRes, historyRes] = await Promise.allSettled([
      this.catalog?.search({ householdId, query: cleanQuery, barcode, brand, category }) ??
        Promise.resolve([]),
      this.openPrices?.search({
        query: cleanQuery,
        barcode,
        brand,
        category,
        includeOtherStores: true,
      }) ?? Promise.resolve({ offers: [] }),
      this.official?.searchOfficialProviders({ query: cleanQuery, barcode }) ??
        Promise.resolve({ offers: [], statuses: {} }),
      shouldQueryOdepa
        ? this.odepa.search({ query: odepaQuery, regionId, limit: 35 })
        : Promise.resolve({ offers: [] }),
      this.history?.search({
        query: cleanQuery,
        category,
        allProducts,
        receipts,
        months,
      }) ?? Promise.resolve([]),
    ]);

    if (catalogRes.status === 'fulfilled') {
      commercialOffers.push(...(catalogRes.value || []));
    } else {
      warnings.push(`Catálogo Supabase: ${catalogRes.reason?.message || 'no disponible'}`);
    }

    if (openRes.status === 'fulfilled') {
      if (openRes.value?.productMeta) productMeta = openRes.value.productMeta;
      commercialOffers.push(...(openRes.value?.offers || []));
    } else {
      warnings.push(`Open Prices API: ${openRes.reason?.message || 'sin conexión'}`);
    }

    if (officialRes.status === 'fulfilled') {
      commercialOffers.push(...(officialRes.value?.offers || []));
    }

    let regionalReferences = [];
    if (odepaRes.status === 'fulfilled') {
      regionalReferences = (odepaRes.value?.offers || []).map((o) => enrichOffer(o));
    } else if (shouldQueryOdepa) {
      warnings.push(`ODEPA: ${odepaRes.reason?.message || 'no disponible temporalmente'}`);
    }

    let householdHistory = [];
    if (historyRes.status === 'fulfilled') {
      householdHistory = historyRes.value || [];
    }

    const sourceStatuses = officialRes.status === 'fulfilled' ? officialRes.value?.statuses || {} : {};
    const sernacInfo = this.sernac?.sourceInfo || null;

    const querySpec = {
      name: cleanQuery,
      brand,
      category: category !== 'all' ? category : '',
      barcode,
      measure: formatLabel ? parseFormatSpec({ formatLabel }) : null,
    };

    const enrichedCommercial = commercialOffers
      .map((o) => enrichOffer(o))
      .filter((o) => {
        if (!formatLabel) return true;
        return normalizeText(o.formatLabel).includes(normalizeText(formatLabel));
      })
      .map((o) => {
        const cls = cleanQuery || barcode || brand
          ? classifyMatch(querySpec, o)
          : { score: 1, matchLevel: o.barcode ? 'exact' : 'equivalent' };
        const resultType =
          o.supermarket !== 'lider' && o.supermarket !== 'tottus'
            ? 'other_store'
            : cls.matchLevel === 'equivalent' || cls.matchLevel === 'similar'
            ? 'equivalent_product'
            : 'published_real';
        return {
          ...o,
          matchLevel: cls.matchLevel || o.matchLevel || 'equivalent',
          matchScore: cls.score,
          resultType: o.resultType === 'other_store' ? 'other_store' : resultType,
        };
      });

    // Prioridad 1 (Líder y Tottus) agrupados
    const primaryOffers = enrichedCommercial.filter(
      (o) => o.supermarket === 'lider' || o.supermarket === 'tottus'
    );
    const otherStoreOffers = enrichedCommercial
      .filter((o) => o.supermarket !== 'lider' && o.supermarket !== 'tottus')
      .sort((a, b) => (a.normalizedPrice ?? a.priceClp) - (b.normalizedPrice ?? b.priceClp));

    const groups = new Map();
    for (const offer of primaryOffers) {
      const groupKey = offer.barcode
        ? `ean:${offer.barcode}`
        : `txt:${normalizeText(offer.name)}::${normalizeText(offer.brand || '')}::${offer.measure.dimension}`;

      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          key: groupKey,
          name: offer.name,
          brand: offer.brand,
          category: offer.category,
          barcode: offer.barcode,
          imageUrl: offer.imageUrl,
          formatLabel: offer.formatLabel,
          matchLevel: offer.matchLevel,
          offers: [],
        });
      }
      const g = groups.get(groupKey);
      if (!g.imageUrl && offer.imageUrl) g.imageUrl = offer.imageUrl;
      if (!g.brand && offer.brand) g.brand = offer.brand;
      if (offer.matchLevel === 'exact') g.matchLevel = 'exact';
      g.offers.push(offer);
    }

    const results = [...groups.values()]
      .map((g) => {
        const comparison = compareProductAcrossStores(g.offers, { allowStale });
        const relevance = cleanQuery || barcode
          ? Math.max(...g.offers.map((o) => o.matchScore || 0.5), 0.5)
          : 1;
        return {
          ...g,
          comparison,
          relevance,
        };
      })
      .filter((r) => r.comparison.lider || r.comparison.tottus)
      .sort((a, b) => b.relevance - a.relevance);

    // Prioridad 3: productos equivalentes / alternativas cuando no hubo match exacto o en otras marcas
    const hasExactPrimary = results.some((r) => r.matchLevel === 'exact');
    const equivalentOffers = !hasExactPrimary
      ? enrichedCommercial
          .filter(
            (o) =>
              (o.matchLevel === 'equivalent' || o.matchLevel === 'similar') &&
              (o.supermarket === 'lider' || o.supermarket === 'tottus')
          )
          .sort((a, b) => (a.normalizedPrice ?? a.priceClp) - (b.normalizedPrice ?? b.priceClp))
      : enrichedCommercial
          .filter((o) => o.matchLevel === 'equivalent')
          .sort((a, b) => (a.normalizedPrice ?? a.priceClp) - (b.normalizedPrice ?? b.priceClp));

    const feriaSummary = buildFeriaComparisonSummary({
      primaryOffers,
      otherStoreOffers,
      regionalOffers: regionalReferences,
      historyOffers: householdHistory,
    });

    const hasAnyResults =
      results.length > 0 ||
      otherStoreOffers.length > 0 ||
      equivalentOffers.length > 0 ||
      regionalReferences.length > 0 ||
      householdHistory.length > 0;

    return {
      results,
      rawOffers: enrichedCommercial,
      otherStoreOffers,
      equivalentOffers,
      regionalReferences,
      feriaSummary,
      householdHistory,
      hasAnyResults,
      productMeta,
      sourceStatuses,
      sernacInfo,
      warnings,
      searchedAt: new Date().toISOString(),
    };
  }

  async compareShoppingList({
    householdId = null,
    products = [],
    regionId = 'all',
    allProducts = [],
    receipts = [],
    months = [],
  } = {}) {
    const warnings = [];
    const allOffers = [];

    const hasFeriaOrFresh = (products || []).some(
      (p) => p.category === 'feria_verduras' || p.category === 'carnes' || p.category === 'despensa'
    );

    const [catalogRes, openRes, odepaRes, historyRes] = await Promise.allSettled([
      this.catalog?.fetchOffers({ householdId }) ?? Promise.resolve([]),
      this.openPrices?.fetchChileLiderTottusPrices({ includeOtherStores: true }) ??
        Promise.resolve([]),
      this.odepa && hasFeriaOrFresh
        ? Promise.all(
            (products || [])
              .slice(0, 6)
              .map((p) =>
                this.odepa
                  .search({ query: p.name.split(/\s+/).slice(0, 2).join(' '), regionId, limit: 6 })
                  .then((r) => r.offers || [])
                  .catch(() => [])
              )
          ).then((chunks) => chunks.flat())
        : Promise.resolve([]),
      this.history?.search({
        query: '',
        category: 'all',
        allProducts,
        receipts,
        months,
      }) ?? Promise.resolve([]),
    ]);

    if (catalogRes.status === 'fulfilled') {
      allOffers.push(...(catalogRes.value || []));
    } else {
      warnings.push(`Catálogo Supabase: ${catalogRes.reason?.message || 'no disponible'}`);
    }

    if (openRes.status === 'fulfilled') {
      allOffers.push(...(openRes.value || []));
    } else {
      warnings.push(`Open Prices API: ${openRes.reason?.message || 'sin conexión'}`);
    }

    const regionalOffers = odepaRes.status === 'fulfilled' ? odepaRes.value || [] : [];
    const historyOffers = historyRes.status === 'fulfilled' ? historyRes.value || [] : [];

    const listComparison = compareShoppingList(products, allOffers, {
      regionalOffers,
      historyOffers,
    });

    return {
      ...listComparison,
      warnings,
      comparedAt: new Date().toISOString(),
    };
  }

  async recordRealPrice(payload) {
    if (!this.catalog) {
      throw new Error('Catálogo de Supabase no disponible.');
    }
    return this.catalog.recordRealPrice(payload);
  }

  /**
   * Aprendizaje automático del comparador: cuando el hogar confirma un precio real en Líder, Tottus
   * o en otra tienda (desde boleta o compra), lo guarda en el catálogo compartido si está conectado.
   */
  async learnFromPurchase({
    householdId,
    supermarketCode = '',
    customStoreName = '',
    name,
    category = 'despensa',
    quantity = 1,
    unit = 'un',
    priceClp,
  }) {
    if (!householdId || !this.catalog || !priceClp || priceClp <= 0) return null;
    const allowedCode = ['lider', 'tottus', 'jumbo', 'santa_isabel', 'unimarc', 'acuenta', 'feria_libre'].includes(
      supermarketCode
    )
      ? supermarketCode
      : 'other_store';

    const cleanQty = Math.max(1, Number(quantity) || 1);
    const unitPrice = Math.round(Number(priceClp) / cleanQty);
    const contentUnit = ['kg', 'g', 'L', 'ml', 'un'].includes(unit) ? unit : 'un';

    return this.catalog.recordRealPrice({
      householdId,
      supermarketCode: allowedCode,
      customStoreName: allowedCode === 'other_store' ? customStoreName : '',
      name,
      category,
      netContent: 1,
      contentUnit,
      formatLabel: `1 ${contentUnit}`,
      priceClp: unitPrice,
      sourceCode: 'household_observed',
    });
  }

  async getPriceHistory(catalogProductId) {
    if (!this.catalog) return [];
    return this.catalog.fetchPriceHistory(catalogProductId);
  }
}
