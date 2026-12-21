// VE (unit VE): THE REST PICTURE ON THE CPU. Plain JavaScript on typed arrays: no DOM, no Node-only API, no GPU. A port of the
// rest tier's picture (vd_stage/vd_rest.mjs): the wa_rest pass (vd_rest.mjs 62-89, makeWRest 90-115), the clock's compose
// (wc_day/wc_clock_gpu.mjs 49-118 WGSL_COMPOSE, encode 199-235) and the view transform + code8 (gpu/frame_pass.mjs 15-54), and
// the frame logic of the rest tier (vd_rest.mjs tickFeed 232-242, drawFrame 244-263). The plain modules are imported where they
// are, unchanged: wa_weights/wa_tod.mjs, wc_day/wc_tod.mjs, va_feed/va_feed.mjs (+ va_day.mjs, va_pick.mjs), wc_day/wc_clock_gpu.mjs
// for positionsAt only (its GPU code is never called), Stage 2's npy.mjs for the colour table.
//
//   const F = await createFlat({ read, packDir, lut, variant })
//     read(path) -> ArrayBuffer | Promise<ArrayBuffer>, path relative to tail_live (TL); packDir default "vd_stage/pack/rtx";
//     lut default "da_frame/view/lut_N129.npy" (the runner's `lut` input of the reference runs, result.json filesRead)
//   F.img                     Uint8ClampedArray W*H*4 (RGBA, A = 255): the held picture (the GPU's hold0)
//   F.remake(c15)             wa_rest over the whole picture at the 15 weights (float64 in, float32 as the uniform) -> rect
//   F.clockEncode(ps, c15)    the clock's encode at positions ps (positionsAt's result) -> rect of the pixels written, or null
//   F.sweepBegin() / F.sweepStep(c15, rows, ms) / F.sweepEnd()   VE3: the same remake a band of rows at a time (createRestState's slice)
//   F.rgb()                   the R G B bytes (what the rest tier hashes, vd_rest.mjs 264-274)
//   const S = createRestState(F, { tod, prm, events })   the rest tier's frames (fixed ticks or the clock)
//   S.frame(ms) -> { p, ms, w, day, clk, wChanged, remade, rects }
import { rowAt, lampDefault, weights15, toMin } from "/live/wa_weights/wa_tod.mjs";
import { wcDay } from "/live/wc_day/wc_tod.mjs";
import { createFeed } from "/live/va_feed/va_feed.mjs";
import { positionsAt } from "/live/wc_day/wc_clock_gpu.mjs";
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";

export const VE_CORE_VERSION = "ve-core-1";
export const W = 2048, H = 1152, LO = -16, HI = 7;   // vd_rest.mjs 44
export const CROP = [779, 389, 1243, 1144];          // vd_rest.mjs 45
export const GROUPS = ["sun", "sky", "lamp", "screen", "ceiling"];   // gpu/frame_pass.mjs 12
const fr = Math.fround;
const SF = new Float32Array(1), SU = new Uint32Array(SF.buffer);   // one float32's bits

// ---- float32 arithmetic ------------------------------------------------------------------------------------------------
// fma32(a, b, c): a * b + c rounded once to float32 (a, b, c float32). a * b is exact in float64 (24 + 24 bits); the sum is
// rounded to float64 and then to float32, and the one case where that double rounding differs from a single rounding (the
// float64 sum landing exactly on a float32 midpoint) is corrected with the sum's exact error (TwoSum).
export function fma32(a, b, c) {
  const p = a * b;
  const s = p + c;
  const r = fr(s);
  if (r === s) return r;
  const r2 = 2 * s - r;
  if (fr(r2) !== r2) return r;          // s is not a midpoint: one rounding
  const bb = s - p, e = (p - (s - bb)) + (c - bb);
  if (e === 0) return r;                // an exact tie: fround's ties-to-even
  return (e > 0) === (r2 > r) ? r2 : r;
}

// ---- the arithmetic variant -------------------------------------------------------------------------------------------
// What the GPU's compiler does with a * b + c is not visible in the WGSL. The variant names it per site:
//   sum   the five-group sum (wa_rest, stillAt, linAt): "plain" (every product and sum rounded), "fmaA" (fma(x0, c0, x1 * c1),
//         then fma(xg, cg, s)), "fmaB" (s = x0 * c0, then fma(xg, cg, s))
//   kacc  the clock's K accumulation (linAt): "plain" | "fma"
//   tet   the tetrahedral interpolation: "plain" | "fma" (fma(f3, d3, fma(f2, d2, fma(f1, d1, c000))))
//   c8    code8's x * 255 + 0.5: "plain" | "fma"
//   div   the shaper's / (hi - lo): "exact" | "rcp" (times float32(1 / 23)) | a number (times that float32)
//   log   "f64" (float32 of the float64 log2, round to nearest), "rz" / "ru" (the float64 log2 rounded to float32 toward zero /
//         upward), a number (an absolute bias), "fx<k><c|r|f>" (e + log2(m) on a grid of 2^-k): MODELS of the GPU's log2, which is
//         a hardware approximation not reproduced here (RESULTS.md)
// The default is the variant measured closest to the RTX's pictures (RESULTS.md, ve_probe.mjs): no contraction anywhere, the
// division as a product with float32(1 / 23), log2 rounded upward (a model, not the hardware's algorithm).
export const DEFAULT_VARIANT = { sum: "plain", kacc: "plain", tet: "plain", c8: "plain", div: "rcp", log: "ru" };

