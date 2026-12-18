import { ROOM_ENTRY_URL, ROOM_ORIGIN, ROOM_SCHEME } from "./room-origin.js";

/**
 * The frame's pins (ADR 0090, amendment 2026-12-14): what main refuses of
 * the room's frame whatever its page does. The room draws; it goes nowhere,
 * asks for nothing and opens nothing.
 *
 * Pure, so the rules are tested without Electron; `index.ts` wires them to
 * `will-frame-navigate` and the session's permission handlers.
 */

/** The touchable scene's own frame, made by the room's page per build. */
export const ROOM_SCENE_FRAME_URL = `${ROOM_ORIGIN}/live/vc_window/host/room_live.html`;

const withoutQuery = (url: string): string => url.split(/[?#]/, 1)[0] ?? "";

/** True for any address on the room's scheme, whatever its host. */
export function isRoomUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.startsWith(`${ROOM_SCHEME}:`);
}

export interface RoomFrameNavigation {
  /** Where the frame wants to go. */
  readonly url: string;
  /** 1 for a frame of the interface's page, 2 for a frame inside that. */
  readonly depth: number;
  /** The address of the frame's parent, when it has one. */
  readonly parentUrl: string | null;
}

/**
 * May a frame inside the app's window go to `url`? (The window's own page
 * is `will-navigate`'s, not this rule's.)
 *
 * - The interface frames one thing: the room's entry page.
 * - The room's page frames one thing: the touchable scene, on its own
 *   origin.
 * - Nothing is framed any deeper, and nothing else is ever navigated to.
 */
export function roomFrameNavigationAllowed(nav: RoomFrameNavigation): boolean {
  const target = withoutQuery(nav.url);
  if (nav.depth === 1) return target === ROOM_ENTRY_URL;
  if (nav.depth === 2) {
    return (
      target === ROOM_SCENE_FRAME_URL &&
      nav.parentUrl !== null &&
      withoutQuery(nav.parentUrl) === ROOM_ENTRY_URL
    );
  }
  return false;
}

/**
 * True when a permission is asked for by the room. The app's session grants
 * its own page one permission (`renderer-permissions.ts`); the room gets
 * none, the clipboard's write included. Any of the addresses Electron names
 * for the requester settles it.
 */
export function isRoomRequester(
  ...requesters: readonly (string | null | undefined)[]
): boolean {
  return requesters.some(isRoomUrl);
}
