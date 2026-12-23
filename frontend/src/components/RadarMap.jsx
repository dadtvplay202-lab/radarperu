import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  LngLatBounds,
  Map as MapLibreMap,
  Popup as MapLibrePopup,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { API_BASE } from '../services/api';
import {
  bearingDegrees,
  computePolylineLengthMeters,
  formatDistance,
  formatDuration,
  snapToPolyline,
} from '../services/navigation';
import { getTomTomTrafficConfig } from '../services/trafficTomTom';
import { resolveTollAssistance } from '../services/tollConcessions';
import { useLiveGpsPosition } from '../services/gpsStore';
import {
  MapLibreContext,
  MapLibreMarker,
  VECTOR_STYLE_URL,
  createCircleGeoJson,
  ensureMapLibreTrafficLayer,
  ensureMapLibreWorkerUrl,
  getCachedVectorStyle,
  readLastGpsCoords,
  tuneMapLibreLabelLayers,
  warmVectorStyleCache,
} from './MapLibreCore';
import PlacesMapLayers from './PlacesMapLayers';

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

const VERIFICATION_META = {
  verified: { label: 'Verificado', className: 'badge-verified' },
  pending: { label: 'Reportado', className: 'badge-pending' },
  removed: { label: 'Retirado', className: 'badge-removed' },
};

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

const USER_PAN_RECENTER_MS = 10000;

function formatLastSeen(value) {
  if (!value) return 'Hoy';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return 'Hoy';
  const diffDays = Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
  if (diffDays === 0) return 'Hoy';
  if (diffDays === 1) return 'Ayer';
  return `Hace ${diffDays} días`;
}

function getRadarSizeTier(leafletZoom) {
  if (leafletZoom >= 16) return 'lg';
  if (leafletZoom >= 13) return 'md';
  return 'sm';
}

function radarPinHtml({ color, badge }, tier = 'md', draggable = false) {
  return `<div class="radar-pin radar-pin-${tier} ${draggable ? 'radar-pin-draggable' : ''}" style="background:${color}"><span>${badge}</span></div>`;
}

function trafficPinHtml(category, tier = 'sm', draggable = false) {
  const meta = TRAFFIC_META[category] || TRAFFIC_META.congestion;
  return `<div class="radar-pin traffic-pin traffic-pin-${tier} ${draggable ? 'radar-pin-draggable' : ''}" style="background:${meta.color}"><span>${meta.badge}</span></div>`;
}

function userCarHtml(angleDeg = 0) {
  const bucket = Number.isFinite(angleDeg)
    ? (((Math.round(angleDeg / 5) * 5) % 360) + 360) % 360
    : 0;
  return `<div class="gps-car-wrap" style="transform: rotate(${bucket}deg)">
    <div class="gps-pulse"></div>
    <svg viewBox="0 0 40 40" width="34" height="34" class="gps-car-svg" aria-hidden="true">
      <rect x="10" y="4" width="20" height="32" rx="7" fill="#2563eb" stroke="#ffffff" stroke-width="2.4"/>
      <rect x="13" y="9" width="14" height="8" rx="2.5" fill="#bae6fd"/>
      <rect x="14" y="24" width="12" height="5" rx="2" fill="#93c5fd"/>
      <rect x="12" y="3.5" width="4" height="2" rx="1" fill="#fde047"/>
      <rect x="24" y="3.5" width="4" height="2" rx="1" fill="#fde047"/>
    </svg>
  </div>`;
}

