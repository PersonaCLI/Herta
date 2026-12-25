import { describe, expect, it } from "vitest";
import {
  type BackendErrorClass,
  type BackendErrorReason,
  BackendRetryState,
  classifyBackendInferenceError,
  MAX_ASKED_WAIT_MS,
  MAX_BACKOFF_MS,
  RETRY_WINDOW_MS,
} from "./backend-error-policy.js";

/** A structural ProviderError stand-in (core can't import @herta/providers). */
function providerError(
  code: string,
  opts: { status?: number; retryable?: boolean; retryAfterMs?: number } = {},
): unknown {
  return {
    name: "ProviderError",
    code,
    retryable: opts.retryable ?? false,
    ...(opts.status !== undefined ? { status: opts.status } : {}),
    ...(opts.retryAfterMs !== undefined
      ? { retryAfterMs: opts.retryAfterMs }
      : {}),
    message: `${code} error`,
  };
}

describe("classifyBackendInferenceError", () => {
  it("classifies transient provider codes as retryable named reasons", () => {
    expect(classifyBackendInferenceError(providerError("sse"))).toMatchObject({
      reason: "stream-dropped",
      retryable: true,
    });
    expect(
      classifyBackendInferenceError(providerError("network")),
    ).toMatchObject({ reason: "network", retryable: true });
    expect(
      classifyBackendInferenceError(
        providerError("http", { status: 429, retryable: true }),
      ),
    ).toMatchObject({ reason: "rate-limited", retryable: true });
    expect(
      classifyBackendInferenceError(
        providerError("http", { status: 503, retryable: true }),
      ),
    ).toMatchObject({ reason: "server-error", retryable: true });
  });

  it("a 429 or a 5xx the provider layer says will not pass is terminal: a spent balance, a spend limit", () => {
    expect(
      classifyBackendInferenceError(providerError("http", { status: 429 })),
    ).toMatchObject({ reason: "rate-limited", retryable: false });
    expect(
      classifyBackendInferenceError(providerError("http", { status: 503 })),
    ).toMatchObject({ reason: "server-error", retryable: false });
  });

  it("retries a reply that went silent, whatever its flag says: nothing of it was used", () => {
    for (const retryable of [true, false]) {
      expect(
        classifyBackendInferenceError(providerError("stall", { retryable })),
      ).toMatchObject({ reason: "stall", retryable: true });
    }
  });

  it("carries the wait the provider asked for", () => {
    expect(
      classifyBackendInferenceError(
        providerError("http", {
          status: 429,
          retryable: true,
          retryAfterMs: 42_000,
        }),
      ),
    ).toMatchObject({ retryable: true, retryAfterMs: 42_000 });
    expect(
      classifyBackendInferenceError(
        providerError("http", { status: 429, retryable: true }),
      ),
    ).not.toHaveProperty("retryAfterMs");
  });

  it("classifies a 4xx as terminal even when the provider flags it retryable (provider-patterns win)", () => {
    // A content-filter / safety block arrives as a 400; it must NEVER be
    // downgraded to a retryable transient error.
    const cls = classifyBackendInferenceError(
      providerError("http", { status: 400, retryable: true }),
    );
    expect(cls).toMatchObject({ reason: "bad-request", retryable: false });
  });

  it("classifies auth/key failures as terminal", () => {
    expect(
      classifyBackendInferenceError(providerError("missing-key")),
    ).toMatchObject({ reason: "missing-key", retryable: false });
    expect(
      classifyBackendInferenceError(providerError("http", { status: 403 })),
    ).toMatchObject({ reason: "bad-request", retryable: false });
  });

  it("a refusal is terminal: the same request would be declined again (ADR 0088 §18)", () => {
    expect(
      classifyBackendInferenceError(providerError("refusal")),
    ).toMatchObject({ reason: "refused", retryable: false });
  });

  it("classifies malformed tool-args as terminal", () => {
    expect(
      classifyBackendInferenceError(providerError("tool-args")),
    ).toMatchObject({ reason: "malformed-tool-args", retryable: false });
  });

  it("falls back to the retryable flag only for an http error with no status", () => {
    expect(
      classifyBackendInferenceError(providerError("http", { retryable: true })),
    ).toMatchObject({ reason: "server-error", retryable: true });
    expect(
      classifyBackendInferenceError(
        providerError("http", { retryable: false }),
      ),
    ).toMatchObject({ reason: "bad-request", retryable: false });
  });

  it("treats a non-ProviderError as terminal unknown (never blind-retried)", () => {
    expect(classifyBackendInferenceError(new Error("boom"))).toMatchObject({
      reason: "unknown",
      retryable: false,
    });
    expect(classifyBackendInferenceError("nope")).toMatchObject({
      reason: "unknown",
      retryable: false,
    });
  });
});

