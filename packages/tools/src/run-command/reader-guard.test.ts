import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type AgentEvent,
  BackgroundHost,
  InMemoryEventBus,
  NoopMemoryManager,
  type PermissionRequest,
  permissionCacheScope,
  ReadLedger,
  type ToolContext,
} from "@herta/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findBash } from "../bash/find-bash.js";
import { bashTool } from "../bash/index.js";
import { makeBashRule } from "../bash/rule.js";
import { checkListedFolders, checkReaderArgvPaths } from "./reader-guard.js";

/** A folder that holds so many files, which nobody wants to make for a test. */
const crowd = vi.hoisted(() => ({ folder: "", names: 0 }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const name = (i: number) => ({
    name: `f${i}`,
    isSymbolicLink: () => false,
    isDirectory: () => false,
  });
  return {
    ...real,
    readdir: async (path: string, options: { withFileTypes: true }) =>
      path === crowd.folder
        ? Array.from({ length: crowd.names }, (_, i) => name(i))
        : real.readdir(path, options),
  };
});

/** A workspace `ws` beside a folder `outside` that no line may read. */
let base = "";
let ws = "";
const file = (path: string, text = "x\n"): void => {
  const at = join(base, path);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, text);
};
/** A junction needs no privilege on Windows. */
const link = (path: string, to: string): void =>
  symlinkSync(join(base, to), join(base, path), "junction");
const rule = makeBashRule({ bashPath: findBash() });
/** The whole rule, as the session asks it. */
const judged = (command: string) =>
  rule({ id: "c", tool: "bash", input: { command } }, {
    workspaceRoot: ws,
    bg: new BackgroundHost(),
  } as unknown as ToolContext);
const denied = async (line: string): Promise<string | null> => {
  const denial = await checkReaderArgvPaths(ws, ws, line.split(" "));
  return denial === null ? null : `${denial.code}: ${denial.message}`;
};

