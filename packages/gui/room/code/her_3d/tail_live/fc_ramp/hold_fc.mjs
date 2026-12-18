// JOB L3e2, unit FC: THE HOLD ON THE DRAWN FIBRES (TAIL_BOW2_PLAN.md, FC step 4). Own code. One compute pass after the skin
// has written every drawn point's displacement D and before the contact rule reads it; the rule, the light and the drawing
// then read this pass's output E in place of D. The formula is the orchestrator's (160 mm, 80 mm are its numbers):
//   per fibre, points b0 .. b1 - 1 in order, rest positions r (room), distances along the fibre a (mm, fb_hold/set/arc_mm.npy):
//     E(b0) = 0
//     for each segment b -> b + 1:  rv = r(b+1) - r(b);  u = rv + D(b+1) - D(b)   (the free segment)
//       w = smoothstep((0.5 (a(b) + a(b+1)) - HOLD) / RAMP), smoothstep(x) = x x (3 - 2 x), x clamped to 0 .. 1
//       w == 0                              : delta = 0 exactly
//       D(b+1), D(b) equal bit for bit      : delta = 0 exactly (an untouched fibre stays at rest to the bit)
//       w == 1                              : delta = D(b+1) - D(b)
//       otherwise: n = (1 - w) rv / |rv| + w u / |u|;  if |n| < 1e-6: delta = 0;
//                  else v = ((1 - w) |rv| + w |u|) n / |n|;  delta = v - rv
//     E(b+1) = E(b) + delta
// How the GPU walks a fibre: ONE INVOCATION PER FIBRE (41,250 invocations, 64 a workgroup), which walks its 36 to 65 points
// in order, carrying E(b), D(b), r(b) and a(b) in registers: every point is read once and written once, so the pass reads
// N x (12 + 12 + 4) bytes and writes N x 12 bytes (about 93 MB a frame) and is deterministic (no atomics, no shared writes).
// The rest positions are the page's rest buffer (db_tail/prep/rest_pos.npy, float32 room coordinates).
// Not computed while the page sleeps: the page's asleep frame encodes no chain pass at all (HB's sleep).
// A second, optional pass (encodeOffset, for the measuring mode only, never in the page's frame) writes per frame, per
// fibre, |E - D| at its last point (below the ramp E - D is one offset per fibre): a histogram of 0.05 mm bins and the
// largest, for FC10.
export const HOLD_MM = 160.0, RAMP_MM = 80.0;
export const HOLD_VERSION = "fc-hold-1";
export const OFF_BINS = 4096, OFF_BIN_MM = 0.05;

export const WGSL_HOLD = /* wgsl */ `
struct HU { nF: u32, pad0: u32, hold: f32, ramp: f32, }
@group(0) @binding(0) var<uniform> hu: HU;
@group(0) @binding(1) var<storage, read> D: array<f32>;
@group(0) @binding(2) var<storage, read> rest: array<f32>;
@group(0) @binding(3) var<storage, read> arc: array<f32>;
@group(0) @binding(4) var<storage, read> off: array<u32>;
@group(0) @binding(5) var<storage, read_write> E: array<f32>;
fn ld(b: u32) -> vec3f { return vec3f(D[3u * b], D[3u * b + 1u], D[3u * b + 2u]); }
fn lr(b: u32) -> vec3f { return vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); }
fn st(b: u32, e: vec3f) { E[3u * b] = e.x; E[3u * b + 1u] = e.y; E[3u * b + 2u] = e.z; }
@compute @workgroup_size(64) fn cs_hold(@builtin(global_invocation_id) gid: vec3u) {
  let f = gid.x;
  if (f >= hu.nF) { return; }
  let b0 = off[f]; let b1 = off[f + 1u];
  var e = vec3f(0.0);
  st(b0, e);
  var dP = ld(b0); var rP = lr(b0); var aP = arc[b0];
  for (var b = b0; b + 1u < b1; b++) {
    let dN = ld(b + 1u); let rN = lr(b + 1u); let aN = arc[b + 1u];
    let rv = rN - rP;
    let x = clamp((0.5 * (aP + aN) - hu.hold) / hu.ramp, 0.0, 1.0);
    let w = x * x * (3.0 - 2.0 * x);
    var delta = vec3f(0.0);
    let same = all(bitcast<vec3u>(dN) == bitcast<vec3u>(dP));
    if (w == 0.0 || same) {
      delta = vec3f(0.0);
    } else if (w == 1.0) {
      delta = dN - dP;
    } else {
      let u = rv + (dN - dP);
      let lrv = length(rv); let lu = length(u);
      let n = (1.0 - w) * (rv / lrv) + w * (u / lu);
      let ln = length(n);
      if (ln < 1e-6) { delta = vec3f(0.0); } else {
        let v = ((1.0 - w) * lrv + w * lu) * (n / ln);
        delta = v - rv;
      }
    }
    e = e + delta;
    st(b + 1u, e);
    dP = dN; rP = rN; aP = aN;
  }
}`;

