-- GharBondhu Migration 011: Flexible Service Pricing & Estimate Approval System
-- Strictly additive and backward-compatible with migrations 001–010.
-- Safe to run multiple times (idempotent via information_schema checks).
-- Does NOT modify, delete, or overwrite any existing booking, invoice, or financial history.

-- 1. Extend pricing_type ENUM to support 'minimum' alongside 'fixed' and 'quotation'
SET @sql := (
  SELECT IF(
    DATA_TYPE = 'enum' AND COLUMN_TYPE NOT LIKE '%''minimum''%',
    "ALTER TABLE services MODIFY COLUMN pricing_type ENUM('fixed', 'minimum', 'quotation') NOT NULL DEFAULT 'fixed'",
    'SELECT 1'
  )
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'services' AND column_name = 'pricing_type'
);
SET @sql := COALESCE(@sql, 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    DATA_TYPE = 'enum' AND COLUMN_TYPE NOT LIKE '%''minimum''%',
    "ALTER TABLE city_service_pricing MODIFY COLUMN pricing_type ENUM('fixed', 'minimum', 'quotation') NOT NULL DEFAULT 'fixed'",
    'SELECT 1'
  )
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'city_service_pricing' AND column_name = 'pricing_type'
);
SET @sql := COALESCE(@sql, 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    DATA_TYPE = 'enum' AND COLUMN_TYPE NOT LIKE '%''minimum''%',
    "ALTER TABLE provider_services MODIFY COLUMN pricing_type ENUM('fixed', 'minimum', 'quotation') NOT NULL DEFAULT 'fixed'",
    'SELECT 1'
  )
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'provider_services' AND column_name = 'pricing_type'
);
SET @sql := COALESCE(@sql, 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    DATA_TYPE = 'enum' AND COLUMN_TYPE NOT LIKE '%''minimum''%',
    "ALTER TABLE bookings MODIFY COLUMN pricing_type ENUM('fixed', 'minimum', 'quotation') NOT NULL DEFAULT 'fixed'",
    'SELECT 1'
  )
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'pricing_type'
);
SET @sql := COALESCE(@sql, 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Add booking requirement, preparation, and estimate tracking columns to bookings
SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'base_amount');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN base_amount DECIMAL(10,2) NULL AFTER quoted_amount', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Backfill base_amount once for existing records where NULL so original agreed price is always preserved
UPDATE bookings SET base_amount = quoted_amount WHERE base_amount IS NULL;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'approved_additional_amount');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN approved_additional_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER base_amount', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'problem_description');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN problem_description TEXT NULL AFTER customer_notes', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'parts_expectation');
SET @sql := IF(@c = 0, "ALTER TABLE bookings ADD COLUMN parts_expectation ENUM('yes', 'no', 'unsure') NOT NULL DEFAULT 'unsure' AFTER problem_description", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'known_part_name');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN known_part_name VARCHAR(200) NULL AFTER parts_expectation', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'requirement_photo_url');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN requirement_photo_url VARCHAR(500) NULL AFTER known_part_name', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'provider_prep_status');
SET @sql := IF(@c = 0, "ALTER TABLE bookings ADD COLUMN provider_prep_status ENUM('no_parts_expected', 'parts_may_be_required', 'parts_prepared', 'inspection_required') NOT NULL DEFAULT 'inspection_required' AFTER requirement_photo_url", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'provider_prep_notes');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN provider_prep_notes VARCHAR(500) NULL AFTER provider_prep_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'provider_prep_updated_at');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN provider_prep_updated_at DATETIME NULL AFTER provider_prep_notes', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'active_estimate_status');
SET @sql := IF(@c = 0, "ALTER TABLE bookings ADD COLUMN active_estimate_status ENUM('none', 'pending_approval', 'clarification_requested', 'approved', 'rejected') NOT NULL DEFAULT 'none' AFTER provider_prep_updated_at", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'original_scope_safe');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN original_scope_safe TINYINT(1) NULL AFTER active_estimate_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'unresolved_reason');
SET @sql := IF(@c = 0, 'ALTER TABLE bookings ADD COLUMN unresolved_reason VARCHAR(500) NULL AFTER original_scope_safe', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Add transparent commission breakdown columns to provider_earnings
SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'commissionable_amount');
SET @sql := IF(@c = 0, 'ALTER TABLE provider_earnings ADD COLUMN commissionable_amount DECIMAL(10,2) NULL AFTER gross_amount', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

UPDATE provider_earnings SET commissionable_amount = gross_amount WHERE commissionable_amount IS NULL;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'pass_through_parts_amount');
SET @sql := IF(@c = 0, 'ALTER TABLE provider_earnings ADD COLUMN pass_through_parts_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER commissionable_amount', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'commission_breakdown_json');
SET @sql := IF(@c = 0, 'ALTER TABLE provider_earnings ADD COLUMN commission_breakdown_json JSON NULL AFTER commission_rule_desc', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Create booking_estimates table (versioned estimate revisions)
CREATE TABLE IF NOT EXISTS booking_estimates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  revision_number INT UNSIGNED NOT NULL,
  submitted_by BIGINT UNSIGNED NOT NULL,
  base_service_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  additional_labour_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  additional_service_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  parts_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  materials_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  proposed_total DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  status ENUM('pending_approval', 'clarification_requested', 'approved', 'rejected', 'superseded') NOT NULL DEFAULT 'pending_approval',
  inspection_summary TEXT NOT NULL,
  provider_notes TEXT NULL,
  original_scope_safe TINYINT(1) NULL,
  customer_comment TEXT NULL,
  responded_by BIGINT UNSIGNED NULL,
  responded_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_booking_estimate_revision (booking_id, revision_number),
  KEY idx_be_booking_status (booking_id, status),
  KEY idx_be_submitted_by (submitted_by),
  CONSTRAINT fk_be_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_be_submitted_by FOREIGN KEY (submitted_by) REFERENCES users(id),
  CONSTRAINT fk_be_responded_by FOREIGN KEY (responded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Create booking_estimate_items table (itemized labour, additional services, parts, materials)
CREATE TABLE IF NOT EXISTS booking_estimate_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  estimate_id BIGINT UNSIGNED NOT NULL,
  charge_type ENUM('labour', 'material', 'replacement_part', 'additional_service') NOT NULL,
  description VARCHAR(240) NOT NULL,
  quantity DECIMAL(10,2) NOT NULL DEFAULT 1.00,
  unit_price DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  reason VARCHAR(320) NULL,
  is_unavailable TINYINT(1) NOT NULL DEFAULT 0,
  is_unused TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_bei_estimate (estimate_id),
  CONSTRAINT fk_bei_estimate FOREIGN KEY (estimate_id) REFERENCES booking_estimates(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Create booking_estimate_history table (immutable audit trail)
CREATE TABLE IF NOT EXISTS booking_estimate_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  estimate_id BIGINT UNSIGNED NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  actor_name VARCHAR(160) NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  action VARCHAR(64) NOT NULL,
  comment TEXT NULL,
  snapshot_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_beh_booking_created (booking_id, created_at),
  KEY idx_beh_estimate (estimate_id),
  CONSTRAINT fk_beh_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_beh_estimate FOREIGN KEY (estimate_id) REFERENCES booking_estimates(id) ON DELETE SET NULL,
  CONSTRAINT fk_beh_actor FOREIGN KEY (actor_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
