-- ============================================================================
-- Radar Perú - Esquema de Base de Datos MySQL
-- Motor: MySQL 8.0+ / MariaDB 10.6+
-- ============================================================================

CREATE DATABASE IF NOT EXISTS radar_peru
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE radar_peru;

-- ----------------------------------------------------------------------------
-- Tabla: users (Conductores y moderadores)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('driver', 'moderator', 'admin') NOT NULL DEFAULT 'driver',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: radars (Radares de velocidad, fotopapeletas, controles y alertas)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS radars (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(140) NOT NULL,
  type ENUM('speed_camera', 'mobile_radar', 'red_light_camera', 'police_control', 'school_zone', 'hazard', 'toll_booth', 'speed_bump') NOT NULL DEFAULT 'speed_camera',
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  speed_limit_kmh SMALLINT UNSIGNED NULL COMMENT 'Límite máximo permitido en km/h',
  direction_deg SMALLINT UNSIGNED NULL COMMENT 'Rumbo aproximado 0-359 grados',
  department VARCHAR(80) NOT NULL DEFAULT 'Lima',
  road_name VARCHAR(160) NULL,
  description TEXT NULL,
  photo_url VARCHAR(255) NULL COMMENT 'Ruta o URL de fotografía de la cámara',
  status ENUM('active', 'pending', 'inactive') NOT NULL DEFAULT 'active',
  verification_status ENUM('verified', 'pending', 'removed') NOT NULL DEFAULT 'pending',
  confirmations INT UNSIGNED NOT NULL DEFAULT 1,
  reports_against INT UNSIGNED NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  reported_by INT UNSIGNED NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_radars_coords (latitude, longitude),
  INDEX idx_radars_status_type (status, type),
  INDEX idx_radars_department (department),
  CONSTRAINT fk_radars_user FOREIGN KEY (reported_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: traffic_reports (Incidentes en vivo y futura caché de TomTom Traffic)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS traffic_reports (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source ENUM('community', 'tomtom') NOT NULL DEFAULT 'community',
  external_id VARCHAR(120) NULL COMMENT 'ID de incidente TomTom cuando se integre',
  category ENUM('congestion', 'accident', 'broken_vehicle', 'road_closed', 'construction', 'detour', 'weather', 'flooded_street') NOT NULL DEFAULT 'congestion',
  severity ENUM('low', 'moderate', 'high', 'critical') NOT NULL DEFAULT 'moderate',
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  road_name VARCHAR(160) NULL,
  delay_seconds INT UNSIGNED NOT NULL DEFAULT 0,
  description VARCHAR(255) NOT NULL,
  confirmations INT UNSIGNED NOT NULL DEFAULT 1,
  reports_against INT UNSIGNED NOT NULL DEFAULT 0,
  expires_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_traffic_coords (latitude, longitude),
  INDEX idx_traffic_source (source, external_id),
  INDEX idx_traffic_expires (expires_at)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: saved_routes (Rutas frecuentes del usuario)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS saved_routes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  name VARCHAR(120) NOT NULL,
  origin_label VARCHAR(160) NOT NULL,
  origin_lat DECIMAL(10, 7) NOT NULL,
  origin_lng DECIMAL(10, 7) NOT NULL,
  dest_label VARCHAR(160) NOT NULL,
  dest_lat DECIMAL(10, 7) NOT NULL,
  dest_lng DECIMAL(10, 7) NOT NULL,
  distance_km DECIMAL(8, 2) NULL,
  duration_min SMALLINT UNSIGNED NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_routes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: user_sync_profiles (Sincronización por correo Gmail entre dispositivos)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_sync_profiles (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(150) NOT NULL UNIQUE,
  display_name VARCHAR(100) NULL,
  saved_places_json LONGTEXT NOT NULL,
  timeline_json LONGTEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_sync_email (email)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: device_sessions (Telemetría de celulares/dispositivos activos y permisos)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_sessions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  device_id VARCHAR(64) NOT NULL UNIQUE,
  email VARCHAR(150) NULL,
  device_type ENUM('mobile', 'tablet', 'desktop') NOT NULL DEFAULT 'mobile',
  platform VARCHAR(80) NULL,
  user_agent VARCHAR(255) NULL,
  perm_gps VARCHAR(20) NOT NULL DEFAULT 'prompt',
  perm_camera VARCHAR(20) NOT NULL DEFAULT 'prompt',
  perm_audio VARCHAR(20) NOT NULL DEFAULT 'prompt',
  gps_active TINYINT(1) NOT NULL DEFAULT 0,
  latitude DECIMAL(10, 7) NULL,
  longitude DECIMAL(10, 7) NULL,
  speed_kmh SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_device_last_seen (last_seen_at),
  INDEX idx_device_email (email)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: gps_track_points (Trazas reales de conductores para aprender vías y velocidades)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gps_track_points (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  device_id VARCHAR(64) NOT NULL,
  email VARCHAR(150) NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  speed_kmh SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  heading SMALLINT UNSIGNED NULL,
  accuracy SMALLINT UNSIGNED NULL,
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_tracks_coords (latitude, longitude),
  INDEX idx_tracks_device_time (device_id, recorded_at),
  INDEX idx_tracks_recorded (recorded_at)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: learned_routes (Algoritmo de aprendizaje de rutas preferidas del conductor)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS learned_routes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(150) NULL,
  origin_lat DECIMAL(10, 7) NOT NULL,
  origin_lng DECIMAL(10, 7) NOT NULL,
  dest_lat DECIMAL(10, 7) NOT NULL,
  dest_lng DECIMAL(10, 7) NOT NULL,
  mid_lat DECIMAL(10, 7) NOT NULL,
  mid_lng DECIMAL(10, 7) NOT NULL,
  waypoints_json TEXT NOT NULL,
  distance_km DECIMAL(8, 2) NULL,
  avg_duration_min SMALLINT UNSIGNED NULL,
  times_driven INT UNSIGNED NOT NULL DEFAULT 1,
  last_driven_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_learned_od (origin_lat, origin_lng, dest_lat, dest_lng),
  INDEX idx_learned_email (email)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: voice_reports (Reportes por voz/audio manos libres para revisión en /admin)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS voice_reports (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  device_id VARCHAR(64) NULL,
  email VARCHAR(150) NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  speed_kmh SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  heading SMALLINT UNSIGNED NULL,
  suggested_type VARCHAR(40) NOT NULL DEFAULT 'speed_camera',
  suggested_speed_limit SMALLINT UNSIGNED NULL,
  transcript TEXT NULL,
  audio_url VARCHAR(255) NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_voice_status_created (status, created_at)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tabla: trip_ratings (Calificaciones de 1 a 5 estrellas al finalizar cada viaje)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS trip_ratings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  device_id VARCHAR(64) NULL,
  email VARCHAR(150) NULL,
  rating TINYINT UNSIGNED NOT NULL,
  comment VARCHAR(255) NULL,
  destination_label VARCHAR(180) NULL,
  distance_km DECIMAL(6, 2) NULL,
  travel_mode VARCHAR(20) NOT NULL DEFAULT 'car',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ratings_created (created_at),
  INDEX idx_ratings_score (rating)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- Tablas: learned_streets & learned_street_contributors (Mapa vial propio)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS learned_streets (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cell_lat DECIMAL(8, 3) NOT NULL,
  cell_lng DECIMAL(8, 3) NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  street_name VARCHAR(160) NOT NULL,
  highway_type VARCHAR(40) NULL,
  direction_label VARCHAR(32) NULL,
  primary_heading SMALLINT UNSIGNED NULL,
  has_opposite_flow TINYINT(1) NOT NULL DEFAULT 0,
  avg_speed_kmh DECIMAL(5, 1) NOT NULL DEFAULT 0.0,
  max_speed_kmh SMALLINT UNSIGNED NULL,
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

-- ----------------------------------------------------------------------------
-- Tabla: collaborator_contributions (Centro de Colaboradores y Revisión)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS collaborator_contributions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  contribution_code VARCHAR(32) NOT NULL UNIQUE,
  user_email VARCHAR(150) NULL,
  device_id VARCHAR(64) NULL,
  user_plan ENUM('free', 'premium') NOT NULL DEFAULT 'free',
  target_type ENUM('radar', 'traffic', 'road', 'voice') NOT NULL DEFAULT 'radar',
  item_type VARCHAR(40) NOT NULL,
  target_id INT UNSIGNED NULL,
  title VARCHAR(180) NOT NULL,
  description VARCHAR(255) NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  speed_limit_kmh SMALLINT UNSIGNED NULL,
  photo_url VARCHAR(255) NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  auto_published TINYINT(1) NOT NULL DEFAULT 0,
  reviewed_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cc_email_status (user_email, status),
  INDEX idx_cc_status_type (status, item_type),
  INDEX idx_cc_coords (latitude, longitude)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
