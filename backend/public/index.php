<?php

declare(strict_types=1);

require_once __DIR__ . '/../config/Env.php';
require_once __DIR__ . '/../config/Database.php';
require_once __DIR__ . '/../src/Helpers/Http.php';
require_once __DIR__ . '/../src/Services/Traffic/TrafficProviderInterface.php';
require_once __DIR__ . '/../src/Services/Traffic/CommunityTrafficProvider.php';
require_once __DIR__ . '/../src/Services/Traffic/TomTomTrafficProvider.php';
require_once __DIR__ . '/../src/Services/Traffic/TrafficServiceFactory.php';
require_once __DIR__ . '/../src/Services/VoiceReportReview.php';
require_once __DIR__ . '/../src/Services/FuelPriceSyncService.php';
require_once __DIR__ . '/../src/Controllers/RadarController.php';
require_once __DIR__ . '/../src/Controllers/TrafficController.php';
require_once __DIR__ . '/../src/Controllers/RouteController.php';
require_once __DIR__ . '/../src/Controllers/SyncController.php';
require_once __DIR__ . '/../src/Controllers/AdminController.php';
require_once __DIR__ . '/../src/Controllers/RoadKnowledgeController.php';
require_once __DIR__ . '/../src/Controllers/CollaboratorsController.php';
require_once __DIR__ . '/../src/Controllers/PlacesController.php';

use RadarPeru\Config\Database;
use RadarPeru\Config\Env;
use RadarPeru\Controllers\AdminController;
use RadarPeru\Controllers\CollaboratorsController;
use RadarPeru\Controllers\PlacesController;
use RadarPeru\Controllers\RadarController;
use RadarPeru\Controllers\RoadKnowledgeController;
use RadarPeru\Controllers\RouteController;
use RadarPeru\Controllers\SyncController;
use RadarPeru\Controllers\TrafficController;
use RadarPeru\Helpers\Http;
use RadarPeru\Services\Traffic\TrafficServiceFactory;

Env::load(__DIR__ . '/../.env');
Http::sendCorsHeaders((string) Env::get('CORS_ALLOWED_ORIGIN', '*'));

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$uriPath = rtrim($uriPath, '/') ?: '/';

// Soporte si se despliega en subcarpeta (ej. /radar-peru/backend/public/api/...)
if (str_contains($uriPath, '/api/')) {
    $uriPath = substr($uriPath, (int) strpos($uriPath, '/api/'));
}

if ($uriPath === '/api/health' && $method === 'GET') {
    Http::json([
        'ok' => true,
        'app' => 'Radar Perú API',
        'app_version' => '1.1.0',
        'latest_apk_version_code' => 2,
        'apk_download_url' => (string) Env::get('APK_DOWNLOAD_URL', 'https://radarperu.dadtvplay.com/FADE.apk'),
        'php_version' => PHP_VERSION,
        'traffic_provider' => Env::get('TRAFFIC_PROVIDER', 'community'),
    ]);
}

try {
    $db = Database::getConnection();
} catch (Throwable $e) {
    Http::error('No se pudo conectar a MySQL. Verifica backend/.env y database/schema.sql.', 500, [
        'exception' => Env::get('APP_DEBUG', 'false') === 'true' ? $e->getMessage() : 'Database error',
    ]);
}

$radarController = new RadarController($db);
$trafficController = new TrafficController($db, TrafficServiceFactory::create($db));
$routeController = new RouteController($db);
$syncController = new SyncController($db);
$adminController = new AdminController($db);
$roadKnowledgeController = new RoadKnowledgeController($db);
$collaboratorsController = new CollaboratorsController($db);
$placesController = new PlacesController($db);

