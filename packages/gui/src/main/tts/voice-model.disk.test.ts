import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A full disk during the download (2026-09-10). Its own file: the hoisted
 * mock of `node:fs/promises` must not reach the sibling suite, whose
 * downloads write real files. Same shape as the persister's fuse test:
 * `vi.hoisted` state, `importOriginal` for everything but `open`.
 */
const state = vi.hoisted(() => ({
  failWrite: false,
  /** A file, by the end of its path, that does not read as it should. "busy":
   *  another program holds it, so it fails on the next tick, and is an
   *  uncaught error if nobody listens by then. "quiet": its drive does not
   *  answer; `asked` hears of the first read. */
  read: null as {
    readonly of: string;
    readonly how: "busy" | "quiet";
    readonly asked?: () => void;
  } | null,
}));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    default: real,
    createReadStream: (
      ...args: Parameters<typeof real.createReadStream>
    ): Readable => {
      const { read } = state;
      if (read === null || !String(args[0]).endsWith(read.of)) {
        return real.createReadStream(...args);
      }
      const stream = new Readable({ read: () => read.asked?.() });
      if (read.how === "quiet") return stream;
      return stream.destroy(
        Object.assign(new Error("EBUSY: resource busy, open"), {
          code: "EBUSY",
        }),
      );
    },
  };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    default: real,
    open: async (...args: Parameters<typeof real.open>) => {
      const fh = await real.open(...args);
      if (!state.failWrite) return fh;
      return new Proxy(fh, {
        get(target, prop, receiver) {
          if (prop === "write") {
            return async () => {
              const err = new Error(
                "ENOSPC: no space left on device, write",
              ) as NodeJS.ErrnoException;
              err.code = "ENOSPC";
              throw err;
            };
          }
          const v = Reflect.get(target, prop, receiver);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
    },
  };
});

const { downloadVoiceModel, installVoiceModelFile } = await import(
  "./voice-model.js"
);

const dirs: string[] = [];
afterEach(() => {
  state.failWrite = false;
  state.read = null;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("downloadVoiceModel — the local disk saying no", () => {
  it("a write that fails with ENOSPC is reported as `disk`, not `network`", async () => {
    const root = mkdtempSync(join(tmpdir(), "herta-vm-disk-"));
    dirs.push(root);
    state.failWrite = true;
    const body = Buffer.alloc(4096, 1);
    await expect(
      downloadVoiceModel({
        root,
        bundleId: "herta-best-e72",
        archive: {
          url: "https://example.invalid/x.tar.gz",
          sha256: "0".repeat(64),
          bytes: body.length,
          unpackedBytes: 1 << 20,
        },
        fetch: async () => new Response(body, { status: 200 }),
        signal: new AbortController().signal,
        onProgress: () => undefined,
      }),
    ).rejects.toMatchObject({ reason: "disk" });
  });
});

describe("installVoiceModelFile — a disk that does not do as it should", () => {
  /** A file that passes the size and the hash, and its install. */
  function picked() {
    const dir = mkdtempSync(join(tmpdir(), "herta-vm-disk-"));
    dirs.push(dir);
    const body = Buffer.alloc(4096, 1);
    const file = join(dir, "voice.tar.gz");
    writeFileSync(file, body);
    const root = join(dir, "tts");
    const install = (signal = new AbortController().signal) =>
      installVoiceModelFile({
        root,
        bundleId: "herta-best-e72",
        archive: {
          url: "https://example.invalid/x.tar.gz",
          sha256: createHash("sha256").update(body).digest("hex"),
          bytes: body.length,
          unpackedBytes: 1 << 20,
        },
        file,
        signal,
      });
    return { install, root };
  }

  it("the picked file's own reads as `unreadable`, this machine's as `disk`", async () => {
    const { install } = picked();
    state.read = { of: "voice.tar.gz", how: "busy" };
    await expect(install()).rejects.toMatchObject({ reason: "unreadable" });
    state.read = null;
    state.failWrite = true;
    await expect(install()).rejects.toMatchObject({ reason: "disk" });
  });

  // A virus scanner that holds what was just written: `pipe` passed the error
  // on to nobody, so main had it uncaught and the install never ended.
  it("a copy that will not open again ends the install as `disk`", async () => {
    const { install, root } = picked();
    state.read = { of: ".download", how: "busy" };
    await expect(install()).rejects.toMatchObject({ reason: "disk" });
    expect(readdirSync(root)).toEqual([]);
  });

  it("取消 is answered while the picked file's drive is not", async () => {
    const { install, root } = picked();
    const ac = new AbortController();
    const asked = new Promise<void>((resolve) => {
      state.read = { of: "voice.tar.gz", how: "quiet", asked: resolve };
    });
    const end = install(ac.signal);
    await asked;
    ac.abort();
    await expect(end).rejects.toMatchObject({ reason: "cancelled" });
    expect(readdirSync(root)).toEqual([]);
  });
});
