import { Inflate } from "fflate";

/**
 * The parts of a ZIP, read one at a time and in pieces (ADR 0038 amendment
 * 2026-12-29). An Office file is a ZIP whose big parts are hundreds of
 * megabytes of XML once inflated, so neither reader of one may inflate the
 * package: the ingest wants a few parts, and the viewer wants the first rows
 * of the one sheet on screen without holding the window.
 *
 * Found through the central directory, the one list a ZIP is read by, zip64
 * included (some exporters write it for files of any size). Plain
 * `Uint8Array` and fflate only: the desktop's window runs this too.
 */
export interface ZipArchive {
  readonly bytes: Uint8Array;
  /** By lower-cased path without a leading slash: Office treats part names
   *  as case-insensitive, and some writers rely on it. */
  readonly entries: ReadonlyMap<string, ZipEntry>;
}

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly packedSize: number;
  readonly headerOffset: number;
}

/** A part larger than its reader's bound. Told apart from damage: the user
 *  can act on one and not on the other. */
export class PartTooLargeError extends Error {
  constructor(name: string) {
    super(`part too large: ${name}`);
    this.name = "PartTooLargeError";
  }
}

const EOCD = 0x06054b50;
const EOCD_SIZE = 22;
/** The archive comment after it is at most 65 535 bytes. */
const EOCD_WINDOW = EOCD_SIZE + 0xffff;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL_HEADER = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const ZIP64_EXTRA = 0x0001;
const ENCRYPTED_FLAG = 0x0001;
const IN_ZIP64 = 0xffffffff;

const STORED = 0;
const DEFLATED = 8;

/** Compressed bytes inflated per piece. A sheet compresses 10 to 20 times,
 *  so a piece is a few hundred kilobytes of XML, a few milliseconds. */
const PIECE_BYTES = 16 * 1024;

function damaged(what: string): Error {
  return new Error(`damaged zip: ${what}`);
}

/** Open an archive. Throws for bytes that are not a whole ZIP. */
export function openZip(bytes: Uint8Array): ZipArchive {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number): number => view.getUint16(at, true);
  const u32 = (at: number): number => view.getUint32(at, true);
  const u64 = (at: number): number => u32(at) + u32(at + 4) * 2 ** 32;

  let end = -1;
  const from = bytes.length - EOCD_SIZE;
  for (let i = from; i >= 0 && i > from - EOCD_WINDOW; i -= 1) {
    if (u32(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw damaged("no directory");
  let count = u16(end + 10);
  let at = u32(end + 16);
  if (end >= 20 && u32(end - 20) === ZIP64_LOCATOR) {
    const zip64 = u64(end - 12);
    if (zip64 + 56 <= bytes.length && u32(zip64) === ZIP64_EOCD) {
      count = u64(zip64 + 32);
      at = u64(zip64 + 48);
    }
  }

  const names = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || u32(at) !== CENTRAL_HEADER) {
      throw damaged("directory entry");
    }
    const flags = u16(at + 8);
    const method = u16(at + 10);
    let packedSize = u32(at + 20);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const extraLength = u16(at + 30);
    const commentLength = u16(at + 32);
    let headerOffset = u32(at + 42);
    const name = names
      .decode(bytes.subarray(at + 46, at + 46 + nameLength))
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");
    // The zip64 extra holds, in this order, only the fields that overflowed.
    if (packedSize === IN_ZIP64 || headerOffset === IN_ZIP64) {
      let x = at + 46 + nameLength;
      const extraEnd = x + extraLength;
      while (x + 4 <= extraEnd) {
        const id = u16(x);
        const length = u16(x + 2);
        if (id === ZIP64_EXTRA) {
          let f = x + 4;
          if (size === IN_ZIP64) f += 8;
          if (packedSize === IN_ZIP64) {
            packedSize = u64(f);
            f += 8;
          }
          if (headerOffset === IN_ZIP64) headerOffset = u64(f);
          break;
        }
        x += 4 + length;
      }
    }
    // A part under ZIP's own encryption reads as absent; no Office writer
    // uses it (a password makes the file an OLE container instead).
    if ((flags & ENCRYPTED_FLAG) === 0) {
      entries.set(name.toLowerCase(), {
        name,
        method,
        packedSize,
        headerOffset,
      });
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return { bytes, entries };
}

export function hasPart(zip: ZipArchive, name: string): boolean {
  return zip.entries.has(name.toLowerCase());
}

function packedBytesOf(zip: ZipArchive, entry: ZipEntry): Uint8Array {
  const { bytes } = zip;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.headerOffset;
  if (at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL_HEADER) {
    throw damaged(entry.name);
  }
  const start =
    at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  if (start + entry.packedSize > bytes.length) throw damaged(entry.name);
  return bytes.subarray(start, start + entry.packedSize);
}

/**
 * A part's bytes, a piece at a time; nothing for an absent part. Stops with
 * `PartTooLargeError` once `maxBytes` have come out. What the archive says a
 * part's size is decides nothing: a crafted one can claim any.
 */
export function* partPieces(
  zip: ZipArchive,
  name: string,
  maxBytes: number,
): Generator<Uint8Array, void, void> {
  const entry = zip.entries.get(name.toLowerCase());
  if (entry === undefined) return;
  const packed = packedBytesOf(zip, entry);
  if (entry.method === STORED) {
    if (packed.length > maxBytes) throw new PartTooLargeError(entry.name);
    const step = PIECE_BYTES * 16;
    for (let i = 0; i < packed.length; i += step) {
      yield packed.subarray(i, i + step);
    }
    return;
  }
  if (entry.method !== DEFLATED) throw damaged(entry.name);
  let out: Uint8Array[] = [];
  const inflate = new Inflate((piece) => {
    out.push(piece);
  });
  let total = 0;
  for (let i = 0; i < packed.length; i += PIECE_BYTES) {
    const next = i + PIECE_BYTES;
    inflate.push(packed.subarray(i, next), next >= packed.length);
    const pieces = out;
    out = [];
    for (const piece of pieces) {
      total += piece.length;
      if (total > maxBytes) throw new PartTooLargeError(entry.name);
      if (piece.length > 0) yield piece;
    }
  }
}

/** A part's text, a piece at a time: a character is never cut in two. */
export function* partTextPieces(
  zip: ZipArchive,
  name: string,
  maxBytes: number,
): Generator<string, void, void> {
  let decoder: TextDecoder | null = null;
  for (const piece of partPieces(zip, name, maxBytes)) {
    decoder ??= decoderFor(piece);
    const text = decoder.decode(piece, { stream: true });
    if (text.length > 0) yield text;
  }
  const rest = decoder?.decode() ?? "";
  if (rest.length > 0) yield rest;
}

/** Office parts are UTF-8 in practice; the packaging standard allows UTF-16
 *  with a byte-order mark. */
function decoderFor(first: Uint8Array): TextDecoder {
  if (first[0] === 0xff && first[1] === 0xfe)
    return new TextDecoder("utf-16le");
  if (first[0] === 0xfe && first[1] === 0xff)
    return new TextDecoder("utf-16be");
  return new TextDecoder("utf-8");
}

/** A whole part's text, or null when the package has no such part. */
export function partText(
  zip: ZipArchive,
  name: string,
  maxBytes: number,
): string | null {
  if (!hasPart(zip, name)) return null;
  const out: string[] = [];
  for (const text of partTextPieces(zip, name, maxBytes)) out.push(text);
  return out.join("");
}
