// JOB L4a, unit WA: A CHANGED COPY of qb_levels/rib_qb.mjs (sha256 in wa_weights/copies.json). Changed, marked "WA": the ribbons' vertex colour
//  takes a colour per group: setWeights(w) takes fifteen numbers (or five scalars, used as (s, s, s)); the vertex shader multiplies by
//  (colour_g * gain) per channel where it multiplied by (w_g * gain): at five scalars the same IEEE products. The colours ride in new
//  uniform slots c0..c4 appended to RU (U_BYTES 496 -> 576); the old w / w4 slots keep the first channel and are read by nothing.
// JOB L3o, unit QB: A COPY of lb_ribbon/rib_lb.mjs (qb_levels/copies.json). Changed, marked "QB": rc_filter with a weight table (setRct(1); off by default = LB's text).
// JOB L3k, unit LB: A CHANGED COPY of rc_draw/rib_rc.mjs (sha256 in lb_ribbon/copies.json). Changes marked LB:
//  LB-a the edge over hair: encodeColor runs BEFORE the strands (the strand renderer calls it first); rb_depth writes the ribbons'
//       depth only where the filtered coverage is >= DEPTH_COV (0.999), so hair behind a partly covered pixel is drawn and then
//       dimmed by (1 - coverage) in the strand pass; the filter also writes ribZ (r32float over the region): the nearest ribbon
//       depth (reverse z, near / view depth) over the pixel's own fine samples (msD is stored and read), 0 where none.
//  LB-b the shade: lb_blur (compute) over the fine box grown by the kernel's reach writes ribM layer 2 = (tent-blurred coverage now,
//       the same at rest (restTex, kept once by encodeKeepRest after the rest draw), 0, 0); the compose turns it into a per-group shade.
//  LB-c metal: per vertex a metallic value (lb_ribbon/prep/metal.npy, the ORM texture's B averaged over the vertex's corners); the
//       light's SH term is (1 - m) SH(n) + m SH(reflect(-v, n)) (the sun's direct term and the transmittances unchanged).
//  LB-d the fade: the stored frame's weight is a STATE per place pixel (wst), advanced only by encodeStep (once per simulation frame:
//       cs_trav, then cs_wstep: w = prev + clamp(target - prev, -rate, rate), target = RC's clamp(1 - travel / 1.5)), initialised to 1;
//       a draw (encodeCompute's cs_w) only writes the state into ribM layer 1, so redraws never advance it. rate >= 1: RC's weight.
//  LB REPAIR (round 2) LB-e the contact shade: a static map P over the region (r32float T.prox, 1 by default; setProx(Float32Array
//       RW x RH), lb_ribbon/prep/prox_<lam>.npy = exp(-max(gap, 0) / lam), gap = the still scene's depth behind minus the ribbons' rest
//       depth near the pixel) is copied by lb_blur into ribM layer 2 .z; the compose multiplies the shade by P at the receiving pixel.
// JOB L3h, unit RC: THE RIBBONS DRAWN AS THE RENDER SAMPLES THEM. A CHANGED COPY of rb_draw/rib_gpu.mjs (sha256 in rc_draw/copies.json).
// The light (rb_vlight: GA's bake, the sun's visibility, the hair's shadow, per vertex), RB's gains, the stored frame's weight (rb_w)
// and the ribbons' depth into the strands' depth (rb_depth) are RB's, unchanged. Changed, marked RC:
//  RC-1 the normal (rc_vnorm, replaces RB's rb_vnorm + four rb_vsmooth steps): each ribbon vertex has the SCENE's vertex normal
//       (fa_frame/export/tie_mesh.npz vnormal, rc_draw/prep/vnorm.npy) turned by the cloth's own frame at the vertex's binding:
//       a strip vertex (mode 1) by R = F_now F_rest^T with F = (n(u, v), dP/du) at its (u, v) on its side's node grid (the cloth's
//       node normals and bilinear grid, as cs_bind's G1 reads them), a charm vertex (mode 2) by its end frame's turn (cs_bind's
//       E2 frame); a frozen strip vertex (u < 0) keeps the scene's normal; a vertex where the scene has it (tpos == co32 bit for
//       bit) has exactly the scene's normal. Then turned to face the camera, as RB did. The travel is RB's.
//       Also counted every frame (into cnt, read by the test): vertices projected inside the region but outside the fine
//       target's box (cut off; must stay 0), and vertices with a non-finite position.
//  RC-2 the colour (rc_color, replaces RB's region-sized 4x pass shaded once per pixel): a FINE target over the box the ribbons can
//       reach (prep/reach.json), S = 6 target pixels per page pixel per axis, each with 4x MSAA (the standard sample positions),
//       so 144 samples per page pixel on a rotated grid (tools/sim_edge.py: S = 4 left 2 % of straight-edge pixels over 0.05 from
//       the exact filtered coverage, S = 6 none, largest 0.049); every sample SHADED AT ITS OWN POSITION (@interpolate(perspective,
//       sample)): the albedo (level 0, bilinear, repeat, sRGB decoded) at the sample's uv times the interpolated vertex colour
//       (colour = albedo x sum_g w_g gain[g][part] factor[v][g] L_g[v]), so no value is extrapolated off a triangle and none
//       can be negative. A STATIC sample depth is made once: the scene behind the tie per page pixel (prep/static_depth.npy:
//       RB's still depth with T's pixels given BASE's depth) and T's own triangles drawn exactly at the samples (prep/t_idx.npy,
//       the scene positions co32); each sample of a ribbon's fragment is dropped unless its depth (near / its perspective-
//       interpolated view depth) is greater than the static depth of that sample; the ribbons' own order is a depth cleared
//       each frame. Then rc_filter (compute) over the ribbons' live box (rc_vnorm's projected vertices, grown 3 px) united with
//       the last frame's (so a pixel the ribbons left is written 0): each page pixel of the box takes
//       the Blackman-Harris filter of width 1.5 px (the frame's: fa_frame/runs/full/pa_log.jsonl) over the samples within
//       0.75 px of its centre, weights normalised: premultiplied colour and coverage into ribM layer 0. A value that is not
//       finite is written as 0 (none is expected).
//  RC-3 a factor per vertex, group and channel (setFactors, [nV, 5, 4] float32; 1 by default), fitted at rest by
//       rc_draw/tools/rc_fit.py, applied in the colour pass only: the light read back (vl) stays the live model's raw light.
import { WGSL_CAMERA } from "/live/gpu/camera.mjs";

export const RIB_VERSION = "l3k-lb-rib-1";
export const DEPTH_COV = 0.999;   // LB-a
export const RIB_TAU_PX = 1.5;
export const FINE_S = 6;
// the scene's filter_width is 1.5 (Blackman-Harris); the support used is 3.0 px, twice the width, as measured against FULL's ribbon
// edges in rc_draw/work/s1_filter.json (edge within 8: 0.40 at 1.5, 0.55 at 3.0; 10-90 % widths match FULL at 3.0)
export const FILTER_WIDTH = 3.0;
const MS_POS = [[0.375, 0.125], [0.875, 0.375], [0.125, 0.625], [0.625, 0.875]];   // WebGPU's standard 4x sample positions
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO = (() => {
  const v = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) { v.push([0, a, b * PHI], [a, b * PHI, 0], [b * PHI, 0, a]); }
  return v.map((p) => { const n = Math.hypot(...p); return p.map((x) => x / n); });
})();

