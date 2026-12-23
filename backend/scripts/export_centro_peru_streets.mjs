/**
 * Extrae TODAS las carreteras (Carretera Central), avenidas, jirones y calles con nombre
 * desde Lima Este (Chaclacayo / Chosica) hasta Huancayo:
 *   Chaclacayo -> Chosica -> Santa Eulalia -> Ricardo Palma -> Cocachacra ->
 *   Matucana -> San Mateo -> Ticlio -> La Oroya -> Jauja -> Concepción -> Huancayo.
 *
 * Genera `deploy_hosting/lima_este_centro_huancayo_streets.sql`.
 *
 * Uso: node backend/scripts/export_centro_peru_streets.mjs
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { createRequire } from 'module';

const require = createRequire('file:///g:/Sistema%20maps%20Radar/radarperu/frontend/package.json');
const { PbfReader } = require('pbf');
const { VectorTile } = require('@mapbox/vector-tile');

const CLASS_SPEED = {
  motorway: 80,
  trunk: 65,
  primary: 50,
  secondary: 50,
  tertiary: 40,
  minor: 30,
  service: 25,
  track: 25,
};

const CLASS_PRIORITY = {
  motorway: 5,
  trunk: 4,
  primary: 3,
  secondary: 2,
  tertiary: 1,
  minor: 0,
};

const CORRIDOR_BOXES = [
  { name: 'Chaclacayo - Chosica - Santa Eulalia - Matucana', minLat: -12.10, maxLat: -11.75, minLng: -76.84, maxLng: -76.25 },
  { name: 'San Mateo - Ticlio - Morococha - La Oroya', minLat: -11.90, maxLat: -11.45, minLng: -76.35, maxLng: -75.80 },
  { name: 'La Oroya - Jauja - Concepción - Huancayo', minLat: -12.18, maxLat: -11.55, minLng: -75.92, maxLng: -75.10 },
];

function lon2tile(lon, z) {
  return Math.floor(((lon + 180) / 360) * (1 << z));
}
function lat2tile(lat, z) {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * (1 << z));
}
function tile2lon(x, z) {
  return (x / (1 << z)) * 360 - 180;
}
function tile2lat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / (1 << z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function sqlEscape(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r|\n/g, ' ')
    .trim();
}

async function getTileUrlTemplate() {
  const res = await fetch('https://tiles.openfreemap.org/planet');
  const json = await res.json();
  return json.tiles[0];
}

async function main() {
  const template = await getTileUrlTemplate();
  console.log('Fuente vectorial:', template);

  const z = 14;
  const tileSet = new Set();
  const coords = [];

  for (const box of CORRIDOR_BOXES) {
    const minX = lon2tile(box.minLng, z);
    const maxX = lon2tile(box.maxLng, z);
    const minY = lat2tile(box.maxLat, z);
    const maxY = lat2tile(box.minLat, z);
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        const k = `${x}|${y}`;
        if (!tileSet.has(k)) {
          tileSet.add(k);
          coords.push({ x, y });
        }
      }
    }
  }

  console.log(`Descargando ${coords.length} teselas z=${z} (Chaclacayo -> Chosica -> Matucana -> La Oroya -> Jauja -> Huancayo)...`);

  const cells = new Map();
  let fetched = 0;
  let featuresRead = 0;

  const CONCURRENCY = 28;
  let idx = 0;

  async function worker() {
    while (idx < coords.length) {
      const { x, y } = coords[idx++];
      const url = template.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        let buf = Buffer.from(await res.arrayBuffer());
        if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
          buf = zlib.gunzipSync(buf);
        }
        const tile = new VectorTile(new PbfReader(buf));
        const layer = tile.layers.transportation_name;
        fetched += 1;
        if (!layer) continue;

        const extent = layer.extent || 4096;
        for (let i = 0; i < layer.length; i += 1) {
          const feat = layer.feature(i);
          const props = feat.properties || {};
          const cls = String(props.class || '');
          if (!(cls in CLASS_PRIORITY)) continue;
          const name = String(props['name:es'] || props['name:latin'] || props.name || '').trim();
          if (name.length < 3) continue;

          const geom = feat.loadGeometry();
          if (!geom || !geom.length || !geom[0].length) continue;
          featuresRead += 1;

          const line = geom[0];
          const sampleIndices =
            line.length <= 2
              ? [0]
              : [0, Math.floor(line.length / 2), line.length - 1];

          for (const si of sampleIndices) {
            const pt = line[si];
            const px = x + pt.x / extent;
            const py = y + pt.y / extent;
            const lat = tile2lat(py, z);
            const lng = tile2lon(px, z);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

            const cellLat = Number(lat.toFixed(3));
            const cellLng = Number(lng.toFixed(3));
            const key = `${cellLat}|${cellLng}`;
            const priority = CLASS_PRIORITY[cls] ?? 0;
            const speed = CLASS_SPEED[cls] ?? 30;

            const prev = cells.get(key);
            if (!prev || priority > prev.priority) {
              cells.set(key, {
                cellLat,
                cellLng,
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                name: name.slice(0, 155),
                hw: cls,
                speed,
                priority,
              });
            }
          }
        }
      } catch {
        // Ignorar tesela vacía
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const rows = Array.from(cells.values());
  const uniqueNames = new Set(rows.map((r) => r.name.toLowerCase())).size;
  console.log(
    `Listo CENTRO: ${fetched}/${coords.length} teselas | ${featuresRead} tramos | ${rows.length} celdas (~100m) | ${uniqueNames} nombres únicos.`
  );

  const outPath = path.resolve(
    'g:/Sistema maps Radar/radarperu/deploy_hosting/lima_este_centro_huancayo_streets.sql'
  );
  const lines = [
    '-- Catálogo de calles, avenidas y Carretera Central: Chaclacayo -> Chosica -> Santa Eulalia -> Matucana -> La Oroya -> Jauja -> Huancayo',
    `-- ${rows.length} celdas viales (~100 m) | ${uniqueNames} nombres únicos de vías`,
    '-- Importar en phpMyAdmin seleccionando tu base de datos dadtvpla_radarperu',
    'SET NAMES utf8mb4;',
    'SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";',
    '',
  ];

  const BATCH = 500;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const values = chunk.map(
      (r) =>
        `(${r.cellLat.toFixed(3)},${r.cellLng.toFixed(3)},${r.lat.toFixed(6)},${r.lng.toFixed(6)},'${sqlEscape(r.name)}','${sqlEscape(r.hw)}',${r.speed},'osm','verified',3,3)`
    );
    lines.push(
      'INSERT IGNORE INTO learned_streets (cell_lat, cell_lng, latitude, longitude, street_name, highway_type, max_speed_kmh, source, validation_status, unique_users_count, samples_count) VALUES\n' +
        values.join(',\n') +
        ';\n'
    );
  }

  fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`SQL generado: ${outPath} (${sizeKb} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
