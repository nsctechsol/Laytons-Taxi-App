/**
 * ATLAS · urban fabric, local geocoder and grid router.
 *
 * Cities get a deterministic street lattice derived from their real location,
 * population and a stable hash. The same model powers the drawn map, the
 * address search, reverse geocoding and turn-by-turn grid routing, so a route
 * always follows the streets that are painted on the canvas.
 */
import {
  type BBox,
  type City,
  type Line,
  type Pt,
  type Ring,
  citiesNearBox,
  countryName,
  distanceKm,
  getCities,
  isOnLake,
  isOnLand,
  isOnRiver,
  nearestCities,
  normalizeText,
  roundLine,
} from './store.ts';

const ROAD_NAMES = [
  'Cedar', 'Harbor', 'Olive', 'Atlas', 'Marina', 'Pearl', 'Palm', 'Sunset',
  'Kingsway', 'Airport', 'Seaview', 'Garden', 'Crescent', 'Union', 'Central',
  'Canal', 'Hillcrest', 'Meadow', 'Orchard', 'Falcon', 'Dune', 'Jasmine',
  'Lotus', 'Saffron', 'Coral', 'Emerald', 'Mirage', 'Oasis', 'Sapphire',
  'Amber', 'Cypress', 'Magnolia', 'Willow', 'Chestnut', 'Bay', 'Ridge',
  'Summit', 'Valley', 'Beacon', 'Anchor', 'Compass', 'Lantern', 'Cobalt',
  'Ivory', 'Quartz', 'Terra', 'Vista', 'Zephyr', 'Al Bahar', 'Al Nakheel',
  'Al Waha', 'Al Fanar', 'Al Rawda', 'Al Noor', 'Al Yasmin', 'Al Murjan',
  'Al Lulu', 'Al Reem', 'Al Dana', 'Al Sail', 'Al Gharrafa', 'Al Aziziyah',
];

const PRIMARY_TYPES = ['Boulevard', 'Avenue', 'Road', 'Parkway', 'Highway'];

function phase(city: City, salt: number): number {
  const value = Math.sin((city.id + 1) * salt) * 10000;
  return (value - Math.floor(value)) * Math.PI * 2;
}

function edgeRadius(city: City, theta: number): number {
  const wobble =
    1 +
    0.13 * Math.sin(3 * theta + phase(city, 1.7)) +
    0.075 * Math.sin(7 * theta + phase(city, 3.1)) +
    0.045 * Math.sin(13 * theta + phase(city, 5.3));
  return city.radius * Math.max(0.72, Math.min(1.24, wobble));
}

function toFrame(city: City, lat: number, lng: number): { u: number; v: number } {
  const mPerDegLng = 111320 * Math.cos((city.lat * Math.PI) / 180);
  const x = (lng - city.lng) * mPerDegLng;
  const y = (lat - city.lat) * 110540;
  return unwarpFrame(city, x * city.cos + y * city.sin, -x * city.sin + y * city.cos);
}

/**
 * Gentle sinusoidal warp applied to the city lattice: block sizes breathe and
 * streets develop long curves instead of reading as graph paper. Both
 * directions share it so lookups stay consistent with the drawn geometry.
 */
function warpFrame(city: City, u: number, v: number): { u: number; v: number } {
  const amp = city.spacing * 0.16;
  const wavelength = city.spacing * 11;
  const shift = phase(city, 2.4);
  return {
    u: u + Math.sin((v / wavelength) * Math.PI * 2 + shift) * amp,
    v: v + Math.cos((u / wavelength) * Math.PI * 2 + shift) * amp,
  };
}

function unwarpFrame(city: City, u: number, v: number): { u: number; v: number } {
  const amp = city.spacing * 0.16;
  const wavelength = city.spacing * 11;
  const shift = phase(city, 2.4);
  return {
    u: u - Math.sin((v / wavelength) * Math.PI * 2 + shift) * amp,
    v: v - Math.cos((u / wavelength) * Math.PI * 2 + shift) * amp,
  };
}

function fromFrame(city: City, rawU: number, rawV: number): { lat: number; lng: number } {
  const { u, v } = warpFrame(city, rawU, rawV);
  const x = u * city.cos - v * city.sin;
  const y = u * city.sin + v * city.cos;
  return {
    lat: city.lat + y / 110540,
    lng: city.lng + x / (111320 * Math.cos((city.lat * Math.PI) / 180)),
  };
}

export interface UrbanHit {
  city: City;
  u: number;
  v: number;
  ratio: number;
}

export type CandidateList = City[];

export function urbanHit(
  lat: number,
  lng: number,
  candidates: CandidateList
): UrbanHit | null {
  let best: UrbanHit | null = null;
  for (const city of candidates) {
    const frame = toFrame(city, lat, lng);
    const dist = Math.hypot(frame.u, frame.v);
    if (best && dist > best.ratio * city.radius * 1.3) {
      // Cheap early exit: already clearly worse than the current best.
      continue;
    }
    const theta = Math.atan2(frame.v, frame.u);
    const ratio = dist / edgeRadius(city, theta);
    if (!best || ratio < best.ratio) {
      best = { city, u: frame.u, v: frame.v, ratio };
    }
  }
  return best && best.ratio <= 1 ? best : null;
}

