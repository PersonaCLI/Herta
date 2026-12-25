import { interpreterName } from "./shell-names.js";

/**
 * What a project's own check is handed on the line beyond its plain run.
 *
 * `npm test`, `pnpm lint` and `npm run typecheck` run with no card, and what
 * stands behind the script's name reaches the project's own runner, which
 * nobody here knows. So these are lists of what asks, not of what runs: an
 * option that writes a file a plain run does not, loads one it would not, or
 * opens a window or a port (ADR 0045 amendments 2026-11-20 and 2026-12-24). They compared whole words,
 * and `-c./x`, `--outputFile.json=x`, `--setup-files x` went past.
 */

export type CheckedScript = "test" | "lint" | "typecheck";

export interface Handed {
  readonly script: CheckedScript;
  readonly args: readonly string[];
}

const isChecked = (name: string | undefined): name is CheckedScript =>
  name === "test" || name === "lint" || name === "typecheck";

/**
 * The script an npm or pnpm line runs and what it hands it; null when that is
 * none of the three. npm hands on every operand and all that follows `--`; its
 * own options before that are npm's. pnpm hands on everything behind the
 * script's name. A `--filter`, `-C` or `--prefix` in front was read before.
 */
export function handedToScript(argv: readonly string[]): Handed | null {
  const pm = interpreterName(argv[0] as string);
  let i = 1;
  if (pm === "pnpm") {
    for (;;) {
      const a = argv[i];
      if (a === "--filter" || a === "-F") i += 2;
      else if (a?.startsWith("--filter=") === true) i += 1;
      else break;
    }
  }
  let name = argv[i];
  if (name === "run") {
    i += 1;
    name = argv[i];
  } else if (pm === "npm" && name === "t") {
    name = "test";
  }
  if (!isChecked(name)) return null;
  const rest = argv.slice(i + 1);
  if (pm !== "npm")
    return { script: name, args: rest.filter((a) => a !== "--") };
  const dash = rest.indexOf("--");
  const own = dash < 0 ? rest : rest.slice(0, dash);
  return {
    script: name,
    args: [
      ...own.filter((a) => !a.startsWith("-")),
      ...(dash < 0 ? [] : rest.slice(dash + 1)),
    ],
  };
}

interface Checks {
  /** Letters of options that write or load. */
  readonly letters: string;
  /** Their names, spelled as {@link plainName} does. */
  readonly names: ReadonlySet<string>;
  /** What such a name starts with. */
  readonly families: readonly string[];
}

/** One name for `--setup-files`, `--setupFiles` and `--SETUPFILES`: yargs and
 *  cac take the first two for one option, tsc all three. */
const plainName = (word: string): string =>
  word.replace(/^-+/, "").replace(/[-_]/g, "").toLowerCase();

const names = (text: string): ReadonlySet<string> =>
  new Set(text.split(/\s+/).filter((n) => n !== ""));

const CHECKS: Readonly<Record<CheckedScript, Checks>> = {
  test: {
    letters: "ucrep",
    names: names(`update updatesnapshot updatesnapshots output outputfile
      outputdir outputdirectory fix write apply applyunsafe init
      config configfile root rootdir roots dir cwd opts package file
      setupfiles setupfilesafterenv globalsetup globalteardown testglobalsetup
      require import loader experimentalloader preload
      testresultsprocessor testsequencer snapshotresolver snapshotserializers
      resolver prettierpath modulepaths modulenamemapper watchplugins diff
      eval print envfile envfileifexists testreporterdestination
      redirectwarnings experimentalconfigfile opensslconfig
      nodeoption nodeoptions nodearguments reporteroption reporteroptions
      logfile pastebin basetemp confcutdir html attachmentsdir
      cachedir cachedirectory clearcache prof tlskeylog diagnosticdir
      traceeventsenabled traceeventcategories
      ui open browser api notify`),
    families: [
      "cov",
      "collectcoverage",
      "cpuprof",
      "heapprof",
      "heapsnapshot",
      "inspect",
      "debugport",
      "override",
      "junit",
      "reporton",
      "reportdir",
      "reportfile",
    ],
  },
  lint: {
    letters: "ocrwaA",
    names: names(`fix fixonly autofix write apply applyunsafe addnoqa
      output outputfile out init config configfile configpath
      rulesdir pluginsearchdir customformatter resolvepluginsrelativeto
      cachelocation cachefile cachedir require import loader`),
    families: ["autocorrect"],
  },
  typecheck: {
    letters: "b",
    names: names(`outdir outfile out declarationdir tsbuildinfofile
      generatetrace generatecpuprofile init build installtypes createstub
      config configfile pythonexecutable writebaseline junitxml`),
    families: [],
  },
};

