/**
 * ATLAS · public map engine API used by the HTTP layer.
 *
 * A scene is a compact, viewport-sized vector description that the browser
 * paints on a canvas. All geometry is generated or read locally on this
 * server — there is no third-party map provider involved.
 */
import {
  type BBox,
  type City,
  type Line,
  type Pt,
  type Ring,
  clampBBox,
  countriesList,
  countryName,
  citiesOfCountry,
  findCityByCountryAndName,
  getCities,
  nearestCities,
  queryCountries,
  queryLakes,
  queryLand,
  queryRivers,
  clipPolygonToBox,
  simplifyRing,
} from './store.ts';
import {
  type FabricScene,
  atlasReverse,
  atlasRoute,
  atlasSearch,
  buildFabric,
} from './fabric.ts';

export const ATLAS_VERSION = '1.0';

export interface SceneLabel {
  n: string;
  x: number;
  y: number;
  k: 'country' | 'city' | 'town' | 'district';
  r: number;
}

export interface SceneRoad {
  c: 1 | 2 | 3 | 4;
  n?: string;
  g: Line;
}

export interface MapScene {
  engine: 'atlas';
  version: string;
  z: number;
  b: BBox;
  land: Ring[];
  water: Ring[];
  rivers: Ring[];
  borders: Ring[];
  urban: Ring[];
  blocks: Ring[];
  parks: Ring[];
  buildings: Ring[];
  roads: SceneRoad[];
  labels: SceneLabel[];
  attribution: string;
  demoFabric: boolean;
}

const sceneCache = new Map<string, MapScene>();
const MAX_CACHE = 160;

function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

function toleranceFor(box: BBox, zoom: number): number {
  const midLat = (box.s + box.n) / 2;
  const mpp = metersPerPixel(midLat, zoom);
  return Math.max(0.000004, (mpp * 1.15) / 111320);
}

function cleanRing(ring: Ring, box: BBox, tolerance: number, minSpanDeg: number): Ring | null {
  if (ring.length < 3) return null;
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
  if (e - w < minSpanDeg && n - s < minSpanDeg) return null;
  void box;
  const simplified = simplifyRing(ring, tolerance);
  if (simplified.length < 3) return null;
  return simplified.map(([lng, lat]) => [Number(lng.toFixed(5)), Number(lat.toFixed(5))]);
}

