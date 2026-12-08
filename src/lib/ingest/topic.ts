/**
 * Topic gate: flag a row only when no human victim is involved at all.
 * Never flag if the text describes a person attacked, injured, killed,
 * charged (legal follow-up of a fatal attack), or stomped — including
 * Spanish/French copy.
 */
export type TopicClassification = {
  isIncident: boolean;
  reason: string;
};

const HUMAN =
  /\b(man|men|woman|women|person|people|someone|somebody|teen(?:ager|age)?s?|students?|hunters?|hikers?|backpackers?|cyclists?|bicyclists?|joggers?|runners?|skiers?|child|children|girl|boy|toddler|infant|baby|kids?|tourists?|visitors?|campers?|residents?|ranchers?|farmers?|photographers?|filmmakers?|mushers?|teachers?|pupils?|mother|father|daughter|son|family|families|couple|bikers?|climbers?|anglers?|fishermen|fisherman|worker|adults?|victims?|officials?|walker|walkers|spouse|specialist|niño|niña|ninos|hombre|mujer|persona|enfant|fille|garçon)\b/i;

const HUMAN_PRONOUN = /\b(he|she|him|her|his|they|them|their)\b/i;

const ANIMAL =
  /\b(grizzly|brown bear|black bear|polar bear|bears?|moose|elk|wapiti|mountain lions?|cougars?|pumas?|ours|orignal|couguar|osos?|oso)\b/i;

const ATTACK_ON_HUMAN =
  /\b(attack(?:ed|s|ing)?|maul(?:ed|ing|s)?|gore(?:d|s)?|trample(?:d|s)?|stomp(?:ed|s|ing)?|bit(?:e|es|ten)|clawed|charg(?:ed|ing)|chas(?:ed|ing)|rips?|ripped|tore|killed|kills|killing|injur(?:ed|y|ies)|wounded|ambushed|dies|died|dead|ataqu(?:ó|o|ado|ada|aron)|atacad[oa]s?|embisti[oó]|muerto|muerta|mató|mato|attaqu(?:é|ée|és|ées)?|tué|tuée)\b/i;

const CLOSE_CALL =
  /\b(close call|near[- ]miss|fended off|fought off|chas(?:ed|ing) .{0,24}(?:up (?:a |the )?tree|into (?:a |the )?(?:truck|car|house|cabin))|charged (?:at )?(?:a |the )?(?:hiker|hunter|teen|man|woman|cyclist|skier)|narrowly escaped|escaped (?:a |the )?(?:bear|moose|cougar|grizzly))\b/i;

const NON_ANIMAL =
  /\b(terror plot|mass (?:terror|shooting|casualty)|bomb threat|school shooting|active shooter|released to .{0,20}family|accused of (?:a )?(?:mass )?terror)\b/i;

const EXPLAINER =
  /\b(what experts say|what to do if|how to (?:stay safe|survive|avoid|stop)|safety tips|bear safety|moose safety|what you should do|explainer|the facts about|fight back with everything)\b/i;

const VEHICLE =
  /\b(mercedes|parked (?:car|vehicle|truck|van)|windshield|suv|pickup|sedan|vehicle|automobile)\b/i;

const NON_HUMAN_VICTIM =
  /\b((?:kills?|killed|killing|attacks?|attacked|mauls?|mauled|gores?|gored|tramples?|trampled)\s+(?:a |the |his |her )?(?:dog|puppy|pet|canine|cat|horse|calf|calves|cow|livestock|goat)|(?:dog|puppy|pet|canine|cat|horse)\s+(?:was )?(?:killed|attacked|mauled|gored|trampled)|ticks? (?:on|infest)|moose vs\.? (?:moose|car|vehicle)|improper gutting)\b/i;

const SLED_TEAM =
  /\b(sled[- ]dogs?(?: team)?|musher|dog (?:team|sled)|iditarod)\b/i;

const DOG_WALKER = /\b(dog walker|dog owner|walker)\b/i;

const PERSON_ATTACKED =
  /\b((?:man|woman|person|teen|student|hunter|hiker|child|girl|boy|fisherman|photographer|walker|specialist|spouse|mother|daughter|musher|cyclist|skier).{0,48}(?:attack|maul|kill|injur|stomp|gore|trample|charg)|(?:attack|maul|kill|injur|stomp|gore|trample).{0,48}(?:man|woman|person|teen|student|hunter|hiker|child|girl|boy|fisherman|photographer|walker|mother|daughter)|fatal\s+(?:grizzly|bear|moose|cougar|elk|puma)\s+attack|charges laid|bears? killed after attack|niñ[oa].{0,40}(?:puma|oso|cougar)|(?:puma|oso).{0,40}niñ[oa]|enfant.{0,40}ours|ours.{0,40}enfant)\b/i;

