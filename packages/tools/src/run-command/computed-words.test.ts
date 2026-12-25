// biome-ignore-all lint/suspicious/noTemplateCurlyInString: bash's own ${…}, in the words under test
import { describe, expect, it } from "vitest";
import { SUBST, SUBST_ONE } from "../bash/read-line.js";
import {
  hidesOption,
  mayHideOption,
  usesPrintedText,
  withoutOwnPaths,
} from "./computed-words.js";

const w = (line: string): string[] =>
  line.replaceAll("<out>", SUBST).replaceAll("<one>", SUBST_ONE).split(" ");
/** Git's subcommand stands behind `git` in every line here. */
const sub = (line: string): number | null =>
  line.startsWith("git ") ? 1 : null;
const hides = (line: string) => hidesOption(w(line), sub(line));

describe("hidesOption — a word that is only computed (ADR 0045 amendment 2026-12-24)", () => {
  it("any option at all, in front of a `--`", () => {
    for (const line of [
      "git fetch <out>",
      "git grep $x",
      "git commit ${x}",
      "rg <out>",
      "sort <one>",
      // An option in front takes the `--` for its value.
      "git fetch --upload-pack -- <out>",
    ])
      expect(hides(line), line).toBe("any");
  });

  it("one that can start no program, for some of git's subcommands", () => {
    for (const line of [
      "git diff <out>",
      "git log <one>",
      "git show $x",
      "git add <out>",
      "git mv <out> src",
    ])
      expect(hides(line), line).toBe("plain");
    // The subcommand itself is none of these.
    expect(hidesOption(w("git $x diff"), 2)).toBe("any");
  });

  it("none behind it, or where the word begins with something else", () => {
    for (const line of [
      "git diff -- <out>",
      "git fetch origin -- <out>",
      "rg x -- $f",
      "git log origin/main..<one>",
      "git log --since=<one>",
    ])
      expect(hides(line), line).toBeNull();
    // Not every program reads `--` so.
    expect(hides("npm test -- <out>")).toBe("any");
  });

  it("a quoted name in front of `..HEAD` is one word, and no option (2026-12-25)", () => {
    const prints = (line: string) => usesPrintedText(w(line), sub(line));
    for (const line of [
      "git log <one>..HEAD",
      "git log --oneline <one>...HEAD",
      "git diff --stat <one>..",
      "git show <one>..origin/main",
      "git log --since=<one>",
      "git log origin/main..<one>",
    ]) {
      expect(hides(line), line).toBeNull();
      expect(prints(line), line).toBe(false);
    }
    for (const line of [
      // Several words perhaps, or two computed ends, or a path that climbs.
      "git log <out>..HEAD",
      "git log <one>..<one>",
      "git log <one>../x",
      "git log <one>../../x",
      "git log <one>.HEAD",
      "git log <one>",
      // It may start a program: `--upload-pack=x..HEAD`.
      "git fetch origin <one>..HEAD",
      "git grep x <one>..HEAD",
    ])
      expect(hides(line) !== null || prints(line), line).toBe(true);
  });

  it("behind `--` git's reading words take a path of the repository, and no other (2026-12-25)", () => {
    const left = (line: string) => withoutOwnPaths(w(line), sub(line)).length;
    for (const sub of [
      "log",
      "show",
      "blame",
      "shortlog",
      "rev-list",
      "grep x",
      "ls-files",
      "ls-tree HEAD",
      "status --short",
      "log --oneline -5",
    ]) {
      const line = `git ${sub} -- <out> <one>`;
      expect(left(line), line).toBe(w(line).length - 2);
      expect(hides(line), line).toBeNull();
      expect(usesPrintedText(w(line), 1), line).toBe(false);
    }
    for (const line of [
      // It opens any file at all.
      "git diff -- <one>",
      "git diff --no-index -- <one>",
      // Files that git does not keep.
      "git grep --no-index x -- <one>",
      "git grep --no-in x -- <one>",
      // The option in front takes the `--`.
      "git log -S -- <one>",
      "git log --format -- <one>",
      "git log <one>",
    ])
      expect(left(line), line).toBe(w(line).length);
    // A value of the shell's may be anything: `:(top)../x`, or nothing.
    expect(left("git log -- $f")).toBe(4);
  });

  it("mayHideOption itself knows no `--`", () => {
    expect(mayHideOption(w("rg x -- <out>"), null)).toBe(true);
    expect(mayHideOption(w("rg x"), null)).toBe(false);
  });
});
