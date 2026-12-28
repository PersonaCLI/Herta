import { iconvNameOf } from "@herta/core";
import { consoleLegacyEncoding } from "./console-decode.js";

/**
 * One definition of "this file is not text".
 *
 * Extracted from `show_excerpt` (ADR 0027) so the attachment ingest (ADR 0033)
 * decides it the same way rather than growing a second, subtly different rule.
 * That matters more than the six lines suggest: the tools reject a binary and
 * the ingest reports one, so if the two disagreed a file could be accepted at
 * the door and then refused by every tool that tried to read it — the user
 * would see an attachment in the record that Herta could never open.
 *
 * A NUL byte in the first 4KB. Crude, and deliberately so: it is the same
 * heuristic git uses, it never false-positives on UTF-8 text (NUL is not a
 * legal UTF-8 continuation byte), and the cost of a false negative is a
 * garbled excerpt.
 *
 * What it is NOT is a guarantee that the bytes are UTF-8 — a GBK / Big5 /
 * Shift-JIS source file sails through it. See `decodeUtf8` below for why that
 * distinction turned out to be load-bearing.
 *
 * One kind of text is full of NUL bytes: UTF-16, which Windows PowerShell's
 * `>` and `Out-File` write unless told otherwise. It opens with a byte-order
 * mark, and behind one the sniff looks for a NUL CHARACTER instead (ADR 0033
 * amendment 2026-12-28).
 */
export const SNIFF_BYTES = 4096;

export function looksBinary(buf: Buffer): boolean {
  const head = buf.subarray(0, Math.min(SNIFF_BYTES, buf.length));
  if (utf16Mark(buf) === null) return head.includes(0);
  for (let i = 2; i + 1 < head.length; i += 2) {
    if (head[i] === 0 && head[i + 1] === 0) return true;
  }
  return false;
}

/** The `TextDecoder` label a UTF-16 byte-order mark stands for, or null. */
function utf16Mark(buf: Buffer): "utf-16le" | "utf-16be" | null {
  if (buf[0] === 0xff && buf[1] === 0xfe) return "utf-16le";
  if (buf[0] === 0xfe && buf[1] === 0xff) return "utf-16be";
  return null;
}

/**
 * Decode file bytes as UTF-8, and say whether that was FAITHFUL.
 *
 * `buf.toString("utf-8")` never fails: every byte it cannot interpret becomes
 * U+FFFD. For a reader that only ever costs a garbled excerpt. For an editor
 * it is data loss, because the write-back path re-encodes the decoded STRING
 * over the whole file — so a hunk touching one ASCII line in a GBK-encoded
 * source silently replaced every Chinese byte in the file, including regions
 * the patch never went near, with replacement characters. Unrecoverable, in
 * the user's own repository, and invisible until someone opened the file
 * (codex study 2026-08-24; reproduced before this guard was written).
 *
 * `lossy` is exact rather than heuristic: a strict decoder either accepts the
 * bytes or it does not. A caller that WRITES must refuse; one that only reads
 * calls `decodeFileText` below, which goes on to the other encodings.
 */
export function decodeUtf8(buf: Buffer): {
  text: string;
  lossy: boolean;
  bom: boolean;
} {
  const bom = hasUtf8Bom(buf);
  try {
    return {
      // `fatal` aside, a TextDecoder also CONSUMES a leading BOM — which is
      // why `bom` is reported separately. Readers want it gone; writers must
      // put it back.
      text: new TextDecoder("utf-8", { fatal: true }).decode(buf),
      lossy: false,
      bom,
    };
  } catch {
    return {
      text: buf.toString("utf-8").replace(/^\uFEFF/, ""),
      lossy: true,
      bom,
    };
  }
}

/** What a reader is given of a file. */
export interface FileText {
  /** The text, less its byte-order mark. */
  readonly text: string;
  /** What the bytes were read as where they are not UTF-8, by the name people
   *  use: `GBK`, `UTF-16`, `Big5`, `Windows-1252`…. Null for UTF-8, and for
   *  a file nothing reads whole. */
  readonly encoding: string | null;
  /** Some of the text could not be read: U+FFFD stands for it. */
  readonly lossy: boolean;
}

