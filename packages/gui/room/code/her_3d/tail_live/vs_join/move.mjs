// VT (unit VT, 2026-12-18; APP_PAGE_PLAN.md ruling 25; ADR 0090 amendment 2026-12-18 (3), "the move in two stages"): A COPY of VS's
// vs_join/move.mjs (sha256 in vt_stage/copies.json), MOVE_VERSION "vt-move-2" (vt-move-1 with stage 2 lengthened after the owner's look), every change marked VT. What changed:
//   - THE PATH. One parameter t in [0, 1] as before, now in two stages split at SPLIT (0.5). appQuad(t) is no longer eased: t IS the
//     path coordinate, the corners move on straight lines at a speed the clock gives. Stage 1 (0 <= t <= SPLIT), out of the screen: from
//     the window's corners to stage1Quad(win), where the app's window sits when HER DESKTOP COVERS THE WINDOW, square to it (both are
//     rectangles of the window's axes: a scale and a shift only). Stage 2 (SPLIT <= t <= 1), back to the room's camera: from
//     stage1Quad to VS's end quad (the turn and the pull-back). At t = 0 and t = 1 the quad, view, appMatrix and deskMatrix are VS's
//     numbers exactly (t >= 1 takes VS's own expression). stage1Place(win): her desktop's scale c and shift (tx, ty) at the split: c
//     covers the window and the desktop is centred, then shifted (never scaled) so the app's window keeps STAGE1_MARGIN CSS px inside
//     every edge; only if the app's window cannot fit at the covering scale is c made smaller (and the desktop then no longer covers).
//   - CHROME_T is SPLIT / 2: the window's corner, its shadow and the glass (glassK = chromeK) are full by the middle of stage 1's path.
//   - THE CLOCK (exported constants, the owner's to tune): STAGE1_MS, STAGE1_MAX_MS, STAGE2_MS, BACK2_MS, BACK1_MS, STAGE1_KNEE.
//     forwardClock(ms, readyAt) and backClock(ms, from) give t at ms since the move began (pure functions; see THE CLOCK below).
//   - DURATION_MS and moveT are VS's single-path clock, kept as exports unchanged; the page no longer plays by them.
// (VS's header follows.)
// VS (unit VS, 2026-12-17; APP_PAGE_PLAN.md ruling 20, decision 2): A COPY of vq_glass/move.mjs (sha256 0eb69f1736e80fdfcf2a014d5f697e75b0a4bcfc55abcba4105694c2fb2e379f,
// vs_join/copies.json), MOVE_VERSION "vs-move-1". ONE name added: DIM = 0.85, the screen's brightness for day and night (ruling 12), the
// default of the page's dim=. Every other export gives VQ's values; every other byte is VQ's.
// VQ (unit VQ, 2026-12-17; APP_PAGE_PLAN.md rulings 8 and 9, "the glass in the page"): A COPY of vo_small/move.mjs (sha256 in
// vq_glass/copies.json), MOVE_VERSION "vq-move-1", every change marked VQ. Only this is new (the numbers are the orchestrator's):
//   - the level pick is "mean" by default (ruling 9, decision 9): scaleAt, shrink, deskShrink, appShrink, deskLevels and appLevels take
//     mode "mean" when none is given; "min" stays, given by name (the page's lod=min, test only). Called with a pick, every function
//     gives VO's value exactly.
//   - GLASS = { w: 149, h: 85, coats: ["r25", "r50"], coat: "r50", strength: 2 } (ruling 8, decision 1): the glass layer's stored size,
//     its two coats and the default coat and strength (they stand until the owner picks).
//   - glassK(t): the glass's opacity at the move's t; it is chromeK(t) (ruling 8, decision 2): 0 at t = 0, 1 from CHROME_T on.
//   Everything else is VO's byte for byte.
// (VO's header follows.)
// VO (unit VO, 2026-12-16; APP_PAGE_PLAN.md ruling 6, "the monitor's picture drawn small"): A COPY of vn_desk/move.mjs (sha256 in
// vo_small/copies.json), MOVE_VERSION "vo-move-1", every change marked VO. Only this is new (the numbers are the orchestrator's, ruling 6):
//   - LEVELS = 5: a picture is kept at full size (copy 0) and at 1/2, 1/4, 1/8, 1/16 and 1/32 (copies 1 to 5), each made from the one
//     above at half its size; levelSize(w, h, k) is copy k's size in its own pixels, levelMatrix(H, w, h, k) the matrix that lays copy k
//     on the same four corners as the full-size picture under H.
//   - shrink(H, w, h, dpr, mode): how many of the picture's own pixels fall on one device pixel where the picture is drawn smallest. For a
//     picture of w by h under H (its pixels to the window's CSS pixels): at each of its four corners the smaller singular value of the
//     map's 2 x 2 derivative ("min"; "mean" takes the square root of the derivative's determinant, the page's lod=mean, test only), times
//     dpr; shrink is 1 over the smallest of the four. It never sharpens beyond what the most shrunk corner holds.
//   - levelWeights(m): LEVELS + 1 weights for a shrink of m. With k = floor(log2 m): copy k has 1 - (log2 m - k), copy k + 1 the rest;
//     m at or under 1 gives copy 0 alone, m at or over 32 copy 5 alone. A weight under 0.002 is 0 and one over 0.998 is 1.
//   - deskLevels(t, win, dpr, mode) and appLevels(t, win, dpr, pw, ph, mode): the weights for her desktop (DESK, 1920 x 1095) under
//     deskMatrix(t, win), and for the app's picture of pw x ph pixels stretched to the window under appMatrix(t, win); deskShrink and
//     appShrink give the shrink itself.
//   Everything else is VN's byte for byte.
// (VN's header follows.)
// VN (unit VN, 2026-12-16; APP_PAGE_PLAN.md ruling 5, "her desktop on the monitor"): A COPY of vl_move/move.mjs (sha256 07e44ace...,
// vn_desk/copies.json), MOVE_VERSION "vn-move-1", every change marked VN. The monitor shows HER DESKTOP (stage/desk_a.svg, 1920 x 1095
// of its own pixels on the screen's four corners) and the app's picture is a rounded window on it, whatever state the real window is
// in; the move ends on that window. What changed (the numbers are the orchestrator's, ruling 5, as vn_desk/stage/geom.mjs has them):
//   - New: DESK, AREA, RADIUS, deskRect(win): the window's place on her desktop (the app's own shape, fitted whole and centred in AREA).
//   - Changed: appFaceRect(win) is that place in the face's unit square (was: the app fitted whole in the face's own rectangle).
//   - New: DESK_TO_FRAME, deskMatrix(t, win) (her desktop's own pixels to the window); chrome(t, win) (the window's corner in the app
//     picture's own pixels, the shadow's offset and blur in them, and the strength of both, from 0 to 1 over the first 0.3 of t by a
//     smoothstep, full after it).
//   - The header's "43 px covered" is corrected (ruling 4 (c)).
//   Everything else is VL's byte for byte: the pace, fitRoom, homography, MONITOR_QUAD, the hit area (the whole screen is the way back).
// (VL's header follows.)
// VL (own code, unit VL, 2026-12-16; APP_PAGE_PLAN.md decisions 11 and 12, step VL2; ADR 0090 §6 "The entering move").
// THE ENTERING MOVE, as pure geometry: no DOM, no clock, no import, no state. The same file loads in a page and in Node.
//
// UNITS. A FRAME PIXEL is a pixel of the room's fixed view (camera A1, 2048 x 1152; x right, y down; pixel i covers [i, i + 1)),
// as in va_feed/va_map.mjs. A WINDOW PIXEL is a CSS pixel of the window's inner area, origin its top left. A window is { w, h }.
// A quad is four [x, y] corners in this order: top-left, top-right, bottom-right, bottom-left (as seen). A homography is a 3 x 3
// matrix as nine numbers, row-major: [x', y', w'] = H [x, y, 1], the point (x' / w', y' / w').
//
// THE MONITOR. Its screen's picture area in the fixed view (unit VL, vl_move/vl1/corners.json: the screen object's four vertices
// projected through CAMERA_A1.json; the object-index pass of the accepted frame agrees within 0.076 px at every corner). Nothing
// covers it in the fixed view: at exact pixel centres the quad and the screen's mask both hold 42,597 px (VN: ruling 4 (c); VL's "43 px
// covered by the panel" were a fill routine's edge pixels). Its face is 0.596 m by 0.340 m (the object's own edges).
//
// THE MOVE (decision 12). The app's picture, fitted to the window (it is the window), shrinks onto the monitor's face while the view
// widens from the monitor filling the window to the whole room fitted:
//   - On the face the app's picture keeps its own shape: fitted whole and centred in the face's own rectangle (0.596 : 0.340), the
//     screen's dark beside it (ADR 0090 §6: "fitted, not stretched"). appFrameQuad(win) is where it sits, in frame pixels.
//   - appQuad(t, win): the app's picture's corners in the window. At t = 0 they are the window's own corners; at t = 1 they are
//     appFrameQuad under the room fitted whole; between, each corner moves on a straight line, at the eased pace ease(t).
//   - view(t, win): the room's transform (frame pixels to window pixels) is the one homography that takes appFrameQuad onto
//     appQuad(t): so at every t the app's picture sits exactly on the monitor as the room is drawn. At t = 1 it is the room fitted
//     whole (a scale and a shift, centred: fitRoom). At t < 1 the room is drawn in perspective so that the monitor's face is square
//     to the window: that is what "the monitor filling the window" asks of a picture taken at an angle.
//   - t is the share of the move's time, 0 to 1. ease is monotonic, never overshoots, and ease(1 - t) = 1 - ease(t), so the way back
//     (t from 1 down to 0) is the same path backwards. With reduced motion the move is a cut: only t = 0 and t = 1 are drawn.
//
// CSS. cssMatrix3d(H) is the transform of an element whose own pixels are the homography's source plane, with transform-origin 0 0:
//   the room's element is 2048 x 1152 CSS px (one CSS px to a frame pixel) under cssMatrix3d(view(t, win)); the app's picture is
//   win.w x win.h CSS px under cssMatrix3d(appMatrix(t, win)).
//
// THE HIT AREA. hit(x, y, win): the way back is a click on the monitor's screen as the room is drawn (t = 1): inside the monitor's
//   quad under the room fitted whole, or, where that quad does not hold a MIN_HIT x MIN_HIT square centred on it, inside that square
//   as well (the quad grown to at least 48 by 48 CSS px).

