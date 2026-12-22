import { API_BASE, ingestLearnedRoad, lookupLearnedRoad } from './api';

/**
 * Servicios de geocodificación (Nominatim OSM), enrutamiento (OSRM) y cálculo GPS.
 */

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isMainRoadName(name) {
  const n = normalizeRoadText(name);
  if (!n) return false;
  return /\b(av\.?|avenida|panamericana|pe-1|via expresa|evitamiento|linea amarilla|autopista|carretera|prolongacion|malecon|ovalo|alameda|circuito)\b/.test(
    n
  );
}

function isSideStreetName(name) {
  const n = normalizeRoadText(name);
  if (!n) return false;
  return /\b(calle|ca\.|jr\.?|jiron|pasaje|psje|mz\.?)\b/.test(n);
}

function findBlockedHits(polyline, closedList, origin, destination) {
  const hits = [];
  for (const inc of closedList) {
    const lat = Number(inc.latitude);
    const lng = Number(inc.longitude);
    if (
      haversineMeters(origin.lat, origin.lng, lat, lng) <= 15 ||
      haversineMeters(destination.lat, destination.lng, lat, lng) <= 15
    ) {
      continue;
    }
    if (distanceToPolylineMeters({ lat, lng }, polyline) <= 25) {
      hits.push(inc);
    }
  }
  return hits;
}

function buildLearnedCellMap(learnedCells = []) {
  const map = new Map();
  for (const c of learnedCells || []) {
    if (c?.cell_lat == null || c?.cell_lng == null) continue;
    const key = `${Number(c.cell_lat).toFixed(3)},${Number(c.cell_lng).toFixed(3)}`;
    map.set(key, {
      hits: Number(c.hits || 0),
      avgSpeed: Number(c.avg_speed_kmh || 0),
    });
  }
  return map;
}

function scoreOsrmRoute(osrmRoute, closedList, origin, destination, learnedMap = null) {
  const polyline = osrmRoute.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  const hits = findBlockedHits(polyline, closedList, origin, destination);
  const steps = (osrmRoute.legs || []).flatMap((leg) => leg.steps || []);

  let sideStreetPenalty = 0;
  let sideStreetMeters = 0;
  for (let i = 0; i < steps.length; i += 1) {
    // Permitir calles locales solo al salir (primeros 2 tramos) y al llegar (últimos 2 tramos)
    if (i <= 1 || i >= steps.length - 2) continue;
    const step = steps[i];
    const dist = step.distance || 0;
    if (isSideStreetName(step.name) || (!isMainRoadName(step.name) && dist > 60)) {
      sideStreetMeters += dist;
      sideStreetPenalty += dist * 1.1 + 180;
    }
  }

  // Preferencia leve por vías ya comprobadas como abiertas/fluidas por conductores de Radar Perú
  let learnedBonus = 0;
  if (learnedMap && learnedMap.size > 0 && polyline.length > 0) {
    const visitedCells = new Set();
    const stepSample = Math.max(1, Math.floor(polyline.length / 40));
    for (let i = 0; i < polyline.length; i += stepSample) {
      const [pLat, pLng] = polyline[i];
      const cellKey = `${pLat.toFixed(3)},${pLng.toFixed(3)}`;
      if (visitedCells.has(cellKey)) continue;
      visitedCells.add(cellKey);
      const info = learnedMap.get(cellKey);
      if (info && info.avgSpeed >= 18) {
        learnedBonus += Math.min(20, 6 + info.hits);
      }
    }
    learnedBonus = Math.min(180, learnedBonus);
  }

  // Menor puntaje = mejor ruta (duración + penalización por rejas/calles secundarias - vías aprendidas)
  const score =
    (osrmRoute.duration || 0) +
    hits.length * 50000 +
    sideStreetPenalty -
    learnedBonus;

  return { osrmRoute, polyline, hits, sideStreetMeters, score };
}

function computeViaLabel(steps) {
  const byRoad = new Map();
  for (const s of steps || []) {
    const name = String(s.roadName || '').trim();
    if (!name || name.length < 3) continue;
    byRoad.set(name, (byRoad.get(name) || 0) + (s.distanceMeters || 0));
  }
  const top = Array.from(byRoad.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name]) => name);
  if (!top.length) return 'Ruta recomendada';
  return `por ${top.join(' y ')}`;
}

