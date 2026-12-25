import { binaryBasename } from "@herta/core";

/**
 * The programs that are shells, and what their words make them run. Its own
 * module: the argv classifier and the review floor both ask.
 */

/** Normalize an interpreter argv[0]: `C:\Windows\System32\cmd.exe` and `CMD`
 *  both classify as `cmd`, `python3.12` as `python3`. */
export const interpreterName = binaryBasename;

/** The shells whose `-c` body is read. An unknown one hid a block-tier
 *  body behind an ordinary ask (review 2026-11-05, G12). */
const SH_FAMILY: ReadonlySet<string> = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "mksh",
  "yash",
  "ash",
  "fish",
  "csh",
  "tcsh",
]);

/** Whether a program of this name reads commands from its input. */
export function isShellProgram(name: string): boolean {
  return SH_FAMILY.has(interpreterName(name));
}

/** bash's options that are words. It takes them with one dash too, and then
 *  `-norc` is no `-c`. */
const LONG_OPTIONS: ReadonlySet<string> = new Set([
  "debug",
  "debugger",
  "dump-po-strings",
  "dump-strings",
  "help",
  "login",
  "noediting",
  "noprofile",
  "norc",
  "posix",
  "pretty-print",
  "protected",
  "restricted",
  "verbose",
  "version",
  "wordexp",
]);
/** Those that take the next word. */
const LONG_WITH_FILE: ReadonlySet<string> = new Set(["init-file", "rcfile"]);
/** Shells that take the name behind `-o` from the same word. */
const GLUES_NAMES: ReadonlySet<string> = new Set([
  "zsh",
  "ksh",
  "mksh",
  "yash",
]);

export interface ShellCall {
  /** The text `-c` runs. */
  readonly command: string | null;
  /** The file it runs. With neither, it runs its input. */
  readonly script: string | null;
  /** A here-string put on its input. */
  readonly input: string | null;
}

/**
 * What the words of a shell make it run. They are read as the shell reads
 * them: `-o` takes the next word. `bash -o pipefail -c '…'` was taken to run
 * a command called `pipefail`, `bash --norc -c '…'` to run none, and in both
 * the body went unread (2026-12-24).
 */
export function shellCall(argv: readonly string[]): ShellCall {
  const name = interpreterName(argv[0] ?? "");
  // A shell also takes its script on STDIN, and `<<<` puts a string there:
  // `bash <<< 'rm -rf /'` runs exactly what `bash -c` would (red team round 3).
  const at = argv.indexOf("<<<");
  const input = at === -1 ? null : (argv[at + 1] ?? null);
  const args = argv.filter(
    (_, i) => i > 0 && (at === -1 || i < at || i > at + 1),
  );

  let takesCommand = false;
  let readsInput = false;
  let i = 0;
  for (; i < args.length; i += 1) {
    const a = args[i] as string;
    if (a === "-" || a === "--") {
      i += 1;
      break;
    }
    if (!/^[-+]./s.test(a)) break;
    const long = a.replace(/^--?/, "");
    if (LONG_WITH_FILE.has(long)) {
      i += 1;
      continue;
    }
    if (LONG_OPTIONS.has(long)) continue;
    // fish spells them out, and takes a value behind a `=`.
    const spelled = /^--(?:init-)?command(?:=([\s\S]*))?$/.exec(a);
    if (spelled !== null) {
      if (spelled[1] !== undefined)
        return { command: spelled[1], script: null, input };
      takesCommand = true;
      continue;
    }
    if (a.startsWith("--")) continue;
    for (let j = 1; j < a.length; j += 1) {
      const letter = a[j] as string;
      if (letter === "c" || (letter === "C" && name === "fish"))
        takesCommand ||= a.startsWith("-");
      if (letter === "s") readsInput ||= a.startsWith("-");
      if (letter !== "o" && letter !== "O") continue;
      if (GLUES_NAMES.has(name) && j + 1 < a.length) break;
      i += 1;
    }
  }
  const operand = args[i] ?? null;
  return {
    command: takesCommand ? operand : null,
    script: takesCommand || readsInput ? null : operand,
    input,
  };
}