/**
 * A file's text for whoever READS it: Herta's excerpt of an attachment, the
 * viewer, 板砖's view, its excerpts and its digests (ADR 0033 amendment
 * 2026-12-28). Null for a file that is not text ({@link looksBinary}).
 *
 * Every one of them read UTF-8 and nothing else, so an older Chinese file
 * (GBK) reached them as U+FFFD in place of every character, under a row that
 * said nothing was wrong. Here the bytes are read as what they are: UTF-16 by
 * its mark, UTF-8 where they are UTF-8, then what {@link legacyLabels} names,
 * each strictly, so a reading that does not fit is never shown.
 *
 * `cut`: these are a file's first bytes, and the last character may be half
 * there. An editor never calls this; it refuses what is not UTF-8
 * (`decodeUtf8`, ADR 0045), since what it reads it writes back.
 */
export function decodeFileText(
  bytes: Buffer,
  opts: { readonly cut?: boolean } = {},
): FileText | null {
  if (looksBinary(bytes)) return null;
  const cut = opts.cut === true;
  const marked = utf16Mark(bytes);
  if (marked !== null) {
    // The mark is proof enough. A log read while it is being written can end
    // in half a character: that one is lost, not the file.
    const text = new TextDecoder(marked).decode(bytes, { stream: cut });
    return { text, encoding: "UTF-16", lossy: false };
  }
  const utf8 = readStrictly(bytes, "utf-8", cut);
  if (utf8 !== null) return { text: utf8, encoding: null, lossy: false };
  const loose = decodeUtf8(bytes).text;
  if (!isDamagedUtf8(loose)) {
    for (const label of new Set(legacyLabels(bytes))) {
      const text = readStrictly(bytes, label, cut);
      if (text !== null) return { text, encoding: nameOf(label), lossy: false };
    }
  }
  return { text: loose, encoding: null, lossy: true };
}

/** What the model is told of a file it was shown and cannot edit, since every
 *  editor here writes UTF-8 (ADR 0045). Empty for a UTF-8 file. */
export function notUtf8Note(file: FileText): string {
  if (file.lossy) {
    return "Note: this file is not valid UTF-8. U+FFFD stands for what could not be read, and the file cannot be edited with this tool.";
  }
  return file.encoding === null
    ? ""
    : `Note: this file is ${file.encoding}, not UTF-8. It is shown decoded and cannot be edited with this tool; in bash, \`iconv -f ${iconvNameOf(file.encoding)} -t UTF-8\` reads it.`;
}

function readStrictly(
  bytes: Buffer,
  label: string,
  cut: boolean,
): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes, {
      stream: cut,
    });
  } catch {
    return null;
  }
}

const NAMES: Readonly<Record<string, string>> = {
  gb18030: "GBK",
  big5: "Big5",
  shift_jis: "Shift_JIS",
  "euc-kr": "EUC-KR",
};

function nameOf(label: string): string {
  return NAMES[label] ?? label.replace(/^windows/u, "Windows");
}

/** UTF-8 with damage in it, a log cut mid-character for one, and not a file
 *  in another encoding: more of what is above ASCII reads than does not. Of
 *  GBK read as UTF-8, nine in ten are lost. */
function isDamagedUtf8(loose: string): boolean {
  let read = 0;
  let lost = 0;
  for (let i = 0; i < loose.length; i += 1) {
    const c = loose.charCodeAt(i);
    if (c === 0xfffd) lost += 1;
    else if (c > 0x7f) read += 1;
  }
  return read > lost;
}

/** The code pages of Western Europe's machines, and their like. */
const WESTERN = /^windows-125[02478]$/u;

/**
 * What a file that is not UTF-8 may be, likeliest first: what its bytes show
 * ({@link formOf}), and this machine's own code page, as every program on it
 * would read the file.
 *
 * The bytes are asked first, since a code page takes nearly anybody's file
 * and shows nonsense by its own name: a Western page has a letter for every
 * byte, Shift_JIS a half-width one for most of GBK's, GBK a character for
 * nearly every pair of Big5's and Shift_JIS's. A Chinese reader on an English
 * Windows is one such case, a Japanese text on a Chinese one another. The
 * page goes first where a few characters are all there is, unless it is one
 * that could not tell even so, and for Korean on a Korean machine, which has
 * GBK's form.
 */
function legacyLabels(bytes: Buffer): readonly string[] {
  const own = consoleLegacyEncoding();
  const form = formOf(bytes);
  const shown = form === null ? [] : [form.label];
  if (own === null) return shown;
  // A Western page refuses nothing at all, so there the text must look the
  // part: more plain letters than accented ones.
  if (WESTERN.test(own)) return isMostlyPlain(bytes) ? [...shown, own] : shown;
  if (own === "shift_jis") return [...shown, own];
  const ownFirst =
    form?.sure === false || (own === "euc-kr" && form?.label === "gb18030");
  return ownFirst ? [own, ...shown] : [...shown, own];
}

