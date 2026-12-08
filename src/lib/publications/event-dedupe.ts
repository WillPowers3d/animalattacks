/**
 * Cross-URL event identity for reprint farms (Black Press, Glacier, CP wire).
 * Same attack: similar title + compatible date + shared place — even when the
 * host, headline wording, and publication town differ.
 */

import {
  distinctiveNameMatch,
  extractVictimSignals,
  type VictimSignals,
} from "../ingest/quality";
import {
  deriveIncidentFields,
  descriptorsCompatible,
  placesCompatible,
  sharedRarePhrase,
  venuesConflict,
  type DerivedIncident,
} from "../ingest/derive";

export type EventFields = {
  title: string;
  occurredAt?: string | Date | null;
  city?: string | null;
  stateProvince?: string | null;
  country?: string | null;
  species?: string | null;
  sourceType?: string | null;
  urls?: string[];
  summary?: string | null;
  victimName?: string | null;
  victimAge?: number | null;
  sourceTitles?: string[];
  publishedAt?: string | Date | null;
};

const STOP = new Set([
  "a",
  "an",
  "the",
  "in",
  "on",
  "at",
  "of",
  "to",
  "for",
  "from",
  "after",
  "following",
  "near",
  "and",
  "or",
  "as",
  "by",
  "with",
  "over",
  "about",
  "into",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "that",
  "this",
  "its",
  "his",
  "her",
  "their",
  "says",
  "said",
  "say",
  "update",
  "updated",
  "video",
  "photos",
  "photo",
  "news",
  "alert",
  "cp",
  "newsalert",
  "breaking",
  "watch",
  "latest",
  "officials",
  "official",
  "police",
  "rcmp",
  "officers",
  "officer",
  "conservation",
]);

/** Distinctive wildlife-country places (CA + western US) used as reprint anchors. */
const PLACE_ALIASES: [RegExp, string][] = [
  [/\bbella\s+coola\b|\bnuxalk\b/i, "bella coola"],
  [/\bmaple\s+ridge\b/i, "maple ridge"],
  [/\banmore\b/i, "anmore"],
  [/\bsquamish\b/i, "squamish"],
  [/\bwhistler\b/i, "whistler"],
  [/\bvanderhoof\b/i, "vanderhoof"],
  [/\bpemberton\b/i, "pemberton"],
  [/\bshuswap\b/i, "shuswap"],
  [/\bhay\s+river\b/i, "hay river"],
  [/\btulita\b/i, "tulita"],
  [/\bmayo\b/i, "mayo"],
  [/\biqaluit\b/i, "iqaluit"],
  [/\bsanirajak\b|\bhally\s+beach\b/i, "sanirajak"],
  [/\bnaujaat\b|\brepulse\s+bay\b/i, "naujaat"],
  [/\bauyuittuq\b/i, "auyuittuq"],
  [/\bfort\s+frances\b/i, "fort frances"],
  [/\bkenora\b/i, "kenora"],
  [/\bwawa\b/i, "wawa"],
  [/\bbuffalo\s+narrows\b/i, "buffalo narrows"],
  [/\bshamattawa\b/i, "shamattawa"],
  [/\bprince\s+albert\b/i, "prince albert"],
  [/\bbanff\b/i, "banff"],
  [/\bjasper\b/i, "jasper"],
  [/\bwaterton\b/i, "waterton"],
  [/\brocky\s+mountain\s+house\b/i, "rocky mountain house"],
  [/\bsylvan\s+lake\b/i, "sylvan lake"],
  [/\bagassiz\b/i, "agassiz"],
  [/\blillooet\b/i, "lillooet"],
  [/\bladysmith\b/i, "ladysmith"],
  [/\bvancouver\s+island\b/i, "vancouver island"],
  [/\bsmithers\b/i, "smithers"],
  [/\bpine\s+lake\b/i, "pine lake"],
  [/\bfort\s+liard\b/i, "fort liard"],
  [/\bcanmore\b/i, "canmore"],
  [/\bwhitehorse\b/i, "whitehorse"],
  [/\byellowknife\b/i, "yellowknife"],
  [/\bchurchill\b/i, "churchill"],
  [/\bovando\b/i, "ovando"],
  [/\bbig\s+sky\b/i, "big sky"],
  [/\bcolumbia\s+falls\b/i, "columbia falls"],
  [/\bwest\s+yellowstone\b/i, "west yellowstone"],
  [/(?<!\bwest )yellowstone\b/i, "yellowstone"],
  [/\bchoteau\b/i, "choteau"],
  [/\bcody\b/i, "cody"],
  [/\blander\b/i, "lander"],
  [/\bgardiner\b/i, "gardiner"],
  [/\bcinnabar\b/i, "cinnabar"],
  [/\bdurango\b/i, "durango"],
  [/\bsouth fork\b/i, "south fork"],
  [/\bestes park\b/i, "estes park"],
  [/\bbozeman\b/i, "bozeman"],
  [/\bmissoula\b/i, "missoula"],
  [/\bkalispell\b/i, "kalispell"],
  [/\blivingston\b/i, "livingston"],
  [/\bglacier\s+(national\s+)?park\b/i, "glacier"],
  [/\bsummit\s+lake\b/i, "summit lake"],
  [/\bred\s+river\b/i, "red river"],
  [/\bcedar\s+crest\b/i, "cedar crest"],
  [/\barmstrong\b/i, "armstrong"],
  [/\bport\s+alberni\b/i, "port alberni"],
  [/\bnorth\s+shore\b/i, "north shore"],
  [/\bucluelet\b/i, "ucluelet"],
  [/\bkootenay\b/i, "kootenay"],
  [/\bbethel\b/i, "bethel"],
  [/\bmetchosin\b/i, "metchosin"],
];

