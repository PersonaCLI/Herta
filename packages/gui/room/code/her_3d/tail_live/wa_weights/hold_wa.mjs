// JOB L4a, unit WA: AN UNCHANGED COPY of qb_levels/hold_qb.mjs (wa_weights/copies.json) but for this line.
// JOB L3n, unit QA: A CHANGED COPY of fc_ramp/hold_fc.mjs (sha256 in qa_levers/copies.json). EXACT LEVER X1 (TAIL_QUALITY_PLAN QA step 2,
// "the hold pass on the 780M"). FC's pass walks each fibre in ONE invocation (41,250 invocations), so every load of a wave is
// 64 scattered addresses (one per fibre, 36 to 65 points apart): the RTX's large cache hides it (0.7 ms), the 780M pays it in
// full (16.4 ms). This copy computes THE SAME VALUES with the work arranged by the workgroup:
//   one workgroup (64 lanes) takes FPW = 16 consecutive fibres (at most 16 x 65 = 1040 points, contiguous in memory);
//   phase 1, lane i takes the workgroup's points i, i + 64, ... (consecutive lanes read consecutive points): for a point b that
//     is not its fibre's first, delta(b) = FC's delta of the segment b - 1 -> b, by FC's expressions in FC's order (the same
//     w, the same "same" test, the same branches), kept in workgroup memory; a fibre's first point keeps 0;
//   phase 2, lane f < 16 folds its fibre in FC's order: e = 0, E(b0) = e, then e = e + delta(b) for b = b0 + 1 .. b1 - 1, each
//     E(b) = e written back into workgroup memory (the same additions in the same order: the same bits);
//   phase 3, the lanes write the workgroup's E out (consecutive lanes, consecutive floats).
// E is FC's own buffer (the rule, the light and the drawing read it), so the copy is a drop-in: createHoldQA writes into the E
// buffer it is given. Whether the bits are FC's is not assumed: QA2 compares every position on both adapters.
export const HOLD_QA_VERSION = "qa-hold-co-1";
export const FPW = 16, CAP = 16 * 65;

export const WGSL_HOLD_CO = /* wgsl */ `
struct HU { nF: u32, pad0: u32, hold: f32, ramp: f32, }
@group(0) @binding(0) var<uniform> hu: HU;
@group(0) @binding(1) var<storage, read> D: array<f32>;
@group(0) @binding(2) var<storage, read> rest: array<f32>;
@group(0) @binding(3) var<storage, read> arc: array<f32>;
@group(0) @binding(4) var<storage, read> off: array<u32>;
@group(0) @binding(5) var<storage, read_write> E: array<f32>;
fn ld(b: u32) -> vec3f { return vec3f(D[3u * b], D[3u * b + 1u], D[3u * b + 2u]); }
fn lr(b: u32) -> vec3f { return vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); }
const FPW: u32 = ${FPW}u;
const CAP: u32 = ${CAP}u;
var<workgroup> sd: array<f32, ${3 * CAP}>;
var<workgroup> so: array<u32, ${FPW + 1}>;
// FC's delta of the segment b -> b + 1 (expressions and order copied from hold_fc.mjs cs_hold)
fn fcDelta(dP: vec3f, dN: vec3f, rP: vec3f, rN: vec3f, aP: f32, aN: f32) -> vec3f {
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
  return delta;
}
@compute @workgroup_size(64) fn cs_hold_co(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) li: u32) {
  let f0 = wid.x * FPW;
  let f1 = min(f0 + FPW, hu.nF);
  let nf = f1 - f0;
  if (li <= nf) { so[li] = off[f0 + li]; }
  workgroupBarrier();
  let p0 = so[0];
  let n = so[nf] - p0;
  // phase 1
  for (var i = li; i < n; i += 64u) {
    let b = p0 + i;
    var first = false;
    for (var k = 0u; k < nf; k++) { if (so[k] == b) { first = true; } }
    var dl = vec3f(0.0);
    if (!first) { dl = fcDelta(ld(b - 1u), ld(b), lr(b - 1u), lr(b), arc[b - 1u], arc[b]); }
    sd[3u * i] = dl.x; sd[3u * i + 1u] = dl.y; sd[3u * i + 2u] = dl.z;
  }
  workgroupBarrier();
  // phase 2
  if (li < nf) {
    let b0 = so[li] - p0; let b1 = so[li + 1u] - p0;
    var e = vec3f(0.0);
    sd[3u * b0] = e.x; sd[3u * b0 + 1u] = e.y; sd[3u * b0 + 2u] = e.z;
    for (var b = b0 + 1u; b < b1; b++) {
      let delta = vec3f(sd[3u * b], sd[3u * b + 1u], sd[3u * b + 2u]);
      e = e + delta;
      sd[3u * b] = e.x; sd[3u * b + 1u] = e.y; sd[3u * b + 2u] = e.z;
    }
  }
  workgroupBarrier();
  // phase 3
  for (var i = li; i < 3u * n; i += 64u) { E[3u * p0 + i] = sd[i]; }
}`;

export async function createHoldQA(device, { dBuf, restBuf, arcBuf, offBuf, eBuf, nFibres, offData, errors = [], hold = 160.0, ramp = 80.0 }) {
  // the plan's bound on a workgroup's points (fibres have 36 to 65 points): checked on the page's own offsets
  let worst = 0;
  for (let f = 0; f < nFibres; f += FPW) worst = Math.max(worst, offData[Math.min(f + FPW, nFibres)] - offData[f]);
  if (worst > CAP) throw new Error(`hold_qa: ${worst} points in ${FPW} fibres > ${CAP}`);
  device.pushErrorScope("validation");
  const mod = device.createShaderModule({ code: WGSL_HOLD_CO, label: "qa_hold_co" });
  const ci = await mod.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: "qa_hold_co", message: m.message, line: m.lineNum });
  const pipe = await device.createComputePipelineAsync({ label: "fc_hold", layout: "auto", compute: { module: mod, entryPoint: "cs_hold_co" } });   // VK: async (VK1)
  const uBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "qa-hold-u" });
  const u = new ArrayBuffer(16);
  new Uint32Array(u, 0, 2).set([nFibres, 0]);
  new Float32Array(u, 8, 2).set([hold, ramp]);
  device.queue.writeBuffer(uBuf, 0, u);
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [uBuf, dBuf, restBuf, arcBuf, offBuf, eBuf].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const err = await device.popErrorScope();
  if (err) errors.push({ source: "popErrorScope", pass: "qa_hold_create", message: String(err.message) });
  const wg = Math.ceil(nFibres / FPW);
  return {
    version: HOLD_QA_VERSION, worstPointsPerWorkgroup: worst,
    // the pass keeps FC's label "fc_hold" so that the timer's table compares like with like
    encode(enc) { const cp = enc.beginComputePass({ label: "fc_hold" }); cp.setPipeline(pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(wg); cp.end(); },
  };
}
