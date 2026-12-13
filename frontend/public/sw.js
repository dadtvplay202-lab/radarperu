const SHELL_CACHE = 'radarperu-shell-v3';
const TILE_CACHE = 'radarperu-tiles-v3';
const MAX_CACHED_TILES = 2500;

const OFFLINE_TILE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" fill="#f2efe9"/>
  <path d="M0 64H256M0 128H256M0 192H256M64 0V256M128 0V256M192 0V256" stroke="#e4dfd5" stroke-width="1"/>
</svg>`;

function isOsmTileUrl(url) {
  return url.hostname.endsWith('tile.openstreetmap.org');
}

function normalizedTileRequest(url) {
  return new Request(`https://tile.openstreetmap.org${url.pathname}`);
}

async function trimTileCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length > MAX_CACHED_TILES) {
      const toDelete = keys.slice(0, keys.length - MAX_CACHED_TILES);
      await Promise.all(toDelete.map((k) => cache.delete(k)));
    }
  } catch {
    // Ignorar errores de cuota
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.addAll(['/', '/index.html', '/manifest.webmanifest']).catch(() => {})
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== TILE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 1. Tiles de OpenStreetMap: Cache-First con clave normalizada y respaldo visual oscuro sin señal
  if (isOsmTileUrl(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(TILE_CACHE);
        const key = normalizedTileRequest(url);
        const cached = await cache.match(key);
        if (cached) return cached;

        try {
          const networkResp = await fetch(request);
          if (networkResp && (networkResp.ok || networkResp.type === 'opaque')) {
            cache.put(key, networkResp.clone()).then(() => trimTileCache(cache));
            return networkResp;
          }
        } catch {
          // Sin conexión: devolver cuadrícula limpia en vez de pantalla gris vacía
        }

        return new Response(OFFLINE_TILE_SVG, {
          status: 200,
          headers: {
            'Content-Type': 'image/svg+xml',
            'Cache-Control': 'no-store',
          },
        });
      })()
    );
    return;
  }

  // 2. Assets compilados (/assets/*): Cache-First
  if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const resp = await fetch(request);
        if (resp && resp.ok) {
          cache.put(request, resp.clone());
        }
        return resp;
      })
    );
    return;
  }

  // 3. Navegación HTML: Network-First con fallback a caché offline
  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp && resp.ok) {
            const clone = resp.clone();
            caches.open(SHELL_CACHE).then((c) => c.put('/index.html', clone));
          }
          return resp;
        })
        .catch(() => caches.match('/index.html'))
    );
  }
});

// Precarga silenciosa de tiles a lo largo de la ruta o zona actual mientras haya señal
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'PREFETCH_TILES' || !Array.isArray(data.urls)) return;

  const urls = data.urls.slice(0, 160);
  event.waitUntil(
    (async () => {
      const cache = await caches.open(TILE_CACHE);
      for (const rawUrl of urls) {
        try {
          const u = new URL(rawUrl);
          if (!isOsmTileUrl(u)) continue;
          const key = normalizedTileRequest(u);
          const exists = await cache.match(key);
          if (exists) continue;
          const resp = await fetch(rawUrl, { mode: 'no-cors' });
          if (resp && (resp.ok || resp.type === 'opaque')) {
            await cache.put(key, resp.clone());
          }
        } catch {
          break; // Si se perdió la señal, detener precarga inmediatamente
        }
      }
      await trimTileCache(cache);
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('/');
      return undefined;
    })
  );
});
