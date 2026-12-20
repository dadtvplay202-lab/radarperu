<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Config\Env;
use RadarPeru\Helpers\Http;
use RadarPeru\Services\Traffic\TrafficProviderInterface;

/**
 * Endpoints de tráfico en vivo (Comunitario / TomTom futuro).
 */
final class TrafficController
{
    public function __construct(
        private PDO $db,
        private TrafficProviderInterface $trafficService
    ) {
        $this->ensureVoteColumns();
    }

    private function ensureVoteColumns(): void
    {
        try {
            $cols = $this->db->query('SHOW COLUMNS FROM traffic_reports')->fetchAll(PDO::FETCH_COLUMN);
            if (!in_array('confirmations', $cols, true)) {
                $this->db->exec('ALTER TABLE traffic_reports ADD COLUMN confirmations INT UNSIGNED NOT NULL DEFAULT 1 AFTER description');
            }
            if (!in_array('reports_against', $cols, true)) {
                $this->db->exec('ALTER TABLE traffic_reports ADD COLUMN reports_against INT UNSIGNED NOT NULL DEFAULT 0 AFTER confirmations');
            }
            $catCol = $this->db->query("SHOW COLUMNS FROM traffic_reports LIKE 'category'")->fetch();
            $catDef = (string) ($catCol['Type'] ?? '');
            if ($catDef !== '' && !str_contains($catDef, "'flooded_street'")) {
                $this->db->exec(
                    "ALTER TABLE traffic_reports MODIFY COLUMN category ENUM('congestion','accident','broken_vehicle','road_closed','construction','detour','weather','flooded_street') NOT NULL DEFAULT 'congestion'"
                );
            }
        } catch (\Throwable $e) {
            // Si falta permiso ALTER, las columnas deben agregarse vía schema.sql
        }
    }

    public function status(): void
    {
        Http::json([
            'ok' => true,
            'provider' => $this->trafficService->getProviderName(),
            'configured' => $this->trafficService->isConfigured(),
            'tomtom_ready' => true,
        ]);
    }

    public function incidents(): void
    {
        // Por defecto cubre todo el Perú si no se envía bbox
        $minLat = isset($_GET['minLat']) ? (float) $_GET['minLat'] : -18.5;
        $minLng = isset($_GET['minLng']) ? (float) $_GET['minLng'] : -81.5;
        $maxLat = isset($_GET['maxLat']) ? (float) $_GET['maxLat'] : 0.5;
        $maxLng = isset($_GET['maxLng']) ? (float) $_GET['maxLng'] : -68.5;

        $incidents = $this->trafficService->getIncidentsInBounds($minLat, $minLng, $maxLat, $maxLng);

        Http::json([
            'ok' => true,
            'provider' => $this->trafficService->getProviderName(),
            'live_tomtom' => $this->trafficService->getProviderName() === 'tomtom' && $this->trafficService->isConfigured(),
            'data' => $incidents,
        ]);
    }

    public function flow(): void
    {
        $lat = isset($_GET['lat']) ? (float) $_GET['lat'] : -12.046374;
        $lng = isset($_GET['lng']) ? (float) $_GET['lng'] : -77.042793;

        $flow = $this->trafficService->getFlowSegment($lat, $lng);

        Http::json([
            'ok' => true,
            'data' => $flow,
        ]);
    }

