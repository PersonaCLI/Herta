import { readFile, stat } from "node:fs/promises";
import type { LineSpan } from "@herta/core";
import { computeUnifiedDiff } from "../edit-file/engine.js";
import {
  countDiffLines,
  MAX_FILE_BYTES,
} from "../str-replace-editor/engine.js";
import type { Step } from "./command-judge.js";
import {
  inputOf,
  landsAsWritten,
  type Piece,
  type ReadCommand,
  type Redirect,
} from "./read-line.js";
import {
  isDevNull,
  resolveWorkspacePath,
  type ShellClassifyOpts,
} from "./shell-targets.js";

/**
 * The minimal contract's file-write idiom, previewed like a file write.
 *
 * The 板砖 model on the `bash` contract writes files the way its training
 * taught it: `mkdir -p src && cat > src/server.mjs <<'EOF' … EOF`. To the
 * classifier that is a redirect (an ask, correctly) — but to the user the
 * approval card then showed the WHOLE file inline as "the command", cut off
 * at the bottom of the card, under the label 未识别的命令 (owner 2026-08-17).
 * The standard contract shows the same act as `新建文件 src/server.mjs` with
 * a collapsible diff, and the record gets a patch preview. This module gives
 * the heredoc idiom that reading: for each `<<WORD` heredoc whose body goes
 * to a workspace file through `> path` / `>> path` (or `tee [-a] path`), it
 * builds the diff the write would produce (create / overwrite / append), so
 * the rule can attach it to the ask and publish it to the record, and the
 * card can fold the body out of the command box.
 *
 * Fidelity, deliberately conservative: the body is shown as the shell would
 * write it only when that is KNOWABLE from the text — a quoted terminator
 * (`<<'EOF'` / `<<"EOF"` / `<<\EOF`) makes the body literal; an unquoted one
 * expands `$var`, `$(…)`, backticks and backslashes, so it is previewed only
 * when the body contains none of those. `<<-` strips leading tabs (as bash
 * does). Anything else (a heredoc fed to a program, a variable target, a
 * target outside the workspace, a binary or oversized existing file) yields
 * no preview — the card then shows the verbatim command as before.
 */
export interface HeredocWrite {
  /** Workspace-relative POSIX path of the target. */
  readonly relative: string;
  /** Native absolute path. */
  readonly native: string;
  /** `>` / `tee` overwrite (or create) vs `>>` / `tee -a` append. */
  readonly mode: "overwrite" | "append";
  /** The body as the shell will write it (with its trailing newline). */
  readonly body: string;
  /** Line span of the heredoc BODY inside the command (0-based, inclusive
   *  start, exclusive end) — the lines between the `<<WORD` line and the
   *  terminator line. For folding the command box. */
  readonly bodyLines: LineSpan;
}

/**
 * The heredoc file writes of a line, in order. `steps` are the classifier's:
 * they know the folder each command runs in, so `cd src && cat > a.txt <<EOF`
 * is shown as the write to `src/a.txt` it is. A heredoc that is not a knowable
 * file write is skipped, as is one that writes another file each time a loop
 * comes round. Pure — no fs.
 */
export function findHeredocWrites(
  steps: readonly Step[],
  opts: ShellClassifyOpts,
): HeredocWrite[] {
  const found = new Map<ReadCommand, HeredocWrite | null>();
  for (const step of steps) {
    const write = writeOf(step, opts);
    const same = found.get(step.command);
    found.set(
      step.command,
      same === undefined || same?.native === write?.native ? write : null,
    );
  }
  return [...found.values()].filter((w) => w !== null);
}

function writeOf(step: Step, opts: ShellClassifyOpts): HeredocWrite | null {
  const doc = inputOf(step.command)?.heredoc;
  if (!doc || !landsAsWritten(doc)) return null;
  const target = heredocTarget(step);
  if (target === null) return null;
  const at = resolveWorkspacePath(target.file, { ...opts, cwd: step.cwd });
  return at === null || target.file.glob
    ? null
    : { ...at, mode: target.mode, body: doc.body, bodyLines: doc.lines };
}

