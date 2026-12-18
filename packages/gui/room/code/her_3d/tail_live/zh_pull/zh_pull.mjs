// zh_pull.mjs (ZH step 3, own code): the pull as a stepper. What zd_knit.runTrack does for a whole recorded track, one frame at a
// time, fed one pointer sample a frame (LEGWEAR_PLAN ruling 62: runTrack cut into frames; the pick, the leash, the release, the settle,
// the fade and the sleep are ZD's, unchanged). Plain JavaScript, no dependency, no Node-only call; imports its neighbours by relative
// path (the same files load in Node and in the runner's page under /live/).
//
//   const pull = createPull({ makeKnit, Xref });   // makeKnit(): a NEW zh_knit.Knit of the pose (one per pull: see below)
//   pull.down(sample, gripNodes)  -> null (nothing picked, nothing woken; or ignored because the fabric is awake: see .awake)
//                                    | { picked: { node, x, y, z }, frame: 0, disp, row }   (frame 0: every word +0, the grip taken)
//   pull.step(sample)             -> null once asleep (nothing done)
//                                    | { frame, disp (Float32Array, nodes x 3), row, asleep, ms }   (one frame stepped)
//   pull.awake                    -> true from a successful down until the frame the fabric falls asleep
//
// A SAMPLE is { x, y, down } in frame pixels (float64, as tracks.json holds them) or undefined (the pointer is up and has no place:
// runTrack's rule past the end of a track, the pointer at the grip's own pixel, up).
//
// WHY A NEW KNIT EACH PULL: a Knit that has run a pull is not the bits of a fresh one: its contact planes are stamped with sub-step
// numbers (zd_knit's pst / stamp, ZA's (a)), and the last planes of one pull would be read as this sub-step's in the next. runTrack is
// always run on a fresh Knit; so is every pull here (makeKnit at each down that picks a grip point). The caller makes the solver's
// input once per pose; a Knit costs its constructor (the rest clearance of every node: measured in END.json).
//
// One pull at a time (ruling 63): a down while awake does nothing and changes no byte. The pose is the knit's, fixed from down until
// asleep (the caller makes a new makeKnit for a new pose only while asleep).
import { gripPatch } from "./zh_knit.mjs";
import { gripPixels, pick, dragMetres, patchMove } from "../zd_knit/zd_pointer.mjs";

