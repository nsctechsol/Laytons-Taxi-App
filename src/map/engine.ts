import { apiUrl } from '../lib/api.ts';

/**
 * ATLAS · browser renderer.
 *
 * Paints the vector scenes produced by our own map server on a canvas.
 * No tile servers, no map SDK, no external requests.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export type Pt = [number, number];
export type Ring = Pt[];
export type Line = Pt[];

export interface Scene {
  engine: 'atlas';
  version: string;
  z: number;
  b: { w: number; s: number; e: number; n: number };
  land: Ring[];
  water: Ring[];
  rivers: Ring[];
  borders: Ring[];
  urban: Ring[];
  blocks: Ring[];
  parks: Ring[];
  buildings: Ring[];
  roads: Array<{ c: 1 | 2 | 3 | 4; n?: string; g: Line }>;
  labels: Array<{ n: string; x: number; y: number; k: 'country' | 'city' | 'town' | 'district'; r: number }>;
  attribution?: string;
  demoFabric?: boolean;
}

export interface ViewState {
  center: LatLng;
  zoom: number;
  width: number;
  height: number;
}

export const TILE_SIZE = 256;
export const MIN_ZOOM = 3;
export const MAX_ZOOM = 18;

function clampLat(lat: number): number {
  return Math.max(-85.05112878, Math.min(85.05112878, lat));
}

function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

export function latLngToWorldPx(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  // Coordinates arrive from the API as numbers, but also as strings or null on
  // half-filled rides; coerce so a bad row cannot poison every projection.
  const safeLat = Number(lat);
  const safeLng = Number(lng);
  const clamped = clampLat(Number.isFinite(safeLat) ? safeLat : 0);
  lng = Number.isFinite(safeLng) ? safeLng : 0;
  const sinLat = Math.sin((clamped * Math.PI) / 180);
  const x = ((wrapLng(lng) + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function worldPxToLatLng(x: number, y: number, zoom: number): LatLng {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = wrapLng((x / scale) * 360 - 180);
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: Number(clampLat(lat).toFixed(6)), lng: Number(lng.toFixed(6)) };
}

export function haversineKmClient(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Number((R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))).toFixed(2));
}

export function projectPoint(lat: number, lng: number, view: ViewState): { x: number; y: number } {
  const world = latLngToWorldPx(lat, lng, view.zoom);
  const center = latLngToWorldPx(view.center.lat, view.center.lng, view.zoom);
  return {
    x: view.width / 2 + (world.x - center.x),
    y: view.height / 2 + (world.y - center.y),
  };
}

export function unprojectPoint(x: number, y: number, view: ViewState): LatLng {
  const center = latLngToWorldPx(view.center.lat, view.center.lng, view.zoom);
  return worldPxToLatLng(center.x + (x - view.width / 2), center.y + (y - view.height / 2), view.zoom);
}

export interface Bounds {
  w: number;
  s: number;
  e: number;
  n: number;
}

export function viewBounds(view: ViewState, padRatio = 0.28): Bounds {
  const tl = unprojectPoint(-view.width * padRatio, -view.height * padRatio, view);
  const br = unprojectPoint(view.width * (1 + padRatio), view.height * (1 + padRatio), view);
  return {
    w: Math.max(-180, Math.min(tl.lng, br.lng)),
    s: Math.max(-85, Math.min(tl.lat, br.lat)),
    e: Math.min(180, Math.max(tl.lng, br.lng)),
    n: Math.min(85, Math.max(tl.lat, br.lat)),
  };
}

export function sceneRequestUrl(view: ViewState): string {
  const bounds = viewBounds(view);
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(view.zoom * 2) / 2));
  const params = new URLSearchParams({
    w: bounds.w.toFixed(4),
    s: bounds.s.toFixed(4),
    e: bounds.e.toFixed(4),
    n: bounds.n.toFixed(4),
    z: String(zoom),
  });
  return apiUrl(`/api/map/scene?${params.toString()}`);
}

const sceneCache = new Map<string, Scene>();
const MAX_SCENES = 40;

export async function fetchScene(url: string, signal?: AbortSignal): Promise<Scene> {
  const cached = sceneCache.get(url);
  if (cached) return cached;
  const response = await fetch(url, { signal, headers: { 'X-Requested-With': 'AtlasMap' } });
  if (!response.ok) throw new Error(`Map scene failed (${response.status})`);
  const scene = (await response.json()) as Scene;
  if (sceneCache.size >= MAX_SCENES) {
    const first = sceneCache.keys().next().value;
    if (first) sceneCache.delete(first);
  }
  sceneCache.set(url, scene);
  return scene;
}

/* ------------------------------------------------------------------ theme */

