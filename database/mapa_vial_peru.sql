-- ============================================================================
-- Radar Perú - Mapa Vial Diferenciador (Rompemuelles/Baches y Calles Inundadas)
-- Agrega 'speed_bump' a radars.type y 'flooded_street' a traffic_reports.category.
-- Seguro de re-ejecutar en phpMyAdmin.
-- ============================================================================
SET NAMES utf8mb4;

ALTER TABLE radars
  MODIFY COLUMN type ENUM(
    'speed_camera',
    'mobile_radar',
    'red_light_camera',
    'police_control',
    'school_zone',
    'hazard',
    'toll_booth',
    'speed_bump'
  ) NOT NULL DEFAULT 'speed_camera';

ALTER TABLE traffic_reports
  MODIFY COLUMN category ENUM(
    'congestion',
    'accident',
    'broken_vehicle',
    'road_closed',
    'construction',
    'detour',
    'weather',
    'flooded_street'
  ) NOT NULL DEFAULT 'congestion';