function makeKernel(lutData, N, V) {
  const LOf = fr(LO), HIf = fr(HI), D = fr(HIf - LOf), NM1 = fr(N - 1), MINV = fr(Math.pow(2, LO));
  const divExact = V.div === "exact";
  const RCP = V.div === "rcp" ? fr(1 / D) : typeof V.div === "number" ? fr(V.div) : 0;
  const tetFma = V.tet === "fma", c8Fma = V.c8 === "fma";
  const L = lutData, NN = N * N;
  // the shaper of one channel: p = (clamp(log2(max(x, 2^lo)), lo, hi) - lo) / (hi - lo) * (n - 1)   (frame_pass.mjs 21-22)
  const fx = /^fx(\d+)([crf])$/.exec(String(V.log));   // a model: x = m 2^e (m in [1, 2)), lg = float32(e + L), L = log2(m) on a grid of 2^-k (ceil, round, floor)
  const logMode = V.log === "f64" ? 0 : V.log === "rz" ? 1 : V.log === "ru" ? 2 : typeof V.log === "number" ? 3 : fx ? 4 : -1;
  if (logMode < 0) throw new Error("VE: variant log " + V.log);
  const LB = typeof V.log === "number" ? V.log : 0;
  const FXS = fx ? Math.pow(2, Number(fx[1])) : 1, FXR = fx ? (fx[2] === "c" ? Math.ceil : fx[2] === "f" ? Math.floor : Math.round) : null;
  const lg2 = (x) => {
    if (logMode === 4) { const e = Math.floor(Math.log2(x)); let m = x / Math.pow(2, e), ee = e; if (m >= 2) { m /= 2; ee++; } else if (m < 1) { m *= 2; ee--; } return fr(ee + FXR(Math.log2(m) * FXS) / FXS); }
    const d = Math.log2(x);
    if (logMode === 0) return fr(d);
    if (logMode === 3) return fr(d + LB);
    const r = fr(d);
    if (logMode === 1 ? Math.abs(r) > Math.abs(d) : r < d) { SF[0] = r; if (logMode === 1) SU[0] -= 1; else SU[0] += r >= 0 ? 1 : -1; return SF[0]; }
    return r;
  };
  const shp = (x) => {
    let l = logMode === 0 ? fr(Math.log2(x > MINV ? x : MINV)) : lg2(x > MINV ? x : MINV);
    if (l < LOf) l = LOf; else if (l > HIf) l = HIf;
    const t = fr(l - LOf);
    const q = divExact ? fr(t / D) : fr(t * RCP);
    return fr(q * NM1);
  };
  const lerp3 = (c0, f1, d1, f2, d2, f3, d3) => (tetFma
    ? fma32(f3, d3, fma32(f2, d2, fma32(f1, d1, c0)))
    : fr(fr(fr(c0 + fr(f1 * d1)) + fr(f2 * d2)) + fr(f3 * d3)));
  const code8 = (o) => {
    const v = o > 0 ? (o < 1 ? o : 1) : 0;   // clamp(o, 0, 1) (NaN -> 0 as max/min would give on the GPU: not met here)
    return Math.floor(c8Fma ? fma32(v, 255, 0.5) : fr(fr(v * 255) + 0.5));
  };
  // view_transform + code8 of one linear colour into out[o..o+2]   (frame_pass.mjs 17-53)
  return function vt8(r, g, b, out, o) {
    const pr = shp(r), pg = shp(g), pb = shp(b);
    let ix = Math.floor(pr), iy = Math.floor(pg), iz = Math.floor(pb);
    ix = ix < 0 ? 0 : ix > N - 2 ? N - 2 : ix; iy = iy < 0 ? 0 : iy > N - 2 ? N - 2 : iy; iz = iz < 0 ? 0 : iz > N - 2 ? N - 2 : iz;
    const fx = fr(pr - ix), fy = fr(pg - iy), fz = fr(pb - iz);
    const i000 = ((iz * N + iy) * N + ix) * 3, i111 = i000 + (NN + N + 1) * 3;
    let ia, ib, f1, f2, f3;
    if (fx >= fy) {
      if (fy >= fz) { ia = i000 + 3; ib = i000 + (N + 1) * 3; f1 = fx; f2 = fy; f3 = fz; }
      else if (fx >= fz) { ia = i000 + 3; ib = i000 + (NN + 1) * 3; f1 = fx; f2 = fz; f3 = fy; }
      else { ia = i000 + NN * 3; ib = i000 + (NN + 1) * 3; f1 = fz; f2 = fx; f3 = fy; }
    } else {
      if (fz > fy) { ia = i000 + NN * 3; ib = i000 + (NN + N) * 3; f1 = fz; f2 = fy; f3 = fx; }
      else if (fz > fx) { ia = i000 + N * 3; ib = i000 + (NN + N) * 3; f1 = fy; f2 = fz; f3 = fx; }
      else { ia = i000 + N * 3; ib = i000 + (N + 1) * 3; f1 = fy; f2 = fx; f3 = fz; }
    }
    for (let k = 0; k < 3; k++) {
      const c0 = L[i000 + k], a = L[ia + k], bq = L[ib + k], c1 = L[i111 + k];
      out[o + k] = code8(lerp3(c0, f1, fr(a - c0), f2, fr(bq - a), f3, fr(c1 - bq)));
    }
  };
}

