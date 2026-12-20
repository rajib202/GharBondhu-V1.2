-- GharBondhu Migration 007: Update default partner_profiles.commission_rate from 18.00 to 20.00
-- Safe, additive, idempotent, and compatible with MySQL 8.0+ / MariaDB 10.6+.
-- Preserves all existing provider commission_rate values, completed bookings,
-- earnings ledger rows, payout history, and platform_commission_rules records.

SET @needs_default_update = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'partner_profiles'
      AND COLUMN_NAME = 'commission_rate'
      AND CAST(COALESCE(COLUMN_DEFAULT, '') AS CHAR) NOT IN ('20.00', '20')
);

SET @migration_sql = IF(
    @needs_default_update > 0,
    'ALTER TABLE partner_profiles ALTER COLUMN commission_rate SET DEFAULT 20.00',
    'SELECT 1'
);

PREPARE migration_stmt FROM @migration_sql;
EXECUTE migration_stmt;
DEALLOCATE PREPARE migration_stmt;