    public function reportIncident(): void
    {
        $body = Http::readJsonBody();
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;
        $description = trim((string) ($body['description'] ?? ''));

        if (!is_numeric($lat) || !is_numeric($lng) || $description === '') {
            Http::error('Campos requeridos: latitude, longitude y description.', 422);
        }

        $allowedCategories = [
            'congestion',
            'accident',
            'broken_vehicle',
            'road_closed',
            'construction',
            'detour',
            'weather',
            'flooded_street',
        ];
        $allowedSeverities = ['low', 'moderate', 'high', 'critical'];

        $category = in_array($body['category'] ?? '', $allowedCategories, true) ? $body['category'] : 'congestion';
        $severity = in_array($body['severity'] ?? '', $allowedSeverities, true) ? $body['severity'] : 'moderate';

        $userEmail = trim((string) ($_SERVER['HTTP_X_USER_EMAIL'] ?? $body['user_email'] ?? ''));
        $deviceId = mb_substr(trim((string) ($_SERVER['HTTP_X_DEVICE_ID'] ?? $body['device_id'] ?? '')), 0, 64) ?: null;
        $planInfo = CollaboratorsController::getUserPlanInfo($this->db, $userEmail !== '' ? $userEmail : null);
        if ($planInfo['submissions_suspended']) {
            Http::error('Tus aportes están temporalmente suspendidos por el administrador.', 403);
        }

        $isPremium = $planInfo['plan_tier'] === 'premium';
        $roadName = trim((string) ($body['road_name'] ?? '')) ?: null;
        $newId = null;

        if ($isPremium) {
            $durationSql = in_array($category, ['road_closed', 'construction', 'detour'], true)
                ? 'DATE_ADD(NOW(), INTERVAL 30 DAY)'
                : ($category === 'flooded_street'
                    ? 'DATE_ADD(NOW(), INTERVAL 12 HOUR)'
                    : 'DATE_ADD(NOW(), INTERVAL 3 HOUR)');

            $stmt = $this->db->prepare(
                "INSERT INTO traffic_reports (source, category, severity, latitude, longitude, road_name, delay_seconds, description, expires_at)
                 VALUES (\"community\", :category, :severity, :lat, :lng, :road_name, :delay_seconds, :description, {$durationSql})"
            );

            $stmt->execute([
                ':category' => $category,
                ':severity' => $severity,
                ':lat' => (float) $lat,
                ':lng' => (float) $lng,
                ':road_name' => $roadName,
                ':delay_seconds' => max(0, (int) ($body['delay_seconds'] ?? 300)),
                ':description' => mb_substr($description, 0, 255),
            ]);
            $newId = (int) $this->db->lastInsertId();
        }

        $contributionCode = CollaboratorsController::logContribution($this->db, [
            'user_email' => $planInfo['email'],
            'device_id' => $deviceId,
            'user_plan' => $planInfo['plan_tier'],
            'target_type' => 'traffic',
            'item_type' => $category,
            'target_id' => $newId,
            'title' => $roadName ?: mb_substr($description, 0, 120),
            'description' => $description,
            'latitude' => (float) $lat,
            'longitude' => (float) $lng,
            'status' => $isPremium ? 'approved' : 'pending',
            'auto_published' => $isPremium,
        ]);

        Http::json([
            'ok' => true,
            'auto_published' => $isPremium,
            'contribution_code' => $contributionCode,
            'message' => $isPremium
                ? 'Incidente de tráfico publicado automáticamente (Plan Premium).'
                : 'Reporte enviado a revisión del administrador (Plan Gratis).',
            'id' => $newId,
        ], 201);
    }

    public function confirmIncident(int $id): void
    {
        $stmt = $this->db->prepare(
            'UPDATE traffic_reports
             SET confirmations = confirmations + 1,
                 reports_against = 0,
                 expires_at = CASE
                     WHEN category IN ("road_closed", "construction", "detour") THEN DATE_ADD(NOW(), INTERVAL 30 DAY)
                     ELSE DATE_ADD(NOW(), INTERVAL 3 HOUR)
                 END
             WHERE id = :id AND source = "community"'
        );
        $stmt->execute([':id' => $id]);

        if ($stmt->rowCount() === 0) {
            Http::error('Incidente no encontrado.', 404);
        }

        Http::json([
            'ok' => true,
            'message' => 'Confirmado: se renovó la vigencia por 30 días más.',
        ]);
    }

    /**
     * Reubica un incidente de tráfico comunitario (solo usuarios autorizados con can_move_radars).
     */
    public function updateIncidentLocation(int $id): void
    {
        $email = mb_strtolower(trim((string) ($_SERVER['HTTP_X_USER_EMAIL'] ?? '')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::error('Debes vincular tu correo Gmail autorizado para mover puntos en el mapa.', 403);
        }
        $perm = $this->db->prepare('SELECT can_move_radars FROM user_sync_profiles WHERE email = :email LIMIT 1');
        $perm->execute([':email' => $email]);
        if ((int) $perm->fetchColumn() !== 1) {
            Http::error('Tu cuenta Gmail no tiene permiso para mover puntos. Solicítalo al administrador.', 403);
        }

        $body = Http::readJsonBody();
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;
        if (!is_numeric($lat) || !is_numeric($lng) || abs((float) $lat) > 90 || abs((float) $lng) > 180) {
            Http::error('Coordenadas requeridas: latitude y longitude.', 422);
        }

        $stmt = $this->db->prepare(
            'UPDATE traffic_reports SET latitude = :lat, longitude = :lng WHERE id = :id AND source = "community"'
        );
        $stmt->execute([
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':id' => $id,
        ]);

        if ($stmt->rowCount() === 0) {
            $check = $this->db->prepare('SELECT id FROM traffic_reports WHERE id = :id AND source = "community"');
            $check->execute([':id' => $id]);
            if (!$check->fetch()) {
                Http::error('Incidente comunitario no encontrado.', 404);
            }
        }

        Http::json([
            'ok' => true,
            'message' => 'Ubicación de la alerta actualizada en MySQL.',
            'data' => [
                'id' => $id,
                'latitude' => (float) $lat,
                'longitude' => (float) $lng,
            ],
        ]);
    }

    public function clearIncident(int $id): void
    {
        $sel = $this->db->prepare('SELECT category, reports_against FROM traffic_reports WHERE id = :id AND source = "community" LIMIT 1');
        $sel->execute([':id' => $id]);
        $row = $sel->fetch();

        if (!$row) {
            Http::error('Incidente no encontrado o ya despejado.', 404);
        }

        $isLongTerm = in_array($row['category'], ['road_closed', 'construction', 'detour'], true);
        $nextReports = ((int) ($row['reports_against'] ?? 0)) + 1;
        $shouldRemove = !$isLongTerm || $nextReports >= 3;

        $stmt = $this->db->prepare(
            $shouldRemove
                ? 'UPDATE traffic_reports SET reports_against = :rep, expires_at = NOW() WHERE id = :id'
                : 'UPDATE traffic_reports SET reports_against = :rep WHERE id = :id'
        );
        $stmt->execute([':rep' => $nextReports, ':id' => $id]);

        Http::json([
            'ok' => true,
            'removed' => $shouldRemove,
            'reports_against' => $nextReports,
            'message' => $shouldRemove
                ? 'Incidente retirado del mapa.'
                : "Reporte registrado ({$nextReports}/3 para retirar).",
        ]);
    }

    public function searchPlaces(): void
    {
        $q = trim((string) ($_GET['q'] ?? ''));
        if (mb_strlen($q) < 3) {
            Http::json(['ok' => true, 'source' => 'none', 'data' => []]);
        }

        $apiKey = trim((string) Env::get('TOMTOM_API_KEY', ''));
        if ($apiKey === '') {
            Http::json(['ok' => true, 'source' => 'none', 'data' => []]);
        }

        $lat = isset($_GET['lat']) && is_numeric($_GET['lat']) ? (float) $_GET['lat'] : -12.046374;
        $lng = isset($_GET['lng']) && is_numeric($_GET['lng']) ? (float) $_GET['lng'] : -77.042793;

        // Caché de 24 h por búsqueda y zona para cuidar la cuota diaria de TomTom (autocompletado)
        $cacheFile = sys_get_temp_dir() . '/radarperu_geo_'
            . md5(mb_strtolower($q) . '|' . round($lat, 2) . '|' . round($lng, 2)) . '.json';
        if (is_file($cacheFile) && (time() - (int) filemtime($cacheFile)) < 86400) {
            $cached = json_decode((string) @file_get_contents($cacheFile), true);
            if (is_array($cached)) {
                Http::json(['ok' => true, 'source' => 'tomtom-cache', 'data' => $cached]);
            }
        }

        $url = 'https://api.tomtom.com/search/2/search/' . rawurlencode($q) . '.json?' . http_build_query([
            'countrySet' => 'PE',
            'limit' => '6',
            'language' => 'es-ES',
            'typeahead' => 'true',
            'idxSet' => 'POI,PAD,Addr,Str,Geo',
            'lat' => $lat,
            'lon' => $lng,
            'key' => $apiKey,
        ]);

        $raw = null;
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 6,
                CURLOPT_SSL_VERIFYPEER => true,
            ]);
            $res = curl_exec($ch);
            $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if ($res !== false && $code >= 200 && $code < 300) {
                $raw = $res;
            }
        } else {
            $ctx = stream_context_create(['http' => ['timeout' => 6]]);
            $res = @file_get_contents($url, false, $ctx);
            if ($res !== false) {
                $raw = $res;
            }
        }