// the five-group sum of one channel: x[g] * c[g], g = 0..4, in the compose's order
function makeSum(V) {
  if (V.sum === "plain") return (x0, c0, x1, c1, x2, c2, x3, c3, x4, c4) => fr(fr(fr(fr(fr(x0 * c0) + fr(x1 * c1)) + fr(x2 * c2)) + fr(x3 * c3)) + fr(x4 * c4));
  if (V.sum === "fmaA") return (x0, c0, x1, c1, x2, c2, x3, c3, x4, c4) => fma32(x4, c4, fma32(x3, c3, fma32(x2, c2, fma32(x0, c0, fr(x1 * c1)))));
  if (V.sum === "fmaB") return (x0, c0, x1, c1, x2, c2, x3, c3, x4, c4) => fma32(x4, c4, fma32(x3, c3, fma32(x2, c2, fma32(x1, c1, fr(x0 * c0)))));
  throw new Error("VE: variant sum " + V.sum);
}

// an .npy's float32 data as a view on the file's own bytes (no copy; the header ends on a 4-byte boundary)
function npyF32View(buf, expectShape) {
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 0x93 || String.fromCharCode(u8[1], u8[2], u8[3], u8[4], u8[5]) !== "NUMPY") throw new Error("VE: not an .npy");
  const dv = new DataView(buf), major = u8[6];
  const hlen = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true), off = major === 1 ? 10 : 12;
  let h = ""; for (let i = off; i < off + hlen; i++) h += String.fromCharCode(u8[i]);
  const d = /'descr':\s*'([^']+)'/.exec(h), f = /'fortran_order':\s*(True|False)/.exec(h), s = /'shape':\s*\(([^)]*)\)/.exec(h);
  const shape = s ? s[1].split(",").map((x) => x.trim()).filter((x) => x.length).map(Number) : null;
  if (!d || d[1] !== "<f4" || !f || f[1] !== "False" || String(shape) !== String(expectShape)) throw new Error("VE: .npy header " + h);
  const start = off + hlen, n = shape.reduce((a, b) => a * b, 1);
  if (start % 4 !== 0 || buf.byteLength < start + 4 * n) throw new Error("VE: .npy data offset/size");
  return new Float32Array(buf, start, n);
}