export function formatDuration(totalMinutes) {
  const mins = Math.max(1, Math.round(Number(totalMinutes) || 0));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours} h ${rem} min` : `${hours} h`;
}

export function computeEtaText(durationMin) {
  try {
    const arrival = new Date(Date.now() + Math.max(1, durationMin) * 60000);
    return arrival.toLocaleTimeString('es-PE', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

function classifyTrafficLevel(delayMin) {
  if (delayMin >= 10) return 'heavy';
  if (delayMin >= 4) return 'moderate';
  return 'light';
}

async function fetchTomTomLiveRoutes(origin, destination, travelMode) {
  const apiBase = API_BASE;
  const params = new URLSearchParams({
    originLat: String(origin.lat),
    originLng: String(origin.lng),
    destLat: String(destination.lat),
    destLng: String(destination.lng),
    mode: travelMode,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`${apiBase}/routes/calculate?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const json = await res.json();
    return json?.ok && Array.isArray(json.routes) ? json.routes : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function formatOsrmRoute(osrmRoute, avoidedClosedStreet = false, travelMode = 'driving') {
  const polyline = osrmRoute.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  const legs = osrmRoute.legs || [];
  const steps = [];

  for (let legIdx = 0; legIdx < legs.length; legIdx += 1) {
    const legSteps = legs[legIdx].steps || [];
    for (const step of legSteps) {
      const mType = step.maneuver?.type || 'continue';
      // Omitir "Has llegado" de tramos intermedios (waypoints)
      if (mType === 'arrive' && legIdx < legs.length - 1) {
        continue;
      }
      // Convertir "Inicia el recorrido" de tramos intermedios en "Continúa recto"
      const effectiveManeuver =
        mType === 'depart' && legIdx > 0
          ? { ...step.maneuver, type: 'continue', modifier: '' }
          : step.maneuver;
      if (mType === 'depart' && legIdx > 0 && (step.distance || 0) < 5) {
        continue;
      }

      steps.push({
        instruction: formatManeuver(effectiveManeuver, step.name),
        roadName: step.name || '',
        maneuverType: effectiveManeuver?.type || 'continue',
        modifier: effectiveManeuver?.modifier || '',
        distanceMeters: Math.round(step.distance),
        durationSeconds: Math.round(step.duration),
        location: [step.maneuver.location[1], step.maneuver.location[0]],
      });
    }
  }

  const distanceKm = Number((osrmRoute.distance / 1000).toFixed(2));
  let durationMin = Math.max(1, Math.round(osrmRoute.duration / 60));

  if (travelMode === 'walking') {
    const walkMin = Math.max(1, Math.round((osrmRoute.distance / 1000 / 4.8) * 60));
    if (durationMin < walkMin * 0.65) {
      durationMin = walkMin;
    }
  } else if (travelMode === 'bus') {
    durationMin = Math.max(durationMin + 4, Math.round(durationMin * 1.32));
  }

  return {
    distanceKm,
    durationMin,
    trafficDelayMin: 0,
    trafficLevel: 'light',
    liveTraffic: false,
    etaText: computeEtaText(durationMin),
    viaLabel: computeViaLabel(steps),
    travelMode,
    polyline,
    steps,
    avoidedClosedStreet,
  };
}

