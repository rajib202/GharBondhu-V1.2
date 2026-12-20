-- ============================================================================
-- GharBondhu Migration 017: Automated Document Expiry Notifications
-- Additive, idempotent, zero destructive operations.
-- Supports multi-instance-safe deduplication via UNIQUE dispatch key.
-- ============================================================================

CREATE TABLE IF NOT EXISTS provider_notification_prefs (
  provider_id BIGINT UNSIGNED NOT NULL,
  in_app_enabled TINYINT(1) NOT NULL DEFAULT 1,
  email_enabled TINYINT(1) NOT NULL DEFAULT 1,
  sms_enabled TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (provider_id),
  CONSTRAINT fk_pnp_provider FOREIGN KEY (provider_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS document_expiry_notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  document_id BIGINT UNSIGNED NOT NULL,
  provider_id BIGINT UNSIGNED NOT NULL,
  milestone ENUM('30d', '7d', 'expired') NOT NULL,
  target_expiry_date DATE NOT NULL,
  channel ENUM('in_app', 'email', 'sms') NOT NULL,
  status ENUM('sent', 'skipped_unconfigured', 'skipped_opted_out', 'failed') NOT NULL,
  detail VARCHAR(280) NULL,
  attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_den_doc_milestone_ch (document_id, milestone, target_expiry_date, channel),
  KEY idx_den_provider (provider_id, attempted_at),
  KEY idx_den_status (status, attempted_at),
  CONSTRAINT fk_den_document FOREIGN KEY (document_id) REFERENCES provider_documents (id) ON DELETE CASCADE,
  CONSTRAINT fk_den_provider FOREIGN KEY (provider_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
