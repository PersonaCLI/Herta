import { awkOnlyPrints, sedOnlyEdits } from "./filter-scripts.js";
import {
  atDashes,
  isLong,
  lettersOf,
  operandsOf,
  valuesOf,
} from "./known-options.js";

/**
 * Programs whose own words may hold a command to run: `awk 'BEGIN {
 * system("…") }'`, sed's `e`, `tar --to-command=…` (ADR 0026 amendment
 * 2026-12-24).
 *
 * All of these ask anyway, and the card shows the text. An approval "for this
 * task" is remembered by the program, though, and one given to `awk '{ print
 * $2 }'` covered every awk script after it. With such words they are what
 * `python -c` is: inline code, approved each time.
 */
export function runsItsText(
  name: string,
  args: readonly string[],
): string | null {
  const says = Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name]?.(args) : null;
  return says ? `${name}: ${says} — review it` : null;
}

type Says = (args: readonly string[]) => string | false;

/** An option that names a program for it to run, wherever it stands: behind a
 *  `--` too, which `tar -xf -- --to-command=x` takes for the archive
 *  (2026-12-25). */
const names =
  (long: string, letters = "", valued = ""): Says =>
  (args) => {
    const listed = long.split(/\s+/);
    const found = args.find(
      (a) =>
        listed.some((name) => isLong(a, name)) ||
        lettersOf(a, valued).some((letter) => letters.includes(letter)),
    );
    return found !== undefined && `${found} names a command for it to run`;
  };

/** Of the programs that take no `--` for a value, and hand what stands behind
 *  it to another. */
const inFront =
  (says: Says): Says =>
  (args) =>
    says(atDashes(args)[0]);

/**
 * Where in `sed`'s or `awk`'s words a script stands that only edits or
 * prints. It opens nothing, whatever it looks like: `s/(a)\.(b)/\2.\1/` is
 * spelled as a path of another machine is (2026-12-25).
 */
export function scriptsAt(name: string, args: readonly string[]): number[] {
  const scripts = /^g?sed$/.test(name)
    ? sedScripts(args)
    : /^[gmn]?awk$/.test(name)
      ? [awkProgram(args)]
      : [];
  return scripts.length > 0 && runsItsText(name, args) === null
    ? scripts.map((script) => args.indexOf(script))
    : [];
}

const AWK_VALUED = "FvfeilW";

const awkProgram = (args: readonly string[]): string =>
  operandsOf(args, AWK_VALUED, ["--field-separator", "--assign"])[0] ?? "";

const awk: Says = (args) => {
  const valued = AWK_VALUED;
  // `-W exec=x.awk` is gawk's other spelling of a long option (2026-12-25).
  const elsewhere = names(
    "--file --exec --include --load --source --debug",
    "feilEWD",
    valued,
  );
  if (elsewhere(args) !== false)
    return "its program does not stand in one place on the line";
  const writes = names(
    "--dump-variables --pretty-print --profile",
    "dop",
    valued,
  );
  if (writes(args) !== false) return "an option of it writes a file";
  return (
    !awkOnlyPrints(awkProgram(args)) &&
    "its program may run a command, or open another file"
  );
};

function sedScripts(args: readonly string[]): string[] {
  const options = { long: "--expression", letter: "e", valued: "efli" };
  const given = valuesOf(args, options);
  const operands = operandsOf(args, "efl", ["--line-length"]);
  // BSD's `-i ''` takes the word before the script.
  const at = /^(?:\.[\w.~-]*)?$/.test(operands[0] ?? "") ? 1 : 0;
  return given.length > 0 ? given : operands.slice(at, at + 1);
}

const sed: Says = (args) => {
  if (
    args.some((a) => isLong(a, "--file") || lettersOf(a, "efli").includes("f"))
  )
    return "its script stands in a file";
  return (
    !sedScripts(args).every(sedOnlyEdits) &&
    "its script may run a command, or open another file"
  );
};

/** The first word of tar may be a bundle without its dash. */
const tar: Says = ([first = "", ...rest]) => {
  const args = [/^\w/.test(first) ? `-${first}` : first, ...rest];
  const valued = "bCfgHKLNTVX";
  return (
    names(
      `--checkpoint-action --use-compress-program --to-command --rsh-command
      --rmt-command --info-script --new-volume-script`,
      "IF",
      valued,
    )(args) ||
    (args.some(
      (a) =>
        isLong(a, "--absolute-names") || lettersOf(a, valued).includes("P"),
    ) &&
      "-P writes where the archive says, inside the workspace or not")
  );
};