async function queryOsrmWaypoints(waypoints, alternatives = false, profile = 'driving') {
  const coords = waypoints.map((pt) => `${pt.lng},${pt.lat}`).join(';');
  const altParam = alternatives ? '&alternatives=3' : '';
  const safeProfile = profile === 'foot' ? 'foot' : 'driving';
  const url = `https://router.project-osrm.org/route/v1/${safeProfile}/${coords}?overview=full&geometries=geojson&steps=true${altParam}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('No se pudo calcular la ruta GPS en OSRM.');
  }
  const data = await res.json();
  if (data.code !== 'Ok' || !data.routes?.length) {
    throw new Error('No se encontró una ruta disponible.');
  }
  return data.routes;
}

async function fetchLearnedRouteTemplates(origin, destination, userEmail = '') {
  const apiBase = API_BASE;
  const params = new URLSearchParams({
    originLat: String(origin.lat),
    originLng: String(origin.lng),
    destLat: String(destination.lat),
    destLng: String(destination.lng),
  });
  if (userEmail) params.set('email', userEmail);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${apiBase}/routes/learned?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const json = await res.json();
    return json?.ok && Array.isArray(json.data) ? json.data : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDrivingRoute(origin, destination, options = {}) {
  const {
    blockedIncidents = [],
    learnedCells = [],
    travelMode = 'driving',
    userEmail = '',
  } = options;
  const closedList =
    travelMode === 'walking'
      ? []
      : (blockedIncidents || []).filter(
          (inc) =>
            inc.category === 'road_closed' ||
            inc.category === 'detour' ||
            (inc.category === 'flooded_street' && inc.severity === 'critical') ||
            (inc.category === 'construction' &&
              (inc.severity === 'high' || inc.severity === 'critical'))
        );
  const learnedMap = buildLearnedCellMap(learnedCells);
  const osrmProfile = travelMode === 'walking' ? 'foot' : 'driving';

  // 0. Consultar en paralelo: rutas aprendidas del conductor + tráfico en vivo TomTom
  const [learnedTemplates, liveRoutes] = await Promise.all([
    travelMode === 'walking'
      ? Promise.resolve([])
      : fetchLearnedRouteTemplates(origin, destination, userEmail),
    fetchTomTomLiveRoutes(origin, destination, travelMode),
  ]);

  // Reconstruir la ruta habitual aprendida si existe (encajada en calles reales vía OSRM)
  let preferredLearnedRoute = null;
  if (learnedTemplates.length) {
    const topTpl = learnedTemplates[0];
    try {
      const snapped = await queryOsrmWaypoints(
        [origin, ...topTpl.waypoints, destination],
        false,
        osrmProfile
      );
      const formatted = formatOsrmRoute(snapped[0], false, travelMode);
      const hits = findBlockedHits(formatted.polyline, closedList, origin, destination);
      if (hits.length === 0) {
        const trips = topTpl.times_driven || 1;
        preferredLearnedRoute = {
          ...formatted,
          durationMin: topTpl.avg_duration_min || formatted.durationMin,
          etaText: computeEtaText(topTpl.avg_duration_min || formatted.durationMin),
          viaLabel: `⭐ ${topTpl.is_personal ? 'Tu ruta habitual' : 'Ruta preferida'} (${trips} ${
            trips === 1 ? 'viaje' : 'viajes'
          }) — ${formatted.viaLabel}`,
          isLearnedRoute: true,
          timesDriven: trips,
        };
      }
    } catch {
      // Si falla la reconstrucción, continuar normalmente
    }
  }

  // 1. Priorizar TomTom Routing API con tráfico en vivo real (hasta 3 rutas)
  if (liveRoutes.length) {
    const enriched = liveRoutes.map((r) => {
      const hits = findBlockedHits(r.polyline || [], closedList, origin, destination);
      return {
        ...r,
        hitsCount: hits.length,
        viaLabel: computeViaLabel(r.steps),
        etaText: computeEtaText(r.durationMin),
        trafficLevel: classifyTrafficLevel(r.trafficDelayMin || 0),
        liveTraffic: true,
        avoidedClosedStreet: false,
      };
    });

    // Si hay rutas sin bloqueos comunitarios, priorizarlas
    const clearRoutes = enriched.filter((r) => r.hitsCount === 0);
    const baseList = (clearRoutes.length ? clearRoutes : enriched)
      .sort((a, b) => a.durationMin - b.durationMin);

    if (baseList.length && baseList[0].hitsCount === 0) {
      const combined = preferredLearnedRoute
        ? [...baseList.slice(0, 2), preferredLearnedRoute]
        : baseList.slice(0, 3);
      return {
        ...combined[0],
        alternatives: combined,
      };
    }
  }

  // 2. Respaldo OSRM sin tráfico en vivo (también para rodear rejas locales)
  let routes;
  try {
    routes = await queryOsrmWaypoints([origin, destination], true, osrmProfile);
  } catch (err) {
    if (osrmProfile === 'foot') {
      routes = await queryOsrmWaypoints([origin, destination], true, 'driving');
    } else {
      throw err;
    }
  }

  const scored = routes.map((r) => scoreOsrmRoute(r, closedList, origin, destination, learnedMap));
  scored.sort((a, b) => a.score - b.score);

  let best = scored[0];
  let avoidedClosedStreet = false;

  const allCandidates = [...scored];

/**
 * Detecta si una ruta sintética con punto intermedio [origin, wp, destination]
 * entra a un callejón/playa sin salida y regresa por la misma vía (vuelta en U en el waypoint).
 */
function hasWaypointDeadEndUTurn(osrmRoute) {
  const legs = osrmRoute?.legs;
  if (!Array.isArray(legs) || legs.length < 2) return false;
  const leg0Steps = legs[0]?.steps || [];
  const leg1Steps = legs[1]?.steps || [];
  const lastIn = leg0Steps.length >= 2 ? leg0Steps[leg0Steps.length - 2] : leg0Steps[0];
  const firstOut = leg1Steps[0];
  if (!lastIn || !firstOut) return false;

  const modOut = String(firstOut.maneuver?.modifier || '').toLowerCase();
  if (modOut === 'uturn') return true;

  const bIn = lastIn.maneuver?.bearing_after;
  const bOut = firstOut.maneuver?.bearing_after;
  if (typeof bIn === 'number' && typeof bOut === 'number') {
    const diff = Math.abs((((bOut - bIn) % 360) + 540) % 360 - 180);
    // Giro de ~180° al salir del punto intermedio = callejón sin salida / ida y vuelta inútil
    if (diff >= 150) return true;
  }
  return false;
}

  // Buscar rutas en L por avenidas principales SOLO en viajes urbanos (500 m a 18 km);
  // en carreteras largas (> 18 km) las esquinas sintéticas pueden caer en el mar o penínsulas sin salida.
  const directDist = haversineMeters(origin.lat, origin.lng, destination.lat, destination.lng);
  if (
    best.hits.length === 0 &&
    directDist > 500 &&
    directDist <= 18000 &&
    (allCandidates.length < 3 || best.sideStreetMeters > 220)
  ) {
    const cornerWaypoints = [
      {
        lat: origin.lat + (destination.lat - origin.lat) * 0.14,
        lng: origin.lng + (destination.lng - origin.lng) * 0.86,
      },
      {
        lat: origin.lat + (destination.lat - origin.lat) * 0.86,
        lng: origin.lng + (destination.lng - origin.lng) * 0.14,
      },
    ];

    const avenueCandidates = await Promise.all(
      cornerWaypoints.map(async (wp) => {
        try {
          const aveRoutes = await queryOsrmWaypoints([origin, wp, destination], false, osrmProfile);
          if (!aveRoutes[0] || hasWaypointDeadEndUTurn(aveRoutes[0])) return null;
          return scoreOsrmRoute(aveRoutes[0], closedList, origin, destination, learnedMap);
        } catch {
          return null;
        }
      })
    );

    const validAvenues = avenueCandidates.filter(
      (c) =>
        c &&
        c.hits.length === 0 &&
        (c.osrmRoute.duration || Infinity) <= (best.osrmRoute.duration || 1) * 1.75
    );
    if (validAvenues.length) {
      allCandidates.push(...validAvenues);
      validAvenues.sort((a, b) => a.score - b.score);
      if (validAvenues[0].score < best.score) {
        best = validAvenues[0];
      }
    }
  }

  // Si la ruta pasa por una calle/avenida cerrada, probar rodeos desde el bloqueo (corto y largo)
  if (best.hits.length > 0) {
    const blocker = best.hits[Math.floor(best.hits.length / 2)];
    const bLat = Number(blocker.latitude);
    const bLng = Number(blocker.longitude);
    const toDestBearing = bearingDegrees(origin.lat, origin.lng, destination.lat, destination.lng);
    const dLatPerMeter = 1 / 111320;
    const dLngPerMeter = 1 / (111320 * Math.cos((bLat * Math.PI) / 180));

    // Desvíos perpendiculares alrededor del bloqueo (urbanos 350m-1.4km y carreteras 5km-15km)
    const candidateSpecs = [
      { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 90) % 360, dist: 350 },
      { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 270) % 360, dist: 350 },
      { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 90) % 360, dist: 800 },
      { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 270) % 360, dist: 800 },
      { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 90) % 360, dist: 1400 },
      { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 270) % 360, dist: 1400 },
    ];
    if (directDist > 8000) {
      candidateSpecs.push(
        { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 90) % 360, dist: 5000 },
        { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 270) % 360, dist: 5000 },
        { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 90) % 360, dist: 15000 },
        { baseLat: bLat, baseLng: bLng, deg: (toDestBearing + 270) % 360, dist: 15000 }
      );
    }

    const detourCandidates = await Promise.all(
      candidateSpecs.map(async ({ baseLat, baseLng, deg, dist }) => {
        const rad = (deg * Math.PI) / 180;
        const wp = {
          lat: baseLat + Math.cos(rad) * dist * dLatPerMeter,
          lng: baseLng + Math.sin(rad) * dist * dLngPerMeter,
        };
        try {
          const detRoutes = await queryOsrmWaypoints([origin, wp, destination], false, osrmProfile);
          if (!detRoutes[0] || hasWaypointDeadEndUTurn(detRoutes[0])) return null;
          return scoreOsrmRoute(detRoutes[0], closedList, origin, destination, learnedMap);
        } catch {
          return null;
        }
      })
    );

    const validDetours = detourCandidates.filter(Boolean);
    if (validDetours.length) {
      allCandidates.push(...validDetours);
      validDetours.sort((a, b) => a.score - b.score);
      if (validDetours[0].hits.length < best.hits.length) {
        best = validDetours[0];
        avoidedClosedStreet = true;
      }
    }
  }

  // Ordenar y deduplicar hasta 3 rutas distintas (principal + 2 alternativas)
  allCandidates.sort((a, b) => a.score - b.score);
  const uniqueRoutes = [];
  const seenSignatures = new Set();

  for (const cand of [best, ...allCandidates]) {
    if (cand.hits.length > best.hits.length) continue;
    const distBucket = Math.round((cand.osrmRoute.distance || 0) / 120);
    const durBucket = Math.round((cand.osrmRoute.duration || 0) / 40);
    const mid = cand.polyline[Math.floor(cand.polyline.length / 2)] || [0, 0];
    const sig = `${distBucket}-${durBucket}-${mid[0].toFixed(3)}-${mid[1].toFixed(3)}`;
    if (seenSignatures.has(sig)) continue;
    seenSignatures.add(sig);

    const formatted = {
      ...formatOsrmRoute(
        cand.osrmRoute,
        cand.hits.length === 0 && avoidedClosedStreet,
        travelMode
      ),
      blockedHits: cand.hits,
    };
    uniqueRoutes.push(formatted);
    if (uniqueRoutes.length >= 3) break;
  }

  const finalList = preferredLearnedRoute
    ? [preferredLearnedRoute, ...uniqueRoutes].slice(0, 3)
    : uniqueRoutes;
  const primary =
    finalList[0] || {
      ...formatOsrmRoute(best.osrmRoute, avoidedClosedStreet, travelMode),
      blockedHits: best.hits,
    };
  return {
    ...primary,
    alternatives: finalList,
  };
}

export function formatDistance(meters) {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.max(10, Math.round(meters))} m`;
}

