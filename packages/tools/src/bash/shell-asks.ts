import type { Verdict } from "../run-command/classifier.js";
import { CHANGES_READING, STEERS_LATER } from "../run-command/review-floor.js";

/** The asks the shell lane raises itself, and the block that ends a line. */
export type Ask = Extract<Verdict, { kind: "ask" }>;

/** Ends the walk: some command must not run, whoever approves it. */
export class Blocked extends Error {
  constructor(readonly verdict: Extract<Verdict, { kind: "block" }>) {
    super(verdict.reason);
  }
}

export function block(reason: string): never {
  throw new Blocked({ kind: "block", code: "command_blocked", reason });
}

export function ask(code: string, risk: Ask["risk"], reason: string): Ask {
  return { kind: "ask", risk, code, reason };
}

/** A word for the card: what a substitution prints reads `$(…)`, a number
 *  that is known to be one `<number>` (`kill $PID`), and `${…}` outside
 *  quotes as it is, without the marks the reader gives it. */
export function show(text: string): string {
  return text
    .replaceAll(/\$"(\$\{[^"]*)"/g, "$1")
    .replaceAll("__SUBST_NUM__", "<number>")
    .replaceAll(/__SUBST(?:_ONE|_ID|_NAME)?__/g, "$(…)");
}

/** The env-key rule is the command env ALLOW-list (`run-command/
 *  env-guard.ts`, fail closed): a key that is not on it asks — the user
 *  sees `FOO=bar cmd` and decides. */
export function envAsk(verb: string, key: string, steers = false): Ask {
  return ask(
    "command_ask_env",
    "workspace_write",
    `${verb} the environment variable ${key}${steers ? `, ${STEERS_LATER}` : ""} (not on the command env allow-list — review it)`,
  );
}

/** A `cd` that leaves the workspace. WRITE risk and its own class
 *  (2026-08-17): everything later on the line may read OR write outside the
 *  workspace — the permission lab saw `cd .. && cp -r ws ws-copy` labelled by
 *  its `cp` ("filesystem operation") with the escape only in the raw reason.
 *  As a write-tier ask it competes for the top label and reads as what it
 *  is. */
export function cdAsk(
  target: string,
  how: "leaves" | "by a link" | "nobody knows" = "leaves",
): Ask {
  const shown = show(target);
  return ask(
    "command_ask_cwd_escape",
    "workspace_write",
    how === "nobody knows"
      ? `cd may leave the workspace: the line does not show where ${shown} leads — later relative paths would resolve there`
      : `cd leaves the workspace${how === "by a link" ? " through a link" : ""}: ${shown} — later relative paths would resolve outside it`,
  );
}

export function readerAsk(reason: string): Ask {
  return ask("command_ask_reader_path", "workspace_read", reason);
}

export function unresolved(reason: string): Ask {
  return ask("command_ask_unresolved", "workspace_write", reason);
}

/** For the owner alone (`bodyUnreadable`): what runs cannot be read before
 *  it does. The reason must say so in that function's words. */
export function opaque(
  reason: string,
  risk: Ask["risk"] = "workspace_destructive",
): Ask {
  return ask("command_ask_opaque", risk, reason);
}

/** bash evaluates a value nobody has read. What the line itself does is
 *  shown, and only a hostile value would add to it, as in `git grep $(…)`: a
 *  review may answer, where a body nobody can read is the owner's alone. */
export function evaluates(what: string): Ask {
  return unresolved(
    `${what}: a value such as a[$(cmd)] would run that command — review it`,
  );
}

export function changesReading(what: string): Ask {
  return opaque(`${what} ${CHANGES_READING}`);
}
