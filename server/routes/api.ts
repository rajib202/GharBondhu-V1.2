import fs from 'fs';
import path from 'path';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  BOOKING_STATUS_FLOW,
  MARKETPLACE_CATEGORIES,
  type BookingStatus,
  type CommissionRuleRecord,
  type CommissionScope,
  type ComplaintStatus,
  type EffectiveCommissionInfo,
  type InspectionCondition,
  type PartnerApprovalStatus,
  type PaymentMethod,
  type PayoutMethod,
  type PricingType,
  type SafeUser,
  type ServiceAreaRequestStatus,
  type SubscriptionStatus,
} from '../../src/shared/types.ts';
import {
  derivePopularSearchTerms,
  searchCatalogProviders,
  searchCatalogServices,
} from '../../src/shared/search.ts';
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  BUSINESS_CONFIG,
  IS_PRODUCTION,
  checkUploadsDirHealth,
  getServiceConfigStatus,
  safeUploadPath,
} from '../config.ts';
import { assertStoreAvailable, checkDatabaseHealth, demoStore, getDataMode, mysqlStore } from '../db/index.ts';
import { resolveCommissionRule } from '../db/marketplaceData.ts';
import {
  getAdminSiteConfig,
  getPublicSiteConfig,
  publishSiteConfig,
  rollbackSiteConfig,
  saveSiteConfigDraft,
} from '../services/siteConfigService.ts';
import {
  getAdminOtpSmsSettings,
  getMaintenanceStatus,
  getSmsDeliveryLogs,
  testSmsProviderConnection,
  updateAdminOtpSmsSettings,
  updateMaintenanceMode,
} from '../services/smsOtpService.ts';
import {
  type AuthRequest,
  otpRequestRateLimiter,
  otpVerifyRateLimiter,
  requireAuth,
  requireRole,
} from '../middleware/auth.ts';
import {
  canUserAccessUpload,
  getPendingUploadOwner,
  registerPendingUpload,
  uploadImage,
} from '../middleware/upload.ts';
import { translateDatabaseError } from '../utils/errors.ts';
import { assertProviderSlotAvailable, withBookingSlotLock } from '../services/phase3Service.ts';
import phase3Router from './phase3.ts';

const router = Router();

function fail(res: Response, fallbackStatus: number, err: unknown) {
  const mapped = translateDatabaseError(err);
  const message = mapped.message || (err instanceof Error ? err.message : 'Request failed.');
  const status = message.toLowerCase().includes('forbidden') || message.toLowerCase().includes('only super admin')
    ? 403
    : mapped.status || fallbackStatus;
  return res.status(status).json({ error: message, code: mapped.code });
}

function asId(val: string | unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Returns the assigned city ID if the actor is a City Admin, or null for Super Admin.
 * Always enforced on the backend so City Admins can NEVER view or mutate other cities.
 */
function getScopedCityId(req: AuthRequest): number | null {
  if (req.user?.role === 'city_admin') {
    return req.user.cityAdminProfile?.cityId ?? -1;
  }
  return null;
}

// Strictly refuse in-memory fallback for all operational routes when running in production
router.use((req, res, next) => {
  if (req.path === '/health' || req.path === '/ready') return next();
  try {
    assertStoreAvailable();
    return next();
  } catch (err) {
    return fail(res, 503, err);
  }
});

// ---------- Public Health, Readiness, Locations, Catalog & Safe Providers ----------
async function handleHealthCheck(_req: AuthRequest, res: Response) {
  const health = await checkDatabaseHealth();
  const svc = getServiceConfigStatus();
  const uploadsReady = checkUploadsDirHealth();
  const distIndexReady =
    fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html')) ||
    fs.existsSync(path.resolve(import.meta.dirname, 'index.html'));
  const staticAssetsReady = IS_PRODUCTION ? distIndexReady : true;
  const ok = IS_PRODUCTION
    ? health.ok && health.mysqlConnected && svc.coreEnvReady && uploadsReady && staticAssetsReady
    : health.ok && uploadsReady;

  res.status(ok ? 200 : 503).json({
    ok,
    status: ok ? 'healthy' : 'unavailable',
    brand: 'GharBondhu',
    processAlive: true,
    dataMode: health.dataMode,
    mysqlConnected: health.mysqlConnected,
    database: {
      connected: health.mysqlConnected,
      mode: health.dataMode,
    },
    servicesConfigured: {
      coreEnvReady: svc.coreEnvReady,
      staticAssetsReady: distIndexReady,
      uploadsReady,
      firebaseAuth: svc.firebaseConfigured,
    },
    timestamp: new Date().toISOString(),
  });
}

router.get('/health', handleHealthCheck);
router.get('/ready', handleHealthCheck);

router.get('/locations', async (_req, res) => {
  try {
    const states = mysqlStore ? await mysqlStore.listStates() : demoStore.listStates();
    const cities = mysqlStore ? await mysqlStore.listCities(false) : demoStore.listCities(false);
    res.json({ states, cities });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.get('/catalog', async (req, res) => {
  try {
    const cityId = req.query.cityId ? asId(req.query.cityId) : null;
    const serviceAreaId = req.query.serviceAreaId ? asId(req.query.serviceAreaId) : null;
    const category = typeof req.query.category === 'string' && req.query.category.trim() ? req.query.category.trim() : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : undefined;
    const minPrice = req.query.minPrice !== undefined && req.query.minPrice !== '' ? Number(req.query.minPrice) : undefined;
    const maxPrice = req.query.maxPrice !== undefined && req.query.maxPrice !== '' ? Number(req.query.maxPrice) : undefined;
    const minRating = req.query.minRating !== undefined && req.query.minRating !== '' ? Number(req.query.minRating) : undefined;
    const availableOnly = req.query.availableOnly !== 'false';

    const cities = mysqlStore ? await mysqlStore.listCities(false) : demoStore.listCities(false);
    const services = mysqlStore
      ? await mysqlStore.listServicesForLocation(cityId)
      : demoStore.listServicesForLocation(cityId, serviceAreaId);
    const plans = mysqlStore ? await mysqlStore.listPlans() : demoStore.plans.filter((p) => p.isActive);
    const providers = mysqlStore
      ? await mysqlStore.listPublicProviders({
          cityId: cityId || undefined,
          serviceAreaId: serviceAreaId || undefined,
          category,
          q,
          minPrice: Number.isFinite(minPrice) ? minPrice : undefined,
          maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
          minRating: Number.isFinite(minRating) ? minRating : undefined,
          availableOnly,
        })
      : demoStore.listPublicProviders({
          cityId: cityId || undefined,
          serviceAreaId: serviceAreaId || undefined,
          category,
          q,
          minPrice: Number.isFinite(minPrice) ? minPrice : undefined,
          maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
          minRating: Number.isFinite(minRating) ? minRating : undefined,
          availableOnly,
        });

    const recentReviews = mysqlStore
      ? await mysqlStore.getRecentPublicReviews(cityId)
      : demoStore.getRecentPublicReviews();

    const siteConfig = await getPublicSiteConfig();
    const maintenance = await getMaintenanceStatus();

    res.json({
      dataMode: getDataMode(),
      services,
      categories: MARKETPLACE_CATEGORIES,
      plans,
      cities,
      providers,
      recentReviews,
      whatsappNumber: BUSINESS_CONFIG.whatsappNumber,
      upiId: BUSINESS_CONFIG.upiId,
      upiMerchantName: BUSINESS_CONFIG.upiMerchantName,
      siteConfig,
      maintenance,
    });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.get('/site-config', async (_req, res) => {
  try {
    const config = await getPublicSiteConfig();
    res.json({ config });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.get('/providers', async (req, res) => {
  try {
    const cityId = req.query.cityId ? asId(req.query.cityId) : undefined;
    const serviceAreaId = req.query.serviceAreaId ? asId(req.query.serviceAreaId) : undefined;
    const serviceId = req.query.serviceId ? asId(req.query.serviceId) : undefined;
    const category = typeof req.query.category === 'string' && req.query.category.trim() ? req.query.category.trim() : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : undefined;
    const minPrice = req.query.minPrice !== undefined && req.query.minPrice !== '' ? Number(req.query.minPrice) : undefined;
    const maxPrice = req.query.maxPrice !== undefined && req.query.maxPrice !== '' ? Number(req.query.maxPrice) : undefined;
    const minRating = req.query.minRating !== undefined && req.query.minRating !== '' ? Number(req.query.minRating) : undefined;
    const availableOnly = req.query.availableOnly !== 'false';

    const filters = {
      cityId: cityId || undefined,
      serviceAreaId: serviceAreaId || undefined,
      serviceId: serviceId || undefined,
      category,
      q,
      minPrice: Number.isFinite(minPrice) ? minPrice : undefined,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
      minRating: Number.isFinite(minRating) ? minRating : undefined,
      availableOnly,
    };
    const providers = mysqlStore
      ? await mysqlStore.listPublicProviders(filters)
      : demoStore.listPublicProviders(filters);
    res.json({ providers });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.get('/providers/:id', async (req, res) => {
  try {
    const providerId = asId(req.params.id);
    if (!providerId) return res.status(400).json({ error: 'Invalid provider ID.' });
    const profile = mysqlStore
      ? await mysqlStore.getPublicProviderProfile(providerId)
      : demoStore.getPublicProviderProfile(providerId);
    if (!profile) return res.status(404).json({ error: 'Verified provider profile not found.' });
    return res.json({ provider: profile });
  } catch (err) {
    return fail(res, 500, err);
  }
});

router.get('/search', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const cityId = req.query.cityId ? asId(req.query.cityId) : null;
    const serviceAreaId = req.query.serviceAreaId ? asId(req.query.serviceAreaId) : null;
    const limitRaw = req.query.limit ? Number(req.query.limit) : 8;
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(20, Math.floor(limitRaw))) : 8;

    const allServices = mysqlStore
      ? await mysqlStore.listServicesForLocation(cityId)
      : demoStore.listServicesForLocation(cityId, serviceAreaId);
    const activeServices = allServices.filter((s) => s.isActive);
    const popularSearches = derivePopularSearchTerms(activeServices);

    const allProviders = mysqlStore
      ? await mysqlStore.listPublicProviders({
          cityId: cityId || undefined,
          serviceAreaId: serviceAreaId || undefined,
          availableOnly: false,
        })
      : demoStore.listPublicProviders({
          cityId: cityId || undefined,
          serviceAreaId: serviceAreaId || undefined,
          availableOnly: false,
        });

    const services = searchCatalogServices(activeServices, q, limit);
    const providers = q ? searchCatalogProviders(allProviders, q, 6) : allProviders.slice(0, 4);
    const categories = q
      ? Array.from(new Set(services.map((s) => s.category))).slice(0, 4)
      : MARKETPLACE_CATEGORIES.slice(0, 4);

    return res.json({
      query: q,
      services,
      providers,
      categories,
      popularSearches,
    });
  } catch (err) {
    return fail(res, 500, err);
  }
});

// Public or signed-in unavailable-area request
router.post('/service-area-requests', async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        requesterName: z.string().trim().min(2).max(120),
        requesterPhone: z.string().trim().min(8).max(24),
        cityId: z.coerce.number().int().positive().nullable().optional(),
        cityName: z.string().trim().min(2).max(100),
        serviceAreaId: z.coerce.number().int().positive().nullable().optional(),
        areaName: z.string().trim().min(2).max(120),
        serviceId: z.coerce.number().int().positive().nullable().optional(),
        serviceName: z.string().trim().min(2).max(140),
        notes: z.string().trim().max(500).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please complete your request details.' });
    }
    const created = mysqlStore
      ? await mysqlStore.createServiceAreaRequest(req.user || null, parsed.data)
      : demoStore.createServiceAreaRequest(req.user || null, parsed.data);
    res.status(201).json({ request: created });
  } catch (err) {
    fail(res, 400, err);
  }
});

function checkStoreUploadAccess(user: SafeUser, uploadUrl: string) {
  return mysqlStore
    ? mysqlStore.checkUploadAccess(user, uploadUrl)
    : demoStore.checkUploadAccess(user, uploadUrl);
}

function checkStoreUploadOwner(uploadUrl: string) {
  return mysqlStore
    ? mysqlStore.getUploadOwner(uploadUrl)
    : demoStore.getUploadOwner(uploadUrl);
}

async function authorizeUploadUrl(user: SafeUser, rawUrl: string | null | undefined): Promise<boolean> {
  return canUserAccessUpload(user, rawUrl, checkStoreUploadAccess, checkStoreUploadOwner);
}

// ---------- Authenticated File Serving (Path Traversal & Ownership Safe) ----------
router.get('/uploads/:filename', requireAuth, async (req: AuthRequest, res) => {
  try {
    const filename = String(req.params.filename || '');
    const ext = path.extname(filename).toLowerCase();
    const resolved = safeUploadPath(filename);
    if (!resolved || !ALLOWED_UPLOAD_EXTENSIONS.has(ext) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'File not found.' });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.user!.role === 'admin') {
      return res.sendFile(resolved);
    }

    const uploadUrl = `/api/uploads/${filename}`;
    const decision = await checkStoreUploadAccess(req.user!, uploadUrl);
    if (decision === 'allow') {
      return res.sendFile(resolved);
    }
    if (decision === 'unlinked') {
      const ownerId = getPendingUploadOwner(filename) ?? (await checkStoreUploadOwner(uploadUrl));
      if (ownerId === req.user!.id) {
        return res.sendFile(resolved);
      }
    }
    return res.status(403).json({ error: 'You do not have permission to access this file.' });
  } catch (err) {
    return fail(res, 500, err);
  }
});

router.post('/upload-photo', requireAuth, uploadImage.single('photo'), async (req: AuthRequest, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a valid JPG, PNG, or WebP image (max 5 MB).' });
    }
    const url = `/api/uploads/${req.file.filename}`;
    registerPendingUpload(req.file.filename, req.user!.id);
    if (mysqlStore) {
      await mysqlStore.registerUploadedFile(req.user!.id, req.file.filename, url, req.file.mimetype, req.file.size);
    } else {
      demoStore.registerUploadedFile(req.user!.id, url, req.file.mimetype);
    }
    return res.status(201).json({ url });
  } catch (err) {
    return fail(res, 500, err);
  }
});

// ---------- Notifications ----------
router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const items = mysqlStore
      ? await mysqlStore.listNotifications(req.user!.id)
      : demoStore.notifications.filter((n) => n.userId === req.user!.id);
    res.json({ notifications: items });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.post('/notifications/mark-read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = req.body?.id ? Number(req.body.id) : undefined;
    if (mysqlStore) {
      await mysqlStore.markNotificationRead(req.user!.id, id);
    } else {
      demoStore.notifications.forEach((n) => {
        if (n.userId === req.user!.id && (!id || n.id === id)) n.isRead = true;
      });
    }
    res.json({ ok: true });
  } catch (err) {
    fail(res, 500, err);
  }
});

// ---------- Customer Routes (Strictly Own Records) ----------
const propertySchema = z.object({
  label: z.string().trim().min(2).max(120),
  propertyType: z.enum(['independent_house', 'apartment', 'duplex', 'commercial', 'vacant_plot']),
  areaSqft: z.coerce.number().int().min(100).max(200000),
  bedrooms: z.coerce.number().int().min(0).max(25),
  occupancyStatus: z.enum(['occupied_self', 'rented', 'vacant']),
  addressLine: z.string().trim().min(4).max(255),
  locality: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80).default('Dibrugarh'),
  cityId: z.coerce.number().int().positive().nullable().optional(),
  serviceAreaId: z.coerce.number().int().positive().nullable().optional(),
  pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit Indian pincode'),
  notes: z.string().trim().max(500).default(''),
  photoUrl: z.string().trim().max(255).nullable().optional(),
});

