import type { ReadCommand, ShellNode } from "./read-line.js";

/**
 * What a substitution puts into the line, when that is certain from the
 * command alone: whole numbers, or commits (ADR 0040 amendment 2026-12-24).
 *
 * The output of most commands can be anything, an option of the program it is
 * handed to included: `git grep $(cat notes) x` runs a program when `notes`
 * holds `-O./p.sh`. An allowed command therefore asks once an operand is a
 * substitution. A few outputs cannot surprise, and the lines that hold them
 * are everyday reads — `git log $(git merge-base main HEAD)..HEAD`,
 * `echo $(( $(date +%s) - start ))` — so those keep their verdict.
 *
 * - `number`: digits (with `date +%s%N`, a letter N on macOS). It cannot be
 *   a path or an option that matters, and arithmetic runs nothing for it.
 * - `id`: a commit's hash, or a revision the line itself spells (`git
 *   rev-parse` prints back what it does not know); or a date (`date +%F`).
 *   Never a branch or tag NAME read from the repository: such a name may
 *   start with `-`, and a repository someone else made can hold one.
 * - `name`: the same where what the line spells holds a `/`. For git it is a
 *   revision; anywhere else it may be a path.
 */
export function plainOutput(body: ShellNode): "number" | "id" | "name" | null {
  // Of a pipeline, only the last stage writes to the line.
  const last = body.kind === "pipe" ? body.stages.at(-1) : body;
  if (last?.kind !== "command") return null;
  const argv = literalWords(last.command);
  if (argv === null) return null;
  const [program, ...args] = argv;
  switch (program) {
    case "date": {
      if (args.filter((a) => a !== "-u").length !== 1) return null;
      const format = args.at(-1) ?? "";
      return /^\+(?:%\d?[sNYmdHMSju])+$/.test(format)
        ? "number"
        : /^\+%[FTRYmdHMS](?:%[FTRYmdHMS]|[-_.:T])*$/.test(format)
          ? "id"
          : null;
    }
    case "seq":
      return args.length > 0 && args.every((a) => /^-?\d+$/.test(a))
        ? "number"
        : null;
    case "nproc":
      return args.length === 0 ? "number" : null;
    case "wc":
      // With a file named, its name is printed too.
      return args.length === 1 &&
        /^(?:-[lwcm]|--(?:lines|words|bytes|chars))$/.test(args[0] as string)
        ? "number"
        : null;
    case "grep":
      // One input at most: with two, each count carries its file's name.
      return /^-[ivwxsEFGP]*c[ivwxsEFGP]*$/.test(args[0] ?? "") &&
        args.length >= 2 &&
        args.length <= 3 &&
        args.slice(1).every((a) => !a.startsWith("-"))
        ? "number"
        : null;
    case "git":
      return gitOutput(args);
    default:
      return null;
  }
}

/** A revision written out: a hash, a branch, `HEAD~2`, `v1.2^{commit}`. No
 *  range, no `REV:path`, nothing that starts like an option or a path. */
const REVISION = /^(?!.*\.\.)[A-Za-z0-9_@][\w./@{}^~-]*$/;

function gitOutput([command, ...args]: readonly string[]):
  | "number"
  | "id"
  | "name"
  | null {
  const revisions = (flags: RegExp, from = args): string[] | null => {
    const rest = from.filter((a) => !flags.test(a));
    return rest.every((a) => REVISION.test(a)) ? rest : null;
  };
  // Behind `--` stand the paths a commit has to touch.
  const dashes = args.indexOf("--");
  const inFront = dashes === -1 ? args : args.slice(0, dashes);
  switch (command) {
    case "merge-base":
      return (revisions(/^(?:-a|--all|--fork-point)$/)?.length ?? 0) > 0
        ? "id"
        : null;
    case "rev-parse": {
      const named = revisions(/^(?:--verify|-q|--quiet|--short(?:=\d+)?)$/);
      if (named === null || named.length === 0) return null;
      const prints = !args.some((a) => /^--(?:verify|short)/.test(a));
      return prints && named.some((a) => a.includes("/")) ? "name" : "id";
    }
    case "rev-list": {
      if (args.includes("--count")) {
        // Ranges are fine here: a number is printed whatever they name.
        return args.every(
          (a) => a === "--count" || /^[A-Za-z0-9_@][\w./@{}^~-]*$/.test(a),
        )
          ? "number"
          : null;
      }
      const flags =
        /^(?:-n1|-1|--max-count=1|--max-parents=0|--all|--first-parent)$/;
      return revisions(flags, inFront) !== null ? "id" : null;
    }
    case "log":
      return inFront.some((a) =>
        /^--(?:format|pretty)=(?:format:)?%[Hh]$/.test(a),
      ) &&
        revisions(
          /^(?:-n?1|--max-count=1|--(?:format|pretty)=(?:format:)?%[Hh])$/,
          inFront,
        ) !== null
        ? "id"
        : null;
    default:
      return null;
  }
}

/** Whether a substitution is `git rev-parse --show-toplevel` and nothing
 *  else. What it prints is a folder (`repositoryTop`), not one of these. */
export function printsRepositoryTop(body: ShellNode): boolean {
  return (
    body.kind === "command" &&
    literalWords(body.command)?.join(" ") === "git rev-parse --show-toplevel"
  );
}

/** The command's words when every one is written out, else null. */
function literalWords(command: ReadCommand): string[] | null {
  if (command.assigns.length > 0) return null;
  const out: string[] = [];
  for (const w of command.words) {
    if (w.literal === null || w.glob || w.brace) return null;
    out.push(w.literal);
  }
  return out.length === 0 ? null : out;
}
