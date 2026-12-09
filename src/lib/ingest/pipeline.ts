import type { SeedIncident, SourceType } from "../types";
import { preferIncidentFields, sourcePriority, type QualityFields } from "./quality";
import { sameEvent, type EventFields } from "../publications/event-dedupe";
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

export type ExistingMatch = { id: string; slug?: string; reason?: string };

export type ProcessNewsDeps = {
  cheapDuplicateExists: (inc: SeedIncident) => Promise<boolean>;
  findExisting: (inc: SeedIncident) => Promise<ExistingMatch | null>;
  enrich: EnrichFn;
  persistNew: (inc: SeedIncident) => Promise<{ id: string; slug?: string }>;
  attachSources: (incidentId: string, sources: SeedIncident["sources"]) => Promise<void>;
  seen: SeenStore;
  looksLikeAttack?: (title: string, snippet: string) => boolean;
};

export type ProcessSample = {
  title: string;
  url: string;
  action: "new" | "duplicate-of" | "skipped-prefilter" | "irrelevant";
  reason: string;
  incidentId?: string;
};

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
  used: boolean;
  failed: boolean;
};

function defaultLooksLikeAttack(title: string, snippet: string): boolean {
  return matchAnimalAttack(title, snippet).matched;
}

function sourceUrl(c: Candidate): string {
  return c.inc.sources[0]?.url ?? c.item.url;
}

function asEvent(inc: SeedIncident): EventFields {
  return {
    title: inc.title,
    occurredAt: inc.occurredAt,
    city: inc.city,
    stateProvince: inc.stateProvince,
    country: inc.country,
    species: inc.species,
    sourceType: inc.sourceType,
    urls: inc.sources.map((s) => s.url),
    summary: inc.summary,
    victimName: inc.victimName,
    victimAge: inc.victimAge,
  };
}

function clusterCandidates(rows: Candidate[]): Candidate[][] {
  const clusters: Candidate[][] = [];
  const assigned = new Array(rows.length).fill(false);
  for (let i = 0; i < rows.length; i++) {
    if (assigned[i]) continue;
    const group = [rows[i]];
    assigned[i] = true;
    for (let j = i + 1; j < rows.length; j++) {
      if (assigned[j]) continue;
      if (group.some((g) => sameEvent(asEvent(g.inc), asEvent(rows[j].inc)).match)) {
        group.push(rows[j]);
        assigned[j] = true;
      }
    }
    clusters.push(group);
  }
  return clusters;
}

function pickBest(rows: Candidate[]): Candidate {
  return [...rows].sort((a, b) => {
    const score = (c: Candidate) =>
      sourcePriority(sourceUrl(c), c.inc.sourceType) +
      (c.inc.victimName ? 8 : 0) +
      (c.inc.victimAge ? 4 : 0) +
      (c.inc.dateEstimated ? 0 : c.inc.occurredAt ? 6 : 0) +
      (c.inc.subspecies ? 4 : 0) +
      (c.inc.stateProvince ? 3 : 0) +
      Math.min(4, (c.inc.summary?.length ?? 0) / 200);
    return score(b) - score(a);
  })[0];
}

function bestSourceType(rows: Candidate[]): SourceType {
  const ranked = [...rows].sort(
    (a, b) => sourcePriority(sourceUrl(b), b.inc.sourceType) - sourcePriority(sourceUrl(a), a.inc.sourceType),
  )[0];
  return ranked.inc.sourceType;
}

