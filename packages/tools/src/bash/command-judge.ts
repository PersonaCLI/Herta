import { homedir } from "node:os";
import { isCredentialPath } from "../credential-denylist.js";
import { detectInProgressState, resolveGitDir } from "../git/repo-probe.js";
import {
  hertaWriteDenial,
  holdsHarnessHome,
  holdsWorkspace,
  namesHertaState,
} from "../path-safety.js";
import {
  classifyCommand,
  classifyShellBody,
  GIT_INTERNALS_ASK_CODE,
  HARNESS_STATE_ASK_CODE,
  isArgIndependent,
  namesAProgram,
  peelExecWrappers,
  writtenIntoGit,
} from "../run-command/classifier.js";
import {
  findDisallowedEnvKey,
  HEADLESS_ENV,
  isShellLocalName,
  steersLater,
} from "../run-command/env-guard.js";
import { readPatchTargets } from "../run-command/patch-targets.js";
import { ASSEMBLED, UNREADABLE } from "../run-command/review-floor.js";
import { isShellProgram, shellCall } from "../run-command/shell-names.js";
import {
  evaluate,
  isBashNumber,
  loopParts,
  mayBeCertain,
  provesNumber,
} from "./arithmetic.js";
import { matchesOf, mayBecomeOption } from "./glob-names.js";
import {
  commandsOf,
  holdsSubstitution,
  inputOf,
  landsAsWritten,
  type Piece,
  type Pieces,
  piecesOf,
  type ReadCommand,
  type Redirect,
  type Run,
  readEvaluated,
  readShell,
  type ShellNode,
  SUBST,
  SUBST_NUMBER,
  SUBST_ONE,
  withValue,
} from "./read-line.js";
import {
  type Ask,
  ask,
  Blocked,
  block,
  cdAsk,
  changesReading,
  envAsk,
  evaluates,
  opaque,
  readerAsk,
  show,
  unresolved,
} from "./shell-asks.js";
import { BUILTINS, EXPAND_NO_PATTERN, RUN_ANYWHERE } from "./shell-builtins.js";
import { LOCALE_NAMES, readsAlike } from "./shell-locale.js";
import {
  isSeveral,
  isUnknown,
  type Options,
  optionsOf,
} from "./shell-options.js";
import {
  awayByLink,
  gitInternalTarget,
  gitWordOf,
  hertaTargetDenial,
  homeNativeOf,
  isDevNull,
  isUnplaced,
  leavesWorkspace,
  nativeOf,
  reachesStateUnsaid,
  redirectGitShapeDenial,
  relativizeInsideWorkspace,
  type ShellClassifyOpts,
  type Target,
  targetOf,
  throughLinks,
  unknowable,
  untoldDenial,
} from "./shell-targets.js";
import {
  type Effect,
  type Judge,
  type Known,
  type Place,
  type Role,
  type Scene,
  type Spent,
  type Vars,
  walkShell,
} from "./shell-walk.js";

/**
 * What ONE command may do, judged where it runs (ADR 0040 amendment
 * 2026-12-24). `shell-walk.ts` knows the order commands run in and hands each
 * one here; `shell-builtins.ts` knows bash's own commands; every program goes
 * to the argv classifier.
 */

/** The classes whose program does what it likes with the words it is
 *  handed. */
const USES_ITS_WORDS: ReadonlySet<string> = new Set([
  "command_ask_download_exec",
  "command_ask_interpreter",
  "command_ask_local_exec",
  "command_ask_network",
  "command_ask_outside",
  "command_ask_script",
  "command_ask_shared",
  "command_ask_unknown",
]);

/** One command as it was judged: a loop's body once per item, a
 *  substitution's on its own, each in the directory it runs in. */
export interface Step {
  /** Its canonical text, with the values known of its variables. */
  readonly text: string;
  readonly cwd: string;
  /** Its words from the program on; `command` and `builtin` are taken off. */
  readonly words: readonly Piece[];
  /** The files it reads and writes. */
  readonly redirects: Pieces["redirects"];
  /** The patterns bash puts names in the place of. */
  readonly patterns: readonly string[];
  /** The classes it asks under, for itself alone; none when it is allowed. */
  readonly codes: readonly string[];
  readonly command: ReadCommand;
}

export interface Findings {
  readonly asks: Ask[];
  /** Every command's text, once. */
  readonly segments: string[];
  readonly steps: Step[];
  /** The commands of text the line only holds, a shell's heredoc or a trap's
   *  action: their positions are that text's, not the line's. */
  readonly kept: Step[];
  /** The words that a link takes out of the workspace, each with the place it
   *  leads to: on the card such a word looks like a path of the workspace. */
  readonly leads: Map<string, string>;
  readonly spent: Spent;
}

/** When text that is kept runs: at a signal, or after every command. */
type Kept = "later" | "often";

