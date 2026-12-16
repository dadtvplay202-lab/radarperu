import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { fetchRoadSpeedLimit, haversineMeters } from '../services/navigation';

const DEPARTMENTS = [
  'Lima',
  'Callao',
  'Amazonas',
  'Áncash',
  'Apurímac',
  'Arequipa',
  'Ayacucho',
  'Cajamarca',
  'Cusco',
  'Huancavelica',
  'Huánuco',
  'Ica',
  'Junín',
  'La Libertad',
  'Lambayeque',
  'Loreto',
  'Madre de Dios',
  'Moquegua',
  'Pasco',
  'Piura',
  'Puno',
  'San Martín',
  'Tacna',
  'Tumbes',
  'Ucayali',
];

export default function ReportModal({
  coords,
  onClose,
  onSubmitRadar,
  onSubmitTraffic,
  onSubmitFuel,
  onSubmitParking,
  onSubmitAssistance,
  speedCorrections,
  onSaveSpeedCorrection,
  currentRoadInfo,
}) {
  const [mode, setMode] = useState('traffic');
  const [selectedRoad, setSelectedRoad] = useState(null);
  const [roadError, setRoadError] = useState('');
  const [correctedLimit, setCorrectedLimit] = useState(null);
  const [school, setSchool] = useState(false);

  useEffect(() => {
    if (mode !== 'limit') return;
    const controller = new AbortController();
    const fallbackRoad =
      currentRoadInfo &&
      currentRoadInfo.lookupPosition &&
      haversineMeters(
        coords.lat,
        coords.lng,
        currentRoadInfo.lookupPosition.lat,
        currentRoadInfo.lookupPosition.lng
      ) <= 250
        ? currentRoadInfo
        : {
            wayId: `coords:${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`,
            roadName: currentRoadInfo?.roadName || 'Tramo actual (por GPS)',
            speedLimit: currentRoadInfo?.speedLimit ?? null,
            fallback: true,
          };

    setSelectedRoad(fallbackRoad);
    setRoadError('');
    fetchRoadSpeedLimit(coords.lat, coords.lng, controller.signal)
      .then((road) => {
        if (controller.signal.aborted) return;
        if (road?.wayId) {
          setSelectedRoad(road);
        }
      })
      .catch(() => {
        // Mantiene el tramo por GPS para que siempre permita guardar el límite
      });
    return () => controller.abort();
  }, [mode, coords, currentRoadInfo]);

  const existingCorrection = selectedRoad && speedCorrections.find((item) =>
    item.wayId === selectedRoad.wayId && item.school === school &&
    (!school || haversineMeters(coords.lat, coords.lng, item.lat, item.lng) <= 80)
  );

  // Campos de radar/control
  const [title, setTitle] = useState('');
  const [type, setType] = useState('speed_camera');
  const [speedLimit, setSpeedLimit] = useState('60');
  const [department, setDepartment] = useState('Lima');

  // Campos de tráfico comunitario
  const [category, setCategory] = useState('accident');
  const [severity, setSeverity] = useState('high');

  // Campos de grifo y precios
  const [fuelBrand, setFuelBrand] = useState('Primax');
  const [priceRegular, setPriceRegular] = useState('');
  const [pricePremium, setPricePremium] = useState('');
  const [priceDiesel, setPriceDiesel] = useState('');
  const [priceGlp, setPriceGlp] = useState('');
  const [priceGnv, setPriceGnv] = useState('');
  const [fuel24h, setFuel24h] = useState(true);

  // Campos de estacionamiento
  const [parkingOperator, setParkingOperator] = useState('');
  const [hourlyRate, setHourlyRate] = useState('');
  const [dailyRate, setDailyRate] = useState('');
  const [parkingSchedule, setParkingSchedule] = useState('24 horas');
  const [parkingAvail, setParkingAvail] = useState('available');
  const [parkingCovered, setParkingCovered] = useState(true);

  // Campos de asistencia vehicular
  const [assistType, setAssistType] = useState('tow');
  const [assistPhone, setAssistPhone] = useState('');
  const [assistWhatsapp, setAssistWhatsapp] = useState('');
  const [assistSchedule, setAssistSchedule] = useState('24 horas');
  const [assist24h, setAssist24h] = useState(true);

  // Compartidos
  const [roadName, setRoadName] = useState('');
  const [description, setDescription] = useState('');
  const [photoFile, setPhotoFile] = useState(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (mode === 'limit') {
        const targetRoad = selectedRoad || {
          wayId: `coords:${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`,
          roadName: 'Tramo actual (por GPS)',
        };
        const finalLimit = school ? 30 : Number(correctedLimit ?? existingCorrection?.speedLimit);
        if (!school && (!Number.isFinite(finalLimit) || finalLimit < 10 || finalLimit > 130)) {
          setRoadError('Ingresa un límite válido entre 10 y 130 km/h.');
          return;
        }
        onSaveSpeedCorrection({
          wayId: targetRoad.wayId,
          roadName: targetRoad.roadName || '',
          speedLimit: finalLimit,
          school,
          lat: coords.lat,
          lng: coords.lng,
        }, existingCorrection);
      } else if (mode === 'radar') {
        if (!title.trim()) return;
        await onSubmitRadar(
          {
            title: title.trim(),
            type,
            latitude: coords.lat,
            longitude: coords.lng,
            speed_limit_kmh: type === 'school_zone' ? 30 : (speedLimit ? Number(speedLimit) : null),
            department,
            road_name: roadName.trim(),
            description: description.trim(),
          },
          photoFile
        );
      } else if (mode === 'fuel') {
        if (!title.trim()) return;
        await onSubmitFuel?.({
          name: title.trim(),
          brand: fuelBrand,
          latitude: coords.lat,
          longitude: coords.lng,
          address: roadName.trim(),
          department,
          price_regular: priceRegular || null,
          price_premium: pricePremium || null,
          price_diesel: priceDiesel || null,
          price_glp: priceGlp || null,
          price_gnv: priceGnv || null,
          is_24h: fuel24h,
        });
      } else if (mode === 'parking') {
        if (!title.trim()) return;
        await onSubmitParking?.({
          name: title.trim(),
          operator: parkingOperator.trim(),
          latitude: coords.lat,
          longitude: coords.lng,
          address: roadName.trim(),
          department,
          hourly_rate: hourlyRate || null,
          daily_rate: dailyRate || null,
          schedule: parkingSchedule.trim() || '24 horas',
          availability: parkingAvail,
          is_covered: parkingCovered,
        });
      } else if (mode === 'assistance') {
        if (!title.trim()) return;
        await onSubmitAssistance?.({
          name: title.trim(),
          service_type: assistType,
          phone: assistPhone.trim(),
          whatsapp: assistWhatsapp.trim(),
          latitude: coords.lat,
          longitude: coords.lng,
          address: roadName.trim(),
          department,
          schedule: assistSchedule.trim() || '24 horas',
          is_24h: assist24h,
          notes: description.trim(),
        });
      } else {
        await onSubmitTraffic({
          category,
          severity,
          latitude: coords.lat,
          longitude: coords.lng,
          road_name: roadName.trim(),
          description: description.trim() || `Reporte comunitario: ${category}`,
        });
      }
      onClose();
    } catch (error) {
      if (mode !== 'limit') throw error;
      setRoadError('No se pudo guardar la corrección en este dispositivo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="modal-header">
          <h3>Reportar en Radar Perú</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={mode === 'traffic' ? 'active' : ''}
            onClick={() => setMode('traffic')}
          >
            🚦 Tráfico en vivo
          </button>
          <button
            type="button"
            className={mode === 'radar' ? 'active' : ''}
            onClick={() => setMode('radar')}
          >
            📷 Radar / Control
          </button>
          <button type="button" className={mode === 'limit' ? 'active' : ''} onClick={() => setMode('limit')}>
            Corregir límite
          </button>
          <button type="button" className={mode === 'fuel' ? 'active' : ''} onClick={() => setMode('fuel')}>
            ⛽ Grifo
          </button>
          <button type="button" className={mode === 'parking' ? 'active' : ''} onClick={() => setMode('parking')}>
            🅿️ Estacionamiento
          </button>
          <button type="button" className={mode === 'assistance' ? 'active' : ''} onClick={() => setMode('assistance')}>
            🆘 Asistencia
          </button>
        </div>

        <p className="modal-coords">
          Ubicación: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
        </p>

        <form onSubmit={handleSubmit} className="modal-form">
          {mode === 'limit' ? (
            <>
              {roadError && <p role="alert" className="error-text">{roadError}</p>}
              {!roadError && !selectedRoad && <p>Identificando el tramo…</p>}
              {selectedRoad && (
                <>
                  <p>Tramo: <strong>{selectedRoad.roadName || 'Vía sin nombre'}</strong></p>
                  <label>
                    Tipo de corrección
                    <select value={school ? 'school' : 'road'} onChange={(e) => {
                      setSchool(e.target.value === 'school');
                      setCorrectedLimit(null);
                    }}>
                      <option value="road">Límite señalizado del tramo</option>
                      <option value="school">Zona escolar (30 km/h)</option>
                    </select>
                  </label>
                  {!school && (
                    <>
                      <label>
                        Límite señalizado (km/h)
                        <input type="number" required min="10" max="130"
                          placeholder="Ej. 90 o 100"
                          value={correctedLimit ?? existingCorrection?.speedLimit ?? ''}
                          onChange={(e) => setCorrectedLimit(e.target.value)} />
                      </label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {[30, 50, 60, 80, 90, 100].map((val) => (
                          <button
                            key={val}
                            type="button"
                            className="btn-secondary"
                            style={{
                              padding: '5px 10px',
                              fontSize: '0.8rem',
                              borderColor:
                                Number(correctedLimit ?? existingCorrection?.speedLimit) === val
                                  ? '#38bdf8'
                                  : undefined,
                            }}
                            onClick={() => setCorrectedLimit(String(val))}
                          >
                            {val} km/h
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  <p>{school ? 'Se aplica cerca del punto marcado, sobre esta vía.' : 'Se aplica a este tramo del mapa.'} Se guarda en este dispositivo.</p>
                  {existingCorrection && (
                    <button type="button" className="btn-secondary" onClick={() => {
                      try {
                        onSaveSpeedCorrection(null, existingCorrection);
                        onClose();
                      } catch {
                        setRoadError('No se pudo retirar la corrección.');
                      }
                    }}>Quitar corrección</button>
                  )}
                </>
              )}
            </>
          ) : mode === 'fuel' ? (
            <>
              <div className="form-row">
                <label>
                  Nombre del grifo *
                  <input
                    type="text"
                    required
                    placeholder="Ej. Primax Av. Angamos"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  Marca
                  <select value={fuelBrand} onChange={(e) => setFuelBrand(e.target.value)}>
                    <option value="Primax">Primax</option>
                    <option value="Repsol">Repsol</option>
                    <option value="Petroperú">Petroperú</option>
                    <option value="Pecsa">Pecsa</option>
                    <option value="Terpel">Terpel</option>
                    <option value="Otro">Otro</option>
                  </select>
                </label>
              </div>

              <div className="form-row">
                <label>
                  Regular (S/ gal)
                  <input
                    type="number"
                    step="0.01"
                    placeholder="15.50"
                    value={priceRegular}
                    onChange={(e) => setPriceRegular(e.target.value)}
                  />
                </label>
                <label>
                  Premium (S/ gal)
                  <input
                    type="number"
                    step="0.01"
                    placeholder="17.20"
                    value={pricePremium}
                    onChange={(e) => setPricePremium(e.target.value)}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Diésel (S/ gal)
                  <input
                    type="number"
                    step="0.01"
                    placeholder="15.70"
                    value={priceDiesel}
                    onChange={(e) => setPriceDiesel(e.target.value)}
                  />
                </label>
                <label>
                  GLP (S/ gal)
                  <input
                    type="number"
                    step="0.01"
                    placeholder="7.10"
                    value={priceGlp}
                    onChange={(e) => setPriceGlp(e.target.value)}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  GNV (S/ m³)
                  <input
                    type="number"
                    step="0.01"
                    placeholder="1.75"
                    value={priceGnv}
                    onChange={(e) => setPriceGnv(e.target.value)}
                  />
                </label>
                <label>
                  Dirección / Avenida
                  <input
                    type="text"
                    placeholder="Ej. Av. Brasil cdra. 9"
                    value={roadName}
                    onChange={(e) => setRoadName(e.target.value)}
                  />
                </label>
              </div>

              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={fuel24h}
                  onChange={(e) => setFuel24h(e.target.checked)}
                />
                <span>Atención 24 horas</span>
              </label>
            </>
          ) : mode === 'parking' ? (
            <>
              <div className="form-row">
                <label>
                  Nombre del estacionamiento *
                  <input
                    type="text"
                    required
                    placeholder="Ej. Playa Los Portales Centro"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  Operador (opcional)
                  <input
                    type="text"
                    placeholder="Los Portales, Aparca..."
                    value={parkingOperator}
                    onChange={(e) => setParkingOperator(e.target.value)}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Tarifa por hora (S/)
                  <input
                    type="number"
                    step="0.50"
                    placeholder="6.00"
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(e.target.value)}
                  />
                </label>
                <label>
                  Tarifa día (S/ opc.)
                  <input
                    type="number"
                    step="1"
                    placeholder="30.00"
                    value={dailyRate}
                    onChange={(e) => setDailyRate(e.target.value)}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Horario
                  <input
                    type="text"
                    placeholder="24 horas o 07:00 - 22:00"
                    value={parkingSchedule}
                    onChange={(e) => setParkingSchedule(e.target.value)}
                  />
                </label>
                <label>
                  Disponibilidad actual
                  <select value={parkingAvail} onChange={(e) => setParkingAvail(e.target.value)}>
                    <option value="available">🟢 Disponible</option>
                    <option value="limited">🟠 Pocos cupos</option>
                    <option value="full">🔴 Lleno</option>
                  </select>
                </label>
              </div>

              <label>
                Dirección / Referencia
                <input
                  type="text"
                  placeholder="Ej. Av. Abancay cdra. 4"
                  value={roadName}
                  onChange={(e) => setRoadName(e.target.value)}
                />
              </label>

              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={parkingCovered}
                  onChange={(e) => setParkingCovered(e.target.checked)}
                />
                <span>Estacionamiento techado</span>
              </label>
            </>
          ) : mode === 'assistance' ? (
            <>
              <div className="form-row">
                <label>
                  Nombre del servicio / taller *
                  <input
                    type="text"
                    required
                    placeholder="Ej. Grúas Lima 24h / Vulcanizadora..."
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  Tipo de asistencia
                  <select value={assistType} onChange={(e) => setAssistType(e.target.value)}>
                    <option value="tow">🚛 Grúa</option>
                    <option value="mechanic">🔧 Mecánico</option>
                    <option value="tire_shop">🛞 Vulcanizadora</option>
                    <option value="roadside_aid">🚨 Auxilio en carretera</option>
                  </select>
                </label>
              </div>

              <div className="form-row">
                <label>
                  Teléfono
                  <input
                    type="tel"
                    placeholder="Ej. 01-445-0000 o 999111222"
                    value={assistPhone}
                    onChange={(e) => setAssistPhone(e.target.value)}
                  />
                </label>
                <label>
                  WhatsApp (con 51)
                  <input
                    type="tel"
                    placeholder="Ej. 51999111222"
                    value={assistWhatsapp}
                    onChange={(e) => setAssistWhatsapp(e.target.value)}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Horario
                  <input
                    type="text"
                    placeholder="24 horas o 08:00 - 20:00"
                    value={assistSchedule}
                    onChange={(e) => setAssistSchedule(e.target.value)}
                  />
                </label>
                <label>
                  Dirección / Carretera
                  <input
                    type="text"
                    placeholder="Ej. Av. Angamos cdra. 18"
                    value={roadName}
                    onChange={(e) => setRoadName(e.target.value)}
                  />
                </label>
              </div>

              <label>
                Servicios que ofrece (opcional)
                <input
                  type="text"
                  placeholder="Ej. Plataforma, batería, parchado, escáner..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>

              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={assist24h}
                  onChange={(e) => setAssist24h(e.target.checked)}
                />
                <span>Atención 24 horas</span>
              </label>
            </>
          ) : mode === 'traffic' ? (
            <>
              <div className="form-row">
                <label>
                  Incidente comunitario
                  <select value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="accident">💥 Accidente</option>
                    <option value="broken_vehicle">🔧 Vehículo averiado</option>
                    <option value="congestion">🚗 Congestión</option>
                    <option value="flooded_street">🌊 Calle inundada</option>
                    <option value="construction">🚧 Obras / Mantenimiento</option>
                    <option value="road_closed">⛔ Calle cerrada</option>
                    <option value="detour">↪️ Desvío temporal</option>
                  </select>
                </label>

                <label>
                  Nivel / Impacto
                  <select value={severity} onChange={(e) => setSeverity(e.target.value)}>
                    <option value="low">Leve</option>
                    <option value="moderate">Moderado</option>
                    <option value="high">Alto</option>
                    <option value="critical">Crítico (vía bloqueada)</option>
                  </select>
                </label>
              </div>

              <label>
                Avenida / Calle
                <input
                  type="text"
                  placeholder="Ej. Av. Javier Prado altura Navarrete"
                  value={roadName}
                  onChange={(e) => setRoadName(e.target.value)}
                />
              </label>

              <label>
                Descripción breve
                <textarea
                  rows={2}
                  required
                  placeholder="Ej. Choque en carril derecho, tráfico lento..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
            </>
          ) : (
            <>
              <label>
                Título / Referencia
                <input
                  type="text"
                  required
                  placeholder={
                    type === 'speed_bump'
                      ? 'Ej. Rompemuelle Av. Túpac Amaru / Bache profundo'
                      : type === 'traffic_light'
                        ? 'Ej. Semáforo Av. 28 de Julio con Av. Grau'
                        : 'Ej. Cámara Av. Javier Prado Oeste'
                  }
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>

              <div className="form-row">
                <label>
                  Tipo
                  <select value={type} onChange={(e) => setType(e.target.value)}>
                    <option value="speed_camera">Cámara de velocidad</option>
                    <option value="red_light_camera">Cámara de semáforo</option>
                    <option value="traffic_light">🚦 Semáforo</option>
                    <option value="mobile_radar">Radar móvil</option>
                    <option value="police_control">Control policial</option>
                    <option value="school_zone">Zona escolar</option>
                    <option value="speed_bump">〰️ Rompemuelles / Resalto / Bache</option>
                    <option value="hazard">Peligro / Curva / Neblina</option>
                    <option value="toll_booth">💰 Peaje</option>
                  </select>
                </label>

                <label>
                  Límite (km/h)
                  <input
                    type="number"
                    min="10"
                    max="130"
                    value={
                      type === 'school_zone'
                        ? '30'
                        : type === 'speed_bump' || type === 'traffic_light'
                          ? ''
                          : speedLimit
                    }
                    disabled={
                      type === 'school_zone' || type === 'speed_bump' || type === 'traffic_light'
                    }
                    onChange={(e) => setSpeedLimit(e.target.value)}
                  />
                </label>
              </div>

              <div className="form-row">
                <label>
                  Departamento
                  <select value={department} onChange={(e) => setDepartment(e.target.value)}>
                    {DEPARTMENTS.map((dep) => (
                      <option key={dep} value={dep}>
                        {dep}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Vía / Avenida
                  <input
                    type="text"
                    placeholder="Ej. Panamericana Sur"
                    value={roadName}
                    onChange={(e) => setRoadName(e.target.value)}
                  />
                </label>
              </div>

              <label>
                Detalles (opcional)
                <textarea
                  rows={2}
                  placeholder="Sentido de la vía, horario habitual..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>

              <label>
                Fotografía (opcional, JPG/PNG/WEBP)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                />
              </label>
            </>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={saving || (mode === 'limit' && !selectedRoad)}>
              {mode === 'limit' ? 'Guardar corrección' : saving ? 'Publicando...' : 'Publicar en vivo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
