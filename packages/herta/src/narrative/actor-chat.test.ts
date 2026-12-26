import {
  type ActorPromptFrame,
  type AgentEvent,
  type CodingAgentRuntime,
  type CompletionEvent,
  type CompletionProviderAdapter,
  type CompletionRequest,
  InMemoryEventBus,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderPromptFrame,
} from "@herta/core";
import { describe, expect, it, vi } from "vitest";
import {
  type ChatForm,
  chatAttachment,
  chatCompletion,
  chatRequestOf,
  loadChatHints,
  loadChatMetaThinkCorpus,
  THOUGHT_MENTIONS,
  withoutThoughts,
} from "./actor-chat.js";
import { defaultActorHintsFor, loadActorHints } from "./actor-hints.js";
import { joinStaticPrefix } from "./actor-prompt.js";
import { runActorCompletionTurn } from "./actor-turn.js";
import { type AttachedMetaThink, MOOD_STATES } from "./meta-think.js";
import { promptAssetsFor } from "./prompt-assets.js";
import { buildStaticHertaPrefix } from "./static-prefix.js";

/** A chat provider that answers each call with the next scripted reply,
 *  cut into small chunks, and keeps what it was asked. */
function chatProvider(replies: readonly (string | Error)[]): {
  provider: ProviderAdapter;
  frames: ActorPromptFrame[];
} {
  const frames: ActorPromptFrame[] = [];
  let i = 0;
  const provider: ProviderAdapter = {
    provider: "openai",
    async *streamChat(
      frame: ProviderPromptFrame,
      signal: AbortSignal,
    ): AsyncGenerator<ProviderEvent> {
      frames.push(frame as ActorPromptFrame);
      const reply = replies[i] ?? "";
      i += 1;
      if (reply instanceof Error) throw reply;
      for (let k = 0; k < reply.length; k += 3) {
        if (signal.aborted) throw new Error("aborted");
        await Promise.resolve();
        yield { type: "text-delta", text: reply.slice(k, k + 3) };
      }
      yield { type: "finish", reason: "stop" };
    },
  };
  return { provider, frames };
}

async function collect(
  stream: AsyncIterable<CompletionEvent>,
): Promise<{ text: string; finish: string | undefined }> {
  let text = "";
  let finish: string | undefined;
  for await (const ev of stream) {
    if (ev.type === "text-delta") text += ev.text;
    else {
      finish = ev.reason;
      break;
    }
  }
  return { text, finish };
}

const FRAMES = { thought: "FRAME-ONE-REPLY", speech: "FRAME-SPEECH" };
const PREFIX = "PREFIX-TEXT";
const STOPS = ["（/我 说）", "（/我 想）", "（开拓者 说）"];
const ask = (block: "想" | "说") =>
  `${PREFIX}\n\n（开拓者 说）\n你好\n（/开拓者 说）\n\n〔必须以（我 说）开始〕\n（我 ${block}）\n`;
const signal = new AbortController().signal;

describe("a completion prompt as a chat request (ADR 0088 §11)", () => {
  it("the prefix goes behind the frame; the rest, less the open tag, is the message", () => {
    const r = chatRequestOf(ask("想"), PREFIX, FRAMES);
    expect(r.block).toBe("thought");
    expect(r.system).toBe(`FRAME-ONE-REPLY\n\n${PREFIX}`);
    expect(r.user).toBe(
      "（开拓者 说）\n你好\n（/开拓者 说）\n\n〔必须以（我 说）开始〕",
    );
    // A hint that names the speech tag does not make it a speech prompt.
    expect(chatRequestOf(ask("说"), PREFIX, FRAMES).block).toBe("speech");
    expect(chatRequestOf(ask("说"), PREFIX, FRAMES).system).toMatch(
      /^FRAME-SPEECH/,
    );
  });
});

