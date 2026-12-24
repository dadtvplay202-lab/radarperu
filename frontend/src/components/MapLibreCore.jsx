import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Marker as MapLibreNativeMarker,
  Popup as MapLibrePopup,
  setWorkerUrl,
} from 'maplibre-gl';

export const VECTOR_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const STYLE_CACHE_KEY = 'radarperu_vector_style_v1';
const STYLE_CACHE_TS_KEY = 'radarperu_vector_style_ts_v1';
const LAST_GPS_KEY = 'radarperu_last_gps_v1';

export function getCachedVectorStyle() {
  try {
    const raw = localStorage.getItem(STYLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.layers) && parsed.sources) {
      return parsed;
    }
  } catch {
    // Ignorar caché dañada
  }
  return null;
}

export function warmVectorStyleCache() {
  try {
    const lastTs = Number(localStorage.getItem(STYLE_CACHE_TS_KEY) || 0);
    if (lastTs > 0 && Date.now() - lastTs < 24 * 60 * 60 * 1000 && localStorage.getItem(STYLE_CACHE_KEY)) {
      return;
    }
    fetch(VECTOR_STYLE_URL)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json && Array.isArray(json.layers) && json.sources) {
          localStorage.setItem(STYLE_CACHE_KEY, JSON.stringify(json));
          localStorage.setItem(STYLE_CACHE_TS_KEY, String(Date.now()));
        }
      })
      .catch(() => {});
  } catch {
    // Ignorar errores de almacenamiento
  }
}

export function readLastGpsCoords() {
  try {
    const raw = localStorage.getItem(LAST_GPS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Number.isFinite(parsed?.lat) && Number.isFinite(parsed?.lng)) {
      return { lat: parsed.lat, lng: parsed.lng };
    }
  } catch {
    // Ignorar
  }
  return null;
}

let lastGpsSavedAt = 0;
export function saveLastGpsCoords(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const now = Date.now();
  if (now - lastGpsSavedAt < 15000) return;
  lastGpsSavedAt = now;
  try {
    localStorage.setItem(LAST_GPS_KEY, JSON.stringify({ lat, lng }));
  } catch {
    // Ignorar
  }
}

let workerConfigured = false;
export function ensureMapLibreWorkerUrl() {
  if (workerConfigured) return;
  try {
    const base =
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    if (base) {
      setWorkerUrl(new URL('/maplibre-gl-worker.mjs', base).href);
      workerConfigured = true;
    }
  } catch {
    // Usar ruta por defecto si falla
  }
}

export const MapLibreContext = createContext(null);

export function useMapLibre() {
  return useContext(MapLibreContext);
}

// Capas de etiquetas progresivas: de lejos solo autopistas, avenidas principales y distritos;
// al hacer zoom aparecen progresivamente jirones, calles y comercios.
const LABEL_MINZOOM = {
  poi_r20: 15.6,
  poi_r7: 14.8,
  poi_r1: 14.2,
  poi_transit: 13.8,
  'highway-name-path': 15.8,
  'highway-name-minor': 14.2,
  'highway-name-major': 11.2,
  waterway_line_label: 10.5,
};

