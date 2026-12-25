import { expandBraces } from "../bash/braces.js";
import { isCredentialPath } from "../credential-denylist.js";
import { type WildcardPart, wildcardMatches } from "../path-safety.js";

/**
 * What the options of the programs that run with no card do (ADR 0045
 * amendment 2026-12-24).
 *
 * The allow tier stands on lists of options, and those lists were compared
 * with whole words. A program takes one option in many spellings — in a bundle
 * (`git grep -nO./x.sh`), its value glued on (`cp -t../other`), shortened to
 * what is still the start of one name (`grep --recurs`, `sort --out x`) — and
 * each of those ran, wrote or read with no card. Here they are read the way
 * the programs read them. Two ways, for two kinds of program:
 *
 *   - `hatchOf`: a reader (`git log`, `sort`) has hundreds of options and a few
 *     that run a program or write a file. Those few are named, and a word that
 *     could be one of them is taken for it.
 *   - `unaccountedOption`: any option of a test runner or a builder may load a
 *     file or start a program. The harmless ones are named, and every other
 *     asks.
 */

// ───────────────────────── reading an option word ─────────────────────────

const nameOf = (word: string): string => word.split("=", 1)[0] as string;

/** Whether a word is the long option `name`: in full, with a value, or
 *  shortened — GNU's getopt and git both take the start of a name for it. */
export function isLong(word: string, name: string): boolean {
  const given = nameOf(word);
  return given.length > 2 && name.startsWith(given);
}

/** The letters of a short-option word, up to the one that takes the rest of
 *  the word, or the next one, as its value. */
export function lettersOf(word: string, valued = ""): string[] {
  if (!/^-[^-]/.test(word)) return [];
  const letters: string[] = [];
  for (const letter of word.slice(1)) {
    letters.push(letter);
    if (valued.includes(letter)) break;
  }
  return letters;
}

/** The value glued to `letter` in a short-option word; null when nothing
 *  stands behind it, or the word does not hold that option. */
export function gluedValue(
  word: string,
  letter: string,
  valued = letter,
): string | null {
  const letters = lettersOf(word, valued);
  if (letters.at(-1) !== letter) return null;
  const value = word.slice(1 + letters.length);
  return value === "" ? null : value;
}

/** Where a program's options end: at the first `--` no option in front of it
 *  may have taken for its value, as `grep --exclude -- -e x f` does
 *  (2026-12-25). Without one, behind the last word. */
export function optionsEnd(args: readonly string[]): number {
  const at = args.findIndex(
    (a, i) => a === "--" && !/^-./.test(args[i - 1] ?? ""),
  );
  return at === -1 ? args.length : at;
}

interface OptionNames {
  readonly long?: string;
  readonly letter?: string;
  /** Every letter of the program that takes a value. */
  readonly valued?: string;
}

/** Every value given to one option: `--to=x`, `--to x`, `-tx`, `-t x`,
 *  `-vtx`. */
export function valuesOf(
  args: readonly string[],
  { long, letter, valued = letter }: OptionNames,
): string[] {
  const out: string[] = [];
  for (const [i, a] of args.entries()) {
    let glued: string | null;
    if (a.startsWith("--")) {
      if (long === undefined || !isLong(a, long)) continue;
      glued = a.includes("=") ? a.slice(a.indexOf("=") + 1) : null;
    } else {
      if (letter === undefined || lettersOf(a, valued).at(-1) !== letter)
        continue;
      glued = gluedValue(a, letter, valued);
    }
    const value = glued ?? args[i + 1];
    if (value !== undefined) out.push(value);
  }
  return out;
}

/**
 * The operands among a program's words, as GNU's getopt sorts them out:
 * wherever they stand, a lone `-` among them, everything behind `--`. An
 * option nobody knows to take a value leaves that value among the operands.
 */
export function operandsOf(
  args: readonly string[],
  valued = "",
  valuedLong: readonly string[] = [],
): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (a === "--") return [...out, ...args.slice(i + 1)];
    if (a === "-" || !a.startsWith("-")) {
      out.push(a);
      continue;
    }
    const letters = lettersOf(a, valued);
    const waits = a.startsWith("--")
      ? !a.includes("=") && valuedLong.some((n) => isLong(a, n))
      : valued.includes(letters.at(-1) ?? "-") &&
        a.length === letters.length + 1;
    if (waits) i += 1;
  }
  return out;
}

interface Saves {
  readonly valued: string;
  readonly short: string;
  readonly long: readonly string[];
  readonly spelled?: (word: string) => string;
}

/** npm takes a long name behind any number of dashes. */
const twoDashes = (word: string): string =>
  word.replace(/^-+(?=[^-]{2})/, "--");
/** So does Go, which bundles nothing: `-o` is a name too. */
const goSpelled = (word: string): string => word.replace(/^-+(?=[^-])/, "--");

/** The options by which a program that fetches, or runs the tests, says what
 *  it writes. */
