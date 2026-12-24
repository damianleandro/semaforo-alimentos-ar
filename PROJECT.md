# Project: Semáforo de Alimentos AR — Database Expansion & Multi-Source Pipeline

**Updated**: 2026-12-23T21:27Z  
**Goal**: Substantially expand the Argentine food catalog (`omega-outcome-wskhn` / `semaforo-ar-db` `/products`) from 26 live docs (12 curated base) using broad authoritative public databases and compliant retail scraping, while fixing backend search/normalization blockers and preserving strict zero-fabrication, privacy, schema, and Starter Tier constraints.

## Architecture
- **Offline / Batch ETL Pipeline (`scripts/` → `/home/antigravity/.cache/semaforo_staging/`)**
  - Staging lives strictly outside the repo at `/home/antigravity/.cache/semaforo_staging/` to keep Git and Cloud Run source tarballs compact.
  - **Tier 1 Open Data**:
    - Open Food Facts daily bulk CSV (`en.openfoodfacts.org.products.csv.gz`, 1.58 GB, ODbL/DbCL) filtered to `en:argentina` or valid GS1 `779` EAN-13.
    - Open Food Facts daily deltas (`static.openfoodfacts.org/data/delta/index.txt`) enriching `product_name_es`, `ingredients_text_es`, `labels_tags`.
    - SEPA / Precios Claros daily ZIP (`datos.produccion.gob.ar`, CC BY 4.0) as authoritative AR EAN-13/name/brand/presentation master index (no nutrition).
  - **Tier 2 Compliant Retail Enrichment**:
    - Jumbo AR VTEX Catalog API (shared Cencosud catalog; `robots.txt` allows; throttled 1–2 req/s; recursive subcategory split for `_from <= 2500`) for EAN-13, names, brands, categories, `Ingredientes`, `Trazas`, `Condiciones Alimentarias`. **`Tabla Nutricional` strictly quarantined behind Atwater + portion-ratio + category-plausibility checks** (75% sampled Almacén items store per-portion values inside `*_value`!).
    - Carrefour AR VTEX Catalog API (throttled; `Almacén`/food categories) for EAN-13, names, brands, `Saludables`/`Cucardas` (`Sin gluten`).
  - **Merge & Upload (`M4`)**:
    - `scripts/build_catalog.py`: deduplicates by GS1-validated GTIN, merges highest-trust non-null fields, computes `search_tokens`, validates nutrient bounds & sellos, emits final catalog JSONL + audit report.
    - `scripts/upload_firestore.mjs`: uploads via Firestore REST v1 (`CLOUDSDK_AUTH_ACCESS_TOKEN_FILE` re-read per batch, `X-Goog-User-Project: omega-outcome-wskhn`, never logged), idempotent diffing, ≤400 ops/batch, Starter Tier quota protection (`freeTierLimited: true`, shared with `oficina-ia-pyme-db`).
