import { prisma } from "../prisma";
import { geocodeIncident, offsetCoord } from "../geo";
import { dedupeKey, makeExternalKey, makeSlug } from "../incident-utils";
import { finalizeIncidentQuality, preferIncidentFields } from "./quality";
import { extractPlaces, reprintPathKey, sameEvent } from "../publications/event-dedupe";
import type { SeedIncident } from "../types";

async function withBusyRetry<T>(fn: () => Promise<T>, tries = 6): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!/busy|locked|database is locked/i.test(msg)) throw err;
      await new Promise((r) => setTimeout(r, 80 * (i + 1)));
    }
  }
  throw last;
}

export type ExistingIncident = {
  id: string;
  title: string;
  summary?: string;
  occurredAt: Date | null;
  publishedAt?: Date | null;
  dateEstimated?: boolean | null;
  dateDisplay?: string | null;
  datePrecision?: string | null;
  city: string | null;
  stateProvince: string | null;
  country: string;
  species: string;
  sourceType: string;
  slug: string;
  severity?: string;
  subspecies?: string | null;
};

export async function alreadyExists(inc: SeedIncident) {
  return Boolean(await findExistingIncident(inc));
}

/** Exact URL / canonical URL / externalKey only — no fuzzy match. Run this before the LLM. */
export async function cheapDuplicateExists(inc: SeedIncident): Promise<boolean> {
  return withBusyRetry(() => cheapDuplicateExistsOnce(inc));
}

async function cheapDuplicateExistsOnce(inc: SeedIncident): Promise<boolean> {
  const url = inc.sources[0]?.url;
  if (url) {
    const byUrl = await prisma.source.findFirst({
      where: { url },
      select: { id: true },
    });
    if (byUrl) return true;
    const canonical = url.split("?")[0];
    if (canonical !== url) {
      const byCanon = await prisma.source.findFirst({
        where: { url: canonical },
        select: { id: true },
      });
      if (byCanon) return true;
    }
  }
  const key = makeExternalKey(inc);
  const byKey = await prisma.incident.findUnique({ where: { externalKey: key }, select: { id: true } });
  return Boolean(byKey);
}

export async function pingDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

/** Mark IngestRun rows left unfinished for more than 24h so they don't pile up. */
export async function abandonStaleIngestRuns(maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  const cutoff = new Date(Date.now() - maxAgeMs);
  const result = await prisma.ingestRun.updateMany({
    where: { finishedAt: null, startedAt: { lt: cutoff } },
    data: {
      finishedAt: new Date(),
      errors: "abandoned: unfinished for more than 24h",
    },
  });
  return result.count;
}

export async function findExistingIncident(inc: SeedIncident): Promise<ExistingIncident | null> {
  return withBusyRetry(() => findExistingIncidentOnce(inc));
}

async function findExistingIncidentOnce(inc: SeedIncident): Promise<ExistingIncident | null> {
  const select = {
    id: true,
    title: true,
    summary: true,
    occurredAt: true,
    publishedAt: true,
    dateEstimated: true,
    dateDisplay: true,
    datePrecision: true,
    city: true,
    stateProvince: true,
    country: true,
    species: true,
    sourceType: true,
    slug: true,
    severity: true,
    subspecies: true,
  } as const;

  const url = inc.sources[0]?.url;
  if (url) {
    const byUrl = await prisma.source.findFirst({
      where: { url },
      select: { incident: { select } },
    });
    if (byUrl?.incident) return byUrl.incident;
    const canonical = url.split("?")[0];
    if (canonical !== url) {
      const byCanon = await prisma.source.findFirst({
        where: { url: canonical },
        select: { incident: { select } },
      });
      if (byCanon?.incident) return byCanon.incident;
    }
    const pathKey = reprintPathKey(url);
    if (pathKey) {
      const pathHits = await prisma.source.findMany({
        where: { url: { contains: pathKey } },
        take: 8,
        select: { url: true, incident: { select } },
      });
      const hit = pathHits.find((row) => reprintPathKey(row.url) === pathKey);
      if (hit?.incident) return hit.incident;
    }
  }

  const key = makeExternalKey(inc);
  const byKey = await prisma.incident.findUnique({ where: { externalKey: key }, select });
  if (byKey) return byKey;

  if (inc.occurredAt && inc.title) {
    const date = new Date(inc.occurredAt);
    const start = new Date(date);
    start.setUTCHours(0, 0, 0, 0);
    const end = new Date(date);
    end.setUTCHours(23, 59, 59, 999);
    const sameDay = await prisma.incident.findMany({
      where: {
        occurredAt: { gte: start, lte: end },
        city: inc.city ?? undefined,
        stateProvince: inc.stateProvince ?? undefined,
      },
      select,
    });
    const incoming = dedupeKey({
      title: inc.title,
      occurredAt: inc.occurredAt,
      city: inc.city,
      stateProvince: inc.stateProvince,
    });
    const exact = sameDay.find(
      (row) =>
        dedupeKey({
          title: row.title,
          occurredAt: row.occurredAt,
          city: row.city,
          stateProvince: row.stateProvince,
        }) === incoming,
    );
    if (exact) return exact;
  }

  return findFuzzyEvent(inc, select);
}

