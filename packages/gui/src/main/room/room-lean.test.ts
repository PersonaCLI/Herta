import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRoomData, type RoomDataFile } from "./room-data.js";
import {
  LEAN_FAMILIES,
  leanIndexFamilies,
  makeRoomBuilder,
} from "./room-lean.js";

interface Built {
  readonly path: string;
  readonly bytes: number;
  readonly builtSha256: string;
  readonly tiers: string[];
}

const manifest = JSON.parse(
  readFileSync(
    join(__dirname, "..", "..", "..", "room", "manifest.json"),
    "utf8",
  ),
) as { files: RoomDataFile[]; built: Built[] };

describe("the room's builder", () => {
  it("has a module for every family the engine's index switches on", () => {
    expect(leanIndexFamilies().sort()).toEqual(
      Object.keys(LEAN_FAMILIES).sort(),
    );
  });

  it("has a recipe for every rebuilt file of the manifest, and no other", () => {
    expect(manifest.built.length).toBeGreaterThan(100);
    expect(() =>
      makeRoomBuilder(manifest.built.map((b) => b.path)),
    ).not.toThrow();
  });

  it("refuses a manifest of another version", () => {
    const paths = manifest.built.map((b) => b.path);
    expect(() => makeRoomBuilder(paths.slice(1))).toThrow(/does not list/);
    expect(() => makeRoomBuilder([...paths, "stage2/new.bin"])).toThrow(
      /no recipe/,
    );
  });

  /**
   * The whole path on real data: every form checked, every rebuilt file
   * built and compared with the hash the study measured. The data is not
   * in git, so this runs only where `HERTA_ROOM_DATA` names its folder.
   */
  const dataRoot = process.env.HERTA_ROOM_DATA ?? "";
  it.skipIf(dataRoot === "")(
    "builds every rebuilt file byte for byte from the stored data",
    async () => {
      const data = await createRoomData({
        files: manifest.files,
        built: manifest.built,
        dataRoot,
        pageEngine: "X:/room",
        makeBuilder: makeRoomBuilder(manifest.built.map((b) => b.path)),
      });
      try {
        const state = await data.openForm("live");
        expect(state).toMatchObject({ ok: true });
        const wrong: string[] = [];
        let bytes = 0;
        for (const b of manifest.built) {
          const u = await data.readWhole(b.path);
          bytes += u.byteLength;
          const sha = createHash("sha256").update(u).digest("hex");
          if (u.byteLength !== b.bytes || sha !== b.builtSha256) {
            wrong.push(b.path);
          }
        }
        expect(wrong).toEqual([]);
        expect(bytes).toBeGreaterThan(100_000_000);
      } finally {
        await data.close();
      }
    },
    600_000,
  );
});
