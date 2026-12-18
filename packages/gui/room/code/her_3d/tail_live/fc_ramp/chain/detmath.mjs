// Engine-independent replacements for the Math functions the solvers, drawPose and the scenarios call on a path
// that reaches the state or the gates (exp, log, sin, cos, tanh, atan2, acos). Each is built from + - * / and
// Math.sqrt / Math.floor / Math.round only. ECMAScript fixes + - * / to IEEE-754 round-to-nearest; sqrt is the
// hardware's correctly rounded one in every V8 (the viewer's report measured 0 % differing between Node 22 and
// Electron 43). So these give the same bits in both engines by construction; accuracy is checked in d_math.mjs
// against Math.* (a few ulp). Not run under Electron here (rule: only the render reviewer runs it).
const LN2_HI = 6.93147180369123816490e-1, LN2_LO = 1.90821492927058770002e-10, INV_LN2 = 1.44269504088896338700;
const PIO2_1 = 1.57079632673412561417, PIO2_1T = 6.07710050650619224932e-11, PIO2_2T = 2.02226624879595063154e-21;
const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, QUARTER_PI = 0.7853981633974483, TWO_OVER_PI = 0.6366197723675814;

function pow2(k) { // exact
  let r = 1;
  if (k >= 0) { let b = 2; while (k) { if (k & 1) r *= b; b *= b; k >>= 1; } return r; }
  k = -k; let b = 0.5; while (k) { if (k & 1) r *= b; b *= b; k >>= 1; }
  return r;
}

export function exp(x) {
  if (x !== x) return x;
  if (x > 709.78) return Infinity;
  if (x < -745.2) return 0;
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO; // |r| <= 0.3466
  // Taylor to r^13 / 13!, Horner
  let p = 1 / 6227020800;
  p = p * r + 1 / 479001600; p = p * r + 1 / 39916800; p = p * r + 1 / 3628800; p = p * r + 1 / 362880; p = p * r + 1 / 40320;
  p = p * r + 1 / 5040; p = p * r + 1 / 720; p = p * r + 1 / 120; p = p * r + 1 / 24; p = p * r + 1 / 6; p = p * r + 0.5; p = p * r + 1; p = p * r + 1;
  if (k > 1000) return p * pow2(k - 1000) * pow2(1000);
  if (k < -1000) return p * pow2(k + 1000) * pow2(-1000);
  return p * pow2(k);
}

export function log(x) {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  if (x === Infinity) return x;
  let k = 0, m = x;
  while (m >= 1.4142135623730951) { m *= 0.5; k++; }
  while (m < 0.7071067811865476) { m *= 2; k--; }
  const s = (m - 1) / (m + 1), z = s * s; // |s| <= 0.1716
  let p = 1 / 25;
  for (let n = 23; n >= 1; n -= 2) p = p * z + 1 / n;
  return k * LN2_HI + (2 * s * p + k * LN2_LO);
}

function sinK(x) { const z = x * x; let p = -1 / 121645100408832000; p = p * z + 1 / 355687428096000; p = p * z - 1 / 1307674368000; p = p * z + 1 / 6227020800; p = p * z - 1 / 39916800; p = p * z + 1 / 362880; p = p * z - 1 / 5040; p = p * z + 1 / 120; p = p * z - 1 / 6; return x + x * z * p; }
function cosK(x) { const z = x * x; let p = 1 / 6402373705728000; p = p * z - 1 / 20922789888000; p = p * z + 1 / 87178291200; p = p * z - 1 / 479001600; p = p * z + 1 / 3628800; p = p * z - 1 / 40320; p = p * z + 1 / 720; p = p * z - 1 / 24; p = p * z + 0.5; return 1 - z * p; }
function reduce(x, out) { // x = n * pi/2 + r, |r| <= pi/4 (accurate for |x| up to ~1e6)
  const n = Math.round(x * TWO_OVER_PI);
  out[0] = ((x - n * PIO2_1) - n * PIO2_1T) - n * PIO2_2T;
  return ((n % 4) + 4) % 4;
}
const RR = [0];
export function sin(x) { if (x > -QUARTER_PI && x < QUARTER_PI) return sinK(x); const q = reduce(x, RR), r = RR[0]; return q === 0 ? sinK(r) : q === 1 ? cosK(r) : q === 2 ? -sinK(r) : -cosK(r); }
export function cos(x) { if (x > -QUARTER_PI && x < QUARTER_PI) return cosK(x); const q = reduce(x, RR), r = RR[0]; return q === 0 ? cosK(r) : q === 1 ? -sinK(r) : q === 2 ? -cosK(r) : sinK(r); }

function atanK(z) { // 0 <= z <= 1
  let off = 0;
  if (z > 0.4142135623730951) { off = QUARTER_PI; z = (z - 1) / (z + 1); }
  // further halving: atan z = atan(c) + atan((z - c) / (1 + z c)), c = 0.2 when |z| > 0.1
  let off2 = 0;
  if (z > 0.1) { off2 = 0.19739555984988078; z = (z - 0.2) / (1 + 0.2 * z); } else if (z < -0.1) { off2 = -0.19739555984988078; z = (z + 0.2) / (1 - 0.2 * z); }
  const w = z * z; // |z| <= 0.21
  let p = 1 / 27;
  for (let n = 25; n >= 1; n -= 2) p = 1 / n - w * p;
  return off + (off2 + z * p);
}
export function atan2(y, x) {
  if (x !== x || y !== y) return NaN;
  if (y === 0) return x > 0 || (x === 0 && 1 / x > 0) ? y : (1 / y > 0 ? PI : -PI);
  if (x === 0) return y > 0 ? HALF_PI : -HALF_PI;
  const ay = y < 0 ? -y : y, ax = x < 0 ? -x : x;
  let a = ay <= ax ? atanK(ay / ax) : HALF_PI - atanK(ax / ay);
  if (x < 0) a = PI - a;
  return y < 0 ? -a : a;
}
export function acos(c) { if (c >= 1) return 0; if (c <= -1) return PI; return atan2(Math.sqrt((1 - c) * (1 + c)), c); }

export function tanh(x) {
  const a = x < 0 ? -x : x;
  if (a > 20) return x < 0 ? -1 : 1;
  if (a < 0.5) { // Lambert's continued fraction
    const z = x * x;
    let d = 27;
    for (let n = 25; n >= 1; n -= 2) d = n + z / d;
    return x / d;
  }
  const e = exp(2 * a), t = (e - 1) / (e + 1);
  return x < 0 ? -t : t;
}
