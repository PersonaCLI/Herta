import { type Piece, SUBST } from "./read-line.js";

/**
 * How bash's builtins read their options, and which of the shell's own
 * settings leave its later lines readable (ADR 0040 amendment 2026-12-24).
 *
 * Every builtin was read by a pattern of its own, and each pattern missed a
 * spelling the builtin accepts: a value glued to its letter (`printf
 * "-vPATH"`), a letter in a cluster (`read -raPATH`), an option word that is
 * itself an expansion. Here they are read once, as bash's `internal_getopt`
 * does.
 */

/** Some of the word cannot be told before the line runs. */
export function isUnknown(w: Piece): boolean {
  return w.brace || (w.live && (/[$`]/.test(w.text) || w.text.includes(SUBST)));
}

/** The word may turn out to start with a `-`: an expansion stands first, or
 *  its braces make words nobody counted. */
export function mayBeOption(w: Piece): boolean {
  return (
    w.brace || (w.live && (/^[$`]/.test(w.text) || w.text.startsWith(SUBST)))
  );
}

export interface Option {
  readonly letter: string;
  /** Written with `-`, not with `+`. */
  readonly on: boolean;
  /** Glued to the letter or the word after it, for a letter that takes one;
   *  null when it is missing. */
  readonly value: Piece | null;
}

export interface Options {
  readonly found: readonly Option[];
  /** The words after them. */
  readonly rest: readonly Piece[];
  /** The first word after which the line does not show which options there
   *  are, or null: `$x` may be one; `-$x` may hold any, and words behind
   *  them (`trap -${x:-- "cmd" DEBUG}`); and of `read -p $x y` bash makes
   *  `-p a PATH y` when `x` holds a blank (2026-12-25). */
  readonly unsure: Piece | null;
}

/**
 * The options at the front of a builtin's words. `spec` is getopt's: letters,
 * each with a `:` behind it when it takes a value. `plus`: `+x` is one too.
 * `isNumber`: the word can only be a number, which is no option and one word.
 */
