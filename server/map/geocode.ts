import { db } from '../db.ts';
import { isValidLatLng } from '../geo.ts';
import { atlasReverse, atlasSearch, type PlaceResult } from './fabric.ts';

const USER_AGENT = 'LaytonsTaxi/1.0 (https://laytonstaxi.ca; info@laytonstaxi.ca)';
const PHOTON_URL = 'https://photon.komoot.io/api/';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const TIMEOUT_MS = 2500;
const CACHE_TTL_MS = 10 * 60 * 1000;

/** Truro, Bible Hill, Valley, and nearby Colchester. */
const SERVICE_BBOX = { minLon: -63.55, minLat: 45.22, maxLon: -62.95, maxLat: 45.52 };

type CacheEntry = { at: number; results: PlaceResult[] };
const cache = new Map<string, CacheEntry>();

function cacheGet(key: string): PlaceResult[] | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.results;
}

function cacheSet(key: string, results: PlaceResult[]): void {
  if (cache.size > 400) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, { at: Date.now(), results });
}

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`geocode ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function inServiceArea(lat: number, lng: number): boolean {
  return lng >= SERVICE_BBOX.minLon && lng <= SERVICE_BBOX.maxLon && lat >= SERVICE_BBOX.minLat && lat <= SERVICE_BBOX.maxLat;
}

function formatPhotonAddress(props: Record<string, unknown>): string {
  const house = String(props.housenumber || '').trim();
  const street = String(props.street || '').trim();
  const name = String(props.name || '').trim();
  const city = String(props.city || props.district || 'Truro').trim();
  const streetLine = house && street ? `${house} ${street}` : street;
  const nameIsStreet = name && street && name.toLowerCase() === street.toLowerCase();
  const line =
    name && !nameIsStreet && streetLine && name.toLowerCase() !== streetLine.toLowerCase()
      ? `${streetLine}, ${name}`
      : streetLine || name;
  const parts = [line, city, 'Nova Scotia'].filter(Boolean);
  return [...new Set(parts)].join(', ');
}

function photonKind(props: Record<string, unknown>): PlaceResult['kind'] {
  const type = String(props.type || props.osm_key || '');
  if (type === 'street' || type === 'highway') return 'street';
  if (type === 'city' || type === 'town' || type === 'village') return 'town';
  if (type === 'house' || type === 'housenumber') return 'landmark';
  return 'landmark';
}

function fromPhoton(data: unknown, bias?: { lat: number; lng: number }): PlaceResult[] {
  const features = (data as { features?: Array<{ geometry?: { coordinates?: number[] }; properties?: Record<string, unknown> }> })
    .features;
  if (!Array.isArray(features)) return [];
  const rows: Array<PlaceResult & { dist: number }> = [];
  const seen = new Set<string>();
  for (const feature of features) {
    const coords = feature.geometry?.coordinates;
    const props = feature.properties || {};
    if (!coords || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!isValidLatLng(lat, lng) || !inServiceArea(lat, lng)) continue;
    const state = String(props.state || '');
    const country = String(props.countrycode || props.country || '');
    if (state && !/nova scotia/i.test(state)) continue;
    if (country && !/^(ca|canada)$/i.test(country)) continue;
    const address = formatPhotonAddress(props);
    if (address.length < 3) continue;
    const key = `${address.toLowerCase()}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      address,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      kind: photonKind(props),
      city: String(props.city || 'Truro'),
      country: 'Canada',
      dist: bias ? distanceKm(bias.lat, bias.lng, lat, lng) : 0,
    });
  }
  return rows.sort((a, b) => a.dist - b.dist).slice(0, 12).map(({ dist: _d, ...rest }) => rest);
}

