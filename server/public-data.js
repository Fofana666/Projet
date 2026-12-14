const PRODUCT_API = 'https://world.openfoodfacts.org/api/v3/product';
const PRICES_API = 'https://prices.openfoodfacts.org/api/v1/prices';
const USER_AGENT = 'GestiStock/1.0 (+https://github.com/Fofana666/Projet)';
const MAX_RESPONSE_BYTES = 2_000_000;
const REQUEST_TIMEOUT_MS = 6_000;
const PRODUCT_TTL_MS = 6 * 60 * 60 * 1000;
const PRICE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const SOURCE_RATE_WINDOW_MS = 60_000;
const MAX_SOURCE_REQUESTS_PER_WINDOW = 10;

const PRODUCT_PROJECTS = {
  food: { label: 'Open Food Facts', host: 'world.openfoodfacts.org' },
  beauty: { label: 'Open Beauty Facts', host: 'world.openbeautyfacts.org' },
  petfood: { label: 'Open Pet Food Facts', host: 'world.openpetfoodfacts.org' },
  product: { label: 'Open Products Facts', host: 'world.openproductsfacts.org' },
};

export class PublicDataError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PublicDataError';
    this.status = status;
  }
}

/** Accept only GTIN/EAN/UPC digits; never use a user-provided URL upstream. */
export function normalizePublicBarcode(value) {
  const code = String(value || '').trim().replace(/[\s-]/g, '');
  return /^\d{8,14}$/.test(code) ? code : '';
}

function cleanText(value, max = 240) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, max);
}

function publicHttpsImage(value) {
  const raw = cleanText(value, 2000);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const allowedHosts = new Set([
      'images.openfoodfacts.org',
      'images.openbeautyfacts.org',
      'images.openpetfoodfacts.org',
      'images.openproductsfacts.org',
    ]);
    return url.protocol === 'https:'
      && !url.username && !url.password
      && (!url.port || url.port === '443')
      && allowedHosts.has(url.hostname.toLowerCase())
      ? url.href : '';
  } catch {
    return '';
  }
}

function publicProductUrl(code, kind) {
  const project = PRODUCT_PROJECTS[kind] || PRODUCT_PROJECTS.food;
  return `https://${project.host}/product/${encodeURIComponent(code)}`;
}

function productTypeOf(value) {
  const type = cleanText(value, 40).toLowerCase();
  if (PRODUCT_PROJECTS[type]) return type;
  if (type.includes('beaut')) return 'beauty';
  if (type.includes('pet')) return 'petfood';
  if (type.includes('product')) return 'product';
  return type ? 'product' : 'food';
}

function cached(map, key, ttl, now) {
  const entry = map.get(key);
  if (!entry) return null;
  if (now() - entry.createdAt >= ttl) {
    map.delete(key);
    return null;
  }
  return structuredClone(entry.value);
}

function remember(map, key, value, now) {
  if (map.size >= MAX_CACHE_ENTRIES && !map.has(key)) {
    map.delete(map.keys().next().value);
  }
  map.set(key, { createdAt: now(), value: structuredClone(value) });
}

function createRateLimiter(limit, windowMs, now, message) {
  const requests = [];
  return () => {
    const current = now();
    while (requests.length && current - requests[0] >= windowMs) requests.shift();
    if (requests.length >= limit) throw new PublicDataError(429, message);
    requests.push(current);
  };
}

async function requestJson(fetchImpl, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  timer.unref?.();
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 404) return null;
      if (response.status === 429) {
        throw new PublicDataError(429, 'La source publique limite temporairement les consultations. Réessayez dans une minute.');
      }
      if (response.status >= 500) {
        throw new PublicDataError(503, 'La source publique est temporairement indisponible. Réessayez dans quelques minutes.');
      }
      throw new PublicDataError(502, 'La source publique a refusé la consultation.');
    }
    const length = Number(response.headers?.get?.('content-length') || 0);
    if (length > MAX_RESPONSE_BYTES) {
      throw new PublicDataError(502, 'La réponse de la source publique est trop volumineuse.');
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new PublicDataError(502, 'La réponse de la source publique est trop volumineuse.');
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new PublicDataError(502, 'La source publique a renvoyé des données illisibles.');
    }
  } catch (error) {
    if (error instanceof PublicDataError) throw error;
    throw new PublicDataError(503, 'Impossible de joindre les sources publiques. Vérifiez la connexion Internet du serveur.');
  } finally {
    clearTimeout(timer);
  }
}

