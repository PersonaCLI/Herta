import type { BackendPromptFrame, Message, ProviderEvent } from "@herta/core";
import { describe, expect, it } from "vitest";
import { type ProviderUsage, setProviderUsageSink } from "../usage.js";
import { GeminiProvider } from "./provider.js";
import { mapGeminiStream } from "./stream.js";
import { toGeminiRequest } from "./translate.js";

const MODEL = "gemini-4-hydrogen";
const T = "2026-12-01T00:00:00.000Z";

function frame(
  messages: Message[],
  extra: Partial<BackendPromptFrame> = {},
): BackendPromptFrame {
  return {
    backendSystem: "contract",
    scopedMemory: "memory",
    toolSchemas: [
      { name: "bash", description: "run", inputSchema: { type: "object" } },
    ],
    messages,
    ...extra,
  };
}

// The shapes below are the ones a live gemini-4-hydrogen stream sent
// (2026-12-01).
const usage = {
  total_tokens: 1400,
  total_input_tokens: 1200,
  total_cached_tokens: 1000,
  total_output_tokens: 18,
  total_thought_tokens: 180,
};

async function run(events: unknown[]) {
  const stated: Array<Omit<ProviderUsage, "endpoint" | "model">> = [];
  const out: ProviderEvent[] = [];
  async function* source() {
    for (const e of events) yield e;
  }
  try {
    for await (const ev of mapGeminiStream(source(), MODEL, (u) =>
      stated.push(u),
    )) {
      out.push(ev);
    }
  } catch (error) {
    return { out, stated, error };
  }
  return { out, stated };
}

describe("toGeminiRequest", () => {
  it("joins the system text, opens with a user step when there is none, and puts the trailing state last as a user step", () => {
    const req = toGeminiRequest(frame([], { trailingState: "3 left" }), MODEL);
    expect(req.systemInstruction).toBe("contract\n\nmemory");
    expect(req.input).toEqual([
      {
        type: "user_input",
        content: [{ type: "text", text: "Begin the task described above." }],
      },
      { type: "user_input", content: [{ type: "text", text: "3 left" }] },
    ]);
    expect(req.tools).toEqual([
      {
        type: "function",
        name: "bash",
        description: "run",
        parameters: { type: "object" },
      },
    ]);
  });

  it("sends this model's reply back as its own steps, thought signature and all; another reply as text and calls; a result names its call's tool and carries its picture", () => {
    const steps = [
      { type: "thought", signature: "sig-1" },
      {
        type: "function_call",
        id: "call_1",
        name: "bash",
        arguments: { command: "ls" },
      },
    ];
    const req = toGeminiRequest(
      frame([
        { role: "user", text: "go", ts: T },
        {
          role: "assistant",
          text: "",
          toolCalls: [{ id: "call_1", tool: "bash", input: { command: "ls" } }],
          ts: T,
          reasoningPayload: { provider: "gemini", model: MODEL, data: steps },
        },
        {
          role: "tool",
          toolCallId: "call_1",
          result: {
            ok: true,
            summary: "a",
            images: [{ dataUri: "data:image/png;base64,AAAA", path: "a.png" }],
          },
          ts: T,
        },
        { role: "assistant", text: "noted", toolCalls: [], ts: T },
      ]),
      MODEL,
    );
    expect(req.input.slice(1)).toEqual([
      ...steps,
      {
        type: "function_result",
        name: "bash",
        call_id: "call_1",
        result: [
          expect.objectContaining({ type: "text" }),
          { type: "image", data: "AAAA", mime_type: "image/png" },
        ],
      },
      { type: "model_output", content: [{ type: "text", text: "noted" }] },
    ]);
  });
});

