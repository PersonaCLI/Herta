import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { ROOM_FORMS, type RoomForm } from "./room-form.js";
import { ROOM_ENGINE_ROOTS, ROOM_ORIGIN } from "./room-origin.js";

/**
 * The room's data, as its data worker serves it (ADR 0090 §4 and §5, as
 * amended 2026-12-14).
 *
 * The room reads a few hundred megabytes of data, some of it once a frame.
 * None of it passes through main: a utility process holds the data folder
 * and answers the room's page and each of its engine workers over a message
 * port of their own. This module is that process's whole behaviour, with no
 * Electron in it, so it is tested under Node on a folder of made-up files.
 *
 * What it keeps:
 *
 * - only a file the manifest lists as data, or as rebuilt at load, is
 *   served. A code file is the scheme's, and is refused here;
 * - FORMS. Before any file of a form is served, every stored file of that
 *   form and of each form below it is checked against the manifest's size
 *   and SHA-256. A file that fails refuses its form and every form above
 *   it, and is named. A read is served only once a form that holds the
 *   file has passed;
 * - a rebuilt file is built from checked parts when it is asked for and
 *   handed over whole; no copy is kept. Only a rebuilt file read by range
 *   stays held, for the next ranges, until the page lets go.
 */

/** A file the data folder stores. */
export interface RoomDataFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly tiers: readonly string[];
  readonly kind: string;
}

/** A file rebuilt at load from stored parts. */
export interface RoomBuiltFile {
  readonly path: string;
  readonly tiers: readonly string[];
}

/** The builder of rebuilt files: the engine's own reader of its recipes. */
export interface RoomBuilder {
  /** Build `path` whole. */
  read(path: string, hold: boolean): Promise<Uint8Array>;
  /** Let go of the parts that builds shared, once none is in flight. */
  sweep(keep: number): void;
  heldPaths(): string[];
}

/** One end of a message port, as a utility process holds it. */
export interface RoomDataPort {
  on(
    event: "message",
    listener: (event: { data: unknown; ports: RoomDataPort[] }) => void,
  ): unknown;
  on(event: "close", listener: () => void): unknown;
  postMessage(message: unknown): void;
  start(): void;
  close(): void;
}

export interface RoomFormState {
  readonly ok: boolean;
  readonly form: string;
  /** The form whose check failed, when `ok` is false. */
  readonly refusedBy?: string;
  /** The files that failed it. */
  readonly failed?: readonly string[];
  readonly why?: string;
  readonly ms: number;
}

export interface RoomDataOptions {
  readonly files: readonly RoomDataFile[];
  readonly built: readonly RoomBuiltFile[];
  /** The folder the data files lie under, laid out as the manifest. */
  readonly dataRoot: string;
  /**
   * The name the page knows the data folder by. The page builds absolute
   * paths from it; it is a name, never a folder of this PC.
   */
  readonly pageEngine: string;
  /** Makes the builder, given the reader of one checked stored file. */
  readonly makeBuilder: (
    raw: (path: string) => Promise<Uint8Array>,
  ) => RoomBuilder | Promise<RoomBuilder>;
}

export class RoomDataRefusal extends Error {
  constructor(
    readonly why: string,
    detail: string,
  ) {
    super(`${why}: ${detail.slice(0, 300)}`);
  }
}

const PIECE_BYTES = 8 * 1024 * 1024;

export interface RoomData {
  /** One manifest path for what the engine gave, or a refusal. */
  mapPath(given: unknown): string;
  openForm(name: string): Promise<RoomFormState>;
  readWhole(path: string): Promise<Uint8Array>;
  readRange(path: string, offset: number, length: number): Promise<Uint8Array>;
  /** The page's let-go: files held for range reads are dropped. */
  release(): string[];
  held(): { range: string[]; lean: string[] };
  /** Answer a port: the page's, or an engine worker's. */
  listen(port: RoomDataPort, from: string): void;
  /** Close the ports of a page that is gone, before the next one's. */
  closePorts(): void;
  /** What a refusal was for, by reason. */
  refusals(): Readonly<Record<string, number>>;
  /** Close every port and every open file. */
  close(): Promise<void>;
}