export async function createFlat({ read, packDir = "vd_stage/pack/rtx", lut = "da_frame/view/lut_N129.npy", clock = true, clockDir = "wd_shadow", variant = DEFAULT_VARIANT } = {}) {   // VE6: the default is wd_shadow (was wb_clock), as the GPU tiers'   // VE4: clockDir (the folder of the clock's clock.json and bake/)
  const V = { ...DEFAULT_VARIANT, ...variant };
  const filesRead = [];
  const rd = async (p) => { const b = await read(p); filesRead.push({ name: p, bytes: b.byteLength }); return b; };
  const rj = async (p) => JSON.parse(new TextDecoder().decode(new Uint8Array(await rd(p))));
  const pack = await rj(packDir + "/pack.json");
  if (pack.W !== W || pack.H !== H || String(pack.CROP) !== String(CROP) || pack.LO !== LO || pack.HI !== HI || String(pack.groups) !== String(GROUPS)) throw new Error("VE: the pack's frame, region or groups differ");
  const lutNpy = parseNpy(new Uint8Array(await rd(lut)));
  const N = lutNpy.shape[0];
  if (lutNpy.dtype !== "float32" || lutNpy.shape.join(",") !== `${N},${N},${N},3`) throw new Error("VE: the colour table's shape");
  const full = [];
  for (const g of GROUPS) full.push(npyF32View(await rd(`${packDir}/still_full_${g}.npy`), [H, W, 4]));
  const KW = CROP[2] - CROP[0], KH = CROP[3] - CROP[1];
  const kept = npyF32View(await rd(`${packDir}/kept.npy`), [5, KH, KW, 4]);
  const KL = KW * KH * 4;   // one kept layer, floats
  let vt8 = makeKernel(lutNpy.data, N, V);
  let sum5 = makeSum(V);
  let kaccFma = V.kacc === "fma";
  const img = new Uint8ClampedArray(W * H * 4);
  for (let i = 3; i < img.length; i += 4) img[i] = 255;
  const [F0, F1, F2, F3, F4] = full;
  const cw = new Float32Array(15);
  const setW = (c15) => { for (let i = 0; i < 15; i++) cw[i] = fr(c15[i]); };   // the uniform: float32 (vd_rest.mjs 106)
  const st = { remakes: 0, remakeMs: 0, clockPx: 0, clockMs: 0 };

  // wa_rest (vd_rest.mjs 74-89): inside CROP the kept layers, outside the still layers; then code8(view(lin))
  function remakeRows(y0, y1, xa = 0, xb = W) {   // VE3: columns xa..xb (the whole row when not given)
    for (let y = y0; y < y1; y++) {
      const inY = y >= CROP[1] && y < CROP[3];
      for (let x = xa; x < xb; x++) {
        const q = y * W + x, o = 4 * q;
        let A0, A1, A2, A3, A4, i;
        if (inY && x >= CROP[0] && x < CROP[2]) { A0 = kept; A1 = kept; A2 = kept; A3 = kept; A4 = kept; i = 4 * ((y - CROP[1]) * KW + (x - CROP[0])); }
        else { A0 = F0; A1 = F1; A2 = F2; A3 = F3; A4 = F4; i = 4 * q; }
        const k = A0 === kept ? KL : 0;
        const r = sum5(A0[i], cw[0], A1[i + k], cw[3], A2[i + 2 * k], cw[6], A3[i + 3 * k], cw[9], A4[i + 4 * k], cw[12]);
        const g = sum5(A0[i + 1], cw[1], A1[i + 1 + k], cw[4], A2[i + 1 + 2 * k], cw[7], A3[i + 1 + 3 * k], cw[10], A4[i + 1 + 4 * k], cw[13]);
        const b = sum5(A0[i + 2], cw[2], A1[i + 2 + k], cw[5], A2[i + 2 + 2 * k], cw[8], A3[i + 2 + 3 * k], cw[11], A4[i + 2 + 4 * k], cw[14]);
        vt8(r, g, b, img, o);
      }
    }
  }
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const F = {
    version: VE_CORE_VERSION, variant: V, img, W, H, N, pack, filesRead, st,
    remake(c15) {
      const t = now(); setW(c15); remakeRows(0, H); st.remakes++; st.remakeMs = now() - t;
      return { x: 0, y: 0, w: W, h: H };
    },
    // a copy of a rectangle of the picture (RGBA rows), for a 2D canvas's putImageData
    rectRGBA(r) { const o = new Uint8ClampedArray(r.w * r.h * 4); for (let y = 0; y < r.h; y++) { const s = ((r.y + y) * W + r.x) * 4; o.set(img.subarray(s, s + r.w * 4), y * r.w * 4); } return o; },
    rgb(dst = new Uint8Array(W * H * 3)) { for (let i = 0, j = 0; j < dst.length; i += 4, j += 3) { dst[j] = img[i]; dst[j + 1] = img[i + 1]; dst[j + 2] = img[i + 2]; } return dst; },
    full, kept, lutData: lutNpy.data,
    // the arithmetic variant changed in place (for the measurements of ve_probe.mjs; the picture is not remade)
    setVariant(v) { Object.assign(V, v); vt8 = makeKernel(lutNpy.data, N, V); sum5 = makeSum(V); kaccFma = V.kacc === "fma"; F.vt8 = vt8; F.sum5 = sum5; },
  };
  F.vt8 = vt8; F.sum5 = sum5;
  // VE3 (orchestrator, 2026-12-14): THE SAME REMAKE, A BAND OF ROWS AT A TIME. A whole remake takes about 0.28 s of one core and
  // the worker answers nothing meanwhile, so the pendulum stood still once for every full picture. A sweep makes the same pixels
  // with the same arithmetic, top to bottom, a band a beat, and leaves the clock's crop alone: the clock's own pass composes every
  // pixel of its crop when the weights change (clockEncode below), so the crop is never without its hands.
  //   sweepBegin()               a sweep starts at row 0
  //   sweepStep(c15, rows, ms)   the next band at the weights c15: `rows` rows when rows > 0, else rows until `ms` milliseconds have
  //                              gone (at least one chunk of SWEEP_CHUNK rows); -> { rect, done }
  //   sweepEnd()                 the sweep is dropped (its rows stay as they are)
  // When a sweep is done the picture's bytes are those of remake(c15) followed by the clock's encode (ve_gate/slice_check.mjs).
  const SWEEP_CHUNK = 4;
  let sweepY = -1, skip = null;   // the next row of a sweep (-1: none); the clock's crop [x0, y0, x1, y1] (null without the clock)
  const bandRows = (a, b) => {
    if (!skip || b <= skip[1] || a >= skip[3]) { remakeRows(a, b); return; }
    if (a < skip[1]) remakeRows(a, skip[1]);
    const c = Math.max(a, skip[1]), d = Math.min(b, skip[3]);
    remakeRows(c, d, 0, skip[0]); remakeRows(c, d, skip[2], W);
    if (b > skip[3]) remakeRows(skip[3], b);
  };
  F.sweepBegin = () => { sweepY = 0; };
  F.sweepEnd = () => { sweepY = -1; };
  F.sweeping = () => sweepY >= 0;
  F.sweepStep = (c15, rows = 0, ms = 0) => {
    if (sweepY < 0) throw new Error("VE: sweepStep without sweepBegin");
    const t = now(), yA = sweepY, end = rows > 0 ? Math.min(H, yA + rows) : H;
    setW(c15);
    let y = yA;
    do { const yb = Math.min(end, y + SWEEP_CHUNK); bandRows(y, yb); y = yb; } while (y < end && (rows > 0 || !(ms > 0) || now() - t < ms));
    sweepY = y >= H ? -1 : y;
    st.sliceMs = now() - t; st.sliceRows = y - yA;
    return { rect: { x: 0, y: yA, w: W, h: y - yA }, done: y >= H };
  };
  if (!clock) return F;

  // ---- the clock (wc_day/wc_clock_gpu.mjs v3): every crop pixel ends as linAt(the current positions, the weights) where the
  // clock's pass writes it; the pass writes the whole crop when the surface is new or the weights' float32 key changed
  // (wc_clock_gpu.mjs 203-204), else the last and current pixels of the parts whose position changed (211, 226-227).
  const C = await rj(`${clockDir}/clock.json`);   // VE4
  const index = await rj(`${clockDir}/bake/index.json`);   // VE4
  const ib = await rd(`${clockDir}/bake/idx.u32`), vb = await rd(`${clockDir}/bake/val.f32`);   // VE4
  const idx = new Uint32Array(ib), val = new Float32Array(vb);
  if (idx.length * 16 !== val.length || idx.length !== index.entries) throw new Error("VE: the clock's bake sizes");
  if (String(index.crop) !== String(C.crop)) throw new Error("VE: the clock's bake and clock.json name different crops");   // VE4
  const [x0, y0, x1, y1] = C.crop, CW = x1 - x0, CH = y1 - y0, npx = CW * CH;
  if (x1 > CROP[0] && x0 < CROP[2] && y1 > CROP[1] && y0 < CROP[3]) throw new Error("VE: the clock's crop meets the kept region");   // VE3: a sweep leaves the clock's crop to the clock's pass, which reads the still layers only
  skip = [x0, y0, x1, y1];   // VE3
  const tags = index.tags, hourStepMin = index.hour_step_min;
  for (const k of ["m00", "h000", "p00"]) if (!tags[k]) throw new Error("VE: bake index lacks " + k);
  const PARTS = ["p", "h", "m"];
  const slot = [new Int32Array(npx).fill(-1), new Int32Array(npx).fill(-1), new Int32Array(npx).fill(-1)];   // the entry each crop pixel holds for part k (the scratch: sst + sval)
  const scr = { p: null, h: null, m: null };
  const surf = { last: null, wkey: null };
  const bbox = {};   // a tag's pixels' rectangle in crop coordinates
  for (const [t, [o, n]] of Object.entries(tags)) {
    let a = CW, b = CH, c = -1, d = -1;
    for (let e = o; e < o + n; e++) { const px = idx[e], x = px % CW, y = (px / CW) | 0; if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
    bbox[t] = n ? [a, b, c + 1, d + 1] : null;
  }
  const lin = new Float32Array(3);
  // linAt (wc_clock_gpu.mjs 70-88) and put (89-93) of crop pixel px
  function composePx(px) {
    const x = px % CW, y = (px / CW) | 0, q = (y0 + y) * W + (x0 + x), i = 4 * q;
    const sP = slot[0][px], sH = slot[1][px], sM = slot[2][px];
    if (sP < 0 && sH < 0 && sM < 0) {
      for (let c = 0; c < 3; c++) lin[c] = sum5(F0[i + c], cw[c], F1[i + c], cw[3 + c], F2[i + c], cw[6 + c], F3[i + c], cw[9 + c], F4[i + c], cw[12 + c]);
    } else {
      const cH = sH >= 0 ? val[sH * 16 + 15] : 0, cM = sM >= 0 ? val[sM * 16 + 15] : 0;
      const wP = fr(fr(1 - cH) * fr(1 - cM)), wH = fr(1 - cM);
      for (let c = 0; c < 3; c++) {
        let t0, t1, t2, t3, t4;
        for (let g = 0; g < 5; g++) {
          let kg = 0;
          if (sP >= 0) kg = kaccFma ? fma32(val[sP * 16 + 3 * g + c], wP, kg) : fr(kg + fr(val[sP * 16 + 3 * g + c] * wP));
          if (sH >= 0) kg = kaccFma ? fma32(val[sH * 16 + 3 * g + c], wH, kg) : fr(kg + fr(val[sH * 16 + 3 * g + c] * wH));
          if (sM >= 0) kg = fr(kg + val[sM * 16 + 3 * g + c]);
          const Fg = g === 0 ? F0 : g === 1 ? F1 : g === 2 ? F2 : g === 3 ? F3 : F4;
          const v = fr(Fg[i + c] + kg);
          if (g === 0) t0 = v; else if (g === 1) t1 = v; else if (g === 2) t2 = v; else if (g === 3) t3 = v; else t4 = v;
        }
        lin[c] = sum5(t0, cw[c], t1, cw[3 + c], t2, cw[6 + c], t3, cw[9 + c], t4, cw[12 + c]);
      }
    }
    vt8(lin[0], lin[1], lin[2], img, i);
  }
  F.clock = { C, index, crop: C.crop, hourStepMin, bytes: ib.byteLength + vb.byteLength, dir: clockDir };   // VE4: dir
  F.clockAt = (Th, Tp) => positionsAt(Th, C, hourStepMin, Tp);
  F.clockReset = () => { surf.last = null; surf.wkey = null; };   // a new surface (a new rest tier: createClock's fresh state)
  // the clock's encode (wc_clock_gpu.mjs 199-235) at positions ps into img; returns the rectangle written (frame coords) or null
  F.clockEncode = (ps, c15) => {
    const t = now();
    setW(c15);
    const cur = { p: ps.tags.p, h: ps.tags.h, m: ps.tags.m };
    const wkey = Array.from(c15, (x) => fr(x)).join(",");
    if (surf.wkey !== wkey) { surf.last = null; surf.wkey = wkey; }
    PARTS.forEach((k, j) => {
      if (scr[k] === cur[k]) return;
      if (scr[k] !== null) { const [o, n] = tags[scr[k]]; for (let e = o; e < o + n; e++) slot[j][idx[e]] = -1; }
      const [o, n] = tags[cur[k]]; for (let e = o; e < o + n; e++) slot[j][idx[e]] = e;
      scr[k] = cur[k];
    });
    let rect = null, n = 0;
    const grow = (b) => { if (!b) return; rect = rect ? [Math.min(rect[0], b[0]), Math.min(rect[1], b[1]), Math.max(rect[2], b[2]), Math.max(rect[3], b[3])] : b.slice(); };
    if (!surf.last) { for (let px = 0; px < npx; px++) composePx(px); n = npx; rect = [0, 0, CW, CH]; }
    else {
      // VE5: a pixel that a part's last position AND its current position hold is composed once, in the second pass (the GPU's two
      // passes compose it twice, to the same value: linAt reads the current positions only). slot[j] holds the current position's
      // entries here (set above), so slot[j][px] >= 0 says the second pass will write px. The picture is the same, byte for byte.
      PARTS.forEach((k, j) => {   // cs_restore: the last positions' pixels (those the current position does not hold)
        if (surf.last[k] === cur[k]) return;
        const [o, c] = tags[surf.last[k]], sl = slot[j];
        for (let e = o; e < o + c; e++) { const px = idx[e]; if (sl[px] < 0) { composePx(px); n++; } }
        grow(bbox[surf.last[k]]);
      });
      PARTS.forEach((k) => {      // cs_list: the current positions' pixels
        if (surf.last[k] === cur[k]) return;
        const [o, c] = tags[cur[k]];
        for (let e = o; e < o + c; e++) composePx(idx[e]);
        n += c; grow(bbox[cur[k]]);
      });
    }
    surf.last = cur;
    st.clockPx = n; st.clockMs = now() - t;
    return rect ? { x: x0 + rect[0], y: y0 + rect[1], w: rect[2] - rect[0], h: rect[3] - rect[1] } : null;
  };
  return F;
}

// sha256 of bytes, plain JavaScript (the page may be served without a secure context, where crypto.subtle is missing)
const K256 = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256Hex(u8) {
  const n = u8.length, total = Math.ceil((n + 9) / 64) * 64;
  const tail = new Uint8Array(total - (n - (n % 64)));
  tail.set(u8.subarray(n - (n % 64)));
  tail[n % 64] = 0x80;
  const bits = n * 8, dvT = new DataView(tail.buffer);
  dvT.setUint32(tail.length - 4, bits >>> 0); dvT.setUint32(tail.length - 8, Math.floor(bits / 4294967296));
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const block = (src, off) => {
    for (let i = 0; i < 16; i++) { const j = off + 4 * i; w[i] = (src[j] << 24) | (src[j + 1] << 16) | (src[j + 2] << 8) | src[j + 3]; }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3), s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let A = h[0], B = h[1], C = h[2], D = h[3], E = h[4], Fh = h[5], G = h[6], Hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7)), ch = (E & Fh) ^ (~E & G);
      const t1 = (Hh + S1 + ch + K256[i] + w[i]) | 0;
      const S0 = ((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10)), mj = (A & B) ^ (A & C) ^ (B & C);
      const t2 = (S0 + mj) | 0;
      Hh = G; G = Fh; Fh = E; E = (D + t1) | 0; D = C; C = B; B = A; A = (t1 + t2) | 0;
    }
    h[0] += A; h[1] += B; h[2] += C; h[3] += D; h[4] += E; h[5] += Fh; h[6] += G; h[7] += Hh;
  };
  for (let off = 0; off + 64 <= n; off += 64) block(u8, off);
  for (let off = 0; off < tail.length; off += 64) block(tail, off);
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

