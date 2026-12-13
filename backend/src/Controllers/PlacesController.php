<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Config\Env;
use RadarPeru\Helpers\Http;
use RadarPeru\Services\FuelPriceSyncService;

/**
 * Mapa de Grifos y Precios + Estacionamientos cercanos en Perú.
 */
final class PlacesController
{
    public function __construct(private PDO $db)
    {
        $this->ensureTablesAndSeed();
    }

    private function ensureTablesAndSeed(): void
    {
        try {
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS fuel_stations (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    name VARCHAR(160) NOT NULL,
                    brand VARCHAR(60) NOT NULL DEFAULT "Otro",
                    latitude DECIMAL(10, 7) NOT NULL,
                    longitude DECIMAL(10, 7) NOT NULL,
                    address VARCHAR(200) NULL,
                    department VARCHAR(60) NOT NULL DEFAULT "Lima",
                    price_regular DECIMAL(5, 2) NULL,
                    price_premium DECIMAL(5, 2) NULL,
                    price_diesel DECIMAL(5, 2) NULL,
                    price_glp DECIMAL(5, 2) NULL,
                    price_gnv DECIMAL(5, 2) NULL,
                    is_24h TINYINT(1) NOT NULL DEFAULT 1,
                    verification_status ENUM("pending", "verified") NOT NULL DEFAULT "pending",
                    confirmations INT UNSIGNED NOT NULL DEFAULT 1,
                    reported_by_email VARCHAR(150) NULL,
                    last_updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_fuel_coords (latitude, longitude),
                    INDEX idx_fuel_status (verification_status, confirmations)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS parking_lots (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    name VARCHAR(160) NOT NULL,
                    operator VARCHAR(80) NULL,
                    latitude DECIMAL(10, 7) NOT NULL,
                    longitude DECIMAL(10, 7) NOT NULL,
                    address VARCHAR(200) NULL,
                    department VARCHAR(60) NOT NULL DEFAULT "Lima",
                    hourly_rate DECIMAL(5, 2) NULL,
                    daily_rate DECIMAL(5, 2) NULL,
                    schedule VARCHAR(100) NOT NULL DEFAULT "24 horas",
                    availability ENUM("available", "limited", "full") NOT NULL DEFAULT "available",
                    spots_approx INT UNSIGNED NULL,
                    is_covered TINYINT(1) NOT NULL DEFAULT 1,
                    verification_status ENUM("pending", "verified") NOT NULL DEFAULT "pending",
                    confirmations INT UNSIGNED NOT NULL DEFAULT 1,
                    reported_by_email VARCHAR(150) NULL,
                    last_updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_parking_coords (latitude, longitude),
                    INDEX idx_parking_avail (availability, verification_status)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            $fuelCount = (int) $this->db->query('SELECT COUNT(*) FROM fuel_stations')->fetchColumn();
            if ($fuelCount === 0) {
                $this->seedFuelStations();
            }
            $this->ensureHuauraFuelStations();
            $this->ensureHuachoFuelStations();
            $this->ensureLimaFuelStations();
            $this->ensurePeruFuelStations();

            $parkingCount = (int) $this->db->query('SELECT COUNT(*) FROM parking_lots')->fetchColumn();
            if ($parkingCount === 0) {
                $this->seedParkingLots();
            }

            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS roadside_services (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    name VARCHAR(160) NOT NULL,
                    service_type ENUM("tow", "mechanic", "tire_shop", "roadside_aid") NOT NULL DEFAULT "tow",
                    phone VARCHAR(40) NULL,
                    whatsapp VARCHAR(40) NULL,
                    latitude DECIMAL(10, 7) NOT NULL,
                    longitude DECIMAL(10, 7) NOT NULL,
                    address VARCHAR(200) NULL,
                    department VARCHAR(60) NOT NULL DEFAULT "Lima",
                    schedule VARCHAR(100) NOT NULL DEFAULT "24 horas",
                    is_24h TINYINT(1) NOT NULL DEFAULT 1,
                    notes VARCHAR(255) NULL,
                    verification_status ENUM("pending", "verified") NOT NULL DEFAULT "pending",
                    confirmations INT UNSIGNED NOT NULL DEFAULT 1,
                    reported_by_email VARCHAR(150) NULL,
                    last_updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_roadside_coords (latitude, longitude),
                    INDEX idx_roadside_type (service_type, verification_status)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            // Eliminar duplicados exactos en roadside_services si ocurrieron por cargas concurrentes
            $this->db->exec(
                'DELETE t1 FROM roadside_services t1
                 INNER JOIN roadside_services t2
                   ON t1.name = t2.name
                  AND t1.latitude = t2.latitude
                  AND t1.longitude = t2.longitude
                  AND t1.id > t2.id'
            );

            $roadsideCount = (int) $this->db->query('SELECT COUNT(*) FROM roadside_services')->fetchColumn();
            if ($roadsideCount === 0) {
                $this->seedRoadsideServices();
            }
        } catch (\Throwable $e) {
            // Si falta permiso CREATE, importar database/grifos_estacionamientos.sql
        }
    }

    private function seedFuelStations(): void
    {
        $rows = [
            ['Primax Av. Angamos / Marsano', 'Primax', -12.11195, -77.01140, 'Av. Tomás Marsano cdra. 12, Surquillo', 'Lima', 15.69, 17.49, 15.89, 7.29, null, 1],
            ['Repsol Javier Prado Este', 'Repsol', -12.08940, -76.99980, 'Av. Javier Prado Este cdra. 28, San Borja', 'Lima', 15.85, 17.65, 15.99, 7.45, 1.79, 1],
            ['Petroperú Av. Brasil', 'Petroperú', -12.06910, -77.04920, 'Av. Brasil cdra. 9, Breña / Jesús María', 'Lima', 15.19, 16.89, 15.35, 6.99, 1.69, 1],
            ['Pecsa Panamericana Sur - Atocongo', 'Pecsa', -12.14890, -76.98180, 'Panamericana Sur km 11, San Juan de Miraflores', 'Lima', 15.29, 16.95, 15.49, 7.05, 1.72, 1],
            ['Primax Av. Arequipa - Miraflores', 'Primax', -12.11720, -77.02940, 'Av. Arequipa cdra. 49, Miraflores', 'Lima', 15.99, 17.89, 16.15, 7.49, null, 1],
            ['Repsol Panamericana Norte - Los Olivos', 'Repsol', -11.99240, -77.06280, 'Panamericana Norte km 18, Los Olivos', 'Lima', 15.15, 16.79, 15.29, 6.89, 1.65, 1],
            ['Terpel Av. La Marina', 'Terpel', -12.07810, -77.08190, 'Av. La Marina cdra. 24, San Miguel', 'Lima', 15.39, 17.10, 15.59, 7.15, 1.74, 1],
            ['Primax Vía de Evitamiento - Monterrico', 'Primax', -12.06850, -76.97290, 'Vía de Evitamiento altura Separadora Industrial', 'Lima', 15.55, 17.29, 15.75, 7.19, 1.75, 1],
        ];
        $stmt = $this->db->prepare(
            'INSERT INTO fuel_stations
                (name, brand, latitude, longitude, address, department,
                 price_regular, price_premium, price_diesel, price_glp, price_gnv,
                 is_24h, verification_status, confirmations, last_updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, "verified", 1, NULL)'
        );
        foreach ($rows as $r) {
            $stmt->execute([$r[0], $r[1], $r[2], $r[3], $r[4], $r[5], $r[11]]);
        }
    }

    private function ensureHuauraFuelStations(): void
    {
        try {
            // Eliminar duplicados exactos si ocurrieron por llamadas concurrentes
            $this->db->exec(
                'DELETE t1 FROM fuel_stations t1
                 INNER JOIN fuel_stations t2
                   ON t1.name = t2.name
                  AND t1.latitude = t2.latitude
                  AND t1.longitude = t2.longitude
                  AND t1.id > t2.id'
            );

            $total = (int) $this->db->query('SELECT COUNT(*) FROM fuel_stations')->fetchColumn();
            if ($total > 8) {
                return;
            }
            $check = $this->db->query(
                'SELECT id FROM fuel_stations WHERE latitude BETWEEN -11.12 AND -11.02 LIMIT 1'
            )->fetch();
            if ($check) {
                return;
            }
            $lock = (int) $this->db->query("SELECT GET_LOCK('radarperu_seed_huaura_fuel', 0)")->fetchColumn();
            if ($lock !== 1) {
                return;
            }
            try {
                $rows = [
                    ['Grifos Obispo - Huaura', 'Otro', -11.06609, -77.59359, 'Av. San Francisco Mz. D, Urb. La Villa, Huaura', 'Lima', 15.10, 16.80, 15.25, 6.95, null, 1],
                    ['Grifo Óvalo Huaura / San Francisco', 'Primax', -11.06501, -77.58817, 'Cruce Av. San Francisco y Panamericana Norte, Huaura', 'Lima', 15.35, 17.05, 15.49, 7.10, 1.75, 1],
                    ['Estación de Servicio Merly - Km 154', 'Petroperú', -11.05580, -77.60260, 'Antigua Panamericana Norte Km 154, Chacaca, Huaura', 'Lima', 15.05, 16.75, 15.20, 6.90, null, 1],
                    ['Grifo Huaura Centro - Av. San Martín', 'Repsol', -11.07020, -77.59930, 'Av. San Martín / Puente Viejo, Huaura', 'Lima', 15.29, 16.95, 15.40, 7.05, null, 1],
                    ['Grifo Puente Huaura - Panamericana Norte', 'Pecsa', -11.07154, -77.58472, 'Carretera Panamericana Norte altura Puente Huaura', 'Lima', 15.25, 16.90, 15.39, 7.00, 1.72, 1],
                    ['Grifo Desagravio / Acaray - Carretera Sayán', 'Otro', -11.05895, -77.56263, 'Carretera Huaura - Sayán, Sector Desagravio / Acaray', 'Lima', 15.19, 16.85, 15.30, 6.99, null, 0],
                    ['Grifo Sagitario - Panamericana Km 150', 'Otro', -11.08480, -77.59740, 'Antigua Panamericana Norte Km 150, Huaura / Santa María', 'Lima', 15.15, 16.80, 15.29, 6.95, 1.70, 1],
                    ['Grifo Diesel Max - Cruz Blanca', 'Otro', -11.09420, -77.59510, 'Av. Cruz Blanca N° 996, Antigua Panamericana Km 151, Santa María', 'Lima', 15.09, 16.79, 15.22, 6.92, 1.69, 1],
                ];
                $stmt = $this->db->prepare(
                    'INSERT INTO fuel_stations
                        (name, brand, latitude, longitude, address, department,
                         price_regular, price_premium, price_diesel, price_glp, price_gnv,
                         is_24h, verification_status, confirmations, last_updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, "verified", 1, NULL)'
                );
                foreach ($rows as $r) {
                    $stmt->execute([$r[0], $r[1], $r[2], $r[3], $r[4], $r[5], $r[11]]);
                }
            } finally {
                $this->db->query("SELECT RELEASE_LOCK('radarperu_seed_huaura_fuel')");
            }
        } catch (\Throwable $e) {
            // Silencioso si falta permiso
        }
    }

    private function ensureHuachoFuelStations(): void
    {
        try {
            $check = $this->db->query(
                'SELECT id FROM fuel_stations WHERE latitude BETWEEN -11.130 AND -11.098 LIMIT 1'
            )->fetch();
            if ($check) {
                return;
            }
            $lock = (int) $this->db->query("SELECT GET_LOCK('radarperu_seed_huacho_fuel', 0)")->fetchColumn();
            if ($lock !== 1) {
                return;
            }
            try {
                // Re-verificar dentro del lock para evitar duplicados concurrentes
                $check2 = $this->db->query(
                    'SELECT id FROM fuel_stations WHERE latitude BETWEEN -11.130 AND -11.098 LIMIT 1'
                )->fetch();
                if ($check2) {
                    return;
                }
                $rows = [
                    ['Pecsa – Calle Domingo Coloma', 'Pecsa', -11.10645, -77.60599, 'Calle Domingo Coloma, Huacho', 'Lima', 14.89, 16.49, 14.95, 6.89, null, 1],
                    ['Pecsa – Av. San Martín', 'Pecsa', -11.10551, -77.60561, 'Av. San Martín, Huacho', 'Lima', 14.95, 16.59, 14.99, 6.95, null, 1],
                    ['Puma – Av. Francisco Vidal', 'Otro', -11.11040, -77.60586, 'Av. Francisco Vidal, Huacho', 'Lima', 14.69, 16.19, 14.79, 6.79, null, 1],
                    ['Grifo Zucchetti – Av. Echenique', 'Otro', -11.11411, -77.61013, 'Av. Echenique, Huacho', 'Lima', 14.59, 16.09, 14.69, 6.75, null, 1],
                    ['Primax – Av. Túpac Amaru', 'Primax', -11.10766, -77.59683, 'Av. Túpac Amaru, Huacho', 'Lima', 15.19, 16.89, 15.29, 7.05, null, 1],
                    ['Repsol – Panamericana Norte Huacho', 'Repsol', -11.10787, -77.59517, 'Panamericana Norte, Huacho', 'Lima', 15.15, 16.79, 15.25, 6.99, null, 1],
                    ['Pecsa – Panamericana Norte Huacho', 'Pecsa', -11.11120, -77.59474, 'Panamericana Norte, Huacho', 'Lima', 14.99, 16.65, 15.10, 6.95, null, 1],
                    ['Primax – Panamericana Norte Sur', 'Primax', -11.11337, -77.59456, 'Panamericana Norte, Óvalo Huacho', 'Lima', 15.25, 16.95, 15.35, 7.09, null, 1],
                    ['Primax – Cruz Blanca Panamericana', 'Primax', -11.11318, -77.59307, 'Carretera Panamericana Norte, Cruz Blanca, Huacho', 'Lima', 15.20, 16.89, 15.29, 7.05, null, 1],
                    ['Grifo Hualmay – Jr. Pedro Reyes', 'Otro', -11.10229, -77.61671, 'Jr. Pedro Reyes, Hualmay, Huacho', 'Lima', 14.49, 15.99, 14.59, 6.69, null, 0],
                ];
                $stmt = $this->db->prepare(
                    'INSERT INTO fuel_stations
                        (name, brand, latitude, longitude, address, department,
                         price_regular, price_premium, price_diesel, price_glp, price_gnv,
                         is_24h, verification_status, confirmations, last_updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, "verified", 1, NULL)'
                );
                foreach ($rows as $r) {
                    $stmt->execute([$r[0], $r[1], $r[2], $r[3], $r[4], $r[5], $r[11]]);
                }
            } finally {
                $this->db->query("SELECT RELEASE_LOCK('radarperu_seed_huacho_fuel')");
            }
        } catch (\Throwable $e) {
            // Silencioso si falta permiso
        }
    }

    private function ensureLimaFuelStations(): void
    {
        try {
            $limaCount = (int) $this->db->query(
                'SELECT COUNT(*) FROM fuel_stations WHERE latitude BETWEEN -12.30 AND -11.80'
            )->fetchColumn();
            if ($limaCount >= 35) {
                return;
            }
            $seedFile = __DIR__ . '/../Data/LimaFuelStationsSeed.php';
            if (!is_file($seedFile)) {
                return;
            }
            $lock = (int) $this->db->query("SELECT GET_LOCK('radarperu_seed_lima_fuel', 0)")->fetchColumn();
            if ($lock !== 1) {
                return;
            }
            try {
                $limaCount2 = (int) $this->db->query(
                    'SELECT COUNT(*) FROM fuel_stations WHERE latitude BETWEEN -12.30 AND -11.80'
                )->fetchColumn();
                if ($limaCount2 >= 35) {
                    return;
                }
                $rows = require $seedFile;
                if (!is_array($rows)) {
                    return;
                }
                $stmt = $this->db->prepare(
                    'INSERT INTO fuel_stations
                        (name, brand, latitude, longitude, address, department,
                         price_regular, price_premium, price_diesel, price_glp, price_gnv,
                         is_24h, verification_status, confirmations, last_updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, "verified", 1, NULL)'
                );
                foreach ($rows as $r) {
                    $stmt->execute([$r[0], $r[1], $r[2], $r[3], $r[4], $r[5], $r[11]]);
                }
            } finally {
                $this->db->query("SELECT RELEASE_LOCK('radarperu_seed_lima_fuel')");
            }
        } catch (\Throwable $e) {
            // Silencioso si falta permiso
        }
    }

    private function ensurePeruFuelStations(): void
    {
        try {
            $provCount = (int) $this->db->query(
                'SELECT COUNT(*) FROM fuel_stations WHERE department NOT IN ("Lima", "Callao")'
            )->fetchColumn();
            if ($provCount >= 50) {
                return;
            }
            $seedFile = __DIR__ . '/../Data/PeruFuelStationsSeed.php';
            if (!is_file($seedFile)) {
                return;
            }
            $lock = (int) $this->db->query("SELECT GET_LOCK('radarperu_seed_peru_fuel', 0)")->fetchColumn();
            if ($lock !== 1) {
                return;
            }
            try {
                $provCount2 = (int) $this->db->query(
                    'SELECT COUNT(*) FROM fuel_stations WHERE department NOT IN ("Lima", "Callao")'
                )->fetchColumn();
                if ($provCount2 >= 50) {
                    return;
                }
                $rows = require $seedFile;
                if (!is_array($rows)) {
                    return;
                }
                $stmt = $this->db->prepare(
                    'INSERT INTO fuel_stations
                        (name, brand, latitude, longitude, address, department,
                         price_regular, price_premium, price_diesel, price_glp, price_gnv,
                         is_24h, verification_status, confirmations, last_updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, "verified", 1, NULL)'
                );
                foreach ($rows as $r) {
                    $stmt->execute([$r[0], $r[1], $r[2], $r[3], $r[4], $r[5], $r[11]]);
                }
            } finally {
                $this->db->query("SELECT RELEASE_LOCK('radarperu_seed_peru_fuel')");
            }
        } catch (\Throwable $e) {
            // Silencioso si falta permiso
        }
    }

    private function seedParkingLots(): void
    {
        $rows = [
            ['Estacionamiento Larcomar', 'Los Portales', -12.13190, -77.03030, 'Malecón de la Reserva 610, Miraflores', 'Lima', 9.00, 45.00, '07:00 - 00:00', 'limited', 420, 1],
            ['Estacionamiento Jockey Plaza', 'Jockey Plaza', -12.08580, -76.97620, 'Av. Javier Prado Este 4200, Surco', 'Lima', 7.00, 35.00, '08:00 - 23:00', 'available', 1800, 1],
            ['Playa Real Plaza Centro Cívico', 'Los Portales', -12.05660, -77.03750, 'Av. Garcilaso de la Vega 1337, Cercado de Lima', 'Lima', 7.50, 38.00, '24 horas', 'available', 650, 1],
            ['Estacionamiento Plaza San Miguel', 'Aparca', -12.07710, -77.08250, 'Av. La Marina 2000, San Miguel', 'Lima', 6.00, 30.00, '08:00 - 23:00', 'available', 900, 1],
            ['Playa Parque Kennedy Subterráneo', 'Los Portales', -12.12170, -77.02970, 'Av. Diagonal / Parque Kennedy, Miraflores', 'Lima', 8.50, 42.00, '24 horas', 'limited', 500, 1],
            ['Estacionamiento La Rambla San Borja', 'Los Portales', -12.08860, -77.00440, 'Av. Javier Prado Este 2050, San Borja', 'Lima', 6.50, 32.00, '08:00 - 23:00', 'available', 720, 1],
            ['Playa Av. Abancay - Centro', 'Playa Central', -12.05120, -77.02780, 'Av. Abancay cdra. 4, Cercado de Lima', 'Lima', 6.00, 28.00, '06:30 - 22:00', 'limited', 140, 0],
            ['Estacionamiento MegaPlaza Norte', 'Aparca', -11.99510, -77.06120, 'Av. Alfredo Mendiola 3698, Independencia', 'Lima', 5.00, 25.00, '08:00 - 23:00', 'available', 1100, 0],
        ];
        $stmt = $this->db->prepare(
            'INSERT INTO parking_lots
                (name, operator, latitude, longitude, address, department,
                 hourly_rate, daily_rate, schedule, availability, spots_approx,
                 is_covered, verification_status, confirmations, last_updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "verified", 4, NOW())'
        );
        foreach ($rows as $r) {
            $stmt->execute($r);
        }
    }

    private function seedRoadsideServices(): void
    {
        $rows = [
            ['Grúas Lima Express 24h', 'tow', '01-445-0000', '51999111222', -12.09210, -77.01850, 'Av. Javier Prado / San Isidro - Surquillo', 'Lima', '24 horas', 1, 'Grúa plataforma para autos y camionetas en toda Lima.'],
            ['Auxilio Vial Lima Expresa (Evitamiento)', 'roadside_aid', '0800-00111', null, -12.05420, -76.98850, 'Vía de Evitamiento / Línea Amarilla', 'Lima', '24 horas', 1, 'Auxilio gratuito en concesión: remolque, batería y llanta.'],
            ['Auxilio Vial Rutas de Lima (Panamericana)', 'roadside_aid', '0800-44192', null, -12.14950, -76.98210, 'Panamericana Sur y Panamericana Norte', 'Lima', '24 horas', 1, 'Emergencias y grúa en tramos concesionados.'],
            ['Vulcanizadora El Rápido - Av. Angamos', 'tire_shop', '01-241-5520', '51988222333', -12.11280, -77.01490, 'Av. Angamos Este cdra. 18, Surquillo', 'Lima', '07:00 - 22:00', 0, 'Parchado, balanceo, cambio de llantas y válvulas.'],
            ['Vulcanizadora 24h Panamericana Norte', 'tire_shop', '01-521-4410', '51977333444', -11.99780, -77.06190, 'Av. Alfredo Mendiola cdra. 34, Los Olivos', 'Lima', '24 horas', 1, 'Atención nocturna para autos, combis y carga ligera.'],
            ['Taller Mecánico Auxilio Surquillo', 'mechanic', '01-447-8820', '51966444555', -12.11540, -77.01020, 'Av. Tomás Marsano cdra. 14, Surquillo', 'Lima', '08:00 - 20:00', 0, 'Escáner OBD2, batería, frenos, alternador y auxilio a domicilio.'],
            ['Mecánica y Electricidad Av. Brasil', 'mechanic', '01-330-2210', '51955666777', -12.06790, -77.04880, 'Av. Brasil cdra. 9, Breña', 'Lima', '08:00 - 21:00', 0, 'Electricidad automotriz, baterías y mecánica rápida.'],
            ['Grúas Panamericana Sur 24/7', 'tow', '01-258-9090', '51944777888', -12.17650, -76.97920, 'Panamericana Sur altura Villa / Lurín', 'Lima', '24 horas', 1, 'Traslado en plataforma, rescate en carretera y paso de corriente.'],
        ];
        $stmt = $this->db->prepare(
            'INSERT INTO roadside_services
                (name, service_type, phone, whatsapp, latitude, longitude, address,
                 department, schedule, is_24h, notes, verification_status, confirmations, last_updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "verified", 4, NOW())'
        );
        foreach ($rows as $r) {
            $stmt->execute($r);
        }
    }

    public function listFuel(): void
    {
        try {
            // Auto-actualizar precios cada 24 horas si venció el intervalo
            $syncService = new FuelPriceSyncService($this->db);
            $syncService->runIfDue(24);
            $syncStatus = $syncService->getStatus();

            $rows = $this->db->query(
                'SELECT id, name, brand, latitude, longitude, address, department,
                        price_regular, price_premium, price_diesel, price_glp, price_gnv,
                        is_24h, verification_status, confirmations, last_updated_at
                 FROM fuel_stations
                 ORDER BY (verification_status = "verified") DESC, confirmations DESC, id DESC
                 LIMIT 1000'
            )->fetchAll();
            Http::json([
                'ok' => true,
                'count' => count($rows),
                'price_sync' => $syncStatus,
                'data' => $rows,
            ]);
        } catch (\Throwable $e) {
            Http::json(['ok' => true, 'count' => 0, 'data' => []]);
        }
    }

    public function syncFuelPrices(): void
    {
        $expectedPin = (string) Env::get('ADMIN_PIN', 'radarperu2026');
        $providedPin = trim((string) ($_SERVER['HTTP_X_ADMIN_PIN'] ?? $_GET['pin'] ?? ''));
        if ($expectedPin === '' || !hash_equals($expectedPin, $providedPin)) {
            Http::error('PIN de administrador incorrecto.', 401);
        }
        $syncService = new FuelPriceSyncService($this->db);
        Http::json($syncService->syncNow(true));
    }

    public function storeFuel(): void
    {
        $body = Http::readJsonBody();
        $name = trim((string) ($body['name'] ?? ''));
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;
        if ($name === '' || !is_numeric($lat) || !is_numeric($lng)) {
            Http::error('Campos requeridos: name, latitude y longitude.', 422);
        }

        $brand = mb_substr(trim((string) ($body['brand'] ?? 'Otro')), 0, 60) ?: 'Otro';
        $address = mb_substr(trim((string) ($body['address'] ?? '')), 0, 200) ?: null;
        $department = mb_substr(trim((string) ($body['department'] ?? 'Lima')), 0, 60) ?: 'Lima';
        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $email = null;
        }

        $isPremium = $this->isUserPremium($email);
        $status = $isPremium ? 'verified' : 'pending';

        $stmt = $this->db->prepare(
            'INSERT INTO fuel_stations
                (name, brand, latitude, longitude, address, department,
                 price_regular, price_premium, price_diesel, price_glp, price_gnv,
                 is_24h, verification_status, confirmations, reported_by_email, last_updated_at)
             VALUES
                (:name, :brand, :lat, :lng, :addr, :dept,
                 :p_reg, :p_prem, :p_dies, :p_glp, :p_gnv,
                 :is24, :status, 1, :email, NOW())'
        );
        $stmt->execute([
            ':name' => mb_substr($name, 0, 160),
            ':brand' => $brand,
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':addr' => $address,
            ':dept' => $department,
            ':p_reg' => $this->parsePrice($body['price_regular'] ?? null),
            ':p_prem' => $this->parsePrice($body['price_premium'] ?? null),
            ':p_dies' => $this->parsePrice($body['price_diesel'] ?? null),
            ':p_glp' => $this->parsePrice($body['price_glp'] ?? null),
            ':p_gnv' => $this->parsePrice($body['price_gnv'] ?? null),
            ':is24' => !empty($body['is_24h']) ? 1 : 0,
            ':status' => $status,
            ':email' => $email,
        ]);

        Http::json([
            'ok' => true,
            'id' => (int) $this->db->lastInsertId(),
            'verification_status' => $status,
            'message' => 'Grifo registrado correctamente.',
        ], 201);
    }

    public function updateFuelPrices(int $id): void
    {
        $body = Http::readJsonBody();
        $pReg = $this->parsePrice($body['price_regular'] ?? null);
        $pPrem = $this->parsePrice($body['price_premium'] ?? null);
        $pDies = $this->parsePrice($body['price_diesel'] ?? null);
        $pGlp = $this->parsePrice($body['price_glp'] ?? null);
        $pGnv = $this->parsePrice($body['price_gnv'] ?? null);

        if ($pReg === null && $pPrem === null && $pDies === null && $pGlp === null && $pGnv === null) {
            Http::error('Ingresa al menos un precio de combustible.', 422);
        }

        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        $isPremium = $this->isUserPremium($email);

        $stmt = $this->db->prepare(
            'UPDATE fuel_stations
             SET price_regular = COALESCE(:p_reg, price_regular),
                 price_premium = COALESCE(:p_prem, price_premium),
                 price_diesel = COALESCE(:p_dies, price_diesel),
                 price_glp = COALESCE(:p_glp, price_glp),
                 price_gnv = COALESCE(:p_gnv, price_gnv),
                 reported_by_email = COALESCE(:email, reported_by_email, "conductor@radarperu"),
                 confirmations = confirmations + 1,
                 verification_status = CASE WHEN :is_prem = 1 OR confirmations + 1 >= 2 THEN "verified" ELSE verification_status END,
                 last_updated_at = NOW()
             WHERE id = :id'
        );
        $stmt->execute([
            ':p_reg' => $pReg,
            ':p_prem' => $pPrem,
            ':p_dies' => $pDies,
            ':p_glp' => $pGlp,
            ':p_gnv' => $pGnv,
            ':email' => ($email !== null && $email !== '') ? $email : null,
            ':is_prem' => $isPremium ? 1 : 0,
            ':id' => $id,
        ]);

        if ($stmt->rowCount() === 0) {
            Http::error('Grifo no encontrado.', 404);
        }

        Http::json(['ok' => true, 'id' => $id, 'message' => 'Precios actualizados.']);
    }

    public function confirmFuel(int $id): void
    {
        $stmt = $this->db->prepare(
            'UPDATE fuel_stations
             SET confirmations = confirmations + 1,
                 verification_status = CASE WHEN confirmations + 1 >= 2 THEN "verified" ELSE verification_status END,
                 last_updated_at = NOW()
             WHERE id = :id'
        );
        $stmt->execute([':id' => $id]);
        if ($stmt->rowCount() === 0) {
            Http::error('Grifo no encontrado.', 404);
        }
        Http::json(['ok' => true, 'id' => $id]);
    }

    public function listParking(): void
    {
        try {
            $rows = $this->db->query(
                'SELECT id, name, operator, latitude, longitude, address, department,
                        hourly_rate, daily_rate, schedule, availability, spots_approx,
                        is_covered, verification_status, confirmations, last_updated_at
                 FROM parking_lots
                 ORDER BY (verification_status = "verified") DESC, confirmations DESC, id DESC
                 LIMIT 300'
            )->fetchAll();
            Http::json(['ok' => true, 'count' => count($rows), 'data' => $rows]);
        } catch (\Throwable $e) {
            Http::json(['ok' => true, 'count' => 0, 'data' => []]);
        }
    }

    public function storeParking(): void
    {
        $body = Http::readJsonBody();
        $name = trim((string) ($body['name'] ?? ''));
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;
        if ($name === '' || !is_numeric($lat) || !is_numeric($lng)) {
            Http::error('Campos requeridos: name, latitude y longitude.', 422);
        }

        $allowedAvail = ['available', 'limited', 'full'];
        $avail = in_array($body['availability'] ?? '', $allowedAvail, true)
            ? (string) $body['availability']
            : 'available';

        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $email = null;
        }
        $status = $this->isUserPremium($email) ? 'verified' : 'pending';

        $stmt = $this->db->prepare(
            'INSERT INTO parking_lots
                (name, operator, latitude, longitude, address, department,
                 hourly_rate, daily_rate, schedule, availability, spots_approx,
                 is_covered, verification_status, confirmations, reported_by_email, last_updated_at)
             VALUES
                (:name, :op, :lat, :lng, :addr, :dept,
                 :hr, :dr, :sched, :avail, :spots,
                 :cov, :status, 1, :email, NOW())'
        );
        $stmt->execute([
            ':name' => mb_substr($name, 0, 160),
            ':op' => mb_substr(trim((string) ($body['operator'] ?? '')), 0, 80) ?: null,
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':addr' => mb_substr(trim((string) ($body['address'] ?? '')), 0, 200) ?: null,
            ':dept' => mb_substr(trim((string) ($body['department'] ?? 'Lima')), 0, 60) ?: 'Lima',
            ':hr' => $this->parsePrice($body['hourly_rate'] ?? null),
            ':dr' => $this->parsePrice($body['daily_rate'] ?? null),
            ':sched' => mb_substr(trim((string) ($body['schedule'] ?? '24 horas')), 0, 100) ?: '24 horas',
            ':avail' => $avail,
            ':spots' => isset($body['spots_approx']) && is_numeric($body['spots_approx'])
                ? max(1, min(10000, (int) $body['spots_approx']))
                : null,
            ':cov' => !empty($body['is_covered']) ? 1 : 0,
            ':status' => $status,
            ':email' => $email,
        ]);

        Http::json([
            'ok' => true,
            'id' => (int) $this->db->lastInsertId(),
            'verification_status' => $status,
            'message' => 'Estacionamiento registrado correctamente.',
        ], 201);
    }

    public function updateParkingAvailability(int $id): void
    {
        $body = Http::readJsonBody();
        $allowedAvail = ['available', 'limited', 'full'];
        $avail = in_array($body['availability'] ?? '', $allowedAvail, true)
            ? (string) $body['availability']
            : null;
        $hourly = $this->parsePrice($body['hourly_rate'] ?? null);
        $daily = $this->parsePrice($body['daily_rate'] ?? null);
        $name = trim((string) ($body['name'] ?? ''));
        $schedule = trim((string) ($body['schedule'] ?? ''));
        $isCovered = array_key_exists('is_covered', $body) && $body['is_covered'] !== null
            ? (!empty($body['is_covered']) ? 1 : 0)
            : null;
        $spots = isset($body['spots_approx']) && is_numeric($body['spots_approx'])
            ? max(1, min(10000, (int) $body['spots_approx']))
            : null;

        if (
            $avail === null &&
            $hourly === null &&
            $daily === null &&
            $name === '' &&
            $schedule === '' &&
            $isCovered === null &&
            $spots === null
        ) {
            Http::error('Indica al menos un dato para actualizar.', 422);
        }

        $stmt = $this->db->prepare(
            'UPDATE parking_lots
             SET name = COALESCE(:name, name),
                 availability = COALESCE(:avail, availability),
                 hourly_rate = COALESCE(:hr, hourly_rate),
                 daily_rate = COALESCE(:dr, daily_rate),
                 schedule = COALESCE(:sched, schedule),
                 is_covered = COALESCE(:cov, is_covered),
                 spots_approx = COALESCE(:spots, spots_approx),
                 confirmations = confirmations + 1,
                 verification_status = CASE WHEN confirmations + 1 >= 2 THEN "verified" ELSE verification_status END,
                 last_updated_at = NOW()
             WHERE id = :id'
        );
        $stmt->execute([
            ':name' => $name !== '' ? mb_substr($name, 0, 160) : null,
            ':avail' => $avail,
            ':hr' => $hourly,
            ':dr' => $daily,
            ':sched' => $schedule !== '' ? mb_substr($schedule, 0, 100) : null,
            ':cov' => $isCovered,
            ':spots' => $spots,
            ':id' => $id,
        ]);

        if ($stmt->rowCount() === 0) {
            Http::error('Estacionamiento no encontrado.', 404);
        }

        Http::json(['ok' => true, 'id' => $id, 'availability' => $avail]);
    }

    public function listAssistance(): void
    {
        try {
            $rows = $this->db->query(
                'SELECT id, name, service_type, phone, whatsapp, latitude, longitude,
                        address, department, schedule, is_24h, notes,
                        verification_status, confirmations, last_updated_at
                 FROM roadside_services
                 ORDER BY (verification_status = "verified") DESC, confirmations DESC, id DESC
                 LIMIT 300'
            )->fetchAll();
            Http::json(['ok' => true, 'count' => count($rows), 'data' => $rows]);
        } catch (\Throwable $e) {
            Http::json(['ok' => true, 'count' => 0, 'data' => []]);
        }
    }

    public function storeAssistance(): void
    {
        $body = Http::readJsonBody();
        $name = trim((string) ($body['name'] ?? ''));
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;
        if ($name === '' || !is_numeric($lat) || !is_numeric($lng)) {
            Http::error('Campos requeridos: name, latitude y longitude.', 422);
        }

        $allowedTypes = ['tow', 'mechanic', 'tire_shop', 'roadside_aid'];
        $serviceType = in_array($body['service_type'] ?? '', $allowedTypes, true)
            ? (string) $body['service_type']
            : 'tow';

        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $email = null;
        }
        $status = $this->isUserPremium($email) ? 'verified' : 'pending';

        $phone = mb_substr(trim((string) ($body['phone'] ?? '')), 0, 40) ?: null;
        $whatsappRaw = preg_replace('/\D+/', '', (string) ($body['whatsapp'] ?? ''));
        $whatsapp = $whatsappRaw !== '' ? mb_substr($whatsappRaw, 0, 20) : null;

        $stmt = $this->db->prepare(
            'INSERT INTO roadside_services
                (name, service_type, phone, whatsapp, latitude, longitude, address,
                 department, schedule, is_24h, notes, verification_status,
                 confirmations, reported_by_email, last_updated_at)
             VALUES
                (:name, :stype, :phone, :wa, :lat, :lng, :addr,
                 :dept, :sched, :is24, :notes, :status, 1, :email, NOW())'
        );
        $stmt->execute([
            ':name' => mb_substr($name, 0, 160),
            ':stype' => $serviceType,
            ':phone' => $phone,
            ':wa' => $whatsapp,
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':addr' => mb_substr(trim((string) ($body['address'] ?? '')), 0, 200) ?: null,
            ':dept' => mb_substr(trim((string) ($body['department'] ?? 'Lima')), 0, 60) ?: 'Lima',
            ':sched' => mb_substr(trim((string) ($body['schedule'] ?? '24 horas')), 0, 100) ?: '24 horas',
            ':is24' => !empty($body['is_24h']) ? 1 : 0,
            ':notes' => mb_substr(trim((string) ($body['notes'] ?? '')), 0, 255) ?: null,
            ':status' => $status,
            ':email' => $email,
        ]);

        Http::json([
            'ok' => true,
            'id' => (int) $this->db->lastInsertId(),
            'verification_status' => $status,
            'message' => 'Servicio de asistencia vehicular registrado.',
        ], 201);
    }

