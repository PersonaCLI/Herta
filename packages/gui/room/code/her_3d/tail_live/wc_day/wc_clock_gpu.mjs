// JOB L4a, unit WC: A COPY of wb_clock/wb_clock_gpu.mjs (sha256 13d5c37c..., wc_day/copies.json). Changed, marked "WC": the time is
// given per frame by createClock's timeAt(f) -> { Th, Tp } (sixtieths of a second): the hands from Th, the pendulum from Tp
// (positionsAt(Th, C, step, Tp)). Without timeAt, Th = Tp = T0 + f: WB's clock exactly. Nothing else changed.
// (WB's header follows.)
// JOB L4a, unit WB (own): the clock on the page (TIME_OF_DAY_PLAN.md WB). The clock's crop (wb_clock/clock.json "crop") is composed
// per group and linear, before the weights and the view table:
//   lin = sum_g (F_g + K_g) c_g,  K = D_pendulum (1 - c_hour)(1 - c_minute) + D_hour (1 - c_minute) + D_minute
// F_g = FULL's groups (the page's own still textures), D = a position's baked difference against the empty crop (wb_clock/bake/),
// c = the part's coverage. A pixel no part's kept zone holds is F alone, composed with the same arithmetic as the page's fs_compose
// outside its region (still = sum F_g c_g, lin = still): the page's own value. Then the view table and code8, as fs_compose does.
// The time: T (sixtieths of a second) = the clock's time at frame 0 (--param clock=HH:MM:SS, plus --param clockf frames) + the frame
// number. Minute hand i = floor((t mod 3600) / 60), hour hand j = floor((t mod 43200) / (60 step)), t = floor(T / 60) s; the pendulum
// theta = A sin(2 pi (T / 60) / 1.2 s), the nearest of its 15 positions. The hands step once a minute; the pendulum swings whether
// the page is awake or asleep.
// Data: bake/index.json ({tags: {tag: [offset, count]}, ...}), bake/idx.u32 (crop pixel index y * w + x per entry), bake/val.f32 (16 a
// entry: D for sun, sky, lamp, screen, ceiling x rgb, then the coverage).
// v3 (WB rework 1, after WB5 failed on the 780M with v1's whole-crop pass; v1 and v2 are kept in wb_clock/work/v1/): a surface (the
// shown texture when it can be a storage texture, QB's held pictures; else clk8, copied to the shown texture's crop afterwards, out8)
// is composed whole once, the first time it is used (and again when the weights change). The scratch (crop-sized, one slot per part
// and pixel) holds each part's entries stamped with its position's id; a part's entries are written again (cs_scatter) only when
// its position changes. On a surface, only the parts whose position changed since the surface's last frame are touched: cs_restore
// composes the pixels of their last positions, cs_list those of their current positions, each pixel from the scratch with every
// part at its current position (a pixel no current position holds is F alone). A frame where no part moved does no pass. Every
// pixel ends with the value v1's whole-crop composition gives it (the same function of the current positions and the weights).
import { WGSL_VIEW_TRANSFORM, GROUPS } from "/live/gpu/frame_pass.mjs";

export const CLOCK_VERSION = "wb-clock-3";

const CU = "struct CU { c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, vt: vec4f, crop: vec4i, sc: vec4u, off: vec4u, cnt: vec4u, roff: vec4u, rcnt: vec4u, soff: vec4u, scnt: vec4u, sid: vec4u, }";

const WGSL_SCATTER = /* wgsl */ `
${CU}
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> eidx: array<u32>;
@group(0) @binding(2) var<storage, read> eval_: array<f32>;
@group(0) @binding(3) var<storage, read_write> sst: array<u32>;
@group(0) @binding(4) var<storage, read_write> sval: array<f32>;
@compute @workgroup_size(64) fn cs_scatter(@builtin(global_invocation_id) gid: vec3u) {
  var i = gid.x;
  var k = 0u;
  if (i >= cu.scnt.x) { i = i - cu.scnt.x; k = 1u; if (i >= cu.scnt.y) { i = i - cu.scnt.y; k = 2u; if (i >= cu.scnt.z) { return; } } }
  let e = cu.soff[k] + i;
  let s = eidx[e] * 3u + k;
  sst[s] = cu.sid[k];
  for (var j = 0u; j < 16u; j++) { sval[s * 16u + j] = eval_[e * 16u + j]; }
}
`;

