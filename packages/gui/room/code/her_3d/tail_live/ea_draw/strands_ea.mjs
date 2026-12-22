// JOB L3c2, unit EA: THE STRANDS DRAWN RIGHT. A changed COPY of db_tail/strands.mjs (sha256 59001c7b..., listed in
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

export const STRANDS_VERSION = "l3c2-ea-strands-1";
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
const WGSL_POINTS = /* wgsl */ `
${WGSL_CAMERA}
struct PU { cam: Camera, w: vec4f, w4: vec4f, q: vec4f, }   // q = (fx, widthScale, nPoints, 0)
@group(0) @binding(0) var<uniform> pu: PU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> rad: array<f32>;
@group(0) @binding(4) var<storage, read> light: array<f32>;
@group(0) @binding(5) var<storage, read_write> pos: array<f32>;
@group(0) @binding(6) var<storage, read_write> proj: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> col: array<vec4f>;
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
  let c = pu.w.x * L(k, 0u) + pu.w.y * L(k, 1u) + pu.w.z * L(k, 2u) + pu.w.w * L(k, 3u) + pu.w4.x * L(k, 4u);
  col[k] = vec4f(c, 1.0);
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
function strandWgsl(kernel, M) {
  const R = kernel === "box" ? "0.5" : "1.0";
  return /* wgsl */ `
