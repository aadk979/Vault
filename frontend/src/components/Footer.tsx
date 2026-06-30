'use client';
import Link from 'next/link';
import { Wordmark } from './Brand';

const cols = [
  {
    h: 'Product',
    links: [
      ['Files', '/product#files'],
      ['Galleries', '/product#galleries'],
      ['Sharing', '/product#sharing'],
      ['Pools', '/product#pools'],
    ],
  },
  {
    h: 'Developers',
    links: [
      ['API', '/developers/api'],
      ['SDK', '/developers/sdk'],
      ['Webhooks', '/developers/webhooks'],
      ['API keys', '/developers/api-keys'],
    ],
  },
  {
    h: 'Company',
    links: [
      ['About', '/about'],
      ['Security', '/security'],
      ['PDPA', '/pdpa'],
      ['Contact', '/contact'],
    ],
  },
  {
    h: 'Resources',
    links: [
      ['Docs', '/docs'],
      ['Status', '/status'],
      ['Changelog', '/changelog'],
      ['Support', '/support'],
    ],
  },
] as const;

export function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-cols">
        <div>
          <Wordmark dark />
          <p className="body-sm" style={{ color: 'var(--on-dark-soft)', marginTop: 16, maxWidth: 280 }}>
            Pay once, own forever. Personal cloud storage with a transparent audit trail and a developer-first API.
          </p>
        </div>
        {cols.map((c) => (
          <div key={c.h} className="stack" style={{ gap: 10 }}>
            <div className="title-sm" style={{ color: 'var(--on-dark)' }}>{c.h}</div>
            {c.links.map(([label, href]) => (
              <Link key={label} href={href}>{label}</Link>
            ))}
          </div>
        ))}
      </div>
      <div className="container" style={{ marginTop: 40 }}>
        <span className="caption" style={{ color: 'var(--muted-soft)' }}>© {new Date().getFullYear()} Vault. Built to the Digital Storage Platform spec.</span>
      </div>
    </footer>
  );
}