const SAVES: ReadonlyMap<string, Saves> = new Map<string, Saves>([
  [
    "curl",
    {
      valued: "AbcCdDeEFhHKmoPQrtTuUwxXyYz",
      short: "ocD",
      long: [
        "--output",
        "--output-dir",
        "--cookie-jar",
        "--dump-header",
        "--trace",
        "--trace-ascii",
        "--stderr",
        "--etag-save",
        "--hsts",
        "--alt-svc",
        "--libcurl",
      ],
    },
  ],
  [
    "wget",
    {
      valued: "aABDeiIlOoPQRtTUwX",
      short: "OoaP",
      long: [
        "--output-document",
        "--output-file",
        "--append-output",
        "--directory-prefix",
        "--save-cookies",
        "--hsts-file",
        "--rejected-log",
        "--warc-file",
      ],
    },
  ],
  [
    "go",
    {
      valued: "",
      short: "",
      long: [
        "--coverprofile",
        "--cpuprofile",
        "--memprofile",
        "--blockprofile",
        "--mutexprofile",
        "--trace",
        "--outputdir",
      ],
      spelled: goSpelled,
    },
  ],
  [
    "pytest",
    {
      valued: "",
      short: "",
      long: [
        "--junitxml",
        "--junit-xml",
        "--html",
        "--cov-report",
        "--report-log",
        "--log-file",
        "--json-report-file",
      ],
    },
  ],
]);

/** The files and folders `curl` and `wget` are told to write to, and a run
 *  of the tests its reports (2026-12-25). */
export function savesTo(name: string, args: readonly string[]): string[] {
  const saves = SAVES.get(name);
  if (saves === undefined) return [];
  const { valued, short, long, spelled } = saves;
  const given = spelled === undefined ? args : args.map(spelled);
  return [
    ...[...short].flatMap((letter) => valuesOf(given, { letter, valued })),
    ...long.flatMap((option) =>
      valuesOf(given, { long: option }).map((value) =>
        // `--cov-report=html:site`: the kind stands in front of the place.
        option === "--cov-report" ? value.replace(/^[a-z-]*:/, "") : value,
      ),
    ),
  ];
}

// ───────────────────────── options that do more than read ─────────────────────────

interface Hatches {
  /** The letters of such options. */
  readonly short?: string;
  /** Every letter that takes a value. */
  readonly valued?: string;
  /** Their long names. */
  readonly long?: readonly string[];
  /** Real options that are also the start of one of those names. */
  readonly real?: readonly string[];
  /** The program takes long names in full only. */
  readonly exact?: true;
  /** How a word of it is spelled in this table. */
  readonly spelled?: (word: string) => string;
  /** Some option of it starts another program. */
  readonly launches?: true;
}

/** Node reads an underscore in an option's name as a dash. */
const dashed = (word: string): string => {
  const name = nameOf(word);
  return word.startsWith("--")
    ? name.replaceAll("_", "-") + word.slice(name.length)
    : word;
};

const CHECKSUM: Hatches = { short: "c", long: ["--check"] };

/**
 * Options that turn a program of the allow tier into a launcher of any other,
 * a writer of files, or a reader of paths the line does not show.
 *
 * Every entry is a knob the harness's mental model of that program did not
 * account for: "git grep searches the tracked set" is true of its READS and
 * silent about the pager it spawns; "npm test runs the workspace's tests" was
 * never enforced by anything.
 */
const HATCHES: ReadonlyMap<string, Hatches> = new Map<string, Hatches>([
  [
    "git",
    {
      launches: true,
      long: [
        "--open-files-in-pager", // git grep: runs a command on the matches
        "--output", // git diff/log/show: writes an arbitrary file
        "--output-indicator-new",
        "--contents", // git blame: reads an arbitrary file
        "--upload-pack",
        "--receive-pack",
        "--exec-path",
        // The external-diff / textconv family: each runs a command named by
        // repo config, so a line that first appends to `.git/config` and then
        // reads with one of these is arbitrary execution (red team round 3).
        "--ext-diff",
        "--textconv",
        "--no-textconv",
        // git cat-file: runs the smudge filter repo config names for the path.
        "--filters",
      ],
      real: ["--text", "--no-text", "--filter"],
    },
  ],
  // ADR 0064 L1 readers with a writing or list-reading knob.
  [
    "file",
    {
      short: "Cmf",
      valued: "eFmfP",
      long: ["--compile", "--magic-file", "--files-from"],
    },
  ],
  ["xxd", {}], // see `ownHatch`
  ["md5sum", CHECKSUM],
  ["sha1sum", CHECKSUM],
  ["sha256sum", CHECKSUM],
  ["rg", { launches: true, long: ["--pre", "--hostname-bin"], exact: true }],
  ["grep", { long: ["--devices"] }],
  [
    "npm",
    {
      launches: true,
      short: "C",
      long: [
        "--prefix",
        "--script-shell",
        "--node-options",
        "--userconfig",
        "--globalconfig",
      ],
      real: ["--global"],
      spelled: twoDashes,
    },
  ],
  [
    "pnpm",
    {
      launches: true,
      short: "C",
      long: ["--prefix", "--dir", "--script-shell", "--use-node-version"],
    },
  ],
  ["yarn", { launches: true, long: ["--cwd", "--use-yarnrc"], exact: true }],
  [
    "cargo",
    {
      launches: true,
      short: "CZ",
      valued: "pjFCZ",
      long: ["--config", "--manifest-path", "--target-dir"],
      exact: true,
    },
  ],
  [
    "go",
    {
      launches: true,
      long: ["--exec", "--toolexec", "--overlay", "--o"],
      exact: true,
      spelled: goSpelled,
    },
  ],
  [
    "node",
    {
      launches: true,
      long: [
        "--test-reporter",
        "--env-file",
        "--env-file-if-exists",
        "--conditions",
        "--watch-path",
      ],
      exact: true,
      spelled: dashed,
    },
  ],
  [
    "pytest",
    {
      launches: true,
      short: "pc",
      valued: "kmrnWpco",
      long: ["--pyargs", "--rootdir", "--basetemp"],
      exact: true,
    },
  ],
  // Text filters that can be pointed at a file list or an output path.
  [
    "sort",
    {
      launches: true,
      short: "o",
      valued: "kStTo",
      long: ["--files0-from", "--output", "--compress-program"],
    },
  ],
  ["wc", { long: ["--files0-from"] }],
  ["du", { long: ["--files0-from"] }],
  // `-D` writes every socket to a file, `-K` closes them.
  [
    "ss",
    { short: "DKF", valued: "DFfAN", long: ["--diag", "--kill", "--filter"] },
  ],
]);

