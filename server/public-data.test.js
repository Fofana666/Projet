import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPublicDataService,
  normalizePublicBarcode,
  PublicDataError,
} from './public-data.js';

const CODE = '3017620422003';
const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json' },
});

test('normalise les codes-barres numériques sans perdre les zéros', () => {
  assert.equal(normalizePublicBarcode(' 0037612345678 '), '0037612345678');
  assert.equal(normalizePublicBarcode('96385074'), '96385074');
  assert.equal(normalizePublicBarcode('1234'), '');
  assert.equal(normalizePublicBarcode('https://example.org/'), '');
  assert.equal(normalizePublicBarcode('12345678;https://example.org'), '');
});

test('cherche une fiche universelle, choisit la bonne base et met en cache', async () => {
  let requests = 0;
  const service = createPublicDataService({
    fetchImpl: async (url, options) => {
      requests += 1;
      const target = new URL(url);
      assert.equal(target.hostname, 'world.openfoodfacts.org');
      assert.equal(target.pathname, `/api/v3/product/${CODE}`);
      assert.equal(target.searchParams.get('product_type'), 'all');
      assert.match(options.headers['User-Agent'], /^GestiStock\//);
      return jsonResponse({
        status: 1,
        product: {
          code: CODE,
          product_name_fr: 'Pâte à tartiner',
          brands: 'Marque exemple',
          quantity: '400 g',
          image_front_url: 'https://images.openfoodfacts.org/example.jpg',
          product_type: 'food',
          categories: 'Pâtes à tartiner, Petit déjeuner',
          nutriscore_grade: 'e',
          ingredients_text_fr: 'Sucre, noisettes',
        },
      });
    },
  });

  const first = await service.lookupProduct(CODE);
  assert.equal(first.available, true);
  assert.equal(first.found, true);
  assert.equal(first.name, 'Pâte à tartiner');
  assert.equal(first.brand, 'Marque exemple');
  assert.equal(first.packaging, '400 g');
  assert.equal(first.image, 'https://images.openfoodfacts.org/example.jpg');
  assert.equal(first.productTypeLabel, 'Open Food Facts');
  assert.equal(first.nutriScore, 'E');
  assert.deepEqual(first.categories, ['Pâtes à tartiner', 'Petit déjeuner']);
  assert.equal(first.sourceUrl, `https://world.openfoodfacts.org/product/${CODE}`);

  const second = await service.lookupProduct(CODE);
  assert.deepEqual(second, first);
  assert.equal(requests, 1);
});

test('traite une réponse 404 comme une fiche absente et expose clairement les 429', async () => {
  const missing = createPublicDataService({ fetchImpl: async () => new Response('', { status: 404 }) });
  const notFound = await missing.lookupProduct(CODE);
  assert.equal(notFound.available, true);
  assert.equal(notFound.found, false);

  const limited = createPublicDataService({ fetchImpl: async () => new Response('', { status: 429 }) });
  await assert.rejects(
    limited.lookupProduct(CODE),
    (error) => error instanceof PublicDataError && error.status === 429 && /une minute/i.test(error.message),
  );
});

test('sélectionne la bonne base sœur et refuse une image hébergée ailleurs', async () => {
  const service = createPublicDataService({
    fetchImpl: async (url) => {
      assert.equal(new URL(url).searchParams.get('product_type'), 'all');
      return jsonResponse({
        status: 1,
        product: {
          code: CODE,
          product_name: 'Crème cosmétique',
          product_type: 'beauty',
          image_front_url: 'https://example.org/remote-image.jpg',
        },
      });
    },
  });
  const data = await service.lookupProduct(CODE);
  assert.equal(data.productTypeLabel, 'Open Beauty Facts');
  assert.equal(data.sourceUrl, `https://world.openbeautyfacts.org/product/${CODE}`);
  assert.equal(data.image, '');
});

test('n’effectue aucune requête pour un code ou un pays invalide', async () => {
  let requests = 0;
  const service = createPublicDataService({ fetchImpl: async () => { requests += 1; } });
  await assert.rejects(service.lookupProduct('not-a-barcode'), (error) => error instanceof PublicDataError && error.status === 400);
  await assert.rejects(service.lookupPrices(CODE, { countryCode: 'ESP' }), (error) => error instanceof PublicDataError && error.status === 400);
  await assert.rejects(service.lookupPrices(CODE, { countryCode: 'Côte' }), (error) => error instanceof PublicDataError && error.status === 400);
  assert.equal(requests, 0);
});

test('récupère les prix publics, filtre le pays et normalise les relevés', async () => {
  let requestedUrl = '';
  const service = createPublicDataService({
    fetchImpl: async (url) => {
      requestedUrl = String(url);
      return jsonResponse({
        count: 2,
        results: [
          {
            id: 11,
            price: '2.49',
            currency: 'eur',
            price_per: 'UNIT',
            date: '2026-12-12',
            price_is_discounted: true,
            location: { osm_name: 'Épicerie du centre', osm_address_city: 'Madrid', osm_address_country_code: 'ES' },
          },
          {
            id: 12,
            price: 3.1,
            currency: 'EUR',
            price_per: 'UNIT',
            date: '2026-11-01',
            location: { osm_name: 'Autre magasin', osm_address_city: 'Paris', osm_address_country_code: 'FR' },
          },
        ],
      });
    },
  });

  const data = await service.lookupPrices(CODE, { countryCode: 'es' });
  const query = new URL(requestedUrl).searchParams;
  assert.equal(query.get('product_code'), CODE);
  assert.equal(query.get('location__osm_address_country_code'), 'es');
  assert.equal(query.get('size'), '20');
  assert.equal(data.available, true);
  assert.equal(data.observations.length, 1);
  assert.equal(data.observations[0].price, 2.49);
  assert.equal(data.observations[0].currency, 'EUR');
  assert.equal(data.observations[0].city, 'Madrid');
  assert.equal(data.observations[0].countryCode, 'ES');
  assert.equal(data.observations[0].discounted, true);
});

test('signale un format inattendu au lieu de le présenter comme une absence de prix', async () => {
  const service = createPublicDataService({
    fetchImpl: async () => jsonResponse({ message: 'unexpected response' }),
  });
  await assert.rejects(
    service.lookupPrices(CODE),
    (error) => error instanceof PublicDataError && error.status === 502 && /format inattendu/i.test(error.message),
  );
});

test('ignore les prix non positifs', async () => {
  const service = createPublicDataService({
    fetchImpl: async () => jsonResponse({ results: [
      { id: 1, price: 0, currency: 'EUR' },
      { id: 2, price: -1, currency: 'EUR' },
    ] }),
  });
  const data = await service.lookupPrices(CODE);
  assert.deepEqual(data.observations, []);
});

test('exclut les prix sans pays lorsque le filtre géographique est actif', async () => {
  const service = createPublicDataService({
    fetchImpl: async () => jsonResponse({
      count: 2,
      results: [
        { id: 12, price: 3.1, currency: 'EUR', date: '2026-11-01', location: null },
        { id: 13, price: 1.9, currency: 'EUR', date: '2026-11-02', location: { osm_address_country_code: 'ESP' } },
      ],
    }),
  });
  const data = await service.lookupPrices(CODE, { countryCode: 'ES' });
  assert.deepEqual(data.observations, []);
});

test('limite les appels réseau distincts sans pénaliser les résultats en cache', async () => {
  let currentTime = 0;
  let requests = 0;
  const service = createPublicDataService({
    now: () => currentTime,
    fetchImpl: async () => {
      requests += 1;
      return jsonResponse({ status: 0 });
    },
  });

  const codes = Array.from({ length: 10 }, (_, index) => String(index).padStart(8, '0'));
  for (const code of codes) await service.lookupProduct(code);
  await assert.rejects(
    service.lookupProduct('00000010'),
    (error) => error instanceof PublicDataError && error.status === 429,
  );
  await service.lookupProduct(codes[0]);
  assert.equal(requests, 10);

  currentTime += 60_000;
  await service.lookupProduct('00000010');
  assert.equal(requests, 11);
});

test('garde la fiche produit disponible si Open Prices est momentanément hors ligne', async () => {
  const service = createPublicDataService({
    fetchImpl: async (url) => {
      if (String(url).startsWith('https://prices.openfoodfacts.org/')) throw new Error('réseau indisponible');
      return jsonResponse({
        status: 1,
        product: { code: CODE, product_name: 'Produit exemple', product_type: 'product' },
      });
    },
  });

  const data = await service.lookup(CODE);
  assert.equal(data.product.available, true);
  assert.equal(data.product.productTypeLabel, 'Open Products Facts');
  assert.equal(data.prices.available, false);
  assert.match(data.prices.error, /impossible|indisponible/i);
});
