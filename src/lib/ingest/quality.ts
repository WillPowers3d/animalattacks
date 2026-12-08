/**
 * Shared incident-quality rules used by heuristic parse, LLM enrichment,
 * event-level matching, and the one-time duplicate merge script.
 */
import type { Country, SeedIncident, Severity, Species } from "../types";
import { CA_PROVINCE_NAMES, US_STATE_NAMES } from "../publications/states";
import { classifyTopic } from "./topic";

export type VictimSignals = {
  name: string | null;
  lastName: string | null;
  age: number | null;
  descriptors: string[];
};

export type AttackLocation = {
  city: string | null;
  stateProvince: string | null;
  country: Country;
};

export type IncidentDateGuess = {
  occurredAt: string | null;
  dateDisplay: string | null;
  dateEstimated: boolean;
  publishedAt: string | null;
};

const MONTHS: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sept: 8,
  sep: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const NAME_BLOCKLIST = new Set([
  "united states",
  "national park",
  "new york",
  "los angeles",
  "salt lake",
  "salt lake city",
  "university of",
  "park county",
  "emergency call",
  "college student",
  "family shares",
  "game warden",
  "fish wildlife",
  "yellowstone national",
  "grand teton",
  "williston",
  "vermont family",
  "flathead beacon",
  "outside magazine",
  "daily beast",
  "university of utah",
]);

const DESCRIPTOR_PATTERNS: [RegExp, string][] = [
  [/\bcollege students?\b|\buniversity students?\b/i, "student"],
  [/\bstudents?\b/i, "student"],
  [/\bhunter|\bhunting\b|\belk hunt/i, "hunter"],
  [/\bhiker|\bhiking\b|\bbackpacker/i, "hiker"],
  [/\bteen(?:ager|age)?s?\b/i, "teen"],
  [/\bjogger|\brunners?\b/i, "runner"],
  [/\bcyclist|\bbicycl/i, "cyclist"],
  [/\bskier|\bskiing\b/i, "skier"],
  [/\bchild|\bchildren|\bgirl|\bboy|\btoddler|\binfant|\bbaby\b/i, "child"],
  [/\bphotographer|filmmaker|wildlife filmmaker/i, "filmmaker"],
  [/\bmusher|sled[- ]dog/i, "musher"],
];

