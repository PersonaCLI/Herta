// stage2/geom/rows.mjs: the per-frame ROWS of the Stage 2 geometry contract. A COPY of combined1/standin/skin3.mjs
// (sha256 65dcd1ba74b8cd2ab1842404ed3db594abb5bcea12cbe568a6748fa33dfe4122; the original is only read) with the guide
// blend removed (no guides, members, strips or drawn points) and allRows set, plus the three Stage 2 parts:
//   D4      the chain per SIMULATED strand on its D3 painting-shaped proxy at 2 cm links (audit2/cost/drawpose_fast.mjs,
//           level 2, as lib/chain.mjs: the same arithmetic re-laid for cost, bit-identical to the lib/drawpose_fast.mjs
//           copy by chain_check.mjs; opts.chain "drawpose" runs the copy itself), on the strand's displacement at tail
//           samples 0, 5, ..., 210
//   rebuild the 602 strands that are not simulated, from the POSED displacements of their candidates with the stand-in
//           rule's run-time weights (opts.standin, default "hard"), at the 22 knots of 4 cm (tail samples 0, 10, ..., 210)
//   switch  one parting switch per lock and knot: an exact port of audit2/fibres/core.py World.lock_switch, eased by
//           0.34 per 1/24 s scaled by the publish interval
//
//   createRows(T10, T5, ST, opts) -> {rows, lockT, pointer(cap | null, dt), step(x, dt), publish(dt, dsim?), reset(), ...}
//     T10    stand-in tables at 4 cm knots (geom/tables/d198/k10, byte-identical to combined1/standin/tables/d198/k10)
//     T5     the same build at 2 cm knots (geom/tables/d198/k5): its stage A taps give the chain's input
//     ST     geom/static (export_static.py): proxies, locks
//     pointer(cap, dt)  once per solver step, BEFORE step: the pointer capsule {a0, b0, a1, b1, r} or null (skin3's)
//     step(x, dt)       once per solver step: x = the simulated strand chains (S x PC x 3, world m); stage A at 2 cm
//                       knots, then the stand-in weights move (skin3's strands() + rebuild() without the blend)
//     publish(dt, dsim) once per drawn frame (dt = time since the last publish, s): D4 + rebuild + switch ->
//                       rows (Float32Array 800 x 22 x 4: rig strand g, knot q, xyz displacement in world m, w = 0)
//                       lockT (Float32Array 44 x 22: lock l, knot q). dsim (optional, Float32Array S x 43 x 3) replaces
//                       the stage A displacement of the simulated strands at the chain samples (the true-motion drive).
// Typed arrays only; nothing is allocated in pointer(), step(), publish() or publishStrip() (alloc_exact.mjs: 0 B a
// call, read from the young generation's own counter; time_cpu.mjs repeats it).
// Changes against skin3 besides the removals: its stage A knots are made lazily (only for a stroke step's pointer or a
// publish; the same numbers), the stage A taps are read as consecutive points (they are: probe_taps.mjs; the same sums
// in the same order), and the pointer's three Math.hypot calls are sqrt of the sum of squares (Math.hypot allocates in
// V8). The stand-in weights stay bit-identical to skin3's (test_weights.mjs against
// stage2/design/binding/weights_d198_hard.f32, frames 0-44). Every output of drive.mjs is byte-identical with
// opts.chain "drawpose" and with the default chain (drive.mjs --chain drawpose, logs/npz_hash_*.txt).
//
// THE STAND-IN RULE (skin3's description, unchanged; opts.standin = "hard" is the adopted read-out)
//   Every strand, simulated or not, has an IMAGE in strand space: its own rest tail to the strand's end, points every
//   1 cm, each reading two knots of the strand's displacement. While a stroke lasts (the calls with a capsule), each
//   image is tested against the capsule as a GHOST: the image moved by the strand's displacement from BEFORE this
//   stroke touched it (a simulated strand's knots are frozen at its first touch; a strand that is not simulated takes
//   its candidates' frozen knots with its current weights; under ghostEps the rest image is used). The capsule never
//   pushes a ghost. In drawn space the row first takes its SHIFT: the offset (drawn rest - strand rest) of its drawn
//   image point nearest the capsule's axis, as run/core.mjs createDrestCore gives the solver per simulated strand; the
//   ghost is then tested against (capsule - shift). A ghost point within R = r + touchMargin of the capsule's axis
//   (the sweep of the step, poses no more than sweepStep * R apart) is touched. The strand's DEPTH g is the least
//   coordinate along the axis, measured from the tip centre (negative = on the shaft, positive = on the end cap), of
//   any point touched in this stroke; untouched = +inf. phi = g clamped to [depthLo * r, depthHi * r].
//   A strand m that is not simulated is a blend of its K nearest simulated strands at rest, with weights
//       w_j  ~  exp(-d_j^2 / 2 sigmaRest^2) * exp(-(H_j + (phi_j - phi_m)^2 / 2 sigmaDepth^2))
//   (d_j: rest distance; H_j: the second exponent's own term summed over the earlier strokes since m's candidates were
//   last all at rest), the `top` largest kept and normalised ("hard": the largest alone). Before any touch this is a
//   rest-distance blend; once the finger has passed, the weight sits on the candidates the finger met at the same
//   depth as m. The weights move at most easeRate per 1/24 s towards their target (at once while every candidate is
//   within restEps of rest, where nothing shows).
// opts: {standin "hard" | "soft" | "nearest" | "rest" | "fixed3" | "oracle8" | "oracle16", space "S" | "D",
//        K 12, top 3, sigmaRest 0.010, sigmaDepth 0.0015, depthLo -2, depthHi 0.5, touchMargin 0.004, easeRate 0.34,
//        restEps 0.0005, sweepStep 0.5, ghostEps 0.002, sigmaTime 0, carry 0, sleepEps 0,
//        cand / candD (Int32Array / Float32Array M x KC: a candidate table in place of the tables', for experiments),
//        rate 0.34 (the lock switch per 1/24 s), level 2 (drawpose_fast), eps 2e-5 (its limiter cut)}
import { createDrawPose } from "./lib/drawpose_fast.mjs";
import { createChain } from "./lib/chain.mjs";

// the stage A taps of every knot are consecutive chain points of the knot's own strand (probe_taps.mjs: all of k10, k5
// and k2): the first tap's point offset (x 3) replaces the per-tap index read, the sums run in the same order
function tapStarts(start, idx, nKnots) {
  const p0 = new Int32Array(nKnots);
  for (let kq = 0; kq < nKnots; kq++) {
    const t0 = start[kq], t1 = start[kq + 1];
    if (t1 > t0) p0[kq] = idx[t0] * 3;
    for (let t = t0 + 1; t < t1; t++) if (idx[t] !== idx[t - 1] + 1) throw new Error(`rows.mjs: the stage A taps of knot ${kq} are not consecutive points`);
  }
  return p0;
}