export function candidatesForBox(box: BBox): CandidateList {
  return citiesNearBox(box);
}

function streetName(city: City, axis: 'u' | 'v', index: number): string {
  const k = Math.abs(index);
  if (k % 6 === 0) {
    const name = ROAD_NAMES[(city.id * 7 + k * 3) % ROAD_NAMES.length];
    const type = PRIMARY_TYPES[(city.id + k) % PRIMARY_TYPES.length];
    return `${name} ${type}`;
  }
  if (k % 3 === 0) {
    const name = ROAD_NAMES[(city.id * 11 + k * 5 + 17) % ROAD_NAMES.length];
    return `${name} Street`;
  }
  return `${axis === 'u' ? 'North' : 'East'} Street ${k + 1}`;
}

export function streetNameAt(city: City, axis: 'u' | 'v', index: number): string {
  return streetName(city, axis, index);
}

/* ------------------------------------------------------------- fabric scene */

/** 4 = expressway / ring road, 1 = arterial, 2 = secondary, 3 = local street. */
export type RoadClass = 1 | 2 | 3 | 4;

export interface FabricRoad {
  c: RoadClass;
  n?: string;
  g: Line;
}

export interface FabricDistrict {
  n: string;
  x: number;
  y: number;
}

export interface FabricScene {
  urban: Ring[];
  blocks: Ring[];
  parks: Ring[];
  water: Ring[];
  buildings: Ring[];
  roads: FabricRoad[];
  districts: FabricDistrict[];
  /** True when at least one city produced street geometry. */
  hasFabric: boolean;
}

interface BuildOptions {
  box: BBox;
  zoom: number;
  /** Optional override so imported vector data can replace the demo fabric. */
  landTest?: (lng: number, lat: number) => boolean;
}