describe("BackendRetryState", () => {
  const transient = (
    reason: BackendErrorReason,
    base = 800,
    retryAfterMs?: number,
  ): BackendErrorClass => ({
    reason,
    retryable: true,
    baseBackoffMs: base,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  });

  /** Fail the same call until it is surfaced. Each attempt takes
   *  `attemptMs` and each wait is waited out, on a clock of the test's. */
  function failUntilSurfaced(
    cls: BackendErrorClass,
    attemptMs: number,
    random = () => 0.5,
  ) {
    let now = 1_000;
    const rs = new BackendRetryState(random, () => now);
    const waits: number[] = [];
    const first = now;
    for (;;) {
      const d = rs.decide(cls);
      if (d.kind === "surface") {
        return { waits, detail: d.detail, outage: d.outage, ms: now - first };
      }
      waits.push(d.backoffMs);
      now += d.backoffMs + attemptMs;
    }
  }

  it("surfaces a terminal class immediately, and not as an outage", () => {
    const rs = new BackendRetryState(() => 0.5);
    expect(
      rs.decide({ reason: "bad-request", retryable: false, baseBackoffMs: 0 }),
    ).toEqual({ kind: "surface", detail: "not retryable", outage: false });
  });

  it("goes on for two to three minutes of failures, then surfaces as an outage", () => {
    // Every jitter the state can draw, for an attempt that fails at once
    // (a connection refused) and one that waits out its headers (30 s).
    for (const random of [() => 0, () => 0.5, () => 0.999]) {
      for (const attemptMs of [20, 30_000]) {
        const run = failUntilSurfaced(transient("network"), attemptMs, random);
        expect(run.outage).toBe(true);
        expect(run.ms).toBeGreaterThanOrEqual(RETRY_WINDOW_MS);
        expect(run.ms).toBeLessThan(RETRY_WINDOW_MS + 60_000);
      }
    }
  });

  it("does not give up early because the reason changed or came back", () => {
    let now = 0;
    const rs = new BackendRetryState(
      () => 0.5,
      () => now,
    );
    const reasons: BackendErrorReason[] = [
      "network",
      "rate-limited",
      "server-error",
      "network",
      "stream-dropped",
      "network",
    ];
    for (const reason of reasons) {
      expect(rs.decide(transient(reason)).kind).toBe("retry");
      now += 5_000;
    }
  });

  it("fifteen retries at most, on a clock that stands still too", () => {
    const rs = new BackendRetryState(
      () => 0, // the shortest waits the jitter can draw
      () => 7,
    );
    let retries = 0;
    let last = rs.decide(transient("stream-dropped", 500));
    while (last.kind === "retry") {
      retries += 1;
      last = rs.decide(transient("stream-dropped", 500));
    }
    expect(retries).toBe(15);
    expect(last).toMatchObject({ outage: true });
    expect(last.detail).toContain("15 retries");
  });

  it("grows the backoff across attempts (jittered, deterministic with injected random) up to its cap", () => {
    const { waits } = failUntilSurfaced(transient("network", 800), 20);
    // Jitter factor 0.75: 800 * 0.75, doubling, capped at MAX_BACKOFF_MS.
    expect(waits.slice(0, 4)).toEqual([600, 1200, 2400, 4800]);
    expect(Math.max(...waits)).toBe(MAX_BACKOFF_MS * 0.75);
  });

  it("waits as long as the provider asks", () => {
    const rs = new BackendRetryState(
      () => 0.5,
      () => 0,
    );
    expect(rs.decide(transient("rate-limited", 2000, 55_000))).toEqual({
      kind: "retry",
      backoffMs: 55_000,
    });
    // Its own backoff where that is longer.
    expect(rs.decide(transient("rate-limited", 2000, 10))).toEqual({
      kind: "retry",
      backoffMs: 3_000,
    });
  });

  it("a wait longer than a run can be held for ends it as an outage, at once", () => {
    const rs = new BackendRetryState(
      () => 0.5,
      () => 0,
    );
    const d = rs.decide(
      transient("rate-limited", 2000, MAX_ASKED_WAIT_MS + 1_000),
    );
    expect(d).toMatchObject({ kind: "surface", outage: true });
    if (d.kind === "surface") expect(d.detail).toContain("6 minutes");
  });

  it("a machine that slept while it waited has the rest of its retries when it wakes", () => {
    let now = 0;
    const rs = new BackendRetryState(
      () => 0.5,
      () => now,
    );
    /** One failure, and the wait after it; what the wait was, or null. */
    const fail = (sleptMs = 0): number | null => {
      const d = rs.decide(transient("network"));
      if (d.kind === "surface") return null;
      now += d.backoffMs + sleptMs;
      rs.waited();
      now += 20;
      return d.backoffMs;
    };
    // An outage most of a minute old when the lid closes for the night.
    let spent = 0;
    for (let i = 0; i < 6; i += 1) spent += fail() ?? Number.NaN;
    spent += fail(8 * 3_600_000) ?? Number.NaN;
    now -= 3_600_000; // and the clock was set back
    // The Wi-Fi is not back yet.
    for (;;) {
      const wait = fail();
      if (wait === null) break;
      spent += wait;
    }
    expect(spent).toBeGreaterThanOrEqual(RETRY_WINDOW_MS - 1_000);
  });

  it("a reply that streams for minutes and drops is paid for three times at most", () => {
    const run = failUntilSurfaced(
      transient("stream-dropped", 500),
      10 * 60_000,
    );
    expect(run.outage).toBe(true);
    expect(run.waits).toHaveLength(2);
  });
});