export function optionsOf(
  words: readonly Piece[],
  spec: string,
  {
    plus = false,
    isNumber = () => false,
  }: { plus?: boolean; isNumber?: (w: Piece) => boolean } = {},
): Options {
  const takesValue = (letter: string): boolean => {
    const at = spec.indexOf(letter);
    return at !== -1 && spec[at + 1] === ":";
  };
  const found: Option[] = [];
  let unsure: Piece | null = null;
  let i = 0;
  for (; i < words.length; i += 1) {
    const w = words[i] as Piece;
    if (mayBeOption(w) && !isNumber(w)) {
      unsure ??= w;
      break;
    }
    const on = w.text.startsWith("-");
    if (w.text.length < 2 || !(on || (plus && w.text.startsWith("+")))) break;
    if (w.text === "--") {
      i += 1;
      break;
    }
    for (let j = 1; j < w.text.length; j += 1) {
      const letter = w.text[j] as string;
      if (/[$`]/.test(letter) || w.text.startsWith("__SUBST", j)) {
        if (w.live) unsure ??= w;
        break;
      }
      if (letter === ":" || !takesValue(letter)) {
        found.push({ letter, on, value: null });
        continue;
      }
      const glued = w.text.slice(j + 1);
      if (glued === "") i += 1;
      const value = glued === "" ? words[i] : { ...w, text: glued, key: null };
      found.push({ letter, on, value: value ?? null });
      if (value !== undefined && isSeveral(value) && !isNumber(value))
        unsure ??= value;
      break;
    }
  }
  return { found, rest: words.slice(i), unsure };
}

/** bash may make several words of it, or none. */
export const isSeveral = (w: Piece): boolean => w.split || w.brace;

/** What `set`'s letters are called behind `-o`. */
const SET_NAMES: Readonly<Record<string, string>> = {
  a: "allexport",
  b: "notify",
  e: "errexit",
  f: "noglob",
  h: "hashall",
  k: "keyword",
  m: "monitor",
  n: "noexec",
  p: "privileged",
  r: "restricted",
  t: "onecmd",
  u: "nounset",
  v: "verbose",
  x: "xtrace",
  B: "braceexpand",
  C: "noclobber",
  E: "errtrace",
  H: "histexpand",
  P: "physical",
  T: "functrace",
};

/**
 * The settings of `set` that change neither how bash reads a line nor what a
 * name in it means. What is not here is the owner's to allow: `keyword` takes
 * `K=V` behind the program for an assignment, `histexpand` puts older lines in
 * the place of a `!`, `posix` turns aliases on.
 */
const INERT_SET: ReadonlySet<string> = new Set([
  "braceexpand",
  "emacs",
  "errexit",
  "errtrace",
  "functrace",
  "hashall",
  "ignoreeof",
  "monitor",
  "noclobber",
  "noexec",
  "noglob",
  "nolog",
  "notify",
  "nounset",
  "pipefail",
  "verbose",
  "vi",
  "xtrace",
]);
/** Those that change it by being turned OFF. */
const NEEDED_SET: ReadonlySet<string> = new Set([
  "braceexpand",
  "interactive-comments",
]);

/** `shopt`'s, on or off: patterns, exit statuses, the history nobody uses.
 *  `globstar` is none: `**` then reads through folders nobody checked. */
const INERT_SHOPT: ReadonlySet<string> = new Set([
  "checkhash",
  "checkjobs",
  "checkwinsize",
  "cmdhist",
  "execfail",
  "extglob",
  "failglob",
  "histappend",
  "huponexit",
  "inherit_errexit",
  "lastpipe",
  "lithist",
  "nullglob",
  "shift_verbose",
  "xpg_echo",
]);

/** `shopt`'s that are off until a line turns them on: turning one off again
 *  brings back what every line is read by (2026-12-25). */
const OFF_SHOPT: ReadonlySet<string> = new Set([
  "array_expand_once",
  "assoc_expand_once",
  "autocd",
  "bash_source_fullpath",
  "cdable_vars",
  "cdspell",
  "direxpand",
  "dirspell",
  "dotglob",
  "expand_aliases",
  "extdebug",
  "globstar",
  "gnu_errfmt",
  "histreedit",
  "histverify",
  "localvar_inherit",
  "localvar_unset",
  "mailwarn",
  "no_empty_cmd_completion",
  "nocaseglob",
  "nocasematch",
  "noexpand_translation",
  "progcomp_alias",
  "varredir_close",
]);

export interface ShellSettings {
  /** Settings that change how bash reads later lines, as they are called. */
  readonly changes: readonly string[];
  /** `allexport` goes on: every later assignment is an export. */
  readonly exports: boolean;
  /** `noexec` goes on: nothing after it runs. */
  readonly stops: boolean;
  /** Which settings change cannot be told before it runs. */
  readonly live: boolean;
  /** It prints every variable of the shell. */
  readonly dumps: boolean;
}

/** What `set …` changes; `args` are the words behind it. */
export function setSettings(args: readonly Piece[]): ShellSettings {
  const changes: string[] = [];
  let exports = false;
  let stops = false;
  let live = false;
  const turn = (name: string, on: boolean): void => {
    if (name === "allexport") exports ||= on;
    else if (name === "noexec") stops ||= on;
    else if (on ? !INERT_SET.has(name) : NEEDED_SET.has(name))
      changes.push(name);
  };
  for (let i = 0; i < args.length; i += 1) {
    const w = args[i] as Piece;
    if (mayBeOption(w)) {
      live = true;
      break;
    }
    const on = w.text.startsWith("-");
    if (w.text === "-" || w.text === "--" || !/^[-+]./s.test(w.text)) break;
    for (const letter of w.text.slice(1)) {
      if (letter === "$" || letter === "`") {
        live ||= w.live;
        break;
      }
      if (letter !== "o") {
        turn(SET_NAMES[letter] ?? letter, on);
        continue;
      }
      // `-o` alone lists them; the name is the next word.
      const name = args[i + 1];
      if (name === undefined || /^(?:[-+].*)?$/s.test(name.text)) continue;
      if (isUnknown(name)) live = true;
      else turn(name.text, on);
      i += 1;
    }
  }
  return { changes, exports, stops, live, dumps: args.length === 0 };
}

/** What `shopt …` changes; `args` are the words behind it. */
export function shoptSettings(args: readonly Piece[]): ShellSettings {
  const { found, rest, unsure } = optionsOf(args, "opqsu");
  const has = (letter: string): boolean =>
    found.some((o) => o.letter === letter);
  const changes: string[] = [];
  let exports = false;
  let stops = false;
  let unknown = unsure !== null;
  const inert = (name: string): boolean =>
    INERT_SHOPT.has(name) || (!has("s") && OFF_SHOPT.has(name));
  // Without `-s` or `-u` it only tells how they stand.
  if (has("s") || has("u")) {
    for (const w of rest) {
      const name = w.text;
      if (isUnknown(w)) unknown = true;
      else if (!has("o")) {
        if (!inert(name)) changes.push(name);
      } else if (name === "allexport") exports ||= has("s");
      else if (name === "noexec") stops ||= has("s");
      else if (has("s") ? !INERT_SET.has(name) : NEEDED_SET.has(name))
        changes.push(name);
    }
  } else unknown ||= rest.some(mayBeOption);
  return { changes, exports, stops, live: unknown, dumps: false };
}
