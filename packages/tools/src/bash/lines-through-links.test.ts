// biome-ignore-all lint/suspicious/noTemplateCurlyInString: bash's own ${…}, in the lines under test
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
  BackgroundHost,
  type PermissionRequest,
  permissionCacheScope,
  type RuleVerdict,
  type ToolContext,
} from "@herta/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBash } from "./find-bash.js";
import { makeBashRule } from "./rule.js";

/**
 * A link in the workspace that leads out of it (ADR 0064 amendment
 * 2026-12-24). Judged as it is written, `echo x > lnk/new.txt` was a write
 * inside the workspace: it rode an approval of `>`, and with automatic review
 * on it ran with no card, while the file was made outside. Every line here
 * was run in a real bash; here the whole rule judges it.
 */

const onWindows = process.platform === "win32";
const rule = makeBashRule({ bashPath: findBash() });

let base = "";
beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "herta-through-")));
  const file = (path: string, text = "x\n"): void => {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), text);
  };
  for (const path of [
    "ws/notes.txt",
    "ws/src/deep/x.txt",
    // A folder whose name is a pattern for the link's.
    "ws/l[n]k/x.txt",
    "outside/secret.txt",
    "outside/deep/x.txt",
    "outside/deep/x.py",
    "outside/twin/x.txt",
  ])
    file(path);
  const link = (path: string, to: string): void =>
    symlinkSync(join(base, to), join(base, path), "junction");
  link("ws/lnk", "outside/deep");
  link("ws/gone", "outside/nothing");
  link("ws/inner", "ws/src/deep");
  link("ws/jn", "outside");
  for (const name of ["x-y", "[a]b", "x]y", "x^y", "~", "{1..3}"])
    link(`ws/${name}`, "outside/deep");
  file("ws/key.pem", "k\n");
  if (!onWindows) return;
  file("ws/short.lnk", "L");
  chmodSync(join(base, "ws/short.lnk"), 0o444);
  file("ws/text", "!<symlink>../outside/deep");
});
afterAll(() => {
  if (onWindows) chmodSync(join(base, "ws/short.lnk"), 0o666);
  rmSync(base, { recursive: true, force: true });
});

const judged = (command: string): Promise<RuleVerdict> =>
  rule({ id: "c", tool: "bash", input: { command } }, {
    workspaceRoot: join(base, "ws"),
    bg: new BackgroundHost(),
    signal: new AbortController().signal,
  } as unknown as ToolContext) as Promise<RuleVerdict>;

const asked = async (
  command: string,
): Promise<Extract<RuleVerdict, { kind: "ask" }>> => {
  const v = await judged(command);
  if (v.kind !== "ask") throw new Error(`${command}: ${v.kind}`);
  return v;
};

