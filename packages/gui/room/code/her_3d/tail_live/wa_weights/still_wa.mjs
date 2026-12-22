// JOB L4a, unit WA: AN UNCHANGED COPY of qb_levels/still_qb.mjs (wa_weights/copies.json) but for this line.
// JOB L3o, unit QB: A COPY of gc_still/still_gpu.mjs (qb_levels/copies.json). Changed, marked "QB": the half-resolution still pass (setHalf(1); off by default = GC's text).
// JOB L3c3, unit GC: THE TAIL'S SHADOW ON THE STILL SCENE (own code). Per still pixel of the region (the clip crop) whose
// BASE position lies in GA's probe box, and per light group: how much of the group's light the tail's hair lets through
// to that place, from the SAME live data GB's model computes for the hair's own shadow (GB's density texture dTex: the
// live points' fibre cross-section splatted into the 4 mm grid, sigma in 1/m, kappa not applied) and GB's FROZEN numbers
// (kappa 0.0125, the scattering floor m = msun = 0.85: Teff = m + (1 - m) T). Nothing here is fitted.
//
//   T_amb   = the hair's transmittance over the surface's hemisphere: the 12 icosahedron directions of GB's ray set,
//             weighted by max(0, n . a) (cosine), exp(-kappa tau(a)) each;
//   T_g     = s_g exp(-kappa tau(l_g)) + (1 - s_g) T_amb, l_g and s_g = GA's main direction and its strength at the place
//             (gc_prep.py's table; s_g = 0 where l_g is below the surface);
//   sun     = s_dir (msun + (1 - msun) exp(-kappa tau(to_sun))) + (1 - s_dir) Teff(T_sun_ind), s_dir = the sun's direct
//             share of the sun group at the place (GA's bake, the pixel's BASE normal);
//   other g = Teff(T_g).
// tau(l) = GB's march(): the optical depth through dTex from p along l (step h (1 + i / 16), 48 steps, inside the grid),
// p = the pixel's BASE position lifted 2 mm along its BASE normal (off the surface it lies on).
// Output: two layers rgba32float = (sun, sky, lamp, screen), (ceiling, 0, 0, 0). Pixels outside the box: exactly 1.
// The same code and the same data give the rest values (once, from the rest density) and the live values (each
// frame), so with nothing moved the live values equal the rest values bit for bit.
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO = (() => {
  const v = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) { v.push([0, a, b * PHI], [a, b * PHI, 0], [b * PHI, 0, a]); }
  return v.map((p) => { const n = Math.hypot(...p); return p.map((x) => x / n); });
})();

