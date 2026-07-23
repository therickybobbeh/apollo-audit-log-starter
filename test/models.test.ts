import { describe, it, expect } from "vitest";
import {
  buildBlobKey,
  extractEventTime,
  parseCsv,
  toHecEvent,
  chunk,
  HEC_SOURCE,
} from "../src/models.js";

describe("buildBlobKey", () => {
  it("produces a UTC dated key with compact timestamp", () => {
    const now = new Date("2026-07-23T06:05:00.000Z");
    expect(buildBlobKey("apollo-audit", now)).toBe(
      "apollo-audit/2026/07/23/audit-all-users-20260723T060500Z.csv",
    );
  });

  it("strips trailing slashes from the prefix", () => {
    const now = new Date("2026-01-02T00:00:00.000Z");
    expect(buildBlobKey("apollo-audit/", now)).toBe(
      "apollo-audit/2026/01/02/audit-all-users-20260102T000000Z.csv",
    );
  });

  it("zero-pads month and day", () => {
    const now = new Date("2026-03-04T09:08:07.000Z");
    expect(buildBlobKey("p", now)).toContain("/2026/03/04/");
  });
});

describe("extractEventTime", () => {
  it("reads a known timestamp column as epoch seconds", () => {
    const t = extractEventTime({ timestamp: "2026-07-23T06:00:00Z" });
    expect(t).toBe(Math.floor(Date.parse("2026-07-23T06:00:00Z") / 1000));
  });

  it("returns undefined when no timestamp column is parseable", () => {
    expect(extractEventTime({ actor: "alice", action: "login" })).toBeUndefined();
    expect(extractEventTime({ timestamp: "not-a-date" })).toBeUndefined();
  });
});

describe("parseCsv", () => {
  it("parses headers into row objects and trims", () => {
    const rows = parseCsv("actor,action\n alice , login \nbob,logout\n");
    expect(rows).toEqual([
      { actor: "alice", action: "login" },
      { actor: "bob", action: "logout" },
    ]);
  });

  it("returns [] for a header-only CSV", () => {
    expect(parseCsv("actor,action\n")).toEqual([]);
  });
});

describe("toHecEvent", () => {
  it("wraps a row with index/sourcetype/source and derived time", () => {
    const row = { actor: "alice", action: "login", timestamp: "2026-07-23T06:00:00Z" };
    const ev = toHecEvent(row, { index: "apollo_audit", sourcetype: "apollo:audit" });
    expect(ev).toEqual({
      event: row,
      index: "apollo_audit",
      sourcetype: "apollo:audit",
      source: HEC_SOURCE,
      time: Math.floor(Date.parse("2026-07-23T06:00:00Z") / 1000),
    });
  });

  it("omits time when the row has none", () => {
    const ev = toHecEvent(
      { actor: "alice" },
      { index: "i", sourcetype: "s" },
    );
    expect(ev.time).toBeUndefined();
  });
});

describe("chunk", () => {
  it("splits into fixed-size groups with a smaller tail", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("returns [] for empty input", () => {
    expect(chunk([], 3)).toEqual([]);
  });

  it("throws on non-positive size", () => {
    expect(() => chunk([1], 0)).toThrow(/positive/);
  });
});
