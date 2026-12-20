import type { CityRecord, PublicProviderCard, ServiceRecord } from './types.ts';

/**
 * Pure shared search helpers for synonym/phrase expansion and typo-tolerant matching
 * strictly over genuine catalog services, categories, and approved providers.
 * Never invents services that do not exist in the catalog.
 */

const SYNONYM_GROUPS: Record<string, string[]> = {
  electric: ['electrical', 'electrician', 'wiring', 'wire', 'fan', 'switch', 'socket', 'mcb', 'inverter', 'ups', 'light', 'power'],
  wiring: ['electrical', 'electrician', 'wire', 'switch', 'mcb', 'fan'],
  fan: ['electrical', 'electrician', 'wiring', 'ceiling'],
  light: ['electrical', 'electrician', 'wiring', 'switch'],
  inverter: ['inverter', 'ups', 'battery', 'electrical', 'power'],
  plumb: ['plumbing', 'plumber', 'tap', 'leak', 'leakage', 'pipe', 'sink', 'drain', 'flush', 'toilet', 'bathroom', 'tank', 'motor', 'water', 'geyser'],
  tap: ['plumbing', 'plumber', 'leak', 'pipe', 'faucet', 'valve'],
  leak: ['plumbing', 'plumber', 'tap', 'pipe', 'seepage', 'water'],
  pipe: ['plumbing', 'plumber', 'tap', 'leak', 'water', 'tank', 'motor'],
  geyser: ['geyser', 'heater', 'water', 'plumbing', 'installation'],
  motor: ['motor', 'tank', 'pump', 'plumbing', 'water'],
  tank: ['tank', 'motor', 'water', 'cleaning', 'plumbing'],
  ac: ['ac', 'air', 'conditioner', 'cooling', 'split', 'window', 'gas', 'appliance', 'servicing'],
  cooling: ['ac', 'air', 'conditioner', 'servicing', 'appliance'],
  appliance: ['appliance', 'repair', 'washing', 'fridge', 'refrigerator', 'microwave', 'ac'],
  clean: ['cleaning', 'deep', 'wash', 'sanitize', 'housekeeping', 'sofa', 'kitchen', 'bathroom', 'tank'],
  maid: ['cleaning', 'deep', 'housekeeping', 'kitchen', 'bathroom'],
  carpenter: ['carpentry', 'wood', 'door', 'lock', 'hinge', 'furniture', 'cupboard', 'cabinet'],
  wood: ['carpentry', 'door', 'furniture', 'cabinet'],
  door: ['carpentry', 'lock', 'hinge', 'wood'],
  pest: ['pest', 'control', 'termite', 'cockroach', 'mosquito', 'ant', 'spray'],
  termite: ['pest', 'control', 'spray', 'wood'],
  move: ['moving', 'shifting', 'pack', 'packer', 'relocation', 'transport'],
  shift: ['moving', 'shifting', 'pack', 'relocation'],
  garden: ['garden', 'lawn', 'grass', 'trim', 'plant', 'care', 'yard'],
  lawn: ['garden', 'lawn', 'grass', 'care'],
  inspect: ['inspection', 'property', 'watch', 'audit', 'report', 'check', 'nri', 'rental', 'tenant'],
  watch: ['watch', 'monthly', 'property', 'care', 'nri', 'empty', 'vacant'],
  tenant: ['tenant', 'verification', 'rental', 'move', 'handover', 'property'],
  rental: ['rental', 'move', 'tenant', 'property', 'handover', 'prep'],
  nri: ['property', 'watch', 'management', 'inspection', 'monthly', 'care'],
};

/**
 * Genuine coordinates for Assam launch cities so optional browser GPS permission
 * can suggest the closest active city without relying on a paid external geocoding API.
 */
export const CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  dibrugarh: { lat: 27.4728, lng: 94.9120 },
  guwahati: { lat: 26.1445, lng: 91.7362 },
  jorhat: { lat: 26.7509, lng: 94.2037 },
  tinsukia: { lat: 27.4922, lng: 95.3468 },
  sivasagar: { lat: 26.9826, lng: 94.6425 },
  tezpur: { lat: 26.6528, lng: 92.7926 },
  nagaon: { lat: 26.3480, lng: 92.6840 },
};

