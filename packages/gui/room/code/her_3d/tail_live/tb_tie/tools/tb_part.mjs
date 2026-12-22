// JOB L3e2b, unit TB: A COPY of ta_tie/tools/ta_part.mjs (sha256 88fa62a2..., tb_tie/copies.json). Changed, marked "TB": T's data is
// tb_tie/prep; the Worker of every mode is the page's (passed in by tb_test.mjs: FC's Worker with set=fc); loadTData checks that every
// level against T under m lies on a segment whose both ends are at most 160 mm along the fibre (held by FC: never moved);
// the dump for the CPU's count keeps only segments not at rest (a rest segment lies >= 1.188 mm from T, gates/rest_near.json);
// runTCount reads back E's moved count per frame and the points T holds within 240 mm along the fibre (TB1/TB5, plan change).
// TA (Job L3d2): the parts of ta_test.mjs that are TA's own (imported by it): T's data for the rule, the measuring kernels
// (crossings C_T and C by an exact segment-triangle walk that drops no segment, the near-segment dump for the CPU's float64
// count, TA4's selection of points and interior places the field cannot clear, the hold-back of T), the measuring run
// (mode tcount) and the comparison with the adopted rule (mode tequiv).
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";
let startWorkerHB = null;   // TB: the page's Worker (setWorker)
export function setWorker(fn) { startWorkerHB = fn; }
import { SWEEP } from "/live/eb_motion/tools/eb_test.mjs";

import { VF } from "../../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const H3 = VF.h3;
export const TPREP = H3 + "/tail_live/tb_tie/prep";   // TB
const fstr = (f) => String(f).padStart(4, "0");

// T's data as one buffer of u32 words: [field u16 pairs][query offsets][query indices][triangles f32 bits]
export async function loadTData(ctx,loadedArc) {
  const rd = async (n) => window.runner.read(`${TPREP}/${n}`);
  const meta = JSON.parse(new TextDecoder().decode(await rd("tdata.json")));
  const f16 = new Uint8Array((await rd("tfield.u16")).slice().buffer);
  const qoff = new Uint32Array((await rd("tq_off.u32")).slice().buffer);
  const qidx = new Uint32Array((await rd("tq_idx.u32")).slice().buffer);
  const tri = new Float32Array((await rd("ttri.f32")).slice().buffer);
  const lev = new Float32Array((await rd("tlev.f32")).slice().buffer);
  const NN = meta.n[0] * meta.n[1] * meta.n[2];
  if (f16.byteLength !== NN * 2) throw new Error("TA: field size");
  const m = Math.fround(meta.m);
  let notM = 0; for (let i = 0; i < lev.length; i++) if (lev[i] !== m) notM++;
  // TB: a level under m is allowed only where FC's hold keeps both ends of the segment at rest (arc <= 160 mm); lev is per point x 5
  //     (point, segment b -> b+1, its three places), so entry i belongs to point b = floor(i / 5) and the segment b -> b + 1
  const arc = loadedArc || parseNpy(await window.runner.read(H3 + "/tail_live/fb_hold/set/arc_mm.npy")).data;
  let notMHeld = 0, notMFree = 0; for (let i = 0; i < lev.length; i++) if (lev[i] !== m) { const b = Math.floor(i / 5), a1 = (i % 5 === 0) ? arc[b] : Math.max(arc[b], arc[b + 1]); if (a1 <= 160) notMHeld++; else notMFree++; }
  if (notMFree) throw new Error(`TB: ${notMFree} levels against T under m lie beyond the hold (the rule is built for one level there)`);
  const fw = Math.ceil(NN / 2);
  const oOff = fw, oIdx = oOff + qoff.length, oTri = oIdx + qidx.length;
  const tdat = new Uint32Array(oTri + tri.length);
  new Uint8Array(tdat.buffer, 0, f16.byteLength).set(f16);
  tdat.set(qoff, oOff); tdat.set(qidx, oIdx); tdat.set(new Uint32Array(tri.buffer), oTri);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i++) { const d = i % 3; if (tri[i] < lo[d]) lo[d] = tri[i]; if (tri[i] > hi[d]) hi[d] = tri[i]; }
  const tlo = lo.map((v) => Math.fround(v - 1e-6)), thi = hi.map((v) => Math.fround(v + 1e-6));
  const out = { meta, tdat, oOff, oIdx, oTri, tlo, thi, m, nT: tri.length / 9, levelsUnderMHeld: notMHeld, levelsUnderMFree: notMFree, levelsUnderM: notM };   // TB
  out.sha256 = { tdat: await ctx.sha256(tdat), meta: meta.sha256 };
  return out;
}

