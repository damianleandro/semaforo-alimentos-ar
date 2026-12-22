import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp as initializeAdminApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
const rulesConfigPath = path.join(__dirname, 'config', 'reglas_nutricionales.json');
const baseProductsPath = path.join(__dirname, 'data', 'productos_ar_base.json');

const rulesConfig = JSON.parse(fs.readFileSync(rulesConfigPath, 'utf8'));
const baseProducts = JSON.parse(fs.readFileSync(baseProductsPath, 'utf8'));

// Initialize Firebase Admin SDK for server-owned product catalog caching & verified contributions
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

const OFF_USER_AGENT = 'SemaforoAlimentosAR/1.1 (+https://github.com/damianleandro/semaforo-alimentos-ar)';

const VALID_SELLOS = new Set([
  'EXCESO_SODIO',
  'EXCESO_AZUCARES',
  'EXCESO_GRASAS_SATURADAS',
  'EXCESO_GRASAS_TOTALES',
  'EXCESO_CALORIAS',
  'CONTIENE_EDULCORANTES',
  'CONTIENE_CAFEINA'
]);

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function clampOptionalNumber(value, min, max) {
  const num = toNumberOrNull(value);
  if (num === null) return null;
  if (num < min || num > max) return null;
  return Math.round(num * 100) / 100;
}

function extractSellosLey27642(offProduct) {
  const sellos = new Set();
  const textBag = [
    ...(offProduct.labels_tags || []),
    ...(offProduct.misc_tags || []),
    ...(offProduct.nutrient_levels_tags || []),
    offProduct.labels || ''
  ]
    .join(' ')
    .toLowerCase();

  if (textBag.includes('exceso-en-sodio') || textBag.includes('exceso en sodio') || textBag.includes('excess-sodium')) {
    sellos.add('EXCESO_SODIO');
  }
  if (textBag.includes('exceso-en-azucares') || textBag.includes('exceso en azúcares') || textBag.includes('exceso en azucares') || textBag.includes('excess-sugars')) {
    sellos.add('EXCESO_AZUCARES');
  }
  if (textBag.includes('exceso-en-grasas-saturadas') || textBag.includes('exceso en grasas saturadas') || textBag.includes('excess-saturated-fat')) {
    sellos.add('EXCESO_GRASAS_SATURADAS');
  }
  if (textBag.includes('exceso-en-grasas-totales') || textBag.includes('exceso en grasas totales')) {
    sellos.add('EXCESO_GRASAS_TOTALES');
  }
  if (textBag.includes('exceso-en-calorias') || textBag.includes('exceso en calorías') || textBag.includes('exceso en calorias')) {
    sellos.add('EXCESO_CALORIAS');
  }
  if (textBag.includes('contiene-edulcorantes') || textBag.includes('contiene edulcorantes')) {
    sellos.add('CONTIENE_EDULCORANTES');
  }
  if (textBag.includes('contiene-cafeina') || textBag.includes('contiene cafeína') || textBag.includes('contiene cafeina')) {
    sellos.add('CONTIENE_CAFEINA');
  }

  return Array.from(sellos);
}

