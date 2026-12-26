import { type FileHandle, open } from "node:fs/promises";
import { pipeline as join, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createDeflateRaw, createInflateRaw } from "node:zlib";

/**
 * The zip file a backup is kept in (ADR 0097): an ordinary .zip, so the
 * user's data can be opened without the app.
 *
 * Written and read here because the zip library the app already carries
 * keeps an archive in memory and stops at 4 GB, and a backup holds whatever
 * 板砖 made in years of sessions. Both directions stream one entry at a
 * time through Node's own deflate, off the main thread; past 4 GB, or past
 * 65,535 files, the zip64 records are used.
 */

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const END64_LOCATOR = 0x07064b50;
const EXTRA_ZIP64 = 0x0001;
const EXTRA_TIME = 0x5455;

const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
/** From this size on a file gets the 64-bit fields up front: its header is
 *  written before its packed size is known, and what does not compress
 *  comes out a little larger than it went in. */
const BIG_FILE = 0xf0000000;
/** Names are UTF-8. */
const FLAGS = 0x0800;
const STORED = 0;
const DEFLATED = 8;
const CHUNK = 256 * 1024;
/** The directory of a few million files; more is not one of ours. */
const DIRECTORY_MAX = 512 * 1024 * 1024;
/** Entries handled before the event loop gets a turn (ADR 0068). */
const PER_TURN = 4_000;

/** Call it for each entry of a long list: every so often it lets the event
 *  loop run. */
export async function breathe(i: number): Promise<void> {
  if (i % PER_TURN !== PER_TURN - 1) return;
  await new Promise<void>((resolve) => setImmediate(resolve));
}

/** Writing the archive itself failed (a full disk, a drive pulled out), as
 *  opposed to reading one of the files that go in. */
export class ArchiveWriteError extends Error {
  readonly code: string | undefined;
  constructor(cause: unknown) {
    super("the archive could not be written", { cause });
    this.name = "ArchiveWriteError";
    this.code = (cause as { code?: string } | null)?.code;
  }
}

/** Why an archive, or one entry of it, cannot be read. */
export class ZipError extends Error {
  constructor(
    readonly reason: "not_zip" | "damaged",
    detail: string,
  ) {
    super(detail);
    this.name = "ZipError";
  }
}

export interface EntryMeta {
  readonly mtimeMs: number;
  readonly executable?: boolean;
}

/** The two halves of a DOS time stamp, which every zip entry carries. The
 *  exact second is in the time field beside it. */
