import type { FastifyInstance } from 'fastify';
import { sysQuery } from '../db.js';
import { config } from '../config.js';
import { stripe, stripeEnabled } from '../lib/stripe.js';

export default async function stripeRoutes(app: FastifyInstance) {
  app.post('/webhooks/stripe', async (req, reply) => {
    let event: any;
    if (stripeEnabled && config.stripe.webhookSecret) {
      const sig = req.headers['stripe-signature'] as string;
      try {
        event = stripe.webhooks.constructEvent((req as any).rawBody, sig, config.stripe.webhookSecret);
      } catch (e) {
        return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Invalid Stripe signature' } });
      }
    } else {
      event = req.body;
    }

    // Idempotency: claim the event id; stop if already processed.
    const claimed = (await sysQuery(`SELECT stripe_claim_event($1,$2,$3) AS ok`, [
      event.id,
      event.type,
      JSON.stringify(event),
    ])).rows[0].ok;
    if (!claimed) return reply.send({ received: true, duplicate: true });

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      await sysQuery(`SELECT * FROM stripe_complete_payment($1)`, [session.id]);
    }

    await sysQuery(`UPDATE stripe_webhook_events SET processed_at=now() WHERE id=$1`, [event.id]).catch(() => {});
    return reply.send({ received: true });
  });
}
