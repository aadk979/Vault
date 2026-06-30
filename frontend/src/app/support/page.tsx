'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';
import { BookOpen, MessageCircle, Activity, ChevronDown } from 'lucide-react';

const quick = [
  { icon: BookOpen, title: 'Documentation', body: 'Guides and a full developer reference.', href: '/docs' },
  { icon: Activity, title: 'System status', body: 'Check for ongoing incidents.', href: '/status' },
  { icon: MessageCircle, title: 'Contact us', body: 'Reach the team directly.', href: '/contact' },
];

const faqs = [
  { q: 'How does pay-once pricing work?', a: 'You start with 1 GiB free, forever. Need more? Buy 5 GiB blocks at S$11 each — any quantity, no subscription. Blocks never expire and your account is never deleted for inactivity.' },
  { q: 'What happens if I run out of space?', a: 'Uploads that would exceed your quota return a clear error. Just buy another block from the Billing page and the new capacity is available immediately.' },
  { q: 'Can admins see my files?', a: 'No. Admins see metadata and integrity hashes only — never your bytes. With client-side encryption enabled, the server stores ciphertext it cannot decrypt at all. See the security overview for details.' },
  { q: 'How do I get an API key?', a: 'Open Developers → API keys in your dashboard, pick an environment and scopes, and copy the key (shown once). The API keys guide walks through scopes and safe handling.' },
  { q: 'Do you offer refunds?', a: 'Storage blocks are one-time purchases. If something went wrong with a payment, contact us and we’ll make it right.' },
  { q: 'How do referrals work?', a: 'Share your referral code. When a friend signs up, both of you get a permanent +5 GiB grant — unlimited referrals, no catch.' },
];

export default function SupportPage() {
  return (
    <MarketingShell
      eyebrow="Support"
      title="How can we help?"
      subtitle="Browse the docs, check live status, or reach the team. Most answers are below."
      softHero
      actions={<Link href="/contact" className="btn btn-primary">Contact support</Link>}
    >
      <div className="grid grid-3" style={{ marginBottom: 56 }}>
        {quick.map((c) => (
          <Link key={c.title} href={c.href} className="card-elevated" style={{ display: 'block' }}>
            <c.icon size={24} strokeWidth={1.5} />
            <h3 className="title-sm" style={{ marginTop: 12 }}>{c.title}</h3>
            <p className="body-sm muted" style={{ marginTop: 6 }}>{c.body}</p>
          </Link>
        ))}
      </div>

      <h2 className="display-sm" style={{ marginBottom: 20 }}>Frequently asked</h2>
      <div className="stack" style={{ gap: 0, maxWidth: 760 }}>
        {faqs.map((f) => <Faq key={f.q} {...f} />)}
      </div>

      <div className="card center" style={{ padding: 48, marginTop: 56 }}>
        <h2 className="display-sm">Still stuck?</h2>
        <p className="body-md muted" style={{ marginTop: 12, maxWidth: 460, margin: '12px auto 0' }}>
          Send us the details and we’ll get back to you within one business day.
        </p>
        <div className="row" style={{ justifyContent: 'center', marginTop: 24 }}>
          <Link href="/contact" className="btn btn-primary">Get in touch</Link>
        </div>
      </div>
    </MarketingShell>
  );
}

function Faq({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ borderBottom: '1px solid var(--hairline)' }}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="row between"
        style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', padding: '18px 0', textAlign: 'left' }}
      >
        <span className="title-sm">{q}</span>
        <ChevronDown size={18} style={{ flex: 'none', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s', color: 'var(--muted)' }} />
      </button>
      {open && <p className="body-sm muted" style={{ paddingBottom: 18, maxWidth: 680 }}>{a}</p>}
    </div>
  );
}
