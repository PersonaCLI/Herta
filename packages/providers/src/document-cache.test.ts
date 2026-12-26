import { describe, expect, it } from "vitest";
import {
  DOCUMENT_PIECE_CHARS,
  DocumentCachePlanner,
  type DocumentPiece,
  documentCuts,
  documentOf,
  prefixHashes,
} from "./document-cache.js";

/** A paragraph of `n` characters, its own text, then a blank line. */
function para(tag: string, n: number): string {
  return `${`${tag} `.repeat(Math.ceil(n / (tag.length + 1))).slice(0, n)}\n\n`;
}

/**
 * Claude's cache as its prompt-caching docs describe it: a marked block
 * stores the prompt up to its end; a mark reads the furthest stored prefix
 * it finds at its own block or the blocks before it (20 here, counting its
 * own — the docs' limit, read strictly); a request reads up to the
 * furthest hit and writes up to its last mark. Counts characters of the
 * document (the system text is cached either way).
 */
function claudeCache() {
  const stored = new Set<string>();
  return (pieces: readonly DocumentPiece[]) => {
    const text = pieces.map((p) => p.text).join("");
    const ends: number[] = [];
    let at = 0;
    for (const p of pieces) {
      at += p.text.length;
      ends.push(at);
    }
    const hashes = prefixHashes(text, ends);
    const key = (i: number) => `${ends[i]}:${hashes.get(ends[i] ?? -1)}`;
    let read = 0;
    pieces.forEach((p, i) => {
      if (!p.mark) return;
      for (let k = i; k > i - 20 && k >= 0; k--) {
        if (stored.has(key(k))) {
          read = Math.max(read, ends[k] ?? 0);
          break;
        }
      }
    });
    let written = read;
    pieces.forEach((p, i) => {
      if (!p.mark) return;
      stored.add(key(i));
      written = Math.max(written, ends[i] ?? 0);
    });
    return { read, written: written - read, uncached: text.length - written };
  };
}

/**
 * GPT's cache as OpenAI's prompt-caching guide describes it for GPT-5.6 and
 * later in explicit mode: a request finds an entry only at the breakpoints it
 * carries itself, never at a block before one, and writes up to its last.
 */
function gptCache() {
  const stored = new Set<string>();
  return (pieces: readonly DocumentPiece[]) => {
    const text = pieces.map((p) => p.text).join("");
    const ends: number[] = [];
    let at = 0;
    for (const p of pieces) {
      at += p.text.length;
      if (p.mark) ends.push(at);
    }
    const hashes = prefixHashes(text, ends);
    let read = 0;
    for (const end of ends) {
      const key = `${end}:${hashes.get(end)}`;
      if (stored.has(key)) read = Math.max(read, end);
    }
    for (const end of ends) stored.add(`${end}:${hashes.get(end)}`);
    return { read };
  };
}

describe("documentCuts", () => {
  it("cuts after the first blank line at or past each multiple of the piece size, and the pieces join back to the text", () => {
    expect(DOCUMENT_PIECE_CHARS).toBe(4_000);
    expect(documentCuts("short\n\ntext")).toEqual([]);
    const text = para("a", 3_000) + para("b", 3_000) + para("c", 3_000);
    const cuts = documentCuts(text);
    // 3 002 chars a paragraph: past 4 000 the next blank line ends "b",
    // past 8 000 the one that ends "c" is the text's end — no cut there.
    expect(cuts).toEqual([6_004]);
    expect(text.slice(0, 6_004).endsWith("\n\n")).toBe(true);
  });

  it("cuts two texts that begin the same at the same places across all they share", () => {
    const common = Array.from({ length: 40 }, (_, i) =>
      para(`p${i}`, 500 + ((i * 137) % 900)),
    ).join("");
    const a = `${common}${para("x", 9_000)}${para("y", 2_000)}`;
    const b = `${common.slice(0, -300)}${para("z", 12_000)}`;
    let shared = 0;
    while (a[shared] === b[shared]) shared += 1;
    const within = (cuts: number[]) => cuts.filter((c) => c <= shared);
    expect(within(documentCuts(a)).length).toBeGreaterThan(3);
    expect(within(documentCuts(a))).toEqual(within(documentCuts(b)));
  });

  it("never leaves a piece of nothing but whitespace", () => {
    const text = `${para("a", 4_100)}${" ".repeat(5_000)}\n\n${para("b", 4_100)}tail`;
    const cuts = documentCuts(text);
    const pieces = [0, ...cuts, text.length]
      .slice(1)
      .map((end, i) => text.slice([0, ...cuts][i], end));
    expect(pieces.join("")).toBe(text);
    for (const p of pieces) expect(p).toMatch(/\S/);
  });
});