const ALIASES: ReadonlyMap<string, string> = new Map([
  ["nodejs", "node"],
  ["ripgrep", "rg"],
]);
const programOf = (name: string): string => ALIASES.get(name) ?? name;

/** Whether a program is trusted by such a list. */
export function hasHatches(name: string): boolean {
  return HATCHES.has(programOf(name));
}

/** Whether a word nobody can tell may make this program start another. */
export function launchesByOption(name: string): boolean {
  return HATCHES.get(programOf(name))?.launches === true;
}

/** The option of a command that does more than its program is trusted for, as
 *  the card names it; null when there is none. `sub` is git's subcommand. */
export function hatchOf(
  name: string,
  args: readonly string[],
  sub: string | null = null,
): string | null {
  const program = programOf(name);
  const own = ownHatch(program, args, sub);
  const table = HATCHES.get(program);
  if (own !== null || table === undefined) return own;
  for (const word of args) {
    const given = nameOf(table.spelled?.(word) ?? word);
    const long =
      given.startsWith("--") && !table.real?.includes(given)
        ? table.long?.find((n) =>
            table.exact ? n === given : isLong(given, n),
          )
        : undefined;
    if (long !== undefined)
      return long === given
        ? nameOf(word)
        : `${nameOf(word)} (short for ${long})`;
    const letter = lettersOf(word, table.valued).find((l) =>
      table.short?.includes(l),
    );
    if (letter !== undefined) return `-${letter}`;
  }
  return null;
}

/** The hatches that are not one option in every form of the program. */
function ownHatch(
  program: string,
  args: readonly string[],
  sub: string | null,
): string | null {
  const found = (is: (word: string) => boolean): string | null => {
    const word = args.find(is);
    return word === undefined ? null : nameOf(word);
  };
  switch (program) {
    case "git": {
      // `git grep -O` runs a pager, in a bundle too: `-nO./x.sh`. Behind any
      // other subcommand it stands at the front of its word.
      const pager = args.some((a) =>
        sub === "grep"
          ? lettersOf(a, "ABCefmO").includes("O")
          : a.startsWith("-O"),
      );
      if (pager) return "-O";
      // To a git older than its `--filter`, this is short for `--filters`.
      return sub === "cat-file" && args.includes("--filter")
        ? "--filter"
        : null;
    }
    case "npm":
      // Nothing turns the hooks of a run on again but this.
      return found((a) => /^-+(?:no-ignore-scripts|ignore-scripts=f)/.test(a));
    case "pnpm":
      // Any setting of it, by name.
      return found((a) => a.startsWith("--config."));
    case "xxd":
      // It looks at one letter: `-r`, `-rp` and `-revert` are one option.
      return found((a) => /^--?r/.test(a));
    case "find":
      return found((a) => a === "-files0-from");
    case "date":
      return dateHatch(args);
    default:
      return null;
  }
}

/** `date -f` prints the lines of a file as dates it cannot read; `-s` and a
 *  bare stamp set the clock. BSD's `-j` keeps the clock, and its `-f` names no
 *  file. */
function dateHatch(args: readonly string[]): string | null {
  if (args.some((a) => lettersOf(a, "vfrd").includes("j"))) return null;
  const word = args.find(
    (a) =>
      isLong(a, "--file") ||
      isLong(a, "--set") ||
      lettersOf(a, "dfrsI").some((l) => l === "f" || l === "s"),
  );
  if (word !== undefined) return nameOf(word);
  const stamp = operandsOf(args, "dfrsv", ["--date", "--reference"]).find((a) =>
    /^\d/.test(a),
  );
  return stamp ?? null;
}

