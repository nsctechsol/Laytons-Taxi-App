-- Aidh Taxi App — Production MySQL 8.0 Database Schema
-- 22 Normalized Tables with Foreign Keys, Spatial/Geo Indexes, and Default Configuration

CREATE DATABASE IF NOT EXISTS aidh_taxi CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE aidh_taxi;

-- 1. Core Users
CREATE TABLE users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role ENUM('customer', 'driver', 'admin') NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  mobile VARCHAR(30) NOT NULL UNIQUE,
  email VARCHAR(160) NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  profile_picture VARCHAR(255) NULL,
  mobile_verified TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('active', 'pending', 'suspended', 'rejected') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_role_status (role, status)
) ENGINE=InnoDB;

-- 2. Customers
CREATE TABLE customers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  country VARCHAR(80) NOT NULL DEFAULT 'United States',
  city VARCHAR(80) NOT NULL DEFAULT '',
  average_rating DECIMAL(3,2) NOT NULL DEFAULT 5.00,
  total_rides INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_customers_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 3. Drivers
CREATE TABLE drivers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  nationality VARCHAR(80) NOT NULL,
  city VARCHAR(80) NOT NULL,
  residential_address VARCHAR(255) NOT NULL,
  approval_status ENUM('pending', 'approved', 'rejected', 'suspended') NOT NULL DEFAULT 'pending',
  is_online TINYINT(1) NOT NULL DEFAULT 0,
  is_busy TINYINT(1) NOT NULL DEFAULT 0,
  average_rating DECIMAL(3,2) NOT NULL DEFAULT 5.00,
  total_rides INT UNSIGNED NOT NULL DEFAULT 0,
  total_earnings DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  approved_at TIMESTAMP NULL,
  approved_by BIGINT UNSIGNED NULL,
  rejection_reason VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_drivers_dispatch (approval_status, is_online, is_busy),
  CONSTRAINT fk_drivers_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 4. Vehicle Categories
CREATE TABLE vehicle_categories (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(60) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL,
  icon_key VARCHAR(40) NOT NULL DEFAULT 'sedan',
  passenger_capacity TINYINT UNSIGNED NOT NULL DEFAULT 4,
  status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 5. Fare Settings
CREATE TABLE fare_settings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vehicle_category_id INT UNSIGNED NOT NULL UNIQUE,
  base_fare DECIMAL(10,2) NOT NULL DEFAULT 3.50,
  per_km_rate DECIMAL(10,2) NOT NULL DEFAULT 1.50,
  per_minute_rate DECIMAL(10,2) NOT NULL DEFAULT 0.30,
  minimum_fare DECIMAL(10,2) NOT NULL DEFAULT 6.00,
  waiting_charge_per_min DECIMAL(10,2) NOT NULL DEFAULT 0.25,
  cancellation_charge DECIMAL(10,2) NOT NULL DEFAULT 3.00,
  additional_charges DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fare_category FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 6. Vehicles
CREATE TABLE vehicles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  driver_id BIGINT UNSIGNED NOT NULL,
  category_id INT UNSIGNED NOT NULL,
  make VARCHAR(80) NOT NULL,
  model VARCHAR(80) NOT NULL,
  year SMALLINT UNSIGNED NOT NULL,
  color VARCHAR(40) NOT NULL,
  registration_number VARCHAR(40) NOT NULL UNIQUE,
  passenger_seats TINYINT UNSIGNED NOT NULL DEFAULT 4,
  vehicle_photo VARCHAR(255) NULL,
  registration_doc VARCHAR(255) NULL,
  approval_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  is_primary TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_vehicles_driver_cat (driver_id, category_id, approval_status),
  CONSTRAINT fk_vehicles_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE,
  CONSTRAINT fk_vehicles_category FOREIGN KEY (category_id) REFERENCES vehicle_categories(id)
) ENGINE=InnoDB;

-- 7. Driver Documents
CREATE TABLE driver_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  driver_id BIGINT UNSIGNED NOT NULL,
  document_type ENUM('driving_license', 'vehicle_registration', 'insurance', 'identity') NOT NULL,
  file_path VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  verification_status ENUM('pending', 'verified', 'rejected') NOT NULL DEFAULT 'pending',
  notes VARCHAR(255) NULL,
  verified_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_driver_doc_type (driver_id, document_type),
  CONSTRAINT fk_docs_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 8. Driver Locations (Latest GPS Position)
