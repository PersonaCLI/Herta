// JOB L7c, unit SD: A COPY of sc_props/sc_props_gpu.mjs (sha256 874ed7d7..., sd_look/copies.json holds the diff); every change is
// marked SD. WHAT SD CHANGES: ONLY how a moving CRYSTAL sample is lit (ROOM_PROPS_PLAN.md SD step 3). Nothing else: no motion, box,
// layer, probe, mesh, material number, vote or composition changes; the metals are lit exactly as SC lit them (step 2's table showed
// no deficit that grows towards grazing angles: SD step 4 adds nothing; sd_look/checks/sd11.json).
// SD, THE CRYSTALS (quartz, amethyst): per light group g, with N the facet's normal facing the eye, V towards the eye,
//   L_g = Fr E_g(R) + (1 - Fr) (t X_g + (1 - t) base I_g(N))          (t = transmission, I = the cosine level: SC's own terms)
//   X_g = c sum_k w_k (1 - F_k) c E_g(T_k)                             (the light through the body)
//   the refracted ray T0 = refract(-V, N, 1/ior) goes, in the BODY's frame, to the nearest of the body's 20 planes it meets
//   outwards (sd_crystal.mjs buildPlanes: from the description's own vertices, handed to the shader in a small storage buffer);
//   there the share 1 - F_k leaves along the refracted T_k and the rest reflects inside (all of it where it cannot leave); w_k is
//   what is still inside before meeting k; at most NBOUNCE = 16 meetings; what is left after the last is dropped (its mean share is
//   0.6 to 0.75 percent of what entered: checks/sd_crystal_ref.json). E = the probe's rendered level (roughness 0.03 and 0.05 are
//   mirror-like). Fr, F_k: Fresnel's equations, exact (default) or Schlick's form (--param sdfres=schlick); c = the tint at each
//   crossing of the surface: the base colour (--param sdtint=full) or its square root (sdtint=sqrt). Which form is the default is
//   decided by SD11's comparison of both on every pose (sd_look/checks/sd11.json) and written in SD_FORMS below.
// (SC's own header follows unchanged.)
// JOB L7c, unit SC (own): THE FOUR THINGS IN THE PAGE (ROOM_PROPS_PLAN.md SC steps 2 to 6). Own code.
//
// WHAT IT DOES. With --param props=1 the page's still pictures (still.full[g], the accepted frame per light group, and still.base[g],
// what lies behind the hair) are written again inside SA's boxes, BEFORE anything of the page reads them (right after their upload):
//   per box and group, page = accepted * (1 - ramp) + C * ramp   (SA's ramp, sa_room/layers/<box>/ramp.npy)
//   C = P + (1/16) sum over the 16 samples s of the pixel where a moving part is the nearest visible thing (L_s - X_s)
//       P = SA's plate, X_s = S (the fixed part's own colour, S = (P - (1 - cov) Bk) / cov where cov > 0.02, else P) where a fixed part
//       of the thing covers that sample with nothing moving (this module's own raster of the fixed parts, the same 16 samples), else Bk
//       (SA's back); L_s the moving part's colour there (below). With nothing moving in front C = P exactly. This is the plan's sketch
//       C = P + cS (L - S) + cB (L - B) taken per sample instead of per share.
//   base[g] = base[g] + (page_g - accepted_g)   (the same change, so that where the moved hair uncovers a rest-hair pixel the region's
//       compose (B * Tnow) shows this job's things and not the accepted frame's)
// Everything downstream (prepare()'s stored difference, the kept groups, HOLD0, the live compose, the clock's crop) then reads the new
// pictures: the hair, the ribbons and her are drawn over this job's picture by the page's own passes (step 5).
// THE SAMPLES. 4 x 4 per pixel on a regular grid (sample (i, j) of pixel (x, y) at x + (i + 0.5) / 4, y + (j + 0.5) / 4): a raster of
// the box's parts into a target 4 times the dynamic rectangle's size, depth tested (depth32float). A moving sample is hidden where the
// room is nearer (SA's depth_back, per pixel, metres along the camera's forward; <= 0: nothing) or where one of the thing's fixed parts
// is nearer (the same raster).
// THE LIGHT of a moving sample, per light group g, from SA's probe for its thing (equirectangular, row 0 up, SA's map):
//   metals: level_g(roughness)(R) * base colour, R the mirror direction (the levels: rendered for 0.03 / 0.05, the GGX prefilters 0.22,
//           0.30, 0.35, 0.45 as SA made them)
//   crystals (quartz, amethyst; IOR 1.55): Fr E_g(R) + (1 - Fr) (t tint E_g(T) + (1 - t) tint I_g(N)), Fr = Schlick with F0 = 0.0465,
//           T = refract(-V, N, 1 / 1.55) (one refraction lookup, the entry only), E = the rendered level, I = the cosine level,
//           t = transmission (quartz 1, amethyst 0.9), tint = base colour
//   No shadow from a moving part and no reflection between them (named limits, SC7).
// THE MOVING RECTANGLES. Per box with moving things: the union of boxes.json's movers' projected bounding boxes (every pixel a moving
// body can cover at any angle), grown 2 px, clipped to the box. Only this rectangle is drawn again when a thing of the box moves.
// THE HELD PICTURE (HOLD0, level A's frame 0). When the shown texture is HOLD0 and the pictures changed since HOLD0 last took them,
// encodeHold writes code8(view(sum_g F_g c_g)) over the moved rectangles, for the pixels off the hair's region and the region's pixels
// with no rest hair (reg layer 0: H = 0, cov_rest <= COV_LO); the region's other pixels keep what HOLD0 holds (counted, SC10).
export const SC_VERSION = "l7c-sd-1";   // SD: was "l7c-sc-1"
import { buildPlanes, NBOUNCE, SD_CRYSTAL_VERSION } from "/live/sd_look/sd_crystal.mjs";   // SD
export const SD_FORMS = { fres: "exact", tint: "sqrt" };   // SD: the defaults, chosen by SD11 (checks/sd11_forms.json: exact Fresnel and the square-root tint the nearer on every crystal pixel of the six poses at the three weightings, 27.83 levels against 28.50 / 28.67 / 27.98)
import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const TL = VF.live;
const SA = TL + "/sa_room";
const GR = ["sun", "sky", "lamp", "screen", "ceiling"];
const MATS = ["brass", "bronze", "silver", "steel", "quartz", "amethyst"];
const LEVEL_FILES = ["rendered", "r0.220", "r0.300", "r0.350", "r0.450", "cosine"];
const levelOf = (rough) => (rough < 0.1 ? 0 : Math.abs(rough - 0.22) < 0.01 ? 1 : Math.abs(rough - 0.30) < 0.01 ? 2 : Math.abs(rough - 0.35) < 0.01 ? 3 : Math.abs(rough - 0.45) < 0.01 ? 4 : -1);
const PROBE_OF = { shelf: "shelf", desk: "desk", armillary: "armillary", lamp: "lamp" };
const half2f = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; if (e === 0) return s * m * 2 ** -24; if (e === 31) return m ? NaN : s * Infinity; return s * (1 + m / 1024) * 2 ** (e - 15); };

