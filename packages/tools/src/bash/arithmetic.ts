import { findDisallowedEnvKey } from "../run-command/env-guard.js";
import type { Known, Vars } from "./shell-walk.js";

/**
 * Whether bash can evaluate an expression without running anything (ADR 0040
 * amendment 2026-12-24).
 *
 * bash evaluates the VALUE of a name it meets in an expression, as an
 * expression of its own, down to the last name — and an array subscript in
 * one is expanded like any word. So `echo $((n + 1))` runs a command when `n`
 * holds `a[$(cmd)]`, and `n` may come from a file (`read n < notes`) no card
 * ever showed. The same goes for `[[ $n -gt 3 ]]`, `let`, `((n++))`, a
 * subscript `${a[n]}`, a substring's offset `${x:n}`.
 *
 * An expression is SETTLED when every name it reads is certain to hold a
 * number: one the line itself gave it (`i=0`, `for i in 1 2 3`,
 * `((i = 0))`), or one bash keeps (`$?`, `RANDOM`). Everything else is for
 * the owner alone, as any command assembled when it runs.
 */
export interface Evaluated {
  readonly settled: boolean;
  /** What it assigns, with what is certain of it afterwards. */
  readonly sets: ReadonlyMap<string, Known | null>;
}

const NUMBER: Known = { kind: "number" };

/** Variables bash itself gives a number. `PPID` is none here: it is the
 *  number of this app, and `kill $((PPID))` must not read as a kill of some
 *  process of the line's own (2026-12-25). */
const BASH_NUMBERS: ReadonlySet<string> = new Set([
  "BASHPID",
  "BASH_SUBSHELL",
  "EPOCHSECONDS",
  "EUID",
  "LINENO",
  "RANDOM",
  "SECONDS",
  "SRANDOM",
  "UID",
]);

/** One of bash's own numbers. Any other value given to it (`RANDOM=$x`, once
 *  `unset`) would be taken for a number from then on. */
export function isBashNumber(name: string): boolean {
  return BASH_NUMBERS.has(name);
}

/** Names bash sets by itself, whatever the line said of them last. */
const BASH_SETS =
  /^(?:_|BASH.*|COMP_.*|COPROC|DIRSTACK|EPOCH.*|EUID|FUNCNAME|GROUPS|HISTCMD|IFS|LINENO|MAPFILE|OLDPWD|OPTARG|OPTERR|OPTIND|PIPESTATUS|PPID|PWD|RANDOM|READLINE_.*|REPLY|SECONDS|SHELLOPTS|SHLVL|SRANDOM|UID)$/;

/**
 * Whether what a line says of this variable can be taken as certain. An
 * assignment to a readonly one fails, and `((x = 5)); echo $((x))` then still
 * evaluates the old value. Making one readonly is the owner's to allow, but
 * for the names on the env allow-list (`readonly PORT=…` has no card): those
 * never count. Nor do the ones bash keeps itself.
 */
export function mayBeCertain(name: string): boolean {
  return !BASH_SETS.test(name) && findDisallowedEnvKey({ [name]: "" }) !== null;
}

const INTEGER = /^\s*[-+]?\d+\s*$/;

/** Whether evaluating the variable's value can only give a number. */
export function holdsNumber(name: string, vars: Vars): boolean {
  const known = vars.get(name);
  if (known === undefined) return BASH_NUMBERS.has(name);
  return (
    known.kind === "number" || (!known.pattern && INTEGER.test(known.text))
  );
}

type Token =
  /** Digits as written, or a value that is a number. */
  | { readonly kind: "number"; readonly text: string }
  /** `$x`: the value stands in the text itself. */
  | { readonly kind: "value"; readonly name: string }
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "op"; readonly op: string };

/** `${#x}`, `${#a[@]}`, `$?`, `$#`, `$!`, `$$`, a number a substitution
 *  prints. */
