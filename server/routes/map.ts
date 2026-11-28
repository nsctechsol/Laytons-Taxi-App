import express from 'express';
import { db, getSettingsMap } from '../db.ts';
import { isValidLatLng } from '../geo.ts';
import {
  ATLAS_VERSION,
  buildScene,
  mapAttribution,
  mapCities,
  mapCountries,
  mapReverse,
  mapRoute,
  mapSearch,
  resolveMapCenter,
  searchContext,
} from '../map/index.ts';
import { getCities, getCountryMeta } from '../map/store.ts';

const router = express.Router();

/** Viewport-sized vector scene that the browser paints as the base map. */
router.get('/scene', (req, res) => {
  const w = Number(req.query.w);
  const s = Number(req.query.s);
  const e = Number(req.query.e);
  const n = Number(req.query.n);
  const z = Number(req.query.z || 14);

  if (![w, s, e, n].every((value) => Number.isFinite(value))) {
    res.status(400).json({ error: 'Valid w, s, e, n bounds are required.' });
    return;
  }
  if (e <= w || n <= s) {
    res.status(400).json({ error: 'Invalid map bounds.' });
    return;
  }
  const scene = buildScene({ w, s, e, n }, z);
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json(scene);
});

/** Compact description of the map engine, used by the admin console. */
router.get('/status', (_req, res) => {
  const cities = getCities();
  const settings = getSettingsMap();
  res.json({
    engine: 'atlas',
    version: ATLAS_VERSION,
    provider: 'self-hosted',
    external_apis: [],
    attribution: mapAttribution(),
    places: cities.length,
    countries: getCountryMeta().length,
    center: resolveMapCenter(settings),
  });
});

router.get('/countries', (_req, res) => {
  res.json({ countries: mapCountries() });
});

router.get('/cities', (req, res) => {
  const country = String(req.query.country || '').toUpperCase();
  const limit = Math.min(2000, Math.max(1, Number(req.query.limit) || 600));
  if (!country) {
    res.status(400).json({ error: 'country query parameter is required.' });
    return;
  }
  res.json({ cities: mapCities(country, limit) });
});

/** Own place search: bundled gazetteer + generated street grid + ride history. */
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) {
    res.json({ suggestions: [] });
    return;
  }
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const context = searchContext(getSettingsMap());
  const bias = isValidLatLng(lat, lng) ? { lat, lng } : context.bias;
  const results = mapSearch(q, bias, context.scope);

  // Also match addresses the customer has already booked before.
  try {
    const like = `%${q}%`;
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
    for (const row of rows) {
      if (!row.address || !isValidLatLng(row.lat, row.lng)) continue;
      if (results.some((item) => item.address === row.address)) continue;
      results.push({
        address: row.address,
        lat: row.lat,
        lng: row.lng,
        kind: 'landmark',
      });
    }
  } catch {
    // rides table may not exist on a fresh install
  }

  res.json({ suggestions: results.slice(0, 8), engine: 'atlas' });
});

/** Own reverse geocoder: nearest generated street + real city/country names. */
router.get('/reverse', (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!isValidLatLng(lat, lng)) {
    res.status(400).json({ error: 'Valid lat and lng required.' });
    return;
  }
  const result = mapReverse(lat, lng);
  res.json({
    formatted_address: result.address,
    address: result.address,
    street: result.street || '',
    city: result.city || '',
    country: result.country || '',
    lat,
    lng,
    source: 'atlas',
  });
});

/** Own grid router. */
router.get('/route', (req, res) => {
  const oLat = Number(req.query.originLat);
  const oLng = Number(req.query.originLng);
  const dLat = Number(req.query.destLat);
  const dLng = Number(req.query.destLng);
  if (!isValidLatLng(oLat, oLng) || !isValidLatLng(dLat, dLng)) {
    res.status(400).json({ error: 'Valid origin and destination coordinates required.' });
    return;
  }
  const route = mapRoute(oLat, oLng, dLat, dLng);
  res.json({
    path: route.path,
    distanceKm: route.distanceKm,
    durationMin: route.durationMin,
    source: route.source === 'atlas-grid' ? 'atlas' : 'atlas-direct',
    engine: 'atlas',
  });
});

/** Centre resolved from the country / city configured in the admin console. */
router.get('/center', (_req, res) => {
  res.json({ center: resolveMapCenter(getSettingsMap()), engine: 'atlas' });
});

export default router;