function formatManeuver(maneuver, roadName) {
  const street = roadName ? ` por ${roadName}` : '';
  const type = maneuver?.type || 'continue';
  const modifier = maneuver?.modifier || '';

  if (type === 'depart') return `Inicia el recorrido${street}`;
  if (type === 'arrive') return 'Has llegado a tu destino';
  if (type === 'roundabout' || type === 'rotary') {
    const exit = maneuver?.exit ? ` (salida ${maneuver.exit})` : '';
    return `En el óvalo, toma la salida${exit}${street}`;
  }
  if (modifier === 'slight left') return `Mantente a la izquierda${street}`;
  if (modifier === 'slight right') return `Mantente a la derecha${street}`;
  if (modifier.includes('left')) return `Gira a la izquierda${street}`;
  if (modifier.includes('right')) return `Gira a la derecha${street}`;
  if (modifier === 'uturn') return `Realiza un giro en U${street}`;
  return `Continúa recto${street}`;
}

export function findClosestStepIndex(position, steps, currentIdx = 0, minDistSeen = Infinity) {
  if (!position || !steps?.length) return 0;
  const idx = Math.max(0, Math.min(currentIdx, steps.length - 1));

  // Paso 0 ("Inicia el recorrido") es el punto de partida: apuntar de inmediato a la primera maniobra real
  if (idx === 0 && steps[0]?.maneuverType === 'depart' && steps.length > 1) {
    return 1;
  }

  // Último paso ("Has llegado"): mantenerlo hasta finalizar
  if (idx >= steps.length - 1) {
    return idx;
  }

  const [stepLat, stepLng] = steps[idx].location;
  const distToCurrent = haversineMeters(position.lat, position.lng, stepLat, stepLng);

  // Solo avanzar al siguiente paso cuando el auto realmente llega o pasa esta maniobra
  // (nunca saltar a pasos futuros del carril contrario en un giro en U)
  if (distToCurrent <= 16) {
    return idx + 1;
  }

  const hasHeading = typeof position.heading === 'number' && !Number.isNaN(position.heading);
  if (minDistSeen <= 32) {
    const movingAway = distToCurrent > minDistSeen + 12;
    const isBehind =
      hasHeading &&
      angleDifferenceDeg(
        position.heading,
        bearingDegrees(position.lat, position.lng, stepLat, stepLng)
      ) > 105;

    if (movingAway || isBehind) {
      return idx + 1;
    }
  }

  return idx;
}

