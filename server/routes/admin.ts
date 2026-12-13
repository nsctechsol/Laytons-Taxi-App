import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { createNotification, db, getSettingsMap, hashPassword, logActivity, uploadsDir } from '../db.ts';
import { sendAnnouncementEmails } from '../mail.ts';
import { isClock } from '../../src/lib/serviceHours.ts';
import { normalizeMobile } from '../sms.ts';
import { broadcastToAdmins, clearDispatchTimer, sendToUser } from '../realtime.ts';

const router = express.Router();

const uploadLogo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, path.join(uploadsDir, 'profiles')),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `logo-${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
});

router.use(requireAuth, requireRole('admin'));

// Overview KPIs
router.get('/overview', (_req, res) => {
  const kpis = {
    total_customers: (db.prepare('SELECT COUNT(*) as c FROM customers').get() as { c: number }).c,
    total_drivers: (db.prepare('SELECT COUNT(*) as c FROM drivers').get() as { c: number }).c,
    pending_drivers: (db.prepare("SELECT COUNT(*) as c FROM drivers WHERE approval_status = 'pending'").get() as { c: number }).c,
    approved_drivers: (db.prepare("SELECT COUNT(*) as c FROM drivers WHERE approval_status = 'approved'").get() as { c: number }).c,
    online_drivers: (db.prepare("SELECT COUNT(*) as c FROM drivers WHERE approval_status = 'approved' AND is_online = 1").get() as { c: number }).c,
    total_vehicles: (db.prepare('SELECT COUNT(*) as c FROM vehicles').get() as { c: number }).c,
    today_bookings: (db.prepare("SELECT COUNT(*) as c FROM rides WHERE date(created_at) = date('now')").get() as { c: number }).c,
    completed_rides: (db.prepare("SELECT COUNT(*) as c FROM rides WHERE status = 'Trip Completed'").get() as { c: number }).c,
    cancelled_rides: (db.prepare("SELECT COUNT(*) as c FROM rides WHERE status = 'Cancelled'").get() as { c: number }).c,
    total_revenue: Number(
      ((db.prepare("SELECT COALESCE(SUM(final_fare), 0) as s FROM rides WHERE status = 'Trip Completed'").get() as { s: number }).s || 0).toFixed(2)
    ),
  };

  const recentBookings = db
    .prepare(
      `SELECT r.id, r.booking_code, r.status, r.cancellation_reason, r.estimated_fare, r.final_fare, r.created_at,
              cu.full_name as customer_name, du.full_name as driver_name, vc.name as category_name
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       ORDER BY r.id DESC LIMIT 8`
    )
    .all();

  const recentLogs = db
    .prepare(
      `SELECT al.*, u.full_name as user_name
       FROM activity_logs al LEFT JOIN users u ON u.id = al.user_id
       ORDER BY al.id DESC LIMIT 12`
    )
    .all();

  res.json({ kpis, recent_bookings: recentBookings, recent_logs: recentLogs });
});

// Live Fleet Map Data
router.get('/live-fleet', (_req, res) => {
  const drivers = db
    .prepare(
      `SELECT d.id as driver_id, d.is_online, d.is_busy, d.average_rating,
              u.full_name, u.mobile,
              dl.latitude, dl.longitude, dl.heading, dl.speed_kmh, dl.updated_at as location_updated_at,
              v.make, v.model, v.color, v.registration_number, vc.name as category_name, vc.icon_key
       FROM drivers d
       INNER JOIN users u ON u.id = d.user_id
       INNER JOIN driver_locations dl ON dl.driver_id = d.id
       LEFT JOIN vehicles v ON v.driver_id = d.id AND v.is_primary = 1
       LEFT JOIN vehicle_categories vc ON vc.id = v.category_id
       WHERE d.approval_status = 'approved' AND d.is_online = 1`
    )
    .all();

  const activeRides = db
    .prepare(
      `SELECT r.*, cu.full_name as customer_name, cu.mobile as customer_mobile, cu.email as customer_email,
              du.full_name as driver_name, vc.name as category_name
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       WHERE r.status IN ('Searching for Driver', 'Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started')
       ORDER BY r.id DESC`
    )
    .all();

  res.json({ drivers, active_rides: activeRides });
});

// Drivers Management
router.get('/drivers', (req, res) => {
  const status = req.query.status ? String(req.query.status) : '';
  const search = req.query.search ? `%${String(req.query.search).trim()}%` : '';

  let where = 'WHERE 1=1';
  const params: string[] = [];
  if (status && status !== 'all') {
    where += ' AND d.approval_status = ?';
    params.push(status);
  }
  if (search) {
    where += ' AND (u.full_name LIKE ? OR u.mobile LIKE ? OR u.email LIKE ? OR v.registration_number LIKE ?)';
    params.push(search, search, search, search);
  }

  const drivers = db
    .prepare(
      `SELECT d.*, u.full_name, u.mobile, u.email, u.profile_picture, u.status as user_status,
              v.id as vehicle_id, v.category_id, v.make, v.model, v.year, v.color,
              v.registration_number, v.passenger_seats, v.vehicle_photo, v.approval_status as vehicle_approval_status,
              vc.name as category_name,
              dl.latitude, dl.longitude, dl.updated_at as location_updated_at
       FROM drivers d
       INNER JOIN users u ON u.id = d.user_id
       LEFT JOIN vehicles v ON v.driver_id = d.id AND v.is_primary = 1
       LEFT JOIN vehicle_categories vc ON vc.id = v.category_id
       LEFT JOIN driver_locations dl ON dl.driver_id = d.id
       ${where}
       ORDER BY CASE WHEN d.approval_status = 'pending' THEN 0 ELSE 1 END, d.id DESC`
    )
    .all(...params) as Array<Record<string, unknown> & { id: number }>;

  const docStmt = db.prepare(
    'SELECT id, document_type, file_path, original_name, verification_status, notes, updated_at FROM driver_documents WHERE driver_id = ?'
  );
  for (const d of drivers) {
    d.documents = docStmt.all(d.id);
  }

  res.json({ drivers });
});

// The office creates every driver account. Drivers do not register themselves.
router.post('/drivers', (req: AuthedRequest, res) => {
  const fullName = String(req.body.full_name || '').trim();
  const mobile = normalizeMobile(String(req.body.mobile || '')) || '';
  const email = String(req.body.email || '').trim();
  const password = String(req.body.password || '');
  const make = String(req.body.make || '').trim();
  const model = String(req.body.model || '').trim();
  const year = Number(req.body.year || 0);
  const color = String(req.body.color || '').trim();
  const registrationNumber = String(req.body.registration_number || '').trim().toUpperCase();
  const categoryId = Number(req.body.vehicle_category_id || 0);
  const passengerSeats = Math.max(1, Number(req.body.passenger_seats || 4));

  if (!fullName || !mobile || !password || !make || !model || !year || !color || !registrationNumber || !categoryId) {
    res.status(400).json({ error: 'Name, phone, password, and the vehicle details are required.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }
  const category = db.prepare('SELECT id FROM vehicle_categories WHERE id = ?').get(categoryId);
  if (!category) {
    res.status(400).json({ error: 'Choose a vehicle category.' });
    return;
  }
  const existing = email
    ? db.prepare('SELECT id FROM users WHERE mobile = ? OR email = ?').get(mobile, email)
    : db.prepare('SELECT id FROM users WHERE mobile = ?').get(mobile);
  if (existing) {
    res.status(409).json({ error: 'A user with this phone number or email already exists.' });
    return;
  }
  const plateExists = db.prepare('SELECT id FROM vehicles WHERE registration_number = ?').get(registrationNumber);
  if (plateExists) {
    res.status(409).json({ error: 'A vehicle with this plate is already registered.' });
    return;
  }

  const passwordHash = hashPassword(password);
  const created = db.transaction(() => {
    const userRes = db
      .prepare(
        `INSERT INTO users (role, full_name, mobile, email, password_hash, mobile_verified, status)
         VALUES ('driver', ?, ?, ?, ?, 1, 'active')`
      )
      .run(fullName, mobile, email || null, passwordHash);
    const userId = Number(userRes.lastInsertRowid);
    const drvRes = db
      .prepare(
        `INSERT INTO drivers (user_id, nationality, city, residential_address, approval_status, is_online, is_busy, approved_at, approved_by)
         VALUES (?, 'Canadian', 'Truro', '', 'approved', 0, 0, datetime('now'), ?)`
      )
      .run(userId, req.user!.id);
    const driverId = Number(drvRes.lastInsertRowid);
    db.prepare(
      `INSERT INTO vehicles (driver_id, category_id, make, model, year, color, registration_number, passenger_seats, approval_status, is_primary)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1)`
    ).run(driverId, categoryId, make, model, year, color, registrationNumber, passengerSeats);
    return { userId, driverId };
  })();

  logActivity(req.user!.id, 'driver_created', 'driver', created.driverId, fullName, req.ip);
  res.status(201).json({ ok: true, driver_id: created.driverId, mobile });
});

// Approve / Reject / Suspend / Activate Driver
router.post('/drivers/:id/decision', (req: AuthedRequest, res) => {
  const driverId = Number(req.params.id);
  const action = String(req.body.action || '');
  const reason = String(req.body.reason || '').trim();

  if (!['approve', 'reject', 'suspend', 'activate'].includes(action)) {
    res.status(400).json({ error: 'Invalid action.' });
    return;
  }

  const drv = db.prepare('SELECT id, user_id FROM drivers WHERE id = ?').get(driverId) as
    | { id: number; user_id: number }
    | undefined;
  if (!drv) {
    res.status(404).json({ error: 'Driver not found.' });
    return;
  }

  db.transaction(() => {
    if (action === 'approve' || action === 'activate') {
      db.prepare(
        `UPDATE drivers SET approval_status = 'approved', approved_at = datetime('now'), approved_by = ?, rejection_reason = NULL, updated_at = datetime('now') WHERE id = ?`
      ).run(req.user!.id, driverId);
      db.prepare("UPDATE users SET status = 'active', updated_at = datetime('now') WHERE id = ?").run(drv.user_id);
      db.prepare("UPDATE vehicles SET approval_status = 'approved', updated_at = datetime('now') WHERE driver_id = ?").run(
        driverId
      );
      db.prepare(
        "UPDATE driver_documents SET verification_status = 'verified', verified_at = datetime('now'), updated_at = datetime('now') WHERE driver_id = ?"
      ).run(driverId);
    } else if (action === 'reject') {
      db.prepare(
        `UPDATE drivers SET approval_status = 'rejected', is_online = 0, rejection_reason = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(reason || 'Documents did not pass verification', driverId);
      db.prepare("UPDATE users SET status = 'rejected', updated_at = datetime('now') WHERE id = ?").run(drv.user_id);
      db.prepare("UPDATE vehicles SET approval_status = 'rejected', updated_at = datetime('now') WHERE driver_id = ?").run(
        driverId
      );
    } else if (action === 'suspend') {
      db.prepare(
        `UPDATE drivers SET approval_status = 'suspended', is_online = 0, rejection_reason = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(reason || 'Suspended by administrator', driverId);
      db.prepare("UPDATE users SET status = 'suspended', updated_at = datetime('now') WHERE id = ?").run(drv.user_id);
    }
  })();

  createNotification({
    userId: drv.user_id,
    targetRole: 'driver',
    title: `Driver Account ${action === 'approve' || action === 'activate' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Suspended'}`,
    message:
      action === 'approve' || action === 'activate'
        ? 'Your driver profile, vehicle, and documents have been approved. You can now go online.'
        : reason || `Your account status has been updated to ${action}.`,
    type: 'account_status',
  });
  sendToUser(drv.user_id, 'account_status', { action, reason });
  logActivity(req.user!.id, `driver_${action}`, 'driver', driverId, reason, req.ip);

  res.json({ ok: true });
});

