import type { BackendPromptFrame, ProviderAdapter } from "@herta/core";
import { anthropicProvider } from "../anthropic/provider.js";
import { type ProviderId, providerOf } from "../catalog.js";
import { deepseekCompletionProvider } from "../deepseek/completion-factory.js";
import { deepseekProvider } from "../deepseek/factory.js";
import { providerFailureOf } from "../errors.js";
import { geminiProvider } from "../gemini/provider.js";
import { openaiProvider } from "../openai/provider.js";

/** Why a check did not pass (ADR 0088 amendment 2026-12-04). */
export type ModelCheckFailure =
  /** The provider has no key here. */
  | "no_key"
  /** The provider turned the key away (401, or a 403 that is not a
   *  suspension). */
  | "key_rejected"
  /** The provider does not serve that name to this key (404, or a 400
   *  about the model). */
  | "unknown_model"
  /** The model declined the request (ADR 0088 §18). */
  | "refused"
  /** The provider suspended the account's access (§19). */
  | "suspended"
  /** No answer: the network, a certificate, a stall, the deadline. */
  | "unreachable"
  /** Any other status. */
  | "failed";

export type ModelCheck =
  | {
      readonly ok: true;
      /** DeepSeek only: whether its completion mode took the name too. */
      readonly completion?: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: ModelCheckFailure;
      readonly status?: number;
    };

export interface CheckModelOpts {
  readonly model: string;
  /** The key of the provider that serves `model` (DeepSeek's for a
   *  DeepSeek name). */
  readonly key: string;
  /** DeepSeek's dev base URL (`HERTA_DEEPSEEK_BASE_URL`), as its chat and
   *  completion calls take it elsewhere. */
  readonly deepseekBaseUrl?: string;
  /** For the whole check. Default 45 s: a reasoning model thinks before its
   *  first word even at its lowest setting. */
  readonly timeoutMs?: number;
  /** Test seam. */
  readonly fetchImpl?: typeof fetch;
}

/** Usage lines name the check as their role. */
const SITE = "model-check";

/** One short instruction and one trivial tool: the reply is a word, and a
 *  model that cannot take function tools fails here instead of in 板砖's
 *  first run. Nothing about Herta, and no request for a thought (ADR 0088
 *  §12): the check is the same call for every role. */
const CHECK_FRAME: BackendPromptFrame = {
  backendSystem:
    "This request checks that the model answers. Reply with the single word: ok.",
  scopedMemory: "",
  toolSchemas: [
    {
      name: "noop",
      description: "Does nothing. Not needed for this request.",
      inputSchema: { type: "object", properties: {} },
    },
  ],
  messages: [{ role: "user", text: "ok?", ts: new Date(0).toISOString() }],
};

/**
 * Whether a model the table does not list answers on this key, before the
 * owner may pick it (Settings → 模型 → 其他…, ADR 0088 amendment
 * 2026-12-04): one short call through the adapter its roles use, at the
 * lowest setting each provider has, with no retries — a few dozen tokens on
 * the owner's key. A DeepSeek name is also tried in completion mode, where
 * Herta and the prediction run on DeepSeek: a one-line completion. A
 * refusal ends the check at once, as a refusal ends any call (§18).
 *
 * Main-process / CLI use only: the key must not reach the renderer.
 */
export async function checkModel(opts: CheckModelOpts): Promise<ModelCheck> {
  const provider = providerOf(opts.model);
  const key = opts.key.trim();
  if (key === "") return { ok: false, reason: "no_key" };
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 45_000);
  const chat = await tryChat(adapterFor(provider, opts, key), signal);
  if (!chat.ok || provider !== "deepseek") return chat;
  return { ok: true, completion: await tryCompletion(opts, key, signal) };
}

