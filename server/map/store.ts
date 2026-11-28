/**
 * ATLAS · geometry + dataset store for the in-house map engine.
 *
 * The app owns its base map: vector data is bundled at build time and served
 * by this process. No Google Maps, Mapbox, CARTO or OpenStreetMap tile server
 * is contacted at runtime.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export type Pt = [number, number];
export type Ring = Pt[];
export type Line = Pt[];

export interface BBox {
  w: number;
  s: number;
  e: number;
  n: number;
}

export interface RawFeature {
  b: [number, number, number, number];
  r?: Ring;
  l?: Line;
  n?: string;
  iso2?: string;
  c?: Pt;
}

export interface City {
  id: number;
  name: string;
  lat: number;
  lng: number;
  pop: number;
  cc: string;
  code: string;
  angle: number;
  cos: number;
  sin: number;
  spacing: number;
  radius: number;
}

export interface CountryMeta {
  iso2: string;
  name: string;
  capital: string;
  lat: number;
  lng: number;
  region: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'server/map/data');

let basemapCache: {
  land: RawFeature[];
  countries: RawFeature[];
  lakes: RawFeature[];
  rivers: RawFeature[];
} | null = null;
let citiesCache: City[] | null = null;
let countryMetaCache: CountryMeta[] | null = null;

function readGzJson<T>(file: string): T {
  const gz = path.join(DATA_DIR, `${file}.json.gz`);
  const plain = path.join(DATA_DIR, `${file}.json`);
  const raw = fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)) : fs.readFileSync(plain);
  return JSON.parse(raw.toString('utf8')) as T;
}

/* ------------------------------------------------------------------ geometry */