function normalizeOpenFoodFactsProduct(offProduct, barcode, sourceTag = 'openfoodfacts') {
  const n = offProduct.nutriments || {};
  let sodiumMg = null;
  if (n.sodium_100g !== undefined && n.sodium_100g !== null && n.sodium_100g !== '') {
    const raw = Number(n.sodium_100g);
    if (Number.isFinite(raw)) {
      sodiumMg = Math.round(raw * 1000 * 10) / 10;
    }
  } else if (n.salt_100g !== undefined && n.salt_100g !== null && n.salt_100g !== '') {
    const saltG = Number(n.salt_100g);
    if (Number.isFinite(saltG)) {
      sodiumMg = Math.round(saltG * 400 * 10) / 10;
    }
  }

  const servingQty = toNumberOrNull(offProduct.serving_quantity);
  const ingredientsText =
    offProduct.ingredients_text_es ||
    offProduct.ingredients_text ||
    '';

  const labels = (offProduct.labels || '').toLowerCase();
  const sinTaccTag =
    labels.includes('sin tacc') ||
    labels.includes('sin gluten') ||
    (offProduct.labels_tags || []).some((t) => t.includes('gluten-free') || t.includes('sin-tacc'));

  const finalIngredients = sinTaccTag && !ingredientsText.toLowerCase().includes('sin tacc')
    ? `${ingredientsText}${ingredientsText ? ' ' : ''}(Etiqueta declara Sin TACC / Libre de gluten)`
    : ingredientsText;

  return {
    codigo_barras: String(barcode || offProduct.code || '').replace(/[^0-9A-Za-z_-]/g, ''),
    nombre_producto:
      (offProduct.product_name_es || offProduct.product_name || 'Producto sin nombre').trim().slice(0, 200),
    marca: (offProduct.brands || 'Marca no informada').trim().slice(0, 120),
    categoria: (offProduct.categories?.split(',')[0] || 'Alimento envasado').trim().slice(0, 120),
    imagen_url: offProduct.image_front_small_url || offProduct.image_url || '',
    porcion_gramos: servingQty,
    sodio_mg_100g: sodiumMg,
    azucares_g_100g: toNumberOrNull(n.sugars_100g),
    carbohidratos_g_100g: toNumberOrNull(n.carbohydrates_100g),
    fibra_g_100g: toNumberOrNull(n.fiber_100g),
    grasas_saturadas_g_100g: toNumberOrNull(n['saturated-fat_100g']),
    calorias_kcal_100g: toNumberOrNull(n['energy-kcal_100g']),
    ingredientes_texto: finalIngredients.slice(0, 3000),
    sellos_ley_27642: extractSellosLey27642(offProduct),
    fuente: sourceTag,
    estado_revision: 'verificado',
    fecha_actualizacion: new Date().toISOString().slice(0, 10)
  };
}

async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { headers, signal: controller.signal });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function getBarcodeVariants(barcode) {
  const variants = new Set([barcode]);
  // UPC-A (12 digits) <-> EAN-13 (leading zero) normalization
  if (/^\d{12}$/.test(barcode)) {
    variants.add(`0${barcode}`);
  } else if (/^0\d{12}$/.test(barcode)) {
    variants.add(barcode.slice(1));
  }
  return Array.from(variants);
}

const OFF_FIELDS =
  'code,product_name,product_name_es,brands,categories,image_front_small_url,serving_quantity,nutriments,ingredients_text,ingredients_text_es,labels,labels_tags,misc_tags,nutrient_levels_tags';

