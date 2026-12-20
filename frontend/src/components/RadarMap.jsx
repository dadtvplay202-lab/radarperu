import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Circle,
  MapContainer,
  Marker,
  Pane,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet-rotate';
import { API_BASE } from '../services/api';
import {
  bearingDegrees,
  computePolylineLengthMeters,
  formatDistance,
  formatDuration,
  sliceRemainingPolyline,
} from '../services/navigation';
import { getTomTomTrafficConfig } from '../services/trafficTomTom';
import { resolveTollAssistance } from '../services/tollConcessions';
import PlacesMapLayers from './PlacesMapLayers';
import VectorBasemapLayer from './VectorBasemapLayer';
import { sampleRouteTraffic } from '../services/routeTrafficSampler';

const RADAR_META = {
  speed_camera: { label: 'Cámara fija', color: '#ef4444', badge: '📷' },
  mobile_radar: { label: 'Radar móvil', color: '#f97316', badge: '📡' },
  red_light_camera: { label: 'Cámara de semáforo', color: '#dc2626', badge: '🚦' },
  police_control: { label: 'Control policial', color: '#3b82f6', badge: '🚓' },
  school_zone: { label: 'Zona escolar', color: '#eab308', badge: '🚸' },
  hazard: { label: 'Peligro vial', color: '#a855f7', badge: '⚠️' },
  toll_booth: { label: 'Peaje', color: '#0d9488', badge: '💰' },
  speed_bump: { label: 'Rompemuelles / Bache', color: '#d97706', badge: '〰️' },
  traffic_light: { label: 'Semáforo', color: '#16a34a', badge: '🚦' },
};

