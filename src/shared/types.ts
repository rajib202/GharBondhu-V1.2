export type UserRole = 'customer' | 'partner' | 'city_admin' | 'admin';

export type BookingStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Partner Assigned'
  | 'Accepted'
  | 'In Progress'
  | 'Completed'
  | 'Cancelled'
  | 'Rejected';

export const BOOKING_STATUS_FLOW: BookingStatus[] = [
  'Pending',
  'Confirmed',
  'Partner Assigned',
  'Accepted',
  'In Progress',
  'Completed',
  'Cancelled',
  'Rejected',
];

export type MarketplaceCategory =
  | 'HOME MAINTENANCE'
  | 'HOME CLEANING'
  | 'PROPERTY MANAGEMENT'
  | 'OTHER SERVICES';

export const MARKETPLACE_CATEGORIES: MarketplaceCategory[] = [
  'HOME MAINTENANCE',
  'HOME CLEANING',
  'PROPERTY MANAGEMENT',
  'OTHER SERVICES',
];

export type PricingType = 'fixed' | 'minimum' | 'quotation';
export type PartsExpectation = 'yes' | 'no' | 'unsure';
export type ProviderPrepStatus =
  | 'no_parts_expected'
  | 'parts_may_be_required'
  | 'parts_prepared'
  | 'inspection_required';
export type EstimateChargeType =
  | 'labour'
  | 'material'
  | 'replacement_part'
  | 'additional_service';
export type EstimateStatus =
  | 'pending_approval'
  | 'clarification_requested'
  | 'approved'
  | 'rejected'
  | 'superseded';
export type ActiveEstimateStatus =
  | 'none'
  | 'pending_approval'
  | 'clarification_requested'
  | 'approved'
  | 'rejected';
export type PartnerApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type ProviderAvailabilityStatus = 'available' | 'busy' | 'offline';
export type PropertyType = 'independent_house' | 'apartment' | 'duplex' | 'commercial' | 'vacant_plot';
export type OccupancyStatus = 'occupied_self' | 'rented' | 'vacant';
export type InspectionCondition = 'Excellent' | 'Good' | 'Needs Attention' | 'Urgent Repair';
export type InvoiceStatus = 'Unpaid' | 'Verification Pending' | 'Paid' | 'Void';
export type PaymentMethod = 'upi_manual' | 'cash';
export type PayoutMethod = 'upi' | 'bank_transfer' | 'cash';
export type PaymentVerificationStatus = 'Pending Verification' | 'Verified' | 'Rejected';
export type SubscriptionStatus = 'Pending Payment' | 'Active' | 'Paused' | 'Cancelled';
export type ComplaintStatus = 'Open' | 'In Review' | 'Resolved' | 'Closed';
export type CommissionScope = 'global' | 'city' | 'category' | 'provider';
export type ServiceAreaRequestStatus = 'Open' | 'Reviewed' | 'Launched';

export interface StateRecord {
  id: number;
  country: string;
  name: string;
  code: string;
  isActive: boolean;
}

export interface PincodeRecord {
  id: number;
  cityId: number;
  serviceAreaId: number;
  code: string;
  isActive: boolean;
}

export interface ServiceAreaRecord {
  id: number;
  cityId: number;
  name: string;
  slug: string;
  isActive: boolean;
  pincodes: string[];
}

export interface CityRecord {
  id: number;
  stateId: number;
  stateName: string;
  country: string;
  name: string;
  slug: string;
  isActive: boolean;
  launchOrder: number;
  areas: ServiceAreaRecord[];
  activeProvidersCount?: number;
  activeServicesCount?: number;
}

export interface LocationPreference {
  country: string;
  stateId: number;
  stateName: string;
  cityId: number;
  cityName: string;
  serviceAreaId: number | null;
  serviceAreaName: string | null;
  pincode: string | null;
}

export interface CityAdminPermissions {
  canApproveProviders: boolean;
  canManagePricing: boolean;
  canManageComplaints: boolean;
}

export interface CityAdminRecord {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  phone: string;
  cityId: number;
  cityName: string;
  permissions: CityAdminPermissions;
  commissionRate: number | null;
  effectiveCommissionRate?: number;
  isActive: boolean;
  createdAt: string;
}

export interface ProviderServiceOffer {
  serviceId: number;
  serviceName: string;
  category: string;
  customPrice: number | null;
  pricingType: PricingType;
  isActive: boolean;
}

export interface ProviderServiceAreaRecord {
  cityId: number;
  cityName: string;
  serviceAreaId: number;
  serviceAreaName: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
}

export interface ProviderAvailabilitySlot {
  dayOfWeek: number; // 0 = Sun ... 6 = Sat
  startTime: string;
  endTime: string;
  isAvailable: boolean;
}

export type AuthProviderType = 'password' | 'firebase_phone' | 'firebase_google' | 'firebase_other';

