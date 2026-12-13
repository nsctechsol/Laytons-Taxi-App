import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Clock,
  Compass,
  History,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  ShieldAlert,
  Star,
  User as UserIcon,
} from 'lucide-react';
import {
  AdvancedMarker,
  AidhMap,
  AidhMapProvider,
  MapRecenterController,
  Pin,
  PlaceAutocompleteInput,
  RouteLayer,
  SelfLocationMarker,
  VehicleMarkerWithPopup,
  type LatLng,
  type MarkerDragEndEvent,
} from '../components/MapsComponents.tsx';
import { VehicleCategoryIcon } from '../components/VehicleIcons.tsx';
import { apiFetch, clearPortalSession, formatMoney, usePortalWebSocket } from '../lib/api.ts';
import { rideStatusLabel } from '../lib/rideStatus.ts';
import { formatPickupAt } from '../lib/serviceHours.ts';
import { useServiceWindow } from '../lib/useServiceWindow.ts';
import {
  distanceMeters,
  retainLiveFix,
  watchDeviceLocation,
  type DeviceFix,
  type DeviceLocationError,
} from '../lib/deviceLocation.ts';
import { insecureLocationHint } from '../lib/secureContext.ts';
import type {
  AuthUser,
  FareEstimate,
  NotificationItem,
  PlatformConfig,
  Ride,
  VehicleCategory,
} from '../types.ts';

interface CustomerPortalProps {
  user: AuthUser;
  token: string;
  config: PlatformConfig;
  onLogout: () => void;
}

type CustomerTab = 'book' | 'history' | 'notifications' | 'profile';

const PRECISE_M = 80;
const GEOCODE_MOVE_M = 20;

function gpsErrorMessage(err: DeviceLocationError): string {
  return (
    insecureLocationHint() ||
    (err.code === 0
      ? 'Geolocation is not supported by your browser. Type your pickup address.'
      : err.code === 1
        ? 'GPS permission denied. Allow location access, or type your pickup address.'
        : 'Unable to read your GPS point. Type your pickup address.')
  );
}

