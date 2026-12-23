-- Optimización de índices MySQL para Radar Perú (escala nacional)
-- Ejecutar en phpMyAdmin solo si tu usuario MySQL de cPanel no tiene permiso ALTER desde PHP.
-- (Si sí tiene permiso ALTER, RoadKnowledgeController crea el índice FULLTEXT automáticamente).

ALTER TABLE learned_streets
  ADD FULLTEXT INDEX ft_learned_street_name (street_name);

ALTER TABLE gps_track_points
  ADD INDEX idx_track_recorded_at (recorded_at);