export interface FirebasePublicClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export interface FirebaseAuthStatus {
  enabled: boolean;
  phoneAuthEnabled: boolean;
  googleAuthEnabled: boolean;
  projectConfigured: boolean;
  adminSdkConfigured: boolean;
  smsDeliveryConfigured: boolean;
  note: string;
  clientConfig?: FirebasePublicClientConfig;
}

export type CompletionOtpStatus = 'none' | 'active' | 'verified' | 'expired' | 'locked' | 'invalidated';

export interface BookingCompletionOtpSummary {
  status: CompletionOtpStatus;
  deliveryChannel: 'in_app';
  expiresAt: string | null;
  attemptsUsed: number;
  maxAttempts: number;
  requestedAt: string | null;
  verifiedAt: string | null;
  lockedUntil: string | null;
}

export interface CustomerCompletionOtpPayload {
  bookingId: number;
  bookingCode: string;
  status: CompletionOtpStatus;
  deliveryChannel: 'in_app';
  otpCode: string | null;
  expiresAt: string | null;
  attemptsUsed: number;
  maxAttempts: number;
  verifiedAt: string | null;
  lockedUntil: string | null;
  note: string;
}

export interface CompletionOtpAuditEntry {
  id: number;
  bookingId: number;
  otpId: number | null;
  actorId: number | null;
  actorRole: string;
  eventType:
    | 'generated'
    | 'regenerated'
    | 'viewed_by_customer'
    | 'verify_success'
    | 'verify_failed'
    | 'locked'
    | 'expired'
    | 'invalidated'
    | 'blocked';
  reason: string;
  createdAt: string;
}

export interface SafeUser {
  id: number;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  firebaseUid?: string | null;
  phoneVerified?: boolean;
  phoneVerifiedAt?: string | null;
  authProvider?: AuthProviderType;
  cityAdminProfile?: {
    cityId: number;
    cityName: string;
    permissions: CityAdminPermissions;
    commissionRate?: number | null;
    effectiveCommissionRate?: number;
  };
  customerProfile?: {
    addressLine: string;
    city: string;
    state: string;
    pincode: string;
    alternatePhone: string;
    isNriOrOutstation: boolean;
    emergencyContact: string;
  };
  partnerProfile?: {
    cityId: number | null;
    cityName: string | null;
    primarySkill: string;
    businessName?: string | null;
    experienceYears: number;
    serviceArea: string;
    serviceAreas: ProviderServiceAreaRecord[];
    servicesOffered: ProviderServiceOffer[];
    idProofType: string;
    idProofLast4: string;
    idProofDocUrl?: string | null;
    approvalStatus: PartnerApprovalStatus;
    statusRemarks?: string | null;
    verifiedAt: string | null;
    commissionRate: number;
    bio: string;
    profilePhotoUrl: string | null;
    bankAccountName: string;
    bankAccountLast4: string;
    ifscCode: string;
    upiId: string;
    workingHours: string;
    availabilityStatus: ProviderAvailabilityStatus;
    availabilitySlots: ProviderAvailabilitySlot[];
    needsLocationReview: boolean;
    ratingAvg?: number;
    ratingCount?: number;
    effectiveCommission?: EffectiveCommissionInfo;
  };
}

export interface EffectiveCommissionInfo {
  platformPercent: number;
  providerPercent: number;
  description: string;
  hasCategoryOverrides?: boolean;
}

/** Public-safe provider summary shown on marketplace pages (no phone/email/bank/ID data) */
export interface PublicProviderCard {
  id: number;
  fullName: string;
  profilePhotoUrl: string | null;
  primarySkill: string;
  experienceYears: number;
  bio: string;
  cityId: number;
  cityName: string;
  approvedAreaNames: string[];
  serviceIds: number[];
  serviceNames: string[];
  startingPrice: number;
  pricingType: PricingType;
  workingHours: string;
  availabilityStatus: ProviderAvailabilityStatus;
  ratingAvg: number;
  ratingCount: number;
  completedJobs: number;
  isVerified: boolean;
}

export type LanguageCode = 'en' | 'as' | 'hi';

export interface PublicProviderServiceItem {
  serviceId: number;
  serviceName: string;
  category: string;
  price: number;
  pricingType: PricingType;
  priceUnit: string;
}

