import { describe, expect, it } from "vitest";
import { isDeepSeekOffPeak, nextDeepSeekOffPeak } from "./off-peak.js";

const at = (iso: string): Date => new Date(iso);

describe("DeepSeek's off-peak hours (ADR 0088 amendment item 31)", () => {
  it("peak is 01:00–04:00 and 06:00–10:00 UTC on a weekday, both edges", () => {
    // 2026-12-03 is a Thursday.
    expect(isDeepSeekOffPeak(at("2026-12-03T00:59:59Z"))).toBe(true);
    expect(isDeepSeekOffPeak(at("2026-12-03T01:00:00Z"))).toBe(false);
    expect(isDeepSeekOffPeak(at("2026-12-03T03:59:59Z"))).toBe(false);
    expect(isDeepSeekOffPeak(at("2026-12-03T04:00:00Z"))).toBe(true);
    expect(isDeepSeekOffPeak(at("2026-12-03T05:59:59Z"))).toBe(true);
    expect(isDeepSeekOffPeak(at("2026-12-03T06:00:00Z"))).toBe(false);
    expect(isDeepSeekOffPeak(at("2026-12-03T09:59:59Z"))).toBe(false);
    expect(isDeepSeekOffPeak(at("2026-12-03T10:00:00Z"))).toBe(true);
    expect(isDeepSeekOffPeak(at("2026-12-03T23:30:00Z"))).toBe(true);
  });

  it("a weekend is off-peak all day", () => {
    expect(isDeepSeekOffPeak(at("2026-12-05T02:00:00Z"))).toBe(true);
    expect(isDeepSeekOffPeak(at("2026-12-06T07:00:00Z"))).toBe(true);
  });

  it("the next off-peak moment is the end of the peak window, or now", () => {
    expect(nextDeepSeekOffPeak(at("2026-12-03T02:17:00Z")).toISOString()).toBe(
      "2026-12-03T04:00:00.000Z",
    );
    expect(nextDeepSeekOffPeak(at("2026-12-03T06:00:00Z")).toISOString()).toBe(
      "2026-12-03T10:00:00.000Z",
    );
    const now = at("2026-12-03T12:00:00Z");
    expect(nextDeepSeekOffPeak(now)).toBe(now);
  });
});
