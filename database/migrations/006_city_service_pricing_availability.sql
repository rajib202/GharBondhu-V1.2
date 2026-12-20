SET @column_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'city_service_pricing'
      AND COLUMN_NAME = 'is_available'
);

SET @migration_sql = IF(
    @column_exists = 0,
    'ALTER TABLE city_service_pricing ADD COLUMN is_available TINYINT(1) NOT NULL DEFAULT 1 AFTER pricing_type',
    'SELECT 1'
);

PREPARE migration_stmt FROM @migration_sql;
EXECUTE migration_stmt;
DEALLOCATE PREPARE migration_stmt;
