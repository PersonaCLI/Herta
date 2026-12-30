import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MemoryItem } from "@herta/core";
import { rememberedRowBody } from "@herta/herta";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sortSharedMemory } from "./sort-shared-memory.js";

const S1 = "0b6f0c1e-2a8b-4c43-9d7e-5e1f2a3b4c5d";
const S2 = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

let base: string;
/** The app's own data folder, with the shared store and the records. */
let root: string;
let a: string;
let b: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "herta-sort-"));
  root = join(base, "app-data");
  a = join(base, "project-a");
  b = join(base, "project-b");
  for (const d of [a, b, join(root, ".herta", "transcripts")]) {
    mkdirSync(d, { recursive: true });
  }
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const sort = (): Promise<number> =>
  sortSharedMemory({
    root,
    transcriptDir: join(root, ".herta", "transcripts"),
  });
const memoryFile = (folder: string, name = "project.jsonl"): string =>
  join(folder, ".herta", "memory", name);
const linesOf = (file: string): string[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((l) => l.length > 0)
    : [];
const textsIn = (file: string): string[] =>
  linesOf(file).map((l) => (JSON.parse(l) as MemoryItem).text);

let n = 0;
/** A fact as the releases before 0.2.0 saved it: its run's id is random. */
const fact = (text: string, over: Partial<MemoryItem> = {}): MemoryItem => {
  n += 1;
  return {
    id: `id-${n}`,
    scope: "repo",
    kind: "test_command",
    text,
    why: "said so",
    sourceSession: "11111111-2222-4333-8444-555555555555",
    createdAt: "2026-11-01T00:00:00.000Z",
    lastSeen: "2026-11-01T00:00:00.000Z",
    confidence: 1,
    ...over,
  };
};
function shared(...lines: (MemoryItem | string)[]): void {
  mkdirSync(join(root, ".herta", "memory"), { recursive: true });
  writeFileSync(
    memoryFile(root),
    lines
      .map((l) => `${typeof l === "string" ? l : JSON.stringify(l)}\n`)
      .join(""),
  );
}
const meta = (id: string, folder?: string) => ({
  _kind: "session_meta",
  version: 1,
  sessionId: id,
  startedAt: "2026-11-01T00:00:00.000Z",
  workspaceRoot: root,
  ...(folder === undefined ? {} : { backendWorkspace: folder }),
});
const moved = (path: string) => ({ _kind: "workspace_set", path, at: "" });
const saved = (text: string, replaced?: string) => ({
  kind: "system",
  label: "差分协处理器",
  body: rememberedRowBody(text, replaced),
  at: "2026-11-01T00:00:00.000Z",
});
const said = (text: string) => ({ kind: "user", text });
function record(id: string, ...lines: (object | string)[]): void {
  writeFileSync(
    join(root, ".herta", "transcripts", `${id}.jsonl`),
    lines
      .map((l) => `${typeof l === "string" ? l : JSON.stringify(l)}\n`)
      .join(""),
  );
}

describe("sortSharedMemory (ADR 0060 amendment 2026-12-30)", () => {
  it("each fact goes, as it was, to the folder of the session whose record shows it being saved, and the shared file goes", async () => {
    const one = fact("node --test");
    const two = fact("tabs, not spaces");
    shared(one, two);
    record(S1, meta(S1, a), said("hi"), saved("node --test"));
    record(S2, meta(S2, b), saved("tabs, not spaces"));
    expect(await sort()).toBe(2);
    expect(linesOf(memoryFile(a))).toEqual([JSON.stringify(one)]);
    expect(linesOf(memoryFile(b))).toEqual([JSON.stringify(two)]);
    expect(existsSync(memoryFile(root))).toBe(false);
    expect(existsSync(memoryFile(root, "unsorted.jsonl"))).toBe(false);
    // The next start reads one name and is done.
    expect(await sort()).toBe(0);
  });

  it("a fact is known by its row whatever the row makes of it: a long one, one over two lines, a correction, a line with what looks like one in it", async () => {
    const long = fact(`${"很长的一句".repeat(60)}`);
    const broken = fact("first line\n  second line");
    const right = fact("tabs");
    const quoted = fact("↳ remembered: odd");
    shared(long, broken, right, quoted);
    record(
      S1,
      meta(S1, a),
      saved(long.text),
      saved(broken.text),
      saved("tabs", "spaces"),
      saved(quoted.text),
    );
    expect(await sort()).toBe(4);
    expect(textsIn(memoryFile(a)).sort()).toEqual(
      [long, broken, right, quoted].map((f) => f.text).sort(),
    );
  });

  it("the folder is the one 板砖 worked in at that moment, and a fact saved in two is in both", async () => {
    shared(fact("before the move"), fact("after it"), fact("in both"));
    record(
      S1,
      meta(S1, a),
      saved("before the move"),
      saved("in both"),
      moved(b),
      saved("after it"),
      saved("in both"),
    );
    expect(await sort()).toBe(3);
    expect(textsIn(memoryFile(a))).toEqual(["before the move", "in both"]);
    expect(textsIn(memoryFile(b))).toEqual(["after it", "in both"]);
  });

  it("with no row for it, a fact goes where the session its run's id names worked last", async () => {
    shared(
      fact("its row was withdrawn", { sourceSession: `${S1}-0a1b2c3d` }),
      fact("the session is gone", { sourceSession: `${S2}-0a1b2c3d` }),
    );
    record(S1, meta(S1, a), said("hi"), moved(b));
    expect(await sort()).toBe(1);
    expect(textsIn(memoryFile(b))).toEqual(["its row was withdrawn"]);
    expect(textsIn(memoryFile(root, "unsorted.jsonl"))).toEqual([
      "the session is gone",
    ]);
  });

  it("what has no folder stays beside the file, with every line that could not be read: a folder that is gone is not made, and the app's own folder is none", async () => {
    const gone = join(base, "gone");
    shared(
      fact("nobody's"),
      fact("in a folder that is gone"),
      fact("from before sessions named their folder"),
      "null",
      '{"half',
    );
    record(S1, meta(S1, gone), saved("in a folder that is gone"));
    record(S2, meta(S2), saved("from before sessions named their folder"));
    expect(await sort()).toBe(0);
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(memoryFile(root))).toBe(false);
    const kept = linesOf(memoryFile(root, "unsorted.jsonl"));
    expect(kept.slice(-2)).toEqual(["null", '{"half']);
    expect(kept).toHaveLength(5);
  });

  it("a folder that has facts of its own keeps them; what was put aside before is kept beside what comes now", async () => {
    mkdirSync(join(a, ".herta", "memory"), { recursive: true });
    const own = fact("saved there since", {
      lastSeen: "2026-12-29T00:00:00.000Z",
    });
    writeFileSync(memoryFile(a), `${JSON.stringify(own)}\n`);
    // A backup of an older app, restored, brings the file back.
    const once = fact("nobody's");
    shared(once);
    expect(await sort()).toBe(0);
    shared(once, fact("saved there since"), fact("node --test"));
    record(S1, meta(S1, a), saved("saved there since"), saved("node --test"));
    expect(await sort()).toBe(2);
    expect(textsIn(memoryFile(a))).toEqual([
      "saved there since",
      "node --test",
    ]);
    expect(linesOf(memoryFile(a))[0]).toBe(JSON.stringify(own));
    expect(textsIn(memoryFile(root, "unsorted.jsonl"))).toEqual(["nobody's"]);
  });

  it("a project whose store is full loses none of its own, and what it has no room for is put aside", async () => {
    mkdirSync(join(a, ".herta", "memory"), { recursive: true });
    const own = Array.from({ length: 199 }, (_, i) => fact(`own ${i}`));
    writeFileSync(
      memoryFile(a),
      own.map((it) => `${JSON.stringify(it)}\n`).join(""),
    );
    shared(
      fact("the older"),
      fact("the newer", { lastSeen: "2026-12-01T00:00:00.000Z" }),
    );
    record(S1, meta(S1, a), saved("the older"), saved("the newer"));
    expect(await sort()).toBe(1);
    expect(textsIn(memoryFile(a))).toEqual([
      ...own.map((it) => it.text),
      "the newer",
    ]);
    expect(textsIn(memoryFile(root, "unsorted.jsonl"))).toEqual(["the older"]);
  });

  it("the app's own folder is known under any name: its store is the file that goes", async () => {
    const alias = join(base, "alias");
    symlinkSync(root, alias, "junction");
    shared(fact("node --test"));
    record(S1, meta(S1, alias), saved("node --test"));
    expect(await sort()).toBe(0);
    expect(textsIn(memoryFile(root, "unsorted.jsonl"))).toEqual([
      "node --test",
    ]);
  });

  it("one cut short is done again from the start, and adds no fact twice", async () => {
    const one = fact("node --test");
    shared(one, fact("nobody's"));
    record(S1, meta(S1, a), saved("node --test"));
    await sort();
    // Stopped before the last step: the file is still there.
    shared(one, ...linesOf(memoryFile(root, "unsorted.jsonl")));
    await sort();
    expect(textsIn(memoryFile(a))).toEqual(["node --test"]);
    expect(textsIn(memoryFile(root, "unsorted.jsonl"))).toEqual(["nobody's"]);
    expect(existsSync(memoryFile(root))).toBe(false);
  });

  it("a damaged record is read around, and what is no record is passed over", async () => {
    shared(fact("node --test"));
    record(S1, meta(S1, a), '{"kind":"user","te', saved("node --test"));
    mkdirSync(join(root, ".herta", "transcripts", "a-folder.jsonl"));
    writeFileSync(join(root, ".herta", "transcripts", "x.state.json"), "{}");
    record(S2, "not json at all", saved("node --test"));
    expect(await sort()).toBe(1);
    expect(textsIn(memoryFile(a))).toEqual(["node --test"]);
  });

  it("nothing shared is nothing done; records that cannot be listed leave the file for the next start", async () => {
    expect(await sort()).toBe(0);
    expect(existsSync(join(root, ".herta", "memory"))).toBe(false);
    shared(fact("node --test"));
    await expect(
      sortSharedMemory({ root, transcriptDir: join(base, "nowhere") }),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(textsIn(memoryFile(root))).toEqual(["node --test"]);
  });
});
