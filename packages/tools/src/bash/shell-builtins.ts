import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { landingOf } from "../links.js";
import {
  hertaStateWriteDenial,
  staysInside,
  workspaceSpelling,
} from "../path-safety.js";
import {
  HARNESS_STATE_ASK_CODE,
  selfKillVerdict,
} from "../run-command/classifier.js";
import { steersLater } from "../run-command/env-guard.js";
import {
  ASSEMBLED,
  CHANGES_READING,
  COMPUTED,
  UNREADABLE,
} from "../run-command/review-floor.js";
import type { Judgement } from "./command-judge.js";
import { canEnter, matchesOf } from "./glob-names.js";
import { printsRepositoryTop } from "./plain-output.js";
import { holdsSubstitution, type Piece, SUBST } from "./read-line.js";
import {
  ask,
  Blocked,
  block,
  cdAsk,
  changesReading,
  evaluates,
  opaque,
  show,
  unresolved,
} from "./shell-asks.js";
import {
  isSeveral,
  isUnknown,
  type Options,
  optionsOf,
  type ShellSettings,
  setSettings,
  shoptSettings,
} from "./shell-options.js";
import {
  cdReachesHarnessState,
  climbsByPattern,
  homeNativeOf,
  kernelPathOf,
  placeOf,
  repositoryTop,
  type ShellClassifyOpts,
  targetOf,
  untoldDenial,
} from "./shell-targets.js";
import type { Effect, Place } from "./shell-walk.js";

/**
 * bash's builtins, each judged by its own options and operands (ADR 0045's
 * inversion; ADR 0040 amendment 2026-12-24).
 *
 * One allows when it runs nothing, assigns no variable a later program reads,
 * and evaluates no value the line does not show. bash has more ways to do
 * each than the names suggest: a variable's NAME may carry a subscript, and
 * `$(…)` in one runs, quoted or not (`read 'a[$(cmd)]'`); `[[ $x -eq 1 ]]`
 * evaluates the value of `x`; `[ $x ]` takes operators from it; `printf %n`
 * assigns. What a word holds that nobody can tell is an ask, never a guess.
 *
 * Anything added here must hold to that in ALL its forms, not just the common
 * one: every builtin bypass of the 2026-08 sweeps arrived as an option nobody
 * had modelled.
 */
export type Builtin = (
  j: Judgement,
  args: readonly Piece[],
  name: string,
) => Effect | undefined;

/** `NAME=`, `NAME+=`, `NAME[…]=`, however the word was quoted. */
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)(?:\[([^\]]*)\])?\+?=([\s\S]*)$/;

const has = ({ found }: Options, letters: string, on = true): boolean =>
  found.some((o) => letters.includes(o.letter) && o.on === on);

const valuesFor = ({ found }: Options, letter: string): Piece[] =>
  found.flatMap((o) =>
    o.letter === letter && o.value !== null ? [o.value] : [],
  );

/** The words behind its options, less the one `Judgement.options` asked
 *  about. */
const restOf = ({ rest, unsure }: Options): Piece[] =>
  rest.filter((w) => w !== unsure);

/** The word that may hold options and more, unless it is the first one behind
 *  them, which the caller looks at itself. */
const hiddenIn = ({ rest, unsure }: Options): Piece | null =>
  unsure === rest[0] ? null : unsure;

const inert: Builtin = () => undefined;

/** Inert with the options it has today, whichever they are. */
const inertWith =
  (spec: string): Builtin =>
  (j, args, name) => {
    j.options(name, args, spec, { told: true });
    return undefined;
  };

// ───────────────────────── the shell itself ─────────────────────────

/** The settings by which a pattern matches more than it does without them. */
const MATCHES_MORE: Readonly<Record<string, string>> = {
  dotglob:
    "a pattern matches hidden names too, .env among them — ls -A lists them without it",
  nocaseglob: "a pattern matches names in upper and lower case alike",
};

