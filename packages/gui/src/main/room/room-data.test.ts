import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createRoomData,
  type RoomBuilder,
  type RoomData,
  type RoomDataFile,
  type RoomDataPort,
} from "./room-data.js";

const sha = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");
const text = (u: Uint8Array): string => Buffer.from(u).toString("utf8");

const STORED: Record<string, { body: string; tiers: string[] }> = {
  "her_3d/flat.bin": { body: "flat picture", tiers: ["flat", "rest", "live"] },
  "her_3d/tail_live/rest.bin": {
    body: "rest data 0123456789",
    tiers: ["rest", "live"],
  },
  "stage2/live.bin": { body: "live data", tiers: ["live"] },
  "stage2/part_a.bin": { body: "AAAA", tiers: ["live"] },
  "stage2/part_b.bin": { body: "BBBBBB", tiers: ["live"] },
};
const FILES: RoomDataFile[] = [
  ...Object.entries(STORED).map(([path, f]) => ({
    path,
    bytes: f.body.length,
    sha256: sha(f.body),
    tiers: f.tiers,
    kind: "data",
  })),
  {
    path: "her_3d/tail_live/code.mjs",
    bytes: 1,
    sha256: sha("x"),
    tiers: ["live"],
    kind: "code",
  },
];
const BUILT = [{ path: "stage2/built.bin", tiers: ["live"] }];
const ENGINE = "X:/room";

let root = "";
const made: string[] = [];

async function folder(
  change?: (path: string) => string | null,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "herta-room-data-"));
  made.push(dir);
  for (const [path, f] of Object.entries(STORED)) {
    const body = change?.(path) ?? f.body;
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), body, "utf8");
  }
  return dir;
}

interface Counting {
  builds: number;
  sweeps: number;
}

const services: RoomData[] = [];

async function service(
  dataRoot: string,
  counting?: Counting,
): Promise<RoomData> {
  const made = await makeService(dataRoot, counting);
  services.push(made);
  return made;
}

function makeService(dataRoot: string, counting?: Counting): Promise<RoomData> {
  return createRoomData({
    files: FILES,
    built: BUILT,
    dataRoot,
    pageEngine: ENGINE,
    makeBuilder: (raw): RoomBuilder => ({
      async read(path) {
        if (path !== "stage2/built.bin") throw new Error(`no recipe: ${path}`);
        if (counting) counting.builds++;
        const a = await raw("stage2/part_a.bin");
        const b = await raw("stage2/part_b.bin");
        return new Uint8Array(Buffer.concat([a, b]));
      },
      sweep() {
        if (counting) counting.sweeps++;
      },
      heldPaths: () => [],
    }),
  });
}

/** Two joined ends that behave as a utility process's ports do. */
function portPair(): [
  RoomDataPort & { sent: unknown[] },
  RoomDataPort & { sent: unknown[] },
] {
  type End = RoomDataPort & {
    sent: unknown[];
    other?: End;
    onMessage?: (event: { data: unknown; ports: RoomDataPort[] }) => void;
    onClose?: () => void;
    closed: boolean;
    transfer: RoomDataPort[];
  };
  const make = (): End => {
    const end: End = {
      sent: [],
      closed: false,
      transfer: [],
      on(event: string, listener: never) {
        if (event === "message") end.onMessage = listener;
        else end.onClose = listener;
        return end;
      },
      postMessage(message: unknown) {
        if (end.closed) throw new Error("closed");
        end.sent.push(message);
        const ports = end.transfer;
        end.transfer = [];
        queueMicrotask(() => end.other?.onMessage?.({ data: message, ports }));
      },
      start() {},
      close() {
        end.closed = true;
        end.other?.onClose?.();
      },
    };
    return end;
  };
  const a = make();
  const b = make();
  a.other = b;
  b.other = a;
  return [a, b];
}

/** Ask over a port as the page's reader does. */
function asker(port: RoomDataPort) {
  let next = 0;
  const waiting = new Map<number, (m: Record<string, unknown>) => void>();
  port.on("message", (event) => {
    const m = event.data as Record<string, unknown>;
    waiting.get(m.id as number)?.(m);
  });
  return (msg: Record<string, unknown>) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = ++next;
      waiting.set(id, resolve);
      port.postMessage({ ...msg, id });
    });
}

