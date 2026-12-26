import type { Dirent, Stats } from "node:fs";
import {
  type FileHandle,
  lstat,
  open,
  readdir,
  readFile,
  rm,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  dreamDirFor,
  managedWorkspaceDir,
  narrativeDirFor,
  recapCachePath,
  renameWithRetry,
  workspacesBaseDir,
} from "@herta/core";
import { BackupError, backupErrorOf } from "./errors.js";
import {
  BACKUP_VERSION,
  type BackupManifest,
  isSessionId,
  keptInLedger,
  keptInWorkspace,
  MANIFEST_NAME,
  SETTINGS_NAME,
} from "./layout.js";
import { ArchiveWriteError, ZipFile, ZipWriter } from "./zip-file.js";

/**
 * Everything the app keeps for the user, written into one zip file (ADR
 * 0097). What goes in and under which names is `layout.ts`'s; this file finds
 * it on the disk and copies it.
 */

/** The machine a backup is made on, or put back on. */
export interface BackupHost {
  /** The app's own folder: `<root>/.herta` holds the sessions. */
  readonly root: string;
  /** The user's home: `<home>/.herta/workspaces` holds what 板砖 made. */
  readonly home: string;
}

export interface CreateBackupOptions extends BackupHost {
  /** Where the user wants it. A file there gives way only to a finished
   *  backup. */
  readonly file: string;
  readonly appVersion: string;
  /** The settings as the host wants them kept: no key, no permission. */
  readonly settings: unknown;
  readonly signal?: AbortSignal;
  /** Bytes copied, of the bytes there are. */
  readonly onProgress?: (done: number, total: number) => void;
  readonly now?: () => Date;
}

export interface BackupMade {
  readonly sessions: number;
  /** The size of the backup itself. */
  readonly bytes: number;
  /** Files that are not in it: they could not be read, or they are links. */
  readonly leftOut: number;
}

interface Found {
  readonly files: {
    readonly name: string;
    readonly path: string;
    readonly size: number;
    /** Its bytes, when they were read as it was found. */
    readonly data?: Buffer;
  }[];
  /** Folders that hold nothing. */
  readonly folders: { name: string; mtimeMs: number }[];
  leftOut: number;
}

const STATS_AT_ONCE = 64;

async function statsOf(
  paths: readonly string[],
): Promise<readonly (Stats | null)[]> {
  const out: (Stats | null)[] = [];
  for (let i = 0; i < paths.length; i += STATS_AT_ONCE) {
    out.push(
      ...(await Promise.all(
        paths
          .slice(i, i + STATS_AT_ONCE)
          .map((p) => lstat(p).catch(() => null)),
      )),
    );
  }
  return out;
}

interface WalkOptions {
  /** Files that must not go in: the backup itself. */
  readonly not: ReadonlySet<string>;
  readonly signal?: AbortSignal;
}

/** Add every file below `base`, where there is one, to `found`, named under
 *  `prefix`; `keep` says whether a path below it goes along. Links are
 *  counted and never followed: one may lead anywhere on the machine. */
async function walk(
  base: string,
  prefix: string,
  found: Found,
  opts: WalkOptions,
  keep: (path: readonly string[], folder: boolean) => boolean = () => true,
): Promise<void> {
  if ((await lstat(base).catch(() => null))?.isDirectory() !== true) return;
  const pending: (readonly string[])[] = [[]];
  for (;;) {
    const at = pending.pop();
    if (at === undefined) return;
    opts.signal?.throwIfAborted();
    const dir = join(base, ...at);
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      found.leftOut += 1;
      continue;
    }
    // A Python environment is installed again, as `node_modules` is.
    if (at.length > 0 && entries.some((e) => e.name === "pyvenv.cfg")) continue;
    const files: (readonly string[])[] = [];
    for (const e of entries) {
      const path = [...at, e.name];
      if (e.isSymbolicLink()) {
        if (keep(path, false)) found.leftOut += 1;
      } else if (e.isDirectory()) {
        if (keep(path, true)) pending.push(path);
      } else if (e.isFile() && keep(path, false)) {
        if (!opts.not.has(join(base, ...path))) files.push(path);
      }
    }
    if (entries.length === 0 && at.length > 0) {
      const st = await lstat(dir).catch(() => null);
      found.folders.push({
        name: `${prefix}/${at.join("/")}`,
        mtimeMs: st?.mtimeMs ?? 0,
      });
    }
    const stats = await statsOf(files.map((path) => join(base, ...path)));
    for (const [i, path] of files.entries()) {
      const size = stats[i]?.size;
      if (size === undefined) found.leftOut += 1;
      else {
        found.files.push({
          name: `${prefix}/${path.join("/")}`,
          path: join(base, ...path),
          size,
        });
      }
    }
  }
}

/** The names of the records in `dir`: the sessions' ids. */
async function recordNames(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(
    (err: unknown) => {
      if ((err as { code?: string }).code === "ENOENT") return [];
      throw err;
    },
  );
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".jsonl"))
    .map((e) => e.name.slice(0, -".jsonl".length));
}

/** All there is to back up but her dreams. The sessions come first: a turn
 *  begun while the rest is copied finds its session already in. */
