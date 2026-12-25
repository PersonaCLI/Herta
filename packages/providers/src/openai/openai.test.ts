import type { BackendPromptFrame, Message, ProviderEvent } from "@herta/core";
import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors.js";
import type { ProviderUsage } from "../usage.js";
import { OpenAIProvider } from "./provider.js";
import { mapOpenAIStream } from "./stream.js";
import { toOpenAIRequest } from "./translate.js";

const MODEL = "gpt-6.2-sol";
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

// The shapes below are the ones a live gpt-6.2-sol stream sent (2026-12-01).
const fcItem = {
  type: "function_call",
  id: "fc_1",
  call_id: "call_1",
  name: "bash",
  arguments: '{"command":"ls"}',
  status: "completed",
};
const reasoningItem = {
  type: "reasoning",
  id: "rs_1",
  summary: [],
  content: [],
  encrypted_content: "gAAAA-enc",
};
const messageItem = {
  type: "message",
  id: "msg_1",
  role: "assistant",
  status: "completed",
  content: [
    { type: "output_text", text: "Done.", annotations: [], logprobs: [] },
  ],
  phase: "final_answer",
};
const usage = {
  input_tokens: 1000,
  input_tokens_details: { cached_tokens: 800, cache_write_tokens: 150 },
  output_tokens: 60,
  output_tokens_details: { reasoning_tokens: 40 },
};

async function run(events: unknown[]) {
  const stated: Array<Omit<ProviderUsage, "endpoint" | "model">> = [];
  const out: ProviderEvent[] = [];
  async function* source() {
    for (const e of events) yield e;
  }
  try {
    for await (const ev of mapOpenAIStream(source(), MODEL, (u) =>
      stated.push(u),
    )) {
      out.push(ev);
    }
  } catch (error) {
    return { out, stated, error };
  }
  return { out, stated };
}

describe("toOpenAIRequest", () => {
  it("leads with the system text as a developer message, opens with a user turn when there is none, and puts the trailing state last as a developer message", () => {
    const req = toOpenAIRequest(frame([], { trailingState: "3 left" }), MODEL);
    expect(req.input).toEqual([
      {
        role: "developer",
        content: [
          { type: "input_text", text: "contract" },
          { type: "input_text", text: "memory" },
        ],
      },
      {
        role: "user",
        content: [
          { type: "input_text", text: "Begin the task described above." },
        ],
      },
      { role: "developer", content: [{ type: "input_text", text: "3 left" }] },
    ]);
    expect(req.tools).toEqual([
      {
        type: "function",
        name: "bash",
        description: "run",
        parameters: { type: "object" },
        strict: false,
      },
    ]);
  });

  it("sends this model's reply back as its own output items, in order; another reply as text and calls; a picture inside the call's output", () => {
    const req = toOpenAIRequest(
      frame([
        { role: "user", text: "go", ts: T },
        {
          role: "assistant",
          text: "",
          toolCalls: [{ id: "call_1", tool: "bash", input: { command: "ls" } }],
          ts: T,
          reasoningPayload: {
            provider: "openai",
            model: MODEL,
            data: [reasoningItem, fcItem],
          },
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
        {
          role: "assistant",
          text: "noted",
          toolCalls: [{ id: "call_2", tool: "bash", input: {} }],
          ts: T,
          reasoningPayload: {
            provider: "openai",
            model: "gpt-6.1-terra",
            data: [reasoningItem],
          },
        },
      ]),
      MODEL,
    );
    expect(req.input.slice(2)).toEqual([
      reasoningItem,
      fcItem,
      {
        type: "function_call_output",
        call_id: "call_1",
        output: [
          expect.objectContaining({ type: "input_text" }),
          { type: "input_image", image_url: "data:image/png;base64,AAAA" },
        ],
      },
      { role: "assistant", content: "noted" },
      {
        type: "function_call",
        call_id: "call_2",
        name: "bash",
        arguments: "{}",
      },
    ]);
  });
});

describe("mapOpenAIStream", () => {
  it("streams a call's arguments, hands it over when its item is done, states the usage and the output items as the payload, and finishes on tool_calls", async () => {
    const { out, stated } = await run([
      { type: "response.created", response: { input_transformations: [] } },
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { ...fcItem, arguments: "" },
      },
      {
        type: "response.function_call_arguments.delta",
        item_id: "fc_1",
        output_index: 0,
        delta: '{"command":"ls"}',
      },
      { type: "response.output_item.done", output_index: 0, item: fcItem },
      {
        type: "response.completed",
        response: { status: "completed", output: [fcItem], usage },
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
        payload: { provider: "openai", model: MODEL, data: [fcItem] },
      },
      { type: "finish", reason: "tool_calls" },
    ]);
    expect(stated).toEqual([
      {
        provider: "openai",
        promptTokens: 1000,
        completionTokens: 60,
        cacheHitTokens: 800,
        cacheMissTokens: 200,
        cacheWriteTokens: 150,
      },
    ]);
  });

  it("streams text and ends on stop with the reasoning and message items as the payload; counts dropped reasoning", async () => {
    const { out, stated } = await run([
      {
        type: "response.created",
        response: { input_transformations: [{ type: "reasoning_dropped" }] },
      },
      {
        type: "response.output_item.done",
        output_index: 0,
        item: reasoningItem,
      },
      {
        type: "response.output_text.delta",
        item_id: "msg_1",
        output_index: 1,
        delta: "Done.",
      },
      { type: "response.output_item.done", output_index: 1, item: messageItem },
      {
        type: "response.completed",
        response: {
          status: "completed",
          output: [reasoningItem, messageItem],
          usage,
        },
      },
    ]);
    expect(out.map((e) => e.type)).toEqual([
      "text-delta",
      "reasoning-payload",
      "finish",
    ]);
    expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
    expect(stated[0]?.reasoningDropped).toBe(1);
  });

  it("a refusal part, or a reply cut by the content filter, is a refusal; a cut at the token limit finishes on length", async () => {
    const refused = await run([
      {
        type: "response.output_item.done",
        output_index: 0,
        item: { ...messageItem, content: [{ type: "refusal", refusal: "no" }] },
      },
    ]);
    expect(refused.error).toBeInstanceOf(ProviderError);
    expect(refused.error).toMatchObject({ code: "refusal" });
    const filtered = await run([
      {
        type: "response.incomplete",
        response: {
          status: "incomplete",
          incomplete_details: { reason: "content_filter" },
          output: [],
          usage,
        },
      },
    ]);
    expect(filtered.error).toMatchObject({ code: "refusal" });
    const long = await run([
      {
        type: "response.incomplete",
        response: {
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
          output: [],
          usage,
        },
      },
    ]);
    expect(long.out.at(-1)).toEqual({ type: "finish", reason: "length" });
  });

  it("a call cut off at the output limit goes out marked and goes back without arguments, whether its item came or only its deltas (review 2026-12-24)", async () => {
    const half = '{"command":"cat > a.py <<';
    const added = {
      type: "response.output_item.added",
      item: { ...fcItem, id: "fc_2", call_id: "call_2", arguments: "" },
    };
    const deltas = {
      type: "response.function_call_arguments.delta",
      item_id: "fc_2",
      delta: half,
    };
    const incomplete = (output: unknown[]) => ({
      type: "response.incomplete",
      response: {
        usage,
        output,
        incomplete_details: { reason: "max_output_tokens" },
      },
    });
    const cutItem = {
      ...fcItem,
      id: "fc_2",
      call_id: "call_2",
      arguments: half,
      status: "incomplete",
    };
    for (const output of [
      [reasoningItem, fcItem, cutItem],
      [reasoningItem, fcItem],
    ]) {
      const { out } = await run([added, deltas, incomplete(output)]);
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
      const payload = out.find((e) => e.type === "reasoning-payload");
      const data = (payload as { payload: { data: unknown[] } }).payload.data;
      expect(data.slice(0, 2)).toEqual([reasoningItem, fcItem]);
      expect(data[2]).toMatchObject({ call_id: "call_2", arguments: "{}" });
      expect(data[2]).not.toHaveProperty("status");
      expect(out.at(-1)).toEqual({ type: "finish", reason: "tool_calls" });
    }
  });

  it("a failed response is asked again only for the server's own trouble", async () => {
    const failed = async (code?: string) =>
      (
        await run([
          {
            type: "response.failed",
            response: {
              ...(code !== undefined ? { error: { code, message: "x" } } : {}),
            },
          },
        ])
      ).error;
    expect(await failed()).toMatchObject({ status: 500, retryable: true });
    expect(await failed("server_error")).toMatchObject({ retryable: true });
    expect(await failed("rate_limit_exceeded")).toMatchObject({
      status: 429,
      retryable: true,
    });
    expect(await failed("invalid_prompt")).toMatchObject({ retryable: false });
    expect(await failed("insufficient_quota")).toMatchObject({
      retryable: false,
    });
  });

  it("an error event is an http error, retryable when it says rate limit; a stream that stops short is a dropped stream", async () => {
    const limited = await run([
      { type: "error", code: "rate_limit_exceeded", message: "slow down" },
    ]);
    expect(limited.error).toMatchObject({
      code: "http",
      status: 429,
      retryable: true,
    });
    const short = await run([{ type: "response.created", response: {} }]);
    expect(short.error).toMatchObject({ code: "sse" });
  });
});

