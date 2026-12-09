# Changelog

Features shipped across the stacked PRs. Merge order: **#1 → #5**, then the overnight PR, then daily-ingest.

## Unreleased — direct-source ingest

- **Primary feeds:** ingest polls Flathead Beacon, KPAX, KXLF, Bozeman Daily Chronicle, Daily Montanan, NPS Yellowstone, Missoulian, and Livingston Enterprise RSS, plus an HTML scrape of FWP news (including GovDelivery MTFWP bulletins). Per-feed errors are isolated. Agency / local_news rows outrank Google News aggregators; Modern Ghana, Fairfield Sun Times, Nature World News, AOL, and montanaoutdoor reprints are denylisted.
- **Google News:** extra queries (`bear encounter`, `hunter injured`, `bear mauls`, `attacked by grizzly`, `pheasant hunter`); `when:30d` on the first run then `when:7d`; 429 backoff; failed queries logged.
- **Quality:** `bear encounter` headlines pass the filter (species refined on follow-up); MT anchors for McWenneger Slough / Kalispell / Flathead County / Cinnabar Basin / Gardiner / Park County; incident date is parsed from the body (`Dec. 5`, `Saturday`, `Nov. 28`) and kept separate from `publishedAt`; “hunter shot and killed the bear” is not a human fatality; “significant but not life-threatening” is injury.
- **Manual tip:** `npm run ingest:url -- <url>`.
- **Facebook:** still optional. README documents how to mint `FACEBOOK_ACCESS_TOKEN` / `FACEBOOK_PAGE_IDS` for Montana FWP and The Hunting News.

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
