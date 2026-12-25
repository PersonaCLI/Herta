import type Anthropic from "@anthropic-ai/sdk";
import type { ProviderEvent, ToolCallRequest } from "@herta/core";
import { errorMessage } from "@herta/core";
import { ProviderError } from "../errors.js";
import type { ProviderUsage } from "../usage.js";
import { ANTHROPIC, type AnthropicPayloadBlock } from "./translate.js";

type RawEvent = Anthropic.Beta.Messages.BetaRawMessageStreamEvent;
type Stated = (usage: Omit<ProviderUsage, "endpoint" | "model">) => void;

type Building =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string }
  | { type: "tool_use"; id: string; name: string; json: string }
  | { type: "other" };

const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;

/** Thinking blocks the API dropped from the request (ADR 0088 §7). */
function droppedCount(transformations: unknown): number {
  if (!Array.isArray(transformations)) return 0;
  return transformations.filter(
    (t) =>
      t !== null &&
      typeof t === "object" &&
      (t as { type?: unknown }).type === "thinking_dropped",
  ).length;
}

/**
 * Claude's raw stream events → provider events.
 *
 * Text streams as `text-delta`, thinking as `reasoning-delta`, a tool call's
 * arguments as `tool-call-delta`. At the message's end: the usage, each call
 * as `tool-call-request`, the reply's reasoning payload (its blocks in order,
 * for the next call to send back), then `finish`.
 *
 * The calls wait for the end because only the end says whether the output
 * limit cut the last one off (a long file written in one call, usually). Such
 * a call goes out marked, as on DeepSeek, and the turn loop answers it: write
 * it in pieces. Read as a call whose arguments were not JSON, and the reply as
 * one that ran out of room, it ended the run (review 2026-12-24).
 *
 * A refusal ends the call with a `ProviderError` (`refusal`): it is never
 * read as a reply, and never retried as it was (ADR 0088 §18).
 */
export async function* mapAnthropicStream(
  events: AsyncIterable<RawEvent>,
  model: string,
  stated: Stated,
): AsyncGenerator<ProviderEvent, void, void> {
  const blocks: Building[] = [];
  let input = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let output = 0;
  let dropped = 0;
  let stopReason: string | null = null;
  let refusalCategory: string | null = null;

  for await (const ev of events) {
    switch (ev.type) {
      case "message_start": {
        const u = ev.message.usage;
        input = count(u.input_tokens);
        cacheRead = count(u.cache_read_input_tokens);
        cacheWrite = count(u.cache_creation_input_tokens);
        output = count(u.output_tokens);
        dropped = Math.max(
          dropped,
          droppedCount(
            (ev.message as { input_transformations?: unknown })
              .input_transformations,
          ),
        );
        break;
      }
      case "content_block_start": {
        const b = ev.content_block;
        if (b.type === "text") {
          blocks[ev.index] = { type: "text", text: b.text };
          if (b.text.length > 0) yield { type: "text-delta", text: b.text };
        } else if (b.type === "thinking") {
          blocks[ev.index] = {
            type: "thinking",
            thinking: b.thinking,
            signature: b.signature,
          };
        } else if (b.type === "redacted_thinking") {
          blocks[ev.index] = { type: "redacted_thinking", data: b.data };
        } else if (b.type === "tool_use") {
          blocks[ev.index] = {
            type: "tool_use",
            id: b.id,
            name: b.name,
            json: "",
          };
        } else {
          blocks[ev.index] = { type: "other" };
        }
        break;
      }
      case "content_block_delta": {
        const b = blocks[ev.index];
        const d = ev.delta;
        if (d.type === "text_delta" && b?.type === "text") {
          b.text += d.text;
          yield { type: "text-delta", text: d.text };
        } else if (d.type === "thinking_delta" && b?.type === "thinking") {
          b.thinking += d.thinking;
          if (d.thinking.length > 0) {
            yield { type: "reasoning-delta", text: d.thinking };
          }
        } else if (d.type === "signature_delta" && b?.type === "thinking") {
          b.signature += d.signature;
        } else if (d.type === "input_json_delta" && b?.type === "tool_use") {
          b.json += d.partial_json;
          if (d.partial_json.length > 0) {
            yield {
              type: "tool-call-delta",
              id: b.id,
              tool: b.name,
              argsDelta: d.partial_json,
            };
          }
        }
        break;
      }
      case "message_delta": {
        stopReason = ev.delta.stop_reason ?? stopReason;
        const details = (ev.delta as { stop_details?: unknown }).stop_details;
        if (details !== null && typeof details === "object") {
          const c = (details as { category?: unknown }).category;
          refusalCategory = typeof c === "string" ? c : refusalCategory;
        }
        const u = ev.usage;
        output = count(u.output_tokens) || output;
        if (u.input_tokens != null) input = count(u.input_tokens);
        if (u.cache_read_input_tokens != null) {
          cacheRead = count(u.cache_read_input_tokens);
        }
        if (u.cache_creation_input_tokens != null) {
          cacheWrite = count(u.cache_creation_input_tokens);
        }
        dropped = Math.max(
          dropped,
          droppedCount(
            (ev as { input_transformations?: unknown }).input_transformations,
          ),
        );
        break;
      }
      case "message_stop": {
        const prompt = input + cacheRead + cacheWrite;
        stated({
          provider: ANTHROPIC,
          promptTokens: prompt,
          completionTokens: output,
          cacheHitTokens: cacheRead,
          cacheMissTokens: input + cacheWrite,
          cacheWriteTokens: cacheWrite,
          ...(dropped > 0 ? { reasoningDropped: dropped } : {}),
        });
        if (stopReason === "refusal") {
          throw new ProviderError({
            code: "refusal",
            retryable: false,
            message: `the model declined this request${refusalCategory !== null ? ` (${refusalCategory})` : ""}`,
          });
        }
        const cut = stopReason === "max_tokens";
        let called = false;
        for (const [i, b] of blocks.entries()) {
          if (b?.type !== "tool_use") continue;
          called = true;
          yield {
            type: "tool-call-request",
            call: parseCall(b, cut && i === blocks.length - 1),
          };
        }
        const payload = payloadOf(blocks);
        if (payload.some((b) => b.type !== "text" && b.type !== "tool_use")) {
          yield {
            type: "reasoning-payload",
            payload: { provider: ANTHROPIC, model, data: payload },
          };
        }
        yield {
          type: "finish",
          reason: cut && called ? "tool_calls" : finishReason(stopReason),
        };
        return;
      }
    }
  }
  // The stream ended without `message_stop`: a dropped connection.
  throw new ProviderError({
    code: "sse",
    retryable: false,
    message: "Claude's stream ended before the message did",
  });
}

