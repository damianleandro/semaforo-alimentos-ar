# Semáforo de Alimentos AR (v1 Pública)

**Aplicación pública en vivo:** https://sem-ar.cloud.run *(también disponible en https://semaforo-alimentos-ar-rdnqmwdrca-nw.a.run.app)*

Aplicación web gratuita, accesible y **100% anónima** pensada para **personas mayores y familias en Argentina**, que permite evaluar de forma clara si un alimento conviene según sus condiciones de salud (**hipertensión, diabetes, hipotiroidismo, celiaquía/Sin TACC y colesterol**) y los **sellos negros de la Ley N.° 27.642**.

> **Aviso sanitario importante:** Esta herramienta es una guía informativa orientativa basada en los datos declarados en las etiquetas de los envases. **No reemplaza la consulta ni las indicaciones de un médico o licenciado en nutrición.**

---

## Qué incluye esta primera versión pública

- **Perfil anónimo local-first (sin registro ni datos personales):** Al ingresar se eligen las condiciones de salud en botones grandes y claros (incluyendo recordatorio opcional para quienes toman **levotiroxina**). Todo se guarda únicamente en el navegador del dispositivo, con botones visibles para **Cambiar mis condiciones** y **Borrar mis datos de este celular**.
- **Escáner de código de barras 1D y buscador (Argentina):** Lector optimizado para barras de supermercado (`EAN-13/EAN-8/UPC`) con soporte nativo `BarcodeDetector` + ZXing 1D, **opción de sacar foto fija al código de barras** (ideal para manos con temblor o poca estabilidad), control de linterna e ingreso manual (`779...`) conectado con **Open Food Facts Argentina**.
- **Lector de etiqueta y sellos negros (Ley N.° 27.642):** Foto de la tabla nutricional procesada localmente en el dispositivo (OCR) y selector visual de los octógonos negros.
- **Semáforo sobresaliente y recuadros por condición:** Veredicto grande con semáforo visual (`PODÉS CONSUMIRLO`, `CON MODERACIÓN`, `MEJOR EVITARLO`, `FALTA INFORMACIÓN`) y **recuadros destacados por color para cada condición elegida**, explicación en español rioplatense, sugerencia de góndola y detalles numéricos desplegables. Nunca asume "verde" cuando falta un nutriente crítico.
- **Accesibilidad pensada para personas mayores y con discapacidades:** Lectura en voz alta (`es-AR`) manual o automática, barra de **Alto Contraste** + 3 tamaños de letra (`Normal`, `Grande`, `Extra grande`) con soporte `forced-colors`, e **historial reciente local** con confirmación por sonido y vibración al escanear.
- **Versión web móvil / PWA instalable:** Optimizada para celulares con barra de navegación inferior táctil, áreas seguras (`viewport-fit=cover`), manifest e íconos propios para **instalar en la pantalla de inicio** (Android Chrome y Safari iOS), atajos directos y service worker liviano para carga rápida.
- **Scraping diario automático de precios y productos (Argentina):** Workflow programado en GitHub Actions (`.github/workflows/daily-scrape.yml`, todos los días a las **04:00 AM ART / 07:00 UTC**) ejecutando `scripts/daily_scrape_prices.py` sobre **Jumbo AR** y **Carrefour AR** (respetando `robots.txt` y límites de consulta), más verificación de novedades en **SEPA / Precios Claros** (CC BY 4.0) y deltas diarios de **Open Food Facts** (ODbL). Genera `data/daily_prices_snapshot.json` y `data/daily_scrape_status.json`, expuestos por `GET /api/prices/status` y `GET /api/prices/:barcode` (con precio de referencia en el veredicto cuando está disponible, sin inventar datos).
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
