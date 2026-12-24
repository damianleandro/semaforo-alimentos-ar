import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanBarcode,
  FileSearch,
  MessageSquareHeart,
  SlidersHorizontal,
  Share2,
  Trash2,
  BookOpenCheck,
  ExternalLink,
  Check,
  Contrast,
  Volume2
} from 'lucide-react';
import { evaluateProduct, RULES_CONFIG } from './engine/evaluator';
import { OnboardingProfile } from './components/OnboardingProfile';
import { BarcodeScanner } from './components/BarcodeScanner';
import { LabelAnalyzer } from './components/LabelAnalyzer';
import { VerdictCard } from './components/VerdictCard';
import { FeedbackPortal } from './components/FeedbackPortal';
import { MobileInstallPrompt } from './components/MobileInstallPrompt';
import { isSpeechSupported, stopSpeaking } from './utils/accessibility';
import type { LabelPrefill, LocalProfile, ProductData } from './types';
import { CONDITION_META, GITHUB_REPO_URL } from './types';

const PROFILE_STORAGE_KEY = 'semaforo_alimentos_ar_perfil_v1';
const RECENT_STORAGE_KEY = 'semaforo_alimentos_ar_recientes_v1';
const A11Y_PREFS_KEY = 'semaforo_alimentos_ar_a11y_v1';

type ActiveTab = 'scan' | 'label' | 'feedback';
type TextScale = 'normal' | 'large' | 'xlarge';

interface A11yPrefs {
  textScale: TextScale;
  highContrast: boolean;
  autoSpeak: boolean;
}

function loadLocalProfile(): LocalProfile | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.condiciones)) return null;
    return {
      condiciones: parsed.condiciones,
      toma_levotiroxina: Boolean(parsed.toma_levotiroxina),
      levotiroxina_opcion: parsed.levotiroxina_opcion || (parsed.toma_levotiroxina ? 'si' : 'no_responder'),
      actualizado: parsed.actualizado || new Date().toISOString().slice(0, 10)
    };
  } catch {
    return null;
  }
}

function loadRecentProducts(): ProductData[] {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

function loadA11yPrefs(): A11yPrefs {
  try {
    const raw = window.localStorage.getItem(A11Y_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        textScale:
          parsed.textScale === 'large' || parsed.textScale === 'xlarge' ? parsed.textScale : 'normal',
        highContrast: Boolean(parsed.highContrast),
        autoSpeak: Boolean(parsed.autoSpeak)
      };
    }
  } catch {
    // ignore
  }
  return { textScale: 'normal', highContrast: false, autoSpeak: false };
}

