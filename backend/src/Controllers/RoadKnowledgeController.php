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
                    INDEX idx_learned_name (street_name)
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

        $rows = $this->queryStreetsByTokens($q, $lat, $lng, 80);
        if ($rows === []) {
            Http::json(['ok' => true, 'source' => 'radar_peru', 'data' => []]);
        }

        // Agrupar por nombre de calle quedándonos con el tramo más cercano al usuario
        $byName = [];
        foreach ($rows as $row) {
            $name = trim((string) $row['street_name']);
            $key = mb_strtolower($name);
            $dist = $this->haversineMeters($lat, $lng, (float) $row['latitude'], (float) $row['longitude']);
            if (!isset($byName[$key]) || $dist < $byName[$key]['dist']) {
                $byName[$key] = [
                    'id' => 'rp-st-' . (int) $row['id'],
                    'label' => $name,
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

    private function buildStreetTokenConditions(string $alias, array $tokens, string $prefix, array &$params): array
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
            return null;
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

    private function queryStreetsByTokens(string $raw, float $lat, float $lng, int $limit = 60): array
    {
        $tokens = $this->extractSearchTokens($raw);
        if ($tokens === []) {
            return [];
        }

        $params = [':lat1' => $lat, ':lat2' => $lat, ':lng1' => $lng, ':lng2' => $lng];
        $where = $this->buildStreetTokenConditions('learned_streets', $tokens, 't', $params);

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
            return [];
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