const USER_GPS_HTML = '<div class="gps-dot"><div class="gps-pulse"></div></div>';
const ORIGIN_HTML = '<div class="origin-pin">A</div>';
const DEST_HTML = `<div class="dest-pin-svg" aria-label="Destino">
  <svg viewBox="0 0 40 52" width="26" height="34" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 2px 3px rgba(15,23,42,0.35))">
    <path d="M20 2.5C10.9 2.5 3.5 9.9 3.5 19c0 11.8 13.7 25.3 15.5 27.1.55.55 1.45.55 2 0C22.8 44.3 36.5 30.8 36.5 19 36.5 9.9 29.1 2.5 20 2.5z" fill="#ef4444" stroke="#ffffff" stroke-width="2.4"/>
    <circle cx="20" cy="19" r="6.2" fill="#ffffff"/>
    <circle cx="20" cy="19" r="2.8" fill="#dc2626"/>
  </svg>
</div>`;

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
          <p className="popup-desc" style={{ margin: '4px 0 0' }}>
            Tarifa referencial según eje/categoría vehicular.
          </p>
        )}
      </div>
      {concession && (
        <div className="toll-concession-aid">
          <strong>
            🚨 {concession.freeTow ? 'Grúa / Auxilio gratis 24 h' : 'Auxilio vial'} ({concession.name})
          </strong>
          {concession.corridor && (
            <p className="popup-desc" style={{ margin: '3px 0 6px' }}>
              {concession.corridor}
            </p>
          )}
          <div className="popup-actions" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(concession.phones || []).map((ph, i) => (
              <a
                key={i}
                href={`tel:${String(ph.tel || ph.label || '').replace(/[^\d+]/g, '')}`}
                className="btn-confirm-popup"
                style={{ textDecoration: 'none' }}
              >
                📞 {ph.label}
              </a>
            ))}
            {concession.whatsapp && (
              <a
                href={`https://wa.me/${concession.whatsapp}?text=${encodeURIComponent(
                  `Hola ${concession.name}, necesito auxilio vial / grúa cerca de ${radar?.title || 'este peaje'}.`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-photo-popup"
                style={{ textDecoration: 'none' }}
              >
                💬 WhatsApp
              </a>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function toLngLatCoords(polyline) {
  if (!Array.isArray(polyline)) return [];
  const out = [];
  for (let i = 0; i < polyline.length; i++) {
    const pt = polyline[i];
    if (Array.isArray(pt) && pt.length >= 2) {
      const lat = Number(pt[0]);
      const lng = Number(pt[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        out.push([lng, lat]);
      }
    }
  }
  return out;
}

function ensureRouteAndGpsLayers(glMap) {
  if (!glMap || !glMap.getStyle()?.layers?.length) return false;
  try {
    const layers = glMap.getStyle()?.layers || [];
    const firstSymbol = layers.find((l) => l.type === 'symbol')?.id;
    const emptyFc = { type: 'FeatureCollection', features: [] };

    if (!glMap.getSource('gps-accuracy-source')) {
      glMap.addSource('gps-accuracy-source', { type: 'geojson', data: emptyFc });
      glMap.addLayer(
        {
          id: 'gps-accuracy-fill',
          type: 'fill',
          source: 'gps-accuracy-source',
          paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0.14 },
        },
        firstSymbol
      );
      glMap.addLayer(
        {
          id: 'gps-accuracy-line',
          type: 'line',
          source: 'gps-accuracy-source',
          paint: { 'line-color': '#38bdf8', 'line-width': 1 },
        },
        firstSymbol
      );
    }

    if (!glMap.getSource('route-alt-source')) {
      glMap.addSource('route-alt-source', { type: 'geojson', data: emptyFc });
      glMap.addLayer(
        {
          id: 'route-alt-outline',
          type: 'line',
          source: 'route-alt-source',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#334155', 'line-width': 9, 'line-opacity': 0.9 },
        },
        firstSymbol
      );
      glMap.addLayer(
        {
          id: 'route-alt-fill',
          type: 'line',
          source: 'route-alt-source',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#93c5fd', 'line-width': 5.5, 'line-opacity': 0.95 },
        },
        firstSymbol
      );
    }

    if (!glMap.getSource('route-active-source')) {
      glMap.addSource('route-active-source', { type: 'geojson', data: emptyFc });
      glMap.addLayer(
        {
          id: 'route-active-outline',
          type: 'line',
          source: 'route-active-source',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#1e3a8a', 'line-width': 7.5, 'line-opacity': 0.88 },
        },
        firstSymbol
      );
      glMap.addLayer(
        {
          id: 'route-active-main',
          type: 'line',
          source: 'route-active-source',
          filter: ['!=', ['get', 'travelMode'], 'walking'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#3b82f6', 'line-width': 4.8, 'line-opacity': 0.96 },
        },
        firstSymbol
      );
      glMap.addLayer(
        {
          id: 'route-active-walking',
          type: 'line',
          source: 'route-active-source',
          filter: ['==', ['get', 'travelMode'], 'walking'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#0ea5e9',
            'line-width': 4.8,
            'line-opacity': 0.96,
            'line-dasharray': [1.2, 2],
          },
        },
        firstSymbol
      );
    }

    if (!glMap.getSource('route-traffic-source')) {
      glMap.addSource('route-traffic-source', { type: 'geojson', data: emptyFc });
      glMap.addLayer(
        {
          id: 'route-traffic-lines',
          type: 'line',
          source: 'route-traffic-source',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 5.2,
            'line-opacity': 1,
          },
        },
        firstSymbol
      );
    }
    return true;
  } catch {
    return false;
  }
}

function RadarMarkers({
  map,
  radars,
  repositionMode,
  onMoveRadar,
  onConfirmRadar,
  onUploadRadarPhoto,
  onReportRemovedRadar,
}) {
  const [viewport, setViewport] = useState(() => {
    if (!map) return { bounds: null, zoom: 13 };
    return { bounds: map.getBounds(), zoom: map.getZoom() + 1 };
  });

  useEffect(() => {
    if (!map) return undefined;
    const updateViewport = () => {
      setViewport({ bounds: map.getBounds(), zoom: map.getZoom() + 1 });
    };
    updateViewport();
    map.on('moveend', updateViewport);
    map.on('resize', updateViewport);
    return () => {
      map.off('moveend', updateViewport);
      map.off('resize', updateViewport);
    };
  }, [map]);

  const groups = useMemo(() => {
    if (!map || !viewport.bounds) return [];
    const bounds = viewport.bounds;
    const south = bounds.getSouth();
    const north = bounds.getNorth();
    const west = bounds.getWest();
    const east = bounds.getEast();
    const latPad = (north - south) * 0.15;
    const lngPad = (east - west) * 0.15;
    const minLat = south - latPad;
    const maxLat = north + latPad;
    const minLng = west - lngPad;
    const maxLng = east + lngPad;

    const cells = new Map();
    const shouldGroup = viewport.zoom < 12 && !repositionMode;

    for (const radar of radars) {
      const lat = Number(radar.latitude);
      const lng = Number(radar.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) continue;

      if (!shouldGroup) {
        cells.set(`radar:${radar.id}`, [{ radar, lat, lng }]);
        continue;
      }
      const pt = map.project([lng, lat]);
      const key = `${Math.floor(pt.x / 36)}:${Math.floor(pt.y / 36)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({ radar, lat, lng });
    }

    return Array.from(cells, ([key, markers]) => {
      if (markers.length === 1) return { key, ...markers[0] };
      let sumLat = 0;
      let sumLng = 0;
      for (const m of markers) {
        sumLat += m.lat;
        sumLng += m.lng;
      }
      return {
        key,
        cluster: true,
        count: markers.length,
        lat: sumLat / markers.length,
        lng: sumLng / markers.length,
      };
    });
  }, [map, radars, repositionMode, viewport]);

  const sizeTier = getRadarSizeTier(viewport.zoom);

  return groups.map((item) => {
    if (item.cluster) {
      return (
        <MapLibreMarker
          key={item.key}
          lat={item.lat}
          lng={item.lng}
          className="radar-cluster"
          html={String(item.count)}
          title={`${item.count} puntos. Acercar mapa`}
          zIndex={15}
          onClick={() => {
            map?.easeTo({
              center: [item.lng, item.lat],
              zoom: Math.min(11, map.getZoom() + 2),
              duration: 300,
            });
          }}
        />
      );
    }

    const { radar, lat, lng } = item;
    const meta = RADAR_META[radar.type] || RADAR_META.speed_camera;
    const vMeta = VERIFICATION_META[radar.verification_status] || VERIFICATION_META.pending;

    return (
      <MapLibreMarker
        key={`radar-${radar.id}`}
        lat={lat}
        lng={lng}
        className="custom-radar-icon"
        html={radarPinHtml(meta, repositionMode ? 'lg' : sizeTier, repositionMode)}
        draggable={Boolean(repositionMode)}
        zIndex={repositionMode ? 40 : 20}
        onDragEnd={
          repositionMode
            ? (newLat, newLng) => onMoveRadar?.(radar.id, newLat, newLng)
            : undefined
        }
      >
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
              <img
                src={radar.photo_url}
                alt={radar.title}
                className="popup-photo"
                onError={(e) => {
                  const link = e.currentTarget.closest('.popup-photo-link');
                  if (link) link.style.display = 'none';
                }}
              />
            </a>
          )}

          <div className="popup-actions">
            <button
              type="button"
              className="btn-confirm-popup"
              onClick={() => onConfirmRadar?.(radar.id)}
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
                  if (file) onUploadRadarPhoto?.(radar.id, file);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              className="btn-removed-popup"
              onClick={() => onReportRemovedRadar?.(radar.id)}
            >
              Ya no está
            </button>
          </div>
        </div>
      </MapLibreMarker>
    );
  });
}

