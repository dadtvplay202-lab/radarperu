-- ============================================================================
-- Radar Perú - Permiso por usuario Gmail para mover radares + restaurar radar Evitamiento
-- ============================================================================
SET NAMES utf8mb4;

ALTER TABLE user_sync_profiles
  ADD COLUMN IF NOT EXISTS can_move_radars TINYINT(1) NOT NULL DEFAULT 0 AFTER timeline_json;

-- Regresar "Radar Vía de Evitamiento - El Agustino" a su ubicación original en Vía de Evitamiento
UPDATE radars
SET latitude = -12.0302357,
    longitude = -77.0010784
WHERE title = 'Radar Vía de Evitamiento - El Agustino';
