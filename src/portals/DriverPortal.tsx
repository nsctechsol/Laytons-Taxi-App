import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Car,
  CheckCircle2,
  Clock,
  DollarSign,
  FileText,
  History,
  Home,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  Power,
  Server,
  Star,
  User as UserIcon,
} from 'lucide-react';
import {
  AdvancedMarker,
  AidhMap,
  AidhMapProvider,
  MapRecenterController,
  Pin,
  RouteLayer,
  VehicleMarkerWithPopup,
  type LatLng,
} from '../components/MapsComponents.tsx';
import {
  apiFetch,
  clearPortalSession,
  formatMoney,
  playRideAlertSound,
  usePortalWebSocket,
} from '../lib/api.ts';
import { rideStatusLabel } from '../lib/rideStatus.ts';
import { formatPickupAt } from '../lib/serviceHours.ts';
import { useServiceWindow } from '../lib/useServiceWindow.ts';
import { NightClosed } from '../app/NightClosed.tsx';
import { FareReceiptCard } from '../components/FareReceiptCard.tsx';
import { readDeviceLocation, watchDeviceLocation } from '../lib/deviceLocation.ts';
import { insecureLocationHint } from '../lib/secureContext.ts';
import type {
  AuthUser,
  IncomingRequest,
  NotificationItem,
  PlatformConfig,
  Ride,
  VehicleCategory,
} from '../types.ts';

function finitePoint(lat: unknown, lng: unknown): LatLng | null {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  return { lat: la, lng: ln };
}

/** Route from the taxi to the drop-off. Mounted only while the customer is in the car. */
function ActiveRideRouteMap({
  origin,
  destination,
  subtitle,
  iconKey,
}: {
  origin: LatLng;
  destination: LatLng;
  subtitle?: string;
  iconKey?: string;
}) {
  return (
    <div className="px-4 pt-3 lg:px-6">
      <div
        className="h-[clamp(240px,36dvh,320px)] overflow-hidden rounded-xl border border-slate-200 bg-slate-200 lg:h-[420px]"
        aria-label="Active ride route"
        data-active-route="true"
      >
        <AidhMapProvider>
          <AidhMap
            defaultCenter={origin}
            defaultZoom={14}
            className="h-full w-full min-h-[240px] lg:min-h-[420px]"
          >
            <VehicleMarkerWithPopup
              marker={{
                id: 'active-ride-driver',
                lat: origin.lat,
                lng: origin.lng,
                title: 'Your taxi',
                subtitle,
                iconKey: iconKey || 'sedan',
                isBusy: true,
              }}
            />
            <AdvancedMarker position={destination} title="Destination">
              <Pin background="#d97706" borderColor="#78350f" glyphColor="#ffffff" />
            </AdvancedMarker>
            <RouteLayer origin={origin} destination={destination} strokeColor="#d97706" />
          </AidhMap>
        </AidhMapProvider>
      </div>
    </div>
  );
}

interface DriverPortalProps {
  user: AuthUser;
  token: string;
  config: PlatformConfig;
  onLogout: () => void;
  /** Only passed by the packaged Android app, where the server address is editable. */
  onChangeServer?: () => void;
}

type DriverTab = 'home' | 'ride' | 'history' | 'vehicle' | 'documents' | 'ratings' | 'notifications' | 'profile';

interface DriverDashboardData {
  driver: {
    id: number;
    approval_status: 'pending' | 'approved' | 'rejected' | 'suspended';
    is_online: number;
    is_busy: number;
    average_rating: number;
    total_rides: number;
    total_earnings: number;
    nationality: string;
    city: string;
    residential_address: string;
    rejection_reason?: string | null;
    full_name: string;
    mobile: string;
    email: string;
  };
  vehicle: {
    id: number;
    category_id: number;
    category_name: string;
    make: string;
    model: string;
    year: number;
    color: string;
    registration_number: string;
    passenger_seats: number;
    vehicle_photo?: string | null;
    icon_key?: string;
    approval_status: string;
  } | null;
  documents: Array<{
    id: number;
    document_type: string;
    file_path: string;
    original_name: string;
    verification_status: string;
    notes?: string | null;
    updated_at: string;
  }>;
  location: { latitude: number; longitude: number; updated_at: string } | null;
  today_stats: { today_rides: number; today_earnings: number };
  active_ride: Ride | null;
  incoming_requests: IncomingRequest[];
}

