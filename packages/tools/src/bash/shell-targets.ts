import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, parse, relative, resolve } from "node:path";
import { resolveGitDir } from "../git/repo-probe.js";
import {
  isThere,
  landingOf,
  once,
  openedAs,
  shellLinkIn,
  shellLinkOn,
  shellNameOf,
  UNTOLD_LINK,
} from "../links.js";
import {
  gitDirShapeWriteDenial,
  gitInternalsWrite,
  globReachesHertaState,
  globSegmentMatches,
  hertaStateWriteDenial,
  hertaWriteDenial,
  namesHertaState,
  openedByWindows,
  patternReachesHarnessHome,
  staysInside,
  workspaceSpelling,
} from "../path-safety.js";
import type { HostIdentity } from "../run-command/self-kill.js";
import { type Matches, matchesOf, mayHold } from "./glob-names.js";
import {
  holdsSubstitution,
  type Piece,
  SUBST,
  SUBST_ID,
  SUBST_NAME,
  SUBST_NUMBER,
} from "./read-line.js";
import { onSharedDrive, type ShellPaths } from "./shell-paths.js";
import { type Begun, nextOf, type Part, partsOf } from "./word-parts.js";

/**
 * Where a path in a shell line leads: inside the workspace or out of it, into
 * a repository's `.git`, into the harness's own state. The classifier, the
 * heredoc preview and the undo reader all ask here.
 */

export interface ShellClassifyOpts {
  workspaceRoot: string;
  /** Path spelling of the shell (MSYS on Windows). */
  paths: ShellPaths;
  /** The shell's current cwd (native); relative paths resolve against it. */
  cwd?: string;
  /** The processes that are this app: a kill aimed at one is blocked
   *  (2026-11-04). Absent → no such check. */
  host?: HostIdentity;
  /** The user's home folder, where the harness keeps its own state
   *  (`<home>/.herta`: the automatic-review choices). Absent → the machine's;
   *  a test names its own. */
  home?: string;
  /** The shell is a bash 3.2 (`ReadOptions.legacy`). Absent → on macOS. */
  legacy?: boolean;
}

/** A path as a command names it. */
export type Target = Pick<Piece, "text" | "live" | "glob" | "brace">;

/** A path of which only the text is left: any `$` in it is taken for an
 *  expansion. */
export function targetOf(text: string): Target {
  return {
    text,
    live: /[$`]/.test(text) || text.includes(SUBST),
    glob: false,
    brace: false,
  };
}

/** Some of it nobody can tell before the line runs. A number or a commit in
 *  a name (`log-$(date +%s).txt`) is a name in that folder, which
 *  `openedBy` looks up. */
export function unknowable(t: Target): boolean {
  return (
    t.brace ||
    (t.live &&
      (/[$`]/.test(t.text) ||
        t.text.includes(SUBST) ||
        t.text.includes(SUBST_NAME))) ||
    climbsFromUnknown(t)
  );
}

/** A `..` behind a pattern or a number: the folder that is the parent of may
 *  be where a link leads (`l?nk/../x`). */
