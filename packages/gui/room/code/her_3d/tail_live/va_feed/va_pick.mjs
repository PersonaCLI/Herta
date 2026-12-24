// JOB L7b2, unit VA, step 3 (own code): THE PICK, HAND_WINDOW_PLAN.md decision 4, as a pure function. No import, no clock, no
// random source, no Node-only call.
//
// A pointer-down takes ONE thing and keeps it until the pointer goes up (va_feed.mjs keeps it; this file only decides):
//   1. a prop's moving part, if the props' own pick finds one there (sb_motion/sb_props.mjs pick(x, y): radius 8 frame px,
//      the props at their state of the moment; handed in as `prop`, its result, or null);
//   2. else her stocking, if the pixel, or one within 4 of it, shows a point that can be taken (vy_net/net.mjs, grips.pick), the leg is still and
//      no hair that has left its place hangs over it there; also while the cloth still goes home from the pull before;
//   3. else the hair's finger (the finger itself exists only near the hair: ua_finger/ua_pointer.mjs's rule, part 4).
// The pull of 0.2.0 looked for the nearest of a list of points on her shin instead; it went with unit VZ (vy_net/code has it).
// Pixels are frame pixels of A1 (2048 x 1152, origin top left, centres at i + 0.5).
//
// pickThing(x, y, { prop, grips, hairOver, legStill }) -> { thing: "props" | "stocking" | "hair", prop?, grip? }
//   prop: the props' pick at (x, y) ({ thing, part, ... } or null); grips: { pick(x, y): the point of the cloth at a pixel, or
//   null }, or null while the stocking is not made; hairOver(x, y): does hair hang there?; legStill: boolean.
export function pickThing(x, y, w) {
  if (w.prop) return { thing: "props", prop: { thing: w.prop.thing, part: w.prop.part } };
  const grip = w.grips && w.legStill && !(w.hairOver && w.hairOver(x, y)) ? w.grips.pick(x, y) : null;
  return grip ? { thing: "stocking", grip } : { thing: "hair" };
}
