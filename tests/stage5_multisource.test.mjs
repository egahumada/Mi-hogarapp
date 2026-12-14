import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildFeriaComparisonSummary,
  classifyMatch,
} from '../src/comparator/compare-engine.js';
import { ComparatorService } from '../src/comparator/comparator-service.js';
import { HouseholdHistoryProvider } from '../src/comparator/sources/household-history-provider.js';
import { OdepaProvider } from '../src/comparator/sources/odepa-provider.js';
import { OpenPricesProvider } from '../src/comparator/sources/open-prices-provider.js';
import { SernacReferenceProvider } from '../src/comparator/sources/sernac-provider.js';
import { SupabaseCatalogProvider } from '../src/comparator/sources/supabase-catalog-provider.js';
import { parseFormatSpec } from '../src/comparator/normalization.js';
import { SupabaseClient } from '../src/data/supabase-client.js';
import { HouseholdService } from '../src/data/household-service.js';
import { startMockSupabaseServer } from './mock-supabase-server.mjs';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('classifyMatch never confuses different brands or formats as exact match', () => {
  const querySpec = {
    name: 'Arroz grado 1',
    brand: 'Tucapel',
    category: 'despensa',
    barcode: '',
    measure: parseFormatSpec({ formatLabel: '1 kg' }),
  };

  const exactOffer = {
    name: 'Arroz grado 1',
    brand: 'Tucapel',
    category: 'despensa',
    barcode: '',
    measure: parseFormatSpec({ formatLabel: '1 kg' }),
  };
  assert.equal(classifyMatch(querySpec, exactOffer).matchLevel, 'exact');

  // Different brand -> equivalent, NOT exact!
  const otherBrandOffer = {
    name: 'Arroz grado 1',
    brand: 'Miraflores',
    category: 'despensa',
    barcode: '',
    measure: parseFormatSpec({ formatLabel: '1 kg' }),
  };
  assert.equal(classifyMatch(querySpec, otherBrandOffer).matchLevel, 'equivalent');

  // Different barcode -> rejected
  assert.equal(
    classifyMatch({ ...querySpec, barcode: '780111' }, { ...exactOffer, barcode: '780222' }).matchLevel,
    null
  );
});

test('OpenPricesProvider separates other Chilean stores cleanly without mislabeling Lider/Tottus', async () => {
  const provider = new OpenPricesProvider({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        items: [
          {
            id: 1,
            price: 1890,
            date: '2026-12-10',
            product_code: '7801234567890',
            location: { osm_name: 'Hiper Lider', osm_brand: 'Lider' },
            product: { product_name: 'Arroz Grado 1', brands: 'Tucapel', quantity: '1 kg' },
          },
          {
            id: 2,
            price: 1950,
            date: '2026-12-11',
            product_code: '7801234567890',
            location: { osm_name: 'Jumbo Kennedy', osm_brand: 'Jumbo' },
            product: { product_name: 'Arroz Grado 1', brands: 'Tucapel', quantity: '1 kg' },
          },
        ],
      }),
    }),
  });

  const allStores = await provider.search({ query: 'Arroz', includeOtherStores: true });
  assert.equal(allStores.offers.length, 2);
  const jumbo = allStores.offers.find((o) => o.supermarket === 'other_store');
  assert.ok(jumbo);
  assert.equal(jumbo.storeName, 'Jumbo Kennedy');
  assert.equal(jumbo.resultType, 'other_store');
});

test('OdepaProvider parses regional Feria vs Supermercado prices and connects to live ODEPA API', async (t) => {
  const odepaMock = new OdepaProvider({
    fetchImpl: async (url) => {
      if (url.includes('package_show')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            result: { resources: [{ id: 'res-2026', datastore_active: true }] },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          result: {
            records: [
              {
                _id: 10,
                Region: 'Región Metropolitana de Santiago',
                'ID region': '13',
                Sector: 'Poniente',
                'Tipo de punto monitoreo': 'Feria libre',
                Grupo: 'Hortalizas',
                Producto: 'Tomate|Larga vida|Primera',
                Unidad: '$/kilo',
                'Precio minimo': '900',
                'Precio maximo': '1300',
                'Precio promedio': '1100,000000',
                'Fecha termino': '2026-12-11',
              },
              {
                _id: 11,
                Region: 'Región Metropolitana de Santiago',
                'ID region': '13',
                Sector: 'Poniente',
                'Tipo de punto monitoreo': 'Supermercado',
                Grupo: 'Hortalizas',
                Producto: 'Tomate|Larga vida|Primera',
                Unidad: '$/kilo',
                'Precio minimo': '1890',
                'Precio maximo': '2290',
                'Precio promedio': '2090,000000',
                'Fecha termino': '2026-12-11',
              },
            ],
          },
        }),
      };
    },
  });

  const parsed = await odepaMock.search({ query: 'Tomate', regionId: '13' });
  assert.equal(parsed.offers.length, 2);
  const feriaSummary = buildFeriaComparisonSummary({ regionalOffers: parsed.offers });
  assert.equal(feriaSummary.feriaAvgClp, 1100);
  assert.equal(feriaSummary.odepaSuperAvgClp, 2090);
  assert.equal(feriaSummary.savingsAtFeriaPerUnit, 990);

  // Live check against real ODEPA datos.odepa.gob.cl
  const liveOdepa = new OdepaProvider();
  try {
    const live = await liveOdepa.search({ query: 'Tomate', regionId: '13', limit: 5 });
    assert.ok(Array.isArray(live.offers));
    assert.ok(live.offers.length > 0);
    assert.equal(live.offers[0].sourceCode, 'odepa_consumidor');
  } catch (err) {
    if (process.env.LIVE_OPEN_PRICES_REQUIRED === '1') throw err;
    t.skip(`Live ODEPA unreachable without TLS/network: ${err.cause?.code || err.message}`);
  }
});

