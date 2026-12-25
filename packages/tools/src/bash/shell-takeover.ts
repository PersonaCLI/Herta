import {
  type Piece,
  piecesOf,
  type ReadCommand,
  type Redirect,
  type ShellNode,
  visitShell,
} from "./read-line.js";
import { optionsOf } from "./shell-options.js";

/**
 * The first `exec` of a line that would take the persistent shell over, as
 * written, and how; null when none would (ADR 0040 amendment 2026-11-19).
 *
 * Measured on the real shell (2026-11-19): `exec <program>` replaces the
 * shell with the program. `exec bash` ended it at once, and `exec sleep 30`
 * held the call until its timeout; either way every `cd` and variable the
 * brief had set was gone. `exec >file` moved the shell's own output for the
 * rest of the session, the harness's end-of-call line with it, so the call
 * waited out its timeout. `exec 2>file`, `exec 3>file` and `exec <file`
 * left the shell working, and are not refused; nor is one in a shell of its
 * own, `(cd app && exec npm start)`.
 */
export function execTakesOverShell(
  root: ShellNode | null,
): { readonly command: string; readonly replaces: boolean } | null {
  for (const c of ownCommands(root)) {
    const [head, ...args] = programWords(c);
    if (head?.text !== "exec") continue;
    if (optionsOf(args, "cla:").rest.length > 0)
      return { command: c.text, replaces: true };
    if (c.redirects.some(movesStdout))
      return { command: c.text, replaces: false };
  }
  return null;
}

/** `>f`, `1>f`, `>>f`, `&>f`, `>&2`, `1>&-`: descriptor 1 goes elsewhere. A
 *  named descriptor (`{fd}>f`) and 0 or 2 do not. */
const movesStdout = ({ fd, name, op }: Redirect): boolean =>
  name === null && (fd === "1" || (fd === null && /^[>&]/.test(op)));

/** What has a shell of its own: nothing in it reaches the persistent one. */
const OWN_SHELL: ReadonlySet<ShellNode["kind"]> = new Set([
  "subshell",
  "background",
  "coproc",
]);

/** The commands the persistent shell runs itself, a function's included: it
 *  may be called there; and the last of a pipe, which an earlier `shopt -s
 *  lastpipe` hands to it. */
export function ownCommands(root: ShellNode | null): ReadCommand[] {
  const out: ReadCommand[] = [];
  visitShell(root, {
    node: (n) => {
      if (n.kind !== "pipe") return !OWN_SHELL.has(n.kind);
      out.push(...ownCommands(n.stages.at(-1) ?? null));
      return false;
    },
    command: (c) => out.push(c),
    run: (r) => r.inShell,
  });
  return out;
}

/** A command's words from its program on: `command` and `builtin` run what
 *  stands behind them (`command -v` only says where that is). */
export function programWords(c: ReadCommand): readonly Piece[] {
  let words: readonly Piece[] = piecesOf(c.text).words;
  while (words[0]?.text === "command" || words[0]?.text === "builtin") {
    const { found, rest } = optionsOf(words.slice(1), "pvV");
    words = found.some((o) => o.letter !== "p") ? [] : rest;
  }
  return words;
}
