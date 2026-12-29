import { beforeEach, describe, expect, it, vi } from "vitest";

/** A picture's header, which is all that is read before Electron decodes. */
function makePng(width: number, height: number): Buffer {
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.write("IHDR", 12, "ascii");
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return png;
}

/** The same for a JPEG, with the EXIF tag that says how it is to be turned
 *  where one is given. */
function makeJpeg(width: number, height: number, orientation?: number): Buffer {
  const frame = Buffer.from([0xff, 0xc0, 0, 8, 8, 0, 0, 0, 0, 0]);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  const tag = Buffer.concat([
    Buffer.from([0xff, 0xe1, 0, 34]),
    Buffer.from("Exif\0\0MM\0*\0\0\0\x08\0\x01", "latin1"),
    Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation ?? 0, 0, 0]),
    Buffer.alloc(4),
  ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...(orientation === undefined ? [] : [tag]),
    frame,
    Buffer.from([0xff, 0xd9]),
  ]);
}

/** A decoded picture: its size and its pixels, a number each. */
interface Drawn {
  readonly width: number;
  readonly height: number;
  readonly pixels: readonly number[];
}

const electron = vi.hoisted(() => ({
  decodes: 0,
  empty: false,
  /** What a decode gives. */
  decoded: { width: 4032, height: 3024 },
  pixels: null as readonly number[] | null,
  resizedTo: null as { width: number; height: number } | null,
  /** What the last JPEG was made of. */
  encoded: null as unknown,
}));

vi.mock("electron", () => {
  const image = (drawn: Drawn) => ({
    isEmpty: () => electron.empty,
    getSize: () => ({ width: drawn.width, height: drawn.height }),
    resize: (size: { width: number; height: number }) => {
      electron.resizedTo = { width: size.width, height: size.height };
      return image({ width: size.width, height: size.height, pixels: [] });
    },
    toBitmap: () => Buffer.from(new Uint32Array(drawn.pixels).buffer),
    toJPEG: () => {
      electron.encoded = drawn;
      return Buffer.from("jpeg");
    },
  });
  return {
    nativeImage: {
      createFromBuffer: () => {
        electron.decodes += 1;
        const { width, height } = electron.decoded;
        const pixels =
          width * height < 100
            ? Array.from({ length: width * height }, (_, i) => i + 1)
            : [];
        return image({ width, height, pixels: electron.pixels ?? pixels });
      },
      createFromBitmap: (
        bitmap: Buffer,
        size: { width: number; height: number },
      ) =>
        image({
          ...size,
          pixels: [...new Uint32Array(new Uint8Array(bitmap).buffer)],
        }),
    },
  };
});

const {
  MAX_SHRINK_PIXELS,
  PICTURE_LONG_EDGE,
  shrinkPictureWithNativeImage,
  shrunkSize,
} = await import("./picture-shrink.js");

beforeEach(() => {
  electron.decodes = 0;
  electron.empty = false;
  electron.decoded = { width: 4032, height: 3024 };
  electron.pixels = null;
  electron.resizedTo = null;
  electron.encoded = null;
});