/**
 * Where a command sends what it reads: `cat > path`, `cat >> path`, or `tee
 * [-a] path`. Any other program does something of its own with it: `python3 -
 * > out.txt <<'PY'` puts the script's OUTPUT in the file, and was previewed as
 * writing the script there (2026-10-08).
 */
function heredocTarget({ command, words, redirects }: Step): {
  file: Piece;
  mode: HeredocWrite["mode"];
} | null {
  // `2> log`, `2>&1`, `3> f` are no output of it.
  const moved = command.redirects.filter(movesOutput);
  const outs = redirects.filter((r) => r.kind === "out");
  const [program, ...args] = words;
  if (command.runs.length > 0 || moved.length > 1) return null;
  if (program?.text === "cat") {
    const at = command.redirects
      .filter((r) => r.kind === "out")
      .indexOf(moved[0] as Redirect);
    const out = outs[at];
    if (out === undefined || args.some((w) => w.text !== "-")) return null;
    return { file: out.target, mode: out.op === ">>" ? "append" : "overwrite" };
  }
  if (program?.text === "tee") {
    const flags = args.filter((w) => w.text.startsWith("-"));
    const [file, ...more] = args.filter((w) => !w.text.startsWith("-"));
    if (file === undefined || more.length > 0) return null;
    if (!flags.every((w) => /^(?:-a|--append|-i)$/.test(w.text))) return null;
    if (moved.some((r) => !isDevNull(r.target?.literal ?? ""))) return null;
    return {
      file,
      mode: flags.some((w) => w.text !== "-i") ? "append" : "overwrite",
    };
  }
  return null;
}

/** It says where descriptor 1 goes. */
const movesOutput = ({ op, fd, name }: Redirect): boolean =>
  name === null && (fd === "1" || (fd === null && /^[>&]/.test(op)));

export interface HeredocPreview {
  readonly files: string[];
  /** Concatenated unified diffs, one per write (empty when none apply). */
  readonly diff: string;
  /** Per-write summary for the ask reason. */
  readonly summary: string;
  /** The lines of the command that the diff shows. */
  readonly folds: readonly LineSpan[];
  readonly added: number;
  readonly removed: number;
}

/**
 * Build the diff preview for the heredoc writes of a line against the
 * files as they are on disk NOW. Async (reads the current contents); never
 * throws — an unreadable/binary/oversized target simply yields no preview
 * for that write. Returns null when nothing is previewable.
 */
export async function previewHeredocWrites(
  steps: readonly Step[],
  opts: ShellClassifyOpts,
): Promise<HeredocPreview | null> {
  const writes = findHeredocWrites(steps, opts);
  if (writes.length === 0) return null;
  const files: string[] = [];
  const diffs: string[] = [];
  const parts: string[] = [];
  const folds: LineSpan[] = [];
  let added = 0;
  let removed = 0;
  for (const w of writes) {
    let before = "";
    let exists = false;
    try {
      const info = await stat(w.native);
      if (info.isDirectory() || info.size > MAX_FILE_BYTES) continue;
      const buf = await readFile(w.native);
      if (buf.subarray(0, Math.min(4096, buf.length)).includes(0)) continue;
      before = buf.toString("utf-8");
      exists = true;
    } catch {
      // absent → create
    }
    const after = w.mode === "append" ? before + w.body : w.body;
    const diff = computeUnifiedDiff(before, after, w.relative);
    const plus = countDiffLines(diff, "+");
    const minus = countDiffLines(diff, "-");
    added += plus;
    removed += minus;
    files.push(w.relative);
    diffs.push(diff);
    if (diff.length > 0) folds.push(w.bodyLines);
    parts.push(
      !exists
        ? `creates ${w.relative} (${plus} lines)`
        : w.mode === "append"
          ? `appends to ${w.relative} (+${plus} lines)`
          : `overwrites ${w.relative} (+${plus}/-${minus} lines)`,
    );
  }
  if (files.length === 0) return null;
  return {
    files,
    diff: diffs.filter((d) => d.length > 0).join("\n"),
    summary: parts.join("; "),
    folds,
    added,
    removed,
  };
}
