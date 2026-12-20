-- =============================================================================
-- GharBondhu Migration 005: Multi-City Indexes & Safe Nullable Foreign Keys
-- Compatible with MySQL 8.0+ and MariaDB 10.6+ (InnoDB)
--
-- Safety guarantees:
--   1. Strictly additive and idempotent (safe to re-run).
--   2. Checks information_schema before creating any index or constraint.
--   3. Checks for orphaned references before adding each FOREIGN KEY; if any
--      orphaned value exists, that FK is safely skipped without failing.
--   4. Never deletes, modifies, or guesses legacy locations, and preserves all
--      existing needs_location_review flags.
--
-- Optional manual pre-flight orphan audit queries (read-only):
--   SELECT 'partner_profiles.city_id' AS col, COUNT(*) AS orphans FROM partner_profiles t LEFT JOIN cities r ON r.id = t.city_id WHERE t.city_id IS NOT NULL AND r.id IS NULL
--   UNION ALL SELECT 'properties.city_id', COUNT(*) FROM properties t LEFT JOIN cities r ON r.id = t.city_id WHERE t.city_id IS NOT NULL AND r.id IS NULL
--   UNION ALL SELECT 'properties.service_area_id', COUNT(*) FROM properties t LEFT JOIN service_areas r ON r.id = t.service_area_id WHERE t.service_area_id IS NOT NULL AND r.id IS NULL
--   UNION ALL SELECT 'bookings.city_id', COUNT(*) FROM bookings t LEFT JOIN cities r ON r.id = t.city_id WHERE t.city_id IS NOT NULL AND r.id IS NULL
--   UNION ALL SELECT 'bookings.service_area_id', COUNT(*) FROM bookings t LEFT JOIN service_areas r ON r.id = t.service_area_id WHERE t.service_area_id IS NOT NULL AND r.id IS NULL
--   UNION ALL SELECT 'notifications.city_id', COUNT(*) FROM notifications t LEFT JOIN cities r ON r.id = t.city_id WHERE t.city_id IS NOT NULL AND r.id IS NULL
--   UNION ALL SELECT 'complaints.city_id', COUNT(*) FROM complaints t LEFT JOIN cities r ON r.id = t.city_id WHERE t.city_id IS NOT NULL AND r.id IS NULL;
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Single-column & composite indexes for city/area scoping & dashboard queries
-- -----------------------------------------------------------------------------