describe("chatCompletion — one reply holds her thought and her speech", () => {
  it("the thought call returns the thought; the speech call takes the rest without a second request", async () => {
    const { provider, frames } = chatProvider([
      "（我 想）\n他打招呼，随手回。\n（/我 想）\n\n（我 说）\n嗯，你好。\n（/我 说）",
    ]);
    const c = chatCompletion({
      provider,
      form: "one-reply",
      frames: FRAMES,
      prefix: PREFIX,
    });
    const thought = await collect(
      c.streamCompletion(
        { model: "m", prompt: ask("想"), stop: STOPS },
        signal,
      ),
    );
    expect(thought.text.trim()).toBe("他打招呼，随手回。");
    const speech = await collect(
      c.streamCompletion(
        { model: "m", prompt: ask("说"), stop: STOPS },
        signal,
      ),
    );
    expect(speech.text.trim()).toBe("嗯，你好。");
    expect(speech.finish).toBe("stop");
    expect(frames).toHaveLength(1);
  });

  it("a reply with no thought is all speech; one with no speech is all thought", async () => {
    const a = chatProvider(["（我 说）\n直接说。\n（/我 说）"]);
    const ca = chatCompletion({
      provider: a.provider,
      form: "one-reply",
      frames: FRAMES,
      prefix: PREFIX,
    });
    expect(
      (
        await collect(
          ca.streamCompletion(
            { model: "m", prompt: ask("想"), stop: STOPS },
            signal,
          ),
        )
      ).text,
    ).toBe("");
    expect(
      (
        await collect(
          ca.streamCompletion(
            { model: "m", prompt: ask("说"), stop: STOPS },
            signal,
          ),
        )
      ).text.trim(),
    ).toBe("直接说。");
    expect(a.frames).toHaveLength(1);

    const b = chatProvider([
      "（我 想）\n只想了。\n（/我 想）",
      "（我 说）\n再说。\n（/我 说）",
    ]);
    const cb = chatCompletion({
      provider: b.provider,
      form: "one-reply",
      frames: FRAMES,
      prefix: PREFIX,
    });
    expect(
      (
        await collect(
          cb.streamCompletion(
            { model: "m", prompt: ask("想"), stop: STOPS },
            signal,
          ),
        )
      ).text.trim(),
    ).toBe("只想了。");
    // The reply's speech was empty: the speech call says so, and the turn
    // asks once more (§15) — the adapter does not ask behind its back.
    expect(
      (
        await collect(
          cb.streamCompletion(
            { model: "m", prompt: ask("说"), stop: STOPS },
            signal,
          ),
        )
      ).text,
    ).toBe("");
    expect(b.frames).toHaveLength(1);
    // The next speech call is a request of its own, for her speech alone.
    expect(
      (
        await collect(
          cb.streamCompletion(
            { model: "m", prompt: ask("说"), stop: STOPS },
            signal,
          ),
        )
      ).text.trim(),
    ).toBe("再说。");
    expect(b.frames[1]?.stableSystem).toMatch(/^FRAME-SPEECH/);
  });

  it("a speech ends at the first stop, as a completion's would", async () => {
    const { provider } = chatProvider([
      "（我 说）\n\n行。\n（/我 说）\n（开拓者 说）\n替他说的\n（/开拓者 说）",
    ]);
    const c = chatCompletion({
      provider,
      form: "one-reply",
      frames: FRAMES,
      prefix: PREFIX,
    });
    const r = await collect(
      c.streamCompletion(
        { model: "m", prompt: ask("说"), stop: [...STOPS, "\n\n"] },
        signal,
      ),
    );
    expect(r.text.trim()).toBe("行。");
  });

  it("finds the stop wherever the chunks of a long reply fall", async () => {
    const said = "一句话（括号里的）。\n".repeat(6);
    for (let lead = 0; lead < 12; lead += 1) {
      const text = `${"啊".repeat(lead + 1)}${said}好`;
      const { provider } = chatProvider([
        `（我 说）\n${text}（/我 说）\n多余的`,
      ]);
      const chat = chatCompletion({
        provider,
        form: "speech-only",
        frames: { thought: "T", speech: "S" },
        prefix: "",
      });
      const got = await collect(
        chat.streamCompletion(
          {
            model: "m",
            prompt: "（开拓者 说）\n嗨\n（/开拓者 说）\n（我 说）\n",
            stop: ["（/我 说）", "（开拓者 说）", "\n### "],
          },
          new AbortController().signal,
        ),
      );
      expect(got).toEqual({ text, finish: "stop" });
    }
  });

  it("a speech cut at its stop still reads the reply to its end, where the token counts come", async () => {
    let reachedEnd = false;
    const provider: ProviderAdapter = {
      async *streamChat(): AsyncGenerator<ProviderEvent> {
        yield { type: "text-delta", text: "（我 说）\n好。\n（/我 说）" };
        await Promise.resolve();
        yield { type: "text-delta", text: "\n" };
        // Where an adapter states the call's token counts: just before its
        // finish (`anthropic/stream.ts`).
        reachedEnd = true;
        yield { type: "finish", reason: "stop" };
      },
    };
    const c = chatCompletion({
      provider,
      form: "speech-only",
      frames: FRAMES,
      prefix: PREFIX,
    });
    const r = await collect(
      c.streamCompletion(
        { model: "m", prompt: ask("说"), stop: STOPS },
        signal,
      ),
    );
    expect(r.text.trim()).toBe("好。");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reachedEnd).toBe(true);
  });

  it("a refusal is the call's error, never her line", async () => {
    const refusal = Object.assign(new Error("the model declined"), {
      code: "refusal",
    });
    const { provider } = chatProvider([refusal]);
    const c = chatCompletion({
      provider,
      form: "speech-only",
      frames: FRAMES,
      prefix: PREFIX,
    });
    await expect(
      collect(
        c.streamCompletion(
          { model: "m", prompt: ask("说"), stop: STOPS },
          signal,
        ),
      ),
    ).rejects.toThrow(/declined/);
  });
});