export const MOVE_VERSION = "vt-move-2";   // VT: "vt-move-1" with STAGE2_MS 600 -> 1000 and BACK2_MS 500 -> 800 (the owner's look, 2026-12-18: stage 2 too fast); before VT "vs-move-1"   // VS: was "vq-move-1"   // VQ: was "vo-move-1"   // VO: was "vn-move-1"   // VN: was "vl-move-1"
export const FRAME_W = 2048;
export const FRAME_H = 1152;
export const DURATION_MS = 1000;   // decision 12: about 1.0 s (the orchestrator's number, to be tuned with the owner)
export const MIN_HIT = 48;         // CSS px (the plan's VL4)
// VT: the two stages (ADR 0090 amendment 2026-12-18 (3); the numbers are proposals, tuned with the owner)
export const SPLIT = 0.5;            // VT: the path coordinate where stage 1 ends
export const STAGE1_MS = 1400;       // VT: stage 1 when the room's first picture is there in time
export const STAGE1_MAX_MS = 4000;   // VT: stage 1 stretched at most to this while it is not; then it holds at its end
export const STAGE2_MS = 1000;       // VT: (was 600: too fast, the owner's look 2026-12-18) stage 2, begun when stage 1 is at its end and the room's first picture is there
export const BACK2_MS = 800;         // VT: (was 500, lengthened with STAGE2_MS) the way back: stage 2 backwards ...
export const BACK1_MS = 700;         // VT: ... then stage 1 backwards
export const STAGE1_KNEE = 0.5;      // VT: the share of stage 1's own clock after which a stretch slows it (the "last part")
export const STAGE1_MARGIN = 16;     // VT: CSS px the app's window keeps inside the window's edges at the split, where covering would cut it

