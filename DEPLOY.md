# Deploy (Vercel + Postgres)

One-click local demo is unchanged: `cp .env.example .env`, `npx prisma db push`, `npm run db:seed`, `npm run dev`.

Production **site** needs a **hosted Postgres** URL. The GitHub Actions runner and Vercel serverless filesystem are ephemeral — do not treat a runner’s `file:./dev.db` as the public ledger.

Daily **ingest** on the desktop uses the local SQLite file by default (`DATABASE_URL=file:~/Projects/animalattacks/prisma/dev.db`). To point that job at hosted Postgres later, put a `postgresql://…` URL in `~/.config/animalattacks/ingest.env` and in GitHub / Vercel secrets, then run `npx tsx scripts/configure-db-provider.ts` and `npx prisma db push` once. Desktop ingest does not sync SQLite to Postgres by itself.

## Vercel

1. Import [WillPowers3d/animalattacks](https://github.com/WillPowers3d/animalattacks).
2. Framework preset: **Next.js**. Build command is already `prisma generate && next build` (`package.json` `build` + `postinstall`).
3. Environment variables (Project → Settings → Environment Variables):

| Name | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | **yes** | Postgres connection string, e.g. `postgresql://user:pass@host:5432/animalattacks?sslmode=require`. Neon / Supabase / Vercel Postgres all work. |
| `CRON_SECRET` | **yes** for cron | Vercel Cron sends `Authorization: Bearer $CRON_SECRET` to `/api/ingest` and `/api/publications/crawl`. |
| `INGEST_SECRET` | recommended | Alternate bearer for manual `POST /api/ingest` and `/api/publications/crawl`. |
| `NEXT_PUBLIC_SITE_URL` | recommended | Canonical public URL. |
| `OPENAI_API_KEY` | no | OpenAI cloud only if `LLM_PROVIDER=openai` is also set. Local models need no key. |
| `FACEBOOK_ACCESS_TOKEN` / `FACEBOOK_PAGE_IDS` | no | Optional public-page Graph ingest. Live runs skip Facebook if unset (no mock posts). |
| `FACEBOOK_GRAPH_VERSION` / `FACEBOOK_POST_LIMIT` | no | Defaults `v19.0` / `50`. |

4. After the first successful deploy, **once**:

```bash
npx tsx scripts/configure-db-provider.ts   # flips prisma provider to postgresql
npx prisma db push
npm run db:seed
```

`configure-db-provider.ts` reads `DATABASE_URL`. Run it in the same environment that has the production URL (or locally with that URL exported). Then seed Weingarten + publication directory + `crawl-progress.json`.

5. `vercel.json` schedules:

- `GET /api/ingest` daily at 12:00 UTC (Google News + optional Facebook)
- `GET /api/publications/crawl` daily at 13:30 UTC (incremental local / Canada / agency batch, `limit=40` unless you pass query flags)

Both routes reject unauthenticated production traffic unless `CRON_SECRET` or `INGEST_SECRET` matches.

## Desktop timer (primary daily ingest)

A user systemd timer on the desktop (`deploy/wtpai1/`) runs `npm run ingest -- --enrich` against local SQLite and the local LLM. Install and enable: **[deploy/wtpai1/README.md](deploy/wtpai1/README.md)**. Do not install a GitHub Actions self-hosted runner on this public repo.

## GitHub Actions (hosted fallback + long crawls)

Repo secret: hosted `DATABASE_URL`. If that secret is missing, **scheduled** `ingest.yml` and `crawl-publications.yml` jobs print a `::notice::` and succeed without writing (desktop ingest owns the daily run). `workflow_dispatch` still works (ephemeral SQLite smoke).

| Workflow | When |
| --- | --- |
| `.github/workflows/ingest.yml` | Daily 12:00 UTC (skips cleanly without `DATABASE_URL`) + manual dispatch |
| `.github/workflows/crawl-publications.yml` | Daily incremental 13:30 UTC; weekly Sunday backfill; manual `country=CA` / `MX`, `wildlife`, `west`, `agencies` (same skip-if-no-secret behavior) |
| `.github/workflows/digest.yml` | Weekly Monday 14:00 UTC fatal / injury markdown digest + artifact |

Vercel Cron is a short serverless burst. Use the desktop timer for daily news ingest. Use Actions (or a laptop) for `--backfill` / `npm run crawl:canada` / `npm run crawl:cbc`.

## Checklist

- [ ] Postgres `DATABASE_URL` on Vercel **and** GitHub Actions
- [ ] `CRON_SECRET` on Vercel
- [ ] Provider flipped + `prisma db push` + `db:seed` against that database
- [ ] Open `/` (map + All/US/Canada/Mexico toggle + coverage strip with US/CA/MX pub + incident counts) and `/data`
- [ ] Confirm source badges after seed (Weingarten / local paper / agency / Google News / Facebook)
- [ ] Optional: `npm run crawl:west-retry` then `npm run crawl:progress:export` to commit recovered Colorado archives
- [ ] Optional: `npm run crawl:mexico-extras` then `npm run crawl:progress:export` (southern jaguar-range extras only; does not re-walk first-pass Mexico)
- [ ] Optional: `npm run crawl:cbc` then `npm run crawl:progress:export` to commit new unique incidents
- [ ] Merge stack: PR #1 → #5, then this overnight PR. See [CHANGELOG.md](CHANGELOG.md).