export function buildScene(rawBox: BBox, rawZoom: number): MapScene {
  const box = clampBBox(rawBox);
  const zoom = Math.max(2, Math.min(18, Math.round(rawZoom * 100) / 100));
  const key = `${zoom}:${box.w.toFixed(4)}:${box.s.toFixed(4)}:${box.e.toFixed(4)}:${box.n.toFixed(4)}`;
  const cached = sceneCache.get(key);
  if (cached) return cached;

  const tolerance = toleranceFor(box, zoom);
  const minSpan = Math.max(0.0015, (metersPerPixel((box.s + box.n) / 2, zoom) * 6) / 111320);

  const land: Ring[] = [];
  for (const feature of queryLand(box)) {
    if (!feature.r) continue;
    land.push(...clipRingSafe(feature.r, box, tolerance, minSpan));
  }

  const water: Ring[] = [];
  const rivers: Ring[] = [];
  if (zoom >= 4.5) {
    for (const feature of queryLakes(box)) {
      if (!feature.r) continue;
      water.push(...clipRingSafe(feature.r, box, tolerance * 1.4, minSpan * 2));
    }
    for (const feature of queryRivers(box)) {
      if (!feature.r) continue;
      rivers.push(...clipRingSafe(feature.r, box, tolerance * 1.6, minSpan * 2));
    }
  }

  const borders: Ring[] = [];
  const labels: SceneLabel[] = [];
  if (zoom <= 7.5) {
    for (const feature of queryCountries(box)) {
      if (!feature.r) continue;
      borders.push(...clipRingSafe(feature.r, box, tolerance * 1.5, minSpan));
    }
  }
  if (zoom <= 5.6) {
    for (const feature of queryCountries(box)) {
      if (!feature.c || !feature.n) continue;
      const [lng, lat] = feature.c;
      if (lng < box.w || lng > box.e || lat < box.s || lat > box.n) continue;
      labels.push({ n: feature.n, x: Number(lng.toFixed(5)), y: Number(lat.toFixed(5)), k: 'country', r: 1 });
    }
  }

  // City labels
  const popThreshold = (() => {
    if (zoom < 3.6) return 4_000_000;
    if (zoom < 5) return 1_200_000;
    if (zoom < 6.5) return 450_000;
    if (zoom < 8) return 140_000;
    if (zoom < 9.5) return 45_000;
    if (zoom < 11) return 15_000;
    if (zoom < 12.5) return 6_000;
    if (zoom < 13.8) return 2_200;
    if (zoom < 15) return 900;
    return 0;
  })();

  const labelCities = nearestCities(
    (box.s + box.n) / 2,
    (box.w + box.e) / 2,
    140,
    Math.max(20, Math.hypot(box.e - box.w, box.n - box.s) * 90)
  );
  for (const city of labelCities) {
    if (city.lng < box.w || city.lng > box.e || city.lat < box.s || city.lat > box.n) continue;
    if (city.pop < popThreshold && city.code !== 'PPLA') continue;
    const rank = city.pop >= 900_000 ? 3 : city.pop >= 90_000 ? 2 : 1;
    labels.push({
      n: city.name,
      x: Number(city.lng.toFixed(5)),
      y: Number(city.lat.toFixed(5)),
      k: rank >= 2 ? 'city' : 'town',
      r: rank,
    });
  }

  const fabric: FabricScene = buildFabric({ box, zoom });

  for (const district of fabric.districts) {
    labels.push({ n: district.n, x: district.x, y: district.y, k: 'district', r: 0 });
  }

  const scene: MapScene = {
    engine: 'atlas',
    version: ATLAS_VERSION,
    z: zoom,
    b: box,
    land,
    water: [...water, ...fabric.water],
    rivers,
    borders,
    urban: fabric.urban,
    blocks: fabric.blocks,
    parks: fabric.parks,
    buildings: fabric.buildings,
    roads: fabric.roads,
    labels,
    attribution: 'Laytons Atlas · Natural Earth / GeoNames',
    demoFabric: true,
  };

  if (sceneCache.size >= MAX_CACHE) {
    const firstKey = sceneCache.keys().next().value;
    if (firstKey) sceneCache.delete(firstKey);
  }
  sceneCache.set(key, scene);
  return scene;
}

function clipRingSafe(
  ring: Ring,
  box: BBox,
  tolerance: number,
  minSpan: number
): Ring[] {
  if (ring.length < 3) return [];
  const clippedRings = clipPolygonToBox(ring, box);
  const out: Ring[] = [];
  for (const clipped of clippedRings) {
    if (clipped.length < 3) continue;
    let w = 180;
    let s = 90;
    let e = -180;
    let n = -90;
    for (const [lng, lat] of clipped) {
      if (lng < w) w = lng;
      if (lng > e) e = lng;
      if (lat < s) s = lat;
      if (lat > n) n = lat;
    }
    if (e - w < minSpan && n - s < minSpan) continue;
    const simplified = simplifyRing(clipped, tolerance);
    if (simplified.length < 3) continue;
    out.push(simplified.map(([lng, lat]) => [Number(lng.toFixed(5)), Number(lat.toFixed(5))]));
  }
  return out;
}

/* -------------------------------------------------------------- public API */

export interface MapCenter {
  lat: number;
  lng: number;
  zoom: number;
  city: string;
  country: string;
  country_iso2: string;
  resolved_from: 'coordinates' | 'city' | 'country' | 'fallback';
}

