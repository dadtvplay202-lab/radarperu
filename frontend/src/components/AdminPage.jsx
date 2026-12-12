import { useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Award,
  Check,
  Laptop,
  Lock,
  Mail,
  Map as MapIcon,
  Mic,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Star,
  Tablet,
  Trash2,
} from 'lucide-react';
import { CircleMarker, MapContainer, Popup, TileLayer } from 'react-leaflet';
import {
  approveVoiceReport,
  deleteVoiceReport,
  fetchAdminOverview,
  rejectVoiceReport,
  setUserRadarPermission,
} from '../services/api';
import CollaboratorsAdminSection from './CollaboratorsAdminSection';

const PERM_LABEL = {
  granted: 'Sí',
  denied: 'No',
  prompt: 'Pend.',
  unsupported: 'N/D',
};

function VoiceReportAudio({ url }) {
  const [failed, setFailed] = useState(false);
  if (!url) return <p className="error-text">Este reporte no tiene un archivo de audio.</p>;

  return (
    <>
      <audio
        controls
        preload="none"
        src={url}
        className="admin-audio-player"
        onError={() => setFailed(true)}
        onPlaying={() => setFailed(false)}
      />
      {failed && <p role="status" className="error-text">No se pudo reproducir el archivo de este reporte.</p>}
    </>
  );
}

function DeviceIcon({ type }) {
  if (type === 'mobile') return <Smartphone size={16} />;
  if (type === 'tablet') return <Tablet size={16} />;
  return <Laptop size={16} />;
}