function adapterFor(
  provider: ProviderId,
  opts: CheckModelOpts,
  key: string,
): ProviderAdapter {
  const fetchImpl =
    opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {};
  switch (provider) {
    case "anthropic":
      return anthropicProvider({
        site: SITE,
        apiKey: key,
        model: opts.model,
        effort: "low",
        maxTokens: 2_000,
        maxRetries: 0,
        ...fetchImpl,
      });
    case "openai":
      return openaiProvider({
        site: SITE,
        apiKey: key,
        model: opts.model,
        effort: "low",
        maxTokens: 2_000,
        maxRetries: 0,
        ...fetchImpl,
      });
    case "gemini":
      return geminiProvider({
        site: SITE,
        apiKey: key,
        model: opts.model,
        thinkingLevel: "low",
        maxTokens: 2_000,
        maxRetries: 0,
        ...fetchImpl,
      });
    case "deepseek":
      return deepseekProvider({
        site: SITE,
        apiKey: key,
        model: opts.model,
        thinking: false,
        maxTokens: 16,
        maxRetries: 0,
        ...(opts.deepseekBaseUrl !== undefined
          ? { baseUrl: opts.deepseekBaseUrl }
          : {}),
        ...fetchImpl,
      });
  }
}

async function tryChat(
  adapter: ProviderAdapter,
  signal: AbortSignal,
): Promise<ModelCheck> {
  try {
    for await (const ev of adapter.streamChat(CHECK_FRAME, signal)) {
      if (ev.type === "finish") {
        return ev.reason === "error"
          ? { ok: false, reason: "failed" }
          : { ok: true };
      }
    }
    return { ok: true };
  } catch (err) {
    return failureOf(err, signal);
  }
}

async function tryCompletion(
  opts: CheckModelOpts,
  key: string,
  signal: AbortSignal,
): Promise<boolean> {
  const adapter = deepseekCompletionProvider({
    site: SITE,
    apiKey: key,
    maxRetries: 0,
    ...(opts.deepseekBaseUrl !== undefined
      ? { baseUrl: opts.deepseekBaseUrl }
      : {}),
    ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
  });
  try {
    for await (const ev of adapter.streamCompletion(
      { model: opts.model, prompt: "1, 2, 3,", stop: ["\n"], maxTokens: 4 },
      signal,
    )) {
      if (ev.type === "finish") return ev.reason !== "error";
    }
    return true;
  } catch {
    return false;
  }
}

/** What a failed call says about the model, the key or the way there. */
export function failureOf(err: unknown, signal?: AbortSignal): ModelCheck {
  const failure = providerFailureOf(err);
  if (failure === "refusal") return { ok: false, reason: "refused" };
  if (failure === "suspended") {
    return { ok: false, reason: "suspended", status: 403 };
  }
  if (signal?.aborted === true) return { ok: false, reason: "unreachable" };
  const e = findShape(err);
  if (e.code === "missing-key") return { ok: false, reason: "no_key" };
  if (e.code === "unusable-key") return { ok: false, reason: "key_rejected" };
  if (
    e.code === "network" ||
    e.code === "network-tls" ||
    e.code === "stall" ||
    e.code === "sse"
  ) {
    return { ok: false, reason: "unreachable" };
  }
  const status = e.status;
  if (status === 401 || status === 403) {
    return { ok: false, reason: "key_rejected", status };
  }
  if (status === 404) return { ok: false, reason: "unknown_model", status };
  if (status === 400 && /model/i.test(e.message)) {
    return { ok: false, reason: "unknown_model", status };
  }
  return {
    ok: false,
    reason: "failed",
    ...(status !== undefined ? { status } : {}),
  };
}

/** The first `code` and `status` along an error's causes, and every
 *  message along them joined (a provider's wording of a bad model is
 *  sometimes on the cause). */
function findShape(err: unknown): {
  code?: string;
  status?: number;
  message: string;
} {
  const seen = new Set<unknown>();
  let e: unknown = err;
  let code: string | undefined;
  let status: number | undefined;
  const messages: string[] = [];
  while (typeof e === "object" && e !== null && !seen.has(e)) {
    seen.add(e);
    const o = e as {
      code?: unknown;
      status?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (code === undefined && typeof o.code === "string") code = o.code;
    if (status === undefined && typeof o.status === "number") {
      status = o.status;
    }
    if (typeof o.message === "string") messages.push(o.message);
    e = o.cause;
  }
  return {
    ...(code !== undefined ? { code } : {}),
    ...(status !== undefined ? { status } : {}),
    message: messages.join(" "),
  };
}