const texts =
  (what: RegExp): Says =>
  (args) =>
    args.some((a) => what.test(a)) && "its text may run a command of the shell";

/** The options of git's that hold a command, by subcommand. */
const GIT_COMMAND_OPTIONS: Readonly<
  Record<string, readonly Parameters<typeof valuesOf>[1][]>
> = {
  difftool: [{ long: "--extcmd", letter: "x", valued: "xt" }],
  rebase: [{ long: "--exec", letter: "x", valued: "xXsC" }],
  clone: [{ long: "--upload-pack", letter: "u", valued: "ubjoc" }],
  "filter-branch": [
    "--setup",
    "--env-filter",
    "--tree-filter",
    "--index-filter",
    "--parent-filter",
    "--msg-filter",
    "--commit-filter",
    "--tag-name-filter",
  ].map((long) => ({ long })),
};

/**
 * The command a git line hands git to run: `submodule foreach 'rm x'`,
 * `bisect run make`, `difftool -x …`, `merge-index rm -a` (2026-12-24). It
 * asked as git changing the repository, and rode an approval of `git add .`.
 */
export function gitRuns(sub: string, args: readonly string[]): string | null {
  const from = args.findIndex((a) => !a.startsWith("-"));
  const [first, ...rest] = from === -1 ? [] : args.slice(from);
  if (
    (sub === "submodule" && first === "foreach") ||
    (sub === "bisect" && first === "run")
  ) {
    const at = rest.findIndex(
      (a) => !/^(?:-q|--(?:quiet|recursive)?)$/.test(a),
    );
    return at === -1 ? null : rest.slice(at).join(" ");
  }
  if (sub === "merge-index") return first === undefined ? null : first;
  const options = Object.hasOwn(GIT_COMMAND_OPTIONS, sub)
    ? GIT_COMMAND_OPTIONS[sub]
    : undefined;
  const given = (options ?? []).flatMap((option) => valuesOf(args, option));
  return given.length > 0 ? given.join("\n") : null;
}

