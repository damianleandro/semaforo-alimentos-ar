---
name: perfil-anonimo
description: Gestiona la pantalla inicial anónima donde la persona selecciona sus condiciones de salud en su propio dispositivo, sin crear cuenta ni compartir datos personales.
---

# Skill: Perfil anónimo inicial (local-first)

## Objetivo
Permitir que una persona mayor indique sus condiciones de salud **antes de escanear el primer producto**, en menos de 20 segundos, sin formularios complejos, sin contraseñas y sin entregar datos personales.

## Opciones de pantalla inicial
- Pregunta principal en letra grande: **"¿Qué cuidás en tu alimentación?"** *(podés marcar una o más opciones)*
- Tarjetas grandes táctiles (mínimo 56 px de alto):
  - `hipertension` — Presión alta (hipertensión)
  - `diabetes` — Diabetes / azúcar alta
  - `hipotiroidismo` — Hipotiroidismo
  - `celiaquia` — Celiaquía / sin gluten *(extensible)*
  - `colesterol` — Colesterol / triglicéridos altos *(extensible)*
  - `general` — Solo quiero comer más saludable
- Pregunta opcional solo si marca `hipotiroidismo`: **"¿Tomás medicación para la tiroides (ej. levotiroxina)?"** (`Sí` / `No` / `Prefiero no decir`).

## Reglas de privacidad y UX
1. **Cero datos identificatorios:** Prohibido pedir nombre, apellido, correo, teléfono, edad exacta o DNI.
2. **Almacenamiento local:** Guardar únicamente un JSON mínimo en `localStorage` / IndexedDB del dispositivo:
   ```json
   {
     "condiciones": ["hipertension", "diabetes"],
     "toma_levotiroxina": false,
     "actualizado": "2026-12-22"
   }
   ```
3. **Acceso y control:** Mostrar en la pantalla principal un botón claro **"Cambiar mis condiciones"** y una opción **"Borrar mis datos de este celular"**.
4. **Si no elige nada:** Permitir continuar con modo `general` usando los sellos negros (Ley N.° 27.642) como referencia simple.
