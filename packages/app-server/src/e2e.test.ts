/**
 * End-to-end scripted turn for @herta/app-server (Task 9, v0.3 Slice 2).
 *
 * Full @板砖 dispatch path:
 *   submitText("写一行到 a.ts")
 *     → actor emits herta block containing @板砖
 *     → backend bridge fires → backend calls the editor's create
 *     → RulePermissionEngine.check() → OverlayAskResolver.present() suspends
 *     → OverlayEvent { kind: "pending" } emitted
 *     → test resolves allow → backend writes a.ts
 *     → actor emits verdict herta block
 *     → turn.lifecycle finished
 *
 * Assertions:
 *   - Record sequence: user block, herta(thought), herta(@板砖) block, system
 *     blocks (系统 + 差分协处理器), herta(thought), herta(verdict) block —
 *     every main-loop speech is preceded by its thought (the always-think
 *     rhythm, 2026-09-03). No beat: a diff is progress, not a checkpoint
 *     (ADR 0085 step 4).
 *   - Exactly one OverlayEvent pending + one resolved.
 *   - TurnLifecycle started then finished (no failed).
 *   - JSONL on disk: header + one line per block committed by submitText.
 *   - a.ts was actually written to the tmpdir workspace.
 *
 * Emission model (post 2026-06-01 canonical-diff-sink fix):
 *   - All blocks reach record subscribers via BusActorStreamingSink.flushBlocks
 *     called at every block-append site in the actor turn + @板砖 bridge.
 *   - Blocks are emitted in canonical order (same as session.record / JSONL).
 *   - Each block is emitted exactly once — no double-emission window.
 */

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readUndoIndex, undoSegments, undoStoreDir } from "@herta/core";
import { findBash } from "@herta/tools";
import { describe, expect, it } from "vitest";
import { SessionImpl } from "./session.js";
import {
  stubChatProvider,
  stubCompletionProvider,
} from "./testing/stub-providers.js";
import type { AppServerConfig, OverlayEvent, RecordEvent } from "./types.js";

// ── helpers ──────────────────────────────────────────────────────────────────

/** A completion adapter that throws on every call — a plain provider failure
 *  (bad key / 402 / dropped connection), NOT an abort. */
function throwingCompletionProvider(): {
  streamCompletion: () => AsyncIterable<never>;
} {
  return {
    streamCompletion(): AsyncIterable<never> {
      // biome-ignore lint/correctness/useYield: throw-only stream — the generator exists to raise from inside the async-iteration protocol
      return (async function* (): AsyncGenerator<never> {
        throw new Error("provider exploded (402 Insufficient Balance)");
      })();
    },
  };
}

function mkConfig(): AppServerConfig {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "herta-e2e-test-")));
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

/**
 * Build a fully-wired SessionImpl for the e2e test.
 *
 * Actor (completion) provider — two scripted speeches; the thought prompt
 * ahead of each main-loop speech is auto-answered by the stub:
 *   Speech 1: Herta's first speech contains @板砖, triggering the bridge.
 *   Speech 2: After the bridge completes, Herta emits a verdict. The patch
 *             preview earns no beat (ADR 0085 step 4: checkpoints only).
 *
 * Backend (chat) provider — two scripted turns:
 *   Turn 1: the editor's `create` for a.ts. This hits the
 *           RulePermissionEngine (the editor's rule is set up by
 *           SessionImpl.create), which emits patch.preview on the bus and
 *           returns kind:"ask". The OverlayAskResolver suspends until the
 *           test calls resolveApproval.
 *   Turn 2: after approval, "done." text response.
 */
