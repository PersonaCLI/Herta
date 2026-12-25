import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
  type SpawnGitErr,
  type SpawnGitOk,
  type SpawnGitOpts,
  spawnGit,
} from "./spawn-git.js";

/**
 * How the harness reads a repository (ADR 0058 amendment 2026-12-24).
 *
 * The harness runs git by itself: for the repository card when a session
 * opens and after every reply, around every run, for the viewer. And git
 * starts what a repository's own settings name: a file monitor, a filter that
 * cleans a file before it is compared, a program that checks a signature, the
 * transport that fetches a missing object. A clone brings no settings, but a
 * folder that was unpacked or synced with its `.git` inside does, and it ran
 * its program as soon as it was opened, with nobody asked.
 *
 * So every read goes through one door. It asks the repository for its own
 * settings first, which starts nothing, and leaves out the programs they
 * name; the user's own (their global file monitor, their LFS) stay as they
 * are. For a submodule git runs a second git, on that repository's settings:
 * those are asked for too, or git does not look into it. Beyond that a read
 * never writes the index (a write runs a hook), and fetches nothing the user
 * has not opened.
 */
export type GitRead = (
  /** The subcommand first; no `-c` in front. */
  args: readonly string[],
  opts?: RepoReadOpts,
) => Promise<SpawnGitOk | SpawnGitErr>;

export interface RepoReadOpts extends SpawnGitOpts {
  /** git may fetch what a partial clone left out: for what the user opened,
   *  never for what the harness reads by itself. */
  mayFetch?: boolean;
}

/** One read's door to the repository around `cwd`. When its settings cannot
 *  be read, every command answers with that failure and git is not run. */
export async function repoReader(
  cwd: string,
  signal: AbortSignal,
  defaults: SpawnGitOpts = {},
): Promise<GitRead> {
  const own = await ownSettings(cwd, signal, defaults);
  if (!Array.isArray(own)) return async () => own;
  const without = withoutItsPrograms(own);
  if (without === null) return async () => UNSPEAKABLE;
  const fetches = own.every(isEveryday);
  let inside: Promise<string[] | null> | undefined;
  return async ([sub = "", ...rest], { mayFetch = false, ...opts } = {}) => {
    const fetching = mayFetch && fetches;
    // Only these two look at a submodule's files.
    const looks = sub === "status" || sub === "diff";
    if (looks) inside ??= withoutTheirPrograms(cwd, own, signal, defaults);
    const all = looks ? await inside : null;
    return spawnGit(
      cwd,
      [
        ...FIXED,
        ...(all ?? without),
        ...(fetching ? NO_HOOKS : []),
        sub,
        ...(OPTIONS[sub] ?? []),
        ...(looks && !all ? ["--ignore-submodules=dirty"] : []),
        ...rest,
      ],
      signal,
      { ...defaults, ...opts, ...(fetching ? {} : { env: NO_FETCH }) },
    );
  };
}

const setting = (text: string): string[] => ["-c", text];

/** The same for every repository. git takes the last of a repeated `-c`, so
 *  this holds only while no caller hands a `-c` of its own. */
const FIXED: readonly string[] = [
  "core.pager=cat",
  "core.quotePath=false",
  "diff.external=",
  // Or `git diff HEAD` writes the index back, whatever GIT_OPTIONAL_LOCKS
  // says, and a write runs `post-index-change`.
  "diff.autoRefreshIndex=false",
  // Or `log` and `show` start `gpg.program`, and print what it says among the
  // fields the callers read.
  "log.showSignature=false",
].flatMap(setting);

/** Where git may fetch: a fetch runs the hook of refs that move, and may
 *  tidy the repository up behind it, with a hook of its own. No other read
 *  runs one, and for those the hooks stay where they are: git-lfs, the
 *  user's, writes its own wherever `core.hooksPath` says, which on Windows
 *  made a folder `dev/null` in the project (2026-12-25). */
