import { Capacitor } from '@capacitor/core';

export type DeviceFix = {
  latitude: number;
  longitude: number;
  heading: number;
  speedMps: number | null;
  accuracy: number | null;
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

async function readNative(options?: ReadOptions): Promise<DeviceFix> {
  const { Geolocation } = await import('@capacitor/geolocation');
  const perm = await Geolocation.requestPermissions();
  if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
    throw { code: 1, message: 'GPS permission denied.' } satisfies DeviceLocationError;
  }
  const pos = await Geolocation.getCurrentPosition({
    enableHighAccuracy: options?.enableHighAccuracy ?? true,
    timeout: options?.timeout ?? 20000,
    maximumAge: options?.maximumAge ?? 0,
  });
  return {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    heading: pos.coords.heading || 0,
    speedMps: pos.coords.speed,
    accuracy: pos.coords.accuracy,
  };
}

function gpsOptions(options?: ReadOptions): PositionOptions {
  return {
    enableHighAccuracy: options?.enableHighAccuracy ?? true,
    timeout: options?.timeout ?? 20000,
    maximumAge: options?.maximumAge ?? 0,
  };
}

function readWeb(options?: ReadOptions): Promise<DeviceFix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject({ code: 0, message: 'Geolocation is not supported.' } satisfies DeviceLocationError);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          heading: pos.coords.heading || 0,
          speedMps: pos.coords.speed,
          accuracy: pos.coords.accuracy,
        }),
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
  if (!Capacitor.isNativePlatform()) {
    if (!navigator.geolocation) {
      onError({ code: 0, message: 'Geolocation is not supported.' });
      return () => {};
    }
    const id = navigator.geolocation.watchPosition(
      (pos) =>
        onFix({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          heading: pos.coords.heading || 0,
          speedMps: pos.coords.speed,
          accuracy: pos.coords.accuracy,
        }),
      (err) => onError({ code: err.code, message: err.message }),
      gpsOptions(options)
    );
    return () => navigator.geolocation.clearWatch(id);
  }

  const { Geolocation } = await import('@capacitor/geolocation');
  try {
    const perm = await Geolocation.requestPermissions();
    if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
      onError({ code: 1, message: 'GPS permission denied.' });
      return () => {};
    }
  } catch (err) {
    onError(asLocationError(err));
    return () => {};
  }

  const id = await Geolocation.watchPosition(
    {
      enableHighAccuracy: options?.enableHighAccuracy ?? true,
      timeout: options?.timeout ?? 20000,
      maximumAge: options?.maximumAge ?? 0,
    },
    (pos, err) => {
      if (err) {
        onError(asLocationError(err));
        return;
      }
      if (!pos) return;
      onFix({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        heading: pos.coords.heading || 0,
        speedMps: pos.coords.speed,
        accuracy: pos.coords.accuracy,
      });
    }
  );
  return () => {
    void Geolocation.clearWatch({ id });
  };
}