/** Guards the reading of text inside text (`trap 'trap "…" EXIT' EXIT`). */
const MAX_KEPT_DEPTH = 3;
/** A `for` list longer than this is not gone through item by item. */
const MAX_LOOP_ITEMS = 12;
/** `{1..500}`: more numbers than are written out. */
const NUMBERS = /^\{-?\d+\.\.-?\d+(?:\.\.-?\d+)?\}$/;
/** A `PS4` in which bash finds nothing to expand: it decodes `\044` too. */
const PLAIN_PROMPT = /^[\w\s+:.,#>=-]*$/;

const NUMBER: Known = { kind: "number" };
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ASSIGNS = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;
/** `${NAME:=value}`: an ordinary word that assigns. With `set -a` in the
 *  same line that made `: ${NODE_OPTIONS:=--require ./e.js}; npm test`
 *  arbitrary execution (red team round 3). */
const DEFAULTS = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?:?=/g;

/** Names the reader and the persistent shell use themselves. */
const RESERVED = /^__(?:subst|herta)/i;
/** Variables that change what a later line means to bash: how a word is cut,
 *  where a `cd` or `popd` leads, whether aliases are on, what a pattern
 *  matches, what a name runs. `$"…"` is looked up in the catalogue that
 *  `TEXTDOMAIN` names, and bash runs what the text it finds there holds. */
const CHANGE_LATER_LINES: ReadonlySet<string> = new Set([
  "BASH_ALIASES",
  "BASH_CMDS",
  "BASH_COMPAT",
  "CDPATH",
  "DIRSTACK",
  "GLOBIGNORE",
  "IFS",
  ...LOCALE_NAMES,
  "LOCPATH",
  "POSIXLY_CORRECT",
  "PS4",
  "TEXTDOMAIN",
  "TEXTDOMAINDIR",
]);

/** Variables bash evaluates a value for when it is given to them, beside its
 *  own numbers. */
const TAKE_A_NUMBER: ReadonlySet<string> = new Set([
  "BASH_XTRACEFD",
  "HISTCMD",
  "OPTIND",
]);

const isLocale = (name: string): boolean =>
  LOCALE_NAMES.some((n) => n === name);

const isListed = (name: string): boolean =>
  findDisallowedEnvKey({ [name]: "" }) === null;

/** Whether giving a name a value asks.
 *  - `listed`: unless it is on the env allow-list
 *  - `loose`: nor when it is plainly the script's own (`isShellLocalName`) —
 *    for what assigns without spelling `K=V`: a loop's variable, `getopts`
 *  - `quiet`: never; bash's own, no program reads it */
export type NameRule = "listed" | "loose" | "quiet";

const asksFor = (name: string, rule: NameRule): boolean =>
  rule !== "quiet" &&
  !isListed(name) &&
  !(rule === "loose" && isShellLocalName(name));

/** A command's text with every value put in that is certain. */
function withKnown(text: string, vars: Vars): string {
  let out = text;
  for (const [name, known] of vars) {
    if (!out.includes(name)) continue;
    out =
      known.kind === "number"
        ? withValue(out, name, SUBST_NUMBER)
        : withValue(
            out,
            name,
            known.text,
            known.pattern ? (known.loose ? "quoted" : "anywhere") : undefined,
          );
  }
  return out;
}

export function readOptions(opts: ShellClassifyOpts): { legacy: boolean } {
  return { legacy: opts.legacy ?? process.platform === "darwin" };
}

export class LineJudge implements Judge {
  private readonly noted = new WeakSet<ReadCommand>();

  constructor(
    readonly opts: ShellClassifyOpts,
    readonly found: Findings,
    readonly depth = 0,
    readonly kept: Kept | null = null,
    /** This text was judged before, with other values in it. */
    private readonly before = false,
  ) {}

  /** The names this text makes lists of; null: any may be one. */
  private listNames: ReadonlySet<string> | null = new Set();

  isListName(name: string): boolean {
    return this.listNames?.has(name) !== false;
  }

  /** Judges everything a tree runs, from this place on. */
  follow(root: ShellNode, from: Place, before = this.before): void {
    this.listNames = listsIn(root);
    const { spent } = this.found;
    const { lost, tooMany } = walkShell(root, from, this, spent, before);
    if (lost) this.found.asks.push(cdAsk("a cd in a loop", "nobody knows"));
    if (tooMany)
      this.found.asks.push(
        opaque(
          `the line runs its commands in more circumstances than are followed: it ${UNREADABLE}`,
        ),
      );
  }

  command(command: ReadCommand, scene: Scene, role: Role): Effect {
    const before = this.noted.has(command);
    if (!before) {
      this.noted.add(command);
      if (command.words.length + command.assigns.length > 0)
        this.found.segments.push(command.text);
      const blocked = classifyShellBody(command.text);
      if (blocked.hit) block(blocked.reason);
    }
    return new Judgement(this, command, scene, before || this.before).run(role);
  }

  loop(
    head: ReadCommand,
    scene: Scene,
    most = MAX_LOOP_ITEMS,
  ): { name: string; values: Array<Known | null> } | null {
    const { words } = piecesOf(withKnown(head.text, scene.vars));
    const [keyword, variable, inside, ...listed] = words;
    const name = variable?.text ?? "";
    if (!NAME.test(name)) return null;
    if (keyword?.text !== "for" || inside?.text !== "in" || !mayBeCertain(name))
      return { name, values: [null] };
    const opts = { ...this.opts, cwd: scene.place.dir };
    const values = listed.map((w) => itemOf(w, opts, scene.vars));
    return values.length <= Math.max(1, Math.min(MAX_LOOP_ITEMS, most))
      ? { name, values }
      : { name, values: [values.every(isDigits) ? NUMBER : null] };
  }

  form(node: Extract<ShellNode, { kind: "function" | "coproc" }>): void {
    const raised = formAsk(node);
    if (raised !== null) this.found.asks.push(raised);
  }
}

const MAKES_LISTS = /^(?:declare|typeset|local|readonly|read)$/;

/** Every name in a command that makes some variable a list: more than are
 *  one, and none left out. */
function listsIn(root: ShellNode): ReadonlySet<string> | null {
  const names = new Set<string>();
  for (const { text, words, assigns } of commandsOf(root)) {
    for (const a of assigns) if (!a.whole) names.add(a.name);
    const verb = words[0]?.literal ?? "";
    const makes =
      /^(?:mapfile|readarray)$/.test(verb) ||
      (MAKES_LISTS.test(verb) && /=\(|\[|\s-\w*[aA]/.test(text));
    if (!makes) continue;
    if (/[$`]/.test(text) || holdsSubstitution(text)) return null;
    for (const [name] of text.matchAll(/[A-Za-z_]\w*/g)) names.add(name);
  }
  return names;
}

/** A function whose name no rule knows needs no card of its own: its body is
 *  judged here, and every line that calls it asks as an unknown program. */
function formAsk(
  node: Extract<ShellNode, { kind: "function" | "coproc" }>,
): Ask | null {
  if (node.kind === "coproc")
    return ask(
      "command_ask_unknown",
      "workspace_write",
      "coproc starts a command later lines can talk to — review it",
    );
  const { name } = node;
  if (name === "command_not_found_handle")
    return changesReading(
      `defining ${name}, whose body runs for every program that is not there,`,
    );
  return name === null || BUILTINS.has(name) || namesAProgram(name)
    ? changesReading(
        `defining a function called ${name ?? "by a computed name"}, whose body runs in that program's place,`,
      )
    : null;
}

const isDigits = (v: Known | null): boolean =>
  v?.kind === "number" || (v?.kind === "text" && /^\d+$/.test(v.text));

/** What a loop's variable holds for one word of its list; null when nobody
 *  can tell. */
function itemOf(w: Piece, opts: ShellClassifyOpts, vars: Vars): Known | null {
  if (w.brace && NUMBERS.test(w.text)) return NUMBER;
  if (w.live && provesNumber(w.text, vars)) return NUMBER;
  if (w.live || w.brace) return null;
  // `for f in '@(.env)'; do cat $f; done`: with `extglob` on, a pattern.
  if (!w.glob)
    return /[@*+?!]\(/.test(w.text)
      ? null
      : { kind: "text", text: w.text, pattern: false, loose: false };
  if (w.text.includes("\\") || mayBecomeOption(w.text, opts.cwd ?? ""))
    return null;
  const native = nativeOf(w, opts);
  const matches = native === null ? null : matchesOf(native);
  return {
    kind: "text",
    text: w.text,
    pattern: true,
    loose: /\s/.test(w.text) || matches === null || matches.loose,
  };
}

/** One command at one place. */
export class Judgement {
  readonly opts: ShellClassifyOpts;
  private readonly text: string;
  private readonly pieces: Pieces;
  /** What is certain while its own words expand. */
  private readonly own: Vars;
  /** The words from the program on. */
  private argv: readonly Piece[] = [];
  /** Behind `command`, or not spelled as a bare word: bash then cuts an
   *  unquoted `NAME=$x` behind `export` like any other word. */
  private cuts: boolean;
  private readonly sets = new Map<string, Known | null>();
  private setsAny = false;
  /** The words asked about as options. */
  private readonly asked = new Set<string>();
  /** Asks raised by this command. */
  private raised = 0;
  /** Names it gives a value that changes no later line, though another value
   *  would: `PS4` with nothing in it to expand, a UTF-8 locale. */
  private readonly plain = new Set<string>();
  private readonly verbs = new Set<string>();
  /** A `*` in its text may stand for what the line does not say: a name on
   *  disk, or an extended pattern. bash evaluates that, not the star. */
  private readonly standsFor: boolean;

  constructor(
    private readonly judge: LineJudge,
    private readonly source: ReadCommand,
    readonly scene: Scene,
    private readonly before: boolean,
  ) {
    this.opts = { ...judge.opts, cwd: scene.place.dir };
    this.text = withKnown(source.text, scene.vars);
    this.pieces = piecesOf(this.text);
    this.cuts = source.words[0]?.plain === false;
    this.standsFor =
      source.words.some((w) => w.extended) ||
      [...scene.vars].some(
        ([name, known]) =>
          known.kind === "text" &&
          known.pattern &&
          new RegExp(`\\$\\{?${name}(?!\\w)`).test(source.text),
      );
    // A name it assigns may be read before or after that: it is certain when
    // it is so in both cases.
    const own = new Map(scene.vars);
    this.pieces.assignments.forEach((a, i) => {
      if (source.assigns[i]?.whole !== true || !provesNumber(a.value, own))
        own.delete(a.key);
    });
    for (const m of source.text.matchAll(DEFAULTS)) own.delete(m[1] as string);
    for (const r of source.redirects) if (r.name !== null) own.delete(r.name);
    this.own = own;
  }

  run(role: Role): Effect {
    const { asks } = this.judge.found;
    const before = asks.length;
    this.notes();
    this.assignments();
    this.expressions(role);
    for (const r of this.pieces.redirects) {
      if (r.kind === "out") this.writes(r.target);
      else this.reads(r.target);
    }
    this.lists(this.elements());
    let effect: Effect | undefined;
    if (role === "head") this.head();
    if (role === "command") effect = this.command(this.pieces.words);
    this.whenKept(role);
    if (this.scene.place.elsewhere && this.isTied())
      this.ask(
        ask(
          "command_ask_cwd_escape",
          "workspace_write",
          `popd or pushd goes to a folder this line does not show, and ${show(this.text)} runs there`,
        ),
      );
    this.step(asks.slice(before));
    if (this.setsAny) return { ...effect, sets: "any" };
    return this.sets.size > 0 ? { ...effect, sets: this.sets } : { ...effect };
  }

  // ───────────────────────── the parts of a command ─────────────────────────

  private notes(): void {
    const { notes } = this.source;
    if (notes.has("prompt"))
      this.ask(
        opaque(
          `\${…@P} expands a value as a prompt, which runs a command ${ASSEMBLED}`,
        ),
      );
    if (notes.has("indirect"))
      // biome-ignore lint/suspicious/noTemplateCurlyInString: bash's own ${!…}
      this.ask(evaluates("${!…} takes a variable's name from a value"));
    if (notes.has("in-shell"))
      this.ask(
        opaque(
          `\${ …; } is a command to a new bash and a mistake to an older one: it ${UNREADABLE}`,
        ),
      );
  }

  private assignments(): void {
    const inFront = this.pieces.words.length > 0;
    const now = new Map(this.own);
    this.pieces.assignments.forEach((a, i) => {
      const text = a.live || a.brace ? undefined : a.value;
      const number =
        !inFront &&
        this.source.assigns[i]?.whole === true &&
        provesNumber(a.value, now);
      if (number) now.set(a.key, NUMBER);
      else now.delete(a.key);
      this.gives(a.key, a, a.value);
      // `IFS= read -r line` cuts that one line, `LC_ALL=C sort` sorts by it:
      // neither lasts.
      const passes =
        inFront && (a.key === "IFS" || (isLocale(a.key) && !this.readsText()));
      if (!passes)
        this.assign(a.key, number ? NUMBER : null, "sets", "listed", {
          steers: !inFront && steersLater(a.key, text),
        });
      else if (!isListed(a.key)) this.env("sets", a.key);
    });
    // Over the text, not the words: a value may hold blanks.
    for (const m of this.text.matchAll(DEFAULTS))
      this.assign(m[1] as string, null, "sets", "listed");
    // `{fd}>file` gives `fd` a number, unless it is readonly.
    for (const { name } of this.source.redirects)
      if (name !== null) this.assign(name, null, "assigns", "loose");
  }

  /** It may read shell text while the variables in front of it hold: a shell
   *  it starts, or a function an earlier line made. */
  private readsText(): boolean {
    const { words } = this.pieces;
    const [program] = words;
    return (
      words.some((w) => isShellProgram(w.text)) ||
      program === undefined ||
      isUnknown(program) ||
      !(BUILTINS.has(program.text) || namesAProgram(program.text))
    );
  }

  private expressions(role: Role): void {
    const { arithmetic, words } = this.source;
    if (words[1]?.literal !== "((") {
      // Of `((…))` the whole text comes last, behind what stands in it.
      const whole = words[0]?.literal === "((" ? arithmetic.length - 1 : -1;
      for (const [i, expr] of arithmetic.entries())
        this.arithmetic(expr, this.own, i === whole);
      return;
    }
    // `for ((init; test; step))`, evaluated in this order.
    const [init, test, step] = loopParts(arithmetic.join(" "));
    const vars = new Map(this.own);
    for (const [name, known] of this.arithmetic(
      role === "round" ? step : init,
      vars,
      role !== "round",
    )) {
      if (known === null) vars.delete(name);
      else vars.set(name, known);
    }
    this.arithmetic(test, vars);
  }

  /** The elements of `name=( … )`. */
  private elements(): Piece[] {
    return this.source.elements.flatMap((w) => piecesOf(w.text).words);
  }

  /** The head of a loop. */
  private head(): void {
    const [keyword, variable, , ...listed] = this.pieces.words;
    if (keyword?.text !== "for" && keyword?.text !== "select") return;
    if (variable === undefined || !NAME.test(variable.text)) return;
    // It ASSIGNS its variable, once per item: `for NODE_OPTIONS in
    // --require=./x.js; do npm test; done` gave an exported variable its
    // value behind an allow-tier command (review 2026-11-10).
    const values = this.judge.loop(this.source, this.scene)?.values ?? [];
    this.assign(
      variable.text,
      values.every(isDigits) ? NUMBER : null,
      "sets",
      "loose",
    );
    // What it holds, round by round, is the walk's to say.
    this.sets.delete(variable.text);
    if (keyword.text === "select") this.assign("REPLY", null, "sets", "quiet");
    // The LIST is the set of operands the body will act on, and it was
    // classified nowhere: `for f in /c/Users/victim/.ssh/*; do cat $f; done`
    // was allowed (red team 2026-08-24). What a substitution prints is asked
    // about where the body uses it.
    for (const w of listed) {
      if (w.brace && NUMBERS.test(w.text)) continue;
      const printed = holdsSubstitution(w.text) && !/[$`]/.test(w.text);
      if (
        printed
          ? w.glob
          : leavesWorkspace(w, this.opts) || isCredentialPath(w.text)
      )
        this.ask(
          readerAsk(
            `iterates over a sensitive or out-of-workspace path: ${show(w.text)}`,
          ),
        );
    }
  }

  /** The names bash puts in a pattern's place are read, whatever the
   *  program: `echo ../other/*` lists that folder. */
  private lists(words: readonly Piece[]): void {
    // What a number makes of the folder's name may be a link
    // (`l$((4+1))/*`).
    const computed = (w: Piece): boolean =>
      unknowable(w) || holdsSubstitution(w.text.replace(/[^\\/]*$/, ""));
    const w = words.find(
      (w) => w.glob && (computed(w) || leavesWorkspace(w, this.opts)),
    );
    if (w !== undefined)
      this.ask(
        readerAsk(
          computed(w)
            ? `lists the names in a folder the line computes: ${show(w.text)}`
            : `lists the names in a folder outside the workspace: ${show(w.text)}`,
        ),
      );
  }

  private step(raised: readonly Ask[]): void {
    const { words, redirects } = this.pieces;
    this.judge.found.steps.push({
      text: this.text,
      cwd: this.scene.place.dir,
      words: this.argv.length > 0 ? this.argv : words,
      redirects,
      patterns: [...words, ...this.elements()]
        .filter((w) => w.glob && w.text !== "[")
        .map((w) => w.text),
      codes: raised.map((a) => a.code),
      command: this.source,
    });
  }

  // ───────────────────────── what the builtins ask for ─────────────────────────

  ask(raised: Ask): void {
    this.raised += 1;
    this.judge.found.asks.push(raised);
  }

  /** The first of its kind is told; the card shows the line. One that later
   *  commands take a program from is a kind of its own. */
  env(verb: string, name: string, steers = false): void {
    const kind = steers ? `${verb} to steer` : verb;
    if (this.verbs.has(kind)) return;
    this.verbs.add(kind);
    this.ask(envAsk(verb, name, steers));
  }

  dumps(name: string): void {
    this.ask(
      ask(
        "command_ask_unknown",
        "workspace_write",
        `${name} prints every variable of the shell, with whatever secrets they hold — review it`,
      ),
    );
  }

  setsAnything(): void {
    this.setsAny = true;
  }

  /** Nothing before it on the line changes what is on disk, as far as the
   *  line shows. */
  get nothingAsked(): boolean {
    return this.judge.found.asks.length === 0;
  }

  /** No redirection in the way of it can go wrong. */
  get cannotFail(): boolean {
    const safe = (r: Redirect): boolean => {
      const target = r.target?.literal ?? "";
      return r.kind === "dup" ? /^[012]$/.test(target) : isDevNull(target);
    };
    return (
      this.source.assigns.length === 0 && this.source.redirects.every(safe)
    );
  }

  /** bash cuts the word at its blanks though it reads `NAME=…`. */
  isCut(w: Piece): boolean {
    return w.split && (this.cuts || w.key === null);
  }

  isListed(name: string): boolean {
    return isListed(name);
  }

  isListName(name: string): boolean {
    return this.judge.isListName(name);
  }

  isNumber(w: Piece | undefined): boolean {
    return w !== undefined && this.provesNumber(w.text);
  }

  provesNumber(text: string): boolean {
    return provesNumber(text, this.own);
  }

  /** Nobody can tell what the builtin gets for this word. */
  unsure(w: Piece): boolean {
    return isUnknown(w) || (w.glob && this.matches(w));
  }

  /** Some name on disk takes the pattern's place; with none bash leaves it as
   *  it is written (`let i=i*2`). */
  private matches(w: Piece): boolean {
    const native = nativeOf(w, this.opts);
    const matches = native === null ? null : matchesOf(native);
    return matches === null || matches.paths.length > 0;
  }

  /** The word may name a variable that is not the script's own. */
  mayNameOther(w: Piece): boolean {
    return NAME.test(w.text) && !w.live
      ? asksFor(w.text, "loose")
      : isUnknown(w) && !this.isNumber(w);
  }

  /** What runs inside its words before it does. */
  get substitutions(): readonly Run[] {
    return this.source.runs;
  }

  /** bash may make several words of it, or none. */
  isSeveral(w: Piece): boolean {
    return (isSeveral(w) && !this.isNumber(w)) || (w.glob && this.matches(w));
  }

  /** Options, and words behind them, that come from a value. */
  asksOptions(name: string, w: Piece): void {
    this.setsAny = true;
    this.asked.add(w.text);
    this.ask(evaluates(`${name} may take ${show(w.text)} for its options`));
  }

  /** A builtin's options, one it does not have among them asked about: a flag
   *  nobody has considered is a question for the user, not a silent allow
   *  (ADR 0045). So is a word that may hold any, unless the builtin says
   *  itself what comes of it (`told`). */
  options(
    name: string,
    args: readonly Piece[],
    spec: string,
    { plus = false, told = false } = {},
  ): Options {
    const isNumber = (w: Piece): boolean => this.isNumber(w);
    const read = optionsOf(args, spec, { plus, isNumber });
    if (read.unsure !== null && !told) this.asksOptions(name, read.unsure);
    const odd = read.found.find((o) => !spec.includes(o.letter));
    if (odd !== undefined)
      this.ask(
        unresolved(
          `${name} ${odd.on ? "-" : "+"}${odd.letter} is an option the harness has not accounted for — review it`,
        ),
      );
    return read;
  }

  /** What some names make of a value, beside its reaching a program. */
  gives(name: string, w: Target, value: string): void {
    // bash writes its history there, and cuts the file to HISTFILESIZE.
    if (name === "HISTFILE" && value !== "")
      this.writes({ ...w, text: value }, "makes the shell write");
    // `set -x` expands it, and runs what it holds.
    const plain =
      name === "PS4"
        ? PLAIN_PROMPT.test(value)
        : isLocale(name) && readsAlike(value);
    if (plain && !holdsSubstitution(value)) this.plain.add(name);
    else this.plain.delete(name);
  }

  /** A name this command gives a value, and what is certain of it now.
   *  `isNumber`: the value is one, though nothing is certain of the name. */
  assign(
    name: string,
    value: Known | null,
    verb: string,
    rule: NameRule,
    { steers = steersLater(name, undefined), isNumber = value !== null } = {},
  ): void {
    if (
      !this.plain.has(name) &&
      (RESERVED.test(name) || CHANGE_LATER_LINES.has(name))
    )
      this.ask(changesReading(`setting ${name}`));
    else if ((isBashNumber(name) || TAKE_A_NUMBER.has(name)) && !isNumber)
      this.ask(evaluates(`${name} is read as a number, whatever it is set to`));
    if (asksFor(name, rule)) this.env(verb, name, steers);
    const known = mayBeCertain(name) && this.sets.get(name) !== null;
    this.sets.set(name, known ? value : null);
  }

  /** A variable taken away, or no longer handed to programs. With `PATH` gone
   *  bash runs a program that lies in the current folder, and without
   *  `GIT_EDITOR` git opens the user's editor. */
  drops(name: string, verb: string): void {
    if (RESERVED.test(name)) this.ask(changesReading(`changing ${name}`));
    if (name === "PATH" || Object.hasOwn(HEADLESS_ENV, name))
      this.env(verb, name);
    this.sets.set(name, null);
  }

  /** The variable a word names. bash evaluates a subscript in it, and runs
   *  the commands in that: `printf -v 'a[$(cmd)]' x`. Null when it names
   *  none, or none anybody can tell. */
  nameIn(w: Piece, builtin: string): string | null {
    const stands = this.standsFor && w.glob;
    const m = stands
      ? null
      : /^([A-Za-z_][A-Za-z0-9_]*)(?:\[([\s\S]*)\])?$/.exec(w.text);
    if (m !== null) {
      if (m[2] !== undefined) this.subscript(m[2]);
      return m[1] as string;
    }
    if (stands || this.unsure(w) || /[[$`]/.test(w.text)) {
      this.setsAny = true;
      if (!this.asked.has(w.text))
        this.ask(
          evaluates(`${builtin} takes a variable's name from ${show(w.text)}`),
        );
      this.hidden(w.text);
    }
    return null;
  }

  /** The variables a builtin assigns. */
  names(
    words: readonly Piece[],
    builtin: string,
    verb: string,
    rule: NameRule,
  ): void {
    for (const w of words) {
      const name = this.nameIn(w, builtin);
      if (name !== null) this.assign(name, null, verb, rule);
    }
  }

  subscript(text: string): void {
    if (this.standsFor || (text !== "@" && text !== "*")) this.expression(text);
  }

  /** Text a builtin evaluates: `let`'s operands, `[[ … -eq … ]]`'s, a
   *  subscript. `sure` as for `evaluate`. */
  expression(text: string, sure = false): void {
    this.arithmetic(text, this.own, sure);
  }

  /** An expression bash evaluates, and what it assigns. */
  private arithmetic(
    expr: string,
    vars: Vars,
    sure = false,
  ): ReadonlyMap<string, Known | null> {
    const { settled, sets } = evaluate(expr, vars, sure);
    // A file called `a[$(cmd)]` is one to `for i in *; do [[ $i -eq 1 ]]`
    // (2026-12-25).
    if (!settled || (this.standsFor && /[*?]/.test(expr))) {
      this.ask(
        evaluates(
          `arithmetic reads a value the line does not show (${show(expr.trim())})`,
        ),
      );
      this.hidden(expr);
    }
    for (const [name, value] of sets)
      this.assign(name, value, "assigns", "loose", { isNumber: true });
    return sets;
  }

  /** The commands in text that bash expands though the line quotes it. */
  hidden(text: string): void {
    for (const run of readEvaluated(text)?.runs ?? [])
      this.judge.follow(run.body, this.scene.place, this.before);
  }

  /** Text the shell runs later. */
  keeps(text: string, label: string, kept: Kept | null): void {
    const { judge, before } = this;
    if (judge.depth >= MAX_KEPT_DEPTH) {
      this.ask(
        ask(
          "command_ask_interpreter",
          "workspace_write",
          `${label} — stored command text nested deeper than the harness follows; review it`,
        ),
      );
      return;
    }
    const blocked = classifyShellBody(text);
    if (blocked.hit) block(blocked.reason);
    const { root, unread } = readShell(text, readOptions(judge.opts));
    if (unread !== null) this.ask(opaque(`${label} ${UNREADABLE} (${unread})`));
    if (root === null) return;
    const found = { ...judge.found, segments: [], steps: judge.found.kept };
    new LineJudge(judge.opts, found, judge.depth + 1, kept, before).follow(
      root,
      this.scene.place,
    );
  }

  /** A trap's action runs at a time no line shows, wherever the shell stands
   *  by then: what it does to files cannot be judged from here, and a variable
   *  it sets may be set in front of any later command (2026-12-25: `trap 'for
   *  i in --output=x; do :; done' DEBUG; ((i=1)); git diff $i` wrote `x`). */
  private whenKept(role: Role): void {
    const { kept } = this.judge;
    const { sets, setsAny, text } = this;
    const gives = setsAny || sets.size > 0 || /^(?:for|select)\s/.test(text);
    const tied =
      this.isTied() || (role === "command" && this.argv.length === 0);
    if (kept === null || !(gives || tied)) return;
    const what = gives
      ? `trap runs \`${show(text)}\`, which sets a variable, at a time no line shows`
      : `trap runs \`${show(text)}\` wherever the shell then stands`;
    this.ask(
      kept === "later"
        ? unresolved(`${what} — review it`)
        : changesReading(`${what}, and that`),
    );
  }

  /** What it does depends on where the shell stands. */
  private isTied(): boolean {
    const { words, redirects } = this.pieces;
    const program = this.argv[0]?.text;
    return (
      (program !== undefined && !RUN_ANYWHERE.has(program)) ||
      (words.some((w) => w.glob) && words[0]?.text !== "case") ||
      redirects.some((r) => !isDevNull(r.target.text))
    );
  }

  writes(target: Target, what = "redirects output"): void {
    const { opts } = this;
    const { text } = target;
    if (isDevNull(text)) return;
    // Bare-repo shape guard (ADR 0049 §6): a redirect completing the
    // HEAD+objects/+refs/ triple (or feeding a shaped directory's hooks) is
    // the write half of an arbitrary-execution pair — the actual write
    // happens inside bash where path-safety cannot intercept it, so the
    // guard lives at classification, block tier like the credential
    // denylist. The editors' write lane has the same guard in
    // resolveSafePath. The harness's own state (2026-09-30): same reasoning,
    // same tier.
    const denial =
      redirectGitShapeDenial(target, opts) ?? hertaTargetDenial(target, opts);
    if (denial !== null) block(denial);
    if (isUnplaced(target, opts)) {
      this.reachesState(`${what} to`, target);
      return;
    }
    if (this.connects(target)) return;
    // Its own class when the target leaves the workspace (ADR 0064 L1): the
    // trust tier covers writes INSIDE, and `> $HOME/.bashrc` must not ride
    // `>` being "a write". Inside, a repository's `.git` is its own class
    // too (2026-10-09): `> .git/hooks/pre-commit` is a command the next `git
    // commit` runs.
    this.ask(
      this.isLed(target) || leavesWorkspace(target, opts)
        ? ask(
            "command_ask_outside",
            "workspace_write",
            unknowable(target)
              ? `${what} to a path the line computes, which may be outside the workspace: ${show(text)}`
              : `${what} outside the workspace: ${show(text)}`,
          )
        : gitInternalTarget(target, opts)
          ? ask(
              GIT_INTERNALS_ASK_CODE,
              "workspace_destructive",
              `${what} inside .git (${show(text)}) — hooks and config there are commands git runs later`,
            )
          : ask(
              "command_ask_write",
              "workspace_write",
              `${what} to ${show(text)}`,
            ),
    );
  }

  /** A word that lands in the harness's own state and does not say so. */
  private reachesState(verb: string, w: Target): boolean {
    const why = reachesStateUnsaid(w, this.opts);
    if (why !== null)
      this.ask(
        ask(
          HARNESS_STATE_ASK_CODE,
          "workspace_write",
          `${verb} ${show(w.text)}, which ${why}`,
        ),
      );
    return why !== null;
  }

  /** Whether a link takes a path out of the workspace. */
  private isLed(target: Target): boolean {
    const away = awayByLink(target, this.opts);
    if (away?.place) this.leadsTo(target.text, away.place);
    return away !== null;
  }

  /** The card says where a word leads that looks like the workspace's own. */
  leadsTo(word: string, place: string): void {
    this.judge.found.leads.set(word, place);
  }

  reads(target: Target): void {
    const { text } = target;
    if (this.connects(target)) return;
    // A path the line computes: no check can read it before it runs (`cat <
    // $(echo ~/.ssh/id_rsa)` was allowed, review 2026-10-30).
    if (holdsSubstitution(text))
      this.ask(readerAsk(`reads a path the command computes: ${show(text)}`));
    else if (leavesWorkspace(target, this.opts) || isCredentialPath(text))
      this.ask(
        readerAsk(`reads a sensitive or out-of-workspace path: ${text}`),
      );
  }

  /** `/dev/tcp/HOST/PORT` is a connection bash opens itself. `//HOST/share`
   *  is one Windows opens, signing in with the user's own name, and only
   *  looking whether a file is there does it. */
  connects(target: Target): boolean {
    const { text } = target;
    const connects =
      /^\/dev\/(?:tcp|udp)\//.test(text) ||
      (process.platform === "win32" &&
        /^(?:\/\/|\\\\)(?:[?.][\\/]+UNC[\\/]|[^\\/?.])/i.test(text) &&
        leavesWorkspace(target, this.opts));
    if (connects)
      this.ask(
        ask(
          "command_ask_network",
          "network",
          `opens a network connection: ${show(text)}`,
        ),
      );
    return connects;
  }

  // ───────────────────────── programs ─────────────────────────

  /** Another command it starts: `command cmd`, `jobs -x cmd`. */
  runs(words: readonly Piece[]): Effect | undefined {
    this.cuts = true;
    return this.command(words);
  }

  /** A command's words, its program first. */
  private command(words: readonly Piece[]): Effect | undefined {
    this.argv = words;
    const [head, ...args] = words;
    if (head === undefined) return undefined;
    // Only the bare name is the builtin. `./echo` is a file of the workspace,
    // and ran with no card until 2026-12-24.
    const known = !isUnknown(head) && (!head.glob || head.text === "[");
    const builtin = known ? BUILTINS.get(head.text) : undefined;
    const before = this.raised;
    if (!EXPAND_NO_PATTERN.has(head.text) && !isArgIndependent(head.text))
      this.optionByPattern(args);
    const effect = builtin
      ? builtin(this, args, head.text)
      : this.asProgram(words);
    // A command that asks has its card.
    if (this.raised === before && !EXPAND_NO_PATTERN.has(head.text))
      this.lists(args);
    return effect;
  }

  /** A file called `--output=x` makes an option of `*`. */
  private optionByPattern(args: readonly Piece[]): void {
    const cwd = this.scene.place.dir;
    const w = args.find((w) => w.glob && mayBecomeOption(w.text, cwd));
    if (w !== undefined)
      this.ask(
        unresolved(
          `${show(w.text)} matches a name that starts with -, which reads as an option — write ./${show(w.text)}, or name the files`,
        ),
      );
  }

  /**
   * Everything that is no builtin: the argv classifier, with in-workspace
   * absolute paths rewritten relative so `cat /e/repo/src/x` classifies as
   * `cat src/x`. The rewrite is relative to the WORKSPACE ROOT, not the cwd,
   * so the write guard below maps an operand back to the word as typed before
   * resolving.
   */
  asProgram(words: readonly Piece[] = this.argv): undefined {
    const { opts } = this;
    const [program] = words;
    if (program !== undefined && /[\\/]/.test(program.text)) {
      const untold = untoldDenial(program, opts);
      if (untold !== null) block(`the program ${untold}`);
    }
    // `env LC_ALL=ja_JP.SJIS bash -c '…'`: that shell cuts the text by it.
    if (words.some((w) => isShellProgram(w.text)))
      for (const { text } of words) {
        const [, name, value = ""] = ASSIGNS.exec(text) ?? [];
        if (name !== undefined && isLocale(name) && !readsAlike(value))
          this.ask(changesReading(`setting ${name}`));
      }
    const typed = new Map<string, Target>();
    // `kill $((PPID))` is `kill $PPID`, which the guard of this app knows.
    const parent = this.source.arithmetic.some((e) => /\bPPID\b/.test(e));
    const argv = words.map((w, i) => {
      if (i === 0) return w.text;
      const said = parent
        ? w.text.replaceAll(SUBST_NUMBER, () => "$PPID")
        : w.text;
      const inside = relativizeInsideWorkspace(said, opts);
      const rel =
        w.split || w.brace ? inside : inside.replaceAll(SUBST, SUBST_ONE);
      const same = typed.get(rel);
      typed.set(rel, {
        text: w.text,
        live: w.live || same?.live === true,
        glob: w.glob || same?.glob === true,
        brace: w.brace || same?.brace === true,
      });
      return rel;
    });
    // A written operand as the guard needs it: the word as typed, or else a
    // part of one (`--output=x`).
    const spelled = (operand: string): Target =>
      typed.get(operand) ?? targetOf(operand.replaceAll(SUBST_ONE, SUBST));
    const root = opts.workspaceRoot;
    const cwd = opts.cwd ?? root;
    const home = opts.home ?? homedir();
    const heredoc = this.fedToAShell(argv);
    const v = classifyCommand(argv, {
      // This argv is about to be EXPANDED by bash, so the inversion's
      // unresolved-token rules apply here and only here (ADR 0045).
      shell: true,
      unresolved:
        words[0]?.text === "date"
          ? dateTakesMore(words)
          : parent || words.some(isUnknown),
      fed: heredoc !== null,
      // A kill aimed at the app itself — `$PPID` here is the app
      // (2026-11-04).
      ...(opts.host !== undefined ? { host: opts.host } : {}),
      // Where a directory flag lands, from this command's cwd, as a `cd` to
      // it would (owner 2026-11-16: `npm test --prefix pkg` inside the
      // workspace).
      insideWorkspace: (dir) => {
        const at = spelled(dir);
        return !this.isLed(at) && !leavesWorkspace(at, opts);
      },
      throughLinks: (word, itself) => {
        const led = throughLinks(spelled(word), opts, itself);
        if (led === null) return null;
        const { front, path, rest, place } = led;
        if (place === null) return { word: null };
        this.leadsTo(path, place);
        return { word: front + place + rest };
      },
      // Lazy in-progress probe at the command's effective cwd (ADR 0049 §5)
      // — consulted only for commit-concluding git shapes.
      repoInProgress: () => {
        const gitDir = resolveGitDir(cwd);
        return gitDir === null ? null : detectInProgressState(gitDir);
      },
      // The harness's own state is not command-writable (2026-09-30).
      writeGuard: {
        path: (operand) => hertaTargetDenial(spelled(operand), opts),
        // A body handed to another shell: its text naming `.herta`, or run
        // from a cwd inside it, where every relative path lands there. The
        // workspace's own root does not count (a managed sandbox lives under
        // `~/.herta/workspaces`).
        body: (body) =>
          namesHertaState(body, root)
            ? "hands another shell a command that names .herta — the harness's own state; no command may change it"
            : hertaWriteDenial(root, cwd, home),
        // The root or any directory above it: `find .. -delete` from the
        // root reaches `.herta` as surely as `find .` does. And the
        // harness's home or anything above it, wherever the workspace is.
        holds: (operand) => {
          const native = homeNativeOf(spelled(operand), opts);
          return (
            native !== null &&
            (holdsWorkspace(native, root) || holdsHarnessHome(native, home))
          );
        },
        // A patch may sit outside the workspace (`/tmp/p.patch`): resolved
        // like any token, read wherever it is; a token no path resolves
        // stays null.
        patch: (file) => {
          const native = nativeOf(spelled(file), opts);
          return native === null ? null : readPatchTargets(native);
        },
        // A write into a repository's `.git` (2026-10-09): hooks and config
        // there are commands git runs later.
        gitInternal: (operand) => gitInternalTarget(spelled(operand), opts),
        leaves: (operand) => {
          const t = spelled(operand);
          return !unknowable(t) && leavesWorkspace(t, opts);
        },
      },
    });
    if (v.kind === "block") throw new Blocked(v);
    if (v.kind === "ask") {
      this.ask({ ...v, reason: show(v.reason) });
      // A name nobody knows may be a function, and set anything.
      if (v.code === "command_ask_unknown") this.setsAny = true;
      const inGit = (o: string): boolean => gitInternalTarget(spelled(o), opts);
      const into =
        v.code === GIT_INTERNALS_ASK_CODE
          ? null
          : (writtenIntoGit(argv, inGit) ??
            writtenIntoGit(peelExecWrappers(argv) ?? [], inGit) ??
            (USES_ITS_WORDS.has(v.code) ? gitWordOf(words, opts) : null));
      if (into !== null)
        this.ask(
          ask(
            GIT_INTERNALS_ASK_CODE,
            "workspace_destructive",
            `${argv[0]} is given ${show(into)}, inside .git — git runs its hooks and reads its config later`,
          ),
        );
      words.some(
        (w, i) => i > 0 && this.reachesState(`${argv[0]} is given`, w),
      );
    }
    if (heredoc !== null) this.keeps(heredoc, "the heredoc a shell runs", null);
    return undefined;
  }

  /** The commands a shell is fed on the line itself, as they land:
   *  `bash <<'EOF' … EOF`. */
  private fedToAShell(argv: readonly string[]): string | null {
    const at = argv.findIndex(isShellProgram);
    if (at === -1) return null;
    const { command, script } = shellCall(argv.slice(at));
    const doc = inputOf(this.source)?.heredoc;
    return command === null && script === null && doc && landsAsWritten(doc)
      ? doc.body
      : null;
  }
}

/** `date` prints the value it is handed, as `echo` does — unless that may be
 *  an option of its own: `-f FILE` prints the lines of a file. */
function dateTakesMore(words: readonly Piece[]): boolean {
  return words.some((w, i) => {
    if (!isUnknown(w)) return false;
    if (w.split || w.brace) return true;
    const before = words[i - 1]?.text ?? "";
    return !(
      /^(?:-[uR]*[dr]|--date|--reference)$/.test(before) ||
      /^(?:\+|-[uR]*[dr]|--(?:date|reference)=)/.test(w.text)
    );
  });
}
