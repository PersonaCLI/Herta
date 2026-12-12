import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CliDeps } from "./herta-knowledge.js";
import { planDreamRun, runKnowledgeCli } from "./herta-knowledge.js";

describe("planDreamRun", () => {
  it("estimates calls per candidate episode and flags over-budget", () => {
    const plan = planDreamRun({ episodeCount: 10, budgetCapUsd: 0.01 });
    expect(plan.estimatedCalls).toBeGreaterThan(10);
    expect(plan.withinBudget).toBe(false);
  });
  it("is within budget when the cap is generous or unset", () => {
    expect(planDreamRun({ episodeCount: 1 }).withinBudget).toBe(true);
  });
});

/** Write a minimal valid v0.2 session JSONL file so listSessions + readSessionFile can parse it. */
function writeMinimalSession(
  transcriptDir: string,
  sessionId: string,
  workspaceRoot: string,
  lang?: "zh" | "en",
): void {
  const header = JSON.stringify({
    _kind: "session_meta",
    version: 1,
    sessionId,
    startedAt: new Date().toISOString(),
    workspaceRoot,
    ...(lang !== undefined ? { lang } : {}),
  });
  const userBlock = JSON.stringify({ kind: "user", text: "test message" });
  writeFileSync(
    join(transcriptDir, `${sessionId}.jsonl`),
    `${header}\n${userBlock}\n`,
    "utf8",
  );
}

describe("dream --limit wires loadedSessions to runDreamPass", () => {
  let ws: string;
  let transcriptDir: string;

  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), "dream-cli-limit-"));
    transcriptDir = join(ws, ".herta", "transcript", "v2");
    mkdirSync(transcriptDir, { recursive: true });
    // Write 3 sessions so the full array has 3; with --limit 1 only 1 should reach runDreamPass.
    writeMinimalSession(transcriptDir, "sess-a", ws);
    writeMinimalSession(transcriptDir, "sess-b", ws);
    writeMinimalSession(transcriptDir, "sess-c", ws);
    process.env.HERTA_DEEPSEEK_API_KEY = "fake-key-for-test";
  });

  afterEach(() => {
    delete process.env.HERTA_DEEPSEEK_API_KEY;
    rmSync(ws, { recursive: true, force: true });
  });

  it("passes only 1 session to runDreamPass when --limit 1", async () => {
    const dreamPassSpy = vi.fn().mockResolvedValue({
      promoted: 0,
      skipped: 0,
      archived: 0,
      considered: 0,
    });
    const makeDeepSeekClient = vi.fn().mockReturnValue({ chatJson: vi.fn() });
    const deps: CliDeps = {
      runDreamPass: dreamPassSpy,
      makeDeepSeekClient,
    };

    const code = await runKnowledgeCli(
      ["dream", "--workspace", ws, "--limit", "1"],
      { cwd: ws, log: () => {}, err: () => {} },
      deps,
    );

    expect(code).toBe(0);
    expect(dreamPassSpy).toHaveBeenCalledTimes(1);
    const arg = dreamPassSpy.mock.calls[0]?.[0] as { sessions: unknown[] };
    expect(arg.sessions).toHaveLength(1);
  });
});