const WGSL_STILL = /* wgsl */ `
struct SU {
  oD: vec4f,     // density grid origin xyz, spacing h
  dD: vec4u,     // density grid dims, steps
  prm: vec4f,    // kappa, m, msun, step growth
  toSun: vec4f,  // xyz, lift (m)
  reg: vec4u,    // region width, height, -, -
}
@group(0) @binding(0) var<uniform> su: SU;
@group(0) @binding(1) var dtex: texture_3d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var tabs: texture_2d_array<f32>;
@group(0) @binding(4) var outT: texture_storage_2d_array<rgba32float, write>;
const ICO = array<vec3f, 12>(${ICO.map((v) => `vec3f(${v.map((x) => x.toFixed(9)).join(", ")})`).join(", ")});
@group(0) @binding(5) var<storage, read> shadowBox: array<u32, 6>;
fn march(p0: vec3f, dir: vec3f, boxLo: vec3f, boxHi: vec3f) -> f32 {
  let dm = vec3f(f32(su.dD.x), f32(su.dD.y), f32(su.dD.z));
  let h = su.oD.w;
  let parallel = abs(dir) < vec3f(1e-6);
  if (any(parallel & ((p0 < boxLo) | (p0 > boxHi)))) { return 0.0; }
  let inv = vec3f(1.0) / select(dir, vec3f(1.0), parallel);
  let a = (boxLo - p0) * inv;
  let b = (boxHi - p0) * inv;
  let t0 = select(min(a,b), vec3f(-1e10), parallel);
  let t1 = select(max(a,b), vec3f(1e10), parallel);
  let enter = max(max(t0.x, t0.y), max(t0.z, 0.0));
  let leave = min(min(t1.x, t1.y), t1.z);
  let n = f32(su.dD.w);
  let reach = h * n * (1.0 + 0.5 * (n - 1.0) * su.prm.w);
  if (enter > min(leave, reach + h)) { return 0.0; }
  var tau = 0.0;
  var s = 0.0;
  for (var i = 0u; i < su.dD.w; i++) {
    let ds = h * (1.0 + f32(i) * su.prm.w);
    if (s > leave) { break; }
    let g = (p0 + dir * (s + 0.5 * ds) - su.oD.xyz) / h;
    if (any(g < vec3f(0.0)) || any(g > dm - vec3f(1.0))) { break; }
    if (s + 0.5 * ds >= enter) {
      tau += textureSampleLevel(dtex, smp, (g + 0.5) / dm, 0.0).x * ds;
    }
    s += ds;
    if (tau * su.prm.x > 12.0) { break; }
  }
  return tau;
}
fn teff(T: f32) -> f32 { return su.prm.y + (1.0 - su.prm.y) * T; }
@compute @workgroup_size(8, 8) fn cs_still(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= su.reg.x || gid.y >= su.reg.y) { return; }
  let q = vec2i(gid.xy);
  let t0 = textureLoad(tabs, q, 0, 0);
  let code = u32(t0.w);
  if ((code & 1u) == 0u) {
    textureStore(outT, q, 0, vec4f(1.0));
    textureStore(outT, q, 1, vec4f(1.0, 0.0, 0.0, 0.0));
    return;
  }
  let t1 = textureLoad(tabs, q, 1, 0);
  let n = t1.xyz;
  let kap = su.prm.x;
  let p = t0.xyz + n * su.toSun.w;
  // Linear interpolation reaches one adjacent density node. Leave a
  // second cell on each side for filtering precision and f32 roundoff.
  let lo = su.dD.xyz - vec3u(shadowBox[0], shadowBox[1], shadowBox[2]);
  let hi = vec3u(shadowBox[3], shadowBox[4], shadowBox[5]);
  let boxLo = su.oD.xyz + (vec3f(lo) - vec3f(2.0)) * su.oD.w;
  let boxHi = su.oD.xyz + (vec3f(hi) + vec3f(2.0)) * su.oD.w;
  var sw = 0.0;
  var st = 0.0;
  for (var a = 0u; a < 12u; a++) {
    let c = dot(n, ICO[a]);
    if (c > 0.0) { sw += c; st += c * exp(-kap * march(p, ICO[a], boxLo, boxHi)); }
  }
  var tamb = 1.0;
  if (sw > 0.0) { tamb = st / sw; }
  var tg: array<f32, 5>;
  for (var j = 0u; j < 5u; j++) {
    let md = textureLoad(tabs, q, i32(2u + j), 0);
    var t = tamb;
    if (md.w > 0.0) { t = md.w * exp(-kap * march(p, md.xyz, boxLo, boxHi)) + (1.0 - md.w) * tamb; }
    tg[j] = t;
  }
  var tsd = 1.0;
  if (t1.w > 0.0 && dot(n, su.toSun.xyz) > 0.0) { tsd = exp(-kap * march(p, su.toSun.xyz, boxLo, boxHi)); }
  let tsun = t1.w * (su.prm.z + (1.0 - su.prm.z) * tsd) + (1.0 - t1.w) * teff(tg[0]);
  textureStore(outT, q, 0, vec4f(tsun, teff(tg[1]), teff(tg[2]), teff(tg[3])));
  textureStore(outT, q, 1, vec4f(teff(tg[4]), 0.0, 0.0, 0.0));
}`;

export const STILL_VERSION = "l3c3-gc-still-1";
export const STILL_LIFT_M = 0.002;