const WGSL_RASTER = /* wgsl */ `
struct RU { eye: vec4f, fw: vec4f, rt: vec4f, up: vec4f, cam: vec4f, rect: vec4f, }
@group(0) @binding(0) var<uniform> ru: RU;
@group(0) @binding(1) var<storage, read> mats: array<mat4x4f>;
@group(0) @binding(2) var aux: texture_2d<f32>;
struct MT { m: array<vec4f, 12>, }
@group(1) @binding(0) var<uniform> mt: MT;
@group(1) @binding(1) var samp: sampler;
@group(1) @binding(2) var lv0: texture_2d_array<f32>;
@group(1) @binding(3) var lv1: texture_2d_array<f32>;
@group(1) @binding(4) var lv2: texture_2d_array<f32>;
@group(1) @binding(5) var lv3: texture_2d_array<f32>;
@group(1) @binding(6) var lv4: texture_2d_array<f32>;
@group(1) @binding(7) var lv5: texture_2d_array<f32>;
@group(0) @binding(3) var<storage, read> cry: array<vec4f>;   // SD: [0] = (crystals, fresnel form 0 exact / 1 Schlick, tint form 0 full / 1 sqrt, bounces); per crystal s: [1 + 21 s] = (body, planes, -, -), [2 + 21 s + j] = plane j (n, c) in the body's frame
struct VO { @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) d: f32, @location(3) @interpolate(flat) mat: i32, @location(4) @interpolate(flat) body: i32, }   // SD: body
@vertex fn vs(@location(0) p: vec3f, @location(1) nl: vec3f, @location(2) bm: vec2f) -> VO {
  let M = mats[u32(bm.x)];
  let w = (M * vec4f(p, 1.0)).xyz;
  let n = (M * vec4f(nl, 0.0)).xyz;
  let v = w - ru.eye.xyz;
  let d = dot(v, ru.fw.xyz);
  let xr = dot(v, ru.rt.xyz);
  let yu = dot(v, ru.up.xyz);
  let px = ru.cam.x * 0.5 + ru.cam.z * xr / d;
  let py = ru.cam.y * 0.5 - ru.cam.z * yu / d;
  let nx = (px - ru.rect.x) / ru.rect.z * 2.0 - 1.0;
  let ny = 1.0 - (py - ru.rect.y) / ru.rect.w * 2.0;
  let near = 0.05; let far = 50.0;
  var o: VO;
  o.pos = vec4f(nx * d, ny * d, (d - near) * far / (far - near), d);
  o.wp = w; o.n = n; o.d = d; o.mat = i32(bm.y); o.body = i32(bm.x);   // SD: body
  return o;
}
// SD: Fresnel's reflectance at cosine ci >= 0 going into index ratio eta = n_t / n_i; form 0 the exact equations, 1 Schlick's
fn sd_fres(ci: f32, eta: f32, form: i32) -> f32 {
  let s2 = (1.0 - ci * ci) / (eta * eta);
  if (s2 >= 1.0) { return 1.0; }
  let ct = sqrt(1.0 - s2);
  if (form == 1) {
    let F0 = ((eta - 1.0) / (eta + 1.0)) * ((eta - 1.0) / (eta + 1.0));
    let c = select(ci, ct, eta < 1.0);
    return F0 + (1.0 - F0) * pow(1.0 - c, 5.0);
  }
  let rs = (ci - eta * ct) / (ci + eta * ct);
  let rp = (eta * ci - ct) / (eta * ci + ct);
  return 0.5 * (rs * rs + rp * rp);
}
// SD: the light through a crystal body (header): from the entry point wp along the refracted direction T (world), in the body's frame
fn sd_through(body: i32, wp: vec3f, T: vec3f, ior: f32, tint: vec3f, X: ptr<function, array<vec3f, 5>>) {
  let ns = i32(cry[0].x);
  let form = i32(cry[0].y);
  let nb = i32(cry[0].w);
  var s0 = -1;
  for (var s = 0; s < ns; s++) { if (i32(cry[1 + 21 * s].x) == body) { s0 = s; } }
  for (var g = 0; g < 5; g++) { (*X)[g] = vec3f(0.0); }
  if (s0 < 0) { return; }
  let np = i32(cry[1 + 21 * s0].y);
  let M = mats[u32(body)];
  let R3 = mat3x3f(M[0].xyz, M[1].xyz, M[2].xyz);
  let Rt = transpose(R3);
  var P = Rt * (wp - M[3].xyz);
  var D = normalize(Rt * T);
  var w = 1.0;
  for (var k = 0; k < nb; k++) {
    var tb = 1e30; var jb = -1;
    for (var j = 0; j < np; j++) {
      let pl = cry[2 + 21 * s0 + j];
      let dn = dot(pl.xyz, D);
      if (dn <= 1e-7) { continue; }
      let t = (pl.w - dot(pl.xyz, P)) / dn;
      if (t > 1e-7 && t < tb) { tb = t; jb = j; }
    }
    if (jb < 0) { break; }
    let n = cry[2 + 21 * s0 + jb].xyz;
    P = P + tb * D;
    let ci = dot(n, D);
    let F = sd_fres(ci, 1.0 / ior, form);
    if (F < 1.0) {
      let To = refract(D, -n, ior);
      let Tw = R3 * To;
      for (var g = 0; g < 5; g++) { (*X)[g] = (*X)[g] + (w * (1.0 - F)) * tint * lvl(0, Tw, g); }
    }
    w = w * F;
    D = D - 2.0 * ci * n;
  }
  for (var g = 0; g < 5; g++) { (*X)[g] = (*X)[g] * tint; }
}
fn eq(t: texture_2d_array<f32>, dir: vec3f, g: i32) -> vec3f {
  let PI = 3.14159265358979;
  let dn = normalize(dir);
  let lon = atan2(dn.y, dn.x);
  let lat = asin(clamp(dn.z, -1.0, 1.0));
  let uv = vec2f((PI - lon) / (2.0 * PI), (PI * 0.5 - lat) / PI);
  return textureSampleLevel(t, samp, uv, g, 0.0).xyz;
}
fn lvl(k: i32, dir: vec3f, g: i32) -> vec3f {
  if (k == 0) { return eq(lv0, dir, g); }
  if (k == 1) { return eq(lv1, dir, g); }
  if (k == 2) { return eq(lv2, dir, g); }
  if (k == 3) { return eq(lv3, dir, g); }
  if (k == 4) { return eq(lv4, dir, g); }
  return eq(lv5, dir, g);
}
struct FO { @location(0) a0: vec4f, @location(1) a1: vec4f, @location(2) a2: vec4f, @location(3) a3: vec4f, }
@fragment fn fs(i: VO) -> FO {
  var o: FO;
  o.a0 = vec4f(0.0); o.a1 = vec4f(0.0); o.a2 = vec4f(0.0); o.a3 = vec4f(0.0);
  // the frame pixel of this sample (rect-local) and the room's depth there
  let fx = ru.rect.x + i.pos.x * 0.25;
  let fy = ru.rect.y + i.pos.y * 0.25;
  let q = vec2i(i32(floor(fx - ru.rect.x)), i32(floor(fy - ru.rect.y)));
  let dback = textureLoad(aux, q, 0).y;
  let vis = dback <= 0.0 || i.d < dback;
  if (i.mat < 0) { o.a0 = vec4f(0.0, 0.0, 0.0, select(0.0, 2.0, vis)); return o; }
  if (!vis) { return o; }
  let base = mt.m[2 * i.mat];
  let par = mt.m[2 * i.mat + 1];   // (kind 0 metal / 1 crystal, level, ior, -)
  let V = normalize(ru.eye.xyz - i.wp);
  var N = normalize(i.n);
  if (dot(N, V) < 0.0) { N = -N; }
  let R = 2.0 * dot(N, V) * N - V;
  var L: array<vec3f, 5>;
  if (par.x < 0.5) {
    for (var g = 0; g < 5; g++) { L[g] = lvl(i32(par.y), R, g) * base.xyz; }
  } else {
    // SD: the crystal (header): Fresnel at the entry, the light through the body, SC's diffuse share for t < 1
    let c = clamp(dot(N, V), 0.0, 1.0);
    let Fr = sd_fres(c, par.z, i32(cry[0].y));
    let T = refract(-V, N, 1.0 / par.z);
    let t = base.w;
    let tint = select(base.xyz, sqrt(base.xyz), i32(cry[0].z) == 1);
    var X: array<vec3f, 5>;
    sd_through(i.body, i.wp, T, par.z, tint, &X);
    for (var g = 0; g < 5; g++) {
      L[g] = Fr * lvl(0, R, g) + (1.0 - Fr) * (t * X[g] + (1.0 - t) * base.xyz * lvl(5, N, g));
    }
  }
  o.a0 = vec4f(L[0], 1.0);
  o.a1 = vec4f(L[1], L[2].x);
  o.a2 = vec4f(L[2].yz, L[3].xy);
  o.a3 = vec4f(L[3].z, L[4]);
  return o;
}`;

// the 16 samples into the box's pictures (rect-local); flag 1 = no moving part (C = P)
const WGSL_RESOLVE = /* wgsl */ `
struct SU { rect: vec4i, flags: vec4i, }
@group(0) @binding(0) var<uniform> su: SU;
@group(0) @binding(1) var pb: texture_2d_array<f32>;
@group(0) @binding(2) var aux: texture_2d<f32>;
@group(0) @binding(3) var orig: texture_2d_array<f32>;
@group(0) @binding(4) var t0: texture_2d<f32>;
@group(0) @binding(5) var t1: texture_2d<f32>;
@group(0) @binding(6) var t2: texture_2d<f32>;
@group(0) @binding(7) var t3: texture_2d<f32>;
@group(0) @binding(8) var fix4: texture_2d<u32>;
@group(0) @binding(9) var outA: texture_storage_2d_array<rgba32float, write>;
@compute @workgroup_size(8, 8) fn cs_resolve(@builtin(global_invocation_id) gid: vec3u) {
  let q = vec2i(gid.xy);
  if (q.x >= su.rect.z || q.y >= su.rect.w) { return; }
  let ax = textureLoad(aux, q, 0);
  let cov = ax.x; let ramp = ax.z;
  var P: array<vec3f, 5>; var Bk: array<vec3f, 5>; var S: array<vec3f, 5>; var acc: array<vec3f, 5>;
  for (var g = 0; g < 5; g++) {
    P[g] = textureLoad(pb, q, g, 0).xyz; Bk[g] = textureLoad(pb, q, 5 + g, 0).xyz;
    S[g] = select(P[g], (P[g] - (1.0 - cov) * Bk[g]) / cov, cov > 0.02);
    acc[g] = vec3f(0.0);
  }
  if (su.flags.x == 0) {
    for (var s = 0; s < 16; s++) {
      let sq = vec2i(4 * q.x + s % 4, 4 * q.y + s / 4);
      let a0 = textureLoad(t0, sq, 0);
      if (a0.w > 0.5 && a0.w < 1.5) {
        let a1 = textureLoad(t1, sq, 0); let a2 = textureLoad(t2, sq, 0); let a3 = textureLoad(t3, sq, 0);
        var L = array<vec3f, 5>(a0.xyz, a1.xyz, vec3f(a1.w, a2.xy), vec3f(a2.zw, a3.x), a3.yzw);
        let fx = textureLoad(fix4, sq, 0).x == 1u;
        for (var g = 0; g < 5; g++) { acc[g] = acc[g] + (L[g] - select(Bk[g], S[g], fx)); }
      }
    }
  }
  for (var g = 0; g < 5; g++) {
    let C = P[g] + acc[g] * 0.0625;
    let Fo = textureLoad(orig, q, g, 0).xyz;
    let Bo = textureLoad(orig, q, 5 + g, 0).xyz;
    let Fn = Fo * (1.0 - ramp) + C * ramp;
    textureStore(outA, q, g, vec4f(Fn, 1.0));
    textureStore(outA, q, 5 + g, vec4f(Bo + (Fn - Fo), 1.0));
  }
}
// the fixed parts' samples (the raster of the fixed parts alone): 1 where a fixed part is the visible thing
@group(0) @binding(0) var<uniform> su2: SU;
@group(0) @binding(1) var tf: texture_2d<f32>;
@group(0) @binding(2) var outF: texture_storage_2d<r32uint, write>;
@compute @workgroup_size(8, 8) fn cs_fix(@builtin(global_invocation_id) gid: vec3u) {
  let q = vec2i(gid.xy);
  if (q.x >= 4 * su2.rect.z || q.y >= 4 * su2.rect.w) { return; }
  let a = textureLoad(tf, q, 0).w;
  textureStore(outF, q, vec4u(select(0u, 1u, a > 1.5), 0u, 0u, 0u));
}`;

