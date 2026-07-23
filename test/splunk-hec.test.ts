import { describe, it, expect, vi } from "vitest";
import { HecClient } from "../src/ship/splunk-hec.js";
import type { HecEvent } from "../src/models.js";

function makeEvents(n: number): HecEvent[] {
  return Array.from({ length: n }, (_, i) => ({
    event: { actor: `user${i}`, action: "login" },
    index: "apollo_audit",
    sourcetype: "apollo:audit",
    source: "apollo-audit-logs",
  }));
}

function okFetch() {
  return vi.fn(async () => new Response("", { status: 200 }));
}

describe("HecClient", () => {
  it("POSTs to /services/collector with the Splunk auth header", async () => {
    const fetchImpl = okFetch();
    const client = new HecClient({
      hecUrl: "https://splunk.example.com:8088",
      token: "abc-123",
      batchSize: 500,
      fetchImpl,
    });

    await client.sendEvents(makeEvents(1));

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://splunk.example.com:8088/services/collector");
    expect((init!.headers as Record<string, string>).Authorization).toBe(
      "Splunk abc-123",
    );
  });

  it("does not double-append the collector path if already present", async () => {
    const fetchImpl = okFetch();
    const client = new HecClient({
      hecUrl: "https://splunk.example.com:8088/services/collector",
      token: "t",
      batchSize: 500,
      fetchImpl,
    });
    await client.sendEvents(makeEvents(1));
    expect(fetchImpl.mock.calls[0]![0]).toBe(
      "https://splunk.example.com:8088/services/collector",
    );
  });

  it("batches events per batchSize and sends newline-delimited JSON", async () => {
    const fetchImpl = okFetch();
    const client = new HecClient({
      hecUrl: "https://splunk.example.com:8088",
      token: "t",
      batchSize: 2,
      fetchImpl,
    });

    const result = await client.sendEvents(makeEvents(5));

    expect(result).toEqual({ eventsSent: 5, batchesSent: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const firstBody = fetchImpl.mock.calls[0]![1]!.body as string;
    expect(firstBody.split("\n")).toHaveLength(2);
    expect(JSON.parse(firstBody.split("\n")[0]!)).toMatchObject({
      event: { actor: "user0" },
    });
  });

  it("throws with status detail on a non-2xx response", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("bad token", { status: 403, statusText: "Forbidden" }),
    );
    const client = new HecClient({
      hecUrl: "https://splunk.example.com:8088",
      token: "t",
      batchSize: 500,
      fetchImpl,
    });
    await expect(client.sendEvents(makeEvents(1))).rejects.toThrow(
      /403 Forbidden — bad token/,
    );
  });

  it("does not call fetch in dry-run mode", async () => {
    const fetchImpl = okFetch();
    const client = new HecClient({
      hecUrl: "https://splunk.example.com:8088",
      token: "t",
      batchSize: 500,
      dryRun: true,
      fetchImpl,
    });
    const result = await client.sendEvents(makeEvents(3));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.eventsSent).toBe(3);
  });
});