function TrafficMarkers({
  map,
  incidents,
  repositionMode = false,
  onMoveTrafficIncident,
  onConfirmTrafficIncident,
  onClearTrafficIncident,
}) {
  const [zoom, setZoom] = useState(() => (map ? map.getZoom() + 1 : 13));

  useEffect(() => {
    if (!map) return undefined;
    const onZoom = () => setZoom(map.getZoom() + 1);
    map.on('zoomend', onZoom);
    return () => map.off('zoomend', onZoom);
  }, [map]);

  const tier = getRadarSizeTier(zoom);

  return incidents.map((inc, idx) => {
    const tMeta = TRAFFIC_META[inc.category] || TRAFFIC_META.congestion;
    const canDrag =
      repositionMode &&
      inc.source !== 'tomtom' &&
      Boolean(inc.id) &&
      Boolean(onMoveTrafficIncident);
    return (
      <MapLibreMarker
        key={`traffic-${inc.id || idx}`}
        lat={Number(inc.latitude)}
        lng={Number(inc.longitude)}
        className="custom-traffic-icon"
        html={trafficPinHtml(inc.category, canDrag ? 'lg' : tier, canDrag)}
        draggable={canDrag}
        zIndex={canDrag ? 42 : 22}
        onDragEnd={
          canDrag
            ? (newLat, newLng) => onMoveTrafficIncident(inc.id, newLat, newLng)
            : undefined
        }
      >
        <div className="radar-popup">
          <span className="popup-tag" style={{ background: tMeta.color }}>
            {tMeta.label} ({inc.source === 'tomtom' ? 'TomTom' : 'Comunidad'})
          </span>
          {inc.road_name && <h4>{inc.road_name}</h4>}
          <p className="popup-desc">{inc.description}</p>
          {inc.source !== 'tomtom' &&
            inc.id &&
            (onConfirmTrafficIncident || onClearTrafficIncident) && (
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
      </MapLibreMarker>
    );
  });
}

const LiveGpsLayer = memo(function LiveGpsLayer({
  map,
  fallbackPosition,
  tripActive,
  routePolyline,
  bearing,
  styleVersion,
  onLiveCameraUpdate,
  onShareCurrentLocation,
}) {
  const livePos = useLiveGpsPosition();
  const pos = livePos || fallbackPosition;

  const gpsDisplay = useMemo(() => {
    if (!pos) return null;
    const snap =
      tripActive && routePolyline?.length >= 2
        ? snapToPolyline(pos, routePolyline, null, false)
        : null;
    const useSnap = snap?.snappedPoint && (snap.snapDistanceMeters ?? Infinity) <= 85;
    const lat = useSnap ? snap.snappedPoint.lat : pos.lat;
    const lng = useSnap ? snap.snappedPoint.lng : pos.lng;
    const rawHeading =
      typeof pos.heading === 'number' && !Number.isNaN(pos.heading) ? pos.heading : null;
    const carHeading =
      rawHeading !== null && (pos.speedKmh ?? 0) >= 8
        ? rawHeading
        : (useSnap ? snap.segmentHeading : null) ?? rawHeading ?? 0;
    return {
      lat,
      lng,
      accuracy: Math.min(pos.accuracy || 35, 120),
      carHeading,
      speedKmh: pos.speedKmh ?? 0,
    };
  }, [pos, tripActive, routePolyline]);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!map || !ensureRouteAndGpsLayers(map)) return;
    const src = map.getSource('gps-accuracy-source');
    if (!src) return;
    if (gpsDisplay) {
      src.setData(createCircleGeoJson(gpsDisplay.lat, gpsDisplay.lng, gpsDisplay.accuracy));
    } else {
      src.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [map, gpsDisplay, styleVersion]);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (pos) {
      onLiveCameraUpdate?.(pos);
    }
  }, [pos, onLiveCameraUpdate]);

  if (!gpsDisplay) return null;

  return (
    <MapLibreMarker
      lat={gpsDisplay.lat}
      lng={gpsDisplay.lng}
      className="custom-gps-icon"
      html={tripActive ? userCarHtml(gpsDisplay.carHeading + (bearing || 0)) : USER_GPS_HTML}
      zIndex={35}
    >
      <div className="radar-popup">
        <strong>Tu ubicación GPS</strong>
        <p className="popup-desc" style={{ margin: '4px 0 8px' }}>
          Velocidad: {gpsDisplay.speedKmh} km/h
        </p>
        {onShareCurrentLocation && (
          <div className="popup-actions">
            <button
              type="button"
              className="btn-confirm-popup"
              onClick={(e) => {
                e.stopPropagation();
                onShareCurrentLocation({
                  lat: gpsDisplay.lat,
                  lng: gpsDisplay.lng,
                  label: 'Mi ubicación actual',
                });
              }}
            >
              📤 Compartir mi ubicación
            </button>
          </div>
        )}
      </div>
    </MapLibreMarker>
  );
});