export const WGSL_OFFSET = /* wgsl */ `
struct OU { nF: u32, bins: u32, binM: f32, pad: u32, }
@group(0) @binding(0) var<uniform> ou: OU;
@group(0) @binding(1) var<storage, read> D: array<f32>;
@group(0) @binding(2) var<storage, read> E: array<f32>;
@group(0) @binding(3) var<storage, read> off: array<u32>;
@group(0) @binding(4) var<storage, read_write> hist: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> mx: array<atomic<u32>, 4>;
@compute @workgroup_size(64) fn cs_offset(@builtin(global_invocation_id) gid: vec3u) {
  let f = gid.x;
  if (f >= ou.nF) { return; }
  let b = off[f + 1u] - 1u;
  let o = vec3f(E[3u * b] - D[3u * b], E[3u * b + 1u] - D[3u * b + 1u], E[3u * b + 2u] - D[3u * b + 2u]);
  let l = length(o);
  let k = min(u32(l / ou.binM), ou.bins - 1u);
  atomicAdd(&hist[k], 1u);
  atomicMax(&mx[0], bitcast<u32>(l));
  if (l > 0.0) { atomicAdd(&mx[1], 1u); }
}`;

export async function createHoldFC(device, { dBuf, restBuf, arcData, offBuf, nFibres, nPoints, errors = [], hold = HOLD_MM, ramp = RAMP_MM }) {
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const arcBuf = device.createBuffer({ size: Math.max(16, nPoints * 4), usage: SB, label: "fc-arc" });
  device.queue.writeBuffer(arcBuf, 0, arcData);
  const E = device.createBuffer({ size: nPoints * 12, usage: SB, label: "fc-E" });
  device.pushErrorScope("validation");
  const mod = device.createShaderModule({ code: WGSL_HOLD, label: "fc_hold" });
  const ci = await mod.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: "fc_hold", message: m.message, line: m.lineNum });
  const pipe = await device.createComputePipelineAsync({ label: "fc_hold", layout: "auto", compute: { module: mod, entryPoint: "cs_hold" } });   // VK: async (VK1)
  const uBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "fc-hold-u" });
  const u = new ArrayBuffer(16);
  new Uint32Array(u, 0, 2).set([nFibres, 0]);
  new Float32Array(u, 8, 2).set([hold, ramp]);
  device.queue.writeBuffer(uBuf, 0, u);
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [uBuf, dBuf, restBuf, arcBuf, offBuf, E].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  // the offset measure (measuring mode only)
  const omod = device.createShaderModule({ code: WGSL_OFFSET, label: "fc_offset" });
  const oci = await omod.getCompilationInfo();
  for (const m of oci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: "fc_offset", message: m.message, line: m.lineNum });
  const opipe = await device.createComputePipelineAsync({ label: "fc_offset", layout: "auto", compute: { module: omod, entryPoint: "cs_offset" } });   // VK: async (VK1)
  const ouBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "fc-off-u" });
  const ou = new ArrayBuffer(16);
  new Uint32Array(ou, 0, 2).set([nFibres, OFF_BINS]);
  new Float32Array(ou, 8, 1).set([OFF_BIN_MM * 1e-3]);
  device.queue.writeBuffer(ouBuf, 0, ou);
  const hist = device.createBuffer({ size: OFF_BINS * 4, usage: SB, label: "fc-off-hist" });
  const omx = device.createBuffer({ size: 16, usage: SB, label: "fc-off-max" });
  const obg = device.createBindGroup({ layout: opipe.getBindGroupLayout(0), entries: [ouBuf, dBuf, E, offBuf, hist, omx].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const err = await device.popErrorScope();
  if (err) errors.push({ source: "popErrorScope", pass: "fc_hold_create", message: String(err.message) });
  const wg = Math.ceil(nFibres / 64);
  return {
    B: { E, arc: arcBuf, hist, omx }, bytes: nPoints * 16, hold, ramp, version: HOLD_VERSION,
    encode(enc) { const cp = enc.beginComputePass({ label: "fc_hold" }); cp.setPipeline(pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(wg); cp.end(); },
    encodeOffset(enc) { enc.clearBuffer(hist); enc.clearBuffer(omx); const cp = enc.beginComputePass({ label: "fc_offset" }); cp.setPipeline(opipe); cp.setBindGroup(0, obg); cp.dispatchWorkgroups(wg); cp.end(); },
  };
}