function TollRates({ description, radar }) {
  const lines = String(description || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const tariffLine = lines.find((line) => /^Tarifas:/i.test(line));
  const otherDesc = lines.filter((line) => !/^Tarifas:/i.test(line)).join(' ');
  const rates = tariffLine
    ? tariffLine
        .replace(/^Tarifas:/i, '')
        .split('|')
        .map((r) => r.trim())
        .filter(Boolean)
        .slice(0, 3)
    : [];
  const concession = resolveTollAssistance(radar);

  return (
    <>
      {otherDesc && <p className="popup-desc">{otherDesc}</p>}
      <div className="toll-rates">
        <strong>💰 Tarifas de peaje</strong>
        {rates.length > 0 ? (
          <ul>
            {rates.map((rate, i) => (
              <li key={i}>{rate}</li>
            ))}
          </ul>
        ) : (
          <span className="toll-rates-empty">Tarifa oficial por confirmar</span>
        )}
      </div>
      <div
        className="toll-rates"
        style={{
          marginTop: 8,
          background: '#fef2f2',
          borderColor: '#fecaca',
        }}
      >
        <strong style={{ color: '#b91c1c' }}>
          🚨 {concession.freeTow ? 'Grúa / Auxilio vial gratis 24h' : 'Emergencia vial 24h'}
        </strong>
        <div style={{ fontSize: 12, color: '#374151', marginTop: 2 }}>{concession.name}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {concession.phones.map((p) => (
            <a
              key={p.tel}
              href={`tel:${p.tel}`}
              className="btn-confirm-popup"
              style={{
                textDecoration: 'none',
                background: '#dc2626',
                color: '#fff',
                fontSize: 12,
                padding: '4px 8px',
              }}
            >
              📞 {p.label}
            </a>
          ))}
          {concession.whatsapp && (
            <a
              href={`https://wa.me/${concession.whatsapp}?text=${encodeURIComponent(
                `Hola ${concession.name}, necesito auxilio vial / grúa cerca de ${radar?.title || 'la vía'}.`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-photo-popup"
              style={{
                textDecoration: 'none',
                background: '#16a34a',
                color: '#fff',
                fontSize: 12,
                padding: '4px 8px',
              }}
            >
              💬 WhatsApp
            </a>
          )}
        </div>
      </div>
    </>
  );
}

const VERIFICATION_META = {
  verified: { label: '✅ Verificada', className: 'badge-verified' },
  pending: { label: '⏳ Pendiente', className: 'badge-pending' },
  removed: { label: '🚫 Retirada', className: 'badge-removed' },
};

const lastSeenFormatter = new Intl.DateTimeFormat('es-PE', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatLastSeen(dateStr) {
  if (!dateStr) return 'Sin registro';
  try {
    return lastSeenFormatter.format(new Date(dateStr.replace(' ', 'T')));
  } catch {
    return dateStr;
  }
}

function getRadarSizeTier(zoom) {
  if (zoom >= 15) return 'lg';
  if (zoom >= 13) return 'md';
  return 'sm';
}

const PIN_DIMS = {
  sm: { size: 16, anchor: 8, popup: -8 },
  md: { size: 21, anchor: 10.5, popup: -10 },
  lg: { size: 26, anchor: 13, popup: -13 },
};

function createRadarIcon({ color, badge }, draggable = false, tier = 'md') {
  const { size, anchor, popup } = PIN_DIMS[tier] || PIN_DIMS.md;
  return L.divIcon({
    className: 'custom-radar-icon',
    html: `<div class="radar-pin radar-pin-${tier} ${draggable ? 'radar-pin-draggable' : ''}" style="background:${color}"><span>${badge}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
    popupAnchor: [0, popup],
  });
}

const radarIcons = Object.fromEntries(
  Object.entries(RADAR_META).map(([type, meta]) => [
    type,
    {
      sm: createRadarIcon(meta, false, 'sm'),
      md: createRadarIcon(meta, false, 'md'),
      lg: createRadarIcon(meta, false, 'lg'),
      draggable: createRadarIcon(meta, true, 'lg'),
    },
  ])
);

function RadarMarkers({ radars, repositionMode, renderRadar }) {
  const map = useMap();
  const [viewport, setViewport] = useState(() => ({
    bounds: map.getBounds().pad(0.15),
    zoom: map.getZoom(),
  }));

  useEffect(() => {
    function updateViewport() {
      setViewport({ bounds: map.getBounds().pad(0.15), zoom: map.getZoom() });
    }

    map.on('moveend resize', updateViewport);
    return () => map.off('moveend resize', updateViewport);
  }, [map]);

  const groups = useMemo(() => {
    const cells = new Map();
    const shouldGroup = viewport.zoom < 12 && !repositionMode;
    for (const radar of radars) {
      const lat = Number(radar.latitude);
      const lng = Number(radar.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const position = L.latLng(lat, lng);
      if (!viewport.bounds.contains(position)) continue;

      if (!shouldGroup) {
        cells.set(`radar:${radar.id}`, [{ radar, position }]);
        continue;
      }
      const point = map.project(position, viewport.zoom);
      const key = `${Math.floor(point.x / 36)}:${Math.floor(point.y / 36)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({ radar, position });
    }

    return Array.from(cells, ([key, markers]) => {
      const first = markers[0];
      if (markers.length === 1) return first;
      const { lat, lng } = L.latLngBounds(markers.map(({ position }) => position)).getCenter();
      return {
        key,
        position: [lat, lng],
        icon: L.divIcon({
          className: 'radar-cluster',
          html: String(markers.length),
          iconSize: [24, 24],
        }),
        title: `${markers.length} puntos. Acercar mapa`,
      };
    });
  }, [map, radars, repositionMode, viewport]);

  const sizeTier = getRadarSizeTier(viewport.zoom);

  return groups.map(({ key, radar, position, icon, title }) => radar
    ? renderRadar(radar, position, sizeTier)
    : (
      <Marker
        key={key}
        position={position}
        icon={icon}
        title={title}
        alt={title}
        eventHandlers={{ click: () => map.setView(position, Math.min(12, viewport.zoom + 2)) }}
      />
    ));
}

const userGpsIcon = L.divIcon({
  className: 'custom-gps-icon',
  html: `<div class="gps-dot"><div class="gps-pulse"></div></div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

const USER_CAR_ICON_CACHE = new Map();

function createUserCarIcon(angleDeg = 0) {
  const bucket = Number.isFinite(angleDeg) ? ((Math.round(angleDeg / 5) * 5) % 360 + 360) % 360 : 0;
  const cached = USER_CAR_ICON_CACHE.get(bucket);
  if (cached) return cached;
  const icon = L.divIcon({
    className: 'custom-gps-icon',
    html: `<div class="gps-car-wrap" style="transform: rotate(${bucket}deg)">
      <div class="gps-pulse"></div>
      <svg viewBox="0 0 40 40" width="34" height="34" class="gps-car-svg" aria-hidden="true">
        <rect x="10" y="4" width="20" height="32" rx="7" fill="#2563eb" stroke="#ffffff" stroke-width="2.4"/>
        <rect x="13" y="9" width="14" height="8" rx="2.5" fill="#bae6fd"/>
        <rect x="14" y="24" width="12" height="5" rx="2" fill="#93c5fd"/>
        <rect x="12" y="3.5" width="4" height="2" rx="1" fill="#fde047"/>
        <rect x="24" y="3.5" width="4" height="2" rx="1" fill="#fde047"/>
      </svg>
    </div>`,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
  USER_CAR_ICON_CACHE.set(bucket, icon);
  return icon;
}

const originIcon = L.divIcon({
  className: 'custom-origin-icon',
  html: `<div class="origin-pin">A</div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
});

const destinationIcon = L.divIcon({
  className: 'custom-dest-icon',
  html: `<div class="dest-pin">🏁</div>`,
  iconSize: [34, 34],
  iconAnchor: [17, 17],
});

const TRAFFIC_META = {
  accident: { label: 'Accidente', color: '#dc2626', badge: '💥' },
  broken_vehicle: { label: 'Vehículo averiado', color: '#d97706', badge: '🔧' },
  congestion: { label: 'Congestión', color: '#ea580c', badge: '🚗' },
  construction: { label: 'Obras en la pista', color: '#ca8a04', badge: '🚧' },
  road_closed: { label: 'Calle cerrada', color: '#991b1b', badge: '⛔' },
  detour: { label: 'Desvío temporal', color: '#7c3aed', badge: '↪️' },
  weather: { label: 'Clima adverso', color: '#0284c7', badge: '🌧️' },
  flooded_street: { label: 'Calle inundada', color: '#0369a1', badge: '🌊' },
};

function createRouteLabelIcon(durationMin, distanceKm, isSelected, travelMode = 'driving') {
  const modeIcon = travelMode === 'bus' ? '🚌' : travelMode === 'walking' ? '🚶' : '🚗';
  const durationText = formatDuration(durationMin);
  return L.divIcon({
    className: 'custom-route-badge',
    html: `<div class="route-time-pill ${isSelected ? 'selected' : ''}"><strong>${modeIcon} ${durationText}</strong><span>${distanceKm} km</span></div>`,
    iconSize: [112, 36],
    iconAnchor: [56, 18],
  });
}

const TRAFFIC_PIN_DIMS = {
  sm: { size: 14, anchor: 7, popup: -7 },
  md: { size: 18, anchor: 9, popup: -9 },
  lg: { size: 22, anchor: 11, popup: -11 },
};

function createTrafficIcon(category, tier = 'sm', draggable = false) {
  const meta = TRAFFIC_META[category] || TRAFFIC_META.congestion;
  const { size, anchor, popup } = TRAFFIC_PIN_DIMS[tier] || TRAFFIC_PIN_DIMS.sm;
  return L.divIcon({
    className: 'custom-traffic-icon',
    html: `<div class="radar-pin traffic-pin traffic-pin-${tier} ${draggable ? 'radar-pin-draggable' : ''}" style="background:${meta.color}"><span>${meta.badge}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
    popupAnchor: [0, popup],
  });
}

const trafficIcons = Object.fromEntries(
  Object.keys(TRAFFIC_META).map((cat) => [
    cat,
    {
      sm: createTrafficIcon(cat, 'sm', false),
      md: createTrafficIcon(cat, 'md', false),
      lg: createTrafficIcon(cat, 'lg', false),
      draggable: createTrafficIcon(cat, 'lg', true),
    },
  ])
);

function TrafficMarkers({
  incidents,
  repositionMode = false,
  onMoveTrafficIncident,
  onConfirmTrafficIncident,
  onClearTrafficIncident,
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());

  useEffect(() => {
    const onZoom = () => setZoom(map.getZoom());
    map.on('zoomend', onZoom);
    return () => map.off('zoomend', onZoom);
  }, [map]);

  const tier = getRadarSizeTier(zoom);

  return incidents.map((inc, idx) => {
    const tMeta = TRAFFIC_META[inc.category] || TRAFFIC_META.congestion;
    const iconSet = trafficIcons[inc.category] || trafficIcons.congestion;
    const canDrag = repositionMode && inc.source !== 'tomtom' && Boolean(inc.id) && Boolean(onMoveTrafficIncident);
    return (
      <Marker
        key={`traffic-${inc.id || idx}-${canDrag ? 'drag' : tier}`}
        position={[Number(inc.latitude), Number(inc.longitude)]}
        icon={canDrag ? iconSet.draggable : iconSet[tier] || iconSet.sm}
        draggable={canDrag}
        eventHandlers={
          canDrag
            ? {
                dragend: (e) => {
                  const pos = e.target.getLatLng();
                  onMoveTrafficIncident(inc.id, pos.lat, pos.lng);
                },
              }
            : undefined
        }
      >
        <Popup>
          <div className="radar-popup">
            <span className="popup-tag" style={{ background: tMeta.color }}>
              {tMeta.label} ({inc.source === 'tomtom' ? 'TomTom' : 'Comunidad'})
            </span>
            {inc.road_name && <h4>{inc.road_name}</h4>}
            <p className="popup-desc">{inc.description}</p>
            {inc.source !== 'tomtom' && inc.id && (onConfirmTrafficIncident || onClearTrafficIncident) && (
              <div className="popup-actions">
                {onConfirmTrafficIncident && (
                  <button
                    type="button"
                    className="btn-confirm-popup"
                    onClick={() => onConfirmTrafficIncident(inc.id)}
                  >
                    Confirmar (+30d)
                  </button>
                )}
                {onClearTrafficIncident && (
                  <button
                    type="button"
                    className="btn-removed-popup"
                    onClick={() => onClearTrafficIncident(inc.id)}
                  >
                    Ya no está
                  </button>
                )}
              </div>
            )}
          </div>
        </Popup>
      </Marker>
    );
  });
}

const USER_PAN_RECENTER_MS = 10000;

function MapController({
  center,
  gpsActive,
  userPosition,
  previewPlace,
  followGps,
  recenterGpsKey,
  drivingView,
  tripActive,
  routePolyline,
  bearing,
  onBearingChange,
  onZoomChange,
}) {
  const map = useMap();
  const userPausedUntilRef = useRef(0);
  const recenterTimerRef = useRef(null);
  const isProgrammaticMoveRef = useRef(false);
  const latestStateRef = useRef({ gpsActive, userPosition, followGps, drivingView, tripActive });
  latestStateRef.current = { gpsActive, userPosition, followGps, drivingView, tripActive };

  const moveToGpsPosition = (pos, isDriving, isTrip, bearingOverride = null) => {
    if (!pos) return;
    let targetLat = pos.lat;
    let targetLng = pos.lng;

    // Zoom 17 nativo OSM: vías nítidas y amplio campo visual hacia adelante
    const desiredZoom = isTrip ? 17 : isDriving ? 17 : 16;

    // En modo conducción o viaje, desplazar la cámara SIEMPRE exactamente hacia arriba de la pantalla
    // usando el bearing real del mapa (así el auto queda centrado horizontalmente y en el tercio inferior,
    // sin salirse jamás por los costados aunque gire o esté detenido)
    if (isDriving || isTrip) {
      const currentBearing =
        typeof bearingOverride === 'number' && !Number.isNaN(bearingOverride)
          ? bearingOverride
          : typeof map.getBearing === 'function'
            ? map.getBearing()
            : typeof bearing === 'number'
              ? bearing
              : 0;
      const screenUpHeading = ((-currentBearing % 360) + 360) % 360;
      const visibleHeightPx =
        map.getContainer()?.parentElement?.clientHeight || window.innerHeight || 700;
      const effectiveZoom = Math.max(map.getZoom(), desiredZoom);
      const metersPerPx =
        (156543.03392 * Math.cos((pos.lat * Math.PI) / 180)) / (2 ** effectiveZoom);
      const shiftPx = Math.round(visibleHeightPx * 0.14);
      const offsetMeters = shiftPx * metersPerPx;
      const rad = (screenUpHeading * Math.PI) / 180;
      targetLat += (Math.cos(rad) * offsetMeters) / 111320;
      targetLng +=
        (Math.sin(rad) * offsetMeters) / (111320 * Math.cos((pos.lat * Math.PI) / 180));
    }

    isProgrammaticMoveRef.current = true;
    if (map.getZoom() < desiredZoom) {
      map.setView([targetLat, targetLng], desiredZoom, {
        animate: true,
      });
    } else {
      map.panTo([targetLat, targetLng], { animate: true, duration: 0.35 });
    }
    setTimeout(() => {
      isProgrammaticMoveRef.current = false;
    }, 450);
  };

  // Detectar movimientos del usuario en el mapa: pausar seguimiento GPS y recentrar tras 30 s sin moverse
  useEffect(() => {
    const clearRecenterTimer = () => {
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
    };

    const markUserInteraction = () => {
      const { gpsActive: active, userPosition: gpsPos, followGps: following, drivingView: driving, tripActive: inTrip } = latestStateRef.current;
      if (!active || !gpsPos) return;

      // Si el usuario buscó una dirección/calle (followGps === false y no está en viaje),
      // NO programar auto-centrado: se queda ahí hasta que pulse el botón Centrar GPS.
      if (!following && !driving && !inTrip) {
        clearRecenterTimer();
        return;
      }

      // El usuario tomó control manual del mapa durante seguimiento GPS:
      // 10 s si está en viaje iniciado, 30 s si no ha iniciado viaje (Web/PC y celular).
      const pauseMs = inTrip ? USER_PAN_RECENTER_MS : 30000;
      isProgrammaticMoveRef.current = false;
      userPausedUntilRef.current = Date.now() + pauseMs;
      clearRecenterTimer();
      recenterTimerRef.current = setTimeout(() => {
        recenterTimerRef.current = null;
        userPausedUntilRef.current = 0;
        const cur = latestStateRef.current;
        if (cur.gpsActive && cur.userPosition && (cur.followGps || cur.drivingView || cur.tripActive)) {
          moveToGpsPosition(cur.userPosition, cur.drivingView, cur.tripActive);
        }
      }, pauseMs);
    };

    const container = map.getContainer();
    const onUserZoomStart = () => {
      if (!isProgrammaticMoveRef.current) {
        markUserInteraction();
      }
    };

    map.on('dragstart', markUserInteraction);
    map.on('drag', markUserInteraction);
    map.on('dragend', markUserInteraction);
    map.on('zoomstart', onUserZoomStart);
    map.on('zoomend', onUserZoomStart);
    container.addEventListener('wheel', markUserInteraction, { passive: true });
    container.addEventListener('touchstart', markUserInteraction, { passive: true });
    container.addEventListener('touchmove', markUserInteraction, { passive: true });
    container.addEventListener('pointerdown', markUserInteraction, { passive: true });

    return () => {
      clearRecenterTimer();
      map.off('dragstart', markUserInteraction);
      map.off('drag', markUserInteraction);
      map.off('dragend', markUserInteraction);
      map.off('zoomstart', onUserZoomStart);
      map.off('zoomend', onUserZoomStart);
      container.removeEventListener('wheel', markUserInteraction);
      container.removeEventListener('touchstart', markUserInteraction);
      container.removeEventListener('touchmove', markUserInteraction);
      container.removeEventListener('pointerdown', markUserInteraction);
    };
  }, [map]);

  // Al iniciar viaje o apagar/encender GPS, limpiar la pausa manual para centrar de inmediato
  useEffect(() => {
    if (!gpsActive) {
      userPausedUntilRef.current = 0;
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
    }
  }, [gpsActive]);

  useEffect(() => {
    if (recenterGpsKey > 0 && gpsActive && userPosition) {
      userPausedUntilRef.current = 0;
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
      moveToGpsPosition(userPosition, drivingView, tripActive);
    }
  }, [recenterGpsKey]);

  useEffect(() => {
    const t = setTimeout(() => {
      map.invalidateSize({ animate: false });
      if (Date.now() < userPausedUntilRef.current) return;
      if (gpsActive && userPosition && (drivingView || tripActive || followGps)) {
        moveToGpsPosition(userPosition, drivingView, tripActive);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [drivingView, tripActive, map]);

  useEffect(() => {
    if (tripActive && gpsActive && userPosition) {
      userPausedUntilRef.current = 0;
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
      if (
        (typeof userPosition.heading !== 'number' || Number.isNaN(userPosition.heading)) &&
        Array.isArray(routePolyline) &&
        routePolyline.length >= 2 &&
        typeof onBearingChange === 'function'
      ) {
        const [aLat, aLng] = routePolyline[0];
        const [bLat, bLng] = routePolyline[1];
        const initHeading = bearingDegrees(aLat, aLng, bLat, bLng);
        onBearingChange((360 - initHeading) % 360);
      }
      moveToGpsPosition(userPosition, drivingView, true);
    }
  }, [tripActive]);

  useEffect(() => {
    if (previewPlace) {
      // Cancelar cualquier temporizador de recentrado GPS al mostrar una dirección/calle buscada
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
      userPausedUntilRef.current = 0;
      isProgrammaticMoveRef.current = true;
      map.setView([previewPlace.lat, previewPlace.lng], Math.max(map.getZoom(), 16));
      setTimeout(() => {
        isProgrammaticMoveRef.current = false;
      }, 450);
    }
  }, [map, previewPlace]);

  useEffect(() => {
    if (followGps && center) {
      if (Date.now() < userPausedUntilRef.current) {
        return;
      }
      moveToGpsPosition(center, drivingView, tripActive);
    }
  }, [center, followGps, drivingView, tripActive, map]);

  useEffect(() => {
    if (routePolyline && routePolyline.length > 1 && !followGps && !tripActive) {
      isProgrammaticMoveRef.current = true;
      map.fitBounds(routePolyline, {
        paddingTopLeft: [22, 74],
        paddingBottomRight: [22, 132],
        maxZoom: 17,
        animate: true,
      });
      setTimeout(() => {
        isProgrammaticMoveRef.current = false;
      }, 450);
    }
  }, [routePolyline, followGps, tripActive, map]);

  useEffect(() => {
    if (typeof map.setBearing === 'function' && typeof bearing === 'number') {
      const current = typeof map.getBearing === 'function' ? map.getBearing() : 0;
      const normalizedDiff = Math.abs((((current - bearing) % 360) + 540) % 360 - 180);
      if (normalizedDiff > 0.5 || (bearing === 0 && Math.abs(current) > 0.5)) {
        map.setBearing(bearing);
        const s = latestStateRef.current;
        if (
          Date.now() >= userPausedUntilRef.current &&
          s.followGps &&
          s.gpsActive &&
          s.userPosition &&
          (s.drivingView || s.tripActive)
        ) {
          moveToGpsPosition(s.userPosition, s.drivingView, s.tripActive, bearing);
        }
      }
    }
  }, [bearing, map]);

  useEffect(() => {
    let lastReportedBearing = null;
    const commitBearing = () => {
      if (typeof map.getBearing === 'function' && onBearingChange) {
        const next = Math.round(map.getBearing());
        if (next !== lastReportedBearing) {
          lastReportedBearing = next;
          onBearingChange(next);
        }
      }
    };
    const handleZoom = () => {
      if (onZoomChange) {
        onZoomChange(map.getZoom());
      }
    };
    // Solo notificar a React al terminar de girar (VectorBasemapLayer sincroniza el giro directo a 60fps sin re-renderizar App)
    map.on('rotateend', commitBearing);
    map.on('zoomend', handleZoom);
    return () => {
      map.off('rotateend', commitBearing);
      map.off('zoomend', handleZoom);
    };
  }, [map, onBearingChange, onZoomChange]);

  return null;
}

function OrderedPolyline({ order, orderKey, children, ...props }) {
  const polyRef = useRef(null);

  useEffect(() => {
    const layer = polyRef.current;
    if (!layer) return;
    if (order === 'front' && typeof layer.bringToFront === 'function') {
      layer.bringToFront();
    } else if (order === 'back' && typeof layer.bringToBack === 'function') {
      layer.bringToBack();
    }
  }, [order, orderKey, props.positions]);

  return (
    <Polyline ref={polyRef} {...props}>
      {children}
    </Polyline>
  );
}

function MapClickHandler({ onMapClick }) {
  useMapEvents({
    click(e) {
      onMapClick({ lat: e.latlng.lat, lng: e.latlng.lng });
    },
  });
  return null;
}

function RadarMap({
  center,
  previewPlace,
  gpsActive = false,
  userPosition,
  followGps,
  recenterGpsKey = 0,
  drivingView = false,
  tripActive = false,
  radars,
  trafficIncidents,
  route,
  routeAlternatives = [],
  selectedRouteIdx = 0,
  onSelectRoute,
  origin,
  destination,
  onMoveOrigin,
  onMoveDestination,
  onConfirmRadar,
  onReportRemovedRadar,
  onConfirmTrafficIncident,
  onClearTrafficIncident,
  onUploadRadarPhoto,
  onMoveRadar,
  onMoveTrafficIncident,
  repositionMode,
  bearing,
  onBearingChange,
  onZoomChange,
  onMapClick,
  showTrafficLayer,
  showFuelLayer = false,
  showParkingLayer = false,
  showAssistanceLayer = false,
  fuelStations = [],
  parkingLots = [],
  roadsideServices = [],
  onConfirmFuel,
  onUpdateFuelPrices,
  onCreateFuel,
  onUpdateParkingAvailability,
  onCreateParking,
  onConfirmAssistance,
  onCreateAssistance,
  onUpdateAssistance,
  canEditPlaces = false,
  onMovePlace,
  onDeletePlace,
  onNavigateToPlace,
}) {
  const tomtom = getTomTomTrafficConfig();
  const [vectorReady, setVectorReady] = useState(false);
  const onSelectRouteRef = useRef(onSelectRoute);
  onSelectRouteRef.current = onSelectRoute;
  const [sampledTraffic, setSampledTraffic] = useState(null);
  const trafficSampleRef = useRef({ key: '', at: 0, timer: null, busy: false });
  const routePolylineForTraffic = route?.polyline;

  // Colorear la ruta con el tráfico real (verde/ámbar/rojo) leyendo el flujo en vivo bajo la línea, como Google Maps
  useEffect(() => {
    const poly = routePolylineForTraffic;
    const state = trafficSampleRef.current;
    if (!Array.isArray(poly) || poly.length < 2 || route?.travelMode === 'walking') {
      setSampledTraffic(null);
      state.key = '';
      return undefined;
    }
    const last = poly[poly.length - 1];
    const routeKey = `${selectedRouteIdx}:${Number(last[0]).toFixed(4)},${Number(last[1]).toFixed(4)}`;
    const isNewRoute = routeKey !== state.key;
    const now = Date.now();
    const wait = isNewRoute ? 150 : Math.max(250, 9000 - (now - state.at));
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        const sections = await sampleRouteTraffic(poly);
        state.key = routeKey;
        state.at = Date.now();
        setSampledTraffic(sections);
      } catch {
        setSampledTraffic(null);
      } finally {
        state.busy = false;
      }
    }, wait);
    return () => {
      if (state.timer) clearTimeout(state.timer);
    };
  }, [routePolylineForTraffic, selectedRouteIdx, route?.travelMode]);

  // Refrescar el tráfico de la ruta cada 2 minutos aunque no cambie la línea
  useEffect(() => {
    if (!routePolylineForTraffic?.length) return undefined;
    const id = setInterval(() => {
      trafficSampleRef.current.at = 0;
      sampleRouteTraffic(routePolylineForTraffic)
        .then((sections) => {
          trafficSampleRef.current.at = Date.now();
          setSampledTraffic(sections);
        })
        .catch(() => {});
    }, 120000);
    return () => clearInterval(id);
  }, [routePolylineForTraffic]);
  const trafficTileUrl =
    tomtom.enabled && tomtom.tileUrl
      ? tomtom.tileUrl
      : `${API_BASE}/traffic/tile/{z}/{x}/{y}.png`;

  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={13}
      zoomSnap={0.25}
      zoomDelta={0.5}
      className={`radar-map ${vectorReady ? 'vector-active' : ''}`}
      zoomControl={false}
      attributionControl={false}
      preferCanvas={true}
      rotate={true}
      touchRotate={true}
      shiftKeyRotate={true}
      rotateControl={false}
      bearing={bearing}
    >
      {/* Capa vectorial OpenStreetMap (MapLibre GL): letras siempre horizontales y por encima del tráfico */}
      <VectorBasemapLayer
        bearing={bearing}
        showTrafficLayer={showTrafficLayer}
        trafficTileUrl={trafficTileUrl}
        onReadyChange={setVectorReady}
      />

      {/* Respaldo raster OpenStreetMap automático si no hay WebGL o mientras carga/modo sin señal */}
      {!vectorReady && (
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxNativeZoom={17}
          maxZoom={19}
          keepBuffer={2}
          updateWhenIdle={true}
          updateWhenZooming={false}
        />
      )}

      {/* Respaldo de capa visual de tráfico en vivo TomTom solo cuando no está activa la capa vectorial */}
      {!vectorReady && showTrafficLayer && (
        <TileLayer
          url={trafficTileUrl}
          opacity={0.56}
          maxZoom={19}
          keepBuffer={1}
          updateWhenIdle={true}
          updateWhenZooming={false}
        />
      )}

      <MapController
        center={userPosition || origin || center}
        gpsActive={gpsActive}
        userPosition={userPosition}
        previewPlace={previewPlace}
        followGps={followGps}
        recenterGpsKey={recenterGpsKey}
        drivingView={drivingView}
        tripActive={tripActive}
        routePolyline={route?.polyline}
        bearing={bearing}
        onBearingChange={onBearingChange}
        onZoomChange={onZoomChange}
      />
      <MapClickHandler onMapClick={onMapClick} />

      {/* Posición GPS del conductor (alineada sobre la ruta activa al conducir) */}
      {userPosition && (() => {
        const snap =
          tripActive && route?.polyline?.length >= 2
            ? sliceRemainingPolyline(userPosition, route.polyline, 0)
            : null;
        const useSnap = snap?.snappedPoint && (snap.snapDistanceMeters ?? Infinity) <= 85;
        const displayLat = useSnap ? snap.snappedPoint.lat : userPosition.lat;
        const displayLng = useSnap ? snap.snappedPoint.lng : userPosition.lng;
        const rawHeading =
          typeof userPosition.heading === 'number' && !Number.isNaN(userPosition.heading)
            ? userPosition.heading
            : null;
        const carHeading =
          rawHeading !== null && (userPosition.speedKmh ?? 0) >= 8
            ? rawHeading
            : (useSnap ? snap.segmentHeading : null) ?? rawHeading ?? 0;

        return (
          <>
            <Circle
              center={[displayLat, displayLng]}
              radius={Math.min(userPosition.accuracy || 35, 120)}
              pathOptions={{ color: '#38bdf8', fillColor: '#38bdf8', fillOpacity: 0.14, weight: 1 }}
            />
            <Marker
              position={[displayLat, displayLng]}
              icon={
                tripActive
                  ? createUserCarIcon(carHeading + (bearing || 0))
                  : userGpsIcon
              }
            >
              <Popup>
                <strong>Tu ubicación GPS</strong>
                <br />
                Velocidad: {userPosition.speedKmh ?? 0} km/h
              </Popup>
            </Marker>
          </>
        );
      })()}

      {/* Origen, Destino y ruta OSRM (arrastrables para ajuste exacto) */}
      {origin && (
        <Marker
          position={[origin.lat, origin.lng]}
          icon={originIcon}
          draggable={Boolean(onMoveOrigin)}
          eventHandlers={
            onMoveOrigin
              ? {
                  dragend: (e) => {
                    const pos = e.target.getLatLng();
                    onMoveOrigin(pos.lat, pos.lng);
                  },
                }
              : undefined
          }
        >
          <Popup>
            <strong>Punto de salida</strong>
            <br />
            {origin.label}
            <br />
            <small>Puedes arrastrar este punto para ajustarlo</small>
          </Popup>
        </Marker>
      )}

      {destination && (
        <Marker
          position={[destination.lat, destination.lng]}
          icon={destinationIcon}
          draggable={Boolean(onMoveDestination)}
          eventHandlers={
            onMoveDestination
              ? {
                  dragend: (e) => {
                    const pos = e.target.getLatLng();
                    onMoveDestination(pos.lat, pos.lng);
                  },
                }
              : undefined
          }
        >
          <Popup>
            <div className="radar-popup">
              <strong>Punto de llegada</strong>
              <p className="popup-desc" style={{ margin: '4px 0' }}>{destination.label}</p>
              <small style={{ display: 'block', marginBottom: '6px' }}>
                Arrastra la banderita para ubicar el punto exacto
              </small>
              <div className="popup-actions" style={{ flexWrap: 'wrap' }}>
                <a
                  className="btn-confirm-popup"
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `📍 ${destination.label}\n\nRadar Perú:\n${window.location.origin}/?lat=${Number(destination.lat).toFixed(6)}&lng=${Number(destination.lng).toFixed(6)}&label=${encodeURIComponent(destination.label || 'Ubicación')}\n\nGoogle Maps:\nhttps://www.google.com/maps/search/?api=1&query=${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}\n\nWaze:\nhttps://waze.com/ul?ll=${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}&navigate=yes`
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  WhatsApp
                </a>
                <a
                  className="btn-photo-popup"
                  href={`https://www.google.com/maps/search/?api=1&query=${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Maps
                </a>
                <a
                  className="btn-photo-popup"
                  href={`https://waze.com/ul?ll=${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}&navigate=yes`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Waze
                </a>
                <a
                  className="btn-photo-popup"
                  href={`geo:${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}?q=${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}(${encodeURIComponent(destination.label || 'Ubicación')})`}
                >
                  Otra app
                </a>
              </div>
            </div>
          </Popup>
        </Marker>
      )}

      {/* Rutas alternativas (ocultas cuando el viaje está iniciado) */}
      {!tripActive &&
        routeAlternatives.map((alt, idx) => {
        if (idx === selectedRouteIdx || !alt?.polyline?.length) return null;
        return (
          <Fragment key={`alt-route-${idx}`}>
            {/* Relleno celeste visible; al enviarse atrás primero y el borde oscuro después, el borde queda debajo */}
            <OrderedPolyline
              order="back"
              orderKey={`${selectedRouteIdx}-${route?.distanceKm || 0}`}
              positions={alt.polyline}
              pathOptions={{ color: '#93c5fd', weight: 5.5, opacity: 0.95 }}
              eventHandlers={{ click: () => onSelectRoute?.(idx) }}
            />
            <OrderedPolyline
              order="back"
              orderKey={`${selectedRouteIdx}-${route?.distanceKm || 0}`}
              positions={alt.polyline}
              pathOptions={{ color: '#334155', weight: 9, opacity: 0.9 }}
              eventHandlers={{ click: () => onSelectRoute?.(idx) }}
            />
          </Fragment>
        );
      })}

      {/* Etiquetas flotantes clicables con tiempo y km de cada ruta (siempre encima de los íconos y separadas entre sí) */}
      <Pane name="routeBadgesPane" style={{ zIndex: 680, pointerEvents: 'none' }}>
        {!tripActive &&
          routeAlternatives.length > 0 &&
          (() => {
            const placedPositions = [];
            const candidateRatios = [0.5, 0.32, 0.68, 0.22, 0.78, 0.42, 0.58];

            return routeAlternatives.map((alt, idx) => {
              const pts = alt?.polyline;
              if (!pts || pts.length < 2) return null;

              let bestPos = pts[Math.floor(pts.length * 0.5)];
              if (placedPositions.length > 0) {
                let bestScore = -1;
                for (const ratio of candidateRatios) {
                  const i = Math.min(pts.length - 1, Math.max(0, Math.floor(pts.length * ratio)));
                  const cand = pts[i];
                  let minDistSq = Infinity;
                  for (const prev of placedPositions) {
                    const dLat = cand[0] - prev[0];
                    const dLng = cand[1] - prev[1];
                    const dSq = dLat * dLat + dLng * dLng;
                    if (dSq < minDistSq) minDistSq = dSq;
                  }
                  if (minDistSq > bestScore) {
                    bestScore = minDistSq;
                    bestPos = cand;
                  }
                }
              }
              placedPositions.push(bestPos);

              const isSelected = idx === selectedRouteIdx;
              const modeEmoji =
                alt.travelMode === 'bus' ? '🚌' : alt.travelMode === 'walking' ? '🚶' : '🚗';
              const placeLeft = idx % 2 === 1;
              const badgeIcon = L.divIcon({
                className: 'custom-route-badge',
                html: `<button type="button" class="route-time-pill ${isSelected ? 'selected' : ''}"><strong>${modeEmoji} ${formatDuration(alt.durationMin)}</strong><span>${alt.distanceKm} km</span></button>`,
                iconSize: [72, 26],
                iconAnchor: placeLeft ? [82, 13] : [-10, 13],
              });
              return (
                <Marker
                  key={`route-badge-${idx}-${isSelected ? 'sel' : 'alt'}-${alt.durationMin}-${alt.distanceKm}`}
                  position={bestPos}
                  icon={badgeIcon}
                  pane="routeBadgesPane"
                  interactive={true}
                  bubblingMouseEvents={false}
                  zIndexOffset={isSelected ? 1900 : 1700}
                  eventHandlers={{
                    add: (e) => {
                      const el = e.target.getElement?.();
                      if (el) {
                        L.DomEvent.disableClickPropagation(el);
                        el.style.pointerEvents = 'auto';
                        el.onclick = (ev) => {
                          ev.preventDefault();
                          ev.stopPropagation();
                          onSelectRouteRef.current?.(idx);
                        };
                      }
                    },
                    click: (e) => {
                      L.DomEvent.stopPropagation(e);
                      onSelectRouteRef.current?.(idx);
                    },
                  }}
                />
              );
            });
          })()}
      </Pane>

      {/* Ruta activa (encima de las rutas grises, pero debajo del tráfico en ruta y de todos los íconos) */}
      {route?.polyline && (
        <>
          <OrderedPolyline
            order="front"
            orderKey={`outline-${selectedRouteIdx}-${routeAlternatives.length}`}
            positions={route.polyline}
            pathOptions={{
              color: '#1e3a8a',
              weight: 8.5,
              opacity: showTrafficLayer ? 0.72 : 0.88,
              lineCap: 'round',
              lineJoin: 'round',
            }}
          />
          <OrderedPolyline
            order="front"
            orderKey={`main-${selectedRouteIdx}-${routeAlternatives.length}`}
            positions={route.polyline}
            pathOptions={{
              color: route.travelMode === 'walking' ? '#0ea5e9' : '#3b82f6',
              weight: 5.5,
              opacity: showTrafficLayer ? 0.78 : 0.96,
              lineCap: 'round',
              lineJoin: 'round',
              dashArray: route.travelMode === 'walking' ? '4 8' : undefined,
            }}
          />
          {/* Pane dedicado (zIndex 430) estrictamente ENCIMA de la ruta azul (overlayPane 400) para que el tráfico ámbar/rojo jamás quede tapado */}
          <Pane name="routeTrafficPane" style={{ zIndex: 430, pointerEvents: 'none' }}>
            {sampledTraffic !== null &&
              sampledTraffic.map((sec, idx) => {
                const isHeavy = sec.level === 'heavy';
                const segColor = isHeavy ? '#ef4444' : '#f59e0b';
                const outlineColor = isHeavy ? '#7f1d1d' : '#92400e';
                const segMeters = computePolylineLengthMeters(sec.points);
                return (
                  <Fragment key={`sampled-traffic-${idx}-${sec.level}`}>
                    <Polyline
                      pane="routeTrafficPane"
                      positions={sec.points}
                      pathOptions={{
                        color: outlineColor,
                        weight: 9.5,
                        opacity: 0.95,
                        lineCap: 'round',
                        lineJoin: 'round',
                      }}
                    />
                    <Polyline
                      pane="routeTrafficPane"
                      positions={sec.points}
                      pathOptions={{
                        color: segColor,
                        weight: 6.5,
                        opacity: 1,
                        lineCap: 'round',
                        lineJoin: 'round',
                      }}
                    >
                      <Popup>
                        <div className="radar-popup">
                          <span className="popup-tag" style={{ background: segColor }}>
                            {isHeavy ? '🔴 Tráfico intenso' : '🟠 Tráfico moderado'}
                          </span>
                          <h4>{isHeavy ? 'Congestión fuerte en tu ruta' : 'Tránsito lento en tu ruta'}</h4>
                          <p className="popup-desc">
                            Tramo afectado: <strong>{formatDistance(segMeters)}</strong>
                          </p>
                        </div>
                      </Popup>
                    </Polyline>
                  </Fragment>
                );
              })}
            {(sampledTraffic === null ? route.trafficSections || [] : []).map((sec, idx) => {
              if (sec.level === 'light') return null;
              const segPoints = route.polyline.slice(sec.start, sec.end + 1);
              if (segPoints.length < 2) return null;
              const isHeavy = sec.level === 'heavy';
              const segColor = isHeavy ? '#ef4444' : '#f59e0b';
              const outlineColor = isHeavy ? '#7f1d1d' : '#92400e';
              const segMeters = computePolylineLengthMeters(segPoints);
              const delaySec = Number(sec.delaySeconds || 0);
              const delayText =
                delaySec >= 60
                  ? `+${Math.round(delaySec / 60)} min de retraso aprox.`
                  : delaySec > 0
                    ? `+${delaySec} s de retraso aprox.`
                    : isHeavy
                      ? 'Velocidad muy reducida en este tramo'
                      : 'Tránsito lento en este tramo';
              const catLabels = {
                JAM: 'Congestión vehicular',
                ROAD_WORK: 'Obras en la vía',
                ROAD_CLOSURE: 'Cierre de vía',
                ACCIDENT: 'Accidente reportado',
                LANE_CLOSURE: 'Carril cerrado',
                DANGEROUS_CONDITIONS: 'Condiciones peligrosas',
                WEATHER: 'Clima adverso',
              };
              const causeLabel = catLabels[sec.category] || 'Congestión vehicular';
              return (
                <Fragment key={`traffic-sec-${idx}-${sec.start}`}>
                  <Polyline
                    pane="routeTrafficPane"
                    positions={segPoints}
                    pathOptions={{
                      color: outlineColor,
                      weight: 9.5,
                      opacity: 0.95,
                      lineCap: 'round',
                      lineJoin: 'round',
                    }}
                  />
                  <Polyline
                    pane="routeTrafficPane"
                    positions={segPoints}
                    pathOptions={{
                      color: segColor,
                      weight: 6.5,
                      opacity: 1,
                      lineCap: 'round',
                      lineJoin: 'round',
                    }}
                  >
                    <Popup>
                      <div className="radar-popup">
                        <span className="popup-tag" style={{ background: segColor }}>
                          {isHeavy ? '🔴 Tráfico intenso' : '🟠 Tráfico moderado'}
                        </span>
                        <h4>{causeLabel}</h4>
                        <p className="popup-desc">
                          Tramo afectado: <strong>{formatDistance(segMeters)}</strong>
                          <br />
                          {delayText}
                        </p>
                      </div>
                    </Popup>
                  </Polyline>
                </Fragment>
              );
            })}
          </Pane>
        </>
      )}

      {/* Radares y controles */}
      <RadarMarkers radars={radars} repositionMode={repositionMode} renderRadar={(radar, position, sizeTier = 'md') => {
        const meta = RADAR_META[radar.type] || RADAR_META.speed_camera;
        const vMeta = VERIFICATION_META[radar.verification_status] || VERIFICATION_META.pending;
        const icons = radarIcons[radar.type] || radarIcons.speed_camera;
        return (
          <Marker
            key={`radar-${radar.id}-${repositionMode ? 'drag' : 'fix'}`}
            position={position}
            icon={repositionMode ? icons.draggable : (icons[sizeTier] || icons.md)}
            draggable={repositionMode}
            eventHandlers={
              repositionMode
                ? {
                    dragend: (e) => {
                      const pos = e.target.getLatLng();
                      onMoveRadar(radar.id, pos.lat, pos.lng);
                    },
                  }
                : undefined
            }
          >
            <Popup>
              <div className="radar-popup">
                <div className="popup-badges">
                  <span className="popup-tag" style={{ background: meta.color }}>
                    {meta.label}
                  </span>
                  <span className={`popup-verify ${vMeta.className}`}>{vMeta.label}</span>
                </div>
                <h4>{radar.title}</h4>
                {radar.road_name && <p className="popup-road">{radar.road_name}</p>}
                {radar.speed_limit_kmh && (
                  <p className="popup-limit">Límite: {radar.speed_limit_kmh} km/h</p>
                )}
                {radar.type === 'toll_booth' ? (
                  <TollRates description={radar.description} radar={radar} />
                ) : (
                  radar.description && <p className="popup-desc">{radar.description}</p>
                )}

                <div className="popup-reliability">
                  <span>🕒 Último avistamiento: {formatLastSeen(radar.last_seen_at || radar.created_at)}</span>
                  <span>👍 {radar.confirmations ?? 1} usuarios la confirmaron</span>
                </div>

                {radar.photo_url && (
                  <a href={radar.photo_url} target="_blank" rel="noreferrer" className="popup-photo-link">
                    <img src={radar.photo_url} alt={radar.title} className="popup-photo" />
                  </a>
                )}

                <div className="popup-actions">
                  <button
                    type="button"
                    className="btn-confirm-popup"
                    onClick={() => onConfirmRadar(radar.id)}
                  >
                    Confirmar
                  </button>
                  <label className="btn-photo-popup">
                    📷 Foto
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onUploadRadarPhoto(radar.id, file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-removed-popup"
                    onClick={() => onReportRemovedRadar(radar.id)}
                  >
                    Ya no está
                  </button>
                </div>
              </div>
            </Popup>
          </Marker>
        );
      }} />

      {/* Incidentes de tráfico comunitario en vivo (y TomTom) */}
      {showTrafficLayer && (
        <TrafficMarkers
          incidents={trafficIncidents}
          repositionMode={repositionMode}
          onMoveTrafficIncident={onMoveTrafficIncident}
          onConfirmTrafficIncident={onConfirmTrafficIncident}
          onClearTrafficIncident={onClearTrafficIncident}
        />
      )}

      {/* Mapa de Grifos, Estacionamientos y Asistencia Vehicular */}
      <PlacesMapLayers
        showFuel={showFuelLayer}
        showParking={showParkingLayer}
        showAssistance={showAssistanceLayer}
        repositionMode={repositionMode}
        canEditPlaces={canEditPlaces}
        onMovePlace={onMovePlace}
        onDeletePlace={onDeletePlace}
        fuelStations={fuelStations}
        parkingLots={parkingLots}
        roadsideServices={roadsideServices}
        userPosition={userPosition}
        onConfirmFuel={onConfirmFuel}
        onUpdateFuelPrices={onUpdateFuelPrices}
        onCreateFuel={onCreateFuel}
        onUpdateParkingAvailability={onUpdateParkingAvailability}
        onCreateParking={onCreateParking}
        onConfirmAssistance={onConfirmAssistance}
        onCreateAssistance={onCreateAssistance}
        onUpdateAssistance={onUpdateAssistance}
        onNavigateToPlace={onNavigateToPlace}
      />
    </MapContainer>
  );
}

export default memo(RadarMap);
