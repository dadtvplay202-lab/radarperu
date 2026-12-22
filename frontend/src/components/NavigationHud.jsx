import { memo } from 'react';
import { AlertTriangle, Navigation, OctagonAlert, Share2 } from 'lucide-react';
import { formatDistance, formatDuration } from '../services/navigation';
import { useLiveGpsPosition } from '../services/gpsStore';

const CONTROL_LABELS = {
  speed_camera: '📷 Cámara de velocidad',
  red_light_camera: '🚦 Cámara de semáforo',
  mobile_radar: '📡 Radar móvil',
  police_control: '🚓 Control policial',
  school_zone: '🚸 Zona escolar',
  hazard: '⚠️ Peligro vial',
  toll_booth: '💰 Peaje',
  speed_bump: '〰️ Rompemuelles / Bache',
  traffic_light: '🚦 Semáforo',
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

const LiveSpeedingBanner = memo(function LiveSpeedingBanner({
  gpsActive,
  activeSpeedLimit,
  fallbackSpeed = 0,
}) {
  const livePos = useLiveGpsPosition();
  const speedKmh = livePos?.speedKmh ?? fallbackSpeed;
  const isSpeeding = gpsActive && activeSpeedLimit > 0 && speedKmh > activeSpeedLimit;
  if (!isSpeeding) return null;

  return (
    <div className="hud-speeding-alert" role="alert">
      <OctagonAlert size={22} />
      <div>
        <strong>¡Exceso de velocidad! ({speedKmh} km/h)</strong>
        <span>Reduce la velocidad al límite permitido de {activeSpeedLimit} km/h</span>
      </div>
    </div>
  );
});

const LiveSpeedometer = memo(function LiveSpeedometer({
  gpsActive,
  activeSpeedLimit,
  fallbackSpeed = 0,
}) {
  const livePos = useLiveGpsPosition();
  const speedKmh = livePos?.speedKmh ?? fallbackSpeed;
  const isSpeeding = gpsActive && activeSpeedLimit > 0 && speedKmh > activeSpeedLimit;

  return (
    <div className="hud-speed-cluster">
      <div
        className={`hud-speedometer ${gpsActive ? 'active' : ''} ${isSpeeding ? 'speeding' : ''}`}
        title={gpsActive ? 'Velocidad GPS en vivo' : 'GPS en espera'}
      >
        <div className="hud-speed-ring" aria-hidden="true" />
        <div className="hud-speed-core">
          <div className="speed-value">{speedKmh}</div>
          <div className="speed-unit">km/h</div>
        </div>

        {activeSpeedLimit > 0 && (
          <div className="speed-limit-sign" title={`Límite máximo: ${activeSpeedLimit} km/h`}>
            <span className="sign-num">{activeSpeedLimit}</span>
          </div>
        )}
      </div>
    </div>
  );
});

function NavigationHud({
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
}) {
  const fallbackSpeed = userPosition?.speedKmh ?? 0;
  const showControlCard = Boolean(radarAlert);
  const isUrgentControl = Boolean(radarAlert && radarAlert.distanceMeters <= 300);
  const proximityPct = radarAlert
    ? Math.max(8, Math.min(100, Math.round(((300 - radarAlert.distanceMeters) / 300) * 100)))
    : 0;

  return (
    <div className="hud-container">
      {/* Aviso cuando superas el límite permitido (suscrito directo al GPS sin re-renderizar App) */}
      <LiveSpeedingBanner
        gpsActive={gpsActive}
        activeSpeedLimit={activeSpeedLimit}
        fallbackSpeed={fallbackSpeed}
      />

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

      {onGetDirections && (
        <div className="hud-trip-cta hud-trip-cta-row">
          <button type="button" className="btn-hud-start-trip" onClick={onGetDirections} disabled={calculatingDirections}>
            <Navigation size={16} />
            <span>{calculatingDirections ? 'Calculando…' : 'Cómo llegar'}</span>
          </button>
          {onShareDestination && (
            <button
              type="button"
              className="btn-hud-share secondary"
              onClick={() => onShareDestination('auto')}
              title="Compartir o copiar enlace"
            >
              <Share2 size={15} />
              <span>Compartir</span>
            </button>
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
            <div className="hud-trip-eta-pill" role="status" aria-live="polite">
              <strong>{formatDuration(route.durationMin)}</strong>
              <span className="hud-eta-sep">•</span>
              <span>
                {Number(route.distanceKm) < 1
                  ? formatDistance(Number(route.distanceKm) * 1000)
                  : `${Number(route.distanceKm).toFixed(1)} km`}
              </span>
              {route.etaText && (
                <>
                  <span className="hud-eta-sep">•</span>
                  <span className="hud-eta-clock">{route.etaText}</span>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Velocímetro circular estilo Waze + Señal de límite superpuesta */}
      <LiveSpeedometer
        gpsActive={gpsActive}
        activeSpeedLimit={activeSpeedLimit}
        fallbackSpeed={fallbackSpeed}
      />
    </div>
  );
}

export default memo(NavigationHud);
