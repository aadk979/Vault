/**
 * @platform/storage-server-sdk
 *
 * A localhost REST bridge over @platform/storage-sdk. Run it once on the dev's
 * machine; their app — in any language — gets the full SDK by making HTTP
 * requests to 127.0.0.1, with no client to port.
 *
 *   import { createBridge } from '@platform/storage-server-sdk';
 *   const bridge = await createBridge({ apiKey: 'sk_live_...' });
 *   console.log(bridge.url, bridge.token); // hand these to the local app
 *
 * The real API key stays inside this process; callers authenticate to the
 * bridge with a per-run gateway token and may only connect from loopback.
 */
import express from 'express';
import type { Server } from 'node:http';
import { StorageClient, type StorageClientOptions } from '@platform/storage-sdk';
import { buildRouter } from './routes.js';
import { localhostGuard, generateToken } from './security.js';

export interface BridgeOptions extends StorageClientOptions {
  /** Loopback port. 0 (default) picks a free port. */
  port?: number;
  /** Loopback host to bind. Default '127.0.0.1'. Use '::1' for IPv6. */
  host?: string;
  /** Gateway token required on every request. Auto-generated if omitted. */
  token?: string;
  /** Max request body size (upload cap). Default '256mb'. */
  maxBodySize?: string;
}

export interface Bridge {
  /** Base URL, e.g. http://127.0.0.1:7071 */
  url: string;
  /** Token callers must send as X-Local-Token. */
  token: string;
  port: number;
  host: string;
  server: Server;
  /** Gracefully stop the bridge. */
  close(): Promise<void>;
}

export async function createBridge(opts: BridgeOptions): Promise<Bridge> {
  if (!opts.apiKey) throw new Error('createBridge: apiKey is required.');

  const host = opts.host ?? '127.0.0.1';
  const token = opts.token ?? generateToken();
  const maxBodySize = opts.maxBodySize ?? '256mb';

  const client = new StorageClient({
    apiKey: opts.apiKey,
    baseUrl: opts.baseUrl,
    environment: opts.environment,
  });

  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  // Never honor proxy headers — peer-address checks must see the real socket.
  app.set('trust proxy', false);

  // Gate everything before any body is parsed or routed.
  app.use(localhostGuard({ token }));

  // Body parsers: JSON for metadata/base64 uploads, raw for octet-stream uploads.
  app.use(express.json({ limit: maxBodySize }));
  app.use(express.raw({ type: 'application/octet-stream', limit: maxBodySize }));

  app.use(buildRouter(client));

  // 404 + error fallbacks in the platform error shape.
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such endpoint.' } });
  });
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err?.type === 'entity.too.large' ? 413 : 400;
    res.status(status).json({
      error: { code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', message: err?.message ?? 'Request failed.' },
    });
  });

  const server = await new Promise<Server>((resolve, reject) => {
    const s = app.listen(opts.port ?? 0, host, () => resolve(s));
    s.on('error', reject);
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : (opts.port ?? 0);
  const displayHost = host === '::1' ? '[::1]' : host;

  return {
    url: `http://${displayHost}:${port}`,
    token,
    port,
    host,
    server,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      ),
  };
}

export { localhostGuard, generateToken, isLoopbackAddr } from './security.js';
export { buildRouter } from './routes.js';
export default createBridge;
