// biome-ignore-all lint/suspicious/noTemplateCurlyInString: bash's own ${…}, in the lines under test
import { describe, expect, it } from "vitest";
import {
  assignedIn,
  evaluate,
  holdsNumber,
  loopParts,
  mayBeCertain,
  provesNumber,
} from "./arithmetic.js";
import type { Known } from "./shell-walk.js";

const NUMBER: Known = { kind: "number" };
const text = (value: string, pattern = false): Known => ({
  kind: "text",
  text: value,
  pattern,
  loose: false,
});
/** What the line gave a value: `i` a number, `t` a text. */
const VARS = new Map<string, Known>([
  ["i", NUMBER],
  ["seven", text(" -7 ")],
  ["t", text("a[$(cmd)]")],
  ["p", text("7", true)],
]);
const settled = (expr: string): boolean => evaluate(expr, VARS).settled;

describe("evaluate — whether bash runs nothing for an expression (2026-12-24)", () => {
  it("numbers, and names the line gave a number", () => {
    for (const expr of [
      "1 + 2",
      "0x1f << 2",
      "i",
      "i++",
      "$i * 2",
      "${i} % 3 == 0 ? 1 : 2",
      "seven + 1",
      "RANDOM % 6",
      "$# + $? + ${#t} + ${#a[@]}",
      "__SUBST_NUM__ / 60",
      '"$i" + 1',
      "(i = 3) + i",
      "n = 5, n + 1",
      "",
    ])
      expect(settled(expr), expr).toBe(true);
  });

  it("a name whose value the line does not show may hold a command", () => {
    for (const expr of [
      "x",
      "x + 1",
      "$x",
      "t",
      "p",
      "n++",
      "n += 1",
      "a[0]",
      "a[i]",
      "${a[0]}",
      "${x:-1}",
      "__SUBST__",
      "'1'",
      // One name, and the value decides which.
      "a$i",
      // The assignment may be left undone.
      "0 && (n = 5), n",
      "n = x, n",
    ])
      expect(settled(expr), expr).toBe(false);
  });

  it("what an assignment leaves certain", () => {
    const sets = (expr: string) =>
      Object.fromEntries(evaluate(expr, VARS, true).sets);
    expect(sets("n = 5")).toEqual({ n: NUMBER });
    expect(sets("i++")).toEqual({ i: NUMBER });
    // Not plain, so it may fail and leave the old value.
    expect(sets("n = 1 / 0")).toEqual({ n: null });
    expect(sets("n = i")).toEqual({ n: null });
    expect(sets("1 ? n = 5 : 0")).toEqual({ n: null });
    // A name bash sets itself, or one that may be readonly with no card.
    expect(sets("RANDOM = 5")).toEqual({ RANDOM: null });
    expect(sets("PORT = 5")).toEqual({ PORT: null });
    // An expression nobody can read still says which names it assigns.
    expect(sets("a[0] = 1, b = 2")).toEqual({ a: null, b: null });
  });

  it("nothing, where bash may never come to it (2026-12-25)", () => {
    // `[[ 5 -eq 6 && n=5 -eq 5 ]]`: whoever asks has to know that it is made.
    for (const expr of ["n = 5", "n = 5, n + 1", "t = 5"])
      expect([...evaluate(expr, VARS).sets.values()], expr).toEqual([null]);
    // What was a number before is one after, made or not.
    for (const expr of ["i++", "seven = 5"])
      expect([...evaluate(expr, VARS).sets.values()], expr).toEqual([NUMBER]);
  });
});

describe("the smaller questions", () => {
  it("mayBeCertain leaves out what bash or an allowed line may hold", () => {
    expect(mayBeCertain("i")).toBe(true);
    for (const name of ["RANDOM", "IFS", "PWD", "BASH_ENV", "PORT", "NODE_ENV"])
      expect(mayBeCertain(name), name).toBe(false);
  });

  it("holdsNumber and provesNumber", () => {
    expect(holdsNumber("i", VARS)).toBe(true);
    expect(holdsNumber("RANDOM", VARS)).toBe(true);
    expect(holdsNumber("p", VARS)).toBe(false);
    expect(holdsNumber("x", VARS)).toBe(false);
    for (const word of ["$i", "-$i", "$?", "${#t}", "$i$i", "12", "+3"])
      expect(provesNumber(word, VARS), word).toBe(true);
    for (const word of ["$x", "$t", "$i/a", "", "-", "a", "$i $i"])
      expect(provesNumber(word, VARS), word).toBe(false);
  });

  it("loopParts and assignedIn", () => {
    expect(loopParts("i=0; i<3; i++")).toEqual(["i=0", " i<3", " i++"]);
    expect(loopParts(";;")).toEqual(["", "", ""]);
    expect(assignedIn("a = 1, b += 2, c == 3, ++d, e--, f[0] = 1")).toEqual([
      "a",
      "b",
      "f",
      "d",
      "e",
    ]);
  });
});
