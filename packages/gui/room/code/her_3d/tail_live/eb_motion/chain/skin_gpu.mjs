import {stageBuffer} from "/live/vd_stage/scene_codec.mjs";
// JOB L3c2, unit EB: THE SKIN ON THE GPU. Own code: the formula of stage2/geom/skin_ref.mjs (createSkinRef.apply, the
// CPU twin of Stage 2's P1 pass, float32 at every step) per drawn point, then FA's room displacement (skin_fa.mjs
// roomDisp: d = L (posed - rest), L the linear part of tail_frame.json T_new_from_old). Stage 2's own GPU skin
// (stage2/engine/fibres/fibres.mjs) was read as a pattern only.
//   per drawn point b (the modelling tool's order), fibre i, record rest r (tail frame), tau t:   // VK: a tool's name taken out (VK6)
//     t < 0 (or NaN): d = 0
//     u = min(t, 210) / 10; q = min(floor(u), 20); f = u - q; m = clamp((t 0.004 - 0.062) 5, 0, 1)
//     s = mix(lockT[lock, q], lockT[lock, q + 1], f); w6' = mix(w6, onehot(dom6), s); w4' = mix(w4, onehot(dom4), s)
//     R(r) = mix(rows[r, q], rows[r, q + 1], f); top = sum w6' R(near6); lck = sum w4' R(near4)
//     P = r + mix(top, lck, m);  d = L (P - r)        (d is exactly 0 where P == r)
// Buffers (all storage): rows (800 x 22 x 4 f32), lockT (44 x 22 f32), static per point and per fibre (prep_skin.py),
// out dU (ND x 3 f32, room).
export const WGSL_SKIN = /* wgsl */ `
struct SkU { n: u32, pad0: u32, pad1: u32, pad2: u32, L0: vec4f, L1: vec4f, L2: vec4f, }
@group(0) @binding(0) var<uniform> su: SkU;
@group(0) @binding(1) var<storage, read> rows: array<f32>;
@group(0) @binding(2) var<storage, read> lockT: array<f32>;
@group(0) @binding(3) var<storage, read> prest: array<f32>;
@group(0) @binding(4) var<storage, read> ptau: array<f32>;
@group(0) @binding(5) var<storage, read> pfib: array<u32>;
@group(0) @binding(6) var<storage, read> fi: array<i32>;
@group(0) @binding(7) var<storage, read> ff: array<f32>;
@group(0) @binding(8) var<storage, read_write> dU: array<f32>;
@compute @workgroup_size(256) fn cs_skin(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= su.n) { return; }
  let tt = ptau[b];
  if (!(tt >= 0.0)) { dU[3u * b] = 0.0; dU[3u * b + 1u] = 0.0; dU[3u * b + 2u] = 0.0; return; }
  let i = pfib[b];
  let u = min(tt, 210.0) / 10.0;
  var q = u32(floor(u));
  if (q > 20u) { q = 20u; }
  let f = u - f32(q);
  let m = clamp((tt * 0.004 - 0.062) * 5.0, 0.0, 1.0);
  let lq = u32(fi[i * 16u + 10u]) * 22u;
  let ta = lockT[lq + q];
  let s = ta + f * (lockT[lq + q + 1u] - ta);
  let d6 = fi[i * 16u + 11u];
  let d4 = fi[i * 16u + 12u];
  var top = vec3f(0.0);
  var lck = vec3f(0.0);
  for (var k = 0; k < 6; k++) {
    let w = ff[i * 12u + u32(k)];
    let wp = w + s * (select(0.0, 1.0, k == d6) - w);
    let a = u32(fi[i * 16u + u32(k)]) * 88u + q * 4u;
    let r0 = vec3f(rows[a], rows[a + 1u], rows[a + 2u]);
    let r1 = vec3f(rows[a + 4u], rows[a + 5u], rows[a + 6u]);
    top = top + wp * (r0 + f * (r1 - r0));
  }
  for (var k = 0; k < 4; k++) {
    let w = ff[i * 12u + 6u + u32(k)];
    let wp = w + s * (select(0.0, 1.0, k == d4) - w);
    let a = u32(fi[i * 16u + 6u + u32(k)]) * 88u + q * 4u;
    let r0 = vec3f(rows[a], rows[a + 1u], rows[a + 2u]);
    let r1 = vec3f(rows[a + 4u], rows[a + 5u], rows[a + 6u]);
    lck = lck + wp * (r0 + f * (r1 - r0));
  }
  let r = vec3f(prest[3u * b], prest[3u * b + 1u], prest[3u * b + 2u]);
  let P = r + (top + m * (lck - top));
  let e = P - r;
  dU[3u * b] = su.L0.x * e.x + su.L0.y * e.y + su.L0.z * e.z;
  dU[3u * b + 1u] = su.L1.x * e.x + su.L1.y * e.y + su.L1.z * e.z;
  dU[3u * b + 2u] = su.L2.x * e.x + su.L2.y * e.y + su.L2.z * e.z;
}`;

