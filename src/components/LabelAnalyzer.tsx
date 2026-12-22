import React, { useEffect, useState } from 'react';
import { Camera, Check, ClipboardCheck, Send, ExternalLink } from 'lucide-react';
import { addDoc, collection, onSnapshot, query, where } from 'firebase/firestore';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  db,
  ensureSignedInWithGoogle,
  getStandaloneBrowserUrl,
  handleFirestoreError,
  OperationType
} from '../firebase';
import { parseOcrLabelText } from '../engine/evaluator';
import type { ProductData, SelloLey27642 } from '../types';
import { SELLO_LABELS } from '../types';

interface LabelAnalyzerProps {
  initialBarcode?: string;
  onEvaluateProduct: (product: ProductData) => void;
}

const ALL_SELLOS: SelloLey27642[] = [
  'EXCESO_SODIO',
  'EXCESO_AZUCARES',
  'EXCESO_GRASAS_SATURADAS',
  'EXCESO_GRASAS_TOTALES',
  'EXCESO_CALORIAS',
  'CONTIENE_EDULCORANTES',
  'CONTIENE_CAFEINA'
];

interface SavedReportSummary {
  id: string;
  nombre_producto: string;
  codigo_barras?: string;
  estado_revision: string;
  createdAt: string;
}

export const LabelAnalyzer: React.FC<LabelAnalyzerProps> = ({
  initialBarcode = '',
  onEvaluateProduct
}) => {
  const [nombre, setNombre] = useState('');
  const [marca, setMarca] = useState('');
  const [barcode, setBarcode] = useState(initialBarcode);
  const [sellos, setSellos] = useState<SelloLey27642[]>([]);
  const [sodio, setSodio] = useState('');
  const [azucares, setAzucares] = useState('');
  const [grasasSat, setGrasasSat] = useState('');
  const [ingredientes, setIngredientes] = useState('');
  const [usedOcr, setUsedOcr] = useState(false);

  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);

  const [savingReport, setSavingReport] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
    needsStandaloneTab?: boolean;
  } | null>(null);

  const [currentUser, setCurrentUser] = useState<User | null>(auth.currentUser);
  const [myReports, setMyReports] = useState<SavedReportSummary[]>([]);

  useEffect(() => {
    if (initialBarcode) {
      setBarcode(initialBarcode);
    }
  }, [initialBarcode]);

  useEffect(() => {
    let unsubReports: (() => void) | null = null;
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      unsubReports?.();
      unsubReports = null;
      if (!user) {
        setMyReports([]);
        return;
      }
      const q = query(
        collection(db, 'product_reports'),
        where('ownerId', '==', user.uid)
      );
      unsubReports = onSnapshot(
        q,
        (snap) => {
          const items = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                nombre_producto: String(data.nombre_producto || ''),
                codigo_barras: data.codigo_barras ? String(data.codigo_barras) : '',
                estado_revision: String(data.estado_revision || 'pendiente_revision'),
                createdAt: String(data.createdAt || '')
              };
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 5);
          setMyReports(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'product_reports');
          } catch {
            // logged cleanly
          }
        }
      );
    });
    return () => {
      unsubReports?.();
      unsubAuth();
    };
  }, []);

  const toggleSello = (sello: SelloLey27642) => {
    setSellos((prev) =>
      prev.includes(sello) ? prev.filter((s) => s !== sello) : [...prev, sello]
    );
  };

  const handlePhotoOcr = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setOcrLoading(true);
    setOcrStatus('Leyendo la foto de la etiqueta en tu dispositivo (puede tardar unos segundos)...');
    try {
      const Tesseract = await import('tesseract.js');
      const result = await Tesseract.recognize(file, 'spa');
      const extracted = parseOcrLabelText(result.data.text || '');

      if (extracted.sodio_mg_100g !== null) setSodio(String(extracted.sodio_mg_100g));
      if (extracted.azucares_g_100g !== null) setAzucares(String(extracted.azucares_g_100g));
      if (extracted.grasas_saturadas_g_100g !== null) setGrasasSat(String(extracted.grasas_saturadas_g_100g));
      if (extracted.sellos_ley_27642.length > 0) {
        setSellos((prev) => Array.from(new Set([...prev, ...extracted.sellos_ley_27642])));
      }
      if (extracted.ingredientes_texto) {
        setIngredientes(extracted.ingredientes_texto);
      }
      setUsedOcr(true);
      setOcrStatus('Listo: completamos los datos encontrados en la foto. Revisalos y tocá "Ver resultado del semáforo".');
    } catch {
      setOcrStatus('No pudimos leer bien el texto de la foto. Probá con mejor luz o marcá los sellos negros debajo.');
    } finally {
      setOcrLoading(false);
    }
  };

  const parseNum = (val: string): number | null => {
    const trimmed = val.trim().replace(',', '.');
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const buildProduct = (): ProductData => ({
    codigo_barras: barcode.replace(/\D/g, '') || 'MANUAL',
    nombre_producto: nombre.trim() || 'Alimento analizado por etiqueta',
    marca: marca.trim() || 'Etiqueta revisada',
    sodio_mg_100g: parseNum(sodio),
    azucares_g_100g: parseNum(azucares),
    grasas_saturadas_g_100g: parseNum(grasasSat),
    ingredientes_texto: ingredientes.trim(),
    sellos_ley_27642: sellos,
    fuente: usedOcr ? 'foto_ocr' : 'manual',
    estado_revision: 'pendiente_revision',
    fecha_actualizacion: new Date().toISOString().slice(0, 10)
  });

  const handleEvaluate = (e: React.FormEvent) => {
    e.preventDefault();
    onEvaluateProduct(buildProduct());
  };

  const handleContributeReport = async () => {
    if (!nombre.trim()) {
      setReportFeedback({
        type: 'error',
        text: 'Escribí al menos el nombre del alimento para poder aportarlo al catálogo comunitario.'
      });
      return;
    }

    setSavingReport(true);
    setReportFeedback(null);
    try {
      const signInRes = await ensureSignedInWithGoogle();
      if (!signInRes.user) {
        setReportFeedback({
          type: 'error',
          text: signInRes.errorMessage || 'Iniciá sesión con Google para guardar el aporte.',
          needsStandaloneTab: signInRes.needsStandaloneTab
        });
        return;
      }

      const payload: Record<string, unknown> = {
        ownerId: signInRes.user.uid,
        nombre_producto: nombre.trim().slice(0, 160),
        marca: marca.trim().slice(0, 100),
        codigo_barras: barcode.replace(/[^0-9A-Za-z_-]/g, '').slice(0, 32),
        ingredientes_texto: ingredientes.trim().slice(0, 2000),
        sellos_ley_27642: sellos,
        fuente: usedOcr ? 'foto_ocr' : 'manual',
        estado_revision: 'pendiente_revision',
        createdAt: new Date().toISOString()
      };

      const sodioVal = parseNum(sodio);
      const azucaresVal = parseNum(azucares);
      const satVal = parseNum(grasasSat);
      if (sodioVal !== null) payload.sodio_mg_100g = sodioVal;
      if (azucaresVal !== null) payload.azucares_g_100g = azucaresVal;
      if (satVal !== null) payload.grasas_saturadas_g_100g = satVal;

      try {
        await addDoc(collection(db, 'product_reports'), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'product_reports');
      }

      setReportFeedback({
        type: 'success',
        text: '¡Gracias! Guardamos tu aporte de etiqueta como "pendiente de revisión" para ayudar a otras personas.'
      });
    } catch {
      setReportFeedback({
        type: 'error',
        text: 'No pudimos guardar el aporte en este momento. Verificá los campos e intentá nuevamente.'
      });
    } finally {
      setSavingReport(false);
    }
  };

  return (
    <section className="card" aria-labelledby="label-analyzer-heading">
      <h2 id="label-analyzer-heading">Leer etiqueta o marcar sellos negros</h2>
      <p style={{ marginTop: '-0.3rem', color: 'var(--ink-muted)' }}>
        Si el producto no aparece por código de barras, podés sacar una foto de la tabla nutricional o
        marcar los sellos negros del frente (Ley N.° 27.642).
      </p>

      <div className="form-group">
        <label htmlFor="ocr-photo-input" className="btn btn-soft btn-lg" style={{ cursor: 'pointer' }}>
          <Camera size={24} aria-hidden="true" />
          {ocrLoading ? 'Leyendo foto...' : 'Sacar o subir foto de la etiqueta (OCR)'}
        </label>
        <input
          id="ocr-photo-input"
          type="file"
          accept="image/*"
          capture="environment"
          className="visually-hidden"
          onChange={handlePhotoOcr}
          disabled={ocrLoading}
        />
        <span className="field-hint">
          La foto se analiza directamente en tu dispositivo y no se sube a ningún servidor.
        </span>
      </div>

      <div aria-live="polite">
        {ocrStatus && (
          <div className="alert-box" role="status">
            {ocrStatus}
          </div>
        )}
      </div>

      <form onSubmit={handleEvaluate} aria-labelledby="label-analyzer-heading">
        <fieldset style={{ border: 'none', padding: 0, margin: '0 0 1.25rem' }}>
          <legend style={{ fontWeight: 800, marginBottom: '0.6rem' }}>
            1. Marcá los sellos negros que ves en el frente del paquete
          </legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
            {ALL_SELLOS.map((sello) => {
              const active = sellos.includes(sello);
              return (
                <button
                  key={sello}
                  type="button"
                  className="octagon-toggle"
                  aria-pressed={active}
                  onClick={() => toggleSello(sello)}
                >
                  {active && <Check size={18} strokeWidth={3} aria-hidden="true" />}
                  <span>{SELLO_LABELS[sello].short}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="two-col-inputs">
          <div className="form-group">
            <label htmlFor="label-nombre">Nombre del alimento (opcional)</label>
            <input
              id="label-nombre"
              name="nombre"
              type="text"
              maxLength={160}
              placeholder="Ej: Galletitas de salvado"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label htmlFor="label-barcode">Código de barras (opcional)</label>
            <input
              id="label-barcode"
              name="barcode"
              type="text"
              inputMode="numeric"
              maxLength={32}
              placeholder="Ej: 779..."
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
            />
          </div>
        </div>

        <div className="two-col-inputs">
          <div className="form-group">
            <label htmlFor="label-sodio">Sodio cada 100 g (en mg)</label>
            <input
              id="label-sodio"
              name="sodio"
              type="text"
              inputMode="decimal"
              placeholder="Ej: 110"
              value={sodio}
              onChange={(e) => setSodio(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label htmlFor="label-azucares">Azúcares cada 100 g (en g)</label>
            <input
              id="label-azucares"
              name="azucares"
              type="text"
              inputMode="decimal"
              placeholder="Ej: 4.5"
              value={azucares}
              onChange={(e) => setAzucares(e.target.value)}
            />
          </div>
        </div>

        <div className="two-col-inputs">
          <div className="form-group">
            <label htmlFor="label-grasas-sat">Grasas saturadas cada 100 g (en g)</label>
            <input
              id="label-grasas-sat"
              name="grasasSat"
              type="text"
              inputMode="decimal"
              placeholder="Ej: 1.2"
              value={grasasSat}
              onChange={(e) => setGrasasSat(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label htmlFor="label-marca">Marca (opcional)</label>
            <input
              id="label-marca"
              name="marca"
              type="text"
              maxLength={100}
              placeholder="Ej: Marca del envase"
              value={marca}
              onChange={(e) => setMarca(e.target.value)}
            />
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="label-ingredientes">Ingredientes del envase (opcional)</label>
          <textarea
            id="label-ingredientes"
            name="ingredientes"
            maxLength={2000}
            placeholder="Ej: Harina integral, agua, soja, sal, Sin TACC..."
            value={ingredientes}
            onChange={(e) => setIngredientes(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <button type="submit" className="btn btn-primary btn-lg">
            <ClipboardCheck size={24} aria-hidden="true" />
            Ver resultado del semáforo
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={savingReport}
            onClick={handleContributeReport}
          >
            <Send size={20} aria-hidden="true" />
            {savingReport
              ? 'Guardando aporte...'
              : currentUser
                ? 'Aportar este producto al catálogo comunitario'
                : 'Aportar este producto (pide iniciar sesión con Google)'}
          </button>
        </div>
      </form>

      {reportFeedback && (
        <div
          className={`alert-box ${reportFeedback.type === 'success' ? 'alert-success' : 'alert-error'}`}
          role={reportFeedback.type === 'error' ? 'alert' : 'status'}
        >
          <p style={{ margin: 0 }}>{reportFeedback.text}</p>
          {reportFeedback.needsStandaloneTab && (
            <p style={{ margin: '0.6rem 0 0' }}>
              <a
                href={getStandaloneBrowserUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-compact"
              >
                <ExternalLink size={18} aria-hidden="true" />
                Abrir en el navegador para iniciar sesión
              </a>
            </p>
          )}
        </div>
      )}

      {myReports.length > 0 && (
        <div style={{ marginTop: '1.25rem' }}>
          <h3 style={{ marginBottom: '0.5rem' }}>Tus aportes recientes (pendientes de revisión)</h3>
          <ul className="feedback-list">
            {myReports.map((rep) => (
              <li key={rep.id} className="feedback-card">
                <strong>{rep.nombre_producto}</strong>
                {rep.codigo_barras && ` · Código ${rep.codigo_barras}`}
                <div style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
                  Estado: pendiente de revisión · {rep.createdAt.slice(0, 10)}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
