import { spawn } from "node:child_process";
import { childProcessEnv } from "../child-env.js";
import type { Reading } from "./read-line.js";

/** Why bash would run nothing of a command. */
export interface Refusal {
  /** The text ends inside something, so the shell would wait for the rest;
   *  otherwise bash finds a mistake in its syntax. */
  readonly unfinished: boolean;
  /** bash's own first words about it. */
  readonly said: string;
  /** The mistake may be syntax this bash is too old for. */
  readonly newer?: true;
}

/**
 * What bash's own parser says against text the harness could not read to its
 * end (ADR 0040 amendments 2026-11-19 and 2026-12-24); null when bash can run
 * it.
 *
 * The persistent shell reads its commands from stdin and stdin stays open.
 * A quote that is never closed, or a heredoc whose terminator never comes,
 * swallowed the harness's own closing lines, and the call waited out its
 * timeout and lost the shell with every `cd` and variable the brief had set
 * (measured 2026-11-19: `echo "x`, `echo 'x`, `cat <<EOF` with no `EOF`). A
 * mistake in the syntax loses the shell as well: it stops at once. Neither
 * runs anything, so neither is worth a card, and neither is sent.
 *
 * `bash -n` decides, never a guess: it reads the text to its end and runs
 * nothing. It costs a process start, so it runs only for text `readShell`
 * gave up on, and on macOS for text its own bash 3.2 may be too old for
 * (2026-12-25: `|&`, `&>>`, `;&`, `coproc` and `[[ -v x ]]` are mistakes in
 * the syntax there, and each would end the shell). If bash cannot be asked
 * (it fails to start, or takes longer than `timeoutMs`), nothing is refused.
 *
 * bash's silence is not yet "whole" (2026-12-19). The warning for a heredoc
 * that ends with the input came with bash 4.0; an older bash takes the end of
 * input for the terminator and says nothing, and macOS's own `/bin/bash` is
 * 3.2. There the heredoc case went through unrefused and held the call
 * (0.2.0's first mac-build). So when bash has nothing to say it is asked once
 * more, with a line after the text that no shell can read as a command
 * (`PROBE`). Whole text leaves that line to be read as one, and bash objects
 * to it. Text that is still open takes the line for its own, as it would take
 * the harness's closing lines, and bash is silent again: unfinished, on every
 * version. A bash that warned the first time is never asked twice.
 */
export async function refusedByBash(
  { text, unread, newer }: Reading,
  bashPath: string,
  timeoutMs = 5_000,
  ask: AskBash = bashParse,
): Promise<Refusal | null> {
  if (unread === null && !newer) return null;
  const said = await ask(text, bashPath, timeoutMs);
  if (said === null) return null;
  const lines = said.split("\n");
  const open = lines.find((l) => INCOMPLETE.test(l));
  if (open !== undefined) return { unfinished: true, said: words(open) };
  const wrong = lines.find((l) => AT_A_LINE.test(l));
  if (wrong !== undefined)
    return {
      unfinished: false,
      said: words(wrong),
      ...(newer ? { newer } : {}),
    };
  const probed = await ask(`${text}\n${PROBE}`, bashPath, timeoutMs);
  return probed !== null && !probed.split("\n").some((l) => AT_A_LINE.test(l))
    ? { unfinished: true, said: SWALLOWED }
    : null;
}

/** How a refusal is told: its code, what happened, and the way out. */
export function refusalOf({ unfinished, said, newer }: Refusal): {
  readonly code: "bash_unfinished" | "bash_syntax";
  readonly message: string;
  readonly suggestion: string;
} {
  return unfinished
    ? {
        code: "bash_unfinished",
        message: `The command is unfinished (bash: ${said}): this shell would wait for the rest and the call could never end.`,
        suggestion:
          "Close the quote or the block, or end the heredoc with its terminator alone on its own line.",
      }
    : {
        code: "bash_syntax",
        message: `bash cannot read the command (${said}): it would run none of it, and this shell would end.`,
        suggestion: newer
          ? "This may be macOS's own bash 3.2, which has no `|&`, `&>>`, `;&`, `coproc`, `[[ -v x ]]` or `[[ x == @(a|b) ]]`. Write `2>&1 |` for `|&` and `>> file 2>&1` for `&>> file`."
          : "Correct the syntax and send the command again. `bash -n <file>` checks a script without running it.",
      };
}

/** How bash is asked: the text to parse, the program, the time it may take;
 *  what it wrote to stderr, or null when it could not be asked. A parameter
 *  so a test can stand in for a bash that does not warn. */
export type AskBash = (
  text: string,
  bashPath: string,
  timeoutMs: number,
) => Promise<string | null>;

/** A line no shell reads as a command where one may begin: a syntax error
 *  after whole text, part of the body after text still open. */
const PROBE = ")";

/** What is reported when bash itself had no words for it: the wording of
 *  the warning a newer bash gives. */
const SWALLOWED = "here-document delimited by end-of-file";

/** What `bash -n` says when the text ends inside something: an open quote,
 *  an unterminated heredoc (a warning, exit 0), a construct left open. */
const INCOMPLETE =
  /unexpected EOF while looking for matching|unexpected end of file|delimited by end-of-file/;

/** It names the line of the text it speaks of; what else it may print is its
 *  own (a locale it does not know). */
const AT_A_LINE = /^.*?: line \d+: /;

const words = (line: string): string => line.replace(AT_A_LINE, "").trim();

/** `bash -n` over the text: what it wrote to stderr, or null when it could
 *  not be asked. Never rejects. */
export function bashParse(
  command: string,
  bashPath: string,
  timeoutMs: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bashPath, ["-n"], {
        stdio: ["pipe", "ignore", "pipe"],
        // Its words are looked for below: in English, whatever the user's.
        env: { ...childProcessEnv(), LC_ALL: "C" },
        windowsHide: true,
      });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      done(null);
    }, timeoutMs);
    let err = "";
    child.stderr?.on("data", (d: Buffer) => {
      err += d.toString("utf8");
    });
    child.on("error", () => done(null));
    child.on("close", () => done(err));
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(`${command}\n`);
  });
}