describe("a line that acts through a link out of the workspace", () => {
  it("asks as one that acts there, and says where the word leads", async () => {
    const LEADS: Readonly<Record<string, readonly [string, string]>> = {
      "echo x > lnk/new.txt": ["lnk/new.txt", "outside/deep/new.txt"],
      "echo x >> lnk/../secret.txt": [
        "lnk/../secret.txt",
        "outside/secret.txt",
      ],
      "cat > lnk/new.txt <<'EOF'\nx\nEOF": [
        "lnk/new.txt",
        "outside/deep/new.txt",
      ],
      "cp notes.txt lnk/": ["lnk/", "outside/deep"],
      "cp notes.txt ln?/x.txt": ["ln?/x.txt", "outside/deep/x.txt"],
      "cp -tlnk notes.txt": ["lnk", "outside/deep"],
      "cp --target-directory=lnk notes.txt": ["lnk", "outside/deep"],
      "mkdir -p lnk/new/deep": ["lnk/new/deep", "outside/deep/new/deep"],
      "touch lnk/x.txt": ["lnk/x.txt", "outside/deep/x.txt"],
      "mv notes.txt lnk/": ["lnk/", "outside/deep"],
      "mv notes.txt lnk": ["lnk", "outside/deep"],
      "mv -t lnk notes.txt": ["lnk", "outside/deep"],
      "mv -vtlnk notes.txt": ["lnk", "outside/deep"],
      "mv --target-directory=lnk notes.txt": ["lnk", "outside/deep"],
      "rm lnk/x.txt": ["lnk/x.txt", "outside/deep/x.txt"],
      "tee lnk/new.txt < notes.txt": ["lnk/new.txt", "outside/deep/new.txt"],
      "dd if=notes.txt of=lnk/x.txt": ["lnk/x.txt", "outside/deep/x.txt"],
      "truncate -s 0 lnk/x.txt": ["lnk/x.txt", "outside/deep/x.txt"],
      "git init lnk/repo": ["lnk/repo", "outside/deep/repo"],
      "python lnk/x.py": ["lnk/x.py", "outside/deep/x.py"],
      "bash -c 'echo x > lnk/new.txt'": ["lnk/new.txt", "outside/deep/new.txt"],
      // The file is made where the link points, though nothing is there yet.
      "echo x > gone": ["gone", "outside/nothing"],
      "echo x > gone/new.txt": ["gone/new.txt", "outside/nothing/new.txt"],
    };
    for (const [line, [path, target]] of Object.entries(LEADS)) {
      const v = await asked(line);
      expect(v.code, line).toBe("command_ask_outside");
      expect(v.undoable, line).toBeUndefined();
      expect(v.leads, line).toEqual([{ path, target: join(base, target) }]);
      expect(v.reason, line).toContain(`${path} leads to `);
    }
  });

  it("sees one whose name a quote in a pattern spells (2026-12-25)", async () => {
    // Without its quotes each is a class that no such name is in.
    for (const word of [
      'x[a"-"c]y',
      "x[a\\-c]y",
      "x['a-c']y",
      "x[$'a-c']y",
      "x[]-]y",
      '"["a]*',
      "'[a]'*",
      "\\[a]b*",
      "x[]a]y",
      'x[a"]"]y',
      'x["^"a]y',
      '"~"',
      "'{'1..3}",
      "{1..3'}'",
    ])
      expect((await judged(`cat ${word}/x.txt`)).kind, word).not.toBe("allow");
    // A loop's value stands in its quotes too.
    for (const line of [
      'for f in a-c; do cat x["$f"]y/x.txt; done',
      "for f in '[a]'; do cat \"$f\"*/x.txt; done",
      "for f in 'x[a'; do cat $f\"-\"c]y/x.txt; done",
      'for f in a]b; do cat "["$f/x.txt; done',
    ])
      expect((await judged(line)).kind, line).not.toBe("allow");
  });

  it("a graver class keeps its name, and says it too", async () => {
    for (const [line, path, to] of [
      ["rm -rf lnk/x.txt", "lnk/x.txt", "outside/deep/x.txt"],
      ["rm -r lnk/", "lnk/", "outside/deep"],
      ["rm -r lnk/.", "lnk/.", "outside/deep"],
    ] as const) {
      const v = await asked(line);
      expect(v.code, line).toBe("command_ask_destructive");
      expect(v.leads, line).toEqual([{ path, target: join(base, to) }]);
    }
  });

  it("a `cd` through one, and one that bash takes behind it", async () => {
    for (const [line, target] of [
      ["cd lnk && ls", "outside/deep"],
      ["pushd lnk", "outside/deep"],
      ["cd -P lnk/..", "outside"],
      // There is no `twin` in the workspace: bash goes to the one behind.
      ["cd lnk/../twin && cat x.txt", "outside/twin"],
    ] as const) {
      const v = await asked(line);
      expect(v.code, line).toBe("command_ask_cwd_escape");
      expect(v.leads?.[0]?.target, line).toBe(join(base, target));
    }
    expect(await judged("cd lnk/.. && ls")).toEqual({ kind: "allow" });
  });

  it("no approval of the program covers it", async () => {
    const scope = async (command: string): Promise<string | undefined> => {
      const v = await asked(command);
      return permissionCacheScope({
        ...v,
        id: "r",
        call: { id: "c", tool: "bash", input: { command } },
      } as PermissionRequest);
    };
    expect(await scope("cp notes.txt src/")).toBe("cp");
    for (const line of [
      "cp notes.txt lnk/",
      "tar xf a.tar -C lnk",
      "tar -xvClnk -f a.tar",
      "somewhere --out=lnk",
      `somewhere -${"v".repeat(80)}olnk`,
    ])
      expect(await scope(line), line).toBeUndefined();
  });

  it("what is done to the link itself is done inside", async () => {
    for (const [line, code] of [
      ["rm lnk", "command_ask_delete"],
      ["rm -f gone", "command_ask_delete"],
      ["mv lnk other", "command_ask_fs"],
      ["mv -t src lnk", "command_ask_fs"],
      // And a link that leads inside is none of this.
      ["echo x > inner/new.txt", "command_ask_write"],
      ["cp notes.txt inner/", "command_ask_fs"],
    ] as const) {
      const v = await asked(line);
      expect(v.code, line).toBe(code);
      expect(v.leads, line).toBeUndefined();
    }
    expect(await judged("cat inner/x.txt")).toEqual({ kind: "allow" });
  });
});