// vl_move/vl1/corners.json "b".corners_px (method (b)); "a" (the id pass's edges) within 0.076 px
export const MONITOR_QUAD = Object.freeze([
  Object.freeze([1303.7690322240069, 392.7724708805156]),
  Object.freeze([1546.7796633857088, 414.38277255605885]),
  Object.freeze([1538.2709148937597, 600.7849833121644]),
  Object.freeze([1299.727277133015, 558.5375798350581]),
]);
export const FACE_W_M = 0.596;   // the screen object's top and bottom edges (vl1/corners.json dump.room_proof.edge_lengths_m)
export const FACE_H_M = 0.340;   // its left and right edges

// ---- small linear algebra (plain numbers, no allocation tricks)
function solve8(A, b) {   // Gaussian elimination with partial pivoting, 8 x 8
  const n = 8, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) throw new Error("move: degenerate quad");
    if (p !== c) { const tmp = M[p]; M[p] = M[c]; M[c] = tmp; }
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (f !== 0) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

// homography(src, dst): the 3 x 3 matrix (row-major, h33 = 1) that takes each src corner onto its dst corner. Both quads are first
// moved to their centroid and scaled to a mean distance of sqrt 2 (so the 8 x 8 system is well conditioned), solved, and taken back.
function norm(q) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  let d = 0;
  for (const p of q) d += Math.hypot(p[0] - cx, p[1] - cy);
  const s = Math.SQRT2 / (d / 4);
  return { s, cx, cy, q: q.map((p) => [(p[0] - cx) * s, (p[1] - cy) * s]) };
}
function mul(A, B) {
  const C = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return C;
}
export function homography(src, dst) {
  const S = norm(src), D = norm(dst), A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = S.q[i], [u, v] = D.q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve8(A, b);
  const Hn = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const Ts = [S.s, 0, -S.s * S.cx, 0, S.s, -S.s * S.cy, 0, 0, 1];
  const TdInv = [1 / D.s, 0, D.cx, 0, 1 / D.s, D.cy, 0, 0, 1];
  const H = mul(TdInv, mul(Hn, Ts));
  return H.map((v) => v / H[8]);
}

