import { describe, expect, it } from "vitest";
import { mayPassLater, ProviderError, retryAfterMsOf } from "./errors.js";

describe("ProviderError", () => {
  it("carries code, retryable, optional status", () => {
    const e = new ProviderError({
      code: "http",
      message: "Unauthorized",
      retryable: false,
      status: 401,
    });
    expect(e.code).toBe("http");
    expect(e.retryable).toBe(false);
    expect(e.status).toBe(401);
    expect(e.message).toBe("Unauthorized");
    expect(e instanceof Error).toBe(true);
    expect(e.name).toBe("ProviderError");
  });

  it("permits status omission", () => {
    const e = new ProviderError({
      code: "missing-key",
      message: "no key",
      retryable: false,
    });
    expect(e.status).toBeUndefined();
  });
});

describe("whether to ask again, and when (2026-12-25)", () => {
  it("a rate limit and a server's own error pass; a request, a key, a balance and a limit do not", () => {
    expect(mayPassLater(429)).toBe(true);
    expect(mayPassLater(429, "rate_limit_exceeded")).toBe(true);
    expect(mayPassLater(500)).toBe(true);
    expect(mayPassLater(529, "overloaded_error")).toBe(true);
    expect(mayPassLater(400)).toBe(false);
    expect(mayPassLater(401)).toBe(false);
    expect(mayPassLater(undefined)).toBe(false);
    // OpenAI answers a spent balance and a spend limit with a 429.
    expect(mayPassLater(429, "insufficient_quota")).toBe(false);
    expect(mayPassLater(429, "project_spend_limit_exceeded")).toBe(false);
    // The server's own word.
    const no = new Headers({ "x-should-retry": "false" });
    expect(mayPassLater(503, undefined, no)).toBe(false);
    const yes = new Headers({ "x-should-retry": "true" });
    expect(mayPassLater(503, undefined, yes)).toBe(true);
  });

  it("reads the asked wait in each way it is written", () => {
    const now = Date.parse("2026-12-25T10:00:00Z");
    const of = (h: Record<string, string>, details?: unknown) =>
      retryAfterMsOf(new Headers(h), details, now);
    expect(of({ "retry-after-ms": "1500" })).toBe(1500);
    expect(of({ "retry-after": "20" })).toBe(20_000);
    expect(of({ "retry-after": "Fri, 25 Dec 2026 10:00:30 GMT" })).toBe(30_000);
    expect(of({}, [{ retryDelay: "37.2s" }, null])).toBe(37_200);
    expect(of({ "retry-after": "0" })).toBeUndefined();
    expect(of({ "retry-after": "soon" })).toBeUndefined();
    expect(of({ "retry-after": "Fri, 25 Dec 2026 09:00:00 GMT" })).toBe(
      undefined,
    );
    expect(retryAfterMsOf(undefined)).toBeUndefined();
  });
});
