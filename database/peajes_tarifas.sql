-- ============================================================================
-- Radar Perú - Tarifas oficiales de peajes 2026 (OSITRAN / Concesionarias)
-- Formato que lee la app: Tarifas: Livianos S/ X | Pesado 2 ejes S/ Y | Pesado 3 ejes S/ Z
-- Seguro de re-ejecutar: actualiza o agrega la línea de Tarifas sin duplicar.
-- ============================================================================
SET NAMES utf8mb4;

-- 1. DEVIANDES (Carretera Central - Red Vial N°2) | Fuente: deviandes.com
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 8.00 | Pesado 2 ejes S/ 16.00 | Pesado 3 ejes S/ 24.10')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Corcona', 'Peaje Casaracra', 'Peaje Quiulla');

-- 2. LIMA EXPRESA (Vía de Evitamiento / Línea Amarilla) | Vigente desde feb 2026
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 6.30 | Pesado 2 ejes S/ 12.60 | Pesado 3 ejes S/ 18.90')
WHERE type = 'toll_booth'
  AND title IN (
    'Peaje Estadio',
    'Peaje Puente del Ejército',
    'Peaje Salida Separadora Industrial',
    'Peaje Salida de Monterrico (Sentido Norte)',
    'Peaje Vía de Evitamiento - Monterrico (Sentido Sur)'
  );

-- 3. Rutas de Lima (Traspaso a MML - sin cobro de peaje)
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 0.00 (Sin cobro MML) | Pesados S/ 0.00 | Tránsito libre')
WHERE type = 'toll_booth'
  AND title IN ('Peaje (Rutas de Lima)', 'Peaje Arica', 'Peaje Villa', 'Peaje Punta Negra');

-- 4. NORVIAL (Red Vial N°5 - Panamericana Norte / Pasamayo) | Vigente desde jul 2026 (OSITRAN)
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 10.50 | Pesado 2 ejes S/ 21.00 | Pesado 3 ejes S/ 31.50')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Variante de Pasamayo', 'Peaje Serpentín de Pasamayo', 'Peaje El Paraíso', 'Peaje Fortaleza');

-- 5. COVIPERÚ (Red Vial N°6 - Panamericana Sur: Chilca / Jahuay) | Fuente: coviperu.com / OSITRAN
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 19.40 | Pesado 2 ejes S/ 38.80 | Pesado 3 ejes S/ 58.20')
WHERE type = 'toll_booth'
  AND title IN ('Peaje de Chilca', 'Peaje Jahuay', 'Peaje (Concesión COVI Perú (Red Vial N°6))');

-- 6. Autopista del Norte / AUNOR (Red Vial N°4) | Fuente: OSITRAN
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 10.30 | Pesado 2 ejes S/ 20.50 | Pesado 3 ejes S/ 30.80')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Huarmey');

UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 10.70 | Pesado 2 ejes S/ 21.30 | Pesado 3 ejes S/ 32.00')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Vesique', 'Peaje Santa');

-- 7. COVISOL (Autopista del Sol - Trujillo a Sullana) | Vigente desde ene 2026 (OSITRAN)
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 10.30 | Pesado 2 ejes S/ 20.60 | Pesado 3 ejes S/ 30.90')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Chicama', 'Peaje Pacanguilla', 'Peaje Morrope', 'Peaje Bayovar', 'Peaje Sullana', 'Peaje Nuevo Piura');

-- 8. IIRSA Norte (Paita - Yurimaguas) | Vigente desde ene 2026 (iirsanorte.com.pe / OSITRAN)
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 8.70 | Pesado 2 ejes S/ 17.40 | Pesado 3 ejes S/ 26.10')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Paita', 'Peaje Km 50- Chulucanas', 'Peaje Olmos', 'Peaje Pomahuanca', 'Peaje Utcubamba', 'Peaje Pedro Ruiz', 'Peaje Aguas Claras', 'Peaje Moyobamba', 'Peaje Pongo');

-- 9. COVISUR (IIRSA Sur Tramo 5 - Arequipa / Puno) | Fuente: OSITRAN
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 5.00 | Pesado 2 ejes S/ 8.00 | Pesado 3 ejes S/ 12.00')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Variante de Uchumayo', 'Peaje Matarani', 'Peaje Patahuasi', 'Peaje Santa Lucía', 'Peaje Ilave', 'Peaje Caracoto', 'Peaje Ayaviri', 'Peaje El Fiscal');

-- 10. COVINCA (Quilca - Tacna) | Fuente: covinca.co / OSITRAN
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 7.60 | Pesado 2 ejes S/ 15.20 | Pesado 3 ejes S/ 22.80')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Camaná', 'Peaje Ático', 'Peaje Yauca');

UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 7.50 | Pesado 2 ejes S/ 15.10 | Pesado 3 ejes S/ 22.60')
WHERE type = 'toll_booth'
  AND title IN ('Peaje Montalvo', 'Peaje Ilo', 'Peaje Tomasirí');

-- 11. SURVIAL (IIRSA Sur Tramo 1 - Marcona a Urcos) | Fuente: OSITRAN
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 3.90 | Pesado 2 ejes S/ 7.70 | Pesado 3 ejes S/ 11.60')
WHERE type = 'toll_booth'
  AND title IN ('Peaje San Juan de Marcona', 'Peaje Pampa Galeras', 'Peaje Pichirhua');

-- 12. Provías Nacional (Red Vial No Concesionada - tarifa referencial MTC)
UPDATE radars
SET description = CONCAT(SUBSTRING_INDEX(COALESCE(description, ''), CONCAT(CHAR(10), 'Tarifas:'), 1), CHAR(10), 'Tarifas: Livianos S/ 7.50 | Pesado 2 ejes S/ 15.00 | Pesado 3 ejes S/ 22.50')
WHERE type = 'toll_booth'
  AND title IN (
    'Peaje Nazca', 'Peaje Chalhuapuquio', 'Peaje Tambo Grande', 'Peaje Ambo',
    'Peaje Huánuco', 'Peaje Catac', 'Peaje Huacrapuquio', 'Peaje Lunahuaná',
    'Peaje Mocce', 'Peaje Ciudad de Dios', 'Peaje Talara', 'Peaje Cancas',
    'Peaje Saylla', 'Peaje Socos', 'Peaje Macusani', 'Peaje San Gaban',
    'Peaje Planchón', 'Peaje Quincemil', 'Peaje Menocucho', 'Peaje Rumichaca',
    'Peaje Chacapampa'
  );