export function createRows(T, T5, ST, opts = {}) {
  const { S, PC, Q, V } = T.meta;
  const M = V - S;
  const eps2 = (opts.sleepEps ?? 0) ** 2;
  const mode = opts.standin || "hard";
  const space = opts.space || "S";
  const KC = T.meta.KC;
  const KU = Math.min(opts.K ?? 12, KC);
  const TOP = mode === "hard" ? 1 : Math.min(opts.top ?? 3, KU);
  const sigR = opts.sigmaRest ?? 0.010, sigD = opts.sigmaDepth ?? 0.0015;
  const dLo = opts.depthLo ?? -2, dHi = opts.depthHi ?? 0.5;
  const margin = opts.touchMargin ?? 0.004;
  const ease = opts.easeRate ?? 0.34;
  const restEps2 = (opts.restEps ?? 0.0005) ** 2;
  const sigT = opts.sigmaTime ?? 0;
  const sweepStep = opts.sweepStep ?? 0.5;
  const carry = opts.carry ?? 0;
  const dynamic = mode === "soft" || mode === "hard";
  if (opts.partSharpen || opts.diag) throw new Error("rows.mjs: partSharpen and diag read the raw blend, which rows.mjs does not make");
  const { vSrc, vW, simRest } = T;
  const cand = opts.cand || T.cand, candD = opts.candD || T.candD;
  const { leanCV, leanSV } = T;
  // ---- stage A at 2 cm knots (T5); the 4 cm knots skin3 reads are every second one of them (checked below)
  const Q5 = T5.meta.Q, a5Start = T5.a1Start, a5Idx = T5.a1Idx, a5W = T5.a1W, lean5C = T5.leanC, lean5S = T5.leanS;
  if (T5.meta.S !== S || T5.meta.PC !== PC || T5.meta.KSTEP * 2 !== T.meta.KSTEP) throw new Error("rows.mjs: T5 is not T10's 2 cm build");
  for (let i = 0; i < S; i++) if (T5.meta.strandIds[i] !== T.meta.strandIds[i] || ST.meta.strandIds[i] !== T.meta.strandIds[i]) throw new Error("rows.mjs: strand ids differ");
  const q10to5 = new Int32Array(Q);
  for (let q = 0; q < Q; q++) q10to5[q] = Math.min(2 * q, Q5 - 1);
  {
    // the 4 cm knot q and the 2 cm knot q10to5[q] read the same row of the stage A operator (same taps, same weights)
    for (let s = 0; s < S; s++) for (let q = 0; q < Q; q++) {
      const a = s * Q + q, b = s * Q5 + q10to5[q];
      const n = T.a1Start[a + 1] - T.a1Start[a];
      if (n !== a5Start[b + 1] - a5Start[b] || T.leanC[a] !== lean5C[b] || T.leanS[a] !== lean5S[b]) throw new Error(`rows.mjs: stage A knot ${s}/${q} differs between T10 and T5`);
      for (let t = 0; t < n; t++) if (T.a1Idx[T.a1Start[a] + t] !== a5Idx[a5Start[b] + t] || T.a1W[T.a1Start[a] + t] !== a5W[a5Start[b] + t]) throw new Error(`rows.mjs: stage A tap ${s}/${q} differs`);
    }
  }
  // per solver step the 4 cm knots (T10's taps, skin3's strands() as it is); per publish only the odd 2 cm knots
  // (T5's taps), the even ones being the 4 cm knots of the same step
  const aStart = T.a1Start, aW = T.a1W, leanC = T.leanC, leanS = T.leanS;
  const aP0 = tapStarts(aStart, T.a1Idx, S * Q), a5P0 = tapStarts(a5Start, a5Idx, S * Q5);
  const dch = new Float32Array(S * PC * 3);
  const Dk5 = new Float32Array(S * Q5 * 3);              // the simulated strands' displacement at the 2 cm knots
  const Dk = new Float32Array(S * Q * 3);                // ... at the 4 cm knots (the stand-in rule's ghosts)
  const awake = new Uint8Array(V), wasAwake = new Uint8Array(V);
  const disp2 = new Float32Array(S);                    // largest squared chain displacement of a simulated strand
  const counters = { strandsAwake: 0, rowsEasing: 0, rowsTouched: 0, pointsTested: 0, targetsSet: 0, publishes: 0, chainSkipped: 0, chainLimited: 0 };

  // ---------------------------------------------------------------------------------------------- the stand-ins ---
  const need = new Uint8Array(V).fill(1);               // allRows
  const wEff = new Float32Array(M * KU);                // the weights a row is blended with
  const wt = new Float32Array(M * KU), wTar = new Float32Array(M * KU), base = new Float32Array(M * KU), hist = new Float32Array(M * KU);
  const easing = new Uint8Array(M), dirty = new Uint8Array(M), hasHist = new Uint8Array(M);
  const iR2 = 1 / (2 * sigR * sigR), iD2 = 1 / (2 * sigD * sigD), iT2 = sigT > 0 ? 1 / (2 * sigT * sigT) : 0;
  const firstT = new Float32Array(V);
  const fs = new Float64Array(4); fs[1] = 0.008;
  const depth = new Float32Array(V).fill(Infinity);
  const touched = new Uint8Array(V);
  const carried = new Float32Array(V), carryT = new Float32Array(V);
  const Dfz = new Float32Array(S * Q * 3), fzMax = new Float32Array(S);
  let inStroke = false, anyHist = false, anyEasing = false, anyDirty = false;
  const revStart = new Int32Array(S + 1);
  for (let m = 0; m < M; m++) if (need[S + m]) for (let j = 0; j < KU; j++) revStart[cand[m * KC + j] + 1]++;
  for (let s = 0; s < S; s++) revStart[s + 1] += revStart[s];
  const rev = new Int32Array(revStart[S]);
  {
    const fill = Int32Array.from(revStart.subarray(0, S));
    for (let m = 0; m < M; m++) if (need[S + m]) for (let j = 0; j < KU; j++) rev[fill[cand[m * KC + j]]++] = m;
  }
  const pick = new Uint8Array(KU);
  let override = null;
  function setTarget(m) {
    const o = m * KU;
    if (override && override[m] >= 0) { wTar.fill(0, o, o + KU); wTar[o + Math.min(KU - 1, override[m])] = 1; return; }
    if (mode === "nearest") { wTar.fill(0, o, o + KU); wTar[o] = 1; return; }
    if (mode === "oracle8" || mode === "oracle16") { wTar.fill(0, o, o + KU); wTar[o + Math.min(KU - 1, (mode === "oracle8" ? T.candOracle8 : T.candOracle16)[m])] = 1; return; }
    const lo = dLo * fs[1], hi = dHi * fs[1];
    let pm = depth[S + m];
    pm = pm < lo ? lo : pm > hi ? hi : pm;
    for (let j = 0; j < KU; j++) {
      let e = 0;
      if (dynamic) {
        let pc = depth[cand[m * KC + j]];
        pc = pc < lo ? lo : pc > hi ? hi : pc;
        e = hist[o + j] + (pc - pm) * (pc - pm) * iD2;
        if (iT2 > 0 && touched[S + m] && touched[cand[m * KC + j]]) { const dtt = firstT[S + m] - firstT[cand[m * KC + j]]; e += dtt * dtt * iT2; }
      }
      wTar[o + j] = e > 30 ? 0 : base[o + j] * Math.exp(-e);
      pick[j] = 0;
    }
    let sum = 0;
    for (let n = 0; n < TOP; n++) {
      let bj = -1, bw = 0;
      for (let j = 0; j < KU; j++) if (!pick[j] && wTar[o + j] > bw) { bw = wTar[o + j]; bj = j; }
      if (bj < 0) break;
      pick[bj] = 1; sum += bw;
    }
    if (!(sum > 1e-30)) { wTar.fill(0, o, o + KU); wTar[o] = 1; return; }
    for (let j = 0; j < KU; j++) wTar[o + j] = pick[j] ? wTar[o + j] / sum : 0;
    counters.targetsSet++;
  }
  function initWeights() {
    for (let m = 0; m < M; m++) {
      const o = m * KU;
      for (let j = 0; j < KU; j++) { const d = candD[m * KC + j]; base[o + j] = Math.exp(-d * d * iR2); }
      hist.fill(0, o, o + KU);
      if (mode === "fixed3") {
        for (let j = 0; j < KU; j++) wTar[o + j] = j < 3 ? vW[m * 3 + j] : 0;
      } else setTarget(m);
      for (let j = 0; j < KU; j++) { wt[o + j] = wTar[o + j]; wEff[o + j] = wTar[o + j]; }
    }
    easing.fill(0); dirty.fill(0); hasHist.fill(0);
    anyHist = false; anyEasing = false; anyDirty = false;
  }
  const candU = new Int32Array(M * KU);
  for (let m = 0; m < M; m++) for (let j = 0; j < KU; j++) candU[m * KU + j] = mode === "fixed3" ? vSrc[m * 3 + Math.min(j, 2)] : cand[m * KC + j];
  initWeights();

  // images (skin3's, unchanged)
  const iRowStart = T.imgSRowStart, iPolyStart = T.imgSPolyStart, iP = T.imgSP, iU = T.imgSU;
  const NPOLY = iPolyStart.length - 1, CH = 8;
  const chStart = new Int32Array(NPOLY + 1);
  for (let i = 0; i < NPOLY; i++) chStart[i + 1] = chStart[i] + Math.ceil((iPolyStart[i + 1] - iPolyStart[i]) / CH);
  const chBox = new Float32Array(chStart[NPOLY] * 6), rowBox = new Float32Array(V * 6);
  for (let v = 0; v < V; v++) {
    const rb = v * 6;
    rowBox[rb] = rowBox[rb + 1] = rowBox[rb + 2] = Infinity; rowBox[rb + 3] = rowBox[rb + 4] = rowBox[rb + 5] = -Infinity;
    for (let i = iRowStart[v]; i < iRowStart[v + 1]; i++) {
      for (let c = chStart[i]; c < chStart[i + 1]; c++) {
        const p0 = iPolyStart[i] + (c - chStart[i]) * CH, p1 = Math.min(iPolyStart[i + 1], p0 + CH), cb = c * 6;
        chBox[cb] = chBox[cb + 1] = chBox[cb + 2] = Infinity; chBox[cb + 3] = chBox[cb + 4] = chBox[cb + 5] = -Infinity;
        for (let p = p0; p < p1; p++) for (let d = 0; d < 3; d++) {
          const x = iP[p * 3 + d];
          if (x < chBox[cb + d]) chBox[cb + d] = x;
          if (x > chBox[cb + 3 + d]) chBox[cb + 3 + d] = x;
        }
        for (let d = 0; d < 3; d++) { if (chBox[cb + d] < rowBox[rb + d]) rowBox[rb + d] = chBox[cb + d]; if (chBox[cb + 3 + d] > rowBox[rb + 3 + d]) rowBox[rb + 3 + d] = chBox[cb + 3 + d]; }
      }
    }
  }
  const drawn = space === "D";
  const dRowStart = T.imgDRowStart, dPolyStart = T.imgDPolyStart, dP = T.imgDP, dU = T.imgDU, dOff = T.imgDOff;
  const dBox = new Float32Array(V * 6), offVar = new Float32Array(V);
  const ND = drawn ? dPolyStart.length - 1 : 0;
  const dchStart = new Int32Array(ND + 1);
  for (let i = 0; i < ND; i++) dchStart[i + 1] = dchStart[i] + Math.ceil((dPolyStart[i + 1] - dPolyStart[i]) / CH);
  const dchBox = new Float32Array(dchStart[ND] * 6);
  if (drawn) for (let v = 0; v < V; v++) {
    const rb = v * 6;
    dBox[rb] = dBox[rb + 1] = dBox[rb + 2] = Infinity; dBox[rb + 3] = dBox[rb + 4] = dBox[rb + 5] = -Infinity;
    let ox0 = Infinity, oy0 = Infinity, oz0 = Infinity, ox1 = -Infinity, oy1 = -Infinity, oz1 = -Infinity;
    for (let i = dRowStart[v]; i < dRowStart[v + 1]; i++) {
      for (let c = dchStart[i]; c < dchStart[i + 1]; c++) {
        const p0 = dPolyStart[i] + (c - dchStart[i]) * CH, p1 = Math.min(dPolyStart[i + 1], p0 + CH), cb = c * 6;
        dchBox[cb] = dchBox[cb + 1] = dchBox[cb + 2] = Infinity; dchBox[cb + 3] = dchBox[cb + 4] = dchBox[cb + 5] = -Infinity;
        for (let p = p0; p < p1; p++) {
          for (let d = 0; d < 3; d++) {
            const x = dP[p * 3 + d];
            if (x < dchBox[cb + d]) dchBox[cb + d] = x;
            if (x > dchBox[cb + 3 + d]) dchBox[cb + 3 + d] = x;
          }
          ox0 = Math.min(ox0, dOff[p * 3]); oy0 = Math.min(oy0, dOff[p * 3 + 1]); oz0 = Math.min(oz0, dOff[p * 3 + 2]);
          ox1 = Math.max(ox1, dOff[p * 3]); oy1 = Math.max(oy1, dOff[p * 3 + 1]); oz1 = Math.max(oz1, dOff[p * 3 + 2]);
        }
        for (let d = 0; d < 3; d++) { if (dchBox[cb + d] < dBox[rb + d]) dBox[rb + d] = dchBox[cb + d]; if (dchBox[cb + 3 + d] > dBox[rb + 3 + d]) dBox[rb + 3 + d] = dchBox[cb + 3 + d]; }
      }
    }
    offVar[v] = Math.hypot(ox1 - ox0, oy1 - oy0, oz1 - oz0) || 0;
  }
  const slack = opts.shiftSlack ?? 0.01;
  const GHOST_EPS = opts.ghostEps ?? 0.002;
  const MAXSUB = 8;
  const sB = new Float64Array(MAXSUB * 3), sU = new Float64Array(MAXSUB * 3), sL = new Float64Array(MAXSUB);
  const gk = new Float64Array(Q * 3);
  function addKnots(s, v, wi, qa, qb) {
    const w = wi < 0 ? 1 : wEff[wi];
    for (let q = qa, o = (s * Q + qa) * 3, k = v * Q + qa; q <= qb; q++, o += 3, k++) {
      const dx = Dfz[o], dy = Dfz[o + 1], c = leanCV[k], sn = leanSV[k];
      gk[q * 3] += w * (c * dx + sn * dy); gk[q * 3 + 1] += w * (-sn * dx + c * dy); gk[q * 3 + 2] += w * Dfz[o + 2];
    }
  }
  function rowGhost(v, qa = 0, qb = Q - 1) {
    gk.fill(0, qa * 3, qb * 3 + 3);
    if (v < S) { addKnots(v, v, -1, qa, qb); return; }
    const o = (v - S) * KU;
    for (let j = 0; j < KU; j++) if (wEff[o + j] > 0 && fzMax[candU[o + j]] > 0) addKnots(candU[o + j], v, o + j, qa, qb);
  }
  function markDirty(v) {
    if (v >= S) { dirty[v - S] = 1; anyDirty = true; return; }
    for (let i = revStart[v]; i < revStart[v + 1]; i++) dirty[rev[i]] = 1;
    anyDirty = true;
  }
  function endStroke() {
    const lo = dLo * fs[1], hi = dHi * fs[1];
    for (let m = 0; m < M; m++) {
      if (!need[S + m]) continue;
      let pm = depth[S + m];
      pm = pm < lo ? lo : pm > hi ? hi : pm;
      const o = m * KU;
      let any = 0;
      for (let j = 0; j < KU; j++) {
        let pc = depth[candU[o + j]];
        pc = pc < lo ? lo : pc > hi ? hi : pc;
        const d = pc - pm;
        let e = d * d * iD2;
        if (iT2 > 0 && touched[S + m] && touched[candU[o + j]]) { const dtt = firstT[S + m] - firstT[candU[o + j]]; e += dtt * dtt * iT2; }
        if (e !== 0) { hist[o + j] += e; any = 1; }
      }
      if (any) { hasHist[m] = 1; anyHist = true; }
    }
    depth.fill(Infinity); touched.fill(0);
    inStroke = false;
  }
  function pointer(cap, dt = 1 / 120) {
    if (!dynamic) return;
    if (!cap) { if (inStroke) endStroke(); return; }
    ensureDk(true);                                      // the ghosts read the last step's knots
    if (!inStroke) fs[0] = 0;
    fs[0] += dt;
    inStroke = true;
    fs[1] = cap.r;
    const R = cap.r + margin, R2 = R * R;
    // (rows.mjs: Math.hypot of three numbers allocates in V8, so the lengths here are sqrt of the sum of squares)
    const ma0 = cap.a1[0] - cap.a0[0], ma1 = cap.a1[1] - cap.a0[1], ma2 = cap.a1[2] - cap.a0[2], mb0 = cap.b1[0] - cap.b0[0], mb1 = cap.b1[1] - cap.b0[1], mb2 = cap.b1[2] - cap.b0[2];
    const mv = Math.max(Math.sqrt(ma0 * ma0 + ma1 * ma1 + ma2 * ma2), Math.sqrt(mb0 * mb0 + mb1 * mb1 + mb2 * mb2));
    const ns = Math.max(1, Math.min(MAXSUB, Math.ceil(mv / (sweepStep * R))));
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < ns; k++) {
      const t = (k + 1) / ns;
      const ax = cap.a0[0] + t * (cap.a1[0] - cap.a0[0]), ay = cap.a0[1] + t * (cap.a1[1] - cap.a0[1]), az = cap.a0[2] + t * (cap.a1[2] - cap.a0[2]);
      const bx = cap.b0[0] + t * (cap.b1[0] - cap.b0[0]), by = cap.b0[1] + t * (cap.b1[1] - cap.b0[1]), bz = cap.b0[2] + t * (cap.b1[2] - cap.b0[2]);
      const L = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + (bz - az) * (bz - az)) || 1e-9;
      sB[k * 3] = bx; sB[k * 3 + 1] = by; sB[k * 3 + 2] = bz;
      sU[k * 3] = (bx - ax) / L; sU[k * 3 + 1] = (by - ay) / L; sU[k * 3 + 2] = (bz - az) / L; sL[k] = L;
      x0 = Math.min(x0, ax, bx); y0 = Math.min(y0, ay, by); z0 = Math.min(z0, az, bz);
      x1 = Math.max(x1, ax, bx); y1 = Math.max(y1, ay, by); z1 = Math.max(z1, az, bz);
    }
    const eBx = sB[ns * 3 - 3], eBy = sB[ns * 3 - 2], eBz = sB[ns * 3 - 1], eUx = sU[ns * 3 - 3], eUy = sU[ns * 3 - 2], eUz = sU[ns * 3 - 1], eL = sL[ns - 1];
    let nTested = 0;
    let adv = 0;
    if (carry > 0) {
      const ux = cap.b1[0] - cap.a1[0], uy = cap.b1[1] - cap.a1[1], uz = cap.b1[2] - cap.a1[2], ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1e-9;
      adv = ((cap.b1[0] - cap.b0[0]) * ux + (cap.b1[1] - cap.b0[1]) * uy + (cap.b1[2] - cap.b0[2]) * uz) / ul;
    }
    for (let v = 0; v < V; v++) {
      if (!need[v] && v >= S) continue;
      if (carry > 0 && touched[v] && carryT[v] < carry) {
        carryT[v] += dt; carried[v] -= adv;
        if (carried[v] < depth[v]) { depth[v] = carried[v]; markDirty(v); }
      }
      let dm = 0;
      if (v < S) dm = fzMax[v];
      else { const o = (v - S) * KU; for (let j = 0; j < KU; j++) if (wEff[o + j] > 0 && fzMax[candU[o + j]] > dm) dm = fzMax[candU[o + j]]; }
      const pad = R + dm, rb = v * 6;
      if (dm < GHOST_EPS) dm = 0;
      let ox = 0, oy = 0, oz = 0;
      if (drawn) {
        const pd = pad + (slack < 0 ? offVar[v] : slack);
        if (x1 < dBox[rb] - pd || x0 > dBox[rb + 3] + pd || y1 < dBox[rb + 1] - pd || y0 > dBox[rb + 4] + pd || z1 < dBox[rb + 2] - pd || z0 > dBox[rb + 5] + pd) continue;
        const k = ns - 1, bx = sB[k * 3], by = sB[k * 3 + 1], bz = sB[k * 3 + 2], ux = sU[k * 3], uy = sU[k * 3 + 1], uz = sU[k * 3 + 2], L = sL[k];
        let bd = Infinity, bp = -1;
        for (let i = dRowStart[v]; i < dRowStart[v + 1]; i++) {
          for (let c = dchStart[i]; c < dchStart[i + 1]; c++) {
            const cb = c * 6;
            if (x1 < dchBox[cb] - pd || x0 > dchBox[cb + 3] + pd || y1 < dchBox[cb + 1] - pd || y0 > dchBox[cb + 4] + pd || z1 < dchBox[cb + 2] - pd || z0 > dchBox[cb + 5] + pd) continue;
            const p0 = dPolyStart[i] + (c - dchStart[i]) * CH, p1 = Math.min(dPolyStart[i + 1], p0 + CH);
            if (dm > 0) rowGhost(v, dU[p0] | 0, (dU[p1 - 1] | 0) + 1);
            for (let p = p0; p < p1; p++) {
              let px = dP[p * 3], py = dP[p * 3 + 1], pz = dP[p * 3 + 2];
              if (dm > 0) { const u = dU[p], q = (u | 0) * 3, f = u - (u | 0); px += gk[q] + f * (gk[q + 3] - gk[q]); py += gk[q + 1] + f * (gk[q + 4] - gk[q + 1]); pz += gk[q + 2] + f * (gk[q + 5] - gk[q + 2]); }
              const wx = px - bx, wy = py - by, wz = pz - bz;
              const ac = wx * ux + wy * uy + wz * uz;
              const tt = ac > 0 ? 0 : ac < -L ? -L : ac;
              const ex = wx - tt * ux, ey = wy - tt * uy, ez = wz - tt * uz, d2 = ex * ex + ey * ey + ez * ez;
              if (d2 < bd) { bd = d2; bp = p; }
            }
            nTested += p1 - p0;
          }
        }
        if (bp < 0) continue;
        ox = dOff[bp * 3]; oy = dOff[bp * 3 + 1]; oz = dOff[bp * 3 + 2];
      }
      const cx0 = x0 - ox, cy0 = y0 - oy, cz0 = z0 - oz, cx1 = x1 - ox, cy1 = y1 - oy, cz1 = z1 - oz;
      if (cx1 < rowBox[rb] - pad || cx0 > rowBox[rb + 3] + pad || cy1 < rowBox[rb + 1] - pad || cy0 > rowBox[rb + 4] + pad || cz1 < rowBox[rb + 2] - pad || cz0 > rowBox[rb + 5] + pad) continue;
      let g = depth[v], hit = 0;
      for (let i = iRowStart[v]; i < iRowStart[v + 1]; i++) {
        for (let c = chStart[i]; c < chStart[i + 1]; c++) {
          const cb = c * 6;
          if (cx1 < chBox[cb] - pad || cx0 > chBox[cb + 3] + pad || cy1 < chBox[cb + 1] - pad || cy0 > chBox[cb + 4] + pad || cz1 < chBox[cb + 2] - pad || cz0 > chBox[cb + 5] + pad) continue;
          const p0 = iPolyStart[i] + (c - chStart[i]) * CH, p1 = Math.min(iPolyStart[i + 1], p0 + CH);
          if (dm > 0) rowGhost(v, iU[p0] | 0, (iU[p1 - 1] | 0) + 1);
          for (let p = p0; p < p1; p++) {
            let px = iP[p * 3] + ox, py = iP[p * 3 + 1] + oy, pz = iP[p * 3 + 2] + oz;
            if (dm > 0) { const u = iU[p], q = (u | 0) * 3, f = u - (u | 0); px += gk[q] + f * (gk[q + 3] - gk[q]); py += gk[q + 1] + f * (gk[q + 4] - gk[q + 1]); pz += gk[q + 2] + f * (gk[q + 5] - gk[q + 2]); }
            nTested++;
            if (ns === 1) {
              const wx = px - eBx, wy = py - eBy, wz = pz - eBz;
              const ac = wx * eUx + wy * eUy + wz * eUz;
              const tt = ac > 0 ? 0 : ac < -eL ? -eL : ac;
              const ex = wx - tt * eUx, ey = wy - tt * eUy, ez = wz - tt * eUz;
              if (ex * ex + ey * ey + ez * ez < R2) { hit = 1; if (ac < g) g = ac; }
              continue;
            }
            for (let k = 0; k < ns; k++) {
              const wx = px - sB[k * 3], wy = py - sB[k * 3 + 1], wz = pz - sB[k * 3 + 2];
              const ac = wx * sU[k * 3] + wy * sU[k * 3 + 1] + wz * sU[k * 3 + 2];
              const tt = ac > 0 ? 0 : ac < -sL[k] ? -sL[k] : ac;
              const ex = wx - tt * sU[k * 3], ey = wy - tt * sU[k * 3 + 1], ez = wz - tt * sU[k * 3 + 2];
              if (ex * ex + ey * ey + ez * ez < R2) { hit = 1; if (ac < g) g = ac; }
            }
          }
        }
      }
      if (hit) {
        if (!touched[v]) { touched[v] = 1; firstT[v] = fs[0]; counters.rowsTouched++; carryT[v] = 0; carried[v] = g; if (iT2 > 0) markDirty(v); } else if (carry > 0 && g < carried[v]) carried[v] = g;
        if (g < depth[v]) { depth[v] = g; markDirty(v); }
      }
    }
    counters.pointsTested = nTested;
  }

  // stage A: the chain -> the 4 cm knots (skin3's strands(): sleep, the ghosts' frozen displacement, the largest
  // displacement). The knots themselves are made LAZILY, from the chain's displacement dch of the last step, when a
  // stroke step's pointer or a publish first needs them (ensureDk): the same numbers as skin3's every-step strands(),
  // since nothing else reads the knots, the ghosts' frozen displacement or its size between those calls. A stroke
  // step's pointer reads only the ghosts (Dfz, fzMax), which a TOUCHED strand keeps frozen: its knots are left for the
  // next publish of the same step to make (dkSkip), with nothing else changed, since nothing reads them before.
  let dkStale = false, dkSkipped = false;
  const dkSkip = new Uint8Array(S);
  function strands(x) {
    if (dkSkipped) { dkSkip.fill(0); dkSkipped = false; }
    let n = 0;
    for (let s = 0; s < S; s++) {
      const b = s * PC * 3;
      let m2 = 0;
      for (let i = b, e = b + PC * 3; i < e; i += 3) {
        const dx = x[i] - simRest[i], dy = x[i + 1] - simRest[i + 1], dz = x[i + 2] - simRest[i + 2];
        dch[i] = dx; dch[i + 1] = dy; dch[i + 2] = dz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > m2) m2 = d2;
      }
      disp2[s] = m2;
      if (!(m2 > eps2)) {
        awake[s] = 0;
        if (wasAwake[s]) { Dk.fill(0, s * Q * 3, (s + 1) * Q * 3); wasAwake[s] = 0; }
        if (dynamic && !touched[s] && fzMax[s] > 0) { Dfz.fill(0, s * Q * 3, (s + 1) * Q * 3); fzMax[s] = 0; }
        continue;
      }
      awake[s] = 1; wasAwake[s] = 1; n++;
    }
    counters.strandsAwake = n;
    dkStale = n > 0;
  }
  // forGhosts (the pointer): the knots of the strands not touched in this stroke, with their ghosts; the touched ones'
  // knots wait for the next full call (publish), which makes them exactly as one full pass would have (no ghost copy:
  // they were touched when the pass ran)
  function ensureDk(forGhosts = false) {
    if (dkStale) {
      dkStale = false;
      if (dkSkipped) { dkSkip.fill(0); dkSkipped = false; }
      for (let s = 0; s < S; s++) {
        if (!awake[s]) continue;
        if (forGhosts && touched[s]) { dkSkip[s] = 1; dkSkipped = true; continue; }
        knotsOf(s, true);
      }
      return;
    }
    if (!forGhosts && dkSkipped) {
      for (let s = 0; s < S; s++) if (dkSkip[s]) knotsOf(s, false);
      dkSkip.fill(0); dkSkipped = false;
    }
  }
  function knotsOf(s, ghosts) {
    {   // (the body of skin3's per-strand stage A, as it was)
      let mx = 0;
      for (let kq = s * Q, ke = kq + Q; kq < ke; kq++) {
        let dx = 0, dy = 0, dz = 0;
        for (let t = aStart[kq], e = aStart[kq + 1], o = aP0[kq]; t < e; t++, o += 3) {
          const w = aW[t];
          dx += w * dch[o]; dy += w * dch[o + 1]; dz += w * dch[o + 2];
        }
        const c = leanC[kq], sn = leanS[kq], o = kq * 3;
        const rx = c * dx - sn * dy, ry = sn * dx + c * dy;
        Dk[o] = rx; Dk[o + 1] = ry; Dk[o + 2] = dz;
        const d2 = rx * rx + ry * ry + dz * dz;
        if (d2 > mx) mx = d2;
      }
      if (ghosts && dynamic && !touched[s]) { const o = s * Q * 3; for (let i = 0; i < Q * 3; i++) Dfz[o + i] = Dk[o + i]; fzMax[s] = Math.sqrt(mx); }
    }
  }
  // the 2 cm knots the chain reads, from the last step's chain: the even ones are that step's 4 cm knots, the odd ones
  // are made here (T5's taps and lean), each rounded to float32 as the 4 cm knots are
  function knots5() {
    for (let s = 0; s < S; s++) {
      if (!awake[s]) { Dk5.fill(0, s * Q5 * 3, s * Q5 * 3 + NC * 3); continue; }
      for (let j = 0; j < NC; j++) {
        const o = (s * Q5 + j) * 3;
        if ((j & 1) === 0) { const p = (s * Q + (j >> 1)) * 3; Dk5[o] = Dk[p]; Dk5[o + 1] = Dk[p + 1]; Dk5[o + 2] = Dk[p + 2]; continue; }
        const kq = s * Q5 + j;
        let dx = 0, dy = 0, dz = 0;
        for (let t = a5Start[kq], e = a5Start[kq + 1], oo = a5P0[kq]; t < e; t++, oo += 3) {
          const w = a5W[t];
          dx += w * dch[oo]; dy += w * dch[oo + 1]; dz += w * dch[oo + 2];
        }
        const c = lean5C[kq], sn = lean5S[kq];
        Dk5[o] = c * dx - sn * dy; Dk5[o + 1] = sn * dx + c * dy; Dk5[o + 2] = dz;
      }
    }
  }

  // the weights of the rows that are not simulated move towards their targets (skin3's rebuild() without the blend:
  // rows.mjs blends POSED displacements in publish())
  function weights() {
    const step = fs[2];
    let ne = 0;
    const scanHist = anyHist, scanDirty = anyDirty, scanEase = anyEasing;
    anyHist = false; anyDirty = false; anyEasing = false;
    for (let m = 0; m < M; m++) {
      const v = S + m;
      if (!need[v]) continue;
      const o = m * KU;
      if (dynamic && (scanHist || scanDirty || scanEase) && (hasHist[m] || dirty[m] || easing[m])) {
        let still = 1;
        for (let j = 0; j < KU; j++) if (disp2[candU[o + j]] > restEps2) { still = 0; break; }
        if (still && hasHist[m]) { hist.fill(0, o, o + KU); hasHist[m] = 0; dirty[m] = 1; }
        if (hasHist[m]) anyHist = true;
        if (dirty[m]) { setTarget(m); dirty[m] = 0; easing[m] = 1; }
        if (easing[m]) {
          let far = 0, sum = 0;
          for (let j = 0; j < KU; j++) {
            let w = wt[o + j];
            const d = wTar[o + j] - w;
            if (still || (d <= step && d >= -step)) w = wTar[o + j]; else { w += d > 0 ? step : -step; far = 1; }
            wt[o + j] = w; sum += w;
          }
          if (far) { const inv = 1 / sum; for (let j = 0; j < KU; j++) wt[o + j] *= inv; ne++; anyEasing = true; } else easing[m] = 0;
        }
      }
      for (let j = 0; j < KU; j++) wEff[o + j] = wt[o + j];
    }
    counters.rowsEasing = ne;
  }

  // ------------------------------------------------------------------------------------------- Stage 2: publish ---
  const NC = ST.meta.NC, KN = ST.meta.KN, CPK = ST.meta.KSTEP / ST.meta.CSTEP;   // 43 chain points, 22 knots, 2 chain links a knot
  if (NC > Q5 || (KN - 1) * CPK + 1 !== NC) throw new Error("rows.mjs: chain samples do not match the knots");
  const G = ST.meta.G, L = ST.meta.nLocks;
  const rowId = T.rowId;
  const prox = ST.prox_c5, matc = new Float32Array(S * NC);
  for (let s = 0; s < S; s++) for (let j = 0; j < NC; j++) matc[s * NC + j] = ST.meta.chainTail[j] * ST.meta.DS * 100;
  // the chain: lib/chain.mjs, drawpose_fast re-laid with the same arithmetic (bit-identical: chain_check.mjs); opts.chain
  // "drawpose" uses the drawpose_fast copy itself (the A/B of drive.mjs --chain drawpose)
  const makeChain = opts.chain === "drawpose" ? createDrawPose : createChain;
  const dp = makeChain({ G: S, P: NC, drawnP: NC, materialCm: matc, rest: prox }, { level: opts.level ?? 2, eps: opts.eps ?? 2e-5 });
  const xc = new Float64Array(S * NC * 3);              // the chain's input: proxy + displacement (double, so U = D exactly)
  const R64 = new Float64Array(G * KN * 3);             // every rig strand's posed displacement (double)
  const rows = new Float32Array(G * KN * 4);
  const lockT = new Float32Array(L * KN);
  const lockOf = ST.lock_of, lockW = ST.lock_w;
  const acc = new Float64Array(L * KN * 4);
  const rate = opts.rate ?? 0.34;
  let hasPrev = false;
  const simG = new Int32Array(S), rebG = new Int32Array(M);
  for (let s = 0; s < S; s++) simG[s] = rowId[s];
  for (let m = 0; m < M; m++) rebG[m] = rowId[S + m];
  const candG3 = new Int32Array(M * KU);                // a candidate's rig row offset in R64 (simulated rows only)
  for (let i = 0; i < M * KU; i++) { if (!(candU[i] >= 0 && candU[i] < S)) throw new Error("rows.mjs: a stand-in candidate is not a simulated row"); candG3[i] = simG[candU[i]] * KN * 3; }

  function publish(dt, dsim) {
    // D4: the chain per simulated strand on its proxy, 2 cm links
    const src = dsim || null;
    if (!src) { ensureDk(); knots5(); }
    for (let s = 0; s < S; s++) {
      for (let j = 0; j < NC; j++) {
        const o = (s * NC + j) * 3;
        if (src) { xc[o] = prox[o] + src[o]; xc[o + 1] = prox[o + 1] + src[o + 1]; xc[o + 2] = prox[o + 2] + src[o + 2]; }
        else { const p = (s * Q5 + j) * 3; xc[o] = prox[o] + Dk5[p]; xc[o + 1] = prox[o + 1] + Dk5[p + 1]; xc[o + 2] = prox[o + 2] + Dk5[p + 2]; }
      }
    }
    const P = dp.apply(xc);
    // rows: the simulated strands' own posed displacement at the knots (straight into their rig rows), then the
    // rebuilt ones from their candidates' (read back from those rows: the same doubles)
    for (let s = 0; s < S; s++) {
      const ro = simG[s] * KN * 3;
      for (let q = 0; q < KN; q++) {
        const a = (s * NC + q * CPK) * 3, o = ro + q * 3;
        R64[o] = P[a] - prox[a]; R64[o + 1] = P[a + 1] - prox[a + 1]; R64[o + 2] = P[a + 2] - prox[a + 2];
      }
    }
    for (let m = 0; m < M; m++) {
      const o = rebG[m] * KN * 3, wo = m * KU;
      for (let i = 0; i < KN * 3; i++) R64[o + i] = 0;
      for (let j = 0; j < KU; j++) {
        const w = wEff[wo + j];
        if (!(w > 0)) continue;
        const a = candG3[wo + j];
        for (let i = 0; i < KN * 3; i++) R64[o + i] += w * R64[a + i];
      }
    }
    // the float32 rows and, in the same pass (the same order per lock and knot), the per-lock switch's sums
    // (core.py lock_switch): the lock's weighted mean and spread of its strands' displacement
    acc.fill(0);
    for (let g = 0; g < G; g++) {
      const w = lockW[g], a = lockOf[g] * KN * 4, b = g * KN * 3, ro = g * KN * 4;
      for (let q = 0; q < KN; q++) {
        const x = R64[b + 3 * q], y = R64[b + 3 * q + 1], z = R64[b + 3 * q + 2], o = a + 4 * q, r = ro + 4 * q;
        rows[r] = x; rows[r + 1] = y; rows[r + 2] = z; rows[r + 3] = 0;
        acc[o] += w * x; acc[o + 1] += w * y; acc[o + 2] += w * z; acc[o + 3] += w * (x * x + y * y + z * z);
      }
    }
    const r = rate * dt * 24;
    for (let k = 0; k < L * KN; k++) {
      const o = 4 * k, mx = acc[o], my = acc[o + 1], mz = acc[o + 2];
      const vr = acc[o + 3] - (mx * mx + my * my + mz * mz);
      const sd = Math.sqrt(vr > 0 ? vr : 0);
      let u = (sd - ST.meta.PART_FROM) / ST.meta.PART_SCALE;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      let t = Math.fround(u * u * (3 - 2 * u));
      if (hasPrev && r > 0) {
        const p = lockT[k], lo = Math.fround(p - r), hi = Math.fround(p + r);
        t = t < lo ? lo : t > hi ? hi : t;
      }
      lockT[k] = t;
    }
    hasPrev = true;
    counters.publishes++;
  }

  // ------------------------------------------------------------------------- the strip's own rows (opts.strip) ---
  // strip.mjs reads 71 rig strands (the strip set's lock and top rows). Their posed displacement for the strip comes
  // from the chain on 8 mm links (the contract's 2 cm links put the strip's drawn points 1.9 px off at p99:
  // strip_diag.py): the 46 simulated strands they need (their own, and the 12 stand-in candidates of each rebuilt
  // one), proxies at tail samples 0, 2, ..., 170, stage A at the 8 mm knots (tables k2), then the rebuild of the 47
  // with the same stand-in weights. Output stripRows: Float32Array 71 x 86 x 4 (local row r = SF.sf_rows[r], knot q
  // at tail 2 q, xyz m, w = 0). The GPU rows are untouched. publishStrip(dsimF) after publish(); dsimF (optional,
  // 46 x 86 x 3) replaces stage A (the true-motion drive).
  let publishStrip = null, stripRows = null, stripInfo = null;
  if (opts.strip) {
    const { SF, T2 } = opts.strip;
    const NR = SF.sf_rows.length, NS = SF.sf_sim.length, NKF = SF.meta.NK, KSF = SF.meta.KSTEP, Q2 = T2.meta.Q;
    if (T2.meta.KSTEP !== KSF || T2.meta.S !== S || NKF > Q2) throw new Error("rows.mjs: strip tables do not match");
    const simF = SF.sf_sim, rowsim = SF.sf_rowsim, rowreb = SF.sf_rowreb, proxF = SF.sf_prox;
    const liOf = new Int32Array(S).fill(-1);
    for (let i = 0; i < NS; i++) liOf[simF[i]] = i;
    for (let r = 0; r < NR; r++) {
      if (rowsim[r] >= 0 && liOf[rowsim[r]] < 0) throw new Error("rows.mjs: a strip row's strand is not among the strip's simulated strands");
      if (rowreb[r] >= 0) for (let j = 0; j < KU; j++) if (liOf[candU[rowreb[r] * KU + j]] < 0) throw new Error("rows.mjs: a strip row's stand-in candidate is not among the strip's simulated strands (a candidate table override?)");
    }
    const a2Start = T2.a1Start, a2W = T2.a1W, l2C = T2.leanC, l2S = T2.leanS;
    const a2P0 = tapStarts(a2Start, T2.a1Idx, S * Q2);
    const matF = new Float32Array(NS * NKF);
    for (let i = 0; i < NS; i++) for (let j = 0; j < NKF; j++) matF[i * NKF + j] = SF.meta.knotTail[j] * ST.meta.DS * 100;
    const dpF = makeChain({ G: NS, P: NKF, drawnP: NKF, materialCm: matF, rest: proxF }, { level: opts.level ?? 2, eps: opts.eps ?? 2e-5 });
    const xcF = new Float64Array(NS * NKF * 3), DpF = new Float64Array(NS * NKF * 3), accF = new Float64Array(NKF * 3);
    const candF3 = new Int32Array(M * KU).fill(-1);       // a candidate's offset in DpF (the strip's simulated strands)
    for (let i = 0; i < M * KU; i++) if (liOf[candU[i]] >= 0) candF3[i] = liOf[candU[i]] * NKF * 3;
    stripRows = new Float32Array(NR * NKF * 4);
    stripInfo = { rows: NR, simulated: NS, knots: NKF, kstep: KSF, links: NS * (NKF - 1) };
    publishStrip = function (dsimF) {
      for (let i = 0; i < NS; i++) {
        const s = simF[i];
        for (let j = 0; j < NKF; j++) {
          const o = (i * NKF + j) * 3;
          if (dsimF) { xcF[o] = proxF[o] + dsimF[o]; xcF[o + 1] = proxF[o + 1] + dsimF[o + 1]; xcF[o + 2] = proxF[o + 2] + dsimF[o + 2]; continue; }
          if (!awake[s]) { xcF[o] = proxF[o]; xcF[o + 1] = proxF[o + 1]; xcF[o + 2] = proxF[o + 2]; continue; }
          const kq = s * Q2 + j;
          let dx = 0, dy = 0, dz = 0;
          for (let t = a2Start[kq], e = a2Start[kq + 1], oo = a2P0[kq]; t < e; t++, oo += 3) { const w = a2W[t]; dx += w * dch[oo]; dy += w * dch[oo + 1]; dz += w * dch[oo + 2]; }
          const c = l2C[kq], sn = l2S[kq];
          xcF[o] = proxF[o] + Math.fround(c * dx - sn * dy); xcF[o + 1] = proxF[o + 1] + Math.fround(sn * dx + c * dy); xcF[o + 2] = proxF[o + 2] + Math.fround(dz);
        }
      }
      const P = dpF.apply(xcF);
      for (let i = 0; i < NS * NKF * 3; i++) DpF[i] = P[i] - proxF[i];
      for (let r = 0; r < NR; r++) {
        const o = r * NKF * 4;
        if (rowsim[r] >= 0) {
          const a = liOf[rowsim[r]] * NKF * 3;
          for (let q = 0; q < NKF; q++) { stripRows[o + 4 * q] = DpF[a + 3 * q]; stripRows[o + 4 * q + 1] = DpF[a + 3 * q + 1]; stripRows[o + 4 * q + 2] = DpF[a + 3 * q + 2]; stripRows[o + 4 * q + 3] = 0; }
          continue;
        }
        // the rebuilt row: sum over its candidates in order (each value's sum is the same sequence of double adds as a
        // per-knot loop over the candidates)
        const wo = rowreb[r] * KU;
        accF.fill(0);
        for (let j = 0; j < KU; j++) {
          const w = wEff[wo + j];
          if (!(w > 0)) continue;
          const a = candF3[wo + j];
          for (let i = 0; i < NKF * 3; i++) accF[i] += w * DpF[a + i];
        }
        for (let q = 0; q < NKF; q++) { stripRows[o + 4 * q] = accF[3 * q]; stripRows[o + 4 * q + 1] = accF[3 * q + 1]; stripRows[o + 4 * q + 2] = accF[3 * q + 2]; stripRows[o + 4 * q + 3] = 0; }
      }
    };
  }

  return {
    rows, lockT, counters, pointer, Dk5, Dk, KN, NC, Q5, G, L, publishStrip, stripRows, stripInfo,
    step(x, dt = 1 / 120) {
      strands(x);
      fs[2] = ease * dt * 24;
      weights();
    },
    publish,
    reset() {
      depth.fill(Infinity); touched.fill(0); Dfz.fill(0); fzMax.fill(0); inStroke = false;
      initWeights();
      lockT.fill(0); hasPrev = false;
    },
    // the rebuilt strands' candidates (simulated rows, = index into strandIds) and their weights now; rig ids per row
    weights: { S, M, KU, cand: candU, weight: wEff, eased: wt, target: wTar, depth, touched, rowId },
    setOverride(pick) { override = pick; },
    chainStats() { return dp.stats(); },        // {msLast, skipped, limited} of the chain (allocates: not per frame)
    info: { standin: mode, K: KU, top: TOP, Q, Q5, NC, KN, chainLevel: opts.level ?? 2, chain: dp.kind },
  };
}
