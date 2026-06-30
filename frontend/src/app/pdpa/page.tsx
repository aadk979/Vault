'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';

export default function PdpaPage() {
  return (
    <MarketingShell
      eyebrow="Legal"
      title="PDPA &amp; data protection"
      subtitle="How Vault collects, uses, and protects your personal data under Singapore’s Personal Data Protection Act (PDPA)."
      softHero
    >
      <div className="prose" style={{ maxWidth: 760 }}>
        <p className="muted">Last updated 30 June 2026. This summary is provided for transparency and is not legal advice.</p>

        <h2>1. Data we collect</h2>
        <ul>
          <li><strong>Account data</strong> — email address and authentication credentials.</li>
          <li><strong>Content metadata</strong> — filenames, sizes, MIME types and SHA-256 hashes of files you upload.</li>
          <li><strong>Usage &amp; audit data</strong> — uploads, downloads, deletes and share activity, recorded in your audit log.</li>
          <li><strong>Billing data</strong> — purchase records for storage blocks, processed by our payment provider.</li>
        </ul>
        <p>With client-side encryption enabled, the contents of your files are never accessible to us.</p>

        <h2>2. How we use your data</h2>
        <p>We process personal data to operate your account, store and serve your files, enforce quota and security, prevent abuse, process payments, and provide support. We do not sell your personal data.</p>

        <h2>3. Consent &amp; purpose limitation</h2>
        <p>By creating an account you consent to the processing described here. We collect only what is reasonable for these purposes and retain it only as long as needed to provide the service or as required by law.</p>

        <h2>4. Your rights</h2>
        <ul>
          <li><strong>Access</strong> — request a copy of the personal data we hold about you.</li>
          <li><strong>Correction</strong> — ask us to correct inaccurate data.</li>
          <li><strong>Withdrawal of consent</strong> — withdraw consent, subject to legal or contractual limits.</li>
          <li><strong>Deletion</strong> — close your account and request erasure of your personal data.</li>
        </ul>
        <p>You can export your audit log and delete files directly from your <Link href="/app/files">dashboard</Link> at any time.</p>

        <h2>5. Protection &amp; retention</h2>
        <p>Data is encrypted in transit and at rest, access is scoped per-user at the database level, and our admin model prevents staff from reading file contents. See the <Link href="/security">security overview</Link> for details. When you delete data or close your account, we remove it within a reasonable period except where retention is legally required.</p>

        <h2>6. Data Protection Officer</h2>
        <p>Questions, access requests, or complaints about personal data can be sent to our Data Protection Officer at <a href="mailto:dpo@vault.example">dpo@vault.example</a>. We aim to respond within 30 days, in line with PDPA timelines.</p>

        <hr />
        <p className="muted">Need something else? Reach the team via <Link href="/contact">Contact</Link> or <Link href="/support">Support</Link>.</p>
      </div>
    </MarketingShell>
  );
}
