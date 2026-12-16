<?php

declare(strict_types=1);

namespace RadarPeru\Services;

final class VoiceReportReview
{
    private const NO_INJURIES = '/\b(?:no hay|no hubo|no se registran|no se registraron|no se reportan|no se reportaron|sin) (?:personas )?(?:herid[oa]s?|lesionad[oa]s?)\b(?! (?:graves?|leves?|de gravedad))/';

    public static function normalize(string $value): string
    {
        $value = strtr(mb_strtolower($value), ['á'=>'a', 'é'=>'e', 'í'=>'i', 'ó'=>'o', 'ú'=>'u', 'ü'=>'u']);
        $value = trim((string) preg_replace('/[^\p{L}\d]+/u', ' ', $value));
        return (string) preg_replace(['/\bav\b/', '/\bjr\b/', '/\bca\b/'], ['avenida', 'jiron', 'calle'], $value);
    }

    public static function classify(string $transcript): ?array
    {
        $text = self::normalize($transcript);
        $incidentText = (string) preg_replace(self::NO_INJURIES, '', $text);
        if (preg_match('/\b(no|sin|quizas|tal vez|ayer|ya paso|ya abrieron|simulacion|prueba)\b/', $incidentText)) {
            return null;
        }

        $patterns = [
            'police_control' => 'control policial|operativo policial',
            'accident' => 'accidente|choque|choco|chocaron|colision|colisiono',
            'broken_vehicle' => 'vehiculo averiado|auto averiado|carro averiado|vehiculo malogrado',
            'congestion' => 'congestion|trafico lento|embotellamiento',
            'construction' => 'obras en la pista|obras en la via|trabajos en la pista',
            'road_closed' => 'cierre de (?:la |el )?(?:calle|via|avenida|jiron)|cerrad[ao] (?:la |el )?(?:calle|via|avenida|jiron)|(?:calle|via|avenida|jiron)(?: (?!carril\b)[^ ]+){0,6} cerrad[ao]',
            'detour' => 'desvio',
            'speed_limit' => 'limite de velocidad|maxima velocidad|velocidad maxima',
        ];
        $categories = [];
        foreach ($patterns as $category => $pattern) {
            if (preg_match('/\b(?:' . $pattern . ')\b/', $text)) {
                $categories[] = $category;
            }
        }
        if (count($categories) !== 1) {
            return null;
        }

        $type = $categories[0];
        $speed = null;
        if ($type === 'speed_limit') {
            preg_match_all('/\b(\d{2,3})\s*(?:km h|km por hora|kilometros por hora)\b/', $text, $matches);
            $values = array_values(array_unique($matches[1]));
            if (count($values) !== 1 || (int) $values[0] < 10 || (int) $values[0] > 130) {
                return null;
            }
            $speed = (int) $values[0];
        }

        return ['type' => $type, 'speed' => $speed, 'text' => $text];
    }

    public static function publicMessage(array $event): string
    {
        $message = match ($event['type']) {
            'accident' => 'Accidente de tránsito reportado.',
            'broken_vehicle' => 'Vehículo averiado reportado.',
            'congestion' => 'Congestión reportada.',
            'construction' => 'Obras en la pista reportadas.',
            'road_closed' => 'Cierre de vía reportado.',
            'detour' => 'Desvío temporal reportado.',
            'police_control' => 'Control policial reportado.',
        };

        if ($event['type'] === 'accident') {
            $vehicles = [
                'auto' => 'un auto', 'carro' => 'un auto', 'bus' => 'un bus',
                'microbus' => 'un microbús', 'camion' => 'un camión', 'camioneta' => 'una camioneta',
                'moto' => 'una moto', 'motocicleta' => 'una moto', 'bicicleta' => 'una bicicleta',
                'mototaxi' => 'un mototaxi', 'taxi' => 'un taxi',
            ];
            $vehiclePattern = implode('|', array_keys($vehicles));
            if (preg_match(
                '/\b(' . $vehiclePattern . ') (?:con|contra|y) (?:(?:un|una|el|la) )?(' . $vehiclePattern . ')\b/',
                $event['text'],
                $pair
            )) {
                $message = "Choque reportado entre {$vehicles[$pair[1]]} y {$vehicles[$pair[2]]}.";
            }
            if (preg_match(self::NO_INJURIES, $event['text'])) {
                $message .= ' No se reportan heridos.';
            }
        }

        if (preg_match('/\bcarril (derecho|izquierdo|central) (?:esta )?(bloqueado|cerrado)\b/', $event['text'], $lane)) {
            $message .= " Carril {$lane[1]} {$lane[2]}.";
        }

        return $message;
    }

