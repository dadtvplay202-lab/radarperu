import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Compass, Navigation, OctagonAlert, Share2, X } from 'lucide-react';
import { formatDistance, formatDuration } from '../services/navigation';
import { VOICE_STARTED_EVENT } from '../services/voice';

const CONTROL_LABELS = {
  speed_camera: '📷 Cámara de velocidad',
  red_light_camera: '🚦 Cámara de semáforo',
  mobile_radar: '📡 Radar móvil',
  police_control: '🚓 Control policial',
  school_zone: '🚸 Zona escolar',
  hazard: '⚠️ Peligro vial',
  toll_booth: '💰 Peaje',
  speed_bump: '〰️ Rompemuelles / Bache',
};

const TRAFFIC_ALERT_LABELS = {
  road_closed: '⛔ Vía cerrada',
  accident: '💥 Accidente en la vía',
  construction: '🚧 Obras en la pista',
  detour: '↪️ Desvío en la ruta',
  broken_vehicle: '🔧 Vehículo averiado',
  congestion: '🚗 Congestión vehicular',
  weather: '🌧️ Clima adverso',
  flooded_street: '🌊 Calle inundada',
};

function SwipeDismissBar({ children, onDismiss }) {
  const dragRef = useRef({ active: false, startX: 0, startY: 0, dx: 0, dy: 0 });
  const [offset, setOffset] = useState({ x: 0, y: 0, dragging: false });

  const startDrag = (clientX, clientY, target) => {
    if (target?.closest?.('button, a, input')) return;
    dragRef.current = { active: true, startX: clientX, startY: clientY, dx: 0, dy: 0 };
    setOffset({ x: 0, y: 0, dragging: true });
  };

  const moveDrag = (clientX, clientY) => {
    if (!dragRef.current.active) return;
    const dx = clientX - dragRef.current.startX;
    const dy = clientY - dragRef.current.startY;
    dragRef.current.dx = dx;
    dragRef.current.dy = dy;
    setOffset({ x: dx, y: dy, dragging: true });
  };

  const endDrag = () => {
    if (!dragRef.current.active) return;
    const { dx, dy } = dragRef.current;
    dragRef.current.active = false;
    if (Math.hypot(dx, dy) >= 55) {
      setOffset({ x: 0, y: 0, dragging: false });
      onDismiss();
    } else {
      setOffset({ x: 0, y: 0, dragging: false });
    }
  };

  const dist = Math.hypot(offset.x, offset.y);
  const opacity = offset.dragging ? Math.max(0.25, 1 - dist / 140) : 1;

  return (
    <div
      className="hud-route-bar hud-route-bar-dismissible"
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        opacity,
        transition: offset.dragging ? 'none' : 'transform 0.2s ease, opacity 0.2s ease',
      }}
      onTouchStart={(e) => {
        const t = e.touches?.[0];
        if (t) startDrag(t.clientX, t.clientY, e.target);
      }}
      onTouchMove={(e) => {
        const t = e.touches?.[0];
        if (t && dragRef.current.active) {
          moveDrag(t.clientX, t.clientY);
        }
      }}
      onTouchEnd={endDrag}
      onTouchCancel={endDrag}
      onPointerDown={(e) => {
        if (e.pointerType === 'touch') return;
        startDrag(e.clientX, e.clientY, e.target);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'touch') return;
        moveDrag(e.clientX, e.clientY);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <button
        type="button"
        className="hud-bar-close"
        onClick={onDismiss}
        aria-label="Cerrar aviso"
        title="Cerrar"
      >
        <X size={14} />
      </button>
      {children}
    </div>
  );
}