/** How much of the text has to have GB 2312's form: a name in ten may be
 *  one of the rarer characters GBK added to it. */
const GB_SHARE = 0.9;

/** Below this many characters a form may be chance: 朱镕基 in GBK has Big5's
 *  form, and 資料 in Big5 has GBK's. */
const ENOUGH = 16;

interface Form {
  /** The `TextDecoder` label. */
  readonly label: "gb18030" | "shift_jis" | "big5";
  /** There is enough of it to overrule the machine's own page. */
  readonly sure: boolean;
}

/**
 * Which East Asian encoding the bytes above ASCII have the form of, by where
 * the two halves of their pairs fall, or null where they do not say. A
 * Western text has none of them: an accented letter has a plain one beside
 * it. Measured on samples (ADR 0033 amendment 2026-12-28).
 *
 * - GBK: both halves at 0xA1 or above, as nearly all of today's Chinese has
 *   them. So has Korean.
 * - Shift_JIS: a first half below 0xA1 in nearly every pair, and kana among
 *   them, which are two narrow rows. A curly apostrophe in an English text
 *   has such a first half too, and is no kana.
 * - Big5: a low second half in two characters of five, and nothing between
 *   0x80 and 0xA0. Traditional characters in GBK have a fifth of theirs
 *   there.
 */
function formOf(bytes: Buffer): Form | null {
  let all = 0;
  let gb = 0;
  let low = 0;
  let between = 0;
  let lowLead = 0;
  let kana = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const lead = bytes[i] as number;
    if (lead < 0x80) continue;
    i += 1;
    const trail = bytes[i] ?? 0xff;
    all += 1;
    if (lead <= 0xa0) lowLead += 1;
    if (lead <= 0xa0 || (trail >= 0x80 && trail <= 0xa0)) between += 1;
    else if (trail < 0x80) low += 1;
    else gb += 1;
    if (lead === 0x82 && trail >= 0x9f && trail <= 0xf1) kana += 1;
    else if (lead === 0x83 && trail >= 0x40 && trail <= 0x96) kana += 1;
  }
  const sure = all >= ENOUGH;
  if (all > 0 && gb / all >= GB_SHARE) return { label: "gb18030", sure };
  if (!sure) return null;
  if (lowLead / all >= 0.9 && kana / all >= 0.1) {
    return { label: "shift_jis", sure };
  }
  const lows = low / all;
  return between / all <= 0.05 && lows >= 0.25 && lows <= 0.75
    ? { label: "big5", sure }
    : null;
}

function isMostlyPlain(bytes: Buffer): boolean {
  let high = 0;
  let plain = 0;
  for (const b of bytes) {
    if (b >= 0x80) high += 1;
    else if ((b | 0x20) >= 0x61 && (b | 0x20) <= 0x7a) plain += 1;
  }
  return high < plain;
}

/**
 * A leading UTF-8 BOM (`EF BB BF`).
 *
 * It is valid UTF-8, so `decodeUtf8` accepts the file and reports `lossy:
 * false` — and then the decoder silently eats those three bytes. Every editor
 * here rewrites the whole file from the decoded string, so an edit to one
 * ASCII line USED to drop the BOM: bytes the patch never touched, changed.
 * That is the same property ADR 0045 §2 exists to hold, and it matters most on
 * Windows, where a BOM is load-bearing — a PowerShell 5.1 script containing
 * non-ASCII is read as ANSI without one, so removing it corrupts every
 * non-ASCII string in the file at the next run.
 *
 * `looksBinary` is unaffected: a BOM contains no NUL.
 */
export function hasUtf8Bom(buf: Buffer): boolean {
  return (
    buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  );
}

/**
 * Re-attach what `decodeUtf8` stripped, so a write preserves the file's own
 * byte-level shape.
 *
 * Spelled `\uFEFF` rather than as the character itself: a literal BOM in the
 * source is invisible to a reader, and the tools most likely to touch this
 * file are the ones that strip BOMs.
 */
export function reattachBom(text: string, bom: boolean): string {
  return bom && !text.startsWith("\uFEFF") ? `\uFEFF${text}` : text;
}