function mapProduct(payload, code) {
  const product = payload?.product && typeof payload.product === 'object' ? payload.product : null;
  const kind = productTypeOf(product?.product_type || payload?.product_type);
  const project = PRODUCT_PROJECTS[kind];
  const name = cleanText(product?.product_name_fr || product?.product_name || product?.name, 200);
  const categoriesRaw = product?.categories;
  const categories = (Array.isArray(categoriesRaw)
    ? categoriesRaw
    : typeof categoriesRaw === 'string' ? categoriesRaw.split(',') : [])
    .map((item) => cleanText(item, 100))
    .filter(Boolean)
    .slice(0, 6);
  const statusFound = payload?.status === 1 || payload?.status === '1';
  const found = !!product && !!(statusFound || name || product.code);

  return {
    available: true,
    found,
    barcode: code,
    name,
    brand: cleanText(product?.brands, 160),
    packaging: cleanText(product?.quantity, 100),
    image: publicHttpsImage(product?.image_front_url || product?.image_url || product?.image_front_small_url),
    categories,
    productType: kind,
    productTypeLabel: project.label,
    nutriScore: cleanText(product?.nutriscore_grade, 8).toUpperCase(),
    ecoScore: cleanText(product?.ecoscore_grade, 8).toUpperCase(),
    ingredients: cleanText(product?.ingredients_text_fr || product?.ingredients_text, 400),
    sourceName: project.label,
    sourceUrl: publicProductUrl(code, kind),
    fetchedAt: new Date().toISOString(),
  };
}

function mapPrice(record) {
  if (!record || typeof record !== 'object') return null;
  const price = Number(record.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  const location = record.location && typeof record.location === 'object' ? record.location : {};
  const rawCountryCode = cleanText(
    location.osm_address_country_code
      || location.country_code
      || record.location_osm_address_country_code,
    40,
  ).toUpperCase();
  const countryCode = /^[A-Z]{2}$/.test(rawCountryCode) ? rawCountryCode : '';
  const city = cleanText(
    location.osm_address_city
      || location.city
      || record.location_osm_address_city,
    100,
  );
  const locationName = cleanText(
    location.osm_name
      || location.name
      || record.location_osm_name
      || record.location_name,
    140,
  );

  return {
    id: record.id !== null && record.id !== undefined && Number.isFinite(Number(record.id))
      ? Number(record.id) : null,
    price,
    currency: cleanText(record.currency, 8).toUpperCase(),
    pricePer: cleanText(record.price_per, 24).toUpperCase(),
    date: cleanText(record.date || record.created, 40),
    productName: cleanText(record.product_name || record.product?.product_name, 200),
    locationName,
    city,
    countryCode,
    discounted: record.price_is_discounted === true,
    sourceUrl: 'https://prices.openfoodfacts.org/',
  };
}

function extractPriceRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.results)) return payload.results;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.prices)) return payload.prices;
  return [];
}

