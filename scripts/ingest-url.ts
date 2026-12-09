import { ingestUrl } from "../src/lib/ingest/url";
import {
  attachSources,
  cheapDuplicateExists,
  findExistingIncident,
  persistIncident,
  pingDatabase,
} from "../src/lib/ingest/persist";
import { createJsonSeenStore, defaultSeenPath } from "../src/lib/ingest/seen";
import { enrichIncident, discoverLlm } from "../src/lib/llm/client";

const args = process.argv.slice(2).filter((a) => a !== "--");
const dryRun = args.includes("--dry-run");
const target = args.find((a) => !a.startsWith("-"));

if (!target) {
  console.error("Usage: npm run ingest:url -- <url> [--dry-run]");
  process.exit(2);
}
const url = target;

async function main() {
  if (!dryRun) await pingDatabase();
  const llm = dryRun
    ? null
    : await discoverLlm().catch(() => null);
  const seen = createJsonSeenStore(defaultSeenPath());
  const result = await ingestUrl(
    url,
    {
      cheapDuplicateExists: dryRun ? async () => false : cheapDuplicateExists,
      findExisting: async (inc) => {
        if (dryRun) return null;
        const row = await findExistingIncident(inc);
        return row ? { id: row.id, slug: row.slug, reason: "event-match" } : null;
      },
      enrich: async (inc) => {
        if (!llm || llm.mode !== "ready") return { incident: inc, used: false, failed: false };
        return enrichIncident(inc, llm);
      },
      persistNew: async (inc) => persistIncident(inc),
      attachSources,
      seen,
    },
    { dryRun },
  );
  if (!dryRun) seen.persist();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.error ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