// ───────────────────────── reads that go further than their words ─────────────────────────

/** Files whose names end so are source or prose, and no secret's. */
const SOURCE_NAME =
  /\.(?:[cm]?[jt]sx?|json[c5]?|mdx?|rst|[sp]?css|sass|less|html?|vue|svelte|astro|pyi?|rs|go|java|kts?|scala|groovy|gradle|[ch]|cc|cpp|cxx|hh|hpp|mm|swift|rb|php|cs|fs|ex|exs|erl|hs|mli?|clj|dart|lua|p[lm]|r|jl|sql|graphql|gql|proto|sh|bash|zsh|ps1|psm1|bat|cmd|ya?ml|toml|xml|svg|csv|tsv|lock|snap|cmake|tf)$/i;

/** A `-g` glob takes what it matches out from under rg's rule to leave hidden
 *  and ignored files alone: `rg -g '.env*' KEY` read them. One that can only
 *  match source does no harm. */
function matchesOnlySource(glob: string): boolean {
  if (glob.startsWith("!")) return true;
  const isSource = (word: string): boolean => {
    const last = word.split("/").pop() ?? "";
    const named = last !== "" && !/[*?[]/.test(last);
    return !isCredentialPath(word) && (named || SOURCE_NAME.test(last));
  };
  return expandBraces(glob)?.every(isSource) ?? false;
}

const GREP_VALUED = "ABCDdefm";
const RG_VALUED = "ABCEMTdefgjmrt";
const DIFF_VALUED = "CDFILSUWXx";
/** The letters that take a value, of the readers that open a file one names. */
const VALUED: ReadonlyMap<string, string> = new Map([
  ["diff", DIFF_VALUED],
  ["du", "BXdt"],
  ["grep", GREP_VALUED],
  ["hexdump", "efns"],
  ["rg", RG_VALUED],
  ["sort", "STkot"],
]);

/** What is glued to an option word, as the program cuts it: `-f/etc/passwd`,
 *  in a bundle too (`-nf/etc/passwd`), and the text behind a `=`. Null when
 *  nothing is. */
export function gluedTo(name: string, word: string): string | null {
  const long = word.startsWith("--");
  const valued = long ? undefined : VALUED.get(programOf(name));
  let at = word.indexOf("=") + 1;
  if (valued !== undefined) at = 1 + lettersOf(word, valued).length;
  // With the letters unknown, the first one is taken to have the rest.
  else if (at === 0) at = long ? word.length : 2;
  const value = word.slice(at);
  return value === "" ? null : value;
}

/** Options whose value is a pattern or a text, and no file the program opens. */
const PATTERNS: ReadonlyMap<
  string,
  { readonly letters: string; readonly long: readonly string[] }
> = new Map([
  [
    "diff",
    {
      letters: "FILSx",
      long: [
        "--exclude",
        "--ignore-matching-lines",
        "--label",
        "--show-function-line",
        "--starting-file",
      ],
    },
  ],
  ["du", { letters: "", long: ["--exclude"] }],
  [
    "grep",
    {
      letters: "e",
      long: ["--exclude", "--exclude-dir", "--include", "--regexp"],
    },
  ],
  ["ls", { letters: "", long: ["--hide", "--ignore"] }],
  ["rg", { letters: "eg", long: ["--glob", "--iglob", "--regexp"] }],
]);
/** Tests of `find` that compare a name with the word behind them. */
const FIND_PATTERN = /^-i?(?:lname|name|path|regex|wholename)$/;
/** Long options of `grep` and `rg` with no value: the next word is not one. */
const VALUELESS =
  /^--(?:basic-regexp|count|count-matches|extended-regexp|files-with(?:out-match|-matches)|fixed-strings|heading|ignore-case|invert-match|line-number|line-regexp|no-(?:filename|heading|ignore-case|line-number|messages)|null|only-matching|perl-regexp|quiet|recursive|silent|smart-case|text|with-filename|word-regexp)$/;

/** `grep` and `rg` take their first operand for the pattern, unless an option
 *  gave one or, in rg, asks for the files alone. */
function searchesFor(program: string, args: readonly string[]): boolean {
  if (program !== "grep" && program !== "rg") return false;
  const valued = VALUED.get(program);
  return !args
    .slice(0, optionsEnd(args))
    .some(
      (a) =>
        isLong(a, "--regexp") ||
        isLong(a, "--file") ||
        (program === "rg" && a === "--files") ||
        /[ef]/.test(lettersOf(a, valued).at(-1) ?? ""),
    );
}

/**
 * The words of a reader that may name a file it opens, and what is glued to its
 * options. Not the patterns among them: `grep --exclude-dir=.git` and `find
 * -path ./.git -prune` leave the folder out, and were refused for reading it
 * (2026-12-24). A word that nothing here knows stays in, and one that the
 * shell `expands`: of `grep linked/*` only the first name is the pattern.
 */
export function mayOpen(
  name: string,
  args: readonly string[],
  expands: (word: string) => boolean,
): string[] {
  const program = programOf(name);
  const { letters = "", long = [] } = PATTERNS.get(program) ?? {};
  const out: string[] = [];
  let pattern = searchesFor(program, args);
  const operand = (word: string): void => {
    if (!pattern || expands(word)) out.push(word);
    pattern = false;
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (a === "--") {
      const first = pattern;
      args.slice(i + 1).forEach(operand);
      if (i === optionsEnd(args)) break;
      // It may be the value of the option in front, and what follows options.
      pattern = first;
      continue;
    }
    if (!/^-./.test(a)) {
      operand(a);
      continue;
    }
    const given = lettersOf(a, VALUED.get(program)).at(-1) ?? "";
    const takesPattern =
      program === "find"
        ? FIND_PATTERN.test(a)
        : a.startsWith("--")
          ? long.some((n) => isLong(a, n))
          : given !== "" && letters.includes(given);
    const glued = program === "find" ? null : gluedTo(program, a);
    if (glued !== null) {
      if (!takesPattern) out.push(glued);
      continue;
    }
    // The next word is its value, and no operand: `grep -A 3 x f`.
    if (!takesPattern && !(given && VALUED.get(program)?.includes(given))) {
      // Or the next word may be, and the pattern the one behind it.
      if (a.startsWith("--") && !VALUELESS.test(a)) pattern = false;
      continue;
    }
    i += 1;
    const value = args[i];
    if (value !== undefined && (!takesPattern || expands(value)))
      out.push(value);
  }
  return out;
}

/** What `diff` is told to compare. No paths where it only names the files that
 *  differ (`-q`). */
export function comparedByDiff(args: readonly string[]): {
  readonly paths: string[];
  /** The folders below as well. */
  readonly below: boolean;
  /** A file only one folder has counts as an empty one in the other. */
  readonly absentToo: boolean;
  readonly leftOut: (name: string) => boolean;
} {
  const said = (letters: string, ...long: string[]): boolean =>
    args.some(
      (a) =>
        long.some((name) => isLong(a, name)) ||
        lettersOf(a, DIFF_VALUED).some((l) => letters.includes(l)),
    );
  const given = (long: string, letter?: string): string[] =>
    valuesOf(args, { long, letter, valued: DIFF_VALUED });
  // A pattern that is more than `*` and `?` leaves nothing out here: what is
  // taken for left out is never looked at.
  const except = given("--exclude", "x")
    .filter((p) => !/[\\[]/.test(p))
    .map((p) =>
      p
        .split("")
        .map(
          (ch): WildcardPart =>
            ch === "*" ? ch : (c) => ch === "?" || c === ch,
        ),
    );
  return {
    paths: said("q", "--brief")
      ? []
      : [
          ...new Set([
            ...operandsOf(args, DIFF_VALUED),
            ...given("--from-file"),
            ...given("--to-file"),
          ]),
        ],
    below: said("r", "--recursive"),
    absentToo: said("NP", "--new-file", "--unidirectional-new-file"),
    leftOut: (name) => except.some((parts) => wildcardMatches(parts, name)),
  };
}

/** Whether a search reads files its words do not name, past the rules that
 *  keep credentials out: a walk of the tree, or rg without its ignore rules. */
export function readsUnnamedFiles(
  name: string,
  args: readonly string[],
): boolean {
  switch (programOf(name)) {
    case "grep":
      return (
        args.some(
          (a) =>
            isLong(a, "--recursive") ||
            isLong(a, "--dereference-recursive") ||
            lettersOf(a, GREP_VALUED).some((l) => l === "r" || l === "R"),
        ) ||
        // `-d recurse`, whose word may be shortened as well.
        valuesOf(args, {
          long: "--directories",
          letter: "d",
          valued: GREP_VALUED,
        }).some((v) => v !== "" && "recurse".startsWith(v))
      );

    case "rg": {
      const given = (long: string, letter?: string): string[] =>
        valuesOf(args, { long, letter, valued: RG_VALUED });
      return (
        args.some(
          (a) =>
            /^--(?:hidden|unrestricted|binary|follow|no-ignore|type-add)/.test(
              a,
            ) ||
            // `-L` follows links out of the workspace, `-.` is `--hidden`.
            lettersOf(a, RG_VALUED).some((l) => "uL.".includes(l)),
        ) ||
        given("--type", "t").includes("all") ||
        ![...given("--glob", "g"), ...given("--iglob")].every(matchesOnlySource)
      );
    }
    default:
      return false;
  }
}

/** `ls -R` and `du` walk a tree, and with `-L` they follow every link in it,
 *  out of the workspace too, as `find -L` does. Windows' `where /R` always
 *  does. */
export function walksThroughLinks(
  name: string,
  args: readonly string[],
): boolean {
  if (name === "where") return args.some((a) => /^\/{1,2}R$/i.test(a));
  const has = (letter: string, long: string): boolean =>
    args.some((a) => isLong(a, long) || lettersOf(a).includes(letter));
  return (
    (name === "du" || (name === "ls" && has("R", "--recursive"))) &&
    has("L", "--dereference")
  );
}

/** ps's options that take the next word: behind a dash, and without one. */
const PS_VALUED = "CGgOopqstuU";
const PS_VALUED_BARE = "OopqtUk";
const PS_VALUED_LONG: ReadonlySet<string> = new Set([
  "--cols",
  "--columns",
  "--format",
  "--Group",
  "--group",
  "--lines",
  "--pid",
  "--ppid",
  "--quick-pid",
  "--rows",
  "--sid",
  "--sort",
  "--tty",
  "--User",
  "--user",
  "--width",
]);

/** `ps e`, and `ps -E` on a Mac, print the environment of every process, with
 *  the keys that were handed to it. */
export function printsEnvironments(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (a.startsWith("--")) {
      if (PS_VALUED_LONG.has(a)) i += 1;
      continue;
    }
    const dash = a.startsWith("-");
    const valued = dash ? PS_VALUED : PS_VALUED_BARE;
    const word = dash ? a : `-${a}`;
    const letters = lettersOf(word, valued);
    if (letters.includes(dash ? "E" : "e")) return true;
    const last = letters.at(-1);
    if (last !== undefined && valued.includes(last))
      if (letters.length === word.length - 1) i += 1;
  }
  return false;
}

/** Whether a word may be several, one for each file it matches. */
export const isPattern = (word: string): boolean => /[*?[]/.test(word);

/** `xxd`'s options that take the next word, as it spells them. */
const XXD_VALUED =
  /^--?(?:c(?:ols)?|g(?:roup)?|l(?:en)?|n(?:ame)?|o(?:ffset)?|s(?:kip|eek)?|R)$/;

/** The file `uniq` or `xxd` writes to when it has a second operand; null when
 *  it prints. `uniq a*` writes one where two files match (2026-12-25). */
export function outputOperand(
  name: string,
  args: readonly string[],
): string | null {
  let operands: readonly string[] = [];
  if (name === "uniq") {
    operands = operandsOf(args, "fsw", [
      "--check-chars",
      "--skip-chars",
      "--skip-fields",
    ]);
  } else if (name === "xxd") {
    // Its options stand in front.
    let i = 0;
    while (/^-./.test(args[i] ?? "")) {
      if (args[i] === "--") {
        i += 1;
        break;
      }
      i += XXD_VALUED.test(args[i] as string) ? 2 : 1;
    }
    operands = args.slice(i);
  }
  const [read = "", out = isPattern(read) ? read : "-"] = operands;
  return out === "-" ? null : out;
}

/** A path that is absolute, in a home, or climbs: `main..next` does not.
 *  `~name` is somebody's home, `~-` the folder the shell was in before. */
export function mayLeave(path: string): boolean {
  return (
    /^(?:~|[A-Za-z]:|[\\/])/.test(path) || path.split(/[\\/]/).includes("..")
  );
}

const GIT_DIFF_VALUED_LONG = [
  "--anchored",
  "--color-moved-ws",
  "--diff-algorithm",
  "--diff-filter",
  "--dst-prefix",
  "--find-object",
  "--ignore-matching-lines",
  "--inter-hunk-context",
  "--line-prefix",
  "--max-depth",
  "--output-indicator-context",
  "--output-indicator-old",
  "--rotate-to",
  "--skip-to",
  "--src-prefix",
  "--stat-count",
  "--stat-graph-width",
  "--stat-name-width",
  "--stat-width",
  "--word-diff-regex",
  "--ws-error-highlight",
];

/** The files a reading git command opens by their path, whatever the
 *  repository holds. `git diff a b` compares two files wherever one of them
 *  lies outside it, `--no-index` or not. */
export function gitOpens(sub: string, args: readonly string[]): string[] {
  switch (sub) {
    case "diff":
      return operandsOf(args, "GIlOS", GIT_DIFF_VALUED_LONG);
    case "blame":
      return [
        ...valuesOf(args, { long: "--ignore-revs-file" }),
        ...valuesOf(args, { letter: "S", valued: "CLMS" }),
      ];
    case "grep":
      return valuesOf(args, { letter: "f", valued: "ABCefm" });
    default:
      return [];
  }
}

// ───────────────────────── options that are accounted for ─────────────────────────

interface Known {
  /** Letters, read one by one. */
  readonly short: string;
  /** Those of them that take a value. */
  readonly valued?: string;
  readonly long: ReadonlySet<string>;
  /** What a value must look like, for the options where it matters. */
  readonly values?: Readonly<Record<string, RegExp>>;
  /** Options that only write a report beside the run. */
  readonly reports?: ReadonlySet<string>;
  readonly spelled?: (word: string) => string;
}

const names = (text: string): ReadonlySet<string> =>
  new Set(text.split(/\s+/).filter((n) => n !== ""));

/** npm's own, before a `--`: what it prints, and whose script it runs. A
 *  letter is a shorthand of its own, and only `C` leads elsewhere. */
const NPM: Known = {
  short: "abcdefghijklmnopqrstuvwxyzHS",
  long: names(`--silent --quiet --verbose --loglevel --if-present --color
    --no-color --progress --no-progress --offline --prefer-offline --no-audit
    --no-fund --no-update-notifier --foreground-scripts --ignore-scripts
    --workspace --workspaces --ws --include-workspace-root --iwr --depth --all
    --json --long --parseable --unicode --link --omit --include --production
    --prod --dev --only --package-lock-only --filter`),
  spelled: (word) => (/^-[a-zHS]{1,3}$/.test(word) ? word : twoDashes(word)),
};

const PYTEST: Known = {
  short: "qvxslhVkmrnW",
  valued: "kmrnW",
  long: names(`--verbose --quiet --exitfirst --maxfail --showlocals
    --no-showlocals --tb --durations --durations-min --no-header --no-summary
    --color --code-highlight --capture --show-capture --collect-only --co
    --last-failed --lf --failed-first --ff --new-first --nf --stepwise --sw
    --stepwise-skip --sw-skip --last-failed-no-failures --lfnf --deselect
    --ignore --ignore-glob --keep-duplicates --doctest-modules
    --doctest-glob --doctest-ignore-import-errors
    --doctest-continue-on-failure --strict --strict-markers --strict-config
    --runxfail --import-mode --disable-warnings --disable-pytest-warnings
    --fixtures --fixtures-per-test --funcargs --markers --setup-show
    --setup-plan --setup-only --cache-show --cache-clear --help --version
    --cov --cov-report --cov-append --cov-branch --cov-fail-under
    --cov-context --no-cov --no-cov-on-fail --numprocesses --dist
    --maxprocesses --timeout --timeout-method --reruns --reruns-delay
    --randomly-seed --randomly-dont-reorganize --asyncio-mode --forked
    --benchmark-skip --benchmark-only --benchmark-disable`),
  // `html`, `xml`, `lcov` and `annotate` write a file, the value names it.
  values: { "--cov-report": /^(?:term(?:-missing)?(?::skip-covered)?)?$/ },
  reports: names(`--cov-report --junitxml --junit-xml --junit-prefix --html
    --self-contained-html --report-log --log-file --json-report
    --json-report-file --json-report-indent --json-report-omit
    --json-report-summary`),
};
/** pytest's settings that name no file and load nothing. */
const PYTEST_SETTING =
  /^(?:log_cli|log_cli_level|log_level|xfail_strict|asyncio_mode|asyncio_default_fixture_loop_scope|console_output_style|empty_parameter_set_mark)=[\w.-]*$|^addopts=$/;

const CARGO: Known = {
  short: "pvqjFrh",
  valued: "pjF",
  long: names(`--workspace --all --package --exclude --lib --bin --bins
    --example --examples --test --tests --bench --benches --all-targets --doc
    --no-run --no-fail-fast --features --all-features --no-default-features
    --release --profile --target --jobs --keep-going --message-format --color
    --verbose --quiet --locked --offline --frozen --future-incompat-report
    --timings --ignore-rust-version --help --unit-graph`),
  // A `.json` target names its own linker.
  values: { "--target": /^(?!.*\.json$)[\w.-]+$/ },
};
/** What Rust's own test program takes, behind a `--`. */
const RUST_TESTS: Known = {
  short: "qh",
  long: names(`--nocapture --no-capture --show-output --test-threads --ignored
    --include-ignored --exact --skip --list --format --quiet --color
    --report-time --ensure-time --shuffle --shuffle-seed --help`),
};

const GO_TEST: Known = {
  short: "",
  long: names(`--v --run --skip --bench --benchtime --benchmem --count --cover
    --covermode --coverpkg --cpu --failfast --fuzz --fuzztime --fuzzminimizetime
    --json --list --parallel --race --msan --asan --short --shuffle --timeout
    --tags --vet --p --a --n --x --C --mod --trimpath --fullpath --buildvcs
    --test.v --test.run --test.count --test.short --test.timeout
    --test.parallel --test.failfast --test.bench --test.benchmem --test.list
    --test.skip`),
  values: { "--mod": /^(?:readonly|vendor)$/ },
  spelled: goSpelled,
  reports: names(`--coverprofile --cpuprofile --memprofile --memprofilerate
    --blockprofile --blockprofilerate --mutexprofile --mutexprofilefraction
    --trace --outputdir --c`),
};

const NODE_TEST: Known = {
  short: "",
  long: names(`--test --test-only --test-name-pattern --test-skip-pattern
    --test-concurrency --test-timeout --test-force-exit --test-shard
    --test-isolation --experimental-test-isolation
    --test-coverage-include --test-coverage-exclude --test-coverage-lines
    --test-coverage-branches --test-coverage-functions
    --experimental-test-coverage --experimental-test-module-mocks
    --experimental-strip-types --experimental-transform-types --no-strip-types
    --no-experimental-strip-types --enable-source-maps --no-warnings
    --disable-warning --trace-warnings --trace-deprecation --no-deprecation
    --trace-uncaught --throw-deprecation --unhandled-rejections
    --stack-trace-limit --max-old-space-size --expose-gc
    --no-global-search-paths --preserve-symlinks`),
  spelled: dashed,
};

/** What `git branch` takes to list. */
const GIT_BRANCH: Known = {
  short: "arvliq",
  long: names(`--all --remotes --list --show-current --contains --no-contains
    --merged --no-merged --points-at --sort --no-sort --format --color
    --no-color --column --no-column --abbrev --no-abbrev --ignore-case
    --verbose --quiet --omit-empty`),
};

/** The first of a program's words that is an option not accounted for; one
 *  that only writes a report when there is no other. */
function unknownIn(args: readonly string[], known: Known): string | null {
  let report: string | null = null;
  for (const [i, word] of args.entries()) {
    if (!word.startsWith("-") || word === "-" || word === "--") continue;
    const a = known.spelled?.(word) ?? word;
    if (!a.startsWith("--")) {
      if (lettersOf(a, known.valued).some((l) => !known.short.includes(l)))
        return word;
      continue;
    }
    const name = nameOf(a);
    const value = a === name ? (args[i + 1] ?? "") : a.slice(name.length + 1);
    if (known.long.has(name) && known.values?.[name]?.test(value) !== false)
      continue;
    if (known.reports?.has(name) !== true) return word;
    report ??= word;
  }
  return report;
}

/** pytest's words without the settings that are harmless; or the first that
 *  is not, as it is written. `-o addopts=…` brings any option back. */
function withoutSettings(args: readonly string[]): string[] | string {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    const letters = lettersOf(a, `${PYTEST.valued}opc`);
    const short = letters.at(-1) === "o";
    if (!short && nameOf(a) !== "--override-ini") {
      out.push(a);
      continue;
    }
    if (letters.length > 1) out.push(`-${letters.slice(0, -1).join("")}`);
    let setting = a.slice(short ? 1 + letters.length : nameOf(a).length + 1);
    if (setting === "") {
      i += 1;
      setting = args[i] ?? "";
    }
    if (!PYTEST_SETTING.test(setting))
      return `${short ? "-o" : nameOf(a)} ${setting}`;
  }
  return out;
}

/** The words before a `--`, and those behind it. */
export function atDashes(args: readonly string[]): [string[], string[]] {
  const at = args.indexOf("--");
  return at === -1 ? [[...args], []] : [args.slice(0, at), args.slice(at + 1)];
}

const GO_ARGS = /^--?args$/;

/**
 * What an option `unaccountedOption` named does, where that is known: it has a
 * run of the tests write a report, or hands the rest of the line to the tests'
 * own program (2026-12-25). Null for any other.
 */
export function besidesTheRun(
  program: Accounted,
  option: string,
): string | null {
  if (program === "go test" && GO_ARGS.test(option))
    return `${option} hands the rest to the tests' own program`;
  const known =
    program === "pytest" ? PYTEST : program === "go test" ? GO_TEST : null;
  const name = nameOf(known?.spelled?.(option) ?? option);
  return known?.reports?.has(name) === true
    ? `${option} writes a file a plain run does not`
    : null;
}

export type Accounted =
  | "npm"
  | "pytest"
  | "cargo"
  | "go test"
  | "node --test"
  | "git branch";

/**
 * The first option of a runner's or builder's words that nobody has accounted
 * for, as it is written; null when there is none. `args` starts behind the
 * subcommand.
 */
export function unaccountedOption(
  program: Accounted,
  args: readonly string[],
): string | null {
  switch (program) {
    case "npm":
      return unknownIn(atDashes(args)[0], NPM);
    case "pytest": {
      const words = withoutSettings(args);
      if (typeof words === "string") return words;
      // `@file` stands for the options in the file.
      return args.find((a) => a.startsWith("@")) ?? unknownIn(words, PYTEST);
    }
    case "cargo": {
      const [own, tests] = atDashes(args);
      return unknownIn(own, CARGO) ?? unknownIn(tests, RUST_TESTS);
    }
    case "go test": {
      const at = args.findIndex((a) => GO_ARGS.test(a));
      if (at === -1) return unknownIn(args, GO_TEST);
      return unknownIn(args.slice(0, at), GO_TEST) ?? (args[at] as string);
    }
    case "node --test":
      return unknownIn(args, NODE_TEST);
    case "git branch":
      return unknownIn(args, GIT_BRANCH);
  }
}

/** Whether `git branch` only lists: a name on the line is a pattern or a
 *  commit to ask about where an option says so, and a new branch otherwise. */
export function branchLists(args: readonly string[]): boolean {
  if (unaccountedOption("git branch", args) !== null) return false;
  const byName = args.some(
    (a) =>
      lettersOf(a).includes("l") ||
      /^--(?:list|contains|no-contains|merged|no-merged|points-at)(?:=|$)/.test(
        a,
      ),
  );
  return byName || operandsOf(args, "", ["--sort", "--format"]).length === 0;
}
