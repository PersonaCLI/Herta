import { commandsOf, type ReadCommand, type ShellNode } from "./read-line.js";

/**
 * Follows a line the way the shell runs it, and has each command judged where
 * it can run (ADR 0040 amendment 2026-12-24).
 *
 * The classifier used to carry one directory from command to command in the
 * order they are written. A `cd` that fails, or runs in a shell of its own,
 * or only when something else fails, moved it all the same: `cd src | true;
 * cat ../notes` was judged as if it read inside the workspace. Here a command
 * is judged once for every directory the shell may stand in when it gets
 * there, and a line whose directories do not settle says so.
 *
 * The same goes for the few variables whose value is certain: a loop's item,
 * a whole number. A command that may set one takes that certainty away.
 *
 * This module knows the ORDER only. What a command is, where a `cd` leads and
 * what is an ask is the judge's business.
 */

/** Where the shell stands. */
export interface Place {
  readonly dir: string;
  /** What `pushd` put aside on this line, the latest first. Below it lies
   *  whatever earlier calls left, which nobody knows. */
  readonly stack: readonly string[];
  /** The shell went back to a folder an earlier call left (`popd`), which
   *  nobody here knows. `dir` is where it was before. */
  readonly elsewhere?: true;
}

/** What is certain of a variable. */
export type Known =
  | { readonly kind: "number" }
  | {
      readonly kind: "text";
      readonly text: string;
      /** The value is a name on disk that this pattern matches. */
      readonly pattern: boolean;
      /** Some match holds a blank or a pattern character: outside quotes the
       *  value would be cut, or expanded again. */
      readonly loose: boolean;
    };

export type Vars = ReadonlyMap<string, Known>;

/** Where, and with what known, a command runs. */
export interface Scene {
  readonly place: Place;
  readonly vars: Vars;
}

/** What a command leaves for those after it. */
export interface Effect {
  /** Where the shell may stand once it succeeded. Absent: where it stood. */
  readonly places?: readonly Place[];
  /** False: it cannot fail and leave the shell where it stood. */
  readonly mayFail?: boolean;
  /** The variables it sets, with what is certain of each now (null: nothing);
   *  `any` when it may set every one. */
  readonly sets?: ReadonlyMap<string, Known | null> | "any";
  /** `exit`: nothing after it runs. `break` and `continue` end the innermost
   *  loop, or its round; `leaves` may end any loop around it. */
  readonly ends?: "shell" | "break" | "continue" | "leaves";
}

/** `head`: a loop's or a `case`'s; `round`: a `for ((…))`'s once more, before
 *  each round but the first; `tail`: the redirections written after a compound
 *  command. */
export type Role = "command" | "head" | "round" | "tail";

export interface Judge {
  /** Judges one command where it can run. May throw to end the walk. */
  command(command: ReadCommand, scene: Scene, role: Role): Effect;
  /** What the loop's variable holds, round by round; null when it has none.
   *  A null value: nothing is certain of it. For more than `most` rounds one
   *  that stands for them all. */
  loop(
    head: ReadCommand,
    scene: Scene,
    most: number,
  ): {
    readonly name: string;
    readonly values: ReadonlyArray<Known | null>;
  } | null;
  /** A form that has a card of its own. Its body is walked as well. */
  form(node: Extract<ShellNode, { kind: "function" | "coproc" }>): void;
}

/** What the walk could not settle. */
export interface Walked {
  /** The line may stand in more directories than are followed. */
  readonly lost: boolean;
  /** Its commands run in more circumstances than are judged. */
  readonly tooMany: boolean;
}

/** Directories followed at once. A `cd ..` in a loop needs a few rounds to
 *  leave the workspace; an honest line stands in one or two. */
const MAX_PLACES = 16;
/** Judgements of commands judged before, in other circumstances. Each may look
 *  at the disk. */
const MAX_AGAIN = 600;
/** Commands passed once more, judged again or not. Loops in loops multiply
 *  them, a few levels to millions. */
const MAX_VISITS = 6000;

/** Variables whose value is kept in mind, the latest. Every command is judged
 *  with all of them: a line that set 14 000 took 25 seconds (2026-12-25). Of
 *  one that is forgotten nothing is certain. */
const MAX_KNOWN = 64;

/** What the walks of one line have used up of these between them. */
export interface Spent {
  again: number;
  visits: number;
}

interface State {
  readonly places: readonly Place[];
  readonly vars: Vars;
}

