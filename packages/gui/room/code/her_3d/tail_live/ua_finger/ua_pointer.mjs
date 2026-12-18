// JOB L7b1, unit UA (2026-12-12): A COPY of her_3d/workflow/trial_L7b/reach/ptr_try2.mjs (sha256 75391f55..., ua_finger/copies.json)
// with ONE option added, opts.rule = "l7b" (marked "UA"); every other line is the trial's, byte for byte. No import, no
// Node-only call: the same file loads in a page's module Worker. With no option it is pa_finger/pa_pointer.mjs's pointer
// (gate UA1); with rule "l7b" it is the trial's third candidate (gate UA2, against trial_L7b/reach/all100_c3).
//
// WHAT rule "l7b" SETS (the plan's six parts, FINGER_RULE_PLAN.md "The rule"; each line names the trial's command-line flag of
// run_try2.mjs that set the same option in the trial's runs, run_all3.sh "C2" + "--vrow 700,800"):
//   helper    = (c) => c.name starts with "collar"   (--helper)        part 1
//   vmaxBehind = 1.0, tipBehind = true                (--vlow 1.0, --tipBehind)   part 2
//   hop = 0.03, hopAfter = 6                          (--hop 0.03; hopAfter was the harness's default 6)   part 3
//   reach = 64                                        (--reachAll 64; behindReach stays 0, as in the trial)   part 4
//   vmax = 2.5                                        (--vmax 2.5)      part 5
//   vrow = [700, 800], vrowLow = vmaxBehind = 1.0     (--vrow 700,800; vrowLow was not given: its default)   part 6
// An option given beside rule "l7b" overrides the rule's value for that option (the single options stay for the checks).
//
// THE SIX PARTS AS THE CODE DOES THEM (read line by line, 2026-12-12; units: solver units = room metres / 1.116, view depth
// in solver units along A1's camera axis, pixels = frame pixels of A1, 2048 x 1152, origin top left, centres at i + 0.5):
//   1. helper (buildStatic marks the collar's capsules; stopDepth(.., false); helperBack). Reads the set's lidCapsules
//      (named collar_*), the depth span's near/far at the pointer's pixel and the camera. The ray rule (the target clamped
//      to just before the first shape the capsule standing on the pointer's ray would touch, every shape inflated by the
//      finger's radius 0.00825 + the 2 mm margin) reads the room's shapes only (her and the chair). The place the finger
//      comes down at (the near side of the hair less r and 5 mm, limited by the room's shapes) is then walked back along
//      the ray until the whole capsule (tip there, axis 0.075 back to the eye) is clear of every collar capsule inflated
//      the same way; if that moved it (by more than 1e-9), a collar rod stands right in front of the hair there and the
//      old rule holds on that step (the target is limited to that place: helperFrontSteps). The target itself is walked
//      back out of the collar's volume the same way (helperSteps). The sub-moves, the push out and the sweep test read
//      every shape, the collar's included, as before: the capsule keeps out of the collar's own volume.
//   2. slow by the rim (vmaxBehind, tipBehind). A step is SLOW when the target (after part 1) lies behind the collar on
//      the pointer's ray (the first depth at which the capsule on that ray would touch ANY shape, collar included,
//      inflated by r + 2 mm, less 1e-4, is nearer than the target: "behind"), or else when the ray from the eye to the
//      tip where the last step left it (or where the finger comes down on this step) meets a collar capsule inflated by
//      r + 2 mm before the tip (by more than 1e-4). On a slow step the tip moves at most 1.0 solver units a second.
//      Both tests read the collar INFLATED by the finger's radius and the margin (0.01025 solver units), not the bare rods.
//   3. the lift (hop, hopAfter). After a step whose sub-moves were turned or blocked by a shape (stats.blockedSteps rose)
//      AND that ended further than 0.03 solver units from its target (stats.lag: the tip to the target after part 1, which
//      is the pointer's place on its ray limited by the shapes), a counter rises, else it is 0; at 6 the finger is taken
//      away (no capsule on that step) and comes down anew on the pointer's ray at the next step (as at a pointer-down).
//   4. letting go (reach). On every step the pointer's pixel is measured to the CENTRES of the depth span's 4 px cells
//      that hold the hair at rest (span.inside); further than 64 px from every centre there is no capsule, and the finger
//      comes down anew when the pointer is back within 64 px. (To a cell's centre, not its edge: at most 2.83 px nearer
//      the hair than "64 px from the cells" read to their edges.)
//   5. the top speed (vmax): 2.5 solver units a second in place of 4.
//   6. slower the lower (vrow, vrowLow). On a step that part 2 does not make slow, if the lower in the picture (the larger
//      y) of the pointer's row and the tip's row (the tip where the last step left it, projected with the camera's
//      forward and up axes; on a step where the finger comes down the tip is on the pointer's ray) is below row 700, the
//      cap is 2.5 + f (1.0 - 2.5), f = (y - 700) / 100, and f = 1 at row 800 and below.
// No fault was found in the added lines (state reset between strokes by setPath/reset and by a fresh pointer per run; no
// division that can be by zero with these numbers: (vrow[1] - vrow[0]) = 100, the eye-to-tip length > 0, wl > 0).
//
// JOB L7a, unit PA: A COPY of realtime/engine/sim/pointer.mjs (sha256 in pa_finger/copies.json); this line and sweepFree (marked PA REPAIR) are the only differences. At camera A1 it is handed pa_cam.mjs's camera (solver units), span/depth_span.json and the set's capsules + lidCapsules (pa_core.mjs pointerData); radius 0.00825 by opts.
// THE ORCHESTRATOR'S TRIAL FOR JOB L7b (2026-12-11): A COPY of tail_live/pa_finger/pa_pointer.mjs (sha256 8eb16c65...) with
// two options added, every changed place marked "L7b TRIAL". With neither option given it is that file's pointer.
//   opts.helper (capsule, index) -> true for a HELPER shape (the invisible rim collar): a thing the hair's solver keeps
//     the hair out of but that is not a thing in the room. The ray rule (the target is limited to just before the first
//     shape the ray meets) reads the other shapes only; the capsule still keeps out of every shape's volume, helpers
//     included (the sub-moves, the push out and the sweep test are unchanged and read every shape).
//   opts.hop (a length, solver units; 0 = off), opts.hopAfter (steps, 6): when opts.hopAfter steps in a row had their
//     move turned or blocked AND ended further than opts.hop from their target, the finger LIFTS: no capsule that step,
//     and it comes down anew on the pointer's ray at the next (as at a pointer-down).
//   opts.vmaxBehind (solver units a second; 0 = off): the tip's speed cap on a step whose target lies behind a helper on
//     its ray, that is where the finger has reached through the helper (in place of vmax, 4).
//   opts.behindReach (frame pixels; 0 = off): on such a step the finger exists only while the pointer is within this many
//     pixels of the hair's rest footprint (the span's cells that hold the hair); further out it LETS GO.
//   opts.reach (frame pixels; 0 = off): the same on EVERY step, helper or not: the finger exists only while the pointer is
//     within this many pixels of the hair's rest footprint.
//   opts.tipBehind (true / false): vmaxBehind also holds on a step at whose start the finger's own tip stands behind a
//     helper as the camera sees it, wherever the pointer has gone.
// Pointer -> kinematic capsule (Stage 1 sim harness). Node built-ins only, no allocation per step.
//
// A pointer path is a list of samples {t (s), x, y (picture px, 2048x1152), down (bool), depth (0..1, optional)}.
// While the pointer is down it is a capsule standing on the camera ray through its pixel:
//   - the tip sits at depth  near + depth * (far - near)  along that ray, where [near, far] is the REST hair's depth
//     span at that pixel (data.depthSpan, view depth in metres; filled smoothly outside the hair), so depth 0 touches
//     the hair's side facing the camera and 1 its far side (the offline finger used 0.45);
//   - the axis runs from the tip back towards the camera, `length` long (75 mm like the offline finger);
//   - radius 8 mm;
//   - the tip moves towards that target at most `vmax` (4 m/s) per second: a faster pointer leaves the capsule
//     lagging behind (the lag is reported).
// Pointer down: the capsule appears just in front of the hair (tip at near - r - 5 mm on the ray) and moves in at the
// speed cap. Pointer up: the capsule is gone at once.
//
// THE STOP (fix round; opts.stop, default true): a real finger pushing into the hair stops at her. The capsule never
// enters a static collider (data.capsules: her head, neck, back, the bow spheres, the chair and the lid; data.planes)
// inflated by the capsule radius plus `stopMargin` (2 mm):
//   1. the target is limited along its camera ray: its depth is clamped to just before the first depth at which the
//      capsule, standing on that ray, would touch a collider (an analytic ray / inflated-capsule hit);
//   2. the tip moves towards the clamped target in sub-moves of at most `subMove` (2 mm), each pushed back out of
//      any collider it would enter (it slides along a surface it meets side-on; it stays put where no free position
//      is found), still at most vmax per second along a straight chord - no teleport, the 4 m/s cap kept;
//   3. the step's end is taken back along that path until the straight sweep the solver sees (start and end
//      capsules linearly interpolated) also stays out, within half the margin.
// The spawn point is clamped the same way. opts.stop = false gives the round-1 pointer exactly.
//
// update(t0, t1) -> an array of 0 or 1 capsule {a0, b0, a1, b1, r}: the capsule at the step's start and end (the
// solver interface). The returned arrays and objects are reused by the next call: copy what you keep.

