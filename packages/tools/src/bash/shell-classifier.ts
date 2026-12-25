import { basename, resolve } from "node:path";
import {
  EXEC_WRAPPER_PROGRAMS,
  isInterpreted,
  type LinkLead,
  programScope,
  type RiskLevel,
} from "@herta/core";
import { lookingOnce } from "../links.js";
import {
  classifyShellBody,
  GIT_INTERNALS_ASK_CODE,
  gitSubOf,
  HARNESS_STATE_ASK_CODE,
  pipedKillVerdict,
  selfKillVerdict,
  unresolvedProgramName,
  type Verdict,
} from "../run-command/classifier.js";
import { isGitMessage } from "../run-command/computed-words.js";
import {
  findDisallowedEnvKey,
  isShellLocalName,
} from "../run-command/env-guard.js";
import { UNREADABLE } from "../run-command/review-floor.js";
import { scriptsAt, takesCommands } from "../run-command/runs-its-text.js";
import type { HostIdentity } from "../run-command/self-kill.js";
import { interpreterName, isShellProgram } from "../run-command/shell-names.js";
import {
  type Findings,
  LineJudge,
  readOptions,
  type Step,
} from "./command-judge.js";
import {
  commandsOf,
  type Piece,
  piecesOf,
  type ReadCommand,
  type Reading,
  readShell,
  type ShellNode,
  visitShell,
} from "./read-line.js";
import type { Held } from "./redirect-writes.js";
import { Blocked, block, opaque, show } from "./shell-asks.js";
import { BUILTINS } from "./shell-builtins.js";
import { programWords } from "./shell-takeover.js";
import {
  destinationOf,
  isDevNull,
  leavesWorkspace,
  pointsOutside,
  relativizeInsideWorkspace,
  type ShellClassifyOpts,
} from "./shell-targets.js";

export type { Step } from "./command-judge.js";
export type { ShellClassifyOpts } from "./shell-targets.js";

/**
 * Allow / Ask / Block for a whole shell COMMAND STRING (ADR 0040, D4).
 *
 * The argv classifier (`classifyCommand`) already knows the tiers for one
 * program; the minimal contract hands the model a shell, so a call is a
 * pipeline of programs plus shell syntax. Since 2026-12-24 (ADR 0040
 * amendment) the line is read once, by bash's own rules, and followed the way
 * the shell runs it:
 *
 *   1. block scan of the raw text (catastrophic commands, fork bomb, nested
 *      interpreters) — `classifyShellBody`, no override;
 *   2. `read-line.ts` reads it into a tree: which command runs after which,
 *      in which shell, and what every substitution runs. Text it cannot
 *      follow to its end asks, for the owner alone;
 *   3. `shell-walk.ts` follows the tree: each command is judged in every
 *      directory the shell may stand in when it gets there, a loop's body
 *      once per item;
 *   4. `command-judge.ts` judges one command: its assignments, redirections
 *      and expressions, then the program — a builtin by its own rules
 *      (`shell-builtins.ts`), everything else by `classifyCommand`.
 *
 * Aggregation: any block → block; else any ask → ONE ask carrying the
 * highest risk and the joined reasons (the user sees the whole command in
 * the prompt anyway); else allow. `code` follows the highest-risk ask, so
 * the card labels the line by its most serious class.
 */
export interface ShellVerdictDetail {
  verdict: Verdict;
  /** The commands of the line, as they were read (for tests / diagnostics). */
  segments: string[];
  /**
   * Every command the verdict judged, as it judged it — a substitution's
   * body on its own, a loop body once per item, each with the directory the
   * classifier followed it to. What an allowed line READS is realpath-ed
   * from these (`checkLineReads`): re-walking the raw line instead left
   * `echo "$(cat link)"`, `cd linked && cat secret` and `for f in link; do
   * cat $f; done` reading through a link out of the workspace with no card
   * (2026-10-26, found beside Mac findings item 4). A blocked line has those
   * judged before the one that blocks.
   */
  steps: readonly Step[];
  /** The commands of text the line only holds: a heredoc a shell runs, a
   *  trap's action. What they read is looked at as well. */
  kept: readonly Step[];
  /** The DISTINCT ask-class codes of everything that asks, highest-risk
   *  first (the verdict's `code` is the first); empty unless it asks. A
   *  chained line is the minimal contract's normal shape, and `kill 574;
   *  curl localhost` labelled only 「该命令会访问网络」 hid the kill
   *  (permission lab 2026-08-17) — the card names the rest from this. */
  codes: readonly string[];
  /** Where the words lead that a link takes out of the workspace. */
  leads: readonly LinkLead[];
  /** The line as it was read. */
  reading: Reading;
}

