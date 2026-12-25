import { describe, expect, it } from "vitest";
import { bracesDiffer, expandBraces } from "./braces.js";

/** Every row was checked against bash 5.3 on 2026-12-24. */
describe("expandBraces — the words bash makes of one word", () => {
  it("alternatives, nested ones, and what stands around them", () => {
    for (const [word, expected] of [
      ["src/{a,b}.ts", "src/a.ts src/b.ts"],
      ["{a,b}{1,2}", "a1 a2 b1 b2"],
      ["{a,{b,c}}d", "ad bd cd"],
      ["a{,b}", "a ab"],
      ["{a,b}{c", "a{c b{c"],
      ["{a,b,}", "a b"],
      ["x{{a,b}}", "x{a} x{b}"],
      ["{}{a,b}", "{}a {}b"],
    ] as const)
      expect(expandBraces(word)?.join(" "), word).toBe(expected);
  });

  it("ranges: a range of one letter is an option (2026-12-24)", () => {
    for (const [word, expected] of [
      ["-{o..o}", "-o"],
      ["-{O..O}./x.sh", "-O./x.sh"],
      ["{1..3}", "1 2 3"],
      ["{3..1}", "3 2 1"],
      ["{1..7..3}", "1 4 7"],
      ["{01..03}", "01 02 03"],
      ["{-1..1}", "-1 0 1"],
      ["{a..e..2}", "a c e"],
    ] as const)
      expect(expandBraces(word)?.join(" "), word).toBe(expected);
  });

  it("what is no expansion stays as it is written", () => {
    for (const word of [
      "a",
      "{}",
      "{a}",
      "{a",
      "a}",
      "{1..}",
      "{..3}",
      "{1..b}",
      "{a.b}",
      "HEAD@{1}",
    ])
      expect(expandBraces(word), word).toEqual([word]);
  });

  it("is null where nobody counts on it", () => {
    expect(expandBraces("{1..64}")).toHaveLength(64);
    for (const word of [
      "{1..65}",
      "{1..99999999999}",
      "{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}",
      "{Z..a}",
    ])
      expect(expandBraces(word), word).toBeNull();
  });

  it("knows the words of which macOS's bash 3.2 makes others (2026-12-25)", () => {
    for (const [word, older] of [
      ["{01..03}", "1 2 3"],
      ["x{1..9..2}", "x{1..9..2}"],
      ["{a,{1..5..2}}", "a {1..5..2}"],
      // Its reading ends at braces that hold no sequence.
      ["{a,b}{1..c}{d,e}", "a{1..c}{d,e} b{1..c}{d,e}"],
    ] as const) {
      expect(expandBraces(word, true)?.join(" "), word).toBe(older);
      expect(bracesDiffer(word), word).toBe(true);
    }
    for (const word of [
      "{1..3}",
      "{3..1}",
      "-{o..o}",
      "src/{a,b}.ts",
      "{a}{b,c}",
      "x{{a,b}}",
      "x{y{b,c}",
      "{1..b}",
      "HEAD@{1}",
      "{Z..a}",
      "a..b",
    ])
      expect(bracesDiffer(word), word).toBe(false);
  });

  it("and for a word of more groups than anybody follows, in no time (2026-12-25)", () => {
    // One call for each of them once: six thousand ended the stack.
    expect(expandBraces("{a,b}".repeat(6000))).toBeNull();
    expect(expandBraces("{a}".repeat(6000))).toEqual(["{a}".repeat(6000)]);
    const nested = (levels: number): string =>
      `${"{a,".repeat(levels)}b${"}".repeat(levels)}`;
    expect(expandBraces(nested(8))).toHaveLength(9);
    expect(expandBraces(nested(20))).toBeNull();
    expect(expandBraces(nested(50_000))).toBeNull();
  });
});