const WGSL_U = /* wgsl */ `
${WGSL_CAMERA}
struct RU {
  cam: Camera,
  reg: vec4f,     // x0, y0, region w, region h
  prm: vec4f,     // fx, tau px, nV, nPix
  eye: vec4f,     // camera eye xyz
  oD: vec4f,      // density grid origin xyz, spacing h
  dD: vec4u,      // density grid dims, steps
  lp: vec4f,      // kappa, m, msun, step growth
  toSun: vec4f,   // xyz, lift (m)
  sunE: vec4f,    // E_sun / pi rgb
  oP: vec4f,      // probe grid origin, spacing
  dP: vec4u,      // probe grid dims
  oS: vec4f,      // sun visibility grid origin, spacing
  dS: vec4u,      // sun grid dims
  w: vec4f,       // group weights sun, sky, lamp, screen
  w4: vec4f,      // ceiling, -, -, -
  gain: array<vec4f, 5>,   // gain[g] = (part 0, 1, 2, 3)
  rch: vec4f,     // RC: the fine target's box in page px: x0, y0, w, h
  fs: vec4f,      // RC: S, filter width; LB: fade rate, metal on
  lb: vec4f,      // LB: blur radius (px), depth coverage threshold, -, -
  c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f,   // WA: the colours (rgb) of sun, sky, lamp, screen, ceiling
}
@group(0) @binding(0) var<uniform> ru: RU;
`;

// RC-1: the scene's normal turned by the cloth's frame at the binding; the travel (RB's)
const WGSL_VNORM = /* wgsl */ `
${WGSL_U}
const NPR = 72u; const NROW = 24u; const NR = 22u;
@group(0) @binding(1) var<storage, read> vset: array<u32>;
@group(0) @binding(2) var<storage, read> sidx: array<u32>;
@group(0) @binding(3) var<storage, read> vnrm: array<vec4f>;
@group(0) @binding(4) var<storage, read> tpos: array<vec4f>;
@group(0) @binding(5) var<storage, read> co32: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> nrm: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> trav: array<f32>;
@group(0) @binding(8) var<storage, read> nrest: array<vec4f>;
@group(0) @binding(9) var<storage, read> nx: array<vec4f>;
@group(0) @binding(10) var<storage, read> bindv: array<f32>;
@group(0) @binding(11) var<storage, read> n0: array<vec4f>;
@group(0) @binding(12) var<storage, read_write> cnt: array<atomic<u32>, 4>;
@group(0) @binding(13) var<storage, read_write> lbox: array<atomic<u32>, 16>;   // 0..3 this frame's box (min x, min y, max x, max y, page px)
fn nid(k: u32, R: u32, c: u32) -> u32 { return k * NPR + R * 3u + c; }
fn NX(i: u32, r: bool) -> vec3f { return select(nx[i].xyz, nrest[i].xyz, r); }
fn frameOf(T: vec3f, A: vec3f) -> mat3x3f {
  let e1 = normalize(T);
  let e2 = normalize(A - dot(A, e1) * e1);
  return mat3x3f(e1, e2, cross(e1, e2));
}
fn nodeNormal(k: u32, R: u32, c: u32, r: bool) -> vec3f {
  if (R <= 1u) { return n0[k * 3u + c].xyz; }
  let T = select(NX(nid(k, min(R + 1u, NROW - 1u), c), r) - NX(nid(k, R - 1u, c), r), NX(nid(k, R, c), r) - NX(nid(k, R - 1u, c), r), R == NROW - 1u);
  var lo = 0u; var hi = 2u;
  if (c == 0u) { hi = 1u; } else if (c == 2u) { lo = 1u; }
  let A = NX(nid(k, R, hi), r) - NX(nid(k, R, lo), r);
  return normalize(cross(T, A));
}
// the strip's frame at (u, v): first axis the bilinear node normal (cs_bind's G1 normal), second the grid's u tangent
fn stripFrame(k: u32, u: f32, v: f32, r: bool) -> mat3x3f {
  let uc = clamp(u, 0.0, f32(NR));
  let r0 = min(u32(floor(uc)), NR - 1u);
  let fu = uc - f32(r0);
  let cv = select(1u, 0u, v < 0.0);
  let fv = v + 1.0 - f32(cv);
  let R0 = r0 + 1u;
  let A = NX(nid(k, R0, cv), r); let B = NX(nid(k, R0 + 1u, cv), r); let C = NX(nid(k, R0, cv + 1u), r); let D = NX(nid(k, R0 + 1u, cv + 1u), r);
  let Tu = (B - A) * (1.0 - fv) + (D - C) * fv;
  let nA = nodeNormal(k, R0, cv, r); let nB = nodeNormal(k, R0 + 1u, cv, r); let nC = nodeNormal(k, R0, cv + 1u, r); let nD = nodeNormal(k, R0 + 1u, cv + 1u, r);
  let n = normalize((nA * (1.0 - fu) + nB * fu) * (1.0 - fv) + (nC * (1.0 - fu) + nD * fu) * fv);
  return frameOf(n, Tu);
}
fn endFrame(k: u32, r: bool) -> mat3x3f {
  let c = NX(nid(k, NROW - 1u, 1u), r);
  return frameOf(c - NX(nid(k, NROW - 2u, 1u), r), NX(nid(k, NROW - 1u, 2u), r) - NX(nid(k, NROW - 1u, 0u), r));
}
fn finite3(p: vec3f) -> bool {
  let b = bitcast<vec3u>(p) & vec3u(0x7f800000u);
  return all(b != vec3u(0x7f800000u));
}
@compute @workgroup_size(64) fn cs_vnorm(@builtin(global_invocation_id) gid: vec3u) {
  let v = gid.x;
  let nV = u32(ru.prm.z);
  if (v >= nV) { return; }
  let g = vset[v];
  let p = tpos[g].xyz;
  let p0 = co32[g].xyz;
  var n = vnrm[v].xyz;
  let s = sidx[v];
  if (s != 0xffffffffu && any(p != p0)) {
    let b = 16u * s;
    let k = u32(bindv[b]);
    if (bindv[b + 1u] < 1.5) {
      if (bindv[b + 2u] >= 0.0) {
        let Fr = stripFrame(k, bindv[b + 2u], bindv[b + 3u], true);
        let Fn = stripFrame(k, bindv[b + 2u], bindv[b + 3u], false);
        n = Fn * (transpose(Fr) * n);
      }
    } else {
      n = endFrame(k, false) * (transpose(endFrame(k, true)) * n);
    }
    let l = length(n);
    n = select(vnrm[v].xyz, n / l, l > 1e-12 && finite3(n));
  }
  nrm[v] = vec4f(n, 0.0);
  let e = cam_project(ru.cam, p);
  let d0 = cam_project(ru.cam, p0).w;
  trav[v] = length(p - p0) * ru.prm.x / d0;
  if (!finite3(p)) { atomicAdd(&cnt[1], 1u); }
  let inReg = e.x >= ru.reg.x && e.y >= ru.reg.y && e.x < ru.reg.x + ru.reg.z && e.y < ru.reg.y + ru.reg.w;
  let inBox = e.x >= ru.rch.x + 1.0 && e.y >= ru.rch.y + 1.0 && e.x < ru.rch.x + ru.rch.z - 1.0 && e.y < ru.rch.y + ru.rch.w - 1.0;
  if (inReg && !inBox) { atomicAdd(&cnt[0], 1u); }
  if (inBox) {
    let ix = u32(floor(e.x - ru.rch.x)); let iy = u32(floor(e.y - ru.rch.y));
    atomicMin(&lbox[0], ix); atomicMin(&lbox[1], iy); atomicMax(&lbox[2], ix); atomicMax(&lbox[3], iy);
  }
}
// LB-d: the travel alone (cs_vnorm's arithmetic for trav, nothing else), for encodeStep
@compute @workgroup_size(64) fn cs_trav(@builtin(global_invocation_id) gid: vec3u) {
  let v = gid.x;
  if (v >= u32(ru.prm.z)) { return; }
  let g = vset[v];
  let p = tpos[g].xyz;
  let p0 = co32[g].xyz;
  let d0 = cam_project(ru.cam, p0).w;
  trav[v] = length(p - p0) * ru.prm.x / d0;
}
// the filter's box: this frame's grown 3 px, united with the last frame's; the indirect arguments; this frame's kept, the atomics reset
@group(0) @binding(14) var<storage, read_write> fbox: array<u32, 16>;   // 0..3 last box, 4..6 dispatch, 8..11 the filter's box (x0, y0, x1, y1 excl.)
@compute @workgroup_size(1) fn cs_box() {
  let bw = u32(ru.rch.z); let bh = u32(ru.rch.w);
  var c0 = atomicLoad(&lbox[0]); var c1 = atomicLoad(&lbox[1]); var c2 = atomicLoad(&lbox[2]); var c3 = atomicLoad(&lbox[3]);
  var x0 = bw; var y0 = bh; var x1 = 0u; var y1 = 0u;
  if (c0 <= c2 && c1 <= c3) { x0 = max(c0, 3u) - 3u; y0 = max(c1, 3u) - 3u; x1 = min(c2 + 4u, bw); y1 = min(c3 + 4u, bh); }
  let u0 = min(x0, fbox[0]); let v0 = min(y0, fbox[1]); let u1 = max(x1, fbox[2]); let v1 = max(y1, fbox[3]);
  if (u0 < u1 && v0 < v1) { fbox[4] = (u1 - u0 + 7u) / 8u; fbox[5] = (v1 - v0 + 7u) / 8u; } else { fbox[4] = 0u; fbox[5] = 0u; }
  fbox[6] = 1u;
  fbox[8] = u0; fbox[9] = v0; fbox[10] = u1; fbox[11] = v1;
  fbox[0] = x0; fbox[1] = y0; fbox[2] = x1; fbox[3] = y1;
  atomicStore(&lbox[0], 0xffffffffu); atomicStore(&lbox[1], 0xffffffffu); atomicStore(&lbox[2], 0u); atomicStore(&lbox[3], 0u);
}`;