function formatAgo(secondsAgo) {
  const s = Number(secondsAgo ?? 0);
  if (s < 60) return `Hace ${Math.max(1, s)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `Hace ${m} min`;
  const h = Math.floor(m / 60);
  return `Hace ${h} h`;
}

export default function AdminPage() {
  const [pin, setPin] = useState('');
  const [unlockedPin, setUnlockedPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('devices'); // 'devices' | 'users' | 'map' | 'voice'
  const [voiceEdits, setVoiceEdits] = useState({});
  const [busyVoiceId, setBusyVoiceId] = useState(null);
  const [busyUserEmail, setBusyUserEmail] = useState('');
  const [newAllowedEmail, setNewAllowedEmail] = useState('');

  const loadOverview = async (pinToUse) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAdminOverview(pinToUse);
      setData(res);
      setUnlockedPin(pinToUse);
    } catch (err) {
      setError(err.message || 'No se pudo cargar el Panel Admin');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = (e) => {
    e.preventDefault();
    if (!pin.trim()) return;
    loadOverview(pin.trim());
  };

  const summary = data?.summary || {};
  const devices = data?.devices || [];
  const users = data?.users || [];
  const recentTracks = data?.recent_tracks || [];
  const voiceReports = data?.voice_reports || [];
  const tripRatings = data?.trip_ratings || [];
  const mapCenter = recentTracks.length
    ? [Number(recentTracks[0].latitude), Number(recentTracks[0].longitude)]
    : [-12.046374, -77.042793];

  const getVoiceDraft = (vr) =>
    voiceEdits[vr.id] || {
      type: vr.suggested_type || 'speed_camera',
      title: vr.transcript ? vr.transcript.slice(0, 80) : '',
      speed_limit_kmh: vr.suggested_speed_limit ?? '',
      description: vr.transcript || '',
    };

  const updateVoiceDraft = (id, patch) => {
    setVoiceEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), ...patch },
    }));
  };

  const handleApproveVoice = async (vr) => {
    const draft = getVoiceDraft(vr);
    const trafficCats = ['congestion', 'accident', 'broken_vehicle', 'road_closed', 'construction', 'detour', 'weather'];
    setBusyVoiceId(vr.id);
    try {
      await approveVoiceReport(vr.id, unlockedPin, {
        target: trafficCats.includes(draft.type) ? 'traffic' : 'radar',
        type: draft.type,
        title: draft.title,
        speed_limit_kmh: draft.speed_limit_kmh !== '' ? Number(draft.speed_limit_kmh) : null,
        description: draft.description,
      });
      await loadOverview(unlockedPin);
    } catch (err) {
      setError(err.message || 'No se pudo aprobar el reporte');
    } finally {
      setBusyVoiceId(null);
    }
  };

  const handleRejectVoice = async (vr) => {
    setBusyVoiceId(vr.id);
    try {
      await rejectVoiceReport(vr.id, unlockedPin);
      await loadOverview(unlockedPin);
    } catch (err) {
      setError(err.message || 'No se pudo rechazar el reporte');
    } finally {
      setBusyVoiceId(null);
    }
  };

  const handleDeleteVoice = async (vr) => {
    if (!window.confirm('¿Eliminar permanentemente este audio y su registro?')) {
      return;
    }
    setBusyVoiceId(vr.id);
    try {
      await deleteVoiceReport(vr.id, unlockedPin);
      await loadOverview(unlockedPin);
    } catch (err) {
      setError(err.message || 'No se pudo eliminar el audio');
    } finally {
      setBusyVoiceId(null);
    }
  };

  const handleToggleUserRadarPermission = async (email, nextAllowed) => {
    setBusyUserEmail(email);
    setError('');
    try {
      await setUserRadarPermission(email, nextAllowed, unlockedPin);
      await loadOverview(unlockedPin);
    } catch (err) {
      setError(err.message || 'No se pudo actualizar el permiso del usuario');
    } finally {
      setBusyUserEmail('');
    }
  };

  const handleAuthorizeNewEmail = async (e) => {
    e.preventDefault();
    const clean = newAllowedEmail.trim().toLowerCase();
    if (!clean.includes('@')) return;
    await handleToggleUserRadarPermission(clean, true);
    setNewAllowedEmail('');
  };

  return (
    <div className="admin-page-shell">
      <header className="admin-page-header">
        <div className="admin-page-brand">
          <ShieldCheck size={22} />
          <div>
            <h1>Panel Admin — Radar Perú</h1>
            <span>Dispositivos activos, cuentas Gmail y permisos</span>
          </div>
        </div>

        <div className="admin-header-actions">
          {unlockedPin && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => loadOverview(unlockedPin)}
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? 'spin' : ''} />
              <span>Actualizar</span>
            </button>
          )}
          <a href="/" className="btn-secondary admin-back-link">
            <ArrowLeft size={15} />
            <span>Ir al mapa</span>
          </a>
        </div>
      </header>

      <main className="admin-page-main">
        {!data ? (
          <form onSubmit={handleLogin} className="admin-login-card">
            <div className="admin-login-title">
              <Lock size={20} />
              <h2>Acceso Administrador</h2>
            </div>
            <p className="perms-intro">
              Ingresa tu clave de administrador (<code>ADMIN_PIN</code> en{' '}
              <code>backend/.env</code>) para monitorear celulares activos, correos Gmail y
              permisos.
            </p>
            <div className="admin-pin-row">
              <input
                type="password"
                placeholder="Clave de administrador"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                autoFocus
              />
              <button type="submit" className="btn-primary" disabled={loading}>
                {loading ? 'Verificando...' : 'Ingresar'}
              </button>
            </div>
            {error && <p className="error-text">{error}</p>}
          </form>
        ) : (
          <div className="admin-page-content">
            <section className="admin-kpi-grid admin-kpi-grid-4">
              <div className="admin-kpi">
                <Activity size={18} />
                <strong>{summary.active_devices ?? 0}</strong>
                <span>Activos ahora ({summary.active_mobiles ?? 0} celulares)</span>
              </div>
              <div className="admin-kpi">
                <Mail size={18} />
                <strong>{summary.connected_emails ?? 0}</strong>
                <span>Correos Gmail conectados</span>
              </div>
              <div className="admin-kpi">
                <Smartphone size={18} />
                <strong>{summary.total_devices ?? 0}</strong>
                <span>Dispositivos registrados</span>
              </div>
              <div className="admin-kpi">
                <ShieldCheck size={18} />
                <strong>
                  {summary.perm_gps_granted ?? 0} / {summary.perm_camera_granted ?? 0} /{' '}
                  {summary.perm_audio_granted ?? 0}
                </strong>
                <span>Permisos GPS / Cámara / Audio</span>
              </div>
            </section>

            <div className="admin-layout">
              <aside className="admin-sidebar" aria-label="Submenú del panel administrativo">
                <div className="admin-sidebar-title">Módulos</div>
                <button
                  type="button"
                  className={`admin-nav-btn ${tab === 'devices' ? 'active' : ''}`}
                  onClick={() => setTab('devices')}
                >
                  <Smartphone size={16} />
                  <span>Dispositivos</span>
                  <em>{devices.length}</em>
                </button>
                <button
                  type="button"
                  className={`admin-nav-btn ${tab === 'users' ? 'active' : ''}`}
                  onClick={() => setTab('users')}
                >
                  <Mail size={16} />
                  <span>Gmail</span>
                  <em>{users.length}</em>
                </button>
                <button
                  type="button"
                  className={`admin-nav-btn ${tab === 'map' ? 'active' : ''}`}
                  onClick={() => setTab('map')}
                >
                  <MapIcon size={16} />
                  <span>Mapa</span>
                  <em>{summary.total_track_points ?? 0}</em>
                </button>
                <button
                  type="button"
                  className={`admin-nav-btn ${tab === 'voice' ? 'active' : ''}`}
                  onClick={() => setTab('voice')}
                >
                  <Mic size={16} />
                  <span>Audios</span>
                  <em>{voiceReports.length}</em>
                </button>
                <button
                  type="button"
                  className={`admin-nav-btn ${tab === 'ratings' ? 'active' : ''}`}
                  onClick={() => setTab('ratings')}
                >
                  <Star size={16} />
                  <span>{summary.avg_rating ? `${summary.avg_rating}★` : 'Estrellas'}</span>
                  <em>{summary.total_ratings ?? 0}</em>
                </button>
                <button
                  type="button"
                  className={`admin-nav-btn ${tab === 'collaborators' ? 'active' : ''}`}
                  onClick={() => setTab('collaborators')}
                >
                  <Award size={16} />
                  <span>Colaboradores</span>
                </button>
              </aside>

              <section className="admin-content">

            {tab === 'devices' && (
              <div className="admin-page-list">
                {devices.length === 0 ? (
                  <p className="empty-hint">Aún no hay telemetría registrada.</p>
                ) : (
                  devices.map((dev) => (
                    <div
                      key={dev.device_id}
                      className={`admin-item ${dev.is_online ? 'online' : ''}`}
                    >
                      <div className="admin-item-top">
                        <span className="admin-dev-title">
                          <DeviceIcon type={dev.device_type} />
                          <strong>{dev.email || 'Sin correo vinculado'}</strong>
                        </span>
                        <span
                          className={`admin-status-dot ${dev.is_online ? 'online' : 'offline'}`}
                        >
                          {dev.is_online ? 'En línea' : formatAgo(dev.seconds_ago)}
                        </span>
                      </div>
                      <div className="admin-item-meta">
                        <span>
                          GPS: <b>{PERM_LABEL[dev.perm_gps] || dev.perm_gps}</b> • Cámara:{' '}
                          <b>{PERM_LABEL[dev.perm_camera] || dev.perm_camera}</b> • Audio:{' '}
                          <b>{PERM_LABEL[dev.perm_audio] || dev.perm_audio}</b>
                        </span>
                        {dev.latitude && dev.longitude && (
                          <span>
                            📍 {Number(dev.latitude).toFixed(5)},{' '}
                            {Number(dev.longitude).toFixed(5)} • {dev.speed_kmh ?? 0} km/h
                          </span>
                        )}
                        <span className="admin-ua">
                          {dev.device_type.toUpperCase()}
                          {dev.platform ? ` • ${dev.platform}` : ''}
                          {dev.user_agent ? ` • ${dev.user_agent}` : ''}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === 'users' && (
              <div className="admin-page-list">
                <form onSubmit={handleAuthorizeNewEmail} className="admin-pin-row" style={{ marginBottom: 10 }}>
                  <input
                    type="email"
                    placeholder="Autorizar correo Gmail para mover radares..."
                    value={newAllowedEmail}
                    onChange={(e) => setNewAllowedEmail(e.target.value)}
                  />
                  <button type="submit" className="btn-primary" disabled={Boolean(busyUserEmail)}>
                    Autorizar
                  </button>
                </form>

                {users.length === 0 ? (
                  <p className="empty-hint">Aún no hay correos Gmail sincronizados.</p>
                ) : (
                  users.map((u) => (
                    <div key={u.email} className={`admin-item ${u.can_move_radars ? 'online' : ''}`}>
                      <div className="admin-item-top">
                        <span className="admin-dev-title">
                          <Mail size={15} />
                          <strong>{u.email}</strong>
                        </span>
                        <span className="admin-status-dot online">
                          {u.saved_places_count} sitios guardados
                        </span>
                      </div>
                      <div className="admin-item-meta">
                        <span>Última sincronización: {u.updated_at}</span>
                        <div className="admin-voice-actions" style={{ marginTop: 6 }}>
                          <button
                            type="button"
                            className={u.can_move_radars ? 'btn-removed-popup' : 'btn-primary'}
                            disabled={busyUserEmail === u.email}
                            onClick={() =>
                              handleToggleUserRadarPermission(u.email, !u.can_move_radars)
                            }
                          >
                            {busyUserEmail === u.email
                              ? 'Guardando...'
                              : u.can_move_radars
                                ? '🔓 Autorizado mover radares (Quitar permiso)'
                                : '🔒 Dar permiso para mover radares'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === 'map' && (
              <div className="admin-map-section">
                <div className="admin-track-summary">
                  <span>
                    Puntos capturados (24 h): <b>{summary.track_points_24h ?? 0}</b>
                  </span>
                  <span>
                    Zonas de Lima mapeadas: <b>{summary.unique_zones ?? 0}</b>
                  </span>
                  <span className="admin-legend">
                    <i style={{ background: '#22c55e' }} /> Fluido (≥30)
                    <i style={{ background: '#f59e0b' }} /> Moderado (15–29)
                    <i style={{ background: '#ef4444' }} /> Lento (&lt;15 km/h)
                  </span>
                </div>

                <div className="admin-map-box">
                  <MapContainer center={mapCenter} zoom={13} className="admin-leaflet-map">
                    <TileLayer
                      attribution='&copy; OpenStreetMap'
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    {recentTracks.map((pt, idx) => {
                      const spd = Number(pt.speed_kmh ?? 0);
                      const color = spd >= 30 ? '#22c55e' : spd >= 15 ? '#f59e0b' : '#ef4444';
                      return (
                        <CircleMarker
                          key={`trk-${idx}`}
                          center={[Number(pt.latitude), Number(pt.longitude)]}
                          radius={5}
                          pathOptions={{ color, fillColor: color, fillOpacity: 0.75, weight: 1 }}
                        >
                          <Popup>
                            <strong>{spd} km/h</strong>
                            <br />
                            {pt.recorded_at}
                          </Popup>
                        </CircleMarker>
                      );
                    })}
                  </MapContainer>
                </div>
              </div>
            )}
            {tab === 'voice' && (
              <div className="admin-page-list">
                {voiceReports.length === 0 ? (
                  <p className="empty-hint">
                    Aún no hay reportes de voz. Cuando un conductor grabe con el micrófono en ruta, aparecerá aquí con su audio y coordenadas.
                  </p>
                ) : (
                  voiceReports.map((vr) => {
                    const draft = getVoiceDraft(vr);
                    const isPending = vr.status === 'pending';
                    return (
                      <div key={vr.id} className={`admin-item ${isPending ? 'online' : ''}`}>
                        <div className="admin-item-top">
                          <span className="admin-dev-title">
                            <Mic size={15} />
                            <strong>{vr.email || 'Conductor anónimo'}</strong>
                          </span>
                          <span
                            className={`admin-status-dot ${
                              vr.status === 'approved'
                                ? 'online'
                                : vr.status === 'pending'
                                  ? 'pending'
                                  : 'offline'
                            }`}
                          >
                            {vr.status === 'pending'
                              ? 'Pendiente'
                              : vr.status === 'approved'
                                ? 'Publicado'
                                : 'Rechazado'}
                          </span>
                        </div>

                        <div className="admin-item-meta">
                          <span>
                            📍{' '}
                            <a
                              href={`/?lat=${Number(vr.latitude).toFixed(6)}&lng=${Number(vr.longitude).toFixed(6)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="admin-coord-link"
                            >
                              {Number(vr.latitude).toFixed(5)}, {Number(vr.longitude).toFixed(5)}
                            </a>{' '}
                            • {vr.speed_kmh ?? 0} km/h • {vr.created_at}
                          </span>
                          {vr.transcript && (
                            <span className="admin-transcript">“{vr.transcript}”</span>
                          )}
                        </div>

                        <VoiceReportAudio key={vr.audio_url} url={vr.audio_url} />

                        {!isPending && (
                          <div className="admin-voice-actions" style={{ marginTop: 8 }}>
                            <button
                              type="button"
                              className="btn-removed-popup"
                              disabled={busyVoiceId === vr.id}
                              onClick={() => handleDeleteVoice(vr)}
                            >
                              <Trash2 size={14} />
                              <span>{busyVoiceId === vr.id ? 'Eliminando...' : 'Eliminar audio'}</span>
                            </button>
                          </div>
                        )}

                        {isPending && (
                          <div className="admin-voice-form">
                            <div className="admin-voice-row">
                              <select
                                value={draft.type}
                                onChange={(e) => updateVoiceDraft(vr.id, { type: e.target.value })}
                              >
                                <option value="speed_camera">📷 Cámara de velocidad</option>
                                <option value="red_light_camera">🚦 Cámara de semáforo</option>
                                <option value="police_control">🚓 Operativo policial</option>
                                <option value="mobile_radar">📡 Radar móvil</option>
                                <option value="accident">💥 Accidente</option>
                                <option value="road_closed">⛔ Vía cerrada / reja</option>
                                <option value="construction">🚧 Obras en la pista</option>
                                <option value="congestion">🚗 Congestión</option>
                              </select>
                              <input
                                type="number"
                                placeholder="Máx km/h"
                                value={draft.speed_limit_kmh}
                                onChange={(e) =>
                                  updateVoiceDraft(vr.id, { speed_limit_kmh: e.target.value })
                                }
                              />
                            </div>
                            <input
                              type="text"
                              placeholder="Título o vía (ej. Cámara Panamericana Norte km 15)"
                              value={draft.title}
                              onChange={(e) => updateVoiceDraft(vr.id, { title: e.target.value })}
                            />
                            <div className="admin-voice-actions">
                              <button
                                type="button"
                                className="btn-primary"
                                disabled={busyVoiceId === vr.id}
                                onClick={() => handleApproveVoice(vr)}
                              >
                                <Check size={15} />
                                <span>Aprobar y publicar</span>
                              </button>
                              <button
                                type="button"
                                className="btn-removed-popup"
                                disabled={busyVoiceId === vr.id}
                                onClick={() => handleRejectVoice(vr)}
                              >
                                <Trash2 size={14} />
                                <span>Rechazar</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === 'collaborators' && (
              <CollaboratorsAdminSection adminPin={unlockedPin} />
            )}

            {tab === 'ratings' && (
              <div className="admin-page-list">
                <div className="admin-map-summary">
                  <span>
                    Promedio: <strong>{summary.avg_rating ?? 0} ★</strong>
                  </span>
                  <span>
                    Total viajes calificados: <strong>{summary.total_ratings ?? 0}</strong>
                  </span>
                </div>
                {tripRatings.length === 0 ? (
                  <p className="empty-hint">
                    Aún no hay calificaciones de viajes finalizados.
                  </p>
                ) : (
                  tripRatings.map((r) => (
                    <div key={r.id} className="admin-item">
                      <div className="admin-item-top">
                        <strong>{'★'.repeat(Number(r.rating || 0))}{'☆'.repeat(Math.max(0, 5 - Number(r.rating || 0)))} ({r.rating}/5)</strong>
                        <span className="admin-meta">{r.created_at}</span>
                      </div>
                      <div className="admin-meta">
                        <span>{r.email || 'Conductor sin correo'}</span>
                        <span>Destino: {r.destination_label || 'Sin etiqueta'}</span>
                        {r.distance_km ? <span>{r.distance_km} km</span> : null}
                      </div>
                      {r.comment && <p className="admin-rating-comment">“{r.comment}”</p>}
                    </div>
                  ))
                )}
              </div>
            )}
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
