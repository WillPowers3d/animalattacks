import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type SeenOutcome =
  | "upsert"
  | "new"
  | "duplicate-of"
  | "skip-dup"
  | "skip-prefilter"
  | "skipped-prefilter"
  | "irrelevant"
  | "skip-fuzzy"
  | "skip-seen"
  | "error";

export type SeenRecord = {
  urlKey: string;
  contentHash: string;
  firstSeenAt: string;
  lastSeenAt: string;
  outcome: SeenOutcome;
};

export type SeenStore = {
  lookup(urlKey: string): SeenRecord | undefined;
  record(urlKey: string, contentHash: string, outcome: SeenOutcome): void;
  persist(): void;
};

export function urlKeyFromUrl(url: string): string {
  return url.split("?")[0].toLowerCase();
}

export function contentHash(title: string, snippet = ""): string {
  return createHash("sha256").update(`${title}\n${snippet}`).digest("hex").slice(0, 16);
}

export function shouldSkipSeen(rec: SeenRecord | undefined, hash: string): boolean {
  return Boolean(rec && rec.contentHash === hash);
}

export function createMemorySeenStore(initial: SeenRecord[] = []): SeenStore {
  const map = new Map(initial.map((r) => [r.urlKey, r]));
  return {
    lookup: (k) => map.get(k),
    record(urlKey, hash, outcome) {
      const prev = map.get(urlKey);
      const now = new Date().toISOString();
      map.set(urlKey, {
        urlKey,
        contentHash: hash,
        firstSeenAt: prev?.firstSeenAt ?? now,
        lastSeenAt: now,
        outcome,
      });
    },
    persist() {},
  };
}

export function createJsonSeenStore(filePath: string): SeenStore {
  const map = new Map<string, SeenRecord>();
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as SeenRecord[];
    if (Array.isArray(parsed)) {
      for (const row of parsed) {
        if (row?.urlKey) map.set(row.urlKey, row);
      }
    }
  } catch {
    // missing or invalid — start empty
  }
  return {
    lookup: (k) => map.get(k),
    record(urlKey, hash, outcome) {
      const prev = map.get(urlKey);
      const now = new Date().toISOString();
      map.set(urlKey, {
        urlKey,
        contentHash: hash,
        firstSeenAt: prev?.firstSeenAt ?? now,
        lastSeenAt: now,
        outcome,
      });
    },
    persist() {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...map.values()], null, 2));
      fs.renameSync(tmp, filePath);
    },
  };
}

export function defaultSeenPath(): string {
  if (process.env.INGEST_SEEN_PATH) return process.env.INGEST_SEEN_PATH;
  const home = process.env.HOME ?? ".";
  const state = process.env.XDG_STATE_HOME ?? path.join(home, ".local/state");
  return path.join(state, "animalattacks", "seen.json");
}
