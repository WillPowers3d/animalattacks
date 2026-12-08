import fs from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { clusterEventsWithMeta, type EventFields } from "../publications/event-dedupe";
import { deriveIncidentFields, type DerivedIncident } from "./derive";
import { isPlaceholderJan1, preferIncidentFields, type QualityFields } from "./quality";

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
  topicFlag: string | null;
  sourceTitles: string[];
};

export type MemberReport = {
  id: string;
  title: string;
  stored: { species: string | null; state: string | null; date: string | null; severity: string };
  derived: { species: string | null; state: string | null; date: string | null; severity: string; places: string[] };
};

export type MergeGroupReport = {
  keepId: string;
  keepTitle: string;
  dropIds: string[];
  dropTitles: string[];
  size: number;
  anchor: string;
  members: MemberReport[];
};

export type FieldCorrection = {
  id: string;
  title: string;
  changes: Record<string, { from: string | null; to: string | null }>;
};

export type NonIncidentFlag = {
  id: string;
  title: string;
  reason: string;
};

export type MergeReport = {
  dryRun: boolean;
  before: number;
  after: number;
  removed: number;
  mergedClusters: number;
  groups: MergeGroupReport[];
  fieldCorrections: FieldCorrection[];
  nonIncidents: NonIncidentFlag[];
  removedNonIncidentIds: string[];
  sourcesReattached: number;
  duplicateUrlsOnKeep: { url: string; fromId: string; keepId: string }[];
  reportPath: string | null;
};

function keeperRank(row: MergeRow, derived: DerivedIncident): number {
  let n = 0;
  if (row.sourceType === "ammoland") n += 100;
  if (row.verified) n += 40;
  if (row.sourceType === "agency") n += 20;
  if (derived.occurredAt && !derived.dateEstimated) n += 15;
  else if (derived.occurredAt) n += 5;
  if (derived.stateProvince) n += 8;
  if (derived.victim.name) n += 10;
  n += Math.min(10, row.sourceCount);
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
    topicFlag: string | null;
    sources: { url: string; title: string | null }[];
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
    topicFlag: r.topicFlag,
    urls: r.sources.map((s) => s.url),
    sourceCount: r.sources.length,
    sourceTitles: r.sources.map((s) => s.title).filter((t): t is string => Boolean(t)),
  };
}

function dayOf(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : String(value);
}

function deriveRow(row: MergeRow): DerivedIncident {
  return deriveIncidentFields({
    title: row.title,
    summary: row.summary,
    publishedAt: row.publishedAt,
    sources: row.sourceTitles.map((title) => ({ title })),
  });
}

function memberReport(row: MergeRow, derived: DerivedIncident): MemberReport {
  return {
    id: row.id,
    title: row.title,
    stored: {
      species: row.species ?? null,
      state: row.stateProvince ?? null,
      date: dayOf(row.occurredAt),
      severity: row.severity,
    },
    derived: {
      species: derived.species,
      state: derived.stateProvince,
      date: derived.occurredAt,
      severity: derived.severity,
      places: derived.places,
    },
  };
}

export async function loadMergeRows(db: PrismaClient): Promise<MergeRow[]> {
  const rows = await db.incident.findMany({
    where: { sourceType: { not: "ammoland" } },
    include: { sources: { select: { url: true, title: true } } },
  });
  return rows.map(asMergeRow);
}

function correctionFor(row: MergeRow, derived: DerivedIncident): FieldCorrection | null {
  const changes: FieldCorrection["changes"] = {};
  const storedDay = dayOf(row.occurredAt);
  const derivedDay = derived.occurredAt;
  const pairs: [string, string | null, string | null][] = [
    ["species", row.species ?? null, derived.species],
    ["stateProvince", row.stateProvince ?? null, derived.stateProvince],
    ["severity", row.severity, derived.severity],
  ];
  for (const [field, from, to] of pairs) {
    if (to && from !== to) changes[field] = { from, to };
  }
  if (derivedDay && storedDay !== derivedDay) {
    changes.occurredAt = { from: storedDay, to: derivedDay };
  } else if (isPlaceholderJan1(storedDay) && storedDay !== derivedDay) {
    changes.occurredAt = { from: storedDay, to: derivedDay };
  }
  if (derived.dateEstimated !== Boolean(row.dateEstimated) && (derivedDay || derived.dateDisplay)) {
    changes.dateEstimated = { from: String(row.dateEstimated), to: String(derived.dateEstimated) };
  }
  if (!Object.keys(changes).length) return null;
  return { id: row.id, title: row.title, changes };
}

export type MergeOpts = {
  apply: boolean;
  removeNonIncidents?: boolean;
  reportPath?: string | null;
};