async function mkE2eSession(
  cfg: AppServerConfig,
  opts: {
    /** The backend's first call, in place of the scripted write. */
    readonly backendCall?: {
      readonly id: string;
      readonly tool: string;
      readonly input: unknown;
    };
    /** The automatic reviewer's model (ADR 0075). */
    readonly review?: import("@herta/core").ProviderAdapter;
  } = {},
): Promise<{
  session: SessionImpl;
  cleanup: () => Promise<void>;
}> {
  const { V2RecordPersister } = await import("@herta/core");
  const { randomUUID } = await import("node:crypto");
  const sessionId = randomUUID();

  const persister = V2RecordPersister.forNewSession({
    sessionId,
    workspaceRoot: cfg.workspaceRoot,
    startedAt: new Date(),
    transcriptDir: cfg.transcriptDir,
  });

  // Actor: completion provider. The prompt forces the surface (`（我 想）` for
  // the thought phase, `（我 说）` for the speech), so a script is just the
  // body plus its close tag. @板砖 inside the first speech body triggers
  // invokeBanzhuanBridge. The second is the verdict: the editor's
  // rule's patch.preview is progress, and earns no beat (ADR 0085 step 4).
  // After the bridge completes, the main loop thinks again and speaks it.
  const actorStub = stubCompletionProvider([
    {
      // Speech 1: Herta delegates to 板砖.
      deltas: ["@板砖 写一行到 a.ts。（/我 说）"],
      stopReason: "stop",
    },
    {
      // Speech 2: Main loop verdict after bridge completes.
      deltas: ["写完了，一行加进去了。（/我 说）"],
      stopReason: "stop",
    },
  ]);

  // Backend: chat provider.
  // Turn 1: model calls the editor's create. The permission rule fires (ask),
  //         bridge suspends at OverlayAskResolver.present().
  // Turn 2: after approval, model says done.
  const backendStub = stubChatProvider([
    {
      events: [
        {
          type: "tool-call-request",
          call: (opts.backendCall as never) ?? {
            id: "wf1",
            tool: "str_replace_editor",
            input: {
              command: "create",
              path: join(cfg.workspaceRoot, "a.ts"),
              file_text: "export const a = 1;\n",
            },
          },
        },
        { type: "finish", reason: "tool_calls" },
      ],
    },
    {
      events: [
        { type: "text-delta", text: "done." },
        { type: "finish", reason: "stop" },
      ],
    },
  ]);

  const session = await SessionImpl.create({
    sessionId,
    workspaceRoot: cfg.workspaceRoot,
    effectiveWorkspace: cfg.workspaceRoot,
    isDefaultWorkspace: false,
    config: cfg,
    persister,
    deps: {
      providerOverrides: {
        actor: actorStub,
        backend: backendStub,
        // No network in tests: without a title override, a successful turn's
        // fire-and-forget title generation makes a REAL DeepSeek call. The
        // empty stub throws on call; title gen is best-effort → title null.
        title: stubChatProvider([]),
        ...(opts.review !== undefined ? { review: opts.review } : {}),
      },
      staticPrefixOverride: { bio: "[test-bio]", env: "", fewShots: [] },
      // M-prompts-1: the compiled assets are ALWAYS present now, so the
      // scripted-provider posture must opt out explicitly — an empty
      // meta-think corpus splices no preamble, no supervisor, and no
      // opening seed (the stub scripts count exact provider calls).
      metaThinkOverride: emptyMetaThinkCorpus(),
      supervisorReferenceOverride: "",
      openingOverride: null,
    },
  });

  return {
    session,
    cleanup: () => session.close(),
  };
}

function emptyMetaThinkCorpus(): import("@herta/herta").MetaThinkCorpus {
  const empty = {
    默认: "",
    被烦版: "",
    教学版: "",
    被戳穿版: "",
    任务部署版: "",
    板砖代答版: "",
    被顶嘴版: "",
    倾听版: "",
  };
  return { preThink: { ...empty }, preSpeak: { ...empty } };
}

// Every case in this file builds a whole SessionImpl and runs a real turn
// against a tmpdir workspace: the backend and actor stacks, the voice catalogs
// looked for under a `data/voice` the tmp workspace does not have, the JSONL
// header; then the turn flushes the user block to disk, the record is
// reconciled after the provider throws, the `turn_end` meta line is appended,
// and a rewind truncates the file / the regenerate check reads it back. All
// real disk I/O; creation also fires the repository card's six git queries at
// the workspace (fire-and-forget — never awaited here). No timer, delay or
// awaited child process is on the path, so fake timers cannot make it
// deterministic; the budget is what the test assumed. The turn_end case ran
// 5.96 s under root `pnpm test` contention (~380 s on this machine) against
// vitest's 5 s default — ~0.5 s alone (1.8 s cold, as the file's first case).
// Its sibling shares the fixture, and the scripted e2e turn runs 0.9–1.3 s
// alone under what was a 15 s bound — within the same slowdown's reach — so
// all three share one bound. Bounded rather than open: a session that never
// settles must still fail, not hang the suite.
const SESSION_TEST_TIMEOUT_MS = 30_000;

// ── test ─────────────────────────────────────────────────────────────────────

