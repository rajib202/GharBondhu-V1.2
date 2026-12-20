import type {
  CityRecord,
  CommissionRuleRecord,
  MarketplaceCategory,
  PricingType,
  ServiceRecord,
  StateRecord,
} from '../../src/shared/types.ts';

export const DEFAULT_PLATFORM_COMMISSION_PERCENT = 20;

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export const INITIAL_STATES: StateRecord[] = [
  { id: 1, country: 'India', name: 'Assam', code: 'AS', isActive: true },
];

export const INITIAL_CITIES: CityRecord[] = [
  {
    id: 1,
    stateId: 1,
    stateName: 'Assam',
    country: 'India',
    name: 'Dibrugarh',
    slug: 'dibrugarh',
    isActive: true,
    launchOrder: 1,
    areas: [
      { id: 101, cityId: 1, name: 'Graham Bazar', slug: 'graham-bazar', isActive: true, pincodes: ['786001'] },
      { id: 102, cityId: 1, name: 'Chowkidinghee', slug: 'chowkidinghee', isActive: true, pincodes: ['786001'] },
      { id: 103, cityId: 1, name: 'Boiragimoth', slug: 'boiragimoth', isActive: true, pincodes: ['786003'] },
      { id: 104, cityId: 1, name: 'Milan Nagar', slug: 'milan-nagar', isActive: true, pincodes: ['786003'] },
      { id: 105, cityId: 1, name: 'AMC Road (Jalan Nagar)', slug: 'amc-road', isActive: true, pincodes: ['786002'] },
    ],
  },
  {
    id: 2,
    stateId: 1,
    stateName: 'Assam',
    country: 'India',
    name: 'Guwahati',
    slug: 'guwahati',
    isActive: true,
    launchOrder: 2,
    areas: [
      { id: 201, cityId: 2, name: 'Beltola', slug: 'beltola', isActive: true, pincodes: ['781028'] },
      { id: 202, cityId: 2, name: 'GS Road / Dispur', slug: 'gs-road-dispur', isActive: true, pincodes: ['781006'] },
      { id: 203, cityId: 2, name: 'Zoo Road', slug: 'zoo-road', isActive: true, pincodes: ['781024'] },
      { id: 204, cityId: 2, name: 'Six Mile', slug: 'six-mile', isActive: true, pincodes: ['781022'] },
      { id: 205, cityId: 2, name: 'Panbazar', slug: 'panbazar', isActive: true, pincodes: ['781001'] },
    ],
  },
  {
    id: 3,
    stateId: 1,
    stateName: 'Assam',
    country: 'India',
    name: 'Jorhat',
    slug: 'jorhat',
    isActive: true,
    launchOrder: 3,
    areas: [
      { id: 301, cityId: 3, name: 'Gar-Ali', slug: 'gar-ali', isActive: true, pincodes: ['785001'] },
      { id: 302, cityId: 3, name: 'Rowriah', slug: 'rowriah', isActive: true, pincodes: ['785005'] },
      { id: 303, cityId: 3, name: 'AT Road', slug: 'at-road-jorhat', isActive: true, pincodes: ['785001'] },
      { id: 304, cityId: 3, name: 'Bongal Pukhuri', slug: 'bongal-pukhuri', isActive: true, pincodes: ['785001'] },
    ],
  },
  {
    id: 4,
    stateId: 1,
    stateName: 'Assam',
    country: 'India',
    name: 'Tinsukia',
    slug: 'tinsukia',
    isActive: true,
    launchOrder: 4,
    areas: [
      { id: 401, cityId: 4, name: 'Thana Chariali', slug: 'thana-chariali', isActive: true, pincodes: ['786125'] },
      { id: 402, cityId: 4, name: 'Borguri', slug: 'borguri', isActive: true, pincodes: ['786126'] },
      { id: 403, cityId: 4, name: 'Hijuguri', slug: 'hijuguri', isActive: true, pincodes: ['786192'] },
    ],
  },
  {
    id: 5,
    stateId: 1,
    stateName: 'Assam',
    country: 'India',
    name: 'Sivasagar',
    slug: 'sivasagar',
    isActive: true,
    launchOrder: 5,
    areas: [
      { id: 501, cityId: 5, name: 'Station Chariali', slug: 'station-chariali', isActive: true, pincodes: ['785640'] },
      { id: 502, cityId: 5, name: 'Babupatty', slug: 'babupatty', isActive: true, pincodes: ['785640'] },
      { id: 503, cityId: 5, name: 'Amolapatty', slug: 'amolapatty', isActive: true, pincodes: ['785640'] },
    ],
  },
  {
    id: 6,
    stateId: 1,
    stateName: 'Assam',
    country: 'India',
    name: 'Tezpur',
    slug: 'tezpur',
    isActive: true,
    launchOrder: 6,
    areas: [
      { id: 601, cityId: 6, name: 'Main Road / Chowk', slug: 'tezpur-main-road', isActive: true, pincodes: ['784001'] },
      { id: 602, cityId: 6, name: 'Mission Chariali', slug: 'mission-chariali', isActive: true, pincodes: ['784154'] },
      { id: 603, cityId: 6, name: 'Ketekibari', slug: 'ketekibari', isActive: true, pincodes: ['784001'] },
    ],
  },
  {
    id: 7,
    stateId: 1,
    stateName: 'Assam',
    country: 'India',
    name: 'Nagaon',
    slug: 'nagaon',
    isActive: true,
    launchOrder: 7,
    areas: [
      { id: 701, cityId: 7, name: 'Haibargaon', slug: 'haibargaon', isActive: true, pincodes: ['782002'] },
      { id: 702, cityId: 7, name: 'Christianpatty', slug: 'christianpatty', isActive: true, pincodes: ['782001'] },
      { id: 703, cityId: 7, name: 'Fauzdaripatty', slug: 'fauzdaripatty', isActive: true, pincodes: ['782001'] },
    ],
  },
];

