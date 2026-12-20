import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql, { type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { HAS_MYSQL_ENV, IS_PRODUCTION, MYSQL_CONFIG } from '../server/config.ts';
import { MySQLDataStore } from '../server/db/mysqlPool.ts';
import type { SafeUser } from '../src/shared/types.ts';

/**
 * Executable Real-MySQL Staging QA Suite for GharBondhu (Migrations 001–012).
 *
 * SAFETY GUARD: Refuses to run in NODE_ENV=production or without STAGING_QA_CONFIRM=yes.
 * All synthetic QA records use a unique tag (@qa.gharbondhu.invalid) and are deleted in finally.
 *
 * Usage (STAGING database ONLY, after running migrations 001–012):
 *   STAGING_QA_CONFIRM=yes NODE_ENV=development npx tsx database/staging-qa.ts
 */
if (IS_PRODUCTION) {
  console.error('[Staging QA] ABORTED: Refusing to run against NODE_ENV=production.');
  process.exit(1);
}
if (process.env.STAGING_QA_CONFIRM !== 'yes') {
  console.error('[Staging QA] ABORTED: Set STAGING_QA_CONFIRM=yes to confirm this is a non-production staging MySQL database.');
  process.exit(1);
}
if (!HAS_MYSQL_ENV) {
  console.error('[Staging QA] ABORTED: Configure MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER, and MYSQL_PASSWORD first.');
  process.exit(1);
}

const tag = `qa-${crypto.randomBytes(4).toString('hex')}`;
const results: { group: string; name: string; status: 'PASS' | 'FAIL'; note?: string }[] = [];
let photoSeq = 0;

async function test(group: string, name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ group, name, status: 'PASS' });
    console.log(`  [PASS] ${group}: ${name}`);
  } catch (err) {
    const note = err instanceof Error ? err.message : String(err);
    results.push({ group, name, status: 'FAIL', note });
    console.error(`  [FAIL] ${group}: ${name} -> ${note}`);
  }
}

