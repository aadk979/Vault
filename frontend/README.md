# Frontend — static Next.js (no SSR server)

`next.config.js` sets `output: 'export'`, so `npm run build` produces a fully static
bundle in `out/` — self-hostable HTML/JS with **no Node server**. It talks to the
backend purely over REST using `NEXT_PUBLIC_API_URL`, so the frontend and backend are
independently hostable.

Styling follows `dev/design.md` (Cal.com aesthetic): white canvas, near-black primary,
Inter as the Cal Sans display substitute (600 weight, negative tracking), light-gray
cards, and the single dark footer. Tokens live in `src/app/globals.css`.

## Run

```bash
cp .env.example .env.local      # NEXT_PUBLIC_API_URL=http://localhost:3000
npm install
npm run dev                     # dev server → http://localhost:3001
npm run build                   # static export → ./out
npm start                       # serve ./out locally (uses `npx serve`)
```

Deploy `out/` to any static host (S3+CloudFront, Cloudflare Pages, nginx, GitHub Pages).

## Routes (all static paths — no dynamic segments, for clean export)

| Path | Purpose |
|---|---|
| `/` | Marketing landing (hero, features, pricing, dark footer) |
| `/login` `/register` `/forgot-password` `/reset-password` `/verify-email` `/reactivate` | Auth flows |
| `/app/files` | Files: upload (client-side SHA-256 + presigned PUT), list, detail, share, delete |
| `/app/shared` | Files shared with me |
| `/app/galleries` | Galleries + publish |
| `/app/storage` | Quota, grants, gifting, referrals |
| `/app/billing` | Buy storage blocks (Stripe or mock checkout), payment history |
| `/app/pools` | Shared storage pools |
| `/app/developers` | API keys + webhooks |
| `/app/audit` | Own audit feed |
| `/app/settings` | Profile, 2FA, sessions, data export, account deletion |
| `/app/admin` | Admin: users, storage, cross-user audit, checkpoint verification |
| `/share?t=<token>` | Public shareable link viewer |
| `/gallery?s=<slug>` | Public gallery viewer |

Entity IDs and tokens are passed as query params (not path segments) so the static
export needs no `generateStaticParams`.
