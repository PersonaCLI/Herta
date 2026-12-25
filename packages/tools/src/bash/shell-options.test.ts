import { describe, expect, it } from "vitest";
import { type Piece, piecesOf } from "./read-line.js";
import {
  isUnknown,
  mayBeOption,
  optionsOf,
  setSettings,
  shoptSettings,
} from "./shell-options.js";

/** The words behind a builtin's name, as the reader cuts them. */
const words = (line: string): Piece[] => piecesOf(line).words;

describe("optionsOf — a builtin's options as bash's getopt reads them (2026-12-24)", () => {
  const read = (line: string, spec: string, plus = false) => {
    const { found, rest, unsure } = optionsOf(words(line), spec, { plus });
    return {
      found: found.map(
        (o) => `${o.on ? "-" : "+"}${o.letter}${o.value?.text ?? ""}`,
      ),
      rest: rest.map((w) => w.text),
      unsure: unsure?.text ?? null,
    };
  };

  it("a value apart, glued, and at the end of a cluster", () => {
    for (const line of ["-v PATH x", "-vPATH x"])
      expect(read(line, "v:"), line).toEqual({
        found: ["-vPATH"],
        rest: ["x"],
        unsure: null,
      });
    expect(read("-raPATH x", "a:r")).toMatchObject({
      found: ["-r", "-aPATH"],
      rest: ["x"],
    });
    expect(read("-ra PATH x", "a:r")).toMatchObject({
      found: ["-r", "-aPATH"],
      rest: ["x"],
    });
    expect(read("-v", "v:")).toMatchObject({ found: ["-v"], rest: [] });
  });

  it("ends at an operand, at --, and at a plus nobody takes", () => {
    expect(read("-r x -a y", "a:r")).toMatchObject({ rest: ["x", "-a", "y"] });
    expect(read("-- -r", "r")).toMatchObject({ found: [], rest: ["-r"] });
    expect(read("- x", "r")).toMatchObject({ rest: ["-", "x"] });
    expect(read("+x y", "x")).toMatchObject({ found: [], rest: ["+x", "y"] });
    expect(read("+x y", "x", true)).toMatchObject({
      found: ["+x"],
      rest: ["y"],
    });
  });

  it("a word that is an expansion may be one", () => {
    expect(read("$x y", "r").unsure).toBe("$x");
    expect(read("-r$x y", "r").unsure).toBe("-r$x");
    expect(read("'$x' y", "r").unsure).toBeNull();
    expect(read("a$x", "r").unsure).toBeNull();
    const [live, quoted, brace] = words("$x '$x' {1..99}") as [
      Piece,
      Piece,
      Piece,
    ];
    expect([live, quoted, brace].map(isUnknown)).toEqual([true, false, true]);
    expect([live, quoted, brace].map(mayBeOption)).toEqual([true, false, true]);
  });

  it("a value outside quotes may be more words than one (2026-12-25)", () => {
    expect(read("-p $x y", "p:").unsure).toBe("$x");
    expect(read("-p$x y", "p:").unsure).toBe("$x");
    expect(read('-p "$x" y', "p:").unsure).toBeNull();
    // Whatever it says first, it is told by the first of them.
    expect(read("-p $x -$y", "p:").unsure).toBe("$x");
    // A number is one word and no option.
    const isNumber = (w: Piece): boolean => w.text === "$n";
    const { unsure, rest } = optionsOf(words("-t $n $n x"), "t:", { isNumber });
    expect([unsure, rest.map((w) => w.text)]).toEqual([null, ["$n", "x"]]);
  });
});

describe("set and shopt — which settings change how later lines are read (2026-12-24)", () => {
  const set = (line: string) => setSettings(words(line));
  const shopt = (line: string) => shoptSettings(words(line));

  it("`set`: keyword, histexpand, posix, by letter, name and cluster", () => {
    for (const [line, changes] of [
      ["-k", ["keyword"]],
      ["-ek", ["keyword"]],
      ["-o keyword", ["keyword"]],
      ["-eo keyword", ["keyword"]],
      ["-H", ["histexpand"]],
      ["-o posix", ["posix"]],
      ["-o history", ["history"]],
      ["+B", ["braceexpand"]],
      ["+o interactive-comments", ["interactive-comments"]],
      ["-Z", ["Z"]],
    ] as const)
      expect(set(line).changes, line).toEqual(changes);
    for (const line of [
      "-euo pipefail",
      "-x",
      "+x",
      "+k",
      "+H",
      "+o posix",
      "-e -u",
      "-- -k",
      "a -k",
      "-o",
    ])
      expect(set(line).changes, line).toEqual([]);
  });

  it("`set`: an export of everything, an end of everything, a dump", () => {
    expect(set("-a").exports).toBe(true);
    expect(set("-eo allexport").exports).toBe(true);
    expect(set("+a").exports).toBe(false);
    expect(set("-n").stops).toBe(true);
    expect(set("-o noexec").stops).toBe(true);
    expect(set("").dumps).toBe(true);
    expect(set("-e").dumps).toBe(false);
    for (const line of ["-$flags", "$flags", "-o $name"])
      expect(set(line).live, line).toBe(true);
    expect(set("-- $x").live).toBe(false);
  });

  it("`shopt`: what is not known to leave the reading alone", () => {
    for (const [line, changes] of [
      ["-s expand_aliases", ["expand_aliases"]],
      ["-s cdable_vars nullglob", ["cdable_vars"]],
      ["-s globstar", ["globstar"]],
      ["-u sourcepath", ["sourcepath"]],
      ["-so keyword", ["keyword"]],
      ["-uo braceexpand", ["braceexpand"]],
    ] as const)
      expect(shopt(line).changes, line).toEqual(changes);
    for (const line of [
      "-s extglob nullglob",
      "-u failglob",
      "-q globstar",
      "-p",
      "globstar",
      "-uo keyword",
      // Off is how every line is read (2026-12-25).
      "-u dotglob",
      "-u nocaseglob globstar",
      "-u expand_aliases",
      "-u cdable_vars",
    ])
      expect(shopt(line).changes, line).toEqual([]);
    for (const [line, changes] of [
      ["-u interactive_comments", ["interactive_comments"]],
      ["-u globskipdots", ["globskipdots"]],
      ["-u nosuch", ["nosuch"]],
      // bash takes neither with the other.
      ["-su dotglob", ["dotglob"]],
    ] as const)
      expect(shopt(line).changes, line).toEqual(changes);
    expect(shopt("-so allexport").exports).toBe(true);
    expect(shopt("-so noexec").stops).toBe(true);
    expect(shopt("-s $name").live).toBe(true);
  });
});