export interface PublicProviderReview {
  id: number;
  customerName: string;
  cityName: string;
  serviceName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface PublicProviderProfile extends PublicProviderCard {
  servicesOffered: PublicProviderServiceItem[];
  availabilitySlots: ProviderAvailabilitySlot[];
  reviews: PublicProviderReview[];
}

export interface SearchSuggestionResponse {
  query: string;
  services: ServiceRecord[];
  providers: PublicProviderCard[];
  categories: string[];
  popularSearches: string[];
}

export interface PropertyRecord {
  id: number;
  customerId: number;
  customerName?: string;
  label: string;
  propertyType: PropertyType;
  areaSqft: number;
  bedrooms: number;
  occupancyStatus: OccupancyStatus;
  addressLine: string;
  locality: string;
  city: string;
  cityId: number | null;
  serviceAreaId: number | null;
  serviceAreaName?: string | null;
  pincode: string;
  notes: string;
  photoUrl: string | null;
  needsLocationReview?: boolean;
  createdAt: string;
}

export interface ServiceRecord {
  id: number;
  slug: string;
  name: string;
  category: string;
  summary: string;
  description: string;
  basePrice: number;
  cityPrice?: number;
  priceUnit: string;
  pricingType: PricingType;
  durationLabel: string;
  isActive: boolean;
  isAvailableInCity?: boolean;
  sortOrder: number;
  imageUrl: string | null;
  providerCountInArea?: number;
}

export interface CityServicePricingRecord {
  cityId: number;
  cityName: string;
  serviceId: number;
  serviceName: string;
  category: string;
  isAvailable: boolean;
  startingPrice: number;
  pricingType: PricingType;
}

export interface SubscriptionPlanRecord {
  id: number;
  slug: string;
  name: string;
  tagline: string;
  priceMin: number;
  priceMax: number;
  defaultMonthlyPrice: number;
  features: string[];
  isActive: boolean;
}

export interface BookingStatusHistoryEntry {
  id: number;
  bookingId: number;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  changedByName: string;
  changedByRole: UserRole;
  note: string;
  changedAt: string;
}

export interface BookingAssignmentEntry {
  id: number;
  bookingId: number;
  partnerId: number;
  partnerName: string;
  assignedByName: string;
  assignmentStatus: 'assigned' | 'accepted' | 'rejected' | 'completed';
  rejectionReason: string | null;
  assignedAt: string;
  respondedAt: string | null;
}

export interface BookingMediaEntry {
  id: number;
  bookingId: number;
  mediaType: 'before' | 'after' | 'evidence';
  photoUrl: string;
  uploadedBy: number;
  uploadedByName: string;
  notes: string;
  uploadedAt: string;
}

export interface BookingCorrectionEntry {
  id: number;
  bookingId: number;
  adminId: number;
  adminName: string;
  correctionType: 'status_reopen' | 'amount_adjustment' | 'notes_correction' | 'metadata_correction';
  previousSnapshot: Record<string, unknown>;
  newSnapshot: Record<string, unknown>;
  reason: string;
  createdAt: string;
}

export type ReviewModerationStatus = 'pending' | 'approved' | 'hidden' | 'rejected';

export interface ReviewModerationHistoryEntry {
  id: number;
  reviewId: number;
  previousStatus: ReviewModerationStatus | null;
  action: 'approve' | 'hide' | 'reject';
  newStatus: ReviewModerationStatus;
  moderatorId: number;
  moderatorName: string;
  remarks: string;
  createdAt: string;
}

export interface AdminReviewRecord {
  id: number;
  bookingId: number;
  bookingCode: string;
  serviceId: number;
  serviceName: string;
  cityId: number | null;
  cityName: string | null;
  customerId: number;
  customerName: string;
  partnerId: number | null;
  providerName: string;
  rating: number;
  comment: string;
  moderationStatus: ReviewModerationStatus;
  adminRemarks: string;
  moderatedByName: string | null;
  moderatedAt: string | null;
  createdAt: string;
  history: ReviewModerationHistoryEntry[];
}

export interface BookingRecord {
  id: number;
  bookingCode: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  propertyId: number;
  propertyLabel: string;
  propertyAddress: string;
  propertyLocality: string;
  cityId: number | null;
  cityName: string | null;
  serviceAreaId: number | null;
  serviceAreaName: string | null;
  serviceId: number;
  serviceName: string;
  serviceCategory: string;
  assignedPartnerId: number | null;
  assignedPartnerName: string | null;
  preferredDate: string;
  preferredSlot: string;
  status: BookingStatus;
  quotedAmount: number;
  baseAmount?: number;
  approvedAdditionalAmount?: number;
  pricingType: PricingType;
  needsLocationReview?: boolean;
  customerNotes: string;
  problemDescription?: string;
  partsExpectation?: PartsExpectation;
  knownPartName?: string | null;
  requirementPhotoUrl?: string | null;
  providerPrepStatus?: ProviderPrepStatus;
  providerPrepNotes?: string;
  providerPrepUpdatedAt?: string | null;
  activeEstimateStatus?: ActiveEstimateStatus;
  originalScopeSafe?: boolean | null;
  unresolvedReason?: string | null;
  completionNotes: string;
  beforePhotoUrl: string | null;
  afterPhotoUrl: string | null;
  completionOtp?: BookingCompletionOtpSummary | null;
  createdAt: string;
  updatedAt: string;
  history: BookingStatusHistoryEntry[];
  assignments?: BookingAssignmentEntry[];
  media?: BookingMediaEntry[];
  corrections?: BookingCorrectionEntry[];
  estimates?: BookingEstimateRecord[];
  estimateHistory?: BookingEstimateHistoryEntry[];
  review?: {
    rating: number;
    comment: string;
    moderationStatus?: ReviewModerationStatus;
    createdAt: string;
  } | null;
}

export interface BookingEstimateItem {
  id?: number;
  estimateId?: number;
  chargeType: EstimateChargeType;
  description: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  reason?: string;
  isUnavailable?: boolean;
  isUnused?: boolean;
  createdAt?: string;
}

export interface BookingEstimateRecord {
  id: number;
  bookingId: number;
  revisionNumber: number;
  submittedBy: number;
  submittedByName?: string;
  baseServiceAmount: number;
  additionalLabourAmount: number;
  additionalServiceAmount: number;
  partsAmount: number;
  materialsAmount: number;
  proposedTotal: number;
  status: EstimateStatus;
  inspectionSummary: string;
  providerNotes: string;
  originalScopeSafe: boolean | null;
  customerComment: string;
  respondedBy: number | null;
  respondedByName?: string | null;
  respondedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: BookingEstimateItem[];
}

export interface BookingEstimateHistoryEntry {
  id: number;
  bookingId: number;
  estimateId: number | null;
  actorId: number;
  actorName: string;
  actorRole: UserRole | string;
  action: string;
  comment: string;
  snapshot?: Record<string, unknown> | null;
  createdAt: string;
}

export interface CommissionBreakdown {
  baseServiceAmount: number;
  approvedLabourAmount: number;
  approvedAdditionalServiceAmount: number;
  commissionableAmount: number;
  replacementPartsAmount: number;
  materialsAmount: number;
  passThroughPartsAmount: number;
  platformPercent: number;
  providerPercent: number;
  platformCommission: number;
  providerServiceShare: number;
  providerTotalEarning: number;
  rule: string;
}

export interface InvoiceBreakdownSection {
  key: 'base' | 'labour' | 'additional_service' | 'replacement_part' | 'material' | 'tax';
  label: string;
  amount: number;
  items: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    totalAmount: number;
  }>;
}