export const ATLAS_THEME = {
  sea: '#c3dbe9',
  seaDeep: '#b4d0e2',
  shore: '#a8c9dc',
  land: '#f4f2ec',
  landEdge: '#e2ded2',
  urban: '#edeae1',
  block: '#e7e2d5',
  building: '#dcd6c6',
  buildingEdge: '#cec7b5',
  park: '#d3e5c6',
  parkEdge: '#bfd5b0',
  water: '#aecfe4',
  waterEdge: '#9dc2d9',
  border: '#c0bcb0',
  roadCasing: '#d9d2c3',
  roadMinor: '#ffffff',
  roadSecondary: '#ffffff',
  roadPrimary: '#fffaf0',
  roadPrimaryCasing: '#cbbd97',
  roadTrunk: '#f6d18c',
  roadTrunkCasing: '#ddb96f',
  label: '#2a3340',
  labelSoft: '#5c6675',
  labelCountry: '#8e8b7e',
  labelDistrict: '#8d8f93',
  halo: 'rgba(255,255,255,0.92)',
};

/* ----------------------------------------------------------------- painter */

function ringPath(ctx: CanvasRenderingContext2D, ring: Ring, view: ViewState, close = true): boolean {
  if (ring.length < 2) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  ctx.beginPath();
  for (let i = 0; i < ring.length; i += 1) {
    const point = projectPoint(ring[i][1], ring[i][0], view);
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  if (close) ctx.closePath();
  // A segment can cross the whole viewport with both endpoints off-screen, so
  // compare bounding boxes instead of individual vertices.
  return maxX > -80 && minX < view.width + 80 && maxY > -80 && minY < view.height + 80;
}

function addRingsToPath(ctx: CanvasRenderingContext2D, rings: Ring[], view: ViewState): void {
  ctx.beginPath();
  for (const ring of rings) {
    if (ring.length < 3) continue;
    for (let i = 0; i < ring.length; i += 1) {
      const point = projectPoint(ring[i][1], ring[i][0], view);
      if (i === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.closePath();
  }
}

function drawRings(
  ctx: CanvasRenderingContext2D,
  rings: Ring[],
  view: ViewState,
  fill?: string,
  stroke?: string,
  strokeWidth = 1
): void {
  if (!rings.length) return;
  ctx.save();
  if (fill) ctx.fillStyle = fill;
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
  }
  for (const ring of rings) {
    const visible = ringPath(ctx, ring, view);
    if (!visible) continue;
    if (fill) ctx.fill();
    if (stroke) ctx.stroke();
  }
  ctx.restore();
}

interface RoadStyle {
  width: number;
  casing: number;
  color: string;
  casingColor: string;
}

function roadStyle(zoom: number, klass: 1 | 2 | 3 | 4): RoadStyle {
  const scale = 0.5 + Math.max(0, Math.min(1, (zoom - 10) / 6)) * 0.95;
  if (klass === 4) {
    return {
      width: 6.8 * scale,
      casing: 2.0,
      color: ATLAS_THEME.roadTrunk,
      casingColor: ATLAS_THEME.roadTrunkCasing,
    };
  }
  if (klass === 1) {
    return {
      width: 4.6 * scale,
      casing: 1.5,
      color: ATLAS_THEME.roadPrimary,
      casingColor: ATLAS_THEME.roadPrimaryCasing,
    };
  }
  if (klass === 2) {
    return {
      width: 3.2 * scale,
      casing: 1.3,
      color: ATLAS_THEME.roadSecondary,
      casingColor: ATLAS_THEME.roadCasing,
    };
  }
  return {
    width: 1.9 * scale,
    casing: 1.0,
    color: ATLAS_THEME.roadMinor,
    casingColor: ATLAS_THEME.roadCasing,
  };
}

function drawRoads(ctx: CanvasRenderingContext2D, scene: Scene, view: ViewState): void {
  if (!scene.roads.length) return;
  const order: Array<1 | 2 | 3 | 4> = [3, 2, 1, 4];
  const groups = order.map((klass) => ({
    klass,
    roads: scene.roads.filter((road) => road.c === klass),
  }));

  ctx.save();
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Casing pass first so junctions blend together.
  for (const group of groups) {
    if (!group.roads.length) continue;
    const style = roadStyle(view.zoom, group.klass);
    ctx.strokeStyle = style.casingColor;
    ctx.lineWidth = style.width + style.casing;
    for (const road of group.roads) {
      if (ringPath(ctx, road.g, view, false)) ctx.stroke();
    }
  }

  for (const group of groups) {
    if (!group.roads.length) continue;
    const style = roadStyle(view.zoom, group.klass);
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    for (const road of group.roads) {
      if (ringPath(ctx, road.g, view, false)) ctx.stroke();
    }
  }
  ctx.restore();
}

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxesOverlap(a: LabelBox, b: LabelBox, pad = 2): boolean {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  );
}

function drawLabels(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  view: ViewState
): LabelBox[] {
  const placed: LabelBox[] = [];
  const labels = [...scene.labels].sort((a, b) => {
    if (a.k === 'country' && b.k !== 'country') return -1;
    if (b.k === 'country' && a.k !== 'country') return 1;
    if (a.k === 'district' && b.k !== 'district') return 1;
    if (b.k === 'district' && a.k !== 'district') return -1;
    return b.r - a.r;
  });

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  for (const label of labels) {
    const point = projectPoint(label.y, label.x, view);
    if (point.x < 12 || point.y < 12 || point.x > view.width - 12 || point.y > view.height - 12) continue;

    let font: string;
    let color: string;
    let text: string;
    if (label.k === 'country') {
      font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
      color = ATLAS_THEME.labelCountry;
      text = label.n.toUpperCase();
    } else if (label.k === 'district') {
      font = '600 9px "Plus Jakarta Sans", "DM Sans", sans-serif';
      color = ATLAS_THEME.labelDistrict;
      text = label.n.toUpperCase();
    } else if (label.r >= 3) {
      font = '700 13.5px "Plus Jakarta Sans", "DM Sans", sans-serif';
      color = ATLAS_THEME.label;
      text = label.n.toUpperCase().split('').join('\u200a');
    } else if (label.r === 2) {
      font = '600 12px "Plus Jakarta Sans", "DM Sans", sans-serif';
      color = ATLAS_THEME.labelSoft;
      text = label.n;
    } else {
      font = '500 10.5px "DM Sans", sans-serif';
      color = '#6b7280';
      text = label.n;
    }

    ctx.font = font;
    const width = ctx.measureText(text).width;
    const height = label.k === 'country' || label.k === 'district' ? 12 : label.r >= 3 ? 17 : 14;
    const dot = label.k !== 'country' && label.r >= 2;
    const offsetX = dot ? 7 : 0;
    const box: LabelBox = {
      x: point.x - width / 2 - 3 + offsetX,
      y: point.y - height / 2,
      w: width + 6,
      h: height,
    };

    let blocked = false;
    for (const other of placed) {
      if (boxesOverlap(box, other, 2)) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    if (dot) {
      ctx.beginPath();
      ctx.arc(point.x - 1, point.y, label.r >= 3 ? 2.6 : 2, 0, Math.PI * 2);
      ctx.fillStyle = label.r >= 3 ? '#111827' : '#94a3b8';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.strokeStyle = ATLAS_THEME.halo;
    ctx.lineWidth = 3.2;
    ctx.strokeText(text, box.x + 3, point.y);
    ctx.fillStyle = color;
    ctx.fillText(text, box.x + 3, point.y);
    placed.push(box);
  }
  ctx.restore();
  return placed;
}

function drawRoadLabels(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  view: ViewState,
  occupied: LabelBox[]
): void {
  if (view.zoom < 14) return;
  const placed: LabelBox[] = [...occupied];
  const seen = new Set<string>();
  let count = 0;
  ctx.save();
  ctx.font = '500 9.5px "DM Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  for (const road of scene.roads) {
    if (!road.n || road.c === 3 || count >= 16) continue;
    if (seen.has(road.n)) continue;
    if (road.g.length < 2) continue;
    const a = projectPoint(road.g[0][1], road.g[0][0], view);
    const b = projectPoint(road.g[road.g.length - 1][1], road.g[road.g.length - 1][0], view);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const width = ctx.measureText(road.n).width;
    if (length < width + 36) continue;

    let angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;

    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    if (midX < 40 || midY < 24 || midX > view.width - 40 || midY > view.height - 24) continue;

    const box: LabelBox = { x: midX - width / 2, y: midY - 7, w: width, h: 14 };
    if (placed.some((other) => boxesOverlap(box, other, 4))) continue;

    ctx.save();
    ctx.translate(midX, midY);
    ctx.rotate(angle);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 3;
    ctx.strokeText(road.n, 0, 0);
    ctx.fillStyle = '#6b6357';
    ctx.fillText(road.n, 0, 0);
    ctx.restore();
    placed.push(box);
    seen.add(road.n);
    count += 1;
  }
  ctx.restore();
}

export function paintScene(
  ctx: CanvasRenderingContext2D,
  scene: Scene | null,
  view: ViewState,
  options: { pixelRatio: number; loading?: boolean }
): void {
  const { width, height } = view;
  const dpr = options.pixelRatio;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, ATLAS_THEME.sea);
  gradient.addColorStop(1, ATLAS_THEME.seaDeep);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  if (!scene) {
    // Quiet placeholder while the first scene arrives.
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    const step = 46;
    for (let x = -height; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + height, height);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  drawRings(ctx, scene.land, view, ATLAS_THEME.land, ATLAS_THEME.landEdge, 1.2);

  // Everything urban is clipped to the coastline so streets stop at the sea.
  if (scene.land.length) {
    ctx.save();
    addRingsToPath(ctx, scene.land, view);
    ctx.clip();
    drawRings(ctx, scene.urban, view, ATLAS_THEME.urban);
    drawRings(ctx, scene.blocks, view, ATLAS_THEME.block);
    drawRings(ctx, scene.parks, view, ATLAS_THEME.park, ATLAS_THEME.parkEdge, 0.7);
    drawRings(ctx, scene.buildings, view, ATLAS_THEME.building, ATLAS_THEME.buildingEdge, 0.5);
    drawRoads(ctx, scene, view);
    ctx.restore();
  } else {
    drawRings(ctx, scene.urban, view, ATLAS_THEME.urban);
    drawRings(ctx, scene.blocks, view, ATLAS_THEME.block);
    drawRings(ctx, scene.parks, view, ATLAS_THEME.park, ATLAS_THEME.parkEdge, 0.7);
    drawRings(ctx, scene.buildings, view, ATLAS_THEME.building, ATLAS_THEME.buildingEdge, 0.5);
    drawRoads(ctx, scene, view);
  }

  drawRings(ctx, scene.water, view, ATLAS_THEME.water, ATLAS_THEME.waterEdge, 0.9);
  drawRings(ctx, scene.rivers, view, ATLAS_THEME.water);

  if (scene.borders.length) {
    ctx.save();
    ctx.setLineDash([3, 3]);
    drawRings(ctx, scene.borders, view, undefined, ATLAS_THEME.border, 0.9);
    ctx.restore();
  }

  const placed = drawLabels(ctx, scene, view);
  drawRoadLabels(ctx, scene, view, placed);

  if (options.loading) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 9px "JetBrains Mono", monospace';
    ctx.fillText('LOADING ATLAS…', 10, 14);
    ctx.restore();
  }
}

/* --------------------------------------------------------------- utilities */

export function formatScaleBar(meters: number): string {
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${km >= 10 ? Math.round(km) : km.toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

export function scaleBarForView(view: ViewState): { meters: number; px: number } {
  const metersPerPixel =
    (156543.03392 * Math.cos((view.center.lat * Math.PI) / 180)) / Math.pow(2, view.zoom);
  const targetPx = 84;
  const raw = metersPerPixel * targetPx;
  const steps = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000];
  let chosen = steps[0];
  for (const step of steps) {
    if (step <= raw) chosen = step;
  }
  return { meters: chosen, px: chosen / metersPerPixel };
}