const WGSL_VLIGHT = /* wgsl */ `
${WGSL_U}
@group(0) @binding(1) var<storage, read> vset: array<u32>;
@group(0) @binding(4) var<storage, read> tpos: array<vec4f>;
@group(0) @binding(5) var<storage, read> nrm: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> vl: array<vec4f>;
@group(0) @binding(8) var smp: sampler;
@group(0) @binding(9) var dtex: texture_3d<f32>;
@group(0) @binding(10) var shSunInd: texture_3d<f32>;
@group(0) @binding(11) var shSky: texture_3d<f32>;
@group(0) @binding(12) var shLamp: texture_3d<f32>;
@group(0) @binding(13) var shScreen: texture_3d<f32>;
@group(0) @binding(14) var shCeiling: texture_3d<f32>;
@group(0) @binding(15) var mdir: texture_3d<f32>;
@group(0) @binding(16) var vis: texture_3d<f32>;
@group(0) @binding(17) var<storage, read> metal: array<f32>;   // LB-c
const ICO = array<vec3f, 12>(${ICO.map((v) => `vec3f(${v.map((x) => x.toFixed(9)).join(", ")})`).join(", ")});
fn dims(d: vec4u) -> vec3f { return vec3f(f32(d.x), f32(d.y), f32(d.z)); }
fn march(p0: vec3f, dir: vec3f) -> f32 {
  let dm = dims(ru.dD);
  let h = ru.oD.w;
  var tau = 0.0;
  var s = 0.0;
  for (var i = 0u; i < ru.dD.w; i++) {
    let ds = h * (1.0 + f32(i) * ru.lp.w);
    let g = (p0 + dir * (s + 0.5 * ds) - ru.oD.xyz) / h;
    if (any(g < vec3f(0.0)) || any(g > dm - vec3f(1.0))) { break; }
    tau += textureSampleLevel(dtex, smp, (g + 0.5) / dm, 0.0).x * ds;
    s += ds;
    if (tau * ru.lp.x > 12.0) { break; }
  }
  return tau;
}
fn tx(tex: texture_3d<f32>, gp: vec3f, j: u32, nst: f32) -> vec4f {
  let dP = dims(ru.dP);
  return textureSampleLevel(tex, smp, vec3f((gp.x + 0.5) / dP.x, (gp.y + 0.5) / dP.y, (f32(j) * dP.z + gp.z + 0.5) / (nst * dP.z)), 0.0);
}
// GA's SH (9 coefficients x RGB, 7 stacked rgba texels, the order of ga_bake/bake.json) at a unit normal n
fn S(tex: texture_3d<f32>, gp: vec3f, n: vec3f) -> vec3f {
  let a0 = tx(tex, gp, 0u, 7.0); let a1 = tx(tex, gp, 1u, 7.0); let a2 = tx(tex, gp, 2u, 7.0); let a3 = tx(tex, gp, 3u, 7.0);
  let a4 = tx(tex, gp, 4u, 7.0); let a5 = tx(tex, gp, 5u, 7.0); let a6 = tx(tex, gp, 6u, 7.0);
  let c0 = a0.xyz; let c1 = vec3f(a0.w, a1.x, a1.y); let c2 = vec3f(a1.z, a1.w, a2.x); let c3 = a2.yzw; let c4 = a3.xyz;
  let c5 = vec3f(a3.w, a4.x, a4.y); let c6 = vec3f(a4.z, a4.w, a5.x); let c7 = a5.yzw; let c8 = a6.xyz;
  let r = c0 * 0.282095 + 0.488603 * (c1 * n.y + c2 * n.z + c3 * n.x)
        + 1.092548 * (c4 * n.x * n.y + c5 * n.y * n.z + c7 * n.x * n.z)
        + 0.315392 * c6 * (3.0 * n.z * n.z - 1.0) + 0.546274 * c8 * (n.x * n.x - n.y * n.y);
  return max(r, vec3f(0.0));
}
fn teff(T: f32) -> f32 { return ru.lp.y + (1.0 - ru.lp.y) * T; }
fn P(g: u32) -> vec3f { return tpos[g].xyz; }
@compute @workgroup_size(64) fn cs_vlight(@builtin(global_invocation_id) gid: vec3u) {
  let v = gid.x;
  let nV = u32(ru.prm.z);
  if (v >= nV) { return; }
  let g = vset[v];
  let p = P(g);
  var n = nrm[v].xyz;   // RC-1: the scene's normal turned by the cloth's frame
  if (dot(n, ru.eye.xyz - p) < 0.0) { n = -n; }
  // the light
  let gp = clamp((p - ru.oP.xyz) / ru.oP.w, vec3f(0.0), dims(ru.dP) - vec3f(1.0));
  let dS = dims(ru.dS);
  let gs = clamp((p - ru.oS.xyz) / ru.oS.w, vec3f(0.0), dS - vec3f(1.0));
  let V = textureSampleLevel(vis, smp, (gs + 0.5) / dS, 0.0).x;
  let kap = ru.lp.x;
  let q = p + n * ru.toSun.w;
  var sw = 0.0; var st = 0.0;
  for (var a = 0u; a < 12u; a++) {
    let c = dot(n, ICO[a]);
    if (c > 0.0) { sw += c; st += c * exp(-kap * march(q, ICO[a])); }
  }
  var tamb = 1.0;
  if (sw > 0.0) { tamb = st / sw; }
  var tg: array<f32, 5>;
  for (var j = 0u; j < 5u; j++) {
    let md = tx(mdir, gp, j, 5.0);
    let L = length(md.xyz);
    var s = clamp(md.w, 0.0, 1.0);
    var dir = vec3f(0.0);
    if (L > 1e-6) { dir = md.xyz / L; } else { s = 0.0; }
    if (dot(dir, n) <= 0.0) { s = 0.0; }
    var t = tamb;
    if (s > 0.0) { t = s * exp(-kap * march(q, dir)) + (1.0 - s) * tamb; }
    tg[j] = t;
  }
  let cs = dot(n, ru.toSun.xyz);
  var tsd = 1.0;
  if (cs > 0.0) { tsd = exp(-kap * march(q, ru.toSun.xyz)); }
  let sdir = ru.sunE.xyz * (max(0.0, cs) * V) * (ru.lp.z + (1.0 - ru.lp.z) * tsd);
  let b = v * 5u;
  // LB-c: metal: the SH at the reflection of the view about the normal, mixed by the vertex's metallic value
  let mt = select(0.0, clamp(metal[v], 0.0, 1.0), ru.fs.w > 0.5);
  if (mt > 0.0) {
    let vv = normalize(ru.eye.xyz - p);
    let rf = normalize(2.0 * dot(n, vv) * n - vv);
    vl[b] = vec4f(mix(S(shSunInd, gp, n), S(shSunInd, gp, rf), mt) * teff(tg[0]) + sdir, 0.0);
    vl[b + 1u] = vec4f(mix(S(shSky, gp, n), S(shSky, gp, rf), mt) * teff(tg[1]), 0.0);
    vl[b + 2u] = vec4f(mix(S(shLamp, gp, n), S(shLamp, gp, rf), mt) * teff(tg[2]), 0.0);
    vl[b + 3u] = vec4f(mix(S(shScreen, gp, n), S(shScreen, gp, rf), mt) * teff(tg[3]), 0.0);
    vl[b + 4u] = vec4f(mix(S(shCeiling, gp, n), S(shCeiling, gp, rf), mt) * teff(tg[4]), 0.0);
    return;
  }
  vl[b] = vec4f(S(shSunInd, gp, n) * teff(tg[0]) + sdir, 0.0);
  vl[b + 1u] = vec4f(S(shSky, gp, n) * teff(tg[1]), 0.0);
  vl[b + 2u] = vec4f(S(shLamp, gp, n) * teff(tg[2]), 0.0);
  vl[b + 3u] = vec4f(S(shScreen, gp, n) * teff(tg[3]), 0.0);
  vl[b + 4u] = vec4f(S(shCeiling, gp, n) * teff(tg[4]), 0.0);
}`;

