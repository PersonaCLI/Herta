import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Audit 2026-08-05, S10 — a failed append must not fuse the next line.
 *
 * `appendFileSync` can write SOME bytes and then throw (disk full, quota, a
 * transient EBUSY), leaving the file ending in a partial JSON fragment with
 * no newline. The persister is NOT discarded on that throw: the error
 * propagates to session.ts, which appends a `turn_end` on the SAME instance
 * and swallows its own failure. That second write lands on the partial tail
 * and FUSES the two into one corrupt line.
 *
 * The reader threw on that line then, and the conversation was permanently
 * unopenable. It gets past one now (review 2026-12-24); the fragment still
 * has no place in the file.
 *
 * This lives in its OWN file because reproducing it needs a hoisted
 * `vi.mock("node:fs")` — the persister binds `appendFileSync` as a named
 * import at module load, so a `vi.spyOn` on the fs namespace afterwards does
 * not reach it. Mocking node:fs for the sibling suite would break its real-fs
 * assertions.
 */
const state = vi.hoisted(() => ({
  failNext: false,
  /** The disk is full: nothing new can be written, shortening still can. */
  full: false,
  /** Another program holds the file: it cannot be shortened either. */
  held: false,
  /** Whole-file reads (`readFileSync`) since the last reset, by path. */
  wholeReads: [] as string[],
}));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    default: real,
    writeFileSync: ((...args: Parameters<typeof real.writeFileSync>) => {
      if (state.full || state.held)
        throw Object.assign(new Error("ENOSPC: no space left on device"), {
          code: "ENOSPC",
        });
      return real.writeFileSync(...args);
    }) as typeof real.writeFileSync,
    truncateSync: ((...args: Parameters<typeof real.truncateSync>) => {
      if (state.held)
        throw Object.assign(new Error("EBUSY: resource busy or locked"), {
          code: "EBUSY",
        });
      return real.truncateSync(...args);
    }) as typeof real.truncateSync,
    readFileSync: ((...args: Parameters<typeof real.readFileSync>) => {
      state.wholeReads.push(String(args[0]));
      return real.readFileSync(...args);
    }) as typeof real.readFileSync,
    appendFileSync: (
      file: Parameters<typeof real.appendFileSync>[0],
      data: Parameters<typeof real.appendFileSync>[1],
      opts?: Parameters<typeof real.appendFileSync>[2],
    ) => {
      if (state.failNext) {
        state.failNext = false;
        // The dangerous shape: a PARTIAL line reaches disk, then the call
        // throws. Truncated mid-JSON with no trailing newline.
        real.appendFileSync(file, String(data).slice(0, 12), opts);
        throw Object.assign(new Error("ENOSPC: no space left on device"), {
          code: "ENOSPC",
        });
      }
      return real.appendFileSync(file, data, opts);
    },
  };
});

const { readSessionFile } = await import("./read-session-file.js");
const { V2RecordPersister } = await import("./v2-record-persister.js");

