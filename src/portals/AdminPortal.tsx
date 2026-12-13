import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Car,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  FileText,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  MessageSquare,
  Navigation,
  Plus,
  RefreshCw,
  Trash2,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  X,
  XCircle,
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
import { VehicleCategoryIcon } from '../components/VehicleIcons.tsx';
import { apiFetch, apiUrl, clearPortalSession, formatMoney, getPortalSession, usePortalWebSocket } from '../lib/api.ts';
import { rideStatusLabel } from '../lib/rideStatus.ts';
import { formatPickupAt } from '../lib/serviceHours.ts';
import { useServiceWindow } from '../lib/useServiceWindow.ts';
import type { AuthUser, PlatformConfig, Ride, VehicleCategory } from '../types.ts';

interface AdminPortalProps {
  user: AuthUser;
  token: string;
  config: PlatformConfig;
  onConfigUpdated: () => void;
  onLogout: () => void;
}

type AdminSection =
  | 'overview'
  | 'live_map'
  | 'drivers'
  | 'customers'
  | 'bookings'
  | 'categories'
  | 'reports'
  | 'complaints'
  | 'settings';

interface OverviewData {
  kpis: {
    total_customers: number;
    total_drivers: number;
    pending_drivers: number;
    approved_drivers: number;
    online_drivers: number;
    total_vehicles: number;
    today_bookings: number;
    completed_rides: number;
    cancelled_rides: number;
    total_revenue: number;
  };
  recent_bookings: Array<{
    id: number;
    booking_code: string;
    status: string;
    estimated_fare: number;
    final_fare: number | null;
    created_at: string;
    customer_name: string;
    driver_name: string | null;
    category_name: string;
    cancellation_reason?: string | null;
  }>;
  recent_logs: Array<{
    id: number;
    action: string;
    entity_type: string;
    entity_id: number | null;
    details: string | null;
    user_name: string | null;
    created_at: string;
  }>;
}

interface AdminDriver {
  id: number;
  user_id: number;
  full_name: string;
  mobile: string;
  email: string | null;
  profile_picture: string | null;
  user_status: string;
  nationality: string;
  city: string;
  residential_address: string;
  approval_status: 'pending' | 'approved' | 'rejected' | 'suspended';
  rejection_reason: string | null;
  is_online: number;
  is_busy: number;
  average_rating: number;
  total_rides: number;
  total_earnings: number;
  vehicle_id: number | null;
  category_id: number | null;
  category_name: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  registration_number: string | null;
  passenger_seats: number | null;
  vehicle_photo: string | null;
  vehicle_approval_status: string | null;
  latitude: number | null;
  longitude: number | null;
  location_updated_at: string | null;
  documents: Array<{
    id: number;
    document_type: string;
    file_path: string;
    original_name: string;
    verification_status: string;
    notes: string | null;
    updated_at: string;
  }>;
}

interface AdminCustomer {
  id: number;
  user_id: number;
  full_name: string;
  mobile: string;
  email: string | null;
  profile_picture: string | null;
  user_status: string;
  country: string;
  city: string;
  total_rides: number;
  average_rating: number;
  joined_at: string;
}

interface FleetDriver {
  driver_id: number;
  is_online: number;
  is_busy: number;
  average_rating: number;
  full_name: string;
  mobile: string;
  latitude: number;
  longitude: number;
  heading: number;
  speed_kmh: number;
  location_updated_at: string;
  make: string | null;
  model: string | null;
  color: string | null;
  registration_number: string | null;
  category_name: string | null;
  icon_key: string | null;
}

interface ReportsData {
  period: string;
  time_series: Array<{
    bucket: string;
    total_bookings: number;
    completed: number;
    cancelled: number;
    revenue: number;
  }>;
  driver_performance: Array<{
    id: number;
    full_name: string;
    mobile: string;
    average_rating: number;
    total_rides: number;
    total_earnings: number;
    driver_cancellations: number;
  }>;
  customer_activity: Array<{
    id: number;
    full_name: string;
    mobile: string;
    city: string;
    average_rating: number;
    total_rides: number;
    total_spent: number;
  }>;
  cancellations: Array<{
    id: number;
    booking_code: string;
    cancelled_by: string | null;
    cancellation_reason: string | null;
    cancellation_fee: number | null;
    cancelled_at: string | null;
    customer_name: string;
    driver_name: string | null;
  }>;
}