const RISK_RANK: Record<RiskLevel, number> = {
  workspace_read: 1,
  workspace_write: 2,
  network: 3,
  workspace_destructive: 4,
};

/** Among asks of one risk these name the line: they say WHERE it acts, and a
 *  `cd ../other && git add .` is no plain git line. */
const LEADING_CODES: readonly string[] = [
  HARNESS_STATE_ASK_CODE,
  GIT_INTERNALS_ASK_CODE,
  "command_ask_outside",
  "command_ask_shared",
  "command_ask_cwd_escape",
];

/** As many as a card has room for. */
const MAX_LEADS = 5;

/** Whether a code says where a line acts, not what it does. */
export function isLeadingCode(code: string): boolean {
  return LEADING_CODES.includes(code);
}

export function classifyShellCommand(
  body: string,
  opts: ShellClassifyOpts,
): Verdict {
  return classifyShellCommandDetailed(body, opts).verdict;
}

export function classifyShellCommandDetailed(
  body: string,
  opts: ShellClassifyOpts,
): ShellVerdictDetail {
  return lookingOnce(() => classifyWhole(body, opts));
}

function classifyWhole(
  body: string,
  opts: ShellClassifyOpts,
): ShellVerdictDetail {
  const reading = readShell(body, readOptions(opts));
  const found: Findings = {
    asks: [],
    segments: [],
    steps: [],
    kept: [],
    leads: new Map(),
    spent: { again: 0, visits: 0 },
  };
  const { segments, steps, kept } = found;
  const read = { segments, steps, kept, reading, leads: [] };
  try {
    judgeLine(reading, opts, found);
  } catch (err) {
    if (!(err instanceof Blocked)) throw err;
    return { ...read, verdict: err.verdict, codes: [] };
  }
  if (found.asks.length === 0)
    return { ...read, verdict: { kind: "allow" }, codes: [] };
  // Highest risk wins; reasons joined (deduped) so the prompt says it all.
  const asks = [...found.asks].sort(
    (a, b) =>
      RISK_RANK[b.risk] - RISK_RANK[a.risk] ||
      Number(isLeadingCode(b.code)) - Number(isLeadingCode(a.code)),
  );
  const top = asks[0] as (typeof asks)[number];
  // Same preference: the note of the highest-risk ask that has one.
  const consequence = asks.find((a) => a.consequence)?.consequence;
  const leads = [...found.leads]
    .slice(0, MAX_LEADS)
    .map(([path, target]) => ({ path, target }));
  return {
    ...read,
    leads,
    verdict: {
      kind: "ask",
      risk: top.risk,
      code: top.code,
      reason: [
        ...new Set(asks.map((a) => a.reason)),
        ...leads.map((l) => show(`${l.path} leads to ${l.target}`)),
      ].join("; "),
      ...(consequence !== undefined ? { consequence } : {}),
    },
    codes: [...new Set(asks.map((a) => a.code))],
  };
}

function judgeLine(
  { text, root, unread }: Reading,
  opts: ShellClassifyOpts,
  found: Findings,
): void {
  if (text.trim() === "") block("empty command");
  // On the raw text: whatever the reader makes of it, this is what bash gets.
  const raw = classifyShellBody(text);
  if (raw.hit) block(raw.reason);
  if (opts.host !== undefined) refuseSelfKills(root, opts.host);
  if (root !== null)
    new LineJudge(opts, found).follow(root, {
      dir: opts.cwd ?? opts.workspaceRoot,
      stack: [],
    });
  if (unread !== null)
    found.asks.push(opaque(`the command ${UNREADABLE}: ${unread}`));
}

/** The kills of this app that no single command of the line spells: a body
 *  fed to a shell — commands, however its delimiter is quoted (review
 *  2026-11-05: `bash <<'EOF'` around a kill of the app asked) — and the pipes
 *  that name a process for `kill`. */
