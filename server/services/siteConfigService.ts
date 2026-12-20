import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import {
  DEFAULT_SITE_CONTENT,
  isSafeSiteUrl,
  mergeSiteConfig,
  type AdminSiteConfigPayload,
  type SiteConfigHistoryEntry,
  type SiteContentConfig,
  type SiteThemeId,
} from '../../src/shared/siteConfig.ts';
import type { MarketplaceCategory, SafeUser } from '../../src/shared/types.ts';
import { mysqlStore } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (val) => !/<script\b|<\/script|javascript:|onerror\s*=|onload\s*=/i.test(val),
      'Unsafe script content is not allowed.'
    );

const categoryEnum = z.enum([
  'HOME MAINTENANCE',
  'HOME CLEANING',
  'PROPERTY MANAGEMENT',
  'OTHER SERVICES',
]);

export const siteContentConfigSchema = z.object({
  themeId: z.enum(['classic', 'elegant_blue', 'modern_emerald', 'warm_premium']),
  heroEyebrow: safeText(80).min(2),
  heroHeadline: safeText(140).min(4),
  heroSubtitle: safeText(360),
  heroImageUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => isSafeSiteUrl(v), 'Only relative paths or http/https image URLs are allowed.'),
  categoryOrder: z.array(categoryEnum).min(1).max(4),
  hiddenCategories: z.array(categoryEnum).max(4),
  showPlansSection: z.boolean(),
  showReviewsSection: z.boolean(),
  partnerCtaTitle: safeText(160).min(4),
  partnerCtaBody: safeText(400),
  footerTagline: safeText(140),
  contactEmail: z
    .string()
    .trim()
    .max(190)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid contact email.'),
  contactPhone: safeText(32),
  seoTitle: safeText(160),
  seoDescription: safeText(320),
  howSteps: z
    .array(
      z.object({
        step: safeText(10).min(1),
        title: safeText(100).min(2),
        description: safeText(240).min(4),
      })
    )
    .min(1)
    .max(6),
  faqs: z
    .array(
      z.object({
        id: safeText(60).min(1),
        question: safeText(200).min(3),
        answer: safeText(600).min(3),
      })
    )
    .max(15),
});

interface DemoSiteState {
  draft: SiteContentConfig;
  published: SiteContentConfig;
  previousPublished: SiteContentConfig | null;
  history: SiteConfigHistoryEntry[];
  nextHistoryId: number;
}

const demoSiteState: DemoSiteState = {
  draft: { ...DEFAULT_SITE_CONTENT },
  published: { ...DEFAULT_SITE_CONTENT },
  previousPublished: null,
  history: [],
  nextHistoryId: 1,
};

function parseJsonColumn<T>(raw: unknown): T | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  return raw as T;
}

function normalizeCategories(input: MarketplaceCategory[]): MarketplaceCategory[] {
  const unique: MarketplaceCategory[] = [];
  for (const cat of input) {
    if (!unique.includes(cat)) unique.push(cat);
  }
  return unique;
}

function configsDiffer(a: SiteContentConfig, b: SiteContentConfig): boolean {
  const { updatedAt: _a, ...restA } = a;
  const { updatedAt: _b, ...restB } = b;
  return JSON.stringify(restA) !== JSON.stringify(restB);
}

function isTableMissingError(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'ER_NO_SUCH_TABLE' || code === '42S02';
}

export async function getPublicSiteConfig(): Promise<SiteContentConfig> {
  if (!mysqlStore) {
    return demoSiteState.published;
  }
  try {
    const [rows] = await mysqlStore
      .getPool()
      .query<RowDataPacket[]>('SELECT published_json, updated_at FROM site_content_config WHERE id = 1 LIMIT 1');
    if (!rows.length) return { ...DEFAULT_SITE_CONTENT };
    const parsed = parseJsonColumn<Partial<SiteContentConfig>>(rows[0].published_json);
    const merged = mergeSiteConfig(parsed);
    if (rows[0].updated_at) merged.updatedAt = new Date(rows[0].updated_at as string).toISOString();
    return merged;
  } catch (err) {
    // Graceful fallback before migration 013 is applied so the public storefront stays online.
    if (isTableMissingError(err)) {
      return { ...DEFAULT_SITE_CONTENT };
    }
    throw err;
  }
}

