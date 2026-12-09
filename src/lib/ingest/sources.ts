/**
 * Direct-source ingest: Montana / Yellowstone RSS plus the FWP news listing.
 * Isolated from Google News so a 429 on Lee Enterprises does not drop FWP.
 */
import Parser from "rss-parser";
import type { SeedIncident } from "../types";
import { matchAnimalAttack } from "../publications/match";
import type { NewsItem } from "./news";
import { mapPool, withRetries, isRetryableError } from "./pool";
import { BROWSER_UA } from "./ua";

export { BROWSER_UA };

export type DirectSourceKind = "agency" | "local_news";

export type PrimaryFeed = {
  name: string;
  url: string;
  kind: DirectSourceKind;
  publisher: string;
};

/** Curated RSS that should beat Google News aggregators for western bear attacks. */
export const PRIMARY_FEEDS: PrimaryFeed[] = [
  {
    name: "Flathead Beacon",
    url: "https://flatheadbeacon.com/feed/",
    kind: "local_news",
    publisher: "Flathead Beacon",
  },
  {
    name: "KPAX",
    url: "https://www.kpax.com/index.rss",
    kind: "local_news",
    publisher: "KPAX",
  },
  {
    name: "KXLF",
    url: "https://www.kxlf.com/index.rss",
    kind: "local_news",
    publisher: "KXLF",
  },
  {
    name: "Bozeman Daily Chronicle",
    url: "https://www.bozemandailychronicle.com/search/?f=rss&t=article&l=25&s=start_time&sd=desc&q=grizzly",
    kind: "local_news",
    publisher: "Bozeman Daily Chronicle",
  },
  {
    name: "NPS Yellowstone",
    url: "https://www.nps.gov/feeds/getNewsRSS.htm?id=yell",
    kind: "agency",
    publisher: "National Park Service",
  },
  {
    name: "Daily Montanan",
    url: "https://dailymontanan.com/feed/",
    kind: "local_news",
    publisher: "Daily Montanan",
  },
  {
    name: "Missoulian",
    url: "https://missoulian.com/search/?f=rss&t=article&l=25&s=start_time&sd=desc&q=grizzly",
    kind: "local_news",
    publisher: "Missoulian",
  },
  {
    name: "Livingston Enterprise",
    url: "https://www.livingstonenterprise.com/search/?f=rss&t=article&l=25&s=start_time&sd=desc&q=grizzly",
    kind: "local_news",
    publisher: "Livingston Enterprise",
  },
  // Lee Enterprises search RSS (Missoulian, Livingston) is the documented feed
  // shape; those hosts often 429. Failures are isolated per feed.
];

export const FWP_NEWS_URL = "https://fwp.mt.gov/news/news";

const FEED_CONCURRENCY = 3;
const BODY_CONCURRENCY = 3;
const FETCH_TIMEOUT_MS = 18000;

const rssParser = new Parser({
  timeout: FETCH_TIMEOUT_MS,
  headers: { "User-Agent": BROWSER_UA },
});

export type FetchTextResult = {
  ok: boolean;
  status: number;
  url: string;
  text: string;
  error?: string;
};

export type DirectFetchResult = {
  items: NewsItem[];
  failures: { source: string; error: string }[];
};

export type FwpListingItem = {
  title: string;
  url: string;
  dateText: string;
  isoDate?: string;
};

export type ArticleFields = {
  title: string;
  isoDate?: string;
  body: string;
  snippet: string;
};

const WILDLIFE_TITLE_RE =
  /\b(bear|grizzly|cougar|mountain lion|puma|moose|elk|maul|attack|encounter|hunter injured)\b/i;

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

export function stripHtml(s: string): string {
  return decodeEntities(
    s
      .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function metaContent(html: string, names: string[]): string | null {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']+)["']`,
      "i",
    );
    const m = html.match(re);
    if (m?.[1]) return decodeEntities(m[1]);
    const re2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${name}["']`,
      "i",
    );
    const m2 = html.match(re2);
    if (m2?.[1]) return decodeEntities(m2[1]);
  }
  return null;
}

