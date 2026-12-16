import { describe, expect, it } from "vitest";
import { failingLines } from "./failing-lines.js";

const names = (output: string): readonly string[] =>
  failingLines(output)?.lines ?? [];

describe("failingLines", () => {
  // Real shapes: the first three were run on 2026-12-16, the rest are each
  // runner's documented form.
  it.each([
    [
      "node --test, piped (TAP)",
      "TAP version 13\n# Subtest: one pair\nok 1 - one pair\n# Subtest: two pairs, second call\nnot ok 2 - two pairs, second call\n  ---\n  error: |-\n    Expected values to be strictly deep-equal:\n  ...\n1..2\n# fail 1",
      ["not ok 2 - two pairs, second call"],
    ],
    [
      "vitest",
      " ❯ a.test.ts (3 tests | 1 failed) 7ms\n     × two pairs, second call 4ms\n\n FAIL  a.test.ts > parser > two pairs, second call\nAssertionError: expected { b: '2' }",
      [
        "× two pairs, second call 4ms",
        "FAIL  a.test.ts > parser > two pairs, second call",
      ],
    ],
    [
      "pytest",
      ".F   [100%]\nE   AssertionError: assert\nFAILED test_a.py::test_two - AssertionError\nERROR test_b.py - ImportError\n1 failed, 1 passed in 0.06s",
      [
        "FAILED test_a.py::test_two - AssertionError",
        "ERROR test_b.py - ImportError",
      ],
    ],
    [
      "node's spec reporter names a test twice, its list has a heading",
      "✔ one pair (0.5ms)\n✖ two pairs (1.2ms)\nℹ fail 1\n\n✖ failing tests:\n\ntest at a.test.mjs:2:1\n✖ two pairs (1.2ms)",
      ["✖ two pairs (1.2ms)"],
    ],
    [
      "jest",
      "FAIL src/a.test.ts\n  ✓ one (1 ms)\n  ✕ two (3 ms)\n\n  ● Console\n\n  ● parser › two\n",
      ["FAIL src/a.test.ts", "✕ two (3 ms)", "● parser › two"],
    ],
    [
      "go",
      "=== RUN   TestTwo\n--- FAIL: TestTwo (0.00s)\nFAIL\nFAIL\texample.com/p\t0.2s",
      ["--- FAIL: TestTwo (0.00s)", "FAIL\texample.com/p\t0.2s"],
    ],
    [
      "cargo",
      "test tests::one ... ok\ntest tests::two ... FAILED\ntest result: FAILED. 1 passed; 1 failed",
      ["test tests::two ... FAILED"],
    ],
    [
      "unittest",
      "FAIL: test_two (test_a.ParserTest)\nERROR: test_three (test_a.ParserTest)\nERROR: connecting to the database",
      [
        "FAIL: test_two (test_a.ParserTest)",
        "ERROR: test_three (test_a.ParserTest)",
      ],
    ],
    ["mocha", "  1 failing\n\n  1) parser\n       two pairs:", ["1) parser"]],
    [
      "a hand-written runner (the live run of 2026-12-16)",
      "ok empty text\nFAIL two pairs, second call: Expected values to be strictly deep-equal:\n42 passed, 1 failed",
      [
        "FAIL two pairs, second call: Expected values to be strictly deep-equal:",
      ],
    ],
  ])("%s", (_name, output, expected) => {
    expect(names(output)).toEqual(expected);
  });

  it("leaves out a TAP point marked TODO or SKIP", () => {
    expect(
      failingLines("not ok 1 - later # TODO\nnot ok 2 - never # SKIP windows"),
    ).toBeNull();
  });

  it("reads a line through its colour codes and drops them", () => {
    expect(
      names("\u001b[31m     × two\u001b[39m\u001b[33m 4ms\u001b[39m"),
    ).toEqual(["× two 4ms"]);
  });

  it("keeps the first eight, counts the rest and cuts a long one", () => {
    const many = Array.from({ length: 11 }, (_, i) => `× case ${i + 1}`);
    const r = failingLines(many.join("\n"));
    expect(r?.lines).toEqual(many.slice(0, 8));
    expect(r?.more).toBe(3);
    const [long = ""] = names(`× ${"x".repeat(400)}`);
    expect(long).toHaveLength(160);
    expect(long.endsWith("…")).toBe(true);
  });

  it("answers null where no line names a failure", () => {
    expect(failingLines("")).toBeNull();
    expect(failingLines("Error: Cannot find module 'x'\n    at y")).toBeNull();
  });
});