const WGSL_COMPOSE = /* wgsl */ `
${CU}
struct OU { o: vec4i, }
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> eidx: array<u32>;
@group(0) @binding(3) var<storage, read> sst: array<u32>;
@group(0) @binding(4) var<storage, read> sval: array<f32>;
@group(0) @binding(5) var lut: texture_3d<f32>;
@group(0) @binding(6) var f_sun: texture_2d<f32>;
@group(0) @binding(7) var f_sky: texture_2d<f32>;
@group(0) @binding(8) var f_lamp: texture_2d<f32>;
@group(0) @binding(9) var f_screen: texture_2d<f32>;
@group(0) @binding(10) var f_ceiling: texture_2d<f32>;
@group(0) @binding(11) var outT: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(12) var<uniform> ou: OU;
${WGSL_VIEW_TRANSFORM}
fn dk(s: u32, g: u32) -> vec3f { return vec3f(sval[s * 16u + 3u * g], sval[s * 16u + 3u * g + 1u], sval[s * 16u + 3u * g + 2u]); }
fn stillAt(q: vec2i) -> vec3f {
  return textureLoad(f_sun, q, 0).xyz * cu.c0.xyz + textureLoad(f_sky, q, 0).xyz * cu.c1.xyz + textureLoad(f_lamp, q, 0).xyz * cu.c2.xyz
       + textureLoad(f_screen, q, 0).xyz * cu.c3.xyz + textureLoad(f_ceiling, q, 0).xyz * cu.c4.xyz;
}
fn linAt(px: u32, q: vec2i) -> vec3f {
  let sP = px * 3u; let sH = sP + 1u; let sM = sP + 2u;
  let onP = sst[sP] == cu.sc.x; let onH = sst[sH] == cu.sc.y; let onM = sst[sM] == cu.sc.z;
  if (!(onP || onH || onM)) { return stillAt(q); }
  let cH = select(0.0, sval[sH * 16u + 15u], onH);
  let cM = select(0.0, sval[sM * 16u + 15u], onM);
  let wP = (1.0 - cH) * (1.0 - cM);
  let wH = 1.0 - cM;
  var K: array<vec3f, 5>;
  for (var g = 0u; g < 5u; g++) {
    var kg = vec3f(0.0);
    if (onP) { kg = kg + dk(sP, g) * wP; }
    if (onH) { kg = kg + dk(sH, g) * wH; }
    if (onM) { kg = kg + dk(sM, g); }
    K[g] = kg;
  }
  return (textureLoad(f_sun, q, 0).xyz + K[0]) * cu.c0.xyz + (textureLoad(f_sky, q, 0).xyz + K[1]) * cu.c1.xyz + (textureLoad(f_lamp, q, 0).xyz + K[2]) * cu.c2.xyz
       + (textureLoad(f_screen, q, 0).xyz + K[3]) * cu.c3.xyz + (textureLoad(f_ceiling, q, 0).xyz + K[4]) * cu.c4.xyz;
}
fn put(px: u32, lin: vec3f) {
  let w = u32(cu.crop.z);
  let r = vec2i(i32(px % w), i32(px / w));
  textureStore(outT, r + ou.o.xy, vec4f(code8(view_transform(lin, cu.vt)), 1.0));
}
fn listPx(i0: u32, off: vec4u, cnt: vec4u) -> i32 {
  var i = i0;
  var k = 0u;
  if (i >= cnt.x) { i = i - cnt.x; k = 1u; if (i >= cnt.y) { i = i - cnt.y; k = 2u; if (i >= cnt.z) { return -1; } } }
  return i32(eidx[off[k] + i]);
}
@compute @workgroup_size(16, 16) fn cs_full(@builtin(global_invocation_id) gid: vec3u) {
  let w = u32(cu.crop.z); let h = u32(cu.crop.w);
  if (gid.x >= w || gid.y >= h) { return; }
  let px = gid.y * w + gid.x;
  put(px, linAt(px, cu.crop.xy + vec2i(gid.xy)));
}
@compute @workgroup_size(64) fn cs_restore(@builtin(global_invocation_id) gid: vec3u) {
  let p = listPx(gid.x, cu.roff, cu.rcnt);
  if (p < 0) { return; }
  let px = u32(p); let w = u32(cu.crop.z);
  put(px, linAt(px, cu.crop.xy + vec2i(i32(px % w), i32(px / w))));
}
@compute @workgroup_size(64) fn cs_list(@builtin(global_invocation_id) gid: vec3u) {
  let p = listPx(gid.x, cu.off, cu.cnt);
  if (p < 0) { return; }
  let px = u32(p); let w = u32(cu.crop.z);
  put(px, linAt(px, cu.crop.xy + vec2i(i32(px % w), i32(px / w))));
}
`;
const INDEXED_COMPOSE = /* wgsl */ `
${CU}
struct OU { o: vec4i, }
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> eidx: array<u32>;
@group(0) @binding(3) var<storage, read> sst: array<u32>;
@group(0) @binding(4) var<storage, read> sval: array<f32>;
@group(0) @binding(5) var lut: texture_3d<f32>;
@group(0) @binding(6) var<storage,read> viewLUT:array<u32>;
fn indexedLight(g:u32, q:vec2i)->vec3f {
  let i=u32(q.y)*2048u+u32(q.x);
  let base=g*(196608u+1179648u);
  let word=viewLUT[base+196608u+i/2u];
  let start=base+3u*((word>>(16u*(i&1u)))&65535u);
  return bitcast<vec3f>(vec3u(viewLUT[start],viewLUT[start+1u],viewLUT[start+2u]));
}
@group(0) @binding(11) var outT: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(12) var<uniform> ou: OU;
${WGSL_VIEW_TRANSFORM}
fn dk(s: u32, g: u32) -> vec3f { return vec3f(sval[s * 16u + 3u * g], sval[s * 16u + 3u * g + 1u], sval[s * 16u + 3u * g + 2u]); }
fn stillAt(q: vec2i) -> vec3f {
  return indexedLight(0u, q) * cu.c0.xyz + indexedLight(1u, q) * cu.c1.xyz + indexedLight(2u, q) * cu.c2.xyz
       + indexedLight(3u, q) * cu.c3.xyz + indexedLight(4u, q) * cu.c4.xyz;
}
fn linAt(px: u32, q: vec2i) -> vec3f {
  let sP = px * 3u; let sH = sP + 1u; let sM = sP + 2u;
  let onP = sst[sP] == cu.sc.x; let onH = sst[sH] == cu.sc.y; let onM = sst[sM] == cu.sc.z;
  if (!(onP || onH || onM)) { return stillAt(q); }
  let cH = select(0.0, sval[sH * 16u + 15u], onH);
  let cM = select(0.0, sval[sM * 16u + 15u], onM);
  let wP = (1.0 - cH) * (1.0 - cM);
  let wH = 1.0 - cM;
  var K: array<vec3f, 5>;
  for (var g = 0u; g < 5u; g++) {
    var kg = vec3f(0.0);
    if (onP) { kg = kg + dk(sP, g) * wP; }
    if (onH) { kg = kg + dk(sH, g) * wH; }
    if (onM) { kg = kg + dk(sM, g); }
    K[g] = kg;
  }
  return (indexedLight(0u, q) + K[0]) * cu.c0.xyz + (indexedLight(1u, q) + K[1]) * cu.c1.xyz + (indexedLight(2u, q) + K[2]) * cu.c2.xyz
       + (indexedLight(3u, q) + K[3]) * cu.c3.xyz + (indexedLight(4u, q) + K[4]) * cu.c4.xyz;
}
fn put(px: u32, lin: vec3f) {
  let w = u32(cu.crop.z);
  let r = vec2i(i32(px % w), i32(px / w));
  textureStore(outT, r + ou.o.xy, vec4f(code8(view_transform(lin, cu.vt)), 1.0));
}
fn listPx(i0: u32, off: vec4u, cnt: vec4u) -> i32 {
  var i = i0;
  var k = 0u;
  if (i >= cnt.x) { i = i - cnt.x; k = 1u; if (i >= cnt.y) { i = i - cnt.y; k = 2u; if (i >= cnt.z) { return -1; } } }
  return i32(eidx[off[k] + i]);
}
@compute @workgroup_size(16, 16) fn cs_full(@builtin(global_invocation_id) gid: vec3u) {
  let w = u32(cu.crop.z); let h = u32(cu.crop.w);
  if (gid.x >= w || gid.y >= h) { return; }
  let px = gid.y * w + gid.x;
  put(px, linAt(px, cu.crop.xy + vec2i(gid.xy)));
}
@compute @workgroup_size(64) fn cs_restore(@builtin(global_invocation_id) gid: vec3u) {
  let p = listPx(gid.x, cu.roff, cu.rcnt);
  if (p < 0) { return; }
  let px = u32(p); let w = u32(cu.crop.z);
  put(px, linAt(px, cu.crop.xy + vec2i(i32(px % w), i32(px / w))));
}
@compute @workgroup_size(64) fn cs_list(@builtin(global_invocation_id) gid: vec3u) {
  let p = listPx(gid.x, cu.off, cu.cnt);
  if (p < 0) { return; }
  let px = u32(p); let w = u32(cu.crop.z);
  put(px, linAt(px, cu.crop.xy + vec2i(i32(px % w), i32(px / w))));
}
`;

