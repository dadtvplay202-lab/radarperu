<?php

declare(strict_types=1);

namespace RadarPeru\Controllers;

use PDO;
use RadarPeru\Helpers\Http;

/**
 * Sincronización de sitios guardados (Casa, Trabajo, Favoritos) y cronología
 * asociada a un correo Gmail entre celular, PC y tablet.
 */
final class SyncController
{
    public function __construct(private PDO $db)
    {
        $this->ensureTable();
    }

    private function ensureTable(): void
    {
        try {
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS user_sync_profiles (
                    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                    email VARCHAR(150) NOT NULL UNIQUE,
                    display_name VARCHAR(100) NULL,
                    saved_places_json LONGTEXT NOT NULL,
                    timeline_json LONGTEXT NULL,
                    can_move_radars TINYINT(1) NOT NULL DEFAULT 0,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_sync_email (email)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $col = $this->db->query("SHOW COLUMNS FROM user_sync_profiles LIKE 'can_move_radars'")->fetch();
            if (!$col) {
                $this->db->exec('ALTER TABLE user_sync_profiles ADD COLUMN can_move_radars TINYINT(1) NOT NULL DEFAULT 0 AFTER timeline_json');
            }
        } catch (\Throwable $e) {
            // Si el usuario MySQL no tiene permiso CREATE, la tabla debe existir vía schema.sql
        }
    }

    private function normalizeEmail(string $raw): string
    {
        $email = mb_strtolower(trim($raw));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::error('Correo electrónico inválido.', 422);
        }
        return mb_substr($email, 0, 150);
    }

    public function getProfile(): void
    {
        $email = $this->normalizeEmail((string) ($_GET['email'] ?? ''));

        $stmt = $this->db->prepare(
            'SELECT email, display_name, saved_places_json, timeline_json, can_move_radars, updated_at
             FROM user_sync_profiles
             WHERE email = :email
             LIMIT 1'
        );
        $stmt->execute([':email' => $email]);
        $row = $stmt->fetch();

        $planInfo = CollaboratorsController::getUserPlanInfo($this->db, $email);

        if (!$row) {
            Http::json([
                'ok' => true,
                'exists' => false,
                'profile' => [
                    'email' => $email,
                    'user_code' => $planInfo['user_code'],
                    'display_name' => null,
                    'saved_places' => [],
                    'timeline' => [],
                    'can_move_radars' => false,
                    'plan_tier' => 'free',
                    'submissions_suspended' => false,
                    'updated_at' => null,
                ],
            ]);
        }

        $savedPlaces = json_decode((string) $row['saved_places_json'], true);
        $timeline = json_decode((string) ($row['timeline_json'] ?? '[]'), true);

        Http::json([
            'ok' => true,
            'exists' => true,
            'profile' => [
                'email' => $row['email'],
                'user_code' => $planInfo['user_code'],
                'display_name' => $row['display_name'],
                'saved_places' => is_array($savedPlaces) ? $savedPlaces : [],
                'timeline' => is_array($timeline) ? $timeline : [],
                'can_move_radars' => (bool) ($row['can_move_radars'] ?? false),
                'plan_tier' => $planInfo['plan_tier'],
                'submissions_suspended' => $planInfo['submissions_suspended'],
                'updated_at' => $row['updated_at'],
            ],
        ]);
    }

    public function upsertProfile(): void
    {
        $body = Http::readJsonBody();
        $email = $this->normalizeEmail((string) ($body['email'] ?? ''));
        $displayName = isset($body['display_name']) ? trim((string) $body['display_name']) : null;
        if ($displayName === '') {
            $displayName = null;
        }

        $savedPlaces = is_array($body['saved_places'] ?? null) ? $body['saved_places'] : [];
        $timeline = is_array($body['timeline'] ?? null) ? array_slice($body['timeline'], 0, 40) : [];

        $placesJson = json_encode($savedPlaces, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '[]';
        $timelineJson = json_encode($timeline, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '[]';

        $stmt = $this->db->prepare(
            'INSERT INTO user_sync_profiles (email, display_name, saved_places_json, timeline_json)
             VALUES (:email, :display_name, :places_json, :timeline_json)
             ON DUPLICATE KEY UPDATE
               display_name = COALESCE(VALUES(display_name), display_name),
               saved_places_json = VALUES(saved_places_json),
               timeline_json = VALUES(timeline_json),
               updated_at = CURRENT_TIMESTAMP'
        );

        $stmt->execute([
            ':email' => $email,
            ':display_name' => $displayName !== null ? mb_substr($displayName, 0, 100) : null,
            ':places_json' => $placesJson,
            ':timeline_json' => $timelineJson,
        ]);

        Http::json([
            'ok' => true,
            'message' => 'Sitios y cronología sincronizados con tu correo.',
            'profile' => [
                'email' => $email,
                'display_name' => $displayName,
                'saved_places' => $savedPlaces,
                'timeline' => $timeline,
                'updated_at' => date('c'),
            ],
        ]);
    }
}
