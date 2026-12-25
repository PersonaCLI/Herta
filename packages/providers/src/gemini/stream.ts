import type { ProviderEvent, ToolCallRequest } from "@herta/core";
import { errorMessage } from "@herta/core";
import { ProviderError } from "../errors.js";
import type { ProviderUsage } from "../usage.js";
import { GEMINI, type GeminiStep } from "./translate.js";

type Stated = (usage: Omit<ProviderUsage, "endpoint" | "model">) => void;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object";
const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

type Building =
  | { type: "thought"; signature: string }
  | { type: "model_output"; text: string }
  | { type: "function_call"; id: string; name: string; args: string }
  | { type: "other"; step: Obj };

/** Error codes that mean the request was declined, not that it failed. */
const DECLINED =
  /^(safety|recitation|language|prohibited_content|spii|blocklist|content_blocked)$/;

/**
 * The Interactions API's stream events → provider events.
 *
 * Steps arrive as `step.start` / `step.delta` / `step.stop`, by index. Model
 * text streams as `text-delta`, a call's arguments as `tool-call-delta`. The
 * completed event carries the usage but not the steps, so the reply's steps
 * are rebuilt from the stream: each thought with its signature, each output
 * with its text, each call with its arguments. They go back as the reasoning
 * payload (ADR 0088 §6).
 *
 * Each call goes out as `tool-call-request` at the completed event: only that
 * says whether the output limit cut the last one off (a long file written in
 * one call, usually; its step may never stop). Such a call goes out marked, as
 * on DeepSeek, and the turn loop answers it: write it in pieces. Read as a
 * reply that ran out of room, it ended the run (review 2026-12-24).
 *
 * A declined request (an error event with a blocked code) ends the call with
 * a `refusal` error (§18).
 */
export async function* mapGeminiStream(
  events: AsyncIterable<unknown>,
  model: string,
  stated: Stated,
): AsyncGenerator<ProviderEvent, void, void> {
  const steps: Building[] = [];
  for await (const raw of events) {
    if (!isObj(raw)) continue;
    const type = str(raw.event_type);
    const index = typeof raw.index === "number" ? raw.index : -1;
    if (type === "step.start" && isObj(raw.step)) {
      const s = raw.step;
      if (s.type === "thought") {
        steps[index] = { type: "thought", signature: str(s.signature) };
      } else if (s.type === "model_output") {
        steps[index] = { type: "model_output", text: "" };
      } else if (s.type === "function_call") {
        steps[index] = {
          type: "function_call",
          id: str(s.id),
          name: str(s.name),
          args: "",
        };
      } else {
        steps[index] = { type: "other", step: s };
      }
    } else if (type === "step.delta" && isObj(raw.delta)) {
      const s = steps[index];
      const d = raw.delta;
      if (s?.type === "thought" && d.type === "thought_signature") {
        s.signature += str(d.signature);
      } else if (s?.type === "model_output" && d.type === "text") {
        const t = str(d.text);
        s.text += t;
        if (t.length > 0) yield { type: "text-delta", text: t };
      } else if (s?.type === "function_call" && d.type === "arguments_delta") {
        const a = str(d.arguments);
        s.args += a;
        if (a.length > 0) {
          yield {
            type: "tool-call-delta",
            id: s.id,
            tool: s.name,
            argsDelta: a,
          };
        }
      }
    } else if (type === "interaction.completed") {
      const ix = isObj(raw.interaction) ? raw.interaction : {};
      const u = isObj(ix.usage) ? ix.usage : {};
      const input = count(u.total_input_tokens);
      const cached = count(u.total_cached_tokens);
      stated({
        provider: GEMINI,
        promptTokens: input,
        // Thoughts bill as output and are counted apart from it.
        completionTokens:
          count(u.total_output_tokens) + count(u.total_thought_tokens),
        cacheHitTokens: cached,
        cacheMissTokens: Math.max(0, input - cached),
      });
      const status = str(ix.status);
      // The server's end, not the model's: what came before it is part of a
      // reply, and the call can be made again.
      if (status === "failed" || status === "cancelled") {
        throw isObj(ix.error)
          ? errorEvent(ix)
          : new ProviderError({
              code: "http",
              status: 500,
              retryable: true,
              message: `the interaction ${status}`,
            });
      }
      const cut = status === "incomplete";
      let called = false;
      for (const [i, s] of steps.entries()) {
        if (s?.type !== "function_call") continue;
        called = true;
        yield {
          type: "tool-call-request",
          call: parseCall(s, cut && i === steps.length - 1),
        };
      }
      const payload = steps.filter((s) => s !== undefined).map(toStep);
      if (payload.length > 0) {
        yield {
          type: "reasoning-payload",
          payload: { provider: GEMINI, model, data: payload },
        };
      }
      yield {
        type: "finish",
        reason:
          called || status === "requires_action"
            ? "tool_calls"
            : cut
              ? "length"
              : status === "completed"
                ? "stop"
                : "error",
      };
      return;
    } else if (type === "error") {
      throw errorEvent(raw);
    }
  }
  throw new ProviderError({
    code: "sse",
    retryable: false,
    message: "the interaction stream ended before the interaction did",
  });
}

function toStep(s: Building): GeminiStep {
  switch (s.type) {
    case "thought":
      return { type: "thought", signature: s.signature };
    case "model_output":
      return {
        type: "model_output",
        content: [{ type: "text", text: s.text }],
      };
    case "function_call":
      return {
        type: "function_call",
        id: s.id,
        name: s.name,
        arguments: argsOf(s.args),
      };
    case "other":
      return s.step;
  }
}

function argsOf(json: string): unknown {
  try {
    return json.trim().length > 0 ? JSON.parse(json) : {};
  } catch {
    return {};
  }
}

function parseCall(
  s: { id: string; name: string; args: string },
  /** The reply ended at the output limit inside this call: arguments that do
   *  not parse were cut off, and none at all is not "no arguments". */
  cutOff: boolean,
): ToolCallRequest {
  try {
    if (cutOff && s.args.trim().length === 0) {
      throw new Error("no arguments arrived");
    }
    return {
      id: s.id,
      tool: s.name,
      input: s.args.trim().length > 0 ? JSON.parse(s.args) : {},
    };
  } catch (cause) {
    return {
      id: s.id,
      tool: s.name,
      input: {},
      malformedArgs: {
        raw: s.args,
        parseError: errorMessage(cause),
        ...(cutOff ? { truncated: true as const } : {}),
      },
    };
  }
}

function errorEvent(raw: Obj): ProviderError {
  const e = isObj(raw.error) ? raw.error : {};
  const code = str(e.code);
  if (DECLINED.test(code)) {
    return new ProviderError({
      code: "refusal",
      retryable: false,
      message: `the model declined this request (${code})`,
    });
  }
  const status =
    code === "rate_limit_exceeded" ||
    code === "too_many_requests" ||
    code === "quota_exceeded"
      ? 429
      : code === "service_unavailable"
        ? 503
        : code === "api_error"
          ? 500
          : code === "deadline_exceeded"
            ? 504
            : undefined;
  return new ProviderError({
    code: "http",
    ...(status !== undefined ? { status } : {}),
    ...(code !== "" ? { apiCode: code } : {}),
    retryable: status !== undefined && code !== "quota_exceeded",
    message: `${code || "error"}: ${str(e.message)}`.slice(0, 300),
  });
}
