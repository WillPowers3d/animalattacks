/**
 * Cleanup v2: re-derive fields from source text, cluster on strong anchors
 * (union-find), print merge groups / field corrections / non-incidents.
 *
 * Default is a DRY RUN. Writing requires --apply --backup-confirmed.
 * Flagged non-incidents are only deleted with --remove-non-incidents.
 */
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import { formatMergeReport, mergeDuplicateIncidents } from "../src/lib/ingest/merge-duplicates";
import { discoverLlm } from "../src/lib/llm/client";

function parseArgs(argv: string[]) {
  const apply = argv.includes("--apply");
  const backupConfirmed = argv.includes("--backup-confirmed");
  const removeNonIncidents = argv.includes("--remove-non-incidents");
  const llm = argv.includes("--llm");
  const reportIdx = argv.findIndex((a) => a === "--report" || a.startsWith("--report="));
  let reportPath: string;
  if (reportIdx >= 0) {
    const raw = argv[reportIdx];
    reportPath = raw.startsWith("--report=")
      ? raw.slice("--report=".length)
      : (argv[reportIdx + 1] ?? defaultReportPath());
  } else {
    reportPath = defaultReportPath();
  }
  return { apply, backupConfirmed, removeNonIncidents, llm, reportPath };
}

function defaultReportPath(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return path.join("data", `dedupe-merge-report-${stamp}.json`);
}

async function maybeLlmPass() {
  const session = await discoverLlm();
  if (session.mode !== "ready") {
    console.error("[dedupe:merge] --llm requested but no LLM is ready; matching uses heuristics.");
    return;
  }
  console.error(
    `[dedupe:merge] LLM ${session.baseUrl} model=${session.model} is up. Cleanup matching still re-derives with heuristics; ingest uses the same client for isHumanIncident.`,
  );
}

async function main() {
  const { apply, backupConfirmed, removeNonIncidents, llm, reportPath } = parseArgs(process.argv.slice(2));
  if (apply && !backupConfirmed) {
    console.error(
      "Refusing --apply without --backup-confirmed. Back up the database first, then re-run:",
    );
    console.error("  npm run dedupe:merge -- --apply --backup-confirmed");
    process.exit(2);
  }
  if (removeNonIncidents && !apply) {
    console.error("--remove-non-incidents requires --apply --backup-confirmed");
    process.exit(2);
  }

  if (llm) await maybeLlmPass();

  const report = await mergeDuplicateIncidents(prisma, {
    apply,
    removeNonIncidents,
    reportPath,
  });
  console.log(formatMergeReport(report));
  console.error(
    report.dryRun
      ? `[dedupe:merge] DRY RUN before=${report.before} wouldRemove=${report.removed} wouldAfter=${report.after} clusters=${report.mergedClusters} nonIncidents=${report.nonIncidents.length} corrections=${report.fieldCorrections.length}`
      : `[dedupe:merge] APPLIED before=${report.before} removed=${report.removed} after=${report.after} clusters=${report.mergedClusters} nonIncidents=${report.nonIncidents.length}`,
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
