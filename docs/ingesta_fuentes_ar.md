# Ingesta Multi-Fuente y Calidad de Datos — Semáforo de Alimentos AR

Este documento describe la arquitectura de expansión del catálogo `/products/{codigo_barras}` en Firestore Enterprise (`omega-outcome-wskhn` / `semaforo-ar-db`), las licencias y atribuciones obligatorias, las reglas de respeto a APIs públicas y los resguardos de integridad nutricional (cero fabricación).

## 1. Identificación (`User-Agent`) y Privacidad
- Todas las consultas HTTP desde el backend (`server.js`) y scripts de ingesta utilizan:
  ```
  User-Agent: SemaforoAlimentosAR/1.2 (+https://github.com/damianleandro/semaforo-alimentos-ar)
  ```
- **Privacidad absoluta**: Las condiciones de salud seleccionadas por el usuario (hipertensión, diabetes, hipotiroidismo, celiaquía, colesterol) se almacenan exclusivamente en `localStorage` en el dispositivo y **nunca** se envían en búsquedas, llamadas a APIs externas ni escrituras a Firestore.

## 2. Fuentes de Datos y Licencias

### Nivel 1 — Datos Abiertos (Backbone)
1. **Open Food Facts — Bulk CSV & Deltas Diarios** (`openfoodfacts_bulk`)
   - Bulk CSV: `https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz` (~1,58 GB). Filtrado localmente por `countries_tags` con `en:argentina` o EAN-13 `779` válido según GS1.
   - Deltas diarios: `https://static.openfoodfacts.org/data/delta/index.txt` (actualizaciones incrementales).
   - Licencia: **ODbL / DbCL** (imágenes: CC BY-SA). Requiere atribución visible en la app (*Open Food Facts*).
2. **Precios Claros — Base SEPA** (`sepa_precios_claros`)
   - CKAN: `https://datos.produccion.gob.ar/api/3/action/package_show?id=sepa-precios` (ZIPs diarios con `productos.csv`).
   - Aporta índice maestro oficial argentino de EAN-13, nombre comercial, marca y presentación. **No contiene tabla nutricional ni ingredientes.**
   - Licencia: **CC BY 4.0**. Requiere atribución visible en la app (*Precios Claros — Base SEPA*).

### Nivel 2 — Enriquecimiento Comercial Respetuoso (Throttled)
3. **Jumbo AR VTEX Catalog API** (`jumbo_vtex`)
   - Catálogo compartido Cencosud (`robots.txt` permite `/api/catalog_system/`). Paginación limitada a `_from <= 2500` (se recorre recursivamente por subcategorías) con ritmo pausado (1–2 req/s).
   - Aporta EAN-13, nombre, marca, categorías, `Ingredientes`, `Trazas` y `Condiciones Alimentarias`.
   - **Nota sobre `Sellos`**: el campo `Sellos` de Jumbo contiene certificaciones dietarias (`Sin TACC`, `Libre de Maní`, `Libre de Lactosa`), **nunca** octógonos de la Ley N.° 27.642. Nunca se mapean a `sellos_ley_27642`.
   - **Cuarentena obligatoria de `Tabla Nutricional` (riesgo clínico crítico)**: en auditorías de productos de *Almacén* se observó que ~75% de los registros almacenan valores **por porción** dentro de campos `*_value` (pensados para 100 g/ml) y luego los vuelven a multiplicar por `porcion/100`. Ejemplo: azúcar con `sugars_value=5` y caldo con `sodium_value=228`.
     - Por política de **cero fabricación**, la tabla nutricional de Jumbo **solo** se acepta si supera controles estrictos de consistencia Atwater (`4·carb + 4·prot + 9·fat` vs. kcal), razón de porción y plausibilidad por categoría. Ante la menor duda, se marca `estado_nutricion: "cuarentena_porcion"` y los nutrientes quedan en `null` (nunca se reescala ni inventa).
4. **Carrefour AR VTEX Catalog API** (`carrefour_vtex`)
   - Enriquecimiento secundario de EAN-13, nombre, marca y etiquetas `Sin gluten` (`Saludables` / `Cucardas`). No contiene tabla nutricional ni ingredientes en las muestras relevadas.

