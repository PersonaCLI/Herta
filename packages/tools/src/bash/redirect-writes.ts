import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import type { RedirectWriteSummary, ToolCallUndo } from "@herta/core";
import { computeUnifiedDiff } from "../edit-file/engine.js";
import { resolveSafePath } from "../path-safety.js";
import {
  countDiffLines,
  MAX_FILE_BYTES,
} from "../str-replace-editor/engine.js";
import type { Step } from "./command-judge.js";
import { landsAsWritten, type ShellNode, visitShell } from "./read-line.js";
import type { ShellVerdictDetail } from "./shell-classifier.js";
import {
  resolveWorkspacePath,
  type ShellClassifyOpts,
} from "./shell-targets.js";

/**
 * The files a shell line writes through its own redirections, kept for undo
 * (ADR 0074 amendment, 2026-10-08).
 *
 * 板砖 on the `bash` contract writes files with the shell, never through an
 * editor — `cat > f <<'EOF' … EOF` for a file, `printf '…' > f` for a line
 * or two — so the undo store saw none of its work and the 撤销 chip never
 * came. Every `> f`, `>> f` and `tee [-a] f` names its target in the text:
 * the harness reads what is there before the line runs (the editors'
 * "before") and what landed after it. What is captured is a FACT about that
 * path — these bytes before, this hash after — not a claim about what the
 * command did, so a body the shell expanded, a program's output, or a write
 * that never happened is told truly; the three-way restore does the rest.
 */

/** A redirection's target as it was before the line ran. */
export interface RedirectTarget {
  /** Workspace-relative, as the editors report it. */
  readonly relative: string;
  /** The scan's spelling of it (what `writesAccounted` matches). */
  readonly native: string;
  /** The path the editors key the undo store by (`resolveSafePath`). */
  readonly resolved: string;
  /** Its bytes before the line; null when it did not exist. */
  readonly before: Buffer | null;
}

/** What one command writes. */
interface Written {
  /** The workspace files it writes, by redirection or as `tee`'s operands. */
  readonly targets: readonly { native: string; relative: string }[];
  /** Every file it writes is among `targets` (or is `/dev/null`): none is
   *  a variable, a pattern, or somewhere outside the workspace. */
  readonly complete: boolean;
}

/** Where output goes to be dropped or shown, not kept. */
const DISCARD: ReadonlySet<string> = new Set([
  "/dev/null",
  "/dev/stdout",
  "/dev/stderr",
]);

/** What a command of the line writes, seen from the folder it runs in. */
function writtenBy(step: Step, opts: ShellClassifyOpts): Written {
  const named = step.redirects
    .filter((r) => r.kind === "out")
    .map((r) => r.target);
  const [program, ...args] = step.words;
  if (basename(program?.text ?? "") === "tee") {
    // A lone `-` is a file of that name, and so is any word behind a `--`.
    const dashes = args.findIndex((w) => w.text === "--");
    named.push(
      ...args.filter(
        (w, i) => (dashes !== -1 && i > dashes) || !/^-./.test(w.text),
      ),
    );
  }
  const targets: { native: string; relative: string }[] = [];
  let complete = true;
  for (const w of named) {
    if (DISCARD.has(w.text)) continue;
    const at = w.glob
      ? null
      : resolveWorkspacePath(w, { ...opts, cwd: step.cwd });
    // A variable, a substitution, `~`, a path outside the workspace: a
    // write this scan does not hold. On Windows bash makes a file of its own
    // of `a.txt:x`, by a name Node does not find it under.
    const stream =
      process.platform === "win32" && at?.native.includes(":", 2) === true;
    if (at === null || stream) complete = false;
    else targets.push(at);
  }
  return { targets, complete };
}

const sha256 = (b: Buffer): string =>
  createHash("sha256").update(b).digest("hex");

const looksBinary = (b: Buffer): boolean =>
  b.subarray(0, Math.min(4096, b.length)).includes(0);

/**
 * Read the targets of the line's redirections before it runs. A target the
 * editors could not write is not one: outside the workspace, Herta's own
 * state, a directory, a binary file or one past their size bound. Never
 * throws.
 */
