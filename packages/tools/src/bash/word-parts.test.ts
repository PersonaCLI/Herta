import { describe, expect, it } from "vitest";
import { nextOf, partsOf } from "./word-parts.js";

/** Where in the word a path may begin, as the word would read in its place.
 *  The machine has a drive C. */
const parts = (word: string): string[] =>
  [...partsOf(word, (letter) => /^c$/i.test(letter))].map((p) => p.path);

describe("partsOf — where a path may begin in a word (2026-12-24)", () => {
  it("the word itself first, and what stands behind each sign", () => {
    expect(parts("a.txt")).toEqual(["a.txt"]);
    expect(parts("--out=../x")).toEqual(["--out=../x", "../x"]);
    expect(parts("in=a,../x")).toContain("../x");
    expect(parts("@list")).toContain("list");
    expect(parts("-Wl,-o,../x")).toContain("../x");
    // To the next sign too: `s3:a.txt+b` may name `a.txt`.
    expect(parts("k:a.txt+b")).toContain("a.txt");
  });

  it("what stands behind each letter of a cluster", () => {
    expect(parts("-xvClnk")).toContain("lnk");
    expect(parts("-C../x")).toContain("../x");
    expect(parts("-O2link")).toContain("link");
  });

  it("the front and the rest put the word together again", () => {
    for (const word of ["-Wl,-o,x", "--a=b:c", "-xfa", "@x", "C:/a:b"])
      for (const { front, path, rest } of partsOf(word))
        expect(front + path + rest).toBe(word);
  });

  it("a drive's colon is no sign, and an address begins no path", () => {
    expect(parts("C:/a/b")).toEqual(["C:/a/b"]);
    expect(parts("--dir=C:/a")).toEqual(["--dir=C:/a", "C:/a"]);
    expect(parts("https://example.com/x")).not.toContain("//example.com/x");
    expect(parts("file://host/x")).toContain("//host/x");
  });

  it("a letter in front of a colon is a drive only where one can stand (2026-12-25)", () => {
    // `7z x a.7z -o:/c/x` and `mytool --out:../x` name the place behind it.
    expect(parts("-o:/c/x")).toContain("/c/x");
    expect(parts("--out:../x")).toContain("../x");
    expect(parts("k:../x")).toContain("../x");
    // This machine has no drive K.
    expect(parts("K:/x")).toContain("/x");
    // Glued to a letter, behind a slash, in an address: Windows opens each.
    for (const word of ["-oC:/x", "/C:/x", "file:///C:/x", "-C:/x"])
      expect(parts(word), word).toContain("C:/x");
  });

  it("tells the first name of each, and whether it climbs (2026-12-25)", () => {
    const told = (word: string) =>
      [...partsOf(word)].map(({ path, name, climbs }) => [path, name, climbs]);
    expect(told("a=b/c,../d")).toEqual([
      ["a=b/c,../d", "a=b", false],
      ["a", "a", false],
      ["b/c,../d", "b", false],
      ["b/c", "b", false],
      ["../d", "..", true],
    ]);
    expect(told("x:y/../z")).toEqual([
      ["x:y/../z", "x:y", true],
      ["x", "x", false],
      ["y/../z", "y", true],
    ]);
    expect(told("a,b/..")).toContainEqual(["b/..", "b", true]);
    // No name is as long. Windows takes the dots off its end.
    const long = "n".repeat(256);
    expect(told(`a,${long}/x`)).toContainEqual([`${long}/x`, null, false]);
    const dots = `lnk${".".repeat(300)}`;
    expect(told(`a,${dots}/x`)).toContainEqual([`${dots}/x`, "lnk", false]);
  });

  it("tells those of a very long word in a moment (2026-12-25)", () => {
    const count = (word: string): number => {
      let n = 0;
      for (const _ of partsOf(word)) n += 1;
      return n;
    };
    const from = performance.now();
    expect(count("a,".repeat(49_000))).toBe(98_000);
    expect(count(`-${"a".repeat(98_000)}`)).toBe(98_000);
    expect(count(`${"a,".repeat(40_000)}/../x`)).toBe(80_001);
    expect(count(",C:/".repeat(24_000))).toBeGreaterThan(48_000);
    expect(performance.now() - from).toBeLessThan(5_000);
  });
});

describe("nextOf — the next match from each place in a word", () => {
  it("is the word's length where there is none", () => {
    expect([...nextOf("a/b/c", /[\\/]/g)]).toEqual([1, 1, 3, 3, 5, 5]);
    expect([...nextOf("", /x/g)]).toEqual([0]);
  });
});
