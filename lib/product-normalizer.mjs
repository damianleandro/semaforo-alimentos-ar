/**
 * Shared product normalization, GS1 validation, accent-insensitive tokenization,
 * Ley 27.642 seal extraction, and nutrient outlier guards for Semáforo de Alimentos AR.
 *
 * Zero external dependencies — safe for both Cloud Run runtime (`server.js`)
 * and Node.js unit tests (`node --test`).
 */

export const OFF_USER_AGENT =
  'SemaforoAlimentosAR/1.2 (+https://github.com/damianleandro/semaforo-alimentos-ar)';

export const OFF_FIELDS = [
  'code',
  'product_name',
  'product_name_es',
  'brands',
  'categories',
  'categories_tags',
  'quantity',
  'serving_size',
  'serving_quantity',
  'nutrition_data_per',
  'nutriments',
  'ingredients_text',
  'ingredients_text_es',
  'allergens_tags',
  'countries_tags',
  'states_tags',
  'labels',
  'labels_tags',
  'misc_tags',
  'nutrient_levels_tags',
  'image_front_small_url',
  'image_front_url',
  'image_url'
].join(',');

export const VALID_SELLOS = new Set([
  'EXCESO_SODIO',
  'EXCESO_AZUCARES',
  'EXCESO_GRASAS_SATURADAS',
  'EXCESO_GRASAS_TOTALES',
  'EXCESO_CALORIAS',
  'CONTIENE_EDULCORANTES',
  'CONTIENE_CAFEINA'
]);

export const VALID_FUENTES = new Set([
  'openfoodfacts',
  'openfoodfacts_world',
  'openfoodfacts_bulk',
  'jumbo_vtex',
  'carrefour_vtex',
  'sepa_precios_claros',
  'catalogo_externo',
  'catalogo_ar',
  'foto_ocr',
  'manual'
]);

const SPANISH_STOPWORDS = new Set([
  'de',
  'la',
  'el',
  'los',
  'las',
  'del',
  'al',
  'en',
  'con',
  'sin',
  'para',
  'por',
  'un',
  'una',
  'unos',
  'unas',
  'su',
  'se',
  'es',
  'lo',
  'le',
  'mas',
  'muy',
  'sobre',
  'entre',
  'y'
]);

const LOW_SODIUM_CATEGORY_RE =
  /\b(queso|quesos|cheese|cheeses|lacteo|lacteos|dairy|yogur|yogures|yogurt|leche|milk|gaseosa|gaseosas|soda|bebida|bebidas|beverage|beverages|jugo|jugos|juice|agua|water|dulce|mermelada|galletita|galletitas|cookie|cookies|pan|panes|bread|cereal|cereales|aceite|aceites|oil|manteca|mantecas|margarina|margarinas|butter|crema|cremas|helado|helados|chocolate|chocolates|arroz|fideo|fideos|pasta|pastas|harina|harinas|miel|azucar|azucares)\b/;

const HIGH_SODIUM_EXEMPT_RE =
  /\b(caldo|caldos|sopa|sopas|soup|broth|sal|salt|salmuera|condimento|salsa de soja|soy sauce|aderezo|fiambre|embutido|jamon|salame|panceta|aceituna|aceitunas|anchoa|anchoas|queso rallado|parmesano|roquefort|azul)\b/;

const NEGATED_SALT_RE =
  /\b(?:(?:sin|libre\s+de|baj[oa]s?\s+en|reducid[oa]s?\s+en|cero|0%?)\s+(?:sal(?:\s+agregada|\s+anadida)?|sodio)|con\s+(?:sal|sodio)\s+reducid[oa]s?)\b/g;

export const GLUTEN_ALLERGEN_TAGS = new Set([
  'en:gluten',
  'en:wheat',
  'en:barley',
  'en:rye',
  'en:oats',
  'en:spelt',
  'en:triticale',
  'en:kamut',
  'en:farro',
  'en:bulgur'
]);

const GLUTEN_TERM_PATTERN =
  '(?:trigo|avena|cebada|centeno|espelta|triticale|bulgur|burgol|kamut|farro|seitan|wheat|barley|rye|spelt|oats|gluten|t\\.?\\s*a\\.?\\s*c\\.?\\s*c\\.?)';
const GLUTEN_NEGATION_LIST_RE = new RegExp(
  `\\b(?:sin|libre\\s+de)\\s+(?:derivados\\s+de\\s+|harina\\s+de\\s+|almidon\\s+de\\s+|extracto\\s+de\\s+)?${GLUTEN_TERM_PATTERN}(?:\\s*(?:,|\\by\\b|\\bni\\b|\\bo\\b|\\/)\\s*(?:derivados\\s+de\\s+|harina\\s+de\\s+|almidon\\s+de\\s+)?${GLUTEN_TERM_PATTERN})*\\b`,
  'g'
);
const GLUTEN_INGREDIENT_RE =
  /(?<![a-z0-9])(?:harina\s+de\s+trigo|almidon\s+de\s+trigo|trigo|avena|cebada|centeno|espelta|triticale|bulgur|burgol|kamut|farro|seitan|wheat|barley|rye|spelt|oats|extracto\s+de\s+malta|malta|semola|harina\s+enriquecida\s+ley\s+25\.?630)(?![a-z0-9])/;

const NEGATED_SIN_TACC_RE =
  /\b(?:no(?:\s+(?:es|tiene|contiene|cuenta\s+con))?|sin)\s+(?:un\s+producto\s+|apto\s+(?:para\s+)?|certificacion\s+|certificado\s+|logo\s+|sello\s+)*(?:apto\s+(?:para\s+)?celiac[oa]s?|libre\s+de\s+gluten|sin\s+gluten|sin\s+t\.?\s*a\.?\s*c\.?\s*c\.?|gluten[\s-]+free)\b/g;