export function sampleDepthSpan(ds, px, py, out) {
  // bilinear in a grid whose cell centres are at x0 + (i + 0.5) * cell; clamped at the edges
  let fx = (px - ds.x0) / ds.cell - 0.5;
  let fy = (py - ds.y0) / ds.cell - 0.5;
  if (fx < 0) fx = 0; else if (fx > ds.nx - 1) fx = ds.nx - 1;
  if (fy < 0) fy = 0; else if (fy > ds.ny - 1) fy = ds.ny - 1;
  const i0 = Math.min(Math.floor(fx), ds.nx - 2), j0 = Math.min(Math.floor(fy), ds.ny - 2);
  const u = fx - i0, v = fy - j0;
  const k00 = j0 * ds.nx + i0, k10 = k00 + 1, k01 = k00 + ds.nx, k11 = k01 + 1;
  out[0] = (1 - v) * ((1 - u) * ds.near[k00] + u * ds.near[k10]) + v * ((1 - u) * ds.near[k01] + u * ds.near[k11]);
  out[1] = (1 - v) * ((1 - u) * ds.far[k00] + u * ds.far[k10]) + v * ((1 - u) * ds.far[k01] + u * ds.far[k11]);
  return out;
}

// world point on the ray through pixel (px, py) at view depth z
export function rayPoint(cam, px, py, z, out) {
  const sx = (px - cam.width / 2) / cam.focal;
  const sy = -(py - cam.height / 2) / cam.focal;
  for (let k = 0; k < 3; k++) out[k] = cam.eye[k] + z * (cam.forward[k] + sx * cam.right[k] + sy * cam.up[k]);
  return out;
}

function setCapsuleFromTip(cam, tip, L, a, b) {
  const dx = tip[0] - cam.eye[0], dy = tip[1] - cam.eye[1], dz = tip[2] - cam.eye[2];
  const n = Math.sqrt(dx * dx + dy * dy + dz * dz);
  b[0] = tip[0]; b[1] = tip[1]; b[2] = tip[2];
  a[0] = tip[0] - (dx / n) * L; a[1] = tip[1] - (dy / n) * L; a[2] = tip[2] - (dz / n) * L;
}

