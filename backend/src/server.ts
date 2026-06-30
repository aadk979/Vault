import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { config } from './config.js';
import { authPlugin } from './plugins/auth.js';
import { ApiError, mapPgError } from './lib/errors.js';
import { closePools } from './db.js';

import authRoutes from './routes/auth.js';
import userRoutes from './routes/user.js';
import storageRoutes from './routes/storage.js';
import filesRoutes from './routes/files.js';
import foldersRoutes from './routes/folders.js';
import tagsRoutes from './routes/tags.js';
import sharingRoutes from './routes/sharing.js';
import galleriesRoutes from './routes/galleries.js';
import poolsRoutes from './routes/pools.js';
import apiKeysRoutes from './routes/apikeys.js';
import webhooksRoutes from './routes/webhooks.js';
import auditRoutes from './routes/audit.js';
import adminRoutes from './routes/admin.js';
import publicRoutes from './routes/public.js';
import stripeRoutes from './routes/stripe.js';

export async function buildServer() {
  const app = Fastify({
    logger: { level: config.env === 'production' ? 'info' : 'debug' },
    trustProxy: true,
    bodyLimit: 5 * 1024 * 1024,
  });

  await app.register(helmet, {
    contentSecurityPolicy: false, // API only; CSP enforced at the frontend host
  });
  await app.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-API-Key', 'Stripe-Signature'],
  });

  // Capture the raw body for the Stripe webhook signature check.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (req, body, done) => {
      (req as any).rawBody = body;
      try {
        done(null, body.length ? JSON.parse(body.toString('utf8')) : {});
      } catch (e) {
        done(e as Error);
      }
    }
  );

  await app.register(authPlugin);

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ApiError) {
      return reply
        .status(error.status)
        .send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    const mapped = mapPgError(error);
    if (mapped) {
      return reply
        .status(mapped.status)
        .send({ error: { code: mapped.code, message: mapped.message, details: mapped.details } });
    }
    req.log.error(error);
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Internal server error' } });
  });

  app.get('/health', async () => ({ ok: true, ts: new Date().toISOString() }));

  // Feature routes.
  await app.register(authRoutes, { prefix: '/auth' });
  await app.register(userRoutes, { prefix: '/user' });
  await app.register(storageRoutes, { prefix: '/storage' });
  await app.register(filesRoutes, { prefix: '/files' });
  await app.register(foldersRoutes, { prefix: '/folders' });
  await app.register(tagsRoutes);               // /tags*, /files/:id/tags*
  await app.register(sharingRoutes);            // /files/:id/share*, /share*, /file-shares*
  await app.register(galleriesRoutes, { prefix: '/galleries' });
  await app.register(poolsRoutes, { prefix: '/pools' });
  await app.register(apiKeysRoutes, { prefix: '/api-keys' });
  await app.register(webhooksRoutes, { prefix: '/webhooks' });
  await app.register(auditRoutes);              // /audit, /referrals live here too
  await app.register(adminRoutes, { prefix: '/admin' });
  await app.register(publicRoutes);             // /s/:token, /g/:slug, /download/:token
  await app.register(stripeRoutes);             // /webhooks/stripe

  return app;
}

async function main() {
  const app = await buildServer();
  const shutdown = async () => {
    await app.close();
    await closePools();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  await app.listen({ port: config.port, host: '0.0.0.0' });

  // Run background workers (scan, thumbnail, webhooks, crons) inside the API
  // process so a single `npm run dev` actually advances upload/scan state.
  // In production, run `npm run start:workers` as a separate process instead;
  // set INLINE_WORKERS=true to force inline workers there too.
  const inlineWorkers =
    process.env.INLINE_WORKERS === 'true' ||
    (config.env !== 'production' && process.env.INLINE_WORKERS !== 'false');
  if (inlineWorkers) {
    await import('./workers/index.js');
    app.log.info('background workers running in-process (set INLINE_WORKERS=false to disable)');
  }
}

// Run when executed directly.
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
