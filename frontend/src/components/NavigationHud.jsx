import { AlertTriangle, Compass, Navigation, OctagonAlert, Share2 } from 'lucide-react';
import { formatDistance } from '../services/navigation';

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
}) {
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