// ---- the measuring kernels
const WGSL_X = /* wgsl */ `
struct XU { xo: vec4f, xn: vec4u, blo: vec4f, bhi: vec4f, O: vec4f, n: vec4u, cell: f32, nT: u32, nPts: u32, dump: u32, h: f32, E: f32, cap: f32, m: f32, sel: u32, dcap: u32, scap: u32, pad: u32, }
@group(0) @binding(0) var<uniform> xu: XU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> restLen: array<f32>;
@group(0) @binding(4) var<storage, read> xoff: array<u32>;
@group(0) @binding(5) var<storage, read> xidx: array<u32>;
@group(0) @binding(6) var<storage, read> xtri: array<f32>;
@group(0) @binding(7) var<storage, read_write> xst: array<atomic<u32>, 32>;
@group(0) @binding(8) var<storage, read_write> dumpb: array<u32>;
@group(0) @binding(9) var<storage, read> tdat: array<u32>;
@group(0) @binding(10) var<storage, read_write> selb: array<u32>;
@group(0) @binding(11) var<storage, read> lamPre: array<f32>;
@group(0) @binding(12) var<storage, read> lam: array<f32>;
@group(0) @binding(13) var<storage, read> dU: array<f32>;
@group(0) @binding(14) var<storage, read> arcmm: array<f32>;   // TB
// xst: 0 T pairs, 1 soft pairs, 2 T segments, 3 soft segments, 4 walk caps, 5 segments in the grid's box, 6 dumped,
// 7 selected, 9 points lowered by T, 10 the largest hold-back (f32 bits), 11 points raised, 12 moved points,
// 13 the hold-back summed (um), 14 TB: points lowered by T that lie within 240 mm along the fibre, 15 TB: within 200 mm
fn P(b: u32) -> vec3f { return vec3f(rest[3u * b] + disp[3u * b], rest[3u * b + 1u] + disp[3u * b + 1u], rest[3u * b + 2u] + disp[3u * b + 2u]); }
fn D(b: u32) -> vec3f { return vec3f(dU[3u * b], dU[3u * b + 1u], dU[3u * b + 2u]); }
fn xTri(t: u32, k: u32) -> vec3f { let o = 9u * t + 3u * k; return vec3f(xtri[o], xtri[o + 1u], xtri[o + 2u]); }
// every drawn segment: the cells of the crossing grid it passes (Amanatides-Woo, clipped to the grid's box), every triangle
// listed there tested (Moller-Trumbore, closed: u, v >= 0, u + v <= 1, 0 <= s <= 1); a hit counts in the cell whose stretch
// of the segment holds it (each pair once); per tag the pairs and the segments with at least one
@compute @workgroup_size(128) fn cs_xcount(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= xu.nPts) { return; }
  if (restLen[b] <= 0.0) { return; }
  let a = P(b); let e = P(b + 1u);
  if (xu.dump == 1u) {
    let lo = min(a, e); let hi = max(a, e);
    let ra = vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); let re = vec3f(rest[3u * b + 3u], rest[3u * b + 4u], rest[3u * b + 5u]);
    if (all(hi >= xu.blo.xyz) && all(lo <= xu.bhi.xyz) && (any(a != ra) || any(e != re))) {   // TB: only segments not at rest (a rest segment is >= 1.188 mm from T)
      let k = atomicAdd(&xst[6], 1u);
      if (k < xu.dcap) { let o = 7u * k; dumpb[o] = b; dumpb[o + 1u] = bitcast<u32>(a.x); dumpb[o + 2u] = bitcast<u32>(a.y); dumpb[o + 3u] = bitcast<u32>(a.z); dumpb[o + 4u] = bitcast<u32>(e.x); dumpb[o + 5u] = bitcast<u32>(e.y); dumpb[o + 6u] = bitcast<u32>(e.z); }
    }
  }
  let qa = a - xu.xo.xyz; let qb = e - xu.xo.xyz;
  let dv = qb - qa;
  let ext = vec3f(f32(xu.xn.x), f32(xu.xn.y), f32(xu.xn.z)) * xu.cell;
  var t0 = 0.0; var t1 = 1.0;
  for (var q = 0; q < 3; q++) {
    if (abs(dv[q]) < 1e-30) { if (qa[q] < 0.0 || qa[q] > ext[q]) { t1 = -1.0; } }
    else { let ta = -qa[q] / dv[q]; let tb = (ext[q] - qa[q]) / dv[q]; t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb)); }
  }
  if (t0 > t1) { return; }
  atomicAdd(&xst[5], 1u);
  let xn = vec3i(i32(xu.xn.x), i32(xu.xn.y), i32(xu.xn.z));
  var cur = clamp(vec3i(floor((qa + t0 * dv) / xu.cell)), vec3i(0), xn - vec3i(1));
  let stp = vec3i(sign(dv));
  let ad = max(abs(dv), vec3f(1e-30));
  let tDelta = xu.cell / ad;
  var tNext = vec3f(0.0);
  for (var q = 0; q < 3; q++) {
    let edge = (f32(cur[q]) + select(0.0, 1.0, dv[q] > 0.0)) * xu.cell;
    tNext[q] = select(1e30, (edge - qa[q]) / dv[q], abs(dv[q]) > 1e-30);
  }
  var tPrevB = -1e30;
  var nT = 0u; var nS = 0u;
  var done = false;
  for (var it = 0u; it < 1024u; it++) {
    let tExit = min(tNext.x, min(tNext.y, tNext.z));
    let last = tExit > t1;
    let tHi = select(tExit, 1e30, last);
    let c = (u32(cur.x) * xu.xn.y + u32(cur.y)) * xu.xn.z + u32(cur.z);
    for (var k = xoff[c]; k < xoff[c + 1u]; k++) {
      let t = xidx[k];
      let A = xTri(t, 0u); let e1 = xTri(t, 1u) - A; let e2 = xTri(t, 2u) - A;
      let pv = cross(dv, e2); let det = dot(e1, pv);
      if (abs(det) < 1e-30) { continue; }
      let inv = 1.0 / det; let tv = qa - A;
      let u = dot(tv, pv) * inv; if (u < 0.0 || u > 1.0) { continue; }
      let qv = cross(tv, e1); let v = dot(dv, qv) * inv; if (v < 0.0 || u + v > 1.0) { continue; }
      let tt = dot(e2, qv) * inv;
      if (tt < 0.0 || tt > 1.0 || tt < tPrevB || tt >= tHi) { continue; }
      if (t < xu.nT) { nT++; } else { nS++; }
    }
    if (last) { done = true; break; }
    tPrevB = tExit;
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { cur.x += stp.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { cur.y += stp.y; tNext.y += tDelta.y; }
    else { cur.z += stp.z; tNext.z += tDelta.z; }
    if (any(cur < vec3i(0)) || any(cur >= xn)) { done = true; break; }
  }
  if (!done) { atomicAdd(&xst[4], 1u); }
  if (nT > 0u) { atomicAdd(&xst[0], nT); atomicAdd(&xst[2], 1u); }
  if (nS > 0u) { atomicAdd(&xst[1], nS); atomicAdd(&xst[3], 1u); }
}
fn tNode(i: u32, j: u32, k: u32) -> f32 { let x = (i * xu.n.y + j) * xu.n.z + k; let w = tdat[x >> 1u]; return f32((w >> ((x & 1u) * 16u)) & 0xffffu); }
fn tField(q: vec3f) -> f32 {
  let g = q / xu.h;
  let nm = vec3f(f32(xu.n.x - 1u), f32(xu.n.y - 1u), f32(xu.n.z - 1u));
  if (any(g < vec3f(0.0)) || any(g > nm)) { return xu.cap; }
  let c = min(vec3u(floor(g)), vec3u(xu.n.x - 2u, xu.n.y - 2u, xu.n.z - 2u));
  let f = g - vec3f(c);
  let c00 = tNode(c.x, c.y, c.z) + f.z * (tNode(c.x, c.y, c.z + 1u) - tNode(c.x, c.y, c.z));
  let c01 = tNode(c.x, c.y + 1u, c.z) + f.z * (tNode(c.x, c.y + 1u, c.z + 1u) - tNode(c.x, c.y + 1u, c.z));
  let c10 = tNode(c.x + 1u, c.y, c.z) + f.z * (tNode(c.x + 1u, c.y, c.z + 1u) - tNode(c.x + 1u, c.y, c.z));
  let c11 = tNode(c.x + 1u, c.y + 1u, c.z) + f.z * (tNode(c.x + 1u, c.y + 1u, c.z + 1u) - tNode(c.x + 1u, c.y + 1u, c.z));
  let c0 = c00 + f.y * (c01 - c00); let c1 = c10 + f.y * (c11 - c10);
  return (c0 + f.x * (c1 - c0)) * 1e-6 - xu.E;
}
fn isZ(v: vec3f) -> bool { return v.x == 0.0 && v.y == 0.0 && v.z == 0.0; }
fn selPut(code: u32, p: vec3f) {
  let k = atomicAdd(&xst[7], 1u);
  if (k < xu.scap) { let o = 4u * k; selb[o] = code; selb[o + 1u] = bitcast<u32>(p.x); selb[o + 2u] = bitcast<u32>(p.y); selb[o + 3u] = bitcast<u32>(p.z); }
}
// TA4's selection: a moved point (j = 0) or an interior place j / 8 (j = 1..7) of a moved segment whose field lower bound
// against T is below m (it may be nearer than its level: the exact test on the CPU decides); every other is provably not
// TB: the field's lower bound of the distance to T, smallest over the moved points (xst[17]) and over points and places (xst[16]),
// kept as the bit-inverse of max(LB, 0) so that a cleared word (0) means none and atomicMax keeps the smallest distance
fn nearPut(k: u32, lb: f32) { atomicMax(&xst[k], ~bitcast<u32>(max(lb, 0.0))); }
@compute @workgroup_size(128) fn cs_tsel(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= xu.nPts) { return; }
  let pa = P(b);
  let mb = !isZ(D(b));
  if (mb) { let lb0 = tField(pa - xu.O.xyz); nearPut(16u, lb0); nearPut(17u, lb0); if (lb0 < xu.m) { selPut(b, pa); } }   // TB: nearest moved point
  if (restLen[b] <= 0.0) { return; }
  if (!mb && isZ(D(b + 1u))) { return; }
  let pb = P(b + 1u);
  for (var j = 1u; j < 8u; j++) {
    let u = f32(j) * 0.125;
    let p = (1.0 - u) * pa + u * pb;
    let lbj = tField(p - xu.O.xyz); nearPut(16u, lbj);   // TB: nearest moved place
    if (lbj < xu.m) { selPut(b | (j << 24u), p); }
  }
}
// what T did to the lambdas of the adopted rule: points lowered, the largest hold-back (lambda difference x |d|), raised
@compute @workgroup_size(256) fn cs_hold(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= xu.nPts) { return; }
  let d = D(b);
  if (isZ(d)) { return; }
  atomicAdd(&xst[12], 1u);
  let lp = min(lamPre[b], 1.0); let l = min(lam[b], 1.0);
  if (l < lp) { let hb = (lp - l) * length(d); atomicAdd(&xst[9], 1u); atomicMax(&xst[10], bitcast<u32>(hb)); atomicAdd(&xst[13], u32(hb * 1e6)); if (arcmm[b] <= 240.0) { atomicAdd(&xst[14], 1u); } if (arcmm[b] <= 200.0) { atomicAdd(&xst[15], 1u); } }
  if (l > lp) { atomicAdd(&xst[11], 1u); }
}`;

