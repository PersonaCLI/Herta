import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  ensureHertaGitignore,
  type MemoryItem,
  type MemoryManager,
  type MemoryQuery,
  type MemoryReplaceOutcome,
  memoryConfirmedAt,
  normalizeMemoryHandle,
  renameWithRetry,
} from "@herta/core";

const ITEM_CAP = 200;
const MEMORY_DIR_NAME = ".herta/memory";
const PROJECT_FILE_NAME = "project.jsonl";
/** Far above what a store comes to (200 facts of 800 characters). A project
 *  folder may hold any file under the store's name, and one past this is not
 *  read into every run. */
const STORE_MAX_BYTES = 4 * 1024 * 1024;

export interface FsShim {
  readFile: (p: string) => Promise<Buffer>;
  writeFile: (p: string, data: string) => Promise<void>;
  /** Makes one folder in a folder that is there; one that exists is fine. */
  mkdir: (p: string) => Promise<void>;
  rename: (oldP: string, newP: string) => Promise<void>;
}

export interface FileMemoryManagerDeps {
  workspaceRoot: string;
  fs?: FsShim;
}

const defaultFs: FsShim = {
  readFile: async (p) => {
    const found = await lstat(p);
    // A project can bring a link under the store's name. What it leads to is
    // not read: a save writes the lines it cannot read back, into the project.
    if (!found.isFile()) throw new Error(`no plain file: ${p}`);
    if (found.size > STORE_MAX_BYTES) {
      throw new Error(`too large to be a memory store: ${p}`);
    }
    return readFile(p);
  },
  writeFile,
  mkdir: async (p) => {
    try {
      await mkdir(p);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  },
  rename,
};

function isMissingFsError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: string }).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function dedupeKey(item: { kind: string; text: string }): string {
  return `${item.kind}\x00${item.text}`;
}

/**
 * Saves queue per FILE, process-wide (release review 2026-10-13). Each
 * manager used to queue only its own: two managers on one workspace in one
 * process both read the file, and the second write dropped the first's
 * fact — and with a counter of their own, both named their tmp file
 * `<pid>-1` and the loser's rename threw ENOENT. A different process still
 * narrows to the write window (see `saveInner`).
 */
const saveTails = new Map<string, Promise<void>>();
let tmpCounter = 0;