// ---------------------------------------------------------------------------------------------- static colliders ---
// The static set as flat arrays: C[7i..] = a, b, r; B[6i..] = the AABB inflated by r + R (R = finger r + margin).
function buildStatic(data, R, helper) {
  const caps = data.capsules || [];
  const n = caps.length;
  const C = new Float64Array(n * 7), B = new Float64Array(n * 6);
  const H = new Uint8Array(n);   // L7b TRIAL: 1 = a helper shape
  let nH = 0;
  for (let i = 0; i < n; i++) {
    const c = caps[i];
    for (let k = 0; k < 3; k++) {
      C[7 * i + k] = c.a[k]; C[7 * i + 3 + k] = c.b[k];
      const e = c.r + R;
      B[6 * i + k] = Math.min(c.a[k], c.b[k]) - e;
      B[6 * i + 3 + k] = Math.max(c.a[k], c.b[k]) + e;
    }
    C[7 * i + 6] = c.r;
    if (helper && helper(c, i)) { H[i] = 1; nH++; }
  }
  const HI = new Int32Array(nH);
  for (let i = 0, k = 0; i < n; i++) if (H[i]) HI[k++] = i;
  const planes = (data.planes || []).map((p) => ({ n: [p.n[0], p.n[1], p.n[2]], d: p.d }));
  return { n, C, B, H, HI, planes, cand: new Int32Array(n), nCand: 0 };
}

// first t > 0 along the ray ro + t*rd (rd unit) at which it enters capsule i inflated by R; Infinity if never
function rayCapsule(S, i, R, ox, oy, oz, dx, dy, dz) {
  const B = S.B, o6 = 6 * i;
  // slab test against the inflated AABB first
  let tmin = 0, tmax = Infinity;
  for (let k = 0; k < 3; k++) {
    const o = k === 0 ? ox : k === 1 ? oy : oz;
    const d = k === 0 ? dx : k === 1 ? dy : dz;
    const lo = B[o6 + k], hi = B[o6 + 3 + k];
    if (Math.abs(d) < 1e-15) {
      if (o < lo || o > hi) return Infinity;
    } else {
      let t1 = (lo - o) / d, t2 = (hi - o) / d;
      if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return Infinity;
    }
  }
  const C = S.C, o7 = 7 * i;
  const ax = C[o7], ay = C[o7 + 1], az = C[o7 + 2];
  const bax = C[o7 + 3] - ax, bay = C[o7 + 4] - ay, baz = C[o7 + 5] - az;
  const ra = C[o7 + 6] + R;
  const oax = ox - ax, oay = oy - ay, oaz = oz - az;
  const baba = bax * bax + bay * bay + baz * baz;
  let tCyl = Infinity;
  let capSide = 0; // 0 = a, 1 = b
  if (baba > 1e-18) {
    const bard = bax * dx + bay * dy + baz * dz;
    const baoa = bax * oax + bay * oay + baz * oaz;
    const rdoa = dx * oax + dy * oay + dz * oaz;
    const oaoa = oax * oax + oay * oay + oaz * oaz;
    const A = baba - bard * bard;
    const Bq = baba * rdoa - baoa * bard;
    const Cq = baba * oaoa - baoa * baoa - ra * ra * baba;
    if (A > 1e-18) {
      const h = Bq * Bq - A * Cq;
      if (h < 0) return Infinity; // misses the infinite cylinder, so the capsule too
      const t = (-Bq - Math.sqrt(h)) / A;
      const y = baoa + t * bard;
      if (y > 0 && y < baba) tCyl = t;
      else capSide = y <= 0 ? 0 : 1;
    } else {
      // ray parallel to the axis: the nearer cap
      capSide = bard > 0 ? 0 : 1;
    }
    if (tCyl < Infinity) return tCyl > 0 ? tCyl : Infinity;
  }
  // a sphere (or the cap the ray meets first)
  const cx = capSide === 0 ? ax : C[o7 + 3], cy = capSide === 0 ? ay : C[o7 + 4], cz = capSide === 0 ? az : C[o7 + 5];
  const ocx = ox - cx, ocy = oy - cy, ocz = oz - cz;
  const b = dx * ocx + dy * ocy + dz * ocz;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - ra * ra;
  const h = b * b - c;
  if (h < 0) return Infinity;
  const t = -b - Math.sqrt(h);
  return t > 0 ? t : Infinity;
}

// closest points of segments p1-q1 and p2-q2 (scratch arrays); writes c1, c2; returns the squared distance
function segSeg(p1, q1, p2, q2, c1, c2) {
  const d1x = q1[0] - p1[0], d1y = q1[1] - p1[1], d1z = q1[2] - p1[2];
  const d2x = q2[0] - p2[0], d2y = q2[1] - p2[1], d2z = q2[2] - p2[2];
  const rx = p1[0] - p2[0], ry = p1[1] - p2[1], rz = p1[2] - p2[2];
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;
  const EPS = 1e-18;
  if (a <= EPS && e <= EPS) { s = 0; t = 0; } else if (a <= EPS) {
    s = 0; t = f / e; t = t < 0 ? 0 : t > 1 ? 1 : t;
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= EPS) { t = 0; s = -c / a; s = s < 0 ? 0 : s > 1 ? 1 : s; } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const den = a * e - b * b;
      if (den > EPS) { s = (b * f - c * e) / den; s = s < 0 ? 0 : s > 1 ? 1 : s; } else s = 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = -c / a; s = s < 0 ? 0 : s > 1 ? 1 : s; } else if (t > 1) { t = 1; s = (b - c) / a; s = s < 0 ? 0 : s > 1 ? 1 : s; }
    }
  }
  c1[0] = p1[0] + d1x * s; c1[1] = p1[1] + d1y * s; c1[2] = p1[2] + d1z * s;
  c2[0] = p2[0] + d2x * t; c2[1] = p2[1] + d2y * t; c2[2] = p2[2] + d2z * t;
  const dx = c1[0] - c2[0], dy = c1[1] - c2[1], dz = c1[2] - c2[2];
  return dx * dx + dy * dy + dz * dz;
}

