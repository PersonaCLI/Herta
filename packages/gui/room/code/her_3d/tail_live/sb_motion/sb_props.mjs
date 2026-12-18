// SB (job L7c), step 9: THE ONE MODULE FOR THE PAGE. Own code; it imports only its own folder's modules (sb_math,
// sb_bodies, sb_gimbal, sb_rotors, sb_hold, sb_chain, sb_pick, sb_sleep); no Node-only call, no clock, no Math.random;
// plain arrays of float64; a fixed step and a fixed order of operations. SC imports this file unchanged.
//
// UNITS. Lengths room metres; angles radians; time seconds of MODULE TIME; pointer positions frame pixels of camera A1
// (2048 x 1152, x to the right, y down, row 0 at the top; a position, not a pixel index).
// TIME. Frame k (k = 0, 1, 2, ...) covers module time [4k/240, (4k+4)/240): four sub-steps of h = 1/240 s, sub-step i
// starting at (4k+i)/240 (computed so, never accumulated). step() advances exactly one frame.
// POINTER. addSample({t, x, y, down}) with t in module seconds, in increasing t. The answer for frame k depends only on
// the samples with t <= (4k+4)/240 (the frame's end): the pointer at a time t is the line between the two samples
// around t when both are within the frame's end, else the last sample at or before the frame's end held. Whether the
// pointer is down at a sub-step is the down of the last sample with t <= the sub-step's start. A pointer-down (a
// sub-step where it is down and was not down at the sub-step before) takes a part (sb_pick.mjs) at the position of
// the first sample of that down run; a release frees it at the first sub-step where it is up.
// THE HOLD. The point taken keeps its offset from the pointer: where the pointer wants it = g0 + (P(t) - P_down), g0
// the point's screen place at the pointer-down. A ring or rotor: sb_hold.mjs's damped least squares (the trial's
// derivHeld). The chain: the particle taken (a bead's centre, or the drop's centre of mass for the cap or the drop)
// is moved to X0 + (Q(P(t)) - Q(P_down)), Q = the pointer's ray met with the vertical plane through X0 that faces
// the camera (normal = the camera's forward made level), clamped to its reach and kept out of the lamp's shapes.
// A thing at rest that is held is stepped only from the first sub-step where P(t) differs from P_down; so a tap, and
// a pointer-down that takes nothing, leave every state byte unchanged.
import { makeCamera, project, rayDir, sub3, add3, scl3, dot3, rot4, tr4, mul44 } from "./sb_math.mjs";
import { bodyInertias } from "./sb_bodies.mjs";
import { createGimbal } from "./sb_gimbal.mjs";
import { createRotors, ROTOR_NAMES } from "./sb_rotors.mjs";
import { createChain, CHAIN } from "./sb_chain.mjs";
import { pickParts, buildPickScene, pickAt } from "./sb_pick.mjs";
import { createSleep, sleepTick, wake, SLEEP } from "./sb_sleep.mjs";

export const PROPS_VERSION = "sb-props-1";
export const H = 1 / 240;
export const THINGS = ["shelf", "desk", "armillary", "lamp"];

