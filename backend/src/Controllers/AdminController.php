<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Config\Env;
use RadarPeru\Helpers\Http;
use RadarPeru\Services\VoiceReportReview;

/**
 * Panel Admin y telemetría de dispositivos activos (celulares, tablets, PC),
 * cuentas Gmail conectadas y permisos otorgados.
 */
final class AdminController
{
    public function __construct(private PDO $db)
    {
        $this->ensureTable();
    }

    private function ensureTable(): void
    {
        try {
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS device_sessions (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    device_id VARCHAR(64) NOT NULL UNIQUE,
                    email VARCHAR(150) NULL,
                    device_type ENUM("mobile", "tablet", "desktop") NOT NULL DEFAULT "mobile",
                    platform VARCHAR(80) NULL,
                    user_agent VARCHAR(255) NULL,
                    perm_gps VARCHAR(20) NOT NULL DEFAULT "prompt",
                    perm_camera VARCHAR(20) NOT NULL DEFAULT "prompt",
                    perm_audio VARCHAR(20) NOT NULL DEFAULT "prompt",
                    gps_active TINYINT(1) NOT NULL DEFAULT 0,
                    latitude DECIMAL(10, 7) NULL,
                    longitude DECIMAL(10, 7) NULL,
                    speed_kmh SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_device_last_seen (last_seen_at),
                    INDEX idx_device_email (email)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS gps_track_points (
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
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS voice_reports (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    device_id VARCHAR(64) NULL,
                    email VARCHAR(150) NULL,
                    latitude DECIMAL(10, 7) NOT NULL,
                    longitude DECIMAL(10, 7) NOT NULL,
                    speed_kmh SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    heading SMALLINT UNSIGNED NULL,
                    suggested_type VARCHAR(40) NOT NULL DEFAULT "speed_camera",
                    suggested_speed_limit SMALLINT UNSIGNED NULL,
                    transcript TEXT NULL,
                    audio_url VARCHAR(255) NULL,
                    status ENUM("pending", "approved", "rejected") NOT NULL DEFAULT "pending",
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_voice_status_created (status, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS trip_ratings (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    device_id VARCHAR(64) NULL,
                    email VARCHAR(150) NULL,
                    rating TINYINT UNSIGNED NOT NULL,
                    comment VARCHAR(255) NULL,
                    destination_label VARCHAR(180) NULL,
                    distance_km DECIMAL(6, 2) NULL,
                    travel_mode VARCHAR(20) NOT NULL DEFAULT "car",
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_ratings_created (created_at),
                    INDEX idx_ratings_score (rating)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
        } catch (\Throwable $e) {
            // Si falta permiso CREATE, la tabla debe existir vía schema.sql
        }
    }

    public function recordTelemetry(): void
    {
        $body = Http::readJsonBody();
        $deviceId = trim((string) ($body['device_id'] ?? ''));
        if ($deviceId === '' || mb_strlen($deviceId) < 6) {
            Http::error('device_id requerido.', 422);
        }

        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $email = null;
        }

        $allowedTypes = ['mobile', 'tablet', 'desktop'];
        $deviceType = in_array($body['device_type'] ?? '', $allowedTypes, true)
            ? $body['device_type']
            : 'mobile';

        $allowedPerm = ['granted', 'denied', 'prompt', 'unsupported'];
        $permGps = in_array($body['perm_gps'] ?? '', $allowedPerm, true) ? $body['perm_gps'] : 'prompt';
        $permCamera = in_array($body['perm_camera'] ?? '', $allowedPerm, true) ? $body['perm_camera'] : 'prompt';
        $permAudio = in_array($body['perm_audio'] ?? '', $allowedPerm, true) ? $body['perm_audio'] : 'prompt';

        $gpsActive = !empty($body['gps_active']) ? 1 : 0;
        $lat = isset($body['latitude']) && is_numeric($body['latitude']) ? (float) $body['latitude'] : null;
        $lng = isset($body['longitude']) && is_numeric($body['longitude']) ? (float) $body['longitude'] : null;
        $speedKmh = isset($body['speed_kmh']) && is_numeric($body['speed_kmh'])
            ? max(0, min(300, (int) $body['speed_kmh']))
            : 0;

        $platform = mb_substr(trim((string) ($body['platform'] ?? '')), 0, 80) ?: null;
        $userAgent = mb_substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255) ?: null;

        $stmt = $this->db->prepare(
            'INSERT INTO device_sessions (
                device_id, email, device_type, platform, user_agent,
                perm_gps, perm_camera, perm_audio,
                gps_active, latitude, longitude, speed_kmh, last_seen_at
             ) VALUES (
                :device_id, :email, :device_type, :platform, :user_agent,
                :perm_gps, :perm_camera, :perm_audio,
                :gps_active, :lat, :lng, :speed_kmh, NOW()
             )
             ON DUPLICATE KEY UPDATE
                email = VALUES(email),
                device_type = VALUES(device_type),
                platform = COALESCE(VALUES(platform), platform),
                user_agent = COALESCE(VALUES(user_agent), user_agent),
                perm_gps = VALUES(perm_gps),
                perm_camera = VALUES(perm_camera),
                perm_audio = VALUES(perm_audio),
                gps_active = VALUES(gps_active),
                latitude = COALESCE(VALUES(latitude), latitude),
                longitude = COALESCE(VALUES(longitude), longitude),
                speed_kmh = VALUES(speed_kmh),
                last_seen_at = NOW()'
        );

        $stmt->execute([
            ':device_id' => mb_substr($deviceId, 0, 64),
            ':email' => $email !== null ? mb_substr($email, 0, 150) : null,
            ':device_type' => $deviceType,
            ':platform' => $platform,
            ':user_agent' => $userAgent,
            ':perm_gps' => $permGps,
            ':perm_camera' => $permCamera,
            ':perm_audio' => $permAudio,
            ':gps_active' => $gpsActive,
            ':lat' => $lat,
            ':lng' => $lng,
            ':speed_kmh' => $speedKmh,
        ]);

        // Si el GPS está activo y hay coordenadas precisas, guardar punto para aprendizaje de rutas
        if ($gpsActive === 1 && $lat !== null && $lng !== null) {
            $accuracy = isset($body['accuracy']) && is_numeric($body['accuracy'])
                ? (int) $body['accuracy']
                : null;
            $heading = isset($body['heading']) && is_numeric($body['heading'])
                ? (((int) $body['heading']) % 360 + 360) % 360
                : null;

            if ($accuracy === null || $accuracy <= 45) {
                $this->insertTrackPointIfNew(
                    mb_substr($deviceId, 0, 64),
                    $email !== null ? mb_substr($email, 0, 150) : null,
                    $lat,
                    $lng,
                    $speedKmh,
                    $heading,
                    $accuracy
                );
            }
        }

        Http::json(['ok' => true]);
    }

    private function insertTrackPointIfNew(
        string $deviceId,
        ?string $email,
        float $lat,
        float $lng,
        int $speedKmh,
        ?int $heading,
        ?int $accuracy
    ): void {
        try {
            $lastStmt = $this->db->prepare(
                'SELECT latitude, longitude, TIMESTAMPDIFF(SECOND, recorded_at, NOW()) AS secs
                 FROM gps_track_points
                 WHERE device_id = :device_id
                 ORDER BY id DESC
                 LIMIT 1'
            );
            $lastStmt->execute([':device_id' => $deviceId]);
            $last = $lastStmt->fetch();

            if ($last) {
                $secs = (int) ($last['secs'] ?? 999);
                $dLat = abs((float) $last['latitude'] - $lat);
                $dLng = abs((float) $last['longitude'] - $lng);
                // Evitar duplicados si no pasaron 8s o no se movió ~20m
                if ($secs < 8 || ($dLat < 0.00018 && $dLng < 0.00018 && $secs < 30)) {
                    return;
                }
            }

            $ins = $this->db->prepare(
                'INSERT INTO gps_track_points (device_id, email, latitude, longitude, speed_kmh, heading, accuracy)
                 VALUES (:device_id, :email, :lat, :lng, :speed_kmh, :heading, :accuracy)'
            );
            $ins->execute([
                ':device_id' => $deviceId,
                ':email' => $email,
                ':lat' => $lat,
                ':lng' => $lng,
                ':speed_kmh' => $speedKmh,
                ':heading' => $heading,
                ':accuracy' => $accuracy,
            ]);
            $this->pruneOldTrackPointsIfDue();
        } catch (\Throwable $e) {
            // Silencioso para no bloquear telemetría principal
        }
    }

    /**
     * Purga automática diaria de trazas GPS crudas mayores a 35 días (en lotes seguros de 5,000 filas)
     * para evitar que gps_track_points crezca sin límite en MySQL/cPanel.
     * Las calles y velocidades aprendidas permanecen guardadas en learned_streets.
     */
    private function pruneOldTrackPointsIfDue(): void
    {
        $flagFile = sys_get_temp_dir() . '/radarperu_track_prune_' . date('Ymd') . '.flag';
        if (is_file($flagFile)) {
            return;
        }
        @file_put_contents($flagFile, (string) time());
        try {
            $this->db->exec(
                'DELETE FROM gps_track_points WHERE recorded_at < DATE_SUB(NOW(), INTERVAL 35 DAY) LIMIT 5000'
            );
        } catch (\Throwable $e) {
            // Silencioso
        }
    }

    public function learnedRoads(): void
    {
        try {
            $stmt = $this->db->query(
                'SELECT ROUND(latitude, 3) AS cell_lat,
                        ROUND(longitude, 3) AS cell_lng,
                        COUNT(*) AS hits,
                        ROUND(AVG(speed_kmh)) AS avg_speed_kmh
                 FROM gps_track_points
                 WHERE recorded_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                 GROUP BY ROUND(latitude, 3), ROUND(longitude, 3)
                 HAVING hits >= 2
                 ORDER BY hits DESC
                 LIMIT 400'
            );
            Http::json([
                'ok' => true,
                'cells' => $stmt->fetchAll(),
            ]);
        } catch (\Throwable $e) {
            Http::json(['ok' => true, 'cells' => []]);
        }
    }

    public function overview(): void
    {
        $expectedPin = (string) Env::get('ADMIN_PIN', 'radarperu2026');
        $providedPin = trim((string) ($_SERVER['HTTP_X_ADMIN_PIN'] ?? $_GET['pin'] ?? ''));

        if ($expectedPin === '' || !hash_equals($expectedPin, $providedPin)) {
            Http::error('PIN de administrador incorrecto.', 401);
        }

        // Dispositivos activos (últimos 5 min) y totales
        $devicesStmt = $this->db->query(
            'SELECT device_id, email, device_type, platform, user_agent,
                    perm_gps, perm_camera, perm_audio,
                    gps_active, latitude, longitude, speed_kmh, last_seen_at,
                    TIMESTAMPDIFF(SECOND, last_seen_at, NOW()) AS seconds_ago
             FROM device_sessions
             ORDER BY last_seen_at DESC
             LIMIT 100'
        );
        $devices = $devicesStmt->fetchAll();

        $activeCount = 0;
        $activeMobiles = 0;
        $gpsGranted = 0;
        $camGranted = 0;
        $audioGranted = 0;

        foreach ($devices as &$dev) {
            $isOnline = ((int) ($dev['seconds_ago'] ?? 9999)) <= 300;
            $dev['is_online'] = $isOnline;
            if ($isOnline) {
                $activeCount++;
                if ($dev['device_type'] === 'mobile') {
                    $activeMobiles++;
                }
            }
            if ($dev['perm_gps'] === 'granted') $gpsGranted++;
            if ($dev['perm_camera'] === 'granted') $camGranted++;
            if ($dev['perm_audio'] === 'granted') $audioGranted++;
        }
        unset($dev);

        // Usuarios con correo Gmail conectado
        $users = [];
        try {
            $col = $this->db->query("SHOW COLUMNS FROM user_sync_profiles LIKE 'can_move_radars'")->fetch();
            if (!$col) {
                $this->db->exec('ALTER TABLE user_sync_profiles ADD COLUMN can_move_radars TINYINT(1) NOT NULL DEFAULT 0 AFTER timeline_json');
            }
            $usersStmt = $this->db->query(
                'SELECT email, display_name, saved_places_json, can_move_radars, updated_at
                 FROM user_sync_profiles
                 ORDER BY updated_at DESC
                 LIMIT 100'
            );
            foreach ($usersStmt->fetchAll() as $row) {
                $places = json_decode((string) $row['saved_places_json'], true);
                $savedCount = 0;
                if (is_array($places)) {
                    foreach ($places as $p) {
                        if (isset($p['lat'], $p['lng']) && $p['lat'] !== null && $p['lng'] !== null) {
                            $savedCount++;
                        }
                    }
                }
                $users[] = [
                    'email' => $row['email'],
                    'display_name' => $row['display_name'],
                    'saved_places_count' => $savedCount,
                    'can_move_radars' => (bool) ($row['can_move_radars'] ?? false),
                    'updated_at' => $row['updated_at'],
                ];
            }
        } catch (\Throwable $e) {
            // Si aún no existe user_sync_profiles, devolver lista vacía
        }

        // Estadísticas de trazas aprendidas y puntos recientes para el mapa de /admin
        $trackStats = ['total_points' => 0, 'points_24h' => 0, 'unique_zones' => 0];
        $recentTracks = [];
        try {
            $statsRow = $this->db->query(
                'SELECT COUNT(*) AS total_points,
                        SUM(CASE WHEN recorded_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR) THEN 1 ELSE 0 END) AS points_24h,
                        COUNT(DISTINCT CONCAT(ROUND(latitude, 3), ",", ROUND(longitude, 3))) AS unique_zones
                 FROM gps_track_points'
            )->fetch();
            if ($statsRow) {
                $trackStats = [
                    'total_points' => (int) ($statsRow['total_points'] ?? 0),
                    'points_24h' => (int) ($statsRow['points_24h'] ?? 0),
                    'unique_zones' => (int) ($statsRow['unique_zones'] ?? 0),
                ];
            }

            $recentTracks = $this->db->query(
                'SELECT latitude, longitude, speed_kmh, recorded_at
                 FROM gps_track_points
                 ORDER BY id DESC
                 LIMIT 500'
            )->fetchAll();
        } catch (\Throwable $e) {
            // Ignorar si aún no hay tabla de trazas
        }

        $voiceReports = [];
        $pendingVoiceCount = 0;
        try {
            $vrStmt = $this->db->query(
                'SELECT id, device_id, email, latitude, longitude, speed_kmh, heading,
                        suggested_type, suggested_speed_limit, transcript, audio_url, status, created_at
                 FROM voice_reports
                 ORDER BY (CASE WHEN status = "pending" THEN 0 ELSE 1 END) ASC, id DESC
                 LIMIT 60'
            );
            $voiceReports = $vrStmt->fetchAll();
            foreach ($voiceReports as $vr) {
                if (($vr['status'] ?? '') === 'pending') {
                    $pendingVoiceCount++;
                }
            }
        } catch (\Throwable $e) {
            // Ignorar si aún no existe voice_reports
        }

        $tripRatings = [];
        $avgRating = 0.0;
        $totalRatings = 0;
        try {
            $rStats = $this->db->query(
                'SELECT COUNT(*) AS total, COALESCE(ROUND(AVG(rating), 2), 0) AS avg_rating FROM trip_ratings'
            )->fetch();
            if ($rStats) {
                $totalRatings = (int) ($rStats['total'] ?? 0);
                $avgRating = (float) ($rStats['avg_rating'] ?? 0);
            }
            $tripRatings = $this->db->query(
                'SELECT id, device_id, email, rating, comment, destination_label, distance_km, travel_mode, created_at
                 FROM trip_ratings
                 ORDER BY id DESC
                 LIMIT 50'
            )->fetchAll();
        } catch (\Throwable $e) {
            // Ignorar si aún no existe trip_ratings
        }

        // Calles aprendidas del mapa vial propio (learned_streets)
        $learnedStats = ['total' => 0, 'verified' => 0, 'pending' => 0, 'recheck' => 0];
        $learnedStreets = [];
        try {
            $lsRow = $this->db->query(
                'SELECT COUNT(*) AS total,
                        SUM(CASE WHEN validation_status = "verified" THEN 1 ELSE 0 END) AS verified,
                        SUM(CASE WHEN validation_status = "pending" THEN 1 ELSE 0 END) AS pending,
                        SUM(CASE WHEN validation_status = "needs_recheck" THEN 1 ELSE 0 END) AS recheck
                 FROM learned_streets'
            )->fetch();
            if ($lsRow) {
                $learnedStats = [
                    'total' => (int) ($lsRow['total'] ?? 0),
                    'verified' => (int) ($lsRow['verified'] ?? 0),
                    'pending' => (int) ($lsRow['pending'] ?? 0),
                    'recheck' => (int) ($lsRow['recheck'] ?? 0),
                ];
            }
            $learnedStreets = $this->db->query(
                'SELECT id, latitude, longitude, street_name, direction_label,
                        avg_speed_kmh, max_speed_kmh, validation_status,
                        unique_users_count, samples_count, last_seen_at
                 FROM learned_streets
                 ORDER BY last_seen_at DESC
                 LIMIT 600'
            )->fetchAll();
        } catch (\Throwable $e) {
            // Ignorar si aún no existe learned_streets
        }

        Http::json([
            'ok' => true,
            'summary' => [
                'active_devices' => $activeCount,
                'active_mobiles' => $activeMobiles,
                'total_devices' => count($devices),
                'connected_emails' => count($users),
                'perm_gps_granted' => $gpsGranted,
                'perm_camera_granted' => $camGranted,
                'perm_audio_granted' => $audioGranted,
                'total_track_points' => $trackStats['total_points'],
                'track_points_24h' => $trackStats['points_24h'],
                'unique_zones' => $trackStats['unique_zones'],
                'pending_voice_reports' => $pendingVoiceCount,
                'avg_rating' => $avgRating,
                'total_ratings' => $totalRatings,
                'learned_streets_total' => $learnedStats['total'],
                'learned_streets_verified' => $learnedStats['verified'],
                'learned_streets_pending' => $learnedStats['pending'],
                'learned_streets_recheck' => $learnedStats['recheck'],
            ],
            'devices' => $devices,
            'users' => $users,
            'recent_tracks' => $recentTracks,
            'learned_streets' => $learnedStreets,
            'voice_reports' => $voiceReports,
            'trip_ratings' => $tripRatings,
        ]);
    }

    private function assertAdminPin(): void
    {
        $expectedPin = (string) Env::get('ADMIN_PIN', 'radarperu2026');
        $providedPin = trim((string) ($_SERVER['HTTP_X_ADMIN_PIN'] ?? $_GET['pin'] ?? ''));
        if ($expectedPin === '' || !hash_equals($expectedPin, $providedPin)) {
            Http::error('PIN de administrador incorrecto.', 401);
        }
    }

    /**
     * Recibe un reporte de audio + coordenadas + transcripción desde el celular del conductor.
     */
    public function submitVoiceReport(): void
    {
        $lat = $_POST['latitude'] ?? null;
        $lng = $_POST['longitude'] ?? null;
        if (!is_numeric($lat) || !is_numeric($lng) || abs((float) $lat) > 90 || abs((float) $lng) > 180) {
            Http::error('Coordenadas GPS requeridas.', 422);
        }

        $file = $_FILES['audio'] ?? null;
        $uploadError = $file['error'] ?? UPLOAD_ERR_NO_FILE;
        if ($uploadError === UPLOAD_ERR_INI_SIZE || $uploadError === UPLOAD_ERR_FORM_SIZE || ($file['size'] ?? 0) > 6 * 1024 * 1024) {
            Http::error('El audio supera el tamaño máximo de carga.', 413);
        }
        if ($uploadError !== UPLOAD_ERR_OK || ($file['size'] ?? 0) <= 0) {
            Http::error('No se recibió una grabación de audio válida.', 422);
        }

        $ext = strtolower(pathinfo((string) $file['name'], PATHINFO_EXTENSION));
        if ($ext === 'mp4') {
            $ext = 'm4a';
        }
        if (!in_array($ext, ['webm', 'm4a', 'ogg', 'wav'], true)) {
            Http::error('Formato de audio no admitido.', 415);
        }

        $docRoot = rtrim((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''), '/\\');
        $basePublic = $docRoot !== '' && is_dir($docRoot) ? $docRoot : dirname(__DIR__, 2) . '/public';
        $uploadDir = $basePublic . '/uploads/voice';
        if (!is_dir($uploadDir) && !@mkdir($uploadDir, 0755, true) && !is_dir($uploadDir)) {
            Http::error('No se pudo preparar la carpeta de audios.', 500);
        }

        $filename = sprintf('voice_%d_%s.%s', time(), bin2hex(random_bytes(4)), $ext);
        $audioPath = $uploadDir . '/' . $filename;
        if (!@move_uploaded_file((string) $file['tmp_name'], $audioPath)) {
            Http::error('El servidor no pudo guardar la grabación.', 500);
        }
        $audioUrl = '/uploads/voice/' . $filename;

        $email = isset($_POST['email']) ? mb_strtolower(trim((string) $_POST['email'])) : null;
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $email = null;
        }
        $deviceId = mb_substr(trim((string) ($_POST['device_id'] ?? '')), 0, 64) ?: null;
        $transcript = trim((string) ($_POST['transcript'] ?? '')) ?: null;
        $suggestedType = mb_substr(trim((string) ($_POST['suggested_type'] ?? 'speed_camera')), 0, 40) ?: 'speed_camera';
        $suggestedSpeed = isset($_POST['suggested_speed_limit']) && is_numeric($_POST['suggested_speed_limit'])
            ? (int) $_POST['suggested_speed_limit']
            : null;
        $speedKmh = isset($_POST['speed_kmh']) && is_numeric($_POST['speed_kmh'])
            ? max(0, min(300, (int) $_POST['speed_kmh']))
            : 0;
        $heading = isset($_POST['heading']) && is_numeric($_POST['heading'])
            ? (((int) $_POST['heading']) % 360 + 360) % 360
            : null;

        $stmt = $this->db->prepare(
            'INSERT INTO voice_reports (
                device_id, email, latitude, longitude, speed_kmh, heading,
                suggested_type, suggested_speed_limit, transcript, audio_url, status
             ) VALUES (
                :device_id, :email, :lat, :lng, :speed_kmh, :heading,
                :suggested_type, :suggested_speed, :transcript, :audio_url, "pending"
             )'
        );
        $stmt->execute([
            ':device_id' => $deviceId,
            ':email' => $email,
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':speed_kmh' => $speedKmh,
            ':heading' => $heading,
            ':suggested_type' => $suggestedType,
            ':suggested_speed' => $suggestedSpeed,
            ':transcript' => $transcript,
            ':audio_url' => $audioUrl,
        ]);