export async function createMeasureT(device, { tdata, restBuf, dispBuf, restLenBuf, dUBuf, lamPreBuf, lamBuf, nPoints, errors, dcap = 1 << 20, scap = 1 << 21, arcBuf }) {   // TB: arcBuf
  const rd = async (n) => window.runner.read(`${TPREP}/${n}`);
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const meta = tdata.meta, X = meta.cross;
  const xoff = new Uint32Array((await rd("xc_off.u32")).slice().buffer), xidx = new Uint32Array((await rd("xc_idx.u32")).slice().buffer), xtri = new Float32Array((await rd("xtri.f32")).slice().buffer);
  // the dump box: T's and the soft parts' box (at rest) grown by 2 mm, absolute
  const tg = JSON.parse(new TextDecoder().decode(await window.runner.read(`${TPREP}/tgeom.json`)));
  const blo = [0, 1, 2].map((d) => Math.fround(Math.min(tg.T_box_m[0][d], tg.soft_box_m[0][d]) - 0.002));
  const bhi = [0, 1, 2].map((d) => Math.fround(Math.max(tg.T_box_m[1][d], tg.soft_box_m[1][d]) + 0.002));
  const B = {
    xoff: mk(xoff, "ta-xoff"), xidx: mk(xidx, "ta-xidx"), xtri: mk(xtri, "ta-xtri"),
    xst: device.createBuffer({ size: 128, usage: SB, label: "ta-xst" }),
    dump: device.createBuffer({ size: dcap * 28, usage: SB, label: "ta-dump" }),
    sel: device.createBuffer({ size: scap * 16, usage: SB, label: "ta-sel" }),
    tdat: tdata.tdatBuf || mk(tdata.tdat, "ta-xtdat"),
    lamPre: lamPreBuf || device.createBuffer({ size: nPoints * 4, usage: SB }),
    lam: lamBuf || device.createBuffer({ size: nPoints * 4, usage: SB }),
  };
  const uBuf = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ta-xu" });
  let st = { dump: 0, sel: 1 };
  const writeU = () => {
    const a = new ArrayBuffer(144), f = new Float32Array(a), u = new Uint32Array(a);
    f.set([X.O[0], X.O[1], X.O[2], 0], 0); u.set([X.n[0], X.n[1], X.n[2], 0], 4);
    f.set([blo[0], blo[1], blo[2], 0], 8); f.set([bhi[0], bhi[1], bhi[2], 0], 12);
    f.set([meta.O[0], meta.O[1], meta.O[2], 0], 16); u.set([meta.n[0], meta.n[1], meta.n[2], 0], 20);
    f[24] = X.cell; u[25] = X.nT; u[26] = nPoints; u[27] = st.dump; f[28] = meta.h; f[29] = meta.E; f[30] = meta.CAP; f[31] = meta.m; u[32] = st.sel; u[33] = dcap; u[34] = scap;
    device.queue.writeBuffer(uBuf, 0, a);
  };
  writeU();
  device.pushErrorScope("validation");
  const mod = device.createShaderModule({ code: WGSL_X, label: "ta_x" });
  const ci = await mod.getCompilationInfo();
  for (const x of ci.messages) if (x.type === "error") errors.push({ source: "compilation", pass: "ta_x", message: x.message, line: x.lineNum });
  const pX = await device.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "cs_xcount" } });   // VK: async (VK1)
  const pS = await device.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "cs_tsel" } });   // VK: async (VK1)
  const pH = await device.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "cs_hold" } });   // VK: async (VK1)
  const bgN = (p, pairs) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: pairs.map(([i, b]) => ({ binding: i, resource: { buffer: b } })) });
  const gX = bgN(pX, [[0, uBuf], [1, restBuf], [2, dispBuf], [3, restLenBuf], [4, B.xoff], [5, B.xidx], [6, B.xtri], [7, B.xst], [8, B.dump]]);
  const gS = bgN(pS, [[0, uBuf], [1, restBuf], [2, dispBuf], [3, restLenBuf], [7, B.xst], [9, B.tdat], [10, B.sel], [13, dUBuf]]);
  const gH = bgN(pH, [[0, uBuf], [7, B.xst], [11, B.lamPre], [12, B.lam], [13, dUBuf], [14, arcBuf]]);   // TB: arc
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope", pass: "ta_x", message: String(e.message) });
  return {
    B, blo, bhi, dcap, scap,
    set(o) { st = { ...st, ...o }; writeU(); },
    encode(enc, { count = true, sel = false, hold = false } = {}) {
      enc.clearBuffer(B.xst);
      const cp = enc.beginComputePass({ label: "ta_measure" });
      if (count) { cp.setPipeline(pX); cp.setBindGroup(0, gX); cp.dispatchWorkgroups(Math.ceil(nPoints / 128)); }
      if (sel) { cp.setPipeline(pS); cp.setBindGroup(0, gS); cp.dispatchWorkgroups(Math.ceil(nPoints / 128)); }
      if (hold) { cp.setPipeline(pH); cp.setBindGroup(0, gH); cp.dispatchWorkgroups(Math.ceil(nPoints / 256)); }
      cp.end();
    },
  };
}

