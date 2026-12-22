// VT (unit VT, 2026-12-18; APP_PAGE_PLAN.md ruling 25): A COPY of VS's vs_join/screen.mjs (sha256 in vt_stage/copies.json); changes marked VT:
// play(reverse, opts) runs the move in two stages through runMove (exported, module level: the clock is handed in, so Node can drive it),
// by move.mjs's forwardClock / backClock; the way in learns when the room's first picture is there (opts.isReady, opts.readyP), says once
// when stage 1 holds at its end (opts.onHeld), and stopMove(why) ends a move where it is. A move's END takes the next animation frame
// OR the 250 ms backstop, whichever comes first (VS ended it on an animation frame only: in a covered window it never ended). In still
// mode the way in is a cut that waits for the room's first picture; the way back is a cut at once.
// VS (own code, unit VS, 2026-12-17; APP_PAGE_PLAN.md ruling 20, decisions 1 to 9): THE SCREEN'S LAYERS ON THE ROOM'S PAGE. Made from VQ's study page
// vq_glass/glass_page.mjs (sha256 in vs_join/copies.json), which carries VO's and VN's work: what is taken is its layers, in its order, with
// its formulas; its rest view, its runner, its test sequences and its captures are NOT taken (the room's page has its own; what a check needs
// lives in vs_join/screen_test.mjs, loaded with test=1 only). Every line is VS's; where a line is VQ's, VO's or VN's in substance it says so.
//
// LAYERS, from the bottom (decision 1; VQ's order), every one a child of body, created here (screen=0, TEST ONLY, makes none of them):
//   the room's picture (not made here: the rest view's canvas, the scene's frame or the picture-only form's canvas; placed by view(t),
//   decision 4, through opts.placeRoom), #desk (her desktop: the code root's vn_desk/desk_a.svg inline, only its clock's text set; VN) and
//   its five smaller copies (canvases after it; VO), #shadow (the window's shadow; VN), #app (the app's picture at full size, a canvas the
//   size of the picture, stretched to the window, in a box with the window's corner; VN) and its five copies (VO), #dim (a black layer on her
//   desktop's four corners at opacity 1 - dim; VO; dim = M.DIM = 0.85 by default, ruling 12), #glass (VQ's picture; see THE GLASS'S EDGE),
//   #glow (VL's; on only while 'breathe' is on). No filter, mask, clip, blend mode, group opacity or rounded overflow sits on an ancestor of
//   a copy or of the glass (VO's trap): every layer is a child of body; #glow keeps VQ's own blend mode on itself (it is no copy's ancestor).
// THE MOVE (decisions 4 and 5): setT(t) places every layer by vs-move-1 (VQ's module and DIM) and the room's picture by view(t); at t = 1 the
// room's picture has NO transform (VR's page's placement exactly). play(reverse) runs the move on the page's clock (requestAnimationFrame,
// with a 250 ms backstop for a hidden window), by M.moveT and M.DURATION_MS; in still mode it is a cut (one frame).
// THE GLASS'S EDGE (decision 7; ruling 10, mend 1): VQ's 149 x 85 picture is built exactly as VQ builds it (the same canvas, the same bytes),
// and is drawn by a window-sized WebGL2 canvas (#glass): each device pixel samples the picture at deskMatrix(t)^-1 of its centre with the
// texture's own bilinear filter (what the compositor does for VQ's transformed canvas), times a coverage that is the pixel's signed distance
// to the screen's four edges plus 0.5, clamped to [0, 1]: about one device pixel soft at every t, nothing beyond half a pixel outside the
// outline. The layer's opacity is glassK(t), on the canvas's own element as VQ's. Without WebGL2 (or after its context is lost) the layer is
// VQ's own transformed canvas (its edge unmended), and glassMode says so.
// THE VIEW TABLE (decision 8; ruling 10, mend 2): the glass keeps a COPY of the part of the table its lookups can reach (K nodes a side, K
// from the largest light the stored pictures and the day's weights can give, plus one node) and no reference to the whole table; its
// lookup is VQ's float64 tetrahedral one with the part's own stride, so the colours are the same bytes. The whole table comes from the
// rest view's own read (opts.lutBytes, handed over and dropped by the host) or, with no rest view, is read here once and dropped.
// WHEN: her desktop's clock text and the glass's weights are compared once a second (VO / VQ); in still mode only on the minute, with no
// one-second timer (decision 9).
import * as M from "./move.mjs";
import { rowAt, lampDefault, weights15 } from "../wa_weights/wa_tod.mjs";

export const SCREEN_VERSION = "vs-screen-1";
export const HIT_MIN = 44;        // decision 6: the hit area's box is at least this many CSS px on each axis (the orchestrator's number)
export const GLOW_ON = 0.6;       // the glow's strength while 'breathe' is on (VL's shown strength, ruling 4 (e))
export const LEVEL_TIMER_MS = 1000;

// ---- the hit area (decision 6): the screen's outline at t = 1, scaled about its centre, each axis by itself, to a box of at least HIT_MIN
function insideQuad(q, x, y) {   // a convex quad, either winding; on the edge counts as inside (move.mjs's own test)
  let pos = 0, neg = 0;
  for (let i = 0; i < 4; i++) { const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], c = (bx - ax) * (y - ay) - (by - ay) * (x - ax); if (c > 0) pos++; else if (c < 0) neg++; }
  return pos === 0 || neg === 0;
}
export function hitQuad(win) {
  const q = M.monitorQuad(1, win);
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, sx = Math.max(1, (HIT_MIN / (x1 - x0)) * (1 + 1e-9)), sy = Math.max(1, (HIT_MIN / (y1 - y0)) * (1 + 1e-9));   // (1 + 1e-9): the box is HIT_MIN or more in floating point too
  const quad = q.map(([x, y]) => [cx + (x - cx) * sx, cy + (y - cy) * sy]);
  const X = quad.map((p) => p[0]), Y = quad.map((p) => p[1]);
  return { outline: q, quad, sx, sy, centre: [cx, cy], box: { w: Math.max(...X) - Math.min(...X), h: Math.max(...Y) - Math.min(...Y) } };
}
export function inHit(x, y, win) { return insideQuad(hitQuad(win).quad, x, y); }

