// LC COPY of rb_draw/light_rb.mjs (sha256 2044db07..., lc_hair/copies.json). LC changes are marked "LC" (see the header block LC below).
// RB COPY of gb_light/light_gpu.mjs (rb_draw/copies.json): one change, marked RB: the bake's textures (SH, main directions, sun visibility) are returned in `textures` so RB's ribbon light (rb_draw/rib_gpu.mjs) reads the same textures. Nothing computed here changed.
// JOB L3c3, unit GB: THE LIGHT ON THE MOVING HAIR (own code). Each frame, per fibre point and per light group, from
// GA's bake (ga_bake/bake/, read as ga_bake/bake.json says) and the hair's own live positions:
//
//   light[k, g] = carried[k, g] x clamp(M_g(now) / M_g(rest), 1/8, 8)      per RGB channel
//
// carried = the rest light (EA's carried light, its hidden points rebuilt from the rest frame: gb_prep.py + cs_rebuild);
// M_g = the model's light of group g at the point. M(rest) is computed ONCE from the rest positions with the SAME
// pipeline, the same data and the same parameters (mode 0 of cs_light), and kept; each frame cs_light (mode 1) computes
// M(now) and writes the ratio x carried into the buffer EA's drawing reads (its geo.light). Where M(now) equals M(rest)
// bit for bit the light is carried exactly (select, no division), so with nothing moved the light buffer IS the carried
// light, bit for bit.
//
// The model (TAIL_LIVE3_PLAN GB step 3, in its order):
//  (a) the light of each group at the place: GA's SH (all 9 coefficients, evaluated with the bent normal below),
//      trilinear in GA's 2 cm probe grid (hardware filtering of rgba32float 3D textures);
//  (b) the sun's direct light: E_sun/pi x V(x) (GA's 1 cm visibility grid) x the strand factor below;
//  (c) the tail's own shadow: the live points' fibre cross-section (2 r x the point's share of its fibre's length) is
//      splatted trilinearly into a 4 mm density grid with integer atomics (fixed point: the sum does not depend on the
//      order of the parallel writes), turned into an extinction texture sigma = kappa x area / volume, and from every
//      node holding hair the optical depth is marched along 42 fixed directions; the transmittance toward the sun and
//      toward each group's main direction (GA's maindir at the node) is their lobe-weighted mean (lobe()); T_g = s_g exp(-kappa tau(dir_g)) + (1 - s_g) T_amb
//      with s_g GA's directional strength; the point reads T trilinearly; light through the hair beyond a straight
//      shadow (scattering) is a floor: Teff = m + (1 - m) T;
//      The same 42 transmittances give the hair's BENT NORMAL at the node: b = sum_a dir_a T_a / sum_a T_a (length 0
//      deep inside or in a uniform cloud, towards 1 at a surface): the side the hair is open to. The light on the
//      point is GA's SH irradiance evaluated with b as an unnormalised normal (homogeneous SH polynomials: b = 0 gives
//      the band-0 mean over all normals, |b| = 1 the irradiance of a surface facing b); for the sun's direct light
//      E/pi V ((1 - |b|)/4 + max(0, b . sun)). Variant "iso" (bent = 0): band 0 and the isotropic sun only.
//  (d) the strand's direction: f = 1 - kd s_g + kd s_g F, F = (4/pi) sin(t, l_g) x the diffuse cylinder's phase seen
//      from the camera (see strand()), l_g the group's main direction (GA's maindir at the point, strength s_g), the
//      sun's direct light with l = to_sun, s = 1. kd = 0 is the strand-blind variant.
//   M_sun = (S_sunind f_sunind Teff(T_sunind) + S_sundir f_sun Teff(T_sundir)); M_g = S_g f_g Teff(T_g) otherwise.
// The tangent t is the central difference of the point's live neighbours on its fibre.
import { GROUPS } from "/live/gpu/frame_pass.mjs";

export const LIGHT_VERSION = "l3c3-gb-light-7";
export const UNIT_M2 = 1e-10;           // fixed point of the splatted cross-section (m^2 per count)

const PHI = (1 + Math.sqrt(5)) / 2;
const AMB = (() => {
  const v = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) { v.push([0, a, b * PHI], [a, b * PHI, 0], [b * PHI, 0, a]); }
  const ico = v.map((p) => { const n = Math.hypot(...p); return p.map((x) => x / n); });
  // the icosphere of 42 directions: the 12 vertices and the 30 edge midpoints (edges = vertex pairs at the smallest
  // distance), normalised; more rays make the bent normal and the ambient change smoothly as a lock crosses them
  const out = ico.slice();
  let dmin = Infinity;
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) dmin = Math.min(dmin, Math.hypot(...ico[i].map((x, k) => x - ico[j][k])));
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) {
    if (Math.hypot(...ico[i].map((x, k) => x - ico[j][k])) < dmin * 1.01) {
      const m = ico[i].map((x, k) => x + ico[j][k]); const n = Math.hypot(...m); out.push(m.map((x) => x / n));
    }
  }
  if (out.length !== 42) throw new Error("icosphere: " + out.length);
  return out;
})();

const WGSL_COMMON = /* wgsl */ `
struct LU {
  oD: vec4f,      // density grid origin xyz, spacing h
  oP: vec4f,      // probe grid origin xyz, spacing
  oS: vec4f,      // sun visibility grid origin xyz, spacing
  toSun: vec4f,   // xyz
  sunE: vec4f,    // E_sun / pi, rgb
  prm: vec4f,     // kappa, m (scatter floor), kd (strand term), clamp hi (lo = 1 / hi)
  prm2: vec4f,    // sigma per count (UNIT / h^3), step growth, msun (the floor for the sun's direct light), -
  dD: vec4u,      // density grid dims, N points
  dP: vec4u,      // probe grid dims (nz of ONE stack), -
  dS: vec4u,      // sun grid dims
  md: vec4u,      // mode (0 rest -> Mrest, 1 live -> out), steps, -, -
  eye: vec4f,     // camera A1's eye (room m)
  dA: vec4u,      // the light grid's dims: every second node of the density grid (spacing 2 h)
  prm3: vec4f,    // LC: sdir (weight of the sun direct term), bentw (weight of the bent normal), ks (sheen), p (sheen exponent)
}
fn gridDims(d: vec4u) -> vec3f { return vec3f(f32(d.x), f32(d.y), f32(d.z)); }
`;

