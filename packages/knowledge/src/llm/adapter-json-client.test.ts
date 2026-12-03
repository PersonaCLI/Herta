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
