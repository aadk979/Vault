/**
 * Defense-in-depth gate for the local REST bridge. Three independent checks,
 * any of which is sufficient to reject a request that did not originate from a
 * trusted process on this machine:
 *
 *   1. Peer address must be loopback        — blocks anything off-box.
 *   2. Host header must be a loopback name   — blocks DNS-rebinding (a remote
 *                                              page resolving a name to 127.0.0.1).
 *   3. Gateway token must match (constant-   — blocks other local processes and
 *      time compare)                           browser CSRF that can reach the port.
 *
 * The server also *binds* to a loopback interface, so (1) is belt-and-suspenders.
 */
import { timingSafeEqual, randomBytes } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

/** Generate a 256-bit URL-safe token for the X-Local-Token header. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** True for IPv4/IPv6 loopback, including IPv4-mapped IPv6 (::ffff:127.x). */
export function isLoopbackAddr(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.toLowerCase();
  if (a === '::1') return true;
  const v4 = a.startsWith('::ffff:') ? a.slice(7) : a;
  return v4 === '127.0.0.1' || v4.startsWith('127.');
}

/** Accept only loopback hostnames in the Host header (port is ignored). */
function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  // Strip port. IPv6 literals arrive bracketed, e.g. "[::1]:7071".
  let h = host.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    h = end === -1 ? h.slice(1) : h.slice(1, end);
  } else if (h.includes(':')) {
    h = h.slice(0, h.indexOf(':'));
  }
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.startsWith('127.');
}

/** Constant-time string compare that never short-circuits on length. */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    // Compare against self to keep timing independent of length, then fail.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

export interface GuardOptions {
  token: string;
}

/**
 * Express middleware enforcing all three checks. Returns 403 with a stable
 * error shape (matching the platform's `{ error: { code, message } }`) and
 * never leaks why beyond the high-level reason.
 */
export function localhostGuard(opts: GuardOptions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const deny = (msg: string) =>
      res.status(403).json({ error: { code: 'FORBIDDEN', message: msg } });

    // 1. Peer must be loopback. Trust the raw socket, not X-Forwarded-* headers.
    if (!isLoopbackAddr(req.socket.remoteAddress ?? undefined)) {
      return void deny('Requests are only accepted from localhost.');
    }

    // 2. Host header must be a loopback name (anti DNS-rebinding).
    if (!isLoopbackHost(req.headers.host)) {
      return void deny('Invalid Host header for a local bridge.');
    }

    // 3. Gateway token.
    const provided = req.header('x-local-token') ?? '';
    if (!provided || !safeEqual(provided, opts.token)) {
      return void deny('Missing or invalid X-Local-Token.');
    }

    next();
  };
}
