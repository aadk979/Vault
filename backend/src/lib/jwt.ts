import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { config } from '../config.js';

export interface AccessClaims {
  sub: string;          // user id
  role: 'user' | 'admin';
  jti: string;          // ties to the issuing refresh token
}

export function signAccessToken(claims: AccessClaims): string {
  return jwt.sign(claims, config.jwt.privateKey, {
    algorithm: 'RS256',
    expiresIn: config.jwt.accessTtlSec,
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  return jwt.verify(token, config.jwt.publicKey, { algorithms: ['RS256'] }) as AccessClaims;
}

/** Short-lived signed challenge token for the MFA step of login. */
export function signMfaChallenge(userId: string): string {
  return jwt.sign({ sub: userId, kind: 'mfa' }, config.jwt.privateKey, {
    algorithm: 'RS256',
    expiresIn: 300,
  });
}
export function verifyMfaChallenge(token: string): string {
  const c = jwt.verify(token, config.jwt.publicKey, { algorithms: ['RS256'] }) as any;
  if (c.kind !== 'mfa') throw new Error('not an mfa challenge');
  return c.sub as string;
}

export function newJti(): string {
  return crypto.randomUUID();
}
