import type { ProviderEvent } from "@herta/core";
import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors.js";
import type { ProviderUsage } from "../usage.js";
import { mapAnthropicStream } from "./stream.js";

const MODEL = "claude-opus-5-5";

type Ev = Record<string, unknown>;
const start = (usage: Ev = {}, extra: Ev = {}): Ev => ({
  type: "message_start",
  message: {
    usage: {
      input_tokens: 100,
      cache_read_input_tokens: 4000,
      cache_creation_input_tokens: 50,
      output_tokens: 1,
      ...usage,
    },
    ...extra,
  },
});
const delta = (stop: string, extra: Ev = {}): Ev => ({
  type: "message_delta",
  delta: { stop_reason: stop, ...extra },
  usage: { output_tokens: 42 },
});

async function run(events: Ev[]): Promise<{
  out: ProviderEvent[];
  usage: Array<Omit<ProviderUsage, "endpoint" | "model">>;
  error?: unknown;
}> {
  const usage: Array<Omit<ProviderUsage, "endpoint" | "model">> = [];
  const out: ProviderEvent[] = [];
  async function* source() {
    for (const e of events) yield e as never;
  }
  try {
    for await (const ev of mapAnthropicStream(source(), MODEL, (u) =>
      usage.push(u),
    )) {
      out.push(ev);
    }
  } catch (error) {
    return { out, usage, error };
  }
  return { out, usage };
}

