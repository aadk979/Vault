'use client';

import Link from 'next/link';
import { Code2, Server, ArrowRight, Check, Lock, Boxes } from 'lucide-react';
import { TopNav } from '@/components/TopNav';
import { Footer } from '@/components/Footer';

/**
 * SDK chooser. The footer's "SDK" link lands here first: an animated split that
 * explains the two integration paths and routes into the docs for whichever the
 * developer picks.
 */

const options = [
  {
    href: '/developers/sdk/typescript',
    icon: Code2,
    tag: 'Native library',
    title: 'TypeScript SDK',
    lede: 'Import the typed client straight into your Node 20+ or browser app.',
    best: 'Choose this if you build in TypeScript or JavaScript.',
    points: [
      'Fully typed — autocomplete on every call',
      'Runs in-process for the lowest latency',
      'Zero runtime dependencies; Node 20+ & browsers',
    ],
    cta: 'Open TypeScript docs',
    flow: 'native' as const,
  },
  {
    href: '/developers/sdk/server',
    icon: Server,
    tag: 'Any language',
    title: 'Server SDK',
    lede: 'Run a localhost service that exposes the full SDK over REST — call it from anything.',
    best: 'Choose this if your app isn’t in TypeScript.',
    points: [
      'Full SDK over REST — Python, Go, Rust, Ruby…',
      'Localhost-only and gateway-token secured',
      'Your API key never leaves the host',
    ],
    cta: 'Open Server SDK docs',
    flow: 'bridge' as const,
  },
];

function FlowDiagram({ kind }: { kind: 'native' | 'bridge' }) {
  if (kind === 'native') {
    return (
      <div className="sdk-flow" aria-hidden>
        <div className="sdk-node"><Boxes size={16} /> Your app</div>
        <div className="sdk-wire"><span className="sdk-pulse" /></div>
        <div className="sdk-node accent">Platform</div>
      </div>
    );
  }
  return (
    <div className="sdk-flow" aria-hidden>
      <div className="sdk-node">Any app</div>
      <div className="sdk-wire"><span className="sdk-pulse" /></div>
      <div className="sdk-node"><Lock size={14} /> 127.0.0.1</div>
      <div className="sdk-wire"><span className="sdk-pulse" style={{ animationDelay: '.6s' }} /></div>
      <div className="sdk-node accent">Platform</div>
    </div>
  );
}

export default function SdkChooser() {
  return (
    <>
      <TopNav />
      <header className="page-hero soft">
        <div className="container">
          <div className="eyebrow sdk-rise" style={{ marginBottom: 14 }}>Developers · SDKs</div>
          <h1 className="display-lg sdk-rise" style={{ animationDelay: '60ms' }}>Pick how you integrate</h1>
          <p className="body-md muted sdk-rise" style={{ marginTop: 16, maxWidth: 620, fontSize: 18, animationDelay: '120ms' }}>
            Two ways to talk to the platform. Use the native client if you live in TypeScript,
            or run a local bridge and reach the same SDK over REST from any language.
          </p>
        </div>
      </header>

      <main className="section" style={{ paddingTop: 56, paddingBottom: 96 }}>
        <div className="container">
          <div className="sdk-choose">
            {options.map((o, i) => (
              <Link key={o.href} href={o.href} className="sdk-card sdk-rise" style={{ animationDelay: `${180 + i * 90}ms` }}>
                <div className="row between">
                  <span className="sdk-icon"><o.icon size={22} strokeWidth={1.7} /></span>
                  <span className="badge badge-soft">{o.tag}</span>
                </div>

                <h2 className="title-lg" style={{ marginTop: 20 }}>{o.title}</h2>
                <p className="body-sm muted" style={{ marginTop: 8, minHeight: 42 }}>{o.lede}</p>

                <FlowDiagram kind={o.flow} />

                <p className="sdk-best">{o.best}</p>
                <ul className="sdk-points">
                  {o.points.map((p) => (
                    <li key={p}><Check size={15} strokeWidth={2.4} /> <span>{p}</span></li>
                  ))}
                </ul>

                <span className="sdk-go">{o.cta} <ArrowRight size={17} /></span>
              </Link>
            ))}
          </div>

          <p className="body-sm muted" style={{ textAlign: 'center', marginTop: 40 }}>
            Not sure? If you can <code className="mono">npm install</code>, start with the{' '}
            <Link href="/developers/sdk/typescript" className="link-accent">TypeScript SDK</Link>. Everything else, use the{' '}
            <Link href="/developers/sdk/server" className="link-accent">Server SDK</Link>. Prefer raw HTTP? See the{' '}
            <Link href="/developers/api" className="link-accent">REST API</Link>.
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}
