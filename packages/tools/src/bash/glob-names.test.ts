import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lookingOnce } from "../links.js";
import { matchesOf, mayHold } from "./glob-names.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "herta-names-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("what a folder may hold (2026-12-25)", () => {
  it("one listing tells it for every name of a line", () => {
    for (const name of ["a.txt", "tool.exe"])
      writeFileSync(join(dir, name), "");
    mkdirSync(join(dir, ".git"));
    lookingOnce(() => {
      for (const name of ["a.txt", "A.TXT", ".git", ".GIT", "tool", "."])
        expect(mayHold(dir, name), name).toBe(true);
      expect(mayHold(dir, "b.txt")).toBe(false);
      writeFileSync(join(dir, "b.txt"), "");
      expect(mayHold(dir, "b.txt")).toBe(false);
    });
    expect(mayHold(dir, "b.txt")).toBe(true);
  });

  it("what no listing tells is looked at by itself", () => {
    expect(mayHold(dir, "a")).toBe(true);
    expect(mayHold(join(dir, "none"), "a")).toBe(true);
    writeFileSync(join(dir, "a.txt"), "");
    // Windows opens `a.txt` by the first, and some name by the second.
    for (const name of ["a.txt. .", "HERTA~1"])
      expect(mayHold(dir, name), name).toBe(process.platform === "win32");
  });
});

describe("what a pattern matches", () => {
  const names = () =>
    matchesOf(join(dir, "*.txt"))?.paths.map((p) => basename(p));

  it("a folder is read once for one line, and again for the next", () => {
    writeFileSync(join(dir, "a.txt"), "");
    lookingOnce(() => {
      expect(names()).toEqual(["a.txt"]);
      writeFileSync(join(dir, "b.txt"), "");
      expect(lookingOnce(names)).toEqual(["a.txt"]);
      expect(names()).toEqual(["a.txt"]);
    });
    expect(names()?.sort()).toEqual(["a.txt", "b.txt"]);
  });

  it("which of them need a look of their own", () => {
    mkdirSync(join(dir, "real/in"), { recursive: true });
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, "real/in/a.txt"), "");
    symlinkSync(join(dir, "real"), join(dir, "lnk"), "junction");
    const apart = (pattern: string) =>
      matchesOf(join(dir, pattern))?.apart.map((p) =>
        relative(dir, p).replaceAll("\\", "/"),
      );
    expect(apart("*")).toEqual(["lnk"]);
    // What lies behind the link does too, however far down.
    expect(apart("*/in")).toEqual(["lnk/in"]);
    expect(apart("*/*/a.txt")).toEqual(["lnk/in/a.txt"]);
    expect(apart(".g*")).toEqual([".git"]);
    expect(apart("real/*")).toEqual([]);
  });

  it("a name bash would cut, or expand again", () => {
    const loose = () => matchesOf(join(dir, "*.txt"))?.loose;
    writeFileSync(join(dir, "a.txt"), "");
    expect(loose()).toBe(false);
    writeFileSync(join(dir, "[b].txt"), "");
    expect(loose()).toBe(true);
    rmSync(join(dir, "[b].txt"));
    writeFileSync(join(dir, "b c.txt"), "");
    expect(loose()).toBe(true);
  });

  it("says nothing past what it reads for one line", () => {
    for (let i = 0; i < 1000; i += 1) mkdirSync(join(dir, `d${i}`));
    expect(matchesOf(join(dir, "*/x*"))).toBeNull();
    const some = () =>
      ["d1*/x*", "d2*/x*", "d3*/x*", "d[4-9]*/x*"].map(
        (p) => matchesOf(join(dir, p))?.paths.length ?? null,
      );
    expect(some()).toEqual([0, 0, 0, 0]);
    // All of one line's patterns together.
    expect(lookingOnce(some)).toEqual([0, 0, 0, null]);
  });
});
