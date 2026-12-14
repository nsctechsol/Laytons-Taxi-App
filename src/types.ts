export type PortalRole = 'customer' | 'driver' | 'admin';

export interface PlatformConfig {
  app_name: string;
  app_logo: string;
  currency: string;
  currency_symbol: string;
  country: string;
  city?: string;
  default_search_radius_km: number;
  driver_request_timeout_sec: number;
  gps_update_interval_sec: number;
  notifications_enabled: boolean;
  sound_alerts_enabled: boolean;
  fcm_vapid_key: string;
  maps_api_key: string;
  /** Self-hosted map engine metadata (server resolved). */
  map_engine?: string;
  /** 'streets' = raster tiles like a normal map app, 'atlas' = self-hosted vectors. */
  map_style?: 'streets' | 'atlas';
  map_tile_url?: string;
  map_tile_attribution?: string;
  map_tile_max_zoom?: number;
  map_center_lat: number;
  map_center_lng: number;
  map_default_zoom: number;
  map_city: string;
  map_country: string;
  map_country_iso2?: string;
  /** Nova Scotia night-ride window, 24-hour "HH:MM". */
  service_open_time?: string;
  service_close_time?: string;
}

export interface AuthUser {
  id: number;
  role: PortalRole;
  full_name: string;
  mobile: string;
  email: string | null;
  profile_picture: string | null;
  status?: string;
  customer_id?: number;
  driver_id?: number;
  approval_status?: 'pending' | 'approved' | 'rejected' | 'suspended';
}

export interface VehicleCategory {
  id: number;
  name: string;
  description: string;
  icon_key: string;
  passenger_capacity: number;
  status: 'active' | 'inactive';
  base_fare: number;
  per_km_rate: number;
  per_minute_rate: number;
  minimum_fare: number;
  waiting_charge_per_min: number;
  cancellation_charge: number;
  additional_charges: number;
}

export interface FareEstimate {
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

export interface NearbyDriver {
  driver_id: number;
  first_name: string;
  average_rating: number;
  latitude: number;
  longitude: number;
  heading: number;
  category_id: number;
  category_name: string;
  icon_key: string;
  vehicle_label: string;
  distance_km: number;
}

export interface Ride {
  id: number;
  booking_code: string;
  customer_id: number;
  driver_id: number | null;
  vehicle_id: number | null;
  vehicle_category_id: number;
  category_name?: string;
  icon_key?: string;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  destination_address: string;
  destination_lat: number;
  destination_lng: number;
  estimated_distance_km: number;
  estimated_duration_min: number;
  estimated_fare: number;
  actual_distance_km?: number | null;
  actual_duration_min?: number | null;
  waiting_minutes?: number;
  final_fare?: number | null;
  status:
    | 'Searching for Driver'
    | 'Driver Assigned'
    | 'Driver Accepted'
    | 'Driver Arriving'
    | 'Driver Arrived'
    | 'Trip Started'
    | 'Trip Completed'
    | 'Cancelled'
    | 'No Driver Available';
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  customer_name?: string;
  customer_mobile?: string;
  customer_email?: string | null;
  customer_photo?: string | null;
  customer_rating?: number;
  driver_name?: string | null;
  driver_mobile?: string | null;
  driver_photo?: string | null;
  driver_rating?: number | null;
  vehicle_make?: string | null;
  vehicle_model?: string | null;
  vehicle_year?: number | null;
  vehicle_color?: string | null;
  vehicle_plate?: string | null;
  driver_lat?: number | null;
  driver_lng?: number | null;
  driver_heading?: number | null;
  driver_speed?: number | null;
  base_fare?: number | null;
  distance_fare?: number | null;
  time_fare?: number | null;
  waiting_fare?: number | null;
  cancellation_fee?: number | null;
  additional_charges?: number | null;
  minimum_fare_applied?: number | boolean | null;
  total_fare?: number | null;
  receipts?: ReceiptDelivery[];
  my_rating?: number | null;
  pickup_at?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface IncomingRequest {
  request_id: number;
  ride_id: number;
  booking_code: string;
  customer_first_name: string;
  category_name: string;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  destination_address: string;
  destination_lat: number;
  destination_lng: number;
  distance_to_pickup_km: number;
  estimated_distance_km: number;
  estimated_duration_min: number;
  estimated_fare: number;
  timeout_sec: number;
  remaining_sec?: number;
  client_deadline_ms?: number;
  expires_at: string;
}

export interface ReceiptDelivery {
  channel: 'email' | 'sms';
  party: 'customer' | 'driver';
  recipient: string | null;
  status: 'sent' | 'failed' | 'skipped' | 'not_configured';
  reason: string | null;
  fare_total?: number;
  created_at: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  type: string;
  ride_id: number | null;
  is_read: number;
  created_at: string;
}
