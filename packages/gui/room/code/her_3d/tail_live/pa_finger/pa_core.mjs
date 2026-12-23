// JOB L7a, unit PA, step 5: the pointer's capsules as a source of steps, for vx_one/hand_worker.mjs. Own code; no Node-only call. VX
// (2026-12-23): what handed them to the solver of 0.2.0's ponytail (createPaCore, recordedSource) went with it; vw_hairs/code has it.
//
// UNITS. Capsules {a0, b0, a1, b1, r} are in the solver's frame and units (the room at A1 / 1.116, see pa_cam.mjs).
// STEPS. Step k covers [k / 120, (k + 1) / 120] s; frame f >= 1 is steps 2 (f - 1) and 2 (f - 1) + 1; frame 0 steps nothing.
//
//   pointerData({ camera, span, capsules }) -> the `data` the pointer reads (span = span/depth_span.json parsed)
//   pointerSource(pointer, k0) -> a source: steps the pointer once per solver step, in order, from step k0 (the path's
//     time 0); step k is pointer.update((k - k0) / 120, (k - k0 + 1) / 120); before k0: no capsule, pointer not stepped.
//     Asking for step k steps the pointer up to k (and keeps the last 16 steps' capsules, copied), so near(k) asked
//     before the hair's frame, or a page asleep that asks every frame, moves the pointer by its own clock exactly as
//     stepping does: the capsule of step k is a function of the path and k only.
const NONE = [];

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