describe("chatCompletion — her speech alone (Claude, ADR 0088 §12)", () => {
  it("a thought is never asked for, and a thought the model writes anyway is not shown as speech", async () => {
    const { provider, frames } = chatProvider([
      "（我 想）\n不该写的。\n（/我 想）\n（我 说）\n说的。\n（/我 说）",
    ]);
    const c = chatCompletion({
      provider,
      form: "speech-only",
      frames: FRAMES,
      prefix: PREFIX,
    });
    const thought = await collect(
      c.streamCompletion(
        { model: "m", prompt: ask("想"), stop: STOPS },
        signal,
      ),
    );
    expect(thought.text).toBe("");
    expect(frames).toHaveLength(0);
    const speech = await collect(
      c.streamCompletion(
        { model: "m", prompt: ask("说"), stop: STOPS },
        signal,
      ),
    );
    expect(speech.text.trim()).toBe("说的。");
    expect(frames[0]?.stableSystem).toMatch(/^FRAME-SPEECH/);
  });
});

describe("the mood notes on a chat model (ADR 0088 §14)", () => {
  const attached: AttachedMetaThink = {
    state: "默认",
    beforeThinkIndex: 4,
    beforeSpeakIndex: 2,
    preThinkText: "想的旁注",
    preSpeakText: "说的旁注",
  };
  it("one reply reads both notes before his message; her speech alone only the speaking one", () => {
    expect(chatAttachment(attached, "one-reply")).toMatchObject({
      beforeThinkIndex: 4,
      beforeSpeakIndex: 4,
      preThinkText: "想的旁注\n\n说的旁注",
      preSpeakText: "",
    });
    const speech = chatAttachment(attached, "speech-only");
    expect(speech).toMatchObject({
      beforeSpeakIndex: 4,
      preSpeakText: "说的旁注",
    });
    expect(JSON.stringify(speech)).not.toContain("想的旁注");
  });

  it("the zh chat notes are the rewritten set, and every mood has both; en has none yet", () => {
    const zh = loadChatMetaThinkCorpus("zh");
    expect(zh.preSpeak.倾听版).not.toContain("我在听。");
    for (const state of Object.keys(zh.preThink)) {
      expect(
        zh.preThink[state as keyof typeof zh.preThink].length,
        state,
      ).toBeGreaterThan(0);
    }
    const en = loadChatMetaThinkCorpus("en");
    expect(Object.values(en.preSpeak).every((t) => t === "")).toBe(true);
  });

  it("both frames say the product names no model, in both languages", () => {
    for (const lang of ["zh", "en"] as const) {
      const h = loadChatHints(lang);
      for (const frame of [h.oneReplyFrame, h.speechFrame]) {
        expect(frame).toMatch(/哪家公司的哪个模型|which company's model/);
      }
      // The speech form's text asks for no thought.
      expect(`${h.speechFrame}${h.speechFormat}`).not.toContain("（我 想）");
    }
  });
});

describe("a turn on a chat model (ADR 0088 §11, §12)", () => {
  function deps(provider: ProviderAdapter, form: ChatForm) {
    const unused: CompletionProviderAdapter = {
      streamCompletion: () => {
        throw new Error("the completion endpoint must not be called");
      },
    };
    return {
      provider: unused,
      model: "gpt-6.2-sol",
      chat: { provider, form, hints: loadChatHints("zh") },
      staticPrefix: { bio: "BIO", env: "ENV", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
      intentState: "默认" as const,
      lang: "zh" as const,
    };
  }

  it("one reply: one request, her thought and her speech in the record", async () => {
    const { provider, frames } = chatProvider([
      "（我 想）\n他在打招呼。\n（/我 想）\n\n（我 说）\n嗯。说正事。\n（/我 说）",
    ]);
    const out = await runActorCompletionTurn(
      { record: [] },
      "你好",
      deps(provider, "one-reply"),
    );
    const herta = out.record.filter((b) => b.kind === "herta");
    expect(
      herta.map((b) => [
        b.kind === "herta" ? b.surface : "",
        b.kind === "herta" ? b.text : "",
      ]),
    ).toEqual([
      ["thought", "他在打招呼。"],
      ["speech", "嗯。说正事。"],
    ]);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.stableSystem).toContain("BIO");
    expect(frames[0]?.messages[0]).toMatchObject({ role: "user" });
  });

  it("her speech alone: no thought is asked for or written", async () => {
    const { provider, frames } = chatProvider(["（我 说）\n嗯。\n（/我 说）"]);
    const out = await runActorCompletionTurn(
      { record: [] },
      "你好",
      deps(provider, "speech-only"),
    );
    expect(
      out.record.filter((b) => b.kind === "herta" && b.surface === "thought"),
    ).toHaveLength(0);
    expect(out.record.at(-1)).toMatchObject({
      kind: "herta",
      surface: "speech",
      text: "嗯。",
    });
    expect(frames).toHaveLength(1);
    const sent = `${frames[0]?.stableSystem}${JSON.stringify(frames[0]?.messages)}`;
    expect(sent.slice(sent.indexOf("BIO"))).not.toContain("（我 想）");
  });

  it("one reply with no speech in it is asked for once more, with the retry hint", async () => {
    const { provider, frames } = chatProvider([
      "（我 想）\n想完了。\n（/我 想）",
      "（我 说）\n补上。\n（/我 说）",
    ]);
    const out = await runActorCompletionTurn(
      { record: [] },
      "你好",
      deps(provider, "one-reply"),
    );
    expect(frames).toHaveLength(2);
    expect(JSON.stringify(frames[1]?.messages)).toContain(
      defaultActorHintsFor("zh").speechRetry[0].slice(1, 12),
    );
    expect(out.record.at(-1)).toMatchObject({
      surface: "speech",
      text: "补上。",
    });
  });

  it("an empty speech is asked for once more, then her `……`", async () => {
    const { provider, frames } = chatProvider([
      "（我 说）\n（/我 说）",
      "（我 说）\n（/我 说）",
    ]);
    const out = await runActorCompletionTurn(
      { record: [] },
      "你好",
      deps(provider, "speech-only"),
    );
    expect(frames).toHaveLength(2);
    expect(out.record.at(-1)).toMatchObject({ surface: "speech", text: "……" });
  });

  it.each([
    "one-reply",
    "speech-only",
  ] as const)("%s: the token counts that come after her last word still arrive once the turn is over", async (form) => {
    let counted = false;
    const provider: ProviderAdapter = {
      async *streamChat(_frame, signal): AsyncGenerator<ProviderEvent> {
        yield { type: "text-delta", text: "（我 说）\n嗯。\n（/我 说）" };
        // The rest is still on the network when the turn ends.
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (signal.aborted) throw new Error("aborted");
        counted = true;
        yield { type: "finish", reason: "stop" };
      },
    };
    await runActorCompletionTurn({ record: [] }, "你好", deps(provider, form));
    expect(counted).toBe(false);
    await vi.waitFor(() => expect(counted).toBe(true));
  });

  it("a reply that runs on after its turn is cut", async () => {
    vi.useFakeTimers();
    try {
      let cut = false;
      const provider: ProviderAdapter = {
        async *streamChat(_frame, signal): AsyncGenerator<ProviderEvent> {
          yield { type: "text-delta", text: "（我 说）\n嗯。\n（/我 说）" };
          await new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          cut = true;
          throw new Error("aborted");
        },
      };
      await runActorCompletionTurn(
        { record: [] },
        "你好",
        deps(provider, "speech-only"),
      );
      await vi.advanceTimersByTimeAsync(9_000);
      expect(cut).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(cut).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a refusal ends the turn with the provider's error, and no speech", async () => {
    const refusal = Object.assign(
      new Error("the model declined this request"),
      { code: "refusal" },
    );
    const { provider } = chatProvider([refusal]);
    await expect(
      runActorCompletionTurn(
        { record: [] },
        "你好",
        deps(provider, "speech-only"),
      ),
    ).rejects.toThrow(/declined/);
  });
});

// The frame was right and the turn's own thoughts were left out, and the
// static prefix still showed Claude over a hundred of them (2026-12-16): the
// test for it ran on a prefix with none.
describe("nothing Claude is sent shows or names her thought (ADR 0088 §12)", () => {
  const shippedPrefix = (lang: "zh" | "en") => {
    const seeds = promptAssetsFor(lang).feianSeeds;
    return buildStaticHertaPrefix({
      lang,
      workspaceRoot: "/r",
      readNarrativeDir: async () => Object.keys(seeds),
      readFile: async (path) =>
        Object.entries(seeds).find(([name]) => path.endsWith(name))?.[1] ?? "",
    });
  };
  const count = (text: string, part: string) => text.split(part).length - 1;

  it.each([
    "zh",
    "en",
  ] as const)("%s: the shipped prefix keeps every line but her thoughts", async (lang) => {
    const shipped = joinStaticPrefix(await shippedPrefix(lang));
    const sent = withoutThoughts(shipped);
    expect(count(shipped, "（/我 想）")).toBeGreaterThan(100);
    expect(sent).not.toContain("我 想");
    for (const tag of ["（/我 说）", "（/开拓者 说）", "### 废案"]) {
      expect(count(sent, tag)).toBe(count(shipped, tag));
    }
    // No gap where one stood: her line follows his directly.
    expect(sent).not.toMatch(/\n{3}（我 说）/);
  });

  it("each sentence about her thought is one the shipped texts still hold", () => {
    const shipped = (["zh", "en"] as const)
      .flatMap((lang) => [
        promptAssetsFor(lang).envSet,
        ...Object.values(loadChatMetaThinkCorpus(lang).preSpeak),
      ])
      .join("\n");
    for (const [said] of THOUGHT_MENTIONS) expect(shipped).toContain(said);
  });

  it.each([
    "zh",
    "en",
  ] as const)("%s: whole turns, in every mood and through the retry, in a conversation begun on DeepSeek", async (lang) => {
    const staticPrefix = await shippedPrefix(lang);
    const notes = loadChatMetaThinkCorpus(lang);
    for (const state of MOOD_STATES) {
      // A placeholder line, which is asked for again, then a reply.
      const { provider, frames } = chatProvider([
        "（我 说）\n{这里该说什么}\n（/我 说）",
        "（我 说）\nOK.\n（/我 说）",
      ]);
      await runActorCompletionTurn(
        {
          record: [
            { kind: "user", text: "hi" },
            { kind: "herta", surface: "thought", text: "OLD-THOUGHT" },
            {
              kind: "herta",
              surface: "speech",
              text: "Mm.",
              selfCorrection: "OLD-NOTE",
            },
          ],
        },
        "hello",
        {
          provider: {
            streamCompletion: () => {
              throw new Error("the completion endpoint must not be called");
            },
          },
          model: "claude-opus-5-5",
          chat: { provider, form: "speech-only", hints: loadChatHints(lang) },
          hints: loadActorHints(lang),
          staticPrefix,
          bus: new InMemoryEventBus<AgentEvent>(),
          runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
          intentState: state,
          attachedMetaThink: {
            state,
            beforeThinkIndex: 3,
            beforeSpeakIndex: 3,
            preThinkText: notes.preThink[state],
            preSpeakText: notes.preSpeak[state],
          },
          lang,
        },
      );
      expect(frames).toHaveLength(2);
      const systems = new Set(frames.map((f) => f.stableSystem));
      // The cached text is the same on every call of the turn.
      expect(systems.size).toBe(1);
      for (const f of frames) {
        const sent =
          f.stableSystem +
          f.messages.map((m) => (m.role === "user" ? m.text : "")).join("");
        expect(sent).not.toContain("我 想");
        expect(sent).not.toContain("OLD-THOUGHT");
        expect(sent).not.toContain("OLD-NOTE");
        for (const [said] of THOUGHT_MENTIONS) {
          expect(sent).not.toContain(said);
        }
      }
    }
  });

  it("on GPT and Gemini a rewritten line keeps its note", async () => {
    const { provider, frames } = chatProvider([
      "（我 想）\n嗯。\n（/我 想）\n（我 说）\n嗯。\n（/我 说）",
    ]);
    await runActorCompletionTurn(
      {
        record: [
          { kind: "user", text: "在吗" },
          {
            kind: "herta",
            surface: "speech",
            text: "在。",
            selfCorrection: "OLD-NOTE",
          },
        ],
      },
      "说正事",
      {
        provider: {
          streamCompletion: () => {
            throw new Error("the completion endpoint must not be called");
          },
        },
        model: "gpt-6.2-sol",
        chat: { provider, form: "one-reply", hints: loadChatHints("zh") },
        staticPrefix: { bio: "BIO", env: "ENV", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
        intentState: "默认",
        lang: "zh",
      },
    );
    expect(JSON.stringify(frames[0]?.messages)).toContain("——OLD-NOTE");
  });

  it("GPT and Gemini, which write the thought, are sent the prefix as it is", async () => {
    const prefix = joinStaticPrefix(await shippedPrefix("zh"));
    const { provider, frames } = chatProvider([
      "（我 想）\n嗯。\n（/我 想）\n（我 说）\n嗯。\n（/我 说）",
    ]);
    await collect(
      chatCompletion({
        provider,
        form: "one-reply",
        frames: FRAMES,
        prefix,
      }).streamCompletion(
        { model: "m", prompt: `${prefix}\n\n（我 想）\n`, stop: STOPS },
        signal,
      ),
    );
    expect(frames[0]?.stableSystem).toBe(`FRAME-ONE-REPLY\n\n${prefix}`);
  });
});

// Owner, 2026-12-16. The supervisor here blocks everything it is asked about,
// so a line that stands was never shown to it.
describe("a chat model's line is not supervised (ADR 0088 amendment 2026-12-16)", () => {
  type Form = ChatForm | "deepseek";

  async function turn(form: Form, speech: string) {
    const judged: string[] = [];
    const supervisorProvider: ProviderAdapter = {
      provider: "deepseek",
      async *streamChat(frame: ProviderPromptFrame) {
        judged.push(JSON.stringify(frame));
        yield {
          type: "text-delta",
          text: "BLOCK：@板砖触发：我没打算真派活。",
        };
        yield { type: "finish", reason: "stop" };
      },
    };
    const opened: { gated: boolean }[] = [];
    const shown: string[] = [];
    const controller = (opts?: { verdictPending?: Promise<void> }) => {
      opened.push({ gated: opts?.verdictPending !== undefined });
      return {
        done: Promise.resolve(),
        pushToken: (t: string) => void shown.push(t),
        finishInput: () => {},
        fastForward: async () => {},
        flushRemainder: () => {},
        cancelAndBackspace: async () => void shown.push("RETRACT"),
      };
    };
    const body = `（我 说）\n${speech}\n（/我 说）`;
    const { provider, frames } = chatProvider([
      form === "one-reply" ? `（我 想）\n嗯。\n（/我 想）\n${body}` : body,
      body,
    ]);
    let dispatched = 0;
    const out = await runActorCompletionTurn({ record: [] }, "你好", {
      provider: {
        async *streamCompletion(req: CompletionRequest) {
          const thought = req.prompt.endsWith("（我 想）\n");
          yield { type: "text-delta", text: thought ? "嗯。" : speech };
          yield { type: "finish", reason: "stop" };
        },
      },
      model: "m",
      ...(form !== "deepseek"
        ? { chat: { provider, form, hints: loadChatHints("zh") } }
        : {}),
      staticPrefix: { bio: "BIO", env: "ENV", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => {
        dispatched += 1;
        throw new Error("no run in this test");
      },
      intentState: "默认",
      lang: "zh",
      supervisorProvider,
      supervisorReference: "on",
      sink: {
        beginHertaStream: () => {},
        streamHertaToken: () => {},
        endHertaStream: () => {},
        flushBlocks: () => {},
        slowStreamSpeechLive: controller,
        slowStreamSpeech: (_text: string, opts) => controller(opts),
      },
    });
    const line = out.record.find(
      (b) => b.kind === "herta" && b.surface === "speech",
    );
    return {
      judged,
      opened,
      shown: shown.join(""),
      asked: frames.length,
      dispatched,
      line: line?.kind === "herta" ? line : undefined,
    };
  }

  it.each([
    "one-reply",
    "speech-only",
  ] as const)("%s: a plain line stands as written, nothing judges it, and its reveal waits for no verdict", async (form) => {
    const t = await turn(form, "板砖歇着呢。说正事。");
    expect(t.line?.text).toBe("板砖歇着呢。说正事。");
    expect(t.line?.selfCorrection).toBeUndefined();
    expect(t.judged).toHaveLength(0);
    expect(t.asked).toBe(1);
    expect(t.opened).toEqual([{ gated: false }]);
    expect(t.shown).not.toContain("RETRACT");
  });

  it.each([
    "one-reply",
    "speech-only",
  ] as const)("%s: a live `@板砖` is still checked, by the one small judge, and a refused one wakes nobody", async (form) => {
    const t = await turn(form, "没有 @板砖，没有场外求助。");
    expect(t.judged).toHaveLength(1);
    expect(t.judged[0]).toContain("该不该真的触发");
    expect(t.dispatched).toBe(0);
    // Kept as a mention: quoted, it starts nothing.
    expect(t.line?.text).toBe("没有 `@板砖`，没有场外求助。");
    expect(t.asked).toBe(1);
    expect(t.shown).not.toContain("RETRACT");
  });

  it("on DeepSeek the same line is supervised, under a verdict gate", async () => {
    const t = await turn("deepseek", "板砖歇着呢。说正事。");
    expect(t.judged.length).toBeGreaterThan(0);
    expect(t.opened[0]).toEqual({ gated: true });
    expect(t.shown).toContain("RETRACT");
  });
});
