// JOB L7a, unit PA, step 5: the hair's core that takes a pointer's capsules. Own code; no Node-only call (the same file
// loads in Node and in a page's module Worker). WHICH: the UNCHANGED fc_ramp/chain/sim_core_fb.mjs, run with deg 0 and
// speed 1 and handed pa_set.mjs as its core module, so that the set's `finger` is a step source of ours and nothing else
// differs (the solver fc_ramp/chain/hair_fb.mjs, the rows stage2/geom/rows.mjs and the set fc_ramp/set_fc are the page's,
// unchanged; no copy of the core is made).
//
// UNITS. Capsules {a0, b0, a1, b1, r} are in the solver's frame and units (the room at A1 / 1.116, see pa_cam.mjs).
// STEPS. The core steps the solver at DT = 1/120 s; step k covers [k DT, (k + 1) DT]; frame f >= 1 is steps 2 (f - 1) and
// 2 (f - 1) + 1 (sim_core_fb.mjs nextFrame(fingerBase) with fingerBase = 2 (f - 1), the page's clock); frame 0 steps
// nothing. The core asks its finger for step k as finger(k DT, (k + 1) DT) (also from near(k) / touchNear(k), which only
// read); the hook turns that back into k = round(t0 x 120) and asks the source for step k.
//
//   const P = await createPaCore({ urls: { simCore, core, solver, rows }, read })   // one at a time (pa_set.mjs)
//     P.C              the sim core (sim_core_fb.mjs's object: frame0(), nextFrame(fingerBase), near(k), touchNear(k), solver ...)
//     P.capsules       the set's static capsules exactly as buildSet hands them to the solver (capsules + lidCapsules)
//     P.setSource(src) src.capsAt(k) -> [] or [capsule]: what the solver takes at step k (null: no finger)
//   pointerData({ camera, span, capsules }) -> the `data` the pointer reads (span = span/depth_span.json parsed)
//   pointerSource(pointer, k0) -> a source: steps the pointer once per solver step, in order, from step k0 (the path's
//     time 0); step k is pointer.update((k - k0) / 120, (k - k0 + 1) / 120); before k0: no capsule, pointer not stepped.
//     Asking for step k steps the pointer up to k (and keeps the last 16 steps' capsules, copied), so near(k) asked
//     before the solver's frame, or a page asleep that asks every frame, moves the pointer by its own clock exactly as
//     stepping does: the capsule of step k is a function of the path and k only.
//   recordedSource(coreModule, js, restF, deg, speed) -> a source giving the set's recorded finger turned by deg and
//     sped up by speed exactly as sim_core_fb.mjs does (PA2).
export const DT = 1 / 120;
const NONE = [];

export async function createPaCore({ urls, read }) {
  const base = await import(urls.core);
  const setUrl = new URL("./pa_set.mjs", import.meta.url).href;
  const SM = await import(setUrl);
  const { createSimCore } = await import(urls.simCore);
  let src = null;
  SM._configure(base, (t0, t1) => (src ? src.capsAt(Math.round(t0 * 120)) : NONE));
  const C = await createSimCore({ urls: { core: setUrl, solver: urls.solver, rows: urls.rows }, read, deg: 0, speed: 1 });
  const S = SM._lastSet();
  return { C, capsules: S.data.capsules, set: S, setSource(s) { src = s; } };
}

export function pointerData({ camera, span, capsules }) {
  return {
    camera,
    depthSpan: { cell: span.cell, x0: span.x0, y0: span.y0, nx: span.nx, ny: span.ny, near: Float64Array.from(span.near), far: Float64Array.from(span.far), inside: Uint8Array.from(span.inside) },
    capsules,
    planes: [],
  };
}

const copyCap = (c) => ({ a0: [c.a0[0], c.a0[1], c.a0[2]], b0: [c.b0[0], c.b0[1], c.b0[2]], a1: [c.a1[0], c.a1[1], c.a1[2]], b1: [c.b1[0], c.b1[1], c.b1[2]], r: c.r });

export function pointerSource(pointer, k0) {
  const N = 16, ring = new Array(N);
  let next = k0;
  return {
    k0,
    get stepped() { return next; },
    capsAt(k) {
      if (k < k0) return NONE;
      if (k < next - N) throw new Error(`pointerSource: step ${k} is no longer kept (next ${next})`);
      while (next <= k) {
        const cl = pointer.update((next - k0) / 120, (next - k0 + 1) / 120);
        ring[next % N] = cl.length ? [copyCap(cl[0])] : NONE;
        next++;
      }
      return ring[k % N];
    },
  };
}

export function recordedSource(coreModule, js, restF, deg, speed) {
  const S = coreModule.buildSet(js, restF, {});
  const { G, P, rest } = S.data;
  const heldC = js.heldA2 ? Int32Array.from(js.heldA2) : S.data.held;
  let cx = 0, cy = 0;
  for (let g = 0; g < G; g++) { const q = (g * P + heldC[g] - 1) * 3; cx += rest[q]; cy += rest[q + 1]; }
  cx /= G; cy /= G;
  const cs = Math.cos(deg * Math.PI / 180), sn = Math.sin(deg * Math.PI / 180);
  const rot = (v) => [cx + (v[0] - cx) * cs - (v[1] - cy) * sn, cy + (v[0] - cx) * sn + (v[1] - cy) * cs, v[2]];
  const finger = (t0, t1) => {
    const cl = S.finger(t0 * speed, t1 * speed);
    if (deg === 0) return cl;
    return cl.map((c) => ({ a0: rot(c.a0), b0: rot(c.b0), a1: rot(c.a1), b1: rot(c.b1), r: c.r }));
  };
  return { capsAt: (k) => finger(k * DT, (k + 1) * DT), fingerEndS: S.fingerEndS / speed, tieCentre: [cx, cy] };
}
