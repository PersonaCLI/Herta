// JOB L3e, unit FB: A CHANGED COPY of hb_cost/chain/sim_core_hb.mjs (sha256 8e47711d..., fb_hold/copies.json). Changed (marked "FB"):
//  - the set is the caller's (FB's fb_hold/set_fb: a2's strand.json with `held` raised, plus `touchFrom` and `heldA2`);
//    data.touchFrom = js.touchFrom goes to the solver (fb_hold/chain/hair_fb.mjs: where the finger may act);
//  - the finger's turning centre is computed from js.heldA2 (a2's held), exactly as before, so it does not move with
//    the new set (TAIL_BOW_PLAN.md FB step 4); with no heldA2 key it is computed from held as before;
//  - touchNear(kStep): like near(), but only over the strand points below touchFrom (the no-touch zone, held points
//    included), in metres (room: x SCALE); reads only. nextFrame's result adds the solver's touch counters.
//  - FB ROUND 2: data.sFrom = js.heldA2 goes to the solver (the root zone measured from a2's last held point, r2/decision.json);
// Nothing else changed: the rows, the finger's path, the clock, maxMove and near() are HB's.
// JOB L3c4, unit HB: A CHANGED COPY of eb_motion/chain/sim_core.mjs (sha256 in hb_cost/copies.json). The solver, the rows and
// the finger are EB's; changed (marked "HB"):
//  - nextFrame(fingerBase): undefined = EB's finger clock (the solver's own step counter k); a number = the finger's step
//    index for this frame's first substep (the page's clock: the solver does not step while it sleeps, the finger's time
//    goes on); null = the finger away (no capsule). With fingerBase = 2 (frame - 1) it is EB's frame exactly.
//  - each frame reports maxMove: the largest move of a solver point (j < count) over the frame, in metres (x x SCALE);
//  - near(kStep): the smallest distance (metres) between the finger's capsule at substeps kStep, kStep + 1 and the
//    solver's points (j < count), minus the capsule's radius; Infinity when the finger is away. Reads only.
// JOB L3c2, unit EB: the solver and the rows, as the live chain runs them. Own code, written after
// tail_clip/fa_fibres/drive_fa.mjs (FA's driver: the same calls in the same order) and tail_sim/tb_motion/flick.mjs
// (the turned / faster finger). No Node-only API: the same module runs in Node (the offline checks) and in the page's
// module Worker. It imports, read-only and unchanged, combined1/run/core.mjs (buildSet, P_STAGE1),
// combined1/solver/hair_bd.mjs (the adopted solver) and stage2/geom/rows.mjs (Stage 2's rows); the caller passes their
// URLs and a byte reader.
//
//   const C = await createSimCore({ urls: {core, solver, rows}, read: async (key) => Uint8Array, deg, speed })
//     keys read: "set/strand.json", "set/<restFile>", "prep.json", "k10/skin.json", "k10/skin.bin", "k5/skin.json",
//                "k5/skin.bin", "static/meta.json", "static/<file>" for every file meta.json lists with a dtype
//   C.frame0()          -> { rows, lockT, x }   frame 0 (after reset; rows stepped with dt 1/24 and published, as FA)
//   C.nextFrame()       -> { rows, lockT, x }   two solver steps of 1/120 s (finger, solver, x', rows.pointer, rows.step)
//                          and one rows.publish(1/60): the next 60 Hz frame
//   rows: Float32Array 800 x 22 x 4 (rows.mjs's own buffer), lockT: Float32Array 44 x 22, x: solver.x (tail frame)
// The finger (flick.mjs): set a2's own finger (core.mjs buildSet: tc_collar/set_d198_a2, lid ON), its clock run
// `speed` times as fast, turned by `deg` about the tail frame's vertical through the tie's centre (the mean of the
// strands' last held rest points, x and y). params = P_STAGE1 with gravity 9.81 / scale (prep.json).
// x' (FA ruling 3): a copy of solver.x whose trimmed points (j >= count[g]) take their strand's last kept point's
// displacement; the solver's own state is never written.

