/**
 * The host's automatic dream pass, with the pass itself stubbed: what the
 * host hands it for the session open in the window (ADR 0069 §2), and what
 * it tells that session once the pass is done (ADR 0069 §1b).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TerminalRecordBlock, V2RecordPersister } from "@herta/core";
import { writeRecapCache } from "@herta/herta";
import {
  AdapterJsonClient,
  type DreamSessionInput,
  RealDeepSeekClient,
  type RunDreamPassResult,
} from "@herta/knowledge";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionImpl } from "./session.js";
import { createSessionHost } from "./session-host.js";
import { removeTmpDir } from "./testing/tmp-workspace.js";
import type {
  AppServerConfig,
  DreamStandDown,
  SessionModels,
} from "./types.js";

const pass = vi.hoisted(() => ({
  inputs: [] as DreamSessionInput[],
  lockBusy: false,
  /** The languages the pass was run for, in order. */
  langs: [] as string[],
  /** What the host's step-aside check said, asked at the pass's start. */
  yieldAtStart: [] as boolean[],
  /** Stands in for the user coming back while the pass runs. */
  duringPass: undefined as (() => void) | undefined,
  /** The client and the model each pass was handed. */
  clients: [] as unknown[],
  models: [] as (string | undefined)[],
  /** A line holding a key, as each pass's redactor writes it. */
  redacted: [] as (string | undefined)[],
  /** Stands in for the provider refusing a call of the pass. */
  refuse: false,
}));

vi.mock("@herta/knowledge", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@herta/knowledge")>();
  return {
    ...orig,
    runDreamPass: vi.fn(
      async (opts: {
        sessions: readonly DreamSessionInput[];
        lang?: string;
        shouldYield?: () => boolean;
        redact?: (text: string) => string;
        client: unknown;
        config?: { model?: string };
      }): Promise<RunDreamPassResult> => {
        pass.clients.push(opts.client);
        pass.models.push(opts.config?.model);
        pass.redacted.push(opts.redact?.(`key ${"sk-"}abcdefgh12345678ab`));
        if (pass.refuse) {
          // What the client records when a call is refused (it then throws,
          // and the pass aborts on it).
          (opts.client as { stopped: unknown }).stopped = {
            provider: "gemini",
            failure: "refusal",
          };
        }
        pass.inputs.push(...opts.sessions);
        pass.langs.push(opts.lang ?? "zh");
        pass.yieldAtStart.push(opts.shouldYield?.() ?? false);
        pass.duringPass?.();
        const yielded = opts.shouldYield?.() === true;
        return {
          promoted: 0,
          archived: 0,
          skipped: 0,
          considered: 0,
          reinforced: 0,
          reconsolidated: 0,
          echoReinforced: 0,
          seedsEvicted: 0,
          ...(pass.lockBusy ? { lockBusy: true } : {}),
          ...(yielded ? { yielded: true } : {}),
        };
      },
    ),
  };
});

const tmpDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  pass.inputs = [];
  pass.lockBusy = false;
  pass.langs = [];
  pass.yieldAtStart = [];
  pass.duringPass = undefined;
  pass.clients = [];
  pass.models = [];
  pass.redacted = [];
  pass.refuse = false;
  for (const d of tmpDirs.splice(0)) await removeTmpDir(d);
});

function mkConfig(): AppServerConfig {
  const root = mkdtempSync(join(tmpdir(), "herta-app-server-dream-pass-"));
  tmpDirs.push(root);
  return {
    workspaceRoot: root,
    transcriptDir: join(root, ".herta", "transcript", "v2"),
    projectMemoryDir: join(root, ".herta", "memory"),
    userMemoryDir: join(root, ".herta", "user-memory"),
    narrativeDir: join(root, ".herta", "narrative"),
    providers: {
      deepseekApiKey: "sk-test",
      actorModel: "deepseek-v4-base",
      backendModel: "deepseek-v4-chat",
      routerModel: "deepseek-flash",
    },
  };
}

/** Three exchanges: user blocks at 0, 2 and 4. */
function writeSession(
  cfg: AppServerConfig,
  sessionId: string,
  lang?: "zh" | "en",
): void {
  const persister = V2RecordPersister.forNewSession({
    sessionId,
    workspaceRoot: cfg.workspaceRoot,
    startedAt: new Date(),
    transcriptDir: cfg.transcriptDir,
    ...(lang !== undefined ? { lang } : {}),
  });
  const blocks: TerminalRecordBlock[] = [
    { kind: "user", text: "一" },
    { kind: "herta", surface: "speech", text: "嗯。" },
    { kind: "user", text: "二" },
    { kind: "herta", surface: "speech", text: "嗯。" },
    { kind: "user", text: "三" },
    { kind: "herta", surface: "speech", text: "嗯。" },
  ];
  for (const b of blocks) persister.appendBlock(b);
}

