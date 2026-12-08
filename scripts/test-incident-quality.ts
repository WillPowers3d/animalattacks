import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { processNewsItems } from "../src/lib/ingest/pipeline";
import { heuristicParse } from "../src/lib/ingest/parse";
import { applySeveritySanity, deriveSeverityFromTexts, deriveSpecies } from "../src/lib/ingest/quality";
import { mergeDuplicateIncidents } from "../src/lib/ingest/merge-duplicates";
import { createMemorySeenStore } from "../src/lib/ingest/seen";
import { classifyTopic } from "../src/lib/ingest/topic";
import type { NewsItem } from "../src/lib/ingest/news";
import type { SeedIncident } from "../src/lib/types";
import { sameEvent } from "../src/lib/publications/event-dedupe";

let failed = 0;
function assert(cond: unknown, msg: string) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${msg}`);
  } else {
    console.log(`ok  ${msg}`);
  }
}

function item(partial: Omit<NewsItem, "species"> & { species?: NewsItem["species"] }): NewsItem {
  return { species: "bear", ...partial };
}

const HOAGLIN: NewsItem[] = [
  item({
    title: "Family shares update on 19-year-old Dawson Hoaglin after severe bear attack near Gardiner",
    url: "https://www.kbzk.com/news/hoaglin-family-update",
    contentSnippet:
      "Dawson Hoaglin, a 19-year-old college student, survived a grizzly attack while elk hunting near Gardiner in Park County, Montana, on Saturday, Nov. 28. He was treated in Utah for an eye socket fracture and optic nerve damage.",
    isoDate: "2026-12-02T15:00:00.000Z",
    source: "KBZK",
  }),
  item({
    title: "Grizzly mauled college student, 19, so severely that emergency call warned his 'face was torn off'",
    url: "https://nypost.com/2026/12/01/grizzly-mauled-college-student",
    contentSnippet:
      "A 19-year-old college student was mauled by a grizzly bear near Yellowstone. Family of Dawson Hoaglin say he survived the Nov. 28 attack.",
    isoDate: "2026-12-01T12:00:00.000Z",
    source: "NY Post",
  }),
  item({
    title: "Family of college student who survived grizzly bear attack say they're hopeful his vision will be restored",
    url: "https://abcnews.go.com/hoaglin-vision",
    contentSnippet:
      "The family of Dawson Hoaglin, the 19-year-old college student mauled by a grizzly near Gardiner, Montana, said they are hopeful his vision will be restored. He remains hospitalized.",
    isoDate: "2026-12-04T12:00:00.000Z",
    source: "ABC",
  }),
  item({
    title: "College student mauled by bear while hunting nearly had face torn off, officials say",
    url: "https://www.mlive.com/news/college-student-mauled-bear",
    contentSnippet:
      "A 19-year-old college student elk hunting near Gardiner, Montana, was mauled by a grizzly on Nov. 28 and survived. Officials say he nearly had his face torn off.",
    isoDate: "2026-12-03T12:00:00.000Z",
    source: "MLive",
  }),
  item({
    title: "Teen mauled by grizzly bear in Montana",
    url: "https://example.net/teen-mauled-montana",
    contentSnippet:
      "The 19-year-old was elk hunting near Gardiner when a grizzly mauled him on Saturday, Nov. 28. Dawson Hoaglin survived with serious injuries.",
    isoDate: "2026-11-30T12:00:00.000Z",
    source: "Wire",
  }),
  item({
    title: "FWP investigating grizzly attack near Gardiner",
    url: "https://fwp.mt.gov/news/grizzly-gardiner",
    contentSnippet:
      "Montana Fish, Wildlife & Parks is investigating a grizzly bear attack near Gardiner in Park County on Saturday, Nov. 28. A 19-year-old college student was injured while elk hunting in Cinnabar Basin.",
    isoDate: "2026-11-30T18:00:00.000Z",
    source: "FWP",
  }),
  item({
    title: "Wildlife filmmaker describes Montana grizzly attack",
    url: "https://example.net/filmmaker-grizzly",
    contentSnippet:
      "A wildlife filmmaker described the Nov. 28 grizzly mauling of Dawson Hoaglin, a 19-year-old college student elk hunting near Gardiner, Montana.",
    isoDate: "2026-12-05T12:00:00.000Z",
    source: "Wire",
  }),
  item({
    title: "College student survives grizzly attack in Cinnabar Basin",
    url: "https://flatheadbeacon.com/hoaglin-grizzly",
    contentSnippet:
      "Dawson Hoaglin, 19, survived a grizzly attack while elk hunting in Cinnabar Basin near Gardiner on Nov. 28, the Flathead Beacon reports.",
    isoDate: "2026-12-02T12:00:00.000Z",
    source: "Flathead Beacon",
  }),
  item({
    title: "He almost lost his face to a Yellowstone-area grizzly",
    url: "https://www.outsideonline.com/hoaglin-grizzly",
    contentSnippet:
      "Outside Magazine: Dawson Hoaglin was elk hunting in Cinnabar Basin near Gardiner, Montana, on Nov. 28 when a grizzly mauled him. He survived. His face was torn off in the emergency call.",
    isoDate: "2026-12-06T12:00:00.000Z",
    source: "Outside",
  }),
  item({
    title: "Utah hospital treats Montana bear attack victim",
    url: "https://www.ksl.com/utah-hospital-bear",
    contentSnippet:
      "University of Utah doctors treated Dawson Hoaglin after a grizzly mauled the 19-year-old near Gardiner, Montana, on Nov. 28. He survived with optic nerve damage.",
    isoDate: "2026-12-03T12:00:00.000Z",
    source: "KSL",
  }),
  item({
    title: "College student mauled by grizzly near Yellowstone survives",
    url: "https://people.com/hoaglin-grizzly",
    contentSnippet:
      "People: Dawson Hoaglin, a 19-year-old college student, survived a Nov. 28 grizzly attack while elk hunting near Gardiner, Montana.",
    isoDate: "2026-12-07T12:00:00.000Z",
    source: "People",
  }),
  item({
    title: "Grizzly nearly rips face off Montana hunter",
    url: "https://www.thedailybeast.com/hoaglin-grizzly",
    contentSnippet:
      "Daily Beast: Dawson Hoaglin survived after a grizzly nearly tore his face off while elk hunting near Gardiner, Montana, on Nov. 28.",
    isoDate: "2026-12-06T12:00:00.000Z",
    source: "Daily Beast",
  }),
  item({
    title: "Grizzly bear mauls hunter near Gardiner, Montana",
    url: "https://www.accuweather.com/en/hoaglin-grizzly",
    contentSnippet:
      "AccuWeather: A 19-year-old college student was mauled by a grizzly on Nov. 28 near Gardiner, Montana, while elk hunting. Dawson Hoaglin survived.",
    isoDate: "2026-12-04T12:00:00.000Z",
    source: "AccuWeather",
  }),
];

const VERMONT = item({
  title: "College student accused of mass terror plot released to Vermont family",
  url: "https://example.net/vermont-terror-plot",
  contentSnippet:
    "A college student accused of a mass terror plot was released to family in Williston, Vermont. He is not accused of any animal attack.",
  isoDate: "2026-12-03T12:00:00.000Z",
  source: "Wire",
});

const DURANGO = item({
  title: "Bear attacks woman in her Durango bedroom",
  url: "https://example.net/durango-bedroom",
  contentSnippet: "A black bear entered a home in Durango, Colorado, and attacked a woman in her bedroom on Nov. 12.",
  isoDate: "2026-11-13T12:00:00.000Z",
  source: "Durango Herald",
});

const SOUTH_FORK = item({
  title: "Bear mauls camper in tent at South Fork campground",
  url: "https://example.net/south-fork-tent",
  contentSnippet: "A camper was mauled inside a tent at a campground in South Fork, Colorado, on Nov. 11.",
  isoDate: "2026-11-12T12:00:00.000Z",
  source: "Pueblo Chieftain",
});

const RESORT_TEEN = item({
  title: "Bear chased teen up tree at Colorado resort",
  url: "https://example.net/colorado-resort-teen",
  contentSnippet: "A bear chased a teenager up a tree at a Colorado ski resort on Nov. 10. The teen was not seriously hurt.",
  isoDate: "2026-11-11T12:00:00.000Z",
  source: "Denver Post",
});

const MT_YARD = item({
  title: "Montana 3-year-old girl attacked by bear in her yard",
  url: "https://example.net/mt-yard-girl",
  contentSnippet: "A 3-year-old girl was attacked by a black bear in her yard in Montana on Aug. 10.",
  isoDate: "2026-08-11T12:00:00.000Z",
  source: "Missoulian",
});

const MT_CAMP = item({
  title: "Bear attacks child in tent at Montana campground",
  url: "https://example.net/mt-campground-child",
  contentSnippet: "A child was attacked by a bear in a tent at a Montana campground on Aug. 12.",
  isoDate: "2026-08-13T12:00:00.000Z",
  source: "Chronicle",
});

const DISTINCT: NewsItem[] = [
  {
    title: "Hiker injured in grizzly encounter on Glacier's Highline Trail",
    url: "https://example.net/glacier-hiker",
    contentSnippet:
      "A hiker was injured Saturday when a grizzly charged on the Highline Trail in Glacier National Park, Montana.",
    isoDate: "2026-11-20T18:00:00.000Z",
    source: "Missoulian",
    species: "bear",
  },
  {
    title: "Hunter mauled by grizzly near Bozeman, officials say",
    url: "https://example.net/bozeman-hunter",
    contentSnippet: "A hunter was mauled by a grizzly bear near Bozeman, Montana, on Nov. 27.",
    isoDate: "2026-11-27T18:00:00.000Z",
    source: "Bozeman Daily Chronicle",
    species: "bear",
  },
];

type Stored = { id: string; inc: SeedIncident; sources: SeedIncident["sources"] };

function memoryDb() {
  const store: Stored[] = [];
  let seq = 0;
  return {
    store,
    deps: {
      cheapDuplicateExists: async (inc: SeedIncident) =>
        store.some((row) => row.sources.some((s) => s.url === inc.sources[0]?.url)),
      findExisting: async (inc: SeedIncident) => {
        for (const row of store) {
          if (sameEvent(
            {
              title: inc.title,
              occurredAt: inc.occurredAt,
              publishedAt: inc.publishedAt,
              city: inc.city,
              stateProvince: inc.stateProvince,
              country: inc.country,
              species: inc.species,
              sourceType: inc.sourceType,
              urls: inc.sources.map((s) => s.url),
              summary: inc.summary,
              victimName: inc.victimName,
              victimAge: inc.victimAge,
            },
            {
              title: row.inc.title,
              occurredAt: row.inc.occurredAt,
              publishedAt: row.inc.publishedAt,
              city: row.inc.city,
              stateProvince: row.inc.stateProvince,
              country: row.inc.country,
              species: row.inc.species,
              sourceType: row.inc.sourceType,
              urls: row.sources.map((s) => s.url),
              summary: row.inc.summary,
              victimName: row.inc.victimName,
              victimAge: row.inc.victimAge,
            },
          ).match) {
            return { id: row.id, reason: "event-match" };
          }
        }
        return null;
      },
      persistNew: async (inc: SeedIncident) => {
        const id = `inc-${++seq}`;
        store.push({ id, inc, sources: [...inc.sources] });
        return { id };
      },
      attachSources: async (incidentId: string, sources: SeedIncident["sources"]) => {
        const row = store.find((r) => r.id === incidentId);
        if (!row) throw new Error(`missing ${incidentId}`);
        for (const s of sources) {
          if (!row.sources.some((x) => x.url === s.url)) row.sources.push(s);
        }
      },
      seen: createMemorySeenStore(),
      enrich: async (inc: SeedIncident) => ({ incident: inc, used: false, failed: false }),
    },
  };
}

async function testHoaglinPipeline() {
  const db = memoryDb();
  const stats = await processNewsItems(
    HOAGLIN,
    { enrich: false, dryRun: false, llmConcurrency: 1 },
    db.deps,
  );
  assert(db.store.length === 1, `Hoaglin headlines collapse to one incident (got ${db.store.length})`);
  assert(db.store[0]?.sources.length === HOAGLIN.length, `one incident has ${HOAGLIN.length} sources`);
  const inc = db.store[0]?.inc;
  assert(inc?.severity === "injury", `Hoaglin severity is injury (got ${inc?.severity})`);
  assert(inc?.stateProvince === "MT", `Hoaglin state is MT (got ${inc?.stateProvince})`);
  assert(inc?.occurredAt === "2026-11-28", `Hoaglin incident date is 2026-11-28 (got ${inc?.occurredAt})`);
  assert(inc?.dateEstimated === false, "Hoaglin incident date is not estimated");
  assert(inc?.publishedAt !== inc?.occurredAt, "article publish date is stored separately");
  const actions = stats.samples.map((s) => s.action);
  assert(stats.samples.length === HOAGLIN.length, "every Hoaglin item is logged in the report");
  assert(actions.filter((a) => a === "new").length === 1, "exactly one new decision");
  assert(actions.filter((a) => a === "duplicate-of").length === HOAGLIN.length - 1, "others are duplicate-of");
  assert(
    stats.samples.every((s) => s.action === "new" || (s.action === "duplicate-of" && s.incidentId)),
    "duplicate-of rows include incident id",
  );
}

async function testDistinctAttacks() {
  const db = memoryDb();
  const stats = await processNewsItems(
    DISTINCT,
    { enrich: false, dryRun: false, llmConcurrency: 1 },
    db.deps,
  );
  assert(db.store.length === 2, `distinct Montana attacks stay separate (got ${db.store.length})`);
  assert(stats.samples.filter((s) => s.action === "new").length === 2, "two new decisions");
  assert(stats.samples.every((s) => s.reason), "every decision has a reason");
}

async function testFalseMergesAndMisses() {
  const db = memoryDb();
  const stats = await processNewsItems(
    [...HOAGLIN, VERMONT, DURANGO, SOUTH_FORK, RESORT_TEEN, MT_YARD, MT_CAMP],
    { enrich: false, dryRun: false, llmConcurrency: 1 },
    db.deps,
  );
  const hoaglin = db.store.filter((r) => /hoaglin|gardiner|cinnabar|yellowstone-area|face was torn|face torn off/i.test(`${r.inc.title}\n${r.inc.summary}`));
  assert(
    db.store.some((r) => /Hoaglin|Gardiner|Cinnabar|face (?:was )?torn off|Yellowstone-area/i.test(`${r.inc.title}\n${r.inc.summary}`)),
    "Hoaglin cluster stored",
  );
  const hoaglinRow = db.store.find((r) =>
    /Hoaglin|Gardiner|Cinnabar|face torn off|Yellowstone-area/i.test(`${r.inc.title}\n${r.inc.summary}`),
  );
  assert(hoaglinRow, "found Hoaglin incident");
  assert(
    (hoaglinRow?.sources.length ?? 0) === HOAGLIN.length,
    `all ${HOAGLIN.length} Hoaglin variants attached (got ${hoaglinRow?.sources.length})`,
  );
  assert(hoaglinRow?.inc.severity === "injury", `Hoaglin severity injury (got ${hoaglinRow?.inc.severity})`);
  assert(hoaglinRow?.inc.stateProvince === "MT", `Hoaglin state MT (got ${hoaglinRow?.inc.stateProvince})`);
  assert(hoaglinRow?.inc.occurredAt === "2026-11-28", `Hoaglin date 2026-11-28 (got ${hoaglinRow?.inc.occurredAt})`);
  assert(
    !db.store.some((r) => /terror plot/i.test(r.inc.title)),
    "Vermont terror-plot story is not stored as an incident",
  );
  assert(
    stats.samples.some((s) => s.action === "irrelevant" && /terror plot/i.test(s.title)),
    "Vermont story logged as irrelevant",
  );
  const durango = db.store.filter((r) => /Durango/i.test(r.inc.title));
  const southFork = db.store.filter((r) => /South Fork/i.test(r.inc.title));
  const resort = db.store.filter((r) => /up tree/i.test(r.inc.title));
  assert(durango.length === 1 && southFork.length === 1, "Durango and South Fork are separate incidents");
  assert(durango[0]?.id !== southFork[0]?.id, "Durango id differs from South Fork");
  assert(resort.length === 1 && resort[0]?.id !== durango[0]?.id, "Colorado resort teen is not the Durango attack");
  const yard = db.store.filter((r) => /her yard/i.test(r.inc.title));
  const camp = db.store.filter((r) => /campground/i.test(r.inc.title) && /Montana/i.test(r.inc.title));
  assert(yard.length === 1 && camp.length === 1 && yard[0]?.id !== camp[0]?.id, "Montana yard vs campground stay separate");
  void hoaglin;
}

async function testAlaskaAndGlacierDupes() {
  const sled = [
    item({
      title: "Moose attacks sled-dog team on Iditarod trail",
      url: "https://example.net/sled-1",
      contentSnippet: "A moose attacked a sled-dog team and musher near Anchorage on Feb. 9, 2022.",
      isoDate: "2022-02-10T12:00:00.000Z",
      source: "ADN",
      species: "moose",
    }),
    item({
      title: "Anchorage musher describes moose attack on sled dog team",
      url: "https://example.net/sled-2",
      contentSnippet: "The musher said a moose attacked the sled-dog team on February 9, 2022, near Anchorage.",
      isoDate: "2022-02-11T12:00:00.000Z",
      source: "KTUU",
      species: "moose",
    }),
    item({
      title: "Sled-dog team injured in Alaska moose attack",
      url: "https://example.net/sled-3",
      contentSnippet: "A moose attacked a sled-dog team on Feb. 9, 2022, in Anchorage, Alaska. The musher was shaken.",
      isoDate: "2022-02-12T12:00:00.000Z",
      source: "Wire",
      species: "moose",
    }),
  ];
  const glacier = [
    item({
      title: "Florida hiker killed in Glacier National Park bear attack",
      url: "https://example.net/glacier-fl-1",
      contentSnippet: "A Florida hiker was killed May 9 when a grizzly attacked on a trail in Glacier National Park, Montana.",
      isoDate: "2026-05-10T12:00:00.000Z",
      source: "AP",
    }),
    item({
      title: "Glacier NP: Florida man dies after grizzly mauling on Highline Trail",
      url: "https://example.net/glacier-fl-2",
      contentSnippet: "The Florida hiker killed May 9 in Glacier National Park was mauled on the Highline Trail.",
      isoDate: "2026-05-11T12:00:00.000Z",
      source: "Missoulian",
    }),
  ];
  const calves = [
    item({
      title: "Alaska man killed photographing moose calves",
      url: "https://example.net/calves-1",
      contentSnippet: "An Alaska man was killed while photographing moose calves near Anchorage.",
      isoDate: "2024-06-02T12:00:00.000Z",
      source: "ADN",
      species: "moose",
    }),
    item({
      title: "Photographer dies after moose attack while photographing moose calves",
      url: "https://example.net/calves-2",
      contentSnippet: "The Alaska man killed photographing moose calves was fatally attacked, officials said.",
      isoDate: "2024-06-03T12:00:00.000Z",
      source: "AP",
      species: "moose",
    }),
  ];
  const hunter = [
    item({
      title: "Brown bear mauls moose hunter in Alaska",
      url: "https://example.net/hunter-1",
      contentSnippet: "A brown bear attacked a moose hunter near Fairbanks, Alaska, on Sept. 14, 2026. The hunter survived.",
      isoDate: "2026-09-15T12:00:00.000Z",
      source: "ADN",
      species: "moose",
    }),
    item({
      title: "Alaska moose hunter injured in brown bear attack",
      url: "https://example.net/hunter-2",
      contentSnippet: "The moose hunter was mauled by a brown bear on September 14, 2026, near Fairbanks, Alaska, and survived.",
      isoDate: "2026-09-16T12:00:00.000Z",
      source: "KTUU",
      species: "moose",
    }),
    item({
      title: "Moose hunter survives brown bear mauling in Alaska",
      url: "https://example.net/hunter-3",
      contentSnippet: "A moose hunter survived after a brown bear attacked him near Fairbanks on Sept. 14, 2026.",
      isoDate: "2026-09-17T12:00:00.000Z",
      source: "Wire",
      species: "moose",
    }),
  ];
  const yukon = [
    item({
      title: "Yukon mother and daughter injured in bear attack",
      url: "https://example.net/yukon-1",
      contentSnippet: "A mother and daughter were injured in a bear attack near Whitehorse, Yukon, on June 1.",
      isoDate: "2026-06-02T12:00:00.000Z",
      source: "CBC",
    }),
    item({
      title: "Whitehorse: mother and daughter recovering after bear mauling",
      url: "https://example.net/yukon-2",
      contentSnippet: "The Yukon mother and daughter attacked June 1 near Whitehorse are recovering.",
      isoDate: "2026-06-03T12:00:00.000Z",
      source: "Whitehorse Star",
    }),
  ];
  const estes = [
    item({
      title: "Estes Park woman injured in moose attack",
      url: "https://example.net/estes-1",
      contentSnippet: "A woman was injured when a moose attacked in Estes Park, Colorado, on July 4.",
      isoDate: "2026-07-05T12:00:00.000Z",
      source: "Trail-Gazette",
      species: "moose",
    }),
    item({
      title: "Moose knocks down woman in Estes Park",
      url: "https://example.net/estes-2",
      contentSnippet: "The Estes Park woman injured in a July 4 moose attack is recovering.",
      isoDate: "2026-07-06T12:00:00.000Z",
      source: "Denver Post",
      species: "moose",
    }),
  ];
  const db = memoryDb();
  await processNewsItems([...sled, ...glacier, ...calves, ...hunter, ...yukon, ...estes], { enrich: false, dryRun: false, llmConcurrency: 1 }, db.deps);
  const sledRows = db.store.filter((r) => /sled/i.test(`${r.inc.title}\n${r.inc.summary}`));
  const glacierRows = db.store.filter((r) => /Glacier/i.test(r.inc.title) || /Florida hiker/i.test(r.inc.title));
  const calfRows = db.store.filter((r) => /moose calves/i.test(`${r.inc.title}\n${r.inc.summary}`));
  const hunterRows = db.store.filter((r) => /moose hunter/i.test(`${r.inc.title}\n${r.inc.summary}`) || /Brown bear mauls moose hunter/i.test(r.inc.title));
  assert(sledRows.length === 1 && sledRows[0].sources.length === 3, `Alaska sled-dog dupes → 1 (got ${sledRows.length} incidents, ${sledRows[0]?.sources.length} sources)`);
  assert(glacierRows.length === 1 && glacierRows[0].sources.length === 2, `Glacier Florida hiker clusters → 1 (got ${glacierRows.length})`);
  assert(calfRows.length === 1 && calfRows[0].sources.length === 2, `moose-calves photographer dupes → 1 incident / 2 sources (got ${calfRows.length} / ${calfRows[0]?.sources.length})`);
  assert(hunterRows.length === 1 && hunterRows[0].sources.length === 3, `Alaska brown bear vs moose hunter → 1 (got ${hunterRows.length})`);
  assert(hunterRows[0]?.inc.species === "bear", `moose hunter attack species is bear (got ${hunterRows[0]?.inc.species})`);
  assert(sledRows[0]?.inc.occurredAt?.startsWith("2022-02-09"), `sled-dog date is 2022-02-09 (got ${sledRows[0]?.inc.occurredAt})`);
  const yukonRows = db.store.filter((r) => /mother and daughter/i.test(`${r.inc.title}\n${r.inc.summary}`));
  const estesRows = db.store.filter((r) => /Estes Park/i.test(`${r.inc.title}\n${r.inc.summary}`));
  assert(yukonRows.length === 1 && yukonRows[0].sources.length === 2, `Yukon mother and daughter → 1 (got ${yukonRows.length})`);
  assert(estesRows.length === 1 && estesRows[0].sources.length === 2, `Estes Park woman → 1 (got ${estesRows.length})`);
}

function testTopicAndSeverityEdges() {
  assert(!classifyTopic("Moose attacks parked Mercedes in Anchorage", "A moose slammed into a parked Mercedes. No one was in the car.").isIncident, "moose vs Mercedes is non-incident");
  assert(!classifyTopic("Ticks found on a moose in Vermont", "Wildlife officials found ticks on a moose.").isIncident, "ticks-on-moose is non-incident");
  assert(!classifyTopic("College student accused of mass terror plot released to Vermont family", "").isIncident, "Vermont terror plot is non-incident");
  assert(!classifyTopic("Dog killed in moose attack on the trail", "A moose killed a dog on a hiking trail. The owner was not injured.").isIncident, "dog killed is non-incident");
  assert(
    classifyTopic("Bear chased teen up tree at Colorado resort", "A bear chased a teenager up a tree. The teen was not seriously hurt.").isIncident,
    "teen up tree is a human close-call incident",
  );
  assert(
    deriveSeverityFromTexts(["Cyclist survived moose attack in Anchorage and is recovering at home"]) === "injury",
    "surviving cyclist is not fatal",
  );
  assert(
    deriveSeverityFromTexts(["Dog killed in moose attack"], "fatal" as const) !== "fatal" ||
      !classifyTopic("Dog killed in moose attack", "A dog was killed.").isIncident,
    "dog killed is not human-fatal",
  );
  assert(deriveSpecies("Brown bear mauls moose hunter in Alaska") === "bear", "attacking species is bear not moose");
  assert(deriveSpecies("Grizzly attack while elk hunting near Gardiner") === "bear", "elk hunting does not become elk");
  const old = heuristicParse({
    title: "Look back: three years after moose attack, Anchorage musher still healing",
    url: "https://example.net/three-years-after",
    contentSnippet: "Three years after a moose attack on Feb. 9, 2022, the musher talks safety.",
    isoDate: "2025-02-09T12:00:00.000Z",
    species: "moose",
  });
  assert(old.topicFlag?.startsWith("non_incident"), `retrospective is flagged non-incident (got ${old.topicFlag})`);
  const dated = heuristicParse({
    title: "Alaska man killed photographing moose calves",
    url: "https://example.net/calves-date",
    contentSnippet: "An Alaska man was killed in 2024 while photographing moose calves near Anchorage.",
    isoDate: "2026-12-07T12:00:00.000Z",
    species: "moose",
  });
  assert(dated.occurredAt?.startsWith("2024"), `old-event year 2024 not publish date (got ${dated.occurredAt})`);
}

function testSeveritySanity() {
  assert(
    applySeveritySanity("fatal", "Family of college student who survived grizzly bear attack say they're hopeful") ===
      "injury",
    "survived cannot be fatal",
  );
  assert(
    applySeveritySanity("fatal", "The hunter is recovering in hospital after a bear attack") === "injury",
    "recovering/hospitalized cannot be fatal",
  );
  assert(
    applySeveritySanity("fatal", "Officials said he is in critical condition after the mauling") === "injury",
    "critical condition cannot be fatal",
  );
  assert(
    applySeveritySanity("fatal", "Grizzly mauled college student, 19, near Gardiner") === "injury",
    "mauled without a death is injury",
  );
  assert(
    applySeveritySanity("fatal", "Man killed in fatal grizzly attack near West Yellowstone") === "fatal",
    "explicit death stays fatal",
  );
  const survived = heuristicParse(HOAGLIN[2]);
  assert(survived.severity === "injury", "heuristic survived headline is injury");
  const utah = heuristicParse(HOAGLIN[0]);
  assert(utah.stateProvince === "MT", "heuristic uses attack state MT not treatment UT");
}

function testReportCoverage() {
  const many: NewsItem[] = Array.from({ length: 45 }, (_, i) => ({
    title: `Chicago Bears attack the Packers game ${i}`,
    url: `https://example.net/sports-${i}`,
    contentSnippet: "NFL football, no wildlife.",
    species: "bear" as const,
  }));
  return processNewsItems(
    many,
    { enrich: false, dryRun: true, llmConcurrency: 1 },
    memoryDb().deps,
  ).then((stats) => {
    assert(stats.samples.length === 45, `report keeps all 45 decisions (got ${stats.samples.length})`);
    assert(stats.samples.every((s) => s.action === "irrelevant"), "sports items are irrelevant");
  });
}