export function apply(H, p) {
  const [x, y] = p, w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}
export function wOf(H, p) { return H[6] * p[0] + H[7] * p[1] + H[8]; }   // > 0 where the point is drawn in front (CSS clips w <= 0)
export const applyQuad = (H, q) => q.map((p) => apply(H, p));

// CSS matrix3d (column-major 4 x 4) for an element whose local plane is the homography's source, transform-origin 0 0
export function cssMatrix3d(H) {
  const m = [H[0], H[3], 0, H[6], H[1], H[4], 0, H[7], 0, 0, 1, 0, H[2], H[5], 0, H[8]];
  return "matrix3d(" + m.map((v) => (Object.is(v, -0) ? 0 : v)).join(",") + ")";
}

// ---- the pace
export function ease(t) {   // cubic in and out: monotonic, no overshoot, ease(1 - t) = 1 - ease(t)
  if (!(t > 0)) return 0;
  if (!(t < 1)) return 1;
  return t < 0.5 ? 4 * t * t * t : 1 - 4 * (1 - t) * (1 - t) * (1 - t);
}
// the move's t at ms since it began; reverse: the way back (from 1 to 0); reduced: a cut (0 until it is done, then the end)
export function moveT(ms, { reverse = false, reduced = false, durationMs = DURATION_MS } = {}) {
  const f = reduced ? (ms > 0 ? 1 : 0) : Math.min(1, Math.max(0, ms / durationMs));
  return reverse ? 1 - f : f;
}

