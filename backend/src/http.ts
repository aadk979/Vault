import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError } from './lib/errors.js';

export interface AuthContext {
  userId: string;
  role: 'user' | 'admin';
  actorType: 'user' | 'api_key';
  apiKeyId?: string;
  environment?: 'live' | 'test';
  scopes?: string[];
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

/** The authenticated context or throw 401. */
export function authed(req: FastifyRequest): AuthContext {
  if (!req.auth) throw new ApiError('UNAUTHORIZED', 'Authentication required');
  return req.auth;
}

export function clientIp(req: FastifyRequest): string | null {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string') return xff.split(',')[0].trim();
  return req.ip ?? null;
}

/** Parse + validate a request body, raising VALIDATION_ERROR on failure. */
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new ApiError('VALIDATION_ERROR', 'Request validation failed', r.error.flatten());
  }
  return r.data;
}
