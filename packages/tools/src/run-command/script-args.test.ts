import { describe, expect, it } from "vitest";
import {
  handedTooMuch,
  handedToScript,
  vitestArgsAreSafe,
} from "./script-args.js";

const w = (line: string): string[] => line.split(" ").filter((x) => x !== "");

describe("handedToScript — what npm and pnpm hand to a script", () => {
  it("npm hands on its operands and all behind the dashes; pnpm everything", () => {
    for (const [line, script, args] of [
      ["npm test", "test", ""],
      ["npm t -- -t name", "test", "-t name"],
      ["npm run test src/a -- -x", "test", "src/a -x"],
      ["npm test --silent src/a", "test", "src/a"],
      ["npm run lint -- --fix", "lint", "--fix"],
      ["pnpm --filter web test -x src/a", "test", "-x src/a"],
      ["pnpm --filter=web run typecheck", "typecheck", ""],
      ["pnpm test -- -x", "test", "-x"],
    ] as const)
      expect(handedToScript(w(line)), line).toEqual({ script, args: w(args) });
    for (const line of ["npm run build", "npm install", "npm", "pnpm dev"])
      expect(handedToScript(w(line)), line).toBeNull();
  });
});

describe("handedTooMuch — a word that makes the run more than a plain one", () => {
  const word = (
    script: "test" | "lint" | "typecheck",
    line: string,
    inside?: (path: string) => boolean,
  ) => handedTooMuch({ script, args: w(line) }, inside);

  it("an option that writes or loads a file, in any spelling (2026-12-24)", () => {
    for (const [line, named] of [
      ["-u", "-u"],
      ["-iu", "-iu"],
      ["-c./x.js", "-c./x.js"],
      ["--coverage", "--coverage"],
      ["--outputFile.json=x", "--outputFile.json=x"],
      ["--output-file x", "--output-file"],
      ["--setup-files x", "--setup-files"],
      ["--setupFiles=x", "--setupFiles=x"],
      ["--globalSetup=./x.js", "--globalSetup=./x.js"],
      [
        "--poolOptions.forks.execArgv=--import=./x",
        "--poolOptions.forks.execArgv=--import=./x",
      ],
      ["--node-option=import=./x", "--node-option=import=./x"],
      ["--reporter ./x.js", "--reporter"],
      ["--reporter=json", "--reporter=json"],
      ["-R ./x.js", "-R"],
      ["-n require=./x", "-n"],
      ["-o addopts=-px", "-o"],
      ["--environment ./env.js", "--environment"],
      ["--pool ./x.js", "--pool"],
      ["--inspect-brk", "--inspect-brk"],
      ["--anything=./x.mjs", "--anything=./x.mjs"],
      ["@words.txt", "@words.txt"],
      // What opens a window or a port, and what writes beside the tests.
      ["--ui", "--ui"],
      ["--browser.headless", "--browser.headless"],
      ["--api.host=0.0.0.0", "--api.host=0.0.0.0"],
      ["--clearCache", "--clearCache"],
      ["--tls-keylog=k", "--tls-keylog=k"],
    ] as const)
      expect(word("test", line), line).toBe(named);
  });

  it("a path outside the workspace, bare or as a value", () => {
    for (const line of [
      "../other/evil.js",
      "/etc/x",
      "~/x",
      "~somebody/x.js",
      "~-/x.js",
      "~+/../x.js",
      "C:x",
      "a/../../b",
      "--dirx=../x",
      "--spec=/x",
    ])
      expect(word("test", line), line).not.toBeNull();
    // The caller knows the workspace, and says so.
    expect(word("test", "/ws/src/a.test.ts", () => true)).toBeNull();
    expect(word("test", "/ws/src/a.test.ts", () => false)).not.toBeNull();
  });

  it("leaves what only selects and prints", () => {
    for (const line of [
      "",
      "src/a.test.ts",
      "-t name",
      "-t /api/users",
      "--testNamePattern=/api/x.js",
      "--grep ../x",
      "--grep=~x",
      "--testPathPattern=src/a.test.ts",
      "--reporter=dot",
      "--reporter verbose",
      "--bail 1",
      "--verbose --runInBand",
      "--environment jsdom",
      "--maxWorkers=2",
      "--project web",
    ])
      expect(word("test", line), line).toBeNull();
  });

  it("lint and typecheck: what fixes, writes or loads (2026-12-24)", () => {
    for (const line of [
      "--fix",
      "--write",
      "--fix-only",
      "--apply-unsafe",
      "-o out.txt",
      "--output-file=x",
      "-c ./x.js",
      "--config ./x.js",
      "--rulesdir ./r",
      "--resolve-plugins-relative-to=./x",
      "-f ./formatter.js",
      "--format ./formatter.js",
      "--plugin ./x.js",
      "--cache-location ../x",
      "../other",
    ])
      expect(word("lint", line), line).not.toBeNull();
    for (const line of ["src", "--max-warnings 0", "-f json", "--quiet"])
      expect(word("lint", line), line).toBeNull();

    for (const line of [
      "--outDir x",
      "-outDir x",
      "--OUTDIR x",
      "--noEmit false",
      "--build",
      "-b",
      "--generateTrace x",
      "--tsBuildInfoFile x",
      "--html-report x",
      "@args.txt",
    ])
      expect(word("typecheck", line), line).not.toBeNull();
    for (const line of ["--noEmit", "--pretty false", "--strict", "src/a.ts"])
      expect(word("typecheck", line), line).toBeNull();
  });
});

describe("vitestArgsAreSafe — a pool of its own is a module (2026-12-24)", () => {
  it("takes vitest's pools by name, and nothing else", () => {
    expect(vitestArgsAreSafe(w("--pool forks src"))).toBe(true);
    expect(vitestArgsAreSafe(w("--pool=vmThreads"))).toBe(true);
    expect(vitestArgsAreSafe(w("--pool ./x.js"))).toBe(false);
    expect(vitestArgsAreSafe(w("--pool=evil"))).toBe(false);
    expect(vitestArgsAreSafe(w("--pool"))).toBe(false);
  });
});
