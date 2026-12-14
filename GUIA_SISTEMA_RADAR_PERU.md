# Radar Perú — Guía Completa del Sistema

Documento técnico y operativo con todo lo necesario para administrar, usar, desplegar y mantener **Radar Perú**.

---

## 1. Arquitectura General

- **Frontend**: React 18 + Vite 6 + Leaflet (`react-leaflet` + `leaflet-rotate`) + Lucide Icons.
- **Backend**: PHP 8+ (API REST sin frameworks pesados, conexión PDO a MySQL).
- **Base de datos**: MySQL 8.0+ / MariaDB 10.6+.
- **Mapas y servicios externos**:
  - **OpenStreetMap**: capa base del mapa.
  - **TomTom API** (con `TOMTOM_API_KEY` en `backend/.env`): tráfico en vivo, cálculo de rutas con retraso real y búsqueda de direcciones exactas con número de puerta.
  - **OSRM** (`router.project-osrm.org`): respaldo de enrutamiento y cálculo de desvíos por calles cerradas / avenidas principales.
  - **Overpass (3 espejos en paralelo)** + **Photon** + **Nominatim**: detección de cruces de avenidas (`universitaria con izaguirre`), límites de velocidad de la vía y respaldo de búsqueda.

---

## 2. Funcionalidades Principales

### Navegación GPS y Vista de Conducción
- **GPS libre vs. Viaje en curso**:
  - Con solo GPS activo muestra un **punto azul**.
  - Al presionar **Iniciar viaje** cambia a un **ícono de auto direccional**, hace zoom a nivel de calle (**zoom 18**), activa vista 3D inclinada tipo Waze, rota el mapa rumbo arriba y mantiene la pantalla encendida (*Screen Wake Lock*).
- **Borrado progresivo de la ruta**: la línea azul se recorta automáticamente detrás del vehículo mientras avanza.
- **Recálculo automático**: si el auto se desvía más de **55 m** de la ruta, recalcula automáticamente (con enfriamiento de 12 s) manteniendo la cámara siguiendo al vehículo.
- **Tiempo y hora de llegada en vivo**: descuenta kilómetros y minutos en cada lectura GPS, actualiza `Llegas HH:MM` cada 30 s y refresca el tráfico real de TomTom cada 90 s durante el viaje.

### Modos de Transporte y 3 Opciones de Ruta
- Selector en el planificador: **🚗 Auto**, **🚌 Bus** y **🚶 Caminando**.
- Muestra hasta **3 rutas alternativas** con nombre de vías principales (`por Av. Universitaria y Av. Naranjal`), duración, kilómetros, hora estimada de llegada y semáforo de tráfico (**verde** fluido, **naranja** moderado, **rojo** intenso).
- **Evitación de rejas y calles cerradas**:
  - Prioriza avenidas principales frente a atajos por calles internas.
  - Evita tramos reportados como `road_closed`, `detour` o `construction` grave (`high`/`critical`) generando rodeos hacia avenidas paralelas (`350 m`, `800 m` y `1400 m`).
  - Aprovecha las vías ya recorridas con buena fluidez por otros conductores (`gps_track_points`).

### Buscador Inteligente de Direcciones ([geocoder.js](file:///d:/Alex%20Agromar/Sistema%20Radar%20Peru/Gps/frontend/src/services/geocoder.js))
- **Cruces de avenidas**: entiende `con`, `y`, `e`, `/`, `esquina`, `cruce de` (ej. `universitaria con izaguirre`) consultando el nodo compartido real en 3 espejos de Overpass en paralelo.
- **Direcciones con número y comercios**: consulta en paralelo TomTom (`/api/places/search`, con caché de 24 h en el servidor), Photon y Nominatim; si un número no existe en el mapa, ubica la vía principal.
- **Coordenadas y enlaces**: acepta pegar directamente coordenadas (`-12.1234, -77.0123`) o enlaces de Google Maps.
- **Autocompletado e historial**: sugiere mientras escribes y muestra tus últimas 8 búsquedas al tocar la barra.