describe("dream groups sessions by header lang — one pass per language", () => {
  let ws: string;
  let transcriptDir: string;

  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), "dream-cli-lang-"));
    transcriptDir = join(ws, ".herta", "transcript", "v2");
    mkdirSync(transcriptDir, { recursive: true });
    writeMinimalSession(transcriptDir, "sess-zh-1", ws); // legacy: no lang → zh
    writeMinimalSession(transcriptDir, "sess-zh-2", ws, "zh");
    writeMinimalSession(transcriptDir, "sess-en-1", ws, "en");
    process.env.HERTA_DEEPSEEK_API_KEY = "fake-key-for-test";
  });

  afterEach(() => {
    delete process.env.HERTA_DEEPSEEK_API_KEY;
    rmSync(ws, { recursive: true, force: true });
  });

  it("runs a zh pass over zh+legacy sessions and an en pass over en sessions", async () => {
    const dreamPassSpy = vi.fn().mockResolvedValue({
      promoted: 0,
      reinforced: 0,
      reconsolidated: 0,
      skipped: 0,
      archived: 0,
      considered: 0,
    });
    const deps: CliDeps = {
      runDreamPass: dreamPassSpy,
      makeDeepSeekClient: vi.fn().mockReturnValue({ chatJson: vi.fn() }),
    };

    const code = await runKnowledgeCli(
      ["dream", "--workspace", ws],
      { cwd: ws, log: () => {}, err: () => {} },
      deps,
    );

    expect(code).toBe(0);
    expect(dreamPassSpy).toHaveBeenCalledTimes(2);
    const calls = dreamPassSpy.mock.calls.map(
      (c) =>
        c[0] as {
          lang?: string;
          runId: string;
          sessions: { sessionId: string }[];
        },
    );
    const zhPass = calls.find((c) => c.lang === "zh");
    const enPass = calls.find((c) => c.lang === "en");
    expect(zhPass?.sessions.map((s) => s.sessionId).sort()).toEqual([
      "sess-zh-1",
      "sess-zh-2",
    ]);
    expect(enPass?.sessions.map((s) => s.sessionId)).toEqual(["sess-en-1"]);
    // Distinct per-pass runIds (tmp-file / log namespacing).
    expect(zhPass?.runId).not.toBe(enPass?.runId);
  });

  it("an aborted pass in either language exits 4 but still runs the other", async () => {
    const dreamPassSpy = vi
      .fn()
      .mockResolvedValueOnce({
        promoted: 0,
        reinforced: 0,
        reconsolidated: 0,
        skipped: 0,
        archived: 0,
        considered: 0,
        aborted: "transport",
      })
      .mockResolvedValueOnce({
        promoted: 1,
        reinforced: 0,
        reconsolidated: 0,
        skipped: 0,
        archived: 0,
        considered: 1,
      });
    const deps: CliDeps = {
      runDreamPass: dreamPassSpy,
      makeDeepSeekClient: vi.fn().mockReturnValue({ chatJson: vi.fn() }),
    };

    const code = await runKnowledgeCli(
      ["dream", "--workspace", ws],
      { cwd: ws, log: () => {}, err: () => {} },
      deps,
    );

    expect(code).toBe(4);
    expect(dreamPassSpy).toHaveBeenCalledTimes(2);
  });
});

describe("dream --model: the pass on GPT or Gemini (ADR 0088 amendment items 23, 27–29)", () => {
  let ws: string;
  let transcriptDir: string;

  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), "dream-cli-model-"));
    transcriptDir = join(ws, ".herta", "transcript", "v2");
    mkdirSync(transcriptDir, { recursive: true });
    writeMinimalSession(transcriptDir, "sess-zh-1", ws, "zh");
    writeMinimalSession(transcriptDir, "sess-en-1", ws, "en");
  });

  afterEach(() => {
    rmSync(ws, { recursive: true, force: true });
  });

  const empty = {
    promoted: 0,
    reinforced: 0,
    reconsolidated: 0,
    skipped: 0,
    archived: 0,
    considered: 0,
  };

  it("runs the pass on the chosen model through its adapter, with the key from the env", async () => {
    const dreamPassSpy = vi.fn().mockResolvedValue(empty);
    const made: unknown[] = [];
    const deps: CliDeps = {
      runDreamPass: dreamPassSpy,
      env: { HERTA_OPENAI_API_KEY: "sk-oa" },
      makeAdapterClient: (o) => {
        made.push(o);
        return { stopped: null, chatJson: vi.fn() } as never;
      },
    };
    const code = await runKnowledgeCli(
      ["dream", "--workspace", ws, "--model", "gpt-6.2-sol"],
      { cwd: ws, log: () => {}, err: () => {} },
      deps,
    );
    expect(code).toBe(0);
    expect(made).toEqual([
      { model: "gpt-6.2-sol", keys: { openai: "sk-oa", gemini: "" } },
    ]);
    const arg = dreamPassSpy.mock.calls[0]?.[0] as {
      config: { model: string };
    };
    expect(arg.config.model).toBe("gpt-6.2-sol");
  });

  it("refuses a model the dream role does not take, and a missing key, before any call", async () => {
    const errs: string[] = [];
    const io = { cwd: ws, log: () => {}, err: (l: string) => errs.push(l) };
    const dreamPassSpy = vi.fn().mockResolvedValue(empty);
    for (const model of [
      "claude-opus-5-5",
      "gpt-6.1-terra",
      "deepseek-flash",
    ]) {
      expect(
        await runKnowledgeCli(
          ["dream", "--workspace", ws, "--model", model],
          io,
          {
            runDreamPass: dreamPassSpy,
          },
        ),
      ).toBe(2);
    }
    expect(
      await runKnowledgeCli(
        ["dream", "--workspace", ws, "--model", "gemini-4-neon"],
        io,
        { runDreamPass: dreamPassSpy, env: {} },
      ),
    ).toBe(3);
    expect(errs.at(-1)).toContain("HERTA_GEMINI_API_KEY");
    expect(dreamPassSpy).not.toHaveBeenCalled();
  });

  it("a refusal stops the pass: the other language's pass is not sent, and the exit says why", async () => {
    const errs: string[] = [];
    const client = { stopped: null as unknown, chatJson: vi.fn() };
    const dreamPassSpy = vi.fn().mockImplementation(async () => {
      client.stopped = { provider: "openai", failure: "refusal" };
      return { ...empty, aborted: "dream: LLM call failed: declined" };
    });
    const code = await runKnowledgeCli(
      ["dream", "--workspace", ws, "--model", "gpt-6.3-astra"],
      { cwd: ws, log: () => {}, err: (l) => errs.push(l) },
      {
        runDreamPass: dreamPassSpy,
        env: { HERTA_OPENAI_API_KEY: "sk-oa" },
        makeAdapterClient: () => client as never,
      },
    );
    expect(code).toBe(4);
    expect(dreamPassSpy).toHaveBeenCalledTimes(1);
    expect(errs.at(-1)).toMatch(/openai declined a request; the pass stopped/);
  });

  it("the cost cap prices the model the pass runs on (item 29)", () => {
    const pro = planDreamRun({ episodeCount: 10, model: "deepseek-v4-pro" });
    const astra = planDreamRun({ episodeCount: 10, model: "gpt-6.3-astra" });
    const hydrogen = planDreamRun({
      episodeCount: 10,
      model: "gemini-4-hydrogen",
    });
    expect(astra.estimatedUsd).toBeGreaterThan(pro.estimatedUsd);
    expect(hydrogen.estimatedUsd).toBeLessThan(pro.estimatedUsd);
    expect(
      planDreamRun({
        episodeCount: 10,
        model: "gpt-6.3-astra",
        budgetCapUsd: 1,
      }).withinBudget,
    ).toBe(false);
  });
});