// box of room positions rest + d (orderable u32 keys, atomic min / max), and the largest |d|
export const WGSL_BOX = /* wgsl */ `
struct BxU { n: u32, pad0: u32, pad1: u32, pad2: u32, }
@group(0) @binding(0) var<uniform> bu: BxU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> d: array<f32>;
@group(0) @binding(3) var<storage, read_write> box: array<atomic<u32>, 8>;
fn okey(x: f32) -> u32 { let u = bitcast<u32>(x); return select(u | 0x80000000u, ~u, (u & 0x80000000u) != 0u); }
@compute @workgroup_size(256) fn cs_box(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= bu.n) { return; }
  let dx = d[3u * b]; let dy = d[3u * b + 1u]; let dz = d[3u * b + 2u];
  if (dx == 0.0 && dy == 0.0 && dz == 0.0) { return; }
  let p = vec3f(rest[3u * b] + dx, rest[3u * b + 1u] + dy, rest[3u * b + 2u] + dz);
  atomicMin(&box[0], okey(p.x)); atomicMin(&box[1], okey(p.y)); atomicMin(&box[2], okey(p.z));
  atomicMax(&box[3], okey(p.x)); atomicMax(&box[4], okey(p.y)); atomicMax(&box[5], okey(p.z));
  atomicMax(&box[6], okey(sqrt(dx * dx + dy * dy + dz * dz)));
}`;
export function okeyToF32(u) {
  const v = (u & 0x80000000) ? (u & 0x7fffffff) >>> 0 : (~u) >>> 0;
  return new Float32Array(new Uint32Array([v]).buffer)[0];
}
export const BOX_INIT = new Uint32Array([0xffffffff, 0xffffffff, 0xffffffff, 0, 0, 0, 0, 0]);

export async function createSkinGPU(device, { prep, Lin, errors = [] }) {
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const initial=stageBuffer(device,SB,4,mk);
  const N = prep.nPoints;
  const B = {
    rows: device.createBuffer({ size: 800 * 22 * 4 * 4, usage: SB, label: "eb-rows" }),
    lockT: device.createBuffer({ size: 44 * 22 * 4, usage: SB, label: "eb-lockT" }),
    prest: await initial(prep.prest, "eb-prest"), ptau: await initial(prep.ptau, "eb-ptau"), pfib: await initial(prep.pfib, "eb-pfib"),
    fi: await initial(prep.fi, "eb-fi"), ff: await initial(prep.ff, "eb-ff"),
    dU: device.createBuffer({ size: N * 12, usage: SB, label: "eb-dU" }),
  };
  device.pushErrorScope("validation");
  const mod = device.createShaderModule({ code: WGSL_SKIN, label: "eb_skin" });
  const ci = await mod.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: "eb_skin", message: m.message, line: m.lineNum });
  const pipe = await device.createComputePipelineAsync({ label: "eb_skin", layout: "auto", compute: { module: mod, entryPoint: "cs_skin" } });   // VK: async (VK1)
  const uBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "eb-skin-u" });
  const u = new ArrayBuffer(64);
  new Uint32Array(u, 0, 4).set([N, 0, 0, 0]);
  new Float32Array(u, 16, 12).set([Lin[0], Lin[1], Lin[2], 0, Lin[3], Lin[4], Lin[5], 0, Lin[6], Lin[7], Lin[8], 0]);
  device.queue.writeBuffer(uBuf, 0, u);
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [uBuf, B.rows, B.lockT, B.prest, B.ptau, B.pfib, B.fi, B.ff, B.dU].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const bmod = device.createShaderModule({ code: WGSL_BOX, label: "eb_box" });
  const bpipe = await device.createComputePipelineAsync({ label: "eb_box", layout: "auto", compute: { module: bmod, entryPoint: "cs_box" } });   // VK: async (VK1)
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope", pass: "eb_skin_create", message: String(e.message) });
  const bytes = 800 * 22 * 16 + 44 * 22 * 4 + prep.prest.byteLength + prep.ptau.byteLength + prep.pfib.byteLength + prep.fi.byteLength + prep.ff.byteLength + N * 12;
  return {
    B, bytes,
    upload(rows, lockT) { device.queue.writeBuffer(B.rows, 0, rows); device.queue.writeBuffer(B.lockT, 0, lockT); },
    encode(enc) {
      const cp = enc.beginComputePass({ label: "eb_skin" });
      cp.setPipeline(pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end();
    },
    boxPass(restBuf, dBuf, boxBuf) {
      const ub = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(ub, 0, new Uint32Array([N, 0, 0, 0]));
      const g = device.createBindGroup({ layout: bpipe.getBindGroupLayout(0), entries: [ub, restBuf, dBuf, boxBuf].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
      return (enc) => { const cp = enc.beginComputePass({ label: "eb_box" }); cp.setPipeline(bpipe); cp.setBindGroup(0, g); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end(); };
    },
  };
}
