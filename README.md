# Semáforo de Alimentos AR (v1 Pública)

**Aplicación pública en vivo:** https://semaforo-alimentos-ar-rdnqmwdrca-nw.a.run.app

Aplicación web gratuita, accesible y **100% anónima** pensada para **personas mayores y familias en Argentina**, que permite evaluar de forma clara si un alimento conviene según sus condiciones de salud (**hipertensión, diabetes, hipotiroidismo, celiaquía/Sin TACC y colesterol**) y los **sellos negros de la Ley N.° 27.642**.

> **Aviso sanitario importante:** Esta herramienta es una guía informativa orientativa basada en los datos declarados en las etiquetas de los envases. **No reemplaza la consulta ni las indicaciones de un médico o licenciado en nutrición.**

---

## Qué incluye esta primera versión pública

- **Perfil anónimo local-first (sin registro ni datos personales):** Al ingresar se eligen las condiciones de salud en botones grandes y claros (incluyendo recordatorio opcional para quienes toman **levotiroxina**). Todo se guarda únicamente en el navegador del dispositivo, con botones visibles para **Cambiar mis condiciones** y **Borrar mis datos de este celular**.
- **Escáner de código de barras y buscador (Argentina):** Cámara en vivo o ingreso manual de códigos (`779...`), integrado con **Open Food Facts Argentina** y ejemplos precargados de góndola para probar en un toque.
- **Lector de etiqueta y sellos negros (Ley N.° 27.642):** Foto de la tabla nutricional procesada localmente en el dispositivo (OCR) y selector visual de los octógonos negros.
- **Semáforo simple y lenguaje cotidiano:** Veredicto grande (`PODÉS CONSUMIRLO`, `CON MODERACIÓN`, `MEJOR EVITARLO`, `FALTA INFORMACIÓN`), explicación en una sola frase en español rioplatense, sugerencia práctica de góndola y detalles desplegables de la etiqueta. Nunca asume "verde" cuando falta un nutriente crítico.
- **Accesibilidad para personas mayores:** Tipografía de alta legibilidad (*Atkinson Hyperlegible Next*), modo de letra grande (`A+`), contraste alto y botones táctiles grandes.
- **Feedback y mejoras abiertas:** Muro comunitario de comentarios dentro de la app + plantillas de Issues en este repositorio para reportar productos, mejoras de uso o revisiones nutricionales.

---

## Cómo enviar feedback o colaborar

Podés dejar comentarios directamente desde la pestaña **"Opiniones y ayuda"** dentro de la aplicación, o abrir un reporte aquí en GitHub:

- [Enviar comentario o sugerencia de uso](https://github.com/damianleandro/semaforo-alimentos-ar/issues/new?template=feedback-usuario.yml)
- [Reportar un producto faltante o error en etiqueta](https://github.com/damianleandro/semaforo-alimentos-ar/issues/new?template=producto-faltante.yml)
- [Revisión profesional de reglas nutricionales (médicos / nutricionistas)](https://github.com/damianleandro/semaforo-alimentos-ar/issues/new?template=revision-nutricional.yml)

---

## Reglas nutricionales editables

Los umbrales y criterios iniciales están documentados en formato legible y editable para facilitar la revisión profesional:

- Documento guía: [`docs/reglas_nutricionales_base.md`](docs/reglas_nutricionales_base.md)
- Configuración estructurada usada por el motor local: [`config/reglas_nutricionales.json`](config/reglas_nutricionales.json)

---

## Desarrollo local

```bash
npm install
npm run build
npm start
```

La aplicación queda disponible en `http://localhost:8080`.