// UA: the options rule "l7b" stands for (see the header); an option given beside the rule overrides its value.
function ruleOptions(opts) {
  if (opts.rule === undefined || opts.rule === null) return opts;
  if (opts.rule !== "l7b") throw new Error("pointer: unknown rule " + opts.rule);
  const L7B = { helper: (c) => c.name.startsWith("collar"), vmaxBehind: 1.0, tipBehind: true, hop: 0.03, hopAfter: 6, reach: 64, vmax: 2.5, vrow: [700, 800] };
  for (const k of Object.keys(opts)) if (opts[k] !== undefined) L7B[k] = opts[k];   // an undefined option does not clear the rule's
  return L7B;
}

export function createPointer(data, optsIn = {}) {
  const opts = ruleOptions(optsIn);   // UA
  const cam = data.camera;
  const ds = data.depthSpan;
  if (!ds) throw new Error("pointer: data.depthSpan missing (depth_span.json)");
  const r = opts.radius ?? 0.008;
  const L = opts.length ?? 0.075;
  const vmax = opts.vmax ?? 4.0;
  const depthDefault = opts.depth ?? 0.45;
  const stop = opts.stop ?? true;
  const margin = opts.stopMargin ?? 0.002;
  const subMove = opts.subMove ?? 0.002;
  const R = r + margin;
  const helper = opts.helper ?? null;   // L7b TRIAL
  const hop = opts.hop ?? 0;            // L7b TRIAL
  const hopAfter = opts.hopAfter ?? 6;  // L7b TRIAL: the lift needs this many steps in a row turned or blocked and far
  const vmaxBehind = opts.vmaxBehind ?? 0;   // L7b TRIAL: the tip's speed cap on a step whose target lies behind a helper on its ray (0 = vmax)
  const behindReach = opts.behindReach ?? 0; // L7b TRIAL: behind a helper the finger exists only within this many pixels of the hair's rest footprint (0 = off)
  let behind = false;
  // the centres of the span's cells that hold the hair at rest (the footprint), for behindReach
  const tipBehindOn = !!opts.tipBehind;      // L7b TRIAL: vmaxBehind also while the finger's own tip stands behind a helper
  const reach = opts.reach ?? 0;             // L7b TRIAL: on EVERY step the finger exists only within this many pixels of the hair's rest footprint (0 = off)
  const vrow = opts.vrow ?? null;            // L7b TRIAL 2: [y0, y1] frame rows: the speed cap falls from vmax at y0 to vrowLow at y1 (null = off)
  const vrowLow = opts.vrowLow ?? (vmaxBehind > 0 ? vmaxBehind : vmax);   // L7b TRIAL 2
  let FOOT = null;
  if (behindReach > 0 || reach > 0) {
    const l = [];
    for (let j = 0; j < ds.ny; j++) for (let i = 0; i < ds.nx; i++) if (ds.inside[j * ds.nx + i]) l.push(ds.x0 + (i + 0.5) * ds.cell, ds.y0 + (j + 0.5) * ds.cell);
    FOOT = Float64Array.from(l);
  }
  function footDist(px, py) {
    let best = Infinity;
    for (let q = 0; q < FOOT.length; q += 2) { const dx = FOOT[q] - px, dy = FOOT[q + 1] - py, d = dx * dx + dy * dy; if (d < best) best = d; }
    return Math.sqrt(best);
  }
  const S = stop ? buildStatic(data, R, helper) : null;
  const hp = new Float64Array(3), ha = new Float64Array(3), hb = new Float64Array(3);   // L7b TRIAL scratch
  let stuck = 0;
  const cap = { a0: [0, 0, 0], b0: [0, 0, 0], a1: [0, 0, 0], b1: [0, 0, 0], r };
  const one = [cap];
  const none = [];
  const tip = new Float64Array(3);
  const target = new Float64Array(3);
  const span = new Float64Array(2);
  const tgt = new Float64Array(3); // px, py, depth
  // stop scratch (allocated once)
  const MAXH = 64;
  const hist = new Float64Array(3 * (MAXH + 1));
  const cur = new Float64Array(3), prop = new Float64Array(3), start = new Float64Array(3);
  const fa = new Float64Array(3), fb = new Float64Array(3), fa0 = new Float64Array(3), fb0 = new Float64Array(3);
  const ca = new Float64Array(3), cb = new Float64Array(3), c1 = new Float64Array(3), c2 = new Float64Array(3);
  const pen = new Float64Array(4); // depth, normal
  const sa = new Float64Array(3), sb = new Float64Array(3), s0 = new Float64Array(3);
  let samples = [];
  let si = 0;
  let active = false;
  const stats = {
    maxLag: 0, lag: 0, steps: 0, activeSteps: 0,
    // the stop: steps whose target was clamped, the largest clamp (m), steps where a sub-move was deflected or
    // blocked, steps whose end was taken back for the sweep, the smallest clearance of a reported capsule (m, without
    // the margin; Infinity when it never came near), the largest tip move per step (m)
    stoppedSteps: 0, maxClamp: 0, blockedSteps: 0, sweepBackSteps: 0, minClearance: Infinity, maxStepMove: 0,
    // L7b TRIAL: steps whose target was taken back out of a helper's volume, the largest such (view depth), steps where
    // the place in front of the hair was itself inside a helper's reach (the old rule then holds there), rays with no
    // free place at all, lifts
    helperSteps: 0, maxHelperBack: 0, helperFrontSteps: 0, helperNoFree: 0, hops: 0, behindSteps: 0, letGo: 0, tipBehindSteps: 0,
    rowSteps: 0,   // L7b TRIAL 2: steps whose cap the row lowered
  };

  function targetAt(t) {
    // advance the cursor: samples[si].t <= t < samples[si+1].t
    while (si + 1 < samples.length && samples[si + 1].t <= t) si++;
    const s0 = samples[si];
    if (!s0 || t < s0.t || !s0.down) return false;
    const s1 = samples[si + 1];
    if (!s1 || !s1.down) {
      tgt[0] = s0.x; tgt[1] = s0.y; tgt[2] = s0.depth ?? depthDefault;
      return true;
    }
    const f = (t - s0.t) / (s1.t - s0.t);
    tgt[0] = s0.x + f * (s1.x - s0.x);
    tgt[1] = s0.y + f * (s1.y - s0.y);
    const d0 = s0.depth ?? depthDefault, d1 = s1.depth ?? depthDefault;
    tgt[2] = d0 + f * (d1 - d0);
    return true;
  }

  // view depth at which the capsule standing on the ray through (px, py) first touches the inflated colliders
  // L7b TRIAL: withHelpers false leaves the helper shapes out of the ray rule
  function stopDepth(px, py, withHelpers = true) {
    const sx = (px - cam.width / 2) / cam.focal, sy = -(py - cam.height / 2) / cam.focal;
    let wx = cam.forward[0] + sx * cam.right[0] + sy * cam.up[0];
    let wy = cam.forward[1] + sx * cam.right[1] + sy * cam.up[1];
    let wz = cam.forward[2] + sx * cam.right[2] + sy * cam.up[2];
    const wl = Math.sqrt(wx * wx + wy * wy + wz * wz);
    wx /= wl; wy /= wl; wz /= wl;
    const ox = cam.eye[0], oy = cam.eye[1], oz = cam.eye[2];
    let best = Infinity;
    for (let i = 0; i < S.n; i++) {
      if (!withHelpers && S.H[i]) continue;
      const t = rayCapsule(S, i, R, ox, oy, oz, wx, wy, wz);
      if (t < best) best = t;
    }
    for (let i = 0; i < S.planes.length; i++) {
      const p = S.planes[i];
      const nd = p.n[0] * wx + p.n[1] * wy + p.n[2] * wz;
      const no = p.n[0] * ox + p.n[1] * oy + p.n[2] * oz - p.d;
      if (nd < 0 && no >= R) { const t = (R - no) / nd; if (t > 0 && t < best) best = t; }
    }
    return best / wl; // distance along the ray -> view depth
  }

  // L7b TRIAL. The largest view depth <= z at which the capsule standing on the ray through (px, py) (tip at that depth,
  // axis L back towards the camera) is clear of every HELPER shape inflated by R; z itself when it is clear there; -1 when
  // no place on the ray before z is clear. It walks back: at a place that is d inside a shape no place nearer than d can
  // be clear (the clearance changes no faster than the capsule moves), so it steps back by d + 0.1 mm until clear.
  function helperBack(px, py, z) {
    const HI = S.HI;
    if (!HI.length) return z;
    const sx = (px - cam.width / 2) / cam.focal, sy = -(py - cam.height / 2) / cam.focal;
    const wx = cam.forward[0] + sx * cam.right[0] + sy * cam.up[0];
    const wy = cam.forward[1] + sx * cam.right[1] + sy * cam.up[1];
    const wz = cam.forward[2] + sx * cam.right[2] + sy * cam.up[2];
    const wl = Math.sqrt(wx * wx + wy * wy + wz * wz);
    const C = S.C, B = S.B;
    for (let it = 0; it < 6000; it++) {
      if (!(z > 0.02)) return -1;
      rayPoint(cam, px, py, z, hp);
      setCapsuleFromTip(cam, hp, L, ha, hb);
      const x0 = Math.min(ha[0], hb[0]), x1 = Math.max(ha[0], hb[0]);
      const y0 = Math.min(ha[1], hb[1]), y1 = Math.max(ha[1], hb[1]);
      const z0 = Math.min(ha[2], hb[2]), z1 = Math.max(ha[2], hb[2]);
      let deep = -Infinity;
      for (let q = 0; q < HI.length; q++) {
        const i = HI[q], o = 6 * i;
        // B is the shape's box grown by its radius + R: a capsule axis outside it is clear of the shape
        if (x1 < B[o] || x0 > B[o + 3] || y1 < B[o + 1] || y0 > B[o + 4] || z1 < B[o + 2] || z0 > B[o + 5]) continue;
        const o7 = 7 * i;
        ca[0] = C[o7]; ca[1] = C[o7 + 1]; ca[2] = C[o7 + 2]; cb[0] = C[o7 + 3]; cb[1] = C[o7 + 4]; cb[2] = C[o7 + 5];
        const p = C[o7 + 6] + R - Math.sqrt(segSeg(ha, hb, ca, cb, c1, c2));
        if (p > deep) deep = p;
      }
      if (deep <= 0) return z;
      z -= (deep + 1e-4) / wl;
    }
    return -1;
  }

  // L7b TRIAL (opts.tipBehind): does a helper stand between the camera and the finger's own tip? (the ray from the eye to
  // the tip meets a helper inflated by R before the tip)
  function tipBehindHelper() {
    const HI = S.HI;
    if (!HI.length) return false;
    const ox = cam.eye[0], oy = cam.eye[1], oz = cam.eye[2];
    let wx = tip[0] - ox, wy = tip[1] - oy, wz = tip[2] - oz;
    const d = Math.sqrt(wx * wx + wy * wy + wz * wz);
    wx /= d; wy /= d; wz /= d;
    for (let q = 0; q < HI.length; q++) { if (rayCapsule(S, HI[q], R, ox, oy, oz, wx, wy, wz) < d - 1e-4) return true; }
    return false;
  }

  // colliders whose inflated box meets the box of the capsule with tip p (axis back to the camera) grown by h
  function gather(p, h) {
    setCapsuleFromTip(cam, p, L, ca, cb);
    const x0 = Math.min(ca[0], cb[0]) - h, x1 = Math.max(ca[0], cb[0]) + h;
    const y0 = Math.min(ca[1], cb[1]) - h, y1 = Math.max(ca[1], cb[1]) + h;
    const z0 = Math.min(ca[2], cb[2]) - h, z1 = Math.max(ca[2], cb[2]) + h;
    let n = 0;
    const B = S.B;
    for (let i = 0; i < S.n; i++) {
      const o = 6 * i;
      if (x1 < B[o] || x0 > B[o + 3] || y1 < B[o + 1] || y0 > B[o + 4] || z1 < B[o + 2] || z0 > B[o + 5]) continue;
      S.cand[n++] = i;
    }
    S.nCand = n;
  }

  // deepest penetration of the segment a-b, radius rr, into the candidates: pen[0] = depth (<= 0: clear by -depth),
  // pen[1..3] = the unit normal pushing it out
  function deepest(a, b, rr) {
    let best = -Infinity;
    const C = S.C;
    for (let q = 0; q < S.nCand; q++) {
      const i = S.cand[q], o = 7 * i;
      ca[0] = C[o]; ca[1] = C[o + 1]; ca[2] = C[o + 2]; cb[0] = C[o + 3]; cb[1] = C[o + 4]; cb[2] = C[o + 5];
      const d2 = segSeg(a, b, ca, cb, c1, c2);
      const d = Math.sqrt(d2);
      const p = C[o + 6] + rr - d;
      if (p > best) {
        best = p;
        if (d > 1e-9) { pen[1] = (c1[0] - c2[0]) / d; pen[2] = (c1[1] - c2[1]) / d; pen[3] = (c1[2] - c2[2]) / d; } else {
          // axes cross: push towards the camera
          const ex = cam.eye[0] - b[0], ey = cam.eye[1] - b[1], ez = cam.eye[2] - b[2];
          const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
          pen[1] = ex / el; pen[2] = ey / el; pen[3] = ez / el;
        }
      }
    }
    for (let i = 0; i < S.planes.length; i++) {
      const pl = S.planes[i];
      const da = pl.n[0] * a[0] + pl.n[1] * a[1] + pl.n[2] * a[2] - pl.d;
      const db = pl.n[0] * b[0] + pl.n[1] * b[1] + pl.n[2] * b[2] - pl.d;
      const p = rr - Math.min(da, db);
      if (p > best) { best = p; pen[1] = pl.n[0]; pen[2] = pl.n[1]; pen[3] = pl.n[2]; }
    }
    pen[0] = best;
    return best;
  }

  // push the capsule whose tip is p out of the inflated colliders; false when no free position was found
  function resolve(p) {
    for (let it = 0; it < 6; it++) {
      setCapsuleFromTip(cam, p, L, fa, fb);
      const d = deepest(fa, fb, R);
      if (d <= 0) return true;
      const s = d + 1e-6;
      p[0] += pen[1] * s; p[1] += pen[2] * s; p[2] += pen[3] * s;
    }
    setCapsuleFromTip(cam, p, L, fa, fb);
    return deepest(fa, fb, R) <= 0;
  }

  function freeAt(p) {
    setCapsuleFromTip(cam, p, L, fa, fb);
    return deepest(fa, fb, R) <= 0;
  }

  // the straight sweep the solver sees (both ends linearly interpolated) stays out within half the margin
  // PA REPAIR (L7a, round 2): the earlier test looked only every subMove (2 mm) along the sweep and not at all inside a
  // move under 2 mm, so the sweep could pass nearer than half the margin between its samples (PA3, round 1: 6.4 um short
  // at 18 places). This test covers the WHOLE sweep (conservative advancement): every point of the interpolated segment
  // moves at most LIP = max(|a1 - a0|, |b1 - b0|) per unit of u, so its clearance (distance to the colliders less their
  // radius and rr) falls at most LIP per unit of u; from a place u with clearance c > 0 no place before u + c / LIP can
  // touch. It steps so from u = 0 until u reaches 1 (free) or a clearance is under 2e-9 (not free) or 100000 places were
  // needed (not free). No number of the pointer changes (margin, subMove, rr = r + margin / 2 as before).
  function sweepFree(p0, p1) {
    setCapsuleFromTip(cam, p0, L, fa0, fb0);
    setCapsuleFromTip(cam, p1, L, fa, fb);
    const rr = r + 0.5 * margin;
    const ax = fa[0] - fa0[0], ay = fa[1] - fa0[1], az = fa[2] - fa0[2];
    const bx = fb[0] - fb0[0], by = fb[1] - fb0[1], bz = fb[2] - fb0[2];
    const lip = Math.max(Math.sqrt(ax * ax + ay * ay + az * az), Math.sqrt(bx * bx + by * by + bz * bz)) * (1 + 1e-9);
    let u = 0;
    for (let it = 0; it < 100000; it++) {
      for (let c = 0; c < 3; c++) { sa[c] = fa0[c] + u * (fa[c] - fa0[c]); sb[c] = fb0[c] + u * (fb[c] - fb0[c]); }
      const clear = -deepest(sa, sb, rr);
      if (!(clear > 2e-9)) return false;
      if (u >= 1 || lip === 0) return true;
      u += (clear - 1e-9) / lip;
      if (u > 1) u = 1;
    }
    return false;
  }

  function sweepOkAt(j) {
    cur[0] = hist[3 * j]; cur[1] = hist[3 * j + 1]; cur[2] = hist[3 * j + 2];
    return sweepFree(s0, cur);
  }

  function moveStopped(maxMove) {
    for (let c = 0; c < 3; c++) { cur[c] = tip[c]; hist[c] = tip[c]; }
    let nh = 0;
    gather(tip, maxMove + 0.005);
    let remaining = maxMove, blocked = false;
    while (remaining > 1e-12 && nh < MAXH) {
      const dx = target[0] - cur[0], dy = target[1] - cur[1], dz = target[2] - cur[2];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < 1e-9) break;
      const s = Math.min(subMove, remaining, dist);
      prop[0] = cur[0] + (dx / dist) * s; prop[1] = cur[1] + (dy / dist) * s; prop[2] = cur[2] + (dz / dist) * s;
      setCapsuleFromTip(cam, prop, L, fa, fb);
      if (deepest(fa, fb, R) > 0) {
        blocked = true;
        if (!resolve(prop)) break;
        let mx = prop[0] - cur[0], my = prop[1] - cur[1], mz = prop[2] - cur[2];
        const mv = Math.sqrt(mx * mx + my * my + mz * mz);
        if (mv > s * (1 + 1e-9)) {
          const k = s / mv;
          prop[0] = cur[0] + mx * k; prop[1] = cur[1] + my * k; prop[2] = cur[2] + mz * k;
          if (!freeAt(prop)) break;
          mx *= k; my *= k; mz *= k;
        }
        if (Math.sqrt(mx * mx + my * my + mz * mz) < 1e-6) break; // pushed back where it was: pressed against her
      }
      remaining -= s;
      cur[0] = prop[0]; cur[1] = prop[1]; cur[2] = prop[2];
      nh++;
      hist[3 * nh] = cur[0]; hist[3 * nh + 1] = cur[1]; hist[3 * nh + 2] = cur[2];
    }
    if (blocked) stats.blockedSteps++;
    // the end the solver's straight sweep allows (hist[0] = the start, always allowed)
    // (the end itself first; else a bisection between the start, free, and the farthest end: it returns a position
    // whose own sweep was checked free)
    s0[0] = hist[0]; s0[1] = hist[1]; s0[2] = hist[2];
    let k = nh;
    if (k > 0 && !sweepOkAt(k)) {
      let lo = 0, hi = k; // lo free (the start), hi not
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (sweepOkAt(mid)) lo = mid; else hi = mid;
      }
      k = lo;
    }
    if (k < nh) stats.sweepBackSteps++;
    tip[0] = hist[3 * k]; tip[1] = hist[3 * k + 1]; tip[2] = hist[3 * k + 2];
  }

  return {
    radius: r, length: L, vmax, stop, stopMargin: margin, stats,
    setPath(list) {
      samples = list;
      this.reset();
    },
    reset() {
      si = 0;
      active = false;
      stats.maxLag = 0; stats.lag = 0; stats.steps = 0; stats.activeSteps = 0;
      stats.stoppedSteps = 0; stats.maxClamp = 0; stats.blockedSteps = 0; stats.sweepBackSteps = 0;
      stats.minClearance = Infinity; stats.maxStepMove = 0;
      stats.helperSteps = 0; stats.maxHelperBack = 0; stats.helperFrontSteps = 0; stats.helperNoFree = 0; stats.hops = 0; stats.behindSteps = 0; stats.letGo = 0; stats.tipBehindSteps = 0;   // L7b TRIAL
      stats.rowSteps = 0;   // L7b TRIAL 2
      stuck = 0; behind = false;
    },
    isDown() {
      return active;
    },
    update(t0, t1) {
      stats.steps++;
      const down = targetAt(t1);
      if (!down) {
        active = false;
        stats.lag = 0;
        return none;
      }
      sampleDepthSpan(ds, tgt[0], tgt[1], span);
      let zT = span[0] + tgt[2] * (span[1] - span[0]);
      let zS = Infinity;
      const zFront = span[0] - r - 0.005;   // where the finger comes down: just in front of the hair
      if (stop) {
        const useH = S.HI.length > 0;   // L7b TRIAL (with no helper named this block is the original's)
        zS = stopDepth(tgt[0], tgt[1], !useH) - 1e-4;
        if (useH) {
          // the place in front of the hair, limited by the room's shapes, then taken back out of the helpers' volume
          const zA = zFront < zS ? zFront : zS;
          let zAf = helperBack(tgt[0], tgt[1], zA);
          if (zAf < 0) { stats.helperNoFree++; const zAll = stopDepth(tgt[0], tgt[1], true) - 1e-4; zAf = zA < zAll ? zA : zAll; }
          if (zAf < zA - 1e-9) {
            // a helper stands right in front of the hair on this ray: the finger stays in front of it (the old rule here)
            stats.helperFrontSteps++;
            zS = zAf;
          }
        }
        if (zT > zS) {
          if (zT - zS > stats.maxClamp) stats.maxClamp = zT - zS;
          stats.stoppedSteps++;
          zT = zS;
        }
        behind = false;
        if (useH) {
          const zH = helperBack(tgt[0], tgt[1], zT);
          if (zH >= 0 && zH < zT) { stats.helperSteps++; if (zT - zH > stats.maxHelperBack) stats.maxHelperBack = zT - zH; zT = zH; }
          // the target lies behind a helper on its ray: the finger has reached through it (the old rule would have stopped it)
          if (vmaxBehind > 0 || behindReach > 0) { behind = stopDepth(tgt[0], tgt[1], true) - 1e-4 < zT; if (behind) stats.behindSteps++; }
        }
      }
      // L7b TRIAL: where the finger would reach through a helper it exists only near the hair's rest footprint: a pointer
      // that leaves the hair there LETS GO (no capsule), and the finger comes down anew when the pointer is back on the
      // hair or no longer behind the helper
      // (opts.reach: the same on every step, with its own, larger distance: the finger cannot carry the hair far from where it hangs)
      const fd = reach > 0 || (behind && behindReach > 0) ? footDist(tgt[0], tgt[1]) : 0;
      if ((reach > 0 && fd > reach) || (behind && behindReach > 0 && fd > behindReach)) {
        if (active) stats.letGo++;
        active = false; stuck = 0; stats.lag = 0;
        return none;
      }
      rayPoint(cam, tgt[0], tgt[1], zT, target);
      if (!active) {
        let z0 = zFront;
        if (z0 > zS) z0 = zS;
        rayPoint(cam, tgt[0], tgt[1], z0, tip);
        setCapsuleFromTip(cam, tip, L, cap.a1, cap.b1);
        active = true;
        stuck = 0;   // L7b TRIAL
      }
      // the capsule at the step start = where it ended last step
      for (let k = 0; k < 3; k++) { cap.a0[k] = cap.a1[k]; cap.b0[k] = cap.b1[k]; }
      // L7b TRIAL: the lower cap holds while the target lies behind a helper, and (opts.tipBehind) while the finger's own
      // tip still stands behind one: a finger left behind by the pointer does not whip out from under the helper
      let slow = behind && vmaxBehind > 0;
      if (!slow && vmaxBehind > 0 && tipBehindOn && stop && tipBehindHelper()) { slow = true; stats.tipBehindSteps++; }
      let vcap = slow ? vmaxBehind : vmax;
      // L7b TRIAL 2 (opts.vrow = [y0, y1]): the cap falls with the picture's row, from vmax at row y0 and above it to
      // vrowLow at row y1 and below it, straight between; the row is the lower in the picture (the larger y) of the
      // pointer's own and the tip's (the tip where the last step left it, seen from the camera; a finger that comes
      // down on this step has its tip on the pointer's ray). Frame pixels of A1.
      if (vrow && !slow) {
        const ex = tip[0] - cam.eye[0], ey = tip[1] - cam.eye[1], ez = tip[2] - cam.eye[2];
        const zf = ex * cam.forward[0] + ey * cam.forward[1] + ez * cam.forward[2];
        const ty = cam.height / 2 - cam.focal * (ex * cam.up[0] + ey * cam.up[1] + ez * cam.up[2]) / zf;
        const y = ty > tgt[1] ? ty : tgt[1];
        if (y > vrow[0]) {
          const f = y >= vrow[1] ? 1 : (y - vrow[0]) / (vrow[1] - vrow[0]);
          vcap = vmax + f * (vrowLow - vmax);
          stats.rowSteps++;
        }
      }
      const maxMove = vcap * (t1 - t0);
      const px0 = tip[0], py0 = tip[1], pz0 = tip[2];
      if (!stop) {
        const dx = target[0] - tip[0], dy = target[1] - tip[1], dz = target[2] - tip[2];
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist > maxMove) {
          const s = maxMove / dist;
          tip[0] += dx * s; tip[1] += dy * s; tip[2] += dz * s;
          stats.lag = dist - maxMove;
        } else {
          tip[0] = target[0]; tip[1] = target[1]; tip[2] = target[2];
          stats.lag = 0;
        }
      } else {
        const bl0 = stats.blockedSteps;   // L7b TRIAL
        moveStopped(maxMove);
        const dx = target[0] - tip[0], dy = target[1] - tip[1], dz = target[2] - tip[2];
        stats.lag = Math.sqrt(dx * dx + dy * dy + dz * dz);
        // L7b TRIAL: the lift
        if (hop > 0) {
          if (stats.blockedSteps > bl0 && stats.lag > hop) stuck++; else stuck = 0;
          if (stuck >= hopAfter) {
            active = false; stuck = 0; stats.hops++; stats.lag = 0;
            return none;
          }
        }
        // clearance of the reported capsule (without the margin)
        setCapsuleFromTip(cam, tip, L, fa, fb);
        gather(tip, 0.02);
        const c = -deepest(fa, fb, r);
        if (c < stats.minClearance) stats.minClearance = c;
      }
      const mx = tip[0] - px0, my = tip[1] - py0, mz = tip[2] - pz0;
      const mv = Math.sqrt(mx * mx + my * my + mz * mz);
      if (mv > stats.maxStepMove) stats.maxStepMove = mv;
      if (stats.lag > stats.maxLag) stats.maxLag = stats.lag;
      setCapsuleFromTip(cam, tip, L, cap.a1, cap.b1);
      stats.activeSteps++;
      return one;
    },
  };
}

