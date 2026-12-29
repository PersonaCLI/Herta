/**
 * Image attachments (ADR 0048): what the bytes are, and how big.
 *
 * Pure and byte-level — no decoder, no dependency. An image attachment does
 * not need to be decoded to be stored and captioned; all this file answers is
 * "is this a picture, which kind, and what size", from the header alone.
 *
 * Sniffing is by MAGIC BYTES, never by extension. The extension is the user's
 * spelling of what they think the file is; the header is what it actually is,
 * and the caption call must not be made about bytes the API will reject.
 */

export type ImageFormat = "png" | "jpeg" | "gif" | "webp" | "bmp";

export interface ImageInfo {
  readonly format: ImageFormat;
  /** Absent when the format's header does not make dimensions cheap (WebP's
   *  three sub-formats, BMP's variants) — never estimated. */
  readonly width?: number;
  readonly height?: number;
}

/** MIME type for the data URI the captioner sends. */
export function imageMimeType(format: ImageFormat): string {
  return `image/${format}`;
}

/**
 * Identify an image from its leading bytes, or null for anything else.
 *
 * Only the formats the DeepSeek vision API accepts are recognized. An
 * unrecognized picture (AVIF, HEIC, SVG, TIFF) deliberately falls through to
 * the ordinary text/binary path rather than being stored as an image that can
 * never be captioned — the honest row for those is today's `binary`.
 */
export function sniffImage(bytes: Buffer): ImageInfo | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A, then IHDR with width/height as BE u32.
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    // IHDR must be the first chunk; if it is not, the file is malformed and
    // the dimensions are simply unknown (the caption still works).
    if (bytes.length >= 24 && bytes.toString("ascii", 12, 16) === "IHDR") {
      return {
        format: "png",
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
      };
    }
    return { format: "png" };
  }

  // JPEG: FF D8 FF. Dimensions live in a SOF marker somewhere after the
  // header, so walk the segment chain.
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const size = jpegSize(bytes);
    return size === null ? { format: "jpeg" } : { format: "jpeg", ...size };
  }

  // GIF: "GIF87a" / "GIF89a", then width/height as LE u16.
  if (bytes.toString("ascii", 0, 3) === "GIF") {
    return {
      format: "gif",
      width: bytes.readUInt16LE(6),
      height: bytes.readUInt16LE(8),
    };
  }

  // WebP: RIFF....WEBP. Dimensions differ per sub-format (VP8/VP8L/VP8X);
  // not worth three parsers for a row detail.
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { format: "webp" };
  }

  // BMP: "BM", and at byte 14 the length of the header that follows, 12 to
  // 124. Two letters alone also begin a table whose first column is "BMI".
  if (
    bytes[0] === 0x42 &&
    bytes[1] === 0x4d &&
    bytes.length >= 18 &&
    bytes.readUInt32LE(14) < 256
  ) {
    return { format: "bmp" };
  }

  return null;
}

/** One segment of a JPEG: its marker, and where what it holds begins and
 *  ends. */
interface JpegSegment {
  readonly marker: number;
  readonly start: number;
  readonly end: number;
}

/** A JPEG's segments, in order, up to its picture data. Found as a decoder
 *  finds them: past any stray byte, and past the FFs that may fill up before
 *  a marker. */
function* jpegSegments(bytes: Buffer): Generator<JpegSegment> {
  let i = 2;
  for (;;) {
    i = bytes.indexOf(0xff, i);
    if (i < 0) return;
    while (bytes[i] === 0xff) i += 1;
    if (i + 3 > bytes.length) return;
    const marker = bytes[i] as number;
    i += 1;
    // No marker at all, or one that stands alone.
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd8)
    )
      continue;
    // The picture data follows, or the file ends: nothing after is a header.
    if (marker === 0xd9 || marker === 0xda) return;
    const length = bytes.readUInt16BE(i);
    if (length < 2) return;
    yield { marker, start: i + 2, end: Math.min(i + length, bytes.length) };
    i += length;
  }
}

/**
 * A JPEG's dimensions, from its first Start-Of-Frame. Null on anything
 * unexpected — a truncated file, an arithmetic-coded frame. Dimensions are a
 * nicety; refusing to guess is the contract.
 */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  for (const { marker, start, end } of jpegSegments(bytes)) {
    // SOF0-SOF15 except the DHT/JPG/DAC markers interleaved in that range.
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (!isSof) continue;
    // Payload: precision(1) height(2) width(2)
    if (start + 5 > end) return null;
    return {
      height: bytes.readUInt16BE(start + 1),
      width: bytes.readUInt16BE(start + 3),
    };
  }
  return null;
}

/**
 * How a JPEG asks to be turned before it is shown: EXIF's orientation, 1 to
 * 8, and 1 (as it lies) where it says nothing readable. A phone held upright
 * stores the picture lying on its side and says so here, so whatever encodes
 * it again must turn the pixels itself (ADR 0048 amendment 2026-12-29).
 */
export function jpegOrientation(bytes: Buffer): number {
  for (const { marker, start, end } of jpegSegments(bytes)) {
    if (marker !== 0xe1) continue; // APP1
    if (bytes.toString("latin1", start, start + 6) !== "Exif\0\0") continue;
    return exifOrientation(bytes.subarray(start + 6, end)) ?? 1;
  }
  return 1;
}

/** The orientation in an EXIF block: a small TIFF file, whose first
 *  directory holds the tag (0x0112). */
function exifOrientation(tiff: Buffer): number | null {
  if (tiff.length < 8) return null;
  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const u16 = (at: number): number =>
    order === "II" ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const directory =
    order === "II" ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (directory + 2 > tiff.length) return null;
  const count = u16(directory);
  for (let n = 0; n < count; n += 1) {
    const entry = directory + 2 + n * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) !== 0x0112) continue;
    const value = u16(entry + 8);
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}