describe("the desktop's picture shrinker (ADR 0048 amendments 2026-11-20 and 2026-12-29)", () => {
  it("scales the long edge to 2048, the ratio kept; a picture already that small keeps its size", () => {
    expect(shrunkSize(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(shrunkSize(3024, 4032)).toEqual({ width: 1536, height: 2048 });
    expect(shrunkSize(2048, 1000)).toBeNull();
    expect(shrunkSize(800, 600)).toBeNull();
    expect(PICTURE_LONG_EDGE).toBe(2048);
  });

  it("a large PNG or JPEG comes back as a shrunk JPEG", async () => {
    for (const [bytes, mime] of [
      [makePng(4032, 3024), "image/png"],
      [makeJpeg(4032, 3024), "image/jpeg"],
    ] as const) {
      const out = await shrinkPictureWithNativeImage({ bytes, mime });
      expect(out?.mime).toBe("image/jpeg");
      expect(electron.resizedTo).toEqual({ width: 2048, height: 1536 });
    }
  });

  it("another format, or a picture Electron cannot decode, goes as it is", async () => {
    for (const mime of ["image/gif", "image/webp", "image/bmp"]) {
      expect(
        await shrinkPictureWithNativeImage({ bytes: Buffer.from("x"), mime }),
      ).toBeNull();
    }
    electron.empty = true;
    expect(
      await shrinkPictureWithNativeImage({
        bytes: makeJpeg(4032, 3024),
        mime: "image/jpeg",
      }),
    ).toBeNull();
  });

  it("a picture too large to decode on the main thread is not decoded, and neither is one that does not say its size", async () => {
    // A phone's full-size mode fits: 50 megapixels.
    expect(8192 * 6144).toBeLessThan(MAX_SHRINK_PIXELS);
    for (const bytes of [
      makeJpeg(11648, 8736),
      Buffer.from([0xff, 0xd8, 0xff, 0xd9, ...new Array(12).fill(0)]),
    ]) {
      expect(
        await shrinkPictureWithNativeImage({ bytes, mime: "image/jpeg" }),
      ).toBeNull();
    }
    expect(electron.decodes).toBe(0);
  });

  it("what is clear in a PNG is laid on white, or on black where all that is drawn is light", async () => {
    electron.decoded = { width: 2, height: 2 };
    // Opacity first; the colours come lessened by it, as Electron has them.
    const shown = async (...pixels: number[]): Promise<string[]> => {
      electron.pixels = pixels;
      await shrinkPictureWithNativeImage({
        bytes: makePng(2, 2),
        mime: "image/png",
      });
      return (electron.encoded as Drawn).pixels.map((p) => p.toString(16));
    };
    // Black ink, nothing, half a black, and a pale box, as in a diagram.
    expect(await shown(0xff000000, 0x00000000, 0x80000000, 0xffe6f0ff)).toEqual(
      ["ff000000", "ffffffff", "ff7f7f7f", "ffe6f0ff"],
    );
    // White ink.
    expect(await shown(0xffffffff, 0x00000000, 0x80808080, 0x00000000)).toEqual(
      ["ffffffff", "ff000000", "ff808080", "ff000000"],
    );
    // Nothing is clear: the picture as it is.
    expect(await shown(0xffffffff, 0xff102030, 0xff000000, 0xffffffff)).toEqual(
      ["ffffffff", "ff102030", "ff000000", "ffffffff"],
    );
  });

  it("a photo that says it lies on its side is turned upright: the new JPEG carries no tag", async () => {
    // Stored 3 wide and 2 high:   1 2 3
    //                             4 5 6
    electron.decoded = { width: 3, height: 2 };
    const shown = async (orientation: number): Promise<Drawn> => {
      await shrinkPictureWithNativeImage({
        bytes: makeJpeg(3, 2, orientation),
        mime: "image/jpeg",
      });
      return electron.encoded as Drawn;
    };
    const rows = (d: Drawn): number[][] =>
      Array.from({ length: d.height }, (_, y) =>
        d.pixels.slice(y * d.width, (y + 1) * d.width),
      );
    // EXIF's eight, as each is to be seen.
    expect(rows(await shown(1))).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
    expect(rows(await shown(2))).toEqual([
      [3, 2, 1],
      [6, 5, 4],
    ]);
    expect(rows(await shown(3))).toEqual([
      [6, 5, 4],
      [3, 2, 1],
    ]);
    expect(rows(await shown(4))).toEqual([
      [4, 5, 6],
      [1, 2, 3],
    ]);
    expect(rows(await shown(5))).toEqual([
      [1, 4],
      [2, 5],
      [3, 6],
    ]);
    // 6, a phone held upright: a quarter turn to the right.
    expect(rows(await shown(6))).toEqual([
      [4, 1],
      [5, 2],
      [6, 3],
    ]);
    expect(rows(await shown(7))).toEqual([
      [6, 3],
      [5, 2],
      [4, 1],
    ]);
    expect(rows(await shown(8))).toEqual([
      [3, 6],
      [2, 5],
      [1, 4],
    ]);
  });
});
