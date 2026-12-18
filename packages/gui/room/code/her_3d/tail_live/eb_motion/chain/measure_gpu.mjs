// JOB L3c2, unit EB: the gates' measures of one frame on the GPU (own code). Not part of the live path.
//   per point (after the rule): p = rest + d' (float32), the field's margin s_U(p) - level; moved points (d' != 0) with
//   margin < tSel are appended (index, p) for the exact test (EB3); one moved point in 4096 that is not appended is
//   appended to a second list (the field's error on points it did not select); counts and extremes in `st`
//   per segment: |p[b+1] - p[b]| / restLen over 0.5 / 1.5 (EB4), min / max ratio; per interior point the bend the rule
//   adds |angle(limited) - angle(unlimited)| (degrees, histogram of 0.02 deg bins to 90, the last bin open; points
//   where it is exactly 0 are not added); per segment whose two ends have field margin >= 0: its midpoint's margin
//   against its own level min(s_U(mid at rest), m) (EB9)
import { WGSL_FIELD } from "./rule_gpu.mjs";

export const NST = 32, NHIST = 4501, SEL_CAP = 1 << 20, SAMP_CAP = 1 << 14;
// st: 0 moved, 1 held (d' != d), 2 own hit, 3 margin < 0, 4 margin < -0.25 mm, 5 min margin (okey), 6 max hold-back
// (okey), 7 selected, 8 sel overflow, 9 sampled, 10 seg > 1.5, 11 seg < 0.5, 12 min ratio (okey), 13 max ratio (okey),
// 14 max bend (okey), 15 flag 4 (path crosses B, end free), 16 flag 2 (end below in B), 17 flag 16 (march cap),
// 18 flag 32, 19 flag 64, 20 mid < -0.25 mm with both ends >= 0, 21 min mid margin (okey), 22 bends added (nonzero),
// 23 max |d| (okey), 24 points whose path dipped below in B with a free end AND end free (same as 15, kept), 25 held by B
// only (flag 2), 26 mid below 0 with ends >= 0, 27 held by the crossing guard
const WGSL_M = WGSL_FIELD + /* wgsl */ `
struct MU { frame: u32, nPoints: u32, tSel: f32, m: f32, }
@group(1) @binding(0) var<uniform> mu: MU;
@group(1) @binding(1) var<storage, read> rest: array<f32>;
@group(1) @binding(2) var<storage, read> dU: array<f32>;
@group(1) @binding(3) var<storage, read> dL: array<f32>;
@group(1) @binding(4) var<storage, read> lev: array<f32>;
@group(1) @binding(5) var<storage, read> pflag: array<u32>;
@group(1) @binding(6) var<storage, read> restLen: array<f32>;
@group(1) @binding(7) var<storage, read_write> st: array<atomic<u32>, ${NST}>;
@group(1) @binding(8) var<storage, read_write> hist: array<atomic<u32>, ${NHIST}>;
@group(1) @binding(9) var<storage, read_write> sel: array<vec4u>;      // (point, bits of x, y, z): no float carries the index (a small integer's bits are a denormal, which a GPU may flush)
@group(1) @binding(10) var<storage, read_write> samp: array<vec4u>;
fn okey(x: f32) -> u32 { let u = bitcast<u32>(x); return select(u | 0x80000000u, ~u, (u & 0x80000000u) != 0u); }
fn P(b: u32) -> vec3f { return vec3f(rest[3u * b] + dL[3u * b], rest[3u * b + 1u] + dL[3u * b + 1u], rest[3u * b + 2u] + dL[3u * b + 2u]); }
fn Q(b: u32) -> vec3f { return vec3f(rest[3u * b] + dU[3u * b], rest[3u * b + 1u] + dU[3u * b + 1u], rest[3u * b + 2u] + dU[3u * b + 2u]); }
fn R(b: u32) -> vec3f { return vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); }
fn DL(b: u32) -> vec3f { return vec3f(dL[3u * b], dL[3u * b + 1u], dL[3u * b + 2u]); }
fn DU(b: u32) -> vec3f { return vec3f(dU[3u * b], dU[3u * b + 1u], dU[3u * b + 2u]); }
fn ang(a: vec3f, b: vec3f, c: vec3f) -> f32 { let u = b - a; let v = c - b; return atan2(length(cross(u, v)), dot(u, v)); }
fn marginAt(p: vec3f, l: f32) -> f32 { return sU(fieldAt(p)) - l; }
@compute @workgroup_size(128) fn cs_measure(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= mu.nPoints) { return; }
  let dl = DL(b);
  let du = DU(b);
  let moved = !(dl.x == 0.0 && dl.y == 0.0 && dl.z == 0.0);
  let fl = pflag[b];
  if ((fl & 1u) != 0u) { atomicAdd(&st[2], 1u); }
  if ((fl & 4u) != 0u) { atomicAdd(&st[15], 1u); }
  if ((fl & 2u) != 0u) { atomicAdd(&st[16], 1u); }
  if ((fl & 16u) != 0u) { atomicAdd(&st[17], 1u); }
  if ((fl & 32u) != 0u) { atomicAdd(&st[18], 1u); }
  if ((fl & 64u) != 0u) { atomicAdd(&st[19], 1u); }
  if ((fl & 128u) != 0u) { atomicAdd(&st[27], 1u); }
  if (moved) {
    atomicAdd(&st[0], 1u);
    atomicMax(&st[23], okey(length(du)));
    let p = P(b);
    let mg = marginAt(p, lev[b]);
    atomicMin(&st[5], okey(mg));
    if (mg < 0.0) { atomicAdd(&st[3], 1u); }
    if (mg < -0.00025) { atomicAdd(&st[4], 1u); }
    if (mg < mu.tSel) {
      let i = atomicAdd(&st[7], 1u);
      if (i < ${SEL_CAP}u) { sel[i] = vec4u(b, bitcast<u32>(p.x), bitcast<u32>(p.y), bitcast<u32>(p.z)); } else { atomicAdd(&st[8], 1u); }
    } else if (((b + mu.frame * 7919u) & 4095u) == 0u) {
      let i = atomicAdd(&st[9], 1u);
      if (i < ${SAMP_CAP}u) { samp[i] = vec4u(b, bitcast<u32>(p.x), bitcast<u32>(p.y), bitcast<u32>(p.z)); }
    }
  }
  if (!(dl.x == du.x && dl.y == du.y && dl.z == du.z)) {
    atomicAdd(&st[1], 1u);
    atomicMax(&st[6], okey(length(du - dl)));
  }
  // segment b -> b + 1
  let L0 = restLen[b];
  if (L0 > 0.0) {
    let pa = P(b); let pb = P(b + 1u);
    let ratio = length(pb - pa) / L0;
    if (ratio > 1.5) { atomicAdd(&st[10], 1u); }
    if (ratio < 0.5) { atomicAdd(&st[11], 1u); }
    atomicMin(&st[12], okey(ratio));
    atomicMax(&st[13], okey(ratio));
    let db = DL(b + 1u);
    let movedB = !(db.x == 0.0 && db.y == 0.0 && db.z == 0.0);
    if (moved || movedB) {
      let ma = marginAt(pa, lev[b]); let mb = marginAt(pb, lev[b + 1u]);
      if (ma >= 0.0 && mb >= 0.0) {
        let rm = 0.5 * (R(b) + R(b + 1u));
        let lm = min(sU(fieldAt(rm)), mu.m);
        let mm = marginAt(0.5 * (pa + pb), lm);
        atomicMin(&st[21], okey(mm));
        if (mm < 0.0) { atomicAdd(&st[26], 1u); }
        if (mm < -0.00025) { atomicAdd(&st[20], 1u); }
      }
    }
  }
  // bend at b (interior: restLen[b - 1] > 0 and restLen[b] > 0)
  if (b > 0u && L0 > 0.0 && restLen[b - 1u] > 0.0) {
    let changed = !(all(DL(b - 1u) == DU(b - 1u)) && all(dl == du) && all(DL(b + 1u) == DU(b + 1u)));
    if (changed) {
      let a1 = ang(P(b - 1u), P(b), P(b + 1u));
      let a0 = ang(Q(b - 1u), Q(b), Q(b + 1u));
      let dg = abs(a1 - a0) * 57.29577951;
      if (dg > 0.0) {
        atomicAdd(&st[22], 1u);
        atomicMax(&st[14], okey(dg));
        atomicAdd(&hist[min(u32(dg / 0.02), ${NHIST - 1}u)], 1u);
      }
    }
  }
}`;

