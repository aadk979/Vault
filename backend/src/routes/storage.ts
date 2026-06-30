import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { withUser, sysQuery } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { stripe, stripeEnabled } from '../lib/stripe.js';
import { sendEmail } from '../lib/email.js';

export default async function storageRoutes(app: FastifyInstance) {
  app.get('/summary', async (req) => {
    app.requireScope(req, 'storage:read');
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT quota_bytes, used_bytes, quota_bytes - used_bytes AS available_bytes,
                CASE WHEN quota_bytes = 0 THEN 0
                     ELSE round(used_bytes * 100.0 / quota_bytes, 2) END AS pct_used
         FROM quota_counters WHERE user_id = $1 AND pool_id IS NULL`,
        [userId]
      );
      return r.rows[0] ?? { quota_bytes: 0, used_bytes: 0, available_bytes: 0, pct_used: 0 };
    });
  });

  app.get('/grants', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT id, grant_type, bytes, pool_id, payment_id, source_user_id, note,
                created_at, revoked_at
         FROM storage_grants WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return { grants: r.rows };
    });
  });

  app.get('/payments', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT id, amount_cents, currency, units_purchased, unit_price_cents, bytes_granted,
                status, created_at, succeeded_at
         FROM payments WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return { payments: r.rows };
    });
  });

  // Create a Stripe Checkout session (or a mock session in dev).
  app.post('/purchase', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(z.object({ units: z.number().int().min(1).max(100) }), req.body);
    const unitPrice = config.features.unitPriceCents;
    const amount = body.units * unitPrice;
    const bytesGranted = body.units * config.features.unitSizeBytes;
    const sessionId = stripeEnabled ? undefined : `cs_mock_${crypto.randomUUID()}`;

    const paymentId = await withUser(userId, async (db) => {
      const r = await db.query(
        `INSERT INTO payments
           (user_id, amount_cents, currency, units_purchased, unit_price_cents,
            bytes_granted, status, stripe_checkout_session_id)
         VALUES ($1,$2,'SGD',$3,$4,$5,'pending',$6) RETURNING id`,
        [userId, amount, body.units, unitPrice, bytesGranted, sessionId ?? null]
      );
      return r.rows[0].id;
    });

    if (!stripeEnabled) {
      // Dev path: a fake checkout the frontend can "complete" locally.
      return {
        checkout_url: `${config.appPublicUrl}/app/billing/mock-checkout?session=${sessionId}&payment=${paymentId}`,
        mock: true,
        session_id: sessionId,
      };
    }

    // Ensure a Stripe customer.
    let customerId: string;
    const existing = await withUser(userId, (db) =>
      db.query(`SELECT stripe_customer_id FROM billing_customers WHERE user_id = $1`, [userId])
    );
    if (existing.rows[0]) {
      customerId = existing.rows[0].stripe_customer_id;
    } else {
      const email = (await withUser(userId, (db) => db.query(`SELECT email FROM users WHERE id=$1`, [userId])))
        .rows[0].email;
      const cust = await stripe.customers.create({ email });
      customerId = cust.id;
      await withUser(userId, (db) =>
        db.query(`INSERT INTO billing_customers (user_id, stripe_customer_id) VALUES ($1,$2)`, [userId, customerId])
      );
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer: customerId,
      line_items: config.stripe.unitPriceId
        ? [{ price: config.stripe.unitPriceId, quantity: body.units }]
        : [
            {
              quantity: body.units,
              price_data: {
                currency: 'sgd',
                unit_amount: unitPrice,
                product_data: { name: '5 GiB storage block' },
              },
            },
          ],
      success_url: `${config.appPublicUrl}/app/billing?status=success`,
      cancel_url: `${config.appPublicUrl}/app/billing?status=cancel`,
      metadata: { payment_id: paymentId, user_id: userId },
    });

    await withUser(userId, (db) =>
      db.query(`UPDATE payments SET stripe_checkout_session_id = $2 WHERE id = $1`, [paymentId, session.id])
    );
    return { checkout_url: session.url, session_id: session.id };
  });

  // Dev-only: simulate Stripe completing the mock checkout.
  app.post('/purchase/mock-complete', async (req, reply) => {
    if (stripeEnabled || config.env === 'production') throw new ApiError('FORBIDDEN');
    const body = parse(z.object({ session_id: z.string() }), req.body);
    const r = await sysQuery(`SELECT * FROM stripe_complete_payment($1)`, [body.session_id]);
    if (r.rows.length === 0) throw new ApiError('NOT_FOUND', 'Unknown checkout session');
    return reply.send({ completed: true });
  });

  // Gift / transfer a grant by recipient email.
  app.post('/gift', async (req) => {
    app.requireScope(req, 'storage:read');
    const { userId } = req.auth!;
    const body = parse(
      z.object({
        to_email: z.string().email(),
        grant_id: z.string().uuid(),
        transfer_type: z.enum(['gift', 'transfer']).default('gift'),
      }),
      req.body
    );
    const recipient = (await sysQuery(`SELECT find_active_user_by_email($1) AS id`, [body.to_email])).rows[0].id;
    if (!recipient) throw new ApiError('NOT_FOUND', 'No active user with that email');
    if (recipient === userId) throw new ApiError('VALIDATION_ERROR', 'Cannot transfer to yourself');

    try {
      await sysQuery(`SELECT transfer_grant($1,$2,$3,$4)`, [userId, body.grant_id, recipient, body.transfer_type]);
    } catch (e: any) {
      if (String(e.message).includes('not found')) throw new ApiError('NOT_FOUND', 'Grant not found');
      throw e;
    }
    await sendEmail(body.to_email, 'You received storage', `Someone ${body.transfer_type}ed you storage space.`);
    return { ok: true };
  });
}