const ALLERGEN_SYNONYMS = new Map([
  ['es:gluten', 'en:gluten'],
  ['fr:gluten', 'en:gluten'],
  ['es:tacc', 'en:gluten'],
  ['es:gluten-de-trigo', 'en:gluten'],
  ['es:trigo', 'en:wheat'],
  ['fr:trigo', 'en:wheat'],
  ['en:trigo', 'en:wheat'],
  ['fr:ble', 'en:wheat'],
  ['fr:harina-de-trigo', 'en:wheat'],
  ['fr:contiene-derivados-de-trigo', 'en:wheat'],
  ['es:avena', 'en:oats'],
  ['fr:avoine', 'en:oats'],
  ['es:cebada', 'en:barley'],
  ['es:centeno', 'en:rye'],
  ['es:espelta', 'en:spelt'],
  ['es:kamut', 'en:kamut'],
  ['es:leche', 'en:milk'],
  ['fr:leche', 'en:milk'],
  ['fr:lait', 'en:milk'],
  ['es:huevo', 'en:eggs'],
  ['es:huevos', 'en:eggs'],
  ['fr:huevo', 'en:eggs'],
  ['fr:oeuf', 'en:eggs'],
  ['fr:oeufs', 'en:eggs'],
  ['es:mani', 'en:peanuts'],
  ['es:cacahuete', 'en:peanuts'],
  ['es:soja', 'en:soybeans'],
  ['fr:soja', 'en:soybeans'],
  ['es:sulfitos', 'en:sulphur-dioxide-and-sulphites'],
  ['fr:sulfitos', 'en:sulphur-dioxide-and-sulphites'],
  ['en:sulphites', 'en:sulphur-dioxide-and-sulphites'],
  ['en:sulfites', 'en:sulphur-dioxide-and-sulphites'],
  ['en:sulphur-dioxide-and-sulphites', 'en:sulphur-dioxide-and-sulphites'],
  ['es:sesamo', 'en:sesame-seeds'],
  ['en:sesame', 'en:sesame-seeds'],
  ['es:pescado', 'en:fish'],
  ['es:crustaceos', 'en:crustaceans'],
  ['es:mariscos', 'en:crustaceans'],
  ['es:frutos-secos', 'en:nuts'],
  ['es:nueces', 'en:nuts'],
  ['es:almendras', 'en:almonds'],
  ['es:avellanas', 'en:hazelnuts'],
  ['es:castana-de-caju', 'en:cashews'],
  ['es:mostaza', 'en:mustard'],
  ['es:apio', 'en:celery']
]);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]+/g;

function cleanControlChars(value) {
  return String(value ?? '').replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
}

function cleanBrand(value) {
  let s = cleanControlChars(value);
  s = s.replace(/^[a-z]{2}:/i, '').trim();
  return s.slice(0, 120) || 'Marca no informada';
}

function sanitizeImageUrl(rawUrl) {
  const s = cleanControlChars(rawUrl).slice(0, 500);
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return s;
  } catch {
    return '';
  }
}

export function normalizeAllergenTag(raw) {
  const cleaned = cleanControlChars(raw);
  if (!cleaned) return '';
  let tag = stripAccents(cleaned)
    .replace(/^([a-z]{2}):\s*:+/i, '$1:')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!tag) return '';
  if (!/^[a-z]{2}:/.test(tag)) {
    tag = `en:${tag}`;
  }
  const mapped = ALLERGEN_SYNONYMS.get(tag);
  return (mapped || tag).slice(0, 80);
}

function normalizeAllergenArray(arr, maxItems = 30) {
  if (!Array.isArray(arr)) return [];
  const out = new Set();
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const norm = normalizeAllergenTag(item);
    if (norm) out.add(norm);
    if (out.size >= maxItems) break;
  }
  return Array.from(out).sort();
}

/**
 * Validates GS1 modulo-10 check digit for EAN-8, UPC-12, EAN-13, or GTIN-14.
 * Rejects all-zero placeholders like `00000000`.
 * @param {string} code
 * @returns {boolean}
 */