function RadarMap({
  center,
  previewPlace,
  gpsActive = false,
  userPosition,
  followGps,
  recenterGpsKey = 0,
  drivingView = false,
  tripActive = false,
  radars = [],
  trafficIncidents = [],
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
  repositionMode = false,
  bearing = 0,
  onBearingChange,
  onZoomChange,
  onMapClick,
  showTrafficLayer = true,
  darkMode = false,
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
  onShareCurrentLocation,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [mapInstance, setMapInstance] = useState(null);
  const [styleVersion, setStyleVersion] = useState(0);

  const userPausedUntilRef = useRef(0);
  const recenterTimerRef = useRef(null);
  const isProgrammaticMoveRef = useRef(false);

  const tomtom = getTomTomTrafficConfig();
  const trafficTileUrl =
    tomtom.enabled && tomtom.tileUrl
      ? tomtom.tileUrl
      : `${API_BASE}/traffic/tile/{z}/{x}/{y}.png`;

  const latestRef = useRef({
    gpsActive,
    userPosition,
    followGps,
    drivingView,
    tripActive,
    bearing,
    showTrafficLayer,
    darkMode,
    trafficTileUrl,
    onMapClick,
    onSelectRoute,
    onBearingChange,
    onZoomChange,
  });
  latestRef.current = {
    gpsActive,
    userPosition,
    followGps,
    drivingView,
    tripActive,
    bearing,
    showTrafficLayer,
    darkMode,
    trafficTileUrl,
    onMapClick,
    onSelectRoute,
    onBearingChange,
    onZoomChange,
  };

  const isMobileRef = useRef(
    typeof window !== 'undefined' &&
      (Boolean(window.Capacitor?.isNativePlatform?.()) || window.innerWidth <= 820)
  );

  const moveToGpsPosition = (pos, isDriving, isTrip, bearingOverride = null, animate = false) => {
    const glMap = mapRef.current;
    if (!glMap || !pos) return;
    // Pausa total de cámara GPU si la pantalla está apagada o la app está en segundo plano
    if (typeof document !== 'undefined' && document.hidden) return;
    let targetLat = pos.lat;
    let targetLng = pos.lng;

    // Zoom 17 Leaflet = 16 MapLibre; Zoom 16 Leaflet = 15 MapLibre
    const desiredLeafletZoom = isTrip ? 17 : isDriving ? 17 : 16;
    const desiredGlZoom = desiredLeafletZoom - 1;

    if (isDriving || isTrip) {
      const glBearing =
        typeof bearingOverride === 'number' && !Number.isNaN(bearingOverride)
          ? -bearingOverride
          : glMap.getBearing();
      const screenUpHeading = ((glBearing % 360) + 360) % 360;
      const visibleHeightPx =
        glMap.getContainer()?.parentElement?.clientHeight || window.innerHeight || 700;
      const effectiveLeafletZoom = Math.max(glMap.getZoom() + 1, desiredLeafletZoom);
      const metersPerPx =
        (156543.03392 * Math.cos((pos.lat * Math.PI) / 180)) / 2 ** effectiveLeafletZoom;
      const shiftPx = Math.round(visibleHeightPx * 0.14);
      const offsetMeters = shiftPx * metersPerPx;
      const rad = (screenUpHeading * Math.PI) / 180;
      targetLat += (Math.cos(rad) * offsetMeters) / 111320;
      targetLng +=
        (Math.sin(rad) * offsetMeters) / (111320 * Math.cos((pos.lat * Math.PI) / 180));
    }

    isProgrammaticMoveRef.current = true;
    const nextZoom = Math.max(glMap.getZoom(), desiredGlZoom);
    // FPS dinámicos estilo Google Maps: jumpTo (1 solo cuadro GPU) en seguimiento GPS continuo;
    // easeTo animado solo en acciones puntuales del usuario (botón Centrar GPS).
    if (animate) {
      glMap.easeTo({
        center: [targetLng, targetLat],
        zoom: nextZoom,
        duration: 260,
      });
    } else {
      glMap.jumpTo({
        center: [targetLng, targetLat],
        zoom: nextZoom,
      });
    }
    setTimeout(() => {
      isProgrammaticMoveRef.current = false;
    }, animate ? 320 : 60);
  };

  // Inicializar una sola instancia nativa de MapLibre GL (sin Leaflet encima)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    ensureMapLibreWorkerUrl();
    const isMobile =
      typeof window !== 'undefined' &&
      (window.Capacitor?.isNativePlatform?.() || window.innerWidth <= 820);

    // Abrir directo en la última posición GPS guardada (evita descargar Lima primero y saltar a pantalla vacía)
    const savedGps = readLastGpsCoords();
    const initLat = savedGps ? savedGps.lat : center.lat;
    const initLng = savedGps ? savedGps.lng : center.lng;
    const initZoom = savedGps ? 15 : 12;
    const cachedStyle = getCachedVectorStyle();
    warmVectorStyleCache();

    const glMap = new MapLibreMap({
      container,
      style: cachedStyle || VECTOR_STYLE_URL,
      center: [initLng, initLat],
      zoom: initZoom,
      minZoom: 4,
      maxZoom: 18, // Equivalente a zoom 19 de Leaflet
      bearing: -(bearing || 0),
      pitch: 0,
      maxPitch: 0,
      pitchWithRotate: false,
      dragRotate: true,
      touchZoomRotate: true,
      attributionControl: false,
      fadeDuration: 0,
      preserveDrawingBuffer: false,
      maxTileCacheSize: isMobile ? 90 : 60,
      pixelRatio: isMobile
        ? Math.min(window.devicePixelRatio || 1, 1.15)
        : Math.min(window.devicePixelRatio || 1, 2),
      renderWorldCopies: false,
      crossSourceCollisions: false,
      refreshExpiredTiles: false,
    });
    mapRef.current = glMap;
    setMapInstance(glMap);

    const onStyleLoad = () => {
      tuneMapLibreLabelLayers(glMap, latestRef.current.darkMode);
      ensureMapLibreTrafficLayer(
        glMap,
        latestRef.current.trafficTileUrl,
        latestRef.current.showTrafficLayer,
        isMobile
      );
      ensureRouteAndGpsLayers(glMap);
      setStyleVersion((v) => v + 1);
    };
    glMap.on('style.load', onStyleLoad);
    glMap.on('load', onStyleLoad);

    // Pausa manual de seguimiento GPS al arrastrar/hacer zoom/rotar (10s en viaje, 30s sin viaje)
    const clearRecenterTimer = () => {
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
    };

    const markUserInteraction = () => {
      const s = latestRef.current;
      if (!s.gpsActive || !s.userPosition) return;
      if (!s.followGps && !s.drivingView && !s.tripActive) {
        clearRecenterTimer();
        return;
      }
      const pauseMs = s.tripActive ? USER_PAN_RECENTER_MS : 30000;
      isProgrammaticMoveRef.current = false;
      userPausedUntilRef.current = Date.now() + pauseMs;
      clearRecenterTimer();
      recenterTimerRef.current = setTimeout(() => {
        recenterTimerRef.current = null;
        userPausedUntilRef.current = 0;
        const cur = latestRef.current;
        if (cur.gpsActive && cur.userPosition && (cur.followGps || cur.drivingView || cur.tripActive)) {
          moveToGpsPosition(cur.userPosition, cur.drivingView, cur.tripActive);
        }
      }, pauseMs);
    };

    const onZoomOrRotateStart = (ev) => {
      if (ev?.originalEvent && !isProgrammaticMoveRef.current) {
        markUserInteraction();
      }
    };

    glMap.on('dragstart', markUserInteraction);
    glMap.on('drag', markUserInteraction);
    glMap.on('dragend', markUserInteraction);
    glMap.on('zoomstart', onZoomOrRotateStart);
    glMap.on('rotatestart', onZoomOrRotateStart);
    container.addEventListener('wheel', markUserInteraction, { passive: true });
    container.addEventListener('touchstart', markUserInteraction, { passive: true });
    container.addEventListener('pointerdown', markUserInteraction, { passive: true });

    // Reportar cambios de bearing (throttled 120ms) y zoom (escala Leaflet = glZoom + 1)
    let rotateTimer = null;
    let lastReportedBearing = null;
    const commitBearing = () => {
      rotateTimer = null;
      const next = Math.round(-glMap.getBearing());
      if (next !== lastReportedBearing) {
        lastReportedBearing = next;
        latestRef.current.onBearingChange?.(next);
      }
    };
    const handleRotate = () => {
      if (rotateTimer) return;
      rotateTimer = setTimeout(commitBearing, 120);
    };
    const handleZoomEnd = () => {
      latestRef.current.onZoomChange?.(glMap.getZoom() + 1);
    };
    glMap.on('rotate', handleRotate);
    glMap.on('rotateend', commitBearing);
    glMap.on('zoomend', handleZoomEnd);

    // Clics en el mapa: priorizar tramos con tráfico, rutas alternas y finalmente onMapClick
    const handleMapClick = (e) => {
      const target = e.originalEvent?.target;
      if (target && target.closest?.('.maplibregl-marker, .maplibregl-popup')) {
        return;
      }

      if (glMap.getLayer('route-traffic-lines')) {
        const trafficHits = glMap.queryRenderedFeatures(e.point, {
          layers: ['route-traffic-lines'],
        });
        if (trafficHits.length > 0) {
          const props = trafficHits[0].properties || {};
          const html = `
            <div class="radar-popup">
              <span class="popup-tag" style="background:${props.color || '#f59e0b'}">
                ${props.badge || '🟠 Tráfico moderado'}
              </span>
              <h4>${props.cause || 'Congestión vehicular'}</h4>
              <p class="popup-desc">
                Tramo afectado: <strong>${props.distText || ''}</strong><br/>
                ${props.delayText || ''}
              </p>
            </div>
          `;
          new MapLibrePopup({ offset: 10, maxWidth: '260px' })
            .setLngLat(e.lngLat)
            .setHTML(html)
            .addTo(glMap);
          return;
        }
      }

      if (glMap.getLayer('route-alt-fill') || glMap.getLayer('route-alt-outline')) {
        const altLayers = ['route-alt-fill', 'route-alt-outline'].filter((id) => glMap.getLayer(id));
        const altHits = glMap.queryRenderedFeatures(e.point, { layers: altLayers });
        if (altHits.length > 0) {
          const idx = Number(altHits[0].properties?.routeIdx);
          if (Number.isInteger(idx)) {
            latestRef.current.onSelectRoute?.(idx);
            return;
          }
        }
      }

      latestRef.current.onMapClick?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    };
    glMap.on('click', handleMapClick);

    // ResizeObserver con debounce de 160 ms para evitar tirones al girar pantalla en celular
    let resizeTimer = null;
    let lastSize = { w: 0, h: 0 };
    const handleResize = () => {
      const w = container.clientWidth || 0;
      const h = container.clientHeight || 0;
      if (w === lastSize.w && h === lastSize.h) return;
      lastSize = { w, h };
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        try {
          glMap.resize();
        } catch {
          // Ignorar
        }
      }, 160);
    };
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);

    // Recuperación automática si Android WebView libera el contexto WebGL en segundo plano
    const canvas = glMap.getCanvas();
    const onContextLost = (ev) => {
      ev.preventDefault();
    };
    const onContextRestored = () => {
      try {
        glMap.resize();
        glMap.triggerRepaint();
      } catch {
        // Ignorar
      }
    };
    canvas?.addEventListener('webglcontextlost', onContextLost, false);
    canvas?.addEventListener('webglcontextrestored', onContextRestored, false);

    return () => {
      clearRecenterTimer();
      if (rotateTimer) clearTimeout(rotateTimer);
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      canvas?.removeEventListener('webglcontextlost', onContextLost, false);
      canvas?.removeEventListener('webglcontextrestored', onContextRestored, false);
      container.removeEventListener('wheel', markUserInteraction);
      container.removeEventListener('touchstart', markUserInteraction);
      container.removeEventListener('pointerdown', markUserInteraction);
      glMap.off('style.load', onStyleLoad);
      glMap.off('load', onStyleLoad);
      glMap.off('dragstart', markUserInteraction);
      glMap.off('drag', markUserInteraction);
      glMap.off('dragend', markUserInteraction);
      glMap.off('zoomstart', onZoomOrRotateStart);
      glMap.off('rotatestart', onZoomOrRotateStart);
      glMap.off('rotate', handleRotate);
      glMap.off('rotateend', commitBearing);
      glMap.off('zoomend', handleZoomEnd);
      glMap.off('click', handleMapClick);
      glMap.remove();
      mapRef.current = null;
      setMapInstance(null);
    };
  }, []);

  // Actualizar visibilidad de tráfico TomTom en vivo
  useEffect(() => {
    const glMap = mapRef.current;
    if (!glMap || !glMap.getStyle()?.layers?.length) return;
    ensureMapLibreTrafficLayer(glMap, trafficTileUrl, showTrafficLayer, isMobileRef.current);
  }, [showTrafficLayer, trafficTileUrl, styleVersion]);

  // Cambiar entre Modo Día y Modo Oscuro (AMOLED) instantáneamente sin recargar el mapa
  useEffect(() => {
    const glMap = mapRef.current;
    if (!glMap || !glMap.getStyle()?.layers?.length) return;
    tuneMapLibreLabelLayers(glMap, darkMode);
  }, [darkMode, styleVersion]);

  // Limpiar pausa manual al apagar GPS
  useEffect(() => {
    if (!gpsActive) {
      userPausedUntilRef.current = 0;
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
    }
  }, [gpsActive]);

  // Botón Centrar GPS
  useEffect(() => {
    if (recenterGpsKey > 0 && gpsActive && userPosition) {
      userPausedUntilRef.current = 0;
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
      moveToGpsPosition(userPosition, drivingView, tripActive, null, true);
    }
  }, [recenterGpsKey]);

  // Al cambiar modo conducción / viaje, reajustar tamaño y cámara
  useEffect(() => {
    const glMap = mapRef.current;
    if (!glMap) return undefined;
    const t = setTimeout(() => {
      try {
        glMap.resize();
      } catch {
        // Ignorar
      }
      if (Date.now() < userPausedUntilRef.current) return;
      if (gpsActive && userPosition && (drivingView || tripActive || followGps)) {
        moveToGpsPosition(userPosition, drivingView, tripActive, null, true);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [drivingView, tripActive]);

  // Al iniciar viaje, orientar hacia el primer tramo si no hay rumbo GPS aún
  useEffect(() => {
    if (tripActive && gpsActive && userPosition) {
      userPausedUntilRef.current = 0;
      if (recenterTimerRef.current) {
        clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
      if (
        (typeof userPosition.heading !== 'number' || Number.isNaN(userPosition.heading)) &&
        Array.isArray(route?.polyline) &&
        route.polyline.length >= 2 &&
        typeof onBearingChange === 'function'
      ) {
        const [aLat, aLng] = route.polyline[0];
        const [bLat, bLng] = route.polyline[1];
        const initHeading = bearingDegrees(aLat, aLng, bLat, bLng);
        onBearingChange((360 - initHeading) % 360);
      }
      moveToGpsPosition(userPosition, drivingView, true);
    }
  }, [tripActive]);

  // Dirección / calle buscada
  useEffect(() => {
    const glMap = mapRef.current;
    if (!glMap || !previewPlace) return;
    if (recenterTimerRef.current) {
      clearTimeout(recenterTimerRef.current);
      recenterTimerRef.current = null;
    }
    userPausedUntilRef.current = 0;
    isProgrammaticMoveRef.current = true;
    glMap.easeTo({
      center: [previewPlace.lng, previewPlace.lat],
      zoom: Math.max(glMap.getZoom(), 15), // Zoom 16 Leaflet
      duration: 350,
    });
    setTimeout(() => {
      isProgrammaticMoveRef.current = false;
    }, 420);
  }, [previewPlace]);

  // Seguimiento GPS continuo
  const activeCenter = userPosition || origin || center;
  useEffect(() => {
    if (followGps && activeCenter) {
      if (Date.now() < userPausedUntilRef.current) return;
      moveToGpsPosition(activeCenter, drivingView, tripActive);
    }
  }, [activeCenter, followGps, drivingView, tripActive]);

  // Encuadrar ruta planificada (cuando no está en viaje)
  useEffect(() => {
    const glMap = mapRef.current;
    if (!glMap || !route?.polyline || route.polyline.length <= 1 || followGps || tripActive) return;
    const coords = toLngLatCoords(route.polyline);
    if (coords.length < 2) return;
    const bounds = new LngLatBounds(coords[0], coords[0]);
    for (let i = 1; i < coords.length; i++) {
      bounds.extend(coords[i]);
    }
    isProgrammaticMoveRef.current = true;
    glMap.fitBounds(bounds, {
      padding: { top: 74, bottom: 132, left: 22, right: 22 },
      maxZoom: 16,
      duration: 350,
    });
    setTimeout(() => {
      isProgrammaticMoveRef.current = false;
    }, 420);
  }, [route?.polyline, followGps, tripActive]);

  // Sincronizar prop bearing (convención Leaflet CCW -> MapLibre CW = -bearing)
  useEffect(() => {
    const glMap = mapRef.current;
    if (!glMap || typeof bearing !== 'number') return;
    const targetGlBearing = -bearing;
    const current = glMap.getBearing();
    const diff = Math.abs((((current - targetGlBearing) % 360) + 540) % 360 - 180);
    if (diff > 0.5 || (bearing === 0 && Math.abs(current) > 0.5)) {
      glMap.setBearing(targetGlBearing);
      const s = latestRef.current;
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
  }, [bearing]);

  // Actualizar rutas (alternas, activa y tramos con tráfico) directamente en GPU (GeoJSON)
  useEffect(() => {
    const glMap = mapRef.current;
    if (!glMap || !ensureRouteAndGpsLayers(glMap)) return;

    const altFeatures = [];
    if (!tripActive && Array.isArray(routeAlternatives)) {
      routeAlternatives.forEach((alt, idx) => {
        if (idx === selectedRouteIdx || !alt?.polyline?.length) return;
        const coords = toLngLatCoords(alt.polyline);
        if (coords.length >= 2) {
          altFeatures.push({
            type: 'Feature',
            properties: { routeIdx: idx },
            geometry: { type: 'LineString', coordinates: coords },
          });
        }
      });
    }
    glMap.getSource('route-alt-source')?.setData({
      type: 'FeatureCollection',
      features: altFeatures,
    });

    const activeFeatures = [];
    if (route?.polyline?.length >= 2) {
      const coords = toLngLatCoords(route.polyline);
      if (coords.length >= 2) {
        activeFeatures.push({
          type: 'Feature',
          properties: { travelMode: route.travelMode || 'driving' },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
    }
    glMap.getSource('route-active-source')?.setData({
      type: 'FeatureCollection',
      features: activeFeatures,
    });

    const trafficFeatures = [];
    if (route?.polyline?.length >= 2 && Array.isArray(route.trafficSections)) {
      const catLabels = {
        JAM: 'Congestión vehicular',
        ROAD_WORK: 'Obras en la vía',
        ROAD_CLOSURE: 'Cierre de vía',
        ACCIDENT: 'Accidente reportado',
        LANE_CLOSURE: 'Carril cerrado',
        DANGEROUS_CONDITIONS: 'Condiciones peligrosas',
        WEATHER: 'Clima adverso',
      };
      for (const sec of route.trafficSections) {
        if (sec.level === 'light') continue;
        const segPoints = route.polyline.slice(sec.start, sec.end + 1);
        const coords = toLngLatCoords(segPoints);
        if (coords.length < 2) continue;
        const isHeavy = sec.level === 'heavy';
        const delaySec = Number(sec.delaySeconds || 0);
        const delayText =
          delaySec >= 60
            ? `+${Math.round(delaySec / 60)} min de retraso aprox.`
            : delaySec > 0
              ? `+${delaySec} s de retraso aprox.`
              : isHeavy
                ? 'Velocidad muy reducida en este tramo'
                : 'Tránsito lento en este tramo';
        trafficFeatures.push({
          type: 'Feature',
          properties: {
            color: isHeavy ? '#ef4444' : '#f59e0b',
            badge: isHeavy ? '🔴 Tráfico intenso' : '🟠 Tráfico moderado',
            cause: catLabels[sec.category] || 'Congestión vehicular',
            distText: formatDistance(computePolylineLengthMeters(segPoints)),
            delayText,
          },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
    }
    glMap.getSource('route-traffic-source')?.setData({
      type: 'FeatureCollection',
      features: trafficFeatures,
    });
  }, [route, routeAlternatives, selectedRouteIdx, tripActive, styleVersion]);

  // Seguimiento GPS en vivo directo desde LiveGpsLayer (sin re-renderizar RadarMap ni App)
  const handleLiveCameraUpdate = useRef(null);
  handleLiveCameraUpdate.current = (pos) => {
    const s = latestRef.current;
    if (!pos || !s.followGps) return;
    if (Date.now() < userPausedUntilRef.current) return;
    moveToGpsPosition(pos, s.drivingView, s.tripActive);
  };
  const stableLiveCameraCallback = useMemo(
    () => (pos) => handleLiveCameraUpdate.current?.(pos),
    []
  );

  // Posiciones de etiquetas flotantes de rutas alternas
  const routeBadges = useMemo(() => {
    if (tripActive || !routeAlternatives?.length) return [];
    const placedPositions = [];
    const candidateRatios = [0.5, 0.32, 0.68, 0.22, 0.78, 0.42, 0.58];
    const items = [];

    routeAlternatives.forEach((alt, idx) => {
      const pts = alt?.polyline;
      if (!pts || pts.length < 2) return;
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
      items.push({
        idx,
        lat: bestPos[0],
        lng: bestPos[1],
        isSelected: idx === selectedRouteIdx,
        durationMin: alt.durationMin,
        distanceKm: alt.distanceKm,
        travelMode: alt.travelMode,
      });
    });
    return items;
  }, [tripActive, routeAlternatives, selectedRouteIdx]);

  return (
    <div ref={containerRef} className={`radar-map vector-active ${darkMode ? 'map-amoled-dark' : ''}`}>
      <MapLibreContext.Provider value={mapInstance}>
        {mapInstance && (
          <>
            {/* Posición GPS del conductor (suscrita directo al store en vivo sin re-renderizar el mapa) */}
            <LiveGpsLayer
              map={mapInstance}
              fallbackPosition={userPosition}
              tripActive={tripActive}
              routePolyline={route?.polyline}
              bearing={bearing}
              styleVersion={styleVersion}
              onLiveCameraUpdate={stableLiveCameraCallback}
              onShareCurrentLocation={onShareCurrentLocation}
            />

            {/* Origen arrastrable */}
            {origin && (
              <MapLibreMarker
                lat={origin.lat}
                lng={origin.lng}
                className="custom-origin-icon"
                html={ORIGIN_HTML}
                draggable={Boolean(onMoveOrigin)}
                zIndex={32}
                onDragEnd={onMoveOrigin}
              >
                <div className="radar-popup">
                  <strong>Punto de salida</strong>
                  <p className="popup-desc" style={{ margin: '4px 0' }}>{origin.label}</p>
                  <small>Puedes arrastrar este punto para ajustarlo</small>
                </div>
              </MapLibreMarker>
            )}

            {/* Destino arrastrable (pin rojo de alta visibilidad apuntando al punto exacto) */}
            {destination && (
              <MapLibreMarker
                lat={destination.lat}
                lng={destination.lng}
                className="custom-dest-icon"
                html={DEST_HTML}
                anchor="bottom"
                draggable={Boolean(onMoveDestination)}
                zIndex={36}
                onDragEnd={onMoveDestination}
              >
                <div className="radar-popup">
                  <strong>Punto de llegada</strong>
                  <p className="popup-desc" style={{ margin: '4px 0' }}>{destination.label}</p>
                  <small style={{ display: 'block', marginBottom: '8px' }}>
                    Arrastra el pin rojo para ubicar el punto exacto
                  </small>
                  {onShareCurrentLocation && (
                    <div className="popup-actions">
                      <button
                        type="button"
                        className="btn-confirm-popup"
                        onClick={(e) => {
                          e.stopPropagation();
                          onShareCurrentLocation({
                            lat: Number(destination.lat),
                            lng: Number(destination.lng),
                            label: destination.label || 'Ubicación',
                          });
                        }}
                      >
                        📤 Compartir esta ubicación
                      </button>
                    </div>
                  )}
                </div>
              </MapLibreMarker>
            )}

            {/* Etiquetas flotantes clicables con tiempo y km de cada ruta */}
            {routeBadges.map((b) => {
              const modeEmoji =
                b.travelMode === 'bus' ? '🚌' : b.travelMode === 'walking' ? '🚶' : '🚗';
              const placeLeft = b.idx % 2 === 1;
              return (
                <MapLibreMarker
                  key={`route-badge-${b.idx}`}
                  lat={b.lat}
                  lng={b.lng}
                  className="custom-route-badge"
                  offset={placeLeft ? [-46, 0] : [46, 0]}
                  zIndex={b.isSelected ? 45 : 38}
                  html={`<button type="button" class="route-time-pill ${b.isSelected ? 'selected' : ''}"><strong>${modeEmoji} ${formatDuration(b.durationMin)}</strong><span>${b.distanceKm} km</span></button>`}
                  onClick={() => onSelectRoute?.(b.idx)}
                />
              );
            })}

            {/* Radares, peajes, semáforos y rompemuelles */}
            <RadarMarkers
              map={mapInstance}
              radars={radars}
              repositionMode={repositionMode}
              onMoveRadar={onMoveRadar}
              onConfirmRadar={onConfirmRadar}
              onUploadRadarPhoto={onUploadRadarPhoto}
              onReportRemovedRadar={onReportRemovedRadar}
            />

            {/* Incidentes de tráfico comunitario y TomTom */}
            {showTrafficLayer && (
              <TrafficMarkers
                map={mapInstance}
                incidents={trafficIncidents}
                repositionMode={repositionMode}
                onMoveTrafficIncident={onMoveTrafficIncident}
                onConfirmTrafficIncident={onConfirmTrafficIncident}
                onClearTrafficIncident={onClearTrafficIncident}
              />
            )}

            {/* Grifos, estacionamientos y auxilio vial */}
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
          </>
        )}
      </MapLibreContext.Provider>
    </div>
  );
}

export default memo(RadarMap);