    public function confirmAssistance(int $id): void
    {
        $stmt = $this->db->prepare(
            'UPDATE roadside_services
             SET confirmations = confirmations + 1,
                 verification_status = CASE WHEN confirmations + 1 >= 2 THEN "verified" ELSE verification_status END,
                 last_updated_at = NOW()
             WHERE id = :id'
        );
        $stmt->execute([':id' => $id]);
        if ($stmt->rowCount() === 0) {
            Http::error('Servicio de asistencia no encontrado.', 404);
        }
        Http::json(['ok' => true, 'id' => $id]);
    }

    public function updateAssistance(int $id): void
    {
        $body = Http::readJsonBody();
        $name = trim((string) ($body['name'] ?? ''));
        $phone = trim((string) ($body['phone'] ?? ''));
        $whatsapp = trim((string) ($body['whatsapp'] ?? ''));
        $schedule = trim((string) ($body['schedule'] ?? ''));
        $allowedTypes = ['tow', 'mechanic', 'tire_shop', 'roadside_aid'];
        $serviceType = in_array($body['service_type'] ?? '', $allowedTypes, true)
            ? (string) $body['service_type']
            : null;

        if ($name === '' && $phone === '' && $whatsapp === '' && $schedule === '' && $serviceType === null) {
            Http::error('Ingresa al menos un dato para actualizar.', 422);
        }

        // Si se ingresa un celular peruano y no se especificó WhatsApp, autocompletar WhatsApp
        if ($whatsapp === '' && $phone !== '') {
            $digits = preg_replace('/\D+/', '', $phone);
            if (is_string($digits) && strlen($digits) === 9 && str_starts_with($digits, '9')) {
                $whatsapp = '51' . $digits;
            }
        }

        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        $isPremium = $this->isUserPremium($email);

        $stmt = $this->db->prepare(
            'UPDATE roadside_services
             SET name = COALESCE(:name, name),
                 service_type = COALESCE(:stype, service_type),
                 phone = COALESCE(:phone, phone),
                 whatsapp = COALESCE(:wa, whatsapp),
                 schedule = COALESCE(:sched, schedule),
                 confirmations = confirmations + 1,
                 verification_status = CASE WHEN :is_prem = 1 OR confirmations + 1 >= 2 THEN "verified" ELSE verification_status END,
                 last_updated_at = NOW()
             WHERE id = :id'
        );
        $stmt->execute([
            ':name' => $name !== '' ? mb_substr($name, 0, 160) : null,
            ':stype' => $serviceType,
            ':phone' => $phone !== '' ? mb_substr($phone, 0, 40) : null,
            ':wa' => $whatsapp !== '' ? mb_substr($whatsapp, 0, 40) : null,
            ':sched' => $schedule !== '' ? mb_substr($schedule, 0, 100) : null,
            ':is_prem' => $isPremium ? 1 : 0,
            ':id' => $id,
        ]);

        if ($stmt->rowCount() === 0) {
            Http::error('Servicio de asistencia no encontrado.', 404);
        }

        Http::json(['ok' => true, 'id' => $id, 'message' => 'Datos del servicio actualizados.']);
    }

