// JOB L4a, unit WA: A CHANGED COPY of qb_levels/strands_qb.mjs (sha256 in wa_weights/copies.json). Changed, marked "WA": A COLOUR PER GROUP.
//  The five weights become five colours (r, g, b each; the exposure folded in by the harness): setUniforms(camU, w, opt) takes w as
//  five scalars (as before: each is used as (s, s, s)) or fifteen numbers (sun r g b, sky r g b, lamp, screen, ceiling). The points
//  pass (the hair's colour sum_g w_g L_g), the compose (the still layer outside and inside the region, the stored difference D_g and
//  RB-d's stored frame Fs) multiply by the colour per channel where they multiplied by the scalar: x * (s, s, s) is the same IEEE
//  product per channel as x * s, so at all ones (and at any five scalars) every value is the one the copy computed. The colours ride
//  in new uniform slots appended to PU (c0..c4) and CU (c0..c4); the old w / w4 slots keep the scalars (the first channel) and are
//  read by nothing. rib.setWeights gets the fifteen numbers. Nothing else changed.
// JOB L3n, unit QA: A CHANGED COPY of lb_ribbon/strands_lb.mjs (sha256 6b7aad34..., qa_levers/copies.json). LB's drawing EXACTLY while
// every lever is off (the default): the level-0 shaders are LB's text, unchanged, and every added path is chosen by setQa(). Marked QA:
//  QA-X2 (exact) keysco: ea_keys by the workgroup: 64 lanes take 32 consecutive fibres, load their points' depths (consecutive
//        lanes, consecutive points) into workgroup memory, and lane f < 32 sums its fibre in LB's order (s = 0; s += z root to
//        tip; key = s / n): the same additions, the same bits; LB's pass reads 41,250 scattered strides of 16 bytes.
//  QA-F  (lossy) step: only fibres f % step == 0 are drawn (LB's own KU.step, "the cost guide"; the ranks drawn = ceil(F / step),
//        the fixed subset every frame); their width is made up by wscale (= step by default: the projected width summed
//        across the tail per unit length is kept, so a tail of separate fibres keeps its coverage; where fibres overlap the
//        coverage saturates either way). Positions untouched: the per-point pass still runs for every point.
//  QA-S  (lossy) sres: the strand pass drawn at a lower resolution inside the region (LW x LH = ceil(RW s) x ceil(RH s)) into its
//        own targets, its depth the full-resolution depth1 (still depth + ribbons, after rb_depth) at the nearest pixel of the
//        low pixel's centre; the pixel filter is one LOW pixel wide; the ribbons' masks read at the full-resolution pixel
//        under the low pixel's centre; then qa_up writes accA / accU over the region by bilinear filtering (outside the
//        region they keep the strand pass's clear values). The compose, capture and prep read accA / accU as before.
//  depth1 gets TEXTURE_BINDING (for QA-S; no value changes).
//  QA REPAIR (round 2): out8 gets COPY_DST (the harness copies the held untouched frame into it; no value changes).
// JOB L3k, unit LB: A CHANGED COPY of rc_draw/strands_rc.mjs (sha256 in lb_ribbon/copies.json). Changes marked LB:
//  LB-a the edge over hair: the ribbons' colour (rib.encodeColor) is drawn BEFORE the depth and the strands. A strand fragment in the
//       region whose depth is behind the ribbons' nearest depth (rib.T.ribZ, the largest of its 3 x 3 neighbourhood, reverse z) where
//       the ribbons' coverage aR > 0 has its colour times (1 - aR) and writes accU.g = 1 (blended as the colour is), so after the pass
//       accU.g = Tf - T (Tf: the transmittance of the hair in front of the ribbons). The compose then draws
//       lin = S (1 - aR) T + R Tf + A (+ the stored difference), and where accU.g = 0 keeps RC's expression unchanged.
//  LB-b the shade: per group g, s_g = clamp(1 - k_g b(p + o_g), 0, 1) with b = the ribbons' tent-blurred coverage (rib layer 2 .x, at
//       rest .y); inside the place (inR) the still layer's group g is multiplied by s_g; elsewhere in the region by
//       min(1, s_g / s_g,rest) (darkening only where the ribbons are now; 1 at rest by test). k = 0: RC's still layer.
//  LB-c encodeCapture also keeps the rest's blurred coverage (rib.encodeKeepRest); the renderer exposes rib.
//  LB REPAIR (round 2) LB-e: the still layer's shade s_g = 1 - k_g b(p + o_g) P(p) with P = ribM layer 2 .z at the receiving pixel
//       (rib_lb.mjs setProx; 1 when no map is given, which is round 1's shade inside the blurred box).
// JOB L3h, unit RC: A COPY of rb_draw/strands_rb.mjs (sha256 in rc_draw/copies.json). One change, marked RC: setFlags({ liveonly: 1 })
// sets m.w = 1, and then on a pixel of RMASK (inR) the stored difference's weight is 0 and RB-d's clamp is off: the LIVE-ONLY drawing
// (still T + A with the live ribbons). liveonly 0 (the default): RB's arithmetic unchanged. And debug 3 (a read-back only): lin = the
// still layer of the region BEFORE the ribbons are laid over it (for the CPU reference's compose).
// JOB L3g, unit RB: A CHANGED COPY of hb_cost/strands_hb.mjs (sha256 in rb_draw/copies.json). HB's drawing exactly when no ribbon module is
// given (rib = null: flag m.z = 0, the compose's arithmetic is HB's). With rib (rb_draw/rib_gpu.mjs), marked RB:
//  RB-a  encodeDraw: rib.encodeCompute (vertex light, travel, the stored frame's weight wr) first; after ea_depth the ribbons'
//        depth into depth1 (rib.encodeDepth: hair behind a ribbon is hidden); after the strands the ribbons' colour (rib.encodeColor
//        into ribA, premultiplied, coverage in alpha);
//  RB-b  compose, on a pixel of RMASK (wr.y = 1: the soft parts' rest place grown 2 px): the still layer is BASE_g x Tnow_g (BASE
//        = the page's base textures, which RB's page loads as S0 = BASE + m (MID - BASE), rb_draw/prep/s0_*), the live ribbons over it
//        (still = still (1 - ribA.a) + ribA.rgb, on every region pixel), and the stored difference D added with weight
//        min(the hair's weight, wr.x) where live rest hair was, wr.x elsewhere (wr.x = 1 exactly while no owner vertex moved);
//  RB-c  setUniforms also gives rib the group weights; debug 2 writes (wgt, inR, ribA.a, wr.x) into lin.
//  RB-d  (round 2) on a pixel of RMASK with the stored difference on (m.x = 1), the sum lin = live + wgt D is clamped, per channel,
//        between the live drawing (live = still T + A) and the stored frame (Fs = sum_g FULL_g w_g): the carried difference may
//        bring the pixel back to the stored frame but never past it nor past the live drawing (round 1's dark or saturated dots at
//        a ribbon's edge before 1.5 px of travel). wgt = 0 gives live exactly; elsewhere the arithmetic is round 1's.
// JOB L3c4, unit HB: A CHANGED COPY of gc_still/strands_gc.mjs (sha256 in hb_cost/copies.json). GC's drawing, with two
// switches (defaults = GC's drawing exactly):
//  HB-S1 accUFormat: the format of the strand pass's second target accU ("rgba32float" as GC, or "r32float"): only its red
//        channel is ever read (the compose's w, the capture), and the blend of the red channel is the same arithmetic in
//        either format (src x src alpha + dst x (1 - src alpha)), so the values read are the same; 12 of 32 bytes of blend
//        traffic per fragment fewer.
//  HB-S3 indexed: each segment's quad drawn from an index buffer [0, 1, 2, 2, 1, 5] instead of six vertices: the vertex
//        shader is unchanged and sees the same vertex_index values for the four distinct corners (3 and 4 were copies of 2
//        and 1), the two triangles have the same corners in the same order, so the same fragments; the vertex shader runs
//        about 4 times per quad instead of 6 (a non-indexed draw reuses no vertex).
//  HB-S2 M: the window of segments a fragment owns and sums (GC: 3); a cost lever whose picture is measured (HB3, HB4).
// JOB L3c3, unit GC: A CHANGED COPY of gb_light/tools/strands_ea_zr.mjs (sha256 bbb78c08..., itself EA's strands_ea.mjs with
// GB's composeLoad switch; gc_still/copies.json). The points, the order and the strand coverage are EA's, unchanged. Changed
// (every change marked "GC"):
//  GC-a  the compose targets are always LOADED, never cleared (ruling 18: the RTX's D3D12 path left 16 x 16 tiles of the
//        clear value in a cleared rgba32float target; the full-screen triangle writes every pixel either way);
//  GC-b  ea_points also writes each point's TRAVEL in pixels: |d| fx / depth (its 3-D move from rest seen at its depth);
//  GC-c  the strand pass has a SECOND OUTPUT, accU, blended over exactly as the colour is: per fragment the coverage-
//        weighted mean of g = clamp(1 - travel / TAU_PX, 0, 1) along its segments, so accU = the coverage of hair that has
//        not moved (fades to 0 within TAU_PX = 1.5 px of travel), seen through the hair in front of it;
//  GC-d  the compose pass makes the STILL SCENE per light group from the region's tables (the clip crop): on pixels hair
//        covers at rest (H: FULL's tail id or the live rest drawing's coverage > 0.005, the tie excluded) BASE x Tnow; on every
//        other pixel of the region FULL + BASE x (Tnow - Trest) (exact at rest: Tnow = Trest bit for bit); outside the
//        region FULL; T = the tail's transmittance at the pixel's place (gc_still/still_gpu.mjs);
//  GC-e  the UNTOUCHED FRAME: lin += w x sum_g w_g D_g, D_g = FULL_g - (the live frame drawn at rest, group g alone),
//        stored once (encodeKeepGroup / encodeDprep, after encodeCapture), w = min(accU / accU_rest, ramp(cov) /
//        ramp(cov_rest)) clamped to [0, 1] where cov_rest > 0.005, else 0; ramp(c) = clamp((c - 0.005) / 0.005, 0, 1).
//        With nothing moved w = 1 exactly (equal values give 1 by test) and the frame is FULL; where no live hair covers a
//        pixel (cov < 0.005) w = 0;
//  GC-f  a debug switch: the compose writes (w, still-from-BASE, cov, accU) into lin instead of the picture.
// (was) JOB L3c2, unit EA: THE STRANDS DRAWN RIGHT. A changed COPY of db_tail/strands.mjs (sha256 59001c7b..., listed in
// ea_draw/copies.json). DB's depth pass, its compose pass (still = per group mix(FULL, BASE, mask), lin = still x T + C,
// DA's table and code8) and its sorted blend (C = c a + C (1 - a), T = T (1 - a)) are kept as they were. Changed:
//
// 1. COVERAGE (the beads). DB evaluated a 1-D filter across the strand at the pixel centre (a gaussian of sigma 0.208 px,
//    or a 1 px box). Sampled on the pixel lattice, such a filter does not sum to a constant: a strand lying between two
//    pixel rows gets far less summed coverage than one lying on a row (EA1 measures it), and a slanted strand pulses
//    along its length. Here the coverage of a pixel p is the strand's line integral through a SEPARABLE pixel filter K:
//        a(p) = sum over segments j of  integral_0^L_j  w_j(s) K(p - x_j(s)) ds,     K(u, v) = k(u) k(v)
//    with k the tent of radius 1 px (or the box of width 1 px). Both k sum to exactly 1 over the integer lattice for
//    every offset, so for a straight strand the coverage summed across it, per pixel of its length, is exactly its width
//    w, wherever it lies inside a pixel. The integral is exact: the segment is clipped to K's support and cut where u or
//    v crosses 0; on each piece the integrand is a cubic in s (linear width x a product of two linear factors), which
//    2-point Gauss-Legendre integrates exactly. w_j(s) is the strand's width in px (2 r fx / d), linear along the
//    segment; the colour is integrated the same way (its weight-averaged value).
// 2. ONE FRAGMENT PER FIBRE AND PIXEL. Neighbouring segments' supports overlap, and two fragments of one fibre at one
//    pixel would be blended over each other (a1 + a2 - a1 a2, not a1 + a2). So each segment's quad covers its whole
//    support (the segment grown by K's reach), and a fragment draws only if its own segment is the fibre's nearest one
//    to the pixel (L-infinity distance; ties to the lower index) among the segments within +-M of it on the fibre; that
//    one fragment sums the coverage of all those segments. Each pixel gets exactly one fragment per fibre as long as a
//    fibre does not come back within K's reach of itself more than M segments later (it then crosses itself on screen,
//    and two fragments are right).
// 3. THE PER-POINT WORK ON THE GPU (no JS add): a compute pass ea_points makes each point's position = rest + d
//    (float32 add, IEEE correctly rounded = float32(rest + d)), its projection (x_px, y_px, depth, width_px) and its
//    colour sum_g w_g L[p, g] (L = the carried light, static).
// 4. THE ORDER ON THE GPU (no main-thread sort): ea_keys gives each fibre its key = the mean depth of its points (f32,
//    summed root to tip), ea_sort sorts 65,536 (fibre, key) pairs far to near (key descending, then fibre index
//    ascending: the order DB's CPU sort made) with a bitonic network (a 512-element local sort in workgroup memory, then
//    global steps for j >= 512 and local steps for j < 512). The draw reads order[rank] for instance (rank x 64 + s):
//    s = the segment within the fibre (fibres have 36..65 points, so at most 64 segments; s past the end is culled).
//    An order buffer can also be uploaded from the CPU (the exact per-frame order, for EA4's comparison).
import { WGSL_VIEW_TRANSFORM, GROUPS } from "/live/gpu/frame_pass.mjs";
import { WGSL_CAMERA } from "/live/gpu/camera.mjs";
import { SHADOW } from "/live/vw_hairs/tail_mend.mjs";   // VW
import { createTileDraw } from "/live/vw_hairs/tail_draw.mjs";   // VW

