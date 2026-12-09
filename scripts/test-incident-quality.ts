import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { processNewsItems } from "../src/lib/ingest/pipeline";
import { heuristicParse } from "../src/lib/ingest/parse";
import { applySeveritySanity } from "../src/lib/ingest/quality";
import { mergeDuplicateIncidents } from "../src/lib/ingest/merge-duplicates";
import { createMemorySeenStore } from "../src/lib/ingest/seen";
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

const HOAGLIN: NewsItem[] = [
  {
    title: "Family shares update on 19-year-old Dawson Hoaglin after severe bear attack near Gardiner",
    url: "https://www.kbzk.com/news/hoaglin-family-update",
    contentSnippet:
      "Dawson Hoaglin, a 19-year-old college student, survived a grizzly attack while elk hunting near Gardiner in Park County, Montana, on Saturday, Nov. 28. He was treated in Utah for an eye socket fracture and optic nerve damage.",
    isoDate: "2026-12-02T15:00:00.000Z",
    source: "KBZK",
    species: "bear",
  },
  {
    title: "Grizzly mauled college student, 19, so severely that emergency call warned his 'face was torn off'",
    url: "https://nypost.com/2026/12/01/grizzly-mauled-college-student",
    contentSnippet:
      "A 19-year-old college student was mauled by a grizzly bear near Yellowstone. Family of Dawson Hoaglin say he survived the Nov. 28 attack.",
    isoDate: "2026-12-01T12:00:00.000Z",
    source: "NY Post",
    species: "bear",
  },
  {
    title: "Family of college student who survived grizzly bear attack say they're hopeful his vision will be restored",
    url: "https://abcnews.go.com/hoaglin-vision",
    contentSnippet:
      "The family of Dawson Hoaglin, the 19-year-old college student mauled by a grizzly near Gardiner, Montana, said they are hopeful his vision will be restored. He remains hospitalized.",
    isoDate: "2026-12-04T12:00:00.000Z",
    source: "ABC",
    species: "bear",
  },
  {
    title: "College student mauled by bear while hunting nearly had face torn off, officials say",
    url: "https://www.fox9.com/news/college-student-mauled-bear",
    contentSnippet:
      "A 19-year-old college student elk hunting near Gardiner, Montana, was mauled by a grizzly on Nov. 28 and survived.",
    isoDate: "2026-12-03T12:00:00.000Z",
    source: "FOX 9",
    species: "bear",
  },
  {
    title: "Teen mauled by grizzly bear in Montana",
    url: "https://example.net/teen-mauled-montana",
    contentSnippet:
      "The 19-year-old was elk hunting near Gardiner when a grizzly mauled him on Saturday. Dawson Hoaglin survived with serious injuries.",
    isoDate: "2026-11-30T12:00:00.000Z",
    source: "Wire",
    species: "bear",
  },
];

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
  assert(
    applySeveritySanity("fatal", "The hunter shot and killed the bear to stop the attack") !== "fatal",
    "hunter shot and killed the bear is not human fatal",
  );
  assert(
    applySeveritySanity("fatal", "he sustained significant but not life-threatening injuries") === "injury",
    "not life-threatening is injury",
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

async function main() {
  testSeveritySanity();
  await testHoaglinPipeline();
  await testDistinctAttacks();
  await testReportCoverage();
  await testMergeScript();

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
