import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  HAS_EXPLICIT_PORT_ENV,
  HOST,
  IS_PRODUCTION,
  PORT,
  checkUploadsDirHealth,
  getMissingProductionEnvVars,
  getServiceConfigStatus,
} from './server/config.ts';
import { closeDatabase, initDatabase } from './server/db/index.ts';
import { attachSession, verifyMutationOrigin } from './server/middleware/auth.ts';
import apiRoutes from './server/routes/api.ts';
import authRoutes from './server/routes/auth.ts';
import {
  startDocExpiryBackgroundScheduler,
  stopDocExpiryBackgroundScheduler,
} from './server/services/docExpiryScheduler.ts';
import { AppError, translateDatabaseError } from './server/utils/errors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function bootstrap() {
  const modeLabel = IS_PRODUCTION ? 'production' : 'development';
  console.log(
    `[GharBondhu Startup] Stage 1/4: Booting (node=${process.version}, mode=${modeLabel}, port=${PORT}, portEnv=${HAS_EXPLICIT_PORT_ENV ? 'provided' : 'default'})`
  );

  const distPath = path.resolve(__dirname);
  const staticDir = path.basename(distPath) === 'dist' ? distPath : path.resolve(process.cwd(), 'dist');
  const staticIndexPath = path.join(staticDir, 'index.html');

  const uploadsReady = checkUploadsDirHealth();
  console.log(`[GharBondhu Startup] Uploads directory status: ${uploadsReady ? 'ready' : 'unavailable'}`);

  const svcStatus = getServiceConfigStatus();
  console.log(
    `[GharBondhu Startup] Integrations configured: firebaseAuth=${svcStatus.firebaseConfigured}, fast2SmsEnv=${svcStatus.fast2SmsEnvConfigured}, dedicatedCompletionOtpSecret=${svcStatus.completionOtpDedicatedSecret}`
  );

  if (IS_PRODUCTION) {
    const missingEnvNames = getMissingProductionEnvVars();
    if (missingEnvNames.length > 0) {
      console.error(
        `[GharBondhu Startup] Missing required production environment variable(s): ${missingEnvNames.join(', ')}`
      );
    }
    if (!fs.existsSync(staticIndexPath)) {
      throw new Error(
        'Production frontend build (dist/index.html) is missing. Run "npm run build" before "npm start".'
      );
    }
    console.log('[GharBondhu Startup] Static frontend bundle verified: dist/index.html ready');
  }

  console.log('[GharBondhu Startup] Stage 2/4: Initializing database...');
  const dbMode = await initDatabase();
  console.log(`[GharBondhu Startup] Database initialized (dataMode=${dbMode})`);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers compatible with cross-origin preview frames
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(attachSession);

  // API Routes with Origin / CSRF guard on cookie-authenticated mutations
  app.use('/api', verifyMutationOrigin);
  app.use('/api/auth', authRoutes);
  app.use('/api', apiRoutes);

  // SEO: robots.txt and dynamic XML sitemap (public pages only)
  app.get('/robots.txt', (req, res) => {
    const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
    const baseUrl = `${proto}://${String(Array.isArray(host) ? host[0] : host).replace(/[^a-zA-Z0-9.:-]/g, '')}`;
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Allow: /login',
        'Allow: /register',
        'Allow: /provider/register',
        'Disallow: /api/',
        'Disallow: /admin',
        'Disallow: /city-admin',
        'Disallow: /partner',
        'Disallow: /customer',
        'Disallow: /portal/login',
        `Sitemap: ${baseUrl}/sitemap.xml`,
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
    const safeOrigin = `${proto}://${String(Array.isArray(host) ? host[0] : host).replace(/[^a-zA-Z0-9.:-]/g, '')}`;
    const today = new Date().toISOString().slice(0, 10);
    const urls = ['/', '/login', '/register', '/provider/register'];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (p) => `  <url>
    <loc>${safeOrigin}${p}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${p === '/' ? 'daily' : 'weekly'}</changefreq>
    <priority>${p === '/' ? '1.0' : '0.6'}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;
    res.type('application/xml').send(xml);
  });

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Upload, validation, database & fallback error handler
  app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.code === 'LIMIT_FILE_SIZE' || err.message?.includes('File too large')) {
      return res.status(413).json({ error: 'Image exceeds 5 MB limit.' });
    }
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    if (err.message?.includes('image')) {
      return res.status(400).json({ error: err.message });
    }
    if (err.code && /^ER_|^ECONN|^ENOTFOUND|^EHOSTUNREACH|^ETIMEDOUT|^PROTOCOL_/.test(err.code)) {
      const mapped = translateDatabaseError(err);
      return res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
    console.error('[GharBondhu Error]', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-dev-hmr-ws',
          transform(code, id) {
            if (id.includes('/vite/dist/client/client.mjs')) {
              return code
                .replace(
                  'transport.connect(createHMRHandler(handleMessage));',
                  '/* HMR WebSocket disabled in preview middleware mode */'
                )
                .replace(
                  'send(payload) {\n\t\tthis.transport.send(payload).catch((err) => {',
                  'send(_payload) {\n\t\treturn;\n\t\tPromise.resolve().catch((err) => {'
                );
            }
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    // Support both running dist/server.js and tsx server.ts in production
    app.use(
      express.static(staticDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const normalizedFile = filePath.replace(/\\/g, '/');
          if (normalizedFile.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (
            normalizedFile.endsWith('/index.html') ||
            normalizedFile.endsWith('/sw.js') ||
            normalizedFile.endsWith('/registerSW.js') ||
            normalizedFile.endsWith('/manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/assets/') || req.path.startsWith('/uploads/')) {
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      return res.sendFile(staticIndexPath);
    });
  }

  console.log(`[GharBondhu Startup] Stage 3/4: Binding HTTP server on ${HOST}:${PORT}...`);
  const server = app.listen(PORT, HOST, () => {
    console.log(
      `[GharBondhu Startup] Stage 4/4: Server listening on http://${HOST}:${PORT} (${modeLabel}, node=${process.version})`
    );
    const schedulerDisabled =
      process.env.DISABLE_BG_SCHEDULERS === 'true' || process.env.NODE_ENV === 'test';
    try {
      startDocExpiryBackgroundScheduler();
      console.log(
        `[GharBondhu Startup] Document expiry scheduler: ${schedulerDisabled ? 'disabled' : 'initialized'}`
      );
    } catch (err) {
      console.error(
        '[GharBondhu Startup] Document expiry scheduler initialization error:',
        err instanceof Error ? err.message : err
      );
    }
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(
      `[GharBondhu Startup] HTTP bind failed on ${HOST}:${PORT} (${err.code || 'UNKNOWN'}): ${err.message}`
    );
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopDocExpiryBackgroundScheduler();
    console.log(`[GharBondhu] Received ${signal}, closing HTTP server and MySQL pool...`);
    server.close(async () => {
      try {
        await closeDatabase();
      } catch (err) {
        console.error('[GharBondhu] Error closing MySQL pool:', err instanceof Error ? err.message : err);
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref?.();
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err: unknown) => {
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[GharBondhu] Fatal startup error${code ? ` (${code})` : ''}: ${msg}`);
  process.exit(1);
});
