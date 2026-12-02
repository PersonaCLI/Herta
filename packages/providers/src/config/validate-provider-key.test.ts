import { describe, expect, it, vi } from "vitest";
import { validateProviderKey } from "./validate-provider-key.js";

/** A fetch that answers every call with `status`, and keeps what it was
 *  asked. */
function fetchReturning(status: number) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return new Response(status === 200 ? '{"data":[]}' : "nope", { status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("validateProviderKey (ADR 0088 §20)", () => {
  it("asks each provider's model list with its own key header", async () => {
    const seen: Record<
      string,
      { url: string; headers: Record<string, string> }
    > = {};
    for (const provider of ["anthropic", "openai", "gemini"] as const) {
      const { fetchImpl, calls } = fetchReturning(200);
      expect(await validateProviderKey(provider, " k-1 ", { fetchImpl })).toBe(
        "valid",
      );
      const call = calls[0];
      if (call === undefined) throw new Error("no call");
      seen[provider] = call;
    }
    expect(seen.anthropic?.url).toBe(
      "https://api.anthropic.com/v1/models?limit=1",
    );
    expect(seen.anthropic?.headers).toEqual({
      "x-api-key": "k-1",
      "anthropic-version": "2023-06-01",
    });
    expect(seen.openai?.url).toBe("https://api.openai.com/v1/models");
    expect(seen.openai?.headers).toEqual({ authorization: "Bearer k-1" });
    expect(seen.gemini?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
    );
    expect(seen.gemini?.headers).toEqual({ "x-goog-api-key": "k-1" });
  });

  it("a 401 or 403 is a rejected key on every provider", async () => {
    for (const provider of ["anthropic", "openai", "gemini"] as const) {
      for (const status of [401, 403]) {
        const { fetchImpl } = fetchReturning(status);
        expect(await validateProviderKey(provider, "k", { fetchImpl })).toBe(
          "rejected",
        );
      }
    }
  });

  it("Gemini's 400 is its answer to a bad key; elsewhere a 400 proves nothing", async () => {
    expect(
      await validateProviderKey("gemini", "k", {
        fetchImpl: fetchReturning(400).fetchImpl,
      }),
    ).toBe("rejected");
    expect(
      await validateProviderKey("openai", "k", {
        fetchImpl: fetchReturning(400).fetchImpl,
      }),
    ).toBe("unreachable");
  });

  it("a 5xx, a 429 or a network failure cannot confirm either way", async () => {
    for (const status of [500, 429]) {
      expect(
        await validateProviderKey("anthropic", "k", {
          fetchImpl: fetchReturning(status).fetchImpl,
        }),
      ).toBe("unreachable");
    }
    const failing = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(
      await validateProviderKey("gemini", "k", { fetchImpl: failing }),
    ).toBe("unreachable");
  });

  it("an empty key is rejected without a call", async () => {
    const { fetchImpl, calls } = fetchReturning(200);
    expect(await validateProviderKey("openai", "   ", { fetchImpl })).toBe(
      "rejected",
    );
    expect(calls).toHaveLength(0);
  });

  it("DeepSeek's key goes to DeepSeek's own check", async () => {
    const { fetchImpl, calls } = fetchReturning(200);
    expect(await validateProviderKey("deepseek", "sk-1", { fetchImpl })).toBe(
      "valid",
    );
    expect(calls[0]?.url).toBe("https://api.deepseek.com/models");
  });
});
