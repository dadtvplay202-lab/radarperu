-- Radar Perú: Grifos de Huacho y Hualmay con precios de referencia (S/ por galón)
-- (Se insertan automáticamente una sola vez al cargar PlacesController.php)

INSERT INTO fuel_stations
  (name, brand, latitude, longitude, address, department,
   price_regular, price_premium, price_diesel, price_glp, price_gnv,
   is_24h, verification_status, confirmations, last_updated_at)
VALUES
  ('Pecsa – Calle Domingo Coloma', 'Pecsa', -11.10645, -77.60599, 'Calle Domingo Coloma, Huacho', 'Lima', 14.89, 16.49, 14.95, 6.89, NULL, 1, 'verified', 3, NOW()),
  ('Pecsa – Av. San Martín', 'Pecsa', -11.10551, -77.60561, 'Av. San Martín, Huacho', 'Lima', 14.95, 16.59, 14.99, 6.95, NULL, 1, 'verified', 3, NOW()),
  ('Puma – Av. Francisco Vidal', 'Otro', -11.11040, -77.60586, 'Av. Francisco Vidal, Huacho', 'Lima', 14.69, 16.19, 14.79, 6.79, NULL, 1, 'verified', 3, NOW()),
  ('Grifo Zucchetti – Av. Echenique', 'Otro', -11.11411, -77.61013, 'Av. Echenique, Huacho', 'Lima', 14.59, 16.09, 14.69, 6.75, NULL, 1, 'verified', 3, NOW()),
  ('Primax – Av. Túpac Amaru', 'Primax', -11.10766, -77.59683, 'Av. Túpac Amaru, Huacho', 'Lima', 15.19, 16.89, 15.29, 7.05, NULL, 1, 'verified', 3, NOW()),
  ('Repsol – Panamericana Norte Huacho', 'Repsol', -11.10787, -77.59517, 'Panamericana Norte, Huacho', 'Lima', 15.15, 16.79, 15.25, 6.99, NULL, 1, 'verified', 3, NOW()),
  ('Pecsa – Panamericana Norte Huacho', 'Pecsa', -11.11120, -77.59474, 'Panamericana Norte, Huacho', 'Lima', 14.99, 16.65, 15.10, 6.95, NULL, 1, 'verified', 3, NOW()),
  ('Primax – Panamericana Norte Sur', 'Primax', -11.11337, -77.59456, 'Panamericana Norte, Óvalo Huacho', 'Lima', 15.25, 16.95, 15.35, 7.09, NULL, 1, 'verified', 3, NOW()),
  ('Primax – Cruz Blanca Panamericana', 'Primax', -11.11318, -77.59307, 'Carretera Panamericana Norte, Cruz Blanca, Huacho', 'Lima', 15.20, 16.89, 15.29, 7.05, NULL, 1, 'verified', 3, NOW()),
  ('Grifo Hualmay – Jr. Pedro Reyes', 'Otro', -11.10229, -77.61671, 'Jr. Pedro Reyes, Hualmay, Huacho', 'Lima', 14.49, 15.99, 14.59, 6.69, NULL, 0, 'verified', 3, NOW());
