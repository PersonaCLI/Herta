/**
 * A delete that fails part-way (UX review 2026-09-22, item 6). Its own file:
 * the failure is injected by mocking `deleteSessionFiles`, which would
 * otherwise reach every delete in session-host.test.ts.
 *
 * The real shape: the transcript goes first, then the managed workspace — a
 * document in it open in Word holds the folder past the retry deadline. A
 * throw here used to reach the window as a rejected delete, with the closed
 * session still on screen.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { removeTmpDir } from "./testing/tmp-workspace.js";
import type { AppServerConfig } from "./types.js";

const failure = vi.hoisted(() => ({
  mode: "none" as "none" | "after-transcript" | "before-anything",
  /** A folder of attached copies another program holds. */
  held: null as string | null,
}));

vi.mock("@herta/core", async (importOriginal) => {
  const real = await importOriginal<typeof import("@herta/core")>();
  return {
    ...real,
    deleteSessionFiles: async (
      transcriptDir: string,
      sessionId: string,
      ...rest: unknown[]
    ): Promise<void> => {
      if (failure.mode === "before-anything") {
        throw new Error("EPERM: operation not permitted");
      }
      const onAttachmentsKept = rest.at(-1) as (dir: string) => void;
      if (failure.held !== null) onAttachmentsKept(failure.held);
      if (failure.mode === "after-transcript") {
        rmSync(join(transcriptDir, `${sessionId}.jsonl`), { force: true });
        throw new Error("EBUSY: resource busy or locked");
      }
      return (real.deleteSessionFiles as (...a: unknown[]) => Promise<void>)(
        transcriptDir,
        sessionId,
        ...rest,
      );
    },
  };
});

const { createSessionHost } = await import("./session-host.js");

// 20 s, tests and hook: each test builds the whole session stack through the
// host — the second one twice, create and reopen — with the repository
// probe's `git` in the workspace each time: half a second alone, past the
// default 5 s in a loaded suite (2026-11-03). The hook outwaits
// removeTmpDir's own 10 s for a `git` still holding the workspace.
const tmpDirs: string[] = [];
afterEach(async () => {
  failure.mode = "none";
  failure.held = null;
  vi.unstubAllEnvs();
  for (const d of tmpDirs.splice(0)) await removeTmpDir(d);
}, 20_000);

function mkConfig(): AppServerConfig {
  const root = mkdtempSync(join(tmpdir(), "herta-delete-failure-test-"));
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

describe("deleteSession — a remove that fails part-way resolves, never throws", () => {
  it("the transcript gone, the workspace held: ok false, removed TRUE — the caller drops the card", async () => {
    const cfg = mkConfig();
    const host = createSessionHost(cfg);
    const s = await host.createSession({});
    failure.mode = "after-transcript";
    const r = await host.deleteSession(s.sessionId);
    expect(r).toEqual({ ok: false, wasActive: true, removed: true });
    expect(host.activeSession).toBeNull();
    expect(existsSync(join(cfg.transcriptDir, `${s.sessionId}.jsonl`))).toBe(
      false,
    );
  }, 20_000);

  it("files 板砖 made still in the folder: the answer says so, whichever step failed (ADR 0091)", async () => {
    const cfg = mkConfig();
    // A home of its own: this test writes nothing into the machine's.
    vi.stubEnv("USERPROFILE", cfg.workspaceRoot);
    vi.stubEnv("HOME", cfg.workspaceRoot);
    expect(homedir()).toBe(cfg.workspaceRoot);
    const host = createSessionHost(cfg);
    const s = await host.createSession({});
    const dir = join(homedir(), ".herta", "workspaces", s.sessionId);
    mkdirSync(join(dir, ".herta"), { recursive: true });
    writeFileSync(join(dir, "report.docx"), "x");
    failure.mode = "after-transcript";
    const r = await host.deleteSession(s.sessionId);
    expect(r).toEqual({
      ok: false,
      wasActive: true,
      removed: true,
      filesKept: true,
    });
    // The folder can still be found, to be opened.
    expect(await host.managedWorkspace?.(s.sessionId)).toEqual({
      dir,
      files: 1,
      more: false,
    });
  }, 20_000);

  it("copies of what was attached, held by another program: the answer says so, and where they are", async () => {
    const cfg = mkConfig();
    vi.stubEnv("USERPROFILE", cfg.workspaceRoot);
    vi.stubEnv("HOME", cfg.workspaceRoot);
    const host = createSessionHost(cfg);
    const inProject = await host.createSession({});
    const attached = (root: string, id: string): string =>
      join(root, ".herta", "attachments", id);
    // In a folder of the user's own.
    failure.held = attached(join(cfg.workspaceRoot, "p"), inProject.sessionId);
    mkdirSync(failure.held, { recursive: true });
    expect(await host.deleteSession(inProject.sessionId)).toEqual({
      ok: false,
      wasActive: true,
      removed: true,
      copiesKept: true,
    });
    expect(await host.keptCopies?.(inProject.sessionId)).toBe(failure.held);
    // Removed by hand since: nothing to open.
    rmSync(failure.held, { recursive: true });
    expect(await host.keptCopies?.(inProject.sessionId)).toBeNull();

    // In the session's own folder, which they hold as well: said even where
    // 板砖 made nothing, and not twice where it did.
    for (const made of [false, true]) {
      const s = await host.createSession({});
      const dir = join(homedir(), ".herta", "workspaces", s.sessionId);
      failure.held = attached(dir, s.sessionId);
      mkdirSync(failure.held, { recursive: true });
      if (made) writeFileSync(join(dir, "report.docx"), "x");
      failure.mode = "after-transcript";
      expect(await host.deleteSession(s.sessionId)).toEqual({
        ok: false,
        wasActive: true,
        removed: true,
        ...(made ? { filesKept: true } : { copiesKept: true }),
      });
      failure.mode = "none";
    }
  }, 20_000);

  it("nothing removed: ok false, removed FALSE — the session is still there to reopen", async () => {
    const cfg = mkConfig();
    const host = createSessionHost(cfg);
    const s = await host.createSession({});
    failure.mode = "before-anything";
    const r = await host.deleteSession(s.sessionId);
    expect(r).toEqual({ ok: false, wasActive: true, removed: false });
    expect(existsSync(join(cfg.transcriptDir, `${s.sessionId}.jsonl`))).toBe(
      true,
    );
    // Closed by the delete, and reopenable.
    failure.mode = "none";
    const again = await host.openSession({ sessionId: s.sessionId });
    expect(host.activeSession).toBe(again);
    await host.closeActiveSession();
  }, 20_000);
});