        $id = (int) $this->db->lastInsertId();
        $accuracy = $_POST['gps_accuracy'] ?? null;
        if (is_numeric($accuracy) && (float) $accuracy > 0 && (float) $accuracy <= 40) {
            try {
                $gps = $this->db->prepare('INSERT INTO voice_report_gps (report_id, accuracy_meters) VALUES (?, ?)');
                $gps->execute([$id, (float) $accuracy]);
            } catch (\PDOException $error) {
                // El reporte queda disponible para revisión manual si no se pudo registrar el GPS.
            }
        }

        // Si el navegador no generó transcripción pero existe OPENAI_API_KEY, transcribir el audio al instante
        if ($transcript === null) {
            $openAiKey = trim((string) Env::get('OPENAI_API_KEY', ''));
            if ($openAiKey !== '') {
                $aiTranscript = VoiceReportReview::transcribeAudioWithOpenAI($audioPath, $openAiKey);
                if ($aiTranscript !== '') {
                    $transcript = $aiTranscript;
                }
            }
        }

        // Clasificar y publicar automáticamente si menciona un tipo de radar o incidente de tráfico
        $auto = $transcript !== null ? VoiceReportReview::analyzeForAutoPublish($transcript) : null;
        $autoPublished = false;

        if ($auto !== null) {
            try {
                $this->db->beginTransaction();

                if ($auto['target'] === 'traffic') {
                    $category = $auto['type'];
                    $severity = in_array($category, ['road_closed', 'accident', 'detour'], true) ? 'high' : 'moderate';
                    $durationSql = in_array($category, ['road_closed', 'construction', 'detour'], true)
                        ? 'DATE_ADD(NOW(), INTERVAL 30 DAY)'
                        : 'DATE_ADD(NOW(), INTERVAL 3 HOUR)';
                    $ins = $this->db->prepare(
                        "INSERT INTO traffic_reports (source, category, severity, latitude, longitude, road_name, delay_seconds, description, expires_at)
                         VALUES ('community', :cat, :sev, :lat, :lng, NULL, 300, :desc, {$durationSql})"
                    );
                    $ins->execute([
                        ':cat' => $category,
                        ':sev' => $severity,
                        ':lat' => (float) $lat,
                        ':lng' => (float) $lng,
                        ':desc' => mb_substr($auto['description'], 0, 255),
                    ]);
                } else {
                    $finalSpeed = $auto['speed_limit_kmh'] ?? $suggestedSpeed;
                    $ins = $this->db->prepare(
                        "INSERT INTO radars (title, type, latitude, longitude, speed_limit_kmh, direction_deg, department, description, status, verification_status, confirmations, last_seen_at)
                         VALUES (:title, :type, :lat, :lng, :speed_limit, :dir, 'Lima', :desc, 'active', 'pending', 1, NOW())"
                    );
                    $ins->execute([
                        ':title' => mb_substr($auto['label'], 0, 140),
                        ':type' => $auto['type'],
                        ':lat' => (float) $lat,
                        ':lng' => (float) $lng,
                        ':speed_limit' => $finalSpeed,
                        ':dir' => $heading,
                        ':desc' => $auto['description'],
                    ]);
                }

                $upd = $this->db->prepare(
                    'UPDATE voice_reports
                     SET status = "approved", transcript = :transcript, suggested_type = :type, suggested_speed_limit = :speed
                     WHERE id = :id'
                );
                $upd->execute([
                    ':transcript' => $transcript,
                    ':type' => $auto['type'],
                    ':speed' => $auto['speed_limit_kmh'] ?? $suggestedSpeed,
                    ':id' => $id,
                ]);
                $this->db->commit();
                $autoPublished = true;
            } catch (\Throwable $e) {
                if ($this->db->inTransaction()) {
                    $this->db->rollBack();
                }
            }
        } elseif ($transcript !== null) {
            try {
                $upd = $this->db->prepare('UPDATE voice_reports SET transcript = :transcript WHERE id = :id');
                $upd->execute([':transcript' => $transcript, ':id' => $id]);
            } catch (\Throwable $e) {
                // ignorar
            }
        }

