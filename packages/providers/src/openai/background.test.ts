import type { BackendPromptFrame, ProviderEvent } from "@herta/core";
import { afterEach, describe, expect, it } from "vitest";
import { ProviderError } from "../errors.js";
import { type ProviderUsage, setProviderUsageSink } from "../usage.js";
import { runBackgroundResponse } from "./background.js";
import { OpenAIProvider } from "./provider.js";

const MODEL = "gpt-6.2-sol";

const frame: BackendPromptFrame = {
  backendSystem: "Reply with JSON.",
  scopedMemory: "",
  toolSchemas: [],
  messages: [{ role: "user", text: "go", ts: "2026-12-03T00:00:00.000Z" }],
};

const usage = {
  input_tokens: 500,
  input_tokens_details: { cached_tokens: 0 },
  output_tokens: 20,
};

const finished = (over: Record<string, unknown> = {}) => ({
  id: "resp_1",
  status: "completed",
  service_tier: "default",
  output: [
    {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: '{"ok":true}' }],
    },
  ],
  usage,
  ...over,
});

/** A fake OpenAI: the create answers `queued`, then each poll answers the
 *  next of `polls` (an Error throws, as a dropped connection does). */
function fakeOpenAI(polls: (Record<string, unknown> | Error | number)[]) {
  const seen: { method: string; url: string; body?: unknown }[] = [];
  let i = 0;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    seen.push({
      method,
      url: String(url),
      ...(init?.body !== undefined
        ? { body: JSON.parse(String(init.body)) }
        : {}),
    });
    if (method === "POST" && String(url).endsWith("/v1/responses")) {
      return Response.json({
        id: "resp_1",
        status: "queued",
        service_tier: "default",
      });
    }
    if (method === "POST") return Response.json({});
    const next = polls[Math.min(i, polls.length - 1)];
    i += 1;
    if (next instanceof Error) throw next;
    if (typeof next === "number") return new Response("no", { status: next });
    return Response.json(next);
  }) as typeof fetch;
  return { fetchImpl, seen };
}

afterEach(() => setProviderUsageSink(undefined));

describe("GPT's background mode for the dream pass (ADR 0088 amendment items 30, 32, 34)", () => {
  it("creates the call in background mode with the 8h window, polls it to the end, and reads it as the stream reader reads a finished response", async () => {
    const { fetchImpl, seen } = fakeOpenAI([
      { id: "resp_1", status: "in_progress" },
      new Error("socket hang up"),
      finished(),
    ]);
    const lines: ProviderUsage[] = [];
    setProviderUsageSink((u) => lines.push(u));
    const p = new OpenAIProvider({
      apiKey: "k",
      model: MODEL,
      effort: "max",
      fetchImpl,
      site: "dream",
      background: { window: "8h", pollMs: 1 },
    });
    const out: ProviderEvent[] = [];
    for await (const ev of p.streamChat(frame, new AbortController().signal)) {
      out.push(ev);
    }
    expect(out.filter((e) => e.type === "text-delta")).toEqual([
      { type: "text-delta", text: '{"ok":true}' },
    ]);
    expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
    expect(seen[0]?.body).toMatchObject({
      model: MODEL,
      background: true,
      background_options: { completion_window: "8h" },
      service_tier: "default",
      store: false,
      stream: false,
      reasoning: { effort: "max" },
    });
    // Three polls, the dropped one among them.
    expect(seen.filter((s) => s.method === "GET")).toHaveLength(3);
    expect(lines[0]).toMatchObject({
      provider: "openai",
      site: "dream",
      tier: "background 8h",
      promptTokens: 500,
      completionTokens: 20,
    });
  });

  it("a refusal in the finished response is a refusal; a content-filter cut too", async () => {
    for (const over of [
      {
        output: [
          {
            type: "message",
            content: [{ type: "refusal", refusal: "I can't help with that." }],
          },
        ],
      },
      {
        status: "incomplete",
        incomplete_details: { reason: "content_filter" },
      },
    ]) {
      const { fetchImpl } = fakeOpenAI([finished(over)]);
      const p = new OpenAIProvider({
        apiKey: "k",
        model: MODEL,
        fetchImpl,
        background: { window: "8h", pollMs: 1 },
      });
      await expect(async () => {
        for await (const _ of p.streamChat(
          frame,
          new AbortController().signal,
        )) {
          // drain
        }
      }).rejects.toMatchObject({ code: "refusal" });
    }
  });

  it("a poll answered 401 or 403 ends the call at once", async () => {
    const { fetchImpl } = fakeOpenAI([403]);
    await expect(
      runBackgroundResponse(
        {
          baseUrl: "https://api.openai.com",
          apiKey: "k",
          window: "8h",
          maxRetries: 0,
          headersTimeoutMs: 1000,
          fetchImpl,
          pollMs: 1,
        },
        { model: MODEL },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "http", status: 403 });
  });

  it("a window that passes with the call still open ends it as a stall", async () => {
    const { fetchImpl } = fakeOpenAI([{ id: "resp_1", status: "queued" }]);
    let t = 0;
    await expect(
      runBackgroundResponse(
        {
          baseUrl: "https://api.openai.com",
          apiKey: "k",
          window: "2h",
          maxRetries: 0,
          headersTimeoutMs: 1000,
          fetchImpl,
          pollMs: 1,
          now: () => {
            t += 3_600_000;
            return t;
          },
        },
        { model: MODEL },
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it("an abort sends a cancel for the call it leaves behind", async () => {
    const { fetchImpl, seen } = fakeOpenAI([
      { id: "resp_1", status: "queued" },
    ]);
    const ac = new AbortController();
    const run = runBackgroundResponse(
      {
        baseUrl: "https://api.openai.com",
        apiKey: "k",
        window: "8h",
        maxRetries: 0,
        headersTimeoutMs: 1000,
        fetchImpl,
        pollMs: 5,
      },
      { model: MODEL },
      ac.signal,
    );
    await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    await expect(run).rejects.toThrow();
    expect(
      seen.some((s) => s.method === "POST" && s.url.endsWith("/cancel")),
    ).toBe(true);
  });
});
