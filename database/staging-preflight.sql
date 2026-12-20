-- =============================================================================
-- GharBondhu Read-Only Pre-Flight & Post-Migration SQL Verification Script
-- Covers Migrations 001–012 (MySQL 8.0+ / MariaDB 10.6+)
-- Safe to run on staging or production (SELECT / SHOW queries only; ZERO writes).
-- =============================================================================

-- 1. Server version, SQL mode & timezone (verify MySQL 8.0+ / MariaDB 10.6+ & ONLY_FULL_GROUP_BY)
SELECT VERSION() AS mysql_version, @@sql_mode AS active_sql_mode, @@time_zone AS server_tz;

-- 2. Existing table inventory
SHOW TABLES;

-- 3. Applied migration tracking baseline (run if schema_migrations already exists)
SELECT filename, applied_at FROM schema_migrations ORDER BY filename ASC;

-- 4. Pre-Flight Conflict Audit BEFORE Migration 012 (read-only; NEVER auto-deletes)
--    4a. Duplicate normalized 10-digit mobile numbers across users
SELECT
  RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 10) AS normalized_phone_10d,
  COUNT(*) AS account_count,
  GROUP_CONCAT(CONCAT(id, ':', role, ':', email) ORDER BY id ASC SEPARATOR ' | ') AS affected_accounts
FROM users
WHERE phone IS NOT NULL
  AND CHAR_LENGTH(REGEXP_REPLACE(phone, '[^0-9]', '')) >= 10
GROUP BY RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 10)
HAVING COUNT(*) > 1;

--    4b. Users with missing or short (< 10 digits) phone numbers
SELECT id, role, email, phone
FROM users
WHERE phone IS NULL
   OR CHAR_LENGTH(REGEXP_REPLACE(phone, '[^0-9]', '')) < 10
ORDER BY id ASC;

--    4c. Duplicate email addresses (case-insensitive)
SELECT LOWER(TRIM(email)) AS normalized_email, COUNT(*) AS account_count,
       GROUP_CONCAT(CONCAT(id, ':', role) ORDER BY id ASC SEPARATOR ', ') AS accounts
FROM users
GROUP BY LOWER(TRIM(email))
HAVING COUNT(*) > 1;

-- 5. Pre-Flight Duplicate Financial Reference Check BEFORE Migration 010
SELECT 'provider_cash_collections.receipt_number' AS ref_col, LOWER(TRIM(receipt_number)) AS val, COUNT(*) AS dup_count
  FROM provider_cash_collections
  WHERE receipt_number IS NOT NULL AND TRIM(receipt_number) <> ''
  GROUP BY LOWER(TRIM(receipt_number)) HAVING COUNT(*) > 1
UNION ALL
SELECT 'provider_payouts.payment_reference', LOWER(TRIM(payment_reference)), COUNT(*)
  FROM provider_payouts
  WHERE payment_reference IS NOT NULL AND TRIM(payment_reference) <> ''
  GROUP BY LOWER(TRIM(payment_reference)) HAVING COUNT(*) > 1
UNION ALL
SELECT 'manager_commission_settlements.payment_reference', LOWER(TRIM(payment_reference)), COUNT(*)
  FROM manager_commission_settlements
  WHERE payment_reference IS NOT NULL AND TRIM(payment_reference) <> ''
  GROUP BY LOWER(TRIM(payment_reference)) HAVING COUNT(*) > 1;

-- 6. Legacy location review flags (must be preserved, never guessed)
SELECT 'partner_profiles' AS tbl, COUNT(*) AS needs_review
  FROM partner_profiles WHERE needs_location_review = 1
UNION ALL
SELECT 'properties', COUNT(*) FROM properties WHERE needs_location_review = 1
UNION ALL
SELECT 'bookings', COUNT(*) FROM bookings WHERE needs_location_review = 1;

-- 7. Pre-migration 005 orphan reference audit (non-zero counts cause FK skip)
SELECT 'partner_profiles.city_id' AS fk_column, COUNT(*) AS orphan_count
  FROM partner_profiles t LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
UNION ALL
SELECT 'properties.city_id', COUNT(*)
  FROM properties t LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
UNION ALL
SELECT 'properties.service_area_id', COUNT(*)
  FROM properties t LEFT JOIN service_areas r ON r.id = t.service_area_id
  WHERE t.service_area_id IS NOT NULL AND r.id IS NULL
UNION ALL
SELECT 'bookings.city_id', COUNT(*)
  FROM bookings t LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
UNION ALL
SELECT 'bookings.service_area_id', COUNT(*)
  FROM bookings t LEFT JOIN service_areas r ON r.id = t.service_area_id
  WHERE t.service_area_id IS NOT NULL AND r.id IS NULL
UNION ALL
SELECT 'notifications.city_id', COUNT(*)
  FROM notifications t LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL
