---
name: escanear-y-clasificar
description: Procesa un código de barras, foto de etiqueta nutricional o foto de sellos negros (Ley 27.642) y devuelve un veredicto sencillo orientado a personas mayores.
---

# Skill: Escaneo y clasificación visual simple

## Orden de prioridad de lectura
1. **Código de barras (EAN-13 / UPC):** Consultar primero la base local; si no está, consultar Open Food Facts Argentina.
2. **Foto de tabla nutricional e ingredientes (OCR):** Usar cuando el producto no exista en la base o esté incompleto.
3. **Detección de sellos negros (Ley N.° 27.642):** Detectar octógonos como *Exceso en sodio*, *Exceso en azúcares*, *Exceso en grasas saturadas*, *Exceso en grasas totales*, *Exceso en calorías* y leyendas de *edulcorantes* o *cafeína*.

## Formato obligatorio de respuesta para el usuario mayor
1. **Semáforo grande:** `PODÉS CONSUMIRLO` (verde) | `CON MODERACIÓN` (amarillo) | `MEJOR EVITARLO` (rojo) | `FALTA INFORMACIÓN` (gris).
2. **Explicación en 1 frase cotidiana** (sin tecnicismos).
3. **Sugerencia concreta:** Cómo consumirlo mejor o qué alternativa buscar en la góndola.
4. *(Opcional, desplegable)* **Ver detalles de la etiqueta** (valores exactos por porción y sellos detectados).
