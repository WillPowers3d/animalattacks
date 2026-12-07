import type { SeedIncident } from "../types";
import { matchAnimalAttack } from "../publications/match";
import type { NewsItem } from "./news";
import { heuristicParse } from "./parse";
import { mapPool } from "./pool";
import {
  contentHash,
  shouldSkipSeen,
  urlKeyFromUrl,
  type SeenStore,
} from "./seen";

export type EnrichFn = (
  inc: SeedIncident,
) => Promise<{ incident: SeedIncident; used: boolean; failed: boolean }>;

export type ProcessNewsDeps = {
  cheapDuplicateExists: (inc: SeedIncident) => Promise<boolean>;
  fuzzyExists: (inc: SeedIncident) => Promise<boolean>;
  enrich: EnrichFn;
  persist: (inc: SeedIncident) => Promise<void>;
  seen: SeenStore;
  looksLikeAttack?: (title: string, snippet: string) => boolean;
};

export type ProcessSample = { title: string; url: string; action: string };

export type ProcessNewsStats = {
  upserted: number;
  skipped: number;
  llmUsed: number;
  llmFailed: number;
  samples: ProcessSample[];
};

type Candidate = {
  item: NewsItem;
  inc: SeedIncident;
  urlKey: string;
  hash: string;
};

function defaultLooksLikeAttack(title: string, snippet: string): boolean {
  return matchAnimalAttack(title, snippet).matched;
}

/**
 * Cheap URL / seen / keyword checks first, then LLM, then fuzzy persist.
 * Duplicate items never reach `enrich`.
 */
export async function processNewsItems(
  items: NewsItem[],
  opts: { enrich: boolean; dryRun: boolean; llmConcurrency: number },
  deps: ProcessNewsDeps,
): Promise<ProcessNewsStats> {
  const looksLikeAttack = deps.looksLikeAttack ?? defaultLooksLikeAttack;
  const samples: ProcessSample[] = [];
  let skipped = 0;
  const candidates: Candidate[] = [];

  for (const item of items) {
    const inc = heuristicParse(item);
    const url = inc.sources[0]?.url ?? item.url;
    const urlKey = urlKeyFromUrl(url);
    const hash = contentHash(item.title, item.contentSnippet ?? "");
    const seenHit = deps.seen.lookup(urlKey);
    if (shouldSkipSeen(seenHit, hash)) {
      skipped += 1;
      samples.push({ title: inc.title, url, action: "skip-seen" });
      deps.seen.record(urlKey, hash, "skip-seen");
      continue;
    }
    if (await deps.cheapDuplicateExists(inc)) {
      skipped += 1;
      samples.push({ title: inc.title, url, action: "skip-dup" });
      deps.seen.record(urlKey, hash, "skip-dup");
      continue;
    }
    if (!looksLikeAttack(item.title, item.contentSnippet ?? "")) {
      skipped += 1;
      samples.push({ title: inc.title, url, action: "skip-prefilter" });
      deps.seen.record(urlKey, hash, "skip-prefilter");
      continue;
    }
    candidates.push({ item, inc, urlKey, hash });
  }

  const identityEnrich: EnrichFn = async (inc) => ({ incident: inc, used: false, failed: false });
  const enrichFn = opts.enrich ? deps.enrich : identityEnrich;
  const concurrency = Math.max(1, opts.llmConcurrency);

  const enriched = await mapPool(candidates, concurrency, async (cand) => {
    const result = await enrichFn(cand.inc);
    return { ...cand, ...result };
  });

  let upserted = 0;
  let llmUsed = 0;
  let llmFailed = 0;

  for (const row of enriched) {
    if (row.used) llmUsed += 1;
    if (row.failed) llmFailed += 1;
    const inc = row.incident;
    const url = inc.sources[0]?.url ?? row.item.url;
    if (await deps.fuzzyExists(inc)) {
      skipped += 1;
      samples.push({ title: inc.title, url, action: "skip-fuzzy" });
      deps.seen.record(row.urlKey, row.hash, "skip-fuzzy");
      continue;
    }
    if (!opts.dryRun) await deps.persist(inc);
    upserted += 1;
    samples.push({ title: inc.title, url, action: opts.dryRun ? "dry-upsert" : "upsert" });
    deps.seen.record(row.urlKey, row.hash, "upsert");
  }

  return { upserted, skipped, llmUsed, llmFailed, samples };
}
