import type { MatchResult } from "./types";
import type { Species } from "../types";

/** ASCII `\b` does not treat ó/á as word characters, so Spanish verbs need letter edges. */
const L = String.raw`(?:^|[^\p{L}])`;
const R = String.raw`(?=[^\p{L}]|$)`;

const ANIMAL_PATTERNS: { species: Species; re: RegExp; term: string }[] = [
  {
    species: "bear",
    term: "bear",
    re: new RegExp(
      `${L}(grizzly|grizzli|brown bear|black bear|polar bear|bears?|ours(?:e|es|on|ons)?|ours polaire|osos?(?: negro| pardo| grizzly)?|osas?)${R}`,
      "iu",
    ),
  },
  {
    species: "moose",
    term: "moose",
    re: new RegExp(`${L}(moose|orignal(?:s|aux)?)${R}`, "iu"),
  },
  {
    species: "elk",
    term: "elk",
    re: new RegExp(`${L}(elk|wapiti(?:s)?|uapit[ií]s?)${R}`, "iu"),
  },
  {
    species: "mountain_lion",
    term: "mountain lion",
    re: new RegExp(
      `${L}(mountain lions?|cougars?|couguars?|pumas?|le[oó]n(?:es)? de monta[nñ]a)${R}`,
      "iu",
    ),
  },
];

const ATTACK_RE = new RegExp(
  `${L}(attacks?|attacked|attacking|mauling|mauled|mauls|charging|chased|chasing|chase|gores|gored|tramples?|trampled|stomp(?:ed|s|ing)?|injur(?:ed|es|y|ies|ing)|wounded|bites?|bitten|clawed|rips?|ripped|tore|killed|kills|dies|died|attaques?|attaqu[ée]e?s?|agress[ée]e?s?|mutil[ée]e?s?|ataques?|atac[oó]|atacaron|atacad[oa]s?|agredi[oó]|agredieron|agredid[oa]s?|embisti[oó]|embistieron|embestidas?)${R}`,
  "iu",
);

/** "bear charged a hiker" is an attack; "man charged with poaching elk" is not. */
const ANIMAL_CHARGED_RE =
  /\b(bears?|grizzly|moose|elk|mountain lions?|cougars?|pumas?)\b[^.]{0,40}\bcharged\b|\bcharged\b[^.]{0,40}\b(bears?|grizzly|moose|elk|mountain lions?|cougars?|pumas?)\b/i;

