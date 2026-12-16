// Mantiene activa la sesión de navegación y alertas de voz en segundo plano
// usando una pista de audio silenciosa en bucle + Media Session API + Notificaciones del sistema.

let silentAudioEl = null;
let silentBlobUrl = null;
let keepAliveActive = false;
let nativeLocationListenerRegistered = false;
let nativeLocationCallback = null;
let lastNativeUpdateAt = 0;

function getNativeBgNav() {
  if (typeof window === 'undefined') return null;
  return window.Capacitor?.Plugins?.BackgroundNavigation || null;
}

function buildSilentWavBlobUrl() {
  if (silentBlobUrl) return silentBlobUrl;
  const sampleRate = 8000;
  const numSamples = sampleRate; // 1 segundo de silencio
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  silentBlobUrl = URL.createObjectURL(blob);
  return silentBlobUrl;
}

export function requestBackgroundNotifications() {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

export function startBackgroundSession({
  subtitle = 'GPS y alertas de radar activos',
  onStop,
  onNativeLocation,
} = {}) {
  if (typeof window === 'undefined') return;
  keepAliveActive = true;

  if (typeof onNativeLocation === 'function') {
    nativeLocationCallback = onNativeLocation;
  }

  // En APK Android (Capacitor), iniciar Foreground Service real de ubicación (LocationManager + WakeLock)
  // No reproducir pista de audio silenciosa en bucle en el APK para ahorrar batería y evitar calentamiento.
  const nativeBg = getNativeBgNav();
  if (nativeBg?.start) {
    try {
      if (!nativeLocationListenerRegistered && typeof nativeBg.addListener === 'function') {
        nativeLocationListenerRegistered = true;
        nativeBg.addListener('location', (loc) => {
          if (typeof nativeLocationCallback === 'function' && loc) {
            nativeLocationCallback(loc);
          }
        });
      }
      nativeBg
        .start({
          title: 'FADE • Navegación GPS activa',
          subtitle,
        })
        .catch(() => {});
      return;
    } catch {
      // Continuar con respaldo web
    }
  }

  try {
    if (!silentAudioEl) {
      silentAudioEl = new Audio(buildSilentWavBlobUrl());
      silentAudioEl.loop = true;
      silentAudioEl.volume = 0.001;
      silentAudioEl.setAttribute('playsinline', 'true');
    }
    const playPromise = silentAudioEl.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  } catch {
    // Algunos navegadores bloquean audio si no hubo interacción previa
  }

  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: 'Radar Perú GPS',
        artist: subtitle,
        album: 'Navegación en segundo plano',
      });
      navigator.mediaSession.playbackState = 'playing';
      navigator.mediaSession.setActionHandler('play', () => {
        if (silentAudioEl) silentAudioEl.play().catch(() => {});
        navigator.mediaSession.playbackState = 'playing';
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (typeof onStop === 'function') onStop();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        if (typeof onStop === 'function') onStop();
      });
    } catch {
      // Ignorar si el navegador no soporta MediaMetadata
    }
  }

  requestBackgroundNotifications();
}

export function updateBackgroundStatus(subtitle) {
  if (!keepAliveActive || typeof navigator === 'undefined') return;
  const text = subtitle || 'GPS y alertas de radar activos';

  const nativeBg = getNativeBgNav();
  if (nativeBg?.update) {
    const now = Date.now();
    if (now - lastNativeUpdateAt >= 3000) {
      lastNativeUpdateAt = now;
      try {
        nativeBg.update({ title: 'FADE • Navegación GPS activa', subtitle: text }).catch(() => {});
      } catch {
        // Ignorar
      }
    }
  }

  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: 'FADE GPS',
      artist: text,
      album: 'Navegación en segundo plano',
    });
  } catch {
    // Ignorar
  }
}

export function stopBackgroundSession() {
  keepAliveActive = false;
  nativeLocationCallback = null;
  const nativeBg = getNativeBgNav();
  if (nativeBg?.stop) {
    try {
      nativeBg.stop().catch(() => {});
    } catch {
      // Ignorar
    }
  }
  if (silentAudioEl) {
    try {
      silentAudioEl.pause();
      silentAudioEl.currentTime = 0;
    } catch {
      // Ignorar
    }
  }
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'none';
    } catch {
      // Ignorar
    }
  }
}

export async function notifyIfBackground(title, body, tag = 'radarperu-alert') {
  if (typeof document === 'undefined' || !document.hidden) return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const options = {
    body,
    tag,
    renotify: true,
    vibrate: [200, 100, 200],
    requireInteraction: false,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return;
      }
    }
    new Notification(title, options);
  } catch {
    // Ignorar si el sistema bloquea notificaciones
  }
}
