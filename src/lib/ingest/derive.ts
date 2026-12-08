/**
 * Re-derive identity fields from source titles/text. Matching must use these,
 * not stored species/state/date/severity (those are often wrong on old rows).
 */
import type { Country, Severity, Species } from "../types";
import {
  deriveSeverityFromTexts,
  deriveSpecies,
  deriveSubspecies,
  eventYearFromText,
  extractIncidentDate,
  extractVictimSignals,
  inferAttackLocation,
  isPlaceholderJan1,
  type VictimSignals,
} from "./quality";
import { classifyTopic, type TopicClassification } from "./topic";

export type SourceText = {
  title?: string | null;
  summary?: string | null;
  publishedAt?: string | Date | null;
};

export type DeriveInput = {
  title: string;
  summary?: string | null;
  sources?: SourceText[];
  publishedAt?: string | Date | null;
};

export type DerivedIncident = {
  text: string;
  species: Species | null;
  subspecies: string | null;
  city: string | null;
  stateProvince: string | null;
  country: Country;
  occurredAt: string | null;
  dateDisplay: string | null;
  dateEstimated: boolean;
  dateExplicit: boolean;
  eventYear: number | null;
  publishedAt: string | null;
  severity: Severity;
  victim: VictimSignals;
  topic: TopicClassification;
  places: string[];
  venues: string[];
  placeGroup: string | null;
};

export function combinedSourceText(input: DeriveInput): string {
  const parts = [input.title, input.summary ?? ""];
  for (const s of input.sources ?? []) {
    if (s.title) parts.push(s.title);
    if (s.summary) parts.push(s.summary);
  }
  return parts.filter(Boolean).join("\n");
}

export function deriveIncidentFields(input: DeriveInput): DerivedIncident {
  const text = combinedSourceText(input);
  const publishedAt = input.publishedAt ?? input.sources?.map((s) => s.publishedAt).find(Boolean) ?? null;
  const topic = classifyTopic(input.title, text);
  const species = deriveSpecies(text);
  const loc = inferAttackLocation(text);
  const dates = extractIncidentDate(text, publishedAt);
  const victim = extractVictimSignals(text);
  const places = extractSpecificPlaces(text, loc.city);
  const venues = extractVenues(text);
  const placeGroup = placeGroupOf(places);
  const published = dates.publishedAt;
  const occurredAt = dates.occurredAt && !isPlaceholderJan1(dates.occurredAt) ? dates.occurredAt : null;
  const pubYear = published ? Number(published.slice(0, 4)) : null;
  const eventYear =
    eventYearFromText(text, pubYear) ??
    (occurredAt && !dates.dateEstimated ? Number(occurredAt.slice(0, 4)) : null);
  return {
    text,
    species,
    subspecies: deriveSubspecies(text, species),
    city: loc.city,
    stateProvince: loc.stateProvince,
    country: loc.country,
    occurredAt,
    dateDisplay: dates.dateDisplay,
    dateEstimated: dates.dateEstimated,
    dateExplicit: Boolean(occurredAt && !dates.dateEstimated),
    eventYear,
    publishedAt: published,
    severity: deriveSeverityFromTexts([text]),
    victim,
    topic,
    places,
    venues,
    placeGroup,
  };
}

/** Venue of the attack (yard vs tent/campground vs bedroom vs tree). */
const VENUE_PATTERNS: [RegExp, string][] = [
  [/\b(?:in (?:her|his|their) )?(?:yard|backyard)\b/i, "yard"],
  [/\b(?:tent|campground|campsite|camp site)\b/i, "campground"],
  [/\b(?:bedroom|in (?:her|his|their) (?:home|house|cabin)|inside (?:a |the )?(?:home|house|cabin|bedroom))\b/i, "home"],
  [/\bup (?:a |the )?tree\b/i, "tree"],
  [/\bresort\b/i, "resort"],
];

export function extractVenues(text: string): string[] {
  const found: string[] = [];
  for (const [re, key] of VENUE_PATTERNS) {
    if (re.test(text) && !found.includes(key)) found.push(key);
  }
  return found;
}

export const VENUE_CONFLICTS: [string, string][] = [
  ["yard", "campground"],
  ["home", "campground"],
  ["home", "tree"],
  ["yard", "tree"],
  ["resort", "home"],
  ["resort", "campground"],
  ["resort", "yard"],
];