/** The states a node can end in; null: it cannot end so. */
interface Outcome {
  readonly ok: State | null;
  readonly fail: State | null;
}

interface Loop {
  breaks: State | null;
  continues: State | null;
}

/** What a loop's body holds: how many commands, and the names they use. */
interface Body {
  readonly size: number;
  readonly names: ReadonlySet<string>;
}

const NOWHERE: Outcome = { ok: null, fail: null };
const NOTHING_KNOWN: Vars = new Map();

/** `before`: the same text was walked already, with other values in it. */
export function walkShell(
  root: ShellNode,
  start: Place,
  judge: Judge,
  spent: Spent = { again: 0, visits: 0 },
  before = false,
): Walked {
  const from = { places: [start], vars: NOTHING_KNOWN };
  const walk = new Walk(judge, spent, before, from);
  walk.whole(root);
  return { lost: walk.lost, tooMany: walk.tooMany };
}

class Walk {
  lost = false;
  /** From here on a loop goes round once, and a command is judged only when
   *  it never was: the line has its answer, and nothing is left out. */
  tooMany = false;
  private loops: Loop[] = [];
  /** Judgements made, by command, then by where and with what it ran. */
  private readonly made = new WeakMap<ReadCommand, Map<string, Effect>>();
  private readonly names = new WeakMap<ReadCommand, readonly string[]>();
  private readonly bodies = new WeakMap<ShellNode, Body>();

  constructor(
    private readonly judge: Judge,
    private readonly spent: Spent,
    private readonly before: boolean,
    /** The last state something ran in: what nothing reaches (`exit; rm x`)
     *  is judged from there. */
    private last: State,
  ) {}

  whole(root: ShellNode): void {
    this.node(root, this.last);
  }

  private node(n: ShellNode, at: State | null): Outcome {
    if (at === null) {
      this.node(n, this.last);
      return NOWHERE;
    }
    this.last = at;
    switch (n.kind) {
      case "command":
        return this.command(n.command, at, "command");
      case "seq": {
        let out: Outcome = { ok: at, fail: null };
        for (const item of n.items)
          out = this.node(item, this.join(out.ok, out.fail));
        return out;
      }
      case "and": {
        const left = this.node(n.left, at);
        const right = this.node(n.right, left.ok);
        return { ok: right.ok, fail: this.join(left.fail, right.fail) };
      }
      case "or": {
        const left = this.node(n.left, at);
        const right = this.node(n.right, left.fail);
        return { ok: this.join(left.ok, right.ok), fail: right.fail };
      }
      case "not": {
        const { ok, fail } = this.node(n.body, at);
        return { ok: fail, fail: ok };
      }
      case "pipe": {
        let last = NOWHERE;
        for (const stage of n.stages)
          last = this.apart(() => this.node(stage, at));
        // With `lastpipe` on, the last stage runs in this very shell.
        return either(this.join(at, last.ok, last.fail));
      }
      case "background":
        this.apart(() => this.node(n.body, at));
        return either(at);
      case "coproc":
        this.judge.form(n);
        this.apart(() => this.node(n.body, at));
        // It gives an array the descriptors, and `NAME_PID` a number.
        return either({ ...at, vars: NOTHING_KNOWN });
      case "function":
        // Its body runs when it is called, wherever that is.
        this.judge.form(n);
        this.apart(() => this.node(n.body, { ...at, vars: NOTHING_KNOWN }));
        return either(at);
      case "subshell": {
        const opened = this.tail(n.tail, at);
        this.apart(() => this.node(n.body, opened.ok));
        return either(this.join(opened.ok, opened.fail));
      }
      case "group": {
        const opened = this.tail(n.tail, at);
        const body = this.node(n.body, opened.ok);
        return { ok: body.ok, fail: this.join(opened.fail, body.fail) };
      }
      case "if": {
        const opened = this.tail(n.tail, at);
        let { ok: here, fail } = opened;
        let ok: State | null = null;
        for (const arm of n.arms) {
          const when = this.node(arm.when, here);
          const then = this.node(arm.then, when.ok);
          ok = this.join(ok, then.ok);
          fail = this.join(fail, then.fail);
          here = when.fail;
        }
        if (n.otherwise === null) return { ok: this.join(ok, here), fail };
        const otherwise = this.node(n.otherwise, here);
        return {
          ok: this.join(ok, otherwise.ok),
          fail: this.join(fail, otherwise.fail),
        };
      }
      case "while":
      case "until":
        return this.loop(this.tail(n.tail, at), (here) => {
          const when = this.node(n.when, here);
          const goes = n.kind === "while";
          const body = this.node(n.body, goes ? when.ok : when.fail);
          return {
            again: this.join(body.ok, body.fail),
            leave: goes ? when.fail : when.ok,
          };
        });
      case "for": {
        const opened = this.tail(n.tail, at);
        const head = this.command(n.head, opened.ok ?? at, "head");
        const start = this.join(head.ok, head.fail);
        const counts = n.head.words[1]?.literal === "((";
        return this.loop({ ok: start, fail: opened.fail }, (here, loop) => {
          let again: State | null = null;
          for (const vars of this.rounds(n.head, n.body, here)) {
            const body = this.node(n.body, { ...here, vars });
            again = this.join(again, body.ok, body.fail);
            if (this.tooMany) break;
          }
          if (counts) {
            const from = this.join(again, loop.continues);
            const step = from && this.command(n.head, from, "round");
            again = step && this.join(step.ok, step.fail);
          }
          return { again, leave: here };
        });
      }
      case "case": {
        const opened = this.tail(n.tail, at);
        const head = this.command(n.head, opened.ok ?? at, "head");
        const start = this.join(head.ok, head.fail);
        let out: State | null = start;
        let above: State | null = null;
        for (const arm of n.arms) {
          const from = this.join(start, above);
          const body =
            arm.body === null
              ? { ok: from, fail: null }
              : this.node(arm.body, from);
          const end = this.join(body.ok, body.fail);
          out = this.join(out, end);
          above = arm.falls ? end : null;
        }
        return either(this.join(out, opened.fail));
      }
    }
  }

