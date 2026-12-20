-- =============================================================================
-- GharBondhu Migration 009: Master Admin, Finance, Cash Collection,
-- Payout Requests, Manager Commissions, Review Moderation & Audit Upgrade
-- Compatible with MySQL 8.0+ and MariaDB 10.6+ (InnoDB)
--
-- Safety guarantees:
--   1. Strictly additive and idempotent (safe to re-run).
--   2. Never modifies migrations 001-008 or deletes existing records.
--   3. Preserves all historical bookings, reviews, commissions, earnings & payouts.
-- =============================================================================

-- 1. Persistent Uploaded File Ownership Registry
CREATE TABLE IF NOT EXISTS uploaded_files (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(180) NOT NULL,
  upload_url VARCHAR(255) NOT NULL,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  mime_type VARCHAR(80) NOT NULL DEFAULT 'image/jpeg',
  file_size INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_uf_filename (filename),
  UNIQUE KEY uq_uf_url (upload_url),
  INDEX idx_uf_uploader (uploaded_by, created_at),
  CONSTRAINT fk_uf_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Booking Media Registry (tracks uploader identity, timestamp & type)
CREATE TABLE IF NOT EXISTS booking_media (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  media_type ENUM('before', 'after', 'evidence') NOT NULL,
  photo_url VARCHAR(255) NOT NULL,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  notes VARCHAR(255) NULL,
  uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_bm_booking (booking_id, media_type, uploaded_at),
  INDEX idx_bm_url (photo_url),
  CONSTRAINT fk_bm_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bm_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Safe backfill of pre-existing booking before/after photos into booking_media
INSERT INTO booking_media (booking_id, media_type, photo_url, uploaded_by, notes, uploaded_at)
SELECT b.id, 'before', b.before_photo_url, COALESCE(b.assigned_partner_id, b.customer_id), 'Historical before-work photo', b.updated_at
FROM bookings b
WHERE b.before_photo_url IS NOT NULL AND b.before_photo_url <> ''
  AND NOT EXISTS (
    SELECT 1 FROM booking_media bm WHERE bm.booking_id = b.id AND bm.media_type = 'before' AND bm.photo_url = b.before_photo_url
  );

INSERT INTO booking_media (booking_id, media_type, photo_url, uploaded_by, notes, uploaded_at)
SELECT b.id, 'after', b.after_photo_url, COALESCE(b.assigned_partner_id, b.customer_id), 'Historical after-work photo', b.updated_at
FROM bookings b
WHERE b.after_photo_url IS NOT NULL AND b.after_photo_url <> ''
  AND NOT EXISTS (
    SELECT 1 FROM booking_media bm WHERE bm.booking_id = b.id AND bm.media_type = 'after' AND bm.photo_url = b.after_photo_url
  );

-- 3. Super Admin Exceptional Corrections Audit Log for Locked/Completed Bookings
CREATE TABLE IF NOT EXISTS booking_corrections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  admin_id BIGINT UNSIGNED NOT NULL,
  correction_type ENUM('status_reopen', 'amount_adjustment', 'notes_correction', 'metadata_correction') NOT NULL,
  previous_snapshot_json TEXT NOT NULL,
  new_snapshot_json TEXT NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_bc_booking (booking_id, created_at),
  CONSTRAINT fk_bc_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_bc_admin FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Provider Profile Additions & Approval Audit History
SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'business_name');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN business_name VARCHAR(140) NULL AFTER primary_skill', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'id_proof_doc_url');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN id_proof_doc_url VARCHAR(255) NULL AFTER id_proof_last4', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'status_remarks');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE partner_profiles ADD COLUMN status_remarks VARCHAR(360) NULL AFTER approval_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS provider_approval_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  previous_status VARCHAR(32) NULL,
  new_status VARCHAR(32) NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  remarks VARCHAR(360) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pah_provider (provider_id, created_at),
  CONSTRAINT fk_pah_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pah_actor FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Review Moderation Columns & Audit History