export function planDuplicateMerges(rows: MergeRow[]): {
  keep: MergeRow;
  drop: MergeRow[];
  derived: DerivedIncident[];
  anchor: string;
}[] {
  const clusters = clusterEventsWithMeta(rows);
  const plans: { keep: MergeRow; drop: MergeRow[]; derived: DerivedIncident[]; anchor: string }[] = [];
  for (const group of clusters) {
    if (group.members.length < 2) continue;
    if (group.members.every((_, i) => !group.derived[i].topic.isIncident)) continue;
    const ranked = group.members
      .map((row, i) => ({ row, derived: group.derived[i], rank: keeperRank(row, group.derived[i]) }))
      .sort((a, b) => b.rank - a.rank);
    plans.push({
      keep: ranked[0].row,
      drop: ranked.slice(1).map((r) => r.row),
      derived: ranked.map((r) => r.derived),
      anchor: group.anchor,
    });
  }
  return plans;
}

function qualityFromDerived(row: MergeRow, derived: DerivedIncident): QualityFields {
  return {
    title: row.title,
    summary: row.summary,
    severity: derived.severity,
    city: derived.city,
    stateProvince: derived.stateProvince,
    country: derived.country,
    occurredAt: derived.occurredAt,
    dateDisplay: derived.dateDisplay,
    datePrecision: derived.dateEstimated ? (derived.dateDisplay && /^\d{4}$/.test(derived.dateDisplay) ? "year" : "unknown") : "exact",
    dateEstimated: derived.dateEstimated,
    publishedAt: derived.publishedAt ?? row.publishedAt,
    subspecies: derived.subspecies ?? row.subspecies,
    species: derived.species ?? row.species,
    topicFlag: derived.topic.isIncident ? row.topicFlag : `non_incident:${derived.topic.reason}`,
  };
}

async function applyPlan(
  db: PrismaClient,
  keep: MergeRow,
  drop: MergeRow[],
  derived: DerivedIncident[],
  urlDupes: MergeReport["duplicateUrlsOnKeep"],
): Promise<{ merged: QualityFields; sourcesReattached: number }> {
  let merged = qualityFromDerived(keep, derived[0]);
  let sourcesReattached = 0;
  for (let i = 0; i < drop.length; i++) {
    const extra = drop[i];
    const extraFields = qualityFromDerived(extra, derived[i + 1]);
    merged = preferIncidentFields(merged, extraFields);
    merged = { ...merged, title: keep.title, summary: keep.summary };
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
      if (exists) {
        urlDupes.push({ url: s.url, fromId: extra.id, keepId: keep.id });
      }
      await db.source.update({
        where: { id: s.id },
        data: { incidentId: keep.id },
      });
      sourcesReattached += 1;
    }
    if (!keep.publicationId && extraRow.publicationId) {
      await db.incident.update({
        where: { id: keep.id },
        data: { publicationId: extraRow.publicationId },
      });
    }
    await db.incident.delete({ where: { id: extra.id } });
  }
  const occurredAt =
    merged.occurredAt && !/^(?:19|20)\d{2}-01-01$/.test(
      merged.occurredAt instanceof Date ? merged.occurredAt.toISOString().slice(0, 10) : String(merged.occurredAt).slice(0, 10),
    )
      ? merged.occurredAt
      : null;
  await db.incident.update({
    where: { id: keep.id },
    data: {
      title: keep.title,
      summary: keep.summary,
      severity: merged.severity,
      city: merged.city ?? undefined,
      stateProvince: merged.stateProvince ?? undefined,
      country: merged.country,
      species: merged.species ?? keep.species ?? "other",
      occurredAt: occurredAt
        ? occurredAt instanceof Date
          ? occurredAt
          : new Date(occurredAt)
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
      topicFlag: merged.topicFlag ?? undefined,
    },
  });
  return { merged, sourcesReattached };
}

function writeReport(report: MergeReport, reportPath: string): void {
  const dir = path.dirname(reportPath);
  if (dir && dir !== ".") fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
}

export function formatMergeReport(report: MergeReport): string {
  const lines: string[] = [];
  lines.push(report.dryRun ? "=== DEDUPE MERGE (dry run) ===" : "=== DEDUPE MERGE (applied) ===");
  lines.push(`before=${report.before} after=${report.after} removed=${report.removed} clusters=${report.mergedClusters}`);
  lines.push("");
  lines.push("=== MERGE CLUSTERS ===");
  if (!report.groups.length) lines.push("(none)");
  for (const g of report.groups) {
    lines.push(`Cluster size=${g.size} anchor=${g.anchor}`);
    for (const m of g.members) {
      const tag = m.id === g.keepId ? "keep" : "drop";
      lines.push(
        `  [${tag}] ${m.title}\n    stored: species=${m.stored.species} state=${m.stored.state} date=${m.stored.date} severity=${m.stored.severity}\n    derived: species=${m.derived.species} state=${m.derived.state} date=${m.derived.date} severity=${m.derived.severity} places=${m.derived.places.join(",") || "—"}`,
      );
    }
    lines.push("");
  }
  lines.push("=== FIELD CORRECTIONS ===");
  if (!report.fieldCorrections.length) lines.push("(none)");
  for (const c of report.fieldCorrections) {
    const bits = Object.entries(c.changes).map(([k, v]) => `${k}: ${v.from} → ${v.to}`);
    lines.push(`  ${c.id} ${c.title}\n    ${bits.join("; ")}`);
  }
  lines.push("");
  lines.push("=== FLAGGED NON-INCIDENTS ===");
  if (!report.nonIncidents.length) lines.push("(none)");
  for (const n of report.nonIncidents) {
    lines.push(`  ${n.id} [${n.reason}] ${n.title}`);
  }
  if (report.removedNonIncidentIds.length) {
    lines.push(`removed non-incidents: ${report.removedNonIncidentIds.join(", ")}`);
  }
  lines.push("");
  lines.push("=== SOURCE MOVES ===");
  lines.push(`  reattached=${report.sourcesReattached} duplicateUrlsOnKeep=${report.duplicateUrlsOnKeep.length}`);
  for (const d of report.duplicateUrlsOnKeep) {
    lines.push(`  URL already on keep ${d.keepId} (from ${d.fromId}): ${d.url}`);
  }
  if (report.reportPath) lines.push(`\nJSON report: ${report.reportPath}`);
  return lines.join("\n");
}

