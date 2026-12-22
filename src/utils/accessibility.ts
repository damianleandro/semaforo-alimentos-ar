import type { ProductData, VerdictResult } from '../types';

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function stopSpeaking(): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore speech cancel errors
  }
}

function pickSpanishVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const preferredOrder = ['es-ar', 'es-uy', 'es-419', 'es-es', 'es'];
  for (const tag of preferredOrder) {
    const found = voices.find((v) => v.lang.toLowerCase().startsWith(tag));
    if (found) return found;
  }
  return null;
}

export function buildVerdictSpeechText(product: ProductData, verdict: VerdictResult): string {
  const parts: string[] = [];
  parts.push(`Resultado para ${product.nombre_producto}.`);
  parts.push(`Semáforo: ${verdict.headline}.`);
  parts.push(verdict.summarySentence);

  if (verdict.breakdown.length > 0) {
    parts.push('Detalle según tus condiciones:');
    for (const item of verdict.breakdown) {
      const estado =
        item.level === 'verde'
          ? 'podés consumirlo'
          : item.level === 'amarillo'
            ? 'con moderación'
            : item.level === 'rojo'
              ? 'mejor evitarlo'
              : 'falta información';
      parts.push(`Para ${item.conditionLabel}: ${estado}. ${item.reason}`);
    }
  }

  parts.push(`Sugerencia práctica: ${verdict.practicalSuggestion}`);

  if (verdict.levothyroxineAlert) {
    parts.push(`Recordatorio de horario para tiroides: ${verdict.levothyroxineAlert}`);
  }

  return parts.join(' ');
}

export function speakVerdict(
  product: ProductData,
  verdict: VerdictResult,
  callbacks?: { onStart?: () => void; onEnd?: () => void }
): boolean {
  if (!isSpeechSupported()) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(buildVerdictSpeechText(product, verdict));
    utterance.lang = 'es-AR';
    utterance.rate = 0.92; // Calm, clear pace for older adults
    utterance.pitch = 1.0;

    const voice = pickSpanishVoice();
    if (voice) {
      utterance.voice = voice;
    }

    utterance.onstart = () => callbacks?.onStart?.();
    utterance.onend = () => callbacks?.onEnd?.();
    utterance.onerror = () => callbacks?.onEnd?.();

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    callbacks?.onEnd?.();
    return false;
  }
}

/**
 * Multi-sensory scan confirmation (gentle beep + vibration) so people with
 * low vision or motor tremor know immediately when a barcode was captured.
 */
export function notifyScanSuccess(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([60, 40, 80]);
    }
  } catch {
    // vibration not supported
  }

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(780, now);
    osc.frequency.setValueAtTime(1040, now + 0.08);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.23);
    setTimeout(() => ctx.close().catch(() => {}), 400);
  } catch {
    // audio context blocked or unavailable
  }
}

/**
 * Validates EAN-13, EAN-8, and UPC-A check digits so blurry frames
 * never trigger false product lookups.
 */
export function isValidRetailBarcode(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(digits.length)) {
    return false;
  }
  const nums = digits.split('').map(Number);
  const checkDigit = nums[nums.length - 1];
  let sum = 0;
  // Standard GS1 modulo-10 weight from right to left (excluding check digit): 3, 1, 3, 1...
  for (let i = nums.length - 2, pos = 0; i >= 0; i--, pos++) {
    sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return checkDigit === expected;
}