async function lookupExternalBarcodeSources(barcode) {
  const variants = getBarcodeVariants(barcode);
  const headers = { 'User-Agent': OFF_USER_AGENT, Accept: 'application/json' };

  // 1. Open Food Facts Argentina (primary for 779... and local SKUs)
  for (const code of variants) {
    const arData = await fetchJsonWithTimeout(
      `https://ar.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`,
      headers,
      4500
    );
    if (arData?.status === 1 && arData.product) {
      return normalizeOpenFoodFactsProduct(arData.product, barcode, 'openfoodfacts');
    }
  }

  // 2. Open Food Facts World (catches international / LATAM imports not indexed on ar subdomain)
  for (const code of variants) {
    const worldData = await fetchJsonWithTimeout(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`,
      headers,
      4500
    );
    if (worldData?.status === 1 && worldData.product) {
      return normalizeOpenFoodFactsProduct(worldData.product, barcode, 'openfoodfacts_world');
    }
  }

  // 3. Open Products Facts & UPCitemdb (recovers product name/brand when nutrition data is missing,
  // allowing the app to prompt the user to photograph the nutrition table to complete the record)
  const [opfData, upcData] = await Promise.all([
    fetchJsonWithTimeout(
      `https://world.openproductsfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=code,product_name,product_name_es,brands,categories,image_front_small_url`,
      headers,
      3500
    ),
    fetchJsonWithTimeout(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`,
      { Accept: 'application/json', 'User-Agent': OFF_USER_AGENT },
      3500
    )
  ]);

  if (opfData?.status === 1 && opfData.product && (opfData.product.product_name_es || opfData.product.product_name)) {
    return {
      codigo_barras: barcode,
      nombre_producto: (opfData.product.product_name_es || opfData.product.product_name).trim().slice(0, 200),
      marca: (opfData.product.brands || 'Marca no informada').trim().slice(0, 120),
      categoria: (opfData.product.categories?.split(',')[0] || 'Alimento envasado').trim().slice(0, 120),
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
      estado_revision: 'pendiente_revision',
      fecha_actualizacion: new Date().toISOString().slice(0, 10)
    };
  }

  const upcItem = Array.isArray(upcData?.items) ? upcData.items[0] : null;
  if (upcItem?.title) {
    return {
      codigo_barras: barcode,
      nombre_producto: String(upcItem.title).trim().slice(0, 200),
      marca: String(upcItem.brand || 'Marca no informada').trim().slice(0, 120),
      categoria: String(upcItem.category || 'Alimento envasado').split('>').pop()?.trim().slice(0, 120) || 'Alimento envasado',
      imagen_url: Array.isArray(upcItem.images) && upcItem.images[0] ? String(upcItem.images[0]) : '',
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
      estado_revision: 'pendiente_revision',
      fecha_actualizacion: new Date().toISOString().slice(0, 10)
    };
  }

  return null;
}

let catalogSeeded = false;
async function ensureBaseCatalogSeeded() {
  if (catalogSeeded || !db) return;
  try {
    const col = db.collection('products');
    const batch = db.batch();
    let count = 0;
    for (const prod of baseProducts) {
      const ref = col.doc(prod.codigo_barras);
      const snap = await ref.get();
      if (!snap.exists) {
        batch.set(ref, prod);
        count += 1;
      }
    }
    if (count > 0) {
      await batch.commit();
      console.log(`Seeded ${count} reference Argentine products into Firestore.`);
    }
    catalogSeeded = true;
  } catch (err) {
    console.warn('Could not seed Firestore base catalog:', err?.message || err);
  }
}

const app = express();
app.use(express.json({ limit: '512kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'semaforo-alimentos-ar' });
});

app.get('/api/rules', (_req, res) => {
  res.json(rulesConfig);
});

// List reference / cached products or search by text (Firestore + Open Food Facts AR + World)
app.get('/api/products', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  try {
    await ensureBaseCatalogSeeded();
    let localItems = [];
    if (db) {
      const snap = await db.collection('products').limit(80).get();
      localItems = snap.docs.map((d) => d.data());
    }
    if (localItems.length === 0) {
      localItems = baseProducts;
    }

    if (!q) {
      const curatedBarcodes = new Set(baseProducts.map((p) => p.codigo_barras));
      const sorted = [
        ...localItems.filter((p) => curatedBarcodes.has(p.codigo_barras)),
        ...localItems.filter((p) => !curatedBarcodes.has(p.codigo_barras))
      ];
      return res.json({ items: sorted.slice(0, 24), source: db ? 'firestore' : 'base' });
    }

    const matchedLocal = localItems.filter((item) => {
      const hay = `${item.nombre_producto || ''} ${item.marca || ''} ${item.categoria || ''} ${item.codigo_barras || ''}`.toLowerCase();
      return hay.includes(q);
    });

    const headers = { 'User-Agent': OFF_USER_AGENT, Accept: 'application/json' };
    const [arSearch, worldSearch] = await Promise.all([
      fetchJsonWithTimeout(
        `https://ar.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=8&fields=${OFF_FIELDS}`,
        headers,
        4500
      ),
      fetchJsonWithTimeout(
        `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=6&fields=${OFF_FIELDS}`,
        headers,
        4500
      )
    ]);

    const offResults = [];
    for (const [data, tag] of [
      [arSearch, 'openfoodfacts'],
      [worldSearch, 'openfoodfacts_world']
    ]) {
      const rawProducts = Array.isArray(data?.products) ? data.products : [];
      for (const p of rawProducts) {
        if (p.code && (p.product_name_es || p.product_name)) {
          offResults.push(normalizeOpenFoodFactsProduct(p, p.code, tag));
        }
      }
    }

    const seen = new Set();
    const combined = [];
    for (const item of [...matchedLocal, ...offResults]) {
      if (!item.codigo_barras || seen.has(item.codigo_barras)) continue;
      seen.add(item.codigo_barras);
      combined.push(item);
    }

    return res.json({ items: combined.slice(0, 18), source: 'combined' });
  } catch (err) {
    console.error('Error searching products:', err);
    return res.status(500).json({ error: 'No pudimos buscar productos en este momento.' });
  }
});