async function findFuzzyEvent(
  inc: SeedIncident,
  select: {
    id: true;
    title: true;
    summary: true;
    occurredAt: true;
    publishedAt: true;
    dateEstimated: true;
    dateDisplay: true;
    datePrecision: true;
    city: true;
    stateProvince: true;
    country: true;
    species: true;
    sourceType: true;
    slug: true;
    severity: true;
    subspecies: true;
  },
): Promise<ExistingIncident | null> {
  const date = inc.occurredAt ? new Date(inc.occurredAt) : null;
  const windowStart = date ? new Date(date.getTime() - 14 * 86_400_000) : null;
  const windowEnd = date ? new Date(date.getTime() + 14 * 86_400_000) : null;
  const places = extractPlaces(inc.title, inc.city);
  const where: {
    species?: { in: string[] };
    country?: string;
    OR?: Array<Record<string, unknown>>;
  } = { species: { in: ["bear", "moose", "elk", "mountain_lion", "other"] } };
  if (inc.country) where.country = inc.country;
  const or: Array<Record<string, unknown>> = [];
  if (date && windowStart && windowEnd) {
    or.push({ occurredAt: { gte: windowStart, lte: windowEnd } });
    or.push({ occurredAt: null });
  }
  if (inc.stateProvince) or.push({ stateProvince: inc.stateProvince });
  if (places[0]) or.push({ title: { contains: places[0].split(" ")[0] } });
  if (or.length) where.OR = or;

    const candidates = await prisma.incident.findMany({
    where,
    select: { ...select, sources: { select: { url: true, title: true } }, topicFlag: true },
    take: 250,
    orderBy: { createdAt: "desc" },
  });

  const incoming = {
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
    sourceTitles: inc.sources.map((s) => s.title).filter((t): t is string => Boolean(t)),
  };

  for (const row of candidates) {
    if (row.topicFlag?.startsWith("non_incident")) continue;
    const hit = sameEvent(incoming, {
      title: row.title,
      occurredAt: row.occurredAt,
      publishedAt: row.publishedAt,
      city: row.city,
      stateProvince: row.stateProvince,
      country: row.country,
      species: row.species,
      sourceType: row.sourceType,
      urls: row.sources.map((s) => s.url),
      summary: row.summary,
      sourceTitles: row.sources.map((s) => s.title).filter((t): t is string => Boolean(t)),
    });
    if (hit.match) {
      return {
        id: row.id,
        title: row.title,
        summary: row.summary,
        occurredAt: row.occurredAt,
        publishedAt: row.publishedAt,
        dateEstimated: row.dateEstimated,
        dateDisplay: row.dateDisplay,
        datePrecision: row.datePrecision,
        city: row.city,
        stateProvince: row.stateProvince,
        country: row.country,
        species: row.species,
        sourceType: row.sourceType,
        slug: row.slug,
        severity: row.severity,
        subspecies: row.subspecies,
      };
    }
  }
  return null;
}

export async function attachSources(
  incidentId: string,
  sources: SeedIncident["sources"],
) {
  for (const s of sources) {
    const exists = await prisma.source.findFirst({
      where: { incidentId, url: s.url },
      select: { id: true },
    });
    if (exists) continue;
    await prisma.source.create({
      data: {
        incidentId,
        url: s.url,
        title: s.title ?? null,
        publisher: s.publisher ?? null,
      },
    });
  }
}

function incomingPlaceIsBetter(existing: ExistingIncident, inc: SeedIncident): boolean {
  const incomingPlaces = extractPlaces(inc.title, inc.city);
  if (!incomingPlaces.length || !inc.city) return false;
  const existingInTitle = extractPlaces(existing.title, existing.city);
  if (existingInTitle.some((p) => incomingPlaces.includes(p))) return false;
  return incomingPlaces.some(
    (p) =>
      (inc.city ? p.includes(inc.city.toLowerCase()) : false) || inc.title.toLowerCase().includes(p),
  );
}

export function withCoords(inc: SeedIncident): SeedIncident {
  if (inc.lat != null && inc.lng != null) return inc;
  const geo = offsetCoord(geocodeIncident(inc), `${inc.title}${inc.occurredAt ?? ""}`);
  return { ...inc, lat: geo.lat, lng: geo.lng };
}

export async function persistIncident(inc: SeedIncident) {
  return withBusyRetry(() => persistIncidentOnce(inc));
}

