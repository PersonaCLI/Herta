import Anthropic from "@anthropic-ai/sdk";
import type {
  ProviderAdapter,
  ProviderEvent,
  ProviderPromptFrame,
} from "@herta/core";
import { DocumentCachePlanner } from "../document-cache.js";
import { mayPassLater, ProviderError, retryAfterMsOf } from "../errors.js";
import { sendableKey } from "../key-text.js";
import { abortError, throwIfAborted } from "../openai-compat/abort.js";
import { isTlsOrProxyFailure, providerFetch } from "../transport.js";
import { observedCall, type ProviderUsage } from "../usage.js";
import { mapAnthropicStream } from "./stream.js";
import { ANTHROPIC, toAnthropicRequest } from "./translate.js";

/** Lets a request set `thinking.block_binding` (ADR 0088 §7). */
export const ANTHROPIC_BETAS = ["thinking-binding-controls-2026-08-01"];

export const ANTHROPIC_API_BASE = "https://api.anthropic.com";

export type AnthropicEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AnthropicProviderOpts {
  apiKey: string;
  model: string;
  /** `output_config.effort`. Omitted = the model's own default. */
  effort?: AnthropicEffort;
  baseUrl?: string;
  /** Default 64 000: streamed, so a long reply never meets a request
   *  timeout. */
  maxTokens?: number;
  /** The SDK's own retries. Default 0: the backend's turn loop paces its
   *  retries with its own policy (`backend-error-policy.ts`). */
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  /** From the request to its first event. Default 60 s. */
  firstEventTimeoutMs?: number;
  /** Between two events once the reply has begun. Default 120 s. Thinking
   *  is streamed as summaries, so a long think still sends events. */
  idleTimeoutMs?: number;
  /** Which of the harness's roles this provider serves; rides its usage
   *  lines. */
  site?: string;
  onUsage?: (usage: ProviderUsage) => void;
}

/**
 * 板砖 on Claude (ADR 0088 §4), through Anthropic's Messages API and its
 * official SDK.
 *
 * Every request:
 * - thinks adaptively, its thinking streamed as summaries, and asks the API
 *   to DROP a thinking block whose history the harness changed (the trim,
 *   the step-limit notice) instead of rejecting the request (§7);
 * - forces no tool choice, which these models refuse;
 * - names no fallback model: a refusal ends the call as a refusal, so the
 *   model in the usage log is the model that answered (§18).
 */
export class AnthropicProvider implements ProviderAdapter {
  readonly provider = ANTHROPIC;
  private readonly client: Anthropic;
  /** Where this provider's documents are cut and marked for the cache:
   *  from the calls it sent before (`document-cache.ts`). */
  private readonly documents = new DocumentCachePlanner();

