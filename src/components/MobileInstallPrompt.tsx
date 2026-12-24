import React, { useEffect, useState } from 'react';
import { Download, Smartphone, Share, X, AlertCircle } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'semaforo_ar_install_dismissed_v1';

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isWebkit = /WebKit/i.test(ua);
  const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && isWebkit && !isOtherBrowser;
}

function isInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /WhatsApp|FBAN|FBAV|Instagram|Line|MicroMessenger/i.test(navigator.userAgent);
}

export const MobileInstallPrompt: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DISMISS_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [standalone] = useState<boolean>(() => isStandaloneMode());
  const [iosGuide] = useState<boolean>(() => isIosSafari() && !isStandaloneMode());
  const [inAppBrowser] = useState<boolean>(() => isInAppWebView());
  const [installedMsg, setInstalledMsg] = useState(false);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferredPrompt(null);
      setInstalledMsg(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, 'true');
    } catch {
      // ignore storage restrictions
    }
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
        setInstalledMsg(true);
      }
    } catch {
      setDeferredPrompt(null);
    }
  };

  if (installedMsg) {
    return (
      <aside className="install-banner install-success" role="status">
        <Smartphone size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span>
          <strong>¡Listo!</strong> Ya agregaste Semáforo AR a la pantalla de inicio de tu celular.
        </span>
      </aside>
    );
  }

  if (standalone || dismissed) {
    return null;
  }

  if (inAppBrowser) {
    return (
      <aside className="install-banner install-warning" aria-label="Recomendación para celular">
        <AlertCircle size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
        <div className="install-banner-body">
          <strong>Para usar la cámara e instalarla en tu celular:</strong> tocá los{' '}
          <strong>3 puntitos</strong> arriba y elegí <strong>Abrir en Chrome / Safari</strong>.
        </div>
        <button
          type="button"
          className="install-close-btn"
          aria-label="Cerrar aviso"
          onClick={handleDismiss}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </aside>
    );
  }

  if (deferredPrompt) {
    return (
      <aside className="install-banner" aria-label="Instalar aplicación en el celular">
        <Smartphone size={24} aria-hidden="true" style={{ flexShrink: 0 }} />
        <div className="install-banner-body">
          <strong>Usala como app en tu celular</strong>
          <span className="install-banner-sub">
            Acceso rápido desde tu pantalla de inicio, liviana y sin ocupar espacio.
          </span>
        </div>
        <div className="install-banner-actions">
          <button
            type="button"
            className="btn btn-primary btn-compact"
            onClick={handleInstallClick}
          >
            <Download size={18} aria-hidden="true" />
            Instalar
          </button>
          <button
            type="button"
            className="install-close-btn"
            aria-label="Cerrar aviso de instalación"
            onClick={handleDismiss}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      </aside>
    );
  }

  if (iosGuide) {
    return (
      <aside className="install-banner" aria-label="Cómo agregar la app en iPhone o iPad">
        <Share size={22} aria-hidden="true" style={{ flexShrink: 0 }} />
        <div className="install-banner-body">
          <strong>Agregala a tu iPhone / iPad:</strong> tocá{' '}
          <strong>Compartir</strong> abajo y elegí{' '}
          <strong>Agregar a pantalla de inicio</strong>.
        </div>
        <button
          type="button"
          className="install-close-btn"
          aria-label="Cerrar guía"
          onClick={handleDismiss}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </aside>
    );
  }

  return null;
};