// ---- the room fitted whole, and the app's place on the monitor
export function fitRoom(win) {
  if (!(win && win.w > 0 && win.h > 0)) throw new Error("move: a window is { w, h } with both positive");
  const s = Math.min(win.w / FRAME_W, win.h / FRAME_H);
  return { s, tx: (win.w - FRAME_W * s) / 2, ty: (win.h - FRAME_H * s) / 2 };
}
export function fitMatrix(win) { const f = fitRoom(win); return [f.s, 0, f.tx, 0, f.s, f.ty, 0, 0, 1]; }
const UNIT = [[0, 0], [1, 0], [1, 1], [0, 1]];
export const FACE = homography(UNIT, MONITOR_QUAD);   // the face's own unit square (u right, v down) to frame pixels
// VN: HER DESKTOP and the app's window on it (ruling 5; the orchestrator's numbers, as vn_desk/stage/geom.mjs has them)
export const DESK = Object.freeze({ w: 1920, h: 1095 });                          // VN: her desktop in its own pixels, on the screen's four corners
export const AREA = Object.freeze({ x0: 0.15, x1: 0.76, y0: 0.12, y1: 0.86 });    // VN: where a window may sit (shares of DESK)
export const RADIUS = 28;                                                        // VN: the window's corner, in desktop pixels
export const SHADOW = Object.freeze({ dy: 10, sigma: 22, rgb: Object.freeze([6, 6, 14]), alpha: 0.5 });   // VN: in desktop pixels
export const CHROME_T = SPLIT / 2;                                               // VT: the middle of stage 1 (was 0.3)   // VN: the corner and the shadow are full from this t
// VN: the app's window on her desktop: the app's own shape, fitted whole inside AREA and centred in it (desktop pixels; s = desktop
// pixels per app pixel). The same arithmetic as stage/geom.mjs's deskRect, in the same order.
export function deskRect(win) {
  const ax = AREA.x0 * DESK.w, ay = AREA.y0 * DESK.h, aw = (AREA.x1 - AREA.x0) * DESK.w, ah = (AREA.y1 - AREA.y0) * DESK.h;
  const s = Math.min(aw / win.w, ah / win.h), w = win.w * s, h = win.h * s;
  return { x: ax + (aw - w) / 2, y: ay + (ah - h) / 2, w, h, s };
}
// VN: changed: the app's window's place on her desktop, in the face's unit square (was: the app fitted whole in the face's own
// rectangle, the screen's dark beside it)
export function appFaceRect(win) {
  const r = deskRect(win);
  return { u0: r.x / DESK.w, u1: (r.x + r.w) / DESK.w, v0: r.y / DESK.h, v1: (r.y + r.h) / DESK.h };
}
// VN: her desktop's own pixels to frame pixels (its four corners on the screen's four corners)
export const DESK_TO_FRAME = homography([[0, 0], [DESK.w, 0], [DESK.w, DESK.h], [0, DESK.h]], MONITOR_QUAD);
export function appFrameQuad(win) {
  const r = appFaceRect(win);
  return applyQuad(FACE, [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]]);
}
export const windowQuad = (win) => [[0, 0], [win.w, 0], [win.w, win.h], [0, win.h]];

// ---- the move
// VT: where her desktop sits at the split: c (CSS px per desktop px) and the shift; the desktop covers the window, centred, shifted so
// the app's window keeps STAGE1_MARGIN inside every edge, and scaled down only if the app's window cannot fit at the covering scale
export function stage1Place(win) {
  const r = deskRect(win), m = STAGE1_MARGIN;
  const cover = Math.max(win.w / DESK.w, win.h / DESK.h);
  const c = Math.min(cover, (win.w - 2 * m) / r.w, (win.h - 2 * m) / r.h);
  const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  const tx = clamp((win.w - DESK.w * c) / 2, m - r.x * c, win.w - m - (r.x + r.w) * c);
  const ty = clamp((win.h - DESK.h * c) / 2, m - r.y * c, win.h - m - (r.y + r.h) * c);
  const covers = tx <= 0 && ty <= 0 && tx + DESK.w * c >= win.w && ty + DESK.h * c >= win.h;
  return { c, tx, ty, cover, scaledDown: c < cover, covers, rect: r };
}
// VT: the app's window at the split, in window CSS px (a rectangle of the window's axes)
export function stage1Quad(win) {
  const P = stage1Place(win), r = P.rect, x0 = P.tx + r.x * P.c, y0 = P.ty + r.y * P.c, x1 = P.tx + (r.x + r.w) * P.c, y1 = P.ty + (r.y + r.h) * P.c;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}
