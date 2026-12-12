import { useCallback, useEffect, useState } from 'react';
import { Award, Check, Crown, MapPin, ShieldAlert, UserCheck, X } from 'lucide-react';
import { CircleMarker, MapContainer, Popup, TileLayer } from 'react-leaflet';
import {
  approveContribution,
  fetchCollaboratorProfile,
  fetchCollaboratorsOverview,
  rejectContribution,
  updateCollaboratorPlan,
} from '../services/api';

const ITEM_TYPE_LABELS = {
  speed_camera: '📷 Cámara de velocidad',
  red_light_camera: '🚦 Cámara de semáforo',
  mobile_radar: '📡 Radar móvil',
  police_control: '🚓 Control policial',
  school_zone: '🚸 Zona escolar',
  hazard: '⚠️ Peligro vial',
  toll_booth: '💰 Peaje',
  accident: '💥 Accidente',
  broken_vehicle: '🔧 Vehículo averiado',
  congestion: '🚗 Congestión',
  construction: '🚧 Obras en pista',
  road_closed: '⛔ Calle cerrada',
  detour: '↪️ Desvío temporal',
};

const BADGE_STYLE = {
  Diamante: 'badge-diamond',
  Oro: 'badge-gold',
  Plata: 'badge-silver',
  Bronce: 'badge-bronze',
  'En revisión': 'badge-removed',
  Nuevo: 'badge-pending',
};