const settings = (j: Judgement, name: string, s: ShellSettings): undefined => {
  if (s.dumps) j.dumps(name);
  if (s.exports)
    j.ask(
      ask(
        "command_ask_env",
        "workspace_write",
        `${name} -a exports every variable assigned after it, for the rest of the session — a later assignment would reach the programs that run`,
      ),
    );
  if (s.live) j.ask(changesReading(`${name} with an option from a value`));
  const changes = s.changes.filter((c) => c !== "globstar");
  const more = changes.map((c) =>
    Object.hasOwn(MATCHES_MORE, c) ? MATCHES_MORE[c] : undefined,
  );
  if (changes.length > 0)
    j.ask(
      more.every((m) => m !== undefined)
        ? opaque(
            `${name} (${changes.join(", ")}) ${CHANGES_READING}: ${more.join("; ")}`,
            "workspace_write",
          )
        : changesReading(`${name} (${changes.join(", ")})`),
    );
  // It adds to what a pattern reads, and to nothing a line runs or writes.
  if (changes.length < s.changes.length)
    j.ask(
      unresolved(
        `${name} (globstar) makes ** reach every folder below, in each later command too — find . -name lists them without it`,
      ),
    );
  return undefined;
};

const exit: Builtin = (j, args) =>
  // With a word that is no number bash complains and goes on.
  (args.length === 0 || (args.length === 1 && j.isNumber(args[0]))) &&
  j.cannotFail
    ? { ends: "shell" }
    : undefined;

const leavesLoop =
  (ends: "break" | "continue"): Builtin =>
  (_j, args) => ({
    ends: args.length === 0 || args[0]?.text === "1" ? ends : "leaves",
  });

/** `enable -n echo` makes a program of `echo`; `bind -x` runs commands. */
const rebinds: Builtin = (j, args, name) => {
  if (args.length > 0)
    j.ask(changesReading(`${name} ${args.map((w) => show(w.text)).join(" ")}`));
  return undefined;
};

/** `trap ACTION SIGSPEC`: the shell runs ACTION later, and the persistent
 *  shell DOES exit, so `trap 'rm -rf /' EXIT` was a real deferred payload
 *  sitting behind an allow (codex study 2026-08-24). */
const trap: Builtin = (j, args, name) => {
  const options = j.options(name, args, "lpP", { told: true });
  const [action, ...signals] = options.rest;
  const runs = (w: Piece): void =>
    j.ask(opaque(`trap runs ${show(w.text)} later, ${ASSEMBLED}`));
  const hidden = hiddenIn(options);
  if (hidden !== null) runs(hidden);
  // `-p` prints. One word alone, a number in front, `-` and `''` take a trap
  // away or ignore the signal.
  if (has(options, "lpP") || action === undefined) return undefined;
  if (j.unsure(action)) {
    runs(action);
    return undefined;
  }
  if (signals.length === 0 || /^(?:-|\d+|\s*)$/.test(action.text))
    return undefined;
  const often = signals.some((s) => j.unsure(s) || !AT_THE_END.test(s.text));
  j.keeps(action.text, `trap ${action.text}`, often ? "often" : "later");
  return undefined;
};

/** The signals that end a shell. Any other may come at any time, as `CHLD`
 *  does behind every program. */
const AT_THE_END = /^(?:(?:SIG)?(?:EXIT|HUP|INT|QUIT|TERM)|0|1|2|3|15)$/i;

/** `alias name=value` stores command text the shell substitutes later, once
 *  aliases are on. */
const alias: Builtin = (j, args, name) => {
  const options = j.options(name, args, "p", { told: true });
  const hidden = hiddenIn(options);
  for (const w of hidden === null ? options.rest : [hidden, ...options.rest]) {
    const eq = w.text.indexOf("=");
    if (j.unsure(w))
      j.ask(opaque(`alias keeps ${show(w.text)}, a command ${ASSEMBLED}`));
    else if (eq > 0 && w.text.slice(eq + 1).trim() !== "")
      j.keeps(w.text.slice(eq + 1), `alias ${w.text}`, null);
  }
  return undefined;
};

/** `command` and `builtin` run the command behind them, so the tier is that
 *  command's. (`sudo`, `env`, `timeout` and friends are deliberately NOT
 *  here: peeling them at this tier would turn `sudo npm test` into a silent
 *  allow. They keep asking; the BLOCK scan peels them.) */
