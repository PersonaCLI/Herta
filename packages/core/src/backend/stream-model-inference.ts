import { errorMessage, isAbortError } from "../errors.js";
import type { EventBus } from "../event-bus.js";
import type { AgentError } from "../types/errors.js";
import type { AgentEvent } from "../types/events.js";
import type {
  ProviderAdapter,
  ProviderPromptFrame,
} from "../types/provider.js";
import type { ToolCallRequest } from "../types/tool.js";
import type { ReasoningPayload } from "../types/transcript.js";

/** A call's streaming arguments go out on the bus at most this often… */
export const ARGS_DELTA_MS = 40;
/** …or once this much has gathered (ADR 0073). */
export const ARGS_DELTA_CHARS = 2_048;

export interface ModelInferenceResult {
  /** Accumulated text deltas in stream order. */
  text: string;
  /** Accumulated reasoning deltas (for providers that emit them). */
  reasoning: string;
  /** The reply's reasoning payload, for a provider that sends one back
   *  (ADR 0088 §6). */
  reasoningPayload?: ReasoningPayload;
  /** Tool calls the model emitted this inference. Empty if finishReason="stop". */
  toolCalls: ToolCallRequest[];
  /** Why the inference ended. */
  finishReason: "stop" | "tool_calls" | "length" | "error";
  /** All assistant.delta events emitted during this inference, in order.
   * Generator-style callers can re-yield these to expose them through
   * their AsyncGenerator surface. The bus has already received them. */
  deltas: AgentEvent[];
}

export interface ModelInferenceOpts {
  provider: ProviderAdapter;
  frame: ProviderPromptFrame;
  signal: AbortSignal;
  bus: EventBus<AgentEvent>;
  /**
   * Identifies which layer's loop is running. Backend's nested run-coding-task
   * delegation uses "backend"; the top-level Herta actor uses "actor".
   * Populates the `layer` field on emitted `assistant.delta` events.
   */
  layer: "actor" | "backend";
  /** The provider began to answer: called once, at its first event of any
   *  kind (a reply may think for a minute before its first word). */
  onAnswer?: () => void;
}

/**
 * Streams a single provider inference round. Accumulates text + reasoning +
 * tool-call requests, emitting `assistant.delta` events as text arrives.
 * Returns when the provider emits a `finish` event.
 *
 * Throws `AbortError` if the signal aborts. Other provider failures resolve
 * normally with `finishReason: "error"`; the caller decides how to react
 * (the existing backend turn loop emits a `turn.failed` event in that case).
 */
export async function streamModelInference(
  opts: ModelInferenceOpts,
): Promise<ModelInferenceResult> {
  let text = "";
  let reasoning = "";
  let reasoningPayload: ReasoningPayload | undefined;
  const toolCalls: ToolCallRequest[] = [];
  const deltas: AgentEvent[] = [];
  let finishReason: ModelInferenceResult["finishReason"] = "error";
  // Argument fragments, coalesced per call (ADR 0073): the provider sends
  // one per token, and every bus subscriber queues each event — a long file
  // written token by token overflowed the session's bounded agent queue,
  // whose "dropped" sentinel also costs the lifecycle signals around it. A
  // call's text goes out at most every ARGS_DELTA_MS (or ARGS_DELTA_CHARS),
  // and whatever is held goes out before the finished call.
  const heldArgs = new Map<
    string,
    { tool: string; text: string; at: number }
  >();
  const publishArgs = (id: string): void => {
    const held = heldArgs.get(id);
    if (held === undefined || held.text.length === 0) return;
    opts.bus.publish({
      type: "tool.call.delta",
      layer: opts.layer,
      id,
      tool: held.tool,
      argsDelta: held.text,
    });
    held.text = "";
    held.at = Date.now();
  };

  let answered = false;
  for await (const pevent of opts.provider.streamChat(
    opts.frame,
    opts.signal,
  )) {
    if (!answered) {
      answered = true;
      opts.onAnswer?.();
    }
    if (pevent.type === "text-delta") {
      const event: AgentEvent = {
        type: "assistant.delta",
        layer: opts.layer,
        text: pevent.text,
      };
      opts.bus.publish(event);
      deltas.push(event);
      text += pevent.text;
    } else if (pevent.type === "reasoning-delta") {
      reasoning += pevent.text;
    } else if (pevent.type === "reasoning-payload") {
      reasoningPayload = pevent.payload;
    } else if (pevent.type === "tool-call-delta") {
      // Bus only: the live view of a call being written (ADR 0073). Not a
      // generator delta — nothing downstream replays argument text.
      let held = heldArgs.get(pevent.id);
      if (held === undefined) {
        held = { tool: pevent.tool, text: "", at: 0 };
        heldArgs.set(pevent.id, held);
      }
      held.text += pevent.argsDelta;
      if (
        Date.now() - held.at >= ARGS_DELTA_MS ||
        held.text.length >= ARGS_DELTA_CHARS
      ) {
        publishArgs(pevent.id);
      }
    } else if (pevent.type === "tool-call-request") {
      publishArgs(pevent.call.id);
      toolCalls.push(pevent.call);
    } else if (pevent.type === "finish") {
      finishReason = pevent.reason;
      break;
    }
  }
  for (const id of heldArgs.keys()) publishArgs(id);

  return {
    text,
    reasoning,
    ...(reasoningPayload !== undefined ? { reasoningPayload } : {}),
    toolCalls,
    finishReason,
    deltas,
  };
}

// The ONE abort predicate lives in ../errors.ts since 2026-09-11 (with the
// abort constructor and `errorMessage`); re-exported here for the callers
// that import it by this path.
export { isAbortError };

export function toProviderError(err: unknown): AgentError {
  return {
    kind: "provider_failed",
    message: errorMessage(err),
    cause: err,
  };
}