const lerpQuad = (a, b, u) => a.map((p, i) => [p[0] + (b[i][0] - p[0]) * u, p[1] + (b[i][1] - p[1]) * u]);   // VT
export function appQuad(t, win) {   // VT: two straight stages; t is the path coordinate (no easing here: the clock eases)
  const a = windowQuad(win), b = applyQuad(fitMatrix(win), appFrameQuad(win));
  if (!(t < 1)) return a.map((p, i) => [p[0] + (b[i][0] - p[0]) * 1, p[1] + (b[i][1] - p[1]) * 1]);   // VT: VS's own numbers at t = 1
  if (!(t > 0)) return a.map((p, i) => [p[0] + (b[i][0] - p[0]) * 0, p[1] + (b[i][1] - p[1]) * 0]);   // VT: VS's own numbers at t = 0
  const s = stage1Quad(win);
  return t <= SPLIT ? lerpQuad(a, s, t / SPLIT) : lerpQuad(s, b, (t - SPLIT) / (1 - SPLIT));
}
export function view(t, win) {
  if (!(t < 1)) return fitMatrix(win);   // the end of the move is the room fitted whole, exactly
  return homography(appFrameQuad(win), appQuad(t, win));
}
export function appMatrix(t, win) { return homography(windowQuad(win), appQuad(t, win)); }   // the app's picture's own pixels to the window
export function monitorQuad(t, win) { return applyQuad(view(t, win), MONITOR_QUAD); }      // the whole face, as drawn
// VN: her desktop's own pixels to the window (an element of DESK.w x DESK.h CSS px at 0,0 under cssMatrix3d, transform-origin 0 0)
export function deskMatrix(t, win) { return mul(view(t, win), DESK_TO_FRAME); }
// VN: the window's chrome at the move's t: its corner (radius) and its shadow (offset dy, blur sigma), in the APP PICTURE's own pixels
// (the app's element is win.w x win.h CSS px under appMatrix), and k, their strength: 0 at t = 0, a smoothstep up to 1 at t = CHROME_T,
// 1 after it (the move's t, not the eased pace). The radius and the shadow's alpha are k times the full values.
export function chromeK(t) {
  if (!(t > 0)) return 0;
  if (!(t < CHROME_T)) return 1;
  const x = t / CHROME_T;
  return x * x * (3 - 2 * x);
}
export function chrome(t, win) {
  const k = chromeK(t), s = deskRect(win).s;   // s: desktop pixels per app pixel
  return { k, radius: (k * RADIUS) / s, fullRadius: RADIUS / s, shadow: { alpha: k * SHADOW.alpha, dy: SHADOW.dy / s, sigma: SHADOW.sigma / s, rgb: SHADOW.rgb.slice() } };
}

// ---- the hit area (the room shown: t = 1)
function inside(q, x, y) {   // a convex quad, either winding; on the edge counts as inside
  let pos = 0, neg = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c > 0) pos++; else if (c < 0) neg++;
  }
  return pos === 0 || neg === 0;
}
export function hitArea(win) {
  const q = monitorQuad(1, win);
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4, r = MIN_HIT / 2;
  const sq = [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]];
  const holds = sq.every((p) => inside(q, p[0], p[1]));
  return { quad: q, square: holds ? null : sq, grown: !holds };
}
export function hit(x, y, win) {
  const A = hitArea(win);
  return inside(A.quad, x, y) || (A.square !== null && x >= A.square[0][0] && x <= A.square[1][0] && y >= A.square[0][1] && y <= A.square[2][1]);
}

// ---- VO: the levels of a picture drawn small (ruling 6)
export const LEVELS = 5;                // VO: copies 1 to 5 at 1/2 .. 1/32; copy 0 is the full-size picture
export const LEVEL_SNAP = 0.002;        // VO: a weight under this is 0, one over 1 - this is 1
// VO: copy k's size in its own pixels: each copy is half the one above, rounded (never under 1 px)
export function levelSize(w, h, k) {
  let a = w, b = h;
  for (let i = 0; i < k; i++) { a = Math.max(1, Math.round(a / 2)); b = Math.max(1, Math.round(b / 2)); }
  return { w: a, h: b };
}
// VO: copy k laid on the same four corners as the full-size picture (w x h) under H: H times copy k's own scale
export function levelMatrix(H, w, h, k) {
  const s = levelSize(w, h, k);
  return mul(H, [w / s.w, 0, 0, 0, h / s.h, 0, 0, 0, 1]);
}
// VO: the map's 2 x 2 derivative at (x, y) of the picture's own pixels, and its singular values
function jacobian(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8], X = (H[0] * x + H[1] * y + H[2]) / w, Y = (H[3] * x + H[4] * y + H[5]) / w;
  return [(H[0] - X * H[6]) / w, (H[1] - X * H[7]) / w, (H[3] - Y * H[6]) / w, (H[4] - Y * H[7]) / w];
}
export function scaleAt(H, x, y, mode = "mean") {   // VO: CSS px per picture px at (x, y): the smaller singular value, or sqrt |det|   // VQ: "mean" by default
  const [a, b, c, d] = jacobian(H, x, y), D = Math.abs(a * d - b * c);
  if (mode === "mean") return Math.sqrt(D);
  const S = a * a + b * b + c * c + d * d, smax = Math.sqrt((S + Math.sqrt(Math.max(0, S * S - 4 * D * D))) / 2);
  return smax > 0 ? D / smax : 0;
}
export function shrink(H, w, h, dpr = 1, mode = "mean") {   // VO: picture pixels per device pixel where the picture is drawn smallest   // VQ: "mean" by default
  let s = Infinity;
  for (const [x, y] of [[0, 0], [w, 0], [w, h], [0, h]]) s = Math.min(s, scaleAt(H, x, y, mode) * dpr);
  return 1 / s;
}
export function levelWeights(m) {   // VO: LEVELS + 1 weights for a shrink of m
  const out = new Array(LEVELS + 1).fill(0);
  if (!(m > 1)) { out[0] = 1; return out; }
  if (!(m < 2 ** LEVELS)) { out[LEVELS] = 1; return out; }
  const l = Math.log2(m), k = Math.floor(l);
  let a = 1 - (l - k), b = l - k;
  if (a < LEVEL_SNAP) { a = 0; b = 1; } else if (a > 1 - LEVEL_SNAP) { a = 1; b = 0; }
  out[k] = a;
  if (k + 1 <= LEVELS) out[k + 1] = b;
  return out;
}
export const deskShrink = (t, win, dpr = 1, mode = "mean") => shrink(deskMatrix(t, win), DESK.w, DESK.h, dpr, mode);   // VO   // VQ: "mean" by default
export const appShrink = (t, win, dpr, pw, ph, mode = "mean") => shrink(mul(appMatrix(t, win), [win.w / pw, 0, 0, 0, win.h / ph, 0, 0, 0, 1]), pw, ph, dpr, mode);   // VO   // VQ: "mean" by default
export const deskLevels = (t, win, dpr = 1, mode = "mean") => levelWeights(deskShrink(t, win, dpr, mode));   // VO   // VQ: "mean" by default
export const appLevels = (t, win, dpr, pw, ph, mode = "mean") => levelWeights(appShrink(t, win, dpr, pw, ph, mode));   // VO   // VQ: "mean" by default
// VO: the app's picture of pw x ph pixels under the move: its own pixels to the window (appMatrix after the stretch to the window)
export const appPictureMatrix = (t, win, pw, ph) => mul(appMatrix(t, win), [win.w / pw, 0, 0, 0, win.h / ph, 0, 0, 0, 1]);

