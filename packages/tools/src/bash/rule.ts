import type {
  AgentEvent,
  EventBus,
  PermissionRule,
  RulePermissionEngine,
  RuleVerdict,
  ToolCallRequest,
  ToolContext,
} from "@herta/core";
import { isCredentialPath } from "../credential-denylist.js";
import { formatInputIssues } from "../input-issues.js";
import { type SafePathDenied, staysInside } from "../path-safety.js";
import {
  peelExecWrappers,
  type Verdict,
  writtenOperands,
} from "../run-command/classifier.js";
import {
  askAbout,
  checkListedFolders,
  checkReaderArgvPaths,
  checkReadPaths,
  Looks,
  type TooMany,
} from "../run-command/reader-guard.js";
import { hostIdentity } from "../run-command/self-kill.js";
import type { Step } from "./command-judge.js";
import { previewHeredocWrites } from "./heredoc-write.js";
import { PersistentShell, SHELL_BG_ID } from "./persistent-shell.js";
import {
  heldWrites,
  readRedirectTargets,
  writesUndoable,
} from "./redirect-writes.js";
import { bashInputSchema } from "./schema.js";
import {
  classifyShellCommandDetailed,
  effectivePrograms,
  isLeadingCode,
  singleProgramArgv,
} from "./shell-classifier.js";
import { type ShellPaths, shellPathsFor } from "./shell-paths.js";
import {
  absolutePlaceOf,
  leavesWorkspace,
  type ShellClassifyOpts,
  targetOf,
} from "./shell-targets.js";
import { refusalOf, refusedByBash } from "./unfinished.js";

export interface BashRuleDeps {
  /** The bash binary the tool runs; used only for path-spelling awareness. */
  bashPath: string | null;
  /** For `patch.preview` when the command is a heredoc file write — the
   *  record then shows the write as a diff, exactly like edit_file's rule. */
  bus?: EventBus<AgentEvent>;
}

/**
 * The classes an approval "for this task" may cover (ADR 0026): what a
 * PROGRAM does. The remember is keyed on the program, so a line that also acts
 * somewhere else, or holds a word nobody can tell, gets a card each time: with
 * `git` remembered, `PATH=./evil git add .` and `cd ../other && git commit`
 * ran with none (2026-12-24). A variable set for the program is part of the
 * key.
 */
const REMEMBERED_BY_PROGRAM: ReadonlySet<string> = new Set([
  "command_ask_env",
  "command_ask_unknown",
  "command_ask_vcs",
  "command_ask_fs",
  "command_ask_delete",
  "command_ask_process",
  "command_ask_write",
  "command_ask_script",
  "command_ask_local_exec",
  "command_ask_interpreter",
]);

/**
 * Permission rule for the minimal contract's `bash` (ADR 0040, D4): the
 * shell-string classifier decides block / ask / allow; on allow, the
 * allow-listed READER segments get the same async realpath guard
 * run_command applies (an innocent-basename symlink whose target leaves the
 * repo, or names a credential, is a hard deny — TOCTOU re-check happens
 * again inside the tool before execution).
 */