// Caché del último segmento cercano por instancia de polilínea (O(1) en avance continuo por GPS)
const lastPolylineSegIdx = new WeakMap();

/**
 * Escanea un rango [fromIdx, toIdx] de segmentos usando proyección plana en metros cuadrados
 * (sin sin/cos/atan2/sqrt por segmento).
 */
function scanPolylineRange(lat0, lng0, polyline, fromIdx, toIdx) {
  const metersPerLat = 111320;
  const metersPerLng = 111320 * Math.cos((lat0 * Math.PI) / 180);
  let bestIdx = fromIdx;
  let bestT = 0;
  let minSq = Infinity;

  const end = Math.min(toIdx, polyline.length - 2);
  for (let i = Math.max(0, fromIdx); i <= end; i += 1) {
    const [aLat, aLng] = polyline[i];
    const [bLat, bLng] = polyline[i + 1];

    const ax = (aLng - lng0) * metersPerLng;
    const ay = (aLat - lat0) * metersPerLat;
    const bx = (bLng - lng0) * metersPerLng;
    const by = (bLat - lat0) * metersPerLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    }
    const px = ax + t * dx;
    const py = ay + t * dy;
    const distSq = px * px + py * py;
    if (distSq < minSq) {
      minSq = distSq;
      bestIdx = i;
      bestT = t;
    }
  }

  return { bestIdx, bestT, minSq };
}

/**
 * Calcula la distancia mínima (en metros) desde la posición GPS actual
 * hasta cualquiera de los segmentos de la polilínea de la ruta.
 * Revisa primero una ventana local alrededor del último segmento recorrido;
 * si no está dentro de 45 m, hace el barrido completo de respaldo.
 */
export function distanceToPolylineMeters(position, polyline) {
  if (!position || !polyline || polyline.length < 2) return Infinity;

  const lat0 = position.lat;
  const lng0 = position.lng;
  const lastSeg = polyline.length - 2;
  const hint = lastPolylineSegIdx.get(polyline);

  if (typeof hint === 'number' && lastSeg > 90) {
    const localFrom = Math.max(0, hint - 8);
    const localTo = Math.min(lastSeg, hint + 80);
    const local = scanPolylineRange(lat0, lng0, polyline, localFrom, localTo);
    if (local.minSq <= 45 * 45) {
      return Math.sqrt(local.minSq);
    }
  }

  const full = scanPolylineRange(lat0, lng0, polyline, 0, lastSeg);
  return Math.sqrt(full.minSq);
}

const ROUTE_CAMERA_TYPES = new Set(['speed_camera', 'red_light_camera', 'mobile_radar']);

function readTollPrice(description, travelMode) {
  const rateLine = String(description || '').split('\n').find((line) => /^\s*Tarifas:/i.test(line));
  if (!rateLine) return null;

  const busPrice = travelMode === 'bus' && rateLine.match(/Pesado\s*2\s*ejes[^|]*S\/\s*(\d+(?:\.\d+)?)/i);
  const price = busPrice || rateLine.match(/Livianos[^|]*S\/\s*(\d+(?:\.\d+)?)/i) ||
    rateLine.match(/S\/\s*(\d+(?:\.\d+)?)/i);
  return price ? Number(price[1]) : null;
}

export function summarizeRouteAlerts(polyline, radars, travelMode = 'driving') {
  const tolls = [];
  const cameras = [];
  let tollTotal = 0;
  let unpricedTolls = 0;

  if (polyline?.length >= 2 && radars?.length) {
    let south = Infinity;
    let north = -Infinity;
    let west = Infinity;
    let east = -Infinity;
    for (const [lat, lng] of polyline) {
      south = Math.min(south, lat);
      north = Math.max(north, lat);
      west = Math.min(west, lng);
      east = Math.max(east, lng);
    }

    for (const radar of radars) {
      const isToll = radar.type === 'toll_booth' && travelMode !== 'walking';
      if (!isToll && !ROUTE_CAMERA_TYPES.has(radar.type)) continue;

      const lat = Number(radar.latitude);
      const lng = Number(radar.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
          lat < south - 0.002 || lat > north + 0.002 || lng < west - 0.002 || lng > east + 0.002) continue;
      if (distanceToPolylineMeters({ lat, lng }, polyline) > 18) continue;

      if (!isToll) {
        cameras.push({ title: radar.title || 'Cámara radar', speedLimit: radar.speed_limit_kmh || null });
        continue;
      }

      if (tolls.some((point) => haversineMeters(point.lat, point.lng, lat, lng) < 400)) continue;
      const price = readTollPrice(radar.description, travelMode);
      if (price === 0) continue;
      tolls.push({ title: radar.title || 'Peaje', lat, lng, price });
      if (price === null) unpricedTolls += 1;
      else tollTotal += price;
    }
  }

  return { tolls, cameras, tollTotal, unpricedTolls };
}

/**
 * Recorta la polilínea azul para borrar el tramo que ya quedó atrás del vehículo,
 * comenzando exactamente desde la posición actual del auto.
 */
export function computePolylineLengthMeters(polyline) {
  if (!Array.isArray(polyline) || polyline.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < polyline.length - 1; i += 1) {
    total += haversineMeters(
      polyline[i][0],
      polyline[i][1],
      polyline[i + 1][0],
      polyline[i + 1][1]
    );
  }
  return total;
}

/**
 * Alinea la posición GPS al segmento más cercano de la polilínea avanzando
 * desde el último segmento conocido (ventana local O(1) con respaldo completo si se desvía).
 * Si `includeRemaining` es false, evita copiar miles de puntos del arreglo en cada tick.
 */