- **Backend & Web App (`server.js`, `lib/product-normalizer.mjs`, `src/`)**
  - `server.js` uses `search_tokens` `array-contains` Firestore queries (replacing `.limit(80)`), replaces HTTP 503 `cgi/search.pl` with `search.openfoodfacts.org/search` (Search-a-licious), upgrades single-barcode lookup to OFF `v3` (`status === 'success'`), adds unit/range clamping & conservative `estado_revision`, fixes `extractSellosLey27642` for `es:exceso-*` (without `-en-`), and chunks `ensureBaseCatalogSeeded()`.
  - `src/` keeps health conditions 100% local (`localStorage`), fixes `evalCeliaquia` (`"sin trigo"` false positive) and `evalGeneral` empty manual bug, and displays mandatory ODbL (Open Food Facts) + CC BY 4.0 (SEPA / Precios Claros) attributions.

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Schema alignment | Align `firebase-blueprint.json`, `firestore.rules` comments, `src/types.ts`, `server.js` (`imagen_url`, expanded `fuente`, nullable numbers, `search_tokens`, `alergenos_tags`, `cantidad`, string length caps) | M1 | survey (repo) |
| 2 | Shared normalizer & validators | `lib/product-normalizer.mjs`: GS1 EAN-8/12/13/14 check digit, accent-stripped `search_tokens`, OFF `v3`/`v2` parser, `es:exceso-*` + legend sellos parser, unit conversions (`sodium_100g`/`salt_100g`, `kJ`/`kcal`), range/category outlier guards, conservative `estado_revision` | M1 | survey (repo, spec) |
| 3 | Scalable Firestore search & cascade | Replace `.limit(80)` with `search_tokens` `array-contains` + multi-token filter; replace HTTP 503 `cgi/search.pl` with Search-a-licious fallback + caching; upgrade live barcode lookup to OFF `v3`; fix `ensureBaseCatalogSeeded()` chunked batching; fix `/api/products/contribute` verification semantics | M1 | survey (repo, infra, spec) |
| 4 | Evaluator & attribution fixes | Fix `evalCeliaquia` negation handling (`"sin trigo"`), `evalGeneral` empty manual record, show `calorias_kcal_100g` (if convenient in VerdictCard/LabelAnalyzer), display ODbL & CC BY 4.0 attribution | M1 | survey (repo, spec) |
| 5 | Tooling hygiene & unit tests | Update `.gitignore`/`.gcloudignore` (exclude `data/staging/`, `scripts/`, `.agents/teamwork/`, dumps), add `node --test` tests for normalizer & server endpoints | M1 | survey (repo, infra) |
| 6 | OFF Bulk CSV ingestion | Stream `en.openfoodfacts.org.products.csv.gz` (1.58 GB) filtering `en:argentina` or valid GS1 `779` EAN-13; extract real nutrients, ingredients, allergens, sellos, image URLs | M2 | survey (spec, infra) |
| 7 | OFF Daily Deltas sync | Fetch `static.openfoodfacts.org/data/delta/index.txt` daily JSONL files, filter AR/`779`, extract `product_name_es`, `ingredients_text_es`, `labels_tags` | M2 | survey (spec) |
| 8 | SEPA / Precios Claros ingestion | Fetch daily ZIP from `datos.produccion.gob.ar` (CC BY 4.0), extract authoritative AR EAN-13/name/brand/presentation index (no nutrition invented) | M2 | survey (spec) |
| 9 | Jumbo AR VTEX compliant scraper | Polite throttled recursive walk of food categories (`_from <= 2500` split); `ast.literal_eval()` safe parsing; extract `Ingredientes`, `Trazas`, `Condiciones Alimentarias`; **strict Atwater + portion-ratio + category quarantine** for `Tabla Nutricional` | M3 | survey (spec) |
| 10 | Carrefour AR VTEX compliant scraper | Polite throttled walk of core food categories for EAN-13, name, brand, `Sin gluten` (`Saludables`/`Cucardas`) | M3 | survey (spec) |
| 11 | Multi-source merge & quality gate | `scripts/build_catalog.py` merges M2 + M3 outputs, deduplicates by GTIN, enforces zero-fabrication & quality scoring, builds `search_tokens`, generates audit report | M4 | survey (spec, repo) |
| 12 | Firestore Enterprise sync & cleanup | `scripts/upload_firestore.mjs` REST v1 idempotent batch upload within Starter Tier daily quota + fix/overwrite bad live docs (`Producto sin nombre`, `7790742324108` `sodio_mg_100g: 19000`) | M4 | survey (infra) |
| 13 | Build, Cloud Run deploy & live verification | `vite build`, deploy `semaforo-alimentos-ar` (`europe-west2`, Starter Tier flags), verify `https://sem-ar.cloud.run` APIs and catalog counts | M4 | survey (infra) |
| 14 | Independent verification wave | 2 Reviewers + 2 Challengers + 1 Forensic Auditor verifying code, data provenance, zero fabrication, privacy, and live endpoints | V1 | project pattern |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Schema, Normalizer, Backend Search/Cascade & UI Attribution | `firebase-blueprint.json`, `firestore.rules` (comments), `lib/product-normalizer.mjs`, `server.js`, `src/*`, tests, `.gitignore`/`.gcloudignore` | none | DONE (`14/14` tests pass; `vite build` pending devDeps in M4) |
| M2 | Tier 1 Open-Data Ingestion (OFF Bulk + Deltas + SEPA) | `scripts/ingest_off_bulk.py`, `scripts/sync_off_deltas.py`, `scripts/ingest_sepa.py` → `/home/antigravity/.cache/semaforo_staging/` | none | DONE (92,297 unique GTINs: OFF 20,967 + deltas 529 + SEPA 78,889) |
| M3 | Tier 2 Retail Scraping (Jumbo AR + Carrefour AR VTEX) | `scripts/scrape_jumbo_vtex.py`, `scripts/scrape_carrefour_vtex.py` → `/home/antigravity/.cache/semaforo_staging/` | none | DONE (65,558 unique EANs: Jumbo 55,210 w/ 16,958 ing + 2,147 physics-proven ok / 10,793 quarantined; Carrefour 23,905) |
| M4 | Merge, Firestore Sync, Cleanup, Build & Cloud Run Deploy | `scripts/build_catalog.py`, `scripts/upload_firestore.mjs`, live Firestore upload, `vite build`, Cloud Run redeploy, live smoke checks | M1, M2, M3 | DONE (`76,906` merged, `12,408` live Firestore docs, revision `semaforo-alimentos-ar-00009-bdp`; `134`-doc V3 diff awaiting daily quota reset) |
| V1 | Verification Wave + Hardening Iterations (V1 → V2 → V3) | Full independent code, clinical safety, adversarial & forensic integrity audits across 3 waves | M4 | DONE (`reviewer_v3_final` APPROVE, `auditor_1`/`auditor_2`/`auditor_v3` CLEAN) |

## Interface Contracts

