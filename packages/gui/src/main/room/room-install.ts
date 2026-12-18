import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseRoomNeeds, type RoomFormFacts } from "./room-form.js";
import {
  type RoomManifestFile,
  registerRoomProtocol,
  roomCodeIndex,
  roomContentPolicy,
} from "./room-protocol.js";

/**
 * The room's files as the app knows them (ADR 0090 §4): `room/manifest.json`
 * in the app's archive, written by `scripts/room-code.mjs` and never by
 * hand. The engine's code lies beside it under `room/code`, the app's own
 * page and door under `room/door`; data files lie beside the archive and
 * are only listed here.
 */
export interface RoomManifest {
  readonly files: readonly (RoomManifestFile & {
    readonly tiers: readonly string[];
  })[];
  readonly built: readonly { readonly path: string }[];
  /** Which saved rest picture and warm-up list the page is told to use. */
  readonly hostParams?: Readonly<Record<string, unknown>>;
}

/** Read the manifest, or null when this build carries no room. */
export async function loadRoomManifest(
  roomDir: string,
): Promise<RoomManifest | null> {
  let text: string;
  try {
    text = await readFile(join(roomDir, "manifest.json"), "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as Partial<RoomManifest>;
    if (!Array.isArray(parsed.files) || !Array.isArray(parsed.built)) {
      return null;
    }
    return parsed as RoomManifest;
  } catch {
    return null;
  }
}

export interface RoomSchemeInstall {
  /** The folder that holds `manifest.json` and `code/`. */
  readonly roomDir: string;
  /** The interface's origins: the only pages that may frame the room. */
  readonly appOrigins: readonly string[];
}

/**
 * Put the room's scheme in place: its handler answers the manifest's code
 * files and nothing else (`room-protocol.ts`). Call once, after app ready.
 *
 * Resolves to the manifest, or to null when the build carries no room; the
 * scheme then has no handler and every address on it fails. Never throws:
 * the room is not worth a start that fails.
 */
export async function installRoomScheme(
  opts: RoomSchemeInstall,
): Promise<RoomManifest | null> {
  try {
    const manifest = await loadRoomManifest(opts.roomDir);
    if (manifest === null) return null;
    registerRoomProtocol({
      root: join(opts.roomDir, "code"),
      doorRoot: join(opts.roomDir, "door"),
      index: roomCodeIndex(manifest.files),
      policy: roomContentPolicy(opts.appOrigins),
    });
    return manifest;
  } catch {
    return null;
  }
}

/** What each GPU form asks of a device, in the engine's own words. */
export const ROOM_LIMITS_PATH = "her_3d/tail_live/vk_ready/limits.json";

/**
 * The form rule's needs, from the engine's limits file in the archive. null
 * when the file is missing or is not that list.
 */
export async function loadRoomNeeds(
  roomDir: string,
): Promise<RoomFormFacts["needs"] | null> {
  try {
    const text = await readFile(
      join(roomDir, "code", ...ROOM_LIMITS_PATH.split("/")),
      "utf8",
    );
    return parseRoomNeeds(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Whether the room's data folder lies beside the archive at all. What is in
 * it is the data worker's to check, file by file, before it serves a form.
 */
export async function roomDataPresent(dataRoot: string): Promise<boolean> {
  try {
    return (await stat(dataRoot)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Where the room's data lie. An installed app reads them beside its archive
 * and nowhere else. A run from the source tree has none unless a folder is
 * named, and an installed app never reads that name (as it never reads the
 * dev renderer's address, `index.ts`).
 */
export function roomDataRootFor(o: {
  readonly installed: boolean;
  readonly resourcesPath: string;
  readonly named: string | undefined;
}): string {
  if (!o.installed && o.named !== undefined && o.named !== "") return o.named;
  return join(o.resourcesPath, "room-data");
}