const DT = 1 / 120;
const TYPES = { int32: Int32Array, float32: Float32Array, float64: Float64Array, uint8: Uint8Array, int64: BigInt64Array, uint16: Uint16Array, int16: Int16Array, uint32: Uint32Array };
const td = new TextDecoder();
const json = (b) => JSON.parse(td.decode(b));
const own = (b) => { const ab = new ArrayBuffer(b.byteLength); new Uint8Array(ab).set(b); return ab; };

async function loadTables(read, tag) {
  const meta = json(await read(`${tag}/skin.json`));
  const ab = own(await read(`${tag}/skin.bin`));
  const T = { meta, dir: tag };
  for (const [k, d] of Object.entries(meta.arrays)) T[k] = new TYPES[d.dtype](ab, d.offset, d.length);
  return T;
}
async function loadStatic(read) {
  const meta = json(await read("static/meta.json"));
  const out = { meta, dir: "static" };
  for (const [name, d] of Object.entries(meta.files)) {
    if (!d.dtype) continue;
    const ab = own(await read(`static/${name}`));
    const key = name.replace(/\.[a-z0-9]+$/, "");
    out[key] = new TYPES[d.dtype](ab);
    out[key].shape = d.shape;
  }
  return out;
}

export async function createSimCore({ urls, read, deg = 0, speed = 1 }) {
  const core = await import(urls.core);
  const { createSolver } = await import(urls.solver);
  const { createRows } = await import(urls.rows);
  const js = json(await read("set/strand.json"));
  const restF = new Float32Array(own(await read(`set/${js.restFile}`)));
  const S = core.buildSet(js, restF, {});
  if (js.touchFrom) S.data.touchFrom = Int32Array.from(js.touchFrom);   // FB
  if (js.heldA2) S.data.sFrom = Int32Array.from(js.heldA2);   // FB round 2: the root zone measured from a2's last held point
  const heldC = js.heldA2 ? Int32Array.from(js.heldA2) : S.data.held;   // FB: the finger's centre from a2's held
  const prep = json(await read("prep.json"));
  const SCALE = prep.scale;
  const params = { ...core.P_STAGE1, gravity: 9.81 / SCALE };
  const T10 = await loadTables(read, "k10"), T5 = await loadTables(read, "k5"), ST = await loadStatic(read);
  const { G, P, count, held, rest } = S.data;
  if (JSON.stringify(js.strandIds) !== JSON.stringify(T10.meta.strandIds)) throw new Error("strand order differs from the tables'");
  for (let i = 0; i < rest.length; i++) if (rest[i] !== T10.simRest[i]) throw new Error("set rest differs from the tables' simRest at " + i);
  const R = createRows(T10, T5, ST, { standin: "hard", chain: "relaid" });
  // the turned, faster finger (flick.mjs)
  let cx = 0, cy = 0;
  for (let g = 0; g < G; g++) { const q = (g * P + heldC[g] - 1) * 3; cx += rest[q]; cy += rest[q + 1]; }   // FB: heldC (was held)
  cx /= G; cy /= G;
  const cs = Math.cos(deg * Math.PI / 180), sn = Math.sin(deg * Math.PI / 180);
  const rot = (v) => [cx + (v[0] - cx) * cs - (v[1] - cy) * sn, cy + (v[0] - cx) * sn + (v[1] - cy) * cs, v[2]];
  const finger = (t0, t1) => {
    const cl = S.finger(t0 * speed, t1 * speed);
    if (deg === 0) return cl;
    return cl.map((c) => ({ a0: rot(c.a0), b0: rot(c.b0), a1: rot(c.a1), b1: rot(c.b1), r: c.r }));
  };
  const solver = createSolver(S.data, params);
  solver.reset();
  const X = solver.x;
  const xc = new Float32Array(X.length);
  const last = new Int32Array(G); for (let g = 0; g < G; g++) last[g] = count[g] - 1;
  function copies() {
    xc.set(X);
    for (let g = 0; g < G; g++) {
      const qa = (g * P + last[g]) * 3;
      const dx = X[qa] - rest[qa], dy = X[qa + 1] - rest[qa + 1], dz = X[qa + 2] - rest[qa + 2];
      for (let j = count[g]; j < P; j++) { const q = (g * P + j) * 3; xc[q] = rest[q] + dx; xc[q + 1] = rest[q + 1] + dy; xc[q + 2] = rest[q + 2] + dz; }
    }
  }
  let k = 0, frame = -1;
  // HB: the largest move of a solver point over a frame (metres), and the finger's distance to the hair (metres)
  const xPrev = new Float64Array(X.length);
  function maxMoveSince() {
    let m = 0;
    for (let g = 0; g < G; g++) for (let j = 0; j < count[g]; j++) {
      const q = (g * P + j) * 3;
      const dx = X[q] - xPrev[q], dy = X[q + 1] - xPrev[q + 1], dz = X[q + 2] - xPrev[q + 2];
      const d2 = dx * dx + dy * dy + dz * dz; if (d2 > m) m = d2;
    }
    return Math.sqrt(m) * SCALE;
  }
  function segPointD2(a, b, p) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const L = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
    const t = L > 0 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L)) : 0;
    const d = [ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]];
    return d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  }
  function near(kStep) {
    let best = Infinity;
    for (let s = 0; s < 2; s++) {
      const cl = finger((kStep + s) * DT, (kStep + s + 1) * DT);
      for (const c of cl) {
        for (const [a, b] of [[c.a0, c.b0], [c.a1, c.b1]]) {
          for (let g = 0; g < G; g++) for (let j = 0; j < count[g]; j++) {
            const q = (g * P + j) * 3;
            const d = Math.sqrt(segPointD2(a, b, [X[q], X[q + 1], X[q + 2]])) - c.r;
            if (d < best) best = d;
          }
        }
      }
    }
    return best * SCALE;
  }
  // FB: the finger's distance to the no-touch zone (strand points j < touchFrom[g]), metres in the room; and where
  const TFz = js.touchFrom ? Int32Array.from(js.touchFrom) : held;
  function touchNear(kStep) {
    let best = Infinity, bg = -1, bj = -1;
    for (let s = 0; s < 2; s++) {
      const cl = finger((kStep + s) * DT, (kStep + s + 1) * DT);
      for (const c of cl) {
        for (const [a, b] of [[c.a0, c.b0], [c.a1, c.b1]]) {
          for (let g = 0; g < G; g++) for (let j = 0; j < TFz[g]; j++) {
            const q = (g * P + j) * 3;
            const d = Math.sqrt(segPointD2(a, b, [X[q], X[q + 1], X[q + 2]])) - c.r;
            if (d < best) { best = d; bg = g; bj = j; }
          }
        }
      }
    }
    return { d: best * SCALE, g: bg, j: bj };
  }
  const timing = { solverMs: 0, rowsMs: 0 };
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  return {
    G, P, SCALE, params, deg, speed, tieCentre: [cx, cy], timing, solver,
    frame0() {
      copies();
      const t0 = now();
      R.step(xc, 1 / 24);
      R.publish(1 / 24);
      timing.rowsMs += now() - t0;
      frame = 0;
      return { frame, rows: R.rows, lockT: R.lockT, x: X };
    },
    nextFrame(fingerBase) {
      let sMs = 0, rMs = 0;
      xPrev.set(X);   // HB
      for (let s = 0; s < 2; s++) {
        const cl = fingerBase === undefined ? finger(k * DT, (k + 1) * DT) : fingerBase === null ? [] : finger((fingerBase + s) * DT, (fingerBase + s + 1) * DT);   // HB
        const t0 = now();
        solver.step(DT, cl);
        const t1 = now();
        copies();
        R.pointer(cl.length ? cl[0] : null, DT);
        R.step(xc, DT);
        const t2 = now();
        sMs += t1 - t0; rMs += t2 - t1;
        k++;
      }
      const t3 = now();
      R.publish(1 / 60);
      rMs += now() - t3;
      timing.solverMs += sMs; timing.rowsMs += rMs;
      frame++;
      const sst = solver.stats();   // FB: the solver's touch counters (cumulative)
      return { frame, rows: R.rows, lockT: R.lockT, x: X, solverMs: sMs, rowsMs: rMs, maxMove: maxMoveSince(), steps: k, touchCut: sst.touchCut || 0, touchPushed: sst.touchPushed || 0 };
    },
    near,   // HB
    touchNear,   // FB
    heldCentre: heldC,   // FB
    stats: () => solver.stats(),
  };
}
