import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import {
  rateLimit,
  requireAuth,
  signSessionToken,
  type AuthedRequest,
} from '../auth.ts';
import {
  createNotification,
  db,
  hashPassword,
  logActivity,
  uploadsDir,
  verifyPassword,
} from '../db.ts';
import { broadcastToAdmins } from '../realtime.ts';
import { normalizeMobile, sendVerificationSms, smsConfigured } from '../sms.ts';
import { phoneFromFirebaseToken } from '../firebasePhone.ts';

const router = express.Router();

const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

function makeStorage(subdir: 'profiles' | 'vehicles' | 'documents') {
  return multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, path.join(uploadsDir, subdir)),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  });
}

const uploadAny = multer({
  storage: multer.diskStorage({
    destination: (_req, file, cb) => {
      if (file.fieldname === 'profile_picture') {
        cb(null, path.join(uploadsDir, 'profiles'));
      } else if (file.fieldname === 'vehicle_photo') {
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

function hashOtp(otp: string, mobile: string): string {
  const secret = process.env.SESSION_SECRET || 'laytons-dev-otp';
  return crypto.createHmac('sha256', secret).update(`${mobile}:${otp}`).digest('hex');
}

function setAuthCookie(res: express.Response, token: string): void {
  res.cookie('aidh_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

// 1. Send OTP by text. The live site never returns the code.
router.post('/send-otp', rateLimit(8, 60_000), async (req, res) => {
  const mobile = normalizeMobile(String(req.body.mobile || ''));
  const purpose = String(req.body.purpose || 'register') as 'register' | 'login' | 'reset_password';
  if (!mobile) {
    res.status(400).json({ error: 'Enter a real mobile number, including the area code.' });
    return;
  }
  if (!['register', 'login', 'reset_password'].includes(purpose)) {
    res.status(400).json({ error: 'Invalid OTP purpose.' });
    return;
  }

  if (purpose === 'reset_password') {
    const typed = String(req.body.mobile || '').trim();
    const exists = db.prepare('SELECT id FROM users WHERE mobile = ? OR mobile = ?').get(mobile, typed);
    if (!exists) {
      res.status(404).json({ error: 'No account found with that mobile number.' });
      return;
    }
  }

  const recent = db
    .prepare(
      `SELECT id FROM otp_verifications
       WHERE mobile = ? AND created_at > datetime('now', '-30 seconds')`
    )
    .get(mobile);
  if (recent) {
    res.status(429).json({ error: 'A code was just sent. Wait 30 seconds before asking for another.' });
    return;
  }
  const hourCount = db
    .prepare(
      `SELECT COUNT(*) as c FROM otp_verifications
       WHERE mobile = ? AND created_at > datetime('now', '-1 hour')`
    )
    .get(mobile) as { c: number };
  if (hourCount.c >= 5) {
    res.status(429).json({ error: 'Too many codes were sent to this number. Try again in an hour.' });
    return;
  }

  if (!smsConfigured()) {
    res.status(503).json({
      error: 'Text verification is not connected yet. The office still needs to add the Twilio number.',
    });
    return;
  }

  const audience = String(req.body.audience || '');
  const label =
    purpose === 'reset_password'
      ? 'password reset'
      : audience === 'driver'
        ? 'driver registration'
        : 'customer registration';

  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const inserted = db
    .prepare('INSERT INTO otp_verifications (mobile, purpose, otp_hash, expires_at) VALUES (?, ?, ?, ?)')
    .run(mobile, purpose, hashOtp(code, mobile), expiresAt);

  try {
    await sendVerificationSms(mobile, code, label);
  } catch (err) {
    db.prepare('DELETE FROM otp_verifications WHERE id = ?').run(inserted.lastInsertRowid);
    const reason = err instanceof Error ? err.message : 'unknown';
    console.error('Verification text failed:', reason);
    const error =
      reason === 'OUT_OF_CREDIT'
        ? 'The Twilio account is out of credit. Add funds in the Twilio console, then try again.'
        : reason === 'TRIAL_TEMPLATE'
          ? 'This Twilio account is still a trial, so it cannot send the Layton’s Taxi code. Upgrade the account, then try again.'
          : reason === 'TRIAL_UNVERIFIED'
            ? 'This Twilio account can text only numbers you verified inside Twilio. Verify this phone, or upgrade the account, then try again.'
            : reason.startsWith('Text message was refused')
              ? `${reason} Check the Twilio logs, then try again.`
              : 'The text message could not be sent. Check the number and try again.';
    res.status(502).json({ error });
    return;
  }

  res.json({
    ok: true,
    message: 'We sent a 6-digit code by text. It expires in 5 minutes.',
    expires_in_sec: 300,
  });
});

function markPhoneVerified(mobile: string, purpose: string): void {
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO otp_verifications (mobile, purpose, otp_hash, expires_at, verified_at)
     VALUES (?, ?, ?, ?, datetime('now'))`
  ).run(mobile, purpose, crypto.randomBytes(32).toString('hex'), expiresAt);
}

// Firebase sends the code. This only records that the phone was confirmed.
router.post('/verify-firebase', rateLimit(15, 60_000), async (req, res) => {
  const purpose = String(req.body.purpose || 'register');
  const typed = normalizeMobile(String(req.body.mobile || ''));
  const idToken = String(req.body.id_token || '');
  if (!['register', 'reset_password'].includes(purpose) || !typed || !idToken) {
    res.status(400).json({ error: 'Phone number and the verification are required.' });
    return;
  }
  try {
    const confirmed = normalizeMobile(await phoneFromFirebaseToken(idToken));
    if (!confirmed || confirmed !== typed) {
      res.status(400).json({ error: 'The code was for a different phone number.' });
      return;
    }
    if (purpose === 'reset_password') {
      const exists = db.prepare('SELECT id FROM users WHERE mobile = ? OR mobile = ?').get(confirmed, String(req.body.mobile || '').trim());
      if (!exists) {
        res.status(404).json({ error: 'No account found with that mobile number.' });
        return;
      }
    }
    markPhoneVerified(confirmed, purpose);
    res.json({ ok: true, verified: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'The phone check was not accepted.' });
  }
});

// 2. Verify OTP
router.post('/verify-otp', rateLimit(15, 60_000), (req, res) => {
  const mobile = normalizeMobile(String(req.body.mobile || ''));
  const otp = String(req.body.otp || '').trim();
  const purpose = String(req.body.purpose || 'register');
  if (!mobile || !otp) {
    res.status(400).json({ error: 'Mobile number and OTP code are required.' });
    return;
  }

  const record = db
    .prepare(
      `SELECT * FROM otp_verifications
       WHERE mobile = ? AND purpose = ? AND verified_at IS NULL
       ORDER BY id DESC LIMIT 1`
    )
    .get(mobile, purpose) as
    | { id: number; otp_hash: string; expires_at: string; attempts: number }
    | undefined;

  if (!record) {
    res.status(400).json({ error: 'No pending OTP found. Please request a new code.' });
    return;
  }
  if (record.attempts >= 5) {
    res.status(429).json({ error: 'Too many invalid attempts. Request a new OTP.' });
    return;
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    res.status(400).json({ error: 'OTP has expired. Please request a new code.' });
    return;
  }

  if (hashOtp(otp, mobile) !== record.otp_hash) {
    db.prepare('UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = ?').run(record.id);
    res.status(400).json({ error: 'Incorrect OTP code.' });
    return;
  }

  db.prepare("UPDATE otp_verifications SET verified_at = datetime('now') WHERE id = ?").run(record.id);
  res.json({ ok: true, verified: true });
});

function hasVerifiedOtp(mobile: string, purpose: string): boolean {
  const row = db
    .prepare(
      `SELECT id, verified_at, expires_at FROM otp_verifications
       WHERE mobile = ? AND purpose = ? AND verified_at IS NOT NULL
       ORDER BY id DESC LIMIT 1`
    )
    .get(mobile, purpose) as { id: number; verified_at: string; expires_at: string } | undefined;
  if (!row) return false;
  // Valid within 15 minutes of verification
  return Date.now() - new Date(row.verified_at + 'Z').getTime() < 15 * 60 * 1000;
}

// 3. Customer Registration
router.post(
  '/register-customer',
  rateLimit(10, 60_000),
  uploadAny.single('profile_picture'),
  (req, res) => {
    try {
      const fullName = String(req.body.full_name || '').trim();
      const mobile = normalizeMobile(String(req.body.mobile || '')) || '';
      const email = req.body.email ? String(req.body.email).trim() : null;
      const password = String(req.body.password || '');
      const confirmPassword = String(req.body.confirm_password || '');
      const country = String(req.body.country || 'Canada').trim();
      const city = String(req.body.city || '').trim();
      const otp = req.body.otp ? String(req.body.otp).trim() : '';

      if (!fullName || !mobile || !password || !city) {
        res.status(400).json({ error: 'Full name, mobile number, password, and city are required.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }
      if (password !== confirmPassword) {
        res.status(400).json({ error: 'Passwords do not match.' });
        return;
      }

      // Allow verifying inline if otp passed directly
      if (otp && !hasVerifiedOtp(mobile, 'register')) {
        const record = db
          .prepare(
            `SELECT * FROM otp_verifications WHERE mobile = ? AND purpose = 'register' AND verified_at IS NULL ORDER BY id DESC LIMIT 1`
          )
          .get(mobile) as { id: number; otp_hash: string; expires_at: string } | undefined;
        if (!record || hashOtp(otp, mobile) !== record.otp_hash || new Date(record.expires_at).getTime() < Date.now()) {
          res.status(400).json({ error: 'Invalid or expired mobile OTP.' });
          return;
        }
        db.prepare("UPDATE otp_verifications SET verified_at = datetime('now') WHERE id = ?").run(record.id);
      } else if (!hasVerifiedOtp(mobile, 'register')) {
        res.status(400).json({ error: 'Please verify your mobile number via OTP first.' });
        return;
      }

      const existing = db.prepare('SELECT id FROM users WHERE mobile = ? OR (email IS NOT NULL AND email = ?)').get(mobile, email);
      if (existing) {
        res.status(409).json({ error: 'An account with this mobile number or email already exists.' });
        return;
      }

      const profilePicUrl = req.file ? `/uploads/profiles/${req.file.filename}` : null;
      const passwordHash = hashPassword(password);

      const created = db.transaction(() => {
        const userRes = db
          .prepare(
            `INSERT INTO users (role, full_name, mobile, email, password_hash, profile_picture, mobile_verified, status)
             VALUES ('customer', ?, ?, ?, ?, ?, 1, 'active')`
          )
          .run(fullName, mobile, email, passwordHash, profilePicUrl);
        const userId = Number(userRes.lastInsertRowid);
        const custRes = db
          .prepare('INSERT INTO customers (user_id, country, city) VALUES (?, ?, ?)')
          .run(userId, country, city);
        return { userId, customerId: Number(custRes.lastInsertRowid) };
      })();

      logActivity(created.userId, 'customer_registered', 'customer', created.customerId, fullName, req.ip);

      const token = signSessionToken({
        userId: created.userId,
        role: 'customer',
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      setAuthCookie(res, token);

      res.status(201).json({
        ok: true,
        token,
        user: {
          id: created.userId,
          role: 'customer',
          full_name: fullName,
          mobile,
          email,
          profile_picture: profilePicUrl,
          customer_id: created.customerId,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
    }
  }
);

// 4. Driver Registration (Personal + Vehicle + 4 Documents -> Pending Admin Approval)
router.post(
  '/register-driver',
  rateLimit(8, 60_000),
  uploadAny.fields([
    { name: 'profile_picture', maxCount: 1 },
    { name: 'vehicle_photo', maxCount: 1 },
    { name: 'driving_license', maxCount: 1 },
    { name: 'vehicle_registration', maxCount: 1 },
    { name: 'insurance', maxCount: 1 },
    { name: 'identity', maxCount: 1 },
  ]),
  (req, res) => {
    try {
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const fullName = String(req.body.full_name || '').trim();
      const mobile = normalizeMobile(String(req.body.mobile || '')) || '';
      const email = String(req.body.email || '').trim();
      const password = String(req.body.password || '');
      const nationality = String(req.body.nationality || '').trim();
      const city = String(req.body.city || '').trim();
      const residentialAddress = String(req.body.residential_address || '').trim();
      const otp = req.body.otp ? String(req.body.otp).trim() : '';

      const make = String(req.body.vehicle_make || '').trim();
      const model = String(req.body.vehicle_model || '').trim();
      const year = Number(req.body.vehicle_year || 0);
      const color = String(req.body.vehicle_color || '').trim();
      const registrationNumber = String(req.body.vehicle_registration_number || '').trim().toUpperCase();
      const categoryId = Number(req.body.vehicle_category_id || 0);
      const passengerSeats = Number(req.body.passenger_seats || 4);

      if (
        !fullName ||
        !mobile ||
        !email ||
        !password ||
        !nationality ||
        !city ||
        !residentialAddress ||
        !make ||
        !model ||
        !year ||
        !color ||
        !registrationNumber ||
        !categoryId
      ) {
        res.status(400).json({ error: 'All personal and vehicle information fields are required.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }

      if (
        !files.driving_license?.[0] ||
        !files.vehicle_registration?.[0] ||
        !files.insurance?.[0] ||
        !files.identity?.[0]
      ) {
        res.status(400).json({
          error: 'All 4 required documents (Driving License, Vehicle Registration, Insurance, Identity) must be uploaded.',
        });
        return;
      }

      if (otp && !hasVerifiedOtp(mobile, 'register')) {
        const record = db
          .prepare(
            `SELECT * FROM otp_verifications WHERE mobile = ? AND purpose = 'register' AND verified_at IS NULL ORDER BY id DESC LIMIT 1`
          )
          .get(mobile) as { id: number; otp_hash: string; expires_at: string } | undefined;
        if (!record || hashOtp(otp, mobile) !== record.otp_hash || new Date(record.expires_at).getTime() < Date.now()) {
          res.status(400).json({ error: 'Invalid or expired mobile OTP.' });
          return;
        }
        db.prepare("UPDATE otp_verifications SET verified_at = datetime('now') WHERE id = ?").run(record.id);
      } else if (!hasVerifiedOtp(mobile, 'register')) {
        res.status(400).json({ error: 'Please verify your mobile number via OTP first.' });
        return;
      }

      const existing = db
        .prepare('SELECT id FROM users WHERE mobile = ? OR email = ?')
        .get(mobile, email);
      if (existing) {
        res.status(409).json({ error: 'A user with this mobile number or email already exists.' });
        return;
      }
      const plateExists = db
        .prepare('SELECT id FROM vehicles WHERE registration_number = ?')
        .get(registrationNumber);
      if (plateExists) {
        res.status(409).json({ error: 'A vehicle with this registration number is already registered.' });
        return;
      }

      const profilePicUrl = files.profile_picture?.[0]
        ? `/uploads/profiles/${files.profile_picture[0].filename}`
        : null;
      const vehiclePhotoUrl = files.vehicle_photo?.[0]
        ? `/uploads/vehicles/${files.vehicle_photo[0].filename}`
        : null;
      const passwordHash = hashPassword(password);

      const created = db.transaction(() => {
        const userRes = db
          .prepare(
            `INSERT INTO users (role, full_name, mobile, email, password_hash, profile_picture, mobile_verified, status)
             VALUES ('driver', ?, ?, ?, ?, ?, 1, 'pending')`
          )
          .run(fullName, mobile, email, passwordHash, profilePicUrl);
        const userId = Number(userRes.lastInsertRowid);

        const drvRes = db
          .prepare(
            `INSERT INTO drivers (user_id, nationality, city, residential_address, approval_status, is_online, is_busy)
             VALUES (?, ?, ?, ?, 'pending', 0, 0)`
          )
          .run(userId, nationality, city, residentialAddress);
        const driverId = Number(drvRes.lastInsertRowid);

        const regDocFile = files.vehicle_registration[0];
        const vehRes = db
          .prepare(
            `INSERT INTO vehicles (driver_id, category_id, make, model, year, color, registration_number, passenger_seats, vehicle_photo, registration_doc, approval_status, is_primary)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1)`
          )
          .run(
            driverId,
            categoryId,
            make,
            model,
            year,
            color,
            registrationNumber,
            passengerSeats,
            vehiclePhotoUrl,
            regDocFile.filename
          );

        const docTypes: Array<'driving_license' | 'vehicle_registration' | 'insurance' | 'identity'> = [
          'driving_license',
          'vehicle_registration',
          'insurance',
          'identity',
        ];
        const insertDoc = db.prepare(
          `INSERT INTO driver_documents (driver_id, document_type, file_path, original_name, verification_status)
           VALUES (?, ?, ?, ?, 'pending')`
        );
        for (const dt of docTypes) {
          const f = files[dt][0];
          insertDoc.run(driverId, dt, f.filename, f.originalname);
        }

        return { userId, driverId, vehicleId: Number(vehRes.lastInsertRowid) };
      })();

      createNotification({
        targetRole: 'admin',
        title: 'New Driver Pending Approval',
        message: `${fullName} registered a ${year} ${make} ${model} (${registrationNumber}) for review.`,
        type: 'driver_registration',
      });
      broadcastToAdmins('driver_registered', {
        driver_id: created.driverId,
        full_name: fullName,
        vehicle: `${year} ${make} ${model}`,
      });
      logActivity(created.userId, 'driver_registered', 'driver', created.driverId, registrationNumber, req.ip);

      const token = signSessionToken({
        userId: created.userId,
        role: 'driver',
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      setAuthCookie(res, token);

      res.status(201).json({
        ok: true,
        token,
        message: 'Driver application submitted. Administrator approval is required before going online.',
        user: {
          id: created.userId,
          role: 'driver',
          full_name: fullName,
          mobile,
          email,
          profile_picture: profilePicUrl,
          driver_id: created.driverId,
          approval_status: 'pending',
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Driver registration failed.' });
    }
  }
);

// 5. Login (Mobile or Email + Password)
router.post('/login', rateLimit(15, 60_000), (req, res) => {
  const identifier = String(req.body.identifier || req.body.mobile || '').trim();
  const phone = identifier.includes('@') ? identifier : normalizeMobile(identifier) || identifier;
  const password = String(req.body.password || '');
  const expectedRole = req.body.role ? String(req.body.role) : null;

  if (!identifier || !password) {
    res.status(400).json({ error: 'Mobile/email and password are required.' });
    return;
  }

  const user = db
    .prepare(
      `SELECT u.*, c.id as customer_id, d.id as driver_id, d.approval_status
       FROM users u
       LEFT JOIN customers c ON c.user_id = u.id
       LEFT JOIN drivers d ON d.user_id = u.id
       WHERE u.mobile = ? OR u.mobile = ? OR lower(u.email) = lower(?)`
    )
    .get(identifier, phone, identifier) as
    | {
        id: number;
        role: 'customer' | 'driver' | 'admin';
        full_name: string;
        mobile: string;
        email: string | null;
        password_hash: string;
        profile_picture: string | null;
        status: string;
        customer_id?: number;
        driver_id?: number;
        approval_status?: string;
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  if (expectedRole && user.role !== expectedRole) {
    res.status(403).json({ error: `This account is registered as a ${user.role}, not ${expectedRole}.` });
    return;
  }
  if (user.status === 'suspended') {
    res.status(403).json({ error: 'Your account has been suspended by the administrator.' });
    return;
  }

  const token = signSessionToken({
    userId: user.id,
    role: user.role,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    stamp: user.password_hash.slice(0, 16),
  });
  setAuthCookie(res, token);
  logActivity(user.id, 'login', 'user', user.id, user.role, req.ip);

  res.json({
    ok: true,
    token,
    user: {
      id: user.id,
      role: user.role,
      full_name: user.full_name,
      mobile: user.mobile,
      email: user.email,
      profile_picture: user.profile_picture,
      status: user.status,
      customer_id: user.customer_id,
      driver_id: user.driver_id,
      approval_status: user.approval_status,
    },
  });
});

// 6. Forgot Password Reset (OTP required)
router.post('/reset-password', rateLimit(8, 60_000), (req, res) => {
  const typed = String(req.body.mobile || '').trim();
  const mobile = normalizeMobile(typed) || '';
  const newPassword = String(req.body.new_password || '');
  if (!mobile || newPassword.length < 6) {
    res.status(400).json({ error: 'Mobile and a new password (min 6 chars) are required.' });
    return;
  }
  if (!hasVerifiedOtp(mobile, 'reset_password')) {
    res.status(400).json({ error: 'Verify the code sent to your phone first.' });
    return;
  }

  const user = db.prepare('SELECT id FROM users WHERE mobile = ? OR mobile = ?').get(mobile, typed) as { id: number } | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
      hashPassword(newPassword),
      user.id
    );
  })();

  logActivity(user.id, 'password_reset', 'user', user.id, undefined, req.ip);
  res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
});

// 7. Logout
router.post('/logout', (_req, res) => {
  res.clearCookie('aidh_session', { path: '/' });
  res.json({ ok: true });
});

// 8. Current User Profile
router.get('/me', requireAuth, (req: AuthedRequest, res) => {
  const u = req.user!;
  if (u.role === 'customer') {
    const cust = db.prepare('SELECT * FROM customers WHERE user_id = ?').get(u.id);
    res.json({ user: u, profile: cust });
    return;
  }
  if (u.role === 'driver') {
    const drv = db.prepare('SELECT * FROM drivers WHERE user_id = ?').get(u.id) as { id: number } | undefined;
    const vehicle = drv
      ? db
          .prepare(
            `SELECT v.*, vc.name as category_name FROM vehicles v
             INNER JOIN vehicle_categories vc ON vc.id = v.category_id
             WHERE v.driver_id = ? ORDER BY v.is_primary DESC, v.id DESC LIMIT 1`
          )
          .get(drv.id)
      : null;
    const documents = drv
      ? db.prepare('SELECT id, document_type, file_path, original_name, verification_status, notes, updated_at FROM driver_documents WHERE driver_id = ?').all(drv.id)
      : [];
    res.json({ user: u, profile: drv, vehicle, documents });
    return;
  }
  res.json({ user: u, profile: null });
});

// 9. Update Profile
router.put('/profile', requireAuth, uploadAny.single('profile_picture'), (req: AuthedRequest, res) => {
  const u = req.user!;
  const fullName = String(req.body.full_name || u.full_name).trim();
  const email = req.body.email !== undefined ? (String(req.body.email).trim() || null) : u.email;
  const profilePic = req.file ? `/uploads/profiles/${req.file.filename}` : u.profile_picture;

  try {
    db.prepare(
      "UPDATE users SET full_name = ?, email = ?, profile_picture = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(fullName, email, profilePic, u.id);

    if (u.role === 'customer') {
      const country = String(req.body.country || 'Canada').trim();
      const city = String(req.body.city || '').trim();
      db.prepare("UPDATE customers SET country = ?, city = ?, updated_at = datetime('now') WHERE user_id = ?").run(
        country,
        city,
        u.id
      );
    } else if (u.role === 'driver') {
      const city = String(req.body.city || '').trim();
      const residentialAddress = String(req.body.residential_address || '').trim();
      if (city || residentialAddress) {
        db.prepare(
          "UPDATE drivers SET city = COALESCE(NULLIF(?, ''), city), residential_address = COALESCE(NULLIF(?, ''), residential_address), updated_at = datetime('now') WHERE user_id = ?"
        ).run(city, residentialAddress, u.id);
      }
    }

    res.json({ ok: true, full_name: fullName, email, profile_picture: profilePic });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Profile update failed.' });
  }
});

// 10. Save FCM / Push device token
router.post('/device-token', requireAuth, (req: AuthedRequest, res) => {
  const token = String(req.body.token || '').trim();
  const platform = String(req.body.platform || 'web');
  if (!token) {
    res.status(400).json({ error: 'Device token is required.' });
    return;
  }
  db.prepare(
    `INSERT INTO device_tokens (user_id, token, platform, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform, updated_at = datetime('now')`
  ).run(req.user!.id, token, platform);
  res.json({ ok: true });
});

export default router;
