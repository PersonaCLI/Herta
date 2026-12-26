import {
  type AgentEvent,
  type CodingAgentRuntime,
  type CompletionEvent,
  type CompletionProviderAdapter,
  type CompletionRequest,
  type HertaToAgentBrief,
  InMemoryEventBus,
  type ProviderAdapter,
  type ProviderEvent,
  type TerminalRecord,
  type TerminalRecordBlock,
  type V2RecordPersister,
} from "@herta/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadChatHints } from "./actor-chat.js";
import type { StaticHertaPrefix } from "./actor-prompt.js";
import * as actorTurn from "./actor-turn.js";
import * as intentRouter from "./intent-router.js";
import type { MetaThinkCorpus, MoodState } from "./meta-think.js";
import type { PreparedRecap, RecapRuntime } from "./session-recap-runtime.js";
import * as recapRuntime from "./session-recap-runtime.js";
import type { ActorStreamingSink } from "./streaming-sink.js";
import {
  orphanedUserTurn,
  type StaticPrefixRebuilder,
  V2ActorDriver,
  type V2ActorDriverDeps,
} from "./v2-actor-driver.js";

async function* streamOf<T>(events: readonly T[]): AsyncGenerator<T> {
  for (const e of events) yield e;
}

/** The canned thought the default `mkProvider` answers every thought prompt
 *  with. Every turn thinks before it speaks (2026-09-03: the single-phase
 *  path is gone), so a test that only cares about the speech would otherwise
 *  have to script a thought first — and a speech script consumed by the
 *  thought phase commits as a thought and leaves the speech phase empty. */
const AUTO_THOUGHT = "想想看。";
const AUTO_THOUGHT_BLOCK: TerminalRecordBlock = {
  kind: "herta",
  surface: "thought",
  text: AUTO_THOUGHT,
};

/** The phase-2 thought prompt ends with its forced open tag (see
 *  `serializeActorPrompt`: a complete open tag gets a trailing newline). */
function isThoughtPrompt(req: CompletionRequest): boolean {
  return req.prompt.endsWith("（我 想）\n");
}

/**
 * Scripted actor provider. By default a thought prompt is answered with
 * `AUTO_THOUGHT` WITHOUT consuming a script, so `scripts` lists only the
 * speech completions in order. `scriptThoughts: true` opts out: every call
 * consumes the next script, thought prompts included, for tests that assert
 * on the thought text or count the calls.
 */
function mkProvider(
  scripts: ReadonlyArray<CompletionEvent[]>,
  opts: { scriptThoughts?: boolean } = {},
): CompletionProviderAdapter {
  let idx = 0;
  return {
    streamCompletion(req: CompletionRequest): AsyncIterable<CompletionEvent> {
      if (opts.scriptThoughts !== true && isThoughtPrompt(req)) {
        return streamOf<CompletionEvent>([
          { type: "text-delta", text: `${AUTO_THOUGHT}（/我 想）` },
          { type: "finish", reason: "stop" },
        ]);
      }
      const script = scripts[idx] ?? [{ type: "finish", reason: "stop" }];
      idx += 1;
      return streamOf(script);
    },
  };
}

function mkNoopRouter(): ProviderAdapter {
  return {
    streamChat: async function* () {
      yield { type: "text-delta", text: "不变" } as const;
      yield { type: "finish", reason: "stop" } as const;
    },
  };
}

function mkEmptyCorpusForHelper(): MetaThinkCorpus {
  return {
    preThink: {
      默认: "",
      被烦版: "",
      教学版: "",
      被戳穿版: "",
      任务部署版: "",
      板砖代答版: "",
      被顶嘴版: "",
      倾听版: "",
    },
    preSpeak: {
      默认: "",
      被烦版: "",
      教学版: "",
      被戳穿版: "",
      任务部署版: "",
      板砖代答版: "",
      被顶嘴版: "",
      倾听版: "",
    },
  };
}

function mkDriver(
  provider: CompletionProviderAdapter,
  persister?: V2RecordPersister,
  fewShots: readonly string[] = [],
): V2ActorDriver {
  const noopRuntime: CodingAgentRuntime = {
    runBrief: async (brief: HertaToAgentBrief) => ({
      taskId: brief.taskId,
      status: "completed" as const,
      evidence: [],
      changedFiles: [],
      tests: [],
      permissions: [],
      residualRisks: [],
    }),
  } as unknown as CodingAgentRuntime;
  return new V2ActorDriver({
    provider,
    model: "test-model",
    staticPrefix: { bio: "[prefix]", env: "", fewShots },
    bus: new InMemoryEventBus<AgentEvent>(),
    runtimeFactory: () => noopRuntime,
    routerProvider: mkNoopRouter(),
    metaThinkCorpus: mkEmptyCorpusForHelper(),
    ...(persister !== undefined ? { persister } : {}),
  });
}

describe("V2ActorDriver — the live model (ADR 0081)", () => {
  it("reads a model getter once per turn: every call of a turn uses the model it began with", async () => {
    const seen: string[] = [];
    let live = "deepseek-v4-pro";
    const provider: CompletionProviderAdapter = {
      streamCompletion(req: CompletionRequest): AsyncIterable<CompletionEvent> {
        seen.push(req.model);
        // A Settings change lands while this turn is still talking.
        live = "deepseek-flash";
        return streamOf<CompletionEvent>(
          isThoughtPrompt(req)
            ? [
                { type: "text-delta", text: `${AUTO_THOUGHT}（/我 想）` },
                { type: "finish", reason: "stop" },
              ]
            : [
                { type: "text-delta", text: "好。" },
                { type: "finish", reason: "stop" },
              ],
        );
      },
    };
    const driver = new V2ActorDriver({
      provider,
      model: () => live,
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
    });
    await driver.runTurn("在吗", new AbortController().signal);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(new Set(seen)).toEqual(new Set(["deepseek-v4-pro"]));
    seen.length = 0;
    await driver.runTurn("再来", new AbortController().signal);
    expect(new Set(seen)).toEqual(new Set(["deepseek-flash"]));
  });
});