describe("mapAnthropicStream", () => {
  it("streams thinking, text and a tool call, then states the usage, hands back the reply's blocks as its payload and finishes on tool_calls", async () => {
    const { out, usage } = await run([
      start(),
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "thinking", thinking: "", signature: "" },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "list the dir" },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "signature_delta", signature: "sig" },
      },
      { type: "content_block_stop", index: 0 },
      {
        type: "content_block_start",
        index: 1,
        content_block: { type: "text", text: "" },
      },
      {
        type: "content_block_delta",
        index: 1,
        delta: { type: "text_delta", text: "Looking." },
      },
      { type: "content_block_stop", index: 1 },
      {
        type: "content_block_start",
        index: 2,
        content_block: { type: "tool_use", id: "c1", name: "bash", input: {} },
      },
      {
        type: "content_block_delta",
        index: 2,
        delta: { type: "input_json_delta", partial_json: '{"command":' },
      },
      {
        type: "content_block_delta",
        index: 2,
        delta: { type: "input_json_delta", partial_json: '"ls"}' },
      },
      { type: "content_block_stop", index: 2 },
      delta("tool_use"),
      { type: "message_stop" },
    ]);
    expect(out).toEqual([
      { type: "reasoning-delta", text: "list the dir" },
      { type: "text-delta", text: "Looking." },
      {
        type: "tool-call-delta",
        id: "c1",
        tool: "bash",
        argsDelta: '{"command":',
      },
      { type: "tool-call-delta", id: "c1", tool: "bash", argsDelta: '"ls"}' },
      {
        type: "tool-call-request",
        call: { id: "c1", tool: "bash", input: { command: "ls" } },
      },
      {
        type: "reasoning-payload",
        payload: {
          provider: "anthropic",
          model: MODEL,
          data: [
            { type: "thinking", thinking: "list the dir", signature: "sig" },
            { type: "text", text: "Looking." },
            { type: "tool_use", id: "c1" },
          ],
        },
      },
      { type: "finish", reason: "tool_calls" },
    ]);
    expect(usage).toEqual([
      {
        provider: "anthropic",
        promptTokens: 4150,
        completionTokens: 42,
        cacheHitTokens: 4000,
        cacheMissTokens: 150,
        cacheWriteTokens: 50,
      },
    ]);
  });

  it("a call cut off at the output limit goes out marked, after the whole ones, and the reply finishes on tool_calls (review 2026-12-24)", async () => {
    const toolUse = (index: number, id: string, json: string) => [
      {
        type: "content_block_start",
        index,
        content_block: { type: "tool_use", id, name: "bash", input: {} },
      },
      {
        type: "content_block_delta",
        index,
        delta: { type: "input_json_delta", partial_json: json },
      },
      { type: "content_block_stop", index },
    ];
    const half = '{"command":"cat > a.py <<';
    const { out } = await run([
      start(),
      ...toolUse(0, "c1", '{"command":"ls"}'),
      ...toolUse(1, "c2", half),
      delta("max_tokens"),
      { type: "message_stop" },
    ]);
    expect(out.filter((e) => e.type === "tool-call-request")).toEqual([
      {
        type: "tool-call-request",
        call: { id: "c1", tool: "bash", input: { command: "ls" } },
      },
      {
        type: "tool-call-request",
        call: {
          id: "c2",
          tool: "bash",
          input: {},
          malformedArgs: {
            raw: half,
            parseError: expect.any(String),
            truncated: true,
          },
        },
      },
    ]);
    expect(out.at(-1)).toEqual({ type: "finish", reason: "tool_calls" });

    // Cut before its first argument: that is not a call without arguments.
    const bare = await run([
      start(),
      ...toolUse(0, "c1", ""),
      delta("max_tokens"),
      { type: "message_stop" },
    ]);
    expect(bare.out.at(-2)).toMatchObject({
      call: { id: "c1", malformedArgs: { raw: "", truncated: true } },
    });

    // Cut in its text: nothing to answer, the reply ran out of room.
    const text = await run([
      start(),
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "and then" },
      },
      { type: "content_block_stop", index: 0 },
      delta("max_tokens"),
      { type: "message_stop" },
    ]);
    expect(text.out.at(-1)).toEqual({ type: "finish", reason: "length" });
  });

  it("a reply with no thinking hands back no payload; end_turn finishes on stop", async () => {
    const { out } = await run([
      start(),
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "Done." },
      },
      { type: "content_block_stop", index: 0 },
      delta("end_turn"),
      { type: "message_stop" },
    ]);
    expect(out).toEqual([
      { type: "text-delta", text: "Done." },
      { type: "finish", reason: "stop" },
    ]);
  });

  it("counts the thinking blocks the API dropped (ADR 0088 §7)", async () => {
    const { usage } = await run([
      start(
        {},
        {
          input_transformations: [
            {
              type: "thinking_dropped",
              path: "messages.1.content.0",
              reason: "prefix_binding_mismatch",
            },
            {
              type: "thinking_dropped",
              path: "messages.3.content.0",
              reason: "prefix_binding_mismatch",
            },
          ],
        },
      ),
      delta("end_turn"),
      { type: "message_stop" },
    ]);
    expect(usage[0]?.reasoningDropped).toBe(2);
  });

  it("a refusal states its usage and ends the call as a refusal, with its category, never as a reply (ADR 0088 §18)", async () => {
    const { out, usage, error } = await run([
      start(),
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "Partly" },
      },
      delta("refusal", {
        stop_details: { type: "refusal", category: "cyber" },
      }),
      { type: "message_stop" },
    ]);
    expect(usage).toHaveLength(1);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code: "refusal", retryable: false });
    expect(String((error as Error).message)).toContain("cyber");
    expect(out.some((e) => e.type === "finish")).toBe(false);
  });

  it("arguments that do not parse travel as a malformed call, not a throw", async () => {
    const { out } = await run([
      start(),
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", id: "c1", name: "bash", input: {} },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: {
          type: "input_json_delta",
          partial_json: '{"command": "grep \\{"',
        },
      },
      { type: "content_block_stop", index: 0 },
      delta("tool_use"),
      { type: "message_stop" },
    ]);
    const req = out.find((e) => e.type === "tool-call-request");
    expect(
      req?.type === "tool-call-request" && req.call.malformedArgs,
    ).toMatchObject({
      raw: '{"command": "grep \\{"',
    });
  });

  it("a stream that ends before the message did is a dropped stream", async () => {
    const { error } = await run([start()]);
    expect(error).toMatchObject({ code: "sse", retryable: false });
  });
});
