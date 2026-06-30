'use client';

import { ReactNode } from 'react';
import { TopNav } from './TopNav';
import { Footer } from './Footer';

export function MarketingShell({
  eyebrow,
  title,
  subtitle,
  softHero,
  actions,
  children,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
  softHero?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <TopNav />
      <header className={`page-hero${softHero ? ' soft' : ''}`}>
        <div className="container">
          {eyebrow && <div className="eyebrow" style={{ marginBottom: 14 }}>{eyebrow}</div>}
          <h1 className="display-lg" style={{ maxWidth: 760 }}>{title}</h1>
          {subtitle && (
            <p className="body-md muted" style={{ marginTop: 16, maxWidth: 620, fontSize: 18 }}>{subtitle}</p>
          )}
          {actions && <div className="row" style={{ marginTop: 24, gap: 12 }}>{actions}</div>}
        </div>
      </header>
      <main className="section" style={{ paddingTop: 56, paddingBottom: 96 }}>
        <div className="container">{children}</div>
      </main>
      <Footer />
    </>
  );
}