// Lookup single product by barcode (Firestore -> Open Food Facts AR -> World -> Open Products Facts -> UPCitemdb)
app.get('/api/products/:barcode', async (req, res) => {
  const barcode = String(req.params.barcode || '').replace(/[^0-9A-Za-z_-]/g, '');
  if (!barcode || barcode.length < 4 || barcode.length > 32) {
    return res.status(400).json({ error: 'Ingresá un código de barras válido (entre 4 y 32 dígitos).' });
  }

  try {
    await ensureBaseCatalogSeeded();
    const variants = getBarcodeVariants(barcode);

    // 1. Check Firestore community & cached catalog first
    if (db) {
      for (const code of variants) {
        const docSnap = await db.collection('products').doc(code).get();
        if (docSnap.exists) {
          return res.json({ found: true, product: docSnap.data(), cached: true });
        }
      }
    } else {
      const baseMatch = baseProducts.find((p) => variants.includes(p.codigo_barras));
      if (baseMatch) {
        return res.json({ found: true, product: baseMatch, cached: true });
      }
    }

    // 2. Multi-source external lookup
    const externalProduct = await lookupExternalBarcodeSources(barcode);
    if (externalProduct) {
      if (db && externalProduct.fuente !== 'catalogo_externo') {
        await db.collection('products').doc(barcode).set(externalProduct, { merge: true }).catch((cacheErr) => {
          console.warn('Firestore cache write skipped:', cacheErr?.message || cacheErr);
        });
      }
      return res.json({ found: true, product: externalProduct, cached: false });
    }

    return res.status(404).json({
      found: false,
      codigo_barras: barcode,
      message: 'Este código todavía no existe en nuestras bases. Podés sacar una foto de la tabla nutricional para evaluarlo ahora y sumarlo a la base comunitaria.'
    });
  } catch (err) {
    console.error('Error fetching barcode:', err);
    return res.status(502).json({
      found: false,
      codigo_barras: barcode,
      error: 'No pudimos conectar con los catálogos externos. Probá leer la etiqueta o marcar los sellos negros.'
    });
  }
});

