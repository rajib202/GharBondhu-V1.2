import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type {
  AdminActivityLogRecord,
  AdminOverviewStats,
  AdminReviewRecord,
  AuthProviderType,
  BookingAssignmentEntry,
  BookingCompletionOtpSummary,
  BookingCorrectionEntry,
  BookingEstimateHistoryEntry,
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
  ProviderServiceAreaRecord,
  ProviderServiceOffer,
  ProviderSuggestion,
  PublicProviderCard,
  PublicProviderProfile,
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
import { ADMIN_ENV, BCRYPT_ROUNDS, OTP_CONFIG, formatDateISO, formatDateOnly } from '../config.ts';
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
import {
  DEFAULT_PLATFORM_COMMISSION_PERCENT,
  INITIAL_CITIES,
  INITIAL_COMMISSION_RULES,
  INITIAL_MARKETPLACE_SERVICES,
  INITIAL_STATES,
  computeDefaultCityPrice,
  resolveCommissionRule,
  slugify,
} from './marketplaceData.ts';

interface InternalUser extends SafeUser {
  passwordHash: string;
}

interface InternalSession {
  id: string;
  userId: number;
  expiresAt: number;
}

interface InternalCompletionOtp {
  id: number;
  bookingId: number;
  otpHash: string;
  customerOtpEncrypted: string | null;
  deliveryChannel: 'in_app';
  status: Exclude<CompletionOtpStatus, 'none'>;
  attemptsUsed: number;
  maxAttempts: number;
  expiresAt: string;
  lockedUntil: string | null;
  requestedBy: number;
  verifiedBy: number | null;
  requestedAt: string;
  verifiedAt: string | null;
  invalidatedAt: string | null;
}

interface InternalCompletionOtpAudit extends CompletionOtpAuditEntry {
  ipAddress?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface AuthAuditLogRecord {
  id: number;
  userId: number | null;
  actorRole: string | null;
  eventType: string;
  identifierMasked: string;
  ipAddress: string;
  userAgent: string;
  outcome: 'success' | 'failure' | 'blocked';
  reason: string;
  createdAt: string;
}

const IMAGE_INSPECTION = '/src/assets/images/service_inspection_1797656572535.jpg';
const IMAGE_CLEANING = '/src/assets/images/service_cleaning_1797656573894.jpg';
const IMAGE_AC = '/src/assets/images/service_ac_maintenance_1797656574348.jpg';
const IMAGE_PLUMBING = '/src/assets/images/service_plumbing_electrical_1797656574137.jpg';
const IMAGE_WATCH = '/src/assets/images/partner_property_care_1797656575296.jpg';
const IMAGE_HERO = '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg';

const INITIAL_PLANS: SubscriptionPlanRecord[] = [
  {
    id: 1,
    slug: 'property-watch',
    name: 'Property Watch',
    tagline: 'For vacant homes, apartments, and outstation owners needing reliable eyes on the ground.',
    priceMin: 499,
    priceMax: 999,
    defaultMonthlyPrice: 699,
    features: [
      '1 scheduled site visit every month by a verified local inspector',
      'Doors, locks, windows, and roof/ceiling leakage check',
      'Written inspection report with timestamped site photographs',
      'Electricity & water meter snapshot on your dashboard',
      'Direct WhatsApp desk for urgent site follow-ups',
    ],
    isActive: true,
  },
  {
    id: 2,
    slug: 'property-management',
    name: 'Property Management',
    tagline: 'For families and landlords wanting complete upkeep and tenant coordination.',
    priceMin: 1499,
    priceMax: 2499,
    defaultMonthlyPrice: 1999,
    features: [
      '2 scheduled visits every month with detailed 10-point reports',
      'Priority dispatch for plumbers, electricians, and cleaners',
      'Tenant move-in / move-out condition checklist & archive',
      'Seasonal preventive checks before and after Assam monsoons',
      'Monthly invoices supporting cash or verified UPI payment',
    ],
    isActive: true,
  },
];

function defaultWeeklySlots(hours = '08:00 - 19:00'): ProviderAvailabilitySlot[] {
  const [rawStart, rawEnd] = hours.split('-').map((s) => s.trim());
  const startTime = /^\d{2}:\d{2}$/.test(rawStart || '') ? rawStart : '08:00';
  const endTime = /^\d{2}:\d{2}$/.test(rawEnd || '') ? rawEnd : '19:00';
  return [1, 2, 3, 4, 5, 6, 0].map((dayOfWeek) => ({
    dayOfWeek,
    startTime,
    endTime,
    isAvailable: dayOfWeek !== 0,
  }));
}

function roundCurrency(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export class DemoDataStore {
  readonly mode: 'demo' = 'demo';
  private nextId = {
    state: 5,
    city: 20,
    area: 900,
    user: 20,
    property: 20,
    service: 50,
    booking: 20,
    history: 60,
    assignment: 20,
    media: 20,
    correction: 10,
    estimate: 20,
    estimateItem: 60,
    estimateHistory: 60,
    review: 20,
    reviewHistory: 20,
    approvalHistory: 20,
    subscription: 20,
    inspection: 20,
    photo: 30,
    invoice: 20,
    payment: 20,
    commission: 20,
    commissionRule: 20,
    earning: 20,
    payout: 20,
    payoutRequest: 20,
    cashLiability: 20,
    cashCollection: 20,
    managerLedger: 20,
    managerSettlement: 20,
    areaRequest: 20,
    cityAdmin: 20,
    notification: 40,
    complaint: 20,
    log: 40,
    completionOtp: 1,
    completionOtpAudit: 1,
    authAudit: 1,
  };

  states: StateRecord[] = [];
  cities: CityRecord[] = [];
  cityServices = new Map<string, boolean>(); // `${cityId}:${serviceId}` -> isAvailable
  cityServicePricing = new Map<string, { startingPrice: number; pricingType: PricingType }>();
  cityAdmins: CityAdminRecord[] = [];
  commissionRules: CommissionRuleRecord[] = [];
  providerEarnings: ProviderEarningRecord[] = [];
  providerPayouts: ProviderPayoutRecord[] = [];
  providerPayoutRequests: ProviderPayoutRequestRecord[] = [];
  cashLiabilities: ProviderCashLiabilityRecord[] = [];
  cashCollections: ProviderCashCollectionRecord[] = [];
  cityManagerRates = new Map<number, { commissionPercent: number; updatedAt: string }>();
  managerLedger: ManagerCommissionLedgerRecord[] = [];
  managerSettlements: ManagerCommissionSettlementRecord[] = [];
  serviceAreaRequests: ServiceAreaRequestRecord[] = [];
  uploadedFiles = new Map<string, { uploaderId: number; mimeType: string; createdAt: string }>();
  providerApprovalHistory: ProviderApprovalHistoryEntry[] = [];
  adminReviews: AdminReviewRecord[] = [];

  users: InternalUser[] = [];
  sessions = new Map<string, InternalSession>();
  properties: PropertyRecord[] = [];
  services: ServiceRecord[] = [];
  plans: SubscriptionPlanRecord[] = [];
  bookings: BookingRecord[] = [];
  subscriptions: SubscriptionRecord[] = [];
  inspections: InspectionReportRecord[] = [];
  invoices: InvoiceRecord[] = [];
  commissions: PartnerCommissionRecord[] = [];
  notifications: NotificationRecord[] = [];
  complaints: ComplaintRecord[] = [];
  logs: AdminActivityLogRecord[] = [];
  completionOtps: InternalCompletionOtp[] = [];
  completionOtpAudits: InternalCompletionOtpAudit[] = [];
  authAuditLogs: AuthAuditLogRecord[] = [];

  constructor() {
    this.seed();
  }

  private svcKey(cityId: number, serviceId: number) {
    return `${cityId}:${serviceId}`;
  }

  private resolveImage(svc: ServiceRecord): string | null {
    if (svc.slug === 'property-inspection' || svc.slug === 'rental-move-prep') return IMAGE_INSPECTION;
    if (svc.slug === 'monthly-property-watch' || svc.slug === 'tenant-verification-visit') return IMAGE_WATCH;
    if (svc.slug === 'complete-property-management' || svc.slug === 'moving-shifting-help' || svc.slug === 'garden-lawn-care') return IMAGE_HERO;
    if (svc.category === 'HOME CLEANING' || svc.slug === 'pest-control') return IMAGE_CLEANING;
    if (svc.slug === 'ac-servicing' || svc.slug === 'appliance-repair' || svc.slug === 'inverter-ups-service') return IMAGE_AC;
    if (['plumbing', 'electrical-repairs', 'plumbing-tank-motor', 'geyser-installation', 'carpentry'].includes(svc.slug)) return IMAGE_PLUMBING;
    return IMAGE_HERO;
  }

  private seed() {
    const now = formatDateISO();
    const demoPassHash = bcrypt.hashSync('Demo@1234', 10);

    this.states = INITIAL_STATES.map((s) => ({ ...s }));
    this.cities = INITIAL_CITIES.map((c) => ({
      ...c,
      areas: c.areas.map((a) => ({ ...a, pincodes: [...a.pincodes] })),
    }));
    this.services = INITIAL_MARKETPLACE_SERVICES.map((s) => ({
      ...s,
      imageUrl: this.resolveImage(s),
    }));
    this.plans = INITIAL_PLANS.map((p) => ({ ...p, features: [...p.features] }));
    this.commissionRules = INITIAL_COMMISSION_RULES.map((r) => ({ ...r }));

    // Enable every service in every launch city with default city-specific pricing
    for (const city of this.cities) {
      for (const svc of this.services) {
        const key = this.svcKey(city.id, svc.id);
        this.cityServices.set(key, true);
        this.cityServicePricing.set(key, {
          startingPrice: computeDefaultCityPrice(city.slug, svc.basePrice, svc.pricingType),
          pricingType: svc.pricingType,
        });
      }
    }

    // Super Admin from env (if configured)
    if (ADMIN_ENV.email && ADMIN_ENV.password) {
      this.users.push({
        id: 1,
        fullName: ADMIN_ENV.name,
        email: ADMIN_ENV.email,
        phone: '+91 94350 00000',
        role: 'admin',
        isActive: true,
        createdAt: now,
        passwordHash: bcrypt.hashSync(ADMIN_ENV.password, 10),
      });
    }

    // Sample Customers (preserving existing IDs 2 & 3)
    this.users.push(
      {
        id: 2,
        fullName: 'Ananya Baruah',
        email: 'ananya.baruah@example.in',
        phone: '+91 98640 11223',
        role: 'customer',
        isActive: true,
        createdAt: '2026-10-12T09:15:00.000Z',
        passwordHash: demoPassHash,
        customerProfile: {
          addressLine: 'House 14, Milan Nagar Lane 2',
          city: 'Dibrugarh',
          state: 'Assam',
          pincode: '786003',
          alternatePhone: '+91 94351 22334',
          isNriOrOutstation: true,
          emergencyContact: 'Pranab Baruah (+91 98640 55661)',
        },
      },
      {
        id: 3,
        fullName: 'Rohan Saikia',
        email: 'rohan.saikia@example.in',
        phone: '+91 97060 33445',
        role: 'customer',
        isActive: true,
        createdAt: '2026-11-04T11:30:00.000Z',
        passwordHash: demoPassHash,
        customerProfile: {
          addressLine: 'Flat 3B, Brahmaputra Residency',
          city: 'Dibrugarh',
          state: 'Assam',
          pincode: '786001',
          alternatePhone: '',
          isNriOrOutstation: false,
          emergencyContact: 'Meera Saikia (+91 97060 11220)',
        },
      },
      // Existing Service Partners (IDs 4 & 5) upgraded with multi-city fields
      {
        id: 4,
        fullName: 'Bikash Chetia',
        email: 'bikash.partner@example.in',
        phone: '+91 99540 77889',
        role: 'partner',
        isActive: true,
        createdAt: '2026-09-20T08:00:00.000Z',
        passwordHash: demoPassHash,
        partnerProfile: {
          cityId: 1,
          cityName: 'Dibrugarh',
          primarySkill: 'Property Inspection, AC & Electrical',
          experienceYears: 8,
          serviceArea: 'Chowkidinghee, Milan Nagar, Boiragimoth, Graham Bazar',
          serviceAreas: [
            { cityId: 1, cityName: 'Dibrugarh', serviceAreaId: 101, serviceAreaName: 'Graham Bazar', approvalStatus: 'approved' },
            { cityId: 1, cityName: 'Dibrugarh', serviceAreaId: 102, serviceAreaName: 'Chowkidinghee', approvalStatus: 'approved' },
            { cityId: 1, cityName: 'Dibrugarh', serviceAreaId: 103, serviceAreaName: 'Boiragimoth', approvalStatus: 'approved' },
            { cityId: 1, cityName: 'Dibrugarh', serviceAreaId: 104, serviceAreaName: 'Milan Nagar', approvalStatus: 'approved' },
          ],
          servicesOffered: [
            { serviceId: 1, serviceName: 'Property Inspection', category: 'PROPERTY MANAGEMENT', customPrice: 899, pricingType: 'fixed', isActive: true },
            { serviceId: 2, serviceName: 'Monthly Property Watch', category: 'PROPERTY MANAGEMENT', customPrice: 699, pricingType: 'fixed', isActive: true },
            { serviceId: 4, serviceName: 'Plumbing', category: 'HOME MAINTENANCE', customPrice: 399, pricingType: 'fixed', isActive: true },
            { serviceId: 5, serviceName: 'Electrical Repairs', category: 'HOME MAINTENANCE', customPrice: 349, pricingType: 'fixed', isActive: true },
            { serviceId: 6, serviceName: 'AC Servicing', category: 'HOME MAINTENANCE', customPrice: 599, pricingType: 'fixed', isActive: true },
          ],
          idProofType: 'Aadhaar',
          idProofLast4: '4821',
          approvalStatus: 'approved',
          verifiedAt: '2026-09-22T10:30:00.000Z',
          commissionRate: 20,
          bio: 'Certified electrical supervisor and field inspector serving Dibrugarh residences for 8 years.',
          profilePhotoUrl: IMAGE_WATCH,
          bankAccountName: 'Bikash Chetia',
          bankAccountLast4: '4419',
          ifscCode: 'SBIN0000067',
          upiId: 'bikash.chetia@okaxis',
          workingHours: '08:00 - 19:00',
          availabilityStatus: 'available',
          availabilitySlots: defaultWeeklySlots('08:00 - 19:00'),
          needsLocationReview: false,
          ratingAvg: 4.9,
          ratingCount: 14,
        },
      },
      {
        id: 5,
        fullName: 'Dipankar Hazarika',
        email: 'dipankar.partner@example.in',
        phone: '+91 94354 66778',
        role: 'partner',
        isActive: true,
        createdAt: '2026-12-08T14:20:00.000Z',
        passwordHash: demoPassHash,
        partnerProfile: {
          cityId: 1,
          cityName: 'Dibrugarh',
          primarySkill: 'Plumbing & AC Servicing',
          experienceYears: 6,
          serviceArea: 'Graham Bazar, AMC Road',
          serviceAreas: [
            { cityId: 1, cityName: 'Dibrugarh', serviceAreaId: 101, serviceAreaName: 'Graham Bazar', approvalStatus: 'pending' },
            { cityId: 1, cityName: 'Dibrugarh', serviceAreaId: 105, serviceAreaName: 'AMC Road (Jalan Nagar)', approvalStatus: 'pending' },
          ],
          servicesOffered: [
            { serviceId: 4, serviceName: 'Plumbing', category: 'HOME MAINTENANCE', customPrice: 379, pricingType: 'fixed', isActive: true },
            { serviceId: 6, serviceName: 'AC Servicing', category: 'HOME MAINTENANCE', customPrice: 549, pricingType: 'fixed', isActive: true },
          ],
          idProofType: 'PAN',
          idProofLast4: '934K',
          approvalStatus: 'pending',
          verifiedAt: null,
          commissionRate: 20,
          bio: 'Experienced split AC technician and residential plumber applying for GharBondhu verification.',
          profilePhotoUrl: null,
          bankAccountName: 'Dipankar Hazarika',
          bankAccountLast4: '7821',
          ifscCode: 'HDFC0001245',
          upiId: 'dipankar.h@ybl',
          workingHours: '09:00 - 18:00',
          availabilityStatus: 'available',
          availabilitySlots: defaultWeeklySlots('09:00 - 18:00'),
          needsLocationReview: false,
          ratingAvg: 0,
          ratingCount: 0,
        },
      },
      // Multi-city providers in Guwahati & Jorhat
      {
        id: 6,
        fullName: 'Pranjal Das',
        email: 'pranjal.guwahati@example.in',
        phone: '+91 98540 22119',
        role: 'partner',
        isActive: true,
        createdAt: '2026-10-15T09:00:00.000Z',
        passwordHash: demoPassHash,
        partnerProfile: {
          cityId: 2,
          cityName: 'Guwahati',
          primarySkill: 'Deep Cleaning & Pest Control',
          experienceYears: 7,
          serviceArea: 'Beltola, GS Road / Dispur, Six Mile, Zoo Road',
          serviceAreas: [
            { cityId: 2, cityName: 'Guwahati', serviceAreaId: 201, serviceAreaName: 'Beltola', approvalStatus: 'approved' },
            { cityId: 2, cityName: 'Guwahati', serviceAreaId: 202, serviceAreaName: 'GS Road / Dispur', approvalStatus: 'approved' },
            { cityId: 2, cityName: 'Guwahati', serviceAreaId: 203, serviceAreaName: 'Zoo Road', approvalStatus: 'approved' },
            { cityId: 2, cityName: 'Guwahati', serviceAreaId: 204, serviceAreaName: 'Six Mile', approvalStatus: 'approved' },
          ],
          servicesOffered: [
            { serviceId: 7, serviceName: 'Full Home Deep Cleaning', category: 'HOME CLEANING', customPrice: 1725, pricingType: 'fixed', isActive: true },
            { serviceId: 16, serviceName: 'Bathroom Deep Cleaning', category: 'HOME CLEANING', customPrice: 630, pricingType: 'fixed', isActive: true },
            { serviceId: 17, serviceName: 'Kitchen Deep Cleaning', category: 'HOME CLEANING', customPrice: 1380, pricingType: 'fixed', isActive: true },
            { serviceId: 20, serviceName: 'Home Pest Control', category: 'OTHER SERVICES', customPrice: 1149, pricingType: 'fixed', isActive: true },
          ],
          idProofType: 'Aadhaar',
          idProofLast4: '7190',
          approvalStatus: 'approved',
          verifiedAt: '2026-10-16T11:00:00.000Z',
          commissionRate: 20,
          bio: 'Leads a 4-person eco-safe residential deep cleaning and sanitization team across Guwahati.',
          profilePhotoUrl: IMAGE_CLEANING,
          bankAccountName: 'Pranjal Das',
          bankAccountLast4: '6012',
          ifscCode: 'ICIC0000842',
          upiId: 'pranjal.clean@okicici',
          workingHours: '08:30 - 18:30',
          availabilityStatus: 'available',
          availabilitySlots: defaultWeeklySlots('08:30 - 18:30'),
          needsLocationReview: false,
          ratingAvg: 4.8,
          ratingCount: 22,
        },
      },
      {
        id: 7,
        fullName: 'Himanshu Bora',
        email: 'himanshu.jorhat@example.in',
        phone: '+91 97070 88221',
        role: 'partner',
        isActive: true,
        createdAt: '2026-11-01T08:30:00.000Z',
        passwordHash: demoPassHash,
        partnerProfile: {
          cityId: 3,
          cityName: 'Jorhat',
          primarySkill: 'Property Inspection, Plumbing & Painting',
          experienceYears: 9,
          serviceArea: 'Gar-Ali, Rowriah, AT Road, Bongal Pukhuri',
          serviceAreas: [
            { cityId: 3, cityName: 'Jorhat', serviceAreaId: 301, serviceAreaName: 'Gar-Ali', approvalStatus: 'approved' },
            { cityId: 3, cityName: 'Jorhat', serviceAreaId: 302, serviceAreaName: 'Rowriah', approvalStatus: 'approved' },
            { cityId: 3, cityName: 'Jorhat', serviceAreaId: 303, serviceAreaName: 'AT Road', approvalStatus: 'approved' },
            { cityId: 3, cityName: 'Jorhat', serviceAreaId: 304, serviceAreaName: 'Bongal Pukhuri', approvalStatus: 'approved' },
          ],
          servicesOffered: [
            { serviceId: 1, serviceName: 'Property Inspection', category: 'PROPERTY MANAGEMENT', customPrice: 899, pricingType: 'fixed', isActive: true },
            { serviceId: 4, serviceName: 'Plumbing', category: 'HOME MAINTENANCE', customPrice: 399, pricingType: 'fixed', isActive: true },
            { serviceId: 8, serviceName: 'Painting', category: 'HOME MAINTENANCE', customPrice: 18, pricingType: 'quotation', isActive: true },
            { serviceId: 11, serviceName: 'Carpentry & Woodwork', category: 'HOME MAINTENANCE', customPrice: 449, pricingType: 'fixed', isActive: true },
          ],
          idProofType: 'Aadhaar',
          idProofLast4: '3304',
          approvalStatus: 'approved',
          verifiedAt: '2026-11-02T14:00:00.000Z',
          commissionRate: 20,
          bio: 'Trusted property caretaker and maintenance specialist covering all major neighborhoods in Jorhat.',
          profilePhotoUrl: IMAGE_PLUMBING,
          bankAccountName: 'Himanshu Bora',
          bankAccountLast4: '9104',
          ifscCode: 'SBIN0000104',
          upiId: 'himanshu.jorhat@sbi',
          workingHours: '08:00 - 19:00',
          availabilityStatus: 'available',
          availabilitySlots: defaultWeeklySlots('08:00 - 19:00'),
          needsLocationReview: false,
          ratingAvg: 4.9,
          ratingCount: 11,
        },
      },
      // Demo City Admin (strictly scoped to Guwahati only!)
      {
        id: 8,
        fullName: 'Nandita Kalita',
        email: 'guwahati.admin@example.in',
        phone: '+91 98641 90011',
        role: 'city_admin',
        isActive: true,
        createdAt: '2026-11-10T09:00:00.000Z',
        passwordHash: demoPassHash,
        cityAdminProfile: {
          cityId: 2,
          cityName: 'Guwahati',
          permissions: {
            canApproveProviders: true,
            canManagePricing: false,
            canManageComplaints: true,
          },
          commissionRate: null,
          effectiveCommissionRate: 0,
        },
      }
    );

    this.cityAdmins.push({
      id: 1,
      userId: 8,
      fullName: 'Nandita Kalita',
      email: 'guwahati.admin@example.in',
      phone: '+91 98641 90011',
      cityId: 2,
      cityName: 'Guwahati',
      permissions: {
        canApproveProviders: true,
        canManagePricing: false,
        canManageComplaints: true,
      },
      commissionRate: null,
      effectiveCommissionRate: 0,
      isActive: true,
      createdAt: '2026-11-10T09:00:00.000Z',
    });

    this.properties.push(
      {
        id: 1,
        customerId: 2,
        customerName: 'Ananya Baruah',
        label: 'Milan Nagar Ancestral Home',
        propertyType: 'independent_house',
        areaSqft: 2400,
        bedrooms: 4,
        occupancyStatus: 'vacant',
        addressLine: 'House 14, Milan Nagar Lane 2, Near Durga Puja Field',
        locality: 'Milan Nagar',
        city: 'Dibrugarh',
        cityId: 1,
        serviceAreaId: 104,
        serviceAreaName: 'Milan Nagar',
        pincode: '786003',
        notes: 'Keys held at GharBondhu Dibrugarh office. Main gate padlock code shared on call.',
        photoUrl: IMAGE_HERO,
        needsLocationReview: false,
        createdAt: '2026-10-14T10:00:00.000Z',
      },
      {
        id: 2,
        customerId: 3,
        customerName: 'Rohan Saikia',
        label: 'Chowkidinghee 2BHK Rental Flat',
        propertyType: 'apartment',
        areaSqft: 1150,
        bedrooms: 2,
        occupancyStatus: 'rented',
        addressLine: 'Flat 3B, Brahmaputra Residency, Chowkidinghee',
        locality: 'Chowkidinghee',
        city: 'Dibrugarh',
        cityId: 1,
        serviceAreaId: 102,
        serviceAreaName: 'Chowkidinghee',
        pincode: '786001',
        notes: 'Coordinate with tenant before scheduled visit.',
        photoUrl: IMAGE_CLEANING,
        needsLocationReview: false,
        createdAt: '2026-11-05T12:10:00.000Z',
      }
    );

    this.bookings.push(
      {
        id: 1,
        bookingCode: 'GB-2026-101',
        customerId: 2,
        customerName: 'Ananya Baruah',
        customerPhone: '+91 98640 11223',
        propertyId: 1,
        propertyLabel: 'Milan Nagar Ancestral Home',
        propertyAddress: 'House 14, Milan Nagar Lane 2',
        propertyLocality: 'Milan Nagar',
        cityId: 1,
        cityName: 'Dibrugarh',
        serviceAreaId: 104,
        serviceAreaName: 'Milan Nagar',
        serviceId: 1,
        serviceName: 'Property Inspection',
        serviceCategory: 'PROPERTY MANAGEMENT',
        assignedPartnerId: 4,
        assignedPartnerName: 'Bikash Chetia',
        preferredDate: '2026-12-10',
        preferredSlot: '10:00 AM – 12:00 PM',
        status: 'Completed',
        quotedAmount: 899,
        pricingType: 'fixed',
        needsLocationReview: false,
        customerNotes: 'Please inspect rear verandah wall for post-rain dampness.',
        completionNotes: 'Inspection completed. Minor hairline damp patch noted on rear verandah cornice. Main locks and electrical DB healthy.',
        beforePhotoUrl: IMAGE_INSPECTION,
        afterPhotoUrl: IMAGE_HERO,
        createdAt: '2026-12-06T08:30:00.000Z',
        updatedAt: '2026-12-10T11:45:00.000Z',
        history: [
          {
            id: 1,
            bookingId: 1,
            fromStatus: null,
            toStatus: 'Pending',
            changedByName: 'Ananya Baruah',
            changedByRole: 'customer',
            note: 'Service request submitted',
            changedAt: '2026-12-06T08:30:00.000Z',
          },
          {
            id: 2,
            bookingId: 1,
            fromStatus: 'Pending',
            toStatus: 'Confirmed',
            changedByName: 'GharBondhu Operations',
            changedByRole: 'admin',
            note: 'Date and slot confirmed',
            changedAt: '2026-12-06T12:00:00.000Z',
          },
          {
            id: 3,
            bookingId: 1,
            fromStatus: 'Confirmed',
            toStatus: 'Partner Assigned',
            changedByName: 'GharBondhu Operations',
            changedByRole: 'admin',
            note: 'Assigned to Bikash Chetia',
            changedAt: '2026-12-07T09:15:00.000Z',
          },
          {
            id: 4,
            bookingId: 1,
            fromStatus: 'Partner Assigned',
            toStatus: 'Accepted',
            changedByName: 'Bikash Chetia',
            changedByRole: 'partner',
            note: 'Accepted visit schedule',
            changedAt: '2026-12-07T10:05:00.000Z',
          },
          {
            id: 5,
            bookingId: 1,
            fromStatus: 'Accepted',
            toStatus: 'In Progress',
            changedByName: 'Bikash Chetia',
            changedByRole: 'partner',
            note: 'Reached property and began 10-point check',
            changedAt: '2026-12-10T10:08:00.000Z',
          },
          {
            id: 6,
            bookingId: 1,
            fromStatus: 'In Progress',
            toStatus: 'Completed',
            changedByName: 'Bikash Chetia',
            changedByRole: 'partner',
            note: 'Report and photos submitted',
            changedAt: '2026-12-10T11:45:00.000Z',
          },
        ],
        assignments: [
          {
            id: 1,
            bookingId: 1,
            partnerId: 4,
            partnerName: 'Bikash Chetia',
            assignedByName: 'GharBondhu Operations',
            assignmentStatus: 'completed',
            rejectionReason: null,
            assignedAt: '2026-12-07T09:15:00.000Z',
            respondedAt: '2026-12-07T10:05:00.000Z',
          },
        ],
        media: [
          {
            id: 1,
            bookingId: 1,
            mediaType: 'before',
            photoUrl: IMAGE_INSPECTION,
            uploadedBy: 4,
            uploadedByName: 'Bikash Chetia',
            notes: 'Pre-inspection site arrival photo',
            uploadedAt: '2026-12-10T10:12:00.000Z',
          },
          {
            id: 2,
            bookingId: 1,
            mediaType: 'after',
            photoUrl: IMAGE_HERO,
            uploadedBy: 4,
            uploadedByName: 'Bikash Chetia',
            notes: 'Post-inspection facade & check completed',
            uploadedAt: '2026-12-10T11:44:00.000Z',
          },
        ],
        corrections: [],
        review: {
          rating: 5,
          comment: 'Very detailed photo report. Gives our family in Bengaluru real peace of mind.',
          moderationStatus: 'approved',
          createdAt: '2026-12-11T09:00:00.000Z',
        },
      },
      {
        id: 2,
        bookingCode: 'GB-2026-102',
        customerId: 3,
        customerName: 'Rohan Saikia',
        customerPhone: '+91 97060 33445',
        propertyId: 2,
        propertyLabel: 'Chowkidinghee 2BHK Rental Flat',
        propertyAddress: 'Flat 3B, Brahmaputra Residency',
        propertyLocality: 'Chowkidinghee',
        cityId: 1,
        cityName: 'Dibrugarh',
        serviceAreaId: 102,
        serviceAreaName: 'Chowkidinghee',
        serviceId: 6,
        serviceName: 'AC Servicing',
        serviceCategory: 'HOME MAINTENANCE',
        assignedPartnerId: 4,
        assignedPartnerName: 'Bikash Chetia',
        preferredDate: '2026-12-20',
        preferredSlot: '02:00 PM – 04:00 PM',
        status: 'Partner Assigned',
        quotedAmount: 599,
        pricingType: 'fixed',
        needsLocationReview: false,
        customerNotes: 'Master bedroom 1.5T split AC foam-jet wash.',
        completionNotes: '',
        beforePhotoUrl: null,
        afterPhotoUrl: null,
        createdAt: '2026-12-16T15:10:00.000Z',
        updatedAt: '2026-12-17T09:00:00.000Z',
        history: [
          {
            id: 7,
            bookingId: 2,
            fromStatus: null,
            toStatus: 'Pending',
            changedByName: 'Rohan Saikia',
            changedByRole: 'customer',
            note: 'Service request submitted',
            changedAt: '2026-12-16T15:10:00.000Z',
          },
          {
            id: 8,
            bookingId: 2,
            fromStatus: 'Pending',
            toStatus: 'Partner Assigned',
            changedByName: 'GharBondhu Operations',
            changedByRole: 'admin',
            note: 'Assigned to Bikash Chetia',
            changedAt: '2026-12-17T09:00:00.000Z',
          },
        ],
        review: null,
      },
      {
        id: 3,
        bookingCode: 'GB-2026-103',
        customerId: 2,
        customerName: 'Ananya Baruah',
        customerPhone: '+91 98640 11223',
        propertyId: 1,
        propertyLabel: 'Milan Nagar Ancestral Home',
        propertyAddress: 'House 14, Milan Nagar Lane 2',
        propertyLocality: 'Milan Nagar',
        cityId: 1,
        cityName: 'Dibrugarh',
        serviceAreaId: 104,
        serviceAreaName: 'Milan Nagar',
        serviceId: 4,
        serviceName: 'Plumbing',
        serviceCategory: 'HOME MAINTENANCE',
        assignedPartnerId: null,
        assignedPartnerName: null,
        preferredDate: '2026-12-22',
        preferredSlot: '09:00 AM – 11:00 AM',
        status: 'Pending',
        quotedAmount: 399,
        pricingType: 'fixed',
        needsLocationReview: false,
        customerNotes: 'Overhead tank float valve replacement needed before guests arrive.',
        completionNotes: '',
        beforePhotoUrl: null,
        afterPhotoUrl: null,
        createdAt: '2026-12-18T11:20:00.000Z',
        updatedAt: '2026-12-18T11:20:00.000Z',
        history: [
          {
            id: 9,
            bookingId: 3,
            fromStatus: null,
            toStatus: 'Pending',
            changedByName: 'Ananya Baruah',
            changedByRole: 'customer',
            note: 'Service request submitted',
            changedAt: '2026-12-18T11:20:00.000Z',
          },
        ],
        review: null,
      }
    );

    this.subscriptions.push({
      id: 1,
      customerId: 2,
      customerName: 'Ananya Baruah',
      propertyId: 1,
      propertyLabel: 'Milan Nagar Ancestral Home',
      cityId: 1,
      cityName: 'Dibrugarh',
      planId: 1,
      planName: 'Property Watch',
      monthlyFee: 699,
      billingCycleStart: '2026-11-01',
      nextDueDate: '2027-01-01',
      status: 'Active',
      paymentMethod: 'upi_manual',
      paymentReference: 'UPI431298765421',
      createdAt: '2026-11-01T10:00:00.000Z',
    });

    this.inspections.push({
      id: 1,
      bookingId: 1,
      propertyId: 1,
      propertyLabel: 'Milan Nagar Ancestral Home',
      propertyLocality: 'Milan Nagar',
      cityName: 'Dibrugarh',
      customerId: 2,
      customerName: 'Ananya Baruah',
      inspectorId: 4,
      inspectorName: 'Bikash Chetia',
      inspectionDate: '2026-12-10',
      overallCondition: 'Good',
      doorsWindowsStatus: 'All teak doors, tower bolts, and brass padlock intact. Sliding kitchen window latch slightly stiff.',
      electricalIssues: 'Main DB box clean; no tripped MCBs or burnt sockets detected. Inverter battery distilled water low.',
      plumbingIssues: 'Kitchen sink trap dry and leak-free. Overhead tank float valve drips slowly when full.',
      waterLeakageStatus: 'Minor damp patch (~1 ft) on rear verandah cornice; terrace slope drains properly.',
      cleanlinessStatus: 'Rooms aired out and swept. Front courtyard leaf litter cleared.',
      generalObservations: 'Compound boundary wall intact. Electricity meter reading recorded at 14,826 kWh.',
      inspectorNotes: 'Recommend replacing overhead tank float valve and topping up inverter battery before January.',
      photos: [
        {
          id: 1,
          reportId: 1,
          photoUrl: IMAGE_INSPECTION,
          caption: 'Living room window lock and interior wall check',
          createdAt: '2026-12-10T11:20:00.000Z',
        },
        {
          id: 2,
          reportId: 1,
          photoUrl: IMAGE_HERO,
          caption: 'Exterior facade and tiled driveway overview',
          createdAt: '2026-12-10T11:32:00.000Z',
        },
      ],
      createdAt: '2026-12-10T11:45:00.000Z',
    });

    this.invoices.push(
      {
        id: 1,
        invoiceNumber: 'INV-2026-0001',
        customerId: 2,
        customerName: 'Ananya Baruah',
        bookingId: 1,
        subscriptionId: null,
        cityId: 1,
        cityName: 'Dibrugarh',
        description: 'Property Inspection — Milan Nagar Ancestral Home (GB-2026-101)',
        subtotal: 899,
        taxAmount: 0,
        totalAmount: 899,
        status: 'Paid',
        dueDate: '2026-12-12',
        paidAt: '2026-12-10T16:00:00.000Z',
        createdAt: '2026-12-10T11:50:00.000Z',
        payments: [
          {
            id: 1,
            invoiceId: 1,
            customerId: 2,
            amount: 899,
            method: 'upi_manual',
            utrOrReference: 'UPI434510293847',
            verificationStatus: 'Verified',
            verifiedByName: 'GharBondhu Operations',
            verifiedAt: '2026-12-10T16:00:00.000Z',
            notes: 'Verified via bank statement.',
            createdAt: '2026-12-10T14:20:00.000Z',
          },
        ],
      },
      {
        id: 2,
        invoiceNumber: 'INV-2026-0002',
        customerId: 2,
        customerName: 'Ananya Baruah',
        bookingId: null,
        subscriptionId: 1,
        cityId: 1,
        cityName: 'Dibrugarh',
        description: 'Property Watch Subscription — December 2026',
        subtotal: 699,
        taxAmount: 0,
        totalAmount: 699,
        status: 'Verification Pending',
        dueDate: '2026-12-20',
        paidAt: null,
        createdAt: '2026-12-01T09:00:00.000Z',
        payments: [
          {
            id: 2,
            invoiceId: 2,
            customerId: 2,
            amount: 699,
            method: 'upi_manual',
            utrOrReference: 'UPI435099887766',
            verificationStatus: 'Pending Verification',
            verifiedByName: null,
            verifiedAt: null,
            notes: 'Submitted by customer',
            createdAt: '2026-12-18T08:15:00.000Z',
          },
        ],
      }
    );

    this.adminReviews.push({
      id: 1,
      bookingId: 1,
      bookingCode: 'GB-2026-101',
      serviceId: 1,
      serviceName: 'Property Inspection',
      cityId: 1,
      cityName: 'Dibrugarh',
      customerId: 2,
      customerName: 'Ananya Baruah',
      partnerId: 4,
      providerName: 'Bikash Chetia',
      rating: 5,
      comment: 'Very detailed photo report. Gives our family in Bengaluru real peace of mind.',
      moderationStatus: 'approved',
      adminRemarks: 'Historical verified review',
      moderatedByName: 'System Seed',
      moderatedAt: '2026-12-11T09:00:00.000Z',
      createdAt: '2026-12-11T09:00:00.000Z',
      history: [],
    });

    this.providerPayouts.push({
      id: 1,
      providerId: 4,
      providerName: 'Bikash Chetia',
      cityId: 1,
      cityName: 'Dibrugarh',
      amount: 719,
      paymentMethod: 'upi',
      paymentReference: 'UPI634601992831',
      receiptUrl: null,
      confirmedByName: 'GharBondhu Operations',
      notes: 'Settled GB-2026-101 payout (80/20 split)',
      paidAt: '2026-12-12T10:00:00.000Z',
    });

    this.providerEarnings.push({
      id: 1,
      bookingId: 1,
      bookingCode: 'GB-2026-101',
      serviceName: 'Property Inspection',
      providerId: 4,
      providerName: 'Bikash Chetia',
      cityId: 1,
      cityName: 'Dibrugarh',
      grossAmount: 899,
      platformPercent: 20,
      platformCommission: 180,
      providerEarning: 719,
      commissionRuleDesc: 'Default Marketplace Split (80% Provider / 20% Platform)',
      paymentStatus: 'Paid',
      commissionStatus: 'Settled',
      payoutId: 1,
      customerPaymentMode: 'upi_platform',
      platformFeeStatus: 'collected',
      platformFeeSettledAt: '2026-12-10T16:00:00.000Z',
      settledAmount: 719,
      cashCollectionId: null,
      createdAt: '2026-12-10T11:45:00.000Z',
    });

    this.commissions.push({
      id: 1,
      partnerId: 4,
      partnerName: 'Bikash Chetia',
      bookingId: 1,
      bookingCode: 'GB-2026-101',
      serviceName: 'Property Inspection',
      cityId: 1,
      cityName: 'Dibrugarh',
      grossAmount: 899,
      commissionRate: 20,
      platformFee: 180,
      partnerPayout: 719,
      commissionRuleDesc: 'Default Marketplace Split (80% Provider / 20% Platform)',
      payoutStatus: 'Paid',
      paidAt: '2026-12-12T10:00:00.000Z',
      createdAt: '2026-12-10T11:45:00.000Z',
    });

    this.serviceAreaRequests.push({
      id: 1,
      userId: null,
      requesterName: 'Saurav Phukan',
      requesterPhone: '+91 94350 44123',
      cityId: 4,
      cityName: 'Tinsukia',
      serviceAreaId: 402,
      areaName: 'Borguri',
      serviceId: 7,
      serviceName: 'Full Home Deep Cleaning',
      notes: 'Looking for move-in deep cleaning team for a 3BHK house.',
      status: 'Open',
      createdAt: '2026-12-15T10:20:00.000Z',
    });

    this.notifications.push(
      {
        id: 1,
        userId: 2,
        cityId: 1,
        title: 'Inspection Report Ready',
        message: 'Bikash Chetia submitted your Property Inspection report for Milan Nagar Ancestral Home.',
        isRead: false,
        createdAt: '2026-12-10T11:46:00.000Z',
      },
      {
        id: 2,
        userId: 2,
        cityId: 1,
        title: 'Payment Verified',
        message: 'Invoice INV-2026-0001 (₹899) has been marked Paid.',
        isRead: true,
        createdAt: '2026-12-10T16:01:00.000Z',
      },
      {
        id: 3,
        userId: 4,
        cityId: 1,
        title: 'New Job Assigned',
        message: 'Booking GB-2026-102 (AC Servicing at Chowkidinghee, Dibrugarh) has been assigned to you.',
        isRead: false,
        createdAt: '2026-12-17T09:00:00.000Z',
      }
    );

    this.complaints.push({
      id: 1,
      customerId: 3,
      customerName: 'Rohan Saikia',
      bookingId: 2,
      bookingCode: 'GB-2026-102',
      cityId: 1,
      cityName: 'Dibrugarh',
      subject: 'Request evening call before arrival',
      description: 'Please have the assigned technician call 30 minutes prior so the tenant can unlock the balcony gate.',
      status: 'Open',
      adminResponse: '',
      resolvedAt: null,
      createdAt: '2026-12-17T14:25:00.000Z',
    });

    this.logs.push({
      id: 1,
      adminId: 1,
      adminName: 'System Seed',
      action: 'MULTICITY_MARKETPLACE_READY',
      entityType: 'system',
      entityId: null,
      details: 'GharBondhu multi-city Assam sample data initialized (7 cities, 24 services).',
      createdAt: now,
    });
  }

  toSafeUser(u: InternalUser): SafeUser {
    const { passwordHash: _ignored, ...safe } = u;
    return safe;
  }

  hasAdmin(): boolean {
    return this.users.some((u) => u.role === 'admin');
  }

  // ---------- Sessions & Auth ----------
  async createSession(userId: number, ttlMs: number): Promise<string> {
    const id = crypto.randomBytes(32).toString('hex');
    this.sessions.set(id, { id, userId, expiresAt: Date.now() + ttlMs });
    return id;
  }

  async getSessionUser(sessionId: string): Promise<SafeUser | null> {
    const s = this.sessions.get(sessionId);
    if (!s || s.expiresAt < Date.now()) {
      if (s) this.sessions.delete(sessionId);
      return null;
    }
    const u = this.users.find((x) => x.id === s.userId && x.isActive);
    return u ? this.toSafeUser(u) : null;
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async findUserByEmail(email: string): Promise<InternalUser | null> {
    const norm = email.trim().toLowerCase();
    return this.users.find((u) => u.email.toLowerCase() === norm) || null;
  }

  async findUserByPhone(phone: string): Promise<InternalUser | null> {
    const digits = normalizeIndianPhoneDigits(phone);
    if (!digits) return null;
    return this.users.find((u) => normalizeIndianPhoneDigits(u.phone) === digits) || null;
  }

  async findUserByFirebaseUid(uid: string): Promise<InternalUser | null> {
    const clean = String(uid || '').trim();
    if (!clean) return null;
    return this.users.find((u) => u.firebaseUid === clean) || null;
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
    this.authAuditLogs.unshift({
      id: this.nextId.authAudit++,
      userId: input.userId ?? null,
      actorRole: input.actorRole ?? null,
      eventType: input.eventType.slice(0, 64),
      identifierMasked: maskIdentifier(input.identifier || ''),
      ipAddress: String(input.ipAddress || '').slice(0, 64),
      userAgent: String(input.userAgent || '').slice(0, 255),
      outcome: input.outcome,
      reason: String(input.reason || '').slice(0, 255),
      createdAt: formatDateISO(),
    });
    if (this.authAuditLogs.length > 2000) {
      this.authAuditLogs.length = 2000;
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
    const user = this.users.find((u) => u.id === userId);
    if (!user) return null;
    const existingUidOwner = this.users.find(
      (u) => u.firebaseUid === input.firebaseUid && u.id !== userId
    );
    if (existingUidOwner) {
      throw new AppError(409, 'This Firebase identity is already linked to another GharBondhu account.', 'FIREBASE_UID_CONFLICT');
    }
    if (input.phone) {
      const digits = normalizeIndianPhoneDigits(input.phone);
      if (digits) {
        const phoneOwner = this.users.find(
          (u) => normalizeIndianPhoneDigits(u.phone) === digits && u.id !== userId
        );
        if (phoneOwner) {
          throw new AppError(409, 'An account with this mobile number already exists.', 'DUPLICATE_PHONE');
        }
        user.phone = input.phone;
      }
    }
    user.firebaseUid = input.firebaseUid;
    user.authProvider = input.authProvider;
    if (input.phoneVerified) {
      user.phoneVerified = true;
      user.phoneVerifiedAt = user.phoneVerifiedAt || formatDateISO();
    }
    return this.toSafeUser(user);
  }

  async getUserById(id: number): Promise<SafeUser | null> {
    const u = this.users.find((x) => x.id === id);
    return u ? this.toSafeUser(u) : null;
  }

  async createAdmin(fullName: string, email: string, phone: string, password: string): Promise<SafeUser> {
    if (this.hasAdmin()) throw new Error('Super administrator account has already been configured.');
    const id = this.nextId.user++;
    const user: InternalUser = {
      id,
      fullName,
      email: email.trim().toLowerCase(),
      phone,
      role: 'admin',
      isActive: true,
      createdAt: formatDateISO(),
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
    };
    this.users.push(user);
    this.addLog(id, fullName, 'ADMIN_INITIALIZED', 'user', id, 'One-time super admin setup completed.');
    return this.toSafeUser(user);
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
    const digits = normalizeIndianPhoneDigits(input.phone);
    if (!digits) throw new AppError(400, 'Please enter a valid 10-digit mobile number.', 'INVALID_PHONE');
    const existingPhone = await this.findUserByPhone(input.phone);
    if (existingPhone) throw new AppError(409, 'An account with this mobile number already exists.', 'DUPLICATE_PHONE');
    if (input.firebaseUid) {
      const existingUid = await this.findUserByFirebaseUid(input.firebaseUid);
      if (existingUid) {
        throw new AppError(409, 'This Firebase account is already registered.', 'FIREBASE_UID_CONFLICT');
      }
    }
    const normalizedEmail = input.email?.trim()
      ? input.email.trim().toLowerCase()
      : `phone-${digits}@phone.gharbondhu.invalid`;
    const existing = await this.findUserByEmail(normalizedEmail);
    if (existing) throw new AppError(409, 'An account with this email already exists.', 'DUPLICATE_EMAIL');
    const rawPassword = input.password || crypto.randomBytes(32).toString('hex');
    const id = this.nextId.user++;
    const cityName = input.city || 'Dibrugarh';
    const matchedCity = this.cities.find((c) => c.name.toLowerCase() === cityName.toLowerCase());
    const now = formatDateISO();
    const user: InternalUser = {
      id,
      fullName: input.fullName,
      email: normalizedEmail,
      phone: input.phone,
      role: 'customer',
      isActive: true,
      createdAt: now,
      firebaseUid: input.firebaseUid || null,
      phoneVerified: Boolean(input.phoneVerified),
      phoneVerifiedAt: input.phoneVerified ? now : null,
      authProvider: input.authProvider || 'password',
      passwordHash: await bcrypt.hash(rawPassword, BCRYPT_ROUNDS),
      customerProfile: {
        addressLine: '',
        city: cityName,
        state: 'Assam',
        pincode: '',
        alternatePhone: '',
        isNriOrOutstation: Boolean(input.isNriOrOutstation),
        emergencyContact: '',
      },
    };
    this.users.push(user);
    this.pushNotification(
      id,
      'Welcome to GharBondhu',
      `Explore verified services in ${cityName} or add a property to schedule inspections and home care.`,
      matchedCity?.id ?? null
    );
    return this.toSafeUser(user);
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
    serviceAreaIds?: number[];
    serviceIds?: number[];
    idProofType: string;
    idProofLast4: string;
    idProofDocUrl?: string | null;
    bio: string;
    profilePhotoUrl?: string | null;
    bankAccountName?: string;
    bankAccountLast4?: string;
    ifscCode?: string;
    upiId?: string;
    workingHours?: string;
    firebaseUid?: string | null;
    phoneVerified?: boolean;
    authProvider?: AuthProviderType;
  }): Promise<SafeUser> {
    const digits = normalizeIndianPhoneDigits(input.phone);
    if (!digits) throw new AppError(400, 'Please enter a valid 10-digit mobile number.', 'INVALID_PHONE');
    const existingPhone = await this.findUserByPhone(input.phone);
    if (existingPhone) throw new AppError(409, 'An account with this mobile number already exists.', 'DUPLICATE_PHONE');
    if (input.firebaseUid) {
      const existingUid = await this.findUserByFirebaseUid(input.firebaseUid);
      if (existingUid) {
        throw new AppError(409, 'This Firebase account is already registered.', 'FIREBASE_UID_CONFLICT');
      }
    }
    const existing = await this.findUserByEmail(input.email);
    if (existing) throw new AppError(409, 'An account with this email already exists.', 'DUPLICATE_EMAIL');
    const city = input.cityId ? this.cities.find((c) => c.id === input.cityId) : null;
    const areaRecords: ProviderServiceAreaRecord[] = [];
    if (city && input.serviceAreaIds?.length) {
      for (const areaId of input.serviceAreaIds) {
        const area = city.areas.find((a) => a.id === areaId);
        if (area) {
          areaRecords.push({
            cityId: city.id,
            cityName: city.name,
            serviceAreaId: area.id,
            serviceAreaName: area.name,
            approvalStatus: 'pending',
          });
        }
      }
    }
    const offeredServices: ProviderServiceOffer[] = [];
    if (input.serviceIds?.length) {
      for (const sid of input.serviceIds) {
        const svc = this.services.find((s) => s.id === sid);
        if (svc) {
          offeredServices.push({
            serviceId: svc.id,
            serviceName: svc.name,
            category: svc.category,
            customPrice: city ? this.getServiceCityPrice(city.id, svc.id).startingPrice : svc.basePrice,
            pricingType: svc.pricingType,
            isActive: true,
          });
        }
      }
    }
    const workingHours = input.workingHours || '08:00 - 19:00';
    const rawPassword = input.password || crypto.randomBytes(32).toString('hex');
    const now = formatDateISO();
    const id = this.nextId.user++;
    const user: InternalUser = {
      id,
      fullName: input.fullName,
      email: input.email.trim().toLowerCase(),
      phone: input.phone,
      role: 'partner',
      isActive: true,
      createdAt: now,
      firebaseUid: input.firebaseUid || null,
      phoneVerified: Boolean(input.phoneVerified),
      phoneVerifiedAt: input.phoneVerified ? now : null,
      authProvider: input.authProvider || 'password',
      passwordHash: await bcrypt.hash(rawPassword, BCRYPT_ROUNDS),
      partnerProfile: {
        cityId: city?.id ?? null,
        cityName: city?.name ?? null,
        primarySkill: input.primarySkill,
        businessName: input.businessName || '',
        experienceYears: input.experienceYears,
        serviceArea: areaRecords.length ? areaRecords.map((a) => a.serviceAreaName).join(', ') : input.serviceArea,
        serviceAreas: areaRecords,
        servicesOffered: offeredServices,
        idProofType: input.idProofType,
        idProofLast4: input.idProofLast4,
        idProofDocUrl: input.idProofDocUrl || null,
        approvalStatus: 'pending',
        statusRemarks: '',
        verifiedAt: null,
        commissionRate: DEFAULT_PLATFORM_COMMISSION_PERCENT,
        bio: input.bio,
        profilePhotoUrl: input.profilePhotoUrl || null,
        bankAccountName: input.bankAccountName || input.fullName,
        bankAccountLast4: input.bankAccountLast4 || '',
        ifscCode: (input.ifscCode || '').toUpperCase(),
        upiId: input.upiId || '',
        workingHours,
        availabilityStatus: 'available',
        availabilitySlots: defaultWeeklySlots(workingHours),
        needsLocationReview: !city || areaRecords.length === 0,
        ratingAvg: 0,
        ratingCount: 0,
      },
    };
    this.users.push(user);
    this.pushNotification(
      id,
      'Application Under Review',
      `Your GharBondhu service provider application${city ? ` for ${city.name}` : ''} is pending admin verification.`,
      city?.id ?? null
    );
    return this.toSafeUser(user);
  }

  updateProfile(
    userId: number,
    patch: {
      fullName?: string;
      phone?: string;
      addressLine?: string;
      city?: string;
      pincode?: string;
      alternatePhone?: string;
      isNriOrOutstation?: boolean;
      emergencyContact?: string;
      primarySkill?: string;
      businessName?: string;
      experienceYears?: number;
      serviceArea?: string;
      bio?: string;
      profilePhotoUrl?: string | null;
      idProofDocUrl?: string | null;
      bankAccountName?: string;
      bankAccountLast4?: string;
      ifscCode?: string;
      upiId?: string;
      workingHours?: string;
      availabilityStatus?: ProviderAvailabilityStatus;
    }
  ): SafeUser | null {
    const u = this.users.find((x) => x.id === userId);
    if (!u) return null;
    if (patch.fullName) u.fullName = patch.fullName;
    if (patch.phone) u.phone = patch.phone;
    if (u.role === 'customer' && u.customerProfile) {
      if (patch.addressLine !== undefined) u.customerProfile.addressLine = patch.addressLine;
      if (patch.city !== undefined) u.customerProfile.city = patch.city;
      if (patch.pincode !== undefined) u.customerProfile.pincode = patch.pincode;
      if (patch.alternatePhone !== undefined) u.customerProfile.alternatePhone = patch.alternatePhone;
      if (patch.isNriOrOutstation !== undefined) u.customerProfile.isNriOrOutstation = patch.isNriOrOutstation;
      if (patch.emergencyContact !== undefined) u.customerProfile.emergencyContact = patch.emergencyContact;
    }
    if (u.role === 'partner' && u.partnerProfile) {
      if (patch.primarySkill !== undefined) u.partnerProfile.primarySkill = patch.primarySkill;
      if (patch.businessName !== undefined) u.partnerProfile.businessName = patch.businessName;
      if (patch.experienceYears !== undefined) u.partnerProfile.experienceYears = patch.experienceYears;
      if (patch.serviceArea !== undefined) u.partnerProfile.serviceArea = patch.serviceArea;
      if (patch.bio !== undefined) u.partnerProfile.bio = patch.bio;
      if (patch.profilePhotoUrl !== undefined) u.partnerProfile.profilePhotoUrl = patch.profilePhotoUrl;
      if (patch.idProofDocUrl !== undefined) u.partnerProfile.idProofDocUrl = patch.idProofDocUrl;
      if (patch.bankAccountName !== undefined) u.partnerProfile.bankAccountName = patch.bankAccountName;
      if (patch.bankAccountLast4 !== undefined) u.partnerProfile.bankAccountLast4 = patch.bankAccountLast4;
      if (patch.ifscCode !== undefined) u.partnerProfile.ifscCode = patch.ifscCode.toUpperCase();
      if (patch.upiId !== undefined) u.partnerProfile.upiId = patch.upiId;
      if (patch.workingHours !== undefined) u.partnerProfile.workingHours = patch.workingHours;
      if (patch.availabilityStatus !== undefined) u.partnerProfile.availabilityStatus = patch.availabilityStatus;
    }
    return this.toSafeUser(u);
  }

  updateProviderMarketplaceSettings(
    partnerId: number,
    input: {
      services?: { serviceId: number; customPrice: number | null; pricingType: PricingType; isActive: boolean }[];
      serviceAreaIds?: number[];
      availabilityStatus?: ProviderAvailabilityStatus;
      workingHours?: string;
      availabilitySlots?: ProviderAvailabilitySlot[];
    }
  ): SafeUser | null {
    const u = this.users.find((x) => x.id === partnerId && x.role === 'partner');
    if (!u || !u.partnerProfile) return null;

    if (input.services) {
      const nextOffers: ProviderServiceOffer[] = [];
      for (const item of input.services) {
        const svc = this.services.find((s) => s.id === item.serviceId);
        if (!svc) continue;
        nextOffers.push({
          serviceId: svc.id,
          serviceName: svc.name,
          category: svc.category,
          customPrice: item.customPrice,
          pricingType: item.pricingType,
          isActive: item.isActive,
        });
      }
      u.partnerProfile.servicesOffered = nextOffers;
    }

    if (input.serviceAreaIds && u.partnerProfile.cityId) {
      const city = this.cities.find((c) => c.id === u.partnerProfile!.cityId);
      if (city) {
        const existingMap = new Map(u.partnerProfile.serviceAreas.map((a) => [a.serviceAreaId, a.approvalStatus]));
        const nextAreas: ProviderServiceAreaRecord[] = [];
        for (const areaId of input.serviceAreaIds) {
          const area = city.areas.find((a) => a.id === areaId);
          if (!area) continue;
          nextAreas.push({
            cityId: city.id,
            cityName: city.name,
            serviceAreaId: area.id,
            serviceAreaName: area.name,
            // Preserve approved status only for previously approved areas; new areas start pending
            approvalStatus: existingMap.get(area.id) || 'pending',
          });
        }
        u.partnerProfile.serviceAreas = nextAreas;
        u.partnerProfile.serviceArea = nextAreas.map((a) => a.serviceAreaName).join(', ');
      }
    }

    if (input.availabilityStatus) u.partnerProfile.availabilityStatus = input.availabilityStatus;
    if (input.workingHours) u.partnerProfile.workingHours = input.workingHours;
    if (input.availabilitySlots) u.partnerProfile.availabilitySlots = input.availabilitySlots;

    return this.toSafeUser(u);
  }

  // ---------- Location Hierarchy ----------
  listStates(): StateRecord[] {
    return this.states.filter((s) => s.isActive);
  }

  listCities(includeInactive = false): CityRecord[] {
    return this.cities
      .filter((c) => includeInactive || c.isActive)
      .sort((a, b) => a.launchOrder - b.launchOrder || a.name.localeCompare(b.name))
      .map((city) => ({
        ...city,
        areas: city.areas.filter((a) => includeInactive || a.isActive).map((a) => ({ ...a, pincodes: [...a.pincodes] })),
        activeProvidersCount: this.users.filter(
          (u) => u.role === 'partner' && u.partnerProfile?.approvalStatus === 'approved' && u.partnerProfile.cityId === city.id
        ).length,
        activeServicesCount: this.services.filter(
          (s) => s.isActive && (this.cityServices.get(this.svcKey(city.id, s.id)) ?? true)
        ).length,
      }));
  }

  upsertCity(admin: SafeUser, id: number | null, input: { stateId?: number; name: string; isActive: boolean; launchOrder?: number }): CityRecord {
    const state = this.states.find((s) => s.id === (input.stateId || 1)) || this.states[0];
    if (id) {
      const city = this.cities.find((c) => c.id === id);
      if (!city) throw new Error('City not found.');
      city.name = input.name.trim();
      city.slug = slugify(input.name);
      city.isActive = input.isActive;
      if (input.launchOrder !== undefined) city.launchOrder = input.launchOrder;
      this.addLog(admin.id, admin.fullName, 'CITY_UPDATED', 'city', id, `${city.name} (${city.isActive ? 'active' : 'inactive'})`);
      return city;
    }
    const slug = slugify(input.name);
    if (this.cities.some((c) => c.slug === slug)) throw new Error('A city with this name already exists.');
    const city: CityRecord = {
      id: this.nextId.city++,
      stateId: state.id,
      stateName: state.name,
      country: state.country,
      name: input.name.trim(),
      slug,
      isActive: input.isActive,
      launchOrder: input.launchOrder ?? this.cities.length + 1,
      areas: [],
    };
    this.cities.push(city);
    // Enable catalog services by default in new city
    for (const svc of this.services) {
      const key = this.svcKey(city.id, svc.id);
      this.cityServices.set(key, true);
      this.cityServicePricing.set(key, { startingPrice: svc.basePrice, pricingType: svc.pricingType });
    }
    this.addLog(admin.id, admin.fullName, 'CITY_CREATED', 'city', city.id, `Added city ${city.name}, ${state.name}`);
    return city;
  }

  addOrUpdateServiceArea(
    admin: SafeUser,
    cityId: number,
    areaId: number | null,
    input: { name: string; pincodes: string[]; isActive: boolean }
  ): ServiceAreaRecord {
    const city = this.cities.find((c) => c.id === cityId);
    if (!city) throw new Error('City not found.');
    const cleanPincodes = Array.from(new Set(input.pincodes.map((p) => p.trim()).filter((p) => /^\d{6}$/.test(p))));
    if (areaId) {
      const area = city.areas.find((a) => a.id === areaId);
      if (!area) throw new Error('Service area not found in this city.');
      area.name = input.name.trim();
      area.slug = slugify(input.name);
      area.pincodes = cleanPincodes;
      area.isActive = input.isActive;
      this.addLog(admin.id, admin.fullName, 'AREA_UPDATED', 'service_area', areaId, `${area.name} (${city.name})`);
      return area;
    }
    const slug = slugify(input.name);
    if (city.areas.some((a) => a.slug === slug)) throw new Error('This service area already exists in the selected city.');
    const area: ServiceAreaRecord = {
      id: this.nextId.area++,
      cityId,
      name: input.name.trim(),
      slug,
      isActive: input.isActive,
      pincodes: cleanPincodes,
    };
    city.areas.push(area);
    this.addLog(admin.id, admin.fullName, 'AREA_CREATED', 'service_area', area.id, `${area.name} (${city.name})`);
    return area;
  }

  // ---------- City Admins (Super Admin Managed) ----------
  private getEffectiveManagerRate(cityAdmin: { cityId: number; commissionRate: number | null }): number {
    if (cityAdmin.commissionRate !== null && cityAdmin.commissionRate !== undefined) {
      return roundCurrency(cityAdmin.commissionRate);
    }
    const cityRate = this.cityManagerRates.get(cityAdmin.cityId);
    return cityRate ? roundCurrency(cityRate.commissionPercent) : 0;
  }

  listCityAdmins(): CityAdminRecord[] {
    return this.cityAdmins.map((ca) => ({
      ...ca,
      effectiveCommissionRate: this.getEffectiveManagerRate(ca),
    }));
  }

  async createCityAdmin(
    superAdmin: SafeUser,
    input: { fullName: string; email: string; phone: string; password: string; cityId: number; permissions: CityAdminPermissions; commissionRate?: number | null }
  ): Promise<CityAdminRecord> {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can create City Admins.');
    const existing = await this.findUserByEmail(input.email);
    if (existing) throw new Error('An account with this email already exists.');
    const city = this.cities.find((c) => c.id === input.cityId);
    if (!city) throw new Error('Selected city not found.');
    const userId = this.nextId.user++;
    const now = formatDateISO();
    const rate = input.commissionRate !== undefined && input.commissionRate !== null ? roundCurrency(input.commissionRate) : null;
    const effective = this.getEffectiveManagerRate({ cityId: city.id, commissionRate: rate });
    const user: InternalUser = {
      id: userId,
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
      role: 'city_admin',
      isActive: true,
      createdAt: now,
      passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
      cityAdminProfile: {
        cityId: city.id,
        cityName: city.name,
        permissions: { ...input.permissions },
        commissionRate: rate,
        effectiveCommissionRate: effective,
      },
    };
    this.users.push(user);
    const rec: CityAdminRecord = {
      id: this.nextId.cityAdmin++,
      userId,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      cityId: city.id,
      cityName: city.name,
      permissions: { ...input.permissions },
      commissionRate: rate,
      effectiveCommissionRate: effective,
      isActive: true,
      createdAt: now,
    };
    this.cityAdmins.push(rec);
    this.addLog(superAdmin.id, superAdmin.fullName, 'CITY_ADMIN_CREATED', 'city_admin', rec.id, `${user.fullName} assigned to ${city.name}`);
    return rec;
  }

  updateCityAdmin(
    superAdmin: SafeUser,
    id: number,
    patch: { cityId?: number; permissions?: CityAdminPermissions; isActive?: boolean; commissionRate?: number | null }
  ): CityAdminRecord {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can manage City Admins.');
    const rec = this.cityAdmins.find((a) => a.id === id);
    if (!rec) throw new Error('City Admin not found.');
    const user = this.users.find((u) => u.id === rec.userId);
    if (patch.cityId !== undefined) {
      const city = this.cities.find((c) => c.id === patch.cityId);
      if (!city) throw new Error('City not found.');
      rec.cityId = city.id;
      rec.cityName = city.name;
      if (user?.cityAdminProfile) {
        user.cityAdminProfile.cityId = city.id;
        user.cityAdminProfile.cityName = city.name;
      }
    }
    if (patch.permissions) {
      rec.permissions = { ...patch.permissions };
      if (user?.cityAdminProfile) user.cityAdminProfile.permissions = { ...patch.permissions };
    }
    if (patch.commissionRate !== undefined) {
      rec.commissionRate = patch.commissionRate === null ? null : roundCurrency(patch.commissionRate);
      if (user?.cityAdminProfile) user.cityAdminProfile.commissionRate = rec.commissionRate;
    }
    rec.effectiveCommissionRate = this.getEffectiveManagerRate(rec);
    if (user?.cityAdminProfile) user.cityAdminProfile.effectiveCommissionRate = rec.effectiveCommissionRate;
    if (patch.isActive !== undefined) {
      rec.isActive = patch.isActive;
      if (user) user.isActive = patch.isActive;
    }
    this.addLog(superAdmin.id, superAdmin.fullName, 'CITY_ADMIN_UPDATED', 'city_admin', id, `${rec.fullName} (${rec.cityName})`);
    return rec;
  }

  deleteCityAdmin(superAdmin: SafeUser, id: number): boolean {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can remove City Admins.');
    const idx = this.cityAdmins.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    const rec = this.cityAdmins[idx];
    const user = this.users.find((u) => u.id === rec.userId);
    if (user) user.isActive = false;
    this.cityAdmins.splice(idx, 1);
    this.addLog(superAdmin.id, superAdmin.fullName, 'CITY_ADMIN_REMOVED', 'city_admin', id, `Removed ${rec.fullName} (${rec.cityName})`);
    return true;
  }

  // ---------- City-Specific Service Pricing & Search ----------
  getServiceCityPrice(cityId: number, serviceId: number): { startingPrice: number; pricingType: PricingType; isAvailable: boolean } {
    const svc = this.services.find((s) => s.id === serviceId);
    const key = this.svcKey(cityId, serviceId);
    const isAvailable = this.cityServices.get(key) ?? true;
    const override = this.cityServicePricing.get(key);
    return {
      startingPrice: override ? override.startingPrice : svc?.basePrice ?? 0,
      pricingType: override ? override.pricingType : svc?.pricingType ?? 'fixed',
      isAvailable,
    };
  }

  listCityServicePricing(cityId?: number): CityServicePricingRecord[] {
    const targetCities = cityId ? this.cities.filter((c) => c.id === cityId) : this.cities;
    const rows: CityServicePricingRecord[] = [];
    for (const city of targetCities) {
      for (const svc of this.services) {
        const info = this.getServiceCityPrice(city.id, svc.id);
        rows.push({
          cityId: city.id,
          cityName: city.name,
          serviceId: svc.id,
          serviceName: svc.name,
          category: svc.category,
          isAvailable: info.isAvailable,
          startingPrice: info.startingPrice,
          pricingType: info.pricingType,
        });
      }
    }
    return rows;
  }

  upsertCityServicePricing(
    actor: SafeUser,
    input: { cityId: number; serviceId: number; isAvailable: boolean; startingPrice: number; pricingType: PricingType }
  ): CityServicePricingRecord {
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
    const city = this.cities.find((c) => c.id === input.cityId);
    const svc = this.services.find((s) => s.id === input.serviceId);
    if (!city || !svc) throw new Error('City or service not found.');
    const key = this.svcKey(city.id, svc.id);
    this.cityServices.set(key, input.isAvailable);
    this.cityServicePricing.set(key, { startingPrice: input.startingPrice, pricingType: input.pricingType });
    this.addLog(actor.id, actor.fullName, 'CITY_PRICING_UPDATED', 'city_service_pricing', svc.id, `${svc.name} in ${city.name}: ₹${input.startingPrice} (${input.isAvailable ? 'available' : 'unavailable'})`);
    return {
      cityId: city.id,
      cityName: city.name,
      serviceId: svc.id,
      serviceName: svc.name,
      category: svc.category,
      isAvailable: input.isAvailable,
      startingPrice: input.startingPrice,
      pricingType: input.pricingType,
    };
  }

  listServicesForLocation(cityId?: number | null, serviceAreaId?: number | null): ServiceRecord[] {
    return this.services
      .filter((s) => s.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => {
        const cityInfo = cityId ? this.getServiceCityPrice(cityId, s.id) : null;
        const providerCountInArea = cityId
          ? this.listPublicProviders({ cityId, serviceAreaId: serviceAreaId || undefined, serviceId: s.id, availableOnly: true }).length
          : this.listPublicProviders({ serviceId: s.id, availableOnly: true }).length;
        return {
          ...s,
          cityPrice: cityInfo ? cityInfo.startingPrice : s.basePrice,
          pricingType: cityInfo ? cityInfo.pricingType : s.pricingType,
          isAvailableInCity: cityInfo ? cityInfo.isAvailable : true,
          providerCountInArea,
        };
      });
  }

  listPublicProviders(filters: {
    cityId?: number;
    serviceAreaId?: number;
    serviceId?: number;
    category?: string;
    q?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    availableOnly?: boolean;
  }): PublicProviderCard[] {
    const q = filters.q?.trim().toLowerCase() || '';
    const cards: PublicProviderCard[] = [];

    for (const u of this.users) {
      if (u.role !== 'partner' || !u.isActive || !u.partnerProfile) continue;
      const pp = u.partnerProfile;
      if (pp.approvalStatus !== 'approved') continue;
      if (filters.availableOnly && pp.availabilityStatus !== 'available') continue;
      if (filters.cityId && pp.cityId !== filters.cityId) continue;

      const approvedAreas = pp.serviceAreas.filter((a) => a.approvalStatus === 'approved');
      if (filters.serviceAreaId) {
        const coversArea = approvedAreas.some((a) => a.serviceAreaId === filters.serviceAreaId);
        if (!coversArea) continue;
      }

      const activeOffers = pp.servicesOffered.filter((o) => o.isActive);
      if (filters.serviceId && !activeOffers.some((o) => o.serviceId === filters.serviceId)) continue;
      if (filters.category && !activeOffers.some((o) => o.category.toUpperCase() === filters.category!.toUpperCase())) continue;

      if (q) {
        const haystack = `${u.fullName} ${pp.primarySkill} ${pp.bio} ${activeOffers.map((o) => o.serviceName).join(' ')} ${approvedAreas.map((a) => a.serviceAreaName).join(' ')}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }

      const relevantOffer = filters.serviceId ? activeOffers.find((o) => o.serviceId === filters.serviceId) : activeOffers[0];
      const cityInfo = pp.cityId && relevantOffer ? this.getServiceCityPrice(pp.cityId, relevantOffer.serviceId) : null;
      const startingPrice = relevantOffer?.customPrice ?? cityInfo?.startingPrice ?? 0;
      const pricingType = relevantOffer?.pricingType ?? cityInfo?.pricingType ?? 'fixed';

      if (filters.minPrice !== undefined && startingPrice < filters.minPrice) continue;
      if (filters.maxPrice !== undefined && startingPrice > filters.maxPrice) continue;

      const ratingAvg = pp.ratingAvg ?? 0;
      if (filters.minRating !== undefined && ratingAvg < filters.minRating) continue;

      const completedJobs = this.bookings.filter((b) => b.assignedPartnerId === u.id && b.status === 'Completed').length;

      // Public-safe projection: strictly omits phone, email, bank details, UPI ID, and ID proof numbers!
      cards.push({
        id: u.id,
        fullName: u.fullName,
        profilePhotoUrl: pp.profilePhotoUrl,
        primarySkill: pp.primarySkill,
        experienceYears: pp.experienceYears,
        bio: pp.bio,
        cityId: pp.cityId || 0,
        cityName: pp.cityName || 'Assam',
        approvedAreaNames: approvedAreas.map((a) => a.serviceAreaName),
        serviceIds: activeOffers.map((o) => o.serviceId),
        serviceNames: activeOffers.map((o) => o.serviceName),
        startingPrice,
        pricingType,
        workingHours: pp.workingHours,
        availabilityStatus: pp.availabilityStatus,
        ratingAvg,
        ratingCount: pp.ratingCount ?? 0,
        completedJobs,
        isVerified: true,
      });
    }

    return cards.sort((a, b) => b.ratingAvg - a.ratingAvg || b.completedJobs - a.completedJobs);
  }

  getRecentPublicReviews() {
    return this.adminReviews
      .filter((r) => r.moderationStatus === 'approved')
      .slice(0, 6)
      .map((r) => ({
        id: r.id,
        customerName: r.customerName.split(' ')[0],
        cityName: r.cityName || 'Assam',
        serviceName: r.serviceName,
        providerName: r.providerName || 'Verified Provider',
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
      }));
  }

  getPublicProviderProfile(providerId: number): PublicProviderProfile | null {
    const u = this.users.find((x) => x.id === providerId && x.role === 'partner' && x.isActive);
    if (!u || !u.partnerProfile || u.partnerProfile.approvalStatus !== 'approved') return null;
    const pp = u.partnerProfile;
    const approvedAreas = pp.serviceAreas.filter((a) => a.approvalStatus === 'approved');
    const activeOffers = pp.servicesOffered.filter((o) => o.isActive);
    const servicesOffered = activeOffers.map((o) => {
      const svc = this.services.find((s) => s.id === o.serviceId);
      const cityInfo = pp.cityId ? this.getServiceCityPrice(pp.cityId, o.serviceId) : null;
      return {
        serviceId: o.serviceId,
        serviceName: o.serviceName || svc?.name || 'Service',
        category: o.category || svc?.category || 'HOME MAINTENANCE',
        price: o.customPrice ?? cityInfo?.startingPrice ?? svc?.basePrice ?? 0,
        pricingType: o.pricingType || cityInfo?.pricingType || svc?.pricingType || 'fixed',
        priceUnit: svc?.priceUnit || 'per visit',
      };
    });
    const reviews = this.adminReviews
      .filter((r) => r.partnerId === u.id && r.moderationStatus === 'approved')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        id: r.id,
        customerName: r.customerName.split(' ')[0],
        cityName: r.cityName || pp.cityName || 'Assam',
        serviceName: r.serviceName,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
      }));
    const ratingCount = reviews.length;
    const ratingAvg = ratingCount > 0 ? Number((reviews.reduce((sum, r) => sum + r.rating, 0) / ratingCount).toFixed(1)) : 0;
    const completedJobs = this.bookings.filter((b) => b.assignedPartnerId === u.id && b.status === 'Completed').length;
    const firstOffer = servicesOffered[0];
    return {
      id: u.id,
      fullName: u.fullName,
      profilePhotoUrl: pp.profilePhotoUrl,
      primarySkill: pp.primarySkill,
      experienceYears: pp.experienceYears,
      bio: pp.bio,
      cityId: pp.cityId || 0,
      cityName: pp.cityName || 'Assam',
      approvedAreaNames: approvedAreas.map((a) => a.serviceAreaName),
      serviceIds: servicesOffered.map((s) => s.serviceId),
      serviceNames: servicesOffered.map((s) => s.serviceName),
      startingPrice: firstOffer?.price ?? 0,
      pricingType: firstOffer?.pricingType ?? 'fixed',
      workingHours: pp.workingHours,
      availabilityStatus: pp.availabilityStatus,
      ratingAvg,
      ratingCount,
      completedJobs,
      isVerified: true,
      servicesOffered,
      availabilitySlots: pp.availabilitySlots || [],
      reviews,
    };
  }

  // ---------- Commission Rules, Earnings & Confirmed Payouts ----------
  listCommissionRules(): CommissionRuleRecord[] {
    return this.commissionRules;
  }

  upsertCommissionRule(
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
  ): CommissionRuleRecord {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can configure commission rules.');
    const platformPercent = Math.round(input.platformPercent * 100) / 100;
    const providerPercent = Math.round((100 - platformPercent) * 100) / 100;
    const cityName = input.cityId ? this.cities.find((c) => c.id === input.cityId)?.name ?? null : null;
    const providerName = input.providerId ? this.users.find((u) => u.id === input.providerId)?.fullName ?? null : null;
    if (id) {
      const rule = this.commissionRules.find((r) => r.id === id);
      if (!rule) throw new Error('Commission rule not found.');
      Object.assign(rule, {
        scope: input.scope,
        cityId: input.cityId || null,
        cityName,
        category: input.category || null,
        providerId: input.providerId || null,
        providerName,
        platformPercent,
        providerPercent,
        label: input.label,
        isActive: input.isActive,
      });
      this.addLog(superAdmin.id, superAdmin.fullName, 'COMMISSION_RULE_UPDATED', 'commission_rule', id, `${rule.label} (${providerPercent}/${platformPercent})`);
      return rule;
    }
    const rule: CommissionRuleRecord = {
      id: this.nextId.commissionRule++,
      scope: input.scope,
      cityId: input.cityId || null,
      cityName,
      category: input.category || null,
      providerId: input.providerId || null,
      providerName,
      platformPercent,
      providerPercent,
      label: input.label,
      isActive: input.isActive,
      createdAt: formatDateISO(),
    };
    this.commissionRules.unshift(rule);
    this.addLog(superAdmin.id, superAdmin.fullName, 'COMMISSION_RULE_CREATED', 'commission_rule', rule.id, `${rule.label} (${providerPercent}/${platformPercent})`);
    return rule;
  }

  deleteCommissionRule(superAdmin: SafeUser, id: number): boolean {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can remove commission rules.');
    const rule = this.commissionRules.find((r) => r.id === id);
    if (!rule) return false;
    if (rule.scope === 'global' && this.commissionRules.filter((r) => r.scope === 'global' && r.isActive).length <= 1) {
      throw new Error('At least one active global commission rule must remain.');
    }
    this.commissionRules = this.commissionRules.filter((r) => r.id !== id);
    this.addLog(superAdmin.id, superAdmin.fullName, 'COMMISSION_RULE_DELETED', 'commission_rule', id, `Deleted rule ${rule.label}`);
    return true;
  }

  recordProviderPayout(
    superAdmin: SafeUser,
    input: {
      providerId: number;
      earningIds: number[];
      paymentMethod: PayoutMethod;
      paymentReference: string;
      receiptUrl?: string | null;
      notes: string;
    }
  ): ProviderPayoutRecord {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can record provider payouts.');
    const cleanRef = input.paymentReference.trim();
    if (cleanRef.length < 4) {
      throw new Error('An actual payment confirmation reference (UTR / transfer ref / receipt #) is required to record a payout.');
    }
    const cleanReceipt = (input.receiptUrl || '').trim();
    if (!cleanReceipt) {
      throw new Error('Uploaded payment proof / receipt is required to record a provider payout.');
    }
    if (this.providerPayouts.some((p) => p.paymentReference.trim().toLowerCase() === cleanRef.toLowerCase())) {
      throw new Error('Duplicate payment reference: a provider payout with this reference already exists.');
    }
    const provider = this.users.find((u) => u.id === input.providerId && u.role === 'partner');
    if (!provider) throw new Error('Provider not found.');

    const uniqueIds = Array.from(new Set(input.earningIds));
    const earningsToSettle = this.providerEarnings.filter(
      (e) =>
        e.providerId === input.providerId &&
        uniqueIds.includes(e.id) &&
        e.paymentStatus === 'Pending' &&
        e.customerPaymentMode === 'upi_platform'
    );
    if (earningsToSettle.length === 0 || earningsToSettle.length !== uniqueIds.length) {
      throw new Error('Selected earnings must be pending, belong to this provider, and have verified UPI platform customer payment.');
    }

    const amount = roundCurrency(
      earningsToSettle.reduce((sum, e) => sum + Math.max(0, e.providerEarning - (e.settledAmount ?? 0)), 0)
    );
    const fin = this.computeProviderFinancialSummary(provider.id);
    if (amount > fin.availableBalance + 0.01) {
      throw new Error(
        `Payout ₹${amount} exceeds provider available withdrawable balance ₹${fin.availableBalance} (after deducting outstanding cash liabilities & locked payout requests).`
      );
    }

    const now = formatDateISO();
    const payout: ProviderPayoutRecord = {
      id: this.nextId.payout++,
      providerId: provider.id,
      providerName: provider.fullName,
      cityId: provider.partnerProfile?.cityId ?? null,
      cityName: provider.partnerProfile?.cityName ?? null,
      amount,
      paymentMethod: input.paymentMethod,
      paymentReference: cleanRef,
      receiptUrl: cleanReceipt,
      confirmedByName: superAdmin.fullName,
      notes: input.notes.trim(),
      paidAt: now,
    };
    this.providerPayouts.unshift(payout);

    for (const earn of earningsToSettle) {
      earn.settledAmount = earn.providerEarning;
      earn.paymentStatus = 'Paid';
      earn.commissionStatus = 'Settled';
      earn.payoutId = payout.id;
      const legacyComm = this.commissions.find((c) => c.bookingId === earn.bookingId);
      if (legacyComm) {
        legacyComm.payoutStatus = 'Paid';
        legacyComm.paidAt = now;
      }
    }

    this.pushNotification(
      provider.id,
      'Payout Transferred',
      `₹${amount} payout recorded via ${input.paymentMethod.toUpperCase()} (Ref: ${cleanRef}).`,
      provider.partnerProfile?.cityId ?? null
    );
    this.addLog(superAdmin.id, superAdmin.fullName, 'PROVIDER_PAYOUT_RECORDED', 'provider_payout', payout.id, `${provider.fullName}: ₹${amount} (Ref ${cleanRef})`);
    return payout;
  }

  // ---------- Unavailable Service Area Requests ----------
  createServiceAreaRequest(
    user: SafeUser | null,
    input: {
      requesterName: string;
      requesterPhone: string;
      cityId?: number | null;
      cityName: string;
      serviceAreaId?: number | null;
      areaName: string;
      serviceId?: number | null;
      serviceName: string;
      notes?: string;
    }
  ): ServiceAreaRequestRecord {
    const rec: ServiceAreaRequestRecord = {
      id: this.nextId.areaRequest++,
      userId: user?.id ?? null,
      requesterName: input.requesterName.trim(),
      requesterPhone: input.requesterPhone.trim(),
      cityId: input.cityId ?? null,
      cityName: input.cityName.trim(),
      serviceAreaId: input.serviceAreaId ?? null,
      areaName: input.areaName.trim(),
      serviceId: input.serviceId ?? null,
      serviceName: input.serviceName.trim(),
      notes: (input.notes || '').trim(),
      status: 'Open',
      createdAt: formatDateISO(),
    };
    this.serviceAreaRequests.unshift(rec);
    return rec;
  }

  updateServiceAreaRequestStatus(actor: SafeUser, id: number, status: ServiceAreaRequestStatus): ServiceAreaRequestRecord {
    const req = this.serviceAreaRequests.find((r) => r.id === id);
    if (!req) throw new Error('Service request not found.');
    req.status = status;
    this.addLog(actor.id, actor.fullName, 'AREA_REQUEST_UPDATED', 'service_area_request', id, `${req.cityName} / ${req.areaName} → ${status}`);
    return req;
  }

  // ---------- Users & Partner Approval (strict city scope for City Admin) ----------
  listUsersByRole(role: UserRole, scopedCityId?: number | null): SafeUser[] {
    return this.users
      .filter((u) => {
        if (u.role !== role) return false;
        if (scopedCityId && role === 'partner') {
          return u.partnerProfile?.cityId === scopedCityId;
        }
        if (scopedCityId && role === 'customer') {
          const city = this.cities.find((c) => c.id === scopedCityId);
          return this.properties.some((p) => p.customerId === u.id && p.cityId === scopedCityId) ||
            (city ? u.customerProfile?.city.toLowerCase() === city.name.toLowerCase() : false);
        }
        return true;
      })
      .map((u) => this.toSafeUser(u));
  }

  updatePartnerApproval(
    actor: SafeUser,
    partnerId: number,
    status: PartnerApprovalStatus,
    commissionRate?: number,
    approvedAreaIds?: number[],
    assignCityId?: number | null,
    remarks?: string
  ): SafeUser | null {
    const u = this.users.find((x) => x.id === partnerId && x.role === 'partner');
    if (!u || !u.partnerProfile) return null;
    if (actor.role === 'city_admin') {
      if (!actor.cityAdminProfile?.permissions.canApproveProviders) {
        throw new Error('You do not have permission to approve service providers.');
      }
      if (u.partnerProfile.cityId !== actor.cityAdminProfile.cityId) {
        throw new Error('Forbidden: You can only manage providers assigned to your city.');
      }
    }
    const previousStatus = u.partnerProfile.approvalStatus;
    if (assignCityId && actor.role === 'admin') {
      const city = this.cities.find((c) => c.id === assignCityId);
      if (city) {
        u.partnerProfile.cityId = city.id;
        u.partnerProfile.cityName = city.name;
        u.partnerProfile.needsLocationReview = false;
      }
    }
    u.partnerProfile.approvalStatus = status;
    if (remarks !== undefined) {
      u.partnerProfile.statusRemarks = remarks.trim();
    }
    if (status === 'approved') {
      u.partnerProfile.verifiedAt = formatDateISO();
      // Approve specified areas (or all requested areas in their city)
      for (const area of u.partnerProfile.serviceAreas) {
        if (!approvedAreaIds || approvedAreaIds.includes(area.serviceAreaId)) {
          area.approvalStatus = 'approved';
        }
      }
      if (u.partnerProfile.serviceAreas.length === 0 && u.partnerProfile.cityId) {
        const city = this.cities.find((c) => c.id === u.partnerProfile!.cityId);
        if (city?.areas[0]) {
          u.partnerProfile.serviceAreas.push({
            cityId: city.id,
            cityName: city.name,
            serviceAreaId: city.areas[0].id,
            serviceAreaName: city.areas[0].name,
            approvalStatus: 'approved',
          });
        }
      }
    }
    if (typeof commissionRate === 'number' && commissionRate >= 0 && commissionRate <= 50 && actor.role === 'admin') {
      u.partnerProfile.commissionRate = commissionRate;
    }
    this.providerApprovalHistory.unshift({
      id: this.nextId.approvalHistory++,
      providerId: partnerId,
      previousStatus,
      newStatus: status,
      changedByName: actor.fullName,
      remarks: (remarks || '').trim(),
      createdAt: formatDateISO(),
    });
    this.pushNotification(
      partnerId,
      `Account ${status.charAt(0).toUpperCase() + status.slice(1)}`,
      status === 'approved'
        ? `Your GharBondhu provider profile is verified for ${u.partnerProfile.cityName || 'your city'}. You can now receive and accept bookings.`
        : `Your provider verification status was updated to ${status}.${remarks ? ` Remarks: ${remarks}` : ''}`,
      u.partnerProfile.cityId
    );
    this.addLog(
      actor.id,
      actor.fullName,
      'PARTNER_STATUS_UPDATED',
      'partner',
      partnerId,
      `${u.fullName} set to ${status}${u.partnerProfile.cityName ? ` (${u.partnerProfile.cityName})` : ''}${remarks ? ` — ${remarks}` : ''}`
    );
    return this.toSafeUser(u);
  }

  addNotification(userId: number, title: string, message: string, cityId?: number | null) {
    this.pushNotification(userId, title, message, cityId);
  }

  private pushNotification(userId: number, title: string, message: string, cityId?: number | null) {
    this.notifications.unshift({
      id: this.nextId.notification++,
      userId,
      cityId: cityId ?? null,
      title,
      message,
      isRead: false,
      createdAt: formatDateISO(),
    });
  }

  addLog(
    adminId: number,
    adminName: string,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string
  ) {
    this.logs.unshift({
      id: this.nextId.log++,
      adminId,
      adminName,
      action,
      entityType,
      entityId,
      details,
      createdAt: formatDateISO(),
    });
  }

  // ---------- Properties (Location-Aware, Full Legacy Support) ----------
  createProperty(
    customer: SafeUser,
    input: Omit<PropertyRecord, 'id' | 'customerId' | 'customerName' | 'createdAt'>
  ): PropertyRecord {
    const city = input.cityId
      ? this.cities.find((c) => c.id === input.cityId)
      : this.cities.find((c) => c.name.toLowerCase() === input.city.toLowerCase());
    const area = city && input.serviceAreaId ? city.areas.find((a) => a.id === input.serviceAreaId) : null;
    const rec: PropertyRecord = {
      id: this.nextId.property++,
      customerId: customer.id,
      customerName: customer.fullName,
      ...input,
      city: city?.name || input.city,
      cityId: city?.id ?? null,
      serviceAreaId: area?.id ?? null,
      serviceAreaName: area?.name ?? null,
      needsLocationReview: !city || !area,
      createdAt: formatDateISO(),
    };
    this.properties.unshift(rec);
    return rec;
  }

  updateProperty(
    customer: SafeUser,
    propertyId: number,
    patch: Partial<Omit<PropertyRecord, 'id' | 'customerId' | 'customerName' | 'createdAt'>>
  ): PropertyRecord | null {
    const idx = this.properties.findIndex((p) => p.id === propertyId && p.customerId === customer.id);
    if (idx === -1) return null;
    const merged = { ...this.properties[idx], ...patch };
    const city = merged.cityId ? this.cities.find((c) => c.id === merged.cityId) : null;
    const area = city && merged.serviceAreaId ? city.areas.find((a) => a.id === merged.serviceAreaId) : null;
    if (city) merged.city = city.name;
    merged.serviceAreaName = area?.name ?? merged.serviceAreaName ?? null;
    merged.needsLocationReview = !merged.cityId || !merged.serviceAreaId;
    this.properties[idx] = merged;
    return this.properties[idx];
  }

  deleteProperty(customer: SafeUser, propertyId: number): boolean {
    const idx = this.properties.findIndex((p) => p.id === propertyId && p.customerId === customer.id);
    if (idx === -1) return false;
    if (this.bookings.some((b) => b.propertyId === propertyId)) {
      throw new Error('Cannot delete a property that has existing bookings.');
    }
    this.properties.splice(idx, 1);
    return true;
  }

  // ---------- Automatic Provider Matching & Assignment ----------
  suggestProvidersForBooking(bookingId: number): ProviderSuggestion[] {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking || !booking.cityId) return [];
    const suggestions: ProviderSuggestion[] = [];

    for (const u of this.users) {
      if (u.role !== 'partner' || !u.isActive || !u.partnerProfile) continue;
      const pp = u.partnerProfile;
      // Strict eligibility: approved + SAME city + approved service area + offers service + available
      if (pp.approvalStatus !== 'approved') continue;
      if (pp.cityId !== booking.cityId) continue;
      const approvedAreas = pp.serviceAreas.filter((a) => a.approvalStatus === 'approved');
      if (booking.serviceAreaId && !approvedAreas.some((a) => a.serviceAreaId === booking.serviceAreaId)) continue;
      const offer = pp.servicesOffered.find((o) => o.serviceId === booking.serviceId && o.isActive);
      if (!offer) continue;

      const completedJobs = this.bookings.filter((b) => b.assignedPartnerId === u.id && b.status === 'Completed').length;
      const ratingAvg = pp.ratingAvg ?? 0;
      const matchScore = (pp.availabilityStatus === 'available' ? 50 : 10) + ratingAvg * 8 + Math.min(completedJobs, 10);

      suggestions.push({
        providerId: u.id,
        fullName: u.fullName,
        primarySkill: pp.primarySkill,
        ratingAvg,
        completedJobs,
        availabilityStatus: pp.availabilityStatus,
        workingHours: pp.workingHours,
        approvedAreaNames: approvedAreas.map((a) => a.serviceAreaName),
        customPrice: offer.customPrice,
        pricingType: offer.pricingType,
        matchScore: Math.round(matchScore),
      });
    }

    return suggestions.sort((a, b) => b.matchScore - a.matchScore);
  }

  // ---------- Bookings ----------
  createBooking(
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
  ): BookingRecord {
    const property = this.properties.find((p) => p.id === input.propertyId && p.customerId === customer.id);
    if (!property) throw new Error('Selected property not found.');
    const service = this.services.find((s) => s.id === input.serviceId && s.isActive);
    if (!service) throw new Error('Selected service is unavailable.');

    const cityInfo = property.cityId ? this.getServiceCityPrice(property.cityId, service.id) : null;
    if (cityInfo && !cityInfo.isAvailable) {
      throw new Error(`${service.name} is not currently available in ${property.city}. Submit an area request instead.`);
    }

    let quotedAmount = cityInfo ? cityInfo.startingPrice : service.basePrice;
    const pricingType = cityInfo ? cityInfo.pricingType : service.pricingType;

    // Validate optional preferred provider strictly matches city + approved area + service
    let preferredPartner: InternalUser | null = null;
    if (input.preferredProviderId) {
      const candidate = this.users.find((u) => u.id === input.preferredProviderId && u.role === 'partner' && u.isActive);
      const pp = candidate?.partnerProfile;
      if (!candidate || !pp || pp.approvalStatus !== 'approved') {
        throw new Error('Selected provider is not currently available.');
      }
      if (property.cityId && pp.cityId !== property.cityId) {
        throw new Error('Cannot book a provider from a different city.');
      }
      if (property.serviceAreaId && !pp.serviceAreas.some((a) => a.serviceAreaId === property.serviceAreaId && a.approvalStatus === 'approved')) {
        throw new Error('Selected provider does not serve this property area.');
      }
      const offer = pp.servicesOffered.find((o) => o.serviceId === service.id && o.isActive);
      if (offer?.customPrice !== null && offer?.customPrice !== undefined) {
        quotedAmount = offer.customPrice;
      }
      preferredPartner = candidate;
    }

    const id = this.nextId.booking++;
    const code = `GB-2026-${100 + id}`;
    const now = formatDateISO();
    const booking: BookingRecord = {
      id,
      bookingCode: code,
      customerId: customer.id,
      customerName: customer.fullName,
      customerPhone: customer.phone,
      propertyId: property.id,
      propertyLabel: property.label,
      propertyAddress: property.addressLine,
      propertyLocality: property.locality,
      cityId: property.cityId,
      cityName: property.city,
      serviceAreaId: property.serviceAreaId,
      serviceAreaName: property.serviceAreaName ?? null,
      serviceId: service.id,
      serviceName: service.name,
      serviceCategory: service.category,
      assignedPartnerId: preferredPartner?.id ?? null,
      assignedPartnerName: preferredPartner?.fullName ?? null,
      preferredDate: input.preferredDate,
      preferredSlot: input.preferredSlot,
      status: preferredPartner ? 'Partner Assigned' : 'Pending',
      quotedAmount,
      baseAmount: quotedAmount,
      approvedAdditionalAmount: 0,
      pricingType,
      needsLocationReview: !property.cityId || !property.serviceAreaId,
      customerNotes: input.customerNotes,
      problemDescription: String(input.problemDescription || '').trim(),
      partsExpectation: input.partsExpectation || 'unsure',
      knownPartName: input.knownPartName ? String(input.knownPartName).trim().slice(0, 200) : null,
      requirementPhotoUrl: input.requirementPhotoUrl ? String(input.requirementPhotoUrl).trim().slice(0, 500) : null,
      providerPrepStatus: input.partsExpectation === 'no' ? 'no_parts_expected' : input.partsExpectation === 'yes' ? 'parts_may_be_required' : 'inspection_required',
      providerPrepNotes: '',
      providerPrepUpdatedAt: null,
      activeEstimateStatus: 'none',
      originalScopeSafe: null,
      unresolvedReason: null,
      completionNotes: '',
      beforePhotoUrl: null,
      afterPhotoUrl: null,
      createdAt: now,
      updatedAt: now,
      estimates: [],
      estimateHistory: [],
      history: [
        {
          id: this.nextId.history++,
          bookingId: id,
          fromStatus: null,
          toStatus: preferredPartner ? 'Partner Assigned' : 'Pending',
          changedByName: customer.fullName,
          changedByRole: customer.role,
          note: preferredPartner ? `Requested with ${preferredPartner.fullName}` : 'Booking submitted by customer',
          changedAt: now,
        },
      ],
      review: null,
    };
    this.bookings.unshift(booking);

    const invId = this.nextId.invoice++;
    this.invoices.unshift({
      id: invId,
      invoiceNumber: `INV-2026-${String(invId).padStart(4, '0')}`,
      customerId: customer.id,
      customerName: customer.fullName,
      bookingId: id,
      subscriptionId: null,
      cityId: property.cityId,
      cityName: property.city,
      description: `${service.name} — ${property.label} (${code})`,
      subtotal: quotedAmount,
      taxAmount: 0,
      totalAmount: quotedAmount,
      status: 'Unpaid',
      dueDate: input.preferredDate,
      paidAt: null,
      createdAt: now,
      payments: [],
    });

    this.pushNotification(
      customer.id,
      `Booking ${code} Received`,
      `Your ${service.name} request for ${property.label} (${property.city}) is ${booking.status}.`,
      property.cityId
    );
    if (preferredPartner) {
      this.pushNotification(
        preferredPartner.id,
        `New Job Assigned: ${code}`,
        `${service.name} in ${property.locality}, ${property.city} on ${input.preferredDate}.`,
        property.cityId
      );
    }
    return booking;
  }

  assignPartner(actor: SafeUser, bookingId: number, partnerId: number, note?: string): BookingRecord {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new Error(`Cannot assign provider to a ${booking.status} booking.`);
    }
    if (actor.role === 'city_admin' && booking.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Booking belongs to another city.');
    }
    const partner = this.users.find(
      (u) => u.id === partnerId && u.role === 'partner' && u.partnerProfile?.approvalStatus === 'approved'
    );
    if (!partner || !partner.partnerProfile) throw new Error('Only approved service providers can be assigned.');

    // CRITICAL MARKETPLACE INVARIANT: Never assign cross-city or unapproved-area provider!
    if (booking.cityId && partner.partnerProfile.cityId !== booking.cityId) {
      throw new Error(
        `Cross-city assignment blocked: ${partner.fullName} operates in ${partner.partnerProfile.cityName || 'another city'}, not ${booking.cityName || 'this city'}.`
      );
    }
    if (
      booking.serviceAreaId &&
      partner.partnerProfile.serviceAreas.length > 0 &&
      !partner.partnerProfile.serviceAreas.some(
        (a) => a.serviceAreaId === booking.serviceAreaId && a.approvalStatus === 'approved'
      )
    ) {
      throw new Error(
        `${partner.fullName} is not approved to serve ${booking.serviceAreaName || booking.propertyLocality}.`
      );
    }

    const prev = booking.status;
    booking.assignedPartnerId = partner.id;
    booking.assignedPartnerName = partner.fullName;
    booking.status = 'Partner Assigned';
    booking.updatedAt = formatDateISO();
    booking.history.push({
      id: this.nextId.history++,
      bookingId: booking.id,
      fromStatus: prev,
      toStatus: 'Partner Assigned',
      changedByName: actor.fullName,
      changedByRole: actor.role,
      note: note || `Assigned to ${partner.fullName}`,
      changedAt: booking.updatedAt,
    });
    booking.assignments = booking.assignments || [];
    booking.assignments.push({
      id: this.nextId.assignment++,
      bookingId: booking.id,
      partnerId: partner.id,
      partnerName: partner.fullName,
      assignedByName: actor.fullName,
      assignmentStatus: 'assigned',
      rejectionReason: null,
      assignedAt: booking.updatedAt,
      respondedAt: null,
    });

    this.pushNotification(
      partner.id,
      `New Job Assigned: ${booking.bookingCode}`,
      `${booking.serviceName} at ${booking.propertyLabel} (${booking.propertyLocality}, ${booking.cityName || ''}) on ${booking.preferredDate}.`,
      booking.cityId
    );
    this.pushNotification(
      booking.customerId,
      `Provider Assigned for ${booking.bookingCode}`,
      `${partner.fullName} has been assigned to your ${booking.serviceName} visit.`,
      booking.cityId
    );
    this.addLog(actor.id, actor.fullName, 'BOOKING_ASSIGNED', 'booking', booking.id, `${booking.bookingCode} assigned to ${partner.fullName}`);
    return booking;
  }

  updateBookingStatus(
    actor: SafeUser,
    bookingId: number,
    nextStatus: BookingStatus,
    note?: string,
    extra?: { completionNotes?: string; beforePhotoUrl?: string | null; afterPhotoUrl?: string | null }
  ): BookingRecord {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');

    if (booking.status === 'Completed') {
      throw new Error('Completed bookings are locked. Only Super Admin may perform an exceptional audited correction.');
    }

    if (actor.role === 'customer') {
      if (booking.customerId !== actor.id) throw new Error('Forbidden');
      if (nextStatus !== 'Cancelled') {
        throw new Error('Customers may only cancel open bookings.');
      }
    }
    if (actor.role === 'partner') {
      if (booking.assignedPartnerId !== actor.id) throw new Error('Forbidden');
      if (actor.partnerProfile?.approvalStatus !== 'approved') {
        throw new Error('Provider account must be approved first.');
      }
      const allowedNextByPrev: Partial<Record<BookingStatus, BookingStatus>> = {
        'Partner Assigned': 'Accepted',
        Accepted: 'In Progress',
        'In Progress': 'Completed',
      };
      if (allowedNextByPrev[booking.status] !== nextStatus) {
        throw new Error(
          `Cannot transition booking from "${booking.status}" to "${nextStatus}". Required provider flow: Partner Assigned → Accepted → In Progress → Completed.`
        );
      }
    }
    if (actor.role === 'city_admin' && booking.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Booking belongs to another city.');
    }

    const beforeUrl = extra?.beforePhotoUrl?.trim() || booking.beforePhotoUrl || null;
    const afterUrl = extra?.afterPhotoUrl?.trim() || booking.afterPhotoUrl || null;

    if (nextStatus === 'Completed') {
      this.validateCompletionPreconditions(actor, booking, beforeUrl, afterUrl);
    }

    const prev = booking.status;
    booking.status = nextStatus;
    booking.updatedAt = formatDateISO();
    if (extra?.completionNotes !== undefined) booking.completionNotes = extra.completionNotes;
    if (beforeUrl) booking.beforePhotoUrl = beforeUrl;
    if (afterUrl) booking.afterPhotoUrl = afterUrl;

    booking.media = booking.media || [];
    if (extra?.beforePhotoUrl?.trim() && !booking.media.some((m) => m.mediaType === 'before' && m.photoUrl === extra.beforePhotoUrl!.trim())) {
      booking.media.push({
        id: this.nextId.media++,
        bookingId: booking.id,
        mediaType: 'before',
        photoUrl: extra.beforePhotoUrl.trim(),
        uploadedBy: actor.id,
        uploadedByName: actor.fullName,
        notes: 'Before work photo',
        uploadedAt: booking.updatedAt,
      });
    }
    if (extra?.afterPhotoUrl?.trim() && !booking.media.some((m) => m.mediaType === 'after' && m.photoUrl === extra.afterPhotoUrl!.trim())) {
      booking.media.push({
        id: this.nextId.media++,
        bookingId: booking.id,
        mediaType: 'after',
        photoUrl: extra.afterPhotoUrl.trim(),
        uploadedBy: actor.id,
        uploadedByName: actor.fullName,
        notes: 'After work photo',
        uploadedAt: booking.updatedAt,
      });
    }

    if (booking.assignments?.length) {
      const latest = booking.assignments[booking.assignments.length - 1];
      if (latest && latest.partnerId === booking.assignedPartnerId) {
        if (nextStatus === 'Accepted' && latest.assignmentStatus === 'assigned') {
          latest.assignmentStatus = 'accepted';
          latest.respondedAt = booking.updatedAt;
        } else if (nextStatus === 'Completed') {
          latest.assignmentStatus = 'completed';
          if (!latest.respondedAt) latest.respondedAt = booking.updatedAt;
        }
      }
    }

    booking.history.push({
      id: this.nextId.history++,
      bookingId: booking.id,
      fromStatus: prev,
      toStatus: nextStatus,
      changedByName: actor.fullName,
      changedByRole: actor.role,
      note: note || `Status changed to ${nextStatus}`,
      changedAt: booking.updatedAt,
    });

    // Generate commission + provider earnings ledger upon completion using precedence rules
    if (nextStatus === 'Completed' && booking.assignedPartnerId) {
      const exists = this.providerEarnings.some((e) => e.bookingId === booking.id);
      if (!exists) {
        const resolved = resolveCommissionRule(this.commissionRules, {
          providerId: booking.assignedPartnerId,
          cityId: booking.cityId,
          category: booking.serviceCategory,
        });
        const approvedEstimate = getLatestApprovedEstimate(booking.estimates);
        const baseServiceAmount = approvedEstimate
          ? approvedEstimate.baseServiceAmount
          : booking.baseAmount ?? booking.quotedAmount;
        const commissionCalc = calculateFlexibleCommission({
          baseServiceAmount,
          approvedEstimate,
          platformPercent: resolved.platformPercent,
          providerPercent: resolved.providerPercent,
        });
        const finalGross = approvedEstimate
          ? roundCurrency(approvedEstimate.proposedTotal)
          : roundCurrency(booking.quotedAmount);
        const platformCommission = commissionCalc.platformCommission;
        const providerEarning = commissionCalc.providerTotalEarning;

        // Check if invoice already has a verified payment
        const inv = this.invoices.find((i) => i.bookingId === booking.id);
        const verifiedPay = inv?.status === 'Paid' ? inv.payments.find((p) => p.verificationStatus === 'Verified') : undefined;
        let customerPaymentMode: 'unsettled' | 'upi_platform' | 'cash_provider' = 'unsettled';
        let platformFeeStatus: 'unsettled' | 'collected' = 'unsettled';
        let platformFeeSettledAt: string | null = null;
        let paymentStatus: 'Pending' | 'Paid' = 'Pending';
        let settledAmount = 0;

        if (verifiedPay?.method === 'upi_manual') {
          customerPaymentMode = 'upi_platform';
          platformFeeStatus = 'collected';
          platformFeeSettledAt = verifiedPay.verifiedAt || booking.updatedAt;
        } else if (verifiedPay?.method === 'cash') {
          customerPaymentMode = 'cash_provider';
          platformFeeStatus = 'unsettled';
          paymentStatus = 'Paid';
          settledAmount = providerEarning;
        }

        const earning: ProviderEarningRecord = {
          id: this.nextId.earning++,
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          serviceName: booking.serviceName,
          providerId: booking.assignedPartnerId,
          providerName: booking.assignedPartnerName || 'Provider',
          cityId: booking.cityId,
          cityName: booking.cityName,
          grossAmount: finalGross,
          commissionableAmount: commissionCalc.commissionableAmount,
          passThroughPartsAmount: commissionCalc.passThroughPartsAmount,
          platformPercent: resolved.platformPercent,
          platformCommission,
          providerEarning,
          commissionRuleDesc: resolved.description,
          commissionBreakdown: commissionCalc,
          paymentStatus,
          commissionStatus: 'Accrued',
          payoutId: null,
          customerPaymentMode,
          platformFeeStatus,
          platformFeeSettledAt,
          settledAmount,
          cashCollectionId: null,
          createdAt: booking.updatedAt,
        };
        this.providerEarnings.unshift(earning);

        if (customerPaymentMode === 'cash_provider' && platformCommission > 0) {
          this.cashLiabilities.unshift({
            id: this.nextId.cashLiability++,
            bookingId: booking.id,
            bookingCode: booking.bookingCode,
            serviceName: booking.serviceName,
            earningId: earning.id,
            providerId: booking.assignedPartnerId,
            providerName: booking.assignedPartnerName || 'Provider',
            cityId: booking.cityId,
            cityName: booking.cityName,
            grossCashReceived: booking.quotedAmount,
            platformCommissionDue: platformCommission,
            amountCollected: 0,
            remainingDue: platformCommission,
            status: 'outstanding',
            lastCollectionId: null,
            createdAt: booking.updatedAt,
          });
        }

        if (platformFeeStatus === 'collected') {
          this.accrueManagerCommissionIfEligible(earning.id);
        }

        this.commissions.unshift({
          id: this.nextId.commission++,
          partnerId: booking.assignedPartnerId,
          partnerName: booking.assignedPartnerName || 'Provider',
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          serviceName: booking.serviceName,
          cityId: booking.cityId,
          cityName: booking.cityName,
          grossAmount: booking.quotedAmount,
          commissionRate: resolved.platformPercent,
          platformFee: platformCommission,
          partnerPayout: providerEarning,
          commissionRuleDesc: resolved.description,
          payoutStatus: paymentStatus,
          paidAt: paymentStatus === 'Paid' ? booking.updatedAt : null,
          createdAt: booking.updatedAt,
        });
      }
    }

    this.pushNotification(
      booking.customerId,
      `Booking ${booking.bookingCode}: ${nextStatus}`,
      note || `Your ${booking.serviceName} request is now ${nextStatus}.`,
      booking.cityId
    );
    if (actor.role === 'admin' || actor.role === 'city_admin') {
      this.addLog(actor.id, actor.fullName, 'BOOKING_STATUS_CHANGED', 'booking', booking.id, `${booking.bookingCode}: ${prev} → ${nextStatus}`);
    }
    return booking;
  }

  private validateCompletionPreconditions(
    actor: SafeUser,
    booking: BookingRecord,
    beforeUrl: string | null,
    afterUrl: string | null
  ) {
    if (booking.status === 'Completed') {
      throw new AppError(
        409,
        'Completed bookings are locked. Only Super Admin may perform an exceptional audited correction.',
        'BOOKING_ALREADY_COMPLETED'
      );
    }
    if (
      booking.activeEstimateStatus === 'pending_approval' ||
      booking.activeEstimateStatus === 'clarification_requested'
    ) {
      throw new AppError(
        409,
        'Cannot complete this job while an additional-work estimate is awaiting customer approval or clarification.',
        'ESTIMATE_PENDING'
      );
    }
    if (booking.activeEstimateStatus === 'rejected' && booking.originalScopeSafe === false) {
      throw new AppError(
        409,
        'Customer declined the required additional repair and this job was marked unsafe to complete under the original scope. Use the unresolved/cancellation flow instead.',
        'ESTIMATE_UNSAFE'
      );
    }
    if (!beforeUrl || !afterUrl) {
      throw new AppError(400, 'Both Before and After photos are required before completing a job.', 'PHOTOS_REQUIRED');
    }
    const isPhotoReusedElsewhere = (url: string) =>
      this.bookings.some(
        (other) =>
          other.id !== booking.id &&
          (other.beforePhotoUrl === url ||
            other.afterPhotoUrl === url ||
            (other.media || []).some((m) => m.photoUrl === url))
      );
    if (isPhotoReusedElsewhere(beforeUrl) || isPhotoReusedElsewhere(afterUrl)) {
      throw new AppError(
        400,
        'Before/After photos from another booking cannot be reused. Please upload fresh photos for this job.',
        'PHOTO_REUSED'
      );
    }
    const ownerAllowId = actor.role === 'customer' ? booking.assignedPartnerId : actor.id;
    for (const photoUrl of [beforeUrl, afterUrl]) {
      if (photoUrl.startsWith('/api/uploads/')) {
        const owner = this.getUploadOwner(photoUrl);
        if (owner !== null && owner !== ownerAllowId && actor.role !== 'admin') {
          throw new AppError(403, 'Forbidden: You can only attach job photos uploaded by your own account.', 'FORBIDDEN_UPLOAD');
        }
      }
    }
  }

  private pushOtpAudit(input: {
    bookingId: number;
    otpId: number | null;
    actorId: number | null;
    actorRole: string;
    eventType: InternalCompletionOtpAudit['eventType'];
    reason: string;
    ipAddress?: string | null;
    metadata?: Record<string, unknown> | null;
    nowIso?: string;
  }) {
    this.completionOtpAudits.unshift({
      id: this.nextId.completionOtpAudit++,
      bookingId: input.bookingId,
      otpId: input.otpId,
      actorId: input.actorId,
      actorRole: input.actorRole,
      eventType: input.eventType,
      reason: input.reason.slice(0, 255),
      ipAddress: input.ipAddress || null,
      metadata: input.metadata || null,
      createdAt: input.nowIso || formatDateISO(),
    });
  }

  private summarizeCompletionOtp(bookingId: number, nowMs: number = Date.now()): BookingCompletionOtpSummary | null {
    const latest = this.completionOtps.find((o) => o.bookingId === bookingId);
    if (!latest) return null;
    if (latest.status === 'active' && nowMs >= Date.parse(latest.expiresAt)) {
      latest.status = 'expired';
      latest.customerOtpEncrypted = null;
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: null,
        actorRole: 'system',
        eventType: 'expired',
        reason: 'Completion OTP expired after configured window.',
        nowIso: new Date(nowMs).toISOString(),
      });
    }
    return {
      status: latest.status,
      deliveryChannel: latest.deliveryChannel,
      expiresAt: latest.expiresAt,
      attemptsUsed: latest.attemptsUsed,
      maxAttempts: latest.maxAttempts,
      requestedAt: latest.requestedAt,
      verifiedAt: latest.verifiedAt,
      lockedUntil: latest.lockedUntil,
    };
  }

  requestBookingCompletionOtp(
    actor: SafeUser,
    bookingId: number,
    opts?: {
      beforePhotoUrl?: string | null;
      afterPhotoUrl?: string | null;
      completionNotes?: string;
      ipAddress?: string | null;
      nowMs?: number;
    }
  ): { booking: BookingRecord; otpSummary: BookingCompletionOtpSummary } {
    const nowMs = opts?.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
    if (actor.role !== 'partner' || booking.assignedPartnerId !== actor.id) {
      throw new AppError(403, 'Forbidden: Only the assigned service provider can request completion OTP.', 'FORBIDDEN');
    }
    if (actor.partnerProfile?.approvalStatus !== 'approved') {
      throw new AppError(403, 'Provider account must be approved first.', 'PARTNER_NOT_APPROVED');
    }
    if (booking.status !== 'In Progress') {
      throw new AppError(
        409,
        `Completion OTP can only be requested while the job is In Progress (current status: ${booking.status}).`,
        'INVALID_BOOKING_STATUS'
      );
    }

    const beforeUrl = opts?.beforePhotoUrl?.trim() || booking.beforePhotoUrl || null;
    const afterUrl = opts?.afterPhotoUrl?.trim() || booking.afterPhotoUrl || null;
    this.validateCompletionPreconditions(actor, booking, beforeUrl, afterUrl);

    const latest = this.completionOtps.find((o) => o.bookingId === bookingId);
    if (latest?.status === 'locked' && latest.lockedUntil && Date.parse(latest.lockedUntil) > nowMs) {
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'blocked',
        reason: 'OTP generation blocked while lockout period is active.',
        ipAddress: opts?.ipAddress,
        nowIso,
      });
      throw new AppError(
        429,
        `Too many failed OTP attempts. Wait until ${new Date(latest.lockedUntil).toLocaleTimeString('en-IN')} before requesting a new code.`,
        'OTP_LOCKED'
      );
    }

    // Persist uploaded completion proof on the booking so customer can inspect before giving OTP
    if (beforeUrl) booking.beforePhotoUrl = beforeUrl;
    if (afterUrl) booking.afterPhotoUrl = afterUrl;
    if (opts?.completionNotes !== undefined) booking.completionNotes = opts.completionNotes;
    booking.updatedAt = nowIso;
    booking.media = booking.media || [];
    if (opts?.beforePhotoUrl?.trim() && !booking.media.some((m) => m.mediaType === 'before' && m.photoUrl === opts.beforePhotoUrl!.trim())) {
      booking.media.push({
        id: this.nextId.media++,
        bookingId: booking.id,
        mediaType: 'before',
        photoUrl: opts.beforePhotoUrl.trim(),
        uploadedBy: actor.id,
        uploadedByName: actor.fullName,
        notes: 'Before work photo',
        uploadedAt: nowIso,
      });
    }
    if (opts?.afterPhotoUrl?.trim() && !booking.media.some((m) => m.mediaType === 'after' && m.photoUrl === opts.afterPhotoUrl!.trim())) {
      booking.media.push({
        id: this.nextId.media++,
        bookingId: booking.id,
        mediaType: 'after',
        photoUrl: opts.afterPhotoUrl.trim(),
        uploadedBy: actor.id,
        uploadedByName: actor.fullName,
        notes: 'After work photo',
        uploadedAt: nowIso,
      });
    }

    const regenerated = Boolean(latest);
    if (latest && latest.status === 'active') {
      latest.status = 'invalidated';
      latest.invalidatedAt = nowIso;
      latest.customerOtpEncrypted = null;
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'invalidated',
        reason: 'Superseded by new completion OTP request.',
        ipAddress: opts?.ipAddress,
        nowIso,
      });
    }

    const rawOtp = generateCompletionOtp();
    const record: InternalCompletionOtp = {
      id: this.nextId.completionOtp++,
      bookingId,
      otpHash: hashCompletionOtp(bookingId, rawOtp),
      customerOtpEncrypted: encryptCustomerOtp(bookingId, rawOtp),
      deliveryChannel: 'in_app',
      status: 'active',
      attemptsUsed: 0,
      maxAttempts: OTP_CONFIG.maxAttempts,
      expiresAt: new Date(nowMs + OTP_CONFIG.ttlMinutes * 60_000).toISOString(),
      lockedUntil: null,
      requestedBy: actor.id,
      verifiedBy: null,
      requestedAt: nowIso,
      verifiedAt: null,
      invalidatedAt: null,
    };
    this.completionOtps.unshift(record);
    const summary = this.summarizeCompletionOtp(bookingId, nowMs)!;
    booking.completionOtp = summary;

    this.pushOtpAudit({
      bookingId,
      otpId: record.id,
      actorId: actor.id,
      actorRole: actor.role,
      eventType: regenerated ? 'regenerated' : 'generated',
      reason: `6-digit in-app completion OTP generated (valid for ${OTP_CONFIG.ttlMinutes} minutes).`,
      ipAddress: opts?.ipAddress,
      nowIso,
    });

    this.pushNotification(
      booking.customerId,
      `Completion Verification for ${booking.bookingCode}`,
      `${actor.fullName} uploaded Before & After photos for ${booking.serviceName}. Inspect the work and view your 6-digit completion OTP in your Bookings tab.`,
      booking.cityId
    );

    return { booking, otpSummary: summary };
  }

  getCustomerCompletionOtp(
    actor: SafeUser,
    bookingId: number,
    opts?: { ipAddress?: string | null; nowMs?: number }
  ): CustomerCompletionOtpPayload {
    const nowMs = opts?.nowMs ?? Date.now();
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
    if (actor.role !== 'customer' || booking.customerId !== actor.id) {
      throw new AppError(403, 'Forbidden: Only the booking customer can view this completion OTP.', 'FORBIDDEN');
    }

    const summary = this.summarizeCompletionOtp(bookingId, nowMs);
    booking.completionOtp = summary;
    const latest = this.completionOtps.find((o) => o.bookingId === bookingId);

    if (!latest || !summary) {
      return {
        bookingId,
        bookingCode: booking.bookingCode,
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

    const otpCode =
      latest.status === 'active'
        ? decryptCustomerOtp(bookingId, latest.customerOtpEncrypted)
        : null;

    if (otpCode) {
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'viewed_by_customer',
        reason: 'Customer viewed active in-app completion OTP.',
        ipAddress: opts?.ipAddress,
        nowIso: new Date(nowMs).toISOString(),
      });
    }

    return {
      bookingId,
      bookingCode: booking.bookingCode,
      status: summary.status,
      deliveryChannel: 'in_app',
      otpCode,
      expiresAt: summary.expiresAt,
      attemptsUsed: summary.attemptsUsed,
      maxAttempts: summary.maxAttempts,
      verifiedAt: summary.verifiedAt,
      lockedUntil: summary.lockedUntil,
      note:
        summary.status === 'active'
          ? 'In-app authenticated verification (SMS delivery is not configured on this server). Share this 6-digit code with your provider or confirm completion only after inspecting work.'
          : summary.status === 'verified'
            ? 'Completion OTP verified and invalidated.'
            : summary.status === 'locked'
              ? 'OTP locked temporarily due to incorrect verification attempts.'
              : 'This OTP is no longer active. Ask your provider to request a fresh verification code.',
    };
  }

  verifyAndCompleteBookingWithOtp(
    actor: SafeUser,
    bookingId: number,
    otpCode: string,
    opts?: {
      completionNotes?: string;
      beforePhotoUrl?: string | null;
      afterPhotoUrl?: string | null;
      ipAddress?: string | null;
      nowMs?: number;
    }
  ): { booking: BookingRecord; otpSummary: BookingCompletionOtpSummary } {
    const nowMs = opts?.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');

    const isAssignedPartner = actor.role === 'partner' && booking.assignedPartnerId === actor.id;
    const isOwningCustomer = actor.role === 'customer' && booking.customerId === actor.id;
    if (!isAssignedPartner && !isOwningCustomer) {
      throw new AppError(403, 'Forbidden: You are not authorized to complete this booking.', 'FORBIDDEN');
    }
    if (isAssignedPartner && actor.partnerProfile?.approvalStatus !== 'approved') {
      throw new AppError(403, 'Provider account must be approved first.', 'PARTNER_NOT_APPROVED');
    }
    if (booking.status === 'Completed') {
      throw new AppError(409, 'Booking is already completed.', 'BOOKING_ALREADY_COMPLETED');
    }
    if (booking.status !== 'In Progress') {
      throw new AppError(
        409,
        `Booking must be In Progress before OTP completion (current status: ${booking.status}).`,
        'INVALID_BOOKING_STATUS'
      );
    }
    if (this.providerEarnings.some((e) => e.bookingId === booking.id)) {
      throw new AppError(409, 'Financial ledger entry already exists for this booking.', 'DUPLICATE_EARNING_BLOCKED');
    }

    const beforeUrl = opts?.beforePhotoUrl?.trim() || booking.beforePhotoUrl || null;
    const afterUrl = opts?.afterPhotoUrl?.trim() || booking.afterPhotoUrl || null;
    this.validateCompletionPreconditions(actor, booking, beforeUrl, afterUrl);

    const latest = this.completionOtps.find((o) => o.bookingId === bookingId);
    if (!latest) {
      this.pushOtpAudit({
        bookingId,
        otpId: null,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'blocked',
        reason: 'Attempted OTP verification without an active completion OTP request.',
        ipAddress: opts?.ipAddress,
        nowIso,
      });
      throw new AppError(400, 'Provider must request a completion verification OTP before completing this job.', 'OTP_NOT_REQUESTED');
    }

    if (latest.status === 'verified' || latest.status === 'invalidated') {
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'blocked',
        reason: `Rejected attempt against already ${latest.status} OTP.`,
        ipAddress: opts?.ipAddress,
        nowIso,
      });
      throw new AppError(409, 'This completion OTP has already been used or invalidated. Request a new code.', 'OTP_ALREADY_USED');
    }

    if (latest.status === 'locked' && latest.lockedUntil && Date.parse(latest.lockedUntil) > nowMs) {
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'blocked',
        reason: 'Rejected verification while OTP is locked.',
        ipAddress: opts?.ipAddress,
        nowIso,
      });
      throw new AppError(429, 'Too many incorrect OTP attempts. Verification is temporarily locked.', 'OTP_LOCKED');
    }

    if (latest.status === 'expired' || nowMs >= Date.parse(latest.expiresAt)) {
      latest.status = 'expired';
      latest.customerOtpEncrypted = null;
      booking.completionOtp = this.summarizeCompletionOtp(bookingId, nowMs);
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'expired',
        reason: 'OTP verification rejected because the code expired.',
        ipAddress: opts?.ipAddress,
        nowIso,
      });
      throw new AppError(410, 'Completion OTP has expired. Ask the provider to request a new code.', 'OTP_EXPIRED');
    }

    const matched = verifyCompletionOtpHash(bookingId, otpCode, latest.otpHash);
    if (!matched) {
      latest.attemptsUsed += 1;
      if (latest.attemptsUsed >= latest.maxAttempts) {
        latest.status = 'locked';
        latest.lockedUntil = new Date(nowMs + OTP_CONFIG.lockMinutes * 60_000).toISOString();
        latest.customerOtpEncrypted = null;
        booking.completionOtp = this.summarizeCompletionOtp(bookingId, nowMs);
        this.pushOtpAudit({
          bookingId,
          otpId: latest.id,
          actorId: actor.id,
          actorRole: actor.role,
          eventType: 'locked',
          reason: `Maximum ${latest.maxAttempts} incorrect OTP attempts reached.`,
          ipAddress: opts?.ipAddress,
          nowIso,
        });
        throw new AppError(
          429,
          `Maximum incorrect OTP attempts (${latest.maxAttempts}) exceeded. Locked for ${OTP_CONFIG.lockMinutes} minutes.`,
          'OTP_LOCKED'
        );
      }
      booking.completionOtp = this.summarizeCompletionOtp(bookingId, nowMs);
      const remaining = latest.maxAttempts - latest.attemptsUsed;
      this.pushOtpAudit({
        bookingId,
        otpId: latest.id,
        actorId: actor.id,
        actorRole: actor.role,
        eventType: 'verify_failed',
        reason: `Incorrect OTP entered (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`,
        ipAddress: opts?.ipAddress,
        nowIso,
      });
      throw new AppError(
        400,
        `Incorrect completion OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
        'OTP_INVALID'
      );
    }

    // Success: mark OTP verified & scrub encrypted display copy immediately so it cannot be reused
    latest.status = 'verified';
    latest.verifiedAt = nowIso;
    latest.verifiedBy = actor.id;
    latest.customerOtpEncrypted = null;
    const summary = this.summarizeCompletionOtp(bookingId, nowMs)!;
    booking.completionOtp = summary;

    this.pushOtpAudit({
      bookingId,
      otpId: latest.id,
      actorId: actor.id,
      actorRole: actor.role,
      eventType: 'verify_success',
      reason: `Completion OTP verified by ${actor.role}.`,
      ipAddress: opts?.ipAddress,
      nowIso,
    });

    // Delegate final status + single ledger transition via the assigned partner identity if customer verified
    const assignedPartnerUser = isOwningCustomer
      ? this.users.find((u) => u.id === booking.assignedPartnerId)
      : undefined;
    const completionActor: SafeUser = assignedPartnerUser
      ? this.toSafeUser(assignedPartnerUser)
      : actor;

    const note = isOwningCustomer
      ? `Job completed with customer-confirmed in-app OTP verification`
      : `Job completed with verified customer completion OTP`;

    const updatedBooking = this.updateBookingStatus(completionActor, bookingId, 'Completed', note, {
      completionNotes: opts?.completionNotes ?? booking.completionNotes,
      beforePhotoUrl: beforeUrl,
      afterPhotoUrl: afterUrl,
    });
    updatedBooking.completionOtp = summary;
    return { booking: updatedBooking, otpSummary: summary };
  }

  getCompletionOtpAuditTrail(actor: SafeUser, bookingId: number): CompletionOtpAuditEntry[] {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
    const allowed =
      actor.role === 'admin' ||
      (actor.role === 'city_admin' && booking.cityId === actor.cityAdminProfile?.cityId) ||
      (actor.role === 'partner' && booking.assignedPartnerId === actor.id) ||
      (actor.role === 'customer' && booking.customerId === actor.id);
    if (!allowed) {
      throw new AppError(403, 'Forbidden: You do not have access to this completion audit trail.', 'FORBIDDEN');
    }
    return this.completionOtpAudits
      .filter((a) => a.bookingId === bookingId)
      .map(({ ipAddress: _ip, metadata: _meta, ...entry }) => entry);
  }

  rejectPartnerJob(partner: SafeUser, bookingId: number, reason: string): BookingRecord {
    const booking = this.bookings.find((b) => b.id === bookingId && b.assignedPartnerId === partner.id);
    if (!booking) throw new Error('Assigned booking not found.');
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new Error(`Cannot reject a ${booking.status} booking.`);
    }
    const prev = booking.status;
    booking.assignedPartnerId = null;
    booking.assignedPartnerName = null;
    booking.status = 'Rejected';
    booking.updatedAt = formatDateISO();
    if (booking.assignments?.length) {
      const latest = booking.assignments[booking.assignments.length - 1];
      if (latest && latest.partnerId === partner.id) {
        latest.assignmentStatus = 'rejected';
        latest.rejectionReason = reason || 'Unavailable';
        latest.respondedAt = booking.updatedAt;
      }
    }
    booking.history.push({
      id: this.nextId.history++,
      bookingId: booking.id,
      fromStatus: prev,
      toStatus: 'Rejected',
      changedByName: partner.fullName,
      changedByRole: 'partner',
      note: `Rejected by provider: ${reason || 'Unavailable'}`,
      changedAt: booking.updatedAt,
    });
    this.pushNotification(
      booking.customerId,
      `Booking ${booking.bookingCode} Re-assigning`,
      `The assigned provider declined due to schedule. Our local team is assigning another verified provider.`,
      booking.cityId
    );
    return booking;
  }

  // ---------- Subscriptions, Invoices & Payments (Preserved) ----------
  createSubscription(
    customer: SafeUser,
    input: { propertyId: number; planId: number; paymentMethod: PaymentMethod; paymentReference: string }
  ): SubscriptionRecord {
    const prop = this.properties.find((p) => p.id === input.propertyId && p.customerId === customer.id);
    if (!prop) throw new Error('Property not found.');
    const plan = this.plans.find((p) => p.id === input.planId && p.isActive);
    if (!plan) throw new Error('Plan not found.');
    const id = this.nextId.subscription++;
    const start = formatDateOnly();
    const nextDueDateObj = new Date();
    nextDueDateObj.setMonth(nextDueDateObj.getMonth() + 1);
    const sub: SubscriptionRecord = {
      id,
      customerId: customer.id,
      customerName: customer.fullName,
      propertyId: prop.id,
      propertyLabel: prop.label,
      cityId: prop.cityId,
      cityName: prop.city,
      planId: plan.id,
      planName: plan.name,
      monthlyFee: plan.defaultMonthlyPrice,
      billingCycleStart: start,
      nextDueDate: formatDateOnly(nextDueDateObj),
      status: 'Pending Payment',
      paymentMethod: input.paymentMethod,
      paymentReference: input.paymentReference,
      createdAt: formatDateISO(),
    };
    this.subscriptions.unshift(sub);

    const invId = this.nextId.invoice++;
    const invoice: InvoiceRecord = {
      id: invId,
      invoiceNumber: `INV-2026-${String(invId).padStart(4, '0')}`,
      customerId: customer.id,
      customerName: customer.fullName,
      bookingId: null,
      subscriptionId: id,
      cityId: prop.cityId,
      cityName: prop.city,
      description: `${plan.name} Monthly Plan — ${prop.label} (${prop.city})`,
      subtotal: plan.defaultMonthlyPrice,
      taxAmount: 0,
      totalAmount: plan.defaultMonthlyPrice,
      status: input.paymentReference ? 'Verification Pending' : 'Unpaid',
      dueDate: start,
      paidAt: null,
      createdAt: formatDateISO(),
      payments: [],
    };
    if (input.paymentReference) {
      invoice.payments.push({
        id: this.nextId.payment++,
        invoiceId: invId,
        customerId: customer.id,
        amount: plan.defaultMonthlyPrice,
        method: input.paymentMethod,
        utrOrReference: input.paymentReference,
        verificationStatus: 'Pending Verification',
        verifiedByName: null,
        verifiedAt: null,
        notes: 'Submitted during subscription checkout',
        createdAt: formatDateISO(),
      });
    }
    this.invoices.unshift(invoice);
    this.pushNotification(
      customer.id,
      `${plan.name} Requested`,
      `Your subscription for ${prop.label} will activate once payment is verified by GharBondhu.`,
      prop.cityId
    );
    return sub;
  }

  submitPayment(
    customer: SafeUser,
    invoiceId: number,
    method: PaymentMethod,
    utrOrReference: string,
    notes: string
  ): InvoiceRecord {
    const inv = this.invoices.find((i) => i.id === invoiceId && i.customerId === customer.id);
    if (!inv) throw new Error('Invoice not found.');
    if (inv.status === 'Paid') throw new Error('Invoice is already paid.');
    inv.payments.push({
      id: this.nextId.payment++,
      invoiceId: inv.id,
      customerId: customer.id,
      amount: inv.totalAmount,
      method,
      utrOrReference,
      verificationStatus: 'Pending Verification',
      verifiedByName: null,
      verifiedAt: null,
      notes,
      createdAt: formatDateISO(),
    });
    inv.status = 'Verification Pending';
    this.pushNotification(
      customer.id,
      `Payment Submitted (${inv.invoiceNumber})`,
      `Your ${method === 'upi_manual' ? 'UPI reference' : 'cash request'} is pending verification.`,
      inv.cityId
    );
    return inv;
  }

  verifyPayment(admin: SafeUser, invoiceId: number, paymentId: number, approve: boolean, notes: string): InvoiceRecord {
    const inv = this.invoices.find((i) => i.id === invoiceId);
    if (!inv) throw new Error('Invoice not found.');
    if (admin.role === 'city_admin' && inv.cityId !== admin.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Invoice belongs to another city.');
    }
    const pay = inv.payments.find((p) => p.id === paymentId);
    if (!pay) throw new Error('Payment record not found.');
    if (pay.verificationStatus === 'Verified') {
      throw new Error('This payment has already been verified and cannot be verified or reversed again here.');
    }
    if (pay.verificationStatus === 'Rejected') {
      throw new Error('This payment has already been rejected. Please submit a new payment record.');
    }
    if (inv.status === 'Paid') {
      throw new Error('This invoice is already paid and cannot be modified without an audited reversal.');
    }
    pay.verificationStatus = approve ? 'Verified' : 'Rejected';
    pay.verifiedByName = admin.fullName;
    pay.verifiedAt = formatDateISO();
    if (notes) pay.notes = notes;
    if (approve) {
      inv.status = 'Paid';
      inv.paidAt = pay.verifiedAt;
      if (inv.subscriptionId) {
        const sub = this.subscriptions.find((s) => s.id === inv.subscriptionId);
        if (sub) sub.status = 'Active';
      }
      if (inv.bookingId) {
        const earning = this.providerEarnings.find((e) => e.bookingId === inv.bookingId);
        if (earning) {
          if (earning.customerPaymentMode && earning.customerPaymentMode !== 'unsettled') {
            throw new Error('Booking earning payment mode is already settled and cannot be overwritten.');
          }
          if (pay.method === 'upi_manual') {
            earning.customerPaymentMode = 'upi_platform';
            earning.platformFeeStatus = 'collected';
            earning.platformFeeSettledAt = pay.verifiedAt;
            this.accrueManagerCommissionIfEligible(earning.id);
          } else if (pay.method === 'cash') {
            if (earning.paymentStatus === 'Paid' || (earning.settledAmount ?? 0) > 0) {
              throw new Error('Cannot mark booking as cash-collected after provider payout settlement has already begun.');
            }
            earning.customerPaymentMode = 'cash_provider';
            earning.platformFeeStatus = 'unsettled';
            earning.paymentStatus = 'Paid';
            earning.settledAmount = earning.providerEarning;
            const legacyComm = this.commissions.find((c) => c.bookingId === earning.bookingId);
            if (legacyComm) {
              legacyComm.payoutStatus = 'Paid';
              legacyComm.paidAt = pay.verifiedAt;
            }
            const hasLiability = this.cashLiabilities.some((l) => l.earningId === earning.id);
            if (!hasLiability && earning.platformCommission > 0) {
              this.cashLiabilities.unshift({
                id: this.nextId.cashLiability++,
                bookingId: earning.bookingId,
                bookingCode: earning.bookingCode,
                serviceName: earning.serviceName,
                earningId: earning.id,
                providerId: earning.providerId,
                providerName: earning.providerName,
                cityId: earning.cityId,
                cityName: earning.cityName,
                grossCashReceived: earning.grossAmount,
                platformCommissionDue: earning.platformCommission,
                amountCollected: 0,
                remainingDue: earning.platformCommission,
                status: 'outstanding',
                lastCollectionId: null,
                createdAt: pay.verifiedAt,
              });
            }
          }
        }
      }
      this.pushNotification(
        inv.customerId,
        `Payment Verified: ${inv.invoiceNumber}`,
        `₹${inv.totalAmount} received and verified. Thank you for choosing GharBondhu.`,
        inv.cityId
      );
    } else {
      inv.status = 'Unpaid';
      this.pushNotification(
        inv.customerId,
        `Payment Rejected: ${inv.invoiceNumber}`,
        notes || 'Please re-check your UPI reference or contact WhatsApp support.',
        inv.cityId
      );
    }
    this.addLog(
      admin.id,
      admin.fullName,
      approve ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED',
      'invoice',
      inv.id,
      `${inv.invoiceNumber} — ₹${inv.totalAmount}`
    );
    return inv;
  }

  // ---------- Inspections (Preserved) ----------
  createInspectionReport(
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
  ): InspectionReportRecord {
    const property = this.properties.find((p) => p.id === input.propertyId);
    if (!property) throw new Error('Property not found.');
    if (actor.role === 'partner') {
      const assigned = input.bookingId
        ? this.bookings.some((b) => b.id === input.bookingId && b.propertyId === property.id && b.assignedPartnerId === actor.id)
        : this.bookings.some((b) => b.propertyId === property.id && b.assignedPartnerId === actor.id);
      if (!assigned) throw new Error('Forbidden');
    }
    const id = this.nextId.inspection++;
    const now = formatDateISO();
    const report: InspectionReportRecord = {
      id,
      bookingId: input.bookingId,
      propertyId: property.id,
      propertyLabel: property.label,
      propertyLocality: property.locality,
      cityName: property.city,
      customerId: property.customerId,
      customerName: property.customerName || 'Customer',
      inspectorId: actor.id,
      inspectorName: actor.fullName,
      inspectionDate: input.inspectionDate,
      overallCondition: input.overallCondition,
      doorsWindowsStatus: input.doorsWindowsStatus,
      electricalIssues: input.electricalIssues,
      plumbingIssues: input.plumbingIssues,
      waterLeakageStatus: input.waterLeakageStatus,
      cleanlinessStatus: input.cleanlinessStatus,
      generalObservations: input.generalObservations,
      inspectorNotes: input.inspectorNotes,
      photos: input.photos.map((p) => ({
        id: this.nextId.photo++,
        reportId: id,
        photoUrl: p.photoUrl,
        caption: p.caption,
        createdAt: now,
      })),
      createdAt: now,
    };
    this.inspections.unshift(report);
    this.pushNotification(
      property.customerId,
      'New Inspection Report Available',
      `${actor.fullName} uploaded a ${input.overallCondition.toLowerCase()} condition report for ${property.label}.`,
      property.cityId
    );
    if (actor.role === 'admin' || actor.role === 'city_admin') {
      this.addLog(actor.id, actor.fullName, 'INSPECTION_CREATED', 'inspection_report', id, `${property.label} (${input.overallCondition})`);
    }
    return report;
  }

  // ---------- Services, Plans, Legacy Triage & Complaints ----------
  upsertService(admin: SafeUser, id: number | null, data: Omit<ServiceRecord, 'id'>): ServiceRecord {
    if (admin.role !== 'admin') throw new Error('Only Super Admin can edit the master service catalog.');
    if (id) {
      const idx = this.services.findIndex((s) => s.id === id);
      if (idx === -1) throw new Error('Service not found.');
      this.services[idx] = { ...this.services[idx], ...data, id };
      this.addLog(admin.id, admin.fullName, 'SERVICE_UPDATED', 'service', id, `${data.name} (₹${data.basePrice})`);
      return this.services[idx];
    }
    const newId = this.nextId.service++;
    const rec: ServiceRecord = { id: newId, ...data };
    this.services.push(rec);
    for (const city of this.cities) {
      const key = this.svcKey(city.id, newId);
      this.cityServices.set(key, true);
      this.cityServicePricing.set(key, { startingPrice: data.basePrice, pricingType: data.pricingType });
    }
    this.addLog(admin.id, admin.fullName, 'SERVICE_CREATED', 'service', newId, `${data.name} (₹${data.basePrice})`);
    return rec;
  }

  disableService(admin: SafeUser, id: number): boolean {
    if (admin.role !== 'admin') throw new Error('Only Super Admin can disable master services.');
    const svc = this.services.find((s) => s.id === id);
    if (!svc) return false;
    svc.isActive = false;
    this.addLog(admin.id, admin.fullName, 'SERVICE_DISABLED', 'service', id, `Disabled ${svc.name}`);
    return true;
  }

  updatePlan(admin: SafeUser, id: number, data: Partial<SubscriptionPlanRecord>): SubscriptionPlanRecord {
    if (admin.role !== 'admin') throw new Error('Only Super Admin can modify subscription plans.');
    const plan = this.plans.find((p) => p.id === id);
    if (!plan) throw new Error('Plan not found.');
    Object.assign(plan, data);
    this.addLog(admin.id, admin.fullName, 'PLAN_UPDATED', 'subscription_plan', id, `${plan.name} set to ₹${plan.defaultMonthlyPrice}/mo`);
    return plan;
  }

  updateSubscriptionStatus(admin: SafeUser, id: number, status: SubscriptionStatus): SubscriptionRecord {
    const sub = this.subscriptions.find((s) => s.id === id);
    if (!sub) throw new Error('Subscription not found.');
    if (admin.role === 'city_admin' && sub.cityId !== admin.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Subscription belongs to another city.');
    }
    sub.status = status;
    this.pushNotification(sub.customerId, `Subscription ${status}`, `${sub.planName} for ${sub.propertyLabel} is now ${status}.`, sub.cityId);
    this.addLog(admin.id, admin.fullName, 'SUBSCRIPTION_UPDATED', 'subscription', id, `${sub.planName} → ${status}`);
    return sub;
  }

  markCommissionPaid(admin: SafeUser, id: number): PartnerCommissionRecord {
    if (admin.role !== 'admin') {
      throw new Error('Forbidden: Only Super Admin can mark legacy commissions paid.');
    }
    const comm = this.commissions.find((c) => c.id === id);
    if (!comm) throw new Error('Commission record not found.');
    if (comm.payoutStatus === 'Paid') {
      throw new Error('This commission record is already marked Paid.');
    }
    comm.payoutStatus = 'Paid';
    comm.paidAt = formatDateISO();
    this.pushNotification(comm.partnerId, 'Payout Released', `₹${comm.partnerPayout} for ${comm.bookingCode} has been marked Paid.`, comm.cityId);
    this.addLog(admin.id, admin.fullName, 'COMMISSION_PAID', 'partner_commission', id, `${comm.partnerName} ₹${comm.partnerPayout}`);
    return comm;
  }

  createComplaint(customer: SafeUser, input: { bookingId: number | null; subject: string; description: string }): ComplaintRecord {
    const booking = input.bookingId ? this.bookings.find((b) => b.id === input.bookingId && b.customerId === customer.id) : null;
    const rec: ComplaintRecord = {
      id: this.nextId.complaint++,
      customerId: customer.id,
      customerName: customer.fullName,
      bookingId: booking ? booking.id : null,
      bookingCode: booking ? booking.bookingCode : null,
      cityId: booking?.cityId ?? null,
      cityName: booking?.cityName ?? null,
      subject: input.subject,
      description: input.description,
      status: 'Open',
      adminResponse: '',
      resolvedAt: null,
      createdAt: formatDateISO(),
    };
    this.complaints.unshift(rec);
    return rec;
  }

  resolveComplaint(admin: SafeUser, id: number, status: ComplaintStatus, adminResponse: string): ComplaintRecord {
    const comp = this.complaints.find((c) => c.id === id);
    if (!comp) throw new Error('Complaint not found.');
    if (admin.role === 'city_admin' && comp.cityId !== admin.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Complaint belongs to another city.');
    }
    comp.status = status;
    comp.adminResponse = adminResponse;
    if (status === 'Resolved' || status === 'Closed') comp.resolvedAt = formatDateISO();
    this.pushNotification(comp.customerId, `Ticket ${status}: ${comp.subject}`, adminResponse || `Your support request is now ${status}.`, comp.cityId);
    this.addLog(admin.id, admin.fullName, 'COMPLAINT_UPDATED', 'complaint', id, `${comp.subject} → ${status}`);
    return comp;
  }

  assignLegacyLocation(
    superAdmin: SafeUser,
    entityType: 'property' | 'booking' | 'partner',
    entityId: number,
    cityId: number,
    serviceAreaId: number | null
  ) {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can update legacy location assignments.');
    const city = this.cities.find((c) => c.id === cityId);
    if (!city) throw new Error('City not found.');
    const area = serviceAreaId ? city.areas.find((a) => a.id === serviceAreaId) : null;

    if (entityType === 'property') {
      const p = this.properties.find((x) => x.id === entityId);
      if (!p) throw new Error('Property not found.');
      p.city = city.name;
      p.cityId = city.id;
      p.serviceAreaId = area?.id ?? null;
      p.serviceAreaName = area?.name ?? null;
      p.needsLocationReview = !area;
    } else if (entityType === 'booking') {
      const b = this.bookings.find((x) => x.id === entityId);
      if (!b) throw new Error('Booking not found.');
      b.cityId = city.id;
      b.cityName = city.name;
      b.serviceAreaId = area?.id ?? null;
      b.serviceAreaName = area?.name ?? null;
      b.needsLocationReview = !area;
    } else {
      const u = this.users.find((x) => x.id === entityId && x.role === 'partner');
      if (!u?.partnerProfile) throw new Error('Provider not found.');
      u.partnerProfile.cityId = city.id;
      u.partnerProfile.cityName = city.name;
      u.partnerProfile.needsLocationReview = false;
    }
    this.addLog(superAdmin.id, superAdmin.fullName, 'LEGACY_LOCATION_ASSIGNED', entityType, entityId, `Assigned to ${city.name}${area ? ` / ${area.name}` : ''}`);
  }

  // ---------- Reports & City-Wise Analytics ----------
  getCityRevenueSummaries(scopedCityId?: number | null): CityRevenueSummary[] {
    const targetCities = scopedCityId ? this.cities.filter((c) => c.id === scopedCityId) : this.cities;
    return targetCities.map((city) => {
      const cityBookings = this.bookings.filter((b) => b.cityId === city.id);
      const cityEarnings = this.providerEarnings.filter((e) => e.cityId === city.id);
      const customerIds = new Set(cityBookings.map((b) => b.customerId));
      this.properties.filter((p) => p.cityId === city.id).forEach((p) => customerIds.add(p.customerId));
      return {
        cityId: city.id,
        cityName: city.name,
        bookingsCount: cityBookings.length,
        completedBookings: cityBookings.filter((b) => b.status === 'Completed').length,
        grossRevenue: this.invoices.filter((i) => i.cityId === city.id && i.status === 'Paid').reduce((s, i) => s + i.totalAmount, 0),
        platformCommission: cityEarnings.reduce((s, e) => s + e.platformCommission, 0),
        providerEarnings: cityEarnings.reduce((s, e) => s + e.providerEarning, 0),
        activeProviders: this.users.filter((u) => u.role === 'partner' && u.partnerProfile?.approvalStatus === 'approved' && u.partnerProfile.cityId === city.id).length,
        activeCustomers: customerIds.size,
      };
    });
  }

  getOverviewStats(scopedCityId?: number | null): AdminOverviewStats {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const bookings = scopedCityId ? this.bookings.filter((b) => b.cityId === scopedCityId) : this.bookings;
    const properties = scopedCityId ? this.properties.filter((p) => p.cityId === scopedCityId) : this.properties;
    const subs = scopedCityId ? this.subscriptions.filter((s) => s.cityId === scopedCityId) : this.subscriptions;
    const invoices = scopedCityId ? this.invoices.filter((i) => i.cityId === scopedCityId) : this.invoices;
    const partners = scopedCityId
      ? this.users.filter((u) => u.role === 'partner' && u.partnerProfile?.cityId === scopedCityId)
      : this.users.filter((u) => u.role === 'partner');
    const complaints = scopedCityId ? this.complaints.filter((c) => c.cityId === scopedCityId) : this.complaints;
    const earnings = scopedCityId ? this.providerEarnings.filter((e) => e.cityId === scopedCityId) : this.providerEarnings;
    const areaRequests = scopedCityId ? this.serviceAreaRequests.filter((r) => r.cityId === scopedCityId) : this.serviceAreaRequests;
    const reviews = scopedCityId ? this.adminReviews.filter((r) => r.cityId === scopedCityId) : this.adminReviews;
    const payoutReqs = scopedCityId ? this.providerPayoutRequests.filter((r) => r.cityId === scopedCityId) : this.providerPayoutRequests;
    const cashLiabs = scopedCityId ? this.cashLiabilities.filter((l) => l.cityId === scopedCityId) : this.cashLiabilities;

    return {
      totalCustomers: scopedCityId
        ? new Set(properties.map((p) => p.customerId).concat(bookings.map((b) => b.customerId))).size
        : this.users.filter((u) => u.role === 'customer').length,
      totalProperties: properties.length,
      totalBookings: bookings.length,
      pendingBookings: bookings.filter((b) => b.status === 'Pending' || b.status === 'Confirmed' || b.status === 'Rejected').length,
      activeSubscriptions: subs.filter((s) => s.status === 'Active').length,
      monthlyRevenue: invoices
        .filter((i) => i.status === 'Paid' && (i.paidAt || i.createdAt).startsWith(currentMonth))
        .reduce((acc, i) => acc + i.totalAmount, 0),
      totalPlatformCommission: roundCurrency(earnings.reduce((acc, e) => acc + e.platformCommission, 0)),
      pendingPartnerApprovals: partners.filter((u) => u.partnerProfile?.approvalStatus === 'pending').length,
      openComplaints: complaints.filter((c) => c.status === 'Open' || c.status === 'In Review').length,
      pendingPayments: invoices.filter((i) => i.status === 'Verification Pending').length,
      activeCities: scopedCityId ? 1 : this.cities.filter((c) => c.isActive).length,
      totalProviders: partners.length,
      openAreaRequests: areaRequests.filter((r) => r.status === 'Open').length,
      legacyReviewCount:
        this.properties.filter((p) => p.needsLocationReview).length +
        this.bookings.filter((b) => b.needsLocationReview).length +
        this.users.filter((u) => u.role === 'partner' && u.partnerProfile?.needsLocationReview).length,
      pendingReviews: reviews.filter((r) => r.moderationStatus === 'pending').length,
      pendingPayoutRequests: payoutReqs.filter((r) => r.status === 'Pending' || r.status === 'Approved' || r.status === 'Processing').length,
      outstandingCashCollection: roundCurrency(cashLiabs.filter((l) => l.status !== 'settled').reduce((s, l) => s + l.remainingDue, 0)),
    };
  }

  // ---------- Phase 2: Booking Detail & Super Admin Corrections ----------
  getBookingDetail(actor: SafeUser, bookingId: number): BookingRecord {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (actor.role === 'city_admin' && booking.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Booking belongs to another city.');
    }
    if (actor.role === 'customer' && booking.customerId !== actor.id) {
      throw new Error('Forbidden');
    }
    if (actor.role === 'partner' && booking.assignedPartnerId !== actor.id) {
      throw new Error('Forbidden');
    }
    return {
      ...booking,
      assignments: booking.assignments || [],
      media: booking.media || [],
      corrections: booking.corrections || [],
    };
  }

  correctCompletedBooking(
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
  ): BookingRecord {
    if (superAdmin.role !== 'admin') {
      throw new Error('Forbidden: Only Super Admin can perform exceptional booking corrections.');
    }
    const reason = input.reason.trim();
    if (reason.length < 5) {
      throw new Error('A clear correction reason (minimum 5 characters) is mandatory.');
    }
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');

    const earning = this.providerEarnings.find((e) => e.bookingId === booking.id);
    const hasSettledFinancials =
      (earning && ((earning.settledAmount ?? 0) > 0 || earning.paymentStatus === 'Paid' || earning.commissionStatus === 'Settled')) ||
      this.cashLiabilities.some((l) => l.bookingId === booking.id && l.amountCollected > 0) ||
      this.managerLedger.some((m) => m.bookingId === booking.id && m.settledAmount > 0);

    const prevSnapshot: Record<string, unknown> = {
      status: booking.status,
      quotedAmount: booking.quotedAmount,
      completionNotes: booking.completionNotes,
      preferredDate: booking.preferredDate,
      preferredSlot: booking.preferredSlot,
    };

    const now = formatDateISO();

    if (input.correctionType === 'status_reopen') {
      if (hasSettledFinancials) {
        throw new Error('Cannot reopen a booking that already has settled payouts, collected cash liabilities, or settled manager commissions.');
      }
      const targetStatus: BookingStatus = input.newStatus && input.newStatus !== 'Completed' ? input.newStatus : 'In Progress';
      const prevStatus = booking.status;
      booking.status = targetStatus;
      booking.updatedAt = now;
      if (earning) {
        this.providerEarnings = this.providerEarnings.filter((e) => e.id !== earning.id);
        this.commissions = this.commissions.filter((c) => c.bookingId !== booking.id);
        this.cashLiabilities = this.cashLiabilities.filter((l) => l.bookingId !== booking.id);
        this.managerLedger = this.managerLedger.filter((m) => m.bookingId !== booking.id);
      }
      booking.history.push({
        id: this.nextId.history++,
        bookingId: booking.id,
        fromStatus: prevStatus,
        toStatus: targetStatus,
        changedByName: superAdmin.fullName,
        changedByRole: 'admin',
        note: `Super Admin Reopen: ${reason}`,
        changedAt: now,
      });
    } else if (input.correctionType === 'amount_adjustment') {
      if (typeof input.quotedAmount !== 'number' || input.quotedAmount < 0) {
        throw new Error('Valid non-negative quoted amount is required.');
      }
      if (hasSettledFinancials) {
        throw new Error('Cannot adjust booking amount after payouts or collections have been settled.');
      }
      const nextAmt = roundCurrency(input.quotedAmount);
      booking.quotedAmount = nextAmt;
      booking.updatedAt = now;
      const inv = this.invoices.find((i) => i.bookingId === booking.id && i.status !== 'Paid');
      if (inv) {
        inv.subtotal = nextAmt;
        inv.totalAmount = nextAmt;
      }
      if (earning) {
        earning.grossAmount = nextAmt;
        earning.platformCommission = roundCurrency((nextAmt * earning.platformPercent) / 100);
        earning.providerEarning = roundCurrency(nextAmt - earning.platformCommission);
        const comm = this.commissions.find((c) => c.bookingId === booking.id);
        if (comm) {
          comm.grossAmount = nextAmt;
          comm.platformFee = earning.platformCommission;
          comm.partnerPayout = earning.providerEarning;
        }
        const liab = this.cashLiabilities.find((l) => l.bookingId === booking.id);
        if (liab) {
          liab.grossCashReceived = nextAmt;
          liab.platformCommissionDue = earning.platformCommission;
          liab.remainingDue = roundCurrency(Math.max(0, earning.platformCommission - liab.amountCollected));
        }
        const mgrEntry = this.managerLedger.find((m) => m.bookingId === booking.id && m.settledAmount === 0);
        if (mgrEntry) {
          prevSnapshot.managerCommissionBase = mgrEntry.platformCommissionBase;
          prevSnapshot.managerCommission = mgrEntry.managerCommission;
          mgrEntry.platformCommissionBase = earning.platformCommission;
          mgrEntry.managerCommission = roundCurrency((earning.platformCommission * mgrEntry.managerPercent) / 100);
          mgrEntry.remainingPayable = mgrEntry.managerCommission;
        }
      }
    } else if (input.correctionType === 'notes_correction') {
      if (input.completionNotes !== undefined) booking.completionNotes = input.completionNotes;
      booking.updatedAt = now;
    } else if (input.correctionType === 'metadata_correction') {
      if (input.preferredDate) booking.preferredDate = input.preferredDate;
      if (input.preferredSlot) booking.preferredSlot = input.preferredSlot;
      if (input.completionNotes !== undefined) booking.completionNotes = input.completionNotes;
      booking.updatedAt = now;
    }

    const updatedMgr = this.managerLedger.find((m) => m.bookingId === booking.id);
    const newSnapshot: Record<string, unknown> = {
      status: booking.status,
      quotedAmount: booking.quotedAmount,
      completionNotes: booking.completionNotes,
      preferredDate: booking.preferredDate,
      preferredSlot: booking.preferredSlot,
      ...(updatedMgr ? { managerCommissionBase: updatedMgr.platformCommissionBase, managerCommission: updatedMgr.managerCommission } : {}),
    };

    booking.corrections = booking.corrections || [];
    const corr: BookingCorrectionEntry = {
      id: this.nextId.correction++,
      bookingId: booking.id,
      adminId: superAdmin.id,
      adminName: superAdmin.fullName,
      correctionType: input.correctionType,
      previousSnapshot: prevSnapshot,
      newSnapshot,
      reason,
      createdAt: now,
    };
    booking.corrections.unshift(corr);

    this.addLog(
      superAdmin.id,
      superAdmin.fullName,
      'BOOKING_CORRECTION_APPLIED',
      'booking',
      booking.id,
      `${booking.bookingCode} (${input.correctionType}): ${reason}`
    );
    return booking;
  }

  // ---------- Phase 4: Provider Full Profile ----------
  getProviderProfileDetail(actor: SafeUser, partnerId: number): ProviderFullProfileDetail {
    const u = this.users.find((x) => x.id === partnerId && x.role === 'partner');
    if (!u || !u.partnerProfile) throw new Error('Service provider not found.');
    if (actor.role === 'city_admin' && u.partnerProfile.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Provider belongs to another city.');
    }

    const safeProvider = this.toSafeUser(u);
    const resolved = resolveCommissionRule(this.commissionRules, {
      providerId: u.id,
      cityId: u.partnerProfile.cityId,
      category: null,
    });
    if (safeProvider.partnerProfile) {
      safeProvider.partnerProfile.effectiveCommission = resolved;
    }

    const jobs = this.bookings.filter((b) => b.assignedPartnerId === partnerId);
    const jobIds = new Set(jobs.map((b) => b.id));
    const reviews = this.adminReviews.filter((r) => r.partnerId === partnerId);
    const complaints = this.complaints.filter((c) => c.bookingId !== null && jobIds.has(c.bookingId));
    const earnings = this.providerEarnings.filter((e) => e.providerId === partnerId);
    const cashLiabilities = this.cashLiabilities.filter((l) => l.providerId === partnerId);
    const cashCollections = this.cashCollections.filter((c) => c.providerId === partnerId);
    const payoutRequests = this.providerPayoutRequests.filter((r) => r.providerId === partnerId);
    const payouts = this.providerPayouts.filter((p) => p.providerId === partnerId);
    const approvalHistory = this.providerApprovalHistory.filter((h) => h.providerId === partnerId);
    const activityLogs = this.logs.filter((l) => (l.entityType === 'partner' && l.entityId === partnerId) || (l.entityType === 'provider_payout' && payouts.some((p) => p.id === l.entityId)));

    return {
      provider: safeProvider,
      financialSummary: this.computeProviderFinancialSummary(partnerId),
      approvalHistory,
      jobs,
      reviews,
      complaints,
      earnings,
      cashLiabilities,
      cashCollections,
      payoutRequests,
      payouts,
      activityLogs,
    };
  }

  // ---------- Phase 5: Reviews Moderation ----------
  private recalculateProviderRating(partnerId: number | null) {
    if (!partnerId) return;
    const partner = this.users.find((u) => u.id === partnerId && u.role === 'partner');
    if (!partner?.partnerProfile) return;
    const approved = this.adminReviews.filter((r) => r.partnerId === partnerId && r.moderationStatus === 'approved');
    if (approved.length === 0) {
      partner.partnerProfile.ratingAvg = 0;
      partner.partnerProfile.ratingCount = 0;
      return;
    }
    const avg = approved.reduce((sum, r) => sum + r.rating, 0) / approved.length;
    partner.partnerProfile.ratingAvg = Math.round(avg * 10) / 10;
    partner.partnerProfile.ratingCount = approved.length;
  }

  addReview(customer: SafeUser, bookingId: number, rating: number, comment: string): AdminReviewRecord {
    const booking = this.bookings.find((b) => b.id === bookingId && b.customerId === customer.id);
    if (!booking) throw new Error('Booking not found.');
    if (booking.status !== 'Completed') throw new Error('You can review a service only after it is completed.');
    if (booking.review || this.adminReviews.some((r) => r.bookingId === bookingId)) {
      throw new Error('Review already submitted for this booking.');
    }
    const now = formatDateISO();
    const rec: AdminReviewRecord = {
      id: this.nextId.review++,
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      serviceId: booking.serviceId,
      serviceName: booking.serviceName,
      cityId: booking.cityId,
      cityName: booking.cityName,
      customerId: customer.id,
      customerName: customer.fullName,
      partnerId: booking.assignedPartnerId,
      providerName: booking.assignedPartnerName || 'Provider',
      rating,
      comment: comment.trim(),
      moderationStatus: 'pending',
      adminRemarks: '',
      moderatedByName: null,
      moderatedAt: null,
      createdAt: now,
      history: [],
    };
    this.adminReviews.unshift(rec);
    booking.review = {
      rating,
      comment: comment.trim(),
      moderationStatus: 'pending',
      createdAt: now,
    };
    return rec;
  }

  listPartnerReviews(partnerId: number) {
    return this.adminReviews
      .filter((r) => r.partnerId === partnerId && r.moderationStatus === 'approved')
      .map((r) => ({
        bookingCode: r.bookingCode,
        serviceName: r.serviceName,
        customerName: r.customerName,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
      }));
  }

  listReviewsForAdmin(scopedCityId?: number | null): AdminReviewRecord[] {
    return this.adminReviews.filter((r) => (!scopedCityId ? true : r.cityId === scopedCityId));
  }

  moderateReview(
    actor: SafeUser,
    reviewId: number,
    action: 'approve' | 'hide' | 'reject',
    remarks: string
  ): AdminReviewRecord {
    const rev = this.adminReviews.find((r) => r.id === reviewId);
    if (!rev) throw new Error('Review not found.');
    if (actor.role === 'city_admin' && rev.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Review belongs to another city.');
    }
    const prev = rev.moderationStatus;
    const nextStatus: ReviewModerationStatus =
      action === 'approve' ? 'approved' : action === 'hide' ? 'hidden' : 'rejected';
    const now = formatDateISO();
    rev.moderationStatus = nextStatus;
    rev.adminRemarks = remarks.trim();
    rev.moderatedByName = actor.fullName;
    rev.moderatedAt = now;
    rev.history.unshift({
      id: this.nextId.reviewHistory++,
      reviewId: rev.id,
      previousStatus: prev,
      action,
      newStatus: nextStatus,
      moderatorId: actor.id,
      moderatorName: actor.fullName,
      remarks: remarks.trim(),
      createdAt: now,
    });
    const booking = this.bookings.find((b) => b.id === rev.bookingId);
    if (booking?.review) {
      booking.review.moderationStatus = nextStatus;
    }
    this.recalculateProviderRating(rev.partnerId);
    this.addLog(
      actor.id,
      actor.fullName,
      'REVIEW_MODERATED',
      'review',
      rev.id,
      `Review #${rev.id} (${rev.bookingCode}) ${prev} → ${nextStatus}${remarks ? `: ${remarks}` : ''}`
    );
    return rev;
  }

  // ---------- Phase 6 & 7: Finance, Cash Collections, Payout Requests & Area Manager Commissions ----------
  computeProviderFinancialSummary(
    providerId: number,
    options?: { excludeRequestId?: number }
  ): ProviderFinancialSummary {
    const provider = this.users.find((u) => u.id === providerId && u.role === 'partner');
    const earnings = this.providerEarnings.filter((e) => e.providerId === providerId);
    const grossBookingValue = roundCurrency(earnings.reduce((s, e) => s + e.grossAmount, 0));
    const totalPlatformCommission = roundCurrency(earnings.reduce((s, e) => s + e.platformCommission, 0));
    const totalProviderShare = roundCurrency(earnings.reduce((s, e) => s + e.providerEarning, 0));

    const upiEarnings = earnings.filter((e) => e.customerPaymentMode === 'upi_platform');
    const upiPlatformShare = roundCurrency(upiEarnings.reduce((s, e) => s + e.providerEarning, 0));
    const cashCollectedDirectShare = roundCurrency(
      earnings.filter((e) => e.customerPaymentMode === 'cash_provider').reduce((s, e) => s + e.providerEarning, 0)
    );
    const pendingCustomerSettlementShare = roundCurrency(
      earnings.filter((e) => !e.customerPaymentMode || e.customerPaymentMode === 'unsettled').reduce((s, e) => s + e.providerEarning, 0)
    );

    const upiRemainingUnpaid = roundCurrency(
      upiEarnings.reduce((sum, e) => {
        const settled = e.settledAmount ?? (e.paymentStatus === 'Paid' ? e.providerEarning : 0);
        return sum + Math.max(0, e.providerEarning - settled);
      }, 0)
    );

    const paidOutTotal = roundCurrency(
      this.providerPayouts.filter((p) => p.providerId === providerId).reduce((s, p) => s + p.amount, 0)
    );
    const lockedInRequests = roundCurrency(
      this.providerPayoutRequests
        .filter(
          (r) =>
            r.providerId === providerId &&
            (!options?.excludeRequestId || r.id !== options.excludeRequestId) &&
            (r.status === 'Pending' || r.status === 'Approved' || r.status === 'Processing')
        )
        .reduce((s, r) => s + r.requestedAmount, 0)
    );
    const outstandingCashLiability = roundCurrency(
      this.cashLiabilities
        .filter((l) => l.providerId === providerId && (l.status === 'outstanding' || l.status === 'partially_collected'))
        .reduce((s, l) => s + l.remainingDue, 0)
    );
    const cashCollectedFromProvider = roundCurrency(
      this.cashCollections.filter((c) => c.providerId === providerId && c.status === 'confirmed').reduce((s, c) => s + c.amount, 0)
    );

    const availableBalance = Math.max(
      0,
      roundCurrency(upiRemainingUnpaid - outstandingCashLiability - lockedInRequests)
    );

    return {
      providerId,
      providerName: provider?.fullName || 'Provider',
      cityId: provider?.partnerProfile?.cityId ?? null,
      cityName: provider?.partnerProfile?.cityName ?? null,
      completedBookingsCount: earnings.length,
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

  private accrueManagerCommissionIfEligible(earningId: number): ManagerCommissionLedgerRecord | null {
    const earning = this.providerEarnings.find((e) => e.id === earningId);
    if (!earning || !earning.cityId) return null;
    if (earning.platformFeeStatus !== 'collected' || earning.platformCommission <= 0) return null;
    const booking = this.bookings.find((b) => b.id === earning.bookingId);
    if (!booking || booking.status !== 'Completed') return null;

    // Prevent duplicate accrual for the same booking
    if (this.managerLedger.some((m) => m.bookingId === earning.bookingId)) return null;

    const cityAdmin = this.cityAdmins.find((ca) => ca.cityId === earning.cityId && ca.isActive);
    if (!cityAdmin) return null;

    const rate = this.getEffectiveManagerRate(cityAdmin);
    if (rate <= 0) return null;

    const managerCommission = roundCurrency((earning.platformCommission * rate) / 100);
    if (managerCommission <= 0) return null;

    const now = formatDateISO();
    const rec: ManagerCommissionLedgerRecord = {
      id: this.nextId.managerLedger++,
      cityAdminId: cityAdmin.id,
      managerUserId: cityAdmin.userId,
      managerName: cityAdmin.fullName,
      cityId: earning.cityId,
      cityName: earning.cityName || cityAdmin.cityName,
      bookingId: earning.bookingId,
      bookingCode: earning.bookingCode,
      serviceName: earning.serviceName,
      earningId: earning.id,
      ledgerMonth: (earning.platformFeeSettledAt || booking.updatedAt || now).slice(0, 7),
      platformCommissionBase: earning.platformCommission,
      managerPercent: rate,
      managerCommission,
      settledAmount: 0,
      remainingPayable: managerCommission,
      status: 'payable',
      settlementId: null,
      createdAt: now,
    };
    this.managerLedger.unshift(rec);
    return rec;
  }

  recordCashCollection(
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
  ): ProviderCashCollectionRecord {
    const provider = this.users.find((u) => u.id === input.providerId && u.role === 'partner');
    if (!provider || !provider.partnerProfile) throw new Error('Provider not found.');
    if (actor.role === 'city_admin' && provider.partnerProfile.cityId !== actor.cityAdminProfile?.cityId) {
      throw new Error('Forbidden: Provider belongs to another city.');
    }
    const cleanAmount = roundCurrency(input.amount);
    const cleanReceiptNo = input.receiptNumber.trim();
    if (cleanAmount <= 0) throw new Error('Collection amount must be greater than zero.');
    if (cleanReceiptNo.length < 3) throw new Error('Receipt / reference number is required.');
    if (!input.receiptUrl.trim()) throw new Error('Uploaded payment receipt proof is required.');
    if (this.cashCollections.some((c) => c.receiptNumber.trim().toLowerCase() === cleanReceiptNo.toLowerCase())) {
      throw new Error('Duplicate receipt number: a cash collection with this receipt number already exists.');
    }

    let openLiabs = this.cashLiabilities
      .filter((l) => l.providerId === input.providerId && l.remainingDue > 0)
      .sort((a, b) => a.id - b.id);
    if (input.liabilityIds && input.liabilityIds.length > 0) {
      const uniqueLiabIds = Array.from(new Set(input.liabilityIds));
      openLiabs = openLiabs.filter((l) => uniqueLiabIds.includes(l.id));
      if (openLiabs.length !== uniqueLiabIds.length) {
        throw new Error(
          'One or more selected liability IDs are invalid, already settled, or belong to a different provider.'
        );
      }
    }
    const totalDue = roundCurrency(openLiabs.reduce((s, l) => s + l.remainingDue, 0));
    if (totalDue <= 0) throw new Error('No outstanding cash commission liabilities found for this provider.');
    if (cleanAmount > totalDue + 0.01) {
      throw new Error(`Collected amount ₹${cleanAmount} exceeds outstanding platform commission liability ₹${totalDue}.`);
    }

    const now = formatDateISO();
    const affectedBookingCodes: string[] = [];
    const collection: ProviderCashCollectionRecord = {
      id: this.nextId.cashCollection++,
      providerId: provider.id,
      providerName: provider.fullName,
      cityId: provider.partnerProfile.cityId,
      cityName: provider.partnerProfile.cityName,
      collectedById: actor.id,
      collectedByName: actor.fullName,
      amount: cleanAmount,
      paymentMethod: input.paymentMethod,
      receiptNumber: input.receiptNumber.trim(),
      receiptUrl: input.receiptUrl.trim(),
      status: 'confirmed',
      notes: input.notes.trim(),
      bookingCodes: affectedBookingCodes,
      collectedAt: now,
    };

    let remainingToAllocate = cleanAmount;
    for (const liab of openLiabs) {
      if (remainingToAllocate <= 0.009) break;
      const alloc = roundCurrency(Math.min(liab.remainingDue, remainingToAllocate));
      liab.amountCollected = roundCurrency(liab.amountCollected + alloc);
      liab.remainingDue = roundCurrency(Math.max(0, liab.platformCommissionDue - liab.amountCollected));
      liab.status = liab.remainingDue <= 0.01 ? 'settled' : 'partially_collected';
      liab.lastCollectionId = collection.id;
      affectedBookingCodes.push(liab.bookingCode);
      remainingToAllocate = roundCurrency(remainingToAllocate - alloc);

      if (liab.status === 'settled') {
        const earning = this.providerEarnings.find((e) => e.id === liab.earningId);
        if (earning) {
          earning.platformFeeStatus = 'collected';
          earning.platformFeeSettledAt = now;
          earning.cashCollectionId = collection.id;
          earning.commissionStatus = 'Settled';
          this.accrueManagerCommissionIfEligible(earning.id);
        }
      }
    }

    this.cashCollections.unshift(collection);
    this.pushNotification(
      provider.id,
      'Cash Commission Collection Recorded',
      `₹${cleanAmount} platform commission collected (${input.paymentMethod.toUpperCase()}, Receipt: ${collection.receiptNumber}).`,
      provider.partnerProfile.cityId
    );
    this.addLog(
      actor.id,
      actor.fullName,
      'PROVIDER_CASH_COLLECTED',
      'provider_cash_collection',
      collection.id,
      `${provider.fullName}: ₹${cleanAmount} (${collection.receiptNumber})`
    );
    return collection;
  }

  setCityManagerCommissionRate(superAdmin: SafeUser, cityId: number, commissionPercent: number): CityManagerRateConfig {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can configure Area Manager commission rates.');
    const city = this.cities.find((c) => c.id === cityId);
    if (!city) throw new Error('City not found.');
    const pct = roundCurrency(commissionPercent);
    if (pct < 0 || pct > 50) throw new Error('Manager commission rate must be between 0% and 50%.');
    const now = formatDateISO();
    this.cityManagerRates.set(cityId, { commissionPercent: pct, updatedAt: now });
    for (const ca of this.cityAdmins) {
      if (ca.cityId === cityId) {
        ca.effectiveCommissionRate = this.getEffectiveManagerRate(ca);
        const u = this.users.find((x) => x.id === ca.userId);
        if (u?.cityAdminProfile) u.cityAdminProfile.effectiveCommissionRate = ca.effectiveCommissionRate;
      }
    }
    this.addLog(superAdmin.id, superAdmin.fullName, 'CITY_MANAGER_RATE_UPDATED', 'city', cityId, `${city.name} manager default commission set to ${pct}%`);
    return { cityId: city.id, cityName: city.name, commissionPercent: pct, updatedAt: now };
  }

  setManagerCommissionRate(superAdmin: SafeUser, cityAdminId: number, commissionPercent: number | null): CityAdminRecord {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can configure Area Manager commission rates.');
    if (commissionPercent !== null && (commissionPercent < 0 || commissionPercent > 50)) {
      throw new Error('Manager commission rate must be between 0% and 50%.');
    }
    return this.updateCityAdmin(superAdmin, cityAdminId, { commissionRate: commissionPercent });
  }

  recordManagerCommissionSettlement(
    superAdmin: SafeUser,
    input: {
      cityAdminId: number;
      amount: number;
      paymentMethod: PayoutMethod;
      paymentReference: string;
      receiptUrl: string;
      notes: string;
    }
  ): ManagerCommissionSettlementRecord {
    if (superAdmin.role !== 'admin') throw new Error('Only Super Admin can settle Area Manager commissions.');
    const ca = this.cityAdmins.find((c) => c.id === input.cityAdminId);
    if (!ca) throw new Error('Area Manager not found.');
    const amount = roundCurrency(input.amount);
    if (amount <= 0) throw new Error('Settlement amount must be greater than zero.');
    const cleanRef = input.paymentReference.trim();
    if (cleanRef.length < 4) throw new Error('Valid payment reference is required.');
    if (!input.receiptUrl.trim()) throw new Error('Payment receipt upload is required to confirm manager settlement.');
    if (this.managerSettlements.some((s) => s.paymentReference.trim().toLowerCase() === cleanRef.toLowerCase())) {
      throw new Error('Duplicate payment reference: a manager commission settlement with this reference already exists.');
    }

    const openRows = this.managerLedger
      .filter((m) => m.cityAdminId === ca.id && m.remainingPayable > 0)
      .sort((a, b) => a.id - b.id);
    const totalPayable = roundCurrency(openRows.reduce((s, r) => s + r.remainingPayable, 0));
    if (totalPayable <= 0) throw new Error('No unsettled manager commission balance found.');
    if (amount > totalPayable + 0.01) {
      throw new Error(`Settlement amount ₹${amount} exceeds payable balance ₹${totalPayable}.`);
    }

    const now = formatDateISO();
    const settlement: ManagerCommissionSettlementRecord = {
      id: this.nextId.managerSettlement++,
      cityAdminId: ca.id,
      managerUserId: ca.userId,
      managerName: ca.fullName,
      cityId: ca.cityId,
      cityName: ca.cityName,
      amount,
      paymentMethod: input.paymentMethod,
      paymentReference: input.paymentReference.trim(),
      receiptUrl: input.receiptUrl.trim(),
      confirmedById: superAdmin.id,
      confirmedByName: superAdmin.fullName,
      notes: input.notes.trim(),
      settledAt: now,
    };

    let rem = amount;
    for (const row of openRows) {
      if (rem <= 0.009) break;
      const alloc = roundCurrency(Math.min(row.remainingPayable, rem));
      row.settledAmount = roundCurrency(row.settledAmount + alloc);
      row.remainingPayable = roundCurrency(Math.max(0, row.managerCommission - row.settledAmount));
      row.status = row.remainingPayable <= 0.01 ? 'settled' : 'partially_settled';
      row.settlementId = settlement.id;
      rem = roundCurrency(rem - alloc);
    }

    this.managerSettlements.unshift(settlement);
    this.pushNotification(
      ca.userId,
      'Manager Commission Settled',
      `₹${amount} Area Manager commission paid via ${input.paymentMethod.toUpperCase()} (Ref: ${settlement.paymentReference}).`,
      ca.cityId
    );
    this.addLog(
      superAdmin.id,
      superAdmin.fullName,
      'MANAGER_COMMISSION_SETTLED',
      'manager_commission_settlement',
      settlement.id,
      `${ca.fullName}: ₹${amount} (${settlement.paymentReference})`
    );
    return settlement;
  }

  submitPayoutRequest(
    partner: SafeUser,
    input: {
      requestedAmount: number;
      paymentMethod: 'upi' | 'bank_transfer';
      payoutDestination: string;
      providerNotes: string;
    }
  ): ProviderPayoutRequestRecord {
    if (partner.role !== 'partner' || partner.partnerProfile?.approvalStatus !== 'approved') {
      throw new Error('Only approved providers can submit withdrawal requests.');
    }
    const requestedAmount = roundCurrency(input.requestedAmount);
    if (requestedAmount <= 0) throw new Error('Requested payout amount must be greater than zero.');
    const summary = this.computeProviderFinancialSummary(partner.id);
    if (requestedAmount > summary.availableBalance + 0.01) {
      throw new Error(
        `Requested amount ₹${requestedAmount} exceeds your available withdrawable balance of ₹${summary.availableBalance}.`
      );
    }
    const now = formatDateISO();
    const rec: ProviderPayoutRequestRecord = {
      id: this.nextId.payoutRequest++,
      providerId: partner.id,
      providerName: partner.fullName,
      providerPhone: partner.phone,
      cityId: partner.partnerProfile.cityId,
      cityName: partner.partnerProfile.cityName,
      requestedAmount,
      availableSnapshot: summary.availableBalance,
      currentAvailableBalance: roundCurrency(Math.max(0, summary.availableBalance - requestedAmount)),
      paymentMethod: input.paymentMethod,
      payoutDestination: input.payoutDestination.trim(),
      status: 'Pending',
      providerNotes: input.providerNotes.trim(),
      adminRemarks: '',
      paymentReference: '',
      receiptUrl: null,
      reviewedByName: null,
      reviewedAt: null,
      paidByName: null,
      paidAt: null,
      payoutId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.providerPayoutRequests.unshift(rec);
    this.addLog(
      partner.id,
      partner.fullName,
      'PAYOUT_REQUEST_SUBMITTED',
      'provider_payout_request',
      rec.id,
      `₹${requestedAmount} via ${input.paymentMethod.toUpperCase()}`
    );
    return rec;
  }

  processPayoutRequest(
    superAdmin: SafeUser,
    requestId: number,
    action: 'approve' | 'processing' | 'mark_paid' | 'reject' | 'fail',
    input: { adminRemarks?: string; paymentReference?: string; receiptUrl?: string }
  ): ProviderPayoutRequestRecord {
    if (superAdmin.role !== 'admin') {
      throw new Error('Forbidden: Only Super Admin can approve, process, or mark provider payout requests as paid.');
    }
    const req = this.providerPayoutRequests.find((r) => r.id === requestId);
    if (!req) throw new Error('Payout request not found.');
    const now = formatDateISO();

    if (action === 'approve') {
      if (req.status !== 'Pending') throw new Error(`Cannot approve a request in ${req.status} state.`);
      req.status = 'Approved';
      req.reviewedByName = superAdmin.fullName;
      req.reviewedAt = now;
      if (input.adminRemarks) req.adminRemarks = input.adminRemarks.trim();
    } else if (action === 'processing') {
      if (req.status !== 'Pending' && req.status !== 'Approved') {
        throw new Error(`Cannot mark processing from ${req.status} state.`);
      }
      req.status = 'Processing';
      req.reviewedByName = req.reviewedByName || superAdmin.fullName;
      req.reviewedAt = req.reviewedAt || now;
      if (input.adminRemarks) req.adminRemarks = input.adminRemarks.trim();
    } else if (action === 'reject') {
      if (req.status !== 'Pending' && req.status !== 'Approved') {
        throw new Error(`Cannot reject a request in ${req.status} state.`);
      }
      req.status = 'Rejected';
      req.reviewedByName = superAdmin.fullName;
      req.reviewedAt = now;
      req.adminRemarks = (input.adminRemarks || '').trim();
      this.pushNotification(
        req.providerId,
        'Payout Request Rejected',
        `Your ₹${req.requestedAmount} withdrawal request was rejected.${req.adminRemarks ? ` Remarks: ${req.adminRemarks}` : ''}`,
        req.cityId
      );
    } else if (action === 'fail') {
      if (req.status !== 'Approved' && req.status !== 'Processing') {
        throw new Error(`Cannot mark failed from ${req.status} state.`);
      }
      req.status = 'Failed';
      req.adminRemarks = (input.adminRemarks || '').trim();
      this.pushNotification(
        req.providerId,
        'Payout Transfer Failed',
        `Your ₹${req.requestedAmount} payout attempt failed and funds were unlocked.${req.adminRemarks ? ` Details: ${req.adminRemarks}` : ''}`,
        req.cityId
      );
    } else if (action === 'mark_paid') {
      if (req.status !== 'Pending' && req.status !== 'Approved' && req.status !== 'Processing') {
        throw new Error(`Cannot mark paid from ${req.status} state.`);
      }
      const cleanRef = (input.paymentReference || '').trim();
      const cleanReceipt = (input.receiptUrl || '').trim();
      if (cleanRef.length < 4) {
        throw new Error('A valid payment transaction reference (UTR / NEFT / UPI Ref) is required to mark a payout Paid.');
      }
      if (!cleanReceipt) {
        throw new Error('Uploaded payment proof / receipt is required to mark a payout Paid.');
      }
      if (this.providerPayouts.some((p) => p.paymentReference.trim().toLowerCase() === cleanRef.toLowerCase())) {
        throw new Error('Duplicate payment reference: a provider payout with this reference already exists.');
      }

      // Compute true eligible balance EXCLUDING this request (never add reqAmount back to a clamped 0!)
      const eligibleSummary = this.computeProviderFinancialSummary(req.providerId, {
        excludeRequestId: requestId,
      });
      if (req.requestedAmount > eligibleSummary.availableBalance + 0.01) {
        throw new Error(
          `Cannot mark paid: ₹${req.requestedAmount} exceeds provider's eligible withdrawable balance ₹${eligibleSummary.availableBalance} (after deducting outstanding cash liabilities ₹${eligibleSummary.outstandingCashLiability} and other locked requests ₹${eligibleSummary.lockedInRequests}).`
        );
      }

      const payout: ProviderPayoutRecord = {
        id: this.nextId.payout++,
        providerId: req.providerId,
        providerName: req.providerName,
        cityId: req.cityId,
        cityName: req.cityName,
        amount: req.requestedAmount,
        paymentMethod: req.paymentMethod,
        paymentReference: cleanRef,
        receiptUrl: cleanReceipt,
        confirmedByName: superAdmin.fullName,
        notes: (input.adminRemarks || req.providerNotes || 'Payout request settled').trim(),
        paidAt: now,
      };
      this.providerPayouts.unshift(payout);

      // Settle eligible UPI platform earnings FIFO up to req.requestedAmount
      const eligibleEarnings = this.providerEarnings
        .filter((e) => e.providerId === req.providerId && e.customerPaymentMode === 'upi_platform')
        .sort((a, b) => a.id - b.id);
      let rem = req.requestedAmount;
      for (const earn of eligibleEarnings) {
        if (rem <= 0.009) break;
        const alreadySettled = earn.settledAmount ?? (earn.paymentStatus === 'Paid' ? earn.providerEarning : 0);
        const unpaid = roundCurrency(Math.max(0, earn.providerEarning - alreadySettled));
        if (unpaid <= 0.009) continue;
        const alloc = roundCurrency(Math.min(unpaid, rem));
        earn.settledAmount = roundCurrency(alreadySettled + alloc);
        earn.payoutId = payout.id;
        if (earn.settledAmount >= earn.providerEarning - 0.01) {
          earn.paymentStatus = 'Paid';
          earn.commissionStatus = 'Settled';
          const legacyComm = this.commissions.find((c) => c.bookingId === earn.bookingId);
          if (legacyComm) {
            legacyComm.payoutStatus = 'Paid';
            legacyComm.paidAt = now;
          }
        }
        rem = roundCurrency(rem - alloc);
      }

      req.status = 'Paid';
      req.paymentReference = cleanRef;
      req.receiptUrl = cleanReceipt;
      req.adminRemarks = (input.adminRemarks || req.adminRemarks || '').trim();
      req.reviewedByName = req.reviewedByName || superAdmin.fullName;
      req.reviewedAt = req.reviewedAt || now;
      req.paidByName = superAdmin.fullName;
      req.paidAt = now;
      req.payoutId = payout.id;

      this.pushNotification(
        req.providerId,
        'Withdrawal Paid',
        `₹${req.requestedAmount} payout transferred via ${req.paymentMethod.toUpperCase()} (Ref: ${cleanRef}).`,
        req.cityId
      );
    }

    req.updatedAt = now;
    this.addLog(
      superAdmin.id,
      superAdmin.fullName,
      `PAYOUT_REQUEST_${action.toUpperCase()}`,
      'provider_payout_request',
      req.id,
      `${req.providerName}: ₹${req.requestedAmount} → ${req.status}`
    );
    return req;
  }

  getPartnerFinanceSummary(partnerId: number) {
    return {
      summary: this.computeProviderFinancialSummary(partnerId),
      earnings: this.providerEarnings.filter((e) => e.providerId === partnerId),
      cashLiabilities: this.cashLiabilities.filter((l) => l.providerId === partnerId),
      cashCollections: this.cashCollections.filter((c) => c.providerId === partnerId),
      payoutRequests: this.providerPayoutRequests.filter((r) => r.providerId === partnerId),
      payouts: this.providerPayouts.filter((p) => p.providerId === partnerId),
    };
  }

  private buildManagerFinancialSummaries(scopedCityAdminId?: number | null): ManagerFinancialSummary[] {
    const admins = scopedCityAdminId ? this.cityAdmins.filter((c) => c.id === scopedCityAdminId) : this.cityAdmins;
    return admins.map((ca) => {
      const ledger = this.managerLedger.filter((m) => m.cityAdminId === ca.id);
      const totalEarned = roundCurrency(ledger.reduce((s, r) => s + r.managerCommission, 0));
      const totalSettled = roundCurrency(ledger.reduce((s, r) => s + r.settledAmount, 0));
      const remainingPayable = roundCurrency(ledger.reduce((s, r) => s + r.remainingPayable, 0));
      const monthMap = new Map<string, { month: string; bookingsCount: number; platformCommissionBase: number; earned: number; settled: number; remaining: number }>();
      for (const row of ledger) {
        const cur = monthMap.get(row.ledgerMonth) || { month: row.ledgerMonth, bookingsCount: 0, platformCommissionBase: 0, earned: 0, settled: 0, remaining: 0 };
        cur.bookingsCount += 1;
        cur.platformCommissionBase = roundCurrency(cur.platformCommissionBase + row.platformCommissionBase);
        cur.earned = roundCurrency(cur.earned + row.managerCommission);
        cur.settled = roundCurrency(cur.settled + row.settledAmount);
        cur.remaining = roundCurrency(cur.remaining + row.remainingPayable);
        monthMap.set(row.ledgerMonth, cur);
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
        cityDefaultRate: this.cityManagerRates.get(ca.cityId)?.commissionPercent ?? 0,
        effectiveRate: this.getEffectiveManagerRate(ca),
        isActive: ca.isActive,
        totalEarned,
        totalSettled,
        remainingPayable,
        monthlyBreakdown: Array.from(monthMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
      };
    });
  }

  getManagerFinanceSelf(cityAdminUser: SafeUser) {
    const ca = this.cityAdmins.find((c) => c.userId === cityAdminUser.id);
    if (!ca) return { summary: null, ledger: [], settlements: [] };
    return {
      summary: this.buildManagerFinancialSummaries(ca.id)[0] || null,
      ledger: this.managerLedger.filter((m) => m.cityAdminId === ca.id),
      settlements: this.managerSettlements.filter((s) => s.cityAdminId === ca.id),
    };
  }

  getFinanceOverview(actor: SafeUser): FinanceDashboardOverview {
    const scopedCityId = actor.role === 'city_admin' ? (actor.cityAdminProfile?.cityId ?? -1) : null;
    const earnings = scopedCityId ? this.providerEarnings.filter((e) => e.cityId === scopedCityId) : this.providerEarnings;
    const payouts = scopedCityId ? this.providerPayouts.filter((p) => p.cityId === scopedCityId) : this.providerPayouts;
    const cashLiabilities = scopedCityId ? this.cashLiabilities.filter((l) => l.cityId === scopedCityId) : this.cashLiabilities;
    const cashCollections = scopedCityId ? this.cashCollections.filter((c) => c.cityId === scopedCityId) : this.cashCollections;
    const payoutRequests = (scopedCityId ? this.providerPayoutRequests.filter((r) => r.cityId === scopedCityId) : this.providerPayoutRequests).map((r) => ({
      ...r,
      currentAvailableBalance: this.computeProviderFinancialSummary(r.providerId).availableBalance,
    }));

    const partnerIds = this.users
      .filter((u) => u.role === 'partner' && (!scopedCityId || u.partnerProfile?.cityId === scopedCityId))
      .map((u) => u.id);
    const providerSummaries = partnerIds.map((pid) => this.computeProviderFinancialSummary(pid));

    const selfCa = actor.role === 'city_admin' ? this.cityAdmins.find((c) => c.userId === actor.id) : null;
    const managerLedger = actor.role === 'city_admin'
      ? this.managerLedger.filter((m) => m.cityAdminId === selfCa?.id)
      : this.managerLedger;
    const managerSettlements = actor.role === 'city_admin'
      ? this.managerSettlements.filter((s) => s.cityAdminId === selfCa?.id)
      : this.managerSettlements;
    const managerSummaries = actor.role === 'city_admin'
      ? (selfCa ? this.buildManagerFinancialSummaries(selfCa.id) : [])
      : this.buildManagerFinancialSummaries(null);

    const cityManagerRates: CityManagerRateConfig[] = (scopedCityId ? this.cities.filter((c) => c.id === scopedCityId) : this.cities).map((c) => {
      const cfg = this.cityManagerRates.get(c.id);
      return {
        cityId: c.id,
        cityName: c.name,
        commissionPercent: cfg?.commissionPercent ?? 0,
        updatedAt: cfg?.updatedAt ?? null,
      };
    });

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

  // ---------- Upload Ownership & Secure File Access ----------
  registerUploadedFile(uploaderId: number, uploadUrl: string, mimeType: string) {
    this.uploadedFiles.set(uploadUrl, { uploaderId, mimeType, createdAt: formatDateISO() });
  }

  getUploadOwner(uploadUrl: string): number | null {
    return this.uploadedFiles.get(uploadUrl)?.uploaderId ?? null;
  }

  checkUploadAccess(user: SafeUser, uploadUrl: string): 'allow' | 'deny' | 'unlinked' {
    if (user.role === 'admin') return 'allow';

    const cityAdminCityId =
      user.role === 'city_admin' ? (user.cityAdminProfile?.cityId ?? null) : null;
    let found = false;

    const isAllowedCity = (cityIdVal: number | null | undefined): boolean =>
      user.role === 'city_admin' &&
      cityAdminCityId !== null &&
      cityIdVal !== null &&
      cityIdVal !== undefined &&
      cityIdVal === cityAdminCityId;

    // 1. Property photos
    const matchedProps = this.properties.filter((p) => p.photoUrl === uploadUrl);
    if (matchedProps.length > 0) {
      found = true;
      for (const p of matchedProps) {
        if (user.role === 'customer' && p.customerId === user.id) return 'allow';
        if (
          user.role === 'partner' &&
          this.bookings.some((b) => b.propertyId === p.id && b.assignedPartnerId === user.id)
        ) {
          return 'allow';
        }
        if (isAllowedCity(p.cityId)) return 'allow';
      }
    }

    // 2. Inspection report photos
    const matchedInspections = this.inspections.filter((ir) =>
      ir.photos.some((ph) => ph.photoUrl === uploadUrl)
    );
    if (matchedInspections.length > 0) {
      found = true;
      for (const ir of matchedInspections) {
        const prop = this.properties.find((p) => p.id === ir.propertyId);
        const booking = ir.bookingId ? this.bookings.find((b) => b.id === ir.bookingId) : undefined;
        if (user.role === 'customer' && (prop?.customerId === user.id || ir.customerId === user.id)) {
          return 'allow';
        }
        if (
          user.role === 'partner' &&
          (ir.inspectorId === user.id ||
            booking?.assignedPartnerId === user.id ||
            (prop ? this.bookings.some((b) => b.propertyId === prop.id && b.assignedPartnerId === user.id) : false))
        ) {
          return 'allow';
        }
        if (isAllowedCity(prop?.cityId ?? booking?.cityId)) return 'allow';
      }
    }

    // 3. Booking before/after, requirement photo & media gallery photos
    const matchedBookings = this.bookings.filter(
      (b) =>
        b.beforePhotoUrl === uploadUrl ||
        b.afterPhotoUrl === uploadUrl ||
        b.requirementPhotoUrl === uploadUrl ||
        (b.media || []).some((m) => m.photoUrl === uploadUrl)
    );
    if (matchedBookings.length > 0) {
      found = true;
      for (const b of matchedBookings) {
        if (user.role === 'customer' && b.customerId === user.id) return 'allow';
        if (user.role === 'partner' && b.assignedPartnerId === user.id) return 'allow';
        if (isAllowedCity(b.cityId)) return 'allow';
      }
    }

    // 4. Partner profile & ID proof photos
    const matchedPartners = this.users.filter(
      (u) => u.role === 'partner' && (u.partnerProfile?.profilePhotoUrl === uploadUrl || u.partnerProfile?.idProofDocUrl === uploadUrl)
    );
    if (matchedPartners.length > 0) {
      found = true;
      for (const p of matchedPartners) {
        if (p.id === user.id) return 'allow';
        if (p.partnerProfile?.profilePhotoUrl === uploadUrl && p.partnerProfile?.approvalStatus === 'approved') return 'allow';
        if (isAllowedCity(p.partnerProfile?.cityId)) return 'allow';
      }
    }

    // 5. Financial receipts (cash collections, payout requests, payouts, manager settlements)
    const matchedCash = this.cashCollections.filter((c) => c.receiptUrl === uploadUrl);
    if (matchedCash.length > 0) {
      found = true;
      for (const c of matchedCash) {
        if (c.providerId === user.id || c.collectedById === user.id || isAllowedCity(c.cityId)) return 'allow';
      }
    }
    const matchedPayoutReqs = this.providerPayoutRequests.filter((r) => r.receiptUrl === uploadUrl);
    if (matchedPayoutReqs.length > 0) {
      found = true;
      for (const r of matchedPayoutReqs) {
        if (r.providerId === user.id || isAllowedCity(r.cityId)) return 'allow';
      }
    }
    const matchedPayouts = this.providerPayouts.filter((p) => p.receiptUrl === uploadUrl);
    if (matchedPayouts.length > 0) {
      found = true;
      for (const p of matchedPayouts) {
        if (p.providerId === user.id || isAllowedCity(p.cityId)) return 'allow';
      }
    }
    const matchedMgrSettle = this.managerSettlements.filter((s) => s.receiptUrl === uploadUrl);
    if (matchedMgrSettle.length > 0) {
      found = true;
      for (const s of matchedMgrSettle) {
        if (s.managerUserId === user.id) return 'allow';
      }
    }

    // 6. Public catalog service images
    if (this.services.some((s) => s.imageUrl === uploadUrl)) {
      return 'allow';
    }

    // 7. Persistent upload ownership
    const ownerId = this.getUploadOwner(uploadUrl);
    if (ownerId !== null) {
      return ownerId === user.id ? 'allow' : 'deny';
    }

    return found ? 'deny' : 'unlinked';
  }

  // ---------- Stage 3: Flexible Pricing, Provider Prep & Estimate Workflow ----------

  private ensureBookingEstimateCollections(booking: BookingRecord) {
    booking.estimates = booking.estimates || [];
    booking.estimateHistory = booking.estimateHistory || [];
    if (booking.baseAmount === undefined || booking.baseAmount === null) {
      booking.baseAmount = booking.quotedAmount;
    }
    if (booking.approvedAdditionalAmount === undefined || booking.approvedAdditionalAmount === null) {
      booking.approvedAdditionalAmount = 0;
    }
  }

  private pushEstimateHistory(
    booking: BookingRecord,
    actor: SafeUser,
    action: string,
    comment: string,
    estimateId: number | null,
    snapshot?: Record<string, unknown> | null
  ) {
    this.ensureBookingEstimateCollections(booking);
    const entry: BookingEstimateHistoryEntry = {
      id: this.nextId.estimateHistory++,
      bookingId: booking.id,
      estimateId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action,
      comment: comment.trim(),
      snapshot: snapshot ?? null,
      createdAt: formatDateISO(),
    };
    booking.estimateHistory!.unshift(entry);
    return entry;
  }

  getBookingEstimateBundle(actor: SafeUser, bookingId: number) {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (actor.role === 'customer' && booking.customerId !== actor.id) {
      throw new Error('Forbidden: You can only view estimates for your own bookings.');
    }
    if (actor.role === 'partner' && booking.assignedPartnerId !== actor.id) {
      throw new Error('Forbidden: You can only view estimates for jobs assigned to you.');
    }
    if (
      actor.role === 'city_admin' &&
      booking.cityId !== (actor.cityAdminProfile?.cityId ?? -1)
    ) {
      throw new Error('Forbidden: Booking belongs to another city.');
    }
    this.ensureBookingEstimateCollections(booking);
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

  updateProviderPrepStatus(
    actor: SafeUser,
    bookingId: number,
    input: { prepStatus: ProviderPrepStatus; prepNotes?: string }
  ): BookingRecord {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (actor.role !== 'partner' || booking.assignedPartnerId !== actor.id) {
      throw new Error('Forbidden: Only the assigned service provider can update preparation status.');
    }
    if (actor.partnerProfile?.approvalStatus !== 'approved') {
      throw new Error('Provider account must be approved before updating job preparation status.');
    }
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new Error(`Cannot update preparation status for a ${booking.status} booking.`);
    }

    const now = formatDateISO();
    const notes = String(input.prepNotes || '').trim().slice(0, 500);
    // Preparation status NEVER modifies the booking price.
    booking.providerPrepStatus = input.prepStatus;
    booking.providerPrepNotes = notes;
    booking.providerPrepUpdatedAt = now;
    booking.updatedAt = now;

    this.pushEstimateHistory(
      booking,
      actor,
      'prep_status_updated',
      notes || `Preparation status set to ${input.prepStatus.replace(/_/g, ' ')}`,
      null,
      { prepStatus: input.prepStatus, quotedAmountUnchanged: booking.quotedAmount }
    );
    this.pushNotification(
      booking.customerId,
      `Prep Update: ${booking.bookingCode}`,
      `${actor.fullName} updated visit preparation status to "${input.prepStatus.replace(/_/g, ' ')}". Your booking price has not changed.`,
      booking.cityId
    );
    return booking;
  }

  submitBookingEstimate(
    actor: SafeUser,
    bookingId: number,
    input: {
      inspectionSummary: string;
      providerNotes?: string;
      originalScopeSafe?: boolean | null;
      items: EstimateItemInput[];
    }
  ): { booking: BookingRecord; estimate: BookingEstimateRecord } {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (actor.role !== 'partner' || booking.assignedPartnerId !== actor.id) {
      throw new Error('Forbidden: Only the assigned provider may submit an inspection estimate.');
    }
    if (actor.partnerProfile?.approvalStatus !== 'approved') {
      throw new Error('Provider account must be approved before submitting estimates.');
    }
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new Error(`Cannot submit an estimate for a ${booking.status} booking.`);
    }
    const invoice = this.invoices.find((i) => i.bookingId === booking.id);
    if (invoice && invoice.status === 'Paid') {
      throw new Error('Cannot revise an estimate because the booking invoice is already paid.');
    }

    const inspectionSummary = String(input.inspectionSummary || '').trim();
    if (inspectionSummary.length < 5) {
      throw new Error('Please provide a clear on-site inspection summary (at least 5 characters).');
    }

    this.ensureBookingEstimateCollections(booking);
    const baseServiceAmount = booking.baseAmount ?? booking.quotedAmount;
    const totals = calculateEstimateTotals(baseServiceAmount, input.items);

    const now = formatDateISO();
    const maxRev = (booking.estimates || []).reduce((m, e) => Math.max(m, e.revisionNumber), 0);
    const revisionNumber = maxRev + 1;

    // Supersede any previously open (pending/clarification) revisions while NEVER mutating approved/rejected history
    for (const prev of booking.estimates || []) {
      if (prev.status === 'pending_approval' || prev.status === 'clarification_requested') {
        prev.status = 'superseded';
        prev.updatedAt = now;
      }
    }

    const estimateId = this.nextId.estimate++;
    const estimate: BookingEstimateRecord = {
      id: estimateId,
      bookingId: booking.id,
      revisionNumber,
      submittedBy: actor.id,
      submittedByName: actor.fullName,
      baseServiceAmount: totals.baseServiceAmount,
      additionalLabourAmount: totals.additionalLabourAmount,
      additionalServiceAmount: totals.additionalServiceAmount,
      partsAmount: totals.partsAmount,
      materialsAmount: totals.materialsAmount,
      proposedTotal: totals.proposedTotal,
      status: 'pending_approval',
      inspectionSummary,
      providerNotes: String(input.providerNotes || '').trim().slice(0, 1000),
      originalScopeSafe: input.originalScopeSafe ?? null,
      customerComment: '',
      respondedBy: null,
      respondedByName: null,
      respondedAt: null,
      createdAt: now,
      updatedAt: now,
      items: totals.normalizedItems.map((item) => ({
        ...item,
        id: this.nextId.estimateItem++,
        estimateId,
        createdAt: now,
      })),
    };

    booking.estimates!.push(estimate);
    booking.activeEstimateStatus = 'pending_approval';
    booking.originalScopeSafe = input.originalScopeSafe ?? null;
    booking.updatedAt = now;

    this.pushEstimateHistory(
      booking,
      actor,
      revisionNumber === 1 ? 'estimate_submitted' : 'estimate_revised',
      inspectionSummary,
      estimateId,
      {
        revisionNumber,
        baseServiceAmount: estimate.baseServiceAmount,
        proposedTotal: estimate.proposedTotal,
        itemCount: estimate.items.length,
      }
    );

    this.pushNotification(
      booking.customerId,
      `Approval Needed: ${booking.bookingCode} (Rev ${revisionNumber})`,
      `${actor.fullName} submitted an itemized estimate of ₹${Math.round(estimate.proposedTotal).toLocaleString('en-IN')}. Review and approve before extra work begins.`,
      booking.cityId
    );
    return { booking, estimate };
  }

  respondToBookingEstimate(
    actor: SafeUser,
    bookingId: number,
    estimateId: number,
    input: { decision: 'approve' | 'reject' | 'clarify'; comment?: string }
  ): { booking: BookingRecord; estimate: BookingEstimateRecord } {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (actor.role !== 'customer' || booking.customerId !== actor.id) {
      throw new Error('Forbidden: Only the customer who placed this booking can approve or reject estimates.');
    }
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new Error(`Cannot respond to an estimate on a ${booking.status} booking.`);
    }

    this.ensureBookingEstimateCollections(booking);
    const estimate = (booking.estimates || []).find((e) => e.id === estimateId);
    if (!estimate) throw new Error('Estimate revision not found.');
    if (
      estimate.status !== 'pending_approval' &&
      estimate.status !== 'clarification_requested'
    ) {
      throw new Error(`This estimate revision is already "${estimate.status.replace(/_/g, ' ')}" and cannot be modified.`);
    }

    const comment = String(input.comment || '').trim().slice(0, 1000);
    if (input.decision === 'clarify' && comment.length < 3) {
      throw new Error('Please add a brief question or comment when requesting clarification.');
    }

    const now = formatDateISO();
    estimate.customerComment = comment;
    estimate.respondedBy = actor.id;
    estimate.respondedByName = actor.fullName;
    estimate.respondedAt = now;
    estimate.updatedAt = now;

    if (input.decision === 'approve') {
      const invoice = this.invoices.find((i) => i.bookingId === booking.id);
      if (invoice && invoice.status === 'Paid') {
        throw new Error('Invoice is already paid; contact support before approving additional charges.');
      }

      // Mark any older approved revision as superseded (retaining its history)
      for (const prev of booking.estimates || []) {
        if (prev.id !== estimate.id && prev.status === 'approved') {
          prev.status = 'superseded';
          prev.updatedAt = now;
        }
      }

      estimate.status = 'approved';
      const approvedAdd = roundCurrency(
        estimate.additionalLabourAmount +
          estimate.additionalServiceAmount +
          estimate.partsAmount +
          estimate.materialsAmount
      );
      booking.baseAmount = estimate.baseServiceAmount;
      booking.approvedAdditionalAmount = approvedAdd;
      booking.quotedAmount = estimate.proposedTotal;
      booking.activeEstimateStatus = 'approved';
      booking.originalScopeSafe = true;
      booking.updatedAt = now;

      // Sync unpaid linked invoice so final payable amount matches latest approved estimate
      if (invoice && (invoice.status === 'Unpaid' || invoice.status === 'Verification Pending')) {
        invoice.subtotal = estimate.proposedTotal;
        invoice.totalAmount = roundCurrency(estimate.proposedTotal + (invoice.taxAmount || 0));
      }

      this.pushEstimateHistory(
        booking,
        actor,
        'estimate_approved',
        comment || `Approved estimate revision ${estimate.revisionNumber} (₹${estimate.proposedTotal})`,
        estimate.id,
        { revisionNumber: estimate.revisionNumber, approvedTotal: estimate.proposedTotal }
      );
      if (booking.assignedPartnerId) {
        this.pushNotification(
          booking.assignedPartnerId,
          `Estimate Approved: ${booking.bookingCode}`,
          `${actor.fullName} approved Rev ${estimate.revisionNumber} (₹${Math.round(estimate.proposedTotal).toLocaleString('en-IN')}). You may proceed with the approved work.`,
          booking.cityId
        );
      }
    } else if (input.decision === 'reject') {
      estimate.status = 'rejected';
      // Check if an older approved revision still applies; otherwise keep original base scope & price
      const priorApproved = getLatestApprovedEstimate(booking.estimates);
      if (!priorApproved) {
        const base = booking.baseAmount ?? booking.quotedAmount;
        booking.approvedAdditionalAmount = 0;
        booking.quotedAmount = base;
        const invoice = this.invoices.find((i) => i.bookingId === booking.id);
        if (invoice && invoice.status === 'Unpaid') {
          invoice.subtotal = base;
          invoice.totalAmount = roundCurrency(base + (invoice.taxAmount || 0));
        }
      }
      booking.activeEstimateStatus = 'rejected';
      booking.originalScopeSafe = estimate.originalScopeSafe;
      booking.updatedAt = now;

      this.pushEstimateHistory(
        booking,
        actor,
        'estimate_rejected',
        comment || `Rejected estimate revision ${estimate.revisionNumber}. Original scope and price preserved.`,
        estimate.id,
        { revisionNumber: estimate.revisionNumber, preservedAmount: booking.quotedAmount }
      );
      if (booking.assignedPartnerId) {
        this.pushNotification(
          booking.assignedPartnerId,
          `Estimate Rejected: ${booking.bookingCode}`,
          `${actor.fullName} declined Rev ${estimate.revisionNumber}. Do NOT perform extra work. Proceed only with the original agreed scope if safe, or mark unresolved.`,
          booking.cityId
        );
      }
    } else {
      estimate.status = 'clarification_requested';
      booking.activeEstimateStatus = 'clarification_requested';
      booking.updatedAt = now;

      this.pushEstimateHistory(
        booking,
        actor,
        'estimate_clarification_requested',
        comment,
        estimate.id,
        { revisionNumber: estimate.revisionNumber }
      );
      if (booking.assignedPartnerId) {
        this.pushNotification(
          booking.assignedPartnerId,
          `Clarification Requested: ${booking.bookingCode}`,
          `${actor.fullName} asked about Rev ${estimate.revisionNumber}: "${comment.slice(0, 120)}"`,
          booking.cityId
        );
      }
    }

    return { booking, estimate };
  }

  markJobUnresolved(actor: SafeUser, bookingId: number, reason: string): BookingRecord {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (actor.role !== 'partner' || booking.assignedPartnerId !== actor.id) {
      throw new Error('Forbidden: Only the assigned provider can report this job as unresolved.');
    }
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new Error(`Cannot close a ${booking.status} booking as unresolved.`);
    }
    const cleanReason = String(reason || '').trim().slice(0, 500);
    if (cleanReason.length < 5) {
      throw new Error('Please explain why the job cannot be completed safely under the original scope.');
    }
    const now = formatDateISO();
    const prev = booking.status;
    booking.status = 'Cancelled';
    booking.unresolvedReason = cleanReason;
    booking.updatedAt = now;
    booking.history.push({
      id: this.nextId.history++,
      bookingId: booking.id,
      fromStatus: prev,
      toStatus: 'Cancelled',
      changedByName: actor.fullName,
      changedByRole: actor.role,
      note: `Unresolved / Cancelled after inspection: ${cleanReason}`,
      changedAt: now,
    });
    this.pushEstimateHistory(
      booking,
      actor,
      'job_marked_unresolved',
      cleanReason,
      null,
      { previousStatus: prev }
    );
    this.pushNotification(
      booking.customerId,
      `Job Closed Unresolved: ${booking.bookingCode}`,
      `${actor.fullName} could not safely complete the original scope without declined repair: ${cleanReason}`,
      booking.cityId
    );
    return booking;
  }
}
