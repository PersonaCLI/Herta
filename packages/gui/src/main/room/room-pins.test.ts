import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOM_ENTRY_URL, ROOM_ORIGIN } from "./room-origin.js";
import {
  isRoomRequester,
  isRoomUrl,
  ROOM_SCENE_FRAME_URL,
  roomFrameNavigationAllowed,
} from "./room-pins.js";

describe("roomFrameNavigationAllowed", () => {
  const top = (url: string) =>
    roomFrameNavigationAllowed({
      url,
      depth: 1,
      parentUrl: "herta-app://app/index.html",
    });
  const inner = (url: string, parentUrl: string | null = ROOM_ENTRY_URL) =>
    roomFrameNavigationAllowed({ url, depth: 2, parentUrl });

  it("lets the interface's frame be at the room's entry page, with any settings", () => {
    expect(top(ROOM_ENTRY_URL)).toBe(true);
    expect(top(`${ROOM_ENTRY_URL}?stage=rest&tod=21:00`)).toBe(true);
    expect(top(`${ROOM_ENTRY_URL}#x`)).toBe(true);
  });

  it.each([
    ["the engine's own page", `${ROOM_ORIGIN}/live/vc_window/host/room.html`],
    ["the scene's frame", ROOM_SCENE_FRAME_URL],
    ["another file of the room", `${ROOM_ORIGIN}/app/door.mjs`],
    ["the interface itself", "herta-app://app/index.html"],
    ["the web", "https://example.com/"],
    ["a file", "file:///C:/Windows/win.ini"],
    ["a data page", "data:text/html,<p>x</p>"],
    ["a script address", "javascript:alert(1)"],
    ["a look-alike host", "herta-room://room.example/app/room.html"],
    ["a look-alike path", `${ROOM_ENTRY_URL}/../x.html`],
    ["a blank page", "about:blank"],
  ])("refuses %s in the interface's frame", (_what, url) => {
    expect(top(url)).toBe(false);
  });

  it("lets the room's page frame the touchable scene, and nothing else", () => {
    expect(inner(ROOM_SCENE_FRAME_URL)).toBe(true);
    expect(inner(`${ROOM_SCENE_FRAME_URL}?n=3`)).toBe(true);
    expect(inner(ROOM_ENTRY_URL)).toBe(false);
    expect(inner("https://example.com/")).toBe(false);
    expect(inner(`${ROOM_ORIGIN}/live/vc_window/host/room.html`)).toBe(false);
  });

  it("refuses the scene's frame anywhere but inside the room's entry page", () => {
    expect(inner(ROOM_SCENE_FRAME_URL, null)).toBe(false);
    expect(inner(ROOM_SCENE_FRAME_URL, "herta-app://app/index.html")).toBe(
      false,
    );
    expect(inner(ROOM_SCENE_FRAME_URL, `${ROOM_ENTRY_URL}?stage=rest`)).toBe(
      true,
    );
  });

  it("refuses every frame deeper than that, and a depth it cannot tell", () => {
    for (const depth of [0, 3, 4, Number.NaN]) {
      expect(
        roomFrameNavigationAllowed({
          url: ROOM_SCENE_FRAME_URL,
          depth,
          parentUrl: ROOM_ENTRY_URL,
        }),
      ).toBe(false);
    }
  });
});

describe("isRoomRequester", () => {
  it("knows the room by any address Electron names it with", () => {
    expect(isRoomUrl(ROOM_ENTRY_URL)).toBe(true);
    expect(isRoomUrl(`${ROOM_ORIGIN}/`)).toBe(true);
    expect(isRoomUrl(ROOM_ORIGIN)).toBe(true);
    expect(isRoomRequester("herta-app://app/", ROOM_ORIGIN)).toBe(true);
    expect(isRoomRequester(undefined, null, `${ROOM_ORIGIN}/live/x.html`)).toBe(
      true,
    );
  });

  it("does not take the interface, or nothing, for the room", () => {
    expect(isRoomRequester("herta-app://app/")).toBe(false);
    expect(isRoomRequester("http://localhost:5173/")).toBe(false);
    expect(isRoomRequester(undefined, null, "")).toBe(false);
    expect(isRoomRequester()).toBe(false);
    expect(isRoomUrl("https://herta-room/")).toBe(false);
  });
});

describe("the room's page has no preload", () => {
  it("no window of the app gives the preload to a frame inside it", () => {
    const mainDir = join(__dirname, "..");
    const sources = (
      readdirSync(mainDir, { recursive: true, encoding: "utf8" }) as string[]
    ).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
    expect(sources.length).toBeGreaterThan(40);
    const found = sources.filter((name) =>
      readFileSync(join(mainDir, name), "utf8").includes(
        "nodeIntegrationInSubFrames",
      ),
    );
    expect(found).toEqual([]);
  });

  it("the room's calls are taken only from the window's own page", () => {
    const glue = readFileSync(join(__dirname, "room-main.ts"), "utf8");
    expect(glue).toContain("event.senderFrame === wc.mainFrame");
  });
});