export function findNearestCity(
  lat: number,
  lng: number,
  cities: CityRecord[]
): { city: CityRecord; distanceKm: number } | null {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  let best: { city: CityRecord; distanceKm: number } | null = null;
  for (const city of cities) {
    const coords = CITY_COORDINATES[city.slug.toLowerCase()] || CITY_COORDINATES[city.name.toLowerCase()];
    if (!coords) continue;
    const dLat = toRad(coords.lat - lat);
    const dLng = toRad(coords.lng - lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat)) * Math.cos(toRad(coords.lat)) * Math.sin(dLng / 2) ** 2;
    const km = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    if (!best || km < best.distanceKm) {
      best = { city, distanceKm: Math.round(km) };
    }
  }
  return best;
}

export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) dp[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[b.length];
}

function expandTokens(rawTokens: string[]): string[] {
  const expanded = new Set<string>(rawTokens);
  for (const tok of rawTokens) {
    if (tok.length < 2) continue;
    for (const [key, synonyms] of Object.entries(SYNONYM_GROUPS)) {
      if (key === tok || key.startsWith(tok) || (tok.length >= 3 && tok.startsWith(key)) || synonyms.includes(tok)) {
        expanded.add(key);
        synonyms.forEach((s) => expanded.add(s));
      }
    }
  }
  return Array.from(expanded);
}

function scoreTextMatch(rawQuery: string, rawTokens: string[], expandedTokens: string[], primaryText: string, secondaryText: string): number {
  const primary = normalizeSearchText(primaryText);
  const secondary = normalizeSearchText(secondaryText);
  const combined = `${primary} ${secondary}`.trim();
  if (!rawQuery) return 0;

  let score = 0;
  if (primary === rawQuery) score += 120;
  else if (primary.startsWith(rawQuery)) score += 90;
  else if (primary.includes(rawQuery)) score += 70;
  else if (secondary.includes(rawQuery)) score += 45;

  const words = combined.split(' ').filter(Boolean);
  for (const tok of rawTokens) {
    if (primary.includes(tok)) score += 30;
    else if (secondary.includes(tok)) score += 18;
    else if (tok.length >= 3) {
      // Typo-tolerant distance match for genuine human typos (e.g. "eletrician", "plmber")
      const maxDist = tok.length >= 6 ? 2 : 1;
      for (const w of words) {
        if (Math.abs(w.length - tok.length) > maxDist) continue;
        if (levenshtein(tok, w) <= maxDist) {
          score += 22;
          break;
        }
      }
    }
  }

  for (const syn of expandedTokens) {
    if (rawTokens.includes(syn)) continue;
    if (primary.includes(syn)) score += 14;
    else if (secondary.includes(syn)) score += 8;
  }

  return score;
}

export function searchCatalogServices(services: ServiceRecord[], query: string, limit = 8): ServiceRecord[] {
  const norm = normalizeSearchText(query);
  if (!norm) return services.slice(0, limit);
  const rawTokens = norm.split(' ').filter(Boolean);
  const expanded = expandTokens(rawTokens);

  return services
    .map((svc) => ({
      svc,
      score: scoreTextMatch(norm, rawTokens, expanded, svc.name, `${svc.category} ${svc.summary} ${svc.description}`),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.svc.sortOrder - b.svc.sortOrder)
    .slice(0, limit)
    .map((entry) => entry.svc);
}

export function searchCatalogProviders(providers: PublicProviderCard[], query: string, limit = 6): PublicProviderCard[] {
  const norm = normalizeSearchText(query);
  if (!norm) return providers.slice(0, limit);
  const rawTokens = norm.split(' ').filter(Boolean);
  const expanded = expandTokens(rawTokens);

  return providers
    .map((p) => ({
      p,
      score: scoreTextMatch(
        norm,
        rawTokens,
        expanded,
        `${p.fullName} ${p.primarySkill}`,
        `${p.serviceNames.join(' ')} ${p.approvedAreaNames.join(' ')} ${p.cityName} ${p.bio}`
      ),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.p.ratingAvg - a.p.ratingAvg)
    .slice(0, limit)
    .map((entry) => entry.p);
}

export function derivePopularSearchTerms(services: ServiceRecord[]): string[] {
  const preferredKeywords = ['Plumbing', 'Electrical', 'AC Servicing', 'Cleaning', 'Property Inspection', 'Carpentry', 'Pest Control'];
  const terms: string[] = [];
  for (const kw of preferredKeywords) {
    const match = services.find((s) => s.name.toLowerCase().includes(kw.toLowerCase()));
    if (match && !terms.includes(match.name)) terms.push(match.name);
  }
  for (const s of services) {
    if (terms.length >= 6) break;
    if (!terms.includes(s.name)) terms.push(s.name);
  }
  return terms.slice(0, 6);
}