beforeAll(async () => {
  root = await folder();
});
afterAll(async () => {
  for (const s of services) await s.close();
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

describe("mapPath", () => {
  it("takes a manifest path, a URL root, the room's origin and the page's engine name", async () => {
    const d = await service(root);
    expect(d.mapPath("her_3d/flat.bin")).toBe("her_3d/flat.bin");
    expect(d.mapPath("/live/rest.bin")).toBe("her_3d/tail_live/rest.bin");
    expect(d.mapPath("/h3/flat.bin")).toBe("her_3d/flat.bin");
    expect(d.mapPath("/s2/live.bin")).toBe("stage2/live.bin");
    expect(d.mapPath("/c1/x/y.bin")).toBe("combined1/x/y.bin");
    expect(d.mapPath("herta-room://room/s2/live.bin")).toBe("stage2/live.bin");
    expect(d.mapPath("X:/room/stage2/live.bin")).toBe("stage2/live.bin");
    expect(d.mapPath("X:\\room\\stage2\\live.bin")).toBe("stage2/live.bin");
  });

  it.each([
    ["a path of this PC", "C:/Users/someone/data/stage2/live.bin"],
    ["another origin", "https://example.com/s2/live.bin"],
    ["a parent step", "/s2/../../secret"],
    ["a parent step under the engine name", "X:/room/stage2/../../x"],
    ["an empty part", "stage2//live.bin"],
    ["a query", "/s2/live.bin?x=1"],
    ["a drive inside", "stage2/C:/x"],
    ["no root", "live.bin"],
    ["not a string", 7],
  ])("refuses %s", async (_what, given) => {
    const d = await service(root);
    expect(() => d.mapPath(given)).toThrow();
  });
});

describe("forms", () => {
  it("serves nothing before a form that holds the file has passed", async () => {
    const d = await service(root);
    await expect(d.readWhole("her_3d/flat.bin")).rejects.toThrow(/no form/);
    expect((await d.openForm("flat")).ok).toBe(true);
    expect(text(await d.readWhole("her_3d/flat.bin"))).toBe("flat picture");
    // The rest form's file is not the flat form's.
    await expect(d.readWhole("her_3d/tail_live/rest.bin")).rejects.toThrow(
      /no form/,
    );
    await expect(d.readWhole("stage2/live.bin")).rejects.toThrow(/no form/);
  });

  it("opening a form checks every form below it", async () => {
    const d = await service(root);
    expect((await d.openForm("live")).ok).toBe(true);
    expect(text(await d.readWhole("stage2/live.bin"))).toBe("live data");
    expect(text(await d.readWhole("her_3d/flat.bin"))).toBe("flat picture");
  });

  it("a changed file refuses its form and every form above it, and is named", async () => {
    const bad = await folder((path) =>
      path === "her_3d/tail_live/rest.bin" ? "rest data 0123456780" : null,
    );
    const d = await service(bad);
    expect((await d.openForm("flat")).ok).toBe(true);
    const rest = await d.openForm("rest");
    expect(rest).toMatchObject({
      ok: false,
      refusedBy: "rest",
      failed: ["her_3d/tail_live/rest.bin"],
    });
    const live = await d.openForm("live");
    expect(live).toMatchObject({ ok: false, form: "live", refusedBy: "rest" });
    // The flat form still serves; nothing of the others does.
    expect(text(await d.readWhole("her_3d/flat.bin"))).toBe("flat picture");
    await expect(d.readWhole("stage2/live.bin")).rejects.toThrow(/no form/);
  });

  it("a file of another length, and a missing file, fail the check", async () => {
    const longer = await folder((path) =>
      path === "her_3d/flat.bin" ? "flat picture and more" : null,
    );
    expect((await (await service(longer)).openForm("flat")).ok).toBe(false);
    const gone = await folder();
    await rm(join(gone, "stage2/live.bin"));
    const d = await service(gone);
    expect((await d.openForm("rest")).ok).toBe(true);
    expect((await d.openForm("live")).failed).toEqual(["stage2/live.bin"]);
  });

  it("refuses a form that does not exist", async () => {
    const d = await service(root);
    await expect(d.openForm("all")).rejects.toThrow(/no such form/);
  });
});

describe("reads", () => {
  it("refuses a code file and a file the manifest does not list", async () => {
    const d = await service(root);
    await d.openForm("live");
    await expect(d.readWhole("her_3d/tail_live/code.mjs")).rejects.toThrow(
      /code file/,
    );
    await expect(d.readWhole("stage2/unlisted.bin")).rejects.toThrow(
      /not a data file/,
    );
    expect(d.refusals()).toMatchObject({ "a code file": 1 });
  });

  it("reads a range of a stored file, short at its end", async () => {
    const d = await service(root);
    await d.openForm("rest");
    const rel = "her_3d/tail_live/rest.bin";
    expect(text(await d.readRange(rel, 10, 4))).toBe("0123");
    expect(text(await d.readRange(rel, 16, 100))).toBe("6789");
    expect((await d.readRange(rel, 500, 4)).byteLength).toBe(0);
    await expect(d.readRange(rel, -1, 4)).rejects.toThrow(/bad range/);
    await expect(d.readRange(rel, 0.5, 4)).rejects.toThrow(/bad range/);
  });

  it("builds a rebuilt file from checked parts and keeps no copy", async () => {
    const c = { builds: 0, sweeps: 0 };
    const d = await service(root, c);
    await d.openForm("live");
    expect(text(await d.readWhole("stage2/built.bin"))).toBe("AAAABBBBBB");
    expect(text(await d.readWhole("stage2/built.bin"))).toBe("AAAABBBBBB");
    expect(c.builds).toBe(2);
    expect(c.sweeps).toBe(2);
    expect(d.held().range).toEqual([]);
  });

  it("holds a rebuilt file read by range until the page lets go", async () => {
    const c = { builds: 0, sweeps: 0 };
    const d = await service(root, c);
    await d.openForm("live");
    expect(text(await d.readRange("stage2/built.bin", 2, 4))).toBe("AABB");
    expect(text(await d.readRange("stage2/built.bin", 8, 10))).toBe("BB");
    expect(c.builds).toBe(1);
    expect(d.held().range).toEqual(["stage2/built.bin"]);
    expect(d.release()).toEqual(["stage2/built.bin"]);
    expect(d.held().range).toEqual([]);
    expect(text(await d.readRange("stage2/built.bin", 0, 2))).toBe("AA");
    expect(c.builds).toBe(2);
  });

  it("a rebuilt file is not served before its form passed", async () => {
    const d = await service(root);
    await d.openForm("rest");
    await expect(d.readWhole("stage2/built.bin")).rejects.toThrow(/no form/);
    await expect(d.readRange("stage2/built.bin", 0, 1)).rejects.toThrow(
      /no form/,
    );
  });
});

describe("ports", () => {
  it("answers the page's port as the engine's reader asks", async () => {
    const d = await service(root);
    const [page, worker] = portPair();
    d.listen(worker, "page");
    const ask = asker(page);
    expect(await ask({ kind: "read", path: "/h3/flat.bin" })).toMatchObject({
      ok: false,
    });
    expect(await ask({ kind: "form", form: "rest" })).toMatchObject({
      ok: true,
      state: { ok: true, form: "rest" },
    });
    const whole = await ask({ kind: "read", path: "/h3/flat.bin" });
    expect(text(whole.buf as Uint8Array)).toBe("flat picture");
    const range = await ask({
      kind: "range",
      path: "/live/rest.bin",
      o: 0,
      n: 4,
    });
    expect(text(range.buf as Uint8Array)).toBe("rest");
    expect(await ask({ kind: "held" })).toMatchObject({ ok: true });
    expect(await ask({ kind: "release" })).toMatchObject({
      ok: true,
      released: { paths: [] },
    });
    expect(await ask({ kind: "nothing" })).toMatchObject({ ok: false });
  });

  it("gives an engine worker a port of its own, which may not release", async () => {
    const d = await service(root);
    await d.openForm("live");
    const [page, worker] = portPair();
    d.listen(worker, "page");
    const [engine, engineFar] = portPair();
    (page as unknown as { transfer: RoomDataPort[] }).transfer = [engineFar];
    page.postMessage({ kind: "chan", name: "hair" });
    await new Promise((r) => setTimeout(r, 0));
    const ask = asker(engine);
    const got = await ask({ kind: "read", path: "stage2/live.bin" });
    expect(text(got.buf as Uint8Array)).toBe("live data");
    expect(await ask({ kind: "release" })).toMatchObject({ ok: false });
  });

  it("closes a gone page's ports before the next page's", async () => {
    const d = await service(root);
    const [page, worker] = portPair();
    d.listen(worker, "page");
    d.closePorts();
    expect(() => worker.postMessage({})).toThrow();
    void page;
  });
});