function runPass(host: unknown): Promise<void> {
  return (
    host as { runDreamPassDetached(): Promise<void> }
  ).runDreamPassDetached();
}

async function dreamable(
  input: DreamSessionInput | undefined,
): Promise<number | undefined> {
  if (input === undefined) throw new Error("session not handed to the pass");
  const record =
    typeof input.record === "function" ? await input.record() : input.record;
  return input.dreamableEnd?.(record);
}

describe("the host's dream pass and the open session (ADR 0069)", () => {
  it("dreams the open session only behind its recap boundary, and a closed one whole (§2)", async () => {
    const cfg = mkConfig();
    writeSession(cfg, "open-1");
    writeSession(cfg, "closed-1");
    // The open session's prompt compressed its first exchange.
    writeRecapCache(cfg.workspaceRoot, "open-1", {
      boundaryIndex: 2,
      recapText: "recap",
      lang: "zh",
      advancesSinceRederive: 0,
    });
    const host = createSessionHost(cfg);
    await host.openSession({ sessionId: "open-1" });
    await runPass(host);
    const open = pass.inputs.find((s) => s.sessionId === "open-1");
    const closed = pass.inputs.find((s) => s.sessionId === "closed-1");
    expect(await dreamable(open)).toBe(2);
    expect(await dreamable(closed)).toBeUndefined();
    // Judged when the pass loads the record: once the window closes the
    // session, it dreams as a closed one.
    await host.closeActiveSession();
    expect(await dreamable(open)).toBeUndefined();
    host.dispose();
  });

  it("hands the pass the redactor, so no dream is told a key (ADR 0036 amendment 2026-12-25)", async () => {
    const cfg = mkConfig();
    writeSession(cfg, "zh-1", "zh");
    const host = createSessionHost(cfg);
    await runPass(host);
    expect(pass.redacted).toEqual(["key [REDACTED:api_key]"]);
    host.dispose();
  });

  it("an open session with no recap yet has nothing dreamable (§2)", async () => {
    const cfg = mkConfig();
    writeSession(cfg, "open-1");
    const host = createSessionHost(cfg);
    await host.openSession({ sessionId: "open-1" });
    await runPass(host);
    expect(
      await dreamable(pass.inputs.find((s) => s.sessionId === "open-1")),
    ).toBe(0);
    await host.closeActiveSession();
    host.dispose();
  });

  it("steps the pass aside once the user acts in the window, and skips the other language's pass (finding 12)", async () => {
    const cfg = mkConfig();
    writeSession(cfg, "zh-1", "zh");
    writeSession(cfg, "en-1", "en");
    const host = createSessionHost(cfg);
    // A rewind, a search, a file opened in the viewer — the window reports
    // it while the zh pass is running.
    pass.duringPass = () => host.noteUserActivity?.();
    await runPass(host);
    expect(pass.yieldAtStart[0]).toBe(false);
    expect(pass.langs).toHaveLength(1);
    host.dispose();
  });

  it("tells the open session its prefix is stale after a pass, and not after one that could not take the lock (§1b)", async () => {
    const cfg = mkConfig();
    writeSession(cfg, "open-1");
    const host = createSessionHost(cfg);
    await host.openSession({ sessionId: "open-1" });
    const stale = vi.spyOn(SessionImpl.prototype, "markPrefixStale");
    await runPass(host);
    expect(stale).toHaveBeenCalledTimes(1);
    pass.lockBusy = true;
    await runPass(host);
    expect(stale).toHaveBeenCalledTimes(1);
    await host.closeActiveSession();
    host.dispose();
  });
});