async function withTempDb<T>(fn: (db: PrismaClient, url: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-dedupe-"));
  const file = path.join(dir, "test.db");
  const url = `file:${file}`;
  execFileSync("npx", ["prisma", "db", "push", "--skip-generate", "--accept-data-loss"], {
    cwd: path.join(import.meta.dirname, ".."),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    return await fn(db, url);
  } finally {
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function seedHoaglinCopies(db: PrismaClient, count: number) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const item = HOAGLIN[i % HOAGLIN.length];
    const row = await db.incident.create({
      data: {
        slug: `hoaglin-copy-${i}`,
        title: item.title,
        species: "bear",
        severity: i % 2 === 0 ? "fatal" : "injury",
        summary: item.contentSnippet ?? item.title,
        sourceType: "news",
        country: "US",
        city: i === 1 ? "Yellowstone" : i === 0 ? "Gardiner" : null,
        stateProvince: i === 1 ? "WY" : i === 0 ? "UT" : "MT",
        occurredAt: new Date(item.isoDate ?? "2026-12-01"),
        publishedAt: new Date(item.isoDate ?? "2026-12-01"),
        dateEstimated: true,
        datePrecision: "unknown",
        dateDisplay: (item.isoDate ?? "").slice(0, 10),
        externalKey: `copy-${i}|${item.url}|${item.title}`.slice(0, 220),
        sources: {
          create: [{ url: `${item.url}?copy=${i}`, title: item.title, publisher: item.source }],
        },
      },
    });
    ids.push(row.id);
  }
  return ids;
}

async function testMergeScript() {
  await withTempDb(async (db) => {
    await seedHoaglinCopies(db, 5);
    const before = await db.incident.count();
    assert(before === 5, "temp db starts with 5 Hoaglin copies");

    const dry = await mergeDuplicateIncidents(db, { apply: false });
    assert(dry.dryRun === true, "default merge is dry-run");
    assert(dry.removed === 4 && dry.after === 1, "dry-run would merge 5 → 1");
    assert((await db.incident.count()) === 5, "dry-run does not delete rows");
    assert(dry.groups.length === 1 && dry.groups[0].size === 5, "dry-run prints the group");
    assert(dry.groups[0].members.length === 5, "dry-run lists every member");
    assert(dry.groups[0].members.every((m) => m.derived.severity && (m.derived.state || m.derived.places.length)), "members include re-derived fields");
    assert(Boolean(dry.groups[0].anchor), "cluster lists a matching anchor");

    const applied = await mergeDuplicateIncidents(db, { apply: true });
    assert(applied.dryRun === false, "apply writes");
    assert(applied.removed === 4 && applied.after === 1, "apply merges 5 → 1");
    const after = await db.incident.findMany({ include: { sources: true } });
    assert(after.length === 1, "one incident remains");
    assert(after[0].sources.length === 5, "all five sources moved");
    assert(after[0].severity === "injury", "merged severity is injury");
    assert(after[0].stateProvince === "MT", `merged state is MT (got ${after[0].stateProvince})`);
  });

  const refused = spawnSync(
    "npx",
    ["tsx", "scripts/merge-duplicate-incidents.ts", "--apply"],
    {
      encoding: "utf8",
      cwd: path.join(import.meta.dirname, ".."),
      env: { ...process.env, DATABASE_URL: "file:./unused-dedupe-test.db" },
    },
  );
  assert(refused.status === 2, `--apply without --backup-confirmed exits 2 (got ${refused.status})`);
  assert(/backup-confirmed/i.test(refused.stderr), "refusal mentions --backup-confirmed");
}

async function testJunkMergeScript() {
  await withTempDb(async (db) => {
    await db.incident.create({
      data: {
        slug: "mercedes-moose",
        title: "Moose attacks parked Mercedes in Anchorage",
        species: "moose",
        severity: "fatal",
        summary: "A moose slammed into a parked Mercedes. No one was in the car.",
        sourceType: "news",
        country: "US",
        city: "Anchorage",
        stateProvince: "AK",
        occurredAt: new Date("2026-12-07"),
        datePrecision: "unknown",
        dateDisplay: "2026-12-07",
        externalKey: "mercedes-moose",
        sources: { create: [{ url: "https://example.net/mercedes", title: "Moose attacks parked Mercedes in Anchorage" }] },
      },
    });
    await db.incident.create({
      data: {
        slug: "cyclist-survived",
        title: "Cyclist survives moose attack in Anchorage",
        species: "moose",
        severity: "fatal",
        summary: "A cyclist survived a moose attack in Anchorage and is recovering at home.",
        sourceType: "news",
        country: "US",
        city: "Anchorage",
        stateProvince: "AK",
        occurredAt: new Date("2026-12-01"),
        datePrecision: "unknown",
        dateDisplay: "2026-12-01",
        externalKey: "cyclist-survived",
        sources: { create: [{ url: "https://example.net/cyclist", title: "Cyclist survives moose attack in Anchorage" }] },
      },
    });
    const dry = await mergeDuplicateIncidents(db, { apply: false });
    assert(dry.nonIncidents.some((n) => /Mercedes/i.test(n.title)), "dry-run flags moose vs Mercedes");
    assert(dry.fieldCorrections.some((c) => /Cyclist survives/i.test(c.title) && c.changes.severity?.to === "injury"), "dry-run would correct surviving cyclist off fatal");
    const applied = await mergeDuplicateIncidents(db, { apply: true });
    const mercedes = await db.incident.findFirst({ where: { slug: "mercedes-moose" } });
    assert(mercedes?.topicFlag?.startsWith("non_incident"), "apply flags non-incident, does not delete it");
    const cyclist = await db.incident.findFirst({ where: { slug: "cyclist-survived" } });
    assert(cyclist?.severity === "injury", `applied cyclist severity is injury (got ${cyclist?.severity})`);
    assert(applied.removedNonIncidentIds.length === 0, "non-incidents not removed without flag");
  });
}

async function main() {
  testSeveritySanity();
  testTopicAndSeverityEdges();
  await testHoaglinPipeline();
  await testFalseMergesAndMisses();
  await testAlaskaAndGlacierDupes();
  await testDistinctAttacks();
  await testReportCoverage();
  await testMergeScript();
  await testJunkMergeScript();

  if (failed) {
    console.error(`${failed} incident-quality tests failed`);
    process.exit(1);
  }
  console.log("All incident-quality checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
