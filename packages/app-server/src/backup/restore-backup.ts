import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rm,
  statfs,
  utimes,
} from "node:fs/promises";
import { basename, dirname, join, posix, win32 } from "node:path";
import {
  dreamDirFor,
  narrativeDirFor,
  recapCachePath,
  renameWithRetry,
  workspacesBaseDir,
} from "@herta/core";
import {
  acquireDreamLock,
  parseDreamManifest,
  readDreamManifest,
  takeOverDreamManifest,
  writeDreamManifest,
} from "@herta/knowledge";
import type { BackupHost } from "./create-backup.js";
import { BackupError, backupErrorOf, isDiskFull } from "./errors.js";
import {
  BACKUP_VERSION,
  type BackupManifest,
  type Lang,
  MANIFEST_NAME,
  type Moved,
  movedPath,
  type Place,
  parseManifest,
  placeOf,
  SETTINGS_NAME,
} from "./layout.js";
import { movedSession } from "./moved-session.js";
import { breathe, type ZipEntry, ZipFile } from "./zip-file.js";

/**
 * A backup put back (ADR 0097). It only ever adds: a session that is here
 * stays as it is, a file that is here is never written over, and nothing is
 * deleted. So a wrong backup, or an old one, cannot take anything away, and
 * a restore that was cut short is simply run again.
 */

export interface BackupOverview {
  readonly createdAt: string;
  readonly sessions: number;
  /** Of them, those this machine already has. */
  readonly present: number;
}

export interface RestoreOptions extends BackupHost {
  readonly signal?: AbortSignal;
  /** Bytes put back, of the bytes there are to put back. */
  readonly onProgress?: (done: number, total: number) => void;
  /** A session is all here. Told one by one, because those stay when the
   *  restore is stopped or fails further on. */
  readonly onSession?: (id: string) => void;
}

export interface BackupRestored {
  /** The sessions that were added. */
  readonly added: readonly string[];
  readonly present: number;
  /** Files that could not be put back: damaged in the backup, or under a
   *  name this machine cannot hold. */
  readonly missing: number;
  /** Her dreams: none in the backup, put back, or left out because this
   *  machine's Herta has dreamed on her own ("kept") or was dreaming just
   *  then ("busy"). */
  readonly dreams: "none" | "restored" | "kept" | "busy";
  /** The settings the backup holds, for the host to take what it lacks. */
  readonly settings: unknown;
}

/** Room that stays free: the app itself goes on writing. */
const SPARE_BYTES = 200 * 1024 * 1024;
const SMALL = 16 * 1024 * 1024;
/** Where a file is written before it takes its name: one that is there is
 *  whole. One at a time, so one name serves. */
const HALF = ".herta-restore.tmp";
const DREAM_WAIT_MS = 10_000;

interface Contents {
  readonly manifest: BackupManifest;
  readonly settings: ZipEntry | undefined;
  readonly sessions: ReadonlyMap<string, Parts>;
  readonly memory: readonly Placed[];
  readonly dreams: ReadonlyMap<Lang, readonly Placed[]>;
  /** Entries with no place on this machine. */
  readonly placeless: number;
}

interface Placed {
  readonly entry: ZipEntry;
  readonly place: Place;
}

interface Parts {
  record?: ZipEntry;
  title?: ZipEntry;
  recap?: ZipEntry;
  readonly files: Placed[];
}

/** What an open archive holds. Throws a `BackupError` for one that is not a
 *  backup, or is a later version's. */
async function contentsOf(zip: ZipFile): Promise<Contents> {
  const named = new Map(zip.entries.map((e) => [e.name, e]));
  const own = named.get(MANIFEST_NAME);
  if (own === undefined) throw new BackupError("not_a_backup");
  const manifest = parseManifest(
    (await zip.bytesOfEntry(own, SMALL)).toString("utf8"),
  );
  if (manifest === null) throw new BackupError("not_a_backup");
  if (manifest.version > BACKUP_VERSION) {
    throw new BackupError("newer_version");
  }
  const sessions = new Map<string, Parts>();
  const memory: Placed[] = [];
  const dreams = new Map<Lang, Placed[]>();
  let placeless = 0;
  for (const [i, entry] of zip.entries.entries()) {
    await breathe(i);
    if (entry.name === MANIFEST_NAME || entry.name === SETTINGS_NAME) continue;
    const place = placeOf(entry.name, process.platform);
    if (place === null) {
      placeless += 1;
    } else if ("id" in place) {
      const parts: Parts = sessions.get(place.id) ?? { files: [] };
      sessions.set(place.id, parts);
      if ("path" in place) parts.files.push({ entry, place });
      else parts[place.kind] = entry;
    } else if ("lang" in place) {
      const pages = dreams.get(place.lang) ?? [];
      dreams.set(place.lang, pages);
      pages.push({ entry, place });
    } else {
      memory.push({ entry, place });
    }
  }
  return {
    manifest,
    settings: named.get(SETTINGS_NAME),
    sessions,
    memory,
    dreams,
    placeless,
  };
}

