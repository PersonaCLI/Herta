// VX (2026-12-23): what the ribbons need beside the cloth (vd_stage/vd_cloth_async.mjs): the vertices of the whole tie in room coordinates, the
// soft ones carried along by the cloth's nodes, and the two orders a frame gives the cloth. The pass is RD's rd_tiepos (its measures, which
// only the measuring modes read, are gone with them).
const PREP = "/live/re_cloth/prep/tie_co32.f32";
const WGSL_TIE = /* wgsl */ `
struct TU { nSoft: u32, }
@group(0) @binding(0) var<uniform> tu: TU;
@group(0) @binding(1) var<storage, read> sx: array<vec4f>;
@group(0) @binding(2) var<storage, read> bindv: array<f32>;
@group(0) @binding(3) var<storage, read> sidx: array<u32>;
@group(0) @binding(4) var<storage, read> co32: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> tpos: array<vec4f>;
@compute @workgroup_size(128) fn cs_tiepos(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= tu.nSoft) { return; }
  let b = 16u * i;
  let xr = vec3f(bindv[b + 8u], bindv[b + 9u], bindv[b + 10u]);
  let s = sx[i].xyz;
  let g = sidx[i];
  tpos[g] = vec4f(co32[g].xyz + (s - xr), 0.0);
}`;
export async function createTie(device, { cloth, errors }) {
  const raw = (await window.runner.read(PREP)).slice(), co32 = new Float32Array(raw.buffer), nTie = co32.length / 4, nSoft = cloth.meta.nSoft;   // 4 floats a vertex, w = 0
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const B = { co32: mk(co32, "rd-co32"), tpos: mk(co32, "rd-tpos"), sidx: mk(cloth.T.soft_idx, "rd-sidx") };
  const u = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "rd-tu" }); device.queue.writeBuffer(u, 0, new Uint32Array([nSoft, 0, 0, 0]));
  const module = device.createShaderModule({ code: WGSL_TIE, label: "rd_tie" });
  for (const m of (await module.getCompilationInfo()).messages) if (m.type === "error") errors.push({ source: "compilation", pass: "rd_tie", message: m.message, line: m.lineNum });
  const pipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "cs_tiepos" }, label: "rd_tiepos" });
  const group = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [u, cloth.B.sx, cloth.B.bind, B.sidx, B.co32, B.tpos].map((buffer, binding) => ({ binding, resource: { buffer } })) });
  return { B, nTie, bytes: Object.values(B).reduce((a, b) => a + b.size, 0),
    encodeTie(enc) { const cp = enc.beginComputePass({ label: "rd_tiepos" }); cp.setPipeline(pipe); cp.setBindGroup(0, group); cp.dispatchWorkgroups(Math.ceil(nSoft / 128)); cp.end(); } };
}
// the cloth from rest: the hair grid of the rest frame (dispBuf = 0), then x = rest, v = 0, the levels; asleep
export async function clothFromRest(device, cloth, dispBuf) {
  const enc = device.createCommandEncoder();
  enc.clearBuffer(dispBuf); enc.clearBuffer(cloth.B.dprev); cloth.encodeSplat(enc); cloth.encodeInit(enc);
  device.queue.submit([enc.finish()]);
  cloth.set({ awake: 0 });
  await device.queue.onSubmittedWorkDone();
}
// one frame of the cloth after the hair (the same frame's drawn hair), and the tie in room coordinates. A frame too short for a step (cloth.tick)
// asks no hair: its moves are counted with the next one's
export function clothFrame(enc, cloth, tie, awake) {
  if (!awake || cloth.state.nsub) cloth.encodeSplat(enc);
  if (awake) cloth.encodeStep(enc);
  cloth.encodeBind(enc); tie.encodeTie(enc);
}