const A_NUMBER =
  /^(?:__SUBST_NUM__|\$\{#(?:[A-Za-z_]\w*(?:\[(?:[@*]|\d+)\])?|[@*])?\}|\$[?#!$])/;
const A_VALUE = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/;
const A_NAME = /^[A-Za-z_]\w*/;
/** `12`, `0x1f`, `10#`, `2#101`. One bash cannot read is an error. */
const DIGITS = /^\d[\w@#]*/;
const OPERATOR =
  /^(?:<<=|>>=|\*\*|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[-+*/%&^|]=|[-+*/%<>=!&|^~?:(),])/;

/** What each says, in the order they are looked for. */
const PARTS: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => Token]> = [
  [A_NUMBER, (m) => ({ kind: "number", text: m[0] })],
  [A_VALUE, (m) => ({ kind: "value", name: (m[1] ?? m[2]) as string })],
  [A_NAME, (m) => ({ kind: "name", name: m[0] })],
  [DIGITS, (m) => ({ kind: "number", text: m[0] })],
  [OPERATOR, (m) => ({ kind: "op", op: m[0] })],
];

/** An expression's parts, or null when some of it is none of these: a
 *  subscript, a quote, an expansion nobody can tell the value of. */
function tokensOf(expr: string): Token[] | null {
  // bash takes the double quotes in an expression away.
  let rest = expr.replaceAll('"', "");
  const out: Token[] = [];
  /** The last one, while no blank came after it. */
  let glued: Token | null = null;
  while (rest !== "") {
    const blank = /^\s+/.exec(rest);
    if (blank !== null) {
      rest = rest.slice(blank[0].length);
      glued = null;
      continue;
    }
    const next = tokenAt(rest);
    if (next === null) return null;
    const { token, length } = next;
    // `a$x` is one name, and which one its value decides.
    if (
      glued !== null &&
      glued.kind !== "op" &&
      token.kind !== "op" &&
      (glued.kind === "name" || token.kind === "name")
    )
      return null;
    out.push(token);
    glued = token;
    rest = rest.slice(length);
  }
  return out;
}

/** The part a text starts with. */
function tokenAt(text: string): { token: Token; length: number } | null {
  for (const [pattern, read] of PARTS) {
    const m = pattern.exec(text);
    if (m !== null) return { token: read(m), length: m[0].length };
  }
  return null;
}

const COMPOUND = /^(?:<<|>>|[-+*/%&^|])=$/;

/**
 * One expression, evaluated once: the text of `((…))`, `$((…))`, a `let`
 * operand, a subscript. A `for ((…))` holds three (`loopParts`).
 *
 * `sure`: bash gets to it whatever happens. It does not behind an operand of
 * `let` that fails (`let x=1/0 i=1`), in `[[ 5 -eq 6 && i=1 -eq 1 ]]`, in
 * `${x:+$((i=1))}`, nor in the subscript of a table: what the variable held
 * before is then still in it (2026-12-25).
 */
export function evaluate(expr: string, vars: Vars, sure = false): Evaluated {
  const tokens = tokensOf(expr);
  if (tokens === null) {
    return {
      settled: false,
      sets: new Map(assignedIn(expr).map((name) => [name, null])),
    };
  }
  const op = (i: number): string | null => {
    const t = tokens[i];
    return t?.kind === "op" ? t.op : null;
  };
  let settled = true;
  const now = new Map(vars);
  const sets = new Map<string, Known | null>();
  /** Everything so far gave a variable a plain number: it cannot fail, and an
   *  expression that fails (`1/0`) leaves what comes after it undone. */
  let firm = !tokens.some(
    (t) => t.kind === "op" && ["?", "&&", "||"].includes(t.op),
  );
  for (let i = 0; i < tokens.length; ) {
    const from = i;
    const assigned: string[] = [];
    for (; i < tokens.length && op(i) !== ","; i += 1) {
      const t = tokens[i] as Token;
      if (t.kind === "value" && !holdsNumber(t.name, now)) settled = false;
      if (t.kind !== "name") continue;
      const next = op(i + 1);
      const plain = next === "=";
      if (!plain && !holdsNumber(t.name, now)) settled = false;
      const steps = [op(i - 1), next].some((o) => o === "++" || o === "--");
      if (plain || steps || (next !== null && COMPOUND.test(next)))
        assigned.push(t.name);
    }
    const value = tokens[from + 2];
    firm &&=
      i - from === 3 &&
      tokens[from]?.kind === "name" &&
      op(from + 1) === "=" &&
      value?.kind === "number" &&
      /^(?:0|[1-9]\d*)$/.test(value.text);
    for (const name of assigned) {
      // A name that was a number stays one, whether the assignment fails or
      // not; one that was not becomes one only when it cannot fail.
      const certain =
        mayBeCertain(name) &&
        ((now.has(name) && holdsNumber(name, now)) || firm);
      if (certain) now.set(name, NUMBER);
      else now.delete(name);
      const lasts = sure || (vars.has(name) && holdsNumber(name, vars));
      sets.set(name, certain && lasts ? NUMBER : null);
    }
    i += 1;
  }
  if (!settled) for (const name of sets.keys()) sets.set(name, null);
  return { settled, sets };
}

/** `init`, `test` and `step` of a `for ((…))`. */
export function loopParts(expr: string): readonly [string, string, string] {
  const [init = "", test = "", ...step] = expr.split(";");
  return [init, test, step.join(";")];
}

/** Whether a word can only be a number: `$?`, `$i` for a certain `i`, a
 *  count, digits — a sign in front, several glued together. Outside quotes
 *  it is then one word (or none), and no option. */
export function provesNumber(text: string, vars: Vars): boolean {
  const tokens = tokensOf(text.replace(/^[-+](?=.)/, ""));
  return (
    tokens !== null &&
    tokens.length > 0 &&
    !/\s/.test(text) &&
    tokens.every(
      (t) =>
        t.kind === "number" ||
        (t.kind === "value" && holdsNumber(t.name, vars)),
    )
  );
}

/** An assignment inside an expression: a name, an optional subscript, and `=`
 *  or a compound `op=` that is not a comparison (`==`, `!=`, `<=`, `>=`). A
 *  `$` or a name character before it is a reference or part of another
 *  word. */
const ASSIGN =
  /(?:^|[^A-Za-z0-9_$.])([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\])?\s*(?:<<|>>|[-+*/%&^|])?=(?!=)/g;
/** An increment or decrement: `++NAME`, `NAME--`. */
const STEP =
  /(?:\+\+|--)\s*([A-Za-z_][A-Za-z0-9_]*)|([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+\+|--)/g;

/** The names an expression assigns, as far as its text shows. */
export function assignedIn(expr: string): string[] {
  const out: string[] = [];
  for (const m of expr.matchAll(ASSIGN)) out.push(m[1] as string);
  for (const m of expr.matchAll(STEP)) out.push((m[1] ?? m[2]) as string);
  return out;
}
