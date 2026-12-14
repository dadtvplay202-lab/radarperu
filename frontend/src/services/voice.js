/**
 * Guía de voz en español (Web Speech API) con desbloqueo para móviles,
 * selección de voz en español y avisos anticipados antes de cada giro.
 */

let speakTimer = null;
export const VOICE_STARTED_EVENT = 'radarperu:voice-started';

function pickSpanishVoice() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;

  const preferred = ['es-pe', 'es-419', 'es-mx', 'es-es', 'es-us'];
  for (const lang of preferred) {
    const match = voices.find((v) => v.lang?.toLowerCase() === lang);
    if (match) return match;
  }
  return voices.find((v) => v.lang?.toLowerCase().startsWith('es')) || null;
}

export function unlockVoiceGuidance() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.resume();
    // Cargar lista de voces en móviles desde el primer toque
    window.speechSynthesis.getVoices();
  } catch {
    // ignorar si el navegador no lo permite aún
  }
}

export function speakSpanish(text, { interrupt = false } = {}) {
  if (typeof window === 'undefined' || !text) {
    return;
  }

  // En el APK Android (Capacitor), usar el motor nativo TextToSpeech de Android
  // porque Android WebView no reproduce window.speechSynthesis
  const nativeVoice = window.Capacitor?.Plugins?.NativeVoice;
  if (nativeVoice?.speak) {
    try {
      window.dispatchEvent(new CustomEvent(VOICE_STARTED_EVENT, { detail: text }));
      nativeVoice.speak({ text, interrupt: Boolean(interrupt) }).catch(() => {});
      return;
    } catch {
      // Continuar al respaldo web si falla
    }
  }

  if (!('speechSynthesis' in window)) {
    return;
  }

  const runSpeak = () => {
    try {
      window.speechSynthesis.resume();
      const utterance = new SpeechSynthesisUtterance(text);
      const voice = pickSpanishVoice();
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      } else {
        utterance.lang = 'es-PE';
      }
      utterance.rate = 1.02;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;
      utterance.onstart = () => {
        window.dispatchEvent(new CustomEvent(VOICE_STARTED_EVENT, { detail: text }));
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      // silencioso si el dispositivo bloquea síntesis de voz
    }
  };

  try {
    if (speakTimer) {
      clearTimeout(speakTimer);
      speakTimer = null;
    }

    if (interrupt) {
      window.speechSynthesis.cancel();
      // Pequeña pausa de 60 ms para evitar que Android Chrome silencie el nuevo audio tras cancel()
      speakTimer = setTimeout(runSpeak, 60);
    } else {
      runSpeak();
    }
  } catch {
    // silencioso
  }
}

export function formatStepForVoice(step) {
  if (!step?.instruction) return '';
  if (step.maneuverType === 'arrive') {
    return 'Has llegado a tu destino.';
  }
  if (step.distanceMeters >= 1000) {
    const km = (step.distanceMeters / 1000).toFixed(1).replace('.', ',');
    return `En ${km} kilómetros, ${step.instruction}.`;
  }
  if (step.distanceMeters >= 30) {
    return `En ${Math.round(step.distanceMeters)} metros, ${step.instruction}.`;
  }
  return `${step.instruction}.`;
}

export function formatApproachVoice(step, distanceMeters, stage) {
  if (!step?.instruction) return '';
  if (step.maneuverType === 'arrive' || stage === 'arrive') {
    return 'Has llegado a tu destino.';
  }
  if (stage === 'now') {
    return `Ahora, ${step.instruction}.`;
  }
  const rounded = Math.max(50, Math.round(distanceMeters / 10) * 10);
  return `En ${rounded} metros, ${step.instruction}.`;
}
