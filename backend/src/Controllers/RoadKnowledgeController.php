<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Helpers\Http;

/**
 * Mapa vial propio de Radar Perú (crecimiento automático por circulación real).
 * Prioridad de consulta:
 *   1. Buscar primero en learned_streets (Radar Perú).
 *   2. Si no existe o requiere revalidación, el cliente consulta OpenStreetMap.
 *   3. Guardar y enriquecer el tramo agrupado por celda (~100m), filtrando errores GPS.
 *   4. Validar automáticamente cuando múltiples usuarios únicos confirman la vía.
 */
final class RoadKnowledgeController
{
    public function __construct(private PDO $db)
    {
        $this->ensureTables();
    }

    private function ensureTables(): void
    {
        try {
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS learned_streets (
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
                    source ENUM("radar_peru", "osm", "community_gps") NOT NULL DEFAULT "community_gps",
                    validation_status ENUM("pending", "verified", "needs_recheck") NOT NULL DEFAULT "pending",
                    unique_users_count INT UNSIGNED NOT NULL DEFAULT 1,
                    samples_count INT UNSIGNED NOT NULL DEFAULT 1,
                    last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY uq_learned_cell (cell_lat, cell_lng),
                    INDEX idx_learned_coords (latitude, longitude),
                    INDEX idx_learned_status (validation_status, unique_users_count),
                    INDEX idx_learned_name (street_name),
                    FULLTEXT INDEX ft_learned_street_name (street_name)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS learned_street_contributors (
                    street_id INT UNSIGNED NOT NULL,
                    device_id VARCHAR(64) NOT NULL,
                    last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (street_id, device_id),
                    CONSTRAINT fk_lsc_street FOREIGN KEY (street_id) REFERENCES learned_streets(id) ON DELETE CASCADE
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
        } catch (\Throwable $e) {
            // Si el usuario MySQL no tiene permiso CREATE, importar database/learned_streets.sql
        }
    }

    /**
     * Paso 1 de prioridad: buscar la vía primero en la base propia de Radar Perú.
     */
    public function lookup(): void
    {
        $lat = $_GET['lat'] ?? null;
        $lng = $_GET['lng'] ?? null;
        if (!is_numeric($lat) || !is_numeric($lng)) {
            Http::error('Parámetros requeridos: lat y lng.', 422);
        }

        $fLat = (float) $lat;
        $fLng = (float) $lng;

        try {
            $stmt = $this->db->prepare(
                'SELECT id, latitude, longitude, street_name, highway_type, direction_label,
                        primary_heading, has_opposite_flow, avg_speed_kmh, max_speed_kmh,
                        source, validation_status, unique_users_count, samples_count, last_seen_at
                 FROM learned_streets
                 WHERE cell_lat BETWEEN :minLat AND :maxLat
                   AND cell_lng BETWEEN :minLng AND :maxLng
                 ORDER BY (validation_status = "verified") DESC,
                          ((latitude - :lat1) * (latitude - :lat2) + (longitude - :lng1) * (longitude - :lng2)) ASC
                 LIMIT 1'
            );
            $stmt->execute([
                ':minLat' => round($fLat - 0.0015, 3),
                ':maxLat' => round($fLat + 0.0015, 3),
                ':minLng' => round($fLng - 0.0015, 3),
                ':maxLng' => round($fLng + 0.0015, 3),
                ':lat1' => $fLat,
                ':lat2' => $fLat,
                ':lng1' => $fLng,
                ':lng2' => $fLng,
            ]);
            $row = $stmt->fetch();
        } catch (\Throwable $e) {
            Http::json(['ok' => true, 'hit' => false]);
        }

        if (!$row) {
            Http::json(['ok' => true, 'hit' => false]);
        }

        // Comprobar distancia real <= 140 metros para evitar asignar una calle paralela lejana
        $distM = $this->haversineMeters($fLat, $fLng, (float) $row['latitude'], (float) $row['longitude']);
        if ($distM > 140) {
            Http::json(['ok' => true, 'hit' => false]);
        }

        Http::json([
            'ok' => true,
            'hit' => true,
            'source' => 'radar_peru',
            'distance_meters' => round($distM),
            'road' => [
                'id' => (int) $row['id'],
                'street_name' => $row['street_name'],
                'highway_type' => $row['highway_type'],
                'direction_label' => $row['direction_label'],
                'primary_heading' => $row['primary_heading'] !== null ? (int) $row['primary_heading'] : null,
                'has_opposite_flow' => (bool) $row['has_opposite_flow'],
                'avg_speed_kmh' => (float) $row['avg_speed_kmh'],
                'max_speed_kmh' => $row['max_speed_kmh'] !== null ? (int) $row['max_speed_kmh'] : null,
                'validation_status' => $row['validation_status'],
                'unique_users_count' => (int) $row['unique_users_count'],
                'samples_count' => (int) $row['samples_count'],
                'last_seen_at' => $row['last_seen_at'],
            ],
        ]);
    }

    /**
     * Paso 4 y 5: guardar/enriquecer la vía agrupada por celda (~100m),
     * descartando ruido GPS y validando automáticamente con usuarios únicos.
     */
    public function ingest(): void
    {
        $body = Http::readJsonBody();
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;
        $streetName = trim((string) ($body['street_name'] ?? ''));

        if (!is_numeric($lat) || !is_numeric($lng) || $streetName === '') {
            Http::error('Campos requeridos: latitude, longitude y street_name.', 422);
        }

        // Filtro anti-ruido GPS: rechazar lecturas con baja precisión (> 35m) o velocidades imposibles
        $accuracy = isset($body['accuracy']) && is_numeric($body['accuracy']) ? (float) $body['accuracy'] : null;
        if ($accuracy !== null && $accuracy > 35) {
            Http::json(['ok' => true, 'ignored' => true, 'reason' => 'low_gps_accuracy']);
        }

        $speedKmh = isset($body['speed_kmh']) && is_numeric($body['speed_kmh']) ? (float) $body['speed_kmh'] : null;
        if ($speedKmh !== null && ($speedKmh < 0 || $speedKmh > 160)) {
            Http::json(['ok' => true, 'ignored' => true, 'reason' => 'invalid_speed']);
        }

        $heading = isset($body['heading']) && is_numeric($body['heading'])
            ? (((int) round((float) $body['heading'])) % 360 + 360) % 360
            : null;
        $maxSpeed = isset($body['max_speed_kmh']) && is_numeric($body['max_speed_kmh'])
            ? max(10, min(130, (int) $body['max_speed_kmh']))
            : null;
        $highwayType = mb_substr(trim((string) ($body['highway_type'] ?? '')), 0, 40) ?: null;
        $deviceId = mb_substr(trim((string) ($body['device_id'] ?? 'anon')), 0, 64) ?: 'anon';

        $allowedSources = ['radar_peru', 'osm', 'community_gps'];
        $source = in_array($body['source'] ?? '', $allowedSources, true) ? (string) $body['source'] : 'community_gps';

        $fLat = (float) $lat;
        $fLng = (float) $lng;
        $cellLat = round($fLat, 3);
        $cellLng = round($fLng, 3);
        $cleanName = mb_substr($streetName, 0, 160);
        $directionLabel = $heading !== null ? $this->headingToDirectionLabel($heading) : null;

        $sel = $this->db->prepare(
            'SELECT * FROM learned_streets WHERE cell_lat = :clat AND cell_lng = :clng LIMIT 1'
        );
        $sel->execute([':clat' => $cellLat, ':clng' => $cellLng]);
        $existing = $sel->fetch();

        if (!$existing) {
            $ins = $this->db->prepare(
                'INSERT INTO learned_streets
                    (cell_lat, cell_lng, latitude, longitude, street_name, highway_type, direction_label,
                     primary_heading, has_opposite_flow, avg_speed_kmh, max_speed_kmh, source,
                     validation_status, unique_users_count, samples_count, last_seen_at)
                 VALUES
                    (:clat, :clng, :lat, :lng, :name, :hw, :dir,
                     :heading, 0, :avg_spd, :max_spd, :src,
                     "pending", 1, 1, NOW())'
            );
            $ins->execute([
                ':clat' => $cellLat,
                ':clng' => $cellLng,
                ':lat' => $fLat,
                ':lng' => $fLng,
                ':name' => $cleanName,
                ':hw' => $highwayType,
                ':dir' => $directionLabel,
                ':heading' => $heading,
                ':avg_spd' => ($speedKmh !== null && $speedKmh >= 4) ? round($speedKmh, 1) : 0.0,
                ':max_spd' => $maxSpeed,
                ':src' => $source,
            ]);
            $streetId = (int) $this->db->lastInsertId();
            $this->recordContributor($streetId, $deviceId);

            Http::json([
                'ok' => true,
                'created' => true,
                'id' => $streetId,
                'validation_status' => 'pending',
                'unique_users_count' => 1,
            ], 201);
        }

        $streetId = (int) $existing['id'];
        $this->recordContributor($streetId, $deviceId);

        $uniqueUsers = (int) $this->db
            ->query("SELECT COUNT(*) FROM learned_street_contributors WHERE street_id = {$streetId}")
            ->fetchColumn();
        $samples = (int) $existing['samples_count'] + 1;

        // Actualizar velocidad promedio solo cuando el vehículo está circulando (>= 4 km/h)
        $prevAvg = (float) $existing['avg_speed_kmh'];
        $newAvg = $prevAvg;
        if ($speedKmh !== null && $speedKmh >= 4) {
            $newAvg = $prevAvg > 0
                ? round((($prevAvg * min($samples - 1, 50)) + $speedKmh) / (min($samples - 1, 50) + 1), 1)
                : round($speedKmh, 1);
        }

        // Detectar sentido único vs bidireccional
        $primaryHeading = $existing['primary_heading'] !== null ? (int) $existing['primary_heading'] : $heading;
        $hasOpposite = (int) $existing['has_opposite_flow'];
        $finalDir = $existing['direction_label'] ?: $directionLabel;
        if ($heading !== null && $primaryHeading !== null) {
            $diff = abs($heading - $primaryHeading);
            if ($diff > 180) {
                $diff = 360 - $diff;
            }
            if ($diff >= 135) {
                $hasOpposite = 1;
                $finalDir = 'Bidireccional';
            }
        }

        // Detectar cambios relevantes para revalidación y promover a verified con >= 3 usuarios únicos
        $status = (string) $existing['validation_status'];
        $existingMax = $existing['max_speed_kmh'] !== null ? (int) $existing['max_speed_kmh'] : null;
        $finalMax = $maxSpeed ?? $existingMax;
        $finalName = $existing['street_name'] ?: $cleanName;

        if (
            $status === 'verified' &&
            $maxSpeed !== null &&
            $existingMax !== null &&
            abs($maxSpeed - $existingMax) >= 20
        ) {
            $status = 'needs_recheck';
        } elseif ($uniqueUsers >= 3 || ($source === 'osm' && $uniqueUsers >= 2)) {
            $status = 'verified';
        }

        $upd = $this->db->prepare(
            'UPDATE learned_streets
             SET street_name = :name,
                 highway_type = COALESCE(:hw, highway_type),
                 direction_label = :dir,
                 primary_heading = :heading,
                 has_opposite_flow = :opp,
                 avg_speed_kmh = :avg_spd,
                 max_speed_kmh = :max_spd,
                 validation_status = :status,
                 unique_users_count = :users,
                 samples_count = :samples,
                 last_seen_at = NOW()
             WHERE id = :id'
        );
        $upd->execute([
            ':name' => $finalName,
            ':hw' => $highwayType,
            ':dir' => $finalDir,
            ':heading' => $primaryHeading,
            ':opp' => $hasOpposite,
            ':avg_spd' => $newAvg,
            ':max_spd' => $finalMax,
            ':status' => $status,
            ':users' => max(1, $uniqueUsers),
            ':samples' => $samples,
            ':id' => $streetId,
        ]);

        Http::json([
            'ok' => true,
            'updated' => true,
            'id' => $streetId,
            'validation_status' => $status,
            'unique_users_count' => max(1, $uniqueUsers),
            'direction_label' => $finalDir,
            'avg_speed_kmh' => $newAvg,
        ]);
    }

    public function stats(): void
    {
        try {
            $row = $this->db->query(
                'SELECT COUNT(*) AS total_streets,
                        SUM(CASE WHEN validation_status = "verified" THEN 1 ELSE 0 END) AS verified_streets,
                        SUM(CASE WHEN validation_status = "pending" THEN 1 ELSE 0 END) AS pending_streets,
                        SUM(CASE WHEN validation_status = "needs_recheck" THEN 1 ELSE 0 END) AS recheck_streets,
                        COALESCE(SUM(samples_count), 0) AS total_samples
                 FROM learned_streets'
            )->fetch();
            Http::json([
                'ok' => true,
                'stats' => [
                    'total_streets' => (int) ($row['total_streets'] ?? 0),
                    'verified_streets' => (int) ($row['verified_streets'] ?? 0),
                    'pending_streets' => (int) ($row['pending_streets'] ?? 0),
                    'recheck_streets' => (int) ($row['recheck_streets'] ?? 0),
                    'total_samples' => (int) ($row['total_samples'] ?? 0),
                ],
            ]);
        } catch (\Throwable $e) {
            Http::json([
                'ok' => true,
                'stats' => [
                    'total_streets' => 0,
                    'verified_streets' => 0,
                    'pending_streets' => 0,
                    'recheck_streets' => 0,
                    'total_samples' => 0,
                ],
            ]);
        }
    }

    /**
     * Búsqueda rápida de calles, avenidas y cruces directamente desde MySQL (Radar Perú).
     * Evita consultar servidores externos cuando la calle ya está en tu base de datos.
     */
    public function search(): void
    {
        $q = trim((string) ($_GET['q'] ?? ''));
        $streetA = trim((string) ($_GET['streetA'] ?? ''));
        $streetB = trim((string) ($_GET['streetB'] ?? ''));
        $lat = isset($_GET['lat']) && is_numeric($_GET['lat']) ? (float) $_GET['lat'] : -12.046374;
        $lng = isset($_GET['lng']) && is_numeric($_GET['lng']) ? (float) $_GET['lng'] : -77.042793;

        // Modo cruce local: JOIN espacial directo en MySQL (funciona desde cualquier ciudad del Perú, sin importar el GPS)
        if ($streetA !== '' && $streetB !== '') {
            $best = $this->findIntersectionInDb($streetA, $streetB, $lat, $lng);
            if ($best !== null) {
                Http::json([
                    'ok' => true,
                    'source' => 'radar_peru',
                    'data' => [[
                        'id' => 'rp-cross-' . md5($best['nameA'] . '|' . $best['nameB']),
                        'label' => 'Cruce: ' . $best['nameA'] . ' con ' . $best['nameB'],
                        'lat' => round($best['lat'], 6),
                        'lng' => round($best['lng'], 6),
                        'source' => 'radar_peru',
                        'note' => 'Servidor Radar Perú',
                    ]],
                ]);
            }
            Http::json(['ok' => true, 'source' => 'radar_peru', 'data' => []]);
        }

        if (mb_strlen($q) < 3) {
            Http::json(['ok' => true, 'source' => 'radar_peru', 'data' => []]);
        }

        // Detectar si incluye "cuadra N" / "cdra N" (ej. "calle santa elena cuadra 4 sullana")
        $blockNum = null;
        $qForCity = $q;
        if (preg_match('/\b(?:cuadra|cdra\.?|cda\.?)\s*(\d{1,2})\b/iu', $qForCity, $bm) === 1) {
            $blockNum = max(1, min(99, (int) $bm[1]));
            $qForCity = trim((string) preg_replace('/\b(?:cuadra|cdra\.?|cda\.?)\s*\d{1,2}\b(?:\s+de\b)?/iu', ' ', $qForCity));
            $qForCity = preg_replace('/\s{2,}/', ' ', $qForCity) ?? $qForCity;
        }

        // Detectar si el usuario escribió una ciudad o distrito peruano al final (ej. "calle santa elena sullana")
        $parsed = $this->extractCityHint($qForCity);
        $cityHint = $parsed['city'];
        $searchLat = $cityHint ? $cityHint['lat'] : $lat;
        $searchLng = $cityHint ? $cityHint['lng'] : $lng;

        $rows = [];
        if ($cityHint !== null && $parsed['streetQuery'] !== '') {
            $rows = $this->queryStreetsByTokens($parsed['streetQuery'], $searchLat, $searchLng, 120, $cityHint);
        }
        // Respaldo: si no hubo resultados (ej. calle que literalmente se llama como la ciudad), buscar texto completo sin "cuadra N"
        if ($rows === []) {
            $cityHint = null;
            $searchLat = $lat;
            $searchLng = $lng;
            $rows = $this->queryStreetsByTokens($qForCity, $lat, $lng, 120);
        }
        if ($rows === []) {
            Http::json(['ok' => true, 'source' => 'radar_peru', 'data' => []]);
        }

        // Si pidió cuadra N, agrupar todos los tramos (~100m c/u) por calle y elegir el tramo correspondiente a esa cuadra
        if ($blockNum !== null) {
            $groups = [];
            foreach ($rows as $row) {
                $name = trim((string) $row['street_name']);
                $key = mb_strtolower($name);
                $groups[$key]['name'] = $name;
                $groups[$key]['rows'][] = $row;
            }
            $results = [];
            foreach ($groups as $g) {
                $gRows = $g['rows'];
                $lats = array_map(static fn($r) => (float) $r['latitude'], $gRows);
                $lngs = array_map(static fn($r) => (float) $r['longitude'], $gRows);
                $spanLat = max($lats) - min($lats);
                $spanLng = max($lngs) - min($lngs);
                usort($gRows, static function ($a, $b) use ($spanLat, $spanLng): int {
                    return $spanLat >= $spanLng
                        ? ((float) $a['latitude'] <=> (float) $b['latitude'])
                        : ((float) $a['longitude'] <=> (float) $b['longitude']);
                });
                $targetIdx = min(max(0, $blockNum - 1), count($gRows) - 1);
                $chosen = $gRows[$targetIdx];
                $dist = $this->haversineMeters($searchLat, $searchLng, (float) $chosen['latitude'], (float) $chosen['longitude']);
                $displayLabel = $g['name'] . ' cdra. ' . $blockNum;
                if ($cityHint !== null && !str_contains(mb_strtolower($displayLabel), mb_strtolower($cityHint['label']))) {
                    $displayLabel .= ', ' . $cityHint['label'];
                }
                $results[] = [
                    'id' => 'rp-blk-' . (int) $chosen['id'] . '-' . $blockNum,
                    'label' => $displayLabel,
                    'lat' => (float) $chosen['latitude'],
                    'lng' => (float) $chosen['longitude'],
                    'max_speed_kmh' => $chosen['max_speed_kmh'] !== null ? (int) $chosen['max_speed_kmh'] : null,
                    'source' => 'radar_peru',
                    'note' => 'Servidor Radar Perú · Cuadra ' . $blockNum . ' (aprox.)',
                    'dist' => $dist,
                ];
            }
            usort($results, static fn(array $a, array $b): int => $a['dist'] <=> $b['dist']);
            $out = array_slice(array_map(static function (array $item): array {
                unset($item['dist']);
                return $item;
            }, $results), 0, 6);
            Http::json([
                'ok' => true,
                'source' => 'radar_peru',
                'data' => $out,
            ]);
        }

        // Agrupar por nombre de calle quedándonos con el tramo más cercano al punto de búsqueda (ciudad o GPS)
        $byName = [];
        foreach ($rows as $row) {
            $name = trim((string) $row['street_name']);
            $key = mb_strtolower($name);
            $dist = $this->haversineMeters($searchLat, $searchLng, (float) $row['latitude'], (float) $row['longitude']);
            if (!isset($byName[$key]) || $dist < $byName[$key]['dist']) {
                $displayLabel = $name;
                if ($cityHint !== null && !str_contains(mb_strtolower($displayLabel), mb_strtolower($cityHint['label']))) {
                    $displayLabel .= ', ' . $cityHint['label'];
                }
                $byName[$key] = [
                    'id' => 'rp-st-' . (int) $row['id'],
                    'label' => $displayLabel,
                    'lat' => (float) $row['latitude'],
                    'lng' => (float) $row['longitude'],
                    'max_speed_kmh' => $row['max_speed_kmh'] !== null ? (int) $row['max_speed_kmh'] : null,
                    'source' => 'radar_peru',
                    'note' => $row['max_speed_kmh']
                        ? 'Servidor Radar Perú · Máx ' . (int) $row['max_speed_kmh'] . ' km/h'
                        : 'Servidor Radar Perú',
                    'dist' => $dist,
                ];
            }
        }

        usort($byName, static fn(array $a, array $b): int => $a['dist'] <=> $b['dist']);
        $out = array_slice(array_map(static function (array $item): array {
            unset($item['dist']);
            return $item;
        }, array_values($byName)), 0, 6);

        Http::json([
            'ok' => true,
            'source' => 'radar_peru',
            'data' => $out,
        ]);
    }

    private function extractSearchTokens(string $raw): array
    {
        $clean = mb_strtolower($raw);
        $clean = strtr($clean, [
            'á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u', 'ü' => 'u',
        ]);
        $parts = preg_split('/[^a-z0-9ñ]+/u', $clean) ?: [];
        $stop = [
            'av' => true, 'avenida' => true, 'avda' => true, 'jr' => true, 'jiron' => true,
            'calle' => true, 'ca' => true, 'psje' => true, 'pasaje' => true, 'prol' => true,
            'prolongacion' => true, 'de' => true, 'del' => true, 'la' => true, 'las' => true,
            'los' => true, 'el' => true, 'lima' => true, 'peru' => true, 'callao' => true,
            'cruce' => true, 'esquina' => true, 'interseccion' => true,
        ];
        $streetPrefixes = [
            'calle' => 'calle', 'ca' => 'calle',
            'av' => 'avenida', 'avda' => 'avenida', 'avenida' => 'avenida',
            'jr' => 'jiron', 'jiron' => 'jiron',
            'psje' => 'pasaje', 'pasaje' => 'pasaje',
        ];
        $tokens = [];
        $count = count($parts);
        for ($i = 0; $i < $count; $i++) {
            $p = $parts[$i];
            if ($p === '') {
                continue;
            }
            // Conservar calles numeradas o de letra corta como unidad (ej. "calle 18", "calle 3", "avenida b")
            if (isset($streetPrefixes[$p]) && $i + 1 < $count) {
                $next = $parts[$i + 1];
                if ($next !== '' && (preg_match('/^\d{1,4}[a-z]?$/', $next) === 1 || mb_strlen($next) === 1)) {
                    $tokens[] = $streetPrefixes[$p] . ' ' . $next;
                    $i++;
                    continue;
                }
            }
            if (isset($stop[$p])) {
                continue;
            }
            if (mb_strlen($p) < 3 && preg_match('/^\d{1,4}[a-z]?$/', $p) !== 1) {
                continue;
            }
            $tokens[] = $p;
        }
        if ($tokens === []) {
            $trimmed = trim($raw);
            if (mb_strlen($trimmed) < 3) {
                return [];
            }
            $tokens = [$trimmed];
        }
        return array_slice(array_values(array_unique($tokens)), 0, 4);
    }

    private static ?bool $ftAvailableCache = null;

    /**
     * Verifica (y crea una sola vez si MySQL lo permite) el índice FULLTEXT sobre street_name
     * para acelerar búsquedas en cientos de miles de calles del Perú de ~500 ms a < 10 ms.
     */
    private function hasFulltextIndex(): bool
    {
        if (self::$ftAvailableCache !== null) {
            return self::$ftAvailableCache;
        }
        $flagFile = sys_get_temp_dir() . '/radarperu_ft_learned_v1.flag';
        if (is_file($flagFile) && (time() - (int) @filemtime($flagFile)) < 86400) {
            $val = trim((string) @file_get_contents($flagFile));
            if ($val === '1' || $val === '0') {
                self::$ftAvailableCache = ($val === '1');
                return self::$ftAvailableCache;
            }
        }

        $hasFt = false;
        try {
            $stmt = $this->db->query(
                "SHOW INDEX FROM learned_streets WHERE Index_type = 'FULLTEXT' AND Column_name = 'street_name'"
            );
            $hasFt = $stmt !== false && (bool) $stmt->fetch();
            if (!$hasFt) {
                $this->db->exec(
                    'ALTER TABLE learned_streets ADD FULLTEXT INDEX ft_learned_street_name (street_name)'
                );
                $hasFt = true;
            }
        } catch (\Throwable $e) {
            $hasFt = false;
        }

        @file_put_contents($flagFile, $hasFt ? '1' : '0');
        self::$ftAvailableCache = $hasFt;
        return $hasFt;
    }

    private function buildFulltextBooleanQuery(array $tokens): string
    {
        $aliases = [
            'cuzco' => ['cusco', 'cuzco'],
            'cusco' => ['cusco', 'cuzco'],
            'nasca' => ['nazca', 'nasca'],
            'nazca' => ['nazca', 'nasca'],
            'isaguirre' => ['izaguirre', 'isaguirre'],
            'izaguirre' => ['izaguirre', 'isaguirre'],
            'benavidez' => ['benavides', 'benavidez'],
            'benavides' => ['benavides', 'benavidez'],
            'velazquez' => ['velasquez', 'velazquez'],
            'velasquez' => ['velasquez', 'velazquez'],
            'vazquez' => ['vasquez', 'vazquez'],
            'vasquez' => ['vasquez', 'vazquez'],
            'pisarro' => ['pizarro', 'pisarro'],
            'chaves' => ['chavez', 'chaves'],
            'sanches' => ['sanchez', 'sanches'],
            'panamericana' => ['panamericana', 'mendiola'],
        ];
        $terms = [];
        foreach ($tokens as $tok) {
            if (isset($aliases[$tok])) {
                $group = [];
                foreach ($aliases[$tok] as $v) {
                    $clean = preg_replace('/[^a-z0-9ñ]+/u', '', $v) ?? '';
                    if (mb_strlen($clean) >= 4) {
                        $group[] = $clean . '*';
                    }
                }
                if ($group !== []) {
                    $terms[] = '+(' . implode(' ', $group) . ')';
                }
                continue;
            }
            // Para tokens compuestos como "calle 18", usar solo palabras >= 4 letras (compatible InnoDB y MyISAM)
            $words = preg_split('/\s+/u', $tok) ?: [];
            foreach ($words as $w) {
                $clean = preg_replace('/[^a-z0-9ñ]+/u', '', $w) ?? '';
                if (mb_strlen($clean) >= 4) {
                    $terms[] = '+' . $clean . '*';
                }
            }
        }
        return implode(' ', array_values(array_unique($terms)));
    }

    private function buildStreetTokenConditions(string $alias, array $tokens, string $prefix, array &$params, bool $useFulltext = true): array
    {
        $aliases = [
            'cuzco' => ['cusco', 'cuzco'],
            'cusco' => ['cusco', 'cuzco'],
            'nasca' => ['nazca', 'nasca'],
            'nazca' => ['nazca', 'nasca'],
            'isaguirre' => ['izaguirre', 'isaguirre'],
            'izaguirre' => ['izaguirre', 'isaguirre'],
            'benavidez' => ['benavides', 'benavidez'],
            'benavides' => ['benavides', 'benavidez'],
            'velazquez' => ['velasquez', 'velazquez'],
            'velasquez' => ['velasquez', 'velazquez'],
            'vazquez' => ['vasquez', 'vazquez'],
            'vasquez' => ['vasquez', 'vazquez'],
            'pisarro' => ['pizarro', 'pisarro'],
            'chaves' => ['chavez', 'chaves'],
            'sanches' => ['sanchez', 'sanches'],
            'panamericana' => ['panamericana', 'alfredo mendiola'],
        ];
        $conds = [];
        if ($useFulltext && $this->hasFulltextIndex()) {
            $ftQuery = $this->buildFulltextBooleanQuery($tokens);
            if ($ftQuery !== '') {
                $ftKey = ':' . $prefix . 'ft';
                $conds[] = "MATCH({$alias}.street_name) AGAINST ({$ftKey} IN BOOLEAN MODE)";
                $params[$ftKey] = $ftQuery;
            }
        }
        foreach ($tokens as $i => $tok) {
            $key = ':' . $prefix . $i;
            if (isset($aliases[$tok])) {
                $orParts = [];
                foreach ($aliases[$tok] as $j => $variant) {
                    $vKey = ':' . $prefix . $i . 'v' . $j;
                    $orParts[] = "{$alias}.street_name LIKE {$vKey}";
                    $params[$vKey] = '%' . $variant . '%';
                }
                $conds[] = '(' . implode(' OR ', $orParts) . ')';
            } elseif (preg_match('/^(calle|avenida|jiron|pasaje)\s+(\d{1,4}[a-z]?|[a-z])$/', $tok) === 1) {
                // Evitar que "calle 2" se confunda con "calle 25" o "calle 18" con "calle 180"
                $keyEnd = ':' . $prefix . 'e' . $i;
                $keySp = ':' . $prefix . 's' . $i;
                $conds[] = "({$alias}.street_name LIKE {$keyEnd} OR {$alias}.street_name LIKE {$keySp})";
                $params[$keyEnd] = '%' . $tok;
                $params[$keySp] = '%' . $tok . ' %';
            } else {
                $conds[] = "{$alias}.street_name LIKE {$key}";
                $params[$key] = '%' . $tok . '%';
            }
        }
        return $conds;
    }

    /**
     * Busca el cruce exacto entre dos calles mediante un JOIN espacial en MySQL,
     * sin depender de qué tan lejos esté el GPS del usuario.
     */
    private function findIntersectionInDb(string $streetA, string $streetB, float $lat, float $lng): ?array
    {
        $tokensA = $this->extractSearchTokens($streetA);
        $tokensB = $this->extractSearchTokens($streetB);
        if ($tokensA === [] || $tokensB === []) {
            return null;
        }

        $params = [];
        $condsA = $this->buildStreetTokenConditions('a', $tokensA, 'a', $params);
        $condsB = $this->buildStreetTokenConditions('b', $tokensB, 'b', $params);

        $sql = 'SELECT a.latitude AS alat, a.longitude AS alng, a.street_name AS aname,
                       b.latitude AS blat, b.longitude AS blng, b.street_name AS bname
                FROM learned_streets a
                INNER JOIN learned_streets b
                  ON b.cell_lat BETWEEN a.cell_lat - 0.004 AND a.cell_lat + 0.004
                 AND b.cell_lng BETWEEN a.cell_lng - 0.004 AND a.cell_lng + 0.004
                WHERE ' . implode(' AND ', $condsA) . '
                  AND ' . implode(' AND ', $condsB) . '
                  AND a.street_name <> b.street_name
                ORDER BY (a.street_name LIKE "Ciclov%" OR b.street_name LIKE "Ciclov%") ASC,
                         ((a.latitude - b.latitude) * (a.latitude - b.latitude) + (a.longitude - b.longitude) * (a.longitude - b.longitude)) ASC
                LIMIT 25';

        try {
            $stmt = $this->db->prepare($sql);
            $stmt->execute($params);
            $rows = $stmt->fetchAll() ?: [];
        } catch (\Throwable $e) {
            // Respaldo transparente sin FULLTEXT si el índice fue eliminado manualmente
            $paramsFallback = [];
            $condsAFb = $this->buildStreetTokenConditions('a', $tokensA, 'a', $paramsFallback, false);
            $condsBFb = $this->buildStreetTokenConditions('b', $tokensB, 'b', $paramsFallback, false);
            $sqlFb = 'SELECT a.latitude AS alat, a.longitude AS alng, a.street_name AS aname,
                             b.latitude AS blat, b.longitude AS blng, b.street_name AS bname
                      FROM learned_streets a
                      INNER JOIN learned_streets b
                        ON b.cell_lat BETWEEN a.cell_lat - 0.004 AND a.cell_lat + 0.004
                       AND b.cell_lng BETWEEN a.cell_lng - 0.004 AND a.cell_lng + 0.004
                      WHERE ' . implode(' AND ', $condsAFb) . '
                        AND ' . implode(' AND ', $condsBFb) . '
                        AND a.street_name <> b.street_name
                      ORDER BY (a.street_name LIKE "Ciclov%" OR b.street_name LIKE "Ciclov%") ASC,
                               ((a.latitude - b.latitude) * (a.latitude - b.latitude) + (a.longitude - b.longitude) * (a.longitude - b.longitude)) ASC
                      LIMIT 25';
            try {
                $stmtFb = $this->db->prepare($sqlFb);
                $stmtFb->execute($paramsFallback);
                $rows = $stmtFb->fetchAll() ?: [];
            } catch (\Throwable $e2) {
                return null;
            }
        }

        $best = null;
        foreach ($rows as $row) {
            $dist = $this->haversineMeters(
                (float) $row['alat'],
                (float) $row['alng'],
                (float) $row['blat'],
                (float) $row['blng']
            );
            if ($dist > 400) {
                continue;
            }
            $isCiclovia = str_starts_with(mb_strtolower((string) $row['aname']), 'ciclov')
                || str_starts_with(mb_strtolower((string) $row['bname']), 'ciclov');
            $midLat = ((float) $row['alat'] + (float) $row['blat']) / 2.0;
            $midLng = ((float) $row['alng'] + (float) $row['blng']) / 2.0;
            $userDist = $this->haversineMeters($lat, $lng, $midLat, $midLng);
            // Priorizar calles vehiculares sobre ciclovías y luego el punto donde realmente se cruzan
            $score = ($isCiclovia ? 1000.0 : 0.0) + $dist + min($userDist / 5000.0, 40.0);
            if ($best === null || $score < $best['score']) {
                $best = [
                    'score' => $score,
                    'dist' => $dist,
                    'lat' => $midLat,
                    'lng' => $midLng,
                    'nameA' => (string) $row['aname'],
                    'nameB' => (string) $row['bname'],
                ];
            }
        }

        return $best;
    }

    /**
     * Detecta si la búsqueda termina en una ciudad o distrito peruano
     * (ej. "calle santa elena sullana", "av grau, piura", "av larco en trujillo")
     * para filtrar espacialmente en esa localidad y no exigir que el nombre de la ciudad esté dentro de street_name.
     */
    private function extractCityHint(string $raw): array
    {
        static $locations = [
            // Distritos y zonas compuestas primero (ordenados de más largo a más corto para evitar coincidencias parciales)
            'san juan de lurigancho' => ['label' => 'San Juan de Lurigancho', 'lat' => -11.9885, 'lng' => -76.9990, 'radiusDeg' => 0.14],
            'san martin de porres' => ['label' => 'San Martín de Porres', 'lat' => -11.9990, 'lng' => -77.0840, 'radiusDeg' => 0.12],
            'san juan de miraflores' => ['label' => 'San Juan de Miraflores', 'lat' => -12.1630, 'lng' => -76.9635, 'radiusDeg' => 0.10],
            'villa maria del triunfo' => ['label' => 'Villa María del Triunfo', 'lat' => -12.1640, 'lng' => -76.9350, 'radiusDeg' => 0.12],
            'villa el salvador' => ['label' => 'Villa El Salvador', 'lat' => -12.2125, 'lng' => -76.9375, 'radiusDeg' => 0.12],
            'santiago de surco' => ['label' => 'Surco', 'lat' => -12.1415, 'lng' => -76.9915, 'radiusDeg' => 0.12],
            'carmen de la legua' => ['label' => 'Carmen de la Legua', 'lat' => -12.0430, 'lng' => -77.0920, 'radiusDeg' => 0.08],
            'san pedro de lloc' => ['label' => 'San Pedro de Lloc', 'lat' => -7.4310, 'lng' => -79.5050, 'radiusDeg' => 0.18],
            'nuevo chimbote' => ['label' => 'Nuevo Chimbote', 'lat' => -9.1245, 'lng' => -78.5315, 'radiusDeg' => 0.18],
            'cerro colorado' => ['label' => 'Cerro Colorado', 'lat' => -16.3755, 'lng' => -71.5640, 'radiusDeg' => 0.15],
            'puente piedra' => ['label' => 'Puente Piedra', 'lat' => -11.8665, 'lng' => -77.0765, 'radiusDeg' => 0.14],
            'punta hermosa' => ['label' => 'Punta Hermosa', 'lat' => -12.3335, 'lng' => -76.8235, 'radiusDeg' => 0.12],
            'santa eulalia' => ['label' => 'Santa Eulalia', 'lat' => -11.9010, 'lng' => -76.6635, 'radiusDeg' => 0.15],
            'ricardo palma' => ['label' => 'Ricardo Palma', 'lat' => -11.9195, 'lng' => -76.6565, 'radiusDeg' => 0.14],
            'independencia' => ['label' => 'Independencia', 'lat' => -11.9905, 'lng' => -77.0545, 'radiusDeg' => 0.10],
            'jesus maria' => ['label' => 'Jesús María', 'lat' => -12.0730, 'lng' => -77.0490, 'radiusDeg' => 0.08],
            'pueblo libre' => ['label' => 'Pueblo Libre', 'lat' => -12.0765, 'lng' => -77.0630, 'radiusDeg' => 0.08],
            'san bartolo' => ['label' => 'San Bartolo', 'lat' => -12.3880, 'lng' => -76.7800, 'radiusDeg' => 0.12],
            'punta negra' => ['label' => 'Punta Negra', 'lat' => -12.3655, 'lng' => -76.7960, 'radiusDeg' => 0.12],
            'santa maria' => ['label' => 'Santa María', 'lat' => -11.1060, 'lng' => -77.5900, 'radiusDeg' => 0.14],
            'santa anita' => ['label' => 'Santa Anita', 'lat' => -12.0435, 'lng' => -76.9710, 'radiusDeg' => 0.10],
            'la victoria' => ['label' => 'La Victoria', 'lat' => -12.0695, 'lng' => -77.0185, 'radiusDeg' => 0.09],
            'san isidro' => ['label' => 'San Isidro', 'lat' => -12.0975, 'lng' => -77.0365, 'radiusDeg' => 0.09],
            'san miguel' => ['label' => 'San Miguel', 'lat' => -12.0775, 'lng' => -77.0925, 'radiusDeg' => 0.09],
            'los olivos' => ['label' => 'Los Olivos', 'lat' => -11.9695, 'lng' => -77.0715, 'radiusDeg' => 0.12],
            'miraflores' => ['label' => 'Miraflores', 'lat' => -12.1210, 'lng' => -77.0295, 'radiusDeg' => 0.09],
            'chorrillos' => ['label' => 'Chorrillos', 'lat' => -12.1775, 'lng' => -77.0175, 'radiusDeg' => 0.12],
            'carabayllo' => ['label' => 'Carabayllo', 'lat' => -11.8895, 'lng' => -77.0315, 'radiusDeg' => 0.15],
            'ventanilla' => ['label' => 'Ventanilla', 'lat' => -11.8765, 'lng' => -77.1275, 'radiusDeg' => 0.14],
            'chaclacayo' => ['label' => 'Chaclacayo', 'lat' => -11.9765, 'lng' => -76.7685, 'radiusDeg' => 0.14],
            'concepcion' => ['label' => 'Concepción', 'lat' => -11.9185, 'lng' => -75.3130, 'radiusDeg' => 0.18],
            'lambayeque' => ['label' => 'Lambayeque', 'lat' => -6.7010, 'lng' => -79.9060, 'radiusDeg' => 0.25],
            'san borja' => ['label' => 'San Borja', 'lat' => -12.0955, 'lng' => -76.9990, 'radiusDeg' => 0.09],
            'la molina' => ['label' => 'La Molina', 'lat' => -12.0785, 'lng' => -76.9420, 'radiusDeg' => 0.12],
            'magdalena' => ['label' => 'Magdalena', 'lat' => -12.0915, 'lng' => -77.0705, 'radiusDeg' => 0.08],
            'paramonga' => ['label' => 'Paramonga', 'lat' => -10.6770, 'lng' => -77.8240, 'radiusDeg' => 0.18],
            'pativilca' => ['label' => 'Pativilca', 'lat' => -10.6950, 'lng' => -77.7780, 'radiusDeg' => 0.18],
            'pacasmayo' => ['label' => 'Pacasmayo', 'lat' => -7.4005, 'lng' => -79.5715, 'radiusDeg' => 0.20],
            'ferrenafe' => ['label' => 'Ferreñafe', 'lat' => -6.6385, 'lng' => -79.7890, 'radiusDeg' => 0.20],
            'cajamarca' => ['label' => 'Cajamarca', 'lat' => -7.1617, 'lng' => -78.5128, 'radiusDeg' => 0.25],
            'la oroya' => ['label' => 'La Oroya', 'lat' => -11.5189, 'lng' => -75.8994, 'radiusDeg' => 0.20],
            'pucusana' => ['label' => 'Pucusana', 'lat' => -12.4820, 'lng' => -76.7975, 'radiusDeg' => 0.14],
            'barranco' => ['label' => 'Barranco', 'lat' => -12.1435, 'lng' => -77.0215, 'radiusDeg' => 0.08],
            'barranca' => ['label' => 'Barranca', 'lat' => -10.7500, 'lng' => -77.7600, 'radiusDeg' => 0.22],
            'chimbote' => ['label' => 'Chimbote', 'lat' => -9.0745, 'lng' => -78.5936, 'radiusDeg' => 0.25],
            'trujillo' => ['label' => 'Trujillo', 'lat' => -8.1116, 'lng' => -79.0287, 'radiusDeg' => 0.30],
            'chiclayo' => ['label' => 'Chiclayo', 'lat' => -6.7714, 'lng' => -79.8409, 'radiusDeg' => 0.30],
            'catacaos' => ['label' => 'Catacaos', 'lat' => -5.2670, 'lng' => -80.6780, 'radiusDeg' => 0.18],
            'pimentel' => ['label' => 'Pimentel', 'lat' => -6.8365, 'lng' => -79.9340, 'radiusDeg' => 0.16],
            'matucana' => ['label' => 'Matucana', 'lat' => -11.8440, 'lng' => -76.3860, 'radiusDeg' => 0.18],
            'huancayo' => ['label' => 'Huancayo', 'lat' => -12.0651, 'lng' => -75.2049, 'radiusDeg' => 0.28],
            'arequipa' => ['label' => 'Arequipa', 'lat' => -16.4090, 'lng' => -71.5375, 'radiusDeg' => 0.30],
            'mollendo' => ['label' => 'Mollendo', 'lat' => -17.0230, 'lng' => -72.0145, 'radiusDeg' => 0.20],
            'moquegua' => ['label' => 'Moquegua', 'lat' => -17.1935, 'lng' => -70.9355, 'radiusDeg' => 0.22],
            'ayacucho' => ['label' => 'Ayacucho', 'lat' => -13.1631, 'lng' => -74.2236, 'radiusDeg' => 0.25],
            'pucallpa' => ['label' => 'Pucallpa', 'lat' => -8.3791, 'lng' => -74.5539, 'radiusDeg' => 0.25],
            'tarapoto' => ['label' => 'Tarapoto', 'lat' => -6.4825, 'lng' => -76.3727, 'radiusDeg' => 0.25],
            'sullana' => ['label' => 'Sullana', 'lat' => -4.9039, 'lng' => -80.6853, 'radiusDeg' => 0.28],
            'huarmey' => ['label' => 'Huarmey', 'lat' => -10.0680, 'lng' => -78.1520, 'radiusDeg' => 0.20],
            'chancay' => ['label' => 'Chancay', 'lat' => -11.5625, 'lng' => -77.2700, 'radiusDeg' => 0.18],
            'hualmay' => ['label' => 'Hualmay', 'lat' => -11.0950, 'lng' => -77.6110, 'radiusDeg' => 0.14],
            'vegueta' => ['label' => 'Végueta', 'lat' => -11.0225, 'lng' => -77.6435, 'radiusDeg' => 0.16],
            'chosica' => ['label' => 'Chosica', 'lat' => -11.9430, 'lng' => -76.7095, 'radiusDeg' => 0.16],
            'chincha' => ['label' => 'Chincha', 'lat' => -13.4098, 'lng' => -76.1323, 'radiusDeg' => 0.22],
            'paracas' => ['label' => 'Paracas', 'lat' => -13.8330, 'lng' => -76.2500, 'radiusDeg' => 0.18],
            'juliaca' => ['label' => 'Juliaca', 'lat' => -15.4997, 'lng' => -70.1333, 'radiusDeg' => 0.25],
            'iquitos' => ['label' => 'Iquitos', 'lat' => -3.7491, 'lng' => -73.2538, 'radiusDeg' => 0.25],
            'chocope' => ['label' => 'Chocope', 'lat' => -7.7890, 'lng' => -79.2220, 'radiusDeg' => 0.16],
            'huacho' => ['label' => 'Huacho', 'lat' => -11.1067, 'lng' => -77.6050, 'radiusDeg' => 0.22],
            'huaura' => ['label' => 'Huaura', 'lat' => -11.0695, 'lng' => -77.5990, 'radiusDeg' => 0.20],
            'huaral' => ['label' => 'Huaral', 'lat' => -11.4950, 'lng' => -77.2070, 'radiusDeg' => 0.20],
            'callao' => ['label' => 'Callao', 'lat' => -12.0566, 'lng' => -77.1181, 'radiusDeg' => 0.16],
            'chepen' => ['label' => 'Chepén', 'lat' => -7.2265, 'lng' => -79.4290, 'radiusDeg' => 0.18],
            'paijan' => ['label' => 'Paiján', 'lat' => -7.7330, 'lng' => -79.3025, 'radiusDeg' => 0.16],
            'canete' => ['label' => 'Cañete', 'lat' => -13.0750, 'lng' => -76.3850, 'radiusDeg' => 0.24],
            'chilca' => ['label' => 'Chilca', 'lat' => -12.5210, 'lng' => -76.7370, 'radiusDeg' => 0.16],
            'camana' => ['label' => 'Camaná', 'lat' => -16.6230, 'lng' => -72.7100, 'radiusDeg' => 0.22],
            'huaraz' => ['label' => 'Huaraz', 'lat' => -9.5261, 'lng' => -77.5288, 'radiusDeg' => 0.25],
            'tumbes' => ['label' => 'Tumbes', 'lat' => -3.5669, 'lng' => -80.4515, 'radiusDeg' => 0.25],
            'talara' => ['label' => 'Talara', 'lat' => -4.5772, 'lng' => -81.2719, 'radiusDeg' => 0.22],
            'piura' => ['label' => 'Piura', 'lat' => -5.1945, 'lng' => -80.6328, 'radiusDeg' => 0.30],
            'paita' => ['label' => 'Paita', 'lat' => -5.0892, 'lng' => -81.1144, 'radiusDeg' => 0.20],
            'casma' => ['label' => 'Casma', 'lat' => -9.4740, 'lng' => -78.3100, 'radiusDeg' => 0.20],
            'olmos' => ['label' => 'Olmos', 'lat' => -5.9840, 'lng' => -79.7440, 'radiusDeg' => 0.20],
            'ancon' => ['label' => 'Ancón', 'lat' => -11.7730, 'lng' => -77.1760, 'radiusDeg' => 0.14],
            'comas' => ['label' => 'Comas', 'lat' => -11.9330, 'lng' => -77.0490, 'radiusDeg' => 0.12],
            'surco' => ['label' => 'Surco', 'lat' => -12.1415, 'lng' => -76.9915, 'radiusDeg' => 0.12],
            'lince' => ['label' => 'Lince', 'lat' => -12.0840, 'lng' => -77.0355, 'radiusDeg' => 0.08],
            'brena' => ['label' => 'Breña', 'lat' => -12.0580, 'lng' => -77.0530, 'radiusDeg' => 0.08],
            'rimac' => ['label' => 'Rímac', 'lat' => -12.0280, 'lng' => -77.0365, 'radiusDeg' => 0.09],
            'lurin' => ['label' => 'Lurín', 'lat' => -12.2735, 'lng' => -76.8690, 'radiusDeg' => 0.14],
            'jauja' => ['label' => 'Jauja', 'lat' => -11.7755, 'lng' => -75.4965, 'radiusDeg' => 0.20],
            'pisco' => ['label' => 'Pisco', 'lat' => -13.7100, 'lng' => -76.2030, 'radiusDeg' => 0.22],
            'palpa' => ['label' => 'Palpa', 'lat' => -14.5335, 'lng' => -75.1855, 'radiusDeg' => 0.18],
            'nasca' => ['label' => 'Nasca', 'lat' => -14.8310, 'lng' => -74.9380, 'radiusDeg' => 0.22],
            'nazca' => ['label' => 'Nasca', 'lat' => -14.8310, 'lng' => -74.9380, 'radiusDeg' => 0.22],
            'tacna' => ['label' => 'Tacna', 'lat' => -18.0146, 'lng' => -70.2536, 'radiusDeg' => 0.28],
            'cusco' => ['label' => 'Cusco', 'lat' => -13.5319, 'lng' => -71.9675, 'radiusDeg' => 0.28],
            'cuzco' => ['label' => 'Cusco', 'lat' => -13.5319, 'lng' => -71.9675, 'radiusDeg' => 0.28],
            'supe' => ['label' => 'Supe', 'lat' => -10.7970, 'lng' => -77.7130, 'radiusDeg' => 0.16],
            'viru' => ['label' => 'Virú', 'lat' => -8.4160, 'lng' => -78.7520, 'radiusDeg' => 0.18],
            'mala' => ['label' => 'Mala', 'lat' => -12.6580, 'lng' => -76.6310, 'radiusDeg' => 0.16],
            'asia' => ['label' => 'Asia', 'lat' => -12.7850, 'lng' => -76.5650, 'radiusDeg' => 0.16],
            'puno' => ['label' => 'Puno', 'lat' => -15.8402, 'lng' => -70.0219, 'radiusDeg' => 0.25],
            'lima' => ['label' => 'Lima', 'lat' => -12.0464, 'lng' => -77.0428, 'radiusDeg' => 0.35],
            'ica' => ['label' => 'Ica', 'lat' => -14.0678, 'lng' => -75.7286, 'radiusDeg' => 0.25],
            'ilo' => ['label' => 'Ilo', 'lat' => -17.6394, 'lng' => -71.3375, 'radiusDeg' => 0.20],
            'ate' => ['label' => 'Ate', 'lat' => -12.0275, 'lng' => -76.9185, 'radiusDeg' => 0.12],
        ];

        $norm = mb_strtolower(trim($raw));
        $norm = strtr($norm, [
            'á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u', 'ü' => 'u', 'ñ' => 'n',
        ]);
        $norm = preg_replace('/\s+/', ' ', $norm) ?? $norm;

        foreach ($locations as $slug => $meta) {
            $pattern = '/(?:,\s*|\s+en\s+|\s+)' . preg_quote($slug, '/') . '$/u';
            if (preg_match($pattern, $norm) === 1) {
                $remaining = trim((string) preg_replace($pattern, '', $norm));
                // Solo extraer la ciudad si todavía queda al menos 1 palabra útil de calle
                if ($this->extractSearchTokens($remaining) !== []) {
                    return ['streetQuery' => $remaining, 'city' => $meta];
                }
            }
        }

        return ['streetQuery' => $raw, 'city' => null];
    }

    private function queryStreetsByTokens(string $raw, float $lat, float $lng, int $limit = 60, ?array $cityHint = null): array
    {
        $tokens = $this->extractSearchTokens($raw);
        if ($tokens === []) {
            return [];
        }

        $params = [':lat1' => $lat, ':lat2' => $lat, ':lng1' => $lng, ':lng2' => $lng];
        $where = $this->buildStreetTokenConditions('learned_streets', $tokens, 't', $params);

        if ($cityHint !== null) {
            $rad = (float) ($cityHint['radiusDeg'] ?? 0.25);
            $where[] = 'cell_lat BETWEEN :cMinLat AND :cMaxLat';
            $where[] = 'cell_lng BETWEEN :cMinLng AND :cMaxLng';
            $params[':cMinLat'] = round($cityHint['lat'] - $rad, 3);
            $params[':cMaxLat'] = round($cityHint['lat'] + $rad, 3);
            $params[':cMinLng'] = round($cityHint['lng'] - $rad, 3);
            $params[':cMaxLng'] = round($cityHint['lng'] + $rad, 3);
        }

        try {
            $sql = 'SELECT id, latitude, longitude, street_name, highway_type, max_speed_kmh
                    FROM learned_streets
                    WHERE ' . implode(' AND ', $where) . '
                    ORDER BY ((latitude - :lat1) * (latitude - :lat2) + (longitude - :lng1) * (longitude - :lng2)) ASC
                    LIMIT ' . max(1, min(120, $limit));
            $stmt = $this->db->prepare($sql);
            $stmt->execute($params);
            return $stmt->fetchAll() ?: [];
        } catch (\Throwable $e) {
            // Respaldo transparente sin FULLTEXT si el índice no existe aún
            $paramsFb = [':lat1' => $lat, ':lat2' => $lat, ':lng1' => $lng, ':lng2' => $lng];
            $whereFb = $this->buildStreetTokenConditions('learned_streets', $tokens, 't', $paramsFb, false);
            if ($cityHint !== null) {
                $rad = (float) ($cityHint['radiusDeg'] ?? 0.25);
                $whereFb[] = 'cell_lat BETWEEN :cMinLat AND :cMaxLat';
                $whereFb[] = 'cell_lng BETWEEN :cMinLng AND :cMaxLng';
                $paramsFb[':cMinLat'] = round($cityHint['lat'] - $rad, 3);
                $paramsFb[':cMaxLat'] = round($cityHint['lat'] + $rad, 3);
                $paramsFb[':cMinLng'] = round($cityHint['lng'] - $rad, 3);
                $paramsFb[':cMaxLng'] = round($cityHint['lng'] + $rad, 3);
            }
            try {
                $sqlFb = 'SELECT id, latitude, longitude, street_name, highway_type, max_speed_kmh
                          FROM learned_streets
                          WHERE ' . implode(' AND ', $whereFb) . '
                          ORDER BY ((latitude - :lat1) * (latitude - :lat2) + (longitude - :lng1) * (longitude - :lng2)) ASC
                          LIMIT ' . max(1, min(120, $limit));
                $stmtFb = $this->db->prepare($sqlFb);
                $stmtFb->execute($paramsFb);
                return $stmtFb->fetchAll() ?: [];
            } catch (\Throwable $e2) {
                return [];
            }
        }
    }

    private function recordContributor(int $streetId, string $deviceId): void
    {
        try {
            $stmt = $this->db->prepare(
                'INSERT INTO learned_street_contributors (street_id, device_id, last_seen_at)
                 VALUES (:sid, :did, NOW())
                 ON DUPLICATE KEY UPDATE last_seen_at = NOW()'
            );
            $stmt->execute([':sid' => $streetId, ':did' => $deviceId]);
        } catch (\Throwable $e) {
            // Silencioso
        }
    }

    private function headingToDirectionLabel(int $deg): string
    {
        if ($deg >= 337 || $deg < 23) return 'Sur-Norte';
        if ($deg >= 23 && $deg < 68) return 'Suroeste-Noreste';
        if ($deg >= 68 && $deg < 113) return 'Oeste-Este';
        if ($deg >= 113 && $deg < 158) return 'Noroeste-Sureste';
        if ($deg >= 158 && $deg < 203) return 'Norte-Sur';
        if ($deg >= 203 && $deg < 248) return 'Noreste-Suroeste';
        if ($deg >= 248 && $deg < 293) return 'Este-Oeste';
        return 'Sureste-Noroeste';
    }

    private function haversineMeters(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $r = 6371000.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);
        $a = sin($dLat / 2) ** 2 + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLng / 2) ** 2;
        return 2 * $r * atan2(sqrt($a), sqrt(1 - $a));
    }
}