export function snapToPolyline(position, polyline, minIdx = null, includeRemaining = false) {
  if (!position || !Array.isArray(polyline) || polyline.length < 2) {
    return {
      remainingPolyline: includeRemaining ? polyline || [] : null,
      nextIdx: 0,
      snappedPoint: null,
      snapDistanceMeters: Infinity,
      segmentHeading: null,
    };
  }

  const lastSeg = polyline.length - 2;
  const cachedIdx = lastPolylineSegIdx.get(polyline);
  const hint =
    typeof minIdx === 'number' && minIdx > 0
      ? minIdx
      : typeof cachedIdx === 'number'
        ? cachedIdx
        : 0;
  const startSearch = Math.max(0, Math.min(hint, lastSeg));

  // 1. Búsqueda rápida en ventana local alrededor del último segmento cercano
  const localFrom = Math.max(0, startSearch - 6);
  const localTo = Math.min(lastSeg, startSearch + 80);
  let best = scanPolylineRange(position.lat, position.lng, polyline, localFrom, localTo);

  // 2. Respaldo automático solo si el vehículo saltó de tramo o se alejó (> 65 m)
  if (best.minSq > 65 * 65 && (localFrom > 0 || localTo < lastSeg)) {
    const fullFrom = typeof minIdx === 'number' && minIdx > 0 ? startSearch : 0;
    const full = scanPolylineRange(position.lat, position.lng, polyline, fullFrom, lastSeg);
    if (full.minSq < best.minSq) {
      best = full;
    }
  }

  const minDist = Math.sqrt(best.minSq);

  // Si está muy lejos de la ruta (> 150 m), mantener polilínea mientras recalcula
  if (minDist > 150) {
    return {
      remainingPolyline: includeRemaining ? polyline : null,
      nextIdx: startSearch,
      snappedPoint: null,
      snapDistanceMeters: minDist,
      segmentHeading: null,
    };
  }

  const bestSegIdx = best.bestIdx;
  lastPolylineSegIdx.set(polyline, bestSegIdx);

  const [segALat, segALng] = polyline[bestSegIdx];
  const [segBLat, segBLng] = polyline[bestSegIdx + 1];
  const projLat = segALat + best.bestT * (segBLat - segALat);
  const projLng = segALng + best.bestT * (segBLng - segALng);
  const segmentHeading = bearingDegrees(segALat, segALng, segBLat, segBLng);
  const anchorPoint = minDist <= 35 ? [projLat, projLng] : [position.lat, position.lng];

  return {
    remainingPolyline: includeRemaining ? [anchorPoint, ...polyline.slice(bestSegIdx + 1)] : null,
    nextIdx: bestSegIdx,
    snappedPoint: minDist <= 30 ? { lat: projLat, lng: projLng } : null,
    snapDistanceMeters: minDist,
    segmentHeading,
  };
}

export function sliceRemainingPolyline(position, polyline, minIdx = 0) {
  return snapToPolyline(position, polyline, minIdx, true);
}

export function findNearestRadar(position, radars) {
  if (!position || !radars.length) return null;

  let nearest = null;
  let minDistance = Infinity;

  for (const radar of radars) {
    const dist = haversineMeters(
      position.lat,
      position.lng,
      Number(radar.latitude),
      Number(radar.longitude)
    );
    if (dist < minDistance) {
      minDistance = dist;
      nearest = { ...radar, distanceMeters: Math.round(dist) };
    }
  }

  return nearest;
}