// ---- the view table's part (decision 8)
const LO = -16, HI = 7;
function npyF32(b) {   // VQ's: the .npy (float32, C order) as a Float32Array over the same bytes
  const u8 = b instanceof Uint8Array ? b : new Uint8Array(b);
  if (u8[0] !== 0x93 || String.fromCharCode(...u8.subarray(1, 6)) !== "NUMPY") throw new Error("VS screen: the view table is not an .npy");
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), major = u8[6], hlen = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true), off = major === 1 ? 10 : 12;
  const head = String.fromCharCode(...u8.subarray(off, off + hlen));
  const sh = /'shape':\s*\(([^)]*)\)/.exec(head), shape = sh[1].split(",").map((x) => x.trim()).filter((x) => x).map(Number);
  if (!/'descr':\s*'<f4'/.test(head) || !/'fortran_order':\s*False/.test(head)) throw new Error("VS screen: the view table's header " + head);
  const start = u8.byteOffset + off + hlen, n = (u8.byteLength - off - hlen) / 4;
  const data = start % 4 === 0 ? new Float32Array(u8.buffer, start, n) : new Float32Array(u8.slice(off + hlen).buffer);
  return { shape, data };
}
const shaper = (x, N) => { const MINV = Math.pow(2, LO); let l = Math.log2(x > MINV ? x : MINV); if (l < LO) l = LO; else if (l > HI) l = HI; return ((l - LO) / (HI - LO)) * (N - 1); };
// VQ's float64 tetrahedral lookup (gpu/frame_pass.mjs 15-52) over a table of N nodes a side kept with stride S (S = N for the whole table,
// S = K for the part): the same arithmetic, read at ((iz * S + iy) * S + ix) * 3.
function viewInto(L, N, S, r, g, b, out, o, use) {
  const pr = shaper(r, N), pg = shaper(g, N), pb = shaper(b, N), SS = S * S;
  let ix = Math.floor(pr), iy = Math.floor(pg), iz = Math.floor(pb);
  ix = ix < 0 ? 0 : ix > N - 2 ? N - 2 : ix; iy = iy < 0 ? 0 : iy > N - 2 ? N - 2 : iy; iz = iz < 0 ? 0 : iz > N - 2 ? N - 2 : iz;
  if (use) { const m = Math.max(ix, iy, iz) + 1; if (m > use.maxNode) use.maxNode = m; }
  const fx = pr - ix, fy = pg - iy, fz = pb - iz;
  const i000 = ((iz * S + iy) * S + ix) * 3, i111 = i000 + (SS + S + 1) * 3;
  let ia, ib, f1, f2, f3;
  if (fx >= fy) {
    if (fy >= fz) { ia = i000 + 3; ib = i000 + (S + 1) * 3; f1 = fx; f2 = fy; f3 = fz; }
    else if (fx >= fz) { ia = i000 + 3; ib = i000 + (SS + 1) * 3; f1 = fx; f2 = fz; f3 = fy; }
    else { ia = i000 + SS * 3; ib = i000 + (SS + 1) * 3; f1 = fz; f2 = fx; f3 = fy; }
  } else {
    if (fz > fy) { ia = i000 + SS * 3; ib = i000 + (SS + S) * 3; f1 = fz; f2 = fy; f3 = fx; }
    else if (fz > fx) { ia = i000 + S * 3; ib = i000 + (SS + S) * 3; f1 = fy; f2 = fz; f3 = fx; }
    else { ia = i000 + S * 3; ib = i000 + (S + 1) * 3; f1 = fy; f2 = fx; f3 = fz; }
  }
  for (let c = 0; c < 3; c++) { const c0 = L[i000 + c], a = L[ia + c], bb = L[ib + c], c1 = L[i111 + c]; out[o + c] = c0 + f1 * (a - c0) + f2 * (bb - a) + f3 * (c1 - bb); }
}