export function buildFabric({ box, zoom, landTest }: BuildOptions): FabricScene {
  const scene: FabricScene = {
    urban: [],
    blocks: [],
    parks: [],
    water: [],
    buildings: [],
    roads: [],
    districts: [],
    hasFabric: false,
  };
  if (zoom < 11.4) return scene;

  // Rendering clips the urban layer to the coastline in the browser, so the
  // generator itself never needs a (costly) point-in-land test.
  const onLand = (_lng: number, _lat: number): boolean =>
    landTest ? landTest(_lng, _lat) : true;

  const candidates = candidatesForBox(box);
  if (!candidates.length) return scene;

  // The caller pads the requested box by ~28% so panning has data ready. Street
  // geometry can use the whole padded box, but block/building detail is
  // expensive, so it is limited to roughly the visible viewport.
  const viewBox: BBox = {
    w: box.w + (box.e - box.w) * 0.1,
    s: box.s + (box.n - box.s) * 0.1,
    e: box.e - (box.e - box.w) * 0.1,
    n: box.n - (box.n - box.s) * 0.1,
  };

  const hitCache = new Map<string, UrbanHit | null>();
  const hitAt = (lat: number, lng: number): UrbanHit | null => {
    const key = `${lat.toFixed(5)}:${lng.toFixed(5)}`;
    const cached = hitCache.get(key);
    if (cached !== undefined) return cached;
    const value = urbanHit(lat, lng, candidates);
    if (hitCache.size < 80000) hitCache.set(key, value);
    return value;
  };

  const drawMinor = zoom >= 13.8;
  const drawSecondary = zoom >= 12.3;
  const drawDetail = zoom >= 13.6;
  const drawParks = zoom >= 12.6;
  const drawBuildings = zoom >= 15;
  const drawCells = zoom >= 12.5;
  const maxRoads = drawDetail ? 2600 : drawSecondary ? 1400 : 700;
  const maxCells = 2400;
  const maxBuildings = 4200;

  // Urban tint polygons (also the base texture for zoomed-out views).
  for (const city of candidates) {
    if (city.radius < 900) continue;
    const ring: Ring = [];
    for (let a = 0; a < 64; a += 1) {
      const theta = (a / 64) * Math.PI * 2;
      const r = edgeRadius(city, theta);
      const point = fromFrame(city, Math.cos(theta) * r, Math.sin(theta) * r);
      if (point.lat < box.s - 0.2 || point.lat > box.n + 0.2 || point.lng < box.w - 0.2 || point.lng > box.e + 0.2) {
        continue;
      }
      ring.push([Number(point.lng.toFixed(5)), Number(point.lat.toFixed(5))]);
    }
    if (ring.length >= 12) scene.urban.push(ring);
  }

  const emitRoad = (city: City, axis: 'u' | 'v', k: number, klass: 1 | 2 | 3) => {
    if (scene.roads.length >= maxRoads) return;
    const s = city.spacing;
    const halfBox = axis === 'u'
      ? { lo: box.s, hi: box.n }
      : { lo: box.w, hi: box.e };

    // Convert viewport corners into the city frame to bound the sampled span.
    const corners: Array<{ u: number; v: number }> = [
      toFrame(city, box.s, box.w),
      toFrame(city, box.s, box.e),
      toFrame(city, box.n, box.w),
      toFrame(city, box.n, box.e),
    ];
    const tMin = axis === 'u' ? Math.min(...corners.map((c) => c.v)) : Math.min(...corners.map((c) => c.u));
    const tMax = axis === 'u' ? Math.max(...corners.map((c) => c.v)) : Math.max(...corners.map((c) => c.u));
    const limit = city.radius * 1.3;
    const lo = Math.max(tMin, -limit);
    const hi = Math.min(tMax, limit);
    if (hi <= lo) return;

    const step = Math.max(city.spacing * 0.5, 35);
    const start = Math.ceil(lo / step) * step;
    let runStart: number | null = null;
    let last = start;
    const segments: Array<[number, number]> = [];

    const pointAt = (t: number) =>
      axis === 'u' ? fromFrame(city, k * s, t) : fromFrame(city, t, k * s);

    const validAt = (t: number): boolean => {
      const point = pointAt(t);
      if (point.lat < box.s || point.lat > box.n || point.lng < box.w || point.lng > box.e) return false;
      const hit = hitAt(point.lat, point.lng);
      if (!hit || hit.city.id !== city.id) return false;
      return onLand(point.lng, point.lat);
    };

    for (let t = start; t <= hi + step * 0.5; t += step) {
      const clamped = Math.min(t, hi);
      if (validAt(clamped)) {
        if (runStart === null) runStart = clamped;
        last = clamped;
      } else if (runStart !== null) {
        if (last - runStart >= step * 1.2) segments.push([runStart, last]);
        runStart = null;
      }
      if (clamped >= hi) break;
    }
    if (runStart !== null && last - runStart >= step * 1.2) segments.push([runStart, last]);

    const name = klass === 3 ? undefined : streetName(city, axis, k);
    for (const [a, b] of segments) {
      if (scene.roads.length >= maxRoads) return;
      const p1 = pointAt(a);
      const p2 = pointAt(b);
      if (p1.lat < box.s - 0.05 || p1.lat > box.n + 0.05 || p1.lng < box.w - 0.05 || p1.lng > box.e + 0.05) {
        continue;
      }
      const geometry: Line = [
        [Number(p1.lng.toFixed(5)), Number(p1.lat.toFixed(5))],
        [Number(p2.lng.toFixed(5)), Number(p2.lat.toFixed(5))],
      ];
      void halfBox;
      scene.roads.push({ c: klass, n: name, g: geometry });
    }
  };

  /** Emit a curved path as one or more road segments clipped to the box. */
  const emitPath = (
    city: City,
    path: Array<{ u: number; v: number }>,
    klass: RoadClass,
    name: string
  ) => {
    let run: Line = [];
    const flush = () => {
      if (run.length >= 2 && scene.roads.length < maxRoads) {
        scene.roads.push({ c: klass, n: name, g: run });
      }
      run = [];
    };
    for (const point of path) {
      const position = fromFrame(city, point.u, point.v);
      const lng = Number(position.lng.toFixed(5));
      const lat = Number(position.lat.toFixed(5));
      if (lat < box.s || lat > box.n || lng < box.w || lng > box.e) {
        flush();
        continue;
      }
      run.push([lng, lat]);
    }
    flush();
  };

  const cellRing = (city: City, i: number, j: number, insetRatio: number): Ring => {
    const s = city.spacing;
    const inset = s * insetRatio;
    const u0 = i * s + inset;
    const u1 = (i + 1) * s - inset;
    const v0 = j * s + inset;
    const v1 = (j + 1) * s - inset;
    const ring: Ring = [];
    for (const [u, v] of [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ]) {
      const point = fromFrame(city, u, v);
      ring.push([Number(point.lng.toFixed(5)), Number(point.lat.toFixed(5))]);
    }
    return ring;
  };

  const dominant = candidates.reduce((best, city) => {
    const inside =
      city.lat > box.s - 0.05 && city.lat < box.n + 0.05 && city.lng > box.w - 0.05 && city.lng < box.e + 0.05;
    const bestInside =
      !!best &&
      best.lat > box.s - 0.05 && best.lat < box.n + 0.05 && best.lng > box.w - 0.05 && best.lng < box.e + 0.05;
    if (!best) return city;
    if (inside && !bestInside) return city;
    if (inside === bestInside) return city.pop > best.pop ? city : best;
    return best;
  }, candidates[0]);

  for (const city of candidates) {
    const isDominant = city.id === dominant?.id;
    const s = city.spacing;
    const corners = [
      toFrame(city, box.s, box.w),
      toFrame(city, box.s, box.e),
      toFrame(city, box.n, box.w),
      toFrame(city, box.n, box.e),
    ];
    const uMin = Math.min(...corners.map((c) => c.u));
    const uMax = Math.max(...corners.map((c) => c.u));
    const vMin = Math.min(...corners.map((c) => c.v));
    const vMax = Math.max(...corners.map((c) => c.v));

    let i0 = Math.floor(uMin / s) - 1;
    let i1 = Math.ceil(uMax / s) + 1;
    let j0 = Math.floor(vMin / s) - 1;
    let j1 = Math.ceil(vMax / s) + 1;

    // Cell (block) work is bounded by the visible viewport, not the padding.
    const cellCorners = [
      toFrame(city, viewBox.s, viewBox.w),
      toFrame(city, viewBox.s, viewBox.e),
      toFrame(city, viewBox.n, viewBox.w),
      toFrame(city, viewBox.n, viewBox.e),
    ];
    const ci0 = Math.floor(Math.min(...cellCorners.map((c) => c.u)) / s) - 1;
    const ci1 = Math.ceil(Math.max(...cellCorners.map((c) => c.u)) / s) + 1;
    const cj0 = Math.floor(Math.min(...cellCorners.map((c) => c.v)) / s) - 1;
    const cj1 = Math.ceil(Math.max(...cellCorners.map((c) => c.v)) / s) + 1;
    const maxSpan = Math.ceil((city.radius * 2.4) / s);
    if (i1 - i0 > maxSpan) {
      const mid = Math.round((i0 + i1) / 2);
      i0 = mid - Math.floor(maxSpan / 2);
      i1 = i0 + maxSpan;
    }
    if (j1 - j0 > maxSpan) {
      const mid = Math.round((j0 + j1) / 2);
      j0 = mid - Math.floor(maxSpan / 2);
      j1 = j0 + maxSpan;
    }

    const isMain = (k: number) => Math.abs(k) % 10 === 0;
    const isSecondary = (k: number) => Math.abs(k) % 5 === 0;

    for (let i = i0; i <= i1; i += 1) {
      const klass: 1 | 2 | 3 = isMain(i) ? 1 : isSecondary(i) ? 2 : 3;
      if (klass === 3 && !drawMinor) continue;
      if (klass === 2 && !drawSecondary) continue;
      if (klass === 3 && !drawMinor) continue;
      emitRoad(city, 'u', i, klass);
    }
    for (let j = j0; j <= j1; j += 1) {
      const klass: 1 | 2 | 3 = isMain(j) ? 1 : isSecondary(j) ? 2 : 3;
      if (klass === 3 && !drawMinor) continue;
      if (klass === 2 && !drawSecondary) continue;
      if (klass === 3 && !drawMinor) continue;
      emitRoad(city, 'v', j, klass);
    }

    // ---- City structure: a ring road, a bypass and radial avenues for the
    // city that owns this viewport. A bare lattice reads as graph paper; real
    // arterial systems give the network hierarchy.
    if (isDominant && city.radius >= 1200) {
      const shift = phase(city, 4.2);

      // Inner ring road, drawn as one smooth closed arc.
      const ringRadius = Math.min(city.radius * 0.62, 3400);
      if (ringRadius > 700) {
        const path: Array<{ u: number; v: number }> = [];
        for (let a = 0; a <= 72; a += 1) {
          const theta = (a / 72) * Math.PI * 2;
          const wobble = 1 + 0.045 * Math.sin(3 * theta + shift) + 0.02 * Math.sin(5 * theta + shift * 1.7);
          const r = ringRadius * wobble;
          path.push({ u: Math.cos(theta) * r, v: Math.sin(theta) * r });
        }
        emitPath(city, path, 2, 'Ring Road');
      }

      // Bypass / motorway sweeping around the city.
      if (city.radius >= 2600) {
        const bypassRadius = Math.min(city.radius * 0.95, 5200);
        const stretch = 1.18;
        const path: Array<{ u: number; v: number }> = [];
        for (let a = 0; a <= 96; a += 1) {
          const theta = (a / 96) * Math.PI * 2;
          const wobble = 1 + 0.08 * Math.sin(2 * theta + shift * 1.3) + 0.04 * Math.sin(3 * theta + shift);
          const r = bypassRadius * wobble;
          path.push({ u: Math.cos(theta) * r * stretch, v: Math.sin(theta) * r });
        }
        emitPath(city, path, 4, `${ROAD_NAMES[city.id % ROAD_NAMES.length]} Highway`);
      }

      // Radial avenues from the centre out to the edge.
      if (city.radius >= 1800) {
        const spokes = city.radius >= 6000 ? 6 : 5;
        const origin = phase(city, 6.1);
        for (let index = 0; index < spokes; index += 1) {
          const theta = origin + (index / spokes) * Math.PI * 2;
          const path: Array<{ u: number; v: number }> = [];
          const reach = city.radius * 0.92;
          const stepSize = Math.max(200, city.radius / 14);
          for (let r = city.radius * 0.14; r <= reach; r += stepSize) {
            const sway = Math.sin((r / city.radius) * Math.PI * 1.4 + index) * city.spacing * 0.8;
            path.push({
              u: Math.cos(theta) * r - Math.sin(theta) * sway,
              v: Math.sin(theta) * r + Math.cos(theta) * sway,
            });
          }
          const name = `${ROAD_NAMES[(city.id * 5 + index * 3) % ROAD_NAMES.length]} ${
            PRIMARY_TYPES[(city.id + index) % PRIMARY_TYPES.length]
          }`;
          emitPath(city, path, 1, name);
        }
      }
    }

    if (!drawCells) continue;

    let blockCount = 0;
    for (let i = ci0; i <= ci1 && blockCount < maxCells; i += 1) {
      for (let j = cj0; j <= cj1 && blockCount < maxCells; j += 1) {
        const center = fromFrame(city, (i + 0.5) * s, (j + 0.5) * s);
        if (
          center.lat < viewBox.s ||
          center.lat > viewBox.n ||
          center.lng < viewBox.w ||
          center.lng > viewBox.e
        ) {
          continue;
        }
        const hit = hitAt(center.lat, center.lng);
        if (!hit || hit.city.id !== city.id || !onLand(center.lng, center.lat)) continue;
        blockCount += 1;
        const seed = Math.abs((i * 73856093) ^ (j * 19349663) ^ (city.id * 83492791));
        const isPark = seed % 17 === 0;
        if (isPark && drawParks) {
          scene.parks.push(cellRing(city, i, j, 0.12));
          if (seed % 5 === 0) {
            const pond: Ring = [];
            const cx = (i + 0.5) * s;
            const cy = (j + 0.5) * s;
            const rx = s * (0.12 + ((seed >>> 5) % 7) / 40);
            const ry = rx * (0.6 + ((seed >>> 9) % 5) / 10);
            for (let a = 0; a < 18; a += 1) {
              const theta = (a / 18) * Math.PI * 2;
              const point = fromFrame(city, cx + Math.cos(theta) * rx, cy + Math.sin(theta) * ry);
              pond.push([Number(point.lng.toFixed(5)), Number(point.lat.toFixed(5))]);
            }
            scene.water.push(pond);
          }
          continue;
        }
        if (!drawBuildings) {
          // City-zoom texture: a soft block tint where buildings will appear.
          scene.blocks.push(cellRing(city, i, j, 0.1));
          continue;
        }

        // Block patterns vary the way real neighbourhoods do: courtyard
        // blocks, row terraces, a single large footprint, or loose plots.
        const s2 = city.spacing;
        const inset = s2 * 0.1;
        const outer = s2 - inset * 2;
        if (outer < 14) continue;
        const baseU = i * s2 + inset;
        const baseV = j * s2 + inset;
        const pattern = seed % 10;
        const depth = outer * (0.26 + ((seed >>> 7) % 5) / 60);

        const push = (u0: number, v0: number, u1: number, v1: number) => {
          if (u1 - u0 < 4 || v1 - v0 < 4) return;
          const ring: Ring = [];
          for (const [u, v] of [
            [u0, v0],
            [u1, v0],
            [u1, v1],
            [u0, v1],
          ]) {
            const point = fromFrame(city, u, v);
            ring.push([Number(point.lng.toFixed(5)), Number(point.lat.toFixed(5))]);
          }
          scene.buildings.push(ring);
        };

        const lots = 2 + ((seed >>> 11) % 2);
        const gap = outer * 0.014;
        const lotSpan = (outer - gap * (lots - 1)) / lots;
        const runLots = (edge: 's' | 'n' | 'w' | 'e', d: number) => {
          for (let lot = 0; lot < lots; lot += 1) {
            const along0 = lot * (lotSpan + gap);
            const along1 = along0 + lotSpan - ((seed >>> (lot + 3)) % 4) * 0.5;
            if (edge === 's') push(baseU + along0, baseV, baseU + along1, baseV + d);
            else if (edge === 'n') push(baseU + along0, baseV + outer - d, baseU + along1, baseV + outer);
            else if (edge === 'w') push(baseU, baseV + along0, baseU + d, baseV + along1);
            else push(baseU + outer - d, baseV + along0, baseU + outer, baseV + along1);
          }
        };

        if (pattern <= 4) {
          // Courtyard: buildings on all four edges.
          runLots('s', depth);
          runLots('n', depth);
          runLots('w', depth * 0.9);
          runLots('e', depth * 0.9);
        } else if (pattern <= 6) {
          // Row terraces along two parallel streets.
          runLots('s', depth * 1.15);
          runLots('n', depth * 0.85);
        } else if (pattern <= 7) {
          // Single large footprint (mall, depot, school).
          const shrink = outer * (0.12 + ((seed >>> 5) % 10) / 100);
          push(baseU + shrink, baseV + shrink, baseU + outer - shrink, baseV + outer - shrink);
        } else if (pattern <= 8) {
          // Loose plots with service gaps.
          const cols = 2;
          const cellSpan = (outer - gap) / cols;
          for (let cx = 0; cx < cols; cx += 1) {
            for (let cy = 0; cy < cols; cy += 1) {
              const plotSeed = Math.abs((seed >>> 2) ^ (cx * 7) ^ (cy * 13));
              if (plotSeed % 5 === 0) continue;
              const pad = outer * (0.05 + (plotSeed % 7) / 100);
              push(
                baseU + cx * (cellSpan + gap) + pad,
                baseV + cy * (cellSpan + gap) + pad,
                baseU + cx * (cellSpan + gap) + cellSpan - pad,
                baseV + cy * (cellSpan + gap) + cellSpan - pad
              );
            }
          }
        } else {
          // Compact core block: deep bands on every side.
          runLots('s', depth * 1.35);
          runLots('n', depth * 1.35);
          runLots('w', depth * 1.2);
          runLots('e', depth * 1.2);
        }
      }
    }
  }

  // Keep full coverage when the cap bites: thin the list evenly instead of
  // stopping early, which would leave half the viewport empty.
  if (scene.buildings.length > maxBuildings) {
    const step = scene.buildings.length / maxBuildings;
    const kept: Ring[] = [];
    for (let index = 0; index < maxBuildings; index += 1) {
      kept.push(scene.buildings[Math.floor(index * step)]);
    }
    scene.buildings = kept;
  }

  // Neighbourhood labels make the generated fabric readable at city zooms.
  if (zoom >= 12.6) {
    const suffixes = ['District', 'Heights', 'Gardens', 'Quarter', 'Park', 'Harbour'];
    for (const city of candidates.slice(0, 24)) {
      const count = city.pop > 300_000 ? 4 : city.pop > 60_000 ? 2 : 1;
      for (let index = 0; index < count; index += 1) {
        const seed = Math.abs((city.id * 2654435761 + index * 40503) >>> 0);
        const angle = ((seed % 360) / 360) * Math.PI * 2;
        const distance = city.radius * (0.25 + ((seed >>> 9) % 55) / 100);
        const point = fromFrame(city, Math.cos(angle) * distance, Math.sin(angle) * distance);
        if (
          point.lat < box.s ||
          point.lat > box.n ||
          point.lng < box.w ||
          point.lng > box.e
        ) {
          continue;
        }
        const name = `${ROAD_NAMES[(city.id * 5 + index * 11 + 3) % ROAD_NAMES.length]} ${
          suffixes[(seed >>> 4) % suffixes.length]
        }`;
        scene.districts.push({
          n: name,
          x: Number(point.lng.toFixed(5)),
          y: Number(point.lat.toFixed(5)),
        });
      }
    }
  }

  scene.hasFabric = scene.roads.length > 0;
  return scene;
}