export async function readRedirectTargets(
  { steps }: Pick<ShellVerdictDetail, "steps">,
  opts: ShellClassifyOpts,
): Promise<RedirectTarget[]> {
  const out: RedirectTarget[] = [];
  const seen = new Set<string>();
  for (const step of steps) {
    for (const t of writtenBy(step, opts).targets) {
      const safe = await resolveSafePath(opts.workspaceRoot, t.native, {
        mutation: true,
      }).catch(() => null);
      if (safe === null || !safe.ok || seen.has(safe.resolved)) continue;
      seen.add(safe.resolved);
      let before: Buffer | null = null;
      try {
        const info = await stat(safe.resolved);
        if (!info.isFile() || info.size > MAX_FILE_BYTES) continue;
        before = await readFile(safe.resolved);
        if (looksBinary(before)) continue;
      } catch (err) {
        // Absent: the line creates it. Anything else: not readable, so
        // nothing could be put back.
        if ((err as { code?: string }).code !== "ENOENT") continue;
        before = null;
      }
      out.push({
        relative: safe.relative,
        native: t.native,
        resolved: safe.resolved,
        before,
      });
    }
  }
  return out;
}

/**
 * After the line: each target whose bytes changed is handed to the undo
 * store with what it replaced and the hash it now has, and returned for the
 * run's report. A target that did not change (the line failed first, or
 * wrote the same bytes) or that is gone (something else removed it) is no
 * write. Never throws; `undo` never rejects.
 */
export async function settleRedirectTargets(
  targets: readonly RedirectTarget[],
  undo: ToolCallUndo | undefined,
): Promise<RedirectWriteSummary[]> {
  const out: RedirectWriteSummary[] = [];
  for (const t of targets) {
    let after: Buffer;
    try {
      after = await readFile(t.resolved);
    } catch {
      continue;
    }
    if (t.before !== null && after.equals(t.before)) continue;
    await undo?.captureWrite({
      path: t.resolved,
      before: t.before,
      after: sha256(after),
    });
    let added = 0;
    let removed = 0;
    if (after.length <= MAX_FILE_BYTES && !looksBinary(after)) {
      const diff = computeUnifiedDiff(
        t.before?.toString("utf-8") ?? "",
        after.toString("utf-8"),
        t.relative,
      );
      added = countDiffLines(diff, "+");
      removed = countDiffLines(diff, "-");
    }
    out.push({
      relPath: t.relative,
      created: t.before === null,
      added,
      removed,
    });
  }
  return out;
}

/** Programs that only print: with their output sent to a captured file,
 *  that file is all they change. By their bare name: `./cat` is a file of the
 *  workspace. */
const PRINTERS: ReadonlySet<string> = new Set(["cat", "printf", "echo", "tee"]);

/** The forms whose commands run once each, one after the other. */
const PLAIN: ReadonlySet<ShellNode["kind"]> = new Set([
  "command",
  "seq",
  "and",
  "or",
  "pipe",
]);

/** The classes of what is held: a file written, a folder made. */
const HELD: ReadonlySet<string> = new Set([
  "command_ask_write",
  "command_ask_fs",
]);

/**
 * Whether the files the line's redirections write are ALL it can change:
 * every writing part is a printer (`cat`, `printf`, `echo`, `tee`) whose
 * targets were read, with no command substitution and no heredoc body that
 * runs one; every other part is `allow`-class (a read, a test), `mkdir -p`
 * inside the workspace, or the model's `cd` to where the shell already is.
 * Undo then has nothing unknown to name for the line. Conservative: any
 * part it cannot follow says no.
 */
export function writesAccounted(
  line: ShellVerdictDetail,
  opts: ShellClassifyOpts,
  targets: readonly RedirectTarget[],
): boolean {
  return targets.length > 0 && heldParts(line, opts, targets) !== null;
}

/**
 * Whether everything the line changes is held (ADR 0064 amendment,
 * 2026-10-10): the files its printers write, read before it runs
 * (`writesAccounted`), and folders `mkdir -p` makes inside the workspace —
 * at least one of the two, and nothing else. Such a line runs without a
 * review when automatic review is on: undo can put back every file it
 * touches, and a new folder loses nothing.
 */
export function writesUndoable(
  line: ShellVerdictDetail,
  opts: ShellClassifyOpts,
  targets: readonly RedirectTarget[],
): boolean {
  const held = heldParts(line, opts, targets);
  return held !== null && held > 0;
}

