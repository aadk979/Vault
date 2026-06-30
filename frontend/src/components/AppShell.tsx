'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Wordmark } from './Brand';
import { useAuth } from '@/lib/auth';
import { formatBytes } from '@/lib/format';
import { Files, Handshake, Images, HardDrive, Users, CreditCard, Code2, ScrollText, Settings, Shield, Menu, X } from 'lucide-react';

const NAV = [
  { href: '/app/files', label: 'Files', icon: Files },
  { href: '/app/shared', label: 'Shared with me', icon: Handshake },
  { href: '/app/galleries', label: 'Galleries', icon: Images },
  { href: '/app/storage', label: 'Storage', icon: HardDrive },
  { href: '/app/pools', label: 'Pools', icon: Users },
  { href: '/app/billing', label: 'Billing', icon: CreditCard },
  { href: '/app/developers', label: 'Developers', icon: Code2 },
  { href: '/app/audit', label: 'Audit log', icon: ScrollText },
  { href: '/app/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { me, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!loading && !me) router.replace('/login');
  }, [loading, me, router]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => { setMenuOpen(false); }, [pathname]);

  if (loading || !me) {
    return (
      <div className="auth-wrap"><div className="spinner" /></div>
    );
  }

  const s = me.storage;
  const pct = s && s.quota_bytes ? Math.min(100, (s.used_bytes / s.quota_bytes) * 100) : 0;

  return (
    <div className="app-shell">
      <header className="app-topbar">
        <button className="icon-btn" aria-label="Open menu" onClick={() => setMenuOpen(true)}><Menu size={18} /></button>
        <Wordmark />
        <span className="avatar">{(me.user.display_name || me.user.email)[0]?.toUpperCase()}</span>
      </header>

      {menuOpen && <div className="sidebar-scrim" onClick={() => setMenuOpen(false)} />}

      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="row between sidebar-drawer-head" style={{ padding: '0 8px 12px' }}>
          <Wordmark />
          <button className="icon-btn" aria-label="Close menu" onClick={() => setMenuOpen(false)}><X size={18} /></button>
        </div>
        <div className="sidebar-desktop-head" style={{ padding: '0 8px 20px' }}><Wordmark /></div>
        <nav className="stack" style={{ gap: 2 }}>
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={`side-link ${pathname?.startsWith(n.href) ? 'active' : ''}`}>
              <n.icon size={18} strokeWidth={1.75} /> {n.label}
            </Link>
          ))}
          {me.user.role === 'admin' && (
            <Link href="/app/admin" className={`side-link ${pathname?.startsWith('/app/admin') ? 'active' : ''}`}>
              <Shield size={18} strokeWidth={1.75} /> Admin
            </Link>
          )}
        </nav>

        <div className="card-white" style={{ marginTop: 24, padding: 14 }}>
          <div className="caption muted">Storage used</div>
          <div className="progress" style={{ margin: '8px 0' }}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <div className="caption">{formatBytes(s?.used_bytes)} / {formatBytes(s?.quota_bytes)}</div>
          <Link href="/app/billing" className="btn btn-secondary btn-sm btn-block" style={{ marginTop: 10 }}>Buy storage</Link>
        </div>

        <div style={{ marginTop: 'auto', paddingTop: 24 }}>
          <div className="row" style={{ padding: '0 8px' }}>
            <span className="avatar">{(me.user.display_name || me.user.email)[0]?.toUpperCase()}</span>
            <div className="grow" style={{ overflow: 'hidden' }}>
              <div className="caption" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {me.user.display_name || me.user.email}
              </div>
            </div>
          </div>
          <button className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 10 }} onClick={logout}>Sign out</button>
        </div>
      </aside>
      <main className="app-main">{children}</main>
    </div>
  );
}
