import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { entryOf, type MemoryItem, writeFileAtomic } from "@herta/core";
import { REMEMBERED_REPLACES, rememberedRowBody } from "@herta/herta";
import { FileMemoryManager, parseStore } from "@herta/memory";

/**
 * The facts every session shared, taken to the folders they were saved in
 * (ADR 0060 amendment 2026-12-30).
 *
 * The installed app kept what 板砖 saved in one file under its own data
 * folder, whatever folder the run worked in, and gave all of it to every
 * run. Each fact now goes to the folder of every session whose record shows
 * it being saved (its `↳ remembered:` row, written since 0.1.8, the first
 * release to save any by default), and where no record does, to the folder of
 * the session its run's id names (since 0.2.0). A folder that is not there
 * gets nothing: it is not made for this (ADR 0094).
 *
 * What has no folder, or found its store full, and any line that could not be
 * read stay beside the file as `unsorted.jsonl`, which nothing reads; the file
 * itself goes. So its being there is the only mark this needs: a start that
 * finds none reads one name and is done, and one cut short does it all again,
 * which adds no fact twice. No backup holds it, and no restore puts one here:
 * another person's would name the user's own folders for its facts.
 *
 * Returns how many facts found a folder. A record or a folder it cannot use
 * is passed over. It throws where the file or the list of records cannot be
 * read, or the rest not written: the file is still there then, for the next
 * start.
 */
export async function sortSharedMemory(opts: {
  /** The app's own data folder: no folder 板砖 works in. */
  readonly root: string;
  readonly transcriptDir: string;
}): Promise<number> {
  const dir = join(opts.root, ".herta", "memory");
  const file = join(dir, "project.jsonl");
  const raw = await textOf(file);
  if (raw === null) return 0;
  const { items, unread } = parseStore(raw);

  const placed = new Set<MemoryItem>();
  const own = await stat(opts.root, { bigint: true });
  for (const [folder, facts] of await foldersOf(items, opts.transcriptDir)) {
    try {
      const there = await stat(folder, { bigint: true });
      if (!there.isDirectory()) continue;
      // The app's own folder, however a record spells it: its store is the
      // file being sorted.
      if (there.dev === own.dev && there.ino === own.ino) continue;
      const store = new FileMemoryManager({ workspaceRoot: folder });
      const left = new Set(await store.merge(facts));
      for (const fact of facts) if (!left.has(fact)) placed.add(fact);
    } catch {
      // gone, or not to be written
    }
  }

  const rest = [
    ...items.filter((it) => !placed.has(it)).map((it) => JSON.stringify(it)),
    ...unread,
  ];
  if (rest.length > 0) {
    const kept = join(dir, "unsorted.jsonl");
    const before = ((await textOf(kept)) ?? "").split("\n");
    const lines = new Set([...before, ...rest].filter((l) => l.length > 0));
    await writeFileAtomic(kept, [...lines].map((l) => `${l}\n`).join(""));
  }
  await rm(file, { force: true });
  return placed.size;
}

async function textOf(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

const META = Buffer.from('{"_kind":');
/** How a memory-save row's body begins in a record's JSON. */
const ROW = Buffer.from(`"body":"${rememberedRowBody("")}`);

/** The facts by the folders they were saved in, from the session records. */
async function foldersOf(
  items: readonly MemoryItem[],
  transcriptDir: string,
): Promise<Map<string, MemoryItem[]>> {
  const folders = new Map<string, MemoryItem[]>();
  if (items.length === 0) return folders;
  const add = (folder: string, fact: MemoryItem): void => {
    const facts = folders.get(folder) ?? [];
    if (!facts.includes(fact)) facts.push(fact);
    folders.set(folder, facts);
  };
  const shown = items.map((it) => ({ it, body: rememberedRowBody(it.text) }));
  const seen = new Set<MemoryItem>();
  /** Where the session a fact's run belonged to worked last. */
  const byRun = new Map<MemoryItem, string>();

  for (const name of await readdir(transcriptDir)) {
    if (!name.endsWith(".jsonl")) continue;
    const run = `${name.slice(0, -".jsonl".length)}-`;
    const own = items.filter((it) => String(it.sourceSession).startsWith(run));
    let buf: Buffer;
    try {
      buf = await readFile(join(transcriptDir, name));
    } catch {
      continue;
    }
    let row = buf.indexOf(ROW);
    if (row === -1 && own.length === 0) continue;
    // The lines that matter, by their bytes, so a long record is not decoded
    // to find them; each is read as every reader reads it (`entryOf`).
    let folder: string | null = null;
    for (let start = 0, end = 0; start < buf.length; start = end + 1) {
      const nl = buf.indexOf(0x0a, start);
      end = nl === -1 ? buf.length : nl;
      const hit = row !== -1 && row < end;
      if (!hit && !buf.subarray(start, start + META.length).equals(META)) {
        continue;
      }
      const entry = entryOf(buf.toString("utf8", start, end));
      folder = folderAfter(entry, folder);
      if (!hit) continue;
      row = buf.indexOf(ROW, end);
      const body = entry?.body;
      if (folder === null || typeof body !== "string") continue;
      for (const { it, body: saved } of shown) {
        if (body !== saved && !body.startsWith(saved + REMEMBERED_REPLACES)) {
          continue;
        }
        add(folder, it);
        seen.add(it);
      }
    }
    if (folder !== null) for (const it of own) byRun.set(it, folder);
  }
  for (const [it, folder] of byRun) if (!seen.has(it)) add(folder, it);
  return folders;
}

/** The folder 板砖 works in once `entry` has been read, as opening the
 *  session finds it (`resolveEffectiveWorkspace`). */
function folderAfter(
  entry: Record<string, unknown> | null,
  before: string | null,
): string | null {
  const text = (v: unknown): string | undefined =>
    typeof v === "string" && v.length > 0 ? v : undefined;
  if (entry?._kind === "workspace_set") return text(entry.path) ?? before;
  if (entry?._kind !== "session_meta") return before;
  return text(entry.backendWorkspace) ?? text(entry.workspaceRoot) ?? before;
}
