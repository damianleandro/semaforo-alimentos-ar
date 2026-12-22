import React, { useEffect, useRef } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  OctagonX,
  HelpCircle,
  Clock,
  Camera,
  RotateCcw,
  MessageSquareWarning
} from 'lucide-react';
import type { ProductData, VerdictResult } from '../types';
import { SELLO_LABELS } from '../types';

interface VerdictCardProps {
  product: ProductData;
  verdict: VerdictResult;
  onScanAnother: () => void;
  onGoToLabelPhoto: (barcode: string) => void;
  onReportIssue: (barcode: string, productName: string) => void;
}

export const VerdictCard: React.FC<VerdictCardProps> = ({
  product,
  verdict,
  onScanAnother,
  onGoToLabelPhoto,
  onReportIssue
}) => {
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
    headingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [product, verdict]);

  const renderLevelIcon = () => {
    switch (verdict.level) {
      case 'verde':
        return <CheckCircle2 size={42} aria-hidden="true" style={{ flexShrink: 0 }} />;
      case 'amarillo':
        return <AlertTriangle size={42} aria-hidden="true" style={{ flexShrink: 0 }} />;
      case 'rojo':
        return <OctagonX size={42} aria-hidden="true" style={{ flexShrink: 0 }} />;
      case 'gris':
      default:
        return <HelpCircle size={42} aria-hidden="true" style={{ flexShrink: 0 }} />;
    }
  };

  const octogonos = product.sellos_ley_27642.filter((s) => !SELLO_LABELS[s].isLegend);
  const leyendas = product.sellos_ley_27642.filter((s) => SELLO_LABELS[s].isLegend);

  return (
    <article
      className={`verdict-card level-${verdict.level}`}
      aria-labelledby="verdict-headline"
    >
      <div className="verdict-header">
        <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>
          {product.nombre_producto}
          {product.marca && product.marca !== 'Etiqueta revisada' ? ` · ${product.marca}` : ''}
        </div>
        <div className="verdict-badge-row">
          {renderLevelIcon()}
          <h2 id="verdict-headline" ref={headingRef} tabIndex={-1} className="verdict-headline">
            {verdict.headline}
          </h2>
        </div>
        <p className="verdict-sentence">{verdict.summarySentence}</p>
      </div>

      <div className="verdict-body">
        <div className="suggestion-box">
          <strong>Sugerencia práctica:</strong>{' '}
          <span>{verdict.practicalSuggestion}</span>
        </div>

        {verdict.levothyroxineAlert && (
          <div className="levotiroxina-box" role="note">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
              <Clock size={24} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <strong>Recordatorio de horario (tiroides):</strong> {verdict.levothyroxineAlert}
              </div>
            </div>
          </div>
        )}

        {verdict.level === 'gris' && (
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => onGoToLabelPhoto(product.codigo_barras === 'MANUAL' ? '' : product.codigo_barras)}
          >
            <Camera size={24} aria-hidden="true" />
            Sacar foto a la tabla nutricional o cargar sellos
          </button>
        )}

        {(octogonos.length > 0 || leyendas.length > 0) && (
          <div>
            <div style={{ fontWeight: 700, marginBottom: '0.35rem' }}>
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
          <summary>Ver detalles de la etiqueta y por condición</summary>

          <div style={{ marginTop: '0.9rem' }}>
            <p style={{ margin: '0 0 0.5rem', fontWeight: 700 }}>Evaluación por condición elegida:</p>
            <ul style={{ margin: '0 0 1rem', paddingLeft: '1.25rem' }}>
              {verdict.breakdown.map((b) => (
                <li key={b.condition} style={{ marginBottom: '0.4rem' }}>
                  <strong>{b.conditionLabel}:</strong> {b.reason}
                </li>
              ))}
            </ul>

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
                ? 'Open Food Facts Argentina'
                : product.fuente === 'catalogo_ar'
                  ? 'Catálogo de referencia AR'
                  : product.fuente === 'foto_ocr'
                    ? 'Lectura de foto (OCR)'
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
