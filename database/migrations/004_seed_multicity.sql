-- GharBondhu Migration 004: Idempotent Multi-City Launch Seed
-- Seeds India -> Assam -> 7 launch cities, neighborhoods, pincodes,
-- 24 marketplace services across 4 categories, city availability/pricing,
-- and default global 20% platform / 80% provider commission rule.

INSERT IGNORE INTO states (country, name, code, is_active)
VALUES ('India', 'Assam', 'AS', 1);

SET @assam_id := (SELECT id FROM states WHERE country = 'India' AND name = 'Assam' LIMIT 1);

INSERT IGNORE INTO cities (state_id, name, slug, is_active, launch_order) VALUES
(@assam_id, 'Dibrugarh', 'dibrugarh', 1, 1),
(@assam_id, 'Guwahati', 'guwahati', 1, 2),
(@assam_id, 'Jorhat', 'jorhat', 1, 3),
(@assam_id, 'Tinsukia', 'tinsukia', 1, 4),
(@assam_id, 'Sivasagar', 'sivasagar', 1, 5),
(@assam_id, 'Tezpur', 'tezpur', 1, 6),
(@assam_id, 'Nagaon', 'nagaon', 1, 7);

SET @c_dib := (SELECT id FROM cities WHERE slug = 'dibrugarh' LIMIT 1);
SET @c_guw := (SELECT id FROM cities WHERE slug = 'guwahati' LIMIT 1);
SET @c_jor := (SELECT id FROM cities WHERE slug = 'jorhat' LIMIT 1);
SET @c_tin := (SELECT id FROM cities WHERE slug = 'tinsukia' LIMIT 1);
SET @c_siv := (SELECT id FROM cities WHERE slug = 'sivasagar' LIMIT 1);
SET @c_tez := (SELECT id FROM cities WHERE slug = 'tezpur' LIMIT 1);
SET @c_nag := (SELECT id FROM cities WHERE slug = 'nagaon' LIMIT 1);

-- Service Areas per city
INSERT IGNORE INTO service_areas (city_id, name, slug, is_active) VALUES
(@c_dib, 'Graham Bazar', 'graham-bazar', 1),
(@c_dib, 'Chowkidinghee', 'chowkidinghee', 1),
(@c_dib, 'Boiragimoth', 'boiragimoth', 1),
(@c_dib, 'Milan Nagar', 'milan-nagar', 1),
(@c_dib, 'AMC Road (Jalan Nagar)', 'amc-road', 1),
(@c_guw, 'Beltola', 'beltola', 1),
(@c_guw, 'GS Road / Dispur', 'gs-road-dispur', 1),
(@c_guw, 'Zoo Road', 'zoo-road', 1),
(@c_guw, 'Six Mile', 'six-mile', 1),
(@c_guw, 'Panbazar', 'panbazar', 1),
(@c_jor, 'Gar-Ali', 'gar-ali', 1),
(@c_jor, 'Rowriah', 'rowriah', 1),
(@c_jor, 'AT Road', 'at-road-jorhat', 1),
(@c_jor, 'Bongal Pukhuri', 'bongal-pukhuri', 1),
(@c_tin, 'Thana Chariali', 'thana-chariali', 1),
(@c_tin, 'Borguri', 'borguri', 1),
(@c_tin, 'Hijuguri', 'hijuguri', 1),
(@c_siv, 'Station Chariali', 'station-chariali', 1),
(@c_siv, 'Babupatty', 'babupatty', 1),
(@c_siv, 'Amolapatty', 'amolapatty', 1),
(@c_tez, 'Main Road / Chowk', 'tezpur-main-road', 1),
(@c_tez, 'Mission Chariali', 'mission-chariali', 1),
(@c_tez, 'Ketekibari', 'ketekibari', 1),
(@c_nag, 'Haibargaon', 'haibargaon', 1),
(@c_nag, 'Christianpatty', 'christianpatty', 1),
(@c_nag, 'Fauzdaripatty', 'fauzdaripatty', 1);

