import { API_BASE } from './api';

/**
 * Colorea la ruta como Google Maps: lee los píxeles ámbar/rojo del flujo de tráfico en vivo de TomTom
 * justo debajo de la línea de la ruta y devuelve tramos (moderado / intenso) con sus coordenadas exactas.
 */

const SAMPLE_ZOOM = 14;
const TILE_SIZE = 512;
const TILE_TTL_MS = 90_000;
const MAX_TILES = 36;
const MAX_SAMPLES = 3200;
const tileCache = new Map();

function haversine(aLat, aLng, bLat, bLng) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function toWorldPx(lat, lng, zoom) {
  const worldPx = TILE_SIZE * 2 ** zoom;
  const x = ((lng + 180) / 360) * worldPx;
  const latRad = (lat * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * worldPx;
  return { x, y };
}

function resamplePolyline(polyline, stepMeters) {
  const out = [];
  if (!Array.isArray(polyline) || polyline.length < 2) return out;
  out.push([polyline[0][0], polyline[0][1]]);
  let carry = 0;
  for (let i = 0; i < polyline.length - 1; i += 1) {
    const [aLat, aLng] = polyline[i];
    const [bLat, bLng] = polyline[i + 1];
    const segLen = haversine(aLat, aLng, bLat, bLng);
    if (segLen < 0.5) continue;
    let dist = stepMeters - carry;
    while (dist <= segLen) {
      const t = dist / segLen;
      out.push([aLat + (bLat - aLat) * t, aLng + (bLng - aLng) * t]);
      dist += stepMeters;
    }
    carry = segLen - (dist - stepMeters);
  }
  const last = polyline[polyline.length - 1];
  out.push([last[0], last[1]]);
  return out;
}

async function loadTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  const cached = tileCache.get(key);
  if (cached && Date.now() - cached.at < TILE_TTL_MS) return cached.data;

  try {
    const res = await fetch(`${API_BASE}/traffic/tile/${z}/${x}/${y}.png`, { cache: 'no-store' });
    if (!res.ok || res.status === 204) {
      tileCache.set(key, { at: Date.now(), data: null });
      return null;
    }
    const blob = await res.blob();
    if (!blob || blob.size < 100) {
      tileCache.set(key, { at: Date.now(), data: null });
      return null;
    }
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = { w: canvas.width, h: canvas.height, px: imageData.data };
    if (typeof bitmap.close === 'function') bitmap.close();
    tileCache.set(key, { at: Date.now(), data });
    // Evitar crecimiento de memoria
    if (tileCache.size > 80) {
      const oldest = [...tileCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) tileCache.delete(oldest[0]);
    }
    return data;
  } catch {
    return null;
  }
}

// 0 = fluido / sin dato, 1 = moderado (ámbar/amarillo), 2 = intenso (rojo)
function classifyAround(tile, lx, ly) {
  if (!tile) return 0;
  const radius = 5;
  let heavy = 0;
  let moderate = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    const py = Math.round(ly + dy);
    if (py < 0 || py >= tile.h) continue;
    for (let dx = -radius; dx <= radius; dx += 1) {
      const px = Math.round(lx + dx);
      if (px < 0 || px >= tile.w) continue;
      const idx = (py * tile.w + px) * 4;
      const a = tile.px[idx + 3];
      if (a < 120) continue;
      const r = tile.px[idx];
      const g = tile.px[idx + 1];
      const b = tile.px[idx + 2];
      if (r > 150 && g < 100 && b < 100) {
        heavy += 1;
      } else if (r > 200 && g >= 100 && g <= 225 && b < 110) {
        moderate += 1;
      }
    }
  }
  if (heavy >= 3) return 2;
  if (moderate >= 3) return 1;
  return 0;
}

export async function sampleRouteTraffic(polyline) {
  if (!Array.isArray(polyline) || polyline.length < 2) return [];

  let step = 32;
  let samples = resamplePolyline(polyline, step);
  if (samples.length > MAX_SAMPLES) {
    step = Math.ceil((step * samples.length) / MAX_SAMPLES);
    samples = resamplePolyline(polyline, step);
  }
  if (samples.length < 2) return [];

  // Determinar tiles únicos necesarios
  const projected = samples.map(([lat, lng]) => {
    const { x, y } = toWorldPx(lat, lng, SAMPLE_ZOOM);
    const tx = Math.floor(x / TILE_SIZE);
    const ty = Math.floor(y / TILE_SIZE);
    return { tx, ty, lx: x - tx * TILE_SIZE, ly: y - ty * TILE_SIZE };
  });

  const uniqueKeys = new Map();
  for (const p of projected) {
    uniqueKeys.set(`${p.tx}/${p.ty}`, { x: p.tx, y: p.ty });
  }
  if (uniqueKeys.size > MAX_TILES) return [];

  const tileEntries = await Promise.all(
    [...uniqueKeys.entries()].map(async ([key, t]) => [key, await loadTile(SAMPLE_ZOOM, t.x, t.y)])
  );
  const tiles = new Map(tileEntries);

  const levels = projected.map((p) => classifyAround(tiles.get(`${p.tx}/${p.ty}`), p.lx, p.ly));

  // Suavizar: rellenar huecos de hasta 2 muestras entre dos tramos del mismo nivel
  for (let i = 1; i < levels.length - 1; i += 1) {
    if (levels[i] === 0) {
      let j = i;
      while (j < levels.length && levels[j] === 0 && j - i < 3) j += 1;
      if (j < levels.length && levels[j] !== 0 && levels[i - 1] === levels[j] && j - i <= 2) {
        for (let k = i; k < j; k += 1) levels[k] = levels[j];
        i = j;
      }
    }
  }
  // Quitar puntos aislados de 1 sola muestra
  for (let i = 1; i < levels.length - 1; i += 1) {
    if (levels[i] !== 0 && levels[i - 1] === 0 && levels[i + 1] === 0) levels[i] = 0;
  }

  const sections = [];
  let cur = null;
  for (let i = 0; i < samples.length; i += 1) {
    const lvl = levels[i];
    if (lvl === 0) {
      if (cur && cur.points.length >= 2) sections.push(cur);
      cur = null;
      continue;
    }
    if (!cur || cur.level !== lvl) {
      if (cur && cur.points.length >= 2) sections.push(cur);
      // Empalmar con el punto anterior para que no queden huecos visibles entre colores
      cur = { level: lvl, points: i > 0 && levels[i - 1] !== 0 ? [samples[i - 1]] : [] };
    }
    cur.points.push(samples[i]);
  }
  if (cur && cur.points.length >= 2) sections.push(cur);

  return sections.map((s) => ({
    level: s.level === 2 ? 'heavy' : 'moderate',
    points: s.points,
  }));
}
