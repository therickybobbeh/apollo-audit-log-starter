import { mkdir } from "node:fs/promises";
import { chromium, type Browser, type BrowserContext } from "playwright";

export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
}

/**
 * Launch a headless (configurable) Chromium and open a context wired for file
 * downloads and tracing. Callers must `await close(session)` when done.
 *
 * `storageStatePath`, when provided and present, restores a previously saved
 * auth state so we can skip the login form on repeat runs (useful if Apollo
 * gets suspicious of frequent fresh logins).
 */
export async function launchBrowser(opts: {
  headless: boolean;
  downloadDir: string;
  storageStatePath?: string;
  slowMoMs?: number;
}): Promise<BrowserSession> {
  await mkdir(opts.downloadDir, { recursive: true });

  const browser = await chromium.launch({
    headless: opts.headless,
    slowMo: opts.slowMoMs,
    // Required in most Kubernetes pods: the user namespace sandbox isn't
    // available, and /dev/shm is typically too small for Chromium.
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    acceptDownloads: true,
    ...(opts.storageStatePath
      ? { storageState: opts.storageStatePath }
      : {}),
  });

  // Trace everything; we only persist it on failure (see close()).
  await context.tracing.start({ screenshots: true, snapshots: true });

  return { browser, context };
}

/**
 * Close the session. On failure, dump the Playwright trace to `tracePath`
 * so a broken run can be replayed in `playwright show-trace`.
 */
export async function close(
  session: BrowserSession,
  opts: { failed: boolean; tracePath: string },
): Promise<void> {
  try {
    if (opts.failed) {
      await session.context.tracing.stop({ path: opts.tracePath });
    } else {
      await session.context.tracing.stop();
    }
  } finally {
    await session.context.close();
    await session.browser.close();
  }
}