    public static function locate(array $event, array $ways, float $lat, float $lng): ?array
    {
        $named = in_array($event['type'], ['road_closed', 'detour'], true);
        $matches = [];
        foreach ($ways as $way) {
            $name = (string) ($way['tags']['name'] ?? '');
            $normalized = self::normalize($name);
            if ($named && ($normalized === '' || !str_contains(' ' . $event['text'] . ' ', ' ' . $normalized . ' '))) {
                continue;
            }

            $point = self::closestPoint($way['geometry'] ?? [], $lat, $lng);
            if ($point === null || $point['distance'] > ($named ? 300 : 25)) {
                continue;
            }
            $matches[] = $point + ['way_id' => $way['id'], 'road' => $name, 'normalized' => $normalized];
        }
        usort($matches, static fn(array $a, array $b): int => $a['distance'] <=> $b['distance']);
        if (!$matches) return null;
        if ($named && count(array_unique(array_column($matches, 'normalized'))) > 1) return null;
        if (!$named && isset($matches[1]) && $matches[1]['distance'] - $matches[0]['distance'] < 8) return null;
        return $matches[0];
    }

    private static function closestPoint(array $geometry, float $lat, float $lng): ?array
    {
        $best = null;
        $scaleLng = 111320 * cos(deg2rad($lat));
        for ($i = 1, $count = count($geometry); $i < $count; $i++) {
            $a = $geometry[$i - 1];
            $b = $geometry[$i];
            $ax = ($a['lon'] - $lng) * $scaleLng;
            $ay = ($a['lat'] - $lat) * 111320;
            $dx = ($b['lon'] - $a['lon']) * $scaleLng;
            $dy = ($b['lat'] - $a['lat']) * 111320;
            $square = $dx * $dx + $dy * $dy;
            $fraction = $square > 0 ? max(0, min(1, -($ax * $dx + $ay * $dy) / $square)) : 0;
            $distance = hypot($ax + $fraction * $dx, $ay + $fraction * $dy);
            if ($best === null || $distance < $best['distance']) {
                $best = [
                    'latitude' => $a['lat'] + ($b['lat'] - $a['lat']) * $fraction,
                    'longitude' => $a['lon'] + ($b['lon'] - $a['lon']) * $fraction,
                    'distance' => $distance,
                ];
            }
        }
        return $best;
    }

