import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const handled = vi.hoisted(() => ({
  calls: [] as { scheme: string; handler: (r: Request) => Promise<Response> }[],
}));
vi.mock("electron", () => ({
  protocol: {
    handle: (scheme: string, handler: (r: Request) => Promise<Response>) => {
      handled.calls.push({ scheme, handler });
    },
  },
}));

import {
  installRoomScheme,
  loadRoomManifest,
  loadRoomNeeds,
  roomDataPresent,
  roomDataRootFor,
} from "./room-install.js";
import { ROOM_ENTRY_URL } from "./room-protocol.js";

const REAL = join(__dirname, "..", "..", "..", "room");
let empty = "";
let broken = "";

beforeAll(async () => {
  empty = await mkdtemp(join(tmpdir(), "herta-room-none-"));
  broken = await mkdtemp(join(tmpdir(), "herta-room-broken-"));
  await writeFile(join(broken, "manifest.json"), "{ not json", "utf8");
});
afterAll(async () => {
  await rm(empty, { recursive: true, force: true });
  await rm(broken, { recursive: true, force: true });
});
beforeEach(() => {
  handled.calls.length = 0;
});

describe("loadRoomManifest", () => {
  it("reads the repository's manifest", async () => {
    const m = await loadRoomManifest(REAL);
    expect(m?.files.length).toBeGreaterThan(400);
    expect(m?.built.length).toBeGreaterThan(100);
  });

  it("is null for a build without a room, and for a manifest that is not one", async () => {
    expect(await loadRoomManifest(empty)).toBeNull();
    expect(await loadRoomManifest(broken)).toBeNull();
    await writeFile(join(broken, "manifest.json"), '{"files":1}', "utf8");
    expect(await loadRoomManifest(broken)).toBeNull();
  });
});

describe("installRoomScheme", () => {
  it("registers one handler that serves the entry page under the room's policy", async () => {
    const m = await installRoomScheme({
      roomDir: REAL,
      appOrigins: ["herta-app://app"],
    });
    expect(m).not.toBeNull();
    expect(handled.calls.map((c) => c.scheme)).toEqual(["herta-room"]);
    const answer = await handled.calls[0]?.handler(new Request(ROOM_ENTRY_URL));
    expect(answer?.status).toBe(200);
    expect(answer?.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'self' herta-app://app",
    );
  });

  it("registers nothing, and does not throw, where there is no room", async () => {
    expect(
      await installRoomScheme({ roomDir: empty, appOrigins: [] }),
    ).toBeNull();
    expect(handled.calls).toEqual([]);
  });
});

describe("the room's needs and its data folder", () => {
  it("reads the form rule's needs from the engine's limits file", async () => {
    const needs = await loadRoomNeeds(REAL);
    expect(needs?.rest).toEqual({ features: [], limits: {} });
    expect(needs?.live.features).toContain("float32-filterable");
    expect(needs?.live.limits.maxStorageBuffersPerShaderStage).toBe(16);
  });

  it("has no needs where the file is missing", async () => {
    expect(await loadRoomNeeds(empty)).toBeNull();
  });

  it("finds the data folder only when it is a folder", async () => {
    expect(await roomDataPresent(REAL)).toBe(true);
    expect(await roomDataPresent(join(REAL, "manifest.json"))).toBe(false);
    expect(await roomDataPresent(join(empty, "nothing-here"))).toBe(false);
  });

  it("an installed app reads its data beside the archive and nowhere else", () => {
    const resourcesPath = join("C:", "app", "resources");
    const beside = join(resourcesPath, "room-data");
    expect(
      roomDataRootFor({ installed: true, resourcesPath, named: "D:/else" }),
    ).toBe(beside);
    expect(
      roomDataRootFor({ installed: true, resourcesPath, named: undefined }),
    ).toBe(beside);
  });

  it("a run from the source tree may name its data folder", () => {
    const resourcesPath = join("C:", "app", "resources");
    expect(
      roomDataRootFor({ installed: false, resourcesPath, named: "D:/data" }),
    ).toBe("D:/data");
    expect(
      roomDataRootFor({ installed: false, resourcesPath, named: "" }),
    ).toBe(join(resourcesPath, "room-data"));
    expect(
      roomDataRootFor({ installed: false, resourcesPath, named: undefined }),
    ).toBe(join(resourcesPath, "room-data"));
  });
});
