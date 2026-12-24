import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Bus,
  Car,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Footprints,
  Layers,
  LocateFixed,
  MapPin,
  MapPinPlus,
  Menu,
  Mic,
  Move,
  Navigation,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  ShieldAlert,
  Square,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import RadarMap from './components/RadarMap';
import NavigationHud from './components/NavigationHud';
import ReportModal from './components/ReportModal';
import UserMenuDropdown from './components/UserMenuDropdown';
import PermissionsModal from './components/PermissionsModal';
import {
  APP_VERSION,
  APP_VERSION_CODE,
  clearTrafficIncident,
  confirmFuelStation,
  confirmRadar,
  confirmRoadsideService,
  confirmTrafficIncident,
  createFuelStation,
  createParkingLot,
  createRadar,
  createRoadsideService,
  createTrafficIncident,
  deletePlace,
  fetchAppHealth,
  fetchFuelStations,
  fetchLearnedRoads,
  fetchParkingLots,
  fetchPublishedSpeedLimit,
  fetchRadars,
  fetchRoadsideServices,
  fetchSyncProfile,
  fetchTrafficIncidents,
  fetchTrafficStatus,
  isExternalMapLink,
  reportRemovedRadar,
  resolveExternalMapLink,
  saveLearnedRoute,
  saveRoute,
  saveSyncProfile,
  sendDeviceTelemetry,
  submitTripRating,
  submitVoiceReport,
  updateFuelPrices,
  updateParkingAvailability,
  updateRoadsideService,
  updatePlaceLocation,
  updateRadarLocation,
  updateTrafficIncidentLocation,
  uploadRadarPhoto,
} from './services/api';
import {
  angleDifferenceDeg,
  bearingDegrees,
  computeEtaText,
  computePolylineLengthMeters,
  distanceToPolylineMeters,
  fetchDrivingRoute,
  fetchRoadSpeedLimit,
  findClosestStepIndex,
  findNearestRadar,
  findUpcomingRadarOnPath,
  findUpcomingTrafficOnPath,
  formatDistance,
  formatDuration,
  haversineMeters,
  inferSpeedLimitFromRoad,
  sliceRemainingPolyline,
  summarizeRouteAlerts,
} from './services/navigation';
import { describeSearchHint, fetchNearbyOsmPlaces, searchPlacesPeru } from './services/geocoder';
import { resolveTollAssistance } from './services/tollConcessions';
import { getGpsPosition, publishGpsPosition } from './services/gpsStore';
import {
  addRecentPlace,
  addVisitToTimeline,
  clearGmailAccount,
  clearVisitTimeline,
  loadGmailAccount,
  loadRecentPlaces,
  loadSavedPlaces,
  loadVisitTimeline,
  mergeCloudAndLocalPlaces,
  persistSavedPlaces,
  persistTimeline,
  saveGmailAccount,
} from './services/placesStorage';
import {
  checkAllPermissions,
  detectDeviceType,
  getOrCreateDeviceId,
  hasPromptedPermissions,
  markPermissionsPrompted,
  requestAudioPermission,
  requestCameraPermission,
  requestGpsPermission,
} from './services/permissions';
import {
  notifyIfBackground,
  startBackgroundSession,
  stopBackgroundSession,
  updateBackgroundStatus,
} from './services/backgroundKeepAlive';
import {
  formatApproachVoice,
  formatStepForVoice,
  speakSpanish,
  unlockVoiceGuidance,
} from './services/voice';

const LIMA_CENTER = { lat: -12.046374, lng: -77.042793, label: 'Centro de Lima' };
const SPEED_CORRECTIONS_KEY = 'radarperu.speedCorrections';

function formatRouteTolls({ tolls, tollTotal, unpricedTolls }) {
  if (!tolls.length) return 'Sin peajes';
  const count = `${tolls.length} ${tolls.length === 1 ? 'peaje' : 'peajes'}`;
  return `${count} · S/ ${tollTotal.toFixed(2)}${unpricedTolls ? '+' : ''}`;
}

function formatRouteCameras(cameras, includeRadar = false) {
  const noun = cameras.length === 1 ? 'cámara' : 'cámaras';
  const label = includeRadar ? `${noun} radar` : noun;
  return cameras.length ? `${cameras.length} ${label}` : `Sin ${label}`;
}

function formatTollNames(tolls) {
  return tolls.map(({ title, price }) => price === null ? title : `${title} (S/ ${price.toFixed(2)})`).join(' · ');
}

function loadSpeedCorrections() {
  try {
    const corrections = JSON.parse(localStorage.getItem(SPEED_CORRECTIONS_KEY) || '[]');
    return Array.isArray(corrections) ? corrections : [];
  } catch {
    return [];
  }
}

function getStepIcon(step) {
  if (step.maneuverType === 'arrive') return <Flag size={15} />;
  if (step.modifier?.includes('left')) return <CornerUpLeft size={15} />;
  if (step.modifier?.includes('right')) return <CornerUpRight size={15} />;
  return <Navigation size={15} />;
}

