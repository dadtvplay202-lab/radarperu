import { useMemo, useState } from 'react';
import { Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { haversineMeters } from '../services/navigation';

const PARKING_AVAIL = {
  available: { label: 'Disponible', color: '#16a34a', dot: '🟢' },
  limited: { label: 'Pocos cupos', color: '#ea580c', dot: '🟠' },
  full: { label: 'Lleno', color: '#dc2626', dot: '🔴' },
};

const ROADSIDE_META = {
  tow: { label: 'Grúa', color: '#dc2626', badge: '🚛' },
  mechanic: { label: 'Mecánico', color: '#2563eb', badge: '🔧' },
  tire_shop: { label: 'Vulcanizadora', color: '#d97706', badge: '🛞' },
  roadside_aid: { label: 'Auxilio vial', color: '#7c3aed', badge: '🚨' },
};

function createRoadsideIcon(serviceType, draggable = false, compact = false) {
  const meta = ROADSIDE_META[serviceType] || ROADSIDE_META.tow;
  const label = compact ? '' : `<b class="place-pin-price">${meta.label}</b>`;
  return L.divIcon({
    className: 'custom-place-icon',
    html: `<div class="place-pin ${draggable ? 'place-pin-draggable' : ''}" style="background:${meta.color}"><span>${meta.badge}</span>${label}</div>`,
    iconSize: [compact ? 26 : 78, compact ? 26 : 28],
    iconAnchor: [compact ? 13 : 39, compact ? 13 : 14],
    popupAnchor: [0, -14],
  });
}

function buildWhatsAppHelpUrl(whatsapp, serviceName, userPosition) {
  const digits = String(whatsapp || '').replace(/\D+/g, '');
  if (!digits) return null;
  const locText = userPosition
    ? ` Mi ubicación GPS: https://www.google.com/maps?q=${userPosition.lat.toFixed(6)},${userPosition.lng.toFixed(6)}`
    : '';
  const msg = encodeURIComponent(
    `Hola ${serviceName}, necesito asistencia vehicular desde Radar Perú.${locText}`
  );
  return `https://wa.me/${digits}?text=${msg}`;
}

function createFuelIcon(priceRegular, draggable = false, compact = false) {
  const showPrice = !compact && Boolean(priceRegular);
  const priceTag = showPrice ? `<b class="place-pin-price">S/${Number(priceRegular).toFixed(2)}</b>` : '';
  return L.divIcon({
    className: 'custom-place-icon',
    html: `<div class="place-pin place-pin-fuel ${draggable ? 'place-pin-draggable' : ''}"><span>⛽</span>${priceTag}</div>`,
    iconSize: [showPrice ? 68 : 26, compact ? 26 : 28],
    iconAnchor: [showPrice ? 34 : 13, compact ? 13 : 14],
    popupAnchor: [0, -14],
  });
}

function createParkingIcon(availability, hourlyRate, draggable = false, compact = false) {
  const meta = PARKING_AVAIL[availability] || PARKING_AVAIL.available;
  const showRate = !compact && Boolean(hourlyRate);
  const rateTag = showRate ? `<b class="place-pin-price">S/${Number(hourlyRate).toFixed(0)}/h</b>` : '';
  return L.divIcon({
    className: 'custom-place-icon',
    html: `<div class="place-pin place-pin-parking ${draggable ? 'place-pin-draggable' : ''}" style="background:${meta.color}"><span>🅿️</span>${rateTag}</div>`,
    iconSize: [showRate ? 62 : 26, compact ? 26 : 28],
    iconAnchor: [showRate ? 31 : 13, compact ? 13 : 14],
    popupAnchor: [0, -14],
  });
}

function FuelStationMarker({
  station,
  compact = false,
  repositionMode = false,
  canEditPlaces = false,
  onMovePlace,
  onDeletePlace,
  onConfirmFuel,
  onUpdateFuelPrices,
  onCreateFuel,
  onNavigateToPlace,
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    price_regular: station.price_regular ?? '',
    price_premium: station.price_premium ?? '',
    price_diesel: station.price_diesel ?? '',
    price_glp: station.price_glp ?? '',
    price_gnv: station.price_gnv ?? '',
  });

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (station.isOsm && onCreateFuel) {
        await onCreateFuel({
          name: station.name || 'Grifo',
          brand: station.brand || 'Otro',
          latitude: Number(station.latitude),
          longitude: Number(station.longitude),
          address: station.address || '',
          department: 'Lima',
          price_regular: form.price_regular || null,
          price_premium: form.price_premium || null,
          price_diesel: form.price_diesel || null,
          price_glp: form.price_glp || null,
          price_gnv: form.price_gnv || null,
          is_24h: Boolean(station.is_24h),
        });
      } else {
        await onUpdateFuelPrices(station.id, form);
      }
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const fuels = [
    { label: 'Regular', value: station.price_regular, unit: '/gal' },
    { label: 'Premium', value: station.price_premium, unit: '/gal' },
    { label: 'Diésel', value: station.price_diesel, unit: '/gal' },
    { label: 'GLP', value: station.price_glp, unit: '/gal' },
    { label: 'GNV', value: station.price_gnv, unit: '/m³' },
  ].filter((f) => f.value !== null && f.value !== undefined && Number(f.value) > 0);

  const canDrag = Boolean(repositionMode && !station.isOsm && onMovePlace);
  const icon = useMemo(
    () => createFuelIcon(station.price_regular, canDrag, compact),
    [station.price_regular, canDrag, compact]
  );

  return (
    <Marker
      key={`fuel-m-${station.id}-${canDrag ? 'drag' : 'fix'}`}
      position={[Number(station.latitude), Number(station.longitude)]}
      icon={icon}
      draggable={canDrag}
      eventHandlers={
        canDrag
          ? {
              dragend(e) {
                const pos = e.target.getLatLng();
                onMovePlace('fuel', station.id, pos.lat, pos.lng);
              },
            }
          : undefined
      }
    >
      <Popup minWidth={250}>
        <div className="radar-popup">
          <div className="popup-badges">
            <span className="popup-tag" style={{ background: '#059669' }}>
              ⛽ {station.brand || 'Grifo'}
            </span>
            <span
              className={`popup-verify ${
                station.isOsm || station.verification_status === 'verified'
                  ? 'badge-verified'
                  : 'badge-pending'
              }`}
            >
              {station.isOsm
                ? '🗺️ OpenStreetMap'
                : station.verification_status === 'verified'
                  ? '✅ Verificado'
                  : '⏳ Reportado'}
            </span>
            {Boolean(station.is_24h) && <span className="popup-verify badge-verified">24 h</span>}
          </div>
          <h4>{station.name}</h4>
          {station.address && <p className="popup-road">{station.address}</p>}

          {!editing ? (
            <>
              <div className="place-prices-grid">
                {fuels.length > 0 ? (
                  fuels.map((f) => (
                    <div key={f.label} className="place-price-row">
                      <span>{f.label}</span>
                      <strong>
                        S/ {Number(f.value).toFixed(2)} <small>{f.unit}</small>
                      </strong>
                    </div>
                  ))
                ) : (
                  <p className="popup-desc">Sin precios reportados aún.</p>
                )}
              </div>

              <div className="popup-reliability">
                {station.isOsm ? (
                  <span>📍 Ubicación en mapa · Usa Reportar → Grifo para agregar precios</span>
                ) : (
                  <>
                    <span>👍 {station.confirmations ?? 1} confirmaciones</span>
                    {station.last_updated_at && <span>🕒 Act.: {station.last_updated_at}</span>}
                  </>
                )}
              </div>

              <div className="popup-actions">
                <button
                  type="button"
                  className="btn-confirm-popup"
                  onClick={() =>
                    onNavigateToPlace({
                      lat: Number(station.latitude),
                      lng: Number(station.longitude),
                      label: station.name,
                    })
                  }
                >
                  🚗 Ir
                </button>
                {station.isOsm ? (
                  onCreateFuel && (
                    <button
                      type="button"
                      className="btn-photo-popup"
                      onClick={() => setEditing(true)}
                    >
                      💲 Agregar precio
                    </button>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-photo-popup"
                      onClick={() => onConfirmFuel(station.id)}
                    >
                      ✓ Confirmar
                    </button>
                    <button
                      type="button"
                      className="btn-photo-popup"
                      onClick={() => setEditing(true)}
                    >
                      💲 Precio
                    </button>
                    {canEditPlaces && onDeletePlace && (
                      <button
                        type="button"
                        className="btn-removed-popup"
                        onClick={() => onDeletePlace('fuel', station.id, station.name)}
                      >
                        🗑️ Eliminar
                      </button>
                    )}
                  </>
                )}
              </div>
            </>
          ) : (
            <form onSubmit={handleSave} className="place-inline-form">
              <div className="place-inline-grid">
                <label>
                  Regular
                  <input
                    type="number"
                    step="0.01"
                    placeholder="15.50"
                    value={form.price_regular}
                    onChange={(e) => setForm((f) => ({ ...f, price_regular: e.target.value }))}
                  />
                </label>
                <label>
                  Premium
                  <input
                    type="number"
                    step="0.01"
                    placeholder="17.20"
                    value={form.price_premium}
                    onChange={(e) => setForm((f) => ({ ...f, price_premium: e.target.value }))}
                  />
                </label>
                <label>
                  Diésel
                  <input
                    type="number"
                    step="0.01"
                    placeholder="15.70"
                    value={form.price_diesel}
                    onChange={(e) => setForm((f) => ({ ...f, price_diesel: e.target.value }))}
                  />
                </label>
                <label>
                  GLP
                  <input
                    type="number"
                    step="0.01"
                    placeholder="7.10"
                    value={form.price_glp}
                    onChange={(e) => setForm((f) => ({ ...f, price_glp: e.target.value }))}
                  />
                </label>
                <label>
                  GNV
                  <input
                    type="number"
                    step="0.01"
                    placeholder="1.75"
                    value={form.price_gnv}
                    onChange={(e) => setForm((f) => ({ ...f, price_gnv: e.target.value }))}
                  />
                </label>
              </div>
              <div className="popup-actions">
                <button type="submit" className="btn-confirm-popup" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
                <button
                  type="button"
                  className="btn-removed-popup"
                  onClick={() => setEditing(false)}
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}
        </div>
      </Popup>
    </Marker>
  );
}

function ParkingLotMarker({
  lot,
  compact = false,
  repositionMode = false,
  canEditPlaces = false,
  onMovePlace,
  onDeletePlace,
  onUpdateParkingAvailability,
  onNavigateToPlace,
}) {
  const [busy, setBusy] = useState(false);
  const avail = PARKING_AVAIL[lot.availability] || PARKING_AVAIL.available;

  const setAvail = async (nextAvail) => {
    setBusy(true);
    try {
      await onUpdateParkingAvailability(lot.id, { availability: nextAvail });
    } finally {
      setBusy(false);
    }
  };

  const canDrag = Boolean(repositionMode && !lot.isOsm && onMovePlace);
  const icon = useMemo(
    () => createParkingIcon(lot.availability, lot.hourly_rate, canDrag, compact),
    [lot.availability, lot.hourly_rate, canDrag, compact]
  );

  return (
    <Marker
      key={`park-m-${lot.id}-${canDrag ? 'drag' : 'fix'}`}
      position={[Number(lot.latitude), Number(lot.longitude)]}
      icon={icon}
      draggable={canDrag}
      eventHandlers={
        canDrag
          ? {
              dragend(e) {
                const pos = e.target.getLatLng();
                onMovePlace('parking', lot.id, pos.lat, pos.lng);
              },
            }
          : undefined
      }
    >
      <Popup minWidth={250}>
        <div className="radar-popup">
          <div className="popup-badges">
            <span className="popup-tag" style={{ background: avail.color }}>
              {avail.dot} {avail.label}
            </span>
            <span
              className={`popup-verify ${
                lot.isOsm || lot.verification_status === 'verified'
                  ? 'badge-verified'
                  : 'badge-pending'
              }`}
            >
              {lot.isOsm
                ? '🗺️ OpenStreetMap'
                : lot.verification_status === 'verified'
                  ? '✅ Verificado'
                  : '⏳ Reportado'}
            </span>
          </div>
          <h4>{lot.name}</h4>
          {lot.address && <p className="popup-road">{lot.address}</p>}

          <div className="place-prices-grid">
            <div className="place-price-row">
              <span>Tarifa por hora</span>
              <strong>
                {lot.hourly_rate ? `S/ ${Number(lot.hourly_rate).toFixed(2)}` : 'Por confirmar'}
              </strong>
            </div>
            {lot.daily_rate && Number(lot.daily_rate) > 0 && (
              <div className="place-price-row">
                <span>Tarifa día</span>
                <strong>S/ {Number(lot.daily_rate).toFixed(2)}</strong>
              </div>
            )}
            <div className="place-price-row">
              <span>Horario</span>
              <strong>{lot.schedule || '24 horas'}</strong>
            </div>
            <div className="place-price-row">
              <span>Tipo</span>
              <strong>
                {lot.is_covered ? 'Techado' : 'Al aire libre'}
                {lot.spots_approx ? ` • ~${lot.spots_approx} espacios` : ''}
              </strong>
            </div>
          </div>

          {lot.isOsm ? (
            <div className="popup-reliability">
              <span>📍 Ubicación de OpenStreetMap · Usa Reportar → Estacionamiento para agregar tarifas</span>
            </div>
          ) : (
            <div className="popup-reliability">
              <span>Actualizar disponibilidad:</span>
              <div className="popup-actions" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="btn-photo-popup"
                  disabled={busy}
                  onClick={() => setAvail('available')}
                >
                  🟢 Libre
                </button>
                <button
                  type="button"
                  className="btn-photo-popup"
                  disabled={busy}
                  onClick={() => setAvail('limited')}
                >
                  🟠 Medio
                </button>
                <button
                  type="button"
                  className="btn-photo-popup"
                  disabled={busy}
                  onClick={() => setAvail('full')}
                >
                  🔴 Lleno
                </button>
              </div>
            </div>
          )}

          <div className="popup-actions">
            <button
              type="button"
              className="btn-confirm-popup"
              onClick={() =>
                onNavigateToPlace({
                  lat: Number(lot.latitude),
                  lng: Number(lot.longitude),
                  label: lot.name,
                })
              }
            >
              🚗 Ir al estacionamiento
            </button>
            {canEditPlaces && !lot.isOsm && onDeletePlace && (
              <button
                type="button"
                className="btn-removed-popup"
                onClick={() => onDeletePlace('parking', lot.id, lot.name)}
              >
                🗑️ Eliminar
              </button>
            )}
          </div>
        </div>
      </Popup>
    </Marker>
  );
}

function RoadsideServiceMarker({
  service,
  compact = false,
  repositionMode = false,
  canEditPlaces = false,
  onMovePlace,
  onDeletePlace,
  userPosition,
  onConfirmAssistance,
  onNavigateToPlace,
}) {
  const meta = ROADSIDE_META[service.service_type] || ROADSIDE_META.tow;
  const waUrl = buildWhatsAppHelpUrl(service.whatsapp, service.name, userPosition);
  const telHref = service.phone ? `tel:${String(service.phone).replace(/[^+\d]/g, '')}` : null;

  const canDrag = Boolean(repositionMode && !service.isOsm && onMovePlace);
  const icon = useMemo(
    () => createRoadsideIcon(service.service_type, canDrag, compact),
    [service.service_type, canDrag, compact]
  );

  return (
    <Marker
      key={`aid-m-${service.id}-${canDrag ? 'drag' : 'fix'}`}
      position={[Number(service.latitude), Number(service.longitude)]}
      icon={icon}
      draggable={canDrag}
      eventHandlers={
        canDrag
          ? {
              dragend(e) {
                const pos = e.target.getLatLng();
                onMovePlace('assistance', service.id, pos.lat, pos.lng);
              },
            }
          : undefined
      }
    >
      <Popup minWidth={255}>
        <div className="radar-popup">
          <div className="popup-badges">
            <span className="popup-tag" style={{ background: meta.color }}>
              {meta.badge} {meta.label}
            </span>
            <span
              className={`popup-verify ${
                service.verification_status === 'verified' ? 'badge-verified' : 'badge-pending'
              }`}
            >
              {service.verification_status === 'verified' ? '✅ Verificado' : '⏳ Reportado'}
            </span>
            {Boolean(service.is_24h) && <span className="popup-verify badge-verified">24 h</span>}
          </div>
          <h4>{service.name}</h4>
          {service.address && <p className="popup-road">{service.address}</p>}
          {service.notes && <p className="popup-desc">{service.notes}</p>}

          <div className="place-prices-grid">
            {service.phone && (
              <div className="place-price-row">
                <span>Teléfono</span>
                <strong>{service.phone}</strong>
              </div>
            )}
            <div className="place-price-row">
              <span>Horario</span>
              <strong>{service.schedule || '24 horas'}</strong>
            </div>
          </div>

          <div className="popup-reliability">
            <span>👍 {service.confirmations ?? 1} confirmaciones</span>
          </div>

          <div className="popup-actions">
            {telHref && (
              <a href={telHref} className="btn-confirm-popup" style={{ textDecoration: 'none' }}>
                📞 Llamar
              </a>
            )}
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-photo-popup"
                style={{ textDecoration: 'none', background: '#16a34a', color: '#fff' }}
              >
                💬 WhatsApp
              </a>
            )}
            <button
              type="button"
              className="btn-photo-popup"
              onClick={() =>
                onNavigateToPlace({
                  lat: Number(service.latitude),
                  lng: Number(service.longitude),
                  label: service.name,
                })
              }
            >
              🚗 Ir
            </button>
            <button
              type="button"
              className="btn-photo-popup"
              onClick={() => onConfirmAssistance(service.id)}
            >
              ✓ Confirmar
            </button>
            {canEditPlaces && !service.isOsm && onDeletePlace && (
              <button
                type="button"
                className="btn-removed-popup"
                onClick={() => onDeletePlace('assistance', service.id, service.name)}
              >
                🗑️ Eliminar
              </button>
            )}
          </div>
        </div>
      </Popup>
    </Marker>
  );
}

