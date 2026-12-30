import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

/**
 * The room's compiled graphics programs, which Chromium keeps between
 * starts, cleared where an older version's would crowd them out (ADR 0090
 * amendment 2026-12-30 (3)).
 *
 * Chromium stores them in `DawnWebGPUCache` and loads them, as the app
 * starts, into a memory of 6 MiB. One version's take about 5. After an
 * update of Electron the old version's are of no use and still there; the
 * two do not fit, and those that drop out are the new version's. They were
 * compiled again at every start of the app, and the touchable scene came
 * six seconds late. No switch raises that limit in the graphics process,
 * and Chromium's own trim did not come.
 *
 * It has to run before Electron is ready: Chromium opens the folder within
 * a second of the start and holds it until the app ends. Hence synchronous:
 * two small reads, and once per update the removal of about 10 MB.
 */

const CACHE = "DawnWebGPUCache";
const MARKER = "graphics-programs.json";

/** What Chromium loads, names counted: `kDefaultMaxProgramCacheMemoryBytes`
 *  in 156.0.8078.159. */
export const LOADED_BYTES = 6 * 1024 * 1024;

/** The same version's programs may come to more than that by themselves (a
 *  PC that draws on two graphics cards in turn). Without a wait between two
 *  clearings every start would then lose them all. */
const BETWEEN_CLEARINGS_MS = 24 * 60 * 60 * 1000;

/** Chromium's block-file cache: the first field of its index. */
const INDEX_MAGIC = 0xc103cac3;
const INDEX_BYTES_AT = 48;

export interface ProgramsMarker {
  /** The Electron that wrote the programs stored now. */
  readonly electron: string;
  /** When they were last cleared, in ms; 0 for never. */
  readonly clearedAt: number;
}

function readMarker(userData: string): ProgramsMarker | null {
  try {
    const raw = JSON.parse(readFileSync(join(userData, MARKER), "utf8")) as {
      electron?: unknown;
      clearedAt?: unknown;
    };
    if (typeof raw.electron !== "string") return null;
    return {
      electron: raw.electron,
      clearedAt:
        typeof raw.clearedAt === "number" && Number.isFinite(raw.clearedAt)
          ? raw.clearedAt
          : 0,
    };
  } catch {
    return null;
  }
}

/** How much the cache's own index says it holds, names counted. Null where
 *  there is no index, or one of a format not known here. */
function storedBytes(cache: string): number | null {
  let fd: number | null = null;
  try {
    fd = openSync(join(cache, "index"), "r");
    const head = Buffer.alloc(INDEX_BYTES_AT + 8);
    const read = readSync(fd, head, 0, head.length, 0);
    if (read < head.length || head.readUInt32LE(0) !== INDEX_MAGIC) return null;
    return Number(head.readBigInt64LE(INDEX_BYTES_AT));
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** Whether what is stored should go: written by another Electron, or more
 *  than Chromium can load. Pure, for its test. */
export function whyCleared(
  marker: ProgramsMarker | null,
  now: {
    readonly electron: string;
    readonly at: number;
    readonly bytes: number | null;
  },
): "version" | "size" | null {
  if (marker === null || marker.electron !== now.electron) return "version";
  if (now.bytes === null || now.bytes <= LOADED_BYTES) return null;
  // The distance either way: a clock set back must not stop this for good.
  return Math.abs(now.at - marker.clearedAt) >= BETWEEN_CLEARINGS_MS
    ? "size"
    : null;
}

/**
 * Clear them if they are of no use. Call it once, before `app.whenReady()`,
 * and only in the instance that holds the app's lock. Never throws; says
 * what it did, null for nothing.
 */
export function clearOldGraphicsPrograms(
  userData: string,
  electron: string,
  at: number = Date.now(),
): "version" | "size" | null {
  const cache = join(userData, CACHE);
  const stored = existsSync(cache);
  const why = whyCleared(readMarker(userData), {
    electron,
    at,
    bytes: stored ? storedBytes(cache) : null,
  });
  if (why === null) return null;
  try {
    // The marker first. In a profile that cannot be written nothing is
    // cleared; the other way round it would be cleared at every start.
    mkdirSync(userData, { recursive: true });
    writeFileSync(
      join(userData, MARKER),
      `${JSON.stringify({ electron, clearedAt: stored ? at : 0 })}\n`,
      "utf8",
    );
    if (!stored) return null;
    rmSync(cache, { recursive: true, force: true });
    return why;
  } catch {
    // Unwritable, or a file still held. What is left is looked at again by
    // its size, a day from now.
    return null;
  }
}