// Authenticated community contribution: adds missing products (barcode + nutrition table OCR/manual)
// into Firestore `products` (marked `pendiente_revision`) and logs into `product_reports`.
app.post('/api/products/contribute', async (req, res) => {
  if (!db || !adminAuth) {
    return res.status(503).json({ error: 'Servicio de base de datos no disponible en este momento.' });
  }

  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    return res.status(401).json({ error: 'Necesitás iniciar sesión con Google para sumar productos a la base.' });
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch {
    return res.status(401).json({ error: 'Tu sesión expiró. Iniciá sesión con Google nuevamente.' });
  }

  const body = req.body || {};
  const codigoBarras = String(body.codigo_barras || '').replace(/\D/g, '');
  const nombreProducto = String(body.nombre_producto || '').trim().slice(0, 160);
  const marca = String(body.marca || '').trim().slice(0, 100) || 'Aporte comunitario';
  const ingredientesTexto = String(body.ingredientes_texto || '').trim().slice(0, 2000);
  const fuente = body.fuente === 'foto_ocr' ? 'foto_ocr' : 'manual';

  if (!codigoBarras || codigoBarras.length < 8 || codigoBarras.length > 14) {
    return res.status(400).json({ error: 'Para guardar en el catálogo comunitario necesitás un código de barras válido (8 a 14 dígitos).' });
  }
  if (nombreProducto.length < 2) {
    return res.status(400).json({ error: 'Escribí el nombre del alimento para guardarlo.' });
  }

  const sellosRaw = Array.isArray(body.sellos_ley_27642) ? body.sellos_ley_27642 : [];
  const sellos = Array.from(new Set(sellosRaw.filter((s) => VALID_SELLOS.has(String(s)))));

  const sodio = clampOptionalNumber(body.sodio_mg_100g, 0, 50000);
  const azucares = clampOptionalNumber(body.azucares_g_100g, 0, 100);
  const carbohidratos = clampOptionalNumber(body.carbohidratos_g_100g, 0, 100);
  const fibra = clampOptionalNumber(body.fibra_g_100g, 0, 100);
  const grasasSat = clampOptionalNumber(body.grasas_saturadas_g_100g, 0, 100);
  const calorias = clampOptionalNumber(body.calorias_kcal_100g, 0, 950);
  const porcion = clampOptionalNumber(body.porcion_gramos, 1, 2000);

  if (
    sodio === null &&
    azucares === null &&
    grasasSat === null &&
    sellos.length === 0 &&
    ingredientesTexto.length < 5
  ) {
    return res.status(400).json({
      error: 'Cargá al menos la foto de la tabla nutricional, un valor (sodio/azúcares/grasas) o los sellos negros.'
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  const productRecord = {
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
    estado_revision: 'pendiente_revision',
    fecha_actualizacion: today
  };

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

      // Only enrich non-verified or incomplete records; never overwrite complete verified products
      if (existing.estado_revision !== 'verificado' || missingCore) {
        const merged = {
          ...existing,
          nombre_producto: existing.nombre_producto || nombreProducto,
          marca: existing.marca && existing.marca !== 'Marca no informada' ? existing.marca : marca,
          porcion_gramos: existing.porcion_gramos ?? porcion,
          sodio_mg_100g: existing.sodio_mg_100g ?? sodio,
          azucares_g_100g: existing.azucares_g_100g ?? azucares,
          carbohidratos_g_100g: existing.carbohidratos_g_100g ?? carbohidratos,
          fibra_g_100g: existing.fibra_g_100g ?? fibra,
          grasas_saturadas_g_100g: existing.grasas_saturadas_g_100g ?? grasasSat,
          calorias_kcal_100g: existing.calorias_kcal_100g ?? calorias,
          ingredientes_texto: existing.ingredientes_texto || ingredientesTexto,
          sellos_ley_27642:
            Array.isArray(existing.sellos_ley_27642) && existing.sellos_ley_27642.length > 0
              ? existing.sellos_ley_27642
              : sellos,
          estado_revision: existing.estado_revision === 'verificado' ? 'verificado' : 'pendiente_revision',
          fecha_actualizacion: today
        };
        await productRef.set(merged, { merge: true });
        savedToCatalog = true;
      }
    }

    // Always store audit trail in product_reports scoped to the contributing user
    const reportDoc = {
      ownerId: decoded.uid,
      codigo_barras: codigoBarras,
      nombre_producto: nombreProducto,
      marca,
      ingredientes_texto: ingredientesTexto,
      sellos_ley_27642: sellos,
      fuente,
      estado_revision: 'pendiente_revision',
      createdAt: new Date().toISOString()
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
    console.error('Error saving community product:', err);
    return res.status(500).json({ error: 'No pudimos guardar el producto en la base en este momento.' });
  }
});

// Serve built React app (never cache index.html so mobile browsers always get the latest version)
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
        if (filePath.endsWith('index.html')) {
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

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`Semáforo de Alimentos AR listo en http://localhost:${PORT}`);
});