const peeled: Builtin = (j, args, name) => {
  const spec = name === "command" ? "pvV" : "";
  const options = j.options(name, args, spec, { told: true });
  const hidden = hiddenIn(options);
  if (hidden !== null)
    j.ask(
      opaque(
        `${name} takes its options from ${show(hidden.text)}, and with them the command it runs, ${COMPUTED}`,
      ),
    );
  if (!has(options, "vV")) return j.runs(options.rest);
  // `command -v git` asks WHERE git is; it runs nothing.
  for (const w of options.rest) j.connects(w);
  return undefined;
};

const type: Builtin = (j, args, name) => {
  for (const w of j.options(name, args, "afptP", { told: true }).rest)
    j.connects(w);
  return undefined;
};

const jobs: Builtin = (j, args, name) => {
  const options = j.options(name, args, "lnprsx", { told: true });
  if (options.unsure !== null)
    j.ask(
      opaque(
        `${name} may take ${show(options.unsure.text)} for -x and a command, ${ASSEMBLED}`,
      ),
    );
  return has(options, "x") ? j.runs(options.rest) : undefined;
};

const runsText: Builtin = (j, args, name) => {
  j.setsAnything();
  if (name === "eval") {
    j.ask(opaque(`eval runs a command ${ASSEMBLED} — review it`));
    return undefined;
  }
  // `exec` names what it runs, and a kill aimed at the app is refused
  // through it too (review 2026-11-05).
  if (name === "exec" && j.opts.host !== undefined) {
    const self = selfKillVerdict(
      ["exec", ...args.map((w) => w.text)],
      j.opts.host,
    );
    if (self?.kind === "block") throw new Blocked(self);
  }
  j.ask(
    ask(
      "command_ask_interpreter",
      "workspace_write",
      `${name} runs text the harness cannot classify — review it`,
    ),
  );
  return undefined;
};

/** `hash -p FILE NAME` points NAME at FILE for the rest of the session, so a
 *  later allow-tier `git` runs whatever was planted, as a function of that
 *  name does. */
const hash: Builtin = (j, args, name) => {
  const options = j.options(name, args, "dlp:rt");
  if (has(options, "p"))
    j.ask(
      changesReading(
        `hash -p gives a command's name to ${show(valuesFor(options, "p")[0]?.text ?? "a file")}, and that`,
      ),
    );
  return undefined;
};

/** `history -w FILE` and `-a` write it, `-r` and `-n` read it. Without a name
 *  it is the one in HISTFILE. */
const history: Builtin = (j, args, name) => {
  const options = j.options(name, args, "acd:npsrw");
  const file = options.rest[0] ?? targetOf("$HISTFILE");
  if (has(options, "aw")) j.writes(file, `${name} writes`);
  else if (has(options, "nr")) j.reads(file);
  return undefined;
};

const fc: Builtin = (j, args) => {
  const options = optionsOf(args, "e:lnrs");
  if (has(options, "l") && options.unsure === null) return j.asProgram();
  j.ask(opaque(`fc runs a command of the history again, ${ASSEMBLED}`));
  return undefined;
};

/** Completion runs the text it is given for `-C`, `-F` and `-W`. */
const completes: Builtin = (j, args, name) => {
  const options = optionsOf(args, "abcdefgjko:prsuvA:G:W:P:S:X:F:C:V:DEI");
  if (options.unsure !== null || has(options, "CFW"))
    j.ask(opaque(`${name} completes from text that is a command ${ASSEMBLED}`));
  j.names(valuesFor(options, "V"), name, "assigns", "listed");
  return j.asProgram();
};

// ───────────────────────── directories ─────────────────────────

/** Folders `pushd` put aside that are kept in mind. Below them lies what
 *  nobody knows, as below those of an earlier call. */
const MAX_STACK = 32;
/** No folder of a project has a longer name: `cd src; cd src; …` is followed
 *  as far as this. Past it no place is looked at, and only the owner answers. */
const MAX_DIR = 1000;
/** Folders a pattern may stand for that a `cd` is followed into. */
const MAX_ENTERED = 12;

