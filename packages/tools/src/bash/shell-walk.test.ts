import { describe, expect, it } from "vitest";
import { readShell, type ShellNode } from "./read-line.js";
import {
  type Effect,
  type Known,
  type Place,
  walkShell,
} from "./shell-walk.js";

/** A judge of a few words: `cd X` goes to X (`cd! X` cannot fail), `see N`
 *  notes where it runs and what is certain of `$v` there, `set K V` sets a
 *  variable, `clear` may set any. A `patient` one goes through every loop. */
function walk(line: string, patient = false) {
  const reading = readShell(line);
  expect(reading.unread, line).toBeNull();
  const seen: Record<string, string[]> = {};
  let judged = 0;
  const walked = walkShell(
    reading.root as ShellNode,
    { dir: "/ws", stack: [] },
    {
      command(command, { place, vars }): Effect {
        judged += 1;
        const [name = "", a = "", b = ""] = command.words.map((w) => w.text);
        switch (name) {
          case "cd":
          case "cd!":
            return {
              places: [{ dir: a, stack: place.stack } as Place],
              mayFail: name === "cd",
            };
          case "see": {
            const v = vars.get("v");
            const known = v?.kind === "text" ? v.text : v?.kind;
            const at =
              known === undefined ? place.dir : `${place.dir}:${known}`;
            const list = seen[a] ?? [];
            if (!list.includes(at)) seen[a] = [...list, at];
            return {};
          }
          case "set":
            return { sets: new Map([[a, b === "?" ? null : text(b)]]) };
          case "clear":
            return { sets: "any" };
          case "exit":
            return { ends: "shell" };
          case "break":
          case "continue":
            return { ends: name };
          default:
            return {};
        }
      },
      loop(head, _scene, most) {
        const [, name, , ...values] = head.words.map((w) => w.text);
        if (name === undefined) return null;
        return !patient && values.length > most
          ? { name, values: [null] }
          : { name, values: values.map(text) };
      },
      form() {},
    },
  );
  return { ...walked, seen, judged };
}
const text = (value: string): Known => ({
  kind: "text",
  text: value,
  pattern: false,
  loose: false,
});
/** Where `see 1` may run. */
const at = (line: string): string[] => (walk(line).seen["1"] ?? []).sort();

