# Changelog

Features shipped across the stacked PRs. Merge order: **#1 → #5**, then the overnight PR, then daily-ingest.

## Unreleased — incident data quality v2 (follow-up to #10)

- **Re-derive before match:** species, attack state/place, incident date, and severity are recomputed from all source titles/text. Stored fields are not used as match keys. Optional `--llm` on cleanup uses the existing client; matching stays heuristic.
- **Strong anchors only:** same victim name, **or** (same species + specific place + explicit event dates within ±7 days + compatible descriptors). Never species+town/park alone. Different towns (Durango vs South Fork, yard vs campground, West Yellowstone vs Gardiner, Columbia Falls vs Glacier NP) stay separate unless a name matches.
- **Hard date/year/state blocks:** explicit event dates more than ~7 days apart, or different event years, refuse a merge. Estimated publish dates are not event dates. After union-find, every member is re-checked against the cluster keeper.
- **Topic gate:** never flag if the text describes a person attacked, injured, killed, charged, or stomped (English/Spanish/French, dog walkers, mushers). Flag only when no human victim is involved (parked cars, pets-only, explainers, terror-plot news).
- **Severity:** fatal only when the text says a person died in **this** event. Hospitalized does not veto an explicit death. Tally/tips/profile copy cannot be fatal. “Fought off” plus injury stays injury, not near_miss.
- **Dates:** never from “since 1998”, “first in decades”, statistics, or history; never a YYYY-01-01 placeholder. Prefer explicit event date; else publish date minus “Friday” / “last week”, marked `dateEstimated`.
- **Kept row:** title/summary stay on the keeper; sources are always reattached (duplicate URLs are reported, not dropped).
- **Cleanup v2:** `npm run dedupe:merge` prints clusters (every title, re-derived fields, matching anchor), field corrections, and flagged non-incidents; writes a JSON report. `--apply --backup-confirmed` merges + corrects; `--remove-non-incidents` is required to delete junk.
- **Shared matcher** at ingest and cleanup (`sameEvent` / `clusterEvents`).
- **Schema:** nullable `Incident.topicFlag`. LLM client probe/swap/ladder behavior unchanged.

## Unreleased — incident data quality

- **Event-level news dedupe:** match on species + nearby place (park vs town) + ±10-day incident-date window + victim name/age/descriptors. Duplicate articles attach as extra `Source` rows instead of new incidents.
- **Severity sanity:** survived / recovering / hospitalized / critical-condition / maul cannot be `fatal` unless the text reports a human death. Enforced in the LLM prompt and in code after the LLM.
- **Dates:** `occurredAt` is the attack date; new nullable `publishedAt` holds the article date. Fallback to publish date is marked `dateEstimated`. Heuristic resolves “on Saturday” / “Nov. 28”.
- **State:** attack location, not hospital/hometown (Utah treatment of a Montana mauling stays MT).
- **RSS:** Google News queries append `when:14d`.
- **Reports:** every item’s decision (`new` / `duplicate-of <id>` / `skipped-prefilter` / `irrelevant`) is kept in the JSON report.
- **Cleanup:** `npm run dedupe:merge` dry-run by default; `--apply` requires `--backup-confirmed`.
- **Digest Action:** scheduled runs skip with `::notice::` when `DATABASE_URL` is unset (same as ingest.yml).
- **CI build:** self-host Source Serif 4 / Source Sans 3 / IBM Plex Mono latin files via `next/font/local` so production build does not fetch fonts.googleapis.com (Google’s CSS now uses `kit=` URLs that `next/font/google` cannot parse).

## Unreleased — daily incident ingest

- **Desktop timer:** user systemd units `aa-daily-ingest.service` / `.timer` (06:30 America/Chicago, `Persistent=true`) plus wrapper and install notes in `deploy/wtpai1/`. Dedicated `origin/main` worktree; secrets in `~/.config/animalattacks/ingest.env`.
- **GitHub Actions:** scheduled `ingest.yml` and `crawl-publications.yml` emit `::notice::` and succeed when `DATABASE_URL` is unset instead of failing. `workflow_dispatch` unchanged.
- **Model-agnostic LLM client** (`src/lib/llm/client.ts`): probe `127.0.0.1:8162` then `:8150`, use the served/loaded model, never swap llama-swap unless `LLM_ALLOW_MODEL_SWAP=true`. OpenAI cloud only with `LLM_PROVIDER=openai` + `OPENAI_API_KEY`. Structured-output ladder (`json_schema` → `json_object` → prompt), strip `<think>` blocks, zod validation, timeouts/retries. Heuristic fallback if no model is up.
- **Ingest performance:** cheap URL dedupe and seen-item cache **before** the LLM, `matchAnimalAttack` prefilter, parallel RSS (concurrency 4), LLM concurrency from server slot count (default 1). End-of-run summary: endpoint, model, fetched, new, skipped, llm_used, llm_failed, duration.
- **Facebook:** mock posts only for dry-run or `FACEBOOK_MODE=mock`; live runs skip when no token.
- **Stale runs:** `IngestRun` rows unfinished >24h are marked abandoned before a new run starts.