/* ------------------------------------------------------------- geocoding */

export interface PlaceResult {
  address: string;
  lat: number;
  lng: number;
  kind: 'city' | 'town' | 'street' | 'coordinate' | 'landmark';
  city?: string;
  country?: string;
}

const coordPattern = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/;

export interface SearchScope {
  /** ISO-3166 alpha-2 of the country configured in the admin console. */
  countryIso2?: string;
  /** Name of the city configured in the admin console (boosted, not required). */
  city?: string;
}

export function atlasSearch(
  rawQuery: string,
  bias?: { lat: number; lng: number },
  scope?: SearchScope
): PlaceResult[] {
  const query = rawQuery.trim();
  if (query.length < 2) return [];

  const countryIso2 = (scope?.countryIso2 || '').toUpperCase();
  const homeCity = normalizeText(scope?.city || '');

  const coordMatch = query.match(coordPattern);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lng = Number(coordMatch[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return [
        {
          address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
          kind: 'coordinate',
        },
      ];
    }
  }

  const normalized = normalizeText(query);
  const results: Array<PlaceResult & { score: number }> = [];
  const seen = new Set<string>();

  // Places in the configured country come first; the rest of the world is kept
  // aside as a fallback so a genuinely foreign search still works.
  const abroad: Array<PlaceResult & { score: number }> = [];
  const cities = getCities();
  for (const city of cities) {
    const name = normalizeText(city.name);
    let match = 0;
    if (name === normalized) match = 3;
    else if (name.startsWith(normalized)) match = 2;
    else if (name.includes(normalized)) match = 1;
    if (!match) continue;
    const distance = bias ? distanceKm(bias.lat, bias.lng, city.lat, city.lng) : 0;
    const inCountry = Boolean(countryIso2) && city.cc === countryIso2;
    const isHomeCity = homeCity.length > 2 && name === homeCity;
    const score =
      match * 40 +
      Math.log10(city.pop + 10) * 6 -
      Math.min(distance, 300) * 0.02 +
      (inCountry ? 120 : 0) +
      (isHomeCity ? 25 : 0);
    const address = `${city.name}, ${countryName(city.cc)}`;
    if (seen.has(address)) continue;
    seen.add(address);
    const result = {
      address,
      lat: city.lat,
      lng: city.lng,
      kind: city.pop >= 60000 ? 'city' : 'town',
      city: city.name,
      country: countryName(city.cc),
      score,
    } as PlaceResult & { score: number };
    if (!countryIso2 || inCountry) results.push(result);
    else abroad.push(result);
    if (results.length > 400) break;
  }

  // Nothing in the configured country matched: fall back to the world so the
  // search never feels broken, then rank normally.
  if (results.length === 0 && abroad.length) {
    results.push(...abroad.slice(0, 60));
  }

  if (bias) {
    const candidates = candidatesForBox({
      w: bias.lng - 0.25,
      s: bias.lat - 0.25,
      e: bias.lng + 0.25,
      n: bias.lat + 0.25,
    });
    const hit = urbanHit(bias.lat, bias.lng, candidates);
    if (hit) {
      const { city, u, v } = hit;
      const s = city.spacing;
      const streetCandidates: Array<{ name: string; lat: number; lng: number }> = [];
      for (const axis of ['u', 'v'] as const) {
        const centerIndex = Math.round((axis === 'u' ? u : v) / s);
        for (let offset = -6; offset <= 6; offset += 1) {
          const k = centerIndex + offset;
          const name = streetName(city, axis, k);
          if (!normalizeText(name).includes(normalized)) continue;
          const point =
            axis === 'u'
              ? fromFrame(city, k * s, v)
              : fromFrame(city, u, k * s);
          streetCandidates.push({ name, lat: point.lat, lng: point.lng });
        }
      }
      for (const candidate of streetCandidates.slice(0, 4)) {
        const address = `${candidate.name}, ${city.name}`;
        if (seen.has(address)) continue;
        seen.add(address);
        results.push({
          address,
          lat: Number(candidate.lat.toFixed(6)),
          lng: Number(candidate.lng.toFixed(6)),
          kind: 'street',
          city: city.name,
          country: countryName(city.cc),
          score: 55,
        });
      }
    }
  }

  return results
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ score: _score, ...rest }) => rest);
}