CREATE TABLE driver_locations (
  driver_id BIGINT UNSIGNED PRIMARY KEY,
  latitude DECIMAL(10,7) NOT NULL,
  longitude DECIMAL(10,7) NOT NULL,
  heading DECIMAL(6,2) NULL DEFAULT 0,
  speed_kmh DECIMAL(6,2) NULL DEFAULT 0,
  accuracy_meters DECIMAL(8,2) NULL DEFAULT 10,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_driver_loc_coords (latitude, longitude, updated_at),
  CONSTRAINT fk_loc_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 9. Rides
CREATE TABLE rides (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_code VARCHAR(24) NOT NULL UNIQUE,
  customer_id BIGINT UNSIGNED NOT NULL,
  driver_id BIGINT UNSIGNED NULL,
  vehicle_id BIGINT UNSIGNED NULL,
  vehicle_category_id INT UNSIGNED NOT NULL,
  pickup_address VARCHAR(255) NOT NULL,
  pickup_lat DECIMAL(10,7) NOT NULL,
  pickup_lng DECIMAL(10,7) NOT NULL,
  destination_address VARCHAR(255) NOT NULL,
  destination_lat DECIMAL(10,7) NOT NULL,
  destination_lng DECIMAL(10,7) NOT NULL,
  estimated_distance_km DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  estimated_duration_min DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  estimated_fare DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  actual_distance_km DECIMAL(10,2) NULL,
  actual_duration_min DECIMAL(10,2) NULL,
  waiting_minutes DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  final_fare DECIMAL(10,2) NULL,
  status ENUM(
    'Searching for Driver',
    'Driver Assigned',
    'Driver Accepted',
    'Driver Arriving',
    'Driver Arrived',
    'Trip Started',
    'Trip Completed',
    'Cancelled',
    'No Driver Available'
  ) NOT NULL DEFAULT 'Searching for Driver',
  cancelled_by ENUM('customer', 'driver', 'admin', 'system') NULL,
  cancellation_reason VARCHAR(255) NULL,
  accepted_at TIMESTAMP NULL,
  arrived_at TIMESTAMP NULL,
  started_at TIMESTAMP NULL,
  completed_at TIMESTAMP NULL,
  cancelled_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_rides_status_created (status, created_at),
  INDEX idx_rides_customer (customer_id, created_at),
  INDEX idx_rides_driver (driver_id, status),
  CONSTRAINT fk_rides_customer FOREIGN KEY (customer_id) REFERENCES customers(id),
  CONSTRAINT fk_rides_driver FOREIGN KEY (driver_id) REFERENCES drivers(id),
  CONSTRAINT fk_rides_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
  CONSTRAINT fk_rides_category FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories(id)
) ENGINE=InnoDB;

-- 10. Ride Requests (Dispatch Queue)
CREATE TABLE ride_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ride_id BIGINT UNSIGNED NOT NULL,
  driver_id BIGINT UNSIGNED NOT NULL,
  distance_to_pickup_km DECIMAL(8,2) NOT NULL,
  status ENUM('queued', 'sent', 'accepted', 'rejected', 'expired', 'superseded') NOT NULL DEFAULT 'queued',
  expires_at TIMESTAMP NULL,
  responded_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_req_driver_status (driver_id, status),
  INDEX idx_req_ride_status (ride_id, status),
  CONSTRAINT fk_req_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
  CONSTRAINT fk_req_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 11. Ride Status History
CREATE TABLE ride_status_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ride_id BIGINT UNSIGNED NOT NULL,
  status VARCHAR(60) NOT NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  notes VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_hist_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 12. Ride Tracking (GPS Breadcrumbs During Active Rides)
CREATE TABLE ride_tracking (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ride_id BIGINT UNSIGNED NOT NULL,
  driver_id BIGINT UNSIGNED NOT NULL,
  latitude DECIMAL(10,7) NOT NULL,
  longitude DECIMAL(10,7) NOT NULL,
  heading DECIMAL(6,2) NULL DEFAULT 0,
  speed_kmh DECIMAL(6,2) NULL DEFAULT 0,
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_tracking_ride_time (ride_id, recorded_at),
  CONSTRAINT fk_track_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
  CONSTRAINT fk_track_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 13. Fare Transactions
CREATE TABLE fare_transactions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ride_id BIGINT UNSIGNED NOT NULL UNIQUE,
  base_fare DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  distance_fare DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  time_fare DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  waiting_fare DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  cancellation_fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  additional_charges DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  minimum_fare_applied TINYINT(1) NOT NULL DEFAULT 0,
  total_fare DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_fare_tx_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 14. Payments
CREATE TABLE payments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ride_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  payment_method ENUM('cash', 'card', 'wallet') NOT NULL DEFAULT 'cash',
  payment_status ENUM('pending', 'paid', 'refunded', 'failed') NOT NULL DEFAULT 'paid',
  transaction_ref VARCHAR(100) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pay_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
  CONSTRAINT fk_pay_customer FOREIGN KEY (customer_id) REFERENCES customers(id)
) ENGINE=InnoDB;

-- 15. Notifications
CREATE TABLE notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  target_role ENUM('customer', 'driver', 'admin', 'all') NOT NULL DEFAULT 'customer',
  title VARCHAR(140) NOT NULL,
  message TEXT NOT NULL,
  type VARCHAR(60) NOT NULL DEFAULT 'general',
  ride_id BIGINT UNSIGNED NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_notif_user_read (user_id, is_read, created_at)
) ENGINE=InnoDB;

