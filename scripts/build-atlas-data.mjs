/**
 * Builds the offline ATLAS basemap dataset used by the in-house map engine.
 *
 * Everything is derived from public-domain / open datasets that are bundled at
 * build time, so the running app never calls Google Maps, Mapbox, CARTO,
 * OpenStreetMap tile servers, Nominatim or any other map API.
 *
 *   source data (node_modules)              ->  compact runtime dataset
 *   ----------------------------------------------------------------
 *   world-atlas/land-110m.json                   server/map/data/basemap.json   (land)
 *   world-atlas/countries-110m.json              server/map/data/basemap.json   (country borders)
 *   @geo-maps/earth-lands-50m                    server/map/data/basemap.json   (detailed coastline)
 *   @geo-maps/earth-lakes-50m                    server/map/data/basemap.json   (lakes)
 *   @geo-maps/earth-rivers-50m                   server/map/data/basemap.json   (rivers)
 *   all-the-cities                               server/map/data/cities.json    (135k cities)
 *   world-countries                              server/map/data/countries.json (admin selector)
 *
 * Usage: node scripts/build-atlas-data.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const OUT_DIR = path.resolve('server/map/data');
fs.mkdirSync(OUT_DIR, { recursive: true });

const round = (n, p = 5) => Number(n.toFixed(p));

function ringBBox(ring) {
  let w = 180;
  let s = 90;
  let e = -180;
  let n = -90;
  for (const [lng, lat] of ring) {
    if (lng < w) w = lng;
    if (lng > e) e = lng;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

function mergeBBox(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** Ramer-Douglas-Peucker simplification (degrees). */
function simplifyRing(points, tolerance) {
  if (points.length < 4) return points;
  const sqTol = tolerance * tolerance;
  const first = 0;
  const last = points.length - 1;
  const keep = new Uint8Array(points.length);
  keep[first] = 1;
  keep[last] = 1;
  const stack = [[first, last]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let maxDist = 0;
    let index = -1;
    const [x1, y1] = points[start];
    const [x2, y2] = points[end];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    for (let i = start + 1; i < end; i += 1) {
      const [px, py] = points[i];
      let dist;
      if (lenSq === 0) {
        dist = (px - x1) * (px - x1) + (py - y1) * (py - y1);
      } else {
        let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
        const projX = x1 + t * dx;
        const projY = y1 + t * dy;
        dist = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      }
      if (dist > maxDist) {
        maxDist = dist;
        index = i;
      }
    }
    if (maxDist > sqTol && index !== -1) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push([round(points[i][0]), round(points[i][1])]);
  }
  return out;
}