const WGSL_W = /* wgsl */ `
${WGSL_U}
@group(0) @binding(1) var<storage, read> pix: array<u32>;
@group(0) @binding(2) var<storage, read> own: array<u32>;
@group(0) @binding(3) var<storage, read> trav: array<f32>;
@group(0) @binding(4) var wr: texture_storage_2d<rgba16float, write>;   // ribM layer 1 (w, inR): f16 holds 1 and 0 exactly
@group(0) @binding(5) var<storage, read_write> wst: array<f32>;   // LB-d: the weight's state per place pixel
// LB-d: a draw writes the state (never advances it)
@compute @workgroup_size(64) fn cs_w(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let nP = u32(ru.prm.w);
  if (i >= nP) { return; }
  let pk = pix[i];
  textureStore(wr, vec2i(i32(pk & 0xffffu), i32(pk >> 16u)), vec4f(wst[i], 1.0, 0.0, 0.0));
}
// LB-d: one simulation frame: the target is RC's weight, the state moves toward it by at most the rate (rate >= 1: the target)
@compute @workgroup_size(64) fn cs_wstep(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let nP = u32(ru.prm.w);
  if (i >= nP) { return; }
  let o0 = own[i]; let o1 = own[i + 1u];
  var mx = 0.0;
  for (var k = o0; k < o1; k++) { mx = max(mx, trav[own[nP + 1u + k]]); }
  let tw = select(clamp(1.0 - mx / ru.prm.y, 0.0, 1.0), 1.0, mx == 0.0);
  let rate = ru.fs.z;
  let prev = wst[i];
  var w = tw;
  if (rate < 1.0) { w = clamp(prev + clamp(tw - prev, -rate, rate), 0.0, 1.0); if (abs(tw - w) < 1e-6) { w = tw; } }
  wst[i] = w;
}
@compute @workgroup_size(8, 8) fn cs_wclear(@builtin(global_invocation_id) gid: vec3u) {
  if (f32(gid.x) >= ru.reg.z || f32(gid.y) >= ru.reg.w) { return; }
  textureStore(wr, vec2i(gid.xy), vec4f(1.0, 0.0, 0.0, 0.0));
}`;

// the ribbons' depth into the strands' depth (RB's rb_depth: full-frame target, pixel centres); LB-a: only where the filtered
// coverage (ribM layer 0, written by encodeColor before this pass) is >= DEPTH_COV
const WGSL_DEPTH = /* wgsl */ `
${WGSL_U}
@group(0) @binding(1) var<storage, read> corners: array<vec4f>;
@group(0) @binding(2) var<storage, read> vset: array<u32>;
@group(0) @binding(3) var<storage, read> tpos: array<vec4f>;
@group(0) @binding(4) var ribA: texture_2d_array<f32>;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let c = corners[vi];
  let v = bitcast<u32>(c.x);
  let p = tpos[vset[v]].xyz;
  let e = cam_project(ru.cam, p);
  let near = ru.cam.vp.z;
  let ndc = vec2f(e.x / ru.cam.vp.x * 2.0 - 1.0, 1.0 - e.y / ru.cam.vp.y * 2.0);
  return vec4f(ndc * e.w, near, e.w);
}
@fragment fn fs(@builtin(position) pos: vec4f) {
  let r = vec2i(pos.xy) - vec2i(i32(ru.reg.x), i32(ru.reg.y));
  if (textureLoad(ribA, r, 0, 0).w < ru.lb.y) { discard; }
}
`;

// RC-2: the ribbons into the fine target, shaded per sample
const WGSL_COLOR = /* wgsl */ `
${WGSL_U}
@group(0) @binding(1) var<storage, read> corners: array<vec4f>;
@group(0) @binding(2) var<storage, read> vset: array<u32>;
@group(0) @binding(3) var<storage, read> tpos: array<vec4f>;
@group(0) @binding(4) var<storage, read> vl: array<vec4f>;
@group(0) @binding(5) var albedo: texture_2d<f32>;
@group(0) @binding(6) var asmp: sampler;
@group(0) @binding(7) var<storage, read> fac: array<vec4f>;
struct VO { @builtin(position) position: vec4f, @location(0) @interpolate(perspective, sample) uv: vec2f, @location(1) @interpolate(perspective, sample) col: vec3f, @location(2) @interpolate(perspective, sample) zc: f32, }
fn fine_ndc(e: vec4f) -> vec2f { return vec2f((e.x - ru.rch.x) / ru.rch.z * 2.0 - 1.0, 1.0 - (e.y - ru.rch.y) / ru.rch.w * 2.0); }
@vertex fn vs(@builtin(vertex_index) vi: u32) -> VO {
  var o: VO;
  let c = corners[vi];
  let v = bitcast<u32>(c.x);
  let part = bitcast<u32>(c.w);
  let p = tpos[vset[v]].xyz;
  let e = cam_project(ru.cam, p);
  let near = ru.cam.vp.z;
  o.position = vec4f(fine_ndc(e) * e.w, near, e.w);
  o.uv = c.yz;
  o.zc = e.w;
  let wg = array<vec3f, 5>(ru.c0.xyz, ru.c1.xyz, ru.c2.xyz, ru.c3.xyz, ru.c4.xyz);   // WA: the colours
  var col = vec3f(0.0);
  for (var g = 0u; g < 5u; g++) { col += vl[v * 5u + g].xyz * fac[v * 5u + g].xyz * (wg[g] * ru.gain[g][part]); }
  o.col = col;
  return o;
}
@group(0) @binding(11) var staticMs: texture_depth_multisampled_2d;
@fragment fn fs(in: VO, @builtin(sample_index) si: u32) -> @location(0) vec4f {
  let dz = ru.cam.vp.z / in.zc;
  if (!(dz > textureLoad(staticMs, vec2i(in.position.xy), i32(si)))) { discard; }
  let a = textureSampleLevel(albedo, asmp, in.uv, 0.0).xyz;
  return vec4f(a * max(in.col, vec3f(0.0)), 1.0);
}
// the static sample depth, made once: the scene behind per page pixel, then T's triangles
@group(0) @binding(8) var staticDepth: texture_2d<f32>;
@vertex fn vs_full(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
  let y = f32(i & 2u) * 2.0 - 1.0;
  return vec4f(x, y, 0.0, 1.0);
}
@fragment fn fs_fill(@builtin(position) pos: vec4f) -> @builtin(frag_depth) f32 {
  let q = vec2i(floor(pos.xy / ru.fs.x)) + vec2i(i32(ru.rch.x), i32(ru.rch.y));
  return textureLoad(staticDepth, q, 0).x;
}
@group(0) @binding(9) var<storage, read> tidx: array<u32>;
@group(0) @binding(10) var<storage, read> co32: array<vec4f>;
@vertex fn vs_t(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let e = cam_project(ru.cam, co32[tidx[vi]].xyz);
  return vec4f(fine_ndc(e) * e.w, ru.cam.vp.z, e.w);
}
`;

