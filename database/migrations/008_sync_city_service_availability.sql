-- GharBondhu Migration 008: Synchronize city_service_pricing.is_available and city_services.is_available
-- Safe, additive, idempotent, and compatible with MySQL 8.0+ / MariaDB 10.6+.
-- Preserves all existing starting_price and pricing_type values in city_service_pricing.

-- 1. Backfill any missing city_service_pricing rows from city_services without overwriting existing pricing.
INSERT IGNORE INTO city_service_pricing (city_id, service_id, starting_price, pricing_type, is_available)
SELECT cs.city_id, cs.service_id, s.base_price, s.pricing_type, cs.is_available
FROM city_services cs
INNER JOIN services s ON s.id = cs.service_id;

-- 2. Propagate disabled availability from legacy city_services writes into authoritative city_service_pricing.
UPDATE city_service_pricing csp
INNER JOIN city_services cs
  ON cs.city_id = csp.city_id AND cs.service_id = csp.service_id
SET csp.is_available = 0
WHERE cs.is_available = 0
  AND csp.is_available <> 0;

-- 3. Backfill any missing city_services rows from city_service_pricing.
INSERT IGNORE INTO city_services (city_id, service_id, is_available)
SELECT csp.city_id, csp.service_id, csp.is_available
FROM city_service_pricing csp;

-- 4. Propagate disabled availability from city_service_pricing back to city_services so both tables agree.
UPDATE city_services cs
INNER JOIN city_service_pricing csp
  ON csp.city_id = cs.city_id AND csp.service_id = cs.service_id
SET cs.is_available = 0
WHERE csp.is_available = 0
  AND cs.is_available <> 0;