// QB step 7 (lossy, off by default: setHalf(1)): the still pass at half resolution. cs_still's text computes the values at every
// second pixel of the region in x and y (the pixel 2i, the last one clamped) into a half-size target; qb_still_up then fills every
// pixel of the region from them bilinearly (pixels outside the probe box stay exactly 1, as cs_still writes them). Off: cs_still alone.
const WGSL_STILL_H = WGSL_STILL
  .replace("  if (gid.x >= su.reg.x || gid.y >= su.reg.y) { return; }\n  let q = vec2i(gid.xy);",
    "  if (gid.x >= (su.reg.x + 1u) / 2u || gid.y >= (su.reg.y + 1u) / 2u) { return; }\n  let q = vec2i(min(2u * gid.xy, su.reg.xy - vec2u(1u)));\n  let qo = vec2i(gid.xy);")
  .replaceAll("textureStore(outT, q,", "textureStore(outT, qo,");
if (WGSL_STILL_H === WGSL_STILL || !WGSL_STILL_H.includes("qo")) throw new Error("QB: the half still pass's text was not made");
const WGSL_STILL_UP = /* wgsl */ `
struct SU {
  oD: vec4f,
  dD: vec4u,
  prm: vec4f,
  toSun: vec4f,
  reg: vec4u,
}
@group(0) @binding(0) var<uniform> su: SU;
@group(0) @binding(3) var tabs: texture_2d_array<f32>;
@group(0) @binding(4) var outT: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(5) var halfT: texture_2d_array<f32>;
@compute @workgroup_size(8, 8) fn cs_up(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= su.reg.x || gid.y >= su.reg.y) { return; }
  let q = vec2i(gid.xy);
  let code = u32(textureLoad(tabs, q, 0, 0).w);
  if ((code & 1u) == 0u) {
    textureStore(outT, q, 0, vec4f(1.0));
    textureStore(outT, q, 1, vec4f(1.0, 0.0, 0.0, 0.0));
    return;
  }
  let hd = vec2i(textureDimensions(halfT).xy);
  let fx = f32(q.x) * 0.5; let fy = f32(q.y) * 0.5;
  let x0 = i32(floor(fx)); let y0 = i32(floor(fy));
  let tx = fx - f32(x0); let ty = fy - f32(y0);
  let x1 = min(x0 + 1, hd.x - 1); let y1 = min(y0 + 1, hd.y - 1);
  for (var l = 0; l < 2; l++) {
    let a = mix(textureLoad(halfT, vec2i(x0, y0), l, 0), textureLoad(halfT, vec2i(x1, y0), l, 0), tx);
    let b = mix(textureLoad(halfT, vec2i(x0, y1), l, 0), textureLoad(halfT, vec2i(x1, y1), l, 0), tx);
    textureStore(outT, q, l, mix(a, b, ty));
  }
}`;

