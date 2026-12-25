import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchesOf, mayBecomeOption } from "./glob-names.js";
import { classifyShellCommandDetailed } from "./shell-classifier.js";
import { makeMsysPaths, type ShellPaths } from "./shell-paths.js";
import {
  gitWordOf,
  kernelPathOf,
  leavesWorkspace,
  pointsOutside,
  repositoryTop,
  type ShellClassifyOpts,
  type Target,
  targetOf,
} from "./shell-targets.js";

/** `ws` with a folder `sub` and a link `lnk` to `outside/deep` beside it. */
let base = "";
let ws = "";
let opts: ShellClassifyOpts;
const paths: ShellPaths =
  process.platform === "win32"
    ? makeMsysPaths(null)
    : {
        toNative: (p) => (p.startsWith("/") ? p : null),
        toShell: (p) => p,
        tmpNative: null,
      };
/** As the shell spells it. */
const posix = (path: string): string => paths.toShell(path);

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "herta-targets-")));
  ws = join(base, "ws");
  mkdirSync(join(ws, "sub"), { recursive: true });
  mkdirSync(join(base, "outside", "deep"), { recursive: true });
  writeFileSync(join(base, "outside", "x.ts"), "x\n");
  writeFileSync(join(ws, "a.txt"), "a\n");
  writeFileSync(join(ws, "-o.txt"), "a\n");
  symlinkSync(join(base, "outside", "deep"), join(ws, "lnk"), "junction");
  opts = { workspaceRoot: ws, paths, home: join(base, "home") };
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("a `..` behind a link is the parent of what it leads to (2026-12-24)", () => {
  it("kernelPathOf names the file that is really opened", () => {
    expect(kernelPathOf("lnk/../x.ts", opts)).toBe(
      join(base, "outside", "x.ts"),
    );
    expect(kernelPathOf("sub/../a.txt", opts)).toBeNull();
    expect(kernelPathOf("a.txt", opts)).toBeNull();
    expect(kernelPathOf("nothing/../a.txt", opts)).toBeNull();
  });

  it("so a write there leaves the workspace", () => {
    const leaves = (path: string) => leavesWorkspace(targetOf(path), opts);
    expect(leaves("lnk/../x.ts")).toBe(true);
    expect(leaves("sub/../a.txt")).toBe(false);
    expect(leaves("../outside/x.ts")).toBe(true);
    expect(leaves("~/a")).toBe(true);
    // What nobody can tell is taken to leave.
    expect(leaves("$x")).toBe(true);
    expect(leaves("log-__SUBST_NUM__.txt")).toBe(false);
  });
});

