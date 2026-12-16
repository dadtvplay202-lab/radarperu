<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Config\Env;
use RadarPeru\Helpers\Http;

/**
 * CRUD y votación comunitaria de radares y alertas viales en Perú.
 */
final class RadarController
{
    private const VALID_TYPES = [
        'speed_camera',
        'mobile_radar',
        'red_light_camera',
        'police_control',
        'school_zone',
        'hazard',
        'toll_booth',
        'speed_bump',
        'traffic_light',
    ];

    public function __construct(private PDO $db)
    {
        $this->ensureExtendedTypes();
    }

    private function ensureExtendedTypes(): void
    {
        try {
            $col = $this->db->query("SHOW COLUMNS FROM radars LIKE 'type'")->fetch();
            $enumDef = (string) ($col['Type'] ?? '');
            if ($enumDef !== '' && (!str_contains($enumDef, "'speed_bump'") || !str_contains($enumDef, "'traffic_light'"))) {
                $this->db->exec(
                    "ALTER TABLE radars MODIFY COLUMN type ENUM('speed_camera','mobile_radar','red_light_camera','police_control','school_zone','hazard','toll_booth','speed_bump','traffic_light') NOT NULL DEFAULT 'speed_camera'"
                );
            }
        } catch (\Throwable $e) {
            // Si falta permiso ALTER, importar database/mapa_vial_peru.sql
        }
    }

    public function index(): void
    {
        $type = $_GET['type'] ?? null;
        $department = $_GET['department'] ?? null;
        $bbox = $_GET['bbox'] ?? null;

        $sql = 'SELECT id, title, type, latitude, longitude, speed_limit_kmh, direction_deg, department, road_name, description, photo_url, status, verification_status, confirmations, reports_against, last_seen_at, created_at
                FROM radars
                WHERE status = "active"
                  AND verification_status <> "removed"
                  AND (
                    type NOT IN ("police_control", "mobile_radar", "hazard")
                    OR COALESCE(last_seen_at, created_at) >= DATE_SUB(NOW(), INTERVAL 2 HOUR)
                  )';
        $params = [];

        if (is_string($type) && in_array($type, self::VALID_TYPES, true)) {
            $sql .= ' AND type = :type';
            $params[':type'] = $type;
        }

        if (is_string($department) && trim($department) !== '') {
            $sql .= ' AND department = :department';
            $params[':department'] = trim($department);
        }

        if (is_string($bbox) && trim($bbox) !== '') {
            $parts = array_map('trim', explode(',', $bbox));
            if (count($parts) === 4) {
                $sql .= ' AND latitude BETWEEN :minLat AND :maxLat AND longitude BETWEEN :minLng AND :maxLng';
                $params[':minLat'] = (float) $parts[0];
                $params[':minLng'] = (float) $parts[1];
                $params[':maxLat'] = (float) $parts[2];
                $params[':maxLng'] = (float) $parts[3];
            }
        }

        $sql .= ' ORDER BY confirmations DESC, id DESC LIMIT 1000';

        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);

