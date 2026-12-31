import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream";
import { createGunzip } from "node:zlib";
import { errorMessage } from "@herta/core";
import { verifyBundle } from "./bundle-verify.js";
import { extractTar } from "./tar-extract.js";
import { ttsBundleCompleteAsync } from "./tts-path.js";

/**
 * The voice model as a DOWNLOAD (ADR 0061): the user asks for it in
 * Settings → Voice, the app fetches one archive, verifies it against the
 * hash pinned in `tts-release.ts`, extracts it beside the final directory,
 * re-verifies every file against the manifest inside, and only then renames
 * it into place. Nothing partial ever answers to the bundle's path:
 * `available()` sees either the previous state or the whole new one.
 *
 * Or from a file the user picks (amendment 2026-12-31): the same archive,
 * got where GitHub cannot be reached, through the same checks.
 *
 * Pure Node — `fetch` is injected (Electron's proxy-aware `net.fetch` in the
 * app, a fake in tests), so this unit-tests without electron.
 */
export type VoiceModelPhase =
  | "absent"
  | "downloading"
  /** A picked file is being checked and put in place. */
  | "installing"
  | "ready"
  | "failed";

/** Why a download or a picked file did not end in a bundle — a KEY the
 *  Settings row localizes, never a raw message (the user cannot act on a
 *  stack). */
export type VoiceModelFailure =
  | "network"
  | "http"
  | "size"
  | "hash"
  | "archive"
  | "verify"
  | "disk"
  | "cancelled"
  /** A picked file that is not this build's archive, or not all of it. */
  | "not_model"
  /** A picked file that could not be read. */
  | "unreadable";

export interface VoiceModelArchive {
  readonly url: string;
  readonly sha256: string;
  /** The archive's exact size — a download that grows past it is cut. */
  readonly bytes: number;
  /** The extracted bundle's size — the extractor's bomb cap. */
  readonly unpackedBytes: number;
}

export interface VoiceModelState {
  readonly phase: VoiceModelPhase;
  readonly receivedBytes: number;
  readonly totalBytes: number;
  readonly unpackedBytes: number;
  readonly error?: VoiceModelFailure;
}

export class VoiceModelError extends Error {
  constructor(
    readonly reason: VoiceModelFailure,
    message: string,
  ) {
    super(message);
    this.name = "VoiceModelError";
  }
}

export type FetchLike = (
  url: string,
  init: { readonly signal: AbortSignal },
) => Promise<Response>;

interface InstallOptions {
  /** The directory that holds bundles (`<userData>/tts`). */
  readonly root: string;
  readonly bundleId: string;
  readonly archive: VoiceModelArchive;
  readonly signal: AbortSignal;
}

export interface DownloadVoiceModelOptions extends InstallOptions {
  readonly fetch: FetchLike;
  readonly onProgress: (receivedBytes: number, totalBytes: number) => void;
}

export interface InstallVoiceModelFileOptions extends InstallOptions {
  /** The archive the user picked. It is read and never changed. */
  readonly file: string;
}

interface InstalledVoiceModel {
  readonly files: number;
  readonly bytes: number;
}

/** Paths a bundle id owns under the root. */
export function voiceModelPaths(
  root: string,
  bundleId: string,
): {
  readonly final: string;
  readonly installing: string;
  readonly download: string;
} {
  return {
    final: join(root, bundleId),
    installing: join(root, `${bundleId}.installing`),
    download: join(root, `${bundleId}.download`),
  };
}

/** The local disk saying no — a full volume, a permission, a dying drive.
 *  Told apart from the transfer (2026-09-10): a `write` that fails with
 *  ENOSPC inside the body loop used to be reported as `network`, and the
 *  Settings row then sent the user to check their VPN with 60 MB of a 76 MB
 *  download on a full disk. */
const DISK_CODES: ReadonlySet<string> = new Set([
  "ENOSPC",
  "EDQUOT",
  "EACCES",
  "EPERM",
  "EIO",
  "EROFS",
  "EMFILE",
  "ENFILE",
  "EBUSY",
]);
function isDiskError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && DISK_CODES.has(code);
}

/** `rm -rf` with a few retries: Windows holds a directory a moment after
 *  its last handle closes, and the worker's model files are the case. */