export interface ReverseResult {
  address: string;
  street?: string;
  city?: string;
  country?: string;
  lat: number;
  lng: number;
}

export function atlasReverse(lat: number, lng: number): ReverseResult {
  const nearby = nearestCities(lat, lng, 6, 60);
  const hit = urbanHit(lat, lng, nearby);
  if (!hit) {
    const closest = nearby[0];
    if (closest && distanceKm(lat, lng, closest.lat, closest.lng) < 30) {
      return {
        address: `${lat.toFixed(5)}, ${lng.toFixed(5)} · near ${closest.name}, ${countryName(closest.cc)}`,
        lat,
        lng,
        city: closest.name,
        country: countryName(closest.cc),
      };
    }
    return { address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng };
  }

  const { city, u, v } = hit;
  const s = city.spacing;
  const uIndex = Math.round(u / s);
  const vIndex = Math.round(v / s);
  const uDist = Math.abs(u - uIndex * s);
  const vDist = Math.abs(v - vIndex * s);
  const axis: 'u' | 'v' = uDist <= vDist ? 'u' : 'v';
  const index = axis === 'u' ? uIndex : vIndex;
  const street = streetName(city, axis, index);
  const houseNumber = 1 + (Math.abs((city.id * 7919) ^ (index * 104729)) % 320);
  const country = countryName(city.cc);
  return {
    address: `${houseNumber} ${street}, ${city.name}, ${country}`,
    street,
    city: city.name,
    country,
    lat,
    lng,
  };
}