/** Whether a command asks for its file writes alone, or for what its program
 *  does as well. */
export type Held = "only" | "beside";

/**
 * The commands of a line that write files the harness holds as it holds an
 * editor's (ADR 0026 amendment 2026-12-24): the approval of file writes for
 * the task covers that part of them. `only`: `cat > f <<'EOF'`, `npm test >
 * out.log`, and beside such a write `mkdir -p`. `beside`: `npm run build >
 * out.log`. Null when one writes a file that is not held.
 */
export function heldWrites(
  { steps }: Pick<ShellVerdictDetail, "steps">,
  opts: ShellClassifyOpts,
  targets: readonly RedirectTarget[],
): ReadonlyMap<Step, Held> | null {
  const read = new Set(targets.map((t) => t.native));
  const held = new Map<Step, Held>();
  for (const step of steps) {
    const { targets: files, complete } = writtenBy(step, opts);
    if (complete && files.length === 0) continue;
    // `{fd}> file` leaves the file open for later lines.
    const open = step.command.redirects.some((r) => r.name);
    if (!complete || open || !files.every((t) => read.has(t.native)))
      return null;
    const sent = step.redirects.filter(
      (r) => r.kind === "out" && !DISCARD.has(r.target.text),
    ).length;
    // Each `>` asks, and `tee` once for the files it is given.
    const asks = sent + (files.length > sent ? 1 : 0);
    held.set(step, step.codes.length > asks ? "beside" : "only");
  }
  if (held.size === 0) return held;
  for (const step of steps)
    if (
      step.codes.join() === "command_ask_fs" &&
      step.command.runs.length === 0 &&
      makesFolders(step, { ...opts, cwd: step.cwd })
    )
      held.set(step, "only");
  return held;
}

/** The number of parts that write or make a folder when every part of the
 *  line is held (see `writesAccounted`), else null. */
function heldParts(
  { steps, codes, reading }: ShellVerdictDetail,
  opts: ShellClassifyOpts,
  targets: readonly RedirectTarget[],
): number | null {
  if (!codes.every((c) => HELD.has(c))) return null;
  let plain = true;
  visitShell(reading.root, { node: (n) => (plain &&= PLAIN.has(n.kind)) });
  // Only the habit `cd <where the shell is> &&`: a write from anywhere else
  // is one a reader of the card would place in another folder.
  const here = steps[0]?.cwd;
  if (!plain || steps.some((s) => s.cwd !== here)) return null;
  const read = new Set(targets.map((t) => t.native));
  let changes = 0;
  for (const step of steps) {
    const { command, words } = step;
    if (command.redirects.some((r) => r.heredoc && !landsAsWritten(r.heredoc)))
      return null;
    // What asks for nothing changes nothing.
    if (step.codes.length === 0) continue;
    // `{fd}> file` leaves the file open for later lines.
    if (command.runs.length > 0 || command.redirects.some((r) => r.name))
      return null;
    if (step.codes.every((c) => c === "command_ask_write")) {
      const { targets: files, complete } = writtenBy(step, opts);
      if (!PRINTERS.has(words[0]?.text ?? "") || !complete) return null;
      if (!files.every((t) => read.has(t.native))) return null;
    } else if (
      step.codes.length > 1 ||
      !makesFolders(step, { ...opts, cwd: step.cwd })
    )
      return null;
    changes += 1;
  }
  return changes;
}

/** `mkdir -p` inside the workspace. */
function makesFolders({ words }: Step, opts: ShellClassifyOpts): boolean {
  const [program, ...args] = words;
  const flags = args.filter((w) => w.text.startsWith("-"));
  const dirs = args.filter((w) => !w.text.startsWith("-"));
  return (
    program?.text === "mkdir" &&
    dirs.length > 0 &&
    flags.every((w) => w.text === "-p" || w.text === "--parents") &&
    dirs.every((w) => {
      const at = w.glob ? null : resolveWorkspacePath(w, opts);
      // Any repository's `.git`, nested ones included, and Herta's state.
      const parts = at?.relative.toLowerCase().split("/") ?? [".git"];
      return !parts.includes(".git") && !parts.includes(".herta");
    })
  );
}
