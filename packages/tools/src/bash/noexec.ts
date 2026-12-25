import type { ShellNode } from "./read-line.js";
import { setSettings, shoptSettings } from "./shell-options.js";
import { ownCommands, programWords } from "./shell-takeover.js";

/**
 * The first command of a line that turns on bash's `noexec` (`set -n`,
 * `set -o noexec`, a cluster such as `-en`), as written; null when none
 * does (review 2026-11-10, ADR 0040 amendment 2026-11-18).
 *
 * In a shell that reads its commands from stdin, as the persistent shell
 * does, `noexec` makes bash read every later line and run none of them. The
 * harness's own closing lines are among them, so the call's end never
 * arrived: it waited out its whole timeout and the shell was replaced, with
 * every `cd` and variable the brief had set. Nothing can turn the option
 * off again (`set +n` is itself not run), so the line is refused before it
 * reaches the shell. `bash -n file` checks a script's syntax in a child
 * shell, which is what `set -n` is usually reached for.
 */
export function noexecCommand(root: ShellNode | null): string | null {
  const found = ownCommands(root).find((c) => {
    const [head, ...args] = programWords(c);
    return (
      (head?.text === "set" && setSettings(args).stops) ||
      (head?.text === "shopt" && shoptSettings(args).stops)
    );
  });
  return found?.text ?? null;
}