/* ---------------------------------------------------------------- routing */

interface GridNode {
  i: number;
  j: number;
}

function nodeKey(i: number, j: number): number {
  return i * 100003 + j;
}

class MinHeap {
  private items: Array<{ node: GridNode; priority: number }> = [];

  get size(): number {
    return this.items.length;
  }

  push(node: GridNode, priority: number): void {
    this.items.push({ node, priority });
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.items[parent].priority <= this.items[index].priority) break;
      [this.items[parent], this.items[index]] = [this.items[index], this.items[parent]];
      index = parent;
    }
  }

  pop(): { node: GridNode; priority: number } | undefined {
    if (!this.items.length) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length) {
      this.items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.items.length && this.items[left].priority < this.items[smallest].priority) smallest = left;
        if (right < this.items.length && this.items[right].priority < this.items[smallest].priority) smallest = right;
        if (smallest === index) break;
        [this.items[smallest], this.items[index]] = [this.items[index], this.items[smallest]];
        index = smallest;
      }
    }
    return top;
  }
}

export interface AtlasRoute {
  path: Pt[];
  distanceKm: number;
  durationMin: number;
  source: 'atlas-grid' | 'atlas-direct';
  streetStart?: string;
  streetEnd?: string;
}

function pathLengthKm(path: Pt[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += distanceKm(path[i - 1][1], path[i - 1][0], path[i][1], path[i][0]);
  }
  return total;
}

