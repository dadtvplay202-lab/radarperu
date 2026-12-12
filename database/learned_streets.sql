-- ============================================================================
-- Radar Perú - Mapa Vial Propio (Crecimiento automático por usuarios)
-- Agrupa coordenadas por celda (~100 m), filtra errores GPS, cuenta usuarios
-- únicos para nivel de confianza y reduce progresivamente consultas externas.
-- ============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS learned_streets (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cell_lat DECIMAL(8, 3) NOT NULL,
  cell_lng DECIMAL(8, 3) NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  street_name VARCHAR(160) NOT NULL,
  highway_type VARCHAR(40) NULL,
  direction_label VARCHAR(32) NULL COMMENT 'Norte-Sur, Sur-Norte, Este-Oeste, Bidireccional',
  primary_heading SMALLINT UNSIGNED NULL COMMENT 'Rumbo principal 0-359 grados',
  has_opposite_flow TINYINT(1) NOT NULL DEFAULT 0,
  avg_speed_kmh DECIMAL(5, 1) NOT NULL DEFAULT 0.0,
  max_speed_kmh SMALLINT UNSIGNED NULL COMMENT 'Límite máximo verificado en km/h',
  source ENUM('radar_peru', 'osm', 'community_gps') NOT NULL DEFAULT 'community_gps',
  validation_status ENUM('pending', 'verified', 'needs_recheck') NOT NULL DEFAULT 'pending',
  unique_users_count INT UNSIGNED NOT NULL DEFAULT 1,
  samples_count INT UNSIGNED NOT NULL DEFAULT 1,
  last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_learned_cell (cell_lat, cell_lng),
  INDEX idx_learned_coords (latitude, longitude),
  INDEX idx_learned_status (validation_status, unique_users_count),
  INDEX idx_learned_name (street_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS learned_street_contributors (
  street_id INT UNSIGNED NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (street_id, device_id),
  CONSTRAINT fk_lsc_street FOREIGN KEY (street_id) REFERENCES learned_streets(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