export function createPull({ makeKnit, Xref, clock = null }) {
  let knit = null, st = null;
  const P = { awake: false, knit: null, steps: 0, downs: 0, downsIgnored: 0, downsNoPick: 0 };

  function down(s, gripNodes) {
    P.downs++;
    if (P.awake) { P.downsIgnored++; return null; }
    if (!s || !s.down) { P.downsNoPick++; return null; }
    const kn = makeKnit();
    const cam = kn.meta.camera;
    const pix = gripPixels(cam, kn.X0, gripNodes);
    const picked = pick(s.x, s.y, pix, null);
    if (!picked) { P.downsNoPick++; return null; }
    knit = kn;
    P.knit = kn;
    const k = knit.k;
    // runTrack's set-up, in its order
    const n0 = [knit.N0[3 * picked.node], knit.N0[3 * picked.node + 1], knit.N0[3 * picked.node + 2]];
    const l = Math.hypot(n0[0], n0[1], n0[2]);
    const nU = n0.map((v) => v / l);
    const grip = gripPatch(Xref, picked.node, k.GRIP_R, k.GRIP_FULL);
    const h2 = knit.h * knit.h;
    const alphaG = Float64Array.from(grip.wts.map((wt) => 1 / (k.K_GRIP * wt * h2)));
    knit.lamG = new Float64Array(grip.nodes.length);
    st = { cam, s0: s, picked, n0, nU, grip, alphaG, held: true, released: false, releaseFrame: null, calm: 0, fade: null, asleepAt: null,
      f: 0, D: new Float64Array(3 * grip.nodes.length), last: Float32Array.from(knit.u), teth0: knit.tethHits };
    const row0 = { f: 0, phase: "rest", awake: false, grip: false, pointer_px: [0, 0], drag_mm: 0, step_mm: 0, max_disp_mm: 0 };
    knit.wake();
    P.awake = true;
    return { picked: { node: picked.node, x: picked.x, y: picked.y, z: picked.z }, frame: 0, disp: Float32Array.from(knit.u), row: row0 };
  }

  // the driver's at(f) for this frame's sample (zd_pointer.driver's rule, sample by sample)
  function at(s) {
    if (!st.held) return { grip: false, D: null, X: null, pointer_px: [0, 0], drag_m: 0, release: false };
    const s0 = st.s0;
    const q = s || { x: s0.x, y: s0.y, down: false };
    const dx = q.x - s0.x, dy = q.y - s0.y;
    const D = dragMetres(st.cam, st.picked.z, dx, dy);
    const L = Math.hypot(D[0], D[1], D[2]);
    if (!q.down || L > knit.k.LEASH) { st.held = false; return { grip: false, D: null, X: null, pointer_px: [0, 0], drag_m: L, release: true }; }
    const X = patchMove(D, st.n0);
    return { grip: true, D, X, pointer_px: [dx, dy], drag_m: L, release: false };
  }

  function step(s) {
    if (!P.awake) return null;
    const k = knit.k, n = knit.n, grip = st.grip;
    const f = ++st.f;
    let target = null, phase = "free", pointer = [0, 0], dragMM = 0, moveRow = null;
    if (!st.released) {
      const a = at(s);
      dragMM = a.drag_m * 1000;
      if (a.grip) {
        phase = "drag";
        pointer = a.pointer_px;
        const D = st.D;
        for (let g = 0; g < grip.nodes.length; g++) { D[3 * g] = a.X[0]; D[3 * g + 1] = a.X[1]; D[3 * g + 2] = a.X[2]; }
        target = { nodes: grip.nodes, alphaT: st.alphaG, D };
        const nU = st.nU;
        const xn = a.X[0] * nU[0] + a.X[1] * nU[1] + a.X[2] * nU[2];
        const sl = Math.hypot(a.X[0] - xn * nU[0], a.X[1] - xn * nU[1], a.X[2] - xn * nU[2]);
        moveRow = { X_mm: a.X.map((v) => v * 1000), lift_mm: xn * 1000, slide_mm: sl * 1000 };
      } else { st.released = true; st.releaseFrame = f; }
    }
    const t0 = clock ? clock() : 0;
    let stepM = 0;
    const fade = st.fade;
    if (fade) {
      phase = "fade";
      fade.k += 1;
      if (fade.k >= fade.N) { knit.u.fill(0); knit.v.fill(0); }
      else { const sc = 1 - fade.k / fade.N; for (let q = 0; q < 3 * n; q++) knit.u[q] = fade.u0[q] * sc; }
      const last = st.last;
      for (let i = 0; i < n; i++) {
        const dx = knit.u[3 * i] - last[3 * i], dy = knit.u[3 * i + 1] - last[3 * i + 1], dz = knit.u[3 * i + 2] - last[3 * i + 2];
        stepM = Math.max(stepM, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
      if (fade.k >= fade.N) { knit.asleep = true; st.asleepAt = f; phase = "asleep"; }
    } else {
      stepM = knit.frame(target);
      if (st.released) {
        st.calm = stepM < k.SETTLE_MM / 1000 ? st.calm + 1 : 0;
        if (st.calm >= k.SETTLE_FRAMES) {
          const m = knit.maxDisp();
          if (m === 0) { knit.u.fill(0); knit.v.fill(0); knit.asleep = true; st.asleepAt = f; }
          else st.fade = { u0: Float64Array.from(knit.u), N: Math.max(1, Math.ceil(m * 1000 / k.FADE_STEP_MM)), k: 0, left_mm: m * 1000, began: f + 1 };
        }
      }
    }
    const t1 = clock ? clock() : 0;
    const tethF = knit.tethHits - st.teth0;
    st.teth0 = knit.tethHits;
    const disp = Float32Array.from(knit.u);
    st.last = disp;
    const asleep = st.asleepAt === f;
    const row = { f, phase: asleep ? "asleep" : phase, awake: !asleep, grip: target !== null, pointer_px: pointer, drag_mm: dragMM,
      step_mm: stepM * 1000, max_disp_mm: knit.maxDisp() * 1000, tether_corrections: tethF, move: moveRow };
    P.steps++;
    // runTrack's loop ends at MAX_FRAMES whatever the state; the fabric is then left as it is (never seen in ZD's or ZF's runs)
    const capped = !asleep && f >= k.MAX_FRAMES;
    if (asleep || capped) P.awake = false;
    return { frame: f, disp, row, asleep, capped, ms: clock ? Number(t1 - t0) / (typeof t0 === "bigint" ? 1e6 : 1) : null,
      summary: asleep || capped ? { picked: st.picked.node, release_frame: st.releaseFrame, asleep_frame: st.asleepAt,
        fade: st.fade ? { began: st.fade.began, frames: st.fade.N, left_mm: st.fade.left_mm } : null } : null };
  }

  return {
    down, step,
    get awake() { return P.awake; },
    get stats() { return { steps: P.steps, downs: P.downs, downsIgnored: P.downsIgnored, downsNoPick: P.downsNoPick }; },
    get frame() { return st ? st.f : 0; },
  };
}
