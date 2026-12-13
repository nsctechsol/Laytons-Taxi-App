import { Capacitor } from '@capacitor/core';

export type DeviceFix = {
  latitude: number;
  longitude: number;
  heading: number;
  speedMps: number | null;
  accuracy: number | null;
  /** Milliseconds since epoch, from the position when the device provides one. */
  timestamp: number;
};

export type DeviceLocationError = {
  code: number;
  message: string;
};

type ReadOptions = {
  enableHighAccuracy?: boolean;
  timeout?: number;
  maximumAge?: number;
};

/** Fixes worse than this are network/IP guesses, not a street. */
const IP_GRADE_M = 1000;
/** A first reading coarser than this is not "exactly here". */
const FIRST_FIX_MAX_M = 150;
/** A person can walk while the phone stays inside this accuracy. */
const WALK_ACCURACY_M = 65;
const ACCURACY_RATIO = 1.5;
const GLITCH_JUMP_M = 300;
const GLITCH_WINDOW_MS = 2000;

type PositionLike = {
  timestamp?: number;
  coords: {
    latitude: number;
    longitude: number;
    heading?: number | null;
    speed?: number | null;
    accuracy?: number | null;
  };
};

function asLocationError(err: unknown): DeviceLocationError {
  if (typeof err === 'object' && err && 'code' in err && typeof (err as { code: unknown }).code === 'number') {
    const known = err as { code: number; message?: string };
    return { code: known.code, message: known.message || 'Unable to read device GPS.' };
  }
  if (err instanceof Error) {
    const denied = /denied|permission/i.test(err.message);
    return { code: denied ? 1 : 2, message: err.message };
  }
  return { code: 2, message: 'Unable to read device GPS.' };
}

function gpsOptions(options?: ReadOptions): Required<ReadOptions> {
  return {
    enableHighAccuracy: options?.enableHighAccuracy ?? true,
    timeout: options?.timeout ?? 20000,
    maximumAge: options?.maximumAge ?? 0,
  };
}

function toDeviceFix(pos: PositionLike): DeviceFix {
  const stamp = pos.timestamp;
  return {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    heading: pos.coords.heading || 0,
    speedMps: pos.coords.speed ?? null,
    accuracy:
      typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
    timestamp: typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : Date.now(),
  };
}

function usableAccuracy(accuracy: number | null): number | null {
  if (accuracy == null || !Number.isFinite(accuracy) || accuracy < 0) return null;
  return accuracy;
}

export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earth = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * earth * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/**
 * Keep the fix we should treat as the person standing here.
 * A coarse network reading must not win over a later GPS lock, a short
 * walk still moves the dot, and a one-second teleport with worse accuracy is dropped.
 */
export function retainLiveFix(previous: DeviceFix | null, next: DeviceFix): DeviceFix | null {
  if (!Number.isFinite(next.latitude) || !Number.isFinite(next.longitude)) return previous;
  const nextAcc = usableAccuracy(next.accuracy);
  if (nextAcc == null) return previous;
  if (nextAcc > IP_GRADE_M) return previous;

  const candidate: DeviceFix = { ...next, accuracy: nextAcc };
  if (!previous || !Number.isFinite(previous.latitude) || !Number.isFinite(previous.longitude)) {
    return nextAcc > FIRST_FIX_MAX_M ? null : candidate;
  }

  const prevAcc = usableAccuracy(previous.accuracy);
  const jumpM = distanceMeters(
    { lat: previous.latitude, lng: previous.longitude },
    { lat: next.latitude, lng: next.longitude }
  );
  const dt = Math.abs(candidate.timestamp - previous.timestamp);
  const worse = prevAcc != null && nextAcc > prevAcc;
  if (jumpM > GLITCH_JUMP_M && dt < GLITCH_WINDOW_MS && worse) return previous;

  if (prevAcc == null || nextAcc < prevAcc) return candidate;
  if (nextAcc <= prevAcc * ACCURACY_RATIO && nextAcc <= WALK_ACCURACY_M) return candidate;
  return previous;
}

async function requestPrecisePermission(): Promise<void> {
  const { Geolocation } = await import('@capacitor/geolocation');
  // `location` is the fine-location alias (ACCESS_FINE_LOCATION), not coarse-only.
  const perm = await Geolocation.requestPermissions({ permissions: ['location'] });
  if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
    throw { code: 1, message: 'GPS permission denied.' } satisfies DeviceLocationError;
  }
}

async function readNative(options?: ReadOptions): Promise<DeviceFix> {
  const { Geolocation } = await import('@capacitor/geolocation');
  await requestPrecisePermission();
  const pos = await Geolocation.getCurrentPosition(gpsOptions(options));
  return toDeviceFix(pos);
}

function readWeb(options?: ReadOptions): Promise<DeviceFix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject({ code: 0, message: 'Geolocation is not supported.' } satisfies DeviceLocationError);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(toDeviceFix(pos)),
      (err) => reject({ code: err.code, message: err.message } satisfies DeviceLocationError),
      gpsOptions(options)
    );
  });
}

export function readDeviceLocation(options?: ReadOptions): Promise<DeviceFix> {
  if (Capacitor.isNativePlatform()) {
    return readNative(options).catch((err: unknown) => {
      throw asLocationError(err);
    });
  }
  return readWeb(options);
}

export async function watchDeviceLocation(
  onFix: (fix: DeviceFix) => void,
  onError: (err: DeviceLocationError) => void,
  options?: ReadOptions
): Promise<() => void> {
  const watchOptions = gpsOptions(options);
  if (!Capacitor.isNativePlatform()) {
    if (!navigator.geolocation) {
      onError({ code: 0, message: 'Geolocation is not supported.' });
      return () => {};
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => onFix(toDeviceFix(pos)),
      (err) => onError({ code: err.code, message: err.message }),
      watchOptions
    );
    return () => navigator.geolocation.clearWatch(id);
  }

  const { Geolocation } = await import('@capacitor/geolocation');
  try {
    await requestPrecisePermission();
  } catch (err) {
    onError(asLocationError(err));
    return () => {};
  }

  const id = await Geolocation.watchPosition(watchOptions, (pos, err) => {
    if (err) {
      onError(asLocationError(err));
      return;
    }
    if (!pos) return;
    onFix(toDeviceFix(pos));
  });
  return () => {
    void Geolocation.clearWatch({ id });
  };
}
