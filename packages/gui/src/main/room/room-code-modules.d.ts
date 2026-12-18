// The room's own code (`packages/gui/room/code`, a copy of the study's
// frozen files) is plain JavaScript modules. The data worker imports the
// two kinds below, so they are bundled into it at build time and never
// loaded from the archive while the app runs.

declare module "*/vf_pack/vf_lean.mjs" {
  export const VF_LEAN_VERSION: string;
  export function pickRecipes(
    index: { families?: Record<string, readonly string[]> },
    modules: Record<string, { RECIPES: Record<string, unknown> }>,
  ): Record<string, { bytes: number }>;
  export function makeLean(
    recipes: Record<string, unknown>,
    raw: (path: string) => Promise<Uint8Array>,
    options?: Record<string, unknown>,
  ): {
    read(path: string, hold?: boolean): Promise<Uint8Array>;
    sweep(idleMs: number): number;
    heldPaths(): string[];
    paths(): string[];
  };
}

declare module "*/recipes.mjs" {
  export const RECIPES: Record<string, unknown>;
}

// electron-vite's `?modulePath` import: the module bundled as a chunk of
// its own, and the path to it, for `utilityProcess.fork`.
declare module "*?modulePath" {
  const path: string;
  export default path;
}

// The engine's reader, as the room's page loads it. Only a test imports
// it, to hold the door to what the reader expects of it.
declare module "*/vi_reader/reader.mjs" {
  export const VI_READER_VERSION: string;
  export function pageReader(): Promise<{
    version: string;
    gone(why?: string): number;
  }>;
}

// The app's own door for the room's page (`packages/gui/room/door`).
declare module "*/door/door.mjs" {
  export const DOOR_VERSION: number;
  export function installDoor(win: unknown): {
    framed: boolean;
    app: string | null;
  };
}

// The build step that stages the room's data for the Windows installer
// (`packages/gui/scripts/stage-room-data.mjs`). Only a test imports it.
declare module "*/scripts/stage-room-data.mjs" {
  export interface RoomDataFile {
    path: string;
    bytes: number;
    sha256: string;
  }
  export const ROOM_DATA_STAGE: string;
  export function roomDataFiles(manifest: unknown): RoomDataFile[];
  export function safeRelative(p: unknown): boolean;
  export function checkRoomData(
    files: readonly RoomDataFile[],
    dir: string,
  ): Promise<string[]>;
  export function stageRoomData(
    files: readonly RoomDataFile[],
    from: string,
    dir: string,
  ): Promise<{ copied: number; problems: string[] }>;
}
