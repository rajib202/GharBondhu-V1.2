import assert from 'node:assert/strict';
import { DemoDataStore } from '../server/db/demoStore.ts';
import {
  buildInvoiceBreakdown,
  calculateEstimateTotals,
  calculateFlexibleCommission,
  formatPricingModelLabel,
  getPriceIncreasePercent,
} from '../src/shared/pricing.ts';
import type { SafeUser } from '../src/shared/types.ts';

function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  };

  const store = new DemoDataStore();
  const toSafe = (id: number): SafeUser => {
    const u = store.users.find((x) => x.id === id);
    if (!u) throw new Error(`Missing seed user ${id}`);
    const { passwordHash: _ph, ...safe } = u;
    return safe;
  };

  let admin = store.users.find((u) => u.role === 'admin');
  if (!admin) {
    admin = {
      id: 1,
      fullName: 'Test Super Admin',
      email: 'test-admin@local.invalid',
      phone: '+91 90000 00001',
      role: 'admin',
      isActive: true,
      createdAt: new Date().toISOString(),
      passwordHash: '',
    };
    store.users.unshift(admin);
  }
  const adminSafe = toSafe(admin.id);
  const customer = store.users.find((u) => u.role === 'customer')!;
  const customerSafe = toSafe(customer.id);
  const otherCustomer = store.users.find((u) => u.role === 'customer' && u.id !== customer.id);
  const approvedPartner = store.users.find(
    (u) => u.role === 'partner' && u.partnerProfile?.approvalStatus === 'approved'
  )!;
  const partnerSafe = toSafe(approvedPartner.id);
  const cityAdmin = store.users.find((u) => u.role === 'city_admin')!;
  const cityAdminSafe = toSafe(cityAdmin.id);

  const custProp = store.properties.find(
    (p) => p.customerId === customer.id && p.cityId === approvedPartner.partnerProfile?.cityId
  )!;
  const service = store.services.find((s) => s.isActive)!;

  test('1. Pure pricing label helper handles fixed, minimum, and quotation', () => {
    assert.equal(formatPricingModelLabel('fixed', 499, 'per visit'), 'Fixed ₹499 · per visit');
    assert.equal(formatPricingModelLabel('minimum', 350, 'per visit'), 'Starting from ₹350 · per visit');
    assert.equal(formatPricingModelLabel('quotation', 0), 'On inspection quote');
    assert.equal(getPriceIncreasePercent(500, 800), 60);
    assert.equal(getPriceIncreasePercent(500, 500), null);
  });

  test('2. Estimate totals calculate accurately and block duplicates / negatives', () => {
    const totals = calculateEstimateTotals(500, [
      { chargeType: 'labour', description: 'Extra pipe welding', quantity: 1, unitPrice: 300 },
      { chargeType: 'replacement_part', description: 'Brass valve', quantity: 2, unitPrice: 250 },
      { chargeType: 'material', description: 'Sealant tape', quantity: 1, unitPrice: 50, isUnused: true },
    ]);
    assert.equal(totals.additionalLabourAmount, 300);
    assert.equal(totals.partsAmount, 500);
    assert.equal(totals.materialsAmount, 0);
    assert.equal(totals.proposedTotal, 1300);

    assert.throws(() =>
      calculateEstimateTotals(500, [
        { chargeType: 'labour', description: 'Extra pipe welding', quantity: 1, unitPrice: 100 },
        { chargeType: 'labour', description: 'extra   pipe welding', quantity: 1, unitPrice: 100 },
      ])
    );
    assert.throws(() =>
      calculateEstimateTotals(500, [
        { chargeType: 'replacement_part', description: 'Valve', quantity: 1, unitPrice: -50 },
      ])
    );
    assert.throws(() =>
      calculateEstimateTotals(500, [
        { chargeType: 'replacement_part', description: 'Valve', quantity: 0, unitPrice: 100 },
      ])
    );
  });

  test('3. Flexible commission applies only to service/labour, 0% on pass-through parts', () => {
    const breakdown = calculateFlexibleCommission({
      baseServiceAmount: 500,
      approvedEstimate: {
        status: 'approved',
        additionalLabourAmount: 300,
        additionalServiceAmount: 200,
        partsAmount: 600,
        materialsAmount: 100,
      },
      platformPercent: 20,
    });
    assert.equal(breakdown.commissionableAmount, 1000);
    assert.equal(breakdown.passThroughPartsAmount, 700);
    assert.equal(breakdown.platformCommission, 200);
    assert.equal(breakdown.providerServiceShare, 800);
    assert.equal(breakdown.providerTotalEarning, 1500);
  });

  // Ensure both global and city-level pricing override use 'minimum' in store
  service.pricingType = 'minimum';
  const cspKey = `${custProp.cityId}:${service.id}`;
  const existingCsp = store.cityServicePricing.get(cspKey);
  if (existingCsp) {
    store.cityServicePricing.set(cspKey, { ...existingCsp, pricingType: 'minimum' });
  }
  const booking = store.createBooking(customerSafe, {
    propertyId: custProp.id,
    serviceId: service.id,
    preferredDate: '2026-12-28',
    preferredSlot: '10:00 AM – 12:00 PM',
    customerNotes: 'Call gatekeeper before arriving',
    problemDescription: 'Concealed bathroom pipe seepage',
    partsExpectation: 'yes',
    knownPartName: 'Angle cock valve',
    requirementPhotoUrl: '/api/uploads/test-req-photo.jpg',
  });
  store.registerUploadedFile(customer.id, '/api/uploads/test-req-photo.jpg', 'image/jpeg');

  test('4. Booking stores minimum pricing, customer requirements, and baseAmount', () => {
    assert.equal(booking.pricingType, 'minimum');
    assert.equal(booking.baseAmount, booking.quotedAmount);
    assert.equal(booking.approvedAdditionalAmount, 0);
    assert.equal(booking.partsExpectation, 'yes');
    assert.equal(booking.knownPartName, 'Angle cock valve');
    assert.equal(booking.problemDescription, 'Concealed bathroom pipe seepage');
  });

  store.assignPartner(adminSafe, booking.id, partnerSafe.id);
  store.updateBookingStatus(partnerSafe, booking.id, 'Accepted');
  store.updateBookingStatus(partnerSafe, booking.id, 'In Progress');

  test('5. Upload access allows customer owner & assigned provider to view requirementPhotoUrl', () => {
    assert.equal(store.checkUploadAccess(customerSafe, '/api/uploads/test-req-photo.jpg'), 'allow');
    assert.equal(store.checkUploadAccess(partnerSafe, '/api/uploads/test-req-photo.jpg'), 'allow');
    if (otherCustomer) {
      assert.equal(
        store.checkUploadAccess(toSafe(otherCustomer.id), '/api/uploads/test-req-photo.jpg'),
        'deny'
      );
    }
  });

  test('6. Provider preparation status update never alters booking price', () => {
    const beforePrice = booking.quotedAmount;
    const updated = store.updateProviderPrepStatus(partnerSafe, booking.id, {
      prepStatus: 'parts_prepared',
      prepNotes: 'Carrying two brass valves',
    });
    assert.equal(updated.providerPrepStatus, 'parts_prepared');
    assert.equal(updated.quotedAmount, beforePrice);
  });

  test('7. RBAC blocks unrelated users from estimate submission & response', () => {
    assert.throws(() =>
      store.submitBookingEstimate(customerSafe, booking.id, {
        inspectionSummary: 'Customer trying to submit estimate',
        items: [{ chargeType: 'labour', description: 'Hack', quantity: 1, unitPrice: 100 }],
      })
    );
    if (otherCustomer) {
      assert.throws(() => store.getBookingEstimateBundle(toSafe(otherCustomer.id), booking.id));
    }
    if (cityAdmin.cityAdminProfile?.cityId !== booking.cityId) {
      assert.throws(() => store.getBookingEstimateBundle(cityAdminSafe, booking.id));
    } else {
      assert.equal(store.getBookingEstimateBundle(cityAdminSafe, booking.id).bookingId, booking.id);
    }
  });

  const baseAmt = booking.baseAmount!;
  const rev1 = store.submitBookingEstimate(partnerSafe, booking.id, {
    inspectionSummary: 'Valve cracked and small tee joint leaking',
    originalScopeSafe: false,
    items: [
      { chargeType: 'replacement_part', description: 'Brass valve', quantity: 1, unitPrice: 400 },
      { chargeType: 'labour', description: 'Joint sealing labour', quantity: 1, unitPrice: 200 },
    ],
  }).estimate;

  test('8. Cannot complete booking while estimate is pending approval or clarification', () => {
    assert.throws(() =>
      store.updateBookingStatus(partnerSafe, booking.id, 'Completed', 'Skipping approval', {
        beforePhotoUrl: '/api/uploads/b-test-1.jpg',
        afterPhotoUrl: '/api/uploads/a-test-1.jpg',
      })
    );
    store.respondToBookingEstimate(customerSafe, booking.id, rev1.id, {
      decision: 'clarify',
      comment: 'Is the brass valve ISI certified?',
    });
    assert.equal(booking.activeEstimateStatus, 'clarification_requested');
    assert.throws(() =>
      store.updateBookingStatus(partnerSafe, booking.id, 'Completed', 'Skipping clarification', {
        beforePhotoUrl: '/api/uploads/b-test-1.jpg',
        afterPhotoUrl: '/api/uploads/a-test-1.jpg',
      })
    );
  });

  const rev2 = store.submitBookingEstimate(partnerSafe, booking.id, {
    inspectionSummary: 'ISI certified valve with warranty + joint sealing',
    originalScopeSafe: false,
    items: [
      { chargeType: 'replacement_part', description: 'ISI Brass valve', quantity: 1, unitPrice: 450 },
      { chargeType: 'labour', description: 'Joint sealing labour', quantity: 1, unitPrice: 250 },
    ],
  }).estimate;

  test('9. New revision supersedes previous open revision and prevents double response', () => {
    assert.equal(rev1.status, 'superseded');
    assert.equal(rev2.revisionNumber, 2);
    assert.throws(() =>
      store.respondToBookingEstimate(customerSafe, booking.id, rev1.id, { decision: 'approve' })
    );
  });

  test('10. Rejecting estimate preserves original base price and touches zero earnings', () => {
    const earningsCountBefore = store.providerEarnings.length;
    store.respondToBookingEstimate(customerSafe, booking.id, rev2.id, {
      decision: 'reject',
      comment: 'Too expensive right now',
    });
    assert.equal(rev2.status, 'rejected');
    assert.equal(booking.quotedAmount, baseAmt);
    assert.equal(booking.approvedAdditionalAmount, 0);
    assert.equal(store.providerEarnings.length, earningsCountBefore);
    // Because originalScopeSafe === false, silent completion must be blocked!
    assert.throws(() =>
      store.updateBookingStatus(partnerSafe, booking.id, 'Completed', 'Trying unsafe finish', {
        beforePhotoUrl: '/api/uploads/b-test-2.jpg',
        afterPhotoUrl: '/api/uploads/a-test-2.jpg',
      })
    );
  });

  const rev3 = store.submitBookingEstimate(partnerSafe, booking.id, {
    inspectionSummary: 'Revised affordable valve & sealing',
    originalScopeSafe: true,
    items: [
      { chargeType: 'replacement_part', description: 'Standard brass valve', quantity: 1, unitPrice: 300 },
      { chargeType: 'labour', description: 'Joint sealing labour', quantity: 1, unitPrice: 200 },
    ],
  }).estimate;

  test('11. Approving estimate syncs invoice and builds exact itemized breakdown', () => {
    store.respondToBookingEstimate(customerSafe, booking.id, rev3.id, {
      decision: 'approve',
      comment: 'Approved, please proceed',
    });
    assert.equal(rev3.status, 'approved');
    assert.equal(booking.quotedAmount, baseAmt + 500);
    assert.equal(booking.approvedAdditionalAmount, 500);

    const invoice = store.invoices.find((i) => i.bookingId === booking.id)!;
    assert.equal(invoice.totalAmount, baseAmt + 500);

    const breakdown = buildInvoiceBreakdown(booking, invoice);
    assert.equal(breakdown.baseServiceAmount, baseAmt);
    assert.equal(breakdown.additionalLabourAmount, 200);
    assert.equal(breakdown.replacementPartsAmount, 300);
    assert.equal(breakdown.finalTotal, baseAmt + 500);

    // Double-approval blocked
    assert.throws(() =>
      store.respondToBookingEstimate(customerSafe, booking.id, rev3.id, { decision: 'reject' })
    );
  });

  test('12. Completion creates one earning with 0% commission on approved pass-through parts', () => {
    store.registerUploadedFile(partnerSafe.id, '/api/uploads/b-stage3-ok.jpg', 'image/jpeg');
    store.registerUploadedFile(partnerSafe.id, '/api/uploads/a-stage3-ok.jpg', 'image/jpeg');

    const beforeCount = store.providerEarnings.length;
    store.updateBookingStatus(partnerSafe, booking.id, 'Completed', 'Done cleanly', {
      beforePhotoUrl: '/api/uploads/b-stage3-ok.jpg',
      afterPhotoUrl: '/api/uploads/a-stage3-ok.jpg',
      completionNotes: 'Replaced brass valve and sealed joint',
    });
    assert.equal(store.providerEarnings.length, beforeCount + 1);

    const earning = store.providerEarnings.find((e) => e.bookingId === booking.id)!;
    assert.equal(earning.grossAmount, baseAmt + 500);
    assert.equal(earning.commissionableAmount, baseAmt + 200);
    assert.equal(earning.passThroughPartsAmount, 300);
    const expectedFee = Math.round(((baseAmt + 200) * earning.platformPercent) / 100 * 100) / 100;
    assert.equal(earning.platformCommission, expectedFee);
    assert.equal(
      Math.round((earning.platformCommission + earning.providerEarning) * 100) / 100,
      Math.round(earning.grossAmount * 100) / 100
    );
  });

  console.log(`\nALL ${passed} STAGE 3 TESTS PASSED!`);
}

runTests();