export function makeBashRule(deps: BashRuleDeps): PermissionRule {
  const paths: ShellPaths = shellPathsFor(deps.bashPath);
  return async (
    call: ToolCallRequest,
    ctx: ToolContext,
  ): Promise<RuleVerdict> => {
    const parsed = bashInputSchema.safeParse(call.input);
    if (!parsed.success) {
      return {
        kind: "deny",
        code: "invalid_input",
        reason: formatInputIssues(parsed.error),
      };
    }
    const shell = ctx.bg.get(SHELL_BG_ID);
    const cwd =
      shell instanceof PersistentShell ? shell.cwd : ctx.workspaceRoot;
    const scopeOpts = { workspaceRoot: ctx.workspaceRoot, paths, cwd };
    const line = classifyShellCommandDetailed(parsed.data.command, {
      ...scopeOpts,
      host: hostIdentity(),
    });
    const { steps, kept, leads } = line;
    if (line.verdict.kind === "block") {
      return {
        kind: "deny",
        code: line.verdict.code,
        reason: line.verdict.reason,
        ...(line.verdict.suggestion !== undefined
          ? { suggestion: line.verdict.suggestion }
          : {}),
      };
    }
    if (line.verdict.kind === "ask") {
      // A line bash itself would not run needs no card: the mistake is in the
      // call, and the model fixes it by calling again.
      const refused =
        deps.bashPath === null
          ? null
          : await refusedByBash(line.reading, deps.bashPath);
      if (refused !== null) {
        const { code, message, suggestion } = refusalOf(refused);
        return { kind: "deny", code, reason: message, suggestion };
      }
    }
    // What the line's commands read, realpath-ed. Of a line that asks as well
    // (2026-12-24): with automatic review on, `mkdir -p x && cat link/secret`
    // was an undoable write and ran with no card, though the read alone is
    // refused, and on a card nothing would say where the link leads.
    const found = await checkLineReads([...steps, ...kept], scopeOpts);
    if (found !== null && found.code !== "too_many")
      return {
        kind: "deny",
        code: found.code,
        reason: found.message,
        // A refused READ (2026-08-26) withholds information, not a mutation —
        // the status gate must not cap a completed brief on it.
        risk:
          line.verdict.kind === "ask" ? line.verdict.risk : "workspace_read",
      };
    const unseen = found === null ? null : askAbout(found);
    const verdict: Verdict =
      line.verdict.kind === "ask" && unseen !== null
        ? {
            ...line.verdict,
            reason: `${line.verdict.reason}; ${unseen.reason}`,
          }
        : (unseen ?? line.verdict);
    const codes =
      unseen === null ? line.codes : [...new Set([...line.codes, unseen.code])];
    if (verdict.kind === "ask") {
      // The effective program (ADR 0040): lets the approval cache scope this
      // ask by argv[0] like run_command's (the cache applies its own
      // interpreter/shell exclusion, and keys a script-pinned
      // `node scripts/x.mjs`) — only when the line really runs one program
      // (see singleProgramArgv); otherwise every call re-prompts.
      const remembered = codes.every((c) => REMEMBERED_BY_PROGRAM.has(c));
      // What the line's redirects write, as it is before the line runs.
      const targets =
        verdict.risk === "workspace_write" && unseen === null
          ? await readRedirectTargets(line, scopeOpts)
          : [];
      const held = remembered ? heldWrites(line, scopeOpts, targets) : null;
      const argv =
        held === null
          ? null
          : singleProgramArgv(parsed.data.command, scopeOpts, line, held);
      // For the task CACHE only: the distinct programs of a chained line
      // (`git add && git commit && git status` → ["git"]), and whether it
      // writes files beside them.
      const programs =
        held !== null
          ? effectivePrograms(parsed.data.command, scopeOpts, line, held)
          : null;
      const writesFiles =
        held !== null && held.size > 0 && (programs ?? argv) !== null;
      // Everything the line changes is held for undo (ADR 0064 amendment
      // 2026-10-10): with automatic review on, it runs without a review.
      // Read from the line's own text and its targets as they are now; the
      // tool reads the targets again when it runs.
      const undoable =
        verdict.risk === "workspace_write" &&
        unseen === null &&
        writesUndoable(line, scopeOpts, targets);
      // A heredoc file write (`cat > src/x <<'EOF' … EOF`, the contract's
      // file-write idiom) is previewed like a file write: the diff the write
      // would produce reaches the ask (the card folds the body out of the
      // command box and offers the diff instead) and the record (D7 — the
      // same patch preview edit_file's rule publishes). The ask class becomes
      // the write it is; the line's other asks keep their reasons.
      const preview = await previewHeredocWrites(steps, scopeOpts);
      if (preview !== null) {
        if (preview.diff.length > 0) {
          deps.bus?.publish({
            type: "patch.preview",
            layer: "backend",
            id: call.id,
            diff: preview.diff,
            files: preview.files,
          });
        }
        // Unless the line also acts somewhere else: that is what to look at.
        const code =
          verdict.risk === "workspace_write" && !isLeadingCode(verdict.code)
            ? "command_ask_write"
            : verdict.code;
        // The write class leads; the line's other classes follow (deduped).
        const allCodes = [...new Set([code, ...codes])];
        return {
          kind: "ask",
          reason: `${preview.summary}; ${verdict.reason}`,
          risk: verdict.risk,
          code,
          ...(allCodes.length > 1 ? { codes: allCodes } : {}),
          ...(preview.diff.length > 0 ? { diff: preview.diff } : {}),
          files: preview.files,
          ...(preview.folds.length > 0 ? { shownByDiff: preview.folds } : {}),
          ...(leads.length > 0 ? { leads } : {}),
          ...(argv !== null ? { argv } : {}),
          ...(programs !== null && programs.length > 0 ? { programs } : {}),
          ...(verdict.consequence !== undefined
            ? { consequence: verdict.consequence }
            : {}),
          ...(undoable ? { undoable: true as const } : {}),
          ...(writesFiles ? { writesFiles } : {}),
          cwd,
        };
      }
      return {
        kind: "ask",
        reason: verdict.reason,
        risk: verdict.risk,
        code: verdict.code,
        ...(codes.length > 1 ? { codes } : {}),
        ...(leads.length > 0 ? { leads } : {}),
        ...(argv !== null ? { argv } : {}),
        ...(programs !== null && programs.length > 0 ? { programs } : {}),
        ...(verdict.consequence !== undefined
          ? { consequence: verdict.consequence }
          : {}),
        ...(undoable ? { undoable: true as const } : {}),
        ...(writesFiles ? { writesFiles } : {}),
        cwd,
      };
    }
    return { kind: "allow" };
  };
}