async function rmRetry(path: string, attempts = 6): Promise<void> {
  for (let i = 0; ; i += 1) {
    try {
      await rm(path, { recursive: true, force: true, maxRetries: 3 });
      return;
    } catch (err) {
      if (i >= attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
}

async function* abortable(
  source: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array> {
  for await (const chunk of source) {
    if (signal.aborted) throw new VoiceModelError("cancelled", "cancelled");
    yield chunk;
  }
}

/** Where the archive's bytes come from, with the names of what can go wrong
 *  among them: a user whose download broke needs other advice than one who
 *  picked the wrong file. */
interface ArchiveSource {
  readonly bytes: AsyncIterable<Uint8Array>;
  /** They stopped coming, or never came. */
  readonly broken: VoiceModelFailure;
  readonly wrongSize: VoiceModelFailure;
  readonly wrongHash: VoiceModelFailure;
  readonly onProgress?: (receivedBytes: number, totalBytes: number) => void;
}

/** What `read` brings, or 取消 before it. Each read has a listener of its own:
 *  one promise raced against all of them holds every chunk that came, the
 *  whole archive, until the install ends. */
async function unlessCancelled<T>(
  read: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let stop = (): void => undefined;
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => reject(new VoiceModelError("cancelled", "cancelled"));
  });
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([read, cancelled]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** The source's bytes, its own failure under its own name: a disk that fills
 *  up while it is written to is not a broken network, and a stick pulled out
 *  while it is read is not a full disk. 取消 is answered at once, whatever
 *  the source is doing: a read from a drive gone quiet comes back in its own
 *  time, or never. */
async function* arriving(
  source: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
  broken: VoiceModelFailure,
): AsyncGenerator<Uint8Array> {
  const bytes = source[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await unlessCancelled(bytes.next(), signal);
      if (next.done === true) return;
      yield next.value;
    }
  } catch (err) {
    if (err instanceof VoiceModelError) throw err;
    throw new VoiceModelError(broken, errorMessage(err));
  } finally {
    // After a 取消 not waited for: it queues behind the read that hangs.
    const closed = bytes.return?.().catch(() => undefined);
    if (!signal.aborted) await closed;
  }
}

async function* bytesFromHost(
  opts: DownloadVoiceModelOptions,
): AsyncGenerator<Uint8Array> {
  const res = await opts.fetch(opts.archive.url, { signal: opts.signal });
  if (!res.ok) throw new VoiceModelError("http", `HTTP ${res.status}`);
  if (res.body === null) throw new Error("empty body");
  yield* res.body as unknown as AsyncIterable<Uint8Array>;
}

/** Download the archive and install it. */
export function downloadVoiceModel(
  opts: DownloadVoiceModelOptions,
): Promise<InstalledVoiceModel> {
  return installArchive(opts, {
    bytes: bytesFromHost(opts),
    broken: "network",
    wrongSize: "size",
    wrongHash: "hash",
    onProgress: opts.onProgress,
  });
}

async function* bytesOfFile(
  opts: InstallVoiceModelFileOptions,
): AsyncGenerator<Uint8Array> {
  const st = await stat(opts.file);
  // Before a byte is copied: the wrong file may be a film.
  if (!st.isFile() || st.size !== opts.archive.bytes) {
    throw new VoiceModelError("not_model", `picked ${st.size} bytes`);
  }
  // Made where it is read: a stream that fails to open while nobody listens
  // yet is an uncaught error in main.
  yield* createReadStream(opts.file);
}

/** Install the archive from a file the user picked (ADR 0061 amendment
 *  2026-12-31). It is copied as a download lands, so what is unpacked is the
 *  copy that was checked, whatever becomes of the file meanwhile. */
export function installVoiceModelFile(
  opts: InstallVoiceModelFileOptions,
): Promise<InstalledVoiceModel> {
  return installArchive(opts, {
    bytes: bytesOfFile(opts),
    broken: "unreadable",
    wrongSize: "not_model",
    wrongHash: "not_model",
  });
}

/**
 * To disk, verify, extract, verify again, swap in. Resolves with the
 * bundle's size; throws a `VoiceModelError` naming why (the temp files are
 * removed before it does). A previously installed bundle survives every
 * failure — it is replaced only in the final rename.
 */
async function installArchive(
  opts: InstallOptions,
  from: ArchiveSource,
): Promise<InstalledVoiceModel> {
  const { archive, signal } = opts;
  const paths = voiceModelPaths(opts.root, opts.bundleId);
  const cleanup = async (): Promise<void> => {
    await rm(paths.download, { force: true }).catch(() => undefined);
    await rmRetry(paths.installing).catch(() => undefined);
  };
  try {
    await mkdir(opts.root, { recursive: true });
    await cleanup();

    // ── 1. to disk, hashing as it lands ───────────────────────────────────
    const hash = createHash("sha256");
    let received = 0;
    const fh = await open(paths.download, "w").catch((err: unknown) => {
      throw new VoiceModelError("disk", String(err));
    });
    try {
      for await (const chunk of arriving(from.bytes, signal, from.broken)) {
        received += chunk.length;
        if (received > archive.bytes) {
          throw new VoiceModelError(
            from.wrongSize,
            "archive larger than pinned",
          );
        }
        hash.update(chunk);
        await fh.write(chunk);
        from.onProgress?.(received, archive.bytes);
      }
    } finally {
      await fh.close();
    }
    if (received !== archive.bytes) {
      throw new VoiceModelError(
        from.wrongSize,
        `got ${received} of ${archive.bytes}`,
      );
    }
    if (hash.digest("hex") !== archive.sha256) {
      throw new VoiceModelError(from.wrongHash, "archive hash mismatch");
    }

    // ── 2. extract beside the final directory ─────────────────────────────
    let extracted: { files: number; bytes: number };
    try {
      // `pipeline`, not `pipe`: a copy that will not open again fails the
      // unpacking, and stopping early closes the copy too.
      const source = pipeline(
        createReadStream(paths.download),
        createGunzip(),
        () => undefined,
      );
      extracted = await extractTar(
        abortable(source, signal),
        paths.installing,
        // A little slack for the manifest and block rounding; the pinned
        // hash already rules out a different archive, this rules out a
        // wrong pin.
        { maxBytes: archive.unpackedBytes + (1 << 20) },
      );
    } catch (err) {
      if (err instanceof VoiceModelError) throw err;
      throw new VoiceModelError(
        isDiskError(err) ? "disk" : "archive",
        errorMessage(err),
      );
    }

    // ── 3. verify every file against the manifest it came with ────────────
    const verdict = await verifyBundle(paths.installing, opts.bundleId);
    if (!verdict.ok) throw new VoiceModelError("verify", verdict.reason);
    if (!(await ttsBundleCompleteAsync(paths.installing))) {
      throw new VoiceModelError("verify", "bundle incomplete");
    }

    // ── 4. swap in ────────────────────────────────────────────────────────
    signal.throwIfAborted();
    try {
      await rmRetry(paths.final);
      await rename(paths.installing, paths.final);
    } catch (err) {
      throw new VoiceModelError("disk", String(err));
    }
    await rm(paths.download, { force: true }).catch(() => undefined);
    return { files: extracted.files, bytes: verdict.bytes };
  } catch (err) {
    await cleanup();
    // Whatever fails after a 取消 is the 取消.
    if (signal.aborted) {
      throw new VoiceModelError("cancelled", errorMessage(err));
    }
    if (err instanceof VoiceModelError) throw err;
    throw new VoiceModelError("disk", errorMessage(err));
  }
}

/** Remove an installed bundle (and any leftovers). The caller stops the
 *  worker first — its model files are open while it runs. */
export async function removeVoiceModel(
  root: string,
  bundleId: string,
): Promise<void> {
  const paths = voiceModelPaths(root, bundleId);
  await rmRetry(paths.final);
  await rmRetry(paths.installing).catch(() => undefined);
  await rm(paths.download, { force: true }).catch(() => undefined);
}

// ───── the service the Settings row talks to ─────

export interface VoiceModelServiceOptions {
  readonly root: string;
  readonly bundleId: string;
  readonly archive: VoiceModelArchive;
  readonly fetch: FetchLike;
  /** Every state change, including progress (throttled). */
  readonly onChange: (state: VoiceModelState) => void;
  /** Run before the files are deleted — stop the worker holding them. */
  readonly beforeRemove?: () => Promise<void> | void;
  /** Run after the bundle appeared or disappeared — the synthesizer
   *  re-probes its roots. */
  readonly afterChange?: () => void;
  readonly log?: (line: string) => void;
  /** Minimum ms between progress pushes. */
  readonly progressEveryMs?: number;
  readonly now?: () => number;
}

export interface VoiceModelService {
  /** Async like every file check here: the service runs on the app's main
   *  thread, where a synchronous look at the bundle held it for the whole
   *  manifest's stats at every Settings read (ADR 0068). */
  state(): Promise<VoiceModelState>;
  /** The sweep of a crashed install's leftovers, started when the service
   *  was made (ADR 0061 §4.4); a download waits for it. */
  sweep(): Promise<void>;
  /** Start a download unless something runs or the bundle is present;
   *  resolves with the state it ended in. Never rejects. */
  download(): Promise<VoiceModelState>;
  /** The same from a file the user picked. */
  install(file: string): Promise<VoiceModelState>;
  cancel(): void;
  /** Cancel what runs, then delete the bundle. Never rejects. */
  remove(): Promise<VoiceModelState>;
}

export function createVoiceModelService(
  opts: VoiceModelServiceOptions,
): VoiceModelService {
  const log = opts.log ?? ((l: string) => console.log(`[herta-tts] ${l}`));
  const now = opts.now ?? (() => Date.now());
  const every = opts.progressEveryMs ?? 200;
  const paths = voiceModelPaths(opts.root, opts.bundleId);
  let live: VoiceModelState | null = null; // set while one is on its way
  let inFlight: Promise<VoiceModelState> | null = null;
  let controller: AbortController | null = null;
  let lastError: VoiceModelFailure | null = null;

  // A crashed install's `.installing` and `.download` — up to ~190 MB —
  // used to wait for the next download to sweep them, which nobody may
  // ever start (ADR 0061 §4.4). Swept when the service is made; a download
  // waits for the sweep so the two never race for the same paths.
  const present = (p: string): Promise<boolean> =>
    stat(p).then(
      () => true,
      () => false,
    );
  const swept: Promise<void> = (async () => {
    try {
      const leftovers = await Promise.all([
        present(paths.installing),
        present(paths.download),
      ]);
      if (!leftovers.some(Boolean)) return;
      await rm(paths.download, { force: true }).catch(() => undefined);
      await rmRetry(paths.installing).catch(() => undefined);
      log(`voice model leftovers swept under ${opts.root}`);
    } catch {
      // best effort; the download's own cleanup runs again
    }
  })();

  const base = (phase: VoiceModelPhase): VoiceModelState => ({
    phase,
    receivedBytes: 0,
    totalBytes: opts.archive.bytes,
    unpackedBytes: opts.archive.unpackedBytes,
  });

  const state = async (): Promise<VoiceModelState> => {
    if (live !== null) return live;
    if (await ttsBundleCompleteAsync(paths.final)) return base("ready");
    // A download may have started while the bundle was being looked at.
    if (live !== null) return live;
    return lastError !== null
      ? { ...base("failed"), error: lastError }
      : base("absent");
  };

  /** From GitHub, or from a picked file. */
  const run = async (file: string | null): Promise<VoiceModelState> => {
    const ac = new AbortController();
    controller = ac;
    // A bundle already in place has nothing to fetch and nothing to
    // announce. The look is async, so it runs inside the download's own
    // slot: a second download() meanwhile joins this one, and a remove()
    // meanwhile aborts it before anything is fetched.
    if ((await ttsBundleCompleteAsync(paths.final)) || ac.signal.aborted) {
      controller = null;
      inFlight = null;
      return state();
    }
    lastError = null;
    live = base(file === null ? "downloading" : "installing");
    opts.onChange(live);
    let lastPush = now();
    const how = {
      root: opts.root,
      bundleId: opts.bundleId,
      archive: opts.archive,
      signal: ac.signal,
    };
    try {
      await swept;
      if (file !== null) {
        await installVoiceModelFile({ ...how, file });
      } else {
        await downloadVoiceModel({
          ...how,
          fetch: opts.fetch,
          onProgress: (received, total) => {
            live = {
              ...base("downloading"),
              receivedBytes: received,
              totalBytes: total,
            };
            const t = now();
            if (t - lastPush >= every || received === total) {
              lastPush = t;
              opts.onChange(live);
            }
          },
        });
      }
      log(`voice model ${opts.bundleId} installed at ${paths.final}`);
    } catch (err) {
      const reason =
        err instanceof VoiceModelError ? err.reason : ("disk" as const);
      if (reason !== "cancelled") {
        lastError = reason;
        const what = file === null ? "download" : "file";
        log(`voice model ${what} failed (${reason}): ${errorMessage(err)}`);
      }
    } finally {
      live = null;
      controller = null;
      inFlight = null;
    }
    const s = await state();
    opts.onChange(s);
    opts.afterChange?.();
    return s;
  };

  const start = (file: string | null): Promise<VoiceModelState> => {
    inFlight ??= run(file);
    return inFlight;
  };

  return {
    state,
    sweep: () => swept,
    download: () => start(null),
    install: (file) => start(file),
    cancel(): void {
      controller?.abort(new DOMException("cancelled", "AbortError"));
    },
    async remove(): Promise<VoiceModelState> {
      if (inFlight !== null) {
        controller?.abort(new DOMException("cancelled", "AbortError"));
        await inFlight;
      }
      try {
        await opts.beforeRemove?.();
        await removeVoiceModel(opts.root, opts.bundleId);
        lastError = null;
        log(`voice model ${opts.bundleId} removed`);
      } catch (err) {
        log(`voice model removal failed: ${String(err)}`);
        lastError = "disk";
      }
      const s = await state();
      opts.onChange(s);
      opts.afterChange?.();
      return s;
    },
  };
}
