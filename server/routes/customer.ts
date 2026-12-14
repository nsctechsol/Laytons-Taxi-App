import crypto from 'node:crypto';
import express from 'express';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { createNotification, db, getSettingsMap, logActivity } from '../db.ts';
import {
  calculateFare,
  findEligibleNearbyDrivers,
  haversineDistanceKm,
  isValidLatLng,
} from '../geo.ts';
import { isValidPickupAt, parseStoredUtc, serviceWindow, toSqliteUtc } from '../../src/lib/serviceHours.ts';
import { notifyTripByEmail } from '../mail.ts';
import { attachReceipts } from '../receipts.ts';
import {
  broadcastToAdmins,
  clearDispatchTimer,
  sendToUser,
} from '../realtime.ts';

const router = express.Router();

// Public/Customer: active vehicle categories with fare rules
router.get('/categories', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT vc.*, fs.base_fare, fs.per_km_rate, fs.per_minute_rate, fs.minimum_fare,
              fs.waiting_charge_per_min, fs.cancellation_charge, fs.additional_charges
       FROM vehicle_categories vc
       INNER JOIN fare_settings fs ON fs.vehicle_category_id = vc.id
       WHERE vc.status = 'active'
       ORDER BY vc.sort_order ASC, vc.id ASC`
    )
    .all();
  res.json({ categories: rows });
});

// Fare Estimate
router.post('/fare/estimate', (req, res) => {
  const pickupLat = Number(req.body.pickup_lat);
  const pickupLng = Number(req.body.pickup_lng);
  const destLat = Number(req.body.destination_lat);
  const destLng = Number(req.body.destination_lng);
  const categoryId = req.body.vehicle_category_id ? Number(req.body.vehicle_category_id) : null;

  let distanceKm = Number(req.body.distance_km || 0);
  let durationMin = Number(req.body.duration_min || 0);

  if (distanceKm <= 0 && isValidLatLng(pickupLat, pickupLng) && isValidLatLng(destLat, destLng)) {
    distanceKm = Math.max(0.5, Number((haversineDistanceKm(pickupLat, pickupLng, destLat, destLng) * 1.25).toFixed(2)));
    durationMin = Math.max(3, Math.round((distanceKm / 30) * 60));
  }

  if (categoryId) {
    const estimate = calculateFare(categoryId, distanceKm, durationMin);
    if (!estimate) {
      res.status(404).json({ error: 'Vehicle category not found.' });
      return;
    }
    res.json({ distance_km: distanceKm, duration_min: durationMin, estimate });
    return;
  }

  const categories = db
    .prepare("SELECT id, name, icon_key, passenger_capacity, description FROM vehicle_categories WHERE status = 'active' ORDER BY sort_order ASC")
    .all() as Array<{ id: number; name: string; icon_key: string; passenger_capacity: number; description: string }>;

  const estimates = categories.map((cat) => ({
    ...cat,
    fare: calculateFare(cat.id, distanceKm, durationMin),
  }));

  res.json({ distance_km: distanceKm, duration_min: durationMin, estimates });
});

// Nearby Available Drivers (strictly authenticated to protect driver privacy)
router.get('/nearby-drivers', requireAuth, (req: AuthedRequest, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!isValidLatLng(lat, lng)) {
    res.status(400).json({ error: 'Valid pickup latitude and longitude are required.' });
    return;
  }

  const settings = getSettingsMap();
  const defaultRadius = Number(settings.default_search_radius_km || '5');
  const radiusKm = Math.min(50, Math.max(1, Number(req.query.radius_km || defaultRadius)));
  const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
  const staleThresholdSec = Math.max(30, Number(settings.stale_location_threshold_sec || '90'));

  const drivers = findEligibleNearbyDrivers({
    pickupLat: lat,
    pickupLng: lng,
    radiusKm,
    categoryId,
    staleThresholdSec,
  });

  // Expose only coarse availability details (never mobile/email/private address)
  const sanitized = drivers.map((d) => ({
    driver_id: d.driver_id,
    first_name: d.full_name.split(' ')[0],
    average_rating: d.average_rating,
    latitude: d.latitude,
    longitude: d.longitude,
    heading: d.heading,
    category_id: d.category_id,
    category_name: d.category_name,
    icon_key: d.icon_key,
    vehicle_label: `${d.color} ${d.make} ${d.model}`,
    distance_km: d.distance_km,
  }));

  res.json({ drivers: sanitized, radius_km: radiusKm });
});

// Create Ride Booking & Dispatch
router.post('/bookings', requireAuth, requireRole('customer'), (req: AuthedRequest, res) => {
  const customerId = req.user!.customer_id;
  if (!customerId) {
    res.status(400).json({ error: 'Customer profile not found.' });
    return;
  }

  const settings = getSettingsMap();
  const hours = serviceWindow(settings.service_open_time, settings.service_close_time);
  const pickupAtRaw = String(req.body.pickup_at || '').trim();
  if (!pickupAtRaw || !isValidPickupAt(pickupAtRaw, settings.service_open_time, settings.service_close_time)) {
    res.status(400).json({
      error: `Choose a pickup time between ${hours.openLabel} and ${hours.closeLabel} Nova Scotia time.`,
    });
    return;
  }
  const pickupAt = parseStoredUtc(pickupAtRaw)!;

  const activeExisting = db
    .prepare(
      `SELECT id FROM rides
       WHERE customer_id = ?
         AND status IN ('Searching for Driver', 'Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started')
       LIMIT 1`
    )
    .get(customerId);
  if (activeExisting) {
    res.status(409).json({ error: 'You already have an active booking in progress.' });
    return;
  }

  const pickupAddress = String(req.body.pickup_address || '').trim();
  const pickupLat = Number(req.body.pickup_lat);
  const pickupLng = Number(req.body.pickup_lng);
  const destAddress = String(req.body.destination_address || '').trim();
  const destLat = Number(req.body.destination_lat);
  const destLng = Number(req.body.destination_lng);
  const categoryId = Number(req.body.vehicle_category_id);

  if (!pickupAddress || !destAddress || !isValidLatLng(pickupLat, pickupLng) || !isValidLatLng(destLat, destLng) || !categoryId) {
    res.status(400).json({ error: 'Valid pickup location, destination location, and vehicle category are required.' });
    return;
  }

  const distanceKm =
    Number(req.body.estimated_distance_km) > 0
      ? Number(Number(req.body.estimated_distance_km).toFixed(2))
      : Math.max(0.5, Number((haversineDistanceKm(pickupLat, pickupLng, destLat, destLng) * 1.25).toFixed(2)));
  const durationMin =
    Number(req.body.estimated_duration_min) > 0
      ? Number(Number(req.body.estimated_duration_min).toFixed(1))
      : Math.max(3, Math.round((distanceKm / 30) * 60));

  const fare = calculateFare(categoryId, distanceKm, durationMin);
  if (!fare) {
    res.status(400).json({ error: 'Selected vehicle category is invalid.' });
    return;
  }

  const category = db.prepare('SELECT name FROM vehicle_categories WHERE id = ?').get(categoryId) as
    | { name: string }
    | undefined;
  const customerUser = db.prepare('SELECT full_name, mobile, email FROM users WHERE id = ?').get(req.user!.id) as {
    full_name: string;
    mobile: string;
    email: string | null;
  };

  const bookingCode = `LT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const createdRideId = db.transaction(() => {
    const rideRes = db
      .prepare(
        `INSERT INTO rides (
           booking_code, customer_id, vehicle_category_id,
           pickup_address, pickup_lat, pickup_lng,
           destination_address, destination_lat, destination_lng,
           estimated_distance_km, estimated_duration_min, estimated_fare, pickup_at, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Searching for Driver')`
      )
      .run(
        bookingCode,
        customerId,
        categoryId,
        pickupAddress,
        pickupLat,
        pickupLng,
        destAddress,
        destLat,
        destLng,
        distanceKm,
        durationMin,
        fare.total_fare,
        toSqliteUtc(pickupAt)
      );

    const rideId = Number(rideRes.lastInsertRowid);

    db.prepare(
      `INSERT INTO ride_status_history (ride_id, status, actor_user_id, notes)
       VALUES (?, 'Searching for Driver', ?, ?)`
    ).run(rideId, req.user!.id, 'Waiting for the office to choose a driver');

    return rideId;
  })();

  createNotification({
    userId: req.user!.id,
    targetRole: 'customer',
    title: 'Booking Created',
    message: `Booking ${bookingCode} is with the office for pickup at ${pickupAt.toLocaleString('en-US', { timeZone: 'America/Halifax', weekday: 'short', hour: 'numeric', minute: '2-digit' })}. A driver will be chosen for you.`,
    type: 'booking_created',
    rideId: createdRideId,
  });
  createNotification({
    targetRole: 'admin',
    title: 'New Ride Booking',
    message: `${customerUser.full_name} (${customerUser.mobile}) booked ${bookingCode} for ${pickupAt.toLocaleString('en-US', { timeZone: 'America/Halifax', weekday: 'short', hour: 'numeric', minute: '2-digit' })}: ${pickupAddress} -> ${destAddress}.`,
    type: 'new_booking',
    rideId: createdRideId,
  });
  broadcastToAdmins('booking_created', {
    ride_id: createdRideId,
    booking_code: bookingCode,
    customer_name: customerUser.full_name,
    customer_phone: customerUser.mobile,
    customer_email: customerUser.email || '',
    pickup_address: pickupAddress,
    destination_address: destAddress,
    requested_at: pickupAt.toISOString(),
    pickup_at: pickupAt.toISOString(),
    estimated_fare: fare.total_fare,
    category_name: category?.name || '',
  });
  logActivity(req.user!.id, 'booking_created', 'ride', createdRideId, bookingCode, req.ip);

  const ride = db.prepare('SELECT * FROM rides WHERE id = ?').get(createdRideId);
  res.status(201).json({ ok: true, ride });
});