test('HouseholdHistoryProvider computes last paid price and variation across receipts & purchases', async () => {
  const provider = new HouseholdHistoryProvider();
  const results = await provider.search({
    query: 'Tomate',
    receipts: [
      {
        id: 'rec-new',
        supermarket: 'Líder',
        supermarketCode: 'lider',
        receiptDate: '2026-12-10',
        items: [{ id: 'ri-1', name: 'Tomate larga vida', category: 'feria_verduras', quantity: 2, unit: 'kg', priceClp: 3000 }],
      },
      {
        id: 'rec-old',
        supermarket: 'Tottus',
        supermarketCode: 'tottus',
        receiptDate: '2026-11-20',
        items: [{ id: 'ri-2', name: 'Tomate larga vida', category: 'feria_verduras', quantity: 1, unit: 'kg', priceClp: 2000 }],
      },
    ],
  });

  assert.equal(results.length, 1);
  assert.equal(results[0].resultType, 'household_history');
  assert.equal(results[0].priceClp, 1500);
  assert.equal(results[0].variationClp, -500);
  assert.equal(results[0].variationPct, -25);
});

test('ComparatorService orchestrates 5 priorities, SERNAC status, empty transparency & household learning', async () => {
  const mock = startMockSupabaseServer();
  const baseUrl = await mock.start();
  const anonKey = 'public-anon-key-12345678901234567890';
  const client = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
  await client.signUp({ email: 'multi@hogar.cl', password: 'secret123' });
  const hhSvc = new HouseholdService(client);
  const hh = await hhSvc.createHousehold({ name: 'Hogar Multifuente' });

  const catalogProvider = new SupabaseCatalogProvider(client);
  const sernacProvider = new SernacReferenceProvider();
  const historyProvider = new HouseholdHistoryProvider();

  const service = new ComparatorService({
    openPricesProvider: {
      search: async () => ({ offers: [] }),
      fetchChileLiderTottusPrices: async () => [],
    },
    catalogProvider,
    officialAdapter: { searchOfficialProviders: async () => ({ offers: [], statuses: {} }) },
    odepaProvider: {
      search: async ({ query }) =>
        query.toLowerCase().includes('inexistente')
          ? { offers: [] }
          : {
              offers: [
                {
                  id: 'odepa:1',
                  supermarket: 'odepa_feria',
                  storeName: 'ODEPA · Feria libre',
                  channelType: 'feria',
                  resultType: 'regional_average',
                  matchLevel: 'average_reference',
                  name: 'Tomate larga vida',
                  category: 'feria_verduras',
                  formatLabel: '1 kg',
                  netContent: 1,
                  contentUnit: 'kg',
                  priceClp: 1150,
                  minPriceClp: 900,
                  maxPriceClp: 1300,
                  fetchedAt: '2026-12-11T18:00:00Z',
                  sourceCode: 'odepa_consumidor',
                  sourceName: 'ODEPA Chile',
                  regionName: 'Región Metropolitana de Santiago',
                },
              ],
            },
    },
    sernacProvider,
    householdHistoryProvider: historyProvider,
  });

  // Learn automatically from receipt purchase
  await service.learnFromPurchase({
    householdId: hh.id,
    supermarketCode: 'jumbo',
    name: 'Tomate larga vida',
    category: 'feria_verduras',
    quantity: 2,
    unit: 'kg',
    priceClp: 3980,
  });

  const searchRes = await service.searchProducts({
    householdId: hh.id,
    query: 'Tomate larga vida',
    category: 'feria_verduras',
    allProducts: [
      {
        id: 'p-1',
        name: 'Tomate larga vida',
        category: 'feria_verduras',
        quantity: 1,
        unit: 'kg',
        estimatedPrice: 1500,
        actualPrice: 1350,
        status: 'purchased',
        purchasedAt: '2026-12-01T12:00:00Z',
      },
    ],
  });

  assert.equal(searchRes.hasAnyResults, true);
  assert.equal(searchRes.otherStoreOffers.length, 1);
  assert.equal(searchRes.otherStoreOffers[0].storeName, 'Jumbo Chile');
  assert.equal(searchRes.otherStoreOffers[0].priceClp, 1990);
  assert.equal(searchRes.regionalReferences.length, 1);
  assert.equal(searchRes.householdHistory.length, 1);
  assert.equal(searchRes.feriaSummary.feriaAvgClp, 1150);
  assert.equal(searchRes.sernacInfo.hasPublicProductApi, false);

  // Unknown item -> hasAnyResults must be false, zero invented data
  const emptyRes = await service.searchProducts({
    householdId: hh.id,
    query: 'ProductoCompletamenteInexistenteXYZ',
  });
  assert.equal(emptyRes.hasAnyResults, false);

  await mock.stop();
});