struct DU { vp: vec4f, }   // (W, H, near, 0)
@group(0) @binding(0) var<uniform> du: DU;
@group(0) @binding(1) var<storage, read> proj: array<vec4f>;
@group(0) @binding(2) var<storage, read> col: array<vec4f>;
@group(0) @binding(3) var<storage, read> off: array<u32>;
@group(0) @binding(4) var<storage, read> order: array<u32>;
const R: f32 = ${R};
const M: u32 = ${M}u;
struct VO {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) k: u32,
  @location(1) @interpolate(flat) fs: u32,
  @location(2) @interpolate(flat) fe: u32,
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO;
  let rank = ii >> 6u;
  let s = ii & 63u;
  let f = order[rank];
  let o0 = off[f];
  let o1 = off[f + 1u];
  let k = o0 + s;
  o.k = k; o.fs = o0; o.fe = o1 - 1u;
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
  let endB = vi == 1u || vi == 4u || vi == 5u;
  let side = select(-1.0, 1.0, vi == 2u || vi == 3u || vi == 5u);
  let e = select(A, B, endB);
  let xy = e.xy + dir * select(-E, E, endB) + nrm * (side * E);
  let ndc = vec2f(xy.x / du.vp.x * 2.0 - 1.0, 1.0 - xy.y / du.vp.y * 2.0);
  o.position = vec4f(ndc * e.z, nearZ, e.z);
  return o;
}
// L-infinity distance from p to the segment a -> b
fn dinf(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let u = a - p;
  let e = b - a;
  var best = max(abs(u.x), abs(u.y));
  let u1 = u + e;
  best = min(best, max(abs(u1.x), abs(u1.y)));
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
  return best;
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
struct Acc { c: f32, rgb: vec3f, }
fn piece(acc: ptr<function, Acc>, ta: f32, tb: f32, u: vec2f, e: vec2f, L: f32, wa: f32, wb: f32, ca: vec3f, cb: vec3f) {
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
  ${kernel === "box" ? "piece(acc, tt.x, tt.y, u, e, L, A.w, B.w, ca, cb);" : `
  // cut where u.x + t e.x = 0 and u.y + t e.y = 0 (the tent's kinks)
  var c1 = 2.0; var c2 = 2.0;
  if (abs(e.x) > 1e-12) { c1 = -u.x / e.x; }
  if (abs(e.y) > 1e-12) { c2 = -u.y / e.y; }
  let lo = min(c1, c2);
  let hi = max(c1, c2);
  let a1 = clamp(lo, tt.x, tt.y);
  let a2 = clamp(hi, tt.x, tt.y);
  piece(acc, tt.x, a1, u, e, L, A.w, B.w, ca, cb);
  piece(acc, a1, a2, u, e, L, A.w, B.w, ca, cb);
  piece(acc, a2, tt.y, u, e, L, A.w, B.w, ca, cb);`}
}
struct FO { @location(0) col: vec4f, }
@fragment fn fs(in: VO) -> FO {
  let p = in.position.xy;
  let k = in.k;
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
  acc.c = 0.0; acc.rgb = vec3f(0.0);
  for (var j = j0; j <= j1; j++) { seg_cov(&acc, p, j); }
  if (acc.c <= 0.0) { discard; }
  let a = min(acc.c, 1.0);
  var o: FO;
  o.col = vec4f(acc.rgb / acc.c, a);
  return o;
}`;
}

const WGSL_COMPOSE = /* wgsl */ `
struct CU { w: vec4f, w4: vec4f, vt: vec4f, m: vec4f, }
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
@group(0) @binding(12) var maskT: texture_2d<f32>;
@group(0) @binding(13) var accA: texture_2d<f32>;
${WGSL_VIEW_TRANSFORM}
${FS_TRI}
struct CO { @location(0) c8: vec4f, @location(1) lin: vec4f, }
fn g2(a: texture_2d<f32>, b: texture_2d<f32>, q: vec2i, m: f32) -> vec3f {
  let r=q-vec2i(779,389);
  let f=textureLoad(a,q,0).xyz;
  if(any(r<vec2i(0)) || any(r>=vec2i(464,755))){ return f; }
  return mix(f,textureLoad(b,r,0).xyz,m);
}
@fragment fn fs_compose(@builtin(position) pos: vec4f) -> CO {
  let q = vec2i(pos.xy);
  let m = textureLoad(maskT, q, 0).x;
  var still = g2(f_sun, b_sun, q, m) * cu.w.x;
  still = still + g2(f_sky, b_sky, q, m) * cu.w.y;
  still = still + g2(f_lamp, b_lamp, q, m) * cu.w.z;
  still = still + g2(f_screen, b_screen, q, m) * cu.w.w;
  still = still + g2(f_ceiling, b_ceiling, q, m) * cu.w4.x;
  let A = textureLoad(accA, q, 0);
  let T = A.w;
  let lin = still * T + A.xyz;
  var o: CO;
  o.c8 = vec4f(code8(view_transform(lin, cu.vt)), 1.0);
  o.lin = vec4f(lin, 1.0 - T);
  return o;
}`;

const OVER = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" }, alpha: { srcFactor: "zero", dstFactor: "one-minus-src-alpha", operation: "add" } };

async function compile(device, code, label, errors) {
  const module = device.createShaderModule({ code, label });
  const ci = await module.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: label, message: m.message, line: m.lineNum });
  return module;
}

// geo: { rest, disp, rad, light: GPUBuffer (float32), off: GPUBuffer (uint32, F + 1), nPoints, nFibres }
// still: { full: {g: GPUTexture}, base: {g: GPUTexture}, mask: GPUTexture, depth: GPUTexture }
// opt: { kernel: "tent" | "box", M }
export async function createTailRendererEA(device, { lut, lo, hi, geo, still, W = 2048, H = 1152, kernel = "tent", M = 3, errors = [] }) {
  const N = geo.nPoints;
  const F = geo.nFibres;
  if (F > SORT_N) throw new Error(`fibres ${F} > ${SORT_N}`);
  device.pushErrorScope("validation");
  const mDepth = await compile(device, WGSL_DEPTH, "ea_depth", errors);
  const mCompose = await compile(device, WGSL_COMPOSE, "ea_compose", errors);
  const mPoints = await compile(device, WGSL_POINTS, "ea_points", errors);
  const mKeys = await compile(device, WGSL_KEYS, "ea_keys", errors);
  const mSort = await compile(device, WGSL_SORT, "ea_sort", errors);
  const mStr = await compile(device, strandWgsl(kernel, M), `ea_strands_${kernel}`, errors);
  const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
  const T = {
    depth1: device.createTexture({ size: [W, H], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT, label: "ea-depth1" }),
    accA: device.createTexture({ size: [W, H], format: "rgba32float", usage, label: "ea-accA" }),
    out8: device.createTexture({ size: [W, H], format: "rgba8unorm", usage, label: "ea-out8" }),
    lin: device.createTexture({ size: [W, H], format: "rgba32float", usage, label: "ea-lin" }),
  };
  const texBytes = W * H * (4 + 16 + 4 + 16);
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
  const B = {
    pos: device.createBuffer({ size: N * 12, usage: SB, label: "ea-pos" }),
    proj: device.createBuffer({ size: N * 16, usage: SB, label: "ea-proj" }),
    col: device.createBuffer({ size: N * 16, usage: SB, label: "ea-col" }),
    keys: device.createBuffer({ size: SORT_N * 4, usage: SB, label: "ea-keys" }),
    idx: device.createBuffer({ size: SORT_N * 4, usage: SB, label: "ea-idx" }),
    orderCpu: device.createBuffer({ size: SORT_N * 4, usage: SB, label: "ea-order-cpu" }),
  };
  const bufBytes = N * 12 + 2 * N * 16 + 3 * SORT_N * 4;
  const depthPipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "ea_depth", layout: "auto",
    vertex: { module: mDepth, entryPoint: "vs_full" },
    fragment: { module: mDepth, entryPoint: "fs_depth", targets: [] },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "always" },
    primitive: { topology: "triangle-list" },
  });
  const pointsPipe = await device.createComputePipelineAsync({ label: "ea_points", layout: "auto", compute: { module: mPoints, entryPoint: "cs_points" } });   // VK: async (VK1)
  const keysPipe = await device.createComputePipelineAsync({ label: "ea_keys", layout: "auto", compute: { module: mKeys, entryPoint: "cs_keys" } });   // VK: async (VK1)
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
    fragment: { module: mStr, entryPoint: "fs", targets: [{ format: "rgba32float", blend: OVER }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
    primitive: { topology: "triangle-list" },
  });
  const composePipe = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "ea_compose", layout: "auto",
    vertex: { module: mCompose, entryPoint: "vs_full" },
    fragment: { module: mCompose, entryPoint: "fs_compose", targets: [{ format: "rgba8unorm" }, { format: "rgba32float" }] },
    primitive: { topology: "triangle-list" },
  });
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope:validation", pass: "ea_create", message: String(e.message) });

  // uniforms
  const puBuf = device.createBuffer({ size: 144 + 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-pu" });
  const kuBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-ku" });
  device.queue.writeBuffer(kuBuf, 0, new Uint32Array([F, SORT_N, 1, 0]));
  const duBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-du" });
  const cuBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ea-cu" });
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
  const sortBG = device.createBindGroup({
    layout: sortBgl,
    entries: [
      { binding: 0, resource: { buffer: suBuf, size: 16 } },
      { binding: 1, resource: { buffer: B.keys } },
      { binding: 2, resource: { buffer: B.idx } },
    ],
  });
  const strandBG = {};
  for (const which of ["gpu", "cpu"]) {
    strandBG[which] = device.createBindGroup({
      layout: strandPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: duBuf } },
        { binding: 1, resource: { buffer: B.proj } },
        { binding: 2, resource: { buffer: B.col } },
        { binding: 3, resource: { buffer: geo.off } },
        { binding: 4, resource: { buffer: which === "gpu" ? B.idx : B.orderCpu } },
      ],
    });
  }
  const depthBG = device.createBindGroup({ layout: depthPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: still.depth.createView() }] });
  const composeBG = device.createBindGroup({
    layout: composePipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: cuBuf } },
      { binding: 1, resource: lut.tex.createView({ dimension: "3d" }) },
      ...GROUPS.map((g, i) => ({ binding: 2 + i, resource: still.full[g].createView() })),
      ...GROUPS.map((g, i) => ({ binding: 7 + i, resource: still.base[g].createView() })),
      { binding: 12, resource: still.mask.createView() },
      { binding: 13, resource: T.accA.createView() },
    ],
  });
  return {
    T,
    B,
    texBytes,
    bufBytes,
    steps: steps.length,
    // camU = DA's cameraUniform; w = [sun, sky, lamp, screen, ceiling]; opt = { widthScale, fx }
    setStep(step) {
      device.queue.writeBuffer(kuBuf, 0, new Uint32Array([F, SORT_N, step, 0]));
    },
    setUniforms(camU, w, opt) {
      const a = new Float32Array(48);
      a.set(camU, 0);
      a.set([w[0], w[1], w[2], w[3]], 36);
      a.set([w[4], 0, 0, 0], 40);
      a.set([opt.fx, opt.widthScale ?? 1, N, 0], 44);
      device.queue.writeBuffer(puBuf, 0, a);
      device.queue.writeBuffer(duBuf, 0, new Float32Array([camU[32], camU[33], camU[34], 0]));
      device.queue.writeBuffer(cuBuf, 0, new Float32Array([w[0], w[1], w[2], w[3], w[4], 0, 0, 0, lo, hi, lut.N, 0, 0, 0, 0, 0]));
    },
    // the per-point pass and (order "gpu") the GPU order; the main thread only records commands here
    encodePoints(enc) {
      const cp = enc.beginComputePass({ label: "ea_points" });
      cp.setPipeline(pointsPipe);
      cp.setBindGroup(0, pointsBG);
      cp.dispatchWorkgroups(Math.ceil(N / 256));
      cp.end();
    },
    encodeOrder(enc) {
      let cp = enc.beginComputePass({ label: "ea_keys" });
      cp.setPipeline(keysPipe);
      cp.setBindGroup(0, keysBG);
      cp.dispatchWorkgroups(SORT_N / 256);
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
    encodeDraw(enc, { order = "gpu", nFibresDrawn = F } = {}) {
      let rp = enc.beginRenderPass({ label: "ea_depth", colorAttachments: [], depthStencilAttachment: { view: T.depth1.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" } });
      rp.setPipeline(depthPipe);
      rp.setBindGroup(0, depthBG);
      rp.draw(3);
      rp.end();
      rp = enc.beginRenderPass({
        label: "ea_strands",
        colorAttachments: [{ view: T.accA.createView(), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" }],
        depthStencilAttachment: { view: T.depth1.createView(), depthLoadOp: "load", depthStoreOp: "store" },
      });
      rp.setPipeline(strandPipe);
      rp.setBindGroup(0, strandBG[order]);
      rp.draw(6, nFibresDrawn * SLOTS);
      rp.end();
      rp = enc.beginRenderPass({
        label: "ea_compose",
        colorAttachments: [
          { view: T.out8.createView(), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
          { view: T.lin.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" },
        ],
      });
      rp.setPipeline(composePipe);
      rp.setBindGroup(0, composeBG);
      rp.draw(3);
      rp.end();
    },
  };
}
