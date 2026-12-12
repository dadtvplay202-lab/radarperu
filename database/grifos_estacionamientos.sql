-- Radar Perú: Mapa de Grifos y Precios + Estacionamientos
-- Compatible con MySQL 8+

CREATE TABLE IF NOT EXISTS fuel_stations (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    brand VARCHAR(60) NOT NULL DEFAULT 'Otro',
    latitude DECIMAL(10, 7) NOT NULL,
    longitude DECIMAL(10, 7) NOT NULL,
    address VARCHAR(200) NULL,
    department VARCHAR(60) NOT NULL DEFAULT 'Lima',
    price_regular DECIMAL(5, 2) NULL,
    price_premium DECIMAL(5, 2) NULL,
    price_diesel DECIMAL(5, 2) NULL,
    price_glp DECIMAL(5, 2) NULL,
    price_gnv DECIMAL(5, 2) NULL,
    is_24h TINYINT(1) NOT NULL DEFAULT 1,
    verification_status ENUM('pending', 'verified') NOT NULL DEFAULT 'pending',
    confirmations INT UNSIGNED NOT NULL DEFAULT 1,
    reported_by_email VARCHAR(150) NULL,
    last_updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_fuel_coords (latitude, longitude),
    INDEX idx_fuel_status (verification_status, confirmations)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS parking_lots (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    operator VARCHAR(80) NULL,
    latitude DECIMAL(10, 7) NOT NULL,
    longitude DECIMAL(10, 7) NOT NULL,
    address VARCHAR(200) NULL,
    department VARCHAR(60) NOT NULL DEFAULT 'Lima',
    hourly_rate DECIMAL(5, 2) NULL,
    daily_rate DECIMAL(5, 2) NULL,
    schedule VARCHAR(100) NOT NULL DEFAULT '24 horas',
    availability ENUM('available', 'limited', 'full') NOT NULL DEFAULT 'available',
    spots_approx INT UNSIGNED NULL,
    is_covered TINYINT(1) NOT NULL DEFAULT 1,
    verification_status ENUM('pending', 'verified') NOT NULL DEFAULT 'pending',
    confirmations INT UNSIGNED NOT NULL DEFAULT 1,
    reported_by_email VARCHAR(150) NULL,
    last_updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_parking_coords (latitude, longitude),
    INDEX idx_parking_avail (availability, verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