    /**
     * Analiza la transcripción de un reporte de voz para publicación automática inmediata.
     * Detecta cualquiera de los tipos de radar o incidentes de tráfico y conserva el resto
     * de lo que dijo el usuario como texto informativo.
     */
    public static function analyzeForAutoPublish(string $transcript): ?array
    {
        $raw = trim((string) preg_replace('/\s+/u', ' ', $transcript));
        if ($raw === '') {
            return null;
        }

        $text = self::normalize($raw);

        // Ordenados de más específicos a más generales
        $rules = [
            // Incidentes de tráfico (traffic_reports)
            [
                'target' => 'traffic',
                'type' => 'accident',
                'label' => 'Accidente en la vía',
                'pattern' => 'accidente de transito|accidente|choque|choco|chocaron|colision|colisiono|volcadura|volco|atropello|despiste',
            ],
            [
                'target' => 'traffic',
                'type' => 'road_closed',
                'label' => 'Vía cerrada',
                'pattern' => 'via cerrada|calle cerrada|pista cerrada|avenida cerrada|carretera cerrada|cierre de via|cierre de calle|cierre de pista|cerrada|cerrado|bloqueo|bloqueada|bloqueado|reja cerrada|trancada|manifestacion|paro',
            ],
            [
                'target' => 'traffic',
                'type' => 'detour',
                'label' => 'Desvío en la ruta',
                'pattern' => 'desvio temporal|desvio',
            ],
            [
                'target' => 'traffic',
                'type' => 'construction',
                'label' => 'Obras en la pista',
                'pattern' => 'obras en la pista|obras en la via|trabajos en la pista|trabajos en la via|en construccion|construccion|reparacion de pista|reparacion|zanja|mantenimiento vial|obras|obra',
            ],
            [
                'target' => 'traffic',
                'type' => 'broken_vehicle',
                'label' => 'Vehículo averiado',
                'pattern' => 'vehiculo averiado|auto averiado|carro averiado|vehiculo malogrado|carro malogrado|auto malogrado|camion malogrado|bus malogrado|vehiculo varado|carro varado|auto varado|llanta pinchada|averiado',
            ],
            [
                'target' => 'traffic',
                'type' => 'congestion',
                'label' => 'Congestión vehicular',
                'pattern' => 'congestion vehicular|congestion|trafico pesado|trafico lento|mucho trafico|trafico|embotellamiento|trancadera|atoro|cola larga',
            ],
            [
                'target' => 'traffic',
                'type' => 'flooded_street',
                'label' => 'Calle inundada',
                'pattern' => 'calle inundada|pista inundada|via inundada|avenida inundada|inundacion|inundada|inundado|inundadas|inundados|agua acumulada|acumulacion de agua|charco grande|anegada|anegado|aniego',
            ],
            [
                'target' => 'traffic',
                'type' => 'weather',
                'label' => 'Clima adverso',
                'pattern' => 'clima adverso|lluvia fuerte|lluvia|lloviendo|neblina|huaico|huayco|granizo|tormenta',
            ],
            // Radares y puntos de control (radars)
            [
                'target' => 'radar',
                'type' => 'police_control',
                'label' => 'Control policial',
                'pattern' => 'control policial|operativo policial|operativo|policia|policias|patrullero|patrulla|batida|reten|fiscalizacion|sutran|atu',
            ],
            [
                'target' => 'radar',
                'type' => 'red_light_camera',
                'label' => 'Cámara de semáforo',
                'pattern' => 'camara de semaforo|camara en semaforo|semaforo con camara|fotopapeleta de semaforo|fotopapeleta en semaforo|camara semaforo|luz roja',
            ],
            [
                'target' => 'radar',
                'type' => 'traffic_light',
                'label' => 'Semáforo',
                'pattern' => 'semaforos|semaforo',
            ],
            [
                'target' => 'radar',
                'type' => 'mobile_radar',
                'label' => 'Radar móvil',
                'pattern' => 'radar movil|camara movil|radar portatil|camara portatil',
            ],
            [
                'target' => 'radar',
                'type' => 'school_zone',
                'label' => 'Zona escolar',
                'pattern' => 'zona escolar|colegio|escuela',
            ],
            [
                'target' => 'radar',
                'type' => 'toll_booth',
                'label' => 'Peaje',
                'pattern' => 'peaje|garita',
            ],
            [
                'target' => 'radar',
                'type' => 'speed_bump',
                'label' => 'Rompemuelles / Bache',
                'pattern' => 'rompemuelles|rompemuelle|rompe muelles|rompe muelle|resaltos|resalto|baches|bache|huecos|hueco|desniveles|desnivel|gibas|giba',
            ],
            [
                'target' => 'radar',
                'type' => 'hazard',
                'label' => 'Peligro vial',
                'pattern' => 'peligro vial|peligro|derrumbe|piedras en la pista|piedras|obstaculo|animal en la via|aceite en la pista',
            ],
            [
                'target' => 'radar',
                'type' => 'speed_camera',
                'label' => 'Cámara de velocidad',
                'pattern' => 'camara de velocidad|camara fija|fotopapeleta|foto papeleta|radar fijo|radar de velocidad|camara|radar',
            ],
        ];

        $matchedRule = null;
        $matchedKeyword = '';
        foreach ($rules as $rule) {
            if (preg_match('/\b(' . $rule['pattern'] . ')\b/u', $text, $m)) {
                $matchedRule = $rule;
                $matchedKeyword = $m[1];
                break;
            }
        }

        if ($matchedRule === null) {
            return null;
        }

        $speedLimit = null;
        if (preg_match('/\b(20|30|40|50|60|70|80|90|100|110|120)\b/', $text, $sm)) {
            $speedLimit = (int) $sm[1];
        }

        $description = self::extractInfoText($raw, $matchedKeyword);

        return [
            'target' => $matchedRule['target'],
            'type' => $matchedRule['type'],
            'label' => $matchedRule['label'],
            'speed_limit_kmh' => $speedLimit,
            'description' => $description,
        ];
    }

