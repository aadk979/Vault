import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';

/**
 * Transactional email. Uses an SMTP transport (e.g. AWS SES SMTP) when
 * SMTP_HOST is set; otherwise logs to the console so local development needs no
 * external account.
 */
let transporter: Transporter | null = null;
function getTransport(): Transporter | null {
  if (!config.email.smtp.host) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.email.smtp.host,
      port: config.email.smtp.port,
      secure: config.email.smtp.secure,
      auth: config.email.smtp.user
        ? { user: config.email.smtp.user, pass: config.email.smtp.pass }
        : undefined,
    });
  }
  return transporter;
}

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  const transport = getTransport();
  if (!transport) {
    console.log(`\n[email] to=${to}\n  subject: ${subject}\n  ${html.replace(/<[^>]+>/g, '').trim()}\n`);
    return;
  }
  try {
    await transport.sendMail({ from: config.email.from, to, subject, html });
  } catch (err) {
    console.error('[email] send failed', err);
  }
}

export function link(path: string): string {
  return `${config.appPublicUrl}${path}`;
}
