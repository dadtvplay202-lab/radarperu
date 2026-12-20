import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

const VECTOR_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
let workerConfigured = false;

function ensureWorkerUrl() {
  if (workerConfigured) return;
  try {
    const base = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    if (base) {
      setWorkerUrl(new URL('/maplibre-gl-worker.mjs', base).href);
      workerConfigured = true;
    }
  } catch {
    // Usar ruta por defecto si falla
  }
}

function canUseWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
    );
  } catch {
    return false;
  }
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

function tuneLabelLayers(glMap) {
  const layers = glMap.getStyle()?.layers || [];
  for (const layer of layers) {
    // Quitar el relieve oscuro 3D de edificios y suavizar las casas para un mapa más limpio
    if (layer.id === 'building-3d') {
      try {
        glMap.setLayoutProperty(layer.id, 'visibility', 'none');
      } catch {
        // Ignorar
      }
      continue;
    }
    if (layer.id === 'building') {
      try {
        glMap.setPaintProperty(layer.id, 'fill-color', '#eeede8');
        glMap.setPaintProperty(layer.id, 'fill-outline-color', '#e4e2da');
        glMap.setPaintProperty(layer.id, 'fill-opacity', 0.5);
      } catch {
        // Ignorar
      }
      continue;
    }
    // Cambiar pistas amarillas/naranjas del mapa base a gris/azul neutro (estilo Google Maps)
    // para que jamás se confundan con el color ámbar/rojo del tráfico en vivo.
    if (layer.type === 'line') {
      const id = layer.id;
      try {
        if (
          id.includes('motorway_casing') ||
          id.includes('motorway_link_casing')
        ) {
          glMap.setPaintProperty(id, 'line-color', '#7890ad');
        } else if (
          id.includes('trunk_primary_casing') ||
          id.includes('secondary_tertiary_casing') ||
          id.includes('_link_casing')
        ) {
          glMap.setPaintProperty(id, 'line-color', '#b8c4d2');
        } else if (id.endsWith('_motorway') || id.endsWith('_motorway_link')) {
          glMap.setPaintProperty(id, 'line-color', id.startsWith('tunnel_') ? '#b4c5d8' : '#96aec9');
        } else if (id.endsWith('_trunk_primary')) {
          glMap.setPaintProperty(id, 'line-color', '#dce4ee');
        } else if (id.endsWith('_secondary_tertiary') || id.endsWith('_link')) {
          glMap.setPaintProperty(id, 'line-color', '#edf1f6');
        }
      } catch {
        // Ignorar
      }
      continue;
    }
    if (layer.type !== 'symbol') continue;
    try {
      const placement = glMap.getLayoutProperty(layer.id, 'symbol-placement');
      // Letras siempre derechas, nunca de cabeza al girar el mapa
      glMap.setLayoutProperty(layer.id, 'text-keep-upright', true);
      if (placement !== 'line' && placement !== 'line-center') {
        glMap.setLayoutProperty(layer.id, 'text-rotation-alignment', 'viewport');
        glMap.setLayoutProperty(layer.id, 'text-pitch-alignment', 'viewport');
      }
      if (LABEL_MINZOOM[layer.id] !== undefined) {
        glMap.setLayerZoomRange(layer.id, LABEL_MINZOOM[layer.id], 24);
      }
      if (layer.id.startsWith('poi_')) {
        // Mostrar nombres de comercios/empresas (ej. Agromar) sin ocultarlos por colisiones leves
        glMap.setLayoutProperty(layer.id, 'text-optional', true);
        glMap.setLayoutProperty(layer.id, 'text-padding', 2);
        // Ocultar los iconos azules fijos de estacionamiento ("P") del mapa base para no duplicar con nuestra capa Parqueos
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
        // Priorizar siempre el nombre en español (evita "Miguel Grau Avenue" en inglés)
        glMap.setLayoutProperty(layer.id, 'text-field', [
          'coalesce',
          ['get', 'name:es'],
          ['get', 'name:latin'],
          ['get', 'name'],
        ]);
        if (layer.id === 'highway-name-major') {
          // De lejos solo autopistas y avenidas principales (Panamericana, Vía Expresa, Evitamiento, Brasil, Javier Prado, etc.)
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
          // Avenidas secundarias, jirones y calles locales solo aparecen al acercar el zoom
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
        glMap.setPaintProperty(layer.id, 'text-color', '#0f172a');
        glMap.setPaintProperty(layer.id, 'text-halo-color', '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 2);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id === 'highway-shield-non-us') {
        // Espaciar los escudos cortos (PE-1N, LA) para que no tapen el nombre completo de la autopista/avenida
        glMap.setLayoutProperty(layer.id, 'symbol-spacing', 380);
      } else if (layer.id === 'poi_transit') {
        glMap.setPaintProperty(layer.id, 'text-color', '#1d4ed8');
        glMap.setPaintProperty(layer.id, 'text-halo-color', '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 1.8);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id.startsWith('poi_')) {
        // Colores por categoría estilo Google Maps (parques verde, salud rojo, comida naranja, comercios azul, cultura morado)
        glMap.setPaintProperty(layer.id, 'text-color', [
          'match',
          ['get', 'class'],
          ['hospital', 'clinic', 'doctors', 'pharmacy', 'dentist', 'veterinary'],
          '#dc2626',
          ['restaurant', 'fast_food', 'cafe', 'bar', 'bakery', 'ice_cream', 'pub', 'biergarten'],
          '#d97706',
          ['park', 'garden', 'pitch', 'stadium', 'playground', 'cemetery', 'zoo', 'camp_site', 'golf_course', 'swimming_pool', 'leisure', 'theme_park'],
          '#15803d',
          ['shop', 'grocery', 'supermarket', 'mall', 'marketplace', 'department_store', 'clothing_store', 'bank', 'atm', 'fuel', 'convenience', 'hardware', 'car'],
          '#1d4ed8',
          ['museum', 'monument', 'castle', 'theatre', 'cinema', 'art_gallery', 'library', 'place_of_worship', 'attraction', 'historic', 'tourism', 'gallery'],
          '#7e22ce',
          ['school', 'college', 'university', 'kindergarten'],
          '#475569',
          '#334155',
        ]);
        glMap.setPaintProperty(layer.id, 'text-halo-color', '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 1.8);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id.startsWith('waterway') || layer.id.startsWith('water_name')) {
        glMap.setPaintProperty(layer.id, 'text-color', '#0369a1');
        glMap.setPaintProperty(layer.id, 'text-halo-color', '#e0f2fe');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 1.5);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else if (layer.id.startsWith('label_')) {
        // Distritos, urbanizaciones y ciudades en negrita nítida con halo blanco fuerte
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
        glMap.setPaintProperty(layer.id, 'text-color', '#0f172a');
        glMap.setPaintProperty(layer.id, 'text-halo-color', '#ffffff');
        glMap.setPaintProperty(layer.id, 'text-halo-width', 2.3);
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      } else {
        glMap.setPaintProperty(layer.id, 'text-halo-blur', 0.15);
      }
    } catch {
      // Si alguna capa no admite la propiedad, continuar con las demás
    }
  }
}

function ensureTrafficLayer(glMap, trafficTileUrl, visible) {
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
        // Máximo zoom nativo 15 (512px = nitidez de zoom 16): al acercar a 16-19 reutiliza
        // instantáneamente los tiles ya cargados sin saturar TomTom/PHP ni desaparecer tramos.
        maxzoom: 15,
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
            // Solo tráfico lento (ámbar) y congestión (rojo), nítido pero debajo de las letras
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
    // Ignorar si el estilo aún no terminó de cargar
  }
}

export default function VectorBasemapLayer({
  bearing = 0,
  showTrafficLayer = false,
  trafficTileUrl = '',
  onReadyChange,
}) {
  const map = useMap();
  const glMapRef = useRef(null);
  const readyRef = useRef(false);
  const syncRef = useRef(null);
  const trafficStateRef = useRef({ showTrafficLayer, trafficTileUrl });
  trafficStateRef.current = { showTrafficLayer, trafficTileUrl };

  useEffect(() => {
    if (!map || !canUseWebGL()) {
      onReadyChange?.(false);
      return undefined;
    }

    const leafletContainer = map.getContainer();
    const glContainer = document.createElement('div');
    glContainer.className = 'vector-basemap-container';
    glContainer.style.cssText =
      'position:absolute;top:0;left:0;right:0;bottom:0;width:100%;height:100%;z-index:0;pointer-events:none;';
    leafletContainer.insertBefore(glContainer, leafletContainer.firstChild);

    let glMap = null;
    try {
      ensureWorkerUrl();
      const initCenter = map.getCenter();
      const initZoom = Math.max(0, (map.getZoom() || 13) - 1);
      const initBearing = -(typeof map.getBearing === 'function' ? map.getBearing() : bearing || 0);

      glMap = new MapLibreMap({
        container: glContainer,
        style: VECTOR_STYLE_URL,
        center: [initCenter.lng, initCenter.lat],
        zoom: initZoom,
        bearing: initBearing,
        pitch: 0,
        interactive: false,
        attributionControl: false,
        fadeDuration: 0,
        preserveDrawingBuffer: false,
        maxTileCacheSize: 35,
        pixelRatio:
          typeof window !== 'undefined' &&
          (window.Capacitor?.isNativePlatform?.() || window.innerWidth <= 820)
            ? Math.min(window.devicePixelRatio || 1, 1.25)
            : Math.min(window.devicePixelRatio || 1, 2),
        renderWorldCopies: false,
        crossSourceCollisions: false,
        refreshExpiredTiles: false,
      });
      glMapRef.current = glMap;
    } catch {
      glContainer.remove();
      onReadyChange?.(false);
      return undefined;
    }

    let rafId = 0;
    let last = { lat: null, lng: null, z: null, b: null };

    const applyCamera = () => {
      rafId = 0;
      if (!glMapRef.current || (typeof document !== 'undefined' && document.hidden)) return;
      const c = map.getCenter();
      const z = Math.max(0, (map.getZoom() || 13) - 1);
      const b = -(typeof map.getBearing === 'function' ? map.getBearing() : 0);
      // Evitar trabajo repetido si nada cambió (clave para que no se cuelgue al girar)
      if (
        last.lat !== null &&
        Math.abs(c.lat - last.lat) < 1e-7 &&
        Math.abs(c.lng - last.lng) < 1e-7 &&
        Math.abs(z - last.z) < 1e-3 &&
        Math.abs(b - last.b) < 0.15
      ) {
        return;
      }
      last = { lat: c.lat, lng: c.lng, z, b };
      try {
        glMapRef.current.jumpTo({ center: [c.lng, c.lat], zoom: z, bearing: b });
      } catch {
        // Ignorar si el mapa aún se está inicializando
      }
    };

    // Recuperación automática si Android WebView libera el contexto WebGL tras varias horas de uso
    const canvas = glMap.getCanvas?.();
    let contextLostTimer = null;
    const onContextLost = (ev) => {
      ev.preventDefault();
      if (contextLostTimer) clearTimeout(contextLostTimer);
      contextLostTimer = setTimeout(() => {
        readyRef.current = false;
        onReadyChange?.(false);
      }, 1500);
    };
    const onContextRestored = () => {
      if (contextLostTimer) {
        clearTimeout(contextLostTimer);
        contextLostTimer = null;
      }
      try {
        glMapRef.current?.resize();
        syncCamera();
        readyRef.current = true;
        onReadyChange?.(true);
      } catch {
        // Ignorar
      }
    };
    canvas?.addEventListener('webglcontextlost', onContextLost, false);
    canvas?.addEventListener('webglcontextrestored', onContextRestored, false);

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden && glMapRef.current) {
        try {
          glMapRef.current.resize();
          syncCamera();
        } catch {
          // Ignorar
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Una sola actualización por frame, sin importar cuántos eventos dispare Leaflet
    const syncCamera = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(applyCamera);
    };
    syncRef.current = syncCamera;

    let resizeTimer = null;
    let lastSize = { w: 0, h: 0 };
    const handleResize = () => {
      if (!glMapRef.current) return;
      const w = leafletContainer.clientWidth || 0;
      const h = leafletContainer.clientHeight || 0;
      if (w === lastSize.w && h === lastSize.h) return;
      lastSize = { w, h };
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        if (!glMapRef.current) return;
        try {
          glMapRef.current.resize();
          syncCamera();
        } catch {
          // Ignorar
        }
      }, 160);
    };

    const markVectorReady = () => {
      if (readyRef.current || !glMapRef.current) return;
      try {
        if (glMapRef.current.isSourceLoaded('openmaptiles')) {
          readyRef.current = true;
          glMapRef.current.resize();
          syncCamera();
          onReadyChange?.(true);
        }
      } catch {
        // Seguir esperando hasta que carguen los tiles
      }
    };

    glMap.on('style.load', () => {
      tuneLabelLayers(glMap);
      ensureTrafficLayer(
        glMap,
        trafficStateRef.current.trafficTileUrl,
        trafficStateRef.current.showTrafficLayer
      );
      glMap.resize();
      syncCamera();
      markVectorReady();
    });

    glMap.on('sourcedata', (ev) => {
      if (ev?.sourceId === 'openmaptiles' && ev?.isSourceLoaded) {
        markVectorReady();
      }
    });

    glMap.on('idle', markVectorReady);

    glMap.on('error', () => {
      if (!readyRef.current) {
        onReadyChange?.(false);
      }
    });

    if (map.attributionControl) {
      map.attributionControl.addAttribution(
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      );
    }

    map.on('move zoom rotate zoomend moveend', syncCamera);
    map.on('resize', handleResize);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(leafletContainer);

    return () => {
      if (contextLostTimer) clearTimeout(contextLostTimer);
      canvas?.removeEventListener('webglcontextlost', onContextLost, false);
      canvas?.removeEventListener('webglcontextrestored', onContextRestored, false);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      syncRef.current = null;
      map.off('move zoom rotate zoomend moveend', syncCamera);
      map.off('resize', handleResize);
      readyRef.current = false;
      onReadyChange?.(false);
      try {
        glMapRef.current?.remove();
      } catch {
        // Ignorar
      }
      glMapRef.current = null;
      glContainer.remove();
    };
  }, [map]);

  // Sincronizar de inmediato cuando cambia el bearing controlado por React
  useEffect(() => {
    syncRef.current?.();
  }, [bearing]);

  // Encender o apagar la capa de tráfico sin recargar el mapa
  useEffect(() => {
    if (!glMapRef.current) return;
    ensureTrafficLayer(glMapRef.current, trafficTileUrl, showTrafficLayer);
  }, [showTrafficLayer, trafficTileUrl]);

  return null;
}
