import { useState } from 'react';
import { Marker, Popup } from 'react-leaflet';
import L from 'leaflet';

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

function createRoadsideIcon(serviceType) {
  const meta = ROADSIDE_META[serviceType] || ROADSIDE_META.tow;
  return L.divIcon({
    className: 'custom-place-icon',
    html: `<div class="place-pin" style="background:${meta.color}"><span>${meta.badge}</span><b class="place-pin-price">${meta.label}</b></div>`,
    iconSize: [78, 28],
    iconAnchor: [39, 14],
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

function createFuelIcon(priceRegular) {
  const priceTag = priceRegular ? `<b class="place-pin-price">S/${Number(priceRegular).toFixed(2)}</b>` : '';
  return L.divIcon({
    className: 'custom-place-icon',
    html: `<div class="place-pin place-pin-fuel"><span>⛽</span>${priceTag}</div>`,
    iconSize: [priceRegular ? 68 : 28, 28],
    iconAnchor: [priceRegular ? 34 : 14, 14],
    popupAnchor: [0, -14],
  });
}

function createParkingIcon(availability, hourlyRate) {
  const meta = PARKING_AVAIL[availability] || PARKING_AVAIL.available;
  const rateTag = hourlyRate ? `<b class="place-pin-price">S/${Number(hourlyRate).toFixed(0)}/h</b>` : '';
  return L.divIcon({
    className: 'custom-place-icon',
    html: `<div class="place-pin place-pin-parking" style="background:${meta.color}"><span>🅿️</span>${rateTag}</div>`,
    iconSize: [hourlyRate ? 62 : 28, 28],
    iconAnchor: [hourlyRate ? 31 : 14, 14],
    popupAnchor: [0, -14],
  });
}

function FuelStationMarker({ station, onConfirmFuel, onUpdateFuelPrices, onNavigateToPlace }) {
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
      await onUpdateFuelPrices(station.id, form);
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

  return (
    <Marker
      position={[Number(station.latitude), Number(station.longitude)]}
      icon={createFuelIcon(station.price_regular)}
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
                {!station.isOsm && (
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

function ParkingLotMarker({ lot, onUpdateParkingAvailability, onNavigateToPlace }) {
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

  return (
    <Marker
      position={[Number(lot.latitude), Number(lot.longitude)]}
      icon={createParkingIcon(lot.availability, lot.hourly_rate)}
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
          </div>
        </div>
      </Popup>
    </Marker>
  );
}

function RoadsideServiceMarker({ service, userPosition, onConfirmAssistance, onNavigateToPlace }) {
  const meta = ROADSIDE_META[service.service_type] || ROADSIDE_META.tow;
  const waUrl = buildWhatsAppHelpUrl(service.whatsapp, service.name, userPosition);
  const telHref = service.phone ? `tel:${String(service.phone).replace(/[^+\d]/g, '')}` : null;

  return (
    <Marker
      position={[Number(service.latitude), Number(service.longitude)]}
      icon={createRoadsideIcon(service.service_type)}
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
  fuelStations = [],
  parkingLots = [],
  roadsideServices = [],
  userPosition = null,
  onConfirmFuel,
  onUpdateFuelPrices,
  onUpdateParkingAvailability,
  onConfirmAssistance,
  onNavigateToPlace,
}) {
  return (
    <>
      {showFuel &&
        fuelStations.map((st) => (
          <FuelStationMarker
            key={`fuel-${st.id}`}
            station={st}
            onConfirmFuel={onConfirmFuel}
            onUpdateFuelPrices={onUpdateFuelPrices}
            onNavigateToPlace={onNavigateToPlace}
          />
        ))}
      {showParking &&
        parkingLots.map((lot) => (
          <ParkingLotMarker
            key={`park-${lot.id}`}
            lot={lot}
            onUpdateParkingAvailability={onUpdateParkingAvailability}
            onNavigateToPlace={onNavigateToPlace}
          />
        ))}
      {showAssistance &&
        roadsideServices.map((svc) => (
          <RoadsideServiceMarker
            key={`aid-${svc.id}`}
            service={svc}
            userPosition={userPosition}
            onConfirmAssistance={onConfirmAssistance}
            onNavigateToPlace={onNavigateToPlace}
          />
        ))}
    </>
  );
}