export function venuesConflict(a: string[], b: string[]): boolean {
  for (const [x, y] of VENUE_CONFLICTS) {
    if ((a.includes(x) && b.includes(y)) || (a.includes(y) && b.includes(x))) return true;
  }
  return false;
}

/**
 * Specific place keys used as matching anchors. Nearby aliases (park vs gateway
 * town) share a placeGroup; Durango vs South Fork do not.
 */
const PLACE_ALIASES: [RegExp, string][] = [
  [/\bcinnabar(?:\s+basin)?\b/i, "cinnabar"],
  [/\bgardiner\b/i, "gardiner"],
  [/\bwest yellowstone\b/i, "west yellowstone"],
  [/(?<!\bwest )yellowstone\b/i, "yellowstone"],
  [/\bpark county\b/i, "park county"],
  [/\bbozeman\b/i, "bozeman"],
  [/\bmissoula\b/i, "missoula"],
  [/\bkalispell\b/i, "kalispell"],
  [/\blivingston\b/i, "livingston"],
  [/\bovando\b/i, "ovando"],
  [/\bbig sky\b/i, "big sky"],
  [/\bglacier(?:\s+national(?:\s+park)?|\s+np)?\b/i, "glacier"],
  [/\bhighline(?:\s+trail)?\b/i, "highline"],
  [/\bwest glacier\b/i, "west glacier"],
  [/\bcolumbia falls\b/i, "columbia falls"],
  [/\bwhitefish\b/i, "whitefish"],
  [/\bdurango\b/i, "durango"],
  [/\bsouth fork\b/i, "south fork"],
  [/\bestes park\b/i, "estes park"],
  [/\brocky mountain(?:\s+national(?:\s+park)?|\s+np)?\b/i, "rocky mountain"],
  [/\bsteamboat springs\b/i, "steamboat springs"],
  [/\btelluride\b/i, "telluride"],
  [/\banchorage\b/i, "anchorage"],
  [/\bfairbanks\b/i, "fairbanks"],
  [/\bhomer\b/i, "homer"],
  [/\baspen\b/i, "aspen"],
  [/\bmammoth\b/i, "mammoth"],
  [/\bnorth bend\b/i, "north bend"],
  [/\bindex\b/i, "index"],
  [/\bwinter park\b/i, "winter park"],
  [/\blake forest\b/i, "lake forest"],
  [/\bauburn\b/i, "auburn"],
  [/\boaxaca\b/i, "oaxaca"],
  [/\bboulder\b/i, "boulder"],
  [/\bdenali\b/i, "denali"],
  [/\bkatmai\b/i, "katmai"],
  [/\bbella coola\b|\bnuxalk\b/i, "bella coola"],
  [/\bhay river\b/i, "hay river"],
  [/\btulita\b/i, "tulita"],
  [/\bmayo\b/i, "mayo"],
  [/\bwhitehorse\b/i, "whitehorse"],
  [/\byellowknife\b/i, "yellowknife"],
  [/\bbeluga\b/i, "beluga"],
  [/\bwilliston\b/i, "williston"],
  [/\bvermont\b/i, "vermont"],
  [/\bfort frances\b/i, "fort frances"],
  [/\bladysmith\b/i, "ladysmith"],
  [/\bsquamish\b/i, "squamish"],
  [/\bwhistler\b/i, "whistler"],
  [/\bbanff\b/i, "banff"],
  [/\bjasper\b/i, "jasper"],
  [/\bcanmore\b/i, "canmore"],
  [/\bmaple ridge\b/i, "maple ridge"],
];

/** Park / basin / gateway towns that describe the same attack area. Distinct towns stay distinct. */
export const PLACE_GROUPS: string[][] = [
  ["gardiner", "cinnabar", "park county", "yellowstone"],
  ["glacier", "west glacier", "highline"],
  ["estes park", "rocky mountain"],
  ["bella coola", "nuxalk"],
];

const PLACE_SKIP = new Set([
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december", "utah", "hospital",
  "university", "college", "family", "update", "officials", "montana",
  "alaska", "colorado", "wyoming", "idaho", "california",
]);