export const INITIAL_MARKETPLACE_SERVICES: ServiceRecord[] = [
  // PROPERTY MANAGEMENT
  {
    id: 1,
    slug: 'property-inspection',
    name: 'Property Inspection',
    category: 'PROPERTY MANAGEMENT',
    summary: 'Structured 10-point checkup with photographs and a written condition report.',
    description: 'Ideal for outstation and NRI homeowners. Covers doors, windows, dampness, water leakage, visible electrical panels, plumbing joints, cleanliness, and perimeter security with timestamped photos.',
    basePrice: 899,
    priceUnit: 'per visit',
    pricingType: 'fixed',
    durationLabel: '90 mins',
    isActive: true,
    sortOrder: 1,
    imageUrl: '/src/assets/images/service_inspection_1797656572535.jpg',
  },
  {
    id: 2,
    slug: 'monthly-property-watch',
    name: 'Monthly Property Watch',
    category: 'PROPERTY MANAGEMENT',
    summary: 'Scheduled monthly site visits, ventilation, meter readings, and photo updates.',
    description: 'Dedicated local field caretaker visits your locked home or plot every month, checks locks and drainage, airs out rooms, records electricity meter readings, and shares an inspection report.',
    basePrice: 699,
    priceUnit: 'per month',
    pricingType: 'fixed',
    durationLabel: 'Monthly',
    isActive: true,
    sortOrder: 2,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },
  {
    id: 3,
    slug: 'complete-property-management',
    name: 'Complete Property Management',
    category: 'PROPERTY MANAGEMENT',
    summary: 'End-to-end upkeep, vendor coordination, tenant checks, and rent readiness.',
    description: 'Comprehensive peace of mind for residential and rental owners. Includes regular inspections, preventive maintenance scheduling, tenant move-in documentation, and priority repairs.',
    basePrice: 1999,
    priceUnit: 'per month',
    pricingType: 'fixed',
    durationLabel: 'Ongoing',
    isActive: true,
    sortOrder: 3,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },
  {
    id: 10,
    slug: 'rental-move-prep',
    name: 'Rental Move-in / Move-out Preparation',
    category: 'PROPERTY MANAGEMENT',
    summary: 'Handover cleaning, minor repairs, paint touch-up, and photo inventory report.',
    description: 'Prepare your flat or house quickly between tenancies. Combines deep cleaning, plumbing and electrical checks, key handover checklist, and baseline condition photos.',
    basePrice: 2499,
    priceUnit: 'starting',
    pricingType: 'quotation',
    durationLabel: 'Full day',
    isActive: true,
    sortOrder: 4,
    imageUrl: '/src/assets/images/service_inspection_1797656572535.jpg',
  },
  {
    id: 24,
    slug: 'tenant-verification-visit',
    name: 'Tenant Handover & Key Care',
    category: 'PROPERTY MANAGEMENT',
    summary: 'Key custody, meter reading, tenant ID documentation, and move-in checklist.',
    description: 'Designed for outstation landlords needing trustworthy on-ground coordination during tenant changes.',
    basePrice: 1299,
    priceUnit: 'per visit',
    pricingType: 'fixed',
    durationLabel: '2 hrs',
    isActive: true,
    sortOrder: 5,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },

  // HOME MAINTENANCE
  {
    id: 4,
    slug: 'plumbing',
    name: 'Plumbing',
    category: 'HOME MAINTENANCE',
    summary: 'Leak repairs, tap replacements, pipeline flushing, and bathroom fixture fitting.',
    description: 'Verified local plumbers for overhead tank overflow fixes, concealed leak detection, commode and sink servicing, motor valve repairs, and new bathroom fitting installations.',
    basePrice: 399,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '1–2 hrs',
    isActive: true,
    sortOrder: 6,
    imageUrl: '/src/assets/images/service_plumbing_electrical_1797656574137.jpg',
  },
  {
    id: 5,
    slug: 'electrical-repairs',
    name: 'Electrical Repairs',
    category: 'HOME MAINTENANCE',
    summary: 'MCB faults, switchboard replacement, inverter wiring, and appliance points.',
    description: 'Licensed local electricians addressing short circuits, earthing checks, ceiling fan installation, LED lighting upgrades, distribution board servicing, and surge protection.',
    basePrice: 349,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '1–2 hrs',
    isActive: true,
    sortOrder: 7,
    imageUrl: '/src/assets/images/service_plumbing_electrical_1797656574137.jpg',
  },
  {
    id: 6,
    slug: 'ac-servicing',
    name: 'AC Servicing',
    category: 'HOME MAINTENANCE',
    summary: 'Foam-jet coil cleaning, drain clearance, filter wash, and cooling check.',
    description: 'Thorough servicing for split and window ACs to withstand humid Assam summers. Includes indoor/outdoor unit jet cleaning, condenser fin inspection, and gas pressure diagnosis.',
    basePrice: 599,
    priceUnit: 'per unit',
    pricingType: 'fixed',
    durationLabel: '60 mins',
    isActive: true,
    sortOrder: 8,
    imageUrl: '/src/assets/images/service_ac_maintenance_1797656574348.jpg',
  },
  {
    id: 8,
    slug: 'painting',
    name: 'Painting',
    category: 'HOME MAINTENANCE',
    summary: 'Interior wall repainting, dampness primer treatment, and exterior touch-ups.',
    description: 'Moisture-resistant primers and smooth emulsion finishes tailored for Assam monsoon conditions. Includes surface sanding, crack filling, masking, and tidy cleanup.',
    basePrice: 18,
    priceUnit: 'per sq ft',
    pricingType: 'quotation',
    durationLabel: 'Project',
    isActive: true,
    sortOrder: 9,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },
  {
    id: 9,
    slug: 'appliance-repair',
    name: 'Appliance Repair',
    category: 'HOME MAINTENANCE',
    summary: 'Servicing for washing machines, refrigerators, geysers, and RO purifiers.',
    description: 'Transparent doorstep diagnosis and repair for everyday household appliances with upfront labour pricing before work begins.',
    basePrice: 449,
    priceUnit: 'inspection',
    pricingType: 'fixed',
    durationLabel: '1–2 hrs',
    isActive: true,
    sortOrder: 10,
    imageUrl: '/src/assets/images/service_ac_maintenance_1797656574348.jpg',
  },
  {
    id: 11,
    slug: 'carpentry',
    name: 'Carpentry & Woodwork',
    category: 'HOME MAINTENANCE',
    summary: 'Door locks, hinges, wardrobes, cabinets, and furniture repairs.',
    description: 'Experienced local carpenters for main door alignment, cupboard repairs, modular kitchen hinge fixes, and custom woodwork adjustments.',
    basePrice: 449,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '1–2 hrs',
    isActive: true,
    sortOrder: 11,
    imageUrl: '/src/assets/images/service_plumbing_electrical_1797656574137.jpg',
  },
  {
    id: 12,
    slug: 'roof-waterproofing',
    name: 'Roof & Damp Waterproofing',
    category: 'HOME MAINTENANCE',
    summary: 'Seepage inspection, terrace coating, and monsoon damp treatment.',
    description: 'Stops ceiling drips, exterior wall cracks, and monsoon seepage with primer sealing and protective waterproof coats.',
    basePrice: 22,
    priceUnit: 'per sq ft',
    pricingType: 'quotation',
    durationLabel: 'Project',
    isActive: true,
    sortOrder: 12,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },
  {
    id: 13,
    slug: 'inverter-ups-service',
    name: 'Inverter & UPS Servicing',
    category: 'HOME MAINTENANCE',
    summary: 'Battery distilled water top-up, backup diagnostics, and wiring.',
    description: 'Keep power backup reliable with terminal cleaning, load checks, inverter changeover setup, and battery replacement support.',
    basePrice: 399,
    priceUnit: 'per visit',
    pricingType: 'fixed',
    durationLabel: '60 mins',
    isActive: true,
    sortOrder: 13,
    imageUrl: '/src/assets/images/service_ac_maintenance_1797656574348.jpg',
  },
  {
    id: 14,
    slug: 'plumbing-tank-motor',
    name: 'Water Tank & Motor Repair',
    category: 'HOME MAINTENANCE',
    summary: 'Overhead tank valve fixes, pump rewinding, and pipeline pressure checks.',
    description: 'Fast diagnosis for motor jamming, dry-run issues, float switches, and leaking main supply risers.',
    basePrice: 499,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '1–2 hrs',
    isActive: true,
    sortOrder: 14,
    imageUrl: '/src/assets/images/service_plumbing_electrical_1797656574137.jpg',
  },
  {
    id: 15,
    slug: 'geyser-installation',
    name: 'Geyser & RO Installation',
    category: 'HOME MAINTENANCE',
    summary: 'Wall mounting, safe earthing check, inlet/outlet fitting, and testing.',
    description: 'Clean doorstep installation and annual descaling for electric geysers, gas geysers, and domestic RO water purifiers.',
    basePrice: 499,
    priceUnit: 'per unit',
    pricingType: 'fixed',
    durationLabel: '60 mins',
    isActive: true,
    sortOrder: 15,
    imageUrl: '/src/assets/images/service_plumbing_electrical_1797656574137.jpg',
  },

  // HOME CLEANING
  {
    id: 7,
    slug: 'home-cleaning',
    name: 'Full Home Deep Cleaning',
    category: 'HOME CLEANING',
    summary: 'Deep floor scrubbing, kitchen degreasing, bathroom descaling, and balcony wash.',
    description: 'Trained crew equipped with safe cleaning agents for occupied or vacant flats and bungalows across all launch cities.',
    basePrice: 1499,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '3–5 hrs',
    isActive: true,
    sortOrder: 16,
    imageUrl: '/src/assets/images/service_cleaning_1797656573894.jpg',
  },
  {
    id: 16,
    slug: 'bathroom-deep-clean',
    name: 'Bathroom Deep Cleaning',
    category: 'HOME CLEANING',
    summary: 'Hard-water stain removal, tile grouting scrub, and sanitization.',
    description: 'Machine-assisted descaling for tiles, washbasins, glass partitions, exhaust fans, and fittings.',
    basePrice: 549,
    priceUnit: 'per bathroom',
    pricingType: 'fixed',
    durationLabel: '90 mins',
    isActive: true,
    sortOrder: 17,
    imageUrl: '/src/assets/images/service_cleaning_1797656573894.jpg',
  },
  {
    id: 17,
    slug: 'kitchen-deep-clean',
    name: 'Kitchen Deep Cleaning',
    category: 'HOME CLEANING',
    summary: 'Chimney exterior, slab degreasing, cabinet wipe-down, and sink polish.',
    description: 'Restores tiled walls, countertops, exhaust vents, and storage fronts from stubborn oil and grease.',
    basePrice: 1199,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '2–3 hrs',
    isActive: true,
    sortOrder: 18,
    imageUrl: '/src/assets/images/service_cleaning_1797656573894.jpg',
  },
  {
    id: 18,
    slug: 'sofa-carpet-cleaning',
    name: 'Sofa & Carpet Shampooing',
    category: 'HOME CLEANING',
    summary: 'Injection-extraction upholstery wash and dust-mite removal.',
    description: 'Fabric-safe foam cleaning for 3-seater/5-seater sofas, dining chairs, mattresses, and living room carpets.',
    basePrice: 899,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '2 hrs',
    isActive: true,
    sortOrder: 19,
    imageUrl: '/src/assets/images/service_cleaning_1797656573894.jpg',
  },
  {
    id: 19,
    slug: 'water-tank-cleaning',
    name: 'Overhead Water Tank Cleaning',
    category: 'HOME CLEANING',
    summary: 'Mechanized sludge suction, high-pressure scrubbing, and UV sanitization.',
    description: 'Hygienic 4-stage cleaning for residential overhead Sintex/RCC and underground water storage tanks.',
    basePrice: 799,
    priceUnit: 'per tank',
    pricingType: 'fixed',
    durationLabel: '2 hrs',
    isActive: true,
    sortOrder: 20,
    imageUrl: '/src/assets/images/service_cleaning_1797656573894.jpg',
  },

  // OTHER SERVICES
  {
    id: 20,
    slug: 'pest-control',
    name: 'Home Pest Control',
    category: 'OTHER SERVICES',
    summary: 'Cockroach, ant, termite barrier, and mosquito control treatment.',
    description: 'Odourless gel and spray treatments safe for families with kids and pets, performed by trained local technicians.',
    basePrice: 999,
    priceUnit: 'starting',
    pricingType: 'fixed',
    durationLabel: '2 hrs',
    isActive: true,
    sortOrder: 21,
    imageUrl: '/src/assets/images/service_cleaning_1797656573894.jpg',
  },
  {
    id: 21,
    slug: 'moving-shifting-help',
    name: 'Packers & Local Shifting',
    category: 'OTHER SERVICES',
    summary: 'Careful packing, loading, intra-city transport, and unloading.',
    description: 'Coordinated local shifting crew with protective wrapping for home appliances, furniture, and fragile items.',
    basePrice: 2499,
    priceUnit: 'starting',
    pricingType: 'quotation',
    durationLabel: 'Half day',
    isActive: true,
    sortOrder: 22,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },
  {
    id: 22,
    slug: 'interior-renovation',
    name: 'Home Renovation & Tile Work',
    category: 'OTHER SERVICES',
    summary: 'Floor tiling, false ceiling, modular kitchen, and remodelling estimates.',
    description: 'Site survey, material estimation, and supervised contractor execution for residential upgrades.',
    basePrice: 0,
    priceUnit: 'on quote',
    pricingType: 'quotation',
    durationLabel: 'Project',
    isActive: true,
    sortOrder: 23,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },
  {
    id: 23,
    slug: 'garden-lawn-care',
    name: 'Garden & Compound Upkeep',
    category: 'OTHER SERVICES',
    summary: 'Grass cutting, hedge trimming, drainage clearing, and seasonal care.',
    description: 'Keep vacant plots, bungalows, and front yards clean and well-maintained year-round.',
    basePrice: 699,
    priceUnit: 'per visit',
    pricingType: 'fixed',
    durationLabel: '2–3 hrs',
    isActive: true,
    sortOrder: 24,
    imageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  },
];