// RC-2: the frame's filter from the fine samples to the page pixels of the box
const WGSL_FILTER = /* wgsl */ `
${WGSL_U}
@group(0) @binding(1) var msC: texture_multisampled_2d<f32>;
@group(0) @binding(2) var outR: texture_storage_2d<rgba16float, write>;   // ribM layer 0
@group(0) @binding(3) var<storage, read> fbox: array<u32, 16>;
const MS = array<vec2f, 4>(${MS_POS.map((p) => `vec2f(${p[0]}, ${p[1]})`).join(", ")});
const PI2 = 6.283185307179586;
fn bh(x: f32) -> f32 {
  let wd = ru.fs.y;
  if (abs(x) > 0.5 * wd) { return 0.0; }
  let u = PI2 * (x / wd + 0.5);
  return 0.35875 - 0.48829 * cos(u) + 0.14128 * cos(2.0 * u) - 0.01168 * cos(3.0 * u);
}
fn fin4(c: vec4f) -> bool {
  let b = bitcast<vec4u>(c) & vec4u(0x7f800000u);
  return all(b != vec4u(0x7f800000u));
}
@compute @workgroup_size(8, 8) fn cs_filter(@builtin(global_invocation_id) gid: vec3u) {
  let bw = u32(ru.rch.z); let bh_ = u32(ru.rch.w);
  let ix = gid.x + fbox[8]; let iy = gid.y + fbox[9];
  if (ix >= fbox[10] || iy >= fbox[11]) { return; }
  let S = ru.fs.x;
  let r = 0.5 * ru.fs.y;
  let cx = f32(ix) + 0.5; let cy = f32(iy) + 0.5;
  let fw = i32(bw) * i32(S); let fh = i32(bh_) * i32(S);
  let x0 = max(0, i32(floor((cx - r) * S))); let x1 = min(fw - 1, i32(floor((cx + r) * S)));
  let y0 = max(0, i32(floor((cy - r) * S))); let y1 = min(fh - 1, i32(floor((cy + r) * S)));
  var acc = vec4f(0.0);
  var ws = 0.0;
  for (var fy = y0; fy <= y1; fy++) {
    for (var fx = x0; fx <= x1; fx++) {
      for (var s = 0; s < 4; s++) {
        let px = (f32(fx) + MS[s].x) / S - cx;
        let py = (f32(fy) + MS[s].y) / S - cy;
        let w = bh(px) * bh(py);
        if (w > 0.0) {
          ws += w;
          let c = textureLoad(msC, vec2i(fx, fy), s);
          if (fin4(c)) { acc += w * c; }
        }
      }
    }
  }
  var o = select(vec4f(0.0), acc / ws, ws > 0.0);
  if (!fin4(o)) { o = vec4f(0.0); }
  let q = vec2i(i32(ix) + i32(ru.rch.x - ru.reg.x), i32(iy) + i32(ru.rch.y - ru.reg.y));
  textureStore(outR, q, o);
  // LB-a: the nearest ribbon depth over the pixel's own fine samples (reverse z; 0 = none)
  var zn = 0.0;
  let sx0 = i32(ix) * i32(S); let sy0 = i32(iy) * i32(S);
  for (var fy = sy0; fy < sy0 + i32(S); fy++) {
    for (var fx = sx0; fx < sx0 + i32(S); fx++) {
      for (var s = 0; s < 4; s++) { zn = max(zn, textureLoad(msD, vec2i(fx, fy), s)); }
    }
  }
  textureStore(ribZ, q, vec4f(zn, 0.0, 0.0, 0.0));
}
@group(0) @binding(4) var msD: texture_depth_multisampled_2d;
@group(0) @binding(5) var ribZ: texture_storage_2d<r32float, write>;`;

// QB step 7 (lossy by rounding only, off by default: setRct(1)): rc_filter with its Blackman-Harris weights read from a table.
// A sample's offset from the pixel's centre is (j + MS[s]) / S - 0.5 for j = fx - ix S (cx = ix + 0.5), so its weight depends on
// (j, s) alone: the table holds bh() of that offset per axis, computed once in double precision and rounded to f32 (the page
// computes it per sample in f32 from the absolute coordinates: the two round differently). Everything else is cs_filter's text.
const QB_JMIN = Math.floor((0.5 - 0.5 * FILTER_WIDTH) * FINE_S), QB_JMAX = Math.floor((0.5 + 0.5 * FILTER_WIDTH) * FINE_S);
function qbWeightTable() {
  const bhD = (x) => { const wd = FILTER_WIDTH; if (Math.abs(x) > 0.5 * wd) return 0; const u = 2 * Math.PI * (x / wd + 0.5); return 0.35875 - 0.48829 * Math.cos(u) + 0.14128 * Math.cos(2 * u) - 0.01168 * Math.cos(3 * u); };
  const n = QB_JMAX - QB_JMIN + 1, t = new Float32Array(n * 4 * 2);
  for (let j = QB_JMIN; j <= QB_JMAX; j++) for (let s = 0; s < 4; s++) {
    const i = ((j - QB_JMIN) * 4 + s) * 2;
    t[i] = bhD((j + MS_POS[s][0]) / FINE_S - 0.5);
    t[i + 1] = bhD((j + MS_POS[s][1]) / FINE_S - 0.5);
  }
  return t;
}
const WGSL_FILTER_T = WGSL_FILTER
  .replace("@group(0) @binding(3) var<storage, read> fbox: array<u32, 16>;", "@group(0) @binding(3) var<storage, read> fbox: array<u32, 16>;\n@group(0) @binding(6) var<storage, read> wtab: array<vec2f>;")
  .replace(`        let px = (f32(fx) + MS[s].x) / S - cx;
        let py = (f32(fy) + MS[s].y) / S - cy;
        let w = bh(px) * bh(py);`, `        let w = wtab[u32((fx - i32(ix) * i32(S) - (${QB_JMIN})) * 4 + s)].x * wtab[u32((fy - i32(iy) * i32(S) - (${QB_JMIN})) * 4 + s)].y;`);
if (WGSL_FILTER_T === WGSL_FILTER || !WGSL_FILTER_T.includes("wtab[")) throw new Error("QB: the table filter's text was not made");