/** Options that take a module by its name, or by its path. */
const TAKES_MODULE = names(`env environment testenvironment snapshotenvironment
  runner testrunner pool filter preset transform ui checker sequencer provider
  plugin plugins parser format formatter customsyntax`);
/** Options whose value is text to look for: `-t "/api/users"` is no path. */
const TAKES_TEXT = names("testnamepattern testskippattern grep fgrep tags");
const TEXT_LETTERS = "tgk";
/** Options that select files. */
const TAKES_FILES = names(`testpathpattern testpathpatterns testmatch testregex
  testpathignorepatterns spec include exclude ignore ignorepattern
  runtestsbypath findrelatedtests related watchpathignorepatterns`);

/** Reporters that print and write nothing. `html`, `blob`, and `json` /
 *  `junit` with an output file, write; a path loads a module. */
const PRINTING_REPORTERS: ReadonlySet<string> = new Set([
  "default",
  "basic",
  "verbose",
  "dot",
  "tap",
  "tap-flat",
  "tree",
  "hanging-process",
  "github-actions",
]);

const isPath = (value: string): boolean => /^\.|[\\/]/.test(value);
const isModulePath = (value: string): boolean =>
  /^\.{0,2}[\\/]/.test(value) && /\.(?:[cm]?[jt]sx?|node|py)$/i.test(value);
/** `@args.txt`: tsc, mypy and pytest read more options from the file. */
const isArgsFile = (word: string): boolean => /^@.*\.\w+$/.test(word);

/** A word that names a place outside the workspace: `~name` is somebody's
 *  home and `~-` the folder before this one. */
function reachesOut(
  word: string,
  inside: ((path: string) => boolean) | undefined,
): boolean {
  const away =
    /^(?:~|[A-Za-z]:|[\\/])/.test(word) || word.split(/[\\/]/).includes("..");
  return away && inside?.(word) !== true;
}

/**
 * The first word a script is handed that makes its run more than a plain one,
 * as it is written: an option that writes or loads a file, or a path outside
 * the workspace (`npm test ../other/evil.js` ran that file, 2026-12-24). Null
 * when the words only select and print. `inside` tells whether a path stays in
 * the workspace; without it, one that may not does not.
 */
