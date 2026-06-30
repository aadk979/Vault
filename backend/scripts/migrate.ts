/**
 * Local migration / bootstrap runner.
 *   1. Applies infra/schema.sql (idempotent — DO-blocks guard enum/role creation).
 *   2. Applies infra/seed.sql (scopes, login roles, demo admin).
 *   3. Ensures the current + next month audit_log / share_link_accesses partitions.
 *   4. Generates a dev RS256 JWT keypair into backend/keys if missing.
 *   5. Sets the demo admin password via bcrypt.
 *
 * Connects as the migrate (superuser) role from DATABASE_MIGRATE_URL.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import 'dotenv/config';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..', '..');

function monthRange(d: Date): { name: string; from: string; to: string } {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0-based
  const pad = (n: number) => String(n + 1).padStart(2, '0');
  const next = new Date(Date.UTC(y, m + 1, 1));
  return {
    name: `${y}_${pad(m)}`,
    from: `${y}-${pad(m)}-01`,
    to: `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-01`,
  };
}

async function ensurePartitions(client: pg.Client) {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  for (const d of [now, next]) {
    const r = monthRange(d);
    for (const base of ['audit_log', 'share_link_accesses']) {
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${base}_${r.name}
         PARTITION OF ${base} FOR VALUES FROM ('${r.from}') TO ('${r.to}')`
      );
    }
  }
}

function ensureJwtKeys() {
  const keyDir = resolve(__dirname, '..', 'keys');
  const priv = resolve(keyDir, 'jwt_private.pem');
  const pub = resolve(keyDir, 'jwt_public.pem');
  if (existsSync(priv) && existsSync(pub)) return;
  mkdirSync(keyDir, { recursive: true });
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  writeFileSync(priv, privateKey);
  writeFileSync(pub, publicKey);
  console.log('• generated dev JWT keypair -> backend/keys');
}

async function main() {
  const url = process.env.DATABASE_MIGRATE_URL;
  if (!url) throw new Error('DATABASE_MIGRATE_URL not set');
  const client = new pg.Client({ connectionString: url });
  await client.connect();

  console.log('• applying schema.sql');
  await client.query(readFileSync(resolve(root, 'infra', 'schema.sql'), 'utf8'));

  console.log('• applying seed.sql');
  await client.query(readFileSync(resolve(root, 'infra', 'seed.sql'), 'utf8'));

  console.log('• applying app_functions.sql');
  await client.query(readFileSync(resolve(root, 'infra', 'app_functions.sql'), 'utf8'));

  console.log('• ensuring partitions');
  await ensurePartitions(client);

  console.log('• setting demo admin password');
  const hash = await bcrypt.hash('AdminPass!2026', 12);
  await client.query(`UPDATE users SET password_hash = $1 WHERE email = 'admin@example.com'`, [hash]);

  await client.end();
  ensureJwtKeys();
  
  console.log('✓ migration complete. Demo admin: admin@example.com / AdminPass!2026');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
