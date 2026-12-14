import { normalizeText } from '../../domain/calculations.js';
import { sanitizeCLP } from '../../domain/currency.js';
import { parseFormatSpec } from '../normalization.js';

const ODEPA_ACTION_BASE = 'https://datos.odepa.gob.cl/api/3/action';
const DEFAULT_ODEPA_RESOURCE_ID = '9f885df4-afeb-4b75-8bab-9334f79db00f';
const ODEPA_DATASET_URL = 'https://datos.odepa.gob.cl/dataset/precios-consumidor';

export const CHILE_REGIONS = [
  { id: 'all', name: 'Todas las regiones' },
  { id: '15', name: 'Región de Arica y Parinacota' },
  { id: '1', name: 'Región de Tarapacá' },
  { id: '2', name: 'Región de Antofagasta' },
  { id: '3', name: 'Región de Atacama' },
  { id: '4', name: 'Región de Coquimbo' },
  { id: '5', name: 'Región de Valparaíso' },
  { id: '13', name: 'Región Metropolitana de Santiago' },
  { id: '6', name: "Región del Libertador Gral. Bernardo O'Higgins" },
  { id: '7', name: 'Región del Maule' },
  { id: '16', name: 'Región de Ñuble' },
  { id: '8', name: 'Región del Biobío' },
  { id: '9', name: 'Región de La Araucanía' },
  { id: '14', name: 'Región de Los Ríos' },
  { id: '10', name: 'Región de Los Lagos' },
  { id: '11', name: 'Región de Aysén' },
  { id: '12', name: 'Región de Magallanes' },
];

export function parseOdepaDecimal(raw) {
  if (typeof raw === 'number') return Math.round(raw);
  const str = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!str) return 0;
  // Chilean comma decimal: "2090,000000" -> 2090
  const normalized = str.includes(',') ? str.replace(/\./g, '').replace(',', '.') : str;
  const val = Number.parseFloat(normalized);
  return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
}

export function parseOdepaUnitSpec(rawUnit = '') {
  const clean = String(rawUnit || '').replace(/^\$\s*\/?\s*/i, '').trim();
  if (!clean || normalizeText(clean) === 'kilo') {
    return { netContent: 1, contentUnit: 'kg', formatLabel: '1 kg' };
  }
  if (normalizeText(clean) === 'litro') {
    return { netContent: 1, contentUnit: 'L', formatLabel: '1 L' };
  }
  const spec = parseFormatSpec({ formatLabel: clean, name: clean });
  if (spec.dimension === 'weight') {
    return { netContent: spec.baseAmount, contentUnit: 'kg', formatLabel: spec.displayLabel || clean };
  }
  if (spec.dimension === 'volume') {
    return { netContent: spec.baseAmount, contentUnit: 'L', formatLabel: spec.displayLabel || clean };
  }
  return { netContent: spec.baseAmount || 1, contentUnit: 'un', formatLabel: clean || '1 un' };
}

export function mapOdepaGroupToCategory(grupo = '', producto = '') {
  const n = normalizeText(`${grupo} ${producto}`);
  if (n.includes('fruta') || n.includes('hortaliza') || n.includes('verdura') || n.includes('papa') || n.includes('tomate') || n.includes('cebolla') || n.includes('palta')) {
    return 'feria_verduras';
  }
  if (n.includes('carne') || n.includes('ave') || n.includes('cerdo') || n.includes('vacuno') || n.includes('pescado')) {
    return 'carnes';
  }
  return 'despensa';
}

function classifyOdepaPointType(pointType = '') {
  const n = normalizeText(pointType);
  if (n.includes('feria') || n.includes('vega') || n.includes('mercado minorista')) return 'feria';
  if (n.includes('supermercado')) return 'supermercado';
  return 'tradicional';
}