describe("a read through a link out of the workspace", () => {
  it("is refused, whatever else the line does", async () => {
    for (const line of [
      "cat lnk/x.txt",
      "cat < lnk/x.txt",
      "cat ln?/x.txt",
      "ls lnk/..",
      "echo lnk/*",
      "timeout 5 cat lnk/x.txt",
      // With automatic review on these were writes undo can take back, and
      // ran with no card.
      "mkdir -p new && cat lnk/x.txt",
      "cat lnk/x.txt > src/copy.txt",
      "cat lnk/x.txt | tee src/copy.txt",
      "rm notes.txt; head -1 lnk/x.txt",
      // bash opens the names a pattern matches, or else the pattern itself.
      "cat l[n]k/x.txt",
      "cat < l[n]k/x.txt",
      // Text that a shell is fed, or runs later.
      "bash <<'E'\ncat lnk/x.txt\nE",
      "trap 'cat lnk/x.txt' EXIT",
    ])
      expect(await judged(line), line).toMatchObject({
        kind: "deny",
        code: "path_outside_workspace",
      });
  });

  it("one whose card names the place is asked about", async () => {
    for (const [line, code] of [
      ["cat ../outside/secret.txt", "command_ask_reader_path"],
      ["cat ../outside/secret.txt > src/copy.txt", "command_ask_write"],
      ["grep -r x ../outside", "command_ask_recursive_read"],
      ["cd ../outside && cat secret.txt", "command_ask_cwd_escape"],
    ] as const)
      expect((await asked(line)).code, line).toBe(code);
  });
});

