'use client';
import Link from 'next/link';

export function Wordmark({ dark }: { dark?: boolean }) {
  return (
    <Link href="/" className="wordmark" style={dark ? { color: 'var(--on-dark)' } : undefined}>
      <span className="dot" />
      Vault
    </Link>
  );
}