const WGSL_DEPOSIT = /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> lu: LU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> rad: array<f32>;
@group(0) @binding(4) var<storage, read> flags: array<u32>;
@group(0) @binding(5) var<storage, read_write> dens: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> occ: array<atomic<u32>>;   // light grid nodes a point reads
fn P(k: u32) -> vec3f { let i = 3u * k; return vec3f(rest[i] + disp[i], rest[i + 1u] + disp[i + 1u], rest[i + 2u] + disp[i + 2u]); }
@compute @workgroup_size(256) fn cs_deposit(@builtin(global_invocation_id) gid: vec3u) {
  let k = gid.x;
  if (k >= lu.dD.w) { return; }
  let p = P(k);
  let fl = flags[k];
  var len = 0.0;
  if ((fl & 1u) == 0u) { len += 0.5 * length(p - P(k - 1u)); }
  if ((fl & 2u) == 0u) { len += 0.5 * length(P(k + 1u) - p); }
  let a = 2.0 * rad[k] * len;                         // m^2
  let dm = gridDims(lu.dD);
  let g = clamp((p - lu.oD.xyz) / lu.oD.w, vec3f(0.0), dm - vec3f(1.0001));
  let i0 = vec3u(floor(g));
  let f = g - floor(g);
  let q = a / ${UNIT_M2.toExponential()};
  for (var c = 0u; c < 8u; c++) {
    let o = vec3u(c & 1u, (c >> 1u) & 1u, (c >> 2u) & 1u);
    let w = select(1.0 - f.x, f.x, o.x == 1u) * select(1.0 - f.y, f.y, o.y == 1u) * select(1.0 - f.z, f.z, o.z == 1u);
    let n = i0 + o;
    let idx = (n.z * lu.dD.y + n.y) * lu.dD.x + n.x;
    atomicAdd(&dens[idx], max(1u, u32(round(q * w))));   // >= 1: the density grid holds hair wherever a point is
  }
  let da = vec3f(f32(lu.dA.x), f32(lu.dA.y), f32(lu.dA.z));
  let ga = clamp((p - lu.oD.xyz) / (2.0 * lu.oD.w), vec3f(0.0), da - vec3f(1.0001));
  let j0 = vec3u(floor(ga));
  // Mark one cell. Every concurrent writer stores the same value.
  atomicStore(&occ[(j0.z * lu.dA.y + j0.y) * lu.dA.x + j0.x], 1u);
}`;

const WGSL_DTEX = /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> lu: LU;
@group(0) @binding(1) var<storage, read> dens: array<u32>;
@group(0) @binding(2) var dtex: texture_storage_3d<r32float, write>;
@group(0) @binding(3) var<storage, read_write> shadowBox: array<atomic<u32>, 6>;
var<workgroup> occupiedPlanes: atomic<u32>;
@compute @workgroup_size(4, 4, 4) fn cs_dtex(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  if (all(gid < lu.dD.xyz)) {
    let idx = (gid.z * lu.dD.y + gid.y) * lu.dD.x + gid.x;
    let d = dens[idx];
    textureStore(dtex, gid, vec4f(f32(d) * lu.prm2.x, 0.0, 0.0, 1.0));
    if (d != 0u) {
      let axis = gid & vec3u(3u);
      atomicOr(&occupiedPlanes, (1u << axis.x) | (16u << axis.y) | (256u << axis.z));
    }
  }
  workgroupBarrier();
  if (li == 0u) {
    let bits = atomicLoad(&occupiedPlanes);
    if (bits != 0u) {
      let masks = vec3u(bits, bits >> 4u, bits >> 8u) & vec3u(15u);
      let invLo = lu.dD.xyz - (gid + firstTrailingBit(masks));
      let hi = gid + firstLeadingBit(masks);
      atomicMax(&shadowBox[0], invLo.x);
      atomicMax(&shadowBox[1], invLo.y);
      atomicMax(&shadowBox[2], invLo.z);
      atomicMax(&shadowBox[3], hi.x);
      atomicMax(&shadowBox[4], hi.y);
      atomicMax(&shadowBox[5], hi.z);
    }
  }
}`;

