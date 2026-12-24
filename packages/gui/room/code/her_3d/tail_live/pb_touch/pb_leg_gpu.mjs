// JOB L7a, unit PB: A COPY of zc_page/zc_leg_gpu.mjs (sha256 in pb_touch/copies.json). This line is the only change: the STILL state draws the leg through its live path (encodeLive) as an awake frame does, so the module needed nothing new.
// JOB L6b-3, unit ZC: A COPY of xh_leg/xh_leg_gpu.mjs (sha256 in zc_page/copies.json). Changed, marked "ZC" (LEGWEAR_PLAN.md ZC step 3):
//   THE BOX LAYER: makeBox() (called by the page at the first pointer down, never at start-up) gives the pull's GPU side: the box's
//             group buffer's base (pullBase: F_g read back from the page's own still.full textures over the region, plus the pose's
//             stored difference where the pose holds an entry, summed in float32), Lh for a rest-kind leg (a copy of the page's lin
//             over the box), the pull's shown texture, and encodeBox: one point per box pixel the module's mask holds, the leg's own
//             formula with X' = sum_g c_g (buffer_g - F_g) in the place of X (held: code8(view(Lh + X')); live: code8(view(lin + k X'))
//             with the leg's k). encodeHeld takes the pose's tag from the caller (the leg holds its pose while the fabric is held).
//   Nothing else changed.
// JOB L5b, unit XC (own): the leg's swing on the page (LEG_PLAN.md XC; the rulings 20 to 22). The bake is XF's (tail_live/xf_bake/bake:
// index.json, idx.u32 = (y - B.y0) * B.w + (x - B.x0), poses.u16 = 5 RGB indices an entry: D sun rgb, sky, lamp, screen, ceiling; per pose,
// linear, against its batch's rest). wb_clock/wb_clock_gpu.mjs is the pattern: only the pixels a pose holds are touched, and a frame whose
// pose is rest runs no pass at all.
//
// THE COMPOSITION. The page's compose (strands_wa.mjs fs_compose) gives, per pixel, the linear value lin (R.T.lin .xyz, before the view
// table) and the hair's coverage there (R.T.lin .w = 1 - T). The leg's stored difference enters as one more term of the still scene, per
// group and linear, before the weights and the view table:
//     lin' = lin + k X,   X = sum_g c_g D_g   (c = the weights in force, D = the pose's entry at the pixel)
//     k = 1 outside the page's region (no hair there; the compose's lin is sum_g c_g F_g)
//     k = T (1 - a) + w (1 - (1 - cov_rest)(1 - a)) inside it
// where T is the live hair's transmittance (1 - R.T.lin .w), a the live ribbons' coverage at the pixel (ribM layer 0 .w), cov_rest the hair's
// coverage at rest (the page's stored layer 0 .y) and w the page's own weight of its stored difference at the pixel (the compose's wgt, made
// here by the compose's own rule from accU, the coverage and layer 0). So: under the live tail and the ribbons (T (1 - a): the still scene
// is multiplied by them in the compose), taking the tail's shadow as the still scene does (lin already holds it), and at rest (T = 1 - cov_rest,
// w = 1 where the hair covers at rest) k = 1: the page's rest frame plus X, i.e. the accepted frame plus the stored difference (ruling 21).
// Then code8(view(lin')), as the compose writes its picture.
//
// TWO WAYS A FRAME IS SHOWN (wc_test.mjs's display):
//   live: the frame shown is the page's own drawing (out8). encodeLive draws the pose's entries as one-pixel points into out8 (a render
//         pass, loadOp load): each point's fragment computes lin' at its pixel and writes the 8-bit value. Every other pixel of out8 is the
//         compose's, untouched. A frame whose pose is rest draws nothing.
//   held: the frame shown is a held picture (level A in mode sleep shows HOLD0, its frame 0, while the hair is at rest or asleep). The held
//         picture itself is never written: encodeHeld returns legShown, a copy of it whose pose pixels are remade (the plan: an asleep frame
//         is remade inside B only). legShown = the held picture everywhere (copied whole, the clock's crop aside, the first time and after a
//         weight change); on a later frame only the last pose's pixels are copied back from the held picture and the new pose's drawn. The
//         held value at a pose pixel: code8(view(Lh + X)), Lh = the held picture's own linear value: the page's lin at frame 0 (keepHold, B
//         only) when the weights do not change in the run; else the page's kept rest groups (WA's keepGroups, inside the region) or F_g
//         outside it, at the weights in force (WA's wa_rest arithmetic). A frame whose pose is rest shows the held picture itself.
// DATA: only the palette and index are read at start-up. Per frame, the pose's slices of idx.u32 and poses.u16 are read (window.runner.readRange) and
// written into one of two GPU slots (idx u32, the halves as u32 pairs), the slot of the pose before kept for the held restore. The next
// frame's pose is read ahead while this one is drawn. The slots and legShown / linHold are made when the first non-rest pose comes, and
// freed by free() (the page calls it when the swing has ended).
//   --param leg=0 | rest | swing:<frame>:<cycles>    (IN from <frame>, CYCLE <cycles> times, then OUT; rest before and after)
//   --param legpose=<index | tag>                     a still pose on every frame (index into rest + the 130 poses in the swing's order)
import { WGSL_VIEW_TRANSFORM, GROUPS } from "/live/gpu/frame_pass.mjs";

export const LEG_VERSION = "xh-leg-1";
import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
export const LEG_BAKE = VF.live + "/xg_swing/bake";

