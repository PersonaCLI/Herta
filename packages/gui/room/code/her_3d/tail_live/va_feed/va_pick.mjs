// JOB L7b2, unit VA, step 3 (own code): THE PICK, HAND_WINDOW_PLAN.md decision 4, as a pure function. No import, no clock, no
// random source, no Node-only call.
//
// A pointer-down takes ONE thing and keeps it until the pointer goes up (va_feed.mjs keeps it; this file only decides):
//   1. a prop's moving part, if the props' own pick finds one there (sb_motion/sb_props.mjs pick(x, y): radius 8 frame px,
//      the props at their state of the moment; handed in as `prop`, its result, or null);
//   2. else a grip point of the stocking within 6 frame px of the pointer, among the points SEEN from A1 at the leg's pose
//      (zf_pose's `seen` flag, LEGWEAR_PLAN.md ruling 71; handed in as `grips`, their pixels as zd_knit/zd_pointer.mjs
//      gripPixels gives them), with the pointer inside the stocking's box [1174, 816, 1348, 996) (zc_page's ZC_BOX), only
//      if the leg is still and the fabric asleep;
//   3. else the hair's finger (the finger itself exists only near the hair: ua_finger/ua_pointer.mjs's rule, part 4).
// The stocking's pick IS zd_knit/zd_pointer.mjs's `pick` (its PICK_PX = 6): `gripPick` below mirrors it line for line (the
// nearest pixel, within maxPx, strictly nearer replaces, ties keep the first in the list; no occlusion test here: the list
// holds the seen points only). va_feed/tools/va6.mjs holds the mirror to the original on every pixel of the frame.
// Pixels are frame pixels of A1 (2048 x 1152, origin top left, centres at i + 0.5).
export const PICK_PX = 6;
export const STOCKING_BOX = [1174, 816, 1348, 996];   // [x0, y0, x1, y1), zc_page/zc_test.mjs ZC_BOX

// zd_knit/zd_pointer.mjs pick(x, y, pixels, test = null, maxPx = POINTER.PICK_PX), mirrored line for line
export function gripPick(x, y, pixels, test = null, maxPx = PICK_PX) {
  let best = null, bd = Infinity;
  for (const g of pixels) {
    const d = Math.hypot(g.x - x, g.y - y);
    if (d <= maxPx && d < bd && (!test || test(x, y, g.node))) { bd = d; best = g; }
  }
  return best;
}

export function inBox(b, x, y) {
  return x >= b[0] && x < b[2] && y >= b[1] && y < b[3];
}

// pickThing(x, y, { prop, grips, fabricAwake, legStill }) -> { thing: "props" | "stocking" | "hair", prop?, grip? }
//   prop: the props' pick at (x, y) ({ thing, part, ... } or null); grips: the seen grip points' pixels at the leg's pose
//   ([{ node, x, y, z }]) or null when the pull's data are not made yet (then the stocking cannot be taken); fabricAwake,
//   legStill: booleans.
export function pickThing(x, y, w) {
  if (w.prop) return { thing: "props", prop: { thing: w.prop.thing, part: w.prop.part } };
  if (w.grips && w.grips.pick) {   // VY: the net of her whole stocking (vy_net/net.mjs) knows which point of the cloth a pixel shows; it can be taken again while it goes home
    const g = w.legStill && !(w.hairOver && w.hairOver(x, y)) ? w.grips.pick(x, y) : null;
    if (g) return { thing: "stocking", grip: g };
  } else if (w.legStill && !w.fabricAwake && w.grips && inBox(STOCKING_BOX, x, y)) {
    const g = gripPick(x, y, w.grips);
    if (g) return { thing: "stocking", grip: { node: g.node, x: g.x, y: g.y } };
  }
  return { thing: "hair" };
}