        Http::json([
            'ok' => true,
            'id' => $id,
            'audio_url' => $audioUrl,
            'auto_published' => $autoPublished,
            'published_target' => $autoPublished ? $auto['target'] : null,
            'published_type' => $autoPublished ? $auto['type'] : null,
            'published_label' => $autoPublished ? $auto['label'] : null,
            'published_description' => $autoPublished ? $auto['description'] : null,
            'transcript' => $transcript,
            'message' => $autoPublished
                ? "Publicado automáticamente: {$auto['label']}"
                : 'Reporte de voz enviado al Panel Admin para revisión.',
        ], 201);
    }

    /**
     * Aprueba un reporte de voz desde /admin y lo publica en radars o traffic_reports.
     */
    public function approveVoiceReport(int $id): void
    {
        $this->assertAdminPin();
        $body = Http::readJsonBody();

        $this->db->beginTransaction();
        $sel = $this->db->prepare('SELECT * FROM voice_reports WHERE id = :id FOR UPDATE');
        $sel->execute([':id' => $id]);
        $vr = $sel->fetch();
        if (!$vr) {
            Http::error('Reporte de voz no encontrado.', 404);
        }
        if ($vr['status'] !== 'pending') {
            Http::error('Este reporte ya fue revisado.', 409);
        }

        $target = (string) ($body['target'] ?? 'radar'); // 'radar' | 'traffic'
        $type = trim((string) ($body['type'] ?? $vr['suggested_type'] ?? 'speed_camera'));
        $title = trim((string) ($body['title'] ?? ''));
        $description = trim((string) ($body['description'] ?? ($vr['transcript'] ?? 'Reporte verificado por voz.')));
        $speedLimit = isset($body['speed_limit_kmh']) && is_numeric($body['speed_limit_kmh'])
            ? (int) $body['speed_limit_kmh']
            : ($vr['suggested_speed_limit'] !== null ? (int) $vr['suggested_speed_limit'] : null);

        $radarTypes = ['speed_camera', 'mobile_radar', 'red_light_camera', 'police_control', 'school_zone', 'hazard', 'toll_booth', 'speed_bump', 'traffic_light'];
        $trafficCats = ['congestion', 'accident', 'broken_vehicle', 'road_closed', 'construction', 'detour', 'weather', 'flooded_street'];

        if ($target === 'traffic' || in_array($type, $trafficCats, true)) {
            $category = in_array($type, $trafficCats, true) ? $type : 'accident';
            $durationSql = in_array($category, ['road_closed', 'construction', 'detour'], true)
                ? 'DATE_ADD(NOW(), INTERVAL 30 DAY)'
                : ($category === 'flooded_street'
                    ? 'DATE_ADD(NOW(), INTERVAL 12 HOUR)'
                    : 'DATE_ADD(NOW(), INTERVAL 3 HOUR)');
            $ins = $this->db->prepare(
                "INSERT INTO traffic_reports (source, category, severity, latitude, longitude, road_name, delay_seconds, description, expires_at)
                 VALUES (\"community\", :cat, \"high\", :lat, :lng, :road, 600, :desc, {$durationSql})"
            );
            $ins->execute([
                ':cat' => $category,
                ':lat' => (float) $vr['latitude'],
                ':lng' => (float) $vr['longitude'],
                ':road' => $title !== '' ? mb_substr($title, 0, 160) : null,
                ':desc' => mb_substr($description !== '' ? $description : 'Incidente reportado por voz.', 0, 255),
            ]);
        } else {
            $radarType = in_array($type, $radarTypes, true) ? $type : 'speed_camera';
            $finalTitle = $title !== '' ? $title : match ($radarType) {
                'police_control' => 'Operativo policial (reporte de voz)',
                'red_light_camera' => 'Cámara de semáforo (reporte de voz)',
                'mobile_radar' => 'Radar móvil (reporte de voz)',
                'speed_bump' => 'Rompemuelles / Bache (reporte de voz)',
                'traffic_light' => 'Semáforo (reporte de voz)',
                default => 'Cámara de velocidad (reporte de voz)',
            };
            $ins = $this->db->prepare(
                'INSERT INTO radars (title, type, latitude, longitude, speed_limit_kmh, direction_deg, department, description, status, verification_status, confirmations, last_seen_at)
                 VALUES (:title, :type, :lat, :lng, :speed_limit, :dir, "Lima", :desc, "active", "verified", 3, NOW())'
            );
            $ins->execute([
                ':title' => mb_substr($finalTitle, 0, 140),
                ':type' => $radarType,
                ':lat' => (float) $vr['latitude'],
                ':lng' => (float) $vr['longitude'],
                ':speed_limit' => $speedLimit,
                ':dir' => $vr['heading'] !== null ? (int) $vr['heading'] : null,
                ':desc' => $description !== '' ? $description : 'Confirmado desde Panel Admin.',
            ]);
        }

        $upd = $this->db->prepare('UPDATE voice_reports SET status = "approved" WHERE id = :id');
        $upd->execute([':id' => $id]);
        $this->db->commit();

        Http::json([
            'ok' => true,
            'message' => 'Reporte aprobado y publicado en el mapa de Radar Perú.',
        ]);
    }

    public function rejectVoiceReport(int $id): void
    {
        $this->assertAdminPin();
        $upd = $this->db->prepare('UPDATE voice_reports SET status = "rejected" WHERE id = :id AND status = "pending"');
        $upd->execute([':id' => $id]);
        if ($upd->rowCount() === 0) {
            Http::error('Este reporte ya fue revisado.', 409);
        }
        Http::json(['ok' => true, 'message' => 'Reporte de voz rechazado.']);
    }

    public function deleteVoiceReport(int $id): void
    {
        $this->assertAdminPin();

        $sel = $this->db->prepare('SELECT id, audio_url FROM voice_reports WHERE id = :id LIMIT 1');
        $sel->execute([':id' => $id]);
        $vr = $sel->fetch();
        if (!$vr) {
            Http::error('Audio no encontrado.', 404);
        }

        // Eliminar también el archivo físico si está en /uploads/voice/
        $audioUrl = (string) ($vr['audio_url'] ?? '');
        if ($audioUrl !== '' && str_starts_with($audioUrl, '/uploads/voice/')) {
            $safeName = basename($audioUrl);
            $docRoot = rtrim((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''), '/\\');
            $basePublic = $docRoot !== '' && is_dir($docRoot)
                ? $docRoot
                : dirname(__DIR__, 2) . '/public';
            $filePath = $basePublic . '/uploads/voice/' . $safeName;
            if (is_file($filePath)) {
                @unlink($filePath);
            }
        }

        $del = $this->db->prepare('DELETE FROM voice_reports WHERE id = :id');
        $del->execute([':id' => $id]);

        Http::json(['ok' => true, 'message' => 'Audio eliminado correctamente.']);
    }

    public function setUserRadarPermission(): void
    {
        $this->assertAdminPin();
        $body = Http::readJsonBody();
        $email = mb_strtolower(trim((string) ($body['email'] ?? '')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::error('Correo Gmail inválido.', 422);
        }

        $canMove = !empty($body['can_move_radars']) ? 1 : 0;

        try {
            $col = $this->db->query("SHOW COLUMNS FROM user_sync_profiles LIKE 'can_move_radars'")->fetch();
            if (!$col) {
                $this->db->exec('ALTER TABLE user_sync_profiles ADD COLUMN can_move_radars TINYINT(1) NOT NULL DEFAULT 0 AFTER timeline_json');
            }
        } catch (\Throwable $e) {
            // Ignorar si ya existe o no tiene permiso ALTER
        }

        $stmt = $this->db->prepare(
            'INSERT INTO user_sync_profiles (email, saved_places_json, timeline_json, can_move_radars)
             VALUES (:email, "[]", "[]", :can_move)
             ON DUPLICATE KEY UPDATE can_move_radars = VALUES(can_move_radars)'
        );
        $stmt->execute([
            ':email' => mb_substr($email, 0, 150),
            ':can_move' => $canMove,
        ]);

        Http::json([
            'ok' => true,
            'email' => $email,
            'can_move_radars' => $canMove === 1,
            'message' => $canMove === 1
                ? "Permiso activado: {$email} ahora puede mover radares."
                : "Permiso retirado a {$email}.",
        ]);
    }

    public function submitTripRating(): void
    {
        $body = Http::readJsonBody();
        $rating = isset($body['rating']) && is_numeric($body['rating']) ? (int) $body['rating'] : 0;
        if ($rating < 1 || $rating > 5) {
            Http::error('La calificación debe ser entre 1 y 5 estrellas.', 422);
        }

        $email = isset($body['email']) ? mb_strtolower(trim((string) $body['email'])) : null;
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $email = null;
        }
        $deviceId = mb_substr(trim((string) ($body['device_id'] ?? '')), 0, 64) ?: null;
        $comment = mb_substr(trim((string) ($body['comment'] ?? '')), 0, 255) ?: null;
        $destLabel = mb_substr(trim((string) ($body['destination_label'] ?? '')), 0, 180) ?: null;
        $distanceKm = isset($body['distance_km']) && is_numeric($body['distance_km'])
            ? round(max(0, min(9999, (float) $body['distance_km'])), 2)
            : null;
        $allowedModes = ['driving', 'car', 'bus', 'walking', 'foot'];
        $travelMode = in_array($body['travel_mode'] ?? '', $allowedModes, true)
            ? (string) $body['travel_mode']
            : 'driving';

        $stmt = $this->db->prepare(
            'INSERT INTO trip_ratings (device_id, email, rating, comment, destination_label, distance_km, travel_mode)
             VALUES (:device_id, :email, :rating, :comment, :dest, :dist, :mode)'
        );
        $stmt->execute([
            ':device_id' => $deviceId,
            ':email' => $email,
            ':rating' => $rating,
            ':comment' => $comment,
            ':dest' => $destLabel,
            ':dist' => $distanceKm,
            ':mode' => $travelMode,
        ]);

        Http::json([
            'ok' => true,
            'id' => (int) $this->db->lastInsertId(),
            'message' => '¡Gracias por calificar Radar Perú!',
        ], 201);
    }

    public function verifyLearnedStreet(int $id): void
    {
        $this->assertAdminPin();
        $stmt = $this->db->prepare(
            'UPDATE learned_streets
             SET validation_status = "verified",
                 source = "radar_peru",
                 updated_at = NOW()
             WHERE id = :id'
        );
        $stmt->execute([':id' => $id]);
        if ($stmt->rowCount() === 0) {
            // Confirmar si ya existía con el mismo estado
            $check = $this->db->prepare('SELECT id FROM learned_streets WHERE id = :id LIMIT 1');
            $check->execute([':id' => $id]);
            if (!$check->fetch()) {
                Http::error('Calle aprendida no encontrada.', 404);
            }
        }
        Http::json(['ok' => true, 'id' => $id, 'validation_status' => 'verified']);
    }

    public function deleteLearnedStreet(int $id): void
    {
        $this->assertAdminPin();
        $stmt = $this->db->prepare('DELETE FROM learned_streets WHERE id = :id');
        $stmt->execute([':id' => $id]);
        if ($stmt->rowCount() === 0) {
            Http::error('Calle aprendida no encontrada.', 404);
        }
        Http::json(['ok' => true, 'id' => $id, 'deleted' => true]);
    }
}