function dosTime(ms: number): { readonly time: number; readonly date: number } {
  const d = new Date(ms);
  const year = d.getFullYear();
  if (Number.isNaN(year) || year < 1980) return { time: 0, date: 0x21 };
  if (year > 2107) return { time: 0, date: 0xff9f };
  return {
    time:
      (d.getHours() << 11) |
      (d.getMinutes() << 5) |
      Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** The time field: whole seconds since 1970, held to what its 32 bits take. */
function timeField(ms: number): Buffer {
  const b = Buffer.alloc(9);
  b.writeUInt16LE(EXTRA_TIME, 0);
  b.writeUInt16LE(5, 2);
  b.writeUInt8(1, 4);
  const seconds = Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
  b.writeInt32LE(Math.min(0x7fffffff, Math.max(-0x80000000, seconds)), 5);
  return b;
}

/** The 64-bit field, holding `values` in the order the format fixes. */
function wideField(values: readonly number[]): Buffer {
  if (values.length === 0) return Buffer.alloc(0);
  const b = Buffer.alloc(4 + values.length * 8);
  b.writeUInt16LE(EXTRA_ZIP64, 0);
  b.writeUInt16LE(values.length * 8, 2);
  values.forEach((v, i) => {
    b.writeBigUInt64LE(BigInt(v), 4 + i * 8);
  });
  return b;
}

interface Written {
  readonly name: Buffer;
  readonly meta: EntryMeta;
  readonly folder: boolean;
  readonly big: boolean;
  readonly at: number;
  readonly crc: number;
  readonly size: number;
  readonly packed: number;
}

function localHeader(e: Omit<Written, "at">): Buffer {
  const extra = Buffer.concat([
    wideField(e.big ? [e.size, e.packed] : []),
    timeField(e.meta.mtimeMs),
  ]);
  const { time, date } = dosTime(e.meta.mtimeMs);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(LOCAL, 0);
  h.writeUInt16LE(e.big ? 45 : 20, 4);
  h.writeUInt16LE(FLAGS, 6);
  h.writeUInt16LE(e.folder ? STORED : DEFLATED, 8);
  h.writeUInt16LE(time, 10);
  h.writeUInt16LE(date, 12);
  h.writeUInt32LE(e.crc, 14);
  h.writeUInt32LE(e.big ? MAX32 : e.packed, 18);
  h.writeUInt32LE(e.big ? MAX32 : e.size, 22);
  h.writeUInt16LE(e.name.length, 26);
  h.writeUInt16LE(extra.length, 28);
  return Buffer.concat([h, e.name, extra]);
}

/** An entry as the directory at the end lists it. Exported for the test of
 *  what lies past 4 GB. */
export function directoryHeader(e: Written): Buffer {
  const far = e.at >= MAX32;
  const extra = Buffer.concat([
    wideField([...(e.big ? [e.size, e.packed] : []), ...(far ? [e.at] : [])]),
    timeField(e.meta.mtimeMs),
  ]);
  const { time, date } = dosTime(e.meta.mtimeMs);
  // The upper half is a Unix mode, so a script stays executable.
  const mode = e.folder
    ? 0o040755
    : e.meta.executable === true
      ? 0o100755
      : 0o100644;
  const h = Buffer.alloc(46);
  h.writeUInt32LE(CENTRAL, 0);
  h.writeUInt16LE((3 << 8) | 45, 4);
  h.writeUInt16LE(e.big || far ? 45 : 20, 6);
  h.writeUInt16LE(FLAGS, 8);
  h.writeUInt16LE(e.folder ? STORED : DEFLATED, 10);
  h.writeUInt16LE(time, 12);
  h.writeUInt16LE(date, 14);
  h.writeUInt32LE(e.crc, 16);
  h.writeUInt32LE(e.big ? MAX32 : e.packed, 20);
  h.writeUInt32LE(e.big ? MAX32 : e.size, 24);
  h.writeUInt16LE(e.name.length, 28);
  h.writeUInt16LE(extra.length, 30);
  h.writeUInt32LE(((mode << 16) | (e.folder ? 0x10 : 0)) >>> 0, 38);
  h.writeUInt32LE(far ? MAX32 : e.at, 42);
  return Buffer.concat([h, e.name, extra]);
}

/** What closes the archive: where its directory is and how many entries it
 *  lists, with the 64-bit records when a number does not fit the old ones. */
export function directoryEnd(
  entries: number,
  start: number,
  size: number,
): Buffer {
  const wide = entries >= MAX16 || start >= MAX32 || size >= MAX32;
  const parts: Buffer[] = [];
  if (wide) {
    const r = Buffer.alloc(56);
    r.writeUInt32LE(END64, 0);
    r.writeBigUInt64LE(44n, 4);
    r.writeUInt16LE((3 << 8) | 45, 12);
    r.writeUInt16LE(45, 14);
    r.writeBigUInt64LE(BigInt(entries), 24);
    r.writeBigUInt64LE(BigInt(entries), 32);
    r.writeBigUInt64LE(BigInt(size), 40);
    r.writeBigUInt64LE(BigInt(start), 48);
    const l = Buffer.alloc(20);
    l.writeUInt32LE(END64_LOCATOR, 0);
    l.writeBigUInt64LE(BigInt(start + size), 8);
    l.writeUInt32LE(1, 16);
    parts.push(r, l);
  }
  const e = Buffer.alloc(22);
  e.writeUInt32LE(END, 0);
  e.writeUInt16LE(Math.min(entries, MAX16), 8);
  e.writeUInt16LE(Math.min(entries, MAX16), 10);
  e.writeUInt32LE(Math.min(size, MAX32), 12);
  e.writeUInt32LE(Math.min(start, MAX32), 16);
  parts.push(e);
  return Buffer.concat(parts);
}

/** `file`'s bytes from `at`, `size` of them at most: a file that grows while
 *  it is read is copied as it was when it was opened. */
async function* bytesOf(
  file: FileHandle,
  at: number,
  size: number,
): AsyncGenerator<Buffer> {
  let read = 0;
  while (read < size) {
    const buf = Buffer.allocUnsafe(Math.min(CHUNK, size - read));
    const { bytesRead } = await file.read(buf, 0, buf.length, at + read);
    if (bytesRead === 0) return;
    read += bytesRead;
    yield buf.subarray(0, bytesRead);
  }
}

export interface AddFileOptions {
  readonly signal?: AbortSignal;
  /** Called with the bytes read since the last call. */
  readonly onBytes?: (bytes: number) => void;
}

export class ZipWriter {
  private at = 0;
  private readonly written: Written[] = [];

  /** `out` is open for writing, empty, and stays the caller's to close. */
  constructor(private readonly out: FileHandle) {}

  get entries(): number {
    return this.written.length;
  }

  private async put(data: Uint8Array, at: number): Promise<void> {
    let done = 0;
    while (done < data.length) {
      try {
        const { bytesWritten } = await this.out.write(
          data,
          done,
          data.length - done,
          at + done,
        );
        done += bytesWritten;
      } catch (err) {
        throw new ArchiveWriteError(err);
      }
    }
  }

  private async entry(
    name: string,
    meta: EntryMeta,
    big: boolean,
    source: AsyncIterable<Buffer>,
    opts: AddFileOptions,
  ): Promise<void> {
    const at = this.at;
    const e = { name: Buffer.from(name, "utf8"), meta, big, folder: false };
    let crc = 0;
    let size = 0;
    // The header goes first with nothing in its numbers, and again, the same
    // length, once they are known.
    const empty = localHeader({ ...e, crc, size, packed: 0 });
    await this.put(empty, at);
    const start = at + empty.length;
    let end = start;
    const put = (data: Uint8Array): Promise<void> => this.put(data, end);
    await pipeline(
      async function* () {
        for await (const chunk of source) {
          crc = crc32(chunk, crc);
          size += chunk.length;
          opts.onBytes?.(chunk.length);
          yield chunk;
        }
      },
      createDeflateRaw({ level: 6 }),
      async (packed: AsyncIterable<Buffer>) => {
        for await (const chunk of packed) {
          await put(chunk);
          end += chunk.length;
        }
      },
      { signal: opts.signal },
    );
    const packed = end - start;
    await this.put(localHeader({ ...e, crc, size, packed }), at);
    this.written.push({ ...e, at, crc, size, packed });
    this.at = end;
  }

  /** Add an entry from memory. */
  async addBytes(name: string, data: Buffer, meta: EntryMeta): Promise<void> {
    await this.entry(
      name,
      meta,
      false,
      (async function* () {
        yield data;
      })(),
      {},
    );
  }

  /**
   * Add a file from disk. False when it could not be read (locked by another
   * program, gone since it was listed): nothing of it stays in the archive.
   * A failure to WRITE throws, and so does a cancel.
   */
  async addFile(
    name: string,
    path: string,
    opts: AddFileOptions = {},
  ): Promise<boolean> {
    let file: FileHandle;
    try {
      file = await open(path, "r");
    } catch {
      return false;
    }
    try {
      const st = await file.stat();
      if (!st.isFile()) return false;
      await this.entry(
        name,
        {
          mtimeMs: st.mtimeMs,
          executable: process.platform !== "win32" && (st.mode & 0o111) !== 0,
        },
        st.size >= BIG_FILE,
        bytesOf(file, 0, st.size),
        opts,
      );
      return true;
    } catch (err) {
      if (err instanceof ArchiveWriteError || opts.signal?.aborted === true) {
        throw err;
      }
      return false;
    } finally {
      await file.close().catch(() => undefined);
    }
  }

  /** Add a folder that holds nothing. Some programs need theirs to be there
   *  (git takes a repository without `refs` for no repository). */
  async addFolder(name: string, meta: EntryMeta): Promise<void> {
    const e = {
      name: Buffer.from(`${name}/`, "utf8"),
      meta,
      folder: true,
      big: false,
      crc: 0,
      size: 0,
      packed: 0,
    };
    const h = localHeader(e);
    await this.put(h, this.at);
    this.written.push({ ...e, at: this.at });
    this.at += h.length;
  }

  /** Write the directory and cut off what a file that could not be read
   *  left behind. Resolves to the archive's size. */
  async finish(): Promise<number> {
    const start = this.at;
    let batch: Buffer[] = [];
    const flush = async (): Promise<void> => {
      const data = Buffer.concat(batch);
      batch = [];
      await this.put(data, this.at);
      this.at += data.length;
    };
    for (const e of this.written) {
      batch.push(directoryHeader(e));
      if (batch.length === PER_TURN) await flush();
    }
    await flush();
    const end = directoryEnd(this.written.length, start, this.at - start);
    await this.put(end, this.at);
    this.at += end.length;
    try {
      await this.out.truncate(this.at);
    } catch (err) {
      throw new ArchiveWriteError(err);
    }
    // Onto the disk before the file takes its name; a drive that refuses the
    // flush keeps what it was given all the same.
    await this.out.sync().catch(() => undefined);
    return this.at;
  }
}

export interface ZipEntry {
  readonly name: string;
  readonly folder: boolean;
  readonly size: number;
  readonly mtimeMs: number;
  readonly executable: boolean;
  /** Where and how it is stored. */
  readonly at: number;
  readonly packed: number;
  readonly method: number;
  readonly crc: number;
}

/** The fields of an entry's extra data that are read here. */
function extraFields(
  extra: Buffer,
  want: { size: boolean; packed: boolean; at: boolean },
): { size?: number; packed?: number; at?: number; mtimeMs?: number } {
  const found: {
    size?: number;
    packed?: number;
    at?: number;
    mtimeMs?: number;
  } = {};
  let p = 0;
  while (p + 4 <= extra.length) {
    const id = extra.readUInt16LE(p);
    const end = p + 4 + extra.readUInt16LE(p + 2);
    if (end > extra.length) break;
    if (id === EXTRA_ZIP64) {
      let q = p + 4;
      for (const key of ["size", "packed", "at"] as const) {
        if (!want[key] || q + 8 > end) continue;
        found[key] = Number(extra.readBigUInt64LE(q));
        q += 8;
      }
    } else if (id === EXTRA_TIME && end - p >= 9) {
      if ((extra.readUInt8(p + 4) & 1) !== 0) {
        found.mtimeMs = extra.readInt32LE(p + 5) * 1000;
      }
    }
    p = end;
  }
  return found;
}

/** An archive open for reading. `close` it. */
export class ZipFile {
  private constructor(
    private readonly file: FileHandle,
    private readonly bytes: number,
    readonly entries: readonly ZipEntry[],
  ) {}

  /** Open an archive and read its directory. Throws a `ZipError` for a file
   *  that is no zip, or one that was cut off or damaged, and the file
   *  system's own error for one that cannot be opened. */
  static async open(path: string): Promise<ZipFile> {
    return ZipFile.of(await open(path, "r"));
  }

  /** `open`, on a file that is open already; it is closed with the archive,
   *  or when it is none. */
  static async of(file: FileHandle): Promise<ZipFile> {
    try {
      const bytes = (await file.stat()).size;
      return new ZipFile(file, bytes, await readDirectory(file, bytes));
    } catch (err) {
      await file.close().catch(() => undefined);
      throw err;
    }
  }

  async close(): Promise<void> {
    await this.file.close().catch(() => undefined);
  }

  /** The entry's content, checked: a `ZipError` is thrown at its end when
   *  the bytes are not the ones that were packed. */
  async *read(entry: ZipEntry): AsyncGenerator<Buffer> {
    const damaged = (what: string): ZipError =>
      new ZipError("damaged", `${what} in ${entry.name}`);
    const head = await take(this.file, entry.at, 30);
    if (head === null || head.readUInt32LE(0) !== LOCAL) {
      throw damaged("no header");
    }
    const start = entry.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    if (start + entry.packed > this.bytes) throw damaged("cut off");
    const stored = bytesOf(this.file, start, entry.packed);
    const plain =
      entry.method === STORED
        ? stored
        : // `join` hands an error on either side to whoever reads the end.
          join(Readable.from(stored), createInflateRaw(), () => undefined);
    let crc = 0;
    let size = 0;
    try {
      for await (const chunk of plain as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > entry.size) throw damaged("more than it says");
        crc = crc32(chunk, crc);
        yield chunk;
      }
    } catch (err) {
      // What inflate says of bytes that are not deflate's.
      if (((err as { code?: string }).code ?? "").startsWith("Z_")) {
        throw damaged("unreadable data");
      }
      throw err;
    }
    if (size !== entry.size || crc !== entry.crc) throw damaged("wrong data");
  }

  /** A small entry whole; a `ZipError` when it is over `max`. */
  async bytesOfEntry(entry: ZipEntry, max: number): Promise<Buffer> {
    if (entry.size > max) {
      throw new ZipError("damaged", `${entry.name} is too large`);
    }
    const parts: Buffer[] = [];
    for await (const chunk of this.read(entry)) parts.push(chunk);
    return Buffer.concat(parts);
  }
}

async function take(
  file: FileHandle,
  at: number,
  size: number,
): Promise<Buffer | null> {
  const parts: Buffer[] = [];
  let got = 0;
  for await (const chunk of bytesOf(file, at, size)) {
    parts.push(chunk);
    got += chunk.length;
  }
  return got === size ? Buffer.concat(parts) : null;
}

async function readDirectory(
  file: FileHandle,
  bytes: number,
): Promise<readonly ZipEntry[]> {
  const cut = (what: string): ZipError => new ZipError("damaged", what);
  const tailAt = Math.max(0, bytes - (22 + MAX16));
  const tail = await take(file, tailAt, bytes - tailAt);
  let end = -1;
  for (let i = (tail?.length ?? 0) - 22; tail !== null && i >= 0; i -= 1) {
    if (
      tail.readUInt32LE(i) === END &&
      i + 22 + tail.readUInt16LE(i + 20) === tail.length
    ) {
      end = i;
      break;
    }
  }
  if (tail === null || end === -1) {
    // A zip begins with an entry's header; without its end it was cut off.
    const head = await take(file, 0, 4);
    if (head?.readUInt32LE(0) === LOCAL) throw cut("the end is missing");
    throw new ZipError("not_zip", "no zip archive");
  }
  let count = tail.readUInt16LE(end + 10);
  let size = tail.readUInt32LE(end + 12);
  let start = tail.readUInt32LE(end + 16);
  if (count === MAX16 || size === MAX32 || start === MAX32) {
    const locator = await take(file, tailAt + end - 20, 20);
    if (locator?.readUInt32LE(0) === END64_LOCATOR) {
      const at = Number(locator.readBigUInt64LE(8));
      const record = at + 56 <= bytes ? await take(file, at, 56) : null;
      if (record?.readUInt32LE(0) !== END64) throw cut("no 64-bit end");
      count = Number(record.readBigUInt64LE(32));
      size = Number(record.readBigUInt64LE(40));
      start = Number(record.readBigUInt64LE(48));
    }
  }
  if (start + size > bytes || size > DIRECTORY_MAX || count * 46 > size) {
    throw cut("the directory does not fit");
  }
  const dir = await take(file, start, size);
  if (dir === null) throw cut("the directory is cut off");
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > dir.length || dir.readUInt32LE(p) !== CENTRAL) {
      throw cut("the directory is damaged");
    }
    const nameLength = dir.readUInt16LE(p + 28);
    const extraLength = dir.readUInt16LE(p + 30);
    const next = p + 46 + nameLength + extraLength + dir.readUInt16LE(p + 32);
    if (next > dir.length) throw cut("the directory is damaged");
    const name = dir.toString("utf8", p + 46, p + 46 + nameLength);
    const packed = dir.readUInt32LE(p + 20);
    const plain = dir.readUInt32LE(p + 24);
    const at = dir.readUInt32LE(p + 42);
    const extra = extraFields(
      dir.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength),
      { size: plain === MAX32, packed: packed === MAX32, at: at === MAX32 },
    );
    const mode = dir.readUInt32LE(p + 38) >>> 16;
    entries.push({
      name,
      folder: name.endsWith("/"),
      size: extra.size ?? plain,
      packed: extra.packed ?? packed,
      at: extra.at ?? at,
      method: dir.readUInt16LE(p + 10),
      crc: dir.readUInt32LE(p + 16),
      mtimeMs: extra.mtimeMs ?? 0,
      executable: (mode & 0o111) !== 0,
    });
    p = next;
    await breathe(i);
  }
  return entries;
}
