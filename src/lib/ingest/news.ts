import Parser from "rss-parser";
import type { SeedIncident } from "../types";
import { mapPool, withRetries } from "./pool";

const parser = new Parser({
  timeout: 15000,
  headers: { "User-Agent": "animalattacks-tracker/1.0" },
});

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
];

function rssUrl(query: string) {
  const withRecency = /\bwhen:\d/.test(query) ? query : `${query} when:14d`;
  const encoded = encodeURIComponent(withRecency);
  return `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`;
}

export type NewsItem = {
  title: string;
  url: string;
  isoDate?: string;
  contentSnippet?: string;
  source?: string;
  species: SeedIncident["species"];
};

export type NewsFetchResult = {
  items: NewsItem[];
  failures: { query: string; error: string }[];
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

async function fetchQueryFeed(query: (typeof NEWS_QUERIES)[number]): Promise<QueryFeed> {
  try {
    const feed = await withRetries(() => parser.parseURL(rssUrl(query.q)), {
      retries: 1,
      baseMs: 250,
    });
    return { query, entries: feed.items ?? [], feedTitle: feed.title };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn(`RSS fetch failed for "${query.q}":`, error);
    return { query, entries: [], error };
  }
}

export async function fetchNewsItems(): Promise<NewsFetchResult> {
  const seen = new Set<string>();
  const items: NewsItem[] = [];
  const failures: NewsFetchResult["failures"] = [];

  const feeds = await mapPool(NEWS_QUERIES, RSS_CONCURRENCY, fetchQueryFeed);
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
        species: feed.query.species,
      });
    }
  }
  return { items, failures };
}