describe("DocumentCachePlanner", () => {
  const sys = "system";

  it("marks only its last cut on a first call, then reads where the last call marked and marks what it shares and its own end — three at most", () => {
    const planner = new DocumentCachePlanner();
    const base = Array.from({ length: 12 }, (_, i) =>
      para(`t${i}`, 1_500),
    ).join("");
    const first = planner.plan(sys, `${base}hint`);
    expect(first.map((p) => p.text).join("")).toBe(`${base}hint`);
    expect(first.filter((p) => p.mark)).toHaveLength(1);
    const lastMark = first.map((p) => p.mark).lastIndexOf(true);
    expect(lastMark).toBe(first.length - 2);

    const more = `${base}${para("next", 6_000)}${para("more", 3_000)}hint2`;
    const second = planner.plan(sys, more);
    expect(second.map((p) => p.text).join("")).toBe(more);
    const marks = second.filter((p) => p.mark);
    expect(marks.length).toBeGreaterThanOrEqual(2);
    expect(marks.length).toBeLessThanOrEqual(3);
    // The first call's mark, at the same place, is one of them.
    const firstEnd = first
      .slice(0, lastMark + 1)
      .reduce((n, p) => n + p.text.length, 0);
    let end = 0;
    const secondEnds = second.map((p) => {
      end += p.text.length;
      return p.mark ? end : -1;
    });
    expect(secondEnds).toContain(firstEnd);
  });

  it("reads what came before a message longer than the 20 pieces a mark looks back over", () => {
    const planner = new DocumentCachePlanner();
    const cache = claudeCache();
    const before = Array.from({ length: 10 }, (_, i) =>
      para(`b${i}`, 3_000),
    ).join("");
    cache(planner.plan(sys, `${before}hint`));
    const pasted = Array.from({ length: 40 }, (_, i) =>
      para(`p${i}`, 4_000),
    ).join("");
    const r = cache(planner.plan(sys, `${before}${pasted}hint`));
    // The first call marked its last cut, before its hint; the mark at
    // what this call shares with it reaches that one.
    expect(r.read).toBeGreaterThan(before.length - 2 * 3_002);
  });

  it("keeps each system text's calls apart", () => {
    const planner = new DocumentCachePlanner();
    const doc = Array.from({ length: 6 }, (_, i) => para(`d${i}`, 2_000)).join(
      "",
    );
    planner.plan("one", `${doc}a`);
    const other = planner.plan("two", `${doc}b`);
    // Nothing earlier under "two": its last cut only.
    expect(other.filter((p) => p.mark)).toHaveLength(1);
  });

  it("over a scripted session — turns, runs whose steps a beat sees verbatim, a note that moves to each new message — reads from cache nearly all that an earlier call shared, where one growing block read none", () => {
    const short = scriptedSession(new DocumentCachePlanner(), 2_000);
    expect(short.total).toBeGreaterThan(1_000_000);
    expect(short.oldRead).toBe(0);
    // What a byte-prefix cache (DeepSeek's) could have read at best;
    // 4 000-char pieces and the beats' verbatim runs cost the rest.
    expect(short.read / short.ideal).toBeGreaterThan(0.9);
  });

  it("still reads it when a run's verbatim output is longer than the 20 pieces a mark looks back over", () => {
    const long = scriptedSession(new DocumentCachePlanner(), 20_000);
    expect(long.oldRead).toBe(0);
    expect(long.read / long.ideal).toBeGreaterThan(0.9);
  });

  it("reads as much on GPT, whose cache looks only where the request itself is marked (ADR 0088 amendment 2026-12-26)", () => {
    for (const step of [2_000, 20_000]) {
      const s = scriptedSession(new DocumentCachePlanner(), step, gptCache);
      expect(s.oldRead).toBe(0);
      expect(s.read / s.ideal).toBeGreaterThan(0.9);
    }
  });
});

