import type {
  ActorPromptFrame,
  ProviderAdapter,
  ProviderEvent,
  ProviderPromptFrame,
} from "@herta/core";
import { describe, expect, it } from "vitest";
import { AdapterJsonClient, unwrapJsonReply } from "./adapter-json-client.js";

/** An adapter that answers every request with `reply` (or throws it). */
function adapter(
  reply: string | Error,
): ProviderAdapter & { frames: ActorPromptFrame[] } {
  const frames: ActorPromptFrame[] = [];
  return {
    frames,
    streamChat(frame: ProviderPromptFrame): AsyncIterable<ProviderEvent> {
      frames.push(frame as ActorPromptFrame);
      return (async function* () {
        if (reply instanceof Error) throw reply;
        yield { type: "reasoning-delta", text: "…" } as const;
        yield { type: "text-delta", text: reply } as const;
        yield { type: "finish", reason: "stop" } as const;
      })();
    },
  };
}

const ask = {
  systemPrompt: "Reply with JSON.",
  userPayload: '{"episode":"…"}',
  model: "deepseek-v4-pro",
};

describe("the dream pass on GPT or Gemini (ADR 0088 amendment items 24, 27, 28)", () => {
  it("sends the system text and the payload as one chat request, and hands back the reply's JSON", async () => {
    const a = adapter('{"worthy":true}');
    const client = new AdapterJsonClient({
      model: "gpt-6.2-sol",
      keys: {},
      adapterFor: () => a,
    });
    const r = await client.chatJson({ ...ask, reasoningEffort: "high" });
    expect(r).toEqual({ rawJsonText: '{"worthy":true}', model: "gpt-6.2-sol" });
    expect(a.frames[0]?.stableSystem).toBe("Reply with JSON.");
    expect(a.frames[0]?.messages).toEqual([
      expect.objectContaining({ role: "user", text: '{"episode":"…"}' }),
    ]);
  });

  it("one adapter per effort: the page at max, the gates at high", async () => {
    const asked: string[] = [];
    const client = new AdapterJsonClient({
      model: "gemini-4-hydrogen",
      keys: {},
      adapterFor: (effort) => {
        asked.push(effort);
        return adapter("{}");
      },
    });
    await client.chatJson({ ...ask, reasoningEffort: "max" });
    await client.chatJson({ ...ask, reasoningEffort: "high" });
    await client.chatJson({ ...ask, reasoningEffort: "high" });
    await client.chatJson(ask);
    expect(asked).toEqual(["max", "high"]);
  });

  it("unwraps one fence around the whole reply — Hydrogen fenced 8 of 28 gate replies in the dream lab", async () => {
    const client = new AdapterJsonClient({
      model: "gemini-4-hydrogen",
      keys: {},
      adapterFor: () => adapter('```json\n{"voice":0.9}\n```'),
    });
    const r = await client.chatJson(ask);
    expect(JSON.parse(r.rawJsonText)).toEqual({ voice: 0.9 });
  });

  it("a refusal or a suspension stops the client: the call throws, every later one too, and `stopped` says why", async () => {
    const refusal = Object.assign(new Error("declined"), { code: "refusal" });
    const a = adapter(refusal);
    const client = new AdapterJsonClient({
      model: "gpt-6.2-astra",
      keys: {},
      adapterFor: () => a,
    });
    await expect(client.chatJson(ask)).rejects.toBe(refusal);
    expect(client.stopped).toEqual({ provider: "openai", failure: "refusal" });
    await expect(client.chatJson(ask)).rejects.toThrow(/declined a request/);
    expect(a.frames).toHaveLength(1);

    const suspended = Object.assign(
      new Error("403 model_access_suspended for this organization"),
      { status: 403 },
    );
    const g = new AdapterJsonClient({
      model: "gemini-4-neon",
      keys: {},
      adapterFor: () => adapter(suspended),
    });
    await expect(g.chatJson(ask)).rejects.toBe(suspended);
    expect(g.stopped).toEqual({ provider: "gemini", failure: "suspended" });
  });

  it("any other failure throws and does not stop the client", async () => {
    const client = new AdapterJsonClient({
      model: "gpt-6.2-sol",
      keys: {},
      adapterFor: () => adapter(new Error("network down")),
    });
    await expect(client.chatJson(ask)).rejects.toThrow("network down");
    expect(client.stopped).toBeNull();
  });
});