export async function persistOrMerge(
  inc: SeedIncident,
): Promise<{ action: "created" | "merged" | "skipped"; id: string; slug?: string }> {
  const located0 = withCoords(finalizeIncidentQuality(inc));
  if (located0.topicFlag?.startsWith("non_incident")) {
    return { action: "skipped", id: "", slug: undefined };
  }
  const existing = await findExistingIncident(located0);
  if (existing) {
    await attachSources(existing.id, located0.sources);
    const located = located0;
    const merged = preferIncidentFields(
      {
        title: existing.title,
        summary: existing.summary ?? "",
        severity: existing.severity ?? located.severity,
        city: existing.city,
        stateProvince: existing.stateProvince,
        country: existing.country,
        occurredAt: existing.occurredAt,
        dateDisplay: existing.dateDisplay ?? null,
        datePrecision: existing.datePrecision ?? null,
        dateEstimated: existing.dateEstimated ?? null,
        publishedAt: existing.publishedAt ?? null,
        subspecies: existing.subspecies ?? null,
        species: existing.species,
      },
      {
        title: located.title,
        summary: located.summary,
        severity: located.severity,
        city: located.city ?? null,
        stateProvince: located.stateProvince ?? null,
        country: located.country,
        occurredAt: located.occurredAt ?? null,
        dateDisplay: located.dateDisplay ?? null,
        datePrecision: located.datePrecision ?? null,
        dateEstimated: located.dateEstimated ?? null,
        publishedAt: located.publishedAt ?? null,
        subspecies: located.subspecies ?? null,
        species: located.species,
      },
    );
    const placeBetter = incomingPlaceIsBetter(existing, located) && located.city;
    await prisma.incident.update({
      where: { id: existing.id },
      data: {
        title: merged.title,
        summary: merged.summary,
        severity: merged.severity,
        city: merged.city ?? existing.city ?? undefined,
        stateProvince: merged.stateProvince ?? existing.stateProvince ?? undefined,
        lat: placeBetter ? located.lat ?? undefined : undefined,
        lng: placeBetter ? located.lng ?? undefined : undefined,
        occurredAt: merged.occurredAt
          ? merged.occurredAt instanceof Date
            ? merged.occurredAt
            : new Date(merged.occurredAt)
          : existing.occurredAt ?? undefined,
        publishedAt: merged.publishedAt
          ? merged.publishedAt instanceof Date
            ? merged.publishedAt
            : new Date(merged.publishedAt)
          : existing.publishedAt ?? undefined,
        dateEstimated: merged.dateEstimated ?? undefined,
        dateDisplay: merged.dateDisplay ?? existing.dateDisplay ?? undefined,
        datePrecision: merged.datePrecision ?? existing.datePrecision ?? "unknown",
        subspecies: merged.subspecies ?? existing.subspecies ?? undefined,
        species: merged.species ?? located.species,
        topicFlag: merged.topicFlag ?? undefined,
        publicationId: inc.publicationId ?? undefined,
      },
    });
    return { action: "merged", id: existing.id, slug: existing.slug };
  }
  const row = await persistIncident(located0);
  return { action: "created", id: row.id, slug: row.slug };
}

async function persistIncidentOnce(inc: SeedIncident) {
  const located = withCoords(inc);
  const externalKey = makeExternalKey(located);
  const slug = makeSlug(located.title, located.occurredAt, externalKey);
  const data = {
    slug,
    title: located.title,
    species: located.species,
    topicFlag: located.topicFlag ?? null,
    subspecies: located.subspecies ?? null,
    occurredAt: located.occurredAt ? new Date(located.occurredAt) : null,
    publishedAt: located.publishedAt ? new Date(located.publishedAt) : null,
    dateEstimated: located.dateEstimated ?? null,
    datePrecision: located.datePrecision ?? "unknown",
    dateDisplay: located.dateDisplay ?? null,
    city: located.city ?? null,
    region: located.region ?? null,
    stateProvince: located.stateProvince ?? null,
    country: located.country,
    lat: located.lat ?? null,
    lng: located.lng ?? null,
    severity: located.severity,
    summary: located.summary,
    sourceType: inc.sourceType,
    verified: inc.verified ?? false,
    firearmType: inc.firearmType ?? null,
    caliber: inc.caliber ?? null,
    shotsFired: inc.shotsFired ?? null,
    defenseOutcome: inc.defenseOutcome ?? null,
    combinationDefense: inc.combinationDefense ?? false,
    attribution: inc.attribution ?? null,
    publicationId: inc.publicationId ?? null,
    externalKey,
  };
  const row = await prisma.incident.upsert({
    where: { externalKey },
    create: {
      ...data,
      sources: {
        create: inc.sources.map((s) => ({
          url: s.url,
          title: s.title ?? null,
          publisher: s.publisher ?? null,
        })),
      },
    },
    update: {
      title: data.title,
      summary: data.summary,
      lat: data.lat,
      lng: data.lng,
      city: data.city,
      stateProvince: data.stateProvince,
      publicationId: data.publicationId ?? undefined,
      updatedAt: new Date(),
    },
  });
  return row;
}
