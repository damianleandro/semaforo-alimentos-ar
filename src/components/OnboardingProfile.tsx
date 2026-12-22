import React, { useState } from 'react';
import { Check, ShieldCheck } from 'lucide-react';
import type { ConditionId, LevotiroxinaOption, LocalProfile } from '../types';
import { CONDITION_META } from '../types';

interface OnboardingProfileProps {
  initialProfile: LocalProfile | null;
  onSave: (profile: LocalProfile) => void;
  onCancel?: () => void;
}

const ORDERED_CONDITIONS: ConditionId[] = [
  'hipertension',
  'diabetes',
  'hipotiroidismo',
  'celiaquia',
  'colesterol',
  'general'
];

export const OnboardingProfile: React.FC<OnboardingProfileProps> = ({
  initialProfile,
  onSave,
  onCancel
}) => {
  const [selected, setSelected] = useState<ConditionId[]>(
    initialProfile?.condiciones ?? []
  );
  const [levoOption, setLevoOption] = useState<LevotiroxinaOption>(
    initialProfile?.levotiroxina_opcion ?? 'no_responder'
  );

  const toggleCondition = (id: ConditionId) => {
    setSelected((prev) => {
      if (id === 'general') {
        return prev.includes('general') ? [] : ['general'];
      }
      const withoutGeneral = prev.filter((c) => c !== 'general');
      if (withoutGeneral.includes(id)) {
        return withoutGeneral.filter((c) => c !== id);
      }
      return [...withoutGeneral, id];
    });
  };

  const hasHipotiroidismo = selected.includes('hipotiroidismo');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalConditions: ConditionId[] =
      selected.length > 0 ? selected : ['general'];
    const profile: LocalProfile = {
      condiciones: finalConditions,
      toma_levotiroxina: hasHipotiroidismo && levoOption === 'si',
      levotiroxina_opcion: hasHipotiroidismo ? levoOption : 'no_responder',
      actualizado: new Date().toISOString().slice(0, 10)
    };
    onSave(profile);
  };

  return (
    <section className="card" aria-labelledby="onboarding-heading">
      <div className="privacy-banner">
        <ShieldCheck size={28} aria-hidden="true" style={{ flexShrink: 0 }} />
        <div>
          <strong>100% anónimo en este dispositivo.</strong> No te pedimos nombre, correo,
          teléfono ni DNI. Tus elecciones se guardan solo acá y las podés cambiar o borrar cuando
          quieras.
        </div>
      </div>

      <h1 id="onboarding-heading" tabIndex={-1}>
        ¿Qué cuidás en tu alimentación?
      </h1>
      <p style={{ marginTop: '-0.35rem', color: 'var(--ink-muted)' }}>
        Podés marcar una o más opciones. Si no marcás ninguna, usamos los sellos negros de la
        Ley N.° 27.642 como guía simple.
      </p>

      <form onSubmit={handleSubmit} aria-labelledby="onboarding-heading">
        <div className="condition-grid">
          {ORDERED_CONDITIONS.map((id) => {
            const meta = CONDITION_META[id];
            const isChecked = selected.includes(id);
            const inputId = `cond-${id}`;
            return (
              <div className="condition-option" key={id}>
                <input
                  id={inputId}
                  name="condiciones"
                  type="checkbox"
                  value={id}
                  checked={isChecked}
                  onChange={() => toggleCondition(id)}
                  className="visually-hidden condition-checkbox"
                />
                <label htmlFor={inputId} className="condition-label">
                  <span className="check-box-visual" aria-hidden="true">
                    {isChecked && <Check size={18} strokeWidth={3} />}
                  </span>
                  <span>
                    <span className="condition-title">{meta.label}</span>
                    <span className="condition-hint">{meta.hint}</span>
                  </span>
                </label>
              </div>
            );
          })}
        </div>

        {hasHipotiroidismo && (
          <fieldset className="fieldset-card">
            <legend>¿Tomás medicación para la tiroides (ej. levotiroxina)?</legend>
            <p style={{ margin: '0.25rem 0 0.5rem', fontSize: '0.9rem' }}>
              Si marcás &quot;Sí&quot;, te avisamos cuando un alimento tiene soja, fibra concentrada,
              calcio o hierro para separarlo del horario de la pastilla.
            </p>
            <div className="radio-row">
              <label className="radio-chip" htmlFor="levo-si">
                <input
                  id="levo-si"
                  type="radio"
                  name="levotiroxina"
                  value="si"
                  checked={levoOption === 'si'}
                  onChange={() => setLevoOption('si')}
                />
                <span>Sí, tomo</span>
              </label>

              <label className="radio-chip" htmlFor="levo-no">
                <input
                  id="levo-no"
                  type="radio"
                  name="levotiroxina"
                  value="no"
                  checked={levoOption === 'no'}
                  onChange={() => setLevoOption('no')}
                />
                <span>No</span>
              </label>

              <label className="radio-chip" htmlFor="levo-prefiero">
                <input
                  id="levo-prefiero"
                  type="radio"
                  name="levotiroxina"
                  value="no_responder"
                  checked={levoOption === 'no_responder'}
                  onChange={() => setLevoOption('no_responder')}
                />
                <span>Prefiero no decir</span>
              </label>
            </div>
          </fieldset>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <button type="submit" className="btn btn-primary btn-lg">
            {initialProfile ? 'Guardar mis condiciones' : 'Empezar a consultar alimentos'}
          </button>
          {onCancel && (
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              Volver sin cambios
            </button>
          )}
        </div>
      </form>
    </section>
  );
};
