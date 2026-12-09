import { heuristicParse } from "./parse";
import { processNewsItems } from "./pipeline";
import { fetchText, newsItemFromHtml } from "./sources";
import type { NewsItem } from "./news";
import type { ProcessNewsDeps, ProcessNewsStats } from "./pipeline";
import type { SeedIncident } from "../types";

export type IngestUrlResult = {
  url: string;
  item: NewsItem | null;
  incident: SeedIncident | null;
  stats: ProcessNewsStats | null;
  error?: string;
};

export async function fetchNewsItemFromUrl(
  url: string,
  opts: { fetchImpl?: typeof fetch; publisher?: string } = {},
): Promise<NewsItem> {
  const res = await fetchText(url, { fetchImpl: opts.fetchImpl });
  if (!res.ok || !res.text) {
    throw new Error(res.error ?? `HTTP ${res.status} fetching ${url}`);
  }
  const host = (() => {
    try {
      return new URL(res.url || url).hostname.replace(/^www\./, "");
    } catch {
      return opts.publisher ?? "manual";
    }
  })();
  const agency = /fwp\.mt\.gov|govdelivery\.com|nps\.gov/i.test(res.url || url);
  return newsItemFromHtml(res.url || url, res.text, {
    sourceType: agency ? "agency" : "local_news",
    publisher: opts.publisher ?? host,
  });
}

export async function ingestUrl(
  url: string,
  deps: ProcessNewsDeps,
  opts: { dryRun?: boolean; fetchImpl?: typeof fetch; publisher?: string } = {},
): Promise<IngestUrlResult> {
  try {
    const item = await fetchNewsItemFromUrl(url, opts);
    const stats = await processNewsItems(
      [item],
      { enrich: false, dryRun: Boolean(opts.dryRun), llmConcurrency: 1 },
      deps,
    );
    return {
      url,
      item,
      incident: heuristicParse(item),
      stats,
    };
  } catch (err) {
    return {
      url,
      item: null,
      incident: null,
      stats: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
