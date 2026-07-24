import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { launchBrowser, close, type BrowserSession } from "../src/scrape/browser.js";
import { AuditLogPage } from "../src/scrape/audit-page.js";

const FIXTURE_CSV = await readFile(
  new URL("./fixtures/apollo-audit.csv", import.meta.url),
  "utf-8",
);

// A minimal fixture: an "Audit Log" heading + a button that generates and
// triggers a CSV download — enough to exercise downloadAllUsersCsv() end to end
// without touching Apollo.
const FIXTURE_HTML = `
<!doctype html>
<html>
  <body>
    <h1>Audit Log</h1>
    <button id="gen">Generate CSV</button>
    <script>
      document.getElementById('gen').addEventListener('click', () => {
        const blob = new Blob([${JSON.stringify(FIXTURE_CSV)}], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'apollo-audit.csv';
        document.body.appendChild(a);
        a.click();
      });
    </script>
  </body>
</html>`;

let session: BrowserSession | undefined;
let downloadDir: string;
let browserAvailable = true;

beforeAll(async () => {
  downloadDir = await mkdtemp(path.join(tmpdir(), "audit-page-"));
  try {
    session = await launchBrowser({
      headless: process.env.PLAYWRIGHT_HEADLESS !== "false",
      downloadDir,
      slowMoMs: Number(process.env.PLAYWRIGHT_SLOW_MO_MS || 0) || undefined,
    });
  } catch {
    // Chromium not installed (`pnpm exec playwright install chromium`); skip.
    browserAvailable = false;
  }
});

afterAll(async () => {
  if (session) await close(session, { failed: false, tracePath: "./trace.zip" });
});

describe("AuditLogPage.downloadAllUsersCsv", () => {
  it("captures the in-session download and saves the CSV", async (ctx) => {
    // browserAvailable is only known after beforeAll runs, so skip at runtime
    // (it.skipIf would evaluate the flag too early, at collection time).
    if (!browserAvailable || !session) {
      ctx.skip();
      return;
    }
    const page = await session.context.newPage();
    await page.setContent(FIXTURE_HTML);

    const audit = new AuditLogPage(page);
    const saved = await audit.downloadAllUsersCsv(downloadDir);

    expect(saved).toContain("apollo-audit.csv");
    const contents = await readFile(saved, "utf-8");
    expect(contents).toBe(FIXTURE_CSV);
  });
});