-- partner_profiles(city_id)
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'city_id');
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND index_name = 'idx_partner_profiles_city');
SET @sql := IF(@col_ok > 0 AND @idx_ok = 0, 'ALTER TABLE partner_profiles ADD INDEX idx_partner_profiles_city (city_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- properties(city_id)
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'city_id');
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'properties' AND index_name = 'idx_properties_city');
SET @sql := IF(@col_ok > 0 AND @idx_ok = 0, 'ALTER TABLE properties ADD INDEX idx_properties_city (city_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- properties(service_area_id)
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'service_area_id');
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'properties' AND index_name = 'idx_properties_service_area');
SET @sql := IF(@col_ok > 0 AND @idx_ok = 0, 'ALTER TABLE properties ADD INDEX idx_properties_service_area (service_area_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- properties(city_id, customer_id) composite for city-scoped customer lookups
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name IN ('city_id', 'customer_id'));
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'properties' AND index_name = 'idx_properties_city_customer');
SET @sql := IF(@col_ok = 2 AND @idx_ok = 0, 'ALTER TABLE properties ADD INDEX idx_properties_city_customer (city_id, customer_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- bookings(city_id)
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'city_id');
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'bookings' AND index_name = 'idx_bookings_city');
SET @sql := IF(@col_ok > 0 AND @idx_ok = 0, 'ALTER TABLE bookings ADD INDEX idx_bookings_city (city_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- bookings(service_area_id)
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'service_area_id');
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'bookings' AND index_name = 'idx_bookings_service_area');
SET @sql := IF(@col_ok > 0 AND @idx_ok = 0, 'ALTER TABLE bookings ADD INDEX idx_bookings_service_area (service_area_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- bookings(city_id, status) composite for city-scoped dashboards & KPIs
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name IN ('city_id', 'status'));
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'bookings' AND index_name = 'idx_bookings_city_status');
SET @sql := IF(@col_ok = 2 AND @idx_ok = 0, 'ALTER TABLE bookings ADD INDEX idx_bookings_city_status (city_id, status)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- notifications(city_id)
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'notifications' AND column_name = 'city_id');
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'notifications' AND index_name = 'idx_notifications_city');
SET @sql := IF(@col_ok > 0 AND @idx_ok = 0, 'ALTER TABLE notifications ADD INDEX idx_notifications_city (city_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- complaints(city_id)
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'complaints' AND column_name = 'city_id');
SET @idx_ok := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'complaints' AND index_name = 'idx_complaints_city');
SET @sql := IF(@col_ok > 0 AND @idx_ok = 0, 'ALTER TABLE complaints ADD INDEX idx_complaints_city (city_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- -----------------------------------------------------------------------------
-- 2. Orphan-checked nullable FOREIGN KEY constraints (ON DELETE SET NULL)
-- -----------------------------------------------------------------------------

-- partner_profiles.city_id -> cities.id
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'partner_profiles' AND column_name = 'city_id');
SET @fk_ok := (
  SELECT COUNT(*) FROM information_schema.key_column_usage
  WHERE table_schema = DATABASE() AND table_name = 'partner_profiles'
    AND ((column_name = 'city_id' AND referenced_table_name = 'cities' AND referenced_column_name = 'id')
      OR constraint_name = 'fk_partner_profiles_city')
);
SET @orphans := (
  SELECT COUNT(*) FROM partner_profiles t
  LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
);
SET @sql := IF(
  @col_ok > 0 AND @fk_ok = 0 AND @orphans = 0,
  'ALTER TABLE partner_profiles ADD CONSTRAINT fk_partner_profiles_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- properties.city_id -> cities.id
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'city_id');
SET @fk_ok := (
  SELECT COUNT(*) FROM information_schema.key_column_usage
  WHERE table_schema = DATABASE() AND table_name = 'properties'
    AND ((column_name = 'city_id' AND referenced_table_name = 'cities' AND referenced_column_name = 'id')
      OR constraint_name = 'fk_properties_city')
);
SET @orphans := (
  SELECT COUNT(*) FROM properties t
  LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
);
SET @sql := IF(
  @col_ok > 0 AND @fk_ok = 0 AND @orphans = 0,
  'ALTER TABLE properties ADD CONSTRAINT fk_properties_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- properties.service_area_id -> service_areas.id
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'service_area_id');
SET @fk_ok := (
  SELECT COUNT(*) FROM information_schema.key_column_usage
  WHERE table_schema = DATABASE() AND table_name = 'properties'
    AND ((column_name = 'service_area_id' AND referenced_table_name = 'service_areas' AND referenced_column_name = 'id')
      OR constraint_name = 'fk_properties_service_area')
);
SET @orphans := (
  SELECT COUNT(*) FROM properties t
  LEFT JOIN service_areas r ON r.id = t.service_area_id
  WHERE t.service_area_id IS NOT NULL AND r.id IS NULL
);
SET @sql := IF(
  @col_ok > 0 AND @fk_ok = 0 AND @orphans = 0,
  'ALTER TABLE properties ADD CONSTRAINT fk_properties_service_area FOREIGN KEY (service_area_id) REFERENCES service_areas(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- bookings.city_id -> cities.id
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'city_id');
SET @fk_ok := (
  SELECT COUNT(*) FROM information_schema.key_column_usage
  WHERE table_schema = DATABASE() AND table_name = 'bookings'
    AND ((column_name = 'city_id' AND referenced_table_name = 'cities' AND referenced_column_name = 'id')
      OR constraint_name = 'fk_bookings_city')
);
SET @orphans := (
  SELECT COUNT(*) FROM bookings t
  LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
);
SET @sql := IF(
  @col_ok > 0 AND @fk_ok = 0 AND @orphans = 0,
  'ALTER TABLE bookings ADD CONSTRAINT fk_bookings_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- bookings.service_area_id -> service_areas.id
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'service_area_id');
SET @fk_ok := (
  SELECT COUNT(*) FROM information_schema.key_column_usage
  WHERE table_schema = DATABASE() AND table_name = 'bookings'
    AND ((column_name = 'service_area_id' AND referenced_table_name = 'service_areas' AND referenced_column_name = 'id')
      OR constraint_name = 'fk_bookings_service_area')
);
SET @orphans := (
  SELECT COUNT(*) FROM bookings t
  LEFT JOIN service_areas r ON r.id = t.service_area_id
  WHERE t.service_area_id IS NOT NULL AND r.id IS NULL
);
SET @sql := IF(
  @col_ok > 0 AND @fk_ok = 0 AND @orphans = 0,
  'ALTER TABLE bookings ADD CONSTRAINT fk_bookings_service_area FOREIGN KEY (service_area_id) REFERENCES service_areas(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- notifications.city_id -> cities.id
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'notifications' AND column_name = 'city_id');
SET @fk_ok := (
  SELECT COUNT(*) FROM information_schema.key_column_usage
  WHERE table_schema = DATABASE() AND table_name = 'notifications'
    AND ((column_name = 'city_id' AND referenced_table_name = 'cities' AND referenced_column_name = 'id')
      OR constraint_name = 'fk_notifications_city')
);
SET @orphans := (
  SELECT COUNT(*) FROM notifications t
  LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
);
SET @sql := IF(
  @col_ok > 0 AND @fk_ok = 0 AND @orphans = 0,
  'ALTER TABLE notifications ADD CONSTRAINT fk_notifications_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- complaints.city_id -> cities.id
SET @col_ok := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'complaints' AND column_name = 'city_id');
SET @fk_ok := (
  SELECT COUNT(*) FROM information_schema.key_column_usage
  WHERE table_schema = DATABASE() AND table_name = 'complaints'
    AND ((column_name = 'city_id' AND referenced_table_name = 'cities' AND referenced_column_name = 'id')
      OR constraint_name = 'fk_complaints_city')
);
SET @orphans := (
  SELECT COUNT(*) FROM complaints t
  LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
);
SET @sql := IF(
  @col_ok > 0 AND @fk_ok = 0 AND @orphans = 0,
  'ALTER TABLE complaints ADD CONSTRAINT fk_complaints_city FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
