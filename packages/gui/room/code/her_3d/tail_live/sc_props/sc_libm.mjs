// JOB L7c, unit SC REPAIR (own): Math.sin, Math.cos and Math.tanh as Node v22.22.2's V8 gives them, in plain float64 arithmetic.
// Why (SC3): the page's V8 (Electron 45.4.1, Chrome 156) and Node v22.22.2's V8 return different last bits for some
// Math.tanh / Math.sin / Math.cos results with the same input (round 1: checks/sc3_mathlog_cmp.json). SB's rows were made in
// Node v22.22.2. SB's module is imported UNCHANGED; the page puts these three functions in Math's place only while the
// module's own calls run (sc_step.mjs, synchronous, no await in between) and puts the page's own back at once: nothing else of
// the page ever calls them. They are a port of fdlibm 5.3 (Sun Microsystems, 1993; the algorithms V8 compiles as
// base::ieee754::sin / cos / tanh / expm1): only + - * /, comparisons and the IEEE words, which both engines compute exactly,
// so the page's results are this file's on every engine. That they equal Node v22.22.2's Math, bit for bit, is measured by
// tools/sc_libm_test.mjs (checks/sc3_libm.json), not assumed.
// Arguments beyond 2^19 * pi/2 in size (fdlibm's large reduction) are not ported: there the page's own Math is used and the
// call is counted in LIBM.far (the run record reports it; SB's angles never come near it).
// VK (unit VK, 2026-12-17; APP_PAGE_PLAN.md VK step 5): fdlibm's notice, which this port carries:
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved. Developed at SunPro, a Sun Microsystems, Inc. business. Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved.
const F = new Float64Array(1);
const U = new Uint32Array(F.buffer);   // little-endian: U[0] low word, U[1] high word
const hi = (x) => { F[0] = x; return U[1] | 0; };
const lo = (x) => { F[0] = x; return U[0] >>> 0; };
const words = (h, l) => { U[1] = h >>> 0; U[0] = l >>> 0; return F[0]; };
const setHi = (x, h) => { F[0] = x; U[1] = h >>> 0; return F[0]; };

export const LIBM = { far: 0 };
const NATIVE = { sin: Math.sin, cos: Math.cos };

// ---- expm1 (s_expm1.c) ----
const o_threshold = 7.09782712893383973096e+02, ln2_hi = 6.93147180369123816490e-01, ln2_lo = 1.90821492927058770002e-10,
  invln2 = 1.44269504088896338700e+00, huge = 1.0e300, tiny = 1.0e-300,
  Q1 = -3.33333333333331316428e-02, Q2 = 1.58730158725481460165e-03, Q3 = -7.93650757867487942473e-05,
  Q4 = 4.00821782732936239552e-06, Q5 = -2.01099218183624371326e-07;
