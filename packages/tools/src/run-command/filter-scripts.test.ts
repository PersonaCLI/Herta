import { describe, expect, it } from "vitest";
import { awkOnlyPrints, sedOnlyEdits } from "./filter-scripts.js";

/**
 * Scripts of sed's and awk's (ADR 0026 amendment 2026-12-24). What GNU sed
 * 4.9 and gawk 5 make of these was measured on 2026-12-25.
 */
describe("sedOnlyEdits", () => {
  it("knows the scripts that only change the lines going through", () => {
    for (const script of [
      "",
      "5p",
      "$p",
      "10,25p",
      "s/a/b/g; 1,3d",
      "s|a/b|c|gI",
      "s/a\\/b/c\\nd/2",
      's/[^"]*"//; s/[[:space:]]*$//',
      "s/[]a]//; s/[^]a]//; s/[[(]x//; s/[\\/]x//",
      "/^export function/,/^}/p",
      "\\,a/b,d",
      "/a/I,+1d; 0~2!d; 1,~4p",
      "/x/{p;q}",
      "/x/!{ s/a/b/; =; }",
      ":a;N;$!ba;s/\\n/ /g",
      "s/a/b/;ta;b",
      "y/abc/xyz/",
      "$q5",
      "# a comment; e rm x\n5p",
      // The text goes to the end of its line.
      '3i import { x } from "./x";',
      "/a/a e rm x; w y }",
      "$a\\\none\\\ntwo",
      "/a/c\\\none\n5d",
    ])
      expect(sedOnlyEdits(script), script).toBe(true);
  });

  it("knows a command, and a file a script opens", () => {
    for (const script of [
      "e",
      "1e rm x",
      "s/a/b/e",
      "s/a/b/ge",
      "s/a/b/w x",
      "w x",
      "5r x",
      "/a/{p;e rm x\n}",
      "s/a/[/;e rm x",
      "y/[a/]b/;e rm x",
      ":a;e rm x",
      "b a;e rm x",
      "5a one\ne rm x",
      "2 i one\\\\\ne rm x",
      "# one \\\ne rm x",
    ])
      expect(sedOnlyEdits(script), script).toBe(false);
  });

  it("makes nothing of a slash in brackets: seds differ about it", () => {
    for (const script of [
      "/[/s/]/e rm x",
      "/[/i]/e rm x",
      "s/x[/]y/z/;e rm x",
      "s/a/[/e;s/]/x/",
      "/[[:space:]/s/]/e rm x",
      "/[[=]=]/]/e rm x",
      "s/[/]/x/",
    ])
      expect(sedOnlyEdits(script), script).toBe(false);
  });
});

describe("awkOnlyPrints", () => {
  it("knows the programs that only print", () => {
    for (const program of [
      "{ print $2 }",
      "$3 > 100 { print $1 }",
      '{ print $1 " | " $2 }',
      '{ print $1 "->" $2 }',
      "/a|b/ { print }",
      "NR==1 || /x|y/ { print; next } /z|w/",
      '/"[^"]*"/ { n++ } END { print n / 2 " > " NR }',
      "length > 80 { print FILENAME }",
      "# it's \"a > b\n{ print $1 }",
      "{ print $1\n  if ($2 > 3) n++ }",
      "BEGIN { while ((getline line) > 0) n++ }",
      // A statement goes on behind these (2026-12-25).
      "{ print $1,\n $2 }",
      "$1 > 2 &&\n $2 > 3 ||\n $3 { print }",
      "{ x = $1 > 2 ?\n 1 :\n 2 }",
      '{ s += $2 } END { s /= NR; print s / 2 " > " NR }',
      '$1 ~ /a/ && !/b/ { print /c/ ? "y >" : "n" }',
    ])
      expect(awkOnlyPrints(program), program).toBe(true);
  });

  it("knows a command, and a file a program opens", () => {
    for (const program of [
      'BEGIN { system("rm x") }',
      '{ $1system("rm x") }',
      'BEGIN { 0xasystem("rm x") }',
      'BEGIN { x = 1getline < "x" }',
      '{ print | "sh" }',
      '{ print > "x" }',
      '{ print $1,\n $2 > "x" }',
      '{ print $1 \\\n > "x" }',
      '{ "date" | getline d }',
      'BEGIN { while ((getline line < "x") > 0) print line }',
      '@load "filefuncs"; BEGIN { }',
      'BEGIN { ARGV[1] = "../x"; ARGC = 2 } { print }',
      'BEGIN { split("../x", ARGV) } { print }',
      // Tables that hold every variable, and every function (2026-12-25).
      'BEGIN { SYMTAB["ARGV"] = 1 }',
      "BEGIN { for (f in FUNCTAB) print f }",
      '{ print a ?\n "x" : "y" > "x" }',
      '{ print a &&\n b | "sh" }',
      "BEGIN { getline x < ARGV[1] }",
    ])
      expect(awkOnlyPrints(program), program).toBe(false);
  });

  it("is not fooled about where a string or a pattern ends", () => {
    for (const program of [
      '/[/"]/ { system("rm x") }',
      '{ print /"/; system("rm x") }',
      '{ a \\\nprint /"/; system("rm x") }',
      '# \\\nBEGIN { system("rm x") }',
      'BEGIN { x++ / 2; system("rm x"); y = 3 / 4 }',
      'BEGIN { a = (1) / 2; system("rm x"); y = 3 / 4 }',
      `BEGIN { x${" ".repeat(80)}/ 2; system("rm x"); y = 3 / 4 }`,
      'BEGIN { "a\\\nb"; system("rm x") }',
      'function print2(x) { return /"/ } BEGIN { system("rm x") }',
      // A number may end in a point, and `/=` is one sign (2026-12-25).
      'BEGIN { x = 1. / 2; print "a" > "x"; y = 1 / 1 }',
      'BEGIN { x = 4 /=/ 2; print "a" > "x"; y = 1 / 1 }',
      'BEGIN { x = 1. / 2; "date" | getline; y = 1 / 1 }',
      // A keyword to gawk alone.
      'BEGIN { case = 4; x = case / 2; print "a" > "m"; y = 1 / 1 }',
      'BEGIN { x = 1. / 2; system("rm x"); y = 1 / 1 }',
      'BEGIN { x = 1. / 2; system \\\n ("rm x"); y = 1 / 1 }',
    ])
      expect(awkOnlyPrints(program), program).toBe(false);
  });
});

it("reads a long script in a moment", () => {
  const long = 100_000;
  const started = performance.now();
  for (const piece of [
    "[^a]",
    "[]a]",
    "[",
    "/",
    "\\",
    " ",
    "a/",
    ";",
    "s/a/",
    "print ",
    '"',
    "{",
    "(",
    ",\n",
  ]) {
    const text = piece.repeat(long / piece.length);
    sedOnlyEdits(`s/${text}`);
    sedOnlyEdits(text);
    awkOnlyPrints(`/${text} > x`);
    awkOnlyPrints(`${text} > x`);
  }
  expect(performance.now() - started).toBeLessThan(4000);
});
