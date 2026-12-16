import type { ProviderEvent, ToolCallRequest } from "@herta/core";
import { errorMessage } from "@herta/core";
import { ProviderError } from "../errors.js";
import type { ProviderUsage } from "../usage.js";
import { OPENAI, type OpenAIInputItem } from "./translate.js";

type Stated = (usage: Omit<ProviderUsage, "endpoint" | "model">) => void;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object";
const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The Responses API's stream events → provider events.
 *
 * Text streams as `text-delta` (`response.output_text.delta`), a reasoning
 * summary as `reasoning-delta`, a call's arguments as `tool-call-delta`, and
 * each finished call (`response.output_item.done`) as `tool-call-request`.
 * At the end (`response.completed`, `.incomplete`, `.failed`): the usage,
 * the reply's output items as its reasoning payload (sent back as they came,
 * reasoning first, ADR 0088 §6), then `finish`.
 *
 * A refusal part, or a reply cut by the content filter, ends the call with a
 * `refusal` error (§18).
 */
export async function* mapOpenAIStream(
  events: AsyncIterable<unknown>,
  model: string,
  stated: Stated,
): AsyncGenerator<ProviderEvent, void, void> {
  /** A call's id and name by its item id, for its argument deltas. */
  const calls = new Map<string, { callId: string; name: string }>();
  const done: OpenAIInputItem[] = [];
  let dropped = 0;
  let sawCall = false;

  for await (const raw of events) {
    if (!isObj(raw)) continue;
    const type = str(raw.type);
    if (type === "response.created" || type === "response.in_progress") {
      const r = raw.response;
      if (isObj(r) && Array.isArray(r.input_transformations)) {
        dropped = Math.max(dropped, r.input_transformations.length);
      }
    } else if (type === "response.output_item.added") {
      const item = raw.item;
      if (isObj(item) && item.type === "function_call") {
        calls.set(str(item.id), {
          callId: str(item.call_id),
          name: str(item.name),
        });
      }
    } else if (type === "response.output_text.delta") {
      const d = str(raw.delta);
      if (d.length > 0) yield { type: "text-delta", text: d };
    } else if (
      type === "response.reasoning_summary_text.delta" ||
      type === "response.reasoning_text.delta"
    ) {
      const d = str(raw.delta);
      if (d.length > 0) yield { type: "reasoning-delta", text: d };
    } else if (type === "response.function_call_arguments.delta") {
      const c = calls.get(str(raw.item_id));
      const d = str(raw.delta);
      if (c !== undefined && d.length > 0) {
        yield {
          type: "tool-call-delta",
          id: c.callId,
          tool: c.name,
          argsDelta: d,
        };
      }
    } else if (type === "response.output_item.done") {
      const item = raw.item;
      if (!isObj(item)) continue;
      const index =
        typeof raw.output_index === "number" ? raw.output_index : done.length;
      done[index] = item;
      if (item.type === "function_call") {
        sawCall = true;
        yield { type: "tool-call-request", call: parseCall(item) };
      } else if (item.type === "message" && refusalOf(item) !== null) {
        throw refusal(refusalOf(item) ?? "");
      }
    } else if (
      type === "response.completed" ||
      type === "response.incomplete" ||
      type === "response.failed"
    ) {
      const r = isObj(raw.response) ? raw.response : {};
      const u = isObj(r.usage) ? r.usage : {};
      const inDetails = isObj(u.input_tokens_details)
        ? u.input_tokens_details
        : {};
      const input = count(u.input_tokens);
      const cached = count(inDetails.cached_tokens);
      stated({
        provider: OPENAI,
        promptTokens: input,
        completionTokens: count(u.output_tokens),
        cacheHitTokens: cached,
        cacheMissTokens: Math.max(0, input - cached),
        cacheWriteTokens: count(inDetails.cache_write_tokens),
        ...(dropped > 0 ? { reasoningDropped: dropped } : {}),
      });
      if (type === "response.failed") {
        const e = isObj(r.error) ? r.error : {};
        throw new ProviderError({
          code: "http",
          status: 500,
          ...(str(e.code) !== "" ? { apiCode: str(e.code) } : {}),
          retryable: true,
          message: `the response failed: ${str(e.message) || str(e.code) || "no reason given"}`,
        });
      }
      const reason = isObj(r.incomplete_details)
        ? str(r.incomplete_details.reason)
        : "";
      if (reason === "content_filter") throw refusal("content filter");
      const output = Array.isArray(r.output)
        ? (r.output.filter(isObj) as OpenAIInputItem[])
        : done.filter((x) => x !== undefined);
      for (const item of output) {
        if (item.type === "message" && refusalOf(item) !== null) {
          throw refusal(refusalOf(item) ?? "");
        }
      }
      if (output.length > 0) {
        yield {
          type: "reasoning-payload",
          payload: { provider: OPENAI, model, data: output },
        };
      }
      yield {
        type: "finish",
        reason:
          type === "response.incomplete"
            ? "length"
            : sawCall || output.some((i) => i.type === "function_call")
              ? "tool_calls"
              : "stop",
      };
      return;
    } else if (type === "error") {
      throw errorEvent(raw);
    }
  }
  throw new ProviderError({
    code: "sse",
    retryable: false,
    message: "the response stream ended before the response did",
  });
}

function refusalOf(item: Obj): string | null {
  const content = Array.isArray(item.content) ? item.content : [];
  for (const part of content) {
    if (isObj(part) && part.type === "refusal") return str(part.refusal);
  }
  return null;
}

function refusal(detail: string): ProviderError {
  return new ProviderError({
    code: "refusal",
    retryable: false,
    message: `the model declined this request${detail.length > 0 ? ` (${detail.slice(0, 160)})` : ""}`,
  });
}

function errorEvent(raw: Obj): ProviderError {
  const e = isObj(raw.error) ? raw.error : raw;
  const code = str(e.code) || str(e.type);
  const status = /rate_limit/.test(code)
    ? 429
    : /server_error|overloaded|unavailable/.test(code)
      ? 500
      : undefined;
  return new ProviderError({
    code: "http",
    ...(status !== undefined ? { status } : {}),
    ...(code !== "" ? { apiCode: code } : {}),
    retryable: status !== undefined,
    message: `${code || "error"}: ${str(e.message)}`.slice(0, 300),
  });
}

function parseCall(item: Obj): ToolCallRequest {
  const id = str(item.call_id);
  const name = str(item.name);
  const args = str(item.arguments);
  try {
    return {
      id,
      tool: name,
      input: args.trim().length > 0 ? JSON.parse(args) : {},
    };
  } catch (cause) {
    return {
      id,
      tool: name,
      input: {},
      malformedArgs: { raw: args, parseError: errorMessage(cause) },
    };
  }
}
