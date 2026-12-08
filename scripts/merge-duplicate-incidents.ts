/**
 * One-time cleanup: merge event-level duplicate incidents into the
 * earliest/best dossier, move Sources, fix severity/state/date, delete extras.
 *
 * Default is a DRY RUN. Writing requires both --apply and --backup-confirmed.
 */
import { prisma } from "../src/lib/prisma";
import { mergeDuplicateIncidents } from "../src/lib/ingest/merge-duplicates";

function parseArgs(argv: string[]) {
  const apply = argv.includes("--apply");
  const backupConfirmed = argv.includes("--backup-confirmed");
  return { apply, backupConfirmed };
}

async function main() {
  const { apply, backupConfirmed } = parseArgs(process.argv.slice(2));
  if (apply && !backupConfirmed) {
    console.error(
      "Refusing --apply without --backup-confirmed. Back up the database first, then re-run:",
    );
    console.error("  npm run dedupe:merge -- --apply --backup-confirmed");
    process.exit(2);
  }

  const report = await mergeDuplicateIncidents(prisma, { apply });
  console.log(
    JSON.stringify(
      {
        dryRun: report.dryRun,
        before: report.before,
        after: report.after,
        removed: report.removed,
        mergedClusters: report.mergedClusters,
        groups: report.groups.map((g) => ({
          size: g.size,
          keep: { id: g.keepId, title: g.keepTitle },
          drop: g.dropIds.map((id, i) => ({ id, title: g.dropTitles[i] })),
        })),
      },
      null,
      2,
    ),
  );
  console.error(
    report.dryRun
      ? `[dedupe:merge] DRY RUN before=${report.before} wouldRemove=${report.removed} wouldAfter=${report.after} clusters=${report.mergedClusters}`
      : `[dedupe:merge] APPLIED before=${report.before} removed=${report.removed} after=${report.after} clusters=${report.mergedClusters}`,
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