const TREATMENT_RE =
  /\b(treated|treating|treatment|hospitalized|hospitalised|hospital|medical center|trauma center|icu|airlifted|flown|transferred|recovering at|admitted|doctors? at|university of utah|primary children['’]?s?)\b/i;
const ORIGIN_RE = /\b(from|native of|lives in|hometown|resident of)\b/i;
const ATTACK_RE =
  /\b(near|outside|in|at|attack(?:ed|s)?|mauled|mauling|hunting|while|county|basin|trail|forest|park|campground)\b/i;

const HUMAN_DEATH_RE =
  /(?<!non-)(?<!non\s)\b(killed|dead|dies|died|dying|fatal|fatally|fatality|fatalities|death|deaths|succumbed|pronounced dead|body was found|found dead)\b/i;
const ANIMAL_KILLED_RE =
  /\b((?:the\s+)?(?:bear|grizzly|cougar|lion|moose|elk|animal)\s+(?:was\s+)?killed|killed\s+(?:the\s+)?(?:bear|grizzly|cougar|lion|moose|elk|animal)|(?:bear|grizzly|cougar|bears)\s+killed\s+after)\b/gi;
const PET_DEATH_RE =
  /\b(?:(?:dog|puppy|pet|canine|cat|horse|livestock|calf|calves)\s+(?:was\s+)?(?:killed|dead|dies|died)|(?:killed|dead|dies|died|kills|killing)\s+(?:a\s+|the\s+|his\s+|her\s+)?(?:dog|puppy|pet|canine|cat|horse|calf))\b/gi;

const SURVIVED_RE =
  /\b(survived|survives|surviving|survivor|recovering|recovered|stable|hospitalized|hospitalised|in critical condition|in serious condition|in stable condition|listed as critical|hopeful.{0,40}vision|not (?:a )?fatal|non-fatal|nonfatal)\b/i;
const NONFATAL_INJURY_RE = /\b(maul(?:ed|ing|s)?|injur(?:ed|es|y|ies|ing)|wounded|wound|hospitalized|hospitalised|stomped|gored|trampled)\b/i;
const CLOSE_CALL_RE =
  /\b(close call|near[- ]miss|fended off|fought off|chased .{0,20}up (?:a |the )?tree|not seriously hurt)\b/i;

const TALLY_TIPS_PROFILE_RE =
  /\b(fight back with everything(?: you['’]?ve got)?|what (?:experts say|to do if|you should do)|survival tips|safety tips|by the numbers|attacks? this year|tally of|annual (?:tally|total)|a trail[- ]runner|profile:|how to (?:survive|stay safe))\b/i;

const HUNTED_ANIMAL_RE = /\b(moose|elk)\s+(hunter|hunters|hunting|hunt)\b/gi;

const SPECIES_AGENT: { species: Species; re: RegExp }[] = [
  { species: "bear", re: /\b(grizzly|brown bear|black bear|polar bear|bears?)\b/i },
  { species: "mountain_lion", re: /\b(mountain lions?|cougars?|pumas?)\b/i },
  { species: "moose", re: /\bmoose\b/i },
  { species: "elk", re: /\belk\b/i },
];

const YEAR_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const REGION_ENTRIES: { abbr: string; name: string; country: Country; re: RegExp }[] = [
  ...Object.entries(US_STATE_NAMES)
    .filter(([abbr]) => abbr.length === 2 && abbr !== "PR" && abbr !== "GU" && abbr !== "VI" && abbr !== "AS" && abbr !== "MP")
    .map(([abbr, name]) => ({
      abbr,
      name,
      country: "US" as const,
      re: new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"),
    })),
  ...Object.entries(CA_PROVINCE_NAMES).map(([abbr, name]) => ({
    abbr,
    name,
    country: "CA" as const,
    re: new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"),
  })),
  { abbr: "BC", name: "B.C.", country: "CA", re: /\bB\.C\.\b/ },
  { abbr: "YT", name: "Yukon", country: "CA", re: /\bYukon\b/i },
  { abbr: "NT", name: "N.W.T.", country: "CA", re: /\bN\.W\.T\.|\bNWT\b/i },
];

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseIsoDay(value?: string | Date | null): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  const s = String(value).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function lastWeekdayOnOrBefore(publish: Date, weekday: number): Date {
  const d = new Date(Date.UTC(publish.getUTCFullYear(), publish.getUTCMonth(), publish.getUTCDate()));
  const diff = (d.getUTCDay() - weekday + 7) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return d;
}

function contextScore(text: string, index: number): number {
  const start = Math.max(0, index - 48);
  const window = text.slice(start, Math.min(text.length, index + 24));
  if (TREATMENT_RE.test(window)) return -3;
  if (ORIGIN_RE.test(window)) return -1;
  if (ATTACK_RE.test(window)) return 4;
  return 1;
}

function stripNonEventDeathContext(text: string): string {
  return text
    .replace(ANIMAL_KILLED_RE, " ")
    .replace(PET_DEATH_RE, " ")
    .replace(/\blast\s+(?:fatal|deadly|death).{0,24}(?:19|20)\d{2}\b/gi, " ")
    .replace(/\bsince\s+(?:19|20)\d{2}\b/gi, " ");
}

export function isTallyTipsOrProfile(text: string): boolean {
  return TALLY_TIPS_PROFILE_RE.test(text);
}

/** True when the text says a person died in THIS event (not a tally, tip, or "since 1998"). */
export function textReportsHumanDeath(text: string): boolean {
  if (isTallyTipsOrProfile(text) && !/\b(man|woman|hiker|hunter|girl|boy|child|person|teen|student|photographer)\b.{0,40}\b(killed|dies|died|dead|fatally)\b|\b(killed|dies|died|dead|fatally)\b.{0,40}\b(man|woman|hiker|hunter|girl|boy|child|person|teen|student|photographer)\b/i.test(text)) {
    return false;
  }
  const cleaned = stripNonEventDeathContext(text);
  if (!HUMAN_DEATH_RE.test(cleaned)) return false;
  if (PET_DEATH_RE.test(text) && !/\b(man|woman|hunter|hiker|teen|student|girl|boy|child|person|people|cyclist|photographer|walker|fisherman)\b/i.test(text)) {
    return false;
  }
  return true;
}

export function textReportsSurvival(text: string): boolean {
  return SURVIVED_RE.test(text);
}

export function applySeveritySanity(severity: Severity, text: string): Severity {
  if (textReportsHumanDeath(text)) {
    return severity === "property" ? "property" : "fatal";
  }
  if (textReportsSurvival(text)) {
    if (severity === "property") return "property";
    if (NONFATAL_INJURY_RE.test(text) || textReportsSurvival(text)) return "injury";
    return "near_miss";
  }
  if (severity === "property") return "property";
  if (SURVIVED_RE.test(text) || NONFATAL_INJURY_RE.test(text)) return "injury";
  return severity;
}

/**
 * Fatal only if some source reports a human death in THIS event.
 * Hospitalized / survived does not veto an explicit this-event death.
 * Tally, tips, and profile copy cannot be fatal.
 */
export function deriveSeverityFromTexts(texts: string[], fallback?: Severity | null): Severity {
  const blob = texts.filter(Boolean).join("\n");
  if (!blob.trim()) return fallback && fallback !== "fatal" ? fallback : "near_miss";
  if (isTallyTipsOrProfile(blob) && !textReportsHumanDeath(blob)) {
    if (NONFATAL_INJURY_RE.test(blob)) return "injury";
    if (CLOSE_CALL_RE.test(blob)) return "near_miss";
    return fallback && fallback !== "fatal" ? fallback : "near_miss";
  }
  if (textReportsHumanDeath(blob) || texts.some((t) => textReportsHumanDeath(t))) {
    return "fatal";
  }
  if (NONFATAL_INJURY_RE.test(blob) || textReportsSurvival(blob)) return "injury";
  if (CLOSE_CALL_RE.test(blob)) return "near_miss";
  if (fallback && fallback !== "fatal") return fallback;
  return "near_miss";
}

/** Attacking animal, not the animal being hunted ("moose hunter" + grizzly → bear). */
export function deriveSpecies(text: string, fallback?: string | null): Species | null {
  const cleaned = text.replace(HUNTED_ANIMAL_RE, " hunter ");
  const by = cleaned.match(
    /\b(?:mauled|attacked|gored|trampled|bitten|chased|killed|charged)\s+by\s+(?:a\s+|an\s+)?(grizzly|brown bear|black bear|polar bear|bear|moose|elk|mountain lion|cougar|puma)\b/i,
  );
  const agent = cleaned.match(
    /\b(grizzly|brown bear|black bear|polar bear|bear|moose|elk|mountain lion|cougar|puma)\s+(?:attack|maul|gore|trample|charge|chase|kill)/i,
  );
  const token = (by?.[1] ?? agent?.[1] ?? "").toLowerCase();
  if (token) {
    if (/grizzly|bear/.test(token)) return "bear";
    if (/cougar|puma|mountain lion/.test(token)) return "mountain_lion";
    if (token === "moose") return "moose";
    if (token === "elk") return "elk";
  }
  for (const pat of SPECIES_AGENT) {
    if (pat.re.test(cleaned)) return pat.species;
  }
  if (fallback === "bear" || fallback === "moose" || fallback === "elk" || fallback === "mountain_lion" || fallback === "other") {
    return fallback;
  }
  return null;
}

export function deriveSubspecies(text: string, species: Species | null): string | null {
  if (species === "bear") {
    if (/grizzly|brown bear/i.test(text)) return "grizzly";
    if (/black bear/i.test(text)) return "black";
    if (/polar/i.test(text)) return "polar";
  }
  if (species === "mountain_lion" && /cougar|mountain lion/i.test(text)) return "cougar";
  return null;
}

export function extractVictimSignals(
  text: string,
  given?: { name?: string | null; age?: number | null },
): VictimSignals {
  const descriptors: string[] = [];
  for (const [re, key] of DESCRIPTOR_PATTERNS) {
    if (re.test(text) && !descriptors.includes(key)) descriptors.push(key);
  }

  let age = typeof given?.age === "number" && Number.isFinite(given.age) ? given.age : null;
  if (age == null) {
    const yearOld = text.match(/\b(\d{1,2})-year-old\b/i);
    const commaAge = text.match(
      /\b(?:student|teen(?:ager)?|man|woman|hunter|hiker|boy|girl),\s*(\d{1,2})\b/i,
    );
    const parsed = Number(yearOld?.[1] ?? commaAge?.[1] ?? "");
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 110) age = parsed;
  }

  let name: string | null = given?.name?.trim() || null;
  if (name) {
    name = name.replace(/\s+/g, " ").trim();
  } else {
    const patterns = [
      /\b\d{1,2}-year-old\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/,
      /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+),\s*\d{1,2}\b/,
      /\b(?:student|hunter|hiker|teen(?:ager)?)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/,
      /\b(?:[Ff]amily|[Pp]arents) of\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/,
      /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\s+(?:survived|survives)\b/,
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (!m?.[1]) continue;
      const candidate = m[1].trim();
      if (NAME_BLOCKLIST.has(candidate.toLowerCase())) continue;
      if (candidate.split(" ").length < 2) continue;
      name = candidate;
      break;
    }
  }

  const lastName = name ? (name.toLowerCase().split(" ").at(-1) ?? null) : null;
  return {
    name: name ? name.toLowerCase() : null,
    lastName,
    age,
    descriptors,
  };
}

export function distinctiveNameMatch(a: VictimSignals, b: VictimSignals): boolean {
  if (a.name && b.name && a.name === b.name) return true;
  const la = a.lastName;
  const lb = b.lastName;
  if (!la || !lb || la !== lb) return false;
  if (la.length >= 6) return true;
  const fa = a.name?.split(" ")[0];
  const fb = b.name?.split(" ")[0];
  return Boolean(fa && fb && fa === fb);
}

export type AgeCompat = "exact" | "band" | false;

export function agesCompatible(a: VictimSignals, b: VictimSignals): AgeCompat {
  if (a.age != null && b.age != null) return a.age === b.age ? "exact" : false;
  const teen = (v: VictimSignals) => v.descriptors.includes("teen");
  const student = (v: VictimSignals) => v.descriptors.includes("student");
  if (a.age != null && teen(b) && a.age >= 13 && a.age <= 19) return "band";
  if (b.age != null && teen(a) && b.age >= 13 && b.age <= 19) return "band";
  if (a.age != null && student(b) && a.age >= 17 && a.age <= 25) return "band";
  if (b.age != null && student(a) && b.age >= 17 && b.age <= 25) return "band";
  if (teen(a) && teen(b)) return "band";
  if (teen(a) && student(b)) return "band";
  if (student(a) && teen(b)) return "band";
  if (student(a) && student(b) && (a.age != null || b.age != null)) return "band";
  return false;
}

export function sharedDescriptors(a: VictimSignals, b: VictimSignals): string[] {
  return a.descriptors.filter((d) => b.descriptors.includes(d));
}

export function inferAttackLocation(text: string, fallback?: Partial<AttackLocation>): AttackLocation {
  let best: { abbr: string; country: Country; score: number; index: number } | null = null;
  for (const region of REGION_ENTRIES) {
    const re = new RegExp(region.re.source, region.re.flags.includes("g") ? region.re.flags : `${region.re.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const score = contextScore(text, m.index);
      if (!best || score > best.score || (score === best.score && m.index < best.index)) {
        best = { abbr: region.abbr, country: region.country, score, index: m.index };
      }
    }
  }

  const commaState = text.match(/\b([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?),\s*([A-Z]{2})\b/);
  if (commaState) {
    const abbr = commaState[2];
    const us = US_STATE_NAMES[abbr];
    const ca = CA_PROVINCE_NAMES[abbr];
    if (us || ca) {
      const idx = commaState.index ?? 0;
      const score = contextScore(text, idx) + 1;
      if (!best || score > best.score) {
        best = { abbr, country: us ? "US" : "CA", score, index: idx };
      }
    }
  }

  if (/\bPark County\b/i.test(text) && /\b(Montana|Gardiner|Yellowstone|Cinnabar)\b/i.test(text)) {
    if (!best || best.score < 5) {
      best = { abbr: "MT", country: "US", score: 5, index: 0 };
    }
  }
  if (
    /\bFlorida (?:man|woman|hiker|resident|teen)\b/i.test(text) &&
    /\b(Glacier|Montana|Highline|West Glacier)\b/i.test(text)
  ) {
    if (!best || best.abbr === "FL" || best.score < 6) {
      best = { abbr: "MT", country: "US", score: 6, index: 0 };
    }
  }

  let stateProvince: string | null = null;
  let country: Country = fallback?.country ?? "US";
  if (best && best.score > 0) {
    stateProvince = best.abbr;
    country = best.country;
  } else if (fallback?.stateProvince) {
    stateProvince = fallback.stateProvince;
  }

  const cityMatch = text.match(
    /\b(?:near|outside|in|at)\s+([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)/,
  );
  const MONTH_NAMES = new Set(Object.keys(MONTHS).map((k) => k[0].toUpperCase() + k.slice(1)));
  let city = cityMatch?.[1] ?? fallback?.city ?? null;
  if (city && (MONTH_NAMES.has(city) || /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/i.test(city))) {
    city = fallback?.city ?? null;
  }
  if (city && /utah|hospital|university/i.test(city)) city = fallback?.city ?? null;
  if (/\bGardiner\b/i.test(text) && /\b(Montana|Yellowstone|Cinnabar|Park County|MT)\b/i.test(text)) {
    city = "Gardiner";
    if (!stateProvince || stateProvince === "WY" || stateProvince === "UT") stateProvince = "MT";
    country = "US";
  }
  if (/\bCinnabar\b/i.test(text)) {
    city = city && city.toLowerCase() !== "yellowstone" ? city : "Gardiner";
    if (!stateProvince || stateProvince === "WY" || stateProvince === "UT") stateProvince = "MT";
    country = "US";
  }

  if (/\bMexico\b|\bMéxico\b/i.test(text) && !stateProvince) {
    country = "MX";
  } else if (/\bCanada\b/i.test(text) && country === "US" && !stateProvince) {
    country = "CA";
  }

  return { city, stateProvince, country };
}

/** Drop "since 1998" / statistics / "first in decades" so they cannot become the event date. */
export function stripHistoricalDatePhrases(text: string): string {
  return text
    .replace(/\bfirst\s+(?:\w+\s+){0,8}(?:fatal|death|deadly).{0,24}\bsince\s+(?:19|20)\d{2}\b/gi, "first fatal")
    .replace(/\blast\s+(?:fatal|deadly|death).{0,24}(?:in|was|since)\s+(?:19|20)\d{2}\b/gi, " ")
    .replace(/\bsince\s+(?:19|20)\d{2}\b/gi, " ")
    .replace(/\b(?:the\s+)?(?:first|last)\s+in\s+decades\b/gi, " ")
    .replace(/\bin\s+decades\b/gi, " ")
    .replace(/\b(?:19|20)\d{2}\s+statistics\b/gi, " ")
    .replace(/\bcompared to\s+(?:19|20)\d{2}\b/gi, " ")
    .replace(/\bbetween\s+(?:19|20)\d{2}\s+and\s+(?:19|20)\d{2}\b/gi, " ");
}

export function isPlaceholderJan1(iso: string | null | undefined): boolean {
  return Boolean(iso && /^(?:19|20)\d{2}-01-01$/.test(iso));
}

function yearsAfterEventYear(text: string, publishYear: number | null): number | null {
  const m = text.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+years?\s+after\b/i,
  );
  if (!m || !publishYear) return null;
  const n = YEAR_WORDS[m[1].toLowerCase()] ?? Number(m[1]);
  if (!Number.isFinite(n) || n < 1 || n > 80) return null;
  return publishYear - n;
}

/** Year the attack happened, ignoring historical "since YYYY" mentions. */
export function eventYearFromText(text: string, publishYear: number | null): number | null {
  const cleaned = stripHistoricalDatePhrases(text);
  const after = yearsAfterEventYear(cleaned, publishYear);
  const iso = cleaned.match(/\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return Number(iso[1]);
  const withMonth = cleaned.match(
    /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s*((?:19|20)\d{2})\b/i,
  );
  if (withMonth) return Number(withMonth[1]);
  const inYear = cleaned.match(
    /\b(?:in|on|during)\s+((?:19|20)\d{2})\b|\b((?:19|20)\d{2})\s+(?:attack|mauling|killing|incident)\b/i,
  );
  if (inYear) return Number(inYear[1] ?? inYear[2]);
  const years = [...cleaned.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => Number(m[1]));
  if (after && (!years.length || years.includes(after))) return after;
  if (years.length === 1) return years[0];
  if (publishYear) {
    const same = years.filter((y) => y === publishYear);
    if (same.length) return publishYear;
  }
  return after;
}

function result(
  occurredAt: string | null,
  dateDisplay: string | null,
  dateEstimated: boolean,
  publishedAt: string | null,
): IncidentDateGuess {
  if (occurredAt && isPlaceholderJan1(occurredAt) && dateDisplay && /^\d{4}$/.test(dateDisplay)) {
    return { occurredAt: null, dateDisplay, dateEstimated: true, publishedAt };
  }
  return { occurredAt, dateDisplay, dateEstimated, publishedAt };
}

export function extractIncidentDate(
  text: string,
  publishRaw?: string | Date | null,
): IncidentDateGuess {
  const published = parseIsoDay(publishRaw);
  const publishedAt = published ? isoDay(published) : null;
  const publishYear = published?.getUTCFullYear() ?? null;
  const cleaned = stripHistoricalDatePhrases(text);
  const eventYear = eventYearFromText(text, publishYear);

  const iso = cleaned.match(/\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    if (!Number.isNaN(d.getTime()) && !isPlaceholderJan1(isoDay(d))) {
      return result(isoDay(d), isoDay(d), false, publishedAt);
    }
  }

  const monthDay = cleaned.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d)(?:,?\s*((?:19|20)\d{2}))?/i,
  );
  if (monthDay) {
    const month = MONTHS[monthDay[1].toLowerCase().replace(".", "")];
    const day = Number(monthDay[2]);
    let year = monthDay[3]
      ? Number(monthDay[3])
      : eventYear && eventYear !== publishYear
        ? eventYear
        : published
          ? published.getUTCFullYear()
          : new Date().getUTCFullYear();
    if (month != null && day >= 1 && day <= 31 && published && !monthDay[3]) {
      const candidate = new Date(Date.UTC(year, month, day));
      if (candidate.getTime() > published.getTime() + 2 * 86_400_000) {
        year -= 1;
      }
    }
    if (month != null && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month, day));
      if (!Number.isNaN(d.getTime())) {
        return result(isoDay(d), isoDay(d), false, publishedAt);
      }
    }
  }

  const dayMonth = cleaned.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?(?!\d)\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\.?,?\s*((?:19|20)\d{2}))?/i,
  );
  if (dayMonth) {
    const day = Number(dayMonth[1]);
    const month = MONTHS[dayMonth[2].toLowerCase().replace(".", "")];
    const year = dayMonth[3]
      ? Number(dayMonth[3])
      : eventYear ?? (published ? published.getUTCFullYear() : new Date().getUTCFullYear());
    if (month != null && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month, day));
      if (!Number.isNaN(d.getTime())) {
        return result(isoDay(d), isoDay(d), false, publishedAt);
      }
    }
  }

  const lastWeek = /\blast week\b/i.test(cleaned);
  if (lastWeek && published) {
    const d = new Date(published);
    d.setUTCDate(d.getUTCDate() - 7);
    return result(isoDay(d), isoDay(d), true, publishedAt);
  }
  const yesterday = /\byesterday\b/i.test(cleaned);
  if (yesterday && published) {
    const d = new Date(published);
    d.setUTCDate(d.getUTCDate() - 1);
    return result(isoDay(d), isoDay(d), true, publishedAt);
  }

  const weekday = cleaned.match(
    /\b(?:on\s+|last\s+)?(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/i,
  );
  if (weekday && published) {
    const wd = WEEKDAYS[weekday[1].toLowerCase()];
    if (wd != null) {
      const d = lastWeekdayOnOrBefore(published, wd);
      return result(isoDay(d), isoDay(d), true, publishedAt);
    }
  }

  if (eventYear) {
    if (published && published.getUTCFullYear() === eventYear) {
      return result(publishedAt, publishedAt, true, publishedAt);
    }
    return result(null, String(eventYear), true, publishedAt);
  }

  if (publishedAt) {
    return result(publishedAt, publishedAt, true, publishedAt);
  }
  return { occurredAt: null, dateDisplay: "Date unknown", dateEstimated: false, publishedAt: null };
}

export function qualityText(inc: Pick<SeedIncident, "title" | "summary">): string {
  return `${inc.title}\n${inc.summary ?? ""}`;
}

/** Apply severity / attack-state / incident-date rules onto a parsed incident. */
export function finalizeIncidentQuality(inc: SeedIncident): SeedIncident {
  const text = qualityText(inc);
  const topic = classifyTopic(inc.title, inc.summary ?? "");
  const victim = extractVictimSignals(text, { name: inc.victimName, age: inc.victimAge });
  const loc = inferAttackLocation(text, {
    city: inc.city,
    stateProvince: inc.stateProvince,
    country: inc.country,
  });
  const dates = extractIncidentDate(text, inc.publishedAt ?? null);
  const publishedAt = inc.publishedAt ?? dates.publishedAt;
  const explicitIncident = Boolean(!dates.dateEstimated && dates.occurredAt && !isPlaceholderJan1(dates.occurredAt));
  const yearOnly = Boolean(dates.dateDisplay && /^\d{4}$/.test(dates.dateDisplay) && dates.dateEstimated);
  const storedDay = inc.occurredAt && !isPlaceholderJan1(inc.occurredAt) ? inc.occurredAt : null;
  const storedYear = storedDay ? String(storedDay).slice(0, 4) : null;
  const occurredAt = explicitIncident
    ? dates.occurredAt
    : yearOnly
      ? dates.occurredAt
      : dates.occurredAt ?? (storedYear && dates.dateDisplay && storedYear !== dates.dateDisplay ? null : storedDay) ?? null;
  const dateEstimated = explicitIncident ? false : Boolean(dates.dateEstimated || yearOnly || (!dates.occurredAt && inc.dateEstimated));
  const severity = deriveSeverityFromTexts([text], inc.severity);
  const species = deriveSpecies(text, inc.species) ?? inc.species;
  const subspecies = inc.subspecies ?? deriveSubspecies(text, species);
  const topicFlag = topic.isIncident ? inc.topicFlag ?? null : `non_incident:${topic.reason}`;

  const treatmentCity = Boolean(inc.city && /utah|hospital|salt lake/i.test(inc.city));
  return {
    ...inc,
    species,
    subspecies,
    city: !treatmentCity && inc.city && !/utah|hospital|salt lake/i.test(inc.city) ? inc.city : loc.city ?? inc.city ?? null,
    stateProvince: loc.stateProvince ?? inc.stateProvince ?? null,
    country: loc.country || inc.country,
    occurredAt: occurredAt ?? null,
    publishedAt: publishedAt ?? null,
    dateEstimated: Boolean(dateEstimated),
    datePrecision: occurredAt
      ? dateEstimated
        ? dates.dateDisplay && /^\d{4}$/.test(dates.dateDisplay)
          ? "year"
          : "unknown"
        : inc.datePrecision === "month" || inc.datePrecision === "year"
          ? inc.datePrecision
          : "exact"
      : "unknown",
    dateDisplay: dates.dateDisplay ?? inc.dateDisplay ?? occurredAt ?? "Date unknown",
    severity,
    victimName: victim.name,
    victimAge: victim.age,
    topicFlag,
  };
}

export type QualityFields = {
  title: string;
  summary: string;
  severity: string;
  city: string | null;
  stateProvince: string | null;
  country: string;
  occurredAt: Date | string | null;
  dateDisplay: string | null;
  datePrecision: string | null;
  dateEstimated: boolean | null;
  publishedAt: Date | string | null;
  subspecies: string | null;
  species?: string | null;
  topicFlag?: string | null;
};

export function preferIncidentFields(keep: QualityFields, other: QualityFields): QualityFields {
  const keepText = `${keep.title}\n${keep.summary}`;
  const otherText = `${other.title}\n${other.summary}`;
  const mergedText = `${keepText}\n${otherText}`;
  const severity = deriveSeverityFromTexts([keepText, otherText]);
  const species = deriveSpecies(mergedText, keep.species ?? other.species);
  const loc = inferAttackLocation(mergedText, {
    city: keep.city ?? other.city,
    stateProvince: keep.stateProvince ?? other.stateProvince,
    country: (keep.country || other.country || "US") as Country,
  });
  const keepDate = extractIncidentDate(keepText, keep.publishedAt);
  const otherDate = extractIncidentDate(otherText, other.publishedAt);
  const mergedDate = extractIncidentDate(mergedText, keep.publishedAt ?? other.publishedAt);
  const keepExplicit = Boolean(keepDate.occurredAt && !keepDate.dateEstimated && !isPlaceholderJan1(keepDate.occurredAt));
  const otherExplicit = Boolean(otherDate.occurredAt && !otherDate.dateEstimated && !isPlaceholderJan1(otherDate.occurredAt));
  const mergedExplicit = Boolean(mergedDate.occurredAt && !mergedDate.dateEstimated && !isPlaceholderJan1(mergedDate.occurredAt));
  let occurredAt = keep.occurredAt;
  let dateEstimated = keep.dateEstimated;
  let dateDisplay = keep.dateDisplay;
  let datePrecision = keep.datePrecision;
  if (mergedExplicit) {
    occurredAt = mergedDate.occurredAt;
    dateEstimated = false;
    dateDisplay = mergedDate.dateDisplay;
    datePrecision = "exact";
  } else if (keepExplicit) {
    occurredAt = keepDate.occurredAt;
    dateEstimated = false;
    dateDisplay = keepDate.dateDisplay;
    datePrecision = "exact";
  } else if (otherExplicit) {
    occurredAt = otherDate.occurredAt;
    dateEstimated = false;
    dateDisplay = otherDate.dateDisplay;
    datePrecision = "exact";
  } else if (mergedDate.dateDisplay && /^\d{4}$/.test(mergedDate.dateDisplay)) {
    occurredAt = null;
    dateEstimated = true;
    dateDisplay = mergedDate.dateDisplay;
    datePrecision = "year";
  } else if (
    !keep.occurredAt &&
    other.occurredAt &&
    !isPlaceholderJan1(other.occurredAt instanceof Date ? isoDay(other.occurredAt) : String(other.occurredAt).slice(0, 10))
  ) {
    occurredAt = other.occurredAt;
    dateEstimated = other.dateEstimated ?? true;
    dateDisplay = other.dateDisplay;
  }
  const publishedAt = [keep.publishedAt, other.publishedAt]
    .map((v) => parseIsoDay(v))
    .filter((d): d is Date => Boolean(d))
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? keep.publishedAt;

  const city =
    (loc.city && loc.city.toLowerCase() !== "yellowstone" ? loc.city : null)
    ?? keep.city
    ?? other.city
    ?? null;
  const title = keep.title;
  const summary = keep.summary;

  const topic = classifyTopic(title, `${summary}\n${other.title}\n${other.summary}`);
  return {
    title,
    summary,
    severity,
    city: city ?? null,
    stateProvince: loc.stateProvince ?? keep.stateProvince ?? other.stateProvince ?? null,
    country: loc.country || keep.country,
    occurredAt: occurredAt ?? null,
    dateDisplay: dateDisplay ?? null,
    datePrecision: datePrecision ?? null,
    dateEstimated: Boolean(dateEstimated),
    publishedAt: publishedAt instanceof Date ? isoDay(publishedAt) : publishedAt ?? null,
    subspecies: keep.subspecies ?? other.subspecies ?? deriveSubspecies(mergedText, species),
    species,
    topicFlag: topic.isIncident ? keep.topicFlag ?? other.topicFlag ?? null : `non_incident:${topic.reason}`,
  };
}