function fileKey(p: string): string {
  const abs = resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

/** The `count` most recently confirmed of `items`, in the order they were. */
function mostRecent(items: MemoryItem[], count: number): MemoryItem[] {
  if (items.length <= count) return items;
  const giveWay = new Set(
    [...items]
      .sort((a, b) => memoryConfirmedAt(a).localeCompare(memoryConfirmedAt(b)))
      .slice(0, items.length - count),
  );
  return items.filter((it) => !giveWay.has(it));
}

/** The store with `item` saved into it: a re-confirmation when the same
 *  fact is there, otherwise an append, the least recently confirmed fact
 *  giving way at the cap. */
function withSaved(existing: MemoryItem[], item: MemoryItem): MemoryItem[] {
  const incomingKey = dedupeKey(item);
  const same = existing.findIndex((it) => dedupeKey(it) === incomingKey);
  if (same >= 0) {
    // The same fact saved again RE-CONFIRMS it (ADR 0077): recall shows
    // its age from the last confirmation, and a newer reason replaces the
    // old one. Its place and its id stay.
    const prior = existing[same] as MemoryItem;
    const confirmed: MemoryItem = {
      ...prior,
      lastSeen: item.lastSeen,
      ...(item.why !== undefined ? { why: item.why } : {}),
    };
    return existing.map((it, i) => (i === same ? confirmed : it));
  }
  return [...mostRecent(existing, ITEM_CAP - 1), item];
}

export class FileMemoryManager implements MemoryManager {
  private readonly fs: FsShim;
  private readonly dir: string;
  private readonly path: string;
  /** Keeps `.herta` out of the user's commits: a note can be the first
   *  thing written there. Not with a caller's own file system. */
  private readonly keepOutOfGit: () => void;
  private cache: MemoryItem[] | undefined;

  constructor(deps: FileMemoryManagerDeps) {
    this.fs = deps.fs ?? defaultFs;
    this.keepOutOfGit =
      deps.fs === undefined
        ? () => ensureHertaGitignore(deps.workspaceRoot)
        : () => undefined;
    this.dir = join(deps.workspaceRoot, MEMORY_DIR_NAME);
    this.path = join(this.dir, PROJECT_FILE_NAME);
  }

  /**
   * Reads the ON-DISK truth on every call, for the same reason `save` does
   * (finding 19): GUI + CLI on one workspace is supported, and the store's
   * one production reader — the backend runtime at brief start (ADR 0060)
   * — would otherwise serve a boot-time snapshot for the life of the
   * process, blind to every fact the other process saved. The file is at
   * most 200 lines; one read per dispatch is nothing. The cache still
   * refreshes here so `currentItems()` keeps its no-I/O contract.
   */
  async recall(query: MemoryQuery): Promise<MemoryItem[]> {
    const items = await this.readAll();
    this.cache = items;
    return items.filter((it) => {
      if (query.scope !== undefined && it.scope !== query.scope) return false;
      if (query.kind !== undefined && it.kind !== query.kind) return false;
      return true;
    });
  }

  save(item: MemoryItem): Promise<void> {
    return this.queued(() => this.saveInner(item));
  }

  /**
   * A correction (ADR 0077 amendment 2026-11-09): the fact `handle` names
   * goes and `item` is saved in its place, in the same queue as `save` and
   * against the same on-disk truth.
   */
  replace(handle: string, item: MemoryItem): Promise<MemoryReplaceOutcome> {
    return this.queued(() => this.replaceInner(handle, item));
  }

  /**
   * Take in facts another store held, as they were there: ids, dates,
   * reasons. What is here stays as it is. Below the cap there may not be room
   * for all: the least recently confirmed are left out, and returned.
   */
  merge(items: readonly MemoryItem[]): Promise<readonly MemoryItem[]> {
    return this.queued(() =>
      this.writeMerged((existing) => {
        const here = new Set(existing.map(dedupeKey));
        const fresh = items.filter((it) => {
          const key = dedupeKey(it);
          if (here.has(key)) return false;
          here.add(key);
          return true;
        });
        const room = Math.max(0, ITEM_CAP - existing.length);
        const next = [...existing, ...mostRecent(fresh, room)];
        const held = new Set(next.map(dedupeKey));
        return {
          next: next.length === existing.length ? null : next,
          outcome: items.filter((it) => !held.has(dedupeKey(it))),
        };
      }),
    );
  }

  /** Take out the facts `picks` names: the owner's own removal, from the
   *  list they are shown. False when none was there; then nothing is
   *  written. */
  remove(picks: (item: MemoryItem) => boolean): Promise<boolean> {
    return this.queued(() =>
      this.writeMerged((existing) => {
        const next = existing.filter((it) => !picks(it));
        const found = next.length < existing.length;
        return { next: found ? next : null, outcome: found };
      }),
    );
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    // Serialize the process's writes to this file behind a promise chain
    // (audit 2026-07-10, finding 19; per file since 2026-10-13); a failed
    // write never poisons the chain, and its rejection reaches its own
    // caller. The entry goes once the chain is idle.
    const key = fileKey(this.path);
    const tail = saveTails.get(key) ?? Promise.resolve();
    const run = tail.then(work, work);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    saveTails.set(key, settled);
    void settled.then(() => {
      if (saveTails.get(key) === settled) saveTails.delete(key);
    });
    return run;
  }

  private async saveInner(item: MemoryItem): Promise<void> {
    // Merge against the ON-DISK truth, not the boot-time cache (audit
    // 2026-07-10, finding 19): GUI + CLI on one workspace is a supported
    // combination, and each process rewrote the whole file from its own
    // stale cache — every save erased the other process's items
    // (last-writer-wins). `writeMerged` reads again just before it writes.
    await this.writeMerged((existing) => ({
      next: withSaved(existing, item),
      outcome: undefined,
    }));
  }

  private async replaceInner(
    handle: string,
    item: MemoryItem,
  ): Promise<MemoryReplaceOutcome> {
    const h = normalizeMemoryHandle(handle);
    return this.writeMerged<MemoryReplaceOutcome>((existing) => {
      const named =
        h === null
          ? []
          : existing.filter(
              (it) =>
                typeof it.id === "string" && it.id.toLowerCase().startsWith(h),
            );
      if (named.length !== 1) {
        return {
          next: null,
          outcome: {
            ok: false,
            reason: named.length === 0 ? "not_found" : "ambiguous",
          },
        };
      }
      const replaced = named[0] as MemoryItem;
      return {
        next: withSaved(
          existing.filter((it) => it !== replaced),
          item,
        ),
        outcome: { ok: true, replaced },
      };
    });
  }

  /**
   * Write what `plan` makes of the store as it is on disk (owner
   * 2026-11-16: merge on write, no lock file). The queue serializes this
   * process; the CLI and the desktop on one workspace are two. After the
   * new file is written beside the store, the store is read once more: when
   * another process wrote it in the meantime, the plan runs again on what is
   * there now, so its fact is kept. A write between that last read and the
   * rename can still be lost — the window is one read and one rename long,
   * where it used to be the whole save. `next: null` writes nothing.
   */
  private async writeMerged<T>(
    plan: (existing: MemoryItem[]) => {
      readonly next: MemoryItem[] | null;
      readonly outcome: T;
    },
  ): Promise<T> {
    // Unique tmp per save AND per process: with the shared `.tmp` name, two
    // overlapping writers renamed each other's tmp away and the loser threw
    // ENOENT (finding 19's second half). One name for the whole save: a
    // second attempt writes over the first's.
    let tmp: string | undefined;
    let raw = await this.readRaw();
    for (let attempt = 1; ; attempt++) {
      const { items: existing, unread } = parseStore(raw);
      const { next, outcome } = plan(existing);
      if (next === null) {
        this.cache = existing;
        return outcome;
      }
      if (tmp === undefined) {
        // One by one, never `recursive`: that makes the workspace too, and
        // a project folder moved away during a run came back, empty (ADR
        // 0094). ENOENT where it is gone.
        await this.fs.mkdir(dirname(this.dir));
        await this.fs.mkdir(this.dir);
        this.keepOutOfGit();
        tmpCounter += 1;
        tmp = `${this.path}.${process.pid}-${tmpCounter}.tmp`;
      }
      await this.fs.writeFile(
        tmp,
        [...next.map((it) => JSON.stringify(it)), ...unread]
          .map((line) => `${line}\n`)
          .join(""),
      );
      const now = await this.readRaw();
      if (now === raw || attempt >= MERGE_ATTEMPTS) {
        // Tried again where Windows holds the target for a moment (an
        // antivirus, OneDrive): one refusal lost the fact 板砖 had just been
        // told to keep.
        await renameWithRetry(tmp, this.path, { rename: this.fs.rename });
        this.cache = next;
        return outcome;
      }
      raw = now;
    }
  }

  currentItems(): readonly MemoryItem[] {
    return this.cache ?? [];
  }

  private async readAll(): Promise<MemoryItem[]> {
    // The cap holds for a file a project brings too: it was not saved here.
    return mostRecent(parseStore(await this.readRaw()).items, ITEM_CAP);
  }

  /** The store's text, or null when there is no store yet. */
  private async readRaw(): Promise<string | null> {
    try {
      return (await this.fs.readFile(this.path)).toString("utf8");
    } catch (err) {
      if (isMissingFsError(err)) return null;
      throw err;
    }
  }
}

/** How many times one save merges again when the store changed under it.
 *  The last attempt writes even so: a store another process rewrites three
 *  times inside one save is not something to wait out. */
const MERGE_ATTEMPTS = 3;

/** Whether a line's value is a fact: the two strings everything here and in
 *  the recall reads. Its other fields are read with care where they are
 *  used. */
function isFact(value: unknown): value is MemoryItem {
  if (typeof value !== "object" || value === null) return false;
  const { kind, text } = value as Partial<Record<keyof MemoryItem, unknown>>;
  return typeof kind === "string" && typeof text === "string";
}

/**
 * The store's facts, and the lines that hold none.
 *
 * A line that is no JSON was passed over, and the next save wrote the file
 * without it. One that is JSON and no fact (`null`, a number, an object with
 * no text) was taken as one, and then every save failed and 板砖 was given
 * no facts at all, without a word (review 2026-12-24). A byte-order mark,
 * which an editor may put at the head of the file, lost the first fact.
 * What cannot be read is now set aside and written back as it was: a
 * mistyped edit can still be put right.
 */
export function parseStore(text: string | null): {
  readonly items: MemoryItem[];
  readonly unread: string[];
} {
  const items: MemoryItem[] = [];
  const unread: string[] = [];
  for (const raw of (text ?? "").replace(/^\uFEFF/, "").split("\n")) {
    const line = raw.trim();
    if (line.length === 0) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      value = null;
    }
    if (isFact(value)) items.push(value);
    else unread.push(line);
  }
  return { items, unread };
}