describe("V2ActorDriver", () => {
  it("returns a record with user + thought + speech blocks after one turn", async () => {
    const provider = mkProvider([
      [
        { type: "text-delta", text: "好。" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const driver = mkDriver(provider);
    const record = await driver.runTurn("在吗", new AbortController().signal);
    expect(record).toHaveLength(3);
    expect(record[0]).toEqual({ kind: "user", text: "在吗" });
    // Every turn thinks first: the default provider's canned thought lands
    // before the scripted speech.
    expect(record[1]).toEqual(AUTO_THOUGHT_BLOCK);
    expect(record[2]).toEqual({
      kind: "herta",
      surface: "speech",
      text: "好。",
    });
  });

  it("D1: wires a persisting sink's hook to the LIVE persister and skips batch-persist", async () => {
    const provider = mkProvider([
      [
        { type: "text-delta", text: "好。" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const blocksA: TerminalRecordBlock[] = [];
    const persA = {
      sessionFile: "/tmp/a.jsonl",
      appendBlock: (b: TerminalRecordBlock): void => {
        blocksA.push(b);
      },
    } as unknown as V2RecordPersister;
    // Captured via an object property so TS control-flow doesn't narrow a
    // closure-assigned `let` to `never` at the call sites below.
    const captured: { fn: ((b: TerminalRecordBlock) => void) | null } = {
      fn: null,
    };
    const sink: ActorStreamingSink = {
      beginHertaStream: () => undefined,
      streamHertaToken: () => undefined,
      endHertaStream: () => undefined,
      flushBlocks: () => undefined,
      setPersistHook: (h) => {
        captured.fn = h;
      },
    };
    const noopRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      persister: persA,
      sink,
    });
    // The hook was installed at construction.
    expect(captured.fn).toBeTypeOf("function");
    // A full turn must NOT batch-persist: the sink owns persistence now. Our
    // fake sink's flushBlocks does NOT invoke the hook, so blocksA staying empty
    // proves the driver skipped its batch loop (no double-write).
    await driver.runTurn("在吗", new AbortController().signal);
    expect(blocksA).toEqual([]);
    // The hook reads the LIVE persister: invoking it writes through to persA.
    captured.fn?.({ kind: "user", text: "x" });
    expect(blocksA).toEqual([{ kind: "user", text: "x" }]);
    // After a `/resume` `setPersister` swap, the SAME hook writes to the new
    // persister (the closure reads `this.persister` at call time).
    const blocksB: TerminalRecordBlock[] = [];
    driver.setPersister({
      sessionFile: "/tmp/b.jsonl",
      appendBlock: (b: TerminalRecordBlock): void => {
        blocksB.push(b);
      },
    } as unknown as V2RecordPersister);
    captured.fn?.({ kind: "user", text: "y" });
    expect(blocksB).toEqual([{ kind: "user", text: "y" }]);
  });

  it("D2: regenerateLastReply pops an orphaned trailing user block and generates its reply", async () => {
    const provider = mkProvider([
      [
        { type: "text-delta", text: "迟到的答复。" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const driver = mkDriver(provider);
    // A resumed session whose reply was lost mid-stream: ends with a user block.
    driver.loadRecord([
      { kind: "herta", surface: "speech", text: "开场白" },
      { kind: "user", text: "在吗" },
    ]);
    const record = await driver.regenerateLastReply(
      new AbortController().signal,
    );
    expect(record).toHaveLength(4);
    // The user block is preserved in place (not duplicated)…
    expect(record[1]).toEqual({ kind: "user", text: "在吗" });
    // …and the reply is regenerated after it as a full think → speak turn.
    expect(record[2]).toEqual(AUTO_THOUGHT_BLOCK);
    expect(record[3]).toEqual({
      kind: "herta",
      surface: "speech",
      text: "迟到的答复。",
    });
  });

  it("D2: regenerateLastReply re-runs the message as it was sent — its pictures after it, its @ paths and picked elements on it (review 2026-12-09)", async () => {
    const provider = mkProvider([
      [
        { type: "text-delta", text: "看到了。" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const driver = mkDriver(provider);
    const picture: TerminalRecordBlock = {
      kind: "system",
      label: "系统",
      body: "附件 shot.png · 图片 PNG",
      digest: {
        kind: "attachment",
        name: "shot.png",
        path: ".herta/attachments/s/shot.png",
        lines: 0,
        chars: 0,
        image: { format: "png", width: 10, height: 10 },
      },
    };
    const user: TerminalRecordBlock = {
      kind: "user",
      text: "看看这个",
      mentions: ["src/a.ts"],
      picks: [
        {
          line: 'localhost:5173/ · button "Go" · <button>Go</button>',
          element: 'button "Go"',
          route: "localhost:5173/",
        },
      ],
    };
    // The record ended on the picture: the reply was lost after it.
    driver.loadRecord([
      { kind: "herta", surface: "speech", text: "开场白" },
      user,
      picture,
    ]);
    const record = await driver.regenerateLastReply(
      new AbortController().signal,
    );
    // The message and its picture stand as they were, once each…
    expect(record.slice(0, 3)).toEqual([
      { kind: "herta", surface: "speech", text: "开场白" },
      user,
      picture,
    ]);
    // …and the reply follows them.
    expect(record.slice(3)).toEqual([
      AUTO_THOUGHT_BLOCK,
      { kind: "herta", surface: "speech", text: "看到了。" },
    ]);
  });

  it("orphanedUserTurn: the last message with only its pictures after it", () => {
    const picture: TerminalRecordBlock = {
      kind: "system",
      label: "系统",
      body: "附件 a.png",
      digest: {
        kind: "attachment",
        name: "a.png",
        path: ".herta/attachments/s/a.png",
        lines: 0,
        chars: 0,
        image: { format: "png", width: 1, height: 1 },
      },
    };
    const document: TerminalRecordBlock = {
      kind: "system",
      label: "系统",
      body: "附件 a.md",
      digest: {
        kind: "attachment",
        name: "a.md",
        path: ".herta/attachments/s/a.md",
        lines: 3,
        chars: 30,
      },
    };
    const user: TerminalRecordBlock = { kind: "user", text: "在吗" };
    const reply: TerminalRecordBlock = {
      kind: "herta",
      surface: "speech",
      text: "在。",
    };
    expect(orphanedUserTurn([reply, user])).toEqual({
      index: 1,
      block: user,
      pictures: [],
    });
    expect(orphanedUserTurn([reply, user, picture, picture])).toEqual({
      index: 1,
      block: user,
      pictures: [picture, picture],
    });
    // Answered, or followed by something that is not its picture: a
    // document is attached between turns, not sent with a message.
    expect(orphanedUserTurn([user, reply])).toBeNull();
    expect(orphanedUserTurn([user, document])).toBeNull();
    expect(orphanedUserTurn([user, picture, reply])).toBeNull();
    // No message at all.
    expect(orphanedUserTurn([])).toBeNull();
    expect(orphanedUserTurn([picture])).toBeNull();
  });

  it("particle: forwards onPrimarySpeechStart for runTurn but omits it for regenerate", async () => {
    const noopRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const mkDriverWithCb = (
      provider: CompletionProviderAdapter,
      calls: string[],
    ): V2ActorDriver =>
      new V2ActorDriver({
        provider,
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => noopRuntime,
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
        onPrimarySpeechStart: (t) => calls.push(t),
      });

    // Normal turn → the callback fires with the speech text.
    const callsA: string[] = [];
    await mkDriverWithCb(
      mkProvider([
        [
          { type: "text-delta", text: "嗯，好。" },
          { type: "finish", reason: "stop" },
        ],
      ]),
      callsA,
    ).runTurn("在吗", new AbortController().signal);
    expect(callsA).toEqual(["嗯，好。"]);

    // Regenerate (resume recovery) of an orphaned user block → NO particle.
    const callsB: string[] = [];
    const dB = mkDriverWithCb(
      mkProvider([
        [
          { type: "text-delta", text: "嗯，再来。" },
          { type: "finish", reason: "stop" },
        ],
      ]),
      callsB,
    );
    dB.loadRecord([
      { kind: "herta", surface: "speech", text: "开场白" },
      { kind: "user", text: "在吗" },
    ]);
    await dB.regenerateLastReply(new AbortController().signal);
    expect(callsB).toEqual([]);
  });

  it("D2: regenerateLastReply is a no-op when the session ends on a Herta reply", async () => {
    const provider = mkProvider([
      [
        { type: "text-delta", text: "不应触发" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const driver = mkDriver(provider);
    driver.loadRecord([
      { kind: "user", text: "在吗" },
      { kind: "herta", surface: "speech", text: "在。" },
    ]);
    const record = await driver.regenerateLastReply(
      new AbortController().signal,
    );
    // Unchanged — no model call (the script above is never consumed), no block.
    expect(record).toHaveLength(2);
    expect(record[1]).toEqual({
      kind: "herta",
      surface: "speech",
      text: "在。",
    });
  });

  it("D3: playOpening commits the seed to the record and settles it without re-persisting", async () => {
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const persisted: TerminalRecordBlock[] = [];
    const persister = {
      sessionFile: "/tmp/x.jsonl",
      appendBlock: (b: TerminalRecordBlock): void => {
        persisted.push(b);
      },
    } as unknown as V2RecordPersister;
    const captured: { seed: TerminalRecordBlock | null } = { seed: null };
    const sink: ActorStreamingSink = {
      beginHertaStream: () => undefined,
      streamHertaToken: () => undefined,
      endHertaStream: () => undefined,
      flushBlocks: () => undefined,
      setPersistHook: () => undefined,
      // No slowStreamSpeech → playOpening skips streaming and just commits +
      // settles (graceful fallback for hook-less/headless sinks).
      commitOpeningSeed: (b) => {
        captured.seed = b;
      },
    };
    const noopRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      persister,
      sink,
    });
    const seed = {
      kind: "herta" as const,
      surface: "speech" as const,
      text: "你来了。",
    };
    await driver.playOpening(seed);
    // Committed to the in-memory record (so later turns carry the opening)…
    expect(driver.getRecord()).toEqual([seed]);
    // …settled on the render surface…
    expect(captured.seed).toEqual(seed);
    // …and NOT persisted by the driver: the seed was persisted at create, and
    // commitOpeningSeed settles without re-writing.
    expect(persisted).toEqual([]);
  });

  it("D3: playOpening holds the lead beat before streaming, then streams + commits", async () => {
    vi.useFakeTimers();
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const state = { streamCalled: false, committed: false };
    const sink: ActorStreamingSink = {
      beginHertaStream: () => undefined,
      streamHertaToken: () => undefined,
      endHertaStream: () => undefined,
      flushBlocks: () => undefined,
      setPersistHook: () => undefined,
      slowStreamSpeech: () => {
        state.streamCalled = true;
        return {
          done: Promise.resolve(),
          fastForward: async () => undefined,
          cancelAndBackspace: async () => undefined,
        };
      },
      commitOpeningSeed: () => {
        state.committed = true;
      },
    };
    const noopRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      sink,
    });
    const seed = {
      kind: "herta" as const,
      surface: "speech" as const,
      text: "你来了。",
    };
    const onStreamStart = vi.fn();
    const p = driver.playOpening(seed, 1000, onStreamStart);
    // The lead holds: one tick short of the lead, the stream has NOT started and
    // the onStreamStart cue (voice sync) has NOT fired.
    await vi.advanceTimersByTimeAsync(999);
    expect(state.streamCalled).toBe(false);
    expect(onStreamStart).not.toHaveBeenCalled();
    // After the full lead it fires onStreamStart, then streams + commits.
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(onStreamStart).toHaveBeenCalledTimes(1);
    expect(state.streamCalled).toBe(true);
    expect(state.committed).toBe(true);
    expect(driver.getRecord()).toEqual([seed]);
    vi.useRealTimers();
  });

  it("interrupt-as-SKIP (audit 2026-07-10): abort mid-lead skips the wait, suppresses the cue, flushes and still commits", async () => {
    vi.useFakeTimers();
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const state = { streamCalled: false, committed: false, flushed: false };
    let resolveDone!: () => void;
    const sink: ActorStreamingSink = {
      beginHertaStream: () => undefined,
      streamHertaToken: () => undefined,
      endHertaStream: () => undefined,
      flushBlocks: () => undefined,
      setPersistHook: () => undefined,
      slowStreamSpeech: () => {
        state.streamCalled = true;
        const done = new Promise<void>((r) => {
          resolveDone = r;
        });
        return {
          done,
          fastForward: async () => undefined,
          cancelAndBackspace: async () => undefined,
          flushRemainder: () => {
            state.flushed = true;
            resolveDone();
          },
        };
      },
      commitOpeningSeed: () => {
        state.committed = true;
      },
    };
    const noopRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      sink,
    });
    const seed = {
      kind: "herta" as const,
      surface: "speech" as const,
      text: "你来了。",
    };
    const onStreamStart = vi.fn();
    const ac = new AbortController();
    const p = driver.playOpening(
      seed,
      1000,
      onStreamStart,
      undefined,
      ac.signal,
    );
    await vi.advanceTimersByTimeAsync(300);
    // Stop click mid-lead: the remaining 700ms lead is skipped, the voice
    // cue never fires (a skipped opening must not start its clip), the
    // stream flushes in one delta (fast-forward, never truncate), and the
    // seed STILL commits — record/screen stay converged.
    ac.abort();
    await p;
    expect(onStreamStart).not.toHaveBeenCalled();
    expect(state.streamCalled).toBe(true);
    expect(state.flushed).toBe(true);
    expect(state.committed).toBe(true);
    expect(driver.getRecord()).toEqual([seed]);
    vi.useRealTimers();
  });

  it("D3: playOpening forwards baseMsOverride to slowStreamSpeech (wav-matched cadence)", async () => {
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const seen: { opts?: { baseMsOverride?: number; unvoiced?: boolean } } = {};
    const sink: ActorStreamingSink = {
      beginHertaStream: () => undefined,
      streamHertaToken: () => undefined,
      endHertaStream: () => undefined,
      flushBlocks: () => undefined,
      setPersistHook: () => undefined,
      slowStreamSpeech: (_text, opts) => {
        seen.opts = opts;
        return {
          done: Promise.resolve(),
          fastForward: async () => undefined,
          cancelAndBackspace: async () => undefined,
        };
      },
      commitOpeningSeed: () => undefined,
    };
    const noopRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      sink,
    });
    const seed = {
      kind: "herta" as const,
      surface: "speech" as const,
      text: "你来了。",
    };
    // leadMs 0 → no wait; pass a base override.
    await driver.playOpening(seed, 0, undefined, 137);
    expect(seen.opts?.baseMsOverride).toBe(137);
    // …alongside the unvoiced marker (ADR 0042) — the clip is the voice here.
    expect(seen.opts?.unvoiced).toBe(true);
  });

  it("D3: playOpening marks the opening UNVOICED by default; told `voiced`, it opens the stream plain for the sink to speak (ADR 0042 §7a)", async () => {
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const seen: { called: boolean; opts?: unknown } = { called: false };
    const sink: ActorStreamingSink = {
      beginHertaStream: () => undefined,
      streamHertaToken: () => undefined,
      endHertaStream: () => undefined,
      flushBlocks: () => undefined,
      setPersistHook: () => undefined,
      slowStreamSpeech: (_text, opts) => {
        seen.called = true;
        seen.opts = opts;
        return {
          done: Promise.resolve(),
          fastForward: async () => undefined,
          cancelAndBackspace: async () => undefined,
        };
      },
      commitOpeningSeed: () => undefined,
    };
    const noopRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      sink,
    });
    const seed = {
      kind: "herta" as const,
      surface: "speech" as const,
      text: "你来了。",
    };
    await driver.playOpening(seed, 0);
    expect(seen.called).toBe(true);
    // The opening already HAS a voice — its recorded clip, cued by the caller
    // in onStreamStart. A sink with a speech synthesizer must not speak the
    // same line over it, so the flag is set even with no cadence override.
    expect(seen.opts).toEqual({ unvoiced: true });
    // With the real-time voice on the session cues no clip and says so:
    // the stream opens with neither the flag nor the clip's cadence — the
    // sink's audio paces it.
    seen.called = false;
    seen.opts = "untouched";
    await driver.playOpening(seed, 0, undefined, 137, undefined, true);
    expect(seen.called).toBe(true);
    expect(seen.opts).toBeUndefined();
  });

  it("preserves state across multiple turns (record grows)", async () => {
    const provider = mkProvider([
      [
        { type: "text-delta", text: "第一次。" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", text: "第二次。" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const driver = mkDriver(provider);
    const r1 = await driver.runTurn("一", new AbortController().signal);
    expect(r1).toHaveLength(3);
    const r2 = await driver.runTurn("二", new AbortController().signal);
    expect(r2).toHaveLength(6);
    expect(r2[0]).toEqual({ kind: "user", text: "一" });
    expect(r2[1]).toEqual(AUTO_THOUGHT_BLOCK);
    expect(r2[2]).toEqual({
      kind: "herta",
      surface: "speech",
      text: "第一次。",
    });
    expect(r2[3]).toEqual({ kind: "user", text: "二" });
    expect(r2[4]).toEqual(AUTO_THOUGHT_BLOCK);
    expect(r2[5]).toEqual({
      kind: "herta",
      surface: "speech",
      text: "第二次。",
    });
    // `getRecord()` returns the same reference `runTurn` just returned.
    expect(driver.getRecord()).toBe(r2);
  });

  it("getRecord() returns the current state without running a turn", async () => {
    // A closed speech so the turn commits its speech block and ends: the
    // record grows to user + thought + speech.
    const provider = mkProvider([
      [
        { type: "text-delta", text: "好。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const driver = mkDriver(provider);
    expect(driver.getRecord()).toEqual([]);
    await driver.runTurn("hi", new AbortController().signal);
    expect(driver.getRecord()).toHaveLength(3);
  });

  it("forwards the signal to runActorCompletionTurn", async () => {
    const ac = new AbortController();
    let captured: AbortSignal | undefined;
    const provider: CompletionProviderAdapter = {
      streamCompletion(_req, signal): AsyncIterable<CompletionEvent> {
        captured = signal;
        return streamOf([{ type: "finish", reason: "stop" }]);
      },
    };
    const driver = mkDriver(provider);
    await driver.runTurn("test", ac.signal);
    expect(captured).toBeDefined();
    // Behavioral guarantee: aborting the per-call signal aborts the signal
    // the provider received (same signal or linked). A PRE-aborted signal no
    // longer reaches the provider at all — see the adoption test below.
    ac.abort();
    expect(captured?.aborted).toBe(true);
  });

  it("an aborted turn rejects but ADOPTS the partial record (screen truth preserved)", async () => {
    const ac = new AbortController();
    ac.abort(); // interrupt lands before the first iteration
    const provider: CompletionProviderAdapter = {
      streamCompletion(): AsyncIterable<CompletionEvent> {
        throw new Error("provider must not be called on a dead signal");
      },
    };
    const driver = mkDriver(provider);
    await expect(driver.runTurn("打断我", ac.signal)).rejects.toThrow(
      "turn aborted",
    );
    // The accumulated record (here: the user block) is adopted, not
    // discarded — with a @板砖 run in flight this is what keeps the backend
    // projections/done-marker the user already saw from vanishing.
    expect(
      driver.getRecord().some((b) => b.kind === "user" && b.text === "打断我"),
    ).toBe(true);
  });

  it("getRecord() returns a stale snapshot after a subsequent turn", async () => {
    const provider = mkProvider([
      [
        { type: "text-delta", text: "first" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", text: "second" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const driver = mkDriver(provider);
    await driver.runTurn("一", new AbortController().signal);
    const snapshot = driver.getRecord();
    expect(snapshot).toHaveLength(3);
    await driver.runTurn("二", new AbortController().signal);
    // The captured snapshot reference is from before turn 2; the driver
    // replaced this.record on turn 2 rather than mutating, so the
    // snapshot still shows length 3 (user + thought + speech).
    expect(snapshot).toHaveLength(3);
    expect(driver.getRecord()).toHaveLength(6);
  });

  describe("persister integration", () => {
    function mkPersister(): {
      blocks: TerminalRecordBlock[];
      persister: V2RecordPersister;
    } {
      const blocks: TerminalRecordBlock[] = [];
      const persister = {
        sessionFile: "/tmp/fake.jsonl",
        appendBlock: (b: TerminalRecordBlock): void => {
          blocks.push(b);
        },
      } as unknown as V2RecordPersister;
      return { blocks, persister };
    }

    it("pushes each new block to the persister in order", async () => {
      const provider = mkProvider([
        [
          { type: "text-delta", text: "好。" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const { blocks, persister } = mkPersister();
      const noopRuntime: CodingAgentRuntime = {
        runBrief: async (brief: HertaToAgentBrief) => ({
          taskId: brief.taskId,
          status: "completed" as const,
          evidence: [],
          changedFiles: [],
          tests: [],
          permissions: [],
          residualRisks: [],
        }),
      } as unknown as CodingAgentRuntime;
      const driver = new V2ActorDriver({
        provider,
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => noopRuntime,
        persister,
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
      });
      await driver.runTurn("在吗", new AbortController().signal);
      // The batch persist covers every block appended at indices
      // [prevLen, record.length) — the thought is written too.
      expect(blocks).toHaveLength(3);
      expect(blocks[0]).toEqual({ kind: "user", text: "在吗" });
      expect(blocks[1]).toEqual(AUTO_THOUGHT_BLOCK);
      expect(blocks[2]).toEqual({
        kind: "herta",
        surface: "speech",
        text: "好。",
      });
    });

    it("only pushes blocks appended in the latest turn (no re-push of prior blocks)", async () => {
      const provider = mkProvider([
        [
          { type: "text-delta", text: "一。" },
          { type: "finish", reason: "stop" },
        ],
        [
          { type: "text-delta", text: "二。" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const { blocks, persister } = mkPersister();
      const noopRuntime: CodingAgentRuntime = {
        runBrief: async (brief: HertaToAgentBrief) => ({
          taskId: brief.taskId,
          status: "completed" as const,
          evidence: [],
          changedFiles: [],
          tests: [],
          permissions: [],
          residualRisks: [],
        }),
      } as unknown as CodingAgentRuntime;
      const driver = new V2ActorDriver({
        provider,
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => noopRuntime,
        persister,
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
      });
      await driver.runTurn("一", new AbortController().signal);
      expect(blocks).toHaveLength(3);
      await driver.runTurn("二", new AbortController().signal);
      expect(blocks).toHaveLength(6); // 3 prior + 3 new
      expect(blocks[3]).toEqual({ kind: "user", text: "二" });
      expect(blocks[4]).toEqual(AUTO_THOUGHT_BLOCK);
      expect(blocks[5]).toEqual({
        kind: "herta",
        surface: "speech",
        text: "二。",
      });
    });

    it("driver works without a persister (optional dep)", async () => {
      const provider = mkProvider([
        [
          { type: "text-delta", text: "好" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const driver = mkDriver(provider);
      const record = await driver.runTurn("hi", new AbortController().signal);
      expect(record).toHaveLength(3);
    });
  });

  describe("Slice 9 — sink forwarding", () => {
    it("forwards the sink to runActorCompletionTurn via deps", async () => {
      const tokenCapture: string[] = [];
      const sink: ActorStreamingSink = {
        beginHertaStream: () => {},
        streamHertaToken: (t) => {
          tokenCapture.push(t);
        },
        endHertaStream: () => {},
        flushBlocks: () => {},
      };
      // The speech phase's prompt forces `（我 说）`; the body streams through
      // the sink as it arrives.
      const provider = mkProvider([
        [
          { type: "text-delta", text: "好。（/我 说）" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const noopRuntime: CodingAgentRuntime = {
        runBrief: async (brief: HertaToAgentBrief) => ({
          taskId: brief.taskId,
          status: "completed" as const,
          evidence: [],
          changedFiles: [],
          tests: [],
          permissions: [],
          residualRisks: [],
        }),
      } as unknown as CodingAgentRuntime;
      const driver = new V2ActorDriver({
        provider,
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => noopRuntime,
        sink,
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
      });
      await driver.runTurn("hi", new AbortController().signal);
      // The actor loop streamed the speech "好。" via the sink — and nothing
      // for the thought phase, which streams no tokens (indicator only).
      expect(tokenCapture.join("")).toBe("好。");
    });

    it("works without a sink (backward compat)", async () => {
      const provider = mkProvider([
        [
          { type: "text-delta", text: "ok" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      // Use mkDriver helper which does not set a sink.
      const driver = mkDriver(provider);
      const record = await driver.runTurn("hi", new AbortController().signal);
      expect(record).toHaveLength(3);
      expect(record[2]).toEqual({
        kind: "herta",
        surface: "speech",
        text: "ok",
      });
    });
  });

  describe("replaceBlockAt (review 2026-12-09)", () => {
    it("writes the disk first: a rewrite that throws leaves the record as it was", () => {
      const driver = new V2ActorDriver({
        provider: mkProvider([]),
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
        persister: {
          sessionFile: "/tmp/fake.jsonl",
          appendBlock: () => {},
          replaceBlockAt: () => {
            throw new Error("EPERM: operation not permitted, rename");
          },
        } as unknown as V2RecordPersister,
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
      });
      const before: TerminalRecord = [
        { kind: "system", label: "系统", body: "附件 a.md" },
      ];
      driver.loadRecord(before);
      expect(() =>
        driver.replaceBlockAt(0, {
          kind: "system",
          label: "系统",
          body: "附件 a.md · 已移除",
        }),
      ).toThrow("EPERM");
      expect(driver.getRecord()).toEqual(before);
    });
  });

  describe("loadRecord", () => {
    it("replaces internal record state", async () => {
      const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
      const driver = mkDriver(provider);
      const restored: TerminalRecord = [
        { kind: "user", text: "before" },
        { kind: "herta", surface: "speech", text: "好" },
      ];
      driver.loadRecord(restored);
      expect(driver.getRecord()).toEqual(restored);
    });

    it("does NOT replay through the persister", async () => {
      const { blocks, persister } = (() => {
        const blocks: TerminalRecordBlock[] = [];
        return {
          blocks,
          persister: {
            sessionFile: "/tmp/fake.jsonl",
            appendBlock: (b: TerminalRecordBlock): void => {
              blocks.push(b);
            },
          } as unknown as V2RecordPersister,
        };
      })();
      const provider = mkProvider([
        [
          { type: "text-delta", text: "after" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const noopRuntime: CodingAgentRuntime = {
        runBrief: async (brief: HertaToAgentBrief) => ({
          taskId: brief.taskId,
          status: "completed" as const,
          evidence: [],
          changedFiles: [],
          tests: [],
          permissions: [],
          residualRisks: [],
        }),
      } as unknown as CodingAgentRuntime;
      const driver = new V2ActorDriver({
        provider,
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => noopRuntime,
        persister,
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
      });
      driver.loadRecord([
        { kind: "user", text: "old" },
        { kind: "herta", surface: "speech", text: "old-reply" },
      ]);
      // After load, only new blocks from runTurn should hit the persister.
      await driver.runTurn("new", new AbortController().signal);
      expect(blocks).toHaveLength(3);
      expect(blocks[0]).toEqual({ kind: "user", text: "new" });
      expect(blocks[1]).toEqual(AUTO_THOUGHT_BLOCK);
      expect(blocks[2]).toEqual({
        kind: "herta",
        surface: "speech",
        text: "after",
      });
    });
  });

  describe("rewindLastUserTurn", () => {
    it("removes the last user turn and everything after it, returning the user text", () => {
      const driver = mkDriver(mkProvider([]));
      driver.loadRecord([
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
        { kind: "user", text: "u2" },
        { kind: "herta", surface: "thought", text: "t2" },
        { kind: "herta", surface: "speech", text: "h2" },
        { kind: "system", label: "差分协处理器", body: "edited foo.ts" },
      ]);
      const result = driver.rewindLastUserTurn();
      expect(result).not.toBeNull();
      expect(result?.userText).toBe("u2");
      // The whole second turn (user + thought + speech + backend system) is withdrawn.
      expect(result?.withdrawn.map((b) => b.kind)).toEqual([
        "user",
        "herta",
        "herta",
        "system",
      ]);
      expect(driver.getRecord()).toEqual([
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
      ]);
    });

    it("a steer inside the run is not the turn: rewind withdraws from the COMMISSION, and the draft carries every word the user said in it (ADR 0063 §1.10)", () => {
      const driver = mkDriver(mkProvider([]));
      driver.loadRecord([
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
        { kind: "user", text: "fix the parser @板砖" },
        { kind: "herta", surface: "speech", text: "on it" },
        { kind: "system", label: "系统", body: "Reading a.ts" },
        { kind: "user", text: "also rename the test file", steer: true },
        { kind: "herta", surface: "speech", text: "noted" },
        { kind: "system", label: "系统", body: "Writing b.ts" },
      ]);
      const result = driver.rewindLastUserTurn();
      expect(result?.userText).toBe(
        "fix the parser @板砖\n\nalso rename the test file",
      );
      // Pre-fix only the steer and what followed it went; the commission and
      // the first half of 板砖's run stood with no 完成 marker.
      expect(driver.getRecord()).toEqual([
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
      ]);
    });

    it("returns null when there is no user block (e.g. only an opening seed)", () => {
      const driver = mkDriver(mkProvider([]));
      driver.loadRecord([
        { kind: "herta", surface: "speech", text: "opening" },
      ]);
      expect(driver.rewindLastUserTurn()).toBeNull();
      expect(driver.getRecord()).toHaveLength(1); // unchanged
    });

    it("rewinding the only turn empties the record", () => {
      const driver = mkDriver(mkProvider([]));
      driver.loadRecord([
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
      ]);
      expect(driver.rewindLastUserTurn()?.userText).toBe("u1");
      expect(driver.getRecord()).toEqual([]);
    });

    it("truncates the persister to the kept block count (the last-user index)", () => {
      const calls: number[] = [];
      const persister = {
        sessionFile: "/tmp/fake.jsonl",
        appendBlock: () => undefined,
        truncateToBlockCount: (n: number): void => {
          calls.push(n);
        },
      } as unknown as V2RecordPersister;
      const driver = mkDriver(mkProvider([]), persister);
      driver.loadRecord([
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
        { kind: "user", text: "u2" },
        { kind: "herta", surface: "speech", text: "h2" },
      ]);
      driver.rewindLastUserTurn();
      expect(calls).toEqual([2]); // keep [u1, h1]
    });

    it("durable-first: a persister truncate failure leaves the in-memory record intact", () => {
      const persister = {
        sessionFile: "/tmp/fake.jsonl",
        appendBlock: () => undefined,
        truncateToBlockCount: (): void => {
          throw new Error("disk full");
        },
      } as unknown as V2RecordPersister;
      const driver = mkDriver(mkProvider([]), persister);
      const initial: TerminalRecord = [
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
        { kind: "user", text: "u2" },
        { kind: "herta", surface: "speech", text: "h2" },
      ];
      driver.loadRecord(initial);
      // Truncation runs BEFORE the in-memory slice, so its failure propagates
      // with the record still whole — no memory-ahead-of-disk desync.
      expect(() => driver.rewindLastUserTurn()).toThrow(/disk full/);
      expect(driver.getRecord()).toEqual(initial);
    });

    it("the next turn rebuilds against the shortened record", async () => {
      const provider = mkProvider([
        [
          { type: "text-delta", text: "再答。" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const driver = mkDriver(provider);
      driver.loadRecord([
        { kind: "user", text: "u1" },
        { kind: "herta", surface: "speech", text: "h1" },
      ]);
      driver.rewindLastUserTurn();
      const record = await driver.runTurn(
        "u1-edited",
        new AbortController().signal,
      );
      expect(record).toEqual([
        { kind: "user", text: "u1-edited" },
        AUTO_THOUGHT_BLOCK,
        { kind: "herta", surface: "speech", text: "再答。" },
      ]);
    });
  });

  describe("onPrompt forwarding (prompt dump)", () => {
    it("forwards onPrompt callback to runActorCompletionTurn", async () => {
      // One think → speak cycle: the thought prompt is auto-answered, the
      // speech comes from the script, and the turn ends on that speech.
      const provider = mkProvider([
        [
          { type: "text-delta", text: "好。（/我 说）" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const captured: Array<{
        label: string;
        prompt: string;
      }> = [];
      const noopRuntime: CodingAgentRuntime = {
        runBrief: async (brief: HertaToAgentBrief) => ({
          taskId: brief.taskId,
          status: "completed" as const,
          evidence: [],
          changedFiles: [],
          tests: [],
          permissions: [],
          residualRisks: [],
        }),
      } as unknown as CodingAgentRuntime;
      const driver = new V2ActorDriver({
        provider,
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => noopRuntime,
        onPrompt: (label, prompt) => {
          captured.push({ label, prompt });
        },
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
      });
      await driver.runTurn("在吗", new AbortController().signal);
      // Expect 6 onPrompt calls: "state-out" (router transaction dump) +
      // "state" (resolved mood, once per turn), then one "phase2" (request)
      // + "phase2-out" (response dump) pair per completion — the thought
      // phase and the forced speech phase. The empty corpus means no
      // meta-think attachment, but the turn still thinks then speaks;
      // "state-out" and "state" both fire from the driver after the router
      // try/catch.
      expect(captured.map((c) => c.label)).toEqual([
        "state-out",
        "state",
        "phase2",
        "phase2-out",
        "phase2",
        "phase2-out",
      ]);
      // Each phase-2 prompt carries the static prefix + user text and ends
      // with that phase's FORCED open tag: `（我 想）` for the thought,
      // `（我 说）` for the speech. The model never picks the surface — the
      // `（我 ` branch prompt went with the single-phase path (2026-09-03).
      expect(captured[2]?.prompt).toContain("[prefix]");
      expect(captured[2]?.prompt).toContain("在吗");
      expect(captured[2]?.prompt).toMatch(/（我 想）\n$/);
      expect(captured[4]?.prompt).toContain("[prefix]");
      expect(captured[4]?.prompt).toContain("在吗");
      expect(captured[4]?.prompt).toMatch(/（我 说）\n$/);
      // The speech prompt sees the thought this turn just committed.
      expect(captured[4]?.prompt).toContain(AUTO_THOUGHT);
    });

    it("driver works without onPrompt (optional dep)", async () => {
      const provider = mkProvider([
        [
          { type: "text-delta", text: "好" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const driver = mkDriver(provider);
      const record = await driver.runTurn("hi", new AbortController().signal);
      expect(record).toHaveLength(3);
    });
  });

  describe("setPersister", () => {
    it("swaps the persister so subsequent runTurns push to the new one", async () => {
      const blocksA: TerminalRecordBlock[] = [];
      const blocksB: TerminalRecordBlock[] = [];
      const persA = {
        sessionFile: "/tmp/a.jsonl",
        appendBlock: (b: TerminalRecordBlock): void => {
          blocksA.push(b);
        },
      } as unknown as V2RecordPersister;
      const persB = {
        sessionFile: "/tmp/b.jsonl",
        appendBlock: (b: TerminalRecordBlock): void => {
          blocksB.push(b);
        },
      } as unknown as V2RecordPersister;
      const provider = mkProvider([
        [
          { type: "text-delta", text: "first" },
          { type: "finish", reason: "stop" },
        ],
        [
          { type: "text-delta", text: "second" },
          { type: "finish", reason: "stop" },
        ],
      ]);
      const noopRuntime: CodingAgentRuntime = {
        runBrief: async (brief: HertaToAgentBrief) => ({
          taskId: brief.taskId,
          status: "completed" as const,
          evidence: [],
          changedFiles: [],
          tests: [],
          permissions: [],
          residualRisks: [],
        }),
      } as unknown as CodingAgentRuntime;
      const driver = new V2ActorDriver({
        provider,
        model: "test-model",
        staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
        bus: new InMemoryEventBus<AgentEvent>(),
        runtimeFactory: () => noopRuntime,
        persister: persA,
        routerProvider: mkNoopRouter(),
        metaThinkCorpus: mkEmptyCorpusForHelper(),
      });
      await driver.runTurn("one", new AbortController().signal);
      expect(blocksA).toHaveLength(3); // user + thought + speech
      driver.setPersister(persB);
      await driver.runTurn("two", new AbortController().signal);
      expect(blocksA).toHaveLength(3); // unchanged
      expect(blocksB).toHaveLength(3); // new persister received turn 2
    });
  });
});

describe("V2ActorDriver — mood routing (Slice 13)", () => {
  function mkPartialCorpus(): MetaThinkCorpus {
    const m: Record<MoodState, string> = {
      默认: "DEFAULT_BLOB",
      被烦版: "ANNOYED_BLOB",
      教学版: "",
      被戳穿版: "",
      任务部署版: "",
      板砖代答版: "",
      被顶嘴版: "",
      倾听版: "",
    };
    return { preThink: { ...m }, preSpeak: { ...m } };
  }

  function mkRouterProvider(outputs: readonly string[]): ProviderAdapter {
    let idx = 0;
    return {
      streamChat(): AsyncIterable<ProviderEvent> {
        const text = outputs[idx] ?? "默认";
        idx += 1;
        return streamOf<ProviderEvent>([
          { type: "text-delta", text },
          { type: "finish", reason: "stop" },
        ]);
      },
    };
  }

  function mkMoodDriver(opts: {
    actorProvider: CompletionProviderAdapter;
    routerProvider: ProviderAdapter;
    corpus: MetaThinkCorpus;
    /** The speak-anchor policy under test (default: the driver's). */
    speakAnchorPolicy?: "refresh" | "expire";
  }): V2ActorDriver {
    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    return new V2ActorDriver({
      provider: opts.actorProvider,
      model: "test-actor",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: opts.routerProvider,
      metaThinkCorpus: opts.corpus,
      ...(opts.speakAnchorPolicy !== undefined
        ? { speakAnchorPolicy: opts.speakAnchorPolicy }
        : {}),
    });
  }

  it("default state is 默认 on construction", () => {
    const driver = mkMoodDriver({
      actorProvider: mkProvider([]),
      routerProvider: mkRouterProvider([]),
      corpus: mkPartialCorpus(),
    });
    expect(driver.getCurrentIntentState()).toBe("默认");
  });

  it("runs the router before the actor and updates state", async () => {
    const actor = mkProvider([
      [
        { type: "text-delta", text: "好。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const router = mkRouterProvider(["被烦版"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    await driver.runTurn("hi", new AbortController().signal);
    expect(driver.getCurrentIntentState()).toBe("被烦版");
  });

  it("router '不变' output keeps the prior state", async () => {
    const actor = mkProvider([
      [
        { type: "text-delta", text: "好。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const router = mkRouterProvider(["不变"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    await driver.runTurn("hi", new AbortController().signal);
    expect(driver.getCurrentIntentState()).toBe("默认");
  });

  it("router failure keeps prior state and does not throw", async () => {
    const actor = mkProvider([
      [
        { type: "text-delta", text: "好。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const router: ProviderAdapter = {
      // biome-ignore lint/correctness/useYield: test stub throws before yielding
      async *streamChat(): AsyncIterable<ProviderEvent> {
        throw new Error("router unreachable");
      },
    } as unknown as ProviderAdapter;
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    await driver.runTurn("hi", new AbortController().signal);
    expect(driver.getCurrentIntentState()).toBe("默认");
  });

  it("loadRecord resets state to 默认", async () => {
    const actor = mkProvider([
      [
        { type: "text-delta", text: "好。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const router = mkRouterProvider(["教学版"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    await driver.runTurn("hi", new AbortController().signal);
    expect(driver.getCurrentIntentState()).toBe("教学版");
    driver.loadRecord([]);
    expect(driver.getCurrentIntentState()).toBe("默认");
  });

  // ---------------------------------------------------------------------
  // Meta-think attachment lifecycle (asymmetric anchoring)
  // ---------------------------------------------------------------------
  //
  // Contract:
  //   - `beforeThinkIndex` recomputed EVERY turn — meta-pre-think sits
  //     immediately before the current turn's `（我 想）` block. Earlier
  //     turns' thoughts are filtered out, so this preamble belongs
  //     only at the current think position.
  //   - `beforeSpeakIndex` STICKY across same-state turns — anchored at
  //     the first speech of this mood-state run. Speech blocks persist
  //     in the prompt, so the speak preamble works as a one-time voice
  //     baseline reminder.
  //   - Texts are resolved on state change and reused across same-
  //     state turns.
  //   - State change → fresh anchors at current turn positions, fresh
  //     texts from the corpus.
  //   - `loadRecord` resets the attachment to null; the first post-
  //     resume turn rebuilds it.
  //   - Empty corpus → no attachment ever; the actor still thinks then
  //     speaks (the single-phase fallback is gone, 2026-09-03).
  //
  // Helpers used: `mkMoodDriver`, `mkRouterProvider`, `mkPartialCorpus`
  // (top of this describe block) and the file-level `mkProvider`.

  /**
   * Build a `CompletionEvent[]` script that produces a thought block
   * (iter 1) followed by a forced-speech block (iter 2) — the two LLM
   * calls of one Herta turn. Pass to `mkProvider` with
   * `scriptThoughts: true` so the thought script is consumed rather than
   * auto-answered.
   */
  function twoPhaseTurnScript(thoughtText: string, speechText: string) {
    return [
      [
        { type: "text-delta" as const, text: `${thoughtText}（/我 想）` },
        { type: "finish" as const, reason: "stop" as const },
      ],
      [
        { type: "text-delta" as const, text: `${speechText}（/我 说）` },
        { type: "finish" as const, reason: "stop" as const },
      ],
    ];
  }

  it("first turn creates an attachment at beforeBlockIndex=1 (empty starting record)", async () => {
    const actor = mkProvider(twoPhaseTurnScript("想想。", "好。"), {
      scriptThoughts: true,
    });
    const router = mkRouterProvider(["默认"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    expect(driver.getAttachedMetaThink()).toBeNull();
    await driver.runTurn("hi", new AbortController().signal);
    const attached = driver.getAttachedMetaThink();
    expect(attached).not.toBeNull();
    expect(attached!.state).toBe("默认");
    // Empty starting record → incoming user lands at index 0; the
    // think anchor sits AT that index so meta-pre-think renders
    // BEFORE the user message. Speech anchor is at the upcoming
    // speech position (after user + thought).
    expect(attached!.beforeThinkIndex).toBe(0);
    expect(attached!.beforeSpeakIndex).toBe(2);
    expect(attached!.preThinkText).toBe("DEFAULT_BLOB");
    expect(attached!.preSpeakText).toBe("DEFAULT_BLOB");
  });

  it("same-state second turn advances the think anchor but keeps the speak anchor", async () => {
    const actor = mkProvider(
      [
        ...twoPhaseTurnScript("一。", "好。"),
        ...twoPhaseTurnScript("二。", "嗯。"),
      ],
      { scriptThoughts: true },
    );
    const router = mkRouterProvider(["默认", "默认"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    await driver.runTurn("turn 1", new AbortController().signal);
    const firstAttachment = driver.getAttachedMetaThink();
    expect(firstAttachment).not.toBeNull();
    expect(firstAttachment!.beforeThinkIndex).toBe(0);
    expect(firstAttachment!.beforeSpeakIndex).toBe(2);

    await driver.runTurn("turn 2", new AbortController().signal);
    const secondAttachment = driver.getAttachedMetaThink();
    expect(secondAttachment).not.toBeNull();
    // Same state → same texts (corpus lookup by state).
    expect(secondAttachment!.state).toBe("默认");
    expect(secondAttachment!.preThinkText).toBe(firstAttachment!.preThinkText);
    expect(secondAttachment!.preSpeakText).toBe(firstAttachment!.preSpeakText);
    // THINK anchor ADVANCES — turn 1 produced 3 blocks (user,
    // thought, speech), so turn 2's user lands at index 3 and the
    // think anchor sits AT that index (meta renders before user).
    expect(secondAttachment!.beforeThinkIndex).toBe(3);
    expect(secondAttachment!.beforeThinkIndex).toBeGreaterThan(
      firstAttachment!.beforeThinkIndex,
    );
    // SPEAK anchor STICKY — still pointing at turn-1's speech
    // position (index 2). The speak preamble is a one-time voice
    // baseline at the mood's first speech, not repeated per turn.
    expect(secondAttachment!.beforeSpeakIndex).toBe(
      firstAttachment!.beforeSpeakIndex,
    );
  });

  it("state change creates a fresh attachment at the current turn's position", async () => {
    const actor = mkProvider(
      [
        ...twoPhaseTurnScript("一。", "好。"),
        ...twoPhaseTurnScript("二。", "嗯。"),
      ],
      { scriptThoughts: true },
    );
    const router = mkRouterProvider(["默认", "被烦版"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    await driver.runTurn("turn 1", new AbortController().signal);
    const firstAttachment = driver.getAttachedMetaThink()!;
    // First turn produces 3 record blocks: user, thought, speech.

    await driver.runTurn("turn 2", new AbortController().signal);
    const secondAttachment = driver.getAttachedMetaThink()!;

    expect(secondAttachment.state).toBe("被烦版");
    // After turn 1: record has 3 blocks. Turn 2's user lands at
    // index 3 (think anchor sits there, meta before user); thought
    // at 4, speech at 5 (speak anchor).
    expect(secondAttachment.beforeThinkIndex).toBe(3);
    expect(secondAttachment.beforeSpeakIndex).toBe(5);
    expect(secondAttachment.beforeThinkIndex).toBeGreaterThan(
      firstAttachment.beforeThinkIndex,
    );
    expect(secondAttachment.beforeSpeakIndex).toBeGreaterThan(
      firstAttachment.beforeSpeakIndex,
    );
    expect(secondAttachment.preThinkText).toBe("ANNOYED_BLOB");
  });

  it("speakAnchorPolicy 'refresh': think anchor advances every turn; speak anchor sticks for SPEAK_ANCHOR_REFRESH_INTERVAL turns then jumps forward", async () => {
    // 6 turns, all 默认, under the pre-ADR-0066 policy. With
    // SPEAK_ANCHOR_REFRESH_INTERVAL = 5:
    //   turn 1 → fresh attachment, counter=0, speak anchor=2
    //   turns 2-5 → counter increments to 4, anchor stays at 2
    //   turn 6 → counter reaches 5, speak anchor REFRESHES to turn 6's
    //            speech position (record.length + 2 = 15 + 2 = 17),
    //            counter resets to 0.
    // The think anchor advances every turn regardless.
    const scripts = [];
    for (let i = 0; i < 6; i++) {
      scripts.push(...twoPhaseTurnScript(`想${i}。`, `说${i}。`));
    }
    const actor = mkProvider(scripts, { scriptThoughts: true });
    const router = mkRouterProvider(Array(6).fill("默认"));
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
      speakAnchorPolicy: "refresh",
    });

    for (let n = 1; n <= 6; n++) {
      await driver.runTurn(`turn ${n}`, new AbortController().signal);
      const attached = driver.getAttachedMetaThink();
      expect(attached).not.toBeNull();
      expect(attached!.state).toBe("默认");
      expect(attached!.beforeThinkIndex).toBe((n - 1) * 3);
      if (n <= 5) {
        // Sticky at turn 1's first speech position.
        expect(attached!.beforeSpeakIndex).toBe(2);
      } else {
        // Refresh fired at turn 6 — anchor jumps to this turn's
        // speech position (after 5 turns × 3 blocks + user + thought
        // = 15 + 2 = 17).
        expect(attached!.beforeSpeakIndex).toBe(17);
      }
      // Texts stay the same across same-state turns (corpus lookup).
      expect(attached!.preThinkText).toBe("DEFAULT_BLOB");
      expect(attached!.preSpeakText).toBe("DEFAULT_BLOB");
    }
  });

  it("speakAnchorPolicy 'expire' (the default): after SPEAK_ANCHOR_REFRESH_INTERVAL same-state turns the speak preamble is dropped in place and nothing moves until the state changes", async () => {
    // 8 turns: 默认 ×7, then 被烦版. Under "expire" (passed explicitly,
    // and also what an omitted policy resolves to — ADR 0066):
    //   turns 1-5 → speak anchor at 2 with the text (as "refresh")
    //   turns 6-7 → anchor index UNCHANGED (2), text EMPTY — no jump
    //   turn 8    → state change: fresh anchor at the tail, text back
    // The think anchor advances every turn regardless.
    const scripts = [];
    for (let i = 0; i < 8; i++) {
      scripts.push(...twoPhaseTurnScript(`想${i}。`, `说${i}。`));
    }
    const actor = mkProvider(scripts, { scriptThoughts: true });
    const router = mkRouterProvider([...Array(7).fill("默认"), "被烦版"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
      speakAnchorPolicy: "expire",
    });

    for (let n = 1; n <= 8; n++) {
      await driver.runTurn(`turn ${n}`, new AbortController().signal);
      const attached = driver.getAttachedMetaThink();
      expect(attached).not.toBeNull();
      expect(attached!.beforeThinkIndex).toBe((n - 1) * 3);
      if (n <= 5) {
        expect(attached!.state).toBe("默认");
        expect(attached!.beforeSpeakIndex).toBe(2);
        expect(attached!.preSpeakText).toBe("DEFAULT_BLOB");
      } else if (n <= 7) {
        // Expired: the index stays where the run started, the text is gone.
        expect(attached!.state).toBe("默认");
        expect(attached!.beforeSpeakIndex).toBe(2);
        expect(attached!.preSpeakText).toBe("");
        expect(attached!.preThinkText).toBe("DEFAULT_BLOB");
      } else {
        // State change: a fresh anchor at this turn's speech position
        // (7 turns × 3 blocks + user + thought = 21 + 2 = 23).
        expect(attached!.state).toBe("被烦版");
        expect(attached!.beforeSpeakIndex).toBe(23);
        expect(attached!.preSpeakText).toBe("ANNOYED_BLOB");
      }
    }
  });

  it("loadRecord resets the attachment to null", async () => {
    const actor = mkProvider(twoPhaseTurnScript("想。", "好。"), {
      scriptThoughts: true,
    });
    const router = mkRouterProvider(["默认"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: mkPartialCorpus(),
    });
    await driver.runTurn("hi", new AbortController().signal);
    expect(driver.getAttachedMetaThink()).not.toBeNull();
    driver.loadRecord([]);
    expect(driver.getAttachedMetaThink()).toBeNull();
  });

  it("empty corpus → no attachment created, but the turn still thinks then speaks", async () => {
    const emptyCorpus: MetaThinkCorpus = {
      preThink: {
        默认: "",
        被烦版: "",
        教学版: "",
        被戳穿版: "",
        任务部署版: "",
        板砖代答版: "",
        被顶嘴版: "",
        倾听版: "",
      },
      preSpeak: {
        默认: "",
        被烦版: "",
        教学版: "",
        被戳穿版: "",
        任务部署版: "",
        板砖代答版: "",
        被顶嘴版: "",
        倾听版: "",
      },
    };
    // No preamble to splice, but the rhythm does not depend on one: the
    // turn still runs a thought call (auto-answered here) and then the
    // forced speech.
    const actor = mkProvider([
      [
        { type: "text-delta", text: "好。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const router = mkRouterProvider(["默认"]);
    const driver = mkMoodDriver({
      actorProvider: actor,
      routerProvider: router,
      corpus: emptyCorpus,
    });
    const record = await driver.runTurn("hi", new AbortController().signal);
    expect(driver.getAttachedMetaThink()).toBeNull();
    expect(record).toEqual([
      { kind: "user", text: "hi" },
      AUTO_THOUGHT_BLOCK,
      { kind: "herta", surface: "speech", text: "好。" },
    ]);
  });
});

describe("V2ActorDriver — the line of time (ADR 0095)", () => {
  const speech = (text: string): CompletionEvent[] => [
    { type: "text-delta", text: `${text}（/我 说）` },
    { type: "finish", reason: "stop" },
  ];
  /** A driver on a clock the test moves, and every prompt it sent. */
  function clocked(start: Date) {
    let now = start;
    const prompts: string[] = [];
    const inner = mkProvider(
      Array.from({ length: 12 }, (_, i) => speech(`答 ${i}`)),
    );
    const driver = new V2ActorDriver({
      ...(mkDriver(inner) as unknown as { deps: V2ActorDriverDeps }).deps,
      provider: {
        streamCompletion(req, signal) {
          prompts.push(req.prompt);
          return inner.streamCompletion(req, signal);
        },
      },
      clock: () => now,
      speculativeThought: true,
    });
    return {
      driver,
      prompts,
      set: (d: Date) => {
        now = d;
      },
    };
  }
  const whens = (record: TerminalRecord) =>
    record.flatMap((b) => (b.kind === "user" ? [b.when] : []));
  const signal = new AbortController().signal;

  it("marks the first message, not the next, and after three days says so; the prompts carry the line above the message and keep it", async () => {
    const t = clocked(new Date(2026, 11, 26, 14, 10));
    await t.driver.runTurn("在吗", signal);
    t.set(new Date(2026, 11, 26, 14, 20));
    await t.driver.runTurn("继续说", signal);
    t.set(new Date(2026, 11, 29, 14, 21));
    await t.driver.runTurn("我回来了", signal);
    const [first, second, third] = whens(t.driver.getRecord());
    expect(first?.local).toMatch(/^2026-12-26T14:10:00/);
    expect(first?.quietMinutes).toBeUndefined();
    expect(second).toBeUndefined();
    expect(third).toEqual({
      local: expect.stringMatching(/^2026-12-29T14:21:00/),
      quietMinutes: 3 * 24 * 60 + 1,
    });
    // One thought and one speech a turn: the speculative thought was asked
    // on the turn's own prompt, the line included, and adopted.
    expect(t.prompts).toHaveLength(6);
    const last = t.prompts.at(-1) ?? "";
    expect(last).toContain(
      "开拓者那边是 2026 年 12 月 26 日，周六，下午两点多。\n\n（开拓者 说）\n在吗",
    );
    expect(last).toContain(
      "通信窗口安静了三天。开拓者那边是 2026 年 12 月 29 日，周二，下午两点多。\n\n（开拓者 说）\n我回来了",
    );
    expect(last.split("开拓者那边是")).toHaveLength(3);
  });

  it("a turn taken back takes its line with it: the message sent in its place tells the silence again", async () => {
    const t = clocked(new Date(2026, 11, 26, 14, 10));
    await t.driver.runTurn("在吗", signal);
    t.set(new Date(2026, 11, 28, 14, 10));
    await t.driver.runTurn("我回来了", signal);
    t.driver.rewindLastUserTurn();
    t.set(new Date(2026, 11, 28, 14, 12));
    await t.driver.runTurn("我回来啦", signal);
    expect(whens(t.driver.getRecord())[1]).toEqual({
      local: expect.stringMatching(/^2026-12-28T14:12:00/),
      quietMinutes: 2 * 24 * 60 + 2,
    });
  });

  it("reads the silence before a reopened session's next message from the times on disk; a message run again keeps the time it came at, or none", async () => {
    const t = clocked(new Date(2026, 11, 26, 14, 10));
    const old: TerminalRecord = [
      {
        kind: "user",
        text: "在吗",
        at: new Date(2026, 11, 20, 14).toISOString(),
      },
      {
        kind: "herta",
        surface: "speech",
        text: "在。",
        at: new Date(2026, 11, 20, 14, 1).toISOString(),
      },
    ];
    t.driver.loadRecord(old);
    await t.driver.runTurn("我回来了", signal);
    expect(whens(t.driver.getRecord())[1]?.quietMinutes).toBe(6 * 24 * 60 + 9);
    const when = { local: "2026-12-20T14:00:00+08:00" };
    for (const kept of [{ when }, {}]) {
      t.driver.loadRecord([{ kind: "user", text: "在吗", ...kept }]);
      await t.driver.regenerateLastReply(signal);
      expect(t.driver.getRecord()[0]).toEqual({
        kind: "user",
        text: "在吗",
        ...kept,
      });
    }
  });

  it("without a clock no message carries a time", async () => {
    const d = mkDriver(mkProvider([speech("在。")]));
    await d.runTurn("在吗", signal);
    expect(whens(d.getRecord())).toEqual([undefined]);
  });
});

describe("V2ActorDriver — appendSystemNote (out-of-turn)", () => {
  function mkPersister(): {
    blocks: TerminalRecordBlock[];
    persister: V2RecordPersister;
  } {
    const blocks: TerminalRecordBlock[] = [];
    const persister = {
      sessionFile: "/tmp/fake.jsonl",
      appendBlock: (b: TerminalRecordBlock): void => {
        blocks.push(b);
      },
    } as unknown as V2RecordPersister;
    return { blocks, persister };
  }

  it("appends a system block to the record, persists it, and flushes the sink", () => {
    const { blocks, persister } = mkPersister();
    const flushed: TerminalRecord[] = [];
    const sink: ActorStreamingSink = {
      beginHertaStream: () => {},
      streamHertaToken: () => {},
      endHertaStream: () => {},
      flushBlocks: (record) => {
        flushed.push(record);
      },
    };
    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider: mkProvider([]),
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      persister,
      sink,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
    });

    driver.appendSystemNote("系统", "workspace → /x");

    const record = driver.getRecord();
    expect(record).toHaveLength(1);
    expect(record[record.length - 1]).toEqual({
      kind: "system",
      label: "系统",
      body: "workspace → /x",
    });
    // The block was persisted.
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({
      kind: "system",
      label: "系统",
      body: "workspace → /x",
    });
    // The sink was flushed with the full record (so the live UI sees it).
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.[flushed[0].length - 1]).toEqual({
      kind: "system",
      label: "系统",
      body: "workspace → /x",
    });
  });

  it("works without a persister or sink (both optional)", () => {
    const driver = mkDriver(mkProvider([]));
    driver.appendSystemNote("系统", "workspace → /y");
    expect(driver.getRecord()).toEqual([
      { kind: "system", label: "系统", body: "workspace → /y" },
    ]);
  });
});

describe("V2ActorDriver — state-out dump label", () => {
  it("emits 'state-out' with prompt + '---' + rawOutput when onPrompt is provided", async () => {
    const dumps: Array<{ label: string; body: string }> = [];
    const onPrompt = (label: string, body: string): void => {
      dumps.push({ label, body });
    };

    // Router emits "教学版" — distinct from the noop router's "不变" so we
    // can verify the rawOutput in the dump is the literal router response.
    const routerProvider: ProviderAdapter = {
      streamChat(): AsyncIterable<ProviderEvent> {
        return streamOf<ProviderEvent>([
          { type: "text-delta", text: "教学版" },
          { type: "finish", reason: "stop" },
        ]);
      },
    };

    const actorProvider = mkProvider([
      [
        { type: "text-delta", text: "好。" },
        { type: "finish", reason: "stop" },
      ],
    ]);

    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;

    const driver = new V2ActorDriver({
      provider: actorProvider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider,
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      onPrompt,
    });

    await driver.runTurn("讲讲归并排序", new AbortController().signal);

    const stateOut = dumps.find((d) => d.label === "state-out");
    expect(stateOut).toBeDefined();
    expect(stateOut!.body).toContain("\n\n---\n\n");
    const parts = stateOut!.body.split("\n\n---\n\n");
    expect(parts).toHaveLength(2);
    expect(parts[1]).toBe("教学版");
    // The `state` label still fires after `state-out`, with the resolved
    // mood name (the router emitted "教学版", which parses to "教学版").
    const stateResolved = dumps.find((d) => d.label === "state");
    expect(stateResolved).toBeDefined();
    expect(stateResolved!.body).toBe("教学版");
  });

  it("does not emit 'state-out' when the router throws", async () => {
    const dumps: Array<{ label: string; body: string }> = [];
    const onPrompt = (label: string, body: string): void => {
      dumps.push({ label, body });
    };

    const throwingRouter: ProviderAdapter = {
      streamChat() {
        throw new Error("router boom");
      },
    };

    const actorProvider = mkProvider([
      [
        { type: "text-delta", text: "好。" },
        { type: "finish", reason: "stop" },
      ],
    ]);

    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;

    const driver = new V2ActorDriver({
      provider: actorProvider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: throwingRouter,
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      onPrompt,
    });

    await driver.runTurn("hi", new AbortController().signal);

    const stateOut = dumps.find((d) => d.label === "state-out");
    expect(stateOut).toBeUndefined();
    // The `state` label still fires with the kept-default state.
    const stateResolved = dumps.find((d) => d.label === "state");
    expect(stateResolved).toBeDefined();
    expect(stateResolved!.body).toBe("默认");
  });
});

describe("V2ActorDriver — forceCompactNextTurn (one-shot)", () => {
  // The driver consumes the one-shot flag and passes it as the `forceCompact`
  // argument to `prepareTurnRecap` (called BEFORE intent-routing so the recap
  // hint fires at turn-start). We observe it by spying on `prepareTurnRecap`
  // and reading its 4th positional arg, and stub `runActorCompletionTurn` so
  // the real turn does not run.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mkForceCompactDriver(): V2ActorDriver {
    // The actor provider scripts are irrelevant — the spy replaces the real
    // turn implementation — but the driver still runs the router first, which
    // uses the noop router. Each spied call resolves to a minimal state so the
    // driver's post-turn bookkeeping (record assignment) does not throw.
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    return new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
    });
  }

  it("threads forceCompact=true into the NEXT turn's recap, then resets (one-shot)", async () => {
    // prepareTurnRecap(record, staticPrefix, rt, forceCompact, signal, notify)
    const recapSpy = vi.spyOn(recapRuntime, "prepareTurnRecap");
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state) => ({ record: state.record }),
    );

    const driver = mkForceCompactDriver();

    // Arm the one-shot flag, then drive a turn — recap must see forceCompact: true.
    driver.forceCompactNextTurn();
    await driver.runTurn("一", new AbortController().signal);

    // Drive a SECOND turn WITHOUT re-arming — the flag must be consumed.
    await driver.runTurn("二", new AbortController().signal);

    expect(recapSpy).toHaveBeenCalledTimes(2);
    expect(recapSpy.mock.calls[0]?.[3]).toBe(true);
    // One-shot: reset to false on the next turn.
    expect(recapSpy.mock.calls[1]?.[3]).toBe(false);
  });

  it("defaults to forceCompact false when never armed", async () => {
    const recapSpy = vi.spyOn(recapRuntime, "prepareTurnRecap");
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state) => ({ record: state.record }),
    );

    const driver = mkForceCompactDriver();
    await driver.runTurn("hi", new AbortController().signal);

    expect(recapSpy.mock.calls[0]?.[3]).toBe(false);
  });
});

describe("V2ActorDriver — recap dependency", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mkRecapRuntime(): RecapRuntime {
    return {
      config: {
        enabled: true,
        contextWindowTokens: 1_000_000,
        bufferFraction: 0.2,
        recentWindowTokens: 12_000,
        minRecentTurns: 4,
        maxRecentWindowTokens: 20_000,
        maxRecapChars: 1_500,
        maxBioChars: 1_000,
        rederiveEveryNAdvances: 6,
        maxConsecutiveRecapFailures: 3,
        breakerProbeEveryNSkips: 3,
        maxSummarizerInputTokens: 600_000,
      },
      guide: "",
      bio: "",
      summarize: async () => "",
      cacheRead: () => null,
      cacheWrite: () => {},
      consecutiveFailures: 0,
      skippedWhileOpen: 0,
    };
  }

  function mkRecapDriver(recap: RecapRuntime): V2ActorDriver {
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    return new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      recap,
    });
  }

  it("computes the recap from the configured runtime BEFORE the turn and threads it as precomputedRecap", async () => {
    // prepareTurnRecap(record, staticPrefix, rt, forceCompact, signal, notify)
    const recapSpy = vi.spyOn(recapRuntime, "prepareTurnRecap");
    const seen: Array<PreparedRecap | undefined> = [];
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state, _userText, deps) => {
        seen.push(deps.precomputedRecap);
        return { record: state.record };
      },
    );

    const recap = mkRecapRuntime();
    const driver = mkRecapDriver(recap);
    await driver.runTurn("一", new AbortController().signal);

    // The configured runtime is the 3rd positional arg to prepareTurnRecap…
    expect(recapSpy).toHaveBeenCalledTimes(1);
    expect(recapSpy.mock.calls[0]?.[2]).toBe(recap);
    // …and its result is threaded straight through to the turn (same object).
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(await recapSpy.mock.results[0]?.value);
  });

  it("runs the recap and the router CONCURRENTLY — the router is called while the recap is still pending (2026-09-03)", async () => {
    // The recap resolves only once the router has been called. Under the
    // old back-to-back order the router never ran before the recap settled,
    // so this turn would hang; the race below turns that hang into a
    // failure instead of a timeout.
    let routerCalled: () => void = () => {};
    const routerCalledPromise = new Promise<void>((resolve) => {
      routerCalled = resolve;
    });
    const order: string[] = [];
    vi.spyOn(recapRuntime, "prepareTurnRecap").mockImplementation(async () => {
      order.push("recap:start");
      const won = await Promise.race([
        routerCalledPromise.then(() => "router" as const),
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), 1000),
        ),
      ]);
      order.push(`recap:end(${won})`);
      return { recapBoundaryIndex: 0 };
    });
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state) => ({ record: state.record }),
    );
    const router: ProviderAdapter = {
      streamChat(): AsyncIterable<ProviderEvent> {
        order.push("router:called");
        routerCalled();
        return streamOf<ProviderEvent>([
          { type: "text-delta", text: "教学版" },
          { type: "finish", reason: "stop" },
        ]);
      },
    };
    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider: mkProvider([[{ type: "finish", reason: "stop" }]]),
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: router,
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      recap: mkRecapRuntime(),
    });
    await driver.runTurn("一", new AbortController().signal);
    // The recap was started first (its hint lands first on a compaction
    // turn), the router ran while it was pending, and the router's verdict
    // still applied.
    expect(order).toEqual([
      "recap:start",
      "router:called",
      "recap:end(router)",
    ]);
    expect(driver.getCurrentIntentState()).toBe("教学版");
  });

  it("a failing router still keeps the prior state while the recap runs (non-fatal, no unhandled rejection)", async () => {
    vi.spyOn(recapRuntime, "prepareTurnRecap").mockImplementation(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
      return { recapBoundaryIndex: 0 };
    });
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state) => ({ record: state.record }),
    );
    const router: ProviderAdapter = {
      streamChat(): AsyncIterable<ProviderEvent> {
        throw new Error("router unreachable");
      },
    };
    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    const driver = new V2ActorDriver({
      provider: mkProvider([[{ type: "finish", reason: "stop" }]]),
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: router,
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      recap: mkRecapRuntime(),
    });
    await expect(
      driver.runTurn("一", new AbortController().signal),
    ).resolves.toBeDefined();
    expect(driver.getCurrentIntentState()).toBe("默认");
  });

  it("rewind invalidates the recap sidecar only when the cut lands at/below the cached boundary", () => {
    const invalidate = vi.fn();
    const mk = (boundaryIndex: number): RecapRuntime => ({
      ...mkRecapRuntime(),
      cacheRead: () => ({
        boundaryIndex,
        recapText: "回忆",
        lang: "zh",
        advancesSinceRederive: 0,
      }),
      cacheInvalidate: invalidate,
    });

    // Rewind withdraws the last user turn (u2, h2) → new length 2; the
    // cached boundary 2 now points past the record → sidecar deleted.
    const stale = mkRecapDriver(mk(2));
    stale.loadRecord([
      { kind: "user", text: "u1" },
      { kind: "herta", surface: "speech", text: "h1" },
      { kind: "user", text: "u2" },
      { kind: "herta", surface: "speech", text: "h2" },
    ]);
    expect(stale.rewindLastUserTurn()).not.toBeNull();
    expect(invalidate).toHaveBeenCalledTimes(1);

    // Tail-only cut ABOVE the boundary: boundary 2 still indexes a user
    // block inside the shorter record → compacted span untouched → kept.
    invalidate.mockClear();
    const live = mkRecapDriver(mk(2));
    live.loadRecord([
      { kind: "user", text: "u1" },
      { kind: "herta", surface: "speech", text: "h1" },
      { kind: "user", text: "u2" },
      { kind: "herta", surface: "speech", text: "h2" },
      { kind: "user", text: "u3" },
      { kind: "herta", surface: "speech", text: "h3" },
    ]);
    expect(live.rewindLastUserTurn()).not.toBeNull();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("rewind drops a recap whose boundary the cut leaves on a steer (one predicate, review 2026-12-09)", () => {
    const invalidate = vi.fn();
    const driver = mkRecapDriver({
      ...mkRecapRuntime(),
      cacheRead: () => ({
        boundaryIndex: 2,
        recapText: "回忆",
        lang: "zh",
        advancesSinceRederive: 0,
      }),
      cacheInvalidate: invalidate,
    });
    driver.loadRecord([
      { kind: "user", text: "u1" },
      { kind: "herta", surface: "speech", text: "h1" },
      { kind: "user", text: "先别动", steer: true },
      { kind: "herta", surface: "speech", text: "好" },
      { kind: "user", text: "u3" },
      { kind: "herta", surface: "speech", text: "h3" },
    ]);
    expect(driver.rewindLastUserTurn()).not.toBeNull();
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("a block replaced behind the recap's boundary drops the recap; one after it keeps it (review 2026-12-09)", () => {
    const invalidate = vi.fn();
    const driver = mkRecapDriver({
      ...mkRecapRuntime(),
      cacheRead: () => ({
        boundaryIndex: 2,
        recapText: "回忆里有 a.md 的内容",
        lang: "zh",
        advancesSinceRederive: 0,
      }),
      cacheInvalidate: invalidate,
    });
    driver.loadRecord([
      { kind: "user", text: "u1" },
      { kind: "system", label: "系统", body: "附件 a.md" },
      { kind: "user", text: "u2" },
      { kind: "system", label: "系统", body: "附件 b.md" },
    ]);
    driver.replaceBlockAt(3, {
      kind: "system",
      label: "系统",
      body: "附件 b.md · 已移除",
    });
    expect(invalidate).not.toHaveBeenCalled();
    driver.replaceBlockAt(1, {
      kind: "system",
      label: "系统",
      body: "附件 a.md · 已移除",
    });
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("calls prepareTurnRecap with rt undefined when no recap runtime is configured", async () => {
    const recapSpy = vi.spyOn(recapRuntime, "prepareTurnRecap");
    const seen: Array<PreparedRecap | undefined> = [];
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state, _userText, deps) => {
        seen.push(deps.precomputedRecap);
        return { record: state.record };
      },
    );

    const driver = mkDriver(mkProvider([[{ type: "finish", reason: "stop" }]]));
    await driver.runTurn("一", new AbortController().signal);

    expect(recapSpy.mock.calls[0]?.[2]).toBeUndefined();
    // No runtime → prepareTurnRecap short-circuits to a no-op recap.
    expect(seen[0]).toEqual({ recapBoundaryIndex: 0 });
  });
});

describe("V2ActorDriver — interaction language (slice 4)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mkLangDriver(lang?: "zh" | "en"): V2ActorDriver {
    const provider = mkProvider([[{ type: "finish", reason: "stop" }]]);
    const noopRuntime: CodingAgentRuntime = {
      runBrief: async (brief: HertaToAgentBrief) => ({
        taskId: brief.taskId,
        status: "completed" as const,
        evidence: [],
        changedFiles: [],
        tests: [],
        permissions: [],
        residualRisks: [],
      }),
    } as unknown as CodingAgentRuntime;
    return new V2ActorDriver({
      provider,
      model: "test-model",
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => noopRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      ...(lang !== undefined ? { lang } : {}),
    });
  }

  it('threads lang: "en" into classifyIntent AND runActorCompletionTurn', async () => {
    const intentSpy = vi.spyOn(intentRouter, "classifyIntent");
    const seenLangs: Array<string | undefined> = [];
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state, _userText, deps) => {
        seenLangs.push(deps.lang);
        return { record: state.record };
      },
    );
    const driver = mkLangDriver("en");
    await driver.runTurn("hi", new AbortController().signal);
    expect(intentSpy).toHaveBeenCalledTimes(1);
    expect(intentSpy.mock.calls[0]?.[0]?.lang).toBe("en");
    expect(seenLangs).toEqual(["en"]);
  });

  it('defaults to "zh" at both call sites when lang is omitted (zh identity)', async () => {
    const intentSpy = vi.spyOn(intentRouter, "classifyIntent");
    const seenLangs: Array<string | undefined> = [];
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state, _userText, deps) => {
        seenLangs.push(deps.lang);
        return { record: state.record };
      },
    );
    const driver = mkLangDriver();
    await driver.runTurn("hi", new AbortController().signal);
    expect(intentSpy.mock.calls[0]?.[0]?.lang).toBe("zh");
    expect(seenLangs).toEqual(["zh"]);
  });
});

describe("V2ActorDriver — the prefix follows step events, never turns (ADR 0069 §1)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const PREFIX: StaticHertaPrefix = { bio: "[prefix]", env: "", fewShots: [] };

  /** Each turn's recap boundary, in order; the turn itself is stubbed and
   *  records the prefix it was handed. */
  function scriptTurns(boundaries: readonly number[]): {
    prefixes: StaticHertaPrefix[];
    recaps: Array<RecapRuntime | undefined>;
  } {
    const prefixes: StaticHertaPrefix[] = [];
    const recaps: Array<RecapRuntime | undefined> = [];
    let turn = 0;
    vi.spyOn(recapRuntime, "prepareTurnRecap").mockImplementation(
      async (_record, _prefix, rt) => {
        recaps.push(rt);
        const b = boundaries[turn] ?? 0;
        turn += 1;
        return { recapBoundaryIndex: b };
      },
    );
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state, userText, deps) => {
        prefixes.push(deps.staticPrefix);
        return {
          record: [
            ...state.record,
            { kind: "user", text: userText },
            { kind: "herta", surface: "speech", text: "嗯。" },
          ],
        };
      },
    );
    return { prefixes, recaps };
  }

  function mkStepDriver(
    rebuild: StaticPrefixRebuilder,
    extra: Partial<V2ActorDriverDeps> = {},
  ): V2ActorDriver {
    return new V2ActorDriver({
      provider: mkProvider([]),
      model: "test-model",
      staticPrefix: PREFIX,
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
      rebuildStaticPrefix: rebuild,
      prefixRecapBoundary: 0,
      ...extra,
    });
  }

  it("keeps the prefix while the recap boundary stays, and re-derives it once when a fold moves it", async () => {
    const { prefixes } = scriptTurns([0, 0, 2, 2]);
    const calls: Array<{ boundary: number; recordLength: number }> = [];
    const rebuilt: StaticHertaPrefix = {
      bio: "[prefix]",
      env: "",
      fewShots: ["废案 behind the fold"],
    };
    const driver = mkStepDriver(async ({ record, recapBoundaryIndex }) => {
      calls.push({
        boundary: recapBoundaryIndex,
        recordLength: record.length,
      });
      return rebuilt;
    });
    for (const text of ["一", "二", "三", "四"]) {
      await driver.runTurn(text, new AbortController().signal);
    }
    // One rebuild, at the fold — against the committed record (two turns of
    // two blocks), not the one with this turn's user block in it.
    expect(calls).toEqual([{ boundary: 2, recordLength: 4 }]);
    // The fold's own turn already reads the new prefix; the turns before it
    // read the one the session opened with.
    expect(prefixes).toEqual([PREFIX, PREFIX, rebuilt, rebuilt]);
  });

  it("re-derives on the first turn after a dream pass, and only that turn", async () => {
    scriptTurns([0, 0, 0]);
    let rebuilds = 0;
    const driver = mkStepDriver(async ({ current }) => {
      rebuilds += 1;
      return current;
    });
    await driver.runTurn("一", new AbortController().signal);
    expect(rebuilds).toBe(0);
    driver.markPrefixStale();
    await driver.runTurn("二", new AbortController().signal);
    await driver.runTurn("三", new AbortController().signal);
    expect(rebuilds).toBe(1);
  });

  it("a failed rebuild keeps the prefix and waits for the next step rather than retrying every turn", async () => {
    const { prefixes } = scriptTurns([2, 2, 2]);
    let attempts = 0;
    const driver = mkStepDriver(async () => {
      attempts += 1;
      throw new Error("narrative dir unreadable");
    });
    for (const text of ["一", "二", "三"]) {
      await driver.runTurn(text, new AbortController().signal);
    }
    expect(attempts).toBe(1);
    expect(prefixes).toEqual([PREFIX, PREFIX, PREFIX]);
  });

  it("rebindSession swaps the prefix, the recap runtime and the rebuilder together (the CLI's /resume)", async () => {
    const { prefixes, recaps } = scriptTurns([0, 0]);
    const recapA = { tag: "A" } as unknown as RecapRuntime;
    const recapB = { tag: "B" } as unknown as RecapRuntime;
    const prefixB: StaticHertaPrefix = {
      bio: "[prefix]",
      env: "",
      fewShots: ["B's corpus view"],
    };
    const driver = mkStepDriver(async ({ current }) => current, {
      recap: recapA,
    });
    await driver.runTurn("一", new AbortController().signal);
    driver.rebindSession({ staticPrefix: prefixB, recap: recapB });
    await driver.runTurn("二", new AbortController().signal);
    expect(recaps).toEqual([recapA, recapB]);
    expect(prefixes).toEqual([PREFIX, prefixB]);
  });
});

describe("V2ActorDriver.predictNextUserMessage (composer predictions, owner 2026-10-10)", () => {
  it("reads the last turns only — not Herta's prefix, not her thought (owner 2026-10-10)", async () => {
    const prompts: string[] = [];
    const base = mkProvider([
      [
        { type: "text-delta", text: "说吧。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", text: "写好了。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", text: "这么快？给我看看。（/开拓者 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const provider: CompletionProviderAdapter = {
      streamCompletion(req, signal) {
        prompts.push(req.prompt);
        return base.streamCompletion(req, signal);
      },
    };
    const driver = mkDriver(provider);
    // Nothing to predict before a turn has run.
    expect(
      await driver.predictNextUserMessage(new AbortController().signal),
    ).toBeNull();
    await driver.runTurn("在吗", new AbortController().signal);
    // One plain exchange: nothing to continue from, and no call.
    const before = prompts.length;
    expect(
      await driver.predictNextUserMessage(new AbortController().signal),
    ).toBeNull();
    expect(prompts).toHaveLength(before);
    await driver.runTurn("帮我写个小工具", new AbortController().signal);
    const predicted = await driver.predictNextUserMessage(
      new AbortController().signal,
    );
    expect(predicted).toBe("这么快？给我看看。");
    const prediction = prompts.at(-1) ?? "";
    expect(prediction.endsWith("（开拓者 说）\n")).toBe(true);
    expect(prediction).toContain(
      "（开拓者 说）\n帮我写个小工具\n（/开拓者 说）",
    );
    expect(prediction).toContain("（我 说）\n写好了。\n（/我 说）");
    // The turn's prompt began with Herta's static prefix and carried her
    // thought; the prediction carries neither.
    expect(prompts[0]?.startsWith("[prefix]")).toBe(true);
    expect(prediction).not.toContain("[prefix]");
    expect(prediction).not.toContain("想想看");
    // The record is untouched.
    expect(driver.getRecord().at(-1)).toMatchObject({
      kind: "herta",
      surface: "speech",
    });
  });

  it("carries her page on the Trailblazer from the prefix she reads (owner 2026-10-11)", async () => {
    const prompts: string[] = [];
    const base = mkProvider([
      [
        { type: "text-delta", text: "说吧。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", text: "写好了。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", text: "这么快？给我看看。（/开拓者 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const provider: CompletionProviderAdapter = {
      streamCompletion(req, signal) {
        prompts.push(req.prompt);
        return base.streamCompletion(req, signal);
      },
    };
    const driver = mkDriver(provider, undefined, [
      "### 记录：关于开拓者\n\n这小鬼总在深夜来，开口先问在吗。",
    ]);
    await driver.runTurn("在吗", new AbortController().signal);
    await driver.runTurn("帮我写个小工具", new AbortController().signal);
    await driver.predictNextUserMessage(new AbortController().signal);
    expect(prompts.at(-1)).toContain(
      "〔大黑塔在自己的记录里写过：\n这小鬼总在深夜来，开口先问在吗。〕",
    );
  });

  it("offers nothing once the record has moved on or been replaced", async () => {
    const driver = mkDriver(
      mkProvider([
        [
          { type: "text-delta", text: "好。（/我 说）" },
          { type: "finish", reason: "stop" },
        ],
      ]),
    );
    await driver.runTurn("在吗", new AbortController().signal);
    driver.appendSystemNote("系统", "工作区已切换");
    expect(
      await driver.predictNextUserMessage(new AbortController().signal),
    ).toBeNull();
    driver.loadRecord([]);
    expect(
      await driver.predictNextUserMessage(new AbortController().signal),
    ).toBeNull();
  });
});

describe("V2ActorDriver.predictNextUserMessage — its own model (ADR 0088 §17)", () => {
  it("asks the chat model its own choice names, and tells the outcome with that model", async () => {
    const asked: string[] = [];
    const told: [string, unknown][] = [];
    const turns = mkProvider([
      [
        { type: "text-delta", text: "说吧。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", text: "写好了。（/我 说）" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const chat: ProviderAdapter = {
      streamChat: (): AsyncIterable<ProviderEvent> =>
        streamOf<ProviderEvent>([
          { type: "text-delta", text: "这么快？给我看看。" },
          { type: "finish", reason: "stop" },
        ]),
    };
    const driver = new V2ActorDriver({
      provider: turns,
      model: "deepseek-v4-pro",
      predictionModel: () => "gpt-6.2-sol",
      predictionChat: (model) => {
        asked.push(model);
        return { provider: chat, form: "one-reply" };
      },
      onPredictionOutcome: (model, error) => told.push([model, error]),
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
    });
    await driver.runTurn("在吗", new AbortController().signal);
    await driver.runTurn("帮我写个小工具", new AbortController().signal);
    expect(
      await driver.predictNextUserMessage(new AbortController().signal),
    ).toBe("这么快？给我看看。");
    expect(asked).toEqual(["gpt-6.2-sol"]);
    expect(told).toEqual([["gpt-6.2-sol", null]]);
  });
});

describe("V2ActorDriver.predictNextUserMessage — not after the opening (owner 2026-10-10)", () => {
  it("a new session's opening line alone offers no prediction, and makes no call", async () => {
    let calls = 0;
    const driver = mkDriver({
      streamCompletion() {
        calls += 1;
        return streamOf<CompletionEvent>([{ type: "finish", reason: "stop" }]);
      },
    });
    await driver.playOpening(
      { kind: "herta", surface: "speech", text: "你来了。" },
      0,
    );
    expect(driver.getRecord().at(-1)).toMatchObject({ text: "你来了。" });
    expect(
      await driver.predictNextUserMessage(new AbortController().signal),
    ).toBeNull();
    expect(calls).toBe(0);
  });
});

describe("V2ActorDriver — a chat model's own window (ADR 0088 amendment 2026-12-12)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a turn on a chat model is held to that model's window; a completion turn to DeepSeek's", async () => {
    const seen: Array<number | undefined> = [];
    vi.spyOn(actorTurn, "runActorCompletionTurn").mockImplementation(
      async (state, _userText, deps) => {
        seen.push(deps.promptWindowTokens);
        return { record: state.record };
      },
    );
    const chat = {} as unknown as ProviderAdapter;
    let model = "claude-opus-5-5";
    const driver = new V2ActorDriver({
      provider: mkProvider([]),
      model: () => model,
      chat: (m) =>
        m.startsWith("claude-")
          ? { provider: chat, form: "speech-only", windowTokens: 606_060 }
          : undefined,
      chatHints: loadChatHints("zh"),
      staticPrefix: { bio: "[prefix]", env: "", fewShots: [] },
      bus: new InMemoryEventBus<AgentEvent>(),
      runtimeFactory: () => ({}) as unknown as CodingAgentRuntime,
      routerProvider: mkNoopRouter(),
      metaThinkCorpus: mkEmptyCorpusForHelper(),
    });
    await driver.runTurn("在吗", new AbortController().signal);
    model = "deepseek-v4-pro";
    await driver.runTurn("在吗", new AbortController().signal);
    expect(seen).toEqual([606_060, undefined]);
  });
});
