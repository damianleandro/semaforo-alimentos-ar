import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  OctagonX,
  HelpCircle,
  Clock,
  Camera,
  RotateCcw,
  MessageSquareWarning,
  Volume2,
  VolumeX
} from 'lucide-react';
import { isSpeechSupported, speakVerdict, stopSpeaking } from '../utils/accessibility';
import type { ConditionEvaluation, LabelPrefill, ProductData, TrafficLightLevel, VerdictResult } from '../types';
import { SELLO_LABELS } from '../types';

interface VerdictCardProps {
  product: ProductData;
  verdict: VerdictResult;
  autoSpeak: boolean;
  onScanAnother: () => void;
  onGoToLabelPhoto: (prefill: LabelPrefill) => void;
  onReportIssue: (barcode: string, productName: string) => void;
}

const CONDITION_BADGE_TEXT: Record<TrafficLightLevel, string> = {
  verde: 'RECOMENDADO',
  amarillo: 'CON MODERACIÓN',
  rojo: 'NO RECOMENDADO',
  gris: 'FALTA DATO'
};

function renderLevelIcon(level: TrafficLightLevel, size = 34) {
  switch (level) {
    case 'verde':
      return <CheckCircle2 size={size} aria-hidden="true" style={{ flexShrink: 0 }} />;
    case 'amarillo':
      return <AlertTriangle size={size} aria-hidden="true" style={{ flexShrink: 0 }} />;
    case 'rojo':
      return <OctagonX size={size} aria-hidden="true" style={{ flexShrink: 0 }} />;
    case 'gris':
    default:
      return <HelpCircle size={size} aria-hidden="true" style={{ flexShrink: 0 }} />;
  }
}

