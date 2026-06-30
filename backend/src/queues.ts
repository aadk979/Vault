import { Queue } from 'bullmq';
import { redis } from './lib/redis.js';

// Shared ioredis connection for all producers. Cast: BullMQ bundles its own
// ioredis types, but accepts a top-level ioredis instance at runtime.
const connection = redis as any;

export const queues = {
  thumbnail: new Queue('thumbnail', { connection }),
  scan: new Queue('scan', { connection }),
  webhookDeliver: new Queue('webhook-deliver', { connection }),
  exportGen: new Queue('export-gen', { connection }),
};

export const QUEUE_NAMES = [
  'thumbnail',
  'scan',
  'webhook-deliver',
  'transform-evict',
  'blob-sweep',
  'purge-files',
  'purge-accounts',
  'export-gen',
  'audit-checkpoint',
  'partition-maintenance',
] as const;