export function tuneMapLibreLabelLayers(glMap, darkMode = false) {
  const layers = glMap.getStyle()?.layers || [];
  for (const layer of layers) {
    if (layer.id === 'building-3d') {
      try {
        glMap.setLayoutProperty(layer.id, 'visibility', 'none');
      } catch {
        // Ignorar
      }
      continue;
    }
    if (layer.type === 'background') {
      try {
        glMap.setPaintProperty(layer.id, 'background-color', darkMode ? '#1e2d3f' : '#f2efe9');
      } catch {
        // Ignorar
      }
      continue;
    }
    if (layer.type === 'fill') {
      const id = layer.id;
      try {
        if (id === 'building') {
          glMap.setPaintProperty(id, 'fill-color', darkMode ? '#2b3e54' : '#eeede8');
          glMap.setPaintProperty(id, 'fill-outline-color', darkMode ? '#384f69' : '#e4e2da');
          glMap.setPaintProperty(id, 'fill-opacity', darkMode ? 0.65 : 0.5);
        } else if (id.includes('water')) {
          glMap.setPaintProperty(id, 'fill-color', darkMode ? '#0e2c4f' : '#aad3df');
        } else if (id.includes('park') || id.includes('grass') || id.includes('wood') || id.includes('landcover')) {
          glMap.setPaintProperty(id, 'fill-color', darkMode ? '#154c52' : '#d8ead2');
        } else if (id.includes('landuse') || id.includes('residential') || id.includes('industrial') || id.includes('commercial')) {
          glMap.setPaintProperty(id, 'fill-color', darkMode ? '#243548' : '#eae6de');
        }
      } catch {
        // Ignorar
      }
      continue;
    }
    // Cambiar pistas amarillas/naranjas del mapa base a gris/azul neutro (Día) o azul nocturno nítido estilo Google Maps (Noche)
    // para que jamás se confundan con el color ámbar/rojo del tráfico en vivo.
    if (layer.type === 'line') {
      const id = layer.id;
      try {
        if (id.includes('waterway')) {
          glMap.setPaintProperty(id, 'line-color', darkMode ? '#153f6e' : '#8ec5e8');
        } else if (id.includes('motorway_casing') || id.includes('motorway_link_casing')) {
          glMap.setPaintProperty(id, 'line-color', darkMode ? '#39506b' : '#7890ad');
        } else if (
          id.includes('trunk_primary_casing') ||
          id.includes('secondary_tertiary_casing') ||
          id.includes('_link_casing')
        ) {
          glMap.setPaintProperty(id, 'line-color', darkMode ? '#2d4157' : '#b8c4d2');
        } else if (id.endsWith('_motorway') || id.endsWith('_motorway_link')) {
          glMap.setPaintProperty(
            id,
            'line-color',
            darkMode ? '#6b88a8' : id.startsWith('tunnel_') ? '#b4c5d8' : '#96aec9'
          );
        } else if (id.endsWith('_trunk_primary')) {
          glMap.setPaintProperty(id, 'line-color', darkMode ? '#5e7896' : '#dce4ee');
        } else if (id.endsWith('_secondary_tertiary') || id.endsWith('_link')) {
          glMap.setPaintProperty(id, 'line-color', darkMode ? '#4f6885' : '#edf1f6');
        } else if (id.includes('road') || id.includes('minor') || id.includes('service')) {
          if (darkMode) {
            glMap.setPaintProperty(id, 'line-color', id.includes('casing') ? '#26384c' : '#455c75');
          } else {
            glMap.setPaintProperty(id, 'line-color', id.includes('casing') ? '#d5dde6' : '#ffffff');
          }
        }
      } catch {
        // Ignorar
      }
      continue;
    }
    if (layer.type !== 'symbol') continue;
    try {
      const placement = glMap.getLayoutProperty(layer.id, 'symbol-placement');
      glMap.setLayoutProperty(layer.id, 'text-keep-upright', true);
      if (placement !== 'line' && placement !== 'line-center') {
        glMap.setLayoutProperty(layer.id, 'text-rotation-alignment', 'viewport');
        glMap.setLayoutProperty(layer.id, 'text-pitch-alignment', 'viewport');
      }
      if (LABEL_MINZOOM[layer.id] !== undefined) {
        glMap.setLayerZoomRange(layer.id, LABEL_MINZOOM[layer.id], 24);
      }
      if (layer.id.startsWith('poi_')) {
        glMap.setLayoutProperty(layer.id, 'text-optional', true);
        glMap.setLayoutProperty(layer.id, 'text-padding', 2);
        if (layer.id !== 'poi_transit') {
          const existingFilter = glMap.getFilter(layer.id);
          const noParking = [
            'all',
            ['!=', ['get', 'class'], 'parking'],
            ['!=', ['get', 'subclass'], 'parking'],
          ];
          glMap.setFilter(layer.id, existingFilter ? ['all', existingFilter, noParking] : noParking);
        }
      }
      if (layer.id.startsWith('highway-name')) {
        glMap.setLayoutProperty(layer.id, 'text-field', [
          'coalesce',
          ['get', 'name:es'],
          ['get', 'name:latin'],
          ['get', 'name'],
        ]);
        if (layer.id === 'highway-name-major') {
          glMap.setFilter(layer.id, [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk', 'primary'],
            true,
            false,
          ]);
          glMap.setLayoutProperty(layer.id, 'symbol-spacing', 240);
          glMap.setLayoutProperty(layer.id, 'text-padding', 3);
          glMap.setLayoutProperty(layer.id, 'text-size', [
            'interpolate',
            ['linear'],
            ['zoom'],
            11,
            11,
            13,
            12.5,
            15,
            13.5,
          ]);
        } else if (layer.id === 'highway-name-minor') {
          glMap.setFilter(layer.id, [
            'match',
            ['get', 'class'],
            ['secondary', 'tertiary', 'minor', 'service', 'track'],
            true,
            false,
          ]);
          glMap.setLayoutProperty(layer.id, 'symbol-spacing', 240);
          glMap.setLayoutProperty(layer.id, 'text-padding', 2);
        } else {
          glMap.setLayoutProperty(layer.id, 'symbol-spacing', 240);
          glMap.setLayoutProperty(layer.id, 'text-padding', 2);
        }
        glMap.setPaintProperty(layer.id, 'text-color', darkMode ? '#f1f5f9' : '#0f172a');
        glMap.setPaintProperty(layer.id, 'text-halo-color', darkMode ? '#132030' : '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 2);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id === 'highway-shield-non-us') {
        glMap.setLayoutProperty(layer.id, 'symbol-spacing', 380);
      } else if (layer.id === 'poi_transit') {
        glMap.setPaintProperty(layer.id, 'text-color', darkMode ? '#7dd3fc' : '#1d4ed8');
        glMap.setPaintProperty(layer.id, 'text-halo-color', darkMode ? '#132030' : '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 1.8);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id.startsWith('poi_')) {
        glMap.setPaintProperty(layer.id, 'text-color', [
          'match',
          ['get', 'class'],
          ['hospital', 'clinic', 'doctors', 'pharmacy', 'dentist', 'veterinary'],
          darkMode ? '#f87171' : '#dc2626',
          ['restaurant', 'fast_food', 'cafe', 'bar', 'bakery', 'ice_cream', 'pub', 'biergarten'],
          darkMode ? '#fbbf24' : '#d97706',
          ['park', 'garden', 'pitch', 'stadium', 'playground', 'cemetery', 'zoo', 'camp_site', 'golf_course', 'swimming_pool', 'leisure', 'theme_park'],
          darkMode ? '#4ade80' : '#15803d',
          ['shop', 'grocery', 'supermarket', 'mall', 'marketplace', 'department_store', 'clothing_store', 'bank', 'atm', 'fuel', 'convenience', 'hardware', 'car'],
          darkMode ? '#60a5fa' : '#1d4ed8',
          ['museum', 'monument', 'castle', 'theatre', 'cinema', 'art_gallery', 'library', 'place_of_worship', 'attraction', 'historic', 'tourism', 'gallery'],
          darkMode ? '#c084fc' : '#7e22ce',
          ['school', 'college', 'university', 'kindergarten'],
          darkMode ? '#94a3b8' : '#475569',
          darkMode ? '#cbd5e1' : '#334155',
        ]);
        glMap.setPaintProperty(layer.id, 'text-halo-color', darkMode ? '#132030' : '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 1.8);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id.startsWith('waterway') || layer.id.startsWith('water_name')) {
        glMap.setPaintProperty(layer.id, 'text-color', darkMode ? '#38bdf8' : '#0369a1');
        glMap.setPaintProperty(layer.id, 'text-halo-color', darkMode ? '#061529' : '#e0f2fe');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 1.5);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id.startsWith('label_')) {
        glMap.setLayoutProperty(layer.id, 'text-font', ['Noto Sans Bold']);
        if (layer.id === 'label_other') {
          glMap.setLayoutProperty(layer.id, 'text-size', [
            'interpolate',
            ['linear'],
            ['zoom'],
            10,
            11.5,
            12,
            13,
            15,
            14,
          ]);
        }
        glMap.setPaintProperty(layer.id, 'text-color', darkMode ? '#ffffff' : '#0f172a');
        glMap.setPaintProperty(layer.id, 'text-halo-color', darkMode ? '#132030' : '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 2.3);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else {
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      }
    } catch {
      // Ignorar capas que no soporten alguna propiedad
    }
  }
}

export function ensureMapLibreTrafficLayer(glMap, trafficTileUrl, visible, isMobile = false) {
  if (!glMap || !trafficTileUrl) return;
  try {
    const layers = glMap.getStyle()?.layers || [];
    const firstSymbol = layers.find((l) => l.type === 'symbol');
    if (!glMap.getSource('tomtom-traffic')) {
      glMap.addSource('tomtom-traffic', {
        type: 'raster',
        tiles: [trafficTileUrl],
        tileSize: 512,
        minzoom: 6,
        // En móvil limitar a maxzoom 15 (overzoom 512px) para reducir 4x-16x descargas 4G y calor GPU; en PC 17
        maxzoom: isMobile ? 15 : 17,
      });
    }
    if (!glMap.getLayer('tomtom-traffic-flow')) {
      glMap.addLayer(
        {
          id: 'tomtom-traffic-flow',
          type: 'raster',
          source: 'tomtom-traffic',
          layout: {
            visibility: visible ? 'visible' : 'none',
          },
          paint: {
            'raster-opacity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              9,
              0.55,
              12,
              0.65,
              14,
              0.76,
              16,
              0.8,
            ],
            'raster-saturation': -0.1,
            'raster-brightness-min': 0.04,
          },
        },
        firstSymbol?.id
      );
    } else {
      glMap.setLayoutProperty('tomtom-traffic-flow', 'visibility', visible ? 'visible' : 'none');
    }
  } catch {
    // El estilo aún está cargando
  }
}

export function createCircleGeoJson(lat, lng, radiusMeters, steps = 32) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    return { type: 'FeatureCollection', features: [] };
  }
  const coords = [];
  const latRad = (lat * Math.PI) / 180;
  const dLat = radiusMeters / 111320;
  const dLng = radiusMeters / (111320 * Math.max(0.1, Math.cos(latRad)));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    coords.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [coords] },
      },
    ],
  };
}

