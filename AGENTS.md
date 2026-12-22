# Semáforo de Alimentos AR — Proyecto Antigravity

> Archivo maestro de instrucciones para Google Antigravity (`AGENTS.md`).
> Se carga automáticamente en cada sesión dentro de este workspace.

## 1. Objetivo del proyecto
Construir una aplicación web/móvil orientada a **personas mayores en Argentina** que permita saber de forma clara y sencilla si un alimento conviene o no según sus condiciones de salud (**hipotiroidismo, hipertensión, diabetes**, entre otras), escaneando el **código de barras**, una **foto del envase/tabla nutricional** o los **sellos negros (Ley N.° 27.642)**.

El producto **prioriza la sugerencia práctica en lenguaje simple por encima de los valores numéricos** y funciona **sin registro ni datos personales**: al iniciar, la persona elige de forma **anónima** sus condiciones en su propio dispositivo.

## 2. Repositorios base recomendados
1. **Base funcional (escáner + OCR + multi-condición):**
   - [priyamjyotsna/ScanSafe](https://github.com/priyamjyotsna/ScanSafe) (Next.js, React, Tailwind, Prisma/PostgreSQL, ZXing-js) — Flujo de código de barras + OCR de ingredientes + veredicto en 3 niveles.
2. **Base de datos de alimentos (Argentina):**
   - [openfoodfacts/openfoodfacts-python](https://github.com/openfoodfacts/openfoodfacts-python) (Python, MIT) — SDK oficial para [ar.openfoodfacts.org](https://ar.openfoodfacts.org/development) (sin API key para lectura; licencia de datos ODbL).
   - [openfoodfacts/smooth-app](https://github.com/openfoodfacts/smooth-app) (Flutter/Dart, Apache-2.0) — Referencia si se opta por app móvil nativa Android/iOS.
3. **Referencia local / OCR de tickets:**
   - [OpenDataCordoba/precios_claros](https://github.com/OpenDataCordoba/precios_claros) (Python/Scrapy) — Referencia para mapear marcas y códigos de barras de supermercados argentinos.
   - [akshita-gandra/barcode-recall-scanner](https://github.com/akshita-gandra/barcode-recall-scanner) (FastAPI + React + PostgreSQL) — Referencia para backend en Python y lectura de tickets de compra.

## 3. Flujo de usuario obligatorio
1. **Pantalla inicial — Perfil anónimo (sin cuenta, sin correo, sin DNI):**
   - Botones grandes con checkboxes simples: *Hipertensión (presión alta)*, *Diabetes / azúcar alta*, *Hipotiroidismo*, *Colesterol alto* (opcional futuro), *Celiaquía / sin TACC* (opcional futuro) y *No tengo condiciones / solo quiero cuidarme*.
   - Opción simple para indicar si toma **levotiroxina** (para mostrar recordatorio de horario frente a soja/fibra/calcio/hierro si aplica).
   - Guardado **100% local en el dispositivo** (`localStorage` / IndexedDB) con botón visible **"Cambiar mis condiciones"** y **"Borrar mis datos locales"**.
2. **Escaneo:** Código de barras, foto de tabla/ingredientes o foto de sellos negros (Ley N.° 27.642).
3. **Resultado simple:** Semáforo grande (`PODÉS CONSUMIRLO` / `CON MODERACIÓN` / `MEJOR EVITARLO` / `FALTA INFORMACIÓN`) + 1 frase cotidiana + sugerencia/alternativa + botón desplegable *"Ver detalles de la etiqueta"*.

## 4. Skills del proyecto (en `.agents/skills/`)
- `@.agents/skills/perfil-anonimo/SKILL.md` — Presentación anónima, selección de condiciones y privacidad local-first.
- `@.agents/skills/escanear-y-clasificar/SKILL.md` — Flujo de escaneo (código de barras, foto o sellos negros) y respuesta visual simple.
- `@.agents/skills/reglas-condiciones-ar/SKILL.md` — Evaluación combinada de hipotiroidismo, hipertensión y diabetes.
- `@.agents/skills/ingesta-productos-ar/SKILL.md` — Búsqueda en Open Food Facts Argentina, caché local en SQLite/PostgreSQL y carga asistida por foto.

Reglas editables base en `@docs/reglas_nutricionales_base.md`.

## 5. Límites sanitarios y privacidad (obligatorios)
1. **Privacidad desde el diseño:** No pedir nombre real, correo, teléfono, obra social ni documento. Las condiciones de salud no deben enviarse a servidores de terceros salvo lo mínimo indispensable en una consulta anónima de evaluación (preferentemente evaluar las reglas de forma determinista en local o backend propio).
2. **No reemplazar al médico ni al nutricionista:** Mostrar siempre un aviso claro indicando que es una guía informativa basada en la etiqueta del envase.
3. **Sin invención de datos:** Si un nutriente crítico no figura en la base ni en la foto, marcar el dato como **faltante** y pedir foto clara antes de dar un "verde".
4. **Reglas revisables:** Todos los umbrales en `docs/reglas_nutricionales_base.md` deben quedar en formato editable para validación profesional.
5. **Sin claves en Git:** Usar variables de entorno o `~/.gemini/config/mcp_config.json`.
