// stage2/geom/lib/chain.mjs: the D4 chain pose of lib/drawpose_fast.mjs (a copy of audit2/cost/drawpose_fast.mjs,
// levels 1 and 2) re-laid for cost, with the SAME arithmetic: every expression is the original's, term for term and in
// the same order, so the output is bit-identical (chain_check.mjs compares the two on every clip frame of the true
// motion, the solver run and the stage A input, and on perturbed inputs). What changed is only where the numbers live:
//   - the per-link constants (rest point, rest link, its unit vector, ease weight, length, pull share, turn limit, the
//     limiter's cut) are one record of 14 doubles per link (one stream instead of nine arrays)
//   - the previous posed point, the previous link's displacement and the previous rest unit vector are carried in
//     locals instead of being re-read from the U / P scratch arrays, and posed points are written to `out` as they are
//     made (the original wrote P and copied it to out at the end: the same float32 values)
//   - the strand's "any displacement" test stops at the first moving point
//   - the link counters are a Float64Array (no number boxes past 2^31)
// Interface as drawpose_fast: createChain(data, opts) -> {out, apply(x), stats()}; opts.level 1 | 2, opts.eps 2e-5.
// Level 3 (the 'still' cut) is not supported. chain(rest) = rest exactly.
export function createChain(data, opts = {}) {
  const G = data.G, PI = data.P, PD = data.drawnP || data.P;
  const level = opts.level ?? 2, EPS = opts.eps ?? 2e-5;
  if (level !== 1 && level !== 2) throw new Error("lib/chain.mjs: level 1 or 2 only");
  if ((opts.still ?? 0) !== 0) throw new Error("lib/chain.mjs: no 'still' cut");
  const out = new Float32Array(G * PD * 3);
  const NL = 14;
  const K = new Float64Array(G * PD * NL);        // per link j of strand g (j = 0: the root point only)
  const R = new Float64Array(G * PD * 3), W = new Float64Array(G * PD);
  const mat = data.materialCm, rest = data.rest;
  // the constants exactly as drawpose_fast computes them
  for (let g = 0; g < G; g++) {
    for (let j = 0; j < PD; j++) {
      const ii = (g * PI + j) * 3, o = (g * PD + j) * 3;
      R[o] = rest[ii]; R[o + 1] = rest[ii + 1]; R[o + 2] = rest[ii + 2];
      const s = mat[g * PI + j];
      let t = (s - 10.5) / (22.0 - 10.5);
      if (t < 0) t = 0; else if (t > 1) t = 1;
      W[g * PD + j] = t * t * t * (10 - 15 * t + 6 * t * t);
    }
    for (let j = 0; j < PD; j++) {
      const o = (g * PD + j) * 3, k = g * PD + j, b = k * NL;
      K[b] = R[o]; K[b + 1] = R[o + 1]; K[b + 2] = R[o + 2];
      K[b + 9] = W[k];
      if (j === 0) continue;
      const p = o - 3;
      const lx = R[o] - R[p], ly = R[o + 1] - R[p + 1], lz = R[o + 2] - R[p + 2];
      K[b + 3] = lx; K[b + 4] = ly; K[b + 5] = lz;
      const L = Math.sqrt(lx * lx + ly * ly + lz * lz);
      K[b + 10] = L;
      const Lr = Math.max(L, 1e-12);
      K[b + 6] = lx / Lr; K[b + 7] = ly / Lr; K[b + 8] = lz / Lr;
      const s = mat[g * PI + j];
      let q = (s - 22) / 25;
      if (q < 0) q = 0; else if (q > 1) q = 1;
      const reach = 0.075 - 0.03 * q;
      K[b + 11] = W[k] * (L / (reach + L));
      const lim = L / 0.048;
      K[b + 12] = lim;
      K[b + 13] = Math.cbrt(3 * EPS * lim * lim);
    }
  }
  const cnt = new Float64Array(2);                  // [skipped, limited]
  const L2 = level >= 2;

  function chainGuide(g, x) {
    const base = g * PD, ib = g * PI * 3, ob = base * 3;
    let any = false;
    for (let j = 0, ii = ib; j < PD; j++, ii += 3) {
      const ux = x[ii] - rest[ii], uy = x[ii + 1] - rest[ii + 1], uz = x[ii + 2] - rest[ii + 2];
      if (ux !== 0 || uy !== 0 || uz !== 0) { any = true; break; }
    }
    if (!any) {
      for (let j = 0; j < PD; j++) {
        const ii = ib + 3 * j, o = ob + 3 * j;
        out[o] = rest[ii]; out[o + 1] = rest[ii + 1]; out[o + 2] = rest[ii + 2];
      }
      return;
    }
    let kb = base * NL;
    let px = K[kb], py = K[kb + 1], pz = K[kb + 2];                 // P[0] = the rest root
    out[ob] = px; out[ob + 1] = py; out[ob + 2] = pz;
    let vx0 = x[ib] - rest[ib], vy0 = x[ib + 1] - rest[ib + 1], vz0 = x[ib + 2] - rest[ib + 2];   // U[j - 1]
    let ex = 0, ey = 0, ez = 0, sx = 0, sy = 0, sz = 0;             // e: previous posed unit; s: previous rest unit
    for (let j = 1; j < PD; j++) {
      kb += NL;
      const ii = ib + 3 * j, o = ob + 3 * j;
      const ux = x[ii] - rest[ii], uy = x[ii + 1] - rest[ii + 1], uz = x[ii + 2] - rest[ii + 2];
      const rx = K[kb + 6], ry = K[kb + 7], rz = K[kb + 8];
      const w = K[kb + 9];
      if (!(w > 0)) {
        ex = rx; ey = ry; ez = rz;
        px = K[kb]; py = K[kb + 1]; pz = K[kb + 2];                 // P[j] stays at rest
        out[o] = px; out[o + 1] = py; out[o + 2] = pz;
        sx = rx; sy = ry; sz = rz; vx0 = ux; vy0 = uy; vz0 = uz;
        continue;
      }
      const L = K[kb + 10];
      const rlx = K[kb + 3], rly = K[kb + 4], rlz = K[kb + 5];
      const tx = rlx + w * (ux - vx0), ty = rly + w * (uy - vy0), tz = rlz + w * (uz - vz0);
      const pull = K[kb + 11];
      const gx = K[kb] + ux, gy = K[kb + 1] + uy, gz = K[kb + 2] + uz;
      const ax = tx + pull * (gx - px - tx), ay = ty + pull * (gy - py - ty), az = tz + pull * (gz - pz - tz);
      const dist = Math.sqrt(ax * ax + ay * ay + az * az);
      if (!(dist > 1e-12)) {
        px = px + rlx; py = py + rly; pz = pz + rlz;
        out[o] = px; out[o + 1] = py; out[o + 2] = pz;
        ex = rx; ey = ry; ez = rz;
        sx = rx; sy = ry; sz = rz; vx0 = ux; vy0 = uy; vz0 = uz;
        continue;
      }
      const id = 1 / dist;
      let dx = ax * id, dy = ay * id, dz = az * id;
      if (j > 1) {
        const vx = sy * ez - sz * ey, vy = sz * ex - sx * ez, vz = sx * ey - sy * ex;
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
        if (L2 && cosine > 0 && sine < K[kb + 13] * cosine) {
          cnt[0]++;
        } else {
          cnt[1]++;
          const angle = Math.atan2(sine, cosine);
          const limit = K[kb + 12];
          const bend = limit * Math.tanh(angle / (limit > 1e-9 ? limit : 1e-9));
          const cb = Math.cos(bend), sb = Math.sin(bend) / (sine > 1e-12 ? sine : 1e-12);
          dx = fx * cb + qx * sb; dy = fy * cb + qy * sb; dz = fz * cb + qz * sb;
        }
      }
      px = px + dx * L; py = py + dy * L; pz = pz + dz * L;
      out[o] = px; out[o + 1] = py; out[o + 2] = pz;
      ex = dx; ey = dy; ez = dz;
      sx = rx; sy = ry; sz = rz; vx0 = ux; vy0 = uy; vz0 = uz;
    }
  }

  function apply(x) {
    for (let g = 0; g < G; g++) chainGuide(g, x);
    return out;
  }
  return { kind: "chain-relaid" + level, G, P: PD, out, apply, reset() {}, stats() { return { msLast: 0, skipped: cnt[0], limited: cnt[1] }; } };
}
