#!/usr/bin/env node
/**
 * CLI launcher for the local storage bridge.
 *
 *   STORAGE_API_KEY=sk_live_... storage-server-sdk
 *   STORAGE_API_KEY=sk_live_... storage-server-sdk --port 7071 --base-url https://api.example.com
 *
 * Prints the bridge URL and the gateway token the local app must send as
 * X-Local-Token. The token is printed once, here, and never logged again.
 */
import { createBridge } from './index.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const apiKey = process.env.STORAGE_API_KEY;
  if (!apiKey) {
    console.error('Error: set STORAGE_API_KEY in the environment.');
    process.exit(1);
  }

  const bridge = await createBridge({
    apiKey,
    baseUrl: arg('base-url') ?? process.env.STORAGE_BASE_URL,
    environment: (arg('environment') as 'live' | 'test' | undefined) ?? undefined,
    host: arg('host') ?? '127.0.0.1',
    port: arg('port') ? Number(arg('port')) : Number(process.env.PORT ?? 0),
    token: process.env.STORAGE_BRIDGE_TOKEN, // optional fixed token
    maxBodySize: arg('max-body') ?? process.env.STORAGE_MAX_BODY,
  });

  console.log('Storage bridge ready (localhost only).');
  console.log(`  URL:   ${bridge.url}`);
  console.log(`  Token: ${bridge.token}`);
  console.log('  Send the token on every request:  X-Local-Token: <token>');

  const shutdown = async (sig: string) => {
    console.log(`\n${sig} received, shutting down...`);
    await bridge.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start bridge:', err?.message ?? err);
  process.exit(1);
});
