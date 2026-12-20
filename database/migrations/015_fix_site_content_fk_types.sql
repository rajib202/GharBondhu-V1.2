-- =============================================================================
-- Migration 015: Corrective FK Type Alignment & Single-Use OTP Token Audit
-- Compatible with MySQL 8.0+ / MariaDB 10.6+
-- Safe & idempotent: uses information_schema guards before any ALTER.
-- Does NOT modify, reset, or delete schema_migrations history or live data.
--
-- Purpose:
--   1. Safely align site_content_config.updated_by and site_content_history.actor_id
--      to BIGINT UNSIGNED NULL (matching users.id) in any environment that may
--      have created those tables before FK alignment.
--   2. Ensure fk_site_content_updated_by and fk_site_content_history_actor exist
--      with ON DELETE SET NULL.
--   3. Add phone_otp_challenges.token_consumed_at DATETIME NULL so signed backend
--      phone verification tokens are enforced single-use against replay attacks.
-- =============================================================================

-- 1. Align site_content_config.updated_by to BIGINT UNSIGNED NULL if table exists
SET @has_scc := (
  SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema = DATABASE() AND table_name = 'site_content_config'
);
SET @scc_col_type := (
  SELECT DATA_TYPE FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'site_content_config' AND column_name = 'updated_by'
  LIMIT 1
);
SET @has_scc_fk := (
  SELECT COUNT(*) FROM information_schema.table_constraints
  WHERE table_schema = DATABASE() AND table_name = 'site_content_config'
    AND constraint_name = 'fk_site_content_updated_by' AND constraint_type = 'FOREIGN KEY'
);

SET @sql := IF(@has_scc = 1 AND @scc_col_type IS NOT NULL AND @scc_col_type <> 'bigint' AND @has_scc_fk = 1,
  'ALTER TABLE site_content_config DROP FOREIGN KEY fk_site_content_updated_by', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@has_scc = 1 AND @scc_col_type IS NOT NULL AND @scc_col_type <> 'bigint',
  'ALTER TABLE site_content_config MODIFY COLUMN updated_by BIGINT UNSIGNED NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_scc_fk := (
  SELECT COUNT(*) FROM information_schema.table_constraints
  WHERE table_schema = DATABASE() AND table_name = 'site_content_config'
    AND constraint_name = 'fk_site_content_updated_by' AND constraint_type = 'FOREIGN KEY'
);
SET @sql := IF(@has_scc = 1 AND @has_scc_fk = 0,
  'ALTER TABLE site_content_config ADD CONSTRAINT fk_site_content_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Align site_content_history.actor_id to BIGINT UNSIGNED NULL if table exists
SET @has_sch := (
  SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema = DATABASE() AND table_name = 'site_content_history'
);
SET @sch_col_type := (
  SELECT DATA_TYPE FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'site_content_history' AND column_name = 'actor_id'
  LIMIT 1
);
SET @has_sch_fk := (
  SELECT COUNT(*) FROM information_schema.table_constraints
  WHERE table_schema = DATABASE() AND table_name = 'site_content_history'
    AND constraint_name = 'fk_site_content_history_actor' AND constraint_type = 'FOREIGN KEY'
);

SET @sql := IF(@has_sch = 1 AND @sch_col_type IS NOT NULL AND @sch_col_type <> 'bigint' AND @has_sch_fk = 1,
  'ALTER TABLE site_content_history DROP FOREIGN KEY fk_site_content_history_actor', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@has_sch = 1 AND @sch_col_type IS NOT NULL AND @sch_col_type <> 'bigint',
  'ALTER TABLE site_content_history MODIFY COLUMN actor_id BIGINT UNSIGNED NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_sch_fk := (
  SELECT COUNT(*) FROM information_schema.table_constraints
  WHERE table_schema = DATABASE() AND table_name = 'site_content_history'
    AND constraint_name = 'fk_site_content_history_actor' AND constraint_type = 'FOREIGN KEY'
);
SET @sql := IF(@has_sch = 1 AND @has_sch_fk = 0,
  'ALTER TABLE site_content_history ADD CONSTRAINT fk_site_content_history_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Add single-use token_consumed_at column to phone_otp_challenges if missing
SET @has_poc := (
  SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema = DATABASE() AND table_name = 'phone_otp_challenges'
);
SET @has_tc := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'phone_otp_challenges' AND column_name = 'token_consumed_at'
);
SET @sql := IF(@has_poc = 1 AND @has_tc = 0,
  'ALTER TABLE phone_otp_challenges ADD COLUMN token_consumed_at DATETIME NULL DEFAULT NULL AFTER used_at',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
