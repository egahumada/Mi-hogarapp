import { sanitizeCLP } from '../../domain/currency.js';
import { normalizeText } from '../../domain/calculations.js';
import { generateId } from '../../data/types.js';
import { parseFormatSpec } from '../normalization.js';

/**
 * Conector de catálogo y precios reales almacenados en las tablas de Supabase:
 * supermarkets, price_sources, catalog_products, product_prices y price_history.
 */
export class SupabaseCatalogProvider {
  constructor(supabaseClient) {
    this.client = supabaseClient;
    this._refsCache = null;
  }

  async _loadReferenceIds() {
    if (this._refsCache) return this._refsCache;

    const [supermarkets, sources] = await Promise.all([
      this.client.rest('/supermarkets?select=*'),
      this.client.rest('/price_sources?select=*'),
    ]);

    const supermarketByCode = new Map((supermarkets || []).map((s) => [s.code, s]));
    const sourceByCode = new Map((sources || []).map((s) => [s.code, s]));

    this._refsCache = { supermarketByCode, sourceByCode };
    return this._refsCache;
  }

  async fetchOffers({ householdId = null } = {}) {
    if (!this.client?.isConfigured || !this.client.getUser()) {
      return [];
    }

    const [refs, catalogRows, priceRows] = await Promise.all([
      this._loadReferenceIds(),
      this.client.rest('/catalog_products?select=*&order=updated_at.desc'),
      this.client.rest('/product_prices?is_current=eq.true&select=*&order=fetched_at.desc'),
    ]);

    const smById = new Map([...refs.supermarketByCode.values()].map((s) => [s.id, s]));
    const srcById = new Map([...refs.sourceByCode.values()].map((s) => [s.id, s]));
    const catById = new Map((catalogRows || []).map((c) => [c.id, c]));

    const offers = [];
    for (const p of priceRows || []) {
      if (householdId && p.household_id && p.household_id !== householdId) continue;
      const prod = catById.get(p.catalog_product_id);
      const sm = smById.get(p.supermarket_id);
      const src = srcById.get(p.source_id);
      if (!prod || !sm) continue;

      const measure = parseFormatSpec({
        netContent: prod.net_content,
        contentUnit: prod.content_unit,
        formatLabel: prod.format_label,
        name: prod.name,
      });

      const isPrimaryStore = sm.code === 'lider' || sm.code === 'tottus';
      offers.push({
        id: p.id,
        catalogProductId: prod.id,
        supermarket: sm.code,
        storeName: p.custom_store_name || sm.name || sm.code,
        isPrimaryStore,
        resultType: p.result_type || (isPrimaryStore ? 'published_real' : 'other_store'),
        matchLevel: p.match_level || (prod.barcode ? 'exact' : 'equivalent'),
        name: prod.name,
        brand: prod.brand || '',
        category: prod.category || 'despensa',
        barcode: prod.barcode || '',
        formatLabel: prod.format_label || measure.displayLabel,
        netContent: measure.baseAmount,
        contentUnit: measure.baseUnit,
        measure,
        imageUrl: prod.image_url || '',
        priceClp: sanitizeCLP(p.price_clp),
        regularPriceClp: p.regular_price_clp ? sanitizeCLP(p.regular_price_clp) : null,
        channel: p.channel || 'in_store',
        priceTier: p.price_tier || 'regular',
        promoConditions: p.promo_conditions || '',
        productUrl: p.product_url || '',
        regionName: p.region_name || '',
        communeName: p.commune_name || '',
        locationDetail: [p.commune_name, p.region_name].filter(Boolean).join(', '),
        fetchedAt: p.fetched_at,
        validUntil: p.valid_until || null,
        sourceCode: src?.code || 'household_observed',
        sourceName: src?.name || 'Registro real del hogar',
      });
    }

    return offers;
  }

