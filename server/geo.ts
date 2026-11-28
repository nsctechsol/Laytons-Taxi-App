import { db } from './db.ts';

export function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export interface FareRule {
  vehicle_category_id: number;
  base_fare: number;
  per_km_rate: number;
  per_minute_rate: number;
  minimum_fare: number;
  waiting_charge_per_min: number;
  cancellation_charge: number;
  additional_charges: number;
}

export interface FareBreakdown {
  base_fare: number;
  distance_fare: number;
  time_fare: number;
  waiting_fare: number;
  additional_charges: number;
  subtotal: number;
  minimum_fare: number;
  minimum_fare_applied: boolean;
  total_fare: number;
  cancellation_charge: number;
}

export function calculateFare(
  categoryId: number,
  distanceKm: number,
  durationMin: number,
  waitingMin = 0,
  extraCharges = 0
): FareBreakdown | null {
  const rule = db
    .prepare('SELECT * FROM fare_settings WHERE vehicle_category_id = ?')
    .get(categoryId) as FareRule | undefined;
  if (!rule) return null;

  const baseFare = Number(rule.base_fare.toFixed(2));
  const distanceFare = Number((Math.max(0, distanceKm) * rule.per_km_rate).toFixed(2));
  const timeFare = Number((Math.max(0, durationMin) * rule.per_minute_rate).toFixed(2));
  const waitingFare = Number((Math.max(0, waitingMin) * rule.waiting_charge_per_min).toFixed(2));
  const addl = Number((rule.additional_charges + Math.max(0, extraCharges)).toFixed(2));
  const subtotal = Number((baseFare + distanceFare + timeFare + waitingFare + addl).toFixed(2));
  const minimumApplied = subtotal < rule.minimum_fare;
  const totalFare = Number(Math.max(subtotal, rule.minimum_fare).toFixed(2));

  return {
    base_fare: baseFare,
    distance_fare: distanceFare,
    time_fare: timeFare,
    waiting_fare: waitingFare,
    additional_charges: addl,
    subtotal,
    minimum_fare: rule.minimum_fare,
    minimum_fare_applied: minimumApplied,
    total_fare: totalFare,
    cancellation_charge: rule.cancellation_charge,
  };
}

export interface NearbyDriverRow {
  driver_id: number;
  user_id: number;
  full_name: string;
  profile_picture: string | null;
  average_rating: number;
  total_rides: number;
  latitude: number;
  longitude: number;
  heading: number;
  speed_kmh: number;
  location_updated_at: string;
  vehicle_id: number;
  category_id: number;
  category_name: string;
  icon_key: string;
  make: string;
  model: string;
  year: number;
  color: string;
  registration_number: string;
  passenger_seats: number;
  distance_km: number;
}

export function findEligibleNearbyDrivers(params: {
  pickupLat: number;
  pickupLng: number;
  radiusKm: number;
  categoryId?: number | null;
  staleThresholdSec: number;
}): NearbyDriverRow[] {
  const cutoffIso = new Date(Date.now() - params.staleThresholdSec * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  // Bounding-box pre-filter (~1 deg lat = 111 km) before exact Haversine
  const latDelta = params.radiusKm / 111.0;
  const lngDelta = params.radiusKm / (111.0 * Math.max(0.2, Math.cos((params.pickupLat * Math.PI) / 180)));

  const sql = `
    SELECT
      d.id as driver_id,
      u.id as user_id,
      u.full_name,
      u.profile_picture,
      d.average_rating,
      d.total_rides,
      dl.latitude,
      dl.longitude,
      dl.heading,
      dl.speed_kmh,
      dl.updated_at as location_updated_at,
      v.id as vehicle_id,
      v.category_id,
      vc.name as category_name,
      vc.icon_key,
      v.make,
      v.model,
      v.year,
      v.color,
      v.registration_number,
      v.passenger_seats
    FROM drivers d
    INNER JOIN users u ON u.id = d.user_id
    INNER JOIN driver_locations dl ON dl.driver_id = d.id
    INNER JOIN vehicles v ON v.driver_id = d.id AND v.is_primary = 1
    INNER JOIN vehicle_categories vc ON vc.id = v.category_id
    WHERE u.status = 'active'
      AND d.approval_status = 'approved'
      AND d.is_online = 1
      AND d.is_busy = 0
      AND v.approval_status = 'approved'
      AND vc.status = 'active'
      AND dl.updated_at >= ?
      AND dl.latitude BETWEEN ? AND ?
      AND dl.longitude BETWEEN ? AND ?
      ${params.categoryId ? 'AND v.category_id = ?' : ''}
  `;

  const bindArgs: Array<string | number> = [
    cutoffIso,
    params.pickupLat - latDelta,
    params.pickupLat + latDelta,
    params.pickupLng - lngDelta,
    params.pickupLng + lngDelta,
  ];
  if (params.categoryId) {
    bindArgs.push(params.categoryId);
  }

  const candidates = db.prepare(sql).all(...bindArgs) as Array<Omit<NearbyDriverRow, 'distance_km'>>;

  return candidates
    .map((c) => ({
      ...c,
      distance_km: haversineDistanceKm(params.pickupLat, params.pickupLng, c.latitude, c.longitude),
    }))
    .filter((c) => c.distance_km <= params.radiusKm)
    .sort((a, b) => a.distance_km - b.distance_km);
}

/**
 * Mark drivers whose GPS location has become stale as offline (when not in an active ride).
 */
export function pruneStaleDrivers(staleThresholdSec: number): number {
  const cutoffIso = new Date(Date.now() - staleThresholdSec * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  const res = db
    .prepare(
      `UPDATE drivers
       SET is_online = 0, updated_at = datetime('now')
       WHERE is_online = 1
         AND is_busy = 0
         AND id NOT IN (SELECT driver_id FROM driver_locations WHERE updated_at >= ?)`
    )
    .run(cutoffIso);
  return res.changes;
}
