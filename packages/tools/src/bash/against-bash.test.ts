// biome-ignore-all lint/suspicious/noTemplateCurlyInString: bash's own ${…}, in the lines under test
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBash } from "./find-bash.js";
import { matchesOf, mayBecomeOption } from "./glob-names.js";
import type { Piece } from "./read-line.js";
import { classifyShellCommandDetailed } from "./shell-classifier.js";
import { makeMsysPaths } from "./shell-paths.js";

/**
 * Words put together at random, in a folder of names that look like patterns:
 * of each the reader is sure about, bash itself hands `cat` nothing the reader
 * did not see (2026-12-25). A quote that a word loses on the way — in a class,
 * between braces, around a loop's value — was found this way, where a list of
 * cases somebody thought of had missed it. In the Mac build it is bash 3.2.
 */

const BASH = findBash();
const EACH = 1200;

/** The same words every time. */
function chance(seed: number): (n: number) => number {
  let at = seed;
  return (n) => {
    at = (Math.imul(at, 1664525) + 1013904223) >>> 0;
    return Math.floor((at / 2 ** 32) * n);
  };
}

const PARTS = [
  ..."[[[]]-!^*?ab13./~{},:=".split(""),
  ...'"a" "-" \'-\' \\- "]" \\] "[" \\[ \'!\' "^" \'\' "" $\'a\' $\'\\x2d\''.split(
    " ",
  ),
  ...'"[a]" \'[a\' "*" \'?\' \'{\' "}" "," \'.\' \\. "a-c" \'~\' \\a ":" .. d/'.split(
    " ",
  ),
];
const VALUES = [..."[[]]-!^*?ab13.{},~ ".split(""), "..", "d/", "-a"];
const USES =
  '$v "$v" x$v [$v ["$v"] ${v}] "["$v ${v}* "$v"* {$v,b} $v"-"c] [$v"-c"] $v$v [a]$v'.split(
    " ",
  );
const NAMES =
  "a b c - -a -b a-b a- [ ] [a] a] [a [a-c] [a]b ! ^ a! a^ {a,b} { } {} {1..3} ~ ~a .a .- .[ , 1 3 13 = a=b ]- [- -] a.b a..b 1.3 ab abc".split(
    " ",
  );

let folder = "";
beforeAll(() => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), "herta-words-")));
  mkdirSync(join(folder, "d"));
  for (const name of NAMES) {
    writeFileSync(join(folder, name), "");
    writeFileSync(join(folder, "d", name), "");
  }
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** What bash hands a program for each line, `cat` standing for it. */
function handed(lines: readonly string[]): string[][] {
  writeFileSync(join(folder, "d", "lines"), `${lines.join("\n")}\n`);
  const script = [
    "cat() { printf '%s\\x01' \"$@\"; }",
    'while IFS= read -r l; do eval "$l" 2>/dev/null </dev/null; echo; done < d/lines',
  ].join("\n");
  return execFileSync(BASH as string, ["--norc", "-c", script], {
    cwd: folder,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: { ...process.env, LC_ALL: "C" },
  })
    .split("\n")
    .map((line) => line.split("\x01").slice(0, -1));
}

/** A word bash hands over that the reader, sure of the line, did not see. */
function unseen(words: readonly Piece[], got: readonly string[]) {
  const same = (path: string): string =>
    path.replace(/[\\/]+$/, "").toLowerCase();
  const looked = words
    .filter((w) => w.glob)
    .map((w) => ({
      paths: matchesOf(join(folder, w.text))?.paths.map(same),
      option: mayBecomeOption(w.text, folder),
    }));
  return got.find((word) => {
    if (word === "" || words.some((w) => w.text === word)) return false;
    // A `~` asks, whatever it is.
    if (words.some((w) => w.text.startsWith("~"))) return false;
    if (word.startsWith("-") && !words.some((w) => w.text.startsWith("-")))
      if (!looked.some((l) => l.option)) return true;
    const path = join(folder, word);
    return looked.length === 0
      ? true
      : existsSync(path) &&
          !looked.some((l) => l.paths?.includes(same(path)) ?? true);
  });
}

describe.skipIf(BASH === null)("the reader's words are bash's own", () => {
  const paths =
    process.platform === "win32"
      ? makeMsysPaths(null)
      : {
          toNative: (p: string) => (p.startsWith("/") ? p : null),
          toShell: (p: string) => p,
          tmpNative: null,
        };
  const wrong = (lines: readonly string[]) => {
    const got = handed(lines);
    let sure = 0;
    const found = lines.flatMap((line, i) => {
      const { verdict, steps } = classifyShellCommandDetailed(line, {
        workspaceRoot: folder,
        cwd: folder,
        paths,
      });
      const words = steps
        .filter((s) => s.words[0]?.text === "cat")
        .flatMap((s) => s.words.slice(1));
      if (verdict.kind !== "allow" || words.some((w) => w.live || w.brace))
        return [];
      sure += 1;
      const missed = unseen(words, got[i] ?? []);
      return missed === undefined
        ? []
        : [`${line}: ${missed}, not ${words.map((w) => w.text).join(" ")}`];
    });
    // It compares something: most of them are certain.
    expect(sure).toBeGreaterThan(lines.length / 4);
    return found;
  };

  it("in a word of quotes, patterns and braces", () => {
    const next = chance(7);
    const pick = (from: readonly string[]) => from[next(from.length)] as string;
    const lines = Array.from({ length: EACH }, () => {
      const parts = Array.from({ length: 1 + next(7) }, () => pick(PARTS));
      return `cat ${parts.join("")}`;
    });
    expect(wrong(lines)).toEqual([]);
  }, 60_000);

  it("and where a loop puts a value in one", () => {
    const next = chance(11);
    const pick = (from: readonly string[]) => from[next(from.length)] as string;
    const lines = Array.from({ length: EACH }, () => {
      const parts = Array.from({ length: 1 + next(5) }, () => pick(VALUES));
      return `for v in '${parts.join("")}'; do cat ${pick(USES)}; done`;
    });
    expect(wrong(lines)).toEqual([]);
  }, 60_000);
});
