-- =============================================================================
-- GharBondhu Migration 016: Phase 3 Marketplace Operations
-- Compatible with MySQL 8.0+ / MariaDB 10.6+
-- Strictly additive & idempotent. Does NOT execute DROP TABLE or reset history.
-- Covers:
--   B1. Booking Rescheduling (booking_reschedule_requests)
--   B2. Provider Availability Calendar (provider_availability_rules, provider_blocked_dates)
--   B3. Customer-Provider Chat (booking_messages)
--   B4. No-Show Management (no_show_reports)
--   B5. Cancellation Policy Engine (cancellation_policy_rules)
--   B6. Refund & Dispute Ledger (refund_disputes, refund_ledger_entries)
--   B7. Provider Document Expiry Alerts (provider_documents, provider_document_history)
--   B8. Coupons & Referral System (coupons, coupon_redemptions, referral_codes,
--       referral_attributions, booking_discount_entries)
-- =============================================================================

-- B1. Booking Reschedule Requests
CREATE TABLE IF NOT EXISTS booking_reschedule_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  requested_by BIGINT UNSIGNED NOT NULL,
  requested_role ENUM('customer', 'partner', 'city_admin', 'admin') NOT NULL,
  old_date DATE NOT NULL,
  old_slot VARCHAR(40) NOT NULL,
  new_date DATE NOT NULL,
  new_slot VARCHAR(40) NOT NULL,
  reason VARCHAR(360) NOT NULL DEFAULT '',
  status ENUM('pending', 'accepted', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  fee_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  responded_by BIGINT UNSIGNED NULL,
  response_note VARCHAR(360) NULL,
  responded_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_brr_booking_status (booking_id, status, created_at),
  INDEX idx_brr_requester (requested_by),
  CONSTRAINT fk_brr_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_brr_requester FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_brr_responder FOREIGN KEY (responded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- B2. Provider Weekly Working Rules & Blocked Dates
CREATE TABLE IF NOT EXISTS provider_availability_rules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  day_of_week TINYINT UNSIGNED NOT NULL, -- 0=Sunday .. 6=Saturday
  is_working TINYINT(1) NOT NULL DEFAULT 1,
  start_time VARCHAR(5) NOT NULL DEFAULT '08:00', -- HH:MM
  end_time VARCHAR(5) NOT NULL DEFAULT '19:00',   -- HH:MM
  slot_buffer_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_par_provider_day (provider_id, day_of_week),
  CONSTRAINT fk_par_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_blocked_dates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  blocked_date DATE NOT NULL,
  start_time VARCHAR(5) NULL, -- NULL = full day blocked
  end_time VARCHAR(5) NULL,
  reason VARCHAR(200) NOT NULL DEFAULT 'Unavailable',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pbd_provider_date (provider_id, blocked_date),
  CONSTRAINT fk_pbd_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- B3. Booking-Linked Customer-Provider Chat
CREATE TABLE IF NOT EXISTS booking_messages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  sender_id BIGINT UNSIGNED NOT NULL,
  sender_role ENUM('customer', 'partner', 'city_admin', 'admin') NOT NULL,
  body VARCHAR(1200) NOT NULL,
  attachment_url VARCHAR(255) NULL,
  is_system TINYINT(1) NOT NULL DEFAULT 0,
  read_by_customer_at DATETIME NULL,
  read_by_partner_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_bm_booking_created (booking_id, created_at),
  INDEX idx_bm_sender (sender_id),
  CONSTRAINT fk_bm_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bm_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- B4. No-Show Management
CREATE TABLE IF NOT EXISTS no_show_reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  reported_by BIGINT UNSIGNED NOT NULL,
  reporter_role ENUM('customer', 'partner', 'city_admin', 'admin') NOT NULL,
  absent_party ENUM('customer', 'partner') NOT NULL,
  description VARCHAR(800) NOT NULL,
  evidence_url VARCHAR(255) NULL,
  status ENUM('open', 'under_review', 'confirmed', 'dismissed', 'disputed') NOT NULL DEFAULT 'open',
  consequence_type ENUM('none', 'warning', 'fee_charge', 'refund_customer', 'provider_suspension') NOT NULL DEFAULT 'none',
  penalty_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  admin_notes VARCHAR(600) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_nsr_booking (booking_id),
  INDEX idx_nsr_status (status, created_at),
  CONSTRAINT fk_nsr_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_nsr_reporter FOREIGN KEY (reported_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_nsr_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- B5. Cancellation Policy Engine
CREATE TABLE IF NOT EXISTS cancellation_policy_rules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_key VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  applies_to_status VARCHAR(40) NOT NULL, -- 'Pending', 'Confirmed', 'Partner Assigned', 'Accepted', 'In Progress', or 'ANY'
  min_hours_before INT NOT NULL DEFAULT 0,
  fee_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  flat_fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  refund_percent DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  provider_compensation_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  max_reschedules_per_booking SMALLINT UNSIGNED NOT NULL DEFAULT 2,
  reschedule_free_hours_before SMALLINT UNSIGNED NOT NULL DEFAULT 6,
  reschedule_fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  description VARCHAR(320) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  priority INT NOT NULL DEFAULT 100,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cpr_key (rule_key),
  CONSTRAINT fk_cpr_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO cancellation_policy_rules
  (rule_key, name, applies_to_status, min_hours_before, fee_percent, flat_fee, refund_percent, provider_compensation_percent, max_reschedules_per_booking, reschedule_free_hours_before, reschedule_fee, description, is_active, priority)
VALUES
  ('early_free', 'Early Free Cancellation', 'Pending', 0, 0.00, 0.00, 100.00, 0.00, 2, 6, 0.00, 'Free cancellation before a provider is assigned.', 1, 10),
  ('confirmed_advance', 'Advance Confirmed Cancellation', 'Confirmed', 12, 0.00, 0.00, 100.00, 0.00, 2, 6, 0.00, 'Free cancellation 12+ hours before your scheduled slot.', 1, 20),
  ('assigned_standard', 'Assigned Booking Late Cancel', 'Partner Assigned', 0, 10.00, 0.00, 90.00, 50.00, 2, 6, 49.00, '10% cancellation fee once a provider has been assigned.', 1, 30),
  ('accepted_late', 'Accepted Job Late Cancel', 'Accepted', 0, 20.00, 0.00, 80.00, 60.00, 1, 12, 79.00, '20% cancellation fee after the provider accepts the booking.', 1, 40),
  ('in_progress_locked', 'In-Progress Cancellation', 'In Progress', 0, 50.00, 0.00, 50.00, 75.00, 0, 24, 0.00, 'Partial charge applies once service work has started; admin review required.', 1, 50);

-- B6. Refund & Dispute Ledger (immutable append-only refund_ledger_entries)
CREATE TABLE IF NOT EXISTS refund_disputes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  opened_by BIGINT UNSIGNED NOT NULL,
  opened_role ENUM('customer', 'partner', 'city_admin', 'admin') NOT NULL,
  dispute_type ENUM('refund_request', 'service_quality', 'overcharge', 'no_show', 'cancellation_fee', 'other') NOT NULL DEFAULT 'refund_request',
  reason VARCHAR(800) NOT NULL,
  requested_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  approved_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  commission_adjustment DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  provider_wallet_adjustment DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  evidence_url VARCHAR(255) NULL,
  status ENUM('open', 'under_review', 'approved_partial', 'approved_full', 'rejected', 'closed') NOT NULL DEFAULT 'open',
  resolution_notes VARCHAR(800) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_rd_booking (booking_id),
  INDEX idx_rd_status (status, created_at),
  CONSTRAINT fk_rd_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rd_opener FOREIGN KEY (opened_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rd_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS refund_ledger_entries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dispute_id BIGINT UNSIGNED NULL,
  booking_id BIGINT UNSIGNED NOT NULL,
  idempotency_key VARCHAR(100) NOT NULL,
  entry_type ENUM('customer_refund', 'commission_reversal', 'provider_debit', 'provider_credit', 'cancellation_fee') NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  direction ENUM('debit', 'credit') NOT NULL,
  reference_note VARCHAR(360) NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rle_idempotency (idempotency_key),
  INDEX idx_rle_booking (booking_id, created_at),
  INDEX idx_rle_dispute (dispute_id),
  CONSTRAINT fk_rle_dispute FOREIGN KEY (dispute_id) REFERENCES refund_disputes(id) ON DELETE SET NULL,
  CONSTRAINT fk_rle_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rle_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- B7. Provider Document Expiry & Verification History
CREATE TABLE IF NOT EXISTS provider_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  doc_type ENUM('aadhaar_kyc', 'pan_card', 'trade_licence', 'police_verification', 'insurance', 'skill_certificate', 'other') NOT NULL,
  document_label VARCHAR(120) NOT NULL,
  document_number_last4 VARCHAR(16) NULL,
  document_url VARCHAR(255) NULL,
  is_mandatory TINYINT(1) NOT NULL DEFAULT 1,
  issue_date DATE NULL,
  expiry_date DATE NULL,
  verification_status ENUM('pending', 'verified', 'rejected', 'expired') NOT NULL DEFAULT 'pending',
  alert_30d_sent TINYINT(1) NOT NULL DEFAULT 0,
  alert_7d_sent TINYINT(1) NOT NULL DEFAULT 0,
  alert_expired_sent TINYINT(1) NOT NULL DEFAULT 0,
  verified_by BIGINT UNSIGNED NULL,
  verified_at DATETIME NULL,
  remarks VARCHAR(360) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_pd_provider (provider_id, doc_type),
  INDEX idx_pd_expiry (expiry_date, verification_status),
  CONSTRAINT fk_pd_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pd_verifier FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_document_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  document_id BIGINT UNSIGNED NOT NULL,
  provider_id BIGINT UNSIGNED NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(32) NULL,
  to_status VARCHAR(32) NOT NULL,
  note VARCHAR(360) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pdh_doc (document_id, created_at),
  CONSTRAINT fk_pdh_doc FOREIGN KEY (document_id) REFERENCES provider_documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_pdh_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- B8. Coupons & Referral System (explicit discount funding rules)
CREATE TABLE IF NOT EXISTS coupons (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL,
  title VARCHAR(140) NOT NULL,
  description VARCHAR(320) NOT NULL DEFAULT '',
  discount_type ENUM('percent', 'flat') NOT NULL,
  discount_value DECIMAL(10,2) NOT NULL,
  max_discount_amount DECIMAL(10,2) NULL,
  min_order_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  discount_funded_by ENUM('platform', 'provider', 'shared') NOT NULL DEFAULT 'platform',
  platform_share_percent DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  usage_limit_total INT UNSIGNED NULL,
  usage_limit_per_user INT UNSIGNED NOT NULL DEFAULT 1,
  used_count INT UNSIGNED NOT NULL DEFAULT 0,
  valid_from DATETIME NOT NULL,
  valid_until DATETIME NOT NULL,
  city_id BIGINT UNSIGNED NULL,
  first_booking_only TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_coupons_code (code),
  INDEX idx_coupons_active (is_active, valid_from, valid_until),
  CONSTRAINT fk_coupons_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL,
  CONSTRAINT fk_coupons_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  coupon_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  booking_id BIGINT UNSIGNED NULL,
  order_amount DECIMAL(10,2) NOT NULL,
  discount_amount DECIMAL(10,2) NOT NULL,
  platform_absorbed DECIMAL(10,2) NOT NULL,
  provider_absorbed DECIMAL(10,2) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cr_booking (booking_id),
  INDEX idx_cr_coupon_user (coupon_id, user_id),
  CONSTRAINT fk_cr_coupon FOREIGN KEY (coupon_id) REFERENCES coupons(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cr_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS referral_codes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(32) NOT NULL,
  reward_amount DECIMAL(10,2) NOT NULL DEFAULT 100.00,
  total_referrals INT UNSIGNED NOT NULL DEFAULT 0,
  total_reward_earned DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rc_user (user_id),
  UNIQUE KEY uq_rc_code (code),
  CONSTRAINT fk_rc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS referral_attributions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  referral_code_id BIGINT UNSIGNED NOT NULL,
  referrer_user_id BIGINT UNSIGNED NOT NULL,
  referred_user_id BIGINT UNSIGNED NOT NULL,
  booking_id BIGINT UNSIGNED NULL,
  reward_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  status ENUM('attributed', 'rewarded', 'rejected_fraud') NOT NULL DEFAULT 'attributed',
  reason VARCHAR(240) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ra_referred (referred_user_id),
  INDEX idx_ra_referrer (referrer_user_id),
  CONSTRAINT fk_ra_code FOREIGN KEY (referral_code_id) REFERENCES referral_codes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ra_referrer FOREIGN KEY (referrer_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ra_referred FOREIGN KEY (referred_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ra_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_discount_entries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  source_type ENUM('coupon', 'referral') NOT NULL,
  source_code VARCHAR(40) NOT NULL,
  gross_amount DECIMAL(10,2) NOT NULL,
  discount_amount DECIMAL(10,2) NOT NULL,
  net_customer_amount DECIMAL(10,2) NOT NULL,
  funded_by ENUM('platform', 'provider', 'shared') NOT NULL,
  platform_absorbed DECIMAL(10,2) NOT NULL,
  provider_absorbed DECIMAL(10,2) NOT NULL,
  commission_impact_note VARCHAR(280) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bde_booking_source (booking_id, source_type),
  CONSTRAINT fk_bde_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