// SC REPAIR (SC4): the majority of three. cs_vote: per pixel, the three resolves' ten layers; where the first two are equal bit for
// bit in every layer, the first; else the third's partner if it has one; else the third (counted). cs_fixvote: per sample, the
// majority of three rasters' fixed-part flags.
const WGSL_VOTE = /* wgsl */ `
struct VU { w: i32, h: i32, pad0: i32, pad1: i32, }
@group(0) @binding(0) var<uniform> vu: VU;
@group(0) @binding(1) var x0: texture_2d_array<f32>;
@group(0) @binding(2) var x1: texture_2d_array<f32>;
@group(0) @binding(3) var x2: texture_2d_array<f32>;
@group(0) @binding(4) var outV: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(5) var<storage, read_write> cnt: array<atomic<u32>, 4>;
fn same(a: texture_2d_array<f32>, b: texture_2d_array<f32>, q: vec2i) -> bool {
  for (var l = 0; l < 10; l++) {
    if (any(bitcast<vec4u>(textureLoad(a, q, l, 0)) != bitcast<vec4u>(textureLoad(b, q, l, 0)))) { return false; }
  }
  return true;
}
@compute @workgroup_size(8, 8) fn cs_vote(@builtin(global_invocation_id) gid: vec3u) {
  let q = vec2i(gid.xy);
  if (q.x >= vu.w || q.y >= vu.h) { return; }
  var pick = 0;
  if (!same(x0, x1, q)) {
    if (same(x0, x2, q)) { pick = 0; atomicAdd(&cnt[1], 1u); }
    else if (same(x1, x2, q)) { pick = 1; atomicAdd(&cnt[1], 1u); }
    else { pick = 2; atomicAdd(&cnt[2], 1u); }
  }
  for (var l = 0; l < 10; l++) {
    var v = textureLoad(x0, q, l, 0);
    if (pick == 1) { v = textureLoad(x1, q, l, 0); }
    if (pick == 2) { v = textureLoad(x2, q, l, 0); }
    textureStore(outV, q, l, v);
  }
}
@group(0) @binding(0) var<uniform> vu2: VU;
@group(0) @binding(1) var f0: texture_2d<u32>;
@group(0) @binding(2) var f1: texture_2d<u32>;
@group(0) @binding(3) var f2: texture_2d<u32>;
@group(0) @binding(4) var outF2: texture_storage_2d<r32uint, write>;
@group(0) @binding(5) var<storage, read_write> cnt2: array<atomic<u32>, 4>;
@compute @workgroup_size(8, 8) fn cs_fixvote(@builtin(global_invocation_id) gid: vec3u) {
  let q = vec2i(gid.xy);
  if (q.x >= vu2.w || q.y >= vu2.h) { return; }
  let a = textureLoad(f0, q, 0).x; let b = textureLoad(f1, q, 0).x; let c = textureLoad(f2, q, 0).x;
  if (a != b || a != c) { atomicAdd(&cnt2[3], 1u); }
  textureStore(outF2, q, vec4u(select(c, a, a == b || a == c), 0u, 0u, 0u));
}`;

// HOLD0's moved rectangles: code8(view(sum_g F_g c_g)) where the pixel is off the region, or in it with no rest hair
const holdWgsl = (VT, COV_LO) => /* wgsl */ `
struct HU { c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, vt: vec4f, rect: vec4i, reg: vec4i, }
@group(0) @binding(0) var<uniform> wu: HU;
@group(0) @binding(1) var lut: texture_3d<f32>;
@group(0) @binding(2) var f_sun: texture_2d<f32>;
@group(0) @binding(3) var f_sky: texture_2d<f32>;
@group(0) @binding(4) var f_lamp: texture_2d<f32>;
@group(0) @binding(5) var f_screen: texture_2d<f32>;
@group(0) @binding(6) var f_ceiling: texture_2d<f32>;
@group(0) @binding(7) var reg: texture_2d_array<f32>;
@group(0) @binding(8) var outP: texture_storage_2d<rgba8unorm, write>;
${VT}
@compute @workgroup_size(8, 8) fn cs_hold(@builtin(global_invocation_id) gid: vec3u) {
  let q = vec2i(gid.xy) + wu.rect.xy;
  if (q.x >= wu.rect.z || q.y >= wu.rect.w) { return; }
  let inReg = q.x >= wu.reg.x && q.y >= wu.reg.y && q.x < wu.reg.z && q.y < wu.reg.w;
  if (inReg) {
    let L0 = textureLoad(reg, q - wu.reg.xy, 0, 0);
    if (L0.w > 0.5 || L0.y > ${COV_LO}) { return; }
  }
  let lin = textureLoad(f_sun, q, 0).xyz * wu.c0.xyz + textureLoad(f_sky, q, 0).xyz * wu.c1.xyz + textureLoad(f_lamp, q, 0).xyz * wu.c2.xyz
      + textureLoad(f_screen, q, 0).xyz * wu.c3.xyz + textureLoad(f_ceiling, q, 0).xyz * wu.c4.xyz;
  textureStore(outP, q, vec4f(code8(view_transform(lin, wu.vt)), 1.0));
}`;