export function resolveMapCenter(settings: Record<string, string>): MapCenter {
  const lat = Number(settings.map_center_lat);
  const lng = Number(settings.map_center_lng);
  const zoom = Number(settings.map_default_zoom);
  const countrySetting = String(settings.country || '').trim();
  const citySetting = String(settings.map_city || settings.city || '').trim();

  const iso2Setting = String(settings.map_country_iso2 || '').trim().toUpperCase();
  const countryMatch =
    countriesList().find((country) => country.iso2.toUpperCase() === iso2Setting) ||
    countriesList().find(
      (country) =>
        country.name.toLowerCase() === countrySetting.toLowerCase() ||
        country.iso2.toLowerCase() === countrySetting.toLowerCase()
    );
  const iso2 = countryMatch?.iso2 || iso2Setting || '';

  if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
    const near = nearestCities(lat, lng, 1, 60)[0];
    return {
      lat,
      lng,
      zoom: Number.isFinite(zoom) && zoom >= 3 && zoom <= 18 ? zoom : 13,
      city: citySetting || near?.name || '',
      country: countryMatch?.name || (near ? countryName(near.cc) : countrySetting),
      country_iso2: iso2 || near?.cc || '',
      resolved_from: 'coordinates',
    };
  }

  if (citySetting) {
    const city = findCityByCountryAndName(iso2, citySetting);
    if (city) {
      return {
        lat: city.lat,
        lng: city.lng,
        zoom: Number.isFinite(zoom) && zoom >= 3 && zoom <= 18 ? zoom : 13,
        city: city.name,
        country: countryName(city.cc),
        country_iso2: city.cc,
        resolved_from: 'city',
      };
    }
  }

  if (iso2) {
    const city = citiesOfCountry(iso2, 1)[0];
    if (city) {
      return {
        lat: city.lat,
        lng: city.lng,
        zoom: Number.isFinite(zoom) && zoom >= 3 && zoom <= 18 ? zoom : 12,
        city: city.name,
        country: countryName(city.cc),
        country_iso2: city.cc,
        resolved_from: 'country',
      };
    }
  }

  const fallbackCity: City = getCities().find((city) => city.cc === 'QA') || getCities()[0];
  return {
    lat: fallbackCity.lat,
    lng: fallbackCity.lng,
    zoom: 13,
    city: fallbackCity.name,
    country: countryName(fallbackCity.cc),
    country_iso2: fallbackCity.cc,
    resolved_from: 'fallback',
  };
}

/**
 * Search settings for the configured country: the bias defaults to the map
 * centre and results are scoped to the country chosen in the admin console, so
 * "Airport" does not return a town on another continent.
 */
export function searchContext(settings: Record<string, string>) {
  const center = resolveMapCenter(settings);
  return {
    bias: { lat: center.lat, lng: center.lng },
    scope: {
      countryIso2: (center.country_iso2 || settings.map_country_iso2 || '').toUpperCase() || undefined,
      city: center.city || settings.map_city || '',
    },
  };
}

export function mapSearch(
  query: string,
  bias?: { lat: number; lng: number },
  scope?: { countryIso2?: string; city?: string }
) {
  return atlasSearch(query, bias, scope);
}

export function mapReverse(lat: number, lng: number) {
  return atlasReverse(lat, lng);
}

export function mapRoute(oLat: number, oLng: number, dLat: number, dLng: number) {
  return atlasRoute(oLat, oLng, dLat, dLng);
}

export function mapCountries() {
  return countriesList();
}

export function mapCities(countryIso2: string, limit = 500) {
  return citiesOfCountry(countryIso2, limit).map((city) => ({
    name: city.name,
    lat: city.lat,
    lng: city.lng,
    population: city.pop,
  }));
}

export function mapAttribution(): string {
  return 'Laytons Atlas · base data © Natural Earth (public domain) / GeoNames (CC BY 4.0)';
}

export type { Pt, Ring, BBox, City };