async function find(
  { root, home }: BackupHost,
  opts: WalkOptions,
): Promise<Found & { readonly sessions: number }> {
  const state = join(root, ".herta");
  const transcripts = join(state, "transcript", "v2");
  const records = await recordNames(transcripts);
  const ids = records.filter(isSessionId).sort();
  const found: Found = {
    files: [],
    folders: [],
    // Under a name the app does not give, and no restore would take.
    leftOut: records.length - ids.length,
  };

  const one = async (name: string, path: string): Promise<void> => {
    const st = await lstat(path).catch(() => null);
    if (st?.isFile() === true) found.files.push({ name, path, size: st.size });
  };
  for (const id of ids) {
    await one(`sessions/${id}.jsonl`, join(transcripts, `${id}.jsonl`));
    await one(
      `sessions/${id}.title.json`,
      join(transcripts, `${id}.title.json`),
    );
    await one(`sessions/${id}.recap.json`, recapCachePath(root, id));
  }

  await walk(join(state, "memory"), "memory", found, opts);
  for (const id of ids) {
    const dir = join(state, "attachments", id);
    await walk(dir, `attachments/${id}`, found, opts);
  }
  const base = workspacesBaseDir(home);
  for (const id of ids) {
    const dir = managedWorkspaceDir(base, id);
    if (dir === null) continue;
    await walk(dir, `workspaces/${id}`, found, opts, keptInWorkspace);
  }
  return { ...found, sessions: ids.length };
}

/** Her dreams. A pass may be at work on them, which moves its pages first and
 *  writes its ledger after: the ledger is read before the pages are looked
 *  for, so it never names one that is not here. */
async function findDreams(root: string, opts: WalkOptions): Promise<Found> {
  const found: Found = { files: [], folders: [], leftOut: 0 };
  for (const lang of ["zh", "en"] as const) {
    const dir = dreamDirFor(root, lang);
    const prefix = `dreams/${lang}/ledger`;
    const path = join(dir, "manifest.json");
    const data = await readFile(path).catch(() => null);
    if (data !== null) {
      const name = `${prefix}/manifest.json`;
      found.files.push({ name, path, size: data.length, data });
    }
    await walk(
      narrativeDirFor(root, lang),
      `dreams/${lang}/pages`,
      found,
      opts,
    );
    await walk(
      dir,
      prefix,
      found,
      opts,
      (p) =>
        keptInLedger(p) && (data === null || p.join("/") !== "manifest.json"),
    );
  }
  return found;
}

/** Write the backup. Throws a `BackupError`; nothing is left behind then,
 *  and a file that was there before is still there. */
export async function createBackup(
  opts: CreateBackupOptions,
): Promise<BackupMade> {
  const file = resolve(opts.file);
  const partial = `${file}.partial`;
  const { signal } = opts;
  const at = (opts.now ?? (() => new Date()))();
  let out: FileHandle;
  try {
    out = await open(partial, "w");
  } catch (err) {
    throw backupErrorOf(err, "unwritable");
  }
  let made: BackupMade;
  try {
    const walking: WalkOptions = {
      not: new Set([file, partial]),
      ...(signal !== undefined ? { signal } : {}),
    };
    const found = await find(opts, walking);
    // Looked for last and copied first: a page a pass moves in between would
    // be missed.
    const dreams = await findDreams(opts.root, walking);
    const files = [...dreams.files, ...found.files];
    const total = files.reduce((n, f) => n + f.size, 0);
    const zip = new ZipWriter(out);
    const manifest: BackupManifest = {
      kind: "herta-backup",
      version: BACKUP_VERSION,
      createdAt: at.toISOString(),
      appVersion: opts.appVersion,
      platform: process.platform,
      root: opts.root,
      home: opts.home,
    };
    const json = (value: unknown): Buffer =>
      Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
    const meta = { mtimeMs: at.getTime() };
    await zip.addBytes(MANIFEST_NAME, json(manifest), meta);
    await zip.addBytes(SETTINGS_NAME, json(opts.settings), meta);
    let done = 0;
    let leftOut = found.leftOut + dreams.leftOut;
    opts.onProgress?.(0, total);
    for (const f of files) {
      signal?.throwIfAborted();
      const before = done;
      if (f.data !== undefined) {
        await zip.addBytes(f.name, f.data, meta);
      } else {
        const added = await zip.addFile(f.name, f.path, {
          ...(signal !== undefined ? { signal } : {}),
          onBytes: (n) => {
            done += n;
            opts.onProgress?.(done, total);
          },
        });
        if (!added) leftOut += 1;
      }
      // What it said it holds, whatever was read of it.
      done = before + f.size;
      opts.onProgress?.(done, total);
    }
    for (const f of [...dreams.folders, ...found.folders]) {
      await zip.addFolder(f.name, { mtimeMs: f.mtimeMs });
    }
    const bytes = await zip.finish();
    signal?.throwIfAborted();
    await out.close();
    // Read back before it takes its name: a drive can take a write and not
    // have it.
    const back = await ZipFile.open(partial).catch(() => null);
    await back?.close();
    if (back?.entries.length !== zip.entries) {
      throw new BackupError("unwritable");
    }
    // Refused where another program holds the older backup of that name.
    await renameWithRetry(partial, file).catch((err: unknown) => {
      throw new ArchiveWriteError(err);
    });
    made = { sessions: found.sessions, bytes, leftOut };
  } catch (err) {
    await out.close().catch(() => undefined);
    await rm(partial, { force: true }).catch(() => undefined);
    throw signal?.aborted === true
      ? new BackupError("cancelled")
      : backupErrorOf(err, "failed");
  }
  return made;
}
