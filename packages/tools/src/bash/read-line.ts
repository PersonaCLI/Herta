/**
 * One reading of a shell line, by bash's own rules (ADR 0040 amendment
 * 2026-12-24).
 *
 * The classifier used to take a line apart with a chain of small scanners —
 * heredoc bodies out, substitutions out, descriptor copies blanked, then a
 * cut at `;`, `&`, `|` and line breaks — and each kept its own idea of where
 * a quote opens and closes. Wherever two of them disagreed with bash, a
 * command ran that no card had shown: `echo ok # don't` hid the line under
 * it, because the apostrophe of the comment "opened" a quote; so did
 * `echo "a\\" ; cmd ; "b"`, `<<E"O"F`, `$(echo ")" ; cmd)`, a heredoc whose
 * closing word is split over two lines. This module replaces the chain. It
 * reads the text once, the way bash's lexer and grammar do (parse.y), and
 * hands back the commands as a tree: which one runs after which, which run
 * in a shell of their own, and what each substitution runs.
 *
 * Two rules hold it to its purpose:
 *
 *   - It never guesses. Text it cannot follow — a construct bash refuses, a
 *     line that ends inside a quote, a form two versions of bash read
 *     differently — makes the whole reading `unread`, and the classifier
 *     then asks the owner. What was read up to that point is still returned,
 *     so a blocked command in front of the trouble is still blocked.
 *   - Where bash decides only while running (a quoted `$(…)` inside `${…}`
 *     or a subscript may or may not run), it is taken to run.
 *
 * Each command also comes back as canonical TEXT that `tokenize` reads
 * exactly as bash reads the original: comments, heredoc bodies and joined
 * lines are gone, quotes are written one way, a substitution is
 * `__SUBST__`. Everything downstream keeps working on text.
 */

import { bracesDiffer, expandBraces, showsBraces } from "./braces.js";
import { plainOutput } from "./plain-output.js";

/** What stands in a command's text where a substitution was: nothing is known
 *  of its output. */
export const SUBST = "__SUBST__";
/** The same where it stands between double quotes, in the words the argv
 *  classifier is handed: whatever it prints is one word (`asProgram`). */
export const SUBST_ONE = "__SUBST_ONE__";
/** One that prints a commit or a date (`plainOutput`). */
export const SUBST_ID = "__SUBST_ID__";
/** One that prints a commit, or a path the line spells. */
export const SUBST_NAME = "__SUBST_NAME__";
/** One that prints a whole number, `$((…))` among them. */
export const SUBST_NUMBER = "__SUBST_NUM__";
const ANY_SUBST = /__SUBST(?:_ONE|_ID|_NAME|_NUM)?__/;

/** A word that is not what it says: some of it comes from a substitution.
 *  Every check that needs the word's VALUE — a path, a program's name — asks
 *  this; a number or a commit is no more known to it than anything else. */
export function holdsSubstitution(text: string): boolean {
  return ANY_SUBST.test(text);
}

/** One command as bash reads it: a program with its words and redirections,
 *  the head of a loop or `case`, a `[[ … ]]`, or the redirections written
 *  after a compound command (which has no words). */
export interface ReadCommand {
  /** Its canonical text (see the module's comment). */
  readonly text: string;
  /** Its words, the program first; assignments and redirections left out. */
  readonly words: readonly Word[];
  readonly redirects: readonly Redirect[];
  /** Its leading assignments, in order. In `text` each one reads
   *  `NAME=value`, however it was written. */
  readonly assigns: readonly Assignment[];
  /** The elements of every `name=( … )` in it. */
  readonly elements: readonly Word[];
  /** What runs in its place before it does: `$(…)`, `` `…` ``, `<(…)`,
   *  `>(…)`, in its words, redirections and heredoc bodies. */
  readonly runs: readonly Run[];
  /** Every arithmetic expression bash evaluates for it that is not numbers
   *  alone — `$((…))`, `((…))`, an array subscript, a substring's offset —
   *  with each substitution in it replaced as in `text`. */
  readonly arithmetic: readonly string[];
  /** Forms that need a card of their own, whatever the program. */
  readonly notes: ReadonlySet<Note>;
}

/**
 * - `arithmetic`: it evaluates an expression that is not plain numbers. bash
 *   evaluates the VALUE of a name it meets there, and a value such as
 *   `a[$(cmd)]` runs a command.
 * - `prompt`: `${x@P}`, which expands a value as a prompt and runs the
 *   substitutions in it.
 * - `indirect`: `${!x}`, whose value may be such a subscript.
 * - `in-shell`: `${ cmd; }`, bash 5.3's substitution without a shell of its
 *   own; an older bash reads the text differently.
 */
export type Note = "arithmetic" | "prompt" | "indirect" | "in-shell";

export interface Assignment {
  readonly name: string;
  /** What it puts there is all the variable holds afterwards: `NAME=value`,
   *  and not `+=`, an element, or a list. */
  readonly whole: boolean;
}

/** A substitution: the commands it runs, or null for an empty one. */
export interface Run {
  readonly body: ShellNode;
  /** It runs in this very shell (`${ cmd; }`), so a `cd` in it stays. */
  readonly inShell: boolean;
}

export interface Word {
  /** Canonical text. */
  readonly text: string;
  /** What it says once its quotes are gone, or null when something in it
   *  expands (a variable, a substitution). A pattern keeps its characters. */
  readonly literal: string | null;
  /** Written with no quote, backslash or expansion: bash knows a reserved
   *  word only when it is spelled so. */
  readonly plain: boolean;
  /** It carries an unquoted `*`, `?`, `[` or an extended pattern. */
  readonly glob: boolean;
  /** It carries an unquoted `{`: bash may turn it into several words. */
  readonly brace: boolean;
  /** An extended pattern is in it: its text holds a `*` the line does not. */
  readonly extended: boolean;
}

export interface Redirect {
  /** - `out`: a file is written (`>`, `>>`, `>|`, `&>`, `&>>`, `<>`,
   *    `>&file`)
   *  - `in`: a file is read
   *  - `heredoc`, `string`: the text is in the line itself
   *  - `dup`: a descriptor is copied or closed (`2>&1`, `>&-`) */
  readonly kind: "out" | "in" | "heredoc" | "string" | "dup";
  readonly op: string;
  /** The descriptor in front of the operator, when one is spelled. */
  readonly fd: string | null;
  /** The variable of `{name}>file`, which bash gives the descriptor's
   *  number. */
  readonly name: string | null;
  readonly target: Word | null;
  readonly heredoc: Heredoc | null;
}

export interface Heredoc {
  readonly delimiter: string;
  /** The delimiter carried a quote: the body lands as written. */
  readonly quoted: boolean;
  /** The body as the shell hands it over, before any expansion: `<<-`'s tabs
   *  gone, and with an unquoted delimiter its joined lines joined. */
  readonly body: string;
  /** The body's lines in the text that was read, counted from 0; `end` is the
   *  line of the closing word. */
  readonly lines: { readonly start: number; readonly end: number };
}

/** The line as a tree of what runs when. */
export type ShellNode =
  | { readonly kind: "command"; readonly command: ReadCommand }
  /** One after the other: `;` and line breaks. */
  | { readonly kind: "seq"; readonly items: readonly ShellNode[] }
  /** `&&` and `||`. */
  | {
      readonly kind: "and" | "or";
      readonly left: ShellNode;
      readonly right: ShellNode;
    }
  /** Two stages or more, each in a shell of its own. */
  | { readonly kind: "pipe"; readonly stages: readonly ShellNode[] }
  | { readonly kind: "not" | "background"; readonly body: ShellNode }
  /** `{ … }` in this shell, `( … )` in one of its own. */
  | {
      readonly kind: "group" | "subshell";
      readonly body: ShellNode;
      readonly tail: ReadCommand | null;
    }
  | {
      readonly kind: "if";
      readonly arms: ReadonlyArray<{
        readonly when: ShellNode;
        readonly then: ShellNode;
      }>;
      readonly otherwise: ShellNode | null;
      readonly tail: ReadCommand | null;
    }
  | {
      readonly kind: "while" | "until";
      readonly when: ShellNode;
      readonly body: ShellNode;
      readonly tail: ReadCommand | null;
    }
  /** `for`, `select`: `head` is `for f in …`. */
  | {
      readonly kind: "for";
      readonly head: ReadCommand;
      readonly body: ShellNode;
      readonly tail: ReadCommand | null;
    }
  /** `head` is `case WORD in` and every pattern after it. */
  | {
      readonly kind: "case";
      readonly head: ReadCommand;
      readonly arms: ReadonlyArray<{
        readonly body: ShellNode | null;
        /** `;&` or `;;&`: the arm after it may run too. */
        readonly falls: boolean;
      }>;
      readonly tail: ReadCommand | null;
    }
  /** A definition; its body runs when the name is called. `name` is null
   *  when it is not plain text. */
  | {
      readonly kind: "function";
      readonly name: string | null;
      readonly body: ShellNode;
    }
  | { readonly kind: "coproc"; readonly body: ShellNode };

export interface Reading {
  /** The text that was read, as the shell gets it (`shellText`). */
  readonly text: string;
  /** What the line runs; null when it runs nothing. When `unread`, the
   *  commands met before the trouble, in the order they were read. */
  readonly root: ShellNode | null;
  /** Why the text could not be followed to its end, or null when it was. */
  readonly unread: string | null;
  /** The text ends inside something: a quote, a heredoc, an `if`. */
  readonly unfinished: boolean;
  /** It uses syntax that came after bash 3.2, and the shell may be that one
   *  (`ReadOptions.legacy`): there the same text is a mistake. */
  readonly newer: boolean;
  /** Where the comments stand in `text`, in order. */
  readonly comments: ReadonlyArray<{
    readonly start: number;
    readonly end: number;
  }>;
}

export interface ReadOptions {
  /** The shell may be macOS's own bash 3.2, or a later one the user put on
   *  PATH: text the two read differently is known of neither. 3.2 finds the
   *  end of `$(…)` and `${…}` by pairing brackets and quotes alone, so a
   *  comment, a heredoc or a `case` inside one is read as if its quotes and
   *  brackets counted; it has no `{name}>file`, no `\u` in `$'…'`, and no
   *  step or padding in `{01..9..2}`. Such text is `unread`, or its word is
   *  one nobody knows. */
  readonly legacy?: boolean;
}

/**
 * The text of a command as the shell gets it. A NUL never reaches bash as a
 * character: it drops it. On Windows the same goes for every carriage return
 * (Git for Windows' bash, measured 2026-12-24: `echo a\rb` prints `ab`), so
 * `.her\rta` IS `.herta` there. Half of a character that JavaScript writes in
 * two goes down the pipe as U+FFFD, so two different halves are the same word
 * to bash. Both the reader and the tool that sends the command use this one
 * text.
 */
export function shellText(command: string): string {
  const text = (
    command.includes("\0") ? command.replaceAll("\0", "") : command
  ).replace(/[\ud800-\udfff]/gu, "\ufffd");
  return process.platform === "win32" && text.includes("\r")
    ? text.replaceAll("\r", "")
    : text;
}

/** Reads a whole command. Never throws. */
export function readShell(command: string, opts: ReadOptions = {}): Reading {
  const text = shellText(command);
  const shared: Shared = {
    work: 200_000 + text.length * 40,
    depth: 0,
    legacy: opts.legacy === true,
    newer: false,
    patterned: false,
    seen: [],
  };
  const comments: Array<{ start: number; end: number }> = [];
  const reader = new Reader(text, shared, comments);
  try {
    const root = reader.whole();
    return {
      text,
      root,
      unread: null,
      unfinished: false,
      newer: shared.legacy && shared.newer && !shared.patterned,
      comments,
    };
  } catch (err) {
    // A stack that ran out is text nested past any honest use.
    const why =
      err instanceof Unread
        ? err.message
        : err instanceof RangeError
          ? "it nests too deep"
          : null;
    if (why === null) throw err;
    return {
      text,
      root: sequence(
        shared.seen.map((command) => ({ kind: "command", command })),
      ),
      unread: why,
      unfinished: err instanceof Unfinished,
      newer: shared.legacy && shared.newer,
      comments,
    };
  }
}

/** Every command of a tree, each followed by what its substitutions run. */
export function commandsOf(node: ShellNode | null): ReadCommand[] {
  const out: ReadCommand[] = [];
  visitShell(node, { command: (c) => out.push(c) });
  return out;
}

/** What a command finds on its input: the last thing the line puts there. */
export function inputOf({ redirects }: ReadCommand): Redirect | null {
  const input = redirects.filter(
    ({ op, fd, name }) =>
      op.startsWith("<") && name === null && (fd === null || fd === "0"),
  );
  return input.at(-1) ?? null;
}

/** A quoted terminator, or a body with nothing for the shell to expand: it
 *  runs no command either (`<<EOF` … `$(rm x)` … would). */