-- Representative pincodes per service area
INSERT IGNORE INTO pincodes (city_id, service_area_id, code, is_active)
SELECT sa.city_id, sa.id,
  CASE sa.slug
    WHEN 'graham-bazar' THEN '786001'
    WHEN 'chowkidinghee' THEN '786001'
    WHEN 'boiragimoth' THEN '786003'
    WHEN 'milan-nagar' THEN '786003'
    WHEN 'amc-road' THEN '786002'
    WHEN 'beltola' THEN '781028'
    WHEN 'gs-road-dispur' THEN '781006'
    WHEN 'zoo-road' THEN '781024'
    WHEN 'six-mile' THEN '781022'
    WHEN 'panbazar' THEN '781001'
    WHEN 'gar-ali' THEN '785001'
    WHEN 'rowriah' THEN '785005'
    WHEN 'at-road-jorhat' THEN '785001'
    WHEN 'bongal-pukhuri' THEN '785001'
    WHEN 'thana-chariali' THEN '786125'
    WHEN 'borguri' THEN '786126'
    WHEN 'hijuguri' THEN '786192'
    WHEN 'station-chariali' THEN '785640'
    WHEN 'babupatty' THEN '785640'
    WHEN 'amolapatty' THEN '785640'
    WHEN 'tezpur-main-road' THEN '784001'
    WHEN 'mission-chariali' THEN '784154'
    WHEN 'ketekibari' THEN '784001'
    WHEN 'haibargaon' THEN '782002'
    WHEN 'christianpatty' THEN '782001'
    WHEN 'fauzdaripatty' THEN '782001'
    ELSE '786001'
  END,
  1
FROM service_areas sa;

-- Upgrade existing 10 service rows to normalized marketplace categories (without deleting IDs)
UPDATE services SET category = 'PROPERTY MANAGEMENT' WHERE slug IN ('property-inspection', 'monthly-property-watch', 'complete-property-management', 'rental-move-prep');
UPDATE services SET category = 'HOME MAINTENANCE' WHERE slug IN ('plumbing', 'electrical-repairs', 'ac-servicing', 'painting', 'appliance-repair');
UPDATE services SET category = 'HOME CLEANING' WHERE slug IN ('home-cleaning');
UPDATE services SET pricing_type = 'quotation' WHERE slug IN ('painting', 'rental-move-prep');

