import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ protocol: { handle: () => undefined } }));

import {
  answerRoomRequest,
  ROOM_ENTRY_PATH,
  ROOM_ENTRY_URL,
  ROOM_ORIGIN,
  ROOM_URL_ROOTS,
  type RoomManifestFile,
  roomCodeIndex,
  roomContentPolicy,
  roomContentType,
  roomManifestPath,
} from "./room-protocol.js";

/**
 * The room's code in the repository is a copy of the study's frozen files
 * (ADR 0090 §4). Nobody edits it by hand: `scripts/room-code.mjs --copy`
 * writes it, and this keeps the folder equal to its list on every machine,
 * as `pnpm checkroom` does.
 */

const ROOM = join(__dirname, "..", "..", "..", "room");
const CODE = join(ROOM, "code");
const DOOR = join(ROOM, "door");
/** Where a code file of the manifest lies: the app's own under `door`. */
const fileOf = (path: string): string =>
  path.startsWith("app/") ? join(DOOR, path.slice(4)) : join(CODE, path);

interface Manifest {
  readonly files: (RoomManifestFile & { readonly tiers: string[] })[];
  readonly built: { readonly path: string }[];
}

const manifest = JSON.parse(
  readFileSync(join(ROOM, "manifest.json"), "utf8"),
) as Manifest;
const code = manifest.files.filter((f) => f.kind === "code");
const data = manifest.files.filter((f) => f.kind !== "code");

function listFiles(dir: string, base = dir, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listFiles(full, base, out);
    else
      out.push(
        full
          .slice(base.length + 1)
          .split(sep)
          .join("/"),
      );
  }
  return out;
}

describe("the room's code folder", () => {
  it("holds every code file of the manifest, byte for byte", () => {
    expect(code.length).toBeGreaterThan(100);
    const wrong: string[] = [];
    for (const f of code) {
      const full = fileOf(f.path);
      if (!existsSync(full)) {
        wrong.push(`${f.path}: missing`);
        continue;
      }
      const bytes = readFileSync(full);
      const sha = createHash("sha256").update(bytes).digest("hex");
      if (bytes.length !== f.bytes || sha !== f.sha256) {
        wrong.push(`${f.path}: its bytes are not the manifest's`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("holds nothing else", () => {
    const listed = new Set(code.map((f) => f.path));
    expect(listFiles(CODE).filter((path) => !listed.has(path))).toEqual([]);
    expect(
      listFiles(DOOR).filter((name) => !listed.has(`app/${name}`)),
    ).toEqual([]);
  });

  it("holds no data: the data is never in git", () => {
    expect(data.length).toBeGreaterThan(250);
    const present = new Set(listFiles(ROOM));
    expect(data.filter((f) => present.has(`code/${f.path}`))).toEqual([]);
    expect(listFiles(ROOM).filter((p) => !p.startsWith("code/"))).toEqual([
      "door/door.mjs",
      "door/room.html",
      "manifest.json",
    ]);
  });

  it("lists every path once, and none that leaves the folder", () => {
    const seen = new Set<string>();
    const bad: string[] = [];
    for (const f of [...manifest.files, ...manifest.built]) {
      if (seen.has(f.path)) bad.push(`${f.path}: twice`);
      seen.add(f.path);
      if (
        f.path.startsWith("/") ||
        /[\\:\0]/.test(f.path) ||
        f.path.split("/").some((s) => s === "" || s === "." || s === "..")
      ) {
        bad.push(f.path);
      }
    }
    expect(bad).toEqual([]);
  });

  it("names no path of the PC it was made on", () => {
    const text = readFileSync(join(ROOM, "manifest.json"), "utf8");
    expect(text).not.toMatch(/[A-Za-z]:[\\/]Users|\/c\/Users\//);
  });
});

describe("the room's code and its scheme", () => {
  const roots = Object.entries(ROOM_URL_ROOTS);
  /** The URL the engine asks for a manifest path with. The longest root
   *  wins: `her_3d/tail_live/` is `/live/`, not `/h3/tail_live/`. */
  function urlOf(path: string): string | null {
    const hit = roots
      .filter(([, folder]) => path.startsWith(folder))
      .sort((a, b) => b[1].length - a[1].length)[0];
    if (hit === undefined) return null;
    return `${ROOM_ORIGIN}/${hit[0]}/${path.slice(hit[1].length)}`;
  }

  it("can answer every code file: a root and a served type for each", () => {
    const unreachable = code.filter((f) => {
      const url = urlOf(f.path);
      return (
        url === null ||
        roomManifestPath(url) !== f.path ||
        roomContentType(f.path) === null
      );
    });
    expect(unreachable.map((f) => f.path)).toEqual([]);
  });

  it("lists what the page asks for by address as code: the entry page, the device limits, both ponytails' warm-up lists and the new one's table", () => {
    const paths = new Set(code.map((f) => f.path));
    const asked = [
      ROOM_ENTRY_PATH,
      "her_3d/tail_live/vk_ready/limits.json",
      "her_3d/tail_live/vd_stage/warm/rtx/warm.json",
      "her_3d/tail_live/vd_stage/warm/rtx_hairs/warm.json",
      "her_3d/tail_live/vw_hairs/tail.json",
    ];
    expect(asked.filter((p) => !paths.has(p))).toEqual([]);
  });

  it("keeps neither the page's test module nor the study's stand-in pictures", () => {
    // `eb_motion/tools/eb_test.mjs` stays: despite its name the hair's
    // stage imports its reader and worker start.
    const paths = code.map((f) => f.path);
    expect(
      paths.filter((p) =>
        /\/vs_join\/screen_test\.mjs$|\/app_(day|night)\.png$|\/vc_host\./.test(
          p,
        ),
      ),
    ).toEqual([]);
  });

  it("serves the entry page from the folder and refuses a data file", async () => {
    const deps = {
      root: CODE,
      doorRoot: DOOR,
      index: roomCodeIndex(manifest.files),
      policy: roomContentPolicy(["herta-app://app"]),
    };
    const get = (url: string) =>
      answerRoomRequest({ url, method: "GET", headers: new Headers() }, deps);
    const page = await get(ROOM_ENTRY_URL);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const first = data[0];
    expect(first).toBeDefined();
    const url = urlOf(first?.path ?? "");
    expect(url).not.toBeNull();
    expect((await get(url ?? "")).status).toBe(404);
  });
});