### Canonical Staging Product JSONL Record (M2/M3 → M4)
Each line of JSONL under `/home/antigravity/.cache/semaforo_staging/*.jsonl` uses UTF-8 JSON:
```json
{
  "codigo_barras": "7790895000430",
  "nombre_producto": "Coca-Cola Sabor Original",
  "marca": "Coca-Cola",
  "categoria": "Gaseosas",
  "cantidad": "500 ml",
  "imagen_url": "https://...",
  "porcion_gramos": 200,
  "sodio_mg_100g": 12,
  "azucares_g_100g": 15,
  "carbohidratos_g_100g": 15,
  "fibra_g_100g": null,
  "grasas_saturadas_g_100g": 0,
  "calorias_kcal_100g": 60,
  "ingredientes_texto": "...",
  "alergenos_tags": ["en:gluten"],
  "condiciones_alimentarias": ["sin_tacc"],
  "sellos_ley_27642": ["EXCESO_AZUCARES"],
  "fuente": "openfoodfacts_bulk | openfoodfacts | openfoodfacts_world | sepa_precios_claros | jumbo_vtex | carrefour_vtex | catalogo_ar | catalogo_externo | foto_ocr | manual",
  "fuentes_secundarias": ["sepa_precios_claros"],
  "estado_nutricion": "ok | faltante | cuarentena_porcion | outlier_descartado",
  "estado_revision": "verificado | pendiente_revision",
  "countries_tags": ["en:argentina"],
  "fecha_actualizacion": "2026-12-23"
}
```
Rules:
- `codigo_barras`: digits only, valid GS1 EAN-8/12/13/14 check digit (UPC-12 kept or normalized; preserve canonical 13-digit EAN if `779...`).
- Any missing/uncertain nutrient MUST be `null` (never `0` as placeholder!).
- Empty `ingredientes_texto` is `""`.
- `sellos_ley_27642` contains ONLY the 7 canonical strings: `EXCESO_SODIO`, `EXCESO_AZUCARES`, `EXCESO_GRASAS_SATURADAS`, `EXCESO_GRASAS_TOTALES`, `EXCESO_CALORIAS`, `CONTIENE_EDULCORANTES`, `CONTIENE_CAFEINA`.
- `jumbo_vtex` `Sellos` (dietary certs) go into `condiciones_alimentarias`, NEVER `sellos_ley_27642`.

### Firestore `/products/{codigo_barras}` Schema (M1 + M4 + `server.js`)
Adds backwards-compatible fields to existing docs:
- `imagen_url?: string`
- `cantidad?: string`
- `alergenos_tags?: string[]`
- `fuentes_secundarias?: string[]` (max 10 strings)
- `search_tokens?: string[]` (lowercase, accent-stripped, deduplicated words from `nombre_producto`, `marca`, `categoria`, `codigo_barras`, min len 2, max 32 tokens, each max 32 chars)
- Expanded `fuente` enum: `openfoodfacts | openfoodfacts_world | openfoodfacts_bulk | jumbo_vtex | carrefour_vtex | sepa_precios_claros | catalogo_externo | catalogo_ar | foto_ocr | manual`
- All numeric nutrition fields allow `number | null`.
- `firestore.rules` on `/products/{productId}` remains strictly `allow get, list: if true; allow create, update, delete: if false;`.

### `lib/product-normalizer.mjs` Exports (M1)
- `validateGtinCheckDigit(code: string): boolean`
- `normalizeBarcode(raw: string): string`
- `stripAccents(text: string): string`
- `tokenizeSearchText(text: string, maxTokens?: number): string[]`
- `buildSearchTokens(product: object): string[]`
- `extractSellosLey27642(product: object): string[]`
- `clampNutrient(field: string, value: number | null, category?: string): number | null`
- `normalizeOpenFoodFactsProduct(rawProduct: object, fallbackBarcode: string, fuente?: string): object | null`
- `normalizeProductForFirestore(product: object): object`

## Code Layout
- `/home/antigravity/semaforo-alimentos-ar/lib/product-normalizer.mjs` — Shared Node.js normalization/validation module
- `/home/antigravity/semaforo-alimentos-ar/server.js` — Express API + Firestore search/cascade + static SPA server
- `/home/antigravity/semaforo-alimentos-ar/scripts/` — Offline ingestion, scraping, merge, and Firestore REST upload scripts (excluded from Cloud Run deploy via `.gcloudignore`)
- `/home/antigravity/semaforo-alimentos-ar/tests/` — Node built-in test runner (`node --test`) unit/integration tests
- `/home/antigravity/semaforo-alimentos-ar/src/` — React 19 + Vite frontend
- `/home/antigravity/semaforo-alimentos-ar/docs/` — Specs and documentation
- `/home/antigravity/.cache/semaforo_staging/` — External scratch staging area (NEVER in git or Cloud Run tarball)

## Constraints
- Never fabricate nutritional data (`null` when missing or quarantined).
- Keep user health conditions 100% local on device.
- Custom `User-Agent`: `SemaforoAlimentosAR/1.2 (+https://github.com/damianleandro/semaforo-alimentos-ar)` (polite rate limits, honor `robots.txt`).
- Starter Tier Firestore (`omega-outcome-wskhn` / `semaforo-ar-db`, `freeTierLimited: true`, shared with `oficina-ia-pyme-db`): budget writes/reads/storage carefully; never run `gcloud services enable` or modify billing/IAM.
- Never print, log, or commit auth tokens (`CLOUDSDK_AUTH_ACCESS_TOKEN_FILE`).