### Guía de Voz y Límites de Velocidad
- **Voz en español sincronizada** ([voice.js](file:///d:/Alex%20Agromar/Sistema%20Radar%20Peru/Gps/frontend/src/services/voice.js)):
  - Avanza pasos estrictamente de 1 en 1 cuando el auto llega (`<= 16 m`) o pasa la esquina/giro en U (sin saltar al carril contrario).
  - Aviso previo entre **140–260 m**, aviso inmediato a **≤ 40 m** (`≤ 55 m` si vas a ≥ 50 km/h) y llegada a **≤ 35 m**.
- **Velocidad máxima real de la vía**:
  1. Radar cercano (`<= 350 m`) con límite registrado.
  2. Consulta vehicular a OpenStreetMap (`45 m`, excluyendo ciclovías/veredas) con respaldo en Nominatim.
  3. Reglas MTC Perú por tipo de vía: calles/jirones **30 km/h**, avenidas **50 km/h**, Costa Verde **60 km/h**, Vía Expresa/Evitamiento **80 km/h**, Panamericana/carreteras **100 km/h**.

### Radares, Cámaras y Reportes Comunitarios
- **Alertas solo en tu ruta**:
  - Avisa a **≤ 300 m** por delante únicamente si el radar está sobre tu carril/ruta (`<= 22 m` de la línea azul) y respeta `direction_deg` para no avisar cámaras del carril opuesto.
  - La tarjeta de alerta desaparece automáticamente a los **30 segundos**.
- **Vigencia y moderación comunitaria**:
  - **`road_closed`, `construction`, `detour`**: duran **30 días**. Con **Confirmar (+30d)** se renuevan 30 días más y reinician reportes en contra; con **3 votos "Ya no está"** se eliminan del mapa.
  - **`police_control`, `mobile_radar`, `hazard`**: expiran automáticamente a las **2 horas** sin confirmación y se retiran de inmediato con **1 voto "Ya no está"**.
  - **Cámaras fijas (`speed_camera`, `red_light_camera`, `school_zone`)**: requieren **3 votos** para retirarse.

### Sincronización Gmail y Permisos
- **Cuenta Gmail**: en el menú (`≡`), al vincular un correo se sincronizan **Mi Casa**, **Mi Trabajo**, **Favoritos** y **Cronología** automáticamente entre PC, celular y tablet (`POST /api/sync/profile`).
- **Permisos del dispositivo**: solicita **Ubicación GPS**, **Cámara** y **Audio/Micrófono** al primer ingreso y desde el menú.

### Panel Admin (`/admin`)
- URL dedicada: `https://TU-DOMINIO/admin` (no aparece en el menú de conductores).
- Protegido por **`ADMIN_PIN`** en `backend/.env`.
- Muestra:
  - Dispositivos activos en línea (últimos 5 min), celulares vs. PC, correos Gmail conectados y conteo de permisos (GPS/Cámara/Audio).
  - Lista de cuentas Gmail sincronizadas y sitios guardados.
  - **Mapa Trazado**: mapa en vivo con todos los puntos GPS capturados de los conductores coloreados por velocidad real (verde `≥ 30 km/h`, ámbar `15–29 km/h`, rojo `< 15 km/h`).

---

## 3. Estructura de Archivos en el Hosting (cPanel)

```text
radarperu.dadtvplay.com/
├── .htaccess                      (redirige /api/* -> backend/public/index.php y SPA -> index.html)
├── index.html                     (compilado de frontend/dist/index.html — NUNCA el de desarrollo)
├── manifest.webmanifest
├── assets/
│   ├── index-XXXXX.js
│   └── index-XXXXX.css
├── backend/                       (permisos: carpetas 0755, archivos 0644)
│   ├── .env                       (con punto al inicio; credenciales reales de MySQL, TomTom y ADMIN_PIN)
│   ├── .env.example
│   ├── config/
│   │   ├── Database.php
│   │   └── Env.php
│   ├── public/
│   │   ├── .htaccess
│   │   ├── index.php
│   │   └── uploads/               (fotos de radares)
│   └── src/
│       ├── Controllers/
│       │   ├── AdminController.php
│       │   ├── RadarController.php
│       │   ├── RouteController.php
│       │   ├── SyncController.php
│       │   └── TrafficController.php
│       ├── Helpers/
│       │   └── Http.php
│       └── Services/Traffic/
└── database/
    ├── schema.sql
    └── seed.sql
```

### `.htaccess` de la raíz del subdominio

```apache
DirectoryIndex index.html

<IfModule mod_rewrite.c>
    RewriteEngine On

    RewriteRule ^api(/.*)?$ backend/public/index.php [QSA,L]
    RewriteRule ^uploads/(.*)$ backend/public/uploads/$1 [L]

    RewriteCond %{REQUEST_FILENAME} -f [OR]
    RewriteCond %{REQUEST_FILENAME} -d
    RewriteRule ^ - [L]

    RewriteRule ^ index.html [L]
</IfModule>
```

### Variables en `backend/.env` (sin comillas alrededor de los valores)

```ini
APP_ENV=production
APP_DEBUG=false
CORS_ALLOWED_ORIGIN=https://radarperu.dadtvplay.com

DB_HOST=localhost
DB_PORT=3306
DB_NAME=tu_base_de_datos
DB_USER=tu_usuario_mysql
DB_PASS=tu_clave_mysql

TRAFFIC_PROVIDER=tomtom
TOMTOM_API_KEY=tu_clave_tomtom
TOMTOM_BASE_URL=https://api.tomtom.com/traffic/services

ADMIN_PIN=tu_pin_admin
```

---

## 4. Tablas MySQL (`database/schema.sql`)

| Tabla | Propósito |
|---|---|
| `users` | Conductores y administradores |
| `radars` | Cámaras fijas, radares móviles, controles policiales, zonas escolares y peligros |
| `traffic_reports` | Calles cerradas, obras, desvíos, accidentes y congestión (con `confirmations` y `reports_against`) |
| `saved_routes` | Historial de rutas trazadas |
| `user_sync_profiles` | Sitios guardados (Casa, Trabajo, Favoritos) y cronología por correo Gmail |
| `device_sessions` | Celulares/dispositivos activos, permisos y última ubicación para `/admin` |
| `gps_track_points` | Trazas GPS de conductores para el mapa de `/admin` y aprendizaje de vías fluidas |

*(Nota: `user_sync_profiles`, `device_sessions`, `gps_track_points` y las columnas de votación de `traffic_reports` se crean automáticamente desde PHP si el usuario MySQL tiene permisos `CREATE`/`ALTER`; de lo contrario se importan desde `database/schema.sql`).*

---

## 5. Endpoints de la API (`/api/...`)

- `GET /api/health` — Estado de la API.
- `GET /api/radars` | `POST /api/radars` — Listar y reportar radares/controles.
- `POST /api/radars/{id}/confirm` | `POST /api/radars/{id}/report-removed` | `POST /api/radars/{id}/photo` | `PATCH /api/radars/{id}` | `DELETE /api/radars/{id}` — Confirmar, retirar, subir foto o reubicar.
- `GET /api/traffic/status` | `GET /api/traffic/incidents` | `POST /api/traffic/incidents` — Estado y reportes de tráfico.
- `POST /api/traffic/incidents/{id}/confirm` | `POST /api/traffic/incidents/{id}/clear` — Confirmar (+30 días) o votar retiro (3 votos en cierres/obras).
- `GET /api/places/search?q=...` — Búsqueda de direcciones exactas vía TomTom (caché 24 h).
- `GET /api/routes/calculate` — Cálculo de hasta 3 rutas con tráfico en vivo TomTom (caché 90 s).
- `GET /api/routes` | `POST /api/routes` — Rutas guardadas.
- `GET /api/sync/profile?email=...` | `POST /api/sync/profile` — Sincronización por correo Gmail.
- `POST /api/admin/telemetry` | `GET /api/admin/overview` (`X-Admin-Pin`) — Telemetría y Panel Admin.
- `GET /api/tracks/learned` — Zonas viales fluidas aprendidas de los conductores.

---

## 6. Compilación, Despliegue y Capacidad

### Compilar localmente (Windows PowerShell)
```powershell
cd "d:\Alex Agromar\Sistema Radar Peru\Gps\frontend"
npm.cmd run build
```
*(Usar `npm.cmd` si PowerShell bloquea `npm.ps1`.)*

### Subir actualizaciones al hosting
1. Descomprimir `RadarPeru-subir.zip` en la raíz del subdominio reemplazando `index.html`, `assets/`, `backend/` y `database/` (el ZIP **no** incluye `backend/.env` para proteger tus credenciales de producción).
2. Verificar permisos en cPanel: carpetas `0755`, archivos `0644`.
3. Recargar el navegador con **`Ctrl + F5`** (o abrir en incógnito) para limpiar caché.

### Capacidad recomendada
- **Hosting cPanel compartido actual**: ideal para **15 a 30 conductores activos simultáneos** (y cientos de cuentas registradas).
- Para escalar a **100+ conductores simultáneos**: agregar caché en MySQL para `/api/traffic/incidents` de TomTom (cada 3 min) y migrar a un VPS si cPanel limita procesos PHP.

---

## 7. Aplicación Android Nativa — FADE (APK) y Mejoras Recientes

### Identidad de la App
- **Nombre:** `FADE`
- **Descripción:** *Frecuencia de Alerta y Detección Exacta*
- **Paquete Android (`appId`):** `com.dadtvplay.fade`
- **Tecnología:** Capacitor Android (`frontend/android/`) con ícono oficial FADE (`mdpi` a `xxxhdpi`, fondo `#071226`) y conexión directa al backend `https://radarperu.dadtvplay.com/api` mediante `CapacitorHttp`.

### Funciones agregadas (Web + APK)
1. **Reportes por voz manos libres y revisión en `/admin`:**
   - Botón de micrófono en pantalla y en Modo Conducción (graba audio + transcripción en vivo `es-PE` + coordenadas exactas) enviado a `POST /api/voice-reports` y revisable en `/admin` → pestaña **Audios**.
2. **Calificación de 1 a 5 estrellas al finalizar cada viaje:**
   - Al llegar al destino, finaliza automáticamente el viaje, pide calificación (`POST /api/trip-ratings`) y muestra el promedio en `/admin` → pestaña **Estrellas**.
3. **Límites de velocidad y corrección instantánea:**
   - **Panamericana Norte / Sur (`PE-1N`, `PE-1S`, `PE-1`):** siempre muestra **90 a 100 km/h** en todo el Perú (corrige etiquetas OSM `70` y el prefijo *Avenida Panamericana*).
   - **Corregir límite sin bloqueo:** abre siempre al instante usando la vía actual o coordenadas GPS con botones rápidos (`30, 50, 60, 80, 90, 100 km/h`).
   - En exceso de velocidad y alertas de radar/tráfico, **solo aparece el banner rojo/alerta** (sin repetir el texto en la barra oscura).
4. **Modo sin señal (Offline) y Segundo Plano:**
   - Service Worker (`frontend/public/sw.js` `v3`) con caché automática de hasta 2,500 cuadros OSM, precarga de la ruta en zoom 15 y 17, y `keepBuffer={6}`.
   - Sesión de segundo plano (`backgroundKeepAlive.js`): audio silencioso + `Media Session` en pantalla bloqueada + notificaciones del sistema con vibración.
5. **Compartir y abrir enlaces de Google Maps / Waze:**
   - Endpoint `GET /api/places/resolve-link` para resolver enlaces cortos (`maps.app.goo.gl`, `goo.gl/maps`, `waze.com/ul`, `ul.waze.com`).
   - Botón **Abrir enlace de Google Maps / Waze**, **PWA Share Target** y recepción nativa de `geo:` / `Compartir -> FADE` en `MainActivity.java`.
   - Botones **WhatsApp**, **Copiar link**, **Compartir**, **Maps**, **Waze** y **Otra app (`geo:`)** para compartir cualquier punto marcado.
6. **Navegación, mapa y UX afinados:**
   - **Auto-GPS al abrir:** activa el GPS y centra la ubicación automáticamente al ingresar.
   - **Indicaciones y voz solo al iniciar viaje:** antes de tocar **Iniciar viaje**, el mapa permanece despejado y en silencio.
   - **Alineación exacta de ruta y cámara:** proyección perpendicular del GPS sobre la ruta (`sliceRemainingPolyline`), auto ubicado en el tercio inferior (~66%) a zoom 17 nativo, y vista previa de ruta ampliada (`zoomSnap={0.25}`) con espera de **10 segundos** si tocas la pantalla.
   - **Etiquetas de rutas alternas clicables (`pane="popupPane"`):** siempre encima de íconos/clústeres, separadas entre sí y seleccionables con un toque.
7. **Plugins nativos Android propios (Java):**
   - `DeviceAccountPlugin.java`: selector nativo de cuentas Gmail configuradas en el dispositivo al abrir FADE por primera vez.
   - `NativeVoicePlugin.java`: guía de voz nativa con **Android TextToSpeech** (`es-PE`, canal de navegación `USAGE_ASSISTANCE_NAVIGATION_GUIDANCE`).
   - `MainActivity.java`: respeto automático de barra de estado superior y botones inferiores de Android (`WindowInsetsCompat.Type.systemBars()`).

### Cómo compilar `FADE.apk` en cualquier PC (o en la nube)
- **Automático en GitHub Actions (sin instalar nada):**
  - El workflow `.github/workflows/build-fade-apk.yml` compila y publica `FADE.apk` en **https://github.com/dadtvplay202-lab/radarperu/actions** tras cada `push` a `main` (o ejecutándolo manualmente).
- **Local en Windows (con JDK 21 + Android SDK en `%LOCALAPPDATA%\Android\Sdk`):**
  ```powershell
  cd frontend
  npm.cmd install
  npm.cmd run build
  npx.cmd cap sync android
  cd android
  .\gradlew.bat assembleDebug --no-daemon
  # APK generado en: frontend\android\app\build\outputs\apk\debug\app-debug.apk
  ```

