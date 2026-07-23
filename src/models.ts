import { parse } from "csv-parse/sync";

/**
 * A single row of the Apollo audit-log CSV, keyed by its header columns.
 * We keep it schema-loose on purpose: Apollo owns the CSV shape and can add
 * columns without breaking us — every column simply becomes an event field.
 */
export type AuditRow = Record<string, string>;

/** A Splunk HEC event envelope (the JSON POSTed to /services/collector). */
export interface HecEvent {
  event: AuditRow;
  sourcetype: string;
  source: string;
  index: string;
  /** Epoch seconds. Omitted when no usable timestamp is found on the row. */
  time?: number;
}

export const HEC_SOURCE = "apollo-audit-logs";

/**
 * Build the dated blob key where a scrape run archives its raw CSV, e.g.
 * `apollo-audit/2026/07/23/audit-all-users-20260723T060000Z.csv`.
 *
 * `now` is passed in (never read from the clock here) so the function is pure
 * and unit-testable.
 */
export function buildBlobKey(prefix: string, now: Date): string {
  const yyyy = now.getUTCFullYear().toString().padStart(4, "0");
  const mm = (now.getUTCMonth() + 1).toString().padStart(2, "0");
  const dd = now.getUTCDate().toString().padStart(2, "0");
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const cleanPrefix = prefix.replace(/\/+$/, "");
  return `${cleanPrefix}/${yyyy}/${mm}/${dd}/audit-all-users-${stamp}.csv`;
}

/** Column names we'll try, in order, to derive an event timestamp from a row. */
const TIMESTAMP_COLUMNS = [
  "timestamp",
  "time",
  "date",
  "createdAt",
  "created_at",
  "eventTime",
  "event_time",
];

/**
 * Pick an event time (epoch seconds) from a row if one of the known timestamp
 * columns holds a parseable date. Returns undefined otherwise, in which case
 * Splunk stamps the event at index time.
 */
export function extractEventTime(row: AuditRow): number | undefined {
  for (const col of Object.keys(row)) {
    if (!TIMESTAMP_COLUMNS.includes(col)) continue;
    const raw = row[col];
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }
  return undefined;
}

/** Parse raw CSV text into an array of header-keyed row objects. */
export function parseCsv(csv: string): AuditRow[] {
  return parse(csv, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as AuditRow[];
}

/** Map one audit row to a Splunk HEC event. */
export function toHecEvent(
  row: AuditRow,
  opts: { index: string; sourcetype: string },
): HecEvent {
  const time = extractEventTime(row);
  const event: HecEvent = {
    event: row,
    sourcetype: opts.sourcetype,
    source: HEC_SOURCE,
    index: opts.index,
  };
  if (time !== undefined) event.time = time;
  return event;
}

/** Split an array into fixed-size chunks (last chunk may be smaller). */
export function chunk<T>(items: T[], size: number): T[][] {
  if (size <= 0) throw new Error(`chunk size must be positive, got ${size}`);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
