import React, { useEffect, useState } from 'react';
import {
  Camera,
  Check,
  ClipboardCheck,
  Database,
  ExternalLink,
  ScanBarcode,
  ScanLine,
  Sparkles,
  Image as ImageIcon
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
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
import { notifyScanSuccess } from '../utils/accessibility';
import {
  detectSellosFuzzy,
  enhanceDocumentImage,
  isReadableOcrText,
  prepareSealScanImages,
  sanitizeReadableOcrText
} from '../utils/imagePreprocess';
import {
  DocumentScannerModal,
  type DocumentCaptureOutput
} from './DocumentScannerModal';
import type { LabelPrefill, ProductData, SelloLey27642 } from '../types';
import { SELLO_LABELS } from '../types';

interface LabelAnalyzerProps {
  prefill?: LabelPrefill;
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

const RETAIL_BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

interface SavedReportSummary {
  id: string;
  nombre_producto: string;
  codigo_barras?: string;
  estado_revision: string;
  createdAt: string;
}

export const LabelAnalyzer: React.FC<LabelAnalyzerProps> = ({
  prefill,
  onEvaluateProduct
}) => {
  const [barcode, setBarcode] = useState(prefill?.barcode || '');
  const [nombre, setNombre] = useState(prefill?.nombre || '');
  const [marca, setMarca] = useState(prefill?.marca || '');
  const [sellos, setSellos] = useState<SelloLey27642[]>([]);
  const [sodio, setSodio] = useState('');
  const [azucares, setAzucares] = useState('');
  const [carbohidratos, setCarbohidratos] = useState('');
  const [fibra, setFibra] = useState('');
  const [grasasSat, setGrasasSat] = useState('');
  const [calorias, setCalorias] = useState('');
  const [porcion, setPorcion] = useState('');
  const [ingredientes, setIngredientes] = useState('');
  const [usedOcr, setUsedOcr] = useState(false);

  const [barcodePhotoLoading, setBarcodePhotoLoading] = useState(false);
  const [barcodeStatus, setBarcodeStatus] = useState<string | null>(null);

  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);
  const [labelPreviewUrl, setLabelPreviewUrl] = useState<string | null>(null);

  const [sealLoading, setSealLoading] = useState(false);
  const [sealStatus, setSealStatus] = useState<string | null>(null);
  const [sealPreviewUrl, setSealPreviewUrl] = useState<string | null>(null);
  const [autoDetectedSellos, setAutoDetectedSellos] = useState<SelloLey27642[]>([]);

  const [scannerPurpose, setScannerPurpose] = useState<'tabla' | 'sellos' | null>(null);

  const [savingToCatalog, setSavingToCatalog] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
    needsStandaloneTab?: boolean;
  } | null>(null);

  const [currentUser, setCurrentUser] = useState<User | null>(auth.currentUser);
  const [myReports, setMyReports] = useState<SavedReportSummary[]>([]);

  useEffect(() => {
    if (prefill?.barcode !== undefined && prefill.barcode !== '') {
      setBarcode(prefill.barcode);
      setBarcodeStatus(`Código ${prefill.barcode} cargado. Ahora sacale una foto a la tabla nutricional.`);
    }
    if (prefill?.nombre) {
      setNombre(prefill.nombre);
    }
    if (prefill?.marca && prefill.marca !== 'Marca no informada') {
      setMarca(prefill.marca);
    }
  }, [prefill]);

  useEffect(() => {
    return () => {
      if (labelPreviewUrl) {
        URL.revokeObjectURL(labelPreviewUrl);
      }
    };
  }, [labelPreviewUrl]);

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
            .slice(0, 6);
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

  /**
   * Step 1 helper: decode barcode directly from a still photo inside the 2-step flow
   */
  const handleStep1BarcodePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBarcodePhotoLoading(true);
    setBarcodeStatus('Leyendo código de barras de la foto...');
    const objectUrl = URL.createObjectURL(file);
    try {
      let detectedCode: string | null = null;

      if (typeof window.BarcodeDetector === 'function') {
        try {
          const bitmap = await createImageBitmap(file);
          const detector = new window.BarcodeDetector({ formats: RETAIL_BARCODE_FORMATS });
          const hits = await detector.detect(bitmap);
          bitmap.close();
          const valid = hits.find((h) => h.rawValue && h.rawValue.replace(/\D/g, '').length >= 8);
          if (valid?.rawValue) {
            detectedCode = valid.rawValue.replace(/\D/g, '');
          }
        } catch {
          // fallback to ZXing
        }
      }

      if (!detectedCode) {
        try {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
            import('@zxing/browser'),
            import('@zxing/library')
          ]);
          const hints = new Map();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [
            BarcodeFormat.EAN_13,
            BarcodeFormat.EAN_8,
            BarcodeFormat.UPC_A,
            BarcodeFormat.UPC_E,
            BarcodeFormat.CODE_128
          ]);
          hints.set(DecodeHintType.TRY_HARDER, true);
          const reader = new BrowserMultiFormatReader(hints);
          const result = await reader.decodeFromImageUrl(objectUrl);
          const digits = result?.getText()?.replace(/\D/g, '') || '';
          if (digits.length >= 8) {
            detectedCode = digits;
          }
        } catch {
          // not found
        }
      }

      if (detectedCode) {
        notifyScanSuccess();
        setBarcode(detectedCode);
        setBarcodeStatus(`¡Código ${detectedCode} leído! Ahora sacá la foto de la tabla nutricional en el Paso 2.`);
      } else {
        setBarcodeStatus('No pudimos leer las rayitas en esa foto. Podés volver a intentar o escribir el número abajo.');
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
      setBarcodePhotoLoading(false);
    }
  };

  /**
   * Runs Tesseract OCR on an already-enhanced document-scan Blob (tabla nutricional)
   */
  const runTableOcr = async (
    blob: Blob,
    previewUrl: string,
    qualityTips: string[] = []
  ) => {
    setLabelPreviewUrl(previewUrl);
    setOcrLoading(true);
    setOcrStatus('Leyendo la tabla nutricional mejorada en tu dispositivo...');
    try {
      const Tesseract = await import('tesseract.js');
      const result = await Tesseract.recognize(blob, 'spa');
      const rawText = result.data.text || '';
      const confidence = Number(result.data.confidence || 0);
      const extracted = parseOcrLabelText(rawText);

      let foundCount = 0;
      if (extracted.sodio_mg_100g !== null) {
        setSodio(String(extracted.sodio_mg_100g));
        foundCount += 1;
      }
      if (extracted.azucares_g_100g !== null) {
        setAzucares(String(extracted.azucares_g_100g));
        foundCount += 1;
      }
      if (extracted.carbohidratos_g_100g !== null) {
        setCarbohidratos(String(extracted.carbohidratos_g_100g));
        foundCount += 1;
      }
      if (extracted.fibra_g_100g !== null) {
        setFibra(String(extracted.fibra_g_100g));
        foundCount += 1;
      }
      if (extracted.grasas_saturadas_g_100g !== null) {
        setGrasasSat(String(extracted.grasas_saturadas_g_100g));
        foundCount += 1;
      }
      if (extracted.calorias_kcal_100g !== null) {
        setCalorias(String(extracted.calorias_kcal_100g));
        foundCount += 1;
      }
      if (extracted.porcion_gramos !== null) {
        setPorcion(String(extracted.porcion_gramos));
      }
      const fuzzySeals = Array.from(
        new Set([...extracted.sellos_ley_27642, ...detectSellosFuzzy(rawText)])
      );
      if (fuzzySeals.length > 0) {
        setSellos((prev) => Array.from(new Set([...prev, ...fuzzySeals])));
        foundCount += 1;
      }

      const readableIngredients =
        extracted.ingredientes_texto && isReadableOcrText(extracted.ingredientes_texto, confidence);

      if (readableIngredients) {
        setIngredientes(sanitizeReadableOcrText(extracted.ingredientes_texto));
      }

      setUsedOcr(true);
      if (foundCount > 0) {
        setOcrStatus(
          `¡Listo! Detectamos ${foundCount} dato(s) de la tabla escaneada. Revisalos debajo y completá los carteles negros en el Paso 3.`
        );
      } else if (readableIngredients) {
        setOcrStatus(
          'Leímos los ingredientes de la foto. Completá sodio o azúcares (o fotografiá los carteles negros en el Paso 3).'
        );
      } else {
        const extra = qualityTips.length > 0 ? ` ${qualityTips[0]}` : '';
        setOcrStatus(
          `No pudimos leer los números con seguridad (evitamos cargar texto confuso).${extra} Probá repetir la captura con el filtro "Alto contraste" o "Escáner B/N".`
        );
      }
    } catch {
      setOcrStatus('No pudimos leer bien el texto de la foto. Probá repetirla con mejor luz o cargá los valores debajo.');
    } finally {
      setOcrLoading(false);
    }
  };

  /**
   * Dedicated black-seal (Ley N.° 27.642) OCR runner:
   * inverts white-on-black octagons to crisp black-on-white + crops dark regions.
   */
  const runBlackSealsOcr = async (
    source: Blob | File | HTMLCanvasElement,
    rotation: 0 | 90 | 180 | 270 = 0,
    crop = { top: 0, right: 0, bottom: 0, left: 0 }
  ) => {
    setSealLoading(true);
    setSealStatus('Buscando carteles negros "EXCESO EN..." en tu dispositivo...');
    try {
      const [prepared, Tesseract] = await Promise.all([
        prepareSealScanImages(source, rotation, crop),
        import('tesseract.js')
      ]);
      setSealPreviewUrl(prepared.previewDataUrl);

      const detectedSet = new Set<SelloLey27642>();

      // Scan localized dark octagon crops first (best accuracy on colorful packages)
      const candidates = [...prepared.sealCrops, prepared.fullInverted];
      for (const blob of candidates) {
        const res = await Tesseract.recognize(blob, 'spa');
        for (const s of detectSellosFuzzy(res.data.text || '')) {
          detectedSet.add(s);
        }
      }

      const detected = Array.from(detectedSet);
      setUsedOcr(true);
      if (detected.length > 0) {
        notifyScanSuccess();
        setAutoDetectedSellos(detected);
        setSellos((prev) => Array.from(new Set([...prev, ...detected])));
        setSealStatus(
          `¡Detectamos ${detected.length} cartel(es) negro(s)! Confirmá tocando abajo si falta alguno o si alguno no corresponde.`
        );
      } else {
        const tip = prepared.quality.tips[0] ? ` ${prepared.quality.tips[0]}` : '';
        setSealStatus(
          `No pudimos detectar texto de octógonos negros en esa foto.${tip} Podés repetirla más de cerca o tocar manualmente los carteles que ves en el frente.`
        );
      }
    } catch {
      setSealStatus('No pudimos procesar la foto de los carteles negros. Probá de nuevo o marcalos manualmente abajo.');
    } finally {
      setSealLoading(false);
    }
  };

  const handleScannerConfirm = async (output: DocumentCaptureOutput) => {
    const mode = scannerPurpose;
    setScannerPurpose(null);
    if (mode === 'tabla') {
      await runTableOcr(output.enhancedBlob, output.previewDataUrl, output.quality.tips);
    } else if (mode === 'sellos') {
      await runBlackSealsOcr(output.rawCanvas, output.rotation, output.crop);
    }
  };

  /**
   * Direct file upload / native camera fallback for Step 2 (runs document enhancement automatically)
   */
  const handlePhotoOcr = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setOcrLoading(true);
    setOcrStatus('Mejorando nitidez y quitando reflejos en modo documento...');
    try {
      const enhanced = await enhanceDocumentImage(file, { mode: 'scanner', maxDim: 1500 });
      await runTableOcr(enhanced.blob, enhanced.dataUrl, enhanced.quality.tips);
    } catch {
      setOcrLoading(false);
      setOcrStatus('No pudimos procesar esa foto. Probá nuevamente.');
    }
  };

  /**
   * Direct file upload / native camera fallback for Step 3 (black seals)
   */
  const handleSealPhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runBlackSealsOcr(file);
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
    marca: marca.trim() || 'Aporte comunitario',
    porcion_gramos: parseNum(porcion),
    sodio_mg_100g: parseNum(sodio),
    azucares_g_100g: parseNum(azucares),
    carbohidratos_g_100g: parseNum(carbohidratos),
    fibra_g_100g: parseNum(fibra),
    grasas_saturadas_g_100g: parseNum(grasasSat),
    calorias_kcal_100g: parseNum(calorias),
    ingredientes_texto: ingredientes.trim(),
    sellos_ley_27642: sellos,
    fuente: usedOcr ? 'foto_ocr' : 'manual',
    estado_revision: 'pendiente_revision',
    fecha_actualizacion: new Date().toISOString().slice(0, 10)
  });

  const handleEvaluateOnly = (e: React.FormEvent) => {
    e.preventDefault();
    onEvaluateProduct(buildProduct());
  };

  /**
   * Saves the product (barcode + nutrition table data) directly to the community catalog
   * via authenticated backend endpoint so future scans find it immediately!
   */
  const handleSaveToCommunityCatalog = async () => {
    const cleanBarcode = barcode.replace(/\D/g, '');
    if (cleanBarcode.length < 8 || cleanBarcode.length > 14) {
      setReportFeedback({
        type: 'error',
        text: 'Para guardarlo en la base comunitaria, completá el código de barras en el Paso 1 (entre 8 y 14 dígitos).'
      });
      return;
    }
    if (nombre.trim().length < 2) {
      setReportFeedback({
        type: 'error',
        text: 'Escribí el nombre del producto (por ejemplo: "Galletitas de agua sin sal") para que otras personas lo reconozcan.'
      });
      return;
    }

    setSavingToCatalog(true);
    setReportFeedback(null);
    try {
      const signInRes = await ensureSignedInWithGoogle();
      if (!signInRes.user) {
        setReportFeedback({
          type: 'error',
          text: signInRes.errorMessage || 'Iniciá sesión con Google para sumar este producto a la base.',
          needsStandaloneTab: signInRes.needsStandaloneTab
        });
        return;
      }

      const idToken = await signInRes.user.getIdToken();
      const prod = buildProduct();
      const resp = await fetch('/api/products/contribute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          codigo_barras: cleanBarcode,
          nombre_producto: prod.nombre_producto,
          marca: prod.marca,
          porcion_gramos: prod.porcion_gramos,
          sodio_mg_100g: prod.sodio_mg_100g,
          azucares_g_100g: prod.azucares_g_100g,
          carbohidratos_g_100g: prod.carbohidratos_g_100g,
          fibra_g_100g: prod.fibra_g_100g,
          grasas_saturadas_g_100g: prod.grasas_saturadas_g_100g,
          calorias_kcal_100g: prod.calorias_kcal_100g,
          ingredientes_texto: prod.ingredientes_texto,
          sellos_ley_27642: prod.sellos_ley_27642,
          fuente: prod.fuente
        })
      });

      const data = await resp.json();
      if (!resp.ok) {
        setReportFeedback({
          type: 'error',
          text: data.error || 'No pudimos guardar el alimento en la base. Revisá los datos cargados.'
        });
        return;
      }

      setReportFeedback({
        type: 'success',
        text:
          data.message ||
          '¡Gracias! Guardamos el alimento en la base comunitaria para que ya aparezca al escanear su código.'
      });

      // Immediately show the traffic-light verdict for the newly saved product!
      onEvaluateProduct(data.product || prod);
    } catch {
      setReportFeedback({
        type: 'error',
        text: 'Error de conexión al guardar el aporte. Igual podés ver tu semáforo tocando "Ver resultado del semáforo ahora".'
      });
    } finally {
      setSavingToCatalog(false);
    }
  };

  return (
    <section className="card" aria-labelledby="label-analyzer-heading">
      <div className="community-intro-banner">
        <Sparkles size={24} aria-hidden="true" style={{ flexShrink: 0 }} />
        <div>
          <strong>Sumá productos nuevos entre todos:</strong> escaneá el código de barras y sacá una
          foto de la tabla nutricional. Evaluamos el alimento al instante y, si querés, lo guardamos en la
          base para ayudar a la próxima persona.
        </div>
      </div>

      <h2 id="label-analyzer-heading">Código de barras + Foto de tabla nutricional</h2>

      <form onSubmit={handleEvaluateOnly} aria-labelledby="label-analyzer-heading">
        {/* STEP 1: BARCODE */}
        <div className="wizard-step-card">
          <div className="wizard-step-header">
            <span className="step-badge">Paso 1</span>
            <h3 style={{ margin: 0 }}>Código de barras del envase</h3>
          </div>

          <div className="two-col-inputs" style={{ marginTop: '0.75rem' }}>
            <div>
              <label
                htmlFor="step1-barcode-photo"
                className="btn btn-soft btn-lg"
                style={{ cursor: 'pointer' }}
              >
                <ScanBarcode size={22} aria-hidden="true" />
                {barcodePhotoLoading ? 'Leyendo barras...' : 'Sacar foto al código de barras'}
              </label>
              <input
                id="step1-barcode-photo"
                type="file"
                accept="image/*"
                capture="environment"
                className="visually-hidden"
                onChange={handleStep1BarcodePhoto}
                disabled={barcodePhotoLoading}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="label-barcode">O escribí / verificá el número</label>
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

          {barcodeStatus && (
            <div className="alert-box" role="status" style={{ marginBottom: 0 }}>
              {barcodeStatus}
            </div>
          )}
        </div>

        {/* STEP 2: NUTRITION TABLE PHOTO (DOCUMENT SCANNER + OCR) */}
        <div className="wizard-step-card">
          <div className="wizard-step-header">
            <span className="step-badge">Paso 2</span>
            <h3 style={{ margin: 0 }}>Escanear tabla nutricional (modo documento)</h3>
          </div>
          <p className="field-hint" style={{ margin: '0.4rem 0 0.75rem' }}>
            Quitamos reflejos y sombras y mejoramos el contraste como un escáner de documentos,
            100% en tu dispositivo (la foto no se sube a servidores).
          </p>

          <div className="capture-action-stack">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={ocrLoading}
              onClick={() => setScannerPurpose('tabla')}
            >
              <ScanLine size={24} aria-hidden="true" />
              {ocrLoading ? 'Leyendo tabla escaneada...' : 'Escanear tabla nutricional (modo documento)'}
            </button>

            <label htmlFor="ocr-photo-input" className="btn btn-soft" style={{ cursor: 'pointer' }}>
              <ImageIcon size={20} aria-hidden="true" />
              Subir foto o usar cámara del celular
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
          </div>

          {labelPreviewUrl && (
            <div className="scan-doc-preview">
              <img
                src={labelPreviewUrl}
                alt="Vista previa mejorada en modo documento de la tabla nutricional"
              />
            </div>
          )}

          <div aria-live="polite">
            {ocrStatus && (
              <div className="alert-box" role="status" style={{ marginBottom: 0 }}>
                {ocrStatus}
              </div>
            )}
          </div>
        </div>

        {/* STEP 3: BLACK SEALS PHOTO CAPTURE (LEY 27.642) & QUICK REVIEW */}
        <div className="wizard-step-card">
          <div className="wizard-step-header">
            <span className="step-badge">Paso 3</span>
            <h3 style={{ margin: 0 }}>Carteles negros (Ley N.° 27.642) y revisión rápida</h3>
          </div>

          <div className="seal-capture-box" style={{ marginTop: '0.85rem' }}>
            <p style={{ margin: '0 0 0.6rem', fontWeight: 700, fontSize: '0.94rem' }}>
              Fotografiá los carteles negros &quot;EXCESO EN...&quot; del frente del paquete
            </p>
            <div className="capture-action-stack">
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                disabled={sealLoading}
                onClick={() => setScannerPurpose('sellos')}
              >
                <Camera size={22} aria-hidden="true" />
                {sealLoading ? 'Detectando carteles negros...' : 'Fotografiar carteles negros del frente'}
              </button>

              <label
                htmlFor="seal-photo-input"
                className="btn btn-soft btn-compact"
                style={{ cursor: 'pointer' }}
              >
                <ImageIcon size={18} aria-hidden="true" />
                Subir foto de los carteles negros
              </label>
              <input
                id="seal-photo-input"
                type="file"
                accept="image/*"
                capture="environment"
                className="visually-hidden"
                onChange={handleSealPhotoFile}
                disabled={sealLoading}
              />
            </div>

            {sealPreviewUrl && (
              <div className="label-photo-preview">
                <img
                  src={sealPreviewUrl}
                  alt="Vista previa del frente del paquete con carteles negros"
                />
              </div>
            )}

            <div aria-live="polite">
              {sealStatus && (
                <div className="alert-box" role="status" style={{ marginBottom: 0 }}>
                  {sealStatus}
                </div>
              )}
            </div>
          </div>

          <fieldset style={{ border: 'none', padding: 0, margin: '0 0 1rem' }}>
            <legend style={{ fontWeight: 700, marginBottom: '0.5rem' }}>
              Confirmá o tocá los carteles negros que figuran en el frente del paquete:
            </legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
              {ALL_SELLOS.map((sello) => {
                const active = sellos.includes(sello);
                const wasAuto = autoDetectedSellos.includes(sello);
                return (
                  <button
                    key={sello}
                    type="button"
                    className="octagon-toggle"
                    aria-pressed={active}
                    onClick={() => toggleSello(sello)}
                  >
                    {active && <Check size={18} strokeWidth={3} aria-hidden="true" />}
                    <span>
                      {SELLO_LABELS[sello].short}
                      {wasAuto && active && (
                        <span className="seal-detected-pill">Detectado</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="two-col-inputs">
            <div className="form-group">
              <label htmlFor="label-nombre">Nombre del alimento</label>
              <input
                id="label-nombre"
                name="nombre"
                type="text"
                maxLength={160}
                placeholder="Ej: Galletitas de agua sin sal"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label htmlFor="label-marca">Marca (opcional)</label>
              <input
                id="label-marca"
                name="marca"
                type="text"
                maxLength={100}
                placeholder="Ej: Marca del paquete"
                value={marca}
                onChange={(e) => setMarca(e.target.value)}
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
              <label htmlFor="label-fibra">Fibra cada 100 g (en g, opcional)</label>
              <input
                id="label-fibra"
                name="fibra"
                type="text"
                inputMode="decimal"
                placeholder="Ej: 3.5"
                value={fibra}
                onChange={(e) => setFibra(e.target.value)}
              />
            </div>
          </div>

          <div className="two-col-inputs">
            <div className="form-group">
              <label htmlFor="label-carbs">Carbohidratos cada 100 g (en g, opcional)</label>
              <input
                id="label-carbs"
                name="carbohidratos"
                type="text"
                inputMode="decimal"
                placeholder="Ej: 45"
                value={carbohidratos}
                onChange={(e) => setCarbohidratos(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label htmlFor="label-porcion">Porción en gramos (opcional)</label>
              <input
                id="label-porcion"
                name="porcion"
                type="text"
                inputMode="decimal"
                placeholder="Ej: 30"
                value={porcion}
                onChange={(e) => setPorcion(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="label-calorias">Calorías cada 100 g (en kcal, opcional)</label>
            <input
              id="label-calorias"
              name="calorias"
              type="text"
              inputMode="decimal"
              placeholder="Ej: 240"
              value={calorias}
              onChange={(e) => setCalorias(e.target.value)}
            />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="label-ingredientes">Ingredientes detectados (opcional)</label>
            <textarea
              id="label-ingredientes"
              name="ingredientes"
              maxLength={2000}
              placeholder="Ej: Harina integral, agua, soja, sal, Sin TACC..."
              value={ingredientes}
              onChange={(e) => setIngredientes(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={savingToCatalog}
            onClick={handleSaveToCommunityCatalog}
          >
            <Database size={24} aria-hidden="true" />
            {savingToCatalog
              ? 'Guardando en la base comunitaria...'
              : currentUser
                ? 'Ver semáforo y guardar en la base comunitaria'
                : 'Ver semáforo y guardar en la base (con Google)'}
          </button>

          <button type="submit" className="btn btn-secondary btn-lg">
            <ClipboardCheck size={24} aria-hidden="true" />
            Solo ver mi semáforo ahora (sin guardar)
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
          <h3 style={{ marginBottom: '0.5rem' }}>Productos que ya sumaste a la comunidad</h3>
          <ul className="feedback-list">
            {myReports.map((rep) => (
              <li key={rep.id} className="feedback-card">
                <strong>{rep.nombre_producto}</strong>
                {rep.codigo_barras && ` · Código ${rep.codigo_barras}`}
                <div style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
                  Estado: pendiente de validación profesional · {rep.createdAt.slice(0, 10)}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <DocumentScannerModal
        open={scannerPurpose !== null}
        purpose={scannerPurpose ?? 'tabla'}
        onClose={() => setScannerPurpose(null)}
        onConfirm={handleScannerConfirm}
      />
    </section>
  );
};