function refuseSelfKills(root: ShellNode | null, host: HostIdentity): void {
  const refuse = (verdict: Verdict | null): void => {
    if (verdict?.kind === "block") throw new Blocked(verdict);
  };
  visitShell(root, {
    node: (n) => {
      if (n.kind === "pipe")
        refuse(pipedKillVerdict(n.stages.map(textOf).join(" | "), host));
    },
    command: (c) => {
      if (!c.words.some((w) => w.literal !== null && isShellProgram(w.literal)))
        return;
      for (const r of c.redirects) {
        const script =
          r.kind === "string" ? r.target?.literal : r.heredoc?.body;
        if (script) refuse(selfKillVerdict(["bash", "-c", script], host));
      }
    },
  });
}

const textOf = (node: ShellNode): string =>
  commandsOf(node)
    .map((c) => c.text)
    .join("; ");

// ───────────────────────── the scope of an approval ─────────────────────────

/**
 * Heads whose line must yield NO cache scope and NO persisted rule.
 *
 * What these have in common is that the program a user would think they are
 * granting is not what actually runs: a wrapper runs its payload, an arming
 * builtin runs text later, a definition rebinds a name. A remembered
 * approval keyed on the head therefore covers arbitrary different payloads —
 * the most severe class the 2026-08-24 red team found, because it turns ONE
 * honest approval into a standing grant (`trap 'mkdir -p build' EXIT` covered
 * `trap 'cp ~/.ssh/id_rsa build/k' EXIT`: both scoped to "trap"). Returning
 * null (no scope) is always the safe answer here; a plausible-but-wrong name
 * is not.
 */
const SCOPE_OPAQUE_HEADS: ReadonlySet<string> = new Set([
  "command",
  "builtin",
  "trap",
  "alias",
  "jobs",
  "hash",
  "enable",
  "bind",
  "fc",
  "compgen",
  "complete",
  "compopt",
  "readonly",
  "local",
  "declare",
  "typeset",
  "export",
  "printf",
  "read",
  "mapfile",
  "readarray",
  "let",
  "[[",
  "((",
  "case",
  "for",
  "select",
  "eval",
  "source",
  ".",
  "exec",
  // Wrapper programs: the payload is the argument, not the head. The shared
  // list — a hand copy here missed macOS's `caffeinate`, `arch` and
  // `sandbox-exec` (Mac findings 2026-10-24).
  ...EXEC_WRAPPER_PROGRAMS,
  // `-execdir` and `--pre` run a program: a remembered `find` covered
  // `find . -execdir sh -c 'curl …|sh' {} ;` (red team 2026-08-24).
  "find",
  "rg",
]);

/** Readers whose name stands for no approval, as no builtin's does: where one
 *  of them asks, each use is asked about. */
const SCOPE_NOISE: ReadonlySet<string> = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "date",
  "whoami",
]);

/** Stands for a word nobody can tell; no name holds it. */
const UNKNOWN = "\0";

/** The words of the program a command runs, when an approval may be keyed on
 *  them: `:` when it has none (assignments, the redirections of a compound
 *  command). Null when they are not all that runs, nobody can tell the first,
 *  or a redirect writes a file or reads one outside the workspace. A `>` is
 *  the shell's write and none of the program's: with `touch` remembered,
 *  `echo x > package.json; touch a` ran with no card (2026-12-24). Where the
 *  files are `held`, they are remembered as what they are. */
function scopedWords(
  c: ReadCommand,
  opts: ShellClassifyOpts,
  held = false,
): string[] | null {
  const more = piecesOf(c.text).redirects.some(({ kind, target }) =>
    kind === "out"
      ? !held && !isDevNull(target.text)
      : leavesWorkspace(target, opts),
  );
  if (more || c.runs.length > 0) return null;
  const words = programWords(c).map((w) =>
    w.live || w.brace ? UNKNOWN : w.text,
  );
  const [head] = words;
  if (head === undefined) return [":"];
  return head === UNKNOWN ||
    head.includes("=") ||
    SCOPE_OPAQUE_HEADS.has(basename(head)) ||
    unresolvedProgramName(head) !== null
    ? null
    : words;
}

/**
 * The variables set for one command alone, as the words in front of it: `FOO=1
 * pytest` is remembered as that, and asks again with another value. Empty when
 * no variable asks. Null when one is set for later lines too, nobody can tell
 * to what, or it is `PATH`, with which a name may stand for any program.
 */