export function validateGtinCheckDigit(code) {
  if (typeof code !== 'string' && typeof code !== 'number') return false;
  const digits = String(code).trim();
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return false;
  if (/^0+$/.test(digits)) return false;

  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 2; i >= 0; i -= 1) {
    sum += Number(digits[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(digits[digits.length - 1]);
}

/**
 * Strips all non-digit characters from a barcode input and validates GTIN length (8/12/13/14)
 * and non-zero content. Returns `''` when invalid.
 * For legacy non-numeric IDs on read routes, use `sanitizeLegacyBarcode`.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeBarcode(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits || /^0+$/.test(digits)) return '';
  if (digits.length !== 8 && digits.length !== 12 && digits.length !== 13 && digits.length !== 14) {
    return '';
  }
  return digits;
}

/**
 * Keeps only URL/Firestore-safe barcode chars `[0-9A-Za-z_-]` for legacy lookups.
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeLegacyBarcode(raw) {
  return String(raw ?? '').replace(/[^0-9A-Za-z_-]/g, '');
}

/**
 * Lowercases text and removes Unicode diacritics/accents.
 * @param {unknown} text
 * @returns {string}
 */
export function stripAccents(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Splits text into unique, accent-stripped, lowercase tokens (length >= 2, max 32 chars each),
 * skipping trivial Spanish stopwords. Bounded to `maxTokens` (default 32).
 * @param {unknown} text
 * @param {number} [maxTokens=32]
 * @returns {string[]}
 */
export function tokenizeSearchText(text, maxTokens = 32) {
  const limit = Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(Math.floor(maxTokens), 32) : 32;
  const cleaned = stripAccents(text);
  const parts = cleaned.split(/[^a-z0-9]+/);
  const tokens = [];
  const seen = new Set();

  for (const raw of parts) {
    if (!raw || raw.length < 2) continue;
    if (SPANISH_STOPWORDS.has(raw)) continue;
    const tok = raw.slice(0, 32);
    if (seen.has(tok)) continue;
    seen.add(tok);
    tokens.push(tok);
    if (tokens.length >= limit) break;
  }

  return tokens;
}

/**
 * Builds a bounded `search_tokens` array (<= 32 tokens) from key product fields.
 * Barcode is tokenized first so it is never dropped by truncation.
 * Includes `"sintacc"` token ONLY when `sin_tacc` is declared AND no conflicting
 * gluten allergen is present in `alergenos_tags`.
 * @param {object} product
 * @returns {string[]}
 */
export function buildSearchTokens(product) {
  if (!product || typeof product !== 'object') return [];
  const conds = Array.isArray(product.condiciones_alimentarias)
    ? product.condiciones_alimentarias.map((c) => stripAccents(c).trim())
    : [];
  const allergens = normalizeAllergenArray(product.alergenos_tags, 30);
  const hasGlutenAllergen = allergens.some((t) => GLUTEN_ALLERGEN_TAGS.has(t));
  const includeSinTacc = conds.includes('sin_tacc') && !hasGlutenAllergen;

  const combined = [
    product.codigo_barras || '',
    product.nombre_producto || '',
    product.marca || '',
    product.categoria || ''
  ].join(' ');
  const tokens = tokenizeSearchText(combined, includeSinTacc ? 31 : 32);
  if (includeSinTacc && !tokens.includes('sintacc')) {
    tokens.push('sintacc');
  }
  return tokens;
}

export function stripNegatedSinTaccClaims(normText) {
  return String(normText ?? '').replace(NEGATED_SIN_TACC_RE, ' ');
}

export function hasNonNegatedGlutenIngredient(text) {
  if (!text) return false;
  let norm = stripAccents(text);
  norm = norm.replace(/\btrigo\s+sarraceno\b/g, ' ');
  norm = norm.replace(/\bsemola\s+de\s+(?:maiz|arroz)\b/g, ' ');
  norm = norm.replace(GLUTEN_NEGATION_LIST_RE, ' ');
  return GLUTEN_INGREDIENT_RE.test(norm);
}

export function hasGlutenAllergen(allergenTags) {
  if (!Array.isArray(allergenTags)) return false;
  return allergenTags.some((t) => GLUTEN_ALLERGEN_TAGS.has(normalizeAllergenTag(t)));
}

/**
 * Returns true if the product name is missing, barcode-only, a test stub, or a generic placeholder.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isGenericProductName(name) {
  const norm = stripAccents(cleanControlChars(name)).replace(/\s+/g, ' ');
  if (!norm || norm.length < 2) return true;
  if (/^\d{8,14}$/.test(norm.replace(/\s+/g, '')) || /^\d+$/.test(norm)) return true;
  if (/^(?:test|prueba)(?:\s|$)/i.test(norm) || /\b(?:test\s+brisee|dummy\s+product)\b/i.test(norm)) {
    return true;
  }
  return (
    norm === 'producto sin nombre' ||
    norm === 'sin nombre' ||
    norm === 'desconocido' ||
    norm === 'unknown' ||
    norm === 'producto' ||
    norm === 'alimento sin nombre'
  );
}

function toFiniteNumberOrNull(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const normalized = typeof value === 'string' ? value.trim().replace(',', '.') : value;
  if (normalized === '') return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function roundTo(num, decimals) {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

/**
 * Validates and clamps a nutritional value, returning `null` for non-finite, negative,
 * absurd values, or obvious category outliers (e.g. cheese/dairy/beverage sodium > 5000 mg/100g).
 * Strips negated salt phrases (`sin sal`, `bajo en sal`, etc.) before exempting high sodium.
 * @param {string} field
 * @param {number | string | null | undefined} value
 * @param {string} [category='']
 * @returns {number | null}
 */
export function clampNutrient(field, value, category = '') {
  const num = toFiniteNumberOrNull(value);
  if (num === null || num < 0) return null;

  switch (field) {
    case 'sodio_mg_100g': {
      if (num > 50000) return null;
      const catNorm = stripAccents(category);
      const catNoNegSalt = catNorm.replace(NEGATED_SALT_RE, ' ');
      if (
        catNorm &&
        LOW_SODIUM_CATEGORY_RE.test(catNorm) &&
        !HIGH_SODIUM_EXEMPT_RE.test(catNoNegSalt) &&
        num > 5000
      ) {
        return null;
      }
      return roundTo(num, 1);
    }
    case 'azucares_g_100g':
    case 'carbohidratos_g_100g':
    case 'fibra_g_100g':
    case 'grasas_saturadas_g_100g':
      if (num > 100) return null;
      return roundTo(num, 2);
    case 'calorias_kcal_100g':
      if (num > 950) return null;
      return roundTo(num, 2);
    case 'porcion_gramos':
      if (num < 1 || num > 2000) return null;
      return roundTo(num, 2);
    default:
      return roundTo(num, 2);
  }
}

/**
 * Checks physical consistency (sugars<=carbs, Atwater floor, kcal=0 with macros)
 * and category plausibility floors (sugar, oil, caldo, butter, chocolate, cookies,
 * dry pasta/rice/flour, mayo, regular soft drinks).
 * Returns `null` if valid, or `'outlier_descartado'` / `'cuarentena_porcion'` reason status.
 */
function checkNutritionConsistency(nutrients, titleAndCat, ingredientes = '') {
  const {
    sodio_mg_100g: sodio,
    azucares_g_100g: az,
    carbohidratos_g_100g: cb,
    fibra_g_100g: fb,
    grasas_saturadas_g_100g: gs,
    calorias_kcal_100g: kc
  } = nutrients;

  // 1. Impossible physics: sugars > carbohydrates + 1.5
  if (az !== null && cb !== null && az > cb + 1.5) {
    return 'outlier_descartado';
  }

  // 2. Zero calories despite significant macros
  if (kc === 0 && ((cb !== null && cb >= 5) || (az !== null && az >= 5) || (gs !== null && gs >= 2))) {
    return 'outlier_descartado';
  }

  // 3. Atwater lower bound (tolerate caloric polyols only when explicitly mentioned in ingredients)
  const ingNorm = stripAccents(ingredientes);
  const hasPolyol = /\b(?:eritritol|erythritol|maltitol|sorbitol|xilitol|xylitol|isomalt|polialcohol|polidextrosa|manitol|lactitol|alulosa|allulose)\b/.test(
    ingNorm
  );
  if (kc !== null && !hasPolyol && (cb !== null || gs !== null)) {
    const c = cb ?? 0;
    const f = fb ?? 0;
    const g = gs ?? 0;
    const availCarb = f > 0 ? Math.max(0, c - f) : c;
    const minKcal = 4 * availCarb + (f > 0 ? 2 * Math.min(f, c) : 0) + 9 * g;
    if (minKcal >= 40 && kc < minKcal - 25 && kc < minKcal * 0.85) {
      return 'outlier_descartado';
    }
  }

  // 4. Category plausibility floors (catches per-serving-as-100g traps)
  const t = stripAccents(titleAndCat);
  const tNoNegSalt = t.replace(NEGATED_SALT_RE, ' ');

  // Plain sugar
  if (
    /\bazucar\b/.test(t) &&
    !/\b(light|diet|edulcorante|stevia|estevia|sucralosa|splenda|hileret|chuker|mascabo\s+light|sin\s+azucar|bajo\s+en\s+azucar|galletita|galletitas|mermelada|dulce|gaseosa|jugo|yogur|leche|cereal|pan|chocolate|cacao|alfajor|caramelo|chicle|bebida|tea|te\b|cafe|salsa|ketchup|mayonesa|polvo|torta|budin|bizcochuelo|postre|helado|flan|gelatina|agua|mineral|conserva|barrita|barra|granola|avena|fruta|merengue|pasta|fideo|arroz|harina|aceite|vinagre|mayo|azucarado|azucarada|con\s+azucar|mas\s+azucar)\b/.test(
      t
    )
  ) {
    if ((az !== null && az < 80) || (kc !== null && kc < 320)) {
      return 'cuarentena_porcion';
    }
  }

  // Plain cooking oil
  if (
    /\baceite\b/.test(t) &&
    !/\b(conserva|atun|sardina|caballa|jurel|pescado|mayonesa|aderezo|salsa|vinagreta|spray|aerosol|rocio|papas|snack|galletita|galletitas|bizcocho|tostada|pan|pasta|fideo|arroz|pollo|carne|jabon|shampoo|crema|masaje|bebe|piel|cabello|corporal|esencial|cosmetico|aceituna|aceitunas|tomate|tomates|aji|pesto|al\s+aceite|en\s+aceite|con\s+aceite|hummus|tahin|chocolate|cacao|margarina|manteca|queso|alfajor|torta|budin|pepa|pepas|chip|chips|mani|almendra|nuez)\b/.test(
      t
    )
  ) {
    if (kc !== null && kc < 700) {
      return 'cuarentena_porcion';
    }
  }

  // Bouillon / caldos / sopas deshidratadas
  if (
    /\b(?:caldo|caldos)\b/.test(t) &&
    !/\b(galletita|galletitas|pasta|fideo|arroz|polenta|pan|harina|aceite|salsa|pure|conserva|listo|liquido|en\s+tetrapack|en\s+brick)\b/.test(
      t
    ) &&
    !/\b(?:0%\s*sal|menos\s+sodio|sin\s+sal|bajo\s+sodio|bajo\s+en\s+sodio|reducido\s+en\s+sodio|libre\s+de\s+sal|libre\s+de\s+sodio|reducid[oa]s?\s+en\s+sal|con\s+(?:sal|sodio)\s+reducid[oa]s?)\b/.test(
      t
    )
  ) {
    if (sodio !== null && sodio < 3000) {
      return 'cuarentena_porcion';
    }
  }

  // Regular butter / margarine
  if (
    /\b(?:manteca|margarina)\b/.test(t) &&
    !/\b(light|reducid[oa]|0%|diet|cacao|mani|almendra|galletita|galletitas|pan|tostada|masa|tapa|sabor|con\s+manteca|dulce|alfajor|chocolate|torta|budin|bizcocho|medialuna|facturas|criollo|pasta|fideo|arroz|sopa|caldo|pure|aceite|queso)\b/.test(
      t
    )
  ) {
    if (kc !== null && kc < 300) {
      return 'cuarentena_porcion';
    }
  }

  // Solid chocolate (exclude cocoa powder, drinks, dairy, cookies, cakes, spreads — do NOT exempt bare leche/yogurt/arroz or 'de chocolate')
  if (
    /\b(?:chocolate|chocolatada|chocolatin)\b/.test(t) &&
    !/\b(diet|light|sin\s+azucar|cacao\s+en\s+polvo|polvo|chocolatada|leche\s+chocolatada|leche\s+saborizada|leche\s+con\s+chocolate|leche\s+de\s+chocolate|yogur\s+(?:con|de|sabor)\s+chocolate|yogurt\s+(?:con|de|sabor)\s+chocolate|postre|flan|mousse|bebida|batido|licuado|galletita|galletitas|oblea|alfajor|torta|budin|bizcochuelo|muffin|donut|helado|crema|sirope|salsa|cobertura\s+liquida|cereal|granola|avena|tostadas?\s+de\s+arroz|galletas?\s+de\s+arroz|tostada|barrita\s+de\s+cereal|chispas?\s+para|sabor\s+chocolate|con\s+chocolate|al\s+chocolate)\b/.test(
      t
    )
  ) {
    if (kc !== null && kc < 350) {
      return 'cuarentena_porcion';
    }
  }

  // Cookies / alfajores / crackers (do NOT exempt bare arroz — only rice cakes/toasts)
  if (
    /\b(?:galletita|galletitas|alfajor|alfajores|cracker|crackers|bizcochito|bizcochitos|pepa|pepas|oblea|obleas)\b/.test(
      t
    ) &&
    !/\b(light|tostadas?\s+de\s+arroz|galletas?\s+de\s+arroz|tostada|molde|polvo|premezcla|helado)\b/.test(
      t
    )
  ) {
    if (kc !== null && kc <= 250) {
      return 'cuarentena_porcion';
    }
  }

  // Savory dry snacks
  if (
    /\b(?:snack|snacks|rueditas|palitos\s+salados|papas\s+fritas|chizitos|nachos|copetin|mani\s+salado|mani\s+tostado|bastoncitos)\b/.test(
      t
    ) &&
    !/\b(barra|barrita|fruta|yogur|leche|arroz\s+inflado|tostada|galleta\s+de\s+arroz)\b/.test(t)
  ) {
    if (kc !== null && kc < 220) {
      return 'cuarentena_porcion';
    }
  }

  // Plain dulce de leche (catches per-20g-serving-as-100g leaks, including light/sin azucar)
  if (
    /\bdulce\s+de\s+leche\b/.test(t) &&
    !/\b(galletita|galletitas|alfajor|alfajores|helado|helados|palito|palitos|yogur|yogures|yogurt|postre|postres|flan|donut|budin|budines|chocolate|chocolates|bombon|bombones|caramelo|caramelos|torta|tortas|oblea|obleas|barrita|barritas|rellen[oa]s?|relleno)\b/.test(
      t
    )
  ) {
    const isLightDdl = /\b(light|diet|sin\s+azucar|stevia|estevia|splenda)\b/.test(t);
    if (isLightDdl) {
      if (kc !== null && kc < 120) {
        return 'cuarentena_porcion';
      }
    } else if ((kc !== null && kc < 220) || (az !== null && az < 25)) {
      return 'cuarentena_porcion';
    }
  }

  // Plain peanut butter / pasta de maní / mantequilla de maní
  if (
    /\b(?:peanut\s+butter|pasta\s+de\s+mani|mantequilla\s+de\s+mani|manteca\s+de\s+mani|crema\s+de\s+mani)\b/.test(
      t
    ) &&
    !/\b(galletita|galletitas|alfajor|alfajores|helado|helados|barrita|barritas|rellen[oa]s?|chocolate|bombon|torta|budin|cookie|cookies)\b/.test(
      t
    )
  ) {
    if (kc !== null && kc < 420) {
      return 'cuarentena_porcion';
    }
  }

  // Dry pasta / rice / flour
  const isDryStaple =
    /\b(?:fideo|fideos|pasta\s+seca|spaghetti|tallarin|tallarines|penne|moñito|monito|tirabuzon|macarron|codito|arroz|harina)\b/.test(
      t
    ) &&
    !/\b(fresca|frescos|cocid[oa]|list[oa]|ensalada|sopa|caldo|galleta|galletita|galletitas|tostada|tostadas|leche|bebida|tortita|tortitas|alfajor|alfajores|rellen[oa]|raviol|ravioles|sorrentino|noqui|ñoqui|capelet|fainá|faina|pizza|empanada|tapa|pan|premezcla|instantane[oa]|ramen|maruchan|knorr|salsa|con\s+queso|con\s+salsa|sabor|tuco|wok|risotto|paella|yamani\s+listo|preparado|snack|barra|cereal|pan\s+de)\b/.test(
      t
    );
  if (isDryStaple) {
    if (kc !== null && kc < 220) {
      return 'cuarentena_porcion';
    }
    if (sodio !== null && sodio >= 1000 && !HIGH_SODIUM_EXEMPT_RE.test(tNoNegSalt)) {
      return 'outlier_descartado';
    }
  }

  // Mayonnaise (not light — do NOT exempt bare sabor)
  if (
    /\bmayonesa\b/.test(t) &&
    !/\b(light|reducid[oa]|bajo|baja|0%|cero|sin\s+aceite|veggie|vegana|fit|liviana|sabor\s+mayonesa|con\s+mayonesa|snack|atun|ensalada)\b/.test(
      t
    )
  ) {
    if (kc !== null && kc < 150) {
      return 'cuarentena_porcion';
    }
  }

  // Regular and mislabeled light/zero liquid soft drinks (catches 200ml / 375ml serving stored as 100ml)
  if (
    /\b(?:gaseosa|gaseosas|coca[\s-]?cola|coca\s+light|pepsi|sprite|fanta|7\s*up|seven\s*up|mana[o]?s|mirinda|paso\s+de\s+los\s+toros|schweppes)\b/.test(
      t
    ) &&
    !/\b(polvo|concentrado|jarabe|syrup|mezcla|rinde|caramelo|gomita|helado|paleta|gelatina|galletita)\b/.test(
      t
    )
  ) {
    if ((kc !== null && kc > 55) || (az !== null && az > 13.5)) {
      return 'cuarentena_porcion';
    }
  }

  return null;
}

/**
 * Extracts canonical Ley N.° 27.642 octógonos and precautionary legends from an Open Food Facts
 * product object. Handles tags with or without `-en-` (e.g. `es:exceso-azucares` AND
 * `es:exceso-en-azucares`), case/accent variations, and English equivalents.
 * Strips negated phrases (`no contiene edulcorantes`, `sin exceso de ...`, etc.) before matching.
 * Never confuses dietary certifications (`sin tacc`, `libre de mani`, etc.) with octógonos.
 * @param {object} product
 * @returns {string[]}
 */
export function extractSellosLey27642(product) {
  if (!product || typeof product !== 'object') return [];
  const sellos = new Set();

  const rawItems = [
    ...(Array.isArray(product.labels_tags) ? product.labels_tags : []),
    ...(Array.isArray(product.misc_tags) ? product.misc_tags : []),
    ...(Array.isArray(product.nutrient_levels_tags) ? product.nutrient_levels_tags : []),
    typeof product.labels === 'string' ? product.labels : ''
  ];

  // Strip accents, lowercase, turn separators into spaces for robust boundary matching
  let textBag = stripAccents(rawItems.join(' '))
    .replace(/[-_./,:;()[\]{}|]+/g, ' ')
    .replace(/\s+/g, ' ');

  // Remove negated claims before matching octógonos / legends
  textBag = textBag
    .replace(/\bno\s+contiene\s+(?:edulcorantes?|cafeina|sweeteners?|caffeine)\b/g, ' ')
    .replace(/\bsin\s+(?:edulcorantes?|cafeina|sweeteners?|caffeine)\b/g, ' ')
    .replace(/\b(?:no\s+contains?|without)\s+(?:sweeteners?|caffeine)\b/g, ' ')
    .replace(
      /\b(?:sin(?:\s+sellos?)?(?:\s+de)?|no\s+tiene(?:\s+sellos?)?(?:\s+de)?|no\s+posee(?:\s+sellos?)?(?:\s+de)?|no\s+contiene(?:\s+sellos?)?(?:\s+de)?|libre\s+de)\s+exceso\s+(?:de\s+|en\s+)?(?:sodio|azucares?|grasas?\s+saturadas?|grasas?\s+totales?|calorias?)\b/g,
      ' '
    )
    .replace(/\bno\s+excess\s+(?:sodium|sugars?|saturated\s+fats?|total\s+fats?|calories)\b/g, ' ');

  if (/\bexceso\s+(?:en\s+)?sodio\b/.test(textBag) || /\bexcess\s+sodium\b/.test(textBag)) {
    sellos.add('EXCESO_SODIO');
  }
  if (/\bexceso\s+(?:en\s+)?azucares?\b/.test(textBag) || /\bexcess\s+sugars?\b/.test(textBag)) {
    sellos.add('EXCESO_AZUCARES');
  }
  if (
    /\bexceso\s+(?:en\s+)?grasas?\s+saturadas?\b/.test(textBag) ||
    /\bexcess\s+saturated\s+fats?\b/.test(textBag)
  ) {
    sellos.add('EXCESO_GRASAS_SATURADAS');
  }
  if (
    /\bexceso\s+(?:en\s+)?grasas?\s+totales?\b/.test(textBag) ||
    /\bexcess\s+total\s+fats?\b/.test(textBag)
  ) {
    sellos.add('EXCESO_GRASAS_TOTALES');
  }
  if (/\bexceso\s+(?:en\s+)?calorias?\b/.test(textBag) || /\bexcess\s+calories\b/.test(textBag)) {
    sellos.add('EXCESO_CALORIAS');
  }
  if (/\bcontiene\s+edulcorantes?\b/.test(textBag) || /\bcontains?\s+sweeteners?\b/.test(textBag)) {
    sellos.add('CONTIENE_EDULCORANTES');
  }
  if (/\bcontiene\s+cafeina\b/.test(textBag) || /\bcontains?\s+caffeine\b/.test(textBag)) {
    sellos.add('CONTIENE_CAFEINA');
  }

  return Array.from(sellos);
}

function sanitizeStringArray(arr, maxItems = 30, maxLen = 80) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const trimmed = cleanControlChars(item).slice(0, maxLen);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function unwrapOffPayload(rawProduct) {
  if (!rawProduct || typeof rawProduct !== 'object') return null;
  if ('status' in rawProduct || 'status_verbose' in rawProduct || 'errors' in rawProduct) {
    const ok = rawProduct.status === 'success' || rawProduct.status === 1;
    if (!ok || !rawProduct.product || typeof rawProduct.product !== 'object') {
      return null;
    }
    return rawProduct.product;
  }
  if ('product' in rawProduct && rawProduct.product && typeof rawProduct.product === 'object') {
    return rawProduct.product;
  }
  return rawProduct;
}

function pickCategory(p) {
  if (typeof p.categories === 'string' && p.categories.trim()) {
    return cleanControlChars(p.categories.split(',')[0]).slice(0, 120);
  }
  if (Array.isArray(p.categories_tags) && p.categories_tags.length > 0) {
    const first = cleanControlChars(String(p.categories_tags[0] || ''))
      .replace(/^[a-z]{2}:/i, '')
      .replace(/-/g, ' ')
      .trim();
    if (first) return first.slice(0, 120);
  }
  return 'Alimento envasado';
}

function hasSinTaccClaim(labelsStrRaw, labelsTags) {
  const labelsNorm = stripNegatedSinTaccClaims(stripAccents(labelsStrRaw))
    .replace(/\b(?:not[\s-]+certified[\s-]+gluten[\s-]+free|gluten[\s-]+free[\s-]+no|sin[\s-]+tacc[\s-]+no|sin[\s-]+gluten[\s-]+no)\b/g, ' ')
    .replace(/\bwith[\s-]+gluten\b/g, ' ');
  if (
    labelsNorm.includes('sin tacc') ||
    labelsNorm.includes('sin gluten') ||
    labelsNorm.includes('libre de gluten')
  ) {
    return true;
  }
  return labelsTags.some((t) => {
    const nt = stripAccents(cleanControlChars(t)).replace(/^[a-z]{2}:/i, '');
    if (
      nt.includes('no-gluten-free') ||
      nt.includes('not-gluten-free') ||
      nt.includes('not-certified-gluten-free') ||
      nt.includes('not-certified') ||
      nt.includes('non-gluten-free') ||
      nt.includes('gluten-free-no') ||
      nt.includes('sin-tacc-no') ||
      nt.includes('sin-gluten-no') ||
      nt.includes('no-sin-tacc') ||
      nt.includes('sin-certificacion') ||
      nt.includes('sin-logo') ||
      nt.includes('no-certificad') ||
      nt.includes('with-gluten') ||
      nt.includes('contiene-gluten') ||
      nt.includes('contains-gluten') ||
      /-no$/.test(nt)
    ) {
      return false;
    }
    return (
      nt === 'gluten-free' ||
      nt === 'sin-tacc' ||
      nt === 'sin-gluten' ||
      nt === 'libre-de-gluten' ||
      (nt.includes('gluten-free') && !nt.includes('no-'))
    );
  });
}

/**
 * Normalizes an Open Food Facts product object (or v3/v2 response envelope)
 * into the canonical Firestore schema.
 *
 * Returns `null` if barcode is invalid, payload is an error envelope, or neither
 * a valid product name nor any real nutritional/ingredient/seal data exists.
 * Marks `estado_revision: 'pendiente_revision'` conservatively whenever:
 *  - product name is missing/generic
 *  - all core nutrients (`sodio`, `azucares`, `grasas_saturadas`) are `null`
 *  - any provided nutrient was rejected/quarantined as an outlier or portion leak
 *
 * @param {object} rawProduct
 * @param {string} fallbackBarcode
 * @param {string} [fuente='openfoodfacts']
 * @returns {object | null}
 */
export function normalizeOpenFoodFactsProduct(rawProduct, fallbackBarcode, fuente = 'openfoodfacts') {
  const p = unwrapOffPayload(rawProduct);
  if (!p) return null;

  const barcode = normalizeBarcode(fallbackBarcode || p.code || '');
  if (!barcode) return null;

  const rawName = cleanControlChars(p.product_name_es || p.product_name || '');
  const hasValidName = !isGenericProductName(rawName);
  const nombreProducto = hasValidName ? rawName.slice(0, 200) : 'Producto sin nombre';

  const marca = cleanBrand(p.brands || '');
  const categoria = pickCategory(p);
  const categoryHint = [
    categoria,
    typeof p.categories === 'string' ? cleanControlChars(p.categories) : '',
    Array.isArray(p.categories_tags) ? p.categories_tags.join(' ') : '',
    hasValidName ? nombreProducto : ''
  ].join(' ');

  const n = p.nutriments && typeof p.nutriments === 'object' ? p.nutriments : {};
  let hadOutlier = false;
  let hadQuarantine = false;

  const clampAndTrack = (field, rawVal) => {
    const rawNum = toFiniteNumberOrNull(rawVal);
    const clamped = clampNutrient(field, rawVal, categoryHint);
    if (rawNum !== null && clamped === null) {
      hadOutlier = true;
    }
    return clamped;
  };

  // Sodium: OFF stores `sodium_100g` in grams -> * 1000 mg; fallback to `salt_100g` * 400 mg
  // when sodium is missing OR is 0 while salt_100g > 0.05.
  const sodiumNum = toFiniteNumberOrNull(n.sodium_100g);
  const saltNum = toFiniteNumberOrNull(n.salt_100g);
  let rawSodiumMg = null;
  let sodiumProvided = false;
  if (sodiumNum !== null && !(sodiumNum === 0 && saltNum !== null && saltNum > 0.05)) {
    rawSodiumMg = sodiumNum * 1000;
    sodiumProvided = true;
  } else if (saltNum !== null) {
    rawSodiumMg = saltNum * 400;
    sodiumProvided = true;
  }
  let sodioMg = clampNutrient('sodio_mg_100g', rawSodiumMg, categoryHint);
  if (sodiumProvided && sodioMg === null) {
    hadOutlier = true;
  }

  // Energy: prefer kcal, fallback to kJ / 4.184 when kcal is missing OR is 0 while kJ > 20.
  const kcalNum = toFiniteNumberOrNull(n['energy-kcal_100g']);
  const kjNum = toFiniteNumberOrNull(n['energy-kj_100g']);
  let rawKcal = null;
  let kcalProvided = false;
  if (kcalNum !== null && !(kcalNum === 0 && kjNum !== null && kjNum > 20)) {
    rawKcal = kcalNum;
    kcalProvided = true;
  } else if (kjNum !== null) {
    rawKcal = kjNum / 4.184;
    kcalProvided = true;
  }
  let caloriasKcal = clampNutrient('calorias_kcal_100g', rawKcal, categoryHint);
  if (kcalProvided && caloriasKcal === null) {
    hadOutlier = true;
  }

  let azucares = clampAndTrack('azucares_g_100g', n.sugars_100g);
  let carbohidratos = clampAndTrack('carbohidratos_g_100g', n.carbohydrates_100g);
  let fibra = clampAndTrack('fibra_g_100g', n.fiber_100g);
  let grasasSat = clampAndTrack('grasas_saturadas_g_100g', n['saturated-fat_100g']);
  const porcion = clampAndTrack('porcion_gramos', p.serving_quantity);

  const rawIngredients = cleanControlChars(p.ingredients_text_es || p.ingredients_text || '');
  const sellos = extractSellosLey27642(p);

  // Seal-vs-nutrient contradiction check
  if (sellos.includes('EXCESO_AZUCARES') && azucares === 0) {
    azucares = null;
    hadOutlier = true;
  }
  if (sellos.includes('EXCESO_SODIO') && sodioMg === 0) {
    sodioMg = null;
    hadOutlier = true;
  }

  // Physical consistency & category floor check
  const consistencyIssue = checkNutritionConsistency(
    {
      sodio_mg_100g: sodioMg,
      azucares_g_100g: azucares,
      carbohidratos_g_100g: carbohidratos,
      fibra_g_100g: fibra,
      grasas_saturadas_g_100g: grasasSat,
      calorias_kcal_100g: caloriasKcal
    },
    `${hasValidName ? nombreProducto : ''} ${categoryHint}`,
    rawIngredients
  );
  if (consistencyIssue) {
    sodioMg = null;
    azucares = null;
    carbohidratos = null;
    fibra = null;
    grasasSat = null;
    caloriasKcal = null;
    if (consistencyIssue === 'cuarentena_porcion') {
      hadQuarantine = true;
    } else {
      hadOutlier = true;
    }
  }

  const labelsRaw = typeof p.labels === 'string' ? p.labels : '';
  const labelsTags = Array.isArray(p.labels_tags) ? p.labels_tags : [];
  const alergenos = normalizeAllergenArray(p.allergens_tags, 30);
  const hasGlutenAllergen = alergenos.some((t) => GLUTEN_ALLERGEN_TAGS.has(t));
  const sinTaccTag = !hasGlutenAllergen && hasSinTaccClaim(labelsRaw, labelsTags);

  const sinTaccMarker = '(Etiqueta declara Sin TACC / Libre de gluten)';
  let finalIngredients = rawIngredients.slice(0, 3000);
  if (sinTaccTag && !stripAccents(rawIngredients).includes('sin tacc')) {
    const sep = rawIngredients ? ' ' : '';
    const maxBase = Math.max(0, 3000 - sep.length - sinTaccMarker.length);
    const trimmedBase = rawIngredients.slice(0, maxBase).trimEnd();
    finalIngredients = trimmedBase ? `${trimmedBase}${sep}${sinTaccMarker}` : sinTaccMarker;
  }

  const allCoreNull = sodioMg === null && azucares === null && grasasSat === null;
  const hasAnyRealData =
    !allCoreNull ||
    carbohidratos !== null ||
    fibra !== null ||
    caloriasKcal !== null ||
    rawIngredients.length > 0 ||
    sellos.length > 0 ||
    hadQuarantine ||
    hadOutlier;

  if (!hasValidName && !hasAnyRealData) {
    return null;
  }

  const safeFuente = VALID_FUENTES.has(fuente) ? fuente : 'openfoodfacts';
  const estadoRevision =
    !hasValidName || allCoreNull || hadOutlier || hadQuarantine
      ? 'pendiente_revision'
      : 'verificado';
  const estadoNutricion = hadQuarantine
    ? 'cuarentena_porcion'
    : hadOutlier
      ? 'outlier_descartado'
      : allCoreNull
        ? 'faltante'
        : 'ok';

  const normalized = {
    codigo_barras: barcode,
    nombre_producto: nombreProducto,
    marca,
    categoria,
    cantidad: typeof p.quantity === 'string' ? cleanControlChars(p.quantity).slice(0, 120) : '',
    imagen_url: sanitizeImageUrl(p.image_front_small_url || p.image_front_url || p.image_url || ''),
    porcion_gramos: porcion,
    sodio_mg_100g: sodioMg,
    azucares_g_100g: azucares,
    carbohidratos_g_100g: carbohidratos,
    fibra_g_100g: fibra,
    grasas_saturadas_g_100g: grasasSat,
    calorias_kcal_100g: caloriasKcal,
    ingredientes_texto: finalIngredients,
    alergenos_tags: alergenos,
    countries_tags: sanitizeStringArray(p.countries_tags, 30, 80),
    sellos_ley_27642: sellos,
    fuente: safeFuente,
    fuentes_secundarias: [],
    estado_nutricion: estadoNutricion,
    estado_revision: estadoRevision,
    fecha_actualizacion: new Date().toISOString().slice(0, 10)
  };

  normalized.search_tokens = buildSearchTokens(normalized);
  return normalized;
}

/**
 * Produces a canonical Firestore `/products/{codigo_barras}` document matching
 * `firebase-blueprint.json` with validated lengths, sellos, nullable nutrients, and `search_tokens`.
 * @param {object} product
 * @returns {object}
 */
export function normalizeProductForFirestore(product) {
  if (!product || typeof product !== 'object') {
    throw new Error('Cannot normalize empty product for Firestore');
  }

  const codigoBarras = sanitizeLegacyBarcode(product.codigo_barras).slice(0, 32);
  const nombreProducto = cleanControlChars(product.nombre_producto || '').slice(0, 200);
  const marca = cleanBrand(product.marca || '');
  const categoria = cleanControlChars(product.categoria || '').slice(0, 120) || 'Alimento envasado';
  const ingredientesTexto = cleanControlChars(product.ingredientes_texto || '').slice(0, 3000);
  const categoryHint = `${categoria} ${nombreProducto}`;

  const rawSellos = Array.isArray(product.sellos_ley_27642) ? product.sellos_ley_27642 : [];
  const sellos = Array.from(
    new Set(rawSellos.map((s) => String(s)).filter((s) => VALID_SELLOS.has(s)))
  );

  let sodio = clampNutrient('sodio_mg_100g', product.sodio_mg_100g, categoryHint);
  let azucares = clampNutrient('azucares_g_100g', product.azucares_g_100g, categoryHint);
  let carbohidratos = clampNutrient('carbohidratos_g_100g', product.carbohidratos_g_100g, categoryHint);
  let fibra = clampNutrient('fibra_g_100g', product.fibra_g_100g, categoryHint);
  let grasasSat = clampNutrient('grasas_saturadas_g_100g', product.grasas_saturadas_g_100g, categoryHint);
  let calorias = clampNutrient('calorias_kcal_100g', product.calorias_kcal_100g, categoryHint);
  let estadoNutricion =
    typeof product.estado_nutricion === 'string' && product.estado_nutricion.trim()
      ? product.estado_nutricion.trim().slice(0, 40)
      : '';

  // Seal-vs-nutrient & physical consistency guards
  if (sellos.includes('EXCESO_AZUCARES') && azucares === 0) {
    azucares = null;
  }
  if (sellos.includes('EXCESO_SODIO') && sodio === 0) {
    sodio = null;
  }
  const consistencyIssue = checkNutritionConsistency(
    {
      sodio_mg_100g: sodio,
      azucares_g_100g: azucares,
      carbohidratos_g_100g: carbohidratos,
      fibra_g_100g: fibra,
      grasas_saturadas_g_100g: grasasSat,
      calorias_kcal_100g: calorias
    },
    categoryHint,
    ingredientesTexto
  );
  if (consistencyIssue) {
    sodio = null;
    azucares = null;
    carbohidratos = null;
    fibra = null;
    grasasSat = null;
    calorias = null;
    estadoNutricion = consistencyIssue;
  }

  const fuente = VALID_FUENTES.has(product.fuente) ? product.fuente : 'manual';
  const estadoRevision =
    consistencyIssue || product.estado_revision !== 'verificado'
      ? 'pendiente_revision'
      : 'verificado';

  const isoDate =
    typeof product.fecha_actualizacion === 'string' &&
    /^\d{4}-\d{2}-\d{2}/.test(product.fecha_actualizacion)
      ? product.fecha_actualizacion.slice(0, 40)
      : new Date().toISOString().slice(0, 10);

  const doc = {
    codigo_barras: codigoBarras,
    nombre_producto: nombreProducto,
    marca,
    categoria,
    porcion_gramos: clampNutrient('porcion_gramos', product.porcion_gramos, categoryHint),
    sodio_mg_100g: sodio,
    azucares_g_100g: azucares,
    carbohidratos_g_100g: carbohidratos,
    fibra_g_100g: fibra,
    grasas_saturadas_g_100g: grasasSat,
    calorias_kcal_100g: calorias,
    ingredientes_texto: ingredientesTexto,
    sellos_ley_27642: sellos,
    fuente,
    estado_revision: estadoRevision,
    fecha_actualizacion: isoDate
  };

  const cleanImg = sanitizeImageUrl(product.imagen_url || '');
  if (cleanImg) {
    doc.imagen_url = cleanImg;
  }
  if (typeof product.cantidad === 'string' && cleanControlChars(product.cantidad)) {
    doc.cantidad = cleanControlChars(product.cantidad).slice(0, 120);
  }
  if (Array.isArray(product.alergenos_tags)) {
    doc.alergenos_tags = normalizeAllergenArray(product.alergenos_tags, 30);
  }
  if (Array.isArray(product.fuentes_secundarias)) {
    doc.fuentes_secundarias = sanitizeStringArray(product.fuentes_secundarias, 10, 40);
  }
  if (Array.isArray(product.countries_tags)) {
    doc.countries_tags = sanitizeStringArray(product.countries_tags, 30, 80);
  }
  if (Array.isArray(product.condiciones_alimentarias)) {
    doc.condiciones_alimentarias = sanitizeStringArray(product.condiciones_alimentarias, 20, 40);
  }
  if (estadoNutricion) {
    doc.estado_nutricion = estadoNutricion;
  }

  doc.search_tokens = buildSearchTokens(doc);
  return doc;
}
