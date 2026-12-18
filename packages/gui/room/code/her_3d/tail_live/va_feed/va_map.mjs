// JOB L7b2, unit VA, step 1 (own code): THE MAP. A window's inner size to the picture's place in it, and a pointer's client
// position to frame pixels and back. No import, no clock, no random source, no Node-only call: the same file loads in a page,
// in a page's worker and in Node.
//
// UNITS. A FRAME PIXEL is a pixel of the frame at camera A1: 2048 x 1152, origin top left, x to the right, y down, pixel
// centres at i + 0.5 (a position, not an index). A CLIENT PIXEL is a CSS pixel of the window's inner area (the units of a
// PointerEvent's clientX / clientY), origin the inner area's top left.
//
// THE PICTURE IS FITTED WHOLE AND CENTRED: s = min(innerW / 2048, innerH / 1152) client pixels to a frame pixel; the picture
// covers [left, left + 2048 s) x [top, top + 1152 s) with left = (innerW - 2048 s) / 2, top = (innerH - 1152 s) / 2 (one pair
// of bars, left and right or above and below, or none).
//   fitRect(innerW, innerH)            -> { s, left, top, w, h, innerW, innerH }
//   clientToFrame(R, cx, cy)           -> { x, y, inside }   x = (cx - left) / s, y = (cy - top) / s; inside when
//                                                           0 <= x < 2048 and 0 <= y < 1152 (a position outside is outside)
//   frameToClient(R, x, y)             -> { cx, cy }         cx = left + x s, cy = top + y s
// A position outside the picture is never clamped onto it: the page's shell turns a pointer that is outside into a `leave`
// event (va_feed.mjs), and a pointer-down outside the picture is not sent.
export const FRAME_W = 2048;
export const FRAME_H = 1152;

export function fitRect(innerW, innerH) {
  if (!(innerW > 0) || !(innerH > 0)) throw new Error("va_map: the window's inner size must be positive");
  const sx = innerW / FRAME_W, sy = innerH / FRAME_H;
  const s = sx < sy ? sx : sy;
  const w = FRAME_W * s, h = FRAME_H * s;
  return { s, left: (innerW - w) / 2, top: (innerH - h) / 2, w, h, innerW, innerH };
}

export function insideFrame(x, y) {
  return x >= 0 && x < FRAME_W && y >= 0 && y < FRAME_H;
}

export function clientToFrame(R, cx, cy) {
  const x = (cx - R.left) / R.s, y = (cy - R.top) / R.s;
  return { x, y, inside: insideFrame(x, y) };
}

export function frameToClient(R, x, y) {
  return { cx: R.left + x * R.s, cy: R.top + y * R.s };
}