export function App() {
  const [profile, setProfile] = useState<LocalProfile | null>(() => loadLocalProfile());
  const [editingProfile, setEditingProfile] = useState<boolean>(() => !loadLocalProfile());
  const [recentProducts, setRecentProducts] = useState<ProductData[]>(() => loadRecentProducts());
  const [a11y, setA11y] = useState<A11yPrefs>(() => loadA11yPrefs());

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      const t = new URLSearchParams(window.location.search).get('tab');
      if (t === 'scan' || t === 'label' || t === 'feedback') return t;
    } catch {
      // ignore
    }
    return 'scan';
  });
  const [selectedProduct, setSelectedProduct] = useState<ProductData | null>(null);
  const [labelPrefill, setLabelPrefill] = useState<LabelPrefill>({});
  const [feedbackPrefill, setFeedbackPrefill] = useState<{ barcode: string; note: string }>({
    barcode: '',
    note: ''
  });
  const [shareCopied, setShareCopied] = useState(false);

  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);
  const rulesDialogRef = useRef<HTMLDialogElement | null>(null);
  const speechAvailable = isSpeechSupported();

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('large-text', a11y.textScale === 'large');
    root.classList.toggle('xlarge-text', a11y.textScale === 'xlarge');
    root.classList.toggle('high-contrast', a11y.highContrast);
    try {
      window.localStorage.setItem(A11Y_PREFS_KEY, JSON.stringify(a11y));
    } catch {
      // ignore storage quota
    }
  }, [a11y]);

  useEffect(() => {
    if (editingProfile) {
      document.title = 'Elegí tus condiciones | Semáforo de Alimentos AR';
    } else if (activeTab === 'feedback') {
      document.title = 'Opiniones y feedback | Semáforo de Alimentos AR';
    } else if (activeTab === 'label') {
      document.title = 'Leer etiqueta y sellos | Semáforo de Alimentos AR';
    } else {
      document.title = 'Semáforo de Alimentos AR — Guía clara y anónima de etiquetas';
    }
  }, [editingProfile, activeTab]);

  // Listen for native <dialog> returnValue cleanly (Modern Web Guidance)
  useEffect(() => {
    const dlg = deleteDialogRef.current;
    if (!dlg) return;
    const onClose = () => {
      if (dlg.returnValue === 'delete') {
        stopSpeaking();
        try {
          window.localStorage.removeItem(PROFILE_STORAGE_KEY);
          window.localStorage.removeItem(RECENT_STORAGE_KEY);
          window.localStorage.removeItem(A11Y_PREFS_KEY);
        } catch {
          // ignore
        }
        setProfile(null);
        setRecentProducts([]);
        setSelectedProduct(null);
        setA11y({ textScale: 'normal', highContrast: false, autoSpeak: false });
        setEditingProfile(true);
      }
      dlg.returnValue = '';
    };
    dlg.addEventListener('close', onClose);
    return () => dlg.removeEventListener('close', onClose);
  }, []);

  const handleSaveProfile = (next: LocalProfile) => {
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage restrictions
    }
    setProfile(next);
    setEditingProfile(false);
  };

  const handleSelectProduct = (prod: ProductData) => {
    setSelectedProduct(prod);
    setRecentProducts((prev) => {
      const filtered = prev.filter(
        (p) =>
          !(
            p.codigo_barras === prod.codigo_barras &&
            p.nombre_producto === prod.nombre_producto
          )
      );
      const next = [prod, ...filtered].slice(0, 8);
      try {
        window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const cycleTextScale = () => {
    setA11y((prev) => ({
      ...prev,
      textScale:
        prev.textScale === 'normal'
          ? 'large'
          : prev.textScale === 'large'
            ? 'xlarge'
            : 'normal'
    }));
  };

  const textScaleLabel =
    a11y.textScale === 'normal'
      ? 'Letra: Normal (A)'
      : a11y.textScale === 'large'
        ? 'Letra: Grande (A+)'
        : 'Letra: Extra grande (A++)';

  const verdict = useMemo(() => {
    if (!selectedProduct || !profile) return null;
    return evaluateProduct(selectedProduct, profile);
  }, [selectedProduct, profile]);

  const handleShare = async () => {
    const shareUrl = window.location.origin;
    const shareData = {
      title: 'Semáforo de Alimentos AR',
      text: 'Probá esta guía gratuita y anónima para revisar alimentos según presión alta, diabetes, hipotiroidismo y sellos negros (Ley 27.642).',
      url: shareUrl
    };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch {
        // user cancelled or unavailable; fall through to copy
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 3000);
    } catch {
      // fallback: do nothing
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    const tabs: ActiveTab[] = ['scan', 'label', 'feedback'];
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveTab(tabs[(idx + 1) % tabs.length]);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab(tabs[(idx - 1 + tabs.length) % tabs.length]);
    }
  };

  return (
    <div className="app-shell">
      <a href="#contenido-principal" className="skip-link visually-hidden">
        Saltar al contenido principal
      </a>

      <header className="site-header">
        <div className="header-top">
          <div className="brand">
            <div className="traffic-dots" aria-hidden="true">
              <span className="dot-r" />
              <span className="dot-y" />
              <span className="dot-g" />
            </div>
            <div>
              <p className="brand-title">Semáforo de Alimentos AR</p>
              <p className="brand-subtitle">
                Guía simple y anónima de etiquetas y sellos negros (Ley N.° 27.642)
              </p>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-soft btn-compact"
            onClick={handleShare}
          >
            {shareCopied ? <Check size={18} aria-hidden="true" /> : <Share2 size={18} aria-hidden="true" />}
            {shareCopied ? 'Enlace copiado' : 'Compartir'}
          </button>
        </div>

        {/* Dedicated Accessibility Toolbar for older adults & users with visual/motor disabilities */}
        <div className="a11y-toolbar" role="region" aria-label="Opciones de accesibilidad y lectura">
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            aria-pressed={a11y.textScale !== 'normal'}
            onClick={cycleTextScale}
          >
            {textScaleLabel}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-compact"
            aria-pressed={a11y.highContrast}
            onClick={() => setA11y((prev) => ({ ...prev, highContrast: !prev.highContrast }))}
          >
            <Contrast size={18} aria-hidden="true" />
            {a11y.highContrast ? 'Alto contraste: SÍ' : 'Alto contraste'}
          </button>

          {speechAvailable && (
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              aria-pressed={a11y.autoSpeak}
              onClick={() => {
                setA11y((prev) => {
                  const next = !prev.autoSpeak;
                  if (!next) stopSpeaking();
                  return { ...prev, autoSpeak: next };
                });
              }}
            >
              <Volume2 size={18} aria-hidden="true" />
              {a11y.autoSpeak ? 'Voz automática: SÍ' : 'Voz automática'}
            </button>
          )}
        </div>

        {profile && !editingProfile && (
          <div className="profile-bar">
            <div className="profile-pills" aria-label="Tus condiciones activas en este dispositivo">
              <span style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--ink-muted)' }}>
                Cuidando:
              </span>
              {profile.condiciones.map((c) => (
                <span key={c} className="pill">
                  {CONDITION_META[c].shortLabel}
                </span>
              ))}
              {profile.toma_levotiroxina && (
                <span className="pill pill-muted">Recordatorio levotiroxina</span>
              )}
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => setEditingProfile(true)}
            >
              <SlidersHorizontal size={18} aria-hidden="true" />
              Cambiar mis condiciones
            </button>
          </div>
        )}
      </header>

      <MobileInstallPrompt />

      <main id="contenido-principal">
        {editingProfile || !profile ? (
          <OnboardingProfile
            initialProfile={profile}
            onSave={handleSaveProfile}
            onCancel={profile ? () => setEditingProfile(false) : undefined}
          />
        ) : (
          <>
            <h1 className="visually-hidden">Consulta de alimentos con semáforo nutricional</h1>

            <nav aria-label="Modos de consulta">
              <div className="tabs-nav" role="tablist">
                <button
                  type="button"
                  role="tab"
                  id="tab-scan"
                  aria-selected={activeTab === 'scan'}
                  aria-controls="panel-scan"
                  className="tab-btn"
                  onClick={() => setActiveTab('scan')}
                  onKeyDown={(e) => handleTabKeyDown(e, 0)}
                >
                  <ScanBarcode size={22} aria-hidden="true" />
                  <span>Escanear / Buscar</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  id="tab-label"
                  aria-selected={activeTab === 'label'}
                  aria-controls="panel-label"
                  className="tab-btn"
                  onClick={() => setActiveTab('label')}
                  onKeyDown={(e) => handleTabKeyDown(e, 1)}
                >
                  <FileSearch size={22} aria-hidden="true" />
                  <span>Código + Foto</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  id="tab-feedback"
                  aria-selected={activeTab === 'feedback'}
                  aria-controls="panel-feedback"
                  className="tab-btn"
                  onClick={() => setActiveTab('feedback')}
                  onKeyDown={(e) => handleTabKeyDown(e, 2)}
                >
                  <MessageSquareHeart size={22} aria-hidden="true" />
                  <span>Opiniones y ayuda</span>
                </button>
              </div>
            </nav>

            {selectedProduct && verdict && activeTab !== 'feedback' && (
              <VerdictCard
                product={selectedProduct}
                verdict={verdict}
                autoSpeak={a11y.autoSpeak}
                onScanAnother={() => {
                  stopSpeaking();
                  setSelectedProduct(null);
                }}
                onGoToLabelPhoto={(prefill) => {
                  stopSpeaking();
                  setLabelPrefill(prefill);
                  setSelectedProduct(null);
                  setActiveTab('label');
                }}
                onReportIssue={(code, name) => {
                  stopSpeaking();
                  setFeedbackPrefill({
                    barcode: code === 'MANUAL' ? '' : code,
                    note: `Revisar información del producto "${name}": `
                  });
                  setActiveTab('feedback');
                }}
              />
            )}

            <div
              id="panel-scan"
              role="tabpanel"
              aria-labelledby="tab-scan"
              hidden={activeTab !== 'scan'}
            >
              <BarcodeScanner
                profile={profile}
                recentProducts={recentProducts}
                onSelectProduct={handleSelectProduct}
                onOpenBarcodePlusPhoto={(code) => {
                  stopSpeaking();
                  setLabelPrefill(code ? { barcode: code } : {});
                  setSelectedProduct(null);
                  setActiveTab('label');
                }}
              />
            </div>

            <div
              id="panel-label"
              role="tabpanel"
              aria-labelledby="tab-label"
              hidden={activeTab !== 'label'}
            >
              <LabelAnalyzer
                prefill={labelPrefill}
                onEvaluateProduct={handleSelectProduct}
              />
            </div>

            <div
              id="panel-feedback"
              role="tabpanel"
              aria-labelledby="tab-feedback"
              hidden={activeTab !== 'feedback'}
            >
              <FeedbackPortal
                prefillBarcode={feedbackPrefill.barcode}
                prefillNote={feedbackPrefill.note}
              />
            </div>
          </>
        )}
      </main>

      <footer className="site-footer">
        <p className="footer-disclaimer">
          Aviso sanitario importante: esta herramienta es una guía informativa orientativa basada en
          la etiqueta del envase y la Ley N.° 27.642. No reemplaza la consulta ni las indicaciones de
          tu médico o licenciado en nutrición.
        </p>
        <p style={{ margin: '0.35rem 0 0' }}>
          Tus condiciones de salud e historial reciente se guardan únicamente en este dispositivo.
        </p>
        <p style={{ margin: '0.35rem 0 0', fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
          Fuentes abiertas de datos:{' '}
          <a
            href="https://world.openfoodfacts.org"
            target="_blank"
            rel="noopener noreferrer"
          >
            Open Food Facts
          </a>{' '}
          (ODbL / DbCL) y{' '}
          <a
            href="https://datos.produccion.gob.ar/dataset/sepa-precios"
            target="_blank"
            rel="noopener noreferrer"
          >
            Precios Claros — Base SEPA
          </a>{' '}
          (CC BY 4.0). Si falta un nutriente, se muestra como dato faltante (no se estima ni inventa).
        </p>
        <div className="footer-actions">
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={() => rulesDialogRef.current?.showModal()}
          >
            <BookOpenCheck size={18} aria-hidden="true" />
            Ver criterios nutricionales (editables)
          </button>

          {profile && (
            <button
              type="button"
              className="btn btn-danger-outline btn-compact"
              onClick={() => deleteDialogRef.current?.showModal()}
            >
              <Trash2 size={18} aria-hidden="true" />
              Borrar mis datos de este celular
            </button>
          )}

          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-compact"
          >
            <ExternalLink size={18} aria-hidden="true" />
            Portal GitHub (código y sugerencias)
          </a>
        </div>
      </footer>

      {profile && !editingProfile && (
        <nav className="mobile-bottom-nav" aria-label="Navegación rápida móvil">
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'scan' ? 'is-active' : ''}`}
            aria-current={activeTab === 'scan' ? 'page' : undefined}
            onClick={() => {
              setActiveTab('scan');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <ScanBarcode size={24} aria-hidden="true" />
            <span>Escanear</span>
          </button>

          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'label' ? 'is-active' : ''}`}
            aria-current={activeTab === 'label' ? 'page' : undefined}
            onClick={() => {
              setActiveTab('label');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <FileSearch size={24} aria-hidden="true" />
            <span>Foto</span>
          </button>

          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'feedback' ? 'is-active' : ''}`}
            aria-current={activeTab === 'feedback' ? 'page' : undefined}
            onClick={() => {
              setActiveTab('feedback');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <MessageSquareHeart size={24} aria-hidden="true" />
            <span>Opiniones</span>
          </button>

          <button
            type="button"
            className="mobile-nav-btn"
            onClick={() => setEditingProfile(true)}
          >
            <SlidersHorizontal size={24} aria-hidden="true" />
            <span>Perfil</span>
          </button>
        </nav>
      )}

      {/* Native confirmation modal for deleting local health profile & recent history */}
      <dialog ref={deleteDialogRef} aria-labelledby="delete-dialog-title">
        <h1 id="delete-dialog-title">¿Borrar tus datos de este dispositivo?</h1>
        <p>
          Se eliminarán las condiciones de salud, tus preferencias visuales y el historial reciente
          guardados en este navegador, y volverás a la pantalla inicial anónima.
        </p>
        <form method="dialog" className="dialog-actions">
          <button type="submit" value="cancel" className="btn btn-secondary" autoFocus>
            Cancelar
          </button>
          <button type="submit" value="delete" className="btn btn-danger">
            Sí, borrar mis datos locales
          </button>
        </form>
      </dialog>

      {/* Native modal showing editable nutritional rules for transparency & professional review */}
      <dialog ref={rulesDialogRef} aria-labelledby="rules-dialog-title">
        <h1 id="rules-dialog-title">Criterios nutricionales base (versión editable)</h1>
        <p style={{ color: 'var(--ink-muted)' }}>{RULES_CONFIG.aviso_validacion}</p>
        <ul style={{ paddingLeft: '1.2rem' }}>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Hipertensión:</strong> Verde hasta {RULES_CONFIG.hipertension.sodio_bajo_max_mg_100g} mg sodio/100 g;
            Amarillo hasta {RULES_CONFIG.hipertension.sodio_moderado_max_mg_100g} mg;
            Rojo desde {RULES_CONFIG.hipertension.sodio_alto_min_mg_100g} mg o sello <em>Exceso en sodio</em>.
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Diabetes:</strong> Verde hasta {RULES_CONFIG.diabetes.azucares_bajo_max_g_100g} g azúcares/100 g;
            Amarillo hasta {RULES_CONFIG.diabetes.azucares_moderado_max_g_100g} g o carbohidratos refinados con baja fibra;
            Rojo desde {RULES_CONFIG.diabetes.azucares_alto_min_g_100g} g o sello <em>Exceso en azúcares</em>.
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Hipotiroidismo (levotiroxina):</strong> Aviso de separación horaria cuando figuran soja, salvado/fibra concentrada, calcio o hierro fortificado.
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Colesterol:</strong> Verde hasta {RULES_CONFIG.colesterol.grasas_saturadas_bajo_max_g_100g} g grasas saturadas/100 g;
            Amarillo hasta {RULES_CONFIG.colesterol.grasas_saturadas_moderado_max_g_100g} g;
            Rojo desde {RULES_CONFIG.colesterol.grasas_saturadas_alto_min_g_100g} g, grasas trans o sello <em>Exceso en grasas saturadas</em>.
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Dato faltante:</strong> Si falta un nutriente crítico para tus condiciones, nunca asumimos verde: mostramos <em>FALTA INFORMACIÓN</em>.
          </li>
        </ul>
        <p style={{ fontSize: '0.88rem' }}>
          ¿Sos profesional de la salud y querés proponer ajustes en estos umbrales?{' '}
          <a
            href={`${GITHUB_REPO_URL}/issues/new?template=revision-nutricional.yml`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Sugerir revisión profesional en GitHub
          </a>
          .
        </p>
        <form method="dialog" className="dialog-actions">
          <button type="submit" value="close" className="btn btn-primary" autoFocus>
            Entendido
          </button>
        </form>
      </dialog>
    </div>
  );
}

export default App;
