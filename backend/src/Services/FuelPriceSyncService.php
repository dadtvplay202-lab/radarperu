<?php

declare(strict_types=1);

namespace RadarPeru\Services;

use PDO;

/**
 * Servicio de precios de combustible — Modo comunidad real (estilo Waze).
 * - NO genera ni inventa precios simulados.
 * - Limpia una sola vez los precios ficticios/sembrados antiguos sin afectar
 *   precios reales reportados por conductores.
 */
final class FuelPriceSyncService
{
    public function __construct(private PDO $db)
    {
        $this->ensureSettingsTable();
    }

    private function ensureSettingsTable(): void
    {
        try {
            $this->db->exec(
                'CREATE TABLE IF NOT EXISTS app_settings (
                    setting_key VARCHAR(80) PRIMARY KEY,
                    setting_value TEXT NULL,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
        } catch (\Throwable $e) {
            // Silencioso
        }
    }

    /**
     * Limpia una sola vez los precios simulados/sembrados antiguos para que solo
     * se muestren precios reales reportados por conductores.
     */
    public function clearSimulatedPricesOnce(): void
    {
        try {
            $stmt = $this->db->prepare(
                'SELECT setting_value FROM app_settings WHERE setting_key = :k LIMIT 1'
            );
            $stmt->execute([':k' => 'fuel_prices_real_only_v1']);
            if ($stmt->fetchColumn() === '1') {
                return;
            }

            $lock = (int) $this->db->query("SELECT GET_LOCK('radarperu_clear_sim_prices', 0)")->fetchColumn();
            if ($lock !== 1) {
                return;
            }

            try {
                $stmt->execute([':k' => 'fuel_prices_real_only_v1']);
                if ($stmt->fetchColumn() === '1') {
                    return;
                }

                // Borra únicamente precios sembrados/simulados (sin reporte de usuario)
                $this->db->exec(
                    'UPDATE fuel_stations
                     SET price_regular = NULL,
                         price_premium = NULL,
                         price_diesel = NULL,
                         price_glp = NULL,
                         price_gnv = NULL,
                         last_updated_at = NULL
                     WHERE reported_by_email IS NULL'
                );

                $this->saveSetting('fuel_prices_real_only_v1', '1');
                $this->saveSetting('last_fuel_price_sync_source', 'community_real_only');
                $this->saveSetting('last_fuel_price_sync_at', date('Y-m-d H:i:s'));
                $this->saveSetting('last_fuel_price_sync_count', '0');
            } finally {
                try {
                    $this->db->query("SELECT RELEASE_LOCK('radarperu_clear_sim_prices')");
                } catch (\Throwable $e) {
                }
            }
        } catch (\Throwable $e) {
            // Silencioso
        }
    }

    public function getStatus(): array
    {
        try {
            $stmt = $this->db->query(
                'SELECT setting_key, setting_value FROM app_settings
                 WHERE setting_key IN ("last_fuel_price_sync_at", "last_fuel_price_sync_source", "last_fuel_price_sync_count")'
            );
            $map = [];
            foreach ($stmt->fetchAll() as $row) {
                $map[$row['setting_key']] = $row['setting_value'];
            }
            return [
                'mode' => 'community_real_only',
                'last_sync_at' => $map['last_fuel_price_sync_at'] ?? null,
                'source' => $map['last_fuel_price_sync_source'] ?? 'community_real_only',
                'updated_count' => isset($map['last_fuel_price_sync_count']) ? (int) $map['last_fuel_price_sync_count'] : 0,
            ];
        } catch (\Throwable $e) {
            return [
                'mode' => 'community_real_only',
                'last_sync_at' => null,
                'source' => 'community_real_only',
                'updated_count' => 0,
            ];
        }
    }

    public function runIfDue(int $intervalHours = 24): array
    {
        $this->clearSimulatedPricesOnce();
        return [
            'ok' => true,
            'ran' => false,
            'mode' => 'community_real_only',
        ];
    }

    public function syncNow(bool $forceAll = false): array
    {
        $this->clearSimulatedPricesOnce();
        return [
            'ok' => true,
            'ran' => false,
            'updated_count' => 0,
            'source' => 'community_real_only',
            'message' => 'Modo comunidad activo: solo se muestran precios reales reportados por conductores (sin simulación).',
        ];
    }

    private function saveSetting(string $key, string $value): void
    {
        try {
            $stmt = $this->db->prepare(
                'INSERT INTO app_settings (setting_key, setting_value, updated_at)
                 VALUES (:k, :v, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()'
            );
            $stmt->execute([':k' => $key, ':v' => $value]);
        } catch (\Throwable $e) {
        }
    }
}
