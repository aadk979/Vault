/**
 * Maps every StorageClient method to a REST endpoint. The bridge owns the real
 * API key; callers only ever talk to localhost, so the key never leaves the host.
 *
 * Endpoint                              SDK method
 * ----------------------------------    --------------------------------
 * GET    /v1/health                     (liveness, unauthenticated path is guarded too)
 * POST   /v1/files/upload               upload()            (accepts poolId)
 * GET    /v1/files                      listFiles()         (accepts poolId)
 * GET    /v1/files/:id                  getFile()
 * DELETE /v1/files/:id                  deleteFile()
 * POST   /v1/files/:id/move             moveFile()
 * POST   /v1/files/:id/download-link    getDownloadLink()
 * GET    /v1/files/:id/content          download()  -> raw bytes
 * POST   /v1/files/:id/share/link       createShareLink()
 * GET    /v1/storage/summary            getStorageStatus()
 * GET    /v1/pools                      listPools()
 * POST   /v1/pools                      createPool()
 * PATCH  /v1/pools/:id                  updatePool()
 * DELETE /v1/pools/:id                  deletePool()
 * GET    /v1/pools/:id/storage          getPoolStorage()
 * GET    /v1/pools/:id/members          listPoolMembers()
 * POST   /v1/pools/:id/members          invitePoolMember()
 * POST   /v1/pools/:id/members/accept   acceptPoolInvite()
 * DELETE /v1/pools/:id/members/:userId  removePoolMember()
 * POST   /v1/pools/:id/grants           addPoolGrant()
 * POST   /v1/webhooks                   createWebhook()
 */
import { Router, type Request, type Response } from 'express';
import { StorageClient, StorageError } from '@platform/storage-sdk';

/** Run an SDK call and translate StorageError into the platform error shape. */
async function forward(res: Response, fn: () => Promise<unknown>): Promise<void> {
  try {
    const out = await fn();
    if (out === undefined) {
      res.status(204).end();
    } else {
      res.json(out);
    }
  } catch (err) {
    if (err instanceof StorageError) {
      res.status(err.status || 502).json({
        error: { code: err.code, message: err.message, details: err.details },
      });
    } else {
      res.status(502).json({
        error: { code: 'UPSTREAM_ERROR', message: (err as Error).message ?? 'Upstream call failed' },
      });
    }
  }
}