export default function PlacesMapLayers({
  showFuel,
  showParking,
  showAssistance,
  repositionMode = false,
  canEditPlaces = false,
  onMovePlace,
  onDeletePlace,
  fuelStations = [],
  parkingLots = [],
  roadsideServices = [],
  userPosition = null,
  onConfirmFuel,
  onUpdateFuelPrices,
  onCreateFuel,
  onUpdateParkingAvailability,
  onConfirmAssistance,
  onNavigateToPlace,
}) {
  const map = useMap();
  const [viewState, setViewState] = useState(() => ({
    zoom: map.getZoom(),
    bounds: map.getBounds(),
  }));

  useMapEvents({
    zoomend() {
      setViewState({ zoom: map.getZoom(), bounds: map.getBounds() });
    },
    moveend() {
      setViewState({ zoom: map.getZoom(), bounds: map.getBounds() });
    },
  });

  const { zoom, bounds } = viewState;
  const compact = zoom < 14;

  const filterVisible = (items) => {
    if (!items.length) return [];
    // Al alejar el mapa (< 12), solo mostrar los que estén cerca del GPS (<= 5 km) para no amontonar todo el Perú
    if (zoom < 12) {
      if (!userPosition) return [];
      return items.filter(
        (it) =>
          haversineMeters(
            userPosition.lat,
            userPosition.lng,
            Number(it.latitude),
            Number(it.longitude)
          ) <= 5000
      );
    }
    const padded = bounds ? bounds.pad(0.15) : null;
    return items.filter((it) => {
      const lat = Number(it.latitude);
      const lng = Number(it.longitude);
      if (padded && !padded.contains([lat, lng])) return false;
      return true;
    });
  };

  const visibleFuel = useMemo(
    () => (showFuel ? filterVisible(fuelStations) : []),
    [showFuel, fuelStations, zoom, bounds, userPosition]
  );
  const visibleParking = useMemo(
    () => (showParking ? filterVisible(parkingLots) : []),
    [showParking, parkingLots, zoom, bounds, userPosition]
  );
  const visibleAssistance = useMemo(
    () => (showAssistance ? filterVisible(roadsideServices) : []),
    [showAssistance, roadsideServices, zoom, bounds, userPosition]
  );

  return (
    <>
      {visibleFuel.map((st) => (
        <FuelStationMarker
          key={`fuel-${st.id}`}
          station={st}
          compact={compact}
          repositionMode={repositionMode}
          canEditPlaces={canEditPlaces}
          onMovePlace={onMovePlace}
          onDeletePlace={onDeletePlace}
          onConfirmFuel={onConfirmFuel}
          onUpdateFuelPrices={onUpdateFuelPrices}
          onCreateFuel={onCreateFuel}
          onNavigateToPlace={onNavigateToPlace}
        />
      ))}
      {visibleParking.map((lot) => (
        <ParkingLotMarker
          key={`park-${lot.id}`}
          lot={lot}
          compact={compact}
          repositionMode={repositionMode}
          canEditPlaces={canEditPlaces}
          onMovePlace={onMovePlace}
          onDeletePlace={onDeletePlace}
          onUpdateParkingAvailability={onUpdateParkingAvailability}
          onNavigateToPlace={onNavigateToPlace}
        />
      ))}
      {visibleAssistance.map((svc) => (
        <RoadsideServiceMarker
          key={`aid-${svc.id}`}
          service={svc}
          compact={compact}
          repositionMode={repositionMode}
          canEditPlaces={canEditPlaces}
          onMovePlace={onMovePlace}
          onDeletePlace={onDeletePlace}
          userPosition={userPosition}
          onConfirmAssistance={onConfirmAssistance}
          onNavigateToPlace={onNavigateToPlace}
        />
      ))}
    </>
  );
}
