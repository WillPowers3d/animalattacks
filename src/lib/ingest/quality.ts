/**
 * Shared incident-quality rules used by heuristic parse, LLM enrichment,
 * event-level matching, and the one-time duplicate merge script.
 */
import type { Country, SeedIncident, Severity } from "../types";
import { CA_PROVINCE_NAMES, US_STATE_NAMES } from "../publications/states";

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
];

const TREATMENT_RE =
  /\b(treated|treating|treatment|hospitalized|hospitalised|hospital|medical center|trauma center|icu|airlifted|flown|transferred|recovering at|admitted|doctors? at|university of utah|primary children['’]?s?)\b/i;
const ORIGIN_RE = /\b(from|native of|lives in|hometown|resident of)\b/i;
const ATTACK_RE =
  /\b(near|outside|in|at|attack(?:ed|s)?|mauled|mauling|hunting|while|county|basin|trail|forest|park|campground)\b/i;

const HUMAN_DEATH_RE =
  /\b(killed|dead|dies|died|dying|fatal|fatally|fatality|fatalities|death|deaths|succumbed|pronounced dead|body was found|found dead)\b/i;
const ANIMAL_KILLED_RE =
  /\b((?:the\s+)?(?:bear|grizzly|cougar|lion|moose|elk|animal)\s+(?:was\s+)?killed|killed\s+(?:the\s+)?(?:bear|grizzly|cougar|lion|moose|elk|animal)|(?:bear|grizzly|cougar)\s+killed\s+after)\b/gi;

const SURVIVED_RE =
  /\b(survived|survives|surviving|survivor|recovering|recovered|stable|hospitalized|hospitalised|in critical condition|in serious condition|in stable condition|listed as critical|hopeful.{0,40}vision)\b/i;
const NONFATAL_INJURY_RE = /\b(maul(?:ed|ing|s)?|injur(?:ed|y|ies)|wounded|wound)\b/i;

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

export function textReportsHumanDeath(text: string): boolean {
  const cleaned = text.replace(ANIMAL_KILLED_RE, " ");
  return HUMAN_DEATH_RE.test(cleaned);
}

export function applySeveritySanity(severity: Severity, text: string): Severity {
  if (textReportsHumanDeath(text)) {
    return severity === "property" ? "property" : "fatal";
  }
  if (severity === "property") return "property";
  if (SURVIVED_RE.test(text) || NONFATAL_INJURY_RE.test(text)) return "injury";
  return severity;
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
      /\b(?:family of|parents of)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/,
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

export function extractIncidentDate(
  text: string,
  publishRaw?: string | Date | null,
): IncidentDateGuess {
  const published = parseIsoDay(publishRaw);
  const publishedAt = published ? isoDay(published) : null;

  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    if (!Number.isNaN(d.getTime())) {
      return {
        occurredAt: isoDay(d),
        dateDisplay: isoDay(d),
        dateEstimated: false,
        publishedAt,
      };
    }
  }

  const monthDay = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?/i,
  );
  if (monthDay) {
    const month = MONTHS[monthDay[1].toLowerCase().replace(".", "")];
    const day = Number(monthDay[2]);
    const year = monthDay[3]
      ? Number(monthDay[3])
      : published
        ? published.getUTCFullYear()
        : new Date().getUTCFullYear();
    if (month != null && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month, day));
      if (!Number.isNaN(d.getTime())) {
        return {
          occurredAt: isoDay(d),
          dateDisplay: isoDay(d),
          dateEstimated: false,
          publishedAt,
        };
      }
    }
  }

  const dayMonth = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\.?,?\s*(20\d{2}))?/i,
  );
  if (dayMonth) {
    const day = Number(dayMonth[1]);
    const month = MONTHS[dayMonth[2].toLowerCase().replace(".", "")];
    const year = dayMonth[3]
      ? Number(dayMonth[3])
      : published
        ? published.getUTCFullYear()
        : new Date().getUTCFullYear();
    if (month != null && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month, day));
      if (!Number.isNaN(d.getTime())) {
        return {
          occurredAt: isoDay(d),
          dateDisplay: isoDay(d),
          dateEstimated: false,
          publishedAt,
        };
      }
    }
  }

  const weekday = text.match(
    /\b(?:on\s+|last\s+)?(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/i,
  );
  if (weekday && published) {
    const wd = WEEKDAYS[weekday[1].toLowerCase()];
    if (wd != null) {
      const d = lastWeekdayOnOrBefore(published, wd);
      return {
        occurredAt: isoDay(d),
        dateDisplay: isoDay(d),
        dateEstimated: false,
        publishedAt,
      };
    }
  }

  if (publishedAt) {
    return {
      occurredAt: publishedAt,
      dateDisplay: publishedAt,
      dateEstimated: true,
      publishedAt,
    };
  }
  return { occurredAt: null, dateDisplay: "Date unknown", dateEstimated: false, publishedAt: null };
}