// a session as the page's worker runs it: the picture, the rest tier's frames at the given time of day and rate, and per frame
// the one rectangle that changed with its pixels. tod "HH:MM:SS" (required: the caller reads the machine's time once)
// VE3: slice (milliseconds a beat may spend on a band of the full picture; createRestState's slice.ms; 0 = whole remakes).
// step() also returns `parts`, the rectangles to put with their pixels: one (the union, as before) on an ordinary frame, the
// band and the clock's rectangle apart on a frame of a sweep (their union would be most of the picture).
export async function createSession({ read, tod, rate = 1, variant, packDir, lut, checkTod = true, hold = 0, slice = 0, clockDir }) {   // VE2: hold (seconds, createRestState's lightHoldS)   // VE3: slice
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const F = await createFlat({ read, variant, packDir, lut, clockDir });   // VE4
  const todBytes = new Uint8Array(await read("wa_weights/tod.json"));
  const todJ = JSON.parse(new TextDecoder().decode(todBytes));
  // vd_rest.mjs 163: tod.json must be the pack's (the hash of its JSON text as the page stringifies it)
  if (checkTod && F.pack.todSha256 && sha256Hex(new TextEncoder().encode(JSON.stringify(todJ))) !== F.pack.todSha256) throw new Error("VE: wa_weights/tod.json is not the pack's (todSha256)");
  const S = createRestState(F, { tod: todJ, prm: { tod, lamp: "auto", todrate: "0" }, rate, lightHoldS: hold, slice: slice > 0 ? { ms: slice } : null });   // VE2: lightHoldS   // VE3: slice
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const stats = { setupMs: +(now() - t0).toFixed(1), frames: 0, drawn: 0, remakes: 0, lastRemakeMs: null, lastPatchMs: null, lastFrameMs: null, tod, rate, hold, slice, sweeps: 0, sweepFrames: 0, lastSweepMs: null, lastSliceMs: null, maxFrameMs: 0 };   // VE2: hold   // VE3: slice, sweeps, sweepFrames, lastSweepMs, lastSliceMs, maxFrameMs
  return {
    F, S, stats,
    step(ms, opt) {   // VU: opt ({ still }) handed to the frame
      const t = now();
      const row = S.frame(ms, opt);
      const rect = unionRect(row.rects);
      const rgba = rect && !row.slice ? F.rectRGBA(rect) : null;   // VE3: no union on a frame of a sweep
      const parts = row.slice ? row.rects.map((r) => ({ rect: r, rgba: F.rectRGBA(r) })) : rect ? [{ rect, rgba }] : [];   // VE3
      if (row.slice) { stats.sweepFrames++; stats.lastSliceMs = +F.st.sliceMs.toFixed(2); if (row.slice.y0 === 0) stats.sweeps++; if (row.slice.done) stats.lastSweepMs = +row.slice.sweepMs.toFixed(1); }   // VE3
      stats.frames++;
      if (rect) stats.drawn++;
      if (row.remade) { stats.remakes++; stats.lastRemakeMs = +F.st.remakeMs.toFixed(1); }
      else if (rect) stats.lastPatchMs = +F.st.clockMs.toFixed(2);
      stats.lastFrameMs = +(now() - t).toFixed(2);
      if (stats.frames > 1 && stats.lastFrameMs > stats.maxFrameMs) stats.maxFrameMs = stats.lastFrameMs;   // VE3: the longest the worker was away for one frame, the first picture apart
      return { row, rect, rgba, parts };   // VE3: parts
    },
    sha256() { return sha256Hex(F.rgb()); },
  };
}

