-- ============================================================================
-- Radar Perú - Centro de Colaboradores, Planes Gratis/Premium y Revisión de Aportes
-- ============================================================================
SET NAMES utf8mb4;

ALTER TABLE user_sync_profiles
  ADD COLUMN IF NOT EXISTS user_code VARCHAR(24) NULL AFTER id,
  ADD COLUMN IF NOT EXISTS plan_tier ENUM('free', 'premium') NOT NULL DEFAULT 'free' AFTER can_move_radars,
  ADD COLUMN IF NOT EXISTS submissions_suspended TINYINT(1) NOT NULL DEFAULT 0 AFTER plan_tier,
  ADD COLUMN IF NOT EXISTS total_km DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER submissions_suspended,
  ADD COLUMN IF NOT EXISTS streets_identified INT UNSIGNED NOT NULL DEFAULT 0 AFTER total_km;

UPDATE user_sync_profiles
SET user_code = CONCAT('RP-', LPAD(id, 4, '0'))
WHERE user_code IS NULL OR user_code = '';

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