export function extractSpecificPlaces(text: string, city?: string | null): string[] {
  const found = new Set<string>();
  for (const [re, key] of PLACE_ALIASES) {
    if (re.test(text)) found.add(key);
  }
  const near = text.matchAll(
    /\b(?:near|outside|in|at)\s+([A-Z][A-Za-z]+(?:[ \t]+[A-Z][A-Za-z]+)?)/g,
  );
  for (const m of near) {
    const n = m[1].toLowerCase();
    if (n.length > 2 && !PLACE_SKIP.has(n) && !/utah|hospital|university/.test(n)) {
      found.add(n);
    }
  }
  const comma = text.matchAll(/\b([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?),\s*[A-Z]{2}\b/g);
  for (const m of comma) {
    const n = m[1].toLowerCase();
    if (n.length > 2 && !PLACE_SKIP.has(n)) found.add(n);
  }
  if (city && city.trim().length > 2) {
    const n = city.trim().toLowerCase();
    if (!PLACE_SKIP.has(n) && !/utah|hospital/.test(n)) found.add(n);
  }
  return [...found];
}

export function placeGroupOf(places: string[]): string | null {
  for (const group of PLACE_GROUPS) {
    if (places.some((p) => group.includes(p))) return group[0];
  }
  return places[0] ?? null;
}

export function placesCompatible(
  a: string[],
  b: string[],
): { ok: boolean; reason: string; shared: string[] } {
  const shared = a.filter((p) => b.includes(p));
  if (shared.length) return { ok: true, reason: "shared-place", shared };
  for (const group of PLACE_GROUPS) {
    const set = new Set(group);
    if (a.some((p) => set.has(p)) && b.some((p) => set.has(p))) {
      return { ok: true, reason: "nearby-place", shared: group };
    }
  }
  if (a.length && b.length) {
    return { ok: false, reason: "conflicting-place", shared: [] };
  }
  return { ok: false, reason: "no-specific-place", shared: [] };
}

/** Rare phrases that identify a specific wire, not a weak descriptor. */
const RARE_PHRASES: [RegExp, string][] = [
  [/face (?:was )?torn off|nearly had (?:his |her )?face torn/i, "face-torn-off"],
  [/cinnabar basin/i, "cinnabar-basin"],
  [/mother and daughter|mom and daughter/i, "mother-daughter"],
  [/sled[- ]dogs?(?: team)?|dog sled|dog team|musher/i, "sled-dog-team"],
  [/photograph(?:ing|ed)? moose calves|moose calves|photos of (?:the )?calves|taking pictures of calves/i, "moose-calves-photo"],
  [/optic nerve/i, "optic-nerve"],
  [/fell (?:about |almost |nearly )?100 feet|100-foot fall|fell 100 feet/i, "fell-100-feet"],
  [/brown bear.{0,40}moose hunter|moose hunter.{0,40}brown bear/i, "moose-hunter-brown-bear"],
];

export function sharedRarePhrase(aText: string, bText: string): string | null {
  for (const [re, key] of RARE_PHRASES) {
    if (re.test(aText) && re.test(bText)) return key;
  }
  return null;
}

const DESCRIPTOR_CONFLICTS: [string, string][] = [
  ["child", "hunter"],
  ["hiker", "hunter"],
  ["cyclist", "hunter"],
  ["skier", "hunter"],
];

export function schoolGroupText(text: string): boolean {
  return /\b(school|elementary|pupils?|students? and teachers?|class of|classroom)\b/i.test(text);
}

export function motherDaughterText(text: string): boolean {
  return /\b(mother and daughter|mom and daughter)\b/i.test(text);
}

export function descriptorsCompatible(a: VictimSignals, b: VictimSignals, aText = "", bText = ""): boolean {
  for (const [x, y] of DESCRIPTOR_CONFLICTS) {
    if ((a.descriptors.includes(x) && b.descriptors.includes(y)) || (a.descriptors.includes(y) && b.descriptors.includes(x))) {
      return false;
    }
  }
  if (aText && bText) {
    if (schoolGroupText(aText) && motherDaughterText(bText) && !schoolGroupText(bText)) return false;
    if (schoolGroupText(bText) && motherDaughterText(aText) && !schoolGroupText(aText)) return false;
  }
  return true;
}