export function atlasRoute(
  oLat: number,
  oLng: number,
  dLat: number,
  dLng: number
): AtlasRoute {
  const box: BBox = {
    w: Math.min(oLng, dLng) - 0.05,
    s: Math.min(oLat, dLat) - 0.05,
    e: Math.max(oLng, dLng) + 0.05,
    n: Math.max(oLat, dLat) + 0.05,
  };
  const candidates = candidatesForBox(box);
  const originHit = urbanHit(oLat, oLng, candidates);
  const destHit = urbanHit(dLat, dLng, candidates);

  const direct = (source: AtlasRoute['source']): AtlasRoute => {
    const straight = distanceKm(oLat, oLng, dLat, dLng);
    const km = Math.max(0.35, straight * 1.22);
    return {
      path: [
        [Number(oLng.toFixed(6)), Number(oLat.toFixed(6))],
        [Number(dLng.toFixed(6)), Number(dLat.toFixed(6))],
      ],
      distanceKm: Number(km.toFixed(2)),
      durationMin: Math.max(3, Math.round((km / 27) * 60 + 1.5)),
      source,
    };
  };

  if (!originHit || !destHit || originHit.city.id !== destHit.city.id) {
    return direct('atlas-direct');
  }

  const city = originHit.city;
  const s = city.spacing;
  const start: GridNode = { i: Math.round(originHit.u / s), j: Math.round(originHit.v / s) };
  const goal: GridNode = { i: Math.round(destHit.u / s), j: Math.round(destHit.v / s) };

  const maxSteps = 900;
  if (Math.abs(start.i - goal.i) + Math.abs(start.j - goal.j) > maxSteps) {
    return direct('atlas-direct');
  }

  const nodeCache = new Map<string, boolean>();
  const nodeValid = (i: number, j: number): boolean => {
    const key = `${i}:${j}`;
    const cached = nodeCache.get(key);
    if (cached !== undefined) return cached;
    const point = fromFrame(city, i * s, j * s);
    const hit = urbanHit(point.lat, point.lng, [city]);
    const valid = Boolean(hit) && isOnLand(point.lng, point.lat) && !isOnLake(point.lng, point.lat);
    if (nodeCache.size < 20000) nodeCache.set(key, valid);
    return valid;
  };

  const open = new MinHeap();
  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>();
  const startKey = nodeKey(start.i, start.j);
  gScore.set(startKey, 0);
  open.push(start, 0);
  const closed = new Set<number>();
  let expanded = 0;
  let found = false;

  while (open.size && expanded < 12000) {
    const current = open.pop()!;
    const currentKey = nodeKey(current.node.i, current.node.j);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);
    expanded += 1;

    if (current.node.i === goal.i && current.node.j === goal.j) {
      found = true;
      break;
    }

    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const ni = current.node.i + di;
      const nj = current.node.j + dj;
      if (!nodeValid(ni, nj)) continue;
      const nKey = nodeKey(ni, nj);
      if (closed.has(nKey)) continue;
      const tentative = (gScore.get(currentKey) ?? Infinity) + 1;
      if (tentative >= (gScore.get(nKey) ?? Infinity)) continue;
      gScore.set(nKey, tentative);
      cameFrom.set(nKey, currentKey);
      const heuristic = Math.abs(ni - goal.i) + Math.abs(nj - goal.j);
      open.push({ i: ni, j: nj }, tentative + heuristic);
    }
  }

  if (!found) return direct('atlas-direct');

  const nodes: GridNode[] = [];
  let cursor: number | undefined = nodeKey(goal.i, goal.j);
  const startKeyValue = nodeKey(start.i, start.j);
  let guard = 0;
  while (cursor !== undefined && guard < 5000) {
    const i = Math.floor(cursor / 100003);
    const j = cursor - i * 100003;
    nodes.push({ i, j });
    if (cursor === startKeyValue) break;
    cursor = cameFrom.get(cursor);
    guard += 1;
  }
  nodes.reverse();

  const path: Pt[] = [[Number(oLng.toFixed(6)), Number(oLat.toFixed(6))]];
  for (const node of nodes) {
    const point = fromFrame(city, node.i * s, node.j * s);
    path.push([Number(point.lng.toFixed(6)), Number(point.lat.toFixed(6))]);
  }
  path.push([Number(dLng.toFixed(6)), Number(dLat.toFixed(6))]);

  // Collapse collinear points so the polyline stays light.
  const collapsed: Pt[] = [];
  for (let i = 0; i < path.length; i += 1) {
    if (i > 0 && i < path.length - 1) {
      const [ax, ay] = path[i - 1];
      const [bx, by] = path[i];
      const [cx, cy] = path[i + 1];
      const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(cross) < 1e-12) continue;
    }
    collapsed.push(path[i]);
  }

  const km = Math.max(0.2, pathLengthKm(collapsed));
  return {
    path: roundLine(collapsed, 6),
    distanceKm: Number(km.toFixed(2)),
    durationMin: Math.max(3, Math.round((km / 26) * 60 + 1.5)),
    source: 'atlas-grid',
    streetStart: streetName(city, 'u', start.i),
    streetEnd: streetName(city, 'u', goal.i),
  };
}
