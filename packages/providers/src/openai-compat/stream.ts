import type { ProviderEvent, ToolCallRequest } from "@herta/core";
import { errorMessage } from "@herta/core";
import { ProviderError } from "../errors.js";
import { type ProviderUsage, parseUsageChunk } from "../usage.js";
import { throwIfAborted } from "./abort.js";

export type StreamUsage = Omit<ProviderUsage, "endpoint" | "model">;

interface OpenAIDeltaChunk {
  choices?: ReadonlyArray<{
    index?: number;
    delta?: {
      role?: string;
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: ReadonlyArray<{
        index: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
}

interface ToolBufEntry {
  id?: string;
  name?: string;
  argsBuf: string;
  /** A `tool-call-delta` has gone out for this call. */
  announced?: boolean;
}

/**
 * A `finish_reason` that is not the model's own end: DeepSeek gave the reply
 * up for want of capacity, or its filter cut it. Null for any other.
 *
 * Thrown, never yielded as a finish: whatever came before it is part of a
 * reply. As a finish it ended 板砖's run where the same call a moment later
 * would have gone through, and left Herta's half sentence in the record as
 * her whole reply (review 2026-12-24).
 */
export function brokenOff(reason: string): ProviderError | null {
  if (reason === "insufficient_system_resource" || reason === "aborted") {
    // As the 503 DeepSeek answers with when it has no capacity to begin.
    return new ProviderError({
      code: "http",
      status: 503,
      retryable: true,
      message: `the reply was broken off by the server (${reason})`,
    });
  }
  if (reason === "content_filter") {
    return new ProviderError({
      code: "refusal",
      retryable: false,
      message: "the model declined this request (content filter)",
    });
  }
  return null;
}

export interface MapStreamOpts {
  /** A stream that ends with nothing in it is a dropped call, thrown as one.
   *  DeepSeek holds a request it has no capacity for with keep-alive lines
   *  and closes it after ten minutes; read as a reply with nothing to say,
   *  that ended 板砖's run as if the work were over (review 2026-12-24).
   *  Off for the side calls, which take an empty reply as no answer. */
  readonly emptyIsDropped?: boolean;
}

export async function* mapStream(
  events: AsyncIterable<unknown>,
  signal: AbortSignal,
  /** Told the call's token usage when a chunk states it (`usage.ts`) —
   *  BEFORE that chunk's `finish` is yielded, since every consumer stops
   *  reading there. */
  onUsage?: (usage: StreamUsage) => void,
  opts: MapStreamOpts = {},
): AsyncGenerator<ProviderEvent, void, void> {
  const toolBuf = new Map<number, ToolBufEntry>();
  let sawFinish = false;
  /** Reasoning counts: a reply cut off while it thought is cut off. */
  let sawReply = false;

  for await (const ev of events) {
    throwIfAborted(signal);
    if (onUsage !== undefined) {
      const usage = parseUsageChunk(ev);
      if (usage !== null) onUsage(usage);
    }
    // Mid-stream error payload (audit BL4) — the completion-mode twin got this
    // guard in the 2026-07-24 pass and this one did not, so a gateway that
    // emitted an error object and then [DONE] fell through the `choices`
    // check below and out to the fabricated "stop" at the end. `!= null`
    // rather than `!== undefined`: some OpenAI-compatible gateways stamp a
    // benign `"error": null` on every chunk.
    const errPayload = (ev as { error?: { message?: unknown } | null }).error;
    if (errPayload !== undefined && errPayload !== null) {
      throw new ProviderError({
        code: "sse",
        retryable: true,
        message: `chat stream carried an error payload: ${
          typeof errPayload.message === "string"
            ? errPayload.message
            : JSON.stringify(errPayload).slice(0, 200)
        }`,
      });
    }
    const choice = (ev as OpenAIDeltaChunk).choices?.[0];
    if (choice === undefined) continue;
    const delta = choice.delta ?? {};

    if (typeof delta.content === "string" && delta.content.length > 0) {
      sawReply = true;
      yield { type: "text-delta", text: delta.content };
    }

    if (
      typeof delta.reasoning_content === "string" &&
      delta.reasoning_content.length > 0
    ) {
      sawReply = true;
      yield { type: "reasoning-delta", text: delta.reasoning_content };
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const entry = toolBuf.get(tc.index) ?? { argsBuf: "" };
        if (typeof tc.id === "string" && tc.id.length > 0) entry.id = tc.id;
        if (
          typeof tc.function?.name === "string" &&
          tc.function.name.length > 0
        ) {
          entry.name = tc.function.name;
        }
        toolBuf.set(tc.index, entry);
        if (typeof tc.function?.arguments === "string") {
          entry.argsBuf += tc.function.arguments;
          // The live view of a call being written (ADR 0073). A fragment that
          // lands before the id and name are known is not lost: it is in
          // argsBuf, and the first delta after them carries the whole buffer.
          if (
            entry.id !== undefined &&
            entry.name !== undefined &&
            tc.function.arguments.length > 0
          ) {
            const argsDelta =
              entry.announced === true ? tc.function.arguments : entry.argsBuf;
            entry.announced = true;
            yield {
              type: "tool-call-delta",
              id: entry.id,
              tool: entry.name,
              argsDelta,
            };
          }
        }
      }
    }

    const reason = choice.finish_reason;
    if (reason === null || reason === undefined) continue;

    sawFinish = true;
    const broken = brokenOff(reason);
    if (broken !== null) throw broken;
    if (reason === "length" && toolBuf.size > 0) {
      // Cut off at the output limit while a call's arguments were being
      // written (review 2026-11-10): a long file in one heredoc, usually.
      // The loop ended the brief on `length`, the retry wrote the same
      // file, and it ended there again. The call goes to the loop instead,
      // marked as cut off, and the loop answers the model the way it
      // answers arguments that are not JSON: nothing ran, write it in
      // smaller pieces. Calls that arrived whole before it run as usual. A
      // call cut before its id or name has nothing to answer and is dropped.
      const cut = [...toolBuf.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, entry]) => entry)
        .filter((entry) => entry.id !== undefined && entry.name !== undefined);
      if (cut.length > 0) {
        for (const entry of cut) {
          yield {
            type: "tool-call-request",
            call: parseCall(
              {
                id: entry.id as string,
                name: entry.name as string,
                argsBuf: entry.argsBuf,
              },
              true,
            ),
          };
        }
        toolBuf.clear();
        yield { type: "finish", reason: "tool_calls" };
        continue;
      }
    }
    if (reason === "stop" || reason === "length") {
      yield { type: "finish", reason };
      continue;
    }
    if (reason === "tool_calls") {
      const ordered = [...toolBuf.entries()].sort((a, b) => a[0] - b[0]);
      for (const [, entry] of ordered) {
        if (entry.id === undefined || entry.name === undefined) {
          throw new ProviderError({
            code: "sse",
            retryable: true,
            message: "tool_calls missing id or name in stream",
          });
        }
        const call = parseCall({
          id: entry.id,
          name: entry.name,
          argsBuf: entry.argsBuf,
        });
        yield { type: "tool-call-request", call };
      }
      toolBuf.clear();
      yield { type: "finish", reason: "tool_calls" };
      continue;
    }
    yield { type: "finish", reason: "error" };
  }