/** Parse a comma-separated query value into a string[] (undefined if absent). */
function csv(v: unknown): string[] | undefined {
  if (typeof v !== 'string' || v === '') return undefined;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

export function buildRouter(client: StorageClient): Router {
  const r = Router();

  r.get('/v1/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'storage-server-sdk' });
  });

  // --- Upload -------------------------------------------------------------
  // Two body forms, both giving full parity with the SDK's binary upload:
  //   • application/json          { filename, mimeType?, folderId?,
  //                                 clientEncrypted?, contentBase64 }
  //   • application/octet-stream  raw bytes; metadata in query string
  //                               (?filename=&mimeType=&folderId=&clientEncrypted=)
  r.post('/v1/files/upload', (req: Request, res: Response) => {
    let bytes: Uint8Array;
    let filename: string | undefined;
    let mimeType: string | undefined;
    let folderId: string | undefined;
    let poolId: string | undefined;
    let clientEncrypted = false;

    if (Buffer.isBuffer(req.body)) {
      // Raw octet-stream path.
      bytes = new Uint8Array(req.body);
      filename = typeof req.query.filename === 'string' ? req.query.filename : undefined;
      mimeType = typeof req.query.mimeType === 'string' ? req.query.mimeType : undefined;
      folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
      poolId = typeof req.query.poolId === 'string' ? req.query.poolId : undefined;
      clientEncrypted = req.query.clientEncrypted === 'true';
    } else {
      const b = req.body ?? {};
      if (typeof b.contentBase64 !== 'string') {
        return void res.status(400).json({
          error: { code: 'BAD_REQUEST', message: 'contentBase64 (base64 file body) is required for JSON uploads.' },
        });
      }
      bytes = new Uint8Array(Buffer.from(b.contentBase64, 'base64'));
      filename = b.filename;
      mimeType = b.mimeType;
      folderId = b.folderId;
      poolId = b.poolId;
      clientEncrypted = b.clientEncrypted === true;
    }

    if (!filename) {
      return void res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'filename is required.' },
      });
    }

    return void forward(res, () =>
      client.upload({ file: bytes, filename: filename!, mimeType, folderId, poolId, clientEncrypted }),
    );
  });

  // --- List ---------------------------------------------------------------
  r.get('/v1/files', (req: Request, res: Response) => {
    const q = req.query;
    forward(res, () =>
      client.listFiles({
        folderId: typeof q.folderId === 'string' ? q.folderId : undefined,
        poolId: typeof q.poolId === 'string' ? q.poolId : undefined,
        tags: csv(q.tags),
        mimeType: typeof q.mimeType === 'string' ? q.mimeType : undefined,
        search: typeof q.search === 'string' ? q.search : undefined,
        sort: q.sort as any,
        dir: q.dir as any,
        page: q.page !== undefined ? Number(q.page) : undefined,
        limit: q.limit !== undefined ? Number(q.limit) : undefined,
      }),
    );
  });

  // --- Single file metadata ----------------------------------------------
  r.get('/v1/files/:id', (req: Request, res: Response) => {
    forward(res, () => client.getFile(req.params.id));
  });

  // --- Delete -------------------------------------------------------------
  r.delete('/v1/files/:id', (req: Request, res: Response) => {
    forward(res, () => client.deleteFile(req.params.id));
  });

  // --- Download link (metadata) ------------------------------------------
  r.post('/v1/files/:id/download-link', (req: Request, res: Response) => {
    forward(res, () => client.getDownloadLink(req.params.id));
  });

  // --- Download bytes -----------------------------------------------------
  // Streams the raw file body back to the local caller. ?as=base64 returns a
  // JSON envelope instead, for callers that prefer not to handle binary.
  r.get('/v1/files/:id/content', async (req: Request, res: Response) => {
    try {
      const [meta, buf] = await Promise.all([
        client.getFile(req.params.id),
        client.download(req.params.id),
      ]);
      const body = Buffer.from(buf);
      if (req.query.as === 'base64') {
        res.json({
          id: meta.id,
          filename: meta.original_filename,
          mime_type: meta.mime_type,
          size_bytes: body.byteLength,
          contentBase64: body.toString('base64'),
        });
        return;
      }
      res.setHeader('Content-Type', meta.mime_type || 'application/octet-stream');
      res.setHeader('Content-Length', String(body.byteLength));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${(meta.original_filename || meta.id).replace(/"/g, '')}"`,
      );
      res.end(body);
    } catch (err) {
      if (err instanceof StorageError) {
        res.status(err.status || 502).json({ error: { code: err.code, message: err.message } });
      } else {
        res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: (err as Error).message } });
      }
    }
  });

  // --- Share link ---------------------------------------------------------
  r.post('/v1/files/:id/share/link', (req: Request, res: Response) => {
    const b = req.body ?? {};
    forward(res, () =>
      client.createShareLink(req.params.id, {
        expiresAt: b.expiresAt ? new Date(b.expiresAt) : undefined,
        maxUses: b.maxUses,
        password: b.password,
        allowDownload: b.allowDownload,
        label: b.label,
      }),
    );
  });

  // --- Move file between personal storage and a pool ----------------------
  // Body: { poolId: string | null }. null moves the file back to personal storage.
  r.post('/v1/files/:id/move', (req: Request, res: Response) => {
    const b = req.body ?? {};
    if (!('poolId' in b)) {
      return void res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'poolId is required (use null to move to personal storage).' },
      });
    }
    return void forward(res, () => client.moveFile(req.params.id, b.poolId ?? null));
  });

  // --- Storage summary ----------------------------------------------------
  r.get('/v1/storage/summary', (_req: Request, res: Response) => {
    forward(res, () => client.getStorageStatus());
  });

  // --- Pools --------------------------------------------------------------
  // Shared storage pools. Pool uploads/listing go through the file endpoints
  // above with poolId; these manage the pools themselves and their members.
  r.get('/v1/pools', (_req: Request, res: Response) => {
    forward(res, () => client.listPools());
  });

  r.post('/v1/pools', (req: Request, res: Response) => {
    const b = req.body ?? {};
    if (typeof b.name !== 'string' || b.name === '') {
      return void res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'name is required.' },
      });
    }
    return void forward(res, () => client.createPool({ name: b.name }));
  });

  r.patch('/v1/pools/:id', (req: Request, res: Response) => {
    const b = req.body ?? {};
    if (typeof b.name !== 'string' || b.name === '') {
      return void res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'name is required.' },
      });
    }
    return void forward(res, () => client.updatePool(req.params.id, { name: b.name }));
  });

  r.delete('/v1/pools/:id', (req: Request, res: Response) => {
    forward(res, () => client.deletePool(req.params.id));
  });

  r.get('/v1/pools/:id/storage', (req: Request, res: Response) => {
    forward(res, () => client.getPoolStorage(req.params.id));
  });

  r.get('/v1/pools/:id/members', (req: Request, res: Response) => {
    forward(res, () => client.listPoolMembers(req.params.id));
  });

  r.post('/v1/pools/:id/members', (req: Request, res: Response) => {
    const b = req.body ?? {};
    if (typeof b.email !== 'string' || b.email === '') {
      return void res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'email is required.' },
      });
    }
    return void forward(res, () =>
      client.invitePoolMember(req.params.id, { email: b.email, quotaCapBytes: b.quotaCapBytes }),
    );
  });

  r.post('/v1/pools/:id/members/accept', (req: Request, res: Response) => {
    forward(res, () => client.acceptPoolInvite(req.params.id));
  });

  r.delete('/v1/pools/:id/members/:userId', (req: Request, res: Response) => {
    forward(res, () => client.removePoolMember(req.params.id, req.params.userId));
  });

  r.post('/v1/pools/:id/grants', (req: Request, res: Response) => {
    const b = req.body ?? {};
    if (typeof b.grantId !== 'string' || b.grantId === '') {
      return void res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'grantId is required.' },
      });
    }
    return void forward(res, () => client.addPoolGrant(req.params.id, b.grantId));
  });

  // --- Webhooks -----------------------------------------------------------
  r.post('/v1/webhooks', (req: Request, res: Response) => {
    const b = req.body ?? {};
    forward(res, () =>
      client.createWebhook({ url: b.url, events: b.events, environment: b.environment }),
    );
  });

  return r;
}