const NEGATIVE_RE =
  /\b(bear market|bearish|teddy bear|build[- ]a[- ]bear|chicago bears|baylor bears|ucla bruins|boston bruins|bear stearns|paddington|care bear|smokey bear merchandise|puma (shoes?|sneakers?|brand|store)|cougar (bar|club)|charging station|charging (a |an )?(fee|phone)|moose knuckle|elk grove (village|high|school)|mountain lion (energy|drink)|charged with|poach(?:ing|ed)?|climate attacks?|are climate|coca[- ]cola|santa claus|halloween costume|stuffed animal|bisons? (mauled|trample)|mauled by cougars|trample(?:d|s)? (over )?cougars|killed by dogs|wasn['’]t a bear|not a bear that)\b/i;

const FICTION_AD_RE =
  /\b(coca[- ]cola|santa (claus|getting)|cartoon|advertisement|ad campaign|halloween costume|stuffed animal)\b/i;

const PLACE_ONLY_RE =
  /\b(bear (creek|lake|river|mountain|valley|canyon|gap|butte)|elk (grove|city|rapids|horn|river|ton|point)|moose (jaw|lake|pass)|cougar (mountain|town))\b/i;

export function matchAnimalAttack(title: string, snippet = ""): MatchResult {
  const cleanSnippet = snippetIsSearchQueryEcho(snippet) ? "" : snippet;
  const text = `${title}\n${cleanSnippet}`.replace(/\s+/g, " ").trim();
  if (!text) return { matched: false, species: "other", reason: "empty" };
  if (snippetIsSearchQueryEcho(snippet) && !matchAnimalAttack(title, "").matched) {
    return { matched: false, species: "other", reason: "search-query-echo" };
  }
  if (
    /\b(bisons? (mauled|trample)|mauled by cougars|trample(?:d|s)? (over )?cougars|clawed by the cougars|golden bears|bears (hockey|football|volleyball)|dinos take|pandas legacy|varsity sports|racism in sport|offensive attack|raiders? (past|hold off|defeat) cougars|hold off cougar attack|propels raiders|kootenay ice|ice (brace|face) .{0,20}cougar|giants in cougar attack|francophones?|pumas? (unam|cu|felinos)|unam pumas|club pumas|los pumas (ganan|vencen|derrotan|empatan|caen|golearon)|pumas vs|vs\.? pumas|ataque de los pumas|ataque puma queda en evidencia|liga mx|pumas? (golea|empata|cae|gana|pierde|vence))\b/i.test(
      text,
    )
  ) {
    return { matched: false, species: "other", reason: "university-sports" };
  }
  if (/\b(killed by dogs|wasn['’]t a bear|not a bear that|not bear:)\b/i.test(text)) {
    return { matched: false, species: "other", reason: "not-animal-attack" };
  }
  if (
    /\b(cancer diagnosis|the current \| on demand|jimmy fallon|mentioned bear attack|study suggests attacking|says .{0,40}researcher|on demand - cbc|hija de [“"']?el puma|el puma[”"']? por sus fotos)\b/i.test(
      text,
    )
  ) {
    return { matched: false, species: "other", reason: "commentary-not-incident" };
  }

  if (NEGATIVE_RE.test(text) && !ATTACK_RE.test(text)) {
    return { matched: false, species: "other", reason: "negative-context" };
  }

  const attack = text.match(ATTACK_RE) ?? (ANIMAL_CHARGED_RE.test(text) ? ["charged", "charged"] : null);
  if (!attack) return { matched: false, species: "other", reason: "no-attack-term" };
  if (
    /\bcharged (with|in)\b/i.test(text) &&
    !ATTACK_RE.test(text) &&
    !/\b(mauled|mauling|attacked|charging)\b/i.test(text)
  ) {
    return { matched: false, species: "other", reason: "legal-charged-with" };
  }

  const attackIdx = text.search(ATTACK_RE);
  let animalHit: (typeof ANIMAL_PATTERNS)[number] | undefined;
  let bestDist = Infinity;
  for (const pat of ANIMAL_PATTERNS) {
    const m = text.match(pat.re);
    if (!m || m.index == null) continue;
    const dist = attackIdx >= 0 ? Math.abs(m.index - attackIdx) : m.index;
    if (!animalHit || dist < bestDist) {
      animalHit = pat;
      bestDist = dist;
    }
  }
  if (!animalHit) return { matched: false, species: "other", reason: "no-animal-term" };

  // Elk Grove / Bear Lake style place names without a nearby attack verb.
  if (PLACE_ONLY_RE.test(text)) {
    const place = text.match(PLACE_ONLY_RE)?.[0] ?? "";
    const stripped = text.replace(PLACE_ONLY_RE, " ");
    if (!animalHit.re.test(stripped) && !new RegExp(`${place}.{0,40}${ATTACK_RE.source}`, "i").test(text)) {
      return { matched: false, species: animalHit.species, reason: "place-name-only" };
    }
  }

  if (/\barchives?\b/i.test(title) && /^(bear|moose|elk|cougar|mountain lion) attack/i.test(title.trim())) {
    return { matched: false, species: "other", reason: "archive-index" };
  }

  if (
    /\bbear[- ](spray|mace)(ed|ing)?\b/i.test(text) &&
    !/\b(bears?|grizzly)\s+(attack|maul|charg)/i.test(text) &&
    !/\b(attacked|mauled|charged)\s+by\s+(a\s+)?(bears?|grizzly)/i.test(text)
  ) {
    return { matched: false, species: animalHit.species, reason: "bear-spray-assault" };
  }

  if (FICTION_AD_RE.test(text) && !/\b(hiker|hunter|camper|wildlife (officials?|officers?)|hospital)\b/i.test(text)) {
    return { matched: false, species: animalHit.species, reason: "ad-or-fiction" };
  }

  if (NEGATIVE_RE.test(text)) {
    const sports = /\b(chicago bears|baylor bears|bear market|puma (shoes?|sneakers?))\b/i.test(text);
    const metaphor = /\b(climate attacks?|are climate)\b/i.test(text);
    if ((sports || metaphor) && !/\b(grizzly|black bear|polar bear|mauled|mauling)\b/i.test(text)) {
      return { matched: false, species: animalHit.species, reason: "negative-context" };
    }
  }

  return {
    matched: true,
    species: animalHit.species,
    animalTerm: animalHit.term,
    attackTerm: attack[1],
  };
}

const SEARCH_QUERY_ONLY_RE =
  /^(bear attack|bear mauling|moose attack|elk attack|mountain lion attack|cougar attack|cougar mauling|ataque oso|oso atacó|ataque puma|puma atacó|león de montaña|oso negro ataque)$/i;

/** Site-search pages often echo the query as the only "snippet" — that is not a match. */
export function snippetIsSearchQueryEcho(snippet: string): boolean {
  return SEARCH_QUERY_ONLY_RE.test(snippet.replace(/\s+/g, " ").trim());
}

export const SEARCH_QUERIES = [
  "bear attack",
  "bear mauling",
  "moose attack",
  "elk attack",
  "mountain lion attack",
  "cougar attack",
  "cougar mauling",
];

/** Extra queries for Canadian papers (English + French local newsrooms). */
export const SEARCH_QUERIES_CA = [
  "bear attack",
  "attaque ours",
  "cougar attack",
  "attaque orignal",
  "attaque couguar",
  "moose attack",
];

/** Mexican local papers — Spanish attack verbs; moose N/A; elk rare. */
export const SEARCH_QUERIES_MX = [
  "ataque oso",
  "oso atacó",
  "ataque puma",
  "puma atacó",
  "león de montaña",
  "oso negro ataque",
];

export function urlLooksLikeSportsDesk(url: string): boolean {
  try {
    return /\/(deportes|sports|futbol|f[uú]tbol|soccer|olympics)\b/i.test(new URL(url).pathname);
  } catch {
    return /\/(deportes|sports|futbol|soccer|olympics)\b/i.test(url);
  }
}

export function urlLooksLikeMatch(url: string): boolean {
  if (urlLooksLikeSportsDesk(url)) return false;
  return matchAnimalAttack(decodeURIComponent(url.replace(/[-_/]+/g, " "))).matched;
}