export const CustomerPortal: React.FC<CustomerPortalProps> = ({ user, token, config, onLogout }) => {
  const [tab, setTab] = useState<CustomerTab>('book');
  const hours = useServiceWindow(config.service_open_time, config.service_close_time);
  const [pickupAt, setPickupAt] = useState('');
  const [pickup, setPickup] = useState<LatLng | null>(null);
  const [pickupAddress, setPickupAddress] = useState('');
  const [destination, setDestination] = useState<LatLng | null>(null);
  const [destinationAddress, setDestinationAddress] = useState('');
  const [mapClickTarget, setMapClickTarget] = useState<'pickup' | 'destination'>('destination');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [selfFix, setSelfFix] = useState<DeviceFix | null>(null);
  const [followGps, setFollowGps] = useState(true);
  const [ridesReady, setRidesReady] = useState(false);
  const [chosenView, setChosenView] = useState<LatLng | null>(null);
  const pickupEditedRef = useRef(false);
  const selfFixRef = useRef<DeviceFix | null>(null);
  const lastGeocodedRef = useRef<LatLng | null>(null);
  const geocodeSeqRef = useRef(0);

  const [routeDistanceKm, setRouteDistanceKm] = useState(0);
  const [routeDurationMin, setRouteDurationMin] = useState(0);
  const [categories, setCategories] = useState<Array<VehicleCategory & { fare?: FareEstimate }>>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number>(2);
  const [rides, setRides] = useState<Ride[]>([]);
  const [activeRide, setActiveRide] = useState<Ride | null>(null);
  const [liveDriverLoc, setLiveDriverLoc] = useState<{
    lat: number;
    lng: number;
    etaMin?: number;
    distKm?: number;
  } | null>(null);

  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  // Post-trip Rating & Complaint
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingReview, setRatingReview] = useState('');
  const [ratingSubmitted, setRatingSubmitted] = useState(false);
  const [showComplaint, setShowComplaint] = useState(false);
  const [compSubject, setCompSubject] = useState('');
  const [compDesc, setCompDesc] = useState('');
  const [compSuccess, setCompSuccess] = useState<string | null>(null);

  // Notifications & Profile
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [profileName, setProfileName] = useState(user.full_name);
  const [profileEmail, setProfileEmail] = useState(user.email || '');
  const [profileCity, setProfileCity] = useState('');
  const [profileCountry, setProfileCountry] = useState('Canada');
  const [profileSaved, setProfileSaved] = useState<string | null>(null);

  const sym = config.currency_symbol || '$';
  const mapHome = { lat: config.map_center_lat, lng: config.map_center_lng };
  const mapHomeZoom = config.map_default_zoom || 13;
  const selfLocked =
    selfFix != null &&
    selfFix.accuracy != null &&
    Number.isFinite(selfFix.accuracy) &&
    selfFix.accuracy <= PRECISE_M;
  const selfPoint = selfLocked ? { lat: selfFix.latitude, lng: selfFix.longitude } : null;

  const reverseLookup = useCallback(async (lat: number, lng: number) => {
    return apiFetch<{
      formatted_address: string;
      house_number?: string;
      lat?: number;
      lng?: number;
      distance_m?: number;
      source?: string;
    }>('customer', `/api/geocode/reverse?lat=${lat}&lng=${lng}`);
  }, []);

  const reverseGeocode = useCallback(
    async (lat: number, lng: number) => {
      try {
        const res = await reverseLookup(lat, lng);
        if (res.source === 'atlas') return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        return res.formatted_address;
      } catch {
        return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      }
    },
    [reverseLookup]
  );

  const rememberPrecisePickup = useCallback(
    (fix: DeviceFix, forceGeocode: boolean) => {
      if (pickupEditedRef.current || activeRide) return;
      const accuracy = fix.accuracy;
      if (accuracy == null || !Number.isFinite(accuracy) || accuracy > PRECISE_M) return;
      const point = { lat: fix.latitude, lng: fix.longitude };
      setPickup((prev) => {
        if (prev && Math.abs(prev.lat - point.lat) < 1e-6 && Math.abs(prev.lng - point.lng) < 1e-6) return prev;
        return point;
      });
      const previous = lastGeocodedRef.current;
      if (!forceGeocode && previous && distanceMeters(previous, point) <= GEOCODE_MOVE_M) return;
      lastGeocodedRef.current = point;
      const seq = ++geocodeSeqRef.current;
      void reverseGeocode(point.lat, point.lng).then((addr) => {
        if (seq !== geocodeSeqRef.current || pickupEditedRef.current) return;
        setPickupAddress(addr);
      });
    },
    [activeRide, reverseGeocode]
  );

  const handleMyGps = useCallback(() => {
    setFollowGps(true);
    setChosenView(null);
    const fix = selfFixRef.current;
    if (fix) rememberPrecisePickup(fix, true);
  }, [rememberPrecisePickup]);

  const loadRides = useCallback(async () => {
    try {
      const res = await apiFetch<{ rides: Ride[] }>('customer', '/api/customer/rides');
      setRides(res.rides);
      const ongoing = res.rides.find((r) =>
        [
          'Searching for Driver',
          'Driver Assigned',
          'Driver Accepted',
          'Driver Arriving',
          'Driver Arrived',
          'Trip Started',
        ].includes(r.status)
      );
      if (ongoing) {
        setActiveRide(ongoing);
        if (ongoing.driver_lat && ongoing.driver_lng) {
          setLiveDriverLoc({ lat: ongoing.driver_lat, lng: ongoing.driver_lng });
        }
      } else {
        setActiveRide((prev) => {
          if (prev) {
            const updated = res.rides.find((r) => r.id === prev.id);
            return updated || null;
          }
          return null;
        });
      }
    } catch {
      // ignore load failure
    } finally {
      setRidesReady(true);
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('customer', '/api/notifications');
      setNotifications(res.notifications);
    } catch {
      // ignore
    }
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const res = await apiFetch<{ user: AuthUser; profile: { city?: string; country?: string } }>(
        'customer',
        '/api/auth/me'
      );
      setProfileName(res.user.full_name);
      setProfileEmail(res.user.email || '');
      if (res.profile) {
        setProfileCity(res.profile.city || '');
        setProfileCountry(res.profile.country || 'Canada');
      }
    } catch {
      // ignore
    }
  }, []);

  // Initial load. Keep watching GPS so a rough indoor fix can be replaced
  // by a tighter one, and the street address updates with it.
  useEffect(() => {
    void loadRides();
    void loadNotifications();
    void loadProfile();
    apiFetch<{ categories: VehicleCategory[] }>('customer', '/api/categories')
      .then((res) => {
        setCategories(res.categories);
        if (res.categories.length > 0) {
          setSelectedCategoryId((prev) =>
            res.categories.some((c) => c.id === prev) ? prev : res.categories[0].id
          );
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let stopped = false;
    let stopWatch: (() => void) | null = null;
    void watchDeviceLocation(
      (fix) => {
        const kept = retainLiveFix(selfFixRef.current, fix);
        selfFixRef.current = kept;
        setSelfFix(kept);
        if (kept && kept.accuracy != null && kept.accuracy <= PRECISE_M) setGpsError(null);
      },
      (err) => {
        const kept = selfFixRef.current;
        if (kept && kept.accuracy != null && kept.accuracy <= PRECISE_M) return;
        setGpsError(gpsErrorMessage(err));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    ).then((stop) => {
      if (stopped) stop();
      else stopWatch = stop;
    });
    return () => {
      stopped = true;
      stopWatch?.();
    };
  }, []);

  useEffect(() => {
    if (!ridesReady || !selfFix || activeRide) return;
    rememberPrecisePickup(selfFix, false);
  }, [ridesReady, selfFix, activeRide, rememberPrecisePickup]);

  // Recompute fares when route or pickup/destination changes
  useEffect(() => {
    if (!pickup || !destination) return;
    apiFetch<{
      distance_km: number;
      duration_min: number;
      estimates: Array<VehicleCategory & { fare: FareEstimate }>;
    }>('customer', '/api/fare/estimate', {
      method: 'POST',
      body: JSON.stringify({
        pickup_lat: pickup.lat,
        pickup_lng: pickup.lng,
        destination_lat: destination.lat,
        destination_lng: destination.lng,
        distance_km: routeDistanceKm > 0 ? routeDistanceKm : undefined,
        duration_min: routeDurationMin > 0 ? routeDurationMin : undefined,
      }),
    })
      .then((res) => {
        setCategories(res.estimates);
        if (routeDistanceKm === 0) setRouteDistanceKm(res.distance_km);
        if (routeDurationMin === 0) setRouteDurationMin(res.duration_min);
      })
      .catch(() => {});
  }, [pickup?.lat, pickup?.lng, destination?.lat, destination?.lng, routeDistanceKm, routeDurationMin]);

  useEffect(() => {
    if (!hours.slots.length) return;
    if (!hours.slots.some((slot) => slot.value === pickupAt)) {
      setPickupAt(hours.slots[0].value);
    }
  }, [hours.slots, pickupAt]);

  // WebSocket real-time events
  const { connected: wsConnected } = usePortalWebSocket(token, (event, payload) => {
    if (event === 'driver_location') {
      if (activeRide && Number(payload.ride_id) === activeRide.id) {
        setLiveDriverLoc({
          lat: Number(payload.latitude),
          lng: Number(payload.longitude),
          etaMin: Number(payload.eta_minutes || 0),
          distKm: Number(payload.distance_to_target_km || 0),
        });
      }
    } else if (event === 'ride_accepted' || event === 'ride_status_update') {
      void loadRides();
      void loadNotifications();
    }
  });

  // Controlled polling fallback every 4s for active ride tracking
  useEffect(() => {
    if (
      !activeRide ||
      !['Searching for Driver', 'Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived', 'Trip Started'].includes(
        activeRide.status
      )
    ) {
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch<{
          active: boolean;
          status: Ride['status'];
          driver_location: {
            latitude: number;
            longitude: number;
            distance_to_target_km: number;
            eta_minutes: number;
          } | null;
        }>('customer', `/api/rides/${activeRide.id}/tracking`);

        if (res.status !== activeRide.status) {
          await loadRides();
        }
        if (res.driver_location) {
          setLiveDriverLoc({
            lat: res.driver_location.latitude,
            lng: res.driver_location.longitude,
            distKm: res.driver_location.distance_to_target_km,
            etaMin: res.driver_location.eta_minutes,
          });
        }
      } catch {
        // ignore poll glitch
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [activeRide?.id, activeRide?.status, loadRides]);

  const handleMapClick = async (ev: { detail?: { latLng?: { lat: number; lng: number } | null } }) => {
    const ll = ev.detail?.latLng;
    if (!ll) return;
    if (activeRide && !['Trip Completed', 'Cancelled', 'No Driver Available'].includes(activeRide.status)) {
      return;
    }
    setFollowGps(false);
    setChosenView(ll);
    if (mapClickTarget === 'pickup') {
      pickupEditedRef.current = true;
      setPickup(ll);
      setPickupAddress(await reverseGeocode(ll.lat, ll.lng));
    } else {
      setDestination(ll);
      setDestinationAddress(await reverseGeocode(ll.lat, ll.lng));
    }
  };

  const handlePickupDragEnd = async (e: MarkerDragEndEvent) => {
    if (!e.latLng) return;
    const ll = { lat: e.latLng.lat(), lng: e.latLng.lng() };
    pickupEditedRef.current = true;
    setFollowGps(false);
    setChosenView(ll);
    setPickup(ll);
    const addr = await reverseGeocode(ll.lat, ll.lng);
    setPickupAddress(addr);
  };

  const handleBookRide = async () => {
    if (!pickup || !destination) {
      setBookingError('Please set both pickup and destination locations.');
      return;
    }
    if (!pickupAt) {
      setBookingError(`Choose a pickup time between ${hours.openLabel} and ${hours.closeLabel}.`);
      return;
    }
    setBookingError(null);
    setBookingBusy(true);
    setRatingSubmitted(false);
    setCompSuccess(null);
    try {
      const res = await apiFetch<{ ride: Ride }>('customer', '/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          pickup_address: pickupAddress || `${pickup.lat.toFixed(4)}, ${pickup.lng.toFixed(4)}`,
          pickup_lat: pickup.lat,
          pickup_lng: pickup.lng,
          destination_address: destinationAddress || `${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)}`,
          destination_lat: destination.lat,
          destination_lng: destination.lng,
          vehicle_category_id: selectedCategoryId,
          estimated_distance_km: routeDistanceKm,
          estimated_duration_min: routeDurationMin,
          pickup_at: pickupAt,
        }),
      });
      setActiveRide(res.ride);
      setLiveDriverLoc(null);
      await loadRides();
      await loadNotifications();
    } catch (err: unknown) {
      setBookingError(err instanceof Error ? err.message : 'Could not place booking.');
    } finally {
      setBookingBusy(false);
    }
  };

  const handleCancelRide = async (rideId: number) => {
    try {
      await apiFetch('customer', `/api/rides/${rideId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by customer' }),
      });
      await loadRides();
      await loadNotifications();
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Unable to cancel ride.');
    }
  };

  const handleUpdateActivePickup = async () => {
    if (!activeRide || !pickup) return;
    try {
      await apiFetch('customer', `/api/rides/${activeRide.id}/pickup`, {
        method: 'PUT',
        body: JSON.stringify({
          pickup_address: pickupAddress,
          pickup_lat: pickup.lat,
          pickup_lng: pickup.lng,
        }),
      });
      await loadRides();
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Failed to update pickup.');
    }
  };

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRide) return;
    try {
      await apiFetch('customer', `/api/rides/${activeRide.id}/rate`, {
        method: 'POST',
        body: JSON.stringify({ stars: ratingStars, review: ratingReview }),
      });
      setRatingSubmitted(true);
      await loadRides();
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Rating failed.');
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRide) return;
    try {
      await apiFetch('customer', `/api/rides/${activeRide.id}/complaint`, {
        method: 'POST',
        body: JSON.stringify({ subject: compSubject, description: compDesc }),
      });
      setCompSuccess('Your complaint has been logged for administrator review.');
      setCompSubject('');
      setCompDesc('');
      setShowComplaint(false);
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Failed to submit complaint.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaved(null);
    try {
      await apiFetch('customer', '/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: profileName,
          email: profileEmail,
          city: profileCity,
          country: profileCountry,
        }),
      });
      setProfileSaved('Profile details updated.');
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Profile update failed.');
    }
  };

  const selectedCategory = categories.find((c) => c.id === selectedCategoryId);
  const unreadNotifs = notifications.filter((n) => !n.is_read).length;

  const activeRouteOrigin = useMemo(() => {
    if (!activeRide) return pickup;
    if (activeRide.status === 'Trip Started') {
      return liveDriverLoc ? { lat: liveDriverLoc.lat, lng: liveDriverLoc.lng } : { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng };
    }
    if (liveDriverLoc) return { lat: liveDriverLoc.lat, lng: liveDriverLoc.lng };
    return { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng };
  }, [activeRide, pickup, liveDriverLoc]);

  const activeRouteDest = useMemo(() => {
    if (!activeRide) return destination;
    if (activeRide.status === 'Trip Started') {
      return { lat: activeRide.destination_lat, lng: activeRide.destination_lng };
    }
    if (liveDriverLoc) {
      return { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng };
    }
    return { lat: activeRide.destination_lat, lng: activeRide.destination_lng };
  }, [activeRide, destination, liveDriverLoc]);

  return (
    <div className="phone-nav-pad flex min-h-[calc(100dvh-var(--app-header))] flex-col bg-slate-50">
      {/* Sub-navigation bar */}
      <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 lg:px-6">
        <nav
          aria-label="Customer sections"
          className="grid w-full min-w-0 basis-full grid-cols-2 gap-2 overflow-x-hidden rounded-[1.75rem] bg-slate-100 p-1.5"
        >
          {[
            { id: 'book' as const, label: 'Book & Track', icon: Compass },
            { id: 'history' as const, label: 'Ride History', icon: History },
            { id: 'notifications' as const, label: `Notifications${unreadNotifs > 0 ? ` (${unreadNotifs})` : ''}`, icon: Bell },
            { id: 'profile' as const, label: 'Profile', icon: UserIcon },
          ].map((item) => {
            const Icon = item.icon;
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={selected ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className={`flex min-h-11 w-full min-w-0 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-center text-xs font-semibold leading-snug cursor-pointer ${
                  selected ? 'bg-white text-slate-900 shadow-sm' : 'bg-white/60 text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 whitespace-normal break-words">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 text-xs text-slate-600">
          <span className="hidden sm:inline font-medium text-slate-800">{user.full_name}</span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
            <span className="hidden sm:inline">{wsConnected ? 'Live Dispatch Connected' : 'Polling Mode'}</span>
            <span className="sm:hidden">{wsConnected ? 'Live' : 'Offline'}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              clearPortalSession('customer');
              void apiFetch('customer', '/api/auth/logout', { method: 'POST' }).catch(() => {});
              onLogout();
            }}
            className="inline-flex min-h-11 items-center gap-1 rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </div>

      {tab === 'book' && (
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:h-[calc(100dvh-var(--app-header)-3rem)] lg:grid-cols-[410px_1fr] lg:overflow-hidden">
          {/* Left Booking / Active Ride Panel */}
          <aside className="relative z-30 order-2 space-y-4 overflow-y-auto overflow-x-visible border-r border-slate-200 bg-white p-4 lg:order-1 lg:h-full lg:p-5">
            <div className="mx-auto h-1.5 w-12 rounded-full bg-slate-300 lg:hidden" aria-hidden="true" />
            {gpsError && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>{gpsError}</span>
              </div>
            )}

            {bookingError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 font-medium">
                {bookingError}
              </div>
            )}

            {activeRide ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div>
                    <p className="text-xs text-slate-500 font-mono-num">{activeRide.booking_code}</p>
                    <h2 className="text-lg font-bold text-slate-900">
                      {rideStatusLabel(activeRide.status, 'customer', activeRide.cancellation_reason)}
                    </h2>
                    {activeRide.status === 'Trip Started' && (
                      <p className="mt-1 text-xs text-slate-600">Your driver has picked you up. The map follows the car.</p>
                    )}
                    {activeRide.status === 'Cancelled' && activeRide.cancellation_reason && (
                      <p className="mt-1 text-xs text-slate-600">{activeRide.cancellation_reason}</p>
                    )}
                  </div>
                  {['Trip Completed', 'Cancelled', 'No Driver Available'].includes(activeRide.status) && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveRide(null);
                        setLiveDriverLoc(null);
                        setBookingError(null);
                        pickupEditedRef.current = false;
                        lastGeocodedRef.current = null;
                        setFollowGps(true);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                    >
                      New Ride
                    </button>
                  )}
                </div>

                {/* Route summary */}
                <div className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
                  <div className="flex items-start gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 mt-1 shrink-0" />
                    <div>
                      <p className="text-slate-500">Pickup</p>
                      <p className="font-medium text-slate-900">{activeRide.pickup_address}</p>
                      {activeRide.pickup_at && (
                        <p className="mt-1 font-semibold text-amber-800">
                          {formatPickupAt(activeRide.pickup_at)}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-start gap-2 pt-1 border-t border-slate-100">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-600 mt-1 shrink-0" />
                    <div>
                      <p className="text-slate-500">Destination</p>
                      <p className="font-medium text-slate-900">{activeRide.destination_address}</p>
                    </div>
                  </div>
                </div>

                {/* Assigned Driver Details */}
                {activeRide.driver_name && (
                  <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        {activeRide.driver_photo ? (
                          <img
                            src={activeRide.driver_photo}
                            alt={activeRide.driver_name}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-full object-cover border border-slate-200"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-slate-900 text-white flex items-center justify-center font-bold text-sm">
                            {activeRide.driver_name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <p className="text-sm font-bold text-slate-900">{activeRide.driver_name}</p>
                          <p className="text-xs text-slate-600">
                            {Number(activeRide.driver_rating || 5).toFixed(1)} ★ · {activeRide.category_name}
                          </p>
                        </div>
                      </div>
                      {activeRide.driver_mobile && (
                        <a
                          href={`tel:${activeRide.driver_mobile}`}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
                        >
                          <Phone className="w-3.5 h-3.5" /> Call
                        </a>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs">
                      <div>
                        <p className="text-slate-500">Vehicle</p>
                        <p className="font-semibold text-slate-900">
                          {activeRide.vehicle_color} {activeRide.vehicle_make} {activeRide.vehicle_model}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Plate Number</p>
                        <p className="font-mono-num font-bold text-slate-900">{activeRide.vehicle_plate}</p>
                      </div>
                    </div>

                    {liveDriverLoc && !['Trip Completed', 'Cancelled'].includes(activeRide.status) && (
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs">
                        <div>
                          <p className="text-slate-500">
                            {activeRide.status === 'Trip Started' ? 'To Destination' : 'Driver Distance'}
                          </p>
                          <p className="font-mono-num font-bold text-slate-900">
                            {(liveDriverLoc.distKm ?? 0).toFixed(2)} km
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Estimated Arrival</p>
                          <p className="font-mono-num font-bold text-emerald-700">
                            {liveDriverLoc.etaMin ?? 1} min
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activeRide.status === 'Searching for Driver' && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-2">
                    <p className="font-semibold flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Waiting for the office to choose your driver.
                    </p>
                    <p>You will see the driver and the live map as soon as a car is assigned.</p>
                  </div>
                )}

                {/* Active Ride Actions */}
                {['Searching for Driver', 'Driver Assigned', 'Driver Accepted', 'Driver Arriving', 'Driver Arrived'].includes(
                  activeRide.status
                ) && (
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => void handleUpdateActivePickup()}
                      className="w-full py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      Sync Current Map Pickup to Driver
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCancelRide(activeRide.id)}
                      className="w-full py-2.5 rounded-lg border border-red-300 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      Cancel Ride
                    </button>
                  </div>
                )}

                {/* Completed Receipt + Rating + Complaint */}
                {activeRide.status === 'Trip Completed' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs bg-white">
                      <h3 className="text-sm font-bold text-slate-900">Final Fare Receipt</h3>
                      <div className="flex justify-between text-slate-600">
                        <span>Distance / Duration</span>
                        <span className="font-mono-num">
                          {(activeRide.actual_distance_km ?? activeRide.estimated_distance_km).toFixed(2)} km ·{' '}
                          {Math.round(activeRide.actual_duration_min ?? activeRide.estimated_duration_min)} min
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Base Fare</span>
                        <span className="font-mono-num">{formatMoney(activeRide.base_fare, sym)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Distance Fare</span>
                        <span className="font-mono-num">{formatMoney(activeRide.distance_fare, sym)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Time Fare</span>
                        <span className="font-mono-num">{formatMoney(activeRide.time_fare, sym)}</span>
                      </div>
                      {Number(activeRide.waiting_fare || 0) > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>Waiting Charges</span>
                          <span className="font-mono-num">{formatMoney(activeRide.waiting_fare, sym)}</span>
                        </div>
                      )}
                      {Number(activeRide.additional_charges || 0) > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>Additional Charges</span>
                          <span className="font-mono-num">{formatMoney(activeRide.additional_charges, sym)}</span>
                        </div>
                      )}
                      <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold text-slate-900">
                        <span>Total Paid</span>
                        <span className="font-mono-num">{formatMoney(activeRide.final_fare ?? activeRide.total_fare, sym)}</span>
                      </div>
                    </div>

                    {!ratingSubmitted && !activeRide.my_rating ? (
                      <form onSubmit={handleSubmitRating} className="rounded-xl border border-slate-200 p-4 space-y-3">
                        <p className="text-sm font-bold text-slate-900">Rate Your Driver</p>
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setRatingStars(s)}
                              className="p-1 cursor-pointer"
                            >
                              <Star
                                className={`w-6 h-6 ${
                                  s <= ratingStars ? 'fill-amber-400 text-amber-500' : 'text-slate-300'
                                }`}
                              />
                            </button>
                          ))}
                        </div>
                        <textarea
                          rows={2}
                          value={ratingReview}
                          onChange={(e) => setRatingReview(e.target.value)}
                          placeholder="Share feedback about your trip..."
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                        <button
                          type="submit"
                          className="w-full py-2 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                        >
                          Submit Rating
                        </button>
                      </form>
                    ) : (
                      <p className="text-xs font-semibold text-emerald-700">Rating recorded. Thank you!</p>
                    )}

                    {compSuccess && <p className="text-xs font-semibold text-amber-800">{compSuccess}</p>}
                    <button
                      type="button"
                      onClick={() => setShowComplaint((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" /> Report an Issue / Complaint
                    </button>

                    {showComplaint && (
                      <form onSubmit={handleSubmitComplaint} className="rounded-lg border border-slate-200 p-3 space-y-2">
                        <input
                          type="text"
                          required
                          placeholder="Subject"
                          value={compSubject}
                          onChange={(e) => setCompSubject(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                        />
                        <textarea
                          required
                          rows={2}
                          placeholder="Describe the issue..."
                          value={compDesc}
                          onChange={(e) => setCompDesc(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          className="px-4 py-1.5 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
                        >
                          Submit Complaint
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Booking Selection Form */
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-slate-900">Book a Ride</h2>
                  <button
                    type="button"
                    onClick={handleMyGps}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    My GPS
                  </button>
                </div>

                {/* Map tap target toggle */}
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setMapClickTarget('pickup')}
                    className={`flex-1 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                      mapClickTarget === 'pickup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Tap Map: Pickup
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapClickTarget('destination')}
                    className={`flex-1 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                      mapClickTarget === 'destination' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Tap Map: Destination
                  </button>
                </div>

                {/* Pickup input */}
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">Pickup Location</label>
                  <PlaceAutocompleteInput
                    value={pickupAddress}
                    onChange={(value) => {
                      pickupEditedRef.current = true;
                      setPickupAddress(value);
                    }}
                    onPlaceSelected={(p) => {
                      pickupEditedRef.current = true;
                      setFollowGps(false);
                      setChosenView({ lat: p.lat, lng: p.lng });
                      setPickup({ lat: p.lat, lng: p.lng });
                      setPickupAddress(p.address);
                    }}
                    placeholder="Type a pickup street or place"
                    biasCenter={selfPoint || pickup || mapHome}
                  />
                  {!gpsError && (
                    <p className={`text-[11px] font-medium ${selfLocked ? 'text-sky-700' : 'text-slate-500'}`}>
                      {selfLocked ? 'You are here' : 'Finding your exact location…'}
                    </p>
                  )}
                </div>

                {/* Destination input */}
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">Pickup time</label>
                  <div className="relative">
                    <Clock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <select
                      value={pickupAt}
                      onChange={(e) => setPickupAt(e.target.value)}
                      className="w-full appearance-none rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-8 text-sm font-medium text-slate-900"
                    >
                      {hours.slots.map((slot) => (
                        <option key={slot.value} value={slot.value}>
                          {slot.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-500">
                    Night rides run from {hours.openLabel} until {hours.closeLabel} Nova Scotia time.
                    {hours.open
                      ? ' Choose now or a later time in this evening’s window.'
                      : ` Book now for tonight’s window.`}
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">Destination</label>
                  <PlaceAutocompleteInput
                    value={destinationAddress}
                    onChange={setDestinationAddress}
                    onPlaceSelected={(p) => {
                      setFollowGps(false);
                      setChosenView({ lat: p.lat, lng: p.lng });
                      setDestination({ lat: p.lat, lng: p.lng });
                      setDestinationAddress(p.address);
                    }}
                    placeholder="Type a drop-off street or place"
                    biasCenter={pickup || mapHome}
                  />
                </div>

                {/* Journey metrics */}
                {pickup && destination && (
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-center">
                    <div>
                      <p className="text-[11px] text-slate-500">Distance</p>
                      <p className="text-sm font-bold font-mono-num text-slate-900">{routeDistanceKm.toFixed(2)} km</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Est. Time</p>
                      <p className="text-sm font-bold font-mono-num text-slate-900">{routeDurationMin} min</p>
                    </div>
                  </div>
                )}

                {/* Vehicle Category Selector */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">Select Vehicle Category</label>
                  <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                    {categories.map((cat) => {
                      const active = cat.id === selectedCategoryId;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setSelectedCategoryId(cat.id)}
                          className={`w-full flex items-center justify-between gap-3 rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-slate-900 bg-slate-50'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <VehicleCategoryIcon iconKey={cat.icon_key} className="w-8 h-6 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {cat.name} · {cat.passenger_capacity} seats
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                Base {formatMoney(cat.base_fare, sym)}
                              </p>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-bold font-mono-num text-slate-900">
                              {cat.fare
                                ? formatMoney(cat.fare.total_fare, sym)
                                : formatMoney(cat.minimum_fare, sym)}
                            </p>
                            <p className="text-[10px] text-slate-500">Est. fare</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={bookingBusy || !pickup || !destination}
                  onClick={() => void handleBookRide()}
                  className="w-full min-h-12 rounded-xl bg-amber-500 py-3.5 text-base font-bold text-slate-950 shadow-sm hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {bookingBusy
                    ? 'Dispatching Ride...'
                    : selectedCategory?.fare
                      ? `Book ${selectedCategory.name} · ${formatMoney(selectedCategory.fare.total_fare, sym)}`
                      : 'Book Ride'}
                </button>
              </div>
            )}
          </aside>

          {/* Right Interactive Aidh Map */}
          <div className="sticky top-[var(--app-header)] z-10 order-1 h-[clamp(11rem,34dvh,22rem)] shrink-0 bg-slate-200 lg:static lg:order-2 lg:h-full lg:min-h-0">
            <AidhMapProvider>
              <AidhMap
                defaultCenter={mapHome}
                defaultZoom={mapHomeZoom}
                onClick={handleMapClick}
                onMove={() => setFollowGps(false)}
                className="h-full w-full min-h-[220px] lg:min-h-full"
              >
                {!activeRide && followGps && selfPoint && (
                  <MapRecenterController center={selfPoint} zoom={17} />
                )}
                {!activeRide && !followGps && chosenView && <MapRecenterController center={chosenView} />}
                {selfPoint && <SelfLocationMarker position={selfPoint} accuracyMeters={selfFix?.accuracy} />}

                {/* Pickup Marker */}
                {(activeRide ? { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng } : pickup) && (
                  <AdvancedMarker
                    position={
                      activeRide
                        ? { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng }
                        : pickup!
                    }
                    draggable={!activeRide}
                    onDragEnd={handlePickupDragEnd}
                    title="Pickup Location"
                  >
                    <Pin background="#16a34a" borderColor="#14532d" glyphColor="#ffffff" />
                  </AdvancedMarker>
                )}

                {/* Destination Marker */}
                {(activeRide ? { lat: activeRide.destination_lat, lng: activeRide.destination_lng } : destination) && (
                  <AdvancedMarker
                    position={
                      activeRide
                        ? { lat: activeRide.destination_lat, lng: activeRide.destination_lng }
                        : destination!
                    }
                    title="Destination Location"
                  >
                    <Pin background="#d97706" borderColor="#78350f" glyphColor="#ffffff" />
                  </AdvancedMarker>
                )}

                {/* Live Assigned Driver Marker */}
                {activeRide && liveDriverLoc && !['Trip Completed', 'Cancelled'].includes(activeRide.status) && (
                  <VehicleMarkerWithPopup
                    marker={{
                      id: `active-${activeRide.driver_id}`,
                      lat: liveDriverLoc.lat,
                      lng: liveDriverLoc.lng,
                      title: `${activeRide.driver_name || 'Your Driver'}`,
                      subtitle: `${activeRide.vehicle_color || ''} ${activeRide.vehicle_make || ''} ${activeRide.vehicle_model || ''}`,
                      iconKey: activeRide.icon_key,
                      isBusy: true,
                    }}
                  />
                )}

                {/* Route Polyline */}
                <RouteLayer
                  origin={activeRouteOrigin}
                  destination={activeRouteDest}
                  strokeColor={activeRide?.status === 'Trip Started' ? '#d97706' : '#0f172a'}
                  onRouteComputed={(metrics) => {
                    if (!activeRide) {
                      setRouteDistanceKm(metrics.distanceKm);
                      setRouteDurationMin(metrics.durationMin);
                    }
                  }}
                />
              </AidhMap>
            </AidhMapProvider>

            {/* Floating Map Hint */}
            <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[70%] flex-col gap-1.5">
              {!gpsError && (
                <div
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium shadow-sm backdrop-blur-sm ${
                    selfLocked
                      ? 'border-sky-200 bg-sky-50/95 text-sky-800'
                      : 'border-slate-200 bg-white/95 text-slate-600'
                  }`}
                >
                  {selfLocked ? 'You are here' : 'Finding your exact location…'}
                </div>
              )}
              {!activeRide && (
                <div className="rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-sm">
                  {mapClickTarget === 'pickup'
                    ? 'Tap the map or drag the green pin to set pickup'
                    : 'Tap the map or search to set the destination'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="max-w-5xl w-full mx-auto p-4 lg:p-8 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-slate-900">Your Ride History</h2>
            <button
              type="button"
              onClick={() => void loadRides()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Refresh
            </button>
          </div>
          {rides.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-600">
              No rides booked yet. Switch to Book & Track to request your first ride.
            </div>
          ) : (
            <>
            <div className="space-y-3 md:hidden">
              {rides.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setActiveRide(r);
                    setTab('book');
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white p-4 text-left active:bg-slate-50 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-mono-num text-sm font-semibold text-slate-900">{r.booking_code}</p>
                    <p className="font-mono-num text-sm font-bold text-slate-900">
                      {formatMoney(r.final_fare ?? r.estimated_fare, sym)}
                    </p>
                  </div>
                  <p className="mt-2 text-sm font-medium text-slate-900">{r.pickup_address}</p>
                  <p className="text-sm text-slate-500">to {r.destination_address}</p>
                  <p className="mt-2 text-xs text-slate-600">
                    {rideStatusLabel(r.status, 'customer', r.cancellation_reason)} · {r.driver_name || 'Not chosen yet'} · {r.category_name}
                    {r.pickup_at ? ` · ${formatPickupAt(r.pickup_at)}` : ''}
                  </p>
                </button>
              ))}
            </div>
            <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white md:block">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Booking</th>
                    <th className="py-3 px-4 font-semibold">Route</th>
                    <th className="py-3 px-4 font-semibold">Driver / Category</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Fare</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rides.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="font-mono-num font-semibold text-slate-900">{r.booking_code}</p>
                        <p className="text-slate-500">{r.pickup_at ? formatPickupAt(r.pickup_at) : r.created_at}</p>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <p className="truncate text-slate-900 font-medium">{r.pickup_address}</p>
                        <p className="truncate text-slate-500">→ {r.destination_address}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{r.driver_name || 'Unassigned'}</p>
                        <p className="text-slate-500">{r.category_name}</p>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800">{rideStatusLabel(r.status, 'customer', r.cancellation_reason)}</td>
                      <td className="py-3 px-4 text-right font-mono-num font-bold text-slate-900">
                        {formatMoney(r.final_fare ?? r.estimated_fare, sym)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveRide(r);
                            setTab('book');
                          }}
                          className="text-amber-700 font-semibold hover:underline cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      )}

      {tab === 'notifications' && (
        <div className="max-w-3xl w-full mx-auto p-4 lg:p-8 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-slate-900">Notifications</h2>
            <button
              type="button"
              onClick={async () => {
                await apiFetch('customer', '/api/notifications/read-all', { method: 'POST' });
                await loadNotifications();
              }}
              className="min-h-11 text-sm font-semibold text-amber-700 hover:underline cursor-pointer"
            >
              Mark all as read
            </button>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <p className="p-6 text-sm text-slate-500 text-center">No notifications yet.</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className={`p-4 ${n.is_read ? 'bg-white' : 'bg-amber-50/40'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                    <span className="text-[11px] text-slate-500 flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {n.created_at}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <div className="max-w-xl w-full mx-auto p-4 lg:p-8">
          <form onSubmit={handleSaveProfile} className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Customer Profile</h2>
            {profileSaved && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
                {profileSaved}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number</label>
              <input
                type="text"
                disabled
                value={user.mobile}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={profileEmail}
                onChange={(e) => setProfileEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Country</label>
                <input
                  type="text"
                  value={profileCountry}
                  onChange={(e) => setProfileCountry(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  value={profileCity}
                  onChange={(e) => setProfileCity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              className="min-h-12 w-full rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer sm:w-auto"
            >
              Save Profile
            </button>
          </form>
        </div>
      )}

      <nav className="ios-tabbar fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 lg:hidden">
        {[
          { id: 'book', label: 'Book', icon: Compass },
          { id: 'history', label: 'Trips', icon: History },
          { id: 'notifications', label: unreadNotifs > 0 ? `Alerts ${unreadNotifs}` : 'Alerts', icon: Bell },
          { id: 'profile', label: 'Profile', icon: UserIcon },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as CustomerTab)}
              className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                active ? 'text-amber-700' : 'text-slate-600'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