describe("dream --cheaper (ADR 0088 amendment items 30, 31)", () => {
  let ws: string;
  let transcriptDir: string;

  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), "dream-cli-cheaper-"));
    transcriptDir = join(ws, ".herta", "transcript", "v2");
    mkdirSync(transcriptDir, { recursive: true });
    writeMinimalSession(transcriptDir, "sess-zh-1", ws, "zh");
    process.env.HERTA_DEEPSEEK_API_KEY = "fake-key-for-test";
  });

  afterEach(() => {
    delete process.env.HERTA_DEEPSEEK_API_KEY;
    rmSync(ws, { recursive: true, force: true });
  });

  const empty = {
    promoted: 0,
    reinforced: 0,
    reconsolidated: 0,
    skipped: 0,
    archived: 0,
    considered: 0,
  };

  it("on DeepSeek, refuses a peak hour and names the next off-peak one; off-peak it runs and steps aside when a peak hour begins", async () => {
    const errs: string[] = [];
    const io = { cwd: ws, log: () => {}, err: (l: string) => errs.push(l) };
    const dreamPassSpy = vi.fn().mockResolvedValue(empty);
    let now = new Date("2026-12-03T02:30:00Z"); // Thursday, peak
    const deps: CliDeps = {
      runDreamPass: dreamPassSpy,
      makeDeepSeekClient: vi.fn().mockReturnValue({ chatJson: vi.fn() }),
      now: () => now,
    };
    expect(
      await runKnowledgeCli(
        ["dream", "--workspace", ws, "--cheaper"],
        io,
        deps,
      ),
    ).toBe(2);
    expect(errs.at(-1)).toContain("2026-12-03T04:00:00.000Z");
    expect(dreamPassSpy).not.toHaveBeenCalled();

    now = new Date("2026-12-03T12:00:00Z");
    expect(
      await runKnowledgeCli(
        ["dream", "--workspace", ws, "--cheaper"],
        io,
        deps,
      ),
    ).toBe(0);
    const arg = dreamPassSpy.mock.calls[0]?.[0] as {
      shouldYield?: () => boolean;
    };
    expect(arg.shouldYield?.()).toBe(false);
    now = new Date("2026-12-04T06:30:00Z"); // Friday, peak
    expect(arg.shouldYield?.()).toBe(true);
  });

  it("on GPT or Gemini, hands the cheaper tier to the client", async () => {
    const made: unknown[] = [];
    const code = await runKnowledgeCli(
      ["dream", "--workspace", ws, "--model", "gemini-4-carbon", "--cheaper"],
      { cwd: ws, log: () => {}, err: () => {} },
      {
        runDreamPass: vi.fn().mockResolvedValue(empty),
        env: { HERTA_GEMINI_API_KEY: "sk-gm" },
        makeAdapterClient: (o) => {
          made.push(o);
          return { stopped: null, chatJson: vi.fn() } as never;
        },
      },
    );
    expect(code).toBe(0);
    expect(made).toEqual([
      {
        model: "gemini-4-carbon",
        keys: { openai: "", gemini: "sk-gm" },
        cheaper: true,
      },
    ]);
  });
});