const LU = "struct LU { c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, vt: vec4f, reg: vec4i, b: vec4i, fl: vec4u, wh: vec4f, }";
const WGSL_COMMON = /* wgsl */ `
${LU}
@group(0) @binding(0) var<uniform> lu: LU;
@group(0) @binding(1) var<storage, read> eidx: array<u32>;
@group(0) @binding(2) var<storage, read> evh: array<u32>;
@group(0) @binding(3) var lut: texture_3d<f32>;
struct VO { @builtin(position) pos: vec4f, @location(0) @interpolate(flat) e: u32, }
@vertex fn vs_pt(@builtin(vertex_index) i: u32) -> VO {
  let p = eidx[i];
  let w = u32(lu.b.z);
  let x = f32(lu.b.x + i32(p % w)) + 0.5;
  let y = f32(lu.b.y + i32(p / w)) + 0.5;
  var o: VO;
  o.pos = vec4f(x / lu.wh.x * 2.0 - 1.0, 1.0 - y / lu.wh.y * 2.0, 0.0, 1.0);
  o.e = i;
  return o;
}

@group(0) @binding(11) var<storage,read> palette:array<f32>;
fn dg(e:u32,g:u32)->vec3f {
  let h=5u*e+g;
  let entry=(evh[h >> 1u] >> ((h&1u)*16u))&65535u;
  let off=3u*(g*65536u+entry);
  return vec3f(palette[off],palette[off+1u],palette[off+2u]);
}
fn xsum(e: u32) -> vec3f {
  return dg(e, 0u) * lu.c0.xyz + dg(e, 1u) * lu.c1.xyz + dg(e, 2u) * lu.c2.xyz + dg(e, 3u) * lu.c3.xyz + dg(e, 4u) * lu.c4.xyz;
}
${WGSL_VIEW_TRANSFORM}
`;
const WGSL_LIVE = (COV_LO) => /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(4) var linT: texture_2d<f32>;
@group(0) @binding(5) var reg: texture_2d_array<f32>;
@group(0) @binding(6) var accU: texture_2d<f32>;
@group(0) @binding(7) var ribM: texture_2d_array<f32>;
fn ramp(c: f32) -> f32 { return clamp((c - ${COV_LO}) / ${COV_LO}, 0.0, 1.0); }
@fragment fn fs_live(v: VO) -> @location(0) vec4f {
  let q = vec2i(v.pos.xy);
  let L = textureLoad(linT, q, 0);
  var k = 1.0;
  let inReg = q.x >= lu.reg.x && q.y >= lu.reg.y && q.x < lu.reg.z && q.y < lu.reg.w;
  if (inReg) {
    let r = q - lu.reg.xy;
    let cov = L.w;
    let T = 1.0 - cov;
    let L0 = textureLoad(reg, r, 0, 0);
    var a = 0.0; var inR = false; var wrx = 1.0;
    if (lu.fl.x == 1u) { let wv = textureLoad(ribM, r, 1, 0); inR = wv.y > 0.5; wrx = wv.x; a = textureLoad(ribM, r, 0, 0).w; }
    var wgt = 0.0;
    if (lu.fl.y == 1u && L0.y > ${COV_LO}) {
      let un = textureLoad(accU, q, 0).x;
      let wu = select(un / L0.x, 1.0, un == L0.x);
      let wc = select(ramp(cov) / ramp(L0.y), 1.0, cov == L0.y);
      wgt = clamp(min(wu, wc), 0.0, 1.0);
      if (inR) { wgt = min(wgt, wrx); }
    } else if (lu.fl.y == 1u && inR) { wgt = wrx; }
    k = T * (1.0 - a) + wgt * (1.0 - (1.0 - L0.y) * (1.0 - a));
  }
  let lin = L.xyz + k * xsum(v.e);
  return vec4f(code8(view_transform(lin, lu.vt)), 1.0);
}`;
const WGSL_HELD = /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(4) var linH: texture_2d<f32>;
@group(0) @binding(5) var kept: texture_2d_array<f32>;
@group(0) @binding(6) var f_sun: texture_2d<f32>;
@group(0) @binding(7) var f_sky: texture_2d<f32>;
@group(0) @binding(8) var f_lamp: texture_2d<f32>;
@group(0) @binding(9) var f_screen: texture_2d<f32>;
@group(0) @binding(10) var f_ceiling: texture_2d<f32>;
@fragment fn fs_held(v: VO) -> @location(0) vec4f {
  let q = vec2i(v.pos.xy);
  var Lh: vec3f;
  if (lu.fl.z == 0u) {
    Lh = textureLoad(linH, q - lu.b.xy, 0).xyz;
  } else {
    let inReg = q.x >= lu.reg.x && q.y >= lu.reg.y && q.x < lu.reg.z && q.y < lu.reg.w;
    if (inReg) {
      let r = q - lu.reg.xy;
      Lh = textureLoad(kept, r, 0, 0).xyz * lu.c0.xyz + textureLoad(kept, r, 1, 0).xyz * lu.c1.xyz + textureLoad(kept, r, 2, 0).xyz * lu.c2.xyz
         + textureLoad(kept, r, 3, 0).xyz * lu.c3.xyz + textureLoad(kept, r, 4, 0).xyz * lu.c4.xyz;
    } else {
      Lh = textureLoad(f_sun, q, 0).xyz * lu.c0.xyz + textureLoad(f_sky, q, 0).xyz * lu.c1.xyz + textureLoad(f_lamp, q, 0).xyz * lu.c2.xyz
         + textureLoad(f_screen, q, 0).xyz * lu.c3.xyz + textureLoad(f_ceiling, q, 0).xyz * lu.c4.xyz;
    }
  }
  return vec4f(code8(view_transform(Lh + xsum(v.e), lu.vt)), 1.0);
}`;
const WGSL_RESTORE = /* wgsl */ `
${LU}
@group(0) @binding(0) var<uniform> lu: LU;
@group(0) @binding(1) var<storage, read> eidx: array<u32>;
@group(0) @binding(2) var hold: texture_2d<f32>;
struct VO { @builtin(position) pos: vec4f, }
@vertex fn vs_pt(@builtin(vertex_index) i: u32) -> VO {
  let p = eidx[i];
  let w = u32(lu.b.z);
  let x = f32(lu.b.x + i32(p % w)) + 0.5;
  let y = f32(lu.b.y + i32(p / w)) + 0.5;
  var o: VO;
  o.pos = vec4f(x / lu.wh.x * 2.0 - 1.0, 1.0 - y / lu.wh.y * 2.0, 0.0, 1.0);
  return o;
}
@fragment fn fs_restore(v: VO) -> @location(0) vec4f { return textureLoad(hold, vec2i(v.pos.xy), 0); }`;
// ZC: the box layer. ZU = LU + zb (the box x0, y0, w, h), zr (the region x0, y0, w), zf (x: Lh from kept/F (1) or the Lh texture (0)),
// lo (the Lh texture's origin in frame px)
const ZU = "struct ZU { c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, vt: vec4f, reg: vec4i, b: vec4i, fl: vec4u, wh: vec4f, zb: vec4i, zr: vec4i, zf: vec4u, lo: vec4i, }";
const WGSL_BOX = (COV_LO) => /* wgsl */ `
${ZU}
@group(0) @binding(0) var<uniform> lu: ZU;
@group(0) @binding(1) var<storage, read> zbuf: array<f32>;
@group(0) @binding(2) var<storage, read> zmask: array<u32>;
@group(0) @binding(3) var lut: texture_3d<f32>;
@group(0) @binding(4) var linT: texture_2d<f32>;
@group(0) @binding(5) var reg: texture_2d_array<f32>;
@group(0) @binding(6) var accU: texture_2d<f32>;
@group(0) @binding(7) var ribM: texture_2d_array<f32>;
@group(0) @binding(8) var linH: texture_2d<f32>;
@group(0) @binding(9) var kept: texture_2d_array<f32>;
@group(0) @binding(10) var f_sun: texture_2d<f32>;
@group(0) @binding(11) var f_sky: texture_2d<f32>;
@group(0) @binding(12) var f_lamp: texture_2d<f32>;
@group(0) @binding(13) var f_screen: texture_2d<f32>;
@group(0) @binding(14) var f_ceiling: texture_2d<f32>;
struct VO { @builtin(position) pos: vec4f, }
@vertex fn vs_box(@builtin(vertex_index) i: u32) -> VO {
  var o: VO;
  if (zmask[i] == 0u) { o.pos = vec4f(4.0, 4.0, 0.0, 1.0); return o; }   // not held by the mask: outside the clip volume, nothing drawn
  let w = u32(lu.zb.z);
  let x = f32(lu.zb.x + i32(i % w)) + 0.5;
  let y = f32(lu.zb.y + i32(i / w)) + 0.5;
  o.pos = vec4f(x / lu.wh.x * 2.0 - 1.0, 1.0 - y / lu.wh.y * 2.0, 0.0, 1.0);
  return o;
}
fn bg3(o: u32) -> vec3f { return vec3f(zbuf[o], zbuf[o + 1u], zbuf[o + 2u]); }
fn xprime(q: vec2i) -> vec3f {
  let o = u32((q.y - lu.zr.y) * lu.zr.z + (q.x - lu.zr.x)) * 15u;
  return (bg3(o) - textureLoad(f_sun, q, 0).xyz) * lu.c0.xyz + (bg3(o + 3u) - textureLoad(f_sky, q, 0).xyz) * lu.c1.xyz
       + (bg3(o + 6u) - textureLoad(f_lamp, q, 0).xyz) * lu.c2.xyz + (bg3(o + 9u) - textureLoad(f_screen, q, 0).xyz) * lu.c3.xyz
       + (bg3(o + 12u) - textureLoad(f_ceiling, q, 0).xyz) * lu.c4.xyz;
}
${WGSL_VIEW_TRANSFORM}
fn ramp(c: f32) -> f32 { return clamp((c - ${COV_LO}) / ${COV_LO}, 0.0, 1.0); }
@fragment fn fs_box_live(v: VO) -> @location(0) vec4f {
  let q = vec2i(v.pos.xy);
  let L = textureLoad(linT, q, 0);
  var k = 1.0;
  let inReg = q.x >= lu.reg.x && q.y >= lu.reg.y && q.x < lu.reg.z && q.y < lu.reg.w;
  if (inReg) {
    let r = q - lu.reg.xy;
    let cov = L.w;
    let T = 1.0 - cov;
    let L0 = textureLoad(reg, r, 0, 0);
    var a = 0.0; var inR = false; var wrx = 1.0;
    if (lu.fl.x == 1u) { let wv = textureLoad(ribM, r, 1, 0); inR = wv.y > 0.5; wrx = wv.x; a = textureLoad(ribM, r, 0, 0).w; }
    var wgt = 0.0;
    if (lu.fl.y == 1u && L0.y > ${COV_LO}) {
      let un = textureLoad(accU, q, 0).x;
      let wu = select(un / L0.x, 1.0, un == L0.x);
      let wc = select(ramp(cov) / ramp(L0.y), 1.0, cov == L0.y);
      wgt = clamp(min(wu, wc), 0.0, 1.0);
      if (inR) { wgt = min(wgt, wrx); }
    } else if (lu.fl.y == 1u && inR) { wgt = wrx; }
    k = T * (1.0 - a) + wgt * (1.0 - (1.0 - L0.y) * (1.0 - a));
  }
  let lin = L.xyz + k * xprime(q);
  return vec4f(code8(view_transform(lin, lu.vt)), 1.0);
}
@fragment fn fs_box_held(v: VO) -> @location(0) vec4f {
  let q = vec2i(v.pos.xy);
  var Lh: vec3f;
  if (lu.zf.x == 0u) {
    Lh = textureLoad(linH, q - lu.lo.xy, 0).xyz;
  } else {
    let inReg = q.x >= lu.reg.x && q.y >= lu.reg.y && q.x < lu.reg.z && q.y < lu.reg.w;
    if (inReg) {
      let r = q - lu.reg.xy;
      Lh = textureLoad(kept, r, 0, 0).xyz * lu.c0.xyz + textureLoad(kept, r, 1, 0).xyz * lu.c1.xyz + textureLoad(kept, r, 2, 0).xyz * lu.c2.xyz
         + textureLoad(kept, r, 3, 0).xyz * lu.c3.xyz + textureLoad(kept, r, 4, 0).xyz * lu.c4.xyz;
    } else {
      Lh = textureLoad(f_sun, q, 0).xyz * lu.c0.xyz + textureLoad(f_sky, q, 0).xyz * lu.c1.xyz + textureLoad(f_lamp, q, 0).xyz * lu.c2.xyz
         + textureLoad(f_screen, q, 0).xyz * lu.c3.xyz + textureLoad(f_ceiling, q, 0).xyz * lu.c4.xyz;
    }
  }
  return vec4f(code8(view_transform(Lh + xprime(q), lu.vt)), 1.0);
}`;
// ZC: a half (IEEE binary16) as a float
// the rows of a swing (tags in play order; "rest" for the rest rows) and the poses by index (0 = rest, then the swing's order)
export function legRows(index) {
  const sr = index.swing_rows;
  const order = ["rest", ...sr.in, ...sr.cycle, ...sr.out].filter((t, i, a) => t !== "rest" || i === 0);
  return { in: sr.in, cycle: sr.cycle, out: sr.out, order };
}
export function parseLeg(prm) {
  const leg = prm.leg === undefined ? "0" : String(prm.leg);
  if (prm.legpose !== undefined) {
    if (leg !== "0" && leg !== "rest") throw new Error("XC: legpose with leg=" + leg);
    return { kind: "pose", pose: String(prm.legpose), text: `legpose=${prm.legpose}` };
  }
  if (leg === "0") return null;
  if (leg === "rest") return { kind: "rest", text: "leg=rest" };
  const m = /^swing:(\d+):(\d+)$/.exec(leg);
  if (!m) throw new Error("XC: --param leg=0|rest|swing:<frame>:<cycles>");
  return { kind: "swing", f0: Number(m[1]), cycles: Number(m[2]), text: leg };
}