  /** In a shell of its own: nothing it does to this one stays, and a `break`
   *  in it ends no loop out here. */
  private apart<T>(walk: () => T): T {
    const { loops, last } = this;
    this.loops = [];
    try {
      return walk();
    } finally {
      this.loops = loops;
      this.last = last;
    }
  }

  /** The redirections of a compound command, made before it starts. */
  private tail(tail: ReadCommand | null, at: State): Outcome {
    return tail === null
      ? { ok: at, fail: null }
      : this.command(tail, at, "tail");
  }

  /** Rounds until nothing new comes of one more. */
  private loop(
    opened: Outcome,
    round: (
      here: State,
      loop: Loop,
    ) => { again: State | null; leave: State | null },
  ): Outcome {
    let here = opened.ok;
    const loop: Loop = { breaks: null, continues: null };
    if (here === null) {
      round(this.last, loop);
      return { ok: null, fail: opened.fail };
    }
    this.loops.push(loop);
    let out: State | null = null;
    for (;;) {
      const { again, leave } = round(here, loop);
      out = this.join(out, leave);
      const next: State = this.join(here, again, loop.continues) ?? here;
      if (
        this.tooMany ||
        (next.places.length === here.places.length &&
          next.vars.size === here.vars.size)
      )
        break;
      here = next;
    }
    this.loops.pop();
    const end = this.join(out, loop.breaks);
    return { ok: end, fail: this.join(end, opened.fail) };
  }

  /** What is known in each round of a `for`. Rounds that differ in nothing
   *  the body names are one. */
  private rounds(head: ReadCommand, body: ShellNode, here: State): Vars[] {
    const { size, names } = this.body(body);
    const { again, visits } = this.spent;
    // Loops in loops take what is left between them, and never all of it.
    const left = Math.min(MAX_AGAIN / 2 - again, MAX_VISITS / 2 - visits);
    const out = new Map<string, Vars>();
    for (const place of here.places) {
      const scene = { place, vars: here.vars };
      const loop = this.judge.loop(head, scene, left / size);
      if (loop === null) return [here.vars];
      const { name, values } = loop;
      for (const value of values) {
        const known = names.has(name) ? value : null;
        out.set(JSON.stringify(known), after(here.vars, [[name, known]]));
      }
    }
    return [...out.values()];
  }

  private body(node: ShellNode): Body {
    let body = this.bodies.get(node);
    if (body === undefined) {
      const commands = commandsOf(node);
      const names = new Set(commands.flatMap((c) => this.namesIn(c)));
      body = { size: commands.length, names };
      this.bodies.set(node, body);
    }
    return body;
  }