// the smallest rectangle holding every rectangle of a frame (null when none)
export function unionRect(rs) {
  if (!rs.length) return null;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of rs) { a = Math.min(a, r.x); b = Math.min(b, r.y); c = Math.max(c, r.x + r.w); d = Math.max(d, r.y + r.h); }
  return { x: a, y: b, w: c - a, h: d - b };
}
// the machine's local time of day as HH:MM:SS (the page's tod when none is given: main.cjs's tod=<machine time>)
export const localTod = (date) => [date.getHours(), date.getMinutes(), date.getSeconds()].map((x) => String(x).padStart(2, "0")).join(":");

const same15 = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);   // vd_rest.mjs 118

// ---- the rest tier's frames (vd_rest.mjs 165-173, 204, 228-263): the feed's day and clock, the weights applied when they
// differ, wa_rest at frame 0 and on a change, the clock every drawn frame. prm: { tod, todrate (0), lamp (auto), dayhold }
// rate (the page's todrate= switch, not the rest tier's): 1 (default) = the rest tier exactly (the feed ticked at ms); n > 0 = the
// feed ticked at ms0 + n (ms - ms0) (the day n times faster; the pendulum keeps the page's own seconds); 0 = the day held at tod
// (the feed not ticked, the weights the set-up's, the hands at tod; the pendulum on the page's seconds).
// VE2 (orchestrator, 2026-12-14): lightHoldS > 0 holds the day's light: new weights are applied (a full picture, about 0.3 s of one
// core) at most once in lightHoldS seconds, except while the day ramps or glides (the lamp, a key) and on the frame after, when they
// are applied at once. 0 (default) = the rest tier exactly. Measured (ve_gate/hold_study.mjs): 6 s moves no pixel by more than 1 level.
// VE3 (orchestrator, 2026-12-14): slice = { ms } or { rows } makes the full picture of a change of the day's light in a SWEEP, a band
// of rows a frame (F.sweepStep), so that the clock is drawn on every frame. null (default) = the rest tier exactly. During a sweep:
//   - the weights are the sweep's own from its first frame (the row's w, and the clock's, whose crop is composed whole on that
//     frame); rows the sweep has not reached still show the weights before. New light waits for the sweep's end.
//   - the lamp's ramp, a glide and the frame after one are NOT sliced (the light changes every frame there): the whole picture is
//     made as before, and a sweep under way is cut short by a whole picture on that frame.
// A frame of a sweep has row.slice = { y0, y1, done, sweepMs (when done: the page time the sweep took) }. S.clockTime() gives the
// last frame's clock times { Th, Tp } (for a check that makes the same picture another way).
export function createRestState(F, { tod, prm, events = [], fabric = "step", rate = 1, lightHoldS = 0, slice = null }) {
  const WCD = wcDay(prm, tod);
  if (WCD.rate !== 0 || WCD.lampMode !== "auto") throw new Error("VE: tod=, todrate=0, lamp=auto (as the rest tier)");
  const W0 = WCD.at(0).slice();
  if (F.clockReset) F.clockReset();
  const dayhold = prm.dayhold === "1";
  const feed = createFeed({ tod, wa: { rowAt, lampDefault, weights15, toMin }, dayStartMs: WCD.t0 * 1000, legRows: 0, fabricMode: fabric });
  for (const e of events) feed.event(e);
  if (!(rate >= 0) || !Number.isFinite(rate)) throw new Error("VE: rate >= 0");
  let p = 0, WCUR = W0.slice(), Lw = W0.slice(), lamHeld, lastMs = -Infinity, ms0 = null, clk = { Th: WCD.t0 * 60, Tp: WCD.t0 * 60 };
  let lastRemakeAt = -Infinity, wasFast = false;   // VE2
  const SL = slice && (slice.ms > 0 || slice.rows > 0) ? { ms: slice.ms > 0 ? slice.ms : 0, rows: slice.rows > 0 ? slice.rows : 0 } : null;   // VE3
  if (SL && !(F.sweepStep && F.clockEncode)) throw new Error("VE: slices need the clock (its pass composes its own crop)");   // VE3
  let sweeping = false, sweepT0 = 0;   // VE3
  const st = { frames: 0, remakes: 0, clockPasses: 0, keys: [], sweeps: 0, sweepFrames: 0, cuts: 0 };   // VE3: sweeps, sweepFrames, cuts
  const S = {
    t0: WCD.t0, w0: W0, st, feed,
    clockTime: () => ({ Th: clk.Th, Tp: clk.Tp }),   // VE3
    // one frame at page time ms (strictly increasing): returns what was drawn
    frame(ms, opt) {   // VU: opt.still: the picture of the day's minute (the hands on the minute and the pendulum as vd_rest.mjs's still() has them; a change of the light made whole on this frame, no sweep)
      if (!(ms > lastMs)) throw new Error(`VE: tick at ${ms} ms is not after ${lastMs}`);
      lastMs = ms;
      if (ms0 === null) ms0 = ms;
      const world = { propsPick: null, grips: null, fabricAwake: false, propsClicks: 0 };
      const o = rate === 1 ? feed.tick(ms, world) : rate > 0 ? feed.tick(ms0 + (ms - ms0) * rate, world)
        : { keys: [], day: { sec: WCD.t0, lam: WCD.lamAt(0), ramping: false, gliding: false }, clock: { daySec: WCD.t0 } };
      for (const k of o.keys) st.keys.push({ p, ...k });
      if (dayhold) { if (o.day.lam !== lamHeld) { lamHeld = o.day.lam; Lw = weights15(rowAt(tod, WCD.t0 / 60), o.day.lam); } }
      else if (o.day.w) Lw = o.day.w.slice();
      const pageS = rate === 1 ? o.clock.pageS : (ms - ms0) / 1000;
      const stillF = !!(opt && opt.still);   // VU
      if (stillF) { const m60 = Math.floor(o.clock.daySec / 60) * 60; clk = { Th: m60 * 60, Tp: m60 * 60 }; }   // VU: as frame 0 of a view started on that minute
      else clk = { Th: o.clock.daySec * 60, Tp: WCD.t0 * 60 + pageS * 60 };
      const fast = !!(o.day.ramping || o.day.gliding);   // VE2
      const quick = fast || wasFast || stillF;   /* VU: || stillF */   // VE3: the lamp's ramp, a glide, or the frame after one
      const due = !(lightHoldS > 0) || quick || ms - lastRemakeAt >= lightHoldS * 1000;   // VE2   // VE3: quick (the same value as fast || wasFast)
      wasFast = fast;   // VE2
      let cut = false;   // VE3: a sweep cut short by a ramp or a glide: the whole picture is made on this frame
      if (sweeping && quick) { sweeping = false; F.sweepEnd(); cut = true; st.cuts++; }   // VE3
      const wNew = due && !same15(Lw, WCUR);   // VE3: named (it was the second half of wCh)
      const wCh = p > 0 && !sweeping && (cut || wNew);   // VE2: && due   // VE3: not during a sweep; a cut sweep
      if (wCh) WCUR = Lw.slice();
      const rects = [];
      let remade = false;
      const bySweep = wCh && !cut && !!SL && !quick;   // VE3
      if (p === 0 || (wCh && !bySweep)) { rects.push(F.remake(WCUR)); st.remakes++; remade = true; lastRemakeAt = ms; if (cut) F.clockReset(); }   // VE2: lastRemakeAt   // VE3: && !bySweep; after a cut the weights may be the same, so the clock's crop is composed whole by hand
      else if (bySweep) { F.sweepBegin(); sweeping = true; sweepT0 = ms; st.sweeps++; lastRemakeAt = ms; }   // VE3
      let ps = null;
      if (F.clockEncode) { ps = F.clockAt(clk.Th, clk.Tp); const r = F.clockEncode(ps, WCUR); if (r) rects.push(r); st.clockPasses++; }
      let sl = null;   // VE3: this frame's band of a sweep (after the clock, whose time is taken out of the band's)
      if (sweeping) {
        const r = F.sweepStep(WCUR, SL.rows, SL.rows ? 0 : Math.max(SL.ms - F.st.clockMs, 0.5));
        rects.push(r.rect); st.sweepFrames++;
        sl = { y0: r.rect.y, y1: r.rect.y + r.rect.h, done: r.done };
        if (r.done) { sweeping = false; sl.sweepMs = ms - sweepT0; }
      }
      const row = { p, ms, w: WCUR.map((x) => fr(x)), day: { sec: o.day.sec, lam: o.day.lam, ramping: o.day.ramping, gliding: o.day.gliding }, remade, rects };
      if (sl) row.slice = sl;   // VE3
      if (cut) row.cut = true;   // VE3
      if (wCh && (!cut || wNew)) row.wChanged = true;   // VE3: a cut with the same weights is not a change
      if (ps) row.clk = { m: ps.m, h: ps.h, p: ps.p };
      if (o.keys.length) row.keys = o.keys;
      p++; st.frames++;
      return row;
    },
  };
  return S;
}
