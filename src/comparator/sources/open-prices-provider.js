import { normalizeText } from '../../domain/calculations.js';
import { sanitizeCLP } from '../../domain/currency.js';
import { parseFormatSpec } from '../normalization.js';

const OPEN_PRICES_BASE = 'https://prices.openfoodfacts.org/api/v1';
const OFF_BASE = 'https://world.openfoodfacts.org/api/v2';

function mapLocationToSupermarket(location, { includeOtherStores = false } = {}) {
  const rawName = String(location?.osm_name || location?.osm_brand || '').trim();
  const brand = normalizeText(`${location?.osm_brand || ''} ${location?.osm_name || ''}`);
  if (brand.includes('lider')) {
    return { code: 'lider', name: 'Líder Chile', isPrimaryStore: true };
  }
  if (brand.includes('tottus')) {
    return { code: 'tottus', name: 'Tottus Chile', isPrimaryStore: true };
  }
  if (includeOtherStores && rawName) {
    return {
      code: 'other_store',
      name: rawName,
      isPrimaryStore: false,
    };
  }
  return null;
}

function mapOffCategoryToMiHogar(tags = []) {
  const joined = Array.isArray(tags) ? tags.join(' ').toLowerCase() : '';
  if (joined.includes('meat') || joined.includes('poultry') || joined.includes('fish') || joined.includes('carnes')) {
    return 'carnes';
  }
  if (joined.includes('clean') || joined.includes('detergent') || joined.includes('household')) {
    return 'aseo_hogar';
  }
  if (joined.includes('hygiene') || joined.includes('cosmetic') || joined.includes('personal')) {
    return 'cuidado_personal';
  }
  if (
    joined.includes('fruit') ||
    joined.includes('vegetable') ||
    joined.includes('produce') ||
    joined.includes('potato') ||
    joined.includes('tomato') ||
    joined.includes('onion') ||
    joined.includes('lettuce') ||
    joined.includes('verdura') ||
    joined.includes('fruta')
  ) {
    return 'feria_verduras';
  }
  return 'despensa';
}

function mapOpenPriceItem(item, { includeOtherStores = false } = {}) {
  const storeInfo = mapLocationToSupermarket(item.location, { includeOtherStores });
  if (!storeInfo) return null;

  const prod = item.product || {};
  const code = item.product_code || prod.code || '';
  const name = prod.product_name || item.product_name || (code ? `Producto ${code}` : 'Producto');
  const formatLabel = prod.quantity || '';
  const measure = parseFormatSpec({
    netContent: prod.product_quantity || null,
    contentUnit: prod.product_quantity_unit || '',
    formatLabel,
    name,
  });

  const isDiscount = Boolean(item.price_is_discounted);
  const regularPrice = item.price_without_discount ? sanitizeCLP(item.price_without_discount) : null;

  return {
    id: `open_prices:${item.id}`,
    supermarket: storeInfo.code,
    storeName: storeInfo.name,
    isPrimaryStore: storeInfo.isPrimaryStore,
    resultType: storeInfo.isPrimaryStore ? 'published_real' : 'other_store',
    matchLevel: code ? 'exact' : 'equivalent',
    name,
    brand: prod.brands || '',
    category: mapOffCategoryToMiHogar(prod.categories_tags),
    barcode: code,
    formatLabel: formatLabel || measure.displayLabel,
    netContent: measure.baseAmount,
    contentUnit: measure.baseUnit,
    measure,
    imageUrl: prod.image_url || '',
    priceClp: sanitizeCLP(item.price),
    regularPriceClp: regularPrice,
    channel: 'in_store',
    priceTier: isDiscount ? 'offer' : 'regular',
    promoConditions: isDiscount
      ? item.discount_type || 'Oferta reportada en tienda'
      : '',
    fetchedAt: item.date ? `${item.date}T12:00:00Z` : item.created || new Date().toISOString(),
    sourceCode: 'open_prices_off',
    sourceName: 'Open Prices (Open Food Facts)',
    productUrl: code
      ? `https://prices.openfoodfacts.org/products/${encodeURIComponent(code)}`
      : 'https://prices.openfoodfacts.org',
    locationDetail: item.location?.osm_display_name || item.location?.osm_name || '',
    regionName: item.location?.osm_address_state || 'Chile',
  };
}