/**
 * Cheap URL / seen / keyword checks first, then LLM, then event-level
 * clustering + persist-or-merge. Duplicate articles attach as extra Sources.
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
      samples.push({ title: inc.title, url, action: "skipped-prefilter", reason: "seen-cache" });
      deps.seen.record(urlKey, hash, "skipped-prefilter");
      continue;
    }
    if (await deps.cheapDuplicateExists(inc)) {
      skipped += 1;
      samples.push({ title: inc.title, url, action: "skipped-prefilter", reason: "url-already-ingested" });
      deps.seen.record(urlKey, hash, "skipped-prefilter");
      continue;
    }
    if (!looksLikeAttack(item.title, `${item.contentSnippet ?? ""}\n${item.body ?? ""}`)) {
      skipped += 1;
      samples.push({ title: inc.title, url, action: "irrelevant", reason: "skipped-prefilter" });
      deps.seen.record(urlKey, hash, "irrelevant");
      continue;
    }
    candidates.push({ item, inc, urlKey, hash, used: false, failed: false });
  }

  const identityEnrich: EnrichFn = async (inc) => ({ incident: inc, used: false, failed: false });
  const enrichFn = opts.enrich ? deps.enrich : identityEnrich;
  const concurrency = Math.max(1, opts.llmConcurrency);

  const enriched = await mapPool(candidates, concurrency, async (cand) => {
    const result = await enrichFn(cand.inc);
    return { ...cand, inc: result.incident, used: result.used, failed: result.failed };
  });

  let upserted = 0;
  let llmUsed = 0;
  let llmFailed = 0;
  for (const row of enriched) {
    if (row.used) llmUsed += 1;
    if (row.failed) llmFailed += 1;
  }

  const clusters = clusterCandidates(enriched);

  for (const group of clusters) {

    let existing: ExistingMatch | null = null;
    for (const row of group) {
      existing = await deps.findExisting(row.inc);
      if (existing) break;
    }

    if (existing) {
      for (const row of group) {
        const url = row.inc.sources[0]?.url ?? row.item.url;
        if (!opts.dryRun) await deps.attachSources(existing.id, row.inc.sources);
        skipped += 1;
        samples.push({
          title: row.inc.title,
          url,
          action: "duplicate-of",
          reason: existing.reason ?? "event-match",
          incidentId: existing.id,
        });
        deps.seen.record(row.urlKey, row.hash, "duplicate-of");
      }
      continue;
    }

    const best = pickBest(group);
    let combined: QualityFields = {
      title: best.inc.title,
      summary: best.inc.summary,
      severity: best.inc.severity,
      city: best.inc.city ?? null,
      stateProvince: best.inc.stateProvince ?? null,
      country: best.inc.country,
      occurredAt: best.inc.occurredAt ?? null,
      dateDisplay: best.inc.dateDisplay ?? null,
      datePrecision: best.inc.datePrecision ?? null,
      dateEstimated: best.inc.dateEstimated ?? null,
      publishedAt: best.inc.publishedAt ?? null,
      subspecies: best.inc.subspecies ?? null,
    };
    for (const row of group) {
      combined = preferIncidentFields(combined, {
        title: row.inc.title,
        summary: row.inc.summary,
        severity: row.inc.severity,
        city: row.inc.city ?? null,
        stateProvince: row.inc.stateProvince ?? null,
        country: row.inc.country,
        occurredAt: row.inc.occurredAt ?? null,
        dateDisplay: row.inc.dateDisplay ?? null,
        datePrecision: row.inc.datePrecision ?? null,
        dateEstimated: row.inc.dateEstimated ?? null,
        publishedAt: row.inc.publishedAt ?? null,
        subspecies: row.inc.subspecies ?? null,
      });
    }
    const dayOf = (value: Date | string | null): string | null => {
      if (!value) return null;
      if (typeof value === "string") return value.slice(0, 10);
      return value.toISOString().slice(0, 10);
    };
    const toPersist: SeedIncident = {
      ...best.inc,
      title: combined.title,
      summary: combined.summary,
      severity: combined.severity as SeedIncident["severity"],
      city: combined.city,
      stateProvince: combined.stateProvince,
      country: combined.country as SeedIncident["country"],
      occurredAt: dayOf(combined.occurredAt),
      dateDisplay: combined.dateDisplay,
      datePrecision: (combined.datePrecision as SeedIncident["datePrecision"]) ?? best.inc.datePrecision,
      dateEstimated: combined.dateEstimated ?? false,
      publishedAt: dayOf(combined.publishedAt) ?? best.inc.publishedAt,
      subspecies: combined.subspecies,
      sourceType: bestSourceType(group),
    };
    let createdId: string | null = null;
    if (!opts.dryRun) {
      const created = await deps.persistNew(toPersist);
      createdId = created.id;
    } else {
      createdId = "dry-run";
    }
    upserted += 1;
    samples.push({
      title: toPersist.title,
      url: best.inc.sources[0]?.url ?? best.item.url,
      action: "new",
      reason: "created",
      incidentId: createdId ?? undefined,
    });
    deps.seen.record(best.urlKey, best.hash, "new");

    for (const row of group) {
      if (row === best) continue;
      const url = row.inc.sources[0]?.url ?? row.item.url;
      if (!opts.dryRun && createdId) await deps.attachSources(createdId, row.inc.sources);
      skipped += 1;
      samples.push({
        title: row.inc.title,
        url,
        action: "duplicate-of",
        reason: "in-batch-event-match",
        incidentId: createdId ?? undefined,
      });
      deps.seen.record(row.urlKey, row.hash, "duplicate-of");
    }
  }

  return { upserted, skipped, llmUsed, llmFailed, samples };
}
