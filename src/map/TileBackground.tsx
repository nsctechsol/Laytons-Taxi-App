import React, { useEffect, useRef, useState } from 'react';
import { latLngToWorldPx } from './engine.ts';
import type { LatLng } from './engine.ts';
import { tileUrl, type TileSettings } from './tiles.ts';

/**
 * Raster tile background: the same idea as L.tileLayer() in leaflet, drawn on a
 * canvas so it can sit underneath the existing markers, routes and popups.
 *
 * Two details keep the map from ever flashing empty while zooming:
 *  - tiles are cached in memory across map instances (customer, driver, admin
 *    share one cache),
 *  - a missing tile is covered with its already-loaded parent tile, scaled up,
 *    until the real one arrives.
 */
const TILE_SIZE = 256;
const CACHE_LIMIT = 420;

const cache = new Map<string, HTMLImageElement>();
const pending = new Set<string>();
const broken = new Set<string>();

interface TileHealth {
  url: string;
  loaded: number;
  failed: number;
}

let health: TileHealth = { url: '', loaded: 0, failed: 0 };

function noteLoaded(url: string): void {
  if (health.url !== url) health = { url, loaded: 0, failed: 0 };
  health.loaded += 1;
}

function noteFailed(url: string): void {
  if (health.url !== url) health = { url, loaded: 0, failed: 0 };
  health.failed += 1;
}

/** True when the provider is refusing us rather than just being slow. */
function providerRefusing(): boolean {
  if (health.failed < 6) return false;
  if (health.loaded === 0) return true;
  return health.failed / (health.loaded + health.failed) > 0.75;
}

/** Draw the best cached ancestor of tile (tx, ty) at zoom z into a screen rect. */
function drawAncestor(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  z: number,
  source: number,
  rect: { x: number; y: number; size: number },
  settings: TileSettings
): boolean {
  for (let k = 1; k <= 5; k += 1) {
    const zoom = z - k;
    if (zoom < 0) return false;
    const scale = 2 ** k;
    const parentX = Math.floor(tx / scale);
    const parentY = Math.floor(ty / scale);
    const parent = cache.get(`${settings.url}|${zoom}/${((parentX % source) + source) % source}/${parentY}`);
    if (!parent) continue;
    const piece = TILE_SIZE / scale;
    const sx = (tx - parentX * scale) * piece;
    const sy = (ty - parentY * scale) * piece;
    ctx.drawImage(parent, sx, sy, piece, piece, rect.x, rect.y, rect.size, rect.size);
    return true;
  }
  return false;
}

interface TileBackgroundProps {
  center: LatLng;
  zoom: number;
  width: number;
  height: number;
  pixelRatio: number;
  settings: TileSettings;
  onUnavailable?: () => void;
}

export const TileBackground: React.FC<TileBackgroundProps> = ({
  center,
  zoom,
  width,
  height,
  pixelRatio,
  settings,
  onUnavailable,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastViewRef = useRef<{ center: LatLng; zoom: number; width: number; height: number } | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const z = Math.max(2, Math.min(settings.maxZoom, Math.round(zoom)));
    const scale = 2 ** (zoom - z);
    const source = 2 ** z;
    const centerWorld = latLngToWorldPx(center.lat, center.lng, z);

    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.fillStyle = '#e9e6df';
    ctx.fillRect(0, 0, width, height);

    const span = TILE_SIZE * scale;
    const left = width / 2 - centerWorld.x * scale;
    const top = height / 2 - centerWorld.y * scale;
    const firstX = Math.floor(-left / span);
    const lastX = Math.floor((width - left) / span);
    const firstY = Math.floor(-top / span);
    const lastY = Math.floor((height - top) / span);

    if ((lastX - firstX) * (lastY - firstY) > 400) return;

    let requested = 0;

    for (let ty = firstY; ty <= lastY; ty += 1) {
      if (ty < 0 || ty >= source) continue;
      for (let tx = firstX; tx <= lastX; tx += 1) {
        const wrappedX = ((tx % source) + source) % source;
        const key = `${settings.url}|${z}/${wrappedX}/${ty}`;
        const image = cache.get(key);
        const rect = { x: left + tx * span, y: top + ty * span, size: span + 0.6 };

        if (image) {
          ctx.drawImage(image, rect.x, rect.y, rect.size, rect.size);
          continue;
        }

        // Keep the previous imagery on screen instead of showing a hole.
        drawAncestor(ctx, tx, ty, z, source, rect, settings);

        if (broken.has(key) || pending.has(key)) continue;

        pending.add(key);
        requested += 1;
        const next = new Image();
        next.decoding = 'async';
        // Never strip the Referer: OpenStreetMap's tile policy treats requests
        // without one as hotlinking and answers "Access denied".
        next.referrerPolicy = 'strict-origin-when-cross-origin';
        next.onload = () => {
          pending.delete(key);
          if (cache.size >= CACHE_LIMIT) {
            const oldest = cache.keys().next();
            if (!oldest.done) cache.delete(oldest.value);
          }
          cache.set(key, next);
          noteLoaded(settings.url);
          setRevision((value) => value + 1);
        };
        next.onerror = () => {
          pending.delete(key);
          broken.add(key);
          noteFailed(settings.url);
          if (providerRefusing()) onUnavailable?.();
        };
        next.src = tileUrl(settings.url, wrappedX, ty, z);
      }
    }

    lastViewRef.current = { center, zoom, width, height };
    void requested;
  }, [center.lat, center.lng, zoom, width, height, pixelRatio, settings, onUnavailable, revision]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0"
      width={Math.max(1, Math.round(width * pixelRatio))}
      height={Math.max(1, Math.round(height * pixelRatio))}
      style={{ width: `${width}px`, height: `${height}px` }}
    />
  );
};
