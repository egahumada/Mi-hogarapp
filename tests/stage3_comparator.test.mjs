import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeNormalizedUnitPrice,
  isPriceStale,
  parseFormatSpec,
} from '../src/comparator/normalization.js';
import {
  compareProductAcrossStores,
  compareShoppingList,
} from '../src/comparator/compare-engine.js';
import { OpenPricesProvider } from '../src/comparator/sources/open-prices-provider.js';
import { SupabaseCatalogProvider } from '../src/comparator/sources/supabase-catalog-provider.js';
import { ComparatorService } from '../src/comparator/comparator-service.js';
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

test('Normalization parses weight, volume, multipacks and computes unit prices', () => {
  const m500g = parseFormatSpec({ formatLabel: '500 g', name: 'Arroz' });
  assert.equal(m500g.dimension, 'weight');
  assert.equal(m500g.baseAmount, 0.5);
  assert.equal(m500g.baseUnit, 'kg');
  assert.equal(computeNormalizedUnitPrice(1000, m500g), 2000);

  const mMulti = parseFormatSpec({ name: 'Leche pack 6 x 1 L' });
  assert.equal(mMulti.dimension, 'volume');
  assert.equal(mMulti.baseAmount, 6);
  assert.equal(mMulti.baseUnit, 'L');
  assert.equal(computeNormalizedUnitPrice(6000, mMulti), 1000);

  const now = Date.now();
  assert.equal(isPriceStale(new Date(now - 2 * 86400000).toISOString(), 14, now), false);
  assert.equal(isPriceStale(new Date(now - 20 * 86400000).toISOString(), 14, now), true);
});

test('Comparator compares different package sizes via normalized unit price without comparing incompatible units', () => {
  const nowIso = new Date().toISOString();

  // Líder: 500g a $950 ($1.900/kg) vs Tottus: 1kg a $1.750 ($1.750/kg) -> Tottus wins!
  const cmp = compareProductAcrossStores([
    {
      supermarket: 'lider',
      name: 'Arroz Grado 1',
      formatLabel: '500 g',
      priceClp: 950,
      fetchedAt: nowIso,
    },
    {
      supermarket: 'tottus',
      name: 'Arroz Grado 1',
      formatLabel: '1 kg',
      priceClp: 1750,
      fetchedAt: nowIso,
    },
  ]);

  assert.equal(cmp.status, 'compared');
  assert.equal(cmp.cheapestStore, 'tottus');
  assert.equal(cmp.sameFormat, false);
  assert.equal(cmp.normalizedDiff, 150);

  // Incompatible dimensions (kg vs unit) must not claim a fake winner
  const inc = compareProductAcrossStores([
    { supermarket: 'lider', name: 'Queso', formatLabel: '1 kg', priceClp: 8000, fetchedAt: nowIso },
    { supermarket: 'tottus', name: 'Queso', formatLabel: '1 un', priceClp: 2500, fetchedAt: nowIso },
  ]);
  assert.equal(inc.status, 'incompatible_formats');
  assert.equal(inc.cheapestStore, null);
});

test('Shopping list comparison calculates Lider total, Tottus total, mixed optimal, and potential savings', () => {
  const nowIso = new Date().toISOString();
  const listProducts = [
    { id: '1', name: 'Arroz grado 1', category: 'despensa', quantity: 2, unit: 'kg', estimatedPrice: 4000 },
    { id: '2', name: 'Leche descremada', category: 'despensa', quantity: 3, unit: 'L', estimatedPrice: 3600 },
    { id: '3', name: 'Producto sin precio', category: 'ropa', quantity: 1, unit: 'un', estimatedPrice: 5000 },
  ];

  const offers = [
    { supermarket: 'lider', name: 'Arroz grado 1', formatLabel: '1 kg', priceClp: 1800, fetchedAt: nowIso },
    { supermarket: 'tottus', name: 'Arroz grado 1', formatLabel: '1 kg', priceClp: 1600, fetchedAt: nowIso },
    { supermarket: 'lider', name: 'Leche descremada', formatLabel: '1 L', priceClp: 1000, fetchedAt: nowIso },
    { supermarket: 'tottus', name: 'Leche descremada', formatLabel: '1 L', priceClp: 1150, fetchedAt: nowIso },
  ];

  const res = compareShoppingList(listProducts, offers);
  // Arroz 2kg: Lider $3.600, Tottus $3.200 (Tottus cheaper by $400)
  // Leche 3L: Lider $3.000, Tottus $3.450 (Lider cheaper by $450)
  assert.equal(res.bothMatchedCount, 2);
  assert.equal(res.missingCount, 1);
  assert.equal(res.totalAllLider, 6600);
  assert.equal(res.totalAllTottus, 6650);
  assert.equal(res.totalBothMatchedOptimal, 6200); // $3.200 + $3.000
  assert.equal(res.potentialSavings, 450); // $6.650 - $6.200
  assert.equal(res.recommendedForTottus.length, 1);
  assert.equal(res.recommendedForLider.length, 1);
});

