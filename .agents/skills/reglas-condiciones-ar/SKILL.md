---
name: reglas-condiciones-ar
description: Evalúa un alimento combinando las condiciones seleccionadas en el perfil anónimo (hipotiroidismo, hipertensión, diabetes) y redacta una sugerencia simple en español rioplatense.
---

# Skill: Evaluación combinada por condición (Argentina)

## Regla de combinación (la más estricta gana)
Si la persona marcó varias condiciones (por ejemplo, hipertensión + diabetes), evaluar cada una por separado y asignar como resultado final el **nivel más restrictivo**:
- Si alguna da `ROJO` → resultado final **`MEJOR EVITARLO`**.
- Si ninguna da `ROJO` y alguna da `AMARILLO` → resultado final **`CON MODERACIÓN`**.
- Si falta un dato clave para alguna condición elegida → resultado final **`FALTA INFORMACIÓN`** (nunca asumir "verde").
- Solo si todas pasan bien → **`PODÉS CONSUMIRLO`**.

## Prioridad de comunicación
1. Primero el **veredicto** y **por qué** en una sola frase cotidiana.
2. Segundo la **alternativa o consejo práctico** (ej. *"Buscá la versión sin sal agregada"* o *"Separalo de la pastilla de la tiroides"*).
3. Recién al final (oculto tras botón opcional) los gramos o miligramos de la tabla.

Consultar los umbrales y reglas editables en `@docs/reglas_nutricionales_base.md`.