beforeEach(() => {
  // As a workspace's root is (`canonicalWorkspaceRoot`): on a Mac the folder
  // for temporary files stands behind a link.
  base = realpathSync.native(
    mkdtempSync(join(tmpdir(), "herta-reader-guard-")),
  );
  ws = join(base, "ws");
  for (const f of [
    "one/a.txt",
    "two/a.txt",
    "one/deep/b.txt",
    "two/deep/b.txt",
  ])
    file(`ws/${f}`);
  file("outside/secret.txt");
  crowd.folder = "";
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("diff — what it prints and its words do not name (2026-12-24)", () => {
  it("two folders without such a file are compared", async () => {
    for (const line of [
      "diff one two",
      "diff -r one two",
      "diff -ruN one two",
      "diff one/a.txt two",
      "diff one nothing",
    ])
      expect(await denied(line), line).toBeNull();
  });

  it("a credential both folders hold", async () => {
    file("ws/one/.env");
    file("ws/two/.env");
    expect(await denied("diff one two")).toMatch(
      /^path_denied: diff would print one.\.env \(leave it out with --exclude=\.env\)/,
    );
    // It names the files that differ, and prints none.
    expect(await denied("diff -q one two")).toBeNull();
    expect(await denied("diff -rq one two")).toBeNull();
    expect(await denied("diff --exclude=.env one two")).toBeNull();
    expect(await denied("diff -x .env one two")).toBeNull();
    expect(await denied("diff --exclude=.git one two")).not.toBeNull();
  });

  it("a credential further down, only where diff goes there", async () => {
    file("ws/one/deep/id_rsa");
    file("ws/two/deep/id_rsa");
    expect(await denied("diff one two")).toBeNull();
    expect(await denied("diff -r one two")).toMatch(/^path_denied: .*id_rsa/);
    expect(await denied("diff -r --exclude=deep one two")).toBeNull();
  });

  it("a credential one side has, only where diff takes it for an empty one", async () => {
    file("ws/one/.env");
    expect(await denied("diff -r one two")).toBeNull();
    expect(await denied("diff -rN one two")).toMatch(/^path_denied/);
    expect(await denied("diff --new-file one two")).toMatch(/^path_denied/);
  });

  it("a link out of the workspace on either side", async () => {
    link("ws/one/lnk", "outside");
    file("ws/two/lnk/secret.txt");
    expect(await denied("diff -r one two")).toMatch(/^path_outside_workspace/);
    expect(await denied("diff -r two one")).toMatch(/^path_outside_workspace/);
    expect(await denied("diff secret.txt one/lnk")).toMatch(
      /^path_outside_workspace/,
    );
  });

  it("a folder's file of the other's name", async () => {
    file("ws/one/.env");
    file("ws/x/.env");
    expect(await denied("diff --from-file=one x/.env")).toMatch(/^path_denied/);
  });

  it("a link that leads round to its own folder ends", async () => {
    link("ws/one/deep/again", "ws/one");
    link("ws/two/deep/again", "ws/two");
    expect(await denied("diff -r one two")).toBeNull();
  });
});

describe("a folder that is left out by name (2026-12-24)", () => {
  it("is not read, and is no reason to refuse", async () => {
    file("ws/.git/config");
    file("ws/.gitignore", ".git\n");
    for (const line of [
      "grep -rn TODO --exclude-dir=.git .",
      "du -sh --exclude=.git .",
      "ls -A --ignore=.git",
      "diff -r --exclude=.git one two",
      "find . -path ./.git -prune -o -type f -print",
      "grep -n .git .gitignore",
      "grep -v .git",
    ])
      expect(await denied(line), line).toBeNull();
    expect(await judged("find . -type f -not -path './.git/*'")).toEqual({
      kind: "allow",
    });
    for (const line of [
      "grep -rn TODO --exclude-dir=one .git",
      "du -sh --exclude=one .git",
      "ls -A --ignore=one .git",
      "diff -r --exclude=one .git two",
      "find .git -path ./one -prune -o -type f -print",
      "grep -n one .git/config",
      "grep -n -e one .git/config",
    ])
      expect(await denied(line), line).toMatch(/^path_denied/);
  });
});

describe("the folders a pattern goes through (2026-12-24)", () => {
  const listed = async (pattern: string): Promise<string | null> =>
    (await checkListedFolders(ws, ws, [pattern]))?.code ?? null;

  it("a link among more names than a read's pattern may match", async () => {
    for (let i = 0; i <= 1000; i += 1) file(`ws/many/d${i}/x.txt`);
    expect(await listed("many/*/*")).toBeNull();
    link("ws/many/lnk", "outside");
    expect(await listed("many/*/*")).toBe("path_outside_workspace");
    // Its name is the workspace's own.
    expect(await listed("many/*")).toBeNull();
  });

  it("asks past what it looks at", async () => {
    crowd.folder = join(ws, "one");
    crowd.names = 20_001;
    expect(await listed("one/*/*")).toBe("too_many");
    expect(await listed("one/*")).toBeNull();
  });
});

describe("two folders with more names than are looked at (2026-12-24)", () => {
  it("are the owner's to compare", async () => {
    crowd.folder = join(ws, "one");
    crowd.names = 20_001;
    expect(await judged("diff -r one two")).toMatchObject({
      kind: "ask",
      code: "command_ask_recursive_read",
      risk: "workspace_read",
      reason: expect.stringContaining("more than 20000 names"),
    });
    const both = await judged("diff -r one two > out.txt; mkdir out");
    expect(both).toMatchObject({
      kind: "ask",
      risk: "workspace_write",
      codes: [
        "command_ask_write",
        "command_ask_fs",
        "command_ask_recursive_read",
      ],
      reason: expect.stringContaining("more than 20000 names"),
    });
    expect(both).not.toHaveProperty("undoable");
    expect(
      permissionCacheScope({
        id: "p",
        call: { id: "c", tool: "bash", input: {} },
        ...both,
      } as unknown as PermissionRequest),
    ).toBeUndefined();
  });

  it.skipIf(findBash() === null)(
    "are compared once the owner allows it, and a refused one still is not",
    async () => {
      const bash = bashTool({ bashPath: findBash() as string });
      const ctx = {
        sessionId: "s",
        signal: new AbortController().signal,
        workspaceRoot: ws,
        reads: new ReadLedger(),
        bg: new BackgroundHost(),
        bus: new InMemoryEventBus<AgentEvent>(),
        memory: new NoopMemoryManager(),
      };
      const run = (command: string) =>
        bash.run({ id: "c", tool: "bash", input: { command } }, ctx, () => {});
      crowd.folder = join(ws, "one");
      crowd.names = 20_001;
      file("ws/two/a.txt", "y\n");
      try {
        expect(await run("diff -r one two")).toMatchObject({
          ok: true,
          data: { exitCode: 1, stdout: expect.stringContaining("> y") },
        });
        link("ws/lnk", "outside");
        expect(await run("diff -r one two; cat lnk/secret.txt")).toMatchObject({
          ok: false,
          error: { code: "path_outside_workspace" },
        });
      } finally {
        await ctx.bg.stopAll();
      }
    },
    30_000,
  );

  it("are refused where one that was looked at is", async () => {
    crowd.folder = join(ws, "one");
    crowd.names = 20_001;
    link("ws/lnk", "outside");
    expect(await judged("diff -r one two; cat < lnk/secret.txt")).toMatchObject(
      { kind: "deny", code: "path_outside_workspace" },
    );
  });
});

describe("git — a file it opens by its path (2026-12-24)", () => {
  it("through a link out of the workspace", async () => {
    link("ws/lnk", "outside");
    for (const line of [
      "git diff one/a.txt lnk/secret.txt",
      "git blame --ignore-revs-file=lnk/secret.txt one/a.txt",
      "git grep -f lnk/secret.txt",
    ])
      expect(await denied(line), line).toMatch(/^path_outside_workspace/);
    // What git keeps track of it may show, whatever its name.
    file("ws/.env");
    expect(await denied("git diff .env")).toBeNull();
    expect(await denied("git log one/a.txt")).toBeNull();
  });
});

describe("a word that reads like a pattern (2026-12-24)", () => {
  it("is looked at once, however often it stands on the line (2026-12-25)", async () => {
    const many = Array.from({ length: 5000 }, () => "one/*").join(" ");
    const from = performance.now();
    expect(await judged(`cat ${many}`)).toEqual({ kind: "allow" });
    link("ws/one/out", "outside");
    expect(await judged(`cat ${many}`)).toMatchObject({
      kind: "deny",
      code: "path_outside_workspace",
    });
    // It took a quarter of a minute.
    expect(performance.now() - from).toBeLessThan(4000);
  });

  it("names the file called so as well as what it matches", async () => {
    file("ws/link/secret.txt");
    expect(await denied("cat l[i]nk/secret.txt")).toBeNull();
    // bash opens it when nothing matches; here both are looked at.
    link("ws/l[i]nk", "outside");
    expect(await denied("cat l[i]nk/secret.txt")).toMatch(
      /^path_outside_workspace/,
    );
  });
});

describe.runIf(process.platform === "win32")(
  "links only Git Bash follows (2026-12-24)",
  () => {
    it("a shortcut that stands for a file", async () => {
      file("ws/one/s.lnk", "L");
      // A shortcut of the desktop's own is a plain file to the shell.
      expect(await denied("cat one/s")).toBeNull();
      chmodSync(join(ws, "one/s.lnk"), 0o444);
      try {
        for (const line of ["cat one/s", "cat one/s*", "diff one/s two/a.txt"])
          expect(await denied(line), line).toMatch(
            /^path_outside_workspace: .*a link only Git Bash follows/,
          );
        // In two folders only where both hold the name.
        expect(await denied("diff -r one two")).toBeNull();
        file("ws/two/s");
        expect(await denied("diff -r one two")).toMatch(
          /^path_outside_workspace: diff would print one.s /,
        );
      } finally {
        chmodSync(join(ws, "one/s.lnk"), 0o666);
      }
    });

    it("a file whose text is the link", async () => {
      file("ws/one/t.txt", "!<symlink>x");
      file("ws/two/t.txt");
      for (const line of ["cat one/t.txt", "diff one/t.txt two/t.txt"])
        expect(await denied(line), line).toMatch(
          /^path_outside_workspace: .*a link only Git Bash follows/,
        );
      expect(await denied("diff -r one two")).toMatch(
        /^path_outside_workspace: diff would print one.t\.txt /,
      );
      expect(await denied("diff -r --exclude=t.txt one two")).toBeNull();
    });
  },
);
