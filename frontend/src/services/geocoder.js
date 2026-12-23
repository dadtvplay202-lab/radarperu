/**
 * Buscador de direcciones de Radar Perú.
 *
 * - Cruces de avenidas exactos ("universitaria con izaguirre") usando el nodo
 *   compartido por ambas vías en OpenStreetMap (sin depender de nombres de personas/negocios).
 * - Direcciones con número y comercios vía TomTom (backend), Photon y Nominatim en paralelo.
 * - Normalización de abreviaturas (Av., Jr., Psje.), tildes y mayúsculas.
 * - Ranking por relevancia, número de puerta y cercanía; sin duplicados.
 */
import { API_BASE } from './api';
import { haversineMeters } from './navigation';

const LIMA = { lat: -12.046374, lng: -77.042793 };

const STOPWORDS = new Set([
  'av', 'avenida', 'avda', 'calle', 'ca', 'jr', 'jiron', 'pasaje', 'psje', 'pje',
  'de', 'del', 'la', 'las', 'los', 'el', 'con', 'y', 'e', 'en', 'prolongacion',
  'prol', 'urb', 'urbanizacion', 'cdra', 'cuadra', 'nro', 'numero', 'esquina',
]);

const VEHICULAR_HIGHWAYS =
  '^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_CACHE = new Map();

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