export const DriverPortal: React.FC<DriverPortalProps> = ({ user, token, config, onLogout, onChangeServer }) => {
  const [tab, setTab] = useState<DriverTab>('home');
  const hours = useServiceWindow(config.service_open_time, config.service_close_time);
  const [dash, setDash] = useState<DriverDashboardData | null>(null);
  const [incoming, setIncoming] = useState<IncomingRequest[]>([]);
  const [nowMs, setNowMs] = useState(Date.now());
  const [gpsPos, setGpsPos] = useState<LatLng | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [rides, setRides] = useState<Ride[]>([]);
  const [earnings, setEarnings] = useState<{ today: number; weekly: number; monthly: number; lifetime: number }>({
    today: 0,
    weekly: 0,
    monthly: 0,
    lifetime: 0,
  });
  const [ratings, setRatings] = useState<Array<{ id: number; booking_code: string; rater_name: string; stars: number; review: string; created_at: string }>>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [categories, setCategories] = useState<VehicleCategory[]>([]);

  // Trip completion extras
  const [waitingMin, setWaitingMin] = useState('0');
  const [extraCharges, setExtraCharges] = useState('0');
  const [rateRideId, setRateRideId] = useState<number | null>(null);
  const [justFinished, setJustFinished] = useState<Ride | null>(null);
  const [custStars, setCustStars] = useState(5);
  const [custReview, setCustReview] = useState('');

  // Vehicle form
  const [vehMake, setVehMake] = useState('');
  const [vehModel, setVehModel] = useState('');
  const [vehYear, setVehYear] = useState('2023');
  const [vehColor, setVehColor] = useState('');
  const [vehPlate, setVehPlate] = useState('');
  const [vehCatId, setVehCatId] = useState('1');
  const [vehSeats, setVehSeats] = useState('4');
  const [vehPhotoFile, setVehPhotoFile] = useState<File | null>(null);

  // Profile form
  const [profName, setProfName] = useState(user.full_name);
  const [profEmail, setProfEmail] = useState(user.email || '');
  const [profCity, setProfCity] = useState('');
  const [profAddress, setProfAddress] = useState('');

  const sym = config.currency_symbol || '$';
  const mapHome = { lat: config.map_center_lat, lng: config.map_center_lng };
  const mapHomeZoom = config.map_default_zoom || 13;
  const lastSentGpsRef = useRef<number>(0);
  const formsInitializedRef = useRef<boolean>(false);

  const normalizeIncoming = (req: IncomingRequest): IncomingRequest => {
    const serverRemaining =
      typeof req.remaining_sec === 'number'
        ? req.remaining_sec
        : Math.max(1, Math.ceil((new Date(req.expires_at).getTime() - Date.now()) / 1000));
    return {
      ...req,
      client_deadline_ms: Date.now() + serverRemaining * 1000,
    };
  };

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiFetch<DriverDashboardData>('driver', '/api/driver/dashboard');
      setDash(res);
      setNowMs(Date.now());
      setIncoming((res.incoming_requests || []).map(normalizeIncoming));
      if (res.location && !gpsPos) {
        setGpsPos({ lat: res.location.latitude, lng: res.location.longitude });
      }
      if (!formsInitializedRef.current) {
        formsInitializedRef.current = true;
        if (res.vehicle) {
          setVehMake(res.vehicle.make);
          setVehModel(res.vehicle.model);
          setVehYear(String(res.vehicle.year));
          setVehColor(res.vehicle.color);
          setVehPlate(res.vehicle.registration_number);
          setVehCatId(String(res.vehicle.category_id));
          setVehSeats(String(res.vehicle.passenger_seats));
        }
        if (res.driver) {
          setProfName(res.driver.full_name);
          setProfEmail(res.driver.email || '');
          setProfCity(res.driver.city || '');
          setProfAddress(res.driver.residential_address || '');
        }
      }
    } catch {
      // ignore
    }
  }, [gpsPos]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiFetch<{
        rides: Ride[];
        earnings: { today: number; weekly: number; monthly: number; lifetime: number };
      }>('driver', '/api/driver/rides');
      setRides(res.rides);
      setEarnings(res.earnings);
    } catch {
      // ignore
    }
  }, []);

  const loadRatings = useCallback(async () => {
    try {
      const res = await apiFetch<{
        ratings: Array<{ id: number; booking_code: string; rater_name: string; stars: number; review: string; created_at: string }>;
      }>('driver', '/api/driver/ratings');
      setRatings(res.ratings);
    } catch {
      // ignore
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('driver', '/api/notifications');
      setNotifications(res.notifications);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    void loadHistory();
    void loadRatings();
    void loadNotifications();
    apiFetch<{ categories: VehicleCategory[] }>('driver', '/api/categories')
      .then((r) => setCategories(r.categories))
      .catch(() => {});
  }, []);

  // Poll dashboard & notifications while driver is online so missed WS frames never hide requests
  useEffect(() => {
    if (!dash?.driver.is_online) return;
    const poll = window.setInterval(() => {
      void loadDashboard();
      void loadNotifications();
    }, 4000);
    const onFocus = () => {
      void loadDashboard();
      void loadNotifications();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(poll);
      window.removeEventListener('focus', onFocus);
    };
  }, [dash?.driver.is_online, loadDashboard, loadNotifications]);

  // Clock-skew-immune countdown tick for incoming requests
  useEffect(() => {
    if (incoming.length === 0) return;
    const t = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setIncoming((prev) =>
        prev.filter((req) => (req.client_deadline_ms ?? new Date(req.expires_at).getTime()) > now)
      );
    }, 500);
    return () => clearInterval(t);
  }, [incoming.length]);

  const { connected: wsConnected, sendMessage } = usePortalWebSocket(token, (event, payload) => {
    if (event === 'ride_request') {
      const req = normalizeIncoming(payload as unknown as IncomingRequest);
      setNowMs(Date.now());
      setActionNotice(null);
      setIncoming((prev) => {
        if (prev.some((p) => p.request_id === req.request_id)) return prev;
        return [req, ...prev];
      });
      if (config.sound_alerts_enabled) {
        playRideAlertSound();
      }
      void loadNotifications();
    } else if (event === 'ride_request_expired') {
      const reqId = Number(payload.request_id);
      setIncoming((prev) => prev.filter((p) => p.request_id !== reqId));
      setActionNotice('Incoming ride request expired before acceptance.');
      void loadNotifications();
    } else if (event === 'ride_assigned') {
      setTab('ride');
      if (config.sound_alerts_enabled) playRideAlertSound();
      void loadDashboard();
      void loadNotifications();
    } else if (event === 'pickup_updated' || event === 'ride_status_update' || event === 'account_status') {
      void loadDashboard();
      void loadNotifications();
    }
  });

  const pushDriverLocation = useCallback(
    async (lat: number, lng: number, heading = 0, speedKmh = 0, accuracy = 10) => {
      setGpsPos({ lat, lng });
      setGpsAccuracy(accuracy);
      const sentViaWs = sendMessage('location_update', {
        latitude: lat,
        longitude: lng,
        heading,
        speed_kmh: speedKmh,
        accuracy_meters: accuracy,
      });
      if (!sentViaWs) {
        try {
          await apiFetch('driver', '/api/driver/location', {
            method: 'POST',
            body: JSON.stringify({
              latitude: lat,
              longitude: lng,
              heading,
              speed_kmh: speedKmh,
              accuracy_meters: accuracy,
            }),
          });
        } catch {
          // ignore if not yet approved
        }
      }
    },
    [sendMessage]
  );

  // GPS watch while the driver is online or on an active ride.
  // Native iOS and Android use the Capacitor geolocation plugin.
  useEffect(() => {
    const shouldWatch = Boolean(dash?.driver.is_online || dash?.active_ride);
    if (!shouldWatch) return;

    const intervalMs = Math.max(3000, (config.gps_update_interval_sec || 4) * 1000);
    let stopped = false;
    let stopWatch: (() => void) | null = null;
    void watchDeviceLocation(
      (fix) => {
        setGpsError(null);
        const now = Date.now();
        if (now - lastSentGpsRef.current >= intervalMs - 400) {
          lastSentGpsRef.current = now;
          const speedKmh = fix.speedMps ? Number((fix.speedMps * 3.6).toFixed(1)) : 0;
          void pushDriverLocation(fix.latitude, fix.longitude, fix.heading, speedKmh, fix.accuracy || 10);
        }
      },
      (err) => {
        const hint = insecureLocationHint();
        setGpsError(
          hint ||
            (err.code === 1
              ? 'GPS permission denied. Enable location services to broadcast your position.'
              : 'Unable to read device GPS.')
        );
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    ).then((stop) => {
      if (stopped) stop();
      else stopWatch = stop;
    });

    // Heartbeat refresh so location does not become stale while stationary
    const heartbeat = window.setInterval(() => {
      if (gpsPos && Date.now() - lastSentGpsRef.current >= intervalMs) {
        lastSentGpsRef.current = Date.now();
        void pushDriverLocation(gpsPos.lat, gpsPos.lng);
      }
    }, intervalMs);

    return () => {
      stopped = true;
      stopWatch?.();
      clearInterval(heartbeat);
    };
  }, [dash?.driver.is_online, dash?.active_ride, config.gps_update_interval_sec, pushDriverLocation, gpsPos]);

  const handleToggleOnline = async () => {
    if (!dash) return;
    setActionError(null);
    const nextOnline = !dash.driver.is_online;

    if (nextOnline && !gpsPos) {
      try {
        const fix = await readDeviceLocation({ enableHighAccuracy: true, timeout: 8000 });
        setGpsPos({ lat: fix.latitude, lng: fix.longitude });
        await apiFetch('driver', '/api/driver/availability', {
          method: 'POST',
          body: JSON.stringify({ is_online: true, latitude: fix.latitude, longitude: fix.longitude }),
        });
        await loadDashboard();
      } catch (err) {
        const denied = typeof err === 'object' && err !== null && 'code' in err && (err as { code: number }).code === 1;
        setActionError(
          insecureLocationHint() ||
            (denied || !(err instanceof Error)
              ? 'Allow GPS location permission (or set your current coordinates on the map) before going online.'
              : err.message)
        );
      }
      return;
    }

    try {
      await apiFetch('driver', '/api/driver/availability', {
        method: 'POST',
        body: JSON.stringify({
          is_online: nextOnline,
          ...(gpsPos ? { latitude: gpsPos.lat, longitude: gpsPos.lng } : {}),
        }),
      });
      await loadDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update availability.');
    }
  };

  const handleAcceptRequest = async (reqId: number) => {
    setActionError(null);
    try {
      await apiFetch('driver', `/api/driver/requests/${reqId}/accept`, { method: 'POST' });
      setIncoming((prev) => prev.filter((r) => r.request_id !== reqId));
      await loadDashboard();
      setTab('ride');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to accept request.');
      setIncoming((prev) => prev.filter((r) => r.request_id !== reqId));
    }
  };

  const handleRejectRequest = async (reqId: number) => {
    try {
      await apiFetch('driver', `/api/driver/requests/${reqId}/reject`, { method: 'POST' });
      setIncoming((prev) => prev.filter((r) => r.request_id !== reqId));
    } catch {
      setIncoming((prev) => prev.filter((r) => r.request_id !== reqId));
    }
  };

  const reportRideOutcome = async (rideId: number, outcome: 'noshow' | 'customer_canceled') => {
    setActionError(null);
    try {
      await apiFetch('driver', `/api/rides/${rideId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ outcome }),
      });
      await loadDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update this ride.');
    }
  };

  const handleRideStatus = async (rideId: number, status: string) => {
    setActionError(null);
    try {
      const result = await apiFetch<{ receipt?: Ride | null }>('driver', `/api/driver/rides/${rideId}/status`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          waiting_minutes: Number(waitingMin || 0),
          additional_charges: Number(extraCharges || 0),
        }),
      });
      if (status === 'Trip Completed') {
        if (result.receipt) setJustFinished(result.receipt);
        setRateRideId(rideId);
        setTab('ride');
        setWaitingMin('0');
        setExtraCharges('0');
        await loadHistory();
      }
      await loadDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update ride status.');
    }
  };

  const handleRateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rateRideId) return;
    try {
      await apiFetch('driver', `/api/rides/${rateRideId}/rate`, {
        method: 'POST',
        body: JSON.stringify({ stars: custStars, review: custReview }),
      });
      setRateRideId(null);
      setCustReview('');
      setActionNotice('Customer rating saved.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rating failed.');
    }
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionNotice(null);
    try {
      const fd = new FormData();
      fd.append('make', vehMake);
      fd.append('model', vehModel);
      fd.append('year', vehYear);
      fd.append('color', vehColor);
      fd.append('registration_number', vehPlate);
      fd.append('category_id', vehCatId);
      fd.append('passenger_seats', vehSeats);
      if (vehPhotoFile) fd.append('vehicle_photo', vehPhotoFile);
      const res = await apiFetch<{ message: string }>('driver', '/api/driver/vehicle', {
        method: 'PUT',
        body: fd,
      });
      setActionNotice(res.message);
      await loadDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update vehicle.');
    }
  };

  const handleUploadDoc = async (docType: string, file: File) => {
    setActionError(null);
    setActionNotice(null);
    try {
      const fd = new FormData();
      fd.append('document_type', docType);
      fd.append('file', file);
      const res = await apiFetch<{ message: string }>('driver', '/api/driver/documents', {
        method: 'POST',
        body: fd,
      });
      setActionNotice(res.message);
      await loadDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionNotice(null);
    try {
      await apiFetch('driver', '/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: profName,
          email: profEmail,
          city: profCity,
          residential_address: profAddress,
        }),
      });
      setActionNotice('Driver profile updated.');
      await loadDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save profile.');
    }
  };

  const unreadNotifs = notifications.filter((n) => !n.is_read).length;
  const activeRide = dash?.active_ride || null;
  const latestCompleted = rides.find((ride) => ride.status === 'Trip Completed') || null;
  const receiptRide = !activeRide ? justFinished || latestCompleted : null;
  const storedDriverPoint =
    finitePoint(dash?.location?.latitude, dash?.location?.longitude) ??
    finitePoint(activeRide?.driver_lat, activeRide?.driver_lng);
  const routeOrigin = gpsPos ?? storedDriverPoint;
  const routeDestination =
    activeRide?.status === 'Trip Started' ? finitePoint(activeRide.destination_lat, activeRide.destination_lng) : null;
  const vehicleLabel = dash?.vehicle
    ? `${dash.vehicle.color} ${dash.vehicle.make} ${dash.vehicle.model}`.replace(/\s+/g, ' ').trim()
    : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50">
      {/* Map and ride details scroll here. The phone tab bar is a sibling below, not part of this column. */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-[var(--phone-nav)] lg:pb-8">
      {/* Name and sign-out sit under the site header and above the section buttons. */}
      <div className="border-b border-slate-200 bg-white px-4 py-2.5 lg:px-6">
        <div data-driver-identity="true" className="flex w-full items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold text-slate-900">{user.full_name}</span>
            <span className="shrink-0 text-slate-400">·</span>
            <span className="inline-flex shrink-0 items-center gap-1 text-slate-600">
              <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
              {wsConnected ? 'Dispatch Live' : 'Reconnecting'}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('notifications')}
              className="inline-flex min-h-11 items-center gap-1 rounded-md border border-slate-200 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer lg:hidden"
            >
              <Bell className="w-3.5 h-3.5" />
              {unreadNotifs > 0 ? unreadNotifs : 'Alerts'}
            </button>
            {onChangeServer && (
              <button
                type="button"
                onClick={onChangeServer}
                className="inline-flex min-h-11 items-center gap-1 rounded-md border border-slate-200 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                title="Change the Laytons Taxi server this app connects to"
              >
                <Server className="w-3.5 h-3.5" /> Server
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                clearPortalSession('driver');
                void apiFetch('driver', '/api/auth/logout', { method: 'POST' }).catch(() => {});
                onLogout();
              }}
              className="inline-flex min-h-11 items-center gap-1 rounded-md border border-slate-200 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
        <nav
          aria-label="Driver sections"
          className="mt-2.5 grid w-full min-w-0 grid-cols-2 gap-2 overflow-x-hidden rounded-[1.75rem] bg-slate-100 p-1.5"
        >
          {[
            { id: 'home' as const, label: 'Home & Availability', icon: Home },
            { id: 'ride' as const, label: activeRide ? 'Current Ride (Active)' : 'Current Ride', icon: Navigation },
            { id: 'history' as const, label: 'History & Earnings', icon: History },
            { id: 'vehicle' as const, label: 'Vehicle', icon: Car },
            { id: 'documents' as const, label: 'Documents', icon: FileText },
            { id: 'ratings' as const, label: 'Ratings', icon: Star },
            { id: 'notifications' as const, label: `Alerts${unreadNotifs ? ` (${unreadNotifs})` : ''}`, icon: Bell },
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
      </div>

      {routeOrigin && routeDestination && activeRide?.status === 'Trip Started' && (
        <ActiveRideRouteMap
          key={activeRide.id}
          origin={routeOrigin}
          destination={routeDestination}
          subtitle={vehicleLabel}
          iconKey={dash?.vehicle?.icon_key || activeRide.icon_key}
        />
      )}

      {tab === 'ride' && receiptRide && (
        <div className="mx-auto max-w-xl px-4 pt-4">
          <FareReceiptCard ride={receiptRide} symbol={sym} />
        </div>
      )}

      {/* Approval Status Gate Banner */}
      {dash && dash.driver.approval_status !== 'approved' && (
        <div className="max-w-5xl mx-auto px-4 mt-4">
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1">
              <p className="font-bold text-sm">
                Account Status: {dash.driver.approval_status.toUpperCase()}
              </p>
              <p>
                {dash.driver.approval_status === 'pending'
                  ? 'Your driver profile, vehicle details, and documents are awaiting administrator verification. You cannot go online or accept rides until approved.'
                  : dash.driver.rejection_reason || 'Please check your documents or contact the administrator.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Incoming Ride Requests Overlay / Priority Card */}
      {incoming.length > 0 && (
        <div className="max-w-3xl mx-auto px-4 mt-4 space-y-3">
          {incoming.map((req) => {
            const deadline = req.client_deadline_ms ?? new Date(req.expires_at).getTime();
            const remainingSec = Math.max(0, Math.ceil((deadline - nowMs) / 1000));
            const pct = Math.min(100, Math.round((remainingSec / (req.timeout_sec || 60)) * 100));
            return (
              <div
                key={req.request_id}
                className="rounded-xl border-2 border-amber-500 bg-white p-5 shadow-lg space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold text-amber-700">INCOMING RIDE REQUEST</p>
                    <h3 className="text-lg font-bold text-slate-900">
                      {req.customer_first_name} · {req.category_name}
                    </h3>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-bold font-mono-num text-slate-900">
                      {formatMoney(req.estimated_fare, sym)}
                    </p>
                    <p className="text-xs font-mono-num text-amber-700 font-semibold">
                      Expires in {remainingSec}s
                    </p>
                  </div>
                </div>

                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 rounded-lg p-3 border border-slate-200">
                  <div>
                    <p className="text-slate-500">Pickup ({req.distance_to_pickup_km} km away)</p>
                    <p className="font-semibold text-slate-900">{req.pickup_address}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">
                      Destination ({req.estimated_distance_km} km · ~{req.estimated_duration_min} min)
                    </p>
                    <p className="font-semibold text-slate-900">{req.destination_address}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => void handleRejectRequest(req.request_id)}
                    className="py-3.5 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Reject Ride
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAcceptRequest(req.request_id)}
                    className="py-3.5 rounded-xl bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-500 shadow-sm cursor-pointer"
                  >
                    Accept Ride
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(actionError || actionNotice || gpsError) && (
        <div className="max-w-5xl mx-auto px-4 mt-4 space-y-2">
          {actionError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
              {actionError}
            </div>
          )}
          {actionNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
              {actionNotice}
            </div>
          )}
          {gpsError && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
              {gpsError}
            </div>
          )}
        </div>
      )}

      {/* Post-Trip Customer Rating Modal */}
      {rateRideId && (
        <div className="max-w-xl mx-auto px-4 mt-4">
          <form onSubmit={handleRateCustomer} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 shadow-sm">
            <h3 className="text-base font-bold text-slate-900">Rate Passenger</h3>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((s) => (
                <button key={s} type="button" onClick={() => setCustStars(s)} className="p-1 cursor-pointer">
                  <Star className={`w-6 h-6 ${s <= custStars ? 'fill-amber-400 text-amber-500' : 'text-slate-300'}`} />
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={custReview}
              onChange={(e) => setCustReview(e.target.value)}
              placeholder="Optional feedback about the passenger..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-semibold text-white cursor-pointer"
              >
                Submit Rating
              </button>
              <button
                type="button"
                onClick={() => setRateRideId(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Skip
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="max-w-6xl mx-auto px-4 lg:px-6 mt-5">
        {tab === 'home' && !hours.open && !activeRide && (
          <NightClosed openLabel={hours.openLabel} closeLabel={hours.closeLabel} nowLabel={hours.nowLabel} />
        )}

        {tab === 'home' && dash && (hours.open || activeRide) && (
          <div className="space-y-6">
            {/* Large Availability Card + Today KPIs */}
            <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6">
              <div className="bg-white rounded-xl border border-slate-200 p-6 flex flex-col justify-between space-y-5">
                <div>
                  <p className="text-xs font-medium text-slate-500">Duty Status</p>
                  <h2 className="text-2xl font-bold text-slate-900 mt-1">
                    {dash.driver.is_online ? 'Online & Receiving Rides' : 'Offline'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    {dash.driver.is_online
                      ? 'Your live GPS is shared with the dispatch engine for nearby bookings.'
                      : 'Toggle ON to share your GPS location and accept nearby requests.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleToggleOnline()}
                  disabled={dash.driver.approval_status !== 'approved'}
                  className={`w-full py-4 rounded-xl text-base font-bold flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50 ${
                    dash.driver.is_online
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 text-white'
                  }`}
                >
                  <Power className="w-5 h-5" />
                  {dash.driver.is_online ? 'GO OFFLINE' : 'GO ONLINE'}
                </button>

                <div className="pt-4 border-t border-slate-100 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Current GPS</span>
                    <span className="font-mono-num text-slate-900">
                      {gpsPos ? `${gpsPos.lat.toFixed(5)}, ${gpsPos.lng.toFixed(5)}` : 'Waiting for GPS'}
                    </span>
                  </div>
                  {gpsAccuracy && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Accuracy</span>
                      <span className="font-mono-num text-slate-700">±{Math.round(gpsAccuracy)}m</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void readDeviceLocation({ enableHighAccuracy: true, timeout: 10000 }).then(
                        (fix) =>
                          void pushDriverLocation(fix.latitude, fix.longitude, fix.heading, 0, fix.accuracy || 10),
                        () => setGpsError('Could not acquire GPS fix.')
                      );
                    }}
                    className="w-full py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Refresh Device GPS
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-white rounded-xl border border-slate-200 p-4">
                    <p className="text-xs text-slate-500">Today's Rides</p>
                    <p className="text-2xl font-bold font-mono-num text-slate-900 mt-1">
                      {dash.today_stats.today_rides}
                    </p>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-4">
                    <p className="text-xs text-slate-500">Today's Earnings</p>
                    <p className="text-2xl font-bold font-mono-num text-emerald-700 mt-1">
                      {formatMoney(dash.today_stats.today_earnings, sym)}
                    </p>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-4">
                    <p className="text-xs text-slate-500">Total Rides</p>
                    <p className="text-2xl font-bold font-mono-num text-slate-900 mt-1">
                      {dash.driver.total_rides}
                    </p>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-4">
                    <p className="text-xs text-slate-500">Driver Rating</p>
                    <p className="text-2xl font-bold font-mono-num text-amber-600 mt-1">
                      {Number(dash.driver.average_rating || 5).toFixed(1)} ★
                    </p>
                  </div>
                </div>

                {/* Live Driver Position Map */}
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden h-[340px]">
                  <AidhMapProvider>
                    <AidhMap
                      defaultCenter={gpsPos || mapHome}
                      defaultZoom={mapHomeZoom}
                      onClick={(ev) => {
                        const ll = ev.detail?.latLng;
                        if (ll && dash.driver.approval_status === 'approved') {
                          void pushDriverLocation(ll.lat, ll.lng);
                        }
                      }}
                      className="w-full h-full min-h-[340px]"
                    >
                      <MapRecenterController center={gpsPos} />
                      {gpsPos && (
                        <AdvancedMarker position={gpsPos} title="Your GPS Position">
                          <Pin background="#0f172a" borderColor="#f59e0b" glyphColor="#f59e0b" />
                        </AdvancedMarker>
                      )}
                    </AidhMap>
                  </AidhMapProvider>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'ride' && !hours.open && !activeRide && (
          <NightClosed openLabel={hours.openLabel} closeLabel={hours.closeLabel} nowLabel={hours.nowLabel} />
        )}

        {tab === 'ride' && (hours.open || activeRide) && (
          <div className="space-y-4">
            {!activeRide ? (
              <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2">
                <Navigation className="w-8 h-8 text-slate-400 mx-auto" />
                <h3 className="text-base font-bold text-slate-900">No Active Ride</h3>
                <p className="text-xs text-slate-600">
                  Stay online. The office will send you a ride when a customer is ready.
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                      <p className="text-xs font-mono-num text-slate-500">{activeRide.booking_code}</p>
                      <h3 className="text-lg font-bold text-slate-900">
                        {activeRide.status === 'Trip Started' ? 'Ride started' : 'Office assigned this ride'}
                      </h3>
                    </div>
                    <span className="text-base font-bold font-mono-num text-slate-900">
                      {formatMoney(activeRide.estimated_fare, sym)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 p-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{activeRide.customer_name}</p>
                      <p className="text-xs text-slate-600">
                        Passenger Rating: {Number(activeRide.customer_rating || 5).toFixed(1)} ★
                      </p>
                    </div>
                    {activeRide.customer_mobile && (
                      <a
                        href={`tel:${activeRide.customer_mobile}`}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-800"
                      >
                        <Phone className="w-3.5 h-3.5" /> Call
                      </a>
                    )}
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="rounded-lg border border-slate-200 p-3">
                      <p className="text-slate-500">Customer Pickup Location</p>
                      <p className="font-semibold text-slate-900 mt-0.5">{activeRide.pickup_address}</p>
                      {activeRide.pickup_at && (
                        <p className="mt-1 font-semibold text-amber-800">{formatPickupAt(activeRide.pickup_at)}</p>
                      )}
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <p className="text-slate-500">Destination</p>
                      <p className="font-semibold text-slate-900 mt-0.5">{activeRide.destination_address}</p>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2">
                    {activeRide.status !== 'Trip Started' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRideStatus(activeRide.id, 'Trip Started')}
                          className="w-full min-h-12 rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-500 cursor-pointer"
                        >
                          Customer picked up
                        </button>
                        <button
                          type="button"
                          onClick={() => void reportRideOutcome(activeRide.id, 'noshow')}
                          className="w-full min-h-12 rounded-xl border border-slate-300 bg-white py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                        >
                          Customer didn't show up
                        </button>
                        <button
                          type="button"
                          onClick={() => void reportRideOutcome(activeRide.id, 'customer_canceled')}
                          className="w-full min-h-12 rounded-xl border border-red-300 py-3 text-sm font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                        >
                          Customer canceled the ride
                        </button>
                      </>
                    )}

                    {activeRide.status === 'Trip Started' && (
                      <div className="space-y-3 rounded-xl border border-slate-200 p-3 bg-slate-50">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Waiting (min)
                            </label>
                            <input
                              type="number"
                              min="0"
                              value={waitingMin}
                              onChange={(e) => setWaitingMin(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Extra Tolls ({sym})
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="0.5"
                              value={extraCharges}
                              onChange={(e) => setExtraCharges(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRideStatus(activeRide.id, 'Trip Completed')}
                          className="w-full py-3 rounded-xl bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-500 cursor-pointer"
                        >
                          End the ride
                        </button>
                      </div>
                    )}

                  </div>
                </div>
            )}
          </div>
        )}

        {tab === 'history' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                { label: 'Today', val: earnings.today },
                { label: 'Last 7 Days', val: earnings.weekly },
                { label: 'This Month', val: earnings.monthly },
                { label: 'Lifetime Earnings', val: earnings.lifetime },
              ].map((e) => (
                <div key={e.label} className="bg-white rounded-xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500 flex items-center gap-1">
                    <DollarSign className="w-3.5 h-3.5" /> {e.label}
                  </p>
                  <p className="text-xl font-bold font-mono-num text-slate-900 mt-1">
                    {formatMoney(e.val, sym)}
                  </p>
                </div>
              ))}
            </div>

            <div className="space-y-3 lg:hidden">
              {rides.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  No rides completed yet.
                </div>
              ) : (
                rides.map((r) =>
                  r.status === 'Trip Completed' ? (
                    <FareReceiptCard key={r.id} ride={r} symbol={sym} />
                  ) : (
                    <div key={r.id} className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
                      <p className="font-mono-num font-semibold text-slate-900">{r.booking_code}</p>
                      <p className="mt-1 text-slate-700">{r.pickup_address}</p>
                      <p className="text-slate-500">to {r.destination_address}</p>
                      <p className="mt-2 text-xs text-slate-600">{rideStatusLabel(r.status, 'driver', r.cancellation_reason)}</p>
                    </div>
                  )
                )
              )}
            </div>
            <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white lg:block">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Booking</th>
                    <th className="py-3 px-4 font-semibold">Customer</th>
                    <th className="py-3 px-4 font-semibold">Route</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Fare</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rides.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No rides completed yet.
                      </td>
                    </tr>
                  ) : (
                    rides.map((r) => (
                      <tr key={r.id}>
                        <td className="py-3 px-4 align-top">
                          <p className="font-mono-num font-semibold text-slate-900">{r.booking_code}</p>
                          <p className="text-slate-500">{r.created_at}</p>
                          {r.status === 'Trip Completed' && (
                            <div className="mt-3 min-w-[16rem]">
                              <FareReceiptCard ride={r} symbol={sym} />
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top font-medium text-slate-900">{r.customer_name}</td>
                        <td className="py-3 px-4 align-top max-w-xs">
                          <p className="truncate text-slate-800">{r.pickup_address}</p>
                          <p className="truncate text-slate-500">→ {r.destination_address}</p>
                        </td>
                        <td className="py-3 px-4 align-top text-slate-700">{rideStatusLabel(r.status, 'driver', r.cancellation_reason)}</td>
                        <td className="py-3 px-4 align-top text-right font-mono-num font-bold text-slate-900">
                          {formatMoney(r.final_fare ?? r.estimated_fare, sym)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'vehicle' && (
          <form onSubmit={handleSaveVehicle} className="max-w-2xl bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Vehicle Information</h2>
              {dash?.vehicle && (
                <span className="text-xs font-semibold text-slate-700">
                  Status: {dash.vehicle.approval_status.toUpperCase()}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Make</label>
                <input
                  type="text"
                  required
                  value={vehMake}
                  onChange={(e) => setVehMake(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Model</label>
                <input
                  type="text"
                  required
                  value={vehModel}
                  onChange={(e) => setVehModel(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Year</label>
                <input
                  type="number"
                  required
                  value={vehYear}
                  onChange={(e) => setVehYear(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Color</label>
                <input
                  type="text"
                  required
                  value={vehColor}
                  onChange={(e) => setVehColor(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Registration Number</label>
                <input
                  type="text"
                  required
                  value={vehPlate}
                  onChange={(e) => setVehPlate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Vehicle Category</label>
                <select
                  value={vehCatId}
                  onChange={(e) => setVehCatId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Passenger Seats</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={vehSeats}
                  onChange={(e) => setVehSeats(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Update Vehicle Photo</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setVehPhotoFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600"
                />
              </div>
            </div>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Save Vehicle Changes
            </button>
          </form>
        )}

        {tab === 'documents' && dash && (
          <div className="max-w-3xl bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Driver & Vehicle Documents</h2>
            <div className="divide-y divide-slate-100">
              {['driving_license', 'vehicle_registration', 'insurance', 'identity'].map((docType) => {
                const existing = dash.documents.find((d) => d.document_type === docType);
                return (
                  <div key={docType} className="py-4 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 capitalize">
                        {docType.replace('_', ' ')}
                      </p>
                      <p className="text-xs text-slate-500">
                        {existing
                          ? `${existing.original_name} · Status: ${existing.verification_status.toUpperCase()}`
                          : 'Not uploaded yet'}
                      </p>
                      {existing?.notes && <p className="text-xs text-red-700 mt-0.5">{existing.notes}</p>}
                    </div>
                    <label className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                      {existing ? 'Replace File' : 'Upload File'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadDoc(docType, f);
                        }}
                      />
                    </label>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'ratings' && (
          <div className="max-w-3xl bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Passenger Ratings & Reviews</h2>
            {ratings.length === 0 ? (
              <p className="text-sm text-slate-500">No passenger reviews received yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {ratings.map((rt) => (
                  <div key={rt.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">
                        {rt.rater_name} · <span className="font-mono-num">{rt.booking_code}</span>
                      </span>
                      <span className="font-bold text-amber-600">{rt.stars} ★</span>
                    </div>
                    {rt.review && <p className="text-xs text-slate-600">{rt.review}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'notifications' && (
          <div className="max-w-3xl bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
            <div className="p-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Notifications</h2>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('driver', '/api/notifications/read-all', { method: 'POST' });
                  await loadNotifications();
                }}
                className="text-xs font-semibold text-amber-700 cursor-pointer"
              >
                Mark all read
              </button>
            </div>
            {notifications.length === 0 ? (
              <p className="p-6 text-sm text-slate-500 text-center">No notifications.</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className={`p-4 ${n.is_read ? '' : 'bg-amber-50/40'}`}>
                  <div className="flex justify-between text-xs">
                    <p className="font-semibold text-slate-900">{n.title}</p>
                    <span className="text-slate-500 flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {n.created_at}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'profile' && (
          <form onSubmit={handleSaveProfile} className="max-w-xl bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Driver Profile</h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={profName}
                onChange={(e) => setProfName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={profEmail}
                onChange={(e) => setProfEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={profCity}
                onChange={(e) => setProfCity(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Residential Address</label>
              <input
                type="text"
                value={profAddress}
                onChange={(e) => setProfAddress(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Update Profile
            </button>
          </form>
        )}
      </div>
      </div>

      {/* Phone bottom bar. Fixed to the viewport, outside the scrolling ride column. */}
      <nav className="ios-tabbar fixed inset-x-0 bottom-0 z-40 grid shrink-0 grid-cols-5 lg:hidden">
        {[
          { id: 'home', label: 'Home', icon: Home },
          { id: 'ride', label: 'Ride', icon: Navigation },
          { id: 'history', label: 'Earnings', icon: History },
          { id: 'vehicle', label: 'Vehicle', icon: Car },
          { id: 'documents', label: 'Docs', icon: CheckCircle2 },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as DriverTab)}
              className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                active ? 'text-amber-700' : 'text-slate-600'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
