import assert from 'node:assert/strict';
import { DemoDataStore } from '../server/db/demoStore.ts';
import {
  derivePopularSearchTerms,
  findNearestCity,
  searchCatalogProviders,
  searchCatalogServices,
} from '../src/shared/search.ts';

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  };

  const store = new DemoDataStore();
  const services = store.listServicesForLocation(1);
  const cities = store.listCities(false);

  await test('1. Live search expands common phrases like electric, tap repair, and AC', () => {
    const electricMatches = searchCatalogServices(services, 'electric', 8);
    assert.ok(electricMatches.some((s) => s.name.toLowerCase().includes('electrical')));

    const tapMatches = searchCatalogServices(services, 'tap repair', 8);
    assert.ok(tapMatches.some((s) => s.name.toLowerCase().includes('plumbing')));

    const acMatches = searchCatalogServices(services, 'AC', 8);
    assert.ok(acMatches.some((s) => s.name.toLowerCase().includes('ac')));
  });

  await test('2. Search handles typos gracefully without inventing services', () => {
    const typoMatches = searchCatalogServices(services, 'plmber', 6);
    assert.ok(typoMatches.some((s) => s.name.toLowerCase().includes('plumbing')));

    const elecTypo = searchCatalogServices(services, 'eletrician', 6);
    assert.ok(elecTypo.some((s) => s.name.toLowerCase().includes('electrical')));

    const nonsense = searchCatalogServices(services, 'zzqxjkvvvv', 6);
    assert.equal(nonsense.length, 0);
  });

  await test('3. Popular search terms derive strictly from genuine active services', () => {
    const popular = derivePopularSearchTerms(services);
    assert.ok(popular.length >= 4);
    for (const term of popular) {
      assert.ok(services.some((s) => s.name === term));
    }
  });

  await test('4. Nearest city Haversine helper matches Assam coordinates accurately', () => {
    const dibrugarh = findNearestCity(27.47, 94.91, cities);
    assert.equal(dibrugarh?.city.slug, 'dibrugarh');

    const guwahati = findNearestCity(26.15, 91.74, cities);
    assert.equal(guwahati?.city.slug, 'guwahati');
  });

  await test('5. Public provider search & profile expose only safe verified fields', () => {
    const approvedPartners = store.listPublicProviders({ availableOnly: false });
    assert.ok(approvedPartners.length > 0);
    const matches = searchCatalogProviders(approvedPartners, 'plumbing', 5);
    assert.ok(matches.length >= 1);

    const profile = store.getPublicProviderProfile(approvedPartners[0].id);
    assert.ok(profile);
    assert.equal(profile.isVerified, true);
    assert.ok(Array.isArray(profile.servicesOffered));
    assert.ok(Array.isArray(profile.reviews));
    assert.ok(!('phone' in profile));
    assert.ok(!('email' in profile));
    assert.ok(!('upiId' in profile));
    assert.ok(!('bankAccountLast4' in profile));
  });

  await test('6. Unapproved or missing provider returns null public profile', () => {
    const pendingPartner = store.users.find(
      (u) => u.role === 'partner' && u.partnerProfile?.approvalStatus === 'pending'
    );
    if (pendingPartner) {
      assert.equal(store.getPublicProviderProfile(pendingPartner.id), null);
    }
    assert.equal(store.getPublicProviderProfile(999999), null);
  });

  await test('7. Customer registration accepts mandatory mobile + optional email & blocks duplicate mobile', async () => {
    const created = await store.registerCustomer({
      fullName: 'Stage Four Tester',
      phone: '+91 98640 99887',
      password: 'Password123',
      city: 'Guwahati',
    });
    assert.equal(created.role, 'customer');
    assert.equal(created.phone, '+91 98640 99887');

    const foundByPhone = await store.findUserByPhone('9864099887');
    assert.equal(foundByPhone?.id, created.id);

    await assert.rejects(
      () =>
        store.registerCustomer({
          fullName: 'Duplicate Phone User',
          phone: '98640 99887',
          password: 'Password123',
          city: 'Dibrugarh',
        }),
      /mobile number already exists/i
    );
  });

  console.log(`\nALL ${passed} STAGE 4 TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