export function landsAsWritten(doc: Heredoc): boolean {
  return doc.quoted || !/[$`\\]/.test(doc.body);
}

/** Shows every node of a tree and every command in it, in the order they are
 *  written; what a command's substitutions run comes right after it. `node`
 *  and `run` leave out what is inside by answering `false`. */
export function visitShell(
  node: ShellNode | null,
  on: {
    readonly node?: (n: ShellNode) => unknown;
    readonly command?: (c: ReadCommand) => unknown;
    readonly run?: (r: Run) => unknown;
  },
): void {
  const add = (command: ReadCommand | null): void => {
    if (command === null) return;
    on.command?.(command);
    for (const run of command.runs)
      if (on.run?.(run) !== false) visit(run.body);
  };
  const visit = (n: ShellNode | null): void => {
    if (n === null || on.node?.(n) === false) return;
    switch (n.kind) {
      case "command":
        add(n.command);
        return;
      case "seq":
        n.items.forEach(visit);
        return;
      case "and":
      case "or":
        visit(n.left);
        visit(n.right);
        return;
      case "pipe":
        n.stages.forEach(visit);
        return;
      case "not":
      case "background":
      case "coproc":
      case "function":
        visit(n.body);
        return;
      case "group":
      case "subshell":
        visit(n.body);
        add(n.tail);
        return;
      case "if":
        for (const arm of n.arms) {
          visit(arm.when);
          visit(arm.then);
        }
        visit(n.otherwise);
        add(n.tail);
        return;
      case "while":
      case "until":
        visit(n.when);
        visit(n.body);
        add(n.tail);
        return;
      case "for":
        add(n.head);
        visit(n.body);
        add(n.tail);
        return;
      case "case":
        add(n.head);
        for (const arm of n.arms) visit(arm.body);
        add(n.tail);
        return;
    }
  };
  visit(node);
}

/** The command with its comments taken out (2026-10-09, ADR 0075: what a
 *  reviewer model reads). A comment runs nothing; what it holds is text the
 *  agent wrote AT the reader. A line left empty by the cut goes, and trailing
 *  blanks on a cut line. Text that cannot be read keeps what follows the
 *  trouble as written — such a line is the owner's, never a reviewer's. */
export function stripShellComments(command: string): string {
  const { text, comments } = readShell(command);
  if (comments.length === 0) return text;
  let out = "";
  let from = 0;
  for (const { start, end } of comments) {
    out = (out + text.slice(from, start)).replace(/[ \t]+$/, "");
    from = end;
    // Nothing else stood on the line: the line goes with its comment.
    if (out !== "" && !out.endsWith("\n")) continue;
    if (text[end] === "\n") from += 1;
    else out = out.slice(0, -1);
  }
  return out + text.slice(from);
}

// ───────────────────────────── the reader ─────────────────────────────

/** The operators bash 3.2 does not have. */
const SINCE_BASH_4 = new Set(["|&", "&>>", ";&", ";;&"]);

class Unread extends Error {}
/** The text ends inside something. */
class Unfinished extends Unread {}

/** Shared by a reader and the readers it starts on a piece of its text. */
interface Shared {
  /** Characters the whole reading may still look at. A crafted line can make
   *  nested forms be read twice per level; past this it is `unread`. */
  work: number;
  depth: number;
  readonly legacy: boolean;
  /** Syntax that bash 3.2 does not have was met. */
  newer: boolean;
  /** An extended pattern was met outside `[[ … ]]`. An option that an earlier
   *  call may have set turns it on, and `bash -n` knows nothing of that. */
  patterned: boolean;
  /** Every command finished so far. */
  readonly seen: ReadCommand[];
}

/** What a command collects while its words are read. */
export interface Frame {
  readonly runs: Run[];
  readonly arithmetic: string[];
  readonly elements: Word[];
  readonly notes: Set<Note>;
}

interface PendingHeredoc {
  readonly delimiter: string;
  readonly quoted: boolean;
  readonly tabs: boolean;
  readonly frame: Frame;
  readonly fill: (doc: Heredoc) => void;
}

/** What ends a list of commands. */
interface Stop {
  readonly paren: boolean;
  /** `;;`, `;&`, `;;&`. */
  readonly arm: boolean;
  readonly words: ReadonlySet<string>;
}

const NO_WORDS: ReadonlySet<string> = new Set();
const TO_THE_END: Stop = { paren: false, arm: false, words: NO_WORDS };
const TO_PAREN: Stop = { paren: true, arm: false, words: NO_WORDS };
const TO_ESAC: Stop = { paren: false, arm: true, words: new Set(["esac"]) };
const to = (...words: string[]): Stop => ({
  paren: false,
  arm: false,
  words: new Set(words),
});

const MAX_DEPTH = 64;
/** `&&` and `||` in one chain: each is a step down for whoever walks it. */
const MAX_CHAIN = 250;

/** The characters that end a word (parse.y's `shellbreak`), but for the
 *  blanks and the line break. */
const META: ReadonlySet<string> = new Set(["(", ")", "<", ">", ";", "&", "|"]);
/** What an extended pattern starts with, before its `(`. */
const PATTERN: ReadonlySet<string> = new Set(["@", "*", "+", "?", "!"]);
/** Special parameters, `$` and the digits included. */
const SPECIAL: ReadonlySet<string> = new Set("@*#?-$!0123456789");
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_]/;
/** Builtins whose operands may be `name=(…)`. */
const TAKES_ASSIGNMENTS: ReadonlySet<string> = new Set([
  "alias",
  "declare",
  "eval",
  "export",
  "let",
  "local",
  "readonly",
  "typeset",
]);
/** The longest reserved word is `function`. */
const LONGEST_RESERVED = 8;

function sequence(items: readonly ShellNode[]): ShellNode | null {
  if (items.length === 0) return null;
  return items.length === 1
    ? (items[0] as ShellNode)
    : { kind: "seq", items: [...items] };
}

function newFrame(): Frame {
  return { runs: [], arithmetic: [], elements: [], notes: new Set() };
}

class Reader {
  private i = 0;
  private frame: Frame = newFrame();
  /** Heredocs opened on this line, their bodies still to come. */
  private pending: PendingHeredoc[] = [];
  /** Heredocs an outer command opened before the `$(` being read. */
  private outerPending = 0;
  /** Inside a `$(…)` read in place. */
  private inside = 0;
  /** That `$(…)` has opened a heredoc. */
  private documented = false;
  private counted = { at: 0, line: 0 };

  constructor(
    private readonly s: string,
    private readonly shared: Shared,
    /** Null for a piece read on its own, whose offsets are not the text's. */
    private readonly comments: Array<{ start: number; end: number }> | null,
  ) {}

  /** The whole text as a list of commands. */
  whole(): ShellNode | null {
    const root = this.list(TO_THE_END);
    if (this.pending.length > 0) this.heredocs();
    return root;
  }

  // ───────────────────────── small steps ─────────────────────────

  private spend(n = 1): void {
    this.shared.work -= n;
    if (this.shared.work < 0) throw new Unread("it is too tangled to follow");
  }

  private deeper<T>(read: () => T): T {
    this.shared.depth += 1;
    if (this.shared.depth > MAX_DEPTH) throw new Unread("it nests too deep");
    try {
      return read();
    } finally {
      this.shared.depth -= 1;
    }
  }

  /** `i`, past any lines joined there: a backslash and a line break are
   *  nothing at all to bash, in the middle of an operator or a name too. */
  private past(i: number): number {
    let at = i;
    while (this.s[at] === "\\" && this.s[at + 1] === "\n") at += 2;
    return at;
  }

  private unexpected(what?: string): Unread {
    const shown = what ?? this.s.slice(this.i, this.i + 12).split("\n")[0];
    return this.i >= this.s.length
      ? new Unfinished("it ends where a command should come")
      : new Unread(`\`${shown === "" ? "a line break" : shown}\` has no place`);
  }

  /** To where the next token starts: blanks, joined lines and a comment are
   *  passed over. A `#` counts here only because a token may start here. */
  private blanks(): void {
    for (;;) {
      this.spend();
      const c = this.s[this.i];
      if (c === " " || c === "\t") this.i += 1;
      else if (c === "\\" && this.s[this.i + 1] === "\n") this.i += 2;
      else if (c === "\\" && this.i + 1 === this.s.length) this.i += 1;
      else if (c === "#") {
        const at = this.s.indexOf("\n", this.i);
        const end = at === -1 ? this.s.length : at;
        this.comments?.push({ start: this.i, end });
        this.i = end;
        return;
      } else return;
    }
  }

  /** Blanks and line breaks, reading the heredocs a break calls for. */
  private newlines(): void {
    for (;;) {
      this.blanks();
      if (this.s[this.i] !== "\n") return;
      this.newline();
    }
  }

  private newline(): void {
    this.i += 1;
    if (this.outerPending > 0)
      throw new Unread("a heredoc's text would start inside a substitution");
    this.heredocs();
  }

  /** The operator that starts here, and where it ends; null for anything
   *  else. `<(` and `>(` start a word. */
  private op(): { op: string; end: number } | null {
    const t = this.operator();
    if (t !== null && SINCE_BASH_4.has(t.op)) this.shared.newer = true;
    return t;
  }

  private operator(): { op: string; end: number } | null {
    const a = this.s[this.i];
    if (a === undefined) return null;
    if (a === "\n") return { op: "\n", end: this.i + 1 };
    if (!META.has(a)) return null;
    const j = this.past(this.i + 1);
    const b = this.s[j];
    const k = this.past(j + 1);
    const c = this.s[k];
    const one = { op: a, end: this.i + 1 };
    const two = { op: `${a}${b}`, end: j + 1 };
    switch (a) {
      case "<":
        if (b === "(") return null;
        if (b === "<")
          return c === "-" || c === "<" ? { op: `<<${c}`, end: k + 1 } : two;
        return b === "&" || b === ">" ? two : one;
      case ">":
        if (b === "(") return null;
        return b === ">" || b === "&" || b === "|" ? two : one;
      case "&":
        if (b === ">") return c === ">" ? { op: "&>>", end: k + 1 } : two;
        return b === "&" ? two : one;
      case "|":
        return b === "|" || b === "&" ? two : one;
      case ";":
        if (b === ";") return c === "&" ? { op: ";;&", end: k + 1 } : two;
        return b === "&" ? two : one;
      default:
        return one;
    }
  }

  /** The word that starts here, when it is written plainly and is short
   *  enough to be a reserved one. */
  private reserved(): { word: string; end: number } | null {
    let word = "";
    let i = this.past(this.i);
    for (;;) {
      const c = this.s[i];
      if (c === undefined || c === " " || c === "\t" || c === "\n") break;
      if (META.has(c)) {
        // `a<(cmd)` is one word.
        if ((c === "<" || c === ">") && this.s[this.past(i + 1)] === "(")
          return null;
        break;
      }
      if (c === "'" || c === '"' || c === "\\" || c === "`" || c === "$")
        return null;
      word += c;
      if (word.length > LONGEST_RESERVED) return null;
      i = this.past(i + 1);
    }
    return word === "" ? null : { word, end: i };
  }

  /** Steps over the reserved word that has to stand here. */
  private take(word: string): void {
    this.blanks();
    const found = this.reserved();
    if (found?.word !== word) {
      throw this.i >= this.s.length
        ? new Unfinished(`its \`${word}\` never comes`)
        : this.unexpected();
    }
    this.i = found.end;
  }

  // ───────────────────────── the grammar ─────────────────────────

  private list(stop: Stop): ShellNode | null {
    const items: ShellNode[] = [];
    for (;;) {
      this.blanks();
      const op = this.op();
      if (op === null) {
        if (this.i >= this.s.length) break;
        const word = this.reserved()?.word;
        if (word !== undefined && stop.words.has(word)) break;
      } else if (op.op === "\n") {
        this.newline();
        continue;
      } else if (op.op === ")") {
        if (stop.paren) break;
        throw this.unexpected(op.op);
      } else if (op.op === ";;" || op.op === ";&" || op.op === ";;&") {
        if (stop.arm) break;
        throw this.unexpected(op.op);
      }
      // bash 5.2 and later write the text of a `$(…)` anew from what they
      // read, and after a heredoc the next `;` is lost there: `cat; echo x`
      // then runs `cat echo x` (measured with 5.3.9, 2026-12-24).
      if (this.documented && items.length > 0)
        throw new Unread("commands follow a heredoc inside a substitution");
      const node = this.andOr();
      this.blanks();
      const after = this.op();
      if (after?.op === "&") {
        this.i = after.end;
        items.push({ kind: "background", body: node });
        continue;
      }
      items.push(node);
      if (after?.op === ";") {
        this.i = after.end;
        continue;
      }
      if (after === null && this.i < this.s.length) {
        // Only what closes this list may follow a compound command with no
        // separator: `(cmd) fi`, `{ { cmd; } }`.
        const word = this.reserved()?.word;
        if (word === undefined || !stop.words.has(word))
          throw this.unexpected();
      }
    }
    return sequence(items);
  }

  /** A list that may not be empty. */
  private some(stop: Stop): ShellNode {
    const list = this.list(stop);
    if (list === null) throw this.unexpected();
    return list;
  }

  private andOr(): ShellNode {
    let left = this.pipeline();
    for (let links = 0; ; links += 1) {
      if (links > MAX_CHAIN) throw new Unread("it nests too deep");
      this.blanks();
      const t = this.op();
      if (t?.op !== "&&" && t?.op !== "||") return left;
      this.i = t.end;
      this.newlines();
      const right = this.pipeline();
      left = { kind: t.op === "&&" ? "and" : "or", left, right };
    }
  }

  private pipeline(): ShellNode {
    this.blanks();
    const head = this.reserved();
    if (head?.word === "!") {
      this.i = head.end;
      const body = this.deeper(() => this.maybePipeline());
      // An older bash takes one, and a command behind it.
      if (body === null || body.kind === "not") this.shared.newer = true;
      return body === null
        ? { kind: "not", body: this.nothing() }
        : { kind: "not", body };
    }
    if (head?.word === "time") {
      this.i = head.end;
      for (const option of ["-p", "--"]) {
        this.blanks();
        const next = this.reserved();
        if (next?.word === option) this.i = next.end;
      }
      return this.maybePipeline() ?? this.nothing();
    }
    const stages = [this.command()];
    for (;;) {
      this.blanks();
      const t = this.op();
      if (t?.op !== "|" && t?.op !== "|&") break;
      this.i = t.end;
      this.newlines();
      stages.push(this.command());
    }
    return stages.length === 1
      ? (stages[0] as ShellNode)
      : { kind: "pipe", stages };
  }

  /** What `!` or `time` stands in front of; both may stand alone. */
  private maybePipeline(): ShellNode | null {
    this.blanks();
    const t = this.op();
    if (this.i >= this.s.length || t?.op === "\n" || t?.op === ";") return null;
    return this.pipeline();
  }

  /** A command that does nothing, where bash lets one be left out. */
  private nothing(): ShellNode {
    return {
      kind: "command",
      command: this.finish([], [], [], [], newFrame()),
    };
  }

  private command(): ShellNode {
    this.spend();
    return this.deeper(() => this.compound() ?? this.simple());
  }

  /** The compound command that starts here, its redirections with it, or
   *  null when none does. */
  private compound(): ShellNode | null {
    this.blanks();
    const t = this.op();
    if (t !== null) {
      if (t.op !== "(") return null;
      return this.paren();
    }
    const found = this.reserved();
    if (found === null) return null;
    const enter = (): void => {
      this.i = found.end;
    };
    switch (found.word) {
      case "{": {
        enter();
        const body = this.some(to("}"));
        this.take("}");
        return { kind: "group", body, tail: this.tail() };
      }
      case "if":
        enter();
        return this.ifNode();
      case "while":
      case "until": {
        enter();
        const when = this.some(to("do"));
        this.take("do");
        const body = this.some(to("done"));
        this.take("done");
        return { kind: found.word, when, body, tail: this.tail() };
      }
      case "for":
      case "select":
        enter();
        return this.forNode(found.word);
      case "case":
        enter();
        return this.caseNode();
      case "function":
        enter();
        return this.functionNode();
      case "coproc":
        enter();
        return this.coprocNode();
      case "[[":
        enter();
        return this.withTail(this.condition());
      // The end or the middle of something that is not open here.
      case "}":
      case "then":
      case "elif":
      case "else":
      case "fi":
      case "do":
      case "done":
      case "esac":
        throw this.unexpected(found.word);
      default:
        return null;
    }
  }

  /** `( … )`, or `((…))` when it closes as arithmetic does. */
  private paren(): ShellNode {
    const from = this.i;
    const second = this.past(this.i + 1);
    if (this.s[second] === "(") {
      this.i = second + 1;
      const frame = newFrame();
      const expr = this.collect(frame, () =>
        this.extent("(", ")", { arith: true }),
      );
      if (this.s[this.i] === ")") {
        this.i += 1;
        this.evaluates(
          this.collect(frame, () => this.live(expr, "sum")),
          frame,
        );
        const word = literalWord(expr);
        return this.withTail(
          this.finish(
            ["((", word.text, "))"],
            [literalWord("(("), word, literalWord("))")],
            [],
            [],
            frame,
          ),
        );
      }
      // Not closed by `))`: a shell inside a shell.
      this.i = from;
    }
    this.i += 1;
    const body = this.some(TO_PAREN);
    this.closeParen();
    return { kind: "subshell", body, tail: this.tail() };
  }

  private closeParen(): void {
    this.blanks();
    if (this.s[this.i] !== ")") {
      throw this.i >= this.s.length
        ? new Unfinished("a ( is never closed")
        : this.unexpected();
    }
    this.i += 1;
  }

  /** The redirections after a compound command, as a command of no words. */
  private tail(): ReadCommand | null {
    const frame = newFrame();
    const parts: string[] = [];
    const redirects: Redirect[] = [];
    this.collect(frame, () => {
      for (;;) {
        this.blanks();
        const r = this.redirect();
        if (r === null) return;
        redirects.push(r);
        const text = redirectText(r);
        if (text !== "") parts.push(text);
      }
    });
    return redirects.length === 0
      ? null
      : this.finish(parts, [], redirects, [], frame);
  }

  /** `[[ … ]]` and `((…))` are one command each; redirections after them
   *  are read as a compound command's. */
  private withTail(command: ReadCommand): ShellNode {
    const node: ShellNode = { kind: "command", command };
    const tail = this.tail();
    return tail === null ? node : { kind: "group", body: node, tail };
  }

  private ifNode(): ShellNode {
    const arms: Array<{ when: ShellNode; then: ShellNode }> = [];
    let otherwise: ShellNode | null = null;
    for (;;) {
      const when = this.some(to("then"));
      this.take("then");
      const then = this.some(to("elif", "else", "fi"));
      arms.push({ when, then });
      const next = this.reserved()?.word;
      if (next === "elif") {
        this.take("elif");
        continue;
      }
      if (next === "else") {
        this.take("else");
        otherwise = this.some(to("fi"));
      }
      this.take("fi");
      return { kind: "if", arms, otherwise, tail: this.tail() };
    }
  }

  private forNode(keyword: "for" | "select"): ShellNode {
    const frame = newFrame();
    const words: Word[] = [literalWord(keyword)];
    this.collect(frame, () => {
      this.blanks();
      if (keyword === "for" && this.s[this.i] === "(") {
        const second = this.past(this.i + 1);
        if (this.s[second] !== "(") throw this.unexpected();
        this.i = second + 1;
        const expr = this.extent("(", ")", { arith: true });
        if (this.s[this.i] !== ")") throw this.unexpected();
        this.i += 1;
        this.evaluates(this.live(expr, "sum"), frame);
        words.push(literalWord("(("), literalWord(expr), literalWord("))"));
        this.blanks();
        if (this.op()?.op === ";") this.i += 1;
        return;
      }
      const name = this.word({});
      words.push(name);
      this.newlines();
      const next = this.reserved();
      if (next?.word === "in") {
        this.i = next.end;
        words.push(literalWord("in"));
        for (;;) {
          this.blanks();
          const t = this.op();
          if (t?.op === ";" || t?.op === "\n") {
            if (t.op === ";") this.i = t.end;
            return;
          }
          if (t !== null || this.i >= this.s.length) throw this.unexpected();
          words.push(this.word({}));
        }
      }
      if (this.op()?.op === ";") this.i += 1;
    });
    const head = this.finish(
      words.map((w) => w.text),
      words,
      [],
      [],
      frame,
    );
    this.newlines();
    const brace = this.reserved()?.word === "{";
    this.take(brace ? "{" : "do");
    const body = this.some(to(brace ? "}" : "done"));
    this.take(brace ? "}" : "done");
    return { kind: "for", head, body, tail: this.tail() };
  }

  private caseNode(): ShellNode {
    const frame = newFrame();
    const words: Word[] = [literalWord("case")];
    const arms: Array<{ body: ShellNode | null; falls: boolean }> = [];
    this.collect(frame, () => {
      this.blanks();
      words.push(this.word({}));
      this.newlines();
      this.take("in");
      words.push(literalWord("in"));
      for (;;) {
        this.newlines();
        const next = this.reserved();
        if (next?.word === "esac") {
          this.i = next.end;
          return;
        }
        const open = this.op();
        if (open?.op === "(") {
          this.i = open.end;
          this.blanks();
        }
        for (;;) {
          this.blanks();
          words.push(this.word({}));
          this.blanks();
          const t = this.op();
          if (t?.op !== "|" && t?.op !== ")") throw this.unexpected();
          this.i = t.end;
          if (t.op === ")") break;
        }
        const body = this.list(TO_ESAC);
        const end = this.op();
        if (end === null) {
          arms.push({ body, falls: false });
          this.take("esac");
          return;
        }
        this.i = end.end;
        arms.push({ body, falls: end.op !== ";;" });
      }
    });
    const head = this.finish(
      words.map((w) => w.text),
      words,
      [],
      [],
      frame,
    );
    return { kind: "case", head, arms, tail: this.tail() };
  }

  private functionNode(): ShellNode {
    this.blanks();
    const name = this.word({});
    this.blanks();
    if (this.s[this.i] === "(") {
      // `function f () …` or a body that is `( … )`.
      const close = this.skipBlanks(this.i + 1);
      if (this.s[close] === ")") this.i = close + 1;
    }
    return this.definition(name);
  }

  private definition(name: Word): ShellNode {
    this.newlines();
    const body = this.deeper(() => this.compound());
    if (body === null || body.kind === "function" || body.kind === "coproc")
      throw this.unexpected();
    return { kind: "function", name: name.literal, body };
  }

  private skipBlanks(i: number): number {
    let at = this.past(i);
    while (this.s[at] === " " || this.s[at] === "\t") at = this.past(at + 1);
    return at;
  }

  /** `coproc [NAME] { … }` or `coproc cmd args`. */
  private coprocNode(): ShellNode {
    // To an older bash it is the name of a program.
    this.shared.newer = true;
    this.blanks();
    const from = this.i;
    const plain = this.deeper(() => this.compound());
    if (plain !== null) return { kind: "coproc", body: plain };
    const frame = newFrame();
    this.collect(frame, () => this.word({}));
    this.blanks();
    const named = this.deeper(() => this.compound());
    if (named !== null) return { kind: "coproc", body: named };
    this.i = from;
    return { kind: "coproc", body: this.simple() };
  }

  /** From after `[[` to its `]]`: words and operators, no command among
   *  them. The operators are written quoted, so the text's `<` is never
   *  taken for a redirection. */
  private condition(): ReadCommand {
    // `-v`, `-R` and a pattern such as `@(a|b)` came later than `[[` did.
    this.shared.newer = true;
    const frame = newFrame();
    const words: Word[] = [literalWord("[[")];
    this.collect(frame, () => {
      let regexp = false;
      for (;;) {
        if (regexp) this.blanks();
        else this.newlines();
        if (this.i >= this.s.length)
          throw new Unfinished("its `]]` never comes");
        const t = regexp ? null : this.op();
        if (t !== null) {
          if (!["(", ")", "&&", "||", "<", ">"].includes(t.op))
            throw this.unexpected();
          words.push(literalWord(t.op));
          this.i = t.end;
          continue;
        }
        const w = this.word({ regexp, condition: true });
        words.push(w);
        if (w.plain && w.literal === "]]") return;
        regexp = w.plain && w.literal === "=~";
      }
    });
    return this.finish(
      words.map((w) => w.text),
      words,
      [],
      [],
      frame,
    );
  }

  /** A simple command, or the definition `name () …`. */
  private simple(): ShellNode {
    const frame = newFrame();
    const parts: string[] = [];
    const words: Word[] = [];
    const redirects: Redirect[] = [];
    const assigns: Assignment[] = [];
    let declares = false;
    let defines: Word | null = null;
    this.collect(frame, () => {
      for (;;) {
        this.blanks();
        const r = this.redirect();
        if (r !== null) {
          redirects.push(r);
          const text = redirectText(r);
          if (text !== "") parts.push(text);
          continue;
        }
        const t = this.op();
        if (t !== null || this.i >= this.s.length) {
          if (t?.op !== "(") return;
          // Only `name ()`: anything else before a `(` bash refuses.
          const close = this.skipBlanks(t.end);
          if (parts.length !== 1 || words.length !== 1 || this.s[close] !== ")")
            throw this.unexpected();
          this.i = close + 1;
          defines = words[0] as Word;
          return;
        }
        const first = words.length === 0;
        const from = this.i;
        const w = this.word({
          assign: first,
          compound: first || declares,
          late: first && redirects.length > 0,
        });
        // `{a[expr]}>file`: a descriptor's number for an array element.
        if (
          (this.s[this.i] === "<" || this.s[this.i] === ">") &&
          /^\{[A-Za-z_][A-Za-z0-9_]*\[[\s\S]*\]\}$/.test(
            this.s.slice(from, this.i),
          )
        )
          throw new Unread("a subscript names a redirection's descriptor");
        if (w.assigns !== null) {
          assigns.push(w.assigns);
          parts.push(w.text);
          continue;
        }
        words.push(w);
        // Behind `export` a word that only looks like `K=V` (`'K'=$x`) is an
        // ordinary one, cut at the blanks of its value.
        parts.push(
          first || (declares && !w.declares) ? notAnAssignment(w) : w.text,
        );
        if (first) declares = w.plain && TAKES_ASSIGNMENTS.has(w.literal ?? "");
      }
    });
    if (defines !== null) return this.definition(defines);
    if (parts.length === 0 && redirects.length === 0) throw this.unexpected();
    return {
      kind: "command",
      command: this.finish(parts, words, redirects, assigns, frame),
    };
  }

  /** Reads with `frame` as the place substitutions are noted in. */
  private collect<T>(frame: Frame, read: () => T): T {
    const outer = this.frame;
    this.frame = frame;
    try {
      return read();
    } finally {
      this.frame = outer;
    }
  }

  private finish(
    parts: readonly string[],
    words: readonly Word[],
    redirects: readonly Redirect[],
    assigns: readonly Assignment[],
    frame: Frame,
  ): ReadCommand {
    const command: ReadCommand = {
      text: parts.join(" "),
      words,
      redirects,
      assigns,
      elements: frame.elements,
      runs: frame.runs,
      arithmetic: frame.arithmetic,
      notes: frame.notes,
    };
    if (parts.length > 0 || redirects.length > 0)
      this.shared.seen.push(command);
    return command;
  }

  // ───────────────────────── redirections ─────────────────────────

  private redirect(): Redirect | null {
    const front = this.descriptor();
    const from = this.i;
    if (front !== null) this.i = front.end;
    const t = this.op();
    if (t === null || !/^(?:[<>]|&>)/.test(t.op)) {
      this.i = from;
      return null;
    }
    this.i = t.end;
    const fd = front?.fd ?? null;
    const name = front?.name ?? null;
    const base = { op: t.op, fd, name, heredoc: null };
    if (t.op === "<<" || t.op === "<<-") {
      if (this.inside > 0) this.documented = true;
      this.blanks();
      const { delimiter, quoted } = this.delimiter();
      const made: { -readonly [K in keyof Redirect]: Redirect[K] } = {
        ...base,
        kind: "heredoc",
        target: null,
      };
      this.pending.push({
        delimiter,
        quoted,
        tabs: t.op === "<<-",
        frame: this.frame,
        fill: (doc) => {
          made.heredoc = doc;
        },
      });
      return made;
    }
    this.blanks();
    // `<&-` and `>&-` are read whole: what stands behind the `-`, glued to it
    // or not, is a word of its own (`cat <&-../x` reads `../x`).
    if ((t.op === "<&" || t.op === ">&") && this.s[this.past(this.i)] === "-") {
      this.i = this.past(this.i) + 1;
      return { ...base, kind: "dup", target: literalWord("-") };
    }
    if (this.i >= this.s.length || this.op() !== null) throw this.unexpected();
    const target = this.word({});
    if (t.op === "<<<") return { ...base, kind: "string", target };
    if (t.op === "<&" || t.op === ">&") {
      const copies = /^(?:\d+-?|-)$/.test(target.literal ?? "");
      // `>&file` writes the file as `&>file` does; `>&$x` may, and is taken
      // to. `<&` reads no file whatever it names.
      return {
        ...base,
        kind: copies || t.op === "<&" ? "dup" : "out",
        target,
      };
    }
    return { ...base, kind: t.op === "<" ? "in" : "out", target };
  }

  /** `2`, or `{name}`, glued to the front of a redirection. */
  private descriptor(): {
    fd: string | null;
    name: string | null;
    end: number;
  } | null {
    let at = this.past(this.i);
    const c = this.s[at];
    let text = "";
    if (c !== undefined && c >= "0" && c <= "9") {
      for (; /[0-9]/.test(this.s[at] ?? ""); at = this.past(at + 1))
        text += this.s[at];
      // A number too large for a descriptor is an ordinary word.
      if (text.length > 10 || Number(text) > 0x7fffffff) return null;
    } else if (c === "{") {
      at = this.past(at + 1);
      for (; NAME_CHAR.test(this.s[at] ?? ""); at = this.past(at + 1))
        text += this.s[at];
      if (this.s[at] !== "}" || !NAME.test(text)) return null;
      at = this.past(at + 1);
    } else return null;
    const next = this.s[at];
    if (next !== "<" && next !== ">") return null;
    if (this.s[this.past(at + 1)] === "(") return null;
    // Before 4.1 it is a word: `cat {a}<notes.txt` reads the file `{a}`.
    if (c === "{" && this.shared.legacy)
      throw new Unread("macOS's bash takes a redirection's name for a word");
    return c === "{"
      ? { fd: null, name: text, end: at }
      : { fd: text, name: null, end: at };
  }

  /** A heredoc's closing word: quotes are removed, nothing expands. */
  private delimiter(): { delimiter: string; quoted: boolean } {
    let delimiter = "";
    let quoted = false;
    let any = false;
    for (;;) {
      this.i = this.past(this.i);
      const c = this.s[this.i];
      if (c === undefined || c === " " || c === "\t" || c === "\n") break;
      if (META.has(c)) {
        if ((c === "<" || c === ">") && this.s[this.past(this.i + 1)] === "(")
          throw new Unread("a heredoc's closing word holds a substitution");
        break;
      }
      any = true;
      const n = this.s[this.past(this.i + 1)];
      if (c === "`" || (c === "$" && (n === "(" || n === "{" || n === "[")))
        throw new Unread("a heredoc's closing word holds a substitution");
      if (c === "$" && n === "'") {
        this.i = this.past(this.i + 1) + 1;
        const from = this.i;
        delimiter += this.ansiC().text;
        // Bash's versions do not agree on what every escape makes.
        if (this.s.slice(from, this.i).includes("\\"))
          throw new Unread("a heredoc's closing word is written in escapes");
        quoted = true;
      } else if (c === "'" || c === '"' || (c === "$" && n === '"')) {
        if (c === "$") this.i = this.past(this.i + 1);
        const b = new Spelling();
        if (c === "'") b.quoted(this.single());
        else {
          this.i += 1;
          this.double(b);
        }
        if (b.literal === null)
          throw new Unread("a heredoc's closing word holds an expansion");
        delimiter += b.literal;
        quoted = true;
      } else if (c === "\\") {
        delimiter += this.s[this.i + 1] ?? "";
        this.i += 2;
        quoted = true;
      } else {
        delimiter += c;
        this.i += 1;
      }
    }
    if (!any) throw this.unexpected();
    // Bash marks two of them for itself: `'\x01'` closes at the line
    // `\x01\x01` (measured 2026-12-25).
    if (CONTROL.test(delimiter))
      throw new Unread("a heredoc's closing word holds a control character");
    return { delimiter, quoted };
  }

  /** The bodies of every heredoc opened on the line that just ended. */
  private heredocs(): void {
    for (const doc of this.pending.splice(0)) {
      const start = this.lineAt(this.i);
      const kept: string[] = [];
      let closing = -1;
      for (;;) {
        if (this.i >= this.s.length)
          throw new Unfinished(
            `the heredoc's closing \`${doc.delimiter}\` never comes`,
          );
        const at = this.i;
        const whole = this.documentLine(!doc.quoted);
        // `<<-` compares the line as it stands first, then without its tabs.
        const line = doc.tabs ? whole.replace(/^\t+/, "") : whole;
        if (whole === doc.delimiter || line === doc.delimiter) {
          closing = this.lineAt(at);
          break;
        }
        // `EOF)`: inside a substitution bash lets the word end the heredoc
        // and the rest of the line go on — with a warning, and not the same
        // in every version.
        if (
          this.inside > 0 &&
          line.startsWith(doc.delimiter) &&
          line.includes(")", doc.delimiter.length)
        )
          throw new Unread(
            `the heredoc's closing \`${doc.delimiter}\` shares its line`,
          );
        kept.push(line);
      }
      const body = kept.length === 0 ? "" : `${kept.join("\n")}\n`;
      if (!doc.quoted) this.document(body, doc.frame);
      doc.fill({
        delimiter: doc.delimiter,
        quoted: doc.quoted,
        body,
        lines: { start, end: closing },
      });
    }
  }

  /** The line a place is on. Places are asked for in order. */
  private lineAt(i: number): number {
    if (i < this.counted.at) this.counted = { at: 0, line: 0 };
    let { line } = this.counted;
    for (
      let at = this.s.indexOf("\n", this.counted.at);
      at !== -1 && at < i;
      at = this.s.indexOf("\n", at + 1)
    )
      line += 1;
    this.counted = { at: i, line };
    return line;
  }

  /** One line of a heredoc. With an unquoted delimiter a backslash joins it
   *  to the next BEFORE bash looks for the closing word: `E\` and `OF` on two
   *  lines close `<<EOF`. */
  private documentLine(joins: boolean): string {
    if (!joins) {
      const at = this.s.indexOf("\n", this.i);
      const end = at === -1 ? this.s.length : at;
      const line = this.s.slice(this.i, end);
      this.i = end + 1;
      this.spend(line.length + 1);
      return line;
    }
    let out = "";
    let from = this.i;
    for (;;) {
      this.spend();
      const c = this.s[this.i];
      if (c === undefined || c === "\n") {
        out += this.s.slice(from, this.i);
        this.i += 1;
        return out;
      }
      if (c === "\\" && this.s[this.i + 1] === "\n") {
        out += this.s.slice(from, this.i);
        this.i += 2;
        from = this.i;
      } else this.i += c === "\\" ? 2 : 1;
    }
  }

  /** What a heredoc body with an unquoted delimiter runs: it expands like a
   *  double-quoted string in which `"` and `'` are plain characters. */
  private document(body: string, frame: Frame): void {
    if (!/[$`]/.test(body)) return;
    const r = this.piece(body, frame);
    while (r.i < body.length) {
      r.spend();
      const c = body[r.i];
      if (c === "\\") r.i += 2;
      else if (c === "`") r.backtick(false);
      else if (c === "$") r.dollar(null, true);
      else r.i += 1;
    }
  }

  // ───────────────────────── words ─────────────────────────

  private word(o: {
    /** An assignment may stand here: only assignments and redirections came
     *  before. */
    assign?: boolean;
    /** `name=(…)` may stand here. */
    compound?: boolean;
    /** A redirection came first, where versions differ on a subscript. */
    late?: boolean;
    /** The right side of `=~`: `(`, `)` and `|` belong to it. */
    regexp?: boolean;
    /** An element of `name=(…)`. */
    element?: boolean;
    /** It stands in `[[ … ]]`. */
    condition?: boolean;
  }): Word & {
    assigns: Assignment | null;
    /** An assignment behind `export` and its like. */
    declares: boolean;
  } {
    const b = new Spelling();
    const from = this.i;
    let assigns: Assignment | null = null;
    let declares = false;
    /** Where the subscript after a name ended; only what comes right behind
     *  it makes the word an assignment. */
    let subscript = -1;
    let settled = false;
    for (;;) {
      this.spend();
      this.i = this.past(this.i);
      const c = this.s[this.i];
      if (c === undefined) break;
      if (c === "\\") {
        const n = this.s[this.i + 1];
        // A lone one at the very end joins the line to the wrapper's next.
        if (n === undefined) {
          this.i += 1;
          break;
        }
        const whole = String.fromCodePoint(
          this.s.codePointAt(this.i + 1) as number,
        );
        // bash reads a substitution, writes it out again and runs what it
        // wrote. In a list it leaves out the backslash of these, so a `)` or
        // a quote counts after all: `$(x=(\)) …)`.
        if (
          o.element === true &&
          this.inside > 0 &&
          /[\t"'`()<>;&|]/.test(whole)
        )
          throw new Unread("a list inside a substitution holds a backslash");
        b.quoted(whole);
        this.i += 1 + whole.length;
        continue;
      }
      if (c === "'") {
        b.quoted(this.single());
        continue;
      }
      if (c === '"') {
        this.i += 1;
        this.double(b);
        continue;
      }
      if (c === "`") {
        b.live(this.backtick(false));
        continue;
      }
      if (c === "$") {
        this.dollar(b, false);
        continue;
      }
      const next = this.s[this.past(this.i + 1)];
      if ((c === "<" || c === ">") && next === "(") {
        this.i = this.past(this.i + 1) + 1;
        this.commands();
        b.live(SUBST);
        continue;
      }
      if (o.regexp === true && (c === "(" || c === "|")) {
        if (c === "|") {
          b.quoted(c);
          this.i += 1;
          continue;
        }
        this.i += 1;
        const inner = this.extent("(", ")", {});
        this.live(inner, "word");
        b.quoted(`(${withoutLive(inner)})`);
        continue;
      }
      if (PATTERN.has(c) && next === "(") {
        // An extended pattern: anything, as far as a path check can tell.
        if (o.condition !== true) this.shared.patterned = true;
        this.i = this.past(this.i + 1) + 1;
        const inner = this.extent("(", ")", {});
        this.live(inner, "word");
        b.pattern(c, inner);
        continue;
      }
      if (!settled) {
        if (
          c === "[" &&
          subscript === -1 &&
          ((o.assign === true && NAME.test(b.bare ?? "")) ||
            (o.element === true && b.bare === ""))
        ) {
          this.i += 1;
          const inner = this.extent("[", "]", { sub: true });
          // With a redirection in front, one version reads the brackets as a
          // pair and another as plain characters.
          if (o.late === true && !/^[\w$@*]*$/.test(inner))
            throw new Unread("an array subscript after a redirection");
          // In a list a subscript is expanded as a word and then once more.
          if (o.element === true && /\\[`$]/.test(inner))
            throw new Unread("a subscript holds an escaped substitution");
          this.evaluates(this.live(inner, "either"), this.frame);
          subscript = this.past(this.i);
          if (o.element !== true) b.subscript(inner);
          continue;
        }
        // Asked at a sign only: a word may be a hundred thousand long.
        const named = (): boolean =>
          subscript === -1
            ? NAME.test(b.bare ?? "")
            : subscript === this.past(this.i);
        if (c === "=" || (c === "+" && next === "=" && named())) {
          settled = true;
          const name = b.name;
          if (
            (o.assign === true || o.compound === true) &&
            name !== null &&
            named()
          ) {
            if (c === "+") this.i = this.past(this.i + 1);
            this.i += 1;
            const list = this.s[this.past(this.i)] === "(";
            if (o.assign === true) {
              assigns = { name, whole: c === "=" && subscript === -1 && !list };
              b.restart(`${name}=`);
            } else {
              declares = true;
              b.raw(c === "+" ? "+=" : "=");
            }
            if (list) {
              this.i = this.past(this.i) + 1;
              this.elements();
              b.quoted("(…)");
            }
            continue;
          }
        }
      }
      if (c === " " || c === "\t" || c === "\n" || META.has(c)) break;
      const whole = String.fromCodePoint(this.s.codePointAt(this.i) as number);
      b.plain(whole);
      this.i += whole.length;
    }
    if (this.i === from) throw this.unexpected();
    const made = b.word();
    // Where its text holds a quote or a `$` nobody expands it (`expanded`).
    if (
      this.shared.legacy &&
      made.brace &&
      !/['"$\\]/.test(made.text) &&
      bracesDiffer(made.text)
    )
      throw new Unread("macOS's bash makes other words of these braces");
    return { ...made, assigns, declares };
  }

  /** The elements of `name=( … )`, up to its `)`. */
  private elements(): void {
    this.deeper(() => {
      for (;;) {
        this.newlines();
        const t = this.op();
        if (t?.op === ")") {
          this.i = t.end;
          return;
        }
        if (t !== null || this.i >= this.s.length) {
          throw this.i >= this.s.length
            ? new Unfinished("a ( is never closed")
            : this.unexpected();
        }
        const {
          assigns: _,
          declares: __,
          ...element
        } = this.word({
          element: true,
        });
        this.frame.elements.push(element);
      }
    });
  }

  /** From `'` to its closing quote; the text between. */
  private single(): string {
    const end = this.s.indexOf("'", this.i + 1);
    if (end === -1) throw new Unfinished("a ' is never closed");
    const text = this.s.slice(this.i + 1, end);
    this.spend(text.length);
    this.i = end + 1;
    return text;
  }

  /** From after `$'` to its closing quote; the text its escapes make. */
  private ansiC(): AnsiC {
    const end = ansiCEnd(this.s, this.i);
    if (end === -1) throw new Unfinished("a $' is never closed");
    const text = decodeAnsiC(this.s.slice(this.i, end), this.shared.legacy);
    this.spend(end - this.i);
    this.i = end + 1;
    return text;
  }

  /** From after `"` to its closing quote. */
  private double(b: Spelling): void {
    const front = b.length;
    b.opens();
    for (;;) {
      this.spend();
      const c = this.s[this.i];
      if (c === undefined) throw new Unfinished('a " is never closed');
      if (c === '"') {
        this.i += 1;
        if (b.length === front) b.nothing();
        return;
      }
      if (c === "\\") {
        const n = this.s[this.i + 1];
        if (n === undefined) throw new Unfinished('a " is never closed');
        if (n !== "\n")
          b.quoted(
            n === "$" || n === "`" || n === '"' || n === "\\" ? n : `\\${n}`,
          );
        this.i += 2;
      } else if (c === "`") b.live(`"${this.backtick(true)}"`);
      else if (c === "$") this.dollar(b, true);
      else {
        b.quoted(c);
        this.i += 1;
      }
    }
  }

  /** What starts with this `$`. `b` is null where only what runs counts.
   *  Hands back what an expression says in its place. */
  private dollar(b: Spelling | null, inQuotes: boolean): string {
    this.spend();
    const at = this.past(this.i + 1);
    const n = this.s[at];
    if (n === "(" || n === "[") {
      this.i = at + 1;
      let out = SUBST_NUMBER;
      if (n === "[") {
        const expr = this.extent("[", "]", { dq: inQuotes });
        this.evaluates(this.live(expr, "sum"), this.frame);
      } else if (this.s[this.past(this.i)] === "(")
        out = this.arithmetic(inQuotes);
      else out = this.commands();
      b?.live(inQuotes ? `"${out}"` : out);
      return out;
    }
    if (n === "{") {
      this.i = at + 1;
      return this.brace(b, inQuotes);
    }
    if (n === "'" && !inQuotes) {
      this.i = at + 1;
      const { text, sure } = this.ansiC();
      if (sure) b?.quoted(text);
      else b?.live(`"${SUBST}"`);
    } else if (n === '"' && !inQuotes) {
      this.i = at + 1;
      this.double(b ?? new Spelling());
    } else if (n !== undefined && NAME_START.test(n)) {
      let name = "";
      let i = at;
      for (; NAME_CHAR.test(this.s[i] ?? ""); i = this.past(i + 1))
        name += this.s[i];
      this.i = i;
      b?.parameter(name, inQuotes);
    } else if (n !== undefined && SPECIAL.has(n)) {
      // `$$` is taken as one: `$$(cmd)` holds no `$(`. But bash takes double
      // quotes off before it expands, and there it does see one, and other
      // quotes than the line shows: `"$${x"'$(cmd)'"}"` runs cmd.
      if (n === "$" && inQuotes) {
        const after = this.s[this.past(at + 1)];
        if (after === "(" || after === "{" || after === "[")
          throw new Unread("`$$` stands before a bracket in double quotes");
      }
      this.i = at + 1;
      b?.parameter(n, inQuotes);
    } else {
      b?.quoted("$");
      this.i += 1;
    }
    return SUBST;
  }

  /** `$(…)`, `<(…)`, `>(…)`, from after the bracket. Hands back what stands in
   *  a text where it was. */
  private commands(): string {
    const from = this.i;
    const body = this.nested(() => {
      const list = this.list(TO_PAREN);
      this.closeParen();
      return list;
    });
    if (this.shared.legacy && this.oldEnd(from, "(", ")", false) !== this.i)
      throw new Unread("macOS's bash ends this substitution elsewhere");
    if (body !== null) this.frame.runs.push({ body, inShell: false });
    return outputOf(body);
  }

  /** Reads a substitution in place, its own heredocs apart from those the
   *  line around it opened. */
  private nested<T>(read: () => T): T {
    return this.deeper(() => {
      const { pending, outerPending, documented } = this;
      this.pending = [];
      this.outerPending += pending.length;
      this.inside += 1;
      this.documented = false;
      const out = read();
      if (this.pending.length > 0)
        throw new Unread("a substitution closes before its heredoc's text");
      this.pending = pending;
      this.outerPending = outerPending;
      this.inside -= 1;
      this.documented = documented;
      return out;
    });
  }

  /** `$((…))`, from after the first bracket. bash decides while running
   *  whether it is arithmetic or a command that starts with a shell of its
   *  own; one it could take for commands is read as commands too. */
  private arithmetic(inQuotes: boolean): string {
    const text = this.extent("(", ")", { arith: true, dq: inQuotes });
    const expr = text.slice(1, -1);
    if (text.endsWith(")") && pairsUp(expr)) {
      this.evaluates(this.live(expr, "sum"), this.frame);
      return SUBST_NUMBER;
    }
    const out = this.piece(text, this.frame).asCommands();
    this.evaluates(this.live(expr, "sum"), this.frame);
    return out;
  }

  /** `${…}`, from after the bracket. */
  private brace(b: Spelling | null, inQuotes: boolean): string {
    const from = this.i;
    const at = this.past(this.i);
    const c = this.s[at];
    if (c === " " || c === "\t" || c === "\n" || c === "|") {
      this.i = c === "|" ? at + 1 : at;
      const body = this.nested(() => {
        const list = this.list(to("}"));
        this.take("}");
        return list;
      });
      this.frame.notes.add("in-shell");
      if (body !== null) this.frame.runs.push({ body, inShell: true });
      b?.live(inQuotes ? `"${SUBST}"` : SUBST);
      return SUBST;
    }
    const text = this.extent("{", "}", {
      first: true,
      brace: true,
      dq: inQuotes,
    });
    if (this.shared.legacy && this.oldEnd(from, "{", "}", true) !== this.i)
      throw new Unread("macOS's bash ends this expansion elsewhere");
    if (NAME.test(text)) {
      b?.parameter(text, inQuotes);
      // With its braces: in `$(( ${x}a ))` the name is `x`.
      return `\${${text}}`;
    }
    // Between double quotes the word of `${x:-word}` is read as they are: a
    // single quote in it is a plain character. A pattern's quotes count.
    this.live(text, inQuotes && WITH_A_WORD.test(text) ? "string" : "either");
    this.expansion(text);
    b?.expansion(text, inQuotes);
    return A_LENGTH.test(text) ? SUBST_NUMBER : SUBST;
  }

  /** What `${text}` evaluates besides its substitutions. */
  private expansion(text: string): void {
    const m = /^([!#]?)([A-Za-z_][A-Za-z0-9_]*|\d+|[@*#?$!_-])/.exec(text);
    if (m === null) {
      // `${#}`, `${!}` and the like hold no name; anything else is no
      // expansion bash knows.
      if (text.includes("$'")) throw new Unread(NOT_SPELLED_OUT);
      return;
    }
    let rest = text.slice(m[0].length);
    if (rest.startsWith("[")) {
      const end = closingBracket(rest);
      const inner = rest.slice(1, end);
      if (!/^(?:[@*]|-?\d+)$/.test(inner))
        this.evaluates(this.replaced(inner), this.frame);
      rest = rest.slice(end + 1);
    }
    // `"${x$'@P'}"` is `"${x@P}"` once bash has written out the escape.
    if (/^(?:[$'"\\`]|@[^A-Za-z]*\$')/.test(rest))
      throw new Unread(NOT_SPELLED_OUT);
    if (m[1] === "!" && !(/^[@*]$/.test(rest) || /\[[@*]\]$/.test(text)))
      this.frame.notes.add("indirect");
    if (/^@P/.test(rest)) this.frame.notes.add("prompt");
    // `${x:offset:length}`: both are arithmetic. `:-`, `:=`, `:?`, `:+` are
    // not this.
    if (/^:(?![-=?+])/.test(rest)) {
      const parts = rest.slice(1);
      if (!/^\s*-?\d+\s*(?::\s*-?\d+\s*)?$/.test(parts))
        this.evaluates(this.replaced(parts), this.frame);
    }
  }

  /** A text with its substitutions replaced, and none of them noted: that
   *  was done when the whole it belongs to was read. */
  private replaced(text: string): string {
    return this.runsOf(text, "sum", newFrame()).text;
  }

  /** Notes an expression bash evaluates; one of numbers and operators alone
   *  needs no card. */
  private evaluates(expr: string, frame: Frame): void {
    if (PLAIN_NUMBERS.test(expr)) return;
    frame.arithmetic.push(expr);
    frame.notes.add("arithmetic");
  }

  /** `` `…` ``, from its first mark. Its text is unescaped once and then
   *  read as commands. */
  private backtick(inQuotes: boolean): string {
    const start = this.i + 1;
    let i = start;
    for (; this.s[i] !== "`"; i += this.s[i] === "\\" ? 2 : 1) {
      this.spend();
      if (i >= this.s.length) throw new Unfinished("a ` is never closed");
    }
    const text = unescaped(this.s.slice(start, i), inQuotes);
    this.i = i + 1;
    return this.piece(text, this.frame).asCommands();
  }

  /** This reader's text as commands run by a substitution. */
  private asCommands(): string {
    return this.deeper(() => {
      const root = this.whole();
      if (root !== null) this.frame.runs.push({ body: root, inShell: false });
      return outputOf(root);
    });
  }

  /** This reader's whole text as an expression, or a name, that bash
   *  evaluates (`readEvaluated`). */
  asExpression(frame: Frame): void {
    this.evaluates(
      this.collect(frame, () => this.live(this.s, "sum")),
      frame,
    );
  }

  /** A reader over a piece of text taken out of this one's. */
  private piece(text: string, frame: Frame): Reader {
    this.spend(text.length);
    const r = new Reader(text, this.shared, null);
    r.frame = frame;
    return r;
  }

  // ───────────────────────── matched pairs ─────────────────────────

  /** `matched`, without a note of what the scan meets on its way: `live`
   *  reads the text again. */
  private extent(open: string, close: string, f: Pairing): string {
    return this.collect(newFrame(), () => this.matched(open, close, f));
  }

  /** parse.y's `parse_matched_pair`: from after an opening character to just
   *  after the one that closes it. Hands back the text between the two, with
   *  the lines joined that bash joins — inside single quotes and in a
   *  substitution, which is read again as commands, it joins none here. */
  private matched(open: string, close: string, f: Pairing): string {
    return this.deeper(() => {
      let text = "";
      let from = this.i;
      const keep = (extra: string, next: number): void => {
        text += this.s.slice(from, this.i) + extra;
        from = next;
      };
      let depth = 1;
      let dollar = false;
      for (;;) {
        this.spend();
        const past = this.past(this.i);
        if (past !== this.i) {
          keep("", past);
          this.i = past;
        }
        const c = this.s[this.i];
        if (c === undefined) throw new Unfinished(`a ${open} is never closed`);
        if (c === "\\") {
          this.i += 2;
          dollar = false;
          continue;
        }
        if (c === close) depth -= 1;
        else if (c === open && (f.first !== true || (dollar && open === "{")))
          depth += 1;
        if (depth === 0) {
          keep("", this.i + 1);
          this.i += 1;
          return text;
        }
        this.i += 1;
        const group = open !== close;
        if (group && c === "'") {
          this.i -= 1;
          if (dollar) {
            this.i += 1;
            this.ansiC();
          } else this.single();
          dollar = false;
          continue;
        }
        if (group && c === '"') {
          keep("", this.i);
          const inner = this.matched('"', '"', { dq: true });
          text += `${inner}"`;
          from = this.i;
          dollar = false;
          continue;
        }
        if (c === "`" && (group || open === '"')) {
          for (
            ;
            this.s[this.i] !== "`";
            this.i += this.s[this.i] === "\\" ? 2 : 1
          )
            if (this.i >= this.s.length)
              throw new Unfinished("a ` is never closed");
          this.i += 1;
          dollar = false;
          continue;
        }
        const opens = c === "(" || c === "{" || c === "[";
        if (
          dollar &&
          opens &&
          (!group ||
            f.brace === true ||
            f.sub === true ||
            (f.arith === true && c === "("))
        ) {
          if (c === open) depth -= 1;
          this.inDollar(c, f.dq === true);
          dollar = false;
          continue;
        }
        dollar = c === "$" && !dollar;
      }
    });
  }

  /** The extent of `$(`, `${` or `$[` met inside a matched pair, from after
   *  its bracket. */
  private inDollar(c: string, dq: boolean): void {
    if (c === "(") {
      if (this.s[this.past(this.i)] === "(")
        this.matched("(", ")", { arith: true, dq });
      else this.commands();
    } else if (c === "[") this.matched("[", "]", { arith: true, dq });
    else {
      const next = this.s[this.past(this.i)];
      if (next === " " || next === "\t" || next === "\n" || next === "|")
        this.brace(null, dq);
      else this.matched("{", "}", { first: true, brace: true, dq });
    }
  }

  /**
   * What bash runs of a text it expands apart from the line around it: the
   * word of `${…}`, a subscript, an expression, an extended pattern. Which of
   * its quotes count then depends on the place:
   *
   *  - `word`: all of them, as in any word;
   *  - `string`: none, as in the word of `"${x:-word}"`;
   *  - `sum`: a `"` counts and a `'` does not, as in arithmetic;
   *  - `either`: some parts are read one way and some another. When the three
   *    ways do not find the same substitutions, the text is `unread`.
   *
   * Hands back the text with every substitution replaced.
   */
  private live(text: string, how: Quotes | "either"): string {
    if (!/[`$<>]/.test(text)) return text;
    // Without a quote the three ways are one.
    if (how === "either" && !/['"\\]/.test(text)) how = "word";
    if (how !== "either") return this.runsOf(text, how, this.frame).text;
    const word = newFrame();
    const found = this.runsOf(text, "word", word);
    for (const other of ["string", "sum"] as const) {
      if (found.at !== this.runsOf(text, other, newFrame()).at)
        throw new Unread("whether a quoted substitution runs is not plain");
    }
    this.frame.runs.push(...word.runs);
    this.frame.arithmetic.push(...word.arithmetic);
    for (const note of word.notes) this.frame.notes.add(note);
    return found.text;
  }

  /** The substitutions of a text, noted in `frame`: where they stand in it
   *  and what those in backquotes say, and the text with them replaced. */
  private runsOf(
    text: string,
    quotes: Quotes,
    frame: Frame,
  ): { at: string; text: string } {
    const at: string[] = [];
    let out = "";
    let from = 0;
    // Between two `"` that count.
    let inDouble = false;
    const bare = (): boolean => quotes === "word" && !inDouble;
    try {
      for (let i = 0; i < text.length; i += 1) {
        this.spend();
        const c = text[i];
        const n = text[i + 1];
        const read = (step: (r: Reader) => string): void => {
          const r = this.piece(text, frame);
          r.i = i;
          out += text.slice(from, i) + step(r);
          at.push(`${i}-${r.i}`);
          from = r.i;
          i = r.i - 1;
        };
        if (c === "\\") i += 1;
        else if (quotes !== "string" && c === '"') inDouble = !inDouble;
        else if (bare() && c === "'") {
          const end = text.indexOf("'", i + 1);
          i = end === -1 ? text.length : end;
        } else if (c === "$" && n === "'" && !inDouble) {
          const end = ansiCEnd(text, i + 2);
          const said = text.slice(i + 2, end === -1 ? undefined : end);
          // bash writes out its escapes when it takes the line in. In a word
          // the result stays quoted; anywhere else it is read again:
          // `"${x:-$'\x60cmd\x60'}"` runs cmd.
          if (quotes !== "word") {
            const { text: made, sure } = decodeAnsiC(said, this.shared.legacy);
            if (!sure || MEANS_SOMETHING.test(made))
              throw new Unread("an escape in `$'…'` may spell a substitution");
          }
          i = end === -1 ? text.length : end;
        } else if (c === "`") {
          const start = i;
          read((r) => r.backtick(inDouble));
          at.push(unescaped(text.slice(start, from), inDouble));
        } else if (c === "$" && (n === "(" || n === "{" || n === "["))
          read((r) => r.dollar(null, !bare()));
        else if (bare() && (c === "<" || c === ">") && n === "(")
          read((r) => {
            r.i += 2;
            r.commands();
            return SUBST;
          });
      }
    } catch (err) {
      // Open at the end of this text, not of the line.
      if (err instanceof Unfinished) throw new Unread(err.message);
      throw err;
    }
    return { at: at.join(), text: out + text.slice(from) };
  }

  /** Where bash 3.2 ends a pair that opened just before `from`: brackets and
   *  quotes are all it knows. -1 when it finds no end. */
  private oldEnd(
    from: number,
    open: string,
    close: string,
    first: boolean,
  ): number {
    let depth = 1;
    let dollar = false;
    let i = from;
    for (;;) {
      this.spend();
      i = this.past(i);
      const c = this.s[i];
      if (c === undefined) return -1;
      if (c === "\\") {
        i += 2;
        dollar = false;
        continue;
      }
      if (c === close) depth -= 1;
      else if (c === open && (!first || (dollar && open === "{"))) depth += 1;
      i += 1;
      if (depth === 0) return i;
      if (open !== close) {
        if (c === "'") {
          const end = dollar ? ansiCEnd(this.s, i) : this.s.indexOf("'", i);
          if (end === -1) return -1;
          i = end + 1;
        } else if (c === '"' || c === "`") {
          i = this.oldEnd(i, c, c, false);
          if (i === -1) return -1;
        }
      } else if (open === '"' && c === "`") {
        i = this.oldEnd(i, "`", "`", false);
        if (i === -1) return -1;
      } else if (dollar && (c === "(" || c === "{" || c === "[")) {
        const shut = c === "(" ? ")" : c === "{" ? "}" : "]";
        i = this.oldEnd(i, c, shut, c === "{");
        if (i === -1) return -1;
      }
      dollar = c === "$";
    }
  }
}

const NOT_SPELLED_OUT = "a parameter's operator is not spelled out";

/** What stands between two backquotes, as the commands it is read as. Right
 *  between double quotes a backslash before `"` goes too. */
function unescaped(text: string, inQuotes: boolean): string {
  return joined(text).replace(inQuotes ? /\\([\\`$"])/g : /\\([\\`$])/g, "$1");
}

/** What bash takes for more than itself in a text it reads again. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: bash's own marks for a quoted character.
const MEANS_SOMETHING = /[`$"'\\{}()[\]\x01\x7f]/;

// biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it looks for.
const CONTROL = /[\x00-\x1f\x7f]/;

/** Which quotes count in a text that bash expands by itself (`live`). */
type Quotes = "word" | "string" | "sum";

/** How `matched` looks for the closing character. */
interface Pairing {
  /** The first closing character ends it (`${…}`). */
  readonly first?: boolean;
  readonly brace?: boolean;
  readonly sub?: boolean;
  readonly arith?: boolean;
  readonly dq?: boolean;
}

/** What stands in a text where a substitution was. */
function outputOf(body: ShellNode | null): string {
  const kind = body === null ? null : plainOutput(body);
  return kind === null
    ? SUBST
    : { number: SUBST_NUMBER, id: SUBST_ID, name: SUBST_NAME }[kind];
}

/** An expression that names nothing: it can be evaluated, and run nothing. */
const PLAIN_NUMBERS = /^(?:[\d\s+\-*/%<>=!&|^~?:(),]|__SUBST_NUM__)*$/;
/** `${#x}`, `${#a[@]}`, `${#}`: a count. */
const A_LENGTH = /^#(?:[A-Za-z_][A-Za-z0-9_]*(?:\[(?:[@*]|\d+)\])?|[@*\d])?$/;
/** `${x:-word}` and its like: name, subscript, then a word that is expanded
 *  as the place it stands in is. */
const WITH_A_WORD =
  /^[!#]?(?:[A-Za-z_][A-Za-z0-9_]*|\d+|[@*#?$!_-])(?:\[[^\]'"`]*\])?:?[-=+]/;

/** The text with its joined lines joined. A backslash that is escaped itself
 *  joins nothing. */
function joined(text: string): string {
  return text.replace(/\\([\s\S])/g, (pair, c) => (c === "\n" ? "" : pair));
}

/** Whether the brackets of `$((expr))` pair up: when they do not, bash takes
 *  the text for commands (subst.c's `chk_arithsub`). */
function pairsUp(expr: string): boolean {
  let depth = 0;
  for (let i = 0; i < expr.length; i += 1) {
    const c = expr[i];
    if (c === "(") depth += 1;
    else if (c === ")") {
      depth -= 1;
      if (depth < 0) return false;
    } else if (c === "\\") i += 1;
    else if (c === "'") {
      const end = expr.indexOf("'", i + 1);
      if (end === -1) return false;
      i = end;
    } else if (c === '"') {
      for (i += 1; i < expr.length && expr[i] !== '"'; i += 1)
        if (expr[i] === "\\") i += 1;
      if (i >= expr.length) return false;
    }
  }
  return depth === 0;
}

/** The `]` that closes the `[` a text starts with, or its end. */
function closingBracket(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "[") depth += 1;
    else if (text[i] === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** The text with nothing in it that could be taken for a substitution. */
function withoutLive(text: string): string {
  return text.replace(/`/g, "").replace(/([$<>])\(/g, "$1 (");
}

// ───────────────────────── canonical text ─────────────────────────

/** Characters that mean themselves to every reader of canonical text. */
const SAFE = /^[A-Za-z0-9_./:=@%+-]$/;
/** Unquoted ones that mean something to bash, kept as they are. */
const RAW = /^[~*?!#^{},[\]]$/;

/** The characters, quoted so that `tokenize` reads exactly them. */
function quote(text: string): string {
  if (text === "") return "";
  const plain = [...text].every(
    (ch) =>
      SAFE.test(ch) || ((ch.codePointAt(0) as number) > 0x7f && !/\s/.test(ch)),
  );
  if (plain) return text;
  return text
    .split("'")
    .map((run) => (run === "" ? "" : `'${run}'`))
    .join(`"'"`);
}

/**
 * How a file's name starts, as far as a pattern has been read: with nothing
 * yet; with nothing certain, since what was read may stand for nothing; with a
 * character that settles it; or with a dot, for all the text shows.
 */
type Start = "none" | "open" | "settled" | "hidden";

/**
 * What an extended pattern does to the start of a name. Bash gives a name that
 * starts with a dot only to a pattern that spells the dot, so `cat *` does not
 * print `.env`; `cat @(.env)` and `cat ?(a).env` do (measured on bash 5.3.9,
 * 2026-12-25). Behind a quote, a `$` or a brace nobody can tell, and of a
 * pattern in a pattern only whether there is a dot at all. A `!(…)` never
 * starts such a name, whatever it leaves out, nor does what follows it:
 * `rm -rf !(.git)`.
 */
function startOf(sign: string, inner: string): Start {
  if (sign === "!") return "settled";
  const nested = inner.includes("(");
  if (/[$`'"\\{]/.test(inner)) return "hidden";
  if ((nested ? /\./ : /(?:^|\|)\./).test(inner)) return "hidden";
  return nested || /[*?]/.test(sign) || /^(?:\||$)|\|(?:\||$)/.test(inner)
    ? "open"
    : "settled";
}

/** Braces that may make several words of one, a quote in them or not. */
const SEVERAL = /\{[\s\S]*(?:,|\.\.)[\s\S]*\}/;

/** Builds one word: its canonical text, and what it says. */
class Spelling {
  private text = "";
  /** Quoted characters not written yet. */
  private held = "";
  private wasQuoted = false;
  private glob = false;
  private braces = false;
  /** A quote stands behind one of its braces; one with nothing in it. */
  private quoteInBraces = false;
  private emptyInBraces = false;
  /** Its first character is a quote. */
  private quoteInFront = false;
  /** Every character of it, and for each whether it was quoted (`q`): what
   *  `meansOther` asks. An extended pattern is a `*` of its own mark (`x`), an
   *  expansion a `$`. */
  private said = "";
  private marks = "";
  literal: string | null = "";
  /** Its characters while none was quoted or expanded, else null. */
  bare: string | null = "";
  /** The name in front of a subscript, or `bare` when it is one. */
  private named: string | null = null;
  /** Where an unbraced `$name` starts, while nothing follows it. */
  private openName = -1;
  /** How the file's name being written starts, up to the next `/`, and where
   *  it does once an extended pattern is in front. */
  private start: Start = "none";
  private startAt = 0;
  private hidden = false;
  /** A bare `*` stands right in front, or only patterns since. */
  private starred = false;
  /** Where the name's text ends for a `!(…)` behind such a star. */
  private cutAt = -1;
  /** What one of its extended patterns stands for hangs on what comes in front
   *  of it, or behind. */
  private loose = false;
  /** An extended pattern is in it, and one that is more than its letters. */
  private extended = false;
  private widened = false;

  get name(): string | null {
    return this.named ?? this.bare;
  }

  /** How many characters it says so far. */
  get length(): number {
    return this.said.length;
  }

  private write(s: string): void {
    if (s === "") return;
    if (this.openName !== -1 && /^[A-Za-z0-9_]/.test(s)) {
      const name = this.text.slice(this.openName + 1);
      this.text = `${this.text.slice(0, this.openName)}\${${name}}`;
    }
    this.openName = -1;
    this.text += s;
  }

  private flush(): void {
    this.write(quote(this.held));
    this.held = "";
  }

  private note(s: string, mark: "q" | "-" | "x"): void {
    this.said += s;
    this.marks += mark.repeat(s.length);
  }

  /**
   * Whether it is a pattern of which its text says something else, so that
   * nobody knows the word.
   *
   * `x[a"-"c]` matches `x-` and not `xb`, `"["a]*` a name that starts with a
   * bracket. With the quotes gone the matcher took both for the classes they
   * look like, so a link of that name was never looked at (2026-12-25). The
   * text stays: a rule finds the `=` or the `$(…)` in it.
   */
  private meansOther(): boolean {
    if (!this.glob) return false;
    if (this.widened) return true;
    const said = this.said;
    const marks = this.marks;
    // Between names on Windows, a letter elsewhere: nobody follows it there,
    // nor in a class, nor behind a pattern written as the widest one.
    const parts = process.platform === "win32" && !this.extended;
    if (said.includes("\\") && (!parts || said.includes("["))) return true;
    return quotesAClass(said, marks);
  }

  /** What a character does to the start of a name. */
  private starts(ch: string): void {
    this.starred = false;
    if (ch === "/") this.endName();
    else if (this.start === "none") this.start = "settled";
    else if (this.start === "open")
      this.start = ch === "." ? "hidden" : "settled";
  }

  /** The end of a file's name. One that may start with a dot, though its text
   *  does not show it, is written as any name at all: `*`, and `.*` beside
   *  it. */
  private endName(): void {
    if (this.start === "hidden" || this.cutAt !== -1) this.flush();
    if (this.start === "hidden") {
      this.text = `${this.text.slice(0, this.startAt)}{*,.*}`;
      this.hidden = true;
    } else if (this.cutAt !== -1) this.text = this.text.slice(0, this.cutAt);
    this.start = "none";
    this.starred = false;
    this.cutAt = -1;
  }

  /** An unquoted character. */
  plain(ch: string): void {
    const starred = ch === "*" || (ch === "?" && this.starred);
    this.starts(ch);
    this.starred = starred;
    if (this.literal !== null) this.literal += ch;
    if (this.bare !== null) this.bare += ch;
    if (ch === "*" || ch === "?" || ch === "[") this.glob = true;
    if (ch === "{") this.braces = true;
    this.note(ch, "-");
    if (RAW.test(ch)) {
      this.flush();
      this.write(ch);
    } else this.held += ch;
  }

  /** A quote starts. */
  opens(): void {
    this.bare = null;
    this.wasQuoted = true;
    this.quoteInBraces ||= this.braces;
    this.quoteInFront ||= this.said === "";
  }

  quoted(s: string): void {
    this.opens();
    if (s === "") this.nothing();
    if (this.literal !== null) this.literal += s;
    this.note(s, "q");
    if (this.start === "settled" && !this.starred && !s.includes("/"))
      this.held += s;
    else
      for (const ch of s) {
        this.starts(ch);
        this.held += ch;
      }
  }

  /** Quotes with nothing between them. */
  nothing(): void {
    this.emptyInBraces ||= this.braces;
  }

  /** Something that expands, written as it is. */
  live(s: string): void {
    this.note("$", "q");
    if (this.start === "open") this.start = "hidden";
    this.cutAt = -1;
    this.endName();
    this.start = "settled";
    this.append(s);
  }

  private append(s: string): void {
    this.literal = null;
    this.bare = null;
    this.flush();
    this.write(s);
  }

  /**
   * An extended pattern, written as the widest one.
   *
   * What stands behind `*!(…)` bash may leave out: where the front is a whole
   * name already, `.env*!(a)b` lists `.env` (5.3.9, 2026-12-25).
   */
  pattern(sign: string, inner: string): void {
    const start = startOf(sign, inner);
    this.loose ||= start !== "settled" || (sign === "!" && this.glob);
    this.glob = true;
    this.extended = true;
    // What it says is no longer in the text: a value with an option in it,
    // where it matches nothing.
    this.widened ||= /[\s'"\\$[\]]/.test(inner.replace(WHOLE_CLASS, ""));
    this.note("*", "x");
    this.append("");
    if (this.start === "none") this.startAt = this.text.length;
    if (this.start === "none" || this.start === "open") this.start = start;
    this.write("*");
    if (sign === "!" && this.starred && this.cutAt === -1)
      this.cutAt = this.text.length;
  }

  parameter(name: string, inQuotes: boolean): void {
    // A bare `$$` in front of a quote would read as `$'…'`; it is a number,
    // so its quotes change nothing.
    const quotes = inQuotes || name === "$";
    this.live(quotes ? `"$${name}"` : "");
    if (quotes) return;
    const at = this.text.length;
    this.write(`$${name}`);
    this.openName = at;
  }

  /** `${…}`, without the characters that would end its quotes early. One
   *  outside quotes, which may become several words, is written `$"…"`
   *  (`splitWords`). */
  expansion(text: string, inQuotes: boolean): void {
    const inner = withoutLive(text).replace(/["\\]/g, "");
    this.live(`${inQuotes ? "" : "$"}"\${${inner}}"`);
  }

  /** The subscript of a name that may turn out to be assigned to. When it is
   *  not, the word is an ordinary one: a pattern. */
  subscript(inner: string): void {
    this.named = this.bare;
    this.plain("[");
    if (/[$`'"\\]/.test(inner)) this.live(`"${SUBST}"`);
    else for (const ch of inner) this.plain(ch);
    this.plain("]");
  }

  /** Starts over: the word is an assignment, and its name is known. */
  restart(text: string): void {
    this.text = text;
    this.held = "";
    this.start = "settled";
    this.literal = text;
    this.bare = null;
    this.openName = -1;
  }

  raw(s: string): void {
    if (this.literal !== null) this.literal += s;
    if (this.bare !== null) this.bare += s;
    this.held += s;
  }

  word(): Word {
    const plain = this.bare !== null;
    this.endName();
    this.flush();
    // Of the words braces make of it, which start with a dot nobody counted.
    // And braces are found before a quote is taken away, which this text no
    // longer shows: `{""},x}` is `}` and `x` where `{},x}` is one word, and
    // `{1"."3}` is no range (2026-12-25). A quote at its end keeps such a word
    // together, and nobody says which words it makes (`expanded`). In
    // `{"a","b"}` they change nothing.
    const unsure =
      this.loose ||
      this.emptyInBraces ||
      (this.quoteInBraces && this.text.includes("..")) ||
      (this.quoteInFront && this.text.startsWith("{"));
    if (unsure && this.braces && SEVERAL.test(this.text)) this.text += "''";
    const other = this.meansOther();
    if (other) this.text += UNKNOWN;
    return {
      text: this.text === "" && this.wasQuoted ? "''" : this.text,
      literal: this.literal,
      plain,
      glob: this.glob,
      brace: this.braces || this.hidden || other,
      extended: this.extended,
    };
  }
}

function literalWord(text: string): Word {
  return {
    text: quote(text),
    literal: text,
    plain: true,
    glob: false,
    brace: false,
    extended: false,
  };
}

/** Behind a word's text: it may be any words at all, and `expanded` does not
 *  try to say which. */
const UNKNOWN = "{*,.*}''";

/** Whether one name of a pattern means something else than its characters say:
 *  a bracket that a quote makes one, a quoted character in a class, which is
 *  only itself there, or an extended pattern in one, which is its characters.
 *  `w` marks a quoted value (`withValue`), where any sign counts. */
function quotesAClass(said: string, marks: string): boolean {
  let from = 0;
  return said.split("/").some((name) => {
    const at = from;
    from += name.length + 1;
    return quotesOne(name, marks.slice(at, at + name.length));
  });
}

function quotesOne(name: string, marks: string): boolean {
  /** Where the class it stands in opens, or -1. */
  let open = -1;
  let wild = false;
  let quoted = false;
  for (let i = 0; i < name.length; i += 1) {
    const ch = name[i] as string;
    const inClass = open !== -1;
    if (marks[i] === "q" || marks[i] === "w") {
      const own = marks[i] === "w" ? /\W/ : /[\]!^-]/;
      quoted ||= ch === "[" || (inClass && own.test(ch));
      continue;
    }
    wild ||= /[*?[]/.test(ch);
    quoted ||= inClass && marks[i] === "x";
    if (ch === "[" && !inClass) open = i;
    // Right behind the opener, or its negation, it is one of the characters.
    else if (ch === "]" && inClass && !/^\[[!^]?$/.test(name.slice(open, i)))
      open = -1;
  }
  return wild && quoted;
}

/** The text of a word that is no assignment where one may stand. One that
 *  only looks like it — it is quoted (`'FOO=1' cmd`), or its front is a
 *  substitution — gets a quoted `=`, which is what tells the two apart. */
function notAnAssignment(w: Word): string {
  return w.text.replace(ASSIGNS, "$1$2'='");
}

/** `NAME=`, `NAME+=`, `NAME[…]=` at the start of a word's text. */
const ASSIGNS = /^([A-Za-z_][A-Za-z0-9_]*)((?:\[[^\]]*\])?\+?)=/;

/** A redirection in a command's text. What reads or writes no file is left
 *  out; `<>` opens for writing too, and is written as `>`. */
function redirectText(r: Redirect): string {
  if (r.target === null || r.kind === "dup") return "";
  const fd = r.fd ?? "";
  if (r.kind === "string") return `${fd}<<< ${r.target.text}`;
  if (r.kind === "in") return `${fd}< ${r.target.text}`;
  if (r.op === ">&") return `&> ${r.target.text}`;
  if (r.op === "<>") return `${fd}> ${r.target.text}`;
  return `${fd}${r.op} ${r.target.text}`;
}

/** One word of a command's text. */
export interface Piece {
  /** What it says; an expansion in it stands as written (`$x`, `${x%.js}`,
   *  `__SUBST__`). */
  readonly text: string;
  /** It carries an unquoted `*`, `?` or `[`. */
  readonly glob: boolean;
  /** Its braces may make other words of it, and nobody counted which: those
   *  that can be told are expanded already. */
  readonly brace: boolean;
  /** Some of it is an expansion: what it says is not what the program gets. */
  readonly live: boolean;
  /** Some of it is an expansion outside quotes, or `"$@"`: it may become
   *  several words, or none. */
  readonly split: boolean;
  /** The name it assigns, when it is written `NAME=…` (`NAME+=…`,
   *  `NAME[…]=…`) with no quote in front of the `=`. */
  readonly key: string | null;
}

export interface Tokenized {
  words: string[];
  assignments: Array<{ key: string; value: string }>;
  /** `glob`: the target carries an unquoted `*`, `?` or `[` — bash expands
   *  it, so the written path is whatever the pattern matches. */
  redirects: Array<{ kind: "out" | "in"; target: string; glob?: true }>;
  /** The words bash will expand the same way. */
  globbed: Set<string>;
}

interface Token extends Piece {
  /** An operator: only characters written without a quote make one. */
  readonly op: boolean;
  /** Written without a quote or a backslash. */
  readonly bare: boolean;
}

/** Redirection operators that write, a descriptor's number in front. */
const WRITES = /^(?:&>>?|\d*(?:>[>|]?|<>))$/;

/**
 * The words of ONE command's text, as strings: quotes and backslash escapes
 * honoured, leading `K=V` assignments separated, redirections pulled out with
 * their targets, and the words a live glob makes patterns marked (quoted or
 * escaped, `*` is a character; bare, it is a match). A quote makes an
 * operator a character too: `grep '>' f` redirects nothing.
 *
 * It reads what `ReadCommand.text` holds. Of a whole line it knows nothing —
 * no separator, no heredoc, no comment: that is `readShell`'s.
 */
export function tokenize(text: string): Tokenized {
  const { words, assignments, redirects } = piecesOf(text);
  return {
    words: words.map((w) => w.text),
    assignments: assignments.map(({ key, value }) => ({ key, value })),
    redirects: redirects.map(({ kind, target }) =>
      kind === "out" && target.glob
        ? { kind, target: target.text, glob: true }
        : { kind, target: target.text },
    ),
    globbed: new Set(words.filter((w) => w.glob).map((w) => w.text)),
  };
}

/** The same reading with what is known of each word. */
export interface Pieces {
  readonly words: Piece[];
  /** `value` is the text behind the `=`. */
  readonly assignments: Array<Piece & { key: string; value: string }>;
  readonly redirects: Array<{
    readonly kind: "out" | "in";
    readonly op: string;
    readonly target: Piece;
  }>;
}

export function piecesOf(text: string): Pieces {
  const words: Piece[] = [];
  const assignments: Pieces["assignments"] = [];
  const redirects: Pieces["redirects"] = [];
  const tokens = splitWords(text);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] as Token;
    if (token.op) {
      const next = tokens[i + 1];
      // An operator with nothing behind it is no command bash runs.
      if (next === undefined || next.op) continue;
      i += 1;
      // Else a heredoc's closing word or a here-string: data, not a path.
      const writes = WRITES.test(token.text);
      if (!writes && !/^\d*<$/.test(token.text)) continue;
      const made = expanded(next);
      redirects.push({
        kind: writes ? "out" : "in",
        op: token.text.replace(/^\d+/, ""),
        // Several words where one belongs: bash refuses the command.
        target:
          made.length === 1
            ? (made[0] as Piece)
            : { ...plainly(next), brace: true },
      });
      continue;
    }
    // Assignments end where the program starts; a redirection may stand
    // between them. Their braces are characters.
    if (words.length === 0 && token.key !== null)
      assignments.push({
        ...plainly(token),
        brace: false,
        key: token.key,
        value: token.text.slice(token.text.indexOf("=") + 1),
      });
    else
      for (const word of expanded(token))
        words.push(words.length === 0 ? { ...word, key: null } : word);
  }
  return { words, assignments, redirects };
}

function plainly({ op: _op, bare: _bare, ...word }: Token): Piece {
  return word;
}

/** The words bash makes of one by its braces. */
function expanded(token: Token): Piece[] {
  const word = plainly(token);
  if (!word.brace) return [word];
  const made = token.bare && !word.live ? expandBraces(word.text) : null;
  if (made === null) {
    // With a quote in it, a brace or a comma may be a character: any pair
    // with a comma or a `..` in between counts.
    const brace = SEVERAL.test(word.text);
    // `{""},x}` says `{},x}` without its quotes, which looks like no braces
    // to a rule that has only the text (2026-12-25).
    const text =
      brace && !showsBraces(word.text) ? `${word.text}{,}` : word.text;
    return [{ ...word, text, brace }];
  }
  return made.map((text) => ({
    ...word,
    text,
    glob: /[*?[]/.test(text),
    brace: false,
    key: ASSIGNS.exec(text)?.[1] ?? null,
  }));
}

/**
 * A command's text with a variable's value put in for it, as bash does it:
 * `"$f"` becomes the value as one word; a bare `$f` is cut at its blanks, and
 * its `*`, `?` and `[` are patterns again. Nothing else in a value means
 * anything. What does more than name the variable (`${f%.js}`) stays.
 *
 * `matches`: the value is one name on disk that `value`, a pattern, matches.
 * The pattern stands for it, live and as one word, quoted or not — or
 * `quoted` only, where such a name could be cut or expanded again.
 *
 * Where the value and the word around it make something else together
 * (`["$f"]`, `{$f,b}`), nobody knows the word (`meansMore`).
 */
export function withValue(
  text: string,
  name: string,
  value: string,
  matches?: "anywhere" | "quoted",
): string {
  const named = new RegExp(`^\\$(?:${name}(?![A-Za-z0-9_])|\\{${name}\\})`);
  const exactly = (s: string): string =>
    s
      .split("'")
      .map((run) => (run === "" ? "" : `'${run}'`))
      .join(`"'"`);
  const pattern = (s: string): string =>
    s
      .split(/([*?[\]])/)
      .map((part, i) => (i % 2 === 1 ? part : exactly(part)))
      .join("");
  const whole = matches ? pattern(value) : value === "" ? "''" : exactly(value);
  const split = matches
    ? whole
    : value
        .split(/[ \t\n]+/)
        .map(pattern)
        .join(" ");
  let out = "";
  // The word it is in: its text, the same with the value in one piece, and
  // what `Spelling` notes of it. Of a value, `v` stands bare and `w` quoted.
  let word = "";
  let asOne = "";
  /** Its text with any character for a quoted `[`: beside a value that is a
   *  pattern it would open a class. `echo "[$f]"` */
  let wide = "";
  let said = "";
  let marks = "";
  const add = (made: string, one: string, says: string, mark: string) => {
    word += made;
    wide +=
      mark === "q" && made[0] === "'" ? made.replaceAll("[", "'?'") : made;
    asOne += one;
    said += says;
    marks += mark.repeat(says.length);
  };
  const flush = (): void => {
    // With a bracket of its own that is none, it stays a question.
    const quotedOnly =
      marks.includes("x") &&
      ![...marks].some((m, i) => m === "-" && said[i] === "[");
    if (quotedOnly) {
      word = wide;
      said = [...marks]
        .map((m, i) => (m === "q" && said[i] === "[" ? "?" : said[i]))
        .join("");
    }
    out += meansMore(said, marks, value) ? `${asOne}${UNKNOWN}` : word;
    word = wide = asOne = said = marks = "";
  };
  for (let i = 0; i < text.length; ) {
    const c = text[i] as string;
    if (c === "'" || c === '"') {
      const at = text.indexOf(c, i + 1);
      const end = at === -1 ? text.length : at;
      const inner = text.slice(i + 1, end);
      const run = text.slice(i, end + 1);
      if (c === '"' && named.exec(inner)?.[0] === inner)
        add(whole, whole, matches ? "*" : value, matches ? "x" : "w");
      else add(run, run, inner, "q");
      i = end + 1;
      continue;
    }
    const found =
      c === "$" && matches !== "quoted" ? named.exec(text.slice(i)) : null;
    if (found !== null)
      add(split, whole, matches ? "*" : value, matches ? "x" : "v");
    else if (/\s/.test(c)) {
      flush();
      out += c;
    } else add(c, c, c, "-");
    i += found === null ? 1 : found[0].length;
  }
  flush();
  return out;
}

/** A class that is whole and holds nothing but what it says. */
const WHOLE_CLASS = /\[[!^]?[\w.@+-]+\]/g;

/**
 * Whether a word a value was put into says more than its text will: bash looks
 * for braces before it puts the value in and for patterns after, and there a
 * quote still counts (2026-12-25). `["$f"]` with `a-c` for `f` matches `-`,
 * and `{$f,b}` with `a b` is `a`, `b` and `b`.
 */
function meansMore(said: string, marks: string, value: string): boolean {
  const bare = marks.includes("v");
  if (!bare && !/[wx]/.test(marks)) return false;
  if (quotesAClass(said, marks)) return true;
  const holds = (sign: RegExp, mark: RegExp): boolean =>
    [...marks].some((m, i) => mark.test(m) && sign.test(said[i] as string));
  // On Windows it only stands between names, unless there is a pattern.
  if (
    value.includes("\\") &&
    (process.platform !== "win32" || holds(/[*?[]/, /[vx-]/))
  )
    return true;
  // It opens a class, and what stands behind it may have been quoted.
  if (
    /[vx]/.test(marks) &&
    !/[vx]$/.test(marks) &&
    value.replace(WHOLE_CLASS, "").includes("[")
  )
    return true;
  return (
    bare &&
    ((/\s/.test(value) && holds(/\{/, /-/)) ||
      // `shopt -s extglob`: a pattern made of a value is one.
      /[?*+@!]\(/.test(said))
  );
}

/**
 * What bash runs when it evaluates a text again: an expression (`let`, `[[ a
 * -eq b ]]`), or a variable's name (`read`, `printf -v`, `test -v`), whose
 * subscript is one. The line's quotes do not keep a `$(…)` in it from
 * running. Null when the text cannot be read so.
 */
export function readEvaluated(text: string): Frame | null {
  const frame = newFrame();
  const shared: Shared = {
    work: 20_000 + text.length * 40,
    depth: 0,
    legacy: false,
    newer: false,
    patterned: false,
    seen: [],
  };
  try {
    new Reader(text, shared, null).asExpression(frame);
    return frame;
  } catch (err) {
    if (err instanceof Unread || err instanceof RangeError) return null;
    throw err;
  }
}

function splitWords(s: string): Token[] {
  const out: Token[] = [];
  let cur = "";
  let has = false;
  let glob = false;
  let brace = false;
  let live = false;
  let several = false;
  /** Its characters outside quotes, a line break where a quoted part was. */
  let open = "";
  /** Nothing in the word so far was quoted. */
  let bare = true;
  let key: string | null = null;
  const reset = (): void => {
    cur = "";
    has = false;
    glob = false;
    brace = false;
    live = false;
    several = false;
    open = "";
    bare = true;
    key = null;
  };
  const flush = (): void => {
    if (has) {
      const split = several || EXPANDS.test(open);
      out.push({
        text: cur,
        glob,
        brace,
        live: live || split,
        split,
        op: false,
        bare,
        key,
      });
    }
    reset();
  };
  const quoted = (text: string): void => {
    cur += text;
    open += "\n";
    has = true;
    bare = false;
  };
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i] as string;
    // ANSI-C quoting is a string LITERAL with C escapes, resolved before
    // anything else sees it. Left undecoded, `$'\x72\x6d'` reached the
    // catastrophic check as a word that was never `rm` (red team round 3).
    if (ch === "$" && s[i + 1] === "'") {
      const at = ansiCEnd(s, i + 2);
      const end = at === -1 ? s.length : at;
      const { text, sure } = decodeAnsiC(s.slice(i + 2, end));
      quoted(text);
      if (!sure) live = true;
      i = end;
    } else if (ch === "'") {
      const at = s.indexOf("'", i + 1);
      const end = at === -1 ? s.length : at;
      quoted(s.slice(i + 1, end));
      i = end;
    } else if (ch === '"' || (ch === "$" && s[i + 1] === '"')) {
      // `$"…"`: an expansion outside quotes (`Spelling.expansion`).
      const apart = ch === "$";
      let text = "";
      let raw = "";
      for (i += apart ? 2 : 1; i < s.length && s[i] !== '"'; i += 1) {
        const escaped = s[i] === "\\" && /["\\$`]/.test(s[i + 1] ?? "");
        if (escaped) i += 1;
        text += s[i];
        raw += escaped ? "\n" : s[i];
      }
      quoted(text);
      if (EXPANDS.test(raw)) {
        live = true;
        several ||= apart || EVERY_ONE.test(raw);
      }
    } else if (ch === "\\" && i + 1 < s.length) {
      quoted(s[i + 1] as string);
      i += 1;
    } else if (/\s/.test(ch)) flush();
    else if (ch === ">" || ch === "<" || (ch === "&" && s[i + 1] === ">")) {
      const op = (/^(?:&>>?|>[>|]?|<<[<-]?|<>?)/.exec(s.slice(i, i + 3)) ?? [
        ch,
      ])[0];
      // `2>file`: a bare number glued in front is the operator's descriptor.
      const fd = bare && /^\d+$/.test(cur) ? cur : "";
      if (fd === "") flush();
      reset();
      out.push({ ...OPERATOR, text: `${fd}${op}` });
      i += op.length - 1;
    } else {
      if (ch === "=" && bare && key === null)
        key = ASSIGNS.exec(`${cur}=`)?.[1] ?? null;
      // `$?` and `$*` are parameters; in `$$?` the pair is one already.
      if (ch === "[" || (/[*?]/.test(ch) && dollarsBehind(open) % 2 === 0))
        glob = true;
      if (ch === "{" && dollarsBehind(open) === 0) brace = true;
      cur += ch;
      open += ch;
      has = true;
    }
  }
  flush();
  return out;
}

const OPERATOR: Token = {
  text: "",
  glob: false,
  brace: false,
  live: false,
  split: false,
  op: true,
  bare: true,
  key: null,
};

/** How many `$` a text ends in. */
function dollarsBehind(text: string): number {
  let count = 0;
  while (text.at(-1 - count) === "$") count += 1;
  return count;
}

/** A parameter, or what a substitution left in its place. */
const EXPANDS = /\$[A-Za-z_{0-9@*#?$!([-]|__SUBST(?:_ID|_NAME|_NUM)?__|`/;
/** `"$@"`, `"${a[@]}"`, `"${!pre@}"`: a word for each, quoted or not. */
const EVERY_ONE =
  /\$@|\$\{!?@|\$\{(?!#)[^}]*\[@\]|\$\{![A-Za-z_][A-Za-z0-9_]*@\}/;

// ───────────────────────── ANSI-C strings ─────────────────────────

/** Index of the closing quote of a `$'…'` whose text starts at `from`, or
 *  -1. */
function ansiCEnd(s: string, from: number): number {
  for (let j = from; j < s.length; j += 1) {
    if (s[j] === "\\") j += 1;
    else if (s[j] === "'") return j;
  }
  return -1;
}

const ANSI_C: Readonly<Record<string, number>> = {
  a: 0x07,
  b: 0x08,
  e: 0x1b,
  E: 0x1b,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
  v: 0x0b,
  "\\": 0x5c,
  "'": 0x27,
  '"': 0x22,
  "?": 0x3f,
};

/** What a `$'…'` says. */
export interface AnsiC {
  readonly text: string;
  /** False where bash's answer hangs on the locale: a character outside
   *  ASCII by its number (`\u2713`), or bytes that make no character; and,
   *  where the shell may be bash 3.2, on its version. */
  readonly sure: boolean;
}

/**
 * The text of `$'…'`, as bash's `ansicstr` makes it: bytes, read as UTF-8 at
 * the end (`$'\xe4\xb8\xad'` is one character). An octal or hexadecimal
 * escape keeps its low eight bits, so `\456` is `.`; `\x{2e}` is allowed;
 * `\cX` keeps the low five of X's capital; an escape bash does not know keeps
 * its backslash; and the string ends at a NUL, as every C string does.
 *
 * `legacy`: the shell may be bash 3.2. It does not know `\u` and `\U`, so
 * their backslash stays, and `\c\\` is two characters to it (its strtrans.c,
 * read 2026-12-25).
 */
export function decodeAnsiC(body: string, legacy = false): AnsiC {
  const bytes: number[] = [];
  let sure = true;
  const put = (s: string): void => {
    for (const byte of Buffer.from(s, "utf8")) bytes.push(byte);
  };
  for (let i = 0; i < body.length; ) {
    const ch = String.fromCodePoint(body.codePointAt(i) as number);
    if (ch !== "\\") {
      put(ch);
      i += ch.length;
      continue;
    }
    const rest = body.slice(i + 1, i + 24);
    const n = rest[0];
    if (n === undefined) {
      put("\\");
      break;
    }
    const octal = /^[0-7]{1,3}/.exec(rest)?.[0];
    const braced = /^x\{([0-9a-fA-F]*)\}?/.exec(rest);
    const hex = /^x([0-9a-fA-F]{1,2})/.exec(rest);
    const wide = /^(?:u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8}))/.exec(rest);
    if (octal !== undefined) {
      bytes.push(Number.parseInt(octal, 8) & 0xff);
      i += 1 + octal.length;
    } else if (braced !== null) {
      bytes.push(Number.parseInt(`0${braced[1]}`, 16) & 0xff);
      i += 1 + braced[0].length;
    } else if (hex !== null) {
      bytes.push(Number.parseInt(hex[1] as string, 16));
      i += 1 + hex[0].length;
    } else if (wide !== null) {
      const code = Number.parseInt((wide[1] ?? wide[2]) as string, 16);
      put(code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd");
      if (code > 0x7f || legacy) sure = false;
      i += 1 + wide[0].length;
    } else if (n === "c" && rest.length > 1) {
      const key = String.fromCodePoint(rest.codePointAt(1) as number);
      bytes.push(key === "?" ? 0x7f : key.toUpperCase().charCodeAt(0) & 0x1f);
      if (key > "\x7f" || (legacy && /[\\?]/.test(key))) sure = false;
      i += 2 + key.length + (key === "\\" && rest[2] === "\\" ? 1 : 0);
    } else if (ANSI_C[n] !== undefined) {
      bytes.push(ANSI_C[n] as number);
      i += 2;
    } else {
      const known = String.fromCodePoint(rest.codePointAt(0) as number);
      put(`\\${known}`);
      i += 1 + known.length;
    }
  }
  const nul = bytes.indexOf(0);
  const text = Buffer.from(nul === -1 ? bytes : bytes.slice(0, nul)).toString(
    "utf8",
  );
  return { text, sure: sure && !text.includes("\ufffd") };
}