-- 16. Device Tokens (FCM)
CREATE TABLE device_tokens (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  token VARCHAR(255) NOT NULL UNIQUE,
  platform ENUM('web', 'android', 'ios') NOT NULL DEFAULT 'web',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_token_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 17. Ratings
CREATE TABLE ratings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ride_id BIGINT UNSIGNED NOT NULL,
  rater_user_id BIGINT UNSIGNED NOT NULL,
  rated_user_id BIGINT UNSIGNED NOT NULL,
  rater_role ENUM('customer', 'driver') NOT NULL,
  stars TINYINT UNSIGNED NOT NULL,
  review TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rating_ride_rater (ride_id, rater_user_id),
  CONSTRAINT fk_rate_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 18. Complaints
CREATE TABLE complaints (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ride_id BIGINT UNSIGNED NOT NULL,
  reporter_user_id BIGINT UNSIGNED NOT NULL,
  against_user_id BIGINT UNSIGNED NULL,
  subject VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  status ENUM('open', 'investigating', 'resolved') NOT NULL DEFAULT 'open',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_comp_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 19. Admin Users
CREATE TABLE admin_users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  permission_level ENUM('super_admin', 'dispatcher', 'reviewer') NOT NULL DEFAULT 'super_admin',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_admin_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 20. Admin Settings
CREATE TABLE admin_settings (
  setting_key VARCHAR(80) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 21. OTP Verifications
CREATE TABLE otp_verifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  mobile VARCHAR(30) NOT NULL,
  purpose ENUM('register', 'login', 'reset_password') NOT NULL,
  otp_hash VARCHAR(255) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  verified_at TIMESTAMP NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_otp_mobile_purpose (mobile, purpose, expires_at)
) ENGINE=InnoDB;

-- 22. Activity Logs
CREATE TABLE activity_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60) NULL,
  entity_id BIGINT UNSIGNED NULL,
  details TEXT NULL,
  ip_address VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Default Vehicle Categories & Fares
INSERT INTO vehicle_categories (name, description, icon_key, passenger_capacity, status, sort_order) VALUES
('Economy', 'Affordable everyday compact rides', 'economy', 4, 'active', 1),
('Standard', 'Reliable city sedan for daily commutes', 'standard', 4, 'active', 2),
('Sedan', 'Comfortable mid-size sedan with extra legroom', 'sedan', 4, 'active', 3),
('SUV', 'Spacious sport utility vehicle for groups & luggage', 'suv', 6, 'active', 4),
('Premium', 'Executive black-car service with top-rated drivers', 'premium', 4, 'active', 5),
('Van', 'Large passenger van for families & airport transfers', 'van', 8, 'active', 6);

INSERT INTO fare_settings (vehicle_category_id, base_fare, per_km_rate, per_minute_rate, minimum_fare, waiting_charge_per_min, cancellation_charge, additional_charges) VALUES
(1, 2.50, 1.15, 0.22, 5.00, 0.20, 2.50, 0.00),
(2, 3.25, 1.40, 0.28, 6.50, 0.25, 3.00, 0.00),
(3, 4.00, 1.65, 0.32, 8.00, 0.30, 3.50, 0.00),
(4, 5.50, 2.10, 0.40, 10.50, 0.40, 4.50, 0.00),
(5, 7.50, 2.85, 0.55, 15.00, 0.50, 6.00, 1.50),
(6, 6.50, 2.40, 0.45, 12.00, 0.45, 5.00, 0.00);

INSERT INTO admin_settings (setting_key, setting_value) VALUES
('app_name', 'Aidh Taxi App'),
('app_logo', ''),
('currency', 'USD'),
('currency_symbol', '$'),
('country', 'Qatar'),
('map_city', 'Doha'),
('map_country_iso2', 'QA'),
('map_center_lat', '25.2854'),
('map_center_lng', '51.5310'),
('map_default_zoom', '13'),
('default_search_radius_km', '5'),
('driver_request_timeout_sec', '60'),
('gps_update_interval_sec', '4'),
('stale_location_threshold_sec', '180'),
('map_api_key', ''),
('fcm_server_key', ''),
('fcm_vapid_key', ''),
('notifications_enabled', '1'),
('sound_alerts_enabled', '1'),
('otp_mode', 'sandbox');
