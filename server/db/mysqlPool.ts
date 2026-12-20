import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mysql, { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import type {
  AdminActivityLogRecord,
  AdminOverviewStats,
  AdminReviewRecord,
  AuthProviderType,
  BookingAssignmentEntry,
  BookingCompletionOtpSummary,
  BookingCorrectionEntry,
  BookingEstimateHistoryEntry,
  BookingEstimateItem,
  BookingEstimateRecord,
  BookingMediaEntry,
  BookingRecord,
  BookingStatus,
  CityAdminPermissions,
  CityAdminRecord,
  CityManagerRateConfig,
  CityRecord,
  CityRevenueSummary,
  CityServicePricingRecord,
  CommissionRuleRecord,
  CommissionScope,
  ComplaintRecord,
  ComplaintStatus,
  CompletionOtpAuditEntry,
  CompletionOtpStatus,
  CustomerCompletionOtpPayload,
  FinanceDashboardOverview,
  InspectionCondition,
  InspectionReportRecord,
  InvoiceRecord,
  ManagerCommissionLedgerRecord,
  ManagerCommissionSettlementRecord,
  ManagerFinancialSummary,
  NotificationRecord,
  PartnerApprovalStatus,
  PartnerCommissionRecord,
  PartsExpectation,
  PaymentMethod,
  PayoutMethod,
  PayoutRequestStatus,
  PricingType,
  PropertyRecord,
  ProviderApprovalHistoryEntry,
  ProviderAvailabilitySlot,
  ProviderAvailabilityStatus,
  ProviderCashCollectionRecord,
  ProviderCashLiabilityRecord,
  ProviderEarningRecord,
  ProviderPrepStatus,
  ProviderFinancialSummary,
  ProviderFullProfileDetail,
  ProviderPayoutRecord,
  ProviderPayoutRequestRecord,
  ProviderSuggestion,
  PublicProviderCard,
  PublicProviderProfile,
  ReviewModerationHistoryEntry,
  ReviewModerationStatus,
  SafeUser,
  ServiceAreaRecord,
  ServiceAreaRequestRecord,
  ServiceAreaRequestStatus,
  ServiceRecord,
  StateRecord,
  SubscriptionPlanRecord,
  SubscriptionRecord,
  SubscriptionStatus,
  UserRole,
} from '../../src/shared/types.ts';
import { ADMIN_ENV, BCRYPT_ROUNDS, MYSQL_CONFIG, OTP_CONFIG, formatDateOnly } from '../config.ts';
import { AppError } from '../utils/errors.ts';
import {
  decryptCustomerOtp,
  encryptCustomerOtp,
  generateCompletionOtp,
  hashCompletionOtp,
  maskIdentifier,
  normalizeIndianPhoneDigits,
  verifyCompletionOtpHash,
} from '../services/completionOtp.ts';
import {
  calculateEstimateTotals,
  calculateFlexibleCommission,
  getLatestApprovedEstimate,
  type EstimateItemInput,
} from '../../src/shared/pricing.ts';
import { resolveCommissionRule, slugify } from './marketplaceData.ts';

function roundCurrency(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

interface UserRow extends RowDataPacket {
  id: number;
  full_name: string;
  email: string;
  firebase_uid?: string | null;
  phone: string;
  phone_verified?: number | null;
  phone_verified_at?: Date | null;
  auth_provider?: AuthProviderType | null;
  password_hash: string;
  role: UserRole;
  is_active: number;
  created_at: Date;
  cp_address_line?: string | null;
  cp_city?: string | null;
  cp_state?: string | null;
  cp_pincode?: string | null;
  cp_alt_phone?: string | null;
  cp_nri?: number | null;
  cp_emergency?: string | null;
  pp_skill?: string | null;
  pp_business_name?: string | null;
  pp_exp?: number | null;
  pp_area?: string | null;
  pp_id_type?: string | null;
  pp_id_last4?: string | null;
  pp_id_doc_url?: string | null;
  pp_status?: PartnerApprovalStatus | null;
  pp_status_remarks?: string | null;
  pp_verified_at?: Date | null;
  pp_commission?: string | number | null;
  pp_bio?: string | null;
  pp_city_id?: number | null;
  pp_city_name?: string | null;
  pp_photo_url?: string | null;
  pp_bank_name?: string | null;
  pp_bank_last4?: string | null;
  pp_ifsc?: string | null;
  pp_upi?: string | null;
  pp_hours?: string | null;
  pp_avail?: ProviderAvailabilityStatus | null;
  pp_needs_review?: number | null;
  ca_city_id?: number | null;
  ca_city_name?: string | null;
  ca_approve?: number | null;
  ca_pricing?: number | null;
  ca_complaints?: number | null;
  ca_commission_rate?: string | number | null;
  cmcr_rate?: string | number | null;
}

export class MySQLDataStore {
  readonly mode: 'live' = 'live';
  private pool: Pool;

  constructor() {
    this.pool = mysql.createPool({
      host: MYSQL_CONFIG.host,
      port: MYSQL_CONFIG.port,
      user: MYSQL_CONFIG.user,
      password: MYSQL_CONFIG.password,
      database: MYSQL_CONFIG.database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      connectTimeout: 10_000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10_000,
      charset: 'utf8mb4',
      timezone: 'Z',
      ...(MYSQL_CONFIG.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
    });
  }

  async healthPing(): Promise<void> {
    await this.pool.query({ sql: 'SELECT 1', timeout: 5000 });
  }

  getPool(): Pool {
    return this.pool;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async pruneExpiredSessions(): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE expires_at <= NOW()');
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
    if (ADMIN_ENV.email && ADMIN_ENV.password) {
      const [rows] = await this.pool.query<RowDataPacket[]>(
        'SELECT id FROM users WHERE email = ? LIMIT 1',
        [ADMIN_ENV.email]
      );
      if (rows.length === 0) {
        const hash = await bcrypt.hash(ADMIN_ENV.password, BCRYPT_ROUNDS);
        await this.pool.query(
          'INSERT INTO users (full_name, email, phone, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          [ADMIN_ENV.name, ADMIN_ENV.email, '+91 94350 00000', hash, 'admin']
        );
      }
    }
  }

  private mapUser(row: UserRow): SafeUser {
    const user: SafeUser = {
      id: Number(row.id),
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
      role: row.role,
      isActive: Boolean(row.is_active),
      createdAt: new Date(row.created_at).toISOString(),
      firebaseUid: row.firebase_uid || null,
      phoneVerified: Boolean(Number(row.phone_verified || 0)),
      phoneVerifiedAt: row.phone_verified_at ? new Date(row.phone_verified_at).toISOString() : null,
      authProvider: (row.auth_provider || 'password') as AuthProviderType,
    };
    if (row.role === 'customer') {
      user.customerProfile = {
        addressLine: row.cp_address_line || '',
        city: row.cp_city || 'Dibrugarh',
        state: row.cp_state || 'Assam',
        pincode: row.cp_pincode || '',
        alternatePhone: row.cp_alt_phone || '',
        isNriOrOutstation: Boolean(row.cp_nri),
        emergencyContact: row.cp_emergency || '',
      };
    }
    if (row.role === 'city_admin' && row.ca_city_id) {
      const individualRate = row.ca_commission_rate !== null && row.ca_commission_rate !== undefined ? Number(row.ca_commission_rate) : null;
      const cityDefaultRate = row.cmcr_rate !== null && row.cmcr_rate !== undefined ? Number(row.cmcr_rate) : 0;
      user.cityAdminProfile = {
        cityId: Number(row.ca_city_id),
        cityName: row.ca_city_name || '',
        permissions: {
          canApproveProviders: Boolean(row.ca_approve),
          canManagePricing: Boolean(row.ca_pricing),
          canManageComplaints: Boolean(row.ca_complaints),
        },
        commissionRate: individualRate,
        effectiveCommissionRate: individualRate !== null ? individualRate : cityDefaultRate,
      };
    }
    if (row.role === 'partner' && row.pp_skill) {
      user.partnerProfile = {
        cityId: row.pp_city_id ? Number(row.pp_city_id) : null,
        cityName: row.pp_city_name || null,
        primarySkill: row.pp_skill,
        businessName: row.pp_business_name || '',
        experienceYears: Number(row.pp_exp || 0),
        serviceArea: row.pp_area || 'Local City',
        serviceAreas: [],
        servicesOffered: [],
        idProofType: row.pp_id_type || '',
        idProofLast4: row.pp_id_last4 || '',
        idProofDocUrl: row.pp_id_doc_url || null,
        approvalStatus: row.pp_status || 'pending',
        statusRemarks: row.pp_status_remarks || '',
        verifiedAt: row.pp_verified_at ? new Date(row.pp_verified_at).toISOString() : null,
        commissionRate: Number(row.pp_commission ?? 20),
        bio: row.pp_bio || '',
        profilePhotoUrl: row.pp_photo_url || null,
        bankAccountName: row.pp_bank_name || '',
        bankAccountLast4: row.pp_bank_last4 || '',
        ifscCode: row.pp_ifsc || '',
        upiId: row.pp_upi || '',
        workingHours: row.pp_hours || '08:00 - 19:00',
        availabilityStatus: row.pp_avail || 'available',
        availabilitySlots: [],
        needsLocationReview: Boolean(row.pp_needs_review),
      };
    }
    return user;
  }

  private readonly userSelectSQL = `
    SELECT u.id, u.full_name, u.email, u.firebase_uid, u.phone, u.phone_verified, u.phone_verified_at, u.auth_provider,
           u.password_hash, u.role, u.is_active, u.created_at,
           cp.address_line AS cp_address_line, cp.city AS cp_city, cp.state AS cp_state, cp.pincode AS cp_pincode,
           cp.alternate_phone AS cp_alt_phone, cp.is_nri_or_outstation AS cp_nri, cp.emergency_contact AS cp_emergency,
           pp.primary_skill AS pp_skill, pp.business_name AS pp_business_name, pp.experience_years AS pp_exp, pp.service_area AS pp_area,
           pp.id_proof_type AS pp_id_type, pp.id_proof_last4 AS pp_id_last4, pp.id_proof_doc_url AS pp_id_doc_url,
           pp.approval_status AS pp_status, pp.status_remarks AS pp_status_remarks,
           pp.verified_at AS pp_verified_at, pp.commission_rate AS pp_commission, pp.bio AS pp_bio,
           pp.city_id AS pp_city_id, pc.name AS pp_city_name, pp.profile_photo_url AS pp_photo_url,
           pp.bank_account_name AS pp_bank_name, pp.bank_account_last4 AS pp_bank_last4,
           pp.ifsc_code AS pp_ifsc, pp.upi_id AS pp_upi, pp.working_hours AS pp_hours,
           pp.availability_status AS pp_avail, pp.needs_location_review AS pp_needs_review,
           ca.city_id AS ca_city_id, cac.name AS ca_city_name,
           ca.can_approve_providers AS ca_approve, ca.can_manage_pricing AS ca_pricing, ca.can_manage_complaints AS ca_complaints,
           ca.commission_rate AS ca_commission_rate, cmcr.commission_percent AS cmcr_rate
    FROM users u
    LEFT JOIN customer_profiles cp ON cp.user_id = u.id
    LEFT JOIN partner_profiles pp ON pp.user_id = u.id
    LEFT JOIN cities pc ON pc.id = pp.city_id
    LEFT JOIN city_admins ca ON ca.user_id = u.id AND ca.is_active = 1
    LEFT JOIN cities cac ON cac.id = ca.city_id
    LEFT JOIN city_manager_commission_rates cmcr ON cmcr.city_id = ca.city_id
  `;

  async hasAdmin(): Promise<boolean> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'"
    );
    return Number(rows[0]?.cnt || 0) > 0;
  }

  async createSession(userId: number, ttlMs: number, ip?: string, ua?: string): Promise<string> {
    const id = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + ttlMs);
    await this.pool.query(
      'INSERT INTO sessions (id, user_id, expires_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)',
      [id, userId, expires, ip || null, (ua || '').slice(0, 250) || null]
    );
    return id;
  }

  async getSessionUser(sessionId: string): Promise<SafeUser | null> {
    const [rows] = await this.pool.query<UserRow[]>(
      `${this.userSelectSQL} INNER JOIN sessions s ON s.user_id = u.id WHERE s.id = ? AND s.expires_at > NOW() AND u.is_active = 1 LIMIT 1`,
      [sessionId]
    );
    return rows.length ? this.mapUser(rows[0]) : null;
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE id = ?', [sessionId]);
  }

  async findUserByEmail(email: string): Promise<(SafeUser & { passwordHash: string }) | null> {
    const [rows] = await this.pool.query<UserRow[]>(
      `${this.userSelectSQL} WHERE u.email = ? LIMIT 1`,
      [email.trim().toLowerCase()]
    );
    if (!rows.length) return null;
    return { ...this.mapUser(rows[0]), passwordHash: rows[0].password_hash };
  }

  async findUserByPhone(phone: string): Promise<(SafeUser & { passwordHash: string }) | null> {
    const digits = normalizeIndianPhoneDigits(phone);
    if (!digits) return null;
    const [rows] = await this.pool.query<UserRow[]>(
      `${this.userSelectSQL} WHERE COALESCE(u.phone_normalized, RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(u.phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10)) = ? LIMIT 1`,
      [digits]
    );
    if (!rows.length) return null;
    return { ...this.mapUser(rows[0]), passwordHash: rows[0].password_hash };
  }

  async findUserByFirebaseUid(uid: string): Promise<(SafeUser & { passwordHash: string }) | null> {
    const clean = String(uid || '').trim();
    if (!clean) return null;
    const [rows] = await this.pool.query<UserRow[]>(
      `${this.userSelectSQL} WHERE u.firebase_uid = ? LIMIT 1`,
      [clean]
    );
    if (!rows.length) return null;
    return { ...this.mapUser(rows[0]), passwordHash: rows[0].password_hash };
  }

  async logAuthEvent(input: {
    userId?: number | null;
    actorRole?: string | null;
    eventType: string;
    identifier?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    outcome: 'success' | 'failure' | 'blocked';
    reason?: string;
  }): Promise<void> {
    try {
      await this.pool.query(
        `INSERT INTO auth_audit_logs
         (user_id, actor_role, event_type, identifier_masked, ip_address, user_agent, outcome, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.userId ?? null,
          input.actorRole ?? null,
          input.eventType.slice(0, 64),
          maskIdentifier(input.identifier || '') || null,
          input.ipAddress ? String(input.ipAddress).slice(0, 64) : null,
          input.userAgent ? String(input.userAgent).slice(0, 255) : null,
          input.outcome,
          input.reason ? String(input.reason).slice(0, 255) : null,
        ]
      );
    } catch {
      // Auth audit write failure must not lock out authentication routes.
    }
  }

  async linkFirebaseIdentity(
    userId: number,
    input: {
      firebaseUid: string;
      phone?: string | null;
      phoneVerified?: boolean;
      authProvider: AuthProviderType;
    }
  ): Promise<SafeUser | null> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [uidClash] = await conn.query<RowDataPacket[]>(
        'SELECT id FROM users WHERE firebase_uid = ? AND id <> ? LIMIT 1',
        [input.firebaseUid, userId]
      );
      if (uidClash.length) {
        throw new AppError(409, 'This Firebase identity is already linked to another GharBondhu account.', 'FIREBASE_UID_CONFLICT');
      }
      let nextPhone: string | null = null;
      let nextDigits: string | null = null;
      if (input.phone) {
        const digits = normalizeIndianPhoneDigits(input.phone);
        if (digits) {
          const [phoneClash] = await conn.query<RowDataPacket[]>(
            `SELECT id FROM users
             WHERE id <> ? AND COALESCE(phone_normalized, RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10)) = ?
             LIMIT 1`,
            [userId, digits]
          );
          if (phoneClash.length) {
            throw new AppError(409, 'An account with this mobile number already exists.', 'DUPLICATE_PHONE');
          }
          nextPhone = input.phone;
          nextDigits = digits;
        }
      }
      await conn.query(
        `UPDATE users
         SET firebase_uid = ?,
             auth_provider = ?,
             phone = COALESCE(?, phone),
             phone_normalized = COALESCE(?, phone_normalized),
             phone_verified = CASE WHEN ? = 1 THEN 1 ELSE phone_verified END,
             phone_verified_at = CASE WHEN ? = 1 AND phone_verified_at IS NULL THEN NOW() ELSE phone_verified_at END
         WHERE id = ?`,
        [
          input.firebaseUid,
          input.authProvider,
          nextPhone,
          nextDigits,
          input.phoneVerified ? 1 : 0,
          input.phoneVerified ? 1 : 0,
          userId,
        ]
      );
      await conn.commit();
      return await this.getUserById(userId);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  private async attachPartnerServiceAreas(users: SafeUser[]): Promise<void> {
    const partnerIds = users.filter((u) => u.role === 'partner' && u.partnerProfile).map((u) => u.id);
    if (!partnerIds.length) return;
    const [areaRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT psa.provider_id, psa.city_id, c.name AS city_name, psa.service_area_id, sa.name AS service_area_name, psa.approval_status
       FROM provider_service_areas psa
       INNER JOIN cities c ON c.id = psa.city_id
       INNER JOIN service_areas sa ON sa.id = psa.service_area_id
       WHERE psa.provider_id IN (?)
       ORDER BY sa.name ASC`,
      [partnerIds]
    );
    if (!areaRows.length) return;
    for (const u of users) {
      if (u.role !== 'partner' || !u.partnerProfile) continue;
      u.partnerProfile.serviceAreas = areaRows
        .filter((r) => Number(r.provider_id) === u.id)
        .map((r) => ({
          cityId: Number(r.city_id),
          cityName: String(r.city_name),
          serviceAreaId: Number(r.service_area_id),
          serviceAreaName: String(r.service_area_name),
          approvalStatus: r.approval_status,
        }));
    }
  }

  async getUserById(id: number): Promise<SafeUser | null> {
    const [rows] = await this.pool.query<UserRow[]>(
      `${this.userSelectSQL} WHERE u.id = ? LIMIT 1`,
      [id]
    );
    if (!rows.length) return null;
    const user = this.mapUser(rows[0]);
    if (user.role === 'partner') {
      await this.attachPartnerServiceAreas([user]);
    }
    return user;
  }

  async createAdmin(fullName: string, email: string, phone: string, password: string): Promise<SafeUser> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [admins] = await conn.query<RowDataPacket[]>(
        "SELECT id FROM users WHERE role = 'admin' FOR UPDATE"
      );
      if (admins.length > 0) {
        throw new Error('Administrator account has already been configured.');
      }
      const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      const [res] = await conn.query<ResultSetHeader>(
        "INSERT INTO users (full_name, email, phone, password_hash, role, is_active) VALUES (?, ?, ?, ?, 'admin', 1)",
        [fullName, email.trim().toLowerCase(), phone, hash]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'ADMIN_INITIALIZED', 'user', ?, 'One-time admin setup completed.')",
        [res.insertId, res.insertId]
      );
      await conn.commit();
      return (await this.getUserById(res.insertId))!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async registerCustomer(input: {
    fullName: string;
    email?: string;
    phone: string;
    password?: string;
    city?: string;
    isNriOrOutstation?: boolean;
    firebaseUid?: string | null;
    phoneVerified?: boolean;
    authProvider?: AuthProviderType;
  }): Promise<SafeUser> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const digits = normalizeIndianPhoneDigits(input.phone);
      if (!digits) throw new AppError(400, 'Please enter a valid 10-digit mobile number.', 'INVALID_PHONE');
      const [phoneExists] = await conn.query<RowDataPacket[]>(
        "SELECT id FROM users WHERE COALESCE(phone_normalized, RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10)) = ? LIMIT 1",
        [digits]
      );
      if (phoneExists.length) throw new AppError(409, 'An account with this mobile number already exists.', 'DUPLICATE_PHONE');
      if (input.firebaseUid) {
        const [uidExists] = await conn.query<RowDataPacket[]>(
          'SELECT id FROM users WHERE firebase_uid = ? LIMIT 1',
          [input.firebaseUid]
        );
        if (uidExists.length) throw new AppError(409, 'This Firebase account is already registered.', 'FIREBASE_UID_CONFLICT');
      }
      const normalizedEmail = input.email?.trim()
        ? input.email.trim().toLowerCase()
        : `phone-${digits}@phone.gharbondhu.invalid`;
      const [exists] = await conn.query<RowDataPacket[]>('SELECT id FROM users WHERE email = ? LIMIT 1', [
        normalizedEmail,
      ]);
      if (exists.length) throw new AppError(409, 'An account with this email already exists.', 'DUPLICATE_EMAIL');
      const rawPassword = input.password || crypto.randomBytes(32).toString('hex');
      const hash = await bcrypt.hash(rawPassword, BCRYPT_ROUNDS);
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO users
         (full_name, email, firebase_uid, phone, phone_normalized, phone_verified, phone_verified_at, auth_provider, password_hash, role, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'customer', 1)`,
        [
          input.fullName,
          normalizedEmail,
          input.firebaseUid || null,
          input.phone,
          digits,
          input.phoneVerified ? 1 : 0,
          input.phoneVerified ? new Date() : null,
          input.authProvider || 'password',
          hash,
        ]
      );
      await conn.query(
        'INSERT INTO customer_profiles (user_id, city, state, is_nri_or_outstation) VALUES (?, ?, ?, ?)',
        [res.insertId, input.city || 'Dibrugarh', 'Assam', input.isNriOrOutstation ? 1 : 0]
      );
      await conn.query(
        'INSERT INTO notifications (user_id, title, message) VALUES (?, ?, ?)',
        [res.insertId, 'Welcome to GharBondhu', 'Explore verified local services or add your first property to schedule inspections and home care.']
      );
      await conn.commit();
      return (await this.getUserById(res.insertId))!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async registerPartner(input: {
    fullName: string;
    email: string;
    phone: string;
    password?: string;
    primarySkill: string;
    businessName?: string;
    experienceYears: number;
    serviceArea: string;
    cityId?: number | null;
    idProofType: string;
    idProofLast4: string;
    idProofDocUrl?: string | null;
    bio: string;
    bankAccountName?: string;
    bankAccountLast4?: string;
    ifscCode?: string;
    upiId?: string;
    workingHours?: string;
    firebaseUid?: string | null;
    phoneVerified?: boolean;
    authProvider?: AuthProviderType;
  }): Promise<SafeUser> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const digits = normalizeIndianPhoneDigits(input.phone);
      if (!digits) throw new AppError(400, 'Please enter a valid 10-digit mobile number.', 'INVALID_PHONE');
      const [phoneExists] = await conn.query<RowDataPacket[]>(
        "SELECT id FROM users WHERE COALESCE(phone_normalized, RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10)) = ? LIMIT 1",
        [digits]
      );
      if (phoneExists.length) throw new AppError(409, 'An account with this mobile number already exists.', 'DUPLICATE_PHONE');
      if (input.firebaseUid) {
        const [uidExists] = await conn.query<RowDataPacket[]>(
          'SELECT id FROM users WHERE firebase_uid = ? LIMIT 1',
          [input.firebaseUid]
        );
        if (uidExists.length) throw new AppError(409, 'This Firebase account is already registered.', 'FIREBASE_UID_CONFLICT');
      }
      const [exists] = await conn.query<RowDataPacket[]>('SELECT id FROM users WHERE email = ? LIMIT 1', [
        input.email.trim().toLowerCase(),
      ]);
      if (exists.length) throw new AppError(409, 'An account with this email already exists.', 'DUPLICATE_EMAIL');
      const rawPassword = input.password || crypto.randomBytes(32).toString('hex');
      const hash = await bcrypt.hash(rawPassword, BCRYPT_ROUNDS);
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO users
         (full_name, email, firebase_uid, phone, phone_normalized, phone_verified, phone_verified_at, auth_provider, password_hash, role, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'partner', 1)`,
        [
          input.fullName,
          input.email.trim().toLowerCase(),
          input.firebaseUid || null,
          input.phone,
          digits,
          input.phoneVerified ? 1 : 0,
          input.phoneVerified ? new Date() : null,
          input.authProvider || 'password',
          hash,
        ]
      );
      await conn.query(
        `INSERT INTO partner_profiles
         (user_id, city_id, primary_skill, business_name, experience_years, service_area, id_proof_type, id_proof_last4, id_proof_doc_url, approval_status, commission_rate, bio, bank_account_name, bank_account_last4, ifsc_code, upi_id, working_hours, needs_location_review)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 20.00, ?, ?, ?, ?, ?, ?, ?)`,
        [
          res.insertId,
          input.cityId ?? null,
          input.primarySkill,
          input.businessName || null,
          input.experienceYears,
          input.serviceArea,
          input.idProofType,
          input.idProofLast4,
          input.idProofDocUrl || null,
          input.bio,
          input.bankAccountName || input.fullName,
          input.bankAccountLast4 || '',
          (input.ifscCode || '').toUpperCase(),
          input.upiId || '',
          input.workingHours || '08:00 - 19:00',
          input.cityId ? 0 : 1,
        ]
      );
      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [res.insertId, input.cityId ?? null, 'Application Under Review', 'Your partner application is pending admin verification.']
      );
      await conn.commit();
      return (await this.getUserById(res.insertId))!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async updateProfile(user: SafeUser, patch: Record<string, unknown>): Promise<SafeUser | null> {
    if (patch.fullName || patch.phone) {
      await this.pool.query('UPDATE users SET full_name = COALESCE(?, full_name), phone = COALESCE(?, phone) WHERE id = ?', [
        patch.fullName || null,
        patch.phone || null,
        user.id,
      ]);
    }
    if (user.role === 'customer') {
      await this.pool.query(
        `UPDATE customer_profiles SET
           address_line = COALESCE(?, address_line),
           city = COALESCE(?, city),
           pincode = COALESCE(?, pincode),
           alternate_phone = COALESCE(?, alternate_phone),
           is_nri_or_outstation = COALESCE(?, is_nri_or_outstation),
           emergency_contact = COALESCE(?, emergency_contact)
         WHERE user_id = ?`,
        [
          patch.addressLine ?? null,
          patch.city ?? null,
          patch.pincode ?? null,
          patch.alternatePhone ?? null,
          patch.isNriOrOutstation === undefined ? null : patch.isNriOrOutstation ? 1 : 0,
          patch.emergencyContact ?? null,
          user.id,
        ]
      );
    }
    if (user.role === 'partner') {
      await this.pool.query(
        `UPDATE partner_profiles SET
           primary_skill = COALESCE(?, primary_skill),
           business_name = COALESCE(?, business_name),
           experience_years = COALESCE(?, experience_years),
           service_area = COALESCE(?, service_area),
           bio = COALESCE(?, bio),
           profile_photo_url = COALESCE(?, profile_photo_url),
           id_proof_doc_url = COALESCE(?, id_proof_doc_url),
           bank_account_name = COALESCE(?, bank_account_name),
           bank_account_last4 = COALESCE(?, bank_account_last4),
           ifsc_code = COALESCE(?, ifsc_code),
           upi_id = COALESCE(?, upi_id),
           working_hours = COALESCE(?, working_hours),
           availability_status = COALESCE(?, availability_status)
         WHERE user_id = ?`,
        [
          patch.primarySkill ?? null,
          patch.businessName ?? null,
          patch.experienceYears ?? null,
          patch.serviceArea ?? null,
          patch.bio ?? null,
          patch.profilePhotoUrl ?? null,
          patch.idProofDocUrl ?? null,
          patch.bankAccountName ?? null,
          patch.bankAccountLast4 ?? null,
          typeof patch.ifscCode === 'string' ? patch.ifscCode.toUpperCase() : null,
          patch.upiId ?? null,
          patch.workingHours ?? null,
          patch.availabilityStatus ?? null,
          user.id,
        ]
      );
    }
    return this.getUserById(user.id);
  }

  async listUsersByRole(role: UserRole, scopedCityId?: number | null): Promise<SafeUser[]> {
    const isScoped = scopedCityId !== null && scopedCityId !== undefined;
    const clauses: string[] = ['u.role = ?'];
    const params: unknown[] = [role];
    if (isScoped && role === 'partner') {
      clauses.push('pp.city_id = ?');
      params.push(scopedCityId);
    } else if (isScoped && role === 'customer') {
      clauses.push(
        '(EXISTS (SELECT 1 FROM properties p WHERE p.customer_id = u.id AND p.city_id = ?) OR EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id = u.id AND b.city_id = ?))'
      );
      params.push(scopedCityId, scopedCityId);
    }
    const [rows] = await this.pool.query<UserRow[]>(
      `${this.userSelectSQL} WHERE ${clauses.join(' AND ')} ORDER BY u.created_at DESC`,
      params
    );
    const users = rows.map((r) => this.mapUser(r));
    if (role === 'partner') {
      await this.attachPartnerServiceAreas(users);
    }
    return users;
  }

  async updatePartnerApproval(
    admin: SafeUser,
    partnerId: number,
    status: PartnerApprovalStatus,
    commissionRate?: number,
    approvedAreaIds?: number[],
    assignCityId?: number | null,
    remarks?: string
  ): Promise<SafeUser | null> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [pRows] = await conn.query<RowDataPacket[]>(
        `SELECT u.id, u.full_name, pp.city_id, pp.approval_status, c.name AS city_name
         FROM users u
         INNER JOIN partner_profiles pp ON pp.user_id = u.id
         LEFT JOIN cities c ON c.id = pp.city_id
         WHERE u.id = ? AND u.role = 'partner'
         LIMIT 1
         FOR UPDATE`,
        [partnerId]
      );
      if (!pRows.length) {
        await conn.rollback();
        return null;
      }
      const partner = pRows[0];
      const previousStatus = String(partner.approval_status || 'pending');
      let targetCityId: number | null = partner.city_id !== null && partner.city_id !== undefined ? Number(partner.city_id) : null;
      let targetCityName: string | null = partner.city_name || null;

      if (admin.role === 'city_admin') {
        if (!admin.cityAdminProfile?.permissions.canApproveProviders) {
          throw new Error('Forbidden: You do not have permission to approve service providers.');
        }
        const assignedCityId = admin.cityAdminProfile.cityId ?? -1;
        if (targetCityId === null || targetCityId !== assignedCityId) {
          throw new Error('Forbidden: You can only manage providers assigned to your city.');
        }
        if (assignCityId !== undefined && assignCityId !== null && Number(assignCityId) !== assignedCityId) {
          throw new Error('Forbidden: Only Super Admin can reassign a provider city.');
        }
      } else if (admin.role !== 'admin') {
        throw new Error('Forbidden');
      }

      let cityReassigned = false;
      if (admin.role === 'admin' && assignCityId !== undefined && assignCityId !== null) {
        const [cityRows] = await conn.query<RowDataPacket[]>(
          'SELECT id, name FROM cities WHERE id = ? LIMIT 1',
          [assignCityId]
        );
        if (!cityRows.length) throw new Error('Selected city not found.');
        targetCityId = Number(cityRows[0].id);
        targetCityName = String(cityRows[0].name);
        cityReassigned = true;
      }

      const uniqueAreaIds = approvedAreaIds ? Array.from(new Set(approvedAreaIds)) : undefined;
      let validAreaNames: string[] = [];
      if (uniqueAreaIds && uniqueAreaIds.length > 0) {
        if (!targetCityId) {
          throw new Error('Assign a city to this provider before approving service areas.');
        }
        const [areaRows] = await conn.query<RowDataPacket[]>(
          'SELECT id, name FROM service_areas WHERE id IN (?) AND city_id = ?',
          [uniqueAreaIds, targetCityId]
        );
        if (areaRows.length !== uniqueAreaIds.length) {
          throw new Error('One or more selected service areas do not belong to the provider city.');
        }
        validAreaNames = areaRows.map((a) => String(a.name));
      }

      const cleanRemarks = remarks !== undefined ? remarks.trim().slice(0, 360) : null;
      const effectiveCommissionRate = admin.role === 'admin' ? (commissionRate ?? null) : null;
      await conn.query(
        `UPDATE partner_profiles SET
           city_id = COALESCE(?, city_id),
           needs_location_review = IF(?, 0, needs_location_review),
           approval_status = ?,
           status_remarks = COALESCE(?, status_remarks),
           verified_at = IF(? = 'approved', NOW(), verified_at),
           verified_by = IF(? = 'approved', ?, verified_by),
           commission_rate = COALESCE(?, commission_rate),
           service_area = COALESCE(?, service_area)
         WHERE user_id = ?`,
        [
          cityReassigned ? targetCityId : null,
          cityReassigned ? 1 : 0,
          status,
          cleanRemarks,
          status,
          status,
          admin.id,
          effectiveCommissionRate,
          validAreaNames.length > 0 ? validAreaNames.join(', ').slice(0, 180) : null,
          partnerId,
        ]
      );

      await conn.query(
        'INSERT INTO provider_approval_history (provider_id, previous_status, new_status, changed_by, remarks) VALUES (?, ?, ?, ?, ?)',
        [partnerId, previousStatus, status, admin.id, cleanRemarks]
      );

      if (status === 'approved' && targetCityId) {
        if (uniqueAreaIds !== undefined) {
          for (const areaId of uniqueAreaIds) {
            await conn.query(
              `INSERT INTO provider_service_areas (provider_id, city_id, service_area_id, approval_status)
               VALUES (?, ?, ?, 'approved')
               ON DUPLICATE KEY UPDATE city_id = VALUES(city_id), approval_status = 'approved'`,
              [partnerId, targetCityId, areaId]
            );
          }
        } else {
          const [existingAreas] = await conn.query<RowDataPacket[]>(
            'SELECT id FROM provider_service_areas WHERE provider_id = ? AND city_id = ?',
            [partnerId, targetCityId]
          );
          if (existingAreas.length > 0) {
            await conn.query(
              "UPDATE provider_service_areas SET approval_status = 'approved' WHERE provider_id = ? AND city_id = ?",
              [partnerId, targetCityId]
            );
          } else {
            const [defaultAreas] = await conn.query<RowDataPacket[]>(
              'SELECT id FROM service_areas WHERE city_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1',
              [targetCityId]
            );
            if (defaultAreas.length > 0) {
              await conn.query(
                `INSERT INTO provider_service_areas (provider_id, city_id, service_area_id, approval_status)
                 VALUES (?, ?, ?, 'approved')
                 ON DUPLICATE KEY UPDATE city_id = VALUES(city_id), approval_status = 'approved'`,
                [partnerId, targetCityId, Number(defaultAreas[0].id)]
              );
            }
          }
        }
      }

      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          partnerId,
          targetCityId,
          `Account ${status.charAt(0).toUpperCase() + status.slice(1)}`.slice(0, 140),
          (status === 'approved'
            ? `Your GharBondhu provider profile is verified for ${targetCityName || 'your city'}. You can now accept assigned jobs.`
            : `Your partner status was updated to ${status}.${cleanRemarks ? ` Remarks: ${cleanRemarks}` : ''}`
          ).slice(0, 360),
        ]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'PARTNER_STATUS_UPDATED', 'partner', ?, ?)",
        [
          admin.id,
          partnerId,
          `${partner.full_name} → ${status}${targetCityName ? ` (${targetCityName})` : ''}${cleanRemarks ? ` — ${cleanRemarks}` : ''}`.slice(0, 360),
        ]
      );
      await conn.commit();
      return this.getUserById(partnerId);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async addNotification(userId: number, title: string, message: string, cityId?: number | null): Promise<void> {
    await this.pool.query('INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)', [
      userId,
      cityId ?? null,
      title.slice(0, 140),
      message.slice(0, 360),
    ]);
  }

  async listNotifications(userId: number): Promise<NotificationRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [userId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      userId: Number(r.user_id),
      title: r.title,
      message: r.message,
      isRead: Boolean(r.is_read),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async markNotificationRead(userId: number, id?: number): Promise<void> {
    if (id) {
      await this.pool.query('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [id, userId]);
    } else {
      await this.pool.query('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [userId]);
    }
  }

  async addLog(
    adminId: number,
    _adminName: string,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string
  ): Promise<void> {
    await this.pool.query(
      'INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)',
      [adminId, action.slice(0, 120), entityType.slice(0, 60), entityId, details.slice(0, 360)]
    );
  }

  async listLogs(scopedAdminId?: number | null): Promise<AdminActivityLogRecord[]> {
    const isScoped = scopedAdminId !== null && scopedAdminId !== undefined;
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT l.*, u.full_name AS admin_name FROM admin_activity_logs l
       INNER JOIN users u ON u.id = l.admin_id
       ${isScoped ? 'WHERE l.admin_id = ?' : ''}
       ORDER BY l.created_at DESC LIMIT 100`,
      isScoped ? [scopedAdminId] : []
    );
    return rows.map((r) => ({
      id: Number(r.id),
      adminId: Number(r.admin_id),
      adminName: r.admin_name,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id ? Number(r.entity_id) : null,
      details: r.details || '',
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async listServices(includeInactive = false): Promise<ServiceRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      includeInactive
        ? 'SELECT * FROM services ORDER BY sort_order ASC, id ASC'
        : 'SELECT * FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
    );
    return rows.map((r) => ({
      id: Number(r.id),
      slug: r.slug,
      name: r.name,
      category: r.category,
      summary: r.summary,
      description: r.description,
      basePrice: Number(r.base_price),
      priceUnit: r.price_unit,
      pricingType: (r.pricing_type || 'fixed') as PricingType,
      durationLabel: r.duration_label,
      isActive: Boolean(r.is_active),
      sortOrder: Number(r.sort_order),
      imageUrl: r.image_url || null,
    }));
  }

  async upsertService(admin: SafeUser, id: number | null, data: Omit<ServiceRecord, 'id'>): Promise<ServiceRecord> {
    if (id) {
      await this.pool.query(
        `UPDATE services SET slug=?, name=?, category=?, summary=?, description=?, base_price=?, price_unit=?, duration_label=?, is_active=?, sort_order=?, image_url=?
         WHERE id=?`,
        [data.slug, data.name, data.category, data.summary, data.description, data.basePrice, data.priceUnit, data.durationLabel, data.isActive ? 1 : 0, data.sortOrder, data.imageUrl, id]
      );
      await this.addLog(admin.id, admin.fullName, 'SERVICE_UPDATED', 'service', id, `${data.name} (₹${data.basePrice})`);
      return { id, ...data };
    }
    const [res] = await this.pool.query<ResultSetHeader>(
      `INSERT INTO services (slug, name, category, summary, description, base_price, price_unit, duration_label, is_active, sort_order, image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.slug, data.name, data.category, data.summary, data.description, data.basePrice, data.priceUnit, data.durationLabel, data.isActive ? 1 : 0, data.sortOrder, data.imageUrl]
    );
    await this.addLog(admin.id, admin.fullName, 'SERVICE_CREATED', 'service', res.insertId, `${data.name} (₹${data.basePrice})`);
    return { id: res.insertId, ...data };
  }

  async disableService(admin: SafeUser, id: number): Promise<boolean> {
    const [res] = await this.pool.query<ResultSetHeader>(
      'UPDATE services SET is_active = 0 WHERE id = ?',
      [id]
    );
    if (res.affectedRows === 0) return false;
    await this.addLog(admin.id, admin.fullName, 'SERVICE_DISABLED', 'service', id, `Disabled service #${id}`);
    return true;
  }

  async listPlans(): Promise<SubscriptionPlanRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM subscription_plans ORDER BY id ASC');
    return rows.map((r) => ({
      id: Number(r.id),
      slug: r.slug,
      name: r.name,
      tagline: r.tagline,
      priceMin: Number(r.price_min),
      priceMax: Number(r.price_max),
      defaultMonthlyPrice: Number(r.default_monthly_price),
      features: typeof r.features_json === 'string' ? JSON.parse(r.features_json) : (r.features_json || []),
      isActive: Boolean(r.is_active),
    }));
  }

  async updatePlan(admin: SafeUser, id: number, data: Partial<SubscriptionPlanRecord>): Promise<SubscriptionPlanRecord | null> {
    await this.pool.query(
      `UPDATE subscription_plans SET
         name = COALESCE(?, name),
         tagline = COALESCE(?, tagline),
         price_min = COALESCE(?, price_min),
         price_max = COALESCE(?, price_max),
         default_monthly_price = COALESCE(?, default_monthly_price),
         features_json = COALESCE(?, features_json),
         is_active = COALESCE(?, is_active)
       WHERE id = ?`,
      [
        data.name ?? null,
        data.tagline ?? null,
        data.priceMin ?? null,
        data.priceMax ?? null,
        data.defaultMonthlyPrice ?? null,
        data.features ? JSON.stringify(data.features) : null,
        data.isActive === undefined ? null : data.isActive ? 1 : 0,
        id,
      ]
    );
    await this.addLog(admin.id, admin.fullName, 'PLAN_UPDATED', 'subscription_plan', id, `Updated plan #${id}`);
    const plans = await this.listPlans();
    return plans.find((p) => p.id === id) || null;
  }

  async listProperties(customerId?: number, scopedCityId?: number | null): Promise<PropertyRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (customerId) {
      clauses.push('p.customer_id = ?');
      params.push(customerId);
    }
    if (scopedCityId !== null && scopedCityId !== undefined) {
      clauses.push('p.city_id = ?');
      params.push(scopedCityId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT p.*, u.full_name AS customer_name, sa.name AS service_area_name
       FROM properties p
       INNER JOIN users u ON u.id = p.customer_id
       LEFT JOIN service_areas sa ON sa.id = p.service_area_id
       ${where}
       ORDER BY p.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      customerId: Number(r.customer_id),
      customerName: r.customer_name,
      label: r.label,
      propertyType: r.property_type,
      areaSqft: Number(r.area_sqft),
      bedrooms: Number(r.bedrooms),
      occupancyStatus: r.occupancy_status,
      addressLine: r.address_line,
      locality: r.locality,
      city: r.city,
      cityId: r.city_id ? Number(r.city_id) : null,
      serviceAreaId: r.service_area_id ? Number(r.service_area_id) : null,
      serviceAreaName: r.service_area_name || null,
      pincode: r.pincode,
      notes: r.notes || '',
      photoUrl: r.photo_url || null,
      needsLocationReview: Boolean(r.needs_location_review),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async createProperty(
    customer: SafeUser,
    input: Omit<PropertyRecord, 'id' | 'customerId' | 'customerName' | 'createdAt'>
  ): Promise<PropertyRecord> {
    const [res] = await this.pool.query<ResultSetHeader>(
      `INSERT INTO properties (customer_id, label, property_type, area_sqft, bedrooms, occupancy_status, address_line, locality, city, city_id, service_area_id, pincode, notes, photo_url, needs_location_review)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        customer.id,
        input.label,
        input.propertyType,
        input.areaSqft,
        input.bedrooms,
        input.occupancyStatus,
        input.addressLine,
        input.locality,
        input.city,
        input.cityId ?? null,
        input.serviceAreaId ?? null,
        input.pincode,
        input.notes,
        input.photoUrl,
        input.cityId ? 0 : 1,
      ]
    );
    return {
      id: res.insertId,
      customerId: customer.id,
      customerName: customer.fullName,
      ...input,
      cityId: input.cityId ?? null,
      serviceAreaId: input.serviceAreaId ?? null,
      needsLocationReview: !input.cityId,
      createdAt: new Date().toISOString(),
    };
  }

  async updateProperty(
    customer: SafeUser,
    propertyId: number,
    input: Partial<Omit<PropertyRecord, 'id' | 'customerId' | 'customerName' | 'createdAt'>>
  ): Promise<PropertyRecord | null> {
    const [res] = await this.pool.query<ResultSetHeader>(
      `UPDATE properties SET
         label = COALESCE(?, label),
         property_type = COALESCE(?, property_type),
         area_sqft = COALESCE(?, area_sqft),
         bedrooms = COALESCE(?, bedrooms),
         occupancy_status = COALESCE(?, occupancy_status),
         address_line = COALESCE(?, address_line),
         locality = COALESCE(?, locality),
         city = COALESCE(?, city),
         city_id = COALESCE(?, city_id),
         service_area_id = COALESCE(?, service_area_id),
         pincode = COALESCE(?, pincode),
         notes = COALESCE(?, notes),
         photo_url = COALESCE(?, photo_url)
       WHERE id = ? AND customer_id = ?`,
      [
        input.label ?? null,
        input.propertyType ?? null,
        input.areaSqft ?? null,
        input.bedrooms ?? null,
        input.occupancyStatus ?? null,
        input.addressLine ?? null,
        input.locality ?? null,
        input.city ?? null,
        input.cityId ?? null,
        input.serviceAreaId ?? null,
        input.pincode ?? null,
        input.notes ?? null,
        input.photoUrl ?? null,
        propertyId,
        customer.id,
      ]
    );
    if (res.affectedRows === 0) return null;
    const list = await this.listProperties(customer.id);
    return list.find((p) => p.id === propertyId) || null;
  }

  async deleteProperty(customer: SafeUser, propertyId: number): Promise<boolean> {
    const [res] = await this.pool.query<ResultSetHeader>(
      'DELETE FROM properties WHERE id = ? AND customer_id = ?',
      [propertyId, customer.id]
    );
    return res.affectedRows > 0;
  }

  async listBookings(filter: {
    customerId?: number;
    partnerId?: number;
    cityId?: number | null;
    bookingId?: number;
  }): Promise<BookingRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter.customerId) {
      clauses.push('b.customer_id = ?');
      params.push(filter.customerId);
    }
    if (filter.partnerId) {
      clauses.push('b.assigned_partner_id = ?');
      params.push(filter.partnerId);
    }
    if (filter.cityId !== null && filter.cityId !== undefined) {
      clauses.push('b.city_id = ?');
      params.push(filter.cityId);
    }
    if (filter.bookingId) {
      clauses.push('b.id = ?');
      params.push(filter.bookingId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT b.*, cu.full_name AS customer_name, cu.phone AS customer_phone,
              pu.full_name AS partner_name,
              p.label AS property_label, p.address_line AS property_address, p.locality AS property_locality,
              c.name AS city_name, sa.name AS service_area_name,
              s.name AS service_name, s.category AS service_category, s.pricing_type AS service_pricing_type
       FROM bookings b
       INNER JOIN users cu ON cu.id = b.customer_id
       INNER JOIN properties p ON p.id = b.property_id
       INNER JOIN services s ON s.id = b.service_id
       LEFT JOIN cities c ON c.id = b.city_id
       LEFT JOIN service_areas sa ON sa.id = b.service_area_id
       LEFT JOIN users pu ON pu.id = b.assigned_partner_id
       ${where}
       ORDER BY b.created_at DESC`,
      params
    );
    if (!rows.length) return [];
    const ids = rows.map((r) => Number(r.id));
    const [histRows, revRows, assignRows, mediaRows, corrRows, estRows, estItemRows, estHistRows, otpRows] = await Promise.all([
      this.pool.query<RowDataPacket[]>(
        `SELECT h.*, u.full_name AS changed_by_name, u.role AS changed_by_role
         FROM booking_status_history h INNER JOIN users u ON u.id = h.changed_by
         WHERE h.booking_id IN (?) ORDER BY h.changed_at ASC`,
        [ids]
      ).then(([r]) => r),
      this.pool.query<RowDataPacket[]>('SELECT * FROM reviews WHERE booking_id IN (?)', [ids]).then(([r]) => r),
      this.pool.query<RowDataPacket[]>(
        `SELECT a.*, pu.full_name AS partner_name, au.full_name AS assigned_by_name
         FROM booking_assignments a
         INNER JOIN users pu ON pu.id = a.partner_id
         INNER JOIN users au ON au.id = a.assigned_by
         WHERE a.booking_id IN (?) ORDER BY a.assigned_at ASC`,
        [ids]
      ).then(([r]) => r),
      this.pool.query<RowDataPacket[]>(
        `SELECT m.*, u.full_name AS uploaded_by_name
         FROM booking_media m
         INNER JOIN users u ON u.id = m.uploaded_by
         WHERE m.booking_id IN (?) ORDER BY m.uploaded_at ASC`,
        [ids]
      ).then(([r]) => r),
      this.pool.query<RowDataPacket[]>(
        `SELECT bc.*, u.full_name AS admin_name
         FROM booking_corrections bc
         INNER JOIN users u ON u.id = bc.admin_id
         WHERE bc.booking_id IN (?) ORDER BY bc.created_at DESC`,
        [ids]
      ).then(([r]) => r),
      this.pool.query<RowDataPacket[]>(
        `SELECT be.*, su.full_name AS submitted_by_name, ru.full_name AS responded_by_name
         FROM booking_estimates be
         LEFT JOIN users su ON su.id = be.submitted_by
         LEFT JOIN users ru ON ru.id = be.responded_by
         WHERE be.booking_id IN (?) ORDER BY be.revision_number ASC`,
        [ids]
      ).then(([r]) => r),
      this.pool.query<RowDataPacket[]>(
        `SELECT bei.*, be.booking_id
         FROM booking_estimate_items bei
         INNER JOIN booking_estimates be ON be.id = bei.estimate_id
         WHERE be.booking_id IN (?) ORDER BY bei.id ASC`,
        [ids]
      ).then(([r]) => r),
      this.pool.query<RowDataPacket[]>(
        `SELECT beh.*
         FROM booking_estimate_history beh
         WHERE beh.booking_id IN (?) ORDER BY beh.created_at DESC`,
        [ids]
      ).then(([r]) => r),
      this.pool.query<RowDataPacket[]>(
        `SELECT id, booking_id, delivery_channel, status, attempts_used, max_attempts, expires_at, locked_until, requested_at, verified_at
         FROM booking_completion_otps
         WHERE booking_id IN (?)
         ORDER BY id DESC`,
        [ids]
      ).then(([r]) => r).catch(() => [] as RowDataPacket[]),
    ]);
    return rows.map((r) => {
      const id = Number(r.id);
      const rev = revRows.find((x) => Number(x.booking_id) === id);
      const otpRow = otpRows.find((o) => Number(o.booking_id) === id);
      const otpSummary: BookingCompletionOtpSummary | null = otpRow
        ? {
            status:
              otpRow.status === 'active' && Date.now() >= new Date(otpRow.expires_at).getTime()
                ? 'expired'
                : (otpRow.status as CompletionOtpStatus),
            deliveryChannel: 'in_app',
            expiresAt: otpRow.expires_at ? new Date(otpRow.expires_at).toISOString() : null,
            attemptsUsed: Number(otpRow.attempts_used || 0),
            maxAttempts: Number(otpRow.max_attempts || OTP_CONFIG.maxAttempts),
            requestedAt: otpRow.requested_at ? new Date(otpRow.requested_at).toISOString() : null,
            verifiedAt: otpRow.verified_at ? new Date(otpRow.verified_at).toISOString() : null,
            lockedUntil: otpRow.locked_until ? new Date(otpRow.locked_until).toISOString() : null,
          }
        : null;
      const estimates: BookingEstimateRecord[] = estRows
        .filter((e) => Number(e.booking_id) === id)
        .map((e) => ({
          id: Number(e.id),
          bookingId: id,
          revisionNumber: Number(e.revision_number),
          submittedBy: Number(e.submitted_by),
          submittedByName: e.submitted_by_name || undefined,
          baseServiceAmount: Number(e.base_service_amount),
          additionalLabourAmount: Number(e.additional_labour_amount),
          additionalServiceAmount: Number(e.additional_service_amount),
          partsAmount: Number(e.parts_amount),
          materialsAmount: Number(e.materials_amount),
          proposedTotal: Number(e.proposed_total),
          status: e.status,
          inspectionSummary: String(e.inspection_summary || ''),
          providerNotes: String(e.provider_notes || ''),
          originalScopeSafe:
            e.original_scope_safe === null || e.original_scope_safe === undefined
              ? null
              : Boolean(Number(e.original_scope_safe)),
          customerComment: String(e.customer_comment || ''),
          respondedBy: e.responded_by ? Number(e.responded_by) : null,
          respondedByName: e.responded_by_name || null,
          respondedAt: e.responded_at ? new Date(e.responded_at).toISOString() : null,
          createdAt: new Date(e.created_at).toISOString(),
          updatedAt: new Date(e.updated_at).toISOString(),
          items: estItemRows
            .filter((it) => Number(it.estimate_id) === Number(e.id))
            .map((it): BookingEstimateItem => ({
              id: Number(it.id),
              estimateId: Number(it.estimate_id),
              chargeType: it.charge_type,
              description: String(it.description),
              quantity: Number(it.quantity),
              unitPrice: Number(it.unit_price),
              totalAmount: Number(it.total_amount),
              reason: String(it.reason || ''),
              isUnavailable: Boolean(Number(it.is_unavailable)),
              isUnused: Boolean(Number(it.is_unused)),
              createdAt: new Date(it.created_at).toISOString(),
            })),
        }));
      const estimateHistory: BookingEstimateHistoryEntry[] = estHistRows
        .filter((h) => Number(h.booking_id) === id)
        .map((h) => ({
          id: Number(h.id),
          bookingId: id,
          estimateId: h.estimate_id ? Number(h.estimate_id) : null,
          actorId: Number(h.actor_id),
          actorName: String(h.actor_name),
          actorRole: String(h.actor_role),
          action: String(h.action),
          comment: String(h.comment || ''),
          snapshot: h.snapshot_json
            ? typeof h.snapshot_json === 'string'
              ? JSON.parse(h.snapshot_json)
              : h.snapshot_json
            : null,
          createdAt: new Date(h.created_at).toISOString(),
        }));

      return {
        id,
        bookingCode: r.booking_code,
        customerId: Number(r.customer_id),
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        propertyId: Number(r.property_id),
        propertyLabel: r.property_label,
        propertyAddress: r.property_address,
        propertyLocality: r.property_locality,
        cityId: r.city_id ? Number(r.city_id) : null,
        cityName: r.city_name || null,
        serviceAreaId: r.service_area_id ? Number(r.service_area_id) : null,
        serviceAreaName: r.service_area_name || null,
        serviceId: Number(r.service_id),
        serviceName: r.service_name,
        serviceCategory: r.service_category,
        assignedPartnerId: r.assigned_partner_id ? Number(r.assigned_partner_id) : null,
        assignedPartnerName: r.partner_name || null,
        preferredDate: typeof r.preferred_date === 'string' ? r.preferred_date.slice(0, 10) : formatDateOnly(new Date(r.preferred_date)),
        preferredSlot: r.preferred_slot,
        status: r.status as BookingStatus,
        quotedAmount: Number(r.quoted_amount),
        baseAmount: r.base_amount !== null && r.base_amount !== undefined ? Number(r.base_amount) : Number(r.quoted_amount),
        approvedAdditionalAmount: Number(r.approved_additional_amount || 0),
        pricingType: (r.pricing_type || r.service_pricing_type || 'fixed') as PricingType,
        needsLocationReview: Boolean(r.needs_location_review),
        customerNotes: r.customer_notes || '',
        problemDescription: r.problem_description || '',
        partsExpectation: (r.parts_expectation || 'unsure') as PartsExpectation,
        knownPartName: r.known_part_name || null,
        requirementPhotoUrl: r.requirement_photo_url || null,
        providerPrepStatus: (r.provider_prep_status || 'inspection_required') as ProviderPrepStatus,
        providerPrepNotes: r.provider_prep_notes || '',
        providerPrepUpdatedAt: r.provider_prep_updated_at ? new Date(r.provider_prep_updated_at).toISOString() : null,
        activeEstimateStatus: r.active_estimate_status || 'none',
        originalScopeSafe:
          r.original_scope_safe === null || r.original_scope_safe === undefined
            ? null
            : Boolean(Number(r.original_scope_safe)),
        unresolvedReason: r.unresolved_reason || null,
        completionNotes: r.completion_notes || '',
        beforePhotoUrl: r.before_photo_url || null,
        afterPhotoUrl: r.after_photo_url || null,
        completionOtp: otpSummary,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
        history: histRows
          .filter((h) => Number(h.booking_id) === id)
          .map((h) => ({
            id: Number(h.id),
            bookingId: id,
            fromStatus: h.from_status || null,
            toStatus: h.to_status,
            changedByName: h.changed_by_name,
            changedByRole: h.changed_by_role,
            note: h.note || '',
            changedAt: new Date(h.changed_at).toISOString(),
          })),
        assignments: assignRows
          .filter((a) => Number(a.booking_id) === id)
          .map((a): BookingAssignmentEntry => ({
            id: Number(a.id),
            bookingId: id,
            partnerId: Number(a.partner_id),
            partnerName: String(a.partner_name),
            assignedByName: String(a.assigned_by_name),
            assignmentStatus: a.assignment_status,
            rejectionReason: a.rejection_reason || null,
            assignedAt: new Date(a.assigned_at).toISOString(),
            respondedAt: a.responded_at ? new Date(a.responded_at).toISOString() : null,
          })),
        media: mediaRows
          .filter((m) => Number(m.booking_id) === id)
          .map((m): BookingMediaEntry => ({
            id: Number(m.id),
            bookingId: id,
            mediaType: m.media_type,
            photoUrl: String(m.photo_url),
            uploadedBy: Number(m.uploaded_by),
            uploadedByName: String(m.uploaded_by_name),
            notes: m.notes || '',
            uploadedAt: new Date(m.uploaded_at).toISOString(),
          })),
        corrections: corrRows
          .filter((c) => Number(c.booking_id) === id)
          .map((c): BookingCorrectionEntry => ({
            id: Number(c.id),
            bookingId: id,
            adminId: Number(c.admin_id),
            adminName: String(c.admin_name),
            correctionType: c.correction_type,
            previousSnapshot: JSON.parse(String(c.previous_snapshot_json || '{}')),
            newSnapshot: JSON.parse(String(c.new_snapshot_json || '{}')),
            reason: String(c.reason || ''),
            createdAt: new Date(c.created_at).toISOString(),
          })),
        estimates,
        estimateHistory,
        review: rev
          ? {
              rating: Number(rev.rating),
              comment: rev.comment || '',
              moderationStatus: (rev.moderation_status || 'approved') as ReviewModerationStatus,
              createdAt: new Date(rev.created_at).toISOString(),
            }
          : null,
      };
    });
  }

  async createBooking(
    customer: SafeUser,
    input: {
      propertyId: number;
      serviceId: number;
      preferredDate: string;
      preferredSlot: string;
      customerNotes: string;
      preferredProviderId?: number | null;
      problemDescription?: string;
      partsExpectation?: PartsExpectation;
      knownPartName?: string | null;
      requirementPhotoUrl?: string | null;
    }
  ): Promise<BookingRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [props] = await conn.query<RowDataPacket[]>(
        'SELECT id, label, city_id, service_area_id FROM properties WHERE id = ? AND customer_id = ? LIMIT 1',
        [input.propertyId, customer.id]
      );
      if (!props.length) throw new Error('Selected property not found.');
      const prop = props[0];
      const [svcs] = await conn.query<RowDataPacket[]>(
        'SELECT id, name, base_price, pricing_type FROM services WHERE id = ? AND is_active = 1 LIMIT 1',
        [input.serviceId]
      );
      if (!svcs.length) throw new Error('Selected service is unavailable.');
      let amount = Number(svcs[0].base_price);
      let pricingType: PricingType = (svcs[0].pricing_type || 'fixed') as PricingType;
      if (prop.city_id) {
        const [cpRows] = await conn.query<RowDataPacket[]>(
          'SELECT is_available, starting_price, pricing_type FROM city_service_pricing WHERE city_id = ? AND service_id = ? LIMIT 1',
          [prop.city_id, input.serviceId]
        );
        if (cpRows.length) {
          if (!Boolean(Number(cpRows[0].is_available))) {
            throw new Error('This service is not currently available in the selected city.');
          }
          amount = Number(cpRows[0].starting_price);
          pricingType = (cpRows[0].pricing_type || pricingType) as PricingType;
        } else {
          const [csRows] = await conn.query<RowDataPacket[]>(
            'SELECT is_available FROM city_services WHERE city_id = ? AND service_id = ? LIMIT 1',
            [prop.city_id, input.serviceId]
          );
          if (csRows.length && !Boolean(Number(csRows[0].is_available))) {
            throw new Error('This service is not currently available in the selected city.');
          }
        }
      }
      const code = `GB-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      let preferredProviderNote = '';
      if (input.preferredProviderId) {
        const [provRows] = await conn.query<RowDataPacket[]>(
          `SELECT u.full_name, pp.city_id FROM users u INNER JOIN partner_profiles pp ON pp.user_id = u.id
           WHERE u.id = ? AND u.role = 'partner' AND pp.approval_status = 'approved' LIMIT 1 FOR UPDATE`,
          [input.preferredProviderId]
        );
        if (!provRows.length) throw new Error('Preferred provider is unavailable.');
        if (prop.city_id && provRows[0].city_id && Number(provRows[0].city_id) !== Number(prop.city_id)) {
          throw new Error('Selected provider does not operate in the property city.');
        }
        const [conflictRows] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM bookings
           WHERE assigned_partner_id = ? AND preferred_date = ? AND preferred_slot = ?
             AND status NOT IN ('Cancelled', 'Rejected', 'Completed')
           LIMIT 1 FOR UPDATE`,
          [input.preferredProviderId, input.preferredDate, input.preferredSlot]
        );
        if (conflictRows.length) {
          throw new AppError(
            409,
            `Selected time slot (${input.preferredSlot}) on ${input.preferredDate} is already booked for this provider.`,
            'SLOT_CONFLICT'
          );
        }
        preferredProviderNote = ` (Preferred: ${provRows[0].full_name})`;
      }
      const partsExpectation: PartsExpectation = input.partsExpectation || 'unsure';
      const initialPrep: ProviderPrepStatus =
        partsExpectation === 'no'
          ? 'no_parts_expected'
          : partsExpectation === 'yes'
            ? 'parts_may_be_required'
            : 'inspection_required';
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO bookings (booking_code, customer_id, property_id, city_id, service_area_id, service_id, preferred_date, preferred_slot, status, quoted_amount, base_amount, approved_additional_amount, pricing_type, customer_notes, problem_description, parts_expectation, known_part_name, requirement_photo_url, provider_prep_status, active_estimate_status, needs_location_review)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'none', ?)`,
        [
          code,
          customer.id,
          input.propertyId,
          prop.city_id ?? null,
          prop.service_area_id ?? null,
          input.serviceId,
          input.preferredDate,
          input.preferredSlot,
          amount,
          amount,
          pricingType,
          `${input.customerNotes}${preferredProviderNote}`.trim(),
          String(input.problemDescription || '').trim() || null,
          partsExpectation,
          input.knownPartName ? String(input.knownPartName).trim().slice(0, 200) : null,
          input.requirementPhotoUrl ? String(input.requirementPhotoUrl).trim().slice(0, 500) : null,
          initialPrep,
          prop.city_id ? 0 : 1,
        ]
      );
      await conn.query(
        "INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, note) VALUES (?, NULL, 'Pending', ?, 'Booking submitted by customer')",
        [res.insertId, customer.id]
      );
      const invNum = `INV-${new Date().getFullYear()}-${String(res.insertId).padStart(4, '0')}`;
      await conn.query(
        `INSERT INTO invoices (invoice_number, customer_id, booking_id, description, subtotal, tax_amount, total_amount, status, due_date)
         VALUES (?, ?, ?, ?, ?, 0, ?, 'Unpaid', ?)`,
        [invNum, customer.id, res.insertId, `${svcs[0].name} — ${prop.label} (${code})`, amount, amount, input.preferredDate]
      );
      await conn.commit();
      await this.addNotification(customer.id, `Booking ${code} Received`, `Your ${svcs[0].name} request is pending confirmation.`);
      const list = await this.listBookings({ customerId: customer.id });
      return list.find((b) => b.id === res.insertId)!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async assignPartner(admin: SafeUser, bookingId: number, partnerId: number, note?: string): Promise<BookingRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [bRows] = await conn.query<RowDataPacket[]>('SELECT * FROM bookings WHERE id = ? LIMIT 1 FOR UPDATE', [bookingId]);
      if (!bRows.length) throw new Error('Booking not found.');
      const booking = bRows[0];
      if (booking.status === 'Completed' || booking.status === 'Cancelled') {
        throw new Error(`Cannot assign provider to a ${booking.status} booking.`);
      }
      if (admin.role === 'city_admin') {
        const assignedCityId = admin.cityAdminProfile?.cityId ?? -1;
        if (booking.city_id === null || booking.city_id === undefined || Number(booking.city_id) !== assignedCityId) {
          throw new Error('Forbidden: Booking belongs to another city.');
        }
      }
      const [pRows] = await conn.query<RowDataPacket[]>(
        `SELECT u.id, u.full_name, pp.city_id FROM users u INNER JOIN partner_profiles pp ON pp.user_id = u.id
         WHERE u.id = ? AND u.role = 'partner' AND pp.approval_status = 'approved' LIMIT 1`,
        [partnerId]
      );
      if (!pRows.length) throw new Error('Only approved providers can be assigned.');
      if (booking.city_id && (pRows[0].city_id === null || pRows[0].city_id === undefined || Number(pRows[0].city_id) !== Number(booking.city_id))) {
        throw new Error('Cross-city assignment is blocked: provider belongs to a different city.');
      }
      if (booking.service_area_id) {
        const [areaRows] = await conn.query<RowDataPacket[]>(
          'SELECT approval_status FROM provider_service_areas WHERE provider_id = ? AND service_area_id = ? AND city_id = ? LIMIT 1',
          [partnerId, booking.service_area_id, booking.city_id]
        );
        if (!areaRows.length || areaRows[0].approval_status !== 'approved') {
          throw new Error('Provider is not approved for this booking service area.');
        }
      }
      const prev = booking.status;
      await conn.query("UPDATE bookings SET assigned_partner_id = ?, status = 'Partner Assigned' WHERE id = ?", [partnerId, bookingId]);
      await conn.query(
        "INSERT INTO booking_assignments (booking_id, partner_id, assigned_by, assignment_status) VALUES (?, ?, ?, 'assigned')",
        [bookingId, partnerId, admin.id]
      );
      await conn.query(
        "INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, note) VALUES (?, ?, 'Partner Assigned', ?, ?)",
        [bookingId, prev, admin.id, note || `Assigned to ${pRows[0].full_name}`]
      );
      await conn.commit();
      const bookingCityId = booking.city_id ? Number(booking.city_id) : null;
      await this.addNotification(partnerId, `New Job Assigned: ${booking.booking_code}`, 'Open your Provider Dashboard to accept or reject.', bookingCityId);
      await this.addNotification(Number(booking.customer_id), 'Provider Assigned', `${pRows[0].full_name} has been assigned to ${booking.booking_code}.`, bookingCityId);
      await this.addLog(admin.id, admin.fullName, 'BOOKING_ASSIGNED', 'booking', bookingId, `Assigned to ${pRows[0].full_name}`);
      const list = await this.listBookings({ bookingId });
      return list[0]!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async updateBookingStatus(
    actor: SafeUser,
    bookingId: number,
    nextStatus: BookingStatus,
    note?: string,
    extra?: { completionNotes?: string; beforePhotoUrl?: string | null; afterPhotoUrl?: string | null }
  ): Promise<BookingRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT b.*, s.category AS service_category
         FROM bookings b
         INNER JOIN services s ON s.id = b.service_id
         WHERE b.id = ?
         LIMIT 1
         FOR UPDATE`,
        [bookingId]
      );
      if (!rows.length) throw new Error('Booking not found.');
      const b = rows[0];
      const prevStatus = b.status as BookingStatus;

      if (prevStatus === 'Completed') {
        throw new Error('Completed bookings are locked. Only Super Admin may perform an exceptional audited correction.');
      }

      if (actor.role === 'customer') {
        if (Number(b.customer_id) !== actor.id || nextStatus !== 'Cancelled' || b.status === 'Completed') {
          throw new Error('Forbidden: Customers may only cancel their own open bookings.');
        }
      } else if (actor.role === 'partner') {
        const partnerAllowed: BookingStatus[] = ['Accepted', 'In Progress', 'Completed'];
        if (
          Number(b.assigned_partner_id) !== actor.id ||
          actor.partnerProfile?.approvalStatus !== 'approved' ||
          !partnerAllowed.includes(nextStatus)
        ) {
          throw new Error('Forbidden: Unauthorized partner booking status update.');
        }
        const allowedNextByPrev: Partial<Record<BookingStatus, BookingStatus>> = {
          'Partner Assigned': 'Accepted',
          Accepted: 'In Progress',
          'In Progress': 'Completed',
        };
        if (allowedNextByPrev[prevStatus] !== nextStatus) {
          throw new Error(
            `Cannot transition booking from "${prevStatus}" to "${nextStatus}". Required provider flow: Partner Assigned → Accepted → In Progress → Completed.`
          );
        }
      } else if (actor.role === 'city_admin') {
        const assignedCityId = actor.cityAdminProfile?.cityId ?? -1;
        if (b.city_id === null || b.city_id === undefined || Number(b.city_id) !== assignedCityId) {
          throw new Error('Forbidden: Booking belongs to another city.');
        }
      } else if (actor.role !== 'admin') {
        throw new Error('Forbidden');
      }

      const beforeUrl = extra?.beforePhotoUrl?.trim() || (b.before_photo_url ? String(b.before_photo_url) : null);
      const afterUrl = extra?.afterPhotoUrl?.trim() || (b.after_photo_url ? String(b.after_photo_url) : null);

      if (nextStatus === 'Completed') {
        if (
          b.active_estimate_status === 'pending_approval' ||
          b.active_estimate_status === 'clarification_requested'
        ) {
          throw new Error(
            'Cannot complete this job while an additional-work estimate is awaiting customer approval or clarification.'
          );
        }
        if (
          b.active_estimate_status === 'rejected' &&
          b.original_scope_safe !== null &&
          b.original_scope_safe !== undefined &&
          !Boolean(Number(b.original_scope_safe))
        ) {
          throw new Error(
            'Customer declined the required additional repair and this job was marked unsafe to complete under the original scope. Use the unresolved/cancellation flow instead.'
          );
        }
        if (!beforeUrl || !afterUrl) {
          throw new Error('Both Before and After photos are required before completing a job.');
        }
        const [reused] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM bookings WHERE id <> ? AND (before_photo_url IN (?, ?) OR after_photo_url IN (?, ?))
           UNION
           SELECT booking_id AS id FROM booking_media WHERE booking_id <> ? AND photo_url IN (?, ?)
           LIMIT 1`,
          [bookingId, beforeUrl, afterUrl, beforeUrl, afterUrl, bookingId, beforeUrl, afterUrl]
        );
        if (reused.length > 0) {
          throw new Error('Before/After photos from another booking cannot be reused. Please upload fresh photos for this job.');
        }
        for (const photoUrl of [beforeUrl, afterUrl]) {
          if (photoUrl.startsWith('/api/uploads/')) {
            const [ufRows] = await conn.query<RowDataPacket[]>(
              'SELECT uploaded_by FROM uploaded_files WHERE upload_url = ? LIMIT 1',
              [photoUrl]
            );
            if (ufRows.length > 0 && Number(ufRows[0].uploaded_by) !== actor.id && actor.role !== 'admin') {
              throw new Error('Forbidden: You can only attach job photos uploaded by your own account.');
            }
          }
        }
      }

      await conn.query(
        `UPDATE bookings SET status = ?,
           completion_notes = COALESCE(?, completion_notes),
           before_photo_url = COALESCE(?, before_photo_url),
           after_photo_url = COALESCE(?, after_photo_url)
         WHERE id = ?`,
        [nextStatus, extra?.completionNotes ?? null, beforeUrl, afterUrl, bookingId]
      );
      if (extra?.beforePhotoUrl?.trim()) {
        await conn.query(
          `INSERT INTO booking_media (booking_id, media_type, photo_url, uploaded_by, notes)
           SELECT ?, 'before', ?, ?, 'Before work photo'
           FROM DUAL
           WHERE NOT EXISTS (SELECT 1 FROM booking_media WHERE booking_id = ? AND media_type = 'before' AND photo_url = ?)`,
          [bookingId, extra.beforePhotoUrl.trim(), actor.id, bookingId, extra.beforePhotoUrl.trim()]
        );
      }
      if (extra?.afterPhotoUrl?.trim()) {
        await conn.query(
          `INSERT INTO booking_media (booking_id, media_type, photo_url, uploaded_by, notes)
           SELECT ?, 'after', ?, ?, 'After work photo'
           FROM DUAL
           WHERE NOT EXISTS (SELECT 1 FROM booking_media WHERE booking_id = ? AND media_type = 'after' AND photo_url = ?)`,
          [bookingId, extra.afterPhotoUrl.trim(), actor.id, bookingId, extra.afterPhotoUrl.trim()]
        );
      }
      await conn.query(
        'INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, note) VALUES (?, ?, ?, ?, ?)',
        [bookingId, prevStatus, nextStatus, actor.id, (note || `Status changed to ${nextStatus}`).slice(0, 255)]
      );
      if (actor.role === 'partner' && (nextStatus === 'Accepted' || nextStatus === 'Completed')) {
        await conn.query(
          'UPDATE booking_assignments SET assignment_status = ?, responded_at = COALESCE(responded_at, NOW()) WHERE booking_id = ? AND partner_id = ?',
          [nextStatus === 'Accepted' ? 'accepted' : 'completed', bookingId, actor.id]
        );
      }
      if (actor.role === 'admin' || actor.role === 'city_admin') {
        await conn.query(
          "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'BOOKING_STATUS_CHANGED', 'booking', ?, ?)",
          [actor.id, bookingId, `${b.booking_code}: ${prevStatus} → ${nextStatus}`]
        );
      }

      if (nextStatus === 'Completed' && b.assigned_partner_id) {
        const [existingEarning] = await conn.query<RowDataPacket[]>(
          'SELECT id FROM provider_earnings WHERE booking_id = ? LIMIT 1 FOR UPDATE',
          [bookingId]
        );
        if (!existingEarning.length) {
          const [ruleRows] = await conn.query<RowDataPacket[]>(
            `SELECT r.*, c.name AS city_name, u.full_name AS provider_name
             FROM platform_commission_rules r
             LEFT JOIN cities c ON c.id = r.city_id
             LEFT JOIN users u ON u.id = r.provider_id
             WHERE r.is_active = 1
             ORDER BY r.id DESC`
          );
          const rules: CommissionRuleRecord[] = ruleRows.map((r) => ({
            id: Number(r.id),
            scope: r.scope as CommissionScope,
            cityId: r.city_id ? Number(r.city_id) : null,
            cityName: r.city_name || null,
            category: r.category || null,
            providerId: r.provider_id ? Number(r.provider_id) : null,
            providerName: r.provider_name || null,
            platformPercent: Number(r.platform_percent),
            providerPercent: Number(r.provider_percent),
            label: r.label,
            isActive: Boolean(r.is_active),
            createdAt: new Date(r.created_at).toISOString(),
          }));

          const [approvedEstRows] = await conn.query<RowDataPacket[]>(
            `SELECT * FROM booking_estimates
             WHERE booking_id = ? AND status = 'approved'
             ORDER BY revision_number DESC LIMIT 1`,
            [bookingId]
          );
          const approvedEst = approvedEstRows.length
            ? {
                status: 'approved' as const,
                additionalLabourAmount: Number(approvedEstRows[0].additional_labour_amount),
                additionalServiceAmount: Number(approvedEstRows[0].additional_service_amount),
                partsAmount: Number(approvedEstRows[0].parts_amount),
                materialsAmount: Number(approvedEstRows[0].materials_amount),
                proposedTotal: Number(approvedEstRows[0].proposed_total),
                baseServiceAmount: Number(approvedEstRows[0].base_service_amount),
              }
            : null;

          const bookingCityId = b.city_id ? Number(b.city_id) : null;
          const resolved = resolveCommissionRule(rules, {
            providerId: Number(b.assigned_partner_id),
            cityId: bookingCityId,
            category: b.service_category || null,
          });
          const baseServiceAmount = approvedEst
            ? approvedEst.baseServiceAmount
            : roundCurrency(Number(b.base_amount ?? b.quoted_amount));
          const commissionCalc = calculateFlexibleCommission({
            baseServiceAmount,
            approvedEstimate: approvedEst,
            platformPercent: resolved.platformPercent,
            providerPercent: resolved.providerPercent,
          });
          const gross = approvedEst
            ? roundCurrency(approvedEst.proposedTotal)
            : roundCurrency(Number(b.quoted_amount));
          const platformPercent = commissionCalc.platformPercent;
          const platformCommission = commissionCalc.platformCommission;
          const providerEarning = commissionCalc.providerTotalEarning;

          const [paidInvRows] = await conn.query<RowDataPacket[]>(
            `SELECT p.method, p.verified_at
             FROM invoices i
             INNER JOIN payments p ON p.invoice_id = i.id AND p.verification_status = 'Verified'
             WHERE i.booking_id = ? AND i.status = 'Paid'
             ORDER BY p.verified_at DESC LIMIT 1`,
            [bookingId]
          );
          let customerPaymentMode: 'unsettled' | 'upi_platform' | 'cash_provider' = 'unsettled';
          let platformFeeStatus: 'unsettled' | 'collected' = 'unsettled';
          let platformFeeSettledAt: Date | null = null;
          let earningPaymentStatus: 'Pending' | 'Paid' = 'Pending';
          let settledAmount = 0;

          if (paidInvRows.length > 0) {
            if (paidInvRows[0].method === 'upi_manual') {
              customerPaymentMode = 'upi_platform';
              platformFeeStatus = 'collected';
              platformFeeSettledAt = paidInvRows[0].verified_at ? new Date(paidInvRows[0].verified_at) : new Date();
            } else if (paidInvRows[0].method === 'cash') {
              customerPaymentMode = 'cash_provider';
              platformFeeStatus = 'unsettled';
              earningPaymentStatus = 'Paid';
              settledAmount = providerEarning;
            }
          }

          const [earnRes] = await conn.query<ResultSetHeader>(
            `INSERT INTO provider_earnings
             (booking_id, provider_id, city_id, gross_amount, commissionable_amount, pass_through_parts_amount, platform_percent, platform_commission, provider_earning, commission_rule_desc, commission_breakdown_json, customer_payment_mode, platform_fee_status, platform_fee_settled_at, payment_status, commission_status, payout_id, settled_amount)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Accrued', NULL, ?)`,
            [
              bookingId,
              Number(b.assigned_partner_id),
              bookingCityId,
              gross,
              commissionCalc.commissionableAmount,
              commissionCalc.passThroughPartsAmount,
              platformPercent,
              platformCommission,
              providerEarning,
              (resolved.description || 'Default 80/20 Marketplace Split').slice(0, 180),
              JSON.stringify(commissionCalc),
              customerPaymentMode,
              platformFeeStatus,
              platformFeeSettledAt,
              earningPaymentStatus,
              settledAmount,
            ]
          );

          if (customerPaymentMode === 'cash_provider' && platformCommission > 0) {
            await conn.query(
              `INSERT IGNORE INTO provider_cash_liabilities
               (booking_id, earning_id, provider_id, city_id, gross_cash_received, platform_commission_due, amount_collected, status)
               VALUES (?, ?, ?, ?, ?, ?, 0.00, 'outstanding')`,
              [bookingId, earnRes.insertId, Number(b.assigned_partner_id), bookingCityId, gross, platformCommission]
            );
          }

          if (platformFeeStatus === 'collected') {
            await this.accrueManagerCommissionIfEligibleTx(conn, earnRes.insertId);
          }
        }
      }

      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          Number(b.customer_id),
          b.city_id ?? null,
          `Booking ${b.booking_code}: ${nextStatus}`,
          (note || `Status updated to ${nextStatus}.`).slice(0, 360),
        ]
      );
      await conn.commit();
      const list = await this.listBookings({ bookingId });
      return list[0]!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  private async validateCompletionPreconditionsTx(
    conn: PoolConnection,
    actor: SafeUser,
    b: RowDataPacket,
    beforeUrl: string | null,
    afterUrl: string | null
  ) {
    const bookingId = Number(b.id);
    if (!b.assigned_partner_id) {
      throw new AppError(409, 'Booking must have an assigned provider before completion.', 'PROVIDER_NOT_ASSIGNED');
    }
    if (String(b.status) === 'Completed') {
      throw new AppError(
        409,
        'Completed bookings are locked. Only Super Admin may perform an exceptional audited correction.',
        'BOOKING_ALREADY_COMPLETED'
      );
    }
    if (
      b.active_estimate_status === 'pending_approval' ||
      b.active_estimate_status === 'clarification_requested'
    ) {
      throw new AppError(
        409,
        'Cannot complete this job while an additional-work estimate is awaiting customer approval or clarification.',
        'ESTIMATE_PENDING'
      );
    }
    if (
      b.active_estimate_status === 'rejected' &&
      b.original_scope_safe !== null &&
      b.original_scope_safe !== undefined &&
      !Boolean(Number(b.original_scope_safe))
    ) {
      throw new AppError(
        409,
        'Customer declined the required additional repair and this job was marked unsafe to complete under the original scope. Use the unresolved/cancellation flow instead.',
        'ESTIMATE_UNSAFE'
      );
    }
    if (!beforeUrl || !afterUrl) {
      throw new AppError(400, 'Both Before and After photos are required before completing a job.', 'PHOTOS_REQUIRED');
    }
    const [reused] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM bookings WHERE id <> ? AND (before_photo_url IN (?, ?) OR after_photo_url IN (?, ?))
       UNION
       SELECT booking_id AS id FROM booking_media WHERE booking_id <> ? AND photo_url IN (?, ?)
       LIMIT 1`,
      [bookingId, beforeUrl, afterUrl, beforeUrl, afterUrl, bookingId, beforeUrl, afterUrl]
    );
    if (reused.length > 0) {
      throw new AppError(
        400,
        'Before/After photos from another booking cannot be reused. Please upload fresh photos for this job.',
        'PHOTO_REUSED'
      );
    }
    const ownerAllowId = actor.role === 'customer' ? Number(b.assigned_partner_id || 0) : actor.id;
    for (const photoUrl of [beforeUrl, afterUrl]) {
      if (photoUrl.startsWith('/api/uploads/')) {
        const [ufRows] = await conn.query<RowDataPacket[]>(
          'SELECT uploaded_by FROM uploaded_files WHERE upload_url = ? LIMIT 1',
          [photoUrl]
        );
        if (ufRows.length > 0 && Number(ufRows[0].uploaded_by) !== ownerAllowId && actor.role !== 'admin') {
          throw new AppError(403, 'Forbidden: You can only attach job photos uploaded by your own account.', 'FORBIDDEN_UPLOAD');
        }
      }
    }
  }

  async requestBookingCompletionOtp(
    actor: SafeUser,
    bookingId: number,
    opts?: {
      beforePhotoUrl?: string | null;
      afterPhotoUrl?: string | null;
      completionNotes?: string;
      ipAddress?: string | null;
    }
  ): Promise<{ booking: BookingRecord; otpSummary: BookingCompletionOtpSummary }> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT b.*, s.category AS service_category
         FROM bookings b
         INNER JOIN services s ON s.id = b.service_id
         WHERE b.id = ? LIMIT 1 FOR UPDATE`,
        [bookingId]
      );
      if (!rows.length) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
      const b = rows[0];
      if (actor.role !== 'partner' || Number(b.assigned_partner_id) !== actor.id) {
        throw new AppError(403, 'Forbidden: Only the assigned service provider can request completion OTP.', 'FORBIDDEN');
      }
      if (actor.partnerProfile?.approvalStatus !== 'approved') {
        throw new AppError(403, 'Provider account must be approved first.', 'PARTNER_NOT_APPROVED');
      }
      if (String(b.status) !== 'In Progress') {
        throw new AppError(
          409,
          `Completion OTP can only be requested while the job is In Progress (current status: ${b.status}).`,
          'INVALID_BOOKING_STATUS'
        );
      }

      const beforeUrl = opts?.beforePhotoUrl?.trim() || (b.before_photo_url ? String(b.before_photo_url) : null);
      const afterUrl = opts?.afterPhotoUrl?.trim() || (b.after_photo_url ? String(b.after_photo_url) : null);
      await this.validateCompletionPreconditionsTx(conn, actor, b, beforeUrl, afterUrl);

      const [otpRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM booking_completion_otps WHERE booking_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      const latest = otpRows[0];
      if (latest?.status === 'locked' && latest.locked_until && new Date(latest.locked_until).getTime() > Date.now()) {
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, ?, ?, ?, 'blocked', 'OTP generation blocked while lockout period is active.', ?)`,
          [bookingId, Number(latest.id), actor.id, actor.role, opts?.ipAddress || null]
        );
        await conn.commit();
        throw new AppError(
          429,
          `Too many failed OTP attempts. Wait until ${new Date(latest.locked_until).toLocaleTimeString('en-IN')} before requesting a new code.`,
          'OTP_LOCKED'
        );
      }

      await conn.query(
        `UPDATE bookings
         SET completion_notes = COALESCE(?, completion_notes),
             before_photo_url = COALESCE(?, before_photo_url),
             after_photo_url = COALESCE(?, after_photo_url)
         WHERE id = ?`,
        [opts?.completionNotes ?? null, beforeUrl, afterUrl, bookingId]
      );
      if (opts?.beforePhotoUrl?.trim()) {
        await conn.query(
          `INSERT INTO booking_media (booking_id, media_type, photo_url, uploaded_by, notes)
           SELECT ?, 'before', ?, ?, 'Before work photo' FROM DUAL
           WHERE NOT EXISTS (SELECT 1 FROM booking_media WHERE booking_id = ? AND media_type = 'before' AND photo_url = ?)`,
          [bookingId, opts.beforePhotoUrl.trim(), actor.id, bookingId, opts.beforePhotoUrl.trim()]
        );
      }
      if (opts?.afterPhotoUrl?.trim()) {
        await conn.query(
          `INSERT INTO booking_media (booking_id, media_type, photo_url, uploaded_by, notes)
           SELECT ?, 'after', ?, ?, 'After work photo' FROM DUAL
           WHERE NOT EXISTS (SELECT 1 FROM booking_media WHERE booking_id = ? AND media_type = 'after' AND photo_url = ?)`,
          [bookingId, opts.afterPhotoUrl.trim(), actor.id, bookingId, opts.afterPhotoUrl.trim()]
        );
      }

      const regenerated = Boolean(latest);
      if (latest && latest.status === 'active') {
        await conn.query(
          `UPDATE booking_completion_otps
           SET status = 'invalidated', customer_otp_encrypted = NULL, invalidated_at = NOW()
           WHERE id = ?`,
          [Number(latest.id)]
        );
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, ?, ?, ?, 'invalidated', 'Superseded by new completion OTP request.', ?)`,
          [bookingId, Number(latest.id), actor.id, actor.role, opts?.ipAddress || null]
        );
      }

      const rawOtp = generateCompletionOtp();
      const otpHash = hashCompletionOtp(bookingId, rawOtp);
      const encryptedOtp = encryptCustomerOtp(bookingId, rawOtp);
      const expiresAt = new Date(Date.now() + OTP_CONFIG.ttlMinutes * 60_000);
      const [otpInsert] = await conn.query<ResultSetHeader>(
        `INSERT INTO booking_completion_otps
         (booking_id, otp_hash, customer_otp_encrypted, delivery_channel, status, attempts_used, max_attempts, expires_at, requested_by)
         VALUES (?, ?, ?, 'in_app', 'active', 0, ?, ?, ?)`,
        [bookingId, otpHash, encryptedOtp, OTP_CONFIG.maxAttempts, expiresAt, actor.id]
      );

      await conn.query(
        `INSERT INTO booking_completion_otp_audit
         (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          bookingId,
          otpInsert.insertId,
          actor.id,
          actor.role,
          regenerated ? 'regenerated' : 'generated',
          `6-digit in-app completion OTP generated (valid for ${OTP_CONFIG.ttlMinutes} minutes).`,
          opts?.ipAddress || null,
        ]
      );

      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          Number(b.customer_id),
          b.city_id ?? null,
          `Completion Verification for ${b.booking_code}`,
          `${actor.fullName} uploaded Before & After photos. Inspect the work and view your 6-digit completion OTP in your Bookings tab.`,
        ]
      );

      await conn.commit();
      const updated = (await this.listBookings({ bookingId }))[0]!;
      return { booking: updated, otpSummary: updated.completionOtp! };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async getCustomerCompletionOtp(
    actor: SafeUser,
    bookingId: number,
    opts?: { ipAddress?: string | null }
  ): Promise<CustomerCompletionOtpPayload> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [bRows] = await conn.query<RowDataPacket[]>(
        'SELECT id, booking_code, customer_id FROM bookings WHERE id = ? LIMIT 1',
        [bookingId]
      );
      if (!bRows.length) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
      const b = bRows[0];
      if (actor.role !== 'customer' || Number(b.customer_id) !== actor.id) {
        throw new AppError(403, 'Forbidden: Only the booking customer can view this completion OTP.', 'FORBIDDEN');
      }

      const [otpRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM booking_completion_otps WHERE booking_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      const latest = otpRows[0];
      if (!latest) {
        await conn.commit();
        return {
          bookingId,
          bookingCode: String(b.booking_code),
          status: 'none',
          deliveryChannel: 'in_app',
          otpCode: null,
          expiresAt: null,
          attemptsUsed: 0,
          maxAttempts: OTP_CONFIG.maxAttempts,
          verifiedAt: null,
          lockedUntil: null,
          note: 'Completion verification has not been requested by the provider yet.',
        };
      }

      let status = String(latest.status) as CompletionOtpStatus;
      if (status === 'active' && new Date(latest.expires_at).getTime() <= Date.now()) {
        status = 'expired';
        await conn.query(
          "UPDATE booking_completion_otps SET status = 'expired', customer_otp_encrypted = NULL WHERE id = ?",
          [Number(latest.id)]
        );
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason)
           VALUES (?, ?, NULL, 'system', 'expired', 'Completion OTP expired after configured window.')`,
          [bookingId, Number(latest.id)]
        );
      }

      const otpCode =
        status === 'active'
          ? decryptCustomerOtp(bookingId, latest.customer_otp_encrypted ? String(latest.customer_otp_encrypted) : null)
          : null;

      if (otpCode) {
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, ?, ?, ?, 'viewed_by_customer', 'Customer viewed active in-app completion OTP.', ?)`,
          [bookingId, Number(latest.id), actor.id, actor.role, opts?.ipAddress || null]
        );
      }
      await conn.commit();

      return {
        bookingId,
        bookingCode: String(b.booking_code),
        status,
        deliveryChannel: 'in_app',
        otpCode,
        expiresAt: latest.expires_at ? new Date(latest.expires_at).toISOString() : null,
        attemptsUsed: Number(latest.attempts_used || 0),
        maxAttempts: Number(latest.max_attempts || OTP_CONFIG.maxAttempts),
        verifiedAt: latest.verified_at ? new Date(latest.verified_at).toISOString() : null,
        lockedUntil: latest.locked_until ? new Date(latest.locked_until).toISOString() : null,
        note:
          status === 'active'
            ? 'In-app authenticated verification (SMS delivery is not configured on this server). Share this 6-digit code with your provider or confirm completion only after inspecting work.'
            : status === 'verified'
              ? 'Completion OTP verified and invalidated.'
              : status === 'locked'
                ? 'OTP locked temporarily due to incorrect verification attempts.'
                : 'This OTP is no longer active. Ask your provider to request a fresh verification code.',
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async verifyAndCompleteBookingWithOtp(
    actor: SafeUser,
    bookingId: number,
    otpCode: string,
    opts?: {
      completionNotes?: string;
      beforePhotoUrl?: string | null;
      afterPhotoUrl?: string | null;
      ipAddress?: string | null;
    }
  ): Promise<{ booking: BookingRecord; otpSummary: BookingCompletionOtpSummary }> {
    const conn = await this.pool.getConnection();
    let shouldRollbackOnCatch = true;
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT b.*, s.category AS service_category
         FROM bookings b
         INNER JOIN services s ON s.id = b.service_id
         WHERE b.id = ? LIMIT 1 FOR UPDATE`,
        [bookingId]
      );
      if (!rows.length) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
      const b = rows[0];

      const isAssignedPartner = actor.role === 'partner' && Number(b.assigned_partner_id) === actor.id;
      const isOwningCustomer = actor.role === 'customer' && Number(b.customer_id) === actor.id;
      if (!isAssignedPartner && !isOwningCustomer) {
        throw new AppError(403, 'Forbidden: You are not authorized to complete this booking.', 'FORBIDDEN');
      }
      if (isAssignedPartner && actor.partnerProfile?.approvalStatus !== 'approved') {
        throw new AppError(403, 'Provider account must be approved first.', 'PARTNER_NOT_APPROVED');
      }
      if (String(b.status) === 'Completed') {
        throw new AppError(409, 'Booking is already completed.', 'BOOKING_ALREADY_COMPLETED');
      }
      if (String(b.status) !== 'In Progress') {
        throw new AppError(
          409,
          `Booking must be In Progress before OTP completion (current status: ${b.status}).`,
          'INVALID_BOOKING_STATUS'
        );
      }
      const [existingEarningCheck] = await conn.query<RowDataPacket[]>(
        'SELECT id FROM provider_earnings WHERE booking_id = ? LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      if (existingEarningCheck.length > 0) {
        throw new AppError(409, 'Financial ledger entry already exists for this booking.', 'DUPLICATE_EARNING_BLOCKED');
      }

      const beforeUrl = opts?.beforePhotoUrl?.trim() || (b.before_photo_url ? String(b.before_photo_url) : null);
      const afterUrl = opts?.afterPhotoUrl?.trim() || (b.after_photo_url ? String(b.after_photo_url) : null);
      await this.validateCompletionPreconditionsTx(conn, actor, b, beforeUrl, afterUrl);

      const [otpRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM booking_completion_otps WHERE booking_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      const latest = otpRows[0];
      if (!latest) {
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, NULL, ?, ?, 'blocked', 'Attempted OTP verification without an active completion OTP request.', ?)`,
          [bookingId, actor.id, actor.role, opts?.ipAddress || null]
        );
        await conn.commit();
        shouldRollbackOnCatch = false;
        throw new AppError(400, 'Provider must request a completion verification OTP before completing this job.', 'OTP_NOT_REQUESTED');
      }

      if (latest.status === 'verified' || latest.status === 'invalidated') {
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, ?, ?, ?, 'blocked', ?, ?)`,
          [bookingId, Number(latest.id), actor.id, actor.role, `Rejected attempt against already ${latest.status} OTP.`, opts?.ipAddress || null]
        );
        await conn.commit();
        shouldRollbackOnCatch = false;
        throw new AppError(409, 'This completion OTP has already been used or invalidated. Request a new code.', 'OTP_ALREADY_USED');
      }

      if (latest.status === 'locked' && latest.locked_until && new Date(latest.locked_until).getTime() > Date.now()) {
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, ?, ?, ?, 'blocked', 'Rejected verification while OTP is locked.', ?)`,
          [bookingId, Number(latest.id), actor.id, actor.role, opts?.ipAddress || null]
        );
        await conn.commit();
        shouldRollbackOnCatch = false;
        throw new AppError(429, 'Too many incorrect OTP attempts. Verification is temporarily locked.', 'OTP_LOCKED');
      }

      if (latest.status === 'expired' || Date.now() >= new Date(latest.expires_at).getTime()) {
        await conn.query(
          "UPDATE booking_completion_otps SET status = 'expired', customer_otp_encrypted = NULL WHERE id = ?",
          [Number(latest.id)]
        );
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, ?, ?, ?, 'expired', 'OTP verification rejected because the code expired.', ?)`,
          [bookingId, Number(latest.id), actor.id, actor.role, opts?.ipAddress || null]
        );
        await conn.commit();
        shouldRollbackOnCatch = false;
        throw new AppError(410, 'Completion OTP has expired. Ask the provider to request a new code.', 'OTP_EXPIRED');
      }

      const matched = verifyCompletionOtpHash(bookingId, otpCode, String(latest.otp_hash));
      if (!matched) {
        const nextAttempts = Number(latest.attempts_used || 0) + 1;
        const maxAttempts = Number(latest.max_attempts || OTP_CONFIG.maxAttempts);
        if (nextAttempts >= maxAttempts) {
          const lockedUntil = new Date(Date.now() + OTP_CONFIG.lockMinutes * 60_000);
          await conn.query(
            "UPDATE booking_completion_otps SET attempts_used = ?, status = 'locked', locked_until = ?, customer_otp_encrypted = NULL WHERE id = ?",
            [nextAttempts, lockedUntil, Number(latest.id)]
          );
          await conn.query(
            `INSERT INTO booking_completion_otp_audit
             (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
             VALUES (?, ?, ?, ?, 'locked', ?, ?)`,
            [bookingId, Number(latest.id), actor.id, actor.role, `Maximum ${maxAttempts} incorrect OTP attempts reached.`, opts?.ipAddress || null]
          );
          await conn.commit();
          shouldRollbackOnCatch = false;
          throw new AppError(
            429,
            `Maximum incorrect OTP attempts (${maxAttempts}) exceeded. Locked for ${OTP_CONFIG.lockMinutes} minutes.`,
            'OTP_LOCKED'
          );
        }
        await conn.query('UPDATE booking_completion_otps SET attempts_used = ? WHERE id = ?', [
          nextAttempts,
          Number(latest.id),
        ]);
        const remaining = maxAttempts - nextAttempts;
        await conn.query(
          `INSERT INTO booking_completion_otp_audit
           (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
           VALUES (?, ?, ?, ?, 'verify_failed', ?, ?)`,
          [
            bookingId,
            Number(latest.id),
            actor.id,
            actor.role,
            `Incorrect OTP entered (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`,
            opts?.ipAddress || null,
          ]
        );
        await conn.commit();
        shouldRollbackOnCatch = false;
        throw new AppError(
          400,
          `Incorrect completion OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
          'OTP_INVALID'
        );
      }

      // Mark OTP verified & scrub encrypted display value immediately
      await conn.query(
        `UPDATE booking_completion_otps
         SET status = 'verified', verified_at = NOW(), verified_by = ?, customer_otp_encrypted = NULL
         WHERE id = ?`,
        [actor.id, Number(latest.id)]
      );
      await conn.query(
        `INSERT INTO booking_completion_otp_audit
         (booking_id, otp_id, actor_id, actor_role, event_type, reason, ip_address)
         VALUES (?, ?, ?, ?, 'verify_success', ?, ?)`,
        [bookingId, Number(latest.id), actor.id, actor.role, `Completion OTP verified by ${actor.role}.`, opts?.ipAddress || null]
      );

      // Finalize booking as Completed inside the exact same transaction & release lock
      await conn.commit();
      shouldRollbackOnCatch = false;
    } catch (err) {
      if (shouldRollbackOnCatch) {
        await conn.rollback();
      }
      throw err;
    } finally {
      conn.release();
    }

    const note =
      actor.role === 'customer'
        ? 'Job completed with customer-confirmed in-app OTP verification'
        : 'Job completed with verified customer completion OTP';
    const partnerActor =
      actor.role === 'customer'
        ? (await this.listBookings({ bookingId }))[0]?.assignedPartnerId
          ? (await this.getUserById((await this.listBookings({ bookingId }))[0]!.assignedPartnerId!)) || actor
          : actor
        : actor;
    const completed = await this.updateBookingStatus(partnerActor, bookingId, 'Completed', note, {
      completionNotes: opts?.completionNotes,
      beforePhotoUrl: opts?.beforePhotoUrl,
      afterPhotoUrl: opts?.afterPhotoUrl,
    });
    return { booking: completed, otpSummary: completed.completionOtp! };
  }

  async getCompletionOtpAuditTrail(actor: SafeUser, bookingId: number): Promise<CompletionOtpAuditEntry[]> {
    const [bRows] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, customer_id, assigned_partner_id, city_id FROM bookings WHERE id = ? LIMIT 1',
      [bookingId]
    );
    if (!bRows.length) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
    const b = bRows[0];
    const allowed =
      actor.role === 'admin' ||
      (actor.role === 'city_admin' && b.city_id && Number(b.city_id) === actor.cityAdminProfile?.cityId) ||
      (actor.role === 'partner' && Number(b.assigned_partner_id) === actor.id) ||
      (actor.role === 'customer' && Number(b.customer_id) === actor.id);
    if (!allowed) {
      throw new AppError(403, 'Forbidden: You do not have access to this completion audit trail.', 'FORBIDDEN');
    }
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, booking_id, otp_id, actor_id, actor_role, event_type, reason, created_at
       FROM booking_completion_otp_audit
       WHERE booking_id = ?
       ORDER BY created_at DESC, id DESC`,
      [bookingId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      bookingId: Number(r.booking_id),
      otpId: r.otp_id ? Number(r.otp_id) : null,
      actorId: r.actor_id ? Number(r.actor_id) : null,
      actorRole: String(r.actor_role),
      eventType: r.event_type,
      reason: String(r.reason || ''),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async rejectPartnerJob(partner: SafeUser, bookingId: number, reason: string): Promise<BookingRecord> {
    if (partner.role !== 'partner' || partner.partnerProfile?.approvalStatus !== 'approved') {
      throw new Error('Forbidden: Only approved providers can reject assigned jobs.');
    }
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM bookings WHERE id = ? AND assigned_partner_id = ? LIMIT 1 FOR UPDATE',
        [bookingId, partner.id]
      );
      if (!rows.length) throw new Error('Assigned booking not found.');
      const booking = rows[0];
      const prevStatus = booking.status as BookingStatus;
      if (prevStatus === 'Completed' || prevStatus === 'Cancelled') {
        throw new Error('Completed or cancelled bookings cannot be rejected.');
      }
      const cleanReason = (reason || 'Unavailable').trim().slice(0, 200);
      await conn.query("UPDATE bookings SET assigned_partner_id = NULL, status = 'Rejected' WHERE id = ?", [bookingId]);
      await conn.query(
        "UPDATE booking_assignments SET assignment_status = 'rejected', rejection_reason = ?, responded_at = NOW() WHERE booking_id = ? AND partner_id = ? AND assignment_status IN ('assigned', 'accepted')",
        [cleanReason, bookingId, partner.id]
      );
      await conn.query(
        "INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, note) VALUES (?, ?, 'Rejected', ?, ?)",
        [bookingId, prevStatus, partner.id, `Rejected by provider: ${cleanReason}`.slice(0, 255)]
      );
      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          Number(booking.customer_id),
          booking.city_id ?? null,
          `Booking ${booking.booking_code} Re-assigning`,
          'The assigned provider declined due to schedule. Our local team is assigning another verified provider.',
        ]
      );
      if (booking.city_id) {
        const [cityAdmins] = await conn.query<RowDataPacket[]>(
          'SELECT user_id FROM city_admins WHERE city_id = ? AND is_active = 1',
          [booking.city_id]
        );
        for (const ca of cityAdmins) {
          await conn.query(
            'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
            [
              Number(ca.user_id),
              booking.city_id,
              `Job Rejected: ${booking.booking_code}`,
              `${partner.fullName} declined ${booking.booking_code} (${cleanReason}). Please reassign.`,
            ]
          );
        }
      }
      await conn.commit();
      const list = await this.listBookings({ bookingId });
      return list[0]!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async listSubscriptions(customerId?: number, scopedCityId?: number | null): Promise<SubscriptionRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (customerId) {
      clauses.push('s.customer_id = ?');
      params.push(customerId);
    }
    if (scopedCityId !== null && scopedCityId !== undefined) {
      clauses.push('p.city_id = ?');
      params.push(scopedCityId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT s.*, u.full_name AS customer_name, p.label AS property_label, p.city_id AS city_id, c.name AS city_name, pl.name AS plan_name
       FROM subscriptions s
       INNER JOIN users u ON u.id = s.customer_id
       INNER JOIN properties p ON p.id = s.property_id
       LEFT JOIN cities c ON c.id = p.city_id
       INNER JOIN subscription_plans pl ON pl.id = s.plan_id
       ${where}
       ORDER BY s.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      customerId: Number(r.customer_id),
      customerName: r.customer_name,
      propertyId: Number(r.property_id),
      propertyLabel: r.property_label,
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name || null,
      planId: Number(r.plan_id),
      planName: r.plan_name,
      monthlyFee: Number(r.monthly_fee),
      billingCycleStart: formatDateOnly(new Date(r.billing_cycle_start)),
      nextDueDate: formatDateOnly(new Date(r.next_due_date)),
      status: r.status,
      paymentMethod: r.payment_method,
      paymentReference: r.payment_reference || '',
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async createSubscription(
    customer: SafeUser,
    input: { propertyId: number; planId: number; paymentMethod: PaymentMethod; paymentReference: string }
  ): Promise<SubscriptionRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [props] = await conn.query<RowDataPacket[]>('SELECT id, label FROM properties WHERE id = ? AND customer_id = ? LIMIT 1', [input.propertyId, customer.id]);
      if (!props.length) throw new Error('Property not found.');
      const [plans] = await conn.query<RowDataPacket[]>('SELECT * FROM subscription_plans WHERE id = ? AND is_active = 1 LIMIT 1', [input.planId]);
      if (!plans.length) throw new Error('Plan not found.');
      const fee = Number(plans[0].default_monthly_price);
      const start = formatDateOnly();
      const nextDate = new Date();
      nextDate.setMonth(nextDate.getMonth() + 1);
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO subscriptions (customer_id, property_id, plan_id, monthly_fee, billing_cycle_start, next_due_date, status, payment_method, payment_reference)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending Payment', ?, ?)`,
        [customer.id, input.propertyId, input.planId, fee, start, formatDateOnly(nextDate), input.paymentMethod, input.paymentReference || null]
      );
      const invNum = `INV-SUB-${res.insertId}-${Date.now().toString().slice(-4)}`;
      const [invRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO invoices (invoice_number, customer_id, subscription_id, description, subtotal, tax_amount, total_amount, status, due_date)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        [invNum, customer.id, res.insertId, `${plans[0].name} — ${props[0].label}`, fee, fee, input.paymentReference ? 'Verification Pending' : 'Unpaid', start]
      );
      if (input.paymentReference) {
        await conn.query(
          "INSERT INTO payments (invoice_id, customer_id, amount, method, utr_or_reference, verification_status, notes) VALUES (?, ?, ?, ?, ?, 'Pending Verification', 'Subscription checkout')",
          [invRes.insertId, customer.id, fee, input.paymentMethod, input.paymentReference]
        );
      }
      await conn.commit();
      const list = await this.listSubscriptions(customer.id);
      return list.find((s) => s.id === res.insertId)!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async updateSubscriptionStatus(admin: SafeUser, id: number, status: SubscriptionStatus): Promise<SubscriptionRecord | null> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [subRows] = await conn.query<RowDataPacket[]>(
        `SELECT s.id, s.customer_id, p.city_id, p.label AS property_label, pl.name AS plan_name
         FROM subscriptions s
         INNER JOIN properties p ON p.id = s.property_id
         INNER JOIN subscription_plans pl ON pl.id = s.plan_id
         WHERE s.id = ?
         LIMIT 1
         FOR UPDATE`,
        [id]
      );
      if (!subRows.length) {
        await conn.rollback();
        return null;
      }
      const sub = subRows[0];
      const subCityId = sub.city_id !== null && sub.city_id !== undefined ? Number(sub.city_id) : null;
      if (admin.role === 'city_admin') {
        const assignedCityId = admin.cityAdminProfile?.cityId ?? -1;
        if (subCityId === null || subCityId !== assignedCityId) {
          throw new Error('Forbidden: Subscription belongs to another city.');
        }
      } else if (admin.role !== 'admin') {
        throw new Error('Forbidden');
      }
      await conn.query('UPDATE subscriptions SET status = ? WHERE id = ?', [status, id]);
      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          Number(sub.customer_id),
          subCityId,
          `Subscription ${status}`.slice(0, 140),
          `${sub.plan_name} for ${sub.property_label} is now ${status}.`.slice(0, 360),
        ]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'SUBSCRIPTION_UPDATED', 'subscription', ?, ?)",
        [admin.id, id, `${sub.plan_name} → ${status}`.slice(0, 360)]
      );
      await conn.commit();
      const scoped = admin.role === 'city_admin' ? (admin.cityAdminProfile?.cityId ?? -1) : null;
      const list = await this.listSubscriptions(undefined, scoped);
      return list.find((s) => s.id === id) || null;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async listInspections(filter: { customerId?: number; inspectorId?: number; cityId?: number | null }): Promise<InspectionReportRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter.customerId) {
      clauses.push('p.customer_id = ?');
      params.push(filter.customerId);
    }
    if (filter.inspectorId) {
      clauses.push('ir.inspector_id = ?');
      params.push(filter.inspectorId);
    }
    if (filter.cityId !== null && filter.cityId !== undefined) {
      clauses.push('p.city_id = ?');
      params.push(filter.cityId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT ir.*, p.label AS property_label, p.locality AS property_locality, p.customer_id,
              c.name AS city_name,
              cu.full_name AS customer_name, iu.full_name AS inspector_name
       FROM inspection_reports ir
       INNER JOIN properties p ON p.id = ir.property_id
       LEFT JOIN cities c ON c.id = p.city_id
       INNER JOIN users cu ON cu.id = p.customer_id
       INNER JOIN users iu ON iu.id = ir.inspector_id
       ${where}
       ORDER BY ir.inspection_date DESC, ir.created_at DESC`,
      params
    );
    if (!rows.length) return [];
    const ids = rows.map((r) => Number(r.id));
    const [photos] = await this.pool.query<RowDataPacket[]>('SELECT * FROM inspection_photos WHERE report_id IN (?)', [ids]);
    return rows.map((r) => {
      const id = Number(r.id);
      return {
        id,
        bookingId: r.booking_id ? Number(r.booking_id) : null,
        propertyId: Number(r.property_id),
        propertyLabel: r.property_label,
        propertyLocality: r.property_locality,
        cityName: r.city_name || null,
        customerId: Number(r.customer_id),
        customerName: r.customer_name,
        inspectorId: Number(r.inspector_id),
        inspectorName: r.inspector_name,
        inspectionDate: formatDateOnly(new Date(r.inspection_date)),
        overallCondition: r.overall_condition,
        doorsWindowsStatus: r.doors_windows_status,
        electricalIssues: r.electrical_issues,
        plumbingIssues: r.plumbing_issues,
        waterLeakageStatus: r.water_leakage_status,
        cleanlinessStatus: r.cleanliness_status,
        generalObservations: r.general_observations,
        inspectorNotes: r.inspector_notes || '',
        photos: photos
          .filter((ph) => Number(ph.report_id) === id)
          .map((ph) => ({
            id: Number(ph.id),
            reportId: id,
            photoUrl: ph.photo_url,
            caption: ph.caption || '',
            createdAt: new Date(ph.created_at).toISOString(),
          })),
        createdAt: new Date(r.created_at).toISOString(),
      };
    });
  }

  async createInspectionReport(
    actor: SafeUser,
    input: {
      bookingId: number | null;
      propertyId: number;
      inspectionDate: string;
      overallCondition: InspectionCondition;
      doorsWindowsStatus: string;
      electricalIssues: string;
      plumbingIssues: string;
      waterLeakageStatus: string;
      cleanlinessStatus: string;
      generalObservations: string;
      inspectorNotes: string;
      photos: { photoUrl: string; caption: string }[];
    }
  ): Promise<InspectionReportRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [propRows] = await conn.query<RowDataPacket[]>(
        'SELECT id, customer_id, label, city_id FROM properties WHERE id = ? LIMIT 1',
        [input.propertyId]
      );
      if (!propRows.length) throw new Error('Property not found.');
      const propCityId = propRows[0].city_id !== null && propRows[0].city_id !== undefined ? Number(propRows[0].city_id) : null;
      if (actor.role === 'partner') {
        const [assigned] = input.bookingId
          ? await conn.query<RowDataPacket[]>(
              'SELECT id FROM bookings WHERE id = ? AND property_id = ? AND assigned_partner_id = ? LIMIT 1',
              [input.bookingId, input.propertyId, actor.id]
            )
          : await conn.query<RowDataPacket[]>(
              'SELECT id FROM bookings WHERE property_id = ? AND assigned_partner_id = ? LIMIT 1',
              [input.propertyId, actor.id]
            );
        if (!assigned.length) {
          throw new Error('Forbidden');
        }
      } else if (actor.role === 'city_admin') {
        const assignedCityId = actor.cityAdminProfile?.cityId ?? -1;
        if (propCityId === null || propCityId !== assignedCityId) {
          throw new Error('Forbidden: Property belongs to another city.');
        }
      } else if (actor.role !== 'admin') {
        throw new Error('Forbidden');
      }
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO inspection_reports
         (booking_id, property_id, inspector_id, inspection_date, overall_condition, doors_windows_status, electrical_issues, plumbing_issues, water_leakage_status, cleanliness_status, general_observations, inspector_notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.bookingId,
          input.propertyId,
          actor.id,
          input.inspectionDate,
          input.overallCondition,
          input.doorsWindowsStatus,
          input.electricalIssues,
          input.plumbingIssues,
          input.waterLeakageStatus,
          input.cleanlinessStatus,
          input.generalObservations,
          input.inspectorNotes,
        ]
      );
      for (const p of input.photos) {
        await conn.query('INSERT INTO inspection_photos (report_id, photo_url, caption) VALUES (?, ?, ?)', [
          res.insertId,
          p.photoUrl,
          p.caption,
        ]);
      }
      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          Number(propRows[0].customer_id),
          propCityId,
          'New Inspection Report Available',
          `${actor.fullName} published a ${input.overallCondition.toLowerCase()} report for ${propRows[0].label}.`.slice(0, 360),
        ]
      );
      if (actor.role === 'admin' || actor.role === 'city_admin') {
        await conn.query(
          "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'INSPECTION_CREATED', 'inspection_report', ?, ?)",
          [actor.id, res.insertId, `${propRows[0].label} (${input.overallCondition})`.slice(0, 360)]
        );
      }
      await conn.commit();
      const list = await this.listInspections({ cityId: actor.role === 'city_admin' ? (actor.cityAdminProfile?.cityId ?? -1) : undefined });
      return list.find((x) => x.id === res.insertId)!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async listInvoices(customerId?: number, scopedCityId?: number | null): Promise<InvoiceRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (customerId) {
      clauses.push('i.customer_id = ?');
      params.push(customerId);
    }
    if (scopedCityId !== null && scopedCityId !== undefined) {
      clauses.push('COALESCE(b.city_id, sp.city_id) = ?');
      params.push(scopedCityId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT i.*, u.full_name AS customer_name,
              COALESCE(b.city_id, sp.city_id) AS city_id,
              c.name AS city_name
       FROM invoices i
       INNER JOIN users u ON u.id = i.customer_id
       LEFT JOIN bookings b ON b.id = i.booking_id
       LEFT JOIN subscriptions s ON s.id = i.subscription_id
       LEFT JOIN properties sp ON sp.id = s.property_id
       LEFT JOIN cities c ON c.id = COALESCE(b.city_id, sp.city_id)
       ${where}
       ORDER BY i.created_at DESC`,
      params
    );
    if (!rows.length) return [];
    const ids = rows.map((r) => Number(r.id));
    const [pays] = await this.pool.query<RowDataPacket[]>(
      `SELECT p.*, vu.full_name AS verified_by_name FROM payments p
       LEFT JOIN users vu ON vu.id = p.verified_by
       WHERE p.invoice_id IN (?) ORDER BY p.created_at DESC`,
      [ids]
    );
    return rows.map((r) => {
      const id = Number(r.id);
      return {
        id,
        invoiceNumber: r.invoice_number,
        customerId: Number(r.customer_id),
        customerName: r.customer_name,
        bookingId: r.booking_id ? Number(r.booking_id) : null,
        subscriptionId: r.subscription_id ? Number(r.subscription_id) : null,
        cityId: r.city_id ? Number(r.city_id) : null,
        cityName: r.city_name || null,
        description: r.description,
        subtotal: Number(r.subtotal),
        taxAmount: Number(r.tax_amount),
        totalAmount: Number(r.total_amount),
        status: r.status,
        dueDate: formatDateOnly(new Date(r.due_date)),
        paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
        payments: pays
          .filter((p) => Number(p.invoice_id) === id)
          .map((p) => ({
            id: Number(p.id),
            invoiceId: id,
            customerId: Number(p.customer_id),
            amount: Number(p.amount),
            method: p.method,
            utrOrReference: p.utr_or_reference || '',
            verificationStatus: p.verification_status,
            verifiedByName: p.verified_by_name || null,
            verifiedAt: p.verified_at ? new Date(p.verified_at).toISOString() : null,
            notes: p.notes || '',
            createdAt: new Date(p.created_at).toISOString(),
          })),
      };
    });
  }

  async submitPayment(customer: SafeUser, invoiceId: number, method: PaymentMethod, utrOrReference: string, notes: string): Promise<InvoiceRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [invs] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM invoices WHERE id = ? AND customer_id = ? LIMIT 1 FOR UPDATE',
        [invoiceId, customer.id]
      );
      if (!invs.length) throw new Error('Invoice not found.');
      if (invs[0].status === 'Paid') throw new Error('Invoice is already paid.');
      await conn.query(
        "INSERT INTO payments (invoice_id, customer_id, amount, method, utr_or_reference, verification_status, notes) VALUES (?, ?, ?, ?, ?, 'Pending Verification', ?)",
        [invoiceId, customer.id, invs[0].total_amount, method, utrOrReference, notes]
      );
      await conn.query("UPDATE invoices SET status = 'Verification Pending' WHERE id = ?", [invoiceId]);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    const list = await this.listInvoices(customer.id);
    return list.find((i) => i.id === invoiceId)!;
  }

  async verifyPayment(admin: SafeUser, invoiceId: number, paymentId: number, approve: boolean, notes: string): Promise<InvoiceRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [invs] = await conn.query<RowDataPacket[]>(
        `SELECT i.*, COALESCE(b.city_id, sp.city_id) AS resolved_city_id
         FROM invoices i
         LEFT JOIN bookings b ON b.id = i.booking_id
         LEFT JOIN subscriptions s ON s.id = i.subscription_id
         LEFT JOIN properties sp ON sp.id = s.property_id
         WHERE i.id = ?
         LIMIT 1
         FOR UPDATE`,
        [invoiceId]
      );
      if (!invs.length) throw new Error('Invoice not found.');
      const inv = invs[0];
      const invCityId = inv.resolved_city_id !== null && inv.resolved_city_id !== undefined ? Number(inv.resolved_city_id) : null;
      if (admin.role === 'city_admin') {
        const assignedCityId = admin.cityAdminProfile?.cityId ?? -1;
        if (invCityId === null || invCityId !== assignedCityId) {
          throw new Error('Forbidden: Invoice belongs to another city.');
        }
      } else if (admin.role !== 'admin') {
        throw new Error('Forbidden');
      }
      const [pRows] = await conn.query<RowDataPacket[]>(
        'SELECT method, verification_status FROM payments WHERE id = ? AND invoice_id = ? LIMIT 1 FOR UPDATE',
        [paymentId, invoiceId]
      );
      if (!pRows.length) throw new Error('Payment record not found.');
      const payMethod = String(pRows[0].method) as PaymentMethod;
      const currentPayStatus = String(pRows[0].verification_status || '');

      if (currentPayStatus === 'Verified') {
        throw new Error('This payment has already been verified and cannot be verified or reversed again here.');
      }
      if (currentPayStatus === 'Rejected') {
        throw new Error('This payment has already been rejected. Please submit a new payment record.');
      }
      if (String(inv.status) === 'Paid') {
        throw new Error('This invoice is already paid and cannot be modified without an audited reversal.');
      }

      await conn.query(
        'UPDATE payments SET verification_status = ?, verified_by = ?, verified_at = NOW(), notes = COALESCE(?, notes) WHERE id = ? AND invoice_id = ?',
        [approve ? 'Verified' : 'Rejected', admin.id, notes || null, paymentId, invoiceId]
      );
      if (approve) {
        await conn.query("UPDATE invoices SET status = 'Paid', paid_at = NOW() WHERE id = ?", [invoiceId]);
        if (inv.subscription_id) {
          await conn.query("UPDATE subscriptions SET status = 'Active' WHERE id = ?", [inv.subscription_id]);
        }
        if (inv.booking_id) {
          const [earnRows] = await conn.query<RowDataPacket[]>(
            'SELECT * FROM provider_earnings WHERE booking_id = ? LIMIT 1 FOR UPDATE',
            [inv.booking_id]
          );
          if (earnRows.length > 0) {
            const e = earnRows[0];
            if (e.customer_payment_mode && e.customer_payment_mode !== 'unsettled') {
              throw new Error('Booking earning payment mode is already settled and cannot be overwritten.');
            }
            if (payMethod === 'upi_manual') {
              await conn.query(
                `UPDATE provider_earnings
                 SET customer_payment_mode = 'upi_platform',
                     platform_fee_status = 'collected',
                     platform_fee_settled_at = NOW()
                 WHERE id = ?`,
                [e.id]
              );
              await this.accrueManagerCommissionIfEligibleTx(conn, Number(e.id));
            } else if (payMethod === 'cash') {
              if (e.payment_status === 'Paid' || Number(e.settled_amount ?? 0) > 0) {
                throw new Error('Cannot mark booking as cash-collected after provider payout settlement has already begun.');
              }
              const providerEarning = Number(e.provider_earning);
              const platformComm = Number(e.platform_commission);
              await conn.query(
                `UPDATE provider_earnings
                 SET customer_payment_mode = 'cash_provider',
                     platform_fee_status = 'unsettled',
                     payment_status = 'Paid',
                     settled_amount = ?
                 WHERE id = ?`,
                [providerEarning, e.id]
              );
              if (platformComm > 0) {
                await conn.query(
                  `INSERT IGNORE INTO provider_cash_liabilities
                   (booking_id, earning_id, provider_id, city_id, gross_cash_received, platform_commission_due, amount_collected, status)
                   VALUES (?, ?, ?, ?, ?, ?, 0.00, 'outstanding')`,
                  [Number(inv.booking_id), Number(e.id), Number(e.provider_id), e.city_id ?? null, Number(e.gross_amount), platformComm]
                );
              }
            }
          }
        }
        await conn.query(
          'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
          [
            Number(inv.customer_id),
            invCityId,
            `Payment Verified: ${inv.invoice_number}`.slice(0, 140),
            `₹${inv.total_amount} verified. Thank you for choosing GharBondhu.`.slice(0, 360),
          ]
        );
      } else {
        await conn.query("UPDATE invoices SET status = 'Unpaid' WHERE id = ?", [invoiceId]);
        await conn.query(
          'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
          [
            Number(inv.customer_id),
            invCityId,
            `Payment Rejected: ${inv.invoice_number}`.slice(0, 140),
            (notes || 'Please verify your UTR reference or contact WhatsApp support.').slice(0, 360),
          ]
        );
      }
      await conn.query(
        'INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)',
        [admin.id, approve ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED', 'invoice', invoiceId, `${inv.invoice_number} — ₹${inv.total_amount}`.slice(0, 360)]
      );
      await conn.commit();
      const scoped = admin.role === 'city_admin' ? (admin.cityAdminProfile?.cityId ?? -1) : null;
      const list = await this.listInvoices(undefined, scoped);
      return list.find((i) => i.id === invoiceId)!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async listCommissions(partnerId?: number, scopedCityId?: number | null): Promise<PartnerCommissionRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (partnerId) {
      clauses.push('pc.partner_id = ?');
      params.push(partnerId);
    }
    if (scopedCityId !== null && scopedCityId !== undefined) {
      clauses.push('b.city_id = ?');
      params.push(scopedCityId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT pc.*, u.full_name AS partner_name, b.booking_code, b.city_id AS city_id, c.name AS city_name, s.name AS service_name
       FROM partner_commissions pc
       INNER JOIN users u ON u.id = pc.partner_id
       INNER JOIN bookings b ON b.id = pc.booking_id
       LEFT JOIN cities c ON c.id = b.city_id
       INNER JOIN services s ON s.id = b.service_id
       ${where}
       ORDER BY pc.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      partnerId: Number(r.partner_id),
      partnerName: r.partner_name,
      bookingId: Number(r.booking_id),
      bookingCode: r.booking_code,
      serviceName: r.service_name,
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name || null,
      grossAmount: Number(r.gross_amount),
      commissionRate: Number(r.commission_rate),
      platformFee: Number(r.platform_fee),
      partnerPayout: Number(r.partner_payout),
      payoutStatus: r.payout_status,
      paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async markCommissionPaid(admin: SafeUser, id: number): Promise<PartnerCommissionRecord | null> {
    if (admin.role !== 'admin') {
      throw new Error('Forbidden: Only Super Admin can mark legacy commissions paid.');
    }
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT id, payout_status, booking_id FROM partner_commissions WHERE id = ? LIMIT 1 FOR UPDATE',
        [id]
      );
      if (!rows.length) {
        await conn.rollback();
        return null;
      }
      if (String(rows[0].payout_status) === 'Paid') {
        throw new Error('This commission record is already marked Paid.');
      }
      await conn.query(
        "UPDATE partner_commissions SET payout_status = 'Paid', paid_at = NOW() WHERE id = ?",
        [id]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'COMMISSION_PAID', 'partner_commission', ?, ?)",
        [admin.id, id, `Marked commission #${id} paid`]
      );
      await conn.commit();
      const list = await this.listCommissions();
      return list.find((c) => c.id === id) || null;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async listComplaints(customerId?: number, scopedCityId?: number | null): Promise<ComplaintRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (customerId) {
      clauses.push('c.customer_id = ?');
      params.push(customerId);
    }
    if (scopedCityId !== null && scopedCityId !== undefined) {
      clauses.push('COALESCE(c.city_id, b.city_id) = ?');
      params.push(scopedCityId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT c.*, u.full_name AS customer_name, b.booking_code,
              COALESCE(c.city_id, b.city_id) AS resolved_city_id,
              ci.name AS city_name
       FROM complaints c
       INNER JOIN users u ON u.id = c.customer_id
       LEFT JOIN bookings b ON b.id = c.booking_id
       LEFT JOIN cities ci ON ci.id = COALESCE(c.city_id, b.city_id)
       ${where}
       ORDER BY c.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      customerId: Number(r.customer_id),
      customerName: r.customer_name,
      bookingId: r.booking_id ? Number(r.booking_id) : null,
      bookingCode: r.booking_code || null,
      cityId: r.resolved_city_id ? Number(r.resolved_city_id) : null,
      cityName: r.city_name || null,
      subject: r.subject,
      description: r.description,
      status: r.status,
      adminResponse: r.admin_response || '',
      resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async createComplaint(customer: SafeUser, input: { bookingId: number | null; subject: string; description: string }): Promise<ComplaintRecord> {
    let validBookingId: number | null = null;
    let bookingCityId: number | null = null;
    if (input.bookingId) {
      const [bRows] = await this.pool.query<RowDataPacket[]>(
        'SELECT id, city_id FROM bookings WHERE id = ? AND customer_id = ? LIMIT 1',
        [input.bookingId, customer.id]
      );
      if (!bRows.length) throw new Error('Selected booking not found.');
      validBookingId = Number(bRows[0].id);
      bookingCityId = bRows[0].city_id !== null && bRows[0].city_id !== undefined ? Number(bRows[0].city_id) : null;
    }
    const [res] = await this.pool.query<ResultSetHeader>(
      "INSERT INTO complaints (customer_id, booking_id, city_id, subject, description, status) VALUES (?, ?, ?, ?, ?, 'Open')",
      [customer.id, validBookingId, bookingCityId, input.subject, input.description]
    );
    const list = await this.listComplaints(customer.id);
    return list.find((c) => c.id === res.insertId)!;
  }

  async resolveComplaint(admin: SafeUser, id: number, status: ComplaintStatus, adminResponse: string): Promise<ComplaintRecord | null> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT c.id, c.customer_id, c.subject, COALESCE(c.city_id, b.city_id) AS resolved_city_id
         FROM complaints c
         LEFT JOIN bookings b ON b.id = c.booking_id
         WHERE c.id = ?
         LIMIT 1
         FOR UPDATE`,
        [id]
      );
      if (!rows.length) {
        await conn.rollback();
        return null;
      }
      const comp = rows[0];
      const compCityId = comp.resolved_city_id !== null && comp.resolved_city_id !== undefined ? Number(comp.resolved_city_id) : null;
      if (admin.role === 'city_admin') {
        if (!admin.cityAdminProfile?.permissions.canManageComplaints) {
          throw new Error('Forbidden: You are not authorized to manage complaints.');
        }
        const assignedCityId = admin.cityAdminProfile.cityId ?? -1;
        if (compCityId === null || compCityId !== assignedCityId) {
          throw new Error('Forbidden: Complaint belongs to another city.');
        }
      } else if (admin.role !== 'admin') {
        throw new Error('Forbidden');
      }
      await conn.query(
        "UPDATE complaints SET status = ?, admin_response = ?, resolved_at = IF(? IN ('Resolved','Closed'), NOW(), resolved_at) WHERE id = ?",
        [status, adminResponse, status, id]
      );
      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          Number(comp.customer_id),
          compCityId,
          `Ticket ${status}: ${comp.subject}`.slice(0, 140),
          (adminResponse || `Your support request is now ${status}.`).slice(0, 360),
        ]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'COMPLAINT_UPDATED', 'complaint', ?, ?)",
        [admin.id, id, `${comp.subject} → ${status}`.slice(0, 360)]
      );
      await conn.commit();
      const scoped = admin.role === 'city_admin' ? (admin.cityAdminProfile?.cityId ?? -1) : null;
      const list = await this.listComplaints(undefined, scoped);
      return list.find((c) => c.id === id) || null;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async addReview(customer: SafeUser, bookingId: number, rating: number, comment: string): Promise<void> {
    const [b] = await this.pool.query<RowDataPacket[]>(
      "SELECT * FROM bookings WHERE id = ? AND customer_id = ? AND status = 'Completed' LIMIT 1",
      [bookingId, customer.id]
    );
    if (!b.length) throw new Error('Only completed bookings can be reviewed.');
    await this.pool.query(
      `INSERT INTO reviews (booking_id, customer_id, partner_id, rating, comment, moderation_status)
       VALUES (?, ?, ?, ?, ?, 'pending')
       ON DUPLICATE KEY UPDATE
         rating = VALUES(rating),
         comment = VALUES(comment),
         moderation_status = 'pending',
         admin_remarks = NULL,
         moderated_by = NULL,
         moderated_at = NULL`,
      [bookingId, customer.id, b[0].assigned_partner_id || null, rating, comment]
    );
  }

  async getRecentPublicReviews(cityId?: number | null): Promise<{
    id: number;
    customerName: string;
    cityName: string;
    serviceName: string;
    providerName: string;
    rating: number;
    comment: string;
    createdAt: string;
  }[]> {
    const params: unknown[] = [];
    let where = "b.status = 'Completed' AND r.moderation_status = 'approved' AND r.rating BETWEEN 1 AND 5";
    if (cityId !== null && cityId !== undefined) {
      where += ' AND b.city_id = ?';
      params.push(cityId);
    }
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT r.id, cu.full_name AS customer_name, c.name AS city_name, s.name AS service_name,
              pu.full_name AS provider_name, r.rating, r.comment, r.created_at
       FROM reviews r
       INNER JOIN bookings b ON b.id = r.booking_id AND b.status = 'Completed'
       INNER JOIN services s ON s.id = b.service_id
       INNER JOIN users cu ON cu.id = r.customer_id
       LEFT JOIN users pu ON pu.id = r.partner_id
       LEFT JOIN cities c ON c.id = b.city_id
       WHERE ${where}
       ORDER BY r.created_at DESC
       LIMIT 6`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      customerName: String(r.customer_name || 'Customer').split(' ')[0],
      cityName: r.city_name || 'Assam',
      serviceName: String(r.service_name),
      providerName: r.provider_name || 'Verified Provider',
      rating: Number(r.rating),
      comment: String(r.comment || ''),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async listPartnerReviews(partnerId: number): Promise<{
    bookingCode: string;
    serviceName: string;
    customerName: string;
    rating: number;
    comment: string;
    createdAt: string;
  }[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT b.booking_code, s.name AS service_name, cu.full_name AS customer_name,
              r.rating, r.comment, r.created_at
       FROM reviews r
       INNER JOIN bookings b ON b.id = r.booking_id AND b.status = 'Completed'
       INNER JOIN services s ON s.id = b.service_id
       INNER JOIN users cu ON cu.id = r.customer_id
       WHERE r.partner_id = ? AND r.moderation_status = 'approved' AND r.rating BETWEEN 1 AND 5
       ORDER BY r.created_at DESC`,
      [partnerId]
    );
    return rows.map((r) => ({
      bookingCode: String(r.booking_code),
      serviceName: String(r.service_name),
      customerName: String(r.customer_name || 'Customer'),
      rating: Number(r.rating),
      comment: String(r.comment || ''),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async getOverviewStats(scopedCityId?: number | null): Promise<AdminOverviewStats> {
    const isScoped = scopedCityId !== null && scopedCityId !== undefined;
    const [[cust]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? `SELECT COUNT(DISTINCT u.id) AS c FROM users u
           WHERE u.role = 'customer'
             AND (EXISTS (SELECT 1 FROM properties p WHERE p.customer_id = u.id AND p.city_id = ?)
               OR EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id = u.id AND b.city_id = ?))`
        : "SELECT COUNT(*) AS c FROM users WHERE role = 'customer'",
      isScoped ? [scopedCityId, scopedCityId] : []
    );
    const [[prop]] = await this.pool.query<RowDataPacket[]>(
      isScoped ? 'SELECT COUNT(*) AS c FROM properties WHERE city_id = ?' : 'SELECT COUNT(*) AS c FROM properties',
      isScoped ? [scopedCityId] : []
    );
    const [[bk]] = await this.pool.query<RowDataPacket[]>(
      isScoped ? 'SELECT COUNT(*) AS c FROM bookings WHERE city_id = ?' : 'SELECT COUNT(*) AS c FROM bookings',
      isScoped ? [scopedCityId] : []
    );
    const [[pbk]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? "SELECT COUNT(*) AS c FROM bookings WHERE status IN ('Pending','Confirmed','Rejected') AND city_id = ?"
        : "SELECT COUNT(*) AS c FROM bookings WHERE status IN ('Pending','Confirmed','Rejected')",
      isScoped ? [scopedCityId] : []
    );
    const [[sub]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? `SELECT COUNT(*) AS c FROM subscriptions s
           INNER JOIN properties p ON p.id = s.property_id
           WHERE s.status = 'Active' AND p.city_id = ?`
        : "SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'Active'",
      isScoped ? [scopedCityId] : []
    );
    const [[rev]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? `SELECT COALESCE(SUM(i.total_amount),0) AS s
           FROM invoices i
           LEFT JOIN bookings b ON b.id = i.booking_id
           LEFT JOIN subscriptions s ON s.id = i.subscription_id
           LEFT JOIN properties sp ON sp.id = s.property_id
           WHERE i.status = 'Paid'
             AND COALESCE(b.city_id, sp.city_id) = ?
             AND MONTH(COALESCE(i.paid_at, i.created_at)) = MONTH(NOW())
             AND YEAR(COALESCE(i.paid_at, i.created_at)) = YEAR(NOW())`
        : "SELECT COALESCE(SUM(total_amount),0) AS s FROM invoices WHERE status = 'Paid' AND MONTH(COALESCE(paid_at, created_at)) = MONTH(NOW()) AND YEAR(COALESCE(paid_at, created_at)) = YEAR(NOW())",
      isScoped ? [scopedCityId] : []
    );
    const [[comm]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? 'SELECT COALESCE(SUM(platform_commission),0) AS s FROM provider_earnings WHERE city_id = ?'
        : 'SELECT COALESCE(SUM(platform_commission),0) AS s FROM provider_earnings',
      isScoped ? [scopedCityId] : []
    );
    const [[pp]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? "SELECT COUNT(*) AS c FROM partner_profiles WHERE approval_status = 'pending' AND city_id = ?"
        : "SELECT COUNT(*) AS c FROM partner_profiles WHERE approval_status = 'pending'",
      isScoped ? [scopedCityId] : []
    );
    const [[oc]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? `SELECT COUNT(*) AS c FROM complaints c
           LEFT JOIN bookings b ON b.id = c.booking_id
           WHERE c.status IN ('Open','In Review') AND COALESCE(c.city_id, b.city_id) = ?`
        : "SELECT COUNT(*) AS c FROM complaints WHERE status IN ('Open','In Review')",
      isScoped ? [scopedCityId] : []
    );
    const [[pay]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? `SELECT COUNT(*) AS c FROM invoices i
           LEFT JOIN bookings b ON b.id = i.booking_id
           LEFT JOIN subscriptions s ON s.id = i.subscription_id
           LEFT JOIN properties sp ON sp.id = s.property_id
           WHERE i.status = 'Verification Pending' AND COALESCE(b.city_id, sp.city_id) = ?`
        : "SELECT COUNT(*) AS c FROM invoices WHERE status = 'Verification Pending'",
      isScoped ? [scopedCityId] : []
    );
    const [[citiesCount]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? 'SELECT COUNT(*) AS c FROM cities WHERE is_active = 1 AND id = ?'
        : 'SELECT COUNT(*) AS c FROM cities WHERE is_active = 1',
      isScoped ? [scopedCityId] : []
    );
    const [[provCount]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? `SELECT COUNT(*) AS c FROM users u
           INNER JOIN partner_profiles pp ON pp.user_id = u.id
           WHERE u.role = 'partner' AND pp.city_id = ?`
        : "SELECT COUNT(*) AS c FROM users WHERE role = 'partner'",
      isScoped ? [scopedCityId] : []
    );
    const [[areaReq]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? "SELECT COUNT(*) AS c FROM service_area_requests WHERE status = 'Open' AND city_id = ?"
        : "SELECT COUNT(*) AS c FROM service_area_requests WHERE status = 'Open'",
      isScoped ? [scopedCityId] : []
    );
    const [[revPending]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? `SELECT COUNT(*) AS c FROM reviews r INNER JOIN bookings b ON b.id = r.booking_id WHERE r.moderation_status = 'pending' AND b.city_id = ?`
        : "SELECT COUNT(*) AS c FROM reviews WHERE moderation_status = 'pending'",
      isScoped ? [scopedCityId] : []
    );
    const [[payoutReqPending]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? "SELECT COUNT(*) AS c FROM provider_payout_requests WHERE status IN ('Pending','Approved','Processing') AND city_id = ?"
        : "SELECT COUNT(*) AS c FROM provider_payout_requests WHERE status IN ('Pending','Approved','Processing')",
      isScoped ? [scopedCityId] : []
    );
    const [[cashDue]] = await this.pool.query<RowDataPacket[]>(
      isScoped
        ? "SELECT COALESCE(SUM(platform_commission_due - amount_collected),0) AS s FROM provider_cash_liabilities WHERE status IN ('outstanding','partially_collected') AND city_id = ?"
        : "SELECT COALESCE(SUM(platform_commission_due - amount_collected),0) AS s FROM provider_cash_liabilities WHERE status IN ('outstanding','partially_collected')",
      isScoped ? [scopedCityId] : []
    );
    let legacyReviewCount = 0;
    if (!isScoped) {
      const [[lp]] = await this.pool.query<RowDataPacket[]>('SELECT COUNT(*) AS c FROM properties WHERE needs_location_review = 1');
      const [[lb]] = await this.pool.query<RowDataPacket[]>('SELECT COUNT(*) AS c FROM bookings WHERE needs_location_review = 1');
      const [[lpp]] = await this.pool.query<RowDataPacket[]>('SELECT COUNT(*) AS c FROM partner_profiles WHERE needs_location_review = 1');
      legacyReviewCount = Number(lp.c) + Number(lb.c) + Number(lpp.c);
    }
    return {
      totalCustomers: Number(cust.c),
      totalProperties: Number(prop.c),
      totalBookings: Number(bk.c),
      pendingBookings: Number(pbk.c),
      activeSubscriptions: Number(sub.c),
      monthlyRevenue: Number(rev.s),
      totalPlatformCommission: Number(comm.s),
      pendingPartnerApprovals: Number(pp.c),
      openComplaints: Number(oc.c),
      pendingPayments: Number(pay.c),
      activeCities: Number(citiesCount.c),
      totalProviders: Number(provCount.c),
      openAreaRequests: Number(areaReq.c),
      legacyReviewCount,
      pendingReviews: Number(revPending.c),
      pendingPayoutRequests: Number(payoutReqPending.c),
      outstandingCashCollection: roundCurrency(Number(cashDue.s)),
    };
  }

  // ---------- GharBondhu Multi-City Marketplace Methods (MySQL) ----------
  async listStates(): Promise<StateRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM states WHERE is_active = 1 ORDER BY name ASC');
    return rows.map((r) => ({
      id: Number(r.id),
      country: r.country,
      name: r.name,
      code: r.code || '',
      isActive: Boolean(r.is_active),
    }));
  }

  async listCities(includeInactive = false): Promise<CityRecord[]> {
    const [cityRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT c.*, s.name AS state_name, s.country
       FROM cities c JOIN states s ON s.id = c.state_id
       ${includeInactive ? '' : 'WHERE c.is_active = 1'}
       ORDER BY c.launch_order ASC, c.name ASC`
    );
    const [areaRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT sa.* FROM service_areas sa ${includeInactive ? '' : 'WHERE sa.is_active = 1'} ORDER BY sa.name ASC`
    );
    const [pinRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM pincodes WHERE is_active = 1');

    const pinsByArea = new Map<number, string[]>();
    for (const p of pinRows) {
      const aid = Number(p.service_area_id);
      const arr = pinsByArea.get(aid) || [];
      arr.push(String(p.code));
      pinsByArea.set(aid, arr);
    }

    return cityRows.map((c) => {
      const cid = Number(c.id);
      const areas: ServiceAreaRecord[] = areaRows
        .filter((a) => Number(a.city_id) === cid)
        .map((a) => ({
          id: Number(a.id),
          cityId: cid,
          name: a.name,
          slug: a.slug,
          isActive: Boolean(a.is_active),
          pincodes: pinsByArea.get(Number(a.id)) || [],
        }));
      return {
        id: cid,
        stateId: Number(c.state_id),
        stateName: c.state_name,
        country: c.country,
        name: c.name,
        slug: c.slug,
        isActive: Boolean(c.is_active),
        launchOrder: Number(c.launch_order),
        areas,
      };
    });
  }

  async upsertCity(admin: SafeUser, id: number | null, input: { stateId?: number; name: string; isActive: boolean; launchOrder?: number }): Promise<CityRecord> {
    const slug = slugify(input.name);
    if (id) {
      await this.pool.query('UPDATE cities SET name=?, slug=?, is_active=?, launch_order=COALESCE(?, launch_order) WHERE id=?', [
        input.name.trim(),
        slug,
        input.isActive ? 1 : 0,
        input.launchOrder ?? null,
        id,
      ]);
      await this.addLog(admin.id, admin.fullName, 'CITY_UPDATED', 'city', id, `${input.name} updated`);
      const list = await this.listCities(true);
      return list.find((c) => c.id === id)!;
    }
    const [res] = await this.pool.query<ResultSetHeader>(
      'INSERT INTO cities (state_id, name, slug, is_active, launch_order) VALUES (?, ?, ?, ?, ?)',
      [input.stateId || 1, input.name.trim(), slug, input.isActive ? 1 : 0, input.launchOrder ?? 100]
    );
    await this.pool.query(
      'INSERT IGNORE INTO city_services (city_id, service_id, is_available) SELECT ?, id, 1 FROM services WHERE is_active = 1',
      [res.insertId]
    );
    await this.pool.query(
      'INSERT IGNORE INTO city_service_pricing (city_id, service_id, starting_price, pricing_type, is_available) SELECT ?, id, base_price, pricing_type, 1 FROM services WHERE is_active = 1',
      [res.insertId]
    );
    await this.addLog(admin.id, admin.fullName, 'CITY_CREATED', 'city', res.insertId, `Added city ${input.name}`);
    const list = await this.listCities(true);
    return list.find((c) => c.id === res.insertId)!;
  }

  async addOrUpdateServiceArea(
    admin: SafeUser,
    cityId: number,
    areaId: number | null,
    input: { name: string; pincodes: string[]; isActive: boolean }
  ): Promise<ServiceAreaRecord> {
    const slug = slugify(input.name);
    let targetId = areaId;
    if (areaId) {
      await this.pool.query('UPDATE service_areas SET name=?, slug=?, is_active=? WHERE id=? AND city_id=?', [
        input.name.trim(),
        slug,
        input.isActive ? 1 : 0,
        areaId,
        cityId,
      ]);
    } else {
      const [res] = await this.pool.query<ResultSetHeader>(
        'INSERT INTO service_areas (city_id, name, slug, is_active) VALUES (?, ?, ?, ?)',
        [cityId, input.name.trim(), slug, input.isActive ? 1 : 0]
      );
      targetId = res.insertId;
    }
    const cleanPins = Array.from(new Set(input.pincodes.map((p) => p.trim()).filter((p) => /^\d{6}$/.test(p))));
    if (targetId && cleanPins.length > 0) {
      for (const pin of cleanPins) {
        await this.pool.query(
          'INSERT IGNORE INTO pincodes (city_id, service_area_id, code, is_active) VALUES (?, ?, ?, 1)',
          [cityId, targetId, pin]
        );
      }
    }
    await this.addLog(admin.id, admin.fullName, areaId ? 'AREA_UPDATED' : 'AREA_CREATED', 'service_area', targetId || null, input.name);
    return { id: targetId!, cityId, name: input.name.trim(), slug, isActive: input.isActive, pincodes: cleanPins };
  }

  async listCityAdmins(): Promise<CityAdminRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT ca.*, u.full_name, u.email, u.phone, c.name AS city_name, cmcr.commission_percent AS city_default_rate
       FROM city_admins ca
       JOIN users u ON u.id = ca.user_id
       JOIN cities c ON c.id = ca.city_id
       LEFT JOIN city_manager_commission_rates cmcr ON cmcr.city_id = ca.city_id
       ORDER BY ca.created_at DESC`
    );
    return rows.map((r) => {
      const individual = r.commission_rate !== null && r.commission_rate !== undefined ? Number(r.commission_rate) : null;
      const cityDef = r.city_default_rate !== null && r.city_default_rate !== undefined ? Number(r.city_default_rate) : 0;
      return {
        id: Number(r.id),
        userId: Number(r.user_id),
        fullName: r.full_name,
        email: r.email,
        phone: r.phone,
        cityId: Number(r.city_id),
        cityName: r.city_name,
        permissions: {
          canApproveProviders: Boolean(r.can_approve_providers),
          canManagePricing: Boolean(r.can_manage_pricing),
          canManageComplaints: Boolean(r.can_manage_complaints),
        },
        commissionRate: individual,
        effectiveCommissionRate: individual !== null ? individual : cityDef,
        isActive: Boolean(r.is_active),
        createdAt: new Date(r.created_at).toISOString(),
      };
    });
  }

  async createCityAdmin(
    superAdmin: SafeUser,
    input: { fullName: string; email: string; phone: string; password: string; cityId: number; permissions: CityAdminPermissions; commissionRate?: number | null }
  ): Promise<CityAdminRecord> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can create City Admins.');
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [uRes] = await conn.query<ResultSetHeader>(
        "INSERT INTO users (full_name, email, phone, password_hash, role, is_active) VALUES (?, ?, ?, ?, 'city_admin', 1)",
        [input.fullName.trim(), input.email.trim().toLowerCase(), input.phone.trim(), passwordHash]
      );
      const rateVal = input.commissionRate !== undefined && input.commissionRate !== null ? roundCurrency(input.commissionRate) : null;
      const [caRes] = await conn.query<ResultSetHeader>(
        'INSERT INTO city_admins (user_id, city_id, can_approve_providers, can_manage_pricing, can_manage_complaints, commission_rate, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
        [
          uRes.insertId,
          input.cityId,
          input.permissions.canApproveProviders ? 1 : 0,
          input.permissions.canManagePricing ? 1 : 0,
          input.permissions.canManageComplaints ? 1 : 0,
          rateVal,
          superAdmin.id,
        ]
      );
      await conn.commit();
      await this.addLog(superAdmin.id, superAdmin.fullName, 'CITY_ADMIN_CREATED', 'city_admin', caRes.insertId, input.fullName);
      const list = await this.listCityAdmins();
      return list.find((a) => a.id === caRes.insertId)!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async updateCityAdmin(
    superAdmin: SafeUser,
    id: number,
    patch: { cityId?: number; permissions?: CityAdminPermissions; isActive?: boolean; commissionRate?: number | null }
  ): Promise<CityAdminRecord> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can update City Admins.');
    await this.pool.query(
      `UPDATE city_admins SET
        city_id = COALESCE(?, city_id),
        can_approve_providers = COALESCE(?, can_approve_providers),
        can_manage_pricing = COALESCE(?, can_manage_pricing),
        can_manage_complaints = COALESCE(?, can_manage_complaints),
        is_active = COALESCE(?, is_active)
       WHERE id = ?`,
      [
        patch.cityId ?? null,
        patch.permissions ? (patch.permissions.canApproveProviders ? 1 : 0) : null,
        patch.permissions ? (patch.permissions.canManagePricing ? 1 : 0) : null,
        patch.permissions ? (patch.permissions.canManageComplaints ? 1 : 0) : null,
        patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : null,
        id,
      ]
    );
    if (patch.commissionRate !== undefined) {
      await this.pool.query('UPDATE city_admins SET commission_rate = ? WHERE id = ?', [
        patch.commissionRate === null ? null : roundCurrency(patch.commissionRate),
        id,
      ]);
    }
    const list = await this.listCityAdmins();
    const rec = list.find((a) => a.id === id);
    if (!rec) throw new Error('City Admin not found.');
    if (patch.isActive !== undefined) {
      await this.pool.query('UPDATE users SET is_active = ? WHERE id = ?', [patch.isActive ? 1 : 0, rec.userId]);
    }
    return rec;
  }

  async deleteCityAdmin(superAdmin: SafeUser, id: number): Promise<boolean> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can remove City Admins.');
    const [rows] = await this.pool.query<RowDataPacket[]>('SELECT user_id FROM city_admins WHERE id = ?', [id]);
    if (!rows.length) return false;
    await this.pool.query('UPDATE users SET is_active = 0 WHERE id = ?', [rows[0].user_id]);
    await this.pool.query('DELETE FROM city_admins WHERE id = ?', [id]);
    await this.addLog(superAdmin.id, superAdmin.fullName, 'CITY_ADMIN_REMOVED', 'city_admin', id, 'Removed city admin');
    return true;
  }

  async listCityServicePricing(cityId?: number): Promise<CityServicePricingRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT c.id AS city_id, c.name AS city_name, s.id AS service_id, s.name AS service_name, s.category,
              COALESCE(csp.is_available, cs.is_available, 1) AS is_available,
              COALESCE(csp.starting_price, s.base_price) AS starting_price,
              COALESCE(csp.pricing_type, s.pricing_type) AS pricing_type
       FROM cities c
       CROSS JOIN services s
       LEFT JOIN city_service_pricing csp ON csp.city_id = c.id AND csp.service_id = s.id
       LEFT JOIN city_services cs ON cs.city_id = c.id AND cs.service_id = s.id
       ${cityId ? 'WHERE c.id = ?' : ''}
       ORDER BY c.launch_order ASC, s.sort_order ASC`,
      cityId ? [cityId] : []
    );
    return rows.map((r) => ({
      cityId: Number(r.city_id),
      cityName: r.city_name,
      serviceId: Number(r.service_id),
      serviceName: r.service_name,
      category: r.category,
      isAvailable: Boolean(Number(r.is_available)),
      startingPrice: Number(r.starting_price),
      pricingType: (r.pricing_type || 'fixed') as PricingType,
    }));
  }

  async upsertCityServicePricing(
    actor: SafeUser,
    input: { cityId: number; serviceId: number; isAvailable: boolean; startingPrice: number; pricingType: PricingType }
  ): Promise<CityServicePricingRecord> {
    if (actor.role === 'city_admin') {
      if (!actor.cityAdminProfile?.permissions.canManagePricing) {
        throw new Error('Forbidden: You are not authorized to edit city pricing.');
      }
      if (input.cityId !== actor.cityAdminProfile.cityId) {
        throw new Error('Forbidden: You can only edit pricing for your assigned city.');
      }
    } else if (actor.role !== 'admin') {
      throw new Error('Forbidden');
    }

    const availableFlag = input.isAvailable ? 1 : 0;
    const conn = await this.pool.getConnection();
    let cityName = `City ${input.cityId}`;
    let serviceName = `Service #${input.serviceId}`;
    try {
      await conn.beginTransaction();
      const [cityRows] = await conn.query<RowDataPacket[]>('SELECT id, name FROM cities WHERE id = ? LIMIT 1', [
        input.cityId,
      ]);
      const [svcRows] = await conn.query<RowDataPacket[]>('SELECT id, name FROM services WHERE id = ? LIMIT 1', [
        input.serviceId,
      ]);
      if (!cityRows.length || !svcRows.length) {
        throw new Error('City or service not found.');
      }
      cityName = String(cityRows[0].name);
      serviceName = String(svcRows[0].name);

      await conn.query(
        `INSERT INTO city_service_pricing (city_id, service_id, starting_price, pricing_type, is_available)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           starting_price = VALUES(starting_price),
           pricing_type = VALUES(pricing_type),
           is_available = VALUES(is_available)`,
        [input.cityId, input.serviceId, input.startingPrice, input.pricingType, availableFlag]
      );
      await conn.query(
        `INSERT INTO city_services (city_id, service_id, is_available)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE is_available = VALUES(is_available)`,
        [input.cityId, input.serviceId, availableFlag]
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    await this.addLog(
      actor.id,
      actor.fullName,
      'CITY_PRICING_UPDATED',
      'city_service_pricing',
      input.serviceId,
      `${serviceName} in ${cityName}: ₹${input.startingPrice} (${input.isAvailable ? 'available' : 'unavailable'})`
    );
    const list = await this.listCityServicePricing(input.cityId);
    return list.find((r) => r.serviceId === input.serviceId)!;
  }

  async listServicesForLocation(cityId?: number | null): Promise<ServiceRecord[]> {
    const base = await this.listServices(false);
    if (!cityId) return base;
    const pricing = await this.listCityServicePricing(cityId);
    const pMap = new Map(pricing.map((p) => [p.serviceId, p]));
    return base.map((s) => {
      const info = pMap.get(s.id);
      return {
        ...s,
        cityPrice: info ? info.startingPrice : s.basePrice,
        pricingType: info ? info.pricingType : s.pricingType,
        isAvailableInCity: info ? info.isAvailable : true,
      };
    });
  }

  async listPublicProviders(filters: {
    cityId?: number;
    serviceAreaId?: number;
    serviceId?: number;
    category?: string;
    q?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    availableOnly?: boolean;
  }): Promise<PublicProviderCard[]> {
    const params: unknown[] = [];
    let where = "u.role = 'partner' AND u.is_active = 1 AND pp.approval_status = 'approved'";
    if (filters.availableOnly) where += " AND pp.availability_status = 'available'";
    if (filters.cityId) {
      where += ' AND pp.city_id = ?';
      params.push(filters.cityId);
    }
    if (filters.serviceAreaId) {
      where += " AND EXISTS (SELECT 1 FROM provider_service_areas psa WHERE psa.provider_id = u.id AND psa.service_area_id = ? AND psa.approval_status = 'approved')";
      params.push(filters.serviceAreaId);
    }
    if (filters.serviceId) {
      where += ' AND EXISTS (SELECT 1 FROM provider_services ps WHERE ps.provider_id = u.id AND ps.service_id = ? AND ps.is_active = 1)';
      params.push(filters.serviceId);
    }
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, pp.profile_photo_url, pp.primary_skill, pp.experience_years, pp.bio,
              pp.city_id, c.name AS city_name, pp.working_hours, pp.availability_status,
              COALESCE(rev.rating_avg, 0) AS rating_avg,
              COALESCE(rev.rating_count, 0) AS rating_count,
              (SELECT COUNT(*) FROM bookings b WHERE b.assigned_partner_id = u.id AND b.status = 'Completed') AS completed_jobs
       FROM users u
       JOIN partner_profiles pp ON pp.user_id = u.id
       LEFT JOIN cities c ON c.id = pp.city_id
       LEFT JOIN (
         SELECT r.partner_id,
                AVG(r.rating) AS rating_avg,
                COUNT(*) AS rating_count
         FROM reviews r
         INNER JOIN bookings rb ON rb.id = r.booking_id AND rb.status = 'Completed'
         WHERE r.partner_id IS NOT NULL AND r.moderation_status = 'approved' AND r.rating BETWEEN 1 AND 5
         GROUP BY r.partner_id
       ) rev ON rev.partner_id = u.id
       WHERE ${where}
       ORDER BY rating_avg DESC, completed_jobs DESC`,
      params
    );

    const providerIds = rows.map((r) => Number(r.id));
    const approvedAreasByProvider = new Map<number, string[]>();
    if (providerIds.length > 0) {
      const [areaRows] = await this.pool.query<RowDataPacket[]>(
        `SELECT psa.provider_id, sa.name
         FROM provider_service_areas psa
         INNER JOIN service_areas sa ON sa.id = psa.service_area_id
         WHERE psa.provider_id IN (?) AND psa.approval_status = 'approved'
         ORDER BY sa.name ASC`,
        [providerIds]
      );
      for (const ar of areaRows) {
        const pid = Number(ar.provider_id);
        const list = approvedAreasByProvider.get(pid);
        if (list) {
          list.push(String(ar.name));
        } else {
          approvedAreasByProvider.set(pid, [String(ar.name)]);
        }
      }
    }

    return rows.map((r) => ({
      id: Number(r.id),
      fullName: r.full_name,
      profilePhotoUrl: r.profile_photo_url || null,
      primarySkill: r.primary_skill,
      experienceYears: Number(r.experience_years || 0),
      bio: r.bio || '',
      cityId: Number(r.city_id || 0),
      cityName: r.city_name || 'Assam',
      approvedAreaNames: approvedAreasByProvider.get(Number(r.id)) || [],
      serviceIds: [],
      serviceNames: [],
      startingPrice: 0,
      pricingType: 'fixed',
      workingHours: r.working_hours || '08:00 - 19:00',
      availabilityStatus: (r.availability_status || 'available') as ProviderAvailabilityStatus,
      ratingAvg: Number(Number(r.rating_avg || 0).toFixed(1)),
      ratingCount: Number(r.rating_count || 0),
      completedJobs: Number(r.completed_jobs || 0),
      isVerified: true,
    }));
  }

  async getPublicProviderProfile(providerId: number): Promise<PublicProviderProfile | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, pp.profile_photo_url, pp.primary_skill, pp.experience_years, pp.bio,
              pp.city_id, c.name AS city_name, pp.working_hours, pp.availability_status,
              (SELECT COUNT(*) FROM bookings b WHERE b.assigned_partner_id = u.id AND b.status = 'Completed') AS completed_jobs
       FROM users u
       JOIN partner_profiles pp ON pp.user_id = u.id
       LEFT JOIN cities c ON c.id = pp.city_id
       WHERE u.id = ? AND u.role = 'partner' AND u.is_active = 1 AND pp.approval_status = 'approved'
       LIMIT 1`,
      [providerId]
    );
    if (!rows.length) return null;
    const r = rows[0];
    const [areaRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT sa.name
       FROM provider_service_areas psa
       INNER JOIN service_areas sa ON sa.id = psa.service_area_id
       WHERE psa.provider_id = ? AND psa.approval_status = 'approved'
       ORDER BY sa.name ASC`,
      [providerId]
    );
    const [svcRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT ps.service_id, s.name AS service_name, s.category, s.price_unit, s.base_price,
              COALESCE(ps.custom_price, csp.starting_price, s.base_price) AS resolved_price,
              COALESCE(ps.pricing_type, csp.pricing_type, s.pricing_type) AS resolved_pricing_type
       FROM provider_services ps
       INNER JOIN services s ON s.id = ps.service_id
       LEFT JOIN city_service_pricing csp ON csp.city_id = ? AND csp.service_id = ps.service_id
       WHERE ps.provider_id = ? AND ps.is_active = 1 AND s.is_active = 1
       ORDER BY s.sort_order ASC, s.name ASC`,
      [r.city_id || 0, providerId]
    );
    const [slotRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT day_of_week, start_time, end_time, is_available
       FROM provider_availability_slots
       WHERE provider_id = ?
       ORDER BY day_of_week ASC`,
      [providerId]
    );
    const [revRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT rv.id, u.full_name AS customer_name, c.name AS city_name, s.name AS service_name,
              rv.rating, rv.comment, rv.created_at
       FROM reviews rv
       INNER JOIN bookings b ON b.id = rv.booking_id AND b.status = 'Completed'
       INNER JOIN users u ON u.id = rv.customer_id
       LEFT JOIN services s ON s.id = b.service_id
       LEFT JOIN cities c ON c.id = b.city_id
       WHERE rv.partner_id = ? AND rv.moderation_status = 'approved' AND rv.rating BETWEEN 1 AND 5
       ORDER BY rv.created_at DESC
       LIMIT 20`,
      [providerId]
    );

    const servicesOffered = svcRows.map((sr) => ({
      serviceId: Number(sr.service_id),
      serviceName: String(sr.service_name),
      category: String(sr.category),
      price: Number(sr.resolved_price || 0),
      pricingType: (sr.resolved_pricing_type || 'fixed') as PricingType,
      priceUnit: String(sr.price_unit || 'per visit'),
    }));
    const reviews = revRows.map((rv) => ({
      id: Number(rv.id),
      customerName: String(rv.customer_name || 'Customer').split(' ')[0],
      cityName: String(rv.city_name || r.city_name || 'Assam'),
      serviceName: String(rv.service_name || 'Home Service'),
      rating: Number(rv.rating),
      comment: String(rv.comment || ''),
      createdAt: rv.created_at instanceof Date ? rv.created_at.toISOString() : String(rv.created_at || ''),
    }));
    const ratingCount = reviews.length;
    const ratingAvg = ratingCount > 0 ? Number((reviews.reduce((sum, x) => sum + x.rating, 0) / ratingCount).toFixed(1)) : 0;
    const firstOffer = servicesOffered[0];

    return {
      id: Number(r.id),
      fullName: String(r.full_name),
      profilePhotoUrl: r.profile_photo_url || null,
      primarySkill: String(r.primary_skill || ''),
      experienceYears: Number(r.experience_years || 0),
      bio: String(r.bio || ''),
      cityId: Number(r.city_id || 0),
      cityName: String(r.city_name || 'Assam'),
      approvedAreaNames: areaRows.map((ar) => String(ar.name)),
      serviceIds: servicesOffered.map((s) => s.serviceId),
      serviceNames: servicesOffered.map((s) => s.serviceName),
      startingPrice: firstOffer?.price ?? 0,
      pricingType: firstOffer?.pricingType ?? 'fixed',
      workingHours: String(r.working_hours || '08:00 - 19:00'),
      availabilityStatus: (r.availability_status || 'available') as ProviderAvailabilityStatus,
      ratingAvg,
      ratingCount,
      completedJobs: Number(r.completed_jobs || 0),
      isVerified: true,
      servicesOffered,
      availabilitySlots: slotRows.map((sl) => ({
        dayOfWeek: Number(sl.day_of_week),
        startTime: String(sl.start_time),
        endTime: String(sl.end_time),
        isAvailable: Boolean(sl.is_available),
      })),
      reviews,
    };
  }

  async listCommissionRules(): Promise<CommissionRuleRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT r.*, c.name AS city_name, u.full_name AS provider_name
       FROM platform_commission_rules r
       LEFT JOIN cities c ON c.id = r.city_id
       LEFT JOIN users u ON u.id = r.provider_id
       ORDER BY r.id DESC`
    );
    return rows.map((r) => ({
      id: Number(r.id),
      scope: r.scope as CommissionScope,
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name || null,
      category: r.category || null,
      providerId: r.provider_id ? Number(r.provider_id) : null,
      providerName: r.provider_name || null,
      platformPercent: Number(r.platform_percent),
      providerPercent: Number(r.provider_percent),
      label: r.label,
      isActive: Boolean(r.is_active),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async upsertCommissionRule(
    superAdmin: SafeUser,
    id: number | null,
    input: {
      scope: CommissionScope;
      cityId?: number | null;
      category?: string | null;
      providerId?: number | null;
      platformPercent: number;
      label: string;
      isActive: boolean;
    }
  ): Promise<CommissionRuleRecord> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can configure commission rules.');
    const platformPercent = Math.round(input.platformPercent * 100) / 100;
    const providerPercent = Math.round((100 - platformPercent) * 100) / 100;
    let targetId = id;
    if (id) {
      await this.pool.query(
        'UPDATE platform_commission_rules SET scope=?, city_id=?, category=?, provider_id=?, platform_percent=?, provider_percent=?, label=?, is_active=? WHERE id=?',
        [input.scope, input.cityId || null, input.category || null, input.providerId || null, platformPercent, providerPercent, input.label, input.isActive ? 1 : 0, id]
      );
    } else {
      const [res] = await this.pool.query<ResultSetHeader>(
        'INSERT INTO platform_commission_rules (scope, city_id, category, provider_id, platform_percent, provider_percent, label, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [input.scope, input.cityId || null, input.category || null, input.providerId || null, platformPercent, providerPercent, input.label, input.isActive ? 1 : 0, superAdmin.id]
      );
      targetId = res.insertId;
    }
    const list = await this.listCommissionRules();
    return list.find((r) => r.id === targetId)!;
  }

  async deleteCommissionRule(superAdmin: SafeUser, id: number): Promise<boolean> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can delete commission rules.');
    const [res] = await this.pool.query<ResultSetHeader>("DELETE FROM platform_commission_rules WHERE id = ? AND scope <> 'global'", [id]);
    return res.affectedRows > 0;
  }

  async listProviderEarnings(filter?: { providerId?: number; cityId?: number | null }): Promise<ProviderEarningRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filter?.providerId) {
      conds.push('e.provider_id = ?');
      params.push(filter.providerId);
    }
    if (filter?.cityId) {
      conds.push('e.city_id = ?');
      params.push(filter.cityId);
    }
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT e.*, b.booking_code, s.name AS service_name, u.full_name AS provider_name, c.name AS city_name
       FROM provider_earnings e
       JOIN bookings b ON b.id = e.booking_id
       JOIN services s ON s.id = b.service_id
       JOIN users u ON u.id = e.provider_id
       LEFT JOIN cities c ON c.id = e.city_id
       ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}
       ORDER BY e.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      bookingId: Number(r.booking_id),
      bookingCode: r.booking_code,
      serviceName: r.service_name,
      providerId: Number(r.provider_id),
      providerName: r.provider_name,
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name || null,
      grossAmount: Number(r.gross_amount),
      platformPercent: Number(r.platform_percent),
      platformCommission: Number(r.platform_commission),
      providerEarning: Number(r.provider_earning),
      commissionRuleDesc: r.commission_rule_desc,
      paymentStatus: r.payment_status,
      commissionStatus: r.commission_status,
      payoutId: r.payout_id ? Number(r.payout_id) : null,
      customerPaymentMode: (r.customer_payment_mode || 'unsettled') as ProviderEarningRecord['customerPaymentMode'],
      platformFeeStatus: (r.platform_fee_status || 'unsettled') as ProviderEarningRecord['platformFeeStatus'],
      platformFeeSettledAt: r.platform_fee_settled_at ? new Date(r.platform_fee_settled_at).toISOString() : null,
      settledAmount: Number(r.settled_amount ?? 0),
      cashCollectionId: r.cash_collection_id ? Number(r.cash_collection_id) : null,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async listProviderPayouts(filter?: { providerId?: number; cityId?: number | null }): Promise<ProviderPayoutRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filter?.providerId) {
      conds.push('p.provider_id = ?');
      params.push(filter.providerId);
    }
    if (filter?.cityId) {
      conds.push('p.city_id = ?');
      params.push(filter.cityId);
    }
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT p.*, u.full_name AS provider_name, c.name AS city_name, adm.full_name AS confirmed_by_name
       FROM provider_payouts p
       JOIN users u ON u.id = p.provider_id
       JOIN users adm ON adm.id = p.confirmed_by
       LEFT JOIN cities c ON c.id = p.city_id
       ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}
       ORDER BY p.paid_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      providerId: Number(r.provider_id),
      providerName: r.provider_name,
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name || null,
      amount: Number(r.amount),
      paymentMethod: r.payment_method as PayoutMethod,
      paymentReference: r.payment_reference,
      receiptUrl: r.receipt_url || null,
      confirmedByName: r.confirmed_by_name,
      notes: r.notes || '',
      paidAt: new Date(r.paid_at).toISOString(),
    }));
  }

  async recordProviderPayout(
    superAdmin: SafeUser,
    input: { providerId: number; earningIds: number[]; paymentMethod: PayoutMethod; paymentReference: string; receiptUrl?: string | null; notes: string }
  ): Promise<ProviderPayoutRecord> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can record provider payouts.');
    const ref = input.paymentReference.trim();
    if (ref.length < 4) throw new Error('A valid payment confirmation reference is required.');
    const cleanReceipt = (input.receiptUrl || '').trim();
    if (!cleanReceipt) {
      throw new Error('Uploaded payment proof / receipt is required to record a provider payout.');
    }
    const uniqueIds = Array.from(new Set(input.earningIds));
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      // Serialize all balance-changing operations for this provider
      const [uRows] = await conn.query<RowDataPacket[]>(
        "SELECT id FROM users WHERE id = ? AND role = 'partner' LIMIT 1 FOR UPDATE",
        [input.providerId]
      );
      if (!uRows.length) throw new Error('Provider not found.');

      const [dupRef] = await conn.query<RowDataPacket[]>(
        'SELECT id FROM provider_payouts WHERE LOWER(TRIM(payment_reference)) = LOWER(TRIM(?)) LIMIT 1 FOR UPDATE',
        [ref]
      );
      if (dupRef.length > 0) {
        throw new Error('Duplicate payment reference: a provider payout with this reference already exists.');
      }

      const [rows] = await conn.query<RowDataPacket[]>(
        "SELECT * FROM provider_earnings WHERE provider_id = ? AND id IN (?) AND payment_status = 'Pending' AND customer_payment_mode = 'upi_platform' FOR UPDATE",
        [input.providerId, uniqueIds]
      );
      if (rows.length !== uniqueIds.length) {
        throw new Error('Selected earnings must be pending, belong to this provider, and have verified UPI platform customer payment.');
      }
      const amount = roundCurrency(
        rows.reduce((s, r) => s + Math.max(0, Number(r.provider_earning) - Number(r.settled_amount ?? 0)), 0)
      );
      const fin = await this.computeProviderFinancialSummaryTx(conn, input.providerId);
      if (amount > fin.availableBalance + 0.01) {
        throw new Error(
          `Payout ₹${amount} exceeds provider available balance ₹${fin.availableBalance} (after deducting outstanding cash liabilities and locked requests).`
        );
      }
      const cityId = rows[0].city_id ? Number(rows[0].city_id) : null;
      const [res] = await conn.query<ResultSetHeader>(
        'INSERT INTO provider_payouts (provider_id, city_id, amount, payment_method, payment_reference, receipt_url, confirmed_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [input.providerId, cityId, amount, input.paymentMethod, ref, cleanReceipt, superAdmin.id, input.notes.trim()]
      );
      await conn.query(
        "UPDATE provider_earnings SET payment_status = 'Paid', commission_status = 'Settled', settled_amount = provider_earning, payout_id = ? WHERE id IN (?)",
        [res.insertId, rows.map((r) => r.id)]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'PROVIDER_PAYOUT_RECORDED', 'provider_payout', ?, ?)",
        [superAdmin.id, res.insertId, `Provider #${input.providerId}: ₹${amount} (Ref ${ref})`.slice(0, 360)]
      );
      await conn.commit();
      const list = await this.listProviderPayouts({ providerId: input.providerId });
      return list.find((p) => p.id === res.insertId)!;
    } catch (err) {
      await conn.rollback();
      const code = (err as { code?: string })?.code;
      if (code === 'ER_DUP_ENTRY') {
        throw new Error('Duplicate payment reference: a provider payout with this reference already exists.');
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  async listServiceAreaRequests(cityId?: number | null): Promise<ServiceAreaRequestRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT * FROM service_area_requests ${cityId ? 'WHERE city_id = ?' : ''} ORDER BY created_at DESC`,
      cityId ? [cityId] : []
    );
    return rows.map((r) => ({
      id: Number(r.id),
      userId: r.user_id ? Number(r.user_id) : null,
      requesterName: r.requester_name,
      requesterPhone: r.requester_phone,
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name,
      serviceAreaId: r.service_area_id ? Number(r.service_area_id) : null,
      areaName: r.area_name,
      serviceId: r.service_id ? Number(r.service_id) : null,
      serviceName: r.service_name,
      notes: r.notes || '',
      status: r.status as ServiceAreaRequestStatus,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async createServiceAreaRequest(
    user: SafeUser | null,
    input: { requesterName: string; requesterPhone: string; cityId?: number | null; cityName: string; serviceAreaId?: number | null; areaName: string; serviceId?: number | null; serviceName: string; notes?: string }
  ): Promise<ServiceAreaRequestRecord> {
    const [res] = await this.pool.query<ResultSetHeader>(
      'INSERT INTO service_area_requests (user_id, requester_name, requester_phone, city_id, city_name, service_area_id, area_name, service_id, service_name, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [user?.id ?? null, input.requesterName.trim(), input.requesterPhone.trim(), input.cityId ?? null, input.cityName.trim(), input.serviceAreaId ?? null, input.areaName.trim(), input.serviceId ?? null, input.serviceName.trim(), (input.notes || '').trim()]
    );
    const list = await this.listServiceAreaRequests();
    return list.find((r) => r.id === res.insertId)!;
  }

  async updateServiceAreaRequestStatus(actor: SafeUser, id: number, status: ServiceAreaRequestStatus): Promise<ServiceAreaRequestRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM service_area_requests WHERE id = ? LIMIT 1 FOR UPDATE',
        [id]
      );
      if (!rows.length) throw new Error('Request not found.');
      const rowCityId = rows[0].city_id !== null && rows[0].city_id !== undefined ? Number(rows[0].city_id) : null;
      if (actor.role === 'city_admin') {
        const assignedCityId = actor.cityAdminProfile?.cityId ?? -1;
        if (rowCityId === null || rowCityId !== assignedCityId) {
          throw new Error('Forbidden: Area request belongs to another city.');
        }
      } else if (actor.role !== 'admin') {
        throw new Error('Forbidden');
      }
      await conn.query('UPDATE service_area_requests SET status = ? WHERE id = ?', [status, id]);
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'AREA_REQUEST_UPDATED', 'service_area_request', ?, ?)",
        [actor.id, id, status]
      );
      await conn.commit();
      const scoped = actor.role === 'city_admin' ? (actor.cityAdminProfile?.cityId ?? -1) : null;
      const list = await this.listServiceAreaRequests(scoped);
      const rec = list.find((r) => r.id === id);
      if (!rec) throw new Error('Request not found.');
      return rec;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async suggestProvidersForBooking(bookingId: number): Promise<ProviderSuggestion[]> {
    const [bRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM bookings WHERE id = ?', [bookingId]);
    if (!bRows.length || !bRows[0].city_id) return [];
    const b = bRows[0];
    const providers = await this.listPublicProviders({
      cityId: Number(b.city_id),
      serviceAreaId: b.service_area_id ? Number(b.service_area_id) : undefined,
      serviceId: Number(b.service_id),
    });
    return providers.map((p) => ({
      providerId: p.id,
      fullName: p.fullName,
      primarySkill: p.primarySkill,
      ratingAvg: p.ratingAvg,
      completedJobs: p.completedJobs,
      availabilityStatus: p.availabilityStatus,
      workingHours: p.workingHours,
      approvedAreaNames: p.approvedAreaNames,
      customPrice: null,
      pricingType: 'fixed',
      matchScore: Math.round((p.availabilityStatus === 'available' ? 50 : 10) + p.ratingAvg * 8 + Math.min(p.completedJobs, 10)),
    }));
  }

  async getCityRevenueSummaries(scopedCityId?: number | null): Promise<CityRevenueSummary[]> {
    const isScoped = scopedCityId !== null && scopedCityId !== undefined;
    const cities = await this.listCities(false);
    const target = isScoped ? cities.filter((c) => c.id === scopedCityId) : cities;
    if (!target.length) return [];
    const [earnings, bookingRows, invoiceRows, providerRows, customerRows] = await Promise.all([
      this.listProviderEarnings({ cityId: scopedCityId }),
      this.pool.query<RowDataPacket[]>(
        isScoped
          ? 'SELECT city_id, COUNT(*) AS cnt, SUM(CASE WHEN status = \'Completed\' THEN 1 ELSE 0 END) AS completed_cnt FROM bookings WHERE city_id = ? GROUP BY city_id'
          : 'SELECT city_id, COUNT(*) AS cnt, SUM(CASE WHEN status = \'Completed\' THEN 1 ELSE 0 END) AS completed_cnt FROM bookings WHERE city_id IS NOT NULL GROUP BY city_id',
        isScoped ? [scopedCityId] : []
      ),
      this.pool.query<RowDataPacket[]>(
        isScoped
          ? `SELECT COALESCE(b.city_id, sp.city_id) AS city_id, COALESCE(SUM(i.total_amount),0) AS gross
             FROM invoices i
             LEFT JOIN bookings b ON b.id = i.booking_id
             LEFT JOIN subscriptions s ON s.id = i.subscription_id
             LEFT JOIN properties sp ON sp.id = s.property_id
             WHERE i.status = 'Paid' AND COALESCE(b.city_id, sp.city_id) = ?
             GROUP BY COALESCE(b.city_id, sp.city_id)`
          : `SELECT COALESCE(b.city_id, sp.city_id) AS city_id, COALESCE(SUM(i.total_amount),0) AS gross
             FROM invoices i
             LEFT JOIN bookings b ON b.id = i.booking_id
             LEFT JOIN subscriptions s ON s.id = i.subscription_id
             LEFT JOIN properties sp ON sp.id = s.property_id
             WHERE i.status = 'Paid' AND COALESCE(b.city_id, sp.city_id) IS NOT NULL
             GROUP BY COALESCE(b.city_id, sp.city_id)`,
        isScoped ? [scopedCityId] : []
      ),
      this.pool.query<RowDataPacket[]>(
        isScoped
          ? "SELECT pp.city_id, COUNT(*) AS cnt FROM partner_profiles pp INNER JOIN users u ON u.id = pp.user_id WHERE u.role = 'partner' AND pp.approval_status = 'approved' AND pp.city_id = ? GROUP BY pp.city_id"
          : "SELECT pp.city_id, COUNT(*) AS cnt FROM partner_profiles pp INNER JOIN users u ON u.id = pp.user_id WHERE u.role = 'partner' AND pp.approval_status = 'approved' AND pp.city_id IS NOT NULL GROUP BY pp.city_id",
        isScoped ? [scopedCityId] : []
      ),
      this.pool.query<RowDataPacket[]>(
        isScoped
          ? `SELECT city_id, COUNT(DISTINCT customer_id) AS cnt FROM (
               SELECT city_id, customer_id FROM properties WHERE city_id = ?
               UNION
               SELECT city_id, customer_id FROM bookings WHERE city_id = ?
             ) t GROUP BY city_id`
          : `SELECT city_id, COUNT(DISTINCT customer_id) AS cnt FROM (
               SELECT city_id, customer_id FROM properties WHERE city_id IS NOT NULL
               UNION
               SELECT city_id, customer_id FROM bookings WHERE city_id IS NOT NULL
             ) t GROUP BY city_id`,
        isScoped ? [scopedCityId, scopedCityId] : []
      ),
    ]);
    const bkMap = new Map(bookingRows[0].map((r) => [Number(r.city_id), { cnt: Number(r.cnt), completed: Number(r.completed_cnt || 0) }]));
    const revMap = new Map(invoiceRows[0].map((r) => [Number(r.city_id), Number(r.gross || 0)]));
    const provMap = new Map(providerRows[0].map((r) => [Number(r.city_id), Number(r.cnt || 0)]));
    const custMap = new Map(customerRows[0].map((r) => [Number(r.city_id), Number(r.cnt || 0)]));
    return target.map((city) => {
      const cityEarnings = earnings.filter((e) => e.cityId === city.id);
      const bkInfo = bkMap.get(city.id);
      return {
        cityId: city.id,
        cityName: city.name,
        bookingsCount: bkInfo?.cnt || 0,
        completedBookings: bkInfo?.completed ?? cityEarnings.length,
        grossRevenue: revMap.get(city.id) || 0,
        platformCommission: Math.round(cityEarnings.reduce((s, e) => s + e.platformCommission, 0) * 100) / 100,
        providerEarnings: Math.round(cityEarnings.reduce((s, e) => s + e.providerEarning, 0) * 100) / 100,
        activeProviders: provMap.get(city.id) || 0,
        activeCustomers: custMap.get(city.id) || 0,
      };
    });
  }

  async updateProviderMarketplaceSettings(
    partnerId: number,
    input: {
      services?: { serviceId: number; customPrice: number | null; pricingType: PricingType; isActive: boolean }[];
      serviceAreaIds?: number[];
      availabilityStatus?: ProviderAvailabilityStatus;
      workingHours?: string;
      availabilitySlots?: ProviderAvailabilitySlot[];
    }
  ): Promise<SafeUser | null> {
    if (input.availabilityStatus) {
      await this.pool.query('UPDATE partner_profiles SET availability_status = ? WHERE user_id = ?', [input.availabilityStatus, partnerId]);
    }
    if (input.workingHours) {
      await this.pool.query('UPDATE partner_profiles SET working_hours = ? WHERE user_id = ?', [input.workingHours, partnerId]);
    }
    if (input.services) {
      for (const s of input.services) {
        await this.pool.query(
          'INSERT INTO provider_services (provider_id, service_id, custom_price, pricing_type, is_active) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE custom_price=VALUES(custom_price), pricing_type=VALUES(pricing_type), is_active=VALUES(is_active)',
          [partnerId, s.serviceId, s.customPrice, s.pricingType, s.isActive ? 1 : 0]
        );
      }
    }
    if (input.serviceAreaIds) {
      const [ppRows] = await this.pool.query<RowDataPacket[]>(
        'SELECT city_id FROM partner_profiles WHERE user_id = ? LIMIT 1',
        [partnerId]
      );
      const partnerCityId = ppRows[0]?.city_id !== null && ppRows[0]?.city_id !== undefined ? Number(ppRows[0].city_id) : null;
      if (partnerCityId && input.serviceAreaIds.length > 0) {
        const uniqueAreaIds = Array.from(new Set(input.serviceAreaIds));
        const [validAreas] = await this.pool.query<RowDataPacket[]>(
          'SELECT id, name FROM service_areas WHERE id IN (?) AND city_id = ?',
          [uniqueAreaIds, partnerCityId]
        );
        if (validAreas.length !== uniqueAreaIds.length) {
          throw new Error('One or more selected service areas do not belong to your assigned city.');
        }
        const [existing] = await this.pool.query<RowDataPacket[]>(
          'SELECT service_area_id, approval_status FROM provider_service_areas WHERE provider_id = ? AND city_id = ?',
          [partnerId, partnerCityId]
        );
        const existingMap = new Map(existing.map((r) => [Number(r.service_area_id), String(r.approval_status)]));
        await this.pool.query('DELETE FROM provider_service_areas WHERE provider_id = ? AND city_id = ?', [partnerId, partnerCityId]);
        for (const areaId of uniqueAreaIds) {
          const prevStatus = existingMap.get(areaId);
          const nextStatus = prevStatus === 'approved' ? 'approved' : 'pending';
          await this.pool.query(
            'INSERT INTO provider_service_areas (provider_id, city_id, service_area_id, approval_status) VALUES (?, ?, ?, ?)',
            [partnerId, partnerCityId, areaId, nextStatus]
          );
        }
        await this.pool.query('UPDATE partner_profiles SET service_area = ? WHERE user_id = ?', [
          validAreas.map((a) => String(a.name)).join(', ').slice(0, 180),
          partnerId,
        ]);
      }
    }
    if (input.availabilitySlots) {
      for (const sl of input.availabilitySlots) {
        await this.pool.query(
          'INSERT INTO provider_availability (provider_id, day_of_week, start_time, end_time, is_available) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE start_time=VALUES(start_time), end_time=VALUES(end_time), is_available=VALUES(is_available)',
          [partnerId, sl.dayOfWeek, sl.startTime, sl.endTime, sl.isAvailable ? 1 : 0]
        );
      }
    }
    return this.getUserById(partnerId);
  }

  async assignLegacyLocation(
    superAdmin: SafeUser,
    entityType: 'property' | 'booking' | 'partner',
    entityId: number,
    cityId: number,
    serviceAreaId: number | null
  ): Promise<void> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can update legacy location assignments.');
    if (entityType === 'property') {
      await this.pool.query('UPDATE properties SET city_id = ?, service_area_id = ?, needs_location_review = 0 WHERE id = ?', [cityId, serviceAreaId, entityId]);
    } else if (entityType === 'booking') {
      await this.pool.query('UPDATE bookings SET city_id = ?, service_area_id = ?, needs_location_review = 0 WHERE id = ?', [cityId, serviceAreaId, entityId]);
    } else {
      await this.pool.query('UPDATE partner_profiles SET city_id = ?, needs_location_review = 0 WHERE user_id = ?', [cityId, entityId]);
    }
    await this.addLog(superAdmin.id, superAdmin.fullName, 'LEGACY_LOCATION_ASSIGNED', entityType, entityId, `City ${cityId}`);
  }

  async resolveCommissionForBooking(providerId: number, cityId: number | null, category: string) {
    const rules = await this.listCommissionRules();
    return resolveCommissionRule(rules, { providerId, cityId, category });
  }

  async checkUploadAccess(user: SafeUser, uploadUrl: string): Promise<'allow' | 'deny' | 'unlinked'> {
    if (user.role === 'admin') return 'allow';

    const cityAdminCityId =
      user.role === 'city_admin' ? (user.cityAdminProfile?.cityId ?? null) : null;
    const partnerLookupId = user.role === 'partner' ? user.id : -1;
    let found = false;

    const isAllowedCity = (cityIdVal: unknown): boolean =>
      user.role === 'city_admin' &&
      cityAdminCityId !== null &&
      cityIdVal !== null &&
      cityIdVal !== undefined &&
      Number(cityIdVal) === cityAdminCityId;

    // 1. Property photos
    const [propRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT p.id, p.customer_id, p.city_id,
              EXISTS (SELECT 1 FROM bookings b WHERE b.property_id = p.id AND b.assigned_partner_id = ?) AS is_assigned_partner
       FROM properties p
       WHERE p.photo_url = ?`,
      [partnerLookupId, uploadUrl]
    );
    if (propRows.length > 0) {
      found = true;
      for (const r of propRows) {
        if (user.role === 'customer' && Number(r.customer_id) === user.id) return 'allow';
        if (user.role === 'partner' && Boolean(r.is_assigned_partner)) return 'allow';
        if (isAllowedCity(r.city_id)) return 'allow';
      }
    }

    // 2. Inspection report photos
    const [inspRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT ip.id, p.customer_id, p.city_id, ir.inspector_id,
              b.assigned_partner_id AS booking_partner_id,
              EXISTS (SELECT 1 FROM bookings pb WHERE pb.property_id = p.id AND pb.assigned_partner_id = ?) AS is_property_partner
       FROM inspection_photos ip
       INNER JOIN inspection_reports ir ON ir.id = ip.report_id
       INNER JOIN properties p ON p.id = ir.property_id
       LEFT JOIN bookings b ON b.id = ir.booking_id
       WHERE ip.photo_url = ?`,
      [partnerLookupId, uploadUrl]
    );
    if (inspRows.length > 0) {
      found = true;
      for (const r of inspRows) {
        if (user.role === 'customer' && Number(r.customer_id) === user.id) return 'allow';
        if (
          user.role === 'partner' &&
          (Number(r.inspector_id) === user.id ||
            (r.booking_partner_id !== null && Number(r.booking_partner_id) === user.id) ||
            Boolean(r.is_property_partner))
        ) {
          return 'allow';
        }
        if (isAllowedCity(r.city_id)) return 'allow';
      }
    }

    // 3. Booking before/after, requirement photo & media gallery photos
    const [bookingRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT b.id, b.customer_id, b.assigned_partner_id, b.city_id
       FROM bookings b
       WHERE b.before_photo_url = ? OR b.after_photo_url = ? OR b.requirement_photo_url = ?
       UNION
       SELECT b.id, b.customer_id, b.assigned_partner_id, b.city_id
       FROM booking_media bm
       INNER JOIN bookings b ON b.id = bm.booking_id
       WHERE bm.photo_url = ?`,
      [uploadUrl, uploadUrl, uploadUrl, uploadUrl]
    );
    if (bookingRows.length > 0) {
      found = true;
      for (const r of bookingRows) {
        if (user.role === 'customer' && Number(r.customer_id) === user.id) return 'allow';
        if (user.role === 'partner' && r.assigned_partner_id !== null && Number(r.assigned_partner_id) === user.id) {
          return 'allow';
        }
        if (isAllowedCity(r.city_id)) return 'allow';
      }
    }

    // 4. Partner profile & ID proof photos
    const [partnerRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT pp.user_id, pp.city_id, pp.approval_status, pp.profile_photo_url, pp.id_proof_doc_url
       FROM partner_profiles pp
       WHERE pp.profile_photo_url = ? OR pp.id_proof_doc_url = ?`,
      [uploadUrl, uploadUrl]
    );
    if (partnerRows.length > 0) {
      found = true;
      for (const r of partnerRows) {
        if (Number(r.user_id) === user.id) return 'allow';
        if (r.profile_photo_url === uploadUrl && String(r.approval_status) === 'approved') return 'allow';
        if (isAllowedCity(r.city_id)) return 'allow';
      }
    }

    // 5. Financial receipts (cash collections, payout requests, payouts, manager settlements)
    const [cashRows] = await this.pool.query<RowDataPacket[]>(
      'SELECT provider_id, collected_by, city_id FROM provider_cash_collections WHERE receipt_url = ?',
      [uploadUrl]
    );
    if (cashRows.length > 0) {
      found = true;
      for (const r of cashRows) {
        if (Number(r.provider_id) === user.id || Number(r.collected_by) === user.id || isAllowedCity(r.city_id)) return 'allow';
      }
    }

    const [reqRows] = await this.pool.query<RowDataPacket[]>(
      'SELECT provider_id, city_id FROM provider_payout_requests WHERE receipt_url = ?',
      [uploadUrl]
    );
    if (reqRows.length > 0) {
      found = true;
      for (const r of reqRows) {
        if (Number(r.provider_id) === user.id || isAllowedCity(r.city_id)) return 'allow';
      }
    }

    const [payoutRows] = await this.pool.query<RowDataPacket[]>(
      'SELECT provider_id, city_id FROM provider_payouts WHERE receipt_url = ?',
      [uploadUrl]
    );
    if (payoutRows.length > 0) {
      found = true;
      for (const r of payoutRows) {
        if (Number(r.provider_id) === user.id || isAllowedCity(r.city_id)) return 'allow';
      }
    }

    const [mgrSettleRows] = await this.pool.query<RowDataPacket[]>(
      'SELECT manager_user_id FROM manager_commission_settlements WHERE receipt_url = ?',
      [uploadUrl]
    );
    if (mgrSettleRows.length > 0) {
      found = true;
      for (const r of mgrSettleRows) {
        if (Number(r.manager_user_id) === user.id) return 'allow';
      }
    }

    // 6. Public catalog service images (for authenticated users)
    const [serviceRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id FROM services WHERE image_url = ? LIMIT 1`,
      [uploadUrl]
    );
    if (serviceRows.length > 0) {
      return 'allow';
    }

    // 7. Persistent uploaded_files ownership
    const ownerId = await this.getUploadOwner(uploadUrl);
    if (ownerId !== null) {
      return ownerId === user.id ? 'allow' : 'deny';
    }

    return found ? 'deny' : 'unlinked';
  }

  async registerUploadedFile(uploaderId: number, filename: string, uploadUrl: string, mimeType: string, fileSize: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO uploaded_files (filename, upload_url, uploaded_by, mime_type, file_size)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE uploaded_by = VALUES(uploaded_by)`,
      [filename.slice(0, 180), uploadUrl.slice(0, 255), uploaderId, mimeType.slice(0, 80), fileSize]
    );
  }

  async getUploadOwner(uploadUrl: string): Promise<number | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT uploaded_by FROM uploaded_files WHERE upload_url = ? LIMIT 1',
      [uploadUrl]
    );
    return rows.length ? Number(rows[0].uploaded_by) : null;
  }

  // ---------- Phase 2: Booking Detail & Super Admin Corrections ----------
  async getBookingDetail(actor: SafeUser, bookingId: number): Promise<BookingRecord> {
    const list = await this.listBookings({ bookingId });
    if (!list.length) throw new Error('Booking not found.');
    const b = list[0];
    if (actor.role === 'city_admin' && b.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Booking belongs to another city.');
    }
    if (actor.role === 'customer' && b.customerId !== actor.id) throw new Error('Forbidden');
    if (actor.role === 'partner' && b.assignedPartnerId !== actor.id) throw new Error('Forbidden');
    return b;
  }

  async correctCompletedBooking(
    superAdmin: SafeUser,
    bookingId: number,
    input: {
      correctionType: 'status_reopen' | 'amount_adjustment' | 'notes_correction' | 'metadata_correction';
      reason: string;
      newStatus?: BookingStatus;
      quotedAmount?: number;
      completionNotes?: string;
      preferredDate?: string;
      preferredSlot?: string;
    }
  ): Promise<BookingRecord> {
    if (superAdmin.role !== 'admin') {
      throw new Error('Forbidden: Only Super Admin can perform exceptional booking corrections.');
    }
    const reason = input.reason.trim();
    if (reason.length < 5) {
      throw new Error('A clear correction reason (minimum 5 characters) is mandatory.');
    }

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [bRows] = await conn.query<RowDataPacket[]>('SELECT * FROM bookings WHERE id = ? LIMIT 1 FOR UPDATE', [bookingId]);
      if (!bRows.length) throw new Error('Booking not found.');
      const b = bRows[0];

      const [earnRows] = await conn.query<RowDataPacket[]>('SELECT * FROM provider_earnings WHERE booking_id = ? LIMIT 1 FOR UPDATE', [bookingId]);
      const earning = earnRows[0] || null;
      const [liabRows] = await conn.query<RowDataPacket[]>('SELECT * FROM provider_cash_liabilities WHERE booking_id = ? LIMIT 1 FOR UPDATE', [bookingId]);
      const [mgrRows] = await conn.query<RowDataPacket[]>('SELECT * FROM manager_commission_ledger WHERE booking_id = ? LIMIT 1 FOR UPDATE', [bookingId]);

      const hasSettledFinancials =
        (earning && (Number(earning.settled_amount || 0) > 0 || earning.payment_status === 'Paid' || earning.commission_status === 'Settled')) ||
        liabRows.some((l) => Number(l.amount_collected || 0) > 0) ||
        mgrRows.some((m) => Number(m.settled_amount || 0) > 0);

      const prevSnapshot: Record<string, unknown> = {
        status: b.status,
        quotedAmount: Number(b.quoted_amount),
        completionNotes: b.completion_notes || '',
        preferredDate: typeof b.preferred_date === 'string' ? b.preferred_date.slice(0, 10) : formatDateOnly(new Date(b.preferred_date)),
        preferredSlot: b.preferred_slot,
        ...(mgrRows.length > 0 ? { managerCommission: Number(mgrRows[0].manager_commission), managerCommissionBase: Number(mgrRows[0].platform_commission_base) } : {}),
      };

      const nextSnapshot: Record<string, unknown> = { ...prevSnapshot };

      if (input.correctionType === 'status_reopen') {
        if (hasSettledFinancials) {
          throw new Error('Cannot reopen a booking that already has settled payouts, collected cash liabilities, or settled manager commissions.');
        }
        const targetStatus: BookingStatus = input.newStatus && input.newStatus !== 'Completed' ? input.newStatus : 'In Progress';
        await conn.query('UPDATE bookings SET status = ? WHERE id = ?', [targetStatus, bookingId]);
        if (earning) {
          await conn.query('DELETE FROM manager_commission_ledger WHERE booking_id = ?', [bookingId]);
          await conn.query('DELETE FROM provider_cash_liabilities WHERE booking_id = ?', [bookingId]);
          await conn.query('DELETE FROM provider_earnings WHERE id = ?', [earning.id]);
        }
        await conn.query(
          'INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, note) VALUES (?, ?, ?, ?, ?)',
          [bookingId, b.status, targetStatus, superAdmin.id, `Super Admin Reopen: ${reason}`.slice(0, 255)]
        );
        nextSnapshot.status = targetStatus;
      } else if (input.correctionType === 'amount_adjustment') {
        if (typeof input.quotedAmount !== 'number' || input.quotedAmount < 0) {
          throw new Error('Valid non-negative quoted amount is required.');
        }
        if (hasSettledFinancials) {
          throw new Error('Cannot adjust booking amount after payouts or collections have been settled.');
        }
        const nextAmt = roundCurrency(input.quotedAmount);
        await conn.query('UPDATE bookings SET quoted_amount = ? WHERE id = ?', [nextAmt, bookingId]);
        await conn.query("UPDATE invoices SET subtotal = ?, total_amount = ? WHERE booking_id = ? AND status <> 'Paid'", [nextAmt, nextAmt, bookingId]);
        if (earning) {
          const pct = Number(earning.platform_percent);
          const commAmt = roundCurrency((nextAmt * pct) / 100);
          const provAmt = roundCurrency(nextAmt - commAmt);
          await conn.query(
            'UPDATE provider_earnings SET gross_amount = ?, platform_commission = ?, provider_earning = ? WHERE id = ?',
            [nextAmt, commAmt, provAmt, earning.id]
          );
          await conn.query(
            'UPDATE provider_cash_liabilities SET gross_cash_received = ?, platform_commission_due = ? WHERE booking_id = ?',
            [nextAmt, commAmt, bookingId]
          );
          for (const mgr of mgrRows) {
            if (Number(mgr.settled_amount || 0) === 0) {
              const nextMgrComm = roundCurrency((commAmt * Number(mgr.manager_percent)) / 100);
              await conn.query(
                'UPDATE manager_commission_ledger SET platform_commission_base = ?, manager_commission = ? WHERE id = ? AND settled_amount = 0',
                [commAmt, nextMgrComm, mgr.id]
              );
              nextSnapshot.managerCommissionBase = commAmt;
              nextSnapshot.managerCommission = nextMgrComm;
            }
          }
        }
        nextSnapshot.quotedAmount = nextAmt;
      } else if (input.correctionType === 'notes_correction') {
        if (input.completionNotes !== undefined) {
          await conn.query('UPDATE bookings SET completion_notes = ? WHERE id = ?', [input.completionNotes, bookingId]);
          nextSnapshot.completionNotes = input.completionNotes;
        }
      } else if (input.correctionType === 'metadata_correction') {
        await conn.query(
          'UPDATE bookings SET preferred_date = COALESCE(?, preferred_date), preferred_slot = COALESCE(?, preferred_slot), completion_notes = COALESCE(?, completion_notes) WHERE id = ?',
          [input.preferredDate ?? null, input.preferredSlot ?? null, input.completionNotes ?? null, bookingId]
        );
        if (input.preferredDate) nextSnapshot.preferredDate = input.preferredDate;
        if (input.preferredSlot) nextSnapshot.preferredSlot = input.preferredSlot;
        if (input.completionNotes !== undefined) nextSnapshot.completionNotes = input.completionNotes;
      }

      await conn.query(
        `INSERT INTO booking_corrections (booking_id, admin_id, correction_type, previous_snapshot_json, new_snapshot_json, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [bookingId, superAdmin.id, input.correctionType, JSON.stringify(prevSnapshot), JSON.stringify(nextSnapshot), reason.slice(0, 500)]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'BOOKING_CORRECTION_APPLIED', 'booking', ?, ?)",
        [superAdmin.id, bookingId, `${b.booking_code} (${input.correctionType}): ${reason}`.slice(0, 360)]
      );
      await conn.commit();
      return (await this.listBookings({ bookingId }))[0]!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  // ---------- Phase 4: Provider Full Profile ----------
  async getProviderProfileDetail(actor: SafeUser, partnerId: number): Promise<ProviderFullProfileDetail> {
    const provider = await this.getUserById(partnerId);
    if (!provider || provider.role !== 'partner' || !provider.partnerProfile) {
      throw new Error('Service provider not found.');
    }
    if (actor.role === 'city_admin' && provider.partnerProfile.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Provider belongs to another city.');
    }

    const [rules, [offerRows], [histRows], jobs, reviews, earnings, cashLiabilities, cashCollections, payoutRequests, payouts, [logRows]] =
      await Promise.all([
        this.listCommissionRules(),
        this.pool.query<RowDataPacket[]>(
          `SELECT ps.*, s.name AS service_name, s.category
           FROM provider_services ps
           INNER JOIN services s ON s.id = ps.service_id
           WHERE ps.provider_id = ?`,
          [partnerId]
        ),
        this.pool.query<RowDataPacket[]>(
          `SELECT h.*, u.full_name AS changed_by_name
           FROM provider_approval_history h
           INNER JOIN users u ON u.id = h.changed_by
           WHERE h.provider_id = ? ORDER BY h.created_at DESC`,
          [partnerId]
        ),
        this.listBookings({ partnerId }),
        this.listReviewsForAdmin(undefined, partnerId),
        this.listProviderEarnings({ providerId: partnerId }),
        this.listCashLiabilities({ providerId: partnerId }),
        this.listCashCollections({ providerId: partnerId }),
        this.listPayoutRequests({ providerId: partnerId }),
        this.listProviderPayouts({ providerId: partnerId }),
        this.pool.query<RowDataPacket[]>(
          `SELECT l.*, u.full_name AS admin_name
           FROM admin_activity_logs l
           INNER JOIN users u ON u.id = l.admin_id
           WHERE (l.entity_type = 'partner' AND l.entity_id = ?)
           ORDER BY l.created_at DESC LIMIT 50`,
          [partnerId]
        ),
      ]);

    provider.partnerProfile.servicesOffered = offerRows.map((o) => ({
      serviceId: Number(o.service_id),
      serviceName: String(o.service_name),
      category: String(o.category),
      customPrice: o.custom_price !== null ? Number(o.custom_price) : null,
      pricingType: (o.pricing_type || 'fixed') as PricingType,
      isActive: Boolean(o.is_active),
    }));
    provider.partnerProfile.effectiveCommission = resolveCommissionRule(rules.filter((r) => r.isActive), {
      providerId: partnerId,
      cityId: provider.partnerProfile.cityId,
      category: null,
    });

    const jobIds = jobs.map((j) => j.id);
    let complaints: ComplaintRecord[] = [];
    if (jobIds.length > 0) {
      const allComplaints = await this.listComplaints(undefined, actor.role === 'city_admin' ? provider.partnerProfile.cityId : null);
      complaints = allComplaints.filter((c) => c.bookingId !== null && jobIds.includes(c.bookingId));
    }

    const conn = await this.pool.getConnection();
    let financialSummary: ProviderFinancialSummary;
    try {
      financialSummary = await this.computeProviderFinancialSummaryTx(conn, partnerId);
    } finally {
      conn.release();
    }

    return {
      provider,
      financialSummary,
      approvalHistory: histRows.map((h): ProviderApprovalHistoryEntry => ({
        id: Number(h.id),
        providerId: partnerId,
        previousStatus: h.previous_status || null,
        newStatus: String(h.new_status),
        changedByName: String(h.changed_by_name),
        remarks: h.remarks || '',
        createdAt: new Date(h.created_at).toISOString(),
      })),
      jobs,
      reviews,
      complaints,
      earnings,
      cashLiabilities,
      cashCollections,
      payoutRequests,
      payouts,
      activityLogs: logRows.map((l) => ({
        id: Number(l.id),
        adminId: Number(l.admin_id),
        adminName: String(l.admin_name),
        action: String(l.action),
        entityType: String(l.entity_type),
        entityId: l.entity_id ? Number(l.entity_id) : null,
        details: l.details || '',
        createdAt: new Date(l.created_at).toISOString(),
      })),
    };
  }

  // ---------- Phase 5: Reviews Moderation ----------
  async listReviewsForAdmin(scopedCityId?: number | null, partnerId?: number | null): Promise<AdminReviewRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (scopedCityId !== null && scopedCityId !== undefined) {
      conds.push('b.city_id = ?');
      params.push(scopedCityId);
    }
    if (partnerId) {
      conds.push('r.partner_id = ?');
      params.push(partnerId);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT r.*, b.booking_code, b.service_id, s.name AS service_name, b.city_id, c.name AS city_name,
              cu.full_name AS customer_name, pu.full_name AS provider_name, mu.full_name AS moderated_by_name
       FROM reviews r
       INNER JOIN bookings b ON b.id = r.booking_id
       INNER JOIN services s ON s.id = b.service_id
       INNER JOIN users cu ON cu.id = r.customer_id
       LEFT JOIN users pu ON pu.id = r.partner_id
       LEFT JOIN users mu ON mu.id = r.moderated_by
       LEFT JOIN cities c ON c.id = b.city_id
       ${where}
       ORDER BY r.created_at DESC`,
      params
    );
    if (!rows.length) return [];
    const rIds = rows.map((r) => Number(r.id));
    const [histRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT rmh.*, u.full_name AS moderator_name
       FROM review_moderation_history rmh
       INNER JOIN users u ON u.id = rmh.moderator_id
       WHERE rmh.review_id IN (?) ORDER BY rmh.created_at DESC`,
      [rIds]
    );
    return rows.map((r) => {
      const id = Number(r.id);
      return {
        id,
        bookingId: Number(r.booking_id),
        bookingCode: String(r.booking_code),
        serviceId: Number(r.service_id),
        serviceName: String(r.service_name),
        cityId: r.city_id ? Number(r.city_id) : null,
        cityName: r.city_name || null,
        customerId: Number(r.customer_id),
        customerName: String(r.customer_name),
        partnerId: r.partner_id ? Number(r.partner_id) : null,
        providerName: r.provider_name || 'Provider',
        rating: Number(r.rating),
        comment: r.comment || '',
        moderationStatus: (r.moderation_status || 'approved') as ReviewModerationStatus,
        adminRemarks: r.admin_remarks || '',
        moderatedByName: r.moderated_by_name || null,
        moderatedAt: r.moderated_at ? new Date(r.moderated_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
        history: histRows
          .filter((h) => Number(h.review_id) === id)
          .map((h): ReviewModerationHistoryEntry => ({
            id: Number(h.id),
            reviewId: id,
            previousStatus: (h.previous_status || null) as ReviewModerationStatus | null,
            action: h.action,
            newStatus: h.new_status as ReviewModerationStatus,
            moderatorId: Number(h.moderator_id),
            moderatorName: String(h.moderator_name),
            remarks: h.remarks || '',
            createdAt: new Date(h.created_at).toISOString(),
          })),
      };
    });
  }

  async moderateReview(
    actor: SafeUser,
    reviewId: number,
    action: 'approve' | 'hide' | 'reject',
    remarks: string
  ): Promise<AdminReviewRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT r.*, b.booking_code, b.city_id
         FROM reviews r
         INNER JOIN bookings b ON b.id = r.booking_id
         WHERE r.id = ? LIMIT 1 FOR UPDATE`,
        [reviewId]
      );
      if (!rows.length) throw new Error('Review not found.');
      const rev = rows[0];
      const revCityId = rev.city_id !== null && rev.city_id !== undefined ? Number(rev.city_id) : null;
      if (actor.role === 'city_admin' && revCityId !== actor.cityAdminProfile?.cityId) {
        throw new Error('Forbidden: Review belongs to another city.');
      }
      const nextStatus: ReviewModerationStatus =
        action === 'approve' ? 'approved' : action === 'hide' ? 'hidden' : 'rejected';
      await conn.query(
        'UPDATE reviews SET moderation_status = ?, admin_remarks = ?, moderated_by = ?, moderated_at = NOW() WHERE id = ?',
        [nextStatus, remarks.trim().slice(0, 360), actor.id, reviewId]
      );
      await conn.query(
        'INSERT INTO review_moderation_history (review_id, previous_status, action, new_status, moderator_id, remarks) VALUES (?, ?, ?, ?, ?, ?)',
        [reviewId, rev.moderation_status || 'pending', action, nextStatus, actor.id, remarks.trim().slice(0, 360)]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'REVIEW_MODERATED', 'review', ?, ?)",
        [actor.id, reviewId, `Review #${reviewId} (${rev.booking_code}): ${rev.moderation_status} → ${nextStatus}`.slice(0, 360)]
      );
      await conn.commit();
      const list = await this.listReviewsForAdmin(actor.role === 'city_admin' ? revCityId : undefined);
      return list.find((r) => r.id === reviewId)!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  // ---------- Phase 6 & 7: Finance, Cash Collections, Payout Requests & Area Manager Commissions ----------
  private async computeProviderFinancialSummaryTx(
    conn: PoolConnection,
    providerId: number,
    options?: { excludeRequestId?: number }
  ): Promise<ProviderFinancialSummary> {
    const [[provRow]] = await conn.query<RowDataPacket[]>(
      `SELECT u.full_name, pp.city_id, c.name AS city_name
       FROM users u
       LEFT JOIN partner_profiles pp ON pp.user_id = u.id
       LEFT JOIN cities c ON c.id = pp.city_id
       WHERE u.id = ? LIMIT 1`,
      [providerId]
    );
    const [earnRows] = await conn.query<RowDataPacket[]>(
      'SELECT * FROM provider_earnings WHERE provider_id = ?',
      [providerId]
    );
    const [[payoutAgg]] = await conn.query<RowDataPacket[]>(
      'SELECT COALESCE(SUM(amount),0) AS s FROM provider_payouts WHERE provider_id = ?',
      [providerId]
    );
    const [[reqAgg]] = options?.excludeRequestId
      ? await conn.query<RowDataPacket[]>(
          "SELECT COALESCE(SUM(requested_amount),0) AS s FROM provider_payout_requests WHERE provider_id = ? AND id <> ? AND status IN ('Pending','Approved','Processing')",
          [providerId, options.excludeRequestId]
        )
      : await conn.query<RowDataPacket[]>(
          "SELECT COALESCE(SUM(requested_amount),0) AS s FROM provider_payout_requests WHERE provider_id = ? AND status IN ('Pending','Approved','Processing')",
          [providerId]
        );
    const [[liabAgg]] = await conn.query<RowDataPacket[]>(
      "SELECT COALESCE(SUM(platform_commission_due - amount_collected),0) AS s FROM provider_cash_liabilities WHERE provider_id = ? AND status IN ('outstanding','partially_collected')",
      [providerId]
    );
    const [[collAgg]] = await conn.query<RowDataPacket[]>(
      "SELECT COALESCE(SUM(amount),0) AS s FROM provider_cash_collections WHERE provider_id = ? AND status = 'confirmed'",
      [providerId]
    );

    const grossBookingValue = roundCurrency(earnRows.reduce((s, e) => s + Number(e.gross_amount), 0));
    const totalPlatformCommission = roundCurrency(earnRows.reduce((s, e) => s + Number(e.platform_commission), 0));
    const totalProviderShare = roundCurrency(earnRows.reduce((s, e) => s + Number(e.provider_earning), 0));

    const upiRows = earnRows.filter((e) => e.customer_payment_mode === 'upi_platform');
    const upiPlatformShare = roundCurrency(upiRows.reduce((s, e) => s + Number(e.provider_earning), 0));
    const cashCollectedDirectShare = roundCurrency(
      earnRows.filter((e) => e.customer_payment_mode === 'cash_provider').reduce((s, e) => s + Number(e.provider_earning), 0)
    );
    const pendingCustomerSettlementShare = roundCurrency(
      earnRows.filter((e) => !e.customer_payment_mode || e.customer_payment_mode === 'unsettled').reduce((s, e) => s + Number(e.provider_earning), 0)
    );
    const upiRemainingUnpaid = roundCurrency(
      upiRows.reduce((sum, e) => {
        const earn = Number(e.provider_earning);
        const settled = Number(e.settled_amount ?? (e.payment_status === 'Paid' ? earn : 0));
        return sum + Math.max(0, earn - settled);
      }, 0)
    );

    const paidOutTotal = roundCurrency(Number(payoutAgg?.s || 0));
    const lockedInRequests = roundCurrency(Number(reqAgg?.s || 0));
    const outstandingCashLiability = roundCurrency(Number(liabAgg?.s || 0));
    const cashCollectedFromProvider = roundCurrency(Number(collAgg?.s || 0));
    const availableBalance = Math.max(0, roundCurrency(upiRemainingUnpaid - outstandingCashLiability - lockedInRequests));

    return {
      providerId,
      providerName: String(provRow?.full_name || 'Provider'),
      cityId: provRow?.city_id ? Number(provRow.city_id) : null,
      cityName: provRow?.city_name || null,
      completedBookingsCount: earnRows.length,
      grossBookingValue,
      totalPlatformCommission,
      totalProviderShare,
      upiPlatformShare,
      cashCollectedDirectShare,
      pendingCustomerSettlementShare,
      paidOutTotal,
      lockedInRequests,
      outstandingCashLiability,
      cashCollectedFromProvider,
      availableBalance,
    };
  }

  private async accrueManagerCommissionIfEligibleTx(conn: PoolConnection, earningId: number): Promise<void> {
    const [eRows] = await conn.query<RowDataPacket[]>(
      `SELECT e.*, b.status AS booking_status, b.updated_at AS booking_updated_at
       FROM provider_earnings e
       INNER JOIN bookings b ON b.id = e.booking_id
       WHERE e.id = ? LIMIT 1 FOR UPDATE`,
      [earningId]
    );
    if (!eRows.length) return;
    const e = eRows[0];
    if (!e.city_id || e.booking_status !== 'Completed' || e.platform_fee_status !== 'collected') return;
    const base = Number(e.platform_commission);
    if (base <= 0) return;

    const [existing] = await conn.query<RowDataPacket[]>(
      'SELECT id FROM manager_commission_ledger WHERE booking_id = ? LIMIT 1',
      [e.booking_id]
    );
    if (existing.length > 0) return;

    const [caRows] = await conn.query<RowDataPacket[]>(
      `SELECT ca.id, ca.user_id, ca.commission_rate, cmcr.commission_percent AS city_default_rate
       FROM city_admins ca
       LEFT JOIN city_manager_commission_rates cmcr ON cmcr.city_id = ca.city_id
       WHERE ca.city_id = ? AND ca.is_active = 1
       ORDER BY ca.id ASC LIMIT 1`,
      [e.city_id]
    );
    if (!caRows.length) return;
    const ca = caRows[0];
    const rate = ca.commission_rate !== null && ca.commission_rate !== undefined
      ? Number(ca.commission_rate)
      : (ca.city_default_rate !== null && ca.city_default_rate !== undefined ? Number(ca.city_default_rate) : 0);
    if (rate <= 0) return;

    const mgrComm = roundCurrency((base * rate) / 100);
    if (mgrComm <= 0) return;
    const settledDate = e.platform_fee_settled_at || e.booking_updated_at || new Date();
    const ledgerMonth = new Date(settledDate).toISOString().slice(0, 7);

    await conn.query(
      `INSERT IGNORE INTO manager_commission_ledger
       (city_admin_id, manager_user_id, city_id, booking_id, earning_id, ledger_month, platform_commission_base, manager_percent, manager_commission, settled_amount, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, 'payable')`,
      [Number(ca.id), Number(ca.user_id), Number(e.city_id), Number(e.booking_id), earningId, ledgerMonth, base, rate, mgrComm]
    );
  }

  private async listCashLiabilities(filter?: { providerId?: number; cityId?: number | null }): Promise<ProviderCashLiabilityRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filter?.providerId) {
      conds.push('l.provider_id = ?');
      params.push(filter.providerId);
    }
    if (filter?.cityId !== null && filter?.cityId !== undefined) {
      conds.push('l.city_id = ?');
      params.push(filter.cityId);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT l.*, b.booking_code, s.name AS service_name, u.full_name AS provider_name, c.name AS city_name
       FROM provider_cash_liabilities l
       INNER JOIN bookings b ON b.id = l.booking_id
       INNER JOIN services s ON s.id = b.service_id
       INNER JOIN users u ON u.id = l.provider_id
       LEFT JOIN cities c ON c.id = l.city_id
       ${where}
       ORDER BY l.created_at DESC`,
      params
    );
    return rows.map((r) => {
      const due = Number(r.platform_commission_due);
      const col = Number(r.amount_collected);
      return {
        id: Number(r.id),
        bookingId: Number(r.booking_id),
        bookingCode: String(r.booking_code),
        serviceName: String(r.service_name),
        earningId: Number(r.earning_id),
        providerId: Number(r.provider_id),
        providerName: String(r.provider_name),
        cityId: r.city_id ? Number(r.city_id) : null,
        cityName: r.city_name || null,
        grossCashReceived: Number(r.gross_cash_received),
        platformCommissionDue: due,
        amountCollected: col,
        remainingDue: roundCurrency(Math.max(0, due - col)),
        status: r.status,
        lastCollectionId: r.last_collection_id ? Number(r.last_collection_id) : null,
        createdAt: new Date(r.created_at).toISOString(),
      };
    });
  }

  private async listCashCollections(filter?: { providerId?: number; cityId?: number | null }): Promise<ProviderCashCollectionRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filter?.providerId) {
      conds.push('cc.provider_id = ?');
      params.push(filter.providerId);
    }
    if (filter?.cityId !== null && filter?.cityId !== undefined) {
      conds.push('cc.city_id = ?');
      params.push(filter.cityId);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT cc.*, pu.full_name AS provider_name, cu.full_name AS collected_by_name, c.name AS city_name
       FROM provider_cash_collections cc
       INNER JOIN users pu ON pu.id = cc.provider_id
       INNER JOIN users cu ON cu.id = cc.collected_by
       LEFT JOIN cities c ON c.id = cc.city_id
       ${where}
       ORDER BY cc.collected_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      providerId: Number(r.provider_id),
      providerName: String(r.provider_name),
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name || null,
      collectedById: Number(r.collected_by),
      collectedByName: String(r.collected_by_name),
      amount: Number(r.amount),
      paymentMethod: r.payment_method,
      receiptNumber: String(r.receipt_number),
      receiptUrl: String(r.receipt_url),
      status: r.status,
      notes: r.notes || '',
      collectedAt: new Date(r.collected_at).toISOString(),
    }));
  }

  private async listPayoutRequests(filter?: { providerId?: number; cityId?: number | null }): Promise<ProviderPayoutRequestRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filter?.providerId) {
      conds.push('ppr.provider_id = ?');
      params.push(filter.providerId);
    }
    if (filter?.cityId !== null && filter?.cityId !== undefined) {
      conds.push('ppr.city_id = ?');
      params.push(filter.cityId);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT ppr.*, pu.full_name AS provider_name, pu.phone AS provider_phone, c.name AS city_name,
              ru.full_name AS reviewed_by_name, payu.full_name AS paid_by_name
       FROM provider_payout_requests ppr
       INNER JOIN users pu ON pu.id = ppr.provider_id
       LEFT JOIN cities c ON c.id = ppr.city_id
       LEFT JOIN users ru ON ru.id = ppr.reviewed_by
       LEFT JOIN users payu ON payu.id = ppr.paid_by
       ${where}
       ORDER BY ppr.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      providerId: Number(r.provider_id),
      providerName: String(r.provider_name),
      providerPhone: r.provider_phone || undefined,
      cityId: r.city_id ? Number(r.city_id) : null,
      cityName: r.city_name || null,
      requestedAmount: Number(r.requested_amount),
      availableSnapshot: Number(r.available_snapshot),
      paymentMethod: r.payment_method,
      payoutDestination: String(r.payout_destination || ''),
      status: r.status as PayoutRequestStatus,
      providerNotes: r.provider_notes || '',
      adminRemarks: r.admin_remarks || '',
      paymentReference: r.payment_reference || '',
      receiptUrl: r.receipt_url || null,
      reviewedByName: r.reviewed_by_name || null,
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
      paidByName: r.paid_by_name || null,
      paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
      payoutId: r.payout_id ? Number(r.payout_id) : null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  async recordCashCollection(
    actor: SafeUser,
    input: {
      providerId: number;
      amount: number;
      paymentMethod: 'cash' | 'upi' | 'bank_transfer';
      receiptNumber: string;
      receiptUrl: string;
      notes: string;
      liabilityIds?: number[];
    }
  ): Promise<ProviderCashCollectionRecord> {
    const cleanAmount = roundCurrency(input.amount);
    const cleanReceiptNo = input.receiptNumber.trim();
    const cleanReceiptUrl = input.receiptUrl.trim();
    if (cleanAmount <= 0) throw new Error('Collection amount must be greater than zero.');
    if (cleanReceiptNo.length < 3) throw new Error('Receipt / reference number is required.');
    if (!cleanReceiptUrl) throw new Error('Uploaded payment receipt proof is required.');

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      // Serialize concurrent balance/cash operations for this provider
      const [pRows] = await conn.query<RowDataPacket[]>(
        "SELECT u.id, u.full_name, pp.city_id FROM users u INNER JOIN partner_profiles pp ON pp.user_id = u.id WHERE u.id = ? AND u.role = 'partner' LIMIT 1 FOR UPDATE",
        [input.providerId]
      );
      if (!pRows.length) throw new Error('Provider not found.');
      const providerCityId = pRows[0].city_id ? Number(pRows[0].city_id) : null;
      if (actor.role === 'city_admin' && providerCityId !== actor.cityAdminProfile?.cityId) {
        throw new Error('Forbidden: Provider belongs to another city.');
      }

      const [dupReceipt] = await conn.query<RowDataPacket[]>(
        'SELECT id FROM provider_cash_collections WHERE LOWER(TRIM(receipt_number)) = LOWER(TRIM(?)) LIMIT 1 FOR UPDATE',
        [cleanReceiptNo]
      );
      if (dupReceipt.length > 0) {
        throw new Error('Duplicate receipt number: a cash collection with this receipt number already exists.');
      }

      const [liabs] = await conn.query<RowDataPacket[]>(
        "SELECT * FROM provider_cash_liabilities WHERE provider_id = ? AND status IN ('outstanding','partially_collected') ORDER BY id ASC FOR UPDATE",
        [input.providerId]
      );

      let selected = liabs;
      if (input.liabilityIds && input.liabilityIds.length > 0) {
        const uniqueLiabIds = Array.from(new Set(input.liabilityIds));
        selected = liabs.filter((l) => uniqueLiabIds.includes(Number(l.id)));
        if (selected.length !== uniqueLiabIds.length) {
          throw new Error(
            'One or more selected liability IDs are invalid, already settled, or belong to a different provider.'
          );
        }
      }

      const totalDue = roundCurrency(selected.reduce((s, l) => s + Math.max(0, Number(l.platform_commission_due) - Number(l.amount_collected)), 0));
      if (totalDue <= 0) throw new Error('No outstanding cash commission liabilities found for this provider.');
      if (cleanAmount > totalDue + 0.01) {
        throw new Error(`Collected amount ₹${cleanAmount} exceeds outstanding platform commission liability ₹${totalDue}.`);
      }

      const [colRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO provider_cash_collections (provider_id, city_id, collected_by, amount, payment_method, receipt_number, receipt_url, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)`,
        [input.providerId, providerCityId, actor.id, cleanAmount, input.paymentMethod, cleanReceiptNo, cleanReceiptUrl, input.notes.trim()]
      );

      let rem = cleanAmount;
      for (const l of selected) {
        if (rem <= 0.009) break;
        const due = Number(l.platform_commission_due);
        const already = Number(l.amount_collected);
        const remaining = roundCurrency(Math.max(0, due - already));
        const alloc = roundCurrency(Math.min(remaining, rem));
        const nextCollected = roundCurrency(already + alloc);
        const nextStatus = due - nextCollected <= 0.01 ? 'settled' : 'partially_collected';
        await conn.query(
          'UPDATE provider_cash_liabilities SET amount_collected = ?, status = ?, last_collection_id = ? WHERE id = ?',
          [nextCollected, nextStatus, colRes.insertId, l.id]
        );
        if (nextStatus === 'settled') {
          await conn.query(
            "UPDATE provider_earnings SET platform_fee_status = 'collected', platform_fee_settled_at = NOW(), cash_collection_id = ?, commission_status = 'Settled' WHERE id = ?",
            [colRes.insertId, l.earning_id]
          );
          await this.accrueManagerCommissionIfEligibleTx(conn, Number(l.earning_id));
        }
        rem = roundCurrency(rem - alloc);
      }

      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          input.providerId,
          providerCityId,
          'Cash Commission Collection Recorded',
          `₹${cleanAmount} platform commission collected (${input.paymentMethod.toUpperCase()}, Receipt: ${cleanReceiptNo}).`.slice(0, 360),
        ]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'PROVIDER_CASH_COLLECTED', 'provider_cash_collection', ?, ?)",
        [actor.id, colRes.insertId, `${pRows[0].full_name}: ₹${cleanAmount} (${cleanReceiptNo})`.slice(0, 360)]
      );
      await conn.commit();
      const all = await this.listCashCollections({ providerId: input.providerId });
      return all.find((c) => c.id === colRes.insertId)!;
    } catch (err) {
      await conn.rollback();
      const code = (err as { code?: string })?.code;
      if (code === 'ER_DUP_ENTRY') {
        throw new Error('Duplicate receipt number: a cash collection with this receipt number already exists.');
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  async setCityManagerCommissionRate(superAdmin: SafeUser, cityId: number, commissionPercent: number): Promise<CityManagerRateConfig> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can configure Area Manager commission rates.');
    const pct = roundCurrency(commissionPercent);
    if (pct < 0 || pct > 50) throw new Error('Manager commission rate must be between 0% and 50%.');
    const [cities] = await this.pool.query<RowDataPacket[]>('SELECT id, name FROM cities WHERE id = ? LIMIT 1', [cityId]);
    if (!cities.length) throw new Error('City not found.');
    await this.pool.query(
      `INSERT INTO city_manager_commission_rates (city_id, commission_percent, updated_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE commission_percent = VALUES(commission_percent), updated_by = VALUES(updated_by)`,
      [cityId, pct, superAdmin.id]
    );
    await this.addLog(superAdmin.id, superAdmin.fullName, 'CITY_MANAGER_RATE_UPDATED', 'city', cityId, `${cities[0].name} manager default rate: ${pct}%`);
    return { cityId, cityName: String(cities[0].name), commissionPercent: pct, updatedAt: new Date().toISOString() };
  }

  async setManagerCommissionRate(superAdmin: SafeUser, cityAdminId: number, commissionPercent: number | null): Promise<CityAdminRecord> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can configure Area Manager commission rates.');
    if (commissionPercent !== null && (commissionPercent < 0 || commissionPercent > 50)) {
      throw new Error('Manager commission rate must be between 0% and 50%.');
    }
    const updated = await this.updateCityAdmin(superAdmin, cityAdminId, { commissionRate: commissionPercent });
    await this.addLog(
      superAdmin.id,
      superAdmin.fullName,
      'MANAGER_RATE_UPDATED',
      'city_admin',
      cityAdminId,
      `${updated.fullName} individual rate: ${commissionPercent === null ? 'City Default' : `${commissionPercent}%`}`
    );
    return updated;
  }

  async recordManagerCommissionSettlement(
    superAdmin: SafeUser,
    input: { cityAdminId: number; amount: number; paymentMethod: PayoutMethod; paymentReference: string; receiptUrl: string; notes: string }
  ): Promise<ManagerCommissionSettlementRecord> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can settle Area Manager commissions.');
    const amount = roundCurrency(input.amount);
    if (amount <= 0) throw new Error('Settlement amount must be greater than zero.');
    if (input.paymentReference.trim().length < 4) throw new Error('Valid payment reference is required.');
    if (!input.receiptUrl.trim()) throw new Error('Payment receipt upload is required to confirm manager settlement.');

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [caRows] = await conn.query<RowDataPacket[]>(
        `SELECT ca.*, u.full_name, c.name AS city_name
         FROM city_admins ca
         INNER JOIN users u ON u.id = ca.user_id
         INNER JOIN cities c ON c.id = ca.city_id
         WHERE ca.id = ? LIMIT 1 FOR UPDATE`,
        [input.cityAdminId]
      );
      if (!caRows.length) throw new Error('Area Manager not found.');
      const ca = caRows[0];

      const cleanRef = input.paymentReference.trim();
      const [dupRef] = await conn.query<RowDataPacket[]>(
        'SELECT id FROM manager_commission_settlements WHERE LOWER(TRIM(payment_reference)) = LOWER(TRIM(?)) LIMIT 1 FOR UPDATE',
        [cleanRef]
      );
      if (dupRef.length > 0) {
        throw new Error('Duplicate payment reference: a manager commission settlement with this reference already exists.');
      }

      const [openRows] = await conn.query<RowDataPacket[]>(
        "SELECT * FROM manager_commission_ledger WHERE city_admin_id = ? AND status IN ('payable','partially_settled') ORDER BY id ASC FOR UPDATE",
        [input.cityAdminId]
      );
      const totalPayable = roundCurrency(
        openRows.reduce((s, r) => s + Math.max(0, Number(r.manager_commission) - Number(r.settled_amount)), 0)
      );
      if (totalPayable <= 0) throw new Error('No unsettled manager commission balance found.');
      if (amount > totalPayable + 0.01) {
        throw new Error(`Settlement amount ₹${amount} exceeds payable balance ₹${totalPayable}.`);
      }

      const [settleRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO manager_commission_settlements (city_admin_id, manager_user_id, city_id, amount, payment_method, payment_reference, receipt_url, confirmed_by, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [ca.id, ca.user_id, ca.city_id, amount, input.paymentMethod, cleanRef, input.receiptUrl.trim(), superAdmin.id, input.notes.trim()]
      );

      let rem = amount;
      for (const row of openRows) {
        if (rem <= 0.009) break;
        const comm = Number(row.manager_commission);
        const already = Number(row.settled_amount);
        const alloc = roundCurrency(Math.min(Math.max(0, comm - already), rem));
        const nextSettled = roundCurrency(already + alloc);
        const nextStatus = comm - nextSettled <= 0.01 ? 'settled' : 'partially_settled';
        await conn.query(
          'UPDATE manager_commission_ledger SET settled_amount = ?, status = ?, settlement_id = ? WHERE id = ?',
          [nextSettled, nextStatus, settleRes.insertId, row.id]
        );
        rem = roundCurrency(rem - alloc);
      }

      await conn.query(
        'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
        [
          Number(ca.user_id),
          Number(ca.city_id),
          'Manager Commission Settled',
          `₹${amount} Area Manager commission paid via ${input.paymentMethod.toUpperCase()} (Ref: ${cleanRef}).`.slice(0, 360),
        ]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'MANAGER_COMMISSION_SETTLED', 'manager_commission_settlement', ?, ?)",
        [superAdmin.id, settleRes.insertId, `${ca.full_name}: ₹${amount} (${cleanRef})`.slice(0, 360)]
      );
      await conn.commit();
      return {
        id: settleRes.insertId,
        cityAdminId: Number(ca.id),
        managerUserId: Number(ca.user_id),
        managerName: String(ca.full_name),
        cityId: Number(ca.city_id),
        cityName: String(ca.city_name),
        amount,
        paymentMethod: input.paymentMethod,
        paymentReference: cleanRef,
        receiptUrl: input.receiptUrl.trim(),
        confirmedById: superAdmin.id,
        confirmedByName: superAdmin.fullName,
        notes: input.notes.trim(),
        settledAt: new Date().toISOString(),
      };
    } catch (err) {
      await conn.rollback();
      const code = (err as { code?: string })?.code;
      if (code === 'ER_DUP_ENTRY') {
        throw new Error('Duplicate payment reference: a manager commission settlement with this reference already exists.');
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  async submitPayoutRequest(
    partner: SafeUser,
    input: { requestedAmount: number; paymentMethod: 'upi' | 'bank_transfer'; payoutDestination: string; providerNotes: string }
  ): Promise<ProviderPayoutRequestRecord> {
    if (partner.role !== 'partner' || partner.partnerProfile?.approvalStatus !== 'approved') {
      throw new Error('Only approved providers can submit withdrawal requests.');
    }
    const requestedAmount = roundCurrency(input.requestedAmount);
    if (requestedAmount <= 0) throw new Error('Requested payout amount must be greater than zero.');

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [partner.id]);
      const summary = await this.computeProviderFinancialSummaryTx(conn, partner.id);
      if (requestedAmount > summary.availableBalance + 0.01) {
        throw new Error(`Requested amount ₹${requestedAmount} exceeds your available withdrawable balance of ₹${summary.availableBalance}.`);
      }
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO provider_payout_requests (provider_id, city_id, requested_amount, available_snapshot, payment_method, payout_destination, status, provider_notes)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`,
        [partner.id, summary.cityId, requestedAmount, summary.availableBalance, input.paymentMethod, input.payoutDestination.trim(), input.providerNotes.trim()]
      );
      await conn.query(
        "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'PAYOUT_REQUEST_SUBMITTED', 'provider_payout_request', ?, ?)",
        [partner.id, res.insertId, `₹${requestedAmount} via ${input.paymentMethod.toUpperCase()}`.slice(0, 360)]
      );
      await conn.commit();
      const list = await this.listPayoutRequests({ providerId: partner.id });
      return list.find((r) => r.id === res.insertId)!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async processPayoutRequest(
    superAdmin: SafeUser,
    requestId: number,
    action: 'approve' | 'processing' | 'mark_paid' | 'reject' | 'fail',
    input: { adminRemarks?: string; paymentReference?: string; receiptUrl?: string }
  ): Promise<ProviderPayoutRequestRecord> {
    if (superAdmin.role !== 'admin') {
      throw new Error('Forbidden: Only Super Admin can approve, process, or mark provider payout requests as paid.');
    }
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      // Acquire lock on provider row FIRST to prevent deadlocks and serialize all payout/balance operations
      const [metaRows] = await conn.query<RowDataPacket[]>(
        'SELECT provider_id FROM provider_payout_requests WHERE id = ? LIMIT 1',
        [requestId]
      );
      if (!metaRows.length) throw new Error('Payout request not found.');
      const lockedProviderId = Number(metaRows[0].provider_id);
      await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [lockedProviderId]);

      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM provider_payout_requests WHERE id = ? LIMIT 1 FOR UPDATE',
        [requestId]
      );
      if (!rows.length) throw new Error('Payout request not found.');
      const req = rows[0];
      const currentStatus = req.status as PayoutRequestStatus;
      const reqAmount = Number(req.requested_amount);
      const remarks = (input.adminRemarks || '').trim().slice(0, 360);

      if (action === 'approve') {
        if (currentStatus !== 'Pending') throw new Error(`Cannot approve a request in ${currentStatus} state.`);
        await conn.query(
          "UPDATE provider_payout_requests SET status = 'Approved', reviewed_by = ?, reviewed_at = NOW(), admin_remarks = COALESCE(NULLIF(?, ''), admin_remarks) WHERE id = ?",
          [superAdmin.id, remarks, requestId]
        );
      } else if (action === 'processing') {
        if (currentStatus !== 'Pending' && currentStatus !== 'Approved') throw new Error(`Cannot mark processing from ${currentStatus} state.`);
        await conn.query(
          "UPDATE provider_payout_requests SET status = 'Processing', reviewed_by = COALESCE(reviewed_by, ?), reviewed_at = COALESCE(reviewed_at, NOW()), admin_remarks = COALESCE(NULLIF(?, ''), admin_remarks) WHERE id = ?",
          [superAdmin.id, remarks, requestId]
        );
      } else if (action === 'reject') {
        if (currentStatus !== 'Pending' && currentStatus !== 'Approved') throw new Error(`Cannot reject a request in ${currentStatus} state.`);
        await conn.query(
          "UPDATE provider_payout_requests SET status = 'Rejected', reviewed_by = ?, reviewed_at = NOW(), admin_remarks = ? WHERE id = ?",
          [superAdmin.id, remarks, requestId]
        );
        await conn.query(
          'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
          [req.provider_id, req.city_id ?? null, 'Payout Request Rejected', `Your ₹${reqAmount} withdrawal request was rejected.${remarks ? ` Remarks: ${remarks}` : ''}`.slice(0, 360)]
        );
      } else if (action === 'fail') {
        if (currentStatus !== 'Approved' && currentStatus !== 'Processing') throw new Error(`Cannot mark failed from ${currentStatus} state.`);
        await conn.query("UPDATE provider_payout_requests SET status = 'Failed', admin_remarks = ? WHERE id = ?", [remarks, requestId]);
        await conn.query(
          'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
          [req.provider_id, req.city_id ?? null, 'Payout Transfer Failed', `Your ₹${reqAmount} payout failed and funds were unlocked.${remarks ? ` Details: ${remarks}` : ''}`.slice(0, 360)]
        );
      } else if (action === 'mark_paid') {
        if (currentStatus !== 'Pending' && currentStatus !== 'Approved' && currentStatus !== 'Processing') {
          throw new Error(`Cannot mark paid from ${currentStatus} state.`);
        }
        const cleanRef = (input.paymentReference || '').trim();
        const cleanReceipt = (input.receiptUrl || '').trim();
        if (cleanRef.length < 4) throw new Error('A valid payment transaction reference is required to mark a payout Paid.');
        if (!cleanReceipt) throw new Error('Uploaded payment proof / receipt is required to mark a payout Paid.');

        const [dupRef] = await conn.query<RowDataPacket[]>(
          'SELECT id FROM provider_payouts WHERE LOWER(TRIM(payment_reference)) = LOWER(TRIM(?)) LIMIT 1 FOR UPDATE',
          [cleanRef]
        );
        if (dupRef.length > 0) {
          throw new Error('Duplicate payment reference: a provider payout with this reference already exists.');
        }

        // Compute true eligible balance EXCLUDING this request (never add reqAmount back to a clamped 0!)
        const eligibleSummary = await this.computeProviderFinancialSummaryTx(conn, Number(req.provider_id), {
          excludeRequestId: requestId,
        });
        if (reqAmount > eligibleSummary.availableBalance + 0.01) {
          throw new Error(
            `Cannot mark paid: ₹${reqAmount} exceeds eligible withdrawable balance ₹${eligibleSummary.availableBalance} (after deducting outstanding cash liabilities ₹${eligibleSummary.outstandingCashLiability} and other locked requests ₹${eligibleSummary.lockedInRequests}).`
          );
        }

        const [payRes] = await conn.query<ResultSetHeader>(
          'INSERT INTO provider_payouts (provider_id, city_id, amount, payment_method, payment_reference, receipt_url, confirmed_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [req.provider_id, req.city_id ?? null, reqAmount, req.payment_method, cleanRef, cleanReceipt, superAdmin.id, (remarks || req.provider_notes || 'Payout request settled').slice(0, 255)]
        );

        const [eligibleEarnings] = await conn.query<RowDataPacket[]>(
          "SELECT * FROM provider_earnings WHERE provider_id = ? AND customer_payment_mode = 'upi_platform' ORDER BY id ASC FOR UPDATE",
          [req.provider_id]
        );
        let rem = reqAmount;
        for (const earn of eligibleEarnings) {
          if (rem <= 0.009) break;
          const totalEarn = Number(earn.provider_earning);
          const alreadySettled = Number(earn.settled_amount ?? (earn.payment_status === 'Paid' ? totalEarn : 0));
          const unpaid = roundCurrency(Math.max(0, totalEarn - alreadySettled));
          if (unpaid <= 0.009) continue;
          const alloc = roundCurrency(Math.min(unpaid, rem));
          const nextSettled = roundCurrency(alreadySettled + alloc);
          const fullyPaid = nextSettled >= totalEarn - 0.01;
          await conn.query(
            "UPDATE provider_earnings SET settled_amount = ?, payout_id = ?, payment_status = IF(?, 'Paid', payment_status), commission_status = IF(?, 'Settled', commission_status) WHERE id = ?",
            [nextSettled, payRes.insertId, fullyPaid ? 1 : 0, fullyPaid ? 1 : 0, earn.id]
          );
          rem = roundCurrency(rem - alloc);
        }

        await conn.query(
          `UPDATE provider_payout_requests
           SET status = 'Paid', payment_reference = ?, receipt_url = ?, admin_remarks = COALESCE(NULLIF(?, ''), admin_remarks),
               reviewed_by = COALESCE(reviewed_by, ?), reviewed_at = COALESCE(reviewed_at, NOW()),
               paid_by = ?, paid_at = NOW(), payout_id = ?
           WHERE id = ?`,
          [cleanRef, cleanReceipt, remarks, superAdmin.id, superAdmin.id, payRes.insertId, requestId]
        );
        await conn.query(
          'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
          [req.provider_id, req.city_id ?? null, 'Withdrawal Paid', `₹${reqAmount} payout transferred via ${String(req.payment_method).toUpperCase()} (Ref: ${cleanRef}).`.slice(0, 360)]
        );
      }

      await conn.query(
        'INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)',
        [superAdmin.id, `PAYOUT_REQUEST_${action.toUpperCase()}`, 'provider_payout_request', requestId, `Provider #${req.provider_id}: ₹${reqAmount}`.slice(0, 360)]
      );
      await conn.commit();
      const list = await this.listPayoutRequests();
      return list.find((r) => r.id === requestId)!;
    } catch (err) {
      await conn.rollback();
      const code = (err as { code?: string })?.code;
      if (code === 'ER_DUP_ENTRY') {
        throw new Error('Duplicate payment reference: a provider payout with this reference already exists.');
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  async getPartnerFinanceSummary(partnerId: number) {
    const conn = await this.pool.getConnection();
    let summary: ProviderFinancialSummary;
    try {
      summary = await this.computeProviderFinancialSummaryTx(conn, partnerId);
    } finally {
      conn.release();
    }
    const [earnings, cashLiabilities, cashCollections, payoutRequests, payouts] = await Promise.all([
      this.listProviderEarnings({ providerId: partnerId }),
      this.listCashLiabilities({ providerId: partnerId }),
      this.listCashCollections({ providerId: partnerId }),
      this.listPayoutRequests({ providerId: partnerId }),
      this.listProviderPayouts({ providerId: partnerId }),
    ]);
    return { summary, earnings, cashLiabilities, cashCollections, payoutRequests, payouts };
  }

  private async listManagerLedger(scopedCityAdminId?: number | null): Promise<ManagerCommissionLedgerRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (scopedCityAdminId) {
      conds.push('m.city_admin_id = ?');
      params.push(scopedCityAdminId);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT m.*, u.full_name AS manager_name, c.name AS city_name, b.booking_code, s.name AS service_name
       FROM manager_commission_ledger m
       INNER JOIN users u ON u.id = m.manager_user_id
       INNER JOIN cities c ON c.id = m.city_id
       INNER JOIN bookings b ON b.id = m.booking_id
       INNER JOIN services s ON s.id = b.service_id
       ${where}
       ORDER BY m.created_at DESC`,
      params
    );
    return rows.map((r) => {
      const comm = Number(r.manager_commission);
      const settled = Number(r.settled_amount);
      return {
        id: Number(r.id),
        cityAdminId: Number(r.city_admin_id),
        managerUserId: Number(r.manager_user_id),
        managerName: String(r.manager_name),
        cityId: Number(r.city_id),
        cityName: String(r.city_name),
        bookingId: Number(r.booking_id),
        bookingCode: String(r.booking_code),
        serviceName: String(r.service_name),
        earningId: Number(r.earning_id),
        ledgerMonth: String(r.ledger_month),
        platformCommissionBase: Number(r.platform_commission_base),
        managerPercent: Number(r.manager_percent),
        managerCommission: comm,
        settledAmount: settled,
        remainingPayable: roundCurrency(Math.max(0, comm - settled)),
        status: r.status,
        settlementId: r.settlement_id ? Number(r.settlement_id) : null,
        createdAt: new Date(r.created_at).toISOString(),
      };
    });
  }

  private async listManagerSettlements(scopedCityAdminId?: number | null): Promise<ManagerCommissionSettlementRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (scopedCityAdminId) {
      conds.push('ms.city_admin_id = ?');
      params.push(scopedCityAdminId);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT ms.*, mu.full_name AS manager_name, cu.full_name AS confirmed_by_name, c.name AS city_name
       FROM manager_commission_settlements ms
       INNER JOIN users mu ON mu.id = ms.manager_user_id
       INNER JOIN users cu ON cu.id = ms.confirmed_by
       INNER JOIN cities c ON c.id = ms.city_id
       ${where}
       ORDER BY ms.settled_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      cityAdminId: Number(r.city_admin_id),
      managerUserId: Number(r.manager_user_id),
      managerName: String(r.manager_name),
      cityId: Number(r.city_id),
      cityName: String(r.city_name),
      amount: Number(r.amount),
      paymentMethod: r.payment_method as PayoutMethod,
      paymentReference: String(r.payment_reference),
      receiptUrl: String(r.receipt_url),
      confirmedById: Number(r.confirmed_by),
      confirmedByName: String(r.confirmed_by_name),
      notes: r.notes || '',
      settledAt: new Date(r.settled_at).toISOString(),
    }));
  }

  private buildManagerSummaries(
    cityAdmins: CityAdminRecord[],
    cityRatesMap: Map<number, number>,
    ledger: ManagerCommissionLedgerRecord[]
  ): ManagerFinancialSummary[] {
    return cityAdmins.map((ca) => {
      const rows = ledger.filter((m) => m.cityAdminId === ca.id);
      const totalEarned = roundCurrency(rows.reduce((s, r) => s + r.managerCommission, 0));
      const totalSettled = roundCurrency(rows.reduce((s, r) => s + r.settledAmount, 0));
      const remainingPayable = roundCurrency(rows.reduce((s, r) => s + r.remainingPayable, 0));
      const monthMap = new Map<string, { month: string; bookingsCount: number; platformCommissionBase: number; earned: number; settled: number; remaining: number }>();
      for (const r of rows) {
        const cur = monthMap.get(r.ledgerMonth) || { month: r.ledgerMonth, bookingsCount: 0, platformCommissionBase: 0, earned: 0, settled: 0, remaining: 0 };
        cur.bookingsCount += 1;
        cur.platformCommissionBase = roundCurrency(cur.platformCommissionBase + r.platformCommissionBase);
        cur.earned = roundCurrency(cur.earned + r.managerCommission);
        cur.settled = roundCurrency(cur.settled + r.settledAmount);
        cur.remaining = roundCurrency(cur.remaining + r.remainingPayable);
        monthMap.set(r.ledgerMonth, cur);
      }
      return {
        cityAdminId: ca.id,
        managerUserId: ca.userId,
        managerName: ca.fullName,
        email: ca.email,
        phone: ca.phone,
        cityId: ca.cityId,
        cityName: ca.cityName,
        configuredRate: ca.commissionRate,
        cityDefaultRate: cityRatesMap.get(ca.cityId) ?? 0,
        effectiveRate: ca.effectiveCommissionRate ?? 0,
        isActive: ca.isActive,
        totalEarned,
        totalSettled,
        remainingPayable,
        monthlyBreakdown: Array.from(monthMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
      };
    });
  }

  async getManagerFinanceSelf(cityAdminUser: SafeUser) {
    const allAdmins = await this.listCityAdmins();
    const self = allAdmins.find((c) => c.userId === cityAdminUser.id);
    if (!self) return { summary: null, ledger: [], settlements: [] };
    const [ledger, settlements, [rateRows]] = await Promise.all([
      this.listManagerLedger(self.id),
      this.listManagerSettlements(self.id),
      this.pool.query<RowDataPacket[]>('SELECT city_id, commission_percent FROM city_manager_commission_rates WHERE city_id = ?', [self.cityId]),
    ]);
    const rateMap = new Map(rateRows.map((r) => [Number(r.city_id), Number(r.commission_percent)]));
    return {
      summary: this.buildManagerSummaries([self], rateMap, ledger)[0] || null,
      ledger,
      settlements,
    };
  }

  async getFinanceOverview(actor: SafeUser): Promise<FinanceDashboardOverview> {
    const scopedCityId = actor.role === 'city_admin' ? (actor.cityAdminProfile?.cityId ?? -1) : null;
    const allAdmins = await this.listCityAdmins();
    const selfCa = actor.role === 'city_admin' ? allAdmins.find((a) => a.userId === actor.id) : null;
    const mgrScopeId = actor.role === 'city_admin' ? (selfCa?.id ?? -1) : null;

    const [earnings, payouts, cashLiabilities, cashCollections, rawPayoutRequests, managerLedger, managerSettlements, cities, [cityRateRows], partners] =
      await Promise.all([
        this.listProviderEarnings({ cityId: scopedCityId }),
        this.listProviderPayouts({ cityId: scopedCityId }),
        this.listCashLiabilities({ cityId: scopedCityId }),
        this.listCashCollections({ cityId: scopedCityId }),
        this.listPayoutRequests({ cityId: scopedCityId }),
        this.listManagerLedger(mgrScopeId),
        this.listManagerSettlements(mgrScopeId),
        this.listCities(true),
        this.pool.query<RowDataPacket[]>('SELECT * FROM city_manager_commission_rates'),
        this.listUsersByRole('partner', scopedCityId),
      ]);

    const conn = await this.pool.getConnection();
    const providerSummaries: ProviderFinancialSummary[] = [];
    try {
      for (const p of partners) {
        providerSummaries.push(await this.computeProviderFinancialSummaryTx(conn, p.id));
      }
    } finally {
      conn.release();
    }
    const summaryMap = new Map(providerSummaries.map((s) => [s.providerId, s.availableBalance]));
    const payoutRequests = rawPayoutRequests.map((r) => ({
      ...r,
      currentAvailableBalance: summaryMap.get(r.providerId) ?? r.availableSnapshot,
    }));

    const rateRowsMap = new Map(cityRateRows.map((r) => [Number(r.city_id), { pct: Number(r.commission_percent), updatedAt: new Date(r.updated_at).toISOString() }]));
    const ratePctMap = new Map(cityRateRows.map((r) => [Number(r.city_id), Number(r.commission_percent)]));

    const visibleCities = scopedCityId ? cities.filter((c) => c.id === scopedCityId) : cities;
    const cityManagerRates: CityManagerRateConfig[] = visibleCities.map((c) => ({
      cityId: c.id,
      cityName: c.name,
      commissionPercent: rateRowsMap.get(c.id)?.pct ?? 0,
      updatedAt: rateRowsMap.get(c.id)?.updatedAt ?? null,
    }));

    const targetAdmins = actor.role === 'city_admin' ? (selfCa ? [selfCa] : []) : allAdmins;
    const managerSummaries = this.buildManagerSummaries(targetAdmins, ratePctMap, managerLedger);

    const monthlyMap = new Map<string, { month: string; bookingsCount: number; bookingValue: number; platformCommission: number; providerEarnings: number; providerPayouts: number; cashCollected: number; managerCommission: number }>();
    const yearlyMap = new Map<string, { year: string; bookingsCount: number; bookingValue: number; platformCommission: number; providerEarnings: number; providerPayouts: number; cashCollected: number; managerCommission: number }>();

    const ensureMonth = (m: string) => {
      if (!monthlyMap.has(m)) monthlyMap.set(m, { month: m, bookingsCount: 0, bookingValue: 0, platformCommission: 0, providerEarnings: 0, providerPayouts: 0, cashCollected: 0, managerCommission: 0 });
      return monthlyMap.get(m)!;
    };
    const ensureYear = (y: string) => {
      if (!yearlyMap.has(y)) yearlyMap.set(y, { year: y, bookingsCount: 0, bookingValue: 0, platformCommission: 0, providerEarnings: 0, providerPayouts: 0, cashCollected: 0, managerCommission: 0 });
      return yearlyMap.get(y)!;
    };

    for (const e of earnings) {
      const m = e.createdAt.slice(0, 7);
      const y = e.createdAt.slice(0, 4);
      const mr = ensureMonth(m);
      const yr = ensureYear(y);
      mr.bookingsCount += 1;
      mr.bookingValue = roundCurrency(mr.bookingValue + e.grossAmount);
      mr.platformCommission = roundCurrency(mr.platformCommission + e.platformCommission);
      mr.providerEarnings = roundCurrency(mr.providerEarnings + e.providerEarning);
      yr.bookingsCount += 1;
      yr.bookingValue = roundCurrency(yr.bookingValue + e.grossAmount);
      yr.platformCommission = roundCurrency(yr.platformCommission + e.platformCommission);
      yr.providerEarnings = roundCurrency(yr.providerEarnings + e.providerEarning);
    }
    for (const p of payouts) {
      const mr = ensureMonth(p.paidAt.slice(0, 7));
      const yr = ensureYear(p.paidAt.slice(0, 4));
      mr.providerPayouts = roundCurrency(mr.providerPayouts + p.amount);
      yr.providerPayouts = roundCurrency(yr.providerPayouts + p.amount);
    }
    for (const c of cashCollections.filter((x) => x.status === 'confirmed')) {
      const mr = ensureMonth(c.collectedAt.slice(0, 7));
      const yr = ensureYear(c.collectedAt.slice(0, 4));
      mr.cashCollected = roundCurrency(mr.cashCollected + c.amount);
      yr.cashCollected = roundCurrency(yr.cashCollected + c.amount);
    }
    for (const ml of managerLedger) {
      const mr = ensureMonth(ml.ledgerMonth);
      const yr = ensureYear(ml.ledgerMonth.slice(0, 4));
      mr.managerCommission = roundCurrency(mr.managerCommission + ml.managerCommission);
      yr.managerCommission = roundCurrency(yr.managerCommission + ml.managerCommission);
    }

    return {
      totalCompletedBookingValue: roundCurrency(earnings.reduce((s, e) => s + e.grossAmount, 0)),
      totalPlatformCommission: roundCurrency(earnings.reduce((s, e) => s + e.platformCommission, 0)),
      settledPlatformCommission: roundCurrency(earnings.filter((e) => e.platformFeeStatus === 'collected').reduce((s, e) => s + e.platformCommission, 0)),
      unsettledPlatformCommission: roundCurrency(earnings.filter((e) => e.platformFeeStatus !== 'collected').reduce((s, e) => s + e.platformCommission, 0)),
      totalProviderEarnings: roundCurrency(earnings.reduce((s, e) => s + e.providerEarning, 0)),
      totalProviderPayouts: roundCurrency(payouts.reduce((s, p) => s + p.amount, 0)),
      pendingPayoutLiabilities: roundCurrency(providerSummaries.reduce((s, p) => s + p.availableBalance, 0)),
      lockedPayoutRequests: roundCurrency(payoutRequests.filter((r) => r.status === 'Pending' || r.status === 'Approved' || r.status === 'Processing').reduce((s, r) => s + r.requestedAmount, 0)),
      totalCashCollected: roundCurrency(cashCollections.filter((c) => c.status === 'confirmed').reduce((s, c) => s + c.amount, 0)),
      outstandingCashCollection: roundCurrency(cashLiabilities.filter((l) => l.status !== 'settled').reduce((s, l) => s + l.remainingDue, 0)),
      totalManagerCommissionEarned: roundCurrency(managerLedger.reduce((s, m) => s + m.managerCommission, 0)),
      totalManagerCommissionSettled: roundCurrency(managerLedger.reduce((s, m) => s + m.settledAmount, 0)),
      remainingManagerCommissionPayable: roundCurrency(managerLedger.reduce((s, m) => s + m.remainingPayable, 0)),
      monthlySummary: Array.from(monthlyMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
      yearlySummary: Array.from(yearlyMap.values()).sort((a, b) => b.year.localeCompare(a.year)),
      providerSummaries,
      cashLiabilities,
      cashCollections,
      payoutRequests,
      cityManagerRates,
      managerSummaries,
      managerLedger,
      managerSettlements,
    };
  }

  // ---------- Stage 3: Flexible Pricing, Provider Prep & Estimate Workflow ----------

  async getBookingEstimateBundle(actor: SafeUser, bookingId: number) {
    const [bRows] = await this.pool.query<RowDataPacket[]>(
      'SELECT * FROM bookings WHERE id = ? LIMIT 1',
      [bookingId]
    );
    if (!bRows.length) throw new Error('Booking not found.');
    const b = bRows[0];
    if (actor.role === 'customer' && Number(b.customer_id) !== actor.id) {
      throw new Error('Forbidden: You can only view estimates for your own bookings.');
    }
    if (actor.role === 'partner' && Number(b.assigned_partner_id) !== actor.id) {
      throw new Error('Forbidden: You can only view estimates for jobs assigned to you.');
    }
    if (
      actor.role === 'city_admin' &&
      (b.city_id === null || b.city_id === undefined || Number(b.city_id) !== (actor.cityAdminProfile?.cityId ?? -1))
    ) {
      throw new Error('Forbidden: Booking belongs to another city.');
    }
    const list = await this.listBookings({ bookingId });
    const booking = list[0];
    if (!booking) throw new Error('Booking not found.');
    return {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      pricingType: booking.pricingType,
      baseAmount: booking.baseAmount ?? booking.quotedAmount,
      approvedAdditionalAmount: booking.approvedAdditionalAmount ?? 0,
      quotedAmount: booking.quotedAmount,
      activeEstimateStatus: booking.activeEstimateStatus || 'none',
      originalScopeSafe: booking.originalScopeSafe ?? null,
      providerPrepStatus: booking.providerPrepStatus || 'inspection_required',
      providerPrepNotes: booking.providerPrepNotes || '',
      estimates: booking.estimates || [],
      history: booking.estimateHistory || [],
    };
  }

  async updateProviderPrepStatus(
    actor: SafeUser,
    bookingId: number,
    input: { prepStatus: ProviderPrepStatus; prepNotes?: string }
  ): Promise<BookingRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM bookings WHERE id = ? LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      if (!rows.length) throw new Error('Booking not found.');
      const b = rows[0];
      if (actor.role !== 'partner' || Number(b.assigned_partner_id) !== actor.id) {
        throw new Error('Forbidden: Only the assigned service provider can update preparation status.');
      }
      if (actor.partnerProfile?.approvalStatus !== 'approved') {
        throw new Error('Provider account must be approved before updating job preparation status.');
      }
      if (b.status === 'Completed' || b.status === 'Cancelled') {
        throw new Error(`Cannot update preparation status for a ${b.status} booking.`);
      }
      const notes = String(input.prepNotes || '').trim().slice(0, 500);
      await conn.query(
        `UPDATE bookings
         SET provider_prep_status = ?, provider_prep_notes = ?, provider_prep_updated_at = NOW()
         WHERE id = ?`,
        [input.prepStatus, notes, bookingId]
      );
      await conn.query(
        `INSERT INTO booking_estimate_history
         (booking_id, estimate_id, actor_id, actor_name, actor_role, action, comment, snapshot_json)
         VALUES (?, NULL, ?, ?, ?, 'prep_status_updated', ?, ?)`,
        [
          bookingId,
          actor.id,
          actor.fullName,
          actor.role,
          notes || `Preparation status set to ${input.prepStatus.replace(/_/g, ' ')}`,
          JSON.stringify({ prepStatus: input.prepStatus, quotedAmountUnchanged: Number(b.quoted_amount) }),
        ]
      );
      await conn.commit();
      await this.addNotification(
        Number(b.customer_id),
        `Prep Update: ${b.booking_code}`,
        `${actor.fullName} updated preparation status to "${input.prepStatus.replace(/_/g, ' ')}". Your booking price has not changed.`,
        b.city_id ? Number(b.city_id) : null
      );
      const list = await this.listBookings({ bookingId });
      return list[0]!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async submitBookingEstimate(
    actor: SafeUser,
    bookingId: number,
    input: {
      inspectionSummary: string;
      providerNotes?: string;
      originalScopeSafe?: boolean | null;
      items: EstimateItemInput[];
    }
  ): Promise<{ booking: BookingRecord; estimate: BookingEstimateRecord }> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM bookings WHERE id = ? LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      if (!rows.length) throw new Error('Booking not found.');
      const b = rows[0];
      if (actor.role !== 'partner' || Number(b.assigned_partner_id) !== actor.id) {
        throw new Error('Forbidden: Only the assigned provider may submit an inspection estimate.');
      }
      if (actor.partnerProfile?.approvalStatus !== 'approved') {
        throw new Error('Provider account must be approved before submitting estimates.');
      }
      if (b.status === 'Completed' || b.status === 'Cancelled') {
        throw new Error(`Cannot submit an estimate for a ${b.status} booking.`);
      }
      const [invRows] = await conn.query<RowDataPacket[]>(
        'SELECT id, status FROM invoices WHERE booking_id = ? LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      if (invRows.length > 0 && invRows[0].status === 'Paid') {
        throw new Error('Cannot revise an estimate because the booking invoice is already paid.');
      }
      const inspectionSummary = String(input.inspectionSummary || '').trim();
      if (inspectionSummary.length < 5) {
        throw new Error('Please provide a clear on-site inspection summary (at least 5 characters).');
      }
      const baseServiceAmount = b.base_amount !== null && b.base_amount !== undefined
        ? Number(b.base_amount)
        : Number(b.quoted_amount);
      const totals = calculateEstimateTotals(baseServiceAmount, input.items);

      const [maxRows] = await conn.query<RowDataPacket[]>(
        'SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM booking_estimates WHERE booking_id = ? FOR UPDATE',
        [bookingId]
      );
      const revisionNumber = Number(maxRows[0]?.max_rev || 0) + 1;

      await conn.query(
        `UPDATE booking_estimates
         SET status = 'superseded'
         WHERE booking_id = ? AND status IN ('pending_approval', 'clarification_requested')`,
        [bookingId]
      );

      const [estRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO booking_estimates
         (booking_id, revision_number, submitted_by, base_service_amount, additional_labour_amount, additional_service_amount, parts_amount, materials_amount, proposed_total, status, inspection_summary, provider_notes, original_scope_safe)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?, ?)`,
        [
          bookingId,
          revisionNumber,
          actor.id,
          totals.baseServiceAmount,
          totals.additionalLabourAmount,
          totals.additionalServiceAmount,
          totals.partsAmount,
          totals.materialsAmount,
          totals.proposedTotal,
          inspectionSummary,
          String(input.providerNotes || '').trim().slice(0, 1000) || null,
          input.originalScopeSafe === null || input.originalScopeSafe === undefined
            ? null
            : input.originalScopeSafe ? 1 : 0,
        ]
      );
      const estimateId = Number(estRes.insertId);
      for (const item of totals.normalizedItems) {
        await conn.query(
          `INSERT INTO booking_estimate_items
           (estimate_id, charge_type, description, quantity, unit_price, total_amount, reason, is_unavailable, is_unused)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            estimateId,
            item.chargeType,
            item.description,
            item.quantity,
            item.unitPrice,
            item.totalAmount,
            item.reason || null,
            item.isUnavailable ? 1 : 0,
            item.isUnused ? 1 : 0,
          ]
        );
      }

      await conn.query(
        `UPDATE bookings SET active_estimate_status = 'pending_approval', original_scope_safe = ? WHERE id = ?`,
        [
          input.originalScopeSafe === null || input.originalScopeSafe === undefined
            ? null
            : input.originalScopeSafe ? 1 : 0,
          bookingId,
        ]
      );
      await conn.query(
        `INSERT INTO booking_estimate_history
         (booking_id, estimate_id, actor_id, actor_name, actor_role, action, comment, snapshot_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bookingId,
          estimateId,
          actor.id,
          actor.fullName,
          actor.role,
          revisionNumber === 1 ? 'estimate_submitted' : 'estimate_revised',
          inspectionSummary,
          JSON.stringify({
            revisionNumber,
            baseServiceAmount: totals.baseServiceAmount,
            proposedTotal: totals.proposedTotal,
            itemCount: totals.normalizedItems.length,
          }),
        ]
      );
      await conn.commit();
      await this.addNotification(
        Number(b.customer_id),
        `Approval Needed: ${b.booking_code} (Rev ${revisionNumber})`,
        `${actor.fullName} submitted an itemized estimate of ₹${Math.round(totals.proposedTotal).toLocaleString('en-IN')}. Review before extra work begins.`,
        b.city_id ? Number(b.city_id) : null
      );
      const list = await this.listBookings({ bookingId });
      const booking = list[0]!;
      const estimate = (booking.estimates || []).find((e) => e.id === estimateId)!;
      return { booking, estimate };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async respondToBookingEstimate(
    actor: SafeUser,
    bookingId: number,
    estimateId: number,
    input: { decision: 'approve' | 'reject' | 'clarify'; comment?: string }
  ): Promise<{ booking: BookingRecord; estimate: BookingEstimateRecord }> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [bRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM bookings WHERE id = ? LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      if (!bRows.length) throw new Error('Booking not found.');
      const b = bRows[0];
      if (actor.role !== 'customer' || Number(b.customer_id) !== actor.id) {
        throw new Error('Forbidden: Only the customer who placed this booking can approve or reject estimates.');
      }
      if (b.status === 'Completed' || b.status === 'Cancelled') {
        throw new Error(`Cannot respond to an estimate on a ${b.status} booking.`);
      }
      const [estRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM booking_estimates WHERE id = ? AND booking_id = ? LIMIT 1 FOR UPDATE',
        [estimateId, bookingId]
      );
      if (!estRows.length) throw new Error('Estimate revision not found.');
      const est = estRows[0];
      if (est.status !== 'pending_approval' && est.status !== 'clarification_requested') {
        throw new Error(`This estimate revision is already "${String(est.status).replace(/_/g, ' ')}" and cannot be modified.`);
      }

      const comment = String(input.comment || '').trim().slice(0, 1000);
      if (input.decision === 'clarify' && comment.length < 3) {
        throw new Error('Please add a brief question or comment when requesting clarification.');
      }

      const proposedTotal = roundCurrency(Number(est.proposed_total));
      const baseServiceAmount = roundCurrency(Number(est.base_service_amount));
      const approvedAdd = roundCurrency(
        Number(est.additional_labour_amount) +
          Number(est.additional_service_amount) +
          Number(est.parts_amount) +
          Number(est.materials_amount)
      );

      if (input.decision === 'approve') {
        const [invRows] = await conn.query<RowDataPacket[]>(
          'SELECT id, status, tax_amount FROM invoices WHERE booking_id = ? LIMIT 1 FOR UPDATE',
          [bookingId]
        );
        if (invRows.length > 0 && invRows[0].status === 'Paid') {
          throw new Error('Invoice is already paid; contact support before approving additional charges.');
        }

        await conn.query(
          `UPDATE booking_estimates SET status = 'superseded'
           WHERE booking_id = ? AND id <> ? AND status = 'approved'`,
          [bookingId, estimateId]
        );
        await conn.query(
          `UPDATE booking_estimates
           SET status = 'approved', customer_comment = ?, responded_by = ?, responded_at = NOW()
           WHERE id = ?`,
          [comment || null, actor.id, estimateId]
        );
        await conn.query(
          `UPDATE bookings
           SET base_amount = ?, approved_additional_amount = ?, quoted_amount = ?, active_estimate_status = 'approved', original_scope_safe = 1
           WHERE id = ?`,
          [baseServiceAmount, approvedAdd, proposedTotal, bookingId]
        );
        if (invRows.length > 0 && (invRows[0].status === 'Unpaid' || invRows[0].status === 'Verification Pending')) {
          const tax = roundCurrency(Number(invRows[0].tax_amount || 0));
          await conn.query(
            'UPDATE invoices SET subtotal = ?, total_amount = ? WHERE id = ?',
            [proposedTotal, roundCurrency(proposedTotal + tax), Number(invRows[0].id)]
          );
        }
        await conn.query(
          `INSERT INTO booking_estimate_history
           (booking_id, estimate_id, actor_id, actor_name, actor_role, action, comment, snapshot_json)
           VALUES (?, ?, ?, ?, ?, 'estimate_approved', ?, ?)`,
          [
            bookingId,
            estimateId,
            actor.id,
            actor.fullName,
            actor.role,
            comment || `Approved revision ${est.revision_number} (₹${proposedTotal})`,
            JSON.stringify({ revisionNumber: Number(est.revision_number), approvedTotal: proposedTotal }),
          ]
        );
      } else if (input.decision === 'reject') {
        await conn.query(
          `UPDATE booking_estimates
           SET status = 'rejected', customer_comment = ?, responded_by = ?, responded_at = NOW()
           WHERE id = ?`,
          [comment || null, actor.id, estimateId]
        );
        const [priorApproved] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM booking_estimates WHERE booking_id = ? AND status = 'approved' LIMIT 1`,
          [bookingId]
        );
        if (!priorApproved.length) {
          const base = roundCurrency(Number(b.base_amount ?? b.quoted_amount));
          await conn.query(
            `UPDATE bookings
             SET approved_additional_amount = 0, quoted_amount = ?, active_estimate_status = 'rejected', original_scope_safe = ?
             WHERE id = ?`,
            [base, est.original_scope_safe ?? null, bookingId]
          );
          const [invRows] = await conn.query<RowDataPacket[]>(
            "SELECT id, tax_amount FROM invoices WHERE booking_id = ? AND status = 'Unpaid' LIMIT 1 FOR UPDATE",
            [bookingId]
          );
          if (invRows.length > 0) {
            const tax = roundCurrency(Number(invRows[0].tax_amount || 0));
            await conn.query(
              'UPDATE invoices SET subtotal = ?, total_amount = ? WHERE id = ?',
              [base, roundCurrency(base + tax), Number(invRows[0].id)]
            );
          }
        } else {
          await conn.query(
            `UPDATE bookings SET active_estimate_status = 'rejected', original_scope_safe = ? WHERE id = ?`,
            [est.original_scope_safe ?? null, bookingId]
          );
        }
        await conn.query(
          `INSERT INTO booking_estimate_history
           (booking_id, estimate_id, actor_id, actor_name, actor_role, action, comment, snapshot_json)
           VALUES (?, ?, ?, ?, ?, 'estimate_rejected', ?, ?)`,
          [
            bookingId,
            estimateId,
            actor.id,
            actor.fullName,
            actor.role,
            comment || `Rejected revision ${est.revision_number}. Original scope preserved.`,
            JSON.stringify({ revisionNumber: Number(est.revision_number) }),
          ]
        );
      } else {
        await conn.query(
          `UPDATE booking_estimates
           SET status = 'clarification_requested', customer_comment = ?, responded_by = ?, responded_at = NOW()
           WHERE id = ?`,
          [comment, actor.id, estimateId]
        );
        await conn.query(
          `UPDATE bookings SET active_estimate_status = 'clarification_requested' WHERE id = ?`,
          [bookingId]
        );
        await conn.query(
          `INSERT INTO booking_estimate_history
           (booking_id, estimate_id, actor_id, actor_name, actor_role, action, comment, snapshot_json)
           VALUES (?, ?, ?, ?, ?, 'estimate_clarification_requested', ?, ?)`,
          [
            bookingId,
            estimateId,
            actor.id,
            actor.fullName,
            actor.role,
            comment,
            JSON.stringify({ revisionNumber: Number(est.revision_number) }),
          ]
        );
      }

      await conn.commit();
      if (b.assigned_partner_id) {
        const verb = input.decision === 'approve' ? 'Approved' : input.decision === 'reject' ? 'Rejected' : 'Clarification Requested';
        await this.addNotification(
          Number(b.assigned_partner_id),
          `Estimate ${verb}: ${b.booking_code}`,
          input.decision === 'approve'
            ? `${actor.fullName} approved Rev ${est.revision_number} (₹${Math.round(proposedTotal).toLocaleString('en-IN')}). You may proceed.`
            : input.decision === 'reject'
              ? `${actor.fullName} declined Rev ${est.revision_number}. Do NOT perform extra work.`
              : `${actor.fullName} asked for clarification on Rev ${est.revision_number}: "${comment.slice(0, 120)}"`,
          b.city_id ? Number(b.city_id) : null
        );
      }
      const list = await this.listBookings({ bookingId });
      const booking = list[0]!;
      const estimate = (booking.estimates || []).find((e) => e.id === estimateId)!;
      return { booking, estimate };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async markJobUnresolved(actor: SafeUser, bookingId: number, reason: string): Promise<BookingRecord> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM bookings WHERE id = ? LIMIT 1 FOR UPDATE',
        [bookingId]
      );
      if (!rows.length) throw new Error('Booking not found.');
      const b = rows[0];
      if (actor.role !== 'partner' || Number(b.assigned_partner_id) !== actor.id) {
        throw new Error('Forbidden: Only the assigned provider can report this job as unresolved.');
      }
      if (b.status === 'Completed' || b.status === 'Cancelled') {
        throw new Error(`Cannot close a ${b.status} booking as unresolved.`);
      }
      const cleanReason = String(reason || '').trim().slice(0, 500);
      if (cleanReason.length < 5) {
        throw new Error('Please explain why the job cannot be completed safely under the original scope.');
      }
      const prev = String(b.status);
      await conn.query(
        `UPDATE bookings SET status = 'Cancelled', unresolved_reason = ? WHERE id = ?`,
        [cleanReason, bookingId]
      );
      await conn.query(
        `INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, note)
         VALUES (?, ?, 'Cancelled', ?, ?)`,
        [bookingId, prev, actor.id, `Unresolved / Cancelled after inspection: ${cleanReason}`.slice(0, 255)]
      );
      await conn.query(
        `INSERT INTO booking_estimate_history
         (booking_id, estimate_id, actor_id, actor_name, actor_role, action, comment, snapshot_json)
         VALUES (?, NULL, ?, ?, ?, 'job_marked_unresolved', ?, ?)`,
        [bookingId, actor.id, actor.fullName, actor.role, cleanReason, JSON.stringify({ previousStatus: prev })]
      );
      await conn.commit();
      await this.addNotification(
        Number(b.customer_id),
        `Job Closed Unresolved: ${b.booking_code}`,
        `${actor.fullName} could not safely complete the original scope without the declined repair: ${cleanReason}`,
        b.city_id ? Number(b.city_id) : null
      );
      const list = await this.listBookings({ bookingId });
      return list[0]!;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
}
