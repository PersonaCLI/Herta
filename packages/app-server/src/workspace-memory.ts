import { createHash } from "node:crypto";
import {
  type MemoryItem,
  memoryConfirmedAt,
  SCOPED_MEMORY_MAX_ITEM_CHARS,
  SCOPED_MEMORY_MAX_WHY_CHARS,
  scopedMemory,
} from "@herta/core";
import type { FileMemoryManager } from "@herta/memory";
import type { WorkspaceMemory } from "./types.js";

/**
 * What 板砖 keeps of the folder it works in, as its owner is shown it (ADR
 * 0077 amendment 2026-12-30): the same store, the same bounds on a line as
 * the recall holds it to, and which facts a run is given. User-only: nothing
 * of it enters the record.
 */

/** Names a fact in the window, which sends it back to have the fact taken
 *  out: of its kind and text, by which the store tells two facts apart. An
 *  id would not do, since a file edited by hand may repeat one or have none. */
export function factKey(item: MemoryItem): string {
  return createHash("sha256")
    .update(`${item.kind}\0${item.text}`)
    .digest("hex")
    .slice(0, 32);
}

const bounded = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

export async function readWorkspaceMemory(
  store: FileMemoryManager,
  of: {
    readonly sessionId: string;
    readonly lang: "zh" | "en";
    readonly ownFolder: boolean;
  },
): Promise<WorkspaceMemory> {
  const items = await store.recall({});
  const given = new Set(scopedMemory(items, of.lang).items);
  // One fact twice in a file edited by hand is one to the store's removal.
  const facts = new Map<string, WorkspaceMemory["facts"][number]>();
  for (const item of [...items].sort((a, b) =>
    memoryConfirmedAt(b).localeCompare(memoryConfirmedAt(a)),
  )) {
    const key = factKey(item);
    if (facts.has(key)) continue;
    const why = typeof item.why === "string" ? item.why.trim() : "";
    const savedAt = memoryConfirmedAt(item);
    facts.set(key, {
      key,
      text: bounded(item.text, SCOPED_MEMORY_MAX_ITEM_CHARS),
      why: why === "" ? null : bounded(why, SCOPED_MEMORY_MAX_WHY_CHARS),
      savedAt: Number.isNaN(Date.parse(savedAt)) ? null : savedAt,
      // A run's id starts with its session's (`backendRunId`).
      ownSession:
        typeof item.sourceSession === "string" &&
        item.sourceSession.startsWith(`${of.sessionId}-`),
      recalled: given.has(item),
    });
  }
  return { ownFolder: of.ownFolder, facts: [...facts.values()] };
}