  async search({ householdId = null, query = '', barcode = '', brand = '', category = '' } = {}) {
    const offers = await this.fetchOffers({ householdId });
    const q = normalizeText(query);
    const b = normalizeText(brand);
    const cleanCode = String(barcode ?? '').replace(/[^\d]/g, '');

    return offers.filter((o) => {
      if (cleanCode && o.barcode !== cleanCode) return false;
      if (category && category !== 'all' && o.category !== category) return false;
      if (b && !normalizeText(o.brand).includes(b)) return false;
      if (q) {
        const hay = normalizeText(`${o.name} ${o.brand} ${o.formatLabel} ${o.barcode}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async fetchPriceHistory(catalogProductId) {
    if (!catalogProductId || !this.client?.isConfigured || !this.client.getUser()) return [];
    const refs = await this._loadReferenceIds();
    const smById = new Map([...refs.supermarketByCode.values()].map((s) => [s.id, s]));
    const rows = await this.client.rest(
      `/price_history?catalog_product_id=eq.${encodeURIComponent(catalogProductId)}&select=*&order=recorded_at.desc`
    );
    return (rows || []).map((r) => ({
      ...r,
      supermarket: smById.get(r.supermarket_id)?.code || 'lider',
    }));
  }

  /**
   * Registra un precio real observado (boleta, góndola o enlace oficial del supermercado)
   * en catalog_products + product_prices + price_history.
   */
  async recordRealPrice({
    householdId,
    supermarketCode,
    customStoreName = '',
    name,
    brand = '',
    category = 'despensa',
    barcode = '',
    formatLabel = '',
    netContent = 1,
    contentUnit = 'un',
    imageUrl = '',
    priceClp,
    regularPriceClp = null,
    channel = 'in_store',
    priceTier = 'regular',
    promoConditions = '',
    productUrl = '',
    regionName = '',
    communeName = '',
    sourceCode = 'household_observed',
  }) {
    if (!householdId) {
      throw new Error('Debes seleccionar un hogar familiar para guardar precios compartidos.');
    }
    const cleanPrice = sanitizeCLP(priceClp);
    if (cleanPrice <= 0) {
      throw new Error('Ingresa un precio real válido en CLP.');
    }

    const userId = this.client.getUser()?.id || null;
    const refs = await this._loadReferenceIds();
    const supermarket =
      refs.supermarketByCode.get(supermarketCode) || refs.supermarketByCode.get('other_store');
    const source = refs.sourceByCode.get(sourceCode) || refs.sourceByCode.get('household_observed');
    if (!supermarket) throw new Error('Supermercado no válido.');
    if (!source) throw new Error('Fuente de precio no encontrada en Supabase.');

    const isPrimaryStore = supermarket.code === 'lider' || supermarket.code === 'tottus';
    const resultType = isPrimaryStore ? 'published_real' : 'other_store';
    const matchLevel = barcode ? 'exact' : 'equivalent';

    const measure = parseFormatSpec({ netContent, contentUnit, formatLabel, name });
    const existingCatalog = await this.client.rest(
      `/catalog_products?household_id=eq.${encodeURIComponent(householdId)}&select=*`
    );

    const matchedCatalog = (existingCatalog || []).find((c) => {
      if (barcode && c.barcode === barcode) return true;
      return (
        normalizeText(c.name) === normalizeText(name) &&
        normalizeText(c.brand || '') === normalizeText(brand || '') &&
        c.content_unit === (contentUnit || 'un')
      );
    });

    let catalogProduct = matchedCatalog;
    if (!catalogProduct) {
      const createdRows = await this.client.rest('/catalog_products', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          id: generateId(),
          household_id: householdId,
          name: String(name).trim(),
          brand: String(brand || '').trim(),
          category: category || 'despensa',
          barcode: String(barcode || '').replace(/[^\d]/g, ''),
          format_label: formatLabel || measure.displayLabel,
          net_content: Number(netContent) > 0 ? Number(netContent) : 1,
          content_unit: ['kg', 'g', 'L', 'ml', 'un'].includes(contentUnit) ? contentUnit : 'un',
          image_url: String(imageUrl || '').trim(),
          created_by: userId,
        },
      });
      catalogProduct = Array.isArray(createdRows) ? createdRows[0] : createdRows;
    }

    // Marcar precios anteriores del mismo producto/supermercado/canal como históricos
    await this.client.rest(
      `/product_prices?catalog_product_id=eq.${encodeURIComponent(catalogProduct.id)}&supermarket_id=eq.${encodeURIComponent(supermarket.id)}&channel=eq.${encodeURIComponent(channel)}&is_current=eq.true`,
      {
        method: 'PATCH',
        body: { is_current: false },
      }
    );

    const nowIso = new Date().toISOString();
    const basePriceBody = {
      id: generateId(),
      catalog_product_id: catalogProduct.id,
      supermarket_id: supermarket.id,
      source_id: source.id,
      household_id: householdId,
      price_clp: cleanPrice,
      regular_price_clp: regularPriceClp ? sanitizeCLP(regularPriceClp) : null,
      promo_conditions: String(promoConditions || '').trim(),
      channel,
      price_tier: priceTier,
      product_url: String(productUrl || '').trim(),
      fetched_at: nowIso,
      is_current: true,
      created_by: userId,
    };

    const extendedPriceBody = {
      ...basePriceBody,
      match_level: matchLevel,
      result_type: resultType,
      region_name: String(regionName || '').trim(),
      commune_name: String(communeName || '').trim(),
      custom_store_name: String(customStoreName || '').trim(),
    };

    let priceRows;
    try {
      priceRows = await this.client.rest('/product_prices', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: extendedPriceBody,
      });
    } catch {
      // Compatibilidad retroactiva si aún no se ejecutó Stage 5 SQL en Supabase
      priceRows = await this.client.rest('/product_prices', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: basePriceBody,
      });
    }

    const baseHistBody = {
      id: generateId(),
      catalog_product_id: catalogProduct.id,
      supermarket_id: supermarket.id,
      source_id: source.id,
      household_id: householdId,
      price_clp: cleanPrice,
      channel,
      price_tier: priceTier,
      promo_conditions: String(promoConditions || '').trim(),
      product_url: String(productUrl || '').trim(),
      recorded_at: nowIso,
      created_by: userId,
    };

    try {
      await this.client.rest('/price_history', {
        method: 'POST',
        body: {
          ...baseHistBody,
          match_level: matchLevel,
          result_type: resultType,
          region_name: String(regionName || '').trim(),
          commune_name: String(communeName || '').trim(),
          custom_store_name: String(customStoreName || '').trim(),
        },
      });
    } catch {
      await this.client.rest('/price_history', {
        method: 'POST',
        body: baseHistBody,
      });
    }

    return {
      catalogProduct,
      price: Array.isArray(priceRows) ? priceRows[0] : priceRows,
    };
  }
}