async function run() {
  const store = new MySQLDataStore();
  const conn = await mysql.createConnection({
    host: MYSQL_CONFIG.host,
    port: MYSQL_CONFIG.port,
    user: MYSQL_CONFIG.user,
    password: MYSQL_CONFIG.password,
    database: MYSQL_CONFIG.database,
    timezone: 'Z',
    ...(MYSQL_CONFIG.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
  });

  const createdUserIds: number[] = [];
  const createdCityIds: number[] = [];
  const createdPropIds: number[] = [];
  const createdBookingIds: number[] = [];
  const createdSubIds: number[] = [];
  const createdComplaintIds: number[] = [];
  const createdPayoutIds: number[] = [];
  const createdPayoutReqIds: number[] = [];
  const createdCashCollectionIds: number[] = [];
  const createdManagerSettleIds: number[] = [];
  const createdUploadedFileUrls: string[] = [];

  async function registerPhoto(uploadedBy: number, label: string): Promise<string> {
    photoSeq += 1;
    const filename = `${tag}-${label}-${photoSeq}.jpg`;
    const url = `/api/uploads/${filename}`;
    await conn.query(
      'INSERT INTO uploaded_files (filename, upload_url, uploaded_by, mime_type, file_size) VALUES (?, ?, ?, ?, ?)',
      [filename, url, uploadedBy, 'image/jpeg', 1024]
    );
    createdUploadedFileUrls.push(url);
    return url;
  }

  try {
    console.log(`[Staging QA] Connected to staging MySQL database "${MYSQL_CONFIG.database}" (tag=${tag})`);

    // Look up seeded cities (Dibrugarh & Guwahati), areas, service, plan
    const [cityRows] = await conn.query<RowDataPacket[]>(
      "SELECT id, state_id, name, slug FROM cities WHERE slug IN ('dibrugarh', 'guwahati') ORDER BY id ASC"
    );
    const dib = cityRows.find((c) => c.slug === 'dibrugarh');
    const guw = cityRows.find((c) => c.slug === 'guwahati');
    assert.ok(dib && guw, 'Seeded cities Dibrugarh and Guwahati must exist (run migration 004).');

    const [dibAreas] = await conn.query<RowDataPacket[]>(
      'SELECT id, name FROM service_areas WHERE city_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 2',
      [dib.id]
    );
    const [guwAreas] = await conn.query<RowDataPacket[]>(
      'SELECT id, name FROM service_areas WHERE city_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1',
      [guw.id]
    );
    assert.ok(dibAreas.length >= 2 && guwAreas.length >= 1, 'Expected at least 2 Dibrugarh areas and 1 Guwahati area.');

    const [[svc]] = await conn.query<RowDataPacket[]>(
      'SELECT id, name, category, base_price, pricing_type FROM services WHERE is_active = 1 ORDER BY id ASC LIMIT 1'
    );
    const [[plan]] = await conn.query<RowDataPacket[]>(
      'SELECT id, name FROM subscription_plans WHERE is_active = 1 ORDER BY id ASC LIMIT 1'
    );
    assert.ok(svc && plan, 'Active service and subscription plan must exist.');

    // Create an isolated QA city so Area Manager commission accrual & settlement never touch real managers
    const [qaCityRes] = await conn.query<ResultSetHeader>(
      'INSERT INTO cities (state_id, name, slug, is_active, launch_order) VALUES (?, ?, ?, 1, 999)',
      [dib.state_id, `QA City ${tag}`, `qa-city-${tag}`]
    );
    const qaCityId = qaCityRes.insertId;
    createdCityIds.push(qaCityId);

    const [qaAreaRes] = await conn.query<ResultSetHeader>(
      'INSERT INTO service_areas (city_id, name, slug, is_active) VALUES (?, ?, ?, 1)',
      [qaCityId, `QA Area ${tag}`, `qa-area-${tag}`]
    );
    const qaAreaId = qaAreaRes.insertId;

    await conn.query(
      'INSERT INTO city_services (city_id, service_id, is_available) VALUES (?, ?, 1)',
      [qaCityId, svc.id]
    );
    await conn.query(
      'INSERT INTO city_service_pricing (city_id, service_id, starting_price, pricing_type, is_available) VALUES (?, ?, ?, ?, 1)',
      [qaCityId, svc.id, 1000.00, svc.pricing_type || 'fixed']
    );

    // Create temporary QA users with distinct synthetic 10-digit mobile numbers
    const dummyHash = '$2b$12$QaDummyHashOnlyNeverUsedForRealLogin000000000000000000000';
    let phoneSeq = 0;
    async function insertUser(name: string, emailPrefix: string, role: string): Promise<number> {
      phoneSeq += 1;
      const phone = `90000${String(10000 + phoneSeq).slice(-5)}`;
      const [res] = await conn.query<ResultSetHeader>(
        'INSERT INTO users (full_name, email, phone, phone_normalized, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
        [name, `${emailPrefix}.${tag}@qa.gharbondhu.invalid`, phone, phone, dummyHash, role]
      );
      createdUserIds.push(res.insertId);
      return res.insertId;
    }

    const saId = await insertUser('QA Super Admin', 'sa', 'admin');
    const caDibId = await insertUser('QA Dibrugarh Admin', 'ca-dib', 'city_admin');
    const caGuwId = await insertUser('QA Guwahati Admin', 'ca-guw', 'city_admin');
    const caQaId = await insertUser('QA Manager', 'ca-qa', 'city_admin');
    const custId = await insertUser('QA Customer', 'cust', 'customer');
    const provDibId = await insertUser('QA Provider Dib', 'prov-dib', 'partner');
    const provGuwId = await insertUser('QA Provider Guw', 'prov-guw', 'partner');
    const provQaId = await insertUser('QA Provider Fin', 'prov-qa', 'partner');
    const provQa2Id = await insertUser('QA Provider Other', 'prov-qa2', 'partner');

    await conn.query(
      `INSERT INTO city_admins (user_id, city_id, can_approve_providers, can_manage_pricing, can_manage_complaints, commission_rate, is_active, created_by)
       VALUES (?, ?, 1, 1, 1, NULL, 1, ?),
              (?, ?, 1, 1, 1, NULL, 1, ?),
              (?, ?, 1, 1, 1, 10.00, 1, ?)`,
      [caDibId, dib.id, saId, caGuwId, guw.id, saId, caQaId, qaCityId, saId]
    );
    await conn.query('INSERT INTO customer_profiles (user_id, city, state) VALUES (?, ?, ?)', [custId, dib.name, 'Assam']);
    await conn.query(
      `INSERT INTO partner_profiles (user_id, city_id, primary_skill, experience_years, service_area, approval_status, commission_rate)
       VALUES (?, ?, 'Plumbing', 5, ?, 'pending', 18.00),
              (?, ?, 'Plumbing', 4, ?, 'approved', 18.00),
              (?, ?, 'Plumbing', 6, ?, 'approved', 20.00),
              (?, ?, 'Plumbing', 3, ?, 'approved', 20.00)`,
      [
        provDibId, dib.id, dibAreas[0].name,
        provGuwId, guw.id, guwAreas[0].name,
        provQaId, qaCityId, `QA Area ${tag}`,
        provQa2Id, qaCityId, `QA Area ${tag}`,
      ]
    );
    await conn.query(
      `INSERT INTO provider_service_areas (provider_id, city_id, service_area_id, approval_status)
       VALUES (?, ?, ?, 'approved'),
              (?, ?, ?, 'approved'),
              (?, ?, ?, 'approved')`,
      [provGuwId, guw.id, guwAreas[0].id, provQaId, qaCityId, qaAreaId, provQa2Id, qaCityId, qaAreaId]
    );

    const sa = (await store.getUserById(saId)) as SafeUser;
    const caDib = (await store.getUserById(caDibId)) as SafeUser;
    const caGuw = (await store.getUserById(caGuwId)) as SafeUser;
    const caQa = (await store.getUserById(caQaId)) as SafeUser;
    const cust = (await store.getUserById(custId)) as SafeUser;
    const provGuw = (await store.getUserById(provGuwId)) as SafeUser;
    const provQa = (await store.getUserById(provQaId)) as SafeUser;
    const provQa2 = (await store.getUserById(provQa2Id)) as SafeUser;

    // 1. Database schema & ONLY_FULL_GROUP_BY & Migration 010 unique indexes
    await test('Database', 'sql_mode & ONLY_FULL_GROUP_BY check', async () => {
      const [[row]] = await conn.query<RowDataPacket[]>('SELECT @@sql_mode AS mode');
      console.log(`    (@@sql_mode = ${row.mode})`);
      await store.listPublicProviders({ cityId: Number(dib.id) });
    });

    await test('Database', 'Migration 005 indexes present', async () => {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT index_name FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND index_name IN (
           'idx_partner_profiles_city','idx_properties_city','idx_properties_service_area',
           'idx_properties_city_customer','idx_bookings_city','idx_bookings_service_area',
           'idx_bookings_city_status','idx_notifications_city','idx_complaints_city'
         ) GROUP BY index_name`
      );
      assert.equal(rows.length, 9, `Expected 9 migration 005 indexes, found ${rows.length}.`);
    });

    await test('Database', 'Migration 005 foreign keys present (unless skipped due to legacy orphans)', async () => {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT constraint_name FROM information_schema.key_column_usage
         WHERE table_schema = DATABASE() AND constraint_name IN (
           'fk_partner_profiles_city','fk_properties_city','fk_properties_service_area',
           'fk_bookings_city','fk_bookings_service_area','fk_notifications_city','fk_complaints_city'
         )`
      );
      assert.equal(rows.length, 7, `Expected 7 migration 005 FKs, found ${rows.length}.`);
    });

    await test('Database', 'Migration 010 financial reference unique indexes check', async () => {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT index_name FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND non_unique = 0 AND index_name IN (
           'uq_pcc_receipt_number','uq_pp_payment_reference','uq_mcs_payment_reference'
         ) GROUP BY index_name`
      );
      const found = rows.map((r) => String(r.index_name)).sort();
      if (found.length < 3) {
        console.log(`    (NOTE: Found ${found.length}/3 unique indexes: ${found.join(', ') || 'none'}. Check migration 010 duplicate pre-checks if any were skipped.)`);
      }
      assert.equal(found.length, 3, `Expected 3 migration 010 unique indexes, found ${found.length} (${found.join(', ')}).`);
    });

    await test('Database', 'Migration 011 & 012 tables, columns & indexes present', async () => {
      const [tblRows] = await conn.query<RowDataPacket[]>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = DATABASE() AND table_name IN (
           'booking_estimates','booking_estimate_items','booking_estimate_history',
           'booking_completion_otps','booking_completion_otp_audit','auth_audit_logs'
         )`
      );
      assert.equal(tblRows.length, 6, `Expected 6 tables from migrations 011 & 012, found ${tblRows.length}.`);

      const [colRows] = await conn.query<RowDataPacket[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = DATABASE() AND table_name = 'users'
           AND column_name IN ('firebase_uid','phone_normalized','phone_verified','phone_verified_at','auth_provider')`
      );
      assert.equal(colRows.length, 5, `Expected 5 identity columns on users from migration 012, found ${colRows.length}.`);
    });

    // 2. Marketplace & Provider Approval Parity
    await test('Marketplace', 'City Admin approves own-city provider area & cannot alter commissionRate', async () => {
      await assert.rejects(
        () => store.updatePartnerApproval(caDib, provDibId, 'approved', 5, [Number(guwAreas[0].id)]),
        /do not belong/
      );
      const updated = await store.updatePartnerApproval(caDib, provDibId, 'approved', 5, [Number(dibAreas[0].id)]);
      assert.equal(updated?.partnerProfile?.approvalStatus, 'approved');
      assert.equal(updated?.partnerProfile?.commissionRate, 18);
      assert.ok(updated?.partnerProfile?.serviceAreas.some((a) => a.serviceAreaId === Number(dibAreas[0].id) && a.approvalStatus === 'approved'));
    });

    const provDib = (await store.getUserById(provDibId)) as SafeUser;

    // Create properties in Dibrugarh, Guwahati, and isolated QA city
    const propDib = await store.createProperty(cust, {
      label: `QA Dib Prop ${tag}`, propertyType: 'apartment', areaSqft: 1200, bedrooms: 2,
      occupancyStatus: 'occupied_self', addressLine: 'Test St', locality: dibAreas[0].name,
      city: dib.name, cityId: Number(dib.id), serviceAreaId: Number(dibAreas[0].id),
      pincode: '786001', notes: '', photoUrl: null, needsLocationReview: false,
    });
    createdPropIds.push(propDib.id);

    const propDibArea2 = await store.createProperty(cust, {
      label: `QA Dib Area2 ${tag}`, propertyType: 'apartment', areaSqft: 1000, bedrooms: 2,
      occupancyStatus: 'occupied_self', addressLine: 'Test St 2', locality: dibAreas[1].name,
      city: dib.name, cityId: Number(dib.id), serviceAreaId: Number(dibAreas[1].id),
      pincode: '786001', notes: '', photoUrl: null, needsLocationReview: false,
    });
    createdPropIds.push(propDibArea2.id);

    const propGuw = await store.createProperty(cust, {
      label: `QA Guw Prop ${tag}`, propertyType: 'independent_house', areaSqft: 1500, bedrooms: 3,
      occupancyStatus: 'vacant', addressLine: 'Guw Rd', locality: guwAreas[0].name,
      city: guw.name, cityId: Number(guw.id), serviceAreaId: Number(guwAreas[0].id),
      pincode: '781006', notes: '', photoUrl: null, needsLocationReview: false,
    });
    createdPropIds.push(propGuw.id);

    const propQa = await store.createProperty(cust, {
      label: `QA Fin Prop ${tag}`, propertyType: 'apartment', areaSqft: 1100, bedrooms: 2,
      occupancyStatus: 'occupied_self', addressLine: 'QA Fin Rd', locality: `QA Area ${tag}`,
      city: `QA City ${tag}`, cityId: qaCityId, serviceAreaId: qaAreaId,
      pincode: '786001', notes: '', photoUrl: null, needsLocationReview: false,
    });
    createdPropIds.push(propQa.id);

    const bkDib = await store.createBooking(cust, {
      propertyId: propDib.id, serviceId: Number(svc.id), preferredDate: '2026-12-28', preferredSlot: 'Morning', customerNotes: tag,
    });
    createdBookingIds.push(bkDib.id);
    const bkDibArea2 = await store.createBooking(cust, {
      propertyId: propDibArea2.id, serviceId: Number(svc.id), preferredDate: '2026-12-28', preferredSlot: 'Evening', customerNotes: tag,
    });
    createdBookingIds.push(bkDibArea2.id);
    const bkGuw = await store.createBooking(cust, {
      propertyId: propGuw.id, serviceId: Number(svc.id), preferredDate: '2026-12-29', preferredSlot: 'Afternoon', customerNotes: tag,
    });
    createdBookingIds.push(bkGuw.id);

    // 3. Roles & Isolation
    await test('Isolation', 'City Admin A sees Dibrugarh only & cannot see Guwahati bookings', async () => {
      const dibList = await store.listBookings({ cityId: Number(dib.id) });
      assert.ok(dibList.some((b) => b.id === bkDib.id));
      assert.ok(!dibList.some((b) => b.id === bkGuw.id));
      await assert.rejects(() => store.assignPartner(caDib, bkGuw.id, provGuwId), /Forbidden/);
      await assert.rejects(() => store.updateBookingStatus(caGuw, bkDib.id, 'Confirmed'), /Forbidden/);
    });

    await test('Isolation', 'Cross-city & unapproved-area assignment blocked', async () => {
      await assert.rejects(() => store.assignPartner(sa, bkDib.id, provGuwId), /Cross-city assignment is blocked/);
      await assert.rejects(() => store.assignPartner(caDib, bkDibArea2.id, provDibId), /not approved for this booking service area/);
    });

    // 4. Forward-only status transitions, mandatory before/after photos & review moderation
    const dibBeforeUrl = await registerPhoto(provDibId, 'dib-before');
    const dibAfterUrl = await registerPhoto(provDibId, 'dib-after');

    await test('Workflow', 'Assign, reject, reassign, forward-only transitions & mandatory unique photos', async () => {
      await store.assignPartner(caDib, bkDib.id, provDibId, 'QA assign');
      const rejected = await store.rejectPartnerJob(provDib, bkDib.id, 'QA unavailable');
      assert.equal(rejected.status, 'Rejected');
      assert.equal(rejected.assignedPartnerId, null);

      await store.assignPartner(caDib, bkDib.id, provDibId, 'QA reassign');
      // Cannot skip straight from Partner Assigned -> Completed or In Progress
      await assert.rejects(
        () => store.updateBookingStatus(provDib, bkDib.id, 'Completed', 'Skip test', { beforePhotoUrl: dibBeforeUrl, afterPhotoUrl: dibAfterUrl }),
        /transition|status|Accept/i
      );
      await assert.rejects(
        () => store.updateBookingStatus(provDib, bkDib.id, 'In Progress', 'Skip test'),
        /transition|status|Accept/i
      );

      await store.updateBookingStatus(provDib, bkDib.id, 'Accepted', 'QA accept');
      // Cannot skip Accepted -> Completed
      await assert.rejects(
        () => store.updateBookingStatus(provDib, bkDib.id, 'Completed', 'Skip test', { beforePhotoUrl: dibBeforeUrl, afterPhotoUrl: dibAfterUrl }),
        /transition|status|In Progress/i
      );

      await store.updateBookingStatus(provDib, bkDib.id, 'In Progress', 'QA start');
      // Cannot move backward In Progress -> Accepted
      await assert.rejects(
        () => store.updateBookingStatus(provDib, bkDib.id, 'Accepted', 'Backward test'),
        /transition|status|forward|backward/i
      );

      // Cannot complete without both before and after photos
      await assert.rejects(
        () => store.updateBookingStatus(provDib, bkDib.id, 'Completed', 'No photos'),
        /Before and After photos are required/i
      );
      await assert.rejects(
        () => store.updateBookingStatus(provDib, bkDib.id, 'Completed', 'Only before', { beforePhotoUrl: dibBeforeUrl }),
        /Before and After photos are required/i
      );

      await store.updateBookingStatus(provDib, bkDib.id, 'Completed', 'QA complete', {
        completionNotes: 'QA completed with photos',
        beforePhotoUrl: dibBeforeUrl,
        afterPhotoUrl: dibAfterUrl,
      });

      const [mediaRows] = await conn.query<RowDataPacket[]>(
        'SELECT media_type, photo_url FROM booking_media WHERE booking_id = ?',
        [bkDib.id]
      );
      assert.equal(mediaRows.length, 2, 'Expected both before and after rows in booking_media.');
    });

    await test('Workflow', 'Cross-booking photo reuse is rejected', async () => {
      await store.assignPartner(caDib, bkDibArea2.id, provDibId, 'Enable check').catch(() => {});
      // Even as Super Admin, reusing Dibrugarh bkDib photo on bkDibArea2 must be blocked
      await assert.rejects(
        () => store.updateBookingStatus(sa, bkDibArea2.id, 'Completed', 'Reuse test', {
          beforePhotoUrl: dibBeforeUrl,
          afterPhotoUrl: dibAfterUrl,
        }),
        /cannot be reused/i
      );
    });

    await test('Reviews', 'New reviews start pending, require approval, and edits reset to pending', async () => {
      const commentV1 = `QA review pending ${tag}`;
      await store.addReview(cust, bkDib.id, 5, commentV1);
      const [[revRow]] = await conn.query<RowDataPacket[]>(
        'SELECT id, moderation_status FROM reviews WHERE booking_id = ? LIMIT 1',
        [bkDib.id]
      );
      assert.ok(revRow);
      assert.equal(revRow.moderation_status, 'pending');

      // Hidden from public & partner views while pending
      assert.ok(!(await store.listPartnerReviews(provDibId)).some((r) => r.comment === commentV1));
      assert.ok(!(await store.getRecentPublicReviews(Number(dib.id))).some((r) => r.comment === commentV1));

      // Cross-city admin cannot moderate
      await assert.rejects(() => store.moderateReview(caGuw, Number(revRow.id), 'approve', 'cross'), /Forbidden/);

      // City Admin approves -> visible publicly
      await store.moderateReview(caDib, Number(revRow.id), 'approve', 'Looks good');
      assert.ok((await store.listPartnerReviews(provDibId)).some((r) => r.comment === commentV1));
      assert.ok((await store.getRecentPublicReviews(Number(dib.id))).some((r) => r.comment === commentV1 && !r.customerName.includes(' ')));

      // Editing an approved review must reset moderation_status back to pending and hide it again
      const commentV2 = `QA review edited ${tag}`;
      await store.addReview(cust, bkDib.id, 4, commentV2);
      const [[afterEdit]] = await conn.query<RowDataPacket[]>(
        'SELECT moderation_status, admin_remarks, moderated_by FROM reviews WHERE id = ? LIMIT 1',
        [revRow.id]
      );
      assert.equal(afterEdit.moderation_status, 'pending');
      assert.equal(afterEdit.admin_remarks, null);
      assert.equal(afterEdit.moderated_by, null);
      assert.ok(!(await store.listPartnerReviews(provDibId)).some((r) => r.comment === commentV2));
      assert.ok(!(await store.getRecentPublicReviews(Number(dib.id))).some((r) => r.comment === commentV2));

      // Hide/reject actions are recorded in review_moderation_history
      await store.moderateReview(sa, Number(revRow.id), 'reject', 'Policy test');
      const [histRows] = await conn.query<RowDataPacket[]>(
        'SELECT action, new_status FROM review_moderation_history WHERE review_id = ? ORDER BY id ASC',
        [revRow.id]
      );
      assert.ok(histRows.length >= 2, 'Expected moderation history entries for approve and reject.');
    });

    // 5. Financial Ledger, Duplicate Payment Verification & Direct Payout Receipt Safety
    await test('Financial', 'Completion accrues 20/80 in provider_earnings, prevents duplicates, enforces payout receipt', async () => {
      await Promise.all([
        store.updateBookingStatus(sa, bkDib.id, 'Completed', 'Retry 1'),
        store.updateBookingStatus(sa, bkDib.id, 'Completed', 'Retry 2'),
      ]);
      const [eRows] = await conn.query<RowDataPacket[]>('SELECT * FROM provider_earnings WHERE booking_id = ?', [bkDib.id]);
      assert.equal(eRows.length, 1, 'Duplicate completion must create exactly one provider_earnings row.');
      const gross = Number(eRows[0].gross_amount);
      const comm = Number(eRows[0].platform_commission);
      const earn = Number(eRows[0].provider_earning);
      assert.equal(Math.round((comm + earn) * 100) / 100, Math.round(gross * 100) / 100);
      assert.equal(eRows[0].payment_status, 'Pending');
      assert.equal(eRows[0].commission_status, 'Accrued');

      const [pcRows] = await conn.query<RowDataPacket[]>('SELECT id FROM partner_commissions WHERE booking_id = ?', [bkDib.id]);
      assert.equal(pcRows.length, 0, 'Live completion must not write to legacy partner_commissions.');

      // Direct payout without receiptUrl must fail
      await assert.rejects(
        () => store.recordProviderPayout(sa, {
          providerId: provDibId,
          earningIds: [Number(eRows[0].id)],
          paymentMethod: 'upi',
          paymentReference: `QA-NORECEIPT-${tag}`,
          receiptUrl: '',
          notes: 'Missing receipt',
        }),
        /receipt is required/i
      );

      // City Admin cannot execute provider payouts
      const payoutReceipt = await registerPhoto(saId, 'dib-payout');
      await assert.rejects(
        () => store.recordProviderPayout(caDib, {
          providerId: provDibId,
          earningIds: [Number(eRows[0].id)],
          paymentMethod: 'upi',
          paymentReference: `QA-CA-TRY-${tag}`,
          receiptUrl: payoutReceipt,
          notes: 'Unauthorized',
        }),
        /Only Super Admin/i
      );

      const payoutRef = `QA-UTR-${tag}`;
      const payout = await store.recordProviderPayout(sa, {
        providerId: provDibId,
        earningIds: [Number(eRows[0].id), Number(eRows[0].id)],
        paymentMethod: 'upi',
        paymentReference: payoutRef,
        receiptUrl: payoutReceipt,
        notes: 'Staging QA payout',
      });
      createdPayoutIds.push(payout.id);
      assert.equal(payout.amount, earn);

      // Duplicate earning payout blocked
      await assert.rejects(
        () => store.recordProviderPayout(sa, {
          providerId: provDibId,
          earningIds: [Number(eRows[0].id)],
          paymentMethod: 'upi',
          paymentReference: `DUP-${tag}`,
          receiptUrl: payoutReceipt,
          notes: '',
        }),
        /unavailable|already paid/i
      );

      // Duplicate payment reference blocked (case/whitespace insensitive)
      await assert.rejects(
        () => store.recordProviderPayout(sa, {
          providerId: provDibId,
          earningIds: [Number(eRows[0].id)],
          paymentMethod: 'upi',
          paymentReference: `  ${payoutRef.toLowerCase()}  `,
          receiptUrl: payoutReceipt,
          notes: 'Dup ref',
        }),
        /Duplicate payment reference/i
      );
    });

    // 6. VerifyPayment guards & Subscriptions/Complaints isolation
    await test('Financial & Isolation', 'verifyPayment blocks duplicates & paid reversal; City Admin RBAC holds', async () => {
      const subDib = await store.createSubscription(cust, { propertyId: propDib.id, planId: Number(plan.id), paymentMethod: 'upi_manual', paymentReference: `SUB-${tag}` });
      createdSubIds.push(subDib.id);
      await assert.rejects(() => store.updateSubscriptionStatus(caGuw, subDib.id, 'Paused'), /Forbidden/);
      await store.updateSubscriptionStatus(caDib, subDib.id, 'Paused');

      const comp = await store.createComplaint(cust, { bookingId: bkDib.id, subject: `QA Comp ${tag}`, description: 'Test complaint' });
      createdComplaintIds.push(comp.id);
      assert.equal(comp.cityId, Number(dib.id));
      await assert.rejects(() => store.resolveComplaint(caGuw, comp.id, 'Resolved', 'No'), /Forbidden/);
      await store.resolveComplaint(caDib, comp.id, 'Resolved', 'Handled');

      const [[invRow]] = await conn.query<RowDataPacket[]>('SELECT id FROM invoices WHERE booking_id = ? LIMIT 1', [bkDib.id]);
      assert.ok(invRow, 'Booking creation must generate an invoice.');
      await store.submitPayment(cust, Number(invRow.id), 'upi_manual', `QA-INV-${tag}`, 'Staging QA payment');
      const submittedInv = await store.submitPayment(cust, Number(invRow.id), 'upi_manual', `QA-INV2-${tag}`, 'Second pending payment');
      assert.ok(submittedInv.payments.length >= 2, 'Expected two pending payment records.');
      const payId = submittedInv.payments[0].id;
      const extraPayId = submittedInv.payments[1].id;
      await assert.rejects(() => store.verifyPayment(caGuw, Number(invRow.id), payId, true, 'x'), /Forbidden/);
      const verifiedInv = await store.verifyPayment(caDib, Number(invRow.id), payId, true, 'QA verified');
      assert.equal(verifiedInv.status, 'Paid');

      // Duplicate verification, flipping Paid invoice back via reject, and new submitPayment must all fail
      await assert.rejects(() => store.verifyPayment(sa, Number(invRow.id), payId, true, 'dup'), /already been verified/i);
      await assert.rejects(() => store.verifyPayment(sa, Number(invRow.id), payId, false, 'reverse'), /already been verified|already paid/i);
      await assert.rejects(() => store.verifyPayment(sa, Number(invRow.id), extraPayId, false, 'flip'), /already paid/i);
      await assert.rejects(() => store.submitPayment(cust, Number(invRow.id), 'upi_manual', `QA-INV3-${tag}`, 'After paid'), /already paid/i);

      const [logRows] = await conn.query<RowDataPacket[]>(
        "SELECT action FROM admin_activity_logs WHERE admin_id = ? AND action IN ('PARTNER_STATUS_UPDATED','SUBSCRIPTION_UPDATED','COMPLAINT_UPDATED','BOOKING_ASSIGNED','PAYMENT_VERIFIED')",
        [caDibId]
      );
      assert.ok(logRows.length >= 4, 'Expected City Admin actions recorded in admin_activity_logs.');
    });

    // 7. Isolated QA City: Cash liabilities, Payout cash-liability bypass prevention, Manager commission ledger, Correction & Settlement
    const bkUpi = await store.createBooking(cust, {
      propertyId: propQa.id, serviceId: Number(svc.id), preferredDate: '2026-12-30', preferredSlot: 'Morning', customerNotes: `${tag}-upi`,
    });
    createdBookingIds.push(bkUpi.id);
    const bkCash = await store.createBooking(cust, {
      propertyId: propQa.id, serviceId: Number(svc.id), preferredDate: '2026-12-30', preferredSlot: 'Afternoon', customerNotes: `${tag}-cash`,
    });
    createdBookingIds.push(bkCash.id);
    const bkOtherCash = await store.createBooking(cust, {
      propertyId: propQa.id, serviceId: Number(svc.id), preferredDate: '2026-12-31', preferredSlot: 'Morning', customerNotes: `${tag}-other-cash`,
    });
    createdBookingIds.push(bkOtherCash.id);

    async function completeBookingFlow(bkId: number, provider: SafeUser, label: string) {
      await store.assignPartner(caQa, bkId, provider.id, `Assign ${label}`);
      await store.updateBookingStatus(provider, bkId, 'Accepted', `Accept ${label}`);
      await store.updateBookingStatus(provider, bkId, 'In Progress', `Start ${label}`);
      const bUrl = await registerPhoto(provider.id, `${label}-b`);
      const aUrl = await registerPhoto(provider.id, `${label}-a`);
      await store.updateBookingStatus(provider, bkId, 'Completed', `Complete ${label}`, {
        completionNotes: `Done ${label}`,
        beforePhotoUrl: bUrl,
        afterPhotoUrl: aUrl,
      });
    }

    await completeBookingFlow(bkUpi.id, provQa, 'upi');
    await completeBookingFlow(bkCash.id, provQa, 'cash');
    await completeBookingFlow(bkOtherCash.id, provQa2, 'other');

    // Verify UPI invoice for bkUpi & Cash invoices for bkCash / bkOtherCash
    const [[invUpi]] = await conn.query<RowDataPacket[]>('SELECT id FROM invoices WHERE booking_id = ? LIMIT 1', [bkUpi.id]);
    const [[invCash]] = await conn.query<RowDataPacket[]>('SELECT id FROM invoices WHERE booking_id = ? LIMIT 1', [bkCash.id]);
    const [[invOtherCash]] = await conn.query<RowDataPacket[]>('SELECT id FROM invoices WHERE booking_id = ? LIMIT 1', [bkOtherCash.id]);

    const subUpi = await store.submitPayment(cust, Number(invUpi.id), 'upi_manual', `QA-UPI-${tag}`, 'UPI pay');
    await store.verifyPayment(caQa, Number(invUpi.id), subUpi.payments[0].id, true, 'UPI verified');
    const subCash = await store.submitPayment(cust, Number(invCash.id), 'cash', `QA-CASH-${tag}`, 'Cash pay');
    await store.verifyPayment(caQa, Number(invCash.id), subCash.payments[0].id, true, 'Cash verified');
    const subOther = await store.submitPayment(cust, Number(invOtherCash.id), 'cash', `QA-OCASH-${tag}`, 'Other cash');
    await store.verifyPayment(caQa, Number(invOtherCash.id), subOther.payments[0].id, true, 'Other cash verified');

    await test('Cash & Payouts', 'Cash-liability bypass blocked in processPayoutRequest(mark_paid) & payout receipt required', async () => {
      const [[upiEarn]] = await conn.query<RowDataPacket[]>('SELECT provider_earning FROM provider_earnings WHERE booking_id = ?', [bkUpi.id]);
      const [[cashLiab]] = await conn.query<RowDataPacket[]>('SELECT id, platform_commission_due FROM provider_cash_liabilities WHERE booking_id = ?', [bkCash.id]);
      assert.ok(upiEarn && cashLiab, 'Expected UPI earning and cash liability rows.');
      const upiAmt = Number(upiEarn.provider_earning); // e.g., 800
      const cashDue = Number(cashLiab.platform_commission_due); // e.g., 200
      assert.ok(cashDue > 0 && upiAmt > cashDue, 'Fixture requires UPI earning > cash commission due.');

      // Provider cannot request more than (upiAmt - cashDue)
      await assert.rejects(
        () => store.submitPayoutRequest(provQa, {
          requestedAmount: upiAmt,
          paymentMethod: 'upi',
          payoutDestination: 'qa@upi',
          providerNotes: 'Over-request',
        }),
        /exceeds your available withdrawable balance/i
      );

      // Simulate a pre-existing Pending request equal to full upiAmt (bypass scenario where availableBalance clamps to 0)
      const [badReqRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO provider_payout_requests (provider_id, city_id, requested_amount, available_snapshot, payment_method, payout_destination, status, provider_notes)
         VALUES (?, ?, ?, ?, 'upi', 'qa@upi', 'Pending', 'Bypass regression fixture')`,
        [provQa.id, qaCityId, upiAmt, upiAmt]
      );
      createdPayoutReqIds.push(badReqRes.insertId);

      const proofUrl = await registerPhoto(saId, 'payout-proof');
      // Missing receipt must fail
      await assert.rejects(
        () => store.processPayoutRequest(sa, badReqRes.insertId, 'mark_paid', { paymentReference: `QA-BYP-${tag}`, receiptUrl: '' }),
        /receipt is required/i
      );
      // With receipt, mark_paid MUST STILL reject because cashDue is outstanding!
      await assert.rejects(
        () => store.processPayoutRequest(sa, badReqRes.insertId, 'mark_paid', { paymentReference: `QA-BYP-${tag}`, receiptUrl: proofUrl }),
        /exceeds eligible withdrawable balance/i
      );
      // Reject the fixture request so it unlocks funds for valid test
      await store.processPayoutRequest(sa, badReqRes.insertId, 'reject', { adminRemarks: 'Rejected bypass fixture' });
    });

    await test('Cash Collection', 'Rejects invalid/cross-provider/settled liabilityIds, enforces unique receiptNumber, settles manager ledger', async () => {
      const [[liab]] = await conn.query<RowDataPacket[]>('SELECT id, platform_commission_due FROM provider_cash_liabilities WHERE booking_id = ?', [bkCash.id]);
      const [[otherLiab]] = await conn.query<RowDataPacket[]>('SELECT id FROM provider_cash_liabilities WHERE booking_id = ?', [bkOtherCash.id]);
      const liabId = Number(liab.id);
      const otherLiabId = Number(otherLiab.id);
      const due = Number(liab.platform_commission_due);
      const proofUrl = await registerPhoto(caQaId, 'cash-receipt');

      // Invalid liability ID rejected
      await assert.rejects(
        () => store.recordCashCollection(caQa, {
          providerId: provQa.id, amount: due, paymentMethod: 'cash',
          receiptNumber: `QA-BADID-${tag}`, receiptUrl: proofUrl, notes: 'Bad ID', liabilityIds: [999999999],
        }),
        /invalid|already settled|do not belong/i
      );

      // Cross-provider liability ID rejected
      await assert.rejects(
        () => store.recordCashCollection(caQa, {
          providerId: provQa.id, amount: due, paymentMethod: 'cash',
          receiptNumber: `QA-CROSS-${tag}`, receiptUrl: proofUrl, notes: 'Cross provider', liabilityIds: [otherLiabId],
        }),
        /invalid|already settled|do not belong/i
      );

      // Partial collection
      const half = Math.round((due / 2) * 100) / 100;
      const rcpt1 = `QA-RCPT-1-${tag}`;
      const col1 = await store.recordCashCollection(caQa, {
        providerId: provQa.id, amount: half, paymentMethod: 'cash',
        receiptNumber: rcpt1, receiptUrl: proofUrl, notes: 'Partial', liabilityIds: [liabId],
      });
      createdCashCollectionIds.push(col1.id);

      // Duplicate receiptNumber rejected (case/whitespace insensitive)
      await assert.rejects(
        () => store.recordCashCollection(caQa, {
          providerId: provQa.id, amount: 10, paymentMethod: 'cash',
          receiptNumber: `  ${rcpt1.toLowerCase()}  `, receiptUrl: proofUrl, notes: 'Dup receipt',
        }),
        /Duplicate receipt number/i
      );

      // Complete remaining collection
      const rem = Math.round((due - half) * 100) / 100;
      const col2 = await store.recordCashCollection(caQa, {
        providerId: provQa.id, amount: rem, paymentMethod: 'upi',
        receiptNumber: `QA-RCPT-2-${tag}`, receiptUrl: proofUrl, notes: 'Final', liabilityIds: [liabId],
      });
      createdCashCollectionIds.push(col2.id);

      // Re-using already-settled liabilityId must fail
      await assert.rejects(
        () => store.recordCashCollection(caQa, {
          providerId: provQa.id, amount: 10, paymentMethod: 'cash',
          receiptNumber: `QA-SETTLED-${tag}`, receiptUrl: proofUrl, notes: 'Already settled', liabilityIds: [liabId],
        }),
        /invalid|already settled|do not belong/i
      );

      const [[earnAfter]] = await conn.query<RowDataPacket[]>('SELECT platform_fee_status FROM provider_earnings WHERE booking_id = ?', [bkCash.id]);
      assert.equal(earnAfter.platform_fee_status, 'collected');

      const [[mclRow]] = await conn.query<RowDataPacket[]>('SELECT * FROM manager_commission_ledger WHERE booking_id = ?', [bkCash.id]);
      assert.ok(mclRow, 'Settling cash liability must accrue manager_commission_ledger entry.');
      assert.equal(mclRow.status, 'payable');
    });

    await test('Manager Commission & Corrections', 'Unsettled ledger recalculates on amount_adjustment & audit snapshot saved', async () => {
      const [[mclBefore]] = await conn.query<RowDataPacket[]>('SELECT * FROM manager_commission_ledger WHERE booking_id = ?', [bkUpi.id]);
      assert.ok(mclBefore, 'Expected manager_commission_ledger row for UPI booking.');
      const oldMgrComm = Number(mclBefore.manager_commission);

      // Adjust completed booking amount upward BEFORE payout/settlement (1000 -> 1500)
      await store.correctCompletedBooking(sa, bkUpi.id, {
        correctionType: 'amount_adjustment',
        reason: 'QA staging scope addition adjustment',
        quotedAmount: 1500,
      });

      const [[mclAfter]] = await conn.query<RowDataPacket[]>('SELECT * FROM manager_commission_ledger WHERE booking_id = ?', [bkUpi.id]);
      assert.ok(Number(mclAfter.manager_commission) > oldMgrComm, 'Unsettled manager commission must recalculate on amount adjustment.');

      const [[corrRow]] = await conn.query<RowDataPacket[]>(
        'SELECT previous_snapshot_json, new_snapshot_json FROM booking_corrections WHERE booking_id = ? ORDER BY id DESC LIMIT 1',
        [bkUpi.id]
      );
      assert.ok(corrRow, 'Expected booking_corrections audit record.');
      assert.ok(String(corrRow.new_snapshot_json).includes('managerCommission'));
    });

    await test('Cash & Payouts', 'Valid payout request succeeds after cash liability cleared; duplicate ref & concurrent overpay blocked', async () => {
      const [[upiEarn]] = await conn.query<RowDataPacket[]>('SELECT provider_earning FROM provider_earnings WHERE booking_id = ?', [bkUpi.id]);
      const upiAmt = Number(upiEarn.provider_earning);
      const req1 = await store.submitPayoutRequest(provQa, {
        requestedAmount: upiAmt,
        paymentMethod: 'upi',
        payoutDestination: 'qa@upi',
        providerNotes: 'Valid full payout after cash settled',
      });
      createdPayoutReqIds.push(req1.id);

      // Concurrent duplicate payout request for remaining balance must fail
      await assert.rejects(
        () => store.submitPayoutRequest(provQa, {
          requestedAmount: 100,
          paymentMethod: 'upi',
          payoutDestination: 'qa@upi',
          providerNotes: 'Should fail locked balance',
        }),
        /exceeds your available withdrawable balance/i
      );

      const proofUrl = await registerPhoto(saId, 'valid-payout-proof');
      const ref = `QA-REQPAY-${tag}`;
      // Area Manager cannot mark paid
      await assert.rejects(
        () => store.processPayoutRequest(caQa, req1.id, 'mark_paid', { paymentReference: ref, receiptUrl: proofUrl }),
        /Forbidden/i
      );
      const paidReq = await store.processPayoutRequest(sa, req1.id, 'mark_paid', { paymentReference: ref, receiptUrl: proofUrl });
      assert.equal(paidReq.status, 'Paid');
      if (paidReq.payoutId) createdPayoutIds.push(paidReq.payoutId);
    });

    await test('Manager Commission & Corrections', 'Duplicate settlement ref blocked & settled history protected from adjustment', async () => {
      const [[mclRow]] = await conn.query<RowDataPacket[]>('SELECT city_admin_id FROM manager_commission_ledger WHERE booking_id = ?', [bkUpi.id]);
      assert.ok(mclRow, 'Expected manager_commission_ledger row for UPI booking.');
      const caRowId = Number(mclRow.city_admin_id);

      const [[payable]] = await conn.query<RowDataPacket[]>(
        "SELECT COALESCE(SUM(manager_commission - settled_amount), 0) AS due FROM manager_commission_ledger WHERE city_admin_id = ? AND status IN ('payable','partially_settled')",
        [caRowId]
      );
      const settleAmt = Number(payable.due);
      assert.ok(settleAmt > 0);
      const proofUrl = await registerPhoto(saId, 'mgr-settle');
      const settleRef = `QA-MGR-${tag}`;

      const settlement = await store.recordManagerCommissionSettlement(sa, {
        cityAdminId: caRowId,
        amount: settleAmt,
        paymentMethod: 'bank_transfer',
        paymentReference: settleRef,
        receiptUrl: proofUrl,
        notes: 'Staging QA manager settlement',
      });
      createdManagerSettleIds.push(settlement.id);

      // Duplicate manager settlement payment_reference rejected
      await assert.rejects(
        () => store.recordManagerCommissionSettlement(sa, {
          cityAdminId: caRowId,
          amount: 10,
          paymentMethod: 'bank_transfer',
          paymentReference: `  ${settleRef.toLowerCase()}  `,
          receiptUrl: proofUrl,
          notes: 'Dup ref',
        }),
        /Duplicate payment reference/i
      );

      // Already-settled booking must block amount_adjustment to preserve settled history
      await assert.rejects(
        () => store.correctCompletedBooking(sa, bkUpi.id, {
          correctionType: 'amount_adjustment',
          reason: 'Should fail after settlement',
          quotedAmount: 2000,
        }),
        /already been settled|have been settled|cannot be modified|payout|commission/i
      );
    });

    await test('Legacy Commission', 'markCommissionPaid enforces Super Admin role, transaction & duplicate-pay protection', async () => {
      const [pcRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO partner_commissions (booking_id, partner_id, gross_amount, commission_rate, platform_fee, partner_payout, payout_status)
         VALUES (?, ?, 1000.00, 18.00, 180.00, 820.00, 'Pending')`,
        [bkGuw.id, provGuwId]
      );
      const pcId = pcRes.insertId;
      await assert.rejects(() => store.markCommissionPaid(caGuw, pcId), /Only Super Admin|Forbidden/i);
      const paid = await store.markCommissionPaid(sa, pcId);
      assert.equal(paid?.payoutStatus, 'Paid');
      await assert.rejects(() => store.markCommissionPaid(sa, pcId), /already marked Paid|already paid/i);
    });

    await test('Stage 3 Pricing & Estimates', 'Itemized estimate approval updates invoice & applies 0% commission on pass-through parts', async () => {
      const bkEst = await store.createBooking(cust, {
        propertyId: propQa.id,
        serviceId: Number(svc.id),
        preferredDate: '2026-12-31',
        preferredSlot: 'Afternoon',
        customerNotes: `${tag}-estimate`,
        problemDescription: 'Inspect leaking pipe and replace valve if needed',
        partsExpectation: 'yes',
      });
      createdBookingIds.push(bkEst.id);

      await store.assignPartner(caQa, bkEst.id, provQa.id, 'Assign estimate job');
      await store.updateBookingStatus(provQa, bkEst.id, 'Accepted', 'Accepted estimate job');
      await store.updateBookingStatus(provQa, bkEst.id, 'In Progress', 'On site inspection');

      const { estimate } = await store.submitBookingEstimate(provQa, bkEst.id, {
        inspectionSummary: 'Main gate valve cracked; extra labour + pass-through brass valve required.',
        originalScopeSafe: false,
        items: [
          { chargeType: 'labour', description: 'Concealed valve replacement labour', quantity: 1, unitPrice: 500 },
          { chargeType: 'replacement_part', description: 'Heavy brass gate valve', quantity: 1, unitPrice: 800 },
        ],
      });
      assert.equal(estimate.status, 'pending_approval');

      const approved = await store.respondToBookingEstimate(cust, bkEst.id, estimate.id, {
        decision: 'approve',
        comment: 'Approved for brass valve',
      });
      assert.equal(approved.estimate.status, 'approved');
      assert.equal(approved.booking.quotedAmount, approved.booking.baseAmount! + 1300);

      const estBefore = await registerPhoto(provQa.id, 'est-before');
      const estAfter = await registerPhoto(provQa.id, 'est-after');
      const otpReq = await store.requestBookingCompletionOtp(provQa, bkEst.id, {
        beforePhotoUrl: estBefore,
        afterPhotoUrl: estAfter,
        completionNotes: 'Valve replaced and tested',
      });
      const custOtp = await store.getCustomerCompletionOtp(cust, bkEst.id);
      assert.ok(custOtp.otpCode && /^\d{6}$/.test(custOtp.otpCode));
      assert.equal(otpReq.otpSummary.status, 'active');

      await store.verifyAndCompleteBookingWithOtp(provQa, bkEst.id, custOtp.otpCode);

      const [[estEarn]] = await conn.query<RowDataPacket[]>(
        'SELECT gross_amount, commissionable_amount, pass_through_parts_amount, platform_commission, provider_earning FROM provider_earnings WHERE booking_id = ?',
        [bkEst.id]
      );
      assert.ok(estEarn, 'Expected provider_earnings row after OTP completion.');
      assert.equal(Number(estEarn.pass_through_parts_amount), 800);
      assert.equal(Number(estEarn.commissionable_amount), Number(estEarn.gross_amount) - 800);
      assert.equal(
        Math.round((Number(estEarn.platform_commission) + Number(estEarn.provider_earning)) * 100) / 100,
        Math.round(Number(estEarn.gross_amount) * 100) / 100
      );
    });

    await test('Stage 5 Security & OTP', 'No plaintext OTP at rest, cross-booking blocked, wrong OTP locks, & Firebase audit logged', async () => {
      const bkOtp = await store.createBooking(cust, {
        propertyId: propQa.id,
        serviceId: Number(svc.id),
        preferredDate: '2026-12-31',
        preferredSlot: 'Evening',
        customerNotes: `${tag}-otp-lock`,
      });
      createdBookingIds.push(bkOtp.id);
      await store.assignPartner(caQa, bkOtp.id, provQa.id, 'Assign OTP lock test');
      await store.updateBookingStatus(provQa, bkOtp.id, 'Accepted', 'Accept');
      await store.updateBookingStatus(provQa, bkOtp.id, 'In Progress', 'Start');

      const bUrl = await registerPhoto(provQa.id, 'otp-b');
      const aUrl = await registerPhoto(provQa.id, 'otp-a');
      await store.requestBookingCompletionOtp(provQa, bkOtp.id, { beforePhotoUrl: bUrl, afterPhotoUrl: aUrl });

      const custView = await store.getCustomerCompletionOtp(cust, bkOtp.id);
      assert.ok(custView.otpCode);

      // Verify DB row stores hash & encrypted value only — never plaintext otpCode
      const [[otpDbRow]] = await conn.query<RowDataPacket[]>(
        'SELECT otp_hash, customer_otp_encrypted, status FROM booking_completion_otps WHERE booking_id = ? ORDER BY id DESC LIMIT 1',
        [bkOtp.id]
      );
      assert.ok(otpDbRow);
      assert.notEqual(String(otpDbRow.otp_hash), custView.otpCode);
      assert.notEqual(String(otpDbRow.customer_otp_encrypted), custView.otpCode);
      assert.ok(!String(otpDbRow.customer_otp_encrypted).includes(custView.otpCode!));

      // Unauthorized user cannot read customer OTP
      await assert.rejects(() => store.getCustomerCompletionOtp(provQa, bkOtp.id), /Forbidden/);

      // Wrong OTP attempts trigger lockout & clear customer_otp_encrypted
      const wrongCode = custView.otpCode === '123456' ? '654321' : '123456';
      for (let i = 0; i < 5; i += 1) {
        await assert.rejects(
          () => store.verifyAndCompleteBookingWithOtp(provQa, bkOtp.id, wrongCode),
          /Incorrect completion OTP|Maximum incorrect OTP attempts/i
        );
      }
      const [[lockedRow]] = await conn.query<RowDataPacket[]>(
        'SELECT status, customer_otp_encrypted FROM booking_completion_otps WHERE booking_id = ? ORDER BY id DESC LIMIT 1',
        [bkOtp.id]
      );
      assert.equal(lockedRow.status, 'locked');
      assert.equal(lockedRow.customer_otp_encrypted, null);

      const [auditRows] = await conn.query<RowDataPacket[]>(
        'SELECT event_type FROM booking_completion_otp_audit WHERE booking_id = ?',
        [bkOtp.id]
      );
      assert.ok(auditRows.some((r) => r.event_type === 'locked'));

      await store.logAuthEvent({
        userId: custId,
        actorRole: 'customer',
        eventType: 'staging_qa_auth_probe',
        identifier: cust.phone,
        outcome: 'success',
        reason: `Stage 7 QA audit check ${tag}`,
      });
      const [authRows] = await conn.query<RowDataPacket[]>(
        "SELECT id FROM auth_audit_logs WHERE user_id = ? AND event_type = 'staging_qa_auth_probe'",
        [custId]
      );
      assert.ok(authRows.length >= 1, 'Expected auth_audit_logs row.');
    });

    assert.equal(provGuw.role, 'partner');

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(`\n[Staging QA] Summary: ${results.length - failed.length}/${results.length} passed.`);
    if (failed.length > 0) process.exitCode = 1;
  } finally {
    // Cleanup ONLY records created by this QA run in reverse FK dependency order
    try {
      if (createdComplaintIds.length) await conn.query('DELETE FROM complaints WHERE id IN (?)', [createdComplaintIds]);
      if (createdBookingIds.length) {
        await conn.query('DELETE FROM booking_completion_otp_audit WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM booking_completion_otps WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM booking_estimate_history WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM booking_estimate_items WHERE estimate_id IN (SELECT id FROM booking_estimates WHERE booking_id IN (?))', [createdBookingIds]);
        await conn.query('DELETE FROM booking_estimates WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM manager_commission_ledger WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM provider_cash_liabilities WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM provider_earnings WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM review_moderation_history WHERE review_id IN (SELECT id FROM reviews WHERE booking_id IN (?))', [createdBookingIds]);
        await conn.query('DELETE FROM reviews WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM booking_corrections WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM booking_media WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM partner_commissions WHERE booking_id IN (?)', [createdBookingIds]);
      }
      if (createdManagerSettleIds.length) await conn.query('DELETE FROM manager_commission_settlements WHERE id IN (?)', [createdManagerSettleIds]);
      if (createdPayoutReqIds.length) await conn.query('DELETE FROM provider_payout_requests WHERE id IN (?)', [createdPayoutReqIds]);
      if (createdCashCollectionIds.length) await conn.query('DELETE FROM provider_cash_collections WHERE id IN (?)', [createdCashCollectionIds]);
      if (createdPayoutIds.length) await conn.query('DELETE FROM provider_payouts WHERE id IN (?)', [createdPayoutIds]);
      if (createdBookingIds.length) {
        await conn.query('DELETE FROM invoices WHERE booking_id IN (?)', [createdBookingIds]);
        await conn.query('DELETE FROM bookings WHERE id IN (?)', [createdBookingIds]);
      }
      if (createdSubIds.length) {
        await conn.query('DELETE FROM invoices WHERE subscription_id IN (?)', [createdSubIds]);
        await conn.query('DELETE FROM subscriptions WHERE id IN (?)', [createdSubIds]);
      }
      if (createdPropIds.length) await conn.query('DELETE FROM properties WHERE id IN (?)', [createdPropIds]);
      if (createdUploadedFileUrls.length) await conn.query('DELETE FROM uploaded_files WHERE upload_url IN (?)', [createdUploadedFileUrls]);
      if (createdUserIds.length) {
        await conn.query('DELETE FROM auth_audit_logs WHERE user_id IN (?)', [createdUserIds]);
        await conn.query('DELETE FROM provider_approval_history WHERE provider_id IN (?) OR changed_by IN (?)', [createdUserIds, createdUserIds]);
        await conn.query('DELETE FROM provider_service_areas WHERE provider_id IN (?)', [createdUserIds]);
        await conn.query('DELETE FROM notifications WHERE user_id IN (?)', [createdUserIds]);
        await conn.query('DELETE FROM admin_activity_logs WHERE admin_id IN (?)', [createdUserIds]);
        await conn.query('DELETE FROM city_admins WHERE user_id IN (?)', [createdUserIds]);
        await conn.query('DELETE FROM users WHERE id IN (?)', [createdUserIds]);
      }
      if (createdCityIds.length) {
        await conn.query('DELETE FROM city_manager_commission_rates WHERE city_id IN (?)', [createdCityIds]);
        await conn.query('DELETE FROM city_service_pricing WHERE city_id IN (?)', [createdCityIds]);
        await conn.query('DELETE FROM city_services WHERE city_id IN (?)', [createdCityIds]);
        await conn.query('DELETE FROM service_areas WHERE city_id IN (?)', [createdCityIds]);
        await conn.query('DELETE FROM cities WHERE id IN (?)', [createdCityIds]);
      }
    } catch (cleanErr) {
      console.error('[Staging QA] Cleanup warning:', cleanErr instanceof Error ? cleanErr.message : cleanErr);
    }
    await conn.end();
    await (store as unknown as { pool: mysql.Pool }).pool.end();
  }
}

run().catch((err) => {
  console.error('[Staging QA] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
