import { describe, expect, it } from "vitest";
import { ROOM_FRAME_ORIGIN, ROOM_FRAME_URL } from "../../shared/room.js";
import { ROOM_ENTRY_URL, ROOM_ORIGIN } from "./room-origin.js";

describe("the room's address, as the interface knows it", () => {
  it("is main's own address: the renderer imports nothing of main", () => {
    expect(ROOM_FRAME_ORIGIN).toBe(ROOM_ORIGIN);
    expect(ROOM_FRAME_URL).toBe(ROOM_ENTRY_URL);
  });
});
