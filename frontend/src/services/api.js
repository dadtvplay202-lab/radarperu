const IS_NATIVE_APK =
  typeof window !== 'undefined' &&
  (Boolean(window.Capacitor?.isNativePlatform?.()) ||
    window.location.protocol === 'capacitor:' ||
    (window.location.hostname === 'localhost' && !window.location.port));

const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim();
export const APP_VERSION = '1.1.0';
export const APP_VERSION_CODE = 2;

export const API_BASE = IS_NATIVE_APK
  ? (ENV_API_BASE.startsWith('http') ? ENV_API_BASE : 'https://radarperu.dadtvplay.com/api')
  : (ENV_API_BASE || '/api');

export async function fetchAppHealth() {
  try {
    const res = await fetch(`${API_BASE}/health`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// Datos locales de respaldo para que el mapa funcione incluso antes de iniciar PHP/MySQL
const FALLBACK_RADARS = [
  {
    id: 1,
    title: 'Cámara Vía Expresa - Javier Prado',
    type: 'speed_camera',
    latitude: -12.09082,
    longitude: -77.02264,
    speed_limit_kmh: 80,
    department: 'Lima',
    road_name: 'Vía Expresa Paseo de la República',
    description: 'Control electrónico de velocidad sentido sur.',
    confirmations: 42,
  },
  {
    id: 2,
    title: 'Radar Costa Verde - Magdalena',
    type: 'speed_camera',
    latitude: -12.09725,
    longitude: -77.07152,
    speed_limit_kmh: 60,
    department: 'Lima',
    road_name: 'Circuito de Playas Costa Verde',
    description: 'Cámara fija hacia San Miguel.',
    confirmations: 31,
  },
  {
    id: 3,
    title: 'Zona Escolar Av. Arequipa cdra. 24',
    type: 'school_zone',
    latitude: -12.08841,
    longitude: -77.03351,
    speed_limit_kmh: 30,
    department: 'Lima',
    road_name: 'Av. Arequipa',
    description: 'Velocidad reducida en horario escolar.',
    confirmations: 27,
  },
  {
    id: 4,
    title: 'Control Policial Óvalo Higuereta',
    type: 'police_control',
    latitude: -12.12689,
    longitude: -77.00148,
    speed_limit_kmh: 50,
    department: 'Lima',
    road_name: 'Av. Benavides / Tomás Marsano',
    description: 'Punto habitual de control vehicular.',
    confirmations: 15,
  },
];

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await response.json();
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `Error HTTP ${response.status}`);
  }
  return data;
}

export async function fetchPublishedSpeedLimit(wayId, signal) {
  const result = await request(`/road-speed-limit?way_id=${encodeURIComponent(wayId)}`, { signal });
  return result.speed_limit_kmh ?? null;
}

export async function fetchRadars(filters = {}) {
  const params = new URLSearchParams();
  if (filters.type && filters.type !== 'all') params.set('type', filters.type);
  if (filters.department) params.set('department', filters.department);
  const query = params.toString() ? `?${params.toString()}` : '';

  try {
    const res = await request(`/radars${query}`);
    return { items: res.data || [], offlineFallback: false };
  } catch {
    const filtered = FALLBACK_RADARS.filter(
      (item) => !filters.type || filters.type === 'all' || item.type === filters.type
    );
    return { items: filtered, offlineFallback: true };
  }
}

export async function createRadar(payload, userEmail = '', deviceId = '') {
  const headers = {};
  if (userEmail) headers['X-User-Email'] = String(userEmail).trim().toLowerCase();
  if (deviceId) headers['X-Device-Id'] = String(deviceId).trim();
  return request('/radars', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

export async function confirmRadar(id) {
  return request(`/radars/${id}/confirm`, { method: 'POST' });
}

export async function reportRemovedRadar(id) {
  return request(`/radars/${id}/report-removed`, { method: 'POST' });
}

export async function uploadRadarPhoto(id, file) {
  const formData = new FormData();
  formData.append('photo', file);

  const response = await fetch(`${API_BASE}/radars/${id}/photo`, {
    method: 'POST',
    body: formData,
  });

  const data = await response.json();
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `Error HTTP ${response.status}`);
  }
  return data;
}

export async function updateRadarLocation(id, latitude, longitude, userEmail = '') {
  const headers = {};
  if (userEmail) {
    headers['X-User-Email'] = String(userEmail).trim().toLowerCase();
  }
  return request(`/radars/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ latitude, longitude }),
  });
}

export async function updateTrafficIncidentLocation(id, latitude, longitude, userEmail = '') {
  const headers = {};
  if (userEmail) {
    headers['X-User-Email'] = String(userEmail).trim().toLowerCase();
  }
  return request(`/traffic/incidents/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ latitude, longitude }),
  });
}

export async function fetchTrafficStatus() {
  try {
    return await request('/traffic/status');
  } catch {
    return { ok: false, provider: 'offline', configured: false, tomtom_ready: true };
  }
}