  constructor(private readonly opts: AnthropicProviderOpts) {
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      // Always explicit: left out, the SDK reads ANTHROPIC_BASE_URL from the
      // process environment, and a variable set for another tool would send
      // this key to that tool's host.
      baseURL: opts.baseUrl ?? ANTHROPIC_API_BASE,
      maxRetries: opts.maxRetries ?? 0,
      // Resolved per request, so a transport installed after construction
      // (the desktop's `net.fetch`, a lab's proxy) is the one used.
      fetch: (url, init) => (opts.fetchImpl ?? providerFetch())(url, init),
    });
  }

  streamChat(
    frame: ProviderPromptFrame,
    signal: AbortSignal,
  ): AsyncGenerator<ProviderEvent, void, void> {
    return observedCall(
      {
        endpoint: "chat",
        provider: ANTHROPIC,
        model: this.opts.model,
        ...(this.opts.site !== undefined ? { site: this.opts.site } : {}),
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
        message: "no Anthropic API key",
      });
    }
    sendableKey(this.opts.apiKey);
    const { model } = this.opts;
    const parts = toAnthropicRequest(frame, model, this.documents);

    // One controller per call, linked to the caller's signal for the call's
    // life only, so a run of a hundred calls leaves no listeners behind.
    const local = new AbortController();
    const onAbort = (): void => local.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stalled = false;
    let begun = false;
    const arm = (ms: number): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        local.abort();
      }, ms);
    };
    const idleMs = this.opts.idleTimeoutMs ?? 120_000;

    try {
      // The request and each read race the abort, so a stall or an
      // interrupt ends the call even on a transport that does not notice its
      // signal.
      const aborted = new Promise<never>((_, reject) => {
        const fail = (): void => reject(abortError());
        if (local.signal.aborted) fail();
        else local.signal.addEventListener("abort", fail, { once: true });
      });
      aborted.catch(() => {});
      arm(this.opts.firstEventTimeoutMs ?? 60_000);
      const request = this.client.beta.messages.create(
        {
          model,
          max_tokens: this.opts.maxTokens ?? 64_000,
          system: parts.system,
          ...(parts.tools.length > 0 ? { tools: parts.tools } : {}),
          messages: parts.messages,
          thinking: {
            type: "adaptive",
            display: "summarized",
            block_binding: { prefix_mismatch_behavior: "drop_block" },
          },
          ...(this.opts.effort !== undefined
            ? { output_config: { effort: this.opts.effort } }
            : {}),
          ...(parts.autoCache ? { cache_control: { type: "ephemeral" } } : {}),
          betas: ANTHROPIC_BETAS,
          stream: true,
        },
        { signal: local.signal },
      );
      request.catch(() => {});
      const raw = await Promise.race([request, aborted]);
      const events = (async function* () {
        const it = raw[Symbol.asyncIterator]();
        try {
          while (true) {
            const next = await Promise.race([it.next(), aborted]);
            if (next.done === true) return;
            arm(idleMs);
            yield next.value;
          }
        } finally {
          raw.controller.abort();
          void it.return?.().catch(() => {});
        }
      })();
      for await (const ev of mapAnthropicStream(events, model, stated)) {
        if (ev.type !== "finish") begun = true;
        yield ev;
      }
    } catch (err) {
      if (signal.aborted) throw abortError();
      if (stalled) {
        throw new ProviderError({
          code: "stall",
          // Nothing read yet: a retry repeats nothing.
          retryable: !begun,
          message: begun
            ? `Claude's stream went silent for ${idleMs / 1000}s`
            : "Claude did not begin its reply in time",
        });
      }
      throw toProviderError(err);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }
}

/** The SDK's errors in the shape the backend's retry policy reads. */
export function toProviderError(err: unknown): unknown {
  if (err instanceof ProviderError) return err;
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return new ProviderError({
      code: "stall",
      retryable: true,
      message: err.message,
      cause: err,
    });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    const tls = isTlsOrProxyFailure(err);
    return new ProviderError({
      code: tls ? "network-tls" : "network",
      retryable: !tls,
      message: err.message,
      cause: err,
    });
  }
  if (err instanceof Anthropic.APIError) {
    // An error event inside the stream carries no HTTP status; its type says
    // what it would have been.
    const body = (
      err.error as
        | { error?: { type?: unknown; details?: { error_code?: unknown } } }
        | undefined
    )?.error;
    const type = body?.type;
    // A spend limit is a `rate_limit_error` whose details say which.
    const apiCode = [body?.details?.error_code, type].find(
      (c) => typeof c === "string",
    ) as string | undefined;
    const status =
      err.status ??
      (type === "overloaded_error"
        ? 529
        : type === "api_error"
          ? 500
          : type === "rate_limit_error"
            ? 429
            : undefined);
    const retryAfterMs = retryAfterMsOf(err.headers);
    return new ProviderError({
      code: "http",
      ...(status !== undefined ? { status } : {}),
      ...(apiCode !== undefined ? { apiCode } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      retryable: mayPassLater(status, apiCode, err.headers),
      message: err.message,
      cause: err,
    });
  }
  return err;
}

export function anthropicProvider(
  opts: AnthropicProviderOpts,
): ProviderAdapter {
  return new AnthropicProvider(opts);
}
