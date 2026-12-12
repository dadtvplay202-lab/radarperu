-- Radar Perú: Asistencia Vehicular (Grúas, Mecánicos, Vulcanizadoras y Auxilio en Carretera)
-- Compatible con MySQL 8+

CREATE TABLE IF NOT EXISTS roadside_services (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    service_type ENUM('tow', 'mechanic', 'tire_shop', 'roadside_aid') NOT NULL DEFAULT 'tow',
    phone VARCHAR(40) NULL,
    whatsapp VARCHAR(40) NULL,
    latitude DECIMAL(10, 7) NOT NULL,
    longitude DECIMAL(10, 7) NOT NULL,
    address VARCHAR(200) NULL,
    department VARCHAR(60) NOT NULL DEFAULT 'Lima',
    schedule VARCHAR(100) NOT NULL DEFAULT '24 horas',
    is_24h TINYINT(1) NOT NULL DEFAULT 1,
    notes VARCHAR(255) NULL,
    verification_status ENUM('pending', 'verified') NOT NULL DEFAULT 'pending',
    confirmations INT UNSIGNED NOT NULL DEFAULT 1,
    reported_by_email VARCHAR(150) NULL,
    last_updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_roadside_coords (latitude, longitude),
    INDEX idx_roadside_type (service_type, verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