  if (!sawFinish) {
    if (toolBuf.size > 0) {
      throw new ProviderError({
        code: "sse",
        retryable: true,
        message:
          "stream ended before finish_reason; partial tool calls discarded",
      });
    }
    // "The iterator ended" is NOT "the model chose to stop" (audit BL4). This
    // fabricated `stop` overwrote the "error" default in
    // stream-model-inference, which made backend-turn-loop's truncation guard
    // — the one whose comment says it exists to catch exactly this —
    // unreachable in the real provider path. A backend turn cut off
    // mid-generation was reported to Herta as 完成, and she narrated a
    // finished commission.
    //
    // With text or reasoning emitted and no finish_reason the generation is
    // incomplete, and it is retryable — nothing was committed. With neither,
    // and no tool calls, the stream was simply empty: a shape the side calls
    // handle, and a dropped call for 板砖 (`emptyIsDropped`).
    if (sawReply) {
      throw new ProviderError({
        code: "sse",
        retryable: true,
        message:
          "chat stream ended mid-generation (no finish_reason after text)",
      });
    }
    if (opts.emptyIsDropped === true) {
      throw new ProviderError({
        code: "sse",
        retryable: true,
        message: "the stream ended before the reply began",
      });
    }
    yield { type: "finish", reason: "stop" };
  }
}

function parseCall(
  entry: {
    id: string;
    name: string;
    argsBuf: string;
  },
  /** The turn ended at the output limit: arguments that do not parse were
   *  cut off, not mis-escaped, and none at all is not "no arguments". */
  cutOff = false,
): ToolCallRequest {
  let input: unknown;
  try {
    if (cutOff && entry.argsBuf.trim().length === 0) {
      throw new Error("no arguments arrived");
    }
    input = entry.argsBuf.length > 0 ? JSON.parse(entry.argsBuf) : {};
  } catch (cause) {
    // Do NOT throw. This used to raise ProviderError{code:"tool-args",
    // retryable:false}, which backend-error-policy maps to terminal — one
    // mis-escaped argument ended the brief and threw away every tool call
    // already run in it (measured: a real brief died 256s and five calls in).
    // The model can fix its own escaping when told, so the failure travels
    // as data and the turn loop hands it back as a tool result. See the
    // `malformedArgs` doc on ToolCallRequest.
    return {
      id: entry.id,
      tool: entry.name,
      input: {},
      malformedArgs: {
        raw: entry.argsBuf,
        parseError: errorMessage(cause),
        ...(cutOff ? { truncated: true as const } : {}),
      },
    };
  }
  return { id: entry.id, tool: entry.name, input };
}