/** To a folder an earlier call put aside. Only what runs there asks: after its
 *  last command the shell is moved back when it stands outside. */
const backTo = (j: Judgement): Effect => ({
  places: [{ ...j.scene.place, elsewhere: true }],
});

const enters = (j: Judgement, place: Place): Effect => ({
  places: [place],
  mayFail: !(canEnter(place.dir) && j.cannotFail),
});

/** Out of the workspace, to `dir` when that can be told: what follows on the
 *  line is then judged from there. */
function leaves(
  j: Judgement,
  target: string,
  dir: string | null = null,
): Effect | undefined {
  j.ask(cdAsk(target, dir === null ? "nobody knows" : "leaves"));
  return dir === null ? undefined : { places: [{ ...j.scene.place, dir }] };
}

const cd: Builtin = (j, args, name) => {
  const { opts } = j;
  const { place } = j.scene;
  const pushes = name === "pushd";
  // `cd -P /c/Users/victim` once took "-P" for the target, a folder of the
  // workspace (red team 2026-08-24).
  const options = j.options(name, args, pushes ? "n" : "LPe@", {
    told: true,
  });
  const target = options.rest[0];
  if (options.unsure !== null) {
    const top = options.unsure === target ? topIn(target, j) : null;
    if (top === null) return leaves(j, options.unsure.text);
    // Where git finds a fault it prints nothing, and `cd ""` stays.
    const there = cd(j, [{ ...options.unsure, text: top, live: false }], name);
    return { ...there, places: [...(there?.places ?? []), place] };
  }
  if (options.rest.length > 1 && options.rest.some((w) => w.glob))
    return cdToOneOf(j, options.rest, name);
  if (pushes) {
    const [top, ...below] = place.stack;
    if (target === undefined && top !== undefined && args.length === 0)
      return enters(j, { dir: top, stack: [place.dir, ...below] });
    if (
      target === undefined ||
      has(options, "n") ||
      /^[-+]\d+$/.test(target.text)
    )
      return backTo(j);
  }
  if (target === undefined) return leaves(j, "(home)", opts.home ?? homedir());
  // An error, or where the shell stands already.
  if (target.text === "") return undefined;
  const native = homeNativeOf(target, opts);
  if (native !== null && native.length > MAX_DIR) {
    j.ask(
      opaque(
        `the line changes folder more often than is followed: it ${UNREADABLE}`,
      ),
    );
    return undefined;
  }
  // Into the harness's own state by a spelling the checks below do not
  // place: the home's `.herta` (`cd ~/.herta`, an absolute path, a pattern),
  // or the workspace's through a pattern. `cd .h* && echo x >
  // permissions.json` asked as an ordinary write, which automatic review
  // answers or lets run (2026-11-12).
  const intoState = cdReachesHarnessState(target, opts);
  const state = (into: string): void =>
    j.ask(
      ask(
        HARNESS_STATE_ASK_CODE,
        "workspace_write",
        `${name} into ${into}; every relative path after it lands there`,
      ),
    );
  if (intoState) state("the harness's own state (.herta)");
  // `cd link$((4+1))`: a number is no path anybody can look at.
  if (
    native === null ||
    target.text === "-" ||
    holdsSubstitution(target.text)
  ) {
    if (intoState) return undefined;
    // `/usr` has no native spelling on Windows: somewhere else, for sure.
    const elsewhere = /^[\\/]/.test(target.text) && !isUnknown(target);
    return leaves(j, target.text, elsewhere ? resolve(target.text) : null);
  }
  let found: readonly string[] = [native];
  if (target.glob) {
    // The one directory there is by that pattern, one of a few (`for d in
    // packages/*/; do (cd "$d" && ls); done`), or nobody knows.
    const matches = matchesOf(native);
    found = matches?.paths ?? [];
    const few =
      found.length <= MAX_ENTERED &&
      matches?.apart.length === 0 &&
      !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(target.text);
    if (
      (found.length !== 1 && (found.length === 0 || !few)) ||
      climbsByPattern(target, opts)
    )
      return intoState ? undefined : leaves(j, target.text);
  }
  // Where a folder it names is not there, bash goes behind the link instead:
  // `cd link/../x` (2026-12-24).
  const behind = kernelPathOf(target.text, opts);
  const dirs =
    behind === null
      ? found
      : has(options, "P")
        ? [behind]
        : j.nothingAsked && entersAsWritten(target.text, opts)
          ? found
          : [...found, behind];
  const stack = pushes
    ? [place.dir, ...place.stack].slice(0, MAX_STACK)
    : place.stack;
  const untold = untoldDenial(target, opts);
  if (untold !== null) block(`${name} ${untold}`);
  const places: Place[] = [];
  let leaving = false;
  for (const dir of dirs) {
    const inside = workspaceSpelling(opts.workspaceRoot, dir);
    // It is a link, or lies behind one, that leads out of the workspace.
    const byLink = inside !== null && !staysInside(opts.workspaceRoot, inside);
    places.push({ dir: inside ?? dir, stack });
    if (inside === null || target.text.startsWith("~") || byLink) {
      const led = byLink || dir === behind;
      if (led) j.leadsTo(target.text, landingOf(dir));
      if (!intoState && !leaving)
        j.ask(cdAsk(target.text, led ? "by a link" : "leaves"));
      leaving = true;
    }
    // The shell keeps that directory for the calls that follow. The owner's
    // alone, never reviewed (release review 2026-10-22: `cd .herta` ran with
    // no card, and what ran from there named no `.herta`).
    else if (
      !intoState &&
      hertaStateWriteDenial(opts.workspaceRoot, inside) !== null
    )
      state(".herta — the harness's own state");
  }
  return leaving
    ? { places }
    : { places, mayFail: !(dirs.every(canEnter) && j.cannotFail) };
};

