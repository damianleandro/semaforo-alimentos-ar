import React, { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  where
} from 'firebase/firestore';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { ExternalLink, MessageSquarePlus, Trash2, ShieldCheck, LogOut } from 'lucide-react';
import {
  auth,
  db,
  ensureSignedInWithGoogle,
  getStandaloneBrowserUrl,
  handleFirestoreError,
  OperationType
} from '../firebase';
import type { FeedbackCategory, FeedbackItem } from '../types';
import { GITHUB_REPO_URL } from '../types';

interface FeedbackPortalProps {
  prefillBarcode?: string;
  prefillNote?: string;
}

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  usabilidad: 'Facilidad de uso / pantalla',
  producto: 'Error en un producto o etiqueta',
  regla_nutricional: 'Revisión nutricional (médicos / nutricionistas)',
  sugerencia: 'Idea o mejora nueva'
};

export const FeedbackPortal: React.FC<FeedbackPortalProps> = ({
  prefillBarcode = '',
  prefillNote = ''
}) => {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [category, setCategory] = useState<FeedbackCategory>('usabilidad');
  const [rating, setRating] = useState<number>(5);
  const [authorName, setAuthorName] = useState('');
  const [barcodeRef, setBarcodeRef] = useState(prefillBarcode);
  const [message, setMessage] = useState(prefillNote);
  const [isPublic, setIsPublic] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{
    type: 'success' | 'error';
    text: string;
    needsStandaloneTab?: boolean;
  } | null>(null);

  useEffect(() => {
    if (prefillBarcode) {
      setBarcodeRef(prefillBarcode);
      setCategory('producto');
    }
    if (prefillNote) {
      setMessage(prefillNote);
    }
  }, [prefillBarcode, prefillNote]);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (u?.displayName && !authorName) {
        setAuthorName(u.displayName.split(' ')[0].slice(0, 40));
      }
    });
    return () => unsubAuth();
  }, [authorName]);

  useEffect(() => {
    const qPublic = query(collection(db, 'feedback'), where('isPublic', '==', true));
    const unsub = onSnapshot(
      qPublic,
      (snap) => {
        const list: FeedbackItem[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || ''),
              authorName: String(data.authorName || 'Usuario'),
              category: (data.category as FeedbackCategory) || 'sugerencia',
              rating: Number(data.rating || 5),
              message: String(data.message || ''),
              barcodeRef: data.barcodeRef ? String(data.barcodeRef) : '',
              isPublic: Boolean(data.isPublic),
              createdAt: String(data.createdAt || '')
            };
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 30);
        setItems(list);
        setLoadingList(false);
      },
      (err) => {
        setLoadingList(false);
        try {
          handleFirestoreError(err, OperationType.LIST, 'feedback');
        } catch {
          // logged cleanly
        }
      }
    );
    return () => unsub();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMessage = message.trim();
    if (cleanMessage.length < 5) {
      setStatus({
        type: 'error',
        text: 'Contanos en al menos una frase breve qué mejorarías o qué ocurrió.'
      });
      return;
    }

    setSubmitting(true);
    setStatus(null);
    try {
      const signInRes = await ensureSignedInWithGoogle();
      if (!signInRes.user) {
        setStatus({
          type: 'error',
          text: signInRes.errorMessage || 'Iniciá sesión con Google para publicar tu comentario.',
          needsStandaloneTab: signInRes.needsStandaloneTab
        });
        return;
      }

      const display =
        authorName.trim().slice(0, 60) ||
        signInRes.user.displayName?.split(' ')[0]?.slice(0, 40) ||
        'Usuario';

      const docData = {
        ownerId: signInRes.user.uid,
        authorName: display,
        category,
        rating: Math.min(5, Math.max(1, Math.round(rating))),
        message: cleanMessage.slice(0, 1000),
        barcodeRef: barcodeRef.replace(/[^0-9A-Za-z_-]/g, '').slice(0, 32),
        isPublic,
        createdAt: new Date().toISOString()
      };

      try {
        await addDoc(collection(db, 'feedback'), docData);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'feedback');
      }

      setMessage('');
      setBarcodeRef('');
      setStatus({
        type: 'success',
        text: '¡Muchas gracias por tu aporte! Tu comentario ya quedó guardado para mejorar esta primera versión.'
      });
    } catch {
      setStatus({
        type: 'error',
        text: 'No pudimos guardar el comentario en este momento. También podés dejarlo en el portal de GitHub.'
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteOwn = async (feedbackId: string) => {
    try {
      await deleteDoc(doc(db, 'feedback', feedbackId));
      setStatus({
        type: 'success',
        text: 'Tu comentario fue eliminado.'
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `feedback/${feedbackId}`);
      } catch {
        setStatus({
          type: 'error',
          text: 'No pudimos eliminar el comentario en este momento.'
        });
      }
    }
  };

  return (
    <div>
      <section className="card" aria-labelledby="feedback-heading">
        <h2 id="feedback-heading">Opiniones y sugerencias de la comunidad</h2>
        <p style={{ marginTop: '-0.3rem', color: 'var(--ink-muted)' }}>
          Esta es una primera versión pública. Tu experiencia nos ayuda a hacerla más clara, útil y
          precisa para las familias en Argentina.
        </p>

        <div className="privacy-banner">
          <ShieldCheck size={24} aria-hidden="true" style={{ flexShrink: 0 }} />
          <div>
            <strong>Tu privacidad se mantiene intacta:</strong> las condiciones de salud que elegiste
            en tu celular <strong>nunca</strong> se envían con tus comentarios.
          </div>
        </div>

        <form onSubmit={handleSubmit} aria-labelledby="feedback-heading">
          <fieldset style={{ border: 'none', padding: 0, margin: '0 0 1.15rem' }}>
            <legend style={{ fontWeight: 700, marginBottom: '0.45rem' }}>
              ¿Qué tan fácil te resultó usar la aplicación? (1 = difícil, 5 = muy fácil)
            </legend>
            <div className="stars-row">
              {[1, 2, 3, 4, 5].map((num) => (
                <button
                  key={num}
                  type="button"
                  className="star-btn"
                  aria-pressed={rating === num}
                  onClick={() => setRating(num)}
                >
                  {num} ★
                </button>
              ))}
            </div>
          </fieldset>

          <div className="two-col-inputs">
            <div className="form-group">
              <label htmlFor="fb-category">Tema del comentario</label>
              <select
                id="fb-category"
                name="category"
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
              >
                {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="fb-author">Tu apodo o primer nombre (opcional)</label>
              <input
                id="fb-author"
                name="authorName"
                type="text"
                maxLength={60}
                placeholder="Ej: Marta, Juan, Nutricionista..."
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="fb-barcode">Código de barras relacionado (opcional)</label>
            <input
              id="fb-barcode"
              name="barcodeRef"
              type="text"
              inputMode="numeric"
              maxLength={32}
              placeholder="Ej: 779..."
              value={barcodeRef}
              onChange={(e) => setBarcodeRef(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="fb-message">Tu comentario o sugerencia *</label>
            <textarea
              id="fb-message"
              name="message"
              required
              minLength={5}
              maxLength={1000}
              placeholder="Contanos qué te gustó, si algún botón costó encontrar o si un producto necesita corrección..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>

          <div className="form-group" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.6rem' }}>
            <input
              id="fb-public"
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              style={{ width: '22px', height: '22px', accentColor: 'var(--primary)' }}
            />
            <label htmlFor="fb-public" style={{ fontWeight: 600 }}>
              Mostrar mi sugerencia en el muro público de mejoras
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
              <MessageSquarePlus size={24} aria-hidden="true" />
              {submitting
                ? 'Enviando comentario...'
                : user
                  ? 'Enviar comentario'
                  : 'Enviar comentario con Google'}
            </button>

            <a
              href={`${GITHUB_REPO_URL}/issues/new/choose`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary"
            >
              <ExternalLink size={20} aria-hidden="true" />
              Abrir reporte o sugerencia en GitHub
            </a>
          </div>
        </form>

        {user && (
          <div style={{ marginTop: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', fontSize: '0.85rem', color: 'var(--ink-muted)' }}>
            <span>Sesión iniciada para comentar ({user.displayName || 'Cuenta Google'})</span>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => signOut(auth)}
            >
              <LogOut size={16} aria-hidden="true" />
              Cerrar sesión
            </button>
          </div>
        )}

        {status && (
          <div
            className={`alert-box ${status.type === 'success' ? 'alert-success' : 'alert-error'}`}
            role={status.type === 'error' ? 'alert' : 'status'}
          >
            <p style={{ margin: 0 }}>{status.text}</p>
            {status.needsStandaloneTab && (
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
      </section>

      <section className="card" aria-labelledby="community-wall-heading">
        <h2 id="community-wall-heading">Muro reciente de aportes ({items.length})</h2>
        {loadingList ? (
          <p style={{ color: 'var(--ink-muted)' }}>Cargando comentarios de la comunidad...</p>
        ) : items.length === 0 ? (
          <p style={{ color: 'var(--ink-muted)' }}>
            Todavía no hay comentarios publicados. ¡Podés ser la primera persona en dejar tu opinión arriba!
          </p>
        ) : (
          <ul className="feedback-list">
            {items.map((item) => (
              <li key={item.id} className="feedback-card">
                <div className="feedback-meta">
                  <span>
                    <strong>{item.authorName}</strong> · {CATEGORY_LABELS[item.category] || item.category}
                  </span>
                  <span>
                    {'★'.repeat(Math.min(5, Math.max(1, item.rating)))} ({item.rating}/5) ·{' '}
                    {item.createdAt.slice(0, 10)}
                  </span>
                </div>
                <p style={{ margin: '0.2rem 0 0' }}>{item.message}</p>
                {item.barcodeRef && (
                  <p style={{ margin: '0.4rem 0 0', fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
                    Código de producto: {item.barcodeRef}
                  </p>
                )}
                {user && user.uid === item.ownerId && (
                  <div style={{ marginTop: '0.6rem' }}>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-compact"
                      onClick={() => handleDeleteOwn(item.id)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      Borrar mi comentario
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
