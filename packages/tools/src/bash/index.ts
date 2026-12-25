import {
  type HertaTool,
  type OutputFn,
  type ProgressFn,
  type RunCommandData,
  summarizeShellCommand,
  type ToolCallRequest,
  type ToolContext,
  type ToolResult,
  type ToolSchema,
} from "@herta/core";
import { formatInputIssues } from "../input-issues.js";
import { failingLines } from "../run-command/failing-lines.js";
import { LiveOutput } from "../run-command/live-output.js";
import { writeRunLog } from "../run-command/logger.js";
import { redactSecrets } from "../run-command/redactor.js";
import {
  detectTestRun,
  isCheckCommand,
  isTestCommand,
} from "../run-command/test-detector.js";
import {
  WORKSPACE_GONE_SUGGESTION,
  workspaceGoneMessage,
} from "../workspace-dir.js";
import { type Pipeline, pipelinesOf } from "./last-pipeline.js";
import { noexecCommand } from "./noexec.js";
import { PersistentShell, SHELL_BG_ID } from "./persistent-shell.js";
import {
  commandsOf,
  type ReadCommand,
  readShell,
  type ShellNode,
  shellText,
  visitShell,
} from "./read-line.js";
import {
  readRedirectTargets,
  settleRedirectTargets,
  writesAccounted,
} from "./redirect-writes.js";
import { checkLineReads } from "./rule.js";
import { bashInputSchema, bashJsonSchema } from "./schema.js";
import { classifyShellCommandDetailed } from "./shell-classifier.js";
import { shellPathsFor } from "./shell-paths.js";
import { execTakesOverShell, programWords } from "./shell-takeover.js";
import { refusalOf, refusedByBash } from "./unfinished.js";

export { findBash } from "./find-bash.js";
export {
  findHeredocWrites,
  type HeredocPreview,
  type HeredocWrite,
  previewHeredocWrites,
} from "./heredoc-write.js";
export {
  PersistentShell,
  type PersistentShellOpts,
  SHELL_BG_ID,
  type ShellRunResult,
} from "./persistent-shell.js";
export { stripShellComments } from "./read-line.js";
export { makeBashRule, registerBashRule } from "./rule.js";
export type { BashInput } from "./schema.js";
export {
  classifyShellCommand,
  classifyShellCommandDetailed,
} from "./shell-classifier.js";
export {
  makeMsysPaths,
  primeShellPaths,
  type ShellPaths,
  shellPathsFor,
} from "./shell-paths.js";

/** The trained shape's description (ADR 0040) — persistence facts, the
 *  `sed -n` hint, the "background long-lived commands" nudge. The two lines
 *  the DeepSeek preset carries about internet/apt mirrors are NOT here: they
 *  describe a training sandbox, not this machine. */
export const BASH_DESCRIPTION = [
  "Run commands in a bash shell",
  '* When invoking this tool, the contents of the "command" parameter does NOT need to be XML-escaped.',
  "* State is persistent across command calls and discussions with the user.",
  "* To inspect a particular line range of a file, e.g. lines 10-25, try 'sed -n 10,25p /path/to/the/file'.",
  "* Please avoid commands that may produce a very large amount of output.",
  "* Please run long lived commands in the background, e.g. 'sleep 10 &' or start a server in the background.",
].join("\n");

/** Per-command timeout: the trained runtime's 300 s, the one limit (no
 *  per-call timeout in the schema). */
export const BASH_TIMEOUT_MS = 300_000;
/** What the MODEL sees per call: head + tail of the merged output. */
const MODEL_HEAD_CHARS = 12_000;
const MODEL_TAIL_CHARS = 4_000;
/** What the RECORD keeps as `data.stdout` (the bridge shows a bounded tail;
 *  the full text is in the .herta/logs file). Kept small so the harness
 *  payload never trips the 24K oversized-result persistence — the model
 *  reads `modelText`, not this. */
const RECORD_TAIL_CHARS = 4_000;

export interface BashToolOpts {
  /** Absolute path of the bash binary (from `findBash()`). */
  bashPath: string;
}