describe("V2RecordPersister — failed append must not fuse (audit S10)", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "v2-fuse-"));
    state.failNext = false;
    state.full = false;
    state.held = false;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const newPersister = (id: string) =>
    V2RecordPersister.forNewSession({
      sessionId: id,
      workspaceRoot: "/w",
      startedAt: new Date("2026-06-18T00:00:00.000Z"),
      transcriptDir: tmp,
      now: () => "2026-06-18T09:30:00.000Z",
    });

  const texts = (file: string) =>
    readSessionFile(file).record.map((b) => (b as { text?: string }).text);

  it("heals the partial tail on the NEXT append instead of fusing", () => {
    const p = newPersister("fuse");
    p.appendBlock({ kind: "user", text: "u1" });

    // The failing write must still throw LOUDLY — history is never silently
    // dropped; the turn fails and the caller sees why, by a code of its own
    // (2026-12-28): under the system's, the notice read "connection lost".
    state.failNext = true;
    let thrown: unknown;
    try {
      p.appendBlock({ kind: "herta", surface: "speech", text: "h1" });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({
      name: "RecordUnsavedError",
      code: "record-unsaved",
      message: expect.stringContaining("ENOSPC"),
      cause: { code: "ENOSPC" },
    });

    // …and then the follow-up write session.ts performs on the SAME
    // persister, which is what used to fuse the line.
    p.appendTurnEnd("failed", "2026-06-18T10:00:00.000Z");

    // Pre-fix: SessionFileError("corrupt-line"), permanently.
    expect(texts(p.sessionFile)).toEqual(["u1"]);
  });

  it("keeps the session openable AND appendable afterwards", () => {
    const p = newPersister("recover");
    p.appendBlock({ kind: "user", text: "u1" });
    state.failNext = true;
    expect(() => p.appendBlock({ kind: "user", text: "lost" })).toThrow();

    p.appendBlock({ kind: "user", text: "u2" });
    // The failed block never landed, but nothing before it was damaged and
    // the conversation keeps working.
    expect(texts(p.sessionFile)).toEqual(["u1", "u2"]);
  });

  it("survives a failure on the workspace_set meta line too", () => {
    // Every append path shares the guard, not just appendBlock.
    const p = newPersister("meta");
    p.appendBlock({ kind: "user", text: "u1" });
    state.failNext = true;
    expect(() =>
      p.appendWorkspaceSet("/some/where", "2026-06-18T10:00:00.000Z"),
    ).toThrow();
    p.appendBlock({ kind: "user", text: "u2" });
    expect(texts(p.sessionFile)).toEqual(["u1", "u2"]);
  });

  it("on a disk that is still full the tail is cut in place, not copied (review 2026-12-24)", () => {
    const p = newPersister("full");
    p.appendBlock({ kind: "user", text: "u1" });
    state.failNext = true;
    expect(() => p.appendBlock({ kind: "user", text: "lost" })).toThrow();
    state.full = true;
    p.appendTurnEnd("failed", "2026-06-18T10:00:00.000Z");
    const lines = readFileSync(p.sessionFile, "utf8").split("\n");
    expect(lines.map((l) => l.slice(0, 10))).toEqual([
      '{"_kind":"',
      '{"kind":"u',
      '{"_kind":"',
      "",
    ]);
  });

  it("a tail that cannot be cut is not written after: the append fails, and the next one mends it", () => {
    const p = newPersister("held");
    p.appendBlock({ kind: "user", text: "u1" });
    state.failNext = true;
    expect(() => p.appendBlock({ kind: "user", text: "lost" })).toThrow();
    const torn = readFileSync(p.sessionFile, "utf8");
    state.held = true;
    expect(() => p.appendBlock({ kind: "user", text: "u2" })).toThrow(
      expect.objectContaining({ code: "record-unsaved" }),
    );
    expect(readFileSync(p.sessionFile, "utf8")).toBe(torn);
    state.held = false;
    p.appendBlock({ kind: "user", text: "u3" });
    expect(readFileSync(p.sessionFile, "utf8")).not.toContain("lost");
    expect(texts(p.sessionFile)).toEqual(["u1", "u3"]);
  });

  it("does no healing on the happy path", () => {
    const p = newPersister("clean");
    p.appendBlock({ kind: "user", text: "u1" });
    p.appendBlock({ kind: "user", text: "u2" });
    p.appendTurnEnd("completed", "2026-06-18T10:00:00.000Z");
    expect(console.warn).not.toHaveBeenCalled();
    expect(texts(p.sessionFile)).toEqual(["u1", "u2"]);
  });

  it("a clean resume looks at ONE byte, not the whole transcript (perf audit 2026-09-20)", () => {
    // The heal's fast path used to `readFileSync` + decode the entire file —
    // tens of megabytes for a long session — right after readSessionFile had
    // read it, to test its last character. A multi-byte last block proves the
    // byte test is exact: `\n` is never part of a UTF-8 sequence.
    const p = newPersister("resume-clean");
    p.appendBlock({ kind: "user", text: "结尾是多字节字符：黑塔😀" });
    state.wholeReads.length = 0;
    const resumed = V2RecordPersister.forResume({
      sessionFile: p.sessionFile,
      now: () => "2026-06-18T11:00:00.000Z",
    });
    expect(state.wholeReads.filter((f) => f === p.sessionFile)).toEqual([]);
    resumed.appendBlock({ kind: "user", text: "u2" });
    expect(console.warn).not.toHaveBeenCalled();
    expect(texts(p.sessionFile)).toEqual(["结尾是多字节字符：黑塔😀", "u2"]);
  });

  it("…and a resume onto a crashed tail reads back only as far as that line, and heals it", () => {
    const p = newPersister("resume-crashed");
    p.appendBlock({ kind: "user", text: "u1" });
    state.failNext = true;
    expect(() => p.appendBlock({ kind: "user", text: "lost" })).toThrow();
    state.wholeReads.length = 0;
    const resumed = V2RecordPersister.forResume({
      sessionFile: p.sessionFile,
      now: () => "2026-06-18T11:00:00.000Z",
    });
    expect(state.wholeReads.filter((f) => f === p.sessionFile)).toEqual([]);
    expect(console.warn).toHaveBeenCalledTimes(1);
    resumed.appendBlock({ kind: "user", text: "u2" });
    expect(texts(p.sessionFile)).toEqual(["u1", "u2"]);
  });
});