// Verify Individual Document
router.post('/documents/:id/verify', (req: AuthedRequest, res) => {
  const docId = Number(req.params.id);
  const status = String(req.body.status || '');
  const notes = String(req.body.notes || '').trim();
  if (!['verified', 'rejected'].includes(status)) {
    res.status(400).json({ error: 'Invalid verification status.' });
    return;
  }
  db.prepare(
    `UPDATE driver_documents SET verification_status = ?, notes = ?, verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
  ).run(status, notes || null, docId);
  logActivity(req.user!.id, `document_${status}`, 'driver_document', docId, notes, req.ip);
  res.json({ ok: true });
});

const activeRideStatuses = [
  'Driver Assigned',
  'Driver Accepted',
  'Driver Arriving',
  'Driver Arrived',
  'Trip Started',
];

router.delete('/drivers/:id', (req: AuthedRequest, res) => {
  const driverId = Number(req.params.id);
  const driver = db
    .prepare(
      `SELECT d.id, d.user_id, u.full_name, u.mobile
       FROM drivers d
       INNER JOIN users u ON u.id = d.user_id
       WHERE d.id = ?`
    )
    .get(driverId) as { id: number; user_id: number; full_name: string; mobile: string } | undefined;
  if (!driver) {
    res.status(404).json({ error: 'Driver not found.' });
    return;
  }

  const active = db
    .prepare(
      `SELECT id FROM rides
       WHERE driver_id = ? AND status IN (${activeRideStatuses.map(() => '?').join(', ')})
       LIMIT 1`
    )
    .get(driverId, ...activeRideStatuses) as { id: number } | undefined;
  if (active) {
    res.status(409).json({
      error: 'This driver has a ride in progress. Finish or cancel it before deleting the account.',
    });
    return;
  }

  const openRides = db.prepare('SELECT id FROM rides WHERE driver_id = ?').all(driverId) as Array<{ id: number }>;
  for (const ride of openRides) clearDispatchTimer(ride.id);

  db.transaction(() => {
    db.prepare('UPDATE rides SET driver_id = NULL, vehicle_id = NULL WHERE driver_id = ?').run(driverId);
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(driver.user_id);
    db.prepare('DELETE FROM drivers WHERE id = ?').run(driverId);
    db.prepare('DELETE FROM users WHERE id = ?').run(driver.user_id);
  })();

  logActivity(req.user!.id, 'driver_deleted', 'driver', driverId, driver.full_name, req.ip);
  res.json({ ok: true });
});

router.get('/drivers/:id/rides', (req, res) => {
  const rides = db
    .prepare(
      `SELECT r.*, cu.full_name as customer_name, vc.name as category_name
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       WHERE r.driver_id = ? ORDER BY r.id DESC`
    )
    .all(Number(req.params.id));
  res.json({ rides });
});

// Customers Management
router.get('/customers', (req, res) => {
  const search = req.query.search ? `%${String(req.query.search).trim()}%` : '';
  const sql = `
    SELECT c.*, u.full_name, u.mobile, u.email, u.profile_picture, u.status as user_status, u.created_at as joined_at
    FROM customers c
    INNER JOIN users u ON u.id = c.user_id
    ${search ? 'WHERE u.full_name LIKE ? OR u.mobile LIKE ? OR u.email LIKE ? OR c.city LIKE ?' : ''}
    ORDER BY c.id DESC
  `;
  const rows = search ? db.prepare(sql).all(search, search, search, search) : db.prepare(sql).all();
  res.json({ customers: rows });
});

router.put('/customers/:id', (req: AuthedRequest, res) => {
  const customerId = Number(req.params.id);
  const cust = db.prepare('SELECT id, user_id FROM customers WHERE id = ?').get(customerId) as
    | { id: number; user_id: number }
    | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  db.transaction(() => {
    if (req.body.full_name !== undefined || req.body.email !== undefined || req.body.status !== undefined) {
      db.prepare(
        `UPDATE users
         SET full_name = COALESCE(NULLIF(?, ''), full_name),
             email = COALESCE(?, email),
             status = COALESCE(NULLIF(?, ''), status),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(req.body.full_name ?? '', req.body.email ?? null, req.body.status ?? '', cust.user_id);
    }
    if (req.body.city !== undefined || req.body.country !== undefined) {
      db.prepare(
        `UPDATE customers
         SET city = COALESCE(NULLIF(?, ''), city),
             country = COALESCE(NULLIF(?, ''), country),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(req.body.city ?? '', req.body.country ?? '', customerId);
    }
  })();

  logActivity(req.user!.id, 'customer_updated', 'customer', customerId, undefined, req.ip);
  res.json({ ok: true });
});

router.delete('/customers/:id', (req: AuthedRequest, res) => {
  const customerId = Number(req.params.id);
  const customer = db
    .prepare(
      `SELECT c.id, c.user_id, u.full_name, u.mobile
       FROM customers c
       INNER JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`
    )
    .get(customerId) as { id: number; user_id: number; full_name: string; mobile: string } | undefined;
  if (!customer) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const active = db
    .prepare(
      `SELECT id FROM rides
       WHERE customer_id = ? AND status IN (${activeRideStatuses.map(() => '?').join(', ')})
       LIMIT 1`
    )
    .get(customerId, ...activeRideStatuses) as { id: number } | undefined;
  if (active) {
    res.status(409).json({
      error: 'This customer has a ride in progress. Finish or cancel it before deleting the account.',
    });
    return;
  }

  const rides = db.prepare('SELECT id FROM rides WHERE customer_id = ?').all(customerId) as Array<{ id: number }>;
  for (const ride of rides) clearDispatchTimer(ride.id);

  db.transaction(() => {
    db.prepare('DELETE FROM rides WHERE customer_id = ?').run(customerId);
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(customer.user_id);
    db.prepare('DELETE FROM customers WHERE id = ?').run(customerId);
    db.prepare('DELETE FROM users WHERE id = ?').run(customer.user_id);
  })();

  logActivity(req.user!.id, 'customer_deleted', 'customer', customerId, customer.full_name, req.ip);
  res.json({ ok: true });
});

router.get('/customers/:id/rides', (req, res) => {
  const rides = db
    .prepare(
      `SELECT r.*, du.full_name as driver_name, vc.name as category_name
       FROM rides r
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       WHERE r.customer_id = ? ORDER BY r.id DESC`
    )
    .all(Number(req.params.id));
  res.json({ rides });
});

// Bookings Management
router.get('/bookings', (req, res) => {
  const status = req.query.status ? String(req.query.status) : '';
  const search = req.query.search ? `%${String(req.query.search).trim()}%` : '';
  const from = req.query.from ? String(req.query.from) : '';
  const to = req.query.to ? String(req.query.to) : '';
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(5, Number(req.query.limit || 20)));
  const offset = (page - 1) * limit;

  let where = 'WHERE 1=1';
  const params: Array<string | number> = [];

  if (status && status !== 'all') {
    if (status === 'active') {
      where += " AND r.status IN ('Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started')";
    } else if (status === 'pending') {
      where += " AND r.status = 'Searching for Driver'";
    } else {
      where += ' AND r.status = ?';
      params.push(status);
    }
  }
  if (search) {
    where += ' AND (r.booking_code LIKE ? OR cu.full_name LIKE ? OR du.full_name LIKE ? OR r.pickup_address LIKE ? OR r.destination_address LIKE ?)';
    params.push(search, search, search, search, search);
  }
  if (from) {
    where += ' AND date(r.created_at) >= date(?)';
    params.push(from);
  }
  if (to) {
    where += ' AND date(r.created_at) <= date(?)';
    params.push(to);
  }

  const totalRow = db
    .prepare(
      `SELECT COUNT(*) as total
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       ${where}`
    )
    .get(...params) as { total: number };

  const bookings = db
    .prepare(
      `SELECT r.*, vc.name as category_name,
              cu.full_name as customer_name, cu.mobile as customer_mobile, cu.email as customer_email,
              du.full_name as driver_name, du.mobile as driver_mobile,
              v.make as vehicle_make, v.model as vehicle_model, v.registration_number as vehicle_plate,
              ft.base_fare, ft.distance_fare, ft.time_fare, ft.waiting_fare, ft.cancellation_fee, ft.additional_charges, ft.total_fare
       FROM rides r
       INNER JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       LEFT JOIN vehicles v ON v.id = r.vehicle_id
       LEFT JOIN fare_transactions ft ON ft.ride_id = r.id
       ${where}
       ORDER BY r.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  res.json({ bookings, total: totalRow.total, page, limit });
});

// Admin Manual Driver Assignment (Atomic)
router.post('/bookings/:id/assign', (req: AuthedRequest, res) => {
  const rideId = Number(req.params.id);
  const driverId = Number(req.body.driver_id);

  try {
    const ride = db.transaction(() => {
      const driver = db
        .prepare(
          `SELECT d.id, d.user_id, d.approval_status, d.is_online, d.is_busy, u.full_name
           FROM drivers d INNER JOIN users u ON u.id = d.user_id WHERE d.id = ?`
        )
        .get(driverId) as
        | { id: number; user_id: number; approval_status: string; is_online: number; is_busy: number; full_name: string }
        | undefined;

      if (!driver || driver.approval_status !== 'approved' || driver.is_busy !== 0) {
        throw Object.assign(new Error('Selected driver is not approved or is currently busy.'), { status: 409 });
      }
      const vehicle = db
        .prepare("SELECT id FROM vehicles WHERE driver_id = ? AND approval_status = 'approved' ORDER BY is_primary DESC LIMIT 1")
        .get(driverId) as { id: number } | undefined;
      if (!vehicle) {
        throw Object.assign(new Error('Driver has no approved vehicle.'), { status: 400 });
      }

      const upd = db
        .prepare(
          `UPDATE rides
           SET driver_id = ?, vehicle_id = ?, status = 'Driver Assigned',
               accepted_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND status IN ('Searching for Driver', 'No Driver Available') AND driver_id IS NULL`
        )
        .run(driverId, vehicle.id, rideId);
      if (upd.changes !== 1) {
        throw Object.assign(new Error('Ride is no longer unassigned.'), { status: 409 });
      }

      db.prepare("UPDATE drivers SET is_busy = 1, is_online = 1, updated_at = datetime('now') WHERE id = ?").run(driverId);
      db.prepare(
        `UPDATE ride_requests SET status = 'superseded' WHERE ride_id = ? AND status IN ('queued', 'sent')`
      ).run(rideId);
      db.prepare(
        `INSERT INTO ride_status_history (ride_id, status, actor_user_id, notes)
         VALUES (?, 'Driver Assigned', ?, ?)`
      ).run(rideId, req.user!.id, `Manually assigned to ${driver.full_name} by admin`);

      const r = db
        .prepare(
          `SELECT r.*, c.user_id as customer_user_id
           FROM rides r INNER JOIN customers c ON c.id = r.customer_id WHERE r.id = ?`
        )
        .get(rideId) as { id: number; booking_code: string; customer_user_id: number };

      return { ...r, driver_user_id: driver.user_id, driver_name: driver.full_name };
    }).immediate();

    clearDispatchTimer(rideId);

    const car = db
      .prepare(
        `SELECT u.mobile, v.color, v.make, v.model, v.registration_number
         FROM drivers d
         INNER JOIN users u ON u.id = d.user_id
         LEFT JOIN vehicles v ON v.driver_id = d.id AND v.is_primary = 1
         WHERE d.id = ?`
      )
      .get(driverId) as
      | { mobile: string; color: string | null; make: string | null; model: string | null; registration_number: string | null }
      | undefined;
    const carLabel = [car?.color, car?.make, car?.model].filter(Boolean).join(' ');
    createNotification({
      userId: ride.customer_user_id,
      targetRole: 'customer',
      title: 'Your driver is on the way',
      message: `${ride.driver_name}${car?.mobile ? ` (${car.mobile})` : ''} is on the way${carLabel ? ` in a ${carLabel}` : ''}${car?.registration_number ? `, plate ${car.registration_number}` : ''}.`,
      type: 'driver_assigned',
      rideId,
    });
    createNotification({
      userId: ride.driver_user_id,
      targetRole: 'driver',
      title: 'New Assigned Ride',
      message: `Admin assigned booking ${ride.booking_code} to you.`,
      type: 'driver_assigned',
      rideId,
    });

    sendToUser(ride.customer_user_id, 'ride_accepted', { ride_id: rideId, status: 'Driver Assigned' });
    sendToUser(ride.driver_user_id, 'ride_assigned', { ride_id: rideId });
    broadcastToAdmins('booking_update', { ride_id: rideId, status: 'Driver Assigned', driver_id: driverId });

    res.json({ ok: true });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Assignment failed.' });
  }
});

// Vehicle Categories & Fare Configuration
router.get('/categories', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT vc.*, fs.base_fare, fs.per_km_rate, fs.per_minute_rate, fs.minimum_fare,
              fs.waiting_charge_per_min, fs.cancellation_charge, fs.additional_charges
       FROM vehicle_categories vc
       INNER JOIN fare_settings fs ON fs.vehicle_category_id = vc.id
       ORDER BY vc.sort_order ASC, vc.id ASC`
    )
    .all();
  res.json({ categories: rows });
});

router.post('/categories', (req: AuthedRequest, res) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  const iconKey = String(req.body.icon_key || 'sedan').trim();
  const passengerCapacity = Number(req.body.passenger_capacity || 4);
  const status = String(req.body.status || 'active');

  if (!name || !description) {
    res.status(400).json({ error: 'Category name and description are required.' });
    return;
  }

  try {
    const id = db.transaction(() => {
      const catRes = db
        .prepare(
          'INSERT INTO vehicle_categories (name, description, icon_key, passenger_capacity, status) VALUES (?, ?, ?, ?, ?)'
        )
        .run(name, description, iconKey, passengerCapacity, status);
      const catId = Number(catRes.lastInsertRowid);
      db.prepare(
        `INSERT INTO fare_settings
         (vehicle_category_id, base_fare, per_km_rate, per_minute_rate, minimum_fare, waiting_charge_per_min, cancellation_charge, additional_charges)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        catId,
        Number(req.body.base_fare ?? 3.5),
        Number(req.body.per_km_rate ?? 1.5),
        Number(req.body.per_minute_rate ?? 0.3),
        Number(req.body.minimum_fare ?? 6.0),
        Number(req.body.waiting_charge_per_min ?? 0.25),
        Number(req.body.cancellation_charge ?? 3.0),
        Number(req.body.additional_charges ?? 0.0)
      );
      return catId;
    })();
    logActivity(req.user!.id, 'category_created', 'vehicle_category', id, name, req.ip);
    res.status(201).json({ ok: true, id });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create category.' });
  }
});