interface ComplaintRow {
  id: number;
  ride_id: number;
  booking_code: string;
  reporter_name: string;
  against_name: string | null;
  subject: string;
  description: string;
  status: 'open' | 'investigating' | 'resolved';
  created_at: string;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const escape = (val: string | number | null | undefined) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function statusChipStyle(status: string): string {
  switch (status) {
    case 'approved':
    case 'active':
    case 'verified':
    case 'resolved':
    case 'Trip Completed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'pending':
    case 'Searching for Driver':
    case 'investigating':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Driver Assigned':
    case 'Driver Accepted':
    case 'Driver Arriving':
    case 'Driver Arrived':
    case 'Trip Started':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'rejected':
    case 'suspended':
    case 'Cancelled':
    case 'No Driver Available':
    case 'open':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  user,
  token,
  config,
  onConfigUpdated,
  onLogout,
}) => {
  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Overview
  const [overview, setOverview] = useState<OverviewData | null>(null);

  // Live Fleet
  const [fleetDrivers, setFleetDrivers] = useState<FleetDriver[]>([]);
  const [activeRides, setActiveRides] = useState<Ride[]>([]);
  const [mapFocus, setMapFocus] = useState<LatLng | null>(null);
  const [selectedFleetRide, setSelectedFleetRide] = useState<Ride | null>(null);

  // Drivers
  const [drivers, setDrivers] = useState<AdminDriver[]>([]);
  const [driverStatusFilter, setDriverStatusFilter] = useState<string>('all');
  const [driverSearch, setDriverSearch] = useState('');
  const [driverActionTarget, setDriverActionTarget] = useState<{ driver: AdminDriver; action: 'reject' | 'suspend' } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'customer' | 'driver';
    id: number;
    name: string;
    mobile: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [driverActionReason, setDriverActionReason] = useState('');
  const [driverRidesModal, setDriverRidesModal] = useState<{ driver: AdminDriver; rides: Ride[] } | null>(null);
  const [docPreview, setDocPreview] = useState<{
    title: string;
    blobUrl: string;
    mime: string;
    filename: string;
  } | null>(null);

  // Customers
  const [customers, setCustomers] = useState<AdminCustomer[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [editingCustomer, setEditingCustomer] = useState<AdminCustomer | null>(null);
  const [custForm, setCustForm] = useState({ full_name: '', email: '', city: '', country: '' });
  const [customerRidesModal, setCustomerRidesModal] = useState<{ customer: AdminCustomer; rides: Ride[] } | null>(null);

  // Bookings
  const [bookings, setBookings] = useState<Ride[]>([]);
  const [bookingsTotal, setBookingsTotal] = useState(0);
  const [bookingsPage, setBookingsPage] = useState(1);
  const [bookingStatus, setBookingStatus] = useState('all');
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingFrom, setBookingFrom] = useState('');
  const [bookingTo, setBookingTo] = useState('');
  const [selectedBookingDetail, setSelectedBookingDetail] = useState<Ride | null>(null);
  const [assignModalRide, setAssignModalRide] = useState<{ id: number; booking_code: string; pickup_address: string } | null>(null);
  const [officeAlerts, setOfficeAlerts] = useState<Array<{
    ride_id: number;
    booking_code: string;
    customer_name: string;
    customer_phone: string;
    customer_email: string;
    pickup_address: string;
    destination_address: string;
    requested_at: string;
    estimated_fare: number;
    category_name: string;
  }>>([]);
  const [addingDriver, setAddingDriver] = useState(false);
  const [newDriver, setNewDriver] = useState({
    full_name: '',
    mobile: '',
    email: '',
    password: '',
    vehicle_category_id: '',
    make: '',
    model: '',
    year: String(new Date().getFullYear()),
    color: '',
    registration_number: '',
    passenger_seats: '4',
  });
  const [assignDriverId, setAssignDriverId] = useState<string>('');
  const [assignableDrivers, setAssignableDrivers] = useState<AdminDriver[]>([]);

  // Categories
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [editingCategory, setEditingCategory] = useState<Partial<VehicleCategory> | null>(null);
  const [isNewCategory, setIsNewCategory] = useState(false);

  // Reports
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');
  const [reports, setReports] = useState<ReportsData | null>(null);

  // Complaints & Announcements
  const [complaints, setComplaints] = useState<ComplaintRow[]>([]);
  const [announceRole, setAnnounceRole] = useState<'all' | 'driver' | 'customer'>('all');
  const [announceTitle, setAnnounceTitle] = useState('');
  const [announceMessage, setAnnounceMessage] = useState('');

  // Settings
  const [settingsForm, setSettingsForm] = useState<Record<string, string>>({});
  const nightHours = useServiceWindow(settingsForm.service_open_time, settingsForm.service_close_time);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Atlas map settings
  const [mapCountries, setMapCountries] = useState<Array<{ iso2: string; name: string; lat: number; lng: number }>>([]);
  const [mapCities, setMapCities] = useState<Array<{ name: string; lat: number; lng: number; population: number }>>([]);
  const [mapStatus, setMapStatus] = useState<{ places: number; countries: number; version: string } | null>(null);

  const sym = config.currency_symbol || '$';

  const showToast = (type: 'ok' | 'err', text: string) => {
    setBannerMsg({ type, text });
    window.setTimeout(() => setBannerMsg(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    const res = await apiFetch<OverviewData>('admin', '/api/admin/overview');
    setOverview(res);
  }, []);

  const loadFleet = useCallback(async () => {
    const res = await apiFetch<{ drivers: FleetDriver[]; active_rides: Ride[] }>('admin', '/api/admin/live-fleet');
    setFleetDrivers(res.drivers);
    setActiveRides(res.active_rides);
  }, []);

  const loadDrivers = useCallback(async () => {
    const qs = new URLSearchParams();
    if (driverStatusFilter !== 'all') qs.set('status', driverStatusFilter);
    if (driverSearch.trim()) qs.set('search', driverSearch.trim());
    const res = await apiFetch<{ drivers: AdminDriver[] }>('admin', `/api/admin/drivers?${qs.toString()}`);
    setDrivers(res.drivers);
  }, [driverStatusFilter, driverSearch]);

  const loadCustomers = useCallback(async () => {
    const qs = new URLSearchParams();
    if (customerSearch.trim()) qs.set('search', customerSearch.trim());
    const res = await apiFetch<{ customers: AdminCustomer[] }>('admin', `/api/admin/customers?${qs.toString()}`);
    setCustomers(res.customers);
  }, [customerSearch]);

  const loadBookings = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(bookingsPage), limit: '15' });
    if (bookingStatus !== 'all') qs.set('status', bookingStatus);
    if (bookingSearch.trim()) qs.set('search', bookingSearch.trim());
    if (bookingFrom) qs.set('from', bookingFrom);
    if (bookingTo) qs.set('to', bookingTo);
    const res = await apiFetch<{ bookings: Ride[]; total: number }>('admin', `/api/admin/bookings?${qs.toString()}`);
    setBookings(res.bookings);
    setBookingsTotal(res.total);
  }, [bookingsPage, bookingStatus, bookingSearch, bookingFrom, bookingTo]);

  const loadCategories = useCallback(async () => {
    const res = await apiFetch<{ categories: VehicleCategory[] }>('admin', '/api/admin/categories');
    setCategories(res.categories);
  }, []);

  const loadReports = useCallback(async () => {
    const qs = new URLSearchParams({ period: reportPeriod });
    if (reportFrom) qs.set('from', reportFrom);
    if (reportTo) qs.set('to', reportTo);
    const res = await apiFetch<ReportsData>('admin', `/api/admin/reports?${qs.toString()}`);
    setReports(res);
  }, [reportPeriod, reportFrom, reportTo]);

  const loadComplaints = useCallback(async () => {
    const res = await apiFetch<{ complaints: ComplaintRow[] }>('admin', '/api/admin/complaints');
    setComplaints(res.complaints);
  }, []);

  const loadMapCities = useCallback(async (iso2: string) => {
    if (!iso2) {
      setMapCities([]);
      return [];
    }
    try {
      const res = await apiFetch<{ cities: Array<{ name: string; lat: number; lng: number; population: number }> }>(
        null,
        `/api/map/cities?country=${encodeURIComponent(iso2)}&limit=800`
      );
      setMapCities(res.cities);
      return res.cities;
    } catch {
      setMapCities([]);
      return [];
    }
  }, []);

  const loadSettings = useCallback(async () => {
    const res = await apiFetch<{ settings: Record<string, string> }>('admin', '/api/admin/settings');
    let countries = mapCountries;
    if (!countries.length) {
      try {
        const countryRes = await apiFetch<{ countries: Array<{ iso2: string; name: string; lat: number; lng: number }> }>(
          null,
          '/api/map/countries'
        );
        countries = countryRes.countries;
        setMapCountries(countries);
      } catch {
        countries = [];
      }
    }
    const iso2 =
      res.settings.map_country_iso2 ||
      countries.find((country) => country.name.toLowerCase() === String(res.settings.country || '').toLowerCase())?.iso2 ||
      config.map_country_iso2 ||
      '';
    setSettingsForm({ ...res.settings, map_country_iso2: iso2 });
    if (iso2) void loadMapCities(iso2);
    try {
      const status = await apiFetch<{ places: number; countries: number; version: string }>(null, '/api/map/status');
      setMapStatus({ places: status.places, countries: status.countries, version: status.version });
    } catch {
      setMapStatus(null);
    }
  }, [config.map_country_iso2, loadMapCities, mapCountries]);

  useEffect(() => {
    if (section === 'overview') void loadOverview();
    else if (section === 'live_map') void loadFleet();
    else if (section === 'drivers') void loadDrivers();
    else if (section === 'customers') void loadCustomers();
    else if (section === 'bookings') void loadBookings();
    else if (section === 'categories') void loadCategories();
    else if (section === 'reports') void loadReports();
    else if (section === 'complaints') void loadComplaints();
    else if (section === 'settings') void loadSettings();
  }, [
    section,
    loadOverview,
    loadFleet,
    loadDrivers,
    loadCustomers,
    loadBookings,
    loadCategories,
    loadReports,
    loadComplaints,
    loadSettings,
  ]);

  const fleetIds = useRef(new Set<number>());
  const fleetReloadAt = useRef(0);
  fleetIds.current = new Set(fleetDrivers.map((driver) => driver.driver_id));

  const refreshOpenSections = (kind: 'trip' | 'driver' | 'complaint') => {
    if (kind === 'trip') {
      if (section === 'overview') void loadOverview();
      if (section === 'bookings') void loadBookings();
      if (section === 'live_map') void loadFleet();
    }
    if (kind === 'driver') {
      if (section === 'live_map') void loadFleet();
      if (section === 'overview') void loadOverview();
      if (section === 'drivers') void loadDrivers();
    }
    if (kind === 'complaint' && section === 'complaints') void loadComplaints();
  };

  // Live office updates. The server names these events; the screen reloads the list that is open.
  usePortalWebSocket(token, (event, payload) => {
    if (event === 'fleet_location') {
      const driverId = Number(payload.driver_id);
      const lat = Number(payload.latitude);
      const lng = Number(payload.longitude);
      if (!fleetIds.current.has(driverId)) {
        const now = Date.now();
        if (section === 'live_map' && now - fleetReloadAt.current > 2000) {
          fleetReloadAt.current = now;
          void loadFleet();
        }
        return;
      }
      setFleetDrivers((prev) => {
        const idx = prev.findIndex((d) => d.driver_id === driverId);
        if (idx === -1) return prev;
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          latitude: lat,
          longitude: lng,
          heading: Number(payload.heading ?? next[idx].heading),
          speed_kmh: Number(payload.speed_kmh ?? next[idx].speed_kmh),
          location_updated_at: new Date().toISOString(),
        };
        return next;
      });
      return;
    }
    if (event === 'booking_created') {
      const name = String(payload.customer_name || '');
      const rideId = Number(payload.ride_id);
      if (name && rideId) {
        setOfficeAlerts((prev) =>
          prev.some((alert) => alert.ride_id === rideId)
            ? prev
            : [
                ...prev,
                {
                  ride_id: rideId,
                  booking_code: String(payload.booking_code || ''),
                  customer_name: name,
                  customer_phone: String(payload.customer_phone || ''),
                  customer_email: String(payload.customer_email || ''),
                  pickup_address: String(payload.pickup_address || ''),
                  destination_address: String(payload.destination_address || ''),
                  requested_at: String(payload.requested_at || ''),
                  estimated_fare: Number(payload.estimated_fare || 0),
                  category_name: String(payload.category_name || ''),
                },
              ]
        );
      }
      refreshOpenSections('trip');
      return;
    }
    if (event === 'booking_update') {
      refreshOpenSections('trip');
      return;
    }
    if (event === 'driver_availability' || event === 'driver_status' || event === 'driver_registered' || event === 'fleet_pruned') {
      refreshOpenSections('driver');
      return;
    }
    if (event === 'new_complaint') {
      refreshOpenSections('complaint');
    }
  });

  const handleLogout = async () => {
    try {
      await apiFetch('admin', '/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearPortalSession('admin');
    onLogout();
  };

  const handleDriverDecision = async (driverId: number, action: 'approve' | 'reject' | 'suspend' | 'activate', reason = '') => {
    try {
      await apiFetch('admin', `/api/admin/drivers/${driverId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ action, reason }),
      });
      setDriverActionTarget(null);
      setDriverActionReason('');
      showToast('ok', `Driver account ${action} completed.`);
      void loadDrivers();
      void loadOverview();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handleVerifyDoc = async (docId: number, status: 'verified' | 'rejected') => {
    try {
      await apiFetch('admin', `/api/admin/documents/${docId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      showToast('ok', `Document marked ${status}.`);
      void loadDrivers();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Document update failed.');
    }
  };

  const handlePreviewDocument = async (filePath: string, label: string) => {
    try {
      const { token: adminToken } = getPortalSession('admin');
      const res = await fetch(apiUrl(`/api/files/documents/${encodeURIComponent(filePath)}`), {
        headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
        credentials: 'same-origin',
      });
      if (!res.ok) {
        throw new Error('Unable to load private document.');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      setDocPreview({
        title: label,
        blobUrl,
        mime: blob.type || 'application/octet-stream',
        filename: filePath,
      });
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to load document.');
    }
  };

  const closeDocPreview = () => {
    if (docPreview?.blobUrl) {
      URL.revokeObjectURL(docPreview.blobUrl);
    }
    setDocPreview(null);
  };

  const confirmDeleteAccount = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const path =
        deleteTarget.kind === 'driver'
          ? `/api/admin/drivers/${deleteTarget.id}`
          : `/api/admin/customers/${deleteTarget.id}`;
      await apiFetch('admin', path, { method: 'DELETE' });
      const removed = deleteTarget;
      setDeleteTarget(null);
      showToast('ok', `${removed.kind === 'driver' ? 'Driver' : 'Customer'} ${removed.name} was deleted.`);
      if (removed.kind === 'driver') void loadDrivers();
      else void loadCustomers();
      void loadOverview();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete this account.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const openDriverRides = async (driver: AdminDriver) => {
    try {
      const res = await apiFetch<{ rides: Ride[] }>('admin', `/api/admin/drivers/${driver.id}/rides`);
      setDriverRidesModal({ driver, rides: res.rides });
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Could not load driver rides.');
    }
  };

  const handleToggleCustomerStatus = async (c: AdminCustomer) => {
    const nextStatus = c.user_status === 'suspended' ? 'active' : 'suspended';
    try {
      await apiFetch('admin', `/api/admin/customers/${c.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      showToast('ok', `Customer ${c.full_name} is now ${nextStatus}.`);
      void loadCustomers();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to update customer.');
    }
  };

  const handleSaveCustomerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    try {
      await apiFetch('admin', `/api/admin/customers/${editingCustomer.id}`, {
        method: 'PUT',
        body: JSON.stringify(custForm),
      });
      setEditingCustomer(null);
      showToast('ok', 'Customer details updated.');
      void loadCustomers();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const openCustomerRides = async (customer: AdminCustomer) => {
    try {
      const res = await apiFetch<{ rides: Ride[] }>('admin', `/api/admin/customers/${customer.id}/rides`);
      setCustomerRidesModal({ customer, rides: res.rides });
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Could not load customer rides.');
    }
  };

  const openAssignModal = async (ride: { id: number; booking_code: string; pickup_address: string }) => {
    setAssignModalRide(ride);
    setAssignDriverId('');
    try {
      const res = await apiFetch<{ drivers: AdminDriver[] }>('admin', '/api/admin/drivers?status=approved');
      setAssignableDrivers(res.drivers.filter((d) => d.is_busy === 0));
    } catch {
      setAssignableDrivers([]);
    }
  };

  const handleManualAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalRide || !assignDriverId) return;
    try {
      await apiFetch('admin', `/api/admin/bookings/${assignModalRide.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({ driver_id: Number(assignDriverId) }),
      });
      setOfficeAlerts((prev) => prev.filter((alert) => alert.ride_id !== assignModalRide.id));
      setAssignModalRide(null);
      showToast('ok', `Driver chosen for ${assignModalRide.booking_code}.`);
      void loadBookings();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Manual assignment failed.');
    }
  };

  const handleCreateDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ mobile: string }>('admin', '/api/admin/drivers', {
        method: 'POST',
        body: JSON.stringify({
          ...newDriver,
          year: Number(newDriver.year),
          passenger_seats: Number(newDriver.passenger_seats),
          vehicle_category_id: Number(newDriver.vehicle_category_id),
        }),
      });
      setAddingDriver(false);
      setNewDriver({
        full_name: '',
        mobile: '',
        email: '',
        password: '',
        vehicle_category_id: '',
        make: '',
        model: '',
        year: String(new Date().getFullYear()),
        color: '',
        registration_number: '',
        passenger_seats: '4',
      });
      showToast('ok', `Driver added. They sign in with ${res.mobile}.`);
      void loadDrivers();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Could not add the driver.');
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory) return;
    try {
      if (isNewCategory) {
        await apiFetch('admin', '/api/admin/categories', {
          method: 'POST',
          body: JSON.stringify(editingCategory),
        });
        showToast('ok', 'Vehicle category created.');
      } else if (editingCategory.id) {
        await apiFetch('admin', `/api/admin/categories/${editingCategory.id}`, {
          method: 'PUT',
          body: JSON.stringify(editingCategory),
        });
        showToast('ok', 'Vehicle category & fare rates updated.');
      }
      setEditingCategory(null);
      void loadCategories();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to save category.');
    }
  };

  const handleUpdateComplaint = async (id: number, status: string) => {
    try {
      await apiFetch('admin', `/api/admin/complaints/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      showToast('ok', `Complaint #${id} marked ${status}.`);
      void loadComplaints();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to update complaint.');
    }
  };

  const handleSendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{
        email: { configured: boolean; sent: number; failed: number; skipped: number };
      }>('admin', '/api/admin/announcements', {
        method: 'POST',
        body: JSON.stringify({
          target_role: announceRole,
          title: announceTitle,
          message: announceMessage,
        }),
      });
      setAnnounceTitle('');
      setAnnounceMessage('');
      const mail = res.email;
      if (!mail.configured) {
        showToast('ok', 'Saved in the app. Email is not connected on the server yet.');
        return;
      }
      const parts = [`Saved in the app and emailed ${mail.sent}.`];
      if (mail.skipped > 0) parts.push(`${mail.skipped} have no email address.`);
      if (mail.failed > 0) parts.push(`${mail.failed} could not be sent.`);
      showToast(mail.failed > 0 ? 'err' : 'ok', parts.join(' '));
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Announcement failed.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const fd = new FormData();
      const settingsToSave = {
        ...settingsForm,
        service_open_time: settingsForm.service_open_time || '17:00',
        service_close_time: settingsForm.service_close_time || '06:00',
      };
      Object.entries(settingsToSave).forEach(([k, v]) => fd.append(k, v));
      if (logoFile) fd.append('app_logo_file', logoFile);
      const res = await apiFetch<{ settings: Record<string, string> }>('admin', '/api/admin/settings', {
        method: 'PUT',
        body: fd,
      });
      setSettingsForm(res.settings);
      setLogoFile(null);
      onConfigUpdated();
      showToast('ok', 'Platform settings saved and applied.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'live_map', label: 'Live Fleet Map', icon: <MapIcon className="w-4 h-4" /> },
    { id: 'drivers', label: 'Drivers & Approvals', icon: <UserCheck className="w-4 h-4" /> },
    { id: 'customers', label: 'Customers', icon: <Users className="w-4 h-4" /> },
    { id: 'bookings', label: 'Bookings & Dispatch', icon: <ClipboardList className="w-4 h-4" /> },
    { id: 'categories', label: 'Vehicles & Fares', icon: <Car className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports & CSV', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'complaints', label: 'Complaints & Alerts', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'settings', label: 'Platform Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  const defaultCenter: LatLng =
    fleetDrivers[0]
      ? { lat: fleetDrivers[0].latitude, lng: fleetDrivers[0].longitude }
      : activeRides[0]
      ? { lat: activeRides[0].pickup_lat, lng: activeRides[0].pickup_lng }
      : { lat: config.map_center_lat, lng: config.map_center_lng };

  return (
    <div className="min-h-[calc(100vh-56px)] bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar (256px) */}
      <aside
        className={`fixed left-0 top-[var(--app-header)] z-40 flex h-[calc(100dvh-var(--app-header))] w-64 shrink-0 flex-col justify-between border-r border-slate-200 bg-white transition-transform lg:sticky lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-4 overflow-y-auto">
          <div className="mb-4 px-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Operations Console</p>
            <p className="text-sm font-bold text-slate-900 mt-0.5 truncate">{user.full_name}</p>
            <p className="text-xs text-slate-500 truncate">{user.email || user.mobile}</p>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200">
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out Admin
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full">
        {/* Mobile Bar + Toast */}
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-300 bg-white p-2 text-slate-700 cursor-pointer lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                {navItems.find((n) => n.id === section)?.label}
              </h1>
              <p className="text-xs text-slate-500">
                {config.app_name} · Centralized Dispatch & Fleet Administration
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (section === 'overview') void loadOverview();
              else if (section === 'live_map') void loadFleet();
              else if (section === 'drivers') void loadDrivers();
              else if (section === 'customers') void loadCustomers();
              else if (section === 'bookings') void loadBookings();
              else if (section === 'categories') void loadCategories();
              else if (section === 'reports') void loadReports();
              else if (section === 'complaints') void loadComplaints();
              else if (section === 'settings') void loadSettings();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {bannerMsg && (
          <div
            className={`mb-5 rounded-lg border px-4 py-3 text-sm flex items-center justify-between ${
              bannerMsg.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{bannerMsg.text}</span>
            <button type="button" onClick={() => setBannerMsg(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* 1. OVERVIEW */}
        {section === 'overview' && overview && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { label: 'Total Customers', value: overview.kpis.total_customers },
                { label: 'Total Drivers', value: overview.kpis.total_drivers },
                { label: 'Pending Approval', value: overview.kpis.pending_drivers, highlight: overview.kpis.pending_drivers > 0 },
                { label: 'Approved Drivers', value: overview.kpis.approved_drivers },
                { label: 'Online Drivers', value: overview.kpis.online_drivers },
                { label: 'Registered Vehicles', value: overview.kpis.total_vehicles },
                { label: "Today's Bookings", value: overview.kpis.today_bookings },
                { label: 'Completed Rides', value: overview.kpis.completed_rides },
                { label: 'Cancelled Rides', value: overview.kpis.cancelled_rides },
                { label: 'Total Revenue', value: formatMoney(overview.kpis.total_revenue, sym) },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className={`rounded-xl border p-4 bg-white ${
                    kpi.highlight ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'
                  }`}
                >
                  <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpi.value}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Recent Ride Bookings</h2>
                  <button
                    type="button"
                    onClick={() => setSection('bookings')}
                    className="text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                  >
                    View all
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Code</th>
                        <th className="px-4 py-3 font-semibold">Customer</th>
                        <th className="px-4 py-3 font-semibold">Driver</th>
                        <th className="px-4 py-3 font-semibold">Category</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold text-right">Fare</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overview.recent_bookings.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                            No ride bookings recorded yet.
                          </td>
                        </tr>
                      ) : (
                        overview.recent_bookings.map((b) => (
                          <tr key={b.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-mono font-semibold text-slate-900">{b.booking_code}</td>
                            <td className="px-4 py-3 text-slate-700">{b.customer_name}</td>
                            <td className="px-4 py-3 text-slate-600">{b.driver_name || 'Not chosen yet'}</td>
                            <td className="px-4 py-3 text-slate-600">{b.category_name}</td>
                            <td className="px-4 py-3">
                              <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusChipStyle(b.status)}`}>
                                {rideStatusLabel(b.status, 'office', b.cancellation_reason)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">
                              {formatMoney(b.final_fare ?? b.estimated_fare, sym)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-slate-600" />
                  <h2 className="text-sm font-bold text-slate-900">Recent Audit Activity</h2>
                </div>
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {overview.recent_logs.length === 0 ? (
                    <p className="p-6 text-xs text-slate-500 text-center">No audit events recorded yet.</p>
                  ) : (
                    overview.recent_logs.map((log) => (
                      <div key={log.id} className="px-4 py-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{log.action}</span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {new Date(log.created_at + 'Z').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <p className="text-slate-600 mt-0.5">
                          {log.user_name || 'System'} · {log.entity_type}
                          {log.details ? ` — ${log.details}` : ''}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. LIVE FLEET MAP */}
        {section === 'live_map' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white overflow-hidden h-[540px]">
              <AidhMapProvider>
                <AidhMap
                  defaultCenter={defaultCenter}
                  defaultZoom={12}
                  className="w-full h-full"
                >
                  <MapRecenterController center={mapFocus} zoom={14} />
                  {fleetDrivers.map((drv) => (
                    <VehicleMarkerWithPopup
                      key={drv.driver_id}
                      marker={{
                        id: drv.driver_id,
                        lat: drv.latitude,
                        lng: drv.longitude,
                        title: drv.full_name,
                        subtitle: `${drv.category_name || 'Taxi'} · ${drv.registration_number || ''} · ${
                          activeRides.find((ride) => ride.driver_id === drv.driver_id)?.status === 'Trip Started'
                            ? `Customer picked up · ${activeRides.find((ride) => ride.driver_id === drv.driver_id)?.customer_name || ''}`
                            : drv.is_busy
                              ? 'On the way'
                              : 'Available'
                        }`,
                        iconKey: drv.icon_key || 'sedan',
                        isBusy: drv.is_busy === 1,
                      }}
                    />
                  ))}
                  {selectedFleetRide && (
                    <>
                      <AdvancedMarker position={{ lat: selectedFleetRide.pickup_lat, lng: selectedFleetRide.pickup_lng }} title="Pickup">
                        <Pin background="#0f172a" borderColor="#ffffff" glyphColor="#f59e0b" />
                      </AdvancedMarker>
                      <AdvancedMarker position={{ lat: selectedFleetRide.destination_lat, lng: selectedFleetRide.destination_lng }} title="Destination">
                        <Pin background="#f59e0b" borderColor="#0f172a" glyphColor="#0f172a" />
                      </AdvancedMarker>
                      <RouteLayer
                        origin={{ lat: selectedFleetRide.pickup_lat, lng: selectedFleetRide.pickup_lng }}
                        destination={{ lat: selectedFleetRide.destination_lat, lng: selectedFleetRide.destination_lng }}
                      />
                    </>
                  )}
                </AidhMap>
              </AidhMapProvider>
            </div>

            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="text-sm font-bold text-slate-900 mb-3">
                  Online Drivers ({fleetDrivers.length})
                </h2>
                {fleetDrivers.length === 0 ? (
                  <p className="text-xs text-slate-500">No approved drivers currently online with GPS coordinates.</p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {fleetDrivers.map((d) => (
                      <button
                        key={d.driver_id}
                        type="button"
                        onClick={() => setMapFocus({ lat: d.latitude, lng: d.longitude })}
                        className="w-full text-left rounded-lg border border-slate-200 p-2.5 hover:bg-slate-50 cursor-pointer"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900">{d.full_name}</span>
                          <span className={`text-[11px] font-semibold ${d.is_busy ? 'text-amber-700' : 'text-emerald-700'}`}>
                            {d.is_busy ? 'On Trip' : 'Available'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {d.category_name} · {d.registration_number} · {Number(d.speed_kmh || 0).toFixed(0)} km/h
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="text-sm font-bold text-slate-900 mb-3">
                  Active Rides ({activeRides.length})
                </h2>
                {activeRides.length === 0 ? (
                  <p className="text-xs text-slate-500">No active trips in progress.</p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {activeRides.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setSelectedFleetRide(r);
                          const driver = fleetDrivers.find((d) => d.driver_id === r.driver_id);
                          setMapFocus(
                            r.status === 'Trip Started' && driver
                              ? { lat: driver.latitude, lng: driver.longitude }
                              : { lat: r.pickup_lat, lng: r.pickup_lng }
                          );
                        }}
                        className={`w-full text-left rounded-lg border p-2.5 cursor-pointer ${
                          selectedFleetRide?.id === r.id ? 'border-slate-900 bg-slate-50' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-slate-900">{r.booking_code}</span>
                          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded border ${statusChipStyle(r.status)}`}>
                            {rideStatusLabel(r.status, 'office', r.cancellation_reason)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1 truncate">
                          {r.customer_name} · {r.driver_name || 'Waiting for a driver'}
                        </p>
                        {r.pickup_at && (
                          <p className="text-[11px] font-semibold text-amber-800 mt-0.5">{formatPickupAt(r.pickup_at)}</p>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 3. DRIVERS & APPROVALS */}
        {section === 'drivers' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex flex-wrap items-center gap-2">
                {['all', 'pending', 'approved', 'rejected', 'suspended'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setDriverStatusFilter(st)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize cursor-pointer whitespace-nowrap ${
                      driverStatusFilter === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setAddingDriver(true);
                  if (categories.length === 0) void loadCategories();
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add driver
              </button>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={driverSearch}
                  onChange={(e) => setDriverSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void loadDrivers()}
                  placeholder="Search driver, mobile, plate..."
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            {drivers.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                No drivers match the selected filter.
              </div>
            ) : (
              <div className="space-y-4">
                {drivers.map((drv) => (
                  <div key={drv.id} className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        {drv.profile_picture ? (
                          <img
                            src={drv.profile_picture}
                            alt={drv.full_name}
                            className="w-12 h-12 rounded-full object-cover border border-slate-200"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-slate-900 text-white flex items-center justify-center font-bold">
                            {drv.full_name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-bold text-slate-900">{drv.full_name}</h3>
                            <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize ${statusChipStyle(drv.approval_status)}`}>
                              {drv.approval_status}
                            </span>
                            {drv.is_online === 1 && (
                              <span className="text-[11px] font-semibold text-emerald-700">· Online</span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 mt-0.5">
                            {drv.mobile} · {drv.email || 'No email'} · {drv.nationality}, {drv.city}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {drv.residential_address} · {drv.total_rides} rides · {formatMoney(drv.total_earnings, sym)} earned · {Number(drv.average_rating || 5).toFixed(1)}★
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void openDriverRides(drv)}
                          className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          Ride History
                        </button>
                        {drv.approval_status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleDriverDecision(drv.id, drv.approval_status === 'suspended' ? 'activate' : 'approve')}
                            className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {drv.approval_status === 'suspended' ? 'Activate' : 'Approve'}
                          </button>
                        )}
                        {drv.approval_status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => {
                              setDriverActionTarget({ driver: drv, action: 'reject' });
                              setDriverActionReason('');
                            }}
                            className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        )}
                        {drv.approval_status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => {
                              setDriverActionTarget({ driver: drv, action: 'suspend' });
                              setDriverActionReason('');
                            }}
                            className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                          >
                            Suspend
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget({ kind: 'driver', id: drv.id, name: drv.full_name, mobile: drv.mobile });
                          }}
                          className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>

                    {/* Vehicle + Documents */}
                    <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs">
                        <p className="font-semibold text-slate-800 mb-1">Registered Vehicle</p>
                        {drv.vehicle_id ? (
                          <div className="flex items-center gap-3">
                            {drv.vehicle_photo && (
                              <img
                                src={drv.vehicle_photo}
                                alt="Vehicle"
                                className="w-16 h-12 rounded object-cover border border-slate-200 shrink-0"
                              />
                            )}
                            <div>
                              <p className="font-semibold text-slate-900">
                                {drv.year} {drv.make} {drv.model} ({drv.color})
                              </p>
                              <p className="text-slate-600">
                                Plate: <span className="font-mono font-semibold">{drv.registration_number}</span> · {drv.category_name} · {drv.passenger_seats} seats
                              </p>
                            </div>
                          </div>
                        ) : (
                          <p className="text-slate-500">No vehicle registered.</p>
                        )}
                      </div>

                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs">
                        <p className="font-semibold text-slate-800 mb-2">Uploaded Documents ({drv.documents.length})</p>
                        <div className="space-y-1.5">
                          {drv.documents.map((doc) => (
                            <div key={doc.id} className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                              <div className="min-w-0">
                                <span className="font-semibold text-slate-800 capitalize">
                                  {doc.document_type.replace(/_/g, ' ')}
                                </span>
                                <span className={`ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${statusChipStyle(doc.verification_status)}`}>
                                  {doc.verification_status}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void handlePreviewDocument(doc.file_path, `${drv.full_name} — ${doc.document_type.replace(/_/g, ' ')}`)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  View
                                </button>
                                {doc.verification_status !== 'verified' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleVerifyDoc(doc.id, 'verified')}
                                    className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                  >
                                    Verify
                                  </button>
                                )}
                                {doc.verification_status !== 'rejected' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleVerifyDoc(doc.id, 'rejected')}
                                    className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. CUSTOMERS */}
        {section === 'customers' && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3">
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void loadCustomers()}
                  placeholder="Search customer name, mobile, city..."
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => void loadCustomers()}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                Search
              </button>
            </div>

            <div className="space-y-3 md:hidden">
              {customers.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">
                  No registered customers found.
                </div>
              ) : (
                customers.map((c) => (
                  <article key={c.id} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">{c.full_name}</h3>
                        <p className="mt-1 text-xs text-slate-600">{c.mobile}</p>
                        {c.email && <p className="text-xs text-slate-400">{c.email}</p>}
                        <p className="mt-1 text-xs text-slate-500">
                          {c.city}, {c.country} · {c.total_rides} rides · {Number(c.average_rating || 5).toFixed(1)}★
                        </p>
                      </div>
                      <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize ${statusChipStyle(c.user_status)}`}>
                        {c.user_status}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => void openCustomerRides(c)}
                        className="min-h-11 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 cursor-pointer"
                      >
                        Rides
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCustomer(c);
                          setCustForm({
                            full_name: c.full_name,
                            email: c.email || '',
                            city: c.city,
                            country: c.country,
                          });
                        }}
                        className="min-h-11 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleCustomerStatus(c)}
                        className={`min-h-11 rounded-lg px-3 text-xs font-semibold text-white cursor-pointer ${
                          c.user_status === 'suspended' ? 'bg-emerald-600' : 'bg-rose-600'
                        }`}
                      >
                        {c.user_status === 'suspended' ? 'Activate' : 'Suspend'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget({ kind: 'customer', id: c.id, name: c.full_name, mobile: c.mobile });
                        }}
                        className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border border-rose-300 px-3 text-xs font-semibold text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>

            <div className="hidden rounded-xl border border-slate-200 bg-white overflow-hidden md:block">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Customer</th>
                      <th className="px-4 py-3 font-semibold">Contact</th>
                      <th className="px-4 py-3 font-semibold">Location</th>
                      <th className="px-4 py-3 font-semibold text-right">Rides</th>
                      <th className="px-4 py-3 font-semibold text-right">Rating</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {customers.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          No registered customers found.
                        </td>
                      </tr>
                    ) : (
                      customers.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-semibold text-slate-900">{c.full_name}</td>
                          <td className="px-4 py-3 text-slate-600">
                            {c.mobile}
                            {c.email && <div className="text-[11px] text-slate-400">{c.email}</div>}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {c.city}, {c.country}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">{c.total_rides}</td>
                          <td className="px-4 py-3 text-right tabular-nums">{Number(c.average_rating || 5).toFixed(1)}★</td>
                          <td className="px-4 py-3">
                            <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold capitalize ${statusChipStyle(c.user_status)}`}>
                              {c.user_status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void openCustomerRides(c)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                              >
                                Rides
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCustomer(c);
                                  setCustForm({
                                    full_name: c.full_name,
                                    email: c.email || '',
                                    city: c.city,
                                    country: c.country,
                                  });
                                }}
                                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleCustomerStatus(c)}
                                className={`rounded px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer ${
                                  c.user_status === 'suspended' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                                }`}
                              >
                                {c.user_status === 'suspended' ? 'Activate' : 'Suspend'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null);
                                  setDeleteTarget({ kind: 'customer', id: c.id, name: c.full_name, mobile: c.mobile });
                                }}
                                className="inline-flex min-h-11 items-center gap-1 rounded border border-rose-300 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 5. BOOKINGS & DISPATCH */}
        {section === 'bookings' && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <select
                value={bookingStatus}
                onChange={(e) => {
                  setBookingStatus(e.target.value);
                  setBookingsPage(1);
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:border-slate-900 focus:outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Waiting for a driver</option>
                <option value="active">Active Rides</option>
                <option value="Trip Completed">Trip Completed</option>
                <option value="Cancelled">Cancelled</option>
                <option value="No Driver Available">No Driver Available</option>
              </select>
              <input
                type="text"
                value={bookingSearch}
                onChange={(e) => setBookingSearch(e.target.value)}
                placeholder="Booking code, customer, address..."
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
              <input
                type="date"
                value={bookingFrom}
                onChange={(e) => setBookingFrom(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
              <input
                type="date"
                value={bookingTo}
                onChange={(e) => setBookingTo(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setBookingsPage(1);
                  void loadBookings();
                }}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Apply Filters
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Booking</th>
                      <th className="px-4 py-3 font-semibold">Customer & Driver</th>
                      <th className="px-4 py-3 font-semibold">Route</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Fare</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookings.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          No bookings found.
                        </td>
                      </tr>
                    ) : (
                      bookings.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3">
                            <div className="font-mono font-bold text-slate-900">{b.booking_code}</div>
                            <div className="text-[11px] text-slate-500">{b.category_name}</div>
                            <div className="text-[11px] text-slate-500">{formatPickupAt(b.pickup_at || b.created_at)}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{b.customer_name}</div>
                            <div className="text-[11px] text-slate-500">{b.customer_mobile}{b.customer_email ? ` · ${b.customer_email}` : ''}</div>
                            <div className="text-[11px] text-slate-500">
                              Driver: {b.driver_name || 'Not chosen yet'}
                            </div>
                          </td>
                          <td className="px-4 py-3 max-w-xs">
                            <div className="truncate text-slate-800">{b.pickup_address}</div>
                            <div className="truncate text-[11px] text-slate-500">→ {b.destination_address}</div>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusChipStyle(b.status)}`}>
                              {rideStatusLabel(b.status, 'office', b.cancellation_reason)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">
                            {formatMoney(b.final_fare ?? b.estimated_fare, sym)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedBookingDetail(b)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                              >
                                Details
                              </button>
                              {(b.status === 'Searching for Driver' || b.status === 'No Driver Available') && !b.driver_id && (
                                <button
                                  type="button"
                                  onClick={() => void openAssignModal(b)}
                                  className="rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer whitespace-nowrap"
                                >
                                  Choose driver
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {bookingsTotal > 15 && (
                <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs">
                  <span className="text-slate-500 tabular-nums">
                    Page {bookingsPage} · {bookingsTotal} total bookings
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={bookingsPage <= 1}
                      onClick={() => setBookingsPage((p) => Math.max(1, p - 1))}
                      className="rounded border border-slate-300 px-3 py-1 font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={bookingsPage * 15 >= bookingsTotal}
                      onClick={() => setBookingsPage((p) => p + 1)}
                      className="rounded border border-slate-300 px-3 py-1 font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6. VEHICLES & FARES */}
        {section === 'categories' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setIsNewCategory(true);
                  setEditingCategory({
                    name: '',
                    description: '',
                    icon_key: 'sedan',
                    passenger_capacity: 4,
                    status: 'active',
                    base_fare: 3.5,
                    per_km_rate: 1.5,
                    per_minute_rate: 0.3,
                    minimum_fare: 6,
                    waiting_charge_per_min: 0.25,
                    cancellation_charge: 3,
                    additional_charges: 0,
                  });
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Vehicle Category
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {categories.map((cat) => (
                <div key={cat.id} className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center">
                        <VehicleCategoryIcon iconKey={cat.icon_key} className="w-7 h-7" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900">{cat.name}</h3>
                          <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusChipStyle(cat.status)}`}>
                            {cat.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {cat.description} · {cat.passenger_capacity} seats
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsNewCategory(false);
                        setEditingCategory({ ...cat });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-3 sm:grid-cols-4 gap-2 text-xs">
                    <div>
                      <span className="text-slate-500 block text-[11px]">Base Fare</span>
                      <span className="font-semibold tabular-nums">{formatMoney(cat.base_fare, sym)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[11px]">Per km</span>
                      <span className="font-semibold tabular-nums">{formatMoney(cat.per_km_rate, sym)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[11px]">Per min</span>
                      <span className="font-semibold tabular-nums">{formatMoney(cat.per_minute_rate, sym)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[11px]">Minimum</span>
                      <span className="font-semibold tabular-nums">{formatMoney(cat.minimum_fare, sym)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[11px]">Waiting/min</span>
                      <span className="font-semibold tabular-nums">{formatMoney(cat.waiting_charge_per_min, sym)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[11px]">Cancel Fee</span>
                      <span className="font-semibold tabular-nums">{formatMoney(cat.cancellation_charge, sym)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[11px]">Extra Fee</span>
                      <span className="font-semibold tabular-nums">{formatMoney(cat.additional_charges, sym)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 7. REPORTS & CSV */}
        {section === 'reports' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Period</label>
                <select
                  value={reportPeriod}
                  onChange={(e) => setReportPeriod(e.target.value as 'daily' | 'weekly' | 'monthly' | 'yearly')}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">From Date</label>
                <input
                  type="date"
                  value={reportFrom}
                  onChange={(e) => setReportFrom(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">To Date</label>
                <input
                  type="date"
                  value={reportTo}
                  onChange={(e) => setReportTo(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => void loadReports()}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Generate Report
              </button>
            </div>

            {reports && (
              <>
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900 capitalize">
                      {reports.period} Bookings & Revenue
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          `aidh-revenue-${reports.period}.csv`,
                          ['Period', 'Total Bookings', 'Completed', 'Cancelled', 'Revenue'],
                          reports.time_series.map((r) => [r.bucket, r.total_bookings, r.completed, r.cancelled, r.revenue])
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 uppercase">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Bucket</th>
                          <th className="px-4 py-3 font-semibold text-right">Bookings</th>
                          <th className="px-4 py-3 font-semibold text-right">Completed</th>
                          <th className="px-4 py-3 font-semibold text-right">Cancelled</th>
                          <th className="px-4 py-3 font-semibold text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {reports.time_series.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                              No booking metrics in this date window.
                            </td>
                          </tr>
                        ) : (
                          reports.time_series.map((row) => (
                            <tr key={row.bucket}>
                              <td className="px-4 py-3 font-mono font-semibold text-slate-900">{row.bucket}</td>
                              <td className="px-4 py-3 text-right tabular-nums">{row.total_bookings}</td>
                              <td className="px-4 py-3 text-right tabular-nums text-emerald-700">{row.completed}</td>
                              <td className="px-4 py-3 text-right tabular-nums text-rose-700">{row.cancelled}</td>
                              <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatMoney(row.revenue, sym)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="text-sm font-bold text-slate-900">Driver Performance</h2>
                      <button
                        type="button"
                        onClick={() =>
                          downloadCsv(
                            'aidh-driver-performance.csv',
                            ['Driver', 'Mobile', 'Rating', 'Rides', 'Earnings', 'Driver Cancellations'],
                            reports.driver_performance.map((d) => [
                              d.full_name,
                              d.mobile,
                              d.average_rating,
                              d.total_rides,
                              d.total_earnings,
                              d.driver_cancellations,
                            ])
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        CSV
                      </button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-2.5">Driver</th>
                            <th className="px-4 py-2.5 text-right">Rides</th>
                            <th className="px-4 py-2.5 text-right">Rating</th>
                            <th className="px-4 py-2.5 text-right">Earnings</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {reports.driver_performance.map((d) => (
                            <tr key={d.id}>
                              <td className="px-4 py-2.5 font-semibold text-slate-900">{d.full_name}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{d.total_rides}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{Number(d.average_rating || 5).toFixed(1)}★</td>
                              <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(d.total_earnings, sym)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="text-sm font-bold text-slate-900">Customer Activity</h2>
                      <button
                        type="button"
                        onClick={() =>
                          downloadCsv(
                            'aidh-customer-activity.csv',
                            ['Customer', 'Mobile', 'City', 'Rides', 'Total Spent'],
                            reports.customer_activity.map((c) => [c.full_name, c.mobile, c.city, c.total_rides, c.total_spent])
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        CSV
                      </button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-2.5">Customer</th>
                            <th className="px-4 py-2.5">City</th>
                            <th className="px-4 py-2.5 text-right">Rides</th>
                            <th className="px-4 py-2.5 text-right">Spent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {reports.customer_activity.map((c) => (
                            <tr key={c.id}>
                              <td className="px-4 py-2.5 font-semibold text-slate-900">{c.full_name}</td>
                              <td className="px-4 py-2.5 text-slate-600">{c.city}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{c.total_rides}</td>
                              <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(c.total_spent, sym)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Cancelled Rides Log</h2>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          'aidh-cancellations.csv',
                          ['Booking Code', 'Customer', 'Driver', 'Cancelled By', 'Reason', 'Fee'],
                          reports.cancellations.map((c) => [
                            c.booking_code,
                            c.customer_name,
                            c.driver_name || 'N/A',
                            c.cancelled_by,
                            c.cancellation_reason,
                            c.cancellation_fee ?? 0,
                          ])
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 uppercase">
                        <tr>
                          <th className="px-4 py-2.5">Code</th>
                          <th className="px-4 py-2.5">Customer</th>
                          <th className="px-4 py-2.5">By</th>
                          <th className="px-4 py-2.5">Reason</th>
                          <th className="px-4 py-2.5 text-right">Fee</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {reports.cancellations.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                              No cancelled rides.
                            </td>
                          </tr>
                        ) : (
                          reports.cancellations.map((c) => (
                            <tr key={c.id}>
                              <td className="px-4 py-2.5 font-mono font-semibold">{c.booking_code}</td>
                              <td className="px-4 py-2.5">{c.customer_name}</td>
                              <td className="px-4 py-2.5 capitalize">{c.cancelled_by || 'unknown'}</td>
                              <td className="px-4 py-2.5 text-slate-600">{c.cancellation_reason || '—'}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(c.cancellation_fee ?? 0, sym)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* 8. COMPLAINTS & ANNOUNCEMENTS */}
        {section === 'complaints' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">Rider & Driver Complaints ({complaints.length})</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {complaints.length === 0 ? (
                  <p className="p-8 text-center text-xs text-slate-500">No complaints filed.</p>
                ) : (
                  complaints.map((cp) => (
                    <div key={cp.id} className="p-4 flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">{cp.booking_code}</span>
                          <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold capitalize ${statusChipStyle(cp.status)}`}>
                            {cp.status}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900">{cp.subject}</p>
                        <p className="text-xs text-slate-600">{cp.description}</p>
                        <p className="text-[11px] text-slate-400">
                          Filed by {cp.reporter_name}
                          {cp.against_name ? ` against ${cp.against_name}` : ''}
                        </p>
                      </div>
                      <select
                        value={cp.status}
                        onChange={(e) => void handleUpdateComplaint(cp.id, e.target.value)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white font-semibold"
                      >
                        <option value="open">Open</option>
                        <option value="investigating">Investigating</option>
                        <option value="resolved">Resolved</option>
                      </select>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 h-fit">
              <div className="flex items-center gap-2 mb-3">
                <Bell className="w-4 h-4 text-amber-600" />
                <h2 className="text-sm font-bold text-slate-900">Send announcement</h2>
              </div>
              <p className="text-xs leading-relaxed text-slate-500">
                People see it in the app, and it is also emailed from info@laytonstaxi.ca to everyone in the group who has an email address.
              </p>
              <form onSubmit={(e) => void handleSendAnnouncement(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Target Audience</label>
                  <select
                    value={announceRole}
                    onChange={(e) => setAnnounceRole(e.target.value as 'all' | 'driver' | 'customer')}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    <option value="all">All Users (Customers & Drivers)</option>
                    <option value="driver">Drivers Only</option>
                    <option value="customer">Customers Only</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Title</label>
                  <input
                    type="text"
                    required
                    value={announceTitle}
                    onChange={(e) => setAnnounceTitle(e.target.value)}
                    placeholder="Service update or promotion"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Message</label>
                  <textarea
                    rows={4}
                    required
                    value={announceMessage}
                    onChange={(e) => setAnnounceMessage(e.target.value)}
                    placeholder="Write notification message..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  Send in the app and by email
                </button>
              </form>
            </div>
          </div>
        )}

        {/* 9. PLATFORM SETTINGS */}
        {section === 'settings' && (
          <form onSubmit={(e) => void handleSaveSettings(e)} className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <h2 className="text-sm font-bold text-slate-950">Night ride hours</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Nova Scotia time is {nightHours.nowLabel}. Drivers can go online {nightHours.open ? 'right now' : `from ${nightHours.openLabel}`}.
                Customers can book at any hour, but pickup times stay between {nightHours.openLabel} and {nightHours.closeLabel}.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Rides start</label>
                  <input
                    type="time"
                    value={settingsForm.service_open_time || '17:00'}
                    onChange={(e) => setSettingsForm({ ...settingsForm, service_open_time: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Rides end</label>
                  <input
                    type="time"
                    value={settingsForm.service_close_time || '06:00'}
                    onChange={(e) => setSettingsForm({ ...settingsForm, service_close_time: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Default is 5:00 PM until 6:00 AM. A window that passes midnight stays open overnight. Set the same start and end to keep rides open all day. Save settings for the app to pick this up.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Application Name</label>
                <input
                  type="text"
                  value={settingsForm.app_name || ''}
                  onChange={(e) => setSettingsForm({ ...settingsForm, app_name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Currency Code</label>
                <input
                  type="text"
                  value={settingsForm.currency || ''}
                  onChange={(e) => setSettingsForm({ ...settingsForm, currency: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Currency Symbol</label>
                <input
                  type="text"
                  value={settingsForm.currency_symbol || ''}
                  onChange={(e) => setSettingsForm({ ...settingsForm, currency_symbol: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Default Country</label>
                <input
                  type="text"
                  value={settingsForm.country || ''}
                  onChange={(e) => setSettingsForm({ ...settingsForm, country: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Default Search Radius (km)</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={settingsForm.default_search_radius_km || '5'}
                  onChange={(e) => setSettingsForm({ ...settingsForm, default_search_radius_km: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Driver Request Timeout (sec)</label>
                <input
                  type="number"
                  min={10}
                  max={60}
                  value={settingsForm.driver_request_timeout_sec || '20'}
                  onChange={(e) => setSettingsForm({ ...settingsForm, driver_request_timeout_sec: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">GPS Broadcast Interval (sec)</label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={settingsForm.gps_update_interval_sec || '4'}
                  onChange={(e) => setSettingsForm({ ...settingsForm, gps_update_interval_sec: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Stale GPS Threshold (sec)</label>
                <input
                  type="number"
                  min={30}
                  max={3600}
                  value={settingsForm.stale_location_threshold_sec || '180'}
                  onChange={(e) => setSettingsForm({ ...settingsForm, stale_location_threshold_sec: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Phone verification</label>
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
                  Registration codes are sent by Firebase as a plain 6-digit text. The page never shows the code.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Map &amp; Location</h3>
                  <p className="text-xs text-slate-500">
                    Bookings, drivers, and this office all use this city as the map center.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                  <MapIcon className="w-3.5 h-3.5" />
                  Truro map
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Country</label>
                  <select
                    value={settingsForm.map_country_iso2 || ''}
                    onChange={(e) => {
                      const iso2 = e.target.value;
                      const country = mapCountries.find((item) => item.iso2 === iso2);
                      setSettingsForm((prev) => ({
                        ...prev,
                        map_country_iso2: iso2,
                        country: country?.name || prev.country,
                      }));
                      void loadMapCities(iso2).then((cities) => {
                        const city = cities[0];
                        if (city) {
                          setSettingsForm((prev) => ({
                            ...prev,
                            map_city: city.name,
                            map_center_lat: String(city.lat),
                            map_center_lng: String(city.lng),
                          }));
                        }
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select a country…</option>
                    {mapCountries.map((country) => (
                      <option key={country.iso2} value={country.iso2}>
                        {country.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">City</label>
                  <select
                    value={settingsForm.map_city || ''}
                    onChange={(e) => {
                      const name = e.target.value;
                      const city = mapCities.find((item) => item.name === name);
                      setSettingsForm((prev) => ({
                        ...prev,
                        map_city: name,
                        ...(city
                          ? {
                              map_center_lat: String(city.lat),
                              map_center_lng: String(city.lng),
                            }
                          : {}),
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select a city…</option>
                    {(mapCities.length
                      ? mapCities
                      : settingsForm.map_city
                        ? [{ name: settingsForm.map_city, lat: 0, lng: 0, population: 0 }]
                        : []
                    ).map((city) => (
                      <option key={`${city.name}-${city.lat}`} value={city.name}>
                        {city.name}
                        {city.population ? ` · ${Math.round(city.population / 1000)}k` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Default Zoom</label>
                  <select
                    value={settingsForm.map_default_zoom || '13'}
                    onChange={(e) => setSettingsForm({ ...settingsForm, map_default_zoom: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {[10, 11, 12, 13, 14, 15, 16].map((zoom) => (
                      <option key={zoom} value={String(zoom)}>
                        z{zoom}
                        {zoom === 13 ? ' · neighbourhood' : zoom === 11 ? ' · city' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Latitude</label>
                    <input
                      type="text"
                      value={settingsForm.map_center_lat || ''}
                      onChange={(e) => setSettingsForm({ ...settingsForm, map_center_lat: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                      placeholder="25.2854"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Longitude</label>
                    <input
                      type="text"
                      value={settingsForm.map_center_lng || ''}
                      onChange={(e) => setSettingsForm({ ...settingsForm, map_center_lng: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                      placeholder="51.5310"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Map style</label>
                  <select
                    value={settingsForm.map_style || 'streets'}
                    onChange={(e) => setSettingsForm({ ...settingsForm, map_style: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="streets">Street map — real OpenStreetMap tiles</option>
                    <option value="atlas">Built-in map (works without internet)</option>
                  </select>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                    Street map needs internet on each device and loads tiles from the URL below. The
                    self-hosted option renders from data inside the app with no outside requests.
                  </p>
                </div>

                {(settingsForm.map_style || 'streets') !== 'atlas' && (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">Tile URL</label>
                      <input
                        type="text"
                        value={settingsForm.map_tile_url || ''}
                        onChange={(e) => setSettingsForm({ ...settingsForm, map_tile_url: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        placeholder="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        Any XYZ tile server: <code>{'{z}'}</code> <code>{'{x}'}</code>{' '}
                        <code>{'{y}'}</code>, plus <code>{'{s}'}</code> subdomains and{' '}
                        <code>{'{-y}'}</code> for TMS. Point it at your own server to keep tiles
                        in-house.
                      </p>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">Attribution</label>
                      <input
                        type="text"
                        value={settingsForm.map_tile_attribution || ''}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, map_tile_attribution: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        placeholder="© OpenStreetMap contributors"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="grid gap-3 lg:grid-cols-[1fr_300px]">
                <div className="relative h-56 overflow-hidden rounded-xl border border-slate-200">
                  <AidhMapProvider>
                    <AidhMap
                      defaultCenter={{
                        lat: Number(settingsForm.map_center_lat) || config.map_center_lat,
                        lng: Number(settingsForm.map_center_lng) || config.map_center_lng,
                      }}
                      defaultZoom={Number(settingsForm.map_default_zoom) || 13}
                      showAttribution={false}
                      className="h-full w-full"
                    >
                      <MapRecenterController
                        center={{
                          lat: Number(settingsForm.map_center_lat) || config.map_center_lat,
                          lng: Number(settingsForm.map_center_lng) || config.map_center_lng,
                        }}
                        zoom={Number(settingsForm.map_default_zoom) || 13}
                      />
                      <AdvancedMarker
                        position={{
                          lat: Number(settingsForm.map_center_lat) || config.map_center_lat,
                          lng: Number(settingsForm.map_center_lng) || config.map_center_lng,
                        }}
                        title="Map centre"
                      >
                        <Pin background="#0f172a" borderColor="#f59e0b" glyphColor="#f59e0b" />
                      </AdvancedMarker>
                    </AidhMap>
                  </AidhMapProvider>
                  <div className="pointer-events-none absolute left-2 top-2 rounded-md border border-slate-200 bg-white/90 px-2 py-1 text-[10px] font-semibold text-slate-700">
                    {settingsForm.map_city || 'City'}, {settingsForm.country || 'Country'}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  <p className="font-semibold text-slate-900">Map engine status</p>
                  <ul className="mt-2 space-y-1.5">
                    <li className="flex items-center justify-between gap-2">
                      <span>Engine</span>
                      <span className="font-mono-num text-slate-900">v{mapStatus?.version || '1.0'}</span>
                    </li>
                    <li className="flex items-center justify-between gap-2">
                      <span>Places indexed</span>
                      <span className="font-mono-num text-slate-900">
                        {(mapStatus?.places || 0).toLocaleString()}
                      </span>
                    </li>
                    <li className="flex items-center justify-between gap-2">
                      <span>Countries</span>
                      <span className="font-mono-num text-slate-900">{mapStatus?.countries || 0}</span>
                    </li>
                    <li className="flex items-center justify-between gap-2">
                      <span>External map APIs</span>
                      <span className="font-semibold text-emerald-700">none</span>
                    </li>
                  </ul>
                  <p className="mt-3 border-t border-slate-200 pt-2 text-[11px] leading-relaxed">
                    Search, reverse geocoding and routing are computed on this server. Changing
                    the city above instantly moves the customer app, driver app and console.
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">App Logo URL (or upload new)</label>
                <input
                  type="text"
                  value={settingsForm.app_logo || ''}
                  onChange={(e) => setSettingsForm({ ...settingsForm, app_logo: e.target.value })}
                  placeholder="/uploads/profiles/logo.png"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm mb-2"
                />
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
                  className="text-xs text-slate-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Map Data Attribution</label>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900">Map data</p>
                  <p className="text-slate-600 mt-0.5">
                    Base geography © Natural Earth (public domain), place index © GeoNames (CC BY 4.0).
                    Street fabric is generated and served by this installation.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Firebase Cloud Messaging (FCM) Server Key</label>
                <input
                  type="password"
                  value={settingsForm.fcm_server_key || ''}
                  onChange={(e) => setSettingsForm({ ...settingsForm, fcm_server_key: e.target.value })}
                  placeholder="Server key stored securely on backend"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">FCM Web Push VAPID Key</label>
                <input
                  type="text"
                  value={settingsForm.fcm_vapid_key || ''}
                  onChange={(e) => setSettingsForm({ ...settingsForm, fcm_vapid_key: e.target.value })}
                  placeholder="Public VAPID key"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center gap-6">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsForm.notifications_enabled !== '0'}
                  onChange={(e) => setSettingsForm({ ...settingsForm, notifications_enabled: e.target.checked ? '1' : '0' })}
                />
                Enable In-App & Push Notifications
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsForm.sound_alerts_enabled !== '0'}
                  onChange={(e) => setSettingsForm({ ...settingsForm, sound_alerts_enabled: e.target.checked ? '1' : '0' })}
                />
                Enable Driver Ride Request Audio Alerts
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="rounded-lg bg-slate-900 px-6 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {savingSettings ? 'Saving...' : 'Save Platform Settings'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* MODALS */}

      {deleteTarget && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-900/50 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl" role="dialog" aria-modal="true">
            <h3 className="text-base font-bold text-slate-950">
              Delete this {deleteTarget.kind}?
            </h3>
            <p className="mt-2 text-sm font-semibold text-slate-800">
              {deleteTarget.name}
              <span className="font-normal text-slate-500"> · {deleteTarget.mobile}</span>
            </p>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {deleteTarget.kind === 'driver'
                ? 'This removes the driver account and vehicle. They will not be able to sign in. Finished trips stay on the customer record. This cannot be undone.'
                : 'This removes the customer account. They will not be able to sign in, and their bookings are removed. This cannot be undone.'}
            </p>
            {deleteError && (
              <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{deleteError}</p>
            )}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void confirmDeleteAccount()}
                className="min-h-11 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {deleteBusy ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Driver Reject / Suspend Reason Modal */}
      {driverActionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900 capitalize">
              {driverActionTarget.action} Driver: {driverActionTarget.driver.full_name}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Provide a clear reason for the driver notification log.
            </p>
            <textarea
              rows={3}
              value={driverActionReason}
              onChange={(e) => setDriverActionReason(e.target.value)}
              placeholder="Reason (e.g., Expired insurance certificate)"
              className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDriverActionTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleDriverDecision(driverActionTarget.driver.id, driverActionTarget.action, driverActionReason)
                }
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer capitalize"
              >
                Confirm {driverActionTarget.action}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authenticated Private Document Preview Modal */}
      {docPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white shadow-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900 capitalize">{docPreview.title}</h3>
              </div>
              <button type="button" onClick={closeDocPreview} className="text-slate-500 hover:text-slate-900 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 bg-slate-100 flex items-center justify-center min-h-[340px] max-h-[70vh] overflow-auto">
              {docPreview.mime.startsWith('image/') ? (
                <img src={docPreview.blobUrl} alt={docPreview.title} className="max-h-[62vh] rounded shadow" />
              ) : docPreview.mime === 'application/pdf' ? (
                <iframe src={docPreview.blobUrl} title={docPreview.title} className="w-full h-[60vh] rounded border border-slate-300 bg-white" />
              ) : (
                <div className="text-center">
                  <FileText className="w-10 h-10 text-slate-500 mx-auto mb-2" />
                  <p className="text-xs text-slate-600 mb-3">{docPreview.filename}</p>
                  <a
                    href={docPreview.blobUrl}
                    download={docPreview.filename}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Document
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Driver Ride History Modal */}
      {driverRidesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white shadow-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Ride History — {driverRidesModal.driver.full_name}
              </h3>
              <button type="button" onClick={() => setDriverRidesModal(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100 p-4">
              {driverRidesModal.rides.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">No rides recorded for this driver.</p>
              ) : (
                driverRidesModal.rides.map((r) => (
                  <div key={r.id} className="py-3 text-xs flex items-start justify-between gap-3">
                    <div>
                      <p className="font-mono font-bold text-slate-900">
                        {r.booking_code} · {r.status}
                      </p>
                      <p className="text-slate-600 mt-0.5">
                        {r.pickup_address} → {r.destination_address}
                      </p>
                      <p className="text-slate-400 mt-0.5">Customer: {r.customer_name}</p>
                    </div>
                    <span className="font-bold tabular-nums text-slate-900">
                      {formatMoney(r.final_fare ?? r.estimated_fare, sym)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Customer Modal */}
      {editingCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleSaveCustomerEdit(e)}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200 space-y-3"
          >
            <h3 className="text-base font-bold text-slate-900">Edit Customer</h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={custForm.full_name}
                onChange={(e) => setCustForm({ ...custForm, full_name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={custForm.email}
                onChange={(e) => setCustForm({ ...custForm, email: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  value={custForm.city}
                  onChange={(e) => setCustForm({ ...custForm, city: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Country</label>
                <input
                  type="text"
                  value={custForm.country}
                  onChange={(e) => setCustForm({ ...custForm, country: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer Rides Modal */}
      {customerRidesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white shadow-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Ride History — {customerRidesModal.customer.full_name}
              </h3>
              <button type="button" onClick={() => setCustomerRidesModal(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100 p-4">
              {customerRidesModal.rides.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">No rides recorded for this customer.</p>
              ) : (
                customerRidesModal.rides.map((r) => (
                  <div key={r.id} className="py-3 text-xs flex items-start justify-between gap-3">
                    <div>
                      <p className="font-mono font-bold text-slate-900">
                        {r.booking_code} · {r.status}
                      </p>
                      <p className="text-slate-600 mt-0.5">
                        {r.pickup_address} → {r.destination_address}
                      </p>
                      <p className="text-slate-400 mt-0.5">Driver: {r.driver_name || 'Unassigned'}</p>
                    </div>
                    <span className="font-bold tabular-nums text-slate-900">
                      {formatMoney(r.final_fare ?? r.estimated_fare, sym)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Booking Details Modal */}
      {selectedBookingDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl border border-slate-200 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 font-mono">
                {selectedBookingDetail.booking_code}
              </h3>
              <button type="button" onClick={() => setSelectedBookingDetail(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600">
              <strong>Status:</strong> {rideStatusLabel(selectedBookingDetail.status, 'office', selectedBookingDetail.cancellation_reason)} · <strong>Category:</strong> {selectedBookingDetail.category_name}
            </p>
            <p className="text-slate-600">
              <strong>Customer:</strong> {selectedBookingDetail.customer_name} ({selectedBookingDetail.customer_mobile}
              {selectedBookingDetail.customer_email ? `, ${selectedBookingDetail.customer_email}` : ''})
            </p>
            <p className="text-slate-600">
              <strong>Driver:</strong> {selectedBookingDetail.driver_name || 'Unassigned'}{' '}
              {selectedBookingDetail.vehicle_plate ? `(${selectedBookingDetail.vehicle_plate})` : ''}
            </p>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1">
              <p><strong>Pickup time:</strong> {formatPickupAt(selectedBookingDetail.pickup_at || selectedBookingDetail.created_at)}</p>
              <p><strong>Pickup:</strong> {selectedBookingDetail.pickup_address}</p>
              <p><strong>Destination:</strong> {selectedBookingDetail.destination_address}</p>
              <p className="tabular-nums">
                <strong>Distance:</strong> {selectedBookingDetail.actual_distance_km ?? selectedBookingDetail.estimated_distance_km} km ·{' '}
                <strong>Duration:</strong> {selectedBookingDetail.actual_duration_min ?? selectedBookingDetail.estimated_duration_min} min
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 space-y-1 tabular-nums">
              <div className="flex justify-between"><span>Base Fare</span><span>{formatMoney(selectedBookingDetail.base_fare ?? 0, sym)}</span></div>
              <div className="flex justify-between"><span>Distance Fare</span><span>{formatMoney(selectedBookingDetail.distance_fare ?? 0, sym)}</span></div>
              <div className="flex justify-between"><span>Time Fare</span><span>{formatMoney(selectedBookingDetail.time_fare ?? 0, sym)}</span></div>
              <div className="flex justify-between"><span>Waiting / Extra</span><span>{formatMoney((selectedBookingDetail.waiting_fare ?? 0) + (selectedBookingDetail.additional_charges ?? 0), sym)}</span></div>
              <div className="flex justify-between"><span>Cancellation Fee</span><span>{formatMoney(selectedBookingDetail.cancellation_fee ?? 0, sym)}</span></div>
              <div className="flex justify-between font-bold text-sm pt-2 border-t border-slate-200">
                <span>Total</span>
                <span>{formatMoney(selectedBookingDetail.total_fare ?? selectedBookingDetail.final_fare ?? selectedBookingDetail.estimated_fare, sym)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {officeAlerts[0] && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/50 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-700">New booking</p>
            <h3 className="mt-1 text-lg font-bold text-slate-950">{officeAlerts[0].customer_name}</h3>
            <p className="mt-1 text-sm text-slate-600">{officeAlerts[0].booking_code}{officeAlerts[0].category_name ? ` · ${officeAlerts[0].category_name}` : ''}</p>
            <div className="mt-4 space-y-2 text-sm text-slate-800">
              <p><span className="text-slate-500">Phone</span><br />{officeAlerts[0].customer_phone || 'Not given'}</p>
              <p><span className="text-slate-500">Email</span><br />{officeAlerts[0].customer_email || 'Not given'}</p>
              <p><span className="text-slate-500">Pickup time</span><br />{officeAlerts[0].requested_at ? formatPickupAt(officeAlerts[0].requested_at) : 'Just now'}</p>
              <p><span className="text-slate-500">Pickup</span><br />{officeAlerts[0].pickup_address}</p>
              <p><span className="text-slate-500">Drop-off</span><br />{officeAlerts[0].destination_address}</p>
            </div>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setOfficeAlerts((prev) => prev.slice(1))}
                className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Later{officeAlerts.length > 1 ? ` (${officeAlerts.length - 1} more)` : ''}
              </button>
              <button
                type="button"
                onClick={() => {
                  const alert = officeAlerts[0];
                  void openAssignModal({
                    id: alert.ride_id,
                    booking_code: alert.booking_code,
                    pickup_address: alert.pickup_address,
                  });
                }}
                className="min-h-11 rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 cursor-pointer hover:bg-amber-300"
              >
                Choose a driver
              </button>
            </div>
          </div>
        </div>
      )}

      {addingDriver && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center">
          <form onSubmit={(e) => void handleCreateDriver(e)} className="max-h-[90dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-950">Add a driver</h3>
            <p className="text-xs text-slate-500">They sign in with this phone number. They cannot register on their own.</p>
            <input required value={newDriver.full_name} onChange={(e) => setNewDriver({ ...newDriver, full_name: e.target.value })} placeholder="Full name" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            <input required value={newDriver.mobile} onChange={(e) => setNewDriver({ ...newDriver, mobile: e.target.value })} placeholder="Phone, 10 digits" inputMode="tel" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            <input value={newDriver.email} onChange={(e) => setNewDriver({ ...newDriver, email: e.target.value })} placeholder="Email, optional" type="email" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            <input required value={newDriver.password} onChange={(e) => setNewDriver({ ...newDriver, password: e.target.value })} placeholder="Password, at least 6 characters" type="text" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            <select required value={newDriver.vehicle_category_id} onChange={(e) => setNewDriver({ ...newDriver, vehicle_category_id: e.target.value })} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm">
              <option value="">Vehicle type</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>{cat.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input required value={newDriver.make} onChange={(e) => setNewDriver({ ...newDriver, make: e.target.value })} placeholder="Make" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              <input required value={newDriver.model} onChange={(e) => setNewDriver({ ...newDriver, model: e.target.value })} placeholder="Model" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              <input required value={newDriver.year} onChange={(e) => setNewDriver({ ...newDriver, year: e.target.value })} placeholder="Year" inputMode="numeric" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              <input required value={newDriver.color} onChange={(e) => setNewDriver({ ...newDriver, color: e.target.value })} placeholder="Color" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input required value={newDriver.registration_number} onChange={(e) => setNewDriver({ ...newDriver, registration_number: e.target.value })} placeholder="Plate" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              <input required value={newDriver.passenger_seats} onChange={(e) => setNewDriver({ ...newDriver, passenger_seats: e.target.value })} placeholder="Seats" inputMode="numeric" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAddingDriver(false)} className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold cursor-pointer">Cancel</button>
              <button type="submit" className="min-h-11 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white cursor-pointer">Save driver</button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Driver Assignment Modal */}
      {assignModalRide && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleManualAssign(e)}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Choose a driver · {assignModalRide.booking_code}
            </h3>
            <p className="text-xs text-slate-600">
              Pickup: {assignModalRide.pickup_address}
            </p>
            <select
              required
              value={assignDriverId}
              onChange={(e) => setAssignDriverId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
            >
              <option value="">Select available approved driver...</option>
              {assignableDrivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name} · {d.mobile} · {d.category_name} ({d.registration_number}) {d.is_online ? '· Online' : '· Offline'}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAssignModalRide(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                Send this driver
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Vehicle Category & Fare Modal */}
      {editingCategory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleSaveCategory(e)}
            className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-base font-bold text-slate-900">
              {isNewCategory ? 'Add Vehicle Category' : `Edit ${editingCategory.name}`}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Category Name</label>
                <input
                  type="text"
                  required
                  value={editingCategory.name || ''}
                  onChange={(e) => setEditingCategory({ ...editingCategory, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Icon Style</label>
                <select
                  value={editingCategory.icon_key || 'sedan'}
                  onChange={(e) => setEditingCategory({ ...editingCategory, icon_key: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="economy">Economy</option>
                  <option value="standard">Standard</option>
                  <option value="sedan">Sedan</option>
                  <option value="suv">SUV</option>
                  <option value="premium">Premium</option>
                  <option value="van">Van</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  required
                  value={editingCategory.description || ''}
                  onChange={(e) => setEditingCategory({ ...editingCategory, description: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Passenger Capacity</label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={editingCategory.passenger_capacity ?? 4}
                  onChange={(e) => setEditingCategory({ ...editingCategory, passenger_capacity: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={editingCategory.status || 'active'}
                  onChange={(e) => setEditingCategory({ ...editingCategory, status: e.target.value as 'active' | 'inactive' })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Base Fare ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingCategory.base_fare ?? 0}
                  onChange={(e) => setEditingCategory({ ...editingCategory, base_fare: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Per km Rate ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingCategory.per_km_rate ?? 0}
                  onChange={(e) => setEditingCategory({ ...editingCategory, per_km_rate: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Per Minute Rate ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingCategory.per_minute_rate ?? 0}
                  onChange={(e) => setEditingCategory({ ...editingCategory, per_minute_rate: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Minimum Fare ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingCategory.minimum_fare ?? 0}
                  onChange={(e) => setEditingCategory({ ...editingCategory, minimum_fare: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Waiting Charge / min ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingCategory.waiting_charge_per_min ?? 0}
                  onChange={(e) => setEditingCategory({ ...editingCategory, waiting_charge_per_min: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cancellation Charge ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingCategory.cancellation_charge ?? 0}
                  onChange={(e) => setEditingCategory({ ...editingCategory, cancellation_charge: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Additional Charges ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingCategory.additional_charges ?? 0}
                  onChange={(e) => setEditingCategory({ ...editingCategory, additional_charges: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingCategory(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Save Category
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