// ---- the glass's WebGL2 layer (decision 7)
const VS_SRC = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
const FS_SRC = `#version 300 es
precision highp float;
uniform sampler2D pic; uniform mat3 inv; uniform vec2 tex; uniform float hDev; uniform float dpr; uniform vec3 e0; uniform vec3 e1; uniform vec3 e2; uniform vec3 e3;
out vec4 o;
void main() {
  vec2 d = vec2(gl_FragCoord.x, hDev - gl_FragCoord.y);
  vec2 c = d / dpr;
  vec3 q = inv * vec3(c, 1.0);
  vec2 uv = (q.xy / q.z) / tex;
  vec3 h = vec3(d, 1.0);
  float cov = clamp(min(min(dot(e0, h), dot(e1, h)), min(dot(e2, h), dot(e3, h))) + 0.5, 0.0, 1.0);
  o = texture(pic, uv) * cov;
}`;
function inv3(H) {
  const [a, b, c, d, e, f, g, h, i] = H, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

// VT: ONE MOVE on a clock handed in (D: now, raf, caf, setTimeout, clearTimeout), so the page and a Node test run the same code.
// P: { reverse, from, still, setT(t), isReady(), readyP, onHeld(ms), backstopMs }. Returns { promise (resolves with the move's record),
// stop(why) }. Every frame is the next animation frame or, if none comes in backstopMs, the backstop timer; the END too (VT6).
export const BACKSTOP_MS = 250;   // VT
export function runMove(D, P) {
  let stop = () => false;
  const promise = new Promise((done) => {
    const reverse = !!P.reverse, from = P.from, to = reverse ? 0 : 1, BS = P.backstopMs || BACKSTOP_MS, t0 = D.now();
    const mv = { reverse, from, still: !!P.still, startT: +t0.toFixed(1), drawn: [], readyAtMs: null, held: false, heldAtMs: null, s1Ms: null, s2Ms: null, heldMs: null, d2Ms: null, d1Ms: null, stopped: null, endBy: null };
    let raf = 0, bs = 0, closing = false, settled = false, waiting = false;
    const clear = () => { if (bs) { D.clearTimeout(bs); bs = 0; } if (raf) { D.caf(raf); raf = 0; } };
    const finish = (by) => { if (settled) return; settled = true; clear(); mv.endBy = by; mv.endT = +D.now().toFixed(1); mv.frames = mv.drawn.length; { let g = 0, at = 0; for (let i = 1; i < mv.drawn.length; i++) { const x = mv.drawn[i][0] - mv.drawn[i - 1][0]; if (x > g) { g = x; at = mv.drawn[i - 1][0]; } } mv.gap = [+g.toFixed(1), +at.toFixed(1)]; }   /* app step 7: the longest time between two frames, and when (ms): kept here, the list is dropped under test=0 */ done(mv); };
    const endSoon = () => { closing = true; clear(); raf = D.raf(() => { raf = 0; finish("frame"); }); bs = D.setTimeout(() => { bs = 0; finish("backstop"); }, BS); };
    const schedule = () => { raf = D.raf(() => { raf = 0; step(false); }); bs = D.setTimeout(() => { bs = 0; step(false); }, BS); };
    const cut = () => { const ms = D.now() - t0; P.setT(to); mv.drawn.push([ms, to]); endSoon(); };   // reduced motion: a cut, in one frame
    stop = (why) => { if (closing || settled) return false; closing = true; mv.stopped = String(why); finish("stopped"); return true; };
    const step = (first) => {
      if (closing || settled) return;
      clear();
      const ms = first === true ? 0 : D.now() - t0;
      const c = reverse ? M.backClock(ms, from) : M.forwardClock(ms, mv.readyAtMs);
      P.setT(c.t);
      mv.drawn.push([ms, c.t]);
      if (reverse) { mv.d2Ms = c.d2; mv.d1Ms = c.d1; }
      else {
        if (c.s1EndMs !== null) mv.s1Ms = +c.s1EndMs.toFixed(1);
        if (c.s2StartMs !== null) mv.heldMs = +Math.max(0, c.s2StartMs - c.s1EndMs).toFixed(1);
        if (c.held && !mv.held) { mv.held = true; mv.heldAtMs = +ms.toFixed(1); if (P.onHeld) { try { P.onHeld(mv.heldAtMs); } catch {} } }
      }
      if (c.done) { if (!reverse) mv.s2Ms = +(ms - c.s2StartMs).toFixed(1); endSoon(); return; }
      if (!reverse && c.held) { waiting = true; return; }   // held at the split: the room's first picture schedules the next frame
      schedule();
    };
    if (from === to) { finish("none"); return; }
    if (!reverse) {
      if (P.isReady && P.isReady()) mv.readyAtMs = 0;
      else if (P.readyP) P.readyP.then(() => {
        if (mv.readyAtMs === null) mv.readyAtMs = +(D.now() - t0);
        if (waiting && !closing && !settled) { waiting = false; if (P.still) cut(); else schedule(); }
      }, () => {});
    }
    if (P.still) { if (reverse || mv.readyAtMs !== null) cut(); else waiting = true; return; }   // VT: the cut in waits for the room's first picture
    step(true);
  });
  return { promise, stop: (why) => stop(why) };
}

export async function createScreen(o) {
  const doc = o.doc || document, body = doc.body;
  const WIN = { w: o.win.w, h: o.win.h }; let DPR = o.dpr || 1;   // VU: let (resize, below)
  const prm = o.prm || {}, TEST = !!o.test;
  const LOD = TEST && prm.lod === "min" ? "min" : "mean";   // TEST ONLY lod=min (VQ's); "mean" by default (ruling 9)
  const S = {
    version: SCREEN_VERSION, moveVersion: M.MOVE_VERSION, win: WIN, dpr: DPR, t: 1, moving: false, laid: false, still: !!o.still,
    dim: prm.dim === undefined ? M.DIM : Number(prm.dim), glow: { a: 0, breathe: false, periodMs: 4000, t0: performance.now(), raf: 0 },
    counts: { setT: 0, deskBuilds: 0, appBuilds: 0, glassCompares: 0, glassBuilds: 0, clockChanges: 0, appSetsLetGo: 0 },
    log: { clock: [], glass: [], timers: [] }, glassMode: null, errors: [],
  };
  if (!(S.dim > 0 && S.dim <= 1)) throw new Error("VS screen: dim=<0..1] (got " + prm.dim + ")");
  const note = (k, v) => { if (TEST) { const L = S.log[k]; if (L.length < 2000) L.push(v); } };
  const err = (where, e) => { if (S.errors.length < 50) S.errors.push({ where, message: String(e && e.stack ? e.stack : e).slice(0, 400) }); };
  const make = (tag, id, cls) => { const el = doc.createElement(tag); if (id) el.id = id; el.className = "scr" + (cls ? " " + cls : ""); return el; };
  // ---- the layers (VQ's order)
  const deskEl = make("div", "desk"), shadowEl = make("div", "shadow"), appEl = make("div", "app"), dimEl = make("div", "dim"), glowEl = make("div", "glow");
  for (const el of [deskEl, shadowEl, appEl, dimEl, glowEl]) body.appendChild(el);
  for (const el of [shadowEl, appEl]) { el.style.width = WIN.w + "px"; el.style.height = WIN.h + "px"; }
  shadowEl.style.display = "none"; appEl.style.display = "none";   // before the first 'enter': her desktop with no window on it (decision 5)

  // ---- the copies (VO): copy 0 is the element itself, copies 1..5 canvases after it
  const DESKP = { name: "desk", el0: deskEl, copies: [null], w: M.DESK.w, h: M.DESK.h, clock: null, cls: "desk" };
  const APPP = { name: "app", el0: appEl, copies: [null], w: WIN.w, h: WIN.h, cls: "app", has: false };
  // VV (the owner, 2026-12-22: the app's window had jagged edges on the monitor): a layer cut at its own border is cut hard, and two
  // copies laid over each other cut it harder. Each copy has EDGE clear pixels round it, so its border lies inside its picture and is
  // smoothed with it; the window's round corner is drawn into copy 1 and comes down to the smaller ones.
  const EDGE = 2, RIM = 0.35;
  function makeCopies(src, w, h, radius = 0) {   // VO's: each from the one above at half its size, smoothing on; VV: radius, in picture pixels
    const out = [null];
    let prev = src, ps = null;
    for (let k = 1; k <= M.LEVELS; k++) {
      const s = M.levelSize(w, h, k), cv = doc.createElement("canvas");
      cv.width = s.w + 2 * EDGE; cv.height = s.h + 2 * EDGE; cv.style.width = cv.width + "px"; cv.style.height = cv.height + "px";   // VV
      const c = cv.getContext("2d");
      c.imageSmoothingEnabled = true;
      if (ps) c.drawImage(prev, EDGE, EDGE, ps.w, ps.h, EDGE, EDGE, s.w, s.h);   // VV
      else {
        if (radius > 0) { c.beginPath(); c.roundRect(EDGE, EDGE, s.w, s.h, { x: (radius * s.w) / w, y: (radius * s.h) / h }); c.clip(); }
        c.drawImage(prev, EDGE, EDGE, s.w, s.h);
      }
      if (radius > 0) {   // VV: the outermost pixel lets the desktop through a little: the edge takes about two pixels of the screen, as the room's own edges do
        c.globalCompositeOperation = "destination-out"; c.strokeStyle = `rgba(0, 0, 0, ${RIM})`; c.lineWidth = 1;
        c.beginPath(); c.roundRect(EDGE + 0.5, EDGE + 0.5, s.w - 1, s.h - 1, { x: Math.max(0, (radius * s.w) / w - 0.5), y: Math.max(0, (radius * s.h) / h - 0.5) }); c.stroke();
      }
      out.push(cv);
      prev = cv; ps = s;
    }
    return out;
  }
  function mountCopies(P, copies, extra) {   // VO's: the new set replaces the old one element for element; the old canvases are let go
    let after = P.el0;
    for (let k = 1; k <= M.LEVELS; k++) {
      const cv = copies[k];
      cv.className = "scr lvl " + P.cls;
      cv.dataset.level = String(k);
      if (extra) for (const [a, b] of Object.entries(extra)) cv.dataset[a] = b;
      const old = P.copies[k];
      if (old) { cv.style.display = old.style.display; cv.style.transform = old.style.transform; cv.style.opacity = old.style.opacity; cv.style.borderRadius = old.style.borderRadius; old.replaceWith(cv); old.width = 0; old.height = 0; }
      else after.after(cv);
      after = cv;
    }
    P.copies = copies;
  }
  function weightsFor(P, t) {
    if (S.forced !== undefined && S.forced !== null) { const W = new Array(M.LEVELS + 1).fill(0); W[S.forced] = 1; return { m: null, W, forced: S.forced }; }   // TEST ONLY (screen_test.mjs)
    const m = P === DESKP ? M.deskShrink(t, WIN, DPR, LOD) : M.appShrink(t, WIN, DPR, P.w, P.h, LOD);
    return { m, W: M.levelWeights(m) };
  }
  function placeLevels(P, t, Hpic, radiusWin, shown) {   // VO's placeLevels
    const L = weightsFor(P, t), drawn = [];
    let first = true;
    for (let k = 0; k <= M.LEVELS; k++) {
      const el = k === 0 ? P.el0 : P.copies[k];
      if (!el) continue;
      const w = L.W[k];
      if (!(w > 0) || !shown) { el.style.display = "none"; continue; }
      el.style.display = "block";
      if (k > 0) {
        const H = M.levelMatrix(Hpic, P.w, P.h, k);   // VV: moved back by the clear border
        el.style.transform = M.cssMatrix3d([H[0], H[1], H[2] - EDGE * (H[0] + H[1]), H[3], H[4], H[5] - EDGE * (H[3] + H[4]), H[6], H[7], H[8] - EDGE * (H[6] + H[7])]);
        el.style.opacity = first ? "" : String(w);
      }
      drawn.push([k, first ? 1 : w]);
      first = false;
    }
    return { m: L.m, weights: L.W, drawn };
  }

  // ---- her desktop (VN, VO): the drawing's own text with the clock set; copies built again when the clock's text changes
  const DESK_URL = "/live/vn_desk/desk_a.svg";
  let deskText = null, deskBuildP = null, deskWanted = null, clockEl = null, clockHeld = false;
  const pad2 = (n) => String(n).padStart(2, "0");
  const clockText = () => { const s = o.pageSec(); return s === null ? null : pad2(Math.floor(s / 3600)) + ":" + pad2(Math.floor((s % 3600) / 60)); };
  async function buildDeskCopies(clock, why) {   // VO's buildDeskCopies (img-src data: is in the room's content policy for this: VS)
    const t0 = performance.now();
    const d2 = new DOMParser().parseFromString(deskText, "image/svg+xml");
    d2.querySelector("#clock").textContent = clock;
    const text = new XMLSerializer().serializeToString(d2.documentElement);
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
    await img.decode();
    const t1 = performance.now();
    const full = doc.createElement("canvas");
    full.width = M.DESK.w; full.height = M.DESK.h;
    full.getContext("2d").drawImage(img, 0, 0, M.DESK.w, M.DESK.h);
    const copies = makeCopies(full, M.DESK.w, M.DESK.h);
    full.width = 0; full.height = 0;
    img.src = "";
    const t2 = performance.now();
    mountCopies(DESKP, copies, { clock });
    DESKP.clock = clock;
    S.counts.deskBuilds++;
    const row = { clock, why, decodeMs: +(t1 - t0).toFixed(2), drawMs: +(t2 - t1).toFixed(2), buildMs: +(t2 - t0).toFixed(2), pageT: +performance.now().toFixed(1) };
    S.lastDeskBuild = row; if (TEST) { (S.deskBuilds || (S.deskBuilds = [])).length < 400 && S.deskBuilds.push(row); }
    setT(S.t);
  }
  function wantDesk(clock, why) {   // VO's: one build at a time; the last text asked for wins
    deskWanted = { clock, why };
    if (deskBuildP) return deskBuildP;
    deskBuildP = (async () => {
      while (deskWanted && deskWanted.clock !== DESKP.clock) { const w = deskWanted; deskWanted = null; await buildDeskCopies(w.clock, w.why); }
      deskWanted = null; deskBuildP = null;
    })().catch((e) => { err("desk copies", e); deskBuildP = null; });
    return deskBuildP;
  }
  function setClock(why = "clock") {
    if (clockHeld || !clockEl) return clockEl ? clockEl.textContent : null;
    const c = clockText();
    if (c !== null && clockEl.textContent !== c) { clockEl.textContent = c; S.counts.clockChanges++; note("clock", { text: c, sec: o.pageSec(), pageT: +performance.now().toFixed(1), why }); }
    if (deskText !== null && clockEl.textContent !== DESKP.clock && (!deskWanted || deskWanted.clock !== clockEl.textContent)) wantDesk(clockEl.textContent, why);
    return clockEl.textContent;
  }
  // ---- the app's picture (decision 5: handed over by the host, never fetched here)
  let appPic = null;   // { el: copy 0 (an img or a canvas), url, w, h }
  async function setApp(picture) {   // a Blob: copy 0 is an <img> of it (as VQ's page draws the app's picture); an ImageBitmap: a canvas
    const t0 = performance.now();
    let el0, pw, ph, url = null;
    if (typeof Blob !== "undefined" && picture instanceof Blob) {
      url = URL.createObjectURL(picture);   // blob: is in the room's content policy for this (VS)
      const img = new Image();
      img.src = url; img.width = WIN.w; img.height = WIN.h;
      img.style.width = WIN.w + "px"; img.style.height = WIN.h + "px";
      await img.decode();
      el0 = img; pw = img.naturalWidth; ph = img.naturalHeight;
    } else if (picture && picture.width > 0 && picture.height > 0 && typeof picture.close === "function") {
      pw = picture.width; ph = picture.height;
      const cv = doc.createElement("canvas");
      cv.width = pw; cv.height = ph; cv.style.width = WIN.w + "px"; cv.style.height = WIN.h + "px";
      cv.getContext("2d").drawImage(picture, 0, 0);
      el0 = cv;
    } else throw new Error("VS screen: enter needs a picture (a Blob or an ImageBitmap)");
    el0.classList.add("scr", "app0");
    const copies = makeCopies(el0, pw, ph, (M.chrome(1, WIN).fullRadius * pw) / WIN.w);   // VV
    const old = appPic;
    appEl.replaceChildren(el0);
    if (old) { if (old.url) URL.revokeObjectURL(old.url); if (old.el.tagName === "CANVAS") { old.el.width = 0; old.el.height = 0; } else old.el.src = ""; S.counts.appSetsLetGo++; }
    APPP.w = pw; APPP.h = ph; APPP.has = true;
    mountCopies(APPP, copies, { kind: "app" });
    appPic = { el: el0, url, w: pw, h: ph };
    S.counts.appBuilds++;
    S.lastAppBuild = { w: pw, h: ph, form: url ? "img" : "canvas", buildMs: +(performance.now() - t0).toFixed(2), pageT: +performance.now().toFixed(1), bytes: copies.slice(1).reduce((a, c) => a + c.width * c.height * 4, 0) + pw * ph * 4 };
    setT(S.t);
  }
  const appCopiesInPage = () => doc.querySelectorAll("canvas.lvl.app").length;
  const appZeroInPage = () => appEl.children.length;

  // ---- the glass (VQ's picture; the edge and the table's part are VS's)
  const GS = prm.glass === undefined ? M.GLASS.strength : Number(prm.glass);
  if (!(GS >= 0 && GS <= 8)) throw new Error("VS screen: glass=<0..8> (got " + prm.glass + ")");
  const GL = { make: GS > 0, strength: GS, coat: prm.coat || M.GLASS.coat, pics: null, tod: null, lut: null, N: 0, K: 0, full: null, w15: null, sec: null, lam: null,
    built: false, ready: false, hidden: false, cv2d: null, c2d: null, img: null, el: null, gl: null, prog: null, tex: null, u: null, mode: null, use: { maxNode: 0 } };
  if (!M.GLASS.coats.includes(GL.coat)) throw new Error("VS screen: coat=" + M.GLASS.coats.join("|"));
  const GSRC = ["sun", "sky", "lamp", "ceiling"], GOFF = { sun: 0, sky: 3, lamp: 6, ceiling: 12 };
  function glassWeights(sec) { const lam = lampDefault(GL.tod, sec / 60) ? 1 : 0; return { lam, w: weights15(rowAt(GL.tod, sec / 60), lam) }; }
  function buildGlass(why, table) {   // VQ's buildGlass, with the table (the part, or under test the whole) named
    const T = table || { L: GL.lut, S: GL.K };
    const t0 = performance.now(), P = GL.pics[GL.coat], w = GL.w15, s = GL.strength, d = GL.img.data, n = M.GLASS.w * M.GLASS.h, v = [0, 0, 0];
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const lr = P.sun[j] * w[0] + P.sky[j] * w[3] + P.lamp[j] * w[6] + P.ceiling[j] * w[12];
      const lg = P.sun[j + 1] * w[1] + P.sky[j + 1] * w[4] + P.lamp[j + 1] * w[7] + P.ceiling[j + 1] * w[13];
      const lb = P.sun[j + 2] * w[2] + P.sky[j + 2] * w[5] + P.lamp[j + 2] * w[8] + P.ceiling[j + 2] * w[14];
      viewInto(T.L, GL.N, T.S, lr, lg, lb, v, 0, T.S === GL.K ? GL.use : null);
      const br = Math.min(1, Math.max(0, s * v[0])), bg = Math.min(1, Math.max(0, s * v[1])), bb = Math.min(1, Math.max(0, s * v[2]));
      const a = Math.max(br, bg, bb), k = 4 * i;
      if (!(a > 0)) { d[k] = 0; d[k + 1] = 0; d[k + 2] = 0; d[k + 3] = 0; continue; }
      d[k] = Math.round((255 * br) / a); d[k + 1] = Math.round((255 * bg) / a); d[k + 2] = Math.round((255 * bb) / a); d[k + 3] = Math.round(255 * a);
    }
    GL.c2d.putImageData(GL.img, 0, 0);
    GL.built = true; S.counts.glassBuilds++;
    if (GL.use.maxNode > GL.K - 1) err("glass", new Error(`the table's part (K ${GL.K}) was read past its last node (${GL.use.maxNode})`));
    const row = { why, sec: GL.sec, lam: GL.lam, coat: GL.coat, strength: GL.strength, buildMs: +(performance.now() - t0).toFixed(3), pageT: +performance.now().toFixed(1) };
    note("glass", row);
    uploadGlass();
    return row;
  }
  function glassTick(why = "clock") {   // VQ's: built again only when a weight, the coat or the strength changed
    if (!GL.ready) return null;
    S.counts.glassCompares++;
    const sec = o.pageSec(), gw = glassWeights(sec);
    const same = GL.w15 && GL.w15.length === 15 && GL.w15.every((x, i) => x === gw.w[i]) && GL.builtCoat === GL.coat && GL.builtStrength === GL.strength;
    GL.sec = sec; GL.lam = gw.lam;
    if (same) return null;
    GL.w15 = gw.w; GL.builtCoat = GL.coat; GL.builtStrength = GL.strength;
    const r = buildGlass(why);
    placeGlass(S.t);
    return r;
  }
  // the WebGL2 layer
  function glInit() {
    const cv = make("canvas", "glass");
    cv.width = Math.round(WIN.w * DPR); cv.height = Math.round(WIN.h * DPR);
    cv.style.width = WIN.w + "px"; cv.style.height = WIN.h + "px";
    if (TEST && prm.glassgl === "0") return null;   // TEST ONLY: VQ's own layer (no edge mend)
    const gl = cv.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("VS glass shader: " + gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS_SRC)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS_SRC)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("VS glass program: " + gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const u = {}; for (const n of ["pic", "inv", "tex", "hDev", "dpr", "e0", "e1", "e2", "e3"]) u[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(u.pic, 0);
    cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); err("glass", new Error("the glass's WebGL context was lost: VQ's own layer from here")); toFallback(); }, { once: true });
    GL.gl = gl; GL.prog = prog; GL.tex = tex; GL.u = u; GL.mode = "webgl2";
    return cv;
  }
  function toFallback() {   // VQ's own layer: the 149 x 85 canvas on the screen's four corners
    if (GL.el && GL.el.isConnected) GL.el.remove();
    GL.gl = null; GL.mode = "transformed canvas (VQ's; no edge mend)";
    const cv = GL.cv2d; cv.id = "glass"; cv.className = "scr glass2d"; cv.style.width = M.GLASS.w + "px"; cv.style.height = M.GLASS.h + "px";
    GL.el = cv; S.glassMode = GL.mode;
    placeGlass(S.t);
  }
  function uploadGlass() {
    if (!GL.gl || !GL.built) return;
    const gl = GL.gl;
    gl.bindTexture(gl.TEXTURE_2D, GL.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, GL.cv2d);
  }
  function drawGlassGL(t) {
    const gl = GL.gl, u = GL.u, H = M.deskMatrix(t, WIN).slice(), sx = M.DESK.w / M.GLASS.w, sy = M.DESK.h / M.GLASS.h;
    H[0] *= sx; H[3] *= sx; H[6] *= sx; H[1] *= sy; H[4] *= sy; H[7] *= sy;
    const I = inv3(H);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(GL.prog);
    gl.uniformMatrix3fv(u.inv, false, [I[0], I[3], I[6], I[1], I[4], I[7], I[2], I[5], I[8]]);   // column-major
    gl.uniform2f(u.tex, M.GLASS.w, M.GLASS.h); gl.uniform1f(u.hDev, gl.drawingBufferHeight); gl.uniform1f(u.dpr, DPR);
    const q = M.applyQuad(M.deskMatrix(t, WIN), [[0, 0], [M.DESK.w, 0], [M.DESK.w, M.DESK.h], [0, M.DESK.h]]).map(([x, y]) => [x * DPR, y * DPR]);
    let area = 0; for (let i = 0; i < 4; i++) { const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4]; area += ax * by - bx * ay; }
    const sgn = area > 0 ? 1 : -1;   // the edges' normals point inwards whatever the winding
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
      const nx = (-dy / L) * sgn, ny = (dx / L) * sgn;   // signed distance of (x, y): nx (x - ax) + ny (y - ay)
      gl.uniform3f(u["e" + i], nx, ny, -(nx * ax + ny * ay));
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, GL.tex);
    gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  function placeGlass(t) {   // VQ's placeGlass: out of the page while glassK(t) is 0, hidden, unbuilt or at strength 0
    if (!GL.el) return;
    const k = M.glassK(t);
    if (!(k > 0) || GL.hidden || !GL.built || !(GL.strength > 0)) { if (GL.el.isConnected) GL.el.remove(); return; }
    if (GL.gl) drawGlassGL(t);
    else {
      const H = M.deskMatrix(t, WIN).slice(), sx = M.DESK.w / M.GLASS.w, sy = M.DESK.h / M.GLASS.h;
      H[0] *= sx; H[3] *= sx; H[6] *= sx; H[1] *= sy; H[4] *= sy; H[7] *= sy;
      GL.el.style.transform = M.cssMatrix3d(H);
    }
    GL.el.style.opacity = String(k);
    if (!GL.el.isConnected) dimEl.after(GL.el);
  }
  // the day's largest light: the part of the table its lookups reach (decision 8)
  function partNodes(N) {
    const wmax = new Array(15).fill(0);
    for (let m = 0; m < 1440 * 16; m++) for (const lam of [0, 1]) { const w = weights15(rowAt(GL.tod, m / 16), lam); for (let i = 0; i < 15; i++) if (w[i] > wmax[i]) wmax[i] = w[i]; }
    for (const r of GL.tod.rows) { const mm = r.t.split(":").map(Number); const w0 = mm[0] * 60 + (mm[1] || 0); for (const lam of [0, 1]) { const w = weights15(rowAt(GL.tod, w0), lam); for (let i = 0; i < 15; i++) if (w[i] > wmax[i]) wmax[i] = w[i]; } }
    let big = 0;
    for (const coat of M.GLASS.coats) {
      const P = GL.pics[coat], n = M.GLASS.w * M.GLASS.h;
      for (let i = 0, j = 0; i < n; i++, j += 3) for (let c = 0; c < 3; c++) {
        const x = P.sun[j + c] * wmax[GOFF.sun + c] + P.sky[j + c] * wmax[GOFF.sky + c] + P.lamp[j + c] * wmax[GOFF.lamp + c] + P.ceiling[j + c] * wmax[GOFF.ceiling + c];
        if (x > big) big = x;
      }
    }
    const K = Math.min(N, Math.floor(shaper(big * 1.01, N)) + 3);
    return { K, largestLight: big, wmax };
  }
  async function initGlass(lutBytes) {
    if (!GL.make) { S.glass = { made: false }; return; }
    const t0 = performance.now();
    GL.tod = await o.readJson(o.liveRoot + "/wa_weights/tod.json");
    const idx = await (await fetch("/live/vq_glass/glass/glass.json")).json();
    if (idx.form !== "png8_sqrt" || idx.size[0] !== M.GLASS.w || idx.size[1] !== M.GLASS.h) throw new Error("VS screen: glass.json's form or size");
    GL.pics = {};
    const oc = new OffscreenCanvas(M.GLASS.w, M.GLASS.h), oc2 = oc.getContext("2d", { willReadFrequently: true });
    for (const coat of M.GLASS.coats) {
      GL.pics[coat] = {};
      for (const g of GSRC) {
        const m = idx.files[coat + "/" + g];
        const r = await fetch("/live/vq_glass/glass/" + m.file);
        if (!r.ok) throw new Error("VS screen: " + m.file + " " + r.status);
        const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
        oc2.clearRect(0, 0, M.GLASS.w, M.GLASS.h); oc2.drawImage(bmp, 0, 0); bmp.close();
        const q = oc2.getImageData(0, 0, M.GLASS.w, M.GLASS.h).data, n = M.GLASS.w * M.GLASS.h, f = new Float64Array(n * 3);
        for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const x = q[4 * i + c]; f[3 * i + c] = m.scale * (x / 255) * (x / 255); }
        GL.pics[coat][g] = f;
      }
    }
    // the table: the rest view's own bytes (handed over) or read here once; a copy of the part is kept, the whole let go
    let bytes = lutBytes || null, readHere = false;
    if (!bytes) { bytes = await o.readLut(); readHere = true; }
    let Lw = npyF32(bytes);
    bytes = null;
    if (Lw.shape.length !== 4 || Lw.shape[3] !== 3 || Lw.shape[0] !== Lw.shape[1] || Lw.shape[1] !== Lw.shape[2]) throw new Error("VS screen: the view table's shape " + Lw.shape);
    const N = Lw.shape[0];
    GL.N = N;
    const pn = partNodes(N), K = pn.K;
    const part = new Float32Array(K * K * K * 3);
    for (let z = 0; z < K; z++) for (let y = 0; y < K; y++) part.set(Lw.data.subarray(((z * N + y) * N) * 3, ((z * N + y) * N + K) * 3), ((z * K + y) * K) * 3);
    GL.lut = part; GL.K = K;
    S.table = { N, K, partBytes: part.byteLength, wholeBytes: Lw.data.byteLength, readHere, largestLight: pn.largestLight };
    if (o.onWholeTable) o.onWholeTable(Lw.data.buffer);   // TEST ONLY hooks (lutfull=1 keeps it; the collection probe watches it)
    if (TEST && prm.lutfull === "1") GL.full = Lw.data;
    Lw = null;
    // the picture's own canvas (VQ's #glass, read back by VS6) and the layer
    GL.cv2d = doc.createElement("canvas"); GL.cv2d.width = M.GLASS.w; GL.cv2d.height = M.GLASS.h;
    GL.c2d = GL.cv2d.getContext("2d", { willReadFrequently: true }); GL.img = GL.c2d.createImageData(M.GLASS.w, M.GLASS.h);
    try { GL.el = glInit(); } catch (e) { err("glass webgl", e); GL.el = null; }
    if (!GL.el) { GL.mode = null; toFallback(); }
    S.glassMode = GL.mode;
    GL.ready = true;
    const first = glassTick("first");
    S.glass = { made: true, mode: GL.mode, initMs: +(performance.now() - t0).toFixed(2), firstBuildMs: first ? first.buildMs : null, table: S.table,
      picsBytes: Object.values(GL.pics).reduce((a, p) => a + Object.values(p).reduce((b, f) => b + f.byteLength, 0), 0), pictureBytes: M.GLASS.w * M.GLASS.h * 4,
      layerBytes: GL.gl ? GL.gl.drawingBufferWidth * GL.gl.drawingBufferHeight * 4 : M.GLASS.w * M.GLASS.h * 4 };
    armTimers();
  }

  // ---- the glow (VL's), on while 'breathe' is on
  const UNIT1000 = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];
  function glowStyle() {
    const G = S.glow;
    if (!(G.a > 0)) { glowEl.style.display = "none"; return; }
    const q = M.monitorQuad(S.t, WIN), k = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) / 1000;
    const ph = G.breathe && !S.still ? 0.6 + 0.4 * Math.pow(Math.sin((Math.PI * (performance.now() - G.t0)) / G.periodMs), 2) : 1;
    const a = Math.min(1, G.a * ph), rl = 16 / Math.max(1e-6, k);
    glowEl.style.display = "block";
    glowEl.style.background = `rgba(150, 180, 255, ${(0.22 * a).toFixed(4)})`;
    glowEl.style.boxShadow = `0 0 ${rl.toFixed(2)}px ${(rl / 3).toFixed(2)}px rgba(150, 180, 255, ${(0.55 * a).toFixed(4)})`;
  }
  function breathe(on) {
    const G = S.glow;
    G.breathe = !!on; G.a = on ? GLOW_ON : 0; G.t0 = performance.now();
    if (G.raf) { cancelAnimationFrame(G.raf); G.raf = 0; }
    const step = () => { G.raf = 0; if (!G.breathe || S.still || S.closed) return; glowStyle(); G.raf = requestAnimationFrame(step); };
    glowStyle();
    if (on && !S.still) G.raf = requestAnimationFrame(step);
  }

  // ---- setT: the whole screen at the move's t (VN, VO, VQ), and the room's picture by view(t) (decision 4)
  function setT(t) {
    S.t = t; S.counts.setT++;
    const D = M.deskMatrix(t, WIN);
    deskEl.style.transform = M.cssMatrix3d(D);
    dimEl.style.transform = deskEl.style.transform;
    const A = M.cssMatrix3d(M.appMatrix(t, WIN)), ch = M.chrome(t, WIN);
    appEl.style.transform = A; shadowEl.style.transform = A;
    appEl.style.borderRadius = ch.radius > 0 ? ch.radius + "px" : "";
    shadowEl.style.borderRadius = appEl.style.borderRadius;
    shadowEl.style.boxShadow = ch.shadow.alpha > 0 ? `0 ${ch.shadow.dy}px ${2 * ch.shadow.sigma}px rgba(${ch.shadow.rgb.join(",")},${ch.shadow.alpha})` : "none";
    const sh = (f) => `rgba(${ch.shadow.rgb.join(",")},${+(ch.shadow.alpha * f).toFixed(4)})`;   // VV: a box's shadow stops at the box; the box is filled with the shadow's own strength at its top and bottom edge, so no line shows under the window's edge
    shadowEl.style.background = ch.shadow.alpha > 0 ? `linear-gradient(${sh(0.325)}, ${sh(0.675)})` : "";
    shadowEl.style.display = APPP.has ? "" : "none";
    glowEl.style.transform = M.cssMatrix3d(M.homography(UNIT1000, M.monitorQuad(t, WIN)));
    const lv = { desk: placeLevels(DESKP, t, D, null, true), app: placeLevels(APPP, t, M.appPictureMatrix(t, WIN, APPP.w, APPP.h), ch.radius, APPP.has) };
    glowStyle();
    if (S.dim === 1) dimEl.style.display = "none"; else { dimEl.style.display = "block"; dimEl.style.opacity = String(1 - S.dim); }
    placeGlass(t);
    placeRoom(t);
    S.lastLevels = lv;
    return lv;
  }
  function roomMatrix(t) {   // window CSS px of a room canvas's own CSS px (the canvas fitted at R as VR's page fits it, transform-origin 0 0)
    if (!(t < 1)) return null;
    const R = M.fitRoom(WIN), V = M.view(t, WIN);
    const T = [1, 0, -R.tx, 0, 1, -R.ty, 0, 0, 1], Sc = [1 / R.s, 0, 0, 0, 1 / R.s, 0, 0, 0, 1];
    const mul = (a, b) => { const r = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]; return r; };
    return mul(mul(T, V), Sc);
  }
  function placeRoom(t) { if (o.placeRoom) o.placeRoom(M.cssMatrix3d(M.view(t, WIN)), M.FRAME_W, M.FRAME_H); }   // VS-R2: the canvas at its frame size under view(t) at every t, as VQ's page (round 1: roomMatrix(t), relative to VR's fit box, none at t = 1)

  // VU (2026-12-20): THE WINDOW SIZED AGAIN, or moved to a display of another pixel ratio. Before this the screen kept the size it
  // was made at: the layers, the room's picture and the way back's place stayed where the first window had them, while the shell
  // (vc_shell.mjs) mapped the pointer by the new one. Every place is computed from WIN and DPR at each setT, so the two are changed
  // and the screen is laid again at its t; a move in flight takes them at its next frame. The app's picture is the one captured at
  // 'enter' (its own pixels, APPP.w x APPP.h) drawn over the new window: stretched if the shape changed, until the next 'enter'.
  function resize(win, dpr) {
    const w = Math.round(Number(win && win.w)), h = Math.round(Number(win && win.h)), d = Number(dpr) > 0 ? Number(dpr) : 1;
    if (!(w > 0) || !(h > 0)) return false;
    if (w === WIN.w && h === WIN.h && d === DPR) return false;
    WIN.w = w; WIN.h = h; DPR = d; S.dpr = d;
    for (const el of [shadowEl, appEl]) { el.style.width = w + "px"; el.style.height = h + "px"; }
    if (appPic) { if (appPic.el.tagName === "IMG") { appPic.el.width = w; appPic.el.height = h; } appPic.el.style.width = w + "px"; appPic.el.style.height = h + "px"; }
    else { APPP.w = w; APPP.h = h; }
    if (GL.gl && GL.el) { GL.el.width = Math.round(w * d); GL.el.height = Math.round(h * d); GL.el.style.width = w + "px"; GL.el.style.height = h + "px"; }   // the WebGL2 glass layer is the window's size; VQ's own layer is placed by a transform
    S.counts.resizes = (S.counts.resizes || 0) + 1;
    setT(S.t);
    return true;
  }

  // ---- the move (decision 5): played on the page's clock; t listed per frame under test
  // VT: played by runMove (module level, above) on the two stages' clock (move.mjs forwardClock / backClock); the way in is told when
  // the room's first picture is there (opts.isReady / opts.readyP); stopMove(why) ends the move in flight where it is.
  let moveQ = Promise.resolve(), CUR = null;   // VT: CUR, the move in flight
  S.moves = [];
  const DOMCLOCK = { now: () => performance.now(), raf: (f) => requestAnimationFrame(f), caf: (h) => cancelAnimationFrame(h), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h) };   // VT
  function play(reverse, opts = {}) {   // VT: opts { isReady, readyP, onHeld }
    const run = () => {
      S.moving = true; S.movingReverse = !!reverse; if (o.onMoving) o.onMoving(true);
      const R = runMove(DOMCLOCK, { reverse: !!reverse, from: S.t, still: S.still, setT, isReady: opts.isReady, readyP: opts.readyP, onHeld: opts.onHeld });   // VT
      CUR = R;
      return R.promise.then((mv) => { CUR = null; S.moving = false; if (o.onMoving) o.onMoving(false); if (!TEST) mv.drawn = null; S.moves.push(mv); if (S.moves.length > 16) S.moves.splice(0, S.moves.length - 16); return mv; });
    };
    const p = moveQ.then(run, run);
    moveQ = p.catch(() => {});
    return p;
  }
  function stopMove(why) { return CUR ? CUR.stop(why) : false; }   // VT

  // ---- the clock and the glass: once a second, or on the minute in still mode (decision 9)
  let secTimer = 0, minTimer = 0;
  function armTimers() {
    if (secTimer) { clearInterval(secTimer); secTimer = 0; }
    if (minTimer) { clearTimeout(minTimer); minTimer = 0; }
    if (S.closed) return;
    if (!S.still) { secTimer = setInterval(() => { setClock("clock"); glassTick("clock"); }, LEVEL_TIMER_MS); note("timers", { kind: "second", pageT: +performance.now().toFixed(1) }); }
    else {
      const onMinute = () => {
        minTimer = 0;
        setClock("minute"); glassTick("minute");
        const s = o.pageSec(), next = s === null ? 60 : 60 - (s % 60);
        minTimer = setTimeout(onMinute, Math.max(50, next * 1000 + 20));
      };
      setClock("still on"); glassTick("still on");
      const s = o.pageSec(), next = s === null ? 60 : 60 - (s % 60);
      minTimer = setTimeout(onMinute, Math.max(50, next * 1000 + 20));
      note("timers", { kind: "minute", pageT: +performance.now().toFixed(1) });
    }
  }
  function setStill(on) {
    S.still = !!on;
    armTimers();
    breathe(S.glow.breathe);
  }

  {   // her desktop, drawn first here: every layer's state is declared by now (setT reads them)
    const r = await fetch(DESK_URL);
    if (!r.ok) throw new Error(`VS screen: ${DESK_URL} ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    deskText = new TextDecoder().decode(bytes);
    S.deskSvg = { url: DESK_URL, bytes: bytes.length };
    const d2 = new DOMParser().parseFromString(deskText, "image/svg+xml");
    if (d2.querySelector("parsererror")) throw new Error("VS screen: desk_a.svg does not parse");
    const svg = doc.importNode(d2.documentElement, true);
    clockEl = svg.querySelector("#clock");
    if (!clockEl) throw new Error("VS screen: desk_a.svg has no #clock");
    deskEl.appendChild(svg);
    const c = clockText();
    if (c !== null) clockEl.textContent = c;
    await wantDesk(clockEl.textContent, "first");
    if (doc.fonts && doc.fonts.ready) await doc.fonts.ready;
  }

  setT(1);
  armTimers();
  const API = {
    S, setT, resize, play, stopMove, setApp, setStill, breathe, initGlass, setClock, glassTick, hitQuad: () => hitQuad(WIN), inHit: (x, y) => inHit(x, y, WIN),
    appCopiesInPage, appZeroInPage,
    get t() { return S.t; }, get moving() { return S.moving; }, get movingForward() { return S.moving && !S.movingReverse; },   // VT: stopMove, movingForward
    get hasApp() { return APPP.has; },
    settled: async () => { if (deskBuildP) await deskBuildP; },
    memory: () => ({ deskCopies: DESKP.copies.slice(1).reduce((a, c) => a + (c ? c.width * c.height * 4 : 0), 0), appCopies: APPP.copies.slice(1).reduce((a, c) => a + (c ? c.width * c.height * 4 : 0), 0),
      app0: appPic ? appPic.w * appPic.h * 4 : 0, glassPics: GL.pics ? 8 * M.GLASS.w * M.GLASS.h * 3 * 8 : 0, glassPicture: GL.cv2d ? M.GLASS.w * M.GLASS.h * 4 : 0,
      glassLayer: GL.gl ? GL.gl.drawingBufferWidth * GL.gl.drawingBufferHeight * 4 : 0, tablePart: GL.lut ? GL.lut.byteLength : 0, tableWholeKept: GL.full ? GL.full.byteLength : 0 }),
    state: () => ({ t: S.t, moving: S.moving, laid: S.laid, still: S.still, dim: S.dim, glow: { a: S.glow.a, breathe: S.glow.breathe }, glassMode: S.glassMode, counts: { ...S.counts }, errors: S.errors.slice(), appCopies: appCopiesInPage(), appZero: appZeroInPage(), table: S.table || null, timers: { second: !!secTimer, minute: !!minTimer } }),
    // TEST ONLY (screen_test.mjs): the glass's internals
    test: TEST ? { GL, DESKP, APPP, buildGlass, readGlass: () => GL.c2d.getImageData(0, 0, M.GLASS.w, M.GLASS.h).data, holdClock: (h) => { clockHeld = !!h; }, setForced: (k) => { S.forced = k; }, clockEl: () => clockEl, deskBuildP: () => deskBuildP, wantDesk } : null,
    close() { S.closed = true; if (secTimer) clearInterval(secTimer); if (minTimer) clearTimeout(minTimer); if (S.glow.raf) cancelAnimationFrame(S.glow.raf); },
  };
  return API;
}