const parseRuns = (s) => (s === "sweep" ? SWEEP : !s || s === "rec" ? [{ deg: 0, speed: 1 }] : s.split(",").map((x) => { const [d, v] = x.split(":").map(Number); return { deg: d, speed: v }; }));
const okeyF = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];

// mode tcount: per flick and frame, the chain (skin -> the chosen rule) and the measures; no drawing.
//   runs=sweep|rec|d:s,...  hz=60|30  last=720 (60 Hz numbering)  dump=every30 (the CPU's frames: every 30th 60 Hz frame,
//   the same moments at 30 Hz) dumpx=300:1.5@46,64,72,84;... (more, 60 Hz numbering) dumpall=d:s,... (every frame of those)
//   sel=1 (TA4's selection) hold=1 (T's hold-back; TA's rule only) tag=
export async function runTCount(ctx, { device, res, readBuffer, N, skin, rule, restBuf, dispBuf, prm, tdata, errors }) {
  const isTA = !!rule.F.tctl;
  const arcD = parseNpy(await window.runner.read(H3 + "/tail_live/fb_hold/set/arc_mm.npy")).data;   // TB
  const arcBuf = device.createBuffer({ size: arcD.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(arcBuf, 0, arcD);
  const meas = await createMeasureT(device, { tdata, restBuf, dispBuf, restLenBuf: rule.F.restLen, dUBuf: skin.B.dU, lamPreBuf: isTA ? rule.F.lamPre : null, lamBuf: rule.F.lam, nPoints: N, errors, arcBuf });
  const runs = parseRuns(prm.runs);
  const hz = Number(prm.hz || 60), per = hz === 30 ? 2 : 1;
  const lastF = Math.round(Number(prm.last || 720) / per);
  const tag = prm.tag || `h${hz}`;
  const wantSel = prm.sel === "1", wantHold = prm.hold === "1" && isTA;
  const extra = new Map();
  for (const part of (prm.dumpx || "").split(";").filter(Boolean)) { const [k, fl] = part.split("@"); extra.set(k, new Set(fl.split(",").map(Number))); }
  const dumpAll = new Set((prm.dumpall || "").split(",").filter(Boolean));
  const recB = device.createBuffer({ size: 256, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  res.tcount = { tag, hz, per, rule: res.versions.RULE_VERSION, isTA, runs: [] };
  for (const run of runs) {
    const key = `${run.deg}:${run.speed}`;
    const name = `${tag}_d${run.deg}_s${run.speed}`;
    const Wk = startWorkerHB(run.deg, run.speed);
    await Wk.init();
    const rows = [];
    const selParts = []; let selTot = 0, selOver = 0, selFiles = 0, selBytes = 0;
    const flushSel = async () => {
      if (!selParts.length) return;
      const n = selParts.reduce((a, b) => a + b.length, 0), all = new Uint32Array(n); let o = 0; for (const s of selParts) { all.set(s, o); o += s.length; }
      await ctx.writeNpy(`tsel/${name}_${selFiles++}.npy`, { dtype: "uint32", shape: [n / 5, 5], data: all });
      selParts.length = 0; selBytes = 0;
    };
    const t0 = performance.now();
    for (let f = 0; f <= lastF; f++) {
      let fr = null;
      for (let q = 0; q < per; q++) { if (f === 0 && q > 0) break; fr = await Wk.frame(); }
      skin.upload(fr.rows, fr.lockT);
      const F60 = f * per;
      const dumpIt = prm.dump === "every30" && F60 % 30 === 0 || (extra.get(key)?.has(F60) ?? false) || dumpAll.has(key);
      meas.set({ dump: dumpIt ? 1 : 0 });
      const enc = device.createCommandEncoder({ label: "ta-tcount" });
      skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc, isTA ? { keepPre: wantHold } : {});
      meas.encode(enc, { count: true, sel: wantSel, hold: wantHold });
      enc.copyBufferToBuffer(meas.B.xst, 0, recB, 0, 128);
      if (isTA) enc.copyBufferToBuffer(rule.F.tctl, 0, recB, 128, 64);
      device.queue.submit([enc.finish()]);
      const r = new Uint32Array((await readBuffer(recB, 256)).buffer);
      const row = { f, F60, CT: [r[0], r[2]], C: [r[1], r[3]], walkCap: r[4], inBox: r[5] };
      if (wantSel) row.nearLBmm = { all: r[16] ? okeyF(~r[16] >>> 0) * 1e3 : null, points: r[17] ? okeyF(~r[17] >>> 0) * 1e3 : null };   // TB: the field's LB of the nearest moved place / point to T
      if (isTA) {
        const t = r.subarray(32, 48);
        row.T = { listed: t[0], flagged: t[1], exact: t[2], fails: t[3], roundsMax: t[4], fallback: t[5], marchCap: t[6], ddaCap: t[7], overflow: t[8], multiRound: t[9] };
      }
      if (wantHold) row.hold = { moved: r[12], lowered: r[9], maxHoldMm: r[9] ? okeyF(r[10]) * 1e3 : 0, sumHoldMm: r[13] * 1e-3, raised: r[11], loweredWithin240: r[14], loweredWithin200: r[15] };   // TB
      if (dumpIt) {
        const n = r[6];
        row.dumped = n;
        if (n > meas.dcap) throw new Error(`dump overflow ${n}`);
        const d = new Uint32Array((await readBuffer(meas.B.dump, Math.max(28, n * 28))).buffer).subarray(0, n * 7);
        row.dump = (await ctx.writeNpy(`dump/${name}_${fstr(f)}.npy`, { dtype: "uint32", shape: [n, 7], data: d })).sha256;
      }
      if (wantSel) {
        const n = r[7];
        row.sel = n;
        if (n > meas.scap) { selOver += n - meas.scap; row.selOverflow = n - meas.scap; }
        const k = Math.min(n, meas.scap);
        if (k) {
          const s = new Uint32Array((await readBuffer(meas.B.sel, k * 16)).buffer);
          const recs = new Uint32Array(k * 5);
          for (let i = 0; i < k; i++) { recs[5 * i] = f; recs[5 * i + 1] = s[4 * i]; recs[5 * i + 2] = s[4 * i + 1]; recs[5 * i + 3] = s[4 * i + 2]; recs[5 * i + 4] = s[4 * i + 3]; }
          selParts.push(recs); selTot += k; selBytes += recs.byteLength;
          if (selBytes > 64 * 2 ** 20) await flushSel();
        }
      }
      rows.push(row);
      if (f % 120 === 0) ctx.log(`${name} f ${f} ${((performance.now() - t0) / 1000).toFixed(1)} s CT ${row.CT} C ${row.C}${row.T ? " T " + JSON.stringify(row.T) : ""}`);
    }
    await flushSel();
    Wk.terminate();
    await ctx.writeJson(`rows/${name}.json`, rows);
    const a = Math.round(30 / per), b = Math.round(360 / per);
    const mov = rows.filter((x) => x.f >= a && x.f <= b);
    const summ = { ...run, name, frames: rows.length, ms: performance.now() - t0,
      sumCT_pairs: rows.reduce((s, x) => s + x.CT[0], 0), sumCT_segs: rows.reduce((s, x) => s + x.CT[1], 0), framesCT: rows.filter((x) => x.CT[0] > 0).length,
      maxCT_pairs: Math.max(...rows.map((x) => x.CT[0])), maxCT_frame: rows.reduce((m, x) => (x.CT[0] > m.v ? { v: x.CT[0], f: x.f } : m), { v: -1, f: -1 }).f,
      sumC_pairs: rows.reduce((s, x) => s + x.C[0], 0), sumC_moving_pairs: mov.reduce((s, x) => s + x.C[0], 0), sumC_segs: rows.reduce((s, x) => s + x.C[1], 0), maxC_pairs: Math.max(...rows.map((x) => x.C[0])),
      walkCapMax: Math.max(...rows.map((x) => x.walkCap)), nearLBminMm: wantSel ? Math.min(...rows.map((x) => x.nearLBmm.all ?? Infinity)) : null, nearLBminFrame: wantSel ? rows.reduce((m, x) => ((x.nearLBmm.all ?? Infinity) < m.v ? { v: x.nearLBmm.all, f: x.f } : m), { v: Infinity, f: -1 }).f : null,   // TB
      CT_f0: rows[0].CT, C_f0: rows[0].C, selTot, selOver, selFiles };
    if (isTA) Object.assign(summ, { framesFlagged: rows.filter((x) => x.T.flagged > 0).length, flaggedMax: Math.max(...rows.map((x) => x.T.flagged)), listedMax: Math.max(...rows.map((x) => x.T.listed)),
      roundsMax: Math.max(...rows.map((x) => x.T.roundsMax)), fallbackSum: rows.reduce((s, x) => s + x.T.fallback, 0), marchCapSum: rows.reduce((s, x) => s + x.T.marchCap, 0), ddaCapSum: rows.reduce((s, x) => s + x.T.ddaCap, 0), overflowSum: rows.reduce((s, x) => s + x.T.overflow, 0) });
    if (wantHold) Object.assign(summ, { loweredMax: Math.max(...rows.map((x) => x.hold.lowered)), maxHoldMm: Math.max(...rows.map((x) => x.hold.maxHoldMm)), raisedSum: rows.reduce((s, x) => s + x.hold.raised, 0),
      loweredWithin240Max: Math.max(...rows.map((x) => x.hold.loweredWithin240)), loweredWithin200Max: Math.max(...rows.map((x) => x.hold.loweredWithin200)), framesLowered: rows.filter((x) => x.hold.lowered > 0).length });   // TB
    res.tcount.runs.push(summ);
    ctx.log(`run ${name} ${JSON.stringify(summ).slice(0, 600)}`);
  }
}

// mode tequiv (TA5): the adopted rule (hb_cost/rule_hb.mjs) and TA's on the same skinned d, every frame: d' and lambda
// compared float for float on the GPU, lambdas raised counted, and T's flagged fibres read; lamread=1 reads both lambda
// buffers back at every 10th frame in which T holds something, and compares them on the CPU.
const WGSL_CMP2 = /* wgsl */ `
@group(0) @binding(0) var<storage, read> a0: array<u32>;
@group(0) @binding(1) var<storage, read> b0: array<u32>;
@group(0) @binding(2) var<storage, read> a1: array<f32>;
@group(0) @binding(3) var<storage, read> b1: array<f32>;
@group(0) @binding(4) var<storage, read_write> cnt: array<atomic<u32>, 4>;
@compute @workgroup_size(256) fn cs_cmp(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i < arrayLength(&a0) && a0[i] != b0[i]) { atomicAdd(&cnt[0], 1u); }
  if (i < arrayLength(&a1)) {
    if (bitcast<u32>(a1[i]) != bitcast<u32>(b1[i])) { atomicAdd(&cnt[1], 1u); }
    if (a1[i] > b1[i]) { atomicAdd(&cnt[2], 1u); }
  }
}`;
export async function runTEquiv(ctx, { device, res, readBuffer, N, F, skin, rule, ruleRef, dispBuf, dispRef, prm }) {
  const runs = parseRuns(prm.runs || "sweep");
  const last = Number(prm.last || 720);
  const mod = device.createShaderModule({ code: WGSL_CMP2 });
  const pipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "cs_cmp" } });   // VK: async (VK1)
  const cnt = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const recB = device.createBuffer({ size: 128, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const bgc = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [dispBuf, dispRef, rule.F.lam, ruleRef.F.lam, cnt].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  res.tequiv = { last, runs: [] };
  for (const run of runs) {
    const Wk = startWorkerHB(run.deg, run.speed);
    await Wk.init();
    const rows = [];
    let heldFrames = 0;
    for (let f = 0; f <= last; f++) {
      const fr = await Wk.frame();
      skin.upload(fr.rows, fr.lockT);
      const enc = device.createCommandEncoder();
      enc.clearBuffer(cnt);
      skin.encode(enc);
      ruleRef.encodePoint(enc); ruleRef.encodeSweep(enc);
      rule.encodePoint(enc); rule.encodeSweep(enc);
      const cp = enc.beginComputePass(); cp.setPipeline(pipe); cp.setBindGroup(0, bgc); cp.dispatchWorkgroups(Math.ceil((N * 3) / 256)); cp.end();
      enc.copyBufferToBuffer(cnt, 0, recB, 0, 16);
      enc.copyBufferToBuffer(rule.F.tctl, 0, recB, 64, 64);
      device.queue.submit([enc.finish()]);
      const r = new Uint32Array((await readBuffer(recB, 128)).buffer);
      const row = [f, r[16 + 1], r[0], r[1], r[2]];   // frame, fibres T flagged, d' floats differing, lambdas differing, lambdas raised
      if (r[17] > 0) {
        heldFrames++;
        if (prm.lamread === "1" && heldFrames % 10 === 1) {
          const la = new Float32Array((await readBuffer(rule.F.lam, N * 4)).buffer), lb = new Float32Array((await readBuffer(ruleRef.F.lam, N * 4)).buffer);
          let up = 0, diff = 0; for (let i = 0; i < N; i++) { if (la[i] > lb[i]) up++; if (!Object.is(la[i], lb[i])) diff++; }
          row.push({ readBack: true, raised: up, differ: diff });
        }
      }
      rows.push(row);
      if (f % 240 === 0) await device.queue.onSubmittedWorkDone();
    }
    Wk.terminate();
    const free = rows.filter((x) => x[1] === 0);
    const summ = { ...run, frames: rows.length, framesTHolds: rows.filter((x) => x[1] > 0).length, framesTFree: free.length,
      freeFramesDifferent: free.filter((x) => x[2] || x[3]).length, raisedSum: rows.reduce((s, x) => s + x[4], 0),
      readBacks: rows.filter((x) => x[5]).map((x) => ({ f: x[0], ...x[5] })), tFrames: rows.filter((x) => x[1] > 0).map((x) => x[0]) };
    await ctx.writeJson(`equiv/d${run.deg}_s${run.speed}.json`, rows);
    res.tequiv.runs.push(summ);
    ctx.log(`tequiv ${JSON.stringify({ ...summ, tFrames: summ.tFrames.length, readBacks: summ.readBacks.length })}`);
  }
}

// mode tgeo: the geometry view (ta_geo.mjs) of one flick at listed frames, with the chosen rule; hl = a json file
// {"<frame>": [fibre, ...]} of fibres drawn red (whole), e.g. the fibres that cross T in before.json at that frame
export async function runTGeo(ctx, { device, res, N, skin, rule, restBuf, dispBuf, off32, prm }) {
  const { createTieView } = await import("/live/tb_tie/tools/tb_geo.mjs");   // TB
  const camA1 = JSON.parse(new TextDecoder().decode(await window.runner.read(H3 + "/CAMERA_A1.json")));
  // TB: --param side=ex,ey,ez,tx,ty,tz,f (eye and target relative to the rig's origin, m; focal px) sets the side camera
  const sv = prm.side ? prm.side.split(",").map(Number) : null;
  const G = await createTieView(device, { restBuf, dispBuf, off32, camA1, H3, side: sv ? { eye: sv.slice(0, 3), target: sv.slice(3, 6), f: sv[6] } : null });
  const hl = prm.hl ? JSON.parse(new TextDecoder().decode(await window.runner.read(prm.hl))) : {};
  const [deg, speed] = (prm.run || "300:1.5").split(":").map(Number);
  const frames = new Set(); for (const part of (prm.frames || "46").split(",")) { if (part.includes("-")) { const [a, b] = part.split("-").map(Number); for (let f = a; f <= b; f++) frames.add(f); } else frames.add(Number(part)); }
  const last = Math.max(...frames);
  const tag = prm.tag || "geo";
  const Wk = startWorkerHB(deg, speed);
  await Wk.init();
  res.tgeo = { tag, deg, speed, frames: [] };
  for (let f = 0; f <= last; f++) {
    const fr = await Wk.frame();
    skin.upload(fr.rows, fr.lockT);
    const enc = device.createCommandEncoder();
    skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
    if (frames.has(f)) { G.setHighlight(hl[String(f)] || []); G.encode(enc); }
    device.queue.submit([enc.finish()]);
    if (frames.has(f)) { const img = await G.read(); const w = await window.runner.write(`geo/${tag}/f_${fstr(f)}.png`, await G.png(img)); res.tgeo.frames.push({ f, sha256: w.sha256, highlighted: (hl[String(f)] || []).length }); }
    else if (f % 30 === 0) await device.queue.onSubmittedWorkDone();
  }
  Wk.terminate();
}
