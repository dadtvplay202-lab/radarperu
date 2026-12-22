import { useEffect, useMemo, useRef, useState } from 'react';
import { Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { haversineMeters } from '../services/navigation';
import { fetchOsmPlacesInBounds } from '../services/geocoder';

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
        <div
          className="radar-popup"
          onClick={(e) => {
            e.stopPropagation();
            if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
          }}
        >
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
                  <p className="popup-desc">
                    Sin precio reportado aún · Sé el primero en reportarlo o consulta Facilito.
                  </p>
                )}
              </div>

              <div className="popup-reliability">
                {station.isOsm ? (
                  <span>📍 Mapa OpenStreetMap · Precios reales reportados por conductores</span>
                ) : (
                  <>
                    <span>
                      {fuels.length > 0
                        ? `👍 ${station.confirmations ?? 1} confirmaciones`
                        : '⛽ Solo precios reales de conductores'}
                    </span>
                    {fuels.length > 0 && station.last_updated_at && (
                      <span>🕒 Act.: {station.last_updated_at}</span>
                    )}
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
                <a
                  href="https://www.facilito.gob.pe/facilito/pages/facilito/menuPrecios.jsp"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-photo-popup"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                  title="Ver precios oficiales en Facilito OSINERGMIN"
                >
                  🔍 Facilito
                </a>
                {station.isOsm ? (
                  onCreateFuel && (
                    <button
                      type="button"
                      className="btn-photo-popup"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                        setTimeout(() => setEditing(true), 0);
                      }}
                    >
                      💲 Reportar precio
                    </button>
                  )
                ) : (
                  <>
                    {fuels.length > 0 && (
                      <button
                        type="button"
                        className="btn-photo-popup"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                          onConfirmFuel(station.id);
                        }}
                      >
                        ✓ Confirmar
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-photo-popup"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                        setTimeout(() => setEditing(true), 0);
                      }}
                    >
                      {fuels.length > 0 ? '💲 Actualizar' : '💲 Reportar precio'}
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
                    placeholder="18.50"
                    value={form.price_regular}
                    onChange={(e) => setForm((f) => ({ ...f, price_regular: e.target.value }))}
                  />
                </label>
                <label>
                  Premium
                  <input
                    type="number"
                    step="0.01"
                    placeholder="20.20"
                    value={form.price_premium}
                    onChange={(e) => setForm((f) => ({ ...f, price_premium: e.target.value }))}
                  />
                </label>
                <label>
                  Diésel
                  <input
                    type="number"
                    step="0.01"
                    placeholder="21.00"
                    value={form.price_diesel}
                    onChange={(e) => setForm((f) => ({ ...f, price_diesel: e.target.value }))}
                  />
                </label>
                <label>
                  GLP
                  <input
                    type="number"
                    step="0.01"
                    placeholder="8.20"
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
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                    setTimeout(() => setEditing(false), 0);
                  }}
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
  onCreateParking,
  onNavigateToPlace,
}) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    name: lot.name || '',
    hourly_rate: lot.hourly_rate ?? '',
    daily_rate: lot.daily_rate ?? '',
    schedule: lot.schedule && lot.schedule !== 'Sin horario registrado' ? lot.schedule : '',
    is_covered: Boolean(lot.is_covered),
    spots_approx: lot.spots_approx ?? '',
  });
  const avail = PARKING_AVAIL[lot.availability] || PARKING_AVAIL.available;

  const setAvail = async (nextAvail) => {
    setBusy(true);
    try {
      await onUpdateParkingAvailability(lot.id, { availability: nextAvail });
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim() || lot.name || 'Estacionamiento',
        hourly_rate: form.hourly_rate !== '' ? form.hourly_rate : null,
        daily_rate: form.daily_rate !== '' ? form.daily_rate : null,
        schedule: form.schedule.trim() || '24 horas',
        is_covered: Boolean(form.is_covered),
        spots_approx: form.spots_approx !== '' ? form.spots_approx : null,
      };
      if (lot.isOsm && onCreateParking) {
        await onCreateParking({
          ...payload,
          operator: lot.operator || '',
          latitude: Number(lot.latitude),
          longitude: Number(lot.longitude),
          address: lot.address || '',
          department: 'Lima',
          availability: lot.availability || 'available',
        });
      } else if (onUpdateParkingAvailability) {
        await onUpdateParkingAvailability(lot.id, payload);
      }
      setEditing(false);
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
        <div
          className="radar-popup"
          onClick={(e) => {
            e.stopPropagation();
            if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
          }}
        >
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

          {!editing ? (
            <>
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
                  <span>📍 Mapa OpenStreetMap · Completa tarifa y horario real</span>
                </div>
              ) : (
                <div className="popup-reliability">
                  <span>Actualizar disponibilidad:</span>
                  <div className="popup-actions" style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn-photo-popup"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                        setAvail('available');
                      }}
                    >
                      🟢 Libre
                    </button>
                    <button
                      type="button"
                      className="btn-photo-popup"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                        setAvail('limited');
                      }}
                    >
                      🟠 Medio
                    </button>
                    <button
                      type="button"
                      className="btn-photo-popup"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                        setAvail('full');
                      }}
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
                  🚗 Ir
                </button>
                {(lot.isOsm ? onCreateParking : onUpdateParkingAvailability) && (
                  <button
                    type="button"
                    className="btn-photo-popup"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                      setTimeout(() => setEditing(true), 0);
                    }}
                  >
                    ✏️ {lot.hourly_rate ? 'Editar datos' : 'Completar datos'}
                  </button>
                )}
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
            </>
          ) : (
            <form onSubmit={handleSave} className="place-inline-form">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label style={{ fontSize: 12 }}>
                  Nombre del estacionamiento
                  <input
                    type="text"
                    required
                    placeholder="Ej. Playa Central"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    style={{ width: '100%' }}
                  />
                </label>
                <div className="place-inline-grid">
                  <label>
                    Tarifa hora (S/)
                    <input
                      type="number"
                      step="0.50"
                      placeholder="5.00"
                      value={form.hourly_rate}
                      onChange={(e) => setForm((f) => ({ ...f, hourly_rate: e.target.value }))}
                    />
                  </label>
                  <label>
                    Tarifa día (S/)
                    <input
                      type="number"
                      step="0.50"
                      placeholder="25.00"
                      value={form.daily_rate}
                      onChange={(e) => setForm((f) => ({ ...f, daily_rate: e.target.value }))}
                    />
                  </label>
                </div>
                <label style={{ fontSize: 12 }}>
                  Horario
                  <input
                    type="text"
                    placeholder="Ej. 08:00 - 23:00 o 24 horas"
                    value={form.schedule}
                    onChange={(e) => setForm((f) => ({ ...f, schedule: e.target.value }))}
                    style={{ width: '100%' }}
                  />
                </label>
                <div className="place-inline-grid">
                  <label>
                    Tipo
                    <select
                      value={form.is_covered ? '1' : '0'}
                      onChange={(e) => setForm((f) => ({ ...f, is_covered: e.target.value === '1' }))}
                    >
                      <option value="1">Techado</option>
                      <option value="0">Al aire libre</option>
                    </select>
                  </label>
                  <label>
                    Espacios aprox.
                    <input
                      type="number"
                      min="1"
                      placeholder="50"
                      value={form.spots_approx}
                      onChange={(e) => setForm((f) => ({ ...f, spots_approx: e.target.value }))}
                    />
                  </label>
                </div>
              </div>
              <div className="popup-actions" style={{ marginTop: 8 }}>
                <button type="submit" className="btn-confirm-popup" disabled={busy}>
                  {busy ? 'Guardando...' : 'Guardar'}
                </button>
                <button
                  type="button"
                  className="btn-removed-popup"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                    setTimeout(() => setEditing(false), 0);
                  }}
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