const NO_HOOKS: readonly string[] = [
  "core.hooksPath=/dev/null",
  "gc.auto=0",
  "maintenance.auto=false",
].flatMap(setting);

const NO_DIFF_PROGRAMS = [
  "--no-ext-diff",
  "--no-textconv",
  "--submodule=short",
];

/** What a subcommand is always given. */
const OPTIONS: Readonly<Record<string, readonly string[]>> = {
  diff: NO_DIFF_PROGRAMS,
  show: NO_DIFF_PROGRAMS,
};

/** `GIT_NO_LAZY_FETCH` is git 2.45's; an older one starts its fetch, which
 *  finds no transport it may use. */
const NO_FETCH = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };

type Setting = readonly [key: string, value: string | null];

/** What the repository itself sets: its config, the files that includes, and
 *  the config of a worktree. */
async function ownSettings(
  cwd: string,
  signal: AbortSignal,
  opts: SpawnGitOpts,
): Promise<Setting[] | SpawnGitErr> {
  const list = async (scope: string): Promise<Setting[] | SpawnGitErr> => {
    const out = await spawnGit(
      cwd,
      ["config", scope, "--includes", "-z", "--list"],
      signal,
      { timeoutMs: opts.timeoutMs },
    );
    if (!out.ok) return out.code === "git_failed" && holdsNone(out) ? [] : out;
    if (out.truncated) return UNSPEAKABLE;
    return out.stdout
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => {
        const at = entry.indexOf("\n");
        // `[core] fsmonitor`, with no `=` at all, means true.
        return at < 0
          ? [entry, null]
          : [entry.slice(0, at), entry.slice(at + 1)];
      });
  };
  const own = await list("--local");
  if (!Array.isArray(own)) return own;
  if (!own.some(([key]) => key === "extensions.worktreeconfig")) return own;
  const worktree = await list("--worktree");
  return Array.isArray(worktree) ? [...own, ...worktree] : worktree;
}

/** No repository here (the command itself will say so), or no such file. */
const holdsNone = ({ stderr }: { stderr: string }): boolean =>
  /can only be used inside a git repository/i.test(stderr) ||
  /unable to read config file .*: No such file or directory/i.test(stderr);

const UNSPEAKABLE: SpawnGitErr = {
  ok: false,
  code: "git_failed",
  message:
    "the repository's own git settings cannot be left out, so git was not run here",
  exitCode: null,
  stderr: "",
};

/** More repositories than this inside one another, and git looks into none. */
const MAX_INSIDE = 40;

/**
 * `-c` options that leave out the programs of a repository and of every
 * submodule in it, at any depth: git hands them on to the git it runs in
 * each. Null where they cannot all be told, or where no submodule was ever
 * set up here (another repository inside, added by hand, is not one).
 */
async function withoutTheirPrograms(
  cwd: string,
  own: readonly Setting[],
  signal: AbortSignal,
  defaults: SpawnGitOpts,
): Promise<string[] | null> {
  if (!own.some(([key]) => key.startsWith("submodule."))) return null;
  const opts = { ...defaults, env: NO_FETCH };
  const top = await spawnGit(
    cwd,
    ["rev-parse", "--show-toplevel"],
    signal,
    opts,
  );
  const root = top.ok ? top.stdout.replace(/\r?\n$/, "") : "";
  if (root === "") return null;
  const all = [...own];
  let level = [{ dir: root, own }];
  let seen = 0;
  while (level.length > 0) {
    const next: typeof level = [];
    for (const repo of level) {
      const inside = await submodulesOf(repo.dir, repo.own, signal, opts);
      seen += inside?.length ?? 0;
      if (inside === null || seen > MAX_INSIDE) return null;
      const settings = await Promise.all(
        inside.map((dir) => ownSettings(dir, signal, defaults)),
      );
      for (const [i, theirs] of settings.entries()) {
        if (!Array.isArray(theirs)) return null;
        all.push(...theirs);
        next.push({ dir: inside[i] as string, own: theirs });
      }
    }
    level = next;
  }
  return withoutItsPrograms(all);
}