        Http::json([
            'ok' => true,
            'count' => $stmt->rowCount(),
            'data' => $stmt->fetchAll(),
        ]);
    }

    public function store(): void
    {
        $body = Http::readJsonBody();

        $title = trim((string) ($body['title'] ?? ''));
        $type = (string) ($body['type'] ?? 'speed_camera');
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;

        if ($title === '' || !is_numeric($lat) || !is_numeric($lng)) {
            Http::error('Campos requeridos: title, latitude y longitude.', 422);
        }

        if (!in_array($type, self::VALID_TYPES, true)) {
            Http::error('Tipo de radar no válido.', 422, ['valid_types' => self::VALID_TYPES]);
        }

        $speedLimit = isset($body['speed_limit_kmh']) && is_numeric($body['speed_limit_kmh'])
            ? (int) $body['speed_limit_kmh']
            : null;
        $direction = isset($body['direction_deg']) && is_numeric($body['direction_deg'])
            ? ((int) $body['direction_deg']) % 360
            : null;

        $userEmail = trim((string) ($_SERVER['HTTP_X_USER_EMAIL'] ?? $body['user_email'] ?? ''));
        $deviceId = mb_substr(trim((string) ($_SERVER['HTTP_X_DEVICE_ID'] ?? $body['device_id'] ?? '')), 0, 64) ?: null;
        $planInfo = CollaboratorsController::getUserPlanInfo($this->db, $userEmail !== '' ? $userEmail : null);
        if ($planInfo['submissions_suspended']) {
            Http::error('Tus aportes están temporalmente suspendidos por el administrador.', 403);
        }

        $isPremium = $planInfo['plan_tier'] === 'premium';
        $radarStatus = $isPremium ? 'active' : 'pending';
        $verifyStatus = $isPremium ? 'verified' : 'pending';

        $stmt = $this->db->prepare(
            'INSERT INTO radars (title, type, latitude, longitude, speed_limit_kmh, direction_deg, department, road_name, description, status, verification_status, last_seen_at)
             VALUES (:title, :type, :lat, :lng, :speed_limit, :direction, :department, :road_name, :description, :status, :vstatus, NOW())'
        );

        $stmt->execute([
            ':title' => mb_substr($title, 0, 140),
            ':type' => $type,
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':speed_limit' => $speedLimit,
            ':direction' => $direction,
            ':department' => trim((string) ($body['department'] ?? 'Lima')),
            ':road_name' => trim((string) ($body['road_name'] ?? '')) ?: null,
            ':description' => trim((string) ($body['description'] ?? '')) ?: null,
            ':status' => $radarStatus,
            ':vstatus' => $verifyStatus,
        ]);

        $newId = (int) $this->db->lastInsertId();
        $contributionCode = CollaboratorsController::logContribution($this->db, [
            'user_email' => $planInfo['email'],
            'device_id' => $deviceId,
            'user_plan' => $planInfo['plan_tier'],
            'target_type' => 'radar',
            'item_type' => $type,
            'target_id' => $newId,
            'title' => $title,
            'description' => trim((string) ($body['description'] ?? '')) ?: trim((string) ($body['road_name'] ?? '')),
            'latitude' => (float) $lat,
            'longitude' => (float) $lng,
            'speed_limit_kmh' => $speedLimit,
            'status' => $isPremium ? 'approved' : 'pending',
            'auto_published' => $isPremium,
        ]);

        $fetch = $this->db->prepare('SELECT * FROM radars WHERE id = :id');
        $fetch->execute([':id' => $newId]);

        Http::json([
            'ok' => true,
            'auto_published' => $isPremium,
            'contribution_code' => $contributionCode,
            'message' => $isPremium
                ? 'Radar publicado automáticamente (Plan Premium).'
                : 'Aporte enviado a revisión del administrador (Plan Gratis).',
            'data' => $fetch->fetch(),
        ], 201);
    }

    public function confirm(int $id): void
    {
        $stmt = $this->db->prepare(
            'UPDATE radars
             SET confirmations = confirmations + 1,
                 last_seen_at = NOW(),
                 verification_status = CASE
                     WHEN confirmations + 1 >= 3 AND verification_status = "pending" THEN "verified"
                     ELSE verification_status
                 END
             WHERE id = :id AND status = "active"'
        );
        $stmt->execute([':id' => $id]);

        if ($stmt->rowCount() === 0) {
            Http::error('Radar no encontrado.', 404);
        }

        Http::json(['ok' => true, 'message' => 'Confirmación y avistamiento registrados.']);
    }

    public function reportRemoved(int $id): void
    {
        $stmt = $this->db->prepare(
            'UPDATE radars
             SET reports_against = reports_against + 1,
                 verification_status = CASE
                     WHEN type IN ("police_control", "mobile_radar", "hazard") THEN "removed"
                     WHEN reports_against + 1 >= 3 THEN "removed"
                     ELSE verification_status
                 END,
                 status = CASE
                     WHEN type IN ("police_control", "mobile_radar", "hazard") THEN "inactive"
                     WHEN reports_against + 1 >= 3 THEN "inactive"
                     ELSE status
                 END
             WHERE id = :id AND status = "active"'
        );
        $stmt->execute([':id' => $id]);

        if ($stmt->rowCount() === 0) {
            Http::error('Radar no encontrado.', 404);
        }

        Http::json(['ok' => true, 'message' => 'Reporte de retiro registrado.']);
    }

    public function uploadPhoto(int $id): void
    {
        if (!isset($_FILES['photo']) || !is_array($_FILES['photo']) || ($_FILES['photo']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Http::error('No se recibió una fotografía válida.', 422);
        }

        $file = $_FILES['photo'];
        if (($file['size'] ?? 0) > 4 * 1024 * 1024) {
            Http::error('La fotografía no debe superar los 4 MB.', 422);
        }

        $finfo = finfo_open(FILEINFO_MIME_TYPE);
        $mime = $finfo ? finfo_file($finfo, (string) $file['tmp_name']) : '';
        if ($finfo) {
            finfo_close($finfo);
        }

        $extMap = [
            'image/jpeg' => 'jpg',
            'image/png' => 'png',
            'image/webp' => 'webp',
        ];
        if (!isset($extMap[$mime])) {
            Http::error('Formato no permitido. Usa JPG, PNG o WEBP.', 422);
        }

        $docRoot = rtrim((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''), '/\\');
        $basePublic = $docRoot !== '' && is_dir($docRoot)
            ? $docRoot
            : dirname(__DIR__, 2) . '/public';
        $uploadDir = $basePublic . '/uploads/radars';

        if (!is_dir($uploadDir) && !mkdir($uploadDir, 0755, true) && !is_dir($uploadDir)) {
            Http::error('No se pudo crear la carpeta de fotografías.', 500);
        }

        $filename = sprintf('radar_%d_%d.%s', $id, time(), $extMap[$mime]);
        $targetPath = $uploadDir . '/' . $filename;
        if (!move_uploaded_file((string) $file['tmp_name'], $targetPath)) {
            Http::error('No se pudo guardar la fotografía en el servidor.', 500);
        }

        $publicUrl = '/uploads/radars/' . $filename;
        $stmt = $this->db->prepare(
            'UPDATE radars SET photo_url = :photo_url, last_seen_at = NOW() WHERE id = :id AND status = "active"'
        );
        $stmt->execute([
            ':photo_url' => $publicUrl,
            ':id' => $id,
        ]);

        Http::json([
            'ok' => true,
            'message' => 'Fotografía subida correctamente.',
            'photo_url' => $publicUrl,
        ]);
    }

    private function assertCanMoveRadars(): void
    {
        // 1. Permitir siempre si viene el PIN de administrador
        $expectedPin = (string) Env::get('ADMIN_PIN', 'radarperu2026');
        $providedPin = trim((string) ($_SERVER['HTTP_X_ADMIN_PIN'] ?? ''));
        if ($expectedPin !== '' && $providedPin !== '' && hash_equals($expectedPin, $providedPin)) {
            return;
        }

        // 2. Permitir si el correo Gmail está autorizado en user_sync_profiles.can_move_radars = 1
        $email = mb_strtolower(trim((string) ($_SERVER['HTTP_X_USER_EMAIL'] ?? '')));
        if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
            try {
                $stmt = $this->db->prepare(
                    'SELECT can_move_radars FROM user_sync_profiles WHERE email = :email LIMIT 1'
                );
                $stmt->execute([':email' => $email]);
                $allowed = (int) ($stmt->fetchColumn() ?: 0);
                if ($allowed === 1) {
                    return;
                }
            } catch (\Throwable $e) {
                // Si la columna aún no existe, denegar
            }
        }

        Http::error('No tienes permiso para mover radares. Solicita acceso al administrador.', 403);
    }

    public function updateLocation(int $id): void
    {
        $this->assertCanMoveRadars();
        $body = Http::readJsonBody();
        $lat = $body['latitude'] ?? null;
        $lng = $body['longitude'] ?? null;

        if (!is_numeric($lat) || !is_numeric($lng)) {
            Http::error('Coordenadas requeridas: latitude y longitude.', 422);
        }

        $stmt = $this->db->prepare(
            'UPDATE radars SET latitude = :lat, longitude = :lng WHERE id = :id AND status = "active"'
        );
        $stmt->execute([
            ':lat' => (float) $lat,
            ':lng' => (float) $lng,
            ':id' => $id,
        ]);

        if ($stmt->rowCount() === 0) {
            $check = $this->db->prepare('SELECT id FROM radars WHERE id = :id AND status = "active"');
            $check->execute([':id' => $id]);
            if (!$check->fetch()) {
                Http::error('Radar no encontrado.', 404);
            }
        }

        Http::json([
            'ok' => true,
            'message' => 'Ubicación actualizada en MySQL.',
            'data' => [
                'id' => $id,
                'latitude' => (float) $lat,
                'longitude' => (float) $lng,
            ],
        ]);
    }

    public function destroy(int $id): void
    {
        $stmt = $this->db->prepare('UPDATE radars SET status = "inactive" WHERE id = :id');
        $stmt->execute([':id' => $id]);

        if ($stmt->rowCount() === 0) {
            Http::error('Radar no encontrado.', 404);
        }

        Http::json(['ok' => true, 'message' => 'Radar desactivado.']);
    }
}
