<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Config\Env;
use RadarPeru\Helpers\Http;

/**
 * Gestión de rutas guardadas para navegación GPS.
 */
final class RouteController
{
    public function __construct(private PDO $db)
    {
        $this->ensureLearnedTable();
    }

    private function ensureLearnedTable(): void
    {
        try {
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS learned_routes (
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
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
        } catch (\Throwable $e) {
            // Si falta permiso CREATE, la tabla debe existir vía schema.sql
        }
    }

    public function index(): void
    {
        $stmt = $this->db->query(
            'SELECT id, name, origin_label, origin_lat, origin_lng, dest_label, dest_lat, dest_lng, distance_km, duration_min, created_at
             FROM saved_routes
             ORDER BY id DESC
             LIMIT 30'
        );

        Http::json([
            'ok' => true,
            'data' => $stmt->fetchAll(),
        ]);
    }

    public function store(): void
    {
        $body = Http::readJsonBody();

        $name = trim((string) ($body['name'] ?? ''));
        $originLabel = trim((string) ($body['origin_label'] ?? 'Mi ubicación'));
        $destLabel = trim((string) ($body['dest_label'] ?? 'Destino'));

        $requiredCoords = ['origin_lat', 'origin_lng', 'dest_lat', 'dest_lng'];
        foreach ($requiredCoords as $field) {
            if (!isset($body[$field]) || !is_numeric($body[$field])) {
                Http::error("Coordenada requerida o inválida: {$field}.", 422);
            }
        }

        if ($name === '') {
            $name = "{$originLabel} → {$destLabel}";
        }

        $stmt = $this->db->prepare(
            'INSERT INTO saved_routes (name, origin_label, origin_lat, origin_lng, dest_label, dest_lat, dest_lng, distance_km, duration_min)
             VALUES (:name, :origin_label, :origin_lat, :origin_lng, :dest_label, :dest_lat, :dest_lng, :distance_km, :duration_min)'
        );

        $stmt->execute([
            ':name' => mb_substr($name, 0, 120),
            ':origin_label' => mb_substr($originLabel, 0, 160),
            ':origin_lat' => (float) $body['origin_lat'],
            ':origin_lng' => (float) $body['origin_lng'],
            ':dest_label' => mb_substr($destLabel, 0, 160),
            ':dest_lat' => (float) $body['dest_lat'],
            ':dest_lng' => (float) $body['dest_lng'],
            ':distance_km' => isset($body['distance_km']) ? (float) $body['distance_km'] : null,
            ':duration_min' => isset($body['duration_min']) ? (int) $body['duration_min'] : null,
        ]);

        Http::json([
            'ok' => true,
            'id' => (int) $this->db->lastInsertId(),
            'message' => 'Ruta guardada en MySQL.',
        ], 201);
    }

    /**
     * Calcula hasta 3 rutas con tráfico en vivo usando TomTom Routing API.
     */
    public function calculateLive(): void
    {
        $oLat = $_GET['originLat'] ?? null;
        $oLng = $_GET['originLng'] ?? null;
        $dLat = $_GET['destLat'] ?? null;
        $dLng = $_GET['destLng'] ?? null;
        $mode = (string) ($_GET['mode'] ?? 'driving');

        if (!is_numeric($oLat) || !is_numeric($oLng) || !is_numeric($dLat) || !is_numeric($dLng)) {
            Http::error('Coordenadas de origen y destino requeridas.', 422);
        }

        $apiKey = trim((string) Env::get('TOMTOM_API_KEY', ''));
        if ($apiKey === '') {
            Http::json(['ok' => true, 'source' => 'none', 'routes' => []]);
        }

        $ttMode = match ($mode) {
            'walking' => 'pedestrian',
            'bus' => 'bus',
            default => 'car',
        };

        // Consultar calles cerradas reportadas por la comunidad en MySQL para enviarlas como avoidAreas a TomTom
        $avoidRectangles = [];
        if ($ttMode !== 'pedestrian') {
            try {
                $minLat = min((float) $oLat, (float) $dLat) - 0.05;
                $maxLat = max((float) $oLat, (float) $dLat) + 0.05;
                $minLng = min((float) $oLng, (float) $dLng) - 0.05;
                $maxLng = max((float) $oLng, (float) $dLng) + 0.05;

                $cStmt = $this->db->prepare(
                    'SELECT latitude, longitude
                     FROM traffic_reports
                     WHERE category = "road_closed"
                       AND (expires_at IS NULL OR expires_at > NOW())
                       AND latitude BETWEEN :minLat AND :maxLat
                       AND longitude BETWEEN :minLng AND :maxLng
                     LIMIT 40'
                );
                $cStmt->execute([
                    ':minLat' => $minLat,
                    ':maxLat' => $maxLat,
                    ':minLng' => $minLng,
                    ':maxLng' => $maxLng,
                ]);
                $closedRows = $cStmt->fetchAll();

                $candidates = [];
                foreach ($closedRows as $row) {
                    $cLat = (float) $row['latitude'];
                    $cLng = (float) $row['longitude'];
                    // No bloquear si el cierre está pegado (< 22 m) al punto exacto de origen o destino
                    $dOrigin = hypot(($cLat - (float) $oLat) * 111320, ($cLng - (float) $oLng) * 108000);
                    $dDest = hypot(($cLat - (float) $dLat) * 111320, ($cLng - (float) $dLng) * 108000);
                    if ($dOrigin < 22 || $dDest < 22) {
                        continue;
                    }
                    $candidates[] = ['lat' => $cLat, 'lng' => $cLng, 'd' => min($dOrigin, $dDest)];
                }
                usort($candidates, static fn(array $a, array $b): int => $a['d'] <=> $b['d']);

                $delta = 0.00011; // ~24 m x 24 m alrededor de la calle cerrada / pared / reja
                foreach (array_slice($candidates, 0, 10) as $c) {
                    $avoidRectangles[] = [
                        'southWestCorner' => [
                            'latitude' => round($c['lat'] - $delta, 6),
                            'longitude' => round($c['lng'] - $delta, 6),
                        ],
                        'northEastCorner' => [
                            'latitude' => round($c['lat'] + $delta, 6),
                            'longitude' => round($c['lng'] + $delta, 6),
                        ],
                    ];
                }
            } catch (\Throwable $e) {
                $avoidRectangles = [];
            }
        }

        $cacheKey = md5(
            'v3:' .
            round((float) $oLat, 4) . ',' . round((float) $oLng, 4) . ':' .
            round((float) $dLat, 4) . ',' . round((float) $dLng, 4) . ':' .
            $ttMode . ':' . json_encode($avoidRectangles)
        );
        $cacheFile = sys_get_temp_dir() . "/radarperu_route_{$cacheKey}.json";
        if (is_file($cacheFile) && (time() - (int) filemtime($cacheFile)) < 90) {
            $cached = json_decode((string) @file_get_contents($cacheFile), true);
            if (is_array($cached) && $cached !== []) {
                Http::json(['ok' => true, 'source' => 'tomtom-cache', 'routes' => $cached]);
            }
        }

        $coords = sprintf('%F,%F:%F,%F', (float) $oLat, (float) $oLng, (float) $dLat, (float) $dLng);
        $url = "https://api.tomtom.com/routing/1/calculateRoute/{$coords}/json?" . http_build_query([
            'traffic' => 'true',
            'sectionType' => 'traffic',
            'maxAlternatives' => '2',
            'instructionsType' => 'text',
            'language' => 'es-ES',
            'routeType' => 'fastest',
            'travelMode' => $ttMode,
            'key' => $apiKey,
        ]);

        $callTomTom = static function (string $targetUrl, ?string $postJson = null): ?string {
            if (function_exists('curl_init')) {
                $ch = curl_init($targetUrl);
                $opts = [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_TIMEOUT => 9,
                    CURLOPT_SSL_VERIFYPEER => true,
                ];
                if ($postJson !== null) {
                    $opts[CURLOPT_POST] = true;
                    $opts[CURLOPT_POSTFIELDS] = $postJson;
                    $opts[CURLOPT_HTTPHEADER] = ['Content-Type: application/json'];
                }
                curl_setopt_array($ch, $opts);
                $res = curl_exec($ch);
                $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
                curl_close($ch);
                return ($res !== false && $code >= 200 && $code < 300) ? $res : null;
            }
            $httpOpts = ['timeout' => 9];
            if ($postJson !== null) {
                $httpOpts['method'] = 'POST';
                $httpOpts['header'] = "Content-Type: application/json\r\n";
                $httpOpts['content'] = $postJson;
            }
            $ctx = stream_context_create(['http' => $httpOpts]);
            $res = @file_get_contents($targetUrl, false, $ctx);
            return $res !== false ? $res : null;
        };

        $raw = null;
        if ($avoidRectangles !== []) {
            $postBody = json_encode(['avoidAreas' => ['rectangles' => $avoidRectangles]]);
            $raw = $callTomTom($url, $postBody ?: null);
        }
        // Si avoidAreas no pudo calcular ruta (ej. calle sin salida), respaldar con cálculo normal
        if ($raw === null) {
            $raw = $callTomTom($url, null);
        }

        if ($raw === null) {
            Http::json(['ok' => true, 'source' => 'none', 'routes' => []]);
        }

        $decoded = json_decode($raw, true);
        $routes = [];

        foreach ($decoded['routes'] ?? [] as $r) {
            $summary = $r['summary'] ?? [];
            $points = [];
            foreach ($r['legs'] ?? [] as $leg) {
                foreach ($leg['points'] ?? [] as $pt) {
                    if (isset($pt['latitude'], $pt['longitude'])) {
                        $points[] = [(float) $pt['latitude'], (float) $pt['longitude']];
                    }
                }
            }
            if (count($points) < 2) {
                continue;
            }

            $instructions = $r['guidance']['instructions'] ?? [];
            $steps = [];
            $totalInstructions = count($instructions);
            for ($i = 0; $i < $totalInstructions; $i++) {
                $inst = $instructions[$i];
                $nextOffset = $i + 1 < $totalInstructions
                    ? (int) ($instructions[$i + 1]['routeOffsetInMeters'] ?? 0)
                    : (int) ($summary['lengthInMeters'] ?? 0);
                $curOffset = (int) ($inst['routeOffsetInMeters'] ?? 0);
                $stepDist = max(0, $nextOffset - $curOffset);

                $mRaw = strtoupper((string) ($inst['maneuver'] ?? 'STRAIGHT'));
                $maneuverType = 'continue';
                $modifier = '';
                if ($mRaw === 'DEPART') {
                    $maneuverType = 'depart';
                } elseif ($mRaw === 'ARRIVE' || str_starts_with($mRaw, 'ARRIVE_')) {
                    $maneuverType = 'arrive';
                } elseif (str_contains($mRaw, 'ROUNDABOUT')) {
                    $maneuverType = 'roundabout';
                } elseif (str_contains($mRaw, 'MAKE_UTURN')) {
                    $modifier = 'uturn';
                } elseif (str_contains($mRaw, 'LEFT')) {
                    $modifier = 'left';
                } elseif (str_contains($mRaw, 'RIGHT')) {
                    $modifier = 'right';
                }

                $p = $inst['point'] ?? null;
                $steps[] = [
                    'instruction' => (string) ($inst['message'] ?? 'Continúa recto'),
                    'roadName' => (string) ($inst['street'] ?? ''),
                    'maneuverType' => $maneuverType,
                    'modifier' => $modifier,
                    'distanceMeters' => $stepDist,
                    'durationSeconds' => 0,
                    'location' => $p ? [(float) $p['latitude'], (float) $p['longitude']] : $points[0],
                ];
            }

            $lengthM = (int) ($summary['lengthInMeters'] ?? 0);
            $travelSec = (int) ($summary['travelTimeInSeconds'] ?? 0);
            $delaySec = (int) ($summary['trafficDelayInSeconds'] ?? 0);

            $durationMin = max(1, (int) round($travelSec / 60));
            if ($mode === 'bus') {
                // Sumar margen por paraderos urbanos en Lima
                $durationMin = max($durationMin + 4, (int) round($durationMin * 1.32));
            }

            $trafficSections = [];
            foreach ($r['sections'] ?? [] as $sec) {
                if (strtoupper((string) ($sec['sectionType'] ?? '')) !== 'TRAFFIC') {
                    continue;
                }
                $mag = (int) ($sec['magnitudeOfDelay'] ?? 0);
                $delaySecSec = (int) ($sec['delayInSeconds'] ?? 0);
                $cat = strtoupper((string) ($sec['simpleCategory'] ?? ''));
                $level = ($mag >= 3 || $delaySecSec >= 90)
                    ? 'heavy'
                    : (($mag >= 1 || $delaySecSec >= 15 || $cat === 'JAM' || $cat === 'ROAD_WORK') ? 'moderate' : 'light');
                $startIdx = (int) ($sec['startPointIndex'] ?? 0);
                $endIdx = (int) ($sec['endPointIndex'] ?? 0);
                if ($endIdx > $startIdx) {
                    $trafficSections[] = [
                        'start' => $startIdx,
                        'end' => $endIdx,
                        'level' => $level,
                        'delaySeconds' => $delaySecSec,
                        'category' => $cat !== '' ? $cat : 'JAM',
                        'magnitude' => $mag,
                    ];
                }
            }

            $routes[] = [
                'distanceKm' => round($lengthM / 1000, 2),
                'durationMin' => $durationMin,
                'trafficDelayMin' => max(0, (int) round($delaySec / 60)),
                'travelMode' => $mode,
                'polyline' => $points,
                'trafficSections' => $trafficSections,
                'steps' => $steps,
            ];
        }

        if ($routes !== []) {
            @file_put_contents($cacheFile, json_encode($routes, JSON_UNESCAPED_UNICODE));
        }

        Http::json([
            'ok' => true,
            'source' => 'tomtom',
            'routes' => $routes,
        ]);
    }

    /**
     * Registra o refuerza una ruta real recorrida por el conductor (algoritmo de aprendizaje).
     */
    public function learnRoute(): void
    {
        $body = Http::readJsonBody();
        $required = ['origin_lat', 'origin_lng', 'dest_lat', 'dest_lng'];
        foreach ($required as $f) {
            if (!isset($body[$f]) || !is_numeric($body[$f])) {
                Http::error("Campo requerido: {$f}", 422);
            }
        }

        $waypoints = is_array($body['waypoints'] ?? null) ? $body['waypoints'] : [];
        if (count($waypoints) < 1) {
            Http::error('Se requiere al menos 1 punto intermedio de la ruta recorrida.', 422);
        }

        $cleanWps = [];
        foreach (array_slice($waypoints, 0, 5) as $wp) {
            if (isset($wp['lat'], $wp['lng']) && is_numeric($wp['lat']) && is_numeric($wp['lng'])) {
                $cleanWps[] = [
                    'lat' => round((float) $wp['lat'], 6),
                    'lng' => round((float) $wp['lng'], 6),
                ];
            }
        }
        if ($cleanWps === []) {
            Http::error('Puntos intermedios inválidos.', 422);
        }

        $oLat = (float) $body['origin_lat'];
        $oLng = (float) $body['origin_lng'];
        $dLat = (float) $body['dest_lat'];
        $dLng = (float) $body['dest_lng'];
        $mid = $cleanWps[(int) floor(count($cleanWps) / 2)];
        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $email = null;
        }
        $distanceKm = isset($body['distance_km']) && is_numeric($body['distance_km']) ? (float) $body['distance_km'] : null;
        $durationMin = isset($body['duration_min']) && is_numeric($body['duration_min']) ? max(1, (int) $body['duration_min']) : null;

        // Buscar si ya existe esta misma ruta aprendida (~300 m en origen, destino y punto medio)
        $tolOD = 0.0030;
        $tolMid = 0.0035;
        $find = $this->db->prepare(
            'SELECT id, times_driven, avg_duration_min
             FROM learned_routes
             WHERE ABS(origin_lat - :oLat) <= :tolOD
               AND ABS(origin_lng - :oLng) <= :tolOD
               AND ABS(dest_lat - :dLat) <= :tolOD
               AND ABS(dest_lng - :dLng) <= :tolOD
               AND ABS(mid_lat - :mLat) <= :tolMid
               AND ABS(mid_lng - :mLng) <= :tolMid
               AND ((:email IS NULL AND email IS NULL) OR email = :email)
             ORDER BY times_driven DESC
             LIMIT 1'
        );
        $find->execute([
            ':oLat' => $oLat,
            ':oLng' => $oLng,
            ':dLat' => $dLat,
            ':dLng' => $dLng,
            ':mLat' => $mid['lat'],
            ':mLng' => $mid['lng'],
            ':tolOD' => $tolOD,
            ':tolMid' => $tolMid,
            ':email' => $email,
        ]);
        $existing = $find->fetch();

        $wpJson = json_encode($cleanWps, JSON_UNESCAPED_SLASHES) ?: '[]';

        if ($existing) {
            $nextCount = ((int) $existing['times_driven']) + 1;
            $prevAvg = (int) ($existing['avg_duration_min'] ?? ($durationMin ?? 0));
            $newAvg = $durationMin !== null && $prevAvg > 0
                ? (int) round(($prevAvg * ($nextCount - 1) + $durationMin) / $nextCount)
                : ($durationMin ?? $prevAvg);

            $upd = $this->db->prepare(
                'UPDATE learned_routes
                 SET times_driven = :cnt,
                     avg_duration_min = :avg_dur,
                     waypoints_json = :wps,
                     last_driven_at = NOW()
                 WHERE id = :id'
            );
            $upd->execute([
                ':cnt' => $nextCount,
                ':avg_dur' => $newAvg ?: null,
                ':wps' => $wpJson,
                ':id' => (int) $existing['id'],
            ]);

            Http::json([
                'ok' => true,
                'id' => (int) $existing['id'],
                'times_driven' => $nextCount,
                'message' => "Ruta reforzada ({$nextCount} viajes registrados).",
            ]);
        }

        $ins = $this->db->prepare(
            'INSERT INTO learned_routes (email, origin_lat, origin_lng, dest_lat, dest_lng, mid_lat, mid_lng, waypoints_json, distance_km, avg_duration_min, times_driven)
             VALUES (:email, :oLat, :oLng, :dLat, :dLng, :mLat, :mLng, :wps, :dist, :dur, 1)'
        );
        $ins->execute([
            ':email' => $email,
            ':oLat' => $oLat,
            ':oLng' => $oLng,
            ':dLat' => $dLat,
            ':dLng' => $dLng,
            ':mLat' => $mid['lat'],
            ':mLng' => $mid['lng'],
            ':wps' => $wpJson,
            ':dist' => $distanceKm,
            ':dur' => $durationMin,
        ]);

        Http::json([
            'ok' => true,
            'id' => (int) $this->db->lastInsertId(),
            'times_driven' => 1,
            'message' => 'Nueva ruta habitual aprendida.',
        ], 201);
    }

