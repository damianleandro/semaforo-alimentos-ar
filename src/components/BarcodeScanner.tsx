import React, { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Search, ScanBarcode } from 'lucide-react';
import type { ProductData } from '../types';

interface BarcodeScannerProps {
  onSelectProduct: (product: ProductData) => void;
  onBarcodeNotFound: (barcode: string) => void;
}

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  onSelectProduct,
  onBarcodeNotFound
}) => {
  const [barcodeInput, setBarcodeInput] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [sampleProducts, setSampleProducts] = useState<ProductData[]>([]);
  const [searchResults, setSearchResults] = useState<ProductData[] | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerControlsRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/products')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('No se pudo cargar catálogo'))))
      .then((data) => {
        if (active && Array.isArray(data.items)) {
          setSampleProducts(data.items.slice(0, 8));
        }
      })
      .catch(() => {
        // Silent fallback if offline; user can still use label/octagon tab
      });
    return () => {
      active = false;
    };
  }, []);

  const stopCamera = () => {
    try {
      scannerControlsRef.current?.stop();
    } catch {
      // ignore stop cleanup error
    }
    scannerControlsRef.current = null;
    setCameraActive(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const lookupBarcode = async (rawCode: string) => {
    const clean = rawCode.replace(/\D/g, '');
    if (clean.length < 4) {
      setErrorMsg('Escribí los números del código de barras (por ejemplo, empieza con 779).');
      return;
    }

    setErrorMsg(null);
    setStatusMsg(`Buscando código ${clean}...`);
    setLoading(true);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (res.ok && data.found && data.product) {
        setStatusMsg(`Producto encontrado: ${data.product.nombre_producto}`);
        onSelectProduct(data.product);
      } else {
        setStatusMsg(null);
        setErrorMsg(
          data.message ||
            'Este código todavía no está cargado. Podés sacar una foto de la etiqueta o marcar sus sellos negros.'
        );
        onBarcodeNotFound(clean);
      }
    } catch {
      setStatusMsg(null);
      setErrorMsg('No pudimos consultar el código en este momento. Probá con la pestaña "Etiqueta o sellos".');
    } finally {
      setLoading(false);
    }
  };

  const startCamera = async () => {
    setCameraError(null);
    setErrorMsg(null);
    setCameraActive(true);
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const codeReader = new BrowserMultiFormatReader();
      // Wait a tick for video element to mount
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (!videoRef.current) return;

      const controls = await codeReader.decodeFromConstraints(
        { video: { facingMode: { ideal: 'environment' } } },
        videoRef.current,
        (result) => {
          if (result) {
            const text = result.getText();
            if (text) {
              stopCamera();
              setBarcodeInput(text);
              lookupBarcode(text);
            }
          }
        }
      );
      scannerControlsRef.current = controls;
    } catch {
      stopCamera();
      setCameraError(
        'No pudimos abrir la cámara en este dispositivo (revisá el permiso de cámara o ingresá el número debajo).'
      );
    }
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    lookupBarcode(barcodeInput);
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
          Apuntá al código de barras del envase (en Argentina suele empezar con <strong>779</strong>) o
          escribí el número.
        </p>

        <div style={{ marginBottom: '1rem' }}>
          {!cameraActive ? (
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={startCamera}
              disabled={loading}
            >
              <Camera size={24} aria-hidden="true" />
              Abrir cámara para escanear
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={stopCamera}
            >
              <CameraOff size={24} aria-hidden="true" />
              Cerrar cámara
            </button>
          )}
        </div>

        {cameraActive && (
          <div className="camera-box">
            <video
              ref={videoRef}
              className="camera-video"
              muted
              playsInline
              aria-label="Vista de cámara para leer código de barras"
            />
            <div className="camera-guide" aria-hidden="true" />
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
              O escribí el número del código de barras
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
              <button type="submit" className="btn btn-soft" disabled={loading}>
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

        {errorMsg && (
          <div className="alert-box alert-error" role="alert">
            {errorMsg}
          </div>
        )}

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
