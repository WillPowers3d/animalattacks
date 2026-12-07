#!/usr/bin/env bash
# Daily news+Facebook ingest for a user systemd timer.
# No secrets in this file. Config lives in ~/.config/animalattacks/ingest.env
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)

WORKTREE="${AA_INGEST_WORKTREE:-$REPO_ROOT}"
REPO_URL="${AA_INGEST_REPO:-https://github.com/WillPowers3d/animalattacks.git}"
CONFIG="${AA_INGEST_ENV:-${XDG_CONFIG_HOME:-$HOME/.config}/animalattacks/ingest.env}"
STATE_DIR="${AA_INGEST_STATE:-${XDG_STATE_HOME:-$HOME/.local/state}/animalattacks/ingest}"
LOCK_FILE="${AA_INGEST_LOCK:-${XDG_RUNTIME_DIR:-/tmp}/aa-daily-ingest.lock}"
SEEN_PATH="${INGEST_SEEN_PATH:-${XDG_STATE_HOME:-$HOME/.local/state}/animalattacks/seen.json}"

mkdir -p "$STATE_DIR" "$(dirname "$LOCK_FILE")" "$(dirname "$SEEN_PATH")"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "aa-daily-ingest: another run holds $LOCK_FILE; exiting" >&2
  exit 0
fi

if [ -f "$CONFIG" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$CONFIG"
  set +a
else
  echo "aa-daily-ingest: missing $CONFIG (copy deploy/wtpai1/ingest.env.example)" >&2
  exit 1
fi

export INGEST_SEEN_PATH="${INGEST_SEEN_PATH:-$SEEN_PATH}"

if [ -z "${DATABASE_URL:-}" ]; then
  DATABASE_URL="file:${HOME}/Projects/animalattacks/prisma/dev.db"
  export DATABASE_URL
  echo "aa-daily-ingest: DATABASE_URL unset; defaulting to $DATABASE_URL" >&2
fi

if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  nvm use 22 >/dev/null 2>&1 || nvm use default >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "aa-daily-ingest: node/npm not found. Install Node 22 (nvm recommended) and retry." >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "aa-daily-ingest: git not found." >&2
  exit 1
fi

if [ ! -d "$WORKTREE/.git" ]; then
  echo "aa-daily-ingest: cloning $REPO_URL into $WORKTREE" >&2
  mkdir -p "$(dirname "$WORKTREE")"
  git clone "$REPO_URL" "$WORKTREE"
fi

cd "$WORKTREE"

if [ -n "$(git status --porcelain)" ]; then
  echo "aa-daily-ingest: worktree dirty; skipping git sync, using files as-is" >&2
else
  if git fetch origin main; then
    git checkout --detach origin/main
  else
    echo "aa-daily-ingest: git fetch failed; using current worktree" >&2
  fi
fi

LOCK_HASH_FILE="$STATE_DIR/package-lock.sha256"
SCHEMA_HASH_FILE="$STATE_DIR/schema.sha256"
NEW_LOCK=$(sha256sum package-lock.json | awk '{print $1}')
OLD_LOCK=$(cat "$LOCK_HASH_FILE" 2>/dev/null || true)
if [ ! -d node_modules ] || [ "$NEW_LOCK" != "$OLD_LOCK" ]; then
  echo "aa-daily-ingest: npm ci (lockfile changed or node_modules missing)" >&2
  npm ci
  echo "$NEW_LOCK" > "$LOCK_HASH_FILE"
fi

npx tsx scripts/configure-db-provider.ts
NEW_SCHEMA=$(sha256sum prisma/schema.prisma | awk '{print $1}')
OLD_SCHEMA=$(cat "$SCHEMA_HASH_FILE" 2>/dev/null || true)
npx prisma generate
if [ "$NEW_SCHEMA" != "$OLD_SCHEMA" ]; then
  echo "aa-daily-ingest: prisma schema changed; db push" >&2
  npx prisma db push
  echo "$NEW_SCHEMA" > "$SCHEMA_HASH_FILE"
fi

STAMP=$(date -u +"%Y%m%dT%H%M%SZ")
REPORT="$STATE_DIR/$STAMP.json"
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT

set +e
npm run ingest -- --enrich | tee "$OUT"
CODE=${PIPESTATUS[0]}
set -e

node - "$OUT" "$REPORT" "$CODE" <<'JS' || true
const fs = require("fs");
const src = process.argv[2];
const dest = process.argv[3];
const code = Number(process.argv[4]);
const raw = fs.readFileSync(src, "utf8").trim();
let payload = null;
for (let i = 0; i < raw.length; i++) {
  if (raw[i] !== "{") continue;
  try {
    payload = JSON.parse(raw.slice(i));
    break;
  } catch {
    /* keep scanning */
  }
}
if (!payload || typeof payload !== "object") payload = { raw: raw.slice(-4000) };
const llm = payload.llm && typeof payload.llm === "object" ? payload.llm : {};
const report = {
  finishedAt: new Date().toISOString(),
  exitCode: code,
  endpoint: llm.endpoint || payload.endpoint || null,
  model: llm.model || payload.model || null,
  fetched: payload.fetched,
  new: payload.upserted,
  skipped: payload.skipped,
  llm_used: llm.used,
  llm_failed: llm.failed,
  duration: payload.durationMs || payload.duration,
  result: payload,
};
fs.writeFileSync(dest, JSON.stringify(report, null, 2) + "\n");
console.error("aa-daily-ingest: wrote " + dest);
JS

# Keep the last 30 reports
ls -1t "$STATE_DIR"/*.json 2>/dev/null | tail -n +31 | xargs -r rm --

exit "$CODE"