function finishReason(
  stop: string | null,
): "stop" | "tool_calls" | "length" | "error" {
  switch (stop) {
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "length";
    case "end_turn":
    case "stop_sequence":
      return "stop";
    default:
      // `pause_turn` belongs to server tools, which this adapter never
      // declares; anything unknown is not a clean end.
      return "error";
  }
}

function payloadOf(blocks: readonly Building[]): AnthropicPayloadBlock[] {
  const out: AnthropicPayloadBlock[] = [];
  for (const b of blocks) {
    if (b === undefined) continue;
    if (b.type === "thinking") {
      out.push({
        type: "thinking",
        thinking: b.thinking,
        signature: b.signature,
      });
    } else if (b.type === "redacted_thinking") {
      out.push({ type: "redacted_thinking", data: b.data });
    } else if (b.type === "text") {
      out.push({ type: "text", text: b.text });
    } else if (b.type === "tool_use") {
      out.push({ type: "tool_use", id: b.id });
    }
  }
  return out;
}

/** A call's arguments; ones that do not parse travel as data for the turn
 *  loop to answer (`ToolCallRequest.malformedArgs`), never as a throw. */
function parseCall(
  b: { id: string; name: string; json: string },
  /** The reply ended at the output limit inside this call: arguments that do
   *  not parse were cut off, and none at all is not "no arguments". */
  cutOff: boolean,
): ToolCallRequest {
  try {
    if (cutOff && b.json.trim().length === 0) {
      throw new Error("no arguments arrived");
    }
    const input = b.json.trim().length > 0 ? JSON.parse(b.json) : {};
    return { id: b.id, tool: b.name, input };
  } catch (cause) {
    return {
      id: b.id,
      tool: b.name,
      input: {},
      malformedArgs: {
        raw: b.json,
        parseError: errorMessage(cause),
        ...(cutOff ? { truncated: true as const } : {}),
      },
    };
  }
}