export const STRANDS_VERSION = "l3g-rb-strands-1";   // RB (HB: l3c4-hb-strands-1)
export const TAU_PX = 1.5;   // GC-c: the travel over which a hair's stored look fades out (the plan: "about a pixel or two")
export const COV_LO = 0.005;   // GC-e: no live hair under this coverage (GC2's own threshold)
export const SORT_N = 65536;
export const SLOTS = 64;

const FS_TRI = /* wgsl */ `
@vertex fn vs_full(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
  let y = f32(i & 2u) * 2.0 - 1.0;
  return vec4f(x, y, 0.0, 1.0);
}`;

const WGSL_DEPTH = /* wgsl */ `
@group(0) @binding(0) var stillDepth: texture_2d<f32>;
${FS_TRI}
@fragment fn fs_depth(@builtin(position) pos: vec4f) -> @builtin(frag_depth) f32 {
  return textureLoad(stillDepth, vec2i(pos.xy), 0).x;
}`;

// ---- per point: position, projection, colour
const pointsWgsl = (weighted = false) => /* wgsl */ `
${WGSL_CAMERA}
struct PU { cam: Camera, w: vec4f, w4: vec4f, q: vec4f, c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, }   // q = (fx, widthScale, nPoints, 0); WA: c0..c4 the colours (rgb) of sun, sky, lamp, screen, ceiling
@group(0) @binding(0) var<uniform> pu: PU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> rad: array<f32>;
@group(0) @binding(4) var<storage, read> light: array<f32>;
@group(0) @binding(5) var<storage, read_write> pos: array<f32>;
@group(0) @binding(6) var<storage, read_write> proj: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> col: array<vec4f>;
@group(0) @binding(8) var<storage, read_write> trav: array<f32>;   // GC-b
fn L(k: u32, g: u32) -> vec3f { let b = (k * 5u + g) * 3u; return vec3f(light[b], light[b + 1u], light[b + 2u]); }
@compute @workgroup_size(256) fn cs_points(@builtin(global_invocation_id) gid: vec3u) {
  let k = gid.x;
  if (k >= u32(pu.q.z)) { return; }
  let i = 3u * k;
  let p = vec3f(rest[i] + disp[i], rest[i + 1u] + disp[i + 1u], rest[i + 2u] + disp[i + 2u]);
  pos[i] = p.x; pos[i + 1u] = p.y; pos[i + 2u] = p.z;
  let e = cam_project(pu.cam, p);
  let wpx = 2.0 * rad[k] * pu.q.x / e.w * pu.q.y;
  proj[k] = vec4f(e.x, e.y, e.w, wpx);
  trav[k] = length(vec3f(disp[i], disp[i + 1u], disp[i + 2u])) * pu.q.x / e.w;   // GC-b
${weighted ? "" : `
  let c = pu.c0.xyz * L(k, 0u) + pu.c1.xyz * L(k, 1u) + pu.c2.xyz * L(k, 2u) + pu.c3.xyz * L(k, 3u) + pu.c4.xyz * L(k, 4u);   // WA: the colour per channel
  col[k] = vec4f(c, 1.0);
`}
}`;

// ---- per fibre: the key (mean depth), padded to SORT_N
const WGSL_KEYS = /* wgsl */ `
struct KU { nFibres: u32, n: u32, step: u32, b: u32, }   // step: only fibres f % step == 0 are drawn (the cost guide)
@group(0) @binding(0) var<uniform> ku: KU;
@group(0) @binding(1) var<storage, read> off: array<u32>;
@group(0) @binding(2) var<storage, read> proj: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> keys: array<f32>;
@group(0) @binding(4) var<storage, read_write> idx: array<u32>;
@compute @workgroup_size(256) fn cs_keys(@builtin(global_invocation_id) gid: vec3u) {
  let f = gid.x;
  if (f >= ku.n) { return; }
  if (f >= ku.nFibres || (f % ku.step) != 0u) { keys[f] = -3.0e38; idx[f] = f; return; }
  let o0 = off[f];
  let o1 = off[f + 1u];
  var s = 0.0;
  for (var p = o0; p < o1; p++) { s += proj[p].z; }
  keys[f] = s / f32(o1 - o0);
  idx[f] = f;
}`;

// QA-X2: the same keys by the workgroup (header)
const KPW = 32;
const WGSL_KEYS_CO = /* wgsl */ `
struct KU { nFibres: u32, n: u32, step: u32, b: u32, }
@group(0) @binding(0) var<uniform> ku: KU;
@group(0) @binding(1) var<storage, read> off: array<u32>;
@group(0) @binding(2) var<storage, read> proj: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> keys: array<f32>;
@group(0) @binding(4) var<storage, read_write> idx: array<u32>;
const KPW: u32 = ${KPW}u;
var<workgroup> sz: array<f32, ${KPW * 65}>;
var<workgroup> so: array<u32, ${KPW + 1}>;
@compute @workgroup_size(64) fn cs_keys_co(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) li: u32) {
  let f0 = wid.x * KPW;
  let fe = min(f0 + KPW, ku.nFibres);
  var nf = 0u;
  if (fe > f0) { nf = fe - f0; }
  if (nf > 0u && li <= nf) { so[li] = off[f0 + li]; }
  workgroupBarrier();
  var p0 = 0u; var n = 0u;
  if (nf > 0u) { p0 = so[0]; n = so[nf] - p0; }
  for (var i = li; i < n; i += 64u) { sz[i] = proj[p0 + i].z; }
  workgroupBarrier();
  if (li < KPW) {
    let f = f0 + li;
    if (f < ku.n) {
      if (f >= ku.nFibres || (f % ku.step) != 0u) { keys[f] = -3.0e38; idx[f] = f; }
      else {
        let o0 = so[li] - p0;
        let o1 = so[li + 1u] - p0;
        var s = 0.0;
        for (var p = o0; p < o1; p++) { s += sz[p]; }
        keys[f] = s / f32(o1 - o0);
        idx[f] = f;
      }
    }
  }
}`;

// QA-S: the low-resolution depth (depth1 at the nearest full pixel of the low pixel's centre) and the bilinear write-up
const WGSL_LDEPTH = /* wgsl */ `
struct LO { s: vec4f, reg: vec4i, }   // s = (scale, LW, LH, 0); reg = (x0, y0, RW, RH)
@group(0) @binding(0) var<uniform> lo: LO;
@group(0) @binding(1) var d1: texture_depth_2d;
${FS_TRI}
@fragment fn fs_ldepth(@builtin(position) pos: vec4f) -> @builtin(frag_depth) f32 {
  let c = floor(pos.xy) + vec2f(0.5);
  let q = clamp(vec2i(floor(c / lo.s.x)), vec2i(0), lo.reg.zw - vec2i(1)) + lo.reg.xy;
  return textureLoad(d1, q, 0);
}`;
const WGSL_UP = /* wgsl */ `
struct LO { s: vec4f, reg: vec4i, }
@group(0) @binding(0) var<uniform> lo: LO;
@group(0) @binding(1) var la: texture_2d<f32>;
@group(0) @binding(2) var lu: texture_2d<f32>;
${FS_TRI}
struct UO { @location(0) a: vec4f, @location(1) u: vec4f, }
fn bil(t: texture_2d<f32>, x: vec2f) -> vec4f {
  let mx = vec2f(lo.s.yz) - vec2f(1.0);
  let y = clamp(x, vec2f(0.0), mx);
  let i0 = vec2i(floor(y));
  let i1 = min(i0 + vec2i(1), vec2i(mx));
  let fr = y - floor(y);
  let a = textureLoad(t, i0, 0); let b = textureLoad(t, vec2i(i1.x, i0.y), 0);
  let c = textureLoad(t, vec2i(i0.x, i1.y), 0); let d = textureLoad(t, i1, 0);
  return mix(mix(a, b, fr.x), mix(c, d, fr.x), fr.y);
}
@fragment fn fs_up(@builtin(position) pos: vec4f) -> UO {
  let q = vec2i(pos.xy);
  let r = q - lo.reg.xy;
  if (r.x < 0 || r.y < 0 || r.x >= lo.reg.z || r.y >= lo.reg.w) { discard; }
  let x = (vec2f(r) + vec2f(0.5)) * lo.s.x - vec2f(0.5);
  var o: UO;
  o.a = bil(la, x);
  o.u = bil(lu, x);
  return o;
}`;

// ---- bitonic sort, key descending then index ascending ("a goes first")
const WGSL_SORT = /* wgsl */ `
struct SU { k: u32, j: u32, mode: u32, pad: u32, }   // mode 0: global step (k, j); 1: local full sort (k <= 512); 2: local steps j <= 256 for k
@group(0) @binding(0) var<uniform> su: SU;
@group(0) @binding(1) var<storage, read_write> keys: array<f32>;
@group(0) @binding(2) var<storage, read_write> idx: array<u32>;
fn first(ka: f32, ia: u32, kb: f32, ib: u32) -> bool { return ka > kb || (ka == kb && ia < ib); }
@compute @workgroup_size(256) fn cs_global(@builtin(global_invocation_id) gid: vec3u) {
  let t = gid.x;
  let j = su.j;
  let i = (t / j) * 2u * j + (t % j);
  let l = i + j;
  let ka = keys[i]; let kb = keys[l]; let ia = idx[i]; let ib = idx[l];
  let up = (i & su.k) == 0u;
  // up: the element at i must go first; else the one at l
  let ok = select(first(kb, ib, ka, ia), first(ka, ia, kb, ib), up);
  if (!ok) { keys[i] = kb; keys[l] = ka; idx[i] = ib; idx[l] = ia; }
}
var<workgroup> sk: array<f32, 512>;
var<workgroup> si: array<u32, 512>;
fn lstep(base: u32, t: u32, k: u32, j: u32) {
  let i = (t / j) * 2u * j + (t % j);
  let l = i + j;
  let ka = sk[i]; let kb = sk[l]; let ia = si[i]; let ib = si[l];
  let up = ((base + i) & k) == 0u;
  let ok = select(first(kb, ib, ka, ia), first(ka, ia, kb, ib), up);
  if (!ok) { sk[i] = kb; sk[l] = ka; si[i] = ib; si[l] = ia; }
}
@compute @workgroup_size(256) fn cs_local(@builtin(local_invocation_id) lid: vec3u, @builtin(workgroup_id) wid: vec3u) {
  let t = lid.x;
  let base = wid.x * 512u;
  sk[t] = keys[base + t]; si[t] = idx[base + t];
  sk[t + 256u] = keys[base + t + 256u]; si[t + 256u] = idx[base + t + 256u];
  workgroupBarrier();
  if (su.mode == 1u) {
    for (var k = 2u; k <= 512u; k = k * 2u) {
      for (var j = k / 2u; j > 0u; j = j / 2u) {
        lstep(base, t, k, j);
        workgroupBarrier();
      }
    }
  } else {
    for (var j = 256u; j > 0u; j = j / 2u) {
      lstep(base, t, su.k, j);
      workgroupBarrier();
    }
  }
  keys[base + t] = sk[t]; idx[base + t] = si[t];
  keys[base + t + 256u] = sk[t + 256u]; idx[base + t + 256u] = si[t + 256u];
}`;

