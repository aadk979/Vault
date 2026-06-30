'use client';

import Link from 'next/link';
import { TopNav } from '@/components/TopNav';
import { Footer } from '@/components/Footer';
import { CodeBlock } from '@/components/CodeBlock';
import { CopyReadme } from '@/components/CopyReadme';

const README = `# Webhooks

Receive signed, retried event notifications at your own HTTPS endpoint. Every delivery is logged and replayable.

## Register
const { id, secret } = await client.createWebhook({
  url: 'https://me.com/hooks/storage',
  events: ['file.upload', 'file.delete'],
  environment: 'live',
});
The signing secret is shown once — store it securely.

## Delivery payload
POST to your URL, JSON body, with headers:
- X-Signature-256: sha256=<hex>   HMAC-SHA256 of the raw body using your secret
- X-Delivery-ID:   unique id per delivery attempt (use for idempotency; may arrive >once)
Body: { id, type, created_at, data: { ... } }

## Verify signatures (Node)
import { createHmac, timingSafeEqual } from 'node:crypto';
function verify(rawBody, header, secret) {
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(header), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
Verify against the EXACT raw bytes received — re-serializing parsed JSON breaks the signature. Use express.raw({ type: 'application/json' }). Ack fast (2xx within 10s), process async.

## Retries & backoff
Any 2xx within 10s acks. Non-2xx, timeouts and connection errors retry with backoff:
1 min -> 5 min -> 30 min -> 2 hr -> 12 hr

## Event types
- file.upload          A file finished uploading and passed processing.
- file.download        A file was downloaded (direct or via share link).
- file.delete          A file was deleted.
- file.scan_infected   A malware scan flagged an uploaded file.
- share_link.created   A new share link was created.
- payment.succeeded    A storage block purchase completed.

## Testing
The dashboard Test button sends a ping event with { "message": "pong" }. Inspect every attempt, status and response body in the delivery log.
`;

const events = [
  ['file.upload', 'A file finished uploading and passed processing.'],
  ['file.download', 'A file was downloaded (direct or via share link).'],
  ['file.delete', 'A file was deleted.'],
  ['file.scan_infected', 'A malware scan flagged an uploaded file.'],
  ['share_link.created', 'A new share link was created.'],
  ['payment.succeeded', 'A storage block purchase completed.'],
];

export default function WebhooksDocs() {
  return (
    <>
      <TopNav />
      <header className="page-hero soft">
        <div className="container">
          <div className="eyebrow" style={{ marginBottom: 14 }}>Developers · Webhooks</div>
          <h1 className="display-lg">Webhooks</h1>
          <p className="body-md muted" style={{ marginTop: 16, maxWidth: 640, fontSize: 18 }}>
            Receive signed, retried event notifications at your own HTTPS endpoint. Every delivery is logged and replayable.
          </p>
          <CopyReadme markdown={README} />
        </div>
      </header>

      <main className="section" style={{ paddingTop: 48, paddingBottom: 96 }}>
        <div className="container doc-grid">
          <nav className="doc-nav">
            <div className="doc-nav-h">Guide</div>
            <a href="#register">Register</a>
            <a href="#payload">Payload</a>
            <a href="#verify">Verify signatures</a>
            <a href="#retries">Retries &amp; backoff</a>
            <a href="#events">Event types</a>
            <a href="#testing">Testing</a>
          </nav>

          <article className="prose">
            <h2 id="register">Register an endpoint</h2>
            <p>Create an endpoint from the <Link href="/app/developers">dashboard</Link> or the SDK. You choose the events to subscribe to and receive a signing secret <strong>once</strong> — store it securely.</p>
            <CodeBlock code={`const { id, secret } = await client.createWebhook({
  url: 'https://me.com/hooks/storage',
  events: ['file.upload', 'file.delete'],
  environment: 'live',
});`} />

            <h2 id="payload">Delivery payload</h2>
            <p>Each event is delivered as a <code>POST</code> with a JSON body and two headers:</p>
            <ul>
              <li><code>X-Signature-256</code> — <code>sha256=&lt;hex&gt;</code>, an HMAC of the raw body</li>
              <li><code>X-Delivery-ID</code> — unique id for this delivery attempt</li>
            </ul>
            <CodeBlock code={`POST /hooks/storage
Content-Type: application/json
X-Signature-256: sha256=4f3c…
X-Delivery-ID: 90231

{
  "id": "90231",
  "type": "file.upload",
  "created_at": "2026-06-30T12:00:00.000Z",
  "data": { "file_id": "...", "size_bytes": 50432 }
}`} />

            <h2 id="verify">Verify signatures</h2>
            <p>Compute an HMAC-SHA256 over the <strong>raw request body</strong> using your endpoint secret, then compare it to <code>X-Signature-256</code> with a constant-time check. Reject anything that doesn’t match.</p>
            <CodeBlock code={`import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(rawBody: string, header: string, secret: string) {
  const expected = 'sha256=' + createHmac('sha256', secret)
    .update(rawBody).digest('hex');
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Express: use express.raw() so the body is the exact bytes we signed.
app.post('/hooks/storage', express.raw({ type: 'application/json' }), (req, res) => {
  if (!verify(req.body.toString(), req.header('X-Signature-256') ?? '', SECRET)) {
    return res.status(401).end();
  }
  const event = JSON.parse(req.body.toString());
  res.status(200).end();   // ack fast, process async
});`} />
            <p className="muted">Verify against the bytes you received — re-serializing parsed JSON can change whitespace and break the signature.</p>

            <h2 id="retries">Retries &amp; backoff</h2>
            <p>Respond with any <code>2xx</code> within 10 seconds to acknowledge. Non-2xx responses, timeouts and connection errors are retried with exponential backoff:</p>
            <CodeBlock code="1 min  →  5 min  →  30 min  →  2 hr  →  12 hr" />
            <p>Use the <code>X-Delivery-ID</code> header to make your handler idempotent — a delivery may arrive more than once.</p>

            <h2 id="events">Event types</h2>
            <table className="table" style={{ marginBottom: 16 }}>
              <thead><tr><th>Event</th><th>Fires when</th></tr></thead>
              <tbody>
                {events.map(([name, desc]) => (
                  <tr key={name}><td><code>{name}</code></td><td>{desc}</td></tr>
                ))}
              </tbody>
            </table>

            <h2 id="testing">Testing</h2>
            <p>Send a <code>ping</code> from the dashboard’s <strong>Test</strong> button to confirm reachability — your endpoint receives an event of type <code>ping</code> with <code>{`{ "message": "pong" }`}</code>. Inspect every attempt, status and response body in the delivery log.</p>

            <hr />
            <p className="muted">Build the listener with types using the <Link href="/developers/sdk/typescript">TypeScript SDK</Link>, or see all endpoints in the <Link href="/developers/api">API reference</Link>.</p>
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
