// VW (2026-12-22): the new ponytail's shaders. Own code.
// Ten thousand leading hairs of the drawn tail, 32 points each from 150 mm below the root to the tip, stepped at 1/120 s:
//   bending and tension against the rest shape (implicit; one constant matrix a strand, so the rest is held exactly),
//   the lengths (Newton), the still shapes (a distance grid), the pointer (a finger that strokes, a hand that holds),
//   hair against hair (momentum and fullness on a sparse 9 mm grid, a one-sided pressure keeps the hair under its packing limit),
//   soft locks. Then every drawn hair follows the leader beside it.
// Lengths are the tail frame's (room metres / 1.116), less `org`; strands lie interleaved by 64 in memory: ix(s, j).
export const P = 32, SLOT = 512;
const COMMON0 = /* wgsl */ `
struct U {
  n: u32, step: u32, hand: u32, finger: u32,                 // hand: 0 none, 1 held, 2 the press itself
  h: f32, alpha: f32, g: f32, settle: f32,
  a0: vec4f, b0: vec4f, a1: vec4f, b1: vec4f,               // the finger's capsule at the step's start and end; a0.w its friction, b0.w its radius; a1.w the still shapes' friction
  org: vec4f, dim: vec4u,                                    // the hair's grid: corner and cell, size (w, a float's bits: a hair that stays within this of one place is lying still)
  so: vec4f, sd: vec4f,                                      // the distance grid: corner and cell, size (w: how much of a hair's shortness opens in a step)
  bend: vec4f,                                               // stiffness, the root's extra, its fall-off length, the smoothing of relative speed
  hair: vec4f,                                               // blend to the grid's speed, how fast over-full places open, the skin kept to a still shape, a point is quick above this speed
  lock: vec4f,                                               // pull to the lock, its reach, the friction's spread from hair to hair, the air's hold on a loose hair
  eye: vec4f, dir: vec4f, pf: vec4f,                         // the hand: eye (w: the hold's radius), its line of sight (w: strength), view axis (w: slack)
  hold: vec4f,                                               // how far the held hair has been drawn together, the press' reach round the pointer, how deep the hand reaches, a point is far beyond this
  home: vec4f,                                               // the way home: how firmly the hair is carried (0: not at all), how far down the hair that has begun, its speed near its place (1/s) and at most
}
@group(0) @binding(0) var<uniform> u: U;
fn ix(s: u32, j: u32) -> u32 { return (s >> 6u) * 2048u + j * 64u + (s & 63u); }
fn cid(c: vec3u) -> u32 { return c.x + u.dim.x * (c.y + u.dim.y * c.z); }
fn bdim() -> vec3u { return (u.dim.xyz + vec3u(7u, 7u, 3u)) / vec3u(8u, 8u, 4u); }
fn bpos(b: u32) -> vec3u { let d = bdim(); return vec3u(b % d.x, (b / d.x) % d.y, b / (d.x * d.y)) * vec3u(8u, 8u, 4u); }
fn suv(p: vec3f) -> vec3f { return (p - u.so.xyz) / (u.so.w * u.sd.xyz); }
fn qrot(t0: vec3f, t1: vec3f, v: vec3f) -> vec3f { let k = cross(t0, t1); let d = 1.0 + dot(t0, t1); if (d < 1e-4) { return v; } let a = cross(k, v); return v + a + cross(k, a) / d; }
`;
export const COMMON = COMMON0 + "const P: u32 = 32u;\n";
// the two long shaders learn the number of points only when they run (points()): a compiler that knows it writes every loop out 32 times, 2 s of compiling on a GeForce and 6 s on a Radeon instead of 0.8 and 0.7
const LOOSE = COMMON0 + "var<private> P: u32;\nfn points() { P = 32u + (u.n >> 31u); }\n";
// the still shapes: how far a place is from them, and the way out
const SDF = /* wgsl */ `
fn sd(p: vec3f) -> f32 { return textureSampleLevel(sdf, smp, suv(p), 0.0).x; }
fn sdn(p: vec3f) -> vec3f { let e = 0.75 * u.so.w; let g = vec3f(sd(p + vec3f(e, 0.0, 0.0)) - sd(p - vec3f(e, 0.0, 0.0)), sd(p + vec3f(0.0, e, 0.0)) - sd(p - vec3f(0.0, e, 0.0)), sd(p + vec3f(0.0, 0.0, e)) - sd(p - vec3f(0.0, 0.0, e))); return g / max(length(g), 1e-6); }
`;
// ---- set-up: each point's clearance at rest; each strand's statics, matrix and smoothing
export const S_CLEAR = COMMON + SDF + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> rest: array<vec4f>;
@group(0) @binding(2) var sdf: texture_3d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var<storage, read_write> bs: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {   // never pushed farther out than it lay in the accepted picture: each point (rest.w) and the middle of its segment to the next (bs.w)
  let i = id.x; if (i >= arrayLength(&rest)) { return; } let j = (i >> 6u) & 31u;
  if (j < 31u) { bs[i].w = min(u.hair.z, sd(0.5 * (rest[i].xyz + rest[i + 64u].xyz)) - 1e-4); }
  if (j >= 2u) { rest[i].w = min(u.hair.z, sd(rest[i].xyz) - 1e-4); }
}`;
export const S_INIT = LOOSE + /* wgsl */ `
@group(0) @binding(1) var<storage, read> rest: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> pre: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> fac: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> len: array<f32>;
@group(0) @binding(5) var<storage, read_write> bs: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let s = id.x; if (s >= u.n) { return; } points();
  var x: array<vec3f, 32>; var T: array<f32, 32>; var q: array<vec3f, 33>;
  var l = 0.0;
  for (var j = 0u; j < P; j++) { x[j] = rest[ix(s, j)].xyz; }
  for (var j = 0u; j < P - 1u; j++) { l += distance(x[j], x[j + 1u]); } l /= f32(P - 1u); len[s] = l;
  // from the tip up: the tension each segment carries, and the bending that balances the sideways weight
  var F = vec3f(0.0); q[31] = vec3f(0.0); q[32] = vec3f(0.0); T[31] = 0.0;
  for (var j = i32(P) - 2; j >= 0; j--) {
    let m = select(l, 0.5 * l, u32(j + 1) == P - 1u); F += m * vec3f(0.0, 0.0, -u.g);
    let t = normalize(x[j + 1] - x[j]); T[j] = dot(F, t); q[j] = q[j + 1] + F - T[j] * t;
    if (j < i32(P) - 2) { q[j] += cross(cross(x[j] - 2.0 * x[j + 1] + x[j + 2], q[j + 1]), t) / l; }   // the turn that the next bend asks of this segment
  }
  var A0: array<f32, 34>; var A1: array<f32, 34>; var A2: array<f32, 34>;
  for (var j = 0u; j < P; j++) { A0[j] = select(l, 0.5 * l, j == P - 1u) / (u.h * u.h); A1[j] = 0.0; A2[j] = 0.0; }
  for (var k = 1u; k < P - 1u; k++) {
    let w = u.bend.x * (1.0 + u.bend.y * exp(-f32(k) * l / u.bend.z)) / (l * l * l);
    A0[k - 1u] += w; A0[k] += 4.0 * w; A0[k + 1u] += w; A1[k] -= 2.0 * w; A1[k + 1u] -= 2.0 * w; A2[k + 1u] += w;
    pre[ix(s, k)] = vec4f(x[k - 1u] - 2.0 * x[k] + x[k + 1u] - q[k] / w, w);
  }
  pre[ix(s, 0u)] = vec4f(0.0); pre[ix(s, P - 1u)] = vec4f(0.0);
  for (var j = 0u; j < P - 1u; j++) { let k = max(T[j], 0.0) / l; A0[j] += k; A0[j + 1u] += k; A1[j + 1u] -= k; }
  var D: array<f32, 32>; var L1: array<f32, 32>; var L2: array<f32, 32>;
  for (var j = 2u; j < P; j++) {
    var l2 = 0.0; var l1 = 0.0; var d = A0[j];
    if (j >= 4u) { l2 = A2[j] / D[j - 2u]; d -= l2 * l2 * D[j - 2u]; }
    if (j >= 3u) { var a = A1[j]; if (j >= 4u) { a -= l2 * D[j - 2u] * L1[j - 1u]; } l1 = a / D[j - 1u]; d -= l1 * l1 * D[j - 1u]; }
    D[j] = d; L1[j] = l1; L2[j] = l2;
  }
  // the smoothing of a strand's own wriggling (damps bending waves over four points, leaves its swing alone)
  var B0: array<f32, 34>; var B1: array<f32, 34>; var B2: array<f32, 34>; var G0: array<f32, 32>; var G1: array<f32, 32>; var G2: array<f32, 32>;
  for (var j = 0u; j < P; j++) { B0[j] = select(l, 0.5 * l, j == P - 1u); B1[j] = 0.0; B2[j] = 0.0; }
  for (var k = 1u; k < P - 2u; k++) {
    let w = u.bend.x * (1.0 + u.bend.y * exp(-f32(k) * l / u.bend.z)) / (l * l * l); let c = u.h * u.bend.w * w / 16.0;
    if (k >= 4u) { B0[k - 2u] += c; } if (k >= 2u) { B0[k] += 4.0 * c; } B0[k + 2u] += c;
    if (k >= 4u) { B1[k] -= 2.0 * c; B2[k + 2u] += c; } if (k >= 2u) { B1[k + 2u] -= 2.0 * c; }
  }
  for (var j = 2u; j < P; j++) {
    var l2 = 0.0; var l1 = 0.0; if (j >= 6u) { l2 = B2[j] * G0[j - 4u]; } if (j >= 4u) { var a = B1[j]; if (j >= 6u) { a -= l2 * G1[j - 2u]; } l1 = a * G0[j - 2u]; }
    G0[j] = 1.0 / sqrt(B0[j] - l1 * l1 - l2 * l2); G1[j] = l1; G2[j] = l2;
  }
  for (var j = 0u; j < P; j++) {
    bs[ix(s, j)] = vec4f(G0[j], G1[j], G2[j], 0.0);
    fac[ix(s, j)] = vec4f(select(0.0, 1.0 / D[j], j >= 2u), select(0.0, L1[j], j >= 2u), select(0.0, L2[j], j >= 2u), T[j]);
  }
}`;
// ---- hair against hair: the sparse grid
export const S_SPLAT = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> X: array<vec4f>;
@group(0) @binding(2) var<storage, read> V: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> G: array<atomic<i32>>;
@group(0) @binding(4) var<storage, read_write> FL: array<atomic<u32>>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) li: u32) {
  let s = (wid.y * 2048u + wid.x / P) * 64u + li; let j = wid.x % P; if (s >= u.n) { return; }   // 64 strands at one of their points: consecutive in memory
  let i = ix(s, j); let x = X[i]; let v = V[i].xyz; let g = (x.xyz - u.org.xyz) / u.org.w; let b = floor(g); let f = g - b;
  if (any(b < vec3f(0.0)) || any(b >= vec3f(u.dim.xyz) - 1.0)) { return; }
  let m = x.w; let c = vec3u(b); { let d = bdim(); let q = c / vec3u(8u, 8u, 4u); let k = q.x + d.x * (q.y + d.y * q.z); if (atomicLoad(&FL[k]) != 1u) { atomicStore(&FL[k], 1u); } }
  for (var k = 0u; k < 8u; k++) {
    let o = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u); let w3 = select(1.0 - f, f, o == vec3u(1u)); let w = m * w3.x * w3.y * w3.z; let a = cid(c + o) * 4u;
    atomicAdd(&G[a], i32(w * 33554432.0)); let mv = w * v * 4194304.0; atomicAdd(&G[a + 1u], i32(mv.x)); atomicAdd(&G[a + 2u], i32(mv.y)); atomicAdd(&G[a + 3u], i32(mv.z));
  }
}`;
export const S_LIST = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> FL: array<u32>;
@group(0) @binding(2) var<storage, read_write> PV: array<u32>;
@group(0) @binding(3) var<storage, read_write> LS: array<u32>;
@group(0) @binding(4) var<storage, read_write> AR: array<atomic<u32>>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let d = bdim(); let i = id.x; if (i >= d.x * d.y * d.z) { return; } let c = vec3i(vec3u(i % d.x, (i / d.x) % d.y, i / (d.x * d.y))); var on = 0u;
  for (var k = 0; k < 27; k++) { let n = c + vec3i(k % 3, (k / 3) % 3, k / 9) - 1; if (all(n >= vec3i(0)) && all(n < vec3i(d))) { on |= FL[u32(n.x) + d.x * (u32(n.y) + d.y * u32(n.z))]; } }
  let was = PV[i]; PV[i] = on; if ((on | was) != 0u) { let a = atomicAdd(&AR[0], 1u); LS[a] = i; atomicStore(&AR[1], 1u); atomicStore(&AR[2], 1u); }
}`;
const CELLS = `@compute @workgroup_size(8, 8, 4) fn main(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_id) lid: vec3u) { let id = bpos(LS[wid.x]) + lid;`;
export const S_NODE = COMMON + SDF + /* wgsl */ `
@group(0) @binding(1) var<storage, read> G: array<i32>;
@group(0) @binding(2) var<storage, read_write> VS: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> F: array<f32>;
@group(0) @binding(4) var sdf: texture_3d<f32>;
@group(0) @binding(5) var smp: sampler;
@group(0) @binding(6) var<storage, read> LS: array<u32>;
${CELLS}
  if (any(id >= u.dim.xyz)) { return; } let i = cid(id); let m = f32(G[4u * i]) / 33554432.0; F[i] = m;
  if (m < 1e-5) { VS[i] = vec4f(0.0); return; }
  let d = sd(u.org.xyz + vec3f(id) * u.org.w);
  if (d < -0.25 * u.org.w) { VS[i] = vec4f(0.0); return; }
  VS[i] = vec4f(vec3f(f32(G[4u * i + 1u]), f32(G[4u * i + 2u]), f32(G[4u * i + 3u])) / 4194304.0 / m, 1.0 / max(m, 0.05));
}`;
export const S_RHS = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> VS: array<vec4f>;
@group(0) @binding(2) var<storage, read> F: array<f32>;
@group(0) @binding(3) var<storage, read_write> R: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> Pr: array<f32>;
@group(0) @binding(5) var<storage, read> LS: array<u32>;
${CELLS}
  if (any(id + 1u >= u.dim.xyz)) { return; } let i = cid(id); var f = 0.0; var im = 0.0;
  for (var k = 0u; k < 8u; k++) { let n = cid(id + vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u)); f += F[n]; im += VS[n].w; }
  f *= 0.125; Pr[i] = 0.0;
  if (f < 0.02 || im <= 0.0) { R[i] = vec2f(-1e9, 0.0); return; }
  var dm = (1.0 - 1.0 / f) / u.h; if (dm > 0.0) { dm = min(dm * u.hair.y, 20.0); }
  R[i] = vec2f(dm, 1.0 / (u.h * 3.0 / (16.0 * u.org.w * u.org.w) * im));
}`;
export const S_GRAD = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> VS: array<vec4f>;
@group(0) @binding(2) var<storage, read> Pr: array<f32>;
@group(0) @binding(3) var<storage, read_write> VN: array<vec4f>;
@group(0) @binding(4) var<storage, read> LS: array<u32>;
${CELLS}
  if (any(id >= u.dim.xyz)) { return; } let i = cid(id); let v = VS[i];
  if (v.w <= 0.0 || any(id == vec3u(0u))) { VN[i] = v; return; }
  var g = vec3f(0.0);
  for (var k = 0u; k < 8u; k++) { let o = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u); g += Pr[cid(id - 1u + o)] * (vec3f(o) * 2.0 - 1.0); }
  VN[i] = vec4f(v.xyz - u.h * v.w * g / (4.0 * u.org.w), v.w);
}`;
export const S_PRESS = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> VN: array<vec4f>;
@group(0) @binding(2) var<storage, read> R: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> Pr: array<f32>;
@group(0) @binding(4) var<storage, read> LS: array<u32>;
${CELLS}
  if (any(id + 1u >= u.dim.xyz)) { return; } let i = cid(id); let r = R[i]; if (r.y == 0.0) { return; }
  var d = 0.0;
  for (var k = 0u; k < 8u; k++) { let o = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u); d += dot(VN[cid(id + o)].xyz, vec3f(o) * 2.0 - 1.0); }
  d /= 4.0 * u.org.w; Pr[i] = max(0.0, Pr[i] + 0.6 * (r.x - d) * r.y);
}`;
export const S_TEX = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> VS: array<vec4f>;
@group(0) @binding(2) var<storage, read> VN: array<vec4f>;
@group(0) @binding(3) var tD: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var tV: texture_storage_3d<rgba16float, write>;
@group(0) @binding(5) var<storage, read> F: array<f32>;
@group(0) @binding(6) var<storage, read> LS: array<u32>;
${CELLS}
  if (any(id >= u.dim.xyz)) { return; } let i = cid(id); let m = select(0.0, 1.0, F[i] >= 1e-5);
  textureStore(tD, id, vec4f(VN[i].xyz - VS[i].xyz, F[i])); textureStore(tV, id, vec4f(VN[i].xyz * m, m));
}`;
// ---- the press: how deep the hair lies under the pointer, and whether it can be seen there
export const S_PICK = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> X: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> D: array<atomic<u32>, 2>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) li: u32) {
  let s = (wid.x / P) * 64u + li; let j = wid.x % P; if (s >= u.n || j < 2u) { return; }
  let q = X[ix(s, j)].xyz - u.eye.xyz; let z = dot(q, u.pf.xyz); if (z <= 0.0) { return; }
  if (length(q - z * u.dir.xyz) < u.hold.y) { atomicMin(&D[0], bitcast<u32>(z)); atomicAdd(&D[1], 1u); }
}`;
export const S_SEEN = COMMON + SDF + /* wgsl */ `
@group(0) @binding(1) var<storage, read> D: array<u32, 2>;
@group(0) @binding(2) var<storage, read_write> HS: vec4f;   // the depth taken, 1 while a hand holds hair, points found, the depth now
@group(0) @binding(3) var sdf: texture_3d<f32>;
@group(0) @binding(4) var smp: sampler;
@compute @workgroup_size(1) fn main() {
  let n = D[1]; let z = bitcast<f32>(D[0]); if (n < 3u) { HS = vec4f(0.0, 0.0, f32(n), 0.0); return; }
  var seen = 1.0; let L = length(u.dir.xyz);
  for (var k = 0; k < 120; k++) {   // from the hair back towards the eye: a still shape in between hides it
    let p = u.eye.xyz + (z - (0.012 + 0.004 * f32(k)) / L) * u.dir.xyz; let c = suv(p); if (any(c < vec3f(0.0)) || any(c > vec3f(1.0))) { break; }
    if (sd(p) < -0.004) { seen = 0.0; break; }
  }
  HS = vec4f(z, seen, f32(n), z);
}`;
export const S_HAND = COMMON + SDF + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> HS: vec4f;
@group(0) @binding(2) var sdf: texture_3d<f32>;
@group(0) @binding(3) var smp: sampler;
@compute @workgroup_size(1) fn main() {   // the hand stays where it took the hair, and slides over whatever still shape lies in front of that
  if (HS.y < 0.5) { return; } let L = length(u.dir.xyz); var z = HS.x; var t = HS.x - 0.5;
  for (var k = 0; k < 96; k++) { let q = sd(u.eye.xyz + t * u.dir.xyz) - 0.01; if (q < 1e-3) { z = t; break; } t += max(q, 0.002) / L; if (t >= HS.x) { break; } }
  HS.w += clamp(z - HS.w, -1.5 * u.h, 1.5 * u.h);
}`;
// ---- a strand's step
export const S_STEP = LOOSE + SDF + /* wgsl */ `
@group(0) @binding(1) var<storage, read> rest: array<vec4f>;
@group(0) @binding(2) var<storage, read> pre: array<vec4f>;
@group(0) @binding(3) var<storage, read> fac: array<vec4f>;
@group(0) @binding(4) var<storage, read> len: array<f32>;
@group(0) @binding(5) var<storage, read_write> X: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> V: array<vec4f>;
@group(0) @binding(7) var sdf: texture_3d<f32>;
@group(0) @binding(8) var smp: sampler;
@group(0) @binding(9) var tD: texture_3d<f32>;
@group(0) @binding(10) var tV: texture_3d<f32>;
@group(0) @binding(11) var<storage, read_write> H: array<vec4f>;
@group(0) @binding(12) var<storage, read> bs: array<vec4f>;
@group(0) @binding(13) var<storage, read> X0: array<vec4f>;
@group(0) @binding(14) var<storage, read> HS: vec4f;
@group(0) @binding(15) var tW: texture_3d<f32>;
var<private> vv: array<vec3f, 32>;
var<private> x: array<vec3f, 32>;
var<private> cp: array<f32, 32>;
var<private> dp: array<f32, 32>;
var<private> tt: array<vec3f, 32>;
var<private> nn: array<vec3f, 32>;
fn wm(j: u32) -> f32 { return select(select(1.0, 2.0, j == P - 1u), 0.0, j < 2u); }
// one Newton step of the lengths: a tridiagonal system along the strand
fn lengths(l: f32, open: f32) {
  var c = 0.0; var d = 0.0; var tp = vec3f(0.0);
  for (var j = 1u; j < P - 1u; j++) {
    let e = x[j + 1u] - x[j]; let L = max(length(e), 1e-6); let t = e / L; tt[j] = t;
    let w0 = wm(j); let w1 = wm(j + 1u); var a = w0 + w1; var r = L - l; if (r < 0.0) { r *= open; }
    if (j > 1u) { let b = -w0 * dot(tp, t); a -= b * c; r -= b * d; }
    c = 0.0; if (j < P - 2u) { let e2 = x[j + 2u] - x[j + 1u]; c = -w1 * dot(t, e2 / max(length(e2), 1e-6)) / a; }
    d = r / a; cp[j] = c; dp[j] = d; tp = t;
  }
  var la = 0.0;
  for (var j = i32(P) - 2; j >= 1; j--) { let lj = dp[j] - cp[j] * la; let mv = lj * tt[j]; x[j] += wm(u32(j)) * mv; x[j + 1] -= wm(u32(j + 1)) * mv; la = lj; }
}
// a fast point stops where its path meets a still shape, and slides on from there
fn sweep(s: u32) {
  for (var j = 2u; j < P; j++) {
    let i = ix(s, j); let a = X[i].xyz; let mv = x[j] - a; let L = length(mv); if (L < 0.007) { continue; } let c = rest[i].w; var t = 0.0; var hit = false;
    for (var k = 0u; k < 8u; k++) { let q = sd(a + t * mv) - c; if (q < 5e-4) { hit = true; break; } t += max(q, 1e-3) / L; if (t >= 1.0) { break; } }
    if (hit) { let p = a + t * mv; let n = sdn(p); let go = (1.0 - t) * mv; x[j] = p + go - n * min(0.0, dot(go, n)); }
  }
}
// a place held off the still shapes: the move out, and the friction on the way it has slid
fn off(p: vec3f, p0: vec3f, c: f32) -> vec4f {
  let q = sd(p); if (q >= c) { return vec4f(0.0); }
  let n = sdn(p); let dep = c - q; let mv = p - p0; let t = mv - n * dot(mv, n); return vec4f(dep * n - t * min(1.0, u.a1.w * dep / max(length(t), 1e-7)), dep);
}
fn statics(s: u32) {   // the segments' middles (k 1 to 30), then the points (k 31 to 60)
  for (var k = 1u; k < 2u * P - 3u; k++) {
    let mid = k < P - 1u; let j = select(k - 29u, k, mid); let i = ix(s, j); var p = x[j]; var p0 = X[i].xyz; var c = rest[i].w;
    if (mid) { p = 0.5 * (p + x[j + 1u]); p0 = 0.5 * (p0 + X[ix(s, j + 1u)].xyz); c = bs[i].w; }
    let o = off(p, p0, c); if (o.w <= 0.0) { continue; }
    if (!mid) { x[j] += o.xyz; nn[j] = sdn(x[j]); } else if (j == 1u) { x[2] += 2.0 * o.xyz; } else { x[j] += o.xyz; x[j + 1u] += o.xyz; }
  }
}
// a strand's segment against the finger's capsule, put out on the side it came from: the move wanted at the touched place
struct Hit { cr: vec3f, dep: f32, sA: f32, }
fn hit(s: u32, j: u32, mu: f32) -> Hit {
  var o: Hit; o.dep = 0.0; let R = u.b0.w; let d1 = u.b1.xyz - u.a1.xyz;
  let p = x[j]; let d2 = x[j + 1u] - p; let r = p - u.a1.xyz;
  let a = dot(d2, d2); let e = dot(d1, d1); let f = dot(d1, r); let c = dot(d2, r); let b = dot(d2, d1); let den = a * e - b * b;
  var sA = 0.0; if (den > 1e-12) { sA = clamp((b * f - c * e) / den, 0.0, 1.0); }
  let tB = clamp((b * sA + f) / e, 0.0, 1.0); if (tB <= 0.0 || tB >= 1.0) { return o; } sA = clamp((b * tB - c) / a, 0.0, 1.0);
  let ax = normalize(d1); var dv = p + sA * d2 - (u.a1.xyz + tB * d1); dv -= ax * dot(dv, ax); let dl = length(dv); if (dl >= R) { return o; }
  let i0 = ix(s, j); let i1 = ix(s, j + 1u); let x0 = mix(X[i0].xyz, X[i1].xyz, sA); let o0 = x0 - mix(u.a0.xyz, u.b0.xyz, tB); let s0 = o0 - ax * dot(o0, ax);
  var n = dv / max(dl, 1e-6); var dep = R - dl; if (dot(n, s0) < 0.0) { n = normalize(s0); dep = R - dot(dv, n); }
  let mv = mix(x[j], x[j + 1u], sA) - x0 - 0.5 * (u.a1.xyz + u.b1.xyz - u.a0.xyz - u.b0.xyz); var tg = mv - n * dot(mv, n); tg *= -min(1.0, mu * dep / max(length(tg), 1e-7));
  o.cr = n * dep + tg; o.dep = dep; o.sA = sA; return o;
}
// a move wanted at one place of a hair, answered by the whole hair through its stiffness
fn spreadMove(s: u32, J: u32, at: f32, cr: vec3f) {
  let sA = select(at, 1.0, J < 2u);   // the first piece hangs on the still part: a move wanted on it moves its free end, never more than that much
  var z: array<f32, 34>; for (var j = 0u; j < P + 2u; j++) { z[j] = 0.0; } if (J >= 2u) { z[J] = 1.0 - sA; } z[J + 1u] = sA;
  for (var j = max(J, 3u); j < P; j++) { let c = fac[ix(s, j)]; z[j] -= c.y * z[j - 1u] + c.z * select(0.0, z[j - 2u], j >= 4u); }
  for (var j = i32(P) - 1; j >= 2; j--) { var d = z[j] * fac[ix(s, u32(j))].x; if (j + 1 < i32(P)) { d -= fac[ix(s, u32(j + 1))].y * z[j + 1]; } if (j + 2 < i32(P)) { d -= fac[ix(s, u32(j + 2))].z * z[j + 2]; } z[j] = d; }
  let k0 = (1.0 - sA) * select(0.0, z[J], J >= 2u) + sA * z[J + 1u]; if (k0 <= 0.0) { return; }
  for (var j = 2u; j < P; j++) { x[j] += cr * (z[j] / k0); }
}
// a hair is drawn softly to its place beside the leading hair of its lock, and lets go when it is far from it
fn locks(s: u32, l: f32) {
  let ld = u32(rest[ix(s, 0u)].w); if (ld == s) { return; } let ll = len[ld];
  for (var j = 2u; j < P; j++) {
    let a = f32(j) * l / ll; if (a >= 30.99) { break; } let k = max(u32(a), 1u); let f = a - f32(k); let i0 = ix(ld, k); let i1 = ix(ld, k + 1u);
    let r0 = rest[i0].xyz; let r1 = rest[i1].xyz; let c0 = X0[i0].xyz; let c1 = X0[i1].xyz; let im = ix(ld, k - 1u); let ip = ix(ld, min(k + 2u, 31u));
    let tr = normalize(mix(r1 - rest[im].xyz, rest[ip].xyz - r0, f)); let tc = normalize(mix(c1 - X0[im].xyz, X0[ip].xyz - c0, f));   // the leading hair's direction, turning evenly along it
    let d = mix(c0, c1, f) + qrot(tr, tc, rest[ix(s, j)].xyz - mix(r0, r1, f)) - x[j]; x[j] += u.lock.x * smoothstep(u.lock.y, 0.5 * u.lock.y, length(d)) * d;
  }
}
fn beside(s: u32, l: f32) {   // the whole hair laid in its place beside its lock's leading hair
  let ld = u32(rest[ix(s, 0u)].w); if (ld == s) { return; } let ll = len[ld];
  for (var j = 2u; j < P; j++) {
    let a = min(f32(j) * l / ll, 30.99); let k = max(u32(a), 1u); let f = a - f32(k); let i0 = ix(ld, k); let i1 = ix(ld, k + 1u); let t0 = normalize(rest[i1].xyz - rest[i0].xyz); let t1 = normalize(X0[i1].xyz - X0[i0].xyz);
    x[j] = mix(X0[i0].xyz, X0[i1].xyz, f) + qrot(t0, t1, rest[ix(s, j)].xyz - mix(rest[i0].xyz, rest[i1].xyz, f));
  }
}
fn hash(s: u32) -> f32 { var v = s * 747796405u + 2891336453u; v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u; return f32((v >> 22u) ^ v) / 4294967295.0; }
fn finger(s: u32, whole: bool) {
  let mu = u.a0.w * mix(1.0, 2.0 * hash(u32(rest[ix(s, 1u)].w)), u.lock.z);
  for (var k = 0u; k < 3u; k++) {   // whole: the deepest place is moved out and the rest of the hair answers, three times; else once along the hair, each segment for itself
    var J = 0u; var B: Hit; B.dep = 1e-5;
    for (var j = 1u; j < P - 1u; j++) {
      let q = hit(s, j, mu); if (whole) { if (q.dep > B.dep) { B = q; J = j; } continue; }
      if (q.dep <= 0.0) { continue; } if (j == 1u) { x[2] += q.cr; continue; }
      let w0 = (1.0 - q.sA) * wm(j); let w1 = q.sA * wm(j + 1u); let k = (1.0 - q.sA) * w0 + q.sA * w1; if (k <= 0.0) { continue; }
      x[j] += w0 / k * q.cr; x[j + 1u] += w1 / k * q.cr;
    }
    if (J == 0u) { return; } spreadMove(s, J, B.sA, B.cr);
  }
}
// the hand: a held hair must pass where the hand holds it, and is free to slide through
struct Near { j: u32, t: f32, d: vec3f, }
fn near(c: vec3f, ax: vec3f) -> Near {
  var o: Near; var best = 1e9; o.j = 1u;
  for (var j = 1u; j < P - 1u; j++) {
    let p = x[j] - c; let d = x[j + 1u] - x[j]; let p2 = p - ax * dot(p, ax); let d2 = d - ax * dot(d, ax); let t = clamp(-dot(p2, d2) / max(dot(d2, d2), 1e-12), 0.0, 1.0); let q = p2 + t * d2; let m = dot(q, q);
    if (m < best) { best = m; o.j = j; o.t = t; o.d = q; }
  }
  return o;
}
fn grab(s: u32, c: vec3f) {
  let g = H[s]; if (g.w <= 0.0) { return; }
  var at = c + g.xyz * u.hold.x; let d = normalize(x[1] - x[0]); at += d * max(0.0, 0.018 - dot(at - x[1], d));   // over the part that never moves the hand holds nothing: the hair stays held at the top of its free part and only goes sideways with it
  let free = sd(at); if (free < 0.004) { at += sdn(at) * (0.004 - free); }
  let n = near(at, vec3f(0.0)); if (n.j == P - 2u && n.t >= 1.0) { H[s].w = 0.0; return; }   // the tip has slid out
  let q = length(n.d); let e = length(g.xyz) / u.eye.w; let play = u.pf.w * (1.0 + 6.0 * e * e); if (q > play) { spreadMove(s, n.j, n.t, -n.d * (1.0 - play / q) * u.dir.w); }
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let s = id.x; if (s >= u.n) { return; } points(); let l = len[s]; let h = u.h; let gs = 1.0 / (u.org.w * vec3f(u.dim.xyz));
  if (u.settle > 0.0) {   // the last millimetre home: the hair is all but still, and eases to its rest
    // home.y: 0 every hair is there. 1: those that did not get there are marked and stay where they are while they are drawn in along themselves (S_FOLLOW); 2: they are at their place and come out again there
    let i1 = ix(s, 1u); if (u.home.y == 1.0) { var d = 0.0; for (var j = 2u; j < P; j++) { let i = ix(s, j); d = max(d, distance(X[i].xyz, rest[i].xyz)); } V[i1].w = select(0.0, 1.0, d > u.hold.w); }
    let late = u.home.y > 0.0 && V[i1].w > 0.5; let part = select(u.settle, select(0.0, 1.0, u.home.y > 1.5), late);
    for (var j = 2u; j < P; j++) { let i = ix(s, j); X[i] = vec4f(mix(X[i].xyz, rest[i].xyz, part), X[i].w); V[i] = vec4f(0.0); }
    return;
  }
  var xn: array<vec3f, 32>; var r: array<vec3f, 34>; var q: array<vec3f, 33>;
  for (var j = 0u; j < P; j++) { xn[j] = X[ix(s, j)].xyz; x[j] = xn[j]; r[j] = vec3f(0.0); nn[j] = vec3f(0.0); }
  let held = u.hand > 0u && HS.y > 0.5; let hc = u.eye.xyz + HS.w * u.dir.xyz;
  if (u.hand == 2u) {
    var w = 0.0; let n = near(hc, normalize(u.dir.xyz)); let p = mix(x[n.j], x[n.j + 1u], n.t) - hc; let z = dot(p, u.pf.xyz);
    if (held && length(n.d) < u.eye.w && n.j >= 3u && !(n.j == P - 2u && n.t >= 1.0) && z < u.hold.z) { w = 1.0; } H[s] = vec4f(p, w);
  }
  // Three points of the hair are compared with where they were (V[4..12].w): while all three stay within 4 mm of there (12 mm, some seconds after the last touch) it is lying still, for V[3].w seconds now, and
  // after half a second its steps grow short: a tip squeezed between two shapes would tremble for ever. Whatever really gives way leaves that place and is free again at once.
  var lain = V[ix(s, 3u)].w + h; var went = u.hand > 0u || u.finger != 0u || u.home.x > 0.0;
  for (var k = 0u; k < 3u; k++) { let b = 4u + 3u * k; if (distance(xn[11u + 10u * k], vec3f(V[ix(s, b)].w, V[ix(s, b + 1u)].w, V[ix(s, b + 2u)].w)) > bitcast<f32>(u.dim.w)) { went = true; } }
  if (went) { lain = 0.0; } let part = 1.0 - 0.99 * smoothstep(0.5, 1.2, lain);
  // 2.6 s on its way home and part of it still a long way off: the hair is wound round something (her neck, an arm). From where it leaves its place (and two points more) it is then drawn
  // back along itself, as a rope is pulled in: that undoes any winding.
  var back = P; if (u.home.y > 2.9) {
    for (var j = 2u; j < P; j++) { if (distance(xn[j], rest[ix(s, j)].xyz) > 0.04) { back = j + 2u; break; } }
    var off = 0.0; for (var j = back; j < P; j++) { off = max(off, textureSampleLevel(tW, smp, suv(xn[j]), 0.0).w); } if (off < 0.07) { back = P; }
  }
  // bending and tension against the rest shape, carried round with the strand
  q[0] = vec3f(0.0); q[31] = vec3f(0.0); q[32] = vec3f(0.0); var rp = rest[ix(s, 0u)].xyz;
  for (var k = 1u; k < P - 1u; k++) {
    let rk = rest[ix(s, k)].xyz; let t0 = normalize(rk - rp); rp = rk; let t1 = normalize(xn[k] - xn[k - 1u]); let c = pre[ix(s, k)];
    let rc = qrot(t0, t1, c.xyz); q[k] = c.w * (xn[k - 1u] - 2.0 * xn[k] + xn[k + 1u] - rc);
    let mo = cross(rc, q[k]); let tq = (cross(mo, t1) - dot(mo, t1) * cross(t0, t1) / max(1.0 + dot(t0, t1), 0.05)) / l; r[k] += tq; r[k - 1u] -= tq;   // the bend's own turn on the segment it is carried by: without it a curled hair could swing for ever
  }
  for (var j = 2u; j < P; j++) {
    var v = V[ix(s, j)].xyz; let gc = (xn[j] - u.org.xyz) * gs + 0.5 / vec3f(u.dim.xyz); let gv = textureSampleLevel(tV, smp, gc, 0.0);
    let gd = textureSampleLevel(tD, smp, gc, 0.0); v += gd.xyz; if (gv.w > 0.05) { v += u.hair.x * (gv.xyz / gv.w - v); }
    if (u.home.x > 0.0) {   // carried home: a gentle current, begun at the top of the hair and going down it, round whatever is in the way (tools/way.py) and at the end to the hair's own place
      let e = rest[ix(s, j)].xyz - xn[j]; let L = max(length(e), 1e-6); let m = textureSampleLevel(tW, smp, suv(xn[j]), 0.0); let near = max(1.0 - smoothstep(0.01, 0.035, m.w), 1.0 - smoothstep(0.02, 0.05, L));
      var to = m.xyz / max(length(m.xyz), 1e-3); var ups = 1.0 - near;
      // along the hair towards its root, and how taut it is there. The way never leads a point away from the hair before it: that would take its two halves round different sides of her neck
      let b = xn[max(j, 2u) - 2u] - xn[j]; let bl = max(length(b), 1e-6); let taut = smoothstep(0.75, 0.95, bl / max(distance(rest[ix(s, max(j, 2u) - 2u)].xyz, rest[ix(s, j)].xyz), 1e-4));
      to = mix(to, b / bl, (1.0 - smoothstep(-0.4, 0.1, dot(to, b / bl))) * taut); to /= max(length(to), 0.2);
      let w = mix(to, e / L, near); var go = min(u.home.w, L * u.home.z) * w / max(length(w), 0.2);
      if (j > back) { to = b / bl; go = 0.9 * u.home.w * taut * to; ups = taut; }   // drawn back along itself, a little slower than the part before it goes home, and only where it is taut
      v += smoothstep(0.0, 0.35, u.home.y - f32(j) / f32(P)) * (u.home.x * (go - v) + vec3f(0.0, 0.0, h * u.g * ups * smoothstep(0.0, 0.5, to.z)));   // where the way goes up it bears the hair's weight; everywhere else the hair stays as heavy as it is, and slides
    }
    vv[j] = v / (1.0 + h * (u.alpha + u.lock.w * length(v) / (1.0 + gd.w * gd.w * 40.0)));   // the air: a loose hair is all but carried by it, the inside of a lock hardly feels it
  }
  for (var j = 2u; j < P; j++) { let c = bs[ix(s, j)]; var y = select(l, 0.5 * l, j == P - 1u) * vv[j]; if (j >= 4u) { y -= c.y * vv[j - 2u]; } if (j >= 6u) { y -= c.z * vv[j - 4u]; } vv[j] = y * c.x; }
  for (var j = i32(P) - 1; j >= 2; j--) { var y = vv[j]; if (j + 2 < i32(P)) { y -= bs[ix(s, u32(j + 2))].y * vv[j + 2]; } if (j + 4 < i32(P)) { y -= bs[ix(s, u32(j + 4))].z * vv[j + 4]; } vv[j] = y * bs[ix(s, u32(j))].x; }
  for (var j = 2u; j < P; j++) {
    let m = select(l, 0.5 * l, j == P - 1u); let Ta = fac[ix(s, j - 1u)].w; var f = -(q[j - 1u] - 2.0 * q[j] + q[j + 1u]) - Ta / l * (xn[j] - xn[j - 1u]);
    if (j < P - 1u) { f += fac[ix(s, j)].w / l * (xn[j + 1u] - xn[j]); }
    r[j] += m * (vv[j] / h + vec3f(0.0, 0.0, -u.g)) + f;
  }
  for (var j = 3u; j < P; j++) { let c = fac[ix(s, j)]; r[j] -= c.y * r[j - 1u] + c.z * r[j - 2u] * select(0.0, 1.0, j >= 4u); }
  for (var j = i32(P) - 1; j >= 2; j--) {
    var d = r[j] * fac[ix(s, u32(j))].x; if (j + 1 < i32(P)) { d -= fac[ix(s, u32(j + 1))].y * r[j + 1]; } if (j + 2 < i32(P)) { d -= fac[ix(s, u32(j + 2))].z * r[j + 2]; }
    r[j] = d;
  }
  for (var j = 2u; j < P; j++) { x[j] = xn[j] + r[j]; }
  locks(s, l);
  // rounds 0, 1: the lengths, then the way swept. 2 to 4: the hand, or twice the finger. 5, 6: hand or finger, the still shapes. 7: the finger and the still shapes last. 8, 9: a hair put back to its lock.
  // Each helper is called from one place: a shader compiler copies it into every place that calls it, and with nine such places it took 4 s.
  let fing = !held && u.finger != 0u; var stuck = 0.0; var anew = false;
  for (var k = 0u; k < 10u; k++) {
    if (k == 8u) {
      var far = 0.0; for (var j = 1u; j < P - 1u; j++) { far = max(far, length(x[j + 1u] - x[j])); } if (far < 1.6 * l) { break; }
      // a hair the step could not settle keeps its place for this step, and the hand lets go of it; after half a second it goes back to its lock
      stuck = V[ix(s, 2u)].w + 1.0; anew = stuck * h > 0.5; for (var j = 2u; j < P; j++) { x[j] = xn[j]; } if (held) { H[s].w = 0.0; } if (!anew) { break; } beside(s, l);
    }
    if (k >= 2u && k < 5u && !held && !(fing && k < 4u)) { continue; }
    if (held && k >= 2u && k < 7u) { grab(s, hc); } else if (fing && k >= 2u && k < 8u) { finger(s, k < 4u); }
    if ((k >= 5u && k < 8u) || k == 9u) { statics(s); }
    if (k != 7u && k != 9u) { lengths(l, select(0.0, u.sd.w, k == 0u)); }
    if (k == 1u) { sweep(s); }
  }
  // A hair lying still whose support slides away is held by its short steps alone. Where a marked point touches nothing and would fall, step after step (V[13..15].w: how fast it would gain speed, over the last sixth of a second), the hair is free again.
  var go = vec3f(0.0);
  if (part < 1.0) {
    for (var k = 0u; k < 3u; k++) {
      let m = 11u + 10u * k; var clear = true; for (var j = m - 3u; j <= min(m + 3u, P - 1u); j++) { if (any(nn[j] != vec3f(0.0))) { clear = false; } }
      if (clear) { let a = (x[m] - xn[m]) / (h * h); go += a * min(1.0, 2.0 * u.g / max(length(a), 1e-6)); }
    }
    go = mix(vec3f(V[ix(s, 13u)].w, V[ix(s, 14u)].w, V[ix(s, 15u)].w), go, 1.0 - exp(-6.0 * h)); if (length(go) > 0.3 * u.g) { went = true; lain = 0.0; go = vec3f(0.0); }
  }
  for (var j = 2u; j < P; j++) {
    if (!anew) { x[j] = xn[j] + part * (x[j] - xn[j]); } let was = V[ix(s, j)].xyz; if (!anew && dot(x[j] - xn[j], was) < 0.0) { x[j] = xn[j] + 0.5 * (x[j] - xn[j]); }   // out in one step and back in the next is the solver's own, not the hair's
    var v = (x[j] - xn[j]) / h; let n = nn[j]; let vn = dot(v, n); if (vn > 0.0) { v -= vn * n; } let sp = length(v); if (sp > 8.0) { v *= 8.0 / sp; }
    let i = ix(s, j); X[i] = vec4f(x[j], X[i].w); V[i] = vec4f(select(v, vec3f(0.0), anew), select(V[i].w, select(stuck, 0.0, anew), j == 2u));
  }
  V[ix(s, 13u)].w = go.x; V[ix(s, 14u)].w = go.y; V[ix(s, 15u)].w = go.z;
  V[ix(s, 3u)].w = lain; if (went) { for (var k = 0u; k < 9u; k++) { V[ix(s, 4u + k)].w = xn[11u + 10u * (k / 3u)][k % 3u]; } }
}`;
// ---- how fast and how far from the rest the hair is, for the page
export const S_STAT = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> X: array<vec4f>;
@group(0) @binding(2) var<storage, read> V: array<vec4f>;
@group(0) @binding(3) var<storage, read> rest: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> ST: array<atomic<u32>, 8>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let s = id.x; if (s >= u.n) { return; } var v = 0.0; var d = 0.0; var bad = 0u; var nv = 0u; var nd = 0u;
  for (var j = 2u; j < P; j++) {
    let i = ix(s, j); let p = X[i].xyz; let q = length(V[i].xyz); let e = distance(p, rest[i].xyz); v = max(v, q); d = max(d, e); if (!(q < 100.0) || !(e < 100.0)) { bad = 1u; }
    if (q > u.hair.w) { nv++; } if (e > u.hold.w) { nd++; }
  }
  atomicMax(&ST[0], bitcast<u32>(v)); atomicMax(&ST[1], bitcast<u32>(d)); if (bad != 0u) { atomicAdd(&ST[2], 1u); } atomicAdd(&ST[3], nv); atomicAdd(&ST[4], nd); if (V[ix(s, 2u)].w > 0.5) { atomicAdd(&ST[5], 1u); }
}`;
// ---- every drawn point follows the leader beside it: the leader's move along a smooth curve, and its own place beside it turned with the leader
export const S_FOLLOW = /* wgsl */ `
struct W { n: u32, back: f32, s0: f32, reel: f32, L0: vec4f, L1: vec4f, L2: vec4f, org: vec4f, }
@group(0) @binding(0) var<uniform> w: W;
@group(0) @binding(1) var<storage, read> X: array<vec4f>;
@group(0) @binding(2) var<storage, read> V: array<vec4f>;
@group(0) @binding(3) var<storage, read> rest: array<vec4f>;
@group(0) @binding(4) var<storage, read> fol: array<vec2f>;   // a drawn hair's leader, and the leader's points a millimetre
@group(0) @binding(5) var<storage, read> pfib: array<u32>;
@group(0) @binding(6) var<storage, read> arc: array<f32>;
@group(0) @binding(7) var<storage, read> prest: array<f32>;
@group(0) @binding(8) var<storage, read_write> E: array<f32>;
fn ix(s: u32, j: u32) -> u32 { return (s >> 6u) * 2048u + j * 64u + (s & 63u); }
@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x; if (b >= w.n) { return; } let s = arc[b] - w.s0; var e = vec3f(0.0);
  if (s > 0.0) {
    let fl = fol[pfib[b]]; let sd = u32(fl.x); let a = min(s * fl.y, 31.0); let k = min(u32(a), 30u); let f = a - f32(k);
    let i0 = ix(sd, max(k, 1u) - 1u); let i1 = ix(sd, k); let i2 = ix(sd, k + 1u); let i3 = ix(sd, min(k + 2u, 31u));
    let r0 = rest[i0].xyz; let r1 = rest[i1].xyz; let r2 = rest[i2].xyz; var r3 = rest[i3].xyz;
    let d0 = X[i0].xyz - V[i0].xyz * w.back - r0; let d1 = X[i1].xyz - V[i1].xyz * w.back - r1; let d2 = X[i2].xyz - V[i2].xyz * w.back - r2; var d3 = X[i3].xyz - V[i3].xyz * w.back - r3;
    let late = w.reel < 1.0 && V[ix(sd, 1u)].w > 0.5; var on = late;
    if (any(d0 != vec3f(0.0)) || any(d1 != vec3f(0.0)) || any(d2 != vec3f(0.0)) || any(d3 != vec3f(0.0))) {
      if (k == 30u) { r3 = 2.0 * r2 - r1; d3 = 2.0 * d2 - d1; }
      let f2 = f * f; let f3 = f2 * f; let c = vec4f(-0.5 * f3 + f2 - 0.5 * f, 1.5 * f3 - 2.5 * f2 + 1.0, -1.5 * f3 + 2.0 * f2 + 0.5 * f, 0.5 * f3 - 0.5 * f2);
      let g = vec4f(-1.5 * f2 + 2.0 * f - 0.5, 4.5 * f2 - 5.0 * f, -4.5 * f2 + 4.0 * f + 0.5, 1.5 * f2 - f);
      let d = d0 * c.x + d1 * c.y + d2 * c.z + d3 * c.w; let tr = r0 * g.x + r1 * g.y + r2 * g.z + r3 * g.w; let tx = tr + d0 * g.x + d1 * g.y + d2 * g.z + d3 * g.w;
      let t0 = normalize(tr); let t1 = tx / max(length(tx), 1e-6); let q = vec3f(prest[3u * b], prest[3u * b + 1u], prest[3u * b + 2u]) - w.org.xyz - (r0 * c.x + r1 * c.y + r2 * c.z + r3 * c.w);
      let kx = cross(t0, t1); let dn = 1.0 + dot(t0, t1); e = d; if (dn > 1e-4) { let z = cross(kx, q); e += z + cross(kx, z) / dn; } on = true;
    }
    if (late) {   // a hair that did not get home: drawn in along itself to where the still part ends, or coming out again
      let c = a * w.reel; let m = min(u32(c), 30u); let h = c - f32(m); let q = vec3f(prest[3u * b], prest[3u * b + 1u], prest[3u * b + 2u]) - w.org.xyz;
      e = mix(e, mix(X[ix(sd, m)].xyz, X[ix(sd, m + 1u)].xyz, h) + (q - mix(rest[i1].xyz, rest[i2].xyz, f)) * w.reel - q, min(5.0 * (1.0 - w.reel), 1.0));
    }
    if (on) { e = vec3f(dot(w.L0.xyz, e), dot(w.L1.xyz, e), dot(w.L2.xyz, e)); }
  }
  E[3u * b] = e.x; E[3u * b + 1u] = e.y; E[3u * b + 2u] = e.z;
}`;
// ---- once, at the start: the light kept with a hair that the still picture hides was guessed from the chair's rim, several times too bright
// for a hair in the open; a hidden point gets the hair's own answer to the light (visible points are not touched, so the picture at rest stays)
export const S_TIPS = /* wgsl */ `
struct T { n: u32, arc0: f32, more: f32, p0: f32, eye: vec4f, so: vec4f, sd: vec4f, k: array<vec4f, 5>, }
@group(0) @binding(0) var<uniform> t: T;
@group(0) @binding(1) var<storage, read> prest: array<f32>;   // tail frame
@group(0) @binding(2) var<storage, read> arc: array<f32>;
@group(0) @binding(3) var<storage, read> mrest: array<u32>;
@group(0) @binding(4) var<storage, read_write> car: array<f32>;
@group(0) @binding(5) var sdf: texture_3d<f32>;
@group(0) @binding(6) var smp: sampler;
@group(0) @binding(7) var<storage, read_write> cnt: array<atomic<u32>, 4>;
@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x; if (b >= t.n || arc[b] < t.arc0) { return; }
  let p = vec3f(prest[3u * b], prest[3u * b + 1u], prest[3u * b + 2u]); let d = normalize(t.eye.xyz - p); var hid = false;
  for (var k = 1u; k < 160u; k++) { let c = (p + 0.004 * f32(k) * d - t.so.xyz) / (t.so.w * t.sd.xyz); if (any(c < vec3f(0.0)) || any(c > vec3f(1.0))) { break; } if (textureSampleLevel(sdf, smp, c, 0.0).x < -0.006) { hid = true; break; } }
  if (!hid) { atomicAdd(&cnt[0], 1u); return; } atomicAdd(&cnt[1], 1u); var cut = false;
  for (var i = 0u; i < 15u; i++) { let w = unpack2x16float(mrest[8u * b + i / 2u]); let m = select(w.x, w.y, (i & 1u) == 1u); let hi = m * t.k[i / 3u][i % 3u] * t.more; if (car[15u * b + i] > hi) { car[15u * b + i] = hi; cut = true; } }
  if (cut) { atomicAdd(&cnt[2], 1u); }
}`;
// ---- what is drawn: every drawn point, and the middle of every segment, is brought out of the still shapes along their surface (room metres).
// The engine's fine field (1.25 mm nodes; the chair, her body and clothes) says how deep; the grid says so where that field has no nodes.
const LAND = /* wgsl */ `
struct FU { lo: vec4f, n: vec4u, nb: vec4u, h: f32, m: f32, r0: f32, r1: f32, r2: vec4f, r3: vec4f, }
struct LU { n: u32, lev: f32, marg: f32, far: f32, A0: vec4f, A1: vec4f, A2: vec4f, }   // A: a room place in the grid's texture coordinates; A0..A2.w the shift
@group(0) @binding(0) var<uniform> fu: FU;
@group(0) @binding(1) var<storage, read> ftable: array<u32>;
@group(0) @binding(2) var<storage, read> fnodes: array<vec2u>;
@group(0) @binding(3) var<uniform> c: LU;
@group(0) @binding(4) var sdf: texture_3d<f32>;
@group(0) @binding(5) var smp: sampler;
@group(0) @binding(6) var<storage, read> rest: array<f32>;
@group(0) @binding(7) var<storage, read> pfib: array<u32>;
struct SG { ok: bool, s: f32, g: vec3f, }
fn grid(p: vec3f) -> f32 { return 1.11600005 * textureSampleLevel(sdf, smp, vec3f(dot(c.A0.xyz, p) + c.A0.w, dot(c.A1.xyz, p) + c.A1.w, dot(c.A2.xyz, p) + c.A2.w), 0.0).x; }
fn nd(q: vec3u) -> vec2f { let s = ftable[((q.x >> 2u) * fu.nb.y + (q.y >> 2u)) * fu.nb.z + (q.z >> 2u)] & 0x7fffffffu; let w = fnodes[s * 64u + ((q.x & 3u) * 4u + (q.y & 3u)) * 4u + (q.z & 3u)]; return vec2f(unpack2x16float(w.x).x, unpack2x16float(w.y).x); }
fn fine(p: vec3f) -> SG {
  var o: SG; o.ok = false; let g = (p - fu.lo.xyz) / fu.h; if (any(g < vec3f(0.0)) || any(g >= vec3f(fu.n.xyz) - 1.0)) { return o; }
  let q = vec3u(g); let f = g - vec3f(q); if ((ftable[((q.x >> 2u) * fu.nb.y + (q.y >> 2u)) * fu.nb.z + (q.z >> 2u)] & 0x80000000u) == 0u) { return o; }
  let a = nd(q); let b = nd(q + vec3u(0u, 0u, 1u)); let d = nd(q + vec3u(0u, 1u, 0u)); let e = nd(q + vec3u(0u, 1u, 1u)); let i = nd(q + vec3u(1u, 0u, 0u)); let j = nd(q + vec3u(1u, 0u, 1u)); let k = nd(q + vec3u(1u, 1u, 0u)); let l = nd(q + vec3u(1u, 1u, 1u));
  let x00 = mix(a, i, f.x); let x01 = mix(b, j, f.x); let x10 = mix(d, k, f.x); let x11 = mix(e, l, f.x); let y0 = mix(x00, x10, f.y); let y1 = mix(x01, x11, f.y); let s = mix(y0, y1, f.z);
  let gx = mix(mix(i - a, k - d, f.y), mix(j - b, l - e, f.y), f.z); let gy = mix(x10 - x00, x11 - x01, f.z); let gz = y1 - y0; let w = select(0u, 1u, s.y < s.x);
  o.ok = grid(p) > s[w] - 0.0015; o.s = s[w]; o.g = vec3f(gx[w], gy[w], gz[w]) / fu.h; return o;   // where the grid holds more (her finer head hair, which the field does not know), the grid says so
}
`;
export const S_LEVEL = LAND + /* wgsl */ `
@group(0) @binding(8) var<storage, read_write> lv: array<u32>;   // how free a point, and the middle of its segment to the next, are at rest
fn at(p: vec3f) -> f32 { let f = fine(p); return min(select(grid(p), f.s, f.ok), c.lev) - 2e-5; }
fn R(b: u32) -> vec3f { return vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); }
@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) id: vec3u) {
  let b = id.x; if (b >= c.n) { return; } let r = R(b); let more = b + 1u < c.n && pfib[min(b + 1u, c.n - 1u)] == pfib[b]; lv[b] = pack2x16float(vec2f(at(r), select(0.0, at(0.5 * (r + R(min(b + 1u, c.n - 1u)))), more)));
}`;
export const S_LAND = LAND + /* wgsl */ `
@group(0) @binding(8) var<storage, read> lv: array<u32>;
@group(0) @binding(9) var<storage, read> E: array<f32>;
@group(0) @binding(10) var<storage, read_write> O: array<f32>;
fn push(p0: vec3f, rl: f32, mv: f32) -> vec3f {
  let lev = mix(rl, c.lev, smoothstep(0.0, c.far, mv)); if (grid(p0) > lev + c.marg) { return vec3f(0.0); }
  var p = p0;
  for (var k = 0u; k < 6u; k++) {
    let f = fine(p); var s = f.s; var g = f.g;
    if (!f.ok) { s = grid(p); if (s >= lev) { break; } let e = 0.003; g = vec3f(grid(p + vec3f(e, 0.0, 0.0)) - grid(p - vec3f(e, 0.0, 0.0)), grid(p + vec3f(0.0, e, 0.0)) - grid(p - vec3f(0.0, e, 0.0)), grid(p + vec3f(0.0, 0.0, e)) - grid(p - vec3f(0.0, 0.0, e))); }
    if (s >= lev - 1e-5) { break; } let L = length(g); if (L < 1e-5) { break; } p += g / L * (lev - s + 3e-5);
  }
  return p - p0;
}
fn more(d: vec3f, m: vec3f) -> vec3f { let l = length(m); if (l == 0.0) { return d; } let n = m / l; let t = dot(d, n); return select(d, d + (l - t) * n, t < l); }
@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) id: vec3u) {
  let b = id.x; if (b >= c.n) { return; } let e = vec3f(E[3u * b], E[3u * b + 1u], E[3u * b + 2u]);
  if (all(e == vec3f(0.0))) { O[3u * b] = 0.0; O[3u * b + 1u] = 0.0; O[3u * b + 2u] = 0.0; return; }
  let p = vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]) + e; let me = length(e); let L = unpack2x16float(lv[b]); let fb = pfib[b]; var d = vec3f(0.0);
  for (var k = 0u; k < 4u; k++) {   // the point, the middles of the segments behind and ahead, and the point again: it has the last word, a neighbour's middle may have put it into something else
    var q = p; var lim = L.x; var mv = me;
    if (k == 1u || k == 2u) {
      if (k == 1u && b == 0u) { continue; } let o = select(b + 1u, b - 1u, k == 1u); if (o >= c.n || pfib[o] != fb) { continue; }
      let i = 3u * o; let eo = vec3f(E[i], E[i + 1u], E[i + 2u]); q = 0.5 * (p + vec3f(rest[i], rest[i + 1u], rest[i + 2u]) + eo); lim = L.y; if (k == 1u) { lim = unpack2x16float(lv[o]).y; } mv = max(me, length(eo));
    } else if (k == 3u) { if (all(d == vec3f(0.0))) { break; } q = p + d; }
    let t = push(q, lim, mv); if (k == 1u || k == 2u) { d = more(d, t); } else { d += t; }
  }
  let o = e + d; O[3u * b] = o.x; O[3u * b + 1u] = o.y; O[3u * b + 2u] = o.z;
}`;