function polygonsFromGeometry(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function buildPolygonFeatures(geometryCollection, { tolerance, minSpan, nameProp } = {}) {
  const features = [];
  for (const geometry of geometryCollection.geometries || [geometryCollection]) {
    for (const polygon of polygonsFromGeometry(geometry)) {
      const outer = polygon[0];
      if (!outer || outer.length < 4) continue;
      const bbox = ringBBox(outer);
      if (minSpan && (bbox[2] - bbox[0] < minSpan || bbox[3] - bbox[1] < minSpan)) continue;
      let ring = outer.map(([lng, lat]) => [lng, lat]);
      // Drop the duplicated closing vertex, the renderer closes paths itself.
      if (ring.length > 1) {
        const [fx] = ring[0];
        const [fy] = ring[0];
        const [lx, ly] = ring[ring.length - 1];
        if (Math.abs(fx - lx) < 1e-9 && Math.abs(fy - ly) < 1e-9) ring = ring.slice(0, -1);
      }
      ring = simplifyRing(ring, tolerance);
      if (ring.length < 3) continue;
      const item = { b: ringBBox(ring).map((v) => round(v, 4)), r: ring };
      if (nameProp && geometry[nameProp] !== undefined) item.n = geometry[nameProp];
      features.push(item);
    }
  }
  return features;
}

function loadGeoMaps(name) {
  const dir = path.resolve('node_modules', '@geo-maps', name);
  const file = path.join(dir, 'map.geo.json');
  console.log(`  · reading ${name} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

console.log('ATLAS data build');

// ---------------------------------------------------------------- countries
const worldCountries = require('world-countries');
const isoByNumeric = new Map();
for (const country of worldCountries) {
  isoByNumeric.set(String(Number(country.ccn3)).padStart(3, '0'), country);
}

const topoCountries = require('world-atlas/countries-110m.json');
const { feature } = require('topojson-client');
const countryFeatures = feature(topoCountries, topoCountries.objects.countries).features;
const countries = [];
for (const item of countryFeatures) {
  const numeric = String(Number(item.id)).padStart(3, '0');
  const meta = isoByNumeric.get(numeric);
  const name = item.properties?.name || meta?.name?.common || 'Unknown';
  const rings = [];
  let bbox = null;
  for (const polygon of polygonsFromGeometry(item.geometry)) {
    const outer = polygon[0];
    if (!outer || outer.length < 4) continue;
    const ring = simplifyRing(outer.slice(0, -1).map(([lng, lat]) => [lng, lat]), 0.02);
    if (ring.length < 3) continue;
    rings.push(ring);
    bbox = bbox ? mergeBBox(bbox, ringBBox(ring)) : ringBBox(ring);
  }
  if (!rings.length || !bbox) continue;
  countries.push({
    name,
    iso2: meta?.cca2 || '',
    c: [round((bbox[0] + bbox[2]) / 2, 4), round((bbox[1] + bbox[3]) / 2, 4)],
    b: bbox.map((v) => round(v, 4)),
    r: rings,
  });
}
console.log(`  · countries: ${countries.length}`);

// --------------------------------------------------------------------- land
// 110m land gives clean continental shapes at low zoom. The 50m dataset gives
// a much better coastline where taxis actually drive, so both are merged and
// the renderer picks the level of detail from the zoom.
console.log('  · coastline (50m)');
let land = [];
try {
  const detailed = loadGeoMaps('earth-lands-50m');
  land = buildPolygonFeatures(detailed, { tolerance: 0.0018, minSpan: 0.02 });
  console.log(`    land polygons: ${land.length}`);
} catch (error) {
  console.warn('    detailed coastline missing, using 110m land:', error.message);
  const topoLand = require('world-atlas/land-110m.json');
  land = feature(topoLand, topoLand.objects.land).features.flatMap((f) =>
    polygonsFromGeometry(f.geometry).map((p) => p[0])
  ).map((outer) => {
    const ring = simplifyRing(outer.slice(0, -1).map(([lng, lat]) => [lng, lat]), 0.01);
    return { b: ringBBox(ring).map((v) => round(v, 4)), r: ring };
  }).filter((item) => item.r.length >= 3);
}

// -------------------------------------------------------------------- lakes
console.log('  · lakes (50m)');
const lakes = [];
try {
  const lakeData = loadGeoMaps('earth-lakes-50m');
  const lakeFeatures = buildPolygonFeatures(lakeData, { tolerance: 0.004, minSpan: 0.12 });
  for (const item of lakeFeatures) lakes.push(item);
  console.log(`    lakes: ${lakes.length}`);
} catch (error) {
  console.warn('    skipped lakes:', error.message);
}

// ------------------------------------------------------------------- rivers
console.log('  · rivers (50m)');
const rivers = [];
try {
  const riverData = loadGeoMaps('earth-rivers-50m');
  for (const geometry of riverData.geometries || []) {
    const lines = [];
    for (const polygon of polygonsFromGeometry(geometry)) {
      if (polygon[0]?.length >= 4) lines.push(polygon[0]);
    }
    for (const line of lines) {
      if (!line || line.length < 2) continue;
      const simplified = simplifyRing(line.map(([lng, lat]) => [lng, lat]), 0.004);
      if (simplified.length < 3) continue;
      const bbox = ringBBox(simplified);
      if (bbox[2] - bbox[0] < 0.12 && bbox[3] - bbox[1] < 0.12) continue;
      rivers.push({ b: bbox.map((v) => round(v, 4)), l: simplified });
    }
  }
  console.log(`    rivers: ${rivers.length}`);
} catch (error) {
  console.warn('    skipped rivers:', error.message);
}

const basemap = { land, countries, lakes, rivers };
const basemapPath = path.join(OUT_DIR, 'basemap.json');
fs.writeFileSync(basemapPath, JSON.stringify(basemap));
console.log(`  ✓ basemap.json ${(fs.statSync(basemapPath).size / 1e6).toFixed(2)} MB`);

// -------------------------------------------------------------------- cities
const allCities = require('all-the-cities');
const cityRows = [];
for (const city of allCities) {
  const [lng, lat] = city.loc.coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
  const isAdminCentre = typeof city.featureCode === 'string' && city.featureCode.startsWith('PPLA');
  const population = Number(city.population) || 0;
  if (population < 3000 && !isAdminCentre) continue;
  cityRows.push([
    city.name,
    round(lat, 4),
    round(lng, 4),
    population,
    city.country,
    city.featureCode || 'PPL',
  ]);
}
cityRows.sort((a, b) => b[3] - a[3]);
const citiesPath = path.join(OUT_DIR, 'cities.json');
fs.writeFileSync(citiesPath, JSON.stringify({ cities: cityRows }));
console.log(`  ✓ cities.json ${cityRows.length} places, ${(fs.statSync(citiesPath).size / 1e6).toFixed(2)} MB`);

// -------------------------------------------------------- country selector
const countryMeta = worldCountries
  .map((country) => ({
    iso2: country.cca2,
    name: country.name.common,
    capital: country.capital?.[0] || '',
    lat: round(country.latlng?.[0] ?? 0, 4),
    lng: round(country.latlng?.[1] ?? 0, 4),
    region: country.region || '',
  }))
  .filter((country) => country.iso2)
  .sort((a, b) => a.name.localeCompare(b.name));
const countryMetaPath = path.join(OUT_DIR, 'countries.json');
fs.writeFileSync(countryMetaPath, JSON.stringify({ countries: countryMeta }));
console.log(`  ✓ countries.json ${countryMeta.length} countries`);

const total = ['basemap.json', 'cities.json', 'countries.json']
  .map((file) => fs.statSync(path.join(OUT_DIR, file)).size)
  .reduce((a, b) => a + b, 0);
console.log(`ATLAS data ready → ${OUT_DIR} (${(total / 1e6).toFixed(2)} MB)`);