describe("mapGeminiStream", () => {
  it("rebuilds the reply's steps from the stream: a thought's signature, a call's arguments; states the usage with thoughts as output, and finishes on tool_calls", async () => {
    const { out, stated } = await run([
      { event_type: "interaction.created", interaction: {} },
      { event_type: "step.start", index: 0, step: { type: "thought" } },
      {
        event_type: "step.delta",
        index: 0,
        delta: { type: "thought_signature", signature: "sig" },
      },
      { event_type: "step.stop", index: 0 },
      {
        event_type: "step.start",
        index: 1,
        step: {
          id: "call_1",
          type: "function_call",
          name: "bash",
          arguments: {},
        },
      },
      {
        event_type: "step.delta",
        index: 1,
        delta: { type: "arguments_delta", arguments: '{"command":"ls"}' },
      },
      { event_type: "step.stop", index: 1 },
      {
        event_type: "interaction.completed",
        interaction: { status: "requires_action", usage },
      },
    ]);
    expect(out).toEqual([
      {
        type: "tool-call-delta",
        id: "call_1",
        tool: "bash",
        argsDelta: '{"command":"ls"}',
      },
      {
        type: "tool-call-request",
        call: { id: "call_1", tool: "bash", input: { command: "ls" } },
      },
      {
        type: "reasoning-payload",
        payload: {
          provider: "gemini",
          model: MODEL,
          data: [
            { type: "thought", signature: "sig" },
            {
              type: "function_call",
              id: "call_1",
              name: "bash",
              arguments: { command: "ls" },
            },
          ],
        },
      },
      { type: "finish", reason: "tool_calls" },
    ]);
    expect(stated).toEqual([
      {
        provider: "gemini",
        promptTokens: 1200,
        completionTokens: 198,
        cacheHitTokens: 1000,
        cacheMissTokens: 200,
      },
    ]);
  });

  it("streams model text and finishes on stop; incomplete is length", async () => {
    const { out } = await run([
      { event_type: "step.start", index: 0, step: { type: "model_output" } },
      {
        event_type: "step.delta",
        index: 0,
        delta: { type: "text", text: "Done." },
      },
      { event_type: "step.stop", index: 0 },
      {
        event_type: "interaction.completed",
        interaction: { status: "completed", usage },
      },
    ]);
    expect(out[0]).toEqual({ type: "text-delta", text: "Done." });
    expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
    const cut = await run([
      {
        event_type: "interaction.completed",
        interaction: { status: "incomplete", usage },
      },
    ]);
    expect(cut.out.at(-1)).toEqual({ type: "finish", reason: "length" });
  });

  it("a call cut off at the output limit goes out marked, though its step never stopped (review 2026-12-24)", async () => {
    const call = (index: number, id: string, args: string) => [
      {
        event_type: "step.start",
        index,
        step: { type: "function_call", id, name: "bash" },
      },
      {
        event_type: "step.delta",
        index,
        delta: { type: "arguments_delta", arguments: args },
      },
    ];
    const half = '{"command":"cat > a.py <<';
    const { out } = await run([
      ...call(0, "call_1", '{"command":"ls"}'),
      { event_type: "step.stop", index: 0 },
      ...call(1, "call_2", half),
      {
        event_type: "interaction.completed",
        interaction: { status: "incomplete", usage },
      },
    ]);
    expect(out.filter((e) => e.type === "tool-call-request")).toEqual([
      {
        type: "tool-call-request",
        call: { id: "call_1", tool: "bash", input: { command: "ls" } },
      },
      {
        type: "tool-call-request",
        call: {
          id: "call_2",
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
    expect(out.find((e) => e.type === "reasoning-payload")).toMatchObject({
      payload: {
        data: [
          { id: "call_1", arguments: { command: "ls" } },
          { id: "call_2", arguments: {} },
        ],
      },
    });
    expect(out.at(-1)).toEqual({ type: "finish", reason: "tool_calls" });
  });

  it("an interaction the server failed is an error to call again on, not a finished reply (review 2026-12-24)", async () => {
    const ended = async (interaction: Record<string, unknown>) =>
      (
        await run([
          {
            event_type: "step.start",
            index: 0,
            step: { type: "model_output" },
          },
          {
            event_type: "step.delta",
            index: 0,
            delta: { type: "text", text: "half a " },
          },
          { event_type: "interaction.completed", interaction },
        ])
      ).error;
    expect(await ended({ status: "failed" })).toMatchObject({
      name: "ProviderError",
      status: 500,
      retryable: true,
    });
    expect(
      await ended({ status: "failed", error: { code: "quota_exceeded" } }),
    ).toMatchObject({ status: 429, retryable: false });
  });

  it("a blocked error code is a refusal; a rate limit is a retryable http error; a stream that stops short is a dropped stream", async () => {
    const blocked = await run([
      { event_type: "error", error: { code: "safety", message: "x" } },
    ]);
    expect(blocked.error).toMatchObject({ code: "refusal", retryable: false });
    const limited = await run([
      {
        event_type: "error",
        error: { code: "rate_limit_exceeded", message: "x" },
      },
    ]);
    expect(limited.error).toMatchObject({
      code: "http",
      status: 429,
      retryable: true,
    });
    const short = await run([
      { event_type: "interaction.created", interaction: {} },
    ]);
    expect(short.error).toMatchObject({ code: "sse" });
  });
});

describe("GeminiProvider", () => {
  it("posts a stateless streamed interaction with the key in x-goog-api-key (no bearer), the API revision, the thinking level, and no sampling parameters", async () => {
    const seen: Array<{
      url: string;
      headers: Headers;
      body: Record<string, unknown>;
    }> = [];
    const sse = [
      { event_type: "step.start", index: 0, step: { type: "model_output" } },
      {
        event_type: "step.delta",
        index: 0,
        delta: { type: "text", text: "Hi" },
      },
      {
        event_type: "interaction.completed",
        interaction: { status: "completed", usage },
      },
    ]
      .map((e) => `event: ${e.event_type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join("");
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      seen.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(sse, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as typeof fetch;
    const p = new GeminiProvider({
      apiKey: "k",
      model: MODEL,
      thinkingLevel: "low",
      fetchImpl,
    });
    const out: ProviderEvent[] = [];
    for await (const ev of p.streamChat(
      frame([{ role: "user", text: "go", ts: T }]),
      new AbortController().signal,
    )) {
      out.push(ev);
    }
    expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
    expect(seen[0]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/interactions?alt=sse",
    );
    expect(seen[0]?.headers.get("x-goog-api-key")).toBe("k");
    expect(seen[0]?.headers.get("authorization")).toBeNull();
    expect(seen[0]?.headers.get("api-revision")).toBe("2026-05-20");
    expect(seen[0]?.body).toMatchObject({
      model: MODEL,
      system_instruction: "contract\n\nmemory",
      store: false,
      stream: true,
      generation_config: { thinking_level: "low" },
    });
    expect(JSON.stringify(seen[0]?.body)).not.toMatch(
      /temperature|top_p|top_k/,
    );
    expect(p.provider).toBe("gemini");
  });
});

describe("Gemini's flex tier for the dream pass (ADR 0088 amendment items 30, 32)", () => {
  it("asks for service_tier flex, waits out a busy 503, and logs the tier", async () => {
    const bodies: Record<string, unknown>[] = [];
    let calls = 0;
    const sse = [
      {
        event_type: "step.delta",
        index: 0,
        delta: { type: "text", text: "{}" },
      },
      {
        event_type: "interaction.completed",
        interaction: {
          status: "completed",
          usage: { total_input_tokens: 10, total_output_tokens: 2 },
        },
      },
    ]
      .map((e) => `event: ${e.event_type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join("");
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      calls += 1;
      if (calls === 1) {
        return Response.json(
          { error: { message: "high demand", code: "service_unavailable" } },
          { status: 503 },
        );
      }
      return new Response(sse, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as typeof fetch;
    const tiers: (string | undefined)[] = [];
    setProviderUsageSink((u) => tiers.push(u.tier));
    try {
      const p = new GeminiProvider({
        apiKey: "k",
        model: MODEL,
        fetchImpl,
        serviceTier: "flex",
        maxRetries: 3,
        retryBaseMs: 1,
        site: "dream",
      });
      const out: ProviderEvent[] = [];
      for await (const ev of p.streamChat(
        frame([{ role: "user", text: "go", ts: T }]),
        new AbortController().signal,
      )) {
        out.push(ev);
      }
      expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
      expect(calls).toBe(2);
      expect(bodies[0]).toMatchObject({ service_tier: "flex", store: false });
      expect(tiers).toEqual(["flex"]);
    } finally {
      setProviderUsageSink(undefined);
    }
  });
});