router.put('/categories/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  db.transaction(() => {
    db.prepare(
      `UPDATE vehicle_categories
       SET name = COALESCE(NULLIF(?, ''), name),
           description = COALESCE(NULLIF(?, ''), description),
           icon_key = COALESCE(NULLIF(?, ''), icon_key),
           passenger_capacity = COALESCE(?, passenger_capacity),
           status = COALESCE(NULLIF(?, ''), status),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      req.body.name ?? '',
      req.body.description ?? '',
      req.body.icon_key ?? '',
      req.body.passenger_capacity ?? null,
      req.body.status ?? '',
      id
    );

    db.prepare(
      `UPDATE fare_settings
       SET base_fare = COALESCE(?, base_fare),
           per_km_rate = COALESCE(?, per_km_rate),
           per_minute_rate = COALESCE(?, per_minute_rate),
           minimum_fare = COALESCE(?, minimum_fare),
           waiting_charge_per_min = COALESCE(?, waiting_charge_per_min),
           cancellation_charge = COALESCE(?, cancellation_charge),
           additional_charges = COALESCE(?, additional_charges),
           updated_at = datetime('now')
       WHERE vehicle_category_id = ?`
    ).run(
      req.body.base_fare ?? null,
      req.body.per_km_rate ?? null,
      req.body.per_minute_rate ?? null,
      req.body.minimum_fare ?? null,
      req.body.waiting_charge_per_min ?? null,
      req.body.cancellation_charge ?? null,
      req.body.additional_charges ?? null,
      id
    );
  })();

  logActivity(req.user!.id, 'category_updated', 'vehicle_category', id, undefined, req.ip);
  res.json({ ok: true });
});

// Reports & CSV Export
router.get('/reports', (req, res) => {
  const period = String(req.query.period || 'daily');
  const from = req.query.from ? String(req.query.from) : '';
  const to = req.query.to ? String(req.query.to) : '';

  let dateGroup = "date(created_at)";
  if (period === 'weekly') dateGroup = "strftime('%Y-W%W', created_at)";
  else if (period === 'monthly') dateGroup = "strftime('%Y-%m', created_at)";
  else if (period === 'yearly') dateGroup = "strftime('%Y', created_at)";

  let dateFilter = 'WHERE 1=1';
  const params: string[] = [];
  if (from) {
    dateFilter += ' AND date(created_at) >= date(?)';
    params.push(from);
  }
  if (to) {
    dateFilter += ' AND date(created_at) <= date(?)';
    params.push(to);
  }

  const timeSeries = db
    .prepare(
      `SELECT ${dateGroup} as bucket,
              COUNT(*) as total_bookings,
              SUM(CASE WHEN status = 'Trip Completed' THEN 1 ELSE 0 END) as completed,
              SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) as cancelled,
              ROUND(COALESCE(SUM(CASE WHEN status = 'Trip Completed' THEN final_fare ELSE 0 END), 0), 2) as revenue
       FROM rides
       ${dateFilter}
       GROUP BY bucket
       ORDER BY bucket DESC
       LIMIT 30`
    )
    .all(...params);

  const driverPerformance = db
    .prepare(
      `SELECT d.id, u.full_name, u.mobile, d.average_rating, d.total_rides, d.total_earnings,
              SUM(CASE WHEN r.status = 'Cancelled' AND r.cancelled_by = 'driver' THEN 1 ELSE 0 END) as driver_cancellations
       FROM drivers d
       INNER JOIN users u ON u.id = d.user_id
       LEFT JOIN rides r ON r.driver_id = d.id
       GROUP BY d.id
       ORDER BY d.total_earnings DESC, d.total_rides DESC
       LIMIT 25`
    )
    .all();

  const customerActivity = db
    .prepare(
      `SELECT c.id, u.full_name, u.mobile, c.city, c.average_rating, c.total_rides,
              ROUND(COALESCE(SUM(CASE WHEN r.status = 'Trip Completed' THEN r.final_fare ELSE 0 END), 0), 2) as total_spent
       FROM customers c
       INNER JOIN users u ON u.id = c.user_id
       LEFT JOIN rides r ON r.customer_id = c.id
       GROUP BY c.id
       ORDER BY c.total_rides DESC
       LIMIT 25`
    )
    .all();

  const cancellations = db
    .prepare(
      `SELECT r.id, r.booking_code, r.cancelled_by, r.cancellation_reason, r.final_fare as cancellation_fee, r.cancelled_at,
              cu.full_name as customer_name, du.full_name as driver_name
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       WHERE r.status = 'Cancelled'
       ORDER BY r.id DESC
       LIMIT 50`
    )
    .all();

  res.json({
    period,
    time_series: timeSeries,
    driver_performance: driverPerformance,
    customer_activity: customerActivity,
    cancellations,
  });
});

// Complaints Management
router.get('/complaints', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT cp.*, r.booking_code, ru.full_name as reporter_name, au.full_name as against_name
       FROM complaints cp
       INNER JOIN rides r ON r.id = cp.ride_id
       INNER JOIN users ru ON ru.id = cp.reporter_user_id
       LEFT JOIN users au ON au.id = cp.against_user_id
       ORDER BY cp.id DESC`
    )
    .all();
  res.json({ complaints: rows });
});