// ---- VQ: the glass (ruling 8, decisions 1 and 2)
export const GLASS = Object.freeze({ w: 149, h: 85, coats: Object.freeze(["r25", "r50"]), coat: "r50", strength: 2 });   // VQ: the layer's stored size, the coats, the default coat and strength
export const glassK = (t) => chromeK(t);   // VQ: 0 at t = 0, 1 from CHROME_T on: the glass comes in as the view leaves the screen
export const DIM = 0.85;   // VS: the screen's brightness, day and night (the owner, 2026-12-17: "0.85"; ruling 12): the default of the page's dim=

// ---- VT: THE CLOCK (ADR 0090 amendment 2026-12-18 (3)). ms: since the move began (its first frame is ms 0). readyAt: the ms at which the
// room's first picture was known to be there (0 if it was there before the move began; null while it is not). A readyAt later than ms is
// read as null: a frame's t depends only on what was known by its own time, so the page and a check get the same numbers.
// Stage 1 runs on a clock s in [0, 1] of its own, and its path coordinate is t = SPLIT * ease(s) (from rest, to rest at the split).
//   - Ready by the knee (ms <= STAGE1_KNEE * STAGE1_MS): s = ms / STAGE1_MS, so stage 1 takes exactly STAGE1_MS.
//   - Not ready past the knee (the stretch): with x = (ms - knee) / (STAGE1_MAX_MS - knee),
//       s = KNEE + (1 - KNEE) * (1 - (1 - x)^P),   P = (STAGE1_MAX_MS - KNEE * STAGE1_MS) / ((1 - KNEE) * STAGE1_MS)
//     Its rate at the knee is 1 / STAGE1_MS (the speed goes on without a step), it falls to 0 at STAGE1_MAX_MS where s = 1: monotonic,
//     at the split no later than STAGE1_MAX_MS, and held there until the room's first picture comes.
//   - Ready at a, past the knee and before STAGE1_MAX_MS: s goes from (s(a), its rate r(a)) to (1, rate 1 / STAGE1_MS) over
//     D = (1 - s(a)) * STAGE1_MS by a cubic Hermite. r(a) <= 1 / STAGE1_MS, so it is monotonic (Fritsch and Carlson: both slope ratios
//     at most 1), and a + D <= STAGE1_MAX_MS since (1 - x)^(P - 1) <= P.
// Stage 2 begins at the later of stage 1's end and readyAt, and takes STAGE2_MS: t = SPLIT + (1 - SPLIT) * ease(u).
// The way back (backClock): stage 2 backwards over BACK2_MS, then stage 1 backwards over BACK1_MS, each eased from rest to rest, each
// scaled by the share of its stage there is to go when the move begins at `from` (1 after an entry). No waiting.
export const STAGE1_POWER = (STAGE1_MAX_MS - STAGE1_KNEE * STAGE1_MS) / ((1 - STAGE1_KNEE) * STAGE1_MS);   // VT: P above
const knownReady = (readyAt, ms) => (readyAt !== null && readyAt !== undefined && Number.isFinite(readyAt) && readyAt <= ms ? Math.max(0, readyAt) : null);   // VT
function stretchS(ms) {   // VT: s and its rate (per ms) while the room is not ready, for ms at or past the knee
  const k = STAGE1_KNEE * STAGE1_MS, x = Math.min(1, Math.max(0, (ms - k) / (STAGE1_MAX_MS - k)));
  if (x >= 1) return { s: 1, rate: 0 };
  return { s: STAGE1_KNEE + (1 - STAGE1_KNEE) * (1 - Math.pow(1 - x, STAGE1_POWER)), rate: Math.pow(1 - x, STAGE1_POWER - 1) / STAGE1_MS };
}
// VT: stage 1's own clock: { s, endMs (when s reaches 1, once that is known), held (at the end with no room) }
export function stage1Clock(ms, readyAt) {
  const T1 = STAGE1_MS, k = STAGE1_KNEE * T1, ra = knownReady(readyAt, ms);
  if (ms <= k || (ra !== null && ra <= k)) return { s: Math.min(1, Math.max(0, ms / T1)), endMs: ra !== null ? T1 : null, held: false };
  if (ra === null || ra >= STAGE1_MAX_MS) {
    const z = stretchS(ms);
    return { s: z.s, endMs: ms >= STAGE1_MAX_MS ? STAGE1_MAX_MS : null, held: ra === null && ms >= STAGE1_MAX_MS };
  }
  const A = stretchS(ra), D = (1 - A.s) * T1, end = ra + D;
  if (!(ms < end)) return { s: 1, endMs: end, held: false };
  const u = (ms - ra) / D, u2 = u * u, u3 = u2 * u;
  const s = (2 * u3 - 3 * u2 + 1) * A.s + (u3 - 2 * u2 + u) * D * A.rate + (-2 * u3 + 3 * u2) + (u3 - u2) * D * (1 / T1);
  return { s: Math.min(1, s), endMs: end, held: false };
}
// VT: the way in: { t, stage (1 or 2), held, s1EndMs, s2StartMs, done }
export function forwardClock(ms, readyAt) {
  const ra = knownReady(readyAt, ms), c1 = stage1Clock(ms, readyAt);
  if (ra === null || c1.endMs === null || ms < c1.endMs) return { t: c1.s >= 1 ? SPLIT : SPLIT * ease(c1.s), stage: 1, held: c1.held, s1EndMs: c1.endMs, s2StartMs: null, done: false };
  const s2 = Math.max(c1.endMs, ra), u = (ms - s2) / STAGE2_MS;
  if (!(u < 1)) return { t: 1, stage: 2, held: false, s1EndMs: c1.endMs, s2StartMs: s2, done: true };
  return { t: SPLIT + (1 - SPLIT) * ease(u), stage: 2, held: false, s1EndMs: c1.endMs, s2StartMs: s2, done: false };
}
// VT: the way back from `from`: { t, stage, d2, d1 (the two stages' ms), done }
export function backClock(ms, from = 1) {
  const f = Math.min(1, Math.max(0, from));
  const d2 = f > SPLIT ? (BACK2_MS * (f - SPLIT)) / (1 - SPLIT) : 0, a1 = Math.min(f, SPLIT), d1 = (BACK1_MS * a1) / SPLIT;
  if (ms < d2) return { t: SPLIT + (f - SPLIT) * (1 - ease(ms / d2)), stage: 2, d2, d1, done: false };
  const m1 = ms - d2;
  if (m1 < d1) return { t: a1 * (1 - ease(m1 / d1)), stage: 1, d2, d1, done: false };
  return { t: 0, stage: 1, d2, d1, done: true };
}