export async function createSCProps(device, { prm, still, readBytes, parseNpy, sha256, W, H, log }) {
  const rd = async (p) => parseNpy(await readBytes(p));
  const rdJson = async (p) => JSON.parse(new TextDecoder().decode(await readBytes(p)));
  const spec = await rdJson(SA + "/spec/props.json");
  const boxesJ = await rdJson(SA + "/boxes.json");
  const matsJ = (await rdJson(SA + "/spec/materials.json")).materials;
  const st = { version: SC_VERSION, bytes: 0, passes: 0, redraws: 0, holdPatches: 0 };
  const tex = (o) => { const t = device.createTexture(o); const f = o.format; const bpt = f === "rgba32float" ? 16 : f === "rgba16float" ? 8 : f === "depth32float" || f === "r32uint" || f === "r32float" ? 4 : 4; st.bytes += o.size[0] * o.size[1] * (o.size[2] || 1) * bpt; return t; };
  const U = GPUTextureUsage;
  // ---- the pose at start: SB's module rest (or SA's pose with proppose)
  const SB = await import("/live/sb_motion/sb_props.mjs");
  const POSE = await import("/live/sa_room/spec/pose.mjs");
  const bodyIdx = new Map(spec.bodies.map((b, i) => [b.name, i]));
  const NB = spec.bodies.length;
  // ---- the boxes
  const thingsOf = (b) => Object.keys(boxesJ.movers).filter((t) => (b.why || []).some((w) => String(w).startsWith(t + ":")));
  const boxes = boxesJ.boxes.map((b) => ({ name: b.name, box: b.box.slice(), things: (b.things || thingsOf(b)).slice() }));
  for (const b of boxes) {
    if (!b.things.length) continue;
    let r = null;
    for (const t of b.things) { const m = boxesJ.movers[t].projected_bbox; r = r ? [Math.min(r[0], m[0]), Math.min(r[1], m[1]), Math.max(r[2], m[2]), Math.max(r[3], m[3])] : m.slice(); }
    b.rect = [Math.max(b.box[0], r[0] - 2), Math.max(b.box[1], r[1] - 2), Math.min(b.box[2], r[2] + 2), Math.min(b.box[3], r[3] + 2)];
  }
  const thingBox = {}; for (const b of boxes) for (const t of b.things) thingBox[t] = b;
  st.boxes = boxes.map((b) => ({ name: b.name, box: b.box, things: b.things, rect: b.rect || null }));
  // ---- upload helpers
  const f16x3to4 = (npy) => { const n = npy.data.length / 3, o = new Uint16Array(n * 4); for (let i = 0; i < n; i++) { o[4 * i] = npy.data[3 * i]; o[4 * i + 1] = npy.data[3 * i + 1]; o[4 * i + 2] = npy.data[3 * i + 2]; o[4 * i + 3] = 0x3c00; } return o; };
  const sub2d = (arr, w, c, x0, y0, x1, y1) => { const cw = x1 - x0, o = new arr.constructor(cw * (y1 - y0) * c); for (let y = y0; y < y1; y++) o.set(arr.subarray((y * w + x0) * c, (y * w + x1) * c), (y - y0) * cw * c); return o; };
  const toF32 = (npy) => (npy.dtype === "float16" ? Float32Array.from(npy.data, half2f) : npy.dtype === "float32" ? npy.data : null);
  // one box's layers over a sub-rectangle r (frame px) -> { pb (10 layers rgba16f), aux (rgba32f: cov, dback, ramp, dplate) }
  async function boxLayers(b, r, withBack) {
    const dir = `${SA}/layers/${b.name}`;
    const [bx0, by0, bx1, by1] = b.box, bw = bx1 - bx0;
    const x0 = r[0] - bx0, y0 = r[1] - by0, x1 = r[2] - bx0, y1 = r[3] - by0, w = x1 - x0, h = y1 - y0;
    const nl = withBack ? 10 : 5;
    const pb = tex({ size: [w, h, nl], format: "rgba16float", usage: U.TEXTURE_BINDING | U.COPY_DST, label: `sc-pb-${b.name}` });
    for (let k = 0; k < nl; k++) {
      const npy = await rd(`${dir}/${k < 5 ? "plate" : "back"}_${GR[k % 5]}.npy`);
      if (npy.dtype !== "float16" || npy.shape[0] !== by1 - by0 || npy.shape[1] !== bw || npy.shape[2] !== 3) throw new Error(`SC: ${dir} layer ${k} shape ${npy.shape} ${npy.dtype}`);
      const d = f16x3to4({ data: sub2d(npy.data, bw, 3, x0, y0, x1, y1) });
      device.queue.writeTexture({ texture: pb, origin: { x: 0, y: 0, z: k } }, d, { bytesPerRow: w * 8, rowsPerImage: h }, [w, h, 1]);
    }
    const one = async (n) => { const a = await rd(`${dir}/${n}.npy`); if (a.shape[0] !== by1 - by0 || a.shape[1] !== bw) throw new Error(`SC: ${n} shape`); return sub2d(toF32(a), bw, 1, x0, y0, x1, y1); };
    const cov = await one("coverage"), db = await one("depth_back"), ramp = await one("ramp"), dp = await one("depth_plate");
    const a = new Float32Array(w * h * 4);
    for (let i = 0; i < w * h; i++) { a[4 * i] = cov[i]; a[4 * i + 1] = db[i]; a[4 * i + 2] = ramp[i]; a[4 * i + 3] = dp[i]; }
    const aux = tex({ size: [w, h], format: "rgba32float", usage: U.TEXTURE_BINDING | U.COPY_DST, label: `sc-aux-${b.name}` });
    device.queue.writeTexture({ texture: aux }, a, { bytesPerRow: w * 16, rowsPerImage: h }, [w, h, 1]);
    await device.queue.onSubmittedWorkDone();
    return { pb, aux, w, h };
  }
  // ---- the probes (per thing: 6 levels, each a 5-layer array)
  const sampler = device.createSampler({ addressModeU: "repeat", addressModeV: "clamp-to-edge", magFilter: "linear", minFilter: "linear" });
  const probes = {};
  async function loadProbe(name) {
    const lv = [];
    for (const lf of LEVEL_FILES) {
      let t = null;
      for (let g = 0; g < 5; g++) {
        const npy = await rd(`${SA}/probe/${name}/${GR[g]}_${lf}.npy`);
        if (npy.dtype !== "float16") throw new Error(`SC: probe ${name} ${lf} dtype ${npy.dtype}`);
        const [h, w] = npy.shape;
        if (!t) t = tex({ size: [w, h, 5], format: "rgba16float", usage: U.TEXTURE_BINDING | U.COPY_DST, label: `sc-probe-${name}-${lf}` });
        device.queue.writeTexture({ texture: t, origin: { x: 0, y: 0, z: g } }, f16x3to4(npy), { bytesPerRow: w * 8, rowsPerImage: h }, [w, h, 1]);
      }
      lv.push(t);
      await device.queue.onSubmittedWorkDone();
    }
    return lv;
  }
  // ---- materials (spec/materials.json, read as SA wrote them)
  const mtArr = new Float32Array(48);
  const mtInfo = {};
  MATS.forEach((m, i) => {
    const n = matsJ[m].named;
    const bc = n["Base Color"], rough = n.Roughness, tr = n["Transmission Weight"] || 0, ior = n.IOR, metal = n.Metallic;
    const crystal = metal < 0.5;
    const lvI = crystal ? 0 : levelOf(rough);
    if (lvI < 0) throw new Error(`SC: no probe level for ${m} roughness ${rough}`);
    mtArr.set([bc[0], bc[1], bc[2], tr], 8 * i);
    mtArr.set([crystal ? 1 : 0, lvI, ior, 0], 8 * i + 4);
    mtInfo[m] = { base: bc.slice(0, 3), rough, transmission: tr, ior, metallic: metal, level: LEVEL_FILES[lvI], kind: crystal ? "crystal" : "metal" };
  });
  st.materials = mtInfo;
  const mtBuf = device.createBuffer({ size: 192, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "sc-mt" });
  device.queue.writeBuffer(mtBuf, 0, mtArr);
  // ---- the geometry per box: per thing a vertex range (pos, normal, body, material: -1 fixed)
  function buildVerts(things) {
    const L = [];
    const ranges = {};
    let nv = 0;
    for (const t of things) {
      const start = nv;
      for (const part of spec.parts) {
        if (part.thing !== t) continue;
        const bi = bodyIdx.get(part.body);
        const mi = part.moving ? MATS.indexOf(part.material) : -1;
        if (part.moving && mi < 0) throw new Error(`SC: moving part ${part.name} material ${part.material}`);
        const V = part.mesh.verts, VN = part.mesh.vnormals, T = part.mesh.tris;
        const smooth = part.smooth === true && VN && VN.length === V.length;
        for (const tr of T) {
          const a = V[tr[0]], b = V[tr[1]], c = V[tr[2]];
          let fn = null;
          if (!smooth) { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; fn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...fn) || 1; fn = fn.map((x) => x / l); }
          for (let k = 0; k < 3; k++) { const p = V[tr[k]], n = smooth ? VN[tr[k]] : fn; L.push(p[0], p[1], p[2], n[0], n[1], n[2], bi, mi); nv++; }
        }
      }
      ranges[t] = [start, nv - start];
    }
    const buf = device.createBuffer({ size: L.length * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, label: "sc-verts" });
    device.queue.writeBuffer(buf, 0, new Float32Array(L));
    st.bytes += L.length * 4;
    return { buf, ranges, nv };
  }
  // ---- pipelines
  const rmod = device.createShaderModule({ code: WGSL_RASTER, label: "sc_raster" });
  const rpipe = await device.createRenderPipelineAsync({ label: "sc_raster", layout: "auto",   // VK: async (VK1)
    vertex: { module: rmod, entryPoint: "vs", buffers: [{ arrayStride: 32, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }, { shaderLocation: 2, offset: 24, format: "float32x2" }] }] },
    fragment: { module: rmod, entryPoint: "fs", targets: [0, 1, 2, 3].map(() => ({ format: "rgba16float" })) },
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" } });
  const smod = device.createShaderModule({ code: WGSL_RESOLVE, label: "sc_resolve" });
  const spipe = await device.createComputePipelineAsync({ label: "sc_resolve", layout: "auto", compute: { module: smod, entryPoint: "cs_resolve" } });   // VK: async (VK1)
  const fpipe = await device.createComputePipelineAsync({ label: "sc_fix", layout: "auto", compute: { module: smod, entryPoint: "cs_fix" } });   // VK: async (VK1)
  const cam = SB.createProps ? null : null;
  const C = spec.camera;
  const nrm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const fw = nrm([C.target[0] - C.eye[0], C.target[1] - C.eye[1], C.target[2] - C.eye[2]]);
  const rt = nrm(cross(fw, C.up || [0, 0, 1])), up = cross(rt, fw);
  const fx = (C.lens_mm / C.sensor_width_mm) * C.resolution[0];
  if (C.resolution[0] !== W || C.resolution[1] !== H) throw new Error("SC: camera resolution");
  // ---- the shared G-buffer, sized to the largest moving rectangle
  let gw = 1, gh = 1;
  for (const b of boxes) if (b.rect) { gw = Math.max(gw, 4 * (b.rect[2] - b.rect[0])); gh = Math.max(gh, 4 * (b.rect[3] - b.rect[1])); }
  const G = { att: [0, 1, 2, 3].map((k) => tex({ size: [gw, gh], format: "rgba16float", usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | (prm.sccmp ? U.COPY_SRC : 0), label: `sc-g${k}` })),   // SC REPAIR: COPY_SRC for --param sccmp only
    depth: tex({ size: [gw, gh], format: "depth32float", usage: U.RENDER_ATTACHMENT, label: "sc-gdepth" }) };
  st.gbuffer = [gw, gh];
  // SC REPAIR (SC4): three shared resolve targets sized to the largest moving rectangle, the vote's pipelines and its counter
  let mw = 1, mh = 1;
  for (const b of boxes) if (b.rect) { mw = Math.max(mw, b.rect[2] - b.rect[0]); mh = Math.max(mh, b.rect[3] - b.rect[1]); }
  const X = [0, 1, 2].map((k) => tex({ size: [mw, mh, 10], format: "rgba32float", usage: U.STORAGE_BINDING | U.TEXTURE_BINDING, label: `sc-x${k}` }));
  const vmod = device.createShaderModule({ code: WGSL_VOTE, label: "sc_vote" });
  const vpipe = await device.createComputePipelineAsync({ label: "sc_vote", layout: "auto", compute: { module: vmod, entryPoint: "cs_vote" } });   // VK: async (VK1)
  const fvpipe = await device.createComputePipelineAsync({ label: "sc_fixvote", layout: "auto", compute: { module: vmod, entryPoint: "cs_fixvote" } });   // VK: async (VK1)
  const voteCnt = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: "sc-vote-cnt" });
  st.votes = { draws: 0, note: "three rasters and resolves per redraw of a moving box; the per-pixel majority kept (SC4, the 780M)" };
  const matBuf = device.createBuffer({ size: NB * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: "sc-mats" });
  const matF = new Float32Array(NB * 16);
  // SD: the crystals' planes (sd_crystal.mjs buildPlanes, the body's frame, room metres) and the forms, in one small storage buffer
  const SDF = { fres: prm.sdfres || SD_FORMS.fres, tint: prm.sdtint || SD_FORMS.tint };
  if (!["exact", "schlick"].includes(SDF.fres) || !["full", "sqrt"].includes(SDF.tint)) throw new Error(`SD: forms ${JSON.stringify(SDF)}`);
  const cryParts = spec.parts.filter((p) => p.moving && (p.material === "quartz" || p.material === "amethyst"));
  const cryArr = new Float32Array(4 * (1 + 21 * cryParts.length));
  cryArr.set([cryParts.length, SDF.fres === "schlick" ? 1 : 0, SDF.tint === "sqrt" ? 1 : 0, NBOUNCE], 0);
  st.crystals = { version: SD_CRYSTAL_VERSION, forms: SDF, bounces: NBOUNCE, parts: [] };
  cryParts.forEach((p, s) => {
    const pl = buildPlanes(p);
    if (pl.length !== 20 || pl.length > 20) throw new Error(`SD: ${p.name} has ${pl.length} planes`);
    cryArr.set([bodyIdx.get(p.body), pl.length, 0, 0], 4 * (1 + 21 * s));
    pl.forEach((q, j) => cryArr.set(q, 4 * (2 + 21 * s + j)));
    st.crystals.parts.push({ name: p.name, body: p.body, bodyIndex: bodyIdx.get(p.body), planes: pl.length });
  });
  const cryBuf = device.createBuffer({ size: cryArr.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: "sd-cry" });
  device.queue.writeBuffer(cryBuf, 0, cryArr);
  st.bytes += cryArr.byteLength;
  const writeMats = (M) => {
    for (const [name, i] of bodyIdx) { const m = M[name]; if (!m) throw new Error("SC: no matrix for " + name); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) matF[i * 16 + c * 4 + r] = m[r][c]; }
    device.queue.writeBuffer(matBuf, 0, matF);
  };
  // ---- per moving box: layers over its rectangle, the original pictures there, the fixed parts' samples, the bind groups
  for (const b of boxes) {
    if (!b.rect) continue;
    const L = await boxLayers(b, b.rect, true);
    Object.assign(b, L);
    b.geo = buildVerts(b.things);
    b.orig = tex({ size: [b.w, b.h, 10], format: "rgba32float", usage: U.TEXTURE_BINDING | U.COPY_DST, label: `sc-orig-${b.name}` });
    b.out = tex({ size: [b.w, b.h, 10], format: "rgba32float", usage: U.STORAGE_BINDING | U.COPY_SRC | (prm.scdiag ? U.TEXTURE_BINDING : 0), label: `sc-out-${b.name}` });   // SC REPAIR: TEXTURE_BINDING for --param scdiag only (its checksums read b.out)
    b.fix4 = tex({ size: [4 * b.w, 4 * b.h], format: "r32uint", usage: U.STORAGE_BINDING | U.TEXTURE_BINDING, label: `sc-fix-${b.name}` });
    b.ru = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: `sc-ru-${b.name}` });
    device.queue.writeBuffer(b.ru, 0, new Float32Array([...C.eye, 0, ...fw, 0, ...rt, 0, ...up, 0, W, H, fx, 0, b.rect[0], b.rect[1], b.rect[2] - b.rect[0], b.rect[3] - b.rect[1]]));
    b.su = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: `sc-su-${b.name}` });
    b.suStatic = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: `sc-su0-${b.name}` });
    device.queue.writeBuffer(b.su, 0, new Int32Array([0, 0, b.w, b.h, 0, 0, 0, 0]));
    device.queue.writeBuffer(b.suStatic, 0, new Int32Array([0, 0, b.w, b.h, 1, 0, 0, 0]));
    b.bg0 = device.createBindGroup({ layout: rpipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b.ru } }, { binding: 1, resource: { buffer: matBuf } }, { binding: 2, resource: b.aux.createView() }, { binding: 3, resource: { buffer: cryBuf } }] });   // SD: binding 3, the crystals
    b.bg1 = {};
    for (const t of b.things) {
      if (!probes[t]) probes[t] = await loadProbe(PROBE_OF[t]);
      b.bg1[t] = device.createBindGroup({ layout: rpipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: mtBuf } }, { binding: 1, resource: sampler },
        ...probes[t].map((pt, k) => ({ binding: 2 + k, resource: pt.createView({ dimension: "2d-array" }) }))] });
    }
    const resEntries = (su) => [{ binding: 0, resource: { buffer: su } }, { binding: 1, resource: b.pb.createView({ dimension: "2d-array" }) }, { binding: 2, resource: b.aux.createView() },
      { binding: 3, resource: b.orig.createView({ dimension: "2d-array" }) }, ...G.att.map((t, k) => ({ binding: 4 + k, resource: t.createView() })),
      { binding: 8, resource: b.fix4.createView() }, { binding: 9, resource: b.out.createView({ dimension: "2d-array" }) }];
    b.bgRes = device.createBindGroup({ layout: spipe.getBindGroupLayout(0), entries: resEntries(b.su) });
    b.bgResX = X.map((x) => device.createBindGroup({ layout: spipe.getBindGroupLayout(0), entries: [...resEntries(b.su).slice(0, 9), { binding: 9, resource: x.createView({ dimension: "2d-array" }) }] }));   // SC REPAIR
    b.vu = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: `sc-vu-${b.name}` });   // SC REPAIR
    device.queue.writeBuffer(b.vu, 0, new Int32Array([b.w, b.h, 0, 0]));
    b.bgVote = device.createBindGroup({ layout: vpipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b.vu } }, ...X.map((x, i) => ({ binding: 1 + i, resource: x.createView({ dimension: "2d-array" }) })),
      { binding: 4, resource: b.out.createView({ dimension: "2d-array" }) }, { binding: 5, resource: { buffer: voteCnt } }] });   // SC REPAIR
    b.bgFix = device.createBindGroup({ layout: fpipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b.su } }, { binding: 1, resource: G.att[0].createView() }, { binding: 2, resource: b.fix4.createView() }] });
  }
  // ---- the encoders
  const raster = (enc, b, withMoving) => {
    const vw = 4 * b.w, vh = 4 * b.h;
    const rp = enc.beginRenderPass({ label: "sc_raster", colorAttachments: G.att.map((t) => ({ view: t.createView(), loadOp: "clear", clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: "store" })),
      depthStencilAttachment: { view: G.depth.createView(), depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "discard" } });
    rp.setPipeline(rpipe); rp.setViewport(0, 0, vw, vh, 0, 1); rp.setScissorRect(0, 0, vw, vh);
    rp.setBindGroup(0, b.bg0); rp.setVertexBuffer(0, b.geo.buf);
    for (const t of b.things) { rp.setBindGroup(1, b.bg1[t]); const [s, n] = b.geo.ranges[t]; rp.draw(n, 1, s, 0); }
    rp.end();
    st.passes++;
  };
  const copyOut = (enc, b) => {
    for (let g = 0; g < 5; g++) {
      enc.copyTextureToTexture({ texture: b.out, origin: { x: 0, y: 0, z: g } }, { texture: still.full[GR[g]], origin: { x: b.rect[0], y: b.rect[1], z: 0 } }, [b.w, b.h, 1]);
      enc.copyTextureToTexture({ texture: b.out, origin: { x: 0, y: 0, z: 5 + g } }, { texture: still.base[GR[g]], origin: { x: b.rect[0], y: b.rect[1], z: 0 } }, [b.w, b.h, 1]);
    }
  };
  const resolve = (enc, b) => { const cp = enc.beginComputePass({ label: "sc_resolve" }); cp.setPipeline(spipe); cp.setBindGroup(0, b.bgRes); cp.dispatchWorkgroups(Math.ceil(b.w / 8), Math.ceil(b.h / 8)); cp.end(); copyOut(enc, b); st.passes++; };
  // the box's moving parts at matrices M (all bodies)
  // SC REPAIR (SC4): three rasters, each resolved into X[i], the per-pixel majority into b.out, then the copy into the page's pictures
  const encodeBox = (enc, b) => {
    for (let i = 0; i < 3; i++) {
      raster(enc, b, true);
      const cp = enc.beginComputePass({ label: "sc_resolve" }); cp.setPipeline(spipe); cp.setBindGroup(0, b.bgResX[i]); cp.dispatchWorkgroups(Math.ceil(b.w / 8), Math.ceil(b.h / 8)); cp.end();
      st.passes++;
    }
    const cv = enc.beginComputePass({ label: "sc_vote" }); cv.setPipeline(vpipe); cv.setBindGroup(0, b.bgVote); cv.dispatchWorkgroups(Math.ceil(b.w / 8), Math.ceil(b.h / 8)); cv.end();
    copyOut(enc, b); st.passes++; st.votes.draws++;
  };

  // ---- SC4 DIAGNOSIS ONLY (--param scdiag=K, never on a gate's line): every redraw of a box is made K times more in a command
  // buffer of its own, submitted before the frame's (the same matrices), and an order-free checksum (sum and xor of a hash of every
  // texel's bits and place) is taken of the raster's four targets and of the resolve's output each time; a redraw whose K checksums
  // are not all the same is recorded in st.diag. The frame's own drawing is the normal one, encoded after.
  const DIAG_K = prm.scdiag ? Number(prm.scdiag) : 0;
  let D = null;
  if (DIAG_K > 0) {
    const code = /* wgsl */ `
struct CU { w: u32, h: u32, layers: u32, pad: u32, }
@group(0) @binding(0) var src: texture_2d_array<f32>;
@group(0) @binding(1) var<storage, read_write> acc: array<atomic<u32>, 2>;
@group(0) @binding(2) var<uniform> cu: CU;
@compute @workgroup_size(8, 8) fn cs_sum(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= cu.w || gid.y >= cu.h) { return; }
  for (var l = 0u; l < cu.layers; l++) {
    let b = bitcast<vec4u>(textureLoad(src, vec2i(gid.xy), i32(l), 0));
    var h = (gid.x * 73856093u) ^ (gid.y * 19349663u) ^ (l * 83492791u);
    h = (h ^ b.x) * 0x9E3779B1u; h = (h ^ b.y) * 0x85EBCA77u; h = (h ^ b.z) * 0xC2B2AE3Du; h = (h ^ b.w) * 0x27D4EB2Fu;
    atomicAdd(&acc[0], h); atomicXor(&acc[1], h ^ (h >> 15u));
  }
}`;
    const pipe = await device.createComputePipelineAsync({ label: "sc_diag", layout: "auto",   /* VK: async (VK1) */ compute: { module: device.createShaderModule({ code, label: "sc_diag" }), entryPoint: "cs_sum" } });
    const NS = DIAG_K * 5;
    const acc = device.createBuffer({ size: NS * 256, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: "sc-diag-acc" });
    D = { pipe, acc, NS, bgs: new Map(), us: new Map(), pending: 0 };
    st.diag = { K: DIAG_K, redraws: 0, read: 0, mismatches: 0, byTarget: [0, 0, 0, 0, 0], list: [] };
  }
  const diagSum = (enc, b, view, w, h, layers, slot) => {
    const key = `${b.name}:${slot}:${layers}`;
    if (!D.bgs.has(key)) {
      const u = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "sc-diag-u" });
      device.queue.writeBuffer(u, 0, new Uint32Array([w, h, layers, 0]));
      D.bgs.set(key, device.createBindGroup({ layout: D.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }, { binding: 1, resource: { buffer: D.acc, offset: slot * 256, size: 8 } }, { binding: 2, resource: { buffer: u } }] }));
    }
    const cp = enc.beginComputePass({ label: "sc_diag" }); cp.setPipeline(D.pipe); cp.setBindGroup(0, D.bgs.get(key)); cp.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); cp.end();
  };
  // --param sccmp=K (SC4 diagnosis only): the box rastered K times in one command buffer; the first raster's four targets kept, each
  // later raster compared with them sample by sample; up to 64 differing samples recorded (rep, sample x y in the 4x target, target,
  // both values' float32 bits)
  const CMP_K = prm.sccmp ? Number(prm.sccmp) : 0;
  let DC = null;
  if (CMP_K > 1) {
    const code = /* wgsl */ `
struct CU { w: u32, h: u32, k: u32, pad: u32, }
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var n0: texture_2d<f32>;
@group(0) @binding(2) var n1: texture_2d<f32>;
@group(0) @binding(3) var n2: texture_2d<f32>;
@group(0) @binding(4) var n3: texture_2d<f32>;
@group(0) @binding(5) var s0: texture_2d<f32>;
@group(0) @binding(6) var s1: texture_2d<f32>;
@group(0) @binding(7) var s2: texture_2d<f32>;
@group(0) @binding(8) var s3: texture_2d<f32>;
@group(0) @binding(9) var<storage, read_write> out: array<atomic<u32>>;
fn rec(q: vec2i, a: u32, x: vec4f, y: vec4f) {
  let bx = bitcast<vec4u>(x); let by = bitcast<vec4u>(y);
  if (all(bx == by)) { return; }
  let i = atomicAdd(&out[0], 1u);
  if (i >= 64u) { return; }
  let o = 1u + i * 12u;
  atomicStore(&out[o], cu.k); atomicStore(&out[o + 1u], u32(q.x)); atomicStore(&out[o + 2u], u32(q.y)); atomicStore(&out[o + 3u], a);
  for (var c = 0u; c < 4u; c++) { atomicStore(&out[o + 4u + c], by[c]); atomicStore(&out[o + 8u + c], bx[c]); }
}
@compute @workgroup_size(8, 8) fn cs_cmp(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= cu.w || gid.y >= cu.h) { return; }
  let q = vec2i(gid.xy);
  rec(q, 0u, textureLoad(n0, q, 0), textureLoad(s0, q, 0));
  rec(q, 1u, textureLoad(n1, q, 0), textureLoad(s1, q, 0));
  rec(q, 2u, textureLoad(n2, q, 0), textureLoad(s2, q, 0));
  rec(q, 3u, textureLoad(n3, q, 0), textureLoad(s3, q, 0));
}`;
    const pipe = await device.createComputePipelineAsync({ label: "sc_cmp", layout: "auto",   /* VK: async (VK1) */ compute: { module: device.createShaderModule({ code, label: "sc_cmp" }), entryPoint: "cs_cmp" } });
    const S = G.att.map((t, k) => device.createTexture({ size: [gw, gh], format: "rgba16float", usage: U.COPY_DST | U.TEXTURE_BINDING, label: `sc-cmp-s${k}` }));
    const buf = device.createBuffer({ size: (1 + 64 * 12) * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: "sc-cmp-out" });
    DC = { pipe, S, buf, bgs: new Map() };
    st.cmp = { K: CMP_K, redraws: 0, read: 0, withDiff: 0, list: [] };
  }
  function diagCmp(b, tag) {
    const vw = 4 * b.w, vh = 4 * b.h;
    const enc = device.createCommandEncoder({ label: "sc-cmp" });
    enc.clearBuffer(DC.buf);
    raster(enc, b, true);
    for (let a = 0; a < 4; a++) enc.copyTextureToTexture({ texture: G.att[a] }, { texture: DC.S[a] }, [vw, vh, 1]);
    for (let k = 1; k < CMP_K; k++) {
      raster(enc, b, true);
      const key = `${b.name}:${k}`;
      if (!DC.bgs.has(key)) {
        const u = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "sc-cmp-u" });
        device.queue.writeBuffer(u, 0, new Uint32Array([vw, vh, k, 0]));
        DC.bgs.set(key, device.createBindGroup({ layout: DC.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: u } },
          ...G.att.map((t, i) => ({ binding: 1 + i, resource: t.createView() })), ...DC.S.map((t, i) => ({ binding: 5 + i, resource: t.createView() })), { binding: 9, resource: { buffer: DC.buf } }] }));
      }
      const cp = enc.beginComputePass({ label: "sc_cmp" }); cp.setPipeline(DC.pipe); cp.setBindGroup(0, DC.bgs.get(key)); cp.dispatchWorkgroups(Math.ceil(vw / 8), Math.ceil(vh / 8)); cp.end();
    }
    const mb = device.createBuffer({ size: (1 + 64 * 12) * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "sc-cmp-map" });
    enc.copyBufferToBuffer(DC.buf, 0, mb, 0, (1 + 64 * 12) * 4);
    device.queue.submit([enc.finish()]);
    st.cmp.redraws++;
    mb.mapAsync(GPUMapMode.READ).then(() => {
      const u = new Uint32Array(mb.getMappedRange().slice(0)); mb.unmap(); mb.destroy(); st.cmp.read++;
      if (u[0] === 0) return;
      st.cmp.withDiff++;
      const f32 = new Float32Array(u.buffer);
      const e = { redraw: tag, box: b.name, samplesDiffer: u[0], samples: [] };
      for (let i = 0; i < Math.min(64, u[0]); i++) { const o = 1 + i * 12; e.samples.push({ k: u[o], sx: u[o + 1], sy: u[o + 2], att: u[o + 3], first: Array.from(f32.subarray(o + 4, o + 8)), now: Array.from(f32.subarray(o + 8, o + 12)), firstBits: Array.from(u.subarray(o + 4, o + 8)).map((v) => v.toString(16)), nowBits: Array.from(u.subarray(o + 8, o + 12)).map((v) => v.toString(16)) }); }
      if (st.cmp.list.length < 100) st.cmp.list.push(e);
    });
  }
  function diagBox(b, tag) {
    if (!b.diagViews) b.diagViews = { att: G.att.map((t) => t.createView({ dimension: "2d-array" })), out: b.out.createView({ dimension: "2d-array" }) };
    const enc = device.createCommandEncoder({ label: "sc-diag" });
    enc.clearBuffer(D.acc);
    for (let k = 0; k < DIAG_K; k++) {
      raster(enc, b, true);
      for (let a = 0; a < 4; a++) diagSum(enc, b, b.diagViews.att[a], 4 * b.w, 4 * b.h, 1, 5 * k + a);
      const cp = enc.beginComputePass({ label: "sc_resolve_diag" }); cp.setPipeline(spipe); cp.setBindGroup(0, b.bgRes); cp.dispatchWorkgroups(Math.ceil(b.w / 8), Math.ceil(b.h / 8)); cp.end();
      diagSum(enc, b, b.diagViews.out, b.w, b.h, 10, 5 * k + 4);
    }
    const mb = device.createBuffer({ size: D.NS * 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "sc-diag-map" });
    enc.copyBufferToBuffer(D.acc, 0, mb, 0, D.NS * 256);
    device.queue.submit([enc.finish()]);
    st.diag.redraws++; D.pending++;
    mb.mapAsync(GPUMapMode.READ).then(() => {
      const u = new Uint32Array(mb.getMappedRange().slice(0));
      mb.unmap(); mb.destroy(); D.pending--; st.diag.read++;
      const bad = [];
      for (let a = 0; a < 5; a++) {
        const vals = new Set();
        for (let k = 0; k < DIAG_K; k++) vals.add(u[(5 * k + a) * 64] + ":" + u[(5 * k + a) * 64 + 1]);
        if (vals.size > 1) { bad.push({ target: ["att0", "att1", "att2", "att3", "out"][a], distinct: vals.size, vals: [...vals] }); st.diag.byTarget[a]++; }
      }
      if (bad.length) { st.diag.mismatches++; if (st.diag.list.length < 300) st.diag.list.push({ redraw: tag, box: b.name, bad }); }
    });
  }
  // --param scdiag=1: in the frame's own encoder, after the box is drawn: the checksum of its output (b.out, 10 layers) and of the
  // page's still picture there (still.full, 5 groups) as the frame leaves them; read after the frame (diagImage)
  let diagPend = null;
  function diagOwn(enc, bx) {
    enc.clearBuffer(D.acc);
    const names = [];
    let slot = 0;
    for (const b of bx) {
      if (!b.diagOut) b.diagOut = b.out.createView({ dimension: "2d-array" });
      diagSum(enc, b, b.diagOut, b.w, b.h, 10, slot++); names.push(b.name + ":out");
      // still.full over the rectangle: the checksum shader reads from the view's origin, so the rectangle's own copy is summed
      // (b.out's layers 0..4 are what copyOut wrote there; a second sum of the texture itself would need an offset: not taken)
    }
    const mb = device.createBuffer({ size: D.NS * 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "sc-diag-map" });
    enc.copyBufferToBuffer(D.acc, 0, mb, 0, D.NS * 256);
    diagPend = { mb, names, fVer };
  }
  // after the frame (the page calls it with the frame's 8-bit picture): the pending checksums, sha256 of the regions, and the
  // armillary's moving rectangle of the picture written as raw RGB (scdiag/a_<p>.bin)
  async function diagImage(p, img, regs) {
    if (!D || DIAG_K !== 1) return;
    const rec = { p };
    if (diagPend) {
      const { mb, names } = diagPend; diagPend = null;
      await mb.mapAsync(GPUMapMode.READ);
      const u = new Uint32Array(mb.getMappedRange().slice(0)); mb.unmap(); mb.destroy();
      rec.sums = names.map((n, i) => `${n}=${u[i * 64].toString(16)}:${u[i * 64 + 1].toString(16)}`);
    }
    const crop = (r) => { const [x0, y0, x1, y1] = r, w = x1 - x0, o = new Uint8Array(w * (y1 - y0) * 3); for (let y = y0; y < y1; y++) o.set(img.subarray((y * W + x0) * 3, (y * W + x1) * 3), (y - y0) * w * 3); return o; };
    rec.regs = {};
    for (const b of boxes) rec.regs[b.name] = await sha256(crop(b.box));
    if (regs.zc) rec.regs.zc = await sha256(crop(regs.zc));
    if (regs.clk) rec.regs.clk = await sha256(crop(regs.clk));
    const arm = boxes.find((b) => b.name === "armillary");
    if (arm && arm.rect) { const c = crop(arm.rect); rec.armRect = arm.rect; rec.armSha = (await window.runner.write(`scdiag/a_${String(p).padStart(4, "0")}.bin`, c)).sha256; }
    st.diag.frames = st.diag.frames || [];
    st.diag.frames.push(rec);
  }

  // ---- START-UP (before anything reads the still pictures): the static write of every box, then the moving rectangles at the start pose
  async function startup(startMats) {
    // the original pictures over the moving rectangles
    { const enc = device.createCommandEncoder({ label: "sc-orig" });
      for (const b of boxes) if (b.rect) for (let g = 0; g < 5; g++) {
        enc.copyTextureToTexture({ texture: still.full[GR[g]], origin: { x: b.rect[0], y: b.rect[1], z: 0 } }, { texture: b.orig, origin: { x: 0, y: 0, z: g } }, [b.w, b.h, 1]);
        enc.copyTextureToTexture({ texture: still.base[GR[g]], origin: { x: b.rect[0], y: b.rect[1], z: 0 } }, { texture: b.orig, origin: { x: 0, y: 0, z: 5 + g } }, [b.w, b.h, 1]);
      }
      device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); }
    // every whole box: C = P (one box at a time; its layers, the original and the output made for it and dropped)
    for (const b of boxes) {
      const L = await boxLayers(b, b.box, true);
      const w = L.w, h = L.h;
      const orig = device.createTexture({ size: [w, h, 10], format: "rgba32float", usage: U.TEXTURE_BINDING | U.COPY_DST, label: "sc-orig-box" });
      const out = device.createTexture({ size: [w, h, 10], format: "rgba32float", usage: U.STORAGE_BINDING | U.COPY_SRC, label: "sc-out-box" });
      const fixDummy = device.createTexture({ size: [1, 1], format: "r32uint", usage: U.TEXTURE_BINDING, label: "sc-fix-dummy" });
      const su = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(su, 0, new Int32Array([0, 0, w, h, 1, 0, 0, 0]));
      const bg = device.createBindGroup({ layout: spipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: su } }, { binding: 1, resource: L.pb.createView({ dimension: "2d-array" }) }, { binding: 2, resource: L.aux.createView() },
        { binding: 3, resource: orig.createView({ dimension: "2d-array" }) }, ...G.att.map((t, k) => ({ binding: 4 + k, resource: t.createView() })),
        { binding: 8, resource: fixDummy.createView() }, { binding: 9, resource: out.createView({ dimension: "2d-array" }) }] });
      const enc = device.createCommandEncoder({ label: "sc-static" });
      for (let g = 0; g < 5; g++) {
        enc.copyTextureToTexture({ texture: still.full[GR[g]], origin: { x: b.box[0], y: b.box[1], z: 0 } }, { texture: orig, origin: { x: 0, y: 0, z: g } }, [w, h, 1]);
        enc.copyTextureToTexture({ texture: still.base[GR[g]], origin: { x: b.box[0], y: b.box[1], z: 0 } }, { texture: orig, origin: { x: 0, y: 0, z: 5 + g } }, [w, h, 1]);
      }
      const cp = enc.beginComputePass({ label: "sc_static" }); cp.setPipeline(spipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); cp.end();
      for (let g = 0; g < 5; g++) {
        enc.copyTextureToTexture({ texture: out, origin: { x: 0, y: 0, z: g } }, { texture: still.full[GR[g]], origin: { x: b.box[0], y: b.box[1], z: 0 } }, [w, h, 1]);
        enc.copyTextureToTexture({ texture: out, origin: { x: 0, y: 0, z: 5 + g } }, { texture: still.base[GR[g]], origin: { x: b.box[0], y: b.box[1], z: 0 } }, [w, h, 1]);
      }
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      for (const t of [orig, out, fixDummy, L.pb, L.aux]) t.destroy();
      st.bytes -= w * h * (10 * 8 + 16);
    }
    // the fixed parts' samples (the raster with the fixed parts alone: the moving parts' bodies sent far behind the camera)
    const farM = {}; for (const [name] of bodyIdx) farM[name] = [[0, 0, 0, -1e6], [0, 0, 0, -1e6], [0, 0, 0, -1e6], [0, 0, 0, 1]];
    for (const b of boxes) {
      if (!b.rect) continue;
      const Mx = {}; for (const [name] of bodyIdx) { const bd = spec.bodies[bodyIdx.get(name)]; Mx[name] = bd.moves ? farM[name] : startMats[name]; }
      writeMats(Mx);
      // SC REPAIR (SC4): three rasters of the fixed parts, each into its own flags, the per-sample majority into b.fix4
      const FT = [0, 1, 2].map((k) => device.createTexture({ size: [4 * b.w, 4 * b.h], format: "r32uint", usage: U.STORAGE_BINDING | U.TEXTURE_BINDING, label: `sc-fixt${k}` }));
      const enc = device.createCommandEncoder({ label: "sc-fix" });
      for (let k = 0; k < 3; k++) {
        raster(enc, b, false);
        const bgF = device.createBindGroup({ layout: fpipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b.su } }, { binding: 1, resource: G.att[0].createView() }, { binding: 2, resource: FT[k].createView() }] });
        const cp = enc.beginComputePass({ label: "sc_fix" }); cp.setPipeline(fpipe); cp.setBindGroup(0, bgF); cp.dispatchWorkgroups(Math.ceil(4 * b.w / 8), Math.ceil(4 * b.h / 8)); cp.end();
      }
      const fu = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "sc-fvu" });
      device.queue.writeBuffer(fu, 0, new Int32Array([4 * b.w, 4 * b.h, 0, 0]));
      const bgV = device.createBindGroup({ layout: fvpipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: fu } }, ...FT.map((f, i) => ({ binding: 1 + i, resource: f.createView() })), { binding: 4, resource: b.fix4.createView() }, { binding: 5, resource: { buffer: voteCnt } }] });
      const cv = enc.beginComputePass({ label: "sc_fixvote" }); cv.setPipeline(fvpipe); cv.setBindGroup(0, bgV); cv.dispatchWorkgroups(Math.ceil(4 * b.w / 8), Math.ceil(4 * b.h / 8)); cv.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      for (const f of FT) f.destroy();
      fu.destroy();
    }
    // the moving rectangles at the start pose
    writeMats(startMats);
    const enc = device.createCommandEncoder({ label: "sc-start" });
    for (const b of boxes) if (b.rect) encodeBox(enc, b);
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    if (prm.scdump === "1") await dumpBoxes();   // SC REPAIR (SC7 per group in linear light): a REPORT's data, never on a gate's line
  }
  // SC REPAIR (SC7): the page's still pictures (still.full, per light group, linear, rgba32float) over every box with moving things as
  // they stand after start-up (with proppose: SA's pose), written raw (scdump/<box>_<group>.f32: rows of w RGBA float32, no padding)
  // with scdump/index.json (box, w, h). Read once, after start-up; nothing of the frame changes.
  async function dumpBoxes() {
    const index = [];
    for (const b of boxes) {
      if (!b.rect) continue;
      const [x0, y0, x1, y1] = b.box, w = x1 - x0, h = y1 - y0, bpr = Math.ceil(w * 16 / 256) * 256;
      for (const g of GR) {
        const buf = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "sc-dump" });
        const enc = device.createCommandEncoder({ label: "sc-dump" });
        enc.copyTextureToBuffer({ texture: still.full[g], origin: { x: x0, y: y0, z: 0 } }, { buffer: buf, bytesPerRow: bpr, rowsPerImage: h }, [w, h, 1]);
        device.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        const src = new Uint8Array(buf.getMappedRange()), o = new Uint8Array(w * h * 16);
        for (let y = 0; y < h; y++) o.set(src.subarray(y * bpr, y * bpr + w * 16), y * w * 16);
        buf.unmap(); buf.destroy();
        const r = await window.runner.write(`scdump/${b.name}_${g}.f32`, o);
        index.push({ box: b.name, group: g, xywh: [x0, y0, w, h], sha256: r.sha256 });
      }
    }
    await window.runner.write("scdump/index.json", new TextEncoder().encode(JSON.stringify(index, null, 1)));
    st.dumped = index.length;
  }

  // ---- the HOLD0 patch (made once the page's region textures exist)
  let HP = null;
  async function setHold({ lut, LO, HI, region, regTex, COV_LO, VT }) {   // VK: async (VK1)
    const mod = device.createShaderModule({ code: holdWgsl(VT, COV_LO.toFixed(8)), label: "sc_hold" });
    const pipe = await device.createComputePipelineAsync({ label: "sc_hold", layout: "auto", compute: { module: mod, entryPoint: "cs_hold" } });   // VK: async (VK1)
    HP = { pipe, region, lut, LO, HI, bgs: new Map(), u: [] };
    HP.bg = (target, i) => {
      const key = target.label + ":" + i;
      if (!HP.bgs.has(key)) {
        HP.u[i] = HP.u[i] || device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "sc-hold-u" });
        HP.bgs.set(key, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: HP.u[i] } }, { binding: 1, resource: lut.tex.createView({ dimension: "3d" }) },
          ...GR.map((g, k) => ({ binding: 2 + k, resource: still.full[g].createView() })), { binding: 7, resource: regTex.createView({ dimension: "2d-array" }) }, { binding: 8, resource: target.createView() }] }));
      }
      return HP.bgs.get(key);
    };
  }
  // the moving rectangles drawn again since start (their boxes), and HOLD0's version
  const ever = new Set();
  let fVer = 0, holdVer = 0;
  const S = { fVer: () => fVer, holdVer: () => holdVer };
  function encodeHold(enc, target, c15) {
    if (holdVer === fVer || !ever.size) { holdVer = fVer; return false; }
    if (!HP) throw new Error("SC: setHold not called");
    let i = 0;
    for (const b of boxes) {
      if (!ever.has(b)) continue;
      const a = new Float32Array(32), ai = new Int32Array(a.buffer);
      for (let g = 0; g < 5; g++) a.set([c15[3 * g], c15[3 * g + 1], c15[3 * g + 2], 0], 4 * g);
      a.set([HP.LO, HP.HI, HP.lut.N, 0], 20);
      ai.set(b.rect, 24); ai.set(HP.region, 28);
      const bg = HP.bg(target, i);
      device.queue.writeBuffer(HP.u[i], 0, a);
      const cp = enc.beginComputePass({ label: "sc_hold" }); cp.setPipeline(HP.pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil(b.w / 8), Math.ceil(b.h / 8)); cp.end();
      i++;
    }
    holdVer = fVer; st.holdPatches++;
    return true;
  }
  return {
    async readVotes() {   // SC REPAIR (SC4): how often the majority had to choose (pixels whose first two resolves differed; samples of the fixed parts' flags)
      const mb = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "sc-vote-map" });
      const enc = device.createCommandEncoder({ label: "sc-vote-read" }); enc.copyBufferToBuffer(voteCnt, 0, mb, 0, 16); device.queue.submit([enc.finish()]);
      await mb.mapAsync(GPUMapMode.READ); const u = new Uint32Array(mb.getMappedRange().slice(0)); mb.unmap(); mb.destroy();
      st.votes.pixelsSettledByTheThird = u[1]; st.votes.pixelsAllThreeDiffer = u[2]; st.votes.fixSamplesNotUnanimous = u[3];
    },
    spec, SB, POSE, boxes, thingBox, st, startup, setHold, encodeHold, S, diagImage,   // SC REPAIR: diagImage (--param scdiag=1 only)
    // the boxes of the things in `dirty` drawn again at matrices M (encoded in the frame's own encoder, before its passes)
    encodeDirty(enc, dirty, M) {
      if (!dirty.size) return false;
      writeMats(M);
      const bx = new Set(); for (const t of dirty) bx.add(thingBox[t]);
      if (DC) for (const b of bx) diagCmp(b, fVer);   // SC4 diagnosis only (--param sccmp=K)
      if (D && DIAG_K > 1) for (const b of bx) diagBox(b, fVer);   // SC4 diagnosis only (--param scdiag=K, K > 1)
      for (const b of bx) { encodeBox(enc, b); ever.add(b); }
      if (D && DIAG_K === 1) diagOwn(enc, bx);   // SC4 diagnosis only (--param scdiag=1): the frame's own output, checksummed
      fVer++; st.redraws++;
      return true;
    },
    markHoldStale() { if (ever.size) holdVer = -1; },   // a remake made HOLD0 again from the kept groups (the start pose inside the region)
    markHoldFresh() { holdVer = fVer; },   // HOLD0 copied from out8 (frame 0)
    rectOf: (t) => thingBox[t].rect,
  };
}