/**
 * What a line READS, realpath-ed (audit T3.4): each command's
 * reader operands, its `<` input redirects, whose target the tokenizer
 * keeps out of the words (Mac findings 2026-10-24, item 4: `cat < notes`
 * read through a link the guard refused for `cat notes`), and the folders its
 * patterns list (`echo linked/*`, 2026-12-24). The commands are the
 * classifier's `steps` — substitution bodies, unrolled loop items, each
 * from the directory a `cd` before it moved to — never the raw line, which
 * hid all three from this check. The first denial, or that there were too
 * many names to look at, or null. The rule asks it, and the tool asks again
 * just before the line runs, against a link swapped in between.
 *
 * The words are the CLASSIFIER's, `command` and its like taken off. They were
 * not, and the two layers disagreeing about where the command starts was
 * enough to switch this guard off entirely: `time cat out/win.ini` (or
 * `{ cat …; }`, `if cat …`, `! cat …`, `command cat …`) handed
 * checkReaderArgvPaths a first word of `time`, which is not a
 * PATH_READER_CMD, so it returned no candidates — and the junction-escape
 * this guard exists for (audit T3.4) went unchecked behind one harmless
 * extra word (red team 2026-08-24).
 *
 * A line that asks is checked too (2026-12-24), less what its card shows: a
 * path outside as it is written (`psql db < C:/Windows/win.ini`), what
 * follows a `cd` out of the workspace, and a file the command writes, whose
 * card tells where a link in front of it leads.
 */
export async function checkLineReads(
  steps: readonly Step[],
  opts: ShellClassifyOpts,
): Promise<SafePathDenied | TooMany | null> {
  const { workspaceRoot } = opts;
  let unseen: TooMany | null = null;
  const looks = new Looks();
  const away = new Set(
    [...new Set(steps.map((s) => s.cwd))].filter(
      (cwd) => !staysInside(workspaceRoot, cwd),
    ),
  );
  for (const { words, redirects, patterns, cwd, codes } of steps) {
    if (away.has(cwd)) continue;
    const all = words.map((w) => w.text);
    const argv = peelExecWrappers(all) ?? all;
    const written = new Set(writtenOperands(argv));
    const live = new Set(words.filter((w) => w.glob).map((w) => w.text));
    const line = {
      looks,
      native: (path: string) => absolutePlaceOf(path, { ...opts, cwd }),
      expands: (word: string) => live.has(word),
      shown: (path: string) =>
        written.has(path) ||
        (codes.length > 0 &&
          (isCredentialPath(path) ||
            leavesWorkspace(targetOf(path), { ...opts, cwd }))),
    };
    for (const found of [
      await checkReaderArgvPaths(workspaceRoot, cwd, argv, line),
      await checkReadPaths(
        workspaceRoot,
        cwd,
        redirects.filter((r) => r.kind === "in").map((r) => r.target.text),
        (path) => `input redirect < ${path}`,
        line,
      ),
      await checkListedFolders(workspaceRoot, cwd, patterns, line),
    ]) {
      if (found?.code === "too_many") unseen ??= found;
      else if (found !== null) return found;
    }
  }
  return unseen;
}

export function registerBashRule(
  engine: RulePermissionEngine,
  deps: BashRuleDeps,
): void {
  engine.registerRule("bash", makeBashRule(deps));
}