/**
 * Marcador ligero nativo de MapLibre GL con soporte de arrastre y Popup React perezoso
 * (el contenido React del popup solo se monta cuando el usuario lo abre).
 */
export function MapLibreMarker({
  lat,
  lng,
  html,
  className = '',
  anchor = 'center',
  offset = null,
  draggable = false,
  zIndex = null,
  title = '',
  onClick,
  onDragEnd,
  popupMaxWidth = '230px',
  children,
}) {
  const map = useMapLibre();
  const markerRef = useRef(null);
  const elRef = useRef(null);
  const innerRef = useRef(null);
  const popupRef = useRef(null);
  const popupContainerRef = useRef(null);
  const onClickRef = useRef(onClick);
  const onDragEndRef = useRef(onDragEnd);
  onClickRef.current = onClick;
  onDragEndRef.current = onDragEnd;

  const [popupOpen, setPopupOpen] = useState(false);
  const hasChildren = Boolean(children);

  // Crear elemento DOM del marcador una sola vez (MapLibre controla el wrapper `el`,
  // nosotros solo tocamos `inner` para nunca borrar la clase `maplibregl-marker`)
  useEffect(() => {
    if (!map) return undefined;
    const el = document.createElement('div');
    const inner = document.createElement('div');
    inner.className = `rp-ml-marker ${className}`.trim();
    inner.innerHTML = html || '';
    if (title) inner.title = title;
    el.appendChild(inner);
    if (zIndex !== null && zIndex !== undefined) {
      el.style.zIndex = String(zIndex);
    }

    const handleDomClick = (ev) => {
      if (onClickRef.current) {
        ev.stopPropagation();
        onClickRef.current(ev);
      }
    };
    el.addEventListener('click', handleDomClick);
    elRef.current = el;
    innerRef.current = inner;

    const markerOpts = {
      element: el,
      anchor,
      draggable: Boolean(draggable),
    };
    if (offset) markerOpts.offset = offset;

    const marker = new MapLibreNativeMarker(markerOpts)
      .setLngLat([Number(lng), Number(lat)])
      .addTo(map);

    const handleDragEnd = () => {
      const pos = marker.getLngLat();
      onDragEndRef.current?.(pos.lat, pos.lng);
    };
    marker.on('dragend', handleDragEnd);
    markerRef.current = marker;

    return () => {
      el.removeEventListener('click', handleDomClick);
      marker.off('dragend', handleDragEnd);
      if (popupRef.current) {
        popupRef.current.remove();
        popupRef.current = null;
      }
      marker.remove();
      markerRef.current = null;
      elRef.current = null;
      innerRef.current = null;
    };
  }, [map]);

  // Actualizar posición sin recrear el marcador
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      marker.setLngLat([Number(lng), Number(lat)]);
    }
  }, [lat, lng]);

  // Actualizar HTML / clase / zIndex / draggable sin tocar las clases de MapLibre en `el`
  useEffect(() => {
    const el = elRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;
    const nextClass = `rp-ml-marker ${className}`.trim();
    if (inner.className !== nextClass) inner.className = nextClass;
    if (inner.innerHTML !== (html || '')) inner.innerHTML = html || '';
    if (title && inner.title !== title) inner.title = title;
    if (zIndex !== null && zIndex !== undefined) {
      el.style.zIndex = String(zIndex);
    }
  }, [html, className, title, zIndex]);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    marker.setDraggable(Boolean(draggable));
  }, [draggable]);

  // Gestionar Popup perezoso (solo monta React Portal cuando se abre)
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return undefined;
    if (!hasChildren) {
      if (popupRef.current) {
        marker.setPopup(null);
        popupRef.current.remove();
        popupRef.current = null;
      }
      setPopupOpen(false);
      return undefined;
    }

    const container = document.createElement('div');
    container.className = 'rp-ml-popup-root';
    popupContainerRef.current = container;

    const popup = new MapLibrePopup({
      offset: 16,
      closeButton: true,
      closeOnClick: true,
      maxWidth: popupMaxWidth,
    }).setDOMContent(container);

    const onOpen = () => setPopupOpen(true);
    const onClose = () => setPopupOpen(false);
    popup.on('open', onOpen);
    popup.on('close', onClose);
    popupRef.current = popup;
    marker.setPopup(popup);

    return () => {
      popup.off('open', onOpen);
      popup.off('close', onClose);
      marker.setPopup(null);
      popup.remove();
      popupRef.current = null;
      popupContainerRef.current = null;
      setPopupOpen(false);
    };
  }, [hasChildren, popupMaxWidth, map]);

  return useMemo(() => {
    if (!popupOpen || !popupContainerRef.current || !children) return null;
    return createPortal(children, popupContainerRef.current);
  }, [popupOpen, children]);
}
