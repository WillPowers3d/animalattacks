import { prisma } from "../prisma";
import { discoverLlm, enrichIncident, type LlmSession } from "../llm/client";
import { NEWS_QUERIES, fetchNewsItems } from "./news";
import { fetchDirectSourceItems } from "./sources";
import { createFacebookFetcher, facebookToIncident } from "./facebook";
import {
  abandonStaleIngestRuns,
  attachSources,
  cheapDuplicateExists,
  findExistingIncident,
  persistIncident,
  pingDatabase,
} from "./persist";
import { processNewsItems } from "./pipeline";
import { createJsonSeenStore, defaultSeenPath } from "./seen";

export type IngestOptions = {
  dryRun?: boolean;
  includeFacebook?: boolean;
  enrich?: boolean;
};

export type IngestResult = {
  fetched: number;
  upserted: number;
  skipped: number;
  dryRun: boolean;
  errors: string[];
  warnings: string[];
  samples: { title: string; url: string; action: string; reason?: string; incidentId?: string }[];
  facebookMode: "live" | "mock" | "skip";
  llm: {
    mode: LlmSession["mode"];
    endpoint: string | null;
    model: string | null;
    used: number;
    failed: number;
  };
  durationMs: number;
};

export async function runIngest(opts: IngestOptions = {}): Promise<IngestResult> {
  const started = Date.now();
  const dryRun = Boolean(opts.dryRun);
  const errors: string[] = [];
  const warnings: string[] = [];
  const samples: IngestResult["samples"] = [];
  let fetched = 0;
  let upserted = 0;
  let skipped = 0;
  let llmUsed = 0;
  let llmFailed = 0;

  const facebook = createFacebookFetcher({ allowMock: dryRun });
  const facebookMode: IngestResult["facebookMode"] = facebook.mode;

  await pingDatabase();
  const abandoned = await abandonStaleIngestRuns();
  if (abandoned > 0) {
    warnings.push(`Closed ${abandoned} stale IngestRun row(s) unfinished for >24h.`);
  }

  const llm = opts.enrich === false
    ? {
        mode: "disabled" as const,
        provider: "local" as const,
        baseUrl: null,
        model: null,
        structuredMode: null,
        concurrency: 1,
        warnings: ["enrich disabled"],
        apiKey: null,
      }
    : await discoverLlm();
  warnings.push(...llm.warnings);
  if (llm.mode === "unavailable") {
    warnings.push("LLM unavailable; using heuristic parsing.");
  } else if (llm.mode === "ready") {
    console.error(`[ingest] LLM ${llm.baseUrl} model=${llm.model} concurrency=${llm.concurrency}`);
  }

  const seen = createJsonSeenStore(defaultSeenPath());
  const run = await prisma.ingestRun.create({
    data: { source: "news+facebook", dryRun },
  });

  try {
    const direct = await fetchDirectSourceItems();
    const news = await fetchNewsItems();
    if (direct.failures.length) {
      for (const fail of direct.failures) {
        warnings.push(`Direct source "${fail.source}": ${fail.error}`);
      }
    }
    fetched += direct.items.length + news.items.length;
    if (news.failures.length) {
      for (const fail of news.failures) {
        warnings.push(`RSS "${fail.query}": ${fail.error}`);
      }
    }
    const combinedItems = (() => {
      const seen = new Set<string>();
      const out: typeof news.items = [];
      for (const item of [...direct.items, ...news.items]) {
        const key = item.url.split("?")[0].toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
      return out;
    })();
    if (!combinedItems.length && news.failures.length && !direct.items.length) {
      errors.push(
        `News ingest fetched 0 items. ${news.failures.length} RSS quer${news.failures.length === 1 ? "y" : "ies"} failed. Check network egress to news.google.com.`,
      );
    } else if (news.failures.length === NEWS_QUERIES.length && !direct.items.length) {
      errors.push("Every Google News RSS query failed and no direct-source items were fetched.");
    }

    const processed = await processNewsItems(
      combinedItems,
      {
        enrich: Boolean(opts.enrich) && llm.mode === "ready",
        dryRun,
        llmConcurrency: llm.concurrency,
      },
      {
        cheapDuplicateExists,
        findExisting: async (inc) => {
          const row = await findExistingIncident(inc);
          return row ? { id: row.id, slug: row.slug, reason: "event-match" } : null;
        },
        enrich: (inc) => enrichIncident(inc, llm),
        persistNew: async (inc) => persistIncident(inc),
        attachSources,
        seen,
      },
    );
    upserted += processed.upserted;
    skipped += processed.skipped;
    llmUsed += processed.llmUsed;
    llmFailed += processed.llmFailed;
    samples.push(...processed.samples);

    if (opts.includeFacebook !== false) {
      if (facebook.mode === "mock") {
        console.log("Facebook: using labeled mock posts (dry-run or FACEBOOK_MODE=mock).");
        warnings.push("Facebook: using labeled mock posts (dry-run or FACEBOOK_MODE=mock).");
      } else if (facebook.mode === "skip") {
        warnings.push(
          "Facebook: FACEBOOK_ACCESS_TOKEN / FACEBOOK_PAGE_IDS unset — skipping. Set FACEBOOK_MODE=mock to use stubs.",
        );
      }
      const posts = await facebook.fetchPosts();
      fetched += posts.length;
      if (facebookMode === "live" && posts.length === 0) {
        errors.push(
          "Facebook Graph returned no posts. Check FACEBOOK_ACCESS_TOKEN (long-lived Page token) and FACEBOOK_PAGE_IDS.",
        );
      }
      for (const post of posts) {
        const inc = facebookToIncident(post);
        if (!inc) {
          skipped += 1;
          samples.push({
            title: post.message.slice(0, 120),
            url: post.permalink,
            action: "irrelevant",
            reason: "not-an-attack",
          });
          continue;
        }
        const exists = await findExistingIncident(inc);
        if (exists) {
          skipped += 1;
          if (!dryRun) await attachSources(exists.id, inc.sources);
          samples.push({
            title: inc.title,
            url: inc.sources[0]?.url ?? "",
            action: "duplicate-of",
            reason: "event-match",
            incidentId: exists.id,
          });
          continue;
        }
        if (!dryRun) await persistIncident(inc);
        upserted += 1;
        samples.push({
          title: inc.title,
          url: inc.sources[0]?.url ?? "",
          action: "new",
          reason: dryRun ? "dry-fb" : "created",
        });
      }
    }
    if (!dryRun) seen.persist();
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  const durationMs = Date.now() - started;
  const errorText = [...errors, ...warnings.map((w) => `warn: ${w}`)].join("\n") || null;

  await prisma.ingestRun.update({
    where: { id: run.id },
    data: {
      finishedAt: new Date(),
      fetched,
      upserted,
      skipped,
      errors: errorText,
    },
  });

  const summary = {
    endpoint: llm.baseUrl,
    model: llm.model,
    fetched,
    new: upserted,
    skipped,
    llm_used: llmUsed,
    llm_failed: llmFailed,
    duration: durationMs,
  };
  console.error(`[ingest] ${JSON.stringify(summary)}`);

  return {
    fetched,
    upserted,
    skipped,
    dryRun,
    errors,
    warnings,
    samples: samples,
    facebookMode,
    llm: {
      mode: llm.mode,
      endpoint: llm.baseUrl,
      model: llm.model,
      used: llmUsed,
      failed: llmFailed,
    },
    durationMs,
  };
}
