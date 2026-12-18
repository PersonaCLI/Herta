// Stage 2 round 2a, part H: IEEE half-precision helpers (pure JS, no DOM; used by the page and by node tools).
//   f32ToF16Bits(v)   round-to-nearest-even, overflow to +-inf, half subnormals kept, NaN kept quiet with sign
//                     (numpy's float16 cast does the same for finite values)
//   f16BitsToF32(h)   exact
//   f32ArrayToF16Bits(Float32Array) -> Uint16Array ; f16BitsArrayToF32(Uint16Array) -> Float32Array
const F = new Float32Array(1);
const U = new Uint32Array(F.buffer);

export function f32ToF16Bits(v) {
  F[0] = v;
  const x = U[0];
  const sign = (x >>> 16) & 0x8000;
  const exp = (x >>> 23) & 0xff;
  let mant = x & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 | (mant >>> 13) : 0);
  const e = exp - 127 + 15;
  if (e >= 0x1f) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - e;
    const half = mant >>> shift;
    const rem = mant & ((1 << shift) - 1);
    const mid = 1 << (shift - 1);
    let r = half;
    if (rem > mid || (rem === mid && (half & 1))) r++;
    return sign | r;
  }
  let h = (e << 10) | (mant >>> 13);
  const rem = mant & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (h & 1))) h++;
  return sign | h;
}

export function f16BitsToF32(h) {
  const sign = h & 0x8000 ? -1 : 1;
  const e = (h >>> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return sign * m * 2 ** -24;
  if (e === 0x1f) return m ? NaN : sign * Infinity;
  return sign * (1 + m / 1024) * 2 ** (e - 15);
}

export function f32ArrayToF16Bits(a) {
  const out = new Uint16Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = f32ToF16Bits(a[i]);
  return out;
}

export function f16BitsArrayToF32(h) {
  const out = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) out[i] = f16BitsToF32(h[i]);
  return out;
}

// Exact conversion of float32 values that ARE halves (a float16 texture read back as FLOAT): returns the bits and the
// count of values that were not exactly representable (0 for a true half readback; NaN payloads are not compared).
export function f32HalvesToBits(a) {
  const out = new Uint16Array(a.length);
  let inexact = 0;
  for (let i = 0; i < a.length; i++) {
    const h = f32ToF16Bits(a[i]);
    out[i] = h;
    const back = f16BitsToF32(h);
    if (!(back === a[i] || (Number.isNaN(back) && Number.isNaN(a[i])))) inexact++;
    else if (back === 0 && a[i] === 0 && 1 / back !== 1 / a[i]) inexact++;
  }
  return { bits: out, inexact };
}
