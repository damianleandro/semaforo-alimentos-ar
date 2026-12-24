import reglasBase from '../../config/reglas_nutricionales.json';
import type {
  ConditionEvaluation,
  ConditionId,
  LocalProfile,
  ProductData,
  SelloLey27642,
  TrafficLightLevel,
  VerdictResult
} from '../types';
import { CONDITION_META } from '../types';

export const RULES_CONFIG = reglasBase;

function normalizeText(value?: string | null): string {
  if (!value) return '';
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function hasAnyKeyword(text: string, keywords: string[]): string | null {
  const norm = normalizeText(text);
  for (const kw of keywords) {
    if (norm.includes(normalizeText(kw))) {
      return kw;
    }
  }
  return null;
}

function evalHipertension(product: ProductData): ConditionEvaluation {
  const hasSelloSodio = product.sellos_ley_27642.includes('EXCESO_SODIO');
  const sodio = product.sodio_mg_100g;
  const ing = product.ingredientes_texto || '';
  const saltyIngredient = hasAnyKeyword(ing, reglasBase.hipertension.palabras_alerta_sodio);

  if (hasSelloSodio) {
    return {
      condition: 'hipertension',
      conditionLabel: CONDITION_META.hipertension.shortLabel,
      level: 'rojo',
      reason: 'Tiene sello de exceso en sodio; puede subirte la presión.',
      suggestion: 'Buscá una versión "sin sal agregada" o reducida en sodio en la góndola.'
    };
  }

  if (typeof sodio === 'number' && Number.isFinite(sodio)) {
    if (sodio >= reglasBase.hipertension.sodio_alto_min_mg_100g) {
      return {
        condition: 'hipertension',
        conditionLabel: CONDITION_META.hipertension.shortLabel,
        level: 'rojo',
        reason: 'Tiene bastante sal; puede subirte la presión.',
        suggestion: 'Elegí otra marca "sin sal agregada" o con menos sodio.'
      };
    }
    if (sodio > reglasBase.hipertension.sodio_bajo_max_mg_100g) {
      return {
        condition: 'hipertension',
        conditionLabel: CONDITION_META.hipertension.shortLabel,
        level: 'amarillo',
        reason: 'Tiene una cantidad intermedia de sal; conviene cuidar la porción.',
        suggestion: 'Si lo consumís, evitá agregar sal a las otras comidas del día (si es conserva, enjuagala bien).'
      };
    }
    if (saltyIngredient) {
      return {
        condition: 'hipertension',
        conditionLabel: CONDITION_META.hipertension.shortLabel,
        level: 'amarillo',
        reason: `Aunque el sodio parece bajo, figura "${saltyIngredient}" entre sus ingredientes.`,
        suggestion: 'Consumilo en porciones chicas y revisá la etiqueta del envase.'
      };
    }
    return {
      condition: 'hipertension',
      conditionLabel: CONDITION_META.hipertension.shortLabel,
      level: 'verde',
      reason: 'Es bajo en sodio y no tiene sello de exceso en sodio.',
      suggestion: 'Buena opción para cuidar tu presión.'
    };
  }

  if (saltyIngredient) {
    return {
      condition: 'hipertension',
      conditionLabel: CONDITION_META.hipertension.shortLabel,
      level: 'rojo',
      reason: `Contiene "${saltyIngredient}", un ingrediente con mucha sal.`,
      suggestion: 'Mejor elegí una alternativa natural o sin sal agregada.'
    };
  }

  return {
    condition: 'hipertension',
    conditionLabel: CONDITION_META.hipertension.shortLabel,
    level: 'gris',
    reason: 'Falta el dato de sodio en la etiqueta para saber si cuida tu presión.',
    suggestion: 'Sacale una foto clara a la tabla nutricional o marcá si tiene el sello negro de sodio.',
    missingFields: ['sodio']
  };
}

function evalDiabetes(product: ProductData): ConditionEvaluation {
  const hasSelloAzucar = product.sellos_ley_27642.includes('EXCESO_AZUCARES');
  const hasSelloCaloriasOGrasas =
    product.sellos_ley_27642.includes('EXCESO_CALORIAS') ||
    product.sellos_ley_27642.includes('EXCESO_GRASAS_SATURADAS');
  const azucares = product.azucares_g_100g;
  const carbs = product.carbohidratos_g_100g;
  const fibra = product.fibra_g_100g;
  const ing = product.ingredientes_texto || '';
  const sugarIngredient = hasAnyKeyword(ing, reglasBase.diabetes.palabras_azucar_agregada);

  if (hasSelloAzucar) {
    return {
      condition: 'diabetes',
      conditionLabel: CONDITION_META.diabetes.shortLabel,
      level: 'rojo',
      reason: 'Tiene exceso en azúcares; puede subirte rápido el azúcar en sangre.',
      suggestion: 'Elegí una opción sin azúcar agregada o agua/infusiones sin azúcar.'
    };
  }

  if (typeof azucares === 'number' && Number.isFinite(azucares)) {
    if (azucares >= reglasBase.diabetes.azucares_alto_min_g_100g) {
      return {
        condition: 'diabetes',
        conditionLabel: CONDITION_META.diabetes.shortLabel,
        level: 'rojo',
        reason: 'Aporta bastante azúcar rápida para quienes cuidan la glucemia.',
        suggestion: 'Buscá una opción "sin azúcar agregada" o con más fibra.'
      };
    }

    if (
      azucares > reglasBase.diabetes.azucares_bajo_max_g_100g ||
      (typeof carbs === 'number' &&
        carbs >= reglasBase.diabetes.carbohidratos_refinados_alerta_g_100g &&
        (typeof fibra !== 'number' || fibra < reglasBase.diabetes.fibra_buena_min_g_100g)) ||
      hasSelloCaloriasOGrasas ||
      Boolean(sugarIngredient && azucares > 2)
    ) {
      return {
        condition: 'diabetes',
        conditionLabel: CONDITION_META.diabetes.shortLabel,
        level: 'amarillo',
        reason: 'Tiene carbohidratos o azúcares moderados; conviene cuidar el tamaño de la porción.',
        suggestion: 'Acompañalo con verduras, semillas o proteína para que el azúcar suba más lento.'
      };
    }

    return {
      condition: 'diabetes',
      conditionLabel: CONDITION_META.diabetes.shortLabel,
      level: 'verde',
      reason: 'Es bajo en azúcares y sin sello de exceso en azúcares.',
      suggestion: 'Podés incluirlo respetando una porción habitual.'
    };
  }

  return {
    condition: 'diabetes',
    conditionLabel: CONDITION_META.diabetes.shortLabel,
    level: 'gris',
    reason: 'No figura la cantidad de azúcares en la etiqueta cargada.',
    suggestion: 'Sacá una foto a la tabla nutricional o marcá los sellos negros del frente del paquete.',
    missingFields: ['azúcares']
  };
}

function evalHipotiroidismo(product: ProductData, tomaLevotiroxina: boolean): ConditionEvaluation {
  const ing = product.ingredientes_texto || '';
  const nombreYCat = `${product.nombre_producto} ${product.categoria || ''} ${ing}`;
  const interferencia = hasAnyKeyword(
    nombreYCat,
    reglasBase.hipotiroidismo.ingredientes_interferencia_levotiroxina
  );
  const fibraAlta = typeof product.fibra_g_100g === 'number' && product.fibra_g_100g >= 5;

  if (tomaLevotiroxina && (interferencia || fibraAlta)) {
    const detalle = interferencia
      ? `contiene ${interferencia}`
      : 'tiene bastante fibra concentrada';
    const note =
      'Si tomás la pastilla de la tiroides (levotiroxina), dejá pasar al menos unas horas (según te indicó tu médico) antes de comer este producto.';
    return {
      condition: 'hipotiroidismo',
      conditionLabel: CONDITION_META.hipotiroidismo.shortLabel,
      level: 'amarillo',
      reason: `Atención con el horario de la pastilla: este alimento ${detalle}.`,
      suggestion: note,
      levothyroxineNote: note
    };
  }

  if (tomaLevotiroxina && !ing.trim() && product.fibra_g_100g == null) {
    return {
      condition: 'hipotiroidismo',
      conditionLabel: CONDITION_META.hipotiroidismo.shortLabel,
      level: 'gris',
      reason: 'Falta la lista de ingredientes para revisar si interfiere con tu pastilla de tiroides.',
      suggestion: 'Sacá una foto a los ingredientes del envase para verificar soja, fibra o minerales fortificados.',
      missingFields: ['ingredientes']
    };
  }

  if (product.sellos_ley_27642.length >= 2) {
    return {
      condition: 'hipotiroidismo',
      conditionLabel: CONDITION_META.hipotiroidismo.shortLabel,
      level: 'amarillo',
      reason: 'Es un producto ultraprocesado con varios sellos negros; mejor dejarlo para ocasiones puntuales.',
      suggestion: 'Priorizá alimentos frescos o con menos sellos en el frente.'
    };
  }

  return {
    condition: 'hipotiroidismo',
    conditionLabel: CONDITION_META.hipotiroidismo.shortLabel,
    level: 'verde',
    reason: 'No muestra ingredientes que interfieran con el cuidado de la tiroides.',
    suggestion: 'Recordá mantener siempre el horario habitual de tu medicación si tomás.'
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasAnyWordKeyword(text: string, keywords: string[]): string | null {
  const norm = normalizeText(text);
  for (const kw of keywords) {
    const normKw = normalizeText(kw).trim();
    if (!normKw) continue;
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(normKw)}(?![a-z0-9])`);
    if (re.test(norm)) {
      return kw;
    }
  }
  return null;
}

const GLUTEN_ALLERGEN_SET = new Set([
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

const GLUTEN_ALLERGEN_BASES = new Set([
  'gluten',
  'wheat',
  'barley',
  'rye',
  'oats',
  'spelt',
  'triticale',
  'kamut',
  'farro',
  'bulgur',
  'burgol',
  'trigo',
  'avena',
  'cebada',
  'centeno',
  'espelta',
  'tacc',
  'gluten-de-trigo',
  'harina-de-trigo',
  'contiene-derivados-de-trigo',
  'ble',
  'avoine',
  'orge',
  'seigle',
  'epeautre'
]);

function evalCeliaquia(product: ProductData): ConditionEvaluation {
  const rawFullText = `${product.nombre_producto} ${product.ingredientes_texto || ''}`;
  const fullNorm = normalizeText(rawFullText);

  // 1. Check structured allergen tags first across all language prefixes (en:, es:, fr:, etc.)
  const alergenos = Array.isArray(product.alergenos_tags) ? product.alergenos_tags : [];
  const allergenHit = alergenos.find((tag) => {
    const normTag = normalizeText(tag)
      .replace(/^([a-z]{2}):\s*:+/, '$1:')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    const body = normTag.replace(/^[a-z]{2}:/, '');
    return GLUTEN_ALLERGEN_SET.has(normTag) || GLUTEN_ALLERGEN_BASES.has(body);
  });

  // 2. Strip negated Sin TACC / Libre de gluten claims BEFORE setting isSinTacc
  const textWithoutNegatedSinTacc = fullNorm.replace(
    /\b(?:no(?:\s+(?:es|tiene|contiene|cuenta\s+con))?|sin)\s+(?:un\s+producto\s+|apto\s+(?:para\s+)?|certificacion\s+|certificado\s+|logo\s+|sello\s+)*(?:apto\s+(?:para\s+)?celiac[oa]s?|libre\s+de\s+gluten|sin\s+gluten|sin\s+t\.?\s*a\.?\s*c\.?\s*c\.?)\b/g,
    ' '
  );
  const isSinTacc =
    hasAnyWordKeyword(textWithoutNegatedSinTacc, reglasBase.celiaquia.palabras_seguro_sin_tacc) !==
    null;

  // 3. Strip safe naturally gluten-free phrases BEFORE checking gluten grains
  let sanitizedForGluten = fullNorm
    .replace(/\btrigo\s+sarraceno\b/g, ' ')
    .replace(/\bsemola\s+de\s+(?:maiz|arroz)\b/g, ' ');

  // 4. Strip single and list negations (e.g. "sin trigo, cebada, centeno", "sin derivados de trigo, avena, cebada ni centeno", "sin almidón de trigo")
  const glutenTerm =
    '(?:trigo|avena|cebada|centeno|espelta|triticale|bulgur|burgol|kamut|farro|seitan|wheat|barley|rye|spelt|oats|gluten|t\\.?\\s*a\\.?\\s*c\\.?\\s*c\\.?)';
  const negationListRe = new RegExp(
    `\\b(?:sin|libre\\s+de)\\s+(?:derivados\\s+de\\s+|harina\\s+de\\s+|almidon\\s+de\\s+|extracto\\s+de\\s+)?${glutenTerm}(?:\\s*(?:,|\\by\\b|\\bni\\b|\\bo\\b|\\/)\\s*(?:derivados\\s+de\\s+|harina\\s+de\\s+|almidon\\s+de\\s+)?${glutenTerm})*\\b`,
    'g'
  );
  sanitizedForGluten = sanitizedForGluten.replace(negationListRe, ' ');

  // 5. Word-boundary gluten match so brand fragments like "libgluten" do NOT false-positive
  const glutenHit = hasAnyWordKeyword(sanitizedForGluten, reglasBase.celiaquia.palabras_gluten_tacc);

  if (allergenHit || glutenHit) {
    const label = glutenHit || allergenHit!.replace(/^[a-z]{2}:/i, '');
    return {
      condition: 'celiaquia',
      conditionLabel: CONDITION_META.celiaquia.shortLabel,
      level: 'rojo',
      reason: `Declara "${label}", no es apto para celiaquía.`,
      suggestion: 'Buscá siempre el logo oficial "Sin TACC" en el frente del envase.'
    };
  }

  if (isSinTacc) {
    return {
      condition: 'celiaquia',
      conditionLabel: CONDITION_META.celiaquia.shortLabel,
      level: 'verde',
      reason: 'Indica ser libre de gluten (Sin TACC).',
      suggestion: 'Confirmá igualmente el logo oficial Sin TACC impreso en el paquete.'
    };
  }

  return {
    condition: 'celiaquia',
    conditionLabel: CONDITION_META.celiaquia.shortLabel,
    level: 'gris',
    reason: 'No pudimos confirmar si el envase tiene certificación Sin TACC.',
    suggestion: 'Por seguridad, verificá el logo oficial "Sin TACC" en el paquete antes de comerlo.',
    missingFields: ['certificación Sin TACC / ingredientes']
  };
}

function evalColesterol(product: ProductData): ConditionEvaluation {
  const hasSelloSat = product.sellos_ley_27642.includes('EXCESO_GRASAS_SATURADAS');
  const hasSelloTot = product.sellos_ley_27642.includes('EXCESO_GRASAS_TOTALES');
  const sat = product.grasas_saturadas_g_100g;
  const transHit = hasAnyKeyword(
    product.ingredientes_texto || '',
    reglasBase.colesterol.palabras_grasas_trans
  );

  if (hasSelloSat || transHit) {
    return {
      condition: 'colesterol',
      conditionLabel: CONDITION_META.colesterol.shortLabel,
      level: 'rojo',
      reason: transHit
        ? `Contiene "${transHit}", un tipo de grasa poco recomendable para el colesterol.`
        : 'Tiene sello de exceso en grasas saturadas, que pueden subir el colesterol.',
      suggestion: 'Elegí versiones descremadas, horneadas o con aceite de oliva/girasol.'
    };
  }

  if (typeof sat === 'number' && Number.isFinite(sat)) {
    if (sat >= reglasBase.colesterol.grasas_saturadas_alto_min_g_100g) {
      return {
        condition: 'colesterol',
        conditionLabel: CONDITION_META.colesterol.shortLabel,
        level: 'rojo',
        reason: 'Tiene un nivel alto de grasas saturadas.',
        suggestion: 'Buscá una opción descremada o reducida en grasas.'
      };
    }
    if (sat > reglasBase.colesterol.grasas_saturadas_bajo_max_g_100g || hasSelloTot) {
      return {
        condition: 'colesterol',
        conditionLabel: CONDITION_META.colesterol.shortLabel,
        level: 'amarillo',
        reason: 'Tiene grasas saturadas en nivel moderado; conviene cuidar la porción.',
        suggestion: 'Consumilo en cantidad chica y combinalo con alimentos con fibra.'
      };
    }
    return {
      condition: 'colesterol',
      conditionLabel: CONDITION_META.colesterol.shortLabel,
      level: 'verde',
      reason: 'Es bajo en grasas saturadas y sin sellos de exceso en grasas.',
      suggestion: 'Buena elección para cuidar tu colesterol.'
    };
  }

  return {
    condition: 'colesterol',
    conditionLabel: CONDITION_META.colesterol.shortLabel,
    level: 'gris',
    reason: 'Falta el dato de grasas saturadas en la etiqueta.',
    suggestion: 'Sacá una foto a la tabla nutricional o marcá los sellos de grasas del envase.',
    missingFields: ['grasas saturadas']
  };
}

function evalGeneral(product: ProductData): ConditionEvaluation {
  const octogonos = product.sellos_ley_27642.filter(
    (s) => s !== 'CONTIENE_EDULCORANTES' && s !== 'CONTIENE_CAFEINA'
  );

  if (octogonos.length >= 2) {
    return {
      condition: 'general',
      conditionLabel: CONDITION_META.general.shortLabel,
      level: 'rojo',
      reason: `Tiene ${octogonos.length} sellos negros de exceso en el frente del envase.`,
      suggestion: 'Dejalo para ocasiones especiales y buscá una alternativa con menos sellos o más natural.'
    };
  }

  if (octogonos.length === 1 || product.sellos_ley_27642.length > 0) {
    return {
      condition: 'general',
      conditionLabel: CONDITION_META.general.shortLabel,
      level: 'amarillo',
      reason: 'Tiene sellos o leyendas precautorias de la Ley N.° 27.642.',
      suggestion: 'Podés comerlo de vez en cuando, cuidando la porción.'
    };
  }

  const hasAnyNutrient =
    product.sodio_mg_100g != null ||
    product.azucares_g_100g != null ||
    product.grasas_saturadas_g_100g != null ||
    Boolean(product.ingredientes_texto?.trim());

  if (!hasAnyNutrient) {
    return {
      condition: 'general',
      conditionLabel: CONDITION_META.general.shortLabel,
      level: 'gris',
      reason: 'Este producto no tiene todavía sellos ni tabla nutricional completa cargada.',
      suggestion: 'Mirando el frente del paquete, marcá los sellos negros o sacale una foto a la etiqueta.',
      missingFields: ['tabla nutricional o sellos']
    };
  }

  return {
    condition: 'general',
    conditionLabel: CONDITION_META.general.shortLabel,
    level: 'verde',
    reason: 'No presenta sellos negros de exceso según la información cargada.',
    suggestion: 'Buena opción cotidiana dentro de una alimentación variada.'
  };
}

export function evaluateProduct(product: ProductData, profile: LocalProfile): VerdictResult {
  const activeConditions: ConditionId[] =
    profile.condiciones.length > 0 ? profile.condiciones : ['general'];

  const breakdown: ConditionEvaluation[] = activeConditions.map((cond) => {
    switch (cond) {
      case 'hipertension':
        return evalHipertension(product);
      case 'diabetes':
        return evalDiabetes(product);
      case 'hipotiroidismo':
        return evalHipotiroidismo(product, profile.toma_levotiroxina);
      case 'celiaquia':
        return evalCeliaquia(product);
      case 'colesterol':
        return evalColesterol(product);
      case 'general':
      default:
        return evalGeneral(product);
    }
  });

  // Strictest-wins rule (reglas-condiciones-ar/SKILL.md):
  // Any ROJO -> ROJO
  // Else if any GRIS (missing critical data for a chosen condition) -> GRIS (never assume green!)
  // Wait: if one condition is AMARILLO and another is GRIS, missing critical info should still warn clearly.
  // Per SKILL.md:
  // - If any ROJO -> MEJOR EVITARLO
  // - If none ROJO and any GRIS -> FALTA INFORMACIÓN (never assume green!)
  // - If none ROJO/GRIS and any AMARILLO -> CON MODERACIÓN
  // - Only if all VERDE -> PODÉS CONSUMIRLO
  const reds = breakdown.filter((b) => b.level === 'rojo');
  const grays = breakdown.filter((b) => b.level === 'gris');
  const yellows = breakdown.filter((b) => b.level === 'amarillo');

  const levothyroxineAlert = breakdown.find((b) => b.levothyroxineNote)?.levothyroxineNote;
  const missingDataFields = Array.from(
    new Set(grays.flatMap((g) => g.missingFields || []))
  );

  if (reds.length > 0) {
    const primary = reds[0];
    return {
      level: 'rojo',
      headline: 'MEJOR EVITARLO',
      summarySentence: primary.reason,
      practicalSuggestion: primary.suggestion,
      levothyroxineAlert,
      missingDataFields,
      breakdown
    };
  }

  if (grays.length > 0) {
    const primary = grays[0];
    return {
      level: 'gris',
      headline: 'FALTA INFORMACIÓN',
      summarySentence: primary.reason,
      practicalSuggestion: primary.suggestion,
      levothyroxineAlert,
      missingDataFields,
      breakdown
    };
  }

  if (yellows.length > 0) {
    const primary = yellows[0];
    return {
      level: 'amarillo',
      headline: 'CON MODERACIÓN',
      summarySentence: primary.reason,
      practicalSuggestion: primary.suggestion,
      levothyroxineAlert,
      missingDataFields: [],
      breakdown
    };
  }

  const primary = breakdown[0];
  return {
    level: 'verde',
    headline: 'PODÉS CONSUMIRLO',
    summarySentence:
      breakdown.length > 1
        ? 'Cumple bien con todas las condiciones que marcaste en tu perfil.'
        : primary.reason,
    practicalSuggestion: primary.suggestion,
    levothyroxineAlert,
    missingDataFields: [],
    breakdown
  };
}

/**
 * Extracts nutritional values and Ley 27.642 black octagons from raw OCR text
 * captured from a nutrition label photo.
 */
export function parseOcrLabelText(rawText: string): {
  sodio_mg_100g: number | null;
  azucares_g_100g: number | null;
  carbohidratos_g_100g: number | null;
  fibra_g_100g: number | null;
  grasas_saturadas_g_100g: number | null;
  calorias_kcal_100g: number | null;
  porcion_gramos: number | null;
  sellos_ley_27642: SelloLey27642[];
  ingredientes_texto: string;
} {
  const norm = normalizeText(rawText);
  const parseDecimal = (m: RegExpMatchArray | null): number | null => {
    if (!m || !m[1]) return null;
    const val = Number(m[1].replace(',', '.'));
    return Number.isFinite(val) ? val : null;
  };

  // Sodium in mg (sanity check against grams)
  let sodio: number | null = null;
  const sodioMgMatch = norm.match(/sodio\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*mg/);
  if (sodioMgMatch) {
    sodio = parseDecimal(sodioMgMatch);
  } else {
    const sodioGMatch = norm.match(/sodio\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*g\b/);
    const gVal = parseDecimal(sodioGMatch);
    if (gVal !== null && gVal < 20) {
      sodio = Math.round(gVal * 1000);
    }
  }

  const azucares = parseDecimal(
    norm.match(/azucares(?:\s+totales)?\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*g/)
  );
  const carbohidratos = parseDecimal(
    norm.match(/(?:carbohidratos|hidratos\s+de\s+carbono)\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*g/)
  );
  const fibra = parseDecimal(
    norm.match(/fibra(?:\s+alimentaria)?\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*g/)
  );
  const grasasSat = parseDecimal(
    norm.match(/grasas?\s+saturadas?\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*g/)
  );
  const calorias = parseDecimal(
    norm.match(/(?:valor\s+energetico|energia|calorias)\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*kcal/)
  );
  const porcion = parseDecimal(
    norm.match(/porcion\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*(?:g|ml)\b/)
  );

  const sellos = new Set<SelloLey27642>();
  if (norm.includes('exceso en sodio')) sellos.add('EXCESO_SODIO');
  if (norm.includes('exceso en azucares')) sellos.add('EXCESO_AZUCARES');
  if (norm.includes('exceso en grasas saturadas')) sellos.add('EXCESO_GRASAS_SATURADAS');
  if (norm.includes('exceso en grasas totales')) sellos.add('EXCESO_GRASAS_TOTALES');
  if (norm.includes('exceso en calorias')) sellos.add('EXCESO_CALORIAS');
  if (norm.includes('contiene edulcorantes')) sellos.add('CONTIENE_EDULCORANTES');
  if (norm.includes('contiene cafeina')) sellos.add('CONTIENE_CAFEINA');

  let ingredientes = '';
  const ingIdx = norm.indexOf('ingredientes');
  if (ingIdx !== -1) {
    ingredientes = rawText.slice(ingIdx).trim().slice(0, 1200);
  } else {
    ingredientes = rawText.trim().slice(0, 800);
  }

  return {
    sodio_mg_100g: sodio,
    azucares_g_100g: azucares,
    carbohidratos_g_100g: carbohidratos,
    fibra_g_100g: fibra,
    grasas_saturadas_g_100g: grasasSat,
    calorias_kcal_100g: calorias,
    porcion_gramos: porcion,
    sellos_ley_27642: Array.from(sellos),
    ingredientes_texto: ingredientes
  };
}