export async function fetchTrafficIncidents(bounds) {
  const params = new URLSearchParams();
  if (bounds) {
    params.set('minLat', String(bounds.minLat));
    params.set('minLng', String(bounds.minLng));
    params.set('maxLat', String(bounds.maxLat));
    params.set('maxLng', String(bounds.maxLng));
  }
  try {
    const res = await request(`/traffic/incidents?${params.toString()}`);
    return res.data || [];
  } catch {
    return [];
  }
}

export async function createTrafficIncident(payload, userEmail = '', deviceId = '') {
  const headers = {};
  if (userEmail) headers['X-User-Email'] = String(userEmail).trim().toLowerCase();
  if (deviceId) headers['X-Device-Id'] = String(deviceId).trim();
  return request('/traffic/incidents', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

export async function clearTrafficIncident(id) {
  return request(`/traffic/incidents/${id}/clear`, { method: 'POST' });
}

export async function confirmTrafficIncident(id) {
  return request(`/traffic/incidents/${id}/confirm`, { method: 'POST' });
}

export async function saveRoute(routeData) {
  return request('/routes', {
    method: 'POST',
    body: JSON.stringify(routeData),
  });
}

export async function saveLearnedRoute(payload) {
  return request('/routes/learn', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchSyncProfile(email) {
  const params = new URLSearchParams({ email: String(email || '').trim().toLowerCase() });
  return request(`/sync/profile?${params.toString()}`);
}

export async function saveSyncProfile(payload) {
  return request('/sync/profile', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function sendDeviceTelemetry(payload) {
  return request('/admin/telemetry', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminOverview(adminPin) {
  return request('/admin/overview', {
    headers: {
      'X-Admin-Pin': String(adminPin || '').trim(),
    },
  });
}

export async function fetchLearnedRoads() {
  try {
    const res = await request('/tracks/learned');
    return res.cells || [];
  } catch {
    return [];
  }
}

export async function submitVoiceReport(formData) {
  const response = await fetch(`${API_BASE}/voice-reports`, {
    method: 'POST',
    body: formData,
  });
  const data = await response.json();
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `Error HTTP ${response.status}`);
  }
  return data;
}

export async function approveVoiceReport(id, adminPin, payload) {
  return request(`/admin/voice-reports/${id}/approve`, {
    method: 'POST',
    headers: {
      'X-Admin-Pin': String(adminPin || '').trim(),
    },
    body: JSON.stringify(payload),
  });
}

export async function rejectVoiceReport(id, adminPin) {
  return request(`/admin/voice-reports/${id}/reject`, {
    method: 'POST',
    headers: {
      'X-Admin-Pin': String(adminPin || '').trim(),
    },
  });
}

export async function deleteVoiceReport(id, adminPin) {
  return request(`/admin/voice-reports/${id}/delete`, {
    method: 'POST',
    headers: {
      'X-Admin-Pin': String(adminPin || '').trim(),
    },
  });
}

export async function setUserRadarPermission(email, canMoveRadars, adminPin) {
  return request('/admin/users/radar-permission', {
    method: 'POST',
    headers: {
      'X-Admin-Pin': String(adminPin || '').trim(),
    },
    body: JSON.stringify({
      email: String(email || '').trim().toLowerCase(),
      can_move_radars: Boolean(canMoveRadars),
    }),
  });
}

export async function submitTripRating(payload) {
  return request('/trip-ratings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function lookupLearnedRoad(lat, lng, signal) {
  try {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
    });
    const response = await fetch(`${API_BASE}/roads/lookup?${params.toString()}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.ok && data?.hit ? data.road : null;
  } catch {
    return null;
  }
}

export async function ingestLearnedRoad(payload) {
  try {
    await fetch(`${API_BASE}/roads/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Silencioso en modo offline
  }
}

export async function fetchCollaboratorsOverview(adminPin, status = 'pending', type = 'all') {
  const params = new URLSearchParams({ status, type });
  return request(`/admin/collaborators/overview?${params.toString()}`, {
    headers: { 'X-Admin-Pin': String(adminPin || '').trim() },
  });
}

export async function fetchCollaboratorProfile(email, adminPin) {
  const params = new URLSearchParams({ email: String(email || '').trim().toLowerCase() });
  return request(`/admin/collaborators/profile?${params.toString()}`, {
    headers: { 'X-Admin-Pin': String(adminPin || '').trim() },
  });
}

export async function updateCollaboratorPlan(email, planTier, submissionsSuspended, adminPin) {
  return request('/admin/collaborators/plan', {
    method: 'POST',
    headers: { 'X-Admin-Pin': String(adminPin || '').trim() },
    body: JSON.stringify({
      email: String(email || '').trim().toLowerCase(),
      plan_tier: planTier,
      submissions_suspended: Boolean(submissionsSuspended),
    }),
  });
}

export async function approveContribution(id, adminPin) {
  return request(`/admin/collaborators/contributions/${id}/approve`, {
    method: 'POST',
    headers: { 'X-Admin-Pin': String(adminPin || '').trim() },
  });
}

export async function rejectContribution(id, adminPin) {
  return request(`/admin/collaborators/contributions/${id}/reject`, {
    method: 'POST',
    headers: { 'X-Admin-Pin': String(adminPin || '').trim() },
  });
}

export async function verifyLearnedStreet(id, adminPin) {
  return request(`/admin/learned-streets/${id}/verify`, {
    method: 'POST',
    headers: { 'X-Admin-Pin': String(adminPin || '').trim() },
  });
}

export async function deleteLearnedStreet(id, adminPin) {
  return request(`/admin/learned-streets/${id}/delete`, {
    method: 'POST',
    headers: { 'X-Admin-Pin': String(adminPin || '').trim() },
  });
}

export async function fetchFuelStations() {
  try {
    return await request('/places/fuel');
  } catch {
    return { ok: true, count: 0, data: [] };
  }
}

export async function createFuelStation(payload) {
  return request('/places/fuel', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateFuelPrices(id, payload) {
  return request(`/places/fuel/${id}/price`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function confirmFuelStation(id) {
  return request(`/places/fuel/${id}/confirm`, {
    method: 'POST',
  });
}

export async function fetchParkingLots() {
  try {
    return await request('/places/parking');
  } catch {
    return { ok: true, count: 0, data: [] };
  }
}

export async function createParkingLot(payload) {
  return request('/places/parking', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateParkingAvailability(id, payload) {
  return request(`/places/parking/${id}/availability`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchRoadsideServices() {
  try {
    return await request('/places/assistance');
  } catch {
    return { ok: true, count: 0, data: [] };
  }
}

export async function createRoadsideService(payload) {
  return request('/places/assistance', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function confirmRoadsideService(id) {
  return request(`/places/assistance/${id}/confirm`, {
    method: 'POST',
  });
}

export async function updateRoadsideService(id, payload) {
  return request(`/places/assistance/${id}/update`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updatePlaceLocation(kind, id, latitude, longitude, userEmail = '') {
  return request(`/places/${kind}/${id}/location`, {
    method: 'POST',
    headers: userEmail ? { 'X-User-Email': userEmail } : {},
    body: JSON.stringify({ latitude, longitude, email: userEmail }),
  });
}

export async function deletePlace(kind, id, userEmail = '') {
  return request(`/places/${kind}/${id}/delete`, {
    method: 'POST',
    headers: userEmail ? { 'X-User-Email': userEmail } : {},
    body: JSON.stringify({ email: userEmail }),
  });
}

const EXTERNAL_MAP_URL_RE =
  /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.com(?:\.pe)?\/maps|maps\.google\.com|(?:www\.|ul\.)?waze\.com|maps\.apple\.com)[^\s<>"]*/i;

const RAW_COORDS_RE = /^\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})\s*$/;

export function isExternalMapLink(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return EXTERNAL_MAP_URL_RE.test(s) || /^geo:-?\d/i.test(s) || RAW_COORDS_RE.test(s);
}

function parseDirectCoords(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }

  const rawMatch = decoded.match(RAW_COORDS_RE);
  if (rawMatch) {
    const lat = Number(rawMatch[1]);
    const lng = Number(rawMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng, label: `Ubicación (${lat.toFixed(5)}, ${lng.toFixed(5)})`, provider: 'coords' };
    }
  }

  const provider = /waze\.com/i.test(decoded) ? 'waze' : 'google_maps';
  let label = '';
  const placeMatch = decoded.match(/\/maps\/place\/([^/@?]+)/i);
  if (placeMatch) {
    label = placeMatch[1].replace(/\+/g, ' ').trim();
  }

  const patterns = [
    /^geo:(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/i,
    /!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/,
    /@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/,
    /[?&](?:q|query|ll|destination|daddr|center)=(?:loc:)?(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/i,
    /to=ll\.(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/i,
  ];

  for (const pat of patterns) {
    const m = decoded.match(pat);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0)) {
        return {
          lat,
          lng,
          label: label || (provider === 'waze' ? 'Ubicación de Waze' : 'Ubicación de Google Maps'),
          provider,
        };
      }
    }
  }
  return null;
}

export async function resolveExternalMapLink(rawText) {
  const direct = parseDirectCoords(rawText);
  if (direct) return direct;

  const urlMatch = String(rawText || '').match(EXTERNAL_MAP_URL_RE);
  if (!urlMatch) {
    throw new Error('Pega un enlace válido de Google Maps o Waze.');
  }

  const data = await request(`/places/resolve-link?url=${encodeURIComponent(urlMatch[0])}`);
  return {
    lat: Number(data.lat),
    lng: Number(data.lng),
    label: data.label || (data.provider === 'waze' ? 'Ubicación de Waze' : 'Ubicación de Google Maps'),
    provider: data.provider || 'google_maps',
  };
}
