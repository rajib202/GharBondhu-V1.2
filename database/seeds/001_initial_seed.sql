-- GharSathi Initial Seed Data (Services & Configurable Subscription Plans)
-- Safe to run multiple times using INSERT IGNORE.
-- NOTE: No admin password is stored here. Set ADMIN_EMAIL and ADMIN_PASSWORD
-- in .env or complete the one-time Admin Setup form on first launch.

INSERT IGNORE INTO services (slug, name, category, summary, description, base_price, price_unit, duration_label, is_active, sort_order) VALUES
('property-inspection', 'Property Inspection', 'Property Care', 'Structured 10-point checkup with photographs and a written condition report.', 'Ideal for outstation and NRI homeowners in Dibrugarh. Covers doors, windows, dampness, water leakage, visible electrical panels, plumbing joints, cleanliness, and perimeter security with time-stamped photos.', 899.00, 'per visit', '90 mins', 1, 1),
('monthly-property-watch', 'Monthly Property Watch', 'Property Care', 'Scheduled monthly site visits, ventilation, meter readings, and photo updates.', 'Dedicated local field caretaker visits your locked home or plot in Dibrugarh every month, checks locks and drainage, airs out rooms, records electricity meter readings, and shares an inspection report.', 699.00, 'per month', 'Monthly', 1, 2),
('complete-property-management', 'Complete Property Management', 'Property Care', 'End-to-end upkeep, vendor coordination, tenant checks, and rent readiness.', 'Comprehensive peace of mind for residential and rental owners. Includes regular inspections, preventive maintenance scheduling, tenant move-in documentation, bill reminders, and priority repairs.', 1999.00, 'per month', 'Ongoing', 1, 3),
('plumbing', 'Plumbing', 'Repairs & Maintenance', 'Leak repairs, tap replacements, pipeline flushing, and bathroom fixture fitting.', 'Verified Dibrugarh plumbers for overhead tank overflow fixes, concealed leak detection, commode and sink servicing, motor valve repairs, and new bathroom fitting installations.', 399.00, 'starting', '1–2 hrs', 1, 4),
('electrical-repairs', 'Electrical Repairs', 'Repairs & Maintenance', 'MCB faults, switchboard replacement, inverter wiring, and appliance points.', 'Licensed local electricians addressing short circuits, earthing checks, ceiling fan installation, LED lighting upgrades, distribution board servicing, and surge protection.', 349.00, 'starting', '1–2 hrs', 1, 5),
('ac-servicing', 'AC Servicing', 'Appliances & Cooling', 'Foam-jet coil cleaning, drain clearance, filter wash, and cooling check.', 'Thorough servicing for split and window ACs to withstand Humid Assam summers. Includes indoor/outdoor unit jet cleaning, condenser fin inspection, and gas pressure diagnosis.', 599.00, 'per unit', '60 mins', 1, 6),
('home-cleaning', 'Home Cleaning', 'Cleaning', 'Deep floor scrubbing, kitchen degreasing, bathroom descaling, and balcony wash.', 'Trained crew equipped with safe cleaning agents for occupied or vacant flats and bungalows across Graham Bazar, Chowkidinghee, Boiragimoth, and surrounding localities.', 1499.00, 'starting', '3–5 hrs', 1, 7),
('painting', 'Painting', 'Renovation', 'Interior wall repainting, dampness primer treatment, and exterior touch-ups.', 'Moisture-resistant primers and smooth emulsion finishes tailored for Dibrugarh monsoon conditions. Includes surface sanding, crack filling, masking, and tidy post-job cleanup.', 18.00, 'per sq ft', 'Project', 1, 8),
('appliance-repair', 'Appliance Repair', 'Appliances & Cooling', 'Servicing for washing machines, refrigerators, geysers, and RO purifiers.', 'Transparent doorstep diagnosis and repair for everyday household appliances with upfront labour pricing before work begins.', 449.00, 'inspection', '1–2 hrs', 1, 9),
('rental-move-prep', 'Rental Move-in / Move-out Preparation', 'Property Care', 'Handover cleaning, minor repairs, paint touch-up, and photo inventory report.', 'Prepare your flat or house quickly between tenancies. Combines deep cleaning, plumbing and electrical checks, key handover checklist, and baseline condition photos.', 2499.00, 'starting', 'Full day', 1, 10);

INSERT IGNORE INTO subscription_plans (slug, name, tagline, price_min, price_max, default_monthly_price, features_json, is_active) VALUES
('property-watch', 'Property Watch', 'For vacant homes, apartments, and outstation owners needing eyes on the ground.', 499.00, 999.00, 699.00, JSON_ARRAY(
  '1 scheduled visit every month by a verified GharSathi inspector',
  'Doors, locks, windows, and roof/ceiling leakage check',
  'Written inspection report with timestamped site photographs',
  'Electricity & water meter snapshot shared on your dashboard',
  'Direct WhatsApp support desk for urgent site follow-ups'
), 1),
('property-management', 'Property Management', 'For families and landlords wanting complete upkeep and tenant coordination.', 1499.00, 2499.00, 1999.00, JSON_ARRAY(
  '2 scheduled visits every month with detailed 10-point reports',
  'Priority coordination of plumbers, electricians, and cleaners',
  'Tenant move-in / move-out condition checklist and photo archive',
  'Preventive seasonal maintenance before and after Assam monsoons',
  'Transparent monthly invoices with UPI or cash verification'
), 1);