// A recorded capsule track {rate (Hz), t0 (s), frames: [null | {a:[3], b:[3]}], r}: the offline finger. The capsule
// at time t is interpolated between the two samples around it; it exists only where both samples exist. Raw tracks are
// NOT stopped at the colliders (the 'born inside' scenarios use them on purpose).
export function createCapsuleTrack(track) {
  const cap = { a0: [0, 0, 0], b0: [0, 0, 0], a1: [0, 0, 0], b1: [0, 0, 0], r: track.r };
  const one = [cap];
  const none = [];
  const stats = { steps: 0, activeSteps: 0, maxLag: 0, lag: 0 };
  function at(t, a, b) {
    const u = (t - (track.t0 || 0)) * track.rate;
    const i = Math.floor(u);
    if (i < 0 || i + 1 >= track.frames.length) return false;
    const f0 = track.frames[i], f1 = track.frames[i + 1];
    if (!f0 || !f1) return false;
    const w = u - i;
    for (let k = 0; k < 3; k++) {
      a[k] = f0.a[k] + w * (f1.a[k] - f0.a[k]);
      b[k] = f0.b[k] + w * (f1.b[k] - f0.b[k]);
    }
    return true;
  }
  return {
    radius: track.r, stats,
    reset() { stats.steps = 0; stats.activeSteps = 0; },
    isDown() { return false; },
    update(t0, t1) {
      stats.steps++;
      const ok1 = at(t1, cap.a1, cap.b1);
      if (!ok1) return none;
      if (!at(t0, cap.a0, cap.b0)) {
        for (let k = 0; k < 3; k++) { cap.a0[k] = cap.a1[k]; cap.b0[k] = cap.b1[k]; }
      }
      stats.activeSteps++;
      return one;
    },
  };
}

// no input at all
export function createNoInput() {
  const none = [];
  return { stats: { steps: 0, activeSteps: 0, maxLag: 0, lag: 0 }, reset() {}, isDown() { return false; }, update() { return none; } };
}
