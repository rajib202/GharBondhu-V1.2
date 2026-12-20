import assert from 'node:assert/strict';
import { DemoDataStore } from '../server/db/demoStore.ts';
import { DICTIONARIES } from '../src/lib/i18n.tsx';
import { isProviderNearbyLocation } from '../src/components/ui/MarketplaceCards.tsx';
import { formatPricingModelLabel, formatPricingTypeShort } from '../src/shared/pricing.ts';
import { searchCatalogServices } from '../src/shared/search.ts';
import type { LocationPreference, PublicProviderCard } from '../src/shared/types.ts';

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  };

  const store = new DemoDataStore();
  const services = store.listServicesForLocation(1);

  await test('1. Multilingual dictionaries (en, as, hi) have 100% key parity and non-empty strings', () => {
    const enKeys = Object.keys(DICTIONARIES.en).sort();
    const asKeys = Object.keys(DICTIONARIES.as).sort();
    const hiKeys = Object.keys(DICTIONARIES.hi).sort();

    assert.deepEqual(asKeys, enKeys, 'Assamese dictionary keys must match English keys');
    assert.deepEqual(hiKeys, enKeys, 'Hindi dictionary keys must match English keys');

    for (const k of enKeys) {
      const key = k as keyof typeof DICTIONARIES.en;
      assert.ok(DICTIONARIES.en[key].trim().length > 0, `Empty EN key: ${k}`);
      assert.ok(DICTIONARIES.as[key].trim().length > 0, `Empty AS key: ${k}`);
      assert.ok(DICTIONARIES.hi[key].trim().length > 0, `Empty HI key: ${k}`);
    }

    assert.ok('mobileNav.home' in DICTIONARIES.en);
    assert.ok('booking.trustGuarantee' in DICTIONARIES.en);
    assert.ok('common.retry' in DICTIONARIES.en);
  });

  await test('2. isProviderNearbyLocation never marks provider nearby without matching city/area', () => {
    const pro: PublicProviderCard = {
      id: 10,
      fullName: 'Ramen Kalita',
      cityId: 1,
      cityName: 'Dibrugarh',
      primarySkill: 'Electrician',
      experienceYears: 6,
      availabilityStatus: 'available',
      bio: 'Residential electrician',
      profilePhotoUrl: null,
      ratingAvg: 4.8,
      ratingCount: 12,
      completedJobs: 45,
      approvedAreaNames: ['Boiragimoth', 'Chowkidinghee'],
      serviceIds: [1, 2],
      serviceNames: ['Electrical Inspection & Repair'],
      startingPrice: 299,
      pricingType: 'minimum',
      workingHours: '9:00 AM – 6:00 PM',
      isVerified: true,
    };

    assert.equal(isProviderNearbyLocation(pro, null), false);

    const wrongCity: LocationPreference = {
      country: 'India',
      stateId: 1,
      stateName: 'Assam',
      cityId: 2,
      cityName: 'Guwahati',
      serviceAreaId: 5,
      serviceAreaName: 'Zoo Road',
      pincode: '781024',
    };
    assert.equal(isProviderNearbyLocation(pro, wrongCity), false);

    const wrongArea: LocationPreference = {
      country: 'India',
      stateId: 1,
      stateName: 'Assam',
      cityId: 1,
      cityName: 'Dibrugarh',
      serviceAreaId: 9,
      serviceAreaName: 'Mancotta',
      pincode: '786003',
    };
    assert.equal(isProviderNearbyLocation(pro, wrongArea), false);

    const matchingArea: LocationPreference = {
      country: 'India',
      stateId: 1,
      stateName: 'Assam',
      cityId: 1,
      cityName: 'Dibrugarh',
      serviceAreaId: 1,
      serviceAreaName: 'boiragimoth',
      pincode: '786001',
    };
    assert.equal(isProviderNearbyLocation(pro, matchingArea), true);

    const cityOnly: LocationPreference = {
      country: 'India',
      stateId: 1,
      stateName: 'Assam',
      cityId: 1,
      cityName: 'Dibrugarh',
      serviceAreaId: null,
      serviceAreaName: null,
      pincode: null,
    };
    assert.equal(isProviderNearbyLocation(pro, cityOnly), true);
  });

  await test('3. Customer search handles natural phrases and typos cleanly', () => {
    const elec = searchCatalogServices(services, 'electric', 8);
    assert.ok(elec.some((s) => s.name.toLowerCase().includes('electrical')));

    const tap = searchCatalogServices(services, 'tap repair', 8);
    assert.ok(tap.some((s) => s.name.toLowerCase().includes('plumbing')));

    const ac = searchCatalogServices(services, 'ac', 8);
    assert.ok(ac.some((s) => s.name.toLowerCase().includes('ac')));

    const typo = searchCatalogServices(services, 'plmber', 6);
    assert.ok(typo.some((s) => s.name.toLowerCase().includes('plumbing')));
  });

  await test('4. Pricing helpers format fixed, minimum, and quotation models transparently', () => {
    assert.equal(formatPricingTypeShort('fixed'), 'Fixed Price');
    assert.equal(formatPricingTypeShort('minimum'), 'Minimum / Starting Charge');
    assert.equal(formatPricingTypeShort('quotation'), 'Inspection Quote');

    assert.match(formatPricingModelLabel('fixed', 499, 'per visit'), /Fixed.*499/);
    assert.match(formatPricingModelLabel('minimum', 399, 'per visit'), /Starting from.*399/);
    assert.match(formatPricingModelLabel('quotation', 0, 'per job'), /On inspection quote/i);
  });

  console.log(`\nALL ${passed} STAGE 6 TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