    /**
     * Conserva lo demás que dijo el usuario como texto informativo limpio.
     * Si el mensaje empieza con la palabra clave (ej. "Accidente frente al mercado"),
     * deja "Frente al mercado"; si está en medio, conserva toda la frase.
     */
    private static function extractInfoText(string $raw, string $matchedKeyword): string
    {
        $clean = trim((string) preg_replace('/\s+/u', ' ', $raw));
        if ($clean === '') {
            return 'Reportado por voz.';
        }

        $kwWords = array_values(array_filter(explode(' ', $matchedKeyword)));
        if ($kwWords) {
            $accentMap = [
                'a' => '[aá]', 'e' => '[eé]', 'i' => '[ií]',
                'o' => '[oó]', 'u' => '[uúü]',
            ];
            $wordPatterns = array_map(static function (string $w) use ($accentMap): string {
                $quoted = preg_quote($w, '/');
                return strtr($quoted, $accentMap);
            }, $kwWords);
            $leadingPattern = '/^(?:(?:hay|un|una|el|la|reporto|reportar|atencion|alerta)\s+){0,2}'
                . implode('\s+', $wordPatterns)
                . '\b[\s,.:;\-]*/iu';

            $remainder = trim((string) preg_replace($leadingPattern, '', $clean, 1));
            if (mb_strlen($remainder) >= 5) {
                $clean = $remainder;
            } elseif (self::normalize($clean) === $matchedKeyword) {
                return 'Reportado por voz.';
            }
        }

        $first = mb_strtoupper(mb_substr($clean, 0, 1));
        $rest = mb_substr($clean, 1);
        return mb_substr($first . $rest, 0, 250);
    }

    /**
     * Transcribe un archivo de audio con OpenAI Whisper si el servidor tiene OPENAI_API_KEY.
     */
    public static function transcribeAudioWithOpenAI(string $path, string $apiKey): string
    {
        if ($apiKey === '' || !is_file($path) || !is_readable($path)) {
            return '';
        }
        $bytes = @file_get_contents($path);
        if ($bytes === false || $bytes === '' || strlen($bytes) > 6 * 1024 * 1024) {
            return '';
        }

        $boundary = bin2hex(random_bytes(20));
        $filename = basename($path);
        $body = "--{$boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nwhisper-1\r\n";
        $body .= "--{$boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\nes\r\n";
        $body .= "--{$boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{$filename}\"\r\n";
        $body .= "Content-Type: application/octet-stream\r\n\r\n{$bytes}\r\n--{$boundary}--\r\n";

        $context = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Authorization: Bearer {$apiKey}\r\nContent-Type: multipart/form-data; boundary={$boundary}",
                'content' => $body,
                'timeout' => 18,
                'ignore_errors' => true,
            ],
        ]);
        $resp = @file_get_contents('https://api.openai.com/v1/audio/transcriptions', false, $context);
        if ($resp === false) {
            return '';
        }
        $data = json_decode($resp, true);
        return is_array($data) ? trim((string) ($data['text'] ?? '')) : '';
    }
}
