-- GharBondhu Migration 012: Firebase Identity Linking, Verified Phones & Secure Booking Completion OTP
-- Strictly additive and backward-compatible with migrations 001–011.
-- Safe to run multiple times (idempotent via information_schema checks).
-- Does NOT modify, delete, or overwrite any existing users, bookings, or financial history.

-- 1. Add Firebase identity & verified mobile columns to users
SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'firebase_uid');
SET @sql := IF(@c = 0, 'ALTER TABLE users ADD COLUMN firebase_uid VARCHAR(128) NULL AFTER email', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'users' AND index_name = 'uq_users_firebase_uid');
SET @sql := IF(@idx = 0, 'ALTER TABLE users ADD UNIQUE KEY uq_users_firebase_uid (firebase_uid)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'phone_normalized');
SET @sql := IF(@c = 0, 'ALTER TABLE users ADD COLUMN phone_normalized VARCHAR(16) NULL AFTER phone', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

UPDATE users
SET phone_normalized = RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 10)
WHERE phone_normalized IS NULL AND phone IS NOT NULL AND CHAR_LENGTH(REGEXP_REPLACE(phone, '[^0-9]', '')) >= 10;

SET @idx := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'users' AND index_name = 'idx_users_phone_normalized');
SET @sql := IF(@idx = 0, 'ALTER TABLE users ADD KEY idx_users_phone_normalized (phone_normalized)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'phone_verified');
SET @sql := IF(@c = 0, 'ALTER TABLE users ADD COLUMN phone_verified TINYINT(1) NOT NULL DEFAULT 0 AFTER phone_normalized', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'phone_verified_at');
SET @sql := IF(@c = 0, 'ALTER TABLE users ADD COLUMN phone_verified_at DATETIME NULL AFTER phone_verified', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'auth_provider');
SET @sql := IF(@c = 0, "ALTER TABLE users ADD COLUMN auth_provider VARCHAR(32) NOT NULL DEFAULT 'password' AFTER phone_verified_at", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Create booking_completion_otps table (no plaintext OTP stored at rest)
CREATE TABLE IF NOT EXISTS booking_completion_otps (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  otp_hash VARCHAR(128) NOT NULL,
  customer_otp_encrypted VARCHAR(255) NULL,
  delivery_channel ENUM('in_app') NOT NULL DEFAULT 'in_app',
  status ENUM('active', 'verified', 'expired', 'locked', 'invalidated') NOT NULL DEFAULT 'active',
  attempts_used INT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts INT UNSIGNED NOT NULL DEFAULT 5,
  expires_at DATETIME NOT NULL,
  locked_until DATETIME NULL,
  requested_by BIGINT UNSIGNED NOT NULL,
  verified_by BIGINT UNSIGNED NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at DATETIME NULL,
  invalidated_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_bco_booking_status (booking_id, status),
  KEY idx_bco_expires_at (expires_at),
  CONSTRAINT fk_bco_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bco_requested_by FOREIGN KEY (requested_by) REFERENCES users(id),
  CONSTRAINT fk_bco_verified_by FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Immutable audit trail for booking completion OTP lifecycle
CREATE TABLE IF NOT EXISTS booking_completion_otp_audit (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  otp_id BIGINT UNSIGNED NULL,
  actor_id BIGINT UNSIGNED NULL,
  actor_role VARCHAR(32) NOT NULL,
  event_type ENUM('generated', 'regenerated', 'viewed_by_customer', 'verify_success', 'verify_failed', 'locked', 'expired', 'invalidated', 'blocked') NOT NULL,
  reason VARCHAR(255) NULL,
  ip_address VARCHAR(64) NULL,
  metadata_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_bcoa_booking_created (booking_id, created_at),
  KEY idx_bcoa_otp_id (otp_id),
  CONSTRAINT fk_bcoa_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bcoa_otp FOREIGN KEY (otp_id) REFERENCES booking_completion_otps(id) ON DELETE SET NULL,
  CONSTRAINT fk_bcoa_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Authentication & security audit log (nullable user_id supports unknown-account attempts)
CREATE TABLE IF NOT EXISTS auth_audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  actor_role VARCHAR(32) NULL,
  event_type VARCHAR(64) NOT NULL,
  identifier_masked VARCHAR(120) NULL,
  ip_address VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL,
  outcome ENUM('success', 'failure', 'blocked') NOT NULL,
  reason VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_aal_event_created (event_type, created_at),
  KEY idx_aal_user_created (user_id, created_at),
  CONSTRAINT fk_aal_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
