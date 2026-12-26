import type { BackendPromptFrame, Message } from "@herta/core";
import { describe, expect, it } from "vitest";
import { DocumentCachePlanner } from "../document-cache.js";
import { toAnthropicMessages, toAnthropicRequest } from "./translate.js";

const MODEL = "claude-opus-5-5";
const T = "2026-12-01T00:00:00.000Z";

function frame(messages: Message[], extra: Partial<BackendPromptFrame> = {}) {
  return {
    backendSystem: "contract",
    scopedMemory: "memory",
    toolSchemas: [
      {
        name: "bash",
        description: "run a command",
        inputSchema: { type: "object", properties: {} },
      },
    ],
    messages,
    ...extra,
  } satisfies BackendPromptFrame;
}

describe("toAnthropicRequest", () => {
  it("sends the contract and the memory as system blocks with one cache breakpoint on the last, and the tools with streamed arguments", () => {
    const req = toAnthropicRequest(
      frame([{ role: "user", text: "go", ts: T }]),
      MODEL,
    );
    expect(req.system).toEqual([
      { type: "text", text: "contract" },
      { type: "text", text: "memory", cache_control: { type: "ephemeral" } },
    ]);
    expect(req.tools).toEqual([
      {
        name: "bash",
        description: "run a command",
        input_schema: { type: "object", properties: {} },
        eager_input_streaming: true,
      },
    ]);
  });

  it("opens with a fixed user turn when the transcript has none, or opens on the model (板砖's first call, the trim's note)", () => {
    const empty = toAnthropicRequest(frame([]), MODEL);
    expect(empty.messages).toEqual([
      { role: "user", content: "Begin the task described above." },
    ]);
    const trimmed = toAnthropicRequest(
      frame([
        { role: "assistant", text: "(context trimmed)", toolCalls: [], ts: "" },
        { role: "user", text: "go on", ts: T },
      ]),
      MODEL,
    );
    expect(trimmed.messages.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    const normal = toAnthropicRequest(
      frame([{ role: "user", text: "go", ts: T }]),
      MODEL,
    );
    expect(normal.messages).toHaveLength(1);
  });

  it("puts the trailing state last as a system message after the user's turn, or as a user message when the transcript ends on the model", () => {
    const after = toAnthropicRequest(
      frame([{ role: "user", text: "go", ts: T }], {
        trailingState: "3 steps left",
      }),
      MODEL,
    );
    expect(after.messages.at(-1)).toEqual({
      role: "system",
      content: "3 steps left",
    });
    const onModel = toAnthropicRequest(
      frame(
        [
          { role: "user", text: "go", ts: T },
          { role: "assistant", text: "done", toolCalls: [], ts: T },
        ],
        { trailingState: "3 steps left" },
      ),
      MODEL,
    );
    expect(onModel.messages.at(-1)).toEqual({
      role: "user",
      content: "3 steps left",
    });
  });
});

describe("toAnthropicRequest, one document (ADR 0088 amendment 2026-12-14)", () => {
  const actor = (text: string) => ({
    stableSystem: "frame and prefix",
    memoryContext: "",
    retrievedLore: "",
    messages: [{ role: "user" as const, text, ts: T }],
    toolSchemas: [],
  });
  const doc = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `turn ${i} ${"字".repeat(1_500)}\n\n`,
    ).join("");
  const marks = (req: ReturnType<typeof toAnthropicRequest>) =>
    [
      ...req.system,
      ...req.messages.flatMap((m) =>
        typeof m.content === "string" ? [] : m.content,
      ),
    ].filter(
      (b) =>
        b !== null &&
        typeof b === "object" &&
        "cache_control" in b &&
        b.cache_control != null,
    ).length;

  it("sends a chat model's one message in pieces that join back to it, marked by the planner, with no automatic breakpoint and four marks at most", () => {
    const planner = new DocumentCachePlanner();
    const first = toAnthropicRequest(actor(`${doc(12)}hint`), MODEL, planner);
    expect(first.autoCache).toBe(false);
    expect(first.system).toEqual([
      {
        type: "text",
        text: "frame and prefix",
        cache_control: { type: "ephemeral" },
      },
    ]);
    const content = first.messages[0]?.content;
    expect(Array.isArray(content) && content.length).toBeGreaterThan(2);
    const texts = (content as Array<{ text: string }>).map((b) => b.text);
    expect(texts.join("")).toBe(`${doc(12)}hint`);
    const second = toAnthropicRequest(actor(`${doc(20)}hint`), MODEL, planner);
    expect(marks(first)).toBe(2);
    expect(marks(second)).toBeGreaterThan(2);
    expect(marks(second)).toBeLessThanOrEqual(4);
  });

  it("leaves 板砖's frames and a frame of several messages as they were: whole messages and the automatic breakpoint", () => {
    const planner = new DocumentCachePlanner();
    const backend = frame([{ role: "user", text: doc(12), ts: T }]);
    expect(toAnthropicRequest(backend, MODEL, planner)).toEqual(
      toAnthropicRequest(backend, MODEL),
    );
    expect(toAnthropicRequest(backend, MODEL, planner).autoCache).toBe(true);
    const two = {
      ...actor(doc(12)),
      messages: [
        { role: "user" as const, text: doc(12), ts: T },
        { role: "assistant" as const, text: "ok", toolCalls: [], ts: T },
      ],
    };
    const req = toAnthropicRequest(two, MODEL, planner);
    expect(req.autoCache).toBe(true);
    expect(req.messages[0]?.content).toEqual([{ type: "text", text: doc(12) }]);
  });
});

