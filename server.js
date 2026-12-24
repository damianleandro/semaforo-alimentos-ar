import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp as initializeAdminApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  OFF_FIELDS,
  OFF_USER_AGENT,
  VALID_SELLOS,
  buildSearchTokens,
  clampNutrient,
  hasGlutenAllergen,
  hasNonNegatedGlutenIngredient,
  isGenericProductName,
  normalizeBarcode,
  normalizeOpenFoodFactsProduct,
  normalizeProductForFirestore,
  sanitizeLegacyBarcode,
  stripAccents,
  stripNegatedSinTaccClaims,
  tokenizeSearchText
} from './lib/product-normalizer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SEED_BATCH_SIZE = 400;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX_KEYS = 200;
const PRODUCT_CACHE_TTL_MS = 5 * 60 * 1000;
const PRODUCT_CACHE_MAX_KEYS = 1000;
const PRODUCT_SEARCH_CACHE_TTL_MS = 2 * 60 * 1000;
const PRODUCT_SEARCH_CACHE_MAX_KEYS = 200;
const NEGATIVE_BARCODE_CACHE_TTL_MS = 10 * 60 * 1000;
const NEGATIVE_BARCODE_CACHE_MAX_KEYS = 500;
const FIRESTORE_SEARCH_LIMIT = 50;
const FIRESTORE_COMPOUND_SEARCH_LIMIT = 120;
const LOCAL_FALLBACK_THRESHOLD = 10;

class BoundedTtlCache {
  constructor(ttlMs, maxKeys) {
    this.ttlMs = ttlMs;
    this.maxKeys = maxKeys;
    this.store = new Map();
  }

  get(key, now = Date.now()) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key, value, now = Date.now()) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxKeys) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + this.ttlMs });
  }

  delete(key) {
    this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }
}

export function isFirestoreQuotaError(err) {
  if (!err) return false;
  const code = err.code;
  if (
    code === 8 ||
    code === 'RESOURCE_EXHAUSTED' ||
    code === 'resource-exhausted' ||
    code === 429
  ) {
    return true;
  }
  const msg = String(err.message || err.details || err).toLowerCase();
  return (
    msg.includes('resource_exhausted') ||
    msg.includes('resource exhausted') ||
    msg.includes('quota') ||
    msg.includes('429') ||
    msg.includes('too many requests') ||
    msg.includes('rate limit')
  );
}

