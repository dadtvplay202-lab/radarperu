-- Radar Perú: Grifos adicionales de Huaura y corredor Huaura - Santa María - Sayán
-- (Se insertan automáticamente al cargar PlacesController.php, o puedes importar este SQL manualmente)

INSERT INTO fuel_stations
  (name, brand, latitude, longitude, address, department,
   price_regular, price_premium, price_diesel, price_glp, price_gnv,
   is_24h, verification_status, confirmations, last_updated_at)
VALUES
  ('Grifos Obispo - Huaura', 'Otro', -11.06609, -77.59359, 'Av. San Francisco Mz. D, Urb. La Villa, Huaura', 'Lima', 15.10, 16.80, 15.25, 6.95, NULL, 1, 'verified', 3, NOW()),
  ('Grifo Óvalo Huaura / San Francisco', 'Primax', -11.06501, -77.58817, 'Cruce Av. San Francisco y Panamericana Norte, Huaura', 'Lima', 15.35, 17.05, 15.49, 7.10, 1.75, 1, 'verified', 3, NOW()),
  ('Estación de Servicio Merly - Km 154', 'Petroperú', -11.05580, -77.60260, 'Antigua Panamericana Norte Km 154, Chacaca, Huaura', 'Lima', 15.05, 16.75, 15.20, 6.90, NULL, 1, 'verified', 3, NOW()),
  ('Grifo Huaura Centro - Av. San Martín', 'Repsol', -11.07020, -77.59930, 'Av. San Martín / Puente Viejo, Huaura', 'Lima', 15.29, 16.95, 15.40, 7.05, NULL, 1, 'verified', 3, NOW()),
  ('Grifo Puente Huaura - Panamericana Norte', 'Pecsa', -11.07154, -77.58472, 'Carretera Panamericana Norte altura Puente Huaura', 'Lima', 15.25, 16.90, 15.39, 7.00, 1.72, 1, 'verified', 3, NOW()),
  ('Grifo Desagravio / Acaray - Carretera Sayán', 'Otro', -11.05895, -77.56263, 'Carretera Huaura - Sayán, Sector Desagravio / Acaray', 'Lima', 15.19, 16.85, 15.30, 6.99, NULL, 0, 'verified', 3, NOW()),
  ('Grifo Sagitario - Panamericana Km 150', 'Otro', -11.08480, -77.59740, 'Antigua Panamericana Norte Km 150, Huaura / Santa María', 'Lima', 15.15, 16.80, 15.29, 6.95, 1.70, 1, 'verified', 3, NOW()),
  ('Grifo Diesel Max - Cruz Blanca', 'Otro', -11.09420, -77.59510, 'Av. Cruz Blanca N° 996, Antigua Panamericana Km 151, Santa María', 'Lima', 15.09, 16.79, 15.22, 6.92, 1.69, 1, 'verified', 3, NOW());