export function bearingDegrees(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);

  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function angleDifferenceDeg(a, b) {
  const diff = Math.abs(((a % 360) + 360) % 360 - (((b % 360) + 360) % 360));
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Verifica si un radar está dentro de maxDistanceMeters, delante del vehículo
 * y alineado con su sentido de circulación (ida o regreso).
 */
export function isRadarOnVehiclePath(position, radar, maxDistanceMeters = 300) {
  if (!position || !radar) return false;

  const dist =
    typeof radar.distanceMeters === 'number'
      ? radar.distanceMeters
      : Math.round(
          haversineMeters(
            position.lat,
            position.lng,
            Number(radar.latitude),
            Number(radar.longitude)
          )
        );

  if (dist > maxDistanceMeters) return false;

  const hasHeading =
    typeof position.heading === 'number' && !Number.isNaN(position.heading);

  if (!hasHeading) {
    return true;
  }

  // Verificar que el radar esté por delante del vehículo (no detrás ni en vía paralela)
  if (dist > 35) {
    const toRadar = bearingDegrees(
      position.lat,
      position.lng,
      Number(radar.latitude),
      Number(radar.longitude)
    );
    if (angleDifferenceDeg(position.heading, toRadar) > 45) {
      return false;
    }
  }

  // Si el radar tiene sentido específico (direction_deg), solo avisar en ese sentido
  if (radar.direction_deg !== null && radar.direction_deg !== undefined) {
    const dir = Number(radar.direction_deg);
    if (angleDifferenceDeg(position.heading, dir) > 55) {
      return false;
    }
  }

  return true;
}

/**
 * Encuentra el radar más cercano dentro de maxDistanceMeters que esté en la vía
 * y por delante del vehículo.
 * Si routePolyline está definido, exige que la ruta pase a <= 22 m del radar
 * para evitar avisos del carril contrario.
 */
export function findUpcomingRadarOnPath(
  position,
  radars,
  maxDistanceMeters = 300,
  routePolyline = null
) {
  if (!position || !radars?.length) return null;

  const hasRoute = Array.isArray(routePolyline) && routePolyline.length >= 2;
  let best = null;
  let minDistance = Infinity;

  for (const radar of radars) {
    const lat = Number(radar.latitude);
    const lng = Number(radar.longitude);
    const dist = haversineMeters(position.lat, position.lng, lat, lng);
    if (dist > maxDistanceMeters || dist >= minDistance) continue;

    if (hasRoute && distanceToPolylineMeters({ lat, lng }, routePolyline) > 22) {
      continue;
    }

    const candidate = { ...radar, distanceMeters: Math.round(dist) };
    if (isRadarOnVehiclePath(position, candidate, maxDistanceMeters)) {
      minDistance = dist;
      best = candidate;
    }
  }

  return best;
}

/**
 * Encuentra el incidente de tráfico o vía cerrada más cercano dentro de
 * maxDistanceMeters por el cual pasa la ruta marcada hacia el destino.
 */
export function findUpcomingTrafficOnPath(
  position,
  incidents,
  maxDistanceMeters = 300,
  routePolyline = null
) {
  if (!position || !incidents?.length) return null;
  if (!Array.isArray(routePolyline) || routePolyline.length < 2) return null;

  let best = null;
  let minDistance = Infinity;

  for (const inc of incidents) {
    const lat = Number(inc.latitude);
    const lng = Number(inc.longitude);
    const dist = haversineMeters(position.lat, position.lng, lat, lng);
    if (dist > maxDistanceMeters || dist >= minDistance) continue;

    if (distanceToPolylineMeters({ lat, lng }, routePolyline) > 55) {
      continue;
    }

    const candidate = { ...inc, distanceMeters: Math.round(dist) };
    if (isRadarOnVehiclePath(position, candidate, maxDistanceMeters)) {
      minDistance = dist;
      best = candidate;
    }
  }

  return best;
}

function parseMaxspeedTag(raw) {
  if (!raw) return null;
  const match = String(raw).match(/\d+/);
  if (!match) return null;
  const val = Number(match[0]);
  return val >= 10 && val <= 140 ? val : null;
}

function normalizeRoadText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Determina el límite de velocidad (km/h) según etiqueta OSM maxspeed,
 * nombre de la vía o clasificación vial peruana (MTC).
 */
export function inferSpeedLimitFromRoad({ roadName, highway, maxspeed } = {}) {
  const parsedMax = parseMaxspeedTag(maxspeed);
  const name = normalizeRoadText(roadName);
  const hw = String(highway || '').replace(/_link$/, '');

  // Panamericana Norte / Sur (PE-1N / PE-1S) en todo el Perú: 90 a 100 km/h
  // Excluir "Antigua Panamericana" (es avenida urbana = 50 km/h, ej. Huaura/Huacho, Lurín, Chancay)
  if (
    name &&
    /\b(panamericana|pe-1n|pe-1s|pe-1)\b/.test(name) &&
    !/\bantigua\s+panamericana\b/.test(name)
  ) {
    if (parsedMax && parsedMax >= 90 && parsedMax <= 100) return parsedMax;
    return hw === 'trunk' ? 90 : 100;
  }

  // Excepciones de vías rápidas / autopistas / carreteras antes de la regla general de avenidas
  if (name) {
    if (/\b(interoceanica|carretera)\b/.test(name)) {
      return 100;
    }
    if (/\bautopista\b/.test(name)) {
      return 90;
    }
    if (/\b(via expresa|evitamiento|linea amarilla|ramiro priale)\b/.test(name)) {
      return 80;
    }
    if (/\bcosta verde\b/.test(name)) {
      return 60;
    }
    // Regla MTC Perú (D.S. 025-2021-MTC): todas las avenidas del Perú = 50 km/h
    // (prevalece sobre etiquetas OSM desactualizadas de 40/60/100 km/h)
    if (/\b(av\.?|avenida|avda\.?|prolongacion)\b/.test(name)) {
      return 50;
    }
    // Regla MTC Perú (D.S. 025-2021-MTC): todas las calles, jirones y pasajes = 30 km/h
    // (prevalece sobre etiquetas OSM desactualizadas de 40/50/60 km/h)
    if (/\b(jr\.?|jiron|calle|ca\.?|pasaje|psje|mz\.?|urb\.?)\b/.test(name)) {
      return 30;
    }
  }

  if (parsedMax) return parsedMax;

  if (hw === 'motorway') return 100;
  if (hw === 'trunk') return 90;
  if (hw === 'primary') return 50;
  if (hw === 'secondary') return 50;
  if (hw === 'tertiary') return 40;
  if (hw === 'residential' || hw === 'living_street' || hw === 'unclassified') {
    return 30;
  }

  return 30;
}

const OVERPASS_SPEED_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const HIGHWAY_PRIORITY = {
  motorway: 6,
  trunk: 5,
  primary: 4,
  secondary: 3,
  tertiary: 2,
  unclassified: 1,
  residential: 0,
  living_street: 0,
};

function fetchWithQuickTimeout(url, options = {}, timeoutMs = 4000, externalSignal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return fetch(url, { ...options, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  });
}

async function queryOverpassBestWay(lat, lng, signal) {
  const query = `[out:json][timeout:4];way(around:45,${lat},${lng})["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"];out geom;`;
  const encoded = encodeURIComponent(query);

  const attempts = OVERPASS_SPEED_MIRRORS.map(async (endpoint) => {
    const res = await fetchWithQuickTimeout(
      `${endpoint}?data=${encoded}`,
      { headers: { Accept: 'application/json' } },
      4000,
      signal
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data?.elements)) throw new Error('Invalid Overpass payload');
    return data.elements;
  });

  const elements = await Promise.any(attempts);
  const ways = elements
    .filter((way) => way.tags?.highway && way.geometry?.length >= 2)
    .map((way) => {
      const geometry = way.geometry.map((point) => [point.lat, point.lon]);
      const distance = distanceToPolylineMeters({ lat, lng }, geometry);
      const baseHw = String(way.tags.highway || '').replace(/_link$/, '');
      const rank = HIGHWAY_PRIORITY[baseHw] ?? 0;
      // En cruces de avenidas con calles laterales, dar leve prioridad a la vía principal si la distancia es similar (<= 10 m de diferencia)
      const effectiveDist = distance - rank * 2.5;
      return { ...way, geometry, distance, effectiveDist };
    })
    .filter((w) => w.distance <= 45)
    .sort((a, b) => a.effectiveDist - b.effectiveDist);

  return ways[0] || null;
}