export async function createLeg(device, { spec, lut, lo, hi, W, H, full, R, region, ribTex = null, COV_LO, clockCrop = null, errors = [], readJson, readRange }) {
  const ribOn = !!ribTex;
  const index = await readJson(LEG_BAKE + "/index.json");
  const [bx0, by0, bx1, by1] = index.B_xyxy, bw = bx1 - bx0, bh = by1 - by0;
  if (bw !== index.B_w || bh !== index.B_h || index.values_per_entry !== 5 || index.value_dtype !== "rgb-palette-u16") throw new Error("XC: bake index");
  
  const length=5*65536*3*4;
  const data=await readRange(LEG_BAKE+"/palette.f32",0,length);
  if(data.byteLength!==length) throw Error("Leg palette truncated");
  const table=new Float32Array(data.buffer.slice(data.byteOffset,data.byteOffset+length));
  const colors=device.createBuffer({size:length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,label:"Leg response palette"});
  device.queue.writeBuffer(colors,0,table);
  const rows = legRows(index);
  let poseTag = null;
  if (spec.kind === "pose") {
    poseTag = /^\d+$/.test(spec.pose) ? rows.order[Number(spec.pose)] : spec.pose;
    if (!poseTag || (poseTag !== "rest" && !index.tags[poseTag])) throw new Error("XC: no pose " + spec.pose);
  }
  const seq = spec.kind === "swing" ? [...rows.in, ...Array.from({ length: spec.cycles }, () => rows.cycle).flat(), ...rows.out] : [];
  const tagAt = (f) => {
    if (spec.kind === "pose") return poseTag;
    if (spec.kind === "swing") { const i = f - spec.f0; return i >= 0 && i < seq.length ? seq[i] : "rest"; }
    return "rest";
  };
  const maxN = Math.max(...Object.values(index.tags).map((t) => t[1]));
  device.pushErrorScope("validation");
  const C_ = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, UF = "unfilterable-float";
  const mLive = device.createShaderModule({ code: WGSL_LIVE(COV_LO), label: "xc_leg_live" });
  const mHeld = device.createShaderModule({ code: WGSL_HELD, label: "xc_leg_held" });
  const mRest = device.createShaderModule({ code: WGSL_RESTORE, label: "xc_leg_restore" });
  const bglLive = device.createBindGroupLayout({ label: "xc-live-bgl", entries: [
    { binding: 11, visibility: GPUShaderStage.FRAGMENT, buffer: {type:"read-only-storage"} },
    { binding: 0, visibility: C_, buffer: { type: "uniform" } }, { binding: 1, visibility: C_, buffer: { type: "read-only-storage" } },
    { binding: 2, visibility: C_, buffer: { type: "read-only-storage" } }, { binding: 3, visibility: C_, texture: { sampleType: UF, viewDimension: "3d" } },
    { binding: 4, visibility: C_, texture: { sampleType: UF } }, { binding: 5, visibility: C_, texture: { sampleType: UF, viewDimension: "2d-array" } },
    { binding: 6, visibility: C_, texture: { sampleType: UF } }, { binding: 7, visibility: C_, texture: { sampleType: UF, viewDimension: "2d-array" } }] });
  const bglHeld = device.createBindGroupLayout({ label: "xc-held-bgl", entries: [
    { binding: 11, visibility: GPUShaderStage.FRAGMENT, buffer: {type:"read-only-storage"} },
    { binding: 0, visibility: C_, buffer: { type: "uniform" } }, { binding: 1, visibility: C_, buffer: { type: "read-only-storage" } },
    { binding: 2, visibility: C_, buffer: { type: "read-only-storage" } }, { binding: 3, visibility: C_, texture: { sampleType: UF, viewDimension: "3d" } },
    { binding: 4, visibility: C_, texture: { sampleType: UF } }, { binding: 5, visibility: C_, texture: { sampleType: UF, viewDimension: "2d-array" } },
    ...[6, 7, 8, 9, 10].map((binding) => ({ binding, visibility: C_, texture: { sampleType: UF } }))] });
  const bglRest = device.createBindGroupLayout({ label: "xc-restore-bgl", entries: [
    { binding: 0, visibility: C_, buffer: { type: "uniform" } }, { binding: 1, visibility: C_, buffer: { type: "read-only-storage" } },
    { binding: 2, visibility: C_, texture: { sampleType: "float" } }] });
  const pipe = (module, bgl, fs, label) => device.createRenderPipelineAsync({   /* VK: async (VK1) */ label, layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
    vertex: { module, entryPoint: "vs_pt" }, fragment: { module, entryPoint: fs, targets: [{ format: "rgba8unorm" }] }, primitive: { topology: "point-list" } });
  const pLive = await pipe(mLive, bglLive, "fs_live", "xc_leg_live");   // VK: async (VK1)
  const pHeld = await pipe(mHeld, bglHeld, "fs_held", "xc_leg_held");   // VK: async (VK1)
  const pRest = await pipe(mRest, bglRest, "fs_restore", "xc_leg_restore");   // VK: async (VK1)
  const e = await device.popErrorScope();
  if (e) { errors.push("XC leg: " + e.message); throw new Error("XC leg pipelines: " + e.message); }
  const lutView = lut.tex.createView({ dimension: "3d" });
  const mkU = (label) => device.createBuffer({ size: 192, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label });
  // made on the first non-rest pose, freed by free()
  let G = null;   // { slots: [{ idx, val, tag, n }], uLive, uHeld, uRest, legShown, bgs }
  let linHold = null;   // B-sized rgba32float: the page's lin at frame 0 (keepHold)
  let kept = null;   // WA's kept rest groups (2d-array, 5 layers over the region), when the weights change in the run
  const dummy2 = device.createTexture({ size: [1, 1], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING, label: "xc-dummy2" });
  const dummyA = device.createTexture({ size: [1, 1, 5], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING, label: "xc-dummyA" });
  const st = { frames: 0, loads: 0, bytesUploaded: 0, readMs: 0, live: 0, heldFull: 0, heldStep: 0, heldIdle: 0, restored: 0, drawn: 0, made: 0, freed: 0, last: null, perFrame: [] };
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
  const ensure = () => {
    if (G) return G;
    const mkSlot = (k) => ({ idx: device.createBuffer({ size: maxN * 4, usage: SB, label: `xc-idx${k}` }), val: device.createBuffer({ size: Math.ceil((maxN * 10) / 4) * 4, usage: SB, label: `xc-val${k}` }), tag: null, n: 0 });
    G = { slots: [mkSlot(0), mkSlot(1)], cur: -1, uLive: mkU("xc-u-live"), uHeld: mkU("xc-u-held"), uRest: mkU("xc-u-rest"), legShown: null, shown: { valid: false, lastF: -2, tag: null, wkey: null }, bgs: new Map() };
    st.made++;
    return G;
  };
  // the uniform: weights, view, region, B, flags, frame size
  const uni = (buf, c15, flz) => {
    const u = new ArrayBuffer(192), fv = new Float32Array(u), iv = new Int32Array(u), uv = new Uint32Array(u);
    for (let g = 0; g < 5; g++) { fv[4 * g] = c15[3 * g]; fv[4 * g + 1] = c15[3 * g + 1]; fv[4 * g + 2] = c15[3 * g + 2]; }
    fv[20] = lo; fv[21] = hi; fv[22] = lut.N; fv[23] = 0;
    iv.set(region, 24);
    iv.set([bx0, by0, bw, 0], 28);
    uv.set([ribOn ? 1 : 0, R.flags && R.flags.stepFour === 0 ? 0 : 1, flz, 0], 32);
    fv[36] = W; fv[37] = H;
    device.queue.writeBuffer(buf, 0, u);
  };
  // the pose's slices, read ahead one frame
  const pending = new Map();
  const fetchTag = (tag) => {
    if (pending.has(tag)) return pending.get(tag);
    const [o, n] = index.tags[tag];
    const t0 = performance.now();
    const p = Promise.all([readRange(LEG_BAKE + "/idx.u32", o * 4, n * 4), readRange(LEG_BAKE + "/poses.u16", o * 10, n * 10)]).then(([a, b]) => ({ tag, n, a, b, ms: performance.now() - t0 }));
    pending.set(tag, p);
    return p;
  };
  const slotOf = (tag) => (G ? G.slots.findIndex((s) => s.tag === tag) : -1);
  // the pose of frame f into a slot (the other slot keeps the pose before); returns the slot index or -1 (rest)
  async function load(f) { return loadT(tagAt(f), tagAt(f + 1)); }
  async function loadT(tag, nx) {
    const t0 = performance.now();
    let k = -1;
    if (tag !== "rest") {
      ensure();
      k = slotOf(tag);
      if (k < 0) {
        const d = await fetchTag(tag);
        pending.delete(tag);
        if (d.a.byteLength !== d.n * 4 || d.b.byteLength !== d.n * 10) throw new Error("XC: short read of " + tag);
        k = G.cur === 0 ? 1 : 0;
        const s = G.slots[k];
        device.queue.writeBuffer(s.idx, 0, d.a.buffer, d.a.byteOffset, d.a.byteLength);
        const vb = d.b.byteLength % 4 === 0 && d.b.byteOffset % 4 === 0 ? d.b : (() => { const c = new Uint8Array(Math.ceil(d.b.byteLength / 4) * 4); c.set(d.b); return c; })();
        device.queue.writeBuffer(s.val, 0, vb.buffer, vb.byteOffset, Math.ceil(vb.byteLength / 4) * 4);
        s.tag = tag; s.n = d.n;
        st.loads++; st.bytesUploaded += d.a.byteLength + Math.ceil(d.b.byteLength / 4) * 4;
      }
      G.cur = k;
    }
    if (nx && nx !== "rest" && nx !== tag && slotOf(nx) < 0) fetchTag(nx);   // read ahead
    const ms = performance.now() - t0;
    st.readMs += ms;
    return { tag, slot: k, ms };
  }
  const bgLive = (s) => {
    const key = "live" + s;
    if (!G.bgs.has(key)) G.bgs.set(key, device.createBindGroup({ layout: bglLive, entries: [
      { binding: 11, resource:{buffer:colors} },
      { binding: 0, resource: { buffer: G.uLive } }, { binding: 1, resource: { buffer: G.slots[s].idx } }, { binding: 2, resource: { buffer: G.slots[s].val } },
      { binding: 3, resource: lutView }, { binding: 4, resource: R.T.lin.createView() }, { binding: 5, resource: R.T.reg.createView({ dimension: "2d-array" }) },
      { binding: 6, resource: R.T.accU.createView() }, { binding: 7, resource: (ribOn ? ribTex : dummyA).createView({ dimension: "2d-array" }) }] }));
    return G.bgs.get(key);
  };
  const bgHeld = (s) => {
    const key = "held" + s + (kept ? "k" : "") + (linHold ? "h" : "");
    if (!G.bgs.has(key)) G.bgs.set(key, device.createBindGroup({ layout: bglHeld, entries: [
      { binding: 11, resource:{buffer:colors} },
      { binding: 0, resource: { buffer: G.uHeld } }, { binding: 1, resource: { buffer: G.slots[s].idx } }, { binding: 2, resource: { buffer: G.slots[s].val } },
      { binding: 3, resource: lutView }, { binding: 4, resource: (linHold || dummy2).createView() }, { binding: 5, resource: (kept || dummyA).createView({ dimension: "2d-array" }) },
      ...GROUPS.map((g, i) => ({ binding: 6 + i, resource: full[g].createView() }))] }));
    return G.bgs.get(key);
  };
  const bgRest = (s, hold) => {
    const key = "rest" + s + hold.label;
    if (!G.bgs.has(key)) G.bgs.set(key, device.createBindGroup({ layout: bglRest, entries: [
      { binding: 0, resource: { buffer: G.uRest } }, { binding: 1, resource: { buffer: G.slots[s].idx } }, { binding: 2, resource: hold.createView() }] }));
    return G.bgs.get(key);
  };
  const points = (enc, target, p, bg, n, label) => {
    const rp = enc.beginRenderPass({ label, colorAttachments: [{ view: target.createView(), loadOp: "load", storeOp: "store" }] });
    rp.setPipeline(p); rp.setBindGroup(0, bg); rp.draw(n); rp.end();
    st.drawn += n;
  };
  // the held picture copied into legShown, the clock's crop aside (the clock keeps its own crop on every surface it writes)
  const copyHeld = (enc, hold) => {
    const rects = [];
    if (!clockCrop) rects.push([0, 0, W, H]);
    else { const [cx0, cy0, cx1, cy1] = clockCrop; rects.push([0, 0, W, cy0], [0, cy0, cx0, cy1], [cx1, cy0, W, cy1], [0, cy1, W, H]); }
    for (const [x0, y0, x1, y1] of rects) if (x1 > x0 && y1 > y0) enc.copyTextureToTexture({ texture: hold, origin: { x: x0, y: y0, z: 0 } }, { texture: G.legShown, origin: { x: x0, y: y0, z: 0 } }, [x1 - x0, y1 - y0, 1]);
  };
  return {
    version: LEG_VERSION, spec, B: index.B_xyxy, rows, seq, tagAt, st, maxN, poseTag,
    get bytes() { return length + (G ? 2 * (maxN * 4 + Math.ceil((maxN * 10) / 4) * 4) + (G.legShown ? W * H * 4 : 0) : 0) + (linHold ? bw * bh * 16 : 0); },
    swingEnd: spec.kind === "swing" ? spec.f0 + seq.length : null,
    load, loadT,
    // WA's kept rest groups (the weights change in the run): the held value reads them
    setKept(k) { kept = k; if (G) G.bgs.clear(); },
    // frame 0 of a held run: the page's lin over B as the held picture was drawn (called in the encoder that copies HOLD0)
    keepHold(enc) {
      if (spec.kind === "rest") return;
      if (!linHold) linHold = device.createTexture({ size: [bw, bh], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "xc-linhold" });
      enc.copyTextureToTexture({ texture: R.T.lin, origin: { x: bx0, y: by0, z: 0 } }, { texture: linHold }, [bw, bh, 1]);
      if (G) G.bgs.clear();
    },
    // live: frame f's pose into out8 (after the compose that drew this frame); returns the tag drawn or null
    encodeLive(enc, f, c15, tagGiven = null) {
      const tag = tagGiven || tagAt(f);
      if (tag === "rest") return null;
      const k = slotOf(tag);
      if (k < 0) throw new Error("XC: pose " + tag + " not loaded at frame " + f);
      uni(G.uLive, c15, 0);
      points(enc, R.T.out8, pLive, bgLive(k), G.slots[k].n, "xc_leg_live");
      st.live++; st.frames++; st.last = { f, tag, path: "live" };
      return tag;
    },
    // held: the texture to show instead of `hold` (legShown with frame f's pose), or `hold` itself when the pose is rest
    encodeHeld(enc, f, c15, hold, tagGiven = null) {   // ZC: tagGiven (the pose of the leg's own frame; f stays the page's frame)
      const tag = tagGiven || tagAt(f);
      if (tag === "rest") { if (G) G.shown.valid = false; return hold; }
      if (!linHold && !kept) throw new Error("XC: a held picture with a pose needs keepHold or kept groups");
      const k = slotOf(tag);
      if (k < 0) throw new Error("XC: pose " + tag + " not loaded at frame " + f);
      if (!G.legShown) G.legShown = device.createTexture({ size: [W, H], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST, label: "xc-legshown" });
      const S = G.shown;
      const wkey = Array.from(c15, (x) => Math.fround(x)).join(",");
      const flz = kept ? 1 : 0;
      if (!S.valid || S.wkey !== wkey || S.lastF !== f - 1 || S.hold !== hold) {
        copyHeld(enc, hold);
        uni(G.uHeld, c15, flz);
        points(enc, G.legShown, pHeld, bgHeld(k), G.slots[k].n, "xc_leg_held");
        st.heldFull++;
      } else if (S.tag !== tag) {
        const kp = slotOf(S.tag);
        if (kp < 0 || kp === k) {   // the pose before is no longer in a slot: the whole held picture again
          copyHeld(enc, hold);
          st.heldFull++;
        } else {
          uni(G.uRest, c15, flz);
          points(enc, G.legShown, pRest, bgRest(kp, hold), G.slots[kp].n, "xc_leg_restore");
          st.restored += G.slots[kp].n;
          st.heldStep++;
        }
        uni(G.uHeld, c15, flz);
        points(enc, G.legShown, pHeld, bgHeld(k), G.slots[k].n, "xc_leg_held");
      } else st.heldIdle++;
      S.valid = true; S.wkey = wkey; S.lastF = f; S.tag = tag; S.hold = hold;
      st.frames++; st.last = { f, tag, path: "held" };
      return G.legShown;
    },
    // after the swing: every buffer and texture of the leg let go (the next pose makes them again)
    free() {
      if (!G) return false;
      for (const s of G.slots) { s.idx.destroy(); s.val.destroy(); }
      G.uLive.destroy(); G.uHeld.destroy(); G.uRest.destroy();
      if (G.legShown) G.legShown.destroy();
      G = null; pending.clear(); st.freed++;
      return true;
    },
    get allocated() { return !!G; },
    get hasLinHold() { return !!linHold; },   // ZC
    get hasKept() { return !!kept; },   // ZC
    makeBox,   // ZC
    // VY: what the stocking's own layer reads of the picture it is laid over (vy_net/net.mjs, encode)
    get over() { return { COV_LO, lut: lutView, lo, hi, N: lut.N, T: R.T, rib: ribOn ? ribTex : null, kept, linHold, at: [bx0, by0], region, clockCrop, none: dummy2, none5: dummyA, stepFour: !(R.flags && R.flags.stepFour === 0) }; },
  };

  // ZC: the pull's GPU side, made when the first pointer goes down (the page calls it then; nothing here runs before)
  async function makeBox({ box, region: zreg, clockCrop: cc = clockCrop }) {   // zreg: the group buffer's region (region = the page's hair region)
    const [zx0, zy0, zx1, zy1] = box, zw = zx1 - zx0, zh = zy1 - zy0;
    const [rx0, ry0, rx1, ry1] = zreg, rw = rx1 - rx0, rh = ry1 - ry0;
    if (zx0 < rx0 || zy0 < ry0 || zx1 > rx1 || zy1 > ry1) throw new Error("ZC: the box is not inside the region");
    if (rx0 < bx0 || ry0 < by0 || rx1 > bx1 || ry1 > by1) throw new Error("ZC: the region is not inside B");
    device.pushErrorScope("validation");
    const mBox = device.createShaderModule({ code: WGSL_BOX(COV_LO), label: "zc_box" });
    const bglBox = device.createBindGroupLayout({ label: "zc-box-bgl", entries: [
      { binding: 0, visibility: C_, buffer: { type: "uniform" } }, { binding: 1, visibility: C_, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: C_, buffer: { type: "read-only-storage" } }, { binding: 3, visibility: C_, texture: { sampleType: UF, viewDimension: "3d" } },
      { binding: 4, visibility: C_, texture: { sampleType: UF } }, { binding: 5, visibility: C_, texture: { sampleType: UF, viewDimension: "2d-array" } },
      { binding: 6, visibility: C_, texture: { sampleType: UF } }, { binding: 7, visibility: C_, texture: { sampleType: UF, viewDimension: "2d-array" } },
      { binding: 8, visibility: C_, texture: { sampleType: UF } }, { binding: 9, visibility: C_, texture: { sampleType: UF, viewDimension: "2d-array" } },
      ...[10, 11, 12, 13, 14].map((binding) => ({ binding, visibility: C_, texture: { sampleType: UF } }))] });
    const pl = device.createPipelineLayout({ bindGroupLayouts: [bglBox] });
    const mkP = (fs, label) => device.createRenderPipelineAsync({   /* VK: async (VK1) */ label, layout: pl, vertex: { module: mBox, entryPoint: "vs_box" }, fragment: { module: mBox, entryPoint: fs, targets: [{ format: "rgba8unorm" }] }, primitive: { topology: "point-list" } });
    const pBoxLive = await mkP("fs_box_live", "zc_box_live"), pBoxHeld = await mkP("fs_box_held", "zc_box_held");   // VK: async (VK1)
    // VK: the mask copy's pipeline (checks only) is asked for here, with the box, no longer at its first use inside a frame; the same descriptor
    const mcMod = device.createShaderModule({ label: "zc_maskcopy", code: `@group(0) @binding(0) var<storage, read> a: array<u32>; @group(0) @binding(1) var<storage, read_write> b: array<u32>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) g: vec3u) { if (g.x < arrayLength(&a)) { b[g.x] = a[g.x]; } }` });   // VK
    const mcPipe = await device.createComputePipelineAsync({ label: "zc_maskcopy", layout: "auto", compute: { module: mcMod, entryPoint: "cs" } });   // VK: async (VK1)
    const e = await device.popErrorScope();
    if (e) { errors.push("ZC box: " + e.message); throw new Error("ZC box pipelines: " + e.message); }
    const uBox = device.createBuffer({ size: 224, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "zc-u-box" });
    const Z = { box, region: zreg, uBox, Lh: null, LhAt: null, shown: null, bgs: new Map(), st: { boxPasses: 0, copies: 0, lhCopies: 0, baseMs: 0 } };
    const fullOk = GROUPS.every((g) => full[g].format === "rgba32float");
    if (!fullOk) throw new Error("ZC: still.full is not rgba32float: " + GROUPS.map((g) => full[g].format).join(","));
    // the base over the region: F_g (the page's own textures, read back) + the pose's stored difference where it holds an entry, f32
    async function pullBase(tag) {
      const t0 = performance.now();
      const bpr = Math.ceil((rw * 16) / 256) * 256;
      const rb = device.createBuffer({ size: bpr * rh * 5, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "zc-fread" });
      const enc = device.createCommandEncoder({ label: "zc-fread" });
      GROUPS.forEach((g, gi) => enc.copyTextureToBuffer({ texture: full[g], origin: { x: rx0, y: ry0, z: 0 } }, { buffer: rb, offset: gi * bpr * rh, bytesPerRow: bpr, rowsPerImage: rh }, [rw, rh, 1]));
      device.queue.submit([enc.finish()]);
      await rb.mapAsync(GPUMapMode.READ);
      const F = new Float32Array(rb.getMappedRange().slice(0));
      rb.unmap(); rb.destroy();
      const base = new Float32Array(rw * rh * 15);
      const fstride = bpr / 4;
      for (let gi = 0; gi < 5; gi++) for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
        const s = gi * fstride * rh + y * fstride + 4 * x, d = (y * rw + x) * 15 + 3 * gi;
        base[d] = F[s]; base[d + 1] = F[s + 1]; base[d + 2] = F[s + 2];
      }
      let held = 0;
      if (tag !== "rest") {
        const [o, n] = index.tags[tag];
        const [a, b] = await Promise.all([readRange(LEG_BAKE + "/idx.u32", o * 4, n * 4), readRange(LEG_BAKE + "/poses.u16", o * 10, n * 10)]);
        if (a.byteLength !== n * 4 || b.byteLength !== n * 10) throw new Error("ZC: short read of " + tag);
        const ia = new Uint32Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));
        const hb = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
        const f32 = new Float32Array(1);
        for (let k = 0; k < n; k++) {
          const p = ia[k], x = bx0 + (p % bw), y = by0 + Math.floor(p / bw);
          if (x < rx0 || y < ry0 || x >= rx1 || y >= ry1) continue;
          const d = ((y - ry0) * rw + (x - rx0)) * 15;
          for (let c = 0; c < 15; c++) { f32[0] = base[d + c] + table[3*(65536*Math.floor(c/3)+hb[5*k+Math.floor(c/3)])+(c%3)]; base[d + c] = f32[0]; }
          held++;
        }
      }
      Z.st.baseMs = performance.now() - t0;
      return { base, held, ms: Z.st.baseMs };
    }
    // Lh for a leg that keeps no linHold and no kept groups (kind rest): the page's lin over the box, copied now
    function lhFromLin(enc) {
      if (!Z.Lh) Z.Lh = device.createTexture({ size: [zw, zh], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC, label: "zc-lh" });
      enc.copyTextureToTexture({ texture: R.T.lin, origin: { x: zx0, y: zy0, z: 0 } }, { texture: Z.Lh }, [zw, zh, 1]);
      Z.LhAt = [zx0, zy0];
      Z.st.lhCopies++;
      Z.bgs.clear();
    }
    const lhSource = () => (kept ? { tex: dummy2, flz: 1, at: [0, 0] } : linHold ? { tex: linHold, flz: 0, at: [bx0, by0] } : Z.Lh ? { tex: Z.Lh, flz: 0, at: Z.LhAt } : null);
    function shownTex() {
      if (!Z.shown) Z.shown = device.createTexture({ size: [W, H], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST, label: "zc-pullshown" });
      return Z.shown;
    }
    // src (the texture the leg's page shows this frame) into the pull's shown texture, the clock's crop aside (the clock composes its own)
    function copySrc(enc, src) {
      const t = shownTex();
      const rects = [];
      if (!cc) rects.push([0, 0, W, H]);
      else { const [cx0, cy0, cx1, cy1] = cc; rects.push([0, 0, W, cy0], [0, cy0, cx0, cy1], [cx1, cy0, W, cy1], [0, cy1, W, H]); }
      for (const [x0, y0, x1, y1] of rects) if (x1 > x0 && y1 > y0) enc.copyTextureToTexture({ texture: src, origin: { x: x0, y: y0, z: 0 } }, { texture: t, origin: { x: x0, y: y0, z: 0 } }, [x1 - x0, y1 - y0, 1]);
      Z.st.copies++;
      return t;
    }
    // the box layer into target: path "held" | "live"; zbuf = the group buffer over the region, zmask = the module's mask over the box
    function encodeBox(enc, c15, target, path, zbuf, zmask) {
      const L = lhSource();
      if (path === "held" && !L) throw new Error("ZC: a held box layer needs Lh (linHold, kept, or lhFromLin)");
      const Ls = L || { tex: dummy2, flz: 0, at: [0, 0] };
      const key = [path, zbuf.label, zmask.label, Ls.tex.label, kept ? "k" : ""].join("|");
      let bgx = Z.bgs.get(key);
      if (!bgx || bgx.zmask !== zmask || bgx.zbuf !== zbuf || bgx.lh !== Ls.tex) {
        bgx = { zmask, zbuf, lh: Ls.tex, bg: device.createBindGroup({ layout: bglBox, entries: [
          { binding: 0, resource: { buffer: uBox } }, { binding: 1, resource: { buffer: zbuf } }, { binding: 2, resource: { buffer: zmask } },
          { binding: 3, resource: lutView }, { binding: 4, resource: R.T.lin.createView() }, { binding: 5, resource: R.T.reg.createView({ dimension: "2d-array" }) },
          { binding: 6, resource: R.T.accU.createView() }, { binding: 7, resource: (ribOn ? ribTex : dummyA).createView({ dimension: "2d-array" }) },
          { binding: 8, resource: Ls.tex.createView() }, { binding: 9, resource: (kept || dummyA).createView({ dimension: "2d-array" }) },
          ...GROUPS.map((g, i) => ({ binding: 10 + i, resource: full[g].createView() }))] }) };
        Z.bgs.set(key, bgx);
      }
      const u = new ArrayBuffer(224), fv = new Float32Array(u), iv = new Int32Array(u), uv = new Uint32Array(u);
      for (let g = 0; g < 5; g++) { fv[4 * g] = c15[3 * g]; fv[4 * g + 1] = c15[3 * g + 1]; fv[4 * g + 2] = c15[3 * g + 2]; }
      fv[20] = lo; fv[21] = hi; fv[22] = lut.N; fv[23] = 0;
      iv.set(region, 24);
      iv.set([bx0, by0, bw, 0], 28);
      uv.set([ribOn ? 1 : 0, R.flags && R.flags.stepFour === 0 ? 0 : 1, kept ? 1 : 0, 0], 32);
      fv[36] = W; fv[37] = H;
      iv.set([zx0, zy0, zw, zh], 40);
      iv.set([rx0, ry0, rw, 0], 44);
      uv.set([Ls.flz, 0, 0, 0], 48);
      iv.set([Ls.at[0], Ls.at[1], 0, 0], 52);
      device.queue.writeBuffer(uBox, 0, u);
      const rp = enc.beginRenderPass({ label: "zc_box_" + path, colorAttachments: [{ view: target.createView(), loadOp: "load", storeOp: "store" }] });
      rp.setPipeline(path === "live" ? pBoxLive : pBoxHeld); rp.setBindGroup(0, bgx.bg); rp.draw(zw * zh); rp.end();
      Z.st.boxPasses++;
    }
    // the module's mask (a storage buffer without COPY_SRC) copied by a compute pass into a buffer the page can read back (checks only)
    let mc = null;
    function copyMask(enc, zmask) {
      if (!mc) {
        mc = { pipe: mcPipe,   // VK: made in makeBox (async, VK1); was a shader module and a synchronous pipeline here
          out: device.createBuffer({ size: zw * zh * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, label: "zc-maskcopy" }), src: null, bg: null };
      }
      if (mc.src !== zmask) { mc.src = zmask; mc.bg = device.createBindGroup({ layout: mc.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: zmask } }, { binding: 1, resource: { buffer: mc.out } }] }); }
      const cp = enc.beginComputePass({ label: "zc_maskcopy" }); cp.setPipeline(mc.pipe); cp.setBindGroup(0, mc.bg); cp.dispatchWorkgroups(Math.ceil((zw * zh) / 64)); cp.end();
      return mc.out;
    }
    function free() {
      if (mc) mc.out.destroy();
      uBox.destroy();
      if (Z.Lh) Z.Lh.destroy();
      if (Z.shown) Z.shown.destroy();
      Z.Lh = null; Z.shown = null; Z.bgs.clear();
    }
    return { pullBase, lhFromLin, lhSource, shownTex, copySrc, encodeBox, copyMask, free, st: Z.st, get bytes() { return 224 + (Z.Lh ? zw * zh * 16 : 0) + (Z.shown ? W * H * 4 : 0); } };
  }
}
