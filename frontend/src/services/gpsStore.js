import { useSyncExternalStore } from 'react';

let currentPosition = null;
const listeners = new Set();

export function getGpsPosition() {
  return currentPosition;
}

export function publishGpsPosition(nextPos) {
  currentPosition = nextPos || null;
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
