'use client';
import Link from 'next/link';
import { Wordmark } from './Brand';
import { useAuth } from '@/lib/auth';

export function TopNav() {
  const { me } = useAuth();
  return (
    <nav className="topnav">
      <div className="container">
        <div className="row" style={{ gap: 40 }}>
          <Wordmark />
          <div className="row hidden-mobile" style={{ gap: 24 }}>
            <Link href="/#features" className="nav-link">Product</Link>
            <Link href="/#pricing" className="nav-link">Pricing</Link>
            <Link href="/#developers" className="nav-link">Developers</Link>
            <Link href="/#security" className="nav-link">Security</Link>
          </div>
        </div>
        <div className="row" style={{ gap: 14 }}>
          {me ? (
            <Link href="/app/files" className="btn btn-primary btn-sm" style={{ height: 40 }}>Dashboard</Link>
          ) : (
            <>
              <Link href="/login" className="nav-link hidden-mobile">Sign in</Link>
              <Link href="/register" className="btn btn-primary">Sign up free</Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
