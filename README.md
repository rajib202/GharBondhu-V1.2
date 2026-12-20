# GharBondhu — Multi-City Home Services & Property Management Marketplace

**Tagline:** *Your City. Your Services. Your Trusted Partner.*

GharBondhu is a full-stack, mobile-first Progressive Web App (PWA) connecting homeowners with verified local service professionals and property management care plans across Assam — launching in **Dibrugarh, Guwahati, Jorhat, Tinsukia, Sivasagar, Tezpur, and Nagaon**, with unlimited admin-managed cities and service areas.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, `vite-plugin-pwa`
- **Backend:** Node.js, Express 4, Zod validation
- **Database:** MySQL 8.0+ / MariaDB 10.6+ via `mysql2/promise` (strictly parameterized queries)
- **Authentication:** `bcryptjs` password hashing + HTTP-only secure cookies (`gharbondhu_sid`, with fallback read for legacy `gharsathi_sid` cookies during upgrades)
- **Zero paid third-party APIs or external BaaS.**

---

## Role-Based Dashboards (Server-Enforced RBAC)

1. **Customer (`/customer`)**
   - City/area/pincode location selector with search and optional GPS helper
   - Multi-property management mapped to city and neighborhood
   - Browse 24 services across 4 categories with city-specific pricing (`fixed` / `quotation`)
   - Book services with optional preferred verified local provider
   - Submit unavailable-area expansion requests
   - Retained Property Management module: Monthly Care Plans, Photo Inspection Reports, Invoices (manual UPI/Cash verification), Reviews, Support & WhatsApp escalation
2. **Service Provider (`/partner`)**
   - Extended onboarding: city, multi-area checkboxes, services offered, working hours, bank/IFSC/UPI, ID proof
   - Admin approval before dispatch
   - Manage availability (`available` / `busy` / `offline`), offered services, custom pricing, and service areas
   - Accept / Reject (`Rejected`) / Start / Upload Before & After Photos & Complete jobs
   - Earnings ledger with transparent commission rule split (default **80% provider / 20% platform**) + confirmed payout history + customer reviews
3. **City Admin (`/admin`, strictly scoped server-side)**
   - Scoped exclusively to assigned city (cannot view or mutate other cities, master catalog, commission rules, or global payouts)
   - Manage city bookings with smart local provider matching, approve/suspend city providers, edit city pricing (if permitted), handle city complaints, triage city area requests
