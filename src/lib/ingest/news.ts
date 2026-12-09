import fs from "node:fs";
import path from "node:path";
import Parser from "rss-parser";
import type { SeedIncident, SourceType } from "../types";
import { mapPool, withRetries, isRetryableError } from "./pool";
import { BROWSER_UA } from "./ua";

const RSS_CONCURRENCY = 4;

export const NEWS_QUERIES = [
  { q: "bear attack United States OR Canada OR Alaska OR Montana", species: "bear" as const },
  { q: "grizzly bear attack Montana OR Wyoming OR Alaska OR Idaho", species: "bear" as const },
  { q: "black bear attack", species: "bear" as const },
  { q: "fatal bear attack Alaska OR Montana OR Wyoming OR Canada", species: "bear" as const },
  { q: "mountain lion attack OR cougar attack United States OR Canada", species: "mountain_lion" as const },
  { q: "cougar mauls OR mountain lion mauls", species: "mountain_lion" as const },
  { q: "elk attack OR elk gores visitor park", species: "elk" as const },
  { q: "moose attack Alaska OR Colorado OR Canada", species: "moose" as const },
  { q: "moose tramples OR moose gores", species: "moose" as const },
  { q: "ataque oso México OR Sonora OR Chihuahua OR Coahuila", species: "bear" as const },
  { q: "ataque puma México OR \"león de montaña\" OR Nuevo León", species: "mountain_lion" as const },
  { q: "bear encounter", species: "bear" as const },
  { q: "hunter injured", species: "bear" as const },
  { q: "bear mauls", species: "bear" as const },
  { q: "attacked by grizzly", species: "bear" as const },
  { q: "pheasant hunter", species: "bear" as const },
];

const parser = new Parser({
  timeout: 15000,
  headers: { "User-Agent": BROWSER_UA },
});

export type NewsRecency = "7d" | "30d";

export type NewsItem = {
  title: string;
  url: string;
  isoDate?: string;
  contentSnippet?: string;
  body?: string;
  source?: string;
  sourceType?: SourceType;
  species: SeedIncident["species"];
};

export type NewsFetchResult = {
  items: NewsItem[];
  failures: { query: string; error: string }[];
  recency: NewsRecency;
};

type QueryFeed = {
  query: (typeof NEWS_QUERIES)[number];
  entries: Array<{
    link?: string;
    title?: string;
    isoDate?: string;
    contentSnippet?: string;
    content?: string;
    creator?: string;
  }>;
  feedTitle?: string;
  error?: string;
};

type WindowState = {
  firstNewsFetchAt?: string;
  lastNewsFetchAt?: string;
};

export function defaultNewsWindowPath(): string {
  if (process.env.INGEST_NEWS_WINDOW_PATH) return process.env.INGEST_NEWS_WINDOW_PATH;
  const home = process.env.HOME ?? ".";
  const state = process.env.XDG_STATE_HOME ?? path.join(home, ".local/state");
  return path.join(state, "animalattacks", "news-window.json");
}

export function loadNewsRecency(filePath = defaultNewsWindowPath()): NewsRecency {
  const forced = process.env.INGEST_NEWS_WHEN?.trim();
  if (forced === "7d" || forced === "30d") return forced;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as WindowState;
    if (parsed.firstNewsFetchAt) return "7d";
  } catch {
    /* first run */
  }
  return "30d";
}

export function markNewsFetchComplete(filePath = defaultNewsWindowPath()): void {
  let prev: WindowState = {};
  try {
    prev = JSON.parse(fs.readFileSync(filePath, "utf8")) as WindowState;
  } catch {
    prev = {};
  }
  const now = new Date().toISOString();
  const next: WindowState = {
    firstNewsFetchAt: prev.firstNewsFetchAt ?? now,
    lastNewsFetchAt: now,
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, filePath);
}

export function rssUrl(query: string, recency: NewsRecency = "7d") {
  const withRecency = /\bwhen:\d/.test(query) ? query : `${query} when:${recency}`;
  const encoded = encodeURIComponent(withRecency);
  return `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`;
}

function statusOf(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const anyErr = err as { status?: number; statusCode?: number };
  return anyErr.status ?? anyErr.statusCode;
}

async function fetchQueryFeed(
  query: (typeof NEWS_QUERIES)[number],
  recency: NewsRecency,
  fetchImpl: typeof fetch,
): Promise<QueryFeed> {
  const url = rssUrl(query.q, recency);
  try {
    const xml = await withRetries(
      async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const res = await fetchImpl(url, {
            signal: ctrl.signal,
            redirect: "follow",
            headers: {
              "User-Agent": BROWSER_UA,
              Accept: "application/rss+xml,application/xml,text/xml,*/*;q=0.8",
            },
          });
          if (res.status === 429 || res.status >= 500) {
            throw Object.assign(new Error(`HTTP ${res.status} for Google News "${query.q}"`), {
              status: res.status,
            });
          }
          if (!res.ok) {
            throw Object.assign(new Error(`HTTP ${res.status} for Google News "${query.q}"`), {
              status: res.status,
            });
          }
          return await res.text();
        } finally {
          clearTimeout(timer);
        }
      },
      {
        retries: 3,
        baseMs: 900,
        isRetryable: (err) => {
          const status = statusOf(err);
          return status === 429 || (typeof status === "number" && status >= 500) || isRetryableError(err);
        },
      },
    );
    const feed = await parser.parseString(xml);
    return { query, entries: feed.items ?? [], feedTitle: feed.title };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn(`RSS fetch failed for "${query.q}":`, error);
    return { query, entries: [], error };
  }
}

export async function fetchNewsItems(opts: {
  recency?: NewsRecency;
  fetchImpl?: typeof fetch;
  persistWindow?: boolean;
} = {}): Promise<NewsFetchResult> {
  const recency = opts.recency ?? loadNewsRecency();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const seen = new Set<string>();
  const items: NewsItem[] = [];
  const failures: NewsFetchResult["failures"] = [];

  const feeds = await mapPool(NEWS_QUERIES, RSS_CONCURRENCY, (query) =>
    fetchQueryFeed(query, recency, fetchImpl),
  );
  for (const feed of feeds) {
    if (feed.error) {
      failures.push({ query: feed.query.q, error: feed.error });
      continue;
    }
    for (const entry of feed.entries) {
      const url = entry.link ?? "";
      const title = entry.title ?? "";
      if (!url || !title) continue;
      const key = url.split("?")[0].toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        title,
        url,
        isoDate: entry.isoDate,
        contentSnippet: entry.contentSnippet ?? entry.content,
        source: entry.creator ?? feed.feedTitle,
        sourceType: "news",
        species: feed.query.species,
      });
    }
  }
  if (opts.persistWindow !== false && items.length > 0) {
    try {
      markNewsFetchComplete();
    } catch (err) {
      console.warn("Could not persist news recency window:", err instanceof Error ? err.message : err);
    }
  }
  return { items, failures, recency };
}
