import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { rateLimit, requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { createNotification, db, getSettingsMap, logActivity, uploadsDir } from '../db.ts';
import { calculateFare, haversineDistanceKm, isValidLatLng } from '../geo.ts';
import { serviceWindow } from '../../src/lib/serviceHours.ts';
import { attachReceipts, deliverCompletedRideReceipts } from '../receipts.ts';
import {
  broadcastToAdmins,
  clearDispatchTimer,
  dispatchNextDriverForRide,
  handleDriverLocationUpdate,
  sendToUser,
} from '../realtime.ts';

const router = express.Router();

const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const uploadDriverFiles = multer({
  storage: multer.diskStorage({
    destination: (_req, file, cb) => {
      if (file.fieldname === 'vehicle_photo') {
        cb(null, path.join(uploadsDir, 'vehicles'));
      } else {
        cb(null, path.join(uploadsDir, 'documents'));
      }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!allowedMimes.has(file.mimetype)) {
      cb(new Error('Unsupported file type. Allowed: JPG, PNG, WEBP, PDF.'));
      return;
    }
    cb(null, true);
  },
});

router.use(requireAuth, requireRole('driver'));

// Driver Dashboard Summary
router.get('/dashboard', (req: AuthedRequest, res) => {
  const driverId = req.user!.driver_id!;
  const driver = db
    .prepare(
      `SELECT d.*, u.full_name, u.mobile, u.email, u.profile_picture, u.status as user_status
       FROM drivers d INNER JOIN users u ON u.id = d.user_id WHERE d.id = ?`
    )
    .get(driverId) as Record<string, unknown>;

  const vehicle = db
    .prepare(
      `SELECT v.*, vc.name as category_name, vc.icon_key
       FROM vehicles v INNER JOIN vehicle_categories vc ON vc.id = v.category_id
       WHERE v.driver_id = ? ORDER BY v.is_primary DESC, v.id DESC LIMIT 1`
    )
    .get(driverId);

  const documents = db
    .prepare('SELECT id, document_type, file_path, original_name, verification_status, notes, updated_at FROM driver_documents WHERE driver_id = ?')
    .all(driverId);

  const location = db.prepare('SELECT * FROM driver_locations WHERE driver_id = ?').get(driverId);

  const todayStats = db
    .prepare(
      `SELECT COUNT(*) as today_rides, COALESCE(SUM(final_fare), 0) as today_earnings
       FROM rides
       WHERE driver_id = ? AND status = 'Trip Completed' AND date(completed_at) = date('now')`
    )
    .get(driverId) as { today_rides: number; today_earnings: number };

  const activeRide = db
    .prepare(
      `SELECT r.*, vc.name as category_name,
              cu.full_name as customer_name, cu.mobile as customer_mobile, cu.profile_picture as customer_photo,
              c.average_rating as customer_rating
       FROM rides r
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       WHERE r.driver_id = ?
         AND r.status IN ('Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started')
       ORDER BY r.id DESC LIMIT 1`
    )
    .get(driverId);

  const settings = getSettingsMap();
  const timeoutSec = Math.max(10, Number(settings.driver_request_timeout_sec || '60'));
  const nowMs = Date.now();

  const rawIncoming = db
    .prepare(
      `SELECT rr.id as request_id, rr.ride_id, rr.distance_to_pickup_km, rr.expires_at,
              r.booking_code, r.pickup_address, r.pickup_lat, r.pickup_lng,
              r.destination_address, r.destination_lat, r.destination_lng,
              r.estimated_distance_km, r.estimated_duration_min, r.estimated_fare,
              vc.name as category_name, cu.full_name as customer_name
       FROM ride_requests rr
       INNER JOIN rides r ON r.id = rr.ride_id
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       WHERE rr.driver_id = ? AND rr.status = 'sent' AND r.status = 'Searching for Driver'
       ORDER BY rr.id DESC`
    )
    .all(driverId) as Array<Record<string, unknown>>;

  // Only reveal customer first name and include server-computed remaining_sec (immune to client clock skew)
  const incomingRequests = rawIncoming
    .map((r) => {
      const fullName = String(r.customer_name || 'Passenger');
      const expMs = r.expires_at ? new Date(String(r.expires_at)).getTime() : nowMs + timeoutSec * 1000;
      const remainingSec = Math.max(0, Math.ceil((expMs - nowMs) / 1000));
      const { customer_name: _omitted, ...rest } = r;
      return {
        ...rest,
        customer_first_name: fullName.split(' ')[0],
        timeout_sec: timeoutSec,
        remaining_sec: remainingSec,
      };
    })
    .filter((r) => r.remaining_sec > 0);

  res.json({
    driver,
    vehicle,
    documents,
    location,
    today_stats: todayStats,
    active_ride: activeRide || null,
    incoming_requests: incomingRequests,
  });
});

// Toggle Availability ON / OFF
router.post('/availability', (req: AuthedRequest, res) => {
  const driverId = req.user!.driver_id!;
  const online = Boolean(req.body.is_online);
  const lat = req.body.latitude !== undefined ? Number(req.body.latitude) : null;
  const lng = req.body.longitude !== undefined ? Number(req.body.longitude) : null;

  const driver = db.prepare('SELECT * FROM drivers WHERE id = ?').get(driverId) as {
    id: number;
    approval_status: string;
    is_busy: number;
  };
  const vehicle = db
    .prepare('SELECT id, approval_status FROM vehicles WHERE driver_id = ? AND is_primary = 1 LIMIT 1')
    .get(driverId) as { id: number; approval_status: string } | undefined;

  if (online) {
    const hours = serviceWindow(getSettingsMap().service_open_time, getSettingsMap().service_close_time);
    if (!hours.open) {
      res.status(403).json({
        error: `Layton's Taxi night rides start from ${hours.openLabel}. You can go online then.`,
      });
      return;
    }
    if (driver.approval_status !== 'approved') {
      res.status(403).json({
        error: `Your driver account is '${driver.approval_status}'. Administrator approval is required before going online.`,
      });
      return;
    }
    if (!vehicle || vehicle.approval_status !== 'approved') {
      res.status(403).json({ error: 'Your vehicle must be approved by the administrator before going online.' });
      return;
    }

    if (lat !== null && lng !== null && isValidLatLng(lat, lng)) {
      handleDriverLocationUpdate({
        driverId,
        userId: req.user!.id,
        latitude: lat,
        longitude: lng,
      });
    } else {
      const settings = getSettingsMap();
      const threshold = Math.max(30, Number(settings.stale_location_threshold_sec || '90'));
      const cutoffIso = new Date(Date.now() - threshold * 1000).toISOString().replace('T', ' ').slice(0, 19);
      const loc = db
        .prepare('SELECT driver_id FROM driver_locations WHERE driver_id = ? AND updated_at >= ?')
        .get(driverId, cutoffIso);
      if (!loc) {
        res.status(400).json({ error: 'Active GPS location is required before going online.' });
        return;
      }
    }

    db.prepare("UPDATE drivers SET is_online = 1, updated_at = datetime('now') WHERE id = ?").run(driverId);
    broadcastToAdmins('driver_availability', { driver_id: driverId, is_online: true });
    res.json({ ok: true, is_online: true });
    return;
  }

  // Going offline: block if active trip in progress
  const activeRide = db
    .prepare(
      `SELECT id, booking_code FROM rides
       WHERE driver_id = ?
         AND status IN ('Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started')
       LIMIT 1`
    )
    .get(driverId) as { id: number; booking_code: string } | undefined;

  if (activeRide || driver.is_busy === 1) {
    res.status(409).json({
      error: `Cannot go offline while an active ride (${activeRide?.booking_code || 'in progress'}) is underway. Complete or cancel the ride first.`,
    });
    return;
  }

  db.prepare("UPDATE drivers SET is_online = 0, updated_at = datetime('now') WHERE id = ?").run(driverId);
  broadcastToAdmins('driver_availability', { driver_id: driverId, is_online: false });
  res.json({ ok: true, is_online: false });
});

// REST GPS Location Update (fallback / explicit update)
router.post('/location', rateLimit(60, 60_000), (req: AuthedRequest, res) => {
  const driverId = req.user!.driver_id!;
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  const heading = Number(req.body.heading || 0);
  const speedKmh = Number(req.body.speed_kmh || 0);
  const accuracyMeters = Number(req.body.accuracy_meters || 10);

  if (!isValidLatLng(latitude, longitude)) {
    res.status(400).json({ error: 'Valid GPS latitude and longitude are required.' });
    return;
  }

  const driver = db.prepare('SELECT approval_status FROM drivers WHERE id = ?').get(driverId) as {
    approval_status: string;
  };
  if (driver.approval_status !== 'approved') {
    res.status(403).json({ error: 'Driver account is not approved for live tracking.' });
    return;
  }

  handleDriverLocationUpdate({
    driverId,
    userId: req.user!.id,
    latitude,
    longitude,
    heading,
    speed_kmh: speedKmh,
    accuracy_meters: accuracyMeters,
  });

  res.json({ ok: true, updated_at: new Date().toISOString() });
});

// Accept Incoming Ride Request (Atomic Lock Preventing Double Assignment)
router.post('/requests/:requestId/accept', (req: AuthedRequest, res) => {
  const requestId = Number(req.params.requestId);
  const driverId = req.user!.driver_id!;

  try {
    const result = db.transaction(() => {
      const rr = db
        .prepare('SELECT * FROM ride_requests WHERE id = ? AND driver_id = ?')
        .get(requestId, driverId) as { id: number; ride_id: number; status: string } | undefined;

      if (!rr || !['sent', 'queued'].includes(rr.status)) {
        throw Object.assign(new Error('This ride request has expired or is no longer available.'), { status: 409 });
      }

      const driver = db
        .prepare('SELECT approval_status, is_online, is_busy FROM drivers WHERE id = ?')
        .get(driverId) as { approval_status: string; is_online: number; is_busy: number };
      if (driver.approval_status !== 'approved' || driver.is_online !== 1 || driver.is_busy !== 0) {
        throw Object.assign(new Error('Driver must be approved, online, and available to accept a ride.'), {
          status: 409,
        });
      }

      const vehicle = db
        .prepare("SELECT id FROM vehicles WHERE driver_id = ? AND approval_status = 'approved' ORDER BY is_primary DESC LIMIT 1")
        .get(driverId) as { id: number } | undefined;
      if (!vehicle) {
        throw Object.assign(new Error('No approved vehicle found for this driver.'), { status: 403 });
      }

      // Atomic conditional update: guarantees only ONE driver can ever win this ride
      const rideUpdate = db
        .prepare(
          `UPDATE rides
           SET driver_id = ?, vehicle_id = ?, status = 'Driver Accepted',
               accepted_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND status = 'Searching for Driver' AND driver_id IS NULL`
        )
        .run(driverId, vehicle.id, rr.ride_id);

      if (rideUpdate.changes !== 1) {
        throw Object.assign(new Error('This ride was already accepted by another driver or cancelled.'), { status: 409 });
      }

      db.prepare(
        `UPDATE ride_requests SET status = 'accepted', responded_at = datetime('now') WHERE id = ?`
      ).run(requestId);
      db.prepare(
        `UPDATE ride_requests SET status = 'superseded', responded_at = datetime('now')
         WHERE ride_id = ? AND id != ? AND status IN ('queued', 'sent')`
      ).run(rr.ride_id, requestId);

      db.prepare("UPDATE drivers SET is_busy = 1, updated_at = datetime('now') WHERE id = ?").run(driverId);

      db.prepare(
        `INSERT INTO ride_status_history (ride_id, status, actor_user_id, notes)
         VALUES (?, 'Driver Accepted', ?, 'Accepted by driver')`
      ).run(rr.ride_id, req.user!.id);

      const ride = db
        .prepare(
          `SELECT r.*, c.user_id as customer_user_id, v.make, v.model, v.color, v.registration_number
           FROM rides r
           INNER JOIN customers c ON c.id = r.customer_id
           INNER JOIN vehicles v ON v.id = r.vehicle_id
           WHERE r.id = ?`
        )
        .get(rr.ride_id) as Record<string, unknown> & { id: number; booking_code: string; customer_user_id: number };

      return ride;
    }).immediate();

    clearDispatchTimer(result.id);

    createNotification({
      userId: result.customer_user_id,
      targetRole: 'customer',
      title: 'Driver Accepted Your Ride',
      message: `${req.user!.full_name} accepted booking ${result.booking_code} and is heading to your pickup.`,
      type: 'driver_accepted',
      rideId: result.id,
    });
    sendToUser(result.customer_user_id, 'ride_accepted', {
      ride_id: result.id,
      driver_name: req.user!.full_name,
      status: 'Driver Accepted',
    });
    broadcastToAdmins('booking_update', { ride_id: result.id, status: 'Driver Accepted', driver_id: driverId });
    logActivity(req.user!.id, 'ride_accepted', 'ride', result.id, result.booking_code, req.ip);

    res.json({ ok: true, ride: result });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to accept ride.' });
  }
});

// Reject Incoming Ride Request
router.post('/requests/:requestId/reject', (req: AuthedRequest, res) => {
  const requestId = Number(req.params.requestId);
  const driverId = req.user!.driver_id!;

  const rr = db
    .prepare('SELECT * FROM ride_requests WHERE id = ? AND driver_id = ?')
    .get(requestId, driverId) as { id: number; ride_id: number; status: string } | undefined;

  if (!rr) {
    res.status(404).json({ error: 'Request not found.' });
    return;
  }

  db.prepare("UPDATE ride_requests SET status = 'rejected', responded_at = datetime('now') WHERE id = ?").run(requestId);
  clearDispatchTimer(rr.ride_id);
  dispatchNextDriverForRide(rr.ride_id);

  res.json({ ok: true });
});

// Progress Active Ride Status
router.post('/rides/:id/status', async (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const driverId = req.user!.driver_id!;
  const nextStatus = String(req.body.status || '');

  const ride = db
    .prepare(
      `SELECT r.*, c.user_id as customer_user_id
       FROM rides r INNER JOIN customers c ON c.id = r.customer_id
       WHERE r.id = ? AND r.driver_id = ?`
    )
    .get(rideId, driverId) as
    | {
        id: number;
        booking_code: string;
        status: string;
        customer_id: number;
        customer_user_id: number;
        vehicle_category_id: number;
        estimated_distance_km: number;
        estimated_duration_min: number;
        started_at: string | null;
      }
    | undefined;

  if (!ride) {
    res.status(404).json({ error: 'Active ride not found.' });
    return;
  }

  const allowedTransitions: Record<string, string[]> = {
    'Driver Assigned': ['Driver Arriving', 'Driver Arrived', 'Trip Started'],
    'Driver Accepted': ['Driver Arriving', 'Driver Arrived', 'Trip Started'],
    'Driver Arriving': ['Driver Arrived', 'Trip Started'],
    'Driver Arrived': ['Trip Started'],
    'Trip Started': ['Trip Completed'],
  };

  if (!allowedTransitions[ride.status]?.includes(nextStatus)) {
    res.status(400).json({ error: `Cannot transition ride from '${ride.status}' to '${nextStatus}'.` });
    return;
  }

  let finalFareBreakdown: ReturnType<typeof calculateFare> = null;

  try {
  db.transaction(() => {
    if (nextStatus === 'Driver Arriving') {
      db.prepare("UPDATE rides SET status = 'Driver Arriving', updated_at = datetime('now') WHERE id = ?").run(rideId);
    } else if (nextStatus === 'Driver Arrived') {
      db.prepare(
        "UPDATE rides SET status = 'Driver Arrived', arrived_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
      ).run(rideId);
    } else if (nextStatus === 'Trip Started') {
      db.prepare(
        "UPDATE rides SET status = 'Trip Started', started_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
      ).run(rideId);
    } else if (nextStatus === 'Trip Completed') {
      // Compute actual distance from ride_tracking breadcrumbs if available
      const crumbs = db
        .prepare('SELECT latitude, longitude FROM ride_tracking WHERE ride_id = ? ORDER BY id ASC')
        .all(rideId) as Array<{ latitude: number; longitude: number }>;

      let trackedKm = 0;
      for (let i = 1; i < crumbs.length; i++) {
        trackedKm += haversineDistanceKm(
          crumbs[i - 1].latitude,
          crumbs[i - 1].longitude,
          crumbs[i].latitude,
          crumbs[i].longitude
        );
      }

      const actualDistKm =
        Number(req.body.actual_distance_km) > 0
          ? Number(req.body.actual_distance_km)
          : trackedKm > 0.3
            ? Number(trackedKm.toFixed(2))
            : ride.estimated_distance_km;

      const elapsedMin = ride.started_at
        ? Math.max(1, (Date.now() - new Date(ride.started_at + 'Z').getTime()) / 60000)
        : ride.estimated_duration_min;
      const actualDurationMin =
        Number(req.body.actual_duration_min) > 0
          ? Number(req.body.actual_duration_min)
          : Number(Math.max(elapsedMin, ride.estimated_duration_min * 0.5).toFixed(1));

      const waitingMin = Math.max(0, Number(req.body.waiting_minutes || 0));
      const extraCharges = Math.max(0, Number(req.body.additional_charges || 0));

      finalFareBreakdown = calculateFare(
        ride.vehicle_category_id,
        actualDistKm,
        actualDurationMin,
        waitingMin,
        extraCharges
      );
      const totalFare = finalFareBreakdown ? finalFareBreakdown.total_fare : 0;

      const completed = db
        .prepare(
          `UPDATE rides
           SET status = 'Trip Completed', actual_distance_km = ?, actual_duration_min = ?,
               waiting_minutes = ?, final_fare = ?, completed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND status = 'Trip Started'`
        )
        .run(actualDistKm, actualDurationMin, waitingMin, totalFare, rideId);
      if (completed.changes !== 1) {
        throw new Error('RIDE_ALREADY_FINISHED');
      }

      if (finalFareBreakdown) {
        db.prepare(
          `INSERT OR REPLACE INTO fare_transactions
           (ride_id, base_fare, distance_fare, time_fare, waiting_fare, additional_charges, minimum_fare_applied, total_fare)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          rideId,
          finalFareBreakdown.base_fare,
          finalFareBreakdown.distance_fare,
          finalFareBreakdown.time_fare,
          finalFareBreakdown.waiting_fare,
          finalFareBreakdown.additional_charges,
          finalFareBreakdown.minimum_fare_applied ? 1 : 0,
          finalFareBreakdown.total_fare
        );
      }

      const settings = getSettingsMap();
      db.prepare(
        `INSERT INTO payments (ride_id, customer_id, amount, currency, payment_method, payment_status, transaction_ref)
         VALUES (?, ?, ?, ?, 'cash', 'paid', ?)`
      ).run(rideId, ride.customer_id, totalFare, settings.currency || 'USD', `PAY-${ride.booking_code}`);

      db.prepare(
        `UPDATE drivers SET is_busy = 0, total_rides = total_rides + 1, total_earnings = total_earnings + ?, updated_at = datetime('now') WHERE id = ?`
      ).run(totalFare, driverId);
      db.prepare(
        `UPDATE customers SET total_rides = total_rides + 1, updated_at = datetime('now') WHERE id = ?`
      ).run(ride.customer_id);
    }

    db.prepare(
      `INSERT INTO ride_status_history (ride_id, status, actor_user_id, notes)
       VALUES (?, ?, ?, ?)`
    ).run(rideId, nextStatus, req.user!.id, `Updated by driver`);
  })();
  } catch (err) {
    if (err instanceof Error && err.message === 'RIDE_ALREADY_FINISHED') {
      res.status(409).json({ error: 'This ride is already finished.' });
      return;
    }
    throw err;
  }

  const notifTitleMap: Record<string, string> = {
    'Driver Arriving': 'Driver Is On The Way',
    'Driver Arrived': 'Driver Has Arrived',
    'Trip Started': 'Ride started',
    'Trip Completed': 'Thanks for riding',
  };
  const symbol = getSettingsMap().currency_symbol || '$';
  const fareBreakdown = finalFareBreakdown as { total_fare: number } | null;
  const completedFare =
    nextStatus === 'Trip Completed' && fareBreakdown
      ? `${symbol}${fareBreakdown.total_fare.toFixed(2)}`
      : '';
  createNotification({
    userId: ride.customer_user_id,
    targetRole: 'customer',
    title: notifTitleMap[nextStatus] || nextStatus,
    message: completedFare
      ? `Thanks for riding with Layton's Taxi. Trip ${ride.booking_code} is complete. Fare: ${completedFare}.`
      : nextStatus === 'Trip Started'
        ? `Your driver has picked you up. Booking ${ride.booking_code} is on the way to the drop-off.`
        : `Booking ${ride.booking_code} status: ${nextStatus}.`,
    type: nextStatus.toLowerCase().replace(/\s+/g, '_'),
    rideId,
  });
  if (completedFare) {
    createNotification({
      userId: req.user!.id,
      targetRole: 'driver',
      title: 'Trip complete',
      message: `Thanks for completing trip ${ride.booking_code}. Fare: ${completedFare}.`,
      type: 'trip_completed',
      rideId,
    });
  }

  let receipt: Record<string, unknown> | null = null;
  if (nextStatus === 'Trip Completed') {
    try {
      receipt = await deliverCompletedRideReceipts(rideId);
    } catch (err) {
      console.error('Ride receipt delivery failed:', err instanceof Error ? err.message : 'error');
    }
  }

  sendToUser(ride.customer_user_id, 'ride_status_update', {
    ride_id: rideId,
    status: nextStatus,
    fare: finalFareBreakdown,
  });
  broadcastToAdmins('booking_update', { ride_id: rideId, status: nextStatus });

  res.json({ ok: true, status: nextStatus, fare: finalFareBreakdown, receipt });
});

// Update Vehicle Info
router.put('/vehicle', uploadDriverFiles.single('vehicle_photo'), (req: AuthedRequest, res) => {
  const driverId = req.user!.driver_id!;
  const make = String(req.body.make || '').trim();
  const model = String(req.body.model || '').trim();
  const year = Number(req.body.year || 0);
  const color = String(req.body.color || '').trim();
  const registrationNumber = String(req.body.registration_number || '').trim().toUpperCase();
  const categoryId = Number(req.body.category_id || 0);
  const passengerSeats = Number(req.body.passenger_seats || 4);

  if (!make || !model || !year || !color || !registrationNumber || !categoryId) {
    res.status(400).json({ error: 'All vehicle fields are required.' });
    return;
  }

  const existing = db
    .prepare('SELECT id, vehicle_photo FROM vehicles WHERE driver_id = ? AND is_primary = 1')
    .get(driverId) as { id: number; vehicle_photo: string | null } | undefined;

  const photoUrl = req.file ? `/uploads/vehicles/${req.file.filename}` : existing?.vehicle_photo ?? null;

  try {
    if (existing) {
      db.prepare(
        `UPDATE vehicles
         SET category_id = ?, make = ?, model = ?, year = ?, color = ?, registration_number = ?,
             passenger_seats = ?, vehicle_photo = ?, approval_status = 'pending', updated_at = datetime('now')
         WHERE id = ?`
      ).run(categoryId, make, model, year, color, registrationNumber, passengerSeats, photoUrl, existing.id);
    } else {
      db.prepare(
        `INSERT INTO vehicles (driver_id, category_id, make, model, year, color, registration_number, passenger_seats, vehicle_photo, approval_status, is_primary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1)`
      ).run(driverId, categoryId, make, model, year, color, registrationNumber, passengerSeats, photoUrl);
    }

    createNotification({
      targetRole: 'admin',
      title: 'Vehicle Info Updated',
      message: `${req.user!.full_name} updated vehicle ${year} ${make} ${model} (${registrationNumber}) — requires verification.`,
      type: 'vehicle_update',
    });

    res.json({ ok: true, message: 'Vehicle information saved and queued for admin verification.' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Vehicle update failed.' });
  }
});

// Upload / Replace Driver Document
router.post('/documents', uploadDriverFiles.single('file'), (req: AuthedRequest, res) => {
  const driverId = req.user!.driver_id!;
  const docType = String(req.body.document_type || '');
  if (!['driving_license', 'vehicle_registration', 'insurance', 'identity'].includes(docType)) {
    res.status(400).json({ error: 'Invalid document type.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Document file is required.' });
    return;
  }

  db.prepare(
    `INSERT INTO driver_documents (driver_id, document_type, file_path, original_name, verification_status, updated_at)
     VALUES (?, ?, ?, ?, 'pending', datetime('now'))
     ON CONFLICT(driver_id, document_type) DO UPDATE SET
       file_path = excluded.file_path,
       original_name = excluded.original_name,
       verification_status = 'pending',
       notes = NULL,
       updated_at = datetime('now')`
  ).run(driverId, docType, req.file.filename, req.file.originalname);

  createNotification({
    targetRole: 'admin',
    title: 'Document Pending Verification',
    message: `${req.user!.full_name} uploaded ${docType.replace('_', ' ')}.`,
    type: 'document_upload',
  });

  res.json({ ok: true, message: 'Document uploaded and awaiting verification.' });
});

// Driver Ride History & Earnings
router.get('/rides', (req: AuthedRequest, res) => {
  const driverId = req.user!.driver_id!;
  const rides = attachReceipts(
    db
      .prepare(
        `SELECT r.*, vc.name as category_name, cu.full_name as customer_name,
                ft.base_fare, ft.distance_fare, ft.time_fare, ft.waiting_fare, ft.additional_charges,
                ft.minimum_fare_applied, ft.total_fare,
                (SELECT stars FROM ratings WHERE ride_id = r.id AND rater_user_id = ?) as my_rating
         FROM rides r
         INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
         INNER JOIN customers c ON c.id = r.customer_id
         INNER JOIN users cu ON cu.id = c.user_id
         LEFT JOIN fare_transactions ft ON ft.ride_id = r.id
         WHERE r.driver_id = ?
         ORDER BY r.id DESC`
      )
      .all(req.user!.id, driverId) as Array<{ id: number }>
  );

  const earningsSummary = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN date(completed_at) = date('now') THEN final_fare ELSE 0 END), 0) as today,
         COALESCE(SUM(CASE WHEN completed_at >= datetime('now', '-7 days') THEN final_fare ELSE 0 END), 0) as weekly,
         COALESCE(SUM(CASE WHEN strftime('%Y-%m', completed_at) = strftime('%Y-%m', 'now') THEN final_fare ELSE 0 END), 0) as monthly,
         COALESCE(SUM(final_fare), 0) as lifetime
       FROM rides
       WHERE driver_id = ? AND status = 'Trip Completed'`
    )
    .get(driverId);

  res.json({ rides, earnings: earningsSummary });
});

// Driver Ratings Received
router.get('/ratings', (req: AuthedRequest, res) => {
  const ratings = db
    .prepare(
      `SELECT rt.*, r.booking_code, u.full_name as rater_name
       FROM ratings rt
       INNER JOIN rides r ON r.id = rt.ride_id
       INNER JOIN users u ON u.id = rt.rater_user_id
       WHERE rt.rated_user_id = ?
       ORDER BY rt.id DESC`
    )
    .all(req.user!.id);
  res.json({ ratings });
});

export default router;