/** What is at `path`: nothing, the file or folder of that very name, or
 *  something else in its place. A link is, since what it leads to is not
 *  ours, and so is another name that answers to this one: `.herta` does to
 *  `HERTA~1` on Windows, and `Makefile` to `makefile` there and on a Mac. */
async function thereAt(
  path: string,
  folder: boolean,
): Promise<"nothing" | "own" | "other"> {
  const st = await lstat(path).catch(() => null);
  if (st === null) return "nothing";
  if (folder ? !st.isDirectory() : !st.isFile()) return "other";
  const real = await realpath(path).catch(() => "");
  return basename(real).normalize() === basename(path).normalize()
    ? "own"
    : "other";
}

const transcriptsOf = (root: string): string =>
  join(root, ".herta", "transcript", "v2");

/** The ids of the sessions this machine has. */
async function sessionsHere(root: string): Promise<ReadonlySet<string>> {
  const names = await readdir(transcriptsOf(root)).catch(() => []);
  return new Set(
    names
      .filter((n) => n.endsWith(".jsonl"))
      .map((n) => n.slice(0, -".jsonl".length)),
  );
}

async function opened(file: string): Promise<ZipFile> {
  try {
    return await ZipFile.open(file);
  } catch (err) {
    throw backupErrorOf(err, "unreadable");
  }
}

/** What the picked file is, before anything of it is put back. */
export async function readBackup(
  file: string,
  host: BackupHost,
): Promise<BackupOverview> {
  const zip = await opened(file);
  try {
    const { manifest, sessions } = await contentsOf(zip);
    const here = await sessionsHere(host.root);
    const ids = [...sessions]
      .filter(([, p]) => p.record !== undefined)
      .map(([id]) => id);
    return {
      createdAt: manifest.createdAt,
      sessions: ids.length,
      present: ids.filter((id) => here.has(id)).length,
    };
  } catch (err) {
    throw backupErrorOf(err, "unreadable");
  } finally {
    await zip.close();
  }
}

/** Writes entries to the disk, and only where nothing is. */
class Putter {
  done = 0;
  missing = 0;
  /** Folders that were made, or looked at, in this restore. */
  private readonly sound = new Set<string>();

  constructor(
    private readonly zip: ZipFile,
    private readonly opts: RestoreOptions,
    private readonly total: number,
  ) {}

  /** The folder at `path` below `base`, made where it is missing; null when
   *  something else is in the way. */
  private async folder(
    base: string,
    path: readonly string[],
  ): Promise<string | null> {
    let dir = base;
    for (const part of path) {
      dir = join(dir, part);
      if (this.sound.has(dir)) continue;
      try {
        await mkdir(dir);
      } catch (err) {
        if (isDiskFull(err)) throw err;
        if ((await thereAt(dir, true)) !== "own") return null;
      }
      this.sound.add(dir);
    }
    return dir;
  }

  private count(bytes: number): void {
    this.done += bytes;
    this.opts.onProgress?.(this.done, this.total);
  }

  /** `entries` need no writing. */
  pass(entries: readonly Placed[]): void {
    this.count(entries.reduce((n, { entry }) => n + entry.size, 0));
  }

  /** `entry` to `path` below `base`, which is there. A file that is there
   *  already stays. False when it could not be written, which is counted. */
  async put(
    entry: ZipEntry,
    base: string,
    path: readonly string[],
    change?: (source: AsyncIterable<Buffer>) => AsyncIterable<Buffer>,
  ): Promise<boolean> {
    this.opts.signal?.throwIfAborted();
    const before = this.done;
    const ok = await this.write(entry, base, path, change);
    if (!ok) this.missing += 1;
    this.done = before;
    this.count(entry.size);
    return ok;
  }

