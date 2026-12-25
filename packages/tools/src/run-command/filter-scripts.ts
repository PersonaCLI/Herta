/**
 * What a script handed to `sed` or `awk` may do besides printing (ADR 0026
 * amendment 2026-12-24): run a command, or open a file the line does not name.
 *
 * Both are read to their end, and what cannot be read counts as if it did.
 * Whether a slash in brackets ends a pattern differs from one program to the
 * next: `/[/s/]/e rm x` was a substitution to our check and a command to GNU
 * sed 4.9, and `/[/"]/ { system("rm x") }` hid its command in a string that
 * was none.
 */

/** Reads a text piece by piece. */
class Reader {
  at = 0;
  constructor(readonly text: string) {}

  /** What stands here and matches, passed over; null when nothing does. */
  take(what: RegExp): string | null {
    const here = new RegExp(what.source, "y");
    here.lastIndex = this.at;
    const found = here.exec(this.text)?.[0] ?? null;
    this.at += found?.length ?? 0;
    return found;
  }

  get done(): boolean {
    return this.at >= this.text.length;
  }
}

/** A delimiter as sed's commands take any: no letter, blank, backslash or
 *  bracket, with which nobody reads one the same way. */
const DELIMITER = /[^\w\s\\[\]]/;

const escaped = (char: string): string =>
  `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;

/** A pattern up to its delimiter, which may stand in it only behind a
 *  backslash: in brackets, some end the pattern there and some do not. Every
 *  text is read in one way alone, so none takes long to fail. */
const patternTo = (delimiter: string): RegExp => {
  const d = escaped(delimiter);
  const opens = "\\[(?:\\^(?:\\]|(?!\\]))|\\]|(?![\\^\\]]))";
  const holds = `\\[:\\w+:\\]|\\[(?![:.=])|\\\\[^\\n\\]]|[^\\n\\]\\\\[${d}]`;
  const listed = `${opens}(?:${holds})*\\]`;
  return new RegExp(`(?:\\\\[^\\n]|${listed}|[^\\n\\\\[${d}])*${d}`);
};

/** A replacement up to its delimiter: brackets mean nothing there. */
const textTo = (delimiter: string): RegExp => {
  const d = escaped(delimiter);
  return new RegExp(`(?:\\\\[\\s\\S]|[^\\n\\\\${d}])*${d}`);
};

/** Whether a sed script only edits the lines that pass through it. */
export function sedOnlyEdits(script: string): boolean {
  const s = new Reader(script);
  const pattern = (): boolean => {
    const delimiter = s.take(DELIMITER);
    return delimiter !== null && s.take(patternTo(delimiter)) !== null;
  };
  const line = (): boolean =>
    s.take(/\d+(?:~\d+)?|\$|[+~]\d+/) !== null ||
    (s.take(/\\|(?=\/)/) !== null && pattern() && s.take(/[IM]*/) !== null);
  const command = (): boolean => {
    const name = s.take(/[\s\S]/) ?? "";
    if (name === "s" || name === "y") {
      const delimiter = s.text[s.at] ?? "";
      if (name === "s" ? !pattern() : s.take(DELIMITER) === null) return false;
      if (name === "y" && s.take(textTo(delimiter)) === null) return false;
      if (s.take(textTo(delimiter)) === null) return false;
      return name === "y" || s.take(/[gpiIMm\d]*/) !== null;
    }
    // The text goes to the end of the line, and on behind a backslash.
    if ("aic".includes(name))
      return s.take(/(?:[ \t]*\\\n)?(?:\\[\s\S]|[^\n\\])*\\?/) !== null;
    if ("btT".includes(name)) return s.take(/[ \t]*[\w.-]*/) !== null;
    if (name === ":") return s.take(/[ \t]*[\w.-]+/) !== null;
    if ("lLqQ".includes(name)) return s.take(/[ \t]*\d*/) !== null;
    return "=dDgGhHnNpPxzF".includes(name);
  };
  for (;;) {
    s.take(/[\s;{}]*/);
    if (s.done) return true;
    if (s.take(/#[^\n]*/) !== null) continue;
    if (/[\d$/\\]/.test(script[s.at] as string)) {
      if (!line()) return false;
      if (s.take(/[ \t]*,[ \t]*/) !== null && !line()) return false;
      s.take(/[ \t!]*/);
      if (s.take(/\{/) !== null) continue;
    }
    if (!command() || s.take(/[ \t\r]*(?=[;}#\n]|$)/) === null) return false;
  }
}

/** With none of these an awk program has nothing to run or to open. */
const AWK_MAY = /system|getline|ARG[VC]|SYMTAB|FUNCTAB|[|@>]/;
/** A name may follow a number at once: `$1system("rm x")`. */
const AWK_DOES =
  /(?:\b|\d|0[xX][\da-fA-F]+)(?:system|ARG[VC]|SYMTAB|FUNCTAB)\b|(?<!\|)\|(?!\|)|@/;
/** Words of awk's own a value follows; behind any other name `/` divides. */
const AWK_WORD = /(?:^|[^\w$])(?:print|printf|return|in|else|do|delete|exit)$/;
/** Where a value has to follow, so that `/` starts a pattern: nothing yet, a
 *  line's end, or one of these signs. */
const AWK_VALUE_NEXT = /(?:^|[\n(,{};!~&|=<>?:*%^])$/;
/** A name, a number, a subscript or a string, which `/` divides. */
const AWK_VALUE = /[\w\]"]$/;
/** Said anywhere, it counts: a string that only names it costs a card, one
 *  that was no string ran a command. */
const AWK_SYSTEM = /system(?:\s|\\\r?\n)*\(/;

/** Whether an awk program only prints what it makes of its input. */
export function awkOnlyPrints(program: string): boolean {
  if (!AWK_MAY.test(program)) return true;
  if (AWK_SYSTEM.test(program)) return false;
  const code = awkCode(program);
  return (
    code !== null &&
    !AWK_DOES.test(code) &&
    code
      // Behind these a statement goes on over the end of its line.
      .replace(/(,|&&|\|\||[?:])\s*\n/g, "$1 ")
      .split(/[;{}\n]/)
      .every((one) => {
        const holds = (word: RegExp, sign: string): boolean => {
          const at = one.search(word);
          return at !== -1 && one.includes(sign, at);
        };
        return !holds(/printf?\b/, ">") && !holds(/getline\b/, "<");
      })
  );
}

/** An awk program without what its strings, patterns and comments hold; null
 *  when nobody can tell where one of them ends. */
function awkCode(program: string): string | null {
  const s = new Reader(program);
  const code: string[] = [];
  // The end of what was read, its last blanks as one.
  let read = "";
  const add = (text: string): void => {
    code.push(text);
    let end = text.length;
    while (end > 0 && " \t\r".includes(text[end - 1] as string)) end -= 1;
    if (end > 0) read = `${read}${text.slice(0, end)}`.slice(-12);
    if (end < text.length && !read.endsWith(" ")) read += " ";
  };
  while (!s.done) {
    if (s.take(/#[^\n]*/) !== null) continue;
    const next = program[s.at];
    if (next === '"') {
      if (s.take(/"(?:\\[\s\S]|[^"\\\n])*"/) === null) return null;
      add('""');
    } else if (next === "/") {
      s.take(/\//);
      const before = read.replace(/ $/, "");
      if (AWK_VALUE_NEXT.test(before) || AWK_WORD.test(before)) {
        if (s.take(patternTo("/")) === null) return null;
        add('""');
      }
      // `i++ / 2` and `(a) / 2` divide; `x + /a/` and `if (x) /a/` do not.
      // `1. / 2` divides too, and `getline / 2`, which looks like `print
      // /a/`; what `4 /=/ 2` is depends on the version, and whether `case`
      // is a name like any other (2026-12-25).
      else if (
        !AWK_VALUE.test(before) ||
        /(?:^|[^\w$])(?:getline|case)$/.test(before) ||
        s.take(/(?==[\s\\]*\/)/) !== null
      )
        return null;
      else add("/");
    } else if (s.take(/\\\r?\n/) !== null) add(" ");
    else add(s.take(/[^"/#\\]+|\\/) as string);
  }
  return code.join("");
}