    /**
     * Devuelve las rutas aprendidas que coinciden con el origen y destino solicitados.
     */
    public function getLearnedRoutes(): void
    {
        $oLat = $_GET['originLat'] ?? null;
        $oLng = $_GET['originLng'] ?? null;
        $dLat = $_GET['destLat'] ?? null;
        $dLng = $_GET['destLng'] ?? null;
        $email = isset($_GET['email']) ? mb_strtolower(trim((string) $_GET['email'])) : '';

        if (!is_numeric($oLat) || !is_numeric($oLng) || !is_numeric($dLat) || !is_numeric($dLng)) {
            Http::json(['ok' => true, 'data' => []]);
        }

        $tolOD = 0.0035; // ~380 m alrededor de origen y destino
        $stmt = $this->db->prepare(
            'SELECT id, email, waypoints_json, distance_km, avg_duration_min, times_driven, last_driven_at
             FROM learned_routes
             WHERE ABS(origin_lat - :oLat) <= :tol
               AND ABS(origin_lng - :oLng) <= :tol
               AND ABS(dest_lat - :dLat) <= :tol
               AND ABS(dest_lng - :dLng) <= :tol
             ORDER BY (CASE WHEN :email <> "" AND email = :email THEN 1 ELSE 0 END) DESC,
                      times_driven DESC,
                      last_driven_at DESC
             LIMIT 3'
        );
        $stmt->execute([
            ':oLat' => (float) $oLat,
            ':oLng' => (float) $oLng,
            ':dLat' => (float) $dLat,
            ':dLng' => (float) $dLng,
            ':tol' => $tolOD,
            ':email' => $email,
        ]);

        $items = [];
        foreach ($stmt->fetchAll() as $row) {
            $wps = json_decode((string) $row['waypoints_json'], true);
            if (!is_array($wps) || $wps === []) {
                continue;
            }
            $items[] = [
                'id' => (int) $row['id'],
                'is_personal' => $email !== '' && $row['email'] === $email,
                'waypoints' => $wps,
                'distance_km' => $row['distance_km'] !== null ? (float) $row['distance_km'] : null,
                'avg_duration_min' => $row['avg_duration_min'] !== null ? (int) $row['avg_duration_min'] : null,
                'times_driven' => (int) $row['times_driven'],
            ];
        }

        Http::json(['ok' => true, 'data' => $items]);
    }
}