export function qualityText(inc: Pick<SeedIncident, "title" | "summary">): string {
  return `${inc.title}\n${inc.summary ?? ""}`;
}

/** Apply severity / attack-state / incident-date rules onto a parsed incident. */
export function finalizeIncidentQuality(inc: SeedIncident): SeedIncident {
  const text = qualityText(inc);
  const victim = extractVictimSignals(text, { name: inc.victimName, age: inc.victimAge });
  const loc = inferAttackLocation(text, {
    city: inc.city,
    stateProvince: inc.stateProvince,
    country: inc.country,
  });
  const dates = extractIncidentDate(text, inc.publishedAt ?? inc.occurredAt);
  const publishedAt = inc.publishedAt ?? dates.publishedAt;
  const explicitIncident = !dates.dateEstimated && dates.occurredAt;
  const occurredAt = explicitIncident ? dates.occurredAt : inc.occurredAt && !inc.dateEstimated ? inc.occurredAt : dates.occurredAt;
  const dateEstimated = explicitIncident ? false : occurredAt != null && (inc.dateEstimated || dates.dateEstimated);
  const severity = applySeveritySanity(inc.severity, text);

  const treatmentCity = Boolean(inc.city && /utah|hospital|salt lake/i.test(inc.city));
  return {
    ...inc,
    city: !treatmentCity && inc.city ? inc.city : loc.city ?? inc.city ?? null,
    stateProvince: loc.stateProvince ?? inc.stateProvince ?? null,
    country: loc.country || inc.country,
    occurredAt: occurredAt ?? null,
    publishedAt: publishedAt ?? null,
    dateEstimated: Boolean(dateEstimated),
    datePrecision: occurredAt ? (dateEstimated ? "unknown" : inc.datePrecision === "month" || inc.datePrecision === "year" ? inc.datePrecision : "exact") : "unknown",
    dateDisplay: dates.dateDisplay ?? inc.dateDisplay ?? occurredAt ?? "Date unknown",
    severity,
    victimName: victim.name,
    victimAge: victim.age,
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
};

export function preferIncidentFields(keep: QualityFields, other: QualityFields): QualityFields {
  const keepText = `${keep.title}\n${keep.summary}`;
  const otherText = `${other.title}\n${other.summary}`;
  const mergedText = `${keepText}\n${otherText}`;
  const severity = applySeveritySanity(
    (keep.severity === "fatal" || other.severity === "fatal" ? "fatal" : keep.severity) as Severity,
    mergedText,
  );
  const loc = inferAttackLocation(mergedText, {
    city: keep.city ?? other.city,
    stateProvince: keep.stateProvince ?? other.stateProvince,
    country: (keep.country || other.country || "US") as Country,
  });
  const keepDate = extractIncidentDate(keepText, keep.publishedAt ?? keep.occurredAt);
  const otherDate = extractIncidentDate(otherText, other.publishedAt ?? other.occurredAt);
  const keepExplicit = keepDate.occurredAt && !keepDate.dateEstimated;
  const otherExplicit = otherDate.occurredAt && !otherDate.dateEstimated;
  let occurredAt = keep.occurredAt;
  let dateEstimated = keep.dateEstimated;
  let dateDisplay = keep.dateDisplay;
  let datePrecision = keep.datePrecision;
  if (otherExplicit && !keepExplicit) {
    occurredAt = otherDate.occurredAt;
    dateEstimated = false;
    dateDisplay = otherDate.dateDisplay;
    datePrecision = "exact";
  } else if (keepExplicit) {
    occurredAt = keepDate.occurredAt;
    dateEstimated = false;
    dateDisplay = keepDate.dateDisplay;
    datePrecision = "exact";
  } else if (!keep.occurredAt && other.occurredAt) {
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
  const summary = keep.summary.length >= other.summary.length ? keep.summary : other.summary;
  const title = keep.title.length >= other.title.length ? keep.title : other.title;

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
    subspecies: keep.subspecies ?? other.subspecies ?? null,
  };
}