// the field pass: per node that holds hair, the transmittances (12 ambient directions, the sun, the 5 groups' main
// directions), the bent normal, and the groups' light at the node with the self-shadow folded in:
//   G_g = S_g(b) Teff(T_g) (RGB), sdf = ((1 - |b|)/4 + max(0, b . sun)) Teff_sun(T_sun)
// packed in 4 rgba16float textures; the points read them trilinearly (every node a point reads holds a count)
function tWgsl(variant) {
  const bentOn = variant !== "iso";
  return /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> lu: LU;
@group(0) @binding(1) var<storage, read> occ: array<u32>;
@group(0) @binding(2) var dtex: texture_3d<f32>;
@group(0) @binding(3) var mdir: texture_3d<f32>;
@group(0) @binding(4) var smp: sampler;
@group(0) @binding(5) var shSunInd: texture_3d<f32>;
@group(0) @binding(6) var shSky: texture_3d<f32>;
@group(0) @binding(7) var shLamp: texture_3d<f32>;
@group(0) @binding(8) var shScreen: texture_3d<f32>;
@group(0) @binding(9) var shCeiling: texture_3d<f32>;
@group(0) @binding(10) var a0: texture_storage_3d<rgba16float, write>;
@group(0) @binding(11) var a1: texture_storage_3d<rgba16float, write>;
@group(0) @binding(12) var a2: texture_storage_3d<rgba16float, write>;
@group(0) @binding(13) var a3: texture_storage_3d<rgba16float, write>;
const AMB = array<vec3f, 42>(${AMB.map((v) => `vec3f(${v.map((x) => x.toFixed(9)).join(", ")})`).join(", ")});
fn march(p0: vec3f, dir: vec3f) -> f32 {
  let dm = gridDims(lu.dD);
  let h = lu.oD.w;
  var tau = 0.0;
  var s = 0.0;
  for (var i = 0u; i < lu.md.y; i++) {
    let ds = h * (1.0 + f32(i) * lu.prm2.y);
    let g = (p0 + dir * (s + 0.5 * ds) - lu.oD.xyz) / h;
    if (any(g < vec3f(0.0)) || any(g > dm - vec3f(1.0))) { break; }
    tau += textureSampleLevel(dtex, smp, (g + 0.5) / dm, 0.0).x * ds;
    s += ds;
    if (tau * lu.prm.x > 12.0) { break; }
  }
  return tau;
}
fn tx(tex: texture_3d<f32>, gp: vec3f, j: u32, nst: f32) -> vec4f {
  let dP = gridDims(lu.dP);
  return textureSampleLevel(tex, smp, vec3f((gp.x + 0.5) / dP.x, (gp.y + 0.5) / dP.y, (f32(j) * dP.z + gp.z + 0.5) / (nst * dP.z)), 0.0);
}
// the group's SH irradiance with an unnormalised normal b (homogeneous polynomials); 7 stacked rgba texels hold the 27
// coefficients c[k][ch] at slot k * 3 + ch (the order of ga_bake/bake.json)
fn S(tex: texture_3d<f32>, gp: vec3f, b: vec3f) -> vec3f {
  let a0 = tx(tex, gp, 0u, 7.0);
  var r = a0.xyz * 0.282095;
  ${bentOn ? `
  let a1 = tx(tex, gp, 1u, 7.0);
  let a2 = tx(tex, gp, 2u, 7.0);
  let a3 = tx(tex, gp, 3u, 7.0);
  let a4 = tx(tex, gp, 4u, 7.0);
  let a5 = tx(tex, gp, 5u, 7.0);
  let a6 = tx(tex, gp, 6u, 7.0);
  let c1 = vec3f(a0.w, a1.x, a1.y);
  let c2 = vec3f(a1.z, a1.w, a2.x);
  let c3 = a2.yzw;
  let c4 = a3.xyz;
  let c5 = vec3f(a3.w, a4.x, a4.y);
  let c6 = vec3f(a4.z, a4.w, a5.x);
  let c7 = a5.yzw;
  let c8 = a6.xyz;
  let r2 = dot(b, b);
  r = r + 0.488603 * (c1 * b.y + c2 * b.z + c3 * b.x)
        + 1.092548 * (c4 * b.x * b.y + c5 * b.y * b.z + c7 * b.x * b.z)
        + 0.315392 * c6 * (3.0 * b.z * b.z - r2) + 0.546274 * c8 * (b.x * b.x - b.y * b.y);` : ""}
  return max(r, vec3f(1e-12));
}
fn teff(T: f32) -> f32 { return lu.prm.y + (1.0 - lu.prm.y) * T; }
fn teffS(T: f32) -> f32 { return lu.prm2.z + (1.0 - lu.prm2.z) * T; }
// the transmittance toward a direction l: the 42 rays' transmittances weighted by a lobe max(0, dir . l)^4 (about
// 40 deg wide), so that a lock crossing one ray changes it smoothly
fn lobe(ts: ptr<function, array<f32, 42>>, l: vec3f) -> f32 {
  var sw = 0.0;
  var st = 0.0;
  for (var a = 0u; a < 42u; a++) { let c = max(0.0, dot(AMB[a], l)); let w = c * c * c * c; sw += w; st += w * (*ts)[a]; }
  return st / max(sw, 1e-9);
}
@compute @workgroup_size(4, 4, 4) fn cs_T(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid >= lu.dA.xyz)) { return; }
  let idx = (gid.z * lu.dA.y + gid.y) * lu.dA.x + gid.x;
  // The 8 corners of a cell are exactly the nodes that have that cell among
  // their 8 negative-offset neighbors. On the low faces duplicate the border.
  let ox = min(gid.x, 1u);
  let oy = min(gid.y, 1u) * lu.dA.x;
  let oz = min(gid.z, 1u) * lu.dA.x * lu.dA.y;
  let near = occ[idx] | occ[idx-ox] | occ[idx-oy] | occ[idx-ox-oy];
  let far = occ[idx-oz] | occ[idx-ox-oz] | occ[idx-oy-oz] | occ[idx-ox-oy-oz];
  if ((near | far) == 0u) { return; }    // no point reads this node this frame
  let kap = lu.prm.x;
  let p = lu.oD.xyz + vec3f(gid) * (2.0 * lu.oD.w);
  var amb = 0.0;
  var bent = vec3f(0.0);
  var ts: array<f32, 42>;
  for (var a = 0u; a < 42u; a++) { let ta = exp(-kap * march(p, AMB[a])); ts[a] = ta; amb += ta; bent += AMB[a] * ta; }
  bent = bent / max(amb, 1e-6);
  amb = amb / 42.0;
  ${bentOn ? "let b = bent * lu.prm3.y;" : "let b = vec3f(0.0);"}
  let tsun = lobe(&ts, lu.toSun.xyz);
  let dP = gridDims(lu.dP);
  let gp = clamp((p - lu.oP.xyz) / lu.oP.w, vec3f(0.0), dP - vec3f(1.0));
  var tg: array<f32, 5>;
  for (var j = 0u; j < 5u; j++) {
    let md = tx(mdir, gp, j, 5.0);
    let L = length(md.xyz);
    let s = clamp(md.w, 0.0, 1.0);
    var td = amb;
    if (L > 1e-6) { td = lobe(&ts, md.xyz / L); }
    tg[j] = s * td + (1.0 - s) * amb;
  }
  let g0 = S(shSunInd, gp, b) * teff(tg[0]);
  let g1 = S(shSky, gp, b) * teff(tg[1]);
  let g2 = S(shLamp, gp, b) * teff(tg[2]);
  let g3 = S(shScreen, gp, b) * teff(tg[3]);
  let g4 = S(shCeiling, gp, b) * teff(tg[4]);
  let sdf = ((1.0 - length(b)) * 0.25 + max(0.0, dot(b, lu.toSun.xyz))) * teffS(tsun);
  textureStore(a0, gid, vec4f(g0, g1.x));
  textureStore(a1, gid, vec4f(g1.yz, g2.xy));
  textureStore(a2, gid, vec4f(g2.z, g3));
  textureStore(a3, gid, vec4f(g4, sdf));
}`;
}

function lightWgsl(variant = "", weighted = false) {
  const strandOn = !variant.includes("nostrand");   // timing probe only: no strand term, no main-direction fetch
  return /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> lu: LU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> flags: array<u32>;
@group(0) @binding(4) var<storage, read> carried: array<f32>;
@group(0) @binding(5) var<storage, read_write> mrest: array<u32>;   // M(rest), 15 values as f16 pairs, 8 u32 a point
${weighted ? `// Reuse PU. Its first 192 bytes hold the camera and projection data.
struct WeightView { before: array<vec4f,12>, c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, }
@group(0) @binding(15) var<uniform> pu: WeightView;
@group(0) @binding(6) var<storage, read_write> col: array<vec4f>;` :
"@group(0) @binding(6) var<storage, read_write> outL: array<f32>;"}
@group(0) @binding(7) var<storage, read_write> cnt: array<atomic<u32>>;
@group(0) @binding(8) var smp: sampler;
@group(0) @binding(9) var a0: texture_3d<f32>;
@group(0) @binding(10) var a1: texture_3d<f32>;
@group(0) @binding(11) var a2: texture_3d<f32>;
@group(0) @binding(12) var a3: texture_3d<f32>;
@group(0) @binding(13) var vis: texture_3d<f32>;
@group(0) @binding(14) var mdir: texture_3d<f32>;
var<workgroup> wp: array<vec3f, 256>;
fn P(k: u32) -> vec3f { let i = 3u * k; return vec3f(rest[i] + disp[i], rest[i + 1u] + disp[i + 1u], rest[i + 2u] + disp[i + 2u]); }
fn tx(tex: texture_3d<f32>, gp: vec3f, j: u32, nst: f32) -> vec4f {
  let dP = gridDims(lu.dP);
  return textureSampleLevel(tex, smp, vec3f((gp.x + 0.5) / dP.x, (gp.y + 0.5) / dP.y, (f32(j) * dP.z + gp.z + 0.5) / (nst * dP.z)), 0.0);
}
// the strand factor about the light's direction l (strength s), seen from the camera direction v:
//   F = (4/pi) sin(t, l)  x  g(phi) / (4/pi^2),   g = (sin phi + (pi - phi) cos phi) / pi
// sin(t, l): a fibre lit across its length catches more light than one lit along it (Kajiya-Kay's diffuse term);
// g: a diffuse cylinder lit from l, seen from v, phi the angle between l and v about the fibre's axis (1 when lit from
// the camera's side, 0 when lit from straight behind); both factors average to 1 over directions.
// f = 1 - kd s + kd s F (kd = 0: the strand-blind variant)
// LC term (ii), THE SHEEN: the fibre's primary highlight (Kajiya-Kay's specular cone): light from l reflected by a fibre of
// tangent t leaves on the cone t . w = -t . l; seen from v the lobe is max(0, sin(t,l) sin(t,v) - (t.l)(t.v))^p (1 on the cone).
// Strength ks (prm3.z, the one calibrated number of this term) times the group's directional strength s; the exponent p (prm3.w) is
// fixed at 30 (half power about 12 degrees off the cone: a hair's longitudinal highlight width), not calibrated. ks = 0: no sheen.
fn sheen(t: vec3f, l: vec3f, s: f32, v: vec3f) -> f32 {
  let L = length(l);
  if (L < 1e-6 || lu.prm3.z <= 0.0) { return 0.0; }
  let ln = l / L;
  let tl = dot(t, ln);
  let tv = dot(t, v);
  let c = sqrt(max(0.0, 1.0 - tl * tl)) * sqrt(max(0.0, 1.0 - tv * tv)) - tl * tv;
  return lu.prm3.z * clamp(s, 0.0, 1.0) * pow(max(c, 0.0), lu.prm3.w);
}
fn strand(t: vec3f, l: vec3f, s: f32, v: vec3f) -> f32 {
  let L = length(l);
  if (L < 1e-6) { return 1.0; }
  let ln = l / L;
  let c = dot(t, ln);
  let sn = sqrt(max(0.0, 1.0 - c * c));
  let lp = ln - c * t;
  let vp = v - dot(v, t) * t;
  let a = length(lp) * length(vp);
  var g = 0.405284735;
  if (a > 1e-9) {
    let phi = acos(clamp(dot(lp, vp) / a, -1.0, 1.0));
    g = (sin(phi) + (3.14159265 - phi) * cos(phi)) * 0.318309886;
  }
  let F = 1.2732395 * sn * g * 2.4674011;
  let ks = lu.prm.z * clamp(s, 0.0, 1.0);
  return 1.0 - ks + ks * F;
}
// M is rounded to f16 (pack2x16float) before it is kept AND before it is compared, in both modes: the same rounding
// of the same value, so at rest M(now) equals M(rest) bit for bit
fn h2(a: f32, b: f32) -> u32 { return pack2x16float(vec2f(a, b)); }
fn out1(b: u32, mn: vec3f, mr: vec3f, g: u32) -> vec3f {
  let L = vec3f(carried[b], carried[b + 1u], carried[b + 2u]);
  let r = mn / mr;
  let hi = lu.prm.w;
  let rc = clamp(r, vec3f(1.0 / hi), vec3f(hi));
  let keep = (mn == mr) | !(mr > vec3f(0.0));
  let o = select(L * rc, L, keep);
  ${weighted ? "" : "outL[b] = o.x; outL[b + 1u] = o.y; outL[b + 2u] = o.z;"}
  if (any(r > vec3f(hi))) { atomicAdd(&cnt[g], 1u); }
  if (any(r < vec3f(1.0 / hi))) { atomicAdd(&cnt[5u + g], 1u); }
  return o;
}
@compute @workgroup_size(256) fn cs_light(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  let k = gid.x;
  let inb = k < lu.dD.w;
  var p = vec3f(0.0);
  if (inb) { p = P(k); }
  wp[li] = p;
  workgroupBarrier();
  if (!inb) { return; }
  let fl = flags[k];
  var pa = p;
  var pb = p;
  if ((fl & 1u) == 0u) { if (li > 0u) { pa = wp[li - 1u]; } else { pa = P(k - 1u); } }
  if ((fl & 2u) == 0u) { if (li < 255u) { pb = wp[li + 1u]; } else { pb = P(k + 1u); } }
  let dd = pb - pa;
  let ln = length(dd);
  let t = select(vec3f(0.0, 0.0, 1.0), dd / ln, ln > 1e-12);
  let gp = clamp((p - lu.oP.xyz) / lu.oP.w, vec3f(0.0), gridDims(lu.dP) - vec3f(1.0));
  let dS = gridDims(lu.dS);
  let gs = clamp((p - lu.oS.xyz) / lu.oS.w, vec3f(0.0), dS - vec3f(1.0));
  let V = textureSampleLevel(vis, smp, (gs + 0.5) / dS, 0.0).x;
  let dA = gridDims(lu.dA);
  let ud = (clamp((p - lu.oD.xyz) / (2.0 * lu.oD.w), vec3f(0.0), dA - vec3f(1.0)) + 0.5) / dA;
  let A0 = textureSampleLevel(a0, smp, ud, 0.0);
  let A1 = textureSampleLevel(a1, smp, ud, 0.0);
  let A2 = textureSampleLevel(a2, smp, ud, 0.0);
  let A3 = textureSampleLevel(a3, smp, ud, 0.0);
  let sunv = lu.toSun.xyz;
  let v = normalize(lu.eye.xyz - p);
  ${strandOn ? `let m0 = tx(mdir, gp, 0u, 5.0);
  let m1 = tx(mdir, gp, 1u, 5.0);
  let m2 = tx(mdir, gp, 2u, 5.0);
  let m3 = tx(mdir, gp, 3u, 5.0);
  let m4 = tx(mdir, gp, 4u, 5.0);` : "let m0 = tx(mdir, gp, 0u, 5.0) * 0.0; let m1 = m0; let m2 = m0; let m3 = m0; let m4 = m0;"}
  let M0 = A0.xyz * (strand(t, m0.xyz, m0.w, v) + sheen(t, m0.xyz, m0.w, v)) + lu.sunE.xyz * lu.prm3.x * (V * A3.w * (strand(t, sunv, 1.0, v) + sheen(t, sunv, 1.0, v)));
  let M1 = vec3f(A0.w, A1.x, A1.y) * (strand(t, m1.xyz, m1.w, v) + sheen(t, m1.xyz, m1.w, v));
  let M2 = vec3f(A1.z, A1.w, A2.x) * (strand(t, m2.xyz, m2.w, v) + sheen(t, m2.xyz, m2.w, v));
  let M3 = A2.yzw * (strand(t, m3.xyz, m3.w, v) + sheen(t, m3.xyz, m3.w, v));
  let M4 = A3.xyz * (strand(t, m4.xyz, m4.w, v) + sheen(t, m4.xyz, m4.w, v));
  let q = array<u32, 8>(h2(M0.x, M0.y), h2(M0.z, M1.x), h2(M1.y, M1.z), h2(M2.x, M2.y), h2(M2.z, M3.x), h2(M3.y, M3.z), h2(M4.x, M4.y), h2(M4.z, 0.0));
  let mb = k * 8u;
  if (lu.md.x == 0u) {
    for (var i = 0u; i < 8u; i++) { mrest[mb + i] = q[i]; }
    return;
  }
  let n0 = unpack2x16float(q[0]); let n1 = unpack2x16float(q[1]); let n2 = unpack2x16float(q[2]); let n3 = unpack2x16float(q[3]);
  let n4 = unpack2x16float(q[4]); let n5 = unpack2x16float(q[5]); let n6 = unpack2x16float(q[6]); let n7 = unpack2x16float(q[7]);
  let r0 = unpack2x16float(mrest[mb]); let r1 = unpack2x16float(mrest[mb + 1u]); let r2 = unpack2x16float(mrest[mb + 2u]); let r3 = unpack2x16float(mrest[mb + 3u]);
  let r4 = unpack2x16float(mrest[mb + 4u]); let r5 = unpack2x16float(mrest[mb + 5u]); let r6 = unpack2x16float(mrest[mb + 6u]); let r7 = unpack2x16float(mrest[mb + 7u]);
  let b = k * 15u;
  let L0 = out1(b, vec3f(n0, n1.x), vec3f(r0, r1.x), 0u);
  let L1 = out1(b + 3u, vec3f(n1.y, n2), vec3f(r1.y, r2), 1u);
  let L2 = out1(b + 6u, vec3f(n3, n4.x), vec3f(r3, r4.x), 2u);
  let L3 = out1(b + 9u, vec3f(n4.y, n5), vec3f(r4.y, r5), 3u);
  let L4 = out1(b + 12u, vec3f(n6, n7.x), vec3f(r6, r7.x), 4u);
  ${weighted ? `let c = pu.c0.xyz * L0 + pu.c1.xyz * L1 + pu.c2.xyz * L2 + pu.c3.xyz * L3 + pu.c4.xyz * L4;
  col[k] = vec4f(c, 1.0);` : ""}
}`;
}