function expm1(x) {
  let y, hi1, lo1, c = 0, t, e, hxs, hfx, r1, twopk, k;
  let hx = hi(x);
  const xsb = hx & 0x80000000;
  hx &= 0x7fffffff;
  if (hx >= 0x4043687a) {
    if (hx >= 0x40862e42) {
      if (hx >= 0x7ff00000) {
        if (((hx & 0xfffff) | lo(x)) !== 0) return x + x;
        return xsb === 0 ? x : -1.0;
      }
      if (x > o_threshold) return huge * huge;
    }
    if (xsb !== 0) { if (x + tiny < 0.0) return tiny - 1.0; }
  }
  if (hx > 0x3fd62e42) {
    if (hx < 0x3ff0a2b2) {
      if (xsb === 0) { hi1 = x - ln2_hi; lo1 = ln2_lo; k = 1; } else { hi1 = x + ln2_hi; lo1 = -ln2_lo; k = -1; }
    } else {
      k = (invln2 * x + (xsb === 0 ? 0.5 : -0.5)) | 0;
      t = k;
      hi1 = x - t * ln2_hi;
      lo1 = t * ln2_lo;
    }
    x = hi1 - lo1;
    c = (hi1 - x) - lo1;
  } else if (hx < 0x3c900000) {
    t = huge + x; return x - (t - (huge + x));
  } else k = 0;
  hfx = 0.5 * x;
  hxs = x * hfx;
  r1 = 1.0 + hxs * (Q1 + hxs * (Q2 + hxs * (Q3 + hxs * (Q4 + hxs * Q5))));
  t = 3.0 - r1 * hfx;
  e = hxs * ((r1 - t) / (6.0 - x * t));
  if (k === 0) return x - (x * e - hxs);
  twopk = words(0x3ff00000 + (k << 20), 0);
  e = (x * (e - c) - c);
  e -= hxs;
  if (k === -1) return 0.5 * (x - e) - 0.5;
  if (k === 1) {
    if (x < -0.25) return -2.0 * (e - (x + 0.5));
    return 1.0 + 2.0 * (x - e);
  }
  if (k <= -2 || k > 56) {
    y = 1.0 - (e - x);
    if (k === 1024) y = y * 2.0 * 8.98846567431158e307;
    else y = y * twopk;
    return y - 1.0;
  }
  t = 1.0;
  if (k < 20) {
    t = setHi(t, 0x3ff00000 - (0x200000 >> k));
    y = t - (e - x);
    y = y * twopk;
  } else {
    t = setHi(t, (0x3ff - k) << 20);
    y = x - (e + t);
    y += 1.0;
    y = y * twopk;
  }
  return y;
}

// ---- tanh (s_tanh.c) ----
export function tanh(x) {
  let t, z;
  const jx = hi(x);
  const ix = jx & 0x7fffffff;
  if (ix >= 0x7ff00000) { return jx >= 0 ? 1.0 / x + 1.0 : 1.0 / x - 1.0; }
  if (ix < 0x40360000) {
    if (ix < 0x3e300000) { if (huge + x > 1.0) return x; }
    if (ix >= 0x3ff00000) {
      t = expm1(2.0 * Math.abs(x));
      z = 1.0 - 2.0 / (t + 2.0);
    } else {
      t = expm1(-2.0 * Math.abs(x));
      z = -t / (t + 2.0);
    }
  } else {
    z = 1.0 - tiny;
  }
  return jx >= 0 ? z : -z;
}

// ---- kernels (k_sin.c, k_cos.c) ----
const S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04,
  S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10;
function kSin(x, y, iy) {
  const ix = hi(x) & 0x7fffffff;
  if (ix < 0x3e400000) { if ((x | 0) === 0) return x; }
  const z = x * x, v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  if (iy === 0) return x + v * (S1 + z * r);
  return x - ((z * (0.5 * y - v * r) - y) - v * S1);
}
const C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05,
  C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11;
function kCos(x, y) {
  const ix = hi(x) & 0x7fffffff;
  if (ix < 0x3e400000) { if ((x | 0) === 0) return 1.0; }
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  if (ix < 0x3fd33333) return 1.0 - (0.5 * z - (z * r - x * y));
  const qx = ix > 0x3fe90000 ? 0.28125 : words(ix - 0x00200000, 0);
  const iz = 0.5 * z - qx;
  const a = 1.0 - qx;
  return a - (iz - (z * r - x * y));
}

// ---- argument reduction (e_rem_pio2.c, the small and medium cases) ----
const invpio2 = 6.36619772367581382433e-01, pio2_1 = 1.57079632673412561417e+00, pio2_1t = 6.07710050650619224932e-11,
  pio2_2 = 6.07710050630396597660e-11, pio2_2t = 2.02226624879595063154e-21, pio2_3 = 2.02226624871116645580e-21,
  pio2_3t = 8.47842766036889956997e-32;
