import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp as initializeAdminApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
const rulesConfigPath = path.join(__dirname, 'config', 'reglas_nutricionales.json');
const baseProductsPath = path.join(__dirname, 'data', 'productos_ar_base.json');

const rulesConfig = JSON.parse(fs.readFileSync(rulesConfigPath, 'utf8'));
const baseProducts = JSON.parse(fs.readFileSync(baseProductsPath, 'utf8'));

// Initialize Firebase Admin SDK for server-owned product catalog caching in Firestore Enterprise
let db = null;
try {
  const adminApp = getApps().length
    ? getApps()[0]
    : initializeAdminApp({ projectId: firebaseConfig.projectId });
  db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
} catch (err) {
  console.warn('Firestore Admin initialization deferred:', err?.message || err);
}

const OFF_USER_AGENT = 'SemaforoAlimentosAR/1.0 (+https://github.com/damianleandro/semaforo-alimentos-ar)';

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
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

function normalizeOpenFoodFactsProduct(offProduct, barcode) {
  const n = offProduct.nutriments || {};
  // Open Food Facts stores sodium_100g in grams; convert to mg/100g carefully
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
    fuente: 'openfoodfacts',
    estado_revision: 'verificado',
    fecha_actualizacion: new Date().toISOString().slice(0, 10)
  };
}

let catalogSeeded = false;
async function ensureBaseCatalogSeeded() {
  if (catalogSeeded || !db) return;
  try {
    const col = db.collection('products');
    const existing = await col.limit(1).get();
    if (existing.empty) {
      const batch = db.batch();
      for (const prod of baseProducts) {
        batch.set(col.doc(prod.codigo_barras), prod, { merge: true });
      }
      await batch.commit();
      console.log(`Seeded ${baseProducts.length} reference Argentine products into Firestore.`);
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

// List reference / cached products or search by text (Firestore + Open Food Facts AR)
app.get('/api/products', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  try {
    await ensureBaseCatalogSeeded();
    let localItems = [];
    if (db) {
      const snap = await db.collection('products').limit(60).get();
      localItems = snap.docs.map((d) => d.data());
    }
    if (localItems.length === 0) {
      localItems = baseProducts;
    }

    if (!q) {
      // Prioritize curated reference examples first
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

    // Also query Open Food Facts Argentina for live supermarket products
    let offResults = [];
    try {
      const url = `https://ar.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=8&fields=code,product_name,product_name_es,brands,categories,image_front_small_url,serving_quantity,nutriments,ingredients_text,ingredients_text_es,labels,labels_tags,misc_tags,nutrient_levels_tags`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const offResp = await fetch(url, {
        headers: { 'User-Agent': OFF_USER_AGENT, Accept: 'application/json' },
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (offResp.ok) {
        const data = await offResp.json();
        const rawProducts = Array.isArray(data.products) ? data.products : [];
        offResults = rawProducts
          .filter((p) => p.code && (p.product_name_es || p.product_name))
          .map((p) => normalizeOpenFoodFactsProduct(p, p.code));
      }
    } catch (offErr) {
      console.warn('Open Food Facts AR search fallback:', offErr?.message || offErr);
    }

    // Merge and deduplicate by barcode
    const seen = new Set();
    const combined = [];
    for (const item of [...matchedLocal, ...offResults]) {
      if (!item.codigo_barras || seen.has(item.codigo_barras)) continue;
      seen.add(item.codigo_barras);
      combined.push(item);
    }

    return res.json({ items: combined.slice(0, 16), source: 'combined' });
  } catch (err) {
    console.error('Error searching products:', err);
    return res.status(500).json({ error: 'No pudimos buscar productos en este momento.' });
  }
});

// Lookup single product by barcode (Firestore cache -> Open Food Facts AR -> cache in Firestore)
app.get('/api/products/:barcode', async (req, res) => {
  const barcode = String(req.params.barcode || '').replace(/[^0-9A-Za-z_-]/g, '');
  if (!barcode || barcode.length < 4 || barcode.length > 32) {
    return res.status(400).json({ error: 'Ingresá un código de barras válido (entre 4 y 32 dígitos).' });
  }

  try {
    await ensureBaseCatalogSeeded();

    // 1. Check Firestore cache
    if (db) {
      const docSnap = await db.collection('products').doc(barcode).get();
      if (docSnap.exists) {
        return res.json({ found: true, product: docSnap.data(), cached: true });
      }
    } else {
      const baseMatch = baseProducts.find((p) => p.codigo_barras === barcode);
      if (baseMatch) {
        return res.json({ found: true, product: baseMatch, cached: true });
      }
    }

    // 2. Query Open Food Facts Argentina
    const offUrl = `https://ar.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=code,product_name,product_name_es,brands,categories,image_front_small_url,serving_quantity,nutriments,ingredients_text,ingredients_text_es,labels,labels_tags,misc_tags,nutrient_levels_tags`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    const offResp = await fetch(offUrl, {
      headers: { 'User-Agent': OFF_USER_AGENT, Accept: 'application/json' },
      signal: controller.signal
    });
    clearTimeout(timeout);

    if (offResp.ok) {
      const data = await offResp.json();
      if (data.status === 1 && data.product) {
        const normalized = normalizeOpenFoodFactsProduct(data.product, barcode);
        if (db) {
          await db.collection('products').doc(barcode).set(normalized, { merge: true }).catch((cacheErr) => {
            console.warn('Firestore cache write skipped:', cacheErr?.message || cacheErr);
          });
        }
        return res.json({ found: true, product: normalized, cached: false });
      }
    }

    return res.status(404).json({
      found: false,
      codigo_barras: barcode,
      message: 'Este producto todavía no está en nuestra base. Podés sacar una foto de la etiqueta o marcar sus sellos negros.'
    });
  } catch (err) {
    console.error('Error fetching barcode:', err);
    return res.status(502).json({
      found: false,
      codigo_barras: barcode,
      error: 'No pudimos conectar con el catálogo de alimentos. Probá leer la etiqueta o marcar los sellos negros.'
    });
  }
});

// Serve built React app
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`Semáforo de Alimentos AR listo en http://localhost:${PORT}`);
});