/**
 * Consulta con prioridad:
 *  1. Buscar primero en la base propia de Radar Perú (/api/roads/lookup).
 *  2. Si la encuentra y no requiere revalidación, usar sus datos y enriquecer velocidad/sentido.
 *  3. Si no la encuentra, consultar OpenStreetMap (Overpass rápido con espejos + Nominatim en paralelo).
 *  4. Guardar la vía descubierta en Radar Perú (/api/roads/ingest) para validación progresiva.
 */
export async function fetchRoadSpeedLimit(lat, lng, signal, telemetryCtx = null) {
  // Prioridad 1 y 2: consultar primero la base propia de Radar Perú
  const localRoad = await lookupLearnedRoad(lat, lng, signal);
  if (signal?.aborted) return null;

  if (localRoad && localRoad.validation_status !== 'needs_recheck' && localRoad.street_name) {
    const normalizedLimit = inferSpeedLimitFromRoad({
      roadName: localRoad.street_name,
      highway: localRoad.highway_type,
      maxspeed: localRoad.max_speed_kmh,
    });

    // Enriquecer velocidad promedio, sentido y usuarios únicos en segundo plano
    if (telemetryCtx && (telemetryCtx.accuracy == null || telemetryCtx.accuracy <= 35)) {
      ingestLearnedRoad({
        latitude: lat,
        longitude: lng,
        street_name: localRoad.street_name,
        highway_type: localRoad.highway_type,
        max_speed_kmh: normalizedLimit,
        speed_kmh: telemetryCtx.speedKmh,
        heading: telemetryCtx.heading,
        accuracy: telemetryCtx.accuracy,
        device_id: telemetryCtx.deviceId,
        source: 'radar_peru',
      });
    }

    const stableWayId =
      localRoad.osm_way_id ||
      (localRoad.id ? `rp:${localRoad.id}` : `road:${normalizeRoadText(localRoad.street_name)}`);

    return {
      speedLimit: normalizedLimit,
      roadName: localRoad.street_name,
      wayId: stableWayId,
      directionLabel: localRoad.direction_label,
      avgSpeedKmh: localRoad.avg_speed_kmh,
      uniqueUsersCount: localRoad.unique_users_count,
      validationStatus: localRoad.validation_status,
      source: 'radar_peru',
    };
  }

  // Prioridad 3: consultar Overpass (con espejos y timeout 4s) y Nominatim en paralelo
  const overpassPromise = queryOverpassBestWay(lat, lng, signal).catch(() => null);
  const nominatimPromise = fetchWithQuickTimeout(
    `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=jsonv2&zoom=17`,
    { headers: { Accept: 'application/json' } },
    4000,
    signal
  )
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);

  const bestWay = await overpassPromise;
  if (signal?.aborted) return null;

  if (bestWay) {
    const { tags: best, id, geometry } = bestWay;
    const maxspeed = parseMaxspeedTag(best.maxspeed);
    const roadName = best.name || best.ref || '';
    const speedLimit = inferSpeedLimitFromRoad({
      roadName,
      highway: best.highway,
      maxspeed: best.maxspeed,
    });

    if (roadName) {
      ingestLearnedRoad({
        latitude: lat,
        longitude: lng,
        street_name: roadName,
        highway_type: best.highway,
        max_speed_kmh: speedLimit,
        speed_kmh: telemetryCtx?.speedKmh,
        heading: telemetryCtx?.heading,
        accuracy: telemetryCtx?.accuracy,
        device_id: telemetryCtx?.deviceId,
        source: 'osm',
      });
    }

    return {
      speedLimit,
      roadName,
      source: maxspeed ? 'osm_maxspeed' : 'osm_highway',
      wayId: id,
      geometry,
    };
  }

  // Respaldo rápido con Nominatim reverse (ya lanzado en paralelo)
  const revData = await nominatimPromise;
  if (signal?.aborted || !revData) return null;

  const roadName = revData?.address?.road || revData?.name || '';
  if (!roadName) return null;

  const inferredLimit = inferSpeedLimitFromRoad({ roadName });
  const fallbackWayId =
    revData?.osm_type === 'way' && revData?.osm_id
      ? Number(revData.osm_id)
      : `road:${normalizeRoadText(roadName)}`;

  ingestLearnedRoad({
    latitude: lat,
    longitude: lng,
    street_name: roadName,
    max_speed_kmh: inferredLimit,
    speed_kmh: telemetryCtx?.speedKmh,
    heading: telemetryCtx?.heading,
    accuracy: telemetryCtx?.accuracy,
    device_id: telemetryCtx?.deviceId,
    source: 'osm',
  });

  return {
    speedLimit: inferredLimit,
    roadName,
    wayId: fallbackWayId,
    source: 'nominatim_road',
  };
}