export default function NavigationHud({
  gpsActive,
  userPosition,
  radarAlert,
  trafficAlert,
  activeSpeedLimit,
  route,
  tripActive = false,
  onGetDirections,
  onShareDestination,
  calculatingDirections,
  directionsError,
  onStartTrip,
  onStopTrip,
  nextStep,
  stepIndex = 0,
  totalSteps = 0,
  onPrevStep,
  onNextStep,
}) {
  const [spokenMessage, setSpokenMessage] = useState('');
  const [routeBarVisible, setRouteBarVisible] = useState(false);

  useEffect(() => {
    let hideTimer;
    const WARNING_VOICE_RE =
      /exceso de velocidad|l[ií]mite permitido|c[aá]mara|radar|control policial|punto de control|v[ií]a cerrada|accidente|obra en la v[ií]a|veh[ií]culo averiado|congesti[oó]n|desv[ií]o/i;

    function showSpokenMessage(event) {
      const text = String(event.detail || '');
      if (WARNING_VOICE_RE.test(text)) {
        clearTimeout(hideTimer);
        setSpokenMessage('');
        return;
      }
      clearTimeout(hideTimer);
      setSpokenMessage(text);
      hideTimer = setTimeout(() => setSpokenMessage(''), 10_000);
    }

    window.addEventListener(VOICE_STARTED_EVENT, showSpokenMessage);
    return () => {
      window.removeEventListener(VOICE_STARTED_EVENT, showSpokenMessage);
      clearTimeout(hideTimer);
    };
  }, []);

  // Mostrar la tarjeta de ruta SOLO cuando el viaje ha iniciado (tripActive)
  useEffect(() => {
    if (!tripActive || !route) {
      setRouteBarVisible(false);
      return undefined;
    }
    setRouteBarVisible(true);
    const timer = setTimeout(() => setRouteBarVisible(false), 10_000);
    return () => clearTimeout(timer);
  }, [tripActive, route, stepIndex, nextStep?.instruction]);

  const speedKmh = userPosition?.speedKmh ?? 0;
  const isSpeeding = gpsActive && activeSpeedLimit > 0 && speedKmh > activeSpeedLimit;
  const showControlCard = Boolean(radarAlert);
  const isUrgentControl = Boolean(radarAlert && radarAlert.distanceMeters <= 300);
  const proximityPct = radarAlert
    ? Math.max(8, Math.min(100, Math.round(((300 - radarAlert.distanceMeters) / 300) * 100)))
    : 0;

  return (
    <div className="hud-container">
      {/* Aviso cuando superas el límite permitido */}
      {isSpeeding && (
        <div className="hud-speeding-alert" role="alert">
          <OctagonAlert size={22} />
          <div>
            <strong>¡Exceso de velocidad! ({speedKmh} km/h)</strong>
            <span>Reduce la velocidad al límite permitido de {activeSpeedLimit} km/h</span>
          </div>
        </div>
      )}

      {/* Alerta inteligente de cámara de velocidad / semáforo / punto de control */}
      {showControlCard && (
        <div className={`hud-alert ${isUrgentControl ? 'urgent' : 'upcoming'}`} role="alert">
          <AlertTriangle size={22} />
          <div className="hud-alert-body">
            <div className="hud-alert-top">
              <strong>
                {CONTROL_LABELS[radarAlert.type] || 'Punto de control'} a{' '}
                {formatDistance(radarAlert.distanceMeters)}
              </strong>
              {radarAlert.speed_limit_kmh && (
                <span className="hud-limit-chip">Máx {radarAlert.speed_limit_kmh} km/h</span>
              )}
            </div>
            <span>{radarAlert.title}</span>
            <div className="proximity-bar">
              <div className="proximity-fill" style={{ width: `${proximityPct}%` }} />
            </div>
          </div>
        </div>
      )}

      {/* Alerta de incidente de tráfico / vía cerrada sobre la ruta marcada */}
      {trafficAlert && (
        <div className="hud-alert upcoming" role="alert">
          <AlertTriangle size={22} />
          <div className="hud-alert-body">
            <div className="hud-alert-top">
              <strong>
                {TRAFFIC_ALERT_LABELS[trafficAlert.category] || '⚠️ Altercado en la ruta'} a{' '}
                {formatDistance(trafficAlert.distanceMeters)}
              </strong>
            </div>
            <span>{trafficAlert.description || trafficAlert.road_name || 'Precaución en tu ruta'}</span>
          </div>
        </div>
      )}

      {tripActive && spokenMessage && !isSpeeding && !showControlCard && !trafficAlert && (
        <SwipeDismissBar onDismiss={() => setSpokenMessage('')}>
          <div className="hud-instruction">{spokenMessage}</div>
        </SwipeDismissBar>
      )}

      {/* Indicaciones de ruta (solo visibles cuando se ha iniciado el viaje) */}
      {tripActive && route && routeBarVisible && (
        <SwipeDismissBar onDismiss={() => setRouteBarVisible(false)}>
          {!spokenMessage && (
            <div className="hud-instruction">
              <Navigation size={18} />
              <div>
                <span>{nextStep?.instruction || 'Sigue la ruta trazada'}</span>
                {nextStep?.distanceMeters > 0 && (
                  <small className="hud-step-dist">
                    En {formatDistance(nextStep.distanceMeters)}
                  </small>
                )}
              </div>
            </div>
          )}

          <div className="hud-right-col">
            <div className="hud-metrics">
              <span>{route.distanceKm} km</span>
              <span>•</span>
              <span>{formatDuration(route.durationMin)}</span>
              {route.etaText && (
                <>
                  <span>•</span>
                  <span>Llegas {route.etaText}</span>
                </>
              )}
            </div>

            {totalSteps > 1 && (
              <div className="hud-step-nav">
                <button
                  type="button"
                  onClick={onPrevStep}
                  disabled={stepIndex <= 0}
                  aria-label="Indicación anterior"
                >
                  ‹
                </button>
                <span>
                  {stepIndex + 1}/{totalSteps}
                </span>
                <button
                  type="button"
                  onClick={onNextStep}
                  disabled={stepIndex >= totalSteps - 1}
                  aria-label="Siguiente indicación"
                >
                  ›
                </button>
              </div>
            )}
          </div>
        </SwipeDismissBar>
      )}

      {onGetDirections && (
        <div className="hud-trip-cta hud-trip-cta-row">
          <button type="button" className="btn-hud-start-trip" onClick={onGetDirections} disabled={calculatingDirections}>
            <Navigation size={16} />
            <span>{calculatingDirections ? 'Calculando…' : 'Cómo llegar'}</span>
          </button>
          {onShareDestination && (
            <>
              <button
                type="button"
                className="btn-hud-share"
                onClick={() => onShareDestination('whatsapp')}
                title="Enviar ubicación por WhatsApp"
              >
                <span>WhatsApp</span>
              </button>
              <button
                type="button"
                className="btn-hud-share secondary"
                onClick={() => onShareDestination('auto')}
                title="Compartir o copiar enlace"
              >
                <Share2 size={15} />
                <span>Compartir</span>
              </button>
            </>
          )}
          {directionsError && <p role="alert" className="hud-route-bar">{directionsError}</p>}
        </div>
      )}

      {route && (onStartTrip || onStopTrip) && (
        <div className="hud-trip-cta">
          {!tripActive ? (
            <button type="button" className="btn-hud-start-trip" onClick={onStartTrip}>
              <Navigation size={16} />
              <span>Iniciar viaje</span>
            </button>
          ) : (
            <button type="button" className="btn-hud-stop-trip" onClick={onStopTrip}>
              <span>Viaje en curso • Pausar</span>
            </button>
          )}
        </div>
      )}

      {/* Velocímetro GPS + Señal de límite de velocidad de la vía */}
      <div className="hud-speed-cluster">
        {activeSpeedLimit > 0 && (
          <div className="speed-limit-sign" title="Límite máximo permitido en esta vía">
            <span className="sign-num">{activeSpeedLimit}</span>
            <span className="sign-label">MÁX</span>
          </div>
        )}

        <div className={`hud-speedometer ${gpsActive ? 'active' : ''} ${isSpeeding ? 'speeding' : ''}`}>
          <div className="speed-value">{speedKmh}</div>
          <div className="speed-unit">km/h</div>
          <div className="gps-badge">
            <Compass size={12} />
            <span>{gpsActive ? 'GPS activo' : 'GPS en espera'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