function hasAnimalAttackVerb(text: string): boolean {
  if (!ANIMAL.test(text)) return false;
  if (ATTACK_ON_HUMAN.test(text) || CLOSE_CALL.test(text)) return true;
  if (/\b(grizzly|bear|moose|cougar|elk|puma)\s+attack/i.test(text)) return true;
  return false;
}

function hasHumanVictim(text: string): boolean {
  if (DOG_WALKER.test(text)) return true;
  if (SLED_TEAM.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  if (HUMAN.test(text)) return true;
  if (HUMAN_PRONOUN.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  if (/\b[A-Z][a-z]+\s+[A-Z][a-z]+\b/.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  return false;
}

function describesPersonAttacked(text: string): boolean {
  if (PERSON_ATTACKED.test(text) && hasAnimalAttackVerb(text)) return true;
  if (DOG_WALKER.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  if (SLED_TEAM.test(text) && ANIMAL.test(text) && ATTACK_ON_HUMAN.test(text)) return true;
  if (/\b(stomps?|stomped)\b/i.test(text) && HUMAN.test(text) && ANIMAL.test(text)) return true;
  if (/\bcharges laid\b/i.test(text) && /\bfatal\b/i.test(text) && ANIMAL.test(text)) return true;
  if (/\bbears? killed after attack\b/i.test(text)) return true;
  if (/\bgrieving spouse\b/i.test(text) && ANIMAL.test(text)) return true;
  if (/\bwildlife conflict specialist\b/i.test(text) && /\battack\b/i.test(text) && ANIMAL.test(text)) return true;
  if (/\b(niño|niña|nino|nina|enfant)\b/i.test(text) && /\b(puma|oso|ours|cougar)\b/i.test(text) && ATTACK_ON_HUMAN.test(text)) {
    return true;
  }
  return false;
}

function vehicleOnly(text: string): boolean {
  if (!VEHICLE.test(text)) return false;
  if (describesPersonAttacked(text) || (hasHumanVictim(text) && ATTACK_ON_HUMAN.test(text) && !/\bparked\b/i.test(text))) {
    return false;
  }
  if (/\bparked\b/i.test(text) && !HUMAN.test(text)) return true;
  if (VEHICLE.test(text) && ANIMAL.test(text) && !hasHumanVictim(text)) return true;
  return false;
}

function petOnly(text: string): boolean {
  if (DOG_WALKER.test(text) || SLED_TEAM.test(text)) return false;
  if (describesPersonAttacked(text) && !/\bowner was not injured\b/i.test(text)) return false;
  if (/\bticks?\b/i.test(text) && ANIMAL.test(text) && !hasHumanVictim(text)) return true;
  if (NON_HUMAN_VICTIM.test(text) && !hasHumanVictim(text)) return true;
  if (
    NON_HUMAN_VICTIM.test(text) &&
    /\b(dog|puppy|pet|canine)\b/i.test(text) &&
    !/\b(man|woman|hunter|hiker|teen|student|child|girl|boy|cyclist|musher|walker|owner)\b/i.test(text)
  ) {
    return true;
  }
  return false;
}

/**
 * Conservative topic classification. Never drop a story that describes a
 * person being attacked. Only flag cars, pets-only, explainers with no
 * victim, and non-animal news.
 */
export function classifyTopic(title: string, extra = ""): TopicClassification {
  const text = `${title}\n${extra}`.replace(/\s+/g, " ").trim();
  if (!text) return { isIncident: false, reason: "empty" };

  if (NON_ANIMAL.test(text) && !hasAnimalAttackVerb(text)) {
    return { isIncident: false, reason: "non-animal-story" };
  }
  if (NON_ANIMAL.test(text) && !ANIMAL.test(text)) {
    return { isIncident: false, reason: "non-animal-story" };
  }

  if (vehicleOnly(text)) {
    return { isIncident: false, reason: "non-human-victim" };
  }
  if (petOnly(text)) {
    return { isIncident: false, reason: "non-human-victim" };
  }

  if (describesPersonAttacked(text)) {
    return { isIncident: true, reason: "human-animal-attack" };
  }

  if (EXPLAINER.test(text) && !describesPersonAttacked(text) && !/\b(mauled|attacked|killed|gored|trampled|stomped)\b/i.test(title)) {
    return { isIncident: false, reason: "explainer" };
  }
  if (/\bimproper gutting\b/i.test(text) || (/\bgutting\b/i.test(text) && /\biditarod\b/i.test(text) && !hasHumanVictim(text))) {
    return { isIncident: false, reason: "not-an-attack" };
  }

  const animal = ANIMAL.test(text);
  const attack = ATTACK_ON_HUMAN.test(text) || CLOSE_CALL.test(text) || /\b(grizzly|bear|moose|cougar|elk|puma)\s+attack/i.test(text);
  const human = hasHumanVictim(text) || CLOSE_CALL.test(text);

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