describe("the way back up through git (2026-12-24)", () => {
  /** A repository as far as the harness looks at one. */
  const repository = (at: string, config: string): string => {
    for (const part of ["objects", "refs"])
      mkdirSync(join(at, ".git", part), { recursive: true });
    writeFileSync(join(at, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(at, ".git", "config"), config);
    mkdirSync(join(at, "deep"), { recursive: true });
    return at;
  };
  const PLAIN = "[core]\n\tbare = false\n";
  const UP = 'cd "$(git rev-parse --show-toplevel)"';
  const kindAt = (root: string, cwd: string, line: string): string =>
    classifyShellCommandDetailed(line, { ...opts, workspaceRoot: root, cwd })
      .verdict.kind;

  it("repositoryTop names the folder, where that is certain", () => {
    const own = repository(join(base, "r1"), PLAIN);
    expect(repositoryTop(own)).toBe(own);
    expect(repositoryTop(join(own, "deep"))).toBe(own);
    for (const [name, config] of [
      ["r2", "[core]\n\tworktree = ../outside\n"],
      ["r3", "[include]\n\tpath = ../x\n"],
      ["r4", "[extensions]\n\tworktreeConfig = true\n"],
    ] as const)
      expect(repositoryTop(repository(join(base, name), config)), config).toBe(
        null,
      );
    // git passes over a folder that is no repository.
    mkdirSync(join(own, "deep", ".git"), { recursive: true });
    expect(repositoryTop(join(own, "deep"))).toBeNull();
  });

  it("going there is a cd like any other", () => {
    const root = repository(join(base, "r5"), PLAIN);
    writeFileSync(join(root, "a.txt"), "a\n");
    expect(kindAt(root, join(root, "deep"), `${UP} && cat a.txt`)).toBe(
      "allow",
    );
    // Where git prints nothing the shell stays, so both places count.
    expect(kindAt(root, root, `cd deep; ${UP}; cat ../a.txt`)).toBe("ask");
    // The repository around a workspace is outside it.
    expect(kindAt(join(root, "deep"), join(root, "deep"), UP)).toBe("ask");
    for (const line of [
      'cd "$(cat a.txt)"',
      'cd "$(git rev-parse --show-toplevel)/.."',
      'cd "$(git -C deep rev-parse --show-toplevel)"',
      "cd $(git rev-parse --show-prefix)",
    ])
      expect(kindAt(root, root, line), line).toBe("ask");
  });
});

describe("pointsOutside — an operand an earlier approval did not cover (2026-12-24)", () => {
  const points = (text: string, more: Partial<Target> = {}) =>
    pointsOutside({ ...targetOf(text), ...more }, opts);

  it("a path that is there or could be made, glued to its option too, and one a link takes out", () => {
    for (const text of [
      "../outside/x.ts",
      "../outside/new.ts",
      "../nothing/there",
      "lnk",
      "lnk/new.ts",
      "--out=lnk/new.ts",
      "--out=../outside/new.ts",
      "-C../outside",
      "-I../outside",
      posix(join(base, "outside")),
      `--dir=${posix(join(base, "outside"))}`,
      "lnk/../x.ts",
      "..",
    ])
      expect(points(text), text).toBe(true);
  });

  it("and not what only looks like one, or what stays inside", () => {
    for (const text of [
      "a.txt",
      "sub/../a.txt",
      "--base=/app/",
      "/foo fix",
      "s/a/b/",
      "main..next",
      "@scope/name",
      "https://example.com/x",
      "$x",
    ])
      expect(points(text), text).toBe(false);
    expect(points(posix(join(ws, "a.txt")))).toBe(false);
  });

  it("by any spelling of a drive, and in any part of the word", () => {
    for (const text of [
      "-Wl,-o,../outside/new.ts",
      "in=a.txt,../outside/x.ts",
      "@../outside/x.ts",
      "-xvClnk",
      ...(process.platform === "win32"
        ? ["/OUT:..\\outside\\new.ts", "//?/C:/Windows/x", "\\\\host\\share\\x"]
        : []),
    ])
      expect(points(text), text).toBe(true);
    for (const text of ["-Wl,-o,sub/new.ts", "s/a b/c d/g", "a:b", "12:30"])
      expect(points(text), text).toBe(false);
  });
});

describe("gitWordOf — a place in .git that a program is handed (2026-12-24)", () => {
  const word = (line: string): string | null =>
    gitWordOf(line.split(" ").map(targetOf), opts);

  it("names the word that lands there", () => {
    mkdirSync(join(ws, ".git", "hooks"), { recursive: true });
    for (const [line, found] of [
      ["tar -xf a.tar -C .git/hooks", ".git/hooks"],
      ["tar -xf a.tar --directory=.git", "--directory=.git"],
      ["unzip a.zip -d .git", ".git"],
      ["7z x a.7z -o.git/hooks", "-o.git/hooks"],
      ["patch sub/../.git/config", "sub/../.git/config"],
      ["mytool --annotate .git/config", ".git/config"],
      ["mytool --if-not .git/config", ".git/config"],
    ] as const)
      expect(word(line), line).toBe(found);
  });

  it("a bare .git is where something goes behind another word, or an option that says so (2026-12-25)", () => {
    for (const [line, found] of [
      ["robocopy stage .git", ".git"],
      ["mytool a .git/", ".git/"],
      ["mytool --out-dir .git", ".git"],
      ["mytool --dest=.git", "--dest=.git"],
      ["tar -xf a.tar --one-top-level=.git", "--one-top-level=.git"],
      // The next word of an option that leaves out is an option of its own.
      ["tar -xf a.tar --exclude -C .git/hooks", ".git/hooks"],
      // What one program leaves out, another writes.
      ["mytool -x .git/hooks/y", ".git/hooks/y"],
      ["mytool -I .git/hooks/y", ".git/hooks/y"],
      ["mytool ! .git/hooks/y", ".git/hooks/y"],
      ["mytool --not .git/hooks/y", ".git/hooks/y"],
      // A folder named so, to one that knows no such option.
      ["robocopy --exclude .git/hooks", ".git/hooks"],
      ["xcopy --ignore .git/hooks", ".git/hooks"],
    ] as const)
      expect(word(line), line).toBe(found);
    for (const line of [
      "robocopy .git backup",
      "robocopy . ../b /XD .git node_modules",
      "zip -r a.zip . -x .git/config .git/index",
      "fd -E .git/x",
      "tar -X .git/x -cf a.tar .",
    ])
      expect(word(line), line).toBeNull();
  });

  it("a pattern that the shell puts names in the place of is looked up (2026-12-25)", () => {
    const glob = (text: string): Target => ({ ...targetOf(text), glob: true });
    const [tool, x] = [targetOf("mytool"), targetOf("x")];
    for (const text of [".gi?/hooks", ".g*/config", ".git/*"])
      expect(gitWordOf([tool, x, glob(text)], opts), text).toBe(text);
    // In quotes it is the program's own to read.
    expect(gitWordOf([tool, x, targetOf(".g*/config")], opts)).toBeNull();
    expect(gitWordOf([tool, x, glob("*.txt")], opts)).toBeNull();
  });

  it("and none where it is left out, packed or only looked for", () => {
    for (const line of [
      "tar -czf a.tgz .git",
      "tar -czf a.tgz --exclude=.git/hooks .",
      "zip -r a.zip . -x .git/config",
      "7z a a.7z . -xr!.git",
      "tree -I .git",
      "codespell --skip=.git/x,b",
      "mytool .git/*",
      "mytool .gitignore .github/x.yml",
    ])
      expect(word(line), line).toBeNull();
  });
});

describe("the names a pattern puts on the line (2026-12-24)", () => {
  it("one that starts with a dash is an option to the program", () => {
    expect(mayBecomeOption("*", ws)).toBe(true);
    expect(mayBecomeOption("-*", ws)).toBe(true);
    expect(mayBecomeOption("*.txt", ws)).toBe(true);
    expect(mayBecomeOption("*.ts", ws)).toBe(false);
    expect(mayBecomeOption("sub/*", ws)).toBe(false);
    expect(mayBecomeOption("./*", ws)).toBe(false);
    expect(mayBecomeOption("a*", ws)).toBe(false);
    expect(mayBecomeOption("*", join(ws, "nothing"))).toBe(false);
  });

  it("matchesOf lists the paths, and says when a name would be cut", () => {
    const names = (pattern: string) =>
      matchesOf(join(ws, pattern))?.paths.map((p) => p.slice(ws.length + 1));
    expect(names("*.txt")?.sort()).toEqual(["-o.txt", "a.txt"]);
    expect(names("nothing*")).toEqual([]);
    expect(matchesOf(join(ws, "*.txt"))?.loose).toBe(false);
    writeFileSync(join(ws, "sub", "b c.md"), "x\n");
    expect(matchesOf(join(ws, "sub", "*.md"))?.loose).toBe(true);
  });
});