describe("walkShell — where a command may run (2026-12-24)", () => {
  it("a cd that may fail leaves two places, one that cannot leaves one", () => {
    expect(at("cd a; see 1")).toEqual(["/ws", "a"]);
    expect(at("cd! a; see 1")).toEqual(["a"]);
    expect(at("cd a && see 1")).toEqual(["a"]);
    expect(at("cd a || see 1")).toEqual(["/ws"]);
    expect(at("! cd a && see 1")).toEqual(["/ws"]);
    expect(at("x && cd! a; see 1")).toEqual(["/ws", "a"]);
  });

  it("what runs in a shell of its own moves only itself", () => {
    for (const line of [
      "( cd! a ); see 1",
      "cd! a & see 1",
      "cd! a | x; see 1",
      "f() { cd! a; }; see 1",
    ])
      expect(at(line), line).toEqual(["/ws"]);
    expect(at("( cd! a; see 1 )")).toEqual(["a"]);
    expect(at("{ cd! a; }; see 1")).toEqual(["a"]);
    // `lastpipe` runs the last stage in this very shell.
    expect(at("x | cd! a; see 1")).toEqual(["/ws", "a"]);
  });

  it("follows every arm of an if, a case, a loop", () => {
    expect(at("if x; then cd! a; else cd! b; fi; see 1")).toEqual(["a", "b"]);
    expect(at("if x; then cd! a; fi; see 1")).toEqual(["/ws", "a"]);
    expect(at("case x in p) cd! a;; esac; see 1")).toEqual(["/ws", "a"]);
    // `;&` runs the next arm as well.
    expect(at("case x in p) cd! a;& q) see 1;; esac")).toEqual(["/ws", "a"]);
    expect(at("while x; do see 1; cd! a; done")).toEqual(["/ws", "a"]);
    expect(at("while x; do cd! a; break; done; see 1")).toEqual(["/ws", "a"]);
    expect(at("until x; do cd! a; continue; see 2; done; see 1")).toEqual([
      "/ws",
      "a",
    ]);
  });

  it("what an exit cuts off is judged all the same", () => {
    expect(at("exit; see 1")).toEqual(["/ws"]);
    expect(at("x || exit; see 1")).toEqual(["/ws"]);
  });

  it("knows a value only while nothing may have changed it", () => {
    expect(at("set v 5; see 1 $v")).toEqual(["/ws:5"]);
    expect(at("set v 5; set v ?; see 1 $v")).toEqual(["/ws"]);
    expect(at("set v 5; clear; see 1 $v")).toEqual(["/ws"]);
    expect(at("set v 5; ( set v 6 ); see 1 $v")).toEqual(["/ws:5"]);
    // Two ways here with two values: nothing is certain.
    expect(at("set v 5; if x; then set v 6; fi; see 1 $v")).toEqual(["/ws"]);
    expect(at("for v in 1 2; do see 1 $v; done")).toEqual(["/ws:1", "/ws:2"]);
  });

  it("keeps the last values set, and forgets the oldest of very many (2026-12-25)", () => {
    // Every branch holds them all: thousands took twenty seconds.
    const names = Array.from({ length: 3000 }, (_, i) => `set x${i} 1`);
    const line = names.map((set) => `${set}; if y; then z; fi`).join("; ");
    const from = performance.now();
    expect(at(`set v 5; ${line}; see 1 $v`)).toEqual(["/ws"]);
    expect(at(`${line}; set v 5; see 1 $v`)).toEqual(["/ws:5"]);
    expect(performance.now() - from).toBeLessThan(8000);
    // What is known to be unknown stays so: v was 5, and then anything.
    expect(at("set v 5; set v ?; set w 1; see 1 $v")).toEqual(["/ws"]);
  });

  it("judges a command once for each place, and value it names", () => {
    // The head of the loop is one.
    expect(walk("for v in 1 2 3; do see 1; done").judged).toBe(2);
    expect(walk("for v in 1 2 3; do see 1 $v; done").judged).toBe(4);
  });

  it("says so when it cannot follow", () => {
    const many = Array.from({ length: 40 }, (_, i) => `cd d${i}`).join("; ");
    expect(walk(`${many}; see 1`)).toMatchObject({ lost: true });
    const loops = ["a", "b", "c", "d"].reduce(
      (inside, name) => `for ${name} in 1 2 3 4 5 6 7 8; do ${inside}; done`,
      "see 1 $a $b $c $d",
    );
    // Four heads and the command inside, and what is judged once more.
    const deep = walk(loops, true);
    expect(deep.tooMany).toBe(true);
    expect(deep.judged).toBeLessThanOrEqual(605);
    // A long text is no reason: each command is judged where it stands.
    const long = Array.from({ length: 900 }, (_, i) => `x ${i}`).join("; ");
    expect(walk(long)).toMatchObject({ tooMany: false, judged: 900 });
    expect(walk("cd a; see 1")).toMatchObject({ lost: false, tooMany: false });
  });

  it("loops in loops go round one by one as long as that stays in bounds", () => {
    const nest = (n: number) =>
      ["a", "b", "c", "d"].reduce(
        (inside, name) =>
          `for ${name} in ${"i ".repeat(n)}; do ${inside}; done`,
        "see 1 $a $b $c $d",
      );
    expect(walk(nest(12)).tooMany).toBe(false);
    expect(walk("for v in 1 2; do see 1 $v; done").seen).toEqual({
      1: ["/ws:1", "/ws:2"],
    });
  });

  it("does not go round loops in loops for ever", () => {
    const nest = (depth: number, body: string) =>
      Array.from({ length: depth }).reduce<string>(
        (inside) => `for v in 1 2 3 4 5 6 7 8 9 10 11 12; do ${inside}; done`,
        body,
      );
    // Every round is one judged before: twelve to the eighth of them.
    const deep = walk(nest(8, "see 1 $v"));
    expect(deep.tooMany).toBe(false);
    expect(deep.seen["1"]).toEqual(expect.arrayContaining(["/ws:1", "/ws:12"]));
    const moving = `while x; do ${nest(20, "cd a; see 1 $v")}; done; see 2`;
    for (const patient of [false, true]) {
      const { tooMany, seen } = walk(moving, patient);
      expect(tooMany).toBe(true);
      expect(seen["2"]).toBeDefined();
    }
  });

  it("judges every command once, whatever was spent before it", () => {
    const loops = ["a", "b", "c", "d"].reduce(
      (inside, name) => `for ${name} in 1 2 3 4 5 6 7 8; do ${inside}; done`,
      "see 1 $a $b $c $d",
    );
    const { tooMany, seen } = walk(`${loops}; see 2; x && see 3`, true);
    expect(tooMany).toBe(true);
    expect(seen).toMatchObject({ 2: ["/ws"], 3: ["/ws"] });
  });

  it("rounds that differ in nothing the body names are one", () => {
    const line =
      "for v in 1 2 3 4 5 6; do see 1; for w in 1 2; do x; done; done";
    // Two heads, `see` and `x`.
    expect(walk(line).judged).toBe(4);
  });
});
