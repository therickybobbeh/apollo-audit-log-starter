import { describe, it, expect, vi, beforeEach } from "vitest";

const start = vi.fn(async () => ({}));
const stop = vi.fn(async () => ({}));
const browserClose = vi.fn(async () => ({}));
const contextClose = vi.fn(async () => ({}));
const newContext = vi.fn(async () => ({ tracing: { start, stop }, close: contextClose }));
const launch = vi.fn(async () => ({ newContext }));

const chromium = { launch };

vi.mock("playwright", () => ({ chromium }));

const { launchBrowser, close: closeSession } = await import("../src/scrape/browser.js");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("launchBrowser", () => {
  it("restores storage state when a path is provided", async () => {
    await launchBrowser({
      headless: true,
      downloadDir: "/tmp/downloads",
      storageStatePath: "/tmp/auth-state.json",
    });

    expect(launch).toHaveBeenCalledOnce();
    expect(newContext).toHaveBeenCalledWith({
      acceptDownloads: true,
      storageState: "/tmp/auth-state.json",
    });
    expect(start).toHaveBeenCalledWith({ screenshots: true, snapshots: true });
  });

  it("opens a fresh context when no storage state is provided", async () => {
    await launchBrowser({
      headless: true,
      downloadDir: "/tmp/downloads",
    });

    expect(newContext).toHaveBeenCalledWith({ acceptDownloads: true });
  });
});

describe("close", () => {
  it("writes the trace on failure", async () => {
    await closeSession(
      { browser: { close: browserClose }, context: { close: contextClose, tracing: { start, stop } } } as never,
      { failed: true, tracePath: "/tmp/trace.zip" },
    );

    expect(stop).toHaveBeenCalledWith({ path: "/tmp/trace.zip" });
  });
});