function fromNominatim(data: unknown): PlaceResult[] {
  if (!Array.isArray(data)) return [];
  const rows: PlaceResult[] = [];
  const seen = new Set<string>();
  for (const item of data as Array<Record<string, unknown>>) {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!isValidLatLng(lat, lng) || !inServiceArea(lat, lng)) continue;
    const address = String(item.display_name || item.name || '').trim();
    if (address.length < 3) continue;
    const key = `${address.toLowerCase()}|${lat.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const type = String(item.addresstype || item.type || '');
    rows.push({
      address,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      kind: /street|road|residential|tertiary|secondary|primary/.test(type) ? 'street' : 'landmark',
      city: 'Truro',
      country: 'Canada',
    });
    if (rows.length >= 8) break;
  }
  return rows;
}

async function photonSearch(query: string, bias?: { lat: number; lng: number }): Promise<PlaceResult[]> {
  const phrases = /truro/i.test(query) ? [query] : [`${query}, Truro`, query];
  const groups: PlaceResult[] = [];
  for (const phrase of phrases) {
    const params = new URLSearchParams({
      q: phrase,
      limit: '30',
      lang: 'en',
      bbox: `${SERVICE_BBOX.minLon},${SERVICE_BBOX.minLat},${SERVICE_BBOX.maxLon},${SERVICE_BBOX.maxLat}`,
    });
    if (bias && isValidLatLng(bias.lat, bias.lng)) {
      params.set('lat', String(bias.lat));
      params.set('lon', String(bias.lng));
    }
    const data = await fetchJson(`${PHOTON_URL}?${params.toString()}`);
    groups.push(...fromPhoton(data, bias));
    if (groups.length >= 8) break;
  }
  return merge([groups]);
}

async function nominatimSearch(query: string): Promise<PlaceResult[]> {
  const params = new URLSearchParams({
    format: 'jsonv2',
    q: query,
    countrycodes: 'ca',
    viewbox: `${SERVICE_BBOX.minLon},${SERVICE_BBOX.maxLat},${SERVICE_BBOX.maxLon},${SERVICE_BBOX.minLat}`,
    bounded: '1',
    limit: '8',
    addressdetails: '0',
  });
  const data = await fetchJson(`${NOMINATIM_URL}?${params.toString()}`);
  return fromNominatim(data);
}

function previousRideMatches(query: string): PlaceResult[] {
  try {
    const like = `%${query}%`;
    const rows = db
      .prepare(
        `SELECT pickup_address AS address, pickup_lat AS lat, pickup_lng AS lng FROM rides
         WHERE pickup_address LIKE ?
         UNION
         SELECT destination_address AS address, destination_lat AS lat, destination_lng AS lng FROM rides
         WHERE destination_address LIKE ?
         LIMIT 4`
      )
      .all(like, like) as Array<{ address: string; lat: number; lng: number }>;
    return rows
      .filter((row) => row.address && isValidLatLng(row.lat, row.lng))
      .map((row) => ({
        address: row.address,
        lat: row.lat,
        lng: row.lng,
        kind: 'landmark' as const,
        city: 'Truro',
        country: 'Canada',
      }));
  } catch {
    return [];
  }
}

function merge(groups: PlaceResult[][]): PlaceResult[] {
  const seen = new Set<string>();
  const out: PlaceResult[] = [];
  for (const group of groups) {
    for (const item of group) {
      const key = item.address.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= 8) return out;
    }
  }
  return out;
}

/** Street and place search for Truro-area bookings. */
export async function searchPlaces(
  query: string,
  bias?: { lat: number; lng: number },
  scope?: { countryIso2?: string; city?: string }
): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const cacheKey = `${trimmed.toLowerCase()}|${bias?.lat.toFixed(3) || ''}|${bias?.lng.toFixed(3) || ''}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const local = atlasSearch(trimmed, bias, scope);
  const history = previousRideMatches(trimmed);

  let live: PlaceResult[] = [];
  try {
    live = await photonSearch(trimmed, bias);
  } catch {
    try {
      live = await nominatimSearch(trimmed);
    } catch {
      live = [];
    }
  }

  const results = merge([live, history, local.filter((item) => item.kind === 'street' || item.kind === 'landmark')]);
  if (results.length === 0) {
    const fallback = merge([history, local]);
    cacheSet(cacheKey, fallback);
    return fallback;
  }
  cacheSet(cacheKey, results);
  return results;
}

export interface ReverseAddress {
  formatted_address: string;
  street: string;
  house_number: string;
  city: string;
  country: string;
  /** Coordinate the address belongs to. May differ from the GPS reading. */
  lat: number;
  lng: number;
  /** Metres from the GPS reading to that address point. */
  distance_m: number;
  source: 'photon' | 'nominatim' | 'atlas';
}

const reverseCache = new Map<string, { at: number; hit: ReverseAddress }>();