/** Of several words `cd` takes none, or an old bash the first. A pattern may
 *  leave any one of them: `cd {x*,.herta}` under `nullglob` (2026-12-25). */
function cdToOneOf(
  j: Judgement,
  words: readonly Piece[],
  name: string,
): Effect | undefined {
  if (words.length > MAX_ENTERED)
    return leaves(j, words.map((w) => w.text).join(" "));
  const dashes = { text: "--", live: false, glob: false, brace: false };
  const there = words.flatMap(
    (w) => cd(j, [{ ...w, ...dashes }, w], name)?.places ?? [],
  );
  return { places: [...there, j.scene.place] };
}

/** Whether every folder a `cd` names is there as it is written, the ones in
 *  front of a `..` too: bash looks at each before it takes it away. */
function entersAsWritten(word: string, opts: ShellClassifyOpts): boolean {
  const names = word.split(/[\\/]/);
  const climbs = names.indexOf("..");
  const first = climbs === -1 ? names.length : climbs;
  const front = names.slice(0, first).join("/");
  let at = placeOf(front || (/^[\\/]/.test(word) ? "/" : "."), opts);
  if (at === null) return true;
  for (const name of names.slice(first)) {
    if (name === "..") {
      if (!canEnter(at)) return false;
      at = dirname(at);
    } else at = join(at, name);
  }
  return canEnter(at);
}

/** The folder of `"$(git rev-parse --show-toplevel)"`, the everyday way back
 *  up; null for any other word, or where the harness cannot tell. */
function topIn(target: Piece, j: Judgement): string | null {
  const [run, ...others] = j.substitutions;
  return target.text === SUBST &&
    run !== undefined &&
    others.length === 0 &&
    printsRepositoryTop(run.body)
    ? repositoryTop(j.scene.place.dir)
    : null;
}

const popd: Builtin = (j, args) => {
  const [top, ...below] = j.scene.place.stack;
  return args.length > 0 || top === undefined
    ? backTo(j)
    : enters(j, { dir: top, stack: below });
};

const dirs: Builtin = (j, args, name) =>
  has(j.options(name, args, "clpv"), "c")
    ? { places: [{ ...j.scene.place, stack: [] }] }
    : undefined;

// ───────────────────────── variables ─────────────────────────

