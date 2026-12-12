<?php

declare(strict_types=1);

namespace RadarPeru\Helpers;

/**
 * Utilidades HTTP/JSON y CORS para la API REST.
 */
final class Http
{
    public static function sendCorsHeaders(string $allowedOrigin): void
    {
        header("Access-Control-Allow-Origin: {$allowedOrigin}");
        header('Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Admin-Pin, X-User-Email, X-Device-Id');
        header('Content-Type: application/json; charset=utf-8');
    }

    public static function json(array $payload, int $statusCode = 200): void
    {
        http_response_code($statusCode);
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function error(string $message, int $statusCode = 400, array $details = []): void
    {
        $body = ['ok' => false, 'error' => $message];
        if ($details !== []) {
            $body['details'] = $details;
        }
        self::json($body, $statusCode);
    }

    public static function readJsonBody(): array
    {
        $raw = file_get_contents('php://input');
        if ($raw === false || trim($raw) === '') {
            return [];
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            self::error('El cuerpo JSON no es válido.', 400);
        }

        return $decoded;
    }
}