const WGSL_REBUILD = /* wgsl */ `
struct RU { n: u32, hi: f32, a: u32, b: u32, }
@group(0) @binding(0) var<uniform> ru: RU;
@group(0) @binding(1) var<storage, read> lv0: array<f32>;
@group(0) @binding(2) var<storage, read> src: array<u32>;
@group(0) @binding(3) var<storage, read> rr: array<f32>;
@group(0) @binding(4) var<storage, read> mrest: array<u32>;   // packed as in cs_light
fn mr(k: u32, j: u32) -> f32 { let w = unpack2x16float(mrest[k * 8u + j / 2u]); return select(w.x, w.y, (j & 1u) == 1u); }
@group(0) @binding(5) var<storage, read_write> carried: array<f32>;
@group(0) @binding(6) var<storage, read_write> cnt: array<atomic<u32>>;
@compute @workgroup_size(256) fn cs_rebuild(@builtin(global_invocation_id) gid: vec3u) {
  let k = gid.x;
  if (k >= ru.n) { return; }
  let s = src[k];
  var hit = false;
  for (var g = 0u; g < 5u; g++) {
    let b = (k * 5u + g) * 3u;
    let bs = (s * 5u + g) * 3u;
    for (var c = 0u; c < 3u; c++) {
      if (s == k) { carried[b + c] = lv0[b + c]; continue; }
      let j = g * 3u + c;
      let r = mr(k, j) / mr(s, j);
      let rc = clamp(r, 1.0 / ru.hi, ru.hi);
      hit = hit || r != rc;
      carried[b + c] = lv0[bs + c] * rr[3u * k + c] * select(rc, 1.0, !(mr(s, j) > 0.0));
    }
  }
  if (hit) { atomicAdd(&cnt[10], 1u); }
  if (s != k) { atomicAdd(&cnt[11], 1u); }
}`;