const declares: Builtin = (j, args, name) => {
  const exports = name === "export";
  const readonly = name === "readonly";
  const plus = !exports && !readonly;
  const options = j.options(
    name,
    args,
    exports ? "fnp" : readonly ? "aAfp" : "aAcfFgGiIlnprtux",
    { plus },
  );
  const rest = restOf(options);
  const functions = has(options, "fF");
  if (rest.length === 0 && !functions) {
    if (options.unsure === null) j.dumps(name);
    return undefined;
  }
  // `-p` prints the names it is given, `-f` functions.
  if (has(options, "p") || (functions && !exports)) return undefined;
  if (functions) {
    j.env("exports", `${rest[0]?.text ?? ""} (a function)`);
    return undefined;
  }
  // `-i` evaluates every later value, `-n` makes a name of it, and what is
  // `-r` keeps its old value when a line gives it a new one.
  for (const letter of ["i", "n", "r"])
    if (!exports && has(options, letter))
      j.ask(changesReading(`${name} -${letter}`));
  for (const letter of ["l", "u", "c"])
    if (has(options, letter))
      j.ask(
        unresolved(
          `${name} -${letter} changes every value the variable is given later — review it`,
        ),
      );
  const lists = has(options, "aA");
  const verb = exports || has(options, "x") ? "exports" : "sets";
  for (const w of rest) {
    const [, key, subscript, value = ""] = ASSIGNMENT.exec(w.text) ?? [];
    if (key === undefined) {
      const known = j.nameIn(w, name);
      if (known === null) continue;
      if (readonly && !j.isListed(known))
        j.ask(changesReading(`readonly ${known}`));
      // The variable's CURRENT value reaches every later program (review
      // 2026-11-10), or stops reaching it.
      if (exports ? has(options, "n") : has(options, "x", false))
        j.drops(known, "stops exporting");
      else if (exports || has(options, "x"))
        j.assign(known, null, "exports", "listed");
      continue;
    }
    if (subscript !== undefined) j.subscript(subscript);
    const unknown = isUnknown(w) && !j.provesNumber(value);
    // `declare -a 'a=($(cmd))'` reads the text as a list and expands it; so
    // does `declare a=$x` once `a` is an array. What `local` makes is new,
    // and none unless the line makes it one.
    const list = value.startsWith("(") && value !== "(…)";
    const mayBeList = name === "local" ? j.isListName(key) : plus;
    if (!exports && (list || (unknown && (mayBeList || lists)))) {
      j.ask(evaluates(`${name} may read ${show(w.text)} as a list`));
      j.hidden(value);
    } else if (unknown && j.isCut(w))
      j.ask(
        evaluates(`${name} takes every word of ${show(w.text)} for a name`),
      );
    if (readonly && !j.isListed(key) && !j.provesNumber(value))
      j.ask(changesReading(`readonly ${key}`));
    j.gives(key, w, value);
    j.assign(key, null, verb, "listed", {
      steers: steersLater(key, w.live || w.brace ? undefined : value),
      isNumber: j.provesNumber(value),
    });
  }
  return undefined;
};

const unset: Builtin = (j, args, name) => {
  const options = j.options(name, args, "fvn");
  for (const w of restOf(options)) {
    const known = has(options, "f") ? null : j.nameIn(w, name);
    if (known !== null) j.drops(known, "unsets");
  }
  return undefined;
};

const read: Builtin = (j, args, name) => {
  const options = j.options(name, args, "ersa:d:i:n:p:t:u:N:E");
  const words = restOf(options);
  // `-a ARR` is a target as much as the names (review 2026-11-10).
  j.names([...valuesFor(options, "a"), ...words], name, "assigns", "listed");
  if (words.length === 0) j.assign("REPLY", null, "assigns", "quiet");
  return undefined;
};

const mapfile: Builtin = (j, args, name) => {
  const options = j.options(name, args, "d:n:O:s:tu:C:c:");
  const words = restOf(options);
  if (has(options, "C"))
    j.ask(opaque(`${name} -C runs a command ${ASSEMBLED}, for every line`));
  j.names(words.slice(0, 1), name, "assigns", "listed");
  return undefined;
};

