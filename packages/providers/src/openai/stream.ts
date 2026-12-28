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
 * summary as `reasoning-delta`, a call's arguments as `tool-call-delta`.
 * At the end (`response.completed`, `.incomplete`, `.failed`): the usage,
 * each call as `tool-call-request`, the reply's output items as its reasoning
 * payload (sent back as they came, reasoning first, ADR 0088 §6), then
 * `finish`. The calls wait for the end because only the end says whether the
 * output limit cut the last one off ({@link withCutCall}).
 *
 * A refusal part, or a reply cut by the content filter, ends the call with a
 * `refusal` error (§18). GPT's policy check answers with an error instead:
 * {@link policyRefusalOf}.
 */
export async function* mapOpenAIStream(
  events: AsyncIterable<unknown>,
  model: string,
  stated: Stated,
): AsyncGenerator<ProviderEvent, void, void> {
  /** The calls begun, by item id, with their arguments so far. */
  const calls = new Map<string, OpenCall>();
  const done: OpenAIInputItem[] = [];
  let dropped = 0;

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
          args: "",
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
        c.args += d;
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
      if (item.type === "message" && refusalOf(item) !== null) {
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
        const code = str(e.code);
        throw new ProviderError({
          code: "http",
          status: /rate_limit/.test(code) ? 429 : 500,
          ...(code !== "" ? { apiCode: code } : {}),
          // The server's own trouble passes; a prompt or a picture it cannot
          // take, or a spent balance, fails the same way again.
          retryable:
            code === "" ||
            /rate_limit|server_error|overloaded|unavailable|timeout/.test(code),
          message: `the response failed: ${str(e.message) || code || "no reason given"}`,
        });
      }
      const reason = isObj(r.incomplete_details)
        ? str(r.incomplete_details.reason)
        : "";
      if (reason === "content_filter") throw refusal("content filter");
      const returned = Array.isArray(r.output)
        ? (r.output.filter(isObj) as OpenAIInputItem[])
        : [];
      const whole =
        returned.length > 0 ? returned : done.filter((x) => x !== undefined);
      for (const item of whole) {
        if (item.type === "message" && refusalOf(item) !== null) {
          throw refusal(refusalOf(item) ?? "");
        }
      }
      const { output, requests } =
        type === "response.incomplete"
          ? withCutCall(whole, [...calls.values()])
          : {
              output: whole,
              requests: whole
                .filter((i) => i.type === "function_call")
                .map((i) => parseCall(i, false)),
            };
      for (const call of requests) yield { type: "tool-call-request", call };
      if (output.length > 0) {
        yield {
          type: "reasoning-payload",
          payload: { provider: OPENAI, model, data: output },
        };
      }
      yield {
        type: "finish",
        reason:
          requests.length > 0
            ? "tool_calls"
            : type === "response.incomplete"
              ? "length"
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

interface OpenCall {
  readonly callId: string;
  readonly name: string;
  args: string;
}

/**
 * The items and calls of a reply the output limit cut off. The call it was
 * writing (a long file in one call, usually) stands last, as an unfinished
 * item or only in its argument deltas. It goes out marked as cut, as on
 * DeepSeek, and the turn loop answers it: write it in pieces. Read as a call
 * whose arguments were not JSON, and the reply as one that ran out of room,
 * it ended the run (review 2026-12-24). It goes back in the reply's items
 * with no arguments: the half it had is not sent again, and the reasoning
 * before it needs an item after it.
 */
function withCutCall(
  items: readonly OpenAIInputItem[],
  begun: readonly OpenCall[],
): { output: OpenAIInputItem[]; requests: ToolCallRequest[] } {
  const output = [...items];
  const known = new Set(items.map((i) => str(i.call_id)));
  for (const c of begun) {
    if (known.has(c.callId) || c.callId === "" || c.name === "") continue;
    output.push({
      type: "function_call",
      call_id: c.callId,
      name: c.name,
      arguments: c.args,
    });
  }
  const requests: ToolCallRequest[] = [];
  for (const [i, item] of output.entries()) {
    if (item.type !== "function_call") continue;
    const call = parseCall(item, i === output.length - 1);
    requests.push(call);
    if (call.malformedArgs?.truncated === true) {
      const { status: _unfinished, ...rest } = item;
      output[i] = { ...rest, arguments: "{}" };
    }
  }
  return { output, requests };
}

function refusalOf(item: Obj): string | null {
  const content = Array.isArray(item.content) ? item.content : [];
  for (const part of content) {
    if (isObj(part) && part.type === "refusal") return str(part.refusal);
  }
  return null;
}

function refusal(detail: string, cause?: unknown): ProviderError {
  return new ProviderError({
    code: "refusal",
    retryable: false,
    message: `the model declined this request${detail.length > 0 ? ` (${detail.slice(0, 160)})` : ""}`,
    ...(cause !== undefined ? { cause } : {}),
  });
}

/**
 * OpenAI's policy check turned the request away: the refusal it is (ADR 0088
 * amendment 2026-12-28), or null for any other error. It comes as an error
 * and not as a reply, answered to the request or as an event inside the
 * stream, so its code says it and not its status: `cyber_policy`, or
 * `misalignment_policy_violation`, a 403 that read as an account with no
 * access. `invalid_prompt` "can mean a policy block or an input error"
 * (OpenAI's error-code page), and an input error is ours, so its sentence has
 * to name the policy or safety: a refusal is counted, and two in a row move
 * the role to DeepSeek.
 */
export function policyRefusalOf(err: unknown): ProviderError | null {
  if (!(err instanceof ProviderError)) return null;
  const declined =
    err.apiCode === "invalid_prompt"
      ? /polic(?:y|ies)|flagged|safety/i.test(err.message)
      : /policy/.test(err.apiCode ?? "");
  return declined ? refusal(err.message, err) : null;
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

function parseCall(
  item: Obj,
  /** The reply ended at the output limit inside this call: arguments that do
   *  not parse were cut off, and none at all is not "no arguments". */
  cutOff: boolean,
): ToolCallRequest {
  const id = str(item.call_id);
  const name = str(item.name);
  const args = str(item.arguments);
  try {
    if (cutOff && args.trim().length === 0) {
      throw new Error("no arguments arrived");
    }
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
      malformedArgs: {
        raw: args,
        parseError: errorMessage(cause),
        ...(cutOff ? { truncated: true as const } : {}),
      },
    };
  }
}
