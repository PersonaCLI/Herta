import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearOldGraphicsPrograms,
  LOADED_BYTES,
  whyCleared,
} from "./graphics-programs.js";

/** An older version's graphics programs crowded out the new one's at every
 *  start (ADR 0090 amendment 2026-12-30 (3)). */

const DAY = 24 * 60 * 60 * 1000;
const AT = 1_767_000_000_000;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "herta-programs-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const cache = () => join(dir, "DawnWebGPUCache");
const marker = () =>
  JSON.parse(readFileSync(join(dir, "graphics-programs.json"), "utf8"));

/** A cache whose index says it holds that many bytes. */
function store(bytes: number, magic = 0xc103cac3): void {
  const index = Buffer.alloc(368);
  index.writeUInt32LE(magic, 0);
  index.writeBigInt64LE(BigInt(bytes), 48);
  mkdirSync(cache(), { recursive: true });
  writeFileSync(join(cache(), "index"), index);
  writeFileSync(join(cache(), "data_1"), "programs");
}
const mark = (electron: string, clearedAt: number) =>
  writeFileSync(
    join(dir, "graphics-programs.json"),
    JSON.stringify({ electron, clearedAt }),
  );

describe("clearOldGraphicsPrograms", () => {
  it("clears what another Electron wrote, once", () => {
    store(5_000_000);
    mark("45.4.1", 0);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBe("version");
    expect(existsSync(cache())).toBe(false);
    expect(marker()).toEqual({ electron: "45.8.2", clearedAt: AT });
    store(5_000_000);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT + 60_000)).toBeNull();
    expect(existsSync(join(cache(), "data_1"))).toBe(true);
  });

  it("clears programs of unknown origin: the first start with this rule", () => {
    store(9_330_000);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBe("version");
    expect(existsSync(cache())).toBe(false);
  });

  it("a new profile is only marked, so its first programs stay", () => {
    const fresh = join(dir, "not", "there", "yet");
    expect(clearOldGraphicsPrograms(fresh, "45.8.2", AT)).toBeNull();
    expect(readdirSync(fresh)).toEqual(["graphics-programs.json"]);
    dir = fresh;
    store(5_050_000);
    expect(clearOldGraphicsPrograms(fresh, "45.8.2", AT + DAY)).toBeNull();
    expect(existsSync(cache())).toBe(true);
  });

  it("clears the same version's once they no longer fit, a day apart at least", () => {
    store(LOADED_BYTES);
    mark("45.8.2", AT - 3 * DAY);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBeNull();
    store(LOADED_BYTES + 1);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBe("size");
    expect(existsSync(cache())).toBe(false);
    store(LOADED_BYTES + 1);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT + DAY - 1)).toBeNull();
    expect(existsSync(cache())).toBe(true);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT + DAY)).toBe("size");
  });

  it("takes only that folder", () => {
    for (const name of ["GPUCache", "DawnGraphiteCache", "Local Storage"])
      mkdirSync(join(dir, name));
    writeFileSync(join(dir, "settings.json"), "{}");
    store(5_000_000);
    clearOldGraphicsPrograms(dir, "45.8.2", AT);
    expect(readdirSync(dir).sort()).toEqual([
      "DawnGraphiteCache",
      "GPUCache",
      "Local Storage",
      "graphics-programs.json",
      "settings.json",
    ]);
  });

  it("clears nothing where it cannot leave its mark, or every start would", () => {
    store(5_000_000);
    mkdirSync(join(dir, "graphics-programs.json"));
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBeNull();
    expect(existsSync(join(cache(), "data_1"))).toBe(true);
  });

  it("an index it cannot read says nothing about the size", () => {
    store(LOADED_BYTES * 9, 0x1234);
    mark("45.8.2", 0);
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBeNull();
    writeFileSync(join(cache(), "index"), "short");
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBeNull();
    writeFileSync(join(dir, "graphics-programs.json"), "{ damaged");
    expect(clearOldGraphicsPrograms(dir, "45.8.2", AT)).toBe("version");
  });
});

describe("whyCleared", () => {
  it("a clock that was set back does not stop it for good", () => {
    const now = { electron: "45.8.2", at: AT, bytes: LOADED_BYTES + 1 };
    const cleared = (clearedAt: number) =>
      whyCleared({ electron: "45.8.2", clearedAt }, now);
    expect(cleared(AT + 40 * DAY)).toBe("size");
    expect(cleared(AT + 60_000)).toBeNull();
  });
});

describe("where it runs", () => {
  it("in the instance that holds the lock, before Electron is ready", () => {
    const index = readFileSync(join(__dirname, "index.ts"), "utf8");
    const call = index.indexOf("clearOldGraphicsPrograms(");
    expect(call).toBeGreaterThan(index.indexOf("if (!hasInstanceLock)"));
    expect(call).toBeLessThan(index.indexOf(".whenReady()"));
  });
});
