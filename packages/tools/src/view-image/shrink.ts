/**
 * Makes a large picture smaller before it is sent (ADR 0048 amendment
 * 2026-11-20): a host hands one in where it can decode images (the desktop,
 * with Electron's `nativeImage`). Null, or a rejection, means "send it as it
 * is". Measured on DeepSeek: a 4032×3024 photo and the same shrunk to a
 * 2048 long edge cost the same prompt tokens (1 029), and the full one took
 * 54 s to send where the shrunk one took 5 s.
 */
export type PictureShrinker = (picture: {
  readonly bytes: Buffer;
  readonly mime: string;
}) => Promise<{ readonly bytes: Buffer; readonly mime: string } | null>;

/** Pictures above this are offered to the shrinker; smaller ones go as they
 *  are (a screenshot is 150–300 KB, and its text stays crisper as PNG). */
export const SHRINK_ABOVE_BYTES = 1024 * 1024;

/**
 * The bytes of a picture as they are sent to a model that looks at it: one
 * rule for `view_image` and for the caption of an attached picture (ADR 0048
 * amendment 2026-12-29). The file itself is never touched, and anything but
 * a smaller result leaves the picture as it is. Never rejects.
 *
 * A shrinker holds the desktop's main thread while it works, so it gets a
 * turn of its own: the caller goes on first, and several pictures take turns.
 */
export async function pictureToSend(
  picture: { readonly bytes: Buffer; readonly mime: string },
  shrink: PictureShrinker | undefined,
): Promise<{
  readonly bytes: Buffer;
  readonly mime: string;
  readonly shrunk: boolean;
}> {
  const asItIs = { ...picture, shrunk: false };
  if (shrink === undefined || picture.bytes.length <= SHRINK_ABOVE_BYTES) {
    return asItIs;
  }
  await new Promise((resolve) => setImmediate(resolve));
  try {
    const smaller = await shrink(picture);
    return smaller !== null && smaller.bytes.length < picture.bytes.length
      ? { ...smaller, shrunk: true }
      : asItIs;
  } catch {
    return asItIs;
  }
}