// Customer ride list (active + history)
router.get('/customer/rides', requireAuth, requireRole('customer'), (req: AuthedRequest, res) => {
  const rides = attachReceipts(
    db
      .prepare(
        `SELECT r.*, vc.name as category_name, vc.icon_key,
                du.full_name as driver_name, du.mobile as driver_mobile, du.profile_picture as driver_photo,
                d.average_rating as driver_rating,
                v.make as vehicle_make, v.model as vehicle_model, v.color as vehicle_color, v.registration_number as vehicle_plate,
                ft.base_fare, ft.distance_fare, ft.time_fare, ft.waiting_fare, ft.cancellation_fee, ft.additional_charges,
                ft.minimum_fare_applied, ft.total_fare,
                (SELECT stars FROM ratings WHERE ride_id = r.id AND rater_user_id = ?) as my_rating
         FROM rides r
         INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
         LEFT JOIN drivers d ON d.id = r.driver_id
         LEFT JOIN users du ON du.id = d.user_id
         LEFT JOIN vehicles v ON v.id = r.vehicle_id
         LEFT JOIN fare_transactions ft ON ft.ride_id = r.id
         WHERE r.customer_id = ?
         ORDER BY r.id DESC`
      )
      .all(req.user!.id, req.user!.customer_id) as Array<{ id: number }>
  );
  res.json({ rides });
});

