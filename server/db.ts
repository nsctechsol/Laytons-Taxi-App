import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });

export const uploadsDir = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(path.join(uploadsDir, 'profiles'), { recursive: true });
fs.mkdirSync(path.join(uploadsDir, 'vehicles'), { recursive: true });
fs.mkdirSync(path.join(uploadsDir, 'documents'), { recursive: true });

const dbPath = path.join(dataDir, 'aidh_taxi.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL CHECK(role IN ('customer', 'driver', 'admin')),
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL UNIQUE,
      email TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      profile_picture TEXT,
      mobile_verified INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'pending', 'suspended', 'rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      country TEXT NOT NULL DEFAULT 'Canada',
      city TEXT NOT NULL DEFAULT '',
      average_rating REAL NOT NULL DEFAULT 5.0,
      total_rides INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS drivers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      nationality TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      residential_address TEXT NOT NULL DEFAULT '',
      approval_status TEXT NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
      is_online INTEGER NOT NULL DEFAULT 0,
      is_busy INTEGER NOT NULL DEFAULT 0,
      average_rating REAL NOT NULL DEFAULT 5.0,
      total_rides INTEGER NOT NULL DEFAULT 0,
      total_earnings REAL NOT NULL DEFAULT 0.0,
      approved_at TEXT,
      approved_by INTEGER,
      rejection_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_drivers_dispatch ON drivers(approval_status, is_online, is_busy);

    CREATE TABLE IF NOT EXISTS vehicle_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      icon_key TEXT NOT NULL DEFAULT 'sedan',
      passenger_capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fare_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_category_id INTEGER NOT NULL UNIQUE REFERENCES vehicle_categories(id) ON DELETE CASCADE,
      base_fare REAL NOT NULL DEFAULT 3.50,
      per_km_rate REAL NOT NULL DEFAULT 1.50,
      per_minute_rate REAL NOT NULL DEFAULT 0.30,
      minimum_fare REAL NOT NULL DEFAULT 6.00,
      waiting_charge_per_min REAL NOT NULL DEFAULT 0.25,
      cancellation_charge REAL NOT NULL DEFAULT 3.00,
      additional_charges REAL NOT NULL DEFAULT 0.00,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES vehicle_categories(id),
      make TEXT NOT NULL,
      model TEXT NOT NULL,
      year INTEGER NOT NULL,
      color TEXT NOT NULL,
      registration_number TEXT NOT NULL UNIQUE,
      passenger_seats INTEGER NOT NULL DEFAULT 4,
      vehicle_photo TEXT,
      registration_doc TEXT,
      approval_status TEXT NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending', 'approved', 'rejected')),
      is_primary INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_vehicles_driver_cat ON vehicles(driver_id, category_id, approval_status);

    CREATE TABLE IF NOT EXISTS driver_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL CHECK(document_type IN ('driving_license', 'vehicle_registration', 'insurance', 'identity')),
      file_path TEXT NOT NULL,
      original_name TEXT NOT NULL,
      verification_status TEXT NOT NULL DEFAULT 'pending' CHECK(verification_status IN ('pending', 'verified', 'rejected')),
      notes TEXT,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(driver_id, document_type)
    );

    CREATE TABLE IF NOT EXISTS driver_locations (
      driver_id INTEGER PRIMARY KEY REFERENCES drivers(id) ON DELETE CASCADE,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      heading REAL DEFAULT 0,
      speed_kmh REAL DEFAULT 0,
      accuracy_meters REAL DEFAULT 10,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_driver_loc_coords ON driver_locations(latitude, longitude, updated_at);

    CREATE TABLE IF NOT EXISTS rides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_code TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      driver_id INTEGER REFERENCES drivers(id),
      vehicle_id INTEGER REFERENCES vehicles(id),
      vehicle_category_id INTEGER NOT NULL REFERENCES vehicle_categories(id),
      pickup_address TEXT NOT NULL,
      pickup_lat REAL NOT NULL,
      pickup_lng REAL NOT NULL,
      destination_address TEXT NOT NULL,
      destination_lat REAL NOT NULL,
      destination_lng REAL NOT NULL,
      estimated_distance_km REAL NOT NULL DEFAULT 0,
      estimated_duration_min REAL NOT NULL DEFAULT 0,
      estimated_fare REAL NOT NULL DEFAULT 0,
      actual_distance_km REAL,
      actual_duration_min REAL,
      waiting_minutes REAL NOT NULL DEFAULT 0,
      final_fare REAL,
      status TEXT NOT NULL DEFAULT 'Searching for Driver' CHECK(status IN (
        'Searching for Driver',
        'Driver Assigned',
        'Driver Accepted',
        'Driver Arriving',
        'Driver Arrived',
        'Trip Started',
        'Trip Completed',
        'Cancelled',
        'No Driver Available'
      )),
      cancelled_by TEXT CHECK(cancelled_by IN ('customer', 'driver', 'admin', 'system')),
      cancellation_reason TEXT,
      accepted_at TEXT,
      arrived_at TEXT,
      started_at TEXT,
      completed_at TEXT,
      cancelled_at TEXT,
      pickup_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_rides_status_created ON rides(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_rides_customer ON rides(customer_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_rides_driver ON rides(driver_id, status);

    CREATE TABLE IF NOT EXISTS ride_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
      distance_to_pickup_km REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'sent', 'accepted', 'rejected', 'expired', 'superseded')),
      expires_at TEXT,
      responded_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_req_driver_status ON ride_requests(driver_id, status);
    CREATE INDEX IF NOT EXISTS idx_req_ride_status ON ride_requests(ride_id, status);

    CREATE TABLE IF NOT EXISTS ride_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      actor_user_id INTEGER,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ride_tracking (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      driver_id INTEGER NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      heading REAL DEFAULT 0,
      speed_kmh REAL DEFAULT 0,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tracking_ride_time ON ride_tracking(ride_id, recorded_at);

    CREATE TABLE IF NOT EXISTS fare_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL UNIQUE REFERENCES rides(id) ON DELETE CASCADE,
      base_fare REAL NOT NULL DEFAULT 0,
      distance_fare REAL NOT NULL DEFAULT 0,
      time_fare REAL NOT NULL DEFAULT 0,
      waiting_fare REAL NOT NULL DEFAULT 0,
      cancellation_fee REAL NOT NULL DEFAULT 0,
      additional_charges REAL NOT NULL DEFAULT 0,
      minimum_fare_applied INTEGER NOT NULL DEFAULT 0,
      total_fare REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      payment_method TEXT NOT NULL DEFAULT 'cash' CHECK(payment_method IN ('cash', 'card', 'wallet')),
      payment_status TEXT NOT NULL DEFAULT 'paid' CHECK(payment_status IN ('pending', 'paid', 'refunded', 'failed')),
      transaction_ref TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      target_role TEXT NOT NULL DEFAULT 'customer' CHECK(target_role IN ('customer', 'driver', 'admin', 'all')),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'general',
      ride_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notif_user_read ON notifications(user_id, is_read, created_at);

    CREATE TABLE IF NOT EXISTS device_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL DEFAULT 'web' CHECK(platform IN ('web', 'android', 'ios')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ratings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      rater_user_id INTEGER NOT NULL,
      rated_user_id INTEGER NOT NULL,
      rater_role TEXT NOT NULL CHECK(rater_role IN ('customer', 'driver')),
      stars INTEGER NOT NULL CHECK(stars >= 1 AND stars <= 5),
      review TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(ride_id, rater_user_id)
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      reporter_user_id INTEGER NOT NULL,
      against_user_id INTEGER,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'investigating', 'resolved')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      permission_level TEXT NOT NULL DEFAULT 'super_admin' CHECK(permission_level IN ('super_admin', 'dispatcher', 'reviewer')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS otp_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mobile TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK(purpose IN ('register', 'login', 'reset_password')),
      otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      verified_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_otp_mobile_purpose ON otp_verifications(mobile, purpose, expires_at);

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id INTEGER,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS receipt_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ride_id INTEGER NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK(channel IN ('email', 'sms')),
      party TEXT NOT NULL CHECK(party IN ('customer', 'driver')),
      recipient TEXT,
      status TEXT NOT NULL CHECK(status IN ('sent', 'failed', 'skipped', 'not_configured')),
      fare_total REAL NOT NULL,
      breakdown_json TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_receipt_deliveries_ride ON receipt_deliveries(ride_id, id);
  `);

  const rideColumns = db.prepare(`PRAGMA table_info(rides)`).all() as Array<{ name: string }>;
  if (!rideColumns.some((column) => column.name === 'pickup_at')) {
    db.exec(`ALTER TABLE rides ADD COLUMN pickup_at TEXT`);
    db.exec(`UPDATE rides SET pickup_at = created_at WHERE pickup_at IS NULL`);
  }

  // Seed default vehicle categories & fare rules if empty
  const catCount = (db.prepare('SELECT COUNT(*) as c FROM vehicle_categories').get() as { c: number }).c;
  if (catCount === 0) {
    const categories = [
      { name: 'Economy', description: 'Affordable everyday compact rides', icon_key: 'economy', seats: 4, sort: 1, fare: [2.5, 1.15, 0.22, 5.0, 0.2, 2.5, 0] },
      { name: 'Standard', description: 'Reliable city sedan for daily commutes', icon_key: 'standard', seats: 4, sort: 2, fare: [3.25, 1.4, 0.28, 6.5, 0.25, 3.0, 0] },
      { name: 'Sedan', description: 'Comfortable mid-size sedan with extra legroom', icon_key: 'sedan', seats: 4, sort: 3, fare: [4.0, 1.65, 0.32, 8.0, 0.3, 3.5, 0] },
      { name: 'SUV', description: 'Spacious sport utility vehicle for groups & luggage', icon_key: 'suv', seats: 6, sort: 4, fare: [5.5, 2.1, 0.4, 10.5, 0.4, 4.5, 0] },
      { name: 'Premium', description: 'Executive black-car service with top-rated drivers', icon_key: 'premium', seats: 4, sort: 5, fare: [7.5, 2.85, 0.55, 15.0, 0.5, 6.0, 1.5] },
      { name: 'Van', description: 'Large passenger van for families & airport transfers', icon_key: 'van', seats: 8, sort: 6, fare: [6.5, 2.4, 0.45, 12.0, 0.45, 5.0, 0] },
    ];
    const insertCat = db.prepare(
      'INSERT INTO vehicle_categories (name, description, icon_key, passenger_capacity, status, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const insertFare = db.prepare(
      'INSERT INTO fare_settings (vehicle_category_id, base_fare, per_km_rate, per_minute_rate, minimum_fare, waiting_charge_per_min, cancellation_charge, additional_charges) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const seedCats = db.transaction(() => {
      for (const c of categories) {
        const res = insertCat.run(c.name, c.description, c.icon_key, c.seats, 'active', c.sort);
        insertFare.run(res.lastInsertRowid, ...c.fare);
      }
    });
    seedCats();
  }

  // Seed default platform settings if missing
  const defaultSettings: Record<string, string> = {
    app_name: 'LAYTONS TAXI',
    app_logo: '',
    currency: 'CAD',
    currency_symbol: '$',
    country: 'Canada',
    map_city: 'Truro',
    map_country_iso2: 'CA',
    map_center_lat: '45.3649',
    map_center_lng: '-63.2806',
    map_default_zoom: '14',
    default_search_radius_km: '5',
    driver_request_timeout_sec: '60',
    gps_update_interval_sec: '4',
    stale_location_threshold_sec: '180',
    map_api_key: '',
    // 'streets' = raster tiles (OpenStreetMap by default, looks like a real
    // street map, needs internet), 'atlas' = fully self-hosted vector map.
    map_style: 'streets',
    map_tile_url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    map_tile_attribution: '© OpenStreetMap contributors',
    map_tile_max_zoom: '19',
    fcm_server_key: '',
    fcm_vapid_key: '',
    notifications_enabled: '1',
    sound_alerts_enabled: '1',
    otp_mode: 'sandbox',
    service_open_time: '17:00',
    service_close_time: '06:00',
  };
  const insertSetting = db.prepare('INSERT OR IGNORE INTO admin_settings (setting_key, setting_value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }
  const relocate: Array<[string, string, string]> = [
    ['currency', 'USD', 'CAD'],
    ['country', 'Qatar', 'Canada'],
    ['map_city', 'Doha', 'Truro'],
    ['map_country_iso2', 'QA', 'CA'],
    ['map_center_lat', '25.2854', '45.3649'],
    ['map_center_lng', '51.5310', '-63.2806'],
    ['map_default_zoom', '13', '14'],
  ];
  const moveSetting = db.prepare(
    `UPDATE admin_settings SET setting_value = ? WHERE setting_key = ? AND setting_value = ?`
  );
  for (const [key, from, to] of relocate) {
    moveSetting.run(to, key, from);
  }
  db.prepare(
    `UPDATE admin_settings SET setting_value = 'LAYTONS TAXI' WHERE setting_key = 'app_name' AND setting_value = 'Aidh Taxi App'`
  ).run();
  db.prepare(
    `UPDATE admin_settings SET setting_value = '60' WHERE setting_key = 'driver_request_timeout_sec' AND setting_value = '20'`
  ).run();
  db.prepare(
    `UPDATE admin_settings SET setting_value = '180' WHERE setting_key = 'stale_location_threshold_sec' AND setting_value = '90'`
  ).run();

  // Seed the first office login only when the database has none.
  // A published password is not used. The generated one is written once, for the server owner.
  const adminCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }).c;
  if (adminCount === 0) {
    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@laytonstaxi.com').trim();
    const generated = !process.env.ADMIN_PASSWORD;
    const adminPassword = process.env.ADMIN_PASSWORD || crypto.randomBytes(18).toString('base64url');
    const adminPass = hashPassword(adminPassword);
    const seedAdmin = db.transaction(() => {
      const res = db.prepare(
        "INSERT INTO users (role, full_name, mobile, email, password_hash, mobile_verified, status) VALUES ('admin', ?, ?, ?, ?, 1, 'active')"
      ).run('Platform Administrator', '+10000000000', adminEmail, adminPass);
      db.prepare("INSERT INTO admin_users (user_id, permission_level) VALUES (?, 'super_admin')").run(res.lastInsertRowid);
    });
    seedAdmin();
    if (generated) {
      const note = path.join(dataDir, 'office-login.txt');
      fs.writeFileSync(note, `email: ${adminEmail}\npassword: ${adminPassword}\n`, { mode: 0o600 });
    }
  }
}

export function getSettingsMap(): Record<string, string> {
  const rows = db.prepare('SELECT setting_key, setting_value FROM admin_settings').all() as Array<{
    setting_key: string;
    setting_value: string;
  }>;
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.setting_key] = row.setting_value;
  }
  return map;
}

export function logActivity(
  userId: number | null,
  action: string,
  entityType?: string,
  entityId?: number | null,
  details?: string,
  ipAddress?: string
): void {
  db.prepare(
    'INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(userId, action, entityType ?? null, entityId ?? null, details ?? null, ipAddress ?? null);
}

export function createNotification(params: {
  userId?: number | null;
  targetRole: 'customer' | 'driver' | 'admin' | 'all';
  title: string;
  message: string;
  type: string;
  rideId?: number | null;
}): number {
  const res = db
    .prepare(
      'INSERT INTO notifications (user_id, target_role, title, message, type, ride_id) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(params.userId ?? null, params.targetRole, params.title, params.message, params.type, params.rideId ?? null);
  return Number(res.lastInsertRowid);
}