export interface InvoiceBreakdown {
  baseServiceAmount: number;
  additionalLabourAmount: number;
  additionalServiceAmount: number;
  replacementPartsAmount: number;
  materialsAmount: number;
  taxAmount: number;
  finalTotal: number;
  approvedRevisionNumber: number | null;
  sections: InvoiceBreakdownSection[];
}

export interface SubscriptionRecord {
  id: number;
  customerId: number;
  customerName: string;
  propertyId: number;
  propertyLabel: string;
  cityId?: number | null;
  cityName?: string | null;
  planId: number;
  planName: string;
  monthlyFee: number;
  billingCycleStart: string;
  nextDueDate: string;
  status: SubscriptionStatus;
  paymentMethod: PaymentMethod;
  paymentReference: string;
  createdAt: string;
}

export interface InspectionPhotoRecord {
  id: number;
  reportId: number;
  photoUrl: string;
  caption: string;
  createdAt: string;
}

export interface InspectionReportRecord {
  id: number;
  bookingId: number | null;
  propertyId: number;
  propertyLabel: string;
  propertyLocality: string;
  cityName?: string | null;
  customerId: number;
  customerName: string;
  inspectorId: number;
  inspectorName: string;
  inspectionDate: string;
  overallCondition: InspectionCondition;
  doorsWindowsStatus: string;
  electricalIssues: string;
  plumbingIssues: string;
  waterLeakageStatus: string;
  cleanlinessStatus: string;
  generalObservations: string;
  inspectorNotes: string;
  photos: InspectionPhotoRecord[];
  createdAt: string;
}

export interface PaymentRecord {
  id: number;
  invoiceId: number;
  customerId: number;
  amount: number;
  method: PaymentMethod;
  utrOrReference: string;
  verificationStatus: PaymentVerificationStatus;
  verifiedByName: string | null;
  verifiedAt: string | null;
  notes: string;
  createdAt: string;
}

export interface InvoiceRecord {
  id: number;
  invoiceNumber: string;
  customerId: number;
  customerName: string;
  bookingId: number | null;
  subscriptionId: number | null;
  cityId?: number | null;
  cityName?: string | null;
  description: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  status: InvoiceStatus;
  dueDate: string;
  paidAt: string | null;
  createdAt: string;
  payments: PaymentRecord[];
}