// Ride detail (strict RBAC: only owning customer, assigned driver, or admin)
router.get('/rides/:id', requireAuth, (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const ride = db
    .prepare(
      `SELECT r.*, vc.name as category_name, vc.icon_key,
              cu.id as customer_user_id, cu.full_name as customer_name, cu.mobile as customer_mobile, cu.profile_picture as customer_photo,
              c.average_rating as customer_rating,
              du.id as driver_user_id, du.full_name as driver_name, du.mobile as driver_mobile, du.profile_picture as driver_photo,
              d.average_rating as driver_rating,
              v.make as vehicle_make, v.model as vehicle_model, v.year as vehicle_year, v.color as vehicle_color, v.registration_number as vehicle_plate,
              dl.latitude as driver_lat, dl.longitude as driver_lng, dl.heading as driver_heading, dl.speed_kmh as driver_speed, dl.updated_at as driver_loc_updated_at,
              ft.base_fare, ft.distance_fare, ft.time_fare, ft.waiting_fare, ft.cancellation_fee, ft.additional_charges,
              ft.minimum_fare_applied, ft.total_fare,
              (SELECT stars FROM ratings WHERE ride_id = r.id AND rater_user_id = ?) as my_rating
       FROM rides r
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       LEFT JOIN vehicles v ON v.id = r.vehicle_id
       LEFT JOIN driver_locations dl ON dl.driver_id = d.id
       LEFT JOIN fare_transactions ft ON ft.ride_id = r.id
       WHERE r.id = ?`
    )
    .get(req.user!.id, rideId) as
    | (Record<string, unknown> & { customer_id: number; driver_id: number | null; status: string })
    | undefined;

  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }

  const u = req.user!;
  const isOwnerCustomer = u.role === 'customer' && u.customer_id === ride.customer_id;
  const isAssignedDriver = u.role === 'driver' && u.driver_id === ride.driver_id;
  if (u.role !== 'admin' && !isOwnerCustomer && !isAssignedDriver) {
    res.status(403).json({ error: 'Unauthorized access to ride details.' });
    return;
  }

  // Hide live driver GPS once trip is completed or cancelled (privacy)
  const activeStatuses = ['Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started'];
  if (!activeStatuses.includes(ride.status) && u.role !== 'admin') {
    ride.driver_lat = null;
    ride.driver_lng = null;
  }

  const history = db
    .prepare('SELECT * FROM ride_status_history WHERE ride_id = ? ORDER BY id ASC')
    .all(rideId);

  res.json({ ride, history });
});