function setInFront({ command, words, codes }: Step): string[] | null {
  if (!codes.includes("command_ask_env")) return [];
  const [program] = words;
  if (
    program === undefined ||
    BUILTINS.has(program.text) ||
    command.redirects.some((r) => r.name !== null)
  )
    return null;
  const out: string[] = [];
  for (const [i, a] of piecesOf(command.text).assignments.entries()) {
    if (findDisallowedEnvKey({ [a.key]: "" }) === null) continue;
    if (a.key === "PATH" || a.live || a.brace || !command.assigns[i]?.whole)
      return null;
    out.push(`${a.key}=${a.value}`);
  }
  return out.length > 0 ? out : null;
}

/** `status=$?`: variables of the shell's own, as a loop's is, and nothing
 *  else. */
function setsOwnNames({ command, words, codes }: Step): boolean {
  return (
    words.length === 0 &&
    command.runs.length + command.redirects.length === 0 &&
    codes.every((c) => c === "command_ask_env") &&
    piecesOf(command.text).assignments.every((a) => isShellLocalName(a.key))
  );
}

/** Whether a program is handed a path outside the workspace. */
function isSentOutside(
  words: readonly Piece[],
  opts: ShellClassifyOpts,
): boolean {
  const argv = words.map((w) => w.text);
  const sub = gitSubOf(argv);
  const scripts = scriptsAt(interpreterName(argv[0] ?? ""), argv.slice(1));
  return words.some(
    (w, i) =>
      i > 0 &&
      !scripts.includes(i - 1) &&
      !(sub !== null && isGitMessage(argv, i, sub)) &&
      pointsOutside(w, opts),
  );
}

/**
 * The single program a command line really runs, as argv — or null.
 *
 * Feeds the approval cache for `bash` the way run_command's argv does.
 * Deliberately narrow (fail-closed): after dropping leading `cd`/`pushd`
 * commands to the folder the shell stands in ALREADY (the model's habit; any
 * other would change what a script's name means: `cd <root> && node
 * build.mjs`, typed in `sub`, was remembered as `sub`'s own `build.mjs`,
 * 2026-12-24), exactly ONE command may remain, with no command substitution,
 * no redirect into a file but one that is `held` beside what the program
 * itself asks for, and a non-empty argv. Absolute paths below that folder are
 * spelled from it. A variable set for the command stands in front.
 */
export function singleProgramArgv(
  body: string,
  opts: ShellClassifyOpts,
  { reading, steps }: ShellVerdictDetail = classifyShellCommandDetailed(
    body,
    opts,
  ),
  held: ReadonlyMap<Step, Held> = new Map(),
): string[] | null {
  const { root, unread } = reading;
  if (unread !== null || root === null) return null;
  const line = inOrder(root);
  if (line === null) return null;
  const here = opts.cwd ?? opts.workspaceRoot;
  const at = { ...opts, cwd: here };
  const staysHere = (c: ReadCommand): boolean => {
    const [verb, target, ...more] = c.words;
    if (verb?.literal !== "cd" && verb?.literal !== "pushd") return false;
    if (!target?.literal || target.glob || more.length > 0) return false;
    const dest = destinationOf(target.literal, at);
    return (
      dest !== null &&
      resolve(dest) === resolve(here) &&
      c.redirects.length + c.assigns.length === 0
    );
  };
  const first = line.findIndex((c) => !staysHere(c));
  const only = line[first];
  if (only === undefined || first !== line.length - 1) return null;
  const words = programWords(only);
  const step = steps.find((s) => s.command === only);
  const writes = step !== undefined && held.get(step) === "beside";
  if (words.length === 0 || scopedWords(only, at, writes) === null) return null;
  if (feeds(root) && takesCommands(interpreterName(words[0]?.text ?? "")))
    return null;
  const inFront = step === undefined ? null : setInFront(step);
  if (inFront === null || lookingOnce(() => isSentOutside(words, at)))
    return null;
  const from = { ...at, workspaceRoot: here };
  return [
    ...inFront,
    ...words.map((w, i) =>
      i === 0 ? w.text : relativizeInsideWorkspace(w.text, from),
    ),
  ];
}