export interface PartnerCommissionRecord {
  id: number;
  partnerId: number;
  partnerName: string;
  bookingId: number;
  bookingCode: string;
  serviceName: string;
  cityId?: number | null;
  cityName?: string | null;
  grossAmount: number;
  commissionRate: number;
  platformFee: number;
  partnerPayout: number;
  commissionRuleDesc?: string;
  payoutStatus: 'Pending' | 'Paid';
  paidAt: string | null;
  createdAt: string;
}

export interface CommissionRuleRecord {
  id: number;
  scope: CommissionScope;
  cityId: number | null;
  cityName: string | null;
  category: string | null;
  providerId: number | null;
  providerName: string | null;
  platformPercent: number;
  providerPercent: number;
  label: string;
  isActive: boolean;
  createdAt: string;
}

export type CustomerPaymentMode = 'unsettled' | 'upi_platform' | 'cash_provider';
export type PlatformFeeStatus = 'unsettled' | 'collected' | 'waived';

export interface ProviderEarningRecord {
  id: number;
  bookingId: number;
  bookingCode: string;
  serviceName: string;
  providerId: number;
  providerName: string;
  cityId: number | null;
  cityName: string | null;
  grossAmount: number;
  commissionableAmount?: number;
  passThroughPartsAmount?: number;
  platformPercent: number;
  platformCommission: number;
  providerEarning: number;
  commissionRuleDesc: string;
  commissionBreakdown?: CommissionBreakdown | null;
  paymentStatus: 'Pending' | 'Paid';
  commissionStatus: 'Accrued' | 'Settled';
  payoutId: number | null;
  customerPaymentMode?: CustomerPaymentMode;
  platformFeeStatus?: PlatformFeeStatus;
  platformFeeSettledAt?: string | null;
  settledAmount?: number;
  cashCollectionId?: number | null;
  createdAt: string;
}

export interface ProviderPayoutRecord {
  id: number;
  providerId: number;
  providerName: string;
  cityId: number | null;
  cityName: string | null;
  amount: number;
  paymentMethod: PayoutMethod;
  paymentReference: string;
  receiptUrl?: string | null;
  confirmedByName: string;
  notes: string;
  paidAt: string;
}

export type PayoutRequestStatus = 'Pending' | 'Approved' | 'Processing' | 'Paid' | 'Rejected' | 'Failed';