function clipForModel(text: string): { out: string; truncated: boolean } {
  if (text.length <= MODEL_HEAD_CHARS + MODEL_TAIL_CHARS) {
    return { out: text, truncated: false };
  }
  const omitted = text.length - MODEL_HEAD_CHARS - MODEL_TAIL_CHARS;
  return {
    out: `${text.slice(0, MODEL_HEAD_CHARS)}\n\n<response clipped> [${omitted} chars omitted — narrow the command (grep -n, sed -n, head/tail) to see them]\n\n${text.slice(-MODEL_TAIL_CHARS)}`,
    truncated: true,
  };
}

/** The shell's own spelling of the workspace, for the 板砖 prompt line —
 *  spawns nothing (mapping only) until a shell has run. */
/** A leading `cd <dir> &&`, as a model writes it ahead of the command. */
const CD_PREFIX = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*/u;

export function shellWorkspaceHint(
  bashPath: string | null,
  workspaceRoot: string,
  lang: "zh" | "en" = "zh",
): string {
  if (bashPath === null) return workspaceRoot;
  const shell = new PersistentShell({ bashPath, workspaceRoot });
  const shellForm = shell.workspaceShellPath;
  if (shellForm === workspaceRoot.replace(/\\/g, "/")) return workspaceRoot;
  return lang === "en"
    ? `${workspaceRoot} (spelled ${shellForm} inside bash)`
    : `${workspaceRoot}（bash 里写作 ${shellForm}）`;
}

/**
 * `bash(command)` — the minimal contract's shell (ADR 0040).
 *
 * One PersistentShell per brief, registered with the brief's
 * BackgroundHost so the runtime's brief-end `stopAll()` reaps it. Output is
 * redacted, persisted to `.herta/logs`, and returned to the model as plain
 * text (`modelText`) with `[exit code: N]` on non-zero, while the harness
 * gets RunCommandData (exit, duration, tail, testRun) for the record's rows.
 */
/** Which commands of a line are looked for: its test runs, or its lint and
 *  typecheck runs (`isCheckCommand`). */
type RunKind = (words: readonly string[]) => boolean;

/** The first part of a shell line that IS a test runner (`cd x && npm
 *  test` → `npm test`), or null. One walk for both readers — the result's
 *  test row and `runsTests` at dispatch — so the two cannot disagree. */
function testSegment(
  command: string,
  kind: RunKind = isTestCommand,
): string[] | null {
  const [first] = testRuns(readShell(command).root, kind);
  return first === undefined ? null : wordsOf(first);
}

/** The test runs of a line. What a substitution prints is a word of its
 *  command, not a run's output. */
function testRuns(root: ShellNode | null, kind: RunKind): ReadCommand[] {
  const out: ReadCommand[] = [];
  visitShell(root, {
    command: (c) => {
      const words = wordsOf(c);
      if (words.length > 0 && kind(words)) out.push(c);
    },
    run: () => false,
  });
  return out;
}

const wordsOf = (command: ReadCommand): string[] =>
  programWords(command).map((w) => w.text);

/** The command whose exit status is the line's own: the last of a list, what
 *  stands behind the last `&&`, the last stage of a pipe. Null where it may
 *  not have run (`if`, `||`, a loop), or runs in the background. */
function decidingCommand(
  node: ShellNode | null | undefined,
): ReadCommand | null {
  switch (node?.kind) {
    case "command":
      return node.command;
    case "seq":
      return decidingCommand(node.items.at(-1));
    case "and":
      return decidingCommand(node.right);
    case "pipe":
      return decidingCommand(node.stages.at(-1));
    case "group":
    case "subshell":
      return decidingCommand(node.body);
    default:
      return null;
  }
}

/** The exit status that speaks for a line's test run, when one does. */
export type RunnerExit =
  | { readonly read: true; readonly exit: number | null }
  | { readonly read: false };

const UNREAD: RunnerExit = { read: false };