function jsonpRequest(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || !document.head) {
      reject(new Error('JSONP requiere entorno navegador.'));
      return;
    }
    const cbName = `__odepa_cb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const sep = url.includes('?') ? '&' : '?';
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      try {
        delete globalThis[cbName];
      } catch {
        globalThis[cbName] = undefined;
      }
      script.remove();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Tiempo agotado consultando ODEPA.'));
    }, timeoutMs);

    globalThis[cbName] = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(payload);
    };

    script.src = `${url}${sep}callback=${encodeURIComponent(cbName)}`;
    script.async = true;
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error('No se pudo conectar con ODEPA (sin red o bloqueado).'));
    };

    document.head.appendChild(script);
  });
}

function cleanOdepaProductName(raw = '') {
  return String(raw || '')
    .replace(/\|/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function mapOdepaRecordToOffer(rec) {
  if (!rec) return null;
  const avgPrice = parseOdepaDecimal(rec['Precio promedio']);
  const minPrice = parseOdepaDecimal(rec['Precio minimo']);
  const maxPrice = parseOdepaDecimal(rec['Precio maximo']);
  const priceClp = avgPrice || minPrice || maxPrice;
  if (priceClp <= 0) return null;

  const rawName = cleanOdepaProductName(rec.Producto);
  const unitSpec = parseOdepaUnitSpec(rec.Unidad);
  const measure = parseFormatSpec({
    netContent: unitSpec.netContent,
    contentUnit: unitSpec.contentUnit,
    formatLabel: unitSpec.formatLabel,
    name: rawName,
  });

  const pointType = String(rec['Tipo de punto monitoreo'] || 'Referencia ODEPA').trim();
  const channelType = classifyOdepaPointType(pointType);
  const regionName = String(rec.Region || '').trim();
  const regionId = String(rec['ID region'] || '').trim();
  const sectorName = String(rec.Sector || '').trim();
  const fechaFin = String(rec['Fecha termino'] || rec['Fecha inicio'] || '').trim();

  return {
    id: `odepa:${rec._id || `${rawName}:${regionId}:${pointType}:${fechaFin}`}`,
    supermarket: channelType === 'feria' ? 'odepa_feria' : channelType === 'supermercado' ? 'odepa_supermarket' : 'odepa_tradicional',
    storeName: `ODEPA · ${pointType}`,
    pointType,
    channelType,
    isPrimaryStore: false,
    resultType: 'regional_average',
    matchLevel: 'average_reference',
    name: rawName,
    brand: '',
    category: mapOdepaGroupToCategory(rec.Grupo, rawName),
    barcode: '',
    formatLabel: unitSpec.formatLabel,
    netContent: measure.baseAmount,
    contentUnit: measure.baseUnit,
    measure,
    imageUrl: '',
    priceClp: sanitizeCLP(priceClp),
    minPriceClp: sanitizeCLP(minPrice || priceClp),
    maxPriceClp: sanitizeCLP(maxPrice || priceClp),
    regularPriceClp: null,
    channel: channelType === 'feria' ? 'feria_libre' : 'in_store',
    priceTier: 'regional_average',
    promoConditions:
      minPrice && maxPrice && minPrice !== maxPrice
        ? `Rango regional: $${minPrice.toLocaleString('es-CL')} – $${maxPrice.toLocaleString('es-CL')}`
        : '',
    fetchedAt: fechaFin ? `${fechaFin}T18:00:00Z` : new Date().toISOString(),
    sourceCode: 'odepa_consumidor',
    sourceName: 'ODEPA Chile (Precios al Consumidor)',
    productUrl: ODEPA_DATASET_URL,
    regionId,
    regionName,
    sectorName,
    locationDetail: [sectorName, regionName].filter(Boolean).join(', '),
  };
}

/**
 * Conector público oficial a ODEPA Chile (datos.odepa.gob.cl, CKAN Action API).
 * Soporta Node (fetch) y Navegador GitHub Pages (JSONP oficial de CKAN, sin proxy pago).
 */
export class OdepaProvider {
  constructor({ fetchImpl, jsonpImpl } = {}) {
    this.fetch = fetchImpl || null;
    this.jsonp = jsonpImpl || null;
    this._latestResourceId = DEFAULT_ODEPA_RESOURCE_ID;
    this._resourceCheckedAt = 0;
  }

  get sourceInfo() {
    return {
      code: 'odepa_consumidor',
      name: 'ODEPA Chile (Precios al Consumidor)',
      authorized: true,
      referenceOnly: true,
      url: ODEPA_DATASET_URL,
    };
  }

  async _callCkan(endpointPath) {
    const fullUrl = `${ODEPA_ACTION_BASE}/${endpointPath}`;
    if (this.fetch) {
      const res = await this.fetch(fullUrl, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`ODEPA respondió HTTP ${res.status}`);
      return res.json();
    }
    if (this.jsonp) {
      return this.jsonp(fullUrl);
    }
    if (typeof document !== 'undefined' && typeof window !== 'undefined') {
      return jsonpRequest(fullUrl);
    }
    const res = await globalThis.fetch(fullUrl, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`ODEPA respondió HTTP ${res.status}`);
    return res.json();
  }

  async resolveLatestResourceId() {
    if (Date.now() - this._resourceCheckedAt < 6 * 3600 * 1000) {
      return this._latestResourceId;
    }
    try {
      const pkg = await this._callCkan('package_show?id=precios-consumidor');
      const resources = pkg?.result?.resources || [];
      const active = resources.find((r) => r?.datastore_active) || resources[0];
      if (active?.id) {
        this._latestResourceId = active.id;
      }
      this._resourceCheckedAt = Date.now();
    } catch {
      // Mantiene DEFAULT_ODEPA_RESOURCE_ID verificado
    }
    return this._latestResourceId;
  }

  async search({ query = '', regionId = 'all', limit = 40 } = {}) {
    const qClean = String(query || '').trim();
    const resourceId = await this.resolveLatestResourceId();

    const params = new URLSearchParams();
    params.set('resource_id', resourceId);
    params.set('limit', String(limit));
    params.set('sort', '_id desc');
    if (qClean) {
      params.set('q', qClean);
    }
    if (regionId && regionId !== 'all') {
      params.set('filters', JSON.stringify({ 'ID region': String(regionId) }));
    }

    const payload = await this._callCkan(`datastore_search?${params.toString()}`);
    if (!payload?.success) {
      throw new Error('La consulta a ODEPA no entregó resultados válidos.');
    }

    const records = payload.result?.records || [];
    const offers = records.map(mapOdepaRecordToOffer).filter(Boolean);
    return {
      offers,
      resourceId,
    };
  }
}