## PR #1 — US local-news directory + crawler

- Seeded `data/publications/us-local-news.json.gz` (~14.8k unique US outlets) from open directory sources.
- `Publication` table, robots-aware progressive crawler (RSS → sitemaps → site search).
- High-precision matcher: animal term **and** attack term required.
- Homepage map, filters, CSV export, daily Google News ingest.

## PR #2 — Leftover + unstated sweep

- Finished first-pass RSS on leftover / domain-only US newspapers (~11,325 scanned).
- Checkpointed `crawl-progress.json` so a new VM can resume without starting over.
- Matcher tightening for sports / legal “charged” noise.

## PR #3 — Canada, agencies, wildlife backfill

- Curated Canadian local-news directory + CBC / Radio-Canada / territorial extras.
- 49 official wildlife-agency / park press feeds (`sourceType=agency`).
- Wildlife-state archive `--backfill` (skips `lastBackfillAt`, does not redo the RSS first pass).
- French matcher (`ours` / `orignal` / `couguar` + `attaque`).

## PR #4 — CBC ingest, reprint dedupe, deploy polish

- CBC via `rss.cbc.ca` over HTTP/1.1 after HTTP/2 stall.
- Cross-URL event dedupe for reprint farms (Bella Coola school-group wire 19→1).
- `DEPLOY.md` + country toggle / source badges (Weingarten / local paper / agency / Google News / Facebook).

## PR #5 — Mexico, west-core, fatal/injury digest

- Mexican directory (199 pubs) + Spanish matcher + `country=MX` map filter.
- Deep western-core archive backfill for **AK / MT / WY / ID / CO** (`--west --backfill`).
- Weekly fatal / injury digest (`npm run digest`, `/api/digest`, Monday Action + Vercel cron).
- 150 west pubs scanned; **165 Colorado** still queued (timeouts / dead hosts).

## Unreleased — overnight (this PR, stacked on #5)

- **West-core retry:** DNS dead-host probe, `--skip-dead`, `--timeout-ms` (300s), `--uncrawled`, `npm run crawl:west-retry` (concurrency 2). Closed **17:03 UTC**: **48** completed / **41** timeouts / **0** dead hosts / **25** new unique. Ledger **614 → 641**. Gazette + Greeley Tribune + Lamar Ledger recovered the new uniques. CPR / Kiowa / KRDO completed (reprints). **117** CO newspapers still never-backfilled. Does not redo finished US/CA/MX first-pass or completed AK/MT/WY/ID archives.
- **Facebook Graph ingest:** pluggable `createFacebookFetcher()` — live `/{page-id}/posts` when `FACEBOOK_ACCESS_TOKEN` + `FACEBOOK_PAGE_IDS` are set; labeled mock path otherwise. Attack keyword filter uses the newspaper matcher. Pagination + `FACEBOOK_GRAPH_VERSION` / `FACEBOOK_POST_LIMIT`.
- **Product:** homepage coverage strip shows US/CA/MX **incident + publication** counts; digest `--fatal-only` / `?severity=fatal`. Landmark overrides (Glacier NP → MT, Yellowstone → WY, Banff → AB) so reprint wires are not pinned to the paper’s town.
- **Hygiene:** `npm test` (matcher, dedupe, Facebook, digest, dead-host), `CHANGELOG.md`, README / DEPLOY / `.env.example` for the full stack.
- **If-time extras:** 12 southern jaguar-range papers (TAB / VER / CHP / OAX / CAM) in `extra.json`; CONANP / PROFEPA / SEMARNAT agency rows. Extras wave scanned **10** never-crawled hosts (**103** articles, **0** new wildlife uniques). Matcher rejects Liga MX / `/deportes/` “Ataque Puma” sports wires. **Agency refresh:** 52/52 feeds, **17** new (mostly CPW). Ledger **614 → 658**. New rows only — first-pass Mexico directory not rebuilt.
