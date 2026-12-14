import { normalizeText } from '../domain/calculations.js';
import { compareProductAcrossStores, compareShoppingList, enrichOffer, scoreProductMatch } from './compare-engine.js';
import { parseFormatSpec } from './normalization.js';

/**
 * Servicio coordinador del Comparador de Precios (Líder y Tottus).
 * Combina fuentes reales autorizadas (Open Prices API + catálogo Supabase del hogar +
 * adaptador oficial/partner cuando esté configurado), sin inventar ni simular precios.
 */
export class ComparatorService {
  constructor({ openPricesProvider, catalogProvider, officialAdapter }) {
    this.openPrices = openPricesProvider;
    this.catalog = catalogProvider;
    this.official = officialAdapter;
  }

  async searchProducts({
    householdId = null,
    query = '',
    brand = '',
    category = 'all',
    formatLabel = '',
    barcode = '',
    allowStale = true,
  } = {}) {
    const warnings = [];
    const allOffers = [];
    let productMeta = null;

    const [catalogRes, openRes, officialRes] = await Promise.allSettled([
      this.catalog?.search({ householdId, query, barcode, brand, category }) ?? Promise.resolve([]),
      this.openPrices?.search({ query, barcode, brand, category }) ?? Promise.resolve({ offers: [] }),
      this.official?.searchOfficialProviders({ query, barcode }) ?? Promise.resolve({ offers: [], statuses: {} }),
    ]);

    if (catalogRes.status === 'fulfilled') {
      allOffers.push(...(catalogRes.value || []));
    } else {
      warnings.push(`Catálogo Supabase: ${catalogRes.reason?.message || 'no disponible'}`);
    }

    if (openRes.status === 'fulfilled') {
      if (openRes.value?.productMeta) productMeta = openRes.value.productMeta;
      allOffers.push(...(openRes.value?.offers || []));
    } else {
      warnings.push(`Open Prices API: ${openRes.reason?.message || 'sin conexión'}`);
    }

    if (officialRes.status === 'fulfilled') {
      allOffers.push(...(officialRes.value?.offers || []));
    }

    const sourceStatuses = officialRes.status === 'fulfilled' ? officialRes.value?.statuses || {} : {};

    // Filtro opcional por formato si el usuario especificó uno en la búsqueda
    const enriched = allOffers
      .map((o) => enrichOffer(o))
      .filter((o) => {
        if (!formatLabel) return true;
        return normalizeText(o.formatLabel).includes(normalizeText(formatLabel));
      });

    // Agrupar ofertas equivalentes (por código de barras o nombre + marca + dimensión)
    const groups = new Map();
    for (const offer of enriched) {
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
          offers: [],
        });
      }
      const g = groups.get(groupKey);
      if (!g.imageUrl && offer.imageUrl) g.imageUrl = offer.imageUrl;
      if (!g.brand && offer.brand) g.brand = offer.brand;
      g.offers.push(offer);
    }

    const querySpec = {
      name: query,
      brand,
      category: category !== 'all' ? category : '',
      barcode,
      measure: formatLabel ? parseFormatSpec({ formatLabel }) : null,
    };

    const results = [...groups.values()]
      .map((g) => {
        const comparison = compareProductAcrossStores(g.offers, { allowStale });
        const relevance = query
          ? Math.max(...g.offers.map((o) => scoreProductMatch(querySpec, o)), 0.5)
          : 1;
        return {
          ...g,
          comparison,
          relevance,
        };
      })
      .filter((r) => r.comparison.lider || r.comparison.tottus)
      .sort((a, b) => b.relevance - a.relevance);

    return {
      results,
      rawOffers: enriched,
      productMeta,
      sourceStatuses,
      warnings,
      searchedAt: new Date().toISOString(),
    };
  }

  async compareShoppingList({ householdId = null, products = [] } = {}) {
    const warnings = [];
    const allOffers = [];

    const [catalogRes, openRes] = await Promise.allSettled([
      this.catalog?.fetchOffers({ householdId }) ?? Promise.resolve([]),
      this.openPrices?.fetchChileLiderTottusPrices() ?? Promise.resolve([]),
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

    const listComparison = compareShoppingList(products, allOffers);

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

  async getPriceHistory(catalogProductId) {
    if (!this.catalog) return [];
    return this.catalog.fetchPriceHistory(catalogProductId);
  }
}
