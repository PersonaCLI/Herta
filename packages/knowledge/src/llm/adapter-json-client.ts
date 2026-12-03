import type { ProviderAdapter } from "@herta/core";
import { chatFrame } from "@herta/herta";
import {
  geminiProvider,
  openaiProvider,
  type ProviderFailure,
  providerFailureOf,
} from "@herta/providers";
import {
  geminiThinkingLevel,
  gptEffort,
  type ProviderId,
  providerOf,
} from "@herta/providers/catalog";
import type {
  DeepSeekChatResponse,
  DeepSeekClient,
  DisambiguationBatchInput,
  ReasoningEffort,
} from "./types.js";

/**
 * The dream pass on GPT or Gemini (ADR 0088 amendment, items 24, 27, 28).
 *
 * The pass asks for JSON in its prompts already (DeepSeek's JSON mode needs
 * the word), so on another provider the same system text and user payload
 * go to its own adapter as one chat request and the reply's text is the
 * JSON — parsed by the pass as before (`jsonCall`: unparseable is no
 * answer). One thing is unwrapped: a fence around the whole reply. Gemini 4
 * Hydrogen sent 8 of its 28 replies in the dream lab inside a ```json fence
 * (gate replies only), each of which would otherwise have read as no answer
 * and consumed its episode ("Step 6a as measured").
 *
 * The pass's two efforts map through the catalog (item 24): `max`, the page,
 * to the model's highest (GPT `max`, Gemini `xhigh` or Carbon's `high`);
 * `high`, every gate and the refine, to its `high`.
 *
 * A refusal, or a 403 that says the model is suspended, ends the pass at
 * once (item 28): the call throws, the pass aborts on it as on any transport
 * failure, and this client refuses every later call. `stopped` says why, for
 * the host to stand the dream role down to DeepSeek Pro.
 */
export interface AdapterJsonClientOptions {
  /** A catalog model of GPT or Gemini. */
  readonly model: string;
  readonly keys: { readonly openai?: string; readonly gemini?: string };
  /** Cuts every call (the host's dispose). */
  readonly signal?: AbortSignal;
  /** "Dream for less" (ADR 0088 amendment item 30): Gemini's flex tier,
   *  GPT's background mode with the `2h` window. */
  readonly cheaper?: boolean;
  /** Test seam: the adapter a call at `effort` goes through. */
  readonly adapterFor?: (effort: ReasoningEffort) => ProviderAdapter;
  /** Test seam: the transport the built adapters use. */
  readonly fetchImpl?: typeof fetch;
}

/** Why a dream client stopped sending: the provider declined or suspended. */
export interface DreamProviderStop {
  readonly provider: ProviderId;
  readonly failure: ProviderFailure;
}

/** Transport retries before a reply starts (a 429, a 5xx, a dropped
 *  connection), as Herta's chat providers have: the pass retries nothing
 *  itself, and a failed call aborts it. */
const DREAM_RETRIES = 2;

/** Gemini's flex tier turns a call away with a 429 or 503 when it is busy
 *  (seen live 2026-12-03: a 503, "high demand"). Waited out three times
 *  over about ten minutes (80 s, 160 s, 320 s, give or take), then the pass
 *  stops as on any transport failure, the episode not consumed (item 32). A
 *  flex call may take up to 15 minutes, so its deadlines are longer than a
 *  standard call's. */
const FLEX_RETRIES = 3;
const FLEX_RETRY_BASE_MS = 80_000;
const FLEX_DEADLINE_MS = 16 * 60_000;

export class AdapterJsonClient implements DeepSeekClient {
  /** Set by a refusal or a suspension; every later call throws. */
  stopped: DreamProviderStop | null = null;
  private readonly adapters = new Map<ReasoningEffort, ProviderAdapter>();

  constructor(private readonly opts: AdapterJsonClientOptions) {}

  async chatJson(
    input: DisambiguationBatchInput,
  ): Promise<DeepSeekChatResponse> {
    if (this.stopped !== null) {
      throw new Error(
        `dream: ${this.stopped.provider} ${this.stopped.failure === "refusal" ? "declined a request" : "suspended the account's access"}; no more calls this pass`,
      );
    }
    const effort = input.reasoningEffort ?? "high";
    let text = "";
    try {
      for await (const ev of this.adapter(effort).streamChat(
        chatFrame(input.systemPrompt, input.userPayload),
        this.opts.signal ?? new AbortController().signal,
      )) {
        if (ev.type === "text-delta") text += ev.text;
        else if (ev.type === "finish") break;
      }
    } catch (err) {
      const failure = providerFailureOf(err);
      if (failure !== null) {
        this.stopped = { provider: providerOf(this.opts.model), failure };
      }
      throw err;
    }
    return { rawJsonText: unwrapJsonReply(text), model: this.opts.model };
  }

  private adapter(effort: ReasoningEffort): ProviderAdapter {
    const cached = this.adapters.get(effort);
    if (cached !== undefined) return cached;
    const built =
      this.opts.adapterFor?.(effort) ?? buildAdapter(this.opts, effort);
    this.adapters.set(effort, built);
    return built;
  }
}

function buildAdapter(
  opts: AdapterJsonClientOptions,
  effort: ReasoningEffort,
): ProviderAdapter {
  const { model } = opts;
  switch (providerOf(model)) {
    case "openai":
      return openaiProvider({
        apiKey: opts.keys.openai ?? "",
        model,
        effort: gptEffort(effort),
        maxRetries: DREAM_RETRIES,
        site: "dream",
        ...(opts.cheaper === true ? { background: { window: "2h" } } : {}),
        ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
      });
    case "gemini":
      return geminiProvider({
        apiKey: opts.keys.gemini ?? "",
        model,
        thinkingLevel: geminiThinkingLevel(model, effort),
        site: "dream",
        ...(opts.cheaper === true
          ? {
              serviceTier: "flex",
              maxRetries: FLEX_RETRIES,
              retryBaseMs: FLEX_RETRY_BASE_MS,
              headersTimeoutMs: FLEX_DEADLINE_MS,
              idleTimeoutMs: FLEX_DEADLINE_MS,
            }
          : { maxRetries: DREAM_RETRIES }),
        ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
      });
    default:
      throw new Error(`dream: ${model} is not a GPT or Gemini model`);
  }
}

/**
 * A reply's JSON as the pass parses it: the reply as it came, or the inside
 * of one fence around the whole of it (```json … ``` or ``` … ```). Anything
 * else is left for `jsonCall`, which reads what does not parse as no answer.
 * Pure.
 */
export function unwrapJsonReply(text: string): string {
  const t = text.trim();
  const fenced = /^```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```$/.exec(t);
  return fenced?.[1] !== undefined ? fenced[1].trim() : t;
}