/**
 * Whose exit status speaks for a line's test run — and whether any does.
 *
 * It was the line's own, always. But a line's exit code is its last
 * command's: `npm test 2>&1 | tee log` ends in `tee`, and `npm test; echo
 * done` in `echo`. Two of three tests failed and the record said `tests:
 * passed (exit 0)` (real run 2026-11-12). The rule now (ADR 0040 amendment
 * 2026-11-12): a test run is evidence only when the status in hand is
 * provably the runner's own, and is otherwise left out of the evidence. "A
 * missed test is recoverable; a fabricated one is not" (`test-detector.ts`).
 *
 * Read, for a line `pipelinesOf` reads:
 * - the runner is the LAST stage of the line's last pipeline: the line's
 *   exit code is its own;
 * - the runner is an earlier stage of the last pipeline: the status the
 *   shell reported for that stage, if it reported exactly as many statuses
 *   as the pipeline has stages;
 * - only `&&` joins follow the runner's pipeline, and the runner is that
 *   pipeline's last stage: the line's exit code. Zero proves the run passed.
 *   Non-zero is the run's or a later command's, and reads as a failure as
 *   it always did: it claims no pass.
 *
 * Not read: anything else after the runner (`;`, a new line, `||`), a pipe
 * after the runner with more commands behind it, a `||` before the runner (it
 * may not have run at all), and one run whose status is in hand beside another
 * whose is not (`npm test && npx vitest run | tail`).
 *
 * A line `pipelinesOf` does not read (a subshell, a heredoc, a comment, a
 * keyword…) is read only when it holds one test run and that run's exit is
 * the line's own (`decidingCommand`): `(cd a && npm test); (cd b && npm
 * test)` says nothing of the first. Nor when it sets a trap, which may end
 * that shell with another status: `(trap 'exit 0' EXIT; npm test)` passed
 * whatever the tests did (2026-12-25).
 *
 * A line with no exit code (a timeout, a dead shell) is the runner's
 * failure, as before.
 */
export function testRunnerExit(
  command: string,
  lineExit: number | null,
  pipeStatus: readonly number[] | undefined,
  kind: RunKind = isTestCommand,
): RunnerExit {
  if (lineExit === null) return { read: true, exit: null };
  const line = pipelinesOf(command);
  if (line === null) {
    const { root } = readShell(command);
    const [run, ...others] = testRuns(root, kind);
    return run !== undefined &&
      others.length === 0 &&
      run === decidingCommand(root) &&
      !commandsOf(root).some((c) => wordsOf(c)[0] === "trap")
      ? { read: true, exit: lineExit }
      : UNREAD;
  }
  const runs = line.flatMap(({ stages }, at) =>
    stages.flatMap((text, stage) =>
      testSegment(text, kind) === null
        ? []
        : [{ at, stage, last: stage === stages.length - 1 }],
    ),
  );
  const [first, ...others] = runs;
  if (first === undefined) return UNREAD;
  const { at, stage, last } = first;
  const mine = line[at] as Pipeline;
  // A `||` in front: the runner ran only if what stands before it failed.
  if (line.slice(0, at).some((p) => p.join === "||")) return UNREAD;
  if (at === line.length - 1 && others.length === 0) {
    if (last) return { read: true, exit: lineExit };
    return pipeStatus !== undefined && pipeStatus.length === mine.stages.length
      ? { read: true, exit: pipeStatus[stage] ?? lineExit }
      : UNREAD;
  }
  const onlyAnds = line.slice(at, -1).every((p) => p.join === "&&");
  return runs.every((r) => r.last) && onlyAnds
    ? { read: true, exit: lineExit }
    : UNREAD;
}

