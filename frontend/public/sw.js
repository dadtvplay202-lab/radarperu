const SHELL_CACHE = 'radarperu-shell-v5';
const TILE_CACHE = 'radarperu-tiles-v3';
const VECTOR_CACHE = 'radarperu-vector-v2';
const MAX_CACHED_TILES = 2500;
const MAX_VECTOR_TILES = 4000;

const OFFLINE_TILE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" fill="#f2efe9"/>
  <path d="M0 64H256M0 128H256M0 192H256M64 0V256M128 0V256M192 0V256" stroke="#e4dfd5" stroke-width="1"/>
</svg>`;

function isOsmTileUrl(url) {
  return url.hostname.endsWith('tile.openstreetmap.org');
}

function isOpenFreeMapUrl(url) {
  return url.hostname === 'tiles.openfreemap.org';
}

function toTileXY(lat, lng, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
  );
  return { x, y };
}

function normalizedTileRequest(url) {
  return new Request(`https://tile.openstreetmap.org${url.pathname}`);
}

async function trimTileCache(cache, maxEntries = MAX_CACHED_TILES) {
  try {
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const toDelete = keys.slice(0, keys.length - maxEntries);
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
            .filter((k) => k !== SHELL_CACHE && k !== TILE_CACHE && k !== VECTOR_CACHE)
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

  // 1.5. Mapa vectorial OpenFreeMap: caché agresiva Cache-First (y Stale-While-Revalidate para metadatos)
  // Reduce drásticamente el uso del módem 4G/5G y el calentamiento en viajes repetidos.
  if (isOpenFreeMapUrl(url)) {
    const isMeta = url.pathname === '/styles/liberty' || url.pathname === '/planet';
    event.respondWith(
      (async () => {
        const cache = await caches.open(VECTOR_CACHE);
        const cached = await cache.match(request);
        if (cached) {
          if (isMeta) {
            // Devolver al instante desde disco y refrescar en segundo plano sin bloquear
            fetch(request)
              .then((resp) => {
                if (resp && resp.ok) cache.put(request, resp.clone());
              })
              .catch(() => {});
          }
          return cached;
        }
        try {
          const networkResp = await fetch(request);
          if (networkResp && networkResp.ok) {
            cache.put(request, networkResp.clone()).then(() => trimTileCache(cache, MAX_VECTOR_TILES));
            return networkResp;
          }
        } catch {
          // Sin señal: devolver vacío limpio
        }
        return new Response('', { status: 204 });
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

// Precarga silenciosa de tiles (raster y vectoriales .pbf) a lo largo de la ruta o zona actual mientras haya señal
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'PREFETCH_VECTOR_ROUTE' && Array.isArray(data.points) && data.points.length > 0) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(VECTOR_CACHE);
        try {
          // Asegurar estilo y tilejson en caché para poder abrir/usar el mapa sin señal
          const styleUrl = 'https://tiles.openfreemap.org/styles/liberty';
          const planetUrl = 'https://tiles.openfreemap.org/planet';

          if (!(await cache.match(styleUrl))) {
            const sr = await fetch(styleUrl);
            if (sr && sr.ok) await cache.put(styleUrl, sr.clone());
          }

          let planetJson = null;
          let planetResp = await cache.match(planetUrl);
          if (!planetResp) {
            const pr = await fetch(planetUrl);
            if (pr && pr.ok) {
              await cache.put(planetUrl, pr.clone());
              planetResp = pr;
            }
          }
          if (planetResp) {
            planetJson = await planetResp.clone().json().catch(() => null);
          }

          const template = planetJson?.tiles?.[0];
          if (!template) return;

          const tileUrls = new Set();
          const pts = data.points;
          const step = Math.max(1, Math.floor(pts.length / 80));

          for (let i = 0; i < pts.length; i += step) {
            const pt = pts[i];
            if (!Array.isArray(pt) || pt.length < 2) continue;
            const [lat, lng] = pt;
            // z=14 (detalle completo de calles y autopistas en Pasamayo/ruta) y z=12 (vista media)
            const t14 = toTileXY(lat, lng, 14);
            const t12 = toTileXY(lat, lng, 12);
            tileUrls.add(template.replace('{z}', '12').replace('{x}', String(t12.x)).replace('{y}', String(t12.y)));
            tileUrls.add(template.replace('{z}', '14').replace('{x}', String(t14.x)).replace('{y}', String(t14.y)));
            tileUrls.add(template.replace('{z}', '14').replace('{x}', String(t14.x + 1)).replace('{y}', String(t14.y)));
            tileUrls.add(template.replace('{z}', '14').replace('{x}', String(t14.x - 1)).replace('{y}', String(t14.y)));
          }

          const list = Array.from(tileUrls).slice(0, 180);
          for (const tUrl of list) {
            try {
              const exists = await cache.match(tUrl);
              if (exists) continue;
              const resp = await fetch(tUrl, { mode: 'cors' });
              if (resp && resp.ok) {
                await cache.put(tUrl, resp.clone());
              }
            } catch {
              break; // Si se perdió la señal, detener sin errores
            }
          }
          const keys = await cache.keys();
          if (keys.length > MAX_VECTOR_TILES) {
            await Promise.all(keys.slice(0, keys.length - MAX_VECTOR_TILES).map((k) => cache.delete(k)));
          }
        } catch {
          // Silencioso si no hay conexión
        }
      })()
    );
    return;
  }

  if (data.type !== 'PREFETCH_TILES' || !Array.isArray(data.urls)) return;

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
