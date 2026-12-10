import type { DeepSeekClient, ReasoningEffort } from "../llm/types.js";

/**
 * The LLM call itself failed (network, HTTP status, response shape) — as
 * opposed to the model returning unparseable content. The pass treats this as
 * an abort signal: the in-flight episode is NOT recorded in the ledger, so it
 * stays undreamed and is retried on the next pass. Conflating the two (the old
 * behavior) meant a transient DeepSeek outage permanently consumed every
 * in-flight episode as "skipped"/"archived".
 */
export class DreamTransportError extends Error {
  constructor(
    public readonly detail: string,
    /** The provider turned this request away for what it holds (ADR 0008
     *  amendment 2026-12-10) — see `isRefusal`. The pass sets the episode
     *  aside instead of aborting on it. */
    public readonly refused = false,
  ) {
    super(`dream: LLM call failed: ${detail}`);
    this.name = "DreamTransportError";
  }
}

/**
 * Whether a call's failure is the provider refusing THIS request, as it
 * would again: a 400 or 422 — DeepSeek's documented codes for a request it
 * will not take as sent (Invalid Format, Invalid Parameters; its error-code
 * page names no code for content it declines) — or a model's stated refusal
 * (`code: "refusal"`). Read from the error's shape through `.cause`, as the
 * providers' `providerFailureOf` reads it. A key, a balance, a rate limit, a
 * server error, a timeout or a lost connection is never a refusal: those are
 * the outages the abort contract exists for. A 400 that EVERY request gets
 * (a request the harness builds wrong) is not this episode's either; the
 * pass counts a refusal only once a later call succeeded.
 */
export function isRefusal(err: unknown): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (typeof e === "object" && e !== null && !seen.has(e)) {
    seen.add(e);
    const o = e as { code?: unknown; status?: unknown; cause?: unknown };
    if (o.code === "refusal") return true;
    if (o.status === 400 || o.status === 422) return true;
    e = o.cause;
  }
  return false;
}

/**
 * Call the model and parse its JSON reply.
 *
 * - Call failure (client throw) → DreamTransportError, propagated so the pass
 *   aborts without consuming the episode.
 * - Parse failure on a successful response → undefined — a model-quality
 *   failure the caller may consume (skip/archive) like any other bad output.
 */
export async function jsonCall<T>(
  client: DeepSeekClient,
  prompt: { systemPrompt: string; userPayload: string },
  model: string,
  effort: ReasoningEffort,
): Promise<T | undefined> {
  let rawJsonText: string;
  try {
    const resp = await client.chatJson({
      ...prompt,
      model,
      reasoningEffort: effort,
    });
    rawJsonText = resp.rawJsonText;
  } catch (err) {
    throw new DreamTransportError(String(err), isRefusal(err));
  }
  try {
    return JSON.parse(rawJsonText) as T;
  } catch {
    return undefined;
  }
}