  private async write(
    entry: ZipEntry,
    base: string,
    path: readonly string[],
    change?: (source: AsyncIterable<Buffer>) => AsyncIterable<Buffer>,
  ): Promise<boolean> {
    if (entry.folder) return (await this.folder(base, path)) !== null;
    const dir = await this.folder(base, path.slice(0, -1));
    const name = path[path.length - 1];
    if (dir === null || name === undefined) return false;
    const target = join(dir, name);
    const there = await thereAt(target, false);
    if (there !== "nothing") return there === "own";
    const half = join(dir, HALF);
    let out: FileHandle | undefined;
    try {
      await rm(half, { force: true });
      out = await open(half, "wx", entry.executable ? 0o777 : 0o666);
      const source = this.zip.read(entry);
      for await (const chunk of change?.(source) ?? source) {
        this.opts.signal?.throwIfAborted();
        await out.writeFile(chunk);
        this.count(chunk.length);
      }
      await out.close();
      // The list orders sessions by their files' times.
      if (entry.mtimeMs > 0) {
        const at = new Date(entry.mtimeMs);
        await utimes(half, at, at).catch(() => undefined);
      }
      // A rename writes over what is there: looked at once more, just before.
      const since = await thereAt(target, false);
      if (since !== "nothing") {
        await rm(half, { force: true });
        return since === "own";
      }
      await renameWithRetry(half, target);
      return true;
    } catch (err) {
      await out?.close().catch(() => undefined);
      await rm(half, { force: true }).catch(() => undefined);
      if (this.opts.signal?.aborted === true || isDiskFull(err)) throw err;
      return false;
    }
  }
}

const pathOf = (place: Place): readonly string[] =>
  "path" in place ? place.path : [];

/** One session: what it worked with first and its record last, so a session
 *  is in the list only when all of it is here. */
async function putSession(
  id: string,
  parts: Parts,
  put: Putter,
  host: BackupHost,
  move: (path: string) => string,
): Promise<boolean> {
  if (parts.record === undefined) return false;
  const attachments = join(host.root, ".herta", "attachments");
  const workspaces = workspacesBaseDir(host.home);
  const transcripts = transcriptsOf(host.root);
  const recaps = dirname(recapCachePath(host.root, id));
  for (const dir of [attachments, workspaces, transcripts, recaps]) {
    await mkdir(dir, { recursive: true });
  }
  for (const { entry, place } of parts.files) {
    const base = place.kind === "attachment" ? attachments : workspaces;
    await put.put(entry, base, [id, ...pathOf(place)]);
  }
  if (parts.recap !== undefined) {
    await put.put(parts.recap, recaps, [`${id}.json`]);
  }
  if (parts.title !== undefined) {
    await put.put(parts.title, transcripts, [`${id}.title.json`]);
  }
  return put.put(parts.record, transcripts, [`${id}.jsonl`], (source) =>
    movedSession(source, move),
  );
}

const pageNumber = (file: string): string | undefined =>
  /^### 废案_(\d+)：/.exec(file)?.[1];

/** Her dreams in one language, when this machine's Herta has none. What of
 *  `entries` was not to be written is passed over in `put`'s count. */
async function putDreams(
  lang: Lang,
  entries: readonly Placed[],
  zip: ZipFile,
  put: Putter,
  opts: RestoreOptions,
): Promise<BackupRestored["dreams"]> {
  const written = new Set<Placed>();
  try {
    return await takeDreams(lang, entries, zip, opts, async (one, dir) => {
      written.add(one);
      await put.put(one.entry, dir, pathOf(one.place));
    });
  } finally {
    put.pass(entries.filter((one) => !written.has(one)));
  }
}

async function takeDreams(
  lang: Lang,
  entries: readonly Placed[],
  zip: ZipFile,
  opts: RestoreOptions,
  put: (one: Placed, dir: string) => Promise<void>,
): Promise<BackupRestored["dreams"]> {
  const ledger = entries.find(
    ({ place }) =>
      place.kind === "ledger" &&
      place.path.length === 1 &&
      place.path[0] === "manifest.json",
  );
  if (ledger === undefined) return "none";
  const theirs = parseDreamManifest(
    (await zip.bytesOfEntry(ledger.entry, 4 * SMALL)).toString("utf8"),
  );
  if (theirs === null || theirs.created.length === 0) return "none";
  const dreamDir = dreamDirFor(opts.root, lang);
  const pagesDir = narrativeDirFor(opts.root, lang);
  /** The two ledgers as one, or why there is none to be made. */
  const joinedNow = () => {
    const read = readDreamManifest(dreamDir);
    if (!read.ok) return "kept";
    const mine = new Set(read.manifest.created.map((r) => r.id));
    // This backup was restored here before.
    if (theirs.created.every((r) => mine.has(r.id))) return "none";
    return takeOverDreamManifest(read.manifest, theirs) ?? "kept";
  };
  // Asked before the wait as well: dreams this machine has are not given up
  // for the backup's, whatever a pass is doing with them.
  const first = joinedNow();
  if (typeof first === "string") return first;
  // A pass that runs steps aside for the user within an episode.
  const deadline = Date.now() + DREAM_WAIT_MS;
  let lock = acquireDreamLock(dreamDir, Date.now());
  while (lock === undefined && Date.now() < deadline) {
    opts.signal?.throwIfAborted();
    await new Promise((r) => setTimeout(r, 500));
    lock = acquireDreamLock(dreamDir, Date.now());
  }
  if (lock === undefined) return "busy";
  try {
    const joined = joinedNow();
    if (typeof joined === "string") return joined;
    await mkdir(pagesDir, { recursive: true });
    // The pages the app itself brings are here already, perhaps in a later
    // version: the backup's copy of one gives way to it.
    const dreamed = new Set(theirs.created.map((r) => r.file));
    const here = new Set(
      (await readdir(pagesDir)).map(pageNumber).filter((n) => n !== undefined),
    );
    for (const one of entries) {
      if (one === ledger) continue;
      const page = one.place.kind === "page";
      const file = pathOf(one.place)[0] ?? "";
      const n = page ? pageNumber(file) : undefined;
      if (n !== undefined && !dreamed.has(file) && here.has(n)) continue;
      await put(one, page ? pagesDir : dreamDir);
    }
    // Last: the ledger names pages that are here by now.
    writeDreamManifest(dreamDir, joined);
    return "restored";
  } finally {
    lock.release();
  }
}