// ---- the strands
function strandWgsl(kernel, M, batched = false) {
  // For the 2,321,713 point model, the top two bits are free. Carry the
  // boundary flags with the index. Keep other drawing modes unchanged.
  const ordered = batched && M === 1 && kernel === "tent";
  const R = kernel === "box" ? "0.5" : "1.0";
  return /* wgsl */ `
struct DU { vp: vec4f, }   // (W, H, near, 0)
@group(0) @binding(0) var<uniform> du: DU;
@group(0) @binding(1) var<storage, read> proj: array<vec4f>;
@group(0) @binding(2) var<storage, read> col: array<vec4f>;
@group(0) @binding(3) var<storage, read> off: array<u32>;
@group(0) @binding(4) var<storage, read> order: array<u32>;
@group(0) @binding(5) var<storage, read> trav: array<f32>;   // GC-c
@group(0) @binding(6) var ribM: texture_2d_array<f32>;   // LB-a
@group(0) @binding(7) var ribZ: texture_2d<f32>;         // LB-a
struct LU { reg: vec4i, on: vec4f, }                       // LB-a: region x0, y0, w, h; on
@group(0) @binding(8) var<uniform> lu: LU;
const TAU: f32 = ${TAU_PX};
const R: f32 = ${R};
const M: u32 = ${M}u;
struct VO {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) k: u32,
${ordered ? "" : `  @location(1) @interpolate(flat) fs: u32,
  @location(2) @interpolate(flat) fe: u32,`}
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO;
  ${batched ? `let rank = ii;
  let s = (vi >> 2u) + ((order[rank] >> 16u) & 63u);
  let corner = vi & 3u;` : `let rank = ii >> 6u;
  let s = ii & 63u;`}
  let f = order[rank] & 65535u;
  let o0 = off[f];
  let o1 = off[f + 1u];
  let k = o0 + s;
  ${ordered ? "o.k = k | (order[rank] & 0x00c00000u) | select(0u,1073741824u,k>o0) | select(0u,2147483648u,k+2u<o1);" : "o.k = k; o.fs = o0; o.fe = o1 - 1u;"}
  if (k + 1u >= o1) { o.position = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  let A = proj[k];
  let B = proj[k + 1u];
  let nearZ = du.vp.z;
  if (A.z <= nearZ * 1.01 || B.z <= nearZ * 1.01) { o.position = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  var dir = B.xy - A.xy;
  let ln = length(dir);
  dir = select(vec2f(1.0, 0.0), dir / max(ln, 1e-12), ln > 1e-6);
  let nrm = vec2f(-dir.y, dir.x);
  // the reach of the support square [-R, R]^2 along the segment's own axes, plus a margin
  let E = R * (abs(dir.x) + abs(dir.y)) + 0.02;
  // corners: (end, side) = (0,-1) (1,-1) (0,1) (0,1) (1,-1) (1,1)
  ${batched ? `let endB = (corner & 1u) != 0u;
  let side = select(-1.0, 1.0, corner >= 2u);` : `let endB = vi == 1u || vi == 4u || vi == 5u;
  let side = select(-1.0, 1.0, vi == 2u || vi == 3u || vi == 5u);`}
  let e = select(A, B, endB);
  let xy = e.xy + dir * select(-E, E, endB) + nrm * (side * E);
  let ndc = vec2f(xy.x / du.vp.x * 2.0 - 1.0, 1.0 - xy.y / du.vp.y * 2.0);
  o.position = vec4f(ndc * e.z, nearZ, e.z);
  return o;
}
// L-infinity distance from p to the segment a -> b

// A segment outside either inflated axis cannot win the L-infinity ownership test
// or contribute to the tent integral. Use extra room for float roundoff. The scale
// term keeps the test conservative even for projected points far beyond the viewport.
fn mayCover(p: vec2f, a: vec2f, b: vec2f) -> bool {
  let far = max(max(abs(a), abs(b)), abs(p));
  let pad = vec2f(R + 0.015625) + far * 0.000003814697265625;
  return all(max(min(a,b)-p, p-max(a,b)) <= pad);
}
fn dinf(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let u = a - p;
  let e = b - a;
  var best = max(abs(u.x), abs(u.y));
  let u1 = u + e;
${ordered ? `  best = min(best, max(abs(u1.x), abs(u1.y)));
  let d = vec2f(e.x-e.y,e.x+e.y);
  let valid = abs(d)>vec2f(1e-12);
  let t = clamp(vec2f(u.y-u.x,-(u.x+u.y))/select(vec2f(1.0),d,valid),vec2f(0.0),vec2f(1.0));
  let a0 = u + t.x*e;
  let a1 = u + t.y*e;
  best = min(best,select(best,max(abs(a0.x),abs(a0.y)),valid.x));
  best = min(best,select(best,max(abs(a1.x),abs(a1.y)),valid.y));
` : `  best = min(best, max(abs(u1.x), abs(u1.y)));
  let d1 = e.x - e.y;
  if (abs(d1) > 1e-12) {
    let t = clamp((u.y - u.x) / d1, 0.0, 1.0);
    let q = u + t * e;
    best = min(best, max(abs(q.x), abs(q.y)));
  }
  let d2 = e.x + e.y;
  if (abs(d2) > 1e-12) {
    let t = clamp(-(u.x + u.y) / d2, 0.0, 1.0);
    let q = u + t * e;
    best = min(best, max(abs(q.x), abs(q.y)));
  }
`}  return best;
}
fn kern(q: vec2f) -> f32 {
  ${kernel === "box" ? "return select(0.0, 1.0, abs(q.x) <= 0.5 && abs(q.y) <= 0.5);" : "return max(0.0, 1.0 - abs(q.x)) * max(0.0, 1.0 - abs(q.y));"}
}
// clip t in [0, 1] to |u_c + t e_c| <= R
fn clip1(u: f32, e: f32, t0: f32, t1: f32) -> vec2f {
  if (abs(e) < 1e-12) { return select(vec2f(1.0, 0.0), vec2f(t0, t1), abs(u) <= R); }
  let ta = (-R - u) / e;
  let tb = (R - u) / e;
  return vec2f(max(t0, min(ta, tb)), min(t1, max(ta, tb)));
}
struct Acc { c: f32, rgb: vec3f, gw: f32, }   // GC-c: gw = the coverage weighted by g (unmoved hair)
fn piece(acc: ptr<function, Acc>, ta: f32, tb: f32, u: vec2f, e: vec2f, L: f32, wa: f32, wb: f32, ca: vec3f, cb: vec3f, ra: f32, rb: f32) {
  if (tb <= ta) { return; }
  let h = 0.5 * (tb - ta);
  let m = 0.5 * (tb + ta);
  let g = 0.57735026918962576;
  for (var n = 0; n < 2; n++) {
    let t = m + select(-g, g, n == 1) * h;
    let q = u + t * e;
    let v = h * L * (wa + t * (wb - wa)) * kern(q);
    (*acc).c += v;
    (*acc).rgb += v * (ca + t * (cb - ca));
    (*acc).gw += v * clamp(1.0 - (ra + t * (rb - ra)) / TAU, 0.0, 1.0);   // GC-c (travel 0: g = 1 exactly)
  }
}
fn seg_cov(acc: ptr<function, Acc>, p: vec2f, j: u32) {
  let A = proj[j];
  let B = proj[j + 1u];
  let u = A.xy - p;
  let e = B.xy - A.xy;
  let L = length(e);
  var tt = clip1(u.x, e.x, 0.0, 1.0);
  tt = clip1(u.y, e.y, tt.x, tt.y);
  if (tt.y <= tt.x) { return; }
  let ca = col[j].xyz;
  let cb = col[j + 1u].xyz;
  let ra = trav[j];
  let rb = trav[j + 1u];
  ${kernel === "box" ? "piece(acc, tt.x, tt.y, u, e, L, A.w, B.w, ca, cb, ra, rb);" : `
  // cut where u.x + t e.x = 0 and u.y + t e.y = 0 (the tent's kinks)
  var c1 = 2.0; var c2 = 2.0;
  if (abs(e.x) > 1e-12) { c1 = -u.x / e.x; }
  if (abs(e.y) > 1e-12) { c2 = -u.y / e.y; }
  let lo = min(c1, c2);
${ordered ? `  let hi = max(c1, c2);
  let at = clamp(lo, tt.x, tt.y);
  let bt = clamp(hi, tt.x, tt.y);
  let a1 = select(at, bt, at <= tt.x);
  let a2 = select(bt, tt.y, at <= tt.x || at >= bt);
` : `  let hi = max(c1, c2);
  let a1 = clamp(lo, tt.x, tt.y);
  let a2 = clamp(hi, tt.x, tt.y);
`}  piece(acc, tt.x, a1, u, e, L, A.w, B.w, ca, cb, ra, rb);
  piece(acc, a1, a2, u, e, L, A.w, B.w, ca, cb, ra, rb);
  piece(acc, a2, tt.y, u, e, L, A.w, B.w, ca, cb, ra, rb);`}
}
struct FO { @location(0) col: vec4f, @location(1) u: vec4f, }   // GC-c
@fragment fn fs(in: VO) -> FO {
  let p = in.position.xy;
  ${ordered ? "let k = in.k & 0x003fffffu;" : "let k = in.k;"}
${M === 1 && kernel === "tent" ? `
  let centerA = proj[k].xy;
  let centerB = proj[k + 1u].xy;
  let dk = dinf(p, centerA, centerB);
  if (dk > R) { discard; }
  var j0 = k;
  var j1 = k;
  ${ordered ? "if ((in.k & 1073741824u)!=0u) {" : "if (k > in.fs) {"}
    let prev = proj[k - 1u].xy;
    if (mayCover(p, prev, centerA)) {
      let d = dinf(p, prev, centerA);
      if (d <= dk) { discard; }
      j0 = k - 1u;
    }
  }
  ${ordered ? "if ((in.k & 2147483648u)!=0u) {" : "if (k + 1u < in.fe) {"}
    let next = proj[k + 2u].xy;
    if (mayCover(p, centerB, next)) {
      let d = dinf(p, centerB, next);
      if (d < dk) { discard; }
      j1 = k + 1u;
    }
  }
  var acc: Acc;
  acc.c = 0.0; acc.rgb = vec3f(0.0); acc.gw = 0.0;
${ordered ? `  for(var at = j0; at<=j1; at++) { seg_cov(&acc,p,at); }` : `  if (j0 < k) { seg_cov(&acc, p, j0); }
  seg_cov(&acc, p, k);
  if (j1 > k) { seg_cov(&acc, p, j1); }`}
` : `
  let j0 = select(in.fs, k - M, k >= in.fs + M);
  let j1 = min(in.fe - 1u, k + M);
  let dk = dinf(p, proj[k].xy, proj[k + 1u].xy);
  if (dk > R) { discard; }
  for (var j = j0; j <= j1; j++) {
    if (j == k) { continue; }
    let dj = dinf(p, proj[j].xy, proj[j + 1u].xy);
    if (dj < dk || (dj == dk && j < k)) { discard; }
  }
  var acc: Acc;
  acc.c = 0.0; acc.rgb = vec3f(0.0); acc.gw = 0.0;
  for (var j = j0; j <= j1; j++) { seg_cov(&acc, p, j); }
`}
  if (acc.c <= 0.0) { discard; }
  var a = min(acc.c, 1.0);
  ${ordered ? `
  let exponent = (in.k >> 22u) & 3u;
  if (exponent >= 1u) { a = a*(2.0-a); }
  if (exponent >= 2u) { a = a*(2.0-a); }
  if (exponent >= 3u) { a = a*(2.0-a); }` : ""}
  // LB-a: behind the ribbons where they partly cover the pixel
  var cm = 1.0; var bh = 0.0;
  if (lu.on.x > 0.5) {
    let r = vec2i(p) - lu.reg.xy;
    if (r.x >= 0 && r.y >= 0 && r.x < lu.reg.z && r.y < lu.reg.w) {
      let aR = clamp(textureLoad(ribM, r, 0, 0).w, 0.0, 1.0);
      if (aR > 0.0) {
        var zr = 0.0;
        for (var dy = -1; dy <= 1; dy++) {
          for (var dx = -1; dx <= 1; dx++) {
            let q = clamp(r + vec2i(dx, dy), vec2i(0), lu.reg.zw - vec2i(1));
            zr = max(zr, textureLoad(ribZ, q, 0).x);
          }
        }
        if (zr > 0.0 && in.position.z < zr) { cm = 1.0 - aR; bh = 1.0; }
        if (zr > 0.0 && in.position.z >= zr) { cm = -1.0; }   // in front of the ribbons: no shade below
      }
      // LB-b: the ribbons' shade on hair that is not in front of them (lu.on.y = k, lu.on.zw = offset)
      if (lu.on.y > 0.0 && cm >= 0.0) {
        let rq = r + vec2i(lu.on.zw);
        if (rq.x >= 0 && rq.y >= 0 && rq.x < lu.reg.z && rq.y < lu.reg.w) {
          let bb = textureLoad(ribM, rq, 2, 0).x;
          if (bb > 0.0) { cm = cm * clamp(1.0 - lu.on.y * bb, 0.0, 1.0); }
        }
      }
      if (cm < 0.0) { cm = 1.0; }
    }
  }
  var o: FO;
  o.col = vec4f(acc.rgb / acc.c * cm, a);
  o.u = vec4f(acc.gw / acc.c, bh, 0.0, a);   // GC-c; LB-a: g
  return o;
}`;
}

// QA-S: LB's strand shader with the projection read in LOW pixels of the region (PJ), the ribbons' masks at the full pixel under
// the low pixel's centre; generated from LB's text, so every other expression is LB's
function strandWgslLo(kernel, M) {
  let s = strandWgsl(kernel, M);
  s = s.replace(/proj\[([^\]]+)\]/g, "PJ($1)");
  const lu = "struct LU { reg: vec4i, on: vec4f, }";
  if (!s.includes(lu)) throw new Error("strandWgslLo: LU");
  s = s.replace(lu, `${lu}
struct QL { s: vec4f, reg: vec4i, }
@group(0) @binding(9) var<uniform> ql: QL;
fn PJ(j: u32) -> vec4f { let a = proj[j]; return vec4f((a.xy - vec2f(ql.reg.xy)) * ql.s.x, a.z, a.w * ql.s.x); }`);
  const rr = "let r = vec2i(p) - lu.reg.xy;";
  if (!s.includes(rr)) throw new Error("strandWgslLo: r");
  s = s.replace(rr, "let r = vec2i(floor(p / ql.s.x));");
  return s;
}

