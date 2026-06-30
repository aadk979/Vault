'use client';

import { useEffect, useState } from 'react';
import { ShieldAlert, Monitor } from 'lucide-react';

/**
 * Wraps security-sensitive page content (API keys, webhooks, audit log).
 * On small screens it hides the content behind a warning and only renders
 * it once the user explicitly chooses to force it.
 */
export function SensitiveOnMobile({ title, children }: { title: string; children: React.ReactNode }) {
  const [isMobile, setIsMobile] = useState(false);
  const [forced, setForced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 860px)');
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  if (isMobile && !forced) {
    return (
      <div className="sensitive-guard">
        <div className="sensitive-guard-icon"><ShieldAlert size={26} strokeWidth={1.75} /></div>
        <h1 className="title-lg" style={{ marginBottom: 10 }}>{title} is a sensitive page</h1>
        <p className="body-sm muted" style={{ marginBottom: 16 }}>
          This page exposes credentials and security-critical data. It’s best viewed on a desktop or
          laptop, where you can verify the full screen and copy values securely.
        </p>
        <div className="row" style={{ justifyContent: 'center', gap: 6, color: 'var(--muted)', marginBottom: 20 }}>
          <Monitor size={16} /> <span className="caption">Recommended on a larger screen</span>
        </div>
        <button className="btn btn-secondary btn-block" onClick={() => setForced(true)}>
          View anyway on this device
        </button>
      </div>
    );
  }

  return <>{children}</>;
}