// Polling fallback for active ride live tracking
router.get('/rides/:id/tracking', requireAuth, (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const ride = db
    .prepare(
      `SELECT r.id, r.status, r.customer_id, r.driver_id, r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng,
              dl.latitude, dl.longitude, dl.heading, dl.speed_kmh, dl.updated_at
       FROM rides r
       LEFT JOIN driver_locations dl ON dl.driver_id = r.driver_id
       WHERE r.id = ?`
    )
    .get(rideId) as
    | {
        id: number;
        status: string;
        customer_id: number;
        driver_id: number | null;
        pickup_lat: number;
        pickup_lng: number;
        destination_lat: number;
        destination_lng: number;
        latitude: number | null;
        longitude: number | null;
        heading: number | null;
        speed_kmh: number | null;
        updated_at: string | null;
      }
    | undefined;

  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }

  const u = req.user!;
  const isOwnerCustomer = u.role === 'customer' && u.customer_id === ride.customer_id;
  const isAssignedDriver = u.role === 'driver' && u.driver_id === ride.driver_id;
  if (u.role !== 'admin' && !isOwnerCustomer && !isAssignedDriver) {
    res.status(403).json({ error: 'Unauthorized tracking access.' });
    return;
  }

  const activeStatuses = ['Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started'];
  if (!activeStatuses.includes(ride.status)) {
    res.json({ active: false, status: ride.status, driver_location: null });
    return;
  }

  let distanceToTargetKm: number | null = null;
  let etaMin: number | null = null;
  if (ride.latitude !== null && ride.longitude !== null) {
    const tLat = ride.status === 'Trip Started' ? ride.destination_lat : ride.pickup_lat;
    const tLng = ride.status === 'Trip Started' ? ride.destination_lng : ride.pickup_lng;
    distanceToTargetKm = haversineDistanceKm(ride.latitude, ride.longitude, tLat, tLng);
    etaMin = Math.max(1, Math.round((distanceToTargetKm / Math.max(18, ride.speed_kmh || 28)) * 60));
  }

  res.json({
    active: true,
    status: ride.status,
    pickup: { lat: ride.pickup_lat, lng: ride.pickup_lng },
    driver_location:
      ride.latitude !== null && ride.longitude !== null
        ? {
            latitude: ride.latitude,
            longitude: ride.longitude,
            heading: ride.heading ?? 0,
            speed_kmh: ride.speed_kmh ?? 0,
            updated_at: ride.updated_at,
            distance_to_target_km: distanceToTargetKm,
            eta_minutes: etaMin,
          }
        : null,
  });
});