/** Incident-date window for place+date matches. Follow-up coverage can lag the event. */
export const EVENT_DATE_WINDOW_DAYS = 7;
export const NAME_DATE_WINDOW_DAYS = 21;
export const FOLLOWUP_WINDOW_DAYS = 14;

export function normalizeEventTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/\s*[|—–].*$/, " ")
    .replace(/\s+[-–—]\s+(northern pride publications|the .*)\s*$/i, " ")
    .replace(/\s+[-–—]\s+[a-z0-9 .]{8,}$/i, " ")
    .replace(/\b(b\.?\s*c\.?|british columbia|colombie[- ]britannique)\b/g, "bc")
    .replace(/\b(n\.?\s*w\.?\s*t\.?|northwest territories)\b/g, "nt")
    .replace(/\b(alta\.?|alberta)\b/g, "ab")
    .replace(/\b(sask\.?|saskatchewan)\b/g, "sk")
    .replace(/\b(yukon)\b/g, "yt")
    .replace(/\b(nunavut)\b/g, "nu")
    .replace(/\b(ontario)\b/g, "on")
    .replace(/\b(manitoba)\b/g, "mb")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function significantTokens(title: string): string[] {
  return normalizeEventTitle(title)
    .split(" ")
    .filter((t) => t.length > 2 && !STOP.has(t));
}

export function jaccard(a: string[], b: string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  const union = A.size + B.size - inter;
  return union ? inter / union : 0;
}

export function extractPlaces(text: string, city?: string | null): string[] {
  const found = new Set<string>();
  for (const [re, key] of PLACE_ALIASES) {
    if (re.test(text)) found.add(key);
  }
  if (city && city.trim().length > 2) {
    const escaped = city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(text)) {
      const n = normalizeEventTitle(city);
      if (n.length > 3 && !STOP.has(n)) found.add(n);
    }
  }
  return [...found];
}

function eventBlob(e: EventFields): string {
  return `${e.title} ${e.summary ?? ""}`;
}

function eventVictim(e: EventFields): VictimSignals {
  return extractVictimSignals(eventBlob(e), { name: e.victimName, age: e.victimAge });
}

export function reprintPathKey(url: string): string | null {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "").toLowerCase();
    if (path.length < 24) return null;
    if (/^\/(feed|rss|category|tag|author|page|search|section)\b/.test(path)) return null;
    return path;
  } catch {
    return null;
  }
}

function dateStamp(value?: string | Date | null): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function daysApart(a: string, b: string): number {
  const da = Date.parse(`${a}T00:00:00Z`);
  const db = Date.parse(`${b}T00:00:00Z`);
  return Math.abs(da - db) / 86_400_000;
}