async function compile(device, code, label, errors) {
  const module = device.createShaderModule({ code, label });
  const ci = await module.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: label, message: m.message, line: m.lineNum });
  return module;
}

// texture helpers: data in x-fastest order
function tex3d(device, { w, h, d, format, data, bpp, storage = false, label }) {
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | (storage ? GPUTextureUsage.STORAGE_BINDING : 0);
  const t = device.createTexture({ size: [w, h, d], dimension: "3d", format, usage, label });
  if (data) device.queue.writeTexture({ texture: t }, data, { bytesPerRow: w * bpp, rowsPerImage: h }, [w, h, d]);
  return t;
}
// numpy C order (nx, ny, nz, ...comp) -> x-fastest volume of C components, optionally stacking S stacks along z
function cToXFast(src, nx, ny, nz, comp, pick) {
  // pick(srcBase, out, outBase): writes C floats for the node whose source record starts at srcBase
  const out = new Float32Array(nx * ny * nz * comp);
  const rec = src.length / (nx * ny * nz);
  for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) for (let iz = 0; iz < nz; iz++) {
    const s = ((ix * ny + iy) * nz + iz) * rec;
    const o = ((iz * ny + iy) * nx + ix) * comp;
    pick(src, s, out, o);
  }
  return out;
}

// bake: { meta (bake.json), sh: { sun_ind, sky, lamp, screen, ceiling: Float32Array (nx, ny, nz, 9, 3) }, vis: Float32Array
//   (sx, sy, sz), mdir: { same keys: Float32Array (nx, ny, nz, 4) } }
// geo: { restBuf, dispBuf (live d'), zeroDispBuf (zeros), radBuf, outBuf (the drawing's light buffer), fibreOff (Uint32Array F + 1) }
export async function createLightModel(device, { N, geo, bake, eye, variant = "bent", h = 0.004, steps = 48, grow = 1 / 16, errors = [] }) {
  if (!eye) throw new Error("createLightModel: the camera's eye is needed (the strand term is seen from it)");
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
  const mk = (size, label) => device.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage: SB, label });
  const pg = bake.meta.probe_grid, sg = bake.meta.sun_visibility_grid;
  const [nx, ny, nz] = pg.shape_xyz;
  const [sx, sy, sz] = sg.shape_xyz;
  const ext = [(nx - 1) * pg.spacing_m, (ny - 1) * pg.spacing_m, (nz - 1) * pg.spacing_m];
  const dD = ext.map((e) => Math.round(e / h) + 1);
  const nD = dD[0] * dD[1] * dD[2];
  const dA = dD.map((n) => Math.floor((n - 1) / 2) + 1);
  const nA = dA[0] * dA[1] * dA[2];
  // flags: bit 0 first point of its fibre, bit 1 last
  const flags = new Uint32Array(N);
  const off = geo.fibreOff;
  for (let f = 0; f + 1 < off.length; f++) { flags[off[f]] |= 1; flags[off[f + 1] - 1] |= 2; }
  const flagsBuf = mk(N * 4, "gb-flags");
  device.queue.writeBuffer(flagsBuf, 0, flags);
  const B = {
    flags: flagsBuf,
    dens: mk(nD * 4, "gb-dens"),
    shadowBox: mk(24, "gb-shadow-bounds"),
    occ: mk(nA * 4, "gb-occ"),
    carried: mk(N * 60, "gb-carried"),
    mrest: mk(N * 32, "gb-mrest"),
    cnt: mk(64, "gb-cnt"),
    lv0: null, src: null, rr: null,
  };
  // the bake as textures
  const shKeys = ["sun_ind", "sky", "lamp", "screen", "ceiling"];
  const NST = 7;   // 27 coefficients (9 x RGB) in 7 rgba texels
  const shTex = {};

  for(const key of shKeys){
    if(globalThis.scheduler?.yield)await globalThis.scheduler.yield();
    const a = bake.sh[key];
    const vol = new Float32Array(nx * ny * nz * NST * 4);
    for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) for (let iz = 0; iz < nz; iz++) {
      const s = ((ix * ny + iy) * nz + iz) * 27;
      for (let q = 0; q < 27; q++) {
        const stack = q >> 2, comp = q & 3;
        vol[(((stack * nz + iz) * ny + iy) * nx + ix) * 4 + comp] = a[s + q];
      }
    }
    shTex[key] = tex3d(device, { w: nx, h: ny, d: nz * NST, format: "rgba32float", bpp: 16, data: vol, label: `gb-sh-${key}` });
  }
  const mvol = new Float32Array(nx * ny * nz * 5 * 4);
  shKeys.forEach((key, j) => {
    const a = bake.mdir[key];
    for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) for (let iz = 0; iz < nz; iz++) {
      const s = ((ix * ny + iy) * nz + iz) * 4;
      const o = (((j * nz + iz) * ny + iy) * nx + ix) * 4;
      for (let c = 0; c < 4; c++) mvol[o + c] = a[s + c];
    }
  });
  const mdirTex = tex3d(device, { w: nx, h: ny, d: nz * 5, format: "rgba32float", bpp: 16, data: mvol, label: "gb-mdir" });
  const visTex = tex3d(device, { w: sx, h: sy, d: sz, format: "r32float", bpp: 4, data: cToXFast(bake.vis, sx, sy, sz, 1, (s, i, o, j) => { o[j] = s[i]; }), label: "gb-vis" });
  const dTex = tex3d(device, { w: dD[0], h: dD[1], d: dD[2], format: "r32float", bpp: 4, storage: true, label: "gb-dtex" });
  const aTex = [0, 1, 2, 3].map((i) => tex3d(device, { w: dA[0], h: dA[1], d: dA[2], format: "rgba16float", bpp: 8, storage: true, label: `gb-a${i}` }));
  const smp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge" });
  const texBytes = 5 * nx * ny * nz * NST * 16 + nx * ny * nz * 5 * 16 + sx * sy * sz * 4 + nD * 4 + nA * 4 * 8;

  device.pushErrorScope("validation");
  const mDep = await compile(device, WGSL_DEPOSIT, "gb_deposit", errors);
  const mDtex = await compile(device, WGSL_DTEX, "gb_dtex", errors);
  const mT = await compile(device, tWgsl(variant.replace("nostrand", "")), `gb_T_${variant}`, errors);
  const mL = await compile(device, lightWgsl(variant), "gb_light", errors);
  const mR = await compile(device, WGSL_REBUILD, "gb_rebuild", errors);
  const pDep = await device.createComputePipelineAsync({ label: "gb_deposit", layout: "auto", compute: { module: mDep, entryPoint: "cs_deposit" } });   // VK: async (VK1)
  const pDtex = await device.createComputePipelineAsync({ label: "gb_dtex", layout: "auto", compute: { module: mDtex, entryPoint: "cs_dtex" } });   // VK: async (VK1)
  const pT = await device.createComputePipelineAsync({ label: "gb_T", layout: "auto", compute: { module: mT, entryPoint: "cs_T" } });   // VK: async (VK1)
  const pL = await device.createComputePipelineAsync({ label: "gb_light", layout: "auto", compute: { module: mL, entryPoint: "cs_light" } });   // VK: async (VK1)
  const pR = await device.createComputePipelineAsync({ label: "gb_rebuild", layout: "auto", compute: { module: mR, entryPoint: "cs_rebuild" } });   // VK: async (VK1)
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope:validation", pass: "gb_create", message: String(e.message) });

  const U = { rest: device.createBuffer({ size: 224, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "gb-u-rest" }),
    live: device.createBuffer({ size: 224, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "gb-u-live" }) };
  const ruBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "gb-ru" });
  let params = { kappa: 0.03, m: 0.2, kd: 1, hi: 8 };
  function writeU() {
    for (const [which, mode] of [["rest", 0], ["live", 1]]) {
      const ab = new ArrayBuffer(224);
      const f = new Float32Array(ab), u = new Uint32Array(ab);
      f.set([pg.origin[0], pg.origin[1], pg.origin[2], h], 0);
      f.set([pg.origin[0], pg.origin[1], pg.origin[2], pg.spacing_m], 4);
      f.set([sg.origin[0], sg.origin[1], sg.origin[2], sg.spacing_m], 8);
      f.set([...bake.meta.sun.to_sun, 0], 12);
      f.set([...bake.meta.sun.E_over_pi_rgb, 0], 16);
      f.set([params.kappa, params.m, params.kd, params.hi], 20);
      f.set([UNIT_M2 / (h * h * h), grow, params.msun ?? params.m, 0], 24);
      u.set([dD[0], dD[1], dD[2], N], 28);
      u.set([nx, ny, nz, 0], 32);
      u.set([sx, sy, sz, 0], 36);
      u.set([mode, steps, 0, 0], 40);
      f.set([eye[0], eye[1], eye[2], 0], 44);
      u.set([dA[0], dA[1], dA[2], 0], 48);
      f.set([params.sdir ?? 1, params.bentw ?? 1, params.ks ?? 0, params.sp ?? 30], 52);   // LC: sdir, bentw, sheen ks, sheen exponent
      device.queue.writeBuffer(U[which], 0, ab);
    }
    const ab = new ArrayBuffer(16);
    new Uint32Array(ab).set([N, 0, 0, 0]);
    new Float32Array(ab)[1] = params.hi;
    device.queue.writeBuffer(ruBuf, 0, ab);
  }
  writeU();
  const bg = (pipe, entries) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries.map((r, i) => ({ binding: i, resource: r })) });
  const buf = (b) => ({ buffer: b });
  const BG = {};
  for (const which of ["rest", "live"]) {
    const dsp = which === "rest" ? geo.zeroDispBuf : geo.dispBuf;
    BG[which] = {
      dep: bg(pDep, [buf(U[which]), buf(geo.restBuf), buf(dsp), buf(geo.radBuf), buf(B.flags), buf(B.dens), buf(B.occ)]),
      dtex: bg(pDtex, [buf(U[which]), buf(B.dens), dTex.createView(), buf(B.shadowBox)]),
      T: bg(pT, [buf(U[which]), buf(B.occ), dTex.createView(), mdirTex.createView(), smp, ...shKeys.map((k) => shTex[k].createView()), ...aTex.map((t) => t.createView())]),
      L: bg(pL, [buf(U[which]), buf(geo.restBuf), buf(dsp), buf(B.flags), buf(B.carried), buf(B.mrest), buf(geo.outBuf), buf(B.cnt), smp,
        ...aTex.map((t) => t.createView()), visTex.createView(), mdirTex.createView()]),
    };
  }
  let direct = null;
  let rebuildBG = null;
  const wg = [Math.ceil(dD[0] / 4), Math.ceil(dD[1] / 4), Math.ceil(dD[2] / 4)];
  const wgA = [Math.ceil(dA[0] / 4), Math.ceil(dA[1] / 4), Math.ceil(dA[2] / 4)];
  function encodeField(enc, which) {
    enc.clearBuffer(B.dens);
    enc.clearBuffer(B.shadowBox);
    enc.clearBuffer(B.occ);
    let cp = enc.beginComputePass({ label: "gb_deposit" });
    cp.setPipeline(pDep); cp.setBindGroup(0, BG[which].dep); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end();
    cp = enc.beginComputePass({ label: "gb_dtex" });
    cp.setPipeline(pDtex); cp.setBindGroup(0, BG[which].dtex); cp.dispatchWorkgroups(...wg); cp.end();
    cp = enc.beginComputePass({ label: "gb_T" });
    cp.setPipeline(pT); cp.setBindGroup(0, BG[which].T); cp.dispatchWorkgroups(...wgA); cp.end();
  }
  function encodePoints(enc, which) {
    const cp = enc.beginComputePass({ label: "gb_light" });
    cp.setPipeline(pL); cp.setBindGroup(0, BG[which].L); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end();
  }
  return {
    B, dD, nD, dA, nA, texBytes, AMB,
    bufBytes: N * 4 + nD * 4 + nA * 4 + N * 60 + N * 32 + 64 + 24,
    textures: { dTex, aTex, shTex, mdirTex, visTex, smp },   // RB: the bake's textures exposed (read by rb_draw/rib_gpu.mjs)
    get params() { return { ...params }; },
    setParams(p) { params = { ...params, ...p }; writeU(); },
    // the carried light directly (a file), or rebuilt on the GPU from EA's light, the classification and M(rest)
    setCarried(data) { device.queue.writeBuffer(B.carried, 0, data); },
    setRebuildInputs({ lv0, src, rr }) {
      B.lv0 = mk(N * 60, "gb-lv0"); device.queue.writeBuffer(B.lv0, 0, lv0);
      B.src = mk(N * 4, "gb-src"); device.queue.writeBuffer(B.src, 0, src);
      B.rr = mk(N * 12, "gb-rr"); device.queue.writeBuffer(B.rr, 0, rr);
      rebuildBG = bg(pR, [buf(ruBuf), buf(B.lv0), buf(B.src), buf(B.rr), buf(B.mrest), buf(B.carried), buf(B.cnt)]);
    },
    // M(rest): the field and the points at the rest positions (mode 0)
    encodeRest(enc) { encodeField(enc, "rest"); encodePoints(enc, "rest"); },
    encodeRebuild(enc) {
      const cp = enc.beginComputePass({ label: "gb_rebuild" });
      cp.setPipeline(pR); cp.setBindGroup(0, rebuildBG); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end();
    },
    // each frame: the field at the live positions, then the light (mode 1) into geo.outBuf
    // Attach after the full per-group reference preparation. Keep that path for
    // diagnostics, redrawing an existing frame, and non-A quality modes.
    async attachWeighted(renderer) {
      const out = await renderer.prepareWeighted();
      const module = await compile(device, demandWGSL(lightWgsl(variant, true)), "gb_light_weighted", errors);
      const pipe = await device.createComputePipelineAsync({ label: "gb_light_weighted", layout: "auto", compute: { module, entryPoint: "cs_light" } });   // VK: async (VK1)
      const group = bg(pipe, [buf(U.live), buf(out.pos), buf(out.needed), buf(B.flags), buf(B.carried), buf(B.mrest), buf(out.col), buf(B.cnt), smp,
        ...aTex.map(t => t.createView()), visTex.createView(), mdirTex.createView(), buf(out.puBuf)]);
      direct = { lit: out.lit, pending:out.pending, shade(enc) {
        const cp = enc.beginComputePass({label:"gb_light"});
        cp.setPipeline(pipe); cp.setBindGroup(0,group);
        cp.dispatchWorkgroups(Math.ceil(N/256)); cp.end();
      }};
    },
    encodeLive(enc, drawNow = false) {
      encodeField(enc, "live");
      if (!drawNow || !direct) { encodePoints(enc, "live"); return; }
      direct.lit.add(enc);
      direct.pending.set(enc,direct.shade);
    },
    encodeField, encodePoints,
    clearCounters(enc) { enc.clearBuffer(B.cnt); },
    labels: ["gb_deposit", "gb_dtex", "gb_T", "gb_light"],
  };
}
export { GROUPS };

function demandWGSL(code) {
  const replace=(before,after)=>{
    if(code.split(before).length!==2) throw Error("Weighted shader mismatch: "+before);
    code=code.replace(before,after);
  };
  replace("var<storage, read> disp: array<f32>;", "var<storage, read> need: array<u32>;");
  replace("rest[i] + disp[i], rest[i + 1u] + disp[i + 1u], rest[i + 2u] + disp[i + 2u]",
    "rest[i], rest[i + 1u], rest[i + 2u]");
  // All lanes load their position before early return. A hidden point
  // can still define the tangent of a visible neighbour.
  replace("if (!inb) { return; }",`if (!inb) { return; }
  if (need[0] != 0u && (need[1u+(k>>5u)] & (1u<<(k&31u))) == 0u) { return; }`);
  return code;
}
