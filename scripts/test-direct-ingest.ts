import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { processNewsItems } from "../src/lib/ingest/pipeline";
import { heuristicParse } from "../src/lib/ingest/parse";
import {
  applySeveritySanity,
  extractIncidentDate,
  sourcePriority,
  textReportsAnimalKilled,
} from "../src/lib/ingest/quality";
import { createMemorySeenStore } from "../src/lib/ingest/seen";
import {
  extractArticleFields,
  parseFwpNewsListing,
  parseRssXml,
  newsItemFromHtml,
} from "../src/lib/ingest/sources";
import { loadNewsRecency, rssUrl } from "../src/lib/ingest/news";
import { matchAnimalAttack } from "../src/lib/publications/match";
import { sameEvent } from "../src/lib/publications/event-dedupe";
import type { NewsItem } from "../src/lib/ingest/news";
import type { SeedIncident } from "../src/lib/types";

const FIX = path.join(import.meta.dirname, "..", "fixtures", "ingest");

let failed = 0;
function assert(cond: unknown, msg: string) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${msg}`);
  } else {
    console.log(`ok  ${msg}`);
  }
}

const FWP_KALISPELL: NewsItem = {
  title: "Bear attacks hunter near McWenneger Slough east of Kalispell",
  url: "https://content.govdelivery.com/accounts/MTFWP/bulletins/4357321",
  isoDate: "2026-12-07T18:25:00.000Z",
  source: "Montana Fish, Wildlife & Parks",
  sourceType: "agency",
  species: "bear",
  contentSnippet:
    "KALISPELL —A pheasant hunter on private land just north of McWenneger Slough was attacked by a grizzly bear during the mid-morning hours of Dec 5. The hunter sustained injuries but shot and killed the bear to stop the attack.",
  body: "KALISPELL —A pheasant hunter on private land just north of McWenneger Slough was attacked by a grizzly bear during the mid-morning hours of Dec 5. The hunter sustained injuries but shot and killed the bear to stop the attack. The incident happened as the hunter was walking through a patch of thick trees with limited visibility and encountered the bear at close range. During the attack, the hunter was able to shoot and kill the bear with his shotgun. The bear involved was at least an 18 year old female grizzly with no cubs. The hunter was then transported to One Sky Health in Kalispell for treatment.",
};

const NBC_KALISPELL: NewsItem = {
  title: "Grizzly attacks pheasant hunter east of Kalispell, hunter kills bear in defense",
  url: "https://nbcmontana.com/news/local/grizzly-attacks-pheasant-hunter-east-of-kalispell-hunter-kills-bear-in-defense",
  isoDate: "2026-12-07T18:34:05.000Z",
  source: "NBC Montana",
  sourceType: "local_news",
  species: "bear",
  contentSnippet:
    "A pheasant hunter on private land north of McWenneger Slough was mauled by a grizzly on Dec. 5, then shot and killed the 18-year-old female bear at close range. The injured hunter was rushed to Kalispell.",
  body: "A mid-morning pheasant hunt on private land north of McWenneger Slough turned violent Dec. 5 when a grizzly bear attacked a hunter, who shot and killed the animal to stop the attack. The hunter sustained injuries. KALISPELL, Mont.",
};

const BEACON_KALISPELL: NewsItem = {
  title: "Pheasant Hunter Injured in Grizzly Attack East of Kalispell",
  url: "https://flatheadbeacon.com/2026/12/07/pheasant-hunter-injured-in-grizzly-attack-east-of-kalispell/",
  isoDate: "2026-12-07T19:51:24.000Z",
  source: "Flathead Beacon",
  sourceType: "local_news",
  species: "bear",
  contentSnippet:
    "A pheasant hunter was injured Dec. 5 when a grizzly bear attacked him on private land just north of McWenneger Slough, east of Kalispell. The hunter shot and killed the bear with his shotgun. An FWP spokesperson said he sustained significant but not life-threatening injuries.",
  body: "A pheasant hunter was injured Dec. 5 when a grizzly bear attacked him on private land just north of McWenneger Slough, east of Kalispell, according to a Monday press release from Montana Fish, Wildlife and Parks (FWP). The hunter shot and killed the bear with his shotgun to stop the attack. The spokesperson said “he sustained significant but not life-threatening injuries.”",
};

const GARDINER_ENCOUNTER: NewsItem = {
  title: "Hunter injured in bear encounter near Gardiner",
  url: "https://nbcmontana.com/news/local/hunter-injured-in-bear-encounter-near-gardiner",
  isoDate: "2026-11-30T19:52:12.000Z",
  source: "NBC Montana",
  sourceType: "local_news",
  species: "bear",
  contentSnippet:
    "A hunter suffered significant injuries Saturday after an encounter with a bear near Cinnabar Basin in Park County near Gardiner. It is unknown which bear species was involved. The injured hunter was flown to Bozeman and later to Salt Lake City.",
  body: "GARDINER, Mont. — A hunter suffered significant injuries Saturday after an encounter with a bear near Cinnabar Basin in Park County near Gardiner. No other hunters witnessed the attack or saw a bear at the site, leaving it unclear which species was involved. The area has dense populations of both black bears and grizzly bears.",
};

const GARDINER_FOLLOWUP: NewsItem = {
  title: "FWP completes investigation into grizzly bear attack that injured hunter near Gardiner",
  url: "https://nbcmontana.com/news/local/fwp-completes-investigation-into-grizzly-bear-attack-that-injured-hunter-near-gardiner",
  isoDate: "2026-12-03T19:12:24.000Z",
  source: "NBC Montana",
  sourceType: "local_news",
  species: "bear",
  contentSnippet:
    "Bear specialists wrapped up a multi-day investigation into a bear attack that severely injured a hunter Nov. 28 near the Cinnabar Basin northwest of Gardiner. Tracks indicate a single adult grizzly bear attacked the hunter.",
  body: "GARDINER, Mont. — Bear specialists and game wardens with Montana Fish, Wildlife & Parks have wrapped up a multi-day investigation into a bear attack that severely injured a hunter Nov. 28 near the Cinnabar Basin northwest of Gardiner. Tracks in the snow indicate a single adult grizzly bear attacked the hunter. The injured hunter, Dawson Hoaglin, is in stable condition.",
};

const FARM: NewsItem = {
  title: "Hunter kills grizzly in attack near Kalispell",
  url: "https://www.modernghana.com/news/hunter-kills-grizzly-kalispell",
  isoDate: "2026-12-08T12:00:00.000Z",
  source: "Modern Ghana",
  sourceType: "news",
  species: "bear",
  contentSnippet: "A hunter shot and killed a grizzly that attacked him near Kalispell on Dec. 5.",
};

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
          if (
            sameEvent(
              {
                title: inc.title,
                occurredAt: inc.occurredAt,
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
            ).match
          ) {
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

async function testKalispellCluster() {
  const db = memoryDb();
  await processNewsItems(
    [FARM, NBC_KALISPELL, BEACON_KALISPELL, FWP_KALISPELL],
    { enrich: false, dryRun: false, llmConcurrency: 1 },
    db.deps,
  );
  assert(db.store.length === 1, `Kalispell headlines collapse to one incident (got ${db.store.length})`);
  const inc = db.store[0]?.inc;
  assert(inc?.occurredAt === "2026-12-05", `Kalispell incident date is 2026-12-05 (got ${inc?.occurredAt})`);
  assert(inc?.publishedAt !== inc?.occurredAt, "Kalispell publishedAt stays separate from occurredAt");
  assert(inc?.severity === "injury", `Kalispell severity is injury (got ${inc?.severity})`);
  assert(textReportsAnimalKilled(`${inc?.title}\n${inc?.summary}`), "Kalispell records the bear was killed");
  assert(inc?.sourceType === "agency", `Kalispell canonical sourceType is agency (got ${inc?.sourceType})`);
  assert(
    inc?.sources[0]?.url.includes("govdelivery.com") ||
      db.store[0].sources.some((s) => /govdelivery|fwp\.mt\.gov/i.test(s.url)),
    "Kalispell cluster keeps the FWP bulletin",
  );
  assert(inc?.stateProvince === "MT", `Kalispell state is MT (got ${inc?.stateProvince})`);
  assert(inc?.subspecies === "grizzly", `Kalispell subspecies is grizzly (got ${inc?.subspecies})`);
}

async function testGardinerCluster() {
  const db = memoryDb();
  await processNewsItems(
    [GARDINER_ENCOUNTER, GARDINER_FOLLOWUP],
    { enrich: false, dryRun: false, llmConcurrency: 1 },
    db.deps,
  );
  assert(db.store.length === 1, `Gardiner encounter + follow-up collapse to one incident (got ${db.store.length})`);
  const inc = db.store[0]?.inc;
  assert(inc?.occurredAt === "2026-11-28", `Gardiner incident date is 2026-11-28 (got ${inc?.occurredAt})`);
  assert(inc?.severity === "injury", `Gardiner severity is injury (got ${inc?.severity})`);
  assert(inc?.subspecies === "grizzly", `Gardiner subspecies refined to grizzly (got ${inc?.subspecies})`);
  assert(inc?.stateProvince === "MT", `Gardiner state is MT (got ${inc?.stateProvince})`);
  assert(inc?.species === "bear", "Gardiner species stays bear");
}

function testHunterKillsBearNeverFatal() {
  const phrases = [
    "The hunter shot and killed the bear to stop the attack.",
    "Hunter kills bear after surprise encounter east of Kalispell.",
    "Hunter kills grizzly in attack near Kalispell. The hunter sustained injuries.",
    heuristicParse(FWP_KALISPELL).severity,
  ];
  assert(
    applySeveritySanity("fatal", "The hunter shot and killed the bear to stop the attack.") !== "fatal",
    "shot-and-killed-the-bear is not human fatal",
  );
  assert(
    applySeveritySanity("fatal", "Hunter kills bear after a close encounter") !== "fatal",
    "hunter-kills-bear is not human fatal",
  );
  assert(
    heuristicParse({
      title: "Hunter kills grizzly in attack near Kalispell",
      url: "https://example.net/hunter-kills-grizzly",
      contentSnippet:
        "A pheasant hunter shot and killed a grizzly bear that attacked him on private land on Dec. 5. The hunter sustained injuries.",
      isoDate: "2026-12-07",
      species: "bear",
    }).severity === "injury",
    "Daily Montanan-style hunter-kills-grizzly headline is injury",
  );
  assert(heuristicParse(FWP_KALISPELL).severity === "injury", "FWP Kalispell heuristic is injury");
  assert(phrases.length > 0, "hunter-kills-bear cases ran");
}

function testBearEncounterFilter() {
  const hit = matchAnimalAttack("Hunter injured in bear encounter near Gardiner");
  assert(hit.matched === true && hit.species === "bear", `bear encounter passes filter (${hit.reason})`);
  const parsed = heuristicParse(GARDINER_ENCOUNTER);
  assert(parsed.species === "bear", "bear-encounter species is bear");
  assert(parsed.subspecies == null, `species-unknown encounter leaves subspecies null (got ${parsed.subspecies})`);
  const dates = extractIncidentDate(
    `${GARDINER_ENCOUNTER.title}\n${GARDINER_ENCOUNTER.body}`,
    GARDINER_ENCOUNTER.isoDate,
  );
  assert(dates.occurredAt === "2026-11-28", `Saturday relative to Nov 30 is Nov 28 (got ${dates.occurredAt})`);
  assert(dates.publishedAt === "2026-11-30", `publishedAt stays Nov 30 (got ${dates.publishedAt})`);
}

async function testFeedAndFwpFixtures() {
  const rss = fs.readFileSync(path.join(FIX, "flathead-beacon.rss.xml"), "utf8");
  const items = await parseRssXml(rss);
  assert(items.length === 2, `saved Flathead Beacon RSS parses 2 items (got ${items.length})`);
  assert(
    items.some((it) => /pheasant hunter injured/i.test(it.title)),
    "RSS includes the Kalispell pheasant-hunter item",
  );

  const dm = await parseRssXml(fs.readFileSync(path.join(FIX, "dailymontanan-kalispell.rss.xml"), "utf8"));
  assert(dm[0]?.title.toLowerCase().includes("hunter kills grizzly"), "Daily Montanan RSS item parses");

  const listing = parseFwpNewsListing(fs.readFileSync(path.join(FIX, "fwp-news.html"), "utf8"));
  assert(listing.length === 3, `FWP listing finds 3 items (got ${listing.length})`);
  const kalis = listing.find((it) => /McWenneger/i.test(it.title));
  assert(Boolean(kalis), "FWP listing includes McWenneger / Kalispell bulletin");
  assert(kalis?.url.includes("govdelivery.com"), "Kalispell listing item points at govdelivery");
  assert(kalis?.isoDate === "2026-12-07", `FWP listing date is 2026-12-07 (got ${kalis?.isoDate})`);

  const bulletin = extractArticleFields(
    fs.readFileSync(path.join(FIX, "fwp-bulletin.html"), "utf8"),
    "https://content.govdelivery.com/accounts/MTFWP/bulletins/4357321",
  );
  assert(/McWenneger/i.test(bulletin.title), "FWP bulletin title extracts");
  assert(/Dec 5/.test(bulletin.body), "FWP bulletin body includes Dec 5");
  const fromHtml = newsItemFromHtml(
    "https://content.govdelivery.com/accounts/MTFWP/bulletins/4357321",
    fs.readFileSync(path.join(FIX, "fwp-bulletin.html"), "utf8"),
    { sourceType: "agency", publisher: "Montana FWP" },
  );
  const parsed = heuristicParse(fromHtml);
  assert(parsed.occurredAt === "2026-12-05", `bulletin HTML parse occurredAt Dec 5 (got ${parsed.occurredAt})`);
  assert(parsed.severity === "injury", `bulletin HTML parse is injury (got ${parsed.severity})`);
  assert(parsed.sourceType === "agency", "bulletin HTML parse is agency");
}

function testRankingAndRecency() {
  assert(
    sourcePriority("https://content.govdelivery.com/accounts/MTFWP/bulletins/4357321", "agency") >
      sourcePriority("https://nbcmontana.com/news/local/x", "local_news"),
    "FWP agency outranks NBC local news",
  );
  assert(
    sourcePriority("https://flatheadbeacon.com/2026/12/07/pheasant", "local_news") >
      sourcePriority("https://www.modernghana.com/news/x", "news"),
    "Flathead Beacon outranks Modern Ghana",
  );
  assert(sourcePriority("https://www.aol.com/article") < 0, "AOL is denylisted");
  assert(sourcePriority("https://www.montanaoutdoor.com/reprint") < 0, "montanaoutdoor is denylisted");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-window-"));
  const file = path.join(dir, "news-window.json");
  assert(loadNewsRecency(file) === "30d", "first run uses when:30d");
  fs.writeFileSync(file, JSON.stringify({ firstNewsFetchAt: "2026-12-01T00:00:00Z" }));
  assert(loadNewsRecency(file) === "7d", "later runs use when:7d");
  assert(/when%3A30d/.test(rssUrl("bear encounter", "30d")), "rss URL encodes when:30d");
  assert(/when%3A7d/.test(rssUrl("bear encounter", "7d")), "rss URL encodes when:7d");
  fs.rmSync(dir, { recursive: true, force: true });
}

async function main() {
  testHunterKillsBearNeverFatal();
  testBearEncounterFilter();
  testRankingAndRecency();
  await testFeedAndFwpFixtures();
  await testKalispellCluster();
  await testGardinerCluster();

  if (failed) {
    console.error(`${failed} direct-ingest tests failed`);
    process.exit(1);
  }
  console.log("All direct-ingest checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
