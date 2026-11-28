import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { loadAuthUser, verifySessionToken, type AuthUser } from './auth.ts';
import { createNotification, db, getSettingsMap } from './db.ts';
import { haversineDistanceKm, isValidLatLng, pruneStaleDrivers } from './geo.ts';

interface ClientConn {
  ws: WebSocket;
  user: AuthUser;
}

const clientsByUserId = new Map<number, Set<ClientConn>>();
const adminConns = new Set<ClientConn>();
const activeDispatchTimers = new Map<number, NodeJS.Timeout>();

export function sendToUser(userId: number, event: string, payload: unknown): void {
  const conns = clientsByUserId.get(userId);
  if (!conns) return;
  const msg = JSON.stringify({ event, payload });
  for (const conn of conns) {
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(msg);
    }
  }
}

export function broadcastToAdmins(event: string, payload: unknown): void {
  const msg = JSON.stringify({ event, payload });
  for (const conn of adminConns) {
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(msg);
    }
  }
}

export function clearDispatchTimer(rideId: number): void {
  const existing = activeDispatchTimers.get(rideId);
  if (existing) {
    clearTimeout(existing);
    activeDispatchTimers.delete(rideId);
  }
}

export function handleDriverLocationUpdate(params: {
  driverId: number;
  userId: number;
  latitude: number;
  longitude: number;
  heading?: number;
  speed_kmh?: number;
  accuracy_meters?: number;
}): void {
  const { driverId, latitude, longitude, heading = 0, speed_kmh = 0, accuracy_meters = 10 } = params;

  db.prepare(
    `INSERT INTO driver_locations (driver_id, latitude, longitude, heading, speed_kmh, accuracy_meters, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(driver_id) DO UPDATE SET
       latitude = excluded.latitude,
       longitude = excluded.longitude,
       heading = excluded.heading,
       speed_kmh = excluded.speed_kmh,
       accuracy_meters = excluded.accuracy_meters,
       updated_at = datetime('now')`
  ).run(driverId, latitude, longitude, heading, speed_kmh, accuracy_meters);

  // Check if driver has an active ride
  const activeRide = db
    .prepare(
      `SELECT r.id, r.booking_code, r.status, r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng,
              c.user_id as customer_user_id
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       WHERE r.driver_id = ?
         AND r.status IN ('Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started')
       ORDER BY r.id DESC
       LIMIT 1`
    )
    .get(driverId) as
    | {
        id: number;
        booking_code: string;
        status: string;
        pickup_lat: number;
        pickup_lng: number;
        destination_lat: number;
        destination_lng: number;
        customer_user_id: number;
      }
    | undefined;

  if (activeRide) {
    db.prepare(
      `INSERT INTO ride_tracking (ride_id, driver_id, latitude, longitude, heading, speed_kmh, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
    ).run(activeRide.id, driverId, latitude, longitude, heading, speed_kmh);

    const targetLat = activeRide.status === 'Trip Started' ? activeRide.destination_lat : activeRide.pickup_lat;
    const targetLng = activeRide.status === 'Trip Started' ? activeRide.destination_lng : activeRide.pickup_lng;
    const distKm = haversineDistanceKm(latitude, longitude, targetLat, targetLng);
    const etaMin = Math.max(1, Math.round((distKm / Math.max(18, speed_kmh || 28)) * 60));

    // Strictly notify ONLY the ride's customer and authorized admins
    sendToUser(activeRide.customer_user_id, 'driver_location', {
      ride_id: activeRide.id,
      driver_id: driverId,
      latitude,
      longitude,
      heading,
      speed_kmh,
      distance_to_target_km: distKm,
      eta_minutes: etaMin,
      updated_at: new Date().toISOString(),
    });
  }

  // Notify admins for Live Fleet Map
  broadcastToAdmins('fleet_location', {
    driver_id: driverId,
    latitude,
    longitude,
    heading,
    speed_kmh,
    active_ride_id: activeRide?.id ?? null,
    updated_at: new Date().toISOString(),
  });
}

export function dispatchNextDriverForRide(rideId: number): void {
  clearDispatchTimer(rideId);

  const ride = db
    .prepare(
      `SELECT r.*, vc.name as category_name, u.full_name as customer_name, c.user_id as customer_user_id
       FROM rides r
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users u ON u.id = c.user_id
       WHERE r.id = ?`
    )
    .get(rideId) as
    | {
        id: number;
        booking_code: string;
        status: string;
        customer_user_id: number;
        customer_name: string;
        category_name: string;
        pickup_address: string;
        pickup_lat: number;
        pickup_lng: number;
        destination_address: string;
        destination_lat: number;
        destination_lng: number;
        estimated_distance_km: number;
        estimated_duration_min: number;
        estimated_fare: number;
      }
    | undefined;

  if (!ride || ride.status !== 'Searching for Driver') {
    return;
  }

  const settings = getSettingsMap();
  const timeoutSec = Math.max(10, Number(settings.driver_request_timeout_sec || '60'));

  // Find next queued candidate who is still approved, online, and not busy
  const nextReq = db
    .prepare(
      `SELECT rr.id, rr.driver_id, rr.distance_to_pickup_km, d.user_id as driver_user_id
       FROM ride_requests rr
       INNER JOIN drivers d ON d.id = rr.driver_id
       INNER JOIN users u ON u.id = d.user_id
       WHERE rr.ride_id = ?
         AND rr.status = 'queued'
         AND u.status = 'active'
         AND d.approval_status = 'approved'
         AND d.is_online = 1
         AND d.is_busy = 0
       ORDER BY rr.distance_to_pickup_km ASC, rr.id ASC
       LIMIT 1`
    )
    .get(rideId) as { id: number; driver_id: number; distance_to_pickup_km: number; driver_user_id: number } | undefined;

  if (!nextReq) {
    // Mark any remaining queued requests as expired because drivers went offline/busy
    db.prepare(`UPDATE ride_requests SET status = 'expired' WHERE ride_id = ? AND status = 'queued'`).run(rideId);
    db.prepare(
      `UPDATE rides SET status = 'No Driver Available', updated_at = datetime('now') WHERE id = ? AND status = 'Searching for Driver'`
    ).run(rideId);
    db.prepare(
      `INSERT INTO ride_status_history (ride_id, status, notes) VALUES (?, 'No Driver Available', 'All eligible nearby drivers declined or timed out')`
    ).run(rideId);

    createNotification({
      userId: ride.customer_user_id,
      targetRole: 'customer',
      title: 'No Driver Available',
      message: `No nearby ${ride.category_name} drivers accepted booking ${ride.booking_code}. Please try again or increase search radius.`,
      type: 'no_driver',
      rideId: ride.id,
    });

    sendToUser(ride.customer_user_id, 'ride_status_update', {
      ride_id: ride.id,
      status: 'No Driver Available',
    });
    broadcastToAdmins('booking_update', { ride_id: ride.id, status: 'No Driver Available' });
    return;
  }

  const expiresAtIso = new Date(Date.now() + timeoutSec * 1000).toISOString();
  db.prepare(
    `UPDATE ride_requests SET status = 'sent', expires_at = ? WHERE id = ?`
  ).run(expiresAtIso, nextReq.id);

  const firstName = ride.customer_name.split(' ')[0] || ride.customer_name;
  createNotification({
    userId: nextReq.driver_user_id,
    targetRole: 'driver',
    title: 'New Ride Request',
    message: `${firstName} needs a ${ride.category_name} ride from ${ride.pickup_address} (${ride.estimated_distance_km} km).`,
    type: 'new_ride_request',
    rideId: ride.id,
  });

  sendToUser(nextReq.driver_user_id, 'ride_request', {
    request_id: nextReq.id,
    ride_id: ride.id,
    booking_code: ride.booking_code,
    customer_first_name: firstName,
    category_name: ride.category_name,
    pickup_address: ride.pickup_address,
    pickup_lat: ride.pickup_lat,
    pickup_lng: ride.pickup_lng,
    destination_address: ride.destination_address,
    destination_lat: ride.destination_lat,
    destination_lng: ride.destination_lng,
    distance_to_pickup_km: nextReq.distance_to_pickup_km,
    estimated_distance_km: ride.estimated_distance_km,
    estimated_duration_min: ride.estimated_duration_min,
    estimated_fare: ride.estimated_fare,
    timeout_sec: timeoutSec,
    remaining_sec: timeoutSec,
    expires_at: expiresAtIso,
  });

  const timer = setTimeout(() => {
    const currentReq = db.prepare('SELECT status FROM ride_requests WHERE id = ?').get(nextReq.id) as
      | { status: string }
      | undefined;
    if (currentReq && currentReq.status === 'sent') {
      db.prepare(
        `UPDATE ride_requests SET status = 'expired', responded_at = datetime('now') WHERE id = ?`
      ).run(nextReq.id);
      sendToUser(nextReq.driver_user_id, 'ride_request_expired', { request_id: nextReq.id, ride_id: ride.id });
      dispatchNextDriverForRide(rideId);
    }
  }, timeoutSec * 1000);

  activeDispatchTimers.set(rideId, timer);
}

export function attachWebSocketServer(httpServer: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const token = url.searchParams.get('token');
      if (!token) {
        ws.close(4001, 'Missing auth token');
        return;
      }
      const parsed = verifySessionToken(token);
      if (!parsed) {
        ws.close(4001, 'Invalid session');
        return;
      }
      const user = loadAuthUser(parsed.userId);
      if (!user || user.status === 'suspended') {
        ws.close(4003, 'Unauthorized');
        return;
      }

      const conn: ClientConn = { ws, user };
      if (!clientsByUserId.has(user.id)) {
        clientsByUserId.set(user.id, new Set());
      }
      clientsByUserId.get(user.id)!.add(conn);
      if (user.role === 'admin') {
        adminConns.add(conn);
      }

      ws.send(JSON.stringify({ event: 'connected', payload: { user_id: user.id, role: user.role } }));

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type?: string; payload?: Record<string, unknown> };
          if (msg.type === 'location_update' && user.role === 'driver' && user.driver_id) {
            const p = msg.payload || {};
            const lat = Number(p.latitude);
            const lng = Number(p.longitude);
            if (!isValidLatLng(lat, lng)) return;
            const driverRow = db
              .prepare('SELECT approval_status, is_online FROM drivers WHERE id = ?')
              .get(user.driver_id) as { approval_status: string; is_online: number } | undefined;
            if (!driverRow || driverRow.approval_status !== 'approved') return;
            handleDriverLocationUpdate({
              driverId: user.driver_id,
              userId: user.id,
              latitude: lat,
              longitude: lng,
              heading: Number(p.heading || 0),
              speed_kmh: Number(p.speed_kmh || 0),
              accuracy_meters: Number(p.accuracy_meters || 10),
            });
          } else if (msg.type === 'ping') {
            ws.send(JSON.stringify({ event: 'pong', payload: { ts: Date.now() } }));
          }
        } catch {
          // Ignore malformed JSON frames
        }
      });

      ws.on('close', () => {
        clientsByUserId.get(user.id)?.delete(conn);
        if (clientsByUserId.get(user.id)?.size === 0) {
          clientsByUserId.delete(user.id);
        }
        adminConns.delete(conn);
      });
    } catch {
      ws.close(4000, 'Connection error');
    }
  });

  // Periodic stale GPS cleanup every 30 seconds
  setInterval(() => {
    try {
      const settings = getSettingsMap();
      const threshold = Math.max(30, Number(settings.stale_location_threshold_sec || '90'));
      const pruned = pruneStaleDrivers(threshold);
      if (pruned > 0) {
        broadcastToAdmins('fleet_pruned', { count: pruned });
      }
    } catch {
      // ignore interval errors
    }
  }, 30_000);
}
