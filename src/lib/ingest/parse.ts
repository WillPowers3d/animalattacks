import type { NewsItem } from "./news";
import type { SeedIncident, Severity } from "../types";
import { geocodeIncident, offsetCoord } from "../geo";
import { applySeveritySanity, finalizeIncidentQuality, textReportsAnimalKilled } from "./quality";
import { inferSpeciesFromText } from "./sources";

const STATE_RE: [RegExp, string, SeedIncident["country"]][] = [
  [/\bAlaska\b/i, "AK", "US"],
  [/\bMontana\b/i, "MT", "US"],
  [/\bWyoming\b/i, "WY", "US"],
  [/\bIdaho\b/i, "ID", "US"],
  [/\bColorado\b/i, "CO", "US"],
  [/\bCalifornia\b/i, "CA", "US"],
  [/\bWashington\b/i, "WA", "US"],
  [/\bOregon\b/i, "OR", "US"],
  [/\bFlorida\b/i, "FL", "US"],
  [/\bArizona\b/i, "AZ", "US"],
  [/\bNew Mexico\b/i, "NM", "US"],
  [/\bUtah\b/i, "UT", "US"],
  [/\bNevada\b/i, "NV", "US"],
  [/\bTennessee\b/i, "TN", "US"],
  [/\bMaine\b/i, "ME", "US"],
  [/\bMinnesota\b/i, "MN", "US"],
  [/\bWisconsin\b/i, "WI", "US"],
  [/\bMichigan\b/i, "MI", "US"],
  [/\bNew York\b/i, "NY", "US"],
  [/\bBritish Columbia\b/i, "BC", "CA"],
  [/\bAlberta\b/i, "AB", "CA"],
  [/\bManitoba\b/i, "MB", "CA"],
  [/\bOntario\b/i, "ON", "CA"],
  [/\bYukon\b/i, "YT", "CA"],
  [/\bMexico\b/i, "", "MX"],
];

function inferSeverity(text: string): Severity {
  if (textReportsAnimalKilled(text) && !/\b(killed|dead|dies|fatal|fatally).{0,40}\b(hunter|hiker|man|woman|person|people|victim)\b/i.test(text)) {
    const guessed: Severity = /\b(injur|maul|hospital|bitten|wound|survived|not life-threatening)\b/i.test(text)
      ? "injury"
      : "near_miss";
    return applySeveritySanity(guessed, text);
  }
  let guessed: Severity = "near_miss";
  if (/\b(killed|dead|dies|fatal|fatally)\b/i.test(text) && !/\b(survived|survives|recovering)\b/i.test(text)) {
    guessed = "fatal";
  } else if (/\b(injur|maul|gored|trampled|hospital|bitten|wound|survived|survives|survivor|not life-threatening)\b/i.test(text)) {
    guessed = "injury";
  } else if (/\b(home|cabin|property|break-in|livestock|pet)\b/i.test(text)) {
    guessed = "property";
  }
  return applySeveritySanity(guessed, text);
}

function inferFirearm(text: string): Pick<
  SeedIncident,
  "firearmType" | "caliber" | "defenseOutcome" | "combinationDefense"
> {
  const combination = /handgun.{0,20}(rifle|shotgun)|rifle.{0,20}handgun/i.test(text);
  if (/bear spray|pepper spray/i.test(text) && !/pistol|handgun|shot/i.test(text)) {
    return { firearmType: "spray", defenseOutcome: "success", combinationDefense: false };
  }
  if (/handgun|pistol|revolver|sidearm/i.test(text)) {
    return { firearmType: "handgun", defenseOutcome: "success", combinationDefense: combination };
  }
  if (/rifle/i.test(text)) {
    return { firearmType: "rifle", defenseOutcome: "success", combinationDefense: combination };
  }
  if (/shotgun/i.test(text)) {
    return { firearmType: "shotgun", defenseOutcome: "success", combinationDefense: combination };
  }
  return { firearmType: null, combinationDefense: false };
}

function inferLocation(text: string) {
  for (const [re, abbr, country] of STATE_RE) {
    if (re.test(text)) {
      return { stateProvince: abbr || null, country };
    }
  }
  if (/\bCanada\b/i.test(text)) return { stateProvince: null, country: "CA" as const };
  return { stateProvince: null, country: "US" as const };
}

export function heuristicParse(item: NewsItem): SeedIncident {
  const blob = `${item.title}\n${item.contentSnippet ?? ""}\n${item.body ?? ""}`;
  const loc = inferLocation(blob);
  const gun = inferFirearm(blob);
  const cityMatch = blob.match(
    /\b(?:in|near|outside|east of|west of|north of|south of)\s+([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)/,
  );
  const city = cityMatch?.[1] ?? null;
  const publishedAt = item.isoDate ? item.isoDate.slice(0, 10) : null;
  const speciesUnclear =
    /\b(unclear which species|unknown which (?:bear )?species|which species was involved|unknown which bear species)\b/i.test(
      blob,
    );
  const speciesUnknown =
    speciesUnclear || (/bear encounter/i.test(blob) && !/\b(grizzly|black bear|polar)\b/i.test(blob));
  const subspecies = speciesUnknown
    ? null
    : /grizzly|brown bear/i.test(blob)
      ? "grizzly"
      : /black bear/i.test(blob)
        ? "black"
        : /polar/i.test(blob)
          ? "polar"
          : /cougar|mountain lion/i.test(blob)
            ? "cougar"
            : null;
  const sourceType = item.sourceType ?? "news";
  const attribution =
    sourceType === "agency"
      ? "Ingested from a wildlife-agency / park release. Heuristic parse — confirm against the original bulletin."
      : sourceType === "local_news"
        ? "Ingested from a primary local-news feed. Heuristic parse — not official agency data."
        : "Ingested from Google News RSS. Heuristic parse — not official agency data.";
  const draft: SeedIncident = {
    title: item.title.slice(0, 180),
    species: item.species && item.species !== "other" ? item.species : inferSpeciesFromText(blob),
    subspecies,
    occurredAt: publishedAt,
    publishedAt,
    dateEstimated: Boolean(publishedAt),
    datePrecision: publishedAt ? "unknown" : "unknown",
    dateDisplay: publishedAt ?? "Date unknown",
    city,
    stateProvince: loc.stateProvince,
    country: loc.country,
    lat: null,
    lng: null,
    severity: inferSeverity(blob),
    summary: (item.body ?? item.contentSnippet ?? item.title).slice(0, 900),
    sourceType,
    verified: false,
    ...gun,
    attribution,
    sources: [
      {
        url: item.url,
        title: item.title,
        publisher: item.source ?? (sourceType === "agency" ? "Agency" : "Google News"),
      },
    ],
  };
  const finalized = finalizeIncidentQuality(draft);
  const geo = offsetCoord(geocodeIncident(finalized), item.title);
  return { ...finalized, lat: geo.lat, lng: geo.lng };
}

/** @deprecated Use `enrichWithLocalLLM` from `src/lib/llm/client`. Kept as a SeedIncident-only wrapper. */
export async function maybeEnrichWithOpenAI(inc: SeedIncident): Promise<SeedIncident> {
  const { enrichWithLocalLLM } = await import("../llm/client");
  const { incident } = await enrichWithLocalLLM(inc);
  return incident;
}