describe("OpenAIProvider", () => {
  it("posts a stateless streamed request to the Responses API with the key as a bearer token, reasoning effort and summary, and no sampling or tool choice", async () => {
    const seen: Array<{
      url: string;
      auth: string | null;
      body: Record<string, unknown>;
    }> = [];
    const sse = [
      {
        type: "response.output_text.delta",
        item_id: "m",
        output_index: 0,
        delta: "Hi",
      },
      {
        type: "response.completed",
        response: { status: "completed", output: [messageItem], usage },
      },
    ]
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join("");
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      seen.push({
        url: String(url),
        auth: new Headers(init?.headers).get("authorization"),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(sse, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as typeof fetch;
    const p = new OpenAIProvider({
      apiKey: "k",
      model: MODEL,
      effort: "high",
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
    expect(seen[0]?.url).toBe("https://api.openai.com/v1/responses");
    expect(seen[0]?.auth).toBe("Bearer k");
    expect(seen[0]?.body).toMatchObject({
      model: MODEL,
      store: false,
      stream: true,
      reasoning: { effort: "high", summary: "auto" },
    });
    for (const absent of [
      "temperature",
      "top_p",
      "tool_choice",
      "instructions",
    ]) {
      expect(seen[0]?.body).not.toHaveProperty(absent);
    }
    expect(p.provider).toBe("openai");
  });

  it("no key is a missing-key error before any request", async () => {
    let calls = 0;
    const p = new OpenAIProvider({
      apiKey: "",
      model: MODEL,
      fetchImpl: (async () => {
        calls += 1;
        return new Response("");
      }) as typeof fetch,
    });
    await expect(
      (async () => {
        for await (const _ of p.streamChat(
          frame([]),
          new AbortController().signal,
        )) {
          // drain
        }
      })(),
    ).rejects.toMatchObject({ code: "missing-key" });
    expect(calls).toBe(0);
  });
});
