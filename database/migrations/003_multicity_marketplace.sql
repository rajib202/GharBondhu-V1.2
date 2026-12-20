-- GharBondhu Migration 003: Multi-City Marketplace Schema Upgrade (MySQL 8.0+ / MariaDB 10.6+)
-- SAFE & NON-DESTRUCTIVE:
--   • Preserves all existing tables and customer/partner/booking/property records.
--   • Adds new normalized location, city-admin, provider coverage, pricing, commission & payout tables.
--   • Adds nullable city_id / service_area_id / needs_location_review columns without guessing legacy data.
--   • Compatible with both MySQL 8.0+ and MariaDB 10.6+ (idempotent dynamic ALTER guards).

-- 1. Location Hierarchy: Country -> State -> City -> Service Area -> Pincode
CREATE TABLE IF NOT EXISTS states (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  country VARCHAR(80) NOT NULL DEFAULT 'India',
  name VARCHAR(100) NOT NULL,
  code VARCHAR(16) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_states_country_name (country, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cities (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  state_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(120) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  launch_order INT NOT NULL DEFAULT 100,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cities_slug (slug),
  UNIQUE KEY uq_cities_state_name (state_id, name),
  INDEX idx_cities_active (is_active, launch_order),
  CONSTRAINT fk_cities_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS service_areas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  city_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(140) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_area_city_slug (city_id, slug),
  INDEX idx_area_city_active (city_id, is_active),
  CONSTRAINT fk_service_areas_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pincodes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  city_id BIGINT UNSIGNED NOT NULL,
  service_area_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(12) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_pincode_area_code (service_area_id, code),
  INDEX idx_pincodes_code (code),
  CONSTRAINT fk_pincodes_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE,
  CONSTRAINT fk_pincodes_area FOREIGN KEY (service_area_id) REFERENCES service_areas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. City Administrators (strictly scoped to one assigned city)
CREATE TABLE IF NOT EXISTS city_admins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NOT NULL,
  can_approve_providers TINYINT(1) NOT NULL DEFAULT 1,
  can_manage_pricing TINYINT(1) NOT NULL DEFAULT 0,
  can_manage_complaints TINYINT(1) NOT NULL DEFAULT 1,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_city_admins_user (user_id),
  INDEX idx_city_admins_city (city_id, is_active),
  CONSTRAINT fk_city_admins_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_city_admins_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT,
  CONSTRAINT fk_city_admins_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Provider Coverage, Offered Services & Availability
CREATE TABLE IF NOT EXISTS provider_service_areas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NOT NULL,
  service_area_id BIGINT UNSIGNED NOT NULL,
  approval_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_psa_provider_area (provider_id, service_area_id),
  INDEX idx_psa_city_area (city_id, service_area_id, approval_status),
  CONSTRAINT fk_psa_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_psa_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE,
  CONSTRAINT fk_psa_area FOREIGN KEY (service_area_id) REFERENCES service_areas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_services (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  service_id BIGINT UNSIGNED NOT NULL,
  custom_price DECIMAL(10,2) NULL,
  pricing_type ENUM('fixed', 'quotation') NOT NULL DEFAULT 'fixed',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ps_provider_service (provider_id, service_id),
  INDEX idx_ps_service_active (service_id, is_active),
  CONSTRAINT fk_ps_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ps_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_availability (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  day_of_week TINYINT UNSIGNED NOT NULL,
  start_time VARCHAR(8) NOT NULL DEFAULT '08:00',
  end_time VARCHAR(8) NOT NULL DEFAULT '19:00',
  is_available TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_pa_provider_day (provider_id, day_of_week),
  CONSTRAINT fk_pa_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. City-Level Service Availability & Pricing
CREATE TABLE IF NOT EXISTS city_services (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  city_id BIGINT UNSIGNED NOT NULL,
  service_id BIGINT UNSIGNED NOT NULL,
  is_available TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cs_city_service (city_id, service_id),
  CONSTRAINT fk_cs_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS city_service_pricing (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  city_id BIGINT UNSIGNED NOT NULL,
  service_id BIGINT UNSIGNED NOT NULL,
  starting_price DECIMAL(10,2) NOT NULL,
  pricing_type ENUM('fixed', 'quotation') NOT NULL DEFAULT 'fixed',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_csp_city_service (city_id, service_id),
  CONSTRAINT fk_csp_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE,
  CONSTRAINT fk_csp_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Marketplace Commission Rules, Earnings Ledger & Confirmed Manual Payouts
CREATE TABLE IF NOT EXISTS platform_commission_rules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scope ENUM('global', 'city', 'category', 'provider') NOT NULL DEFAULT 'global',
  city_id BIGINT UNSIGNED NULL,
  category VARCHAR(80) NULL,
  provider_id BIGINT UNSIGNED NULL,
  platform_percent DECIMAL(5,2) NOT NULL DEFAULT 20.00,
  provider_percent DECIMAL(5,2) NOT NULL DEFAULT 80.00,
  label VARCHAR(160) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_pcr_scope (scope, is_active),
  INDEX idx_pcr_city (city_id),
  INDEX idx_pcr_provider (provider_id),
  CONSTRAINT fk_pcr_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE,
  CONSTRAINT fk_pcr_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pcr_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_earnings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  provider_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NULL,
  gross_amount DECIMAL(10,2) NOT NULL,
  platform_percent DECIMAL(5,2) NOT NULL,
  platform_commission DECIMAL(10,2) NOT NULL,
  provider_earning DECIMAL(10,2) NOT NULL,
  commission_rule_desc VARCHAR(180) NOT NULL,
  payment_status ENUM('Pending', 'Paid') NOT NULL DEFAULT 'Pending',
  commission_status ENUM('Accrued', 'Settled') NOT NULL DEFAULT 'Accrued',
  payout_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pe_booking (booking_id),
  INDEX idx_pe_provider (provider_id, payment_status),
  INDEX idx_pe_city (city_id),
  CONSTRAINT fk_pe_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_pe_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pe_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_payouts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NULL,
  amount DECIMAL(10,2) NOT NULL,
  payment_method ENUM('upi', 'bank_transfer', 'cash') NOT NULL DEFAULT 'upi',
  payment_reference VARCHAR(120) NOT NULL,
  confirmed_by BIGINT UNSIGNED NOT NULL,
  notes VARCHAR(255) NULL,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pp_provider (provider_id, paid_at),
  INDEX idx_pp_city (city_id),
  CONSTRAINT fk_pp_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pp_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL,
  CONSTRAINT fk_pp_admin FOREIGN KEY (confirmed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Unavailable Service / Expansion Area Requests
CREATE TABLE IF NOT EXISTS service_area_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  requester_name VARCHAR(120) NOT NULL,
  requester_phone VARCHAR(24) NOT NULL,
  city_id BIGINT UNSIGNED NULL,
  city_name VARCHAR(100) NOT NULL,
  service_area_id BIGINT UNSIGNED NULL,
  area_name VARCHAR(120) NOT NULL,
  service_id BIGINT UNSIGNED NULL,
  service_name VARCHAR(140) NOT NULL,
  notes VARCHAR(500) NULL,
  status ENUM('Open', 'Reviewed', 'Launched') NOT NULL DEFAULT 'Open',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sar_status (status, created_at),
  INDEX idx_sar_city (city_id),
  CONSTRAINT fk_sar_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_sar_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL,
  CONSTRAINT fk_sar_area FOREIGN KEY (service_area_id) REFERENCES service_areas(id) ON DELETE SET NULL,
  CONSTRAINT fk_sar_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Additive, non-destructive column upgrades on existing tables
--    Legacy rows are NEVER guessed or deleted; missing city/area rows are flagged with needs_location_review = 1.

ALTER TABLE users
  MODIFY COLUMN role ENUM('customer', 'partner', 'city_admin', 'admin') NOT NULL DEFAULT 'customer';

ALTER TABLE bookings
  MODIFY COLUMN status ENUM('Pending', 'Confirmed', 'Partner Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled', 'Rejected') NOT NULL DEFAULT 'Pending';

ALTER TABLE booking_status_history
  MODIFY COLUMN to_status ENUM('Pending', 'Confirmed', 'Partner Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled', 'Rejected') NOT NULL;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'services' AND column_name = 'pricing_type');
SET @sql := IF(@col_exists = 0, "ALTER TABLE services ADD COLUMN pricing_type ENUM('fixed', 'quotation') NOT NULL DEFAULT 'fixed' AFTER price_unit", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'city_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN city_id BIGINT UNSIGNED NULL AFTER user_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'profile_photo_url');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN profile_photo_url VARCHAR(255) NULL AFTER bio', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'bank_account_name');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN bank_account_name VARCHAR(120) NULL AFTER profile_photo_url', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'bank_account_last4');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN bank_account_last4 VARCHAR(16) NULL AFTER bank_account_name', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'ifsc_code');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN ifsc_code VARCHAR(20) NULL AFTER bank_account_last4', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'upi_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN upi_id VARCHAR(120) NULL AFTER ifsc_code', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'working_hours');
SET @sql := IF(@col_exists = 0, "ALTER TABLE partner_profiles ADD COLUMN working_hours VARCHAR(60) NOT NULL DEFAULT '08:00 - 19:00' AFTER upi_id", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'availability_status');
SET @sql := IF(@col_exists = 0, "ALTER TABLE partner_profiles ADD COLUMN availability_status ENUM('available', 'busy', 'offline') NOT NULL DEFAULT 'available' AFTER working_hours", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'needs_location_review');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN needs_location_review TINYINT(1) NOT NULL DEFAULT 0 AFTER availability_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'city_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE properties ADD COLUMN city_id BIGINT UNSIGNED NULL AFTER city', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'service_area_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE properties ADD COLUMN service_area_id BIGINT UNSIGNED NULL AFTER city_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'needs_location_review');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE properties ADD COLUMN needs_location_review TINYINT(1) NOT NULL DEFAULT 0 AFTER service_area_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'city_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE bookings ADD COLUMN city_id BIGINT UNSIGNED NULL AFTER property_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'service_area_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE bookings ADD COLUMN service_area_id BIGINT UNSIGNED NULL AFTER city_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'pricing_type');
SET @sql := IF(@col_exists = 0, "ALTER TABLE bookings ADD COLUMN pricing_type ENUM('fixed', 'quotation') NOT NULL DEFAULT 'fixed' AFTER quoted_amount", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'needs_location_review');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE bookings ADD COLUMN needs_location_review TINYINT(1) NOT NULL DEFAULT 0 AFTER pricing_type', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'notifications' AND column_name = 'city_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE notifications ADD COLUMN city_id BIGINT UNSIGNED NULL AFTER user_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'complaints' AND column_name = 'city_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE complaints ADD COLUMN city_id BIGINT UNSIGNED NULL AFTER booking_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Flag pre-existing legacy rows whose city_id / service_area_id is still NULL (never guess!)
UPDATE partner_profiles SET needs_location_review = 1 WHERE city_id IS NULL;
UPDATE properties SET needs_location_review = 1 WHERE city_id IS NULL OR service_area_id IS NULL;
UPDATE bookings SET needs_location_review = 1 WHERE city_id IS NULL OR service_area_id IS NULL;
