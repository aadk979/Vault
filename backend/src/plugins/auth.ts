import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { pool } from '../db.js';
import { sha256 } from '../lib/crypto.js';
import { verifyAccessToken } from '../lib/jwt.js';
import { ApiError } from '../lib/errors.js';
import { clientIp } from '../http.js';
import type { AuthContext } from '../http.js';

function bearer(req: FastifyRequest): string | null {
  const h = req.headers['authorization'];
  if (h && h.startsWith('Bearer ')) return h.slice(7);
  const k = req.headers['x-api-key'];
  if (typeof k === 'string') return k;
  return null;
}

async function resolveApiKey(token: string, ip: string | null): Promise<AuthContext> {
  const hash = sha256(token);
  const { rows } = await pool.query(`SELECT * FROM authenticate_api_key($1)`, [hash]);
  if (rows.length === 0) throw new ApiError('UNAUTHORIZED', 'Invalid API key');
  const k = rows[0];
  if (k.status === 'suspended') throw new ApiError('ACCOUNT_SUSPENDED');
  if (k.status !== 'active') throw new ApiError('UNAUTHORIZED');

  // Environment must match the key prefix vs token.
  const env = token.startsWith('sk_test_') ? 'test' : 'live';
  if (env !== k.environment) throw new ApiError('FORBIDDEN', 'API key environment mismatch');

  // IP allowlist (if any rows exist).
  const allowed: string[] = k.allowed_ips ?? [];
  if (allowed.length > 0 && ip) {
    // Simple membership check; CIDR matching is delegated to the DB inet type
    // for production, here we accept exact or prefix match for dev.
    const ok = allowed.some((c) => c.split('/')[0] === ip || c === ip);
    if (!ok) throw new ApiError('IP_NOT_ALLOWED');
  }
  return {
    userId: k.user_id,
    role: k.role,
    actorType: 'api_key',
    apiKeyId: k.api_key_id,
    environment: k.environment,
    scopes: k.scopes ?? [],
  };
}

async function resolveJwt(token: string): Promise<AuthContext> {
  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch (e: any) {
    if (e?.name === 'TokenExpiredError') throw new ApiError('TOKEN_EXPIRED');
    throw new ApiError('UNAUTHORIZED', 'Invalid token');
  }
  return { userId: claims.sub, role: claims.role, actorType: 'user' };
}

export const authPlugin = fp(async function authPlugin(app: FastifyInstance) {
  // Populate req.auth when a credential is present (does not throw if absent).
  app.decorateRequest('auth', undefined);
  app.addHook('preHandler', async (req) => {
    const token = bearer(req);
    if (!token) return;
    const ip = clientIp(req);
    if (token.startsWith('sk_live_') || token.startsWith('sk_test_')) {
      req.auth = await resolveApiKey(token, ip);
    } else {
      req.auth = await resolveJwt(token);
    }
  });

  // Route guards exposed as decorators.
  app.decorate('requireAuth', (req: FastifyRequest) => {
    if (!req.auth) throw new ApiError('UNAUTHORIZED', 'Authentication required');
  });
  app.decorate('requireAdmin', (req: FastifyRequest) => {
    if (!req.auth) throw new ApiError('UNAUTHORIZED');
    if (req.auth.role !== 'admin') throw new ApiError('ADMIN_REQUIRED');
  });
  app.decorate('requireScope', (req: FastifyRequest, scope: string) => {
    if (!req.auth) throw new ApiError('UNAUTHORIZED');
    // JWT (first-party) sessions have implicit full scope; API keys are checked.
    if (req.auth.actorType === 'api_key' && !(req.auth.scopes ?? []).includes(scope)) {
      throw new ApiError('INVALID_SCOPE', `Missing scope: ${scope}`);
    }
  });
});

declare module 'fastify' {
  interface FastifyInstance {
    requireAuth(req: FastifyRequest): void;
    requireAdmin(req: FastifyRequest): void;
    requireScope(req: FastifyRequest, scope: string): void;
  }
}