4. **Super Admin (`/admin`)**
   - Full marketplace control across all cities
   - Add/pause cities, add service areas & 6-digit pincodes
   - Create/pause/delete City Admins with granular permissions
   - Master catalog (24 services across 4 categories) and monthly care plans
   - Precedence-based Commission Rules (`provider > city + category > category > city > global`)
   - Confirmed manual provider payouts requiring an actual payment confirmation reference (UTR / transfer ID / receipt #)
   - Legacy location review queue for unmapped pre-upgrade records
   - City-wise revenue dashboard and audit activity logs

---

## Preview Demo Credentials

When MySQL environment variables are not configured in development/preview, the server runs in **Demo Mode** (production strictly requires real MySQL and `SESSION_SECRET`). All demo accounts share password `Demo@1234`:

- **Customer (Dibrugarh):** `ananya.baruah@example.in`
- **Provider (Dibrugarh, Approved):** `bikash.partner@example.in`
- **Provider (Dibrugarh, Pending):** `dipankar.partner@example.in`
- **Provider (Guwahati, Approved):** `pranjal.guwahati@example.in`
- **Provider (Jorhat, Approved):** `himanshu.jorhat@example.in`
- **City Admin (Guwahati only):** `guwahati.admin@example.in`

Public Super Admin registration is always blocked (`403`). Use the one-time setup script for initial Super Admin provisioning.

---

## Safe Non-Destructive Database Migrations (Upgrading Existing Installs)

Existing tables and customer records are preserved. Migrations are tracked in `schema_migrations` and run in filename order via `npm run db:migrate`:

1. `database/migrations/001_initial_schema.sql` — core schema (fresh installs only).
2. `database/migrations/002_seed_catalog.sql` — initial catalog seed (`INSERT IGNORE`, idempotent).
3. `database/migrations/003_multicity_marketplace.sql` — idempotent upgrade creating multi-city, RBAC, commission, earnings, payouts, and expansion-request tables; flags unmapped legacy rows with `needs_location_review = 1`.
4. `database/migrations/004_seed_multicity.sql` — idempotent seed (`INSERT IGNORE` / `WHERE NOT EXISTS`) for India → Assam → 7 cities, 26 neighborhoods & pincodes, 24 services across 4 categories, city-specific pricing, and default 80/20 global commission rule.
5. `database/migrations/005_multicity_indexes_fks.sql` — additive, idempotent migration adding multi-city indexes and orphan-checked nullable foreign keys (`ON DELETE SET NULL`) without modifying legacy records or `needs_location_review` flags.
6. `database/migrations/006_city_service_pricing_availability.sql` — additive, idempotent migration adding `is_available` (`TINYINT(1) NOT NULL DEFAULT 1`) to `city_service_pricing`.
7. `database/migrations/007_correct_provider_commission_default.sql` — additive, idempotent migration updating the `partner_profiles.commission_rate` column default from `18.00` to `20.00` while preserving existing provider records, bookings, earnings, and payouts.
8. `database/migrations/008_sync_city_service_availability.sql` — additive, idempotent migration backfilling missing `(city_id, service_id)` records and synchronizing disabled availability (`is_available = 0`) between `city_services` and `city_service_pricing` without overwriting existing `starting_price` or `pricing_type` values.

```bash
npm run db:check     # Verify MySQL connectivity
npm run db:migrate   # Apply pending SQL migrations in database/migrations/
```

---

## Environment Variables (Hostinger Node.js Hosting)

Configure these in Hostinger hPanel → Node.js → Environment Variables (never commit `.env`):

```env
NODE_ENV=production
PORT=3000
APP_URL=https://yourdomain.com

# Required in production (server refuses to start without MySQL + SESSION_SECRET)
# Canonical MySQL variables (recommended):
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=your_mysql_db_name
MYSQL_USER=your_mysql_username
MYSQL_PASSWORD=your_mysql_password
MYSQL_SSL=false
SESSION_SECRET=replace_with_at_least_32_random_characters

# Optional DB_* compatibility aliases supported by server/config.ts:
# DB_HOST -> MYSQL_HOST
# DB_PORT -> MYSQL_PORT
# DB_NAME -> MYSQL_DATABASE
# DB_USER -> MYSQL_USER
# DB_PASSWORD -> MYSQL_PASSWORD
# (MYSQL_SSL has no DB_* alias)

# Optional upload directory (defaults to ./uploads inside the app directory)
# Relative paths must stay inside the app directory; absolute paths may point to a persistent volume.
UPLOAD_DIR=./uploads

# Optional cookie & setup configuration
COOKIE_SAME_SITE=lax
COOKIE_SECURE=true
ADMIN_SETUP_TOKEN=one_time_setup_secret
ADMIN_NAME=GharBondhu Super Administrator
ADMIN_EMAIL=
ADMIN_PASSWORD=

# Optional business configuration
VITE_WHATSAPP_NUMBER=919435000000
UPI_ID=gharbondhu@upi
UPI_MERCHANT_NAME=GharBondhu Marketplace
```

> **Uploads directory:** If `UPLOAD_DIR` is omitted or blank, uploads are stored in `uploads/` relative to the application working directory. Relative paths containing traversal outside the project root, null bytes, or pointing directly at the filesystem/project root are rejected at startup. Missing directories are created automatically. Uploaded files remain protected by filename validation (`safeUploadPath`) and authenticated backend access checks.

### Development, Build, Migration & Production Commands

```bash
# Local development (runs Express + Vite middleware via tsx)
npm run dev

# Type-check TypeScript
npm run lint

# Verify database connection and apply migrations
npm run db:check
npm run db:migrate

# One-time Super Admin creation (interactive prompt or ADMIN_* env vars; locks once an admin exists)
npm run admin:setup

# Production build (builds frontend to dist/ and bundles backend to dist/server.js)
npm run build

# Production start (runs: node dist/server.js)
npm start
```

### Hostinger Node.js Install, Build & Start Commands

Hostinger Node.js environments commonly set `NODE_ENV=production` during deployment, which causes `npm install` / `npm ci` to skip `devDependencies` (including `esbuild`, needed to bundle `server.ts` into `dist/server.js`). Ensure development dependencies are installed for the build step:

```bash
# Recommended install command (with committed package-lock.json)
npm ci --include=dev

# Alternative if you are not using npm ci
npm install --include=dev

# Complete production build (Vite client -> dist/, esbuild server -> dist/server.js)
npm run build

# Production start
npm start   # runs: node dist/server.js
```

> **Hostinger setting checklist:**
> - **Node.js version:** 22.x (minimum `>=20.0.0`)
> - **Install command:** `npm ci --include=dev` (if your host strips flags, unset `NODE_ENV=production` during install or run `NODE_ENV=development npm ci`)
> - **Build command:** `npm run build` (invokes `./node_modules/.bin/esbuild` directly)
> - **Start command:** `npm start` (`node dist/server.js`)
> - **One-time setup (SSH):** run `npm run db:migrate` once against your database and `npm run admin:setup` once to create the initial Super Admin (or use the token-protected setup flow with `ADMIN_SETUP_TOKEN`).
> - **Fallback note:** `esbuild` is intentionally kept in `devDependencies` as a build-time tool. Only move `esbuild` to `dependencies` if your Hostinger plan strictly enforces `--omit=dev` and provides no way to install dev dependencies during the build phase.

---

## PWA & Privacy Guarantee

- Installable Web App Manifest (`/manifest.webmanifest`) with standalone mobile layout and bottom navigation
- Offline fallback page (`/offline.html`)
- **Service Worker strictly uses `NetworkOnly` for `/api/*` and `/uploads/*`** — private customer records, invoices, inspection photos, and authenticated API responses are never stored in public caches.
