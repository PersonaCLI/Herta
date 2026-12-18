// ZG (own code): the two maps of METHOD ("safe_of", "outside_of") made in plain JavaScript when a pose is set, by the rule the CPU
// reference uses: OpenCV's distanceTransform with DIST_L2 and a 5 x 5 mask (an integer chamfer: steps 1, 1.4 and 2.1969 in 16.16
// fixed point, a forward and a backward raster sweep), and, for the labels, its pixel-label variant (every zero sample is a label in
// raster order; a sample takes the label of the neighbour its smallest sum came through, the first such neighbour in sweep order on
// ties). Written from the published method (Borgefors' chamfer distances) and checked against cv2 on this unit's own masks
// (tools/zg_maps_test.mjs, checks/maps.json), not copied from any code.
//   chamfer(src, W, H, wantLabels) -> { t: Uint32Array (16.16 distance), lab: Int32Array (flat index of the nearest zero sample) }
//   src: Uint8Array, nonzero = a sample whose distance is wanted, 0 = a "zero" sample (distance 0).
// No dependency; a page imports it as it is.
const SHIFT = 16;
const HV = Math.round(1 * (1 << SHIFT));
const DIAG = Math.round(Math.fround(1.4) * (1 << SHIFT));
const LONG = Math.round(Math.fround(2.1969) * (1 << SHIFT));
const BIG = 0x7fffffff;   // unreachable (the borders, and a sample no zero has reached yet)

export const CHAMFER = { HV, DIAG, LONG, SHIFT };

export function chamfer(src, W, H, wantLabels = true) {
  const B = 2, Wp = W + 2 * B, Hp = H + 2 * B;
  const t = new Uint32Array(Wp * Hp).fill(BIG);           // padded distance image (2 samples of border all round)
  const L = wantLabels ? new Int32Array(Wp * Hp).fill(-1) : null;
  // forward sweep: top-left to bottom-right; neighbours in the order (-2,-1) (-2,+1) (-1,-2) (-1,-1) (-1,0) (-1,+1) (-1,+2) (0,-1)
  const o1 = -2 * Wp - 1, o2 = -2 * Wp + 1, o3 = -Wp - 2, o4 = -Wp - 1, o5 = -Wp, o6 = -Wp + 1, o7 = -Wp + 2, o8 = -1;
  for (let y = 0; y < H; y++) {
    let p = (y + B) * Wp + B, s = y * W;
    for (let x = 0; x < W; x++, p++, s++) {
      if (!src[s]) {
        t[p] = 0;
        if (L) L[p] = s;
        continue;
      }
      let t0 = BIG, l0 = -1, v;
      v = t[p + o1] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p + o1]; }
      v = t[p + o2] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p + o2]; }
      v = t[p + o3] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p + o3]; }
      v = t[p + o4] + DIAG; if (t0 > v) { t0 = v; if (L) l0 = L[p + o4]; }
      v = t[p + o5] + HV; if (t0 > v) { t0 = v; if (L) l0 = L[p + o5]; }
      v = t[p + o6] + DIAG; if (t0 > v) { t0 = v; if (L) l0 = L[p + o6]; }
      v = t[p + o7] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p + o7]; }
      v = t[p + o8] + HV; if (t0 > v) { t0 = v; if (L) l0 = L[p + o8]; }
      t[p] = t0;
      if (L) L[p] = l0;
    }
  }
  // backward sweep: bottom-right to top-left; neighbours (+2,+1) (+2,-1) (+1,+2) (+1,+1) (+1,0) (+1,-1) (+1,-2) (0,+1);
  // a sample at a distance of at most one step is left as it is
  for (let y = H - 1; y >= 0; y--) {
    let p = (y + B) * Wp + B + W - 1;
    for (let x = W - 1; x >= 0; x--, p--) {
      let t0 = t[p];
      if (t0 > HV) {
        let l0 = L ? L[p] : -1, v;
        v = t[p - o1] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p - o1]; }
        v = t[p - o2] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p - o2]; }
        v = t[p - o3] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p - o3]; }
        v = t[p - o4] + DIAG; if (t0 > v) { t0 = v; if (L) l0 = L[p - o4]; }
        v = t[p - o5] + HV; if (t0 > v) { t0 = v; if (L) l0 = L[p - o5]; }
        v = t[p - o6] + DIAG; if (t0 > v) { t0 = v; if (L) l0 = L[p - o6]; }
        v = t[p - o7] + LONG; if (t0 > v) { t0 = v; if (L) l0 = L[p - o7]; }
        v = t[p - o8] + HV; if (t0 > v) { t0 = v; if (L) l0 = L[p - o8]; }
        t[p] = t0;
        if (L) L[p] = l0;
      }
    }
  }
  const tt = new Uint32Array(W * H);
  const lab = L ? new Int32Array(W * H) : null;
  for (let y = 0; y < H; y++) {
    const p = (y + B) * Wp + B;
    tt.set(t.subarray(p, p + W), y * W);
    if (L) lab.set(L.subarray(p, p + W), y * W);
  }
  return { t: tt, lab };
}

// the distance in px as the CPU reference reads it: float32(t) * 2^-16 (cv2's float output), then / SS (4) in float32
export function distPx(t, ss = 4) {
  const out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = Math.fround(Math.fround(t[i]) * 2 ** -SHIFT) / ss;
  return out;
}

// METHOD's maps for a pose (all in samples of the box at 4x, row-major W4 x H4):
//   safe_of[s]    = the nearest sample (flat index) at least SAFE_PX inside the fabric's rest ids (fab: ids 3003, 3006, 3203, 3206)
//   outside_of[s] = the nearest sample at least SAFE_PX outside the rest coverage (covR: covered and unhidden in the rest drawing)
// SAFE_PX = 1.5 px = 6 samples; a distance of exactly 6 samples is 393216 in 16.16 (the CPU's float comparison is exact there).
const SIX = 6 << SHIFT;

export function safeOf(fab, W, H) {
  const d = chamfer(fab, W, H, false).t;                    // per fabric sample, the distance to the nearest non-fabric sample
  const unsafe = new Uint8Array(W * H);
  let any = false;
  for (let i = 0; i < W * H; i++) if (d[i] < SIX) { unsafe[i] = 1; any = true; }
  if (!any) return Int32Array.from({ length: W * H }, (_, i) => i);
  return chamfer(unsafe, W, H, true).lab;
}

export function outsideOf(covR, W, H) {
  const notCov = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) notCov[i] = covR[i] ? 0 : 1;
  const d = chamfer(notCov, W, H, false).t;                 // per uncovered sample, the distance to the nearest covered one
  const notFar = new Uint8Array(W * H);
  let any = false;
  for (let i = 0; i < W * H; i++) {
    const far = notCov[i] && d[i] >= SIX;
    notFar[i] = far ? 0 : 1;
    if (notFar[i]) any = true;
  }
  if (!any) return Int32Array.from({ length: W * H }, (_, i) => i);
  return chamfer(notFar, W, H, true).lab;
}
