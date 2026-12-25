import { pinnedScript } from "@herta/core";
import { showsBraces } from "../bash/braces.js";
import { holdsSubstitution, SUBST, SUBST_ONE } from "../bash/read-line.js";

/**
 * What a word may turn out to be that the line only computes (ADR 0045
 * amendment 2026-12-24).
 *
 * The tiers read a command's options as they are written, so a word nobody
 * can read before it runs counts as any option there is: `git diff $(cat
 * notes)` wrote the file that `notes` named, with no card. What a
 * substitution prints between double quotes is exactly one word, though, and
 * most such words are no option whatever they hold — a commit's message,
 * `"v$(cat VERSION)"`, what a script is handed. Those keep the class their
 * command has.
 */

/** A parameter expansion of ANY kind, not only the `$name` spelling. */
const LIVE_PARAMETER = /\$[A-Za-z_0-9@*?#!$-]/;

/** A word of which nobody can tell what it is, or how many it becomes. */
function isUnresolvable(word: string): boolean {
  return (
    word.includes("${") ||
    word.includes("$(") ||
    word.includes("`") ||
    // One that can only print a number or a commit has a stand-in of its
    // own, which passes.
    word.includes(SUBST) ||
    // `$1`, `$@`, `$*`, `$?`, `$#`, `$!`, `$-` expand to text the harness
    // never saw, exactly like `$HOME` — but requiring an IDENTIFIER after the
    // `$` said they were already resolved. `set -- /etc/passwd` then `cat "$1"`
    // is two allow-tier commands, and a persistent shell carries the
    // positionals from the first into the second.
    LIVE_PARAMETER.test(word) ||
    showsBraces(word)
  );
}

/** Whether some of a word is only computed. */
export function isComputed(word: string): boolean {
  return word.includes(SUBST_ONE) || isUnresolvable(word);
}

/** Whether some word of a command may be an option the line does not show, so
 *  that no list of options holds for it. `gitSub` is where git's subcommand
 *  stands. */
export function mayHideOption(
  argv: readonly string[],
  gitSub: number | null,
): boolean {
  return argv.some(
    (word, i) =>
      i > 0 &&
      (isUnresolvable(word) ||
        (startsUnknown(word) &&
          i < (pinnedScript(argv)?.length ?? argv.length) &&
          (gitSub === null ||
            !(isGitText(argv, i, gitSub) || isRange(argv, i, gitSub))))),
  );
}

/** git's subcommands no option of which holds a program's text or takes work
 *  away. The worst a word they are handed can be is `--output=FILE`. */
const STARTS_NOTHING =
  /^(?:log|diff|show|blame|shortlog|whatchanged|rev-list|add|mv)$/;
/** Those that take whatever stands behind `--` for paths of the repository.
 *  `git diff` opens any file there. */
const LOOKS_INSIDE =
  /^(?:log|show|blame|shortlog|whatchanged|rev-list|grep|ls-files|ls-tree|status)$/;
/** Programs that read names alone behind a `--`. */
const ENDS_OPTIONS = /^(?:git|rg|sort)$/;

/** Whether what the line only computes may be an option in front of a `--`:
 *  `any`, one that names a program among them, or `plain`. */
export function hidesOption(
  argv: readonly string[],
  gitSub: number | null,
): "any" | "plain" | null {
  const dashes = ENDS_OPTIONS.test(argv[0] ?? "")
    ? argv.indexOf("--", (gitSub ?? 0) + 1)
    : -1;
  const options =
    dashes !== -1 && standsAlone(argv, dashes, gitSub)
      ? argv.slice(0, dashes)
      : argv;
  if (!mayHideOption(options, gitSub)) return null;
  return gitSub !== null &&
    STARTS_NOTHING.test(argv[gitSub] as string) &&
    !argv.slice(0, gitSub).some(isComputed)
    ? "plain"
    : "any";
}

/** A command without the paths behind `--` that a substitution prints, where
 *  none can be anything but a path of the repository: `git log -- "$(…)"`
 *  shows what `git log -- .` does (2026-12-25). */
export function withoutOwnPaths(
  argv: readonly string[],
  gitSub: number | null,
): readonly string[] {
  if (gitSub === null || !LOOKS_INSIDE.test(argv[gitSub] as string))
    return argv;
  const dashes = argv.indexOf("--", gitSub + 1);
  const inside =
    dashes !== -1 &&
    standsAlone(argv, dashes, gitSub) &&
    !argv.slice(0, dashes).some((a) => a.startsWith("--no-i"));
  return inside
    ? argv.filter(
        (a, i) =>
          i <= dashes ||
          !holdsSubstitution(a) ||
          isUnresolvable(a.replaceAll(SUBST, "")),
      )
    : argv;
}

/** `"$(git describe --tags --abbrev=0)"..HEAD`: one word that ends in
 *  `..HEAD`, whatever is printed (2026-12-25). For a command that only looks
 *  no option is spelled so but `--output=x..HEAD`. Without the quotes it may
 *  be several words: a tag's object can name it with blanks. */
function isRange(argv: readonly string[], i: number, gitSub: number): boolean {
  const word = argv[i] as string;
  if (!word.startsWith(SUBST_ONE) || !STARTS_NOTHING.test(argv[gitSub] ?? ""))
    return false;
  const end = /^\.{2,3}(?=$|[\w@])([\s\S]*)$/.exec(
    word.slice(SUBST_ONE.length),
  );
  return end !== null && !isComputed(end[1] as string);
}

/** Whether what is printed can still decide which option a quoted word is.
 *  In `"v$(…)"` and `"--since=$(…)"` the part in front settles it. */
function startsUnknown(word: string): boolean {
  const at = word.indexOf(SUBST_ONE);
  return at !== -1 && /^(?:-[^=]*)?$/.test(word.slice(0, at));
}

/** git's subcommands that take `-m TEXT`. `git branch -m` renames. */
const TAKES_MESSAGE: ReadonlySet<string> = new Set([
  "commit",
  "merge",
  "notes",
  "stash",
  "tag",
]);
/** Options with no value of their own, which leave the next word what it is:
 *  theirs, those of the subcommands that only look, and those of `sort` and
 *  `rg`. A letter that takes a value in one of a row is not in it. */
const PLAIN_FLAG =
  /^(?:-[aefiknopqsuvzS]+|--(?:all|amend|annotate|allow-empty|edit|force|include-untracked|keep-index|no-edit|no-ff|no-verify|patch|quiet|sign|signoff|staged|verbose)|--[a-z-]+=[\s\S]*)$/;
const PLAIN_LOOK =
  /^(?:-\d+|-[abcdghikopqrstuvwzDEFHMPRW]+|--(?:abbrev-commit|all|boundary|branch|branches|cached|check|cherry-pick|color|compact-summary|count|date-order|decorate|deleted|exclude-standard|first-parent|follow|full-diff|full-name|graph|histogram|ignored|incremental|left-right|line-porcelain|long|merges|minimal|modified|name-only|name-status|no-abbrev-commit|no-color|no-decorate|no-ext-diff|no-merges|no-patch|no-renames|numstat|oneline|others|patch|patience|porcelain|raw|remotes|reverse|short|shortstat|show-stash|stage|staged|stat|summary|tags|topo-order|unmerged|untracked-files|word-diff)|--[a-z-]+=[\s\S]*)$/;
const PLAIN_SORT =
  /^(?:-[bcdfghimnrsuzCMRV]+|--(?:numeric-sort|reverse|unique)|--[a-z-]+=[\s\S]*)$/;
const PLAIN_RG =
  /^(?:-[abchilnopqsuvwxzFHILNPSUV]+|--(?:files|hidden|no-ignore)|--[a-z-]+=[\s\S]*)$/;

/** Whether a word is no value of the option in front of it. */
function standsAlone(
  argv: readonly string[],
  at: number,
  gitSub: number | null,
): boolean {
  const before = argv[at - 1] as string;
  const sub = gitSub === null ? null : (argv[gitSub] as string);
  const plain =
    sub === null
      ? argv[0] === "sort"
        ? PLAIN_SORT
        : PLAIN_RG
      : LOOKS_INSIDE.test(sub) || sub === "diff"
        ? PLAIN_LOOK
        : PLAIN_FLAG;
  return !before.startsWith("-") || plain.test(before);
}

/** A message, or a path behind `--`. These commands ask whatever the word
 *  holds; what hangs on this is only who may answer. */
function isGitText(
  argv: readonly string[],
  i: number,
  gitSub: number,
): boolean {
  const dashes = argv.indexOf("--", gitSub + 1);
  return (
    (dashes !== -1 && dashes < i && standsAlone(argv, dashes, gitSub)) ||
    isGitMessage(argv, i, gitSub)
  );
}

/** Whether a word is what a commit, a tag or a stash is called: text, however
 *  much it looks like a path. */
export function isGitMessage(
  argv: readonly string[],
  i: number,
  gitSub: number,
): boolean {
  return (
    TAKES_MESSAGE.has(argv[gitSub] as string) &&
    (/^(?:-[aefiknopqsvz]*m|--message=)/.test(argv[i] as string) ||
      (/^(?:-[aefiknopqsvz]*m|--message)$/.test(argv[i - 1] as string) &&
        standsAlone(argv, i - 1, gitSub)))
  );
}

/** Text that git looks for in the history, and nothing else. */
const LOOKED_FOR = /^--(?:grep|author|committer|since|after|until|before)=/;

/** Whether a command that would run with no card is handed something the line
 *  does not show. In `git log origin/main.."$(…)"` it can only be the end of a
 *  name in the repository; `git diff` opens any file at all, but none whose
 *  name ends in `..HEAD`. */
export function usesPrintedText(
  argv: readonly string[],
  gitSub: number | null,
): boolean {
  const names =
    gitSub !== null && /^(?:log|show|blame)$/.test(argv[gitSub] as string);
  return withoutOwnPaths(argv, gitSub).some(
    (word, i) =>
      word.includes(SUBST_ONE) &&
      !(
        gitSub !== null &&
        (LOOKED_FOR.test(word) || (i > gitSub && isRange(argv, i, gitSub)))
      ) &&
      !(
        names &&
        i > gitSub &&
        !word.startsWith("-") &&
        !word.startsWith(SUBST_ONE)
      ),
  );
}