export function createProps(spec) {
  const cam = makeCamera(spec.camera);
  const IN = bodyInertias(spec);
  const G = { shelf: createGimbal(spec, "shelf", IN, cam), desk: createGimbal(spec, "desk", IN, cam) };
  const R = createRotors(spec, IN, cam);
  const C = createChain(spec, IN, { plunger: true, shapes: true });
  const parts = pickParts(spec);
  const fl = Math.sqrt(cam.f[0] * cam.f[0] + cam.f[1] * cam.f[1]);
  const fh = [cam.f[0] / fl, cam.f[1] / fl, 0];

  // state
  const Y = { shelf: [...G.shelf.rest, 0, 0, 0], desk: [...G.desk.rest, 0, 0, 0] };
  const A = [[R.rest[0], 0], [R.rest[1], 0], [R.rest[2], 0]];
  const sleep = { shelf: createSleep(), desk: createSleep(), armillary: createSleep(), lamp: createSleep() };
  const sw = { armed: true, clicks: [] };
  const samples = [];
  let frame = 0, cur = -1, prevDown = false;
  let hold = null; // { thing, body, kind: "gimbal"|"rotor"|"chain", k|r|j, pb, g0, pDown, X0, QDown, moved }
  let diag = null;

  // the pointer
  function addSample(s) {
    if (samples.length > 0 && !(s.t >= samples[samples.length - 1].t)) throw new Error("sb_props: samples out of order");
    samples.push({ t: s.t, x: s.x, y: s.y, down: !!s.down });
  }
  function lastAtOrBefore(t) {
    // index of the last sample with sample.t <= t (-1 if none); samples are in order
    let lo = 0, hi = samples.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (samples[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  }
  let frameEnd = 0, endIdx = -1;
  function pointerAt(t) {
    if (endIdx < 0) return null;
    const i = lastAtOrBefore(t < frameEnd ? t : frameEnd);
    if (i < 0) return [samples[0].x, samples[0].y];
    const a = samples[i];
    if (i + 1 <= endIdx && a.t < t) {
      const b = samples[i + 1];
      const u = (t - a.t) / (b.t - a.t);
      return [a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u];
    }
    return [a.x, a.y];
  }
  function want(t) { const P = pointerAt(t); return [hold.g0[0] + (P[0] - hold.pDown[0]), hold.g0[1] + (P[1] - hold.pDown[1])]; }
  function planeQ(P) {
    // the pointer's ray met with the vertical plane through X0 facing the camera
    const d = rayDir(cam, P[0], P[1]);
    const s = dot3(sub3(hold.X0, cam.eye), fh) / dot3(d, fh);
    return add3(cam.eye, scl3(d, s));
  }

  // the bodies' world matrices, composed exactly as sa_room/spec/pose.mjs bodyMatrices composes them
  function saState() {
    const beads = [];
    for (let i = 0; i < C.n - 1; i++) beads.push(C.S.x[i].slice());
    return { shelf: Y.shelf.slice(0, 3), desk: Y.desk.slice(0, 3), armillary: [A[0][0], A[1][0], A[2][0]], chain: { beads, drop: C.dropMatrix() } };
  }
  function bodyMatrices() {
    const st = saState(), out = {};
    for (const b of spec.bodies) {
      let M;
      if (b.kind === "fixed") M = b.world.map((r) => r.slice());
      else if (b.kind === "joint") {
        const j = b.joint, o = j.origin;
        M = mul44(out[b.parent], mul44(tr4(o), mul44(rot4(j.axis, st[b.thing][j.index]), tr4([-o[0], -o[1], -o[2]]))));
      } else if (b.kind === "bead") M = tr4(st.chain.beads[b.index]);
      else if (b.kind === "drop") M = st.chain.drop.map((r) => r.slice());
      else throw new Error(`sb_props: unknown body kind ${b.kind}`);
      out[b.name] = M;
    }
    return out;
  }

  // a pointer-down: take a part
  function take(P) {
    const scene = buildPickScene(parts, bodyMatrices(), cam);
    const p = pickAt(scene, P[0], P[1]);
    if (!p) return { thing: null, body: null, part: null, pDown: P };
    const bodySpec = spec.bodies.find((b) => b.name === p.body);
    const h = { thing: p.thing, body: p.body, part: p.part, pDown: P, X: p.X, dist: p.dist, moved: false };
    if (p.thing === "shelf" || p.thing === "desk") {
      const g = G[p.thing], q = Y[p.thing];
      h.kind = "gimbal"; h.k = bodySpec.joint.index + 1;
      h.pb = g.bodyPoint(q, h.k, p.X);
      h.g0 = g.screenPoint(q, h.k, h.pb);
    } else if (p.thing === "armillary") {
      h.kind = "rotor"; h.r = bodySpec.joint.index;
      h.pb = R.bodyPoint(A[h.r][0], p.X);
      h.g0 = R.screenPoint(A[h.r][0], h.pb);
    } else {
      h.kind = "chain"; h.j = bodySpec.kind === "bead" ? bodySpec.index : C.n - 1;
      h.X0 = C.S.x[h.j].slice();
      const g = project(cam, h.X0);
      h.g0 = [g[0], g[1]];
      h.QDown = null;
    }
    return h;
  }

  function stepFrame() {
    const k = frame;
    frameEnd = (4 * k + 4) / 240;
    endIdx = lastAtOrBefore(frameEnd);
    diag = { askedMax: 0, gap: null, clicks: [], rearms: [], took: null, released: null, heldThing: null, failsafe0: C.diag.failsafe };
    const lamp0 = C.S.x.map((p) => p.slice()), p0 = C.S.p;
    const heldThisFrame = { shelf: false, desk: false, armillary: false, lamp: false };
    for (let i = 0; i < 4; i++) {
      const ts = (4 * k + i) / 240;
      // the pointer's state at the sub-step's start
      const si = lastAtOrBefore(ts);
      const down = si >= 0 && si <= endIdx && samples[si].down;
      if (down && !prevDown) {
        let a = si;
        while (a > 0 && samples[a - 1].down && a - 1 > cur) a--;
        hold = take([samples[a].x, samples[a].y]);
        diag.took = { sub: i, thing: hold.thing, part: hold.part, dist: hold.dist ?? null };
      } else if (!down && prevDown) {
        diag.released = { sub: i, thing: hold ? hold.thing : null };
        hold = null;
      }
      prevDown = down;
      if (si > cur) cur = si;
      const ht = hold && hold.thing ? hold.thing : null;
      if (ht) heldThisFrame[ht] = true;
      // a held thing at rest wakes at the first sub-step where the pointer is not where it went down
      if (ht && sleep[ht].rest) {
        const P = pointerAt(ts + H);
        if (P[0] !== hold.pDown[0] || P[1] !== hold.pDown[1]) wake(sleep[ht]);
      }
      // the gimbals
      for (const t of ["shelf", "desk"]) {
        if (sleep[t].rest) continue;
        const hd = ht === t ? { k: hold.k, pb: hold.pb, target: want } : null;
        Y[t] = G[t].step(Y[t], ts, H, { hold: hd, fr: true, diag });
      }
      // the armillary
      if (!sleep.armillary.rest) {
        for (let r = 0; r < 3; r++) {
          const hd = ht === "armillary" && hold.r === r ? { pb: hold.pb, target: want } : null;
          A[r] = R.step1(r, A[r], ts, H, { hold: hd, fr: true, diag });
        }
      }
      // the chain and the switch
      if (!sleep.lamp.rest) {
        let hd = null;
        if (ht === "lamp") {
          if (hold.QDown === null) hold.QDown = planeQ(hold.pDown);
          const Q = planeQ(pointerAt(ts + H));
          const T = add3(hold.X0, sub3(Q, hold.QDown));
          hd = { j: hold.j, target: C.clampTarget(hold.j, T) };
        }
        C.substep(H, hd);
        if (sw.armed && C.S.p > CHAIN.CLICK_AT) { sw.armed = false; const c = { frame: k, sub: i, p: C.S.p }; sw.clicks.push(c); diag.clicks.push(c); }
        else if (!sw.armed && C.S.p < CHAIN.REARM_AT) { sw.armed = true; diag.rearms.push({ frame: k, sub: i, p: C.S.p }); }
      }
    }
    // the gap between where the pointer wants the point taken and where it is (frame pixels), at the frame's end
    if (hold && hold.thing) {
      const t = frameEnd, w = want(t);
      let g;
      if (hold.kind === "gimbal") g = G[hold.thing].screenPoint(Y[hold.thing], hold.k, hold.pb);
      else if (hold.kind === "rotor") g = R.screenPoint(A[hold.r][0], hold.pb);
      else { const q = project(cam, C.S.x[hold.j]); g = [q[0], q[1]]; }
      diag.gap = Math.sqrt((w[0] - g[0]) * (w[0] - g[0]) + (w[1] - g[1]) * (w[1] - g[1]));
      diag.heldThing = hold.thing;
    }
    // rest
    for (const t of ["shelf", "desk"]) {
      if (sleep[t].rest) continue;
      const y = Y[t];
      const quiet = Math.abs(y[3]) < SLEEP.RATE && Math.abs(y[4]) < SLEEP.RATE && Math.abs(y[5]) < SLEEP.RATE;
      if (sleepTick(sleep[t], quiet, heldThisFrame[t])) Y[t] = [y[0], y[1], y[2], 0, 0, 0];
    }
    if (!sleep.armillary.rest) {
      const quiet = Math.abs(A[0][1]) < SLEEP.RATE && Math.abs(A[1][1]) < SLEEP.RATE && Math.abs(A[2][1]) < SLEEP.RATE;
      if (sleepTick(sleep.armillary, quiet, heldThisFrame.armillary)) for (let r = 0; r < 3; r++) A[r] = [A[r][0], 0];
    }
    if (!sleep.lamp.rest) {
      let mv = Math.abs(C.S.p - p0);
      for (let i = 0; i < C.n; i++) {
        const d = sub3(C.S.x[i], lamp0[i]);
        const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
        if (l > mv) mv = l;
      }
      if (sleepTick(sleep.lamp, mv < SLEEP.MOVE, heldThisFrame.lamp)) C.zeroVelocities();
    }
    diag.failsafe = C.diag.failsafe - diag.failsafe0;
    frame += 1;
    return diag;
  }

  // every number of the state, in a fixed order (for hashing: a thing at rest keeps these bits)
  function stateNumbers(thing) {
    if (thing === "shelf" || thing === "desk") return Y[thing].slice();
    if (thing === "armillary") return [A[0][0], A[0][1], A[1][0], A[1][1], A[2][0], A[2][1]];
    const out = [];
    for (let i = 0; i < C.n; i++) out.push(C.S.x[i][0], C.S.x[i][1], C.S.x[i][2], C.S.v[i][0], C.S.v[i][1], C.S.v[i][2]);
    out.push(C.S.p, C.S.vp, sw.armed ? 1 : 0);
    for (let i = 0; i < C.n; i++) out.push(C.lamPrev[i]);
    return out;
  }
  function energies() {
    return { shelf: G.shelf.energy(Y.shelf), desk: G.desk.energy(Y.desk), armillary: R.energy([A[0][0], A[0][1], A[1][0], A[1][1], A[2][0], A[2][1]]), lamp: C.energy() };
  }
  function joints() {
    return { shelf: Y.shelf.slice(), desk: Y.desk.slice(), armillary: [A[0][0], A[1][0], A[2][0], A[0][1], A[1][1], A[2][1]] };
  }
  function rest() { return { shelf: sleep.shelf.rest, desk: sleep.desk.rest, armillary: sleep.armillary.rest, lamp: sleep.lamp.rest }; }
  function beads() { const out = []; for (let i = 0; i < C.n - 1; i++) out.push(C.S.x[i].slice()); return out; }
  function chainInfo() { return { p: C.S.p, armed: sw.armed, links: C.links(), clearance: C.clearance(C.S.x), failsafe: C.diag.failsafe, fallback: C.diag.fallback, guard: C.diag.guard, guardExcess: C.diag.guardExcess, newton: { calls: C.stats.calls, iters: C.stats.iters, unconverged: C.stats.unconverged } }; }
  function held() { return hold && hold.thing ? { thing: hold.thing, part: hold.part, body: hold.body } : null; }

  return {
    version: PROPS_VERSION, cam, addSample, step: stepFrame, frame: () => frame,
    bodyMatrices, saState, beads, drop: () => C.dropMatrix(), rest, clicks: () => sw.clicks.slice(), held,
    energies, joints, stateNumbers, chainInfo,
    pick: (x, y) => pickAt(buildPickScene(parts, bodyMatrices(), cam), x, y),
  };
}
