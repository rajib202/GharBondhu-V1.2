-- =============================================================================
-- GharBondhu Migration 010: Unique Financial Reference Constraints (Additive)
-- Compatible with MySQL 8.0+ and MariaDB 10.6+ (InnoDB)
--
-- Safety guarantees:
--   1. Strictly additive and idempotent (safe to re-run).
--   2. Does NOT modify migrations 001-009 or delete/rewrite any historical rows.
--   3. Checks existing records for duplicates BEFORE adding each UNIQUE KEY.
--      If historical duplicates exist in an environment, the index is skipped
--      (so migration never breaks live history) while backend transactions
--      still block all new duplicate references.
-- =============================================================================

-- 1. provider_cash_collections.receipt_number
SET @idx_exists := (
  SELECT COUNT(*)
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'provider_cash_collections'
    AND index_name = 'uq_pcc_receipt_number'
);
SET @dup_exists := (
  SELECT COUNT(*)
  FROM (
    SELECT LOWER(TRIM(receipt_number)) AS norm_ref
    FROM provider_cash_collections
    WHERE receipt_number IS NOT NULL AND TRIM(receipt_number) <> ''
    GROUP BY LOWER(TRIM(receipt_number))
    HAVING COUNT(*) > 1
  ) d
);
SET @sql := IF(
  @idx_exists = 0 AND @dup_exists = 0,
  'ALTER TABLE provider_cash_collections ADD UNIQUE KEY uq_pcc_receipt_number (receipt_number)',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. provider_payouts.payment_reference
SET @idx_exists := (
  SELECT COUNT(*)
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'provider_payouts'
    AND index_name = 'uq_pp_payment_reference'
);
SET @dup_exists := (
  SELECT COUNT(*)
  FROM (
    SELECT LOWER(TRIM(payment_reference)) AS norm_ref
    FROM provider_payouts
    WHERE payment_reference IS NOT NULL AND TRIM(payment_reference) <> ''
    GROUP BY LOWER(TRIM(payment_reference))
    HAVING COUNT(*) > 1
  ) d
);
SET @sql := IF(
  @idx_exists = 0 AND @dup_exists = 0,
  'ALTER TABLE provider_payouts ADD UNIQUE KEY uq_pp_payment_reference (payment_reference)',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. manager_commission_settlements.payment_reference
SET @idx_exists := (
  SELECT COUNT(*)
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'manager_commission_settlements'
    AND index_name = 'uq_mcs_payment_reference'
);
SET @dup_exists := (
  SELECT COUNT(*)
  FROM (
    SELECT LOWER(TRIM(payment_reference)) AS norm_ref
    FROM manager_commission_settlements
    WHERE payment_reference IS NOT NULL AND TRIM(payment_reference) <> ''
    GROUP BY LOWER(TRIM(payment_reference))
    HAVING COUNT(*) > 1
  ) d
);
SET @sql := IF(
  @idx_exists = 0 AND @dup_exists = 0,
  'ALTER TABLE manager_commission_settlements ADD UNIQUE KEY uq_mcs_payment_reference (payment_reference)',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