describe("the dream pass's model (ADR 0088 amendment items 23, 28, 29)", () => {
  const withDream = (
    extra: Partial<AppServerConfig["providers"]>,
    onDreamStandDown?: (stop: DreamStandDown) => void,
  ): AppServerConfig => {
    const cfg = mkConfig();
    return {
      ...cfg,
      providers: { ...cfg.providers, ...extra },
      ...(onDreamStandDown !== undefined ? { onDreamStandDown } : {}),
    };
  };
  const modelsOf = (host: unknown): SessionModels =>
    (host as { models(): SessionModels }).models();

  it("runs on DeepSeek Pro by default, on the chosen GPT model through its adapter, and on Pro once that key is gone", async () => {
    const plain = withDream({});
    writeSession(plain, "s-1");
    const first = createSessionHost(plain);
    await runPass(first);
    expect(pass.models).toEqual(["deepseek-v4-pro"]);
    expect(pass.clients[0]).toBeInstanceOf(RealDeepSeekClient);
    first.dispose();

    const cfg = withDream({ dreamModel: "gpt-6.2-sol", openaiApiKey: "sk-oa" });
    writeSession(cfg, "s-1");
    const host = createSessionHost(cfg);
    await runPass(host);
    expect(pass.models.at(-1)).toBe("gpt-6.2-sol");
    expect(pass.clients.at(-1)).toBeInstanceOf(AdapterJsonClient);
    host.setProviderKey("openai", "");
    await runPass(host);
    expect(pass.models.at(-1)).toBe("deepseek-v4-pro");
    expect(pass.clients.at(-1)).toBeInstanceOf(RealDeepSeekClient);
    host.dispose();
  });

  it("a refusal ends the pass at once: no second language, the role back on Pro, and the desktop told why", async () => {
    const stops: DreamStandDown[] = [];
    const cfg = withDream(
      { dreamModel: "gemini-4-neon", geminiApiKey: "sk-gm" },
      (stop) => stops.push(stop),
    );
    writeSession(cfg, "zh-1", "zh");
    writeSession(cfg, "en-1", "en");
    const host = createSessionHost(cfg);
    pass.refuse = true;
    await runPass(host);
    expect(pass.langs).toHaveLength(1);
    expect(stops).toEqual([
      { model: "gemini-4-neon", provider: "gemini", failure: "refusal" },
    ]);
    expect(modelsOf(host).dreamModel).toBe("deepseek-v4-pro");
    // The next pass runs on Pro.
    pass.refuse = false;
    await runPass(host);
    expect(pass.models.at(-1)).toBe("deepseek-v4-pro");
    host.dispose();
  });
});

describe("dream for less and a choice that moves mid-pass (ADR 0088 amendment items 31, 33)", () => {
  const base = (): AppServerConfig => {
    const cfg = mkConfig();
    return {
      ...cfg,
      providers: {
        ...cfg.providers,
        dreamModel: "gpt-6.2-sol",
        openaiApiKey: "sk-oa",
      },
    };
  };

  it("a pass steps aside at its next episode once the model, its key or the switch changes, and the other language waits", async () => {
    const moves: ((host: ReturnType<typeof createSessionHost>) => void)[] = [
      (h) => h.setModels({ dreamModel: "gemini-4-neon" }),
      (h) => h.setProviderKey("openai", ""),
      (h) => h.setDreamCheaper?.(true),
    ];
    for (const move of moves) {
      const cfg = base();
      writeSession(cfg, "zh-1", "zh");
      writeSession(cfg, "en-1", "en");
      const host = createSessionHost(cfg);
      pass.langs = [];
      pass.duringPass = () => move(host);
      await runPass(host);
      expect(pass.langs).toHaveLength(1);
      host.dispose();
    }
  });

  it("the switch reaches the next pass's client", async () => {
    const cfg = base();
    writeSession(cfg, "s-1");
    const host = createSessionHost(cfg);
    await runPass(host);
    host.setDreamCheaper?.(true);
    await runPass(host);
    const cheaperOf = (c: unknown): boolean | undefined =>
      (c as { opts: { cheaper?: boolean } }).opts.cheaper;
    expect(cheaperOf(pass.clients[0])).toBe(false);
    expect(cheaperOf(pass.clients[1])).toBe(true);
    host.dispose();
  });

  it("on DeepSeek, no pass starts in a peak hour, and one under way steps aside when a peak hour begins", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const cfg = mkConfig();
      const cheap = { ...cfg, dream: { cheaper: true } };
      writeSession(cheap, "zh-1", "zh");
      writeSession(cheap, "en-1", "en");
      const host = createSessionHost(cheap);
      // Thursday 02:00 UTC: peak.
      vi.setSystemTime(new Date("2026-12-03T02:00:00Z"));
      await runPass(host);
      expect(pass.langs).toHaveLength(0);
      // Noon: off-peak, and the pass runs — until a peak hour begins.
      vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
      pass.duringPass = () =>
        vi.setSystemTime(new Date("2026-12-04T01:00:00Z"));
      await runPass(host);
      expect(pass.langs).toHaveLength(1);
      host.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