// LB-b: the ribbons' coverage blurred by a tent of radius ru.lb.x over the fine box grown by the radius: ribM layer 2 =
// (blurred now, blurred at rest (restTex.x), 0, 0)
const WGSL_BLUR = /* wgsl */ `
${WGSL_U}
@group(0) @binding(1) var ribA: texture_2d_array<f32>;
@group(0) @binding(2) var restT: texture_2d<f32>;
@group(0) @binding(3) var outB: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var proxT: texture_2d<f32>;   // LB-e
@compute @workgroup_size(8, 8) fn cs_blur(@builtin(global_invocation_id) gid: vec3u) {
  let rk = i32(ru.lb.x);
  let ox = i32(ru.rch.x - ru.reg.x) - rk - 1; let oy = i32(ru.rch.y - ru.reg.y) - rk - 1;
  let r = vec2i(i32(gid.x) + ox, i32(gid.y) + oy);
  let RW = i32(ru.reg.z); let RH = i32(ru.reg.w);
  if (r.x < 0 || r.y < 0 || r.x >= RW || r.y >= RH) { return; }
  if (gid.x >= u32(ru.rch.z) + u32(2 * rk + 2) || gid.y >= u32(ru.rch.w) + u32(2 * rk + 2)) { return; }
  var acc = 0.0; var ws = 0.0;
  let fr = f32(rk) + 1.0;
  for (var dy = -rk; dy <= rk; dy++) {
    for (var dx = -rk; dx <= rk; dx++) {
      let w = (fr - f32(abs(dx))) * (fr - f32(abs(dy)));
      ws += w;
      let q = r + vec2i(dx, dy);
      if (q.x >= 0 && q.y >= 0 && q.x < RW && q.y < RH) { acc += w * clamp(textureLoad(ribA, q, 0, 0).w, 0.0, 1.0); }
    }
  }
  textureStore(outB, r, vec4f(acc / ws, textureLoad(restT, r, 0).x, textureLoad(proxT, r, 0).x, 0.0));   // LB-e: .z = P
}`;

async function compile(device, code, label, errors) {
  const module = device.createShaderModule({ code, label });
  const ci = await module.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: label, message: m.message, line: m.lineNum });
  return module;
}