export async function getAdminSiteConfig(): Promise<AdminSiteConfigPayload> {
  if (!mysqlStore) {
    return {
      draft: demoSiteState.draft,
      published: demoSiteState.published,
      previousPublished: demoSiteState.previousPublished,
      history: demoSiteState.history.slice(0, 25),
      hasUnpublishedChanges: configsDiffer(demoSiteState.draft, demoSiteState.published),
    };
  }
  const pool = mysqlStore.getPool();
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT draft_json, published_json, previous_published_json, updated_at, published_at FROM site_content_config WHERE id = 1 LIMIT 1'
    );
    const [histRows] = await pool.query<RowDataPacket[]>(
      'SELECT id, action, actor_name, theme_id, summary, created_at FROM site_content_history ORDER BY id DESC LIMIT 25'
    );
    const draft = rows.length
      ? mergeSiteConfig(parseJsonColumn<Partial<SiteContentConfig>>(rows[0].draft_json))
      : { ...DEFAULT_SITE_CONTENT };
    const published = rows.length
      ? mergeSiteConfig(parseJsonColumn<Partial<SiteContentConfig>>(rows[0].published_json))
      : { ...DEFAULT_SITE_CONTENT };
    const previousPublished =
      rows.length && rows[0].previous_published_json
        ? mergeSiteConfig(parseJsonColumn<Partial<SiteContentConfig>>(rows[0].previous_published_json))
        : null;
    if (rows.length && rows[0].published_at) {
      published.updatedAt = new Date(rows[0].published_at as string).toISOString();
    }
    const history: SiteConfigHistoryEntry[] = histRows.map((h) => ({
      id: Number(h.id),
      action: h.action as SiteConfigHistoryEntry['action'],
      actorName: String(h.actor_name || 'Super Admin'),
      themeId: (h.theme_id as SiteThemeId) || 'classic',
      summary: String(h.summary || ''),
      createdAt: new Date(h.created_at as string).toISOString(),
    }));
    return {
      draft,
      published,
      previousPublished,
      history,
      hasUnpublishedChanges: configsDiffer(draft, published),
    };
  } catch (err) {
    if (isTableMissingError(err)) {
      throw new AppError(
        503,
        'Website CMS tables are not installed yet. Run migration 013_site_content_and_themes.sql to enable database persistence.',
        'CMS_MIGRATION_REQUIRED'
      );
    }
    throw err;
  }
}

