import { createFacebookFetcher, MOCK_POSTS, facebookToIncident } from "../src/lib/ingest/facebook";
import { processNewsItems } from "../src/lib/ingest/pipeline";
import { createMemorySeenStore } from "../src/lib/ingest/seen";
import type { NewsItem } from "../src/lib/ingest/news";
import type { SeedIncident } from "../src/lib/types";

let failed = 0;
function assert(cond: unknown, msg: string) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${msg}`);
  } else {
    console.log(`ok  ${msg}`);
  }
}

const attackItem: NewsItem = {
  title: "Grizzly bear attacks hiker near Bozeman, Montana",
  url: "https://example.com/news/bear-attack-1",
  contentSnippet: "A hiker was injured after a grizzly bear attack on a trail near Bozeman.",
  species: "bear",
};

const sportsItem: NewsItem = {
  title: "Chicago Bears attack the Packers' secondary in a Thursday night blowout",
  url: "https://example.com/news/bears-football",
  contentSnippet: "No wildlife involved.",
  species: "bear",
};

async function main() {
  {
    let llmCalls = 0;
    let persisted = 0;
    const stats = await processNewsItems(
      [attackItem],
      { enrich: true, dryRun: false, llmConcurrency: 1 },
      {
        cheapDuplicateExists: async () => true,
        findExisting: async () => {
          throw new Error("findExisting should not run when cheap dup hits");
        },
        enrich: async (inc) => {
          llmCalls += 1;
          return { incident: inc, used: true, failed: false };
        },
        persistNew: async () => {
          persisted += 1;
          return { id: "x" };
        },
        attachSources: async () => {},
        seen: createMemorySeenStore(),
      },
    );
    assert(llmCalls === 0, "already-in-DB item does not call the LLM");
    assert(persisted === 0, "duplicate is not persisted");
    assert(stats.skipped === 1 && stats.upserted === 0, "duplicate counted as skipped");
    assert(stats.samples[0]?.action === "skipped-prefilter", "duplicate action is skipped-prefilter");
  }

  {
    let llmCalls = 0;
    const seen = createMemorySeenStore();
    const first = await processNewsItems(
      [attackItem],
      { enrich: true, dryRun: true, llmConcurrency: 1 },
      {
        cheapDuplicateExists: async () => false,
        findExisting: async () => null,
        enrich: async (inc) => {
          llmCalls += 1;
          return { incident: inc, used: true, failed: false };
        },
        persistNew: async () => {
          throw new Error("dry-run must not persist");
        },
        attachSources: async () => {
          throw new Error("dry-run must not attach");
        },
        seen,
      },
    );
    assert(llmCalls === 1 && first.upserted === 1, "new attack item is enriched once");
    assert(first.samples[0]?.action === "new", "first pass action is new");

    const second = await processNewsItems(
      [attackItem],
      { enrich: true, dryRun: true, llmConcurrency: 1 },
      {
        cheapDuplicateExists: async () => false,
        findExisting: async () => null,
        enrich: async (inc) => {
          llmCalls += 1;
          return { incident: inc, used: true, failed: false };
        },
        persistNew: async () => {
          throw new Error("dry-run must not persist");
        },
        attachSources: async () => {
          throw new Error("dry-run must not attach");
        },
        seen,
      },
    );
    assert(llmCalls === 1, "seen-item cache skips LLM on the second pass");
    assert(second.skipped === 1 && second.samples[0]?.action === "skipped-prefilter", "second pass is skipped-prefilter");
  }

  {
    let llmCalls = 0;
    const stats = await processNewsItems(
      [sportsItem],
      { enrich: true, dryRun: true, llmConcurrency: 1 },
      {
        cheapDuplicateExists: async () => false,
        findExisting: async () => null,
        enrich: async (inc) => {
          llmCalls += 1;
          return { incident: inc, used: true, failed: false };
        },
        persistNew: async () => ({ id: "x" }),
        attachSources: async () => {},
        seen: createMemorySeenStore(),
      },
    );
    assert(llmCalls === 0, "prefilter drops sports before the LLM");
    assert(stats.samples[0]?.action === "irrelevant", "sports action is irrelevant");
  }

  {
    const skip = createFacebookFetcher({ env: {} });
    assert(skip.mode === "skip", "no token and no FACEBOOK_MODE=mock → skip");
    const posts = await skip.fetchPosts();
    assert(posts.length === 0, "skip fetcher returns no mock posts");

    const persisted: SeedIncident[] = [];
    for (const post of posts) {
      const inc = facebookToIncident(post);
      if (inc) persisted.push(inc);
    }
    assert(persisted.length === 0, "live run without mock flag persists no Facebook stubs");
  }

  {
    const mock = createFacebookFetcher({ env: { FACEBOOK_MODE: "mock" } });
    assert(mock.mode === "mock", "FACEBOOK_MODE=mock enables stubs");
    const posts = await mock.fetchPosts();
    assert(posts.length === MOCK_POSTS.length, "explicit mock returns labeled stubs");

    const dry = createFacebookFetcher({ env: {}, allowMock: true });
    assert(dry.mode === "mock", "dry-run allowMock enables stubs");
  }

  if (failed) {
    console.error(`${failed} ingest-order tests failed`);
    process.exit(1);
  }
  console.log("All ingest-order / mock-post-guard tests passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