// Customer updates pickup coordinates before Trip Started
router.put('/rides/:id/pickup', requireAuth, requireRole('customer'), (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const pickupAddress = String(req.body.pickup_address || '').trim();
  const pickupLat = Number(req.body.pickup_lat);
  const pickupLng = Number(req.body.pickup_lng);

  if (!pickupAddress || !isValidLatLng(pickupLat, pickupLng)) {
    res.status(400).json({ error: 'Valid pickup address and coordinates are required.' });
    return;
  }

  const ride = db
    .prepare(
      `SELECT r.*, d.user_id as driver_user_id
       FROM rides r LEFT JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = ? AND r.customer_id = ?`
    )
    .get(rideId, req.user!.customer_id) as
    | { id: number; status: string; booking_code: string; driver_user_id: number | null }
    | undefined;

  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (!['Searching for Driver', 'Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived'].includes(ride.status)) {
    res.status(400).json({ error: 'Pickup location cannot be changed after trip has started.' });
    return;
  }

  db.prepare(
    `UPDATE rides SET pickup_address = ?, pickup_lat = ?, pickup_lng = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(pickupAddress, pickupLat, pickupLng, rideId);

  if (ride.driver_user_id) {
    createNotification({
      userId: ride.driver_user_id,
      targetRole: 'driver',
      title: 'Customer Pickup Updated',
      message: `Pickup for ${ride.booking_code} updated to ${pickupAddress}.`,
      type: 'pickup_updated',
      rideId,
    });
    sendToUser(ride.driver_user_id, 'pickup_updated', {
      ride_id: rideId,
      pickup_address: pickupAddress,
      pickup_lat: pickupLat,
      pickup_lng: pickupLng,
    });
  }

  res.json({ ok: true, pickup_address: pickupAddress, pickup_lat: pickupLat, pickup_lng: pickupLng });
});

// Cancel Ride (Customer, Assigned Driver, or Admin)
router.post('/rides/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const outcome = String(req.body.outcome || '');
  let reason = String(req.body.reason || 'Cancelled by user').trim();
  let cancelledBy = req.user?.role || 'customer';
  if (req.user?.role === 'driver' && outcome === 'noshow') {
    cancelledBy = 'driver';
    reason = "Customer didn't show up";
  } else if (req.user?.role === 'driver' && outcome === 'customer_canceled') {
    cancelledBy = 'customer';
    reason = 'Customer canceled the ride';
  }

  const ride = db
    .prepare(
      `SELECT r.*, c.user_id as customer_user_id, d.user_id as driver_user_id
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = ?`
    )
    .get(rideId) as
    | {
        id: number;
        booking_code: string;
        status: string;
        customer_id: number;
        driver_id: number | null;
        vehicle_category_id: number;
        customer_user_id: number;
        driver_user_id: number | null;
      }
    | undefined;

  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }

  const u = req.user!;
  const isOwnerCustomer = u.role === 'customer' && u.customer_id === ride.customer_id;
  const isAssignedDriver = u.role === 'driver' && u.driver_id === ride.driver_id;
  if (u.role !== 'admin' && !isOwnerCustomer && !isAssignedDriver) {
    res.status(403).json({ error: 'Unauthorized to cancel this ride.' });
    return;
  }
  if (['Trip Completed', 'Cancelled', 'No Driver Available'].includes(ride.status)) {
    res.status(400).json({ error: `Cannot cancel a ride in '${ride.status}' status.` });
    return;
  }

  clearDispatchTimer(rideId);

  const fareRule = db
    .prepare('SELECT cancellation_charge FROM fare_settings WHERE vehicle_category_id = ?')
    .get(ride.vehicle_category_id) as { cancellation_charge: number } | undefined;
  const cancellationFee =
    u.role === 'customer' && ['Driver Arrived'].includes(ride.status) ? fareRule?.cancellation_charge ?? 0 : 0;

  db.transaction(() => {
    db.prepare(
      `UPDATE rides
       SET status = 'Cancelled', cancelled_by = ?, cancellation_reason = ?, final_fare = ?,
           cancelled_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(cancelledBy, reason, cancellationFee, rideId);

    db.prepare(
      `UPDATE ride_requests SET status = 'superseded', responded_at = datetime('now')
       WHERE ride_id = ? AND status IN ('queued', 'sent')`
    ).run(rideId);

    if (ride.driver_id) {
      db.prepare("UPDATE drivers SET is_busy = 0, updated_at = datetime('now') WHERE id = ?").run(ride.driver_id);
    }

    db.prepare(
      `INSERT INTO ride_status_history (ride_id, status, actor_user_id, notes)
       VALUES (?, 'Cancelled', ?, ?)`
    ).run(rideId, u.id, reason);

    if (cancellationFee > 0) {
      db.prepare(
        `INSERT OR REPLACE INTO fare_transactions (ride_id, cancellation_fee, total_fare) VALUES (?, ?, ?)`
      ).run(rideId, cancellationFee, cancellationFee);
    }
  })();

  const fareText = `${getSettingsMap().currency_symbol || '$'}${Number(cancellationFee).toFixed(2)}`;
  const cancelNote =
    reason === "Customer didn't show up"
      ? `The driver reported that the customer didn't show up for ${ride.booking_code}.`
      : reason === 'Customer canceled the ride'
        ? `The driver reported that the customer canceled ${ride.booking_code}.`
        : `Thanks for using Layton's Taxi. Trip ${ride.booking_code} was cancelled. Fare: ${fareText}.`;
  createNotification({
    userId: ride.customer_user_id,
    targetRole: 'customer',
    title: 'Trip cancelled',
    message: cancelNote,
    type: 'booking_cancelled',
    rideId,
  });
  if (ride.customer_user_id !== u.id) {
    sendToUser(ride.customer_user_id, 'ride_status_update', { ride_id: rideId, status: 'Cancelled', reason });
  }

  if (ride.driver_user_id) {
    createNotification({
      userId: ride.driver_user_id,
      targetRole: 'driver',
      title: 'Trip cancelled',
      message: cancelNote,
      type: 'booking_cancelled',
      rideId,
    });
    if (ride.driver_user_id !== u.id) {
      sendToUser(ride.driver_user_id, 'ride_status_update', { ride_id: rideId, status: 'Cancelled', reason });
    }
  }
  void notifyTripByEmail(rideId, 'cancelled');

  broadcastToAdmins('booking_update', { ride_id: rideId, status: 'Cancelled', reason });
  logActivity(u.id, 'ride_cancelled', 'ride', rideId, reason, req.ip);

  res.json({ ok: true, status: 'Cancelled', cancellation_fee: cancellationFee });
});