// dTex: GB's density texture (LM.textures.dTex); dD, h: its dims and spacing (LM.dD, 0.004); origin: GA's probe origin;
// tabs: 2d-array rgba32float texture of 7 layers over the region (gc_prep.py's tab0..tab6); params: GB's frozen numbers
// outRest / outNow: GPUTextureView of a 2-layer rgba32float 2d-array (storage) for the rest and the live values
export async function createStillShadow(device, { dTex, shadowBox, dD, h, origin, toSun, tabs, regionW, regionH, params, outRest, outNow, steps = 48, grow = 1 / 16, errors = [] }) {
  device.pushErrorScope("validation");
  const vwCap = (t) => { if (!params.cap) return t; const a = "tau += textureSampleLevel(dtex, smp, (g + 0.5) / dm, 0.0).x * ds;"; if (t.split(a).length !== 2) throw new Error("VW: the still pass's text was not changed"); return t.replace(a, "tau += min(textureSampleLevel(dtex, smp, (g + 0.5) / dm, 0.0).x, bitcast<f32>(su.reg.z)) * ds;"); };   // VW: hair packed in a thin wisp counts no more than this
  const module = device.createShaderModule({ code: vwCap(WGSL_STILL), label: "gc_still" });
  const ci = await module.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: "gc_still", message: m.message, line: m.lineNum });
  const pipe = await device.createComputePipelineAsync({ label: "gc_still", layout: "auto", compute: { module, entryPoint: "cs_still" } });   // VK: async (VK1)
  // QB step 7: the half pass and the fill
  const moduleH = device.createShaderModule({ code: vwCap(WGSL_STILL_H), label: "gc_still_h" });
  const moduleU = device.createShaderModule({ code: WGSL_STILL_UP, label: "qb_still_up" });
  for (const [mm, nm] of [[moduleH, "gc_still_h"], [moduleU, "qb_still_up"]]) { const cj = await mm.getCompilationInfo(); for (const m of cj.messages) if (m.type === "error") errors.push({ source: "compilation", pass: nm, message: m.message, line: m.lineNum }); }
  const pipeH = await device.createComputePipelineAsync({ label: "gc_still", layout: "auto", compute: { module: moduleH, entryPoint: "cs_still" } });   // VK: async (VK1)
  const pipeU = await device.createComputePipelineAsync({ label: "qb_still_up", layout: "auto", compute: { module: moduleU, entryPoint: "cs_up" } });   // VK: async (VK1)
  const HW = Math.ceil(regionW / 2), HH = Math.ceil(regionH / 2);
  const halfTex = device.createTexture({ size: [HW, HH, 2], format: "rgba32float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING, label: "qb-still-half" });
  let half = 0;
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope:validation", pass: "gc_still_create", message: String(e.message) });
  const ub = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "gc-still-u" });
  const ab = new ArrayBuffer(80);
  const f = new Float32Array(ab), u = new Uint32Array(ab);
  f.set([origin[0], origin[1], origin[2], h], 0);
  u.set([dD[0], dD[1], dD[2], steps], 4);
  f.set([params.kappa, params.m, params.msun ?? params.m, grow], 8);
  f.set([toSun[0], toSun[1], toSun[2], STILL_LIFT_M], 12);
  u.set([regionW, regionH, 0, 0], 16); if (params.cap) f[18] = params.cap;   // VW
  device.queue.writeBuffer(ub, 0, ab);
  const smp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge" });
  const mkBG = (out) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: dTex.createView() }, { binding: 2, resource: smp },
    { binding: 3, resource: tabs.createView({ dimension: "2d-array" }) }, { binding: 4, resource: out }, { binding: 5, resource: { buffer: shadowBox } }] });
  const BG = { rest: mkBG(outRest), now: mkBG(outNow) };
  const BGH = device.createBindGroup({ layout: pipeH.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: dTex.createView() }, { binding: 2, resource: smp },
    { binding: 3, resource: tabs.createView({ dimension: "2d-array" }) }, { binding: 4, resource: halfTex.createView({ dimension: "2d-array" }) }, { binding: 5, resource: { buffer: shadowBox } }] });   // QB
  const mkBGU = (out) => device.createBindGroup({ layout: pipeU.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: ub } }, { binding: 3, resource: tabs.createView({ dimension: "2d-array" }) }, { binding: 4, resource: out },
    { binding: 5, resource: halfTex.createView({ dimension: "2d-array" }) }] });   // QB
  const BGU = { rest: mkBGU(outRest), now: mkBGU(outNow) };
  return {
    // which: "rest" (into outRest) or "now" (into outNow); dTex must hold the density of the positions meant
    encode(enc, which) {
      if (half) {   // QB step 7
        let cp = enc.beginComputePass({ label: "gc_still" });
        cp.setPipeline(pipeH); cp.setBindGroup(0, BGH); cp.dispatchWorkgroups(Math.ceil(HW / 8), Math.ceil(HH / 8)); cp.end();
        cp = enc.beginComputePass({ label: "qb_still_up" });
        cp.setPipeline(pipeU); cp.setBindGroup(0, BGU[which]); cp.dispatchWorkgroups(Math.ceil(regionW / 8), Math.ceil(regionH / 8)); cp.end();
        return;
      }
      const cp = enc.beginComputePass({ label: "gc_still" });
      cp.setPipeline(pipe); cp.setBindGroup(0, BG[which]); cp.dispatchWorkgroups(Math.ceil(regionW / 8), Math.ceil(regionH / 8)); cp.end();
    },
    setHalf(on) { half = Number(on) ? 1 : 0; },   // QB step 7
    get half() { return half; },
    halfBytes: HW * HH * 2 * 16,
    labels: ["gc_still"],
  };
}