router.get('/customer/overview', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.id;
    const [properties, bookings, subscriptions, inspections, invoices, complaints, notifications] = mysqlStore
      ? await Promise.all([
          mysqlStore.listProperties(uid),
          mysqlStore.listBookings({ customerId: uid }),
          mysqlStore.listSubscriptions(uid),
          mysqlStore.listInspections({ customerId: uid }),
          mysqlStore.listInvoices(uid),
          mysqlStore.listComplaints(uid),
          mysqlStore.listNotifications(uid),
        ])
      : [
          demoStore.properties.filter((p) => p.customerId === uid),
          demoStore.bookings.filter((b) => b.customerId === uid),
          demoStore.subscriptions.filter((s) => s.customerId === uid),
          demoStore.inspections.filter((r) => r.customerId === uid),
          demoStore.invoices.filter((i) => i.customerId === uid),
          demoStore.complaints.filter((c) => c.customerId === uid),
          demoStore.notifications.filter((n) => n.userId === uid),
        ];
    res.json({ properties, bookings, subscriptions, inspections, invoices, complaints, notifications });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.post('/customer/properties', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const parsed = propertySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid property details.' });
    if (!(await authorizeUploadUrl(req.user!, parsed.data.photoUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this photo.' });
    }
    const data = {
      ...parsed.data,
      cityId: parsed.data.cityId ?? null,
      serviceAreaId: parsed.data.serviceAreaId ?? null,
      photoUrl: parsed.data.photoUrl || null,
    };
    const created = mysqlStore
      ? await mysqlStore.createProperty(req.user!, data)
      : demoStore.createProperty(req.user!, data);
    res.status(201).json({ property: created });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.get('/customer/properties/:id', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid property ID.' });
    const list = mysqlStore
      ? await mysqlStore.listProperties(req.user!.id)
      : demoStore.properties.filter((p) => p.customerId === req.user!.id);
    const property = list.find((p) => p.id === id);
    if (!property) return res.status(404).json({ error: 'Property not found.' });
    res.json({ property });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.put('/customer/properties/:id', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid property ID.' });
    const parsed = propertySchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid property details.' });
    if (!(await authorizeUploadUrl(req.user!, parsed.data.photoUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this photo.' });
    }
    const updated = mysqlStore
      ? await mysqlStore.updateProperty(req.user!, id, parsed.data)
      : demoStore.updateProperty(req.user!, id, parsed.data);
    if (!updated) return res.status(404).json({ error: 'Property not found.' });
    res.json({ property: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.delete('/customer/properties/:id', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid property ID.' });
    const deleted = mysqlStore
      ? await mysqlStore.deleteProperty(req.user!, id)
      : demoStore.deleteProperty(req.user!, id);
    if (!deleted) return res.status(404).json({ error: 'Property not found.' });
    res.json({ ok: true });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.get('/customer/bookings/:id', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const list = mysqlStore
      ? await mysqlStore.listBookings({ customerId: req.user!.id })
      : demoStore.bookings.filter((b) => b.customerId === req.user!.id);
    const booking = list.find((b) => b.id === id);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    res.json({ booking });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.get('/customer/inspections/:id', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid inspection report ID.' });
    const list = mysqlStore
      ? await mysqlStore.listInspections({ customerId: req.user!.id })
      : demoStore.inspections.filter((r) => r.customerId === req.user!.id);
    const report = list.find((r) => r.id === id);
    if (!report) return res.status(404).json({ error: 'Inspection report not found.' });
    res.json({ report });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.get('/customer/invoices/:id', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid invoice ID.' });
    const list = mysqlStore
      ? await mysqlStore.listInvoices(req.user!.id)
      : demoStore.invoices.filter((i) => i.customerId === req.user!.id);
    const invoice = list.find((i) => i.id === id);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
    res.json({ invoice });
  } catch (err) {
    fail(res, 500, err);
  }
});

const bookingCreateSchema = z.object({
  propertyId: z.coerce.number().int().positive(),
  serviceId: z.coerce.number().int().positive(),
  preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  preferredSlot: z.string().trim().min(3).max(40),
  customerNotes: z.string().trim().max(600).default(''),
  preferredProviderId: z.coerce.number().int().positive().nullable().optional(),
  problemDescription: z.string().trim().max(1200).optional(),
  partsExpectation: z.enum(['yes', 'no', 'unsure']).optional(),
  knownPartName: z.string().trim().max(200).nullable().optional(),
  requirementPhotoUrl: z.string().trim().max(500).nullable().optional(),
});

router.post('/customer/bookings', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const maintenance = await getMaintenanceStatus();
    if (maintenance.enabled) {
      return res.status(503).json({
        error: maintenance.message || 'Bookings are temporarily paused for scheduled maintenance.',
        code: 'MAINTENANCE_MODE',
      });
    }
    const parsed = bookingCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please select a property, service, date, and time slot.' });
    if (!(await authorizeUploadUrl(req.user!, parsed.data.requirementPhotoUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach the selected requirement photo.' });
    }
    const runCreate = async () => {
      if (parsed.data.preferredProviderId) {
        await assertProviderSlotAvailable(
          parsed.data.preferredProviderId,
          parsed.data.preferredDate,
          parsed.data.preferredSlot
        );
      }
      return mysqlStore
        ? await mysqlStore.createBooking(req.user!, parsed.data)
        : demoStore.createBooking(req.user!, parsed.data);
    };
    const booking = parsed.data.preferredProviderId
      ? await withBookingSlotLock(
          parsed.data.preferredProviderId,
          parsed.data.preferredDate,
          parsed.data.preferredSlot,
          runCreate
        )
      : await runCreate();
    res.status(201).json({ booking });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/customer/bookings/:id/cancel', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const note = String(req.body?.note || 'Cancelled by customer').slice(0, 240);
    const updated = mysqlStore
      ? await mysqlStore.updateBookingStatus(req.user!, id, 'Cancelled', note)
      : demoStore.updateBookingStatus(req.user!, id, 'Cancelled', note);
    res.json({ booking: updated });
  } catch (err) {
    fail(res, 403, err);
  }
});

router.post('/customer/bookings/:id/review', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z
      .object({ rating: z.coerce.number().int().min(1).max(5), comment: z.string().trim().max(500).default('') })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please pick a rating from 1 to 5.' });
    if (mysqlStore) {
      await mysqlStore.addReview(req.user!, id, parsed.data.rating, parsed.data.comment);
    } else {
      demoStore.addReview(req.user!, id, parsed.data.rating, parsed.data.comment);
    }
    res.json({ ok: true });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/customer/subscriptions', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const maintenance = await getMaintenanceStatus();
    if (maintenance.enabled) {
      return res.status(503).json({
        error: maintenance.message || 'New subscriptions are temporarily paused for scheduled maintenance.',
        code: 'MAINTENANCE_MODE',
      });
    }
    const parsed = z
      .object({
        propertyId: z.coerce.number().int().positive(),
        planId: z.coerce.number().int().positive(),
        paymentMethod: z.enum(['upi_manual', 'cash']),
        paymentReference: z.string().trim().max(120).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid subscription details.' });
    const sub = mysqlStore
      ? await mysqlStore.createSubscription(req.user!, parsed.data as { propertyId: number; planId: number; paymentMethod: PaymentMethod; paymentReference: string })
      : demoStore.createSubscription(req.user!, parsed.data as { propertyId: number; planId: number; paymentMethod: PaymentMethod; paymentReference: string });
    res.status(201).json({ subscription: sub });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/customer/invoices/:id/pay', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid invoice ID.' });
    const parsed = z
      .object({
        method: z.enum(['upi_manual', 'cash']),
        utrOrReference: z.string().trim().min(3).max(120),
        notes: z.string().trim().max(240).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please provide your UPI UTR or cash handover note.' });
    const invoice = mysqlStore
      ? await mysqlStore.submitPayment(req.user!, id, parsed.data.method, parsed.data.utrOrReference, parsed.data.notes)
      : demoStore.submitPayment(req.user!, id, parsed.data.method, parsed.data.utrOrReference, parsed.data.notes);
    res.json({ invoice });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/customer/complaints', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        bookingId: z.coerce.number().int().positive().nullable().optional(),
        subject: z.string().trim().min(3).max(160),
        description: z.string().trim().min(5).max(1000),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please describe your issue.' });
    const complaint = mysqlStore
      ? await mysqlStore.createComplaint(req.user!, { bookingId: parsed.data.bookingId || null, subject: parsed.data.subject, description: parsed.data.description })
      : demoStore.createComplaint(req.user!, { bookingId: parsed.data.bookingId || null, subject: parsed.data.subject, description: parsed.data.description });
    res.status(201).json({ complaint });
  } catch (err) {
    fail(res, 400, err);
  }
});

function resolveEffectiveCommissionForProvider(
  rules: CommissionRuleRecord[],
  providerId: number,
  cityId: number | null | undefined
): EffectiveCommissionInfo {
  const active = rules.filter((r) => r.isActive);
  const resolved = resolveCommissionRule(active, {
    providerId,
    cityId: cityId ?? null,
    category: null,
  });
  const hasProviderOverride = active.some((r) => r.scope === 'provider' && r.providerId === providerId);
  const hasCategoryOverrides =
    !hasProviderOverride &&
    active.some((r) => r.scope === 'category' && (!r.cityId || (cityId !== null && cityId !== undefined && r.cityId === cityId)));
  return {
    platformPercent: resolved.platformPercent,
    providerPercent: resolved.providerPercent,
    description: resolved.description,
    hasCategoryOverrides,
  };
}

function attachEffectiveCommissions(users: SafeUser[], rules: CommissionRuleRecord[]): SafeUser[] {
  return users.map((u) => {
    if (u.role !== 'partner' || !u.partnerProfile) return u;
    return {
      ...u,
      partnerProfile: {
        ...u.partnerProfile,
        effectiveCommission: resolveEffectiveCommissionForProvider(rules, u.id, u.partnerProfile.cityId),
      },
    };
  });
}

// ---------- Provider / Partner Routes (Strictly Own Records) ----------
router.get('/partner/overview', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.id;
    const [jobs, commissions, earnings, payouts, inspections, notifications, commissionRules] = mysqlStore
      ? await Promise.all([
          mysqlStore.listBookings({ partnerId: uid }),
          mysqlStore.listCommissions(uid),
          mysqlStore.listProviderEarnings({ providerId: uid }),
          mysqlStore.listProviderPayouts({ providerId: uid }),
          mysqlStore.listInspections({ inspectorId: uid }),
          mysqlStore.listNotifications(uid),
          mysqlStore.listCommissionRules(),
        ])
      : [
          demoStore.bookings.filter((b) => b.assignedPartnerId === uid),
          demoStore.commissions.filter((c) => c.partnerId === uid),
          demoStore.providerEarnings.filter((e) => e.providerId === uid),
          demoStore.providerPayouts.filter((p) => p.providerId === uid),
          demoStore.inspections.filter((r) => r.inspectorId === uid),
          demoStore.notifications.filter((n) => n.userId === uid),
          demoStore.listCommissionRules(),
        ];
    const reviews = mysqlStore
      ? await mysqlStore.listPartnerReviews(uid)
      : demoStore.listPartnerReviews(uid);
    const effectiveCommission = resolveEffectiveCommissionForProvider(
      commissionRules,
      uid,
      req.user!.partnerProfile?.cityId ?? null
    );
    res.json({
      profile: req.user,
      effectiveCommission,
      jobs,
      commissions,
      earnings,
      payouts,
      inspections,
      notifications,
      reviews,
    });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.get('/partner/finance', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const data = mysqlStore
      ? await mysqlStore.getPartnerFinanceSummary(req.user!.id)
      : demoStore.getPartnerFinanceSummary(req.user!.id);
    res.json(data);
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/partner/payout-requests', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        requestedAmount: z.coerce.number().positive('Requested amount must be greater than zero.'),
        paymentMethod: z.enum(['upi', 'bank_transfer']),
        payoutDestination: z.string().trim().min(3, 'Enter your UPI ID or bank account details.').max(160),
        providerNotes: z.string().trim().max(300).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payout request.' });
    }
    const requestRecord = mysqlStore
      ? await mysqlStore.submitPayoutRequest(req.user!, parsed.data)
      : demoStore.submitPayoutRequest(req.user!, parsed.data);
    res.status(201).json({ payoutRequest: requestRecord });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.put('/partner/marketplace-settings', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        availabilityStatus: z.enum(['available', 'busy', 'offline']).optional(),
        workingHours: z.string().trim().min(5).max(60).optional(),
        serviceAreaIds: z.array(z.coerce.number().int().positive()).max(30).optional(),
        services: z
          .array(
            z.object({
              serviceId: z.coerce.number().int().positive(),
              customPrice: z.coerce.number().min(0).max(500000).nullable(),
              pricingType: z.enum(['fixed', 'minimum', 'quotation']),
              isActive: z.boolean(),
            })
          )
          .max(40)
          .optional(),
        availabilitySlots: z
          .array(
            z.object({
              dayOfWeek: z.coerce.number().int().min(0).max(6),
              startTime: z.string().regex(/^\d{2}:\d{2}$/),
              endTime: z.string().regex(/^\d{2}:\d{2}$/),
              isAvailable: z.boolean(),
            })
          )
          .max(7)
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid provider settings.' });
    const updated = mysqlStore
      ? await mysqlStore.updateProviderMarketplaceSettings(req.user!.id, parsed.data)
      : demoStore.updateProviderMarketplaceSettings(req.user!.id, parsed.data);
    res.json({ profile: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/partner/jobs/:id/accept', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
    if (req.user!.partnerProfile?.approvalStatus !== 'approved') {
      return res.status(403).json({ error: 'Your provider account must be approved before accepting jobs.' });
    }
    const updated = mysqlStore
      ? await mysqlStore.updateBookingStatus(req.user!, id, 'Accepted', 'Accepted by assigned service provider')
      : demoStore.updateBookingStatus(req.user!, id, 'Accepted', 'Accepted by assigned service provider');
    res.json({ job: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/partner/jobs/:id/reject', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
    const reason = String(req.body?.reason || 'Schedule conflict').slice(0, 200);
    const updated = mysqlStore
      ? await mysqlStore.rejectPartnerJob(req.user!, id, reason)
      : demoStore.rejectPartnerJob(req.user!, id, reason);
    res.json({ job: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/partner/jobs/:id/status', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
    const parsed = z
      .object({
        status: z.enum(['In Progress', 'Completed']),
        note: z.string().trim().max(300).default(''),
        completionNotes: z.string().trim().max(1000).optional(),
        beforePhotoUrl: z.string().trim().max(255).nullable().optional(),
        afterPhotoUrl: z.string().trim().max(255).nullable().optional(),
        otpCode: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit completion OTP from the customer.').optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid status update.' });
    }
    if (
      !(await authorizeUploadUrl(req.user!, parsed.data.beforePhotoUrl)) ||
      !(await authorizeUploadUrl(req.user!, parsed.data.afterPhotoUrl))
    ) {
      return res.status(403).json({ error: 'You do not have permission to attach one or more photos.' });
    }

    if (parsed.data.status === 'Completed') {
      if (!parsed.data.otpCode) {
        return res.status(400).json({
          error: 'Customer completion OTP verification is required before marking this job Completed.',
          code: 'COMPLETION_OTP_REQUIRED',
        });
      }
      const result = mysqlStore
        ? await mysqlStore.verifyAndCompleteBookingWithOtp(req.user!, id, parsed.data.otpCode, {
            completionNotes: parsed.data.completionNotes,
            beforePhotoUrl: parsed.data.beforePhotoUrl,
            afterPhotoUrl: parsed.data.afterPhotoUrl,
            ipAddress: req.ip,
          })
        : demoStore.verifyAndCompleteBookingWithOtp(req.user!, id, parsed.data.otpCode, {
            completionNotes: parsed.data.completionNotes,
            beforePhotoUrl: parsed.data.beforePhotoUrl,
            afterPhotoUrl: parsed.data.afterPhotoUrl,
            ipAddress: req.ip,
          });
      return res.json({ job: result.booking, otpSummary: result.otpSummary });
    }

    const updated = mysqlStore
      ? await mysqlStore.updateBookingStatus(req.user!, id, parsed.data.status, parsed.data.note, {
          completionNotes: parsed.data.completionNotes,
          beforePhotoUrl: parsed.data.beforePhotoUrl,
          afterPhotoUrl: parsed.data.afterPhotoUrl,
        })
      : demoStore.updateBookingStatus(req.user!, id, parsed.data.status, parsed.data.note, {
          completionNotes: parsed.data.completionNotes,
          beforePhotoUrl: parsed.data.beforePhotoUrl,
          afterPhotoUrl: parsed.data.afterPhotoUrl,
        });
    res.json({ job: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

// ---------- Stage 5: Secure Job Completion OTP Endpoints ----------

router.post(
  '/partner/jobs/:id/completion-otp/request',
  requireRole('partner'),
  otpRequestRateLimiter,
  async (req: AuthRequest, res) => {
    try {
      const id = asId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
      const parsed = z
        .object({
          beforePhotoUrl: z.string().trim().max(255).nullable().optional(),
          afterPhotoUrl: z.string().trim().max(255).nullable().optional(),
          completionNotes: z.string().trim().max(1000).optional(),
        })
        .safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid completion verification request.' });
      }
      if (
        !(await authorizeUploadUrl(req.user!, parsed.data.beforePhotoUrl)) ||
        !(await authorizeUploadUrl(req.user!, parsed.data.afterPhotoUrl))
      ) {
        return res.status(403).json({ error: 'You do not have permission to attach one or more completion photos.' });
      }
      const result = mysqlStore
        ? await mysqlStore.requestBookingCompletionOtp(req.user!, id, {
            beforePhotoUrl: parsed.data.beforePhotoUrl,
            afterPhotoUrl: parsed.data.afterPhotoUrl,
            completionNotes: parsed.data.completionNotes,
            ipAddress: req.ip,
          })
        : demoStore.requestBookingCompletionOtp(req.user!, id, {
            beforePhotoUrl: parsed.data.beforePhotoUrl,
            afterPhotoUrl: parsed.data.afterPhotoUrl,
            completionNotes: parsed.data.completionNotes,
            ipAddress: req.ip,
          });
      // Security: Never expose the plaintext OTP in provider response
      res.status(201).json({ job: result.booking, otpSummary: result.otpSummary });
    } catch (err) {
      fail(res, 400, err);
    }
  }
);

router.post(
  '/partner/jobs/:id/completion-otp/verify',
  requireRole('partner'),
  otpVerifyRateLimiter,
  async (req: AuthRequest, res) => {
    try {
      const id = asId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
      const parsed = z
        .object({
          otpCode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit completion OTP.'),
          completionNotes: z.string().trim().max(1000).optional(),
          beforePhotoUrl: z.string().trim().max(255).nullable().optional(),
          afterPhotoUrl: z.string().trim().max(255).nullable().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit completion OTP.' });
      }
      if (
        !(await authorizeUploadUrl(req.user!, parsed.data.beforePhotoUrl)) ||
        !(await authorizeUploadUrl(req.user!, parsed.data.afterPhotoUrl))
      ) {
        return res.status(403).json({ error: 'You do not have permission to attach one or more photos.' });
      }
      const result = mysqlStore
        ? await mysqlStore.verifyAndCompleteBookingWithOtp(req.user!, id, parsed.data.otpCode, {
            completionNotes: parsed.data.completionNotes,
            beforePhotoUrl: parsed.data.beforePhotoUrl,
            afterPhotoUrl: parsed.data.afterPhotoUrl,
            ipAddress: req.ip,
          })
        : demoStore.verifyAndCompleteBookingWithOtp(req.user!, id, parsed.data.otpCode, {
            completionNotes: parsed.data.completionNotes,
            beforePhotoUrl: parsed.data.beforePhotoUrl,
            afterPhotoUrl: parsed.data.afterPhotoUrl,
            ipAddress: req.ip,
          });
      res.json({ job: result.booking, otpSummary: result.otpSummary });
    } catch (err) {
      fail(res, 400, err);
    }
  }
);

router.get('/customer/bookings/:id/completion-otp', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const payload = mysqlStore
      ? await mysqlStore.getCustomerCompletionOtp(req.user!, id, { ipAddress: req.ip })
      : demoStore.getCustomerCompletionOtp(req.user!, id, { ipAddress: req.ip });
    res.json({ completionOtp: payload });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post(
  '/customer/bookings/:id/completion-otp/confirm',
  requireRole('customer'),
  otpVerifyRateLimiter,
  async (req: AuthRequest, res) => {
    try {
      const id = asId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
      const parsed = z
        .object({
          otpCode: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit completion OTP.'),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit completion OTP.' });
      }
      const result = mysqlStore
        ? await mysqlStore.verifyAndCompleteBookingWithOtp(req.user!, id, parsed.data.otpCode, {
            ipAddress: req.ip,
          })
        : demoStore.verifyAndCompleteBookingWithOtp(req.user!, id, parsed.data.otpCode, {
            ipAddress: req.ip,
          });
      res.json({ booking: result.booking, otpSummary: result.otpSummary });
    } catch (err) {
      fail(res, 400, err);
    }
  }
);

router.get(
  '/bookings/:id/completion-otp/audit',
  requireRole('customer', 'partner', 'city_admin', 'admin'),
  async (req: AuthRequest, res) => {
    try {
      const id = asId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
      const audit = mysqlStore
        ? await mysqlStore.getCompletionOtpAuditTrail(req.user!, id)
        : demoStore.getCompletionOtpAuditTrail(req.user!, id);
      res.json({ audit });
    } catch (err) {
      fail(res, 400, err);
    }
  }
);

// ---------- Stage 3: Flexible Pricing, Preparation & Estimate Approval Routes ----------

router.get('/bookings/:id/estimates', requireRole('customer', 'partner', 'city_admin', 'admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const bundle = mysqlStore
      ? await mysqlStore.getBookingEstimateBundle(req.user!, id)
      : demoStore.getBookingEstimateBundle(req.user!, id);
    res.json(bundle);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to load estimates.';
    fail(res, msg.startsWith('Forbidden') ? 403 : 404, err);
  }
});

router.post('/partner/jobs/:id/prep-status', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
    const parsed = z
      .object({
        prepStatus: z.enum(['no_parts_expected', 'parts_may_be_required', 'parts_prepared', 'inspection_required']),
        prepNotes: z.string().trim().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please select a valid preparation status.' });
    const updated = mysqlStore
      ? await mysqlStore.updateProviderPrepStatus(req.user!, id, parsed.data)
      : demoStore.updateProviderPrepStatus(req.user!, id, parsed.data);
    res.json({ job: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update preparation status.';
    fail(res, msg.startsWith('Forbidden') ? 403 : 400, err);
  }
});

const estimateItemSchema = z.object({
  chargeType: z.enum(['labour', 'material', 'replacement_part', 'additional_service']),
  description: z.string().trim().min(2, 'Item description is required.').max(240),
  quantity: z.coerce.number().positive('Quantity must be greater than zero.').max(1000),
  unitPrice: z.coerce.number().min(0, 'Unit price cannot be negative.').max(10000000),
  reason: z.string().trim().max(320).optional(),
  isUnavailable: z.boolean().optional(),
  isUnused: z.boolean().optional(),
});

router.post('/partner/jobs/:id/estimates', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
    const parsed = z
      .object({
        inspectionSummary: z.string().trim().min(5, 'Provide a clear inspection summary.').max(1500),
        providerNotes: z.string().trim().max(1000).optional(),
        originalScopeSafe: z.boolean().nullable().optional(),
        items: z.array(estimateItemSchema).min(1, 'Add at least one itemized charge.').max(50),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid estimate details.' });
    }
    const result = mysqlStore
      ? await mysqlStore.submitBookingEstimate(req.user!, id, parsed.data)
      : demoStore.submitBookingEstimate(req.user!, id, parsed.data);
    res.status(201).json({ job: result.booking, estimate: result.estimate });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to submit estimate.';
    fail(res, msg.startsWith('Forbidden') ? 403 : 400, err);
  }
});

router.post('/partner/jobs/:id/unresolved', requireRole('partner'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid job ID.' });
    const reason = String(req.body?.reason || '').trim();
    const updated = mysqlStore
      ? await mysqlStore.markJobUnresolved(req.user!, id, reason)
      : demoStore.markJobUnresolved(req.user!, id, reason);
    res.json({ job: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to mark job unresolved.';
    fail(res, msg.startsWith('Forbidden') ? 403 : 400, err);
  }
});

router.post('/customer/bookings/:id/estimates/:estimateId/respond', requireRole('customer'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    const estimateId = asId(req.params.estimateId);
    if (!id || !estimateId) return res.status(400).json({ error: 'Invalid booking or estimate ID.' });
    const parsed = z
      .object({
        decision: z.enum(['approve', 'reject', 'clarify']),
        comment: z.string().trim().max(1000).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid estimate response.' });
    const result = mysqlStore
      ? await mysqlStore.respondToBookingEstimate(req.user!, id, estimateId, parsed.data)
      : demoStore.respondToBookingEstimate(req.user!, id, estimateId, parsed.data);
    res.json({ booking: result.booking, estimate: result.estimate });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to respond to estimate.';
    fail(res, msg.startsWith('Forbidden') ? 403 : 400, err);
  }
});

const inspectionSchema = z.object({
  bookingId: z.coerce.number().int().positive().nullable().optional(),
  propertyId: z.coerce.number().int().positive(),
  inspectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  overallCondition: z.enum(['Excellent', 'Good', 'Needs Attention', 'Urgent Repair']),
  doorsWindowsStatus: z.string().trim().min(2).max(255),
  electricalIssues: z.string().trim().min(2).max(255),
  plumbingIssues: z.string().trim().min(2).max(255),
  waterLeakageStatus: z.string().trim().min(2).max(255),
  cleanlinessStatus: z.string().trim().min(2).max(255),
  generalObservations: z.string().trim().min(2).max(1200),
  inspectorNotes: z.string().trim().max(1000).default(''),
  photos: z
    .array(z.object({ photoUrl: z.string().trim().min(1).max(255), caption: z.string().trim().max(160).default('') }))
    .max(6)
    .default([]),
});

router.post('/inspections', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    if (req.user!.role === 'partner' && req.user!.partnerProfile?.approvalStatus !== 'approved') {
      return res.status(403).json({ error: 'Only approved providers can submit inspection reports.' });
    }
    const parsed = inspectionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Incomplete inspection form.' });
    for (const ph of parsed.data.photos) {
      if (!(await authorizeUploadUrl(req.user!, ph.photoUrl))) {
        return res.status(403).json({ error: 'You do not have permission to attach one or more inspection photos.' });
      }
    }
    const payload = { ...parsed.data, bookingId: parsed.data.bookingId || null };
    const report = mysqlStore
      ? await mysqlStore.createInspectionReport(req.user!, payload as { bookingId: number | null; propertyId: number; inspectionDate: string; overallCondition: InspectionCondition; doorsWindowsStatus: string; electricalIssues: string; plumbingIssues: string; waterLeakageStatus: string; cleanlinessStatus: string; generalObservations: string; inspectorNotes: string; photos: { photoUrl: string; caption: string }[] })
      : demoStore.createInspectionReport(req.user!, payload as { bookingId: number | null; propertyId: number; inspectionDate: string; overallCondition: InspectionCondition; doorsWindowsStatus: string; electricalIssues: string; plumbingIssues: string; waterLeakageStatus: string; cleanlinessStatus: string; generalObservations: string; inspectorNotes: string; photos: { photoUrl: string; caption: string }[] });
    res.status(201).json({ report });
  } catch (err) {
    fail(res, 400, err);
  }
});

// ---------- Admin & City Admin Routes (Strictly Scoped Server-Side) ----------
router.get('/admin/overview', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const scopedCityId = getScopedCityId(req);
    const isSuper = req.user!.role === 'admin';

    if (mysqlStore) {
      const [
        stats,
        cities,
        cityAdmins,
        cityPricing,
        cityRevenue,
        commissionRules,
        providerEarnings,
        providerPayouts,
        areaRequests,
        customers,
        partners,
        properties,
        bookings,
        services,
        plans,
        subscriptions,
        inspections,
        invoices,
        commissions,
        complaints,
        logs,
      ] = await Promise.all([
        mysqlStore.getOverviewStats(scopedCityId),
        mysqlStore.listCities(isSuper),
        isSuper ? mysqlStore.listCityAdmins() : Promise.resolve([]),
        mysqlStore.listCityServicePricing(scopedCityId ?? undefined),
        mysqlStore.getCityRevenueSummaries(scopedCityId),
        isSuper ? mysqlStore.listCommissionRules() : Promise.resolve([]),
        mysqlStore.listProviderEarnings({ cityId: scopedCityId }),
        mysqlStore.listProviderPayouts({ cityId: scopedCityId }),
        mysqlStore.listServiceAreaRequests(scopedCityId),
        mysqlStore.listUsersByRole('customer', scopedCityId),
        mysqlStore.listUsersByRole('partner', scopedCityId),
        mysqlStore.listProperties(undefined, scopedCityId),
        mysqlStore.listBookings({ cityId: scopedCityId }),
        mysqlStore.listServices(true),
        mysqlStore.listPlans(),
        mysqlStore.listSubscriptions(undefined, scopedCityId),
        mysqlStore.listInspections({ cityId: scopedCityId }),
        mysqlStore.listInvoices(undefined, scopedCityId),
        mysqlStore.listCommissions(undefined, scopedCityId),
        mysqlStore.listComplaints(undefined, scopedCityId),
        isSuper ? mysqlStore.listLogs() : mysqlStore.listLogs(req.user!.id),
      ]);

      const rulesForPartnerDisplay = isSuper ? commissionRules : await mysqlStore.listCommissionRules();
      const partnersWithCommission = attachEffectiveCommissions(partners, rulesForPartnerDisplay);

      return res.json({
        isSuperAdmin: isSuper,
        scopedCityId,
        scopedCityName: req.user!.cityAdminProfile?.cityName || null,
        stats,
        cities: scopedCityId !== null ? cities.filter((c) => c.id === scopedCityId) : cities,
        cityAdmins,
        cityPricing,
        cityRevenue,
        commissionRules,
        providerEarnings,
        providerPayouts,
        areaRequests,
        customers,
        partners: partnersWithCommission,
        properties,
        bookings,
        services,
        plans,
        subscriptions,
        inspections,
        invoices,
        commissions,
        complaints,
        logs,
      });
    }

    const properties = scopedCityId ? demoStore.properties.filter((p) => p.cityId === scopedCityId) : demoStore.properties;
    const bookings = scopedCityId ? demoStore.bookings.filter((b) => b.cityId === scopedCityId) : demoStore.bookings;
    const subscriptions = scopedCityId ? demoStore.subscriptions.filter((s) => s.cityId === scopedCityId) : demoStore.subscriptions;
    const invoices = scopedCityId ? demoStore.invoices.filter((i) => i.cityId === scopedCityId) : demoStore.invoices;
    const complaints = scopedCityId ? demoStore.complaints.filter((c) => c.cityId === scopedCityId) : demoStore.complaints;
    const areaRequests = scopedCityId ? demoStore.serviceAreaRequests.filter((r) => r.cityId === scopedCityId) : demoStore.serviceAreaRequests;

    return res.json({
      isSuperAdmin: isSuper,
      scopedCityId,
      scopedCityName: req.user!.cityAdminProfile?.cityName || null,
      stats: demoStore.getOverviewStats(scopedCityId),
      cities: scopedCityId ? demoStore.listCities(true).filter((c) => c.id === scopedCityId) : demoStore.listCities(true),
      cityAdmins: isSuper ? demoStore.listCityAdmins() : [],
      cityPricing: demoStore.listCityServicePricing(scopedCityId || undefined),
      cityRevenue: demoStore.getCityRevenueSummaries(scopedCityId),
      commissionRules: isSuper ? demoStore.listCommissionRules() : [],
      providerEarnings: scopedCityId
        ? demoStore.providerEarnings.filter((e) => e.cityId === scopedCityId)
        : demoStore.providerEarnings,
      providerPayouts: scopedCityId
        ? demoStore.providerPayouts.filter((p) => p.cityId === scopedCityId)
        : demoStore.providerPayouts,
      areaRequests,
      customers: demoStore.listUsersByRole('customer', scopedCityId),
      partners: attachEffectiveCommissions(
        demoStore.listUsersByRole('partner', scopedCityId),
        demoStore.listCommissionRules()
      ),
      properties,
      bookings,
      services: demoStore.services,
      plans: demoStore.plans,
      subscriptions,
      inspections: scopedCityId
        ? demoStore.inspections.filter((r) => r.cityName === req.user!.cityAdminProfile?.cityName)
        : demoStore.inspections,
      invoices,
      commissions: scopedCityId ? demoStore.commissions.filter((c) => c.cityId === scopedCityId) : demoStore.commissions,
      complaints,
      logs: isSuper ? demoStore.logs : demoStore.logs.filter((l) => l.adminId === req.user!.id),
    });
  } catch (err) {
    fail(res, 500, err);
  }
});

// Cities & Service Areas (Super Admin ONLY)
router.post('/admin/cities', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        id: z.coerce.number().int().positive().nullable().optional(),
        stateId: z.coerce.number().int().positive().optional(),
        name: z.string().trim().min(2).max(100),
        isActive: z.boolean().default(true),
        launchOrder: z.coerce.number().int().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid city details.' });
    const city = mysqlStore
      ? await mysqlStore.upsertCity(req.user!, parsed.data.id || null, parsed.data)
      : demoStore.upsertCity(req.user!, parsed.data.id || null, parsed.data);
    res.json({ city });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/cities/:cityId/areas', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const cityId = asId(req.params.cityId);
    if (!cityId) return res.status(400).json({ error: 'Invalid city ID.' });
    const parsed = z
      .object({
        id: z.coerce.number().int().positive().nullable().optional(),
        name: z.string().trim().min(2).max(120),
        pincodes: z.array(z.string().trim()).default([]),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service area.' });
    const area = mysqlStore
      ? await mysqlStore.addOrUpdateServiceArea(req.user!, cityId, parsed.data.id || null, parsed.data)
      : demoStore.addOrUpdateServiceArea(req.user!, cityId, parsed.data.id || null, parsed.data);
    res.json({ area });
  } catch (err) {
    fail(res, 400, err);
  }
});

// City Admin CRUD (Super Admin ONLY)
router.post('/admin/city-admins', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        fullName: z.string().trim().min(2).max(120),
        email: z.string().trim().email().max(190),
        phone: z.string().trim().min(8).max(24),
        password: z.string().min(8).max(128),
        cityId: z.coerce.number().int().positive(),
        commissionRate: z.coerce.number().min(0).max(50).nullable().optional(),
        permissions: z.object({
          canApproveProviders: z.boolean().default(true),
          canManagePricing: z.boolean().default(false),
          canManageComplaints: z.boolean().default(true),
        }),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid city admin details.' });
    const cityAdmin = mysqlStore
      ? await mysqlStore.createCityAdmin(req.user!, parsed.data)
      : await demoStore.createCityAdmin(req.user!, parsed.data);
    res.status(201).json({ cityAdmin });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.put('/admin/city-admins/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid City Admin ID.' });
    const parsed = z
      .object({
        cityId: z.coerce.number().int().positive().optional(),
        isActive: z.boolean().optional(),
        commissionRate: z.coerce.number().min(0).max(50).nullable().optional(),
        permissions: z
          .object({
            canApproveProviders: z.boolean(),
            canManagePricing: z.boolean(),
            canManageComplaints: z.boolean(),
          })
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid update payload.' });
    const cityAdmin = mysqlStore
      ? await mysqlStore.updateCityAdmin(req.user!, id, parsed.data)
      : demoStore.updateCityAdmin(req.user!, id, parsed.data);
    res.json({ cityAdmin });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.delete('/admin/city-admins/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid City Admin ID.' });
    const ok = mysqlStore
      ? await mysqlStore.deleteCityAdmin(req.user!, id)
      : demoStore.deleteCityAdmin(req.user!, id);
    if (!ok) return res.status(404).json({ error: 'City Admin not found.' });
    res.json({ ok: true });
  } catch (err) {
    fail(res, 400, err);
  }
});

// City-Specific Service Pricing & Availability (Super Admin OR authorized City Admin for own city)
router.put('/admin/city-pricing', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        cityId: z.coerce.number().int().positive(),
        serviceId: z.coerce.number().int().positive(),
        isAvailable: z.boolean(),
        startingPrice: z.coerce.number().min(0).max(500000),
        pricingType: z.enum(['fixed', 'minimum', 'quotation']),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid city pricing update.' });
    if (req.user!.role === 'city_admin') {
      if (!req.user!.cityAdminProfile?.permissions.canManagePricing) {
        return res.status(403).json({ error: 'You are not authorized to edit city pricing.' });
      }
      if (parsed.data.cityId !== req.user!.cityAdminProfile.cityId) {
        return res.status(403).json({ error: 'Forbidden: You can only edit pricing for your assigned city.' });
      }
    }
    const row = mysqlStore
      ? await mysqlStore.upsertCityServicePricing(req.user!, parsed.data as { cityId: number; serviceId: number; isAvailable: boolean; startingPrice: number; pricingType: PricingType })
      : demoStore.upsertCityServicePricing(req.user!, parsed.data as { cityId: number; serviceId: number; isAvailable: boolean; startingPrice: number; pricingType: PricingType });
    res.json({ pricing: row });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Commission Rules (Super Admin ONLY)
router.post('/admin/commission-rules', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        id: z.coerce.number().int().positive().nullable().optional(),
        scope: z.enum(['global', 'city', 'category', 'provider']),
        cityId: z.coerce.number().int().positive().nullable().optional(),
        category: z.string().trim().max(80).nullable().optional(),
        providerId: z.coerce.number().int().positive().nullable().optional(),
        platformPercent: z.coerce.number().min(0).max(60),
        label: z.string().trim().min(3).max(160),
        isActive: z.boolean().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid commission rule.' });
    const rule = mysqlStore
      ? await mysqlStore.upsertCommissionRule(req.user!, parsed.data.id || null, parsed.data as { scope: CommissionScope; cityId?: number | null; category?: string | null; providerId?: number | null; platformPercent: number; label: string; isActive: boolean })
      : demoStore.upsertCommissionRule(req.user!, parsed.data.id || null, parsed.data as { scope: CommissionScope; cityId?: number | null; category?: string | null; providerId?: number | null; platformPercent: number; label: string; isActive: boolean });
    res.json({ rule });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.delete('/admin/commission-rules/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid rule ID.' });
    const ok = mysqlStore
      ? await mysqlStore.deleteCommissionRule(req.user!, id)
      : demoStore.deleteCommissionRule(req.user!, id);
    if (!ok) return res.status(404).json({ error: 'Commission rule not found.' });
    res.json({ ok: true });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Confirmed Manual Provider Payouts (Super Admin ONLY — requires actual payment reference!)
router.post('/admin/payouts', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        providerId: z.coerce.number().int().positive(),
        earningIds: z.array(z.coerce.number().int().positive()).min(1, 'Select at least one pending earning.'),
        paymentMethod: z.enum(['upi', 'bank_transfer', 'cash']),
        paymentReference: z.string().trim().min(4, 'Actual payment confirmation reference (UTR / transfer ID / receipt #) is required.'),
        receiptUrl: z.string().trim().min(1, 'Uploaded payment proof / receipt is required to record a payout.').max(255),
        notes: z.string().trim().max(255).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payout details.' });
    if (!(await authorizeUploadUrl(req.user!, parsed.data.receiptUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this receipt.' });
    }
    const payout = mysqlStore
      ? await mysqlStore.recordProviderPayout(req.user!, parsed.data as { providerId: number; earningIds: number[]; paymentMethod: PayoutMethod; paymentReference: string; receiptUrl: string; notes: string })
      : demoStore.recordProviderPayout(req.user!, parsed.data as { providerId: number; earningIds: number[]; paymentMethod: PayoutMethod; paymentReference: string; receiptUrl: string; notes: string });
    res.status(201).json({ payout });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Service Area Expansion Requests
router.put('/admin/area-requests/:id', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid request ID.' });
    const status = String(req.body?.status || '') as ServiceAreaRequestStatus;
    if (!['Open', 'Reviewed', 'Launched'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    if (req.user!.role === 'city_admin') {
      const existing = mysqlStore
        ? (await mysqlStore.listServiceAreaRequests(null)).find((r) => r.id === id)
        : demoStore.serviceAreaRequests.find((r) => r.id === id);
      if (!existing || existing.cityId !== req.user!.cityAdminProfile?.cityId) {
        return res.status(403).json({ error: 'Forbidden: Area request belongs to another city.' });
      }
    }
    const updated = mysqlStore
      ? await mysqlStore.updateServiceAreaRequestStatus(req.user!, id, status)
      : demoStore.updateServiceAreaRequestStatus(req.user!, id, status);
    res.json({ request: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Legacy Location Review Fix (Super Admin ONLY)
router.post('/admin/legacy-location', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        entityType: z.enum(['property', 'booking', 'partner']),
        entityId: z.coerce.number().int().positive(),
        cityId: z.coerce.number().int().positive(),
        serviceAreaId: z.coerce.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid location assignment.' });
    if (mysqlStore) {
      await mysqlStore.assignLegacyLocation(req.user!, parsed.data.entityType, parsed.data.entityId, parsed.data.cityId, parsed.data.serviceAreaId ?? null);
    } else {
      demoStore.assignLegacyLocation(req.user!, parsed.data.entityType, parsed.data.entityId, parsed.data.cityId, parsed.data.serviceAreaId ?? null);
    }
    res.json({ ok: true });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Provider Approval (Super Admin or authorized City Admin scoped strictly to their city)
router.post('/admin/partners/:id/approval', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid provider ID.' });
    const parsed = z
      .object({
        status: z.enum(['pending', 'approved', 'rejected', 'suspended']),
        commissionRate: z.coerce.number().min(0).max(50).optional(),
        approvedAreaIds: z.array(z.coerce.number().int().positive()).optional(),
        assignCityId: z.coerce.number().int().positive().nullable().optional(),
        remarks: z.string().trim().max(360).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid approval update.' });
    const updated = mysqlStore
      ? await mysqlStore.updatePartnerApproval(
          req.user!,
          id,
          parsed.data.status as PartnerApprovalStatus,
          parsed.data.commissionRate,
          parsed.data.approvedAreaIds,
          parsed.data.assignCityId,
          parsed.data.remarks
        )
      : demoStore.updatePartnerApproval(
          req.user!,
          id,
          parsed.data.status as PartnerApprovalStatus,
          parsed.data.commissionRate,
          parsed.data.approvedAreaIds,
          parsed.data.assignCityId,
          parsed.data.remarks
        );
    if (!updated) return res.status(404).json({ error: 'Provider not found.' });
    res.json({ partner: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Phase 4: Provider Full Profile Detail
router.get('/admin/providers/:id/profile', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid provider ID.' });
    const profile = mysqlStore
      ? await mysqlStore.getProviderProfileDetail(req.user!, id)
      : demoStore.getProviderProfileDetail(req.user!, id);
    res.json({ detail: profile });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Phase 2: Booking Detail & Super Admin Exceptional Corrections
router.get('/admin/bookings/:id', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const booking = mysqlStore
      ? await mysqlStore.getBookingDetail(req.user!, id)
      : demoStore.getBookingDetail(req.user!, id);
    res.json({ booking });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/bookings/:id/correct', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z
      .object({
        correctionType: z.enum(['status_reopen', 'amount_adjustment', 'notes_correction', 'metadata_correction']),
        reason: z.string().trim().min(5, 'Reason (minimum 5 characters) is required.').max(500),
        newStatus: z.enum(['Pending', 'Confirmed', 'Partner Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled', 'Rejected']).optional(),
        quotedAmount: z.coerce.number().min(0).max(500000).optional(),
        completionNotes: z.string().trim().max(1000).optional(),
        preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        preferredSlot: z.string().trim().min(3).max(40).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid correction request.' });
    }
    const booking = mysqlStore
      ? await mysqlStore.correctCompletedBooking(req.user!, id, parsed.data)
      : demoStore.correctCompletedBooking(req.user!, id, parsed.data);
    res.json({ booking });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Automatic Provider Suggestions for a Booking
router.get('/admin/bookings/:id/suggestions', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    if (req.user!.role === 'city_admin') {
      const assignedCityId = req.user!.cityAdminProfile?.cityId ?? -1;
      if (mysqlStore) {
        const list = await mysqlStore.listBookings({ bookingId: id });
        if (!list.length || list[0].cityId !== assignedCityId) {
          return res.status(403).json({ error: 'Forbidden: Booking belongs to another city.' });
        }
      } else {
        const booking = demoStore.bookings.find((b) => b.id === id);
        if (!booking || booking.cityId !== assignedCityId) {
          return res.status(403).json({ error: 'Forbidden: Booking belongs to another city.' });
        }
      }
    }
    const suggestions = mysqlStore
      ? await mysqlStore.suggestProvidersForBooking(id)
      : demoStore.suggestProvidersForBooking(id);
    res.json({ suggestions });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/bookings/:id/assign', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const partnerId = Number(req.body?.partnerId);
    if (!Number.isInteger(partnerId) || partnerId <= 0) return res.status(400).json({ error: 'Select a valid provider.' });
    const note = String(req.body?.note || '').slice(0, 240);
    const updated = mysqlStore
      ? await mysqlStore.assignPartner(req.user!, id, partnerId, note || undefined)
      : demoStore.assignPartner(req.user!, id, partnerId, note || undefined);
    res.json({ booking: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/bookings/:id/status', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const status = String(req.body?.status || '') as BookingStatus;
    if (!BOOKING_STATUS_FLOW.includes(status)) return res.status(400).json({ error: 'Invalid booking status.' });
    if (status === 'Completed') {
      return res.status(400).json({
        error: 'Bookings can only be marked Completed after customer completion OTP verification.',
        code: 'COMPLETION_OTP_REQUIRED',
      });
    }
    const note = String(req.body?.note || '').slice(0, 240);
    const updated = mysqlStore
      ? await mysqlStore.updateBookingStatus(req.user!, id, status, note || undefined)
      : demoStore.updateBookingStatus(req.user!, id, status, note || undefined);
    res.json({ booking: updated });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Master Service Catalog (Super Admin ONLY)
const serviceSchema = z.object({
  id: z.coerce.number().int().positive().nullable().optional(),
  slug: z.string().trim().min(2).max(120).optional(),
  name: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(80),
  summary: z.string().trim().min(5).max(260),
  description: z.string().trim().min(5).max(1500),
  basePrice: z.coerce.number().min(0).max(500000),
  priceUnit: z.string().trim().min(1).max(40),
  pricingType: z.enum(['fixed', 'minimum', 'quotation']).default('fixed'),
  durationLabel: z.string().trim().min(1).max(40),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().default(10),
  imageUrl: z.string().trim().max(255).nullable().optional(),
});

router.post('/admin/services', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = serviceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service details.' });
    const slug = parsed.data.slug || parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const serviceData = {
      slug,
      name: parsed.data.name,
      category: parsed.data.category,
      summary: parsed.data.summary,
      description: parsed.data.description,
      basePrice: parsed.data.basePrice,
      priceUnit: parsed.data.priceUnit,
      pricingType: parsed.data.pricingType,
      durationLabel: parsed.data.durationLabel,
      isActive: parsed.data.isActive,
      sortOrder: parsed.data.sortOrder,
      imageUrl: parsed.data.imageUrl || null,
    };
    const service = mysqlStore
      ? await mysqlStore.upsertService(req.user!, parsed.data.id || null, serviceData)
      : demoStore.upsertService(req.user!, parsed.data.id || null, serviceData);
    res.json({ service });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.delete('/admin/services/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid service ID.' });
    const disabled = mysqlStore
      ? await mysqlStore.disableService(req.user!, id)
      : demoStore.disableService(req.user!, id);
    if (!disabled) return res.status(404).json({ error: 'Service not found.' });
    res.json({ ok: true });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.put('/admin/plans/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid plan ID.' });
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(120).optional(),
        tagline: z.string().trim().min(4).max(220).optional(),
        priceMin: z.coerce.number().min(0).optional(),
        priceMax: z.coerce.number().min(0).optional(),
        defaultMonthlyPrice: z.coerce.number().min(0).optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid plan update.' });
    const plan = mysqlStore
      ? await mysqlStore.updatePlan(req.user!, id, parsed.data)
      : demoStore.updatePlan(req.user!, id, parsed.data);
    res.json({ plan });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.put('/admin/subscriptions/:id/status', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid subscription ID.' });
    const status = String(req.body?.status || '') as SubscriptionStatus;
    if (!['Pending Payment', 'Active', 'Paused', 'Cancelled'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    const sub = mysqlStore
      ? await mysqlStore.updateSubscriptionStatus(req.user!, id, status)
      : demoStore.updateSubscriptionStatus(req.user!, id, status);
    if (!sub) return res.status(404).json({ error: 'Subscription not found.' });
    res.json({ subscription: sub });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/invoices/:invoiceId/payments/:paymentId/verify', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const invoiceId = asId(req.params.invoiceId);
    const paymentId = asId(req.params.paymentId);
    if (!invoiceId || !paymentId) return res.status(400).json({ error: 'Invalid invoice or payment ID.' });
    const approve = Boolean(req.body?.approve);
    const notes = String(req.body?.notes || '').slice(0, 240);
    const invoice = mysqlStore
      ? await mysqlStore.verifyPayment(req.user!, invoiceId, paymentId, approve, notes)
      : demoStore.verifyPayment(req.user!, invoiceId, paymentId, approve, notes);
    res.json({ invoice });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/commissions/:id/mark-paid', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid commission ID.' });
    const commission = mysqlStore
      ? await mysqlStore.markCommissionPaid(req.user!, id)
      : demoStore.markCommissionPaid(req.user!, id);
    res.json({ commission });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.put('/admin/complaints/:id', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid complaint ID.' });
    const parsed = z
      .object({
        status: z.enum(['Open', 'In Review', 'Resolved', 'Closed']),
        adminResponse: z.string().trim().max(1000).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid complaint update.' });
    if (req.user!.role === 'city_admin' && !req.user!.cityAdminProfile?.permissions.canManageComplaints) {
      return res.status(403).json({ error: 'You are not authorized to manage complaints.' });
    }
    const complaint = mysqlStore
      ? await mysqlStore.resolveComplaint(req.user!, id, parsed.data.status as ComplaintStatus, parsed.data.adminResponse)
      : demoStore.resolveComplaint(req.user!, id, parsed.data.status as ComplaintStatus, parsed.data.adminResponse);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found.' });
    res.json({ complaint });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Phase 5: Admin Review Moderation
router.get('/admin/reviews', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const scopedCityId = getScopedCityId(req);
    const reviews = mysqlStore
      ? await mysqlStore.listReviewsForAdmin(scopedCityId)
      : demoStore.listReviewsForAdmin(scopedCityId);
    res.json({ reviews });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/reviews/:id/moderate', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid review ID.' });
    const parsed = z
      .object({
        action: z.enum(['approve', 'hide', 'reject']),
        remarks: z.string().trim().max(360).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid moderation action.' });
    const review = mysqlStore
      ? await mysqlStore.moderateReview(req.user!, id, parsed.data.action, parsed.data.remarks)
      : demoStore.moderateReview(req.user!, id, parsed.data.action, parsed.data.remarks);
    res.json({ review });
  } catch (err) {
    fail(res, 400, err);
  }
});

// Phase 6 & 7: Central Finance Hub, Cash Collections, Payout Requests & Area Manager Commissions
router.get('/admin/finance', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const finance = mysqlStore
      ? await mysqlStore.getFinanceOverview(req.user!)
      : demoStore.getFinanceOverview(req.user!);
    res.json({ finance });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.get('/admin/manager-finance', requireRole('city_admin', 'admin'), async (req: AuthRequest, res) => {
  try {
    const result = mysqlStore
      ? await mysqlStore.getManagerFinanceSelf(req.user!)
      : demoStore.getManagerFinanceSelf(req.user!);
    res.json(result);
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/cash-collections', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        providerId: z.coerce.number().int().positive(),
        amount: z.coerce.number().positive('Collection amount must be greater than zero.'),
        paymentMethod: z.enum(['cash', 'upi', 'bank_transfer']),
        receiptNumber: z.string().trim().min(3, 'Receipt / reference number is required.').max(120),
        receiptUrl: z.string().trim().min(1, 'Payment receipt proof is required.').max(255),
        notes: z.string().trim().max(300).default(''),
        liabilityIds: z.array(z.coerce.number().int().positive()).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid cash collection details.' });
    if (!(await authorizeUploadUrl(req.user!, parsed.data.receiptUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this receipt.' });
    }
    const collection = mysqlStore
      ? await mysqlStore.recordCashCollection(req.user!, parsed.data)
      : demoStore.recordCashCollection(req.user!, parsed.data);
    res.status(201).json({ collection });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.put('/admin/manager-commission/city/:cityId', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const cityId = asId(req.params.cityId);
    if (!cityId) return res.status(400).json({ error: 'Invalid city ID.' });
    const parsed = z.object({ commissionPercent: z.coerce.number().min(0).max(50) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Commission rate must be between 0% and 50%.' });
    const rate = mysqlStore
      ? await mysqlStore.setCityManagerCommissionRate(req.user!, cityId, parsed.data.commissionPercent)
      : demoStore.setCityManagerCommissionRate(req.user!, cityId, parsed.data.commissionPercent);
    res.json({ rate });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.put('/admin/manager-commission/manager/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid City Admin ID.' });
    const parsed = z.object({ commissionPercent: z.coerce.number().min(0).max(50).nullable() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Commission rate must be between 0% and 50% (or null).' });
    const cityAdmin = mysqlStore
      ? await mysqlStore.setManagerCommissionRate(req.user!, id, parsed.data.commissionPercent)
      : demoStore.setManagerCommissionRate(req.user!, id, parsed.data.commissionPercent);
    res.json({ cityAdmin });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/manager-commission/settlements', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        cityAdminId: z.coerce.number().int().positive(),
        amount: z.coerce.number().positive('Settlement amount must be greater than zero.'),
        paymentMethod: z.enum(['upi', 'bank_transfer', 'cash']),
        paymentReference: z.string().trim().min(4, 'Valid payment reference is required.').max(120),
        receiptUrl: z.string().trim().min(1, 'Payment receipt upload is required.').max(255),
        notes: z.string().trim().max(300).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid manager settlement.' });
    if (!(await authorizeUploadUrl(req.user!, parsed.data.receiptUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this receipt.' });
    }
    const settlement = mysqlStore
      ? await mysqlStore.recordManagerCommissionSettlement(req.user!, parsed.data)
      : demoStore.recordManagerCommissionSettlement(req.user!, parsed.data);
    res.status(201).json({ settlement });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/payout-requests/:id/action', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid payout request ID.' });
    const parsed = z
      .object({
        action: z.enum(['approve', 'processing', 'mark_paid', 'reject', 'fail']),
        adminRemarks: z.string().trim().max(360).optional(),
        paymentReference: z.string().trim().max(120).optional(),
        receiptUrl: z.string().trim().max(255).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid payout action.' });
    if (parsed.data.receiptUrl && !(await authorizeUploadUrl(req.user!, parsed.data.receiptUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this receipt.' });
    }
    const payoutRequest = mysqlStore
      ? await mysqlStore.processPayoutRequest(req.user!, id, parsed.data.action, parsed.data)
      : demoStore.processPayoutRequest(req.user!, id, parsed.data.action, parsed.data);
    res.json({ payoutRequest });
  } catch (err) {
    fail(res, 400, err);
  }
});

// ---------- Super Admin Website Content & Theme Management ----------
router.get('/admin/site-config', requireRole('admin'), async (_req: AuthRequest, res) => {
  try {
    const payload = await getAdminSiteConfig();
    res.json(payload);
  } catch (err) {
    fail(res, 500, err);
  }
});

router.put('/admin/site-config/draft', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const summary = typeof req.body?.summary === 'string' ? req.body.summary : undefined;
    const payload = await saveSiteConfigDraft(req.user!, req.body?.draft, summary);
    res.json(payload);
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/site-config/publish', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const summary = typeof req.body?.summary === 'string' ? req.body.summary : undefined;
    const payload = await publishSiteConfig(req.user!, summary);
    res.json(payload);
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/site-config/rollback', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const payload = await rollbackSiteConfig(req.user!);
    res.json(payload);
  } catch (err) {
    fail(res, 400, err);
  }
});

// ---------- Super Admin OTP & SMS Provider Management ----------
router.get('/admin/otp-settings', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const settings = await getAdminOtpSmsSettings(req.user!);
    res.json({ settings });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.put('/admin/otp-settings', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const settings = await updateAdminOtpSmsSettings(req.user!, req.body);
    res.json({ settings });
  } catch (err) {
    fail(res, 400, err);
  }
});

router.post('/admin/otp-settings/test', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        provider: z.enum(['firebase', 'fast2sms']),
        testPhone: z.string().trim().max(24).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Select a valid OTP/SMS provider to test.' });
    }
    const result = await testSmsProviderConnection(req.user!, parsed.data);
    res.json(result);
  } catch (err) {
    fail(res, 400, err);
  }
});

router.get('/admin/otp-logs', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const logs = await getSmsDeliveryLogs(req.user!, {
      provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
      outcome: typeof req.query.outcome === 'string' ? req.query.outcome : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 80,
    });
    res.json({ logs });
  } catch (err) {
    fail(res, 500, err);
  }
});

// ---------- Super Admin Maintenance Mode ----------
router.get('/admin/maintenance', requireRole('admin'), async (_req: AuthRequest, res) => {
  try {
    const maintenance = await getMaintenanceStatus();
    res.json({ maintenance });
  } catch (err) {
    fail(res, 500, err);
  }
});

router.put('/admin/maintenance', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const maintenance = await updateMaintenanceMode(req.user!, req.body);
    res.json({ maintenance });
  } catch (err) {
    fail(res, 400, err);
  }
});

// ---------- Phase 3 Marketplace Operations (B1–B8 + A1 Oversight) ----------
router.use(phase3Router);

export default router;
