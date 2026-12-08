/**
 * Topic gate: a row is an incident only if an animal attacked, injured, or
 * killed a human (or a credible close-call on a human).
 */
export type TopicClassification = {
  isIncident: boolean;
  reason: string;
};

const HUMAN =
  /\b(man|men|woman|women|person|people|someone|somebody|teen(?:ager|age)?s?|students?|hunters?|hikers?|backpackers?|cyclists?|bicyclists?|joggers?|runners?|skiers?|child|children|girl|boy|toddler|infant|baby|kids?|tourists?|visitors?|campers?|residents?|ranchers?|farmers?|photographers?|filmmakers?|mushers?|teachers?|pupils?|mother|father|daughter|son|family|families|couple|bikers?|climbers?|anglers?|fishermen|worker|adults?|victims?|officials?)\b/i;

const HUMAN_PRONOUN = /\b(he|she|him|her|his|they|them|their)\b/i;

const ANIMAL =
  /\b(grizzly|brown bear|black bear|polar bear|bears?|moose|elk|wapiti|mountain lions?|cougars?|pumas?|ours|orignal|couguar|osos?)\b/i;

const ATTACK_ON_HUMAN =
  /\b(attack(?:ed|s|ing)?|maul(?:ed|ing|s)?|gore(?:d|s)?|trample(?:d|s)?|bit(?:e|es|ten)|clawed|charg(?:ed|ing)|chas(?:ed|ing)|rips?|ripped|tore|killed|kills|killing|injur(?:ed|y|ies)|wounded|ambushed|dies|died|dead)\b/i;

const CLOSE_CALL =
  /\b(close call|near[- ]miss|fended off|fought off|chas(?:ed|ing) .{0,24}(?:up (?:a |the )?tree|into (?:a |the )?(?:truck|car|house|cabin))|charged (?:at )?(?:a |the )?(?:hiker|hunter|teen|man|woman|cyclist|skier)|narrowly escaped|escaped (?:a |the )?(?:bear|moose|cougar|grizzly))\b/i;

const NON_ANIMAL =
  /\b(terror plot|mass (?:terror|shooting|casualty)|bomb threat|school shooting|active shooter|released to .{0,20}family)\b/i;

const RETROSPECTIVE =
  /\b((?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+years?\s+after|anniversary of|(?:looks? back|remembered|revisited) .{0,40}(?:attack|mauling))\b/i;

const EXPLAINER =
  /\b(what experts say|what to do if|how to (?:stay safe|survive|avoid|stop)|safety tips|bear safety|moose safety|what you should do|explainer|the facts about)\b/i;

const WARNING_ONLY =
  /\b(warn(?:s|ed|ing)|advis(?:es|ed|ory)|be bear aware|stay safe|public (?:is )?reminded)\b/i;

const VEHICLE =
  /\b(mercedes|parked (?:car|vehicle|truck|van)|windshield|suv|pickup|sedan|vehicle|automobile)\b/i;

const NON_HUMAN_VICTIM =
  /\b((?:kills?|killed|killing|attacks?|attacked|mauls?|mauled|gores?|gored|tramples?|trampled)\s+(?:a |the |his |her )?(?:dog|puppy|pet|canine|cat|horse|calf|calves|cow|livestock|goat)|(?:dog|puppy|pet|canine|cat|horse)\s+(?:was )?(?:killed|attacked|mauled|gored|trampled)|ticks? (?:on|infest)|moose vs\.? (?:moose|car|vehicle)|improper gutting|gutting)\b/i;

const SLED_TEAM =
  /\b(sled[- ]dogs?(?: team)?|musher|dog (?:team|sled))\b/i;

function hasHumanVictim(text: string): boolean {
  if (SLED_TEAM.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  if (HUMAN.test(text)) return true;
  if (HUMAN_PRONOUN.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  if (/\b[A-Z][a-z]+\s+[A-Z][a-z]+\b/.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  return false;
}

function vehicleOnly(text: string): boolean {
  if (!VEHICLE.test(text)) return false;
  if (hasHumanVictim(text) && ATTACK_ON_HUMAN.test(text) && !/\bparked\b/i.test(text)) return false;
  if (/\bparked\b/i.test(text) && !HUMAN.test(text)) return true;
  if (VEHICLE.test(text) && ANIMAL.test(text) && !hasHumanVictim(text)) return true;
  return false;
}

/**
 * Heuristic topic classification. Conservative about dropping real attacks;
 * aggressive about cars, pets-only, explainers, retrospectives, and non-animal news.
 */
export function classifyTopic(title: string, extra = ""): TopicClassification {
  const text = `${title}\n${extra}`.replace(/\s+/g, " ").trim();
  if (!text) return { isIncident: false, reason: "empty" };

  if (NON_ANIMAL.test(text) && !ANIMAL.test(text)) {
    return { isIncident: false, reason: "non-animal-story" };
  }
  if (NON_ANIMAL.test(text) && !ATTACK_ON_HUMAN.test(text)) {
    return { isIncident: false, reason: "non-animal-story" };
  }
  if (RETROSPECTIVE.test(text)) {
    return { isIncident: false, reason: "retrospective" };
  }
  if (EXPLAINER.test(text) && !/\b(mauled|attacked|killed|gored|trampled)\b/i.test(title)) {
    return { isIncident: false, reason: "explainer" };
  }
  if (/\bticks?\b/i.test(text) && ANIMAL.test(text) && !hasHumanVictim(text)) {
    return { isIncident: false, reason: "non-human-victim" };
  }
  if (/\bimproper gutting\b/i.test(text) || (/\bgutting\b/i.test(text) && /\biditarod\b/i.test(text))) {
    return { isIncident: false, reason: "not-an-attack" };
  }
  if (vehicleOnly(text)) {
    return { isIncident: false, reason: "non-human-victim" };
  }
  if (NON_HUMAN_VICTIM.test(text) && !hasHumanVictim(text)) {
    return { isIncident: false, reason: "non-human-victim" };
  }
  if (NON_HUMAN_VICTIM.test(text) && /\b(dog|puppy|pet|canine)\b/i.test(text) && !/\b(man|woman|hunter|hiker|teen|student|child|girl|boy|cyclist|musher)\b/i.test(text)) {
    return { isIncident: false, reason: "non-human-victim" };
  }

  const animal = ANIMAL.test(text);
  const attack = ATTACK_ON_HUMAN.test(text) || CLOSE_CALL.test(text);
  const human = hasHumanVictim(text) || CLOSE_CALL.test(text);

  if (WARNING_ONLY.test(text) && !/\b(mauled|attacked|killed|gored|trampled|injured)\b/i.test(text)) {
    return { isIncident: false, reason: "warning" };
  }
  if (WARNING_ONLY.test(text) && !human) {
    return { isIncident: false, reason: "warning" };
  }

  if (!animal) return { isIncident: false, reason: "no-animal" };
  if (!attack) return { isIncident: false, reason: "no-attack" };
  if (!human) return { isIncident: false, reason: "non-human-victim" };

  if (CLOSE_CALL.test(text) || /\bup (?:a |the )?tree\b/i.test(text)) {
    return { isIncident: true, reason: "human-close-call" };
  }
  return { isIncident: true, reason: "human-animal-attack" };
}

export function isHumanIncident(title: string, extra = ""): boolean {
  return classifyTopic(title, extra).isIncident;
}
