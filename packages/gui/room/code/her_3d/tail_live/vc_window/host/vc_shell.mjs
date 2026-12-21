// JOB L7b2, unit VC, step 2 (own code): THE PAGE'S SHELL. ONE function, shellEvent(state, ev, clk), turns a pointer's event or a key
// (a DOM event, or a plain object of the same shape) into the events of VA's feed (va_feed/va_feed.mjs: {ms, type, x, y, key}). No
// clock, no random source, no DOM call and no Node-only call: the window's host page calls it with the event and the page's clock, and
// Node's tests (tools/vc_shell_test.mjs) call it with plain objects.
//
// UNITS. A CLIENT PIXEL is a CSS pixel of the window's inner area (a PointerEvent's clientX / clientY). A FRAME PIXEL is a pixel of the
// frame at camera A1, 2048 x 1152, origin top left, centres at i + 0.5. The picture is fitted whole and centred (va_feed/va_map.mjs,
// imported where it is: fitRect, clientToFrame); a client pixel goes back to a frame pixel by that map. TIMES are milliseconds of the
// page's clock (performance.now() less the page's clock0, the clock of the frame times).
//
// THE STATE (made by createShellState; nothing in it grows by frame or by event): the fitted rectangle R, whether the primary pointer is
// down and its id, whether the pointer was last seen inside the picture, the last ms given (events go to the feed in ms order).
//
// shellEvent(state, ev, clk) -> [VA events]          clk = { nowMs, lastTickMs }: the page's clock now and the last drawn frame's ms
//   ev.type "resize"        {innerW, innerH}: R is fitted again; no event.
//   ev.type "pointerdown"   the primary (left) button only, not while one is down: inside the picture a `down` at its frame pixel;
//                           outside nothing is sent.
//   ev.type "pointermove"   each of its coalesced events (ev.coalesced, or ev.getCoalescedEvents(), or the event itself), in order:
//                           inside, a `move` at its frame pixel (a hover when no button is down: the feed notes where it is);
//                           outside, once, a `leave` (the feed lets go as at an up) when the last place seen was inside.
//   ev.type "pointerup"     while down (the same pointer): an `up` at its frame pixel if inside, else an `up` with no place (the stroke
//                           ends where the pointer last was).
//   ev.type "pointercancel" while down: a `cancel`.
//   ev.type "pointerleave"  when the last place seen was inside: a `leave` (the window lost the pointer).
//   ev.type "keydown"       not a repeat: L (or l), ], [, 0, S (s), D (d), H (h) -> a `key` with that key (upper case); any other key
//                           is not sent. A key's place is none.
// Times: an event's ms is its own timeStamp (ev.timeStamp, the page's performance clock) less clk.clock0, but never later than nowMs,
// never before the last ms given, and always after the last drawn frame's ms by at least 0.001 ms (so the feed takes it at the next
// frame, as it would have if it had come a moment later; a coalesced event that happened before the last frame was drawn is given at
// that frame's end). With no clock yet (the page has not drawn frame 0) nothing is sent.
import { fitRect, clientToFrame } from "../../va_feed/va_map.mjs";   // relative: /live/va_feed/ in the page, tail_live/va_feed/ in Node

export const SHELL_VERSION = "vc-shell-1";
const KEYMAP = { l: "L", L: "L", "]": "]", "[": "[", "0": "0", s: "S", S: "S", d: "D", D: "D", h: "H", H: "H" };
const EPS_MS = 0.001;

export function createShellState(innerW, innerH) {
  return { R: fitRect(innerW, innerH), down: false, pid: null, inside: false, lastMs: -Infinity, origin: undefined };   // VU: origin, the clock0 the kept times are of
}

export function shellEvent(state, ev, clk) {
  const out = [];
  if (!ev || !ev.type) return out;
  if (ev.type === "resize") { state.R = fitRect(ev.innerW, ev.innerH); return out; }
  if (!clk || clk.clock0 === null || clk.clock0 === undefined || !(clk.lastTickMs > -Infinity)) return out;   // the page has no clock yet
  // VU (2026-12-20): THE PAGE'S CLOCK CHANGES when the rest view hands over to the scene, when the scene is let go, and when it is
  // built again (clk.clock0 is another number). The times of one clock mean nothing on the next: the last ms given starts over, and
  // a press or a place kept from the old clock is forgotten (the scene that would take its `up` is gone). Before this a move over the
  // rest view left lastMs minutes ahead of the new scene's clock; every later event was given that late time, and the feed took a
  // drag only when its own clock got there (after a scene let go, five minutes or more).
  if (state.origin !== clk.clock0) { state.origin = clk.clock0; state.lastMs = -Infinity; state.down = false; state.pid = null; state.inside = false; }
  const msOf = (e) => {
    let ms = e && typeof e.timeStamp === "number" ? e.timeStamp - clk.clock0 : clk.nowMs;
    if (ms > clk.nowMs) ms = clk.nowMs;
    const lo = Math.max(state.lastMs, clk.lastTickMs + EPS_MS);
    if (ms < lo) ms = lo;
    state.lastMs = ms;
    return ms;
  };
  const at = (e) => clientToFrame(state.R, e.clientX, e.clientY);
  if (ev.type === "keydown") {
    if (ev.repeat) return out;
    const k = KEYMAP[ev.key];
    if (k === undefined) return out;
    out.push({ ms: msOf(ev), type: "key", key: k });
    return out;
  }
  if (ev.type === "pointerdown") {
    if (state.down || (ev.button !== undefined && ev.button !== 0)) return out;
    const f = at(ev);
    state.inside = f.inside;
    if (!f.inside) return out;
    state.down = true; state.pid = ev.pointerId === undefined ? null : ev.pointerId;
    out.push({ ms: msOf(ev), type: "down", x: f.x, y: f.y });
    return out;
  }
  const same = state.pid === null || ev.pointerId === undefined || ev.pointerId === state.pid;
  if (ev.type === "pointermove") {
    if (state.down && !same) return out;
    const list = Array.isArray(ev.coalesced) ? ev.coalesced : typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : null;
    const items = list && list.length ? list : [ev];
    for (const e of items) {
      const f = at(e);
      if (f.inside) { out.push({ ms: msOf(e), type: "move", x: f.x, y: f.y }); state.inside = true; }
      else if (state.inside) { out.push({ ms: msOf(e), type: "leave" }); state.inside = false; state.down = false; state.pid = null; }
    }
    return out;
  }
  if (ev.type === "pointerup") {
    if (!state.down || !same) return out;
    const f = at(ev);
    state.down = false; state.pid = null; state.inside = f.inside;
    out.push(f.inside ? { ms: msOf(ev), type: "up", x: f.x, y: f.y } : { ms: msOf(ev), type: "up" });
    return out;
  }
  if (ev.type === "pointercancel") {
    if (!state.down || !same) return out;
    state.down = false; state.pid = null;
    out.push({ ms: msOf(ev), type: "cancel" });
    return out;
  }
  if (ev.type === "pointerleave") {
    if (!state.inside) return out;
    state.inside = false; state.down = false; state.pid = null;
    out.push({ ms: msOf(ev), type: "leave" });
    return out;
  }
  return out;
}