function toIsoDay(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  const iso = s.match(/^(20\d{2})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const mdY = s.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (mdY) {
    const mm = mdY[1].padStart(2, "0");
    const dd = mdY[2].padStart(2, "0");
    return `${mdY[3]}-${mm}-${dd}`;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString().slice(0, 10);
}

export function inferSpeciesFromText(
  text: string,
  fallback: SeedIncident["species"] = "bear",
): SeedIncident["species"] {
  const hit = matchAnimalAttack(text, "");
  if (hit.matched && hit.species !== "other") return hit.species;
  if (/\b(moose|orignal)\b/i.test(text)) return "moose";
  if (/\belk\b/i.test(text)) return "elk";
  if (/\b(cougar|mountain lion|puma)\b/i.test(text)) return "mountain_lion";
  if (/\b(bear|grizzly)\b/i.test(text)) return "bear";
  return fallback;
}

export function looksWildlifeRelated(title: string, snippet = ""): boolean {
  return WILDLIFE_TITLE_RE.test(`${title} ${snippet}`);
}

function sourceTypeForKind(kind: DirectSourceKind): SeedIncident["sourceType"] {
  return kind === "agency" ? "agency" : "local_news";
}

export async function fetchText(
  url: string,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch; accept?: string } = {},
): Promise<FetchTextResult> {
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept:
          opts.accept ??
          "text/html,application/xhtml+xml,application/xml,application/rss+xml,application/atom+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const text = await res.text();
    if (res.status === 429) {
      const err = Object.assign(new Error(`HTTP 429 for ${url}`), { status: 429 });
      throw err;
    }
    return {
      ok: res.ok,
      status: res.status,
      url: res.url || url,
      text: text.slice(0, 500_000),
      error: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } catch (err) {
    const status = (err as { status?: number }).status ?? 0;
    return {
      ok: false,
      status,
      url,
      text: "",
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextRetrying(url: string, fetchImpl?: typeof fetch): Promise<FetchTextResult> {
  return withRetries(
    async () => {
      const res = await fetchText(url, { fetchImpl });
      if (!res.ok) {
        const err = Object.assign(new Error(res.error ?? `HTTP ${res.status}`), {
          status: res.status,
        });
        if (res.status === 429 || res.status >= 500 || isRetryableError(err)) throw err;
        return res;
      }
      return res;
    },
    {
      retries: 2,
      baseMs: 700,
      isRetryable: (err) => {
        const status = (err as { status?: number }).status;
        return status === 429 || (typeof status === "number" && status >= 500) || isRetryableError(err);
      },
    },
  ).catch((err) => ({
    ok: false,
    status: (err as { status?: number }).status ?? 0,
    url,
    text: "",
    error: err instanceof Error ? err.message : String(err),
  }));
}

export async function parseRssXml(xml: string): Promise<
  Array<{
    title: string;
    url: string;
    isoDate?: string;
    contentSnippet?: string;
    creator?: string;
  }>
> {
  const feed = await rssParser.parseString(xml);
  const out: Array<{
    title: string;
    url: string;
    isoDate?: string;
    contentSnippet?: string;
    creator?: string;
  }> = [];
  for (const entry of feed.items ?? []) {
    const url = entry.link ?? "";
    const title = (entry.title ?? "").trim();
    if (!url || !title) continue;
    out.push({
      title,
      url,
      isoDate: entry.isoDate ?? (entry.pubDate ? toIsoDay(entry.pubDate) : undefined),
      contentSnippet: stripHtml(entry.contentSnippet ?? entry.content ?? "").slice(0, 2000),
      creator: entry.creator,
    });
  }
  return out;
}

const MONTH_NAME_TO_NUM: Record<string, string> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

export function parseFwpNewsListing(html: string, base = "https://fwp.mt.gov"): FwpListingItem[] {
  const items: FwpListingItem[] = [];
  const seen = new Set<string>();
  const blockRe =
    /<article\b[^>]*>[\s\S]*?<h3 class="article-title">\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<p class="date">([^<]*)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html))) {
    const href = m[1].trim();
    const title = stripHtml(m[2]).replace(/>\s*$/, "").trim();
    const dateText = stripHtml(m[3]);
    if (!href || !title) continue;
    let url = href;
    try {
      url = new URL(href, base).toString();
    } catch {
      /* keep raw */
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const year =
      href.match(/\/(20\d{2})\//)?.[1] ?? html.match(/\/(20\d{2})\//)?.[1];
    const md = dateText.match(
      /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\b/i,
    );
    let isoDate: string | undefined;
    if (md) {
      const month = MONTH_NAME_TO_NUM[md[1].toLowerCase()];
      const day = md[2].padStart(2, "0");
      const y = year ?? String(new Date().getUTCFullYear());
      if (month) isoDate = `${y}-${month}-${day}`;
    }
    items.push({ title, url, dateText, isoDate });
  }
  return items;
}

export function extractArticleFields(html: string, pageUrl = ""): ArticleFields {
  const govTitle = html.match(/<h1[^>]*class=["'][^"']*bulletin_subject[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const govDate = html.match(/<span[^>]*class=["'][^"']*dateline[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
  const govBody = html.match(/id=["']bulletin_body["'][^>]*>([\s\S]*?)(?:<div class=["']bulletin_footer|<\/article>)/i);

  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title =
    (govTitle ? stripHtml(govTitle[1]) : null) ||
    metaContent(html, ["og:title", "twitter:title"]) ||
    (titleTag ? stripHtml(titleTag[1]) : "") ||
    "";

  const published =
    toIsoDay(govDate ? stripHtml(govDate[1]) : null) ||
    toIsoDay(metaContent(html, ["article:published_time", "og:updated_time", "DCTERMS.created"])) ||
    toIsoDay(html.match(/datetime=["']([^"']+)["']/i)?.[1]);

  let bodyHtml = govBody?.[1] ?? "";
  if (!bodyHtml) {
    const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
    bodyHtml = article?.[1] ?? "";
  }
  const body = stripHtml(bodyHtml || html).slice(0, 8000);
  const snippet =
    metaContent(html, ["og:description", "description", "twitter:description"]) ?? body.slice(0, 900);

  void pageUrl;
  return {
    title: title.replace(/\s+[|\u2013\u2014].*$/, "").slice(0, 220),
    isoDate: published,
    body,
    snippet: snippet.slice(0, 900),
  };
}

export function govdeliveryLinks(html: string): string[] {
  const out: string[] = [];
  const re = /https?:\/\/(?:content|public)\.govdelivery\.com\/accounts\/MTFWP\/bulletins\/[a-z0-9]+/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const url = m[0].replace(/\/public\./, "/content.");
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

export function newsItemFromArticle(
  url: string,
  fields: ArticleFields,
  opts: {
    sourceType?: SeedIncident["sourceType"];
    publisher?: string;
    species?: SeedIncident["species"];
  } = {},
): NewsItem {
  const blob = `${fields.title}\n${fields.snippet}\n${fields.body}`;
  return {
    title: fields.title || url,
    url,
    isoDate: fields.isoDate,
    contentSnippet: fields.snippet || fields.body.slice(0, 900),
    body: fields.body,
    source: opts.publisher,
    sourceType: opts.sourceType ?? "news",
    species: opts.species ?? inferSpeciesFromText(blob),
  };
}

export function newsItemFromHtml(
  url: string,
  html: string,
  opts: {
    sourceType?: SeedIncident["sourceType"];
    publisher?: string;
    species?: SeedIncident["species"];
  } = {},
): NewsItem {
  return newsItemFromArticle(url, extractArticleFields(html, url), opts);
}

function feedEntriesToNewsItems(
  feed: PrimaryFeed,
  entries: Awaited<ReturnType<typeof parseRssXml>>,
): NewsItem[] {
  const items: NewsItem[] = [];
  for (const entry of entries) {
    const blob = `${entry.title}\n${entry.contentSnippet ?? ""}`;
    items.push({
      title: entry.title,
      url: entry.url,
      isoDate: entry.isoDate,
      contentSnippet: entry.contentSnippet,
      source: entry.creator ?? feed.publisher,
      sourceType: sourceTypeForKind(feed.kind),
      species: inferSpeciesFromText(blob),
    });
  }
  return items;
}

async function enrichBodies(
  items: NewsItem[],
  fetchImpl: typeof fetch | undefined,
): Promise<NewsItem[]> {
  const needBody = items.filter((it) => looksWildlifeRelated(it.title, it.contentSnippet) && !it.body);
  if (!needBody.length) return items;
  const fetched = await mapPool(needBody, BODY_CONCURRENCY, async (item) => {
    try {
      const res = await fetchTextRetrying(item.url, fetchImpl);
      if (!res.ok || !res.text) return item;
      const fields = extractArticleFields(res.text, res.url || item.url);
      const extraLinks = govdeliveryLinks(res.text);
      let body = fields.body;
      let isoDate = fields.isoDate ?? item.isoDate;
      let snippet = fields.snippet || item.contentSnippet;
      if (extraLinks[0] && !/govdelivery\.com/i.test(item.url)) {
        const bulletin = await fetchTextRetrying(extraLinks[0], fetchImpl);
        if (bulletin.ok && bulletin.text) {
          const b = extractArticleFields(bulletin.text, extraLinks[0]);
          body = [body, b.body].filter(Boolean).join("\n");
          isoDate = isoDate ?? b.isoDate;
          snippet = snippet || b.snippet;
        }
      }
      const blob = `${item.title}\n${snippet}\n${body}`;
      return {
        ...item,
        title: fields.title || item.title,
        isoDate,
        contentSnippet: snippet,
        body,
        species: inferSpeciesFromText(blob, item.species),
      };
    } catch (err) {
      console.warn(`Body fetch failed for ${item.url}:`, err instanceof Error ? err.message : err);
      return item;
    }
  });
  const byUrl = new Map(fetched.map((it) => [it.url, it]));
  return items.map((it) => byUrl.get(it.url) ?? it);
}

async function fetchOneFeed(
  feed: PrimaryFeed,
  fetchImpl?: typeof fetch,
): Promise<{ items: NewsItem[]; error?: string }> {
  try {
    const res = await fetchTextRetrying(feed.url, fetchImpl);
    if (!res.ok || !res.text) {
      return { items: [], error: res.error ?? `HTTP ${res.status}` };
    }
    if (!/<(rss|feed|rdf)\b/i.test(res.text)) {
      return { items: [], error: "response was not RSS/Atom" };
    }
    const entries = await parseRssXml(res.text);
    return { items: feedEntriesToNewsItems(feed, entries) };
  } catch (err) {
    return { items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchFwpListing(fetchImpl?: typeof fetch): Promise<{ items: NewsItem[]; error?: string }> {
  try {
    const res = await fetchTextRetrying(FWP_NEWS_URL, fetchImpl);
    if (!res.ok || !res.text) {
      return { items: [], error: res.error ?? `HTTP ${res.status}` };
    }
    const listing = parseFwpNewsListing(res.text);
    const stubs: NewsItem[] = listing.map((row) => ({
      title: row.title,
      url: row.url,
      isoDate: row.isoDate,
      contentSnippet: row.title,
      source: "Montana Fish, Wildlife & Parks",
      sourceType: "agency" as const,
      species: inferSpeciesFromText(row.title),
    }));
    const withBodies = await enrichBodies(stubs, fetchImpl);
    return { items: withBodies };
  } catch (err) {
    return { items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchDirectSourceItems(opts: { fetchImpl?: typeof fetch } = {}): Promise<DirectFetchResult> {
  const failures: DirectFetchResult["failures"] = [];
  const seen = new Set<string>();
  const items: NewsItem[] = [];

  const feedResults = await mapPool(PRIMARY_FEEDS, FEED_CONCURRENCY, async (feed) => {
    const result = await fetchOneFeed(feed, opts.fetchImpl);
    return { feed, result };
  });

  for (const { feed, result } of feedResults) {
    if (result.error) {
      console.warn(`Direct feed failed for "${feed.name}":`, result.error);
      failures.push({ source: feed.name, error: result.error });
      continue;
    }
    for (const item of result.items) {
      const key = item.url.split("?")[0].toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }

  const fwp = await fetchFwpListing(opts.fetchImpl);
  if (fwp.error) {
    console.warn("FWP news listing failed:", fwp.error);
    failures.push({ source: "Montana FWP news", error: fwp.error });
  } else {
    for (const item of fwp.items) {
      const key = item.url.split("?")[0].toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }

  const enriched = await enrichBodies(items, opts.fetchImpl);
  return { items: enriched, failures };
}