export interface ProviderPayoutRequestRecord {
  id: number;
  providerId: number;
  providerName: string;
  providerPhone?: string;
  cityId: number | null;
  cityName: string | null;
  requestedAmount: number;
  availableSnapshot: number;
  currentAvailableBalance?: number;
  paymentMethod: 'upi' | 'bank_transfer';
  payoutDestination: string;
  status: PayoutRequestStatus;
  providerNotes: string;
  adminRemarks: string;
  paymentReference: string;
  receiptUrl: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  paidByName: string | null;
  paidAt: string | null;
  payoutId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderCashLiabilityRecord {
  id: number;
  bookingId: number;
  bookingCode: string;
  serviceName: string;
  earningId: number;
  providerId: number;
  providerName: string;
  cityId: number | null;
  cityName: string | null;
  grossCashReceived: number;
  platformCommissionDue: number;
  amountCollected: number;
  remainingDue: number;
  status: 'outstanding' | 'partially_collected' | 'settled';
  lastCollectionId: number | null;
  createdAt: string;
}

export interface ProviderCashCollectionRecord {
  id: number;
  providerId: number;
  providerName: string;
  cityId: number | null;
  cityName: string | null;
  collectedById: number;
  collectedByName: string;
  amount: number;
  paymentMethod: 'cash' | 'upi' | 'bank_transfer';
  receiptNumber: string;
  receiptUrl: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  notes: string;
  bookingCodes?: string[];
  collectedAt: string;
}

export interface ProviderFinancialSummary {
  providerId: number;
  providerName: string;
  cityId: number | null;
  cityName: string | null;
  completedBookingsCount: number;
  grossBookingValue: number;
  totalPlatformCommission: number;
  totalProviderShare: number;
  upiPlatformShare: number;
  cashCollectedDirectShare: number;
  pendingCustomerSettlementShare: number;
  paidOutTotal: number;
  lockedInRequests: number;
  outstandingCashLiability: number;
  cashCollectedFromProvider: number;
  availableBalance: number;
}

export interface CityManagerRateConfig {
  cityId: number;
  cityName: string;
  commissionPercent: number;
  updatedAt: string | null;
}

export interface ManagerCommissionLedgerRecord {
  id: number;
  cityAdminId: number;
  managerUserId: number;
  managerName: string;
  cityId: number;
  cityName: string;
  bookingId: number;
  bookingCode: string;
  serviceName: string;
  earningId: number;
  ledgerMonth: string;
  platformCommissionBase: number;
  managerPercent: number;
  managerCommission: number;
  settledAmount: number;
  remainingPayable: number;
  status: 'payable' | 'partially_settled' | 'settled';
  settlementId: number | null;
  createdAt: string;
}

export interface ManagerCommissionSettlementRecord {
  id: number;
  cityAdminId: number;
  managerUserId: number;
  managerName: string;
  cityId: number;
  cityName: string;
  amount: number;
  paymentMethod: PayoutMethod;
  paymentReference: string;
  receiptUrl: string;
  confirmedById: number;
  confirmedByName: string;
  notes: string;
  settledAt: string;
}

export interface ManagerFinancialSummary {
  cityAdminId: number;
  managerUserId: number;
  managerName: string;
  email: string;
  phone: string;
  cityId: number;
  cityName: string;
  configuredRate: number | null;
  cityDefaultRate: number;
  effectiveRate: number;
  isActive: boolean;
  totalEarned: number;
  totalSettled: number;
  remainingPayable: number;
  monthlyBreakdown: {
    month: string;
    bookingsCount: number;
    platformCommissionBase: number;
    earned: number;
    settled: number;
    remaining: number;
  }[];
}

export interface FinanceDashboardOverview {
  totalCompletedBookingValue: number;
  totalPlatformCommission: number;
  settledPlatformCommission: number;
  unsettledPlatformCommission: number;
  totalProviderEarnings: number;
  totalProviderPayouts: number;
  pendingPayoutLiabilities: number;
  lockedPayoutRequests: number;
  totalCashCollected: number;
  outstandingCashCollection: number;
  totalManagerCommissionEarned: number;
  totalManagerCommissionSettled: number;
  remainingManagerCommissionPayable: number;
  monthlySummary: {
    month: string;
    bookingsCount: number;
    bookingValue: number;
    platformCommission: number;
    providerEarnings: number;
    providerPayouts: number;
    cashCollected: number;
    managerCommission: number;
  }[];
  yearlySummary: {
    year: string;
    bookingsCount: number;
    bookingValue: number;
    platformCommission: number;
    providerEarnings: number;
    providerPayouts: number;
    cashCollected: number;
    managerCommission: number;
  }[];
  providerSummaries: ProviderFinancialSummary[];
  cashLiabilities: ProviderCashLiabilityRecord[];
  cashCollections: ProviderCashCollectionRecord[];
  payoutRequests: ProviderPayoutRequestRecord[];
  cityManagerRates: CityManagerRateConfig[];
  managerSummaries: ManagerFinancialSummary[];
  managerLedger: ManagerCommissionLedgerRecord[];
  managerSettlements: ManagerCommissionSettlementRecord[];
}

export interface ProviderApprovalHistoryEntry {
  id: number;
  providerId: number;
  previousStatus: string | null;
  newStatus: string;
  changedByName: string;
  remarks: string;
  createdAt: string;
}

export interface ProviderFullProfileDetail {
  provider: SafeUser;
  financialSummary: ProviderFinancialSummary;
  approvalHistory: ProviderApprovalHistoryEntry[];
  jobs: BookingRecord[];
  reviews: AdminReviewRecord[];
  complaints: ComplaintRecord[];
  earnings: ProviderEarningRecord[];
  cashLiabilities: ProviderCashLiabilityRecord[];
  cashCollections: ProviderCashCollectionRecord[];
  payoutRequests: ProviderPayoutRequestRecord[];
  payouts: ProviderPayoutRecord[];
  activityLogs: AdminActivityLogRecord[];
}

export interface ServiceAreaRequestRecord {
  id: number;
  userId: number | null;
  requesterName: string;
  requesterPhone: string;
  cityId: number | null;
  cityName: string;
  serviceAreaId: number | null;
  areaName: string;
  serviceId: number | null;
  serviceName: string;
  notes: string;
  status: ServiceAreaRequestStatus;
  createdAt: string;
}

export interface NotificationRecord {
  id: number;
  userId: number;
  cityId?: number | null;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface ComplaintRecord {
  id: number;
  customerId: number;
  customerName: string;
  bookingId: number | null;
  bookingCode: string | null;
  cityId?: number | null;
  cityName?: string | null;
  subject: string;
  description: string;
  status: ComplaintStatus;
  adminResponse: string;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdminActivityLogRecord {
  id: number;
  adminId: number;
  adminName: string;
  action: string;
  entityType: string;
  entityId: number | null;
  details: string;
  createdAt: string;
}

export interface CityRevenueSummary {
  cityId: number;
  cityName: string;
  bookingsCount: number;
  completedBookings: number;
  grossRevenue: number;
  platformCommission: number;
  providerEarnings: number;
  activeProviders: number;
  activeCustomers: number;
}

export interface ProviderSuggestion {
  providerId: number;
  fullName: string;
  primarySkill: string;
  ratingAvg: number;
  completedJobs: number;
  availabilityStatus: ProviderAvailabilityStatus;
  workingHours: string;
  approvedAreaNames: string[];
  customPrice: number | null;
  pricingType: PricingType;
  matchScore: number;
}

export interface AdminOverviewStats {
  totalCustomers: number;
  totalProperties: number;
  totalBookings: number;
  pendingBookings: number;
  activeSubscriptions: number;
  monthlyRevenue: number;
  totalPlatformCommission: number;
  pendingPartnerApprovals: number;
  openComplaints: number;
  pendingPayments: number;
  activeCities: number;
  totalProviders: number;
  openAreaRequests: number;
  legacyReviewCount: number;
  pendingReviews?: number;
  pendingPayoutRequests?: number;
  outstandingCashCollection?: number;
}

export interface CatalogResponse {
  dataMode: 'live' | 'demo';
  services: ServiceRecord[];
  categories: MarketplaceCategory[];
  plans: SubscriptionPlanRecord[];
  cities: CityRecord[];
  providers: PublicProviderCard[];
  recentReviews: {
    id: number;
    customerName: string;
    cityName: string;
    serviceName: string;
    providerName: string;
    rating: number;
    comment: string;
    createdAt: string;
  }[];
  whatsappNumber: string;
  upiId: string;
  upiMerchantName: string;
  siteConfig?: import('./siteConfig.ts').SiteContentConfig;
  maintenance?: MaintenanceStatus;
}

export type OtpProviderId = 'firebase' | 'fast2sms';
export type OtpFallbackProviderId = 'none' | 'firebase' | 'fast2sms';
export type Fast2SmsRoute = 'otp' | 'dlt' | 'q';
export type SmsOtpPurpose = 'customer_login' | 'customer_register' | 'phone_verify' | 'admin_test';

export interface MaintenanceStatus {
  enabled: boolean;
  message: string;
}

export interface OtpSmsPublicStatus {
  firebaseEnabled: boolean;
  fast2smsEnabled: boolean;
  primaryProvider: OtpProviderId;
  fallbackProvider: OtpFallbackProviderId;
  supportsBackendSmsOtp: boolean;
  supportsFirebaseOtp: boolean;
}

export interface AdminOtpSmsSettings {
  firebaseEnabled: boolean;
  fast2smsEnabled: boolean;
  primaryProvider: OtpProviderId;
  fallbackProvider: OtpFallbackProviderId;
  fast2smsHasApiKey: boolean;
  fast2smsApiKeyMasked: string;
  fast2smsEnvKeyConfigured: boolean;
  fast2smsSenderId: string;
  fast2smsRoute: Fast2SmsRoute;
  fast2smsDltTemplateId: string;
  fast2smsEntityId: string;
  otpTtlMinutes: number;
  otpMaxAttempts: number;
  otpCooldownSeconds: number;
  firebaseAdminConfigured: boolean;
  firebaseClientConfigured: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  updatedAt?: string;
}

export interface SmsDeliveryLogRecord {
  id: number;
  provider: OtpProviderId;
  eventType: string;
  purpose: string;
  recipientMasked: string;
  outcome: 'success' | 'failure' | 'fallback' | 'blocked';
  httpStatus: number | null;
  failureReason: string | null;
  referenceId: string | null;
  actorId: number | null;
  createdAt: string;
}

export interface AuthStatusResponse {
  dataMode: 'live' | 'demo';
  adminSetupRequired: boolean;
  adminSetupTokenRequired: boolean;
  user: SafeUser | null;
  firebaseAuth?: FirebaseAuthStatus;
  otpSettings?: OtpSmsPublicStatus;
  maintenance?: MaintenanceStatus;
  demoHints?: {
    customerEmail: string;
    partnerEmail: string;
    cityAdminEmail?: string;
    note: string;
  };
}

// ---------- Phase 3 Marketplace Operations Types ----------

export type RescheduleStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';
export interface BookingRescheduleRecord {
  id: number;
  bookingId: number;
  requestedBy: number;
  requestedRole: UserRole;
  oldDate: string;
  oldSlot: string;
  newDate: string;
  newSlot: string;
  reason: string;
  status: RescheduleStatus;
  feeAmount: number;
  respondedBy: number | null;
  responseNote: string | null;
  respondedAt: string | null;
  createdAt: string;
}

export interface ProviderAvailabilityRule {
  dayOfWeek: number; // 0=Sun..6=Sat
  isWorking: boolean;
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  slotBufferMinutes: number;
}

export interface ProviderBlockedDate {
  id: number;
  providerId: number;
  blockedDate: string; // YYYY-MM-DD
  startTime: string | null;
  endTime: string | null;
  reason: string;
  createdAt: string;
}

export interface AvailableSlotInfo {
  slot: string;
  available: boolean;
  reason?: string;
}

export interface BookingMessageRecord {
  id: number;
  bookingId: number;
  senderId: number;
  senderRole: UserRole;
  senderName?: string;
  body: string;
  attachmentUrl: string | null;
  isSystem: boolean;
  readByCustomerAt: string | null;
  readByPartnerAt: string | null;
  createdAt: string;
}

export type NoShowStatus = 'open' | 'under_review' | 'confirmed' | 'dismissed' | 'disputed';
export type NoShowConsequence = 'none' | 'warning' | 'fee_charge' | 'refund_customer' | 'provider_suspension';
export interface NoShowReportRecord {
  id: number;
  bookingId: number;
  reportedBy: number;
  reporterRole: UserRole;
  absentParty: 'customer' | 'partner';
  description: string;
  evidenceUrl: string | null;
  status: NoShowStatus;
  consequenceType: NoShowConsequence;
  penaltyAmount: number;
  adminNotes: string | null;
  reviewedBy: number | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface CancellationPolicyRule {
  id: number;
  ruleKey: string;
  name: string;
  appliesToStatus: string;
  minHoursBefore: number;
  feePercent: number;
  flatFee: number;
  refundPercent: number;
  providerCompensationPercent: number;
  maxReschedulesPerBooking: number;
  rescheduleFreeHoursBefore: number;
  rescheduleFee: number;
  description: string;
  isActive: boolean;
  priority: number;
}

export interface CancellationQuote {
  bookingId: number;
  status: string;
  ruleName: string;
  ruleDescription: string;
  quotedAmount: number;
  cancellationFee: number;
  refundAmount: number;
  providerCompensation: number;
  commissionAdjustment: number;
  requiresAdminReview: boolean;
}

export type DisputeType = 'refund_request' | 'service_quality' | 'overcharge' | 'no_show' | 'cancellation_fee' | 'other';
export type DisputeStatus = 'open' | 'under_review' | 'approved_partial' | 'approved_full' | 'rejected' | 'closed';
export interface RefundDisputeRecord {
  id: number;
  bookingId: number;
  bookingCode?: string;
  openedBy: number;
  openedRole: UserRole;
  disputeType: DisputeType;
  reason: string;
  requestedAmount: number;
  approvedAmount: number;
  commissionAdjustment: number;
  providerWalletAdjustment: number;
  evidenceUrl: string | null;
  status: DisputeStatus;
  resolutionNotes: string | null;
  reviewedBy: number | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface RefundLedgerEntryRecord {
  id: number;
  disputeId: number | null;
  bookingId: number;
  idempotencyKey: string;
  entryType: 'customer_refund' | 'commission_reversal' | 'provider_debit' | 'provider_credit' | 'cancellation_fee';
  amount: number;
  direction: 'debit' | 'credit';
  referenceNote: string;
  createdBy: number;
  createdAt: string;
}

export type ProviderDocType =
  | 'aadhaar_kyc'
  | 'pan_card'
  | 'trade_licence'
  | 'police_verification'
  | 'insurance'
  | 'skill_certificate'
  | 'other';
export type ProviderDocVerificationStatus = 'pending' | 'verified' | 'rejected' | 'expired';
export interface ProviderDocumentRecord {
  id: number;
  providerId: number;
  providerName?: string;
  docType: ProviderDocType;
  documentLabel: string;
  documentNumberLast4: string | null;
  documentUrl: string | null;
  isMandatory: boolean;
  issueDate: string | null;
  expiryDate: string | null;
  verificationStatus: ProviderDocVerificationStatus;
  effectiveValid: boolean;
  daysUntilExpiry: number | null;
  alertLevel: 'ok' | 'expiring_30d' | 'expiring_7d' | 'expired';
  remarks: string | null;
  verifiedBy: number | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface ProviderDocumentHistoryRecord {
  id: number;
  documentId: number;
  providerId: number;
  actorId: number;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  createdAt: string;
}

export type DiscountFundedBy = 'platform' | 'provider' | 'shared';
export interface CouponRecord {
  id: number;
  code: string;
  title: string;
  description: string;
  discountType: 'percent' | 'flat';
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  discountFundedBy: DiscountFundedBy;
  platformSharePercent: number;
  usageLimitTotal: number | null;
  usageLimitPerUser: number;
  usedCount: number;
  validFrom: string;
  validUntil: string;
  cityId: number | null;
  firstBookingOnly: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface CouponValidationResult {
  valid: boolean;
  code: string;
  orderAmount: number;
  discountAmount: number;
  netCustomerAmount: number;
  fundedBy: DiscountFundedBy;
  platformAbsorbed: number;
  providerAbsorbed: number;
  commissionImpactNote: string;
  message: string;
}

export interface ReferralSummary {
  code: string;
  rewardAmount: number;
  totalReferrals: number;
  totalRewardEarned: number;
  isActive: boolean;
  attributions: Array<{
    id: number;
    referredUserId: number;
    rewardAmount: number;
    status: 'attributed' | 'rewarded' | 'rejected_fraud';
    reason: string | null;
    createdAt: string;
  }>;
}