/** The folders of the submodules git would look into from `root`: every
 *  commit its index holds in a file's place, where one is checked out. */
async function submodulesOf(
  root: string,
  own: readonly Setting[],
  signal: AbortSignal,
  opts: SpawnGitOpts,
): Promise<string[] | null> {
  const without = withoutItsPrograms(own);
  if (without === null) return null;
  const listed = await spawnGit(
    root,
    [...FIXED, ...without, "ls-files", "-s", "-z", "--full-name", ":/"],
    signal,
    { ...opts, maxBufBytes: 32 * 1024 * 1024 },
  );
  if (!listed.ok || listed.truncated) return null;
  const dirs = listed.stdout
    .split("\0")
    .filter((entry) => entry.startsWith("160000 "))
    .map((entry) => join(root, entry.slice(entry.indexOf("\t") + 1)));
  const there = await Promise.all(
    dirs.map((dir) =>
      stat(join(dir, ".git")).then(
        () => true,
        () => false,
      ),
    ),
  );
  return dirs.filter((_dir, i) => there[i]);
}

const BOOLEAN = /^(?:true|false|yes|no|on|off|[01])?$/i;

/** What `git lfs install --local` writes for the filter `lfs`: a program the
 *  user installed. */
const LFS = /^git-lfs (?:clean|smudge|filter-process)(?: --skip)?(?: -- %f)?$/;

/** `-c` options that leave out each program the settings name, or null when
 *  one cannot be told to git. */
function withoutItsPrograms(own: readonly Setting[]): string[] | null {
  const filters = new Set<string>();
  const out: string[] = [];
  for (const [key, value] of own) {
    // A boolean turns on git's own daemon.
    if (key === "core.fsmonitor" && !BOOLEAN.test(value ?? "")) {
      out.push("core.fsmonitor=");
    }
    const name = /^filter\.([\s\S]*)\.(?:clean|smudge|process)$/.exec(key)?.[1];
    if (name !== undefined && !(name === "lfs" && LFS.test(value ?? "")))
      filters.add(name);
    // It runs a repository's own "extensions".
    if (/^lfs\.(?:extension\.|customtransfer\.|(?:.*\.)?standalone)/.test(key))
      filters.add("lfs");
  }
  for (const name of filters) {
    // `-c` ends the name at the first `=`, and would set something else.
    if (name.includes("=")) return null;
    for (const part of ["clean=", "smudge=", "process=", "required=false"])
      out.push(`filter.${name}.${part}`);
  }
  return out.flatMap(setting);
}

/** What a clone and everyday work leave in a repository's config. A fetch
 *  starts what a dozen settings name (an ssh command, a credential helper, an
 *  upload-pack, a proxy, a remote that is a command line itself), so git may
 *  fetch only where every setting is one of these. */
const EVERYDAY =
  /^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|symlinks|ignorecase|precomposeunicode|autocrlf|eol|safecrlf|longpaths|quotepath|abbrev|untrackedcache|sparsecheckout|sparsecheckoutcone|fsmonitor)|extensions\.\w+|(?:user|branch|pull|push|advice|color)\.[\s\S]+|commit\.gpgsign|init\.defaultbranch|remote\.[\s\S]+\.(?:url|pushurl|fetch|promisor|partialclonefilter|tagopt|prune|gh-resolved)|submodule\.[\s\S]+\.(?:url|active|branch)|submodule\.active|https?\.(?:[\s\S]+\.)?(?:proxy|sslverify|postbuffer|version|lowspeedlimit|lowspeedtime)|lfs\.(?:url|repositoryformatversion|[\s\S]+\.access|[\s\S]+\.locksverify)|filter\.[\s\S]+)$/;

/** `ext::sh -c …` is a remote that is a program. */
const isEveryday = ([key, value]: Setting): boolean =>
  EVERYDAY.test(key) && !(value ?? "").includes("::");