describe("unwrapJsonReply", () => {
  it("takes the inside of one fence around the whole reply, and leaves anything else as it came", () => {
    expect(unwrapJsonReply('{"a":1}')).toBe('{"a":1}');
    expect(unwrapJsonReply('  ```json\n{"a":1}\n```  ')).toBe('{"a":1}');
    expect(unwrapJsonReply('```\n{"a":1}\n```')).toBe('{"a":1}');
    expect(unwrapJsonReply('Here: ```json\n{"a":1}\n```')).toBe(
      'Here: ```json\n{"a":1}\n```',
    );
    expect(unwrapJsonReply("")).toBe("");
  });
});

describe("dream for less (ADR 0088 amendment item 30)", () => {
  /** A fake network that records each request body and answers a finished
   *  reply in the shape each provider sends. */
  function net() {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (init?.body !== undefined) {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }
      if (u.includes("generativelanguage")) {
        const sse = [
          {
            event_type: "step.delta",
            index: 0,
            delta: { type: "text", text: "{}" },
          },
          {
            event_type: "interaction.completed",
            interaction: { status: "completed" },
          },
        ]
          .map((e) => `event: ${e.event_type}\ndata: ${JSON.stringify(e)}\n\n`)
          .join("");
        return new Response(sse, {
          headers: { "content-type": "text/event-stream" },
        });
      }
      if (
        init?.method === "POST" &&
        (init.body as string).includes('"background"')
      ) {
        return Response.json({ id: "r1", status: "queued" });
      }
      if (init?.method !== "POST") {
        return Response.json({
          id: "r1",
          status: "completed",
          output: [
            { type: "message", content: [{ type: "output_text", text: "{}" }] },
          ],
        });
      }
      const sse = [
        { type: "response.output_text.delta", delta: "{}" },
        { type: "response.completed", response: { output: [] } },
      ]
        .map((e) => `data: ${JSON.stringify(e)}\n\n`)
        .join("");
      return new Response(sse, {
        headers: { "content-type": "text/event-stream" },
      });
    }) as typeof fetch;
    return { bodies, fetchImpl };
  }

  it("on GPT, background mode with the 2h window; on Gemini, the flex tier; neither when off", async () => {
    for (const [model, cheaper, expected] of [
      [
        "gpt-6.2-sol",
        true,
        { background: true, background_options: { completion_window: "2h" } },
      ],
      ["gemini-4-neon", true, { service_tier: "flex" }],
    ] as const) {
      const { bodies, fetchImpl } = net();
      // GPT's background call polls every 15 s: the test stops it once the
      // create has gone out, which is all it checks.
      const ac = new AbortController();
      const client = new AdapterJsonClient({
        model,
        keys: { openai: "k", gemini: "k" },
        cheaper,
        fetchImpl,
        signal: ac.signal,
      });
      const call = client.chatJson({ ...ask, reasoningEffort: "high" });
      for (let i = 0; i < 100 && bodies.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 5));
      }
      ac.abort();
      await call.catch(() => undefined);
      expect(bodies[0], model).toMatchObject(expected);
    }
    for (const model of ["gpt-6.2-sol", "gemini-4-neon"]) {
      const { bodies, fetchImpl } = net();
      const client = new AdapterJsonClient({
        model,
        keys: { openai: "k", gemini: "k" },
        fetchImpl,
      });
      await client.chatJson(ask);
      expect(JSON.stringify(bodies[0]), model).not.toMatch(
        /background|service_tier/,
      );
    }
  });
});
