import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_SITE_CONTENT,
  SITE_THEMES,
  isSafeSiteUrl,
} from '../src/shared/siteConfig.ts';
import {
  getAdminSiteConfig,
  getPublicSiteConfig,
  publishSiteConfig,
  rollbackSiteConfig,
  saveSiteConfigDraft,
} from '../server/services/siteConfigService.ts';
import type { SafeUser } from '../src/shared/types.ts';

const adminActor: SafeUser = {
  id: 1,
  fullName: 'Super Admin',
  email: 'admin@gharbondhu.in',
  phone: '+919999999999',
  role: 'admin',
  isActive: true,
  createdAt: new Date().toISOString(),
};

const cityAdminActor: SafeUser = { ...adminActor, id: 2, role: 'city_admin', fullName: 'Area Manager' };
const customerActor: SafeUser = { ...adminActor, id: 3, role: 'customer', fullName: 'Customer' };

async function run() {
  // 1. Themes & URL safety
  assert.equal(Object.keys(SITE_THEMES).length, 4, 'Must define all 4 V3 themes');
  assert.equal(isSafeSiteUrl('/src/assets/images/hero.jpg'), true);
  assert.equal(isSafeSiteUrl('https://example.com/hero.jpg'), true);
  assert.equal(isSafeSiteUrl('javascript:alert(1)'), false);
  assert.equal(isSafeSiteUrl('data:text/html,<script>alert(1)</script>'), false);

  // 2. RBAC on website CMS
  await assert.rejects(() => saveSiteConfigDraft(cityAdminActor, DEFAULT_SITE_CONTENT));
  await assert.rejects(() => saveSiteConfigDraft(customerActor, DEFAULT_SITE_CONTENT));
  await assert.rejects(() => publishSiteConfig(cityAdminActor));
  await assert.rejects(() => rollbackSiteConfig(customerActor));

  // 3. Script injection & invalid URL rejection
  await assert.rejects(() =>
    saveSiteConfigDraft(adminActor, {
      ...DEFAULT_SITE_CONTENT,
      heroHeadline: '<script>alert(1)</script>Hello',
    })
  );
  await assert.rejects(() =>
    saveSiteConfigDraft(adminActor, {
      ...DEFAULT_SITE_CONTENT,
      heroImageUrl: 'javascript:alert(1)',
    })
  );

  // 4. Draft -> Publish -> Rollback lifecycle
  const initialPublic = await getPublicSiteConfig();
  assert.equal(initialPublic.themeId, 'classic');

  const draftRes = await saveSiteConfigDraft(
    adminActor,
    {
      ...DEFAULT_SITE_CONTENT,
      themeId: 'modern_emerald',
      heroHeadline: 'Trusted Assam home services, on demand.',
    },
    'Switch draft to emerald theme'
  );
  assert.equal(draftRes.hasUnpublishedChanges, true);
  assert.equal((await getPublicSiteConfig()).themeId, 'classic', 'Draft must not leak to public');

  const pubRes = await publishSiteConfig(adminActor, 'Publish emerald theme');
  assert.equal(pubRes.hasUnpublishedChanges, false);
  assert.equal((await getPublicSiteConfig()).themeId, 'modern_emerald');

  const rollbackRes = await rollbackSiteConfig(adminActor);
  assert.equal(rollbackRes.published.themeId, 'classic');
  assert.equal((await getAdminSiteConfig()).history.length >= 3, true);

  // 5. V3 UI & Migration invariants
  const searchSrc = fs.readFileSync('src/components/LiveSearchBar.tsx', 'utf8');
  assert.equal(searchSrc.includes('role="listbox"'), false, 'LiveSearchBar must not render dropdown listbox');
  assert.equal(searchSrc.includes('RECENT_SEARCHES_KEY'), false, 'LiveSearchBar must not render recent searches');

  const landingSrc = fs.readFileSync('src/components/LandingPage.tsx', 'utf8');
  assert.equal(landingSrc.includes('popularTerms'), false, 'LandingPage must not render popular search chips');
  assert.equal(landingSrc.includes('grid-cols-2 lg:grid-cols-4'), true, 'Services grid must be 2 columns on mobile');
  assert.equal(landingSrc.includes('overflow-x-auto snap-x'), true, 'Categories must be single-row horizontal carousel on mobile');

  const cardsSrc = fs.readFileSync('src/components/ui/MarketplaceCards.tsx', 'utf8');
  assert.equal(cardsSrc.includes("t('providers.closeProfile')"), false, 'ServiceDetailModal must not include redundant close button');

  const primitivesSrc = fs.readFileSync('src/components/ui/Primitives.tsx', 'utf8');
  assert.equal(primitivesSrc.includes('/favicon.ico'), true, 'BrandMark must reuse official /favicon.ico icon');

  const authSrc = fs.readFileSync('server/routes/auth.ts', 'utf8');
  assert.equal(authSrc.includes("router.post('/lookup', authRateLimiter"), true, 'Customer lookup route must be rate-limited');
  assert.equal(authSrc.includes("found.role === 'customer'"), true, 'Customer lookup must not expose staff/provider roles');

  const migration = fs.readFileSync('database/migrations/013_site_content_and_themes.sql', 'utf8');
  assert.equal(migration.includes('CREATE TABLE IF NOT EXISTS site_content_config'), true);
  assert.equal(migration.includes('INSERT IGNORE INTO site_content_config'), true);

  console.log('All Master Spec V3 verification checks passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
