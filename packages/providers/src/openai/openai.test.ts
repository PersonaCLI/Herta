import type { BackendPromptFrame, Message, ProviderEvent } from "@herta/core";
import { describe, expect, it } from "vitest";
import { DocumentCachePlanner } from "../document-cache.js";
import { ProviderError, providerFailureOf } from "../errors.js";
import type { ProviderUsage } from "../usage.js";
import { OpenAIProvider } from "./provider.js";
import { mapOpenAIStream } from "./stream.js";
import { takesBreakpoints, toOpenAIRequest } from "./translate.js";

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

/** Herta's record of `n` turns, about 1 500 characters each. */
const record = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `turn ${i} ${"字".repeat(1_500)}\n\n`,
  ).join("");
const PREFIX = `frame and prefix ${"规".repeat(5_000)}`;
/** What a chat model is sent for her next line: one system text, one user
 *  message. */
const chat = (text: string, system = PREFIX) => ({
  stableSystem: system,
  memoryContext: "",
  retrievedLore: "",
  messages: [{ role: "user" as const, text, ts: T }],
  toolSchemas: [],
});
type Part = {
  type: string;
  text: string;
  prompt_cache_breakpoint?: { mode: string };
};
const partsOf = (input: readonly unknown[], role: string): Part[] =>
  (input as Array<{ role: string; content: Part[] }>)
    .filter((i) => i.role === role)
    .flatMap((i) => i.content);
/** Where each marked part ends, in characters of the message. */
const markEnds = (parts: readonly Part[]): number[] => {
  let at = 0;
  const out: number[] = [];
  for (const p of parts) {
    at += p.text.length;
    if (p.prompt_cache_breakpoint !== undefined) out.push(at);
  }
  return out;
};