const REGION_FROM_TITLE: [RegExp, string][] = [
  [/\bbc\b/, "BC"],
  [/\bab\b/, "AB"],
  [/\bsk\b/, "SK"],
  [/\bmb\b/, "MB"],
  [/\bon\b/, "ON"],
  [/\byt\b/, "YT"],
  [/\bnt\b/, "NT"],
  [/\bnu\b/, "NU"],
  [/\bqc\b|\bquebec\b/, "QC"],
  [/\bmontana\b/, "MT"],
  [/\bwyoming\b/, "WY"],
  [/\balaska\b/, "AK"],
  [/\bidaho\b/, "ID"],
  [/\bcolorado\b/, "CO"],
  [/\bcalifornia\b/, "CA"],
  [/\bwashington\b/, "WA"],
  [/\boregon\b/, "OR"],
  [/\butah\b/, "UT"],
  [/\bflorida\b/, "FL"],
  [/\barizona\b/, "AZ"],
];

export function inferRegion(title: string, state?: string | null): string | null {
  const n = normalizeEventTitle(title);
  for (const [re, abbr] of REGION_FROM_TITLE) {
    if (re.test(n)) return abbr;
  }
  if (/\bgardiner\b|\bcinnabar\b/.test(n)) return "MT";
  if (state) return state.toUpperCase();
  return null;
}

function sameCountryOrUnknown(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return true;
  return a.toUpperCase() === b.toUpperCase();
}

export function urlsShareReprintPath(aUrls: string[] = [], bUrls: string[] = []): boolean {
  const keys = new Set(
    aUrls.map(reprintPathKey).filter((k): k is string => Boolean(k)),
  );
  for (const url of bUrls) {
    const k = reprintPathKey(url);
    if (k && keys.has(k)) return true;
  }
  return false;
}

export type EventMatch = { match: boolean; reason: string; score: number; anchor: string | null };

function deriveFromEvent(e: EventFields): DerivedIncident {
  return deriveIncidentFields({
    title: e.title,
    summary: e.summary ?? "",
    publishedAt: e.publishedAt ?? null,
    sources: (e.sourceTitles ?? []).map((title) => ({ title })),
  });
}

export type DateMatchMode = "name" | "phrase" | "place";

function eventYearOf(d: DerivedIncident): number | null {
  if (d.eventYear) return d.eventYear;
  if (d.dateExplicit && d.occurredAt) return Number(d.occurredAt.slice(0, 4));
  if (d.dateDisplay && /^\d{4}$/.test(d.dateDisplay)) return Number(d.dateDisplay);
  return null;
}

function yearsConflict(a: DerivedIncident, b: DerivedIncident): boolean {
  const ya = eventYearOf(a);
  const yb = eventYearOf(b);
  return Boolean(ya && yb && ya !== yb);
}

function namesConflict(a: DerivedIncident, b: DerivedIncident): boolean {
  if (!a.victim.name || !b.victim.name) return false;
  return !distinctiveNameMatch(a.victim, b.victim);
}

/**
 * Hard-block different event years or explicit dates more than ~7 days apart.
 * Estimated publish dates are not event dates and do not participate in the hard block.
 */
export function datesAllowMatch(a: DerivedIncident, b: DerivedIncident, mode: DateMatchMode): boolean {
  if (yearsConflict(a, b)) return false;
  const aExp = Boolean(a.dateExplicit && a.occurredAt);
  const bExp = Boolean(b.dateExplicit && b.occurredAt);
  if (aExp && bExp) {
    const window = mode === "place" ? EVENT_DATE_WINDOW_DAYS : NAME_DATE_WINDOW_DAYS;
    return daysApart(a.occurredAt!, b.occurredAt!) <= window;
  }
  if (!aExp && !bExp) {
    return mode === "name" || mode === "phrase";
  }
  const explicit = aExp ? a : b;
  const other = aExp ? b : a;
  const otherDay = other.publishedAt ?? (other.dateEstimated ? other.occurredAt : null);
  if (!explicit.occurredAt) return mode !== "place";
  if (!otherDay) return mode === "name" || mode === "phrase";
  const delta = daysApart(explicit.occurredAt, otherDay);
  if (mode === "place") return delta <= FOLLOWUP_WINDOW_DAYS;
  return delta <= NAME_DATE_WINDOW_DAYS;
}

function derivedSpecies(d: DerivedIncident, fallback?: string | null): string | null {
  return d.species ?? fallback ?? null;
}

function statesCompatible(a: DerivedIncident, b: DerivedIncident, nameMatch: boolean): boolean {
  if (nameMatch) return true;
  if (a.placeGroup && b.placeGroup && a.placeGroup === b.placeGroup) return true;
  const sa = a.stateProvince;
  const sb = b.stateProvince;
  if (!sa || !sb) return true;
  return sa === sb;
}

