import crypto from 'node:crypto';
import { config } from '../config.js';

export function sha256(input: string | Buffer): Buffer {
  return crypto.createHash('sha256').update(input).digest();
}
export function sha256hex(input: string | Buffer): string {
  return sha256(input).toString('hex');
}
export function randomToken(bytes = 32): string {
  // URL-safe base64.
  return crypto.randomBytes(bytes).toString('base64url');
}
export function timingSafeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

const KEY = Buffer.from(config.security.encryptionKey, 'base64');
const KEY_ID = 'local-aes-gcm-1';

export interface EncryptedJson {
  ciphertext: string;
  iv: string;
  key_id: string;
  tag?: string;
}

/** AES-256-GCM encrypt a UTF-8 string. Returns the JSON shape the schema validates. */
export function encryptSecret(plaintext: string): EncryptedJson {
  if (KEY.length !== 32) throw new Error('ENCRYPTION_KEY must decode to 32 bytes');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ct.toString('base64'),
    iv: iv.toString('base64'),
    key_id: KEY_ID,
    tag: tag.toString('base64'),
  };
}

export function decryptSecret(enc: EncryptedJson): string {
  const iv = Buffer.from(enc.iv, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  if (enc.tag) decipher.setAuthTag(Buffer.from(enc.tag, 'base64'));
  const pt = Buffer.concat([decipher.update(Buffer.from(enc.ciphertext, 'base64')), decipher.final()]);
  return pt.toString('utf8');
}

export function hmacSha256Hex(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}
