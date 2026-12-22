import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Search,
  ScanBarcode,
  Flashlight,
  FlashlightOff,
  Image as ImageIcon,
  History
} from 'lucide-react';
import { evaluateProduct } from '../engine/evaluator';
import { isValidRetailBarcode, notifyScanSuccess } from '../utils/accessibility';
import type { LocalProfile, ProductData } from '../types';

interface BarcodeScannerProps {
  profile: LocalProfile;
  recentProducts: ProductData[];
  onSelectProduct: (product: ProductData) => void;
  onOpenBarcodePlusPhoto: (barcode?: string) => void;
}

interface NativeBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => NativeBarcodeDetector;
  }
}

const RETAIL_BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  profile,
  recentProducts,
  onSelectProduct,
  onOpenBarcodePlusPhoto
}) => {
  const [barcodeInput, setBarcodeInput] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [missingBarcode, setMissingBarcode] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraSlowTip, setCameraSlowTip] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scannerEngineLabel, setScannerEngineLabel] = useState<string | null>(null);
  const [photoDecoding, setPhotoDecoding] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [sampleProducts, setSampleProducts] = useState<ProductData[]>([]);
  const [searchResults, setSearchResults] = useState<ProductData[] | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const slowTipTimerRef = useRef<number | null>(null);
  const scanningBusyRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    fetch('/api/products')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('No se pudo cargar catálogo'))))
      .then((data) => {
        if (isMountedRef.current && Array.isArray(data.items)) {
          setSampleProducts(data.items.slice(0, 8));
        }
      })
      .catch(() => {
        // Silent fallback if offline
      });
    return () => {
      isMountedRef.current = false;
      stopCamera();
    };
  }, []);

  const stopCamera = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (slowTipTimerRef.current !== null) {
      window.clearTimeout(slowTipTimerRef.current);
      slowTipTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    scanningBusyRef.current = false;
    setCameraActive(false);
    setCameraSlowTip(false);
    setTorchSupported(false);
    setTorchOn(false);
    setScannerEngineLabel(null);
  };

  const createZxing1DReader = async () => {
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
    return new BrowserMultiFormatReader(hints);
  };

  const lookupBarcode = async (rawCode: string, fromScanner = false) => {
    const clean = rawCode.replace(/\D/g, '');
    if (clean.length < 4) {
      setErrorMsg('Escribí los números del código de barras (en Argentina suele empezar con 779).');
      return;
    }

    if (fromScanner) {
      notifyScanSuccess();
    }

    setErrorMsg(null);
    setMissingBarcode(null);
    setStatusMsg(`Buscando código ${clean} en múltiples bases...`);
    setLoading(true);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (res.ok && data.found && data.product) {
        setStatusMsg(`Producto encontrado: ${data.product.nombre_producto}`);
        onSelectProduct(data.product);
      } else {
        setStatusMsg(null);
        setMissingBarcode(clean);
        setErrorMsg(
          data.message ||
            'Este código todavía no existe en nuestras bases. Podés sacar una foto de la tabla nutricional para evaluarlo ahora y sumarlo a la base comunitaria.'
        );
      }
    } catch {
      setStatusMsg(null);
      setErrorMsg('No pudimos consultar el código en este momento. Probá con "Código + Foto de tabla nutricional".');
    } finally {
      setLoading(false);
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet]
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const startCamera = async () => {
    stopCamera();
    setCameraError(null);
    setErrorMsg(null);
    setStatusMsg('Abriendo cámara trasera...');

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusMsg(null);
      setCameraError(
        'Este navegador no permite abrir la cámara en vivo. Podés usar el botón "Sacar foto al código de barras" o escribir el número.'
      );
      return;
    }

    try {
      const constraintTiers: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        },
        {
          video: { facingMode: 'environment' },
          audio: false
        },
        {
          video: true,
          audio: false
        }
      ];

      let stream: MediaStream | null = null;
      let lastCamErr: unknown = null;
      for (const constraints of constraintTiers) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastCamErr = err;
        }
      }
      if (!stream) {
        throw lastCamErr || new Error('No se pudo obtener video de la cámara');
      }

      streamRef.current = stream;
      setCameraActive(true);
      setStatusMsg('Cámara lista: apuntá a las rayitas verticales del código de barras.');

      // Inspect capabilities (autofocus & torch/flashlight)
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            focusMode?: string[];
          };
          if (caps.torch) {
            setTorchSupported(true);
          }
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            await videoTrack.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet]
            });
          }
        } catch {
          // Optional camera enhancements; safe to ignore
        }
      }

      // Wait a moment for <video> element to mount
      await new Promise((resolve) => setTimeout(resolve, 80));
      const videoEl = videoRef.current;
      if (!videoEl || !streamRef.current) return;

      videoEl.srcObject = stream;
      await videoEl.play();

      // Prepare hardware BarcodeDetector if available, plus 1D-only ZXing reader
      let nativeDetector: NativeBarcodeDetector | null = null;
      if (typeof window.BarcodeDetector === 'function') {
        try {
          nativeDetector = new window.BarcodeDetector({ formats: RETAIL_BARCODE_FORMATS });
          setScannerEngineLabel('Lector rápido de barras 1D');
        } catch {
          nativeDetector = null;
        }
      }

      const zxingReader = nativeDetector ? null : await createZxing1DReader();
      if (!nativeDetector) {
        setScannerEngineLabel('Lector de barras EAN/UPC');
      }

      const cropCanvas = document.createElement('canvas');
      const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });

      let lastCandidate = '';
      let candidateHits = 0;

      const handleDetectedRaw = (raw: string) => {
        const clean = raw.replace(/\D/g, '');
        if (clean.length < 8) return false;

        // Instant accept on valid GS1 retail barcode checksum (EAN-13 / EAN-8 / UPC-A)
        if (isValidRetailBarcode(clean)) {
          stopCamera();
          setBarcodeInput(clean);
          lookupBarcode(clean, true);
          return true;
        }

        // Otherwise require 2 consecutive identical reads for non-standard codes
        if (clean === lastCandidate) {
          candidateHits += 1;
        } else {
          lastCandidate = clean;
          candidateHits = 1;
        }

        if (candidateHits >= 2) {
          stopCamera();
          setBarcodeInput(clean);
          lookupBarcode(clean, true);
          return true;
        }
        return false;
      };

      // Helpful nudge if camera hasn't locked onto bars after 7 seconds
      slowTipTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) {
          setCameraSlowTip(true);
        }
      }, 7000);

      scanTimerRef.current = window.setInterval(async () => {
        if (scanningBusyRef.current || !videoRef.current) return;
        const vid = videoRef.current;
        if (vid.readyState < 2 || vid.videoWidth === 0 || vid.videoHeight === 0) return;

        scanningBusyRef.current = true;
        try {
          if (nativeDetector) {
            const barcodes = await nativeDetector.detect(vid);
            for (const b of barcodes) {
              if (b.rawValue && handleDetectedRaw(b.rawValue)) {
                return;
              }
            }
          } else if (zxingReader && cropCtx) {
            // Focus strictly on the center horizontal barcode strip (faster & sharper for 1D bars)
            const sw = Math.floor(vid.videoWidth * 0.88);
            const sh = Math.floor(vid.videoHeight * 0.44);
            const sx = Math.floor((vid.videoWidth - sw) / 2);
            const sy = Math.floor((vid.videoHeight - sh) / 2);

            cropCanvas.width = sw;
            cropCanvas.height = sh;
            cropCtx.drawImage(vid, sx, sy, sw, sh, 0, 0, sw, sh);

            try {
              const res = zxingReader.decodeFromCanvas(cropCanvas);
              const txt = res?.getText();
              if (txt && handleDetectedRaw(txt)) {
                return;
              }
            } catch {
              // No barcode in this frame yet
            }
          }
        } finally {
          scanningBusyRef.current = false;
        }
      }, 200);
    } catch (err: unknown) {
      stopCamera();
      setStatusMsg(null);
      const errName =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';

      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setCameraError(
          'El permiso de cámara está bloqueado. Si abriste este enlace desde WhatsApp, tocá los 3 puntitos arriba y elegí "Abrir en Chrome / navegador". También podés usar "Sacar foto al código de barras" o escribir el número.'
        );
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setCameraError(
          'La cámara está siendo usada por otra aplicación. Cerrala o usá el botón "Sacar foto al código de barras" debajo.'
        );
      } else {
        setCameraError(
          'No pudimos abrir la cámara en vivo en este navegador. Usá el botón "Sacar foto al código de barras" (funciona con la cámara nativa) o escribí el número debajo.'
        );
      }
    }
  };

  /**
   * Still-photo barcode decoding: uses the phone's native autofocus camera,
   * which is far more reliable for older adults or shaky hands.
   */
  const handleBarcodePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    stopCamera();
    setPhotoDecoding(true);
    setErrorMsg(null);
    setCameraError(null);
    setStatusMsg('Buscando las barras del código en tu foto...');

    const objectUrl = URL.createObjectURL(file);
    try {
      let detectedCode: string | null = null;

      // 1. Try native hardware BarcodeDetector on the still image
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
          // Fall back to ZXing 1D
        }
      }

      // 2. Fallback to ZXing 1D reader on full image
      if (!detectedCode) {
        try {
          const zxingReader = await createZxing1DReader();
          const result = await zxingReader.decodeFromImageUrl(objectUrl);
          const text = result?.getText()?.replace(/\D/g, '') || '';
          if (text.length >= 8) {
            detectedCode = text;
          }
        } catch {
          // Not detected in photo
        }
      }

      if (detectedCode) {
        setBarcodeInput(detectedCode);
        await lookupBarcode(detectedCode, true);
      } else {
        setStatusMsg(null);
        setErrorMsg(
          'No pudimos detectar el código de barras en la foto. Probá acercando un poco más las rayitas con buena luz, o escribí el número directamente abajo.'
        );
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
      setPhotoDecoding(false);
    }
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    lookupBarcode(barcodeInput, false);
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setStatusMsg(`Buscando "${q}"...`);
    try {
      const res = await fetch(`/api/products?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.items)) {
        setSearchResults(data.items);
        setStatusMsg(
          data.items.length > 0
            ? `Encontramos ${data.items.length} opciones para "${q}".`
            : `No encontramos "${q}". Podés cargar la etiqueta o sus sellos negros.`
        );
      } else {
        setSearchResults([]);
        setStatusMsg(null);
      }
    } catch {
      setErrorMsg('No pudimos completar la búsqueda ahora. Intentá de nuevo.');
      setStatusMsg(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <section className="card" aria-labelledby="scan-heading">
        <h2 id="scan-heading">Escanear código de barras</h2>
        <p style={{ marginTop: '-0.3rem', color: 'var(--ink-muted)' }}>
          Enfocá las <strong>rayitas verticales del código de barras</strong> (no hace falta enfocar los
          números) o escribí el código abajo.
        </p>

        <div className="scanner-actions-grid">
          {!cameraActive ? (
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={startCamera}
              disabled={loading || photoDecoding}
            >
              <Camera size={24} aria-hidden="true" />
              Escanear barras en vivo
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-danger-outline btn-lg"
              onClick={stopCamera}
            >
              <CameraOff size={24} aria-hidden="true" />
              Cerrar cámara
            </button>
          )}

          <label
            htmlFor="barcode-photo-input"
            className="btn btn-soft btn-lg"
            style={{ cursor: 'pointer' }}
          >
            <ImageIcon size={24} aria-hidden="true" />
            {photoDecoding ? 'Leyendo barras de la foto...' : 'Sacar foto al código de barras'}
          </label>
          <input
            id="barcode-photo-input"
            type="file"
            accept="image/*"
            capture="environment"
            className="visually-hidden"
            onChange={handleBarcodePhoto}
            disabled={loading || photoDecoding}
          />
        </div>
        <p className="field-hint" style={{ marginTop: '0.45rem', marginBottom: '1rem' }}>
          Si te cuesta mantener el celular quieto, <strong>&quot;Sacar foto al código de barras&quot;</strong> usa el
          enfoque automático de tu cámara y suele ser más fácil.
        </p>

        {cameraActive && (
          <div className="camera-box">
            <video
              ref={videoRef}
              className="camera-video"
              muted
              playsInline
              autoPlay
              aria-label="Vista de cámara enfocada al código de barras"
            />
            <div className="camera-guide-strip" aria-hidden="true">
              <div className="camera-laser" />
            </div>
            <div className="camera-overlay-bar">
              <span>{scannerEngineLabel || 'Apuntá a las rayitas del código'}</span>
              {torchSupported && (
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  aria-pressed={torchOn}
                  onClick={toggleTorch}
                >
                  {torchOn ? <FlashlightOff size={18} aria-hidden="true" /> : <Flashlight size={18} aria-hidden="true" />}
                  {torchOn ? 'Apagar linterna' : 'Prender linterna'}
                </button>
              )}
            </div>
          </div>
        )}

        {cameraSlowTip && cameraActive && (
          <div className="alert-box" role="status">
            <strong>Consejo rápido:</strong> mantené el paquete a unos 15 cm con buena luz, alineando las
            rayitas con la línea roja. Si sigue sin leer, tocá <strong>&quot;Sacar foto al código de barras&quot;</strong> o
            escribí el número debajo.
          </div>
        )}

        {cameraError && (
          <div className="alert-box alert-error" role="alert">
            {cameraError}
          </div>
        )}

        <form onSubmit={handleBarcodeSubmit} aria-labelledby="barcode-manual-label">
          <div className="form-group">
            <label id="barcode-manual-label" htmlFor="barcode-field">
              O escribí el número del código de barras (funciona siempre)
            </label>
            <div className="inline-form-row">
              <input
                id="barcode-field"
                name="barcode"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="search"
                placeholder="Ej: 7790040120105"
                value={barcodeInput}
                onChange={(e) => {
                  setBarcodeInput(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
              />
              <button type="submit" className="btn btn-primary" disabled={loading}>
                <ScanBarcode size={22} aria-hidden="true" />
                Consultar código
              </button>
            </div>
          </div>
        </form>

        <search>
          <form onSubmit={handleSearchSubmit} aria-labelledby="search-product-label">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label id="search-product-label" htmlFor="search-product-field">
                O buscá un alimento por nombre o marca
              </label>
              <div className="inline-form-row">
                <input
                  id="search-product-field"
                  name="q"
                  type="search"
                  enterKeyHint="search"
                  placeholder="Ej: galletitas, yogur, caldo, pan..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
                <button type="submit" className="btn btn-secondary" disabled={loading}>
                  <Search size={22} aria-hidden="true" />
                  Buscar
                </button>
              </div>
            </div>
          </form>
        </search>

        <div aria-live="polite" style={{ marginTop: '0.65rem' }}>
          {statusMsg && <p style={{ margin: 0, fontWeight: 700, color: 'var(--primary)' }}>{statusMsg}</p>}
        </div>

        {missingBarcode ? (
          <div className="missing-cta-card" role="status">
            <p style={{ margin: '0 0 0.45rem', fontWeight: 800, fontSize: '1.05rem' }}>
              El código {missingBarcode} todavía no está en nuestras bases
            </p>
            <p style={{ margin: '0 0 0.85rem' }}>
              Sacale una foto a la tabla nutricional para ver tu semáforo ahora y sumarlo a la base
              comunitaria para que otras personas ya lo encuentren.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => onOpenBarcodePlusPhoto(missingBarcode)}
            >
              <Camera size={24} aria-hidden="true" />
              Sacar foto a la tabla nutricional y sumarlo
            </button>
          </div>
        ) : (
          errorMsg && (
            <div className="alert-box alert-error" role="alert">
              {errorMsg}
            </div>
          )
        )}

        <div style={{ marginTop: '1rem', paddingTop: '0.9rem', borderTop: '1px solid var(--border)' }}>
          <button
            type="button"
            className="btn btn-soft btn-lg"
            onClick={() => onOpenBarcodePlusPhoto(barcodeInput.replace(/\D/g, '') || undefined)}
          >
            <Camera size={22} aria-hidden="true" />
            Escanear código + Foto de tabla nutricional (sumar producto)
          </button>
        </div>

        {searchResults && (
          <div style={{ marginTop: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <h3 style={{ margin: 0 }}>Resultados de tu búsqueda</h3>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => {
                  setSearchResults(null);
                  setSearchInput('');
                  setStatusMsg(null);
                }}
              >
                Limpiar
              </button>
            </div>
            {searchResults.length > 0 && (
              <ul className="product-list">
                {searchResults.map((item) => (
                  <li key={item.codigo_barras}>
                    <button
                      type="button"
                      className="product-item-btn"
                      onClick={() => onSelectProduct(item)}
                    >
                      <span className="product-item-name">{item.nombre_producto}</span>
                      <span className="product-item-meta">
                        {item.marca} · Código {item.codigo_barras}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {recentProducts.length > 0 && (
        <section className="card" aria-labelledby="recent-heading">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <History size={24} aria-hidden="true" />
            <h2 id="recent-heading" style={{ margin: 0 }}>
              Últimos alimentos consultados en este dispositivo
            </h2>
          </div>
          <p style={{ marginTop: '0.2rem', color: 'var(--ink-muted)' }}>
            Tocá cualquiera para volver a ver su recomendación sin escanear de nuevo (se guarda solo en tu
            celular).
          </p>
          <ul className="product-list">
            {recentProducts.map((item) => {
              const quickVerdict = evaluateProduct(item, profile);
              return (
                <li key={`recent-${item.codigo_barras}-${item.nombre_producto}`}>
                  <button
                    type="button"
                    className={`product-item-btn recent-item level-${quickVerdict.level}`}
                    onClick={() => onSelectProduct(item)}
                  >
                    <span className="recent-top-row">
                      <span className="product-item-name">{item.nombre_producto}</span>
                      <span className={`mini-verdict-badge level-${quickVerdict.level}`}>
                        {quickVerdict.headline}
                      </span>
                    </span>
                    <span className="product-item-meta">
                      {item.marca}
                      {item.codigo_barras && item.codigo_barras !== 'MANUAL'
                        ? ` · ${item.codigo_barras}`
                        : ''}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {sampleProducts.length > 0 && (
        <section className="card" aria-labelledby="examples-heading">
          <h2 id="examples-heading">Probar con ejemplos de góndola (Argentina)</h2>
          <p style={{ marginTop: '-0.3rem', color: 'var(--ink-muted)' }}>
            Tocá cualquier alimento para ver al instante cómo funciona el semáforo con tus condiciones.
          </p>
          <ul className="product-list">
            {sampleProducts.map((item) => (
              <li key={item.codigo_barras}>
                <button
                  type="button"
                  className="product-item-btn"
                  onClick={() => onSelectProduct(item)}
                >
                  <span className="product-item-name">{item.nombre_producto}</span>
                  <span className="product-item-meta">
                    {item.categoria || item.marca}
                    {item.sellos_ley_27642.length > 0
                      ? ` · ${item.sellos_ley_27642.length} sello(s) negro(s)`
                      : ' · Sin sellos negros'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
