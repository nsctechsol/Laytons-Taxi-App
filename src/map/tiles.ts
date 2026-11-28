import { useSyncExternalStore } from 'react';

/**
 * Raster tile background ("streets" mode).
 *
 * The ATLAS engine draws its own vector map from data that ships with the repo.
 * This module is the other option: ordinary XYZ raster tiles, exactly like a
 * classic leaflet/Google map — real streets, real buildings, real labels.
 *
 * The tile endpoint is an admin setting (`map_tile_url`), so it can point at the
 * public OpenStreetMap servers, at your own tile server, or at a local MBTiles
 * gateway. Nothing here is hard-coded to a vendor.
 */
export interface TileSettings {
  url: string;
  attribution: string;
  maxZoom: number;
}

let current: TileSettings | null = null;
const listeners = new Set<() => void>();

/** Called once the platform config arrives (see src/App.tsx). */
export function configureTiles(next: TileSettings | null): void {
  const normalised =
    next && typeof next.url === 'string' && next.url.includes('{z}') && next.url.includes('{x}')
      ? { url: next.url, attribution: next.attribution || '', maxZoom: Math.max(3, Math.min(20, next.maxZoom || 19)) }
      : null;

  const sameAsBefore =
    (!current && !normalised) ||
    (current && normalised && current.url === normalised.url && current.maxZoom === normalised.maxZoom && current.attribution === normalised.attribution);

  current = normalised;
  if (!sameAsBefore) listeners.forEach((listener) => listener());
}

export function currentTiles(): TileSettings | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTileSettings(): TileSettings | null {
  return useSyncExternalStore(subscribe, currentTiles, () => null);
}

/** Fill in {z}/{x}/{y} (and {s} / {-y} for TMS-style servers). */
export function tileUrl(template: string, x: number, y: number, z: number): string {
  const subdomains = ['a', 'b', 'c'];
  return template
    .replace(/\{s\}/g, subdomains[Math.abs(x + y) % subdomains.length])
    .replace(/\{z\}/g, String(z))
    .replace(/\{x\}/g, String(x))
    .replace(/\{-y\}/g, String(2 ** z - 1 - y))
    .replace(/\{y\}/g, String(y));
}