// GC-d / GC-e / GC-f: the compose pass. reg (2d-array rgba32float over the region, written once by encodePrep):
//   layer 0 = (accU_rest, cov_rest, code, H), layers 1..4 = D (15 floats: slot g * 3 + c -> layer 1 + slot / 4, comp slot % 4),
//   layers 5, 6 = Trest (sun, sky, lamp, screen), (ceiling); tn (2 layers) = Tnow, written each frame by still_gpu.mjs
const composeWgsl = (history = false, vw = false) => /* wgsl */ `
struct CU { w: vec4f, w4: vec4f, vt: vec4f, m: vec4f, reg: vec4i, sk: vec4f, sk4: vec4f, o01: vec4f, o23: vec4f, o4: vec4f, c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, }   // m = (step 4 on, debug, -, -); reg = (x0, y0, x1, y1); LB-b: k_g (sk, sk4.x), offsets o_g (px); WA: c0..c4 the colours
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var lut: texture_3d<f32>;
@group(0) @binding(2) var f_sun: texture_2d<f32>;
@group(0) @binding(3) var f_sky: texture_2d<f32>;
@group(0) @binding(4) var f_lamp: texture_2d<f32>;
@group(0) @binding(5) var f_screen: texture_2d<f32>;
@group(0) @binding(6) var f_ceiling: texture_2d<f32>;
@group(0) @binding(7) var b_sun: texture_2d<f32>;
@group(0) @binding(8) var b_sky: texture_2d<f32>;
@group(0) @binding(9) var b_lamp: texture_2d<f32>;
@group(0) @binding(10) var b_screen: texture_2d<f32>;
@group(0) @binding(11) var b_ceiling: texture_2d<f32>;
@group(0) @binding(12) var reg: texture_2d_array<f32>;
@group(0) @binding(13) var accA: texture_2d<f32>;
@group(0) @binding(14) var accU: texture_2d<f32>;
@group(0) @binding(15) var tn: texture_2d_array<f32>;
@group(0) @binding(16) var ribM: texture_2d_array<f32>;   // RB: layer 0 = the ribbons (rgb premultiplied, coverage), layer 1 = (w, inR) (one texture: the stage holds 16)
${WGSL_VIEW_TRANSFORM}
${FS_TRI}
${history ? `
@group(0) @binding(17) var<storage,read_write> touched: array<u32>;
@group(0) @binding(18) var<uniform> refresh: vec4i;
` : ""}
struct CO { @location(0) c8: vec4f, @location(1) lin: vec4f, }
${vw ? `// VW: the tail's shadow on the still scene (vw_hairs/tail_mend.mjs, SHADOW)
const SHA = array<f32, 5>(${SHADOW.floor.map((e) => e.toFixed(4)).join(", ")});
const SHK = array<f32, 5>(${SHADOW.power.map((e) => e.toFixed(4)).join(", ")});
fn shl(T: f32, g: u32) -> f32 { return SHA[g] + (1.0 - SHA[g]) * pow(clamp((T - 0.85) / 0.15, 1e-4, 1.0), SHK[g]); }
` : ""}fn ramp(c: f32) -> f32 { return clamp((c - ${COV_LO}) / ${COV_LO}, 0.0, 1.0); }
fn dslot(r: vec2i, k: u32) -> f32 { return textureLoad(reg, r, i32(1u + k / 4u), 0)[k % 4u]; }
fn dg(r: vec2i, g: u32) -> vec3f { return vec3f(dslot(r, g * 3u), dslot(r, g * 3u + 1u), dslot(r, g * 3u + 2u)); }
@fragment fn fs_compose(@builtin(position) pos: vec4f) -> CO {
  let q = vec2i(pos.xy);
  let A = textureLoad(accA, q, 0);
  let T = A.w;
  let cov = 1.0 - T;
  var wg = array<vec3f, 5>(cu.c0.xyz, cu.c1.xyz, cu.c2.xyz, cu.c3.xyz, cu.c4.xyz);   // WA: the colours
  var still = vec3f(0.0);
  var add = vec3f(0.0);
  var wgt = 0.0;
  var srcB = 0.0;
  var dbgR = vec4f(0.0);   // RB-c
  var clampR = false;   // RB-d
  var Fs = vec3f(0.0);   // RB-d
  var still0 = vec3f(0.0);   // RC
  var ug = 0.0;   // LB-a: accU.g = Tf - T
  var RaK = vec4f(0.0);   // LB-a
  let inReg = q.x >= cu.reg.x && q.y >= cu.reg.y && q.x < cu.reg.z && q.y < cu.reg.w;
  if (!inReg) {
    ${history ? `// Each fullscreen fragment owns one pixel. The non-region branch depends
    // only on the five still layers, their weights, A and the fixed display transform.
    // If this pixel had a hair contribution last time it must be restored once.
    let i = u32(q.y) * textureDimensions(accA).x + u32(q.x);
    let empty = all(bitcast<vec4u>(A) == vec4u(0u, 0u, 0u, 0x3f800000u));
    let dirty = all(q >= refresh.xy) && all(q < refresh.zw);
    if (!dirty && empty && touched[i] == 0u) { discard; }
    touched[i] = select(1u, 0u, empty);
    ` : ""}
    still = textureLoad(f_sun, q, 0).xyz * cu.c0.xyz + textureLoad(f_sky, q, 0).xyz * cu.c1.xyz + textureLoad(f_lamp, q, 0).xyz * cu.c2.xyz
          + textureLoad(f_screen, q, 0).xyz * cu.c3.xyz + textureLoad(f_ceiling, q, 0).xyz * cu.c4.xyz;   // WA: the colours
  } else {
    let r = q - cu.reg.xy;
    let L0 = textureLoad(reg, r, 0, 0);
    let isH = L0.w > 0.5;
    let tr0 = textureLoad(reg, r, 5, 0);
    let tr1 = textureLoad(reg, r, 6, 0);
    let tn0 = textureLoad(tn, r, 0, 0);
    let tn1 = textureLoad(tn, r, 1, 0);
    var TR = array<f32, 5>(tr0.x, tr0.y, tr0.z, tr0.w, tr1.x);
    var TN = array<f32, 5>(tn0.x, tn0.y, tn0.z, tn0.w, tn1.x);
${vw ? `    if (cu.sk4.z > 0.5) {   // VW: in deep folds a few pixels hold another place's shadow: none stands out from the ring around it
      var ro = array<vec2i, 8>(vec2i(4, 0), vec2i(-4, 0), vec2i(0, 4), vec2i(0, -4), vec2i(3, 3), vec2i(-3, 3), vec2i(3, -3), vec2i(-3, -3));
      var lr = vec4f(9.0); var hr = vec4f(-9.0); var ln = lr; var hn = hr; var l1 = vec2f(9.0); var h1 = vec2f(-9.0);
      for (var k = 0u; k < 8u; k++) {
        let c = clamp(r + ro[k], vec2i(0), cu.reg.zw - cu.reg.xy - 1);
        let a = textureLoad(reg, c, 5, 0); let b = textureLoad(tn, c, 0, 0); let e = vec2f(textureLoad(reg, c, 6, 0).x, textureLoad(tn, c, 1, 0).x);
        lr = min(lr, a); hr = max(hr, a); ln = min(ln, b); hn = max(hn, b); l1 = min(l1, e); h1 = max(h1, e);
      }
      let a = clamp(tr0, lr, hr); let b = clamp(tn0, ln, hn); let e = clamp(vec2f(tr1.x, tn1.x), l1, h1);
      TR = array<f32, 5>(a.x, a.y, a.z, a.w, e.x); TN = array<f32, 5>(b.x, b.y, b.z, b.w, e.y);
    }
` : ""}    // RB-b: the ribbons (m.z = 1)
    let ribOn = cu.m.z > 0.5;
    var inR = false;
    var Ra = vec4f(0.0);
    var wrx = 1.0;
    if (ribOn) { let wv = textureLoad(ribM, r, 1, 0); inR = wv.y > 0.5; wrx = wv.x; Ra = textureLoad(ribM, r, 0, 0);
      if (cu.sk4.y > 0.0 && Ra.w < 1.0) { Ra = vec4f(Ra.xyz * (1.0 - cu.sk4.y * (1.0 - clamp(Ra.w, 0.0, 1.0))), Ra.w); }   // LB-b: the edge's own darkening (kr)
      RaK = Ra; }   // LB-a: RaK
    var F: array<vec3f, 5>;
    var B: array<vec3f, 5>;
    F[0] = textureLoad(f_sun, q, 0).xyz; F[1] = textureLoad(f_sky, q, 0).xyz; F[2] = textureLoad(f_lamp, q, 0).xyz;
    F[3] = textureLoad(f_screen, q, 0).xyz; F[4] = textureLoad(f_ceiling, q, 0).xyz;
    B[0] = textureLoad(b_sun, r, 0).xyz; B[1] = textureLoad(b_sky, r, 0).xyz; B[2] = textureLoad(b_lamp, r, 0).xyz;
    B[3] = textureLoad(b_screen, r, 0).xyz; B[4] = textureLoad(b_ceiling, r, 0).xyz;
    // LB-b: the shade per group
    var SK = array<f32, 5>(cu.sk.x, cu.sk.y, cu.sk.z, cu.sk.w, cu.sk4.x);
    var SO = array<vec2i, 5>(vec2i(cu.o01.xy), vec2i(cu.o01.zw), vec2i(cu.o23.xy), vec2i(cu.o23.zw), vec2i(cu.o4.xy));
    let RWH = cu.reg.zw - cu.reg.xy;
    var pp = 1.0;   // LB-e: the contact shade's P at this (receiving) pixel, ribM layer 2 .z
    if (ribOn) { pp = textureLoad(ribM, r, 2, 0).z; }
    for (var g = 0u; g < 5u; g++) {
      var sg: vec3f;
      ${vw ? `if (cu.sk4.z > 0.5) {   // VW: bare places from the picture without the tail; beside them the picture with it, turning into the other as the shadow leaves
        let n1 = shl(TN[g], g); let r1 = shl(TR[g], g);
        if ((isH && L0.y > ${COV_LO}) || inR) { sg = B[g] * n1; } else if (TN[g] == TR[g]) { sg = F[g]; } else if (n1 < r1) { sg = F[g] * (n1 / r1); }
        else { sg = mix(F[g], B[g], (n1 - r1) / max(1.0 - r1, 0.05)); }
      } else ` : ""}if (isH || inR) { sg = B[g] * TN[g]; } else { sg = F[g] + B[g] * (TN[g] - TR[g]); }   // RB-b: || inR
      if (ribOn && SK[g] > 0.0) {   // LB-b
        let rq = r + SO[g];
        if (rq.x >= 0 && rq.y >= 0 && rq.x < RWH.x && rq.y < RWH.y) {
          let bb = textureLoad(ribM, rq, 2, 0);
          let sn = clamp(1.0 - SK[g] * bb.x * pp, 0.0, 1.0);   // LB-e: * pp
          if (inR) { sg = sg * sn; }
          else if (bb.x > 0.0) { let sr = clamp(1.0 - SK[g] * bb.y * pp, 0.0, 1.0); if (sn != sr && sr > 0.0) { sg = sg * min(1.0, sn / sr); } }   // LB-e: * pp
        }
      }
      still = still + sg * wg[g];
    }
    still0 = still;   // RC: the still layer before the ribbons (debug 3)
    if (ribOn) { still = still * (1.0 - Ra.w) + Ra.xyz; }   // RB-b
    if (ribOn) { ug = textureLoad(accU, q, 0).y; }   // LB-a
    srcB = select(0.0, 1.0, isH);
    if (cu.m.x > 0.5 && L0.y > ${COV_LO}) {
      let un = textureLoad(accU, q, 0).x;
      // x / x is not exactly 1 on every GPU (a division may be a reciprocal and a product), so equal values give 1 by test
      let wu = select(un / L0.x, 1.0, un == L0.x);
      let wc = select(ramp(cov) / ramp(L0.y), 1.0, cov == L0.y);
      wgt = clamp(min(wu, wc), 0.0, 1.0);
${vw ? `      if (cu.sk4.z > 0.5 && cov != L0.y) { wgt = min(wgt, (T + 0.2) / (1.2 - L0.y)); }   // VW: the stored difference holds the still layer's too: under more hair than at rest there is less of it
` : ""}      if (inR) { wgt = min(wgt, wrx); }   // RB-b
      for (var g = 0u; g < 5u; g++) { add = add + dg(r, g) * wg[g]; }
    } else if (cu.m.x > 0.5 && inR) {   // RB-b: the ribbons' rest place without live rest hair
      wgt = wrx;
      for (var g = 0u; g < 5u; g++) { add = add + dg(r, g) * wg[g]; }
    }
    if (inR && cu.m.w > 0.5) { wgt = 0.0; }   // RC: the live-only drawing
    dbgR = vec4f(wgt, select(0.0, 1.0, inR), Ra.w, wrx);   // RB-c
    if (ribOn && inR && cu.m.x > 0.5 && cu.m.w < 0.5) {   // RB-d (RC: off in the live-only drawing)
      clampR = true;
      for (var g = 0u; g < 5u; g++) { Fs = Fs + F[g] * wg[g]; }
    }
  }
  var live = still * T + A.xyz;
  if (ug > 0.0) { live = still0 * (1.0 - RaK.w) * T + RaK.xyz * (ug + T) + A.xyz; }   // LB-a
  var lin = still * T + A.xyz + wgt * add;
  if (ug > 0.0) { lin = live + wgt * add; }   // LB-a
  if (clampR) { lin = clamp(lin, min(live, Fs), max(live, Fs)); }   // RB-d
  var o: CO;
  o.c8 = vec4f(code8(view_transform(lin, cu.vt)), 1.0);
  o.lin = vec4f(lin, 1.0 - T);
  if (cu.m.y > 2.5) { o.lin = vec4f(still0, 1.0); }   // RC: debug 3
  else if (cu.m.y > 1.5) { o.lin = dbgR; }   // RB-c
  else if (cu.m.y > 0.5) { o.lin = vec4f(wgt, srcB, cov, textureLoad(accU, q, 0).x); }
  return o;
}`;