export const VerdictCard: React.FC<VerdictCardProps> = ({
  product,
  verdict,
  autoSpeak,
  onScanAnother,
  onGoToLabelPhoto,
  onReportIssue
}) => {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const speechAvailable = isSpeechSupported();

  useEffect(() => {
    headingRef.current?.focus();
    headingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

    if (autoSpeak && speechAvailable) {
      speakVerdict(product, verdict, {
        onStart: () => setSpeaking(true),
        onEnd: () => setSpeaking(false)
      });
    } else {
      stopSpeaking();
      setSpeaking(false);
    }

    return () => {
      stopSpeaking();
    };
  }, [product, verdict, autoSpeak, speechAvailable]);

  const handleToggleSpeech = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    speakVerdict(product, verdict, {
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false)
    });
  };

  const octogonos = product.sellos_ley_27642.filter((s) => !SELLO_LABELS[s].isLegend);
  const leyendas = product.sellos_ley_27642.filter((s) => SELLO_LABELS[s].isLegend);

  return (
    <article
      className={`verdict-card level-${verdict.level}`}
      aria-labelledby="verdict-headline"
    >
      {/* Prominent Traffic-Light Hero Banner */}
      <div className="verdict-header">
        <div className="verdict-product-kicker">
          {product.nombre_producto}
          {product.marca && product.marca !== 'Etiqueta revisada' ? ` · ${product.marca}` : ''}
        </div>

        <div className="verdict-hero-row">
          <div className="traffic-light-pillar" aria-hidden="true">
            <span className={`light-bulb bulb-red ${verdict.level === 'rojo' ? 'is-on' : ''}`} />
            <span className={`light-bulb bulb-yellow ${verdict.level === 'amarillo' ? 'is-on' : ''}`} />
            <span className={`light-bulb bulb-green ${verdict.level === 'verde' ? 'is-on' : ''}`} />
          </div>

          <div className="verdict-hero-copy">
            <div className="verdict-status-pill">
              {renderLevelIcon(verdict.level, 30)}
              <h2 id="verdict-headline" ref={headingRef} tabIndex={-1} className="verdict-headline">
                {verdict.headline}
              </h2>
            </div>
            <p className="verdict-sentence">{verdict.summarySentence}</p>
          </div>
        </div>

        {speechAvailable && (
          <div className="verdict-audio-row">
            <button
              type="button"
              className="btn btn-audio"
              aria-pressed={speaking}
              onClick={handleToggleSpeech}
            >
              {speaking ? (
                <VolumeX size={24} aria-hidden="true" />
              ) : (
                <Volume2 size={24} aria-hidden="true" />
              )}
              <span>{speaking ? 'Detener lectura en voz alta' : 'Escuchar resultado en voz alta'}</span>
            </button>
          </div>
        )}
      </div>

      <div className="verdict-body">
        {/* Standout Per-Condition Colored Boxes (ALWAYS visible!) */}
        <section aria-labelledby="conditions-verdict-heading">
          <h3 id="conditions-verdict-heading" className="section-subhead">
            Recomendación según cada condición elegida
          </h3>
          <div className="condition-verdict-grid">
            {verdict.breakdown.map((item: ConditionEvaluation) => (
              <div
                key={item.condition}
                className={`condition-verdict-box level-${item.level}`}
              >
                <div className="condition-verdict-top">
                  <div className="condition-verdict-name">
                    {renderLevelIcon(item.level, 26)}
                    <span>{item.conditionLabel}</span>
                  </div>
                  <span className={`condition-verdict-tag level-${item.level}`}>
                    {CONDITION_BADGE_TEXT[item.level]}
                  </span>
                </div>
                <p className="condition-verdict-reason">{item.reason}</p>
                <p className="condition-verdict-tip">
                  <strong>Consejo:</strong> {item.suggestion}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Highlighted Main Supermarket Tip */}
        <div className={`suggestion-box level-${verdict.level}`}>
          <strong>Qué conviene hacer en la góndola:</strong>{' '}
          <span>{verdict.practicalSuggestion}</span>
        </div>

        {product.precio_referencia && product.precio_referencia.precio_ars > 0 && (
          <div className="price-ref-box" role="note">
            <div className="price-ref-main">
              <strong>Precio de referencia:</strong>{' '}
              <span className="price-ref-amount">
                ${Math.round(product.precio_referencia.precio_ars).toLocaleString('es-AR')}
              </span>
              {product.precio_referencia.min_ars !== product.precio_referencia.max_ars && (
                <span className="price-ref-range">
                  {' '}(rango ${Math.round(product.precio_referencia.min_ars).toLocaleString('es-AR')} – $
                  {Math.round(product.precio_referencia.max_ars).toLocaleString('es-AR')})
                </span>
              )}
            </div>
            <div className="price-ref-meta">
              {product.precio_referencia.cadena} · Actualizado {product.precio_referencia.fecha}
              {' · '}Valor orientativo sujeto a sucursal y promociones.
            </div>
          </div>
        )}

        {verdict.levothyroxineAlert && (
          <div className="levotiroxina-box" role="note">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
              <Clock size={26} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <strong>Recordatorio de horario (tiroides):</strong> {verdict.levothyroxineAlert}
              </div>
            </div>
          </div>
        )}

        {verdict.level === 'gris' && (
          <div className="missing-cta-card">
            <p style={{ margin: '0 0 0.7rem', fontWeight: 700 }}>
              Faltan datos de la tabla nutricional para darte un semáforo seguro. Sacale una foto a la
              etiqueta para evaluarlo ahora y sumarlo a la base comunitaria:
            </p>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() =>
                onGoToLabelPhoto({
                  barcode: product.codigo_barras === 'MANUAL' ? '' : product.codigo_barras,
                  nombre: product.nombre_producto,
                  marca: product.marca
                })
              }
            >
              <Camera size={24} aria-hidden="true" />
              Sacar foto a la tabla nutricional y completarlo
            </button>
          </div>
        )}

        {product.estado_revision === 'pendiente_revision' && (
          <div className="alert-box" role="note" style={{ marginBlock: 0 }}>
            <strong>Datos pendientes de verificación oficial:</strong> los valores de esta etiqueta
            provienen de fuentes públicas, catálogos comerciales o aportes y aún no fueron validados
            oficialmente. Verificá siempre el envase.
          </div>
        )}

        {(octogonos.length > 0 || leyendas.length > 0) && (
          <div>
            <div style={{ fontWeight: 800, marginBottom: '0.35rem' }}>
              Sellos negros detectados (Ley N.° 27.642):
            </div>
            <div className="octagons-wrap">
              {octogonos.map((s) => (
                <span key={s} className="octagon-badge">
                  {SELLO_LABELS[s].short}
                </span>
              ))}
              {leyendas.map((s) => (
                <span key={s} className="legend-badge">
                  {SELLO_LABELS[s].short}
                </span>
              ))}
            </div>
          </div>
        )}

        <details className="details-box">
          <summary>Ver valores numéricos e ingredientes de la etiqueta</summary>

          <div style={{ marginTop: '0.9rem' }}>
            <table className="nutrition-table">
              <caption>Valores declarados cada 100 g / 100 ml</caption>
              <thead>
                <tr>
                  <th scope="col">Nutriente</th>
                  <th scope="col">Cantidad</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Sodio</th>
                  <td>
                    {product.sodio_mg_100g != null ? `${product.sodio_mg_100g} mg` : 'Dato faltante'}
                  </td>
                </tr>
                <tr>
                  <th scope="row">Azúcares totales</th>
                  <td>
                    {product.azucares_g_100g != null ? `${product.azucares_g_100g} g` : 'Dato faltante'}
                  </td>
                </tr>
                <tr>
                  <th scope="row">Carbohidratos</th>
                  <td>
                    {product.carbohidratos_g_100g != null
                      ? `${product.carbohidratos_g_100g} g`
                      : 'No informado'}
                  </td>
                </tr>
                <tr>
                  <th scope="row">Fibra alimentaria</th>
                  <td>
                    {product.fibra_g_100g != null ? `${product.fibra_g_100g} g` : 'No informado'}
                  </td>
                </tr>
                <tr>
                  <th scope="row">Grasas saturadas</th>
                  <td>
                    {product.grasas_saturadas_g_100g != null
                      ? `${product.grasas_saturadas_g_100g} g`
                      : 'Dato faltante'}
                  </td>
                </tr>
                {product.calorias_kcal_100g != null && (
                  <tr>
                    <th scope="row">Calorías</th>
                    <td>{product.calorias_kcal_100g} kcal</td>
                  </tr>
                )}
                {product.porcion_gramos != null && (
                  <tr>
                    <th scope="row">Porción de referencia</th>
                    <td>{product.porcion_gramos} g / ml</td>
                  </tr>
                )}
              </tbody>
            </table>

            {product.ingredientes_texto && (
              <p style={{ fontSize: '0.88rem', color: 'var(--ink-muted)', marginBottom: '0.5rem' }}>
                <strong>Ingredientes:</strong> {product.ingredientes_texto}
              </p>
            )}

            <p style={{ fontSize: '0.82rem', color: 'var(--ink-muted)', margin: 0 }}>
              Código: {product.codigo_barras || 'Sin código'} · Origen:{' '}
              {product.fuente === 'openfoodfacts'
                ? 'Open Food Facts Argentina (ODbL)'
                : product.fuente === 'openfoodfacts_world'
                  ? 'Open Food Facts Mundial (ODbL)'
                  : product.fuente === 'openfoodfacts_bulk'
                    ? 'Open Food Facts — base masiva (ODbL)'
                    : product.fuente === 'jumbo_vtex'
                      ? 'Catálogo comercial Jumbo AR'
                      : product.fuente === 'carrefour_vtex'
                        ? 'Catálogo comercial Carrefour AR'
                        : product.fuente === 'sepa_precios_claros'
                          ? 'Precios Claros — Base SEPA (CC BY 4.0)'
                          : product.fuente === 'catalogo_externo'
                            ? 'Catálogo externo (sin tabla nutricional aún)'
                            : product.fuente === 'catalogo_ar'
                              ? 'Catálogo de referencia AR'
                              : product.fuente === 'foto_ocr'
                                ? 'Foto de etiqueta (OCR comunitario)'
                                : 'Carga manual de etiqueta'}
            </p>
          </div>
        </details>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem' }}>
          <button type="button" className="btn btn-soft" onClick={onScanAnother}>
            <RotateCcw size={20} aria-hidden="true" />
            Consultar otro alimento
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onReportIssue(product.codigo_barras, product.nombre_producto)}
          >
            <MessageSquareWarning size={20} aria-hidden="true" />
            ¿Algún dato está mal? Avisanos
          </button>
        </div>
      </div>
    </article>
  );
};