// tables: { vset, corners, tieTri, inc, pix, own, adj (RB's prep/rib), vnorm (Float32 nV x 4), sidx (Uint32 nV), tIdx (Uint32) };
// albedo: { data Uint8Array rgba8, w, h }; tpos, co32: GPUBuffer (rdm.B.tpos, rdm.B.co32); cloth: { B: { nrest, nx, bind, n0 } } (read
// only); light as RB's; staticDepth: GPUTexture r32float W x H (prep/static_depth.npy); depth1: the strands' depth; region; reach [x0, y0, x1, y1]
export async function createRibbons(device, { tables, albedo, tpos, co32, cloth, light, staticDepth, depth1: depth1In = null, region, reach, camU, fx, eye, W = 2048, H = 1152, errors = [], cull = "none" }) {
  const cullPrim = cull === "none" ? { topology: "triangle-list", cullMode: "none" } : { topology: "triangle-list", cullMode: "back", frontFace: cull };
  const [X0, Y0, X1, Y1] = region;
  const RW = X1 - X0, RH = Y1 - Y0;
  const [BX0, BY0, BX1, BY1] = reach;
  const BW = BX1 - BX0, BH = BY1 - BY0, S = FINE_S, FW = BW * S, FH = BH * S;
  let depth1 = depth1In;
  const nV = tables.vset.length, nPix = tables.pix.length, nCorner = tables.corners.length / 4, nT = tables.tIdx.length;
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const ones = new Float32Array(nV * 5 * 4).fill(1);
  const B = {
    vset: mk(tables.vset, "rc-vset"), corners: mk(tables.corners, "rc-corners"), pix: mk(tables.pix, "rc-pix"), own: mk(tables.own, "rc-own"),
    sidx: mk(tables.sidx, "rc-sidx"), vnorm: mk(tables.vnorm, "rc-vnorm"), tidx: mk(tables.tIdx, "rc-tidx"), fac: mk(ones, "rc-fac"),
    metal: mk(tables.metal || new Float32Array(nV), "lb-metal"),   // LB-c
    wst: mk(new Float32Array(Math.max(4, nPix)).fill(1), "lb-wst"),   // LB-d: the state starts at 1
    nA: device.createBuffer({ size: nV * 16, usage: SB, label: "rc-n" }),
    vl: device.createBuffer({ size: nV * 5 * 16, usage: SB, label: "rc-vl" }), trav: device.createBuffer({ size: Math.max(16, nV * 4), usage: SB, label: "rc-trav" }),
    cnt: device.createBuffer({ size: 16, usage: SB, label: "rc-cnt" }),
    lbox: mk(new Uint32Array([0xffffffff, 0xffffffff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), "rc-lbox"),
    fbox: device.createBuffer({ size: 64, usage: SB | GPUBufferUsage.INDIRECT, label: "rc-fbox" }),
  };
  const bufBytes = [tables.vset, tables.corners, tables.pix, tables.own, tables.sidx, tables.vnorm, tables.tIdx].reduce((s, a) => s + a.byteLength, 0) + nV * (16 + 80 + 4 + 80) + 16;
  const T = {
    albedo: device.createTexture({ size: [albedo.w, albedo.h], format: "rgba8unorm-srgb", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "rc-albedo" }),
    msC: device.createTexture({ size: [FW, FH], format: "rgba16float", sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: "rc-fine-color" }),
    msD: device.createTexture({ size: [FW, FH], format: "depth32float", sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: "rc-fine-depth" }),   // LB-a: read
    ribZ: device.createTexture({ size: [RW, RH], format: "r32float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC, label: "lb-ribZ" }),   // LB-a
    restTex: device.createTexture({ size: [RW, RH], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC, label: "lb-rest-blur" }),   // LB-b
    prox: device.createTexture({ size: [RW, RH], format: "r32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "lb-prox" }),   // LB-e
    msS: device.createTexture({ size: [FW, FH], format: "depth32float", sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: "rc-fine-static-depth" }),
    ribM: device.createTexture({ size: [RW, RH, 3], format: "rgba16float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC, label: "rc-ribM" }),
  };
  device.queue.writeTexture({ texture: T.albedo }, albedo.data, { bytesPerRow: albedo.w * 4, rowsPerImage: albedo.h }, [albedo.w, albedo.h]);
  const setProx = (arr) => {   // LB-e: P over the region, RW x RH float32 (default 1)
    if (arr.length !== RW * RH) throw new Error(`prox: ${RW} x ${RH} expected, got ${arr.length}`);
    device.queue.writeTexture({ texture: T.prox }, arr, { bytesPerRow: RW * 4, rowsPerImage: RH }, [RW, RH]);
  };
  setProx(new Float32Array(RW * RH).fill(1));
  const fineBytes = { msC: FW * FH * 4 * 8, msD: FW * FH * 4 * 4, msS: FW * FH * 4 * 4 };
  const texBytes = albedo.w * albedo.h * 4 + fineBytes.msC + fineBytes.msD + fineBytes.msS + RW * RH * 3 * 8 + RW * RH * (4 + 8) + RW * RH * 4;   // LB: layer 2, ribZ, restTex; LB-e: prox
  device.pushErrorScope("validation");
  const mVn = await compile(device, WGSL_VNORM, "rc_vnorm", errors);
  const mVl = await compile(device, WGSL_VLIGHT, "rb_vlight", errors);
  const mW = await compile(device, WGSL_W, "rb_w", errors);
  const mDp = await compile(device, WGSL_DEPTH, "rb_depth", errors);
  const mCo = await compile(device, WGSL_COLOR, "rc_color", errors);
  const mFi = await compile(device, WGSL_FILTER, "rc_filter", errors);
  const mBl = await compile(device, WGSL_BLUR, "lb_blur", errors);   // LB-b
  const pBl = await device.createComputePipelineAsync({ label: "lb_blur", layout: "auto", compute: { module: mBl, entryPoint: "cs_blur" } });   // VK: async (VK1)
  const pTr = await device.createComputePipelineAsync({ label: "lb_trav", layout: "auto", compute: { module: mVn, entryPoint: "cs_trav" } });   // LB-d   // VK: async (VK1)
  const pWs = await device.createComputePipelineAsync({ label: "lb_wstep", layout: "auto", compute: { module: mW, entryPoint: "cs_wstep" } });   // LB-d   // VK: async (VK1)
  const pVn = await device.createComputePipelineAsync({ label: "rc_vnorm", layout: "auto", compute: { module: mVn, entryPoint: "cs_vnorm" } });   // VK: async (VK1)
  const pVl = await device.createComputePipelineAsync({ label: "rb_vlight", layout: "auto", compute: { module: mVl, entryPoint: "cs_vlight" } });   // VK: async (VK1)
  const pW = await device.createComputePipelineAsync({ label: "rb_w", layout: "auto", compute: { module: mW, entryPoint: "cs_w" } });   // VK: async (VK1)
  const pWc = await device.createComputePipelineAsync({ label: "rb_wclear", layout: "auto", compute: { module: mW, entryPoint: "cs_wclear" } });   // VK: async (VK1)
  const pFi = await device.createComputePipelineAsync({ label: "rc_filter", layout: "auto", compute: { module: mFi, entryPoint: "cs_filter" } });   // VK: async (VK1)
  const mFiT = await compile(device, WGSL_FILTER_T, "rc_filter_t", errors);   // QB step 7
  const pFiT = await device.createComputePipelineAsync({ label: "rc_filter", layout: "auto", compute: { module: mFiT, entryPoint: "cs_filter" } });   // QB: the same label (the timer)   // VK: async (VK1)
  const qbWtabData = qbWeightTable();
  const qbWtab = device.createBuffer({ size: qbWtabData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: "qb-wtab" });
  device.queue.writeBuffer(qbWtab, 0, qbWtabData);
  let qbRct = false;
  const pBox = await device.createComputePipelineAsync({ label: "rc_box", layout: "auto", compute: { module: mVn, entryPoint: "cs_box" } });   // VK: async (VK1)
  const pDepth = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "rb_depth", layout: "auto", vertex: { module: mDp, entryPoint: "vs" },
    fragment: { module: mDp, entryPoint: "fs", targets: [] },   // LB-a
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" }, primitive: cullPrim,
  });
  const pFill = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "rc_static_fill", layout: "auto", vertex: { module: mCo, entryPoint: "vs_full" },
    fragment: { module: mCo, entryPoint: "fs_fill", targets: [] },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "always" }, multisample: { count: 4 }, primitive: { topology: "triangle-list" },
  });
  const pT = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "rc_static_t", layout: "auto", vertex: { module: mCo, entryPoint: "vs_t" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" }, multisample: { count: 4 }, primitive: { topology: "triangle-list", cullMode: "none" },
  });
  const pColor = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "rc_color", layout: "auto", vertex: { module: mCo, entryPoint: "vs" },
    fragment: { module: mCo, entryPoint: "fs", targets: [{ format: "rgba16float" }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" }, multisample: { count: 4 }, primitive: cullPrim,
  });
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope:validation", pass: "rc_create", message: String(e.message) });
  const U_BYTES = 576;   // LB: + lb; WA: + c0..c4
  const uBuf = device.createBuffer({ size: U_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "rc-u" });
  const pg = light.meta.probe_grid, sg = light.meta.sun_visibility_grid;
  let w = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];   // WA: fifteen numbers
  let gains = [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]];   // gains[g][part]
  let cam = camU;
  let depthOn = true;
  let lbo = { rate: 1 / 6, metal: tables.metal ? 1 : 0, blurR: 3, depthCov: DEPTH_COV };   // LB
  function writeU() {
    const ab = new ArrayBuffer(U_BYTES);
    const f = new Float32Array(ab), u = new Uint32Array(ab);
    f.set(cam, 0);
    f.set([X0, Y0, RW, RH], 36);
    f.set([fx, RIB_TAU_PX, nV, nPix], 40);
    f.set([eye[0], eye[1], eye[2], 0], 44);
    f.set([pg.origin[0], pg.origin[1], pg.origin[2], light.h], 48);
    u.set([light.dD[0], light.dD[1], light.dD[2], light.steps], 52);
    f.set([light.params.kappa, light.params.m, light.params.msun ?? light.params.m, light.grow], 56);
    f.set([...light.meta.sun.to_sun, 0.002], 60);
    f.set([...light.meta.sun.E_over_pi_rgb, 0], 64);
    f.set([pg.origin[0], pg.origin[1], pg.origin[2], pg.spacing_m], 68);
    u.set([...pg.shape_xyz, 0], 72);
    f.set([sg.origin[0], sg.origin[1], sg.origin[2], sg.spacing_m], 76);
    u.set([...sg.shape_xyz, 0], 80);
    f.set([w[0], w[3], w[6], w[9]], 84);   // WA: the first channel (read by nothing)
    f.set([w[12], 0, 0, 0], 88);   // WA
    for (let g = 0; g < 5; g++) f.set(gains[g], 92 + 4 * g);
    f.set([BX0, BY0, BW, BH], 112);
    f.set([S, FILTER_WIDTH, lbo.rate, lbo.metal], 116);   // LB
    f.set([lbo.blurR, lbo.depthCov, 0, 0], 120);   // LB
    for (let g = 0; g < 5; g++) f.set([w[3 * g], w[3 * g + 1], w[3 * g + 2], 0], 124 + 4 * g);   // WA: c0..c4
    device.queue.writeBuffer(uBuf, 0, ab);
  }
  writeU();
  const smp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge" });
  const asmp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
  const bg = (pipe, entries) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries.map(([binding, r]) => ({ binding, resource: r })) });
  const buf = (b) => ({ buffer: b });
  const G = {
    vn: bg(pVn, [[0, buf(uBuf)], [1, buf(B.vset)], [2, buf(B.sidx)], [3, buf(B.vnorm)], [4, buf(tpos)], [5, buf(co32)], [6, buf(B.nA)], [7, buf(B.trav)],
      [8, buf(cloth.B.nrest)], [9, buf(cloth.B.nx)], [10, buf(cloth.B.bind)], [11, buf(cloth.B.n0)], [12, buf(B.cnt)], [13, buf(B.lbox)]]),
    box: bg(pBox, [[0, buf(uBuf)], [13, buf(B.lbox)], [14, buf(B.fbox)]]),
    vl: bg(pVl, [[0, buf(uBuf)], [1, buf(B.vset)], [4, buf(tpos)], [5, buf(B.nA)], [6, buf(B.vl)], [8, smp],
      [9, light.dTex.createView()], [10, light.shTex.sun_ind.createView()], [11, light.shTex.sky.createView()], [12, light.shTex.lamp.createView()],
      [13, light.shTex.screen.createView()], [14, light.shTex.ceiling.createView()], [15, light.mdirTex.createView()], [16, light.visTex.createView()], [17, buf(B.metal)]]),   // LB-c: 17
    w: bg(pW, [[0, buf(uBuf)], [1, buf(B.pix)], [4, T.ribM.createView({ dimension: "2d", baseArrayLayer: 1, arrayLayerCount: 1 })], [5, buf(B.wst)]]),   // LB-d
    ws: bg(pWs, [[0, buf(uBuf)], [2, buf(B.own)], [3, buf(B.trav)], [5, buf(B.wst)]]),   // LB-d
    tr: bg(pTr, [[0, buf(uBuf)], [1, buf(B.vset)], [4, buf(tpos)], [5, buf(co32)], [7, buf(B.trav)]]),   // LB-d
    wc: bg(pWc, [[0, buf(uBuf)], [4, T.ribM.createView({ dimension: "2d", baseArrayLayer: 1, arrayLayerCount: 1 })]]),
    depth: bg(pDepth, [[0, buf(uBuf)], [1, buf(B.corners)], [2, buf(B.vset)], [3, buf(tpos)], [4, T.ribM.createView({ dimension: "2d-array", baseArrayLayer: 0, arrayLayerCount: 1 })]]),   // LB-a: 4
    blur: bg(pBl, [[0, buf(uBuf)], [1, T.ribM.createView({ dimension: "2d-array", baseArrayLayer: 0, arrayLayerCount: 1 })], [2, T.restTex.createView()],
      [3, T.ribM.createView({ dimension: "2d", baseArrayLayer: 2, arrayLayerCount: 1 })], [4, T.prox.createView()]]),   // LB-b; LB-e: 4
    fill: bg(pFill, [[0, buf(uBuf)], [8, staticDepth.createView()]]),
    t: bg(pT, [[0, buf(uBuf)], [9, buf(B.tidx)], [10, buf(co32)]]),
    color: bg(pColor, [[0, buf(uBuf)], [1, buf(B.corners)], [2, buf(B.vset)], [3, buf(tpos)], [4, buf(B.vl)], [5, T.albedo.createView()], [6, asmp], [7, buf(B.fac)], [11, T.msS.createView()]]),
    filter: bg(pFi, [[0, buf(uBuf)], [1, T.msC.createView()], [2, T.ribM.createView({ dimension: "2d", baseArrayLayer: 0, arrayLayerCount: 1 })], [3, buf(B.fbox)],
      [4, T.msD.createView()], [5, T.ribZ.createView()]]),   // LB-a: 4, 5
    filterT: bg(pFiT, [[0, buf(uBuf)], [1, T.msC.createView()], [2, T.ribM.createView({ dimension: "2d", baseArrayLayer: 0, arrayLayerCount: 1 })], [3, buf(B.fbox)],
      [4, T.msD.createView()], [5, T.ribZ.createView()], [6, buf(qbWtab)]]),   // QB step 7
  };
  {
    // once: wr's clear (RB's) and the static sample depth (the scene behind, then T's triangles)
    const enc = device.createCommandEncoder();
    const cp = enc.beginComputePass({ label: "rb_wclear" });
    cp.setPipeline(pWc); cp.setBindGroup(0, G.wc); cp.dispatchWorkgroups(Math.ceil(RW / 8), Math.ceil(RH / 8)); cp.end();
    const rp = enc.beginRenderPass({
      label: "rc_static",
      colorAttachments: [],
      depthStencilAttachment: { view: T.msS.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" },
    });
    rp.setPipeline(pFill); rp.setBindGroup(0, G.fill); rp.draw(3);
    rp.end();
    const rp2 = enc.beginRenderPass({ label: "rc_static_t", colorAttachments: [], depthStencilAttachment: { view: T.msS.createView(), depthLoadOp: "load", depthStoreOp: "store" } });
    rp2.setPipeline(pT); rp2.setBindGroup(0, G.t); rp2.draw(nT);
    rp2.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
  }
  return {
    B, T, nV, nPix, nCorner, bufBytes, texBytes, fineBytes, region: [X0, Y0, X1, Y1], reach: [BX0, BY0, BX1, BY1], S, FILTER_WIDTH,
    labels: ["rc_vnorm", "rc_box", "rb_vlight", "rb_w", "rb_depth", "rc_color", "rc_filter", "lb_blur", "lb_trav", "lb_wstep"],   // LB
    setRct(on) { qbRct = !!Number(on); },   // QB step 7
    get rct() { return qbRct ? 1 : 0; },
    setLb(o) { lbo = { ...lbo, ...o }; writeU(); },   // LB
    setProx,   // LB-e
    get lb() { return { ...lbo }; },
    // LB-d: once per simulation frame (never in a draw): the travel, then the weight's state one step toward RC's weight
    encodeStep(enc) {
      let cp = enc.beginComputePass({ label: "lb_trav" });
      cp.setPipeline(pTr); cp.setBindGroup(0, G.tr); cp.dispatchWorkgroups(Math.ceil(nV / 64)); cp.end();
      cp = enc.beginComputePass({ label: "lb_wstep" });
      cp.setPipeline(pWs); cp.setBindGroup(0, G.ws); cp.dispatchWorkgroups(Math.ceil(nPix / 64)); cp.end();
    },
    // LB-b: after the rest draw: the blurred coverage now is kept as the rest's
    encodeKeepRest(enc) {
      enc.copyTextureToTexture({ texture: T.ribM, origin: { x: 0, y: 0, z: 2 } }, { texture: T.restTex }, [RW, RH, 1]);
    },
    setWeights(wn) { w = wn.length === 15 ? Array.from(wn) : wn.length === 5 ? [0, 1, 2, 3, 4].flatMap((g) => [wn[g], wn[g], wn[g]]) : (() => { throw new Error("WA: rib weights need 5 or 15 numbers"); })(); writeU(); },   // WA
    setGains(gn) { gains = gn.map((r) => r.slice()); writeU(); },
    get gains() { return gains.map((r) => r.slice()); },
    setFactors(arr) { if (arr.length !== nV * 20) throw new Error("factors: nV x 5 x 4"); device.queue.writeBuffer(B.fac, 0, arr); },
    setCamera(c) { cam = c; writeU(); },
    setDepth1(t) { depth1 = t; },
    setDepthOn(on) { depthOn = !!on; },
    get depthOn() { return depthOn; },
    encodeCompute(enc) {
      let cp = enc.beginComputePass({ label: "rc_vnorm" });
      cp.setPipeline(pVn); cp.setBindGroup(0, G.vn); cp.dispatchWorkgroups(Math.ceil(nV / 64)); cp.end();
      cp = enc.beginComputePass({ label: "rc_box" });
      cp.setPipeline(pBox); cp.setBindGroup(0, G.box); cp.dispatchWorkgroups(1); cp.end();
      cp = enc.beginComputePass({ label: "rb_vlight" });
      cp.setPipeline(pVl); cp.setBindGroup(0, G.vl); cp.dispatchWorkgroups(Math.ceil(nV / 64)); cp.end();
      cp = enc.beginComputePass({ label: "rb_w" });
      cp.setPipeline(pW); cp.setBindGroup(0, G.w); cp.dispatchWorkgroups(Math.ceil(nPix / 64)); cp.end();
    },
    encodeDepth(enc) {
      if (!depthOn) return;
      const rp = enc.beginRenderPass({ label: "rb_depth", colorAttachments: [], depthStencilAttachment: { view: depth1.createView(), depthLoadOp: "load", depthStoreOp: "store" } });
      rp.setScissorRect(X0, Y0, RW, RH);
      rp.setPipeline(pDepth); rp.setBindGroup(0, G.depth); rp.draw(nCorner); rp.end();
    },
    encodeColor(enc) {
      const rp = enc.beginRenderPass({
        label: "rc_color",
        colorAttachments: [{ view: T.msC.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }],
        depthStencilAttachment: { view: T.msD.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" },   // LB-a: kept for ribZ
      });
      rp.setPipeline(pColor); rp.setBindGroup(0, G.color); rp.draw(nCorner);
      rp.end();
      const cp = enc.beginComputePass({ label: "rc_filter" });
      if (qbRct) { cp.setPipeline(pFiT); cp.setBindGroup(0, G.filterT); } else { cp.setPipeline(pFi); cp.setBindGroup(0, G.filter); } cp.dispatchWorkgroupsIndirect(B.fbox, 16); cp.end();   // QB step 7
      const rk = lbo.blurR;   // LB-b
      const cb = enc.beginComputePass({ label: "lb_blur" });
      cb.setPipeline(pBl); cb.setBindGroup(0, G.blur); cb.dispatchWorkgroups(Math.ceil((BW + 2 * rk + 2) / 8), Math.ceil((BH + 2 * rk + 2) / 8)); cb.end();
    },
  };
}