export const INITIAL_COMMISSION_RULES: CommissionRuleRecord[] = [
  {
    id: 1,
    scope: 'global',
    cityId: null,
    cityName: null,
    category: null,
    providerId: null,
    providerName: null,
    platformPercent: 20,
    providerPercent: 80,
    label: 'Default Marketplace Split (80% Provider / 20% Platform)',
    isActive: true,
    createdAt: new Date(Date.now() - 86400000 * 30).toISOString(),
  },
];

/**
 * Computes sample city-specific starting price from the base catalog price.
 */
export function computeDefaultCityPrice(citySlug: string, basePrice: number, pricingType: PricingType): number {
  if (pricingType === 'quotation' && basePrice === 0) return 0;
  if (citySlug === 'guwahati' && basePrice >= 200) return Math.round(basePrice * 1.15);
  if ((citySlug === 'sivasagar' || citySlug === 'nagaon') && basePrice >= 200) return Math.round(basePrice * 0.95);
  return basePrice;
}

/**
 * Precedence-based commission calculator:
 *   1. Individual provider rule (highest)
 *   2. Service category rule (optionally scoped to city)
 *   3. City rule
 *   4. Global rule (fallback 20% platform / 80% provider)
 */
export function resolveCommissionRule(
  rules: CommissionRuleRecord[],
  params: { providerId?: number | null; cityId?: number | null; category?: string | null }
): { platformPercent: number; providerPercent: number; description: string } {
  const active = rules.filter((r) => r.isActive);

  if (params.providerId) {
    const providerRule = active.find((r) => r.scope === 'provider' && r.providerId === params.providerId);
    if (providerRule) {
      return {
        platformPercent: providerRule.platformPercent,
        providerPercent: providerRule.providerPercent,
        description: providerRule.label || `Provider rule (${providerRule.providerPercent}/${providerRule.platformPercent})`,
      };
    }
  }

  if (params.category) {
    const normalizedCat = params.category.toUpperCase();
    const cityCatRule = active.find(
      (r) => r.scope === 'category' && r.category?.toUpperCase() === normalizedCat && r.cityId && r.cityId === params.cityId
    );
    if (cityCatRule) {
      return {
        platformPercent: cityCatRule.platformPercent,
        providerPercent: cityCatRule.providerPercent,
        description: cityCatRule.label,
      };
    }
    const catRule = active.find(
      (r) => r.scope === 'category' && r.category?.toUpperCase() === normalizedCat && !r.cityId
    );
    if (catRule) {
      return {
        platformPercent: catRule.platformPercent,
        providerPercent: catRule.providerPercent,
        description: catRule.label,
      };
    }
  }

  if (params.cityId) {
    const cityRule = active.find((r) => r.scope === 'city' && r.cityId === params.cityId);
    if (cityRule) {
      return {
        platformPercent: cityRule.platformPercent,
        providerPercent: cityRule.providerPercent,
        description: cityRule.label,
      };
    }
  }

  const globalRule = active.find((r) => r.scope === 'global');
  if (globalRule) {
    return {
      platformPercent: globalRule.platformPercent,
      providerPercent: globalRule.providerPercent,
      description: globalRule.label,
    };
  }

  return {
    platformPercent: DEFAULT_PLATFORM_COMMISSION_PERCENT,
    providerPercent: 100 - DEFAULT_PLATFORM_COMMISSION_PERCENT,
    description: 'Default 80/20 Marketplace Split',
  };
}

export function normalizeCategory(raw: string): MarketplaceCategory {
  const c = raw.trim().toUpperCase();
  if (c.includes('CLEAN')) return 'HOME CLEANING';
  if (c.includes('PROP') || c.includes('RENTAL') || c.includes('INSPECT')) return 'PROPERTY MANAGEMENT';
  if (c.includes('OTHER') || c.includes('PEST') || c.includes('MOVING') || c.includes('GARDEN')) return 'OTHER SERVICES';
  return 'HOME MAINTENANCE';
}