describe("failed turn — record re-alignment (audit 2026-07-24, H1)", () => {
  /**
   * A plain provider throw lands AFTER the actor flushed the user block, so
   * the block is on the user's screen and in the JSONL — but the driver
   * reverts to its pre-turn record. Pre-fix the three copies stayed split for
   * the rest of the session, and `rewindLastTurn` (index from the DRIVER,
   * truncation against the DISK) then withdrew the PREVIOUS turn and deleted
   * the failed message with it. The session now adopts the flushed record.
   */
  async function mkFailingSession(cfg: AppServerConfig): Promise<SessionImpl> {
    const { V2RecordPersister } = await import("@herta/core");
    const { randomUUID } = await import("node:crypto");
    const sessionId = randomUUID();
    return SessionImpl.create({
      sessionId,
      workspaceRoot: cfg.workspaceRoot,
      effectiveWorkspace: cfg.workspaceRoot,
      isDefaultWorkspace: false,
      config: cfg,
      persister: V2RecordPersister.forNewSession({
        sessionId,
        workspaceRoot: cfg.workspaceRoot,
        startedAt: new Date(),
        transcriptDir: cfg.transcriptDir,
      }),
      deps: {
        providerOverrides: {
          actor: throwingCompletionProvider() as never,
          backend: stubChatProvider([]),
          title: stubChatProvider([]),
        },
        staticPrefixOverride: { bio: "[test-bio]", env: "", fewShots: [] },
        metaThinkOverride: emptyMetaThinkCorpus(),
        supervisorReferenceOverride: "",
        openingOverride: null,
      },
    });
  }

  it(
    "records a turn_end marker so a failed turn is not mistaken for a crash (H1.6)",
    async () => {
      const cfg = mkConfig();
      const session = await mkFailingSession(cfg);
      try {
        await expect(session.submitText("这条会失败")).rejects.toThrow();
        // The record ends on a user block — byte-identical to a crash-orphaned
        // session. What distinguishes them is the recorded ending.
        const { readFileSync: read } = await import("node:fs");
        const { join: j } = await import("node:path");
        const { readdirSync } = await import("node:fs");
        const file = readdirSync(cfg.transcriptDir).find((f) =>
          f.endsWith(".jsonl"),
        );
        expect(file).toBeDefined();
        const lines = read(j(cfg.transcriptDir, file as string), "utf8")
          .split("\n")
          .filter((l) => l.length > 0)
          .map((l) => JSON.parse(l) as Record<string, unknown>);
        const ends = lines.filter((l) => l._kind === "turn_end");
        expect(ends).toHaveLength(1);
        expect(ends[0]?.outcome).toBe("failed");
        // And the marker is a META line — block indices (rewind, topic anchors,
        // the sink cursor) are unaffected.
        const blocks = lines.filter((l) => l._kind === undefined);
        expect(blocks.filter((b) => b.kind === "user")).toHaveLength(1);

        // Resume-recovery must now REFUSE to regenerate: this turn ended, it
        // did not crash. Pre-fix the trailing user block alone re-ran it.
        await session.regenerateLastReplyIfOrphaned();
        expect(session.record.filter((b) => b.kind === "herta")).toHaveLength(
          0,
        );
      } finally {
        await session.close();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "keeps the failed user block in the driver's record, so rewind targets IT",
    async () => {
      const cfg = mkConfig();
      const session = await mkFailingSession(cfg);
      try {
        await expect(session.submitText("这条会失败")).rejects.toThrow();

        // The block the user is looking at (and that disk holds) is now also
        // the driver's — all three copies agree.
        const record = session.record;
        const users = record.filter((b) => b.kind === "user");
        expect(users).toHaveLength(1);
        expect(users[0]).toMatchObject({ kind: "user", text: "这条会失败" });

        // Rewind therefore withdraws the FAILED turn, not the one before it.
        const res = await session.rewindLastTurn();
        expect(res.ok).toBe(true);
        if (res.ok) expect(res.userText).toBe("这条会失败");
        expect(session.record.filter((b) => b.kind === "user")).toHaveLength(0);
      } finally {
        await session.close();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );
});

describe("@herta/app-server — the dispatch's writes reach the session's undo store (ADR 0074 §1)", () => {
  it(
    "the scripted create is kept under a segment named by the record length at dispatch",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        const overlayConsumer = (async () => {
          for await (const ev of session.subscribeOverlay()) {
            if (ev.kind === "pending") {
              const overlay = ev.overlay as { requestId: string };
              session
                .resolveApproval({
                  requestId: overlay.requestId,
                  decision: "allow",
                })
                .catch(() => undefined);
            }
            if (ev.kind === "resolved") break;
          }
        })();
        const turnConsumer = (async () => {
          for await (const ev of session.subscribeTurnLifecycle()) {
            if (ev.kind === "finished" || ev.kind === "failed") break;
          }
        })();
        await session.submitText("写一行到 a.ts");
        await Promise.all([overlayConsumer, turnConsumer]);

        const [segment] = undoSegments(
          await readUndoIndex(
            undoStoreDir(cfg.transcriptDir, session.sessionId),
          ),
        );
        expect(segment).toBeDefined();
        // The dispatch began after the user's block: its key is past it.
        const userAt = session.record.findIndex((b) => b.kind === "user");
        expect(segment?.at).toBeGreaterThan(userAt);
        expect(segment?.writes).toEqual([
          {
            path: expect.stringMatching(/a\.ts$/),
            before: null,
            after: expect.any(String),
          },
        ]);
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );
});

/** Run the scripted turn to its end, approving its write. `whilePending`
 *  runs while the turn waits on that approval — inside the turn. */
async function runScriptedTurn(
  session: SessionImpl,
  whilePending?: () => Promise<void>,
): Promise<void> {
  const overlayConsumer = (async () => {
    for await (const ev of session.subscribeOverlay()) {
      if (ev.kind === "pending") {
        await whilePending?.();
        const overlay = ev.overlay as { requestId: string };
        session
          .resolveApproval({ requestId: overlay.requestId, decision: "allow" })
          .catch(() => undefined);
      }
      if (ev.kind === "resolved") break;
    }
  })();
  const turnConsumer = (async () => {
    for await (const ev of session.subscribeTurnLifecycle()) {
      if (ev.kind === "finished" || ev.kind === "failed") break;
    }
  })();
  await session.submitText("写一行到 a.ts");
  await Promise.all([overlayConsumer, turnConsumer]);
}

describe("@herta/app-server — taking the latest turn's edits back (ADR 0074 §3–§4)", () => {
  it(
    "undo from the card: the created file goes, one 系统 line says so, and the offer goes with it",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        const offers: boolean[] = [];
        let offered!: () => void;
        const firstOffer = new Promise<void>((r) => {
          offered = r;
        });
        const offerConsumer = (async () => {
          for await (const ev of session.subscribeUndo()) {
            offers.push(ev.undoable);
            offered();
            if (offers.length === 2) break;
          }
        })();
        await runScriptedTurn(session);
        const file = join(cfg.workspaceRoot, "a.ts");
        expect(existsSync(file)).toBe(true);
        // The offer is worked out as the turn lets go of the session, like
        // the 继续 offer: the event, not the moment the turn ends, says so.
        await firstOffer;
        expect(session.undoable).toBe(true);
        const before = session.record.length;

        const r = await session.undoLastTurnEdits("latest");
        expect(r).toMatchObject({
          ok: true,
          files: [{ path: "a.ts", result: "deleted" }],
        });
        expect(existsSync(file)).toBe(false);
        expect(session.record).toHaveLength(before + 1);
        const line = session.record.at(-1);
        expect(line).toMatchObject({
          kind: "system",
          label: "系统",
          digest: {
            kind: "undo",
            files: [{ path: "a.ts", result: "deleted" }],
          },
        });
        expect((line as { body: string }).body).toContain("撤销");
        expect((line as { body: string }).body).toContain("a.ts");
        expect(session.undoable).toBe(false);
        await offerConsumer;
        expect(offers).toEqual([true, false]);

        // Done once: nothing left to take back.
        expect(await session.undoLastTurnEdits("latest")).toEqual({
          ok: false,
          reason: "nothing_to_undo",
        });
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "a file changed since 板砖 wrote it is left alone, and the line names it",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        const file = join(cfg.workspaceRoot, "a.ts");
        writeFileSync(file, "the 开拓者's own line\n");
        const r = await session.undoLastTurnEdits("latest");
        expect(r).toMatchObject({
          ok: true,
          files: [{ path: "a.ts", result: "changed_since" }],
        });
        expect(readFileSync(file, "utf8")).toBe("the 开拓者's own line\n");
        const body = (session.record.at(-1) as { body: string }).body;
        expect(body).toContain("a.ts");
        expect(body).toContain("此后已修改");
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "not while a turn runs",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        let during: unknown;
        await runScriptedTurn(session, async () => {
          during = await session.undoLastTurnEdits("latest");
        });
        expect(during).toEqual({ ok: false, reason: "turn_in_progress" });
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "a send while the undo runs waits for it: the undo's line goes in before the message, not inside its turn (release review 2026-10-13)",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        // Same tick: the undo has passed its guard and is restoring when the
        // send arrives.
        const undo = session.undoLastTurnEdits("latest");
        // The script has nothing more to say; the turn may fail — the send
        // happened all the same.
        const send = session.submitText("下一句").catch(() => undefined);
        expect(await undo).toMatchObject({ ok: true });
        await send;
        const record = session.record;
        const undoAt = record.findIndex(
          (b) =>
            b.kind === "system" &&
            (b as { digest?: { kind?: string } }).digest?.kind === "undo",
        );
        const sentAt = record.findIndex(
          (b) => b.kind === "user" && b.text === "下一句",
        );
        expect(undoAt).toBeGreaterThan(-1);
        expect(sentAt).toBeGreaterThan(undoAt);
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "closing waits for an undo in flight, so a delete after it cannot race the undo's writes (review 2026-12-09)",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        let landed = false;
        // Same tick: the undo has passed its guard when the close arrives —
        // the delete's order (close, then remove the files).
        const undo = session.undoLastTurnEdits("latest").then((r) => {
          landed = true;
          return r;
        });
        await session.close();
        expect(landed).toBe(true);
        expect(await undo).toMatchObject({ ok: true });
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "a send while ⟲ runs waits for it, and an undo or an attachment meanwhile is refused: the record is cut first (review 2026-12-09)",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        const doc = join(cfg.workspaceRoot, "notes.md");
        writeFileSync(doc, "# notes\n");
        // Same tick: the rewind has passed its guard and holds the record.
        const rewind = session.rewindLastTurn();
        expect(await session.undoLastTurnEdits("withdrawn")).toEqual({
          ok: false,
          reason: "turn_in_progress",
        });
        expect(await session.attachFiles([doc])).toEqual({
          ok: false,
          reason: "turn_in_progress",
        });
        // The script has nothing more to say; the turn may fail — the send
        // happened all the same.
        const send = session.submitText("换个说法").catch(() => undefined);
        expect(await rewind).toMatchObject({ ok: true });
        await send;
        const users = session.record.filter((b) => b.kind === "user");
        expect(users.map((b) => (b as { text: string }).text)).toEqual([
          "换个说法",
        ]);
        // And disk agrees: the withdrawn message is gone, the new one saved.
        const disk = readFileSync(
          join(cfg.transcriptDir, `${session.sessionId}.jsonl`),
          "utf8",
        );
        expect(disk).not.toContain("写一行到 a.ts");
        expect(disk).toContain("换个说法");
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "a launcher's note while ⟲ runs lands after the cut, saved and shown (review 2026-12-09)",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        const rewind = session.rewindLastTurn();
        session.noteServer({ kind: "stopped", name: "web-dev" });
        expect(await rewind).toMatchObject({ ok: true });
        const last = session.record.at(-1);
        expect(last).toMatchObject({ kind: "system" });
        expect((last as { body: string }).body).toContain("web-dev");
        expect(session.record.some((b) => b.kind === "user")).toBe(false);
        const disk = readFileSync(
          join(cfg.transcriptDir, `${session.sessionId}.jsonl`),
          "utf8",
        );
        expect(disk).toContain("web-dev");
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "⟲ keeps the withdrawn turn's edits undoable from its notice, writing no line; the card offer is for the record's own latest turn",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        const rewound = await session.rewindLastTurn();
        expect(rewound).toMatchObject({
          ok: true,
          undoable: true,
          editedFiles: true,
        });
        expect(existsSync(join(cfg.workspaceRoot, "a.ts"))).toBe(true);
        // The record has no turn left: no card, no card offer.
        expect(session.undoable).toBe(false);
        expect(await session.undoLastTurnEdits("latest")).toEqual({
          ok: false,
          reason: "nothing_to_undo",
        });

        const length = session.record.length;
        const r = await session.undoLastTurnEdits("withdrawn");
        expect(r).toMatchObject({
          ok: true,
          files: [{ path: "a.ts", result: "deleted" }],
        });
        expect(existsSync(join(cfg.workspaceRoot, "a.ts"))).toBe(false);
        // The turn is out of the record already: nothing to say there.
        expect(session.record).toHaveLength(length);
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "⟲ after 撤销 names no edits: the turn's own undo took them back (release review 2026-10-13)",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        expect(await session.undoLastTurnEdits("latest")).toMatchObject({
          ok: true,
        });
        // The notice said 改动的文件未撤销 here, of a file already gone.
        expect(await session.rewindLastTurn()).toMatchObject({
          ok: true,
          editedFiles: false,
          undoable: false,
        });
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );

  it(
    "the next send lets a withdrawn turn's edits go",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);
      try {
        await runScriptedTurn(session);
        await session.rewindLastTurn();
        // The script has nothing more to say; the turn may fail — the send
        // happened all the same.
        await session.submitText("换个说法").catch(() => undefined);
        expect(await session.undoLastTurnEdits("withdrawn")).toEqual({
          ok: false,
          reason: "nothing_to_undo",
        });
        const views = undoSegments(
          await readUndoIndex(
            undoStoreDir(cfg.transcriptDir, session.sessionId),
          ),
        );
        expect(views[0]).toMatchObject({ withdrawn: true, dropped: true });
        expect(existsSync(join(cfg.workspaceRoot, "a.ts"))).toBe(true);
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );
});

describe("@herta/app-server — end-to-end scripted turn", () => {
  it(
    "user message → @板砖 dispatch → approval → backend write → verdict",
    async () => {
      const cfg = mkConfig();
      const { session, cleanup } = await mkE2eSession(cfg);

      // ── Subscribe to all four channels BEFORE submitText ─────────────────
      // Subscriptions are eager (queue allocated at subscribe time), so
      // events emitted synchronously during submitText are buffered.

      // Collect record events. Break after we see the herta verdict block.
      // Each block in result.record is emitted exactly once via
      // BusActorStreamingSink.flushBlocks in canonical order.
      //
      // The actor speaks twice per turn, each speech preceded by an
      // auto-answered thought — no beat on the diff (ADR 0085 step 4):
      //   Speech 1: @板砖 dispatch
      //   Speech 2: verdict
      // So we wait for 2 herta SPEECH blocks in the record stream.
      const isSpeechEvent = (e: RecordEvent): boolean =>
        e.kind === "block" &&
        e.block.kind === "herta" &&
        e.block.surface === "speech";
      const recordEvents: RecordEvent[] = [];
      let verdictSeen = false;
      const recordConsumer = (async () => {
        for await (const ev of session.subscribeRecord()) {
          recordEvents.push(ev);
          // Verdict is the second herta speech block in the stream
          // (dispatch + verdict); thought blocks stream too but do not count
          // toward it.
          if (
            isSpeechEvent(ev) &&
            recordEvents.filter(isSpeechEvent).length >= 2
          ) {
            verdictSeen = true;
            break;
          }
        }
      })();

      // Overlay consumer: auto-resolve the first pending overlay.
      const overlayEvents: OverlayEvent[] = [];
      const overlayConsumer = (async () => {
        for await (const ev of session.subscribeOverlay()) {
          overlayEvents.push(ev);
          if (ev.kind === "pending") {
            // ev.overlay is ApprovalOverlayState { kind: "pending-permission", requestId }
            const overlay = ev.overlay as { requestId: string };
            // resolveApproval is async but we don't need to await it here —
            // the bridge's OverlayAskResolver.present() will unblock.
            session
              .resolveApproval({
                requestId: overlay.requestId,
                decision: "allow",
              })
              .catch(() => undefined); // suppress any rejection in cleanup
          }
          if (ev.kind === "resolved") break;
        }
      })();

      // Turn lifecycle.
      const turnEvents: { kind: string }[] = [];
      const turnConsumer = (async () => {
        for await (const ev of session.subscribeTurnLifecycle()) {
          turnEvents.push(ev);
          if (ev.kind === "finished" || ev.kind === "failed") break;
        }
      })();

      // ── Fire the turn ────────────────────────────────────────────────────
      await session.submitText("写一行到 a.ts");

      // Wait for all consumers to finish.
      await Promise.all([recordConsumer, overlayConsumer, turnConsumer]);

      // ── Turn lifecycle ───────────────────────────────────────────────────
      expect(turnEvents[0]).toMatchObject({ kind: "started" });
      expect(turnEvents[turnEvents.length - 1]).toMatchObject({
        kind: "finished",
      });
      expect(turnEvents.some((e) => e.kind === "failed")).toBe(false);

      // ── Overlay events ───────────────────────────────────────────────────
      // Exactly one pending + one resolved.
      const pendingOverlays = overlayEvents.filter((e) => e.kind === "pending");
      const resolvedOverlays = overlayEvents.filter(
        (e) => e.kind === "resolved",
      );
      expect(pendingOverlays).toHaveLength(1);
      expect(resolvedOverlays).toHaveLength(1);

      // ── Record sequence ──────────────────────────────────────────────────
      // After the canonical-diff-sink fix (2026-06-01), the live record stream
      // arrives in the SAME order as session.record / the JSONL: every block is
      // projected exactly once, in canonical order, by BusActorStreamingSink
      // .flushBlocks during the turn. Canonical order for this scripted turn:
      //   user → herta(thought) → herta(@板砖) → 系统(patch preview)
      //        → 差分协处理器(Writing) → 差分协处理器(done-marker)
      //        → herta(thought) → herta(verdict)
      const blockEvents = recordEvents.filter(
        (e): e is Extract<RecordEvent, { kind: "block" }> => e.kind === "block",
      );
      const blocks = blockEvents.map((e) => e.block);

      // Exactly 8 blocks in the stream — canonical order, no duplicates.
      // (1 user + 2 thoughts + 2 speeches + 3 system.)
      expect(blocks).toHaveLength(8);

      const userBlocks = blocks.filter((b) => b.kind === "user");
      const thoughtBlocks = blocks.filter(
        (b) => b.kind === "herta" && b.surface === "thought",
      );
      const speechBlocks = blocks.filter(
        (b) => b.kind === "herta" && b.surface === "speech",
      );
      const systemBlocks = blocks.filter((b) => b.kind === "system");
      expect(userBlocks).toHaveLength(1);
      expect(thoughtBlocks).toHaveLength(2);
      expect(speechBlocks).toHaveLength(2);
      expect(systemBlocks).toHaveLength(3);

      // Dispatch block: first speech block, contains @板砖.
      const dispatchBlock = speechBlocks.find((b) =>
        (b as { text: string }).text.includes("@板砖"),
      );
      expect(dispatchBlock).toBeDefined();

      // The Writing block (role-less) appears exactly once — no double-publish.
      // The done-marker (synthesized off-bus, role:"done-marker") also reaches
      // the stream via flushBlocks.
      const writingBlocks = systemBlocks.filter(
        (b) =>
          (b as { label: string }).label === "差分协处理器" &&
          (b as { role?: string }).role === undefined,
      );
      const doneMarkers = systemBlocks.filter(
        (b) =>
          (b as { label: string }).label === "差分协处理器" &&
          (b as { role?: string }).role === "done-marker",
      );
      expect(writingBlocks).toHaveLength(1);
      expect(doneMarkers).toHaveLength(1);
      expect((doneMarkers[0] as { body: string }).body).toContain("完成");

      const previewBlocks = systemBlocks.filter(
        (b) =>
          (b as { label: string }).label === "系统" &&
          (b as { body: string }).body.includes("patch preview"),
      );
      expect(previewBlocks).toHaveLength(1);

      // Stream order == canonical record order: the stream's blocks are exactly
      // session.record, in order (no opening seed in this tmp workspace, so the
      // two are equal length). This is the core regression assertion for the
      // 2026-06-01 ordering fix. The streamed copies carry a render-only `at`
      // (stamped by the sink for the GUI) absent from the in-memory record;
      // normalize it out so this stays an ordering/content assertion.
      expect(blocks.map((b) => ({ ...b, at: undefined }))).toEqual(
        session.record,
      );

      // Spot-check the canonical positions the bug used to violate: the user
      // block is first, the turn's thought follows it, and the first backend
      // system block comes AFTER the @板砖 dispatch (herta) block — never
      // before it.
      const userIdx = blocks.findIndex((b) => b.kind === "user");
      const dispatchIdx = blocks.findIndex(
        (b) =>
          b.kind === "herta" &&
          b.surface === "speech" &&
          (b as { text: string }).text.includes("@板砖"),
      );
      const firstSystemIdx = blocks.findIndex((b) => b.kind === "system");
      expect(userIdx).toBe(0);
      expect(dispatchIdx).toBe(2);
      expect(firstSystemIdx).toBeGreaterThan(dispatchIdx);

      // Verdict block is the last speech block in the stream and must not
      // contain the @板砖 trigger.
      const verdictBlock = speechBlocks[speechBlocks.length - 1];
      expect(verdictBlock).toBeDefined();
      expect((verdictBlock as { text: string }).text).not.toContain("@板砖");

      // ── File written to disk ─────────────────────────────────────────────
      const writtenPath = join(cfg.workspaceRoot, "a.ts");
      expect(existsSync(writtenPath)).toBe(true);
      const writtenContent = readFileSync(writtenPath, "utf-8");
      expect(writtenContent).toContain("export const a = 1;");

      // ── JSONL on disk ────────────────────────────────────────────────────
      // The JSONL is written by the driver (persister.appendBlock) as each
      // block is appended during the turn — 8 blocks total:
      // user + herta(thought) + herta(@板砖) + system(系统/patch-preview) +
      // system(差分协处理器/Writing) + system(差分协处理器/done-marker) +
      // herta(thought) + herta(verdict).
      // The done-marker is appended by invokeBanzhuanBridge at the end of the
      // backend run (after drainTask, before the actor's post-bridge verdict)
      // and is persisted like any other system block. The file also has a
      // session_meta header line, plus a trailing `turn_end` meta line
      // recording how the turn finished (audit 2026-07-24, 1.6).
      const sessionFile = join(cfg.transcriptDir, `${session.sessionId}.jsonl`);
      expect(existsSync(sessionFile)).toBe(true);
      const jsonlLines = readFileSync(sessionFile, "utf-8")
        .split("\n")
        .filter((l) => l.length > 0);
      // Assert on BLOCK lines so a future meta line doesn't make this brittle.
      const blockLines = jsonlLines.filter(
        (l) => (JSON.parse(l) as { _kind?: string })._kind === undefined,
      );
      expect(blockLines).toHaveLength(8);
      expect(
        jsonlLines.filter(
          (l) => (JSON.parse(l) as { _kind?: string })._kind === "turn_end",
        ),
      ).toHaveLength(1);

      // First line is the session_meta header.
      const header = JSON.parse(jsonlLines[0] ?? "{}") as { _kind: string };
      expect(header._kind).toBe("session_meta");

      // All non-meta lines are valid JSON block records.
      for (const line of blockLines) {
        const parsed = JSON.parse(line) as { kind: string };
        expect(["user", "herta", "system"]).toContain(parsed.kind);
      }

      // The record must be internally consistent: the JSONL block sequence
      // matches the session's in-memory record exactly.
      const jsonlBlocks = blockLines.map(
        (l) => JSON.parse(l) as { kind: string },
      );
      const sessionRecord = session.record;
      expect(jsonlBlocks.length).toBe(sessionRecord.length);
      for (let i = 0; i < jsonlBlocks.length; i++) {
        expect(jsonlBlocks[i]?.kind).toBe(sessionRecord[i]?.kind);
      }

      // Canonical block ordering for this scenario:
      //   user → herta(thought) → herta(@板砖) → 系统(patch preview) →
      //   差分协处理器(Writing) → 差分协处理器(done-marker) →
      //   herta(thought) → herta(verdict)
      // The 系统 patch preview lands BEFORE the write's permission
      // resolves (the rule emits patch.preview as part of its ask phase). It
      // earns no beat (ADR 0085 step 4: a diff is progress, not a checkpoint),
      // so nothing of hers lands while the approval waits. The done-marker
      // is appended by invokeBanzhuanBridge at the END of the backend run,
      // BEFORE the actor's post-bridge loop thinks again and speaks the
      // verdict.
      const recordKinds = sessionRecord.map((b) => ({
        kind: b.kind,
        label: b.kind === "system" ? b.label : undefined,
        surface: b.kind === "herta" ? b.surface : undefined,
      }));
      const herta = (surface: "thought" | "speech") => ({
        kind: "herta",
        label: undefined,
        surface,
      });
      const system = (label: string) => ({
        kind: "system",
        label,
        surface: undefined,
      });
      expect(recordKinds).toEqual([
        { kind: "user", label: undefined, surface: undefined },
        herta("thought"),
        herta("speech"),
        system("系统"),
        system("差分协处理器"),
        system("差分协处理器"),
        herta("thought"),
        herta("speech"),
      ]);

      // ── Done-marker block ────────────────────────────────────────────────
      // The bridge appends exactly one `差分协处理器` system block with
      // role:"done-marker" at the end of the backend run. Its body reports the
      // run completed (`完成 · …`). The evidenceDetail roll-up (Herta-only
      // overlay, never on the user's stdout per D7) is not asserted here.
      const doneMarker = sessionRecord.find(
        (b) =>
          b.kind === "system" &&
          (b as { role?: string }).role === "done-marker",
      );
      expect(doneMarker).toBeDefined();
      expect((doneMarker as { body: string }).body).toContain("完成"); // scripted run completes

      // ── verdictSeen sanity check ─────────────────────────────────────────
      expect(verdictSeen).toBe(true);

      await cleanup();
    },
    SESSION_TEST_TIMEOUT_MS,
  );
});

describe("@herta/app-server — the automatic reviewer reads this turn's message (ADR 0075)", () => {
  // The one test here that runs a command, so the one that needs a real
  // bash on the machine (ADR 0086). The others only write, and the editor
  // starts no shell.
  it.skipIf(findBash() === null)(
    "an opted-in workspace's command is reviewed with the message the turn answers, and settles with no card",
    async () => {
      const cfg = mkConfig();
      // The review model, recording what it was sent: one allow.
      const seen: string[] = [];
      const review: import("@herta/core").ProviderAdapter = {
        streamChat(frame) {
          seen.push(
            frame.messages.map((m) => ("text" in m ? m.text : "")).join("\n"),
          );
          return (async function* () {
            yield {
              type: "text-delta" as const,
              text: JSON.stringify({
                risk_level: "low",
                user_authorization: "high",
                outcome: "allow",
                rationale: "运行用户要求的内联计算。",
              }),
            };
            yield { type: "finish" as const, reason: "stop" as const };
          })();
        },
      };
      const { session, cleanup } = await mkE2eSession(cfg, {
        backendCall: {
          id: "rc1",
          tool: "bash",
          input: { command: "node -e 'console.log(6*7)'" },
        },
        review,
      });
      try {
        expect((await session.setAutoReview(true)).on).toBe(true);
        const events: OverlayEvent[] = [];
        const overlayConsumer = (async () => {
          for await (const ev of session.subscribeOverlay()) {
            events.push(ev);
            if (ev.kind === "pending") {
              // A card would mean the reviewer did not settle it.
              session
                .resolveApproval({
                  requestId: (ev.overlay as { requestId: string }).requestId,
                  decision: "deny",
                })
                .catch(() => undefined);
            }
            if (ev.kind === "reviewed" || ev.kind === "resolved") break;
          }
        })();
        const turnConsumer = (async () => {
          for await (const ev of session.subscribeTurnLifecycle()) {
            if (ev.kind === "finished" || ev.kind === "failed") break;
          }
        })();
        await session.submitText("用 node -e 算一下 6*7");
        await Promise.all([overlayConsumer, turnConsumer]);

        // Live lab 2026-10-09: mid-turn the session's record snapshot did not
        // yet hold this message, and the reviewer was sent none.
        expect(seen).toHaveLength(1);
        expect(seen[0]).toContain("用 node -e 算一下 6*7");
        expect(events.some((e) => e.kind === "pending")).toBe(false);
        const reviewed = events.find((e) => e.kind === "reviewed");
        expect(
          reviewed?.kind === "reviewed" ? reviewed.notice.decision : null,
        ).toBe("allow");
      } finally {
        await cleanup();
      }
    },
    SESSION_TEST_TIMEOUT_MS,
  );
});