### Nivel 3 — Respaldo en Vivo (`server.js`) y Aportes OCR
5. **Open Food Facts API v3** (`openfoodfacts`, `openfoodfacts_world`)
   - Consulta puntual por código de barras en `ar.openfoodfacts.org/api/v3/product/{code}.json` y luego `world.openfoodfacts.org/api/v3/product/{code}.json` (soporta respuestas v3 `status: "success"` y v2 `status: 1`).
   - Límite público: **≤15 req/min/IP**. El backend aplica caché negativa en memoria (10 min, máx. 500 claves) para 404 confirmados y **no** reintenta ni cachea errores transitorios (`429`/`5xx`).
6. **Search-a-licious** (`search.openfoodfacts.org/search`)
   - Reemplaza a `cgi/search.pl` / `/api/v2/search` (actualmente HTTP 503 sin sesión).
   - Se utiliza **solo** cuando Firestore devuelve `< 10` coincidencias por `search_tokens`, con filtro `countries:"en:argentina"`, sanitización de caracteres especiales Lucene, timeout de 4,5 s y caché TTL en memoria (5 min, máx. 200 claves).
7. **Open Products Facts & UPCitemdb** (`catalogo_externo`)
   - Respaldo de nombre/marca cuando faltan datos nutricionales (UPCitemdb trial: 100 req/día/IP). Nunca se guarda como `verificado` ni con valores nutricionales inventados.
8. **Aporte comunitario con foto / OCR** (`foto_ocr`, `manual`)
   - Procesamiento de imagen local en el dispositivo (la foto nunca se sube a servidores). Todo aporte nuevo o enriquecido desde el cliente se guarda con `estado_revision: "pendiente_revision"` y registro de auditoría en `/product_reports`.

## 3. Normalización Compartida (`lib/product-normalizer.mjs`)
- **Validación GS1**: dígito verificador módulo 10 para EAN-8, UPC-12, EAN-13 y GTIN-14 (`validateGtinCheckDigit`).
- **Búsqueda escalable**: `search_tokens` (máx. 32 tokens únicos, minúsculas, sin tildes, sin stopwords triviales, máx. 32 chars c/u) indexados en Firestore con `array-contains` sobre el token más selectivo (máx. 50 lecturas por búsqueda).
- **Sellos Ley N.° 27.642 (`extractSellosLey27642`)**: reconoce tanto variantes con `-en-` (`es:exceso-en-azucares`) como sin `-en-` (`es:exceso-azucares`, `es:exceso-sodio`), equivalentes en inglés y leyendas precautorias (`contiene cafeina`, `contiene edulcorantes`) sin tildes ni distinción de mayúsculas.
- **Unidades y rangos (`clampNutrient`)**:
  - OFF `sodium_100g` (g) → `× 1000` (mg); fallback `salt_100g × 400` (mg).
  - OFF `energy-kj_100g` → `÷ 4.184` (kcal) si falta `energy-kcal_100g`.
  - Valores negativos, no finitos o fuera de rango (`sodio > 50000 mg`, macros `> 100 g`, kcal `> 950`, porción fuera de `1..2000 g`) pasan a `null`.
  - Resguardo por categoría: quesos, lácteos, yogures, leches, gaseosas, bebidas, jugos, panes, galletitas, dulces o aceites con `sodio_mg_100g > 5000` se descartan (`null`) para cuarentenar errores de carga (ej. `Finlandia +Livx` con `19000 mg`), manteniendo exentos caldos, sopas, sal y condimentos.
- **Estado de revisión conservador**: cualquier producto sin nombre válido (`"Producto sin nombre"`), con los tres nutrientes críticos (`sodio`, `azúcares`, `grasas saturadas`) en `null`, o con algún outlier descartado recibe `estado_revision: "pendiente_revision"`. Si no tiene ni nombre válido ni datos reales, se descarta antes de persistir en Firestore.

## 4. Higiene de Repositorio y Despliegue
- Los artefactos de ingesta masiva viven **fuera del repositorio** en `/home/antigravity/.cache/semaforo_staging/`.
- `.gitignore` y `.gcloudignore` excluyen `scripts/`, `data/staging/`, `*.jsonl`, `*.parquet`, `*.csv.gz`, `.agents/teamwork/` y `tests/`.
- `lib/` **se mantiene desplegado** en Cloud Run porque `server.js` importa `./lib/product-normalizer.mjs` en tiempo de ejecución.
- `data/productos_ar_base.json` permanece compacto (12 productos curados de referencia); la carga masiva se ejecuta offline mediante REST v1 en lotes ≤400 ops respetando la cuota Starter Tier compartida de Firestore.
