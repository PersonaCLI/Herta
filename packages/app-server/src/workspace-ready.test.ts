import { existsSync, mkdtempSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultWorkspaceFor, type TerminalRecordBlock } from "@herta/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionAttachments } from "./session-attachments.js";
import { removeTmpDir } from "./testing/tmp-workspace.js";
import { WorkspaceMissingError, workspaceReady } from "./workspace-ready.js";

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "herta-ws-ready-"));
  dirs.push(d);
  return d;
};
beforeEach(() => {
  // The home the sandbox lives under: a folder of this test's own.
  const home = tmp();
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) await removeTmpDir(d);
});

const home = (): string => process.env.USERPROFILE as string;

describe("workspaceReady (review 2026-12-24)", () => {
  it("makes the session's own sandbox, and never a folder the owner chose", async () => {
    const own = defaultWorkspaceFor(home(), "s1");
    expect(await workspaceReady(own, "s1")).toBe(true);
    expect(existsSync(own)).toBe(true);

    const chosen = join(tmp(), "project");
    expect(await workspaceReady(chosen, "s1")).toBe(false);
    expect(existsSync(chosen)).toBe(false);
    // Another session's sandbox is not this one's to make.
    const other = defaultWorkspaceFor(home(), "s2");
    expect(await workspaceReady(other, "s1")).toBe(false);
    expect(existsSync(other)).toBe(false);
  });

  it("a folder that is there is ready; a file in its place is not", async () => {
    const root = tmp();
    expect(await workspaceReady(root, "s1")).toBe(true);
    writeFileSync(join(root, "f"), "");
    expect(await workspaceReady(join(root, "f"), "s1")).toBe(false);
  });

  it("the error names the folder and what to do, in the session's language", () => {
    expect(new WorkspaceMissingError("zh", "D:\\proj").message).toBe(
      "工作区不存在或无法打开：D:\\proj。请确认所在磁盘已连接，或重新设置工作区。",
    );
    expect(new WorkspaceMissingError("en", "/proj").message).toContain(
      "set the workspace again",
    );
  });
});

describe("a file handed over while the project folder is gone", () => {
  it("is refused, and the folder is not made again to hold it", async () => {
    const src = tmp();
    writeFileSync(join(src, "notes.md"), "# notes\n");
    const project = tmp();
    rmdirSync(project);
    const record: TerminalRecordBlock[] = [];
    const attachments = new SessionAttachments({
      sessionId: "s1",
      lang: "zh",
      wsHolder: { current: project },
      captionImage: null,
      turnInFlight: () => false,
      driver: {
        getRecord: () => record,
        appendSystemBlock: (b: TerminalRecordBlock) => record.push(b),
      } as never,
      onAppended: () => {},
      onReplaced: () => {},
    });
    const missing = { ok: false, reason: "workspace_missing" };
    expect(await attachments.attachFiles([join(src, "notes.md")])).toEqual(
      missing,
    );
    expect(
      await attachments.stageImages([{ name: "a.png", bytes: Buffer.of(1) }]),
    ).toEqual(missing);
    expect(existsSync(project)).toBe(false);
    expect(record).toEqual([]);
  });
});