const printf: Builtin = (j, args, name) => {
  const options = j.options(name, args, "v:", { told: true });
  const [format, ...operands] = options.rest;
  // Alone in double quotes a value cannot be `-v NAME` and a text.
  const alone =
    format !== undefined && operands.length === 0 && !j.isSeveral(format);
  const { unsure } = options;
  const asked = unsure !== null && !(alone && unsure === format);
  if (asked) j.asksOptions(name, unsure);
  j.names(valuesFor(options, "v"), name, "assigns", "listed");
  if (format === undefined) return undefined;
  // `%n` stores how much was printed in the variable its operand names.
  if (/%[^%a-zA-Z(]*[hlLjzt]*n/.test(format.text))
    j.names(operands, name, "assigns", "loose");
  // Its operand may stand in the same value: `${x:-%n PATH}`.
  if (
    j.unsure(format) &&
    (operands.some((w) => j.mayNameOther(w)) || (!asked && j.isSeveral(format)))
  )
    j.ask(
      unresolved(
        `${name} takes its format from a value: a %n in it sets the variable an operand names — write ${name} '%s'`,
      ),
    );
  return undefined;
};

const getopts: Builtin = (j, args, name) => {
  const { rest, unsure } = j.options(name, args, "");
  const [letters, variable] = rest;
  if (unsure === null && letters !== undefined && j.isSeveral(letters))
    j.asksOptions(name, letters);
  if (variable !== undefined) j.names([variable], name, "assigns", "loose");
  for (const own of ["OPTARG", "OPTIND"])
    j.assign(own, null, "assigns", "quiet", { isNumber: true });
  return undefined;
};

const wait: Builtin = (j, args, name) => {
  // `wait "$x"` with `-pPATH` in it unsets PATH.
  const options = j.options(name, args, "fnp:");
  j.names(valuesFor(options, "p"), name, "assigns", "loose");
  return undefined;
};

// ───────────────────────── conditions ─────────────────────────

/** `let` stops at the first operand that fails. */
const lets: Builtin = (j, args) => {
  // It has no options: in `let '-a[$(cmd)]'` the minus is a sign.
  const words = args[0]?.text === "--" ? args.slice(1) : args;
  // A file called `a[$(cmd)]` is an expression to `let a*`.
  for (const [i, w] of words.entries())
    if (w.glob && j.unsure(w))
      j.ask(evaluates(`let evaluates the names ${show(w.text)} matches`));
    else j.expression(w.text, i === 0 && j.cannotFail);
  return undefined;
};

const NUMERIC: ReadonlySet<string> = new Set(
  ["eq", "ne", "lt", "le", "gt", "ge"].map((op) => `-${op}`),
);
/** `[`'s operators with an operand behind them. */
const TAKES_OPERAND: ReadonlySet<string> = new Set([
  ...NUMERIC,
  ..."bcdefghknprstuwxzGLNOSvR".split("").map((op) => `-${op}`),
  ...["=", "==", "!=", "<", ">", "-nt", "-ot", "-ef"],
]);
const JOINS: ReadonlySet<string> = new Set(["-a", "-o", "!", "(", ")"]);
/** Those whose operand is a file, and those between two. */
const ON_FILE = /^-[a-hkprsuwxGLNOS]$/;
const BETWEEN_FILES = /^-(?:nt|ot|ef)$/;

const looksAtFiles = (j: Judgement, words: readonly Piece[]): void =>
  words.forEach((w, i) => {
    const before = words[i - 1]?.text ?? "";
    if (
      ON_FILE.test(before) ||
      BETWEEN_FILES.test(before) ||
      BETWEEN_FILES.test(words[i + 1]?.text ?? "")
    )
      j.connects(w);
  });

/** `[[ … ]]` evaluates the operands of `-eq` and its like as arithmetic, and
 *  the name behind `-v`. */
const conditional: Builtin = (j, args, name) => {
  const words = args.at(-1)?.text === "]]" ? args.slice(0, -1) : args;
  looksAtFiles(j, words);
  words.forEach((w, i) => {
    if (w.live) return;
    const next = words[i + 1];
    if (NUMERIC.has(w.text)) {
      for (const operand of [words[i - 1], next])
        if (operand !== undefined) j.expression(operand.text);
    } else if (/^-[vR]$/.test(w.text) && next !== undefined)
      j.nameIn(next, `${name} ${w.text}`);
  });
  return undefined;
};

/** `[ … ]` evaluates no number, but it finds its operators among its words
 *  once they are expanded: a value may be `-v a[$(cmd)]`. */
const test: Builtin = (j, args, name) => {
  const words = args.at(-1)?.text === "]" ? args.slice(0, -1) : args;
  looksAtFiles(j, words);
  const operator = (w: Piece | undefined, ...sets: ReadonlySet<string>[]) =>
    w !== undefined && !j.unsure(w) && sets.some((s) => s.has(w.text));
  for (const [i, w] of words.entries()) {
    const next = words[i + 1];
    if (/^-[vR]$/.test(w.text) && next !== undefined) {
      j.nameIn(next, `${name} ${w.text}`);
      continue;
    }
    // Names a pattern lists are no option (`mayBecomeOption`).
    const known = w.glob
      ? !w.live && !w.text.startsWith("-")
      : !isUnknown(w) || j.isNumber(w);
    if (known) continue;
    const loose = isSeveral(w) || w.glob;
    const inPlace =
      next === undefined ||
      operator(next, TAKES_OPERAND, JOINS) ||
      operator(words[i - 1], TAKES_OPERAND);
    if (!loose && inPlace) continue;
    j.ask(
      evaluates(
        `${name} may take ${show(w.text)} for an operator${!loose ? "" : w.text.includes("@") ? ' (write "$*", or [*], for all of them as one word)' : " (put it in double quotes)"}`,
      ),
    );
    return undefined;
  }
  return undefined;
};

export const BUILTINS: ReadonlyMap<string, Builtin> = new Map<string, Builtin>([
  // Printing, waiting, counting.
  ...[
    ":",
    "true",
    "false",
    // `echo '---'` is the model's standard separator: its words are no
    // options worth a look.
    "echo",
    "times",
    "sleep",
    "umask",
    "ulimit",
    "shift",
    "return",
    "fg",
    "bg",
    // What it evaluates is with the command's expressions.
    "((",
  ].map((name): [string, Builtin] => [name, inert]),
  ["pwd", inertWith("LP")],
  ["type", type],
  ["help", inertWith("dms")],
  ["unalias", inertWith("a")],
  // The shell itself.
  ["exit", exit],
  ["break", leavesLoop("break")],
  ["continue", leavesLoop("continue")],
  ["set", (j, args, name) => settings(j, name, setSettings(args))],
  ["shopt", (j, args, name) => settings(j, name, shoptSettings(args))],
  ["enable", rebinds],
  ["bind", rebinds],
  ["trap", trap],
  ["alias", alias],
  ["command", peeled],
  ["builtin", peeled],
  ["jobs", jobs],
  ["eval", runsText],
  ["source", runsText],
  [".", runsText],
  ["exec", runsText],
  ["hash", hash],
  ["history", history],
  ["fc", fc],
  ["compgen", completes],
  ["complete", completes],
  ["compopt", completes],
  // Directories.
  ["cd", cd],
  ["pushd", cd],
  ["popd", popd],
  ["dirs", dirs],
  // Variables.
  ["export", declares],
  ["declare", declares],
  ["typeset", declares],
  ["local", declares],
  ["readonly", declares],
  ["unset", unset],
  ["read", read],
  ["mapfile", mapfile],
  ["readarray", mapfile],
  ["printf", printf],
  ["getopts", getopts],
  ["wait", wait],
  // Conditions.
  ["let", lets],
  ["[[", conditional],
  ["[", test],
  ["test", test],
]);

/** Whose words are no patterns to bash. */
export const EXPAND_NO_PATTERN: ReadonlySet<string> = new Set(["[[", "(("]);

/** What a trap may run wherever the shell stands: it touches no file. */
export const RUN_ANYWHERE: ReadonlySet<string> = new Set([
  ":",
  "echo",
  "exit",
  "false",
  "printf",
  "return",
  "sleep",
  "trap",
  "true",
  "wait",
]);
