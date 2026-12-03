import type {
  ProviderAdapter,
  ProviderEvent,
  ProviderPromptFrame,
} from "@herta/core";
import { ProviderError } from "../errors.js";
import { throwIfAborted } from "../openai-compat/abort.js";
import { postJsonWithRetry } from "../openai-compat/retry-post.js";
import { parseSSE } from "../openai-compat/sse.js";
import { observedCall, type ProviderUsage } from "../usage.js";
import { mapGeminiStream } from "./stream.js";
import { GEMINI, toGeminiRequest } from "./translate.js";

export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
/** The Interactions API revision the request shapes were checked against. */
export const GEMINI_API_REVISION = "2026-05-20";

export type GeminiThinkingLevel = "low" | "medium" | "high" | "xhigh";

export interface GeminiProviderOpts {
  apiKey: string;
  model: string;
  /** `generation_config.thinking_level`. Omitted = the model's default. */
  thinkingLevel?: GeminiThinkingLevel;
  baseUrl?: string;
  /** Default 32 000 (Carbon's cap is the lowest of the three). */
  maxTokens?: number;
  maxRetries?: number;
  /** The first retry's wait (it doubles each time). Default 500 ms. */
  retryBaseMs?: number;
  fetchImpl?: typeof fetch;
  headersTimeoutMs?: number;
  idleTimeoutMs?: number;
  site?: string;
  onUsage?: (usage: ProviderUsage) => void;
  /** `service_tier: "flex"` (ADR 0088 amendment item 30): half price,
   *  minutes per call, and a call the provider may turn away (429 / 503)
   *  — the caller's retries wait those out. The dream pass's "for less"
   *  tier on Gemini. */
  serviceTier?: "flex";
}

/**
 * 板砖 on Gemini (ADR 0088 §4), through the Interactions API: the endpoint
 * whose implicit cache was seen to hold. Stateless (`store: false`): the
 * whole conversation goes each call, a reply's own steps included, its
 * thought signatures with them. Thinking cannot be turned off on these
 * models; no sampling parameters are sent (they are ignored, and to be
 * refused).
 */
export class GeminiProvider implements ProviderAdapter {
  readonly provider = GEMINI;

  constructor(private readonly opts: GeminiProviderOpts) {}

  streamChat(
    frame: ProviderPromptFrame,
    signal: AbortSignal,
  ): AsyncGenerator<ProviderEvent, void, void> {
    return observedCall(
      {
        endpoint: "chat",
        provider: GEMINI,
        model: this.opts.model,
        ...(this.opts.site !== undefined ? { site: this.opts.site } : {}),
        ...(this.opts.serviceTier !== undefined
          ? { tier: this.opts.serviceTier }
          : {}),
      },
      (stated) => this.stream(frame, signal, stated),
      this.opts.onUsage,
      signal,
    );
  }

  private async *stream(
    frame: ProviderPromptFrame,
    signal: AbortSignal,
    stated: (usage: Omit<ProviderUsage, "endpoint" | "model">) => void,
  ): AsyncGenerator<ProviderEvent, void, void> {
    throwIfAborted(signal);
    if (this.opts.apiKey.length === 0) {
      throw new ProviderError({
        code: "missing-key",
        retryable: false,
        message: "no Gemini API key",
      });
    }
    const parts = toGeminiRequest(frame, this.opts.model);
    const body = {
      model: this.opts.model,
      ...(parts.systemInstruction.length > 0
        ? { system_instruction: parts.systemInstruction }
        : {}),
      input: parts.input,
      ...(parts.tools.length > 0 ? { tools: parts.tools } : {}),
      store: false,
      stream: true,
      ...(this.opts.serviceTier !== undefined
        ? { service_tier: this.opts.serviceTier }
        : {}),
      generation_config: {
        ...(this.opts.thinkingLevel !== undefined
          ? { thinking_level: this.opts.thinkingLevel }
          : {}),
        max_output_tokens: this.opts.maxTokens ?? 32_000,
      },
    };
    const res = await postJsonWithRetry(
      {
        url: `${this.opts.baseUrl ?? GEMINI_API_BASE}/v1beta/interactions?alt=sse`,
        apiKey: this.opts.apiKey,
        keyHeader: "x-goog-api-key",
        headers: { "Api-Revision": GEMINI_API_REVISION },
        maxRetries: this.opts.maxRetries ?? 0,
        ...(this.opts.retryBaseMs !== undefined
          ? { retryBaseMs: this.opts.retryBaseMs }
          : {}),
        headersTimeoutMs: this.opts.headersTimeoutMs ?? 60_000,
        ...(this.opts.fetchImpl !== undefined
          ? { fetchImpl: this.opts.fetchImpl }
          : {}),
      },
      JSON.stringify(body),
      signal,
    );
    if (res.body === null) {
      throw new ProviderError({
        code: "sse",
        retryable: false,
        message: "the interaction had no body",
      });
    }
    yield* mapGeminiStream(
      parseSSE(res.body, signal, {
        idleTimeoutMs: this.opts.idleTimeoutMs ?? 120_000,
      }),
      this.opts.model,
      stated,
    );
  }
}

export function geminiProvider(opts: GeminiProviderOpts): ProviderAdapter {
  return new GeminiProvider(opts);
}