  private command(c: ReadCommand, at: State, role: Role): Outcome {
    let here = at;
    for (const run of c.runs) {
      if (run.inShell) {
        const { ok, fail } = this.node(run.body, here);
        here = this.join(ok, fail) ?? here;
      } else this.apart(() => this.node(run.body, here));
    }
    this.last = here;
    let ok: State | null = null;
    let fail: State | null = null;
    for (const place of here.places) {
      const e = this.effect(c, { place, vars: here.vars }, role);
      const stay: State = { places: [place], vars: after(here.vars, e.sets) };
      if (e.ends === "shell") continue;
      const loop = this.loops.at(-1);
      if (e.ends !== undefined && loop !== undefined) {
        if (e.ends !== "leaves") {
          const to = e.ends === "break" ? "breaks" : "continues";
          loop[to] = this.join(loop[to], stay);
          continue;
        }
        for (const l of this.loops) {
          l.breaks = this.join(l.breaks, stay);
          l.continues = this.join(l.continues, stay);
        }
      }
      ok = this.join(
        ok,
        e.places === undefined ? stay : { ...stay, places: e.places },
      );
      if (e.mayFail !== false) fail = this.join(fail, stay);
    }
    return { ok, fail };
  }

  /** The judgement, made once for a command in the same circumstances. */
  private effect(c: ReadCommand, scene: Scene, role: Role): Effect {
    let made = this.made.get(c);
    if (made === undefined) {
      made = new Map();
      this.made.set(c, made);
    }
    const { spent } = this;
    const judged = made.size > 0 || this.before;
    // A long command takes as long as many short ones.
    const cost = judged ? 1 + Math.floor(c.text.length / 1000) : 0;
    spent.visits += cost;
    this.tooMany ||= judged && spent.visits > MAX_VISITS;
    if (judged && this.tooMany) return {};
    const key = JSON.stringify([
      role,
      scene.place,
      this.namesIn(c).flatMap((name) => {
        const known = scene.vars.get(name);
        return known === undefined ? [] : [name, known];
      }),
    ]);
    const before = made.get(key);
    if (before !== undefined) return before;
    spent.again += cost;
    if (judged && spent.again > MAX_AGAIN) {
      this.tooMany = true;
      return {};
    }
    const effect = this.judge.command(c, scene, role);
    made.set(key, effect);
    return effect;
  }

  /** Every name a command's text could refer to a variable by. */
  private namesIn(c: ReadCommand): readonly string[] {
    let names = this.names.get(c);
    if (names === undefined) {
      const text = [c.text, ...c.arithmetic].join(" ");
      names = [...new Set(text.match(/[A-Za-z_][A-Za-z0-9_]*/g))];
      this.names.set(c, names);
    }
    return names;
  }

  /** One state that covers them all: every place, and what is certain in
   *  each of them. */
  private join(...states: Array<State | null>): State | null {
    let out: State | null = null;
    for (const s of states) {
      if (s === null || s === out) continue;
      if (out === null) {
        out = s;
        continue;
      }
      const places: Place[] = [...out.places];
      for (const p of s.places)
        if (!places.some((q) => samePlace(p, q))) places.push(p);
      if (places.length > MAX_PLACES) {
        this.lost = true;
        places.length = MAX_PLACES;
      }
      const vars = new Map<string, Known>();
      for (const [name, known] of out.vars)
        if (sameKnown(known, s.vars.get(name))) vars.set(name, known);
      out = { places, vars };
    }
    return out;
  }
}

const either = (state: State | null): Outcome => ({ ok: state, fail: state });

function samePlace(a: Place, b: Place): boolean {
  return (
    a.dir === b.dir &&
    a.elsewhere === b.elsewhere &&
    a.stack.length === b.stack.length &&
    a.stack.every((dir, i) => dir === b.stack[i])
  );
}

function sameKnown(a: Known, b: Known | undefined): boolean {
  if (b === undefined || a.kind !== b.kind) return false;
  return (
    a.kind === "number" ||
    (b.kind === "text" && a.text === b.text && a.pattern === b.pattern)
  );
}

function after(
  vars: Vars,
  sets: Effect["sets"] | Iterable<readonly [string, Known | null]>,
): Vars {
  if (sets === undefined) return vars;
  if (sets === "any") return NOTHING_KNOWN;
  const out = new Map(vars);
  for (const [name, known] of sets) {
    out.delete(name);
    if (known === null) continue;
    out.set(name, known);
    if (out.size > MAX_KNOWN) out.delete(out.keys().next().value as string);
  }
  return out;
}