describe("toAnthropicMessages", () => {
  const call = { id: "c1", tool: "bash", input: { command: "ls" } };

  it("answers every tool call at the head of one user message, a steer after them; a failed result is marked as an error", () => {
    const out = toAnthropicMessages(
      [
        { role: "user", text: "go", ts: T },
        {
          role: "assistant",
          text: "",
          toolCalls: [call, { id: "c2", tool: "bash", input: {} }],
          ts: T,
        },
        {
          role: "tool",
          toolCallId: "c1",
          result: { ok: true, summary: "a" },
          ts: T,
        },
        { role: "user", text: "also check b", ts: T },
        {
          role: "tool",
          toolCallId: "c2",
          result: { ok: false, summary: "no" },
          ts: T,
        },
      ],
      MODEL,
    );
    expect(out).toHaveLength(3);
    expect(out[1]).toEqual({
      role: "assistant",
      content: [
        { type: "tool_use", id: "c1", name: "bash", input: { command: "ls" } },
        { type: "tool_use", id: "c2", name: "bash", input: {} },
      ],
    });
    const user = out[2];
    expect(user?.role).toBe("user");
    const blocks = user?.content as Array<{ type: string }>;
    expect(blocks.map((b) => b.type)).toEqual([
      "tool_result",
      "tool_result",
      "text",
    ]);
    expect(blocks[1]).toMatchObject({ tool_use_id: "c2", is_error: true });
    expect(blocks[0]).not.toHaveProperty("is_error");
  });

  it("carries a tool's pictures inside its result, as base64 images", () => {
    const out = toAnthropicMessages(
      [
        { role: "user", text: "look", ts: T },
        { role: "assistant", text: "", toolCalls: [call], ts: T },
        {
          role: "tool",
          toolCallId: "c1",
          result: {
            ok: true,
            summary: "shot",
            images: [{ dataUri: "data:image/png;base64,AAAA", path: "a.png" }],
          },
          ts: T,
        },
      ],
      MODEL,
    );
    const result = (out[2]?.content as Array<{ content: unknown }>)[0];
    expect(result?.content).toEqual([
      expect.objectContaining({ type: "text" }),
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: "AAAA" },
      },
    ]);
  });

  it("sends this model's own reply back as it came: thinking verbatim and in order, text from the payload, each call rebuilt from the transcript by id (ADR 0088 §6)", () => {
    const payload = {
      provider: "anthropic",
      model: MODEL,
      data: [
        { type: "thinking", thinking: "plan", signature: "s1" },
        { type: "text", text: "Looking." },
        { type: "tool_use", id: "c1" },
        { type: "redacted_thinking", data: "r" },
      ],
    };
    const out = toAnthropicMessages(
      [
        { role: "user", text: "go", ts: T },
        {
          role: "assistant",
          text: "Looking.",
          toolCalls: [call],
          ts: T,
          reasoningPayload: payload,
        },
      ],
      MODEL,
    );
    expect(out[1]?.content).toEqual([
      { type: "thinking", thinking: "plan", signature: "s1" },
      { type: "text", text: "Looking." },
      { type: "tool_use", id: "c1", name: "bash", input: { command: "ls" } },
      { type: "redacted_thinking", data: "r" },
    ]);
  });

  it("leaves out another model's payload and DeepSeek's reasoning text; an empty reply gets a placeholder block", () => {
    const out = toAnthropicMessages(
      [
        { role: "user", text: "go", ts: T },
        {
          role: "assistant",
          text: "ok",
          toolCalls: [],
          ts: T,
          reasoningContent: "deepseek thoughts",
          reasoningPayload: {
            provider: "anthropic",
            model: "claude-fable-5-2",
            data: [{ type: "thinking", thinking: "", signature: "x" }],
          },
        },
        { role: "user", text: "again", ts: T },
        { role: "assistant", text: "", toolCalls: [], ts: T },
      ],
      MODEL,
    );
    expect(out[1]?.content).toEqual([{ type: "text", text: "ok" }]);
    expect(out[3]?.content).toEqual([
      { type: "text", text: "(no reply text)" },
    ]);
  });
});
