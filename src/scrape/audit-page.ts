import path from "node:path";
import type { Page } from "playwright";

/**
 * Page Object for the Apollo audit-log tab.
 *
 * NOTE: selectors are best-guess placeholders — confirm the audit-log URL and
 * the "generate CSV for all users" control with `playwright codegen` and update
 * the `TODO(selector)` lines before running against production.
 */
export class AuditLogPage {
  constructor(private readonly page: Page) {}

  /** Navigate to the audit-log page. `auditPath` may be relative or absolute. */
  async goto(baseUrl: string, auditPath: string): Promise<void> {
    const url = new URL(auditPath, baseUrl).toString();
    await this.page.goto(url, { waitUntil: "domcontentloaded" });
    // TODO(selector): assert an audit-log-specific element is present, e.g.
    // a page heading, so we fail loudly if we landed somewhere unexpected.
    await this.page
      .getByRole("heading", { name: /audit log/i })
      .waitFor({ state: "visible", timeout: 30_000 });
  }

  /**
   * Click "generate CSV for all users" and capture the resulting download,
   * saving it under `downloadDir`. Returns the saved file path.
   *
   * Assumes an immediate in-session download (the confirmed Apollo behavior).
   */
  async downloadAllUsersCsv(downloadDir: string): Promise<string> {
    // TODO(selector): confirm the exact control text/role. Some UIs open a
    // menu first ("Export" -> "All users (CSV)"); add that step here if so.
    const generateButton = this.page.getByRole("button", {
      name: /generate csv|export.*csv|download csv/i,
    });
    await generateButton.waitFor({ state: "visible", timeout: 30_000 });

    const [download] = await Promise.all([
      this.page.waitForEvent("download", { timeout: 120_000 }),
      generateButton.click(),
    ]);

    const suggested = download.suggestedFilename() || "apollo-audit.csv";
    const target = path.join(downloadDir, suggested);
    await download.saveAs(target);
    return target;
  }
}