-- Add moderation_status defaulting to 'approved' first so historical reviews stay live automatically,
-- then update default to 'pending' for newly submitted reviews.
SET @rev_col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'reviews' AND column_name = 'moderation_status');
SET @sql := IF(@rev_col_exists = 0, "ALTER TABLE reviews ADD COLUMN moderation_status ENUM('pending', 'approved', 'hidden', 'rejected') NOT NULL DEFAULT 'approved' AFTER comment", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

ALTER TABLE reviews
  MODIFY COLUMN moderation_status ENUM('pending', 'approved', 'hidden', 'rejected') NOT NULL DEFAULT 'pending';

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'reviews' AND column_name = 'admin_remarks');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE reviews ADD COLUMN admin_remarks VARCHAR(360) NULL AFTER moderation_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'reviews' AND column_name = 'moderated_by');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE reviews ADD COLUMN moderated_by BIGINT UNSIGNED NULL AFTER admin_remarks', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'reviews' AND column_name = 'moderated_at');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE reviews ADD COLUMN moderated_at DATETIME NULL AFTER moderated_by', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS review_moderation_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  review_id BIGINT UNSIGNED NOT NULL,
  previous_status VARCHAR(32) NULL,
  action ENUM('approve', 'hide', 'reject') NOT NULL,
  new_status ENUM('pending', 'approved', 'hidden', 'rejected') NOT NULL,
  moderator_id BIGINT UNSIGNED NOT NULL,
  remarks VARCHAR(360) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_rmh_review (review_id, created_at),
  CONSTRAINT fk_rmh_review FOREIGN KEY (review_id) REFERENCES reviews(id) ON DELETE CASCADE,
  CONSTRAINT fk_rmh_moderator FOREIGN KEY (moderator_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Area Manager Commission Rate Config (city default + per-manager override; defaults to 0%)
SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'city_admins' AND column_name = 'commission_rate');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE city_admins ADD COLUMN commission_rate DECIMAL(5,2) NULL DEFAULT NULL AFTER can_manage_complaints', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS city_manager_commission_rates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  city_id BIGINT UNSIGNED NOT NULL,
  commission_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cmcr_city (city_id),
  CONSTRAINT fk_cmcr_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE,
  CONSTRAINT fk_cmcr_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Provider Earnings Settlement Metadata (separates UPI platform vs Cash provider collection & partial payouts)
SET @pe_mode_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'customer_payment_mode');
SET @sql := IF(@pe_mode_exists = 0, "ALTER TABLE provider_earnings ADD COLUMN customer_payment_mode ENUM('unsettled', 'upi_platform', 'cash_provider') NOT NULL DEFAULT 'unsettled' AFTER commission_rule_desc", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'platform_fee_status');
SET @sql := IF(@col_exists = 0, "ALTER TABLE provider_earnings ADD COLUMN platform_fee_status ENUM('unsettled', 'collected', 'waived') NOT NULL DEFAULT 'unsettled' AFTER customer_payment_mode", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'platform_fee_settled_at');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE provider_earnings ADD COLUMN platform_fee_settled_at DATETIME NULL AFTER platform_fee_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'settled_amount');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE provider_earnings ADD COLUMN settled_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER payout_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_earnings' AND column_name = 'cash_collection_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE provider_earnings ADD COLUMN cash_collection_id BIGINT UNSIGNED NULL AFTER settled_amount', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Backfill existing settled/paid provider earnings so historical balances remain accurate
UPDATE provider_earnings pe
SET pe.settled_amount = pe.provider_earning,
    pe.customer_payment_mode = IF(pe.customer_payment_mode = 'unsettled', 'upi_platform', pe.customer_payment_mode),
    pe.platform_fee_status = 'collected',
    pe.platform_fee_settled_at = COALESCE(pe.platform_fee_settled_at, pe.created_at)
WHERE pe.payment_status = 'Paid' AND pe.settled_amount = 0;

UPDATE provider_earnings pe
INNER JOIN invoices i ON i.booking_id = pe.booking_id AND i.status = 'Paid'
INNER JOIN payments p ON p.invoice_id = i.id AND p.verification_status = 'Verified'
SET pe.customer_payment_mode = IF(p.method = 'cash', 'cash_provider', 'upi_platform'),
    pe.platform_fee_status = IF(p.method = 'cash' AND pe.payment_status <> 'Paid', 'unsettled', 'collected'),
    pe.platform_fee_settled_at = IF(p.method = 'cash' AND pe.payment_status <> 'Paid', NULL, COALESCE(i.paid_at, p.verified_at, pe.created_at))
WHERE pe.customer_payment_mode = 'unsettled';