describe("documentOf", () => {
  it("is an actor frame's one user message, and nothing of 板砖's frames, a frame of several messages or one with tools", () => {
    const actor = {
      stableSystem: "s",
      memoryContext: "",
      retrievedLore: "",
      messages: [{ role: "user" as const, text: "record", ts: "" }],
      toolSchemas: [],
    };
    expect(documentOf(actor)).toBe("record");
    expect(
      documentOf({ ...actor, messages: [{ role: "user", text: "", ts: "" }] }),
    ).toBeUndefined();
    expect(
      documentOf({
        ...actor,
        messages: [...actor.messages, ...actor.messages],
      }),
    ).toBeUndefined();
    expect(
      documentOf({
        ...actor,
        toolSchemas: [{ name: "t", description: "d", inputSchema: {} }],
      }),
    ).toBeUndefined();
    expect(
      documentOf({
        backendSystem: "contract",
        scopedMemory: "",
        messages: actor.messages,
        toolSchemas: [],
      }),
    ).toBeUndefined();
  });
});

/**
 * Thirty turns as a chat model sees Herta's record: every third turn a
 * dispatch whose run arrives in six steps of about `step` characters, a beat
 * after each that shows the run verbatim, and her report under the main
 * turn's view, which shows each run by its head; the mood note sits before
 * the newest message. Counts the characters each call read from the
 * planner's marks, from one growing block (the old request), and the best
 * any byte-prefix cache could have read.
 */
function scriptedSession(
  planner: DocumentCachePlanner,
  step: number,
  cacheOf: () => (pieces: readonly DocumentPiece[]) => {
    read: number;
  } = claudeCache,
) {
  const sys = "system";
  const cache = cacheOf();
  const oldCache = cacheOf();
  const turns: string[] = [];
  const runs = new Map<number, string>();
  const note = "〔note〕\n\n";
  const sent: string[] = [];
  let read = 0;
  let ideal = 0;
  let oldRead = 0;
  let total = 0;
  const send = (doc: string): void => {
    read += cache(planner.plan(sys, doc)).read;
    oldRead += oldCache([{ text: doc, mark: true }]).read;
    let best = 0;
    for (const s of sent) {
      let k = 0;
      const m = Math.min(s.length, doc.length);
      while (k < m && s.charCodeAt(k) === doc.charCodeAt(k)) k += 1;
      best = Math.max(best, k);
    }
    sent.push(doc);
    ideal += best;
    total += doc.length;
  };
  const shown = (t: number, verbatimRun?: number) =>
    turns
      .map((text, i) => {
        const run = runs.get(i);
        if (run === undefined) return text;
        return text + (i === verbatimRun ? run : `${run.slice(0, 1_200)}\n\n`);
      })
      .map((text, i) => (i === t ? note + text : text))
      .join("");
  for (let t = 0; t < 30; t++) {
    turns.push(para(`u${t}`, 400 + ((t * 53) % 500)));
    send(`${shown(t)}speech-hint`);
    if (t % 3 === 1) {
      turns[t] += para(`d${t}`, 600);
      let output = "";
      for (let k = 0; k < 6; k++) {
        output += para(`r${t}s${k}`, step + ((k * 311) % (step + 400)));
        runs.set(t, output);
        send(`${shown(t, t)}beat-hint`);
      }
      send(`${shown(t)}speech-hint`);
    }
    turns[t] += para(`h${t}`, 700 + ((t * 97) % 900));
  }
  return { read, ideal, oldRead, total };
}