// Enrutamiento REST
if ($uriPath === '/api/radars' && $method === 'GET') {
    $radarController->index();
} elseif ($uriPath === '/api/road-speed-limit' && $method === 'GET') {
    $wayId = filter_var($_GET['way_id'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($wayId === false) {
        Http::error('Identificador de vía inválido.', 422);
    }
    try {
        $query = $db->prepare('SELECT speed_limit_kmh FROM road_speed_limits WHERE osm_way_id = ?');
        $query->execute([$wayId]);
        $limit = $query->fetchColumn();
    } catch (PDOException $error) {
        if ($error->getCode() !== '42S02') {
            Http::error('No se pudo consultar el límite reportado.', 500);
        }
        $limit = false;
    }
    Http::json(['ok' => true, 'speed_limit_kmh' => $limit === false ? null : (int) $limit]);
} elseif ($uriPath === '/api/radars' && $method === 'POST') {
    $radarController->store();
} elseif (preg_match('#^/api/radars/(\d+)/confirm$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $radarController->confirm((int) $matches[1]);
} elseif (preg_match('#^/api/radars/(\d+)/report-removed$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $radarController->reportRemoved((int) $matches[1]);
} elseif (preg_match('#^/api/radars/(\d+)/photo$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $radarController->uploadPhoto((int) $matches[1]);
} elseif (preg_match('#^/api/radars/(\d+)$#', $uriPath, $matches) === 1 && $method === 'PATCH') {
    $radarController->updateLocation((int) $matches[1]);
} elseif (preg_match('#^/api/radars/(\d+)$#', $uriPath, $matches) === 1 && $method === 'DELETE') {
    $radarController->destroy((int) $matches[1]);
} elseif ($uriPath === '/api/traffic/status' && $method === 'GET') {
    $trafficController->status();
} elseif ($uriPath === '/api/traffic/incidents' && $method === 'GET') {
    $trafficController->incidents();
} elseif ($uriPath === '/api/traffic/incidents' && $method === 'POST') {
    $trafficController->reportIncident();
} elseif (preg_match('#^/api/traffic/incidents/(\d+)/clear$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $trafficController->clearIncident((int) $matches[1]);
} elseif (preg_match('#^/api/traffic/incidents/(\d+)/confirm$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $trafficController->confirmIncident((int) $matches[1]);
} elseif (preg_match('#^/api/traffic/incidents/(\d+)$#', $uriPath, $matches) === 1 && $method === 'PATCH') {
    $trafficController->updateIncidentLocation((int) $matches[1]);
} elseif ($uriPath === '/api/traffic/flow' && $method === 'GET') {
    $trafficController->flow();
} elseif (preg_match('#^/api/traffic/tile/(\d+)/(\d+)/(\d+)\.png$#', $uriPath, $matches) === 1 && $method === 'GET') {
    $trafficController->flowTile((int) $matches[1], (int) $matches[2], (int) $matches[3]);
} elseif ($uriPath === '/api/routes' && $method === 'GET') {
    $routeController->index();
} elseif ($uriPath === '/api/routes' && $method === 'POST') {
    $routeController->store();
} elseif ($uriPath === '/api/routes/calculate' && $method === 'GET') {
    $routeController->calculateLive();
} elseif ($uriPath === '/api/routes/learn' && $method === 'POST') {
    $routeController->learnRoute();
} elseif ($uriPath === '/api/routes/learned' && $method === 'GET') {
    $routeController->getLearnedRoutes();
} elseif ($uriPath === '/api/sync/profile' && $method === 'GET') {
    $syncController->getProfile();
} elseif ($uriPath === '/api/sync/profile' && ($method === 'POST' || $method === 'PUT')) {
    $syncController->upsertProfile();
} elseif ($uriPath === '/api/admin/telemetry' && $method === 'POST') {
    $adminController->recordTelemetry();
} elseif ($uriPath === '/api/admin/overview' && $method === 'GET') {
    $adminController->overview();
} elseif ($uriPath === '/api/admin/users/radar-permission' && $method === 'POST') {
    $adminController->setUserRadarPermission();
} elseif (preg_match('#^/api/admin/learned-streets/(\d+)/verify$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $adminController->verifyLearnedStreet((int) $matches[1]);
} elseif (preg_match('#^/api/admin/learned-streets/(\d+)/delete$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $adminController->deleteLearnedStreet((int) $matches[1]);
} elseif ($uriPath === '/api/admin/collaborators/overview' && $method === 'GET') {
    $collaboratorsController->overview();
} elseif ($uriPath === '/api/admin/collaborators/profile' && $method === 'GET') {
    $collaboratorsController->profile();
} elseif ($uriPath === '/api/admin/collaborators/plan' && $method === 'POST') {
    $collaboratorsController->updateUserPlan();
} elseif (preg_match('#^/api/admin/collaborators/contributions/(\d+)/approve$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $collaboratorsController->approveContribution((int) $matches[1]);
} elseif (preg_match('#^/api/admin/collaborators/contributions/(\d+)/reject$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $collaboratorsController->rejectContribution((int) $matches[1]);
} elseif ($uriPath === '/api/voice-reports' && $method === 'POST') {
    $adminController->submitVoiceReport();
} elseif (preg_match('#^/api/admin/voice-reports/(\d+)/approve$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $adminController->approveVoiceReport((int) $matches[1]);
} elseif (preg_match('#^/api/admin/voice-reports/(\d+)/reject$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $adminController->rejectVoiceReport((int) $matches[1]);
} elseif (
    (preg_match('#^/api/admin/voice-reports/(\d+)/delete$#', $uriPath, $matches) === 1 && $method === 'POST') ||
    (preg_match('#^/api/admin/voice-reports/(\d+)$#', $uriPath, $matches) === 1 && $method === 'DELETE')
) {
    $adminController->deleteVoiceReport((int) $matches[1]);
} elseif ($uriPath === '/api/trip-ratings' && $method === 'POST') {
    $adminController->submitTripRating();
} elseif ($uriPath === '/api/tracks/learned' && $method === 'GET') {
    $adminController->learnedRoads();
} elseif ($uriPath === '/api/roads/lookup' && $method === 'GET') {
    $roadKnowledgeController->lookup();
} elseif ($uriPath === '/api/roads/search' && $method === 'GET') {
    $roadKnowledgeController->search();
} elseif ($uriPath === '/api/roads/ingest' && $method === 'POST') {
    $roadKnowledgeController->ingest();
} elseif ($uriPath === '/api/roads/stats' && $method === 'GET') {
    $roadKnowledgeController->stats();
} elseif ($uriPath === '/api/places/search' && $method === 'GET') {
    $trafficController->searchPlaces();
} elseif ($uriPath === '/api/places/resolve-link' && $method === 'GET') {
    $trafficController->resolveMapLink();
} elseif ($uriPath === '/api/places/fuel' && $method === 'GET') {
    $placesController->listFuel();
} elseif ($uriPath === '/api/places/fuel' && $method === 'POST') {
    $placesController->storeFuel();
} elseif (preg_match('#^/api/places/fuel/(\d+)/price$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $placesController->updateFuelPrices((int) $matches[1]);
} elseif (preg_match('#^/api/places/fuel/(\d+)/confirm$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $placesController->confirmFuel((int) $matches[1]);
} elseif ($uriPath === '/api/places/parking' && $method === 'GET') {
    $placesController->listParking();
} elseif ($uriPath === '/api/places/parking' && $method === 'POST') {
    $placesController->storeParking();
} elseif (preg_match('#^/api/places/parking/(\d+)/availability$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $placesController->updateParkingAvailability((int) $matches[1]);
} elseif ($uriPath === '/api/places/assistance' && $method === 'GET') {
    $placesController->listAssistance();
} elseif ($uriPath === '/api/places/assistance' && $method === 'POST') {
    $placesController->storeAssistance();
} elseif (preg_match('#^/api/places/assistance/(\d+)/confirm$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $placesController->confirmAssistance((int) $matches[1]);
} elseif (preg_match('#^/api/places/assistance/(\d+)/update$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $placesController->updateAssistance((int) $matches[1]);
} elseif (preg_match('#^/api/places/(fuel|parking|assistance)/(\d+)/location$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $placesController->updateLocation($matches[1], (int) $matches[2]);
} elseif (preg_match('#^/api/places/(fuel|parking|assistance)/(\d+)/delete$#', $uriPath, $matches) === 1 && $method === 'POST') {
    $placesController->deletePlace($matches[1], (int) $matches[2]);
} elseif ($uriPath === '/api/admin/fuel/sync-prices' && $method === 'POST') {
    $placesController->syncFuelPrices();
} else {
    Http::error('Ruta no encontrada.', 404, ['path' => $uriPath, 'method' => $method]);
}