export function bashTool(opts: BashToolOpts): HertaTool {
  return {
    name: "bash",
    schema(): ToolSchema {
      return {
        name: "bash",
        description: BASH_DESCRIPTION,
        inputSchema: bashJsonSchema,
      };
    },
    summarize(input: unknown, ctx: { workspaceRoot: string }) {
      // The record header (`Running <this>`). The loop's generic form strips
      // the model's `cd <workspace> &&` prefix in the spellings it can derive
      // from the native path; only THIS shell knows the MSYS `/tmp/…` form
      // of a %TEMP% checkout (live GUI 2026-08-17: every row still read
      // "Running cd /tmp/claude/…" because the workspace lived under %TEMP%).
      const command =
        typeof input === "object" && input !== null
          ? (input as { command?: unknown }).command
          : undefined;
      if (typeof command !== "string" || command.length === 0) return undefined;
      const shellForm = shellPathsFor(opts.bashPath).toShell(ctx.workspaceRoot);
      return summarizeShellCommand(command, ctx.workspaceRoot, [shellForm]);
    },
    runsTests(input: unknown): boolean {
      const command =
        typeof input === "object" && input !== null
          ? (input as { command?: unknown }).command
          : undefined;
      return typeof command === "string" && testSegment(command) !== null;
    },
    async run(
      call: ToolCallRequest,
      ctx: ToolContext,
      _progress: ProgressFn,
      output?: OutputFn,
    ): Promise<ToolResult> {
      const parsed = bashInputSchema.safeParse(call.input);
      if (!parsed.success) {
        const message = formatInputIssues(parsed.error);
        return {
          ok: false,
          error: { code: "invalid_input", message, retryable: false },
          summary: "failed: invalid_input",
          modelText: `Parameter \`command\` is required for the bash tool: ${message}`,
        };
      }
      // The very text the rule read.
      const command = shellText(parsed.data.command);

      let shell = ctx.bg.get(SHELL_BG_ID);
      if (!(shell instanceof PersistentShell)) {
        // The shell lives for the brief; the run's journal learns each bash
        // it starts (ADR 0071 §1.6).
        const journal = ctx.journal;
        shell = new PersistentShell({
          bashPath: opts.bashPath,
          workspaceRoot: ctx.workspaceRoot,
          ...(journal !== undefined
            ? {
                onSpawn: (pid: number) =>
                  journal.recordSpawn({
                    pid,
                    command: "bash (persistent shell)",
                    role: "shell",
                  }),
                onExit: (pid: number) => journal.recordExit(pid),
                // The real shell under the launcher: what a relaunch must
                // find when the launcher died with the app (ADR 0071 §1.6).
                onShellPid: (pid, group) =>
                  journal.recordSpawn({
                    pid,
                    command: "bash (persistent shell)",
                    role: "shell",
                    msys: { pgid: group.pgid, ps: group.ps },
                  }),
              }
            : {}),
        });
        ctx.bg.register(shell);
      }
      const sh = shell as PersistentShell;
      // The rule's own verdict, taken again before the line runs (its `cd`
      // would move the cwd the rule read): `allow` is a class that changes
      // nothing a user would take back, and undo leaves it out of what it
      // names (ADR 0074 §2).
      const classifyOpts = {
        workspaceRoot: ctx.workspaceRoot,
        paths: shellPathsFor(opts.bashPath),
        cwd: sh.cwd,
      };
      const classified = classifyShellCommandDetailed(command, classifyOpts);
      // Lines that would take this shell over are refused before they are
      // sent: the call could never end, or the shell would end with it, and
      // either way every `cd` and variable of the brief would be lost.
      const refuse = (
        code: string,
        message: string,
        suggestion: string,
      ): ToolResult => ({
        ok: false,
        error: { code, message, retryable: false },
        suggestion,
        summary: `failed: ${code}`,
        modelText: `Command refused by the harness: ${message} ${suggestion}`,
      });
      // `set -n` makes this shell read every later line and run none, its
      // own closing lines included (review 2026-11-10).
      const { root } = classified.reading;
      const noexec = noexecCommand(root);
      if (noexec !== null) {
        return refuse(
          "bash_noexec",
          `\`${noexec}\` turns on noexec: this shell would read every later command and run none, so the call could never end and the shell would be lost.`,
          "To check a script's syntax, run `bash -n <file>`: a child shell reads it and runs nothing.",
        );
      }
      // `exec <program>` replaces this shell; `exec >file` moves its own
      // output, the end-of-call line with it (ADR 0040 amendment 2026-11-19).
      const takeover = execTakesOverShell(root);
      if (takeover !== null) {
        return takeover.replaces
          ? refuse(
              "bash_exec",
              `\`${takeover.command}\` would replace this shell with the program: the shell and everything set in it would be gone, and a program that keeps running would hold the call until its timeout.`,
              "Run the program without `exec`.",
            )
          : refuse(
              "bash_exec",
              `\`${takeover.command}\` would move this shell's own output for the rest of the session, so the call could never see its end.`,
              "Redirect the command's own output instead (`cmd > file`), or wrap several in `{ …; } > file`.",
            );
      }
      // A quote or heredoc left open makes this shell wait for the rest,
      // reading the end-of-call lines as part of it; a mistake in the syntax
      // ends it. The rule has asked bash already; a caller without one has
      // not.
      const refused = await refusedByBash(classified.reading, opts.bashPath);
      if (refused !== null) {
        const { code, message, suggestion } = refusalOf(refused);
        return refuse(code, message, suggestion);
      }
      const { verdict } = classified;
      const allowed = verdict.kind === "allow";
      // A line that asked and only reads (`find … -exec grep`, `git
      // --no-pager log`) changes nothing either. Its risk says so: it is the
      // line's highest.
      const readOnly =
        allowed ||
        (verdict.kind === "ask" && verdict.risk === "workspace_read");
      // What the line's redirections are about to overwrite, read while it
      // is still there (ADR 0074 amendment, 2026-10-08): this contract
      // writes its files with `cat > f <<'EOF'` and `printf … > f`, and undo
      // saw none of them.
      const redirectTargets = allowed
        ? []
        : await readRedirectTargets(classified, classifyOpts);

      // Execution-time reader realpath backstop (TOCTOU, mirrors run_command).
      // The RULE's own check (`checkLineReads`): this second look once kept
      // an older peel, so behind one harmless word it re-checked nothing
      // (perf audit 2026-09-20, found in passing). What the card of an
      // approved line showed passes here as it does there: such a line was
      // refused for reading it — `psql db < C:/Windows/win.ini`, an approved
      // `npm test < /dev/null` (review 2026-10-30).
      const { steps, kept } = classified;
      const denial = await checkLineReads([...steps, ...kept], classifyOpts);
      // Too many names to look at made the line ask, and it was allowed.
      if (denial !== null && denial.code !== "too_many") {
        return {
          ok: false,
          error: {
            code: denial.code,
            message: denial.message,
            retryable: false,
          },
          summary: `failed: ${denial.code}`,
          modelText: `Command refused by the harness: ${denial.message}`,
        };
      }

      // The live view (ADR 0073): whole lines, redacted as the result is.
      const live =
        output !== undefined ? new LiveOutput((text) => output(text)) : null;
      const r = await sh.run(command, {
        timeoutMs: BASH_TIMEOUT_MS,
        signal: ctx.signal,
        ...(live !== null
          ? { onOutput: (text: string) => live.push(text) }
          : {}),
      });
      live?.flush();
      // What they became — before an abort is answered too: a write that
      // landed is on disk whether or not the run goes on.
      const redirectWrites = await settleRedirectTargets(
        redirectTargets,
        ctx.undo,
      );
      if (ctx.signal.aborted) {
        const err = new Error("aborted");
        (err as Error & { name: string }).name = "AbortError";
        throw err;
      }

      const redacted = redactSecrets(r.output);
      const notes: string[] = [];
      if (r.cwdReset) {
        notes.push(
          `[the command left the workspace; the shell has been moved back to ${sh.workspaceShellPath}]`,
        );
      }
      if (r.freshShell && sh.spawns > 1) {
        notes.push(
          "[note: a fresh shell — the previous one was reset, so its cwd and variables are gone]",
        );
      }
      if (r.timedOut) {
        notes.push(
          `[command timed out after ${BASH_TIMEOUT_MS / 1000}s; the shell was reset — cwd and variables are lost. Run long-lived commands in the background.]`,
        );
      } else if (r.shellExited) {
        notes.push("[shell exited]");
      } else if (r.exitCode !== 0 && r.exitCode !== null) {
        notes.push(`[exit code: ${r.exitCode}]`);
      }
      const testRun = testSegment(command);
      const runner =
        testRun === null
          ? null
          : testRunnerExit(command, r.exitCode, r.pipeStatus);
      // What the line proves beside its exit code, for the report's claim
      // that the work is done: a lint or typecheck that passed, and a stage
      // that failed ahead of a pipe that did not (141: a reader that had
      // enough, `… | head`).
      const checkExit =
        allowed && testSegment(command, isCheckCommand) !== null
          ? testRunnerExit(command, r.exitCode, r.pipeStatus, isCheckCommand)
          : UNREAD;
      const checkPassed = checkExit.read && checkExit.exit === 0;
      const stageFailed =
        r.exitCode === 0 &&
        r.pipeStatus?.some((s) => s !== 0 && s !== 141) === true;
      if (runner !== null && !r.timedOut && !r.shellExited) {
        if (!runner.read) {
          // The model is told, so that it can run the tests where their
          // result is read; the record just has no test row for this line.
          notes.push(
            "[test result not recorded: the line's exit code is not the test run's own — a command follows it, or it may not have run. To have a result recorded, run the tests as the last command of the line (a pipe after them is fine).]",
          );
        } else if (runner.exit !== null && runner.exit !== r.exitCode) {
          // A runner that failed upstream of a pipe: the line exited 0, so
          // nothing above says so, and the model reads a red run as green.
          notes.push(
            `[the test runner exited ${runner.exit}; the line's exit code ${r.exitCode} is the last command of its pipe]`,
          );
        }
      }
      const modelBody = clipForModel(redacted);
      const modelText = [modelBody.out, ...notes]
        .filter((s) => s.length > 0)
        .join("\n");

      const firstLine = command.trimStart().split(/\r?\n/)[0] ?? command;
      // The bound is the command's, not the `cd` in front of it: a workspace
      // path left a receipt 22 characters of what it ran (live run 2026-11-06).
      const cd = CD_PREFIX.exec(firstLine)?.[0] ?? "";
      const ran = firstLine.slice(cd.length);
      const displayCmd = redactSecrets(
        `${cd}${ran.length > 120 ? `${ran.slice(0, 119)}…` : ran}`,
      );
      let logPath: string;
      try {
        logPath = await writeRunLog(ctx.workspaceRoot, ctx.sessionId, call.id, {
          ts: new Date().toISOString(),
          cwd: sh.cwd,
          argv: ["bash", "-c", redactSecrets(command)],
          exitCode: r.exitCode,
          signal: null,
          timedOut: r.timedOut,
          durationMs: r.durationMs,
          stdout: redacted,
          stderr: "",
          stdoutBytes: r.outputBytes,
          stderrBytes: 0,
          stdoutCapped: r.capped,
          stderrCapped: false,
        });
      } catch (err: unknown) {
        // The folder was there when the run began (`prepareWorkspace`) and
        // is not now. A shell cannot start in it either, and said only
        // `[shell exited]`.
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        const message = workspaceGoneMessage(ctx.workspaceRoot);
        const suggestion = WORKSPACE_GONE_SUGGESTION;
        return {
          ok: false,
          error: { code: "workspace_missing", message, retryable: false },
          suggestion,
          summary: "failed: workspace_missing",
          modelText: `${modelText}\n[${message}. ${suggestion}]`,
        };
      }

      const tail =
        redacted.length > RECORD_TAIL_CHARS
          ? redacted.slice(-RECORD_TAIL_CHARS)
          : redacted;
      const data: RunCommandData = {
        argv: [displayCmd],
        cwd: ".",
        exitCode: r.exitCode,
        signal: null,
        durationMs: r.durationMs,
        stdout: tail,
        stderr: "",
        stdoutTruncated: tail.length < redacted.length || r.capped,
        stderrTruncated: false,
        stdoutBytes: r.outputBytes,
        stderrBytes: 0,
        logPath,
        timedOut: r.timedOut,
        readOnly,
        ...(checkPassed ? { checkPassed: true as const } : {}),
        ...(stageFailed ? { stageFailed: true as const } : {}),
        ...(redirectWrites.length > 0
          ? {
              redirectWrites,
              writesAccounted: writesAccounted(
                classified,
                classifyOpts,
                redirectTargets,
              ),
            }
          : {}),
      };
      // Test evidence: the first segment that IS a test runner names the run
      // (`cd x && npm test` → npm test), and its verdict is the runner's own
      // exit status. A run whose own status is not in hand is no evidence:
      // the line keeps its ordinary exit row (`testRunnerExit`).
      if (testRun !== null && runner?.read === true) {
        const evidence = detectTestRun({
          argv: testRun,
          exitCode: runner.exit,
          durationMs: r.durationMs,
          timedOut: r.timedOut,
        });
        if (evidence !== null) {
          // Read here, where the whole output is: `data.stdout` is a tail.
          const failing =
            evidence.status === "failed" ? failingLines(redacted) : null;
          data.testRun = failing !== null ? { ...evidence, failing } : evidence;
        }
      }

      if (r.timedOut) {
        return {
          ok: false,
          error: {
            code: "timeout",
            message: `command exceeded ${BASH_TIMEOUT_MS}ms`,
            retryable: true,
          },
          data,
          summary: `timed out: ${displayCmd} (${BASH_TIMEOUT_MS}ms) — partial output captured, log at ${logPath}`,
          modelText,
        };
      }
      const exitText =
        r.exitCode === null ? "shell exited" : `exit ${r.exitCode}`;
      return {
        ok: true,
        data,
        summary: `ran \`${displayCmd}\` (${exitText}, ${(r.durationMs / 1000).toFixed(2)}s) — log at ${logPath}`,
        modelText,
      };
    },
  };
}