/** Species / state / date compatibility used to stop union-find chaining. */
export function pairCompatible(
  a: DerivedIncident,
  b: DerivedIncident,
  opts: { nameMatch?: boolean; mode?: DateMatchMode } = {},
): boolean {
  const nameMatch = Boolean(opts.nameMatch);
  const mode = opts.mode ?? (nameMatch ? "name" : "place");
  const sa = a.species;
  const sb = b.species;
  if (sa && sb && sa !== sb) return false;
  if (yearsConflict(a, b)) return false;
  if (namesConflict(a, b)) return false;
  if (!statesCompatible(a, b, nameMatch)) return false;
  if (!datesAllowMatch(a, b, mode)) return false;
  if (!nameMatch) {
    const places = placesCompatible(a.places, b.places);
    if (places.reason === "conflicting-place") return false;
    if (venuesConflict(a.venues, b.venues)) return false;
  }
  return true;
}

export function locationCompatible(a: EventFields, b: EventFields): { ok: boolean; reason: string } {
  const da = deriveFromEvent(a);
  const db = deriveFromEvent(b);
  const places = placesCompatible(da.places, db.places);
  if (places.ok) return { ok: true, reason: places.reason };
  if (places.reason === "conflicting-place") return { ok: false, reason: "conflicting-place" };
  if (da.stateProvince && db.stateProvince && da.stateProvince !== db.stateProvince) {
    return { ok: false, reason: "different-state" };
  }
  return { ok: false, reason: places.reason };
}

export function sameEvent(a: EventFields, b: EventFields): EventMatch {
  const ta0 = significantTokens(a.title);
  const tb0 = significantTokens(b.title);
  const score = jaccard(ta0, tb0);

  if (a.sourceType === "ammoland" || b.sourceType === "ammoland") {
    return { match: false, reason: "weingarten-guard", score, anchor: null };
  }

  const da = deriveFromEvent(a);
  const db = deriveFromEvent(b);

  if (urlsShareReprintPath(a.urls, b.urls)) {
    if (yearsConflict(da, db) || namesConflict(da, db)) {
      return { match: false, reason: "reprint-year-conflict", score, anchor: null };
    }
    return { match: true, reason: "reprint-path", score: 1, anchor: "reprint-path" };
  }

  if (!da.topic.isIncident || !db.topic.isIncident) {
    return { match: false, reason: "non-incident", score, anchor: null };
  }

  const sa = derivedSpecies(da, a.species ?? null);
  const sb = derivedSpecies(db, b.species ?? null);
  if (sa && sb && sa !== sb) {
    return { match: false, reason: "species", score, anchor: null };
  }
  if (!sameCountryOrUnknown(da.country || a.country, db.country || b.country)) {
    return { match: false, reason: "country", score, anchor: null };
  }
  if (yearsConflict(da, db)) {
    return { match: false, reason: "year-conflict", score, anchor: null };
  }
  if (namesConflict(da, db)) {
    return { match: false, reason: "victim-conflict", score, anchor: null };
  }

  const va = da.victim.name ? da.victim : eventVictim(a);
  const vb = db.victim.name ? db.victim : eventVictim(b);

  if (distinctiveNameMatch(va, vb)) {
    if (!pairCompatible(da, db, { nameMatch: true, mode: "name" })) {
      return { match: false, reason: "name-incompatible", score, anchor: null };
    }
    return { match: true, reason: "victim-name", score: 0.95, anchor: `victim-name:${va.lastName ?? va.name}` };
  }

  const rare = sharedRarePhrase(da.text, db.text);
  if (rare && pairCompatible(da, db, { nameMatch: true, mode: "phrase" }) && (!sa || !sb || sa === sb)) {
    return { match: true, reason: "distinctive-phrase", score: 0.9, anchor: `phrase:${rare}` };
  }

  const places = placesCompatible(da.places, db.places);
  if (!places.ok) {
    return { match: false, reason: places.reason, score, anchor: null };
  }
  if (venuesConflict(da.venues, db.venues)) {
    return { match: false, reason: "conflicting-venue", score, anchor: null };
  }
  if (!datesAllowMatch(da, db, "place")) {
    return { match: false, reason: "date-window", score, anchor: null };
  }
  if (!da.dateExplicit && !db.dateExplicit) {
    return { match: false, reason: "no-explicit-date", score, anchor: null };
  }
  if (!descriptorsCompatible(da.victim, db.victim, da.text, db.text)) {
    return { match: false, reason: "descriptor-conflict", score, anchor: null };
  }
  if (!statesCompatible(da, db, false)) {
    return { match: false, reason: "different-state", score, anchor: null };
  }
  if (!sa || !sb) {
    return { match: false, reason: "species-unknown", score, anchor: null };
  }

  const placeKey = places.shared[0] ?? da.placeGroup ?? "place";
  return {
    match: true,
    reason: `species+place+date:${places.reason}`,
    score: Math.max(score, 0.8),
    anchor: `species+place+date:${placeKey}`,
  };
}