export function parseClock(s) {
  if (s === undefined || s === null || String(s) === "0" || String(s) === "") return null;
  const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(s));
  if (!m) throw new Error("WB: --param clock=HH:MM:SS (or 0)");
  const h = Number(m[1]), mi = Number(m[2]), se = Number(m[3]);
  if (h > 23 || mi > 59 || se > 59) throw new Error("WB: clock out of range");
  return (h * 3600 + mi * 60 + se) * 60;
}

// the positions shown at T (sixtieths of a second since midnight): { m, h, p } indices and the tags
export function positionsAt(T, C, hourStepMin, Tp = T) {   // WC: Tp, the pendulum's time (default T: WB's)
  const t = Math.floor(T / 60);
  const m = Math.floor((t % 3600) / 60);
  const h = Math.floor((t % 43200) / (60 * hourStepMin));
  const P = C.moving_parts.pendulum;
  const th = P.amplitude_deg * Math.sin((2 * Math.PI * ((Tp % 72) / 60)) / 1.2);   // WC: Tp (was T)   // 72 sixtieths = 1.2 s: the phase taken in whole frames (exact)
  let best = 0;
  for (let k = 1; k < P.angles_deg.length; k++) if (Math.abs(P.angles_deg[k] - th) < Math.abs(P.angles_deg[best] - th)) best = k;
  return { m, h, p: best, theta: th, tags: { m: `m${String(m).padStart(2, "0")}`, h: `h${String(h).padStart(3, "0")}`, p: `p${String(best).padStart(2, "0")}` } };
}