-- 8. Provider Cash Collection Receipts & Outstanding Platform Fee Liabilities
CREATE TABLE IF NOT EXISTS provider_cash_collections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NULL,
  collected_by BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  payment_method ENUM('cash', 'upi', 'bank_transfer') NOT NULL DEFAULT 'cash',
  receipt_number VARCHAR(120) NOT NULL,
  receipt_url VARCHAR(255) NOT NULL,
  status ENUM('pending', 'confirmed', 'cancelled') NOT NULL DEFAULT 'confirmed',
  notes VARCHAR(360) NULL,
  collected_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pcc_provider (provider_id, collected_at),
  INDEX idx_pcc_city (city_id, collected_at),
  CONSTRAINT fk_pcc_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcc_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL,
  CONSTRAINT fk_pcc_collector FOREIGN KEY (collected_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_cash_liabilities (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  earning_id BIGINT UNSIGNED NOT NULL,
  provider_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NULL,
  gross_cash_received DECIMAL(10,2) NOT NULL,
  platform_commission_due DECIMAL(10,2) NOT NULL,
  amount_collected DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  status ENUM('outstanding', 'partially_collected', 'settled') NOT NULL DEFAULT 'outstanding',
  last_collection_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pcl_booking (booking_id),
  INDEX idx_pcl_provider_status (provider_id, status),
  INDEX idx_pcl_city (city_id, status),
  CONSTRAINT fk_pcl_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_pcl_earning FOREIGN KEY (earning_id) REFERENCES provider_earnings(id) ON DELETE CASCADE,
  CONSTRAINT fk_pcl_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcl_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Safe backfill of any pre-existing cash_provider earnings that are unsettled
INSERT INTO provider_cash_liabilities (booking_id, earning_id, provider_id, city_id, gross_cash_received, platform_commission_due, amount_collected, status)
SELECT pe.booking_id, pe.id, pe.provider_id, pe.city_id, pe.gross_amount, pe.platform_commission, 0.00, 'outstanding'
FROM provider_earnings pe
WHERE pe.customer_payment_mode = 'cash_provider'
  AND pe.platform_fee_status = 'unsettled'
  AND NOT EXISTS (SELECT 1 FROM provider_cash_liabilities pcl WHERE pcl.booking_id = pe.booking_id);

-- 9. Receipt URL on provider_payouts & Provider Payout Requests Queue
SET @col_exists := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'provider_payouts' AND column_name = 'receipt_url');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE provider_payouts ADD COLUMN receipt_url VARCHAR(255) NULL AFTER payment_reference', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS provider_payout_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NULL,
  requested_amount DECIMAL(10,2) NOT NULL,
  available_snapshot DECIMAL(10,2) NOT NULL,
  payment_method ENUM('upi', 'bank_transfer') NOT NULL DEFAULT 'upi',
  payout_destination VARCHAR(200) NOT NULL DEFAULT '',
  status ENUM('Pending', 'Approved', 'Processing', 'Paid', 'Rejected', 'Failed') NOT NULL DEFAULT 'Pending',
  provider_notes VARCHAR(360) NULL,
  admin_remarks VARCHAR(360) NULL,
  payment_reference VARCHAR(120) NULL,
  receipt_url VARCHAR(255) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  paid_by BIGINT UNSIGNED NULL,
  paid_at DATETIME NULL,
  payout_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_ppr_provider (provider_id, status, created_at),
  INDEX idx_ppr_city_status (city_id, status, created_at),
  CONSTRAINT fk_ppr_provider FOREIGN KEY (provider_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ppr_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL,
  CONSTRAINT fk_ppr_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ppr_payer FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ppr_payout FOREIGN KEY (payout_id) REFERENCES provider_payouts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Area Manager Monthly Commission Ledger & Super Admin Settlements
CREATE TABLE IF NOT EXISTS manager_commission_settlements (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  city_admin_id BIGINT UNSIGNED NOT NULL,
  manager_user_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  payment_method ENUM('upi', 'bank_transfer', 'cash') NOT NULL DEFAULT 'bank_transfer',
  payment_reference VARCHAR(120) NOT NULL,
  receipt_url VARCHAR(255) NOT NULL,
  confirmed_by BIGINT UNSIGNED NOT NULL,
  notes VARCHAR(360) NULL,
  settled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_mcs_manager (manager_user_id, settled_at),
  INDEX idx_mcs_city (city_id, settled_at),
  CONSTRAINT fk_mcs_ca FOREIGN KEY (city_admin_id) REFERENCES city_admins(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mcs_mgr FOREIGN KEY (manager_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mcs_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mcs_admin FOREIGN KEY (confirmed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS manager_commission_ledger (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  city_admin_id BIGINT UNSIGNED NOT NULL,
  manager_user_id BIGINT UNSIGNED NOT NULL,
  city_id BIGINT UNSIGNED NOT NULL,
  booking_id BIGINT UNSIGNED NOT NULL,
  earning_id BIGINT UNSIGNED NOT NULL,
  ledger_month CHAR(7) NOT NULL,
  platform_commission_base DECIMAL(10,2) NOT NULL,
  manager_percent DECIMAL(5,2) NOT NULL,
  manager_commission DECIMAL(10,2) NOT NULL,
  settled_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  status ENUM('payable', 'partially_settled', 'settled') NOT NULL DEFAULT 'payable',
  settlement_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcl_booking (booking_id),
  INDEX idx_mcl_mgr_month (manager_user_id, ledger_month, status),
  INDEX idx_mcl_city_month (city_id, ledger_month),
  CONSTRAINT fk_mcl_ca FOREIGN KEY (city_admin_id) REFERENCES city_admins(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mcl_mgr FOREIGN KEY (manager_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mcl_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mcl_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_mcl_earning FOREIGN KEY (earning_id) REFERENCES provider_earnings(id) ON DELETE CASCADE,
  CONSTRAINT fk_mcl_settlement FOREIGN KEY (settlement_id) REFERENCES manager_commission_settlements(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
