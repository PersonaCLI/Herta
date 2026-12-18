// COPY of <engine>/audit2/cost/drawpose_fast.mjs (sha256 aa1110bfe5b703277783fa833e3f2c4865f93fdf1722b37e3ec37d046c80f177) for stage2/geom, with TWO edits (copy_libs.py): apply() keeps no timing; the link counters are a Float64Array.
// audit1/cost/drawpose_fast.mjs: a COPY of sim/drawpose.mjs's chain pose, reworked for cost (the original is untouched).
// Same interface: createDrawPose(data, opts) -> {out, apply(x), stats()}.   opts.level:
//   1  the same pose, cheaper arithmetic: every per-link constant is computed at load (the rest links' unit vectors,
//      the pull share, the turn limit), and the previous posed link's unit direction is carried instead of being
//      recomputed from two points and a division. No approximation; differs from the original by rounding only.
//   2  level 1 + the turn limiter's four transcendental calls (atan2, tanh, cos, sin) are skipped when the limiter would
//      not change the link's direction by more than `eps` rad (default 2e-5): tanh(a / lim) = a / lim to first order, so
//      the limited direction IS the requested direction then. The bound used: a - lim tanh(a / lim) <= a^3 / (3 lim^2).
//   3  level 2 + guides whose drawn points are all within `still` m (default 0, off) of rest are copied from rest.
// drawPose(rest) = rest exactly at every level.
export function createDrawPose(data, opts = {}) {
  const G = data.G, PI = data.P, PD = data.drawnP || data.P;
  const level = opts.level ?? 2, EPS = opts.eps ?? 2e-5, STILL = opts.still ?? 0;
  const out = new Float32Array(G * PD * 3);
  const R = new Float64Array(G * PD * 3); // rest (double)
  const W = new Float64Array(G * PD); // ease weight
  const LINK = new Float64Array(G * PD * 3); // rest link j-1 -> j
  const UNIT = new Float64Array(G * PD * 3); // its unit vector
  const LEN = new Float64Array(G * PD);
  const PULL = new Float64Array(G * PD); // w * L / (reach + L)
  const LIM = new Float64Array(G * PD); // L / 0.048
  const CUT = new Float64Array(G * PD); // sine / cosine below which the limiter is the identity to within EPS
  const mat = data.materialCm, rest = data.rest;
  for (let g = 0; g < G; g++) {
    for (let j = 0; j < PD; j++) {
      const ii = (g * PI + j) * 3, o = (g * PD + j) * 3;
      R[o] = rest[ii]; R[o + 1] = rest[ii + 1]; R[o + 2] = rest[ii + 2];
      const s = mat[g * PI + j];
      let t = (s - 10.5) / (22.0 - 10.5);
      if (t < 0) t = 0; else if (t > 1) t = 1;
      W[g * PD + j] = t * t * t * (10 - 15 * t + 6 * t * t);
    }
    for (let j = 1; j < PD; j++) {
      const o = (g * PD + j) * 3, p = o - 3, k = g * PD + j;
      const lx = R[o] - R[p], ly = R[o + 1] - R[p + 1], lz = R[o + 2] - R[p + 2];
      LINK[o] = lx; LINK[o + 1] = ly; LINK[o + 2] = lz;
      const L = Math.sqrt(lx * lx + ly * ly + lz * lz);
      LEN[k] = L;
      const Lr = Math.max(L, 1e-12);
      UNIT[o] = lx / Lr; UNIT[o + 1] = ly / Lr; UNIT[o + 2] = lz / Lr;
      const s = mat[g * PI + j];
      let q = (s - 22) / 25;
      if (q < 0) q = 0; else if (q > 1) q = 1;
      const reach = 0.075 - 0.03 * q;
      PULL[k] = W[k] * (L / (reach + L));
      const lim = L / 0.048;
      LIM[k] = lim;
      // a^3 / (3 lim^2) <= EPS  ->  a <= cbrt(3 EPS lim^2); the test is on tan(a) >= a
      CUT[k] = Math.cbrt(3 * EPS * lim * lim);
    }
  }
  const P = new Float64Array(PD * 3), U = new Float64Array(PD * 3);
  const msLast = 0, cnt = new Float64Array(2);   // stage2/geom copy: [skipped, limited] in a typed array (no number boxes past 2^31)

  function chainGuide(g, x) {
    const base = g * PD;
    let any = false, big = STILL <= 0;
    for (let j = 0; j < PD; j++) {
      const ii = (g * PI + j) * 3, o = (base + j) * 3;
      const ux = x[ii] - rest[ii], uy = x[ii + 1] - rest[ii + 1], uz = x[ii + 2] - rest[ii + 2];
      U[3 * j] = ux; U[3 * j + 1] = uy; U[3 * j + 2] = uz;
      if (ux !== 0 || uy !== 0 || uz !== 0) {
        any = true;
        if (!big && (ux > STILL || ux < -STILL || uy > STILL || uy < -STILL || uz > STILL || uz < -STILL)) big = true;
      }
      P[3 * j] = R[o]; P[3 * j + 1] = R[o + 1]; P[3 * j + 2] = R[o + 2];
    }
    const ob = base * 3;
    if (!any || (level >= 3 && !big)) {
      for (let j = 0; j < PD; j++) {
        const ii = (g * PI + j) * 3, o = ob + 3 * j;
        out[o] = rest[ii]; out[o + 1] = rest[ii + 1]; out[o + 2] = rest[ii + 2];
      }
      return;
    }
    // e = the unit direction of the previous posed link (the rest link's while the chain is still on rest)
    let ex = 0, ey = 0, ez = 0;
    for (let j = 1; j < PD; j++) {
      const k = base + j, o = k * 3;
      const w = W[k];
      if (!(w > 0)) { ex = UNIT[o]; ey = UNIT[o + 1]; ez = UNIT[o + 2]; continue; }
      const L = LEN[k];
      const px = P[3 * j - 3], py = P[3 * j - 2], pz = P[3 * j - 1];
      const rlx = LINK[o], rly = LINK[o + 1], rlz = LINK[o + 2];
      const tx = rlx + w * (U[3 * j] - U[3 * j - 3]), ty = rly + w * (U[3 * j + 1] - U[3 * j - 2]), tz = rlz + w * (U[3 * j + 2] - U[3 * j - 1]);
      const pull = PULL[k];
      const gx = R[o] + U[3 * j], gy = R[o + 1] + U[3 * j + 1], gz = R[o + 2] + U[3 * j + 2];
      const ax = tx + pull * (gx - px - tx), ay = ty + pull * (gy - py - ty), az = tz + pull * (gz - pz - tz);
      const dist = Math.sqrt(ax * ax + ay * ay + az * az);
      if (!(dist > 1e-12)) {
        P[3 * j] = px + rlx; P[3 * j + 1] = py + rly; P[3 * j + 2] = pz + rlz;
        ex = UNIT[o]; ey = UNIT[o + 1]; ez = UNIT[o + 2];
        continue;
      }
      const id = 1 / dist;
      let dx = ax * id, dy = ay * id, dz = az * id;
      if (j > 1) {
        const o1 = o - 3;
        const sx = UNIT[o1], sy = UNIT[o1 + 1], sz = UNIT[o1 + 2];
        const vx = sy * ez - sz * ey, vy = sz * ex - sx * ez, vz = sx * ey - sy * ex;
        const rx = UNIT[o], ry = UNIT[o + 1], rz = UNIT[o + 2];
        const wx = vy * rz - vz * ry, wy = vz * rx - vx * rz, wz = vx * ry - vy * rx;
        const cx = vy * wz - vz * wy, cy = vz * wx - vx * wz, cz = vx * wy - vy * wx;
        let den = 1 + sx * ex + sy * ey + sz * ez;
        if (den < 1e-6) den = 1e-6;
        const idn = 1 / den;
        let fx = rx + wx + cx * idn, fy = ry + wy + cy * idn, fz = rz + wz + cz * idn;
        let fn = Math.sqrt(fx * fx + fy * fy + fz * fz);
        if (fn < 1e-12) fn = 1e-12;
        const ifn = 1 / fn;
        fx *= ifn; fy *= ifn; fz *= ifn;
        let cosine = fx * dx + fy * dy + fz * dz;
        if (cosine > 1) cosine = 1; else if (cosine < -1) cosine = -1;
        const qx = dx - fx * cosine, qy = dy - fy * cosine, qz = dz - fz * cosine;
        const sine = Math.sqrt(qx * qx + qy * qy + qz * qz);
        if (level >= 2 && cosine > 0 && sine < CUT[k] * cosine) {
          cnt[0]++; // skipped: the limiter leaves this direction alone (to within EPS rad)
        } else {
          cnt[1]++; // limited
          const angle = Math.atan2(sine, cosine);
          const limit = LIM[k];
          const bend = limit * Math.tanh(angle / (limit > 1e-9 ? limit : 1e-9));
          const cb = Math.cos(bend), sb = Math.sin(bend) / (sine > 1e-12 ? sine : 1e-12);
          dx = fx * cb + qx * sb; dy = fy * cb + qy * sb; dz = fz * cb + qz * sb;
        }
      }
      P[3 * j] = px + dx * L; P[3 * j + 1] = py + dy * L; P[3 * j + 2] = pz + dz * L;
      ex = dx; ey = dy; ez = dz;
    }
    for (let q = 0; q < PD * 3; q++) out[ob + q] = P[q];
  }

  function apply(x) {
    for (let g = 0; g < G; g++) chainGuide(g, x);   // stage2/geom copy: no timing here (it allocated per call)
    return out;
  }
  return { kind: "chain-fast" + level, G, P: PD, out, apply, reset() {}, stats() { return { msLast, skipped: cnt[0], limited: cnt[1] }; } };
}
