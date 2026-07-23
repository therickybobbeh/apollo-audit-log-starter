import { chunk, type HecEvent } from "../models.js";

export interface HecClientOptions {
  hecUrl: string;
  token: string;
  batchSize: number;
  /** When true, log what would be sent instead of POSTing. */
  dryRun?: boolean;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export interface ShipResult {
  eventsSent: number;
  batchesSent: number;
}

/**
 * Ships events to a Splunk HTTP Event Collector.
 *
 * Splunk's /services/collector endpoint accepts multiple events per request as
 * concatenated (newline-delimited) JSON objects, so we batch to cut round trips.
 */
export class HecClient {
  private readonly endpoint: string;
  private readonly token: string;
  private readonly batchSize: number;
  private readonly dryRun: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: HecClientOptions) {
    // Normalize to the collector endpoint whether or not the caller included it.
    const base = opts.hecUrl.replace(/\/+$/, "");
    this.endpoint = base.includes("/services/collector")
      ? base
      : `${base}/services/collector`;
    this.token = opts.token;
    this.batchSize = opts.batchSize;
    this.dryRun = opts.dryRun ?? false;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async sendEvents(events: HecEvent[]): Promise<ShipResult> {
    const batches = chunk(events, this.batchSize);
    for (const batch of batches) {
      await this.sendBatch(batch);
    }
    return { eventsSent: events.length, batchesSent: batches.length };
  }

  private serialize(batch: HecEvent[]): string {
    return batch.map((e) => JSON.stringify(e)).join("\n");
  }

  private async sendBatch(batch: HecEvent[]): Promise<void> {
    const body = this.serialize(batch);
    if (this.dryRun) {
      console.log(`[dry-run] would POST ${batch.length} events to ${this.endpoint}`);
      return;
    }

    const res = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Splunk ${this.token}`,
        "Content-Type": "application/json",
      },
      body,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Splunk HEC POST failed: ${res.status} ${res.statusText}${
          detail ? ` — ${detail}` : ""
        }`,
      );
    }
  }
}
