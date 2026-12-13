<?php

declare(strict_types=1);

/**
 * Cron Job diario (cada 24 horas) para actualizar precios de todos los grifos en Radar Perú.
 * Comando recomendado en cPanel -> Cron Jobs (todos los días a las 05:00 AM):
 *   0 5 * * * /usr/local/bin/php /home/dadtvpla/public_html/radarperu.dadtvplay.com/backend/cron/sync_fuel_prices.php
 */

require_once __DIR__ . '/../config/Env.php';
require_once __DIR__ . '/../config/Database.php';
require_once __DIR__ . '/../src/Services/FuelPriceSyncService.php';

use RadarPeru\Config\Database;
use RadarPeru\Config\Env;
use RadarPeru\Services\FuelPriceSyncService;

Env::load(__DIR__ . '/../.env');

try {
    $db = Database::getConnection();
    $service = new FuelPriceSyncService($db);
    $result = $service->syncNow(false);
    echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT) . PHP_EOL;
} catch (Throwable $e) {
    fwrite(STDERR, 'Error sincronizando precios: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