export function sanitizeLuceneQuery(raw) {
  return String(raw ?? '')
    .replace(/[+\-=&|><!(){}[\]^"~*?:\\/]/g, ' ')
    .replace(/\b(?:AND|OR|NOT)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function getBarcodeVariants(barcode) {
  const variants = new Set([barcode]);
  // UPC-A (12 digits) <-> EAN-13 (leading zero) normalization
  if (/^\d{12}$/.test(barcode)) {
    variants.add(`0${barcode}`);
  } else if (/^0\d{12}$/.test(barcode)) {
    variants.add(barcode.slice(1));
  }
  return Array.from(variants);
}

function loadDefaultAssets() {
  const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
  const rulesConfigPath = path.join(__dirname, 'config', 'reglas_nutricionales.json');
  const baseProductsPath = path.join(__dirname, 'data', 'productos_ar_base.json');

  const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
  const rulesConfig = JSON.parse(fs.readFileSync(rulesConfigPath, 'utf8'));
  const baseProducts = JSON.parse(fs.readFileSync(baseProductsPath, 'utf8'));

  let db = null;
  let adminAuth = null;
  try {
    const adminApp = getApps().length
      ? getApps()[0]
      : initializeAdminApp({ projectId: firebaseConfig.projectId });
    db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
    adminAuth = getAuth(adminApp);
  } catch (err) {
    console.warn('Firebase Admin initialization deferred:', err?.message || err);
  }

  return { db, adminAuth, rulesConfig, baseProducts };
}

function matchesAllTokens(item, queryTokens) {
  if (!queryTokens.length) return false;
  const hayParts = [
    item.codigo_barras || '',
    item.nombre_producto || '',
    item.marca || '',
    item.categoria || '',
    Array.isArray(item.search_tokens) ? item.search_tokens.join(' ') : ''
  ];
  const hay = stripAccents(hayParts.join(' '));
  return queryTokens.every((tok) => hay.includes(tok));
}

function scoreLocalMatch(item, normalizedQuery, queryTokens) {
  const name = stripAccents(item.nombre_producto || '');
  const brand = stripAccents(item.marca || '');
  const barcode = String(item.codigo_barras || '');
  let score = 0;
  if (barcode === normalizedQuery.replace(/[\s-]/g, '')) score += 100;
  if (name.startsWith(normalizedQuery)) score += 30;
  else if (name.includes(normalizedQuery)) score += 20;
  if (brand.includes(normalizedQuery)) score += 10;
  for (const tok of queryTokens) {
    if (name.includes(tok)) score += 4;
    if (brand.includes(tok)) score += 2;
  }
  if (item.estado_revision === 'verificado') score += 3;
  if (item.sodio_mg_100g != null || item.azucares_g_100g != null) score += 2;
  return score;
}

export function createApp(deps = {}) {
  const db = deps.db ?? null;
  const adminAuth = deps.adminAuth ?? null;
  const rulesConfig = deps.rulesConfig ?? {};
  const baseProducts = Array.isArray(deps.baseProducts) ? deps.baseProducts : [];
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const serveStatic = deps.serveStatic ?? false;

  const searchCache = new BoundedTtlCache(SEARCH_CACHE_TTL_MS, SEARCH_CACHE_MAX_KEYS);
  const productCache = new BoundedTtlCache(PRODUCT_CACHE_TTL_MS, PRODUCT_CACHE_MAX_KEYS);
  const productSearchCache = new BoundedTtlCache(
    PRODUCT_SEARCH_CACHE_TTL_MS,
    PRODUCT_SEARCH_CACHE_MAX_KEYS
  );
  const negativeBarcodeCache = new BoundedTtlCache(
    NEGATIVE_BARCODE_CACHE_TTL_MS,
    NEGATIVE_BARCODE_CACHE_MAX_KEYS
  );

  async function fetchJsonWithMeta(url, headers = {}, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(url, { headers, signal: controller.signal });
      if (resp.status === 404) {
        return { ok: false, status: 404, data: null, transientError: false };
      }
      if (resp.status === 429 || resp.status >= 500) {
        return { ok: false, status: resp.status, data: null, transientError: true };
      }
      if (!resp.ok) {
        return { ok: false, status: resp.status, data: null, transientError: false };
      }
      const data = await resp.json();
      return { ok: true, status: resp.status, data, transientError: false };
    } catch {
      return { ok: false, status: 0, data: null, transientError: true };
    } finally {
      clearTimeout(timer);
    }
  }

  function isOffSuccess(payload) {
    return Boolean(
      payload &&
        payload.product &&
        typeof payload.product === 'object' &&
        (payload.status === 'success' || payload.status === 1)
    );
  }

  async function searchOpenFoodFactsFallback(rawQuery) {
    const safeQuery = sanitizeLuceneQuery(rawQuery);
    if (!safeQuery) return [];

    const cacheKey = stripAccents(safeQuery);
    const cached = searchCache.get(cacheKey, nowFn());
    if (cached !== undefined) {
      return cached;
    }

    const luceneQuery = `countries:"en:argentina" AND (${safeQuery})`;
    const url =
      `https://search.openfoodfacts.org/search?q=${encodeURIComponent(luceneQuery)}` +
      `&page_size=12&fields=${encodeURIComponent(OFF_FIELDS)}`;

    const res = await fetchJsonWithMeta(
      url,
      { 'User-Agent': OFF_USER_AGENT, Accept: 'application/json' },
      4500
    );

    if (!res.ok || !res.data) {
      return [];
    }

    const hits = Array.isArray(res.data.hits)
      ? res.data.hits
      : Array.isArray(res.data.products)
        ? res.data.products
        : [];

    const normalizedHits = [];
    for (const hit of hits) {
      if (!hit || !hit.code) continue;
      const normalized = normalizeOpenFoodFactsProduct(hit, hit.code, 'openfoodfacts');
      if (normalized && !isGenericProductName(normalized.nombre_producto)) {
        normalizedHits.push(normalized);
      }
    }

    searchCache.set(cacheKey, normalizedHits, nowFn());
    return normalizedHits;
  }

  async function lookupExternalBarcodeSources(barcode) {
    const variants = getBarcodeVariants(barcode);
    const cacheKey = barcode;
    if (negativeBarcodeCache.get(cacheKey, nowFn()) === true) {
      return null;
    }

    const headers = { 'User-Agent': OFF_USER_AGENT, Accept: 'application/json' };
    let sawTransientError = false;

    // 1. Open Food Facts Argentina v3 (handles both v3 `status: "success"` and v2 `status: 1`)
    for (const code of variants) {
      const arRes = await fetchJsonWithMeta(
        `https://ar.openfoodfacts.org/api/v3/product/${encodeURIComponent(code)}.json?fields=${encodeURIComponent(OFF_FIELDS)}`,
        headers,
        4500
      );
      if (arRes.transientError) sawTransientError = true;
      if (arRes.ok && isOffSuccess(arRes.data)) {
        const normalized = normalizeOpenFoodFactsProduct(arRes.data, barcode, 'openfoodfacts');
        if (normalized) return normalized;
      }
    }

    // 2. Open Food Facts World v3 (international / LATAM imports)
    for (const code of variants) {
      const worldRes = await fetchJsonWithMeta(
        `https://world.openfoodfacts.org/api/v3/product/${encodeURIComponent(code)}.json?fields=${encodeURIComponent(OFF_FIELDS)}`,
        headers,
        4500
      );
      if (worldRes.transientError) sawTransientError = true;
      if (worldRes.ok && isOffSuccess(worldRes.data)) {
        const normalized = normalizeOpenFoodFactsProduct(worldRes.data, barcode, 'openfoodfacts_world');
        if (normalized) return normalized;
      }
    }

    // 3. Open Products Facts (with UPC-A <-> EAN-13 variants) & UPCitemdb (name/brand only, no nutrition)
    const opfPromises = variants.map((code) =>
      fetchJsonWithMeta(
        `https://world.openproductsfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=code,product_name,product_name_es,brands,categories,image_front_small_url`,
        headers,
        3500
      )
    );
    const upcPromise = fetchJsonWithMeta(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`,
      { Accept: 'application/json', 'User-Agent': OFF_USER_AGENT },
      3500
    );

    const [opfResults, upcRes] = await Promise.all([Promise.all(opfPromises), upcPromise]);
    if (upcRes.transientError) sawTransientError = true;

    for (const opfRes of opfResults) {
      if (opfRes.transientError) sawTransientError = true;
      const opfData = opfRes.data;
      const name = opfData?.product?.product_name_es || opfData?.product?.product_name;
      if (opfRes.ok && isOffSuccess(opfData) && name && !isGenericProductName(name)) {
        return normalizeProductForFirestore({
          codigo_barras: barcode,
          nombre_producto: name,
          marca: opfData.product.brands || 'Marca no informada',
          categoria: opfData.product.categories?.split(',')[0] || 'Alimento envasado',
          imagen_url: opfData.product.image_front_small_url || '',
          porcion_gramos: null,
          sodio_mg_100g: null,
          azucares_g_100g: null,
          carbohidratos_g_100g: null,
          fibra_g_100g: null,
          grasas_saturadas_g_100g: null,
          calorias_kcal_100g: null,
          ingredientes_texto: '',
          sellos_ley_27642: [],
          fuente: 'catalogo_externo',
          estado_nutricion: 'faltante',
          estado_revision: 'pendiente_revision',
          fecha_actualizacion: new Date(nowFn()).toISOString().slice(0, 10)
        });
      }
    }

    const upcItem = Array.isArray(upcRes.data?.items) ? upcRes.data.items[0] : null;
    if (upcRes.ok && upcItem?.title && !isGenericProductName(upcItem.title)) {
      return normalizeProductForFirestore({
        codigo_barras: barcode,
        nombre_producto: String(upcItem.title),
        marca: String(upcItem.brand || 'Marca no informada'),
        categoria:
          String(upcItem.category || 'Alimento envasado').split('>').pop()?.trim() ||
          'Alimento envasado',
        imagen_url:
          Array.isArray(upcItem.images) && upcItem.images[0] ? String(upcItem.images[0]) : '',
        porcion_gramos: null,
        sodio_mg_100g: null,
        azucares_g_100g: null,
        carbohidratos_g_100g: null,
        fibra_g_100g: null,
        grasas_saturadas_g_100g: null,
        calorias_kcal_100g: null,
        ingredientes_texto: '',
        sellos_ley_27642: [],
        fuente: 'catalogo_externo',
        estado_nutricion: 'faltante',
        estado_revision: 'pendiente_revision',
        fecha_actualizacion: new Date(nowFn()).toISOString().slice(0, 10)
      });
    }

    // Only cache confirmed misses (do NOT negative-cache 429/5xx/network errors)
    if (!sawTransientError) {
      negativeBarcodeCache.set(cacheKey, true, nowFn());
    }

    return null;
  }

  let catalogSeeded = false;
  async function ensureBaseCatalogSeeded() {
    if (catalogSeeded || !db || baseProducts.length === 0) return;
    try {
      const col = db.collection('products');
      const missing = [];

      // Check existence in chunked batch reads (db.getAll) instead of sequential ref.get()
      for (let i = 0; i < baseProducts.length; i += SEED_BATCH_SIZE) {
        const slice = baseProducts.slice(i, i + SEED_BATCH_SIZE);
        const refs = slice.map((prod) => col.doc(prod.codigo_barras));
        const snaps =
          typeof db.getAll === 'function'
            ? await db.getAll(...refs)
            : await Promise.all(refs.map((r) => r.get()));
        snaps.forEach((snap, idx) => {
          if (!snap.exists) {
            missing.push(slice[idx]);
          }
        });
      }

      if (missing.length > 0) {
        for (let i = 0; i < missing.length; i += SEED_BATCH_SIZE) {
          const chunk = missing.slice(i, i + SEED_BATCH_SIZE);
          const batch = db.batch();
          for (const prod of chunk) {
            const ref = col.doc(prod.codigo_barras);
            batch.set(ref, {
              ...prod,
              search_tokens: buildSearchTokens(prod)
            });
          }
          await batch.commit();
        }
        console.log(`Seeded ${missing.length} reference Argentine products into Firestore.`);
      }
      catalogSeeded = true;
    } catch (err) {
      console.warn('Could not seed Firestore base catalog:', err?.message || err);
    }
  }

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  app.use(express.json({ limit: '512kb' }));

  const SIN_TACC_QUERY_RE = /(?:^|\s)(?:sin\s*tacc|sin\s*t\.a\.c\.c\.?|libre\s+de\s+gluten|sin\s+gluten)(?:\s|$)/i;
  const CON_TACC_QUERY_RE = /(?:^|\s)con\s+(?:tacc|t\.a\.c\.c\.?|gluten)(?:\s|$)/i;

  function hasGlutenAllergenTag(item) {
    if (!item || !Array.isArray(item.alergenos_tags)) return false;
    return hasGlutenAllergen(item.alergenos_tags);
  }

  function isSinTaccDoc(item) {
    if (!item) return false;
    const conds = Array.isArray(item.condiciones_alimentarias) ? item.condiciones_alimentarias : [];
    if (conds.includes('sin_tacc')) return true;
    const name = stripNegatedSinTaccClaims(stripAccents(item.nombre_producto || ''));
    return /\b(?:sin\s+tacc|libre\s+de\s+gluten|sin\s+gluten)\b/.test(name);
  }

  function catalogSortRank(item, curatedBarcodes) {
    const est = item?.estado_nutricion || '';
    const isQuarantined = est === 'cuarentena_porcion' || est === 'outlier_descartado';
    const hasNutrients =
      item?.sodio_mg_100g != null ||
      item?.azucares_g_100g != null ||
      item?.grasas_saturadas_g_100g != null;
    const isOk = !isQuarantined && (est === 'ok' || (est !== 'faltante' && hasNutrients));
    const isCurated = curatedBarcodes.has(item?.codigo_barras);
    if (isOk && isCurated) return 0;
    if (isOk && item?.estado_revision === 'verificado') return 1;
    if (isOk) return 2;
    if (!isQuarantined && isCurated) return 3;
    if (!isQuarantined) return 4;
    return 5;
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'semaforo-alimentos-ar' });
  });

  app.get('/api/rules', (_req, res) => {
    res.json(rulesConfig);
  });

  // Daily reference price snapshot (zero fabrication; loaded lazily from data/daily_prices_snapshot.json)
  const dailyPricesPath = path.join(__dirname, 'data', 'daily_prices_snapshot.json');
  const dailyStatusPath = path.join(__dirname, 'data', 'daily_scrape_status.json');
  let pricesCache = { mtimeMs: -1, items: {}, meta: null };
  let statusCache = { mtimeMs: -1, payload: null };

  function loadDailyPrices() {
    try {
      if (!fs.existsSync(dailyPricesPath)) return { items: {}, meta: null };
      const st = fs.statSync(dailyPricesPath);
      if (st.mtimeMs === pricesCache.mtimeMs) return pricesCache;
      const parsed = JSON.parse(fs.readFileSync(dailyPricesPath, 'utf8'));
      pricesCache = {
        mtimeMs: st.mtimeMs,
        items: parsed && typeof parsed.items === 'object' && parsed.items ? parsed.items : {},
        meta: {
          updated_at: parsed?.updated_at || null,
          date: parsed?.date || null,
          currency: parsed?.currency || 'ARS',
          count: Number(parsed?.count || 0),
          attribution: parsed?.attribution || ''
        }
      };
      return pricesCache;
    } catch {
      return { items: {}, meta: null };
    }
  }

  function loadDailyScrapeStatus() {
    try {
      if (!fs.existsSync(dailyStatusPath)) return null;
      const st = fs.statSync(dailyStatusPath);
      if (st.mtimeMs === statusCache.mtimeMs) return statusCache.payload;
      statusCache = {
        mtimeMs: st.mtimeMs,
        payload: JSON.parse(fs.readFileSync(dailyStatusPath, 'utf8'))
      };
      return statusCache.payload;
    } catch {
      return null;
    }
  }

  function attachPriceReference(product) {
    if (!product || !product.codigo_barras) return product;
    const { items } = loadDailyPrices();
    const variants = getBarcodeVariants(String(product.codigo_barras));
    for (const code of variants) {
      const ref = items[code];
      if (ref && Number(ref.precio_ars) > 0) {
        return {
          ...product,
          precio_referencia: {
            precio_ars: ref.precio_ars,
            min_ars: ref.min_ars,
            max_ars: ref.max_ars,
            cadena: ref.cadena,
            fecha: ref.fecha,
            fuente: ref.fuente,
            ofertas: Array.isArray(ref.ofertas) ? ref.ofertas : []
          }
        };
      }
    }
    return product;
  }

  app.get('/api/prices/status', (_req, res) => {
    const status = loadDailyScrapeStatus();
    if (!status) {
      return res.status(404).json({ ok: false, message: 'Todavía no hay una corrida diaria registrada.' });
    }
    return res.json({ ok: true, ...status });
  });

  app.get('/api/prices/:barcode', (req, res) => {
    const rawParam = String(req.params.barcode || '').trim();
    if (!/^\d{8,14}$/.test(rawParam)) {
      return res.status(400).json({ error: 'Ingresá un código de barras válido (8 a 14 dígitos).' });
    }
    const { items } = loadDailyPrices();
    for (const code of getBarcodeVariants(rawParam)) {
      if (items[code]) {
        return res.json({ found: true, price: items[code] });
      }
    }
    return res.status(404).json({ found: false, codigo_barras: rawParam });
  });

  // List reference products or search by accent-insensitive tokens (Firestore array-contains + Search-a-licious fallback)
  app.get('/api/products', async (req, res) => {
    const rawQ = String(req.query.q || '').trim();
    const normQ = stripAccents(rawQ);
    try {
      if (!rawQ) {
        const cachedDefault = productSearchCache.get('__default__', nowFn());
        if (cachedDefault !== undefined) {
          return res.json(cachedDefault);
        }
        await ensureBaseCatalogSeeded();
        let localItems = [];
        if (db) {
          const snap = await db.collection('products').limit(60).get();
          localItems = snap.docs.map((d) => d.data());
        }
        if (localItems.length === 0) {
          localItems = baseProducts;
        }
        const curatedBarcodes = new Set(baseProducts.map((p) => p.codigo_barras));
        const sorted = [...localItems].sort(
          (a, b) => catalogSortRank(a, curatedBarcodes) - catalogSortRank(b, curatedBarcodes)
        );
        const payload = { items: sorted.slice(0, 24), source: db ? 'firestore' : 'base' };
        if (db && payload.items.length > 0) {
          productSearchCache.set('__default__', payload, nowFn());
        }
        return res.json(payload);
      }

      // Guard against 1-char noise queries (only valid 8..14 digit barcodes bypass length check)
      const compactDigits = rawQ.replace(/[\s-]/g, '');
      const looksLikeBarcode = /^\d{8,14}$/.test(compactDigits);
      if (!looksLikeBarcode && rawQ.length < 2) {
        return res.json({ items: [], source: 'local', count: 0 });
      }
      const hasDigits = /\d/.test(compactDigits);

      const searchCacheKey = normQ.replace(/\s+/g, ' ');
      const cachedSearch = productSearchCache.get(searchCacheKey, nowFn());
      if (cachedSearch !== undefined) {
        return res.json(cachedSearch);
      }

      await ensureBaseCatalogSeeded();

      const matchedLocal = [];
      const seenLocal = new Set();
      const pushLocal = (item) => {
        if (!item || !item.codigo_barras || seenLocal.has(item.codigo_barras)) return;
        seenLocal.add(item.codigo_barras);
        matchedLocal.push(item);
      };

      // 1. Direct point lookup when query looks like a barcode (8..14 digits)
      if (looksLikeBarcode) {
        const cachedProd = productCache.get(compactDigits, nowFn());
        if (cachedProd !== undefined) {
          const payload = { items: [cachedProd], source: db ? 'firestore' : 'base' };
          return res.json(payload);
        }
        const variants = getBarcodeVariants(compactDigits);
        if (db) {
          for (const code of variants) {
            const docSnap = await db.collection('products').doc(code).get();
            if (docSnap.exists) {
              const docData = docSnap.data();
              productCache.set(compactDigits, docData, nowFn());
              productCache.set(code, docData, nowFn());
              pushLocal(docData);
            }
          }
        } else {
          for (const p of baseProducts) {
            if (variants.includes(p.codigo_barras)) pushLocal(p);
          }
        }
        if (matchedLocal.length > 0) {
          const payload = { items: matchedLocal.slice(0, 18), source: db ? 'firestore' : 'base' };
          if (db) {
            productSearchCache.set(searchCacheKey, payload, nowFn());
          }
          return res.json(payload);
        }
      }

      // 2. Dietary phrase handling: `sin tacc` / `libre de gluten` / `sin gluten` vs `con tacc` / `con gluten`
      const isSinTaccQuery = SIN_TACC_QUERY_RE.test(normQ);
      const isConTaccQuery = !isSinTaccQuery && CON_TACC_QUERY_RE.test(normQ);

      let firestoreSearchFailed = false;
      let queryTokens = tokenizeSearchText(rawQ);

      if (isSinTaccQuery) {
        const remainder = normQ
          .replace(SIN_TACC_QUERY_RE, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const extraTokens = tokenizeSearchText(remainder);
        queryTokens = extraTokens;
        const primaryExtra = extraTokens.reduce(
          (best, tok) => (tok.length > best.length ? tok : best),
          ''
        );

        if (db) {
          try {
            const snap = primaryExtra
              ? await db
                  .collection('products')
                  .where('search_tokens', 'array-contains', primaryExtra)
                  .limit(FIRESTORE_COMPOUND_SEARCH_LIMIT)
                  .get()
              : await db
                  .collection('products')
                  .where('condiciones_alimentarias', 'array-contains', 'sin_tacc')
                  .limit(FIRESTORE_SEARCH_LIMIT)
                  .get();
            const candidates = snap.docs.map((d) => d.data());
            for (const item of candidates) {
              if (!isSinTaccDoc(item) || hasGlutenAllergenTag(item)) continue;
              if (extraTokens.length === 0 || matchesAllTokens(item, extraTokens)) {
                pushLocal(item);
              }
            }
          } catch (err) {
            if (isFirestoreQuotaError(err)) throw err;
            firestoreSearchFailed = true;
            console.warn('Firestore sin_tacc search failed:', err?.message || err);
          }
        } else {
          for (const item of baseProducts) {
            if (!isSinTaccDoc(item) || hasGlutenAllergenTag(item)) continue;
            if (extraTokens.length === 0 || matchesAllTokens(item, extraTokens)) {
              pushLocal(item);
            }
          }
        }
      } else if (isConTaccQuery) {
        const remainder = normQ
          .replace(CON_TACC_QUERY_RE, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const extraTokens = tokenizeSearchText(remainder);
        queryTokens = extraTokens;
        const primaryExtra = extraTokens.reduce(
          (best, tok) => (tok.length > best.length ? tok : best),
          ''
        );

        if (db) {
          try {
            const snap = primaryExtra
              ? await db
                  .collection('products')
                  .where('search_tokens', 'array-contains', primaryExtra)
                  .limit(FIRESTORE_SEARCH_LIMIT)
                  .get()
              : await db
                  .collection('products')
                  .where('alergenos_tags', 'array-contains', 'en:gluten')
                  .limit(FIRESTORE_SEARCH_LIMIT)
                  .get();
            const candidates = snap.docs.map((d) => d.data());
            for (const item of candidates) {
              if (isSinTaccDoc(item)) continue;
              if (extraTokens.length === 0 || matchesAllTokens(item, extraTokens)) {
                pushLocal(item);
              }
            }
          } catch (err) {
            if (isFirestoreQuotaError(err)) throw err;
            firestoreSearchFailed = true;
            console.warn('Firestore con_tacc search failed:', err?.message || err);
          }
        } else {
          for (const item of baseProducts) {
            if (isSinTaccDoc(item)) continue;
            if (extraTokens.length === 0 || matchesAllTokens(item, extraTokens)) {
              pushLocal(item);
            }
          }
        }
      } else {
        // 3. Scalable tokenized Firestore search (`search_tokens` array-contains on longest token)
        const primaryToken = queryTokens.reduce(
          (best, tok) => (tok.length > best.length ? tok : best),
          ''
        );

        if (!primaryToken && !hasDigits) {
          return res.json({ items: [], source: 'local', count: 0 });
        }

        if (db && primaryToken) {
          try {
            const snap = await db
              .collection('products')
              .where('search_tokens', 'array-contains', primaryToken)
              .limit(FIRESTORE_SEARCH_LIMIT)
              .get();
            const candidates = snap.docs.map((d) => d.data());
            for (const item of candidates) {
              if (matchesAllTokens(item, queryTokens)) {
                pushLocal(item);
              }
            }
          } catch (err) {
            if (isFirestoreQuotaError(err)) throw err;
            firestoreSearchFailed = true;
            console.warn('Firestore token search failed:', err?.message || err);
          }
        } else if (!db && queryTokens.length > 0) {
          for (const item of baseProducts) {
            if (matchesAllTokens(item, queryTokens)) {
              pushLocal(item);
            }
          }
        }
      }

      matchedLocal.sort((a, b) => {
        if (isConTaccQuery) {
          const ga = hasGlutenAllergenTag(a) ? 1 : 0;
          const gb = hasGlutenAllergenTag(b) ? 1 : 0;
          if (ga !== gb) return gb - ga;
        }
        return scoreLocalMatch(b, normQ, queryTokens) - scoreLocalMatch(a, normQ, queryTokens);
      });

      // 4. Fallback to Search-a-licious when local catalog returns < 10 matches (or query failed)
      // Skip external fallback for dietary phrase searches that already matched locally.
      let offResults = [];
      const skipFallback =
        (isSinTaccQuery || isConTaccQuery) && matchedLocal.length > 0 && !firestoreSearchFailed;
      if (!skipFallback && (matchedLocal.length < LOCAL_FALLBACK_THRESHOLD || firestoreSearchFailed)) {
        offResults = await searchOpenFoodFactsFallback(rawQ);
        if (isConTaccQuery) {
          offResults = offResults.filter((item) => !isSinTaccDoc(item));
        } else if (isSinTaccQuery) {
          offResults = offResults.filter((item) => !hasGlutenAllergenTag(item));
        }
      }

      const seen = new Set();
      const combined = [];
      for (const item of [...matchedLocal, ...offResults]) {
        if (!item?.codigo_barras || seen.has(item.codigo_barras)) continue;
        seen.add(item.codigo_barras);
        combined.push(item);
      }

      const source =
        offResults.length > 0
          ? matchedLocal.length > 0
            ? 'combined'
            : 'searchalicious'
          : db
            ? 'firestore'
            : 'base';

      const payload = { items: combined.slice(0, 18), source };
      if (!firestoreSearchFailed && payload.items.length > 0) {
        productSearchCache.set(searchCacheKey, payload, nowFn());
      }
      return res.json(payload);
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        res.setHeader('Retry-After', '5');
        return res.status(503).json({
          error:
            'La base de datos está temporalmente ocupada por límite de consultas. Reintentá en unos segundos.'
        });
      }
      console.error('Error searching products:', err);
      return res.status(500).json({ error: 'No pudimos buscar productos en este momento.' });
    }
  });

  // Lookup single product by barcode (Firestore -> OFF AR v3 -> OFF World v3 -> OPF -> UPCitemdb)
  app.get('/api/products/:barcode', async (req, res) => {
    const rawParam = String(req.params.barcode || '').trim();
    if (!/^\d{8,14}$/.test(rawParam)) {
      return res.status(400).json({ error: 'Ingresá un código de barras válido (entre 8 y 14 dígitos).' });
    }
    const barcode = sanitizeLegacyBarcode(rawParam);
    if (!barcode || /^0+$/.test(barcode)) {
      return res.status(400).json({ error: 'Ingresá un código de barras válido (entre 8 y 14 dígitos).' });
    }

    try {
      const cachedProduct = productCache.get(barcode, nowFn());
      if (cachedProduct !== undefined) {
        return res.json({ found: true, product: attachPriceReference(cachedProduct), cached: true });
      }

      await ensureBaseCatalogSeeded();
      const variants = getBarcodeVariants(barcode);

      // 1. Check Firestore community & cached catalog first
      if (db) {
        for (const code of variants) {
          const docSnap = await db.collection('products').doc(code).get();
          if (docSnap.exists) {
            const docData = docSnap.data();
            productCache.set(barcode, docData, nowFn());
            productCache.set(code, docData, nowFn());
            return res.json({ found: true, product: attachPriceReference(docData), cached: true });
          }
        }
      } else {
        const baseMatch = baseProducts.find((p) => variants.includes(p.codigo_barras));
        if (baseMatch) {
          productCache.set(barcode, baseMatch, nowFn());
          return res.json({ found: true, product: attachPriceReference(baseMatch), cached: true });
        }
      }

      // 2. Multi-source external lookup
      const externalProduct = await lookupExternalBarcodeSources(barcode);
      if (externalProduct) {
        const canPersist =
          db &&
          externalProduct.fuente !== 'catalogo_externo' &&
          !isGenericProductName(externalProduct.nombre_producto);

        if (canPersist) {
          const toStore = normalizeProductForFirestore(externalProduct);
          await db
            .collection('products')
            .doc(barcode)
            .set(toStore, { merge: true })
            .catch((cacheErr) => {
              console.warn('Firestore cache write skipped:', cacheErr?.message || cacheErr);
            });
          productCache.set(barcode, toStore, nowFn());
          productSearchCache.clear();
        } else if (!isGenericProductName(externalProduct.nombre_producto)) {
          productCache.set(barcode, externalProduct, nowFn());
        }
        return res.json({ found: true, product: attachPriceReference(externalProduct), cached: false });
      }

      return res.status(404).json({
        found: false,
        codigo_barras: barcode,
        message:
          'Este código todavía no existe en nuestras bases. Podés sacar una foto de la tabla nutricional para evaluarlo ahora y sumarlo a la base comunitaria.'
      });
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        res.setHeader('Retry-After', '5');
        return res.status(503).json({
          found: false,
          codigo_barras: barcode,
          error:
            'La base de datos está temporalmente ocupada por límite de consultas. Reintentá en unos segundos.'
        });
      }
      console.error('Error fetching barcode:', err);
      return res.status(502).json({
        found: false,
        codigo_barras: barcode,
        error:
          'No pudimos conectar con los catálogos externos. Probá leer la etiqueta o marcar los sellos negros.'
      });
    }
  });

  // Authenticated community contribution: adds missing products (barcode + nutrition table OCR/manual)
  // into Firestore `products` (always `pendiente_revision` when modified/created) and logs `product_reports`.
  app.post('/api/products/contribute', async (req, res) => {
    if (!db || !adminAuth) {
      return res.status(503).json({ error: 'Servicio de base de datos no disponible en este momento.' });
    }

    const authHeader = String(req.headers.authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      return res
        .status(401)
        .json({ error: 'Necesitás iniciar sesión con Google para sumar productos a la base.' });
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return res.status(401).json({ error: 'Tu sesión expiró. Iniciá sesión con Google nuevamente.' });
    }

    const body = req.body || {};
    const codigoBarras = normalizeBarcode(body.codigo_barras);
    const nombreProducto = String(body.nombre_producto || '').trim().slice(0, 200);
    const marca = String(body.marca || '').trim().slice(0, 120) || 'Aporte comunitario';
    const ingredientesTexto = String(body.ingredientes_texto || '').trim().slice(0, 3000);
    const fuente = body.fuente === 'foto_ocr' ? 'foto_ocr' : 'manual';

    if (!codigoBarras || codigoBarras.length < 8 || codigoBarras.length > 14) {
      return res.status(400).json({
        error: 'Para guardar en el catálogo comunitario necesitás un código de barras válido (8 a 14 dígitos).'
      });
    }
    if (nombreProducto.length < 2) {
      return res.status(400).json({ error: 'Escribí el nombre del alimento para guardarlo.' });
    }

    const sellosRaw = Array.isArray(body.sellos_ley_27642) ? body.sellos_ley_27642 : [];
    const sellos = Array.from(new Set(sellosRaw.filter((s) => VALID_SELLOS.has(String(s)))));

    const categoryHint = `Aporte comunitario AR ${nombreProducto}`;
    const sodio = clampNutrient('sodio_mg_100g', body.sodio_mg_100g, categoryHint);
    const azucares = clampNutrient('azucares_g_100g', body.azucares_g_100g, categoryHint);
    const carbohidratos = clampNutrient('carbohidratos_g_100g', body.carbohidratos_g_100g, categoryHint);
    const fibra = clampNutrient('fibra_g_100g', body.fibra_g_100g, categoryHint);
    const grasasSat = clampNutrient('grasas_saturadas_g_100g', body.grasas_saturadas_g_100g, categoryHint);
    const calorias = clampNutrient('calorias_kcal_100g', body.calorias_kcal_100g, categoryHint);
    const porcion = clampNutrient('porcion_gramos', body.porcion_gramos, categoryHint);

    if (
      sodio === null &&
      azucares === null &&
      grasasSat === null &&
      sellos.length === 0 &&
      ingredientesTexto.length < 5
    ) {
      return res.status(400).json({
        error:
          'Cargá al menos la foto de la tabla nutricional, un valor (sodio/azúcares/grasas) o los sellos negros.'
      });
    }

    const today = new Date(nowFn()).toISOString().slice(0, 10);
    const hasNewNutrient =
      sodio !== null ||
      azucares !== null ||
      carbohidratos !== null ||
      fibra !== null ||
      grasasSat !== null ||
      calorias !== null;
    const productRecord = normalizeProductForFirestore({
      codigo_barras: codigoBarras,
      nombre_producto: nombreProducto,
      marca,
      categoria: 'Aporte comunitario AR',
      porcion_gramos: porcion,
      sodio_mg_100g: sodio,
      azucares_g_100g: azucares,
      carbohidratos_g_100g: carbohidratos,
      fibra_g_100g: fibra,
      grasas_saturadas_g_100g: grasasSat,
      calorias_kcal_100g: calorias,
      ingredientes_texto: ingredientesTexto,
      sellos_ley_27642: sellos,
      fuente,
      estado_nutricion: hasNewNutrient ? 'ok' : 'faltante',
      estado_revision: 'pendiente_revision',
      fecha_actualizacion: today
    });

    try {
      const productRef = db.collection('products').doc(codigoBarras);
      const existingSnap = await productRef.get();
      let savedToCatalog = false;

      if (!existingSnap.exists) {
        await productRef.set(productRecord);
        savedToCatalog = true;
      } else {
        const existing = existingSnap.data() || {};
        const missingCore =
          existing.sodio_mg_100g == null ||
          existing.azucares_g_100g == null ||
          !existing.ingredientes_texto;

        // Only enrich non-verified or incomplete records; mark as pendiente_revision when unverified user values are merged
        if (existing.estado_revision !== 'verificado' || missingCore) {
          const mergedSodio = existing.sodio_mg_100g ?? sodio;
          const mergedAzucares = existing.azucares_g_100g ?? azucares;
          const mergedCarbs = existing.carbohidratos_g_100g ?? carbohidratos;
          const mergedFibra = existing.fibra_g_100g ?? fibra;
          const mergedSat = existing.grasas_saturadas_g_100g ?? grasasSat;
          const mergedKcal = existing.calorias_kcal_100g ?? calorias;
          const hasMergedNutrient =
            mergedSodio != null ||
            mergedAzucares != null ||
            mergedCarbs != null ||
            mergedFibra != null ||
            mergedSat != null ||
            mergedKcal != null;

          const mergedIngredientes = existing.ingredientes_texto || ingredientesTexto;
          const mergedAlergenos = Array.isArray(existing.alergenos_tags)
            ? existing.alergenos_tags
            : [];
          let mergedCondiciones = Array.isArray(existing.condiciones_alimentarias)
            ? existing.condiciones_alimentarias
            : [];
          if (
            mergedCondiciones.length > 0 &&
            (hasGlutenAllergen(mergedAlergenos) || hasNonNegatedGlutenIngredient(mergedIngredientes))
          ) {
            mergedCondiciones = mergedCondiciones.filter(
              (c) => c !== 'sin_tacc' && c !== 'libre_de_gluten' && c !== 'libre_de_trigo'
            );
          }

          const merged = normalizeProductForFirestore({
            ...existing,
            codigo_barras: codigoBarras,
            nombre_producto: !isGenericProductName(existing.nombre_producto)
              ? existing.nombre_producto
              : nombreProducto,
            marca:
              existing.marca && existing.marca !== 'Marca no informada' ? existing.marca : marca,
            porcion_gramos: existing.porcion_gramos ?? porcion,
            sodio_mg_100g: mergedSodio,
            azucares_g_100g: mergedAzucares,
            carbohidratos_g_100g: mergedCarbs,
            fibra_g_100g: mergedFibra,
            grasas_saturadas_g_100g: mergedSat,
            calorias_kcal_100g: mergedKcal,
            ingredientes_texto: mergedIngredientes,
            condiciones_alimentarias: mergedCondiciones,
            sellos_ley_27642:
              Array.isArray(existing.sellos_ley_27642) && existing.sellos_ley_27642.length > 0
                ? existing.sellos_ley_27642
                : sellos,
            estado_nutricion: hasMergedNutrient ? 'ok' : 'faltante',
            estado_revision: 'pendiente_revision',
            fecha_actualizacion: today
          });
          await productRef.set(merged, { merge: true });
          savedToCatalog = true;
        }
      }

      if (savedToCatalog) {
        productCache.delete(codigoBarras);
        productSearchCache.clear();
      }

      // Always store audit trail in product_reports respecting firestore.rules caps (160/100/2000)
      const reportDoc = {
        ownerId: decoded.uid,
        codigo_barras: codigoBarras,
        nombre_producto: nombreProducto.slice(0, 160),
        marca: marca.slice(0, 100),
        ingredientes_texto: ingredientesTexto.slice(0, 2000),
        sellos_ley_27642: sellos,
        fuente,
        estado_revision: 'pendiente_revision',
        createdAt: new Date(nowFn()).toISOString()
      };
      if (sodio !== null) reportDoc.sodio_mg_100g = sodio;
      if (azucares !== null) reportDoc.azucares_g_100g = azucares;
      if (grasasSat !== null) reportDoc.grasas_saturadas_g_100g = grasasSat;

      await db.collection('product_reports').add(reportDoc);

      const finalSnap = await productRef.get();
      return res.status(201).json({
        ok: true,
        savedToCatalog,
        product: finalSnap.exists ? finalSnap.data() : productRecord,
        message: savedToCatalog
          ? '¡Gracias! Guardamos este alimento en la base comunitaria (pendiente de validación) para que la próxima persona ya pueda escanearlo.'
          : '¡Gracias! Registramos tu corrección como pendiente de revisión porque este producto ya estaba verificado.'
      });
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        res.setHeader('Retry-After', '5');
        return res.status(503).json({
          error:
            'La base de datos está temporalmente ocupada por límite de consultas. Reintentá en unos segundos.'
        });
      }
      console.error('Error saving community product:', err);
      return res
        .status(500)
        .json({ error: 'No pudimos guardar el producto en la base en este momento.' });
    }
  });

  // Serve built React app (never cache index.html so mobile browsers always get the latest version)
  if (serveStatic) {
    const distDir = path.join(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(
        '/assets',
        express.static(path.join(distDir, 'assets'), {
          maxAge: '30d',
          immutable: true
        })
      );
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            if (
              filePath.endsWith('index.html') ||
              filePath.endsWith('sw.js') ||
              filePath.endsWith('manifest.webmanifest')
            ) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          }
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const { db, adminAuth, rulesConfig, baseProducts } = loadDefaultAssets();
  const app = createApp({ db, adminAuth, rulesConfig, baseProducts, serveStatic: true });
  const PORT = Number(process.env.PORT || 8080);
  const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  app.listen(PORT, HOST, () => {
    console.log(`Semáforo de Alimentos AR listo en http://localhost:${PORT}`);
  });
}