export function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function fetchWithTimeout(url, options = {}, timeoutMs = 3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

export function expandAbbreviations(query) {
  return String(query || '')
    .replace(/\b(av|avda)\.?\s+/gi, 'Avenida ')
    .replace(/\bjr\.?\s+/gi, 'Jirón ')
    .replace(/\b(psje|pje)\.?\s+/gi, 'Pasaje ')
    .replace(/\bca\.\s+/gi, 'Calle ')
    .replace(/\bprol\.?\s+/gi, 'Prolongación ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function significantTokens(query) {
  return normalizeText(query)
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !STOPWORDS.has(t) && (t.length >= 3 || /^\d+$/.test(t)));
}

function stripHouseNumber(query) {
  return String(query || '')
    .trim()
    .replace(/\b(cdra\.?|cuadra|nro\.?|n°|#)\s*\d+\b/gi, '')
    .replace(/\b(mz\.?|manzana|lt\.?|lote)\s*[a-z0-9-]+\b/gi, '')
    .replace(/\s+\d{1,5}[a-z]?\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractHouseNumber(query) {
  const m = String(query || '').match(/\s(\d{1,5})[a-z]?\s*$/i);
  return m ? m[1] : null;
}

function normalizePeruvianSpelling(text) {
  return String(text || '')
    .replace(/\bcuzco\b/gi, 'Cusco')
    .replace(/\bnasca\b/gi, 'Nazca')
    .replace(/\bisaguirre\b/gi, 'Izaguirre')
    .replace(/\bbenavidez\b/gi, 'Benavides')
    .replace(/\bpisarro\b/gi, 'Pizarro');
}

function cleanStreetToken(raw) {
  const trimmed = normalizePeruvianSpelling(
    String(raw || '')
      .trim()
      .replace(/["'\\]/g, '')
      .trim()
  );
  const stripped = trimmed
    .replace(/^(av\.?|avenida|jr\.?|jiron|jirón|calle|ca\.?|pasaje|psje\.?|prol\.?|prolongacion|prolongación)\s+/i, '')
    .trim();
  // Conservar prefijo en calles numeradas o de letra corta (ej. "Calle 18", "Calle 3", "Avenida B")
  if (!stripped || /^\d+[a-z]?$/i.test(stripped) || stripped.length < 3) {
    return trimmed;
  }
  return stripped;
}

const PERU_CITIES_RE =
  /\b(lima|callao|huacho|huaura|barranca|huaral|chancay|arequipa|trujillo|chiclayo|piura|sullana|cusco|cuzco|ica|chincha|pisco|tacna|huancayo|iquitos|pucallpa|tarapoto|cajamarca|chimbote|huaraz|puno|juliaca|ayacucho|abancay|moquegua|ilo|tumbes|huancavelica|huanuco|huánuco|pasco|chachapoyas|moyobamba|puerto maldonado|los olivos|independencia|comas|carabayllo|miraflores|san isidro|surco|la molina|san borja|san miguel|ate|chorrillos|san juan de lurigancho|san martin de porres|san martín de porres|villa el salvador|ventanilla|puente piedra|cayma|yanahuara|cerro colorado|victor larco|el porvenir)\s*$/i;

export function parseIntersectionQuery(query) {
  let cleaned = String(query || '')
    .trim()
    .replace(/^(esquina(\s+de)?|cruce(\s+de)?|interseccion(\s+de)?|intersección(\s+de)?)\s+/i, '');

  // Extraer ciudad/distrito opcional tras coma o "en ..." (ej. "balta con elias aguirre, chiclayo")
  let city = '';
  const commaMatch = cleaned.match(/^(.*?)\s*,\s*([^,]+)$/);
  if (commaMatch) {
    cleaned = commaMatch[1].trim();
    city = commaMatch[2].trim();
  } else {
    const enMatch = cleaned.match(/^(.*?)\s+en\s+([a-záéíóúñ\s]{3,})$/i);
    if (enMatch) {
      cleaned = enMatch[1].trim();
      city = enMatch[2].trim();
    }
  }

  const parts = cleaned.split(/\s+(?:con|y|e|x|esq\.?|&|\/)\s+/i);
  if (parts.length !== 2) return null;

  const streetA = cleanStreetToken(parts[0]);
  let streetB = cleanStreetToken(parts[1]);

  // Si no hubo coma, detectar ciudad peruana al final de la segunda calle (ej. "pizarro con espana trujillo")
  if (!city) {
    const cityTail = streetB.match(PERU_CITIES_RE);
    if (cityTail && streetB.length > cityTail[0].length + 2) {
      city = cityTail[1].trim();
      streetB = streetB.slice(0, cityTail.index).trim();
    }
  }

  if (streetA.length < 3 || streetB.length < 3) return null;
  return { streetA, streetB, city };
}

function parseCoordinates(query) {
  const m = String(query || '').match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  if (!m) return null;
  const lat = parseFloat(m[1]);
  const lng = parseFloat(m[2]);
  if (Number.isNaN(lat) || Number.isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return [
    {
      id: `coord-${lat}-${lng}`,
      label: `Ubicación (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      lat,
      lng,
    },
  ];
}

/**
 * Direcciones peruanas por manzana y lote (ej. "Asoc. de Viv. Miguel Grau Mz F Lt 16").
 * OpenStreetMap casi nunca tiene cada lote, así que se ubica el asentamiento / asociación
 * / urbanización y se indica Mz/Lt como referencia.
 */
export function expandPeruvianSettlement(text) {
  return String(text || '')
    .replace(/\b(aa\.?\s?hh\.?|aahh)\b/gi, 'Asentamiento Humano')
    .replace(/\b(pp\.?\s?jj\.?|ppjj|pj)\b/gi, 'Pueblo Joven')
    .replace(/\b(asos?|asoc|asociac|asociación|asociacion)\.?(?=\s|$)/gi, 'Asociación')
    .replace(/\b(viv|vvda|vivda)\.?(?=\s|$)/gi, 'Vivienda')
    .replace(/\burb\.?(?=\s|$)/gi, 'Urbanización')
    .replace(/\bcoop\.?(?=\s|$)/gi, 'Cooperativa')
    .replace(/\bpsje\.?(?=\s|$)/gi, 'Pasaje')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseLotAddress(query) {
  const raw = String(query || '').trim();
  const blockMatch = raw.match(/\b(?:mz|mza|mnz|manzana)\.?\s*([a-z]{1,2}\d{0,2}|\d{1,3}[a-z]?)\b/i);
  const lotMatch = raw.match(/\b(?:lt|lte|lot|lote)\.?\s*(\d{1,4}[a-z]?)\b/i);
  if (!blockMatch && !lotMatch) return null;

  const base = raw
    .replace(/\b(?:mz|mza|mnz|manzana)\.?\s*[a-z0-9-]+\b/gi, ' ')
    .replace(/\b(?:lt|lte|lot|lote)\.?\s*\d{1,4}[a-z]?\b/gi, ' ')
    .replace(/[,;]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (base.length < 3) return null;

  const settlement = expandPeruvianSettlement(base);
  const core = settlement
    .replace(/\b(asentamiento humano|pueblo joven|asociación|vivienda|urbanización|cooperativa|de|del|la|las|los)\b/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (core.length < 3) return null;

  return {
    settlement,
    core,
    block: blockMatch ? blockMatch[1].toUpperCase() : '',
    lot: lotMatch ? lotMatch[1].toUpperCase() : '',
  };
}

export function parseBlockQuery(query) {
  const raw = String(query || '').trim();
  // Forma 1: "carlos izaguirre cuadra 2" o "av. arequipa cdra. 15, lince"
  let m = raw.match(/^(.*?)\s+\b(?:cuadra|cdra\.?|cda\.?)\s*(\d{1,2})\b(.*)$/i);
  if (m) {
    const street = expandAbbreviations(m[1].replace(/[,;-]+$/, '').trim());
    const block = Number(m[2]);
    const tail = m[3].replace(/^[\s,;-]+/, '').trim();
    if (street.length >= 3 && block >= 1 && block <= 99) {
      return { street, block, tail };
    }
  }
  // Forma 2: "cuadra 2 de carlos izaguirre"
  m = raw.match(/^\b(?:cuadra|cdra\.?|cda\.?)\s*(\d{1,2})\s+(?:de\s+)?(.+)$/i);
  if (m) {
    const block = Number(m[1]);
    const street = expandAbbreviations(m[2].trim());
    if (street.length >= 3 && block >= 1 && block <= 99) {
      return { street, block, tail: '' };
    }
  }
  return null;
}

export function describeSearchHint(query) {
  const lotInfo = parseLotAddress(query);
  if (lotInfo) {
    return `No encontré "${lotInfo.settlement}". Prueba con el nombre y distrito (ej. "${lotInfo.core}, Huacho") o toca 📍 y márcalo en el mapa (Mz ${lotInfo.block} Lt ${lotInfo.lot}).`;
  }
  const cross = parseIntersectionQuery(query);
  if (cross) {
    return `No encontré el cruce de "${cross.streetA}" con "${cross.streetB}". Revisa los nombres o toca 📍 y márcalo en el mapa.`;
  }
  const block = parseBlockQuery(query);
  if (block) {
    return `No encontré "${block.street} cuadra ${block.block}". Prueba agregando el distrito (ej. "${block.street} cuadra ${block.block}, Los Olivos") o toca 📍 en el mapa.`;
  }
  return 'Sin resultados. Prueba con calle y cuadra (ej. Carlos Izaguirre cuadra 2), número (Av. Caminos del Inca 729), cruce ("universitaria con izaguirre") o toca 📍 en el mapa.';
}

/* ------------------------------------------------------------------ */
/* Overpass (OpenStreetMap)                                            */
/* ------------------------------------------------------------------ */

const ACCENT_CLASSES = {
  a: '[aáàäâ]',
  e: '[eéèëê]',
  i: '[iíìïî]',
  o: '[oóòöô]',
  u: '[uúùüû]',
  n: '[nñ]',
};

function overpassRegex(text) {
  return normalizeText(text)
    .split('')
    .map((ch) => {
      if (ACCENT_CLASSES[ch]) return ACCENT_CLASSES[ch];
      if (/[a-z0-9]/.test(ch)) return ch;
      return '.';
    })
    .join('');
}

async function overpassRace(query, timeoutMs = 10000) {
  const attempts = OVERPASS_ENDPOINTS.map(async (endpoint) => {
    const res = await fetchWithTimeout(
      `${endpoint}?data=${encodeURIComponent(query)}`,
      {},
      timeoutMs
    );
    if (!res.ok) throw new Error('overpass-http');
    const data = await res.json();
    // Overpass responde 200 con "remark" cuando se agota tiempo/memoria: tratarlo como fallo
    if (data.remark && /error|timed out|out of memory/i.test(data.remark)) {
      throw new Error('overpass-remark');
    }
    return data;
  });

  try {
    return await Promise.any(attempts);
  } catch {
    return null;
  }
}

function highwayPattern(street) {
  const norm = normalizeText(street);
  if (norm.includes('panamericana')) {
    return `${overpassRegex(street)}|alfredo.mendiola|panamericana`;
  }
  if (norm.includes('evitamiento')) {
    return `${overpassRegex(street)}|evitamiento`;
  }
  return overpassRegex(street);
}

async function searchIntersectionAt(streetA, streetB, center) {
  const d = 0.22; // ~24 km alrededor
  const bbox = [
    (center.lat - d).toFixed(4),
    (center.lng - d).toFixed(4),
    (center.lat + d).toFixed(4),
    (center.lng + d).toFixed(4),
  ].join(',');

  const ra = highwayPattern(streetA);
  const rb = highwayPattern(streetB);
  const refA = normalizeText(streetA).includes('panamericana')
    ? `way["highway"~"${VEHICULAR_HIGHWAYS}"]["ref"~"PE-1[NS]",i];`
    : '';
  const refB = normalizeText(streetB).includes('panamericana')
    ? `way["highway"~"${VEHICULAR_HIGHWAYS}"]["ref"~"PE-1[NS]",i];`
    : '';

  // Nodos compartidos (cruce a nivel) + vías cercanas <= 140 m (puentes, tréboles, pasos a desnivel)
  const query = `[out:json][timeout:10][bbox:${bbox}];
(way["highway"~"${VEHICULAR_HIGHWAYS}"]["name"~"${ra}",i];${refA})->.a;
(way["highway"~"${VEHICULAR_HIGHWAYS}"]["name"~"${rb}",i];${refB})->.b;
node(w.a)(w.b)->.x;
way.a(around.b:140)->.na;
way.b(around.a:140)->.nb;
(.x;.na;.nb;);
out center 60;`;

  const data = await overpassRace(query, 8000);
  if (!data) return { failed: true, results: [] };

  const nodes = (data.elements || []).filter(
    (el) => el.type === 'node' && typeof el.lat === 'number'
  );
  const ways = (data.elements || []).filter((el) => el.type === 'way' && el.center);

  // Si no hay nodo compartido (paso a desnivel / trébol como Panamericana con Universitaria),
  // usar el centro de las vías que pasan una sobre otra.
  const points = nodes.length
    ? nodes.map((n) => ({ id: n.id, lat: n.lat, lng: n.lon }))
    : ways.map((w) => ({ id: w.id, lat: w.center.lat, lng: w.center.lon }));

  if (!points.length) return { failed: false, results: [] };

  const normA = normalizeText(streetA);
  const normB = normalizeText(streetB);
  const nameA = ways.find((w) => w.tags?.name && normalizeText(w.tags.name).includes(normA))?.tags.name;
  const nameB = ways.find((w) => w.tags?.name && normalizeText(w.tags.name).includes(normB))?.tags.name;

  // Punto más cercano al usuario y promedio del clúster (avenidas de doble calzada / trébol)
  const sorted = [...points].sort(
    (p1, p2) =>
      haversineMeters(center.lat, center.lng, p1.lat, p1.lng) -
      haversineMeters(center.lat, center.lng, p2.lat, p2.lng)
  );
  const anchor = sorted[0];
  const cluster = sorted.filter(
    (p) => haversineMeters(anchor.lat, anchor.lng, p.lat, p.lng) <= 180
  );
  const lat = cluster.reduce((s, p) => s + p.lat, 0) / cluster.length;
  const lng = cluster.reduce((s, p) => s + p.lng, 0) / cluster.length;

  return {
    failed: false,
    results: [
      {
        id: `cross-${anchor.id}`,
        label: `Cruce: ${nameA || streetA} con ${nameB || streetB}`,
        lat,
        lng,
        source: 'cross',
      },
    ],
  };
}

async function searchIntersection(streetA, streetB, bias) {
  const center = bias || LIMA;
  let outcome = await searchIntersectionAt(streetA, streetB, center);
  // Si el usuario está lejos de Lima, reintentar en Lima
  if (!outcome.results.length && haversineMeters(center.lat, center.lng, LIMA.lat, LIMA.lng) > 40000) {
    outcome = await searchIntersectionAt(streetA, streetB, LIMA);
  }
  return outcome.results;
}

async function searchOverpassPoi(query, bias) {
  const center = bias || LIMA;
  const name = overpassRegex(query);
  if (name.length < 3) return [];
  const d = 0.35;
  const bbox = [center.lat - d, center.lng - d, center.lat + d, center.lng + d]
    .map((v) => v.toFixed(4))
    .join(',');
  const q = `[out:json][timeout:8][bbox:${bbox}];nwr["name"~"${name}",i];out center 8;`;
  const data = await overpassRace(q, 8000);
  if (!data) return [];
  return (data.elements || [])
    .filter((el) => (el.center || (el.lat && el.lon)) && el.tags?.name)
    .slice(0, 6)
    .map((el) => ({
      id: `poi-${el.id}`,
      label: [el.tags.name, el.tags['addr:street'], el.tags['addr:housenumber']]
        .filter(Boolean)
        .join(' — '),
      lat: el.center ? el.center.lat : el.lat,
      lng: el.center ? el.center.lon : el.lon,
      source: 'osm',
    }));
}

/**
 * Cruce geométrico nacional (todo el Perú): busca ambas calles por separado en Photon/Nominatim
 * y encuentra los pares de ubicaciones más cercanos (<= 1.2 km) para calcular el punto exacto
 * del cruce, incluso si Overpass está saturado (429) o el cruce está en otra ciudad del Perú.
 */
async function searchIntersectionByStreetPair(streetA, streetB, city, bias) {
  const suffix = city ? ` ${city} Peru` : ' Peru';
  const qa = `${streetA}${suffix}`;
  const qb = `${streetB}${suffix}`;

  const [listA, listB] = await Promise.all([
    collectResults(
      [
        searchPhoton(qa, city ? null : bias),
        searchNominatim(city ? `${streetA}, ${city}` : streetA, city ? null : bias),
      ],
      { graceMs: 700, maxMs: 4000 }
    ),
    collectResults(
      [
        searchPhoton(qb, city ? null : bias),
        searchNominatim(city ? `${streetB}, ${city}` : streetB, city ? null : bias),
      ],
      { graceMs: 700, maxMs: 4000 }
    ),
  ]);

  if (!listA.length || !listB.length) return [];

  const tokensA = significantTokens(streetA);
  const tokensB = significantTokens(streetB);
  const matchAny = (label, tokens) => {
    if (!tokens.length) return true;
    const nl = normalizeText(label);
    return tokens.some((t) => nl.includes(t));
  };

  const validA = listA.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng) && matchAny(x.label, tokensA));
  const validB = listB.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng) && matchAny(x.label, tokensB));
  if (!validA.length || !validB.length) return [];

  const pairs = [];
  for (const a of validA) {
    for (const b of validB) {
      const pairDist = haversineMeters(a.lat, a.lng, b.lat, b.lng);
      if (pairDist > 1200) continue;
      const lat = (a.lat + b.lat) / 2;
      const lng = (a.lng + b.lng) / 2;
      const userDist = bias ? haversineMeters(bias.lat, bias.lng, lat, lng) : null;
      const locality =
        a.label
          .split(',')
          .slice(-2)
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ') || city || 'Perú';
      const score =
        (1200 - pairDist) / 400 -
        (!city && userDist !== null ? Math.min(userDist / 80000, 1.2) : 0);
      pairs.push({
        id: `pair-${lat.toFixed(4)}-${lng.toFixed(4)}`,
        label: `Cruce: ${streetA} con ${streetB}${locality ? `, ${locality}` : ''}`,
        note: pairDist <= 180 ? 'Intersección exacta' : `Cruce aproximado (~${Math.round(pairDist)} m)`,
        lat,
        lng,
        source: 'cross',
        distanceKm: userDist !== null ? Number((userDist / 1000).toFixed(1)) : null,
        score,
      });
    }
  }

  if (!pairs.length) return [];

  const seenCells = new Set();
  const deduped = [];
  for (const p of pairs.sort((x, y) => y.score - x.score)) {
    const cell = `${(p.lat * 200).toFixed(0)}|${(p.lng * 200).toFixed(0)}`;
    if (seenCells.has(cell)) continue;
    seenCells.add(cell);
    const { score, ...rest } = p;
    deduped.push(rest);
    if (deduped.length >= 4) break;
  }
  return deduped;
}

/* ------------------------------------------------------------------ */
/* Proveedores de direcciones y comercios                              */
/* ------------------------------------------------------------------ */

async function searchLocalRadarPeru(query, bias, { streetA = '', streetB = '' } = {}) {
  try {
    const params = new URLSearchParams({
      lat: String(bias?.lat ?? LIMA.lat),
      lng: String(bias?.lng ?? LIMA.lng),
    });
    if (streetA && streetB) {
      params.set('streetA', streetA);
      params.set('streetB', streetB);
    } else {
      params.set('q', query);
    }
    const res = await fetchWithTimeout(`${API_BASE}/roads/search?${params.toString()}`, {}, 1800);
    if (!res.ok) return [];
    const json = await res.json();
    return (json?.ok && Array.isArray(json.data) ? json.data : []).map((p) => ({
      ...p,
      source: 'radar_peru',
    }));
  } catch {
    return [];
  }
}

async function searchTomTom(query, bias) {
  const apiBase = API_BASE;
  const params = new URLSearchParams({
    q: query,
    lat: String(bias?.lat ?? LIMA.lat),
    lng: String(bias?.lng ?? LIMA.lng),
  });
  const res = await fetchWithTimeout(`${apiBase}/places/search?${params.toString()}`, {}, 3500);
  if (!res.ok) return [];
  const json = await res.json();
  return (json?.ok && Array.isArray(json.data) ? json.data : []).map((p) => ({
    ...p,
    source: 'tomtom',
  }));
}

async function searchPhoton(query, bias) {
  const params = new URLSearchParams({
    q: query,
    limit: '6',
    lat: String(bias?.lat ?? LIMA.lat),
    lon: String(bias?.lng ?? LIMA.lng),
  });
  const res = await fetchWithTimeout(`https://photon.komoot.io/api/?${params.toString()}`, {}, 3500);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.features || [])
    .filter((f) => {
      const country = (f.properties?.countrycode || '').toLowerCase();
      return !country || country === 'pe';
    })
    .map((f, idx) => {
      const p = f.properties || {};
      const parts = [p.name, p.housenumber && p.street ? `${p.street} ${p.housenumber}` : p.street, p.district || p.city, p.state].filter(Boolean);
      return {
        id: `photon-${p.osm_id || idx}`,
        label: parts.join(', ') || query,
        lat: f.geometry.coordinates[1],
        lng: f.geometry.coordinates[0],
        source: 'photon',
      };
    });
}

async function searchNominatim(query, bias, { bounded = false, span = 0.6 } = {}) {
  const center = bias || LIMA;
  const d = span;
  const params = new URLSearchParams({
    q: query,
    format: 'json',
    addressdetails: '1',
    limit: '6',
    countrycodes: 'pe',
    viewbox: [center.lng - d, center.lat + d, center.lng + d, center.lat - d].join(','),
    bounded: bounded ? '1' : '0',
  });
  const res = await fetchWithTimeout(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    { headers: { Accept: 'application/json' } },
    3500
  );
  if (!res.ok) return [];
  const results = await res.json();
  return results.map((item) => ({
    id: `nom-${item.place_id}`,
    label: item.display_name,
    lat: parseFloat(item.lat),
    lng: parseFloat(item.lon),
    source: 'nominatim',
  }));
}

/**
 * Espera a los proveedores en paralelo: responde poco después del primero que
 * traiga resultados (para fusionar también al más exacto) o al terminar todos.
 */
function collectResults(promises, { graceMs = 650, maxMs = 5000 } = {}) {
  return new Promise((resolve) => {
    if (!promises.length) {
      resolve([]);
      return;
    }
    const all = [];
    let pending = promises.length;
    let graceTimer = null;
    let finished = false;
    let maxTimer = null;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(graceTimer);
      clearTimeout(maxTimer);
      resolve(all);
    };

    maxTimer = setTimeout(finish, maxMs);

    promises.forEach((p) => {
      Promise.resolve(p)
        .then((res) => {
          if (Array.isArray(res) && res.length) {
            all.push(...res);
            if (!graceTimer) graceTimer = setTimeout(finish, graceMs);
          }
        })
        .catch(() => {})
        .finally(() => {
          pending -= 1;
          if (pending === 0) finish();
        });
    });
  });
}

/* ------------------------------------------------------------------ */
/* Ranking                                                             */
/* ------------------------------------------------------------------ */

const SOURCE_BONUS = { cross: 1, radar_peru: 0.45, tomtom: 0.25, photon: 0.05, nominatim: 0, osm: 0 };

function rankResults(items, query, bias, { minFraction = 0.5, limit = 6 } = {}) {
  const tokens = significantTokens(query);
  const houseNumber = extractHouseNumber(query);
  const seen = new Set();
  const scored = [];

  for (const item of items) {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
    const coordKey = `${item.lat.toFixed(4)}|${item.lng.toFixed(4)}`;
    const labelKey = normalizeText(item.label);
    if (seen.has(coordKey) || seen.has(labelKey)) continue;
    seen.add(coordKey);
    seen.add(labelKey);

    const normLabel = normalizeText(item.label);
    const matched = tokens.filter((t) => normLabel.includes(t)).length;
    const fraction = tokens.length ? matched / tokens.length : 1;
    const hasNumber = houseNumber && new RegExp(`\\b${houseNumber}\\b`).test(normLabel);
    const distanceM = bias
      ? haversineMeters(bias.lat, bias.lng, item.lat, item.lng)
      : null;

    const score =
      fraction * 2 +
      (hasNumber ? 0.6 : 0) +
      (SOURCE_BONUS[item.source] || 0) -
      (distanceM !== null ? Math.min(distanceM / 60000, 0.5) : 0);

    scored.push({ ...item, fraction, distanceM, score });
  }

  let kept = scored.filter((s) => s.fraction >= minFraction);
  if (!kept.length && minFraction < 1) kept = scored;

  return kept
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ fraction, score, distanceM, ...rest }) => ({
      ...rest,
      distanceKm: distanceM !== null ? Number((distanceM / 1000).toFixed(1)) : null,
    }));
}

/* ------------------------------------------------------------------ */
/* API pública                                                         */
/* ------------------------------------------------------------------ */

export async function searchPlacesPeru(query, bias = null) {
  const trimmed = String(query || '').trim();
  if (trimmed.length < 3) return [];

  const direct = parseCoordinates(trimmed);
  if (direct) return direct;

  const cacheKey = `${normalizeText(trimmed)}|${bias ? bias.lat.toFixed(2) : ''}|${
    bias ? bias.lng.toFixed(2) : ''
  }`;
  const cached = SEARCH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.items;
  }

  const remember = (items) => {
    if (items.length) SEARCH_CACHE.set(cacheKey, { items, at: Date.now() });
    return items;
  };

  const expanded = expandPeruvianSettlement(expandAbbreviations(trimmed));

  // 1. Cruce de avenidas para todo el Perú (prioridad 1: servidor propio Radar Perú; respaldo: Overpass + Photon/TomTom/Nominatim)
  const intersection = parseIntersectionQuery(trimmed);
  if (intersection) {
    const { streetA, streetB, city } = intersection;
    if (!city) {
      const localCross = await searchLocalRadarPeru('', bias, { streetA, streetB });
      if (localCross.length) {
        return remember(rankResults(localCross, trimmed, bias, { limit: 3 }));
      }
    }
    const joinedSpace = city ? `${streetA} ${streetB} ${city}` : `${streetA} ${streetB}`;
    const joinedAmp = city ? `${streetA} & ${streetB}, ${city}` : `${streetA} & ${streetB}`;
    const searchBias = city ? null : bias;

    const allCross = await collectResults(
      [
        searchIntersection(streetA, streetB, bias).catch(() => []),
        searchPhoton(`${joinedSpace} Peru`, searchBias),
        searchTomTom(`${joinedAmp}, Peru`, searchBias),
        searchNominatim(joinedSpace, searchBias),
        searchTomTom(expanded, searchBias),
      ],
      { graceMs: 900, maxMs: 5500 }
    );

    const exactCross = allCross.filter((item) => item.source === 'cross');
    if (exactCross.length) {
      return remember(rankResults(exactCross, trimmed, bias, { limit: 3 }));
    }

    // Aceptar resultados que mencionen AMBAS vías (ej. "Puente Universitaria, Avenida Panamericana Norte")
    // Priorizar puentes, cruces, óvalos e intercambios viales sobre locales/universidades
    const boosted = allCross.map((item) => {
      const nl = normalizeText(item.label);
      const isRoadCrossing = /\b(puente|cruce|ovalo|intercambio|trebol|bypass|paso|avenida|av|jiron|calle)\b/.test(nl);
      return isRoadCrossing ? { ...item, source: 'cross' } : item;
    });
    const strict = rankResults(boosted, `${streetA} ${streetB}`, bias, { minFraction: 1, limit: 5 });
    if (strict.length) return remember(strict);

    // Respaldo nacional infalible: ubicar ambas calles por separado y calcular el punto donde se cruzan
    const pairHits = await searchIntersectionByStreetPair(streetA, streetB, city, bias);
    if (pairHits.length) return remember(pairHits);
  }

  // 1.5. Búsqueda por cuadra peruana (ej. "carlos izaguirre cuadra 2" -> numeración 200-299)
  const blockInfo = parseBlockQuery(trimmed);
  if (blockInfo) {
    const { street, block, tail } = blockInfo;
    const minNum = block * 100;
    const maxNum = minNum + 99;
    const midNum = minNum + 50;
    const suffix = tail ? `, ${tail}` : '';
    const qMid = `${street} ${midNum}${suffix}`;
    const qStart = `${street} ${minNum}${suffix}`;
    const extBias = tail ? null : bias;

    const blockHits = await collectResults([
      searchLocalRadarPeru(trimmed, bias),
      searchTomTom(qMid, extBias),
      searchTomTom(qStart, extBias),
      searchPhoton(qMid, extBias),
      searchNominatim(qMid, extBias),
      searchNominatim(qStart, extBias),
    ]);

    const streetTokens = significantTokens(`${street} ${tail}`);
    const seen = new Set();
    const scoredBlocks = [];

    for (const item of blockHits) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
      const coordKey = `${item.lat.toFixed(4)}|${item.lng.toFixed(4)}`;
      const labelKey = normalizeText(item.label);
      if (seen.has(coordKey) || seen.has(labelKey)) continue;
      seen.add(coordKey);
      seen.add(labelKey);

      const normLabel = normalizeText(item.label);
      const matched = streetTokens.filter((t) => normLabel.includes(t)).length;
      const fraction = streetTokens.length ? matched / streetTokens.length : 1;
      if (fraction < 0.5) continue;

      // Buscar números de puerta en la etiqueta (evitando códigos postales de 5 dígitos)
      const nums = (normLabel.match(/\b\d{1,4}\b/g) || []).map(Number);
      const inBlock = nums.some((n) => n >= minNum && n <= maxNum);
      const nearBlock = !inBlock && nums.some((n) => n >= minNum - 50 && n <= maxNum + 50);
      const isLocalBlock = item.source === 'radar_peru';
      const distanceM = bias ? haversineMeters(bias.lat, bias.lng, item.lat, item.lng) : null;

      const score =
        fraction * 2 +
        (inBlock ? 2.2 : isLocalBlock ? 1.2 : nearBlock ? 0.5 : -0.4) +
        (SOURCE_BONUS[item.source] || 0) -
        (!tail && distanceM !== null ? Math.min(distanceM / 60000, 0.5) : 0);

      scoredBlocks.push({
        ...item,
        note: inBlock
          ? `Cuadra ${block} (numeración ${minNum}–${maxNum})`
          : isLocalBlock
            ? item.note || `Servidor Radar Perú · Cuadra ${block} (aprox.)`
            : `Referencia cercana a cuadra ${block}`,
        distanceKm: distanceM !== null ? Number((distanceM / 1000).toFixed(1)) : null,
        score,
      });
    }

    if (scoredBlocks.length) {
      const top = scoredBlocks
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
        .map(({ score, ...rest }) => rest);
      return remember(top);
    }
  }

  // 1.7. Dirección por manzana y lote (asociaciones, urbanizaciones, AA.HH.)
  const lotInfo = parseLotAddress(trimmed);
  if (lotInfo) {
    const { settlement, core, block, lot } = lotInfo;
    const lotHits = await collectResults(
      [
        searchTomTom(settlement, bias),
        searchPhoton(settlement, bias),
        searchNominatim(settlement, bias),
        searchPhoton(core, bias),
        searchNominatim(core, bias),
        // Búsqueda acotada a ~60 km alrededor de tu GPS para evitar homónimos de otras ciudades
        searchNominatim(core, bias, { bounded: true, span: 0.55 }),
        searchNominatim(settlement, bias, { bounded: true, span: 0.55 }),
      ],
      { graceMs: 900, maxMs: 6000 }
    );

    const coreTokens = significantTokens(core);
    const kindWords = ['asociacion', 'urbanizacion', 'asentamiento', 'vivienda', 'pueblo', 'cooperativa', 'residencial', 'centro poblado', 'caserio'];
    const seenLot = new Set();
    const scoredLots = [];
    for (const item of lotHits) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
      const coordKey = `${item.lat.toFixed(4)}|${item.lng.toFixed(4)}`;
      if (seenLot.has(coordKey)) continue;
      seenLot.add(coordKey);

      const normLabel = normalizeText(item.label);
      const matched = coreTokens.filter((t) => normLabel.includes(t)).length;
      const fraction = coreTokens.length ? matched / coreTokens.length : 1;
      if (fraction < 0.6) continue;

      const isSettlement = kindWords.some((w) => normLabel.includes(w));
      const distanceM = bias ? haversineMeters(bias.lat, bias.lng, item.lat, item.lng) : null;
      // Descartar homónimos lejanos (ej. otra ciudad con una calle "Miguel Grau")
      if (distanceM !== null && distanceM > 70000) continue;
      const score =
        fraction * 2 +
        (isSettlement ? 0.8 : 0) +
        (SOURCE_BONUS[item.source] || 0) -
        (distanceM !== null ? Math.min(distanceM / 15000, 2) : 0);

      const refParts = [block ? `Mz ${block}` : '', lot ? `Lt ${lot}` : ''].filter(Boolean).join(' ');
      scoredLots.push({
        ...item,
        note: `${refParts ? `${refParts} · ` : ''}Ubicación aproximada del sector (ajusta con 📍 si hace falta)`,
        distanceKm: distanceM !== null ? Number((distanceM / 1000).toFixed(1)) : null,
        score,
      });
    }

    if (scoredLots.length) {
      return remember(
        scoredLots
          .sort((a, b) => b.score - a.score)
          .slice(0, 6)
          .map(({ score, ...rest }) => rest)
      );
    }
  }

  // 2. Dirección, comercio o lugar: primero consultar servidor propio Radar Perú (ultra rápido, cero calor/batería)
  const hasHouseNum = Boolean(extractHouseNumber(trimmed));
  const localHits = await searchLocalRadarPeru(expanded, bias);
  if (localHits.length && !hasHouseNum) {
    const localRanked = rankResults(localHits, trimmed, bias, { minFraction: 0.85, limit: 6 });
    if (localRanked.length >= 2 || (localRanked.length === 1 && trimmed.split(/\s+/).length >= 2)) {
      return remember(localRanked);
    }
  }

  // Respaldo / complemento externo en paralelo (si no hubo coincidencia completa local o lleva número exacto)
  const found = await collectResults([
    searchTomTom(expanded, bias),
    searchPhoton(expanded, bias),
    searchNominatim(expanded, bias),
  ]);
  const ranked = rankResults([...localHits, ...found], trimmed, bias);
  if (ranked.length) return remember(ranked);

  // 3. Si traía número de puerta que no existe en el mapa, ubicar al menos la calle
  const withoutNumber = stripHouseNumber(expanded);
  if (withoutNumber.length >= 3 && normalizeText(withoutNumber) !== normalizeText(expanded)) {
    const street = await collectResults([
      searchPhoton(withoutNumber, bias),
      searchNominatim(withoutNumber, bias),
    ]);
    const streetRanked = rankResults(street, withoutNumber, bias).map((r) => ({
      ...r,
      note: 'Calle encontrada, sin número exacto',
    }));
    if (streetRanked.length) return remember(streetRanked);
  }

  // 4. Último recurso: nombre de local en OpenStreetMap
  try {
    return remember(rankResults(await searchOverpassPoi(trimmed, bias), trimmed, bias));
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Grifos y estacionamientos reales cercanos (OpenStreetMap Overpass) */
/* ------------------------------------------------------------------ */

const OSM_PLACES_CACHE = new Map();
const OSM_PLACES_TTL_MS = 15 * 60 * 1000;

function buildOsmAddress(tags) {
  if (!tags) return '';
  const street = tags['addr:street'] || tags['addr:place'] || '';
  const num = tags['addr:housenumber'] || '';
  const district = tags['addr:suburb'] || tags['addr:city'] || tags['addr:district'] || '';
  return [[street, num].filter(Boolean).join(' '), district].filter(Boolean).join(', ');
}

function classifyAssistanceType(name, tags = {}) {
  const txt = normalizeText(`${name || ''} ${tags.service || ''} ${tags.description || ''}`);
  if (tags.shop === 'tyres' || /llanta|vulca|neumat|gomeria|parche/.test(txt)) return 'tire_shop';
  if (/grua|remolque|auxilio/.test(txt)) return 'tow';
  return 'mechanic';
}

function mapOsmAssistance(id, name, road, address, lat, lng, extra = {}) {
  const serviceType = classifyAssistanceType(name, extra);
  const rawPhone = extra.phone || extra['contact:phone'] || extra['contact:mobile'] || '';
  const phone = String(rawPhone).split(';')[0].trim();
  const rawWa = extra['contact:whatsapp'] || '';
  const fallbackLabel =
    serviceType === 'tire_shop'
      ? 'Vulcanizadora / Llantas'
      : serviceType === 'tow'
        ? 'Grúa / Auxilio vial'
        : 'Taller mecánico';
  const finalName = name
    ? road && !normalizeText(name).includes(normalizeText(road))
      ? `${name} – ${road}`
      : name
    : road
      ? `${fallbackLabel} – ${road}`
      : fallbackLabel;

  return {
    id,
    isOsm: true,
    name: finalName,
    service_type: serviceType,
    phone: phone || null,
    whatsapp: rawWa || (phone && /^\+?51\s*9|^9\d{8}/.test(phone.replace(/[^\d+]/g, '')) ? phone : null),
    latitude: lat,
    longitude: lng,
    address: address || extra['addr:full'] || '',
    schedule: extra.opening_hours || 'Horario según taller',
    is_24h: extra.opening_hours === '24/7' ? 1 : 0,
    notes: 'Ubicado en OpenStreetMap',
    confirmations: 0,
    verification_status: 'verified',
    source: 'osm',
  };
}

/**
 * Busca grifos ('fuel'), estacionamientos ('parking') o talleres/auxilio ('assistance') reales
 * alrededor de (lat, lng) en OpenStreetMap para todo Perú y LATAM.
 */
export async function fetchNearbyOsmPlaces(lat, lng, kind = 'fuel', radiusMeters) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return [];

  const radius = radiusMeters || (kind === 'parking' ? 7000 : 12000);
  const cacheKey = `${latNum.toFixed(2)}|${lngNum.toFixed(2)}|${kind}`;
  const cached = OSM_PLACES_CACHE.get(cacheKey);
  if (cached && cached.data.length > 0 && Date.now() - cached.at < OSM_PLACES_TTL_MS) {
    return cached.data;
  }

  const isAssistance = kind === 'assistance';
  const amenity = kind === 'parking' ? 'parking' : 'fuel';
  const nomQuery = isAssistance ? 'car_repair' : amenity;
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.max(0.2, Math.cos((latNum * Math.PI) / 180)));
  const north = (latNum + dLat).toFixed(5);
  const south = (latNum - dLat).toFixed(5);
  const west = (lngNum - dLng).toFixed(5);
  const east = (lngNum + dLng).toFixed(5);

  const nominatimUrl =
    `https://nominatim.openstreetmap.org/search?format=json` +
    `&q=${encodeURIComponent(nomQuery)}` +
    `&viewbox=${west},${north},${east},${south}&bounded=1` +
    `&limit=30&addressdetails=1&extratags=1&accept-language=es`;

  const nominatimPromise = fetchWithTimeout(nominatimUrl, {}, 7000)
    .then(async (res) => {
      if (!res.ok) return [];
      const rows = await res.json();
      if (!Array.isArray(rows)) return [];
      const out = [];
      for (const r of rows) {
        if (isAssistance) {
          if (r.class !== 'shop' || (r.type !== 'car_repair' && r.type !== 'tyres')) continue;
        } else if (r.class !== 'amenity' || r.type !== amenity) {
          continue;
        }
        const elLat = Number(r.lat);
        const elLng = Number(r.lon);
        if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) continue;
        const extra = r.extratags || {};
        if (kind === 'parking' && (extra.access === 'private' || extra.access === 'no')) continue;
        const addrObj = r.address || {};
        const road = addrObj.road || addrObj.pedestrian || addrObj.suburb || '';
        const city = addrObj.city || addrObj.town || addrObj.village || addrObj.municipality || '';
        const address = [road, city].filter(Boolean).join(', ') || (r.display_name || '').split(',').slice(0, 3).join(', ').trim();

        if (isAssistance) {
          out.push(
            mapOsmAssistance(
              `osm-aid-${r.osm_type || 'n'}-${r.osm_id || r.place_id}`,
              r.name || '',
              road,
              address,
              elLat,
              elLng,
              { ...extra, shop: r.type }
            )
          );
        } else if (kind === 'fuel') {
          const brand = extra.brand || extra.operator || r.name || '';
          const rawName = r.name
            ? road
              ? `${r.name} – ${road}`
              : r.name
            : road
              ? `Grifo ${road}`
              : 'Grifo / Estación de servicio';
          out.push({
            id: `osm-fuel-${r.osm_type || 'n'}-${r.osm_id || r.place_id}`,
            isOsm: true,
            name: rawName,
            brand: brand || 'Grifo',
            latitude: elLat,
            longitude: elLng,
            address,
            is_24h: extra.opening_hours === '24/7' ? 1 : 0,
            price_regular: null,
            price_premium: null,
            price_diesel: null,
            price_glp: null,
            price_gnv: null,
            confirmations: 0,
            verification_status: 'verified',
            source: 'osm',
          });
        } else {
          const operator = extra.operator || '';
          const rawName = r.name
            ? r.name
            : road
              ? `Estacionamiento – ${road}`
              : 'Estacionamiento público';
          const isCovered =
            extra.parking === 'multi-storey' ||
            extra.parking === 'underground' ||
            extra.covered === 'yes'
              ? 1
              : 0;
          const capacity = parseInt(extra.capacity, 10);
          out.push({
            id: `osm-parking-${r.osm_type || 'n'}-${r.osm_id || r.place_id}`,
            isOsm: true,
            name: rawName,
            operator,
            latitude: elLat,
            longitude: elLng,
            address,
            hourly_rate: null,
            daily_rate: null,
            schedule: extra.opening_hours || 'Sin horario registrado',
            availability: 'available',
            is_covered: isCovered,
            spots_approx: Number.isFinite(capacity) && capacity > 0 ? capacity : null,
            confirmations: 0,
            verification_status: 'verified',
            source: 'osm',
          });
        }
      }
      return out;
    })
    .catch(() => []);

  const ql = isAssistance
    ? `[out:json][timeout:6];(` +
      `node["shop"~"^(car_repair|tyres)$"](${south},${west},${north},${east});` +
      `way["shop"~"^(car_repair|tyres)$"](${south},${west},${north},${east});` +
      `);out center;`
    : `[out:json][timeout:6];(` +
      `node["amenity"="${amenity}"](${south},${west},${north},${east});` +
      `way["amenity"="${amenity}"](${south},${west},${north},${east});` +
      `);out center;`;

  const overpassPromise = Promise.any(
    OVERPASS_ENDPOINTS.map(async (endpoint) => {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(ql)}`,
        },
        6000
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const els = Array.isArray(json?.elements) ? json.elements : [];
      if (els.length === 0) throw new Error('empty');
      return els;
    })
  )
    .then((elements) => {
      const out = [];
      for (const el of elements) {
        const elLat = Number(el.lat ?? el.center?.lat);
        const elLng = Number(el.lon ?? el.center?.lon);
        if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) continue;
        const tags = el.tags || {};
        if (kind === 'parking' && (tags.access === 'private' || tags.access === 'no')) continue;
        const address = buildOsmAddress(tags);
        if (isAssistance) {
          out.push(
            mapOsmAssistance(
              `osm-aid-${el.type}-${el.id}`,
              tags.name || '',
              tags['addr:street'] || '',
              address,
              elLat,
              elLng,
              tags
            )
          );
        } else if (kind === 'fuel') {
          const brand = tags.brand || tags.operator || '';
          const rawName = tags.name || (brand ? `Grifo ${brand}` : 'Grifo / Estación de servicio');
          out.push({
            id: `osm-fuel-${el.type}-${el.id}`,
            isOsm: true,
            name: rawName,
            brand: brand || 'Grifo',
            latitude: elLat,
            longitude: elLng,
            address: address || tags['addr:full'] || '',
            is_24h: tags.opening_hours === '24/7' ? 1 : 0,
            price_regular: null,
            price_premium: null,
            price_diesel: null,
            price_glp: null,
            price_gnv: null,
            confirmations: 0,
            verification_status: 'verified',
            source: 'osm',
          });
        } else {
          const operator = tags.operator || '';
          const rawName = tags.name || (operator ? `Estacionamiento ${operator}` : 'Estacionamiento público');
          const isCovered =
            tags.parking === 'multi-storey' ||
            tags.parking === 'underground' ||
            tags.covered === 'yes'
              ? 1
              : 0;
          const capacity = parseInt(tags.capacity, 10);
          out.push({
            id: `osm-parking-${el.type}-${el.id}`,
            isOsm: true,
            name: rawName,
            operator,
            latitude: elLat,
            longitude: elLng,
            address: address || tags['addr:full'] || '',
            hourly_rate: null,
            daily_rate: null,
            schedule: tags.opening_hours || 'Sin horario registrado',
            availability: 'available',
            is_covered: isCovered,
            spots_approx: Number.isFinite(capacity) && capacity > 0 ? capacity : null,
            confirmations: 0,
            verification_status: 'verified',
            source: 'osm',
          });
        }
      }
      return out;
    })
    .catch(() => []);

  const [nomItems, ovItems] = await Promise.all([nominatimPromise, overpassPromise]);
  const combined = [...nomItems, ...ovItems];
  const deduped = [];
  for (const item of combined) {
    const isDup = deduped.some(
      (d) => haversineMeters(d.latitude, d.longitude, item.latitude, item.longitude) < 60
    );
    if (!isDup) deduped.push(item);
  }

  if (deduped.length > 0) {
    OSM_PLACES_CACHE.set(cacheKey, { at: Date.now(), data: deduped });
  }
  return deduped;
}

/**
 * Busca grifos ('fuel') o estacionamientos ('parking') reales dentro del área visible
 * exacta del mapa ({ south, west, north, east }), ideal al acercar o mover el mapa.
 */
export async function fetchOsmPlacesInBounds(bounds, kind = 'fuel') {
  if (!bounds) return [];
  const south = Number(bounds.south);
  const west = Number(bounds.west);
  const north = Number(bounds.north);
  const east = Number(bounds.east);
  if (![south, west, north, east].every(Number.isFinite)) return [];

  const cacheKey = `bbox|${south.toFixed(2)}|${west.toFixed(2)}|${north.toFixed(2)}|${east.toFixed(2)}|${kind}`;
  const cached = OSM_PLACES_CACHE.get(cacheKey);
  if (cached && cached.data.length > 0 && Date.now() - cached.at < OSM_PLACES_TTL_MS) {
    return cached.data;
  }

  const isAssistance = kind === 'assistance';
  const amenity = kind === 'parking' ? 'parking' : 'fuel';
  const nomQuery = isAssistance ? 'car_repair' : amenity;
  const s = south.toFixed(5);
  const w = west.toFixed(5);
  const n = north.toFixed(5);
  const e = east.toFixed(5);

  const nominatimUrl =
    `https://nominatim.openstreetmap.org/search?format=json` +
    `&q=${encodeURIComponent(nomQuery)}` +
    `&viewbox=${w},${n},${e},${s}&bounded=1` +
    `&limit=40&addressdetails=1&extratags=1&accept-language=es`;

  let items = [];
  try {
    const res = await fetchWithTimeout(nominatimUrl, {}, 7000);
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (isAssistance) {
            if (r.class !== 'shop' || (r.type !== 'car_repair' && r.type !== 'tyres')) continue;
          } else if (r.class !== 'amenity' || r.type !== amenity) {
            continue;
          }
          const elLat = Number(r.lat);
          const elLng = Number(r.lon);
          if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) continue;
          const extra = r.extratags || {};
          if (kind === 'parking' && (extra.access === 'private' || extra.access === 'no')) continue;
          const addrObj = r.address || {};
          const road = addrObj.road || addrObj.pedestrian || addrObj.suburb || '';
          const city = addrObj.city || addrObj.town || addrObj.village || addrObj.municipality || '';
          const address =
            [road, city].filter(Boolean).join(', ') ||
            (r.display_name || '').split(',').slice(0, 3).join(', ').trim();

          if (isAssistance) {
            items.push(
              mapOsmAssistance(
                `osm-aid-${r.osm_type || 'n'}-${r.osm_id || r.place_id}`,
                r.name || '',
                road,
                address,
                elLat,
                elLng,
                { ...extra, shop: r.type }
              )
            );
          } else if (kind === 'fuel') {
            const brand = extra.brand || extra.operator || r.name || '';
            const rawName = r.name
              ? road
                ? `${r.name} – ${road}`
                : r.name
              : road
                ? `Grifo ${road}`
                : 'Grifo / Estación de servicio';
            items.push({
              id: `osm-fuel-${r.osm_type || 'n'}-${r.osm_id || r.place_id}`,
              isOsm: true,
              name: rawName,
              brand: brand || 'Grifo',
              latitude: elLat,
              longitude: elLng,
              address,
              is_24h: extra.opening_hours === '24/7' ? 1 : 0,
              price_regular: null,
              price_premium: null,
              price_diesel: null,
              price_glp: null,
              price_gnv: null,
              confirmations: 0,
              verification_status: 'verified',
              source: 'osm',
            });
          } else {
            const operator = extra.operator || '';
            const rawName = r.name
              ? r.name
              : road
                ? `Estacionamiento – ${road}`
                : 'Estacionamiento público';
            const isCovered =
              extra.parking === 'multi-storey' ||
              extra.parking === 'underground' ||
              extra.covered === 'yes'
                ? 1
                : 0;
            const capacity = parseInt(extra.capacity, 10);
            items.push({
              id: `osm-parking-${r.osm_type || 'n'}-${r.osm_id || r.place_id}`,
              isOsm: true,
              name: rawName,
              operator,
              latitude: elLat,
              longitude: elLng,
              address,
              hourly_rate: null,
              daily_rate: null,
              schedule: extra.opening_hours || 'Sin horario registrado',
              availability: 'available',
              is_covered: isCovered,
              spots_approx: Number.isFinite(capacity) && capacity > 0 ? capacity : null,
              confirmations: 0,
              verification_status: 'verified',
              source: 'osm',
            });
          }
        }
      }
    }
  } catch {
    items = [];
  }

  const deduped = [];
  for (const item of items) {
    const isDup = deduped.some(
      (d) => haversineMeters(d.latitude, d.longitude, item.latitude, item.longitude) < 40
    );
    if (!isDup) deduped.push(item);
  }

  if (deduped.length > 0) {
    OSM_PLACES_CACHE.set(cacheKey, { at: Date.now(), data: deduped });
  }
  return deduped;
}