/** The commands of a line that runs them one after the other, each whether
 *  the one before it worked or not; null when it holds any other form. */
function inOrder(node: ShellNode): ReadCommand[] | null {
  const parts =
    node.kind === "seq"
      ? node.items
      : node.kind === "and" || node.kind === "or"
        ? [node.left, node.right]
        : node.kind === "background"
          ? [node.body]
          : null;
  if (node.kind === "command") return [node.command];
  if (parts === null) return null;
  const out: ReadCommand[] = [];
  for (const part of parts) {
    const commands = inOrder(part);
    if (commands === null) return null;
    out.push(...commands);
  }
  return out;
}

/**
 * The distinct program identities a command line runs — for the approval
 * cache's scope only (ADR 0040; see `permissionCacheScope`). Null when the
 * line cannot be characterized: a substitution, a definition, a loop, a
 * redirect into a file that is not `held`, an operand that leaves the
 * workspace (a remembered
 * `prettier` covered `prettier --write ../other/x.ts`, 2026-12-24), seen
 * from the folder each command runs in: judged from the root, `cd src && tar
 * -xf v.tar -C link` wrote where src's own link leads. What asked nothing is
 * no part of it: `echo x > a.log && git status` had `git` remembered
 * (2026-12-25). A `cd` anywhere is fine for a program found by its
 * NAME (the task cache, like run_command's argv[0] scope, is
 * cwd-independent), and not for one named by where it lies: `cd sub &&
 * ./build.sh` rode a remembered `./build.sh` (2026-12-24).
 *
 * The whole LINE is uncharacterizable if any command runs something its head
 * does not name — otherwise `git commit -m wip && find ~ -execdir rm -rf {}
 * +` scoped to "git" and rode a remembered `git` approval with no card at
 * all, and so did `pnpm exec node -e '…' && pnpm run build` on `pnpm`. No
 * chained line pins an interpreter to its script.
 */
export function effectivePrograms(
  body: string,
  opts: ShellClassifyOpts,
  line: ShellVerdictDetail = classifyShellCommandDetailed(body, opts),
  held: ReadonlyMap<Step, Held> = new Map(),
): string[] | null {
  const { root, unread } = line.reading;
  if (root === null || unread !== null) return null;
  let opaque = false;
  visitShell(root, {
    node: (n) => {
      opaque ||= n.kind === "function" || n.kind === "coproc";
    },
  });
  return opaque
    ? null
    : lookingOnce(() => programsOf(line.steps, opts, held, feeds(root)));
}

/** Whether the line hands text to a program's input. */
function feeds(root: ShellNode): boolean {
  let found = false;
  visitShell(root, {
    node: (n) => {
      found ||= n.kind === "pipe";
    },
    command: (c) => {
      found ||= c.redirects.some(
        ({ kind }) => kind === "in" || kind === "heredoc" || kind === "string",
      );
    },
  });
  return found;
}

function programsOf(
  steps: readonly Step[],
  opts: ShellClassifyOpts,
  held: ReadonlyMap<Step, Held>,
  fed: boolean,
): string[] | null {
  const programs = new Set<string>();
  let moves = false;
  for (const step of steps) {
    moves ||= /^(?:cd|pushd|popd)$/.test(step.words[0]?.text ?? "");
    const writes = held.get(step);
    if (step.codes.length === 0 || writes === "only" || setsOwnNames(step))
      continue;
    const at = { ...opts, cwd: step.cwd };
    const words = scopedWords(step.command, at, writes !== undefined);
    const inFront = setInFront(step);
    if (words === null || inFront === null) return null;
    const name = words[0] as string;
    // `kill 1` and `history -w f`: no name here stands for them.
    if (inFront.length === 0 && (BUILTINS.has(name) || SCOPE_NOISE.has(name)))
      return null;
    const id = interpreterName(name);
    const scope =
      isInterpreted([id, ...words.slice(1)]) || (fed && takesCommands(id))
        ? undefined
        : programScope([...inFront, ...words]);
    if (
      scope === undefined ||
      scope.includes(UNKNOWN) ||
      isSentOutside(step.words, at)
    )
      return null;
    programs.add(scope);
  }
  const placed = [...programs].some((name) => /[\\/]/.test(name));
  return moves && placed ? null : [...programs];
}