// Rate Ride (Customer -> Driver or Driver -> Customer; prevents duplicates)
router.post('/rides/:id/rate', requireAuth, (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const stars = Number(req.body.stars);
  const review = String(req.body.review || '').trim();

  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    res.status(400).json({ error: 'Rating must be between 1 and 5 stars.' });
    return;
  }

  const ride = db
    .prepare(
      `SELECT r.*, c.user_id as customer_user_id, d.user_id as driver_user_id
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = ?`
    )
    .get(rideId) as
    | {
        id: number;
        status: string;
        customer_id: number;
        driver_id: number | null;
        customer_user_id: number;
        driver_user_id: number | null;
      }
    | undefined;

  if (!ride || ride.status !== 'Trip Completed') {
    res.status(400).json({ error: 'Only completed rides can be rated.' });
    return;
  }

  const u = req.user!;
  let raterRole: 'customer' | 'driver';
  let ratedUserId: number;

  if (u.role === 'customer' && u.customer_id === ride.customer_id && ride.driver_user_id) {
    raterRole = 'customer';
    ratedUserId = ride.driver_user_id;
  } else if (u.role === 'driver' && u.driver_id === ride.driver_id) {
    raterRole = 'driver';
    ratedUserId = ride.customer_user_id;
  } else {
    res.status(403).json({ error: 'You are not authorized to rate this ride.' });
    return;
  }

  const duplicate = db
    .prepare('SELECT id FROM ratings WHERE ride_id = ? AND rater_user_id = ?')
    .get(rideId, u.id);
  if (duplicate) {
    res.status(409).json({ error: 'You have already rated this ride.' });
    return;
  }

  db.transaction(() => {
    db.prepare(
      `INSERT INTO ratings (ride_id, rater_user_id, rated_user_id, rater_role, stars, review)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(rideId, u.id, ratedUserId, raterRole, stars, review);

    const avgRow = db
      .prepare('SELECT AVG(stars) as avg_stars FROM ratings WHERE rated_user_id = ?')
      .get(ratedUserId) as { avg_stars: number };
    const rounded = Number((avgRow.avg_stars || 5).toFixed(2));

    if (raterRole === 'customer' && ride.driver_id) {
      db.prepare('UPDATE drivers SET average_rating = ? WHERE id = ?').run(rounded, ride.driver_id);
    } else if (raterRole === 'driver') {
      db.prepare('UPDATE customers SET average_rating = ? WHERE id = ?').run(rounded, ride.customer_id);
    }
  })();

  res.json({ ok: true, message: 'Thank you for your feedback.' });
});

// Submit Complaint
router.post('/rides/:id/complaint', requireAuth, (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const subject = String(req.body.subject || '').trim();
  const description = String(req.body.description || '').trim();
  if (!subject || !description) {
    res.status(400).json({ error: 'Subject and description are required.' });
    return;
  }

  const ride = db
    .prepare(
      `SELECT r.*, c.user_id as customer_user_id, d.user_id as driver_user_id
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = ?`
    )
    .get(rideId) as
    | { id: number; booking_code: string; customer_id: number; driver_id: number | null; customer_user_id: number; driver_user_id: number | null }
    | undefined;

  if (!ride) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }

  const u = req.user!;
  if (u.id !== ride.customer_user_id && u.id !== ride.driver_user_id) {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }
  const againstUserId = u.id === ride.customer_user_id ? ride.driver_user_id : ride.customer_user_id;

  db.prepare(
    'INSERT INTO complaints (ride_id, reporter_user_id, against_user_id, subject, description) VALUES (?, ?, ?, ?, ?)'
  ).run(rideId, u.id, againstUserId, subject, description);

  createNotification({
    targetRole: 'admin',
    title: `Complaint on ${ride.booking_code}`,
    message: `${u.full_name}: ${subject}`,
    type: 'complaint',
    rideId,
  });
  broadcastToAdmins('new_complaint', { ride_id: rideId, subject });

  res.status(201).json({ ok: true, message: 'Complaint submitted to support.' });
});

// Notifications feed (authenticated user)
router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  const u = req.user!;
  const rows = db
    .prepare(
      `SELECT * FROM notifications
       WHERE user_id = ? OR (user_id IS NULL AND (target_role = ? OR target_role = 'all'))
       ORDER BY id DESC LIMIT 40`
    )
    .all(u.id, u.role);
  res.json({ notifications: rows });
});

router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

export default router;
