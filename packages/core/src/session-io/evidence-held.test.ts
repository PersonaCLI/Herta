/**
 * A copy of an attached file open in another program (review 2026-12-29).
 * Its own file: the refusal is injected by mocking `rm`, which no program
 * can be made to cause on every system.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { rm as realRm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

const held = vi.hoisted(() => ({ folder: "" }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<{ rm: typeof realRm }>();
  return {
    ...real,
    rm: async (...args: Parameters<typeof realRm>): Promise<void> => {
      if (String(args[0]) === held.folder) {
        throw Object.assign(new Error("EBUSY: resource busy or locked"), {
          code: "EBUSY",
        });
      }
      return real.rm(...args);
    },
  };
});

const { deleteSessionFiles } = await import("./delete-session-files.js");

it("a delete tells which folder of attached copies it had to leave", async () => {
  const base = mkdtempSync(join(tmpdir(), "herta-evidence-held-"));
  const put = (...path: string[]): string => {
    const dir = join(base, ...path.slice(0, -1));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(base, ...path), "x");
    return dir;
  };
  const free = put("a", ".herta", "attachments", "s1", "notes-1a2b.md");
  held.folder = put("b", ".herta", "attachments", "s1", "report-3c4d.docx");
  put("transcripts", "s1.jsonl");
  writeFileSync(
    join(base, "transcripts", "s1.jsonl"),
    [
      { _kind: "session_meta", version: 1, sessionId: "s1" },
      { _kind: "workspace_set", path: join(base, "a"), at: "t" },
      { _kind: "workspace_set", path: join(base, "b"), at: "t" },
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n"),
  );
  const left: string[] = [];
  await deleteSessionFiles(
    join(base, "transcripts"),
    "s1",
    undefined,
    undefined,
    undefined,
    (dir) => left.push(dir),
  );
  expect(left).toEqual([held.folder]);
  expect(existsSync(free)).toBe(false);
  expect(existsSync(join(base, "transcripts", "s1.jsonl"))).toBe(false);
});
