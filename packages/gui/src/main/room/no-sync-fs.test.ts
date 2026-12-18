import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The room's host runs on the app's MAIN thread, beside the backend (ADR
 * 0068): nothing of it may block. The room's data alone is hundreds of
 * megabytes, which is why every read and every hash of it belongs to the
 * data worker's process (ADR 0090 §5). This counts the calls that would
 * put such work back on main, as `no-sync-spawn.test.ts` does for the
 * tools.
 */

/** The modules that run in the data worker's process, not on main. */
const DATA_WORKER = new Set([
  "room-data.ts",
  "room-data-worker.ts",
  "room-lean.ts",
]);

const sources = readdirSync(__dirname)
  .filter((name) => name.endsWith(".ts"))
  .filter((name) => !name.endsWith(".test.ts") && !name.endsWith(".d.ts"))
  .map((name) => ({
    name,
    // Comments may name a call; only code counts.
    code: readFileSync(join(__dirname, name), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, ""),
  }));

const calls = (code: string, pattern: RegExp): string[] =>
  [...code.matchAll(pattern)].map((m) => m[0]);

describe("the room's host on the main thread", () => {
  it("has modules to look at", () => {
    expect(sources.length).toBeGreaterThan(8);
    for (const name of DATA_WORKER) {
      expect(sources.map((s) => s.name)).toContain(name);
    }
  });

  it("makes no synchronous file or process call anywhere", () => {
    const found = sources.flatMap((s) =>
      calls(s.code, /\b[A-Za-z]+Sync\s*\(/g).map((c) => `${s.name}: ${c}`),
    );
    expect(found).toEqual([]);
  });

  it("hashes nothing on main: `createHash` belongs to the data worker", () => {
    const found = sources
      .filter((s) => !DATA_WORKER.has(s.name))
      .flatMap((s) =>
        calls(s.code, /\bcreateHash\s*\(/g).map((c) => `${s.name}: ${c}`),
      );
    expect(found).toEqual([]);
  });

  it("reads no data file on main: only the code's scheme and the manifest read", () => {
    const readers = sources
      .filter((s) => !DATA_WORKER.has(s.name))
      .filter((s) => /\breadFile\b|\bopen\s*\(/.test(s.code))
      .map((s) => s.name)
      .sort();
    expect(readers).toEqual(["room-install.ts", "room-protocol.ts"]);
  });
});