UNION ALL
SELECT 'complaints.city_id', COUNT(*)
  FROM complaints t LEFT JOIN cities r ON r.id = t.city_id
  WHERE t.city_id IS NOT NULL AND r.id IS NULL;

-- 8. Seed baseline & backfill completeness check (migrations 002, 004, 008, 011)
SELECT 'services_total' AS metric, COUNT(*) AS val FROM services
UNION ALL SELECT 'services_distinct_slugs', COUNT(DISTINCT slug) FROM services
UNION ALL SELECT 'plans_total', COUNT(*) FROM subscription_plans
UNION ALL SELECT 'cities_active', COUNT(*) FROM cities WHERE is_active = 1
UNION ALL SELECT 'service_areas_active', COUNT(*) FROM service_areas WHERE is_active = 1
UNION ALL SELECT 'commission_rules_active', COUNT(*) FROM platform_commission_rules WHERE is_active = 1
UNION ALL SELECT 'bookings_missing_base_amount', COUNT(*) FROM bookings WHERE base_amount IS NULL
UNION ALL SELECT 'earnings_missing_commissionable_amount', COUNT(*) FROM provider_earnings WHERE commissionable_amount IS NULL
UNION ALL SELECT 'legacy_partner_commissions', COUNT(*) FROM partner_commissions;

-- 9. Post-migration Schema Verification across Migrations 001–012
--    9a. Required tables introduced in 001–012
SELECT table_name, table_rows
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_name IN (
    'users','sessions','customer_profiles','partner_profiles','properties','services','subscription_plans',
    'bookings','booking_status_history','booking_assignments','subscriptions','inspection_reports','inspection_photos',
    'invoices','payments','partner_commissions','notifications','reviews','complaints','admin_activity_logs',
    'states','cities','service_areas','pincodes','city_admins','provider_service_areas','provider_services',
    'provider_availability','city_services','city_service_pricing','platform_commission_rules',
    'provider_earnings','provider_payouts','service_area_requests',
    'uploaded_files','booking_media','booking_corrections','provider_approval_history',
    'review_moderation_history','city_manager_commission_rates','provider_cash_collections',
    'provider_cash_liabilities','provider_payout_requests','manager_commission_settlements','manager_commission_ledger',
    'booking_estimates','booking_estimate_items','booking_estimate_history',
    'booking_completion_otps','booking_completion_otp_audit','auth_audit_logs','schema_migrations'
  )
ORDER BY table_name ASC;

--    9b. Critical Indexes across Migrations 005, 010, 011, 012
SELECT table_name, index_name, non_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_list
FROM information_schema.statistics
WHERE table_schema = DATABASE()
  AND index_name IN (
    'idx_partner_profiles_city',
    'idx_properties_city', 'idx_properties_service_area', 'idx_properties_city_customer',
    'idx_bookings_city', 'idx_bookings_service_area', 'idx_bookings_city_status',
    'idx_notifications_city', 'idx_complaints_city',
    'uq_pcc_receipt_number', 'uq_pp_payment_reference', 'uq_mcs_payment_reference',
    'uq_booking_estimate_revision', 'idx_be_booking_status', 'idx_bei_estimate', 'idx_beh_booking_created',
    'uq_users_firebase_uid', 'idx_users_phone_normalized',
    'idx_bco_booking_status', 'idx_bco_expires_at', 'idx_bcoa_booking_created', 'idx_aal_event_created'
  )
GROUP BY table_name, index_name, non_unique
ORDER BY table_name, index_name;

--    9c. Foreign Key Verification (005, 011, 012)
SELECT table_name, constraint_name, column_name, referenced_table_name, referenced_column_name
FROM information_schema.key_column_usage
WHERE table_schema = DATABASE()
  AND referenced_table_name IS NOT NULL
  AND constraint_name IN (
    'fk_partner_profiles_city',
    'fk_properties_city', 'fk_properties_service_area',
    'fk_bookings_city', 'fk_bookings_service_area',
    'fk_notifications_city', 'fk_complaints_city',
    'fk_be_booking', 'fk_bei_estimate', 'fk_beh_booking',
    'fk_bco_booking', 'fk_bco_requested_by', 'fk_bcoa_booking', 'fk_aal_user'
  )
ORDER BY table_name, constraint_name;

--    9d. Migration 011 pricing_type ENUM & Migration 012 user identity columns verification
SELECT table_name, column_name, column_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = DATABASE()
  AND (
    (column_name = 'pricing_type' AND table_name IN ('services','city_service_pricing','provider_services','bookings'))
    OR (table_name = 'users' AND column_name IN ('firebase_uid','phone_normalized','phone_verified','phone_verified_at','auth_provider'))
    OR (table_name = 'booking_completion_otps' AND column_name IN ('otp_hash','customer_otp_encrypted','status','attempts_used','max_attempts','expires_at','locked_until'))
  )
ORDER BY table_name, ordinal_position;
