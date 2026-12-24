export type ConditionId =
  | 'hipertension'
  | 'diabetes'
  | 'hipotiroidismo'
  | 'celiaquia'
  | 'colesterol'
  | 'general';

export type LevotiroxinaOption = 'si' | 'no' | 'no_responder';

export interface LocalProfile {
  condiciones: ConditionId[];
  toma_levotiroxina: boolean;
  levotiroxina_opcion: LevotiroxinaOption;
  actualizado: string;
}

export type SelloLey27642 =
  | 'EXCESO_SODIO'
  | 'EXCESO_AZUCARES'
  | 'EXCESO_GRASAS_SATURADAS'
  | 'EXCESO_GRASAS_TOTALES'
  | 'EXCESO_CALORIAS'
  | 'CONTIENE_EDULCORANTES'
  | 'CONTIENE_CAFEINA';

export type ProductSource =
  | 'openfoodfacts'
  | 'openfoodfacts_world'
  | 'openfoodfacts_bulk'
  | 'jumbo_vtex'
  | 'carrefour_vtex'
  | 'sepa_precios_claros'
  | 'catalogo_externo'
  | 'catalogo_ar'
  | 'foto_ocr'
  | 'manual';

export interface PriceOffer {
  cadena: string;
  precio_ars: number;
  precio_lista_ars?: number | null;
  fecha: string;
  fuente: string;
}

export interface PriceReference {
  precio_ars: number;
  min_ars: number;
  max_ars: number;
  cadena: string;
  fecha: string;
  fuente: string;
  ofertas?: PriceOffer[];
}

export interface ProductData {
  codigo_barras: string;
  nombre_producto: string;
  marca: string;
  categoria?: string;
  cantidad?: string;
  imagen_url?: string;
  porcion_gramos?: number | null;
  sodio_mg_100g?: number | null;
  azucares_g_100g?: number | null;
  carbohidratos_g_100g?: number | null;
  fibra_g_100g?: number | null;
  grasas_saturadas_g_100g?: number | null;
  calorias_kcal_100g?: number | null;
  ingredientes_texto?: string;
  alergenos_tags?: string[];
  condiciones_alimentarias?: string[];
  countries_tags?: string[];
  sellos_ley_27642: SelloLey27642[];
  fuente: ProductSource;
  fuentes_secundarias?: string[];
  search_tokens?: string[];
  estado_nutricion?: 'ok' | 'faltante' | 'cuarentena_porcion' | 'outlier_descartado';
  estado_revision?: 'verificado' | 'pendiente_revision';
  fecha_actualizacion?: string;
  precio_referencia?: PriceReference | null;
}

export interface LabelPrefill {
  barcode?: string;
  nombre?: string;
  marca?: string;
}

export type TrafficLightLevel = 'verde' | 'amarillo' | 'rojo' | 'gris';

export interface ConditionEvaluation {
  condition: ConditionId;
  conditionLabel: string;
  level: TrafficLightLevel;
  reason: string;
  suggestion: string;
  missingFields?: string[];
  levothyroxineNote?: string;
}

export interface VerdictResult {
  level: TrafficLightLevel;
  headline: 'PODÉS CONSUMIRLO' | 'CON MODERACIÓN' | 'MEJOR EVITARLO' | 'FALTA INFORMACIÓN';
  summarySentence: string;
  practicalSuggestion: string;
  levothyroxineAlert?: string;
  missingDataFields: string[];
  breakdown: ConditionEvaluation[];
}

export type FeedbackCategory =
  | 'usabilidad'
  | 'producto'
  | 'regla_nutricional'
  | 'sugerencia';

export interface FeedbackItem {
  id: string;
  ownerId: string;
  authorName: string;
  category: FeedbackCategory;
  rating: number;
  message: string;
  barcodeRef?: string;
  isPublic: boolean;
  createdAt: string;
}

export const GITHUB_REPO_URL = 'https://github.com/damianleandro/semaforo-alimentos-ar';

export const SELLO_LABELS: Record<SelloLey27642, { short: string; full: string; isLegend?: boolean }> = {
  EXCESO_SODIO: { short: 'EXCESO EN SODIO', full: 'Exceso en sodio' },
  EXCESO_AZUCARES: { short: 'EXCESO EN AZÚCARES', full: 'Exceso en azúcares' },
  EXCESO_GRASAS_SATURADAS: { short: 'EXCESO EN GRASAS SATURADAS', full: 'Exceso en grasas saturadas' },
  EXCESO_GRASAS_TOTALES: { short: 'EXCESO EN GRASAS TOTALES', full: 'Exceso en grasas totales' },
  EXCESO_CALORIAS: { short: 'EXCESO EN CALORÍAS', full: 'Exceso en calorías' },
  CONTIENE_EDULCORANTES: {
    short: 'CONTIENE EDULCORANTES',
    full: 'Contiene edulcorantes, no recomendable en niños/as',
    isLegend: true
  },
  CONTIENE_CAFEINA: {
    short: 'CONTIENE CAFEÍNA',
    full: 'Contiene cafeína, evitar en niños/as',
    isLegend: true
  }
};

export const CONDITION_META: Record<
  ConditionId,
  { label: string; shortLabel: string; hint: string }
> = {
  hipertension: {
    label: 'Presión alta (hipertensión)',
    shortLabel: 'Presión alta',
    hint: 'Revisamos la sal, el sodio y el sello de exceso en sodio.'
  },
  diabetes: {
    label: 'Diabetes / azúcar alta',
    shortLabel: 'Diabetes',
    hint: 'Revisamos azúcares, carbohidratos refinados y fibra.'
  },
  hipotiroidismo: {
    label: 'Hipotiroidismo',
    shortLabel: 'Hipotiroidismo',
    hint: 'Avisamos si hay soja, salvado/fibra, calcio o hierro cerca de la pastilla.'
  },
  celiaquia: {
    label: 'Celiaquía / sin gluten (Sin TACC)',
    shortLabel: 'Sin TACC',
    hint: 'Buscamos trigo, avena, cebada, centeno o sello libre de gluten.'
  },
  colesterol: {
    label: 'Colesterol / triglicéridos altos',
    shortLabel: 'Colesterol',
    hint: 'Revisamos grasas saturadas, grasas trans y sellos de grasas.'
  },
  general: {
    label: 'Solo quiero comer más saludable',
    shortLabel: 'Cuidado general',
    hint: 'Usamos los sellos negros de la Ley N.° 27.642 como guía rápida.'
  }
};