// GC-e: the prep passes over the region. cs_capture: layer 0 = (accU, cov, code, H) from the rest draw (all groups on);
// cs_dprep: layers 1..4 = FULL_g - tmp_g (tmp = the lin target of the rest draw with group g alone, step 4 off)
const WGSL_PREP = /* wgsl */ `
struct PU2 { reg: vec4i, }
@group(0) @binding(0) var<uniform> pu2: PU2;
@group(0) @binding(1) var accA: texture_2d<f32>;
@group(0) @binding(2) var accU: texture_2d<f32>;
@group(0) @binding(3) var tabs: texture_2d_array<f32>;
@group(0) @binding(4) var outL0: texture_storage_2d_array<rgba32float, write>;
@compute @workgroup_size(8, 8) fn cs_capture(@builtin(global_invocation_id) gid: vec3u) {
  let r = vec2i(gid.xy);
  if (r.x >= pu2.reg.z - pu2.reg.x || r.y >= pu2.reg.w - pu2.reg.y) { return; }
  let q = r + pu2.reg.xy;
  let cov = 1.0 - textureLoad(accA, q, 0).w;
  let code = u32(textureLoad(tabs, r, 0, 0).w);
  let tail = (code & 2u) != 0u;
  let tie = (code & 4u) != 0u;
  let isH = (tail || cov > ${COV_LO}) && !tie;   // "covered" = coverage over 0.005, GC2's own threshold
  textureStore(outL0, r, 0, vec4f(textureLoad(accU, q, 0).x, cov, f32(code), select(0.0, 1.0, isH)));
}`;
const WGSL_DPREP = /* wgsl */ `
struct PU2 { reg: vec4i, }
@group(0) @binding(0) var<uniform> pu2: PU2;
@group(0) @binding(1) var f_sun: texture_2d<f32>;
@group(0) @binding(2) var f_sky: texture_2d<f32>;
@group(0) @binding(3) var f_lamp: texture_2d<f32>;
@group(0) @binding(4) var f_screen: texture_2d<f32>;
@group(0) @binding(5) var f_ceiling: texture_2d<f32>;
@group(0) @binding(6) var tmp: texture_2d_array<f32>;
@group(0) @binding(7) var outD: texture_storage_2d_array<rgba32float, write>;
@compute @workgroup_size(8, 8) fn cs_dprep(@builtin(global_invocation_id) gid: vec3u) {
  let r = vec2i(gid.xy);
  if (r.x >= pu2.reg.z - pu2.reg.x || r.y >= pu2.reg.w - pu2.reg.y) { return; }
  let q = r + pu2.reg.xy;
  var F: array<vec3f, 5>;
  F[0] = textureLoad(f_sun, q, 0).xyz; F[1] = textureLoad(f_sky, q, 0).xyz; F[2] = textureLoad(f_lamp, q, 0).xyz;
  F[3] = textureLoad(f_screen, q, 0).xyz; F[4] = textureLoad(f_ceiling, q, 0).xyz;
  var d: array<f32, 16>;
  for (var g = 0u; g < 5u; g++) {
    let v = F[g] - textureLoad(tmp, r, i32(g), 0).xyz;
    d[g * 3u] = v.x; d[g * 3u + 1u] = v.y; d[g * 3u + 2u] = v.z;
  }
  d[15] = 0.0;
  for (var l = 0u; l < 4u; l++) { textureStore(outD, r, l, vec4f(d[4u * l], d[4u * l + 1u], d[4u * l + 2u], d[4u * l + 3u])); }
}`;

const OVER = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" }, alpha: { srcFactor: "zero", dstFactor: "one-minus-src-alpha", operation: "add" } };

async function compile(device, code, label, errors) {
  const module = device.createShaderModule({ code, label });
  const ci = await module.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: label, message: m.message, line: m.lineNum });
  return module;
}