        if ($raw === null) {
            Http::json(['ok' => true, 'source' => 'none', 'data' => []]);
        }

        $decoded = json_decode($raw, true);
        $items = [];
        foreach ($decoded['results'] ?? [] as $idx => $r) {
            $pos = $r['position'] ?? null;
            if (!isset($pos['lat'], $pos['lon'])) {
                continue;
            }
            $poiName = $r['poi']['name'] ?? '';
            $addr = $r['address']['freeformAddress'] ?? '';
            $label = $poiName !== '' && $addr !== '' ? "{$poiName} — {$addr}" : ($addr ?: $poiName ?: $q);
            $items[] = [
                'id' => 'tt-' . ($r['id'] ?? $idx),
                'label' => $label,
                'lat' => (float) $pos['lat'],
                'lng' => (float) $pos['lon'],
            ];
        }

        if ($items !== []) {
            @file_put_contents($cacheFile, json_encode($items, JSON_UNESCAPED_UNICODE));
        }

        Http::json([
            'ok' => true,
            'source' => 'tomtom',
            'data' => $items,
        ]);
    }

    /**
     * Proxy seguro de teselas de flujo vehicular en vivo de TomTom (verde/ámbar/rojo en todas las vías).
     */
    public function flowTile(int $z, int $x, int $y): void
    {
        $apiKey = trim((string) Env::get('TOMTOM_API_KEY', ''));
        if ($apiKey === '' || $z < 5 || $z > 19) {
            http_response_code(204);
            exit;
        }

        // Estilo relative-delay: muestra SOLO tráfico lento (ámbar/amarillo) y congestión (rojo), sin líneas verdes.
        $thickness = $z <= 11 ? 3 : ($z === 12 ? 4 : ($z === 13 ? 5 : ($z === 14 ? 7 : 8)));

        $url = sprintf(
            'https://api.tomtom.com/traffic/map/4/tile/flow/relative-delay/%d/%d/%d.png?tileSize=512&thickness=%d&key=%s',
            $z,
            $x,
            $y,
            $thickness,
            rawurlencode($apiKey)
        );

        $png = null;
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 5,
                CURLOPT_SSL_VERIFYPEER => true,
            ]);
            $res = curl_exec($ch);
            $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if ($res !== false && $code === 200) {
                $png = $res;
            }
        } else {
            $ctx = stream_context_create(['http' => ['timeout' => 5]]);
            $res = @file_get_contents($url, false, $ctx);
            if ($res !== false) {
                $png = $res;
            }
        }

        if ($png === null) {
            http_response_code(204);
            exit;
        }

        header('Access-Control-Allow-Origin: *');
        header('Content-Type: image/png');
        header('Cache-Control: public, max-age=120');
        echo $png;
        exit;
    }

    /**
     * Resuelve enlaces compartidos de Google Maps y Waze (incluyendo enlaces cortos
     * maps.app.goo.gl, goo.gl/maps, waze.com/ul, ul.waze.com) y extrae lat/lng + nombre.
     */
    public function resolveMapLink(): void
    {
        $raw = trim((string) ($_GET['url'] ?? $_GET['text'] ?? ''));
        if ($raw === '') {
            Http::error('Enlace de mapa requerido.', 422);
        }

        // Extraer primera URL http(s) si viene pegado con texto de WhatsApp
        if (preg_match('#https?://[^\s<>"]+#i', $raw, $m) === 1) {
            $url = rtrim($m[0], '.,;)');
        } else {
            $url = $raw;
        }

        $parsed = parse_url($url);
        $scheme = strtolower((string) ($parsed['scheme'] ?? ''));
        $host = strtolower((string) ($parsed['host'] ?? ''));
        $allowedHosts = [
            'maps.app.goo.gl',
            'goo.gl',
            'maps.google.com',
            'www.google.com',
            'google.com',
            'www.google.com.pe',
            'google.com.pe',
            'waze.com',
            'www.waze.com',
            'ul.waze.com',
            'maps.apple.com',
        ];
        if (!in_array($scheme, ['http', 'https'], true) || !in_array($host, $allowedHosts, true)) {
            Http::error('Solo se permiten enlaces de Google Maps o Waze.', 422);
        }

        $provider = str_contains($host, 'waze') ? 'waze' : 'google_maps';

        // 1. Intentar extraer coordenadas directamente de la URL recibida
        $direct = $this->extractCoordsFromMapText($url);
        if ($direct !== null) {
            Http::json([
                'ok' => true,
                'lat' => $direct['lat'],
                'lng' => $direct['lng'],
                'label' => $direct['label'] ?: ($provider === 'waze' ? 'Ubicación de Waze' : 'Ubicación de Google Maps'),
                'provider' => $provider,
                'resolved_url' => $url,
            ]);
        }

        // 2. Seguir redirecciones de enlaces cortos (maps.app.goo.gl, waze.com/ul/h...)
        $effectiveUrl = $url;
        $body = '';
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_MAXREDIRS => 6,
                CURLOPT_TIMEOUT => 7,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_USERAGENT => 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
                CURLOPT_HTTPHEADER => ['Accept-Language: es-PE,es;q=0.9'],
            ]);
            $res = curl_exec($ch);
            $eff = curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
            curl_close($ch);
            if (is_string($eff) && $eff !== '') {
                $effectiveUrl = $eff;
            }
            if (is_string($res)) {
                $body = substr($res, 0, 200000);
            }
        } else {
            $ctx = stream_context_create([
                'http' => [
                    'timeout' => 7,
                    'follow_location' => 1,
                    'max_redirects' => 6,
                    'header' => "User-Agent: Mozilla/5.0\r\nAccept-Language: es-PE,es;q=0.9\r\n",
                ],
            ]);
            $res = @file_get_contents($url, false, $ctx);
            if (is_string($res)) {
                $body = substr($res, 0, 200000);
            }
        }

        $fromFinal = $this->extractCoordsFromMapText($effectiveUrl);
        if ($fromFinal === null && $body !== '') {
            $fromFinal = $this->extractCoordsFromMapText($body);
        }

        if ($fromFinal === null) {
            Http::error('No se encontraron coordenadas en ese enlace. Prueba copiando el enlace completo o la ubicación exacta.', 404, [
                'resolved_url' => $effectiveUrl,
            ]);
        }

        $label = $fromFinal['label'];
        if ($label === '' && $body !== '') {
            if (preg_match('/<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']/i', $body, $tm) === 1) {
                $label = trim(html_entity_decode($tm[1], ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            } elseif (preg_match('/<title[^>]*>([^<]+)<\/title>/i', $body, $tm) === 1) {
                $label = trim(html_entity_decode($tm[1], ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            }
            $label = preg_replace('/\s*[-–|·]\s*(Google Maps|Waze).*$/i', '', $label);
            $label = trim((string) $label);
            if (in_array(strtolower($label), ['google maps', 'waze', 'drive there with waze', ''], true)) {
                $label = '';
            }
        }

        Http::json([
            'ok' => true,
            'lat' => $fromFinal['lat'],
            'lng' => $fromFinal['lng'],
            'label' => $label !== '' ? mb_substr($label, 0, 140) : ($provider === 'waze' ? 'Ubicación de Waze' : 'Ubicación de Google Maps'),
            'provider' => $provider,
            'resolved_url' => $effectiveUrl,
        ]);
    }

    private function extractCoordsFromMapText(string $text): ?array
    {
        $decoded = urldecode($text);
        $label = '';
        if (preg_match('#/maps/place/([^/@?]+)#i', $decoded, $lm) === 1) {
            $label = trim(str_replace('+', ' ', $lm[1]));
        }

        $patterns = [
            '/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/',
            '/@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/',
            '/[?&](?:q|query|ll|destination|daddr|center)=(?:loc:)?(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/i',
            '/to=ll\.(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/i',
            '/"latLng"\s*:\s*\{\s*"lat"\s*:\s*(-?\d{1,2}\.\d{3,})\s*,\s*"lng"\s*:\s*(-?\d{1,3}\.\d{3,})/i',
            '/"lat"\s*:\s*(-?\d{1,2}\.\d{3,})\s*,\s*"(?:lng|lon)"\s*:\s*(-?\d{1,3}\.\d{3,})/i',
        ];

        foreach ($patterns as $pat) {
            if (preg_match($pat, $decoded, $m) === 1) {
                $lat = (float) $m[1];
                $lng = (float) $m[2];
                if ($lat >= -90 && $lat <= 90 && $lng >= -180 && $lng <= 180 && !($lat == 0.0 && $lng == 0.0)) {
                    return ['lat' => $lat, 'lng' => $lng, 'label' => $label];
                }
            }
        }
        return null;
    }
}