function RoadsideServiceMarker({
  service,
  compact = false,
  repositionMode = false,
  canEditPlaces = false,
  onMovePlace,
  onDeletePlace,
  userPosition,
  onConfirmAssistance,
  onCreateAssistance,
  onUpdateAssistance,
  onNavigateToPlace,
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: service.name || '',
    service_type: service.service_type || 'mechanic',
    schedule:
      service.schedule && service.schedule !== 'Horario según taller' ? service.schedule : '',
    phone: service.phone || '',
    whatsapp: service.whatsapp || '',
  });

  const meta = ROADSIDE_META[service.service_type] || ROADSIDE_META.tow;
  const waUrl = buildWhatsAppHelpUrl(service.whatsapp, service.name, userPosition);
  const telHref = service.phone ? `tel:${String(service.phone).replace(/[^+\d]/g, '')}` : null;

  const handleSave = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim() || service.name || 'Taller / Auxilio',
        service_type: form.service_type || service.service_type || 'mechanic',
        schedule: form.schedule.trim() || 'Horario según taller',
        phone: form.phone.trim() || null,
        whatsapp: form.whatsapp.trim() || null,
      };
      if (service.isOsm && onCreateAssistance) {
        await onCreateAssistance({
          ...payload,
          latitude: Number(service.latitude),
          longitude: Number(service.longitude),
          address: service.address || '',
          department: 'Lima',
          is_24h: /24\s*h/i.test(payload.schedule),
          notes: '',
        });
      } else if (onUpdateAssistance) {
        await onUpdateAssistance(service.id, payload);
      }
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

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
      <Popup minWidth={260}>
        <div
          className="radar-popup"
          onClick={(e) => {
            e.stopPropagation();
            if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
          }}
        >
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

          {!editing ? (
            <>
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
                {service.isOsm ? (
                  <span>📍 Mapa OpenStreetMap · Ayuda completando horario y teléfono</span>
                ) : (
                  <span>👍 {service.confirmations ?? 1} confirmaciones</span>
                )}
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
                  className="btn-confirm-popup"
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
                {(service.isOsm ? onCreateAssistance : onUpdateAssistance) && (
                  <button
                    type="button"
                    className="btn-photo-popup"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                      setTimeout(() => setEditing(true), 0);
                    }}
                  >
                    ✏️ {service.phone ? 'Editar datos' : 'Completar datos'}
                  </button>
                )}
                {!service.isOsm && (
                  <button
                    type="button"
                    className="btn-photo-popup"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                      onConfirmAssistance(service.id);
                    }}
                  >
                    ✓ Confirmar
                  </button>
                )}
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
            </>
          ) : (
            <form onSubmit={handleSave} className="place-inline-form">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label style={{ fontSize: 12 }}>
                  Nombre del taller / servicio
                  <input
                    type="text"
                    required
                    placeholder="Ej. Taller Integral Motors"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    style={{ width: '100%' }}
                  />
                </label>
                <label style={{ fontSize: 12 }}>
                  Tipo
                  <select
                    value={form.service_type}
                    onChange={(e) => setForm((f) => ({ ...f, service_type: e.target.value }))}
                    style={{ width: '100%' }}
                  >
                    <option value="mechanic">🔧 Mecánico</option>
                    <option value="tire_shop">🛞 Vulcanizadora / Llantas</option>
                    <option value="tow">🚛 Grúa</option>
                    <option value="roadside_aid">🚨 Auxilio vial</option>
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>
                  Horario de atención
                  <input
                    type="text"
                    placeholder="Ej. Lun-Sáb 8am - 7pm o 24 horas"
                    value={form.schedule}
                    onChange={(e) => setForm((f) => ({ ...f, schedule: e.target.value }))}
                    style={{ width: '100%' }}
                  />
                </label>
                <label style={{ fontSize: 12 }}>
                  Teléfono / Celular
                  <input
                    type="tel"
                    placeholder="Ej. 999 888 777"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    style={{ width: '100%' }}
                  />
                </label>
              </div>
              <div className="popup-actions" style={{ marginTop: 8 }}>
                <button type="submit" className="btn-confirm-popup" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
                <button
                  type="button"
                  className="btn-removed-popup"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.nativeEvent) L.DomEvent.stopPropagation(e.nativeEvent);
                    setTimeout(() => setEditing(false), 0);
                  }}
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
  onCreateParking,
  onConfirmAssistance,
  onCreateAssistance,
  onUpdateAssistance,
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

  // Grifos, parqueos y auxilio reales descubiertos dinámicamente en el área visible del mapa (zoom >= 13)
  const [viewportOsmFuel, setViewportOsmFuel] = useState([]);
  const [viewportOsmParking, setViewportOsmParking] = useState([]);
  const [viewportOsmAssistance, setViewportOsmAssistance] = useState([]);
  const fetchedFuelTilesRef = useRef(new Set());
  const fetchedParkingTilesRef = useRef(new Set());
  const fetchedAssistanceTilesRef = useRef(new Set());

  useEffect(() => {
    // Grifos solo se cargan y muestran cuando el zoom está muy cerca (>= 16)
    if (!showFuel || zoom < 16 || !bounds) return;
    const south = bounds.getSouth();
    const west = bounds.getWest();
    const north = bounds.getNorth();
    const east = bounds.getEast();
    const key = `${south.toFixed(2)}|${west.toFixed(2)}|${north.toFixed(2)}|${east.toFixed(2)}`;
    if (fetchedFuelTilesRef.current.has(key)) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      fetchOsmPlacesInBounds({ south, west, north, east }, 'fuel').then((found) => {
        if (cancelled) return;
        if (Array.isArray(found) && found.length > 0) {
          fetchedFuelTilesRef.current.add(key);
          setViewportOsmFuel((prev) => {
            const next = [...prev];
            for (const item of found) {
              const dup = next.some(
                (p) => haversineMeters(p.latitude, p.longitude, item.latitude, item.longitude) < 40
              );
              if (!dup) next.push(item);
            }
            return next;
          });
        }
      });
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showFuel, zoom, bounds]);

  useEffect(() => {
    if (!showParking || zoom < 13 || !bounds) return;
    const south = bounds.getSouth();
    const west = bounds.getWest();
    const north = bounds.getNorth();
    const east = bounds.getEast();
    const key = `${south.toFixed(2)}|${west.toFixed(2)}|${north.toFixed(2)}|${east.toFixed(2)}`;
    if (fetchedParkingTilesRef.current.has(key)) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      fetchOsmPlacesInBounds({ south, west, north, east }, 'parking').then((found) => {
        if (cancelled) return;
        if (Array.isArray(found) && found.length > 0) {
          fetchedParkingTilesRef.current.add(key);
          setViewportOsmParking((prev) => {
            const next = [...prev];
            for (const item of found) {
              const dup = next.some(
                (p) => haversineMeters(p.latitude, p.longitude, item.latitude, item.longitude) < 40
              );
              if (!dup) next.push(item);
            }
            return next;
          });
        }
      });
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showParking, zoom, bounds]);

  const mergedFuelStations = useMemo(() => {
    if (!viewportOsmFuel.length) return fuelStations;
    const merged = [...fuelStations];
    for (const osm of viewportOsmFuel) {
      const dup = merged.some(
        (m) =>
          haversineMeters(
            Number(m.latitude),
            Number(m.longitude),
            Number(osm.latitude),
            Number(osm.longitude)
          ) < 45
      );
      if (!dup) merged.push(osm);
    }
    return merged;
  }, [fuelStations, viewportOsmFuel]);

  const mergedParkingLots = useMemo(() => {
    if (!viewportOsmParking.length) return parkingLots;
    const merged = [...parkingLots];
    for (const osm of viewportOsmParking) {
      const dup = merged.some(
        (m) =>
          haversineMeters(
            Number(m.latitude),
            Number(m.longitude),
            Number(osm.latitude),
            Number(osm.longitude)
          ) < 45
      );
      if (!dup) merged.push(osm);
    }
    return merged;
  }, [parkingLots, viewportOsmParking]);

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

  // Grifos solo visibles con zoom muy cercano (>= 16), salvo en modo reubicación
  const visibleFuel = useMemo(() => {
    if (!showFuel) return [];
    if (!repositionMode && zoom < 16) return [];
    return filterVisible(mergedFuelStations);
  }, [showFuel, repositionMode, mergedFuelStations, zoom, bounds, userPosition]);
  const visibleParking = useMemo(
    () => (showParking ? filterVisible(mergedParkingLots) : []),
    [showParking, mergedParkingLots, zoom, bounds, userPosition]
  );
  useEffect(() => {
    if (!showAssistance || zoom < 13 || !bounds) return;
    const south = bounds.getSouth();
    const west = bounds.getWest();
    const north = bounds.getNorth();
    const east = bounds.getEast();
    const key = `${south.toFixed(2)}|${west.toFixed(2)}|${north.toFixed(2)}|${east.toFixed(2)}`;
    if (fetchedAssistanceTilesRef.current.has(key)) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      fetchOsmPlacesInBounds({ south, west, north, east }, 'assistance').then((found) => {
        if (cancelled) return;
        if (Array.isArray(found) && found.length > 0) {
          fetchedAssistanceTilesRef.current.add(key);
          setViewportOsmAssistance((prev) => {
            const next = [...prev];
            for (const item of found) {
              const dup = next.some(
                (p) => haversineMeters(p.latitude, p.longitude, item.latitude, item.longitude) < 40
              );
              if (!dup) next.push(item);
            }
            return next;
          });
        }
      });
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showAssistance, zoom, bounds]);

  const mergedRoadsideServices = useMemo(() => {
    if (!viewportOsmAssistance.length) return roadsideServices;
    const merged = [...roadsideServices];
    for (const osm of viewportOsmAssistance) {
      const dup = merged.some(
        (m) =>
          haversineMeters(
            Number(m.latitude),
            Number(m.longitude),
            Number(osm.latitude),
            Number(osm.longitude)
          ) < 45
      );
      if (!dup) merged.push(osm);
    }
    return merged;
  }, [roadsideServices, viewportOsmAssistance]);

  const visibleAssistance = useMemo(
    () => (showAssistance ? filterVisible(mergedRoadsideServices) : []),
    [showAssistance, mergedRoadsideServices, zoom, bounds, userPosition]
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
          onCreateParking={onCreateParking}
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
          onCreateAssistance={onCreateAssistance}
          onUpdateAssistance={onUpdateAssistance}
          onNavigateToPlace={onNavigateToPlace}
        />
      ))}
    </>
  );
}