function climbsFromUnknown({ text, glob }: Target): boolean {
  const segments = text.split(/[\\/]/);
  const above = segments.slice(0, Math.max(0, segments.lastIndexOf("..")));
  return above.some((s) => (glob && /[*?[]/.test(s)) || holdsSubstitution(s));
}

/** A pattern that stands for `..` as well: `.?`, `.[.]`, `.*`, to a bash
 *  before 5.2 (2026-12-25). */
export function climbsByPattern(t: Target, opts: ShellClassifyOpts): boolean {
  return (
    t.glob &&
    opts.paths.skipsDots !== true &&
    t.text.split(/[\\/]/).some((s) => globSegmentMatches(s, ".."))
  );
}

export function isDevNull(target: string): boolean {
  return target === "/dev/null" || target === "NUL" || target === "nul";
}

const cwdOf = (opts: ShellClassifyOpts): string =>
  opts.cwd ?? opts.workspaceRoot;

/** What a check says of a word, asked once while a line is judged for each
 *  folder the shell stands in: a line may name a file a thousand times. */
const perWord =
  <T>(what: string, check: (t: Target, opts: ShellClassifyOpts) => T) =>
  (t: Target, opts: ShellClassifyOpts): T =>
    once(
      `${what} ${t.live} ${t.glob} ${t.brace}`,
      `${cwdOf(opts)} ${t.text}`,
      () => check(t, opts),
    );

/** Native path a `cd` target lands on when it stays inside the workspace;
 *  null when it leaves (or cannot be resolved as a path). */
export function destinationOf(
  token: string,
  opts: ShellClassifyOpts,
): string | null {
  const native = placeOf(token, opts);
  // Spelled from the root, so `cd …/VERIFY/WS/.herta` is the `cd .herta` it
  // is, and later relative paths resolve where the shell really is.
  return native === null ? null : workspaceSpelling(opts.workspaceRoot, native);
}

/** The native path a literal token names, inside the workspace or not; null
 *  for an absolute spelling that maps to none. */
export function placeOf(token: string, opts: ShellClassifyOpts): string | null {
  const native = absolutePlaceOf(token, opts);
  if (native !== null) return native;
  // `\Users\x` lies on the drive the shell stands on (2026-12-25); where no
  // backslash parts names it is a letter like any other.
  const isWindows = process.platform === "win32";
  return token.startsWith("/") || (isWindows && /^\\[\\/]/.test(token))
    ? null
    : resolve(cwdOf(opts), token);
}

/** The same for an absolute token; null for a relative one too. */
export function absolutePlaceOf(
  token: string,
  opts: ShellClassifyOpts,
): string | null {
  return opts.paths.toNative(throughProc(token, opts));
}

/** A shell path with the names `/proc` has for other places taken off:
 *  `/proc/self/cwd/x` is `x` where the shell stands, `/proc/self/root/x` is
 *  `/x`. Another process's folder stays what it is: nobody can tell it. */
function throughProc(text: string, opts: ShellClassifyOpts): string {
  if (!/^\/(?!\/[^/])/.test(text) || !text.includes("/proc/")) return text;
  const own = /^proc\/(?:self|thread-self)(?:\/task\/[^/]+)?\/(cwd|root)$/;
  let at: string[] = [];
  let through = false;
  for (const name of text.split("/")) {
    if (name === "..") at.pop();
    else if (name !== "" && name !== ".") at.push(name);
    const place = at.length > 5 ? null : own.exec(at.join("/"))?.[1];
    if (place == null) continue;
    through = true;
    at =
      place === "cwd"
        ? opts.paths.toShell(cwdOf(opts)).split("/").slice(1)
        : [];
  }
  return through ? `/${at.join("/")}` : text;
}

/**
 * The path the kernel opens for a token whose `..` stands behind a link, or
 * null when that is the one it spells (or nothing at all).
 *
 * `placeOf` takes `lnk/..` away as text. The kernel does not, and neither does
 * Git Bash on Windows (measured 2026-12-24): `..` is the parent of the folder
 * the link leads to. `echo x > lnk/../new.txt` was a write to `new.txt` here
 * and landed beside the link's target, outside the workspace or in `.herta`.
 * A program built for Windows still opens the spelled one, so both count.
 */
export function kernelPathOf(
  token: string,
  opts: ShellClassifyOpts,
): string | null {
  const spelled = placeOf(token, opts);
  if (spelled === null) return null;
  const at = openedAs(token, (text) =>
    text === "/" ? parse(spelled).root : (placeOf(text, opts) ?? spelled),
  );
  return at === null || landingOf(at) === landingOf(spelled) ? null : at;
}

/**
 * The folder `git rev-parse --show-toplevel` prints from `dir`: the one that
 * holds the repository. Null where that is not certain — there is none, git
 * would pass over it as broken, or its own settings may name another folder
 * (`core.worktree`, an included file).
 */
export function repositoryTop(dir: string): string | null {
  const gitDir = resolveGitDir(dir);
  if (gitDir === null || basename(gitDir) !== ".git") return null;
  const top = dirname(gitDir);
  if (workspaceSpelling(top, dir) === null) return null;
  try {
    const whole = ["HEAD", "objects", "refs"].every((name) =>
      existsSync(join(gitDir, name)),
    );
    const settings = readFileSync(join(gitDir, "config"), "utf8");
    return whole && !/worktree|\[\s*include/i.test(settings) ? top : null;
  } catch {
    return null;
  }
}

/** True when a path token resolves outside the workspace (absolute outside,
 *  `..` escape, `~`); relative paths resolve against the shell cwd. What a
 *  link in it does is {@link awayByLink}'s to say. */
export function leavesWorkspace(t: Target, opts: ShellClassifyOpts): boolean {
  if (t.text.startsWith("~")) return true;
  // A variable or substitution is UNKNOWABLE, and this returned false for it —
  // reading "I cannot tell" as "it stays inside". That is the one direction a
  // containment check may not guess in: `cat $HOME/.config/gh/hosts.yml` and
  // `npm test > $HOME/.bashrc` both rode it (red team 2026-08-24). Unknowable
  // now means treated as leaving, which costs an approval card on the honest
  // `> $LOG` and buys the guarantee back.
  if (unknowable(t) || climbsByPattern(t, opts)) return true;
  // Inside as the filesystem sees it (`workspaceSpelling`): another case of
  // the root, `/tmp` for `/private/tmp`, is the workspace (Mac findings
  // 2026-10-24, item 3).
  if (destinationOf(t.text, opts) === null) return true;
  const opened = kernelPathOf(t.text, opts);
  return (
    opened !== null && workspaceSpelling(opts.workspaceRoot, opened) === null
  );
}

/** Where a link takes a token, outside the workspace; null when its pattern
 *  matches too many names to look at each. */
export interface Away {
  readonly place: string | null;
}

/**
 * Where a token that stays in the workspace as it is written leads, when that
 * is outside: through a link, or for a pattern or a number through one of the
 * links it may stand for (ADR 0064 amendment 2026-12-24). Null when it leads
 * nowhere else. `itself`: what is done to it is done to a link and not to what
 * the link leads to (`rm link`).
 *
 * `leavesWorkspace` does not ask this. A write or a program behind such a link
 * is one outside the workspace, for the owner to see; a read is refused
 * (`checkReadPaths`), as it always was.
 */
export function awayByLink(
  t: Target,
  opts: ShellClassifyOpts,
  itself = false,
): Away | null {
  if (leavesWorkspace(t, opts)) {
    // `lnk/../x` stays inside as it is written, and leaves behind the link.
    const opened = nativeOf(t, opts) && kernelPathOf(t.text, opts);
    return opened && destinationOf(t.text, opts)
      ? { place: landingOf(opened) }
      : null;
  }
  const behind = namesBehind(t, opts);
  if (behind === null) return { place: null };
  // `rm -r link/` and `link/.` name the folder behind it.
  const link = itself && !/[\\/]\.?$/.test(t.text);
  for (const path of [...spelledBy(t, opts), ...behind.apart]) {
    const at = link
      ? join(landingOf(dirname(path)), basename(path))
      : landingOf(path);
    // Where no link is on the way it is where it is written: no second look.
    const inside = workspaceSpelling(opts.workspaceRoot, at) === at;
    if (!inside && !staysInside(opts.workspaceRoot, link ? dirname(at) : at))
      return { place: at };
  }
  return null;
}

/** Parts of words that may name a path and are looked at for one line, the
 *  words themselves not counted. */
const MAX_PARTS = 2000;
/** Words of a line that are looked at for the harness's state. */
const MAX_WORDS = 3000;
/** A path that begins elsewhere than where the shell stands, or climbs. */
const ELSEWHERE = /^(?:~|[\\/]|[A-Za-z]:[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/;

/** The parts of a word that may name a path (`partsOf`), the word itself
 *  first: of the others those that begin elsewhere, or with a name that is
 *  there. Null when the line has too many. */
function pathsIn(t: Target, opts: ShellClassifyOpts): readonly Part[] | null {
  const what = `paths in a word ${t.glob}`;
  return once(what, `${cwdOf(opts)} ${t.text}`, () => {
    const spent = once("parts read", "", () => ({ count: 0 }));
    const mayBegin = beginnings(t, opts);
    const out: Part[] = [];
    for (const part of partsOf(t.text, hasDrive)) {
      if (out.length > 0) {
        if (!mayBegin(part)) continue;
        spent.count += 1;
        if (spent.count > MAX_PARTS) return null;
        if (!mayBePath(part, t.glob, opts)) continue;
      }
      out.push(part);
    }
    return out;
  });
}

/**
 * Which parts of a word are worth a look: most of a text's name nothing, and
 * one look at the folder tells so. Counted with the others they used up what
 * is looked at of a line: a test's filter of a thousand names was asked about,
 * and a path behind so many words passed over (2026-12-25).
 */
function beginnings(
  t: Target,
  opts: ShellClassifyOpts,
): (part: Begun) => boolean {
  const climbed = new Set<string>();
  let unsaid: Int32Array | null = null;
  return ({ front, path, name, nameEnd, climbs }) => {
    if (/^(?:~|[\\/]|[A-Za-z]:[\\/])/.test(path)) return true;
    unsaid ??= nextOf(t.text, t.glob ? /[*?[]|__SUBST/g : /__SUBST/g);
    if ((unsaid[front.length] as number) < nameEnd) return true;
    if (name !== null && mayHold(cwdOf(opts), name)) return true;
    // `a,b/../x` is `x`, whatever is in front of that slash and not there.
    const place = `${nameEnd} ${front.length + path.length}`;
    if (!climbs || climbed.has(place)) return false;
    climbed.add(place);
    return true;
  };
}

const hasDrive = (letter: string): boolean =>
  process.platform === "win32" && isThere(`${letter}:\\`);

/** A `~` inside a word that is somebody's home: in `--out=~/x`, and not in
 *  `lodash@~4.17.0` or `a =~ b`. */
const isHome = ({ path, rest }: Part): boolean =>
  /^~(?:[A-Za-z_][\w.-]*)?(?:[\\/]|$)/.test(path) &&
  (path !== "~" || !/^\s/.test(rest));

function mayBePath(
  part: Part,
  glob: boolean,
  opts: ShellClassifyOpts,
): boolean {
  const { path } = part;
  if (path.startsWith("~")) return isHome(part);
  if (ELSEWHERE.test(path)) return true;
  const first = path.replace(/[\\/][\s\S]*$/, "");
  if ((glob && /[*?[]/.test(first)) || holdsSubstitution(first)) return true;
  const at = join(cwdOf(opts), first);
  const opened = openedByWindows(at);
  return (
    isThere(at) ||
    // `name.lnk` may be Git Bash's own link `name`.
    (process.platform === "win32" && isThere(`${at}.lnk`)) ||
    (opened !== null && isThere(opened))
  );
}

/** The path in a word of an argv that a link takes out of the workspace
 *  (`awayByLink`), where to, and what stands around it; null when there is
 *  none. */
export function throughLinks(
  t: Target,
  opts: ShellClassifyOpts,
  itself = false,
): (Away & Part) | null {
  const parts = pathsIn(t, opts);
  if (parts === null) return { place: null, front: "", path: t.text, rest: "" };
  for (const part of parts) {
    const away = awayByLink({ ...t, text: part.path }, opts, itself);
    if (away !== null) return { ...away, ...part };
  }
  return null;
}

/**
 * Whether an operand names something outside the workspace: a path that leaves
 * it (`--out=../other/x`, `-C/etc`), or a link that does. What only looks like
 * a path (`--base=/app/`, a message that begins with a slash) is none.
 */
export function pointsOutside(t: Target, opts: ShellClassifyOpts): boolean {
  const parts = pathsIn(t, opts);
  return (
    parts === null ||
    parts.some(
      (part) => !isEscape(part) && isOutside({ ...t, text: part.path }, opts),
    )
  );
}

/** `"\(.name)"` sets a value into a string of jq's (2026-12-25). It is no
 *  folder at the root of a drive, unless it climbs from there. */
const isEscape = ({ path, rest }: Part): boolean =>
  /^\\\((?![\s\S]*[\\/]\.\.(?:[\\/]|$))/.test(path + rest);

function isOutside(t: Target, opts: ShellClassifyOpts): boolean {
  const { text } = t;
  if (climbsByPattern(t, opts)) return true;
  if (!ELSEWHERE.test(text)) return awayByLink(t, opts) !== null;
  if (climbsFromUnknown(t)) return true;
  if (unknowable(t)) return false;
  if (!leavesWorkspace(t, opts)) return awayByLink(t, opts) !== null;
  const native = homeNativeOf(t, opts);
  const onWindows = process.platform === "win32";
  // Someone else's home, a folder of Git Bash's own root, which has no native
  // spelling here, or another machine's (`//host/share`).
  if (native === null)
    return (
      /^(?:~|[\\/](?:bin|dev|etc|home|mingw\d+|proc|tmp|usr|var)\b)/.test(
        text,
      ) ||
      (onWindows &&
        (/^[\\/]{2}[^\\/]+[\\/]+[^\\/]/.test(text) ||
          // In `-x{"to":"/Users/me/x"}` Git Bash leaves the path as it is, and
          // a program of Windows opens it on the drive the shell stands on.
          (/^\/[^\\/]/.test(text) && isBegun(resolve(cwdOf(opts), text)))))
    );
  // `git init ../new/repo` makes the folder too (2026-12-24). Of a path only
  // whose root is there nobody can tell that it is one, unless it names a
  // drive or climbs; and a drive that is not there holds nothing: sed's `s/a
  // b/c d/g` ends in `/g`.
  const { root } = parse(native);
  const isSaid = absolutePlaceOf(text, opts) !== null || !/^[\\/]/.test(text);
  return (
    isBegun(native) ||
    ((native === root || (onWindows && isSaid)) && isThere(root))
  );
}

/** Whether some folder of a path is there, its root not counted. */
function isBegun(path: string): boolean {
  const { root } = parse(path);
  let at = path;
  while (at !== root && !existsSync(at)) at = dirname(at);
  return at !== root;
}

/** Whether a word names a place by a device path the harness cannot place
 *  (`//?/Volume{…}/x`, `//?/GLOBALROOT/…`): it may be any file. A pipe or a
 *  serial port is none. */
export function isUnplaced(t: Target, opts: ShellClassifyOpts): boolean {
  const device =
    /^[\\/]{2}[?.][\\/]+(?!(?:UNC|pipe|mailslot)[\\/]|(?:com|lpt)\d+$|(?:nul|con|aux|prn)$)/i;
  return (
    process.platform === "win32" &&
    device.test(t.text) &&
    placeOf(t.text, opts) === null
  );
}

/**
 * Why a word reaches the harness's own state though it does not say so — by a
 * short name (`HERTA~1`), through a link, by a device path — or null (ADR 0064
 * amendment 2026-12-24). What a known writer does there is refused; what any
 * other program does nobody can tell, and only the owner answers. A word that
 * says `.herta` is theirs already, and may only leave it out.
 */
export const reachesStateUnsaid = perWord(
  "state unsaid",
  (t, opts): string | null => {
    const looked = once("words", "", () => ({ count: 0 }));
    looked.count += 1;
    const parts = looked.count > MAX_WORDS ? null : pathsIn(t, opts);
    if (parts === null)
      return "is one of more words than the harness looks at: it may lead into .herta, the harness's own state";
    for (const { path } of parts) {
      const part = { ...t, text: path };
      if (isUnplaced(part, opts))
        return "is a device path the harness cannot place: it may lead into .herta, the harness's own state";
      if (namesHertaState(path, opts.workspaceRoot)) continue;
      const untold = untoldDenial(part, opts);
      if (untold !== null) return untold;
      if (hertaTargetDenial(part, opts) !== null)
        return "leads into .herta, the harness's own state";
    }
    return null;
  },
);

/** A word that says itself what a program leaves out: `--exclude=.git/x`, a
 *  glob that begins with `!`. */
const LEAVES_OUT =
  /^!|^--?[\w-]*(?:exclude|ignore|skip|omit|prune)|^--?(?:[\w-]*-)?not(?:=|$)|^-xr?!/i;
/** An option that says it of the next word. A program of Windows that knows
 *  no such options takes it for a folder's name, and the next word for the
 *  place it copies to. */
const LEAVES_OUT_NEXT =
  /^--(?:(?:exclude|ignore)(?:-(?:dir|path|pattern|glob|from))?|i?glob)$/;
const KNOWS_NO_LONG = /^(?:expand|extrac32|makecab|replace|robocopy|xcopy)$/;
/** The same by one program's own letters. */
const LEAVES_OUT_BY: ReadonlyMap<string, RegExp> = new Map([
  ["bsdtar", /^-X$/],
  ["eza", /^-I$/],
  ["fd", /^-E$/],
  ["gtar", /^-X$/],
  ["robocopy", /^\/{1,2}X[DF]$/i],
  ["tar", /^-X$/],
  ["tree", /^-I$/],
  ["zip", /^-x$/],
]);
/** Those that leave out every word up to the next option. */
const LEAVES_OUT_MANY = /^(?:robocopy|zip)$/;
/** An option, one of Windows' `/E` among them, which Git Bash takes as
 *  `//E`. */
const OPTION = /^(?:-|\/{1,2}[A-Za-z?]{1,4}(?::|$))/;

/** Which words name what the program leaves out. */
function leftOutOf(words: readonly Target[], program: string): boolean[] {
  const own = LEAVES_OUT_BY.get(program);
  let next = false;
  return words.map(({ text }) => {
    const named = next && !OPTION.test(text);
    next =
      (LEAVES_OUT_NEXT.test(text) && !KNOWS_NO_LONG.test(program)) ||
      own?.test(text) === true ||
      (named && LEAVES_OUT_MANY.test(program));
    return named || LEAVES_OUT.test(text);
  });
}

/** One that says where something goes. */
const GOES_TO =
  /^-\w*[CdotOT]=?$|^--?[\w-]*(?:dir|directory|out|output|dest|target|into|prefix)[\w-]*=?$/;
/** The programs whose words are what they put away. */
const PUTS_AWAY = /^(?:(?:bsd|g)?tar|(?:un)?zip|7z[az]?|rar)$/;

/**
 * The word by which a program that no rule knows is handed a place inside a
 * repository's `.git`, or null (ADR 0026 amendment 2026-12-24): `tar -xf a.tar
 * -C .git/hooks` rode an approval of `tar`. A `.git` that says no more is
 * where a copy comes from when it is the first word (`robocopy .git backup`),
 * and what an archive holds; behind another word it is where one goes
 * (`robocopy stage .git`, 2026-12-25).
 */
export function gitWordOf(
  words: readonly Target[],
  opts: ShellClassifyOpts,
): string | null {
  const program = basename(words[0]?.text ?? "")
    .toLowerCase()
    .replace(/\.exe$/, "");
  const leftOut = leftOutOf(words, program);
  const first = words.findIndex((w, i) => i > 0 && !OPTION.test(w.text));
  const at = words.findIndex((w, i) => {
    if (i === 0 || leftOut[i]) return false;
    const before = words[i - 1]?.text ?? "";
    const isLater = !PUTS_AWAY.test(program) && first !== -1 && first < i;
    // Of a line with too many the owner is asked (`reachesStateUnsaid`).
    const parts = pathsIn(w, opts) ?? [];
    return parts.some(({ front, path }) => {
      const part = { ...w, text: path };
      // In quotes it is the program's own pattern, or its text.
      if (/[*?]/.test(path) && !w.glob) return false;
      const saysNoMore = /(?:^|[\\/])\.git[\\/]?$/i.test(path);
      // `--one-top-level=.git`: what an archiver is told, not what it holds.
      const isTold = front !== "" && PUTS_AWAY.test(program);
      return (
        (!saysNoMore || isLater || isTold || GOES_TO.test(front || before)) &&
        (gitInternalTarget(part, opts) || namesBehind(part, opts) === null)
      );
    });
  });
  return at === -1 ? null : (words[at] as Target).text;
}

/** Bare-repo shape denial for an out-redirect target (ADR 0049 §6), or null.
 *  Unknowable targets (variables, substitutions, unmappable spellings) stay
 *  null — they already ask as leaving the workspace; the guard fires only on
 *  a literal in-workspace path it can resolve. */
export function redirectGitShapeDenial(
  t: Target,
  opts: ShellClassifyOpts,
): string | null {
  if (unknowable(t)) return null;
  for (const at of [placeOf(t.text, opts), kernelPathOf(t.text, opts)]) {
    const inside = at && workspaceSpelling(opts.workspaceRoot, at);
    if (!inside) continue;
    const denial = gitDirShapeWriteDenial(opts.workspaceRoot, inside);
    if (denial !== null) return denial;
  }
  return null;
}

/**
 * A path token as the WORKSPACE sees it: `{ native, relative }` when the
 * token (shell or native spelling, or relative to the shell cwd) resolves to
 * a location inside the workspace; null when it leaves it, is `~`, carries
 * a variable/substitution, or is not a path claim at all. Shared by the
 * heredoc-write preview (bash/heredoc-write.ts), which needs the same
 * answer the redirect classifier gives. `native` is spelled from the root
 * (`workspaceSpelling`): a token in another case of the root lands on the
 * same files, and is judged — and previewed — as them. Null too for a token
 * two programs open differently (`kernelPathOf`): no preview can be right. And
 * for one that a link takes out of the workspace.
 */
export function resolveWorkspacePath(
  t: Target,
  opts: ShellClassifyOpts,
): { native: string; relative: string } | null {
  const named = nativeOf(t, opts);
  return named === null ||
    kernelPathOf(t.text, opts) !== null ||
    awayByLink(t, opts) !== null
    ? null
    : insideWorkspace(named, opts);
}

/** A native path as the workspace sees it, null outside it. */
function insideWorkspace(
  native: string,
  opts: ShellClassifyOpts,
): { native: string; relative: string } | null {
  return once("inside", native, () => {
    const inside = workspaceSpelling(opts.workspaceRoot, native);
    if (inside === null) return null;
    const rel = relativePath(opts.workspaceRoot, inside);
    return { native: inside, relative: rel === "" ? "." : rel };
  });
}

/** The native paths of a token that a guard has to look at: those it spells,
 *  and the names its pattern or number may stand for that lie elsewhere than
 *  it says. */
const openedBy = (t: Target, opts: ShellClassifyOpts): string[] => [
  ...spelledBy(t, opts),
  ...(namesBehind(t, opts)?.apart ?? []),
];

/** The paths a token spells: to the shell, behind a link when that is
 *  another, and to a program of Windows. */
const spelledBy = perWord("spelled", (t, opts): readonly string[] => {
  const named = homeNativeOf(t, opts) ?? onSharedDrive(t.text);
  if (named === null) return [];
  const opened = t.text.startsWith("~")
    ? tildeAsName(t.text, opts)
    : kernelPathOf(t.text, opts);
  return [named, opened ?? []]
    .flat()
    .flatMap((path) => [shellNameOf(path), openedByWindows(path) ?? []].flat());
});

/** `"~"/x` names no home: the `~` is a folder where the shell stands. The
 *  text no longer tells the two apart, so such a folder is looked at too. */
function tildeAsName(text: string, opts: ShellClassifyOpts): string | null {
  const [name = ""] = text.split("/", 1);
  return existsSync(resolve(cwdOf(opts), name)) ? placeOf(text, opts) : null;
}

/** The paths there are for a token's pattern, or for any number in it; null
 *  when they are too many to look at. */
function namesBehind(
  t: Target,
  opts: ShellClassifyOpts,
): Pick<Matches, "paths" | "apart"> | null {
  const named = homeNativeOf(t, opts) ?? "";
  const pattern = named.replaceAll(SUBST_NUMBER, "*").replaceAll(SUBST_ID, "*");
  return !t.glob && pattern === named
    ? { paths: [], apart: [] }
    : matchesOf(pattern);
}

/** The native path a token names, inside the workspace or not — shell or
 *  native spelling, relative to the shell cwd; null for a token no path
 *  resolves (`~`, a variable, a substitution, empty). */
export function nativeOf(t: Target, opts: ShellClassifyOpts): string | null {
  if (t.text.length === 0 || t.text.startsWith("~") || unknowable(t))
    return null;
  return placeOf(t.text, opts);
}

/** True when the path a shell token names lands inside a repository's
 *  `.git` beneath the workspace (`gitInternalsWrite`). A token the harness
 *  cannot place is not this guard's: it already asks as leaving. */
export function gitInternalTarget(t: Target, opts: ShellClassifyOpts): boolean {
  return openedBy(t, opts).some((native) => {
    const at = insideWorkspace(native, opts);
    return at !== null && gitInternalsWrite(opts.workspaceRoot, at.native);
  });
}

/** The native path a token names, `~` and `~/…` included: the user's home
 *  is a place the harness can name, and its `.herta` is the harness's own.
 *  Null as `nativeOf` for a variable, a substitution, `~user`. */
export function homeNativeOf(
  t: Target,
  opts: ShellClassifyOpts,
): string | null {
  if (!unknowable(t) && (t.text === "~" || t.text.startsWith("~/")))
    return join(opts.home ?? homedir(), t.text.slice(1));
  return nativeOf(t, opts);
}

/** A `cd` target that lands in the harness's own state by a spelling the
 *  cwd tracker does not follow: a `.herta` outside the workspace (literal,
 *  through `~`, through a link, or by a pattern that could match it), or the
 *  workspace's by a pattern. The literal `cd .herta` is the tracker's. */
export function cdReachesHarnessState(
  t: Target,
  opts: ShellClassifyOpts,
): boolean {
  const { workspaceRoot, home = homedir() } = opts;
  return openedBy(t, opts).some(
    (native) =>
      (hertaWriteDenial(workspaceRoot, native, home) !== null &&
        hertaStateWriteDenial(workspaceRoot, native) === null) ||
      (t.glob && patternReachesHerta(native, opts)),
  );
}

/** Whether a native pattern could match a `.herta`, or the harness's home.
 *  Outside the workspace only one that is there counts: `../other/.*` in a
 *  project the harness never worked in is only a pattern. */
function patternReachesHerta(native: string, opts: ShellClassifyOpts): boolean {
  if (patternReachesHarnessHome(native, opts.home ?? homedir())) return true;
  const at = insideWorkspace(native, opts);
  if (at !== null) return globReachesHertaState(at.relative);
  const segments = native.split(/[\\/]/);
  return segments.some((segment, i) => {
    if (!globSegmentMatches(segment, ".herta")) return false;
    const there = matchesOf([...segments.slice(0, i), ".herta"].join("/"));
    return there === null || there.paths.some((path) => existsSync(path));
  });
}

/** Denial when writing the path a shell token names would change the
 *  harness's own state (`hertaWriteDenial`), else null. Resolved like a
 *  redirect target — shell or native spelling, relative to the shell cwd, `~`
 *  as the home. A token no path resolves (a variable, a substitution) stays
 *  null unless it names `.herta`: it already asks as leaving. A token bash
 *  will expand (`glob`) is also judged by what its pattern could match. */
export const hertaTargetDenial = perWord("state", stateDenial);

function stateDenial(t: Target, opts: ShellClassifyOpts): string | null {
  // A variable or `~` that leads to `.herta` (`"$PWD/.herta/permissions.json"`,
  // `~/.herta/workspaces/<id>/.herta/…`) cannot be placed, and asked as
  // leaving the workspace — a class the automatic reviewer takes (release
  // review 2026-10-13). Naming `.herta` is enough, as it is for a body handed
  // to another shell; the workspace's own root (a managed sandbox lives
  // under `~/.herta/workspaces`) does not count.
  if (
    (t.text.startsWith("~") || unknowable(t)) &&
    namesHertaState(t.text, opts.workspaceRoot)
  ) {
    return "names .herta through a variable — the harness's own state (its records, memory, logs, the automatic-review choices); no command may change it. Write to a path inside the workspace that names no .herta";
  }
  const untold = untoldDenial(t, opts);
  if (untold !== null) return untold;
  for (const native of openedBy(t, opts)) {
    const at = insideWorkspace(native, opts)?.native ?? native;
    const denial = hertaWriteDenial(opts.workspaceRoot, at, opts.home);
    if (denial !== null) return denial;
    if (t.glob && patternReachesHerta(native, opts))
      return "names .herta by a pattern — the harness's own state (its records, memory, logs, the automatic-review choices); no command may change it";
  }
  return null;
}

/** Files opened for one pattern. */
const MAX_OPENED = 100;

/** Denial for a token that goes through a link only the shell can follow
 *  (`shellLinkIn`), else null: it may lead to the harness's own state. */
export const untoldDenial = perWord("untold", linkDenial);

function linkDenial(t: Target, opts: ShellClassifyOpts): string | null {
  let link = shellLinkIn(t.text, (text) => placeOf(text, opts));
  // That a file is the text of such a link only its first bytes tell.
  const { paths = [], apart = [] } = namesBehind(t, opts) ?? {};
  for (const path of [
    ...spelledBy(t, opts),
    ...(paths.length > MAX_OPENED ? apart : paths),
  ])
    link ??= shellLinkOn(path);
  if (link === null) return null;
  const at = insideWorkspace(link, opts)?.relative ?? link;
  return `goes through ${at}, which is ${UNTOLD_LINK}`;
}

/** `/e/repo/src/x` (or `E:\repo\src\x`) → `src/x` when inside the workspace;
 *  otherwise the token unchanged (so the argv classifier's own guards see
 *  the absolute form and ask). */
export function relativizeInsideWorkspace(
  token: string,
  opts: ShellClassifyOpts,
): string {
  const named = absolutePlaceOf(token, opts);
  const native =
    named === null ? null : workspaceSpelling(opts.workspaceRoot, named);
  if (native === null) return token;
  const rel = relativePath(opts.workspaceRoot, native);
  return rel === "" ? "." : rel;
}

function relativePath(root: string, p: string): string {
  return relative(resolve(root), resolve(p)).split("\\").join("/");
}