// With room for a machine that runs the whole suite at once.
describe("a line of thousands of words (2026-12-25)", {
  timeout: 60_000,
}, () => {
  const words = (n: number, word: (i: number) => string): string =>
    Array.from({ length: n }, (_, i) => word(i)).join(" ");

  it("is told in a moment, its words looked at once", async () => {
    const from = performance.now();
    for (const line of [
      `echo ${"a".repeat(98_000)}`,
      `ls ${words(9000, () => "src/*")}`,
      Array(4000).fill("cat notes.txt").join(" | "),
    ])
      expect((await judged(line)).kind, line.slice(0, 20)).toBe("allow");
    for (const line of [
      `rg x ${words(9000, (i) => `-g '*.t${i % 97}'`)}`,
      `ls ${words(20_000, () => "~/x")}`,
      `git diff --no-index ${words(9000, (i) => (i % 2 ? "src" : "lnk"))}`,
      `some-tool ${words(16_000, (i) => `--x=${i}`)}`,
    ])
      expect((await judged(line)).kind, line.slice(0, 20)).not.toBe("allow");
    // Some three seconds; it was up to twenty for each of them.
    expect(performance.now() - from).toBeLessThan(30_000);
  });

  it("is the owner's where there are more than are looked at", async () => {
    const many = (n: number): string => `some-tool ${words(n, (i) => `w${i}`)}`;
    expect((await asked(many(2000))).code).toBe("command_ask_unknown");
    const v = await asked(many(3500));
    expect([v.code, ...(v.codes ?? [])]).toContain("command_ask_harness_state");
  });

  it("and a long text hides none of the words behind it, nor one in it", async () => {
    for (const folder of [".herta/memory", ".git/hooks"])
      mkdirSync(join(base, "ws", folder), { recursive: true });
    symlinkSync(join(base, "ws/.herta"), join(base, "ws/into"), "junction");
    const signs = "a, ".repeat(5000);
    const text = `'${signs}'`;
    const burnt = words(1500, (i) => `c${i},d`);
    const codes = async (line: string): Promise<readonly string[]> => {
      const v = await asked(line);
      return [v.code ?? "", ...(v.codes ?? [])];
    };
    for (const line of [
      `some-tool ${text} into/memory`,
      `some-tool ${text} x,into/memory`,
      `some-tool ${burnt} x,into/memory`,
      `some-tool '${signs}into/memory'`,
      `some-tool '${signs}b/../into/memory'`,
    ])
      expect(await codes(line), line.slice(-30)).toContain(
        "command_ask_harness_state",
      );
    for (const line of [
      `some-tool ${text} --out .git/hooks/x`,
      `some-tool ${burnt} in=a,.git/config`,
    ])
      expect(await codes(line), line.slice(-30)).toContain(
        "command_ask_git_internals",
      );
    for (const line of [
      `some-tool ${text} src`,
      `some-tool ${burnt} x,src/deep`,
      `some-tool '${signs}b/../src'`,
    ])
      expect(await codes(line), line.slice(-30)).toEqual([
        "command_ask_unknown",
      ]);
  });

  it("where more parts than are looked at may name a place, the owner is asked", async () => {
    const line = `some-tool ${words(1500, (i) => `x${i},src/deep`)}`;
    expect((await asked(line)).code).toBe("command_ask_unknown");
    const v = await asked(`${line} ${words(1500, (i) => `y${i},src/deep`)}`);
    expect([v.code, ...(v.codes ?? [])]).toContain("command_ask_harness_state");
  });

  it("a test's filter of a thousand names runs as one of ten does", async () => {
    const names = Array.from({ length: 1500 }, (_, i) => `TestParse${i}`);
    for (const line of [
      `pytest -k "${names.join(" or ")}"`,
      `go test ./... -run '^(${names.join("|")})$'`,
      `node --test --test-name-pattern="${names.join("|")}"`,
      `npm test -- ${names.map((n, i) => `src/${n}.test.ts:${i}`).join(" ")}`,
      `npm test -- -t "${"the cursor stays, and so on: ".repeat(400)}"`,
    ])
      expect(await judged(line), line.slice(0, 40)).toEqual({ kind: "allow" });
  });
});

it("a pattern with more names than anybody looks at is asked about", async () => {
  for (let i = 0; i < 1000; i++)
    mkdirSync(join(base, "ws/many", `d${i}`), { recursive: true });
  const v = await asked("node --test many/*/*.test.js");
  expect(v.code).toBe("command_ask_unresolved");
  expect(v.reason).toContain("names more files than the harness looks at");
  for (const line of [
    "node --test src/*/*.test.js",
    // The folders of a large project.
    "node --test many/d[1-4]*/*.test.js",
  ])
    expect(await judged(line), line).toEqual({ kind: "allow" });
});

describe.runIf(onWindows)("a name as Windows opens it (2026-12-25)", () => {
  it("is what a program of Windows reads, and git and rg are ones", async () => {
    for (const line of [
      "rg x 'jn./secret.txt'",
      "rg x 'jn /secret.txt'",
      "rg x 'key.pem '",
      "rg x key.pem.",
      "grep x 'jn./secret.txt'",
      "git diff --no-index notes.txt 'jn./secret.txt'",
    ])
      expect((await judged(line)).kind, line).not.toBe("allow");
    for (const line of ["rg x notes.txt", "rg x src/deep"])
      expect(await judged(line), line).toEqual({ kind: "allow" });
  });
});

describe.runIf(onWindows)("a link that only Git Bash follows", () => {
  it("refuses the line: nobody else can tell where it leads", async () => {
    for (const line of [
      "cat short/x.txt",
      "cat text",
      "ls short/..",
      "cat sho*",
      "echo x > text",
      "echo x > short/new.txt",
      "cp notes.txt sh?rt/",
      "cd short",
      "./short/run.sh",
    ]) {
      const v = await judged(line);
      expect(v.kind, line).toBe("deny");
      expect((v as { reason: string }).reason, line).toMatch(
        /a link only Git Bash follows/,
      );
    }
    // Its file and the name bash gives it: two, so nobody can tell which.
    expect((await asked("cd shor* && ls")).code).toBe("command_ask_cwd_escape");
  });
});