export function createPublicDataService({ fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('Une fonction fetch est requise');
  const productCache = new Map();
  const priceCache = new Map();
  // Open Food Facts documents 15 product-read requests/minute per server IP;
  // stay below that cap even when many clients share a GestiStock instance.
  const limitProductRequests = createRateLimiter(
    MAX_SOURCE_REQUESTS_PER_WINDOW,
    SOURCE_RATE_WINDOW_MS,
    now,
    'Limite de consultation du catalogue atteinte. Réessayez dans une minute.',
  );
  const limitPriceRequests = createRateLimiter(
    MAX_SOURCE_REQUESTS_PER_WINDOW,
    SOURCE_RATE_WINDOW_MS,
    now,
    'Limite de consultation des prix atteinte. Réessayez dans une minute.',
  );

  async function lookupProduct(barcode) {
    const code = normalizePublicBarcode(barcode);
    if (!code) throw new PublicDataError(400, 'Code-barres invalide : utilisez un EAN/UPC numérique de 8 à 14 chiffres.');
    const hit = cached(productCache, code, PRODUCT_TTL_MS, now);
    if (hit) return hit;

    const url = new URL(`${PRODUCT_API}/${encodeURIComponent(code)}`);
    url.searchParams.set('product_type', 'all');
    url.searchParams.set('fields', [
      'code', 'product_name', 'product_name_fr', 'brands', 'quantity',
      'image_front_url', 'image_url', 'image_front_small_url', 'categories',
      'product_type', 'nutriscore_grade', 'ecoscore_grade',
      'ingredients_text', 'ingredients_text_fr',
    ].join(','));

    limitProductRequests();
    const payload = await requestJson(fetchImpl, url);
    const result = mapProduct(payload, code);
    remember(productCache, code, result, now);
    return result;
  }

  async function lookupPrices(barcode, { countryCode = '' } = {}) {
    const code = normalizePublicBarcode(barcode);
    if (!code) throw new PublicDataError(400, 'Code-barres invalide : utilisez un EAN/UPC numérique de 8 à 14 chiffres.');
    const country = String(countryCode || '').trim().toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country)) {
      throw new PublicDataError(400, 'Le pays doit être un code ISO à deux lettres (ex. CI ou ES).');
    }
    const cacheKey = `${code}:${country}`;
    const hit = cached(priceCache, cacheKey, PRICE_TTL_MS, now);
    if (hit) return hit;

    const url = new URL(PRICES_API);
    url.searchParams.set('product_code', code);
    url.searchParams.set('page', '1');
    url.searchParams.set('size', '20');
    url.searchParams.set('order_by', '-date');
    if (country) url.searchParams.set('location__osm_address_country_code', country.toLowerCase());

    limitPriceRequests();
    const payload = await requestJson(fetchImpl, url);
    const hasPriceEnvelope = payload === null || Array.isArray(payload)
      || Array.isArray(payload?.results)
      || Array.isArray(payload?.items)
      || Array.isArray(payload?.prices);
    if (!hasPriceEnvelope) {
      throw new PublicDataError(502, 'Open Prices a renvoyé une réponse de format inattendu.');
    }
    const observations = extractPriceRows(payload)
      .map(mapPrice)
      .filter(Boolean)
      .filter((price) => !country || price.countryCode === country)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 20);
    const result = {
      available: true,
      barcode: code,
      countryCode: country,
      total: Number(payload?.count ?? payload?.total ?? observations.length) || observations.length,
      observations,
      sourceName: 'Open Prices',
      sourceUrl: 'https://prices.openfoodfacts.org/',
      fetchedAt: new Date().toISOString(),
    };
    remember(priceCache, cacheKey, result, now);
    return result;
  }

  async function lookup(barcode, { countryCode = '' } = {}) {
    const code = normalizePublicBarcode(barcode);
    if (!code) throw new PublicDataError(400, 'Code-barres invalide : utilisez un EAN/UPC numérique de 8 à 14 chiffres.');
    const country = String(countryCode || '').trim().toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country)) {
      throw new PublicDataError(400, 'Le pays doit être un code ISO à deux lettres (ex. CI ou ES).');
    }

    const [productResult, priceResult] = await Promise.allSettled([
      lookupProduct(code),
      lookupPrices(code, { countryCode: country }),
    ]);
    return {
      barcode: code,
      generatedAt: new Date(now()).toISOString(),
      product: productResult.status === 'fulfilled'
        ? productResult.value
        : {
          available: false,
          found: false,
          error: productResult.reason instanceof PublicDataError
            ? productResult.reason.message
            : 'Le catalogue produit est temporairement indisponible.',
        },
      prices: priceResult.status === 'fulfilled'
        ? priceResult.value
        : {
          available: false,
          barcode: code,
          countryCode: country,
          total: 0,
          observations: [],
          sourceName: 'Open Prices',
          sourceUrl: 'https://prices.openfoodfacts.org/',
          error: priceResult.reason instanceof PublicDataError
            ? priceResult.reason.message
            : 'Les relevés de prix sont temporairement indisponibles.',
        },
    };
  }

  return { lookup, lookupProduct, lookupPrices };
}

const publicDataService = createPublicDataService();
export const lookupPublicData = publicDataService.lookup;
