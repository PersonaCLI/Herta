import type {
  ProviderAdapter,
  ProviderEvent,
  ProviderPromptFrame,
} from "@herta/core";
import { DocumentCachePlanner } from "../document-cache.js";
import { ProviderError } from "../errors.js";
import { throwIfAborted } from "../openai-compat/abort.js";
import { postJsonWithRetry } from "../openai-compat/retry-post.js";
import { parseSSE } from "../openai-compat/sse.js";
import { observedCall, type ProviderUsage } from "../usage.js";
import {
  type CompletionWindow,
  eventsOfFinishedResponse,
  runBackgroundResponse,
} from "./background.js";
import { mapOpenAIStream, policyRefusalOf } from "./stream.js";
import { OPENAI, toOpenAIRequest } from "./translate.js";

export const OPENAI_API_BASE = "https://api.openai.com";

export type OpenAIEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface OpenAIProviderOpts {
  apiKey: string;
  model: string;
  /** `reasoning.effort`. Omitted = the model's own default. */
  effort?: OpenAIEffort;
  baseUrl?: string;
  /** Default 64 000. */
  maxTokens?: number;
  /** Transport retries. Default 0: the backend's turn loop paces its own. */
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  /** To the response headers. Default 60 s. */
  headersTimeoutMs?: number;
  /** Between two events. Default 120 s. */
  idleTimeoutMs?: number;
  site?: string;
  onUsage?: (usage: ProviderUsage) => void;
  /** Background mode with a completion window (ADR 0088 amendment item
   *  30): the call is created and polled instead of streamed, at OpenAI's
   *  cheaper rate. The dream pass's "for less" tier on GPT. */
  background?: { window: CompletionWindow; pollMs?: number };
}

/**
 * 板砖 on GPT (ADR 0088 §4), through OpenAI's Responses API, the only one
 * that takes these models' function tools. Stateless (`store: false`): the
 * whole conversation goes each call, a reply's own output items included,
 * so its reasoning (encrypted, by default in this mode) carries through the
 * tool loop. The reasoning summary streams, so a long think still sends
 * events. No forced tool choice, no sampling parameters.
 */
export class OpenAIProvider implements ProviderAdapter {
  readonly provider = OPENAI;
  /** Where a frame that is one growing document is marked for the cache,
   *  from the calls it sent before (`document-cache.ts`). */
  private readonly documents = new DocumentCachePlanner();

  constructor(private readonly opts: OpenAIProviderOpts) {}

  streamChat(
    frame: ProviderPromptFrame,
    signal: AbortSignal,
  ): AsyncGenerator<ProviderEvent, void, void> {
    return observedCall(
      {
        endpoint: "chat",
        provider: OPENAI,
        model: this.opts.model,
        ...(this.opts.site !== undefined ? { site: this.opts.site } : {}),
        ...(this.opts.background !== undefined
          ? { tier: `background ${this.opts.background.window}` }
          : {}),
      },
      (stated) => namingRefusals(this.stream(frame, signal, stated)),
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
        message: "no OpenAI API key",
      });
    }
    const bg = this.opts.background;
    // A call in background mode (the dream pass's cheaper tier) keeps the
    // implicit breakpoints: OpenAI's guide says nothing of the two together.
    const parts = toOpenAIRequest(
      frame,
      this.opts.model,
      bg === undefined ? this.documents : undefined,
    );
    if (bg !== undefined) {
      const finished = await runBackgroundResponse(
        {
          baseUrl: this.opts.baseUrl ?? OPENAI_API_BASE,
          apiKey: this.opts.apiKey,
          window: bg.window,
          maxRetries: this.opts.maxRetries ?? 0,
          headersTimeoutMs: this.opts.headersTimeoutMs ?? 60_000,
          ...(this.opts.fetchImpl !== undefined
            ? { fetchImpl: this.opts.fetchImpl }
            : {}),
          ...(bg.pollMs !== undefined ? { pollMs: bg.pollMs } : {}),
        },
        {
          model: this.opts.model,
          input: parts.input,
          ...(parts.tools.length > 0 ? { tools: parts.tools } : {}),
          reasoning: {
            ...(this.opts.effort !== undefined
              ? { effort: this.opts.effort }
              : {}),
            summary: "auto",
          },
          max_output_tokens: this.opts.maxTokens ?? 64_000,
          store: false,
        },
        signal,
      );
      yield* mapOpenAIStream(
        eventsOfFinishedResponse(finished),
        this.opts.model,
        stated,
      );
      return;
    }
    const body = {
      model: this.opts.model,
      input: parts.input,
      ...(parts.tools.length > 0 ? { tools: parts.tools } : {}),
      ...(parts.explicitCache
        ? { prompt_cache_options: { mode: "explicit" } }
        : {}),
      reasoning: {
        ...(this.opts.effort !== undefined ? { effort: this.opts.effort } : {}),
        summary: "auto",
      },
      max_output_tokens: this.opts.maxTokens ?? 64_000,
      store: false,
      stream: true,
    };
    const res = await postJsonWithRetry(
      {
        url: `${this.opts.baseUrl ?? OPENAI_API_BASE}/v1/responses`,
        apiKey: this.opts.apiKey,
        maxRetries: this.opts.maxRetries ?? 0,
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
        message: "the response had no body",
      });
    }
    yield* mapOpenAIStream(
      parseSSE(res.body, signal, {
        idleTimeoutMs: this.opts.idleTimeoutMs ?? 120_000,
      }),
      this.opts.model,
      stated,
    );
  }
}

/** The stream, with its policy check's error as the refusal it is. */
async function* namingRefusals(
  events: AsyncGenerator<ProviderEvent, void, void>,
): AsyncGenerator<ProviderEvent, void, void> {
  try {
    yield* events;
  } catch (err) {
    throw policyRefusalOf(err) ?? err;
  }
}

export function openaiProvider(opts: OpenAIProviderOpts): ProviderAdapter {
  return new OpenAIProvider(opts);
}
