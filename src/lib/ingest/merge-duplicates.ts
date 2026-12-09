import type { PrismaClient } from "@prisma/client";
import { clusterEvents, type EventFields } from "../publications/event-dedupe";
import { preferIncidentFields, sourcePriority, type QualityFields } from "./quality";

export type MergeRow = EventFields & {
  id: string;
  slug: string;
  summary: string;
  severity: string;
  verified: boolean;
  createdAt: Date;
  publicationId: string | null;
  dateDisplay: string | null;
  datePrecision: string | null;
  dateEstimated: boolean | null;
  publishedAt: Date | null;
  subspecies: string | null;
  sourceCount: number;
};

export type MergeGroupReport = {
  keepId: string;
  keepTitle: string;
  dropIds: string[];
  dropTitles: string[];
  size: number;
};

export type MergeReport = {
  dryRun: boolean;
  before: number;
  after: number;
  removed: number;
  mergedClusters: number;
  groups: MergeGroupReport[];
};

function keeperRank(row: MergeRow): number {
  let n = 0;
  n += Math.max(
    sourcePriority(row.urls?.[0] ?? "", row.sourceType),
    ...(row.urls ?? []).map((u) => sourcePriority(u, row.sourceType)),
  );
  if (row.sourceType === "ammoland") n += 20;
  if (row.verified) n += 40;
  if (row.sourceType === "agency") n += 15;
  if (row.sourceType === "local_news") n += 10;
  if (row.occurredAt && !row.dateEstimated) n += 15;
  else if (row.occurredAt) n += 5;
  if (row.stateProvince) n += 8;
  if (row.victimName) n += 10;
  n += Math.min(10, row.sourceCount);
  // Prefer earliest createdAt among equally good dossiers.
  n -= row.createdAt.getTime() / 1e15;
  return n;
}

function asMergeRow(
  r: {
    id: string;
    slug: string;
    title: string;
    summary: string;
    severity: string;
    occurredAt: Date | null;
    publishedAt: Date | null;
    dateEstimated: boolean | null;
    dateDisplay: string | null;
    datePrecision: string;
    city: string | null;
    stateProvince: string | null;
    country: string;
    species: string;
    subspecies: string | null;
    sourceType: string;
    verified: boolean;
    createdAt: Date;
    publicationId: string | null;
    sources: { url: string }[];
  },
): MergeRow {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    summary: r.summary,
    severity: r.severity,
    occurredAt: r.occurredAt,
    publishedAt: r.publishedAt,
    dateEstimated: r.dateEstimated,
    dateDisplay: r.dateDisplay,
    datePrecision: r.datePrecision,
    city: r.city,
    stateProvince: r.stateProvince,
    country: r.country,
    species: r.species,
    subspecies: r.subspecies,
    sourceType: r.sourceType,
    verified: r.verified,
    createdAt: r.createdAt,
    publicationId: r.publicationId,
    urls: r.sources.map((s) => s.url),
    sourceCount: r.sources.length,
  };
}

export async function loadMergeRows(db: PrismaClient): Promise<MergeRow[]> {
  const rows = await db.incident.findMany({
    where: { sourceType: { not: "ammoland" } },
    include: { sources: { select: { url: true } } },
  });
  return rows.map(asMergeRow);
}

export function planDuplicateMerges(rows: MergeRow[]): { keep: MergeRow; drop: MergeRow[] }[] {
  const clusters = clusterEvents(rows);
  const plans: { keep: MergeRow; drop: MergeRow[] }[] = [];
  for (const group of clusters) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) => keeperRank(b) - keeperRank(a));
    plans.push({ keep: ranked[0], drop: ranked.slice(1) });
  }
  return plans;
}

async function applyPlan(
  db: PrismaClient,
  keep: MergeRow,
  drop: MergeRow[],
): Promise<void> {
  let merged: QualityFields = {
    title: keep.title,
    summary: keep.summary,
    severity: keep.severity,
    city: keep.city ?? null,
    stateProvince: keep.stateProvince ?? null,
    country: keep.country ?? "US",
    occurredAt: keep.occurredAt ?? null,
    dateDisplay: keep.dateDisplay,
    datePrecision: keep.datePrecision,
    dateEstimated: keep.dateEstimated,
    publishedAt: keep.publishedAt,
    subspecies: keep.subspecies,
  };
  for (const extra of drop) {
    merged = preferIncidentFields(merged, {
      title: extra.title,
      summary: extra.summary,
      severity: extra.severity,
      city: extra.city ?? null,
      stateProvince: extra.stateProvince ?? null,
      country: extra.country ?? "US",
      occurredAt: extra.occurredAt ?? null,
      dateDisplay: extra.dateDisplay,
      datePrecision: extra.datePrecision,
      dateEstimated: extra.dateEstimated,
      publishedAt: extra.publishedAt,
      subspecies: extra.subspecies,
    });
    const extraRow = await db.incident.findUnique({
      where: { id: extra.id },
      include: { sources: true },
    });
    if (!extraRow) continue;
    for (const s of extraRow.sources) {
      const exists = await db.source.findFirst({
        where: { incidentId: keep.id, url: s.url },
        select: { id: true },
      });
      if (exists) continue;
      await db.source.update({
        where: { id: s.id },
        data: { incidentId: keep.id },
      });
    }
    if (!keep.publicationId && extraRow.publicationId) {
      await db.incident.update({
        where: { id: keep.id },
        data: { publicationId: extraRow.publicationId },
      });
    }
    await db.incident.delete({ where: { id: extra.id } });
  }
  await db.incident.update({
    where: { id: keep.id },
    data: {
      title: merged.title,
      summary: merged.summary,
      severity: merged.severity,
      city: merged.city ?? undefined,
      stateProvince: merged.stateProvince ?? undefined,
      country: merged.country,
      occurredAt: merged.occurredAt
        ? merged.occurredAt instanceof Date
          ? merged.occurredAt
          : new Date(merged.occurredAt)
        : undefined,
      publishedAt: merged.publishedAt
        ? merged.publishedAt instanceof Date
          ? merged.publishedAt
          : new Date(merged.publishedAt)
        : undefined,
      dateEstimated: merged.dateEstimated ?? undefined,
      dateDisplay: merged.dateDisplay ?? undefined,
      datePrecision: merged.datePrecision ?? keep.datePrecision ?? "unknown",
      subspecies: merged.subspecies ?? undefined,
    },
  });
}

export async function mergeDuplicateIncidents(
  db: PrismaClient,
  opts: { apply: boolean },
): Promise<MergeReport> {
  const rows = await loadMergeRows(db);
  const before = rows.length;
  const plans = planDuplicateMerges(rows);
  const groups: MergeGroupReport[] = plans.map((p) => ({
    keepId: p.keep.id,
    keepTitle: p.keep.title,
    dropIds: p.drop.map((d) => d.id),
    dropTitles: p.drop.map((d) => d.title),
    size: p.drop.length + 1,
  }));
  let removed = 0;
  if (opts.apply) {
    for (const plan of plans) {
      await applyPlan(db, plan.keep, plan.drop);
      removed += plan.drop.length;
    }
  } else {
    removed = plans.reduce((n, p) => n + p.drop.length, 0);
  }
  return {
    dryRun: !opts.apply,
    before,
    after: before - removed,
    removed,
    mergedClusters: plans.length,
    groups,
  };
}
