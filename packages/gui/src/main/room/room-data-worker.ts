import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createRoomData,
  type RoomBuiltFile,
  type RoomData,
  type RoomDataFile,
  type RoomDataPort,
} from "./room-data.js";
import { LEAN_VERSION, makeRoomBuilder } from "./room-lean.js";

/**
 * The room's data worker (ADR 0090 §5, as amended 2026-12-14): an Electron
 * utility process, started by `room-data-host.ts`. It holds the data folder
 * and answers the room's page and each engine worker over a port of their
 * own; main relays no byte. What it serves, and when, is `room-data.ts`.
 *
 * From main:  { kind: "init", roomDir, dataRoot, pageEngine }
 *               -> { kind: "init-ok" } | { kind: "init-error", error }
 *             { kind: "port", gen } + a port: the page's port. The ports
 *               of an earlier page are closed first.
 *               -> { kind: "port-ok", gen }
 */

interface Manifest {
  readonly files: readonly RoomDataFile[];
  readonly built: readonly RoomBuiltFile[];
}

const parent = process.parentPort;
let data: RoomData | null = null;

async function init(m: Record<string, unknown>): Promise<void> {
  const roomDir = String(m.roomDir);
  const manifest = JSON.parse(
    await readFile(join(roomDir, "manifest.json"), "utf8"),
  ) as Manifest;
  data = await createRoomData({
    files: manifest.files,
    built: manifest.built,
    dataRoot: String(m.dataRoot),
    pageEngine: String(m.pageEngine),
    makeBuilder: makeRoomBuilder(manifest.built.map((b) => b.path)),
  });
}

parent.on("message", (event) => {
  const m = (event.data ?? {}) as Record<string, unknown>;
  if (m.kind === "init") {
    init(m).then(
      () => parent.postMessage({ kind: "init-ok", lean: LEAN_VERSION }),
      (err: unknown) =>
        parent.postMessage({
          kind: "init-error",
          error: err instanceof Error ? err.message : String(err),
        }),
    );
    return;
  }
  const port = event.ports[0];
  if (m.kind === "port" && port !== undefined && data !== null) {
    data.closePorts();
    data.listen(port as unknown as RoomDataPort, "page");
    parent.postMessage({ kind: "port-ok", gen: m.gen });
  }
});

parent.postMessage({ kind: "ready" });
