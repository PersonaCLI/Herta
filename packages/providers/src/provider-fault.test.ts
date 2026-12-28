import type { BackendPromptFrame, ProviderAdapter } from "@herta/core";
import { describe, expect, it } from "vitest";
import { AnthropicProvider } from "./anthropic/provider.js";
import { deepseekProvider } from "./deepseek/factory.js";
import { ProviderError, providerFaultOf } from "./errors.js";
import { GeminiProvider } from "./gemini/provider.js";
import { OpenAIProvider } from "./openai/provider.js";

// What a failed turn tells its reader is decided by whose API failed and what
// that API said (2026-12-16). Every message named DeepSeek and read the
// status by DeepSeek's table, which the other three do not share.

const FRAME: BackendPromptFrame = {
  backendSystem: "contract",
  scopedMemory: "",
  toolSchemas: [],
  messages: [{ role: "user", text: "go", ts: "2026-12-16T00:00:00.000Z" }],
};

const ADAPTERS = {
  deepseek: (fetchImpl: typeof fetch, apiKey = "k") =>
    deepseekProvider({ apiKey, fetchImpl, maxRetries: 0 }),
  anthropic: (fetchImpl: typeof fetch, apiKey = "k") =>
    new AnthropicProvider({
      apiKey,
      fetchImpl,
      model: "claude-opus-5-5",
      maxRetries: 0,
    }),
  openai: (fetchImpl: typeof fetch, apiKey = "k") =>
    new OpenAIProvider({ apiKey, fetchImpl, model: "gpt-6.2-sol" }),
  gemini: (fetchImpl: typeof fetch, apiKey = "k") =>
    new GeminiProvider({ apiKey, fetchImpl, model: "gemini-4-carbon" }),
} as const;
type Name = keyof typeof ADAPTERS;

async function failureOf(adapter: ProviderAdapter): Promise<unknown> {
  try {
    for await (const _ of adapter.streamChat(
      FRAME,
      new AbortController().signal,
    )) {
      // read to its failure
    }
  } catch (err) {
    return err;
  }
  throw new Error("the call did not fail");
}

/** The adapter's failure on an answer of `status` with `body`. */
const answered = (name: Name, status: number, body: unknown) =>
  failureOf(
    ADAPTERS[name]((async () =>
      Response.json(body, { status })) as typeof fetch),
  );

const claude = (type: string, message: string, details?: unknown) => ({
  type: "error",
  error: { type, message, ...(details !== undefined ? { details } : {}) },
});

