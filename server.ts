import 'dotenv/config';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import compression from 'compression';
import { createServer as createViteServer } from 'vite';
import { requireAuth, type AuthedRequest } from './server/auth.ts';
import { db, getSettingsMap, initDatabase, uploadsDir } from './server/db.ts';
import { isValidLatLng } from './server/geo.ts';
import { attachWebSocketServer } from './server/realtime.ts';
import authRoutes from './server/routes/auth.ts';
import customerRoutes from './server/routes/customer.ts';
import driverRoutes from './server/routes/driver.ts';
import adminRoutes from './server/routes/admin.ts';
import mapRoutes from './server/routes/map.ts';
import { mapRoute, resolveMapCenter, searchContext } from './server/map/index.ts';
import { reverseAddress } from './server/map/geocode.ts';
import { searchPlaces } from './server/map/geocode.ts';
import { firebaseWebConfig } from './server/firebasePhone.ts';
import { mailTransportLabel } from './server/mail.ts';
import { smsConfigProblem } from './server/sms.ts';
import { serviceWindow } from './src/lib/serviceHours.ts';

initDatabase();

const app = express();

// ---------------------------------------------------------------------------
// Cross-origin access.
//
// The browser app and the dev server share an origin, so it needs none of this.
// The packaged mobile app does: a Capacitor WebView is served from
// https://localhost (Android) / capacitor://localhost (iOS), which makes every
// request to your machine cross-origin. Without these headers the app fails at
// the "Connect to your server" step with a bare network error.
//
// Add more origins with CORS_ORIGINS=https://taxi.example.com,https://other
// ---------------------------------------------------------------------------
const EXTRA_ORIGINS = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const NATIVE_ORIGIN = /^(https?:\/\/localhost|capacitor:\/\/localhost|ionic:\/\/localhost)$/i;

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }
  const allowed =
    NATIVE_ORIGIN.test(origin) ||
    EXTRA_ORIGINS.includes(origin) ||
    // Very handy for testing from a phone on the same Wi-Fi; locked down in production.
    process.env.NODE_ENV !== 'production';

  if (!allowed) {
    if (req.method === 'OPTIONS') {
      res.status(403).end();
      return;
    }
    next();
    return;
  }

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '86400');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Vector map scenes are large JSON payloads; gzip cuts them by ~85%.
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true }));

// Static public uploads ONLY for non-sensitive profile & vehicle photos
app.use('/uploads/profiles', express.static(path.join(uploadsDir, 'profiles')));
app.use('/uploads/vehicles', express.static(path.join(uploadsDir, 'vehicles')));

// Restricted, authenticated access for sensitive driver documents
app.get('/api/files/documents/:filename', requireAuth, (req: AuthedRequest, res) => {
  const filename = path.basename(String(req.params.filename || ''));
  if (!filename) {
    res.status(400).json({ error: 'Filename required.' });
    return;
  }
  const doc = db
    .prepare('SELECT dd.driver_id FROM driver_documents dd WHERE dd.file_path = ?')
    .get(filename) as { driver_id: number } | undefined;

  if (!doc) {
    // Also allow vehicle registration doc referenced on vehicles table
    const vehDoc = db
      .prepare('SELECT driver_id FROM vehicles WHERE registration_doc = ?')
      .get(filename) as { driver_id: number } | undefined;
    if (!vehDoc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && req.user!.driver_id !== vehDoc.driver_id) {
      res.status(403).json({ error: 'Access denied to this document.' });
      return;
    }
  } else if (req.user!.role !== 'admin' && req.user!.driver_id !== doc.driver_id) {
    res.status(403).json({ error: 'Access denied to this document.' });
    return;
  }

  const fullPath = path.join(uploadsDir, 'documents', filename);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Document file missing on disk.' });
    return;
  }
  res.sendFile(fullPath);
});

app.get('/api/public/firebase', (_req, res) => {
  res.json(firebaseWebConfig());
});

// Public safe platform config (never leaks fcm_server_key or DB credentials)
app.get('/api/public/config', (_req, res) => {
  const settings = getSettingsMap();
  const center = resolveMapCenter(settings);
  const hours = serviceWindow(settings.service_open_time, settings.service_close_time);
  res.json({
    app_name: settings.app_name || 'Laytons Taxi',
    app_logo: settings.app_logo || '',
    currency: settings.currency || 'CAD',
    currency_symbol: settings.currency_symbol || '$',
    country: center.country || settings.country || 'Canada',
    city: center.city || settings.map_city || '',
    default_search_radius_km: Number(settings.default_search_radius_km || '5'),
    driver_request_timeout_sec: Number(settings.driver_request_timeout_sec || '60'),
    gps_update_interval_sec: Number(settings.gps_update_interval_sec || '4'),
    notifications_enabled: settings.notifications_enabled !== '0',
    sound_alerts_enabled: settings.sound_alerts_enabled !== '0',
    fcm_vapid_key: settings.fcm_vapid_key || '',
    maps_api_key: '',
    map_engine: 'atlas',
    map_style: settings.map_style === 'atlas' ? 'atlas' : 'streets',
    map_tile_url: settings.map_tile_url || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    map_tile_attribution: settings.map_tile_attribution || '© OpenStreetMap contributors',
    map_tile_max_zoom: Number(settings.map_tile_max_zoom || '19'),
    map_center_lat: center.lat,
    map_center_lng: center.lng,
    map_default_zoom: center.zoom,
    map_city: center.city,
    map_country: center.country,
    map_country_iso2: center.country_iso2,
    service_open_time: hours.opensAt,
    service_close_time: hours.closesAt,
  });
});