const npio2_hw = [
  0x3ff921fb, 0x400921fb, 0x4012d97c, 0x401921fb, 0x401f6a7a, 0x4022d97c, 0x4025fdbb, 0x402921fb, 0x402c463a, 0x402f6a7a,
  0x4031475c, 0x4032d97c, 0x40346b9c, 0x4035fdbb, 0x40378fdb, 0x403921fb, 0x403ab41b, 0x403c463a, 0x403dd85a, 0x403f6a7a,
  0x40407e4c, 0x4041475c, 0x4042106c, 0x4042d97c, 0x4043a28c, 0x40446b9c, 0x404534ac, 0x4045fdbb, 0x4046c6cb, 0x40478fdb,
  0x404858eb, 0x404921fb,
];
const Y = [0, 0];
// returns n, or null for an argument beyond the medium case
function remPio2(x) {
  let z, w, t, r, fn, n, i, j;
  const hx = hi(x);
  const ix = hx & 0x7fffffff;
  if (ix <= 0x3fe921fb) { Y[0] = x; Y[1] = 0; return 0; }
  if (ix < 0x4002d97c) {
    if (hx > 0) {
      z = x - pio2_1;
      if (ix !== 0x3ff921fb) { Y[0] = z - pio2_1t; Y[1] = (z - Y[0]) - pio2_1t; }
      else { z -= pio2_2; Y[0] = z - pio2_2t; Y[1] = (z - Y[0]) - pio2_2t; }
      return 1;
    }
    z = x + pio2_1;
    if (ix !== 0x3ff921fb) { Y[0] = z + pio2_1t; Y[1] = (z - Y[0]) + pio2_1t; }
    else { z += pio2_2; Y[0] = z + pio2_2t; Y[1] = (z - Y[0]) + pio2_2t; }
    return -1;
  }
  if (ix <= 0x413921fb) {
    t = Math.abs(x);
    n = (t * invpio2 + 0.5) | 0;
    fn = n;
    r = t - fn * pio2_1;
    w = fn * pio2_1t;
    if (n < 32 && ix !== npio2_hw[n - 1]) {
      Y[0] = r - w;
    } else {
      j = ix >> 20;
      Y[0] = r - w;
      i = j - ((hi(Y[0]) >> 20) & 0x7ff);
      if (i > 16) {
        t = r; w = fn * pio2_2; r = t - w;
        w = fn * pio2_2t - ((t - r) - w);
        Y[0] = r - w;
        i = j - ((hi(Y[0]) >> 20) & 0x7ff);
        if (i > 49) {
          t = r; w = fn * pio2_3; r = t - w;
          w = fn * pio2_3t - ((t - r) - w);
          Y[0] = r - w;
        }
      }
    }
    Y[1] = (r - Y[0]) - w;
    if (hx < 0) { Y[0] = -Y[0]; Y[1] = -Y[1]; return -n; }
    return n;
  }
  return null;
}

export function sin(x) {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kSin(x, 0.0, 0);
  if (ix >= 0x7ff00000) return x - x;
  const n = remPio2(x);
  if (n === null) { LIBM.far++; return NATIVE.sin(x); }
  switch (n & 3) {
    case 0: return kSin(Y[0], Y[1], 1);
    case 1: return kCos(Y[0], Y[1]);
    case 2: return -kSin(Y[0], Y[1], 1);
    default: return -kCos(Y[0], Y[1]);
  }
}
export function cos(x) {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kCos(x, 0.0);
  if (ix >= 0x7ff00000) return x - x;
  const n = remPio2(x);
  if (n === null) { LIBM.far++; return NATIVE.cos(x); }
  switch (n & 3) {
    case 0: return kCos(Y[0], Y[1]);
    case 1: return -kSin(Y[0], Y[1], 1);
    case 2: return -kCos(Y[0], Y[1]);
    default: return kSin(Y[0], Y[1], 1);
  }
}

// Put the three in Math's place for the call f() (synchronous) and the page's own back after it, also if f throws.
export function withNodeMath(f) {
  const o = { sin: Math.sin, cos: Math.cos, tanh: Math.tanh };
  Math.sin = sin; Math.cos = cos; Math.tanh = tanh;
  try { return f(); } finally { Math.sin = o.sin; Math.cos = o.cos; Math.tanh = o.tanh; }
}