describe("a failed call says whose API it was and what went wrong", () => {
  it.each<[Name, string, number, unknown]>([
    // A bad key. GPT's and Gemini's bodies are what a made-up key got.
    ["deepseek", "key-rejected", 401, { error: { message: "auth fails" } }],
    [
      "anthropic",
      "key-rejected",
      401,
      claude("authentication_error", "invalid x-api-key"),
    ],
    [
      "openai",
      "key-rejected",
      401,
      {
        error: {
          message: "Incorrect API key provided",
          type: "invalid_request_error",
          code: "invalid_api_key",
        },
      },
    ],
    [
      "gemini",
      "key-rejected",
      400,
      {
        error: {
          code: 400,
          message: "API key not valid. Please pass a valid API key.",
          status: "INVALID_ARGUMENT",
          details: [{ reason: "API_KEY_INVALID" }],
        },
      },
    ],
    [
      "gemini",
      "key-rejected",
      403,
      {
        error: {
          code: "permission_denied",
          message: "Your API key was reported as leaked.",
        },
      },
    ],
    // A spent balance.
    ["deepseek", "no-balance", 402, { error: { message: "Insufficient" } }],
    ["anthropic", "no-balance", 402, claude("billing_error", "billing")],
    [
      "anthropic",
      "no-balance",
      400,
      claude("invalid_request_error", "Your credit balance is too low"),
    ],
    [
      "openai",
      "no-balance",
      429,
      {
        error: {
          message: "You have no credits left",
          type: "insufficient_quota",
          code: "credit_balance_exhausted",
        },
      },
    ],
    [
      "gemini",
      "no-balance",
      402,
      { error: { code: "payment_required", message: "depleted" } },
    ],
    // A limit that a moment's wait does not lift, and one that it does.
    [
      "anthropic",
      "limit-reached",
      429,
      claude("rate_limit_error", "spend limit", {
        error_code: "enforced_spend_limit_reached",
      }),
    ],
    [
      "openai",
      "limit-reached",
      429,
      {
        error: {
          message: "limit",
          type: "insufficient_quota",
          code: "project_spend_limit_exceeded",
        },
      },
    ],
    [
      "gemini",
      "limit-reached",
      429,
      { error: { code: "quota_exceeded", message: "daily quota" } },
    ],
    ["deepseek", "rate-limited", 429, { error: { message: "slow down" } }],
    ["anthropic", "rate-limited", 429, claude("rate_limit_error", "slow")],
    [
      "openai",
      "rate-limited",
      429,
      { error: { message: "slow", code: "rate_limit_exceeded" } },
    ],
    // A model, or an address, that is not there (2026-12-28).
    [
      "deepseek",
      "model-unavailable",
      400,
      { error: { message: "Model Not Exist", type: "invalid_request_error" } },
    ],
    [
      "deepseek",
      "model-unavailable",
      400,
      {
        error: {
          message:
            "The supported API model names are deepseek-flash or deepseek-v4-pro, but you passed deepseek-v4.",
        },
      },
    ],
    ["deepseek", "model-unavailable", 404, "Not Found"],
    [
      "anthropic",
      "model-unavailable",
      404,
      claude("not_found_error", "model: claude-opus-5-5"),
    ],
    [
      "openai",
      "model-unavailable",
      404,
      {
        error: {
          message:
            "The model `gpt-6.2-sol` does not exist or you do not have access to it.",
          type: "invalid_request_error",
          code: "model_not_found",
        },
      },
    ],
    [
      "openai",
      "model-unavailable",
      403,
      {
        error: {
          message:
            "Project `proj_x` does not have access to model `gpt-6.2-sol`",
          code: "model_not_found",
        },
      },
    ],
    [
      "gemini",
      "model-unavailable",
      404,
      {
        error: {
          code: 404,
          message: "models/gemini-4-carbon is not found",
          status: "NOT_FOUND",
        },
      },
    ],
    ["openai", "model-unavailable", 410, { error: { message: "Gone" } }],
    // No access, overload, and a fault of theirs.
    [
      "openai",
      "no-access",
      403,
      { error: { message: "Country, region, or territory not supported" } },
    ],
    ["anthropic", "busy", 529, claude("overloaded_error", "Overloaded")],
    ["deepseek", "busy", 503, { error: { message: "overloaded" } }],
    ["openai", "server-error", 500, { error: { message: "oops" } }],
    ["deepseek", "server-error", 502, "bad gateway"],
  ])("%s: %s (%i)", async (name, fault, status, body) => {
    const err = await answered(name, status, body);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({ provider: name, status });
    expect(providerFaultOf(err)).toBe(fault);
  });

  it.each([
    "bad",
    // Each names the model, and none says it is gone: the request is ours.
    "This model's maximum context length is 400000 tokens.",
    "Unsupported parameter: 'temperature' is not supported with this model.",
    "Invalid value: 'xhigh'. The model `gpt-6.2-sol` supports low and high.",
  ])("a request that was malformed is nobody's to fix: no cause is named (%s)", async (message) => {
    const err = await answered("deepseek", 400, { error: { message } });
    expect(providerFaultOf(err)).toBeNull();
  });

  it.each(
    Object.keys(ADAPTERS) as Name[],
  )("%s with a key no request can carry says so, and nothing is sent", async (name) => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return Response.json({});
    }) as typeof fetch;
    const err = await failureOf(ADAPTERS[name](fetchImpl, "ｓｋ-abcd"));
    expect(err).toMatchObject({
      provider: name,
      code: "unusable-key",
      retryable: false,
    });
    expect(providerFaultOf(err)).toBe("key-unusable");
    expect(calls).toBe(0);
  });

  it.each([
    "anthropic",
    "openai",
    "gemini",
  ] as const)("%s with no key says so", async (name) => {
    const err = await failureOf(ADAPTERS[name](fetch, ""));
    expect(err).toMatchObject({ provider: name, code: "missing-key" });
    expect(providerFaultOf(err)).toBe("no-key");
  });

  it("a lost connection carries the name too, and no cause", async () => {
    const err = await failureOf(
      ADAPTERS.openai((async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch),
    );
    expect(err).toMatchObject({ provider: "openai", code: "network" });
    expect(providerFaultOf(err)).toBeNull();
  });
});
