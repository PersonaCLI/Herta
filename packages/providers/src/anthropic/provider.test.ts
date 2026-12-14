import type { BackendPromptFrame, ProviderEvent } from "@herta/core";
import { describe, expect, it, vi } from "vitest";
import type { ProviderUsage } from "../usage.js";
import { AnthropicProvider } from "./provider.js";

const T = "2026-12-01T00:00:00.000Z";
const FRAME: BackendPromptFrame = {
  backendSystem: "contract",
  scopedMemory: "",
  toolSchemas: [
    { name: "bash", description: "run", inputSchema: { type: "object" } },
  ],
  messages: [{ role: "user", text: "go", ts: T }],
};

function sse(events: Array<Record<string, unknown>>): string {
  return events
    .map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`)
    .join("");
}

const REPLY = sse([
  {
    type: "message_start",
    message: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [],
      stop_reason: null,
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 900,
        output_tokens: 1,
      },
    },
  },
  {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Done." },
  },
  { type: "content_block_stop", index: 0 },
  {
    type: "message_delta",
    delta: { stop_reason: "end_turn" },
    usage: { output_tokens: 5 },
  },
  { type: "message_stop" },
]);

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeFetch(reply: () => Response, seen: Seen[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    seen.push({
      url,
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return reply();
  }) as typeof fetch;
}

const ok = () =>
  new Response(REPLY, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });

async function drain(
  p: AnthropicProvider,
  signal = new AbortController().signal,
): Promise<ProviderEvent[]> {
  const out: ProviderEvent[] = [];
  for await (const ev of p.streamChat(FRAME, signal)) out.push(ev);
  return out;
}

describe("AnthropicProvider", () => {
  it("asks for adaptive thinking streamed as summaries, dropping (not rejecting) a block whose history changed, with the beta that allows it, the effort asked for, caching, and no fallback model or forced tool", async () => {
    const seen: Seen[] = [];
    const usage: ProviderUsage[] = [];
    const p = new AnthropicProvider({
      apiKey: "test-key",
      model: "claude-opus-5-5",
      effort: "high",
      site: "backend",
      fetchImpl: fakeFetch(ok, seen),
      onUsage: (u) => usage.push(u),
    });
    const out = await drain(p);
    expect(out).toEqual([
      { type: "text-delta", text: "Done." },
      { type: "finish", reason: "stop" },
    ]);
    expect(seen).toHaveLength(1);
    const { url, headers, body } = seen[0] as Seen;
    expect(url).toContain("/v1/messages");
    expect(headers.get("anthropic-beta")).toContain(
      "thinking-binding-controls-2026-08-01",
    );
    expect(body).toMatchObject({
      model: "claude-opus-5-5",
      stream: true,
      thinking: {
        type: "adaptive",
        display: "summarized",
        block_binding: { prefix_mismatch_behavior: "drop_block" },
      },
      output_config: { effort: "high" },
      cache_control: { type: "ephemeral" },
    });
    expect(body).not.toHaveProperty("fallbacks");
    expect(body).not.toHaveProperty("tool_choice");
    expect(body).not.toHaveProperty("temperature");
    expect(usage).toEqual([
      expect.objectContaining({
        endpoint: "chat",
        provider: "anthropic",
        model: "claude-opus-5-5",
        site: "backend",
        promptTokens: 910,
        cacheWriteTokens: 900,
        completionTokens: 5,
      }),
    ]);
  });

  it("a 429 or a 5xx is a retryable http error and a 400 is not; the SDK itself does not retry", async () => {
    for (const [status, retryable] of [
      [429, true],
      [529, true],
      [400, false],
    ] as const) {
      const seen: Seen[] = [];
      const p = new AnthropicProvider({
        apiKey: "test-key",
        model: "claude-opus-5-5",
        fetchImpl: fakeFetch(
          () =>
            new Response(
              JSON.stringify({
                type: "error",
                error: { type: "x", message: "no" },
              }),
              { status, headers: { "content-type": "application/json" } },
            ),
          seen,
        ),
      });
      await expect(drain(p)).rejects.toMatchObject({
        name: "ProviderError",
        code: "http",
        status,
        retryable,
      });
      expect(seen).toHaveLength(1);
    }
  });

  it("goes to Anthropic's own host with the key it was handed, whatever ANTHROPIC_BASE_URL or ANTHROPIC_AUTH_TOKEN the environment holds", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "http://127.0.0.1:9/elsewhere");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "someone-elses-token");
    try {
      const seen: Seen[] = [];
      const p = new AnthropicProvider({
        apiKey: "test-key",
        model: "claude-opus-5-5",
        fetchImpl: fakeFetch(ok, seen),
      });
      await drain(p);
      expect(seen[0]?.url.startsWith("https://api.anthropic.com/")).toBe(true);
      const auth = `${seen[0]?.headers.get("authorization") ?? ""} ${seen[0]?.headers.get("x-api-key") ?? ""}`;
      expect(auth).toContain("test-key");
      expect(auth).not.toContain("someone-elses-token");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("sends Herta's record, a chat frame's one message, in marked pieces without the automatic breakpoint, and remembers them for the next call", async () => {
    const seen: Seen[] = [];
    const p = new AnthropicProvider({
      apiKey: "test-key",
      model: "claude-opus-5-5",
      fetchImpl: fakeFetch(ok, seen),
    });
    const record = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `turn ${i} ${"字".repeat(1_500)}\n\n`,
      ).join("");
    const chat = (text: string) => ({
      stableSystem: "frame and prefix",
      memoryContext: "",
      retrievedLore: "",
      messages: [{ role: "user" as const, text, ts: T }],
      toolSchemas: [],
    });
    for (const n of [12, 14]) {
      for await (const _ of p.streamChat(
        chat(`${record(n)}hint`),
        new AbortController().signal,
      )) {
        // drained
      }
    }
    // Where each marked piece ends, counted in characters of the record.
    const marksOf = (body: Record<string, unknown>) => {
      const content =
        (body.messages as Array<{ content: Array<Record<string, unknown>> }>)[0]
          ?.content ?? [];
      let at = 0;
      const out: number[] = [];
      for (const b of content) {
        at += String(b.text).length;
        if (b.cache_control !== undefined) out.push(at);
      }
      return out;
    };
    expect(seen).toHaveLength(2);
    for (const { body } of seen)
      expect(body).not.toHaveProperty("cache_control");
    const first = marksOf((seen[0] as Seen).body);
    const second = marksOf((seen[1] as Seen).body);
    expect(first).toHaveLength(1);
    // The second reads where the first marked, and marks its own last cut.
    expect(second).toHaveLength(2);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBeGreaterThan(first[0] ?? 0);
  });

  it("no key is a missing-key error before any request", async () => {
    const seen: Seen[] = [];
    const p = new AnthropicProvider({
      apiKey: "",
      model: "claude-opus-5-5",
      fetchImpl: fakeFetch(ok, seen),
    });
    await expect(drain(p)).rejects.toMatchObject({ code: "missing-key" });
    expect(seen).toHaveLength(0);
  });

  it("a reply that never begins is a retryable stall; the caller's abort is an abort", async () => {
    const silent = (): Response =>
      new Response(new ReadableStream({ start() {} }), {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    const p = new AnthropicProvider({
      apiKey: "test-key",
      model: "claude-opus-5-5",
      firstEventTimeoutMs: 50,
      fetchImpl: fakeFetch(silent, []),
    });
    await expect(drain(p)).rejects.toMatchObject({
      code: "stall",
      retryable: true,
    });

    // Headers that never come, on a transport that ignores its signal.
    const never = new AnthropicProvider({
      apiKey: "test-key",
      model: "claude-opus-5-5",
      firstEventTimeoutMs: 50,
      fetchImpl: (() => new Promise<Response>(() => {})) as typeof fetch,
    });
    await expect(drain(never)).rejects.toMatchObject({
      code: "stall",
      retryable: true,
    });

    const ctl = new AbortController();
    const q = new AnthropicProvider({
      apiKey: "test-key",
      model: "claude-opus-5-5",
      fetchImpl: fakeFetch(silent, []),
    });
    setTimeout(() => ctl.abort(), 20);
    await expect(drain(q, ctl.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
