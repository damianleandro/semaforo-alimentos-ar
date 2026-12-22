---
name: ingesta-productos-ar
description: Gestiona la consulta y almacenamiento local de productos alimenticios argentinos usando Open Food Facts Argentina primero, OCR como respaldo y mapeo opcional con Precios Claros.
---

# Skill: Ingesta y almacenamiento de productos de Argentina

## Estrategia recomendada (evitar scraping frágil)
1. **Primera fuente — Open Food Facts Argentina (`openfoodfacts-python`):**
   - Consultar por código de barras (EAN-13 argentino suele comenzar con `779`) usando el SDK oficial (`User-Agent` propio obligatorio).
   - Guardar en base local (SQLite o PostgreSQL) para velocidad, funcionamiento offline parcial y control de calidad.
2. **Segunda fuente — Foto de etiqueta (respaldo crowdsourced):**
   - Si el código no está cargado o faltan `sodium_100g`, `sugars_100g` o `ingredients_text`, pedir foto de la **tabla nutricional** y los **sellos negros**.
   - Extraer texto y guardarlo marcado como `pendiente_revision` hasta validar coherencia (ej. que el sodio esté en mg y no confundido con sal).
3. **Tercera fuente opcional — Catálogo de referencia (`Precios Claros`):**
   - Usar únicamente para enriquecer nombres comerciales, marcas y códigos de barras vigentes en cadenas argentinas, respetando límites de consulta y términos del portal.

## Campos mínimos a almacenar por producto
- `codigo_barras` (EAN-13)
- `nombre_producto`, `marca`, `categoria`
- `porcion_gramos`
- `sodio_mg_100g`, `azucares_g_100g`, `carbohidratos_g_100g`, `fibra_g_100g`, `grasas_saturadas_g_100g`
- `ingredientes_texto`
- `sellos_ley_27642` (lista de octógonos/leyendas detectadas)
- `fuente` (`openfoodfacts` | `foto_ocr` | `manual`) y `fecha_actualizacion`