export async function mergeDuplicateIncidents(
  db: PrismaClient,
  opts: MergeOpts,
): Promise<MergeReport> {
  const rows = await loadMergeRows(db);
  const before = rows.length;
  const derivedAll = rows.map(deriveRow);

  const nonIncidents: NonIncidentFlag[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (!derivedAll[i].topic.isIncident) {
      nonIncidents.push({
        id: rows[i].id,
        title: rows[i].title,
        reason: derivedAll[i].topic.reason,
      });
    }
  }
  const nonIncidentIds = new Set(nonIncidents.map((n) => n.id));
  const incidentRows = rows.filter((r) => !nonIncidentIds.has(r.id));

  const plans = planDuplicateMerges(incidentRows);
  const groups: MergeGroupReport[] = plans.map((p) => ({
    keepId: p.keep.id,
    keepTitle: p.keep.title,
    dropIds: p.drop.map((d) => d.id),
    dropTitles: p.drop.map((d) => d.title),
    size: p.drop.length + 1,
    anchor: p.anchor,
    members: [p.keep, ...p.drop].map((row, i) => memberReport(row, p.derived[i])),
  }));

  const droppedIds = new Set(plans.flatMap((p) => p.drop.map((d) => d.id)));
  const fieldCorrections: FieldCorrection[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (droppedIds.has(rows[i].id) || nonIncidentIds.has(rows[i].id)) continue;
    const plan = plans.find((p) => p.keep.id === rows[i].id);
    const derived = plan
      ? deriveIncidentFields({
          title: plan.keep.title,
          summary: [plan.keep.summary, ...plan.drop.map((d) => d.summary)].join("\n"),
          publishedAt: plan.keep.publishedAt,
          sources: [plan.keep, ...plan.drop].flatMap((r) => r.sourceTitles.map((title) => ({ title }))),
        })
      : derivedAll[i];
    const corr = correctionFor(rows[i], derived);
    if (corr) fieldCorrections.push(corr);
  }

  let removed = 0;
  const removedNonIncidentIds: string[] = [];
  const duplicateUrlsOnKeep: MergeReport["duplicateUrlsOnKeep"] = [];
  let sourcesReattached = 0;
  if (opts.apply) {
    for (const plan of plans) {
      const moved = await applyPlan(db, plan.keep, plan.drop, plan.derived, duplicateUrlsOnKeep);
      sourcesReattached += moved.sourcesReattached;
      removed += plan.drop.length;
    }
    for (const corr of fieldCorrections) {
      const changes = corr.changes;
      const toDate = changes.occurredAt?.to ?? null;
      const placeholder = Boolean(toDate && isPlaceholderJan1(toDate));
      const estimated = changes.dateEstimated?.to === "true";
      await db.incident.update({
        where: { id: corr.id },
        data: {
          species: changes.species?.to ?? undefined,
          stateProvince: changes.stateProvince?.to ?? undefined,
          occurredAt: changes.occurredAt
            ? toDate && !placeholder
              ? new Date(toDate)
              : null
            : undefined,
          dateEstimated: changes.occurredAt || changes.dateEstimated ? estimated || placeholder : undefined,
          dateDisplay: changes.occurredAt?.to ?? undefined,
          datePrecision: changes.occurredAt ? (estimated || placeholder ? "year" : "exact") : undefined,
          severity: changes.severity?.to ?? undefined,
        },
      });
    }
    for (const flag of nonIncidents) {
      if (opts.removeNonIncidents) {
        await db.incident.delete({ where: { id: flag.id } }).catch(() => undefined);
        removedNonIncidentIds.push(flag.id);
        removed += 1;
      } else {
        await db.incident.update({
          where: { id: flag.id },
          data: { topicFlag: `non_incident:${flag.reason}` },
        }).catch(() => undefined);
      }
    }
  } else {
    removed = plans.reduce((n, p) => n + p.drop.length, 0);
  }

  const reportPath = opts.reportPath ?? null;
  const report: MergeReport = {
    dryRun: !opts.apply,
    before,
    after: before - removed,
    removed,
    mergedClusters: plans.length,
    groups,
    fieldCorrections,
    nonIncidents,
    removedNonIncidentIds,
    sourcesReattached,
    duplicateUrlsOnKeep,
    reportPath,
  };
  if (reportPath) writeReport(report, reportPath);
  return report;
}
