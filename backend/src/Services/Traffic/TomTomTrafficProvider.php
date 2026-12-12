<?php

declare(strict_types=1);

namespace RadarPeru\Services\Traffic;

/**
 * Adaptador preparado para integración futura con TomTom Traffic API (v4/v5).
 */
final class TomTomTrafficProvider implements TrafficProviderInterface
{
    public function __construct(
        private string $apiKey,
        private string $baseUrl,
        private TrafficProviderInterface $fallback
    ) {
    }

    public function getProviderName(): string
    {
        return 'tomtom';
    }

    public function isConfigured(): bool
    {
        return trim($this->apiKey) !== '';
    }

    public function getIncidentsInBounds(float $minLat, float $minLng, float $maxLat, float $maxLng): array
    {
        // Siempre incluir los reportes comunitarios guardados en MySQL (calles cerradas, desbordes, obras, etc.)
        $community = $this->fallback->getIncidentsInBounds($minLat, $minLng, $maxLat, $maxLng);

        if (!$this->isConfigured()) {
            return $community;
        }

        // TomTom Traffic Incidents API v5 usa bbox: minLon,minLat,maxLon,maxLat
        $bbox = sprintf('%F,%F,%F,%F', $minLng, $minLat, $maxLng, $maxLat);
        $url = rtrim($this->baseUrl, '/')
            . '/5/incidentDetails?bbox=' . urlencode($bbox)
            . '&fields=' . urlencode('{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay}}}')
            . '&language=es-ES'
            . '&key=' . urlencode($this->apiKey);

        $response = $this->httpGetJson($url);
        if ($response === null || !isset($response['incidents']) || !is_array($response['incidents'])) {
            return $community;
        }

        $normalized = [];
        foreach ($response['incidents'] as $incident) {
            $coords = $incident['geometry']['coordinates'][0] ?? $incident['geometry']['coordinates'] ?? null;
            if (!is_array($coords) || count($coords) < 2) {
                continue;
            }

            $props = $incident['properties'] ?? [];
            $normalized[] = [
                'id' => $props['id'] ?? null,
                'source' => 'tomtom',
                'category' => 'congestion',
                'severity' => $this->mapMagnitude((int) ($props['magnitudeOfDelay'] ?? 1)),
                'latitude' => (float) $coords[1],
                'longitude' => (float) $coords[0],
                'road_name' => $props['from'] ?? 'Vía sin nombre',
                'delay_seconds' => (int) ($props['delay'] ?? 0),
                'description' => $props['events'][0]['description'] ?? 'Incidente reportado por TomTom',
                'created_at' => gmdate('Y-m-d H:i:s'),
            ];
        }

        return array_merge($community, $normalized);
    }

    public function getFlowSegment(float $lat, float $lng): array
    {
        if (!$this->isConfigured()) {
            return $this->fallback->getFlowSegment($lat, $lng);
        }

        $url = rtrim($this->baseUrl, '/')
            . '/4/flowSegmentData/absolute/10/json?point=' . sprintf('%F,%F', $lat, $lng)
            . '&unit=KMPH&key=' . urlencode($this->apiKey);

        $response = $this->httpGetJson($url);
        $flow = $response['flowSegmentData'] ?? null;
        if (!is_array($flow)) {
            return $this->fallback->getFlowSegment($lat, $lng);
        }

        $current = (int) ($flow['currentSpeed'] ?? 0);
        $free = (int) ($flow['freeFlowSpeed'] ?? 0);

        return [
            'provider' => $this->getProviderName(),
            'live' => true,
            'latitude' => $lat,
            'longitude' => $lng,
            'current_speed_kmh' => $current,
            'free_flow_speed_kmh' => $free,
            'congestion_level' => $this->computeCongestionLevel($current, $free),
            'confidence' => $flow['confidence'] ?? null,
        ];
    }

    private function httpGetJson(string $url): ?array
    {
        $context = stream_context_create([
            'http' => [
                'method' => 'GET',
                'timeout' => 5,
                'ignore_errors' => true,
            ],
        ]);

        $raw = @file_get_contents($url, false, $context);
        if ($raw === false) {
            return null;
        }

        $decoded = json_decode($raw, true);
        return is_array($decoded) ? $decoded : null;
    }

    private function mapMagnitude(int $magnitude): string
    {
        return match ($magnitude) {
            4 => 'critical',
            3 => 'high',
            2 => 'moderate',
            default => 'low',
        };
    }

    private function computeCongestionLevel(int $current, int $free): string
    {
        if ($free <= 0) {
            return 'unknown';
        }
        $ratio = $current / $free;
        if ($ratio >= 0.8) {
            return 'low';
        }
        if ($ratio >= 0.55) {
            return 'moderate';
        }
        if ($ratio >= 0.3) {
            return 'high';
        }
        return 'critical';
    }
}
