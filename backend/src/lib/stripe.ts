import Stripe from 'stripe';
import { config } from '../config.js';

export const stripeEnabled = Boolean(config.stripe.secretKey);

export const stripe = stripeEnabled
  ? new Stripe(config.stripe.secretKey, { apiVersion: '2024-06-20' })
  : (null as unknown as Stripe);
