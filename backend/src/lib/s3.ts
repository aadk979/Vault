import {
  S3Client,
  HeadObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';
import type { Readable } from 'node:stream';
import { config } from '../config.js';

export const s3 = new S3Client({
  region: config.s3.region,
  endpoint: config.s3.endpoint,
  forcePathStyle: config.s3.forcePathStyle,
  credentials: {
    accessKeyId: config.s3.accessKeyId,
    secretAccessKey: config.s3.secretAccessKey,
  },
});

const BUCKET = config.s3.bucket;

export async function presignPut(key: string, contentType: string, ttl = 900): Promise<string> {
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }), {
    expiresIn: ttl,
  });
}

export async function presignGet(key: string, ttl = 300, filename?: string): Promise<string> {
  // Prefer the CDN for renderable objects when configured.
  const cmd = new GetObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ResponseContentDisposition: filename ? `attachment; filename="${filename}"` : undefined,
  });
  const url = await getSignedUrl(s3, cmd, { expiresIn: ttl });
  if (config.s3.cdnBaseUrl && !filename) {
    // Naive CDN rewrite for path-style URLs.
    return url.replace(/^https?:\/\/[^/]+/, config.s3.cdnBaseUrl);
  }
  return url;
}

export async function headObject(key: string) {
  return s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
}

export async function deleteObject(key: string) {
  return s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}

export async function getObjectBuffer(key: string): Promise<Buffer> {
  const out = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const chunks: Buffer[] = [];
  for await (const c of out.Body as any) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

export async function putObjectBuffer(key: string, body: Buffer, contentType: string) {
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: contentType }));
}

/** Stream an object's bytes (caller is responsible for consuming/destroying). */
export async function getObjectStream(key: string): Promise<Readable> {
  const out = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  return out.Body as Readable;
}

/**
 * Stream an object and compute its SHA-256 and byte length in a single pass,
 * without buffering the whole object in memory. Used to verify that uploaded
 * bytes match the content hash the client declared (content-address integrity).
 */
export async function hashObject(key: string): Promise<{ sha256hex: string; size: number }> {
  const out = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const hash = crypto.createHash('sha256');
  let size = 0;
  for await (const chunk of out.Body as AsyncIterable<Uint8Array>) {
    const b = Buffer.from(chunk);
    size += b.length;
    hash.update(b);
  }
  return { sha256hex: hash.digest('hex'), size };
}

export const bucket = BUCKET;
