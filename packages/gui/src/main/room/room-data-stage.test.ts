// @vitest-environment node
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkRoomData,
  ROOM_DATA_STAGE,
  roomDataFiles,
  safeRelative,
  stageRoomData,
} from "../../../scripts/stage-room-data.mjs";
import { roomDataRootFor } from "./room-install.js";

/**
 * The build step that puts the room's data in the Windows installer
 * (ADR 0090 §4, build step 7): what is staged must be exactly the
 * manifest's data, or the build stops.
 */

const made: string[] = [];
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "herta-room-data-"));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true });
});

function put(dir: string, path: string, text: string): void {
  const full = join(dir, ...path.split("/"));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}
const entry = (path: string, text: string) => ({
  path,
  bytes: Buffer.byteLength(text),
  sha256: createHash("sha256").update(text).digest("hex"),
});

const FILES = [entry("a/one.bin", "one"), entry("a/b/two.json", "{}")];

describe("the room's data, staged for the installer", () => {
  it("takes the manifest's data files and leaves its code out", () => {
    expect(
      roomDataFiles({
        files: [
          { kind: "code", path: "x.mjs", bytes: 1, sha256: "00" },
          { kind: "data", path: "a/one.bin", bytes: 3, sha256: "ab" },
        ],
      }),
    ).toEqual([{ path: "a/one.bin", bytes: 3, sha256: "ab" }]);
    expect(roomDataFiles(null)).toEqual([]);
  });

  it("passes a folder that holds exactly the manifest's data", async () => {
    const dir = folder();
    put(dir, "a/one.bin", "one");
    put(dir, "a/b/two.json", "{}");
    expect(await checkRoomData(FILES, dir)).toEqual([]);
  });

  it("names a missing file, a changed one, one of another size, and a stray one", async () => {
    const dir = folder();
    put(dir, "a/one.bin", "onE");
    put(dir, "stray.txt", "x");
    const problems = await checkRoomData(FILES, dir);
    expect(problems).toEqual([
      "a/one.bin does not have the manifest's SHA-256",
      "a/b/two.json is missing",
      "stray.txt is not in the manifest",
    ]);
    put(dir, "a/one.bin", "one and more");
    expect((await checkRoomData(FILES, dir))[0]).toBe(
      "a/one.bin has 12 bytes, the manifest 3",
    );
  });

  it("finds nothing in a folder that is not there", async () => {
    const problems = await checkRoomData(FILES, join(folder(), "none"));
    expect(problems).toEqual([
      "a/one.bin is missing",
      "a/b/two.json is missing",
    ]);
  });

  it("copies what is missing from the source, and only what matches the manifest", async () => {
    const from = folder();
    const dir = folder();
    put(from, "a/one.bin", "one");
    put(from, "a/b/two.json", "{ }");
    put(from, "not-listed.bin", "x");
    const first = await stageRoomData(FILES, from, dir);
    expect(first.copied).toBe(1);
    expect(first.problems).toEqual([
      "the source's a/b/two.json has 3 bytes, the manifest 2",
    ]);
    put(from, "a/b/two.json", "{}");
    const second = await stageRoomData(FILES, from, dir);
    // The file already staged is not copied again.
    expect(second).toEqual({ copied: 1, problems: [] });
    expect(await checkRoomData(FILES, dir)).toEqual([]);
  });

  it("refuses a path that would leave the folder", async () => {
    for (const p of ["../x", "a/../../x", "/abs", "C:/x", "a\\b", "", "a//b"]) {
      expect(safeRelative(p)).toBe(false);
    }
    expect(safeRelative("a/b/c.bin")).toBe(true);
    const dir = folder();
    const bad = [{ path: "../escape.bin", bytes: 1, sha256: "00" }];
    expect(await checkRoomData(bad, dir)).toEqual([
      "../escape.bin: not a path inside the data folder",
    ]);
    expect((await stageRoomData(bad, folder(), dir)).copied).toBe(0);
  });
});

describe("the Windows build and the room's data", () => {
  const gui = join(__dirname, "..", "..", "..");
  const scripts = (
    JSON.parse(readFileSync(join(gui, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    }
  ).scripts;
  const builder = readFileSync(join(gui, "electron-builder.yml"), "utf8");
  /** One top-level section of the builder's file, by its key. */
  const section = (key: string): string => {
    const from = builder.indexOf(`\n${key}:\n`);
    expect(from).toBeGreaterThan(-1);
    const rest = builder.slice(from + key.length + 3);
    const next = rest.search(/\n[a-zA-Z]/);
    return next === -1 ? rest : rest.slice(0, next);
  };

  it("checks the code and the staged data before a Windows package is made", () => {
    for (const name of ["dist", "dist:release"]) {
      const line = scripts[name] ?? "";
      const code = line.indexOf("room-code.mjs --check");
      const data = line.indexOf("stage-room-data.mjs --check");
      const pack = line.indexOf("electron-builder");
      expect(code, name).toBeGreaterThan(-1);
      expect(data, name).toBeGreaterThan(code);
      expect(pack, name).toBeGreaterThan(data);
    }
  });

  it("stages nothing for macOS and Linux, where the room is not offered", () => {
    for (const name of [
      "dist:mac",
      "dist:linux",
      "dist:release:mac",
      "dist:release:linux",
    ]) {
      expect(scripts[name], name).not.toContain("stage-room-data");
    }
    expect(section("mac")).not.toContain("room-data");
    expect(section("linux")).not.toContain("room-data");
    expect(section("extraResources")).not.toContain("room-data");
  });

  it("copies the staged folder to where the installed app looks for it", () => {
    const staged = basename(ROOM_DATA_STAGE);
    const win = section("win");
    expect(win).toMatch(
      new RegExp(
        `\\n  extraResources:\\n    - from: ${staged}\\n      to: room-data\\n`,
      ),
    );
    const looked = roomDataRootFor({
      installed: true,
      resourcesPath: join("X", "resources"),
      named: undefined,
    });
    expect(looked).toBe(join("X", "resources", "room-data"));
  });
});