export async function createRoomData(opts: RoomDataOptions): Promise<RoomData> {
  const data = new Map<string, RoomDataFile>();
  const code = new Set<string>();
  for (const f of opts.files) {
    if (f.kind === "data") data.set(f.path, f);
    else code.add(f.path);
  }
  const built = new Map(opts.built.map((b) => [b.path, b]));
  const engine = opts.pageEngine.replace(/\\/g, "/").replace(/\/+$/, "");

  const handles = new Map<string, Promise<FileHandle>>();
  const verified = new Map<string, boolean>();
  const formChecks = new Map<string, Promise<string[]>>();
  const opened = new Set<string>();
  const rangeHeld = new Map<string, Promise<Uint8Array>>();
  const rangeBusy = new Map<string, number>();
  const toDetach = new Map<string, Promise<Uint8Array>>();
  const ports = new Set<RoomDataPort>();
  const refused: Record<string, number> = {};
  let inFlight = 0;

  const refuse = (why: string, detail: unknown): RoomDataRefusal => {
    refused[why] = (refused[why] ?? 0) + 1;
    return new RoomDataRefusal(why, String(detail));
  };

  function mapPath(given: unknown): string {
    if (typeof given !== "string") throw refuse("not a path", typeof given);
    let p = given.replace(/\\/g, "/");
    if (p.startsWith(`${ROOM_ORIGIN}/`)) p = p.slice(ROOM_ORIGIN.length);
    let rel: string | null = null;
    for (const [root, folder] of Object.entries(ROOM_ENGINE_ROOTS)) {
      if (p.startsWith(`/${root}/`)) {
        rel = folder + p.slice(root.length + 2);
        break;
      }
    }
    if (rel === null && engine !== "" && p.startsWith(`${engine}/`)) {
      rel = p.slice(engine.length + 1);
    }
    if (rel === null && /^(her_3d|stage2|combined1)\//.test(p)) rel = p;
    if (rel === null) throw refuse("not a path of the engine", given);
    if (
      /[?#:\0]/.test(rel) ||
      rel.split("/").some((s) => s === "" || s === "." || s === "..")
    ) {
      throw refuse("path refused", given);
    }
    return rel;
  }

  function entryOf(
    rel: string,
  ):
    | { stored: RoomDataFile; tiers: readonly string[] }
    | { stored: null; tiers: readonly string[] } {
    const d = data.get(rel);
    if (d !== undefined) return { stored: d, tiers: d.tiers };
    const b = built.get(rel);
    if (b !== undefined) return { stored: null, tiers: b.tiers };
    if (code.has(rel)) throw refuse("a code file", rel);
    throw refuse("not a data file of the manifest", rel);
  }

  function needForm(rel: string, tiers: readonly string[]): void {
    if (tiers.some((f) => opened.has(f))) return;
    throw refuse(
      "no form that holds this file has been opened",
      `${rel} (${tiers.join(",")}; opened ${[...opened].join(",") || "none"})`,
    );
  }

  /** One open per file, shared by everyone who asks. */
  function handleOf(rel: string): Promise<FileHandle> {
    let h = handles.get(rel);
    if (h === undefined) {
      h = open(join(opts.dataRoot, rel), "r");
      handles.set(rel, h);
      h.catch(() => handles.delete(rel));
    }
    return h;
  }

  /** Size and SHA-256 against the manifest, read in pieces. */
  async function verifyOne(rel: string, piece: Uint8Array): Promise<boolean> {
    const known = verified.get(rel);
    if (known !== undefined) return known;
    const want = data.get(rel);
    let ok = false;
    try {
      if (want === undefined) throw new Error("not stored");
      const fh = await handleOf(rel);
      const hash = createHash("sha256");
      let at = 0;
      for (;;) {
        const { bytesRead } = await fh.read(piece, 0, piece.length, at);
        if (bytesRead === 0) break;
        hash.update(piece.subarray(0, bytesRead));
        at += bytesRead;
        if (at > want.bytes) break;
      }
      ok = at === want.bytes && hash.digest("hex") === want.sha256;
    } catch {
      ok = false;
    }
    verified.set(rel, ok);
    return ok;
  }

  /** The stored files of one form that fail its check. */
  function checkForm(form: string): Promise<string[]> {
    let check = formChecks.get(form);
    if (check === undefined) {
      check = (async () => {
        const piece = new Uint8Array(PIECE_BYTES);
        const failed: string[] = [];
        const paths = [...data.values()]
          .filter((f) => f.tiers.includes(form))
          .map((f) => f.path)
          .sort();
        for (const rel of paths) {
          if (!(await verifyOne(rel, piece))) failed.push(rel);
        }
        return failed;
      })();
      formChecks.set(form, check);
    }
    return check;
  }

  async function openForm(name: string): Promise<RoomFormState> {
    const at = ROOM_FORMS.indexOf(name as RoomForm);
    if (at < 0) throw refuse("no such form", name);
    const t0 = performance.now();
    for (const form of ROOM_FORMS.slice(0, at + 1)) {
      const failed = await checkForm(form);
      if (failed.length > 0) {
        return {
          ok: false,
          form: name,
          refusedBy: form,
          failed,
          why: `form ${name} refused: the ${form} form's check failed at ${failed.join(", ")}`,
          ms: performance.now() - t0,
        };
      }
    }
    opened.add(name);
    return { ok: true, form: name, ms: performance.now() - t0 };
  }

  async function readStored(e: RoomDataFile): Promise<Uint8Array> {
    if (verified.get(e.path) !== true) throw refuse("not checked", e.path);
    const fh = await handleOf(e.path);
    const u = new Uint8Array(e.bytes);
    const { bytesRead } = await fh.read(u, 0, e.bytes, 0);
    if (bytesRead !== e.bytes) throw new Error(`short read of ${e.path}`);
    return u;
  }

  const builder = await opts.makeBuilder(async (rel) => {
    const e = data.get(rel);
    if (e === undefined) throw new Error(`${rel} is not a stored data file`);
    return readStored(e);
  });

  async function readWhole(rel: string): Promise<Uint8Array> {
    const e = entryOf(rel);
    needForm(rel, e.tiers);
    if (e.stored !== null) return readStored(e.stored);
    inFlight++;
    try {
      const held = rangeHeld.get(rel);
      return held !== undefined ? await held : await builder.read(rel, false);
    } finally {
      inFlight--;
      if (inFlight === 0) builder.sweep(0);
    }
  }

  /** Free a released file's memory at once, unless something holds it. */
  function detach(rel: string, p: Promise<Uint8Array>): void {
    p.then(
      (u) => {
        if (rangeHeld.get(rel) === p) return;
        if (builder.heldPaths().includes(rel)) return;
        const b = u.buffer;
        if (
          b instanceof ArrayBuffer &&
          u.byteOffset === 0 &&
          u.byteLength === b.byteLength
        ) {
          // Frees the backing store now instead of at the next collection.
          (b as ArrayBuffer & { transfer?: (n: number) => unknown }).transfer?.(
            0,
          );
        }
      },
      () => undefined,
    );
  }

  function rangeEnd(rel: string): void {
    const left = (rangeBusy.get(rel) ?? 1) - 1;
    if (left > 0) {
      rangeBusy.set(rel, left);
      return;
    }
    rangeBusy.delete(rel);
    const p = toDetach.get(rel);
    if (p !== undefined) {
      toDetach.delete(rel);
      detach(rel, p);
    }
  }

  async function readRange(
    rel: string,
    offset: number,
    length: number,
  ): Promise<Uint8Array> {
    const e = entryOf(rel);
    needForm(rel, e.tiers);
    if (
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length < 0
    ) {
      throw refuse("bad range", `${rel} ${offset} ${length}`);
    }
    if (e.stored !== null) {
      if (verified.get(rel) !== true) throw refuse("not checked", rel);
      const end = Math.min(e.stored.bytes, offset + length);
      const u = new Uint8Array(Math.max(0, end - offset));
      if (u.byteLength > 0) {
        const fh = await handleOf(rel);
        const { bytesRead } = await fh.read(u, 0, u.byteLength, offset);
        if (bytesRead !== u.byteLength)
          throw new Error(`short range of ${rel}`);
      }
      return u;
    }
    let held = rangeHeld.get(rel);
    if (held === undefined) {
      const fresh = builder.read(rel, false);
      held = fresh;
      rangeHeld.set(rel, fresh);
      fresh.catch(() => {
        if (rangeHeld.get(rel) === fresh) rangeHeld.delete(rel);
      });
    }
    rangeBusy.set(rel, (rangeBusy.get(rel) ?? 0) + 1);
    try {
      const whole = await held;
      const end = Math.min(whole.byteLength, offset + length);
      // A copy of the range alone: a view would carry the whole file.
      return whole.slice(offset, Math.max(offset, end));
    } finally {
      rangeEnd(rel);
    }
  }

  function release(): string[] {
    const was = [...rangeHeld.entries()];
    rangeHeld.clear();
    for (const [rel, p] of was) {
      if ((rangeBusy.get(rel) ?? 0) > 0) toDetach.set(rel, p);
      else detach(rel, p);
    }
    return was.map(([rel]) => rel);
  }

  const held = (): { range: string[]; lean: string[] } => ({
    range: [...rangeHeld.keys()],
    lean: builder.heldPaths(),
  });

  function answer(
    port: RoomDataPort,
    m: Record<string, unknown>,
    from: string,
  ) {
    const id = m.id;
    const reply = (o: Record<string, unknown>): void => {
      try {
        port.postMessage({ id, ...o });
      } catch {
        // The asker is gone.
      }
    };
    const fail = (err: unknown): void =>
      reply({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    try {
      if (m.kind === "read") {
        readWhole(mapPath(m.path)).then(
          (buf) => reply({ ok: true, buf }),
          fail,
        );
      } else if (m.kind === "range") {
        readRange(mapPath(m.path), Number(m.o), Number(m.n)).then(
          (buf) => reply({ ok: true, buf }),
          fail,
        );
      } else if (m.kind === "form") {
        openForm(String(m.form)).then(
          (state) => reply({ ok: true, state }),
          fail,
        );
      } else if (m.kind === "release") {
        if (from !== "page") throw refuse("release from a worker", from);
        reply({ ok: true, released: { paths: release() } });
      } else if (m.kind === "held") {
        reply({ ok: true, held: held() });
      } else if (m.kind === "stats") {
        reply({
          ok: true,
          stats: { opened: [...opened], refused: { ...refused } },
        });
      } else {
        throw refuse("unknown request", m.kind);
      }
    } catch (err) {
      fail(err);
    }
  }

  function listen(port: RoomDataPort, from: string): void {
    ports.add(port);
    port.on("close", () => {
      ports.delete(port);
    });
    port.on("message", (event) => {
      const m = (event.data ?? {}) as Record<string, unknown>;
      if (m.kind === "chan") {
        // A new port for an engine worker: the page made the channel.
        const next = event.ports[0];
        if (next !== undefined) {
          listen(next, typeof m.name === "string" ? m.name : "worker");
        }
        return;
      }
      answer(port, m, from);
    });
    port.start();
  }

  function closePorts(): void {
    for (const port of [...ports]) {
      ports.delete(port);
      try {
        port.close();
      } catch {
        // Already closed.
      }
    }
  }

  return {
    mapPath,
    openForm,
    readWhole,
    readRange,
    release,
    held,
    listen,
    closePorts,
    refusals: () => ({ ...refused }),
    close: async () => {
      closePorts();
      const open = [...handles.values()];
      handles.clear();
      for (const h of open) {
        await h.then(
          (fh) => fh.close(),
          () => undefined,
        );
      }
    },
  };
}
