import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  directoryEnd,
  directoryHeader,
  ZipFile,
  ZipWriter,
} from "./zip-file.js";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "herta-zip-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const AT = Date.UTC(2026, 11, 26, 6, 30, 12);
const meta = { mtimeMs: AT };

async function written(
  fill: (zip: ZipWriter) => Promise<void>,
): Promise<string> {
  const path = join(dir, "a.zip");
  const out = await open(path, "w");
  try {
    const zip = new ZipWriter(out);
    await fill(zip);
    const bytes = await zip.finish();
    expect((await out.stat()).size).toBe(bytes);
  } finally {
    await out.close();
  }
  return path;
}

async function textOf(zip: ZipFile, name: string): Promise<string> {
  const entry = zip.entries.find((e) => e.name === name);
  if (entry === undefined) throw new Error(`no ${name}`);
  return (await zip.bytesOfEntry(entry, 1e9)).toString("utf8");
}

/** Something deflate cannot make smaller. */
function noise(size: number): Buffer {
  const b = Buffer.alloc(size);
  let x = 123_456_789;
  for (let i = 0; i < size; i += 1) {
    x = (Math.imul(x, 1_103_515_245) + 12_345) | 0;
    b[i] = x >>> 16;
  }
  return b;
}

describe("ZipWriter and ZipFile", () => {
  it("what goes in comes out, and another program reads it too", async () => {
    const big = noise(700_000);
    await writeFile(join(dir, "big.bin"), big);
    await writeFile(join(dir, "empty.txt"), "");
    const path = await written(async (zip) => {
      await zip.addBytes("a.txt", Buffer.from("hello ".repeat(500)), meta);
      expect(await zip.addFile("数据/大.bin", join(dir, "big.bin"))).toBe(true);
      expect(await zip.addFile("empty.txt", join(dir, "empty.txt"))).toBe(true);
      await zip.addFolder("repo/refs", meta);
    });

    const zip = await ZipFile.open(path);
    expect(zip.entries.map((e) => [e.name, e.size, e.folder])).toEqual([
      ["a.txt", 3000, false],
      ["数据/大.bin", 700_000, false],
      ["empty.txt", 0, false],
      ["repo/refs/", 0, true],
    ]);
    expect(zip.entries[0]?.mtimeMs).toBe(AT);
    expect(await textOf(zip, "a.txt")).toBe("hello ".repeat(500));
    const back = zip.entries[1];
    expect(back && (await zip.bytesOfEntry(back, 1e6)).equals(big)).toBe(true);
    await zip.close();

    const other = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(other)).toContain("repo/refs/");
    expect(Buffer.from(other["数据/大.bin"] ?? []).equals(big)).toBe(true);
  });

  it("reads an archive another program made", async () => {
    const path = join(dir, "other.zip");
    await writeFile(
      path,
      zipSync({
        "packed.txt": [new TextEncoder().encode("a".repeat(999)), { level: 9 }],
        "stored.txt": [new TextEncoder().encode("as it is"), { level: 0 }],
      }),
    );
    const zip = await ZipFile.open(path);
    expect(await textOf(zip, "packed.txt")).toBe("a".repeat(999));
    expect(await textOf(zip, "stored.txt")).toBe("as it is");
    await zip.close();
  });

  it("a file that cannot be read leaves nothing of itself behind", async () => {
    const path = await written(async (zip) => {
      expect(await zip.addFile("gone.txt", join(dir, "nowhere.txt"))).toBe(
        false,
      );
      expect(await zip.addFile("folder", dir)).toBe(false);
      await zip.addBytes("a.txt", Buffer.from("here"), meta);
    });
    const zip = await ZipFile.open(path);
    expect(zip.entries.map((e) => e.name)).toEqual(["a.txt"]);
    expect(await textOf(zip, "a.txt")).toBe("here");
    await zip.close();
  });

  it("a cancel stops in the middle of a file", async () => {
    await writeFile(join(dir, "big.bin"), noise(2_000_000));
    const stop = new AbortController();
    await expect(
      written(async (zip) => {
        await zip.addFile("big.bin", join(dir, "big.bin"), {
          signal: stop.signal,
          onBytes: () => stop.abort(),
        });
      }),
    ).rejects.toThrow();
    expect(stop.signal.aborted).toBe(true);
  });

  it("says what is wrong with a file: no zip, cut off, changed", async () => {
    const other = join(dir, "photo.png");
    await writeFile(other, noise(5000));
    await expect(ZipFile.open(other)).rejects.toMatchObject({
      reason: "not_zip",
    });
    const empty = join(dir, "empty.zip");
    await writeFile(empty, "");
    await expect(ZipFile.open(empty)).rejects.toMatchObject({
      reason: "not_zip",
    });

    const path = await written((zip) =>
      zip.addBytes("a.bin", noise(5000), meta),
    );
    const whole = await readFile(path);
    await writeFile(path, whole.subarray(0, whole.length - 40));
    await expect(ZipFile.open(path)).rejects.toMatchObject({
      reason: "damaged",
    });

    for (const at of [60, 2500, 5000]) {
      const changed = Buffer.from(whole);
      changed[at] = (changed[at] ?? 0) ^ 0x55;
      await writeFile(path, changed);
      const zip = await ZipFile.open(path);
      await expect(textOf(zip, "a.bin")).rejects.toMatchObject({
        reason: "damaged",
      });
      await zip.close();
    }
  });

  it("lists more than 65,535 files", async () => {
    const path = await written(async (zip) => {
      for (let i = 0; i < 65_536; i += 1) await zip.addFolder(`f${i}`, meta);
    });
    const zip = await ZipFile.open(path);
    expect(zip.entries).toHaveLength(65_536);
    expect(zip.entries[65_535]?.name).toBe("f65535/");
    await zip.close();
    // Seconds alone; with the whole suite beside it, it has passed 30.
  }, 120_000);

  it("finds a file past 4 GB, and one larger than that", async () => {
    const GB = 1024 ** 3;
    const far = { at: 5 * GB, size: 3, packed: 3, big: false };
    const large = { at: 6 * GB, size: 9 * GB, packed: 4 * GB, big: true };
    const headers = [far, large].map((e, i) =>
      directoryHeader({
        ...e,
        name: Buffer.from(`${i}.bin`),
        meta,
        folder: false,
        crc: 7,
      }),
    );
    const directory = Buffer.concat(headers);
    const start = 11 * GB;
    const tail = Buffer.concat([
      directory,
      directoryEnd(2, start, directory.length),
    ]);
    // A file that is empty up to its directory, without the 11 GB.
    const file = {
      stat: async () => ({ size: start + tail.length }),
      read: async (buf: Buffer, offset: number, length: number, at: number) => {
        buf.fill(0, offset, offset + length);
        tail.copy(
          buf,
          offset + Math.max(0, start - at),
          Math.max(0, at - start),
        );
        return {
          bytesRead: Math.min(length, start + tail.length - at),
          buffer: buf,
        };
      },
      close: async () => undefined,
    };
    const zip = await ZipFile.of(
      file as unknown as Parameters<typeof ZipFile.of>[0],
    );
    expect(
      zip.entries.map(({ at, size, packed }) => [at, size, packed]),
    ).toEqual([
      [5 * GB, 3, 3],
      [6 * GB, 9 * GB, 4 * GB],
    ]);
  });
});