describe("toOpenAIRequest, one document (ADR 0088 amendment 2026-12-26)", () => {
  it("sends a chat model's one message in pieces that join back to it, inside one message, with a mark on the system text and three more at most", () => {
    const planner = new DocumentCachePlanner();
    const first = toOpenAIRequest(chat(`${record(12)}hint`), MODEL, planner);
    expect(first.explicitCache).toBe(true);
    expect((first.input as Array<{ role: string }>).map((i) => i.role)).toEqual(
      ["developer", "user"],
    );
    expect(partsOf(first.input, "developer")).toEqual([
      {
        type: "input_text",
        text: PREFIX,
        prompt_cache_breakpoint: { mode: "explicit" },
      },
    ]);
    const pieces = partsOf(first.input, "user");
    expect(pieces.length).toBeGreaterThan(2);
    expect(pieces.map((p) => p.text).join("")).toBe(`${record(12)}hint`);
    expect(markEnds(pieces)).toHaveLength(1);
    const second = toOpenAIRequest(chat(`${record(20)}hint`), MODEL, planner);
    const marks = markEnds(partsOf(second.input, "user"));
    expect(marks.length).toBeGreaterThan(1);
    expect(marks.length).toBeLessThanOrEqual(3);
    // One of them is where the first call was marked: an entry is found
    // only there.
    expect(marks).toContain(markEnds(pieces)[0]);
  });

  it("leaves 板砖's frames, a frame of several messages, a prompt too short to cache and an older GPT as they were", () => {
    const planner = new DocumentCachePlanner();
    const several = {
      ...chat(record(12)),
      messages: [
        { role: "user" as const, text: record(12), ts: T },
        { role: "assistant" as const, text: "ok", toolCalls: [], ts: T },
      ],
    };
    for (const [f, model] of [
      [frame([{ role: "user", text: record(12), ts: T }]), MODEL],
      [several, MODEL],
      [chat("他接下来会说什么？", "short frame"), MODEL],
      [chat(record(12)), "gpt-5.5"],
    ] as const) {
      const req = toOpenAIRequest(f, model, planner);
      expect(req.explicitCache).toBe(false);
      expect(JSON.stringify(req)).toBe(
        JSON.stringify(toOpenAIRequest(f, model)),
      );
      expect(JSON.stringify(req)).not.toContain("prompt_cache_breakpoint");
    }
  });

  it("marks the document alone behind a system text too short to cache", () => {
    const req = toOpenAIRequest(
      chat(record(12), "short frame"),
      MODEL,
      new DocumentCachePlanner(),
    );
    expect(req.explicitCache).toBe(true);
    expect(markEnds(partsOf(req.input, "developer"))).toEqual([]);
    expect(markEnds(partsOf(req.input, "user"))).toHaveLength(1);
  });

  it("reads from a model's name whether it takes breakpoints of the request's own: GPT-5.6 and later", () => {
    for (const m of [
      "gpt-5.6-sol",
      "gpt-6-sol",
      "gpt-6.1-terra",
      "gpt-6.2-sol",
      "gpt-6.3-astra",
      "gpt-7",
      "gpt-10.1-sol",
    ]) {
      expect(takesBreakpoints(m), m).toBe(true);
    }
    for (const m of ["gpt-5", "gpt-5.5", "gpt-5-mini", "gpt-4.1", "gpt-sol"]) {
      expect(takesBreakpoints(m), m).toBe(false);
    }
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

describe("a request its policy check turned away (ADR 0088 amendment 2026-12-28)", () => {
  const FLAGGED =
    "Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt.";
  const sse = (event: unknown) =>
    new Response(`data: ${JSON.stringify(event)}\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  /** The same error in each of the three places it can come. */
  const ways = (code: string, message: string) => ({
    "an answer to the request": () =>
      Response.json({ error: { code, message } }, { status: 400 }),
    "an error event": () => sse({ type: "error", code, message }),
    "a failed response": () =>
      sse({ type: "response.failed", response: { error: { code, message } } }),
  });
  const failure = async (answer: () => Response): Promise<unknown> => {
    const provider = new OpenAIProvider({
      apiKey: "k",
      model: MODEL,
      fetchImpl: (async () => answer()) as typeof fetch,
    });
    try {
      for await (const _ of provider.streamChat(
        frame([{ role: "user", text: "hi", ts: T }]),
        new AbortController().signal,
      )) {
        // read to its failure
      }
    } catch (err) {
      return err;
    }
    throw new Error("the call did not fail");
  };

  it.each([
    ["invalid_prompt", FLAGGED],
    [
      "invalid_prompt",
      "Invalid prompt: we've limited access to this content for safety reasons.",
    ],
    ["cyber_policy", "This request was blocked."],
    ["misalignment_policy_violation", "This request was blocked."],
  ])("%s is a refusal however it comes, never retried", async (code, message) => {
    for (const [way, answer] of Object.entries(ways(code, message))) {
      const err = await failure(answer);
      expect(err, way).toMatchObject({
        code: "refusal",
        retryable: false,
        provider: "openai",
      });
      expect(providerFailureOf(err), way).toBe("refusal");
    }
  });

  it("a prompt built wrong keeps its own error: it must not move her to DeepSeek", async () => {
    const wrong = "Invalid prompt: messages must not be empty.";
    for (const [way, answer] of Object.entries(ways("invalid_prompt", wrong))) {
      const err = await failure(answer);
      expect(err, way).toMatchObject({ code: "http", retryable: false });
      expect(providerFailureOf(err), way).toBeNull();
    }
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

  it("sends Herta's record marked for the cache, asks for no implicit breakpoint, and marks the next call where this one was; 板砖's request and a background one carry nothing of it", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const done = {
      type: "response.completed",
      response: { status: "completed", output: [messageItem], usage },
    };
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      return body.background === true
        ? new Response(JSON.stringify({ id: "resp_1", ...done.response }))
        : new Response(
            `event: ${done.type}\ndata: ${JSON.stringify(done)}\n\n`,
            { headers: { "content-type": "text/event-stream" } },
          );
    }) as typeof fetch;
    const drain = async (
      p: OpenAIProvider,
      f: Parameters<OpenAIProvider["streamChat"]>[0],
    ) => {
      for await (const _ of p.streamChat(f, new AbortController().signal)) {
        // drained
      }
    };
    const p = new OpenAIProvider({ apiKey: "k", model: MODEL, fetchImpl });
    await drain(p, chat(`${record(12)}hint`));
    await drain(p, chat(`${record(14)}hint`));
    await drain(p, frame([{ role: "user", text: record(12), ts: T }]));
    await drain(
      new OpenAIProvider({
        apiKey: "k",
        model: MODEL,
        fetchImpl,
        background: { window: "2h" },
      }),
      chat(`${record(12)}hint`),
    );
    const [first, second, backend, background] = bodies;
    const marksOf = (b: Record<string, unknown> | undefined) =>
      markEnds(partsOf((b?.input ?? []) as unknown[], "user"));
    expect(first?.prompt_cache_options).toEqual({ mode: "explicit" });
    expect(second?.prompt_cache_options).toEqual({ mode: "explicit" });
    expect(marksOf(first)).toHaveLength(1);
    expect(marksOf(second)).toHaveLength(2);
    expect(marksOf(second)[0]).toBe(marksOf(first)[0]);
    for (const b of [backend, background]) {
      expect(b).toBeDefined();
      expect(JSON.stringify(b)).not.toContain("prompt_cache");
    }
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
