// Ordering Valkey stream IDs, "<milliseconds>-<sequence>".
import { describe, expect, test } from "bun:test";
import { compareIdsByMilliseconds, compareIdsWithinStream } from "./stream-ids.ts";

describe("compareIdsWithinStream, for two IDs of the same stream", () => {
  test("orders by milliseconds first, though the sequence restarts at 0 in a new millisecond", () => {
    expect(compareIdsWithinStream("100-5", "101-0")).toBeLessThan(0);
    expect(compareIdsWithinStream("101-0", "100-5")).toBeGreaterThan(0);
  });
  test("orders by sequence within the same millisecond, and compares numbers, not text", () => {
    expect(compareIdsWithinStream("100-0", "100-1")).toBeLessThan(0);
    expect(compareIdsWithinStream("100-9", "100-10")).toBeLessThan(0);
    expect(compareIdsWithinStream("100-1", "100-1")).toBe(0);
  });
});

describe("compareIdsByMilliseconds, for IDs of different streams", () => {
  test("orders by milliseconds", () => {
    expect(compareIdsByMilliseconds("100-5", "101-0")).toBeLessThan(0);
    expect(compareIdsByMilliseconds("1000-0", "999-7")).toBeGreaterThan(0);
  });
  test("calls the same millisecond a tie whatever the sequences, since each stream counts its own", () => {
    expect(compareIdsByMilliseconds("100-0", "100-7")).toBe(0);
    expect(compareIdsByMilliseconds("100-7", "100-0")).toBe(0);
  });
});
