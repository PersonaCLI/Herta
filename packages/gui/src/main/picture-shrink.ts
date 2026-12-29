import { jpegOrientation, sniffImage } from "@herta/app-server/image";
import type { PictureShrinker } from "@herta/tools";
import { type NativeImage, nativeImage } from "electron";

/** The longest edge a picture is sent at (ADR 0048 amendment 2026-11-20).
 *  Measured on DeepSeek: a 4032×3024 photo and the same at 2048×1536 cost
 *  the same prompt tokens (1 029), so the service sees no more of the larger
 *  one, and its upload took 54 s against 5 s. Not lower: where the service's
 *  own limit lies was not measured. */
export const PICTURE_LONG_EDGE = 2048;

/** The JPEG quality a shrunk picture is encoded at. */
export const PICTURE_JPEG_QUALITY = 85;

/** The size a picture is scaled to: its long edge at most
 *  `PICTURE_LONG_EDGE`, the ratio kept; null when it is already small
 *  enough to keep its size. Exported for its test. */
export function shrunkSize(
  width: number,
  height: number,
): { readonly width: number; readonly height: number } | null {
  const long = Math.max(width, height);
  if (long <= PICTURE_LONG_EDGE || width <= 0 || height <= 0) return null;
  const scale = PICTURE_LONG_EDGE / long;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * The largest picture that is decoded here, in pixels (owner 2026-12-29).
 * Measured: 12 megapixels hold the main thread 0.09 s, 24 0.14 s and 48
 * 0.26 s (a PNG 0.4 s); 100 hold it 0.5 s and take over two gigabytes while
 * they do. The 48 and 50 megapixels of a phone's full-size mode fit; what is
 * larger goes as it is.
 */
export const MAX_SHRINK_PIXELS = 52_000_000;

/** A picture's pixels, a number each, with its opacity in the top byte and
 *  its colours already lessened by it. Null where Electron gives another
 *  layout. A copy, for a buffer may start at any byte. */
function pixelsOf(image: NativeImage): Uint32Array | null {
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  return bitmap.length === width * height * 4
    ? new Uint32Array(new Uint8Array(bitmap).buffer)
    : null;
}

/** Whether anything behind a picture would be seen through it. Asked first,
 *  for most have nothing clear: a screenshot pays this look alone. */
function hasClear(pixels: Uint32Array): boolean {
  for (let i = 0; i < pixels.length; i += 1) {
    if ((pixels[i] as number) < 0xff000000) return true;
  }
  return false;
}

/** What is drawn counts as light at this brightness and above. */
const LIGHT = 160;

/**
 * A PNG's clear parts laid on white, as on a page. A JPEG has none, and what
 * was clear came out black: a drawing in black ink was a black picture. Where
 * next to nothing that is drawn is dark, the ground is black instead: white
 * ink on white would be a blank one. 20 to 40 ms for a 2048 long edge.
 */
function onGround(image: NativeImage): NativeImage {
  const pixels = pixelsOf(image);
  if (pixels === null || !hasClear(pixels)) return image;
  let drawn = 0;
  let dark = 0;
  for (const p of pixels) {
    const opacity = p >>> 24;
    drawn += opacity;
    const brightness =
      (((p >>> 16) & 0xff) + ((p >>> 8) & 0xff) * 2 + (p & 0xff)) / 4;
    if (brightness * 255 < LIGHT * opacity) dark += opacity;
  }
  const onBlack = dark < drawn / 100;
  for (let i = 0; i < pixels.length; i += 1) {
    const p = pixels[i] as number;
    pixels[i] = onBlack ? p | 0xff000000 : p + (255 - (p >>> 24)) * 0x01010101;
  }
  return nativeImage.createFromBitmap(
    Buffer.from(pixels.buffer),
    image.getSize(),
  );
}

/** The picture turned the way its EXIF tag asks for. The new JPEG carries no
 *  tag, so a photo taken upright would otherwise be seen on its side. About
 *  15 ms for a 2048 long edge. */
function upright(image: NativeImage, orientation: number): NativeImage {
  const from = pixelsOf(image);
  if (from === null) return image;
  const { width: w, height: h } = image.getSize();
  const to = new Uint32Array(from.length);
  // 5 to 8 lie on their side: the width and the height change places.
  const sideways = orientation >= 5;
  const width = sideways ? h : w;
  const height = sideways ? w : h;
  // Where the pixel shown at (x, y) lies: a start, and a step for each.
  const [start, right, down] = [
    [0, 1, w],
    [w - 1, -1, w],
    [w * h - 1, -1, -w],
    [w * (h - 1), 1, -w],
    [0, w, 1],
    [w * (h - 1), -w, 1],
    [w * h - 1, -w, -1],
    [w - 1, w, -1],
  ][orientation - 1] as [number, number, number];
  let at = 0;
  for (let y = 0; y < height; y += 1) {
    let source = start + y * down;
    for (let x = 0; x < width; x += 1) {
      to[at] = from[source] as number;
      at += 1;
      source += right;
    }
  }
  return nativeImage.createFromBitmap(Buffer.from(to.buffer), {
    width,
    height,
  });
}

/**
 * The desktop's picture shrinker, for `view_image` (ADR 0048 amendment
 * 2026-11-20) and for the caption of an attached picture (amendment
 * 2026-12-29): a PNG or JPEG is scaled to a 2048 long edge if it is longer
 * and sent as JPEG 85. Other formats, a picture over `MAX_SHRINK_PIXELS`,
 * and anything Electron cannot decode go as they are (null).
 *
 * It runs on the main thread: `nativeImage` is synchronous. That is an
 * exception the owner chose to ADR 0068's rule (its §24 and §28): only a
 * picture over 1 MB pays it, once, and it saves the upload of megabytes.
 */
export const shrinkPictureWithNativeImage: PictureShrinker = async ({
  bytes,
  mime,
}) => {
  if (mime !== "image/png" && mime !== "image/jpeg") return null;
  // How large it is stands in its header: a picture too large to decode here
  // is not decoded to find that out.
  const header = sniffImage(bytes);
  if (header?.width === undefined || header.height === undefined) return null;
  if (header.width * header.height > MAX_SHRINK_PIXELS) return null;
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const size = shrunkSize(width, height);
  const scaled =
    size === null ? image : image.resize({ ...size, quality: "best" });
  const orientation = header.format === "jpeg" ? jpegOrientation(bytes) : 1;
  const shown =
    header.format === "png"
      ? onGround(scaled)
      : orientation === 1
        ? scaled
        : upright(scaled, orientation);
  return {
    bytes: shown.toJPEG(PICTURE_JPEG_QUALITY),
    mime: "image/jpeg",
  };
};
