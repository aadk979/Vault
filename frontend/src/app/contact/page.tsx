'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';
import { Mail, LifeBuoy, ShieldCheck } from 'lucide-react';

const channels = [
  { icon: LifeBuoy, title: 'Support', body: 'Account, billing and how-to questions.', href: '/support', cta: 'Visit support' },
  { icon: ShieldCheck, title: 'Security', body: 'Report a vulnerability responsibly.', href: 'mailto:security@vault.example', cta: 'security@vault.example' },
  { icon: Mail, title: 'General', body: 'Partnerships, press and everything else.', href: 'mailto:hello@vault.example', cta: 'hello@vault.example' },
];

export default function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState('General');
  const [message, setMessage] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const subject = encodeURIComponent(`[${topic}] message from ${name || 'a visitor'}`);
    const body = encodeURIComponent(`${message}\n\n— ${name}${email ? ` (${email})` : ''}`);
    window.location.href = `mailto:hello@vault.example?subject=${subject}&body=${body}`;
  }

  return (
    <MarketingShell
      eyebrow="Contact"
      title="Get in touch."
      subtitle="Pick the channel that fits, or send us a note below — it opens a pre-filled email to our team."
      softHero
    >
      <div className="grid grid-3" style={{ marginBottom: 56 }}>
        {channels.map((c) => (
          <div key={c.title} className="card">
            <c.icon size={24} strokeWidth={1.5} />
            <h3 className="title-sm" style={{ marginTop: 12 }}>{c.title}</h3>
            <p className="body-sm muted" style={{ marginTop: 6, marginBottom: 12 }}>{c.body}</p>
            {c.href.startsWith('/') ? (
              <Link href={c.href} className="text-link">{c.cta} →</Link>
            ) : (
              <a href={c.href} className="text-link">{c.cta} →</a>
            )}
          </div>
        ))}
      </div>

      <div style={{ maxWidth: 560 }}>
        <h2 className="display-sm" style={{ marginBottom: 20 }}>Send a message</h2>
        <form onSubmit={submit}>
          <div className="grid grid-2" style={{ gap: 16 }}>
            <div className="field"><label className="label">Name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} required /></div>
            <div className="field"><label className="label">Email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
          </div>
          <div className="field"><label className="label">Topic</label>
            <select className="select" value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option>General</option><option>Support</option><option>Billing</option><option>Security</option><option>Partnership</option>
            </select>
          </div>
          <div className="field"><label className="label">Message</label><textarea className="textarea" value={message} onChange={(e) => setMessage(e.target.value)} required /></div>
          <button className="btn btn-primary btn-block" disabled={!name || !email || !message}>Send message</button>
        </form>
      </div>
    </MarketingShell>
  );
}