/* ------------------------------------------------------------------------- *
 * Own map services — no Google Maps, Mapbox, OSM tiles, Nominatim or OSRM.
 * ------------------------------------------------------------------------- */

app.get('/api/geocode/reverse', (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!isValidLatLng(lat, lng)) {
    res.status(400).json({ error: 'Valid lat and lng required.' });
    return;
  }
  void reverseAddress(lat, lng)
    .then((result) => {
      res.json({
        formatted_address: result.formatted_address,
        street: result.street,
        house_number: result.house_number,
        city: result.city,
        country: result.country,
        lat: result.lat,
        lng: result.lng,
        distance_m: result.distance_m,
        source: result.source,
      });
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Reverse geocode failed.';
      res.status(502).json({ error: message });
    });
});

app.get('/api/places/autocomplete', (req, res, next) => {
  const q = String(req.query.q || '').trim();
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (q.length < 2) {
    res.json({ suggestions: [] });
    return;
  }
  const context = searchContext(getSettingsMap());
  const bias = isValidLatLng(lat, lng) ? { lat, lng } : context.bias;
  void searchPlaces(q, bias, context.scope)
    .then((suggestions) => res.json({ suggestions }))
    .catch(next);
});

app.get('/api/route', (req, res) => {
  const originLat = Number(req.query.originLat);
  const originLng = Number(req.query.originLng);
  const destLat = Number(req.query.destLat);
  const destLng = Number(req.query.destLng);

  if (!isValidLatLng(originLat, originLng) || !isValidLatLng(destLat, destLng)) {
    res.status(400).json({ error: 'Valid origin and destination coordinates required.' });
    return;
  }

  const route = mapRoute(originLat, originLng, destLat, destLng);
  res.json({
    path: route.path,
    distanceKm: route.distanceKm,
    durationMin: route.durationMin,
    source: route.source === 'atlas-grid' ? 'atlas' : 'atlas-direct',
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/map', mapRoutes);
app.use('/api', customerRoutes);
app.use('/api/driver', driverRoutes);
app.use('/api/admin', adminRoutes);

// Global JSON error handler for Multer & API exceptions
app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api/')) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(400).json({ error: message });
    return;
  }
  next(err);
});

// ---------------------------------------------------------------------------
// Optional HTTPS.
//
// Browsers only expose geolocation (and service workers, i.e. the installable
// PWA) on a "secure context": https, or localhost. A phone opening
// http://192.168.x.x:3000 in its browser therefore cannot get GPS — the driver
// flow needs the APK or this HTTPS mode.
//
//   npm run dev:https      # generates certs/ and starts on https://<lan-ip>:3443
// ---------------------------------------------------------------------------
const HTTPS_CERT = process.env.HTTPS_CERT || path.resolve('certs', 'dev-cert.pem');
const HTTPS_KEY = process.env.HTTPS_KEY || path.resolve('certs', 'dev-key.pem');
// Opt-in only: a leftover certs/ folder must never silently switch the URL
// scheme out from under `npm run dev`.
const useHttps =
  process.env.HTTPS === '1' && fs.existsSync(HTTPS_CERT) && fs.existsSync(HTTPS_KEY);

const httpServer = useHttps
  ? https.createServer({ cert: fs.readFileSync(HTTPS_CERT), key: fs.readFileSync(HTTPS_KEY) }, app)
  : http.createServer(app);
attachWebSocketServer(httpServer);

/** Every non-internal IPv4 address, so the phone knows what to dial. */
function lanAddresses(): string[] {
  const found: string[] = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
    }
  }
  return found;
}

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  const HOST = process.env.HOST || '0.0.0.0';
  httpServer.listen(PORT, HOST, () => {
    const center = resolveMapCenter(getSettingsMap());
    const scheme = useHttps ? 'https' : 'http';
    console.log('');
    console.log('  Laytons Taxi is running');
    console.log(`  on this computer   ${scheme}://localhost:${PORT}`);
    for (const address of lanAddresses()) {
      console.log(`  from this network  ${scheme}://${address}:${PORT}`);
    }
    console.log(`  map                ${center.city}, ${center.country} (${center.lat}, ${center.lng} @ z${center.zoom})`);
    console.log('');
    console.log('  Phone on the same Wi-Fi: open the "from this network" address above,');
    console.log('  or type it into the Laytons Taxi app on first launch.');
    console.log('  If the phone cannot reach it, allow Node.js through the firewall');
    console.log('  (Windows: "Allow an app through Windows Firewall", Private networks).');
    console.log('');
    console.log(`  Receipt email: ${mailTransportLabel()}`);
    const smsProblem = smsConfigProblem();
    console.log(`  Receipt SMS: ${smsProblem ?? 'Twilio settings are present.'}`);
    console.log('');
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