router.put('/complaints/:id', (req, res) => {
  const status = String(req.body.status || 'resolved');
  if (!['open', 'investigating', 'resolved'].includes(status)) {
    res.status(400).json({ error: 'Invalid complaint status.' });
    return;
  }
  db.prepare('UPDATE complaints SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  res.json({ ok: true });
});

// Platform Settings
router.get('/settings', (_req, res) => {
  res.json({ settings: getSettingsMap() });
});

router.put('/settings', uploadLogo.single('app_logo_file'), (req: AuthedRequest, res) => {
  const upsert = db.prepare(
    `INSERT INTO admin_settings (setting_key, setting_value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = datetime('now')`
  );

  const allowedKeys = [
    'app_name',
    'app_logo',
    'currency',
    'currency_symbol',
    'country',
    'map_city',
    'map_country_iso2',
    'map_center_lat',
    'map_center_lng',
    'map_default_zoom',
    'default_search_radius_km',
    'driver_request_timeout_sec',
    'gps_update_interval_sec',
    'stale_location_threshold_sec',
    'map_api_key',
    'fcm_server_key',
    'fcm_vapid_key',
    'notifications_enabled',
    'sound_alerts_enabled',
    'otp_mode',
    'service_open_time',
    'service_close_time',
  ];

  if (req.body.service_open_time !== undefined && !isClock(String(req.body.service_open_time))) {
    res.status(400).json({ error: 'Choose a start time like 17:00.' });
    return;
  }
  if (req.body.service_close_time !== undefined && !isClock(String(req.body.service_close_time))) {
    res.status(400).json({ error: 'Choose an end time like 06:00.' });
    return;
  }

  db.transaction(() => {
    for (const k of allowedKeys) {
      if (req.body[k] !== undefined) {
        upsert.run(k, String(req.body[k]));
      }
    }
    if (req.file) {
      upsert.run('app_logo', `/uploads/profiles/${req.file.filename}`);
    }
  })();

  logActivity(req.user!.id, 'settings_updated', 'admin_settings', null, undefined, req.ip);
  res.json({ ok: true, settings: getSettingsMap() });
});

// System Announcements
router.post('/announcements', async (req: AuthedRequest, res) => {
  const targetRole = String(req.body.target_role || 'all') as 'customer' | 'driver' | 'all';
  const title = String(req.body.title || '').trim();
  const message = String(req.body.message || '').trim();
  if (!title || !message) {
    res.status(400).json({ error: 'Title and message are required.' });
    return;
  }
  if (!['customer', 'driver', 'all'].includes(targetRole)) {
    res.status(400).json({ error: 'Choose customers, drivers, or both.' });
    return;
  }
  createNotification({
    targetRole,
    title,
    message,
    type: 'announcement',
  });

  const roles = targetRole === 'all' ? ['customer', 'driver'] : [targetRole];
  const people = db
    .prepare(
      `SELECT email
       FROM users
       WHERE role IN (${roles.map(() => '?').join(',')})
         AND status != 'suspended'`
    )
    .all(...roles) as Array<{ email: string | null }>;
  const recipients = people
    .map((person) => (person.email || '').trim())
    .filter((address) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address));
  const email = await sendAnnouncementEmails({ title, message, recipients });
  const skipped = people.length - recipients.length;

  logActivity(
    req.user!.id,
    'announcement_sent',
    'notification',
    null,
    `${targetRole}: ${title}; emailed ${email.sent}`,
    req.ip
  );
  res.json({ ok: true, email: { ...email, skipped: Math.max(0, skipped) } });
});

export default router;