export async function saveSiteConfigDraft(
  actor: SafeUser,
  rawDraft: unknown,
  summary = 'Updated website draft'
): Promise<AdminSiteConfigPayload> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can manage website content and themes.');
  }
  const parsed = siteContentConfigSchema.safeParse(rawDraft);
  if (!parsed.success) {
    throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid website content configuration.');
  }
  const clean: SiteContentConfig = {
    ...parsed.data,
    categoryOrder: normalizeCategories(parsed.data.categoryOrder),
    hiddenCategories: normalizeCategories(parsed.data.hiddenCategories),
    updatedAt: new Date().toISOString(),
  };

  if (!mysqlStore) {
    demoSiteState.draft = clean;
    demoSiteState.history.unshift({
      id: demoSiteState.nextHistoryId++,
      action: 'save_draft',
      actorName: actor.fullName,
      themeId: clean.themeId,
      summary: summary.slice(0, 200),
      createdAt: clean.updatedAt!,
    });
    return getAdminSiteConfig();
  }

  const pool = mysqlStore.getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO site_content_config (id, draft_json, published_json, updated_by)
       VALUES (1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE draft_json = VALUES(draft_json), updated_by = VALUES(updated_by)`,
      [JSON.stringify(clean), JSON.stringify(DEFAULT_SITE_CONTENT), actor.id]
    );
    await conn.query(
      `INSERT INTO site_content_history (action, actor_id, actor_name, theme_id, summary, snapshot_json)
       VALUES ('save_draft', ?, ?, ?, ?, ?)`,
      [actor.id, actor.fullName, clean.themeId, summary.slice(0, 240), JSON.stringify(clean)]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    if (isTableMissingError(err)) {
      throw new AppError(
        503,
        'Run migration 013_site_content_and_themes.sql before saving website drafts.',
        'CMS_MIGRATION_REQUIRED'
      );
    }
    throw err;
  } finally {
    conn.release();
  }
  return getAdminSiteConfig();
}

export async function publishSiteConfig(
  actor: SafeUser,
  summary = 'Published website content & theme'
): Promise<AdminSiteConfigPayload> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can publish website content and themes.');
  }
  const now = new Date().toISOString();

  if (!mysqlStore) {
    demoSiteState.previousPublished = { ...demoSiteState.published };
    demoSiteState.published = { ...demoSiteState.draft, updatedAt: now };
    demoSiteState.history.unshift({
      id: demoSiteState.nextHistoryId++,
      action: 'publish',
      actorName: actor.fullName,
      themeId: demoSiteState.published.themeId,
      summary: summary.slice(0, 200),
      createdAt: now,
    });
    return getAdminSiteConfig();
  }

  const pool = mysqlStore.getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT draft_json, published_json FROM site_content_config WHERE id = 1 FOR UPDATE'
    );
    if (!rows.length) {
      throw new AppError(404, 'No website configuration found to publish.');
    }
    const draft = mergeSiteConfig(parseJsonColumn<Partial<SiteContentConfig>>(rows[0].draft_json));
    draft.updatedAt = now;
    const prevPub = mergeSiteConfig(parseJsonColumn<Partial<SiteContentConfig>>(rows[0].published_json));

    await conn.query(
      `UPDATE site_content_config
       SET previous_published_json = ?, published_json = ?, updated_by = ?, published_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [JSON.stringify(prevPub), JSON.stringify(draft), actor.id]
    );
    await conn.query(
      `INSERT INTO site_content_history (action, actor_id, actor_name, theme_id, summary, snapshot_json)
       VALUES ('publish', ?, ?, ?, ?, ?)`,
      [actor.id, actor.fullName, draft.themeId, summary.slice(0, 240), JSON.stringify(draft)]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    if (isTableMissingError(err)) {
      throw new AppError(
        503,
        'Run migration 013_site_content_and_themes.sql before publishing website changes.',
        'CMS_MIGRATION_REQUIRED'
      );
    }
    throw err;
  } finally {
    conn.release();
  }
  return getAdminSiteConfig();
}

export async function rollbackSiteConfig(actor: SafeUser): Promise<AdminSiteConfigPayload> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can restore a previous website version.');
  }
  const now = new Date().toISOString();

  if (!mysqlStore) {
    if (!demoSiteState.previousPublished) {
      throw new AppError(400, 'No previous published version is available to restore.');
    }
    const restored = { ...demoSiteState.previousPublished, updatedAt: now };
    demoSiteState.previousPublished = { ...demoSiteState.published };
    demoSiteState.published = restored;
    demoSiteState.draft = { ...restored };
    demoSiteState.history.unshift({
      id: demoSiteState.nextHistoryId++,
      action: 'rollback',
      actorName: actor.fullName,
      themeId: restored.themeId,
      summary: 'Restored previous published version',
      createdAt: now,
    });
    return getAdminSiteConfig();
  }

  const pool = mysqlStore.getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT published_json, previous_published_json FROM site_content_config WHERE id = 1 FOR UPDATE'
    );
    if (!rows.length || !rows[0].previous_published_json) {
      throw new AppError(400, 'No previous published version is available to restore.');
    }
    const currentPub = mergeSiteConfig(parseJsonColumn<Partial<SiteContentConfig>>(rows[0].published_json));
    const restored = mergeSiteConfig(
      parseJsonColumn<Partial<SiteContentConfig>>(rows[0].previous_published_json)
    );
    restored.updatedAt = now;

    await conn.query(
      `UPDATE site_content_config
       SET previous_published_json = ?, published_json = ?, draft_json = ?, updated_by = ?, published_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [JSON.stringify(currentPub), JSON.stringify(restored), JSON.stringify(restored), actor.id]
    );
    await conn.query(
      `INSERT INTO site_content_history (action, actor_id, actor_name, theme_id, summary, snapshot_json)
       VALUES ('rollback', ?, ?, ?, 'Restored previous published version', ?)`,
      [actor.id, actor.fullName, restored.themeId, JSON.stringify(restored)]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  return getAdminSiteConfig();
}