    public function updateLocation(string $kind, int $id): void
    {
        $tableMap = [
            'fuel' => 'fuel_stations',
            'parking' => 'parking_lots',
            'assistance' => 'roadside_services',
        ];
        if (!isset($tableMap[$kind])) {
            Http::error('Tipo de punto inválido.', 422);
        }

        $body = Http::readJsonBody();
        $email = mb_strtolower(trim((string) ($body['email'] ?? $_SERVER['HTTP_X_USER_EMAIL'] ?? '')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::error('Debes iniciar sesión con un correo Gmail autorizado para mover puntos.', 403);
        }

        try {
            $perm = $this->db->prepare(
                'SELECT can_move_radars FROM user_sync_profiles WHERE email = :email LIMIT 1'
            );
            $perm->execute([':email' => $email]);
            $row = $perm->fetch();
            if (!$row || empty($row['can_move_radars'])) {
                Http::error('Tu cuenta no tiene permiso para mover puntos en el mapa.', 403);
            }
        } catch (\Throwable $e) {
            Http::error('No se pudo validar tu permiso de administrador.', 403);
        }

        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;
        if (!is_numeric($lat) || !is_numeric($lng) || abs((float) $lat) > 90 || abs((float) $lng) > 180) {
            Http::error('Coordenadas inválidas.', 422);
        }

        $table = $tableMap[$kind];
        $stmt = $this->db->prepare(
            "UPDATE {$table}
             SET latitude = :lat, longitude = :lng, last_updated_at = NOW()
             WHERE id = :id"
        );
        $stmt->execute([
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':id' => $id,
        ]);
        if ($stmt->rowCount() === 0) {
            Http::error('Punto no encontrado.', 404);
        }

        Http::json([
            'ok' => true,
            'kind' => $kind,
            'id' => $id,
            'latitude' => (float) $lat,
            'longitude' => (float) $lng,
        ]);
    }

    public function deletePlace(string $kind, int $id): void
    {
        $tableMap = [
            'fuel' => 'fuel_stations',
            'parking' => 'parking_lots',
            'assistance' => 'roadside_services',
        ];
        if (!isset($tableMap[$kind])) {
            Http::error('Tipo de punto inválido.', 422);
        }

        $body = Http::readJsonBody();
        $email = mb_strtolower(trim((string) ($body['email'] ?? $_SERVER['HTTP_X_USER_EMAIL'] ?? '')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::error('Debes iniciar sesión con un correo Gmail autorizado para eliminar puntos.', 403);
        }

        try {
            $perm = $this->db->prepare(
                'SELECT can_move_radars FROM user_sync_profiles WHERE email = :email LIMIT 1'
            );
            $perm->execute([':email' => $email]);
            $row = $perm->fetch();
            if (!$row || empty($row['can_move_radars'])) {
                Http::error('Tu cuenta no tiene permiso para eliminar puntos en el mapa.', 403);
            }
        } catch (\Throwable $e) {
            Http::error('No se pudo validar tu permiso de administrador.', 403);
        }

        $table = $tableMap[$kind];
        $stmt = $this->db->prepare("DELETE FROM {$table} WHERE id = :id");
        $stmt->execute([':id' => $id]);
        if ($stmt->rowCount() === 0) {
            Http::error('Punto no encontrado.', 404);
        }

        Http::json([
            'ok' => true,
            'deleted' => true,
            'kind' => $kind,
            'id' => $id,
        ]);
    }

    private function parsePrice(mixed $val): ?float
    {
        if ($val === null || $val === '' || !is_numeric($val)) {
            return null;
        }
        $n = round((float) $val, 2);
        if ($n <= 0 || $n > 999) {
            return null;
        }
        return $n;
    }

    private function isUserPremium(?string $email): bool
    {
        if ($email === null || $email === '') {
            return false;
        }
        try {
            $stmt = $this->db->prepare('SELECT plan_tier FROM user_sync_profiles WHERE email = :email LIMIT 1');
            $stmt->execute([':email' => $email]);
            $row = $stmt->fetch();
            return ($row['plan_tier'] ?? '') === 'premium';
        } catch (\Throwable $e) {
            return false;
        }
    }
}