function formatHouseAddress(house: string, street: string, city: string, distanceM: number): string {
  const cityName = city || 'Truro';
  const closeEnoughForNumber = distanceM <= 25;
  if (house && street && closeEnoughForNumber) return `${house} ${street}, ${cityName}, Nova Scotia`;
  if (street) {
    return distanceM <= 25 ? `${street}, ${cityName}, Nova Scotia` : `Near ${street}, ${cityName}, Nova Scotia`;
  }
  return '';
}

function asReverse(
  source: ReverseAddress['source'],
  queryLat: number,
  queryLng: number,
  hitLat: number,
  hitLng: number,
  house: string,
  street: string,
  city: string
): ReverseAddress | null {
  if (!isValidLatLng(hitLat, hitLng)) return null;
  const distanceM = Math.round(distanceKm(queryLat, queryLng, hitLat, hitLng) * 1000);
  if (distanceM > 150) return null;
  const formatted = formatHouseAddress(house, street, city, distanceM);
  if (!formatted) return null;
  return {
    formatted_address: formatted,
    street,
    house_number: distanceM <= 25 ? house : '',
    city: city || 'Truro',
    country: 'Canada',
    lat: Number(hitLat.toFixed(6)),
    lng: Number(hitLng.toFixed(6)),
    distance_m: distanceM,
    source,
  };
}

async function photonReverse(lat: number, lng: number): Promise<ReverseAddress | null> {
  const data = (await fetchJson(
    `${PHOTON_URL.replace('/api/', '/reverse')}?lat=${lat}&lon=${lng}&lang=en`
  )) as { features?: Array<{ geometry?: { coordinates?: number[] }; properties?: Record<string, unknown> }> };
  const feature = data.features?.[0];
  const coords = feature?.geometry?.coordinates;
  const props = feature?.properties || {};
  if (!coords || coords.length < 2) return null;
  const country = String(props.countrycode || props.country || '');
  const state = String(props.state || '');
  if (country && !/^(ca|canada)$/i.test(country)) return null;
  if (state && !/nova scotia/i.test(state)) return null;
  return asReverse(
    'photon',
    lat,
    lng,
    Number(coords[1]),
    Number(coords[0]),
    String(props.housenumber || '').trim(),
    String(props.street || props.name || '').trim(),
    String(props.city || props.district || 'Truro').trim()
  );
}

async function nominatimReverse(lat: number, lng: number): Promise<ReverseAddress | null> {
  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    zoom: '18',
    lat: String(lat),
    lon: String(lng),
  });
  const data = (await fetchJson(`${NOMINATIM_URL.replace('/search', '/reverse')}?${params.toString()}`)) as {
    lat?: string;
    lon?: string;
    address?: Record<string, string>;
  };
  const address = data.address || {};
  const country = String(address.country_code || address.country || '');
  const state = String(address.state || '');
  if (country && !/^(ca|canada)$/i.test(country)) return null;
  if (state && !/nova scotia/i.test(state)) return null;
  return asReverse(
    'nominatim',
    lat,
    lng,
    Number(data.lat),
    Number(data.lon),
    String(address.house_number || '').trim(),
    String(address.road || address.pedestrian || address.footway || '').trim(),
    String(address.town || address.city || address.village || 'Truro').trim()
  );
}

/**
 * Real street address for a GPS reading.
 * House numbers are only used when the reading is within 25 m of that door,
 * so a rough indoor fix does not get labelled as the neighbour.
 */
export async function reverseAddress(lat: number, lng: number): Promise<ReverseAddress> {
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  const cached = reverseCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.hit;

  let hit: ReverseAddress | null = null;
  try {
    hit = await photonReverse(lat, lng);
  } catch {
    hit = null;
  }
  if (!hit || !hit.house_number) {
    try {
      const alt = await nominatimReverse(lat, lng);
      if (alt && (!hit || alt.distance_m < hit.distance_m || (alt.house_number && !hit.house_number))) hit = alt;
    } catch {
      // keep the photon result
    }
  }

  if (!hit) {
    const atlas = atlasReverse(lat, lng);
    hit = {
      formatted_address: atlas.address,
      street: atlas.street || '',
      house_number: '',
      city: atlas.city || '',
      country: atlas.country || '',
      lat,
      lng,
      distance_m: 0,
      source: 'atlas',
    };
  }

  if (reverseCache.size > 400) {
    const first = reverseCache.keys().next().value;
    if (first) reverseCache.delete(first);
  }
  reverseCache.set(key, { at: Date.now(), hit });
  return hit;
}
