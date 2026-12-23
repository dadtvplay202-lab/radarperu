import { useSyncExternalStore } from 'react';

let currentPosition = null;
const listeners = new Set();
let lastGpsSavedAt = 0;

export function getGpsPosition() {
  return currentPosition;
}

export function publishGpsPosition(nextPos) {
  currentPosition = nextPos || null;
  if (currentPosition && Number.isFinite(currentPosition.lat) && Number.isFinite(currentPosition.lng)) {
    const now = Date.now();
    if (now - lastGpsSavedAt >= 15000) {
      lastGpsSavedAt = now;
      try {
        localStorage.setItem(
          'radarperu_last_gps_v1',
          JSON.stringify({ lat: currentPosition.lat, lng: currentPosition.lng })
        );
      } catch {
        // Ignorar errores de almacenamiento
      }
    }
  }
  for (const listener of listeners) {
    try {
      listener(currentPosition);
    } catch {
      // Aislar errores de suscriptores individuales
    }
  }
}

export function subscribeGpsPosition(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLiveGpsPosition() {
  return useSyncExternalStore(subscribeGpsPosition, getGpsPosition, getGpsPosition);
}