export default function CollaboratorsAdminSection({ adminPin }) {
  const [statusFilter, setStatusFilter] = useState('pending');
  const [typeFilter, setTypeFilter] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const [selectedProfile, setSelectedProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const loadData = useCallback(async () => {
    if (!adminPin) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchCollaboratorsOverview(adminPin, statusFilter, typeFilter);
      setData(res);
    } catch (err) {
      setError(err.message || 'No se pudo cargar el Centro de Colaboradores');
    } finally {
      setLoading(false);
    }
  }, [adminPin, statusFilter, typeFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleOpenProfile = async (email) => {
    setProfileLoading(true);
    setError('');
    try {
      const res = await fetchCollaboratorProfile(email, adminPin);
      setSelectedProfile(res);
    } catch (err) {
      setError(err.message || 'No se pudo cargar el perfil del colaborador');
    } finally {
      setProfileLoading(false);
    }
  };

  const handlePlanChange = async (user, nextPlan, nextSuspended) => {
    setBusyId(`plan-${user.email}`);
    setError('');
    try {
      await updateCollaboratorPlan(user.email, nextPlan, nextSuspended, adminPin);
      await loadData();
      if (selectedProfile?.profile?.email === user.email) {
        await handleOpenProfile(user.email);
      }
    } catch (err) {
      setError(err.message || 'No se pudo actualizar el plan');
    } finally {
      setBusyId(null);
    }
  };

  const handleReview = async (id, action) => {
    setBusyId(`contrib-${id}`);
    setError('');
    try {
      if (action === 'approve') {
        await approveContribution(id, adminPin);
      } else {
        await rejectContribution(id, adminPin);
      }
      await loadData();
    } catch (err) {
      setError(err.message || 'No se pudo procesar el aporte');
    } finally {
      setBusyId(null);
    }
  };

  const kpis = data?.kpis || {};
  const ranking = data?.ranking || [];
  const contributions = data?.contributions || [];

  const profileContribs = selectedProfile?.contributions || [];
  const profileMapCenter = profileContribs.length
    ? [Number(profileContribs[0].latitude), Number(profileContribs[0].longitude)]
    : [-12.046374, -77.042793];

  return (
    <div className="collab-section">
      {error && <p className="error-text">{error}</p>}

      {/* KPIs principales */}
      <div className="admin-kpis-grid">
        <div className="admin-kpi">
          <Crown size={18} />
          <strong>{kpis.premium_collaborators ?? 0}</strong>
          <span>Colaboradores Premium</span>
        </div>
        <div className="admin-kpi">
          <Award size={18} />
          <strong>{kpis.total_received ?? 0}</strong>
          <span>Aportes recibidos</span>
        </div>
        <div className="admin-kpi">
          <UserCheck size={18} />
          <strong>{kpis.total_approved ?? 0}</strong>
          <span>Aportes validados</span>
        </div>
        <div className="admin-kpi">
          <ShieldAlert size={18} />
          <strong>{kpis.total_pending ?? 0}</strong>
          <span>Pendientes de revisión</span>
        </div>
      </div>

      {/* Ranking de colaboradores */}
      <div className="collab-card">
        <div className="collab-card-header">
          <h3>🏆 Ranking de colaboradores y Planes (Gratis / Premium)</h3>
          <span className="collab-hint">
            Premium: micrófono habilitado y publicación automática • Gratis: revisión previa
          </span>
        </div>

        {loading && !data ? (
          <p className="empty-hint">Cargando colaboradores...</p>
        ) : ranking.length === 0 ? (
          <p className="empty-hint">Aún no hay colaboradores registrados.</p>
        ) : (
          <div className="admin-page-list">
            {ranking.map((u, idx) => (
              <div key={u.email} className={`admin-item ${u.plan_tier === 'premium' ? 'online' : ''}`}>
                <div className="admin-item-top">
                  <button
                    type="button"
                    className="collab-name-btn"
                    onClick={() => handleOpenProfile(u.email)}
                    title="Ver perfil completo y mapa de contribuciones"
                  >
                    <span className="rank-num">#{idx + 1}</span>
                    <strong>{u.display_name}</strong>
                    <small className="collab-code">{u.user_code}</small>
                    <span className={`collab-plan-pill ${u.plan_tier}`}>
                      {u.plan_tier === 'premium' ? '⭐ Premium' : 'Gratis'}
                    </span>
                  </button>
                  <span className={`popup-verify ${BADGE_STYLE[u.badge] || 'badge-pending'}`}>
                    {u.badge}
                  </span>
                </div>

                <div className="admin-item-meta">
                  <span>
                    {u.email} • <b>{u.approved_count}</b> validados • <b>{u.pending_count}</b> pend. •{' '}
                    <b>{u.rejected_count}</b> rech. • Precisión: <b>{u.accuracy_pct}%</b>
                  </span>
                  <div className="admin-voice-actions" style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => handleOpenProfile(u.email)}
                    >
                      <MapPin size={14} /> Perfil y Mapa
                    </button>
                    <button
                      type="button"
                      className={u.plan_tier === 'premium' ? 'btn-secondary' : 'btn-primary'}
                      disabled={busyId === `plan-${u.email}`}
                      onClick={() =>
                        handlePlanChange(
                          u,
                          u.plan_tier === 'premium' ? 'free' : 'premium',
                          u.submissions_suspended
                        )
                      }
                    >
                      {u.plan_tier === 'premium' ? 'Cambiar a Gratis' : '⭐ Hacer Premium'}
                    </button>
                    <button
                      type="button"
                      className="btn-removed-popup"
                      disabled={busyId === `plan-${u.email}`}
                      onClick={() =>
                        handlePlanChange(u, u.plan_tier, !u.submissions_suspended)
                      }
                    >
                      {u.submissions_suspended ? 'Reactivar aportes' : 'Suspender aportes'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Perfil detallado + Mapa de contribuciones públicas por usuario */}
      {(profileLoading || selectedProfile) && (
        <div className="collab-card">
          <div className="collab-card-header">
            <h3>
              📍 Perfil y Mapa de Contribuciones:{' '}
              {selectedProfile?.profile?.display_name || 'Cargando...'}
            </h3>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSelectedProfile(null)}
              aria-label="Cerrar perfil"
            >
              <X size={18} />
            </button>
          </div>

          {profileLoading ? (
            <p className="empty-hint">Cargando perfil y aportes en mapa...</p>
          ) : (
            selectedProfile?.profile && (
              <>
                <div className="collab-profile-grid">
                  <span>Código: <b>{selectedProfile.profile.user_code}</b></span>
                  <span>Plan: <b>{selectedProfile.profile.plan_tier === 'premium' ? 'Premium' : 'Gratis'}</b></span>
                  <span>Nivel: <b>{selectedProfile.profile.badge}</b></span>
                  <span>Registro: <b>{selectedProfile.profile.created_at}</b></span>
                  <span>Km recorridos: <b>{selectedProfile.profile.total_km} km</b></span>
                  <span>Calles identificadas: <b>{selectedProfile.profile.streets_identified}</b></span>
                  <span>Cámaras: <b>{selectedProfile.profile.counts.cameras}</b></span>
                  <span>Señales/Peajes: <b>{selectedProfile.profile.counts.signals}</b></span>
                  <span>Incidentes: <b>{selectedProfile.profile.counts.incidents}</b></span>
                </div>

                <div className="admin-map-box" style={{ height: 280, marginTop: 10 }}>
                  <MapContainer center={profileMapCenter} zoom={12} className="admin-leaflet-map">
                    <TileLayer
                      attribution="&copy; OpenStreetMap"
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    {profileContribs.map((c) => {
                      const color =
                        c.status === 'approved'
                          ? '#22c55e'
                          : c.status === 'pending'
                            ? '#f59e0b'
                            : '#ef4444';
                      return (
                        <CircleMarker
                          key={`cc-map-${c.id}`}
                          center={[Number(c.latitude), Number(c.longitude)]}
                          radius={7}
                          pathOptions={{ color, fillColor: color, fillOpacity: 0.85, weight: 2 }}
                        >
                          <Popup>
                            <strong>{c.title}</strong>
                            <br />
                            {ITEM_TYPE_LABELS[c.item_type] || c.item_type} • {c.status}
                            <br />
                            {c.contribution_code} • {c.created_at}
                          </Popup>
                        </CircleMarker>
                      );
                    })}
                  </MapContainer>
                </div>
              </>
            )
          )}
        </div>
      )}

      {/* Centro de revisión de aportes (principalmente Plan Gratis) */}
      <div className="collab-card">
        <div className="collab-card-header">
          <h3>🛡️ Centro de revisión de aportes (Plan Gratis)</h3>
          <div className="collab-filters">
            <div className="admin-tabs">
              {['pending', 'approved', 'rejected'].map((st) => (
                <button
                  key={st}
                  type="button"
                  className={statusFilter === st ? 'active' : ''}
                  onClick={() => setStatusFilter(st)}
                >
                  {st === 'pending' ? 'Pendientes' : st === 'approved' ? 'Aprobados' : 'Rechazados'}
                </button>
              ))}
            </div>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="all">Todos los tipos</option>
              <option value="speed_camera">Cámara de velocidad</option>
              <option value="red_light_camera">Cámara de semáforo</option>
              <option value="police_control">Control policial</option>
              <option value="toll_booth">Peaje</option>
              <option value="accident">Accidente</option>
              <option value="road_closed">Calle cerrada</option>
              <option value="construction">Obras en pista</option>
            </select>
          </div>
        </div>

        {contributions.length === 0 ? (
          <p className="empty-hint">No hay aportes en esta categoría.</p>
        ) : (
          <div className="admin-page-list">
            {contributions.map((c) => (
              <div key={c.id} className={`admin-item ${c.status === 'pending' ? 'online' : ''}`}>
                <div className="admin-item-top">
                  <strong>
                    {ITEM_TYPE_LABELS[c.item_type] || c.item_type} — {c.title}
                  </strong>
                  <span className={`admin-status-dot ${c.status === 'approved' ? 'online' : c.status === 'pending' ? 'pending' : 'offline'}`}>
                    {c.status === 'pending' ? 'Pendiente' : c.status === 'approved' ? 'Aprobado' : 'Rechazado'}
                  </span>
                </div>
                <div className="admin-item-meta">
                  <span>
                    Código: <b>{c.contribution_code}</b> • Usuario:{' '}
                    <b>{c.user_email || 'Anónimo'}</b> ({c.user_plan === 'premium' ? '⭐ Premium' : 'Gratis'})
                    {c.speed_limit_kmh ? ` • Máx ${c.speed_limit_kmh} km/h` : ''}
                  </span>
                  <span>
                    📍{' '}
                    <a
                      href={`/?lat=${Number(c.latitude).toFixed(6)}&lng=${Number(c.longitude).toFixed(6)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="admin-coord-link"
                    >
                      {Number(c.latitude).toFixed(5)}, {Number(c.longitude).toFixed(5)}
                    </a>{' '}
                    • {c.created_at}
                  </span>
                  {c.description && <span>{c.description}</span>}
                </div>

                {c.status === 'pending' && (
                  <div className="admin-voice-actions" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busyId === `contrib-${c.id}`}
                      onClick={() => handleReview(c.id, 'approve')}
                    >
                      <Check size={15} /> Aprobar y publicar
                    </button>
                    <button
                      type="button"
                      className="btn-removed-popup"
                      disabled={busyId === `contrib-${c.id}`}
                      onClick={() => handleReview(c.id, 'reject')}
                    >
                      <X size={15} /> Rechazar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
