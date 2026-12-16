/**
 * The lines of a failed test run that say WHICH test failed.
 *
 * A command's tail is where its result is, but not always where a failure is
 * named: under `node --test` the failing test's own line stands above its
 * diff and its stack, 42 lines from the end of a two-test file (measured
 * 2026-12-16). The record's bounded tail then shows a stack and the counts,
 * and Herta, who reads nothing else of the run, filled the name in herself.
 *
 * Verbatim lines, never a parse: each pattern only recognizes how a runner
 * opens such a line. A runner it does not know loses nothing, its tail is
 * shown as before.
 */
const FAILING_LINE: readonly RegExp[] = [
  // TAP, `node --test` when piped: `not ok 2 - name`. A TODO or SKIP point
  // is reported, not failed.
  /^\s*not ok \d+\b(?!.*# (?:TODO|SKIP)\b)/iu,
  // vitest `× name`, jest `✕ name`, node's spec reporter `✖ name`, ava, bun.
  // The spec reporter heads its list with `✖ failing tests:`.
  /^\s*[×✕✖✗✘]\s+(?!failing tests:)\S/u,
  // vitest ` FAIL  file > name`, jest `FAIL file`, pytest `FAILED path::name`,
  // go `FAIL	package`, unittest `FAIL: name (module.Class)`.
  /^\s*FAIL(?:ED)?:?\s+\S/u,
  // go `--- FAIL: TestName (0.00s)`.
  /^\s*--- FAIL: \S/u,
  // cargo `test a::b ... FAILED`, deno `name ... FAILED (1ms)`.
  /\S \.\.\. FAILED\b/u,
  // pytest's and unittest's errors, which are not failed assertions.
  /^ERROR \S+\.py\b/u,
  /^ERROR: \w+ \(/u,
  // jest's detail heading, `● suite › name`; `● Console` is not one.
  /^\s*● .+ › \S/u,
  // rspec's re-run line, and the numbered lists of mocha, jasmine, phpunit.
  /^rspec \S+:\d+/u,
  /^\s*\d{1,4}\) \S/u,
];

/** A colour code a runner writes even into a pipe when told to. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC opens one.
const SGR = /\u001b\[[0-9;]*m/gu;

const MAX_LINES = 8;
const MAX_LINE_CHARS = 160;

export interface FailingLines {
  /** In the order printed, each once, cut with `…` when long. */
  readonly lines: readonly string[];
  /** How many more there were. */
  readonly more: number;
}

/** The failing tests' own lines in a failed run's output, or null when it
 *  has none this knows. */
export function failingLines(output: string): FailingLines | null {
  const seen = new Set<string>();
  for (const raw of output.split("\n")) {
    const line = raw.replace(SGR, "").trim();
    if (line.length === 0 || seen.has(line)) continue;
    if (FAILING_LINE.some((re) => re.test(line))) seen.add(line);
  }
  if (seen.size === 0) return null;
  const all = [...seen];
  return {
    lines: all
      .slice(0, MAX_LINES)
      .map((l) =>
        l.length <= MAX_LINE_CHARS ? l : `${l.slice(0, MAX_LINE_CHARS - 1)}…`,
      ),
    more: Math.max(0, all.length - MAX_LINES),
  };
}
