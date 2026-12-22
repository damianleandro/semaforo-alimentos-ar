# Reglas nutricionales base (editable — requiere validación profesional)

> **Aviso importante:** Estos criterios son una plantilla inicial orientativa basada en lectura de etiquetas y sellos de la Ley N.° 27.642 en Argentina. **Deben ser revisados y ajustados por un médico o licenciado en nutrición antes de salir a producción.**

## 1. Hipertensión (presión alta)
- **Nutriente clave:** Sodio (`sodio_mg_100g` y sello negro *"Exceso en sodio"*).
- **Reglas base:**
  - 🔴 **Mejor evitarlo:** Sello *"Exceso en sodio"*, o sodio alto (ej. referencia editable: ≥ 400–600 mg / 100 g según categoría de alimento), o ingredientes principales con sal agregada intensa / caldos / conservantes sódicos concentrados.
  - 🟡 **Con moderación:** Sodio intermedio (ej. referencia editable: 120–399 mg / 100 g).
  - 🟢 **Podés consumirlo:** Bajo en sodio (ej. ≤ 120 mg / 100 g) y sin sello de exceso en sodio.
- **Sugerencia tipo:** *"Tiene bastante sal; puede subirte la presión. Probá elegir una opción 'sin sal agregada'."*

## 2. Diabetes / azúcar alta
- **Nutrientes clave:** Azúcares totales/agregados, carbohidratos, fibra y sello negro *"Exceso en azúcares"*.
- **Reglas base:**
  - 🔴 **Mejor evitarlo:** Sello *"Exceso en azúcares"*, o azúcares agregados/libres altos (ej. bebidas azucaradas, golosinas, panificados dulces refinados).
  - 🟡 **Con moderación:** Contiene carbohidratos refinados sin azúcar agregada elevada, o sello *"Exceso en calorías / grasas"* que requiere cuidar la porción.
  - 🟢 **Podés consumirlo:** Bajo en azúcares, sin sello de exceso en azúcares y buen aporte de fibra/proteína.
- **Sugerencia tipo:** *"Aporta bastante azúcar rápida. Conviene acompañarlo con fibra o elegir una opción sin azúcar agregada."*

## 3. Hipotiroidismo (y recordatorio opcional con levotiroxina)
- **Ingredientes y notas clave:** Soja/derivados concentrados, exceso de fibra suplementada, calcio/hierro fortificado en dosis altas, ultraprocesados altos en calorías/sodio y (según indicación médica) sal yodada vs. restricciones de hipertensión.
- **Reglas base:**
  - 🟡 **Con moderación / Atención horario:** Si la persona indicó `toma_levotiroxina: true` y el producto tiene **soja, salvado/fibra concentrada, calcio o hierro fortificado**, no prohibir el alimento, sino mostrar una nota simple: *"Si tomás la pastilla de la tiroides, dejá pasar al menos unas horas (según te indicó tu médico) antes de comer este producto."*
  - 🔴 **Mejor evitarlo:** Solo cuando exista indicación específica configurada o en combinación con alertas rojas de otra condición (ej. hipertensión/diabetes).
  - 🟢 **Podés consumirlo:** Sin interferencias ni alertas críticas para la condición.

## 4. Dato faltante
- Si no figuran sodio, azúcares o ingredientes necesarios para evaluar las condiciones elegidas por el usuario, devolver **`FALTA INFORMACIÓN`** y pedir una foto clara de la tabla nutricional.