// geo: { rest, disp, rad, light: GPUBuffer (float32), off: GPUBuffer (uint32, F + 1), nPoints, nFibres }
// still: { full: {g: GPUTexture}, base: {g: GPUTexture}, depth: GPUTexture, tabs: GPUTexture (GC: 2d-array, 7 layers over
//   the region, gc_prep.py) }; region: [x0, y0, x1, y1] (GC: the clip crop)
// opt: { kernel: "tent" | "box", M }
export async function createTailRendererGC(device, { lut, lo, hi, geo, still, region, W = 2048, H = 1152, kernel = "tent", M = 3, errors = [], accUFormat = "rgba32float", indexed = false, rib = null, vw = false, tiled = true }) {   // VW: vw: the still picture mixed by the shadow that falls now
     // RB: rib
  const [RX0, RY0, RX1, RY1] = region;
  const RW = RX1 - RX0, RH = RY1 - RY0;
  const N = geo.nPoints;
  const F = geo.nFibres;
  if (N >= 2**30 && indexed && M===1 && kernel==="tent") throw new Error("Packed strand index overflow");
  if (F > SORT_N) throw new Error(`fibres ${F} > ${SORT_N}`);
  device.pushErrorScope("validation");
  const mDepth = await compile(device, WGSL_DEPTH, "ea_depth", errors);
  const mCompose = await compile(device, composeWgsl(false, vw), "ea_compose", errors);
  const mPoints = await compile(device, pointsWgsl(), "ea_points", errors);
  const mKeys = await compile(device, WGSL_KEYS, "ea_keys", errors);
  const mSort = await compile(device, WGSL_SORT, "ea_sort", errors);
  const mStr = await compile(device, strandWgsl(kernel, M, indexed), `ea_strands_${kernel}`, errors);
  const mCap = await compile(device, WGSL_PREP, "gc_capture", errors);   // GC-e
  const mDp = await compile(device, WGSL_DPREP, "gc_dprep", errors);     // GC-e
  const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
  const T = {
    depth1: device.createTexture({ size: [W, H], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: "ea-depth1" }),   // QA: + TEXTURE_BINDING (QA-S)
    accA: device.createTexture({ size: [W, H], format: "rgba32float", usage: vw ? usage | GPUTextureUsage.STORAGE_BINDING : usage, label: "ea-accA" }),
    out8: device.createTexture({ size: [W, H], format: "rgba8unorm", usage: usage | GPUTextureUsage.COPY_DST, label: "ea-out8" }),   // QA REPAIR: + COPY_DST (the held untouched frame is copied in; no value changes)
    lin: device.createTexture({ size: [W, H], format: "rgba32float", usage, label: "ea-lin" }),
    accU: device.createTexture({ size: [W, H], format: accUFormat, usage: vw ? usage | GPUTextureUsage.STORAGE_BINDING : usage, label: "gc-accU" }),   // GC-c; HB-S1
    // GC-e: the region's stored data (7 layers), the live transmittance (2), the prep's per-group rest draws (5)
    reg: device.createTexture({ size: [RW, RH, 7], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC, label: "gc-reg" }),
    tn: device.createTexture({ size: [RW, RH, 2], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC, label: "gc-tn" }),
    tmp: device.createTexture({ size: [RW, RH, 5], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "gc-tmp" }),
  };
  const texBytes = W * H * (4 + 16 + 4 + 16 + (accUFormat === "r32float" ? 4 : accUFormat === "rg32float" ? 8 : 16)) + RW * RH * 16 * (7 + 2 + 5);   // HB-S1
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
  const B = {
    pos: device.createBuffer({ size: N * 12, usage: SB, label: "ea-pos" }),
    proj: device.createBuffer({ size: N * 16, usage: SB, label: "ea-proj" }),
    col: device.createBuffer({ size: N * 16, usage: SB, label: "ea-col" }),
    keys: device.createBuffer({ size: SORT_N * 4, usage: SB, label: "ea-keys" }),
    idx: device.createBuffer({ size: SORT_N * 4, usage: SB, label: "ea-idx" }),
    orderCpu: device.createBuffer({ size: SORT_N * 4, usage: SB, label: "ea-order-cpu" }),
    trav: device.createBuffer({ size: N * 4, usage: SB, label: "gc-trav" }),   // GC-b
  };
  const bufBytes = N * 12 + 2 * N * 16 + 3 * SORT_N * 4 + N * 4 + 12 * SLOTS + 16;
  // Index the same ordered triangle pairs, now with one instance per fibre.
  const batches = new Uint16Array(6 * SLOTS);
  for (let i=0; i<SLOTS; i++) {
    const k = i * 4;
    batches.set([k, k+1, k+2, k+2, k+1, k+3], i * 6);
  }
  const batchIdx = device.createBuffer({ size: batches.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST, label: "a1-fibre-index" });
  device.queue.writeBuffer(batchIdx, 0, batches);
  const quadIdx = device.createBuffer({ size: 16, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST, label: "hb-quad-idx" });   // HB-S3
  device.queue.writeBuffer(quadIdx, 0, new Uint16Array([0, 1, 2, 2, 1, 5, 0, 0]));
  const depthPipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "ea_depth", layout: "auto",
    vertex: { module: mDepth, entryPoint: "vs_full" },
    fragment: { module: mDepth, entryPoint: "fs_depth", targets: [] },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "always" },
    primitive: { topology: "triangle-list" },
  });
  const pointsPipe = await device.createComputePipelineAsync({ label: "ea_points", layout: "auto", compute: { module: mPoints, entryPoint: "cs_points" } });   // VK: async (VK1)
  const keysPipe = await device.createComputePipelineAsync({ label: "ea_keys", layout: "auto", compute: { module: mKeys, entryPoint: "cs_keys" } });   // VK: async (VK1)
  const mKeysCo = await compile(device, WGSL_KEYS_CO, "qa_keys_co", errors);   // QA-X2
  const keysCoPipe = await device.createComputePipelineAsync({ label: "ea_keys", layout: "auto", compute: { module: mKeysCo, entryPoint: "cs_keys_co" } });   // QA-X2   // VK: async (VK1)
  const sortBgl = device.createBindGroupLayout({
    label: "ea-sort-bgl",
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 16 } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
    ],
  });
  const sortLayout = device.createPipelineLayout({ bindGroupLayouts: [sortBgl] });
  const sortGlobal = await device.createComputePipelineAsync({ label: "ea_sort_global", layout: sortLayout, compute: { module: mSort, entryPoint: "cs_global" } });   // VK: async (VK1)
  const sortLocal = await device.createComputePipelineAsync({ label: "ea_sort_local", layout: sortLayout, compute: { module: mSort, entryPoint: "cs_local" } });   // VK: async (VK1)
  const strandPipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: `ea_strands_${kernel}`, layout: "auto",
    vertex: { module: mStr, entryPoint: "vs" },
    fragment: { module: mStr, entryPoint: "fs", targets: [{ format: "rgba32float", blend: OVER }, { format: accUFormat, blend: OVER }] },   // GC-c; HB-S1
    depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
    primitive: { topology: "triangle-list" },
  });
  const composePipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "ea_compose", layout: "auto",
    vertex: { module: mCompose, entryPoint: "vs_full" },
    fragment: { module: mCompose, entryPoint: "fs_compose", targets: [{ format: "rgba8unorm" }, { format: "rgba32float" }] },
    primitive: { topology: "triangle-list" },
  });
  const capPipe = await device.createComputePipelineAsync({ label: "gc_capture", layout: "auto", compute: { module: mCap, entryPoint: "cs_capture" } });   // VK: async (VK1)
  const dpPipe = await device.createComputePipelineAsync({ label: "gc_dprep", layout: "auto", compute: { module: mDp, entryPoint: "cs_dprep" } });   // VK: async (VK1)
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope:validation", pass: "ea_create", message: String(e.message) });

  // uniforms
  const puBuf = device.createBuffer({ size: 144 + 48 + 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-pu" });   // WA: + c0..c4
  const kuBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-ku" });
  device.queue.writeBuffer(kuBuf, 0, new Uint32Array([F, SORT_N, 1, 0]));
  const duBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-du" });
  const cuBuf = device.createBuffer({ size: 160 + 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-cu" });   // GC: + region; WA: + c0..c4
  const p2Buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "gc-p2" });
  device.queue.writeBuffer(p2Buf, 0, new Int32Array([RX0, RY0, RX1, RY1]));
  let flags = { stepFour: 1, debug: 0, rib: rib ? 1 : 0, liveonly: 0 };   // RB: rib; RC: liveonly
  let lastNear = 0;   // QA-S
  const loCache = {};   // QA-S
  let lastW = [1, 1, 1, 1, 1];
  let lastC = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];   // WA: the colours (sun rgb, sky rgb, lamp rgb, screen rgb, ceiling rgb)
  const waColours = (w) => (w.length === 15 ? Array.from(w) : w.length === 5 ? [0, 1, 2, 3, 4].flatMap((g) => [w[g], w[g], w[g]]) : (() => { throw new Error("WA: weights need 5 or 15 numbers, got " + w.length); })());   // WA
  const waSlots = (c) => [0, 1, 2, 3, 4].flatMap((g) => [c[3 * g], c[3 * g + 1], c[3 * g + 2], 0]);   // WA: five vec4f
  // the sort's steps: one 256-byte slot each
  const steps = [{ k: 0, j: 0, mode: 1 }];
  for (let k = 1024; k <= SORT_N; k *= 2) {
    for (let j = k / 2; j >= 512; j /= 2) steps.push({ k, j, mode: 0 });
    steps.push({ k, j: 256, mode: 2 });
  }
  const suBuf = device.createBuffer({ size: steps.length * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-su" });
  {
    const a = new Uint32Array(steps.length * 64);
    steps.forEach((s, i) => a.set([s.k, s.j, s.mode, 0], i * 64));
    device.queue.writeBuffer(suBuf, 0, a);
  }
  let weighted = null;
  const pointsBG = device.createBindGroup({
    layout: pointsPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: puBuf } },
      { binding: 1, resource: { buffer: geo.rest } },
      { binding: 2, resource: { buffer: geo.disp } },
      { binding: 3, resource: { buffer: geo.rad } },
      { binding: 4, resource: { buffer: geo.light } },
      { binding: 5, resource: { buffer: B.pos } },
      { binding: 6, resource: { buffer: B.proj } },
      { binding: 7, resource: { buffer: B.col } },
      { binding: 8, resource: { buffer: B.trav } },
    ],
  });
  const keysBG = device.createBindGroup({
    layout: keysPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: kuBuf } },
      { binding: 1, resource: { buffer: geo.off } },
      { binding: 2, resource: { buffer: B.proj } },
      { binding: 3, resource: { buffer: B.keys } },
      { binding: 4, resource: { buffer: B.idx } },
    ],
  });
  const keysCoBG = device.createBindGroup({   // QA-X2
    layout: keysCoPipe.getBindGroupLayout(0),
    entries: [kuBuf, geo.off, B.proj, B.keys, B.idx].map((b, i) => ({ binding: i, resource: { buffer: b } })),
  });
  // QA: the levers' state (all off = LB's drawing)
  const qa = { keysco: 0, step: 1, wscale: 1, nDraw: F, sres: 0, lo: null };
  const sortBG = device.createBindGroup({
    layout: sortBgl,
    entries: [
      { binding: 0, resource: { buffer: suBuf, size: 16 } },
      { binding: 1, resource: { buffer: B.keys } },
      { binding: 2, resource: { buffer: B.idx } },
    ],
  });
  const strandBG = {};
  // Word zero selects full (0) or sparse (1) shading for this draw.
  const needed = device.createBuffer({label:"gb-needed", size:4*(1+Math.ceil(N/32)),
    usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST});
  if (N >= 2**22 || F > 65536 || SLOTS !== 64) throw Error("Bundle packing overflow");
  const bundles = indexed && M === 1 && kernel === "tent"
    ? await makeBundles(device, compile, errors, W, H, F, B.proj, B.idx, geo.off, [6,12,24], true, rib?.T.ribM, RX0, RY0, needed) : null;
  // LB-a: the strand pass's view of the ribbons
  const luBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "lb-lu" });
  const writeLU = (kh = 0, oh = [0, 0]) => { const ab = new ArrayBuffer(32); new Int32Array(ab, 0, 4).set([RX0, RY0, RW, RH]); new Float32Array(ab, 16, 4).set([rib ? 1 : 0, kh, oh[0], oh[1]]); device.queue.writeBuffer(luBuf, 0, ab); };
  writeLU();
  const zDummy = rib ? null : device.createTexture({ size: [1, 1], format: "r32float", usage: GPUTextureUsage.TEXTURE_BINDING, label: "lb-zdummy" });   // LB-a
  const mDummy = rib ? null : device.createTexture({ size: [1, 1, 3], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING, label: "lb-mdummy" });   // LB-a
  for (const which of (bundles ? ["gpu","cpu","runs"] : ["gpu","cpu"])) {
    strandBG[which] = device.createBindGroup({
      layout: strandPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: duBuf } },
        { binding: 1, resource: { buffer: B.proj } },
        { binding: 2, resource: { buffer: B.col } },
        { binding: 3, resource: { buffer: geo.off } },
        { binding: 4, resource: { buffer: which === "runs" ? bundles.order : which === "gpu" ? B.idx : B.orderCpu } },
        { binding: 5, resource: { buffer: B.trav } },
        { binding: 6, resource: (rib ? rib.T.ribM : mDummy).createView({ dimension: "2d-array" }) },   // LB-a (layer 0), LB-b (layer 2)
        { binding: 7, resource: (rib ? rib.T.ribZ : zDummy).createView() },   // LB-a
        { binding: 8, resource: { buffer: luBuf } },   // LB-a
      ],
    });
  }
  const tiles = vw && tiled && bundles && rib ? await createTileDraw(device, { W, H, tau: TAU_PX, du: duBuf, lu: luBuf, proj: B.proj, col: B.col, off: geo.off, order: bundles.order, args: bundles.args, trav: B.trav, ribM: rib.T.ribM, ribZ: rib.T.ribZ, depth1: T.depth1, accA: T.accA, accU: T.accU }).catch((e) => { errors.push({ source: "vw_tiles", message: String((e && e.message) || e) }); return null; }) : null;   // VW: a card that refuses them draws the triangles
  // QA-S: the low-resolution strand pass's targets, pipelines and bindings (made when setQa asks for a scale)
  async function makeLo(s) {
    if (accUFormat !== "rgba32float") throw new Error("QA-S needs accU rgba32float");
    const LW = Math.ceil(RW * s), LH = Math.ceil(RH * s);
    const lusage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const t = {
      accA: device.createTexture({ size: [LW, LH], format: "rgba32float", usage: lusage, label: "qa-lo-accA" }),
      accU: device.createTexture({ size: [LW, LH], format: "rgba32float", usage: lusage, label: "qa-lo-accU" }),
      depth: device.createTexture({ size: [LW, LH], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT, label: "qa-lo-depth" }),
    };
    device.pushErrorScope("validation");
    const mLo = await compile(device, strandWgslLo(kernel, M), `ea_strands_lo_${kernel}`, errors);
    const mLd = await compile(device, WGSL_LDEPTH, "qa_ldepth", errors);
    const mUp = await compile(device, WGSL_UP, "qa_up", errors);
    const pipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
      label: "ea_strands_lo", layout: "auto",
      vertex: { module: mLo, entryPoint: "vs" },
      fragment: { module: mLo, entryPoint: "fs", targets: [{ format: "rgba32float", blend: OVER }, { format: "rgba32float", blend: OVER }] },
      depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
      primitive: { topology: "triangle-list" },
    });
    const ldPipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
      label: "qa_ldepth", layout: "auto",
      vertex: { module: mLd, entryPoint: "vs_full" },
      fragment: { module: mLd, entryPoint: "fs_ldepth", targets: [] },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "always" },
      primitive: { topology: "triangle-list" },
    });
    const upPipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
      label: "qa_up", layout: "auto",
      vertex: { module: mUp, entryPoint: "vs_full" },
      fragment: { module: mUp, entryPoint: "fs_up", targets: [{ format: "rgba32float" }, { format: accUFormat }] },
      primitive: { topology: "triangle-list" },
    });
    const loBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "qa-lo-u" });
    { const ab = new ArrayBuffer(32); new Float32Array(ab, 0, 4).set([s, LW, LH, 0]); new Int32Array(ab, 16, 4).set([RX0, RY0, RW, RH]); device.queue.writeBuffer(loBuf, 0, ab); }
    const duLo = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "qa-lo-du" });
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: duLo } },
        { binding: 1, resource: { buffer: B.proj } },
        { binding: 2, resource: { buffer: B.col } },
        { binding: 3, resource: { buffer: geo.off } },
        { binding: 4, resource: { buffer: B.idx } },
        { binding: 5, resource: { buffer: B.trav } },
        { binding: 6, resource: (rib ? rib.T.ribM : mDummy).createView({ dimension: "2d-array" }) },
        { binding: 7, resource: (rib ? rib.T.ribZ : zDummy).createView() },
        { binding: 8, resource: { buffer: luBuf } },
        { binding: 9, resource: { buffer: loBuf } },
      ],
    });
    const ldBG = device.createBindGroup({ layout: ldPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: loBuf } }, { binding: 1, resource: T.depth1.createView() }] });
    const upBG = device.createBindGroup({ layout: upPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: loBuf } }, { binding: 1, resource: t.accA.createView() }, { binding: 2, resource: t.accU.createView() }] });
    const e2 = await device.popErrorScope();
    if (e2) errors.push({ source: "popErrorScope:validation", pass: "qa_lo_create", message: String(e2.message) });
    return { s, LW, LH, t, pipe, ldPipe, upPipe, bg, ldBG, upBG, duLo, bytes: LW * LH * (16 + 16 + 4) };
  }
  // RB: 1 x 1 stand-ins when no ribbon module is given (never read: m.z = 0)
  const ribDummy = rib ? null : device.createTexture({ size: [1, 1, 3], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING, label: "rb-dummy" });
  const depthBG = device.createBindGroup({ layout: depthPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: still.depth.createView() }] });
  const makeComposition = (pipe, extra = []) => device.createBindGroup({
    layout: pipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: cuBuf } },
      { binding: 1, resource: lut.tex.createView({ dimension: "3d" }) },
      ...GROUPS.map((g, i) => ({ binding: 2 + i, resource: still.full[g].createView() })),
      ...GROUPS.map((g, i) => ({ binding: 7 + i, resource: still.base[g].createView() })),
      { binding: 12, resource: T.reg.createView({ dimension: "2d-array" }) },
      { binding: 13, resource: T.accA.createView() },
      { binding: 14, resource: T.accU.createView() },
      { binding: 15, resource: T.tn.createView({ dimension: "2d-array" }) },
      { binding: 16, resource: (rib ? rib.T.ribM : ribDummy).createView({ dimension: "2d-array" }) },   // RB
      ...extra,
    ],
  });
  const composeBG = makeComposition(composePipe);
  let after = null;   // VW
  let clean = null;
  const capBG = device.createBindGroup({ layout: capPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: p2Buf } }, { binding: 1, resource: T.accA.createView() }, { binding: 2, resource: T.accU.createView() },
    { binding: 3, resource: still.tabs.createView({ dimension: "2d-array" }) },
    { binding: 4, resource: T.reg.createView({ dimension: "2d-array", baseArrayLayer: 0, arrayLayerCount: 1 }) }] });
  const dpBG = device.createBindGroup({ layout: dpPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: p2Buf } }, ...GROUPS.map((g, i) => ({ binding: 1 + i, resource: still.full[g].createView() })),
    { binding: 6, resource: T.tmp.createView({ dimension: "2d-array" }) },
    { binding: 7, resource: T.reg.createView({ dimension: "2d-array", baseArrayLayer: 1, arrayLayerCount: 4 }) }] });
  let shade = { k: [0, 0, 0, 0, 0], o: [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] };   // LB-b: off by default (RC's still layer)
  const writeCU = () => device.queue.writeBuffer(cuBuf, 0, new Float32Array([lastW[0], lastW[1], lastW[2], lastW[3], lastW[4], 0, 0, 0, lo, hi, lut.N, 0,
    flags.stepFour, flags.debug, flags.rib, flags.liveonly, ...new Float32Array(new Int32Array([RX0, RY0, RX1, RY1]).buffer),
    shade.k[0], shade.k[1], shade.k[2], shade.k[3], shade.k[4], shade.kr || 0, flags.law || 0, 0,   // VW: law
    ...shade.o[0], ...shade.o[1], ...shade.o[2], ...shade.o[3], ...shade.o[4], 0, 0, ...waSlots(lastC)]));   // LB-b; WA: c0..c4
  return {
    T,
    B,

    primeIndirect() {
      if(!bundles || !indexed)return false;
      const dummy=device.createBuffer({size:20, label:"empty dispatch",usage:GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_DST});
      const enc=device.createCommandEncoder();
      enc.clearBuffer(dummy);
      const pass=enc.beginRenderPass({
        label:"prepare strand draw",
        colorAttachments:[T.accA,T.accU].map(t=>({view:t.createView(),loadOp:"load",storeOp:"store"})),
        depthStencilAttachment:{view:T.depth1.createView(),depthLoadOp:"load",depthStoreOp:"store"},
      });
      pass.setPipeline(strandPipe);
      pass.setBindGroup(0,strandBG.runs);
      pass.setIndexBuffer(batchIdx,"uint16");
      pass.drawIndexedIndirect(dummy,0);
      pass.end();
      device.queue.submit([enc.finish()]);
      dummy.destroy();
      return true;
    },
    async prepareHistory() {
      if (clean) return clean.stats;
      const module = await compile(device, composeWgsl(true, vw), "ea_compose_clean", errors);
      const pipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
        label:"ea_compose_clean", layout:"auto",
        vertex:{module,entryPoint:"vs_full"},
        fragment:{module,entryPoint:"fs_compose",targets:[{format:"rgba8unorm"},{format:"rgba32float"}]},
        primitive:{topology:"triangle-list"},
      });
      // Preserve the clean image before the leg, props overlays and clock touch out8.
      const target = device.createTexture({size:[W,H], format:"rgba8unorm", usage, label:"clean-out8"});
      const mask = device.createBuffer({size:W*H*4,usage:GPUBufferUsage.STORAGE,label:"outside-touched"});
      const buffer = device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,label:"outside-refresh"});
      const group = makeComposition(pipe,[{binding:17,resource:{buffer:mask}},{binding:18,resource:{buffer}}]);
      clean = {pipe,group,target,buffer,weights:null,rect:null,stats:{hits:0,fills:0,regions:0,allocated:W*H*8+16}};
      return clean.stats;
    },
    // Dirty still layers may be edited while the hair sleeps. Carry their union
    // to the next live draw, even if no draw occurs in the frame of the edit.
    invalidateHistory(rect) {
      if (!clean || !clean.weights) return;
      if (!rect || rect.length !== 4 || !Array.from(rect).every(Number.isInteger)) {
        clean.weights = null;
        return;
      }
      const b = clean.rect;
      clean.rect = b ? [Math.min(b[0],rect[0]), Math.min(b[1],rect[1]),
                         Math.max(b[2],rect[2]), Math.max(b[3],rect[3])] : Array.from(rect);
    },
    async prepareWeighted() {
      if (weighted) return weighted;
      const module = await compile(device, pointsWgsl(true), "ea_points_weighted", errors);
      const pipe = await device.createComputePipelineAsync({ label: "ea_points_weighted", layout: "auto", compute: { module, entryPoint: "cs_points" } });   // VK: async (VK1)
      // Only the original position, projection and travel outputs remain here.
      const entries = [[0,puBuf],[1,geo.rest],[2,geo.disp],[3,geo.rad],[5,B.pos],[6,B.proj],[8,B.trav]]
        .map(([binding,buffer]) => ({ binding, resource: { buffer } }));
      const group = device.createBindGroup({layout: pipe.getBindGroupLayout(0), entries});
      weighted = { pipe, group, puBuf, col:B.col, pos:B.pos, needed, lit:new WeakSet(), pending:new WeakMap() };
      return weighted;
    },
    texBytes,
    bufBytes: bufBytes + needed.size + (bundles?.bytes || 0) + (tiles?.bytes || 0),   // VW: tiles
    steps: steps.length,
    // camU = DA's cameraUniform; w = [sun, sky, lamp, screen, ceiling]; opt = { widthScale, fx }
    setStep(step) {
      device.queue.writeBuffer(kuBuf, 0, new Uint32Array([F, SORT_N, step, 0]));
    },
    // QA: the levers. { keysco: 0|1, step: 1|2|4 (wscale defaults to step), sres: 0 | scale }; call setUniforms again after it
    async setQa(o) {
      if (o.keysco !== undefined) qa.keysco = Number(o.keysco) ? 1 : 0;
      if (o.step !== undefined) {
        qa.step = Math.max(1, Number(o.step) | 0);
        qa.wscale = o.wscale !== undefined ? Number(o.wscale) : qa.step;
        qa.nDraw = qa.step === 1 ? F : Math.ceil(F / qa.step);
        device.queue.writeBuffer(kuBuf, 0, new Uint32Array([F, SORT_N, qa.step, 0]));
      }
      if (o.sres !== undefined) {
        const s = Number(o.sres) || 0;
        qa.sres = s > 0 && s < 1 ? s : 0;
        if (qa.sres) {
          if (!loCache[qa.sres]) loCache[qa.sres] = await makeLo(qa.sres);
          qa.lo = loCache[qa.sres];
          device.queue.writeBuffer(qa.lo.duLo, 0, new Float32Array([qa.lo.LW, qa.lo.LH, lastNear, 0]));
        } else qa.lo = null;
      }
      return this.qaState;
    },
    get qaState() { return { keysco: qa.keysco, step: qa.step, wscale: qa.wscale, nDraw: qa.nDraw, sres: qa.sres, lo: qa.lo ? { LW: qa.lo.LW, LH: qa.lo.LH, bytes: qa.lo.bytes } : null }; },
    setUniforms(camU, w, opt) {
      const c = waColours(w);   // WA: fifteen numbers (five scalars s give (s, s, s))
      const ws = [c[0], c[3], c[6], c[9], c[12]];   // WA: the old scalar slots keep the first channel (read by nothing)
      const a = new Float32Array(68);   // WA: 48 -> 68 (c0..c4)
      a.set(camU, 0);
      a.set([ws[0], ws[1], ws[2], ws[3]], 36);
      a.set([ws[4], 0, 0, 0], 40);
      a.set([opt.fx, qa.wscale === 1 ? (opt.widthScale ?? 1) : (opt.widthScale ?? 1) * qa.wscale, N, 0], 44);   // QA-F: wscale (1: LB's value)
      a.set(waSlots(c), 48);   // WA
      device.queue.writeBuffer(puBuf, 0, a);
      device.queue.writeBuffer(duBuf, 0, new Float32Array([camU[32], camU[33], camU[34], 0]));
      lastNear = camU[34];   // QA-S
      if (qa.lo) device.queue.writeBuffer(qa.lo.duLo, 0, new Float32Array([qa.lo.LW, qa.lo.LH, camU[34], 0]));   // QA-S
      lastW = ws;   // WA
      lastC = c;   // WA
      writeCU();
      if (rib) rib.setWeights(c);   // RB-c; WA: the fifteen numbers
    },
    get colours() { return lastC.slice(); },   // WA
    // GC: step 4 on / off (its stored difference added or not), debug output (w, still from BASE, cov, accU) into lin
    setFlags(f) { flags = { ...flags, ...f }; writeCU(); },
    get flags() { return { ...flags }; },
    region: [RX0, RY0, RX1, RY1],
    // GC-e prep: after a rest draw with group g alone (step 4 off): copy lin's region into tmp layer g
    encodeKeepGroup(enc, g) {
      enc.copyTextureToTexture({ texture: T.lin, origin: { x: RX0, y: RY0, z: 0 } }, { texture: T.tmp, origin: { x: 0, y: 0, z: g } }, [RW, RH, 1]);
    },
    // GC-e prep: D_g = FULL_g - tmp_g into reg layers 1..4
    encodeDprep(enc) {
      const cp = enc.beginComputePass({ label: "gc_dprep" });
      cp.setPipeline(dpPipe); cp.setBindGroup(0, dpBG); cp.dispatchWorkgroups(Math.ceil(RW / 8), Math.ceil(RH / 8)); cp.end();
    },
    // GC-e prep: after the rest draw with every group on: reg layer 0 = (accU, cov, code, H)
    encodeCapture(enc) {
      const cp = enc.beginComputePass({ label: "gc_capture" });
      cp.setPipeline(capPipe); cp.setBindGroup(0, capBG); cp.dispatchWorkgroups(Math.ceil(RW / 8), Math.ceil(RH / 8)); cp.end();
      if (rib) rib.encodeKeepRest(enc);   // LB-c
    },
    rib,   // LB-c
    // LB-b: k [5], o [[dx, dy] x 5] (integer px)
    setShade(s) { shade = { k: s.k.slice(), o: s.o.map((v) => v.slice()), kh: s.kh || 0, oh: (s.oh || [0, 0]).slice(), kr: s.kr || 0 }; writeCU(); writeLU(shade.kh, shade.oh); },
    get shade() { return { k: shade.k.slice(), o: shade.o.map((v) => v.slice()), kh: shade.kh || 0, oh: (shade.oh || [0, 0]).slice(), kr: shade.kr || 0 }; },
    // the per-point pass and (order "gpu") the GPU order; the main thread only records commands here
    encodePoints(enc) {
      const cp = enc.beginComputePass({ label: "ea_points" });
      const direct = weighted && weighted.lit.delete(enc);
      cp.setPipeline(direct ? weighted.pipe : pointsPipe);
      cp.setBindGroup(0, direct ? weighted.group : pointsBG);
      cp.dispatchWorkgroups(Math.ceil(N / 256));
      cp.end();
    },
    encodeOrder(enc) {
      let cp = enc.beginComputePass({ label: "ea_keys" });
      if (qa.keysco) { cp.setPipeline(keysCoPipe); cp.setBindGroup(0, keysCoBG); cp.dispatchWorkgroups(SORT_N / KPW); }   // QA-X2
      else {
      cp.setPipeline(keysPipe);
      cp.setBindGroup(0, keysBG);
      cp.dispatchWorkgroups(SORT_N / 256);
      }
      cp.end();
      cp = enc.beginComputePass({ label: "ea_sort" });
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        cp.setPipeline(s.mode === 0 ? sortGlobal : sortLocal);
        cp.setBindGroup(0, sortBG, [i * 256]);
        cp.dispatchWorkgroups(s.mode === 0 ? SORT_N / 2 / 256 : SORT_N / 512);
      }
      cp.end();
    },
    // order: "gpu" (ea_sort's result) or "cpu" (B.orderCpu, uploaded by the caller); nFibresDrawn: ranks drawn
    // GB REPAIR COPY (zero-readback test only): composeLoad = true loads the compose targets instead of clearing them
    // (the full-screen triangle writes every pixel, so the output values are the same when the GPU draws every tile)
    // GC-a: the compose targets are always loaded (composeLoad is kept as an argument and ignored)
    encodeDraw(enc, { useBundles = false, history = false, order = "gpu", nFibresDrawn = qa.nDraw, composeLoad = true } = {}) {   // QA-F: the ranks drawn
      const compact = useBundles && bundles && !qa.lo && order === "gpu" && nFibresDrawn === F;
      if (rib) rib.encodeCompute(enc);   // RB-a
      if (rib) rib.encodeColor(enc);
      if (compact) bundles.encode(enc);
      // Projection wrote positions and bundle selection has marked every
      // point that a fragment could read, including the M=1 support.
      const finishLighting = weighted?.pending.get(enc);
      if (finishLighting) {
        weighted.pending.delete(enc);
        if (!compact) enc.clearBuffer(needed,0,4);
        finishLighting(enc);
      }   // LB-a: the ribbons' colour, coverage and depth first (rb_depth and the strands read them)
      let rp = enc.beginRenderPass({ label: "ea_depth", colorAttachments: [], depthStencilAttachment: { view: T.depth1.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" } });
      rp.setPipeline(depthPipe);
      rp.setBindGroup(0, depthBG);
      rp.draw(3);
      rp.end();
      if (rib) rib.encodeDepth(enc);   // RB-a
      if (qa.lo) {   // QA-S: the strand pass at the low resolution, then written up over the region
        if (tiles) tiles.other();   // VW
        const L = qa.lo;
        rp = enc.beginRenderPass({ label: "qa_ldepth", colorAttachments: [], depthStencilAttachment: { view: L.t.depth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" } });
        rp.setPipeline(L.ldPipe); rp.setBindGroup(0, L.ldBG); rp.draw(3); rp.end();
        rp = enc.beginRenderPass({
          label: "ea_strands",
          colorAttachments: [{ view: L.t.accA.createView(), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
            { view: L.t.accU.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }],
          depthStencilAttachment: { view: L.t.depth.createView(), depthLoadOp: "load", depthStoreOp: "store" },
        });
        rp.setPipeline(L.pipe); rp.setBindGroup(0, L.bg);
        if (indexed) { rp.setIndexBuffer(quadIdx, "uint16"); rp.drawIndexed(6, nFibresDrawn * SLOTS); } else rp.draw(6, nFibresDrawn * SLOTS);
        rp.end();
        rp = enc.beginRenderPass({
          label: "qa_up",
          colorAttachments: [{ view: T.accA.createView(), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
            { view: T.accU.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }],
        });
        rp.setPipeline(L.upPipe); rp.setBindGroup(0, L.upBG); rp.draw(3); rp.end();
      } else if (tiles && compact) { tiles.encode(enc); } else {   // VW
      if (tiles) tiles.other();
      rp = enc.beginRenderPass({
        label: "ea_strands",
        colorAttachments: [{ view: T.accA.createView(), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
          { view: T.accU.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }],   // GC-c
        depthStencilAttachment: { view: T.depth1.createView(), depthLoadOp: "load", depthStoreOp: "store" },
      });
      rp.setPipeline(strandPipe);
      rp.setBindGroup(0, strandBG[compact ? "runs" : order]);
      if (indexed) {
        rp.setIndexBuffer(batchIdx, "uint16");
        if (compact) rp.drawIndexedIndirect(bundles.args, 0);
        else rp.drawIndexed(6 * SLOTS, nFibresDrawn);
      }
      else rp.draw(6, nFibresDrawn * SLOTS);
      rp.end();
      }   // QA-S
      const active = !!(clean && history && !flags.debug && !qa.sres);
      const valid = active && clean.weights && lastC.every((v,i)=>Object.is(v, clean.weights[i]));
      if (clean) {
        clean.weights = active ? lastC.slice() : null;
        if (active) {
          const rect = valid ? (clean.rect || [0,0,0,0]) : [0,0,W,H];
          clean.stats[valid ? "hits" : "fills"]++;
          if (valid && clean.rect) clean.stats.regions++;
          device.queue.writeBuffer(clean.buffer,0,new Int32Array(rect));
        }
        clean.rect = null;
      }
      rp = enc.beginRenderPass({
        label: "ea_compose",
        colorAttachments: [
          { view: (active ? clean.target : T.out8).createView(), loadOp: "load", storeOp: "store" },   // GC-a
          { view: T.lin.createView(), loadOp: "load", storeOp: "store" },
        ],
      });
      rp.setPipeline(active ? clean.pipe : composePipe);
      rp.setBindGroup(0, active ? clean.group : composeBG);
      rp.draw(3);
      rp.end();
      if (active) enc.copyTextureToTexture({texture:clean.target},{texture:T.out8},[W,H,1]);
      if (after && flags.law && flags.stepFour && !flags.debug) after(enc);   // VW: the still picture's edge pixels
    },
    vw: { W, H, lut: lut.tex, cu: cuBuf, col: B.col, rib: rib ? rib.T.ribM : ribDummy, setAfter(f) { after = f; } },   // VW
  };
}

async function makeBundles(device, compile, errors, W, H, F, proj, sorted, off, thresholds, guard, ribbon, rx, ry, needed) {
  const tile = 8, layers = 16, run = 4, work = 256, runs = 64 / run;
  const nx = Math.ceil(W / tile), ny = Math.ceil(H / tile);
  const groups = Math.ceil(F * runs / work);
  if (F > 65536 || groups > work * 16) throw Error("Bundle scan capacity exceeded");
  const storage = (label, count, flags = 0) => device.createBuffer({
    label: "bundle-" + label, size: count * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | flags,
  });
  const hist = storage("mass", nx * ny * layers, GPUBufferUsage.COPY_DST);
  const levels = storage("levels", nx * ny);
  const interior = guard ? storage("interior", nx * ny) : null;
  const local = storage("local", groups * work);
  const offsets = storage("starts", groups + 1);
  const order = storage("order", groups * work);
  const args = storage("indirect", 5, GPUBufferUsage.INDIRECT);
  const bytes = [hist, levels, local, offsets, order, args, interior].reduce((s,b) => s + (b?.size || 0), 0);

  const wgsl = /* wgsl */ `
const F = ${F}u;
const NX = ${nx}u;
const NY = ${ny}u;
const GROUPS = ${groups}u;
const TILE = ${tile}.0;
const LIMITS = vec3u(${thresholds.map(x => Math.round(x * tile * tile * 16) + "u").join(",")});
@group(0) @binding(0) var<storage,read> proj: array<vec4f>;
@group(0) @binding(1) var<storage,read> sorted: array<u32>;
@group(0) @binding(2) var<storage,read> off: array<u32>;
@group(0) @binding(3) var<storage,read_write> mass: array<atomic<u32>>;
@group(0) @binding(4) var<storage,read_write> levels: array<u32>;
@group(0) @binding(5) var<storage,read_write> localList: array<u32>;
@group(0) @binding(6) var<storage,read_write> starts: array<u32>;
@group(0) @binding(7) var<storage,read_write> compact: array<u32>;
@group(0) @binding(8) var<storage,read_write> args: array<u32>;
@group(0) @binding(9) var<storage,read_write> interior: array<u32>;

${ribbon ? "@group(0) @binding(10) var bow: texture_2d_array<f32>;" : ""}
@group(0) @binding(11) var<storage,read_write> need: array<atomic<u32>>;
fn tileAt(xy: vec2f) -> u32 {
  let p = vec2u(clamp(xy / TILE, vec2f(0), vec2f(f32(NX-1u), f32(NY-1u))));
  return p.y * NX + p.x;
}
fn layer(rank: u32) -> u32 { return rank * 16u / F; }

// Two-segment chords approximate projected area. Fixed-point sums are
// independent of workgroup execution order. Bucket by the actual OVER order.
@compute @workgroup_size(256)
fn deposit(@builtin(global_invocation_id) id: vec3u) {
  let rank = id.x >> 5u;
  if (rank >= F) { return; }
  let f = sorted[rank];
  let a = off[f] + (id.x & 31u) * 2u;
  let b = min(a+2u, off[f+1u]-1u);
  if (a >= b) { return; }
  let p = proj[a]; let q = proj[b];
  if (min(p.z,q.z) <= 0.0) { return; }
  let amount = min(4095.0, distance(p.xy,q.xy) * (p.w+q.w) * 8.0);
  let key = tileAt((p.xy+q.xy)*0.5) * 16u + layer(rank);
  atomicAdd(&mass[key], u32(amount+0.5));
}

// Only nearer layers can hide a bundle. Encode all sixteen levels into a
// single word so classification needs just one small-table fetch per sample.
@compute @workgroup_size(256)
fn classify(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= NX*NY) { return; }
  var sum = 0u;
  var mask = 0u;
  for (var j=15; j>=0; j--) {
    let l = select(0u,1u,sum>=LIMITS.x) + select(0u,1u,sum>=LIMITS.y) + select(0u,1u,sum>=LIMITS.z);
    mask |= l << (2u*u32(j));
    sum += atomicLoad(&mass[16u*i+u32(j)]);
  }
  // The live bow's filtered coverage is in layer 2, red. Zero the
  // overlapping cells, then expand by the usual one-cell halo below.
  ${ribbon ? `
  if (mask != 0u) {
    let corner = vec2i(vec2u(i % NX, i / NX))*8 - vec2i(${rx},${ry});
    let dims = vec2i(textureDimensions(bow));
    for (var y=2; y<8; y+=4) {
      for (var x=2; x<8; x+=4) {
        let q = corner + vec2i(x,y);
        if (all(q>=vec2i(0)) && all(q<dims) && textureLoad(bow,q,2,0).x > 0.0001) { mask=0u; }
      }
    }
  }` : ""}
  levels[i] = mask;
}

// Retain a one-tile halo along the silhouette of each depth layer, including
// the gaps created when a lock separates. Work on all 16 layers at once.
@compute @workgroup_size(256)
fn protect(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= NX*NY) { return; }
  let x = i % NX;
  let y = i / NX;
  if (min(x,y)==0u || x+1u==NX || y+1u==NY) { interior[i]=0u; return; }
  var valid = 0x55555555u; var four = valid; var eight = valid;
  for (var j=0u;j<3u;j++) {
    let k = i - NX + j * NX;
    for (var h=k-1u;h<=k+1u;h++) {
      let m = levels[h];
      // Packed minimum across nine cells, separately for each rank.
      let upper = m >> 1u;
      valid &= m | upper;
      four &= upper;
      eight &= m & upper;
    }
  }
  interior[i] = (four << 1u) | (valid & ~four) | eight;
}

fn lod(p: vec4f, shift: u32) -> u32 {
  return select(0u, (${guard ? "interior" : "levels"}[tileAt(p.xy)] >> shift) & 3u, p.z > 0.0);
}
fn representative(index: u32) -> u32 {
  let rank = index >> 4u;
  if (rank >= F) { return 0u; }
  let f = sorted[rank];
  let s = (index & 15u) * 4u;
  let a = off[f] + s;
  let b = min(a + 4u,off[f+1u]-1u);
  if (a >= b) { return 0u; }
  let shift = layer(rank)*2u;
  // Protect runs emerging from the bundle. Use a nested, per-fibre
  // selection so a change in screen position cannot reseed a lock.
  let ends = min(lod(proj[a],shift), lod(proj[b],shift));
  let knots = min(lod(proj[a+1u],shift),lod(proj[b-1u],shift));
  let l = min(ends,min(knots,lod(proj[(a+b)/2u],shift)));
  let seed = (f * 2654435769u) >> 16u;
  if ((seed & ((1u << l)-1u)) != 0u) { return 0u; }
  // A kept run spans [a,b]. seg_cov also integrates one segment
  // either side. Merge overlaps atomically, with no races writing colour.
  let lo = max(a,off[f]+1u)-1u;
  let hi = min(b+1u,off[f+1u]-1u);
  let bits = (1u << (hi-lo+1u))-1u;
  let first = lo>>5u;
  let shiftInWord = lo&31u;
  atomicOr(&need[1u+first],bits<<shiftInWord);
  if ((hi>>5u)!=first) { atomicOr(&need[2u+first],bits>>(32u-shiftInWord)); }
  return 0x80000000u | f | (s << 16u) | (l << 22u);
}

// Compact in sorted order. An unordered append would change transparency.
var<workgroup> votes: array<atomic<u32>,8>;
var<workgroup> bases: array<u32,256>;
@compute @workgroup_size(256)
fn choose(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) t: u32) {
  if(id.x==0u) { atomicStore(&need[0],1u); }
  let code = representative(id.x);
  let word = t >> 5u;
  let bit = 1u << (t & 31u);
  if (code != 0u) { atomicOr(&votes[word],bit); }
  workgroupBarrier();
  if (t < 8u) {
    var n = 0u;
    for (var i=0u;i<t;i++) { n += countOneBits(atomicLoad(&votes[i])); }
    bases[t] = n;
    if (t==7u) { starts[id.x>>8u] = n + countOneBits(atomicLoad(&votes[7])); }
  }
  workgroupBarrier();
  if (code != 0u) {
    let dst = bases[word] + countOneBits(atomicLoad(&votes[word]) & (bit-1u));
    localList[id.x - t + dst] = code;
  }
}

@compute @workgroup_size(256)
fn prefix(@builtin(local_invocation_index) t: u32) {
  let begin = t*16u;
  let end = min(begin+16u,GROUPS);
  var n = 0u;
  for (var i=begin;i<end;i++) { n += starts[i]; }
  bases[t] = n;
  workgroupBarrier();
  for (var d=1u;d<256u;d*=2u) {
    var extra = 0u;
    if (t>=d) { extra = bases[t-d]; }
    workgroupBarrier();
    bases[t] += extra;
    workgroupBarrier();
  }
  var offset = bases[t]-n;
  for (var i=begin;i<end;i++) {
    let count = starts[i];
    starts[i] = offset;
    offset += count;
  }
  if (t==255u) {
    starts[GROUPS] = offset;
    args[0]=24u; args[1]=offset; args[2]=0u; args[3]=0u; args[4]=0u;
  }
}

@compute @workgroup_size(256)
fn scatter(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) t: u32) {
  let g = id.x >> 8u;
  let dst = starts[g] + t;
  if (dst < starts[g+1u]) { compact[dst] = localList[id.x]; }
}`;
  const module = await compile(device, wgsl, "bundle_runs", errors);
  const buffers = [proj, sorted, off, hist, levels, local, offsets, order, args, interior, null, needed];
  async function stage(entryPoint, count, bindings) {
    const label = "bundle_" + entryPoint;
    const pipeline = await device.createComputePipelineAsync({
      label, layout: "auto", compute: { module, entryPoint },
    });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: bindings.map(binding => ({ binding, resource: binding === 10 ? ribbon.createView({dimension:"2d-array"}) : { buffer: buffers[binding] } })),
    });
    return enc => {
      const pass = enc.beginComputePass({ label });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(count);
      pass.end();
    };
  }
  const passes = await Promise.all([
    stage("deposit", Math.ceil(F * 32 / work), [0,1,2,3]),
    stage("classify", Math.ceil(nx * ny / work), ribbon ? [3,4,10] : [3,4]),
    ...(guard ? [stage("protect", Math.ceil(nx * ny / work), [4,9])] : []),
    stage("choose", groups, [0,1,2,guard ? 9 : 4,5,6,11]),
    stage("prefix", 1, [6,8]),
    stage("scatter", groups, [5,6,7]),
  ]);
  return { order, args, bytes, encode(enc) {
    enc.clearBuffer(hist); enc.clearBuffer(needed);
    for (const pass of passes) pass(enc);
  }};
}