export async function createClock(device, { lut, lo, hi, full, W, H, C, index, idx, val, T0, timeAt = null, errors = [] }) {   // WC: timeAt
  const tAt = timeAt || ((f) => ({ Th: T0 + f, Tp: T0 + f }));   // WC
  const posAt = (f, step) => { const q = tAt(f); return positionsAt(q.Th, C, step, q.Tp); };   // WC
  const [x0, y0, x1, y1] = C.crop, cw = x1 - x0, ch = y1 - y0, npx = cw * ch;
  const hourStepMin = index.hour_step_min;
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
  const mkB = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const eidx = mkB(idx, "wb-eidx");
  const evalB = val.clockBuffer ?? mkB(val, "wb-eval");
  const sst = device.createBuffer({ size: npx * 3 * 4, usage: SB, label: "wb-sst" });        // zeros at creation; stamps start at 1
  const sval = device.createBuffer({ size: npx * 3 * 16 * 4, usage: SB, label: "wb-sval" });
  const cuBuf = device.createBuffer({ size: 240, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "wb-cu" });
  device.pushErrorScope("validation");
  const mS = device.createShaderModule({ code: WGSL_SCATTER, label: "wb_scatter" });
  const mC = device.createShaderModule({ code: full.indexed ? INDEXED_COMPOSE : WGSL_COMPOSE, label: "wb_compose" });
  const pSP = device.createComputePipelineAsync({ label: "wb_scatter", layout: "auto", compute: { module: mS, entryPoint: "cs_scatter" } });   // VK: async (VK1)   // VR: asked here, awaited with the three below (step 3)
  const C_ = GPUShaderStage.COMPUTE, UF = "unfilterable-float";
  const bgl = device.createBindGroupLayout({ label: "wb-compose-bgl", entries: [
    { binding: 0, visibility: C_, buffer: { type: "uniform" } }, { binding: 1, visibility: C_, buffer: { type: "read-only-storage" } },
    { binding: 3, visibility: C_, buffer: { type: "read-only-storage" } }, { binding: 4, visibility: C_, buffer: { type: "read-only-storage" } },
    { binding: 5, visibility: C_, texture: { sampleType: UF, viewDimension: "3d" } },
    ...(full.indexed ? [{binding:6,visibility:C_,buffer:{type:"read-only-storage"}}] : [6, 7, 8, 9, 10].map((binding) => ({ binding, visibility: C_, texture: { sampleType: UF, viewDimension: "2d" } }))),
    { binding: 11, visibility: C_, storageTexture: { access: "write-only", format: "rgba8unorm", viewDimension: "2d" } },
    { binding: 12, visibility: C_, buffer: { type: "uniform" } }] });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl], label: "wb-compose-layout" });
  const [pS, pFull, pRest, pList] = await Promise.all([pSP,   // VR: the four asked in the same order, awaited together (step 3)
    device.createComputePipelineAsync({ label: "wb_full", layout, compute: { module: mC, entryPoint: "cs_full" } }),   // VK: async (VK1)   // VR
    device.createComputePipelineAsync({ label: "wb_restore", layout, compute: { module: mC, entryPoint: "cs_restore" } }),   // VK: async (VK1)   // VR
    device.createComputePipelineAsync({ label: "wb_list", layout, compute: { module: mC, entryPoint: "cs_list" } })]);   // VK: async (VK1)   // VR
  const bgS = device.createBindGroup({ layout: pS.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: cuBuf } }, { binding: 1, resource: { buffer: eidx } }, { binding: 2, resource: { buffer: evalB } }, { binding: 3, resource: { buffer: sst } }, { binding: 4, resource: { buffer: sval } }] });
  const clk8 = device.createTexture({ size: [cw, ch], format: "rgba8unorm", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC, label: "wb-clk8" });
  const lutView = lut.tex.createView({ dimension: "3d" });
  const surf = new Map();   // the surface written (a direct target or clk8) -> { bg, direct, last: { p, h, m } tags or null }
  const surfaceFor = (tex) => {
    const direct = (tex.usage & GPUTextureUsage.STORAGE_BINDING) !== 0;
    const s = direct ? tex : clk8;
    if (surf.has(s)) return surf.get(s);
    const ou = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "wb-ou" });
    device.queue.writeBuffer(ou, 0, new Int32Array(direct ? [x0, y0, 0, 0] : [0, 0, 0, 0]));
    const bg = device.createBindGroup({ layout: bgl, entries: [{ binding: 0, resource: { buffer: cuBuf } }, { binding: 1, resource: { buffer: eidx } }, { binding: 3, resource: { buffer: sst } }, { binding: 4, resource: { buffer: sval } }, { binding: 5, resource: lutView },
      ...(full.indexed ? [{binding:6,resource:{buffer:full.indexed}}] : GROUPS.map((g, i) => ({ binding: 6 + i, resource: full[g].createView() }))), { binding: 11, resource: s.createView() }, { binding: 12, resource: { buffer: ou } }] });
    const r = { bg, direct, last: null };
    surf.set(s, r);
    return r;
  };
  const e = await device.popErrorScope();
  if (e) { errors.push("WB clock: " + e.message); throw new Error("WB clock pipelines: " + e.message); }
  const tags = index.tags;
  for (const k of ["m00", "h000", "p00"]) if (!tags[k]) throw new Error("WB: bake index lacks " + k);
  const ID = Object.fromEntries(Object.keys(tags).map((t, i) => [t, i + 1]));   // a position's id in the scratch (0: never written)
  const scr = { p: null, h: null, m: null };   // the positions the scratch holds
  const st = { frames: 0, direct: 0, copied: 0, full: 0, restoredParts: 0, scattered: 0, idle: 0, last: null };
  const PARTS = ["p", "h", "m"];
  return {
    T: { clk8 }, version: CLOCK_VERSION, crop: C.crop, T0, hourStepMin,
    bytes: idx.byteLength + val.byteLength + npx * 3 * 17 * 4 + cw * ch * 4,
    st,
    at(f) { return posAt(f, hourStepMin); },   // WC (was positionsAt(T0 + f, ...))
    // frame f's clock into `target` (the texture shown), in this frame's encoder (after everything that writes target)
    encode(enc, f, c15, target) {
      const ps = posAt(f, hourStepMin);   // WC (was positionsAt(T0 + f, ...))
      const cur = { p: ps.tags.p, h: ps.tags.h, m: ps.tags.m };
      const s = surfaceFor(target);
      const wkey = Array.from(c15, (x) => Math.fround(x)).join(",");
      if (s.wkey !== wkey) { s.last = null; s.wkey = wkey; }   // the weights changed: every crop pixel's F term changes, so the whole surface again
      // the scratch: a part's entries written again only when its position differs from the one the scratch holds
      const soff = [0, 0, 0], scnt = [0, 0, 0], sid = [0, 0, 0];
      PARTS.forEach((k, i) => { if (scr[k] !== cur[k]) { [soff[i], scnt[i]] = tags[cur[k]]; sid[i] = ID[cur[k]]; scr[k] = cur[k]; st.scattered++; } });
      // the surface: whole the first time (or after a weight change); else the changed parts' last pixels and current pixels, each
      // composed from the scratch (every part at its current position); nothing when no part changed
      const roff = [0, 0, 0], rcnt = [0, 0, 0], off = [0, 0, 0], cnt = [0, 0, 0];
      if (s.last) PARTS.forEach((k, i) => { if (s.last[k] !== cur[k]) { [roff[i], rcnt[i]] = tags[s.last[k]]; [off[i], cnt[i]] = tags[cur[k]]; st.restoredParts++; } });
      const u = new ArrayBuffer(240), fv = new Float32Array(u), iv = new Int32Array(u), uv = new Uint32Array(u);
      for (let g = 0; g < 5; g++) { fv[4 * g] = c15[3 * g]; fv[4 * g + 1] = c15[3 * g + 1]; fv[4 * g + 2] = c15[3 * g + 2]; }
      fv[20] = lo; fv[21] = hi; fv[22] = lut.N; fv[23] = 0;
      iv[24] = x0; iv[25] = y0; iv[26] = cw; iv[27] = ch;
      uv[28] = ID[cur.p]; uv[29] = ID[cur.h]; uv[30] = ID[cur.m];
      for (let i = 0; i < 3; i++) { uv[32 + i] = off[i]; uv[36 + i] = cnt[i]; uv[40 + i] = roff[i]; uv[44 + i] = rcnt[i]; uv[48 + i] = soff[i]; uv[52 + i] = scnt[i]; uv[56 + i] = sid[i]; }
      const nS = scnt[0] + scnt[1] + scnt[2], nL = cnt[0] + cnt[1] + cnt[2], nR = rcnt[0] + rcnt[1] + rcnt[2];
      if (nS || nL || nR || !s.last) {
        device.queue.writeBuffer(cuBuf, 0, u);
        if (nS) { const cs = enc.beginComputePass({ label: "wb_scatter" }); cs.setPipeline(pS); cs.setBindGroup(0, bgS); cs.dispatchWorkgroups(Math.ceil(nS / 64)); cs.end(); }
        const cp = enc.beginComputePass({ label: "wb_clock" });
        cp.setBindGroup(0, s.bg);
        if (!s.last) { cp.setPipeline(pFull); cp.dispatchWorkgroups(Math.ceil(cw / 16), Math.ceil(ch / 16)); st.full++; }
        else {
          if (nR) { cp.setPipeline(pRest); cp.dispatchWorkgroups(Math.ceil(nR / 64)); }
          if (nL) { cp.setPipeline(pList); cp.dispatchWorkgroups(Math.ceil(nL / 64)); }
        }
        cp.end();
      } else st.idle++;
      s.last = cur;
      if (!s.direct) { enc.copyTextureToTexture({ texture: clk8 }, { texture: target, origin: { x: x0, y: y0, z: 0 } }, [cw, ch, 1]); st.copied++; } else st.direct++;
      st.frames++; st.last = { f, m: ps.m, h: ps.h, p: ps.p };
      return ps;
    },
  };
}
