# Desktop daily ingest (wtpai1)

A **user systemd timer** runs Google News ingest against the local SQLite
database and the local OpenAI-compatible LLM. This is the production path for
daily ingest. GitHub-hosted `ingest.yml` no longer fails when `DATABASE_URL` is
unset — scheduled runs skip with a notice.

Do **not** install a GitHub Actions self-hosted runner on this public repo.

Nothing in these files assumes Node, nvm, git, or the worktree already exist.
The wrapper prints a clear error if a tool is missing.

## Layout

| Path | Role |
| --- | --- |
| `~/Projects/animalattacks` | Existing working checkout. Leave it alone (it may be dirty). |
| `~/Projects/animalattacks-ingest` | Dedicated clone tracking `origin/main`. The timer uses this. |
| `~/.config/animalattacks/ingest.env` | Secrets and `DATABASE_URL` (`chmod 600`). Not in git. |
| `~/.local/state/animalattacks/ingest/` | JSON run reports (last 30 kept). |
| `~/.local/state/animalattacks/seen.json` | URL seen-item cache. |

The job never `git push`. It only `git fetch` + `git checkout --detach origin/main` when the worktree is clean.

## Install

Node 22 (nvm is fine) and git must be available to the user systemd session.

```bash
# 1. Dedicated clone (do not reuse the dirty working checkout)
git clone https://github.com/WillPowers3d/animalattacks.git ~/Projects/animalattacks-ingest
cd ~/Projects/animalattacks-ingest
chmod +x deploy/wtpai1/aa-daily-ingest.sh

# 2. Config outside the repo
mkdir -p ~/.config/animalattacks ~/.local/state/animalattacks/ingest
cp deploy/wtpai1/ingest.env.example ~/.config/animalattacks/ingest.env
chmod 600 ~/.config/animalattacks/ingest.env
# Edit DATABASE_URL if the SQLite file is not ~/Projects/animalattacks/prisma/dev.db
# To use hosted Postgres later, set DATABASE_URL=postgresql://… in that file.

# 3. User units (Linger lets the timer fire without a login session)
mkdir -p ~/.config/systemd/user
cp deploy/wtpai1/aa-daily-ingest.service deploy/wtpai1/aa-daily-ingest.timer ~/.config/systemd/user/
# If the clone is not ~/Projects/animalattacks-ingest, edit WorkingDirectory
# and ExecStart in the service file.

loginctl enable-linger "$USER"   # skip if already enabled
systemctl --user daemon-reload
systemctl --user enable --now aa-daily-ingest.timer
```

If you cloned somewhere else, set `AA_INGEST_WORKTREE` in `ingest.env` **and**
update `WorkingDirectory` / `ExecStart` in the service file to match.

## Verify

```bash
# One-shot run (same as the timer)
systemctl --user start aa-daily-ingest.service
systemctl --user status aa-daily-ingest.service --no-pager
journalctl --user -u aa-daily-ingest.service -n 80 --no-pager

# Next 06:30 America/Chicago (Persistent=true catches up after the machine was off)
systemctl --user list-timers aa-daily-ingest.timer --no-pager
```

A successful report under `~/.local/state/animalattacks/ingest/` includes
`endpoint`, `model`, `fetched`, `new`, `skipped`, `llm_used`, `llm_failed`,
`duration`. On this desktop the endpoint should be `http://127.0.0.1:8162/v1`
when that server is up, with whatever model `/v1/models` reports as served.
If no LLM is reachable, ingest still exits 0 using heuristic parsing.

A second run immediately after should skip already-seen URLs (0 extra LLM calls
for those items).

## Duplicate cleanup (after pulling this revision)

Clone at `~/Projects/animalattacks-ingest`, env from `~/.config/animalattacks/ingest.env`.

```bash
cd ~/Projects/animalattacks-ingest
set -a && . ~/.config/animalattacks/ingest.env && set +a

DB="${DATABASE_URL#file:}"
cp "$DB" "${DB}.bak-$(date -u +%Y%m%dT%H%M%SZ)"

git fetch origin main
git checkout --detach origin/main
npm ci
npx prisma generate
npx prisma db push

# Dry run: prints clusters (titles, re-derived fields, matching anchor),
# field corrections, and flagged non-incidents; writes data/dedupe-merge-report-*.json
npm run dedupe:merge

# After reviewing the report:
npm run dedupe:merge -- --apply --backup-confirmed

# Only if you also want flagged junk (cars, pets-only, explainers) deleted:
npm run dedupe:merge -- --apply --backup-confirmed --remove-non-incidents
```

`--apply` without `--backup-confirmed` is refused (exit 2). Default apply flags non-incidents (`topicFlag`) and does not delete them. Source rows are always reattached; if two incidents share a URL, the report logs `duplicateUrlsOnKeep` instead of dropping a Source.

## Database

`DATABASE_URL` is the only DB setting. Desktop default is the local SQLite file.
The public site can keep using hosted Postgres later: put that URL in
`ingest.env` (and in GitHub / Vercel secrets). Run
`npx tsx scripts/configure-db-provider.ts` then `npx prisma db push` against
the new URL once. Desktop ingest does not sync SQLite to Postgres by itself.

## LLM

Zero-config on this desktop: probe `http://127.0.0.1:8162/v1` then
`http://127.0.0.1:8150/v1`, use the served/loaded model, never ask llama-swap
to load an unloaded model. OpenAI cloud is opt-in:
`LLM_PROVIDER=openai` **and** `OPENAI_API_KEY`.

## Facebook

Live timer runs skip Facebook unless `FACEBOOK_ACCESS_TOKEN` and
`FACEBOOK_PAGE_IDS` are set. Mock posts are **not** written. Set
`FACEBOOK_MODE=mock` only for explicit stub testing.