export async function createMeasureGPU(device, rule, { restBuf, dUBuf, dLBuf, offBuf, nPoints, errors = [] }) {
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const B = {
    st: device.createBuffer({ size: NST * 4, usage: SB, label: "eb-mst" }),
    hist: device.createBuffer({ size: NHIST * 4, usage: SB, label: "eb-mhist" }),
    sel: device.createBuffer({ size: SEL_CAP * 16, usage: SB, label: "eb-msel" }),
    samp: device.createBuffer({ size: SAMP_CAP * 16, usage: SB, label: "eb-msamp" }),
    mu: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "eb-mu" }),
  };
  device.pushErrorScope("validation");
  const mod = device.createShaderModule({ code: WGSL_M, label: "eb_measure" });
  const ci = await mod.getCompilationInfo();
  for (const x of ci.messages) if (x.type === "error") errors.push({ source: "compilation", pass: "eb_measure", message: x.message, line: x.lineNum });
  const pipe = await device.createComputePipelineAsync({ label: "eb_measure", layout: "auto", compute: { module: mod, entryPoint: "cs_measure" } });   // VK: async (VK1)
  const g0 = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [rule.uBuf, rule.F.table, rule.F.coarse, rule.F.nodes].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const g1 = device.createBindGroup({ layout: pipe.getBindGroupLayout(1), entries: [B.mu, restBuf, dUBuf, dLBuf, rule.F.lev, rule.F.pflag, rule.F.restLen, B.st, B.hist, B.sel, B.samp].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope", pass: "eb_measure_create", message: String(e.message) });
  const init = new Uint32Array(NST);
  for (const k of [5, 12, 21]) init[k] = 0xffffffff;
  return {
    B,
    reset(frame, tSel = 0.0005, m = 0.002) {
      device.queue.writeBuffer(B.st, 0, init);
      const a = new ArrayBuffer(16); new Uint32Array(a, 0, 2).set([frame, nPoints]); new Float32Array(a, 8, 2).set([tSel, m]);
      device.queue.writeBuffer(B.mu, 0, a);
    },
    resetHist() { device.queue.writeBuffer(B.hist, 0, new Uint32Array(NHIST)); },
    encode(enc) { const cp = enc.beginComputePass({ label: "eb_measure" }); cp.setPipeline(pipe); cp.setBindGroup(0, g0); cp.setBindGroup(1, g1); cp.dispatchWorkgroups(Math.ceil(nPoints / 128)); cp.end(); },
  };
}
