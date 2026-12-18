// SB (job L7c), step 8: rest. Own code; no dependency, no Node-only call.
// A thing is at rest when, for 60 frames in a row, no pointer has held it and every rate of it was under 0.001 rad/s
// (the chain: every particle, the 21 beads and the drop, moved under 0.1 mm (room metres) in the frame, and the
// plunger under 0.1 mm). When it comes to rest its rates are set to 0 (velocities; never its places or angles); from
// then on it is not stepped and its state keeps its bits until a hold that moves it wakes it.
// A thing starts at rest (the description's rest pose, every rate 0).
export const SLEEP = { FRAMES: 60, RATE: 0.001, MOVE: 0.0001 };

export function createSleep() {
  return { rest: true, calm: SLEEP.FRAMES };
}
// call once at a frame's end for an awake thing; quiet = every rate (or move) under its threshold this frame, held =
// a pointer held it during the frame. Returns true if it has just come to rest.
export function sleepTick(s, quiet, held) {
  if (s.rest) return false;
  if (held || !quiet) { s.calm = 0; return false; }
  s.calm += 1;
  if (s.calm >= SLEEP.FRAMES) { s.rest = true; return true; }
  return false;
}
export function wake(s) { s.rest = false; s.calm = 0; }
