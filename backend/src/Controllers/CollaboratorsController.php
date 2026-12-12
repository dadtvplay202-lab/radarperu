<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Config\Env;
use RadarPeru\Helpers\Http;

/**
 * Centro de Colaboradores:
 * - Ranking y reputación (Bronce / Plata / Oro / Diamante basada en aportes validados y calidad).
 * - Plan Gratis (revisión previa por admin) vs Plan Premium (micrófono y publicación automática).
 * - Perfil detallado y mapa de contribuciones públicas por colaborador (protegiendo recorridos privados).
 */
final class CollaboratorsController
{
    public function __construct(private PDO $db)
    {
        self::ensureSchema($this->db);
    }

    public static function ensureSchema(PDO $db): void
    {
        try {
            $cols = [
                'user_code' => 'ALTER TABLE user_sync_profiles ADD COLUMN user_code VARCHAR(24) NULL AFTER id',
                'can_move_radars' => 'ALTER TABLE user_sync_profiles ADD COLUMN can_move_radars TINYINT(1) NOT NULL DEFAULT 0 AFTER timeline_json',
                'plan_tier' => 'ALTER TABLE user_sync_profiles ADD COLUMN plan_tier ENUM("free","premium") NOT NULL DEFAULT "free" AFTER can_move_radars',
                'submissions_suspended' => 'ALTER TABLE user_sync_profiles ADD COLUMN submissions_suspended TINYINT(1) NOT NULL DEFAULT 0 AFTER plan_tier',
                'total_km' => 'ALTER TABLE user_sync_profiles ADD COLUMN total_km DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER submissions_suspended',
                'streets_identified' => 'ALTER TABLE user_sync_profiles ADD COLUMN streets_identified INT UNSIGNED NOT NULL DEFAULT 0 AFTER total_km',
            ];
            foreach ($cols as $name => $alterSql) {
                $exists = $db->query("SHOW COLUMNS FROM user_sync_profiles LIKE '{$name}'")->fetch();
                if (!$exists) {
                    $db->exec($alterSql);
                }
            }
            $db->exec("UPDATE user_sync_profiles SET user_code = CONCAT('RP-', LPAD(id, 4, '0')) WHERE user_code IS NULL OR user_code = ''");

            $db->exec(
                'CREATE TABLE IF NOT EXISTS collaborator_contributions (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    contribution_code VARCHAR(32) NOT NULL UNIQUE,
                    user_email VARCHAR(150) NULL,
                    device_id VARCHAR(64) NULL,
                    user_plan ENUM("free", "premium") NOT NULL DEFAULT "free",
                    target_type ENUM("radar", "traffic", "road", "voice") NOT NULL DEFAULT "radar",
                    item_type VARCHAR(40) NOT NULL,
                    target_id INT UNSIGNED NULL,
                    title VARCHAR(180) NOT NULL,
                    description VARCHAR(255) NULL,
                    latitude DECIMAL(10, 7) NOT NULL,
                    longitude DECIMAL(10, 7) NOT NULL,
                    speed_limit_kmh SMALLINT UNSIGNED NULL,
                    photo_url VARCHAR(255) NULL,
                    status ENUM("pending", "approved", "rejected") NOT NULL DEFAULT "pending",
                    auto_published TINYINT(1) NOT NULL DEFAULT 0,
                    reviewed_at TIMESTAMP NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_cc_email_status (user_email, status),
                    INDEX idx_cc_status_type (status, item_type),
                    INDEX idx_cc_coords (latitude, longitude)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
        } catch (\Throwable $e) {
            // Si el usuario MySQL no tiene permisos DDL, importar database/centro_colaboradores.sql
        }
    }

    public static function getUserPlanInfo(PDO $db, ?string $email): array
    {
        $clean = $email !== null ? mb_strtolower(trim($email)) : '';
        if ($clean === '' || !filter_var($clean, FILTER_VALIDATE_EMAIL)) {
            return [
                'email' => null,
                'user_code' => null,
                'plan_tier' => 'free',
                'submissions_suspended' => false,
                'can_move_radars' => false,
            ];
        }

        try {
            $stmt = $db->prepare(
                'SELECT id, user_code, plan_tier, submissions_suspended, can_move_radars
                 FROM user_sync_profiles
                 WHERE email = :email
                 LIMIT 1'
            );
            $stmt->execute([':email' => $clean]);
            $row = $stmt->fetch();
            if ($row) {
                return [
                    'email' => $clean,
                    'user_code' => $row['user_code'] ?: sprintf('RP-%04d', (int) $row['id']),
                    'plan_tier' => ($row['plan_tier'] ?? 'free') === 'premium' ? 'premium' : 'free',
                    'submissions_suspended' => (int) ($row['submissions_suspended'] ?? 0) === 1,
                    'can_move_radars' => (int) ($row['can_move_radars'] ?? 0) === 1,
                ];
            }
        } catch (\Throwable $e) {
            // Fallback seguro a plan gratis
        }

        return [
            'email' => $clean,
            'user_code' => null,
            'plan_tier' => 'free',
            'submissions_suspended' => false,
            'can_move_radars' => false,
        ];
    }

    public static function logContribution(PDO $db, array $data): ?string
    {
        try {
            $code = 'AP-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
            $stmt = $db->prepare(
                'INSERT INTO collaborator_contributions
                    (contribution_code, user_email, device_id, user_plan, target_type, item_type,
                     target_id, title, description, latitude, longitude, speed_limit_kmh,
                     photo_url, status, auto_published, reviewed_at)
                 VALUES
                    (:code, :email, :device_id, :plan, :target_type, :item_type,
                     :target_id, :title, :desc, :lat, :lng, :speed_limit,
                     :photo_url, :status, :auto_pub, :reviewed_at)'
            );
            $isAuto = !empty($data['auto_published']) ? 1 : 0;
            $status = in_array($data['status'] ?? '', ['pending', 'approved', 'rejected'], true)
                ? (string) $data['status']
                : ($isAuto === 1 ? 'approved' : 'pending');

            $stmt->execute([
                ':code' => $code,
                ':email' => $data['user_email'] ?? null,
                ':device_id' => $data['device_id'] ?? null,
                ':plan' => ($data['user_plan'] ?? 'free') === 'premium' ? 'premium' : 'free',
                ':target_type' => $data['target_type'] ?? 'radar',
                ':item_type' => mb_substr((string) ($data['item_type'] ?? 'speed_camera'), 0, 40),
                ':target_id' => isset($data['target_id']) ? (int) $data['target_id'] : null,
                ':title' => mb_substr((string) ($data['title'] ?? 'Aporte vial'), 0, 180),
                ':desc' => isset($data['description']) ? mb_substr((string) $data['description'], 0, 255) : null,
                ':lat' => (float) ($data['latitude'] ?? 0),
                ':lng' => (float) ($data['longitude'] ?? 0),
                ':speed_limit' => isset($data['speed_limit_kmh']) && is_numeric($data['speed_limit_kmh'])
                    ? (int) $data['speed_limit_kmh']
                    : null,
                ':photo_url' => $data['photo_url'] ?? null,
                ':status' => $status,
                ':auto_pub' => $isAuto,
                ':reviewed_at' => $status === 'approved' ? gmdate('Y-m-d H:i:s') : null,
            ]);
            return $code;
        } catch (\Throwable $e) {
            return null;
        }
    }

    private function assertAdminPin(): void
    {
        $expectedPin = (string) Env::get('ADMIN_PIN', 'radarperu2026');
        $providedPin = trim((string) ($_SERVER['HTTP_X_ADMIN_PIN'] ?? $_GET['pin'] ?? ''));
        if ($expectedPin === '' || !hash_equals($expectedPin, $providedPin)) {
            Http::error('PIN de administrador incorrecto.', 401);
        }
    }

    private function computeBadge(int $approved, int $rejected): string
    {
        $total = $approved + $rejected;
        $accuracy = $total > 0 ? ($approved / $total) : 1.0;
        // No premiar cantidad si la calidad/precisión es baja (< 70%)
        if ($total >= 10 && $accuracy < 0.70) {
            return 'En revisión';
        }
        if ($approved >= 1000) return 'Diamante';
        if ($approved >= 500) return 'Oro';
        if ($approved >= 200) return 'Plata';
        if ($approved >= 50) return 'Bronce';
        return 'Nuevo';
    }

    public function overview(): void
    {
        $this->assertAdminPin();

        $statusFilter = trim((string) ($_GET['status'] ?? 'pending'));
        $typeFilter = trim((string) ($_GET['type'] ?? 'all'));

        $premiumCount = 0;
        $kpiRow = [];
        $ranking = [];
        $contributions = [];

        try {
            $premiumCount = (int) $this->db
                ->query('SELECT COUNT(*) FROM user_sync_profiles WHERE plan_tier = "premium"')
                ->fetchColumn();

            $kpiRow = $this->db->query(
                'SELECT COUNT(*) AS total_received,
                        SUM(CASE WHEN status = "approved" THEN 1 ELSE 0 END) AS total_approved,
                        SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS total_pending,
                        SUM(CASE WHEN status = "rejected" THEN 1 ELSE 0 END) AS total_rejected
                 FROM collaborator_contributions'
            )->fetch() ?: [];

            // Obtener usuarios y estadísticas sin expresiones con alias en ORDER BY (compatible con MySQL 8 estricto)
            $usersRows = $this->db->query(
                'SELECT id, user_code, email, display_name, plan_tier,
                        submissions_suspended, can_move_radars, total_km, streets_identified,
                        created_at
                 FROM user_sync_profiles
                 ORDER BY created_at ASC
                 LIMIT 200'
            )->fetchAll();

            $countsByEmail = [];
            $aggRows = $this->db->query(
                'SELECT user_email,
                        SUM(CASE WHEN status = "approved" THEN 1 ELSE 0 END) AS approved_count,
                        SUM(CASE WHEN status = "rejected" THEN 1 ELSE 0 END) AS rejected_count,
                        SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_count
                 FROM collaborator_contributions
                 WHERE user_email IS NOT NULL AND user_email <> ""
                 GROUP BY user_email'
            )->fetchAll();
            foreach ($aggRows as $agg) {
                $countsByEmail[mb_strtolower((string) $agg['user_email'])] = [
                    'approved' => (int) ($agg['approved_count'] ?? 0),
                    'rejected' => (int) ($agg['rejected_count'] ?? 0),
                    'pending' => (int) ($agg['pending_count'] ?? 0),
                ];
            }

            foreach ($usersRows as $row) {
                $emailKey = mb_strtolower((string) $row['email']);
                $c = $countsByEmail[$emailKey] ?? ['approved' => 0, 'rejected' => 0, 'pending' => 0];
                $approved = $c['approved'];
                $rejected = $c['rejected'];
                $pending = $c['pending'];
                $decided = $approved + $rejected;
                $accuracyPct = $decided > 0 ? (int) round(($approved / $decided) * 100) : 100;

                $ranking[] = [
                    'id' => (int) $row['id'],
                    'user_code' => $row['user_code'] ?: sprintf('RP-%04d', (int) $row['id']),
                    'email' => $row['email'],
                    'display_name' => $row['display_name'] ?: explode('@', (string) $row['email'])[0],
                    'plan_tier' => $row['plan_tier'] === 'premium' ? 'premium' : 'free',
                    'submissions_suspended' => (int) $row['submissions_suspended'] === 1,
                    'can_move_radars' => (int) $row['can_move_radars'] === 1,
                    'total_km' => (float) $row['total_km'],
                    'streets_identified' => (int) $row['streets_identified'],
                    'approved_count' => $approved,
                    'rejected_count' => $rejected,
                    'pending_count' => $pending,
                    'accuracy_pct' => $accuracyPct,
                    'badge' => $this->computeBadge($approved, $rejected),
                    'created_at' => $row['created_at'],
                ];
            }

            usort($ranking, static function (array $a, array $b): int {
                if ($b['approved_count'] !== $a['approved_count']) {
                    return $b['approved_count'] <=> $a['approved_count'];
                }
                return $b['accuracy_pct'] <=> $a['accuracy_pct'];
            });

            // Centro de revisión de aportes
            $sql = 'SELECT id, contribution_code, user_email, user_plan, target_type, item_type,
                           target_id, title, description, latitude, longitude, speed_limit_kmh,
                           photo_url, status, auto_published, reviewed_at, created_at
                    FROM collaborator_contributions
                    WHERE 1 = 1';
            $params = [];

            if (in_array($statusFilter, ['pending', 'approved', 'rejected'], true)) {
                $sql .= ' AND status = :status';
                $params[':status'] = $statusFilter;
            }
            if ($typeFilter !== '' && $typeFilter !== 'all') {
                $sql .= ' AND item_type = :itype';
                $params[':itype'] = $typeFilter;
            }
            $sql .= ' ORDER BY id DESC LIMIT 100';

            $cStmt = $this->db->prepare($sql);
            $cStmt->execute($params);
            $contributions = $cStmt->fetchAll();
        } catch (\Throwable $e) {
            Http::error('Error cargando colaboradores: ' . $e->getMessage(), 500);
        }

        Http::json([
            'ok' => true,
            'kpis' => [
                'premium_collaborators' => $premiumCount,
                'total_received' => (int) ($kpiRow['total_received'] ?? 0),
                'total_approved' => (int) ($kpiRow['total_approved'] ?? 0),
                'total_pending' => (int) ($kpiRow['total_pending'] ?? 0),
                'total_rejected' => (int) ($kpiRow['total_rejected'] ?? 0),
            ],
            'ranking' => $ranking,
            'contributions' => $contributions,
        ]);
    }

    public function profile(): void
    {
        $this->assertAdminPin();
        $email = mb_strtolower(trim((string) ($_GET['email'] ?? '')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::error('Correo de colaborador inválido.', 422);
        }

        $uStmt = $this->db->prepare(
            'SELECT id, user_code, email, display_name, plan_tier, submissions_suspended,
                    can_move_radars, total_km, streets_identified, created_at, updated_at
             FROM user_sync_profiles
             WHERE email = :email
             LIMIT 1'
        );
        $uStmt->execute([':email' => $email]);
        $user = $uStmt->fetch();
        if (!$user) {
            Http::error('Colaborador no encontrado.', 404);
        }

        $cStmt = $this->db->prepare(
            'SELECT id, contribution_code, target_type, item_type, title, description,
                    latitude, longitude, speed_limit_kmh, photo_url, status, auto_published, created_at
             FROM collaborator_contributions
             WHERE user_email = :email
             ORDER BY id DESC
             LIMIT 120'
        );
        $cStmt->execute([':email' => $email]);
        $contributions = $cStmt->fetchAll();

        $counts = [
            'approved' => 0,
            'rejected' => 0,
            'pending' => 0,
            'cameras' => 0,
            'signals' => 0,
            'incidents' => 0,
            'roads' => 0,
        ];
        foreach ($contributions as $c) {
            if (isset($counts[$c['status']])) {
                $counts[$c['status']]++;
            }
            if (in_array($c['item_type'], ['speed_camera', 'mobile_radar', 'red_light_camera'], true)) {
                $counts['cameras']++;
            } elseif (in_array($c['item_type'], ['school_zone', 'toll_booth', 'police_control'], true)) {
                $counts['signals']++;
            } elseif ($c['target_type'] === 'road') {
                $counts['roads']++;
            } else {
                $counts['incidents']++;
            }
        }

        Http::json([
            'ok' => true,
            'profile' => [
                'id' => (int) $user['id'],
                'user_code' => $user['user_code'] ?: sprintf('RP-%04d', (int) $user['id']),
                'email' => $user['email'],
                'display_name' => $user['display_name'] ?: explode('@', (string) $user['email'])[0],
                'plan_tier' => $user['plan_tier'] === 'premium' ? 'premium' : 'free',
                'submissions_suspended' => (int) $user['submissions_suspended'] === 1,
                'can_move_radars' => (int) $user['can_move_radars'] === 1,
                'total_km' => (float) $user['total_km'],
                'streets_identified' => (int) $user['streets_identified'],
                'badge' => $this->computeBadge($counts['approved'], $counts['rejected']),
                'created_at' => $user['created_at'],
                'counts' => $counts,
            ],
            // Solo aportes públicos georreferenciados (nunca recorridos GPS privados)
            'contributions' => $contributions,
        ]);
    }

    public function updateUserPlan(): void
    {
        $this->assertAdminPin();
        $body = Http::readJsonBody();
        $email = mb_strtolower(trim((string) ($body['email'] ?? '')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::error('Correo Gmail inválido.', 422);
        }

        $plan = ($body['plan_tier'] ?? 'free') === 'premium' ? 'premium' : 'free';
        $suspended = !empty($body['submissions_suspended']) ? 1 : 0;

        $stmt = $this->db->prepare(
            'INSERT INTO user_sync_profiles (email, saved_places_json, timeline_json, plan_tier, submissions_suspended)
             VALUES (:email, "[]", "[]", :plan, :susp)
             ON DUPLICATE KEY UPDATE
                plan_tier = VALUES(plan_tier),
                submissions_suspended = VALUES(submissions_suspended)'
        );
        $stmt->execute([
            ':email' => mb_substr($email, 0, 150),
            ':plan' => $plan,
            ':susp' => $suspended,
        ]);

        $this->db->exec("UPDATE user_sync_profiles SET user_code = CONCAT('RP-', LPAD(id, 4, '0')) WHERE user_code IS NULL OR user_code = ''");

        Http::json([
            'ok' => true,
            'email' => $email,
            'plan_tier' => $plan,
            'submissions_suspended' => $suspended === 1,
            'message' => $suspended === 1
                ? "Aportes suspendidos para {$email}."
                : "Plan actualizado a " . strtoupper($plan) . " para {$email}.",
        ]);
    }

    public function approveContribution(int $id): void
    {
        $this->assertAdminPin();

        $sel = $this->db->prepare('SELECT * FROM collaborator_contributions WHERE id = :id LIMIT 1');
        $sel->execute([':id' => $id]);
        $c = $sel->fetch();
        if (!$c) {
            Http::error('Aporte no encontrado.', 404);
        }

        if ($c['target_type'] === 'radar' && $c['target_id']) {
            $updR = $this->db->prepare(
                'UPDATE radars SET status = "active", verification_status = "verified", confirmations = GREATEST(confirmations, 3) WHERE id = :tid'
            );
            $updR->execute([':tid' => (int) $c['target_id']]);
        } elseif ($c['target_type'] === 'traffic' && !$c['target_id']) {
            $insT = $this->db->prepare(
                'INSERT INTO traffic_reports (source, category, severity, latitude, longitude, road_name, delay_seconds, description, expires_at)
                 VALUES ("community", :cat, "high", :lat, :lng, :road, 600, :desc, DATE_ADD(NOW(), INTERVAL 3 HOUR))'
            );
            $insT->execute([
                ':cat' => $c['item_type'],
                ':lat' => (float) $c['latitude'],
                ':lng' => (float) $c['longitude'],
                ':road' => $c['title'],
                ':desc' => $c['description'] ?: $c['title'],
            ]);
            $newTid = (int) $this->db->lastInsertId();
            $this->db->prepare('UPDATE collaborator_contributions SET target_id = :tid WHERE id = :id')
                ->execute([':tid' => $newTid, ':id' => $id]);
        }

        $upd = $this->db->prepare(
            'UPDATE collaborator_contributions SET status = "approved", reviewed_at = NOW() WHERE id = :id'
        );
        $upd->execute([':id' => $id]);

        Http::json(['ok' => true, 'message' => 'Aporte aprobado y publicado en el mapa.']);
    }

    public function rejectContribution(int $id): void
    {
        $this->assertAdminPin();

        $sel = $this->db->prepare('SELECT * FROM collaborator_contributions WHERE id = :id LIMIT 1');
        $sel->execute([':id' => $id]);
        $c = $sel->fetch();
        if (!$c) {
            Http::error('Aporte no encontrado.', 404);
        }

        if ($c['target_type'] === 'radar' && $c['target_id']) {
            $this->db->prepare('UPDATE radars SET status = "inactive" WHERE id = :tid')
                ->execute([':tid' => (int) $c['target_id']]);
        }

        $upd = $this->db->prepare(
            'UPDATE collaborator_contributions SET status = "rejected", reviewed_at = NOW() WHERE id = :id'
        );
        $upd->execute([':id' => $id]);

        Http::json(['ok' => true, 'message' => 'Aporte rechazado.']);
    }
}