test('OpenPricesProvider filters and normalizes Lider & Tottus Chile CLP offers and barcode lookup', async () => {
  const samplePayload = {
    items: [
      {
        id: 7719,
        price: 1390,
        date: '2026-10-15',
        product_code: '7801620001111',
        price_is_discounted: true,
        discount_type: '2x1 Club',
        price_without_discount: 1790,
        location: { osm_name: 'Hiper Lider Maipu', osm_brand: 'Lider' },
        product: {
          product_name: 'Tortillas Rapiditas',
          brands: 'Ideal',
          quantity: '380 g',
          image_url: 'https://example.org/rapiditas.jpg',
          categories_tags: ['en:breads'],
        },
      },
      {
        id: 6437,
        price: 860,
        date: '2026-10-16',
        product_code: '7801620002222',
        price_is_discounted: false,
        location: { osm_name: 'Tottus Vivaceta', osm_brand: 'Tottus' },
        product: {
          product_name: 'Gelatina Berries',
          brands: 'Vivo',
          quantity: '100 g',
          categories_tags: ['en:desserts'],
        },
      },
      {
        id: 4669,
        price: 2500,
        date: '2026-10-16',
        product_code: '7801620003333',
        location: { osm_name: 'Jumbo Kennedy', osm_brand: 'Jumbo' },
        product: { product_name: 'Cafe Molido', quantity: '250 g' },
      },
    ],
  };

  const provider = new OpenPricesProvider({
    fetchImpl: async (url) => {
      if (url.includes('/prices?currency=CLP')) {
        return { ok: true, status: 200, json: async () => samplePayload };
      }
      if (url.includes('product_code=7801620001111')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [samplePayload.items[0]] }),
        };
      }
      if (url.includes('/product/7801620001111.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 1,
            product: {
              product_name: 'Tortillas Rapiditas',
              brands: 'Ideal',
              quantity: '380 g',
              categories_tags: ['en:breads'],
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });

  const res = await provider.search({ query: '' });
  assert.equal(res.offers.length, 2, 'Must include only Lider and Tottus Chile offers (exclude Jumbo)');
  assert.equal(res.offers[0].supermarket, 'lider');
  assert.equal(res.offers[0].priceClp, 1390);
  assert.equal(res.offers[0].priceTier, 'offer');
  assert.equal(res.offers[0].measure.baseUnit, 'kg');
  assert.equal(res.offers[1].supermarket, 'tottus');
  assert.equal(res.offers[1].priceClp, 860);

  const byCode = await provider.lookupBarcode('7801620001111');
  assert.equal(byCode.productMeta?.name, 'Tortillas Rapiditas');
  assert.equal(byCode.offers.length, 1);
  assert.equal(byCode.offers[0].supermarket, 'lider');
});

test('OpenPricesProvider fetches real Lider & Tottus Chile CLP data from live API', async (t) => {
  const provider = new OpenPricesProvider();
  try {
    const res = await provider.search({ query: '' });
    assert.ok(Array.isArray(res.offers));
    for (const o of res.offers) {
      assert.ok(o.supermarket === 'lider' || o.supermarket === 'tottus');
      assert.ok(o.priceClp > 0);
      assert.equal(o.sourceCode, 'open_prices_off');
    }
  } catch (err) {
    if (process.env.LIVE_OPEN_PRICES_REQUIRED === '1') throw err;
    t.skip(`Live Open Prices unreachable without TLS/network: ${err.cause?.code || err.message}`);
  }
});

test('SupabaseCatalogProvider saves real prices & history with RLS and integrates with ComparatorService', async () => {
  const mock = startMockSupabaseServer();
  const baseUrl = await mock.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  const clientA = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
  const clientOutsider = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });

  await clientA.signUp({ email: 'familia@cmp.cl', password: 'secret123' });
  await clientOutsider.signUp({ email: 'externo@cmp.cl', password: 'secret123' });

  const hhSvc = new HouseholdService(clientA);
  const hh = await hhSvc.createHousehold({ name: 'Hogar Comparador' });

  const catalogA = new SupabaseCatalogProvider(clientA);
  const catalogOutsider = new SupabaseCatalogProvider(clientOutsider);

  const cmpService = new ComparatorService({
    openPricesProvider: new OpenPricesProvider({
      fetchImpl: async () => new Response(JSON.stringify({ items: [] }), { status: 200 }),
    }),
    catalogProvider: catalogA,
    officialAdapter: null,
  });

  try {
    await cmpService.recordRealPrice({
      householdId: hh.id,
      supermarketCode: 'lider',
      name: 'Arroz Miraflores',
      brand: 'Miraflores',
      category: 'despensa',
      barcode: '7801234567890',
      netContent: 1,
      contentUnit: 'kg',
      priceClp: 1790,
      channel: 'online',
      priceTier: 'regular',
    });

    await cmpService.recordRealPrice({
      householdId: hh.id,
      supermarketCode: 'tottus',
      name: 'Arroz Miraflores',
      brand: 'Miraflores',
      category: 'despensa',
      barcode: '7801234567890',
      netContent: 1,
      contentUnit: 'kg',
      priceClp: 1590,
      channel: 'in_store',
      priceTier: 'offer',
      promoConditions: 'Oferta semanal en tienda',
    });

    const search = await cmpService.searchProducts({
      householdId: hh.id,
      barcode: '7801234567890',
    });

    assert.equal(search.results.length, 1);
    assert.equal(search.results[0].comparison.cheapestStore, 'tottus');
    assert.equal(search.results[0].comparison.potentialSavings, 200);

    // Price history has both observations
    const catalogProdId = search.results[0].comparison.lider.catalogProductId;
    const history = await cmpService.getPriceHistory(catalogProdId);
    assert.equal(history.length, 2);

    // Outsider cannot read household's catalog or prices via RLS
    const outsiderOffers = await catalogOutsider.fetchOffers({});
    assert.equal(outsiderOffers.length, 0);
  } finally {
    await mock.stop();
  }
});