export default function App() {
  const [radars, setRadars] = useState([]);
  const [trafficIncidents, setTrafficIncidents] = useState([]);
  const [trafficStatus, setTrafficStatus] = useState({ provider: 'community', configured: false });
  const [offlineMode, setOfflineMode] = useState(false);

  const [filterType, setFilterType] = useState('all');
  const [showSpeedBumps, setShowSpeedBumps] = useState(false);
  const [showTrafficLights, setShowTrafficLights] = useState(true);
  const [showFloodedLayer, setShowFloodedLayer] = useState(false);
  const [showWorksLayer, setShowWorksLayer] = useState(false);
  const [showTrafficLayer, setShowTrafficLayer] = useState(false);
  const [voiceAlerts, setVoiceAlerts] = useState(true);
  const [voiceMinorAlerts, setVoiceMinorAlerts] = useState(() => {
    try {
      return localStorage.getItem('radarperu_voice_minor_alerts') === '1';
    } catch {
      return false;
    }
  });
  const [mapThemeMode, setMapThemeMode] = useState(() => {
    try {
      const saved = localStorage.getItem('radarperu_map_theme_mode');
      if (saved === 'auto' || saved === 'dark' || saved === 'light') return saved;
      if (localStorage.getItem('radarperu_map_dark') === '1') return 'dark';
      return 'auto';
    } catch {
      return 'auto';
    }
  });
  const [isNightNow, setIsNightNow] = useState(() => {
    const h = new Date().getHours();
    return h >= 18 || h < 6;
  });
  useEffect(() => {
    const checkHour = () => {
      const h = new Date().getHours();
      setIsNightNow(h >= 18 || h < 6);
    };
    const timer = setInterval(checkHour, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  const isMobileDevice =
    typeof window !== 'undefined' &&
    (Boolean(window.Capacitor?.isNativePlatform?.()) ||
      window.innerWidth < 821 ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''));
  // Modo noche únicamente en celular (APK o navegador móvil); en Web PC siempre mapa normal de día
  const mapDarkMode =
    isMobileDevice && (mapThemeMode === 'dark' || (mapThemeMode === 'auto' && isNightNow));
  const [quickReportOpen, setQuickReportOpen] = useState(false);
  const [quickLayersOpen, setQuickLayersOpen] = useState(false);
  const [quickLayersTick, setQuickLayersTick] = useState(0);
  const [updateBanner, setUpdateBanner] = useState(null);

  // Comprobar una sola vez al abrir la APK si hay una versión más nueva disponible en el servidor
  useEffect(() => {
    if (!window.Capacitor?.isNativePlatform?.()) return;
    let cancelled = false;
    fetchAppHealth().then((info) => {
      if (cancelled || !info?.ok) return;
      const latestCode = Number(info.latest_apk_version_code || 0);
      if (latestCode > APP_VERSION_CODE) {
        setUpdateBanner({
          version: info.app_version || `v${latestCode}`,
          url: info.apk_download_url || 'https://radarperu.dadtvplay.com/FADE.apk',
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [gpsActive, setGpsActive] = useState(false);
  const [followGps, setFollowGps] = useState(true);
  const [recenterGpsKey, setRecenterGpsKey] = useState(0);
  const [fabMenuOpen, setFabMenuOpen] = useState(false);

  // Ocultar listas desplegables de Punto A / B al hacer clic fuera de los buscadores
  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (!event.target?.closest?.('.search-box, .search-results')) {
        setOriginResults([]);
        setDestResults([]);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, []);
  const [userPosition, setUserPosition] = useState(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const lastTilePrefetchRef = useRef(0);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  const watchIdRef = useRef(null);
  const gpsHoldTimerRef = useRef(null);
  const gpsHoldFiredRef = useRef(false);
  const [gpsHoldActive, setGpsHoldActive] = useState(false);
  const lastWarnedRadarRef = useRef(null);
  const alertDismissTimerRef = useRef(null);
  const lastWarnedTrafficRef = useRef(null);
  const trafficDismissTimerRef = useRef(null);
  const lastSpeedAlertAtRef = useRef(0);
  const lastSpokenStepRef = useRef('');
  const lastSpokenApproachRef = useRef('');
  const minDistToStepRef = useRef(Infinity);
  const lastGpsPointRef = useRef(null);
  const lastRerouteAtRef = useRef(0);
  const reroutingRef = useRef(false);
  const offRouteCountRef = useRef(0);
  const wakeLockRef = useRef(null);
  const [activeRadarAlert, setActiveRadarAlert] = useState(null);
  const [activeTrafficAlert, setActiveTrafficAlert] = useState(null);
  const [roadSpeedInfo, setRoadSpeedInfo] = useState(null);
  const [speedCorrections, setSpeedCorrections] = useState(loadSpeedCorrections);
  const lastRoadLookupRef = useRef({ lat: null, lng: null, at: 0 });
  const roadLookupControllerRef = useRef(null);

  // Planificador: punto de salida (origen) y punto de llegada (destino)
  const [originQuery, setOriginQuery] = useState('');
  const [originResults, setOriginResults] = useState([]);
  const [origin, setOrigin] = useState(null);

  const [destQuery, setDestQuery] = useState('');
  const [destResults, setDestResults] = useState([]);
  const [previewPlace, setPreviewPlace] = useState(null);
  const [calculatingDirections, setCalculatingDirections] = useState(false);
  const routeRequestRef = useRef(0);
  const [destination, setDestination] = useState(null);

  const [searchingTarget, setSearchingTarget] = useState(null);
  const [searchNote, setSearchNote] = useState('');
  const typingRef = useRef(null);
  const searchSeqRef = useRef(0);
  const searchBiasRef = useRef(LIMA_CENTER);
  const [mapPickTarget, setMapPickTarget] = useState(null);

  const [route, setRoute] = useState(null);

  // Precargar tiles de OpenStreetMap en caché del Service Worker para zonas sin señal
  useEffect(() => {
    if (!isOnline || !('serviceWorker' in navigator)) return;
    const sw = navigator.serviceWorker.controller;
    if (!sw) return;

    const toTile = (lat, lng, z) => {
      const n = 2 ** z;
      const x = Math.floor(((lng + 180) / 360) * n);
      const latRad = (lat * Math.PI) / 180;
      const y = Math.floor(
        ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
      );
      return { x, y };
    };

    const urls = new Set();

    if (route?.polyline?.length >= 2) {
      const pts = route.polyline;
      const step = Math.max(1, Math.floor(pts.length / 26));
      for (let i = 0; i < pts.length; i += step) {
        const [lat, lng] = pts[i];
        const t15 = toTile(lat, lng, 15);
        const t17 = toTile(lat, lng, 17);
        urls.add(`https://tile.openstreetmap.org/15/${t15.x}/${t15.y}.png`);
        urls.add(`https://tile.openstreetmap.org/17/${t17.x}/${t17.y}.png`);
        urls.add(`https://tile.openstreetmap.org/17/${t17.x + 1}/${t17.y}.png`);
        urls.add(`https://tile.openstreetmap.org/17/${t17.x - 1}/${t17.y}.png`);
      }
    } else if (userPosition?.lat != null && userPosition?.lng != null) {
      const now = Date.now();
      if (now - lastTilePrefetchRef.current < 45000) return;
      lastTilePrefetchRef.current = now;
      for (const z of [15, 17]) {
        const base = toTile(userPosition.lat, userPosition.lng, z);
        for (let dx = -1; dx <= 1; dx += 1) {
          for (let dy = -1; dy <= 1; dy += 1) {
            urls.add(`https://tile.openstreetmap.org/${z}/${base.x + dx}/${base.y + dy}.png`);
          }
        }
      }
    }

    if (urls.size > 0) {
      sw.postMessage({ type: 'PREFETCH_TILES', urls: Array.from(urls) });
    }

    // Precargar también el mapa vectorial (OpenFreeMap .pbf) a lo largo de toda la ruta (ej. Variante de Pasamayo sin señal)
    if (route?.polyline?.length >= 2) {
      sw.postMessage({ type: 'PREFETCH_VECTOR_ROUTE', points: route.polyline });
    } else if (userPosition?.lat != null && userPosition?.lng != null) {
      sw.postMessage({
        type: 'PREFETCH_VECTOR_ROUTE',
        points: [[userPosition.lat, userPosition.lng]],
      });
    }
  }, [isOnline, route, userPosition]);
  const [routeAlternatives, setRouteAlternatives] = useState([]);
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);
  const [travelMode, setTravelMode] = useState('driving'); // 'driving' | 'bus' | 'walking'
  const routeAlerts = useMemo(
    () => summarizeRouteAlerts(route?.polyline, radars, route?.travelMode || travelMode),
    [route, radars, travelMode]
  );
  const alternativeAlerts = useMemo(
    () => routeAlternatives.map((alt) => summarizeRouteAlerts(alt.polyline, radars, alt.travelMode || travelMode)),
    [routeAlternatives, radars, travelMode]
  );
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [tripActive, setTripActive] = useState(false);
  const [tripRatingModal, setTripRatingModal] = useState(null);
  const [submittingRating, setSubmittingRating] = useState(false);
  const arrivalPromptedKeyRef = useRef('');
  const [etaClockTick, setEtaClockTick] = useState(0);
  const routeProgressIdxRef = useRef(0);
  const tripTraceRef = useRef({
    points: [],
    startedAt: 0,
    origin: null,
    dest: null,
    saved: false,
  });
  const [routeError, setRouteError] = useState('');

  const [repositionMode, setRepositionMode] = useState(false);
  const [canMoveRadars, setCanMoveRadars] = useState(false);
  const [userPlan, setUserPlan] = useState('free');
  const [pendingRadarMove, setPendingRadarMove] = useState(null);
  const [savingRadarMove, setSavingRadarMove] = useState(false);
  const [bearing, setBearing] = useState(0);
  const [autoRotateGps, setAutoRotateGps] = useState(true);
  const [mapZoom, setMapZoom] = useState(13);
  const [drivingMode, setDrivingMode] = useState(false);
  const drivingDismissedRef = useRef(false);
  const [reportCoords, setReportCoords] = useState(null);
  const [fuelStations, setFuelStations] = useState([]);
  const [parkingLots, setParkingLots] = useState([]);
  const [osmFuelStations, setOsmFuelStations] = useState([]);
  const [osmParkingLots, setOsmParkingLots] = useState([]);
  const [loadingOsmFuel, setLoadingOsmFuel] = useState(false);
  const [loadingOsmParking, setLoadingOsmParking] = useState(false);
  const lastOsmFuelPosRef = useRef(null);
  const lastOsmParkingPosRef = useRef(null);
  const [roadsideServices, setRoadsideServices] = useState([]);
  const [osmRoadsideServices, setOsmRoadsideServices] = useState([]);
  const [loadingOsmAssistance, setLoadingOsmAssistance] = useState(false);
  const lastOsmAssistancePosRef = useRef(null);
  const [showFuelLayer, setShowFuelLayer] = useState(false);
  const [showParkingLayer, setShowParkingLayer] = useState(false);
  const [showAssistanceLayer, setShowAssistanceLayer] = useState(false);
  const [assistanceFilter, setAssistanceFilter] = useState('all');
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [desktopPanelCollapsed, setDesktopPanelCollapsed] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuSection, setMenuSection] = useState(''); // '' | 'places' | 'alerts' | 'hazards' | 'report' | 'tools'
  const [showFullPlanner, setShowFullPlanner] = useState(false);
  const [savedPlaces, setSavedPlaces] = useState(() => loadSavedPlaces());
  const [timeline, setTimeline] = useState(() => loadVisitTimeline());
  const [gmailAccount, setGmailAccount] = useState(() => loadGmailAccount());
  const [gmailOnboardingOpen, setGmailOnboardingOpen] = useState(() => {
    try {
      return !loadGmailAccount()?.email && !localStorage.getItem('fade.gmailOnboardingDone');
    } catch {
      return false;
    }
  });
  const [onboardingEmail, setOnboardingEmail] = useState('');
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [onboardingError, setOnboardingError] = useState('');
  const [syncingPlaces, setSyncingPlaces] = useState(false);
  const skipAutoSyncRef = useRef(true);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [permStatuses, setPermStatuses] = useState({
    gps: 'prompt',
    camera: 'prompt',
    audio: 'prompt',
  });
  const [permBusyKey, setPermBusyKey] = useState('');
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  useEffect(() => {
    if (!quickReportOpen || isRecordingVoice) return undefined;
    const timer = setTimeout(() => setQuickReportOpen(false), 10000);
    return () => clearTimeout(timer);
  }, [quickReportOpen, isRecordingVoice]);
  useEffect(() => {
    if (!quickLayersOpen) return undefined;
    const timer = setTimeout(() => setQuickLayersOpen(false), 10000);
    return () => clearTimeout(timer);
  }, [quickLayersOpen, quickLayersTick]);
  const [isVoiceSearching, setIsVoiceSearching] = useState(false);
  const voiceSearchRecRef = useRef(null);
  const [voiceTranscriptLive, setVoiceTranscriptLive] = useState('');
  const voiceRecRef = useRef({
    recorder: null,
    stream: null,
    recognition: null,
    chunks: [],
    transcript: '',
    coords: null,
    timer: null,
  });
  const [learnedCells, setLearnedCells] = useState([]);
  const lastTelemetryTrackRef = useRef({ lat: null, lng: null, at: 0 });
  const [pickingPlaceId, setPickingPlaceId] = useState(null);
  const [toast, setToast] = useState('');

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  }, []);

  const loadData = useCallback(async () => {
    const [radarRes, incidents, tStatus] = await Promise.all([
      fetchRadars({ type: 'all' }),
      fetchTrafficIncidents(),
      fetchTrafficStatus(),
    ]);
    setRadars(radarRes.items);
    setOfflineMode(radarRes.offlineFallback);
    setTrafficIncidents(incidents);
    setTrafficStatus(tStatus);
  }, []);

  useEffect(() => {
    loadData();
    // Refrescar cada 90 s (ahorra radio 4G/5G y CPU en celular; omite si la pestaña está oculta sin viaje)
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadData();
    }, 90000);
    return () => clearInterval(timer);
  }, [loadData]);

  // Cargar zonas viales aprendidas por la comunidad al iniciar
  useEffect(() => {
    fetchLearnedRoads().then((cells) => {
      if (cells?.length) setLearnedCells(cells);
    });
  }, []);

  // Enviar telemetría del dispositivo y traza GPS (para aprendizaje de mapa y Panel Admin)
  useEffect(() => {
    const pushTelemetry = () => {
      sendDeviceTelemetry({
        device_id: getOrCreateDeviceId(),
        email: gmailAccount?.email || null,
        device_type: detectDeviceType(),
        platform: navigator.platform || '',
        perm_gps: permStatuses.gps,
        perm_camera: permStatuses.camera,
        perm_audio: permStatuses.audio,
        gps_active: gpsActive,
        latitude: userPosition?.lat ?? null,
        longitude: userPosition?.lng ?? null,
        speed_kmh: userPosition?.speedKmh ?? 0,
        heading: userPosition?.heading ?? null,
        accuracy: userPosition?.accuracy ?? null,
      }).catch(() => {});
    };

    const now = Date.now();
    const prev = lastTelemetryTrackRef.current;
    const moved =
      gpsActive && userPosition && prev.lat !== null && prev.lng !== null
        ? haversineMeters(prev.lat, prev.lng, userPosition.lat, userPosition.lng)
        : Infinity;

    if (!gpsActive || !userPosition || (now - prev.at >= 30000 && moved >= 100) || now - prev.at >= 120000) {
      lastTelemetryTrackRef.current = {
        lat: userPosition?.lat ?? prev.lat,
        lng: userPosition?.lng ?? prev.lng,
        at: now,
      };
      pushTelemetry();
    }

    const timer = setInterval(pushTelemetry, 120000);
    return () => clearInterval(timer);
  }, [gmailAccount?.email, permStatuses, gpsActive, userPosition]);

  // Verificar permisos del dispositivo (GPS, Cámara y Audio) al iniciar
  useEffect(() => {
    let active = true;
    checkAllPermissions().then((statuses) => {
      if (!active) return;
      setPermStatuses(statuses);
      const needsPrompt =
        statuses.gps !== 'granted' ||
        statuses.camera !== 'granted' ||
        statuses.audio !== 'granted';
      if (needsPrompt && !hasPromptedPermissions()) {
        setPermissionsOpen(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Descargar sitios y cronología sincronizados al iniciar si hay correo Gmail vinculado
  useEffect(() => {
    if (!gmailAccount?.email) {
      skipAutoSyncRef.current = false;
      setCanMoveRadars(false);
      setUserPlan('free');
      setRepositionMode(false);
      return;
    }
    let active = true;
    setSyncingPlaces(true);
    fetchSyncProfile(gmailAccount.email)
      .then((res) => {
        if (!active || !res?.ok) return;
        setCanMoveRadars(Boolean(res.profile?.can_move_radars));
        setUserPlan(res.profile?.plan_tier === 'premium' ? 'premium' : 'free');
        const cloudPlaces = res.profile?.saved_places || [];
        const cloudTimeline = res.profile?.timeline || [];
        if (res.exists && cloudPlaces.length) {
          const merged = mergeCloudAndLocalPlaces(cloudPlaces, loadSavedPlaces());
          skipAutoSyncRef.current = true;
          setSavedPlaces(merged);
          persistSavedPlaces(merged);
        }
        if (res.exists && cloudTimeline.length) {
          skipAutoSyncRef.current = true;
          setTimeline(cloudTimeline);
          persistTimeline(cloudTimeline);
        }
        const updatedAcc = saveGmailAccount({
          ...gmailAccount,
          lastSyncedAt: new Date().toISOString(),
        });
        if (updatedAcc) setGmailAccount(updatedAcc);
      })
      .catch(() => {
        // En modo offline se mantienen los datos locales
      })
      .finally(() => {
        if (active) {
          setSyncingPlaces(false);
          setTimeout(() => {
            skipAutoSyncRef.current = false;
          }, 150);
        }
      });
    return () => {
      active = false;
    };
    // Solo al montar o cambiar de cuenta vinculada
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gmailAccount?.email]);

  // Sincronizar automáticamente Casa, Trabajo y Favoritos con el correo Gmail vinculado
  useEffect(() => {
    if (skipAutoSyncRef.current || !gmailAccount?.email) return;
    const timer = setTimeout(() => {
      setSyncingPlaces(true);
      saveSyncProfile({
        email: gmailAccount.email,
        display_name: gmailAccount.displayName || null,
        saved_places: savedPlaces,
        timeline,
      })
        .then(() => {
          const updatedAcc = saveGmailAccount({
            ...gmailAccount,
            lastSyncedAt: new Date().toISOString(),
          });
          if (updatedAcc) setGmailAccount(updatedAcc);
        })
        .catch((err) => {
          if (!offlineMode) {
            showToast(`Error al guardar en la nube: ${err?.message || 'servidor no disponible'}`);
          }
        })
        .finally(() => setSyncingPlaces(false));
    }, 600);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedPlaces, timeline]);

  const handleConnectGmail = async (email) => {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail.includes('@')) {
      showToast('Ingresa un correo Gmail válido');
      return;
    }

    setSyncingPlaces(true);
    try {
      const res = await fetchSyncProfile(cleanEmail);
      setCanMoveRadars(Boolean(res?.profile?.can_move_radars));
      setUserPlan(res?.profile?.plan_tier === 'premium' ? 'premium' : 'free');
      const cloudPlaces = res?.profile?.saved_places || [];
      const cloudTimeline = res?.profile?.timeline || [];
      const mergedPlaces = mergeCloudAndLocalPlaces(cloudPlaces, savedPlaces);
      const mergedTimeline = cloudTimeline.length ? cloudTimeline : timeline;

      skipAutoSyncRef.current = true;
      setSavedPlaces(mergedPlaces);
      persistSavedPlaces(mergedPlaces);
      setTimeline(mergedTimeline);
      persistTimeline(mergedTimeline);

      await saveSyncProfile({
        email: cleanEmail,
        saved_places: mergedPlaces,
        timeline: mergedTimeline,
      });

      const acc = saveGmailAccount({
        email: cleanEmail,
        lastSyncedAt: new Date().toISOString(),
      });
      setGmailAccount(acc);
      showToast(`Sincronizado con ${cleanEmail}`);
    } catch {
      const acc = saveGmailAccount({ email: cleanEmail });
      setGmailAccount(acc);
      showToast('Correo vinculado localmente (se sincronizará al conectar con el servidor)');
    } finally {
      setSyncingPlaces(false);
      setTimeout(() => {
        skipAutoSyncRef.current = false;
      }, 150);
    }
  };

  const handleSyncNow = async () => {
    if (!gmailAccount?.email) return;
    setSyncingPlaces(true);
    try {
      const res = await fetchSyncProfile(gmailAccount.email);
      setCanMoveRadars(Boolean(res?.profile?.can_move_radars));
      setUserPlan(res?.profile?.plan_tier === 'premium' ? 'premium' : 'free');
      const mergedPlaces = mergeCloudAndLocalPlaces(
        res?.profile?.saved_places || [],
        savedPlaces
      );
      skipAutoSyncRef.current = true;
      setSavedPlaces(mergedPlaces);
      persistSavedPlaces(mergedPlaces);

      await saveSyncProfile({
        email: gmailAccount.email,
        saved_places: mergedPlaces,
        timeline,
      });
      const acc = saveGmailAccount({
        ...gmailAccount,
        lastSyncedAt: new Date().toISOString(),
      });
      setGmailAccount(acc);
      showToast('Casa, Trabajo y sitios sincronizados');
    } catch (err) {
      showToast(`No se pudo sincronizar: ${err?.message || 'error de conexión'}`);
    } finally {
      setSyncingPlaces(false);
      setTimeout(() => {
        skipAutoSyncRef.current = false;
      }, 150);
    }
  };

  const handleDisconnectGmail = () => {
    clearGmailAccount();
    setGmailAccount(null);
    showToast('Correo desvinculado de este dispositivo');
  };

  const hasNativeGooglePicker = Boolean(window.Capacitor?.Plugins?.DeviceAccount?.pickGoogleAccount);

  const completeGmailOnboarding = async (email) => {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      setOnboardingError('Ingresa o selecciona un correo Gmail válido.');
      return;
    }
    setOnboardingBusy(true);
    setOnboardingError('');
    try {
      await handleConnectGmail(clean);
      try {
        localStorage.setItem('fade.gmailOnboardingDone', '1');
      } catch {
        // Ignorar
      }
      setGmailOnboardingOpen(false);
    } catch (err) {
      setOnboardingError(err?.message || 'No se pudo conectar el correo.');
    } finally {
      setOnboardingBusy(false);
    }
  };

  const handlePickDeviceGmail = async () => {
    const plugin = window.Capacitor?.Plugins?.DeviceAccount;
    if (!plugin?.pickGoogleAccount) return;
    setOnboardingBusy(true);
    setOnboardingError('');
    try {
      const res = await plugin.pickGoogleAccount();
      if (res?.email) {
        await completeGmailOnboarding(res.email);
      }
    } catch (err) {
      setOnboardingError(err?.message || 'No se pudo leer la cuenta del dispositivo.');
    } finally {
      setOnboardingBusy(false);
    }
  };

  const dismissGmailOnboarding = () => {
    try {
      localStorage.setItem('fade.gmailOnboardingDone', '1');
    } catch {
      // Ignorar
    }
    setGmailOnboardingOpen(false);
  };

  const handleRequestGps = async () => {
    setPermBusyKey('gps');
    const res = await requestGpsPermission();
    setPermStatuses((prev) => ({ ...prev, gps: res.status }));
    if (res.coords) {
      publishGpsPosition(res.coords);
      setUserPosition(res.coords);
    }
    setPermBusyKey('');
    if (res.status === 'granted') {
      showToast('Permiso de ubicación GPS activado');
    }
  };

  const handleRequestCamera = async () => {
    setPermBusyKey('camera');
    const status = await requestCameraPermission();
    setPermStatuses((prev) => ({ ...prev, camera: status }));
    setPermBusyKey('');
    if (status === 'granted') {
      showToast('Permiso de cámara activado');
    }
  };

  const handleRequestAudio = async () => {
    setPermBusyKey('audio');
    const status = await requestAudioPermission();
    setPermStatuses((prev) => ({ ...prev, audio: status }));
    setPermBusyKey('');
    if (status === 'granted') {
      showToast('Permiso de audio y micrófono activado');
    }
  };

  const classifyVoiceTranscript = (text) => {
    const norm = String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    let suggestedType = 'speed_camera';
    if (/(rompemuelle|rompe muelle|resalto|bache|hueco|desnivel|giba)/.test(norm)) suggestedType = 'speed_bump';
    else if (/(inundad|inundacion|aniego|anegad|agua acumulada|charco)/.test(norm)) suggestedType = 'flooded_street';
    else if (/(policia|operativo|patrull|control)/.test(norm)) suggestedType = 'police_control';
    else if (/(accidente|choque|colision|volcadura)/.test(norm)) suggestedType = 'accident';
    else if (/(cerrad|reja|bloquead|trancad)/.test(norm)) suggestedType = 'road_closed';
    else if (/(obra|construccion|reparacion|zanja)/.test(norm)) suggestedType = 'construction';
    else if (/(trafico|congestion|lento|trancadera)/.test(norm)) suggestedType = 'congestion';
    else if (/(camara.*semaforo|semaforo.*camara|fotopapeleta.*semaforo|luz roja)/.test(norm)) suggestedType = 'red_light_camera';
    else if (/(semaforos|semaforo)/.test(norm)) suggestedType = 'traffic_light';
    else if (/(movil|portatil)/.test(norm)) suggestedType = 'mobile_radar';

    const speedMatch = norm.match(/\b(30|40|50|60|70|80|90|100|110)\b/);
    const suggestedSpeed = speedMatch ? Number(speedMatch[1]) : null;
    return { suggestedType, suggestedSpeed };
  };

  const stopVoiceRecording = useCallback(() => {
    const rec = voiceRecRef.current;
    if (rec.timer) {
      clearTimeout(rec.timer);
      rec.timer = null;
    }
    if (rec.recognition) {
      try {
        rec.recognition.stop();
      } catch {
        // ignorar
      }
      rec.recognition = null;
    }
    if (rec.recorder && rec.recorder.state !== 'inactive') {
      try {
        rec.recorder.stop();
      } catch {
        // ignorar
      }
    }
  }, []);

  const toggleVoiceRecording = async () => {
    if (isRecordingVoice) {
      stopVoiceRecording();
      return;
    }

    if (userPlan !== 'premium') {
      showToast('El reporte por voz con publicación automática es exclusivo del Plan Premium');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Este navegador no permite grabar audio');
      return;
    }

    const capturedCoords = userPosition || origin || LIMA_CENTER;
    const reportLocation = new Promise((resolve) => {
      if (!navigator.geolocation) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition((position) => resolve({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        heading: position.coords.heading,
        speedKmh: (position.coords.speed || 0) * 3.6,
        accuracy: position.coords.accuracy,
      }), () => resolve(null), { enableHighAccuracy: true, maximumAge: 5000, timeout: 5000 });
    });
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setPermStatuses((prev) => ({ ...prev, audio: 'granted' }));

      const mimeType =
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      const rec = {
        recorder,
        stream,
        recognition: null,
        chunks: [],
        transcript: '',
        coords: capturedCoords,
        timer: null,
      };
      voiceRecRef.current = rec;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          rec.chunks.push(ev.data);
        }
      };

      let recordingFailed = false;
      recorder.onerror = () => {
        recordingFailed = true;
        showToast('Falló la grabación del micrófono. Inténtalo de nuevo.');
      };

      recorder.onstop = async () => {
        clearTimeout(rec.timer);
        rec.recognition?.abort();
        rec.stream.getTracks().forEach((track) => track.stop());
        setIsRecordingVoice(false);
        setVoiceTranscriptLive('');

        if (recordingFailed) return;
        const audioType = rec.chunks[0]?.type || recorder.mimeType || mimeType || 'audio/webm';
        const audioBlob = new Blob(rec.chunks, { type: audioType });
        if (!audioBlob.size) {
          showToast('El micrófono no generó audio. Vuelve a grabar el reporte.');
          return;
        }
        const transcript = (rec.transcript || '').trim();
        const { suggestedType, suggestedSpeed } = classifyVoiceTranscript(transcript);
        const fix = await reportLocation;
        const pos = fix || rec.coords;

        const formData = new FormData();
        const format = audioType.toLowerCase().split(';')[0].split('/')[1];
        const ext = format === 'mp4' ? 'm4a' : format === 'x-wav' ? 'wav' : format;
        formData.append('audio', audioBlob, `reporte.${ext}`);
        formData.append('latitude', String(pos.lat));
        formData.append('longitude', String(pos.lng));
        if (fix && Number.isFinite(fix.accuracy)) formData.append('gps_accuracy', String(fix.accuracy));
        formData.append('speed_kmh', String(pos.speedKmh ?? 0));
        if (typeof pos.heading === 'number' && !Number.isNaN(pos.heading)) {
          formData.append('heading', String(Math.round(pos.heading)));
        }
        formData.append('transcript', transcript);
        formData.append('suggested_type', suggestedType);
        if (suggestedSpeed) {
          formData.append('suggested_speed_limit', String(suggestedSpeed));
        }
        if (gmailAccount?.email) {
          formData.append('email', gmailAccount.email);
        }
        formData.append('device_id', getOrCreateDeviceId());

        setVoiceTranscriptLive('');
        showToast('Enviando reporte de voz al Panel Admin...');
        try {
          const report = await submitVoiceReport(formData);
          if (!report.audio_url) throw new Error('El servidor no guardó la grabación.');
          showToast('🎤 Reporte de voz enviado al Panel Admin');
          if (voiceAlerts) {
            speakSpanish('Reporte de voz enviado al panel de administración.', { interrupt: true });
          }
        } catch (err) {
          showToast(`No se pudo enviar el audio: ${err?.message || 'error'}`);
        }
      };

      recorder.start();

      // Iniciar transcripción en vivo si el navegador soporta SpeechRecognition
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const recognition = new SpeechRec();
          recognition.lang = 'es-PE';
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.onresult = (event) => {
            let full = '';
            for (let i = 0; i < event.results.length; i += 1) {
              full += `${event.results[i][0].transcript} `;
            }
            rec.transcript = full.trim();
            setVoiceTranscriptLive(full.trim());
          };
          recognition.start();
          rec.recognition = recognition;
        } catch {
          // Si SpeechRecognition no arranca, el audio igual se graba
        }
      }

      setIsRecordingVoice(true);
      setVoiceTranscriptLive('');
      showToast('🎤 Grabando reporte... habla y toca de nuevo para enviar');

      // Detener automáticamente a los 20 segundos
      voiceRecRef.current.timer = setTimeout(() => {
        stopVoiceRecording();
      }, 20000);
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      showToast('Activa el permiso de micrófono para grabar reportes por voz');
    }
  };

  const handleRequestAllPermissions = async () => {
    setPermBusyKey('all');
    const gpsRes = await requestGpsPermission();
    if (gpsRes.coords) {
      publishGpsPosition(gpsRes.coords);
      setUserPosition(gpsRes.coords);
    }
    const camStatus = await requestCameraPermission();
    const audioStatus = await requestAudioPermission();

    setPermStatuses({
      gps: gpsRes.status,
      camera: camStatus,
      audio: audioStatus,
    });
    setPermBusyKey('');
    markPermissionsPrompted();
    showToast('Permisos actualizados');
  };

  const handleSharePlace = useCallback(
    async (place, mode = 'auto') => {
      if (!place || place.lat == null || place.lng == null) return;
      const lat = Number(place.lat);
      const lng = Number(place.lng);
      const latStr = lat.toFixed(6);
      const lngStr = lng.toFixed(6);
      const label = place.label || `Ubicación (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
      const isLocalOrigin =
        typeof window === 'undefined' ||
        /^(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?$/i.test(window.location.origin);
      const publicBase = isLocalOrigin ? 'https://radarperu.dadtvplay.com' : window.location.origin;
      const shareUrl = `${publicBase}/?lat=${latStr}&lng=${lngStr}&label=${encodeURIComponent(label)}`;
      const gmapsUrl = `https://www.google.com/maps/search/?api=1&query=${latStr},${lngStr}`;
      const wazeUrl = `https://waze.com/ul?ll=${latStr},${lngStr}&navigate=yes`;
      const waText = `📍 ${label}\n\nFADE / Radar Perú:\n${shareUrl}\n\nGoogle Maps:\n${gmapsUrl}\n\nWaze:\n${wazeUrl}`;

      if (mode === 'whatsapp') {
        window.open(
          `https://wa.me/?text=${encodeURIComponent(waText)}`,
          '_blank',
          'noopener,noreferrer'
        );
        return;
      }

      // En APK Android (Capacitor), abrir la hoja nativa de Android (WhatsApp, Telegram, Copiar link, etc.)
      const nativeShare = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.NativeShare : null;
      if (mode !== 'copy' && nativeShare?.share) {
        try {
          await nativeShare.share({
            title: `FADE — ${label}`,
            text: waText,
            dialogTitle: 'Compartir ubicación con',
          });
          return;
        } catch {
          // Continuar al respaldo web si falla
        }
      }

      if (mode !== 'copy' && typeof navigator !== 'undefined' && navigator.share) {
        try {
          await navigator.share({
            title: `Radar Perú — ${label}`,
            text: `📍 ${label}\nGoogle Maps: ${gmapsUrl}\nWaze: ${wazeUrl}`,
            url: shareUrl,
          });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }

      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(waText);
          showToast('🔗 Enlaces copiados (Radar Perú, Maps y Waze)');
          return;
        }
      } catch {
        // Fallback abajo
      }
      window.prompt('Copia este texto para compartir:', waText);
    },
    [showToast]
  );

  // Detectar si abrieron un enlace compartido (?lat=&lng= o Share Target de Google Maps / Waze)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lat = parseFloat(params.get('lat'));
    const lng = parseFloat(params.get('lng'));
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
      const shared = {
        lat,
        lng,
        label: params.get('label') || `Ubicación compartida (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      };
      setDestination(shared);
      setDestQuery(shared.label);
      setPreviewPlace(shared);
      setFollowGps(false);
      showToast('Ubicación compartida cargada en el mapa');
      return;
    }

    const sharedRaw = [
      params.get('share_url'),
      params.get('share_text'),
      params.get('link'),
      params.get('url'),
      params.get('q'),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    if (!sharedRaw || !isExternalMapLink(sharedRaw)) return;

    const shareTitle = (params.get('share_title') || '').trim();
    showToast('Abriendo ubicación de Maps / Waze...');
    resolveExternalMapLink(sharedRaw)
      .then((resolved) => {
        const place = {
          lat: resolved.lat,
          lng: resolved.lng,
          label:
            resolved.label && !resolved.label.startsWith('Ubicación de ')
              ? resolved.label
              : shareTitle || resolved.label,
        };
        setDestination(place);
        setDestQuery(place.label);
        setPreviewPlace(place);
        setFollowGps(false);
        showToast(
          `📍 ${resolved.provider === 'waze' ? 'Waze' : 'Google Maps'}: ${place.label}`
        );
        if (window.history?.replaceState) {
          window.history.replaceState({}, '', window.location.pathname);
        }
      })
      .catch((err) => {
        showToast(err?.message || 'No se pudo leer el enlace de Maps / Waze');
      });
  }, [showToast]);

  // Mostrar cámaras/peajes progresivamente al ampliar el mapa o cuando la ruta pasa por ahí
  // El filtro visual (filterType) y la capa de rompemuelles solo afectan los pines visibles, NO el conteo de la ruta.
  // Rompemuelles (speed_bump) y semáforos (traffic_light) solo se muestran con zoom muy cercano (>= 16.5).
  const visibleRadars = useMemo(() => {
    if (!radars.length) return [];
    const CLOSE_ZOOM_MIN = 16.5;
    const isCloseZoomOnly = (type) => type === 'speed_bump' || type === 'traffic_light';
    const baseRadars = radars.filter((radar) => {
      if (radar.type === 'speed_bump' && !showSpeedBumps) return false;
      if (radar.type === 'traffic_light' && !showTrafficLights) return false;
      if (filterType !== 'all' && radar.type !== filterType) return false;
      if (!repositionMode && isCloseZoomOnly(radar.type) && mapZoom < CLOSE_ZOOM_MIN) return false;
      return true;
    });
    if (!baseRadars.length) return [];
    if (repositionMode) return baseRadars;

    // 1. Con ruta activa: siempre mostrar los que están sobre/cerca de la ruta (<= 300 m)
    //    y si el usuario amplía a nivel de calle (zoom >= 14), mostrar también los cercanos en vista.
    //    Rompemuelles y semáforos ya fueron filtrados arriba para mostrarse solo con zoom >= 16.
    if (route?.polyline?.length) {
      const sampleStep = Math.max(1, Math.floor(route.polyline.length / 100));
      return baseRadars.filter((radar) => {
        const lat = Number(radar.latitude);
        const lng = Number(radar.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

        if (mapZoom >= 14) return true;
        for (let i = 0; i < route.polyline.length; i += sampleStep) {
          const [pLat, pLng] = route.polyline[i];
          if (haversineMeters(lat, lng, pLat, pLng) <= 300) return true;
        }
        return false;
      });
    }

    // 2. Sin ruta: ocultar todos los iconos al alejar el mapa (< 12) para mantenerlo limpio;
    //    rompemuelles y semáforos solo aparecen con zoom muy cercano (>= 16).
    if (mapZoom < 12) return [];

    if (gpsActive && userPosition) {
      return baseRadars.filter((radar) => {
        const lat = Number(radar.latitude);
        const lng = Number(radar.longitude);
        const dist = haversineMeters(userPosition.lat, userPosition.lng, lat, lng);
        return mapZoom >= 13 || dist <= 2500;
      });
    }

    // 3. Explorando el mapa sin ruta ni GPS: aparecen al ampliar (zoom >= 12; rompemuelles y semáforos >= 16)
    return baseRadars;
  }, [radars, filterType, showSpeedBumps, showTrafficLights, repositionMode, route, gpsActive, userPosition, mapZoom]);

  // Mostrar reportes comunitarios con la misma regla de zoom que peajes/cámaras (desaparecen al alejar < 12)
  const visibleTrafficIncidents = useMemo(() => {
    if (!showTrafficLayer || !trafficIncidents.length) return [];

    const byLayers = trafficIncidents.filter((inc) => {
      if (!showFloodedLayer && (inc.category === 'flooded_street' || inc.category === 'weather')) {
        return false;
      }
      if (!showWorksLayer && ['road_closed', 'construction', 'detour'].includes(inc.category)) {
        return false;
      }
      return true;
    });
    if (!byLayers.length) return [];
    if (repositionMode) return byLayers.filter((inc) => inc.source !== 'tomtom');

    // 1. Con ruta activa: si zoom >= 12 mostrar comunitarios + TomTom en ruta; al alejar (< 12) solo los que están sobre/cerca de la ruta
    if (route?.polyline?.length >= 2) {
      return byLayers.filter((inc) => {
        const dist = distanceToPolylineMeters(
          { lat: Number(inc.latitude), lng: Number(inc.longitude) },
          route.polyline
        );
        if (inc.source === 'tomtom') return dist <= 55;
        return mapZoom >= 12 || dist <= 300;
      });
    }

    // 2. Sin ruta pero con GPS activo: si zoom >= 12 mostrar comunitarios; al alejar (< 12) solo los cercanos (<= 2.5 km)
    if (gpsActive && userPosition) {
      return byLayers.filter((inc) => {
        const dist = haversineMeters(
          userPosition.lat,
          userPosition.lng,
          Number(inc.latitude),
          Number(inc.longitude)
        );
        if (inc.source === 'tomtom') return dist <= 2500;
        return mapZoom >= 12 || dist <= 2500;
      });
    }

    // 3. Explorando el mapa sin ruta ni GPS: comunitarios aparecen desde zoom >= 12 (igual que peajes y cámaras); TomTom desde zoom >= 15
    if (mapZoom < 12) return [];
    return byLayers.filter((inc) => inc.source !== 'tomtom' || mapZoom >= 15);
  }, [showTrafficLayer, trafficIncidents, showFloodedLayer, showWorksLayer, repositionMode, route, gpsActive, userPosition, mapZoom]);

  // Alerta inteligente de proximidad (< 500 m) solo sobre iconos visibles en el mapa
  const nearestRadar = useMemo(
    () => findNearestRadar(userPosition, visibleRadars),
    [userPosition, visibleRadars]
  );

  useEffect(() => () => roadLookupControllerRef.current?.abort(), []);

  // Consultar la vía según la posición GPS o el origen.
  useEffect(() => {
    const targetPos = userPosition || origin;
    if (!targetPos) {
      roadLookupControllerRef.current?.abort();
      lastRoadLookupRef.current = { lat: null, lng: null, at: 0 };
      setRoadSpeedInfo(null);
      return;
    }

    const now = Date.now();
    const prev = lastRoadLookupRef.current;
    const movedMeters =
      prev.lat !== null && prev.lng !== null
        ? haversineMeters(prev.lat, prev.lng, targetPos.lat, targetPos.lng)
        : Infinity;
    const elapsedMs = now - prev.at;

    if (prev.at > 0 && (elapsedMs < 2500 || (movedMeters < 45 && elapsedMs < 15000))) {
      return;
    }

    lastRoadLookupRef.current = { lat: targetPos.lat, lng: targetPos.lng, at: now };
    roadLookupControllerRef.current?.abort();
    const controller = new AbortController();
    roadLookupControllerRef.current = controller;

    fetchRoadSpeedLimit(targetPos.lat, targetPos.lng, controller.signal, {
      deviceId: getOrCreateDeviceId(),
      speedKmh: targetPos.speedKmh,
      heading: targetPos.heading,
      accuracy: targetPos.accuracy,
    })
      .then((info) => {
        if (!controller.signal.aborted && info) {
          setRoadSpeedInfo({ ...info, lookupPosition: targetPos });
          if (typeof info.wayId === 'number') {
            fetchPublishedSpeedLimit(info.wayId, controller.signal)
              .then((publishedLimit) => {
                if (!controller.signal.aborted && publishedLimit) {
                  setRoadSpeedInfo({ ...info, publishedLimit, lookupPosition: targetPos });
                }
              })
              .catch(() => {});
          }
        }
      })
      .catch(() => {
        // Silencioso: mantener el último límite válido si falla la consulta
      });

  }, [gpsActive, userPosition, origin]);

  const activeSpeedLimit = useMemo(() => {
    const position = userPosition || origin;
    if (position && speedCorrections.length > 0 && !roadSpeedInfo) {
      const nearCorrections = speedCorrections.filter(
        (c) => haversineMeters(position.lat, position.lng, c.lat, c.lng) <= 150
      );
      if (nearCorrections.some((c) => c.school && haversineMeters(position.lat, position.lng, c.lat, c.lng) <= 80)) {
        return 30;
      }
      const nearRoadCorrection = nearCorrections.find((c) => !c.school);
      if (nearRoadCorrection?.speedLimit) return nearRoadCorrection.speedLimit;
    }
    if (position && roadSpeedInfo) {
      const hasGeom = Array.isArray(roadSpeedInfo.geometry) && roadSpeedInfo.geometry.length >= 2;
      const distFromLookup = roadSpeedInfo.lookupPosition
        ? haversineMeters(
            position.lat,
            position.lng,
            roadSpeedInfo.lookupPosition.lat,
            roadSpeedInfo.lookupPosition.lng
          )
        : 0;
      const onCurrentWay = hasGeom
        ? distanceToPolylineMeters(position, roadSpeedInfo.geometry) <= 35
        : distFromLookup <= 220;

      if (onCurrentWay) {
        const corrections = speedCorrections.filter(
          (correction) =>
            (roadSpeedInfo.wayId != null && correction.wayId === roadSpeedInfo.wayId) ||
            (!correction.school &&
              haversineMeters(position.lat, position.lng, correction.lat, correction.lng) <= 120)
        );
        const localSchool = corrections.some(
          (correction) =>
            correction.school &&
            haversineMeters(position.lat, position.lng, correction.lat, correction.lng) <= 80
        );
        const reportedSchool = radars.some((radar) => {
          if (radar.type !== 'school_zone') return false;
          const lat = Number(radar.latitude);
          const lng = Number(radar.longitude);
          return (
            haversineMeters(position.lat, position.lng, lat, lng) <= 80 &&
            (!hasGeom || distanceToPolylineMeters({ lat, lng }, roadSpeedInfo.geometry) <= 35)
          );
        });
        if (localSchool || reportedSchool) return 30;

        const correction = corrections.find((item) => !item.school);
        return correction?.speedLimit ?? roadSpeedInfo.publishedLimit ?? roadSpeedInfo.speedLimit;
      }
    }
    const currentStepRoad = route?.steps?.[activeStepIdx]?.roadName;
    if (currentStepRoad) {
      return inferSpeedLimitFromRoad({ roadName: currentStepRoad });
    }
    // Mantener el último límite conocido si sigue siendo reciente en vez de caer bruscamente a 30
    if (roadSpeedInfo?.speedLimit) {
      return roadSpeedInfo.publishedLimit ?? roadSpeedInfo.speedLimit;
    }
    return 30;
  }, [userPosition, origin, roadSpeedInfo, speedCorrections, radars, route, activeStepIdx]);

  function saveSpeedCorrection(correction, previous) {
    const next = speedCorrections.filter((item) => item !== previous);
    if (correction) next.push(correction);
    localStorage.setItem(SPEED_CORRECTIONS_KEY, JSON.stringify(next));
    setSpeedCorrections(next);
    showToast(correction ? 'Límite guardado en este dispositivo' : 'Corrección retirada');
  }

  // Radar a <= 300 m delante del vehículo: solo avisar por voz/pantalla si el icono está visible en el mapa
  const upcomingRadar = useMemo(
    () => findUpcomingRadarOnPath(userPosition, visibleRadars, 300, route?.polyline),
    [userPosition, visibleRadars, route]
  );

  // Incidente o vía cerrada a <= 300 m delante del vehículo: solo si está visible (capa encendida)
  const upcomingTraffic = useMemo(
    () => findUpcomingTrafficOnPath(userPosition, visibleTrafficIncidents, 300, route?.polyline),
    [userPosition, visibleTrafficIncidents, route]
  );

  useEffect(() => {
    if (!upcomingRadar) {
      // Si el icono dejó de estar visible (se apagó la capa o se ocultó por zoom), quitar también el aviso en pantalla
      setActiveRadarAlert((prev) =>
        prev && visibleRadars.some((r) => r.id === prev.id) ? prev : null
      );
      // Si se alejó más de 350 m del último radar avisado, permitir nuevo aviso al regreso
      if (
        lastWarnedRadarRef.current !== null &&
        (!nearestRadar ||
          nearestRadar.id !== lastWarnedRadarRef.current ||
          nearestRadar.distanceMeters > 350)
      ) {
        lastWarnedRadarRef.current = null;
      }
      return;
    }

    if (lastWarnedRadarRef.current === upcomingRadar.id) {
      // Actualizar distancia en vivo mientras el aviso siga visible
      setActiveRadarAlert((prev) =>
        prev && prev.id === upcomingRadar.id ? upcomingRadar : prev
      );
      return;
    }

    lastWarnedRadarRef.current = upcomingRadar.id;
    setActiveRadarAlert(upcomingRadar);

    if (alertDismissTimerRef.current) {
      clearTimeout(alertDismissTimerRef.current);
    }
    alertDismissTimerRef.current = setTimeout(() => {
      setActiveRadarAlert(null);
      alertDismissTimerRef.current = null;
    }, 30000);

    if (navigator.vibrate) {
      navigator.vibrate([180, 90, 180]);
    }
    const isMinorVoiceType =
      upcomingRadar.type === 'speed_bump' || upcomingRadar.type === 'traffic_light';
    if (voiceAlerts && (!isMinorVoiceType || voiceMinorAlerts)) {
      const typePrefix =
        upcomingRadar.type === 'red_light_camera'
          ? 'Cámara de semáforo'
          : upcomingRadar.type === 'police_control'
            ? 'Control policial'
            : upcomingRadar.type === 'toll_booth'
              ? 'Peaje adelante'
              : upcomingRadar.type === 'speed_bump'
                ? 'Rompemuelles o bache adelante'
                : upcomingRadar.type === 'traffic_light'
                  ? 'Semáforo adelante'
                  : 'Radar de velocidad';
      const limitText = upcomingRadar.speed_limit_kmh
        ? ` Límite ${upcomingRadar.speed_limit_kmh} kilómetros por hora.`
        : '';
      speakSpanish(
        `Atención, ${typePrefix}: ${upcomingRadar.title} a ${upcomingRadar.distanceMeters} metros.${limitText}`,
        { interrupt: true }
      );
      notifyIfBackground(
        `⚠️ ${typePrefix} a ${upcomingRadar.distanceMeters} m`,
        `${upcomingRadar.title}${limitText}`,
        'radarperu-radar'
      );
    }
  }, [upcomingRadar, nearestRadar, voiceAlerts, voiceMinorAlerts]);

  useEffect(() => {
    return () => {
      if (alertDismissTimerRef.current) {
        clearTimeout(alertDismissTimerRef.current);
      }
      if (trafficDismissTimerRef.current) {
        clearTimeout(trafficDismissTimerRef.current);
      }
    };
  }, []);

  // Alerta de incidente de tráfico / vía cerrada solo si el icono está visible y pasa por la ruta (<= 300 m)
  useEffect(() => {
    if (!upcomingTraffic) {
      setActiveTrafficAlert((prev) => {
        if (!prev || !route?.polyline?.length) return null;
        const prevKey = prev.id || `${prev.latitude},${prev.longitude}`;
        const stillVisible = visibleTrafficIncidents.some(
          (inc) => (inc.id || `${inc.latitude},${inc.longitude}`) === prevKey
        );
        return stillVisible ? prev : null;
      });
      return;
    }

    const incKey = upcomingTraffic.id || `${upcomingTraffic.latitude},${upcomingTraffic.longitude}`;
    if (lastWarnedTrafficRef.current === incKey) {
      setActiveTrafficAlert((prev) => (prev && (prev.id || `${prev.latitude},${prev.longitude}`) === incKey ? upcomingTraffic : prev));
      return;
    }

    lastWarnedTrafficRef.current = incKey;
    setActiveTrafficAlert(upcomingTraffic);

    if (trafficDismissTimerRef.current) {
      clearTimeout(trafficDismissTimerRef.current);
    }
    trafficDismissTimerRef.current = setTimeout(() => {
      setActiveTrafficAlert(null);
      trafficDismissTimerRef.current = null;
    }, 30000);

    if (tripActive && voiceAlerts) {
      const catNames = {
        road_closed: 'Vía cerrada',
        accident: 'Accidente en la vía',
        construction: 'Obras en la pista',
        detour: 'Desvío en la ruta',
        broken_vehicle: 'Vehículo averiado',
        congestion: 'Congestión vehicular',
        weather: 'Clima adverso',
        flooded_street: 'Calle inundada',
      };
      const label = catNames[upcomingTraffic.category] || 'Alerta de tráfico';
      speakSpanish(
        `Atención, ${label} en tu ruta a ${upcomingTraffic.distanceMeters} metros.`,
        { interrupt: false }
      );
      notifyIfBackground(
        `🚧 ${label} a ${upcomingTraffic.distanceMeters} m`,
        upcomingTraffic.road_name || upcomingTraffic.description || 'Precaución en tu ruta',
        'radarperu-traffic'
      );
    }
  }, [upcomingTraffic, route, voiceAlerts]);

  // Aviso por voz/vibración al superar el límite permitido (cooldown 12s)
  useEffect(() => {
    if (!gpsActive || !userPosition || activeSpeedLimit <= 0) return;
    const speedKmh = userPosition.speedKmh ?? 0;
    if (speedKmh <= activeSpeedLimit) return;

    const now = Date.now();
    if (now - lastSpeedAlertAtRef.current < 12000) return;
    lastSpeedAlertAtRef.current = now;

    if (navigator.vibrate) {
      navigator.vibrate([250, 100, 250]);
    }
    if (voiceAlerts) {
      speakSpanish(
        `Exceso de velocidad. El límite permitido es ${activeSpeedLimit} kilómetros por hora.`
      );
      notifyIfBackground(
        `🚨 Exceso de velocidad (${speedKmh} km/h)`,
        `Reduce la velocidad al límite permitido de ${activeSpeedLimit} km/h.`,
        'radarperu-speed'
      );
    }
  }, [gpsActive, userPosition, activeSpeedLimit, voiceAlerts]);

  // Reiniciar distancia mínima registrada al cambiar de paso o de ruta
  useEffect(() => {
    minDistToStepRef.current = Infinity;
  }, [activeStepIdx, route]);

  // Distancia en vivo desde la posición exacta del auto hasta la próxima maniobra
  const liveNextStep = useMemo(() => {
    const step = route?.steps?.[activeStepIdx];
    if (!step) return null;
    if (gpsActive && userPosition && step.location) {
      const liveDist = Math.round(
        haversineMeters(
          userPosition.lat,
          userPosition.lng,
          step.location[0],
          step.location[1]
        )
      );
      return { ...step, distanceMeters: liveDist };
    }
    return step;
  }, [route, activeStepIdx, gpsActive, userPosition]);

  // Avisos de voz sincronizados a la distancia REAL hasta la maniobra (solo cuando el viaje ha iniciado)
  useEffect(() => {
    if (!tripActive || !gpsActive || !voiceAlerts || !userPosition || !route?.steps?.length) return;
    const step = route.steps[activeStepIdx];
    if (!step?.location || step.maneuverType === 'depart') return;

    const dist = haversineMeters(
      userPosition.lat,
      userPosition.lng,
      step.location[0],
      step.location[1]
    );
    const speedKmh = userPosition.speedKmh ?? 0;
    const nowThreshold = speedKmh >= 50 ? 55 : 40;
    const routeSignature = `${route.distanceKm}-${route.durationMin}-${route.steps.length}`;

    if (step.maneuverType === 'arrive') {
      if (dist <= 35) {
        const arriveKey = `${routeSignature}:${activeStepIdx}:arrive`;
        if (lastSpokenApproachRef.current !== arriveKey) {
          lastSpokenApproachRef.current = arriveKey;
          speakSpanish(formatApproachVoice(step, dist, 'arrive'), { interrupt: true });
        }
      }
      return;
    }

    if (dist <= nowThreshold) {
      const nowKey = `${routeSignature}:${activeStepIdx}:now`;
      if (lastSpokenApproachRef.current !== nowKey) {
        lastSpokenApproachRef.current = nowKey;
        speakSpanish(formatApproachVoice(step, dist, 'now'), { interrupt: true });
      }
    } else if (dist >= 140 && dist <= 260) {
      const preKey = `${routeSignature}:${activeStepIdx}:pre`;
      if (lastSpokenApproachRef.current !== preKey) {
        lastSpokenApproachRef.current = preKey;
        speakSpanish(formatApproachVoice(step, dist, 'pre'));
      }
    }
  }, [tripActive, gpsActive, voiceAlerts, userPosition, route, activeStepIdx]);

  // Avance secuencial exacto de indicaciones cuando el auto llega o pasa cada maniobra
  useEffect(() => {
    if (!gpsActive || !userPosition || !route?.steps?.length) return;
    const currentStep = route.steps[activeStepIdx];
    if (currentStep?.location) {
      const d = haversineMeters(
        userPosition.lat,
        userPosition.lng,
        currentStep.location[0],
        currentStep.location[1]
      );
      if (d < minDistToStepRef.current) {
        minDistToStepRef.current = d;
      }
    }
    setActiveStepIdx((prev) =>
      findClosestStepIndex(userPosition, route.steps, prev, minDistToStepRef.current)
    );
  }, [gpsActive, userPosition, route, activeStepIdx]);

  // Mantener la pantalla del celular encendida (Wake Lock) mientras el GPS está activo
  useEffect(() => {
    if (!gpsActive || !('wakeLock' in navigator)) {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const acquireWakeLock = async () => {
      try {
        if (document.visibilityState === 'visible' && !cancelled) {
          wakeLockRef.current = await navigator.wakeLock.request('screen');
        }
      } catch {
        // Ignorar si el navegador/ahorro de batería rechaza WakeLock
      }
    };

    acquireWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && gpsActive) {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [gpsActive]);

  // Orientar el mapa automáticamente según el rumbo del GPS con umbral anti-saltos
  useEffect(() => {
    if (
      autoRotateGps &&
      gpsActive &&
      typeof userPosition?.heading === 'number' &&
      !Number.isNaN(userPosition.heading) &&
      (userPosition.speedKmh ?? 0) >= 5
    ) {
      const nextBearing = Math.round(-userPosition.heading);
      setBearing((prev) =>
        angleDifferenceDeg(-prev, userPosition.heading) >= 6 ? nextBearing : prev
      );
    }
  }, [autoRotateGps, gpsActive, userPosition]);

  // Activar Modo Conducción automáticamente al superar 10 km/h
  useEffect(() => {
    if (!gpsActive) {
      setDrivingMode(false);
      drivingDismissedRef.current = false;
      return;
    }

    const speedKmh = userPosition?.speedKmh ?? 0;
    if (speedKmh >= 10 && !drivingMode && !drivingDismissedRef.current) {
      setDrivingMode(true);
      setVoiceAlerts(true);
      setFollowGps(true);
      setAutoRotateGps(true);
      setMenuOpen(false);
      setMobileSheetOpen(false);
      showToast('Modo Conducción activado automáticamente');
    }
  }, [gpsActive, userPosition, drivingMode, showToast]);

  const lastGpsUpdateAtRef = useRef(0);
  const lastAppGpsSyncRef = useRef({ at: 0, lat: null, lng: null, wasSpeeding: false });
  const activeSpeedLimitRef = useRef(0);
  activeSpeedLimitRef.current = activeSpeedLimit;

  const processGpsReading = useCallback(
    ({ lat, lng, accuracy = 25, speedMs = 0, rawHeading = null }) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const now = Date.now();
      const prev = lastGpsPointRef.current;

      // Descartar lecturas muy imprecisas (> 65 m) si ya tenemos posición previa
      if (prev && accuracy > 65) {
        return;
      }

      // Evitar doble actualización por segundo si llegan lecturas del WebView y servicio nativo a la vez
      if (prev && now - lastGpsUpdateAtRef.current < 900) {
        return;
      }

      const movedMeters = prev ? haversineMeters(prev.lat, prev.lng, lat, lng) : Infinity;
      const speedKmh = speedMs && speedMs > 0 ? Math.round(speedMs * 3.6) : 0;

      // Evitar temblor del punto azul cuando está detenido
      if (prev && movedMeters < 4 && speedKmh < 2) {
        return;
      }
      lastGpsUpdateAtRef.current = now;

      // Si el dispositivo no reporta heading, calcularlo por desplazamiento real (>= 6 m)
      let heading =
        typeof rawHeading === 'number' && !Number.isNaN(rawHeading) ? rawHeading : null;
      if (heading === null && prev && movedMeters >= 6) {
        heading = bearingDegrees(prev.lat, prev.lng, lat, lng);
      } else if (heading === null && prev) {
        heading = prev.heading;
      }

      const coords = {
        lat,
        lng,
        accuracy,
        heading,
        speedKmh,
        label: 'Mi ubicación GPS',
      };
      lastGpsPointRef.current = coords;

      // 1. Publicar de inmediato al store aislado: actualiza SOLO el velocímetro y el auto en el mapa (0 re-render de App.jsx)
      publishGpsPosition(coords);

      // 2. Sincronizar estado global de App.jsx solo cuando hay cambio significativo (primera lectura, >= 18 m,
      //    cruce de límite de velocidad, o cada 3.5 s en marcha / 6 s detenido) para evitar re-renderizar toda la app cada segundo.
      const sync = lastAppGpsSyncRef.current;
      const limitNow = activeSpeedLimitRef.current || 0;
      const isSpeedingNow = limitNow > 0 && speedKmh > limitNow;
      const distFromSync =
        sync.lat !== null && sync.lng !== null
          ? haversineMeters(sync.lat, sync.lng, lat, lng)
          : Infinity;
      const minIntervalMs = speedKmh >= 3 ? 3500 : 6000;
      const shouldSyncApp =
        sync.at === 0 ||
        distFromSync >= 18 ||
        (isSpeedingNow && !sync.wasSpeeding) ||
        now - sync.at >= minIntervalMs;

      if (shouldSyncApp) {
        lastAppGpsSyncRef.current = { at: now, lat, lng, wasSpeeding: isSpeedingNow };
        setUserPosition(coords);
      }
      if (!origin) {
        setOrigin(coords);
        setOriginQuery('Mi ubicación GPS');
      }
    },
    [origin]
  );

  const handleNativeBgLocation = useCallback(
    (loc) => {
      if (!loc) return;
      processGpsReading({
        lat: Number(loc.lat),
        lng: Number(loc.lng),
        accuracy: Number(loc.accuracy ?? 25),
        speedMs: Number(loc.speed ?? 0),
        rawHeading: typeof loc.heading === 'number' ? loc.heading : null,
      });
    },
    [processGpsReading]
  );

  const nativeGpsActiveRef = useRef(false);
  const nativeRetryAttemptedRef = useRef(false);

  const stopWebViewGpsWatch = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const promoteToNativeFusedGps = useCallback(() => {
    if (!window.Capacitor?.isNativePlatform?.()) return;
    startBackgroundSession({
      subtitle: 'GPS y alertas de radar activos',
      onNativeLocation: handleNativeBgLocation,
    }).then((started) => {
      if (started) {
        nativeGpsActiveRef.current = true;
        // Apagar el watchPosition duplicado del WebView: usar SOLO FusedLocationProvider nativo
        stopWebViewGpsWatch();
      }
    });
  }, [handleNativeBgLocation, stopWebViewGpsWatch]);

  const startGpsWatch = useCallback(() => {
    if (!('geolocation' in navigator)) {
      showToast('Este dispositivo no soporta geolocalización GPS');
      return false;
    }

    unlockVoiceGuidance();
    setGpsActive(true);
    setFollowGps(true);

    if (nativeGpsActiveRef.current || watchIdRef.current !== null) {
      return true;
    }

    const isNativeApk = Boolean(window.Capacitor?.isNativePlatform?.());
    if (isNativeApk) {
      nativeRetryAttemptedRef.current = false;
      startBackgroundSession({
        subtitle: 'GPS y alertas de radar activos',
        onNativeLocation: handleNativeBgLocation,
      }).then((started) => {
        if (started) {
          nativeGpsActiveRef.current = true;
          stopWebViewGpsWatch();
        }
      });
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        // Si en APK el permiso recién se concedió, pasar de inmediato a FusedLocationProvider y apagar WebView GPS
        if (isNativeApk && !nativeGpsActiveRef.current && !nativeRetryAttemptedRef.current) {
          nativeRetryAttemptedRef.current = true;
          promoteToNativeFusedGps();
        }
        processGpsReading({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? 999,
          speedMs: pos.coords.speed ?? 0,
          rawHeading:
            typeof pos.coords.heading === 'number' && !Number.isNaN(pos.coords.heading)
              ? pos.coords.heading
              : null,
        });
      },
      (err) => {
        if (nativeGpsActiveRef.current) return;
        setGpsActive(false);
        setTripActive(false);
        showToast(`Error GPS: ${err.message}`);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 10000,
      }
    );
    return true;
  }, [handleNativeBgLocation, processGpsReading, promoteToNativeFusedGps, showToast, stopWebViewGpsWatch]);

  // Activar GPS y centrar el mapa automáticamente al abrir el APK o la web
  const autoGpsStartedRef = useRef(false);
  const pendingWebInitialCenterRef = useRef(false);
  useEffect(() => {
    if (autoGpsStartedRef.current) return;
    autoGpsStartedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const hasSharedTarget = Boolean(
      (params.get('lat') && params.get('lng')) ||
        params.get('share_url') ||
        params.get('share_text') ||
        params.get('link') ||
        params.get('url') ||
        params.get('q')
    );
    const isDesktopWeb =
      !window.Capacitor?.isNativePlatform?.() && window.innerWidth >= 821;
    if (startGpsWatch()) {
      startBackgroundSession({
        subtitle: 'GPS y alertas de radar activos',
        onNativeLocation: handleNativeBgLocation,
      });
      if (hasSharedTarget) {
        setFollowGps(false);
      } else {
        setFollowGps(true);
        setRecenterGpsKey((k) => k + 1);
        if (isDesktopWeb) {
          pendingWebInitialCenterRef.current = true;
          // En PC/Web al recargar (F5), pedir también lectura inmediata por Wi-Fi/caché del navegador
          if ('geolocation' in navigator) {
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                processGpsReading({
                  lat: pos.coords.latitude,
                  lng: pos.coords.longitude,
                  accuracy: pos.coords.accuracy ?? 100,
                  speedMs: pos.coords.speed ?? 0,
                  rawHeading:
                    typeof pos.coords.heading === 'number' && !Number.isNaN(pos.coords.heading)
                      ? pos.coords.heading
                      : null,
                });
              },
              () => {},
              { enableHighAccuracy: false, maximumAge: 60000, timeout: 8000 }
            );
          }
        }
      }
    }
  }, [startGpsWatch, handleNativeBgLocation, processGpsReading]);

  // Solo en PC/Web: al recibir la primera coordenada GPS tras cargar/recargar, centrar como si se hiciera clic en "Centrar GPS"
  useEffect(() => {
    if (!pendingWebInitialCenterRef.current || !gpsActive || !userPosition) return;
    pendingWebInitialCenterRef.current = false;
    setFollowGps(true);
    const t = setTimeout(() => {
      setRecenterGpsKey((k) => k + 1);
    }, 250);
    return () => clearTimeout(t);
  }, [gpsActive, userPosition]);

  const toggleGps = () => {
    if (gpsActive) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      nativeGpsActiveRef.current = false;
      stopBackgroundSession();
      setGpsActive(false);
      setTripActive(false);
      showToast('Navegación GPS pausada');
      return;
    }

    if (startGpsWatch()) {
      startBackgroundSession({
        subtitle: 'GPS y alertas de radar activos',
        onNativeLocation: handleNativeBgLocation,
        onStop: () => {
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
          stopBackgroundSession();
          setGpsActive(false);
          setTripActive(false);
        },
      });
    }
  };

  const handleCenterGps = () => {
    if (!gpsActive) {
      if (startGpsWatch()) {
        startBackgroundSession({
          subtitle: 'GPS y alertas de radar activos',
          onNativeLocation: handleNativeBgLocation,
        });
      }
      return;
    }
    setFollowGps(true);
    setRecenterGpsKey((k) => k + 1);
  };

  const clearGpsHoldTimer = () => {
    if (gpsHoldTimerRef.current !== null) {
      clearTimeout(gpsHoldTimerRef.current);
      gpsHoldTimerRef.current = null;
    }
    setGpsHoldActive(false);
  };

  const handleGpsBtnPointerDown = () => {
    gpsHoldFiredRef.current = false;
    if (!gpsActive) return;
    clearGpsHoldTimer();
    setGpsHoldActive(true);
    gpsHoldTimerRef.current = setTimeout(() => {
      gpsHoldTimerRef.current = null;
      gpsHoldFiredRef.current = true;
      setGpsHoldActive(false);
      if (navigator.vibrate) navigator.vibrate(120);
      toggleGps();
      setFabMenuOpen(false);
    }, 3000);
  };

  useEffect(() => {
    return () => {
      if (gpsHoldTimerRef.current !== null) {
        clearTimeout(gpsHoldTimerRef.current);
      }
    };
  }, []);

  const handleStartTrip = () => {
    if (!route) return;
    if (!startGpsWatch()) return;
    startBackgroundSession({
      subtitle: destination?.label
        ? `En ruta hacia ${destination.label}`
        : 'Viaje en curso • Alertas activas',
      onNativeLocation: handleNativeBgLocation,
      onStop: () => {
        stopBackgroundSession();
        setTripActive(false);
      },
    });
    tripTraceRef.current = {
      points: userPosition ? [[userPosition.lat, userPosition.lng]] : [],
      startedAt: Date.now(),
      origin: userPosition || origin,
      dest: destination,
      saved: false,
    };
    drivingDismissedRef.current = false;
    setTripActive(true);
    setDrivingMode(true);
    setFollowGps(true);
    setAutoRotateGps(true);
    setVoiceAlerts(true);
    setMenuOpen(false);
    setMobileSheetOpen(false);
    // Alinear el mapa inmediatamente al sentido del primer tramo de la ruta (igual en APK y navegador)
    if (Array.isArray(route.polyline) && route.polyline.length >= 2) {
      const [aLat, aLng] = route.polyline[0];
      const [bLat, bLng] = route.polyline[1];
      const initHeading = bearingDegrees(aLat, aLng, bLat, bLng);
      if (Number.isFinite(initHeading)) {
        setBearing(Math.round(-initHeading));
      }
    }
    setTimeout(() => {
      setRecenterGpsKey((k) => k + 1);
    }, 180);
    showToast('Modo Conducción manos libres activado — ¡Buen camino!');
    const firstStep = route.steps?.[activeStepIdx];
    const intro = firstStep ? formatStepForVoice(firstStep) : '';
    speakSpanish(`Viaje iniciado. ${intro}`, { interrupt: true });
  };

  const handleStopTrip = () => {
    setTripActive(false);
    setDrivingMode(false);
    showToast('Viaje en pausa');
  };

  // Actualizar estado en pantalla bloqueada y notificación nativa mientras el GPS está activo
  useEffect(() => {
    if (!gpsActive) return;
    const spd = userPosition?.speedKmh ?? 0;
    const lim = activeSpeedLimit > 0 ? ` • Máx ${activeSpeedLimit} km/h` : '';
    const nextStep = tripActive && route?.steps?.[activeStepIdx];
    const turnHint = nextStep?.instruction ? ` • ${nextStep.instruction}` : '';
    const suffix = !turnHint && tripActive && destination?.label ? ` • ${destination.label}` : '';
    updateBackgroundStatus(`${spd} km/h${lim}${turnHint}${suffix}`);
  }, [gpsActive, tripActive, userPosition?.speedKmh, activeSpeedLimit, route, activeStepIdx, destination?.label]);

  useEffect(() => {
    return () => {
      nativeGpsActiveRef.current = false;
      stopBackgroundSession();
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const resolveCurrentOrigin = useCallback(async () => {
    if (userPosition) {
      return { ...userPosition, label: userPosition.label || 'Mi ubicación actual' };
    }
    const gpsRes = await requestGpsPermission();
    if (gpsRes.coords) {
      const current = { ...gpsRes.coords, label: 'Mi ubicación actual' };
      publishGpsPosition(current);
      setUserPosition(current);
      setPermStatuses((prev) => ({ ...prev, gps: 'granted' }));
      return current;
    }
    showToast('No se pudo obtener tu GPS; usando Centro de Lima');
    return LIMA_CENTER;
  }, [userPosition, showToast]);

  const calculateRoute = useCallback(
    async (customOrigin, customDest, options = {}) => {
      const { preserveFollow = false, modeOverride = null } = options;
      const requestId = ++routeRequestRef.current;
      const activeMode = modeOverride || travelMode;
      unlockVoiceGuidance();
      const hasTypedOrigin = Boolean(originQuery.trim()) && Boolean(origin);
      const start = customOrigin || (hasTypedOrigin ? origin : await resolveCurrentOrigin());
      if (requestId !== routeRequestRef.current) return;
      const end = customDest || destination;
      if (!end) {
        setRouteError('Selecciona un punto de llegada para trazar la ruta.');
        return;
      }

      setRouteError('');
      try {
        const computed = await fetchDrivingRoute(start, end, {
          blockedIncidents: trafficIncidents,
          learnedCells,
          travelMode: activeMode,
          userEmail: gmailAccount?.email || '',
        });
        if (requestId !== routeRequestRef.current) return;
        setOrigin(start);
        if (!originQuery.trim() || !customOrigin) {
          setOriginQuery(start.label || 'Mi ubicación actual');
        }
        setDestination(end);
        setRoute(computed);
        setRouteAlternatives(computed.alternatives || [computed]);
        setSelectedRouteIdx(0);
        setActiveStepIdx(0);
        routeProgressIdxRef.current = 0;
        lastSpokenStepRef.current = '';
        lastSpokenApproachRef.current = '';
        if (!preserveFollow) {
          setFollowGps(false);
        }
        setMobileSheetOpen(false);
        setTimeline(addVisitToTimeline({ label: end.label || 'Destino', lat: end.lat, lng: end.lng }));
        if (!preserveFollow) {
          if (computed.blockedHits?.length > 0) {
            const firstHit = computed.blockedHits[0];
            const detail = firstHit.description || firstHit.road_name || 'sin paso';
            showToast(`⛔ Alerta: vía cerrada en tu ruta (${detail})`);
            if (tripActive && voiceAlerts) {
              speakSpanish(`Atención, hay una vía cerrada en tu ruta: ${detail}.`, {
                interrupt: true,
              });
            }
          } else {
            showToast(
              computed.avoidedClosedStreet
                ? `Ruta por vías alternas (evitando vía cerrada): ${computed.distanceKm} km`
                : `Ruta lista: ${computed.distanceKm} km (${formatDuration(computed.durationMin)})`
            );
          }
        }

        saveRoute({
          origin_label: start.label || 'Mi ubicación actual',
          origin_lat: start.lat,
          origin_lng: start.lng,
          dest_label: end.label || 'Punto de llegada',
          dest_lat: end.lat,
          dest_lng: end.lng,
          distance_km: computed.distanceKm,
          duration_min: computed.durationMin,
        }).catch(() => {});
      } catch (err) {
        if (requestId === routeRequestRef.current) setRouteError(err.message);
      } finally {
        reroutingRef.current = false;
      }
    },
    [origin, destination, originQuery, trafficIncidents, learnedCells, travelMode, gmailAccount?.email, resolveCurrentOrigin, showToast]
  );

  const resetDirections = () => {
    routeRequestRef.current += 1;
    setRoute(null);
    setRouteAlternatives([]);
    setSelectedRouteIdx(0);
    setActiveStepIdx(0);
    setTripActive(false);
    setRouteError('');
    setCalculatingDirections(false);
    routeProgressIdxRef.current = 0;
  };

  const handleGetDirections = async () => {
    if (!destination || calculatingDirections) return;
    setCalculatingDirections(true);
    const requestId = routeRequestRef.current + 1;
    try {
      await calculateRoute(originQuery.trim() && origin ? origin : null, destination);
    } finally {
      if (requestId === routeRequestRef.current) setCalculatingDirections(false);
    }
  };

  const handleChangeTravelMode = (mode) => {
    if (mode === travelMode) return;
    setTravelMode(mode);
    if (tripActive && destination) {
      calculateRoute(originQuery.trim() && origin ? origin : null, destination, {
        modeOverride: mode,
      });
    } else {
      resetDirections();
      if (destination) setPreviewPlace({ ...destination });
    }
  };

  const handleSelectRouteAlternative = (idx) => {
    const chosen = routeAlternatives[idx];
    if (!chosen) return;
    setSelectedRouteIdx(idx);
    setRoute(chosen);
    setActiveStepIdx(0);
    routeProgressIdxRef.current = 0;
    lastSpokenStepRef.current = '';
    lastSpokenApproachRef.current = '';
    showToast(`Ruta ${idx + 1}: ${formatDuration(chosen.durationMin)} (${chosen.distanceKm} km)`);
  };

  // Recálculo en vivo de distancia restante, minutos y hora de llegada (ETA) mientras avanzas
  const liveDisplayRoute = useMemo(() => {
    if (!route) return null;
    if (route.polyline?.length >= 2 && gpsActive && userPosition) {
      const { remainingPolyline, nextIdx } = sliceRemainingPolyline(
        userPosition,
        route.polyline,
        routeProgressIdxRef.current
      );
      routeProgressIdxRef.current = nextIdx;
      const remainingMeters = computePolylineLengthMeters(remainingPolyline);
      const remainingKm = Number((remainingMeters / 1000).toFixed(2));
      const ratio =
        route.distanceKm > 0.05 ? Math.min(1, remainingKm / route.distanceKm) : 0;
      const remainingMin =
        remainingKm <= 0.05 ? 1 : Math.max(1, Math.round(route.durationMin * ratio));

      const shiftedSections = (route.trafficSections || [])
        .map((sec) => ({
          ...sec,
          start: Math.max(0, sec.start - nextIdx),
          end: Math.min(remainingPolyline.length - 1, sec.end - nextIdx),
        }))
        .filter((sec) => sec.end > sec.start);

      return {
        ...route,
        polyline: remainingPolyline,
        trafficSections: shiftedSections,
        distanceKm: remainingKm,
        durationMin: remainingMin,
        etaText: computeEtaText(remainingMin),
      };
    }
    return {
      ...route,
      etaText: computeEtaText(route.durationMin),
    };
  }, [route, gpsActive, userPosition, etaClockTick]);

  // Actualizar reloj de llegada cada 30 s y refrescar tráfico TomTom en vivo cada 90 s en viaje
  useEffect(() => {
    if (!route) return undefined;
    const clockTimer = setInterval(() => setEtaClockTick((t) => t + 1), 30000);
    return () => clearInterval(clockTimer);
  }, [route]);

  useEffect(() => {
    if (!tripActive || !gpsActive || !destination) return undefined;
    const trafficTimer = setInterval(() => {
      const curPos = lastGpsPointRef.current;
      if (curPos && !reroutingRef.current) {
        reroutingRef.current = true;
        calculateRoute(curPos, destination, { preserveFollow: true });
      }
    }, 180000);
    return () => clearInterval(trafficTimer);
  }, [tripActive, gpsActive, destination, calculateRoute]);

  const trySaveLearnedTripTrace = useCallback(
    (forceCheck = false) => {
      const trace = tripTraceRef.current;
      const curPos = getGpsPosition() || userPosition;
      if (!trace || trace.saved || !destination || !curPos) return;

      const pts = trace.points || [];
      if (pts.length < 3) return;
      const totalMeters = computePolylineLengthMeters(pts);
      if (totalMeters < 350) return;

      const distToDest = haversineMeters(
        curPos.lat,
        curPos.lng,
        destination.lat,
        destination.lng
      );
      const plannedMeters = (Number(route?.distanceKm) || 0) * 1000;
      const coveredMostOfRoute = plannedMeters > 0 && totalMeters >= plannedMeters * 0.7;

      if (!forceCheck && distToDest > 140) return;
      if (forceCheck && distToDest > 250 && !coveredMostOfRoute) return;

      trace.saved = true;
      const sampleIndices = [0.25, 0.5, 0.75]
        .map((ratio) => Math.min(pts.length - 1, Math.max(1, Math.floor(pts.length * ratio))))
        .filter((v, i, arr) => arr.indexOf(v) === i);
      const waypoints = sampleIndices.map((idx) => ({
        lat: pts[idx][0],
        lng: pts[idx][1],
      }));
      const elapsedMin = Math.max(
        1,
        Math.round((Date.now() - (trace.startedAt || Date.now())) / 60000)
      );

      saveLearnedRoute({
        email: gmailAccount?.email || null,
        origin_lat: trace.origin.lat,
        origin_lng: trace.origin.lng,
        dest_lat: destination.lat,
        dest_lng: destination.lng,
        waypoints,
        distance_km: Number((totalMeters / 1000).toFixed(2)),
        duration_min: elapsedMin,
      })
        .then((res) => {
          showToast(res?.message || '⭐ Ruta habitual aprendida para próximos viajes');
        })
        .catch(() => {
          trace.saved = false;
        });
    },
    [userPosition, destination, route?.distanceKm, gmailAccount?.email, showToast]
  );

  // Algoritmo de aprendizaje: graba el recorrido real del conductor y guarda su ruta preferida al llegar
  useEffect(() => {
    if (!tripActive || !gpsActive || !userPosition || !destination) return;
    if ((userPosition.accuracy ?? 25) > 65) return;

    const trace = tripTraceRef.current;
    if (!trace.origin) {
      trace.origin = { lat: userPosition.lat, lng: userPosition.lng };
      trace.dest = destination;
      trace.startedAt = Date.now();
    }

    const pts = trace.points;
    const lastPt = pts[pts.length - 1];
    const moved = lastPt
      ? haversineMeters(lastPt[0], lastPt[1], userPosition.lat, userPosition.lng)
      : Infinity;

    if (moved >= 35) {
      pts.push([userPosition.lat, userPosition.lng]);
    }

    trySaveLearnedTripTrace(false);
  }, [tripActive, gpsActive, userPosition, destination, trySaveLearnedTripTrace]);

  // Al llegar al destino: finaliza el viaje automáticamente y solicita calificación de 1 a 5 estrellas
  useEffect(() => {
    if (!tripActive || !gpsActive || !userPosition || !destination) return;
    if ((userPosition.accuracy ?? 25) > 65) return;

    const distToDest = haversineMeters(
      userPosition.lat,
      userPosition.lng,
      destination.lat,
      destination.lng
    );
    const currentStep = route?.steps?.[activeStepIdx];
    const isFinalStep =
      currentStep?.maneuverType === 'arrive' ||
      (route?.steps?.length > 0 && activeStepIdx >= route.steps.length - 1);
    const arrivalThreshold = isFinalStep ? 80 : 55;

    const startedAt = tripTraceRef.current.startedAt || 0;
    const elapsedMs = Date.now() - startedAt;
    if (distToDest > arrivalThreshold) return;
    if (!isFinalStep && elapsedMs < 10000 && tripTraceRef.current.points.length < 2) return;

    const arrivalKey = `${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}:${startedAt}`;
    if (arrivalPromptedKeyRef.current === arrivalKey) return;
    arrivalPromptedKeyRef.current = arrivalKey;

    trySaveLearnedTripTrace(true);
    setQuickReportOpen(false);
    setTripActive(false);
    setDrivingMode(false);
    setAutoRotateGps(false);
    setTripRatingModal({
      destinationLabel: destination.label || destQuery || 'Tu destino',
      distanceKm: route?.distanceKm || 0,
      travelMode,
      rating: 5,
      comment: '',
    });

    if (voiceAlerts) {
      speakSpanish('Has llegado a tu destino. Viaje finalizado. Califica tu experiencia.', {
        interrupt: true,
      });
    }
  }, [
    tripActive,
    gpsActive,
    userPosition,
    destination,
    destQuery,
    route,
    activeStepIdx,
    travelMode,
    voiceAlerts,
  ]);

  const finishTripAndReset = useCallback(() => {
    setTripRatingModal(null);
    setTripActive(false);
    setDrivingMode(false);
    setRoute(null);
    setRouteAlternatives([]);
    setSelectedRouteIdx(0);
    setDestination(null);
    setDestQuery('');
    setActiveStepIdx(0);
    routeProgressIdxRef.current = 0;
    setFollowGps(true);
    setTimeout(() => {
      setRecenterGpsKey((k) => k + 1);
    }, 180);
  }, []);

  const handleSubmitTripRating = async (e) => {
    e.preventDefault();
    if (!tripRatingModal || submittingRating) return;
    setSubmittingRating(true);
    try {
      await submitTripRating({
        device_id: getOrCreateDeviceId(),
        email: gmailAccount?.email || null,
        rating: tripRatingModal.rating,
        comment: tripRatingModal.comment.trim() || null,
        destination_label: tripRatingModal.destinationLabel,
        distance_km: tripRatingModal.distanceKm,
        travel_mode: tripRatingModal.travelMode,
      });
      showToast(`¡Gracias por tus ${tripRatingModal.rating} ★! Viaje finalizado.`);
    } catch {
      showToast('Viaje finalizado. ¡Gracias por usar Radar Perú!');
    } finally {
      setSubmittingRating(false);
      finishTripAndReset();
    }
  };

  // Recálculo automático solo en movimiento real (>= 8 km/h) y desvío sostenido (> 75 m en 2 lecturas seguidas)
  useEffect(() => {
    if (!tripActive || !gpsActive || !userPosition || !route?.polyline?.length || !destination) {
      offRouteCountRef.current = 0;
      return;
    }
    if ((userPosition.accuracy ?? 20) > 40) return;
    if (reroutingRef.current) return;

    // Nunca recalcular por desvío si el vehículo está detenido o maniobrando lento (< 8 km/h)
    if ((userPosition.speedKmh ?? 0) < 8) {
      offRouteCountRef.current = 0;
      return;
    }

    const deviation = distanceToPolylineMeters(userPosition, route.polyline);
    if (deviation <= 75) {
      offRouteCountRef.current = 0;
      return;
    }

    offRouteCountRef.current += 1;
    if (offRouteCountRef.current < 2) return;

    const now = Date.now();
    if (now - lastRerouteAtRef.current < 18000) return;

    offRouteCountRef.current = 0;
    lastRerouteAtRef.current = now;
    reroutingRef.current = true;
    showToast('Desvío detectado, recalculando ruta...');
    if (voiceAlerts) {
      speakSpanish('Desvío detectado. Recalculando ruta.', { interrupt: true });
    }
    calculateRoute(userPosition, destination, { preserveFollow: true });
  }, [tripActive, gpsActive, userPosition, route, destination, voiceAlerts, calculateRoute, showToast]);

  // Combina sitios guardados (Casa, Trabajo, Favoritos), cronología sincronizada por Gmail y búsquedas recientes
  const getSyncedSuggestions = useCallback(
    (filterText = '') => {
      const q = filterText
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();

      const combined = [];
      const seen = new Set();

      const pushUnique = (item) => {
        if (!item || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
        const key = `${item.lat.toFixed(4)}|${item.lng.toFixed(4)}`;
        if (seen.has(key)) return;
        seen.add(key);
        combined.push(item);
      };

      for (const p of savedPlaces || []) {
        if (p.lat !== null && p.lng !== null) {
          pushUnique({
            id: `saved-${p.id}`,
            label: p.name || p.label,
            lat: Number(p.lat),
            lng: Number(p.lng),
            note: 'Sitio guardado (Gmail)',
          });
        }
      }

      for (const t of timeline || []) {
        pushUnique({
          id: `tl-${t.id}`,
          label: t.label,
          lat: Number(t.lat),
          lng: Number(t.lng),
          note: 'Reciente (sincronizado)',
        });
      }

      for (const r of loadRecentPlaces()) {
        pushUnique(r);
      }

      if (!q) return combined.slice(0, 8);

      return combined
        .filter((item) => {
          const norm = String(item.label || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
          return norm.includes(q);
        })
        .slice(0, 5);
    },
    [savedPlaces, timeline]
  );

  const runSearch = useCallback(
    async (target, query, { explicit = false } = {}) => {
      const q = query.trim();
      if (q.length < 3) return;

      const localMatches = getSyncedSuggestions(q);
      searchSeqRef.current += 1;
      const seq = searchSeqRef.current;
      setSearchingTarget(target);
      setSearchNote('');
      if (explicit) setRouteError('');

      try {
        if (isExternalMapLink(q)) {
          const resolved = await resolveExternalMapLink(q);
          if (seq !== searchSeqRef.current) return;
          const place = {
            lat: resolved.lat,
            lng: resolved.lng,
            label: resolved.label,
            note: resolved.provider === 'waze' ? 'Enlace de Waze' : 'Enlace de Google Maps',
          };
          if (target === 'origin') {
            setOriginResults([place]);
          } else {
            setDestResults([place]);
          }
          return [place];
        }

        const remote = await searchPlacesPeru(q, searchBiasRef.current);
        if (seq !== searchSeqRef.current) return; // llegó una búsqueda más nueva

        // Mantener arriba los sitios guardados/sincronizados que coincidan con lo escrito
        const seenCoords = new Set(
          localMatches.map((m) => `${m.lat.toFixed(4)}|${m.lng.toFixed(4)}`)
        );
        const places = [
          ...localMatches,
          ...remote.filter(
            (r) => !seenCoords.has(`${Number(r.lat).toFixed(4)}|${Number(r.lng).toFixed(4)}`)
          ),
        ].slice(0, 7);

        if (target === 'origin') {
          setOriginResults(places);
        } else {
          setDestResults(places);
        }
        if (!places.length) {
          setSearchNote(describeSearchHint(q));
          if (explicit) showToast('No se encontraron direcciones');
        }
        return places;
      } catch (err) {
        if (seq === searchSeqRef.current) {
          if (localMatches.length) {
            if (target === 'origin') setOriginResults(localMatches);
            else setDestResults(localMatches);
            return localMatches;
          } else {
            setSearchNote(err?.message || 'No se pudo completar la búsqueda.');
          }
        }
      } finally {
        if (seq === searchSeqRef.current) setSearchingTarget(null);
      }
    },
    [getSyncedSuggestions, showToast]
  );

  // La búsqueda usa tu GPS (o Lima) para priorizar lo más cercano
  searchBiasRef.current = userPosition || LIMA_CENTER;

  // Autocompletado mientras escribes (filtra sitios Gmail al instante y busca remoto a los 600 ms)
  useEffect(() => {
    if (typingRef.current !== 'origin') return undefined;
    const q = originQuery.trim();
    const localMatches = getSyncedSuggestions(q);
    if (q.length < 4) {
      setOriginResults(localMatches);
      setSearchNote('');
      return undefined;
    }
    if (localMatches.length) setOriginResults(localMatches);
    const timer = setTimeout(() => {
      typingRef.current = null;
      runSearch('origin', q);
    }, 600);
    return () => clearTimeout(timer);
  }, [originQuery, getSyncedSuggestions, runSearch]);

  useEffect(() => {
    if (typingRef.current !== 'dest') return undefined;
    const q = destQuery.trim();
    const localMatches = getSyncedSuggestions(q);
    if (q.length < 4) {
      setDestResults(localMatches);
      setSearchNote('');
      return undefined;
    }
    if (localMatches.length) setDestResults(localMatches);
    const timer = setTimeout(() => {
      typingRef.current = null;
      runSearch('dest', q);
    }, 600);
    return () => clearTimeout(timer);
  }, [destQuery, getSyncedSuggestions, runSearch]);

  const handleSearchPlace = async (target, e) => {
    e.preventDefault();
    typingRef.current = null;
    const rawQuery = (target === 'origin' ? originQuery : destQuery).trim();
    const norm = rawQuery.toLowerCase();
    if (norm === 'tu ubicación' || norm === 'tu ubicacion' || norm === 'mi ubicación gps' || norm === 'mi ubicacion gps') {
      await handleSelectCurrentLocation(target);
      return;
    }
    const places = await runSearch(target, rawQuery, { explicit: true });
    if (places?.length === 1 && !typingRef.current) {
      if (target === 'origin') handleSelectOrigin(places[0]);
      else handleSelectDestination(places[0]);
    }
  };

  const handleVoiceSearchDestination = async () => {
    // Si ya estaba escuchando en web, detener
    if (isVoiceSearching && voiceSearchRecRef.current) {
      try {
        voiceSearchRecRef.current.stop();
      } catch {
        // ignorar
      }
      voiceSearchRecRef.current = null;
      setIsVoiceSearching(false);
      return;
    }

    const applySpokenDestination = async (rawText) => {
      const cleaned = String(rawText || '')
        .trim()
        .replace(/^(ir a|ll[eé]vame a|quiero ir a|buscar|busca|direcci[oó]n|vamos a)\s+/i, '')
        .trim();
      if (!cleaned) {
        showToast('No se escuchó ningún destino');
        return;
      }
      typingRef.current = null;
      setDestQuery(cleaned);
      setMobileSheetOpen(true);
      const places = await runSearch('dest', cleaned, { explicit: true });
      if (places?.length === 1) {
        handleSelectDestination(places[0]);
      }
    };

    // 1. En APK Android (Capacitor), usar reconocimiento de voz nativo de Android
    const nativeVoice = window.Capacitor?.Plugins?.NativeVoice;
    if (nativeVoice?.listen) {
      setIsVoiceSearching(true);
      try {
        const res = await nativeVoice.listen({ prompt: '¿Adónde vas?' });
        if (res?.text) {
          await applySpokenDestination(res.text);
        }
      } catch {
        showToast('Usa el micrófono de tu teclado para dictar el destino');
      } finally {
        setIsVoiceSearching(false);
      }
      return;
    }

    // 2. En Web (Chrome / Edge), usar Web Speech API
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Tu navegador no soporta dictado; usa el micrófono del teclado');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'es-PE';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      voiceSearchRecRef.current = rec;
      setIsVoiceSearching(true);
      showToast('🎤 Di el destino al que quieres ir...');

      rec.onresult = (event) => {
        const spoken = event.results?.[0]?.[0]?.transcript || '';
        setIsVoiceSearching(false);
        voiceSearchRecRef.current = null;
        if (spoken) {
          applySpokenDestination(spoken);
        }
      };
      rec.onerror = () => {
        setIsVoiceSearching(false);
        voiceSearchRecRef.current = null;
        showToast('No se pudo escuchar el destino. Intenta de nuevo.');
      };
      rec.onend = () => {
        setIsVoiceSearching(false);
        voiceSearchRecRef.current = null;
      };
      rec.start();
    } catch {
      setIsVoiceSearching(false);
      voiceSearchRecRef.current = null;
      showToast('No se pudo activar el micrófono');
    }
  };

  const buildCurrentLocationOption = () => ({
    id: '__current_gps__',
    isCurrentGps: true,
    label: 'Tu ubicación',
    note: 'Usar ubicación GPS actual',
  });

  const showRecentPlaces = (target) => {
    const q = target === 'origin' ? originQuery : destQuery;
    const suggestions = getSyncedSuggestions(q);
    const items = q.trim()
      ? suggestions
      : [buildCurrentLocationOption(), ...suggestions];
    if (target === 'origin') {
      setDestResults([]);
      setOriginResults(items);
    } else {
      setOriginResults([]);
      setDestResults(items);
    }
  };

  const handleSelectCurrentLocation = async (target) => {
    typingRef.current = null;
    searchSeqRef.current += 1; // cancelar cualquier búsqueda en curso para que no muestre "Sin resultados"
    setSearchingTarget(null);
    setOriginResults([]);
    setDestResults([]);
    setSearchNote('');
    const coords = userPosition || (await resolveCurrentOrigin());
    const gpsPlace = {
      lat: Number(coords.lat),
      lng: Number(coords.lng),
      label: 'Tu ubicación',
    };
    if (target === 'origin') {
      resetDirections();
      setOrigin(gpsPlace);
      setOriginQuery('Tu ubicación');
      showToast('Salida fijada en tu ubicación GPS');
    } else {
      resetDirections();
      setDestination(gpsPlace);
      setDestQuery('Tu ubicación');
      setPreviewPlace(gpsPlace);
      setFollowGps(false);
      setMobileSheetOpen(false);
    }
  };

  const finishPlacePick = (place) => {
    typingRef.current = null;
    searchSeqRef.current += 1; // descarta búsquedas en curso
    setSearchingTarget(null);
    setSearchNote('');
    addRecentPlace(place);
  };

  const handleSelectOrigin = (place) => {
    pendingWebInitialCenterRef.current = false;
    finishPlacePick(place);
    resetDirections();
    setOrigin(place);
    setOriginQuery(place.label);
    setOriginResults([]);
    setFollowGps(false);
    setPreviewPlace({ ...place });
    setMobileSheetOpen(false);
  };

  const handleSelectDestination = (place) => {
    pendingWebInitialCenterRef.current = false;
    finishPlacePick(place);
    resetDirections();
    setDestination(place);
    setDestQuery(place.label);
    setDestResults([]);
    setFollowGps(false);
    setPreviewPlace({ ...place });
    setMobileSheetOpen(false);
  };

  const handleSwapPoints = () => {
    if (!origin && !destination) return;
    const prevOrigin = origin;
    const prevDest = destination;
    const prevOriginQ = originQuery;
    const prevDestQ = destQuery;

    setOrigin(prevDest);
    setDestination(prevOrigin);
    setOriginQuery(prevDestQ);
    setDestQuery(prevOriginQ);

    resetDirections();
    setFollowGps(false);
    setPreviewPlace(prevOrigin || prevDest);
  };

  const handleMapClick = (coords) => {
    if (mapPickTarget === 'report') {
      setReportCoords(coords);
      setMapPickTarget(null);
      return;
    }

    if (mapPickTarget === 'origin') {
      const picked = {
        lat: coords.lat,
        lng: coords.lng,
        label: `Salida (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`,
      };
      handleSelectOrigin(picked);
      setMapPickTarget(null);
      showToast('Punto de salida fijado en el mapa');
      return;
    }

    if (mapPickTarget === 'dest') {
      const picked = {
        lat: coords.lat,
        lng: coords.lng,
        label: `Llegada (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`,
      };
      handleSelectDestination(picked);
      setMapPickTarget(null);
      return;
    }

    if (mapPickTarget === 'saved_place' && pickingPlaceId) {
      const updated = savedPlaces.map((p) =>
        p.id === pickingPlaceId
          ? {
              ...p,
              lat: coords.lat,
              lng: coords.lng,
              label: `${p.name} (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`,
            }
          : p
      );
      setSavedPlaces(updated);
      persistSavedPlaces(updated);
      setPickingPlaceId(null);
      setMapPickTarget(null);
      setMenuOpen(true);
      showToast('Sitio guardado correctamente');
      return;
    }

    // Al tocar el mapa libremente, minimizar el panel inferior para ver el mapa completo
    if (mobileSheetOpen || menuOpen) {
      setMobileSheetOpen(false);
      setMenuOpen(false);
    }
  };

  const handleNavigateToSavedPlace = (place) => {
    const target = {
      lat: Number(place.lat),
      lng: Number(place.lng),
      label: place.name || place.label,
    };
    handleSelectDestination(target);
    setMenuOpen(false);
  };

  // Cargar grifos, estacionamientos y asistencia vehicular
  const loadFuelAndParking = useCallback(async () => {
    try {
      const [fuelRes, parkRes, aidRes] = await Promise.all([
        fetchFuelStations(),
        fetchParkingLots(),
        fetchRoadsideServices(),
      ]);
      setFuelStations(fuelRes?.data || []);
      setParkingLots(parkRes?.data || []);
      setRoadsideServices(aidRes?.data || []);
    } catch {
      // Silencioso en modo offline
    }
  }, []);

  useEffect(() => {
    loadFuelAndParking();
  }, [loadFuelAndParking]);

  const handleCreateFuel = async (payload) => {
    await createFuelStation({ ...payload, email: gmailAccount?.email || null });
    await loadFuelAndParking();
    setShowFuelLayer(true);
    showToast('⛽ Grifo registrado en Radar Perú');
  };

  const handleConfirmFuel = async (id) => {
    await confirmFuelStation(id);
    await loadFuelAndParking();
    showToast('Precios del grifo confirmados');
  };

  const handleUpdateFuelPrices = async (id, prices) => {
    await updateFuelPrices(id, { ...prices, email: gmailAccount?.email || null });
    await loadFuelAndParking();
    showToast('💲 Precios actualizados');
  };

  const handleCreateParking = async (payload) => {
    await createParkingLot({ ...payload, email: gmailAccount?.email || null });
    await loadFuelAndParking();
    setShowParkingLayer(true);
    showToast('🅿️ Estacionamiento registrado en Radar Perú');
  };

  const handleUpdateParkingAvailability = async (id, payload) => {
    await updateParkingAvailability(id, payload);
    await loadFuelAndParking();
    showToast('🅿️ Disponibilidad actualizada');
  };

  const handleCreateAssistance = async (payload) => {
    await createRoadsideService({ ...payload, email: gmailAccount?.email || null });
    await loadFuelAndParking();
    setShowAssistanceLayer(true);
    showToast('🆘 Servicio de asistencia registrado');
  };

  const handleConfirmAssistance = async (id) => {
    await confirmRoadsideService(id);
    await loadFuelAndParking();
    showToast('Servicio de asistencia confirmado');
  };

  const handleUpdateAssistance = async (id, payload) => {
    await updateRoadsideService(id, { ...payload, email: gmailAccount?.email || null });
    await loadFuelAndParking();
    showToast('🆘 Datos del servicio actualizados');
  };

  useEffect(() => {
    const ref = userPosition || origin;
    if (!ref && !showAssistanceLayer) return;
    const target = ref || LIMA_CENTER;
    const prev = lastOsmAssistancePosRef.current;
    if (prev && haversineMeters(prev.lat, prev.lng, target.lat, target.lng) < 2500) return;

    let cancelled = false;
    setLoadingOsmAssistance(true);
    fetchNearbyOsmPlaces(target.lat, target.lng, 'assistance', 12000)
      .then((items) => {
        if (!cancelled && Array.isArray(items) && items.length > 0) {
          lastOsmAssistancePosRef.current = { lat: target.lat, lng: target.lng };
          setOsmRoadsideServices(items);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOsmAssistance(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userPosition?.lat, userPosition?.lng, origin?.lat, origin?.lng, showAssistanceLayer]);

  const allRoadsideServices = useMemo(() => {
    const merged = [];
    for (const svc of roadsideServices) {
      const dup = merged.some(
        (m) =>
          m.name === svc.name &&
          haversineMeters(
            Number(m.latitude),
            Number(m.longitude),
            Number(svc.latitude),
            Number(svc.longitude)
          ) < 30
      );
      if (!dup) merged.push(svc);
    }
    for (const osm of osmRoadsideServices) {
      const dup = merged.some(
        (m) =>
          haversineMeters(
            Number(m.latitude),
            Number(m.longitude),
            Number(osm.latitude),
            Number(osm.longitude)
          ) < 60
      );
      if (!dup) merged.push(osm);
    }
    return merged;
  }, [roadsideServices, osmRoadsideServices]);

  const filteredRoadsideServices = useMemo(
    () =>
      assistanceFilter === 'all'
        ? allRoadsideServices
        : allRoadsideServices.filter((s) => s.service_type === assistanceFilter),
    [allRoadsideServices, assistanceFilter]
  );

  const nearbyAssistanceAll = useMemo(() => {
    const ref = userPosition || origin || LIMA_CENTER;
    const ranked = filteredRoadsideServices
      .map((svc) => ({
        ...svc,
        distM: haversineMeters(ref.lat, ref.lng, Number(svc.latitude), Number(svc.longitude)),
      }))
      .sort((a, b) => a.distM - b.distM);
    const within25k = ranked.filter((svc) => svc.distM <= 25000);
    return within25k.length > 0 ? within25k : ranked;
  }, [filteredRoadsideServices, userPosition, origin]);

  const nearbyAssistanceList = useMemo(() => nearbyAssistanceAll.slice(0, 10), [nearbyAssistanceAll]);

  const nearestTollAssistance = useMemo(() => {
    const ref = userPosition || origin || LIMA_CENTER;
    const tolls = radars.filter((r) => r.type === 'toll_booth');
    if (!tolls.length) return null;
    let best = null;
    let bestDist = Infinity;
    for (const t of tolls) {
      const d = haversineMeters(ref.lat, ref.lng, Number(t.latitude), Number(t.longitude));
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
    }
    if (!best) return null;
    return {
      toll: best,
      distM: bestDist,
      concession: resolveTollAssistance(best),
    };
  }, [radars, userPosition, origin]);

  // Carga automática de grifos y estacionamientos reales cercanos vía OpenStreetMap (Perú y LATAM)
  useEffect(() => {
    const ref = userPosition || origin;
    if (!ref && !showFuelLayer) return;
    const target = ref || LIMA_CENTER;
    const prev = lastOsmFuelPosRef.current;
    if (prev && haversineMeters(prev.lat, prev.lng, target.lat, target.lng) < 2500) return;

    let cancelled = false;
    setLoadingOsmFuel(true);
    fetchNearbyOsmPlaces(target.lat, target.lng, 'fuel', 12000)
      .then((items) => {
        if (!cancelled && Array.isArray(items) && items.length > 0) {
          lastOsmFuelPosRef.current = { lat: target.lat, lng: target.lng };
          setOsmFuelStations(items);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOsmFuel(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userPosition?.lat, userPosition?.lng, origin?.lat, origin?.lng, showFuelLayer]);

  useEffect(() => {
    const ref = userPosition || origin;
    if (!ref && !showParkingLayer) return;
    const target = ref || LIMA_CENTER;
    const prev = lastOsmParkingPosRef.current;
    if (prev && haversineMeters(prev.lat, prev.lng, target.lat, target.lng) < 2500) return;

    let cancelled = false;
    setLoadingOsmParking(true);
    fetchNearbyOsmPlaces(target.lat, target.lng, 'parking', 7000)
      .then((items) => {
        if (!cancelled && Array.isArray(items) && items.length > 0) {
          lastOsmParkingPosRef.current = { lat: target.lat, lng: target.lng };
          setOsmParkingLots(items);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOsmParking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userPosition?.lat, userPosition?.lng, origin?.lat, origin?.lng, showParkingLayer]);

  const allFuelStations = useMemo(() => {
    const merged = [...fuelStations];
    for (const osm of osmFuelStations) {
      const dup = merged.some(
        (m) =>
          haversineMeters(
            Number(m.latitude),
            Number(m.longitude),
            Number(osm.latitude),
            Number(osm.longitude)
          ) < 80
      );
      if (!dup) merged.push(osm);
    }
    return merged;
  }, [fuelStations, osmFuelStations]);

  const allParkingLots = useMemo(() => {
    const merged = [...parkingLots];
    for (const osm of osmParkingLots) {
      const dup = merged.some(
        (m) =>
          haversineMeters(
            Number(m.latitude),
            Number(m.longitude),
            Number(osm.latitude),
            Number(osm.longitude)
          ) < 80
      );
      if (!dup) merged.push(osm);
    }
    return merged;
  }, [parkingLots, osmParkingLots]);

  const nearbyFuelAll = useMemo(() => {
    const ref = userPosition || origin || LIMA_CENTER;
    const ranked = allFuelStations
      .map((st) => ({
        ...st,
        distM: haversineMeters(ref.lat, ref.lng, Number(st.latitude), Number(st.longitude)),
      }))
      .sort((a, b) => a.distM - b.distM);
    const within25k = ranked.filter((st) => st.distM <= 25000);
    return within25k.length > 0 ? within25k : ranked;
  }, [allFuelStations, userPosition, origin]);

  const nearbyFuelList = useMemo(() => nearbyFuelAll.slice(0, 10), [nearbyFuelAll]);

  const nearbyParkingAll = useMemo(() => {
    const ref = userPosition || origin || LIMA_CENTER;
    const ranked = allParkingLots
      .map((lot) => ({
        ...lot,
        distM: haversineMeters(ref.lat, ref.lng, Number(lot.latitude), Number(lot.longitude)),
      }))
      .sort((a, b) => a.distM - b.distM);
    const within25k = ranked.filter((lot) => lot.distM <= 25000);
    return within25k.length > 0 ? within25k : ranked;
  }, [allParkingLots, userPosition, origin]);

  const nearbyParkingList = useMemo(() => nearbyParkingAll.slice(0, 10), [nearbyParkingAll]);

  const handleSavePlaceHere = async (placeId) => {
    const coords = userPosition || (originQuery.trim() && origin ? origin : await resolveCurrentOrigin());
    const updated = savedPlaces.map((p) =>
      p.id === placeId
        ? { ...p, lat: coords.lat, lng: coords.lng, label: p.name }
        : p
    );
    setSavedPlaces(updated);
    persistSavedPlaces(updated);
    showToast('Ubicación actual guardada en el sitio');
  };

  const handleAddCustomPlace = (name) => {
    const newId = `place-${Date.now()}`;
    const coords = userPosition || destination || null;
    const newPlace = {
      id: newId,
      tag: 'custom',
      name,
      label: name,
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
    };
    const updated = [...savedPlaces, newPlace];
    setSavedPlaces(updated);
    persistSavedPlaces(updated);
    if (!coords) {
      setPickingPlaceId(newId);
      setMapPickTarget('saved_place');
      setMenuOpen(false);
      setMobileSheetOpen(false);
      showToast(`Toca el mapa para ubicar "${name}"`);
    } else {
      showToast(`Sitio "${name}" guardado`);
    }
  };

  const handleDeletePlace = (placeId) => {
    const updated = savedPlaces.filter((p) => p.id !== placeId);
    setSavedPlaces(updated);
    persistSavedPlaces(updated);
    showToast('Sitio eliminado');
  };

  const handleRecordVisitHere = () => {
    const coords = userPosition || destination || origin || LIMA_CENTER;
    const next = addVisitToTimeline({
      label: coords.label || `Visita (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`,
      lat: coords.lat,
      lng: coords.lng,
    });
    setTimeline(next);
    showToast('Visita registrada en tu cronología');
  };

  const handleShareLocation = async (shareUrl, copyOnly) => {
    if (!copyOnly && navigator.share) {
      try {
        await navigator.share({
          title: 'Mi ubicación en Radar Perú',
          text: 'Te comparto mi ubicación actual en Radar Perú:',
          url: shareUrl,
        });
        return;
      } catch {
        // Si cancela o no soporta, cae a copiar al portapapeles
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Enlace de ubicación copiado al portapapeles');
    } catch {
      showToast('Copia el enlace manualmente de la caja');
    }
  };

  const handleCreateRadar = async (payload, photoFile) => {
    try {
      const res = await createRadar(payload, gmailAccount?.email || '', getOrCreateDeviceId());
      const created = res?.data;
      if (photoFile && created?.id) {
        await uploadRadarPhoto(created.id, photoFile).catch(() => {});
      }
      await loadData();
      showToast(res?.message || 'Radar guardado en la base de datos');
    } catch (err) {
      showToast(`No se pudo guardar: ${err.message}`);
    }
  };

  const handleCreateTraffic = async (payload) => {
    try {
      const res = await createTrafficIncident(payload, gmailAccount?.email || '', getOrCreateDeviceId());
      await loadData();
      showToast(res?.message || 'Reporte de tráfico publicado en vivo');
    } catch (err) {
      showToast(`No se pudo publicar: ${err.message}`);
    }
  };

  const handleQuickDriveReport = async (kind) => {
    setQuickReportOpen(false);
    const pos = getGpsPosition() || userPosition;
    if (!pos) {
      setMapPickTarget('report');
      showToast('Esperando GPS · Toca el mapa para reportar');
      return;
    }
    const roadName = roadSpeedInfo?.roadName || '';
    const lat = Number(pos.lat);
    const lng = Number(pos.lng);
    if (kind === 'police') {
      await handleCreateRadar({
        type: 'police_control',
        title: roadName ? `Control policial en ${roadName}` : 'Control policial en la vía',
        road_name: roadName,
        department: 'Lima',
        latitude: lat,
        longitude: lng,
        description: 'Reporte rápido en conducción',
      });
      if (voiceAlerts) speakSpanish('Control policial reportado.', { interrupt: true });
    } else if (kind === 'mobile_radar') {
      await handleCreateRadar({
        type: 'mobile_radar',
        title: roadName ? `Radar móvil en ${roadName}` : 'Radar móvil en la vía',
        road_name: roadName,
        department: 'Lima',
        latitude: lat,
        longitude: lng,
        description: 'Reporte rápido en conducción',
      });
      if (voiceAlerts) speakSpanish('Radar móvil reportado.', { interrupt: true });
    } else if (kind === 'accident') {
      await handleCreateTraffic({
        category: 'accident',
        severity: 'high',
        latitude: lat,
        longitude: lng,
        road_name: roadName || 'Vía en ruta',
        description: 'Accidente reportado en conducción',
      });
      if (voiceAlerts) speakSpanish('Accidente reportado.', { interrupt: true });
    } else if (kind === 'road_closed') {
      await handleCreateTraffic({
        category: 'road_closed',
        severity: 'critical',
        latitude: lat,
        longitude: lng,
        road_name: roadName || 'Vía en ruta',
        description: 'Vía cerrada reportada en conducción',
      });
      if (voiceAlerts) speakSpanish('Vía cerrada reportada.', { interrupt: true });
    }
  };

  const handleMoveOrigin = useCallback(
    (lat, lng) => {
      const updated = {
        ...(origin || {}),
        lat: Number(lat),
        lng: Number(lng),
        label: origin?.label || `Salida (${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`,
      };
      setOrigin(updated);
      showToast('Punto de salida ajustado en el mapa');
      if (route && destination) {
        calculateRoute(updated, destination);
      }
    },
    [origin, route, destination, calculateRoute, showToast]
  );

  const handleMoveDestination = useCallback(
    (lat, lng) => {
      const updated = {
        ...(destination || {}),
        lat: Number(lat),
        lng: Number(lng),
        label: destination?.label || `Llegada (${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`,
      };
      setDestination(updated);
      if (route) {
        showToast('Destino ajustado — recalculando ruta...');
        calculateRoute(originQuery.trim() && origin ? origin : null, updated);
      } else {
        showToast('Banderita reubicada — toca "Cómo llegar" para trazar la ruta');
      }
    },
    [destination, route, originQuery, origin, calculateRoute, showToast]
  );

  const handleConfirmRadar = async (id) => {
    try {
      await confirmRadar(id);
      await loadData();
      showToast('Confirmación y avistamiento registrados');
    } catch {
      showToast('Backend desconectado: no se pudo confirmar');
    }
  };

  const handleReportRemovedRadar = async (id) => {
    try {
      await reportRemovedRadar(id);
      await loadData();
      showToast('Reporte actualizado: punto retirado');
    } catch {
      showToast('No se pudo reportar el estado');
    }
  };

  const handleConfirmTrafficIncident = async (id) => {
    try {
      const res = await confirmTrafficIncident(id);
      await loadData();
      showToast(res?.message || 'Confirmado: vigencia renovada 30 días');
    } catch {
      showToast('No se pudo confirmar el reporte');
    }
  };

  const handleClearTrafficIncident = async (id) => {
    try {
      const res = await clearTrafficIncident(id);
      if (res?.removed !== false) {
        setTrafficIncidents((prev) => prev.filter((inc) => inc.id !== id));
      } else {
        await loadData();
      }
      showToast(res?.message || 'Reporte actualizado');
    } catch {
      showToast('No se pudo actualizar el incidente');
    }
  };

  const handleUploadRadarPhoto = async (id, file) => {
    try {
      await uploadRadarPhoto(id, file);
      await loadData();
      showToast('Fotografía subida correctamente');
    } catch (err) {
      showToast(`Error al subir foto: ${err.message}`);
    }
  };

  // Finalizar automáticamente el modo reubicación tras 10 s sin mover/tocar la pantalla
  useEffect(() => {
    if (!repositionMode || pendingRadarMove) return undefined;
    let timer = null;
    const armTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setRepositionMode(false);
        showToast('Modo reubicación finalizado automáticamente');
      }, 10000);
    };

    armTimer();
    const events = ['pointerdown', 'pointermove', 'touchstart', 'touchmove', 'wheel', 'keydown'];
    events.forEach((ev) => window.addEventListener(ev, armTimer, { passive: true }));
    return () => {
      if (timer) clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, armTimer));
    };
  }, [repositionMode, pendingRadarMove, showToast]);

  const handleMoveRadar = (id, lat, lng) => {
    if (!canMoveRadars || !gmailAccount?.email) {
      showToast('No tienes permiso para mover radares');
      return;
    }
    const target = radars.find((r) => r.id === id);
    if (!target) return;

    setPendingRadarMove({
      kind: 'radar',
      id,
      title: target.title,
      prevLat: Number(target.latitude),
      prevLng: Number(target.longitude),
      lat: Number(lat),
      lng: Number(lng),
    });
    setRadars((prev) =>
      prev.map((r) => (r.id === id ? { ...r, latitude: lat, longitude: lng } : r))
    );
  };

  const handleMoveTrafficIncident = (id, lat, lng) => {
    if (!canMoveRadars || !gmailAccount?.email) {
      showToast('No tienes permiso para mover alertas en el mapa');
      return;
    }
    const target = trafficIncidents.find((inc) => inc.id === id);
    if (!target) return;

    setPendingRadarMove({
      kind: 'traffic',
      id,
      title: target.road_name || target.description || 'Alerta de tráfico',
      prevLat: Number(target.latitude),
      prevLng: Number(target.longitude),
      lat: Number(lat),
      lng: Number(lng),
    });
    setTrafficIncidents((prev) =>
      prev.map((inc) => (inc.id === id ? { ...inc, latitude: lat, longitude: lng } : inc))
    );
  };

  const handleMovePlace = (kind, id, lat, lng) => {
    if (!canMoveRadars || !gmailAccount?.email) {
      showToast('No tienes permiso para mover puntos en el mapa');
      return;
    }
    const list =
      kind === 'fuel' ? fuelStations : kind === 'parking' ? parkingLots : roadsideServices;
    const target = list.find((item) => item.id === id);
    if (!target) return;

    setPendingRadarMove({
      kind,
      id,
      title: target.name || 'Punto en el mapa',
      prevLat: Number(target.latitude),
      prevLng: Number(target.longitude),
      lat: Number(lat),
      lng: Number(lng),
    });

    if (kind === 'fuel') {
      setFuelStations((prev) =>
        prev.map((st) => (st.id === id ? { ...st, latitude: lat, longitude: lng } : st))
      );
    } else if (kind === 'parking') {
      setParkingLots((prev) =>
        prev.map((lot) => (lot.id === id ? { ...lot, latitude: lat, longitude: lng } : lot))
      );
    } else if (kind === 'assistance') {
      setRoadsideServices((prev) =>
        prev.map((svc) => (svc.id === id ? { ...svc, latitude: lat, longitude: lng } : svc))
      );
    }
  };

  const handleDeleteServerPlace = async (kind, id, label) => {
    if (!canMoveRadars || !gmailAccount?.email) {
      showToast('No tienes permiso para eliminar puntos');
      return;
    }
    if (!window.confirm(`¿Eliminar "${label || 'este punto'}" permanentemente del mapa?`)) {
      return;
    }
    try {
      await deletePlace(kind, id, gmailAccount.email);
      if (kind === 'fuel') {
        setFuelStations((prev) => prev.filter((st) => st.id !== id));
      } else if (kind === 'parking') {
        setParkingLots((prev) => prev.filter((lot) => lot.id !== id));
      } else if (kind === 'assistance') {
        setRoadsideServices((prev) => prev.filter((svc) => svc.id !== id));
      }
      showToast('🗑️ Punto eliminado del servidor');
    } catch (err) {
      showToast(err?.message || 'No se pudo eliminar el punto');
    }
  };

  const handleCancelRadarMove = () => {
    if (!pendingRadarMove) return;
    const { kind, id, prevLat, prevLng } = pendingRadarMove;
    if (kind === 'traffic') {
      setTrafficIncidents((prev) =>
        prev.map((inc) => (inc.id === id ? { ...inc, latitude: prevLat, longitude: prevLng } : inc))
      );
    } else if (kind === 'fuel') {
      setFuelStations((prev) =>
        prev.map((st) => (st.id === id ? { ...st, latitude: prevLat, longitude: prevLng } : st))
      );
    } else if (kind === 'parking') {
      setParkingLots((prev) =>
        prev.map((lot) => (lot.id === id ? { ...lot, latitude: prevLat, longitude: prevLng } : lot))
      );
    } else if (kind === 'assistance') {
      setRoadsideServices((prev) =>
        prev.map((svc) => (svc.id === id ? { ...svc, latitude: prevLat, longitude: prevLng } : svc))
      );
    } else {
      setRadars((prev) =>
        prev.map((r) => (r.id === id ? { ...r, latitude: prevLat, longitude: prevLng } : r))
      );
    }
    setPendingRadarMove(null);
    showToast('Movimiento cancelado');
  };

  const handleConfirmRadarMove = async () => {
    if (!pendingRadarMove || !gmailAccount?.email) return;
    const { kind, id, lat, lng, prevLat, prevLng } = pendingRadarMove;
    setSavingRadarMove(true);
    try {
      if (kind === 'traffic') {
        await updateTrafficIncidentLocation(id, lat, lng, gmailAccount.email);
      } else if (kind === 'fuel' || kind === 'parking' || kind === 'assistance') {
        await updatePlaceLocation(kind, id, lat, lng, gmailAccount.email);
      } else {
        await updateRadarLocation(id, lat, lng, gmailAccount.email);
      }
      setPendingRadarMove(null);
      setRepositionMode(false);
      showToast('Nueva ubicación guardada. Reubicación finalizada.');
    } catch (err) {
      if (kind === 'traffic') {
        setTrafficIncidents((prev) =>
          prev.map((inc) => (inc.id === id ? { ...inc, latitude: prevLat, longitude: prevLng } : inc))
        );
      } else if (kind === 'fuel') {
        setFuelStations((prev) =>
          prev.map((st) => (st.id === id ? { ...st, latitude: prevLat, longitude: prevLng } : st))
        );
      } else if (kind === 'parking') {
        setParkingLots((prev) =>
          prev.map((lot) => (lot.id === id ? { ...lot, latitude: prevLat, longitude: prevLng } : lot))
        );
      } else if (kind === 'assistance') {
        setRoadsideServices((prev) =>
          prev.map((svc) => (svc.id === id ? { ...svc, latitude: prevLat, longitude: prevLng } : svc))
        );
      } else {
        setRadars((prev) =>
          prev.map((r) => (r.id === id ? { ...r, latitude: prevLat, longitude: prevLng } : r))
        );
      }
      setPendingRadarMove(null);
      showToast(err?.message || 'No se pudo guardar la nueva ubicación');
    } finally {
      setSavingRadarMove(false);
    }
  };

  return (
    <div
      className={`app-shell ${drivingMode ? 'driving-mode' : ''} ${
        (drivingMode || tripActive) && followGps ? 'driving-perspective' : ''
      }`}
    >
      {/* Panel lateral (Desktop) / Bottom Sheet estilo Waze (Android) */}
      <aside className={`control-panel waze-sheet ${mobileSheetOpen ? 'open' : ''} ${desktopPanelCollapsed ? 'desktop-collapsed' : ''} ${menuOpen ? 'menu-expanded' : ''}`}>
        <div
          className="sheet-handle waze-sheet-handle"
          onClick={() => {
            setMobileSheetOpen((prev) => {
              const next = !prev;
              if (!next) setMenuOpen(false);
              return next;
            });
          }}
          role="button"
          tabIndex={0}
          aria-label={mobileSheetOpen ? 'Minimizar panel' : 'Mostrar panel'}
        >
          <span className="handle-bar" />
          <span className="waze-sheet-mini-label">
            {!mobileSheetOpen && (
              <>
                <Search size={15} />
                <span>¿Adónde vas?</span>
              </>
            )}
          </span>
          <button
            type="button"
            className="waze-sheet-toggle-btn"
            onClick={(e) => {
              e.stopPropagation();
              setMobileSheetOpen((prev) => {
                const next = !prev;
                if (!next) setMenuOpen(false);
                return next;
              });
            }}
            aria-label={mobileSheetOpen ? 'Minimizar panel' : 'Mostrar panel'}
            title={mobileSheetOpen ? 'Minimizar' : 'Mostrar'}
          >
            {mobileSheetOpen ? <ChevronDown size={20} /> : <ChevronUp size={20} />}
          </button>
        </div>

        <div className="panel-content waze-panel-content">
          {menuOpen && (
            <div className="waze-menu-topbar">
              <div className="planner-header-left">
                <button
                  type="button"
                  className="menu-toggle-btn planner-menu-btn active"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Cerrar menú"
                >
                  <X size={18} />
                </button>
                <strong className="waze-menu-title">Menú Radar Perú</strong>
              </div>
              <span className={`status-pill ${!isOnline || offlineMode ? 'warn' : 'ok'}`}>
                {!isOnline || offlineMode ? 'Desconectado' : 'Conectado'}
              </span>
            </div>
          )}

          {/* Planificador / Menú estilo Waze */}
          <div className="waze-home-box">

            {menuOpen && (
              <div className="didactic-menu" role="region" aria-label="Menú principal de Radar Perú">
                {/* 1. Mis sitios, Cronología y Compartir */}
                <div className={`didactic-menu-group ${menuSection === 'places' ? 'open' : ''}`}>
                  <button
                    type="button"
                    className="didactic-menu-trigger"
                    onClick={() => setMenuSection((s) => (s === 'places' ? '' : 'places'))}
                  >
                    <span className="dm-icon dm-icon-blue">📍</span>
                    <span className="dm-text">
                      <strong>Mis sitios y cuenta</strong>
                      <small>Casa, Trabajo, cronología y permisos</small>
                    </span>
                    <ChevronDown size={16} className="dm-chevron" />
                  </button>
                  {menuSection === 'places' && (
                    <div className="didactic-menu-body">
                      <UserMenuDropdown
                        savedPlaces={savedPlaces}
                        timeline={timeline}
                        currentCoords={userPosition || origin || LIMA_CENTER}
                        gmailAccount={gmailAccount}
                        syncing={syncingPlaces}
                        onConnectGmail={handleConnectGmail}
                        onSyncNow={handleSyncNow}
                        onDisconnectGmail={handleDisconnectGmail}
                        onOpenPermissions={() => {
                          setMenuOpen(false);
                          checkAllPermissions().then(setPermStatuses);
                          setPermissionsOpen(true);
                        }}
                        onNavigateToPlace={handleNavigateToSavedPlace}
                        onPickPlaceOnMap={(placeId) => {
                          setPickingPlaceId(placeId);
                          setMapPickTarget('saved_place');
                          setMenuOpen(false);
                          setMobileSheetOpen(false);
                          showToast('Toca el mapa para fijar este sitio');
                        }}
                        onSavePlaceHere={handleSavePlaceHere}
                        onAddCustomPlace={handleAddCustomPlace}
                        onDeletePlace={handleDeletePlace}
                        onRecordVisitHere={handleRecordVisitHere}
                        onClearTimeline={() => {
                          setTimeline(clearVisitTimeline());
                          showToast('Cronología limpiada');
                        }}
                        onShareLocation={handleShareLocation}
                      />
                    </div>
                  )}
                </div>

                {/* 2. Filtrar alertas */}
                <div className={`didactic-menu-group ${menuSection === 'alerts' ? 'open' : ''}`}>
                  <button
                    type="button"
                    className="didactic-menu-trigger"
                    onClick={() => setMenuSection((s) => (s === 'alerts' ? '' : 'alerts'))}
                  >
                    <span className="dm-icon dm-icon-amber">🔔</span>
                    <span className="dm-text">
                      <strong>Filtrar alertas</strong>
                      <small>Cámaras, semáforos, controles y peajes</small>
                    </span>
                    <ChevronDown size={16} className="dm-chevron" />
                  </button>
                  {menuSection === 'alerts' && (
                    <div className="didactic-menu-body">
                      <div className="filter-group" style={{ margin: 0 }}>
                        <select
                          id="radar-filter"
                          value={filterType}
                          onChange={(e) => setFilterType(e.target.value)}
                        >
                          <option value="all">Todas las alertas</option>
                          <option value="speed_camera">📷 Cámaras de velocidad</option>
                          <option value="red_light_camera">🚦 Cámaras de semáforo</option>
                          <option value="traffic_light">🚦 Semáforos</option>
                          <option value="mobile_radar">📡 Radares móviles</option>
                          <option value="police_control">🚓 Controles policiales</option>
                          <option value="school_zone">🚸 Zonas escolares</option>
                          <option value="speed_bump">〰️ Rompemuelles y baches</option>
                          <option value="hazard">⚠️ Peligros en vía</option>
                          <option value="toll_booth">💰 Peajes</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. Peligros en la vía */}
                <div className={`didactic-menu-group ${menuSection === 'hazards' ? 'open' : ''}`}>
                  <button
                    type="button"
                    className="didactic-menu-trigger"
                    onClick={() => setMenuSection((s) => (s === 'hazards' ? '' : 'hazards'))}
                  >
                    <span className="dm-icon dm-icon-red">⚠️</span>
                    <span className="dm-text">
                      <strong>Peligros en la vía</strong>
                      <small>Rompemuelles, inundadas, obras y tráfico</small>
                    </span>
                    <ChevronDown size={16} className="dm-chevron" />
                  </button>
                  {menuSection === 'hazards' && (
                    <div className="didactic-menu-body">
                      <div className="vial-quick-chips" role="group" aria-label="Peligros en la vía">
                        <button
                          type="button"
                          className={`vial-chip ${showSpeedBumps ? 'active' : ''}`}
                          onClick={() => setShowSpeedBumps((v) => !v)}
                        >
                          〰️ Rompemuelles
                        </button>
                        <button
                          type="button"
                          className={`vial-chip ${showFloodedLayer ? 'active' : ''}`}
                          onClick={() => {
                            setShowFloodedLayer((v) => {
                              const next = !v;
                              if (next) setShowTrafficLayer(true);
                              return next;
                            });
                          }}
                        >
                          🌊 Inundadas
                        </button>
                        <button
                          type="button"
                          className={`vial-chip ${showWorksLayer ? 'active' : ''}`}
                          onClick={() => {
                            setShowWorksLayer((v) => {
                              const next = !v;
                              if (next) setShowTrafficLayer(true);
                              return next;
                            });
                          }}
                        >
                          🚧 Obras y cierres
                        </button>
                        <button
                          type="button"
                          className={`vial-chip ${showTrafficLayer ? 'active' : ''}`}
                          onClick={() => setShowTrafficLayer((v) => !v)}
                        >
                          🚦 Capa Tráfico
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 4. Reportar Radar */}
                <div className={`didactic-menu-group ${menuSection === 'report' ? 'open' : ''}`}>
                  <button
                    type="button"
                    className="didactic-menu-trigger"
                    onClick={() => setMenuSection((s) => (s === 'report' ? '' : 'report'))}
                  >
                    <span className="dm-icon dm-icon-green">📷</span>
                    <span className="dm-text">
                      <strong>Reportar Radar</strong>
                      <small>Subir cámara, grifo, parqueo o incidencia</small>
                    </span>
                    <ChevronDown size={16} className="dm-chevron" />
                  </button>
                  {menuSection === 'report' && (
                    <div className="didactic-menu-body dm-btn-stack">
                      <button
                        type="button"
                        className="action-btn active"
                        onClick={() => {
                          setMenuOpen(false);
                          if (userPosition) {
                            setReportCoords({ lat: userPosition.lat, lng: userPosition.lng });
                          } else {
                            setMapPickTarget('report');
                            setMobileSheetOpen(false);
                            showToast('Toca un punto del mapa para ubicar el reporte');
                          }
                        }}
                      >
                        <MapPinPlus size={18} />
                        <span>Reportar aquí (GPS)</span>
                      </button>
                      <button
                        type="button"
                        className={`action-btn ${mapPickTarget === 'report' ? 'active' : ''}`}
                        onClick={() => {
                          setMenuOpen(false);
                          setMapPickTarget('report');
                          setMobileSheetOpen(false);
                          showToast('Toca cualquier punto del mapa para ubicar el reporte');
                        }}
                      >
                        <MapPin size={18} />
                        <span>Elegir punto en el mapa</span>
                      </button>
                      {canMoveRadars && (
                        <button
                          type="button"
                          className={`action-btn ${repositionMode ? 'active' : ''}`}
                          onClick={() => {
                            setMenuOpen(false);
                            setRepositionMode((v) => {
                              const next = !v;
                              if (next) {
                                setMobileSheetOpen(false);
                                setDesktopPanelCollapsed(true);
                                setAutoRotateGps(false);
                                setBearing(0);
                                setFollowGps(false);
                                setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
                              }
                              showToast(
                                next
                                  ? 'Modo reubicación activo: arrastra cámaras, semáforos o grifos'
                                  : 'Modo reubicación desactivado'
                              );
                              return next;
                            });
                          }}
                        >
                          <Move size={18} />
                          <span>{repositionMode ? 'Finalizar reubicación' : 'Mover radares / grifos'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* 5. Controles GPS y Voz */}
                <div className={`didactic-menu-group ${menuSection === 'tools' ? 'open' : ''}`}>
                  <button
                    type="button"
                    className="didactic-menu-trigger"
                    onClick={() => setMenuSection((s) => (s === 'tools' ? '' : 'tools'))}
                  >
                    <span className="dm-icon dm-icon-purple">⚙️</span>
                    <span className="dm-text">
                      <strong>GPS, Voz y Tráfico</strong>
                      <small>Controles rápidos y estado del sistema</small>
                    </span>
                    <ChevronDown size={16} className="dm-chevron" />
                  </button>
                  {menuSection === 'tools' && (
                    <div className="didactic-menu-body">
                      <div className="quick-actions" style={{ margin: 0 }}>
                        <button
                          type="button"
                          className={`action-btn ${gpsActive ? 'active' : ''}`}
                          onClick={toggleGps}
                        >
                          <LocateFixed size={18} />
                          <span>{gpsActive ? 'Detener GPS' : 'Iniciar GPS'}</span>
                        </button>
                        <button
                          type="button"
                          className={`action-btn ${voiceAlerts ? 'active' : ''}`}
                          onClick={() => setVoiceAlerts((v) => !v)}
                        >
                          {voiceAlerts ? <Volume2 size={18} /> : <VolumeX size={18} />}
                          <span>Voz {voiceAlerts ? 'ON' : 'OFF'}</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        className={`action-btn ${voiceMinorAlerts ? 'active' : ''}`}
                        style={{ width: '100%', marginTop: 8, justifyContent: 'center' }}
                        onClick={() => {
                          setVoiceMinorAlerts((v) => {
                            const next = !v;
                            try {
                              localStorage.setItem('radarperu_voice_minor_alerts', next ? '1' : '0');
                            } catch {
                              // ignorar error de almacenamiento
                            }
                            showToast(
                              next
                                ? 'Voz activada para rompemuelles y semáforos'
                                : 'Rompemuelles y semáforos: solo aviso en pantalla'
                            );
                            return next;
                          });
                        }}
                      >
                        {voiceMinorAlerts ? <Volume2 size={16} /> : <VolumeX size={16} />}
                        <span>
                          Voz rompemuelles y semáforos: {voiceMinorAlerts ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      {isMobileDevice && (
                        <button
                          type="button"
                          className={`action-btn ${mapThemeMode !== 'light' ? 'active' : ''}`}
                          style={{ width: '100%', marginTop: 8, justifyContent: 'center' }}
                          onClick={() => {
                            setMapThemeMode((prev) => {
                              const next = prev === 'auto' ? 'dark' : prev === 'dark' ? 'light' : 'auto';
                              try {
                                localStorage.setItem('radarperu_map_theme_mode', next);
                              } catch {
                                // ignorar error de almacenamiento
                              }
                              showToast(
                                next === 'auto'
                                  ? 'Modo Automático: Noche de 6:00 p. m. a 6:00 a. m.'
                                  : next === 'dark'
                                    ? 'Modo Noche fijo activado'
                                    : 'Modo Día fijo activado'
                              );
                              return next;
                            });
                          }}
                        >
                          <span>
                            {mapThemeMode === 'auto'
                              ? `🌓 Mapa: Automático (${isNightNow ? 'Noche' : 'Día'})`
                              : mapThemeMode === 'dark'
                                ? '🌙 Mapa: Noche (fijo)'
                                : '☀️ Mapa: Día (fijo)'}
                          </span>
                        </button>
                      )}
                      <div className="tomtom-card" style={{ marginTop: 8 }}>
                        <div className="tomtom-title">
                          <ShieldAlert size={15} />
                          <strong>Integración TomTom Traffic</strong>
                        </div>
                        <p>
                          {trafficStatus.provider === 'tomtom' && trafficStatus.configured
                            ? 'Conectado en vivo con TomTom Traffic API.'
                            : 'Modo comunitario activo.'}
                        </p>
                        <p style={{ marginTop: 4, opacity: 0.7, fontSize: '0.75rem' }}>
                          FADE v{APP_VERSION} (compilación {APP_VERSION_CODE})
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Buscador, accesos rápidos y recientes estilo Waze (oculto cuando el menú está abierto) */}
            {!menuOpen && (
              <>
                {!showFullPlanner ? (
                  <>
                    <form onSubmit={(e) => handleSearchPlace('dest', e)} className="waze-search-pill">
                      <Search size={19} className="waze-search-icon" />
                      <input
                        type="text"
                        placeholder="¿Adónde vas?"
                        value={destQuery}
                        onChange={(e) => {
                          const val = e.target.value;
                          typingRef.current = 'dest';
                          setDestQuery(val);
                          if (!val.trim()) {
                            setDestination(null);
                            setPreviewPlace(null);
                            resetDirections();
                          }
                        }}
                        onFocus={() => {
                          setMobileSheetOpen(true);
                          showRecentPlaces('dest');
                        }}
                        autoComplete="off"
                      />
                      {destQuery && (
                        <button
                          type="button"
                          className="waze-pill-icon-btn"
                          onClick={() => {
                            setDestQuery('');
                            setDestResults([]);
                            setDestination(null);
                            setPreviewPlace(null);
                            resetDirections();
                          }}
                          aria-label="Limpiar búsqueda"
                        >
                          <X size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`waze-pill-icon-btn ${isVoiceSearching ? 'recording' : ''}`}
                        onClick={handleVoiceSearchDestination}
                        aria-label="Buscar destino por voz"
                        title="Dictar destino por voz"
                      >
                        <Mic size={18} />
                      </button>
                    </form>

                    {destResults.length > 0 && (
                      <ul className="search-results">
                        {destResults.map((place) => (
                          <li key={place.id}>
                            <button
                              type="button"
                              onClick={() =>
                                place.isCurrentGps
                                  ? handleSelectCurrentLocation('dest')
                                  : handleSelectDestination(place)
                              }
                            >
                              {place.isCurrentGps ? <LocateFixed size={15} /> : <Navigation size={15} />}
                              <span className="result-text">
                                {place.label}
                                {place.note && <small className="result-note">{place.note}</small>}
                              </span>
                              {place.distanceKm != null && (
                                <em className="result-dist">{place.distanceKm} km</em>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    {searchingTarget && !searchNote && (
                      <p className="search-note searching">Buscando direcciones…</p>
                    )}
                    {searchNote && <p className="search-note">{searchNote}</p>}

                    {/* Botón rápido para abrir Planificar ruta de un lado a otro */}
                    <button
                      type="button"
                      className="waze-plan-toggle-btn"
                      onClick={() => {
                        setShowFullPlanner(true);
                        setMobileSheetOpen(true);
                      }}
                    >
                      <ArrowUpDown size={15} />
                      <span>Planificar ruta (de un punto a otro)</span>
                    </button>
                  </>
                ) : (
                  <div className="route-planner-box">
                    <div className="planner-header">
                      <span>Planificar ruta</span>
                      <div className="planner-header-left">
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={handleSwapPoints}
                          title="Intercambiar salida y llegada"
                        >
                          <ArrowUpDown size={14} />
                          <span>Invertir</span>
                        </button>
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => setShowFullPlanner(false)}
                          title="Volver a vista rápida"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="travel-mode-bar" role="tablist" aria-label="Modo de transporte">
                      <button
                        type="button"
                        className={`travel-mode-btn ${travelMode === 'driving' ? 'active' : ''}`}
                        onClick={() => handleChangeTravelMode('driving')}
                      >
                        <Car size={15} />
                        <span>Auto</span>
                      </button>
                      <button
                        type="button"
                        className={`travel-mode-btn ${travelMode === 'bus' ? 'active' : ''}`}
                        onClick={() => handleChangeTravelMode('bus')}
                      >
                        <Bus size={15} />
                        <span>Bus</span>
                      </button>
                      <button
                        type="button"
                        className={`travel-mode-btn ${travelMode === 'walking' ? 'active' : ''}`}
                        onClick={() => handleChangeTravelMode('walking')}
                      >
                        <Footprints size={15} />
                        <span>Caminando</span>
                      </button>
                    </div>

                    {/* Punto de salida */}
                    <form onSubmit={(e) => handleSearchPlace('origin', e)} className="search-box">
                      <input
                        type="text"
                        placeholder="Punto de salida (o GPS / mapa)..."
                        value={originQuery}
                        onChange={(e) => {
                          const val = e.target.value;
                          typingRef.current = 'origin';
                          setOriginQuery(val);
                          if (!val.trim()) {
                            setOrigin(null);
                            resetDirections();
                          }
                        }}
                        onFocus={() => showRecentPlaces('origin')}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        className={`sub-icon-btn ${mapPickTarget === 'origin' ? 'active' : ''}`}
                        onClick={() => {
                          setMapPickTarget('origin');
                          setMobileSheetOpen(false);
                          showToast('Toca en el mapa el punto de salida');
                        }}
                        title="Elegir salida en el mapa"
                      >
                        <MapPin size={16} />
                      </button>
                      <button type="submit" disabled={searchingTarget === 'origin'} aria-label="Buscar salida">
                        <Search size={16} />
                      </button>
                    </form>

                    {originResults.length > 0 && (
                      <ul className="search-results">
                        {originResults.map((place) => (
                          <li key={place.id}>
                            <button
                              type="button"
                              onClick={() =>
                                place.isCurrentGps
                                  ? handleSelectCurrentLocation('origin')
                                  : handleSelectOrigin(place)
                              }
                            >
                              {place.isCurrentGps ? <LocateFixed size={15} /> : <MapPin size={15} />}
                              <span className="result-text">
                                {place.label}
                                {place.note && <small className="result-note">{place.note}</small>}
                              </span>
                              {place.distanceKm != null && (
                                <em className="result-dist">{place.distanceKm} km</em>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    {/* Punto de llegada */}
                    <form onSubmit={(e) => handleSearchPlace('dest', e)} className="search-box">
                      <input
                        type="text"
                        placeholder="Punto de llegada en Perú..."
                        value={destQuery}
                        onChange={(e) => {
                          const val = e.target.value;
                          typingRef.current = 'dest';
                          setDestQuery(val);
                          if (!val.trim()) {
                            setDestination(null);
                            setPreviewPlace(null);
                            resetDirections();
                          }
                        }}
                        onFocus={() => showRecentPlaces('dest')}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        className={`sub-icon-btn ${mapPickTarget === 'dest' ? 'active' : ''}`}
                        onClick={() => {
                          setMapPickTarget('dest');
                          setMobileSheetOpen(false);
                          showToast('Toca en el mapa el punto de llegada');
                        }}
                        title="Elegir llegada en el mapa"
                      >
                        <MapPin size={16} />
                      </button>
                      <button type="submit" disabled={searchingTarget === 'dest'} aria-label="Buscar llegada">
                        <Search size={16} />
                      </button>
                    </form>

                    {destResults.length > 0 && (
                      <ul className="search-results">
                        {destResults.map((place) => (
                          <li key={place.id}>
                            <button
                              type="button"
                              onClick={() =>
                                place.isCurrentGps
                                  ? handleSelectCurrentLocation('dest')
                                  : handleSelectDestination(place)
                              }
                            >
                              {place.isCurrentGps ? <LocateFixed size={15} /> : <Navigation size={15} />}
                              <span className="result-text">
                                {place.label}
                                {place.note && <small className="result-note">{place.note}</small>}
                              </span>
                              {place.distanceKm != null && (
                                <em className="result-dist">{place.distanceKm} km</em>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    {searchingTarget && !searchNote && (
                      <p className="search-note searching">Buscando direcciones…</p>
                    )}
                    {searchNote && <p className="search-note">{searchNote}</p>}
                  </div>
                )}

                {/* Accesos rápidos estilo Waze: Casa, Trabajo, + Nuevo */}
                <div className="waze-shortcuts-row">
                  {(() => {
                    const homePlace = savedPlaces.find((p) => p.tag === 'home');
                    const workPlace = savedPlaces.find((p) => p.tag === 'work');
                    return (
                      <>
                        <button
                          type="button"
                          className="waze-shortcut-card"
                          onClick={() => {
                            if (homePlace?.lat != null && homePlace?.lng != null) {
                              handleNavigateToSavedPlace(homePlace);
                            } else {
                              setPickingPlaceId(homePlace?.id || 'home');
                              setMapPickTarget('saved_place');
                              setMobileSheetOpen(false);
                              showToast('Toca el mapa para guardar tu Casa');
                            }
                          }}
                        >
                          <span className="waze-sc-emoji">🏠</span>
                          <strong>Casa</strong>
                        </button>

                        <button
                          type="button"
                          className="waze-shortcut-card"
                          onClick={() => {
                            if (workPlace?.lat != null && workPlace?.lng != null) {
                              handleNavigateToSavedPlace(workPlace);
                            } else {
                              setPickingPlaceId(workPlace?.id || 'work');
                              setMapPickTarget('saved_place');
                              setMobileSheetOpen(false);
                              showToast('Toca el mapa para guardar tu Trabajo');
                            }
                          }}
                        >
                          <span className="waze-sc-emoji">💼</span>
                          <strong>Trabajo</strong>
                        </button>

                        <button
                          type="button"
                          className="waze-shortcut-card waze-shortcut-new"
                          onClick={() => {
                            setMenuSection('places');
                            setMenuOpen(true);
                            setMobileSheetOpen(true);
                          }}
                        >
                          <Plus size={16} />
                          <strong>Nuevo</strong>
                        </button>
                      </>
                    );
                  })()}
                </div>

                {/* Recientes (igual que Waze) */}
                {!route && !destResults.length && (
                  (() => {
                    const recents = getSyncedSuggestions('')
                      .filter((it) => !String(it.id || '').startsWith('saved-'))
                      .slice(0, 5);
                    if (!recents.length) return null;
                    return (
                      <div className="waze-recents-section">
                        <span className="waze-recents-title">Recientes</span>
                        <div className="waze-recents-list">
                          {recents.map((item) => (
                            <button
                              key={`wrec-${item.id}`}
                              type="button"
                              className="waze-recent-row"
                              onClick={() =>
                                handleSelectDestination({
                                  lat: Number(item.lat),
                                  lng: Number(item.lng),
                                  label: item.label,
                                })
                              }
                            >
                              <Clock size={17} className="waze-recent-ico" />
                              <div className="waze-recent-text">
                                <strong>{item.label}</strong>
                                {item.note && <small>{item.note}</small>}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()
                )}

                {!(
                  typeof window !== 'undefined' &&
                  (Boolean(window.Capacitor?.isNativePlatform?.()) ||
                    window.location.protocol === 'capacitor:')
                ) && (
                <button
                  type="button"
                  className="use-gps-link"
                  onClick={async () => {
                    let raw = '';
                    try {
                      if (navigator.clipboard?.readText) {
                        raw = (await navigator.clipboard.readText()) || '';
                      }
                    } catch {
                      raw = '';
                    }
                    if (!raw || !isExternalMapLink(raw)) {
                      raw =
                        window.prompt(
                          'Pega el enlace de Google Maps o Waze (ej. https://maps.app.goo.gl/... o https://waze.com/ul/...):',
                          raw
                        ) || '';
                    }
                    if (!raw.trim()) return;
                    showToast('Abriendo ubicación de Maps / Waze...');
                    try {
                      const resolved = await resolveExternalMapLink(raw);
                      const place = {
                        lat: resolved.lat,
                        lng: resolved.lng,
                        label: resolved.label,
                      };
                      handleSelectDestination(place);
                      showToast(
                        `📍 Destino cargado desde ${resolved.provider === 'waze' ? 'Waze' : 'Google Maps'}`
                      );
                    } catch (err) {
                      showToast(err?.message || 'No se pudo abrir ese enlace');
                    }
                  }}
                >
                  <MapPin size={13} />
                  <span>Abrir enlace de Google Maps / Waze</span>
                </button>
                )}
              </>
            )}
          </div>

          {routeError && <p className="error-text">{routeError}</p>}

          {/* Resumen de ruta e indicaciones paso a paso */}
          {route && (
            <div className="directions-panel">
              <div className="route-summary-card">
                <div>
                  <strong>{route.viaLabel || 'Ruta activa'}</strong>
                  <p>
                    {formatDuration(route.durationMin)} • {route.distanceKm} km
                    {route.etaText ? ` • Llegas ${route.etaText}` : ''}
                  </p>
                  {route.liveTraffic === false && route.travelMode !== 'walking' && (
                    <p>Tiempo estimado sin tráfico en vivo</p>
                  )}
                  <div className="route-summary-badges">
                    {route.travelMode !== 'walking' && (
                      <span className={`route-info-chip ${routeAlerts.tolls.length ? 'has-toll' : ''}`}>
                        💰 {formatRouteTolls(routeAlerts)}
                      </span>
                    )}
                    <span
                      className={`route-info-chip ${routeAlerts.cameras.length ? 'has-camera' : ''}`}
                      title={routeAlerts.cameras.map(({ title, speedLimit }) =>
                        speedLimit ? `${title} (${speedLimit} km/h)` : title
                      ).join(' · ')}
                    >
                      📷 {formatRouteCameras(routeAlerts.cameras, true)}
                    </span>
                  </div>
                  {route.blockedHits?.length > 0 && (
                    <div className="route-blocked-warning" role="alert">
                      ⛔ <strong>Vía cerrada en esta ruta:</strong>{' '}
                      {route.blockedHits[0].description || route.blockedHits[0].road_name || 'Sin paso'}
                      {route.blockedHits.length > 1
                        ? ` (+${route.blockedHits.length - 1} más)`
                        : ''}
                    </div>
                  )}
                  {route.avoidedClosedStreet && !route.blockedHits?.length && (
                    <div className="route-detour-badge">
                      ↪️ Desvío aplicado evitando vía cerrada
                    </div>
                  )}
                  {route.travelMode !== 'walking' && routeAlerts.tolls.length > 0 && (
                    <p className="route-toll-names">{formatTollNames(routeAlerts.tolls)}</p>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-clear-route"
                  onClick={() => {
                    resetDirections();
                    setDestination(null);
                    setDestQuery('');
                    setPreviewPlace(null);
                  }}
                >
                  Limpiar
                </button>
              </div>

              <button
                type="button"
                className={`btn-start-trip ${tripActive ? 'active' : ''}`}
                onClick={tripActive ? handleStopTrip : handleStartTrip}
              >
                <Navigation size={16} />
                <span>{tripActive ? 'Viaje en curso (Pausar)' : 'Iniciar viaje'}</span>
              </button>

              {routeAlternatives.length > 1 && (
                <div className="route-alt-list">
                  {routeAlternatives.map((alt, idx) => (
                    <button
                      key={`alt-pill-${idx}`}
                      type="button"
                      className={`route-alt-card ${idx === selectedRouteIdx ? 'active' : ''}`}
                      onClick={() => handleSelectRouteAlternative(idx)}
                    >
                      <div className="route-alt-card-left">
                        <strong>{alt.viaLabel || `Opción ${idx + 1}`}</strong>
                        <span>
                          {alt.liveTraffic === false && alt.travelMode !== 'walking'
                            ? 'Sin tráfico en vivo'
                            : alt.trafficDelayMin >= 10
                            ? `Tráfico intenso (+${alt.trafficDelayMin} min)`
                            : alt.trafficDelayMin >= 4
                              ? `Tráfico moderado (+${alt.trafficDelayMin} min)`
                              : idx === 0
                                ? 'Ruta recomendada'
                                : `Opción ${idx + 1}`}
                          {alt.etaText ? ` • Llegas ${alt.etaText}` : ''}
                        </span>
                        <span className="route-alt-alerts">
                          {alt.travelMode !== 'walking' && <>💰 {formatRouteTolls(alternativeAlerts[idx])} · </>}
                          📷 {formatRouteCameras(alternativeAlerts[idx].cameras)}
                        </span>
                      </div>
                      <div className={`route-alt-card-right traffic-${alt.trafficLevel || 'light'}`}>
                        <strong>{formatDuration(alt.durationMin)}</strong>
                        <span>{alt.distanceKm} km</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Barra rápida de servicios cercanos (oculta cuando el menú está abierto) */}
          {!menuOpen && (
          <div className="quick-services-strip" role="group" aria-label="Servicios cercanos en el mapa">
            <button
              type="button"
              className={`service-pill-btn ${showFuelLayer ? 'active' : ''}`}
              onClick={() => {
                setShowFuelLayer((v) => {
                  const next = !v;
                  showToast(next ? '⛽ Grifos y precios activados en el mapa' : 'Grifos ocultos');
                  return next;
                });
              }}
            >
              <span>⛽</span>
              <b>Grifos</b>
              <small>{nearbyFuelAll.length}</small>
            </button>

            <button
              type="button"
              className={`service-pill-btn ${showParkingLayer ? 'active' : ''}`}
              onClick={() => {
                setShowParkingLayer((v) => {
                  const next = !v;
                  showToast(
                    next
                      ? '🅿️ Estacionamientos cercanos activados en el mapa'
                      : 'Estacionamientos ocultos'
                  );
                  return next;
                });
              }}
            >
              <span>🅿️</span>
              <b>Parqueos</b>
              <small>{nearbyParkingAll.length}</small>
            </button>

            <button
              type="button"
              className={`service-pill-btn ${showAssistanceLayer ? 'active' : ''}`}
              onClick={() => {
                setShowAssistanceLayer((v) => {
                  const next = !v;
                  showToast(
                    next
                      ? '🆘 Asistencia vehicular activada'
                      : 'Asistencia vehicular oculta'
                  );
                  return next;
                });
              }}
            >
              <span>🆘</span>
              <b>Auxilio</b>
              <small>{nearbyAssistanceAll.length}</small>
            </button>
          </div>
          )}

          {/* Listas rápidas de Grifos y Estacionamientos cercanos */}
          {showFuelLayer && (nearbyFuelList.length > 0 || loadingOsmFuel) && (
            <div className="nearby-services-card">
              <strong>
                ⛽ Grifos cercanos{loadingOsmFuel ? ' (buscando...)' : ''}
              </strong>
              <div className="nearby-services-list">
                {nearbyFuelList.map((st) => (
                  <div key={`nf-${st.id}`} className="nearby-service-row">
                    <div>
                      <b>{st.name}</b>
                      <small>
                        {formatDistance(st.distM)}
                        {st.price_regular ? ` • Reg. S/${Number(st.price_regular).toFixed(2)}` : ''}
                        {st.price_glp ? ` • GLP S/${Number(st.price_glp).toFixed(2)}` : ''}
                        {st.price_gnv ? ` • GNV S/${Number(st.price_gnv).toFixed(2)}` : ''}
                        {!st.price_regular && !st.price_glp && !st.price_gnv
                          ? st.address
                            ? ` • ${st.address}`
                            : ' • Sin precio reportado'
                          : ''}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="btn-nearby-go"
                      onClick={() =>
                        handleSelectDestination({
                          lat: Number(st.latitude),
                          lng: Number(st.longitude),
                          label: st.name,
                        })
                      }
                    >
                      Ir
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {showParkingLayer && (nearbyParkingList.length > 0 || loadingOsmParking) && (
            <div className="nearby-services-card">
              <strong>
                🅿️ Estacionamientos cercanos{loadingOsmParking ? ' (buscando...)' : ''}
              </strong>
              <div className="nearby-services-list">
                {nearbyParkingList.map((lot) => {
                  const dot =
                    lot.availability === 'full'
                      ? '🔴'
                      : lot.availability === 'limited'
                        ? '🟠'
                        : '🟢';
                  return (
                    <div key={`np-${lot.id}`} className="nearby-service-row">
                      <div>
                        <b>
                          {dot} {lot.name}
                        </b>
                        <small>
                          {formatDistance(lot.distM)}
                          {lot.hourly_rate ? ` • S/${Number(lot.hourly_rate).toFixed(2)}/h` : ''}
                          {lot.schedule ? ` • ${lot.schedule}` : ''}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="btn-nearby-go"
                        onClick={() =>
                          handleSelectDestination({
                            lat: Number(lot.latitude),
                            lng: Number(lot.longitude),
                            label: lot.name,
                          })
                        }
                      >
                        Ir
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {showAssistanceLayer && (
            <div className="nearby-services-card assistance-card">
              <strong>
                🆘 Asistencia vehicular cercana{loadingOsmAssistance ? ' (buscando...)' : ''}
              </strong>
              <div className="emergency-pills">
                <a href="tel:105">🚓 105 Policía</a>
                <a href="tel:110">🛣️ 110 Carreteras</a>
                <a href="tel:116">🚒 116 Bomberos</a>
                <a href="tel:106">🚑 106 SAMU</a>
              </div>
              {nearestTollAssistance && (
                <div
                  style={{
                    marginTop: 8,
                    marginBottom: 8,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'rgba(220, 38, 38, 0.12)',
                    border: '1px solid rgba(248, 113, 113, 0.35)',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#fca5a5' }}>
                    🛣️ Grúa gratis del peaje más cercano ({formatDistance(nearestTollAssistance.distM)})
                  </div>
                  <div style={{ fontSize: 12, color: '#e2e8f0', marginTop: 2 }}>
                    {nearestTollAssistance.toll.title} • {nearestTollAssistance.concession.name}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    {nearestTollAssistance.concession.phones.map((p) => (
                      <a
                        key={`nt-${p.tel}`}
                        href={`tel:${p.tel}`}
                        className="btn-nearby-call"
                        style={{
                          width: 'auto',
                          padding: '4px 9px',
                          fontSize: 12,
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        📞 {p.label}
                      </a>
                    ))}
                  </div>
                </div>
              )}
              <div className="assistance-filter-row">
                {[
                  { id: 'all', label: 'Todos' },
                  { id: 'tow', label: '🚛 Grúas' },
                  { id: 'mechanic', label: '🔧 Mecánicos' },
                  { id: 'tire_shop', label: '🛞 Llantas' },
                  { id: 'roadside_aid', label: '🚨 Vial' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={assistanceFilter === f.id ? 'active' : ''}
                    onClick={() => setAssistanceFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="nearby-services-list">
                {nearbyAssistanceList.map((svc) => {
                  const badge =
                    svc.service_type === 'tow'
                      ? '🚛'
                      : svc.service_type === 'mechanic'
                        ? '🔧'
                        : svc.service_type === 'tire_shop'
                          ? '🛞'
                          : '🚨';
                  const telHref = svc.phone
                    ? `tel:${String(svc.phone).replace(/[^+\d]/g, '')}`
                    : null;
                  const waDigits = String(svc.whatsapp || '').replace(/\D+/g, '');
                  const locText = userPosition
                    ? ` Mi GPS: https://www.google.com/maps?q=${userPosition.lat.toFixed(6)},${userPosition.lng.toFixed(6)}`
                    : '';
                  const waHref = waDigits
                    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(
                        `Hola ${svc.name}, necesito asistencia vehicular desde Radar Perú.${locText}`
                      )}`
                    : null;
                  return (
                    <div key={`na-${svc.id}`} className="nearby-service-row">
                      <div>
                        <b>
                          {badge} {svc.name}
                        </b>
                        <small>
                          {formatDistance(svc.distM)}
                          {svc.schedule ? ` • ${svc.schedule}` : ''}
                          {svc.phone ? ` • ${svc.phone}` : ''}
                        </small>
                      </div>
                      <div className="nearby-service-btns">
                        {telHref && (
                          <a href={telHref} className="btn-nearby-call" title="Llamar">
                            📞
                          </a>
                        )}
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-nearby-wa"
                            title="WhatsApp con mi ubicación GPS"
                          >
                            💬
                          </a>
                        )}
                        <button
                          type="button"
                          className="btn-nearby-go"
                          onClick={() =>
                            handleSelectDestination({
                              lat: Number(svc.latitude),
                              lng: Number(svc.longitude),
                              label: svc.name,
                            })
                          }
                        >
                          Ir
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Área principal del mapa */}
      <main className="map-stage">
        {!drivingMode && (
          <button
            type="button"
            className={`desktop-sidebar-toggle ${desktopPanelCollapsed ? 'collapsed' : ''}`}
            onClick={() => {
              setDesktopPanelCollapsed((prev) => !prev);
              setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
            }}
            aria-label={desktopPanelCollapsed ? 'Mostrar panel lateral' : 'Ocultar panel lateral'}
            title={desktopPanelCollapsed ? 'Mostrar panel' : 'Ocultar panel'}
          >
            {desktopPanelCollapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
        )}

        {/* Botón flotante superior izquierdo ☰ y voz superior derecho estilo Waze */}
        {!drivingMode && (
          <>
            <button
              type="button"
              className={`waze-top-menu-fab ${menuOpen ? 'active' : ''}`}
              onClick={() => {
                setMenuOpen((v) => {
                  const next = !v;
                  if (next) {
                    setMenuSection('');
                    setMobileSheetOpen(true);
                    setDesktopPanelCollapsed(false);
                  }
                  return next;
                });
              }}
              aria-label="Abrir menú principal"
              title="Menú Radar Perú"
            >
              {menuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>

            <button
              type="button"
              className={`waze-top-voice-fab ${voiceAlerts ? 'active' : ''}`}
              onClick={() => setVoiceAlerts((v) => !v)}
              aria-label={voiceAlerts ? 'Silenciar voz' : 'Activar voz'}
              title={voiceAlerts ? 'Voz activada' : 'Voz silenciada'}
            >
              {voiceAlerts ? <Volume2 size={21} /> : <VolumeX size={21} />}
            </button>
          </>
        )}

        <RadarMap
          center={LIMA_CENTER}
          previewPlace={previewPlace}
          gpsActive={gpsActive}
          userPosition={userPosition}
          followGps={followGps}
          recenterGpsKey={recenterGpsKey}
          drivingView={drivingMode || tripActive}
          tripActive={tripActive}
          radars={visibleRadars}
          trafficIncidents={visibleTrafficIncidents}
          route={liveDisplayRoute}
          routeAlternatives={routeAlternatives}
          selectedRouteIdx={selectedRouteIdx}
          onSelectRoute={handleSelectRouteAlternative}
          origin={origin && origin.label !== 'Mi ubicación GPS' ? origin : null}
          destination={destination}
          onMoveOrigin={handleMoveOrigin}
          onMoveDestination={handleMoveDestination}
          onConfirmRadar={handleConfirmRadar}
          onReportRemovedRadar={handleReportRemovedRadar}
          onConfirmTrafficIncident={handleConfirmTrafficIncident}
          onClearTrafficIncident={handleClearTrafficIncident}
          onUploadRadarPhoto={handleUploadRadarPhoto}
          onMoveRadar={handleMoveRadar}
          onMoveTrafficIncident={handleMoveTrafficIncident}
          repositionMode={repositionMode}
          bearing={bearing}
          onBearingChange={setBearing}
          onZoomChange={setMapZoom}
          onMapClick={handleMapClick}
          showTrafficLayer={showTrafficLayer && isOnline}
          darkMode={mapDarkMode}
          showFuelLayer={showFuelLayer}
          showParkingLayer={showParkingLayer}
          showAssistanceLayer={showAssistanceLayer}
          fuelStations={allFuelStations}
          parkingLots={allParkingLots}
          roadsideServices={filteredRoadsideServices}
          onConfirmFuel={handleConfirmFuel}
          onUpdateFuelPrices={handleUpdateFuelPrices}
          onCreateFuel={handleCreateFuel}
          onUpdateParkingAvailability={handleUpdateParkingAvailability}
          onCreateParking={handleCreateParking}
          onConfirmAssistance={handleConfirmAssistance}
          onCreateAssistance={handleCreateAssistance}
          onUpdateAssistance={handleUpdateAssistance}
          canEditPlaces={canMoveRadars}
          onMovePlace={handleMovePlace}
          onDeletePlace={handleDeleteServerPlace}
          onNavigateToPlace={handleSelectDestination}
          onShareCurrentLocation={(loc) => handleSharePlace(loc, 'auto')}
        />

        <NavigationHud
          onGetDirections={destination && destQuery === destination.label && !route ? handleGetDirections : null}
          onShareDestination={destination ? (mode) => handleSharePlace(destination, mode) : null}
          calculatingDirections={calculatingDirections}
          directionsError={routeError}
          gpsActive={gpsActive}
          userPosition={userPosition}
          radarAlert={activeRadarAlert}
          trafficAlert={activeTrafficAlert}
          activeSpeedLimit={activeSpeedLimit}
          route={liveDisplayRoute}
          tripActive={tripActive}
          onStartTrip={handleStartTrip}
          onStopTrip={handleStopTrip}
          nextStep={liveNextStep}
          stepIndex={activeStepIdx}
          totalSteps={route?.steps?.length || 0}
          onPrevStep={() => setActiveStepIdx((i) => Math.max(0, i - 1))}
          onNextStep={() =>
            setActiveStepIdx((i) => Math.min((route?.steps?.length || 1) - 1, i + 1))
          }
        />

        {/* Botones flotantes táctiles para Android / tablet y giro de mapa */}
        <div className="floating-controls">
          <div className={`fab-menu-items ${fabMenuOpen ? 'open' : ''}`}>
            <div className="rotate-controls" title="Girar mapa (en celular también con 2 dedos; en PC con Shift + mouse)">
              <button
                type="button"
                className="fab fab-sm map-rotate-button"
                onClick={() => {
                  setAutoRotateGps(false);
                  setBearing((b) => b - 30);
                }}
                aria-label="Girar mapa a la izquierda"
                title="Girar izquierda (-30°)"
              >
                <RotateCcw size={18} />
              </button>
              <button
                type="button"
                className={`fab fab-sm ${autoRotateGps && gpsActive ? 'fab-active' : ''}`}
                onClick={() => {
                  if (bearing !== 0) {
                    setAutoRotateGps(false);
                    setBearing(0);
                    showToast('Mapa orientado al Norte');
                  } else {
                    setAutoRotateGps((v) => {
                      const next = !v;
                      showToast(next ? 'Auto-giro GPS activado' : 'Auto-giro GPS desactivado');
                      return next;
                    });
                  }
                  setFabMenuOpen(false);
                }}
                aria-label="Restablecer Norte / Auto-giro GPS"
                title="Tocar para orientar al Norte (o activar auto-giro GPS)"
              >
                <Compass
                  size={20}
                  style={{ transform: `rotate(${bearing}deg)`, transition: 'transform 0.2s ease' }}
                />
              </button>
              <button
                type="button"
                className="fab fab-sm map-rotate-button"
                onClick={() => {
                  setAutoRotateGps(false);
                  setBearing((b) => b + 30);
                }}
                aria-label="Girar mapa a la derecha"
                title="Girar derecha (+30°)"
              >
                <RotateCw size={18} />
              </button>
            </div>

            <button
              type="button"
              className={`fab ${isRecordingVoice ? 'fab-recording' : 'fab-mic'}`}
              onClick={() => {
                toggleVoiceRecording();
                setFabMenuOpen(false);
              }}
              title={
                isRecordingVoice
                  ? 'Detener y enviar reporte de voz'
                  : 'Grabar reporte por voz (cámara, policía, accidente)'
              }
            >
              {isRecordingVoice ? <Square size={20} /> : <Mic size={22} />}
            </button>
            <button
              type="button"
              className={`fab ${gpsActive ? 'fab-active' : ''} ${gpsHoldActive ? 'fab-holding' : ''}`}
              onPointerDown={handleGpsBtnPointerDown}
              onPointerUp={clearGpsHoldTimer}
              onPointerLeave={clearGpsHoldTimer}
              onPointerCancel={clearGpsHoldTimer}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => {
                if (gpsHoldFiredRef.current) {
                  gpsHoldFiredRef.current = false;
                  return;
                }
                handleCenterGps();
                setFabMenuOpen(false);
              }}
              title={
                gpsActive
                  ? 'Toca para centrar GPS • Mantén presionado 3s para apagar GPS'
                  : 'Activar GPS'
              }
            >
              <LocateFixed size={22} />
            </button>
            <button
              type="button"
              className="fab"
              onClick={() => {
                setMapPickTarget('report');
                showToast('Toca el mapa donde deseas reportar el radar');
                setFabMenuOpen(false);
              }}
              title="Reportar en el mapa"
            >
              <MapPinPlus size={22} />
            </button>
          </div>

          <button
            type="button"
            className={`fab fab-menu-toggle ${fabMenuOpen ? 'open' : ''} ${
              isRecordingVoice ? 'fab-recording' : ''
            }`}
            onClick={() => {
              if (isRecordingVoice) {
                toggleVoiceRecording();
              } else {
                setFabMenuOpen((v) => !v);
              }
            }}
            aria-label={
              isRecordingVoice
                ? 'Detener grabación de voz'
                : fabMenuOpen
                  ? 'Cerrar menú de herramientas'
                  : 'Abrir menú de herramientas'
            }
            title={
              isRecordingVoice
                ? 'Detener y enviar reporte de voz'
                : fabMenuOpen
                  ? 'Ocultar controles'
                  : 'Herramientas del mapa'
            }
          >
            {isRecordingVoice ? <Square size={20} /> : fabMenuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>

        {/* Panel de capas rápidas en Modo Conducción (autocierre 10 s) */}
        {drivingMode && quickLayersOpen && (
          <div className="driving-quick-report-bar" role="dialog" aria-label="Capas rápidas en conducción">
            <button
              type="button"
              className={`driving-qr-btn ${showTrafficLayer ? 'active' : ''}`}
              onClick={() => {
                setShowTrafficLayer((v) => !v);
                setQuickLayersTick((t) => t + 1);
              }}
            >
              <span>🚗</span>
              <span>Tráfico</span>
            </button>
            <button
              type="button"
              className={`driving-qr-btn ${showTrafficLights ? 'active' : ''}`}
              onClick={() => {
                setShowTrafficLights((v) => !v);
                setQuickLayersTick((t) => t + 1);
              }}
            >
              <span>🚦</span>
              <span>Semáforos</span>
            </button>
            <button
              type="button"
              className={`driving-qr-btn ${showSpeedBumps ? 'active' : ''}`}
              onClick={() => {
                setShowSpeedBumps((v) => !v);
                setQuickLayersTick((t) => t + 1);
              }}
            >
              <span>〰️</span>
              <span>Rompemuelles</span>
            </button>
            <button
              type="button"
              className={`driving-qr-btn ${showFuelLayer ? 'active' : ''}`}
              onClick={() => {
                setShowFuelLayer((v) => !v);
                setQuickLayersTick((t) => t + 1);
              }}
            >
              <span>⛽</span>
              <span>Grifos</span>
            </button>
          </div>
        )}

        {/* Panel de reporte rápido 1 toque en Modo Conducción (incluye micrófono de voz) */}
        {drivingMode && quickReportOpen && (
          <div className="driving-quick-report-bar" role="dialog" aria-label="Reporte rápido en ruta">
            <button type="button" className="driving-qr-btn" onClick={() => handleQuickDriveReport('police')}>
              <span>🚓</span>
              <span>Policía</span>
            </button>
            <button type="button" className="driving-qr-btn" onClick={() => handleQuickDriveReport('accident')}>
              <span>💥</span>
              <span>Accidente</span>
            </button>
            <button type="button" className="driving-qr-btn" onClick={() => handleQuickDriveReport('road_closed')}>
              <span>⛔</span>
              <span>Vía cerrada</span>
            </button>
            <button type="button" className="driving-qr-btn" onClick={() => handleQuickDriveReport('mobile_radar')}>
              <span>📡</span>
              <span>Radar móvil</span>
            </button>
            <button
              type="button"
              className={`driving-qr-btn ${isRecordingVoice ? 'recording' : ''}`}
              onClick={() => {
                toggleVoiceRecording();
                if (isRecordingVoice) setQuickReportOpen(false);
              }}
            >
              <span>{isRecordingVoice ? '⏹️' : '🎤'}</span>
              <span>{isRecordingVoice ? 'Enviar' : 'Voz'}</span>
            </button>
          </div>
        )}

        {/* Barra inferior de botones solo íconos para Modo Conducción */}
        {drivingMode && (
          <div className="driving-dock">
            <button
              type="button"
              className={`driving-btn ${voiceAlerts ? 'active' : ''}`}
              onClick={() => setVoiceAlerts((v) => !v)}
              aria-label={voiceAlerts ? 'Silenciar voz' : 'Activar voz'}
              title={voiceAlerts ? 'Voz ON' : 'Voz OFF'}
            >
              {voiceAlerts ? <Volume2 size={24} /> : <VolumeX size={24} />}
            </button>

            <button
              type="button"
              className={`driving-btn ${quickLayersOpen ? 'active' : 'primary'}`}
              onClick={() => {
                setQuickReportOpen(false);
                setQuickLayersOpen((v) => !v);
              }}
              aria-label="Capas del mapa (tráfico, semáforos, rompemuelles, grifos)"
              title="Capas del mapa"
            >
              <Layers size={24} />
            </button>

            <button
              type="button"
              className={`driving-btn ${isRecordingVoice ? 'exit' : quickReportOpen ? 'active' : ''}`}
              onClick={() => {
                setQuickLayersOpen(false);
                setQuickReportOpen((v) => !v);
              }}
              aria-label="Reporte rápido en el mapa"
              title="Reporte rápido (1 toque)"
            >
              {isRecordingVoice ? <Square size={22} /> : <MapPinPlus size={24} />}
            </button>

            <button
              type="button"
              className="driving-btn exit"
              onClick={() => {
                trySaveLearnedTripTrace(true);
                setQuickReportOpen(false);
                setQuickLayersOpen(false);
                stopBackgroundSession();
                drivingDismissedRef.current = true;
                setAutoRotateGps(false);
                setBearing(0);
                finishTripAndReset();
                showToast('Viaje finalizado');
              }}
              aria-label="Finalizar viaje y limpiar ruta"
              title="Finalizar viaje"
            >
              <X size={24} />
            </button>
          </div>
        )}

        {updateBanner && (
          <div
            role="status"
            style={{
              position: 'fixed',
              top: 'calc(10px + env(safe-area-inset-top, 0px))',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 1400,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: 'rgba(15, 23, 42, 0.95)',
              color: '#f8fafc',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              borderRadius: '14px',
              padding: '8px 12px',
              fontSize: '0.8rem',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
              maxWidth: 'calc(100vw - 24px)',
            }}
          >
            <span>🚀 Nueva versión FADE v{updateBanner.version}</span>
            <a
              href={updateBanner.url}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                background: '#2563eb',
                color: '#ffffff',
                padding: '4px 10px',
                borderRadius: '8px',
                fontWeight: 700,
                textDecoration: 'none',
                whiteSpace: 'nowrap',
              }}
            >
              Descargar
            </a>
            <button
              type="button"
              onClick={() => setUpdateBanner(null)}
              aria-label="Cerrar aviso"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                fontSize: '1rem',
                padding: '0 4px',
              }}
            >
              ✕
            </button>
          </div>
        )}

        {!isOnline && (
          <div className="offline-map-pill" role="status">
            <span className="offline-dot" />
            <span>Sin señal • GPS y mapa en caché activos</span>
          </div>
        )}

        {isRecordingVoice && (
          <button
            type="button"
            className="voice-recording-banner"
            onClick={toggleVoiceRecording}
          >
            <span className="rec-dot" />
            <div>
              <strong>Grabando reporte de voz... (toca para enviar)</strong>
              {voiceTranscriptLive && <small>“{voiceTranscriptLive}”</small>}
            </div>
          </button>
        )}

        {pendingRadarMove && (
          <div className="move-confirm-bar" role="dialog" aria-label="Confirmar reubicación">
            <div className="move-confirm-info">
              <strong>¿Confirmar nueva ubicación?</strong>
              <span>
                {pendingRadarMove.title} ({pendingRadarMove.lat.toFixed(5)},{' '}
                {pendingRadarMove.lng.toFixed(5)})
              </span>
            </div>
            <div className="move-confirm-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={savingRadarMove}
                onClick={handleCancelRadarMove}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={savingRadarMove}
                onClick={handleConfirmRadarMove}
              >
                {savingRadarMove ? 'Guardando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        )}

        {toast && <div className="toast-banner">{toast}</div>}
      </main>

      {reportCoords && (
        <ReportModal
          coords={reportCoords}
          onClose={() => setReportCoords(null)}
          onSubmitRadar={handleCreateRadar}
          onSubmitTraffic={handleCreateTraffic}
          onSubmitFuel={handleCreateFuel}
          onSubmitParking={handleCreateParking}
          onSubmitAssistance={handleCreateAssistance}
          speedCorrections={speedCorrections}
          onSaveSpeedCorrection={saveSpeedCorrection}
          currentRoadInfo={roadSpeedInfo}
        />
      )}

      <PermissionsModal
        open={permissionsOpen}
        statuses={permStatuses}
        busyKey={permBusyKey}
        onRequestGps={handleRequestGps}
        onRequestCamera={handleRequestCamera}
        onRequestAudio={handleRequestAudio}
        onRequestAll={handleRequestAllPermissions}
        onClose={() => {
          markPermissionsPrompted();
          setPermissionsOpen(false);
        }}
      />

      {tripRatingModal && (
        <div className="modal-backdrop">
          <form className="trip-rating-modal" onSubmit={handleSubmitTripRating}>
            <div className="trip-rating-badge">
              <Flag size={26} />
            </div>
            <h3>¡Has llegado a tu destino!</h3>
            <p className="trip-rating-dest">{tripRatingModal.destinationLabel}</p>
            <p className="trip-rating-sub">
              Tu viaje se ha dado por finalizado. ¿Cómo trabajó Radar Perú en esta ruta?
            </p>

            <div className="star-rating-row" role="radiogroup" aria-label="Calificación del viaje">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  className={`star-btn ${star <= tripRatingModal.rating ? 'active' : ''}`}
                  onClick={() =>
                    setTripRatingModal((prev) => (prev ? { ...prev, rating: star } : prev))
                  }
                  aria-label={`${star} estrellas`}
                >
                  <Star
                    size={34}
                    fill={star <= tripRatingModal.rating ? '#facc15' : 'none'}
                    stroke={star <= tripRatingModal.rating ? '#facc15' : '#64748b'}
                  />
                </button>
              ))}
            </div>

            <div className="star-rating-label">
              {tripRatingModal.rating === 5 && '5 ★ — ¡Excelente!'}
              {tripRatingModal.rating === 4 && '4 ★ — Muy bien'}
              {tripRatingModal.rating === 3 && '3 ★ — Aceptable'}
              {tripRatingModal.rating === 2 && '2 ★ — Regular, puede mejorar'}
              {tripRatingModal.rating === 1 && '1 ★ — Trabajó muy mal'}
            </div>

            <input
              type="text"
              className="trip-rating-comment"
              placeholder="Comentario opcional (ej. ruta rápida, tráfico preciso...)"
              maxLength={250}
              value={tripRatingModal.comment}
              onChange={(e) =>
                setTripRatingModal((prev) =>
                  prev ? { ...prev, comment: e.target.value } : prev
                )
              }
            />

            <div className="trip-rating-actions">
              <button
                type="submit"
                className="btn-primary trip-rating-submit"
                disabled={submittingRating}
              >
                {submittingRating ? 'Enviando...' : 'Enviar calificación y finalizar'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  finishTripAndReset();
                  showToast('Viaje finalizado.');
                }}
              >
                Omitir y finalizar
              </button>
            </div>
          </form>
        </div>
      )}

      {gmailOnboardingOpen && !gmailAccount?.email && (
        <div className="modal-backdrop">
          <div className="trip-rating-modal" role="dialog" aria-label="Conectar cuenta Gmail">
            <div className="trip-rating-badge">
              <ShieldAlert size={26} />
            </div>
            <h3>Bienvenido a FADE</h3>
            <p className="trip-rating-dest">Frecuencia de Alerta y Detección Exacta</p>
            <p className="trip-rating-sub">
              Conecta el correo Gmail de tu dispositivo para sincronizar Mi Casa, Mi Trabajo,
              favoritos y reportes entre tu celular, tablet y PC.
            </p>

            {hasNativeGooglePicker && (
              <button
                type="button"
                className="btn-primary trip-rating-submit"
                disabled={onboardingBusy}
                onClick={handlePickDeviceGmail}
              >
                {onboardingBusy ? 'Conectando...' : '📧 Elegir Gmail de este dispositivo'}
              </button>
            )}

            <form
              style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '8px' }}
              onSubmit={(e) => {
                e.preventDefault();
                completeGmailOnboarding(onboardingEmail);
              }}
            >
              <input
                type="email"
                className="trip-rating-comment"
                placeholder="tucorreo@gmail.com"
                autoComplete="email"
                value={onboardingEmail}
                onChange={(e) => setOnboardingEmail(e.target.value)}
              />
              {onboardingError && <p className="error-text">{onboardingError}</p>}
              <button
                type="submit"
                className={hasNativeGooglePicker ? 'btn-secondary' : 'btn-primary trip-rating-submit'}
                disabled={onboardingBusy}
              >
                {onboardingBusy ? 'Sincronizando...' : 'Conectar correo Gmail'}
              </button>
            </form>

            <button
              type="button"
              className="btn-secondary"
              style={{ width: '100%' }}
              onClick={dismissGmailOnboarding}
            >
              Ahora no
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
