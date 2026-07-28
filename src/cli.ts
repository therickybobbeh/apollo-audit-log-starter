#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { Command } from "commander";
import {
  loadArchiveConfig,
  loadScrapeConfig,
  loadShipConfig,
} from "./config.js";
import { BlobArchive, buildBlobAuth } from "./storage/azure-blob.js";
import { launchBrowser, close } from "./scrape/browser.js";
import { LoginPage } from "./scrape/login-page.js";
import { AuditLogPage } from "./scrape/audit-page.js";
import { HecClient } from "./ship/splunk-hec.js";
import { buildBlobKey, parseCsv, toHecEvent } from "./models.js";

/**
 * Scrape the audit CSV to a local download path.
 * The storage/archive step is handled separately so the Apollo flow can be
 * debugged without Azure config.
 */
async function runScrape(opts: {
  headless?: boolean;
  emitPath?: string;
  slowMoMs?: number;
}): Promise<string> {
  const cfg = loadScrapeConfig();
  const headless = opts.headless ?? cfg.headless;

  const tracePath = "/tmp/apollo-audit-trace.zip";
  const session = await launchBrowser({
    headless,
    downloadDir: cfg.downloadDir,
    slowMoMs: opts.slowMoMs,
  });
  let failed = false;
  let localCsvPath: string;
  try {
    const page = await session.context.newPage();

    const login = new LoginPage(page);
    await login.goto(cfg.apolloBaseUrl);
    await login.login(cfg.apolloUsername, cfg.apolloPassword);

    const audit = new AuditLogPage(page);
    await audit.goto(cfg.apolloBaseUrl, cfg.apolloAuditPath);
    localCsvPath = await audit.downloadAllUsersCsv(cfg.downloadDir);
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    await close(session, { failed, tracePath });
  }

  console.log(`Downloaded audit CSV to: ${localCsvPath}`);

  // Argo can still consume the file path here for a later archive step.
  if (opts.emitPath) {
    await writeFile(opts.emitPath, localCsvPath, "utf-8");
  }
  return localCsvPath;
}

/** Archive a scraped CSV to Azure Blob and return the blob key. */
async function archiveCsv(localCsvPath: string): Promise<string> {
  const cfg = loadArchiveConfig();
  const archive = await BlobArchive.create({
    auth: buildBlobAuth(cfg),
    container: cfg.azureContainer,
  });

  const blobKey = buildBlobKey(cfg.azurePrefix, new Date());
  await archive.uploadFile(localCsvPath, blobKey);
  console.log(`Uploaded audit CSV to blob: ${blobKey}`);
  return blobKey;
}

/** Download an archived CSV from blob and ship its rows to Splunk HEC. */
async function runShip(opts: {
  blobPath: string;
  dryRun?: boolean;
}): Promise<void> {
  const cfg = loadShipConfig();

  const archive = await BlobArchive.create({
    auth: buildBlobAuth(cfg),
    container: cfg.azureContainer,
  });
  const csv = await archive.downloadText(opts.blobPath);
  const rows = parseCsv(csv);
  const events = rows.map((row) =>
    toHecEvent(row, {
      index: cfg.splunkIndex,
      sourcetype: cfg.splunkSourcetype,
    }),
  );

  const client = new HecClient({
    hecUrl: cfg.splunkHecUrl,
    token: cfg.splunkHecToken,
    batchSize: cfg.hecBatchSize,
    dryRun: opts.dryRun,
  });
  const result = await client.sendEvents(events);
  console.log(
    `Shipped ${result.eventsSent} events in ${result.batchesSent} batch(es)` +
      `${opts.dryRun ? " (dry-run)" : ""}.`,
  );
}

const program = new Command();
program
  .name("apollo-audit")
  .description(
    "Scrape the Apollo audit-log CSV, archive it to Azure Blob, and ship to Splunk HEC.",
  );

program
  .command("scrape")
  .description("Log into Apollo and download the audit CSV.")
  .option("--headed", "run the browser with a visible window (overrides HEADLESS)")
  .option("--slow-mo <ms>", "slow down browser actions for visual debugging", "0")
  .option(
    "--emit-path <file>",
    "write the downloaded CSV path to this file",
  )
  .action(async (o: { headed?: boolean; slowMo?: string; emitPath?: string }) => {
    await runScrape({
      headless: o.headed ? false : undefined,
      emitPath: o.emitPath,
      slowMoMs: Number(o.slowMo || 0) || undefined,
    });
  });

program
  .command("ship")
  .description("Download an archived CSV from Azure Blob and POST rows to Splunk HEC.")
  .requiredOption("--blob-path <key>", "blob key of the CSV to ship")
  .option("--dry-run", "print what would be sent without POSTing to Splunk")
  .action(async (o: { blobPath: string; dryRun?: boolean }) => {
    await runShip({ blobPath: o.blobPath, dryRun: o.dryRun });
  });

program
  .command("run")
  .description("Scrape then ship in one process (local end-to-end).")
  .option("--headed", "run the browser with a visible window")
  .option("--slow-mo <ms>", "slow down browser actions for visual debugging", "0")
  .option("--dry-run", "print what would be sent without POSTing to Splunk")
  .action(async (o: { headed?: boolean; slowMo?: string; dryRun?: boolean }) => {
    const localCsvPath = await runScrape({
      headless: o.headed ? false : undefined,
      slowMoMs: Number(o.slowMo || 0) || undefined,
    });
    const blobKey = await archiveCsv(localCsvPath);
    await runShip({ blobPath: blobKey, dryRun: o.dryRun });
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