export function ringBBox(ring: Ring | Line): [number, number, number, number] {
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

export function bboxIntersects(a: BBox, b: [number, number, number, number]): boolean {
  return !(b[2] < a.w || b[0] > a.e || b[3] < a.s || b[1] > a.n);
}

export function expandBBox(box: BBox, deg: number): BBox {
  return { w: box.w - deg, s: box.s - deg, e: box.e + deg, n: box.n + deg };
}

export function clampBBox(box: BBox): BBox {
  return {
    w: Math.max(-180, box.w),
    s: Math.max(-85, box.s),
    e: Math.min(180, box.e),
    n: Math.min(85, box.n),
  };
}

/** Sutherland–Hodgman clip of a polygon ring against the viewport rectangle. */
export function clipRing(ring: Ring, box: BBox): Ring {
  let output: Pt[] = ring;
  const edges: Array<(p: Pt) => boolean> = [
    (p) => p[0] >= box.w,
    (p) => p[0] <= box.e,
    (p) => p[1] >= box.s,
    (p) => p[1] <= box.n,
  ];
  const intersections: Array<(a: Pt, b: Pt) => Pt> = [
    (a, b) => [box.w, a[1] + ((box.w - a[0]) / (b[0] - a[0] || 1e-9)) * (b[1] - a[1])],
    (a, b) => [box.e, a[1] + ((box.e - a[0]) / (b[0] - a[0] || 1e-9)) * (b[1] - a[1])],
    (a, b) => [a[0] + ((box.s - a[1]) / (b[1] - a[1] || 1e-9)) * (b[0] - a[0]), box.s],
    (a, b) => [a[0] + ((box.n - a[1]) / (b[1] - a[1] || 1e-9)) * (b[0] - a[0]), box.n],
  ];

  for (let e = 0; e < 4; e += 1) {
    const inside = edges[e];
    const intersect = intersections[e];
    const input = output;
    output = [];
    if (!input.length) break;
    let prev = input[input.length - 1];
    for (const cur of input) {
      const curIn = inside(cur);
      const prevIn = inside(prev);
      if (curIn) {
        if (!prevIn) output.push(intersect(prev, cur));
        output.push(cur);
      } else if (prevIn) {
        output.push(intersect(prev, cur));
      }
      prev = cur;
    }
  }
  return output;
}

/**
 * Polygon ∩ rectangle clip (Weiler–Atherton style).
 *
 * Continent-scale rings carry hundreds of thousands of vertices; a plain
 * Sutherland–Hodgman pass over them produces self-intersecting rings whose
 * fill/clip regions cancel out on the canvas. Instead we keep only the pieces
 * of the ring that fall inside the box and stitch them together along the box
 * boundary, which always yields a simple, correctly wound polygon.
 */
export function clipPolygonToBox(ring: Ring, box: BBox): Ring[] {
  if (ring.length < 3) return [];

  let minX = 180;
  let minY = 90;
  let maxX = -180;
  let maxY = -90;
  for (const [lng, lat] of ring) {
    if (lng < minX) minX = lng;
    if (lng > maxX) maxX = lng;
    if (lat < minY) minY = lat;
    if (lat > maxY) maxY = lat;
  }
  if (maxX < box.w || minX > box.e || maxY < box.s || minY > box.n) return [];

  // Signed area: tells us which way to walk the box boundary afterwards.
  let area2 = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    area2 += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  const counterClockwise = area2 >= 0;

  const runs: Pt[][] = [];
  let current: Pt[] | null = null;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const seg = clipSegment(ring[j], ring[i], box);
    if (!seg) {
      if (current) {
        runs.push(current);
        current = null;
      }
      continue;
    }
    if (current && samePoint(current[current.length - 1], seg[0])) {
      current.push(seg[1]);
    } else {
      if (current) runs.push(current);
      current = [seg[0], seg[1]];
    }
  }
  if (current) runs.push(current);

  // The ring is closed: merge the last run with the first when they touch.
  if (runs.length > 1) {
    const last = runs[runs.length - 1];
    const first = runs[0];
    if (samePoint(last[last.length - 1], first[0])) {
      runs[0] = [...last, ...first.slice(1)];
      runs.pop();
    }
  }

  const midLng = (box.w + box.e) / 2;
  const midLat = (box.s + box.n) / 2;

  if (!runs.length) {
    // No edge of this ring crosses the viewport: it is either all land or all
    // sea here.
    return pointInRing(midLng, midLat, ring) ? [boxRing(box)] : [];
  }

  const ringClosed = runs.length === 1 && samePoint(runs[0][0], runs[0][runs[0].length - 1]);
  if (ringClosed) {
    return runs[0].length >= 4 ? [dedupe(runs[0])] : [];
  }

  const stitched: Pt[] = [];
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];
    stitched.push(...run);
    const next = runs[(i + 1) % runs.length];
    const from = run[run.length - 1];
    const to = next[0];
    if (!samePoint(from, to)) {
      stitched.push(...boundaryWalk(from, to, box, counterClockwise));
    }
  }

  const cleaned = dedupe(stitched);
  if (cleaned.length < 4) return [];

  let outArea = 0;
  for (let i = 0, j = cleaned.length - 1; i < cleaned.length; j = i, i += 1) {
    outArea += cleaned[j][0] * cleaned[i][1] - cleaned[i][0] * cleaned[j][1];
  }
  if (Math.abs(outArea / 2) < 1e-12) return [];
  return [cleaned];
}

function boxRing(box: BBox): Ring {
  return [
    [box.w, box.s],
    [box.e, box.s],
    [box.e, box.n],
    [box.w, box.n],
    [box.w, box.s],
  ];
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

function dedupe(points: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const point of points) {
    if (!out.length || !samePoint(out[out.length - 1], point)) out.push(point);
  }
  if (out.length > 1 && samePoint(out[0], out[out.length - 1])) out.pop();
  return out;
}

/** Liang–Barsky segment clip; returns the inside piece or null. */
function clipSegment(a: Pt, b: Pt, box: BBox): [Pt, Pt] | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, a[0] - box.w],
    [dx, box.e - a[0]],
    [-dy, a[1] - box.s],
    [dy, box.n - a[1]],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-15) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  if (t1 - t0 < 1e-12) return null;
  return [
    [a[0] + dx * t0, a[1] + dy * t0],
    [a[0] + dx * t1, a[1] + dy * t1],
  ];
}