/** Put a backup back. Throws a `BackupError`; what had been added by then
 *  stays, and the next restore goes on from there. */
export async function restoreBackup(
  file: string,
  opts: RestoreOptions,
): Promise<BackupRestored> {
  const zip = await opened(file);
  try {
    const contents = await contentsOf(zip);
    const { manifest } = contents;
    const here = await sessionsHere(opts.root);
    const wanted = [...contents.sessions].filter(
      ([id, p]) => p.record !== undefined && !here.has(id),
    );
    const present = [...contents.sessions].filter(
      ([id, p]) => p.record !== undefined && here.has(id),
    ).length;
    const bytesOf = (list: readonly (ZipEntry | undefined)[]): number =>
      list.reduce((n, e) => n + (e?.size ?? 0), 0);
    const total =
      wanted.reduce(
        (n, [, p]) =>
          n +
          bytesOf([p.record, p.title, p.recap, ...p.files.map((f) => f.entry)]),
        0,
      ) +
      bytesOf(contents.memory.map((f) => f.entry)) +
      bytesOf([...contents.dreams.values()].flat().map((f) => f.entry));
    for (const dir of [opts.root, opts.home]) {
      const fs = await statfs(dir).catch(() => null);
      if (fs !== null && fs.bavail * fs.bsize < total + SPARE_BYTES) {
        throw new BackupError("disk_full");
      }
    }

    const put = new Putter(zip, opts, total);
    opts.onProgress?.(0, total);
    const there = manifest.platform === "win32" ? win32 : posix;
    const moves: readonly Moved[] = [
      {
        from: there.join(manifest.home, ".herta", "workspaces"),
        to: workspacesBaseDir(opts.home),
      },
      { from: manifest.root, to: opts.root },
      { from: manifest.home, to: opts.home },
    ];
    const move = (path: string): string =>
      movedPath(path, moves, manifest.platform, process.platform);

    const added: string[] = [];
    for (const [id, parts] of wanted) {
      if (!(await putSession(id, parts, put, opts, move))) continue;
      added.push(id);
      opts.onSession?.(id);
    }
    if (contents.memory.length > 0) {
      const memory = join(opts.root, ".herta", "memory");
      await mkdir(memory, { recursive: true });
      for (const { entry, place } of contents.memory) {
        await put.put(entry, memory, pathOf(place));
      }
    }
    let dreams: BackupRestored["dreams"] = "none";
    for (const [lang, entries] of contents.dreams) {
      const one = await putDreams(lang, entries, zip, put, opts);
      // Two languages, one answer: what was left out is what must be said.
      if (dreams === "none" || one === "kept" || one === "busy") {
        dreams = one === "none" ? dreams : one;
      }
    }
    let settings: unknown = null;
    if (contents.settings !== undefined) {
      try {
        settings = JSON.parse(
          (await zip.bytesOfEntry(contents.settings, SMALL)).toString("utf8"),
        );
      } catch {
        put.missing += 1;
      }
    }
    return {
      added,
      present,
      missing: put.missing + contents.placeless,
      dreams,
      settings,
    };
  } catch (err) {
    throw opts.signal?.aborted === true
      ? new BackupError("cancelled")
      : backupErrorOf(err, "failed");
  } finally {
    await zip.close();
  }
}
