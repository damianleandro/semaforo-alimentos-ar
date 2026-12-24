import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crop,
  Flashlight,
  FlashlightOff,
  Image as ImageIcon,
  RotateCw,
  RefreshCcw,
  SunMedium,
  AlertTriangle,
  X
} from 'lucide-react';
import {
  analyzeCanvasQuality,
  enhanceDocumentImage,
  type CropMargins,
  type DocumentFilterMode,
  type ImageQualityReport
} from '../utils/imagePreprocess';

export interface DocumentCaptureOutput {
  rawCanvas: HTMLCanvasElement;
  enhancedBlob: Blob;
  previewDataUrl: string;
  rotation: 0 | 90 | 180 | 270;
  crop: CropMargins;
  filterMode: DocumentFilterMode;
  quality: ImageQualityReport;
}

interface DocumentScannerModalProps {
  open: boolean;
  purpose: 'tabla' | 'sellos';
  onClose: () => void;
  onConfirm: (output: DocumentCaptureOutput) => void;
}

const DEFAULT_CROP: CropMargins = { top: 0, right: 0, bottom: 0, left: 0 };
const TIGHT_CROP: CropMargins = { top: 0.1, right: 0.08, bottom: 0.1, left: 0.08 };

export const DocumentScannerModal: React.FC<DocumentScannerModalProps> = ({
  open,
  purpose,
  onClose,
  onConfirm
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const qualityTimerRef = useRef<number | null>(null);
  const rawCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [step, setStep] = useState<'camera' | 'review'>('camera');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [liveQuality, setLiveQuality] = useState<ImageQualityReport | null>(null);

  const [filterMode, setFilterMode] = useState<DocumentFilterMode>(
    purpose === 'tabla' ? 'scanner' : 'original'
  );
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [tightCrop, setTightCrop] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [enhancedBlob, setEnhancedBlob] = useState<Blob | null>(null);
  const [reviewQuality, setReviewQuality] = useState<ImageQualityReport | null>(null);

  const stopCamera = useCallback(() => {
    if (qualityTimerRef.current !== null) {
      window.clearInterval(qualityTimerRef.current);
      qualityTimerRef.current = null;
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
    setTorchSupported(false);
    setTorchOn(false);
    setLiveQuality(null);
  }, []);

  const renderReview = useCallback(
    async (
      sourceCanvas: HTMLCanvasElement,
      mode: DocumentFilterMode,
      rot: 0 | 90 | 180 | 270,
      useTightCrop: boolean
    ) => {
      setProcessing(true);
      try {
        const res = await enhanceDocumentImage(sourceCanvas, {
          mode,
          rotation: rot,
          crop: useTightCrop ? TIGHT_CROP : DEFAULT_CROP,
          maxDim: 1500
        });
        setPreviewDataUrl(res.dataUrl);
        setEnhancedBlob(res.blob);
        setReviewQuality(res.quality);
      } finally {
        setProcessing(false);
      }
    },
    []
  );

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Este navegador no permite abrir el escáner en vivo. Tocá "Elegir foto o cámara del celular" debajo.'
      );
      return;
    }

    try {
      const tiers: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 }
          },
          audio: false
        },
        { video: { facingMode: 'environment' }, audio: false },
        { video: true, audio: false }
      ];

      let stream: MediaStream | null = null;
      let lastErr: unknown = null;
      for (const c of tiers) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(c);
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!stream) throw lastErr || new Error('Sin cámara');

      streamRef.current = stream;

      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        try {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            focusMode?: string[];
          };
          if (caps.torch) setTorchSupported(true);
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet]
            });
          }
        } catch {
          // optional camera hints
        }
      }

      await new Promise((r) => setTimeout(r, 60));
      const vid = videoRef.current;
      if (!vid || !streamRef.current) return;
      vid.srcObject = stream;
      await vid.play();

      const meterCanvas = document.createElement('canvas');
      const meterCtx = meterCanvas.getContext('2d', { willReadFrequently: true });
      qualityTimerRef.current = window.setInterval(() => {
        const v = videoRef.current;
        if (!v || v.readyState < 2 || v.videoWidth === 0 || !meterCtx) return;
        const sw = 240;
        const sh = Math.max(120, Math.round((v.videoHeight / v.videoWidth) * sw));
        meterCanvas.width = sw;
        meterCanvas.height = sh;
        meterCtx.drawImage(v, 0, 0, sw, sh);
        setLiveQuality(analyzeCanvasQuality(meterCanvas));
      }, 480);
    } catch (err: unknown) {
      stopCamera();
      const name =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Permiso de cámara bloqueado. Si abriste desde WhatsApp, elegí "Abrir en Chrome / Safari", o usá "Elegir foto o cámara del celular".'
        );
      } else {
        setCameraError(
          'No pudimos abrir el escáner en vivo. Podés usar "Elegir foto o cámara del celular" debajo y aplicar el filtro documento igual.'
        );
      }
    }
  }, [stopCamera]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      setStep('camera');
      setRotation(0);
      setTightCrop(false);
      setFilterMode(purpose === 'tabla' ? 'scanner' : 'original');
      setPreviewDataUrl(null);
      setEnhancedBlob(null);
      setReviewQuality(null);
      rawCanvasRef.current = null;
      if (!dlg.open) dlg.showModal();
      startCamera();
    } else {
      stopCamera();
      if (dlg.open) dlg.close();
    }
    return () => {
      stopCamera();
    };
  }, [open, purpose, startCamera, stopCamera]);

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

  const handleCaptureFrame = async () => {
    const vid = videoRef.current;
    if (!vid || vid.readyState < 2 || vid.videoWidth === 0) return;

    // Crop slightly to the visible document frame guide (central 88% width x 72% height)
    const sw = Math.floor(vid.videoWidth * 0.9);
    const sh = Math.floor(vid.videoHeight * 0.78);
    const sx = Math.floor((vid.videoWidth - sw) / 2);
    const sy = Math.floor((vid.videoHeight - sh) / 2);

    const cap = document.createElement('canvas');
    cap.width = sw;
    cap.height = sh;
    const ctx = cap.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, sw, sh);

    rawCanvasRef.current = cap;
    stopCamera();
    setStep('review');
    await renderReview(cap, filterMode, 0, false);
  };

  const handleFileFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    stopCamera();
    const bitmap = await createImageBitmap(file);
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const cap = document.createElement('canvas');
    cap.width = Math.max(1, Math.round(bitmap.width * scale));
    cap.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = cap.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return;
    }
    ctx.drawImage(bitmap, 0, 0, cap.width, cap.height);
    bitmap.close();

    rawCanvasRef.current = cap;
    setStep('review');
    setRotation(0);
    setTightCrop(false);
    await renderReview(cap, filterMode, 0, false);
  };

  const handleModeChange = async (mode: DocumentFilterMode) => {
    setFilterMode(mode);
    if (rawCanvasRef.current) {
      await renderReview(rawCanvasRef.current, mode, rotation, tightCrop);
    }
  };

  const handleRotate = async () => {
    const next = (((rotation + 90) % 360) as 0 | 90 | 180 | 270);
    setRotation(next);
    if (rawCanvasRef.current) {
      await renderReview(rawCanvasRef.current, filterMode, next, tightCrop);
    }
  };

  const handleToggleCrop = async () => {
    const next = !tightCrop;
    setTightCrop(next);
    if (rawCanvasRef.current) {
      await renderReview(rawCanvasRef.current, filterMode, rotation, next);
    }
  };

  const handleRetake = () => {
    rawCanvasRef.current = null;
    setPreviewDataUrl(null);
    setEnhancedBlob(null);
    setReviewQuality(null);
    setRotation(0);
    setTightCrop(false);
    setStep('camera');
    startCamera();
  };

  const handleUsePhoto = () => {
    if (!rawCanvasRef.current || !enhancedBlob || !previewDataUrl || !reviewQuality) return;
    onConfirm({
      rawCanvas: rawCanvasRef.current,
      enhancedBlob,
      previewDataUrl,
      rotation,
      crop: tightCrop ? TIGHT_CROP : DEFAULT_CROP,
      filterMode,
      quality: reviewQuality
    });
  };

  const title =
    purpose === 'tabla'
      ? 'Escáner de tabla nutricional'
      : 'Escáner de carteles negros (Ley 27.642)';

  return (
    <dialog
      ref={dialogRef}
      className="doc-scanner-dialog"
      aria-labelledby="doc-scanner-title"
      onCancel={(e) => {
        e.preventDefault();
        stopCamera();
        onClose();
      }}
    >
      <div className="doc-scanner-header">
        <h1 id="doc-scanner-title">{title}</h1>
        <button
          type="button"
          className="install-close-btn"
          aria-label="Cerrar escáner"
          onClick={() => {
            stopCamera();
            onClose();
          }}
        >
          <X size={24} aria-hidden="true" />
        </button>
      </div>

      {step === 'camera' && (
        <div className="doc-scanner-body">
          <p className="doc-scanner-hint">
            {purpose === 'tabla'
              ? 'Encuadrá la tabla nutricional bien recta, evitando reflejos de luz.'
              : 'Encuadrá los octógonos negros del frente ("EXCESO EN...").'}
          </p>

          {!cameraError ? (
            <div className="doc-viewfinder">
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                className="doc-video"
                aria-label="Vista en vivo del escáner de documento"
              />
              <div
                className={`doc-frame-guide ${purpose === 'sellos' ? 'is-seals' : ''} ${
                  liveQuality?.status === 'ok' ? 'is-sharp' : liveQuality?.status === 'mala' ? 'is-warn' : ''
                }`}
                aria-hidden="true"
              >
                <span className="corner tl" />
                <span className="corner tr" />
                <span className="corner bl" />
                <span className="corner br" />
              </div>

              <div className="doc-quality-pill" role="status" aria-live="polite">
                {!liveQuality ? (
                  <span>Calibrando imagen...</span>
                ) : liveQuality.status === 'ok' ? (
                  <span>✅ Buena luz y nitidez — tocá Capturar</span>
                ) : (
                  <span>
                    <SunMedium size={16} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                    {liveQuality.tips[0] || 'Ajustá el encuadre y la luz'}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="alert-box alert-error" role="alert">
              {cameraError}
            </div>
          )}

          <div className="doc-camera-controls">
            {!cameraError && (
              <button type="button" className="btn btn-primary btn-lg" onClick={handleCaptureFrame}>
                <Camera size={24} aria-hidden="true" />
                Capturar {purpose === 'tabla' ? 'tabla como documento' : 'carteles negros'}
              </button>
            )}

            <div className="doc-secondary-row">
              {torchSupported && !cameraError && (
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  aria-pressed={torchOn}
                  onClick={toggleTorch}
                >
                  {torchOn ? <FlashlightOff size={18} aria-hidden="true" /> : <Flashlight size={18} aria-hidden="true" />}
                  {torchOn ? 'Apagar linterna' : 'Linterna'}
                </button>
              )}

              <label
                htmlFor="doc-scanner-file-fallback"
                className="btn btn-soft btn-compact"
                style={{ cursor: 'pointer', flex: 1 }}
              >
                <ImageIcon size={18} aria-hidden="true" />
                Elegir foto o cámara del celular
              </label>
              <input
                id="doc-scanner-file-fallback"
                type="file"
                accept="image/*"
                capture="environment"
                className="visually-hidden"
                onChange={handleFileFallback}
              />
            </div>
          </div>
        </div>
      )}

      {step === 'review' && (
        <div className="doc-scanner-body">
          <div className="doc-review-stage">
            {processing ? (
              <div className="doc-processing">Mejorando contraste y quitando reflejos...</div>
            ) : (
              previewDataUrl && (
                <img
                  src={previewDataUrl}
                  alt={
                    purpose === 'tabla'
                      ? 'Vista previa mejorada de la tabla nutricional'
                      : 'Vista previa de los carteles negros capturados'
                  }
                />
              )
            )}
          </div>

          {reviewQuality && reviewQuality.tips.length > 0 && (
            <div className="alert-box doc-quality-alert" role="status">
              <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
              <div>
                <strong>Aviso de calidad:</strong> {reviewQuality.tips.join(' ')}
              </div>
            </div>
          )}

          <div className="doc-filter-row" role="group" aria-label="Filtro de documento">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              aria-pressed={filterMode === 'scanner'}
              onClick={() => handleModeChange('scanner')}
            >
              Escáner B/N
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              aria-pressed={filterMode === 'contrast'}
              onClick={() => handleModeChange('contrast')}
            >
              Alto contraste
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              aria-pressed={filterMode === 'original'}
              onClick={() => handleModeChange('original')}
            >
              Original
            </button>
          </div>

          <div className="doc-tools-row">
            <button type="button" className="btn btn-secondary btn-compact" onClick={handleRotate}>
              <RotateCw size={18} aria-hidden="true" />
              Girar 90°
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              aria-pressed={tightCrop}
              onClick={handleToggleCrop}
            >
              <Crop size={18} aria-hidden="true" />
              {tightCrop ? 'Sin recorte' : 'Recortar bordes'}
            </button>
          </div>

          <div className="doc-confirm-row">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={processing || !enhancedBlob}
              onClick={handleUsePhoto}
            >
              <Check size={24} aria-hidden="true" />
              {purpose === 'tabla' ? 'Usar y leer tabla nutricional' : 'Usar y detectar carteles negros'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleRetake}>
              <RefreshCcw size={20} aria-hidden="true" />
              Repetir foto
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
};
