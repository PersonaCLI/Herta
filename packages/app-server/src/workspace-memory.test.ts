import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MemoryItem } from "@herta/core";
import { FileMemoryManager } from "@herta/memory";
import { afterEach, describe, expect, it } from "vitest";
import { factKey, readWorkspaceMemory } from "./workspace-memory.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A folder whose store holds `lines` as they are. */
function storeOf(...lines: unknown[]): FileMemoryManager {
  const ws = mkdtempSync(join(tmpdir(), "herta-ws-memory-"));
  dirs.push(ws);
  mkdirSync(join(ws, ".herta", "memory"), { recursive: true });
  writeFileSync(
    join(ws, ".herta", "memory", "project.jsonl"),
    lines.map((l) => `${JSON.stringify(l)}\n`).join(""),
  );
  return new FileMemoryManager({ workspaceRoot: ws });
}
const fact = (over: Partial<MemoryItem> = {}): MemoryItem => ({
  id: "3f9c2a71-0000",
  scope: "repo",
  kind: "test_command",
  text: "node --test",
  why: "npm test is broken here",
  sourceSession: "s-1-0a1b2c3d",
  createdAt: "2026-12-01T00:00:00.000Z",
  lastSeen: "2026-12-01T00:00:00.000Z",
  confidence: 1,
  ...over,
});
const of = { sessionId: "s-1", lang: "zh", ownFolder: false } as const;

describe("readWorkspaceMemory (ADR 0077 amendment 2026-12-30)", () => {
  it("the most recently saved first, each with its reason, its time and whether this session saved it", async () => {
    const old = fact({ text: "old", sourceSession: "s-10-0a1b2c3d" });
    const again = fact({
      text: "saved again",
      lastSeen: "2026-12-20T00:00:00.000Z",
    });
    const { why: _none, ...bare } = fact({
      text: "no reason",
      lastSeen: "2026-12-10T00:00:00.000Z",
    });
    const memory = await readWorkspaceMemory(storeOf(old, again, bare), of);
    expect(memory).toEqual({
      ownFolder: false,
      facts: [
        {
          key: factKey(again),
          text: "saved again",
          why: "npm test is broken here",
          savedAt: "2026-12-20T00:00:00.000Z",
          ownSession: true,
          recalled: true,
        },
        {
          key: factKey(bare),
          text: "no reason",
          why: null,
          savedAt: "2026-12-10T00:00:00.000Z",
          ownSession: true,
          recalled: true,
        },
        {
          key: factKey(old),
          text: "old",
          why: "npm test is broken here",
          savedAt: "2026-12-01T00:00:00.000Z",
          // `s-10` is not `s-1`.
          ownSession: false,
          recalled: true,
        },
      ],
    });
  });

  it("the ones past what a run is given say so, and they are the oldest", async () => {
    const many = Array.from({ length: 45 }, (_, i) =>
      fact({
        text: `fact ${i}`,
        lastSeen: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
      }),
    );
    const { facts } = await readWorkspaceMemory(storeOf(...many), of);
    expect(facts).toHaveLength(45);
    const given = facts.filter((f) => f.recalled).length;
    expect(given).toBeLessThan(45);
    expect(facts.slice(0, given).every((f) => f.recalled)).toBe(true);
    expect(facts.at(-1)).toMatchObject({ text: "fact 0", recalled: false });
  });

  it("a file edited by hand: no date, another shape of date, one fact twice, a text without end", async () => {
    const { facts } = await readWorkspaceMemory(
      storeOf(
        { kind: "repo_fact", text: "by hand", why: 5 },
        { kind: "repo_fact", text: "odd date", lastSeen: "yesterday" },
        fact(),
        fact({ id: "another-id" }),
        fact({ text: "x".repeat(5_000) }),
      ),
      of,
    );
    expect(facts).toHaveLength(4);
    const by = (start: string) => facts.find((f) => f.text.startsWith(start));
    expect(by("by hand")).toMatchObject({
      why: null,
      savedAt: null,
      ownSession: false,
    });
    expect(by("odd date")?.savedAt).toBeNull();
    expect(by("xxx")?.text).toHaveLength(501);
  });

  it("the key names the fact to the store: taken out by it, the fact is gone and its namesakes of another kind stay", async () => {
    const store = storeOf(
      fact({ id: "a" }),
      fact({ id: "b" }),
      fact({ id: "c", kind: "repo_fact" }),
    );
    const [first] = (await readWorkspaceMemory(store, of)).facts;
    await store.remove((it) => factKey(it) === first?.key);
    expect((await store.recall({})).map((it) => it.id)).toEqual(["c"]);
  });

  it("nothing saved is an empty list, not a failure", async () => {
    const ws = mkdtempSync(join(tmpdir(), "herta-ws-memory-"));
    dirs.push(ws);
    const store = new FileMemoryManager({ workspaceRoot: ws });
    expect(
      await readWorkspaceMemory(store, { ...of, ownFolder: true }),
    ).toEqual({ ownFolder: true, facts: [] });
  });
});
