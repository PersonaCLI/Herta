import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  countWorkspaceFiles,
  managedWorkspaceDir,
  removeManagedWorkspace,
} from "./managed-workspace.js";

const QUICK = { deadlineMs: 40, pauseMs: 5 };

/** A managed workspace with 板砖's file and the harness's own `.herta`, and
 *  a folder that stands in for the recycle bin. */
function setup() {
  const root = mkdtempSync(join(tmpdir(), "herta-managed-"));
  const dir = join(root, "workspaces", "s1");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "app.ts"), "made by 板砖");
  mkdirSync(join(dir, ".herta", "logs"), { recursive: true });
  writeFileSync(join(dir, ".herta", "logs", "run.log"), "log");
  const bin = join(root, "bin");
  mkdirSync(bin);
  const trashItem = vi.fn((p: string) => rename(p, join(bin, "s1")));
  return { root, dir, bin, trashItem };
}

describe("removeManagedWorkspace (ADR 0091)", () => {
  it("what 板砖 made goes to the recycle bin; the harness's own .herta does not", async () => {
    const { dir, bin, trashItem } = setup();
    await removeManagedWorkspace(dir, trashItem);
    expect(existsSync(dir)).toBe(false);
    expect(trashItem).toHaveBeenCalledTimes(1);
    expect(readdirSync(join(bin, "s1"))).toEqual(["src"]);
    expect(existsSync(join(bin, "s1", "src", "app.ts"))).toBe(true);
  });

  it("a folder that holds only .herta is removed: nothing of the user's to keep", async () => {
    const { root, trashItem } = setup();
    const dir = join(root, "workspaces", "s2");
    mkdirSync(join(dir, ".herta", "logs"), { recursive: true });
    writeFileSync(join(dir, ".herta", "logs", "run.log"), "log");
    await removeManagedWorkspace(dir, trashItem);
    expect(existsSync(dir)).toBe(false);
    expect(trashItem).not.toHaveBeenCalled();
  });

  it("a bin that refuses: every file stays where it is, and the error comes out", async () => {
    const { dir } = setup();
    const trashItem = vi.fn(async () => {
      throw new Error("Operation was aborted");
    });
    await expect(removeManagedWorkspace(dir, trashItem, QUICK)).rejects.toThrow(
      "Operation was aborted",
    );
    expect(existsSync(join(dir, "src", "app.ts"))).toBe(true);
    // It was tried again until the deadline: a program that is only just
    // leaving the folder is refused in the same words.
    expect(trashItem.mock.calls.length).toBeGreaterThan(1);
  });

  it("a folder some program is only just leaving goes on a later try", async () => {
    const { dir, bin, trashItem } = setup();
    trashItem.mockRejectedValueOnce(new Error("Operation was aborted"));
    await removeManagedWorkspace(dir, trashItem, {
      deadlineMs: 5_000,
      pauseMs: 5,
    });
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(join(bin, "s1", "src", "app.ts"))).toBe(true);
  });

  it("a move that claims success and left the folder is not believed", async () => {
    const { dir } = setup();
    await expect(
      removeManagedWorkspace(dir, async () => undefined, QUICK),
    ).rejects.toThrow("still there");
    expect(existsSync(join(dir, "src", "app.ts"))).toBe(true);
  });

  it("a link in the folder's place: only the link goes, never what it leads to", async () => {
    const { root, trashItem } = setup();
    const real = join(root, "my-project");
    mkdirSync(join(real, ".herta"), { recursive: true });
    writeFileSync(join(real, "mine.txt"), "mine");
    const dir = join(root, "workspaces", "s3");
    symlinkSync(real, dir, "junction");
    await removeManagedWorkspace(dir, trashItem);
    expect(existsSync(dir)).toBe(false);
    expect(readdirSync(real).sort()).toEqual([".herta", "mine.txt"]);
    expect(trashItem).not.toHaveBeenCalled();
  });

  it("no folder at all is no error", async () => {
    const { root, trashItem } = setup();
    await removeManagedWorkspace(join(root, "workspaces", "none"), trashItem);
    expect(trashItem).not.toHaveBeenCalled();
  });

  it("a host without a recycle bin removes the folder, as before", async () => {
    const { dir } = setup();
    await removeManagedWorkspace(dir);
    expect(existsSync(dir)).toBe(false);
  });
});

describe("managedWorkspaceDir", () => {
  it.each([
    "",
    ".",
    "..",
    "../x",
    "a/../..",
  ])("an id that leads out of the base names nothing: %j", (id) => {
    expect(managedWorkspaceDir(join(tmpdir(), "base"), id)).toBeNull();
  });
  it("a session's id names its folder", () => {
    const base = join(tmpdir(), "base");
    expect(managedWorkspaceDir(base, "s1")).toBe(join(base, "s1"));
  });
});

describe("countWorkspaceFiles (the line beside 确认删除)", () => {
  it("counts what the user would miss: not .herta, not an install, not git's own", async () => {
    const { dir } = setup();
    for (const d of ["node_modules/x", ".git/objects", "docs"]) {
      mkdirSync(join(dir, d), { recursive: true });
      writeFileSync(join(dir, d, "f"), "x");
    }
    writeFileSync(join(dir, "README.md"), "x");
    expect(await countWorkspaceFiles(dir)).toEqual({ files: 3, more: false });
  });

  it("stops at its limits and says there is more", async () => {
    const { dir } = setup();
    for (let i = 0; i < 6; i += 1) writeFileSync(join(dir, `f${i}`), "x");
    expect(await countWorkspaceFiles(dir, { files: 5 })).toEqual({
      files: 5,
      more: true,
    });
    // 7 files in all, exactly: nothing more.
    expect(await countWorkspaceFiles(dir, { files: 7 })).toEqual({
      files: 7,
      more: false,
    });
    expect((await countWorkspaceFiles(dir, { dirs: 1 })).more).toBe(true);
  });

  it("a missing folder, or a link in its place, holds nothing that would go", async () => {
    const { root, dir } = setup();
    const none = { files: 0, more: false };
    expect(await countWorkspaceFiles(join(root, "none"))).toEqual(none);
    symlinkSync(dir, join(root, "link"), "junction");
    expect(await countWorkspaceFiles(join(root, "link"))).toEqual(none);
  });
});
