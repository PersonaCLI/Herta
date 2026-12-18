// JOB L7b1, unit UB (2026-12-12): THE SECOND LIMB OF THE PAGE'S STILL STATE (FINGER_RULE_PLAN.md ruling 5). Own code, no
// import, no Node-only call: the page's worker (ub_worker.mjs) imports it, and so does the offline check
// (tools/ub_l2_offline.mjs) on UA's kept positions, so the check runs the very lines the page runs. Used with frule=l7b only.
//
// THE RULE (ruling 5, word for word in substance; THE THREE NUMBERS ARE THE ORCHESTRATOR'S, not tuned here):
//   c = the number of frames in a row, ending at this frame, on each of which (a) the first limb's pointer condition holds
//   (the pointer is up or its capsule is at least WAKE_D = 0.1 m from the hair, by the page's own measure: the worker's
//   near() of the next frame's step, the one the first limb reads) and (b) no strand point moved more than MOVE_MM = 1.0 mm
//   (in the room) from the frame before. When (a) or (b) fails, c is 0 and both sums are cleared. The stretch is cut into
//   blocks of BLOCK = 60 frames from its first frame. At c = 60 k with k >= KMIN = 6 the mean position of every strand point
//   over block k is compared with its mean over block k - 1: if no point's two means are more than DRIFT_MM = 0.25 mm (room)
//   apart, the limb FIRES. (The page then puts itself STILL on that frame only if the strands are not the rest's bits, the
//   page's own rule has not put it ASLEEP and the cloth is within the first limb's own measure: those tests are the page's.)
// STATE: two sums of the points' positions in double precision, Float64Array(3 n) each (n strand points; 2 x 24 n bytes),
// the count c and a flag; no ring of frames. The strand points are the first limb's: solver points j < count (PB's PTS).
// UNITS: positions in solver units; MOVE_MM and DRIFT_MM in room millimetres; scaleMm = the set's scale x 1e3 (1.116e3).
export const L2 = { MOVE_MM: 1.0, DRIFT_MM: 0.25, KMIN: 6, BLOCK: 60 };
export const L2_VERSION = "ub-still2-1";

export function createLimb2(n) {
  let cur = new Float64Array(3 * n), prev = new Float64Array(3 * n);
  let c = 0, havePrev = false;
  const clear = () => { c = 0; cur.fill(0); havePrev = false; };
  return {
    bytes: 2 * 3 * n * 8,
    get c() { return c; },
    reset: clear,
    // condA: (a) holds on this frame; moveMm: the largest move of a strand point from the frame before (room mm);
    // X: positions (solver units; point q at X[3 q ..]); idx: the strand points' indices into X (null: 0 .. n - 1)
    feed(condA, moveMm, X, idx, scaleMm) {
      if (!condA || !(moveMm <= L2.MOVE_MM)) { clear(); return { c: 0, fire: false }; }
      c++;
      if (idx) { for (let i = 0; i < n; i++) { const q = 3 * idx[i], o = 3 * i; cur[o] += X[q]; cur[o + 1] += X[q + 1]; cur[o + 2] += X[q + 2]; } }
      else { for (let o = 0; o < 3 * n; o++) cur[o] += X[o]; }
      if (c % L2.BLOCK !== 0) return { c, fire: false };
      const k = c / L2.BLOCK;
      let drift = null;
      if (havePrev) {
        let m = 0;
        for (let o = 0; o < 3 * n; o += 3) {
          const dx = cur[o] / L2.BLOCK - prev[o] / L2.BLOCK, dy = cur[o + 1] / L2.BLOCK - prev[o + 1] / L2.BLOCK, dz = cur[o + 2] / L2.BLOCK - prev[o + 2] / L2.BLOCK;
          const d = dx * dx + dy * dy + dz * dz; if (d > m) m = d;
        }
        drift = Math.sqrt(m) * scaleMm;
      }
      const t = prev; prev = cur; cur = t; cur.fill(0); havePrev = true;
      const fire = k >= L2.KMIN && drift !== null && drift <= L2.DRIFT_MM;
      return { c, k, drift, fire };
    },
  };
}