/** Walk along the box boundary from `from` to `to`, emitting corner points. */
function boundaryWalk(from: Pt, to: Pt, box: BBox, counterClockwise: boolean): Pt[] {
  const corners: Pt[] = [
    [box.w, box.s],
    [box.e, box.s],
    [box.e, box.n],
    [box.w, box.n],
  ];
  const width = box.e - box.w;
  const height = box.n - box.s;
  const perimeter = 2 * (width + height);

  const project = (point: Pt): Pt => {
    const dl = Math.abs(point[0] - box.w);
    const dr = Math.abs(point[0] - box.e);
    const db = Math.abs(point[1] - box.s);
    const dt = Math.abs(point[1] - box.n);
    const min = Math.min(dl, dr, db, dt);
    if (min === dl) return [box.w, clamp(point[1], box.s, box.n)];
    if (min === dr) return [box.e, clamp(point[1], box.s, box.n)];
    if (min === db) return [clamp(point[0], box.w, box.e), box.s];
    return [clamp(point[0], box.w, box.e), box.n];
  };

  const along = (point: Pt): number => {
    if (Math.abs(point[1] - box.s) < 1e-9) return point[0] - box.w;
    if (Math.abs(point[0] - box.e) < 1e-9) return width + (point[1] - box.s);
    if (Math.abs(point[1] - box.n) < 1e-9) return width + height + (box.e - point[0]);
    return width + height + width + (box.n - point[1]);
  };

  const start = project(from);
  const end = project(to);
  const tStart = along(start);
  const tEnd = along(end);
  const span = counterClockwise
    ? (tEnd - tStart + perimeter) % perimeter
    : (tStart - tEnd + perimeter) % perimeter;
  if (span < 1e-9) return [];

  const reached: Array<{ at: number; point: Pt }> = [];
  for (const corner of corners) {
    const delta = counterClockwise
      ? (along(corner) - tStart + perimeter) % perimeter
      : (tStart - along(corner) + perimeter) % perimeter;
    if (delta > 1e-9 && delta < span - 1e-9) reached.push({ at: delta, point: corner });
  }
  reached.sort((a, b) => a.at - b.at);
  return reached.map((entry) => entry.point);
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Liang–Barsky clip of an open polyline against the viewport rectangle. */
export function clipLine(line: Line, box: BBox): Line[] {
  const out: Line[] = [];
  let current: Pt[] = [];

  const clipSegment = (a: Pt, b: Pt): [Pt, Pt] | null => {
    let t0 = 0;
    let t1 = 1;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const checks: Array<[number, number]> = [
      [-dx, a[0] - box.w],
      [dx, box.e - a[0]],
      [-dy, a[1] - box.s],
      [dy, box.n - a[1]],
    ];
    for (const [p, q] of checks) {
      if (p === 0) {
        if (q < 0) return null;
        continue;
      }
      const t = q / p;
      if (p < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else if (t < t0) {
        return null;
      } else if (t < t1) {
        t1 = t;
      }
    }
    return [
      [a[0] + t0 * dx, a[1] + t0 * dy],
      [a[0] + t1 * dx, a[1] + t1 * dy],
    ];
  };

  for (let i = 1; i < line.length; i += 1) {
    const seg = clipSegment(line[i - 1], line[i]);
    if (!seg) {
      if (current.length > 1) out.push(current);
      current = [];
      continue;
    }
    if (!current.length) current.push(seg[0]);
    current.push(seg[1]);
  }
  if (current.length > 1) out.push(current);
  return out;
}

export function simplifyLine<T extends Pt[]>(line: T, tolerance: number): T {
  if (line.length < 3) return line;
  const sqTol = tolerance * tolerance;
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, line.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    let maxDist = 0;
    let index = -1;
    const [x1, y1] = line[start];
    const [x2, y2] = line[end];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    for (let i = start + 1; i < end; i += 1) {
      const [px, py] = line[i];
      let dist: number;
      if (lenSq === 0) {
        dist = (px - x1) ** 2 + (py - y1) ** 2;
      } else {
        let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
        dist = (px - (x1 + t * dx)) ** 2 + (py - (y1 + t * dy)) ** 2;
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
  const out: Pt[] = [];
  for (let i = 0; i < line.length; i += 1) if (keep[i]) out.push(line[i]);
  return out as T;
}

export function simplifyRing(ring: Ring, tolerance: number): Ring {
  if (ring.length < 4) return ring;
  const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const simplified = simplifyLine(ring, tolerance);
  if (closed && simplified.length >= 3) simplified.push(simplified[0]);
  return simplified;
}

/**
 * Point-in-polygon with a cached per-ring latitude-band index. Coastline rings
 * can hold thousands of vertices, and the urban fabric asks thousands of
 * questions per scene, so the plain O(n) ray cast is far too slow.
 */
const ringBandCache = new WeakMap<
  Ring,
  { minLat: number; step: number; bands: number[][] }
>();

function ringBands(ring: Ring): { minLat: number; step: number; bands: number[][] } {
  const cached = ringBandCache.get(ring);
  if (cached) return cached;
  const step = 0.01;
  let minLat = 90;
  let maxLat = -90;
  for (const [, y] of ring) {
    if (y < minLat) minLat = y;
    if (y > maxLat) maxLat = y;
  }
  const bandCount = Math.max(1, Math.ceil((maxLat - minLat) / step) + 1);
  const bands: number[][] = Array.from({ length: bandCount }, () => []);
  const pushEdge = (index: number, y1: number, y2: number) => {
    const lo = Math.max(0, Math.floor((Math.min(y1, y2) - minLat) / step));
    const hi = Math.min(bandCount - 1, Math.floor((Math.max(y1, y2) - minLat) / step));
    for (let band = lo; band <= hi; band += 1) bands[band].push(index);
  };
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    pushEdge(j, ring[j][1], ring[i][1]);
  }
  const result = { minLat, step, bands };
  ringBandCache.set(ring, result);
  return result;
}

export function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  const { minLat, step, bands } = ringBands(ring);
  const band = Math.floor((lat - minLat) / step);
  if (band < 0 || band >= bands.length) return false;
  const edges = bands[band];
  let inside = false;
  for (const j of edges) {
    const i = (j + 1) % ring.length;
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

const EARTH_R = 6371;

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function roundPt(pt: Pt, precision = 5): Pt {
  return [Number(pt[0].toFixed(precision)), Number(pt[1].toFixed(precision))];
}

export function roundLine<T extends Pt[]>(line: T, precision = 5): T {
  return line.map((pt) => roundPt(pt, precision)) as T;
}

/* --------------------------------------------------------------- datasets */

interface Dataset {
  features: RawFeature[];
  grid: Map<string, number[]>;
  cell: number;
}

function buildDataset(features: RawFeature[], cell = 1): Dataset {
  const grid = new Map<string, number[]>();
  features.forEach((feature, index) => {
    const [w, s, e, n] = feature.b;
    const x0 = Math.floor(w / cell);
    const x1 = Math.floor(e / cell);
    const y0 = Math.floor(s / cell);
    const y1 = Math.floor(n / cell);
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const key = `${x}:${y}`;
        const list = grid.get(key);
        if (list) list.push(index);
        else grid.set(key, [index]);
      }
    }
  });
  return { features, grid, cell };
}

function queryDataset(dataset: Dataset, box: BBox, limit = 4000): RawFeature[] {
  const { grid, cell, features } = dataset;
  const x0 = Math.floor(box.w / cell);
  const x1 = Math.floor(box.e / cell);
  const y0 = Math.floor(box.s / cell);
  const y1 = Math.floor(box.n / cell);
  const seen = new Set<number>();
  const out: RawFeature[] = [];
  for (let x = x0; x <= x1; x += 1) {
    for (let y = y0; y <= y1; y += 1) {
      const list = grid.get(`${x}:${y}`);
      if (!list) continue;
      for (const index of list) {
        if (seen.has(index)) continue;
        seen.add(index);
        const feature = features[index];
        if (!bboxIntersects(box, feature.b)) continue;
        out.push(feature);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

function datasetContains(dataset: Dataset, lng: number, lat: number): boolean {
  const { grid } = dataset;
  const list = grid.get(`${Math.floor(lng / dataset.cell)}:${Math.floor(lat / dataset.cell)}`);
  if (!list) return false;
  for (const index of list) {
    const feature = dataset.features[index];
    if (!feature.r) continue;
    const [w, s, e, n] = feature.b;
    if (lng < w || lng > e || lat < s || lat > n) continue;
    if (pointInRing(lng, lat, feature.r)) return true;
  }
  return false;
}

export function getBasemap() {
  if (!basemapCache) {
    const raw = readGzJson<{
      land: RawFeature[];
      countries: RawFeature[];
      lakes: RawFeature[];
      rivers: RawFeature[];
    }>('basemap');
    basemapCache = raw;
  }
  return basemapCache;
}

let landDs: Dataset | null = null;
let lakeDs: Dataset | null = null;
let riverDs: Dataset | null = null;
let countryDs: Dataset | null = null;

export function landDataset(): Dataset {
  if (!landDs) landDs = buildDataset(getBasemap().land, 1);
  return landDs;
}
export function lakeDataset(): Dataset {
  if (!lakeDs) lakeDs = buildDataset(getBasemap().lakes, 0.5);
  return lakeDs;
}
export function riverDataset(): Dataset {
  if (!riverDs) riverDs = buildDataset(getBasemap().rivers, 0.5);
  return riverDs;
}
export function countryDataset(): Dataset {
  if (!countryDs) countryDs = buildDataset(getBasemap().countries, 2);
  return countryDs;
}

export function queryLand(box: BBox): RawFeature[] {
  return queryDataset(landDataset(), box);
}
export function queryLakes(box: BBox): RawFeature[] {
  return queryDataset(lakeDataset(), box, 800);
}
export function queryRivers(box: BBox): RawFeature[] {
  return queryDataset(riverDataset(), box, 800);
}
export function queryCountries(box: BBox): RawFeature[] {
  return queryDataset(countryDataset(), box, 200);
}

export function isOnLand(lng: number, lat: number): boolean {
  return datasetContains(landDataset(), lng, lat);
}

export function isOnLake(lng: number, lat: number): boolean {
  return datasetContains(lakeDataset(), lng, lat);
}

export function isOnRiver(lng: number, lat: number): boolean {
  return datasetContains(riverDataset(), lng, lat);
}

/* ------------------------------------------------------------------ cities */

function hash32(n: number): number {
  let x = n | 0;
  x = (x ^ 61) ^ (x >>> 16);
  x = x + (x << 3);
  x = x ^ (x >>> 4);
  x = Math.imul(x, 0x27d4eb2d);
  x = x ^ (x >>> 15);
  return x >>> 0;
}

export function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function cityRadius(pop: number): number {
  // Compact towns stay small; metropolitan areas spread out.
  const meters = 900 + 11.5 * Math.sqrt(Math.max(pop, 800));
  return Math.max(1300, Math.min(16000, meters));
}

export function getCities(): City[] {
  if (!citiesCache) {
    const raw = readGzJson<{ cities: Array<[string, number, number, number, string, string]> }>('cities');
    citiesCache = raw.cities.map((row, index) => {
      const [name, lat, lng, pop, cc, code] = row;
      const seed = hash32(index + 9176) ^ hashString(name);
      const angle = ((seed % 1800) / 1800) * Math.PI;
      const spacing = 84 + ((seed >>> 11) % 46);
      return {
        id: index,
        name,
        lat,
        lng,
        pop,
        cc,
        code,
        angle,
        cos: Math.cos(angle),
        sin: Math.sin(angle),
        spacing,
        radius: cityRadius(pop),
      };
    });
  }
  return citiesCache;
}

let cityDs: Dataset | null = null;
let cityFeatures: RawFeature[] | null = null;

function citiesAsDataset(): Dataset {
  if (!cityDs) {
    const cities = getCities();
    cityFeatures = cities.map((city) => ({
      b: [city.lng, city.lat, city.lng, city.lat] as [number, number, number, number],
      c: [city.lng, city.lat] as Pt,
      n: city.name,
    }));
    cityDs = buildDataset(cityFeatures, 0.25);
  }
  return cityDs;
}

function cityIndexFromFeature(featureIndex: number): number {
  return featureIndex;
}

/** All cities whose urban footprint can touch the given bbox. */
export function citiesNearBox(box: BBox, marginKm = 18): City[] {
  const cities = getCities();
  citiesAsDataset();
  const latMargin = marginKm / 110.5;
  const lngMargin = marginKm / (111.32 * Math.max(0.15, Math.cos((((box.s + box.n) / 2) * Math.PI) / 180)));
  const queryBox: BBox = {
    w: box.w - lngMargin,
    s: box.s - latMargin,
    e: box.e + lngMargin,
    n: box.n + latMargin,
  };
  const results: City[] = [];
  const seen = new Set<number>();
  for (let pass = 0; pass < 2; pass += 1) {
    const box2 = pass === 0 ? queryBox : expandBBox(queryBox, 2);
    const ds = cityDs!;
    const x0 = Math.floor(box2.w / ds.cell);
    const x1 = Math.floor(box2.e / ds.cell);
    const y0 = Math.floor(box2.s / ds.cell);
    const y1 = Math.floor(box2.n / ds.cell);
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const list = ds.grid.get(`${x}:${y}`);
        if (!list) continue;
        for (const index of list) {
          if (seen.has(index)) continue;
          seen.add(index);
          results.push(cities[cityIndexFromFeature(index)]);
        }
      }
    }
    if (results.length > 0) break;
  }
  return results.sort((a, b) => b.pop - a.pop).slice(0, 220);
}

/** Nearest city by geodesic distance (optionally within a radius). */
export function nearestCities(lat: number, lng: number, limit = 6, maxKm = 80): City[] {
  const ds = citiesAsDataset();
  const cities = getCities();
  const results: Array<{ city: City; km: number }> = [];
  const seen = new Set<number>();
  const latDelta = maxKm / 110.5;
  const lngDelta = maxKm / (111.32 * Math.max(0.15, Math.cos((lat * Math.PI) / 180)));
  let step = 0.25;
  for (let ring = 0; ring < 6; ring += 1) {
    const box: BBox = {
      w: lng - lngDelta - step * ring,
      s: lat - latDelta - step * ring,
      e: lng + lngDelta + step * ring,
      n: lat + latDelta + step * ring,
    };
    const x0 = Math.floor(box.w / ds.cell);
    const x1 = Math.floor(box.e / ds.cell);
    const y0 = Math.floor(box.s / ds.cell);
    const y1 = Math.floor(box.n / ds.cell);
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const list = ds.grid.get(`${x}:${y}`);
        if (!list) continue;
        for (const index of list) {
          if (seen.has(index)) continue;
          seen.add(index);
          const city = cities[index];
          const km = distanceKm(lat, lng, city.lat, city.lng);
          if (km <= maxKm) results.push({ city, km });
        }
      }
    }
    if (results.length) break;
  }
  return results
    .sort((a, b) => a.km - b.km)
    .slice(0, limit)
    .map((entry) => entry.city);
}

export function getCountryMeta(): CountryMeta[] {
  if (!countryMetaCache) {
    countryMetaCache = readGzJson<{ countries: CountryMeta[] }>('countries').countries;
  }
  return countryMetaCache;
}

export function countryName(iso2: string): string {
  const found = getCountryMeta().find((country) => country.iso2 === iso2);
  return found?.name || iso2;
}

export function countriesList(): CountryMeta[] {
  return getCountryMeta();
}

export function citiesOfCountry(iso2: string, limit = 400): City[] {
  return getCities()
    .filter((city) => city.cc === iso2)
    .sort((a, b) => b.pop - a.pop)
    .slice(0, limit);
}

export function findCityByCountryAndName(iso2: string, name: string): City | null {
  const normalized = name.trim().toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const ofCountry = getCities().filter((city) => !iso2 || city.cc === iso2);
  let best: City | null = null;
  for (const city of ofCountry) {
    const normalizedCity = city.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (normalizedCity === normalized) return city;
    if (!best && normalizedCity.startsWith(normalized)) best = city;
  }
  return best;
}

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
