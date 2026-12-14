import { normalizeText } from '../../domain/calculations.js';
import { sanitizeCLP } from '../../domain/currency.js';
import { parseFormatSpec } from '../normalization.js';

const OPEN_PRICES_BASE = 'https://prices.openfoodfacts.org/api/v1';
const OFF_BASE = 'https://world.openfoodfacts.org/api/v2';

function mapLocationToSupermarket(location) {
  const brand = normalizeText(`${location?.osm_brand || ''} ${location?.osm_name || ''}`);
  if (brand.includes('lider')) return 'lider';
  if (brand.includes('tottus')) return 'tottus';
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

function mapOpenPriceItem(item) {
  const supermarket = mapLocationToSupermarket(item.location);
  if (!supermarket) return null;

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
    supermarket,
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
  };
}

/**
 * Conector autorizado a la API pública Open Prices (Open Food Facts, licencia CC0/ODbL).
 * Consulta únicamente precios reales en CLP asociados a locales Líder y Tottus en Chile.
 */
export class OpenPricesProvider {
  constructor({ fetchImpl } = {}) {
    this.fetch = fetchImpl || ((...args) => globalThis.fetch(...args));
    this._cachedClpPrices = null;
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

  async fetchChileLiderTottusPrices({ forceRefresh = false } = {}) {
    if (!forceRefresh && this._cachedClpPrices && Date.now() - this._cachedAt < 120000) {
      return this._cachedClpPrices;
    }

    const res = await this.fetch(`${OPEN_PRICES_BASE}/prices?currency=CLP&size=100`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Open Prices respondió HTTP ${res.status}`);
    }
    const data = await res.json();
    const mapped = (data?.items || []).map(mapOpenPriceItem).filter(Boolean);
    this._cachedClpPrices = mapped;
    this._cachedAt = Date.now();
    return mapped;
  }

  async lookupBarcode(barcode) {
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
      offers = (json?.items || []).map(mapOpenPriceItem).filter(Boolean);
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

  async search({ query = '', barcode = '', brand = '', category = '' } = {}) {
    if (barcode) {
      const { productMeta, offers } = await this.lookupBarcode(barcode);
      return { productMeta, offers };
    }

    const all = await this.fetchChileLiderTottusPrices();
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
