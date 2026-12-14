import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PlaceResult } from './fabric.ts';

/**
 * Streets, door numbers, and named places in the Truro service area.
 * Derived from OpenStreetMap (ODbL). Used when the live geocoder is down,
 * and to fill out a short live list. Live Photon/Nominatim hits stay first.
 */
interface GazRow {
  a: string;
  s: string;
  lat: number;
  lng: number;
  k: 'street' | 'landmark';
  h: string;
  c: string;
}

let cached: GazRow[] | null = null;

function loadRows(): GazRow[] {
  if (cached) return cached;
  try {
    const file = fileURLToPath(new URL('./truroGazetteer.json', import.meta.url));
    cached = JSON.parse(fs.readFileSync(file, 'utf8')) as GazRow[];
  } catch {
    cached = [];
  }
  return cached;
}

function nearness(row: GazRow, bias?: { lat: number; lng: number }): number {
  if (!bias) return 0;
  const dLat = row.lat - bias.lat;
  const dLng = row.lng - bias.lng;
  return dLat * dLat + dLng * dLng;
}

/** Matching Truro-area addresses from the bundled list. */
export function localPlaceSearch(query: string, bias?: { lat: number; lng: number }): PlaceResult[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const numberMatch = q.match(/^(\d+)\b/);
  const houseQuery = numberMatch ? numberMatch[1] : '';
  const rest = q.replace(/^\d+\s*/, '').trim();
  const scored: Array<{ row: GazRow; score: number }> = [];

  for (const row of loadRows()) {
    const street = row.s;
    const address = row.a.toLowerCase();
    let score = 0;
    if (row.k === 'street' && street.split(' ')[0] === q) score = 450;
    else if (row.k === 'street' && (street === q || street.startsWith(q))) score = 400;
    else if (row.k === 'street' && street.includes(q)) score = 320;
    else if (
      houseQuery &&
      row.h === houseQuery &&
      (rest.length < 2 || street.includes(rest) || address.includes(rest))
    ) {
      score = 360;
    } else if (address.startsWith(q)) score = 240;
    else if (street.includes(q) || address.includes(q)) score = 160;
    else continue;
    if (!houseQuery && row.h) score -= 30;
    // "695 Prince Street, Truro Town Hall, Truro, Nova Scotia" names a place.
    // Keep those above bare door numbers, and keep the street itself above both.
    if (row.a.split(',').length >= 4) score += 80;
    scored.push({ row, score });
  }

  scored.sort(
    (a, b) => b.score - a.score || nearness(a.row, bias) - nearness(b.row, bias) || a.row.a.length - b.row.a.length
  );

  const seen = new Set<string>();
  const out: PlaceResult[] = [];
  for (const { row } of scored) {
    const key = row.a.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      address: row.a,
      lat: row.lat,
      lng: row.lng,
      kind: row.k,
      city: row.c,
      country: 'Canada',
    });
    if (out.length >= 8) break;
  }
  return out;
}