export type ClusterInfo<T extends EventFields> = {
  members: T[];
  derived: DerivedIncident[];
  anchor: string;
};

function keeperIndex(idxs: number[], derived: DerivedIncident[]): number {
  let best = idxs[0];
  let bestRank = -Infinity;
  for (const i of idxs) {
    const d = derived[i];
    let n = 0;
    if (d.victim.name) n += 12;
    if (d.dateExplicit) n += 10;
    else if (d.occurredAt) n += 3;
    if (d.stateProvince) n += 4;
    if (d.topic.isIncident) n += 2;
    if (n > bestRank) {
      bestRank = n;
      best = i;
    }
  }
  return best;
}

/**
 * Union-find over pairwise strong matches. A union is refused when any member
 * of one component is incompatible with any member of the other on
 * species / state / date / specific place — no chaining through the newest row.
 * After unions, every remaining member is re-checked against the cluster keeper.
 */
export function clusterEventsWithMeta<T extends EventFields>(rows: T[]): ClusterInfo<T>[] {
  const derived = rows.map(deriveFromEvent);
  const n = rows.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const members: number[][] = Array.from({ length: n }, (_, i) => [i]);
  const anchors = new Map<number, string>();

  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));

  const union = (i: number, j: number, anchor: string) => {
    const ri = find(i);
    const rj = find(j);
    if (ri === rj) return;
    const a = members[ri];
    const b = members[rj];
    for (const x of a) {
      for (const y of b) {
        const named = distinctiveNameMatch(derived[x].victim, derived[y].victim);
        if (!pairCompatible(derived[x], derived[y], { nameMatch: named, mode: named ? "name" : "place" })) return;
      }
    }
    parent[rj] = ri;
    members[ri] = a.concat(b);
    members[rj] = [];
    anchors.set(ri, anchors.get(ri) ?? anchor);
  };

  for (let i = 0; i < n; i++) {
    if (!derived[i].topic.isIncident) continue;
    for (let j = i + 1; j < n; j++) {
      if (!derived[j].topic.isIncident) continue;
      const hit = sameEvent(rows[i], rows[j]);
      if (hit.match) union(i, j, hit.anchor ?? hit.reason);
    }
  }

  const used = new Set<number>();
  const out: ClusterInfo<T>[] = [];

  const emitFrom = (idxs: number[], anchor: string) => {
    if (!idxs.length) return;
    const unique = [...new Set(idxs)].filter((i) => !used.has(i));
    if (!unique.length) return;
    if (unique.length === 1) {
      used.add(unique[0]);
      out.push({
        members: [rows[unique[0]]],
        derived: [derived[unique[0]]],
        anchor: "singleton",
      });
      return;
    }
    const keep = keeperIndex(unique, derived);
    const keepers: number[] = [];
    const leftover: number[] = [];
    for (const i of unique) {
      if (i === keep || sameEvent(rows[keep], rows[i]).match) keepers.push(i);
      else leftover.push(i);
    }
    for (const i of keepers) used.add(i);
    out.push({
      members: keepers.map((k) => rows[k]),
      derived: keepers.map((k) => derived[k]),
      anchor,
    });
    if (leftover.length) emitFrom(leftover, "rescued");
  };

  const seenRoot = new Set<number>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (seenRoot.has(r)) continue;
    seenRoot.add(r);
    const idxs = members[r].length ? members[r] : [i];
    emitFrom(idxs, anchors.get(r) ?? "singleton");
  }
  return out;
}

export function clusterEvents<T extends EventFields>(rows: T[]): T[][] {
  return clusterEventsWithMeta(rows).map((c) => c.members);
}

export function eventFingerprint(inc: EventFields): string {
  const places = extractPlaces(inc.title, inc.city);
  const date = dateStamp(inc.occurredAt) ?? "undated";
  const core = significantTokens(inc.title).slice(0, 8).join("-");
  return [inc.species ?? "?", inc.country ?? "?", places[0] ?? inc.stateProvince ?? "?", date, core].join("|");
}
