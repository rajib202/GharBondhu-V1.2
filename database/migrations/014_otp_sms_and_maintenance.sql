-- =============================================================================
-- Migration 014: OTP/SMS Provider Management, Maintenance Mode & Deletion Audit
-- Compatible with MySQL 8.0+ / MariaDB 10.6+
-- Safe & additive: creates otp_sms_settings, phone_otp_challenges,
-- sms_delivery_logs, and account_deletion_requests without altering any
-- existing tables or production data.
--
-- Rollback strategy (only if explicitly approved):
--   DROP TABLE IF EXISTS account_deletion_requests;
--   DROP TABLE IF EXISTS sms_delivery_logs;
--   DROP TABLE IF EXISTS phone_otp_challenges;
--   DROP TABLE IF EXISTS otp_sms_settings;
-- =============================================================================

CREATE TABLE IF NOT EXISTS otp_sms_settings (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  firebase_enabled TINYINT(1) NOT NULL DEFAULT 1,
  fast2sms_enabled TINYINT(1) NOT NULL DEFAULT 0,
  primary_provider ENUM('firebase', 'fast2sms') NOT NULL DEFAULT 'firebase',
  fallback_provider ENUM('none', 'firebase', 'fast2sms') NOT NULL DEFAULT 'none',
  fast2sms_api_key_enc TEXT NULL,
  fast2sms_sender_id VARCHAR(20) NOT NULL DEFAULT '',
  fast2sms_route ENUM('otp', 'dlt', 'q') NOT NULL DEFAULT 'otp',
  fast2sms_dlt_template_id VARCHAR(60) NOT NULL DEFAULT '',
  fast2sms_entity_id VARCHAR(60) NOT NULL DEFAULT '',
  otp_ttl_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 10,
  otp_max_attempts TINYINT UNSIGNED NOT NULL DEFAULT 5,
  otp_cooldown_seconds SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  maintenance_mode TINYINT(1) NOT NULL DEFAULT 0,
  maintenance_message VARCHAR(400) NOT NULL DEFAULT 'GharBondhu is undergoing scheduled maintenance. Please check back shortly.',
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_otp_sms_updated_by
    FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS phone_otp_challenges (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  phone_digits VARCHAR(10) NOT NULL,
  purpose ENUM('customer_login', 'customer_register', 'phone_verify', 'admin_test') NOT NULL,
  otp_hash CHAR(64) NOT NULL,
  provider VARCHAR(20) NOT NULL DEFAULT 'fast2sms',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts TINYINT UNSIGNED NOT NULL DEFAULT 5,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL DEFAULT NULL,
  locked_until DATETIME NULL DEFAULT NULL,
  created_ip VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_phone_otp_phone_purpose (phone_digits, purpose, created_at),
  INDEX idx_phone_otp_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sms_delivery_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  provider ENUM('firebase', 'fast2sms') NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  purpose VARCHAR(40) NOT NULL,
  recipient_masked VARCHAR(32) NOT NULL DEFAULT '',
  outcome ENUM('success', 'failure', 'fallback', 'blocked') NOT NULL,
  http_status SMALLINT UNSIGNED NULL DEFAULT NULL,
  failure_reason VARCHAR(300) NULL DEFAULT NULL,
  reference_id VARCHAR(80) NULL DEFAULT NULL,
  actor_id BIGINT UNSIGNED NULL DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sms_logs_created (created_at),
  INDEX idx_sms_logs_provider_outcome (provider, outcome),
  CONSTRAINT fk_sms_logs_actor
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS account_deletion_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL DEFAULT NULL,
  role VARCHAR(24) NOT NULL,
  reason VARCHAR(400) NOT NULL DEFAULT '',
  status ENUM('completed', 'anonymized') NOT NULL DEFAULT 'anonymized',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_account_deletion_created (created_at),
  CONSTRAINT fk_account_deletion_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO otp_sms_settings (
  id,
  firebase_enabled,
  fast2sms_enabled,
  primary_provider,
  fallback_provider,
  fast2sms_route,
  otp_ttl_minutes,
  otp_max_attempts,
  otp_cooldown_seconds,
  maintenance_mode,
  maintenance_message
) VALUES (
  1,
  1,
  0,
  'firebase',
  'none',
  'otp',
  10,
  5,
  60,
  0,
  'GharBondhu is undergoing scheduled maintenance. Please check back shortly.'
);