const mysql = texts(
  /\\[!.TP]|(?:^|;)\s*(?:system|source|tee|pager)\b|\binto\s+(?:out|dump)file\b|\bload_file\s*\(|\bload\s+data\b/i,
);

const git: Says = ([sub = "", ...args]) => {
  const command = gitRuns(sub, args);
  if (command !== null) return `${sub} runs a command: ${command}`;
  return names(
    `--upload-pack --receive-pack --smtp-server --sendmail-cmd --to-cmd --cc-cmd
    --header-cmd --httpd --browser --access-hook`,
  )(args);
};

const NPM = inFront(
  names(
    `--script-shell --node-options --userconfig --globalconfig --editor
    --viewer --git --browser --init-module --node-gyp --shell`,
  ),
);

/** What MSBuild is told on the line, less the plain settings of a build:
 *  `/p:PreBuildEvent=…` is a command, and others name a program or a file of
 *  targets. */
const MSBUILD_PLAIN =
  /^(?:configuration|platform|platformtarget|\w*version\w*|outputpath|outdir|output|publish(?:dir|singlefile|trimmed|readytorun|aot|profile)|packageoutputpath|packageid|targetframeworks?|runtimeidentifiers?|selfcontained|debugtype|debugsymbols|optimize|warninglevel|treatwarningsaserrors|warnaserror|nowarn|nullable|langversion|defineconstants|generatedocumentationfile|continuousintegrationbuild|restorelockedmode|useapphost|collectcoverage|coverletoutput(?:format)?|threshold(?:type|stat)?|includesymbols|symbolpackageformat|invariantglobalization)$/i;
/** A logger is an assembly, and what is in it runs. */
const MSBUILD_LOGGER =
  /^(?:[-/]|--)(?:l|logger|dl|distributedlogger)[:=][\s\S]*\.dll\b/i;
const dotnet: Says = (args) => {
  const given = args.flatMap((a, i) => {
    const [, glued] =
      /^(?:[-/]|--)(?:r?p|(?:restore)?property)(?:[:=]([\s\S]*))?$/i.exec(a) ??
      [];
    if (glued !== undefined) return [glued];
    return /^(?:-p|--property)$/.test(a) ? [args[i + 1] ?? ""] : [];
  });
  const odd = given
    .filter((g) => g.includes("="))
    .flatMap((g) => g.split(/[;,]/))
    .map((g) => g.split("=")[0]?.trim() ?? "")
    .find((name) => name !== "" && !MSBUILD_PLAIN.test(name));
  if (odd !== undefined)
    return `the build property ${odd} may name a command to run`;
  if (given.some((g) => /%(?:2[ef]|3a|5c)/i.test(g)))
    return "a build property holds a path spelled with escapes";
  if (args.some((a) => a.startsWith("@"))) return "its options stand in a file";
  return args.some((a) => MSBUILD_LOGGER.test(a)) && "it loads a logger's code";
};

const mvn = texts(
  /^-D(?:exec\.(?:executable|args|arguments|commandlineArgs)|argLine|jvm|maven\.(?:ext\.class\.path|compiler\.executable))(?:=|$)/i,
);
const gradle: Says = (args) =>
  names("--init-script", "I", "bcgIpPDx")(args) ||
  texts(/^-Dorg\.gradle\.(?:jvmargs|java\.home)=/)(args);
const zip7: Says = (args) =>
  args.some((a) => /^-spf/i.test(a)) &&
  "-spf writes where the archive says, inside the workspace or not";

const PROGRAMS: Readonly<Record<string, Says>> = {
  awk,
  gawk: awk,
  mawk: awk,
  nawk: awk,
  sed,
  gsed: sed,
  tar,
  bsdtar: tar,
  gtar: tar,
  "7z": zip7,
  "7za": zip7,
  "7zz": zip7,
  unzip: (args) =>
    args.some((a) => /^-\w*:/.test(a)) &&
    "-: writes where the archive says, inside the workspace or not",
  yq: (args) =>
    args.some((a) => /\bload(?:_\w+)?\s*\(/.test(a)) &&
    "its text may open another file",
  zip: (args) =>
    args.some((a) => /^-\w*TT/.test(a))
      ? "-TT names a command for it to run"
      : names("--unzip-command")(args),
  rsync: names("--rsh --rsync-path", "e", "efBTM"),
  split: names("--filter"),
  install: names("--strip-program"),
  cargo: inFront(names("--config")),
  cmake: names("", "EP"),
  go: (args) => {
    const at = args.find((a) => /^--?(?:exec|toolexec|vettool)(?:=|$)/.test(a));
    return at !== undefined && `${at} names a command for it to run`;
  },
  git,
  npm: NPM,
  // `--config.script-shell=x`: any setting by its name.
  pnpm: (args) => texts(/^--config\./)(args) || NPM(args),
  yarn: NPM,
  dotnet,
  msbuild: dotnet,
  mvn,
  mvnw: mvn,
  gradle,
  gradlew: gradle,
  dc: texts(/!/),
  sqlite3: (args) =>
    args.some((a) => /^--?(?:init|cmd)$/.test(a))
      ? "it is told to run a file of commands"
      : texts(
          /^\s*\.(?!(?:tables|schema|index(?:es)?|indices|databases|mode|headers?|dump|width|stats|timer|show|nullvalue|separator)\b)|\b(?:edit|load_extension|readfile|writefile)\s*\(|\battach\b|\bvacuum\b[^;]*\binto\b/im,
        )(args),
  // `\\!` runs a command; `\\o`, `\\copy`, `\\i`, `\\w` and `\\g file` open a file.
  psql: (args) =>
    texts(
      /\\(?:!|copy|o(?:ut)?\b|i(?:r|nclude(?:_relative)?)?\b|w(?:rite)?\b|gx?\s*\S)|\bprogram\s*'/i,
    )(args) ||
    (names("--file --output --log-file", "foL", "cdFfhLoPpRTUv")(args) &&
      "it is told to run a file, or to write one"),
  mysql,
  mariadb: mysql,
};

/** Programs that take commands from what they are fed: `sqlite3 x.db <<<
 *  '.shell …'`. */
const TAKES_COMMANDS: ReadonlySet<string> = new Set([
  "sqlite3",
  "psql",
  "mysql",
  "mariadb",
  "dc",
  "redis-cli",
  "mongosh",
  "mongo",
]);

export function takesCommands(name: string): boolean {
  return TAKES_COMMANDS.has(name);
}