export function handedTooMuch(
  { script, args }: Handed,
  inside?: (path: string) => boolean,
): string | null {
  const checks = CHECKS[script];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    const next = args[i + 1];
    // A word that is an option itself is no option's value.
    const waits = next !== undefined && !next.startsWith("-");
    if (!a.startsWith("-") || a === "-") {
      if (isArgsFile(a) || reachesOut(a, inside)) return a;
      continue;
    }
    if (!a.startsWith("--")) {
      const letters = /^-([A-Za-z]*)/.exec(a)?.[1] ?? "";
      const last = letters.at(-1) ?? "";
      const value = a.slice(1 + letters.length).replace(/^=/, "") || next;
      if (tsLongName(script, a)) return a;
      if ([...letters].some((l) => checks.letters.includes(l))) return a;
      // mocha's `-n require=x` and `-O output=x`, pytest's `-o addopts=…`.
      if (script === "test" && "nOo".includes(last) && value?.includes("="))
        return a;
      if ((script === "test" ? "R" : "f") === last && value && isPath(value))
        return a;
      if (TEXT_LETTERS.includes(last) && value === next && waits) i += 1;
      continue;
    }
    const eq = a.indexOf("=");
    const glued = eq > 0 ? a.slice(eq + 1) : undefined;
    const value = glued ?? next;
    // `--outputFile.json=x`, `--poolOptions.forks.execArgv=x`.
    const parts = (eq > 0 ? a.slice(0, eq) : a).split(".").map(plainName);
    const name = parts[0] as string;
    const inner = parts.at(-1) as string;
    if (
      parts.some((p) => checks.names.has(p) || p === "execargv") ||
      checks.families.some((f) => name.startsWith(f))
    )
      return a;
    if (script === "typecheck") {
      if (name === "noemit" && value === "false") return a;
      if (/report$/.test(name)) return a;
    }
    if (name === "reporter" || name === "reporters") {
      const prints =
        value !== undefined &&
        (script === "test" ? PRINTING_REPORTERS.has(value) : !isPath(value));
      if (!prints) return a;
      if (glued === undefined) i += 1;
      continue;
    }
    if (TAKES_TEXT.has(name)) {
      if (glued === undefined && waits) i += 1;
      continue;
    }
    if (TAKES_MODULE.has(inner) && value !== undefined && isPath(value))
      return a;
    if (glued === undefined) continue;
    if (reachesOut(glued, inside)) return a;
    if (isModulePath(glued) && !TAKES_FILES.has(name)) return a;
  }
  return null;
}

/** tsc takes its names with one dash too: `-outDir x`. */
function tsLongName(script: CheckedScript, word: string): boolean {
  return (
    script === "typecheck" &&
    CHECKS.typecheck.names.has(plainName(word.split("=", 1)[0] as string))
  );
}

/** vitest flags that only select tests or shape the run, with no value. */
const VITEST_PLAIN_FLAGS: ReadonlySet<string> = new Set([
  "--bail",
  "--silent",
  "--no-color",
  "--passWithNoTests",
  "--no-file-parallelism",
  "--allowOnly",
  "--hideSkippedTests",
]);

/** vitest flags that take a value naming no file: a test-name pattern, a
 *  project's name, a number, a pool. */
const VITEST_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-t",
  "--testNamePattern",
  "--project",
  "--maxWorkers",
  "--minWorkers",
  "--pool",
  "--testTimeout",
  "--retry",
  "--shard",
  "--bail",
]);

/** vitest's own pools. Any other name is a module it loads. */
const VITEST_POOLS: ReadonlySet<string> = new Set([
  "browser",
  "forks",
  "threads",
  "typescript",
  "vmForks",
  "vmThreads",
]);

/**
 * Whether `vitest run`'s arguments only select and report (owner
 * 2026-11-16). Positional arguments are name filters matched inside the
 * project's root, not paths it reads. Everything else asks: `--config`,
 * `--root`, `--dir`, a reporter that is a path or writes, `--outputFile`,
 * `--update`, `--coverage.*`, `--globalSetup`, `--setupFiles` and any flag
 * this list does not name.
 */
export function vitestArgsAreSafe(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (!a.startsWith("-")) continue;
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(0, eq) : a;
    const attached = eq > 0 ? a.slice(eq + 1) : undefined;
    const value = attached ?? args[i + 1];
    if (name === "--reporter") {
      if (value === undefined || !PRINTING_REPORTERS.has(value)) return false;
      if (attached === undefined) i += 1;
      continue;
    }
    if (attached === undefined && VITEST_PLAIN_FLAGS.has(name)) continue;
    if (!VITEST_VALUE_FLAGS.has(name)) return false;
    if (attached === undefined) {
      if (value === undefined || value.startsWith("-")) return false;
      i += 1;
    }
    // `--pool ./x.js` and `--pool evil` load a module (2026-12-24).
    if (name === "--pool" && !VITEST_POOLS.has(value as string)) return false;
  }
  return true;
}