/**
 * Conector autorizado a la API pública Open Prices (Open Food Facts, licencia CC0/ODbL).
 * Consulta precios reales en CLP de Líder, Tottus y (cuando includeOtherStores=true) otros comercios en Chile.
 */
export class OpenPricesProvider {
  constructor({ fetchImpl } = {}) {
    this.fetch = fetchImpl || ((...args) => globalThis.fetch(...args));
    this._cachedAllClpItems = null;
    this._cachedAt = 0;
  }

  get sourceInfo() {
    return {
      code: 'open_prices_off',
      name: 'Open Prices (Open Food Facts)',
      authorized: true,
      url: 'https://prices.openfoodfacts.org/api/docs',
    };
  }

  async _fetchRawClpItems({ forceRefresh = false } = {}) {
    if (!forceRefresh && this._cachedAllClpItems && Date.now() - this._cachedAt < 120000) {
      return this._cachedAllClpItems;
    }

    const res = await this.fetch(`${OPEN_PRICES_BASE}/prices?currency=CLP&size=100`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Open Prices respondió HTTP ${res.status}`);
    }
    const data = await res.json();
    const items = data?.items || [];
    this._cachedAllClpItems = items;
    this._cachedAt = Date.now();
    return items;
  }

  async fetchChileLiderTottusPrices({ forceRefresh = false, includeOtherStores = false } = {}) {
    const rawItems = await this._fetchRawClpItems({ forceRefresh });
    return rawItems.map((it) => mapOpenPriceItem(it, { includeOtherStores })).filter(Boolean);
  }

  async lookupBarcode(barcode, { includeOtherStores = false } = {}) {
    const clean = String(barcode ?? '').replace(/[^\d]/g, '');
    if (!clean) return { productMeta: null, offers: [] };

    const [pricesRes, offRes] = await Promise.allSettled([
      this.fetch(`${OPEN_PRICES_BASE}/prices?product_code=${encodeURIComponent(clean)}&currency=CLP&size=50`, {
        headers: { Accept: 'application/json' },
      }),
      this.fetch(`${OFF_BASE}/product/${encodeURIComponent(clean)}.json`, {
        headers: { Accept: 'application/json' },
      }),
    ]);

    let offers = [];
    if (pricesRes.status === 'fulfilled' && pricesRes.value.ok) {
      const json = await pricesRes.value.json();
      offers = (json?.items || [])
        .map((it) => mapOpenPriceItem(it, { includeOtherStores }))
        .filter(Boolean);
    }

    let productMeta = null;
    if (offRes.status === 'fulfilled' && offRes.value.ok) {
      const json = await offRes.value.json();
      if (json?.status === 1 && json.product) {
        const p = json.product;
        productMeta = {
          name: p.product_name || '',
          brand: p.brands || '',
          barcode: clean,
          formatLabel: p.quantity || '',
          imageUrl: p.image_front_small_url || p.image_url || '',
          category: mapOffCategoryToMiHogar(p.categories_tags),
        };
      }
    }

    return { productMeta, offers };
  }

  async search({ query = '', barcode = '', brand = '', category = '', includeOtherStores = false } = {}) {
    if (barcode) {
      const { productMeta, offers } = await this.lookupBarcode(barcode, { includeOtherStores });
      return { productMeta, offers };
    }

    const all = await this.fetchChileLiderTottusPrices({ includeOtherStores });
    const q = normalizeText(query);
    const b = normalizeText(brand);

    const offers = all.filter((o) => {
      if (category && category !== 'all' && o.category !== category) return false;
      if (b && !normalizeText(o.brand).includes(b)) return false;
      if (q) {
        const hay = normalizeText(`${o.name} ${o.brand} ${o.formatLabel} ${o.barcode}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return { productMeta: null, offers };
  }
}