-- Seed 14 additional marketplace services across all 4 core categories (total 24 services)
INSERT IGNORE INTO services (slug, name, category, summary, description, base_price, price_unit, pricing_type, duration_label, is_active, sort_order) VALUES
('carpentry', 'Carpentry & Woodwork', 'HOME MAINTENANCE', 'Door locks, hinges, wardrobes, cabinets, and furniture repairs.', 'Experienced local carpenters for main door alignment, cupboard repairs, modular kitchen hinge fixes, and custom woodwork adjustments.', 449.00, 'starting', 'fixed', '1–2 hrs', 1, 11),
('roof-waterproofing', 'Roof & Damp Waterproofing', 'HOME MAINTENANCE', 'Seepage inspection, terrace coating, and monsoon damp treatment.', 'Stops ceiling drips, exterior wall cracks, and monsoon seepage with primer sealing and protective waterproof coats.', 22.00, 'per sq ft', 'quotation', 'Project', 1, 12),
('inverter-ups-service', 'Inverter & UPS Servicing', 'HOME MAINTENANCE', 'Battery distilled water top-up, backup diagnostics, and wiring.', 'Keep power backup reliable with terminal cleaning, load checks, inverter changeover setup, and battery replacement support.', 399.00, 'per visit', 'fixed', '60 mins', 1, 13),
('plumbing-tank-motor', 'Water Tank & Motor Repair', 'HOME MAINTENANCE', 'Overhead tank valve fixes, pump rewinding, and pipeline pressure checks.', 'Fast diagnosis for motor jamming, dry-run issues, float switches, and leaking main supply risers.', 499.00, 'starting', 'fixed', '1–2 hrs', 1, 14),
('geyser-installation', 'Geyser & RO Installation', 'HOME MAINTENANCE', 'Wall mounting, safe earthing check, inlet/outlet fitting, and testing.', 'Clean doorstep installation and annual descaling for electric geysers, gas geysers, and domestic RO water purifiers.', 499.00, 'per unit', 'fixed', '60 mins', 1, 15),
('bathroom-deep-clean', 'Bathroom Deep Cleaning', 'HOME CLEANING', 'Hard-water stain removal, tile grouting scrub, and sanitization.', 'Machine-assisted descaling for tiles, washbasins, glass partitions, exhaust fans, and fittings.', 549.00, 'per bathroom', 'fixed', '90 mins', 1, 16),
('kitchen-deep-clean', 'Kitchen Deep Cleaning', 'HOME CLEANING', 'Chimney exterior, slab degreasing, cabinet wipe-down, and sink polish.', 'Restores tiled walls, countertops, exhaust vents, and storage fronts from stubborn oil and grease.', 1199.00, 'starting', 'fixed', '2–3 hrs', 1, 17),
('sofa-carpet-cleaning', 'Sofa & Carpet Shampooing', 'HOME CLEANING', 'Injection-extraction upholstery wash and dust-mite removal.', 'Fabric-safe foam cleaning for 3-seater/5-seater sofas, dining chairs, mattresses, and living room carpets.', 899.00, 'starting', 'fixed', '2 hrs', 1, 18),
('water-tank-cleaning', 'Overhead Water Tank Cleaning', 'HOME CLEANING', 'Mechanized sludge suction, high-pressure scrubbing, and UV sanitization.', 'Hygienic 4-stage cleaning for residential overhead Sintex/RCC and underground water storage tanks.', 799.00, 'per tank', 'fixed', '2 hrs', 1, 19),
('pest-control', 'Home Pest Control', 'OTHER SERVICES', 'Cockroach, ant, termite barrier, and mosquito control treatment.', 'Odourless gel and spray treatments safe for families with kids and pets, performed by trained local technicians.', 999.00, 'starting', 'fixed', '2 hrs', 1, 20),
('moving-shifting-help', 'Packers & Local Shifting', 'OTHER SERVICES', 'Careful packing, loading, intra-city transport, and unloading.', 'Coordinated local shifting crew with protective wrapping for home appliances, furniture, and fragile items.', 2499.00, 'starting', 'quotation', 'Half day', 1, 21),
('interior-renovation', 'Home Renovation & Tile Work', 'OTHER SERVICES', 'Floor tiling, false ceiling, modular kitchen, and remodelling estimates.', 'Site survey, material estimation, and supervised contractor execution for residential upgrades.', 0.00, 'on quote', 'quotation', 'Project', 1, 22),
('garden-lawn-care', 'Garden & Compound Upkeep', 'OTHER SERVICES', 'Grass cutting, hedge trimming, drainage clearing, and seasonal care.', 'Keep vacant plots, bungalows, and front yards clean and well-maintained year-round.', 699.00, 'per visit', 'fixed', '2–3 hrs', 1, 23),
('tenant-verification-visit', 'Tenant Handover & Key Care', 'PROPERTY MANAGEMENT', 'Key custody, meter reading, tenant ID documentation, and move-in checklist.', 'Designed for outstation landlords needing trustworthy on-ground coordination during tenant changes.', 1299.00, 'per visit', 'fixed', '2 hrs', 1, 24);

-- Enable all active services in every launch city by default
INSERT IGNORE INTO city_services (city_id, service_id, is_available)
SELECT c.id, s.id, 1
FROM cities c
CROSS JOIN services s
WHERE c.is_active = 1 AND s.is_active = 1;

-- City-specific sample pricing (Guwahati slightly higher urban rates; Dibrugarh/Jorhat baseline)
INSERT IGNORE INTO city_service_pricing (city_id, service_id, starting_price, pricing_type)
SELECT c.id, s.id,
  CASE
    WHEN s.pricing_type = 'quotation' AND s.base_price = 0 THEN 0
    WHEN c.slug = 'guwahati' AND s.base_price >= 200 THEN ROUND(s.base_price * 1.15, 0)
    WHEN c.slug IN ('sivasagar', 'nagaon') AND s.base_price >= 200 THEN ROUND(s.base_price * 0.95, 0)
    ELSE s.base_price
  END,
  s.pricing_type
FROM cities c
CROSS JOIN services s
WHERE c.is_active = 1 AND s.is_active = 1;

-- Default global platform commission rule (20% platform / 80% provider)
INSERT INTO platform_commission_rules (scope, label, platform_percent, provider_percent, is_active)
SELECT 'global', 'Default Marketplace Split (80% Provider / 20% Platform)', 20.00, 80.00, 1
WHERE NOT EXISTS (SELECT 1 FROM platform_commission_rules WHERE scope = 'global' AND is_active = 1);
