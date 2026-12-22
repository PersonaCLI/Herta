import {stageBuffer} from "/live/vd_stage/scene_codec.mjs";
// VD2 (unit VD, part 3, 2026-12-13, the orchestrator's own): A COPY of wa_weights/cloth_perf.mjs (sha256 3daea7827d00c09b0f44f810af5568940ee3e6f8b33a5fd7d6083a45290565f2),
// VD2 made by workflow/l7b3_vd2_make_cloth.py. Changed (every changed or added line carries VD2): the fifteen compute pipelines are asked
// VD2 for and awaited together, where the accepted module awaits each before asking for the next; two time marks. No WGSL, label, entry
// VD2 point, buffer or bind group changed. Chosen by --param clothmod=vd_stage/vd_cloth_async.mjs (vd_hair.mjs).
export const VD_CLOTH_ASYNC = "vd-cloth-async-1";   // VD2
// JOB L4a, unit WA: AN UNCHANGED COPY of qb_levels/cloth_qb.mjs (wa_weights/copies.json) but for this line.
// QB COPY of re_cloth/cloth_gpu.mjs (qb_levels/copies.json). QB step 4 (exact): the splat keeps dprev itself. Each lane reads its own
// point's previous displacement (as bits) and then writes the point's displacement now into dprev (bits copied, no arithmetic), so the
// 27.9 MB copyBufferToBuffer(disp -> dprev) after ra_splat is gone. Every lane touches only its own three words; the values read and the
// values left in dprev are the same bytes as before. Marked QB.
// RE COPY of rd_cloth/cloth_gpu.mjs (sha256 09dd06f4..., re_cloth/copies.json). Changed for RE: see the RE block below this header.
// JOB L3d, unit RA (repair): THE RIBBONS AS CLOTH ON THE GPU. Own code, from general knowledge of position-based dynamics
// (XPBD distance constraints, Gauss-Seidel by colours). No library.
//
// THE STRIP (ra_cloth/prep/cloth.json, tools/ra_gpu_prep.py, tools/ra_rig2.py): two ribbons x 24 rows x 3 columns of nodes
// (row R = 0 a ghost row above the pin row, R = 1 the pin row: both fixed). Positions are LOCAL (room - ORIGIN).
// ONE SUBSTEP (dt = 1/120 s; a 60 Hz frame is 2 substeps, a 30 Hz frame 4), one workgroup of 256 threads:
//   predict   v <- v (1 - damp dt); v += a dt; p = x + v dt, a = inv_m (sum_j mu_j n_j(x) - sum_j mu_j n_j(x_rest)):
//             GRAVITY AS THE RIBBON CARRIES IT. mu_j = the hanging chain's tension of each along edge (g times the mass
//             below it, tools/ra_prestress.py); each tension keeps its size and turns with its edge (a constant-tension
//             string, conservative), the rest's own value subtracted: gravity and what holds the accepted drape cancel
//             exactly at rest (same code on identical inputs: a = 0 bit for bit), and a ribbon swung by theta is pulled
//             back by about m g theta, as a hanging ribbon is.
//             THE HAIR (own grid, 3 mm cells, every frame after the rule: per cell the count of drawn points and the sum
//             of their moves over the frame, integers, so the sums do not depend on the order of the writes): the
//             node's EXCESS e = rho(x) - rho_rest(x_rest) (density now at the node's place minus what its own rest place
//             had at rest: zero at rest by construction). Where e > E0 the hair has come in: the node's velocity is
//             drawn toward the hair's (beta = clamp((e - E0) / E1) x DRAG, so hair that moves into a ribbon carries it),
//             and the predicted place is pushed down the density's gradient by (e - E0) / |grad rho| (at most PUSH per
//             substep). Hair that leaves lowers e below E0: no force, the ribbon hangs and falls back.
//   project   ITERS rounds: the 12 colours of distance constraints (rest lengths from the rest nodes, same code: C = 0
//             at rest), compliance by type; then THE SOLIDS per node (field of her and the chair, the rule's sparse
//             field; W is not a solid here): the node keeps s = min(chair, B) >= level = min(s at rest, env + 2 mm)
//             (env = the ribbon's half thickness around it), pushed along the field's gradient; then the CHARMS: 24
//             proxy points per side, rigid with the end frame, keep s >= min(s at rest, 2 mm), and are pushed out of hair
//             that has come in (the node's rule, its push spread over the rounds); the deepest's push moves the end row.
//   velocity  v = (x - x_start) / dt.
// THE BINDING (cs_bind): every soft vertex x = x_rest + (G(S_now) - G(S_rest)) (mode 1: P(u, v) + h n(u, v)) or
//   x_rest + (E(S_now) - E(S_rest)) (mode 2, the end frame: charms, caps). awake = 0 writes x_rest (THE FLAG: asleep,
//   the displacement is exactly zero, not by arithmetic).
// MEASURES: crossings C (a drawn fibre segment through a soft triangle, Moller-Trumbore in float32, each hit counted in
//   the cell that holds its hit point), buried vertices (>= 3 drawn points within 3 mm on each side of the surface along
//   its normal), the solids' field at every soft vertex, edge midpoint and triangle centre (candidates for the exact
//   test on the CPU).
// ---- RE (Job L3f2, unit RE): RD's cloth with two additions; with tOn = 0 and cDrag = 0 neither runs (RD's arithmetic) ----
// RE-1 THE BOW AS A SOLID FOR THE JUNCTION (TAIL_RIBBON2_PLAN RC step 4; prep/tprobe.bin, tools/re_tprobe.py): every moving strip
//   vertex resting within 4 mm of T, and the strip's edge midpoints and triangle centres resting within 2 mm of it (at most 512
//   in all; each record carries its own k, u, v, h and rest place), is a PROBE with its nearest point q of T at rest and the
//   unit direction n from q to it; the
//   probe's position now is the binding's own (x_rest + G1(S_now) - G1(S_rest), the same G1 as cs_bind, on the workgroup's nodes;
//   G1(S_rest) is kept from cs_init) and it must keep (p - q) . n >= min(d_rest, tCap). A probe short of that by more than 1 um
//   asks each FREE node of its bilinear cell for w_i * deficit / sum(w_free^2) along n (each ask at most tMax); a node moves by
//   the mean of its probes' asks (Jacobi: every probe is evaluated before any node moves; a fixed order: deterministic). Run in
//   every solver round after the solids and the charms, and in the strip's stretch rounds (every tEvery-th and the last), so the
//   last thing a substep does to the junction is to keep it off the bow.
// RE-2 THE HAIR CARRIES THE CHARM STRING (RC step 3 at the charms): at the start of every substep each charm proxy reads the hair
//   grid where it is now (excess e over its rest density, the hair's mean move per cell / frame time); the end row of each side
//   takes the velocity of the hair at its proxy of largest excess: v += clamp((e - E0) / E1, 0, 1) cDrag (u_hair - v), so hair
//   that swells over the charm string moves it at the hair's own speed instead of through it.
// RE-3 THE JUNCTION CAP (RC step 4, the bow; prep/jcap.f32, tools/re_jcap.py): the bow never moves, so in the binding a mode-1
//   vertex near it moves by its G1 displacement shortened to at most its cap (0.9 x its smallest rest distance over the pairs the
//   exact count tests, made Lipschitz along the mesh; -1 = no cap, 0 = held at rest). Every point of a soft edge or triangle then
//   moves less than its rest distance to the T part it is tested against, so a pair apart at rest cannot meet. jOn = 0: RD's binding.
// RE-4 (repair round) THE CHARM STRING'S SPEED LIMITS: on the 780M at 30 Hz, flick 270/1.5, the end row was thrown 21.5 mm in one
//   frame (the charm pushes of one substep summed to 81.7 mm, RE-2 changed the end row's velocity by 1.68 m/s) and the strip near
//   the knot broke RE4. Two deterministic limits: in one substep the end row's summed charm push is at most pCap (the push of the
//   round that would pass it is shortened to what is left), and RE-2's velocity change is at most vCap. On the RTX at 60 Hz, all 24
//   flicks, the largest values were 21.96 mm and 0.667 m/s (runs/r2d_h60, the counters st[11], st[12]): both limits are above them,
//   so neither acts there (counted: st[13], st[14]). pCap = 0 or vCap = 0: that limit is off. st[9..12] are diagnostics only.
//   ADOPTED: vCap 0.7 only. pCap (0.024 tried, look/r2a) never acted on the RTX or at 30 Hz, and on the 780M at 60 Hz it kept the
//   charm string inside a hair swell (674 crossings in one frame of 270/1): it is off (0), its code stays.
export const CLOTH_VERSION = "re-cloth-2";

import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const P = VF.live + "/re_cloth/prep";   // RD COPY of ra_cloth/cloth_gpu.mjs (sha256 49b5be4a..., rd_cloth/copies.json): ONLY this path changed (RD's prep, made from RD's rig at the new rest)

export const DEFAULTS = {
  iters: 32, damp: 4.0,                 // 1/s
  aBendAlong: 1e-4, aBendAcross: 1e-5, aTwist: 1e-4, aStretch: 0.0,   // XPBD compliance (m/N, node masses 1)
  E0: 0.5, E1: 4.0, push: 0.006, drag: 1.0,   // RE: E0 1.0 -> 0.5 (rule.json)
  gz: -9.81, tens: 1.0, shape: 0.3, charmHair: 8.0, pinFade: 1.0, stretchIters: 96, aShear: 1e-6, charmLever: 0.5,   // RE: charmHair 1.0 -> 8.0 (rule.json)
  tOn: 0, tCap: 0.001, tMax: 0.001, tEvery: 4, tFinal: 0, cDrag: 1.0, jOn: 1, pCap: 0, vCap: 0.7,   // RE: cDrag 0 -> 1 (RE-2), jOn 0 -> 1 (RE-3), pCap / vCap new (RE-4, repair); RE-1 (the T probes, tOn) stays off: tried, not adopted (rule.json)
};

const STRUCT = /* wgsl */ `
struct CU {
  origin: vec4f, glo: vec4f, gn: vec4u, tn: vec4u, g: vec4f, p0: vec4f, p1: vec4f, p2: vec4f, p3: vec4u, p4: vec4u, p5: vec4u,
  coff: array<vec4u, 4>,
  p6: vec4f, p7: vec4u, p8: vec4u,   // RE: (tOn, tCap, tMax, cDrag), (oProbe, nProbe, oList, oN0) in bindv, (tEvery, oPR in dref, tFinal, jOn)
  p9: vec4f,   // RE repair, RE-4: (pCap m per substep, vCap m/s, 0, 0)
}
const NN = 144u; const NPR = 72u; const NROW = 24u; const NR = 22u;
fn coffAt(i: u32) -> u32 { return cu.coff[i / 4u][i % 4u]; }
fn nid(k: u32, R: u32, c: u32) -> u32 { return k * NPR + R * 3u + c; }
`;

function fieldWGSL(rule) {
  return rule.WGSL_FIELD.replace(/@group\(0\)/g, "@group(1)") + /* wgsl */ `
fn sBC(v: vec4f) -> f32 { return min(v.x, v.z); }
fn sAt(pl: vec3f) -> f32 { return sBC(fieldAt(cu.origin.xyz + pl)); }
fn sGrad(pl: vec3f) -> vec3f {
  let e = 0.001;
  return vec3f(sAt(pl + vec3f(e, 0.0, 0.0)) - sAt(pl - vec3f(e, 0.0, 0.0)), sAt(pl + vec3f(0.0, e, 0.0)) - sAt(pl - vec3f(0.0, e, 0.0)), sAt(pl + vec3f(0.0, 0.0, e)) - sAt(pl - vec3f(0.0, 0.0, e)));
}`;
}

const WGSL_SPLAT = STRUCT + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read_write> dprev: array<u32>;   // QB: read_write, as bits
@group(0) @binding(4) var<storage, read_write> grid: array<atomic<i32>>;
@group(0) @binding(5) var<storage, read> dispU: array<u32>;   // QB: disp again, as bits (the copy into dprev)
fn cellOf(pl: vec3f) -> i32 {
  let g = floor((pl - cu.glo.xyz) / cu.glo.w);
  if (any(g < vec3f(0.0)) || g.x >= f32(cu.gn.x) || g.y >= f32(cu.gn.y) || g.z >= f32(cu.gn.z)) { return -1; }
  let c = vec3u(g);
  return i32((c.x * cu.gn.y + c.y) * cu.gn.z + c.z);
}
@compute @workgroup_size(256) fn cs_splat(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x + gid.y * 65535u * 256u;
  if (b >= cu.p3.x) { return; }
  // QB: the previous displacement first, then dprev <- disp (what the copy after this pass did), for every point
  let o0 = bitcast<f32>(dprev[3u * b]); let o1 = bitcast<f32>(dprev[3u * b + 1u]); let o2 = bitcast<f32>(dprev[3u * b + 2u]);
  dprev[3u * b] = dispU[3u * b]; dprev[3u * b + 1u] = dispU[3u * b + 1u]; dprev[3u * b + 2u] = dispU[3u * b + 2u];
  let p = vec3f(rest[3u * b] + disp[3u * b], rest[3u * b + 1u] + disp[3u * b + 1u], rest[3u * b + 2u] + disp[3u * b + 2u]);
  let pl = p - cu.origin.xyz;
  let c = cellOf(pl);
  if (c < 0) { return; }
  let q = vec3f(rest[3u * b] + o0, rest[3u * b + 1u] + o1, rest[3u * b + 2u] + o2);
  let mv = (p - q) * 1e6;
  let ci = u32(c) * 4u;
  atomicAdd(&grid[ci], 1);
  let delta = vec3i(round(mv));
  if (delta.x != 0) { atomicAdd(&grid[ci + 1u], delta.x); }
  if (delta.y != 0) { atomicAdd(&grid[ci + 2u], delta.y); }
  if (delta.z != 0) { atomicAdd(&grid[ci + 3u], delta.z); }
}`;
// QB: the original splat (re_cloth/cloth_gpu.mjs, unchanged), kept as a switch (api.setQbFold(false)) so that the copy's saving is timed in one session
const WGSL_SPLAT0 = STRUCT + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> dprev: array<f32>;
@group(0) @binding(4) var<storage, read_write> grid: array<atomic<i32>>;
fn cellOf(pl: vec3f) -> i32 {
  let g = floor((pl - cu.glo.xyz) / cu.glo.w);
  if (any(g < vec3f(0.0)) || g.x >= f32(cu.gn.x) || g.y >= f32(cu.gn.y) || g.z >= f32(cu.gn.z)) { return -1; }
  let c = vec3u(g);
  return i32((c.x * cu.gn.y + c.y) * cu.gn.z + c.z);
}
@compute @workgroup_size(256) fn cs_splat(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x + gid.y * 65535u * 256u;
  if (b >= cu.p3.x) { return; }
  let p = vec3f(rest[3u * b] + disp[3u * b], rest[3u * b + 1u] + disp[3u * b + 1u], rest[3u * b + 2u] + disp[3u * b + 2u]);
  let pl = p - cu.origin.xyz;
  let c = cellOf(pl);
  if (c < 0) { return; }
  let q = vec3f(rest[3u * b] + dprev[3u * b], rest[3u * b + 1u] + dprev[3u * b + 1u], rest[3u * b + 2u] + dprev[3u * b + 2u]);
  let mv = (p - q) * 1e6;
  let ci = u32(c) * 4u;
  atomicAdd(&grid[ci], 1);
  let delta = vec3i(round(mv));
  if (delta.x != 0) { atomicAdd(&grid[ci + 1u], delta.x); }
  if (delta.y != 0) { atomicAdd(&grid[ci + 2u], delta.y); }
  if (delta.z != 0) { atomicAdd(&grid[ci + 3u], delta.z); }
}`;

// helpers shared by the step and the binding: frames, node normals, the end frame
const WGSL_GEOM = /* wgsl */ `
fn frameOf(T: vec3f, A: vec3f) -> mat3x3f {
  let e1 = normalize(T);
  let e2 = normalize(A - dot(A, e1) * e1);
  return mat3x3f(e1, e2, cross(e1, e2));
}
`;

// Schedule stretch-only edges at the earliest level after both endpoints.
 // Different edges at the same level have no shared node. Verify the ordered
 // incidence list at every node before letting this schedule reach the GPU.
export function scheduleStretch(table, NN) {
  const input=table.cons, offsets=table.coff;
  const bins=[], next=new Uint32Array(NN);
  const original=Array.from({length:NN},()=>[]), planned=Array.from({length:NN},()=>[]);
  for(let col=0;col+1<offsets.length;col++){
    const conflict=new Set();
    for(let j=offsets[col];j<offsets[col+1];j++){
      const a=input[j*4], b=input[j*4+1];
      if(input[j*4+2]>1)continue;
      if(a>=NN || b>=NN || a===b || conflict.has(a) || conflict.has(b)) throw Error("invalid ribbon endpoints");
      conflict.add(a); conflict.add(b);
      original[a].push(j); original[b].push(j);
      const phase=Math.max(next[a],next[b]);
      (bins[phase]??=[]).push(j);
      next[a]=next[b]=phase+1;
    }
  }
  const data=new Uint32Array(input.length+4*bins.reduce((n,x)=>n+x.length,0));
  data.set(input);
  let base=input.length/4;
  const groups=[];
  for(const list of bins){
    const used=new Set();
    if(list.length>160)throw Error("stretch workgroup overflow");
    groups.push({base,count:list.length});
    for(const j of list){
      const a=input[j*4],b=input[j*4+1];
      if(used.has(a)||used.has(b))throw Error("ribbon schedule conflict");
      used.add(a);used.add(b);
      planned[a].push(j);planned[b].push(j);
      data.set(input.subarray(j*4,j*4+4),4*base++);
    }
  }
  for(let i=0;i<NN;i++)if(original[i].join()!==planned[i].join())throw Error("ribbon order changed");
  return {data,groups};
}

function stretchKernel({groups}) {
  const head=[], body=[];
  for (let i=0;i<groups.length;i++) {
    const {base,count}=groups[i];
    head.push("    let edge"+i+" = cons["+base+"u + min(li, "+(count-1)+"u)].xy;");
    head.push("    let weight"+i+" = vec2f(invm[edge"+i+".x], invm[edge"+i+".y]);");
    head.push("    let rest"+i+" = length(RS[edge"+i+".x]-RS[edge"+i+".y]);");
    body.push("      if (li < "+count+"u) {",
      "        let a = edge"+i+".x; let b = edge"+i+".y;",
      "        let d = X[a] - X[b]; let L = length(d); let C = L - rest"+i+";",
      "        let wa = weight"+i+".x; let wb = weight"+i+".y;",
      "        if (L > 1e-9 && wa + wb > 0.0) { let nrm = d / L; let dl = -C / (wa + wb); X[a] = X[a] + (wa * dl) * nrm; X[b] = X[b] - (wb * dl) * nrm; }",
      "      }", "      workgroupBarrier();");
  }
  return head.concat(["    for (var it = 0u; it < u32(cu.g.z); it++) {"],body).join("\n");
}

function stepWGSL(rule, plan) {
  return STRUCT + fieldWGSL(rule) + WGSL_GEOM + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> nrest: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> nx: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> nv: array<vec4f>;
@group(0) @binding(4) var<storage, read> invm: array<f32>;
@group(0) @binding(5) var<storage, read> cons: array<vec4u>;
@group(0) @binding(6) var<storage, read> env: array<f32>;
@group(0) @binding(7) var<storage, read_write> dref: array<f32>;      // NN node levels' s at rest, then nProx proxies' s at rest, then NN rho_rest
@group(0) @binding(8) var<storage, read> grid: array<i32>;
@group(0) @binding(9) var<storage, read> bindv: array<f32>;
@group(0) @binding(10) var<storage, read> prox: array<u32>;
@group(0) @binding(11) var<storage, read_write> st: array<atomic<u32>, 16>;
@group(0) @binding(12) var<storage, read> incb: array<u32>;     // NN + 1 offsets, then (other node, mu bits) pairs
fn tens(i: u32, useRest: bool) -> vec3f {
  var s = vec3f(0.0);
  for (var q = incb[i]; q < incb[i + 1u]; q++) {
    let o = incb[NN + 1u + 2u * q]; let mu = bitcast<f32>(incb[NN + 2u + 2u * q]);
    var d: vec3f;
    if (useRest) { d = RS[o] - RS[i]; } else { d = X[o] - X[i]; }
    s += mu * normalize(d);
  }
  return s;
}
var<workgroup> X: array<vec3f, 144>;
var<workgroup> XS: array<vec3f, 144>;
var<workgroup> XF: array<vec3f, 144>;
var<workgroup> RS: array<vec3f, 144>;
var<workgroup> LAM: array<f32, 768>;
var<workgroup> PD: array<vec4f, 128>;   // RE: 48 -> 128 (more charm proxies)
var<workgroup> PL: array<f32, 128>;
var<workgroup> CPS: array<f32, 2>;   // RE repair (diagnostic): the end row's summed charm push in this substep, per side
fn okey(f: f32) -> u32 { let u = bitcast<u32>(f); return select(u | 0x80000000u, ~u, (u & 0x80000000u) != 0u); }
fn gcell(i: i32, j: i32, k: i32) -> vec4f {
  if (i < 0 || j < 0 || k < 0 || i >= i32(cu.gn.x) || j >= i32(cu.gn.y) || k >= i32(cu.gn.z)) { return vec4f(0.0); }
  let c = ((u32(i) * cu.gn.y + u32(j)) * cu.gn.z + u32(k)) * 4u;
  return vec4f(f32(grid[c]), f32(grid[c + 1u]) * 1e-6, f32(grid[c + 2u]) * 1e-6, f32(grid[c + 3u]) * 1e-6);
}
// trilinear over the cells' centres: (count, summed move xyz)
fn hairAt(pl: vec3f) -> vec4f {
  let g = (pl - cu.glo.xyz) / cu.glo.w - vec3f(0.5);
  let c = floor(g); let f = g - c; let i = i32(c.x); let j = i32(c.y); let k = i32(c.z);
  let c00 = mix(gcell(i, j, k), gcell(i, j, k + 1), f.z); let c01 = mix(gcell(i, j + 1, k), gcell(i, j + 1, k + 1), f.z);
  let c10 = mix(gcell(i + 1, j, k), gcell(i + 1, j, k + 1), f.z); let c11 = mix(gcell(i + 1, j + 1, k), gcell(i + 1, j + 1, k + 1), f.z);
  return mix(mix(c00, c01, f.y), mix(c10, c11, f.y), f.x);
}
fn rhoGrad(pl: vec3f) -> vec3f {
  let e = 0.5 * cu.glo.w;
  return vec3f(hairAt(pl + vec3f(e, 0.0, 0.0)).x - hairAt(pl - vec3f(e, 0.0, 0.0)).x, hairAt(pl + vec3f(0.0, e, 0.0)).x - hairAt(pl - vec3f(0.0, e, 0.0)).x,
               hairAt(pl + vec3f(0.0, 0.0, e)).x - hairAt(pl - vec3f(0.0, 0.0, e)).x) / (2.0 * e);
}
// the node's frame from its neighbours (rows 2..23; the caller never asks for a fixed node)
fn TAof(n: u32, useRest: bool) -> array<vec3f, 2> {
  let k = n / NPR; let R = (n % NPR) / 3u; let c = n % 3u;
  let up = nid(k, R - 1u, c); let dn = nid(k, min(R + 1u, NROW - 1u), c); let me = nid(k, R, c);
  let c0 = nid(k, R, 0u); let c1 = nid(k, R, 1u); let c2 = nid(k, R, 2u);
  var lo = c0; var hi = c2;
  if (c == 0u) { hi = c1; } else if (c == 2u) { lo = c1; }
  var T: vec3f; var A: vec3f;
  if (useRest) { T = select(RS[dn] - RS[up], RS[me] - RS[up], R == NROW - 1u); A = RS[hi] - RS[lo]; }
  else { T = select(X[dn] - X[up], X[me] - X[up], R == NROW - 1u); A = X[hi] - X[lo]; }
  return array<vec3f, 2>(T, A);
}
fn endFrameRest(k: u32) -> mat3x3f { let a = RS[nid(k, NROW - 1u, 2u)] - RS[nid(k, NROW - 1u, 0u)]; return frameOf(RS[nid(k, NROW - 1u, 1u)] - RS[nid(k, NROW - 2u, 1u)], a); }
fn endFrameNow(k: u32) -> mat3x3f { let a = X[nid(k, NROW - 1u, 2u)] - X[nid(k, NROW - 1u, 0u)]; return frameOf(X[nid(k, NROW - 1u, 1u)] - X[nid(k, NROW - 2u, 1u)], a); }
fn proxyPos(p: u32) -> vec3f {
  let sv = prox[p]; let k = u32(bindv[16u * sv]);
  let o = vec3f(bindv[16u * sv + 5u], bindv[16u * sv + 6u], bindv[16u * sv + 7u]);
  let xr = vec3f(bindv[16u * sv + 8u], bindv[16u * sv + 9u], bindv[16u * sv + 10u]);
  let cn = X[nid(k, NROW - 1u, 1u)]; let cr = RS[nid(k, NROW - 1u, 1u)];
  return xr + ((cn + endFrameNow(k) * o) - (cr + endFrameRest(k) * o));
}
// RE-1: the binding's G1 on the workgroup's nodes (cs_bind's nodeNormal and G1, the same expressions; X = now, RS = rest)
var<workgroup> TD: array<vec4f, 512>;   // RE: one per probe (at most 512)
fn WX(i: u32, r: bool) -> vec3f { return select(X[i], RS[i], r); }
fn n0W(k: u32, c: u32) -> vec3f { let o = cu.p7.w + 4u * (k * 3u + c); return vec3f(bindv[o], bindv[o + 1u], bindv[o + 2u]); }
fn nodeNormalW(k: u32, R: u32, c: u32, r: bool) -> vec3f {
  if (R <= 1u) { return n0W(k, c); }
  let T = select(WX(nid(k, min(R + 1u, NROW - 1u), c), r) - WX(nid(k, R - 1u, c), r), WX(nid(k, R, c), r) - WX(nid(k, R - 1u, c), r), R == NROW - 1u);
  var lo = 0u; var hi = 2u;
  if (c == 0u) { hi = 1u; } else if (c == 2u) { lo = 1u; }
  let A = WX(nid(k, R, hi), r) - WX(nid(k, R, lo), r);
  return normalize(cross(T, A));
}
fn G1W(k: u32, u: f32, v: f32, h: f32, r: bool) -> vec3f {
  let uc = clamp(u, 0.0, f32(NR));
  let r0 = min(u32(floor(uc)), NR - 1u);
  let fu = uc - f32(r0);
  let cv = select(1u, 0u, v < 0.0);
  let fv = v + 1.0 - f32(cv);
  let R0 = r0 + 1u;
  let A = WX(nid(k, R0, cv), r); let B = WX(nid(k, R0 + 1u, cv), r); let C = WX(nid(k, R0, cv + 1u), r); let D = WX(nid(k, R0 + 1u, cv + 1u), r);
  let Pp = (A * (1.0 - fu) + B * fu) * (1.0 - fv) + (C * (1.0 - fu) + D * fu) * fv;
  let nA = nodeNormalW(k, R0, cv, r); let nB = nodeNormalW(k, R0 + 1u, cv, r); let nC = nodeNormalW(k, R0, cv + 1u, r); let nD = nodeNormalW(k, R0 + 1u, cv + 1u, r);
  let n = normalize((nA * (1.0 - fu) + nB * fu) * (1.0 - fv) + (nC * (1.0 - fu) + nD * fu) * fv);
  return Pp + h * n;
}
// RE-1: probe j's record (16 floats): 0 k, 1 u, 2 v, 3 h, 4..6 x_rest, 7..9 q, 10..12 n, 13 d, 14 kind
fn probeO(j: u32) -> u32 { return cu.p7.x + 16u * j; }
// the bilinear weight of node n in probe j's cell (0 if n is not a corner)
fn probeW(j: u32, n: u32) -> f32 {
  let b = probeO(j);
  let k = u32(bindv[b]); let u = bindv[b + 1u]; let v = bindv[b + 2u];
  let uc = clamp(u, 0.0, f32(NR)); let r0 = min(u32(floor(uc)), NR - 1u); let fu = uc - f32(r0);
  let cv = select(1u, 0u, v < 0.0); let fv = v + 1.0 - f32(cv); let R0 = r0 + 1u;
  var w = 0.0;
  if (n == nid(k, R0, cv)) { w = (1.0 - fu) * (1.0 - fv); }
  if (n == nid(k, R0 + 1u, cv)) { w = fu * (1.0 - fv); }
  if (n == nid(k, R0, cv + 1u)) { w = (1.0 - fu) * fv; }
  if (n == nid(k, R0 + 1u, cv + 1u)) { w = fu * fv; }
  return w;
}
fn tPass(li: u32) {
  let nP = cu.p7.y;
  for (var j = li; j < nP; j += 160u) {
    let o = probeO(j);
    let k = u32(bindv[o]); let u = bindv[o + 1u]; let v = bindv[o + 2u]; let h = bindv[o + 3u];
    let xr = vec3f(bindv[o + 4u], bindv[o + 5u], bindv[o + 6u]);
    let pr = vec3f(dref[cu.p8.y + 3u * j], dref[cu.p8.y + 3u * j + 1u], dref[cu.p8.y + 3u * j + 2u]);
    let p = xr + (G1W(k, u, v, h, false) - pr);
    let q = vec3f(bindv[o + 7u], bindv[o + 8u], bindv[o + 9u]); let n = vec3f(bindv[o + 10u], bindv[o + 11u], bindv[o + 12u]);
    let lev = min(bindv[o + 13u], cu.p6.y);
    let def = lev - dot(p - q, n);
    var td = vec4f(0.0);
    if (def > 1e-6) {
      let uc = clamp(u, 0.0, f32(NR)); let r0 = min(u32(floor(uc)), NR - 1u); let fu = uc - f32(r0);
      let cv = select(1u, 0u, v < 0.0); let fv = v + 1.0 - f32(cv); let R0 = r0 + 1u;
      var s = 0.0;
      if (invm[nid(k, R0, cv)] > 0.0) { s += ((1.0 - fu) * (1.0 - fv)) * ((1.0 - fu) * (1.0 - fv)); }
      if (invm[nid(k, R0 + 1u, cv)] > 0.0) { s += (fu * (1.0 - fv)) * (fu * (1.0 - fv)); }
      if (invm[nid(k, R0, cv + 1u)] > 0.0) { s += ((1.0 - fu) * fv) * ((1.0 - fu) * fv); }
      if (invm[nid(k, R0 + 1u, cv + 1u)] > 0.0) { s += (fu * fv) * (fu * fv); }
      if (s > 1e-12) { td = vec4f(n * (def / s), 1.0); }
    }
    TD[j] = td;
  }
  workgroupBarrier();
  if (li < NN) {
    if (invm[li] > 0.0) {
      var sum = vec3f(0.0); var cnt = 0.0;
      let lo = u32(bindv[cu.p7.z + li]); let hi = u32(bindv[cu.p7.z + li + 1u]);
      for (var q = lo; q < hi; q++) {
        let j = u32(bindv[cu.p7.z + NN + 1u + q]);
        let td = TD[j];
        if (td.w > 0.0) {
          var a = probeW(j, li) * td.xyz;
          let al = length(a);
          if (al > cu.p6.z) { a = a * (cu.p6.z / al); }
          sum += a; cnt += 1.0;
        }
      }
      if (cnt > 0.0) { X[li] = X[li] + sum / cnt; atomicAdd(&st[7], 1u); }
    }
  }
  workgroupBarrier();
}
// rotation of a 3 x 3 matrix A (columns), by the iterative quaternion method (Mueller et al. 2016, from memory): q from
// identity, 16 rounds of omega = sum_i (R e_i x A e_i) / (|sum_i R e_i . A e_i| + 1e-9), q <- rot(omega) q
fn qmat(q: vec4f) -> mat3x3f {
  let x = q.x; let y = q.y; let z = q.z; let w = q.w;
  return mat3x3f(vec3f(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)),
                 vec3f(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)),
                 vec3f(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y)));
}
fn qmul(a: vec4f, b: vec4f) -> vec4f { return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
fn rotOf(A: mat3x3f) -> mat3x3f {
  var q = vec4f(0.0, 0.0, 0.0, 1.0);
  for (var it = 0; it < 16; it++) {
    let R = qmat(q);
    let om = (cross(R[0], A[0]) + cross(R[1], A[1]) + cross(R[2], A[2])) / (abs(dot(R[0], A[0]) + dot(R[1], A[1]) + dot(R[2], A[2])) + 1e-9);
    let w = length(om);
    if (w < 1e-9) { break; }
    let ax = om / w;
    q = normalize(qmul(vec4f(ax * sin(0.5 * w), cos(0.5 * w)), q));
  }
  return qmat(q);
}
// SHAPE MATCHING over the 3 x 3 patch of rows R - 1 .. R + 1 (sign-aware bending and twisting: distance constraints
// cannot tell a hinge bent by +theta from one bent by -theta, and the strip flipped rows into a crumpled state,
// runs/try6). The correction is written as a difference against the same computation on the rest nodes, so it is
// exactly zero at rest.
struct PF { c: vec3f, c0: vec3f, R: mat3x3f, }
fn patchFrame(k: u32, R: u32, useRest: bool) -> PF {
  var c = vec3f(0.0); var c0 = vec3f(0.0);
  for (var r = R - 1u; r <= R + 1u; r++) { for (var cc = 0u; cc < 3u; cc++) { let n = nid(k, r, cc); c0 += RS[n]; if (useRest) { c += RS[n]; } else { c += X[n]; } } }
  c = c / 9.0; c0 = c0 / 9.0;
  var A = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var r = R - 1u; r <= R + 1u; r++) { for (var cc = 0u; cc < 3u; cc++) {
    let n = nid(k, r, cc); var p: vec3f; if (useRest) { p = RS[n] - c; } else { p = X[n] - c; }
    let q = RS[n] - c0;
    A = A + mat3x3f(p * q.x, p * q.y, p * q.z);
  } }
  return PF(c, c0, rotOf(A));
}
fn alphaOf(t: u32) -> f32 { return select(select(select(select(cu.p1.w, bitcast<f32>(cu.coff[3][2]), t == 2u), cu.p1.x, t == 3u), cu.p1.y, t == 4u), cu.p1.z, t == 5u); }

// once: x = rest, v = 0, the levels' s at rest, rho at rest (the grid must hold the rest frame)
@compute @workgroup_size(256) fn cs_init(@builtin(local_invocation_index) li: u32) {
  if (cu.p5.w == 12345u) { atomicAdd(&st[15], u32(invm[0]) + cons[0].x + u32(env[0]) + incb[0]); }
  if (li < NN) { RS[li] = nrest[li].xyz; X[li] = RS[li]; nx[li] = vec4f(RS[li], 0.0); nv[li] = vec4f(0.0); }
  workgroupBarrier();
  if (li < NN) { dref[li] = sAt(RS[li]); dref[NN + cu.p5.x + li] = hairAt(RS[li]).x; }
  if (li < cu.p5.x) { let pp = proxyPos(li); dref[NN + li] = sAt(pp); dref[2u * NN + cu.p5.x + li] = hairAt(pp).x; }
  // RE-1: each probe's G1 at rest (the binding's subtrahend), kept for the step
  for (var j = li; j < cu.p7.y; j += 256u) {
    let b = probeO(j);
    let g = G1W(u32(bindv[b]), bindv[b + 1u], bindv[b + 2u], bindv[b + 3u], true);
    dref[cu.p8.y + 3u * j] = g.x; dref[cu.p8.y + 3u * j + 1u] = g.y; dref[cu.p8.y + 3u * j + 2u] = g.z;
  }
  if (cu.p5.w == 1u && li == 0u) {
    let pr = cu.origin.xyz + RS[60];
    dref[0] = cu.origin.x; dref[1] = cu.origin.z; dref[2] = pr.z; dref[3] = fu.lo.z; dref[4] = fu.h; dref[5] = f32(fu.nb.y); dref[6] = f32(fu.n.z);
    let v = fieldAt(pr); dref[7] = v.x; dref[8] = v.y; dref[9] = v.z; dref[10] = f32(ftable[1000000u] & 0xffffu); dref[11] = RS[60].z;
  }
}

@compute @workgroup_size(160) fn cs_step(@builtin(local_invocation_index) li: u32) {
  let nsub = u32(cu.p0.x); let iters = u32(cu.p0.y); let frameDt = cu.p0.z; let damp = cu.p0.w;
  let dt = cu.g.w;
  let nProx = cu.p5.x; let nCol = cu.p4.w;
  if (li < NN) { RS[li] = nrest[li].xyz; X[li] = nx[li].xyz; XF[li] = X[li]; }
  workgroupBarrier();
  for (var s = 0u; s < nsub; s++) {
    // RE-2: the hair at each charm proxy now (excess, the hair's velocity), for the end rows' carry
    if (cu.p6.w > 0.0) {
      if (li < nProx) { let pp = proxyPos(li); let hc = hairAt(pp); PD[li] = vec4f(hc.yzw / max(hc.x, 1e-3) / frameDt, hc.x - dref[2u * NN + nProx + li]); }
      workgroupBarrier();
    }
    // predict
    var pnew = vec3f(0.0);
    var vnew = vec3f(0.0);
    let free = li < NN && invm[min(li, NN - 1u)] > 0.0;
    if (free) {
      let f = (bitcast<f32>(cu.p5.z) * invm[li]) * (tens(li, false) - tens(li, true));
      let x = X[li];
      var v = nv[li].xyz * (1.0 - damp * dt) + f * dt;
      let rref = dref[NN + nProx + li];
      let hc = hairAt(x);
      let e = hc.x - rref;
      // near the pin the strip cannot follow the hair (it would stretch): the hair's hold on a node grows from 0 at row 2
      // to full at row 6
      let wpin = clamp((f32((li % NPR) / 3u) - 2.0) / 4.0, 0.0, 1.0) * cu.g.y + (1.0 - cu.g.y);
      if (e > cu.p2.x) {
        let uh = hc.yzw / max(hc.x, 1e-3) / frameDt;
        let beta = wpin * clamp((e - cu.p2.x) / cu.p2.y, 0.0, 1.0) * cu.p2.w;
        v = v + beta * (uh - v);
        atomicAdd(&st[2], 1u);
      }
      // RE-2: the end row takes the hair's velocity at its side's proxy of largest excess
      if (cu.p6.w > 0.0 && (li % NPR) / 3u == NROW - 1u) {
        let k = li / NPR; let per = nProx / 2u;
        var best = -1e30; var bu = vec3f(0.0);
        for (var q = k * per; q < (k + 1u) * per; q++) { if (PD[q].w > best) { best = PD[q].w; bu = PD[q].xyz; } }
        if (best > cu.p2.x) { let bc = clamp((best - cu.p2.x) / cu.p2.y, 0.0, 1.0) * cu.p6.w; let dv = bc * (bu - v); let dl = length(dv); atomicMax(&st[12], bitcast<u32>(dl));
          if (cu.p9.y > 0.0 && dl > cu.p9.y) { v = v + dv * (cu.p9.y / dl); atomicAdd(&st[13], 1u); } else { v = v + bc * (bu - v); }   // RE-4: the carry's velocity change at most vCap
          atomicAdd(&st[8], 1u); }
      }
      atomicMax(&st[10], bitcast<u32>(length(v)));
      var p = x + v * dt;
      let ep = hairAt(p).x - rref;
      if (ep > cu.p2.x) {
        let gr = rhoGrad(p); let gl = length(gr);
        if (gl > 1e-3) { p = p - (wpin * min((ep - cu.p2.x) / gl, cu.p2.z)) * (gr / gl); atomicAdd(&st[3], 1u); }
      }
      pnew = p;
    }
    workgroupBarrier();
    if (li < NN) { XS[li] = X[li]; if (free) { X[li] = pnew; } }
    for (var j = li; j < 768u; j += 160u) { LAM[j] = 0.0; }
    if (li < 2u) { CPS[li] = 0.0; }
    workgroupBarrier();
    for (var it = 0u; it < iters; it++) {
      // shape matching, 3 colours of patches (patch centre row R = 2 .. 22; patches R and R + 3 share no node)
      for (var pc = 0u; pc < 3u; pc++) {
        if (li < 42u) {
          let k = li / 21u; let R = 2u + li % 21u;
          if (R % 3u == pc) {
            var dl: array<vec3f, 9>;
            var m = 0u;
            let Fn = patchFrame(k, R, false); let Fr = patchFrame(k, R, true);
            for (var r = R - 1u; r <= R + 1u; r++) { for (var cc = 0u; cc < 3u; cc++) {
              let n = nid(k, r, cc);
              dl[m] = bitcast<f32>(cu.p5.y) * (((Fn.c + Fn.R * (RS[n] - Fn.c0)) - X[n]) - ((Fr.c + Fr.R * (RS[n] - Fr.c0)) - RS[n]));
              m++;
            } }
            m = 0u;
            for (var r = R - 1u; r <= R + 1u; r++) { for (var cc = 0u; cc < 3u; cc++) { let n = nid(k, r, cc); if (invm[n] > 0.0) { X[n] = X[n] + dl[m]; } m++; } }
          }
        }
        workgroupBarrier();
      }
      // the solids, per node
      if (free) {
        let sv = sAt(X[li]);
        let lev = min(dref[li], env[li] + 0.002);
        if (sv < lev) {
          let gr = sGrad(X[li]); let gl = length(gr);
          if (gl > 1e-9) { X[li] = X[li] + (lev - sv) * (gr / gl); atomicAdd(&st[4], 1u); }
        }
      }
      workgroupBarrier();
      // the charms' proxies
      if (li < nProx) {
        let pp = proxyPos(li);
        let sv = sAt(pp);
        let lev = min(dref[NN + li], 0.002);
        var pd = vec4f(0.0);
        PL[li] = 0.0;
        if (sv < lev) { let gr = sGrad(pp); let gl = length(gr); if (gl > 1e-9) { pd = vec4f((lev - sv) * (gr / gl), lev - sv); } }
        else {
          // the hair against the charms: the same excess and push as a node's, spread over the rounds
          let e = hairAt(pp).x - dref[2u * NN + nProx + li];
          if (e > cu.p2.x) {
            let gr = rhoGrad(pp); let gl = length(gr);
            if (gl > 1e-3) {
              let m = cu.g.x * min((e - cu.p2.x) / gl, cu.p2.z) / f32(iters); pd = vec4f(-m * (gr / gl), m); atomicAdd(&st[6], 1u);
              // the proxy's lever below the end row, in cells (a push far down the charm string turns the end frame)
              let k = u32(bindv[16u * prox[li]]);
              let ce = X[nid(k, NROW - 1u, 1u)]; let cp = X[nid(k, NROW - 2u, 1u)];
              let sl = max(length(ce - cp), 1e-4);
              PL[li] = clamp(dot(pp - ce, (ce - cp) / sl) / sl, 0.0, 4.0) * bitcast<f32>(cu.coff[3][3]);
            }
          }
        }
        PD[li] = pd;
      }
      workgroupBarrier();
      if (li < 2u) {
        let per = nProx / 2u;
        var best = vec4f(0.0); var lev = 0.0;
        for (var p = li * per; p < (li + 1u) * per; p++) { if (PD[p].w > best.w) { best = PD[p]; lev = PL[p]; } }
        if (best.w > 0.0 && cu.p9.x > 0.0) {   // RE-4: the end row's summed charm push in one substep at most pCap
          let amt = (1.0 + lev) * length(best.xyz);
          if (CPS[li] + amt > cu.p9.x) { best = best * (max(cu.p9.x - CPS[li], 0.0) / amt); atomicAdd(&st[14], 1u); }
        }
        if (best.w > 0.0) {
          // the end row takes the push times (1 + lever) and the row above it minus push times lever: the end frame turns
          // so that a charm far below the end moves about as much as it is pushed (lever 0: a plain move of the end row)
          for (var c = 0u; c < 3u; c++) { let n = nid(li, NROW - 1u, c); X[n] = X[n] + (1.0 + lev) * best.xyz; let m = nid(li, NROW - 2u, c); X[m] = X[m] - lev * best.xyz; }
          CPS[li] = CPS[li] + (1.0 + lev) * length(best.xyz);
          atomicAdd(&st[5], 1u);
        }
      }
      workgroupBarrier();
      if (cu.p6.x > 0.0) { tPass(li); }   // RE-1
      // the distance constraints last in each round (stretch is what RA4 bounds most tightly)
      for (var col = 0u; col < nCol; col++) {
        let j = coffAt(col) + li;
        if (j < coffAt(col + 1u)) {
          let cc = cons[j];
          let a = cc.x; let b = cc.y;
          let d = X[a] - X[b];
          let L = length(d);
          let C = L - length(RS[a] - RS[b]);
          let wa = invm[a]; let wb = invm[b];
          let al = alphaOf(cc.z) * bitcast<f32>(cc.w) / (dt * dt);
          if (L > 1e-9 && wa + wb + al > 0.0) {
            let nrm = d / L;
            let dl = (-C - al * LAM[j]) / (wa + wb + al);
            X[a] = X[a] + (wa * dl) * nrm;
            X[b] = X[b] - (wb * dl) * nrm;
            LAM[j] = LAM[j] + dl;
          }
        }
        workgroupBarrier();
      }
    }
    // then the strip's edges alone (along and across: inextensible; the shear diagonals are a little compliant, so a push
    // in the ribbon's own plane shears a cell instead of stretching an edge), STRETCH rounds, so what the contacts and the
    // shape matching leave is taken out of the lengths last
    ${stretchKernel(plan)}
      if (cu.p6.x > 0.0 && (it % cu.p8.x == cu.p8.x - 1u || it + 1u == u32(cu.g.z))) { tPass(li); }   // RE-1
    }
    if (cu.p6.x > 0.0) { for (var t = 0u; t < cu.p8.z; t++) { tPass(li); } }   // RE-1: tFinal more passes, the last word of the substep
    if (free) { nv[li] = vec4f((X[li] - XS[li]) / dt, 0.0); atomicMax(&st[9], bitcast<u32>(length(X[li] - XS[li]))); }
    if (li < 2u) { atomicMax(&st[11], bitcast<u32>(CPS[li])); }
    workgroupBarrier();
  }
  if (li < NN) {
    nx[li] = vec4f(X[li], 0.0);
    let mv = length(X[li] - XF[li]);
    atomicMax(&st[0], bitcast<u32>(mv));
  }
}`;
}

const WGSL_BIND = STRUCT + WGSL_GEOM + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> nrest: array<vec4f>;
@group(0) @binding(2) var<storage, read> nx: array<vec4f>;
@group(0) @binding(3) var<storage, read> bindv: array<f32>;
@group(0) @binding(4) var<storage, read> n0: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> sx: array<vec4f>;
fn NX(i: u32, r: bool) -> vec3f { return select(nx[i].xyz, nrest[i].xyz, r); }
fn nodeNormal(k: u32, R: u32, c: u32, r: bool) -> vec3f {
  if (R <= 1u) { return n0[k * 3u + c].xyz; }
  let T = select(NX(nid(k, min(R + 1u, NROW - 1u), c), r) - NX(nid(k, R - 1u, c), r), NX(nid(k, R, c), r) - NX(nid(k, R - 1u, c), r), R == NROW - 1u);
  var lo = 0u; var hi = 2u;
  if (c == 0u) { hi = 1u; } else if (c == 2u) { lo = 1u; }
  let A = NX(nid(k, R, hi), r) - NX(nid(k, R, lo), r);
  return normalize(cross(T, A));
}
fn G1(k: u32, u: f32, v: f32, h: f32, r: bool) -> vec3f {
  let uc = clamp(u, 0.0, f32(NR));
  let r0 = min(u32(floor(uc)), NR - 1u);
  let fu = uc - f32(r0);
  let cv = select(1u, 0u, v < 0.0);
  let fv = v + 1.0 - f32(cv);
  let R0 = r0 + 1u;
  let A = NX(nid(k, R0, cv), r); let B = NX(nid(k, R0 + 1u, cv), r); let C = NX(nid(k, R0, cv + 1u), r); let D = NX(nid(k, R0 + 1u, cv + 1u), r);
  let Pp = (A * (1.0 - fu) + B * fu) * (1.0 - fv) + (C * (1.0 - fu) + D * fu) * fv;
  let nA = nodeNormal(k, R0, cv, r); let nB = nodeNormal(k, R0 + 1u, cv, r); let nC = nodeNormal(k, R0, cv + 1u, r); let nD = nodeNormal(k, R0 + 1u, cv + 1u, r);
  let n = normalize((nA * (1.0 - fu) + nB * fu) * (1.0 - fv) + (nC * (1.0 - fu) + nD * fu) * fv);
  return Pp + h * n;
}
fn E2(k: u32, o: vec3f, r: bool) -> vec3f {
  let c = NX(nid(k, NROW - 1u, 1u), r);
  let F = frameOf(c - NX(nid(k, NROW - 2u, 1u), r), NX(nid(k, NROW - 1u, 2u), r) - NX(nid(k, NROW - 1u, 0u), r));
  return c + F * o;
}
@compute @workgroup_size(64) fn cs_bind(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= cu.p3.y) { return; }
  let b = 16u * i;
  let xr = vec3f(bindv[b + 8u], bindv[b + 9u], bindv[b + 10u]);
  if (cu.p4.x == 0u) { sx[i] = vec4f(xr, 0.0); return; }
  let k = u32(bindv[b]);
  var x: vec3f;
  if (bindv[b + 1u] < 1.5) {
    var dg = G1(k, bindv[b + 2u], bindv[b + 3u], bindv[b + 4u], false) - G1(k, bindv[b + 2u], bindv[b + 3u], bindv[b + 4u], true);
    let cap = bindv[b + 11u];
    if (cu.p8.w != 0u && cap >= 0.0) { let L = length(dg); if (L > cap) { dg = dg * (cap / L); } }   // RE-3
    x = xr + dg;
  } else {
    let o = vec3f(bindv[b + 5u], bindv[b + 6u], bindv[b + 7u]);
    x = xr + (E2(k, o, false) - E2(k, o, true));
  }
  sx[i] = vec4f(x, 0.0);
}`;

// the solids' field at every soft point (kind 0 vertex, 1 edge midpoint, 2 triangle centre), now and at rest; records
// where s_now < min(s_rest, 3 mm) + 1 mm (the field's error is far under 1 mm), and the frame's smallest
// s_now - min(s_rest, 2 mm) per kind
function selWGSL(rule) {
  return STRUCT + fieldWGSL(rule) + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> sx: array<vec4f>;
@group(0) @binding(2) var<storage, read> bindv: array<f32>;
@group(0) @binding(3) var<storage, read> stri: array<u32>;
@group(0) @binding(4) var<storage, read> edges: array<u32>;
@group(0) @binding(5) var<storage, read_write> sel: array<vec4u>;
@group(0) @binding(6) var<storage, read_write> sst: array<atomic<u32>, 8>;
fn okey(f: f32) -> u32 { let u = bitcast<u32>(f); return select(u | 0x80000000u, ~u, (u & 0x80000000u) != 0u); }
fn xr(i: u32) -> vec3f { return vec3f(bindv[16u * i + 8u], bindv[16u * i + 9u], bindv[16u * i + 10u]); }
@compute @workgroup_size(64) fn cs_sel(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  let nS = cu.p3.y; let nT = cu.p3.z; let nE = cu.p3.w;
  var kind = 0u; var j = id; var pn: vec3f; var pr: vec3f;
  if (id < nS) { pn = sx[id].xyz; pr = xr(id); }
  else if (id < nS + nE) { kind = 1u; j = id - nS; let a = edges[2u * j]; let b = edges[2u * j + 1u]; pn = 0.5 * (sx[a].xyz + sx[b].xyz); pr = 0.5 * (xr(a) + xr(b)); }
  else if (id < nS + nE + nT) { kind = 2u; j = id - nS - nE; let a = stri[3u * j]; let b = stri[3u * j + 1u]; let c = stri[3u * j + 2u];
    pn = (sx[a].xyz + sx[b].xyz + sx[c].xyz) / 3.0; pr = (xr(a) + xr(b) + xr(c)) / 3.0; }
  else { return; }
  let fv = fieldAt(cu.origin.xyz + pn);
  let sn = sBC(fv); let sr = sAt(pr);
  atomicMin(&sst[kind], okey(sn - min(sr, 0.002)));
  atomicMin(&sst[5], okey(fv.x));
  atomicMin(&sst[6], okey(fv.z));
  if (sn < min(sr, 0.003) + 0.001) {
    let slot = atomicAdd(&sst[4], 1u);
    if (slot < arrayLength(&sel)) { sel[slot] = vec4u(id, bitcast<u32>(sn), bitcast<u32>(sr), kind); }
  }
}`;
}

// crossings: the soft triangles binned into 6 mm cells each frame, then every drawn segment tested in the cells its box
// touches; a hit counts only in the cell that holds the hit point (no double count)
const WGSL_TGRID = STRUCT + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> sx: array<vec4f>;
@group(0) @binding(2) var<storage, read> stri: array<u32>;
@group(0) @binding(3) var<storage, read_write> tcnt: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> toff: array<u32>;
@group(0) @binding(5) var<storage, read_write> tlist: array<u32>;
fn tcellRange(t: u32) -> array<vec3i, 2> {
  let a = sx[stri[3u * t]].xyz; let b = sx[stri[3u * t + 1u]].xyz; let c = sx[stri[3u * t + 2u]].xyz;
  let lo = min(a, min(b, c)); let hi = max(a, max(b, c));
  let ts = 2.0 * cu.glo.w;
  let nmax = vec3i(cu.tn.xyz) - vec3i(1);
  let l = clamp(vec3i(floor((lo - cu.glo.xyz) / ts)), vec3i(0), nmax);
  let h = clamp(vec3i(floor((hi - cu.glo.xyz) / ts)), vec3i(0), nmax);
  return array<vec3i, 2>(l, h);
}
fn tid(c: vec3i) -> u32 { return (u32(c.x) * cu.tn.y + u32(c.y)) * cu.tn.z + u32(c.z); }
fn touchT() { toff[0] = tlist[0] + stri[0] + u32(sx[0].x) + atomicLoad(&tcnt[0]); }
@compute @workgroup_size(64) fn cs_tcount(@builtin(global_invocation_id) gid: vec3u) {
  if (cu.p5.w == 12345u) { touchT(); }
  let t = gid.x; if (t >= cu.p3.z) { return; }
  let r = tcellRange(t);
  for (var i = r[0].x; i <= r[1].x; i++) { for (var j = r[0].y; j <= r[1].y; j++) { for (var k = r[0].z; k <= r[1].z; k++) { atomicAdd(&tcnt[tid(vec3i(i, j, k))], 1u); } } }
}
var<workgroup> WS: array<u32, 256>;
@compute @workgroup_size(256) fn cs_tscan(@builtin(local_invocation_index) li: u32) {
  if (cu.p5.w == 12345u) { touchT(); }
  let n = cu.tn.w; let per = (n + 255u) / 256u;
  let a = li * per; let b = min(n, a + per);
  var s = 0u; for (var i = a; i < b; i++) { s += atomicLoad(&tcnt[i]); }
  WS[li] = s; workgroupBarrier();
  if (li == 0u) { var acc = 0u; for (var i = 0u; i < 256u; i++) { let v = WS[i]; WS[i] = acc; acc += v; } toff[n] = acc; }
  workgroupBarrier();
  var acc = WS[li];
  for (var i = a; i < b; i++) { toff[i] = acc; acc += atomicLoad(&tcnt[i]); atomicStore(&tcnt[i], 0u); }
}
@compute @workgroup_size(64) fn cs_tfill(@builtin(global_invocation_id) gid: vec3u) {
  let t = gid.x; if (t >= cu.p3.z) { return; }
  let r = tcellRange(t);
  for (var i = r[0].x; i <= r[1].x; i++) { for (var j = r[0].y; j <= r[1].y; j++) { for (var k = r[0].z; k <= r[1].z; k++) {
    let c = tid(vec3i(i, j, k)); let slot = toff[c] + atomicAdd(&tcnt[c], 1u); if (slot < arrayLength(&tlist)) { tlist[slot] = t; } } } }
}`;

const WGSL_CROSS = STRUCT + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> sx: array<vec4f>;
@group(0) @binding(2) var<storage, read> stri: array<u32>;
@group(0) @binding(3) var<storage, read> toff: array<u32>;
@group(0) @binding(4) var<storage, read> tlist: array<u32>;
@group(0) @binding(5) var<storage, read> rest: array<f32>;
@group(0) @binding(6) var<storage, read> disp: array<f32>;
@group(0) @binding(7) var<storage, read> segok: array<u32>;
@group(0) @binding(8) var<storage, read> bindv: array<f32>;
@group(0) @binding(9) var<storage, read_write> cst: array<atomic<u32>, 8>;
fn P(b: u32) -> vec3f { return vec3f(rest[3u * b] + disp[3u * b], rest[3u * b + 1u] + disp[3u * b + 1u], rest[3u * b + 2u] + disp[3u * b + 2u]) - cu.origin.xyz; }
@compute @workgroup_size(256) fn cs_cross(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x + gid.y * 65535u * 256u;
  if (b >= cu.p3.x) { return; }
  if (((segok[b >> 5u] >> (b & 31u)) & 1u) == 0u) { return; }
  let a = P(b); let e = P(b + 1u);
  let ts = 2.0 * cu.glo.w;
  let lo = (min(a, e) - cu.glo.xyz) / ts; let hi = (max(a, e) - cu.glo.xyz) / ts;
  let nmax = vec3f(cu.tn.xyz);
  if (any(hi < vec3f(0.0)) || any(lo >= nmax)) { return; }
  let l = clamp(vec3i(floor(lo)), vec3i(0), vec3i(cu.tn.xyz) - vec3i(1));
  let h = clamp(vec3i(floor(hi)), vec3i(0), vec3i(cu.tn.xyz) - vec3i(1));
  if (any(h - l > vec3i(3))) { atomicAdd(&cst[4], 1u); }
  let dv = e - a;
  for (var i = l.x; i <= min(h.x, l.x + 3); i++) { for (var j = l.y; j <= min(h.y, l.y + 3); j++) { for (var k = l.z; k <= min(h.z, l.z + 3); k++) {
    let c = (u32(i) * cu.tn.y + u32(j)) * cu.tn.z + u32(k);
    for (var q = toff[c]; q < toff[c + 1u]; q++) {
      let t = tlist[q];
      let A = sx[stri[3u * t]].xyz; let e1 = sx[stri[3u * t + 1u]].xyz - A; let e2 = sx[stri[3u * t + 2u]].xyz - A;
      let pv = cross(dv, e2); let det = dot(e1, pv);
      if (abs(det) < 1e-24) { continue; }
      let inv = 1.0 / det; let tv = a - A;
      let u = dot(tv, pv) * inv; if (u < 0.0 || u > 1.0) { continue; }
      let qv = cross(tv, e1); let v = dot(dv, qv) * inv; if (v < 0.0 || u + v > 1.0) { continue; }
      let tt = dot(e2, qv) * inv;
      if (tt < 0.0 || tt > 1.0) { continue; }
      let hp = vec3i(floor((a + tt * dv - cu.glo.xyz) / ts));
      if (hp.x != i || hp.y != j || hp.z != k) { continue; }
      let side = u32(bindv[16u * stri[3u * t]]);
      atomicAdd(&cst[side], 1u);
    }
  } } }
}`;

// the drawn points of the box listed per 3 mm cell (counts = the splat's), for the buried count
const WGSL_PSCAN = STRUCT + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> grid: array<i32>;
@group(0) @binding(2) var<storage, read_write> bsum: array<u32>;
@group(0) @binding(3) var<storage, read_write> poff: array<u32>;
var<workgroup> WS: array<u32, 256>;
fn cnt(c: u32) -> u32 { if (c >= cu.gn.w) { return 0u; } return u32(grid[4u * c]); }
fn touchP() { poff[0] = bsum[0] + u32(grid[0]); }
@compute @workgroup_size(256) fn cs_p1(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  if (cu.p5.w == 12345u) { touchP(); }
  let base = wg.x * 1024u + li * 4u;
  WS[li] = cnt(base) + cnt(base + 1u) + cnt(base + 2u) + cnt(base + 3u);
  workgroupBarrier();
  if (li == 0u) { var s = 0u; for (var i = 0u; i < 256u; i++) { s += WS[i]; } bsum[wg.x] = s; }
}
@compute @workgroup_size(256) fn cs_p2(@builtin(local_invocation_index) li: u32) {
  if (cu.p5.w == 12345u) { touchP(); }
  let nb = (cu.gn.w + 1023u) / 1024u; let per = (nb + 255u) / 256u;
  let a = li * per; let b = min(nb, a + per);
  var s = 0u; for (var i = a; i < b; i++) { s += bsum[i]; }
  WS[li] = s; workgroupBarrier();
  if (li == 0u) { var acc = 0u; for (var i = 0u; i < 256u; i++) { let v = WS[i]; WS[i] = acc; acc += v; } poff[cu.gn.w] = acc; }
  workgroupBarrier();
  var acc = WS[li];
  for (var i = a; i < b; i++) { let v = bsum[i]; bsum[i] = acc; acc += v; }
}
@compute @workgroup_size(256) fn cs_p3(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let base = wg.x * 1024u + li * 4u;
  WS[li] = cnt(base) + cnt(base + 1u) + cnt(base + 2u) + cnt(base + 3u);
  workgroupBarrier();
  if (li == 0u) { var acc = bsum[wg.x]; for (var i = 0u; i < 256u; i++) { let v = WS[i]; WS[i] = acc; acc += v; } }
  workgroupBarrier();
  var acc = WS[li];
  for (var q = 0u; q < 4u; q++) { let c = base + q; if (c < cu.gn.w) { poff[c] = acc; acc += cnt(c); } }
}`;

const WGSL_PFILL = STRUCT + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> poff: array<u32>;
@group(0) @binding(4) var<storage, read_write> pcur: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> plist: array<vec4f>;
@compute @workgroup_size(256) fn cs_pfill(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x + gid.y * 65535u * 256u;
  if (b >= cu.p3.x) { return; }
  let p = vec3f(rest[3u * b] + disp[3u * b], rest[3u * b + 1u] + disp[3u * b + 1u], rest[3u * b + 2u] + disp[3u * b + 2u]);
  let pl = p - cu.origin.xyz;
  let g = floor((pl - cu.glo.xyz) / cu.glo.w);
  if (any(g < vec3f(0.0)) || g.x >= f32(cu.gn.x) || g.y >= f32(cu.gn.y) || g.z >= f32(cu.gn.z)) { return; }
  let cc = vec3u(g); let c = (cc.x * cu.gn.y + cc.y) * cu.gn.z + cc.z;
  let slot = poff[c] + atomicAdd(&pcur[c], 1u);
  plist[slot] = vec4f(pl, 0.0);
}`;

const WGSL_BURIED = STRUCT + /* wgsl */ `
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var<storage, read> sx: array<vec4f>;
@group(0) @binding(2) var<storage, read> stri: array<u32>;
@group(0) @binding(3) var<storage, read> voff: array<u32>;
@group(0) @binding(4) var<storage, read> vtri: array<u32>;
@group(0) @binding(5) var<storage, read> poff: array<u32>;
@group(0) @binding(6) var<storage, read> plist: array<vec4f>;
@group(0) @binding(7) var<storage, read> bindv: array<f32>;
@group(0) @binding(8) var<storage, read_write> bst: array<atomic<u32>, 8>;
@group(0) @binding(9) var<storage, read_write> bur: array<u32>;
@compute @workgroup_size(64) fn cs_buried(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= cu.p3.y) { return; }
  let x = sx[i].xyz;
  var n = vec3f(0.0);
  for (var q = voff[i]; q < voff[i + 1u]; q++) {
    let t = vtri[q]; let a = sx[stri[3u * t]].xyz; let b = sx[stri[3u * t + 1u]].xyz; let c = sx[stri[3u * t + 2u]].xyz;
    n += cross(b - a, c - a);
  }
  bur[i] = 0u;
  if (dot(n, n) < 1e-24) { return; }
  n = normalize(n);
  let g = vec3i(floor((x - cu.glo.xyz) / cu.glo.w));
  var pos = 0u; var neg = 0u;
  for (var di = -1; di <= 1; di++) { for (var dj = -1; dj <= 1; dj++) { for (var dk = -1; dk <= 1; dk++) {
    let c = g + vec3i(di, dj, dk);
    if (any(c < vec3i(0)) || c.x >= i32(cu.gn.x) || c.y >= i32(cu.gn.y) || c.z >= i32(cu.gn.z)) { continue; }
    let id = (u32(c.x) * cu.gn.y + u32(c.y)) * cu.gn.z + u32(c.z);
    for (var q = poff[id]; q < poff[id + 1u]; q++) {
      let d = plist[q].xyz - x;
      if (dot(d, d) < 9e-6) { if (dot(d, n) > 0.0) { pos++; } else { neg++; } }
    }
  } } }
  if (pos >= 3u && neg >= 3u) { atomicAdd(&bst[u32(bindv[16u * i])], 1u); bur[i] = 1u; }
}`;

async function readBin(path, T) { const b = await window.runner.read(path); const c = b.slice(); return new T(c.buffer, c.byteOffset, c.byteLength / T.BYTES_PER_ELEMENT); }

const QB_FOLD = { on: true };   // QB step 4
export async function createCloth(device, { rule, restBuf, dispBuf, nPoints, off32, errors = [], params = {},shareCloth=false }) {
  const meta = JSON.parse(new TextDecoder().decode(await window.runner.read(P + "/cloth.json")));
  const T = {};
  const types = { float32: Float32Array, uint32: Uint32Array };
  for (const [k, f] of Object.entries(meta.files)) T[k] = await readBin(`${P}/${k}.bin`, types[f.dtype]);
  const incoff = await readBin(`${P}/incoff.bin`, Uint32Array), inc = await readBin(`${P}/inc.bin`, Uint32Array);
  const incb = new Uint32Array(incoff.length + inc.length); incb.set(incoff, 0); incb.set(inc, incoff.length);
  const pre = JSON.parse(new TextDecoder().decode(await window.runner.read(P + "/prestress.json")));
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 16) * 16), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const initial=stageBuffer(device,SB,16,mk);
  const mkE = (size, label) => device.createBuffer({ size: Math.max(16, Math.ceil(size / 16) * 16), usage: SB, label });
  const NN = meta.NN, nS = meta.nSoft, nT = meta.nTri, nE = meta.nEdges, nProx = meta.nProx;
  const plan = scheduleStretch(T, NN);
  T.cons = plan.data;
  const box = meta.box;
  const segok = new Uint32Array(Math.ceil(nPoints / 32));
  for (let f = 0; f + 1 < off32.length; f++) for (let b = off32[f]; b < off32[f + 1] - 1; b++) segok[b >> 5] |= 1 << (b & 31);
  const restSoft = new Float32Array(nS * 4);
  for (let i = 0; i < nS; i++) for (let c = 0; c < 3; c++) restSoft[4 * i + c] = T.bind[16 * i + 8 + c];
  // RE-1: the binding table followed by the pin rows' normals (n0, 24 floats), the probes (16 floats each) and the node -> probe
  // lists (NN + 1 offsets, then probe indices), all as float VALUES (small integers are exact in float32)
  const tprobe = await readBin(`${P}/tprobe.bin`, Float32Array), tplist = await readBin(`${P}/tplist.bin`, Uint32Array);
  const nProbe = tprobe.length / 16;
  if (nProbe > 512 || tprobe.length % 16) throw new Error("RE: at most 512 probes of 16 floats (one workgroup's TD)");
  const oN0 = nS * 16, oProbe = oN0 + 24, oList = oProbe + tprobe.length;
  const bindAll = new Float32Array(oList + tplist.length);
  bindAll.set(T.bind, 0); bindAll.set(T.n0, oN0); bindAll.set(tprobe, oProbe);
  const jcap = await readBin(`${P}/jcap.f32`, Float32Array);   // RE-3
  if (jcap.length !== nS) throw new Error("RE: jcap.f32 is not one float per soft vertex");
  for (let i = 0; i < nS; i++) { if (T.bind[16 * i + 11] !== 0) throw new Error("RE: bind slot 11 is not free"); bindAll[16 * i + 11] = jcap[i]; }
  for (let i = 0; i < tplist.length; i++) bindAll[oList + i] = tplist[i];
  const oPR = 2 * NN + 2 * nProx;
  const B = {
    nrest: await initial(T.nodes, "ra-nrest"), nx: mkE(NN * 16, "ra-nx"), nv: mkE(NN * 16, "ra-nv"), invm: await initial(T.invmass, "ra-invm"), cons: await initial(T.cons, "ra-cons"),
    env: await initial(T.env, "ra-env"), dref: mkE((oPR + 3 * nProbe) * 4, "ra-dref"), bind: await initial(bindAll, "ra-bind"), prox: await initial(T.prox, "ra-prox"), n0: await initial(T.n0, "ra-n0"),
    st: mkE(64, "ra-st"), incb: await initial(incb, "ra-incb"), grid: mkE(box.cells * 16, "ra-grid"), dprev: mkE(nPoints * 12, "ra-dprev"),
    sx: mkE(nS * 16, "ra-sx"), sxRest: await initial(restSoft, "ra-sx-rest"), stri: await initial(T.stri, "ra-stri"), edges: await initial(T.edges, "ra-edges"),
    voff: await initial(T.voff, "ra-voff"), vtri: await initial(T.vtri, "ra-vtri"), segok: await initial(segok, "ra-segok"),
    sel: mkE(16 * 65536, "ra-sel"), sst: mkE(32, "ra-sst"),
    tcnt: mkE(box.tcells * 4, "ra-tcnt"), toff: mkE((box.tcells + 1) * 4, "ra-toff"), tlist: mkE(nT * 27 * 4, "ra-tlist"), cst: mkE(32, "ra-cst"),
    bsum: mkE(Math.ceil(box.cells / 1024) * 4 + 16, "ra-bsum"), poff: mkE((box.cells + 1) * 4, "ra-poff"), pcur: mkE(box.cells * 4, "ra-pcur"), plist: mkE(nPoints * 16, "ra-plist"),
    bst: mkE(32, "ra-bst"), bur: mkE(nS * 4, "ra-bur"),
  };
  const bytes = Object.values(B).reduce((a, b) => a + b.size, 0);
  const prm = { ...DEFAULTS, ...params };
  // the offsets are solved for one set of solver numbers: the run must use the same ones
  const preMatches = pre.gz === prm.gz;
  const ub = (src) => device.createBuffer({ size: 512, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ra-cu" + src });
  const U = { main: ub("main"), rest: ub("rest") };
  const state = { awake: 0, nsub: 2, frameDt: 1 / 60 };
  function writeU() {
    for (const [key, buf] of Object.entries(U)) {
      const f = new Float32Array(128), u = new Uint32Array(f.buffer);   // RE: 64 -> 128 (p6, p7, p8)
      f.set(meta.origin.map(Math.fround), 0);
      f.set(box.lo, 4); f[7] = box.cs;
      u.set(box.n, 8); u[11] = box.cells;
      u.set(box.tn, 12); u[15] = box.tcells;
      f[16] = prm.charmHair; f[17] = prm.pinFade; f[18] = prm.stretchIters; f[19] = 1 / 120;
      f[20] = state.nsub; f[21] = prm.iters; f[22] = state.frameDt; f[23] = prm.damp;
      f[24] = prm.aBendAlong; f[25] = prm.aBendAcross; f[26] = prm.aTwist; f[27] = prm.aStretch;
      f[28] = prm.E0; f[29] = prm.E1; f[30] = prm.push; f[31] = prm.drag;
      u[32] = nPoints; u[33] = nS; u[34] = nT; u[35] = nE;
      u[36] = key === "rest" ? 0 : state.awake; u[37] = key === "rest" ? 0 : 1; u[38] = meta.nCons; u[39] = meta.nColors;
      u[40] = nProx; f[41] = prm.shape; f[42] = prm.tens;
      for (let i = 0; i < T.coff.length; i++) u[44 + i] = T.coff[i];
      f[58] = prm.aShear; f[59] = prm.charmLever;
      f[60] = prm.tOn; f[61] = prm.tCap; f[62] = prm.tMax; f[63] = prm.cDrag; u[64] = oProbe; u[65] = nProbe; u[66] = oList; u[67] = oN0; u[68] = prm.tEvery; u[69] = oPR; u[70] = prm.tFinal; u[71] = prm.jOn;   // RE
      f[72] = prm.pCap; f[73] = prm.vCap;   // RE repair (RE-4)
      device.queue.writeBuffer(buf, 0, f);
    }
  }
  writeU();
  const pipe = async (code, entry, label) => {
    const module = device.createShaderModule({ code, label });
    const info = await module.getCompilationInfo();
    const errs = info.messages.filter((m) => m.type === "error");
    if (errs.length) throw new Error(`${label}: ${errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join("; ")}`);
    return device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: entry }, label });
  };
  const fieldEntries = [rule.uBuf, rule.F.table, rule.F.coarse, rule.F.nodes];
  const bg = (p, list, g = 0) => device.createBindGroup({ layout: p.getBindGroupLayout(g), entries: list.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const stepCode = stepWGSL(rule,plan), selCode = selWGSL(rule);
  { (globalThis.__vdRuleMarks ||= []).push({ name: "cloth: before the pipelines", t: performance.now() }); }   // VD2
  const plP = {   // VD2: was 'const pl = {' with each pipeline awaited in turn; here all fifteen are asked for, then awaited together
    splat: pipe(WGSL_SPLAT, "cs_splat", "ra-splat"), splat0: pipe(WGSL_SPLAT0, "cs_splat", "ra-splat0"),   // QB: splat0   // VD2: asked for, not awaited here
    init: pipe(stepCode, "cs_init", "ra-init"), step: pipe(stepCode, "cs_step", "ra-step"),   // VD2: asked for, not awaited here
    bind: pipe(WGSL_BIND, "cs_bind", "ra-bind"), sel: pipe(selCode, "cs_sel", "ra-sel"),   // VD2: asked for, not awaited here
    tcount: pipe(WGSL_TGRID, "cs_tcount", "ra-tcount"), tscan: pipe(WGSL_TGRID, "cs_tscan", "ra-tscan"), tfill: pipe(WGSL_TGRID, "cs_tfill", "ra-tfill"),   // VD2: asked for, not awaited here
    cross: pipe(WGSL_CROSS, "cs_cross", "ra-cross"),   // VD2: asked for, not awaited here
    p1: pipe(WGSL_PSCAN, "cs_p1", "ra-p1"), p2: pipe(WGSL_PSCAN, "cs_p2", "ra-p2"), p3: pipe(WGSL_PSCAN, "cs_p3", "ra-p3"),   // VD2: asked for, not awaited here
    pfill: pipe(WGSL_PFILL, "cs_pfill", "ra-pfill"), buried: pipe(WGSL_BURIED, "cs_buried", "ra-buried"),   // VD2: asked for, not awaited here
  };   // VD2

  const pl={},ks=Object.keys(plP),waiting=Promise.all(ks.map(k=>plP[k]));
  waiting.catch(()=>{});
  let G;
  async function bindCloth(){
    const vs=await waiting;
    ks.forEach((k,i)=>{pl[k]=vs[i];});   // VD2
  { (globalThis.__vdRuleMarks ||= []).push({ name: "cloth: 15 pipelines made", t: performance.now() }); }   // VD2
  const stepList = (p) => [U.main, B.nrest, B.nx, B.nv, B.invm, B.cons, B.env, B.dref, B.grid, B.bind, B.prox, B.st, B.incb];
  G = {
    splat: bg(pl.splat, [U.main, restBuf, dispBuf, B.dprev, B.grid, dispBuf]),   // QB: dispBuf again (binding 5)
    splat0: bg(pl.splat0, [U.main, restBuf, dispBuf, B.dprev, B.grid]),   // QB: the original
    init: [bg(pl.init, stepList()), bg(pl.init, fieldEntries, 1)],
    step: [bg(pl.step, stepList()), bg(pl.step, fieldEntries, 1)],
    bind: bg(pl.bind, [U.main, B.nrest, B.nx, B.bind, B.n0, B.sx]),
    sel: [bg(pl.sel, [U.main, B.sx, B.bind, B.stri, B.edges, B.sel, B.sst]), bg(pl.sel, fieldEntries, 1)],
    p1: bg(pl.p1, [U.main, B.grid, B.bsum, B.poff]), p2: bg(pl.p2, [U.main, B.grid, B.bsum, B.poff]), p3: bg(pl.p3, [U.main, B.grid, B.bsum, B.poff]),
    pfill: bg(pl.pfill, [U.main, restBuf, dispBuf, B.poff, B.pcur, B.plist]),
  };
  for (const [src, sxb] of [["rest", B.sxRest], ["main", B.sx]]) {
    G["tcount_" + src] = bg(pl.tcount, [U.main, sxb, B.stri, B.tcnt, B.toff, B.tlist]);
    G["tscan_" + src] = bg(pl.tscan, [U.main, sxb, B.stri, B.tcnt, B.toff, B.tlist]);
    G["tfill_" + src] = bg(pl.tfill, [U.main, sxb, B.stri, B.tcnt, B.toff, B.tlist]);
    G["cross_" + src] = bg(pl.cross, [U.main, sxb, B.stri, B.toff, B.tlist, restBuf, dispBuf, B.segok, B.bind, B.cst]);
    G["buried_" + src] = bg(pl.buried, [U.main, sxb, B.stri, B.voff, B.vtri, B.poff, B.plist, B.bind, B.bst, B.bur]);
  }
  }
  if(!shareCloth)await bindCloth();
  const wgP = Math.ceil(nPoints / 256), gx = Math.min(wgP, 65535), gy = Math.ceil(wgP / 65535);
  const pass = (enc, label, p, groups, x, y = 1) => { const cp = enc.beginComputePass({ label }); cp.setPipeline(p); (Array.isArray(groups) ? groups : [groups]).forEach((g, i) => cp.setBindGroup(i, g)); cp.dispatchWorkgroups(x, y); cp.end(); };
  const api = {
    bindCloth:shareCloth ? bindCloth : null,
    meta, T, B, U, bytes, CLOTH_VERSION, params: prm, state, prestress: { sha256: pre.sha256, gz: pre.gz, matches: preMatches },
    set(o) { Object.assign(state, o); writeU(); },
    // the hair grid of the positions now in dispBuf (moves against dprev), then dprev <- dispBuf
    encodeSplat(enc) {
      enc.clearBuffer(B.grid);
      if (QB_FOLD.on) pass(enc, "ra_splat", pl.splat, G.splat, gx, gy);   // QB: the copy disp -> dprev is done inside ra_splat
      else { pass(enc, "ra_splat", pl.splat0, G.splat0, gx, gy); enc.copyBufferToBuffer(dispBuf, 0, B.dprev, 0, nPoints * 12); }   // QB: the original
    },
    setQbFold(on) { QB_FOLD.on = !!on; },   // QB step 4's switch (default on)
    get qbFold() { return QB_FOLD.on; },
    encodeInit(enc) { pass(enc, "ra_init", pl.init, G.init, 1); },
    encodeStep(enc) { enc.clearBuffer(B.st); pass(enc, "ra_step", pl.step, G.step, 1); },
    encodeBind(enc) { pass(enc, "ra_bind", pl.bind, G.bind, Math.ceil(nS / 64)); },
    encodeSel(enc) { device.queue.writeBuffer(B.sst, 0, new Uint32Array([0xffffffff, 0xffffffff, 0xffffffff, 0, 0, 0xffffffff, 0xffffffff, 0])); pass(enc, "ra_sel", pl.sel, G.sel, Math.ceil((nS + nE + nT) / 64)); },
    // the measures for one source of soft positions ("rest" = the ribbons held still, "main" = the cloth)
    encodeCross(enc, src) {
      enc.clearBuffer(B.tcnt); enc.clearBuffer(B.cst);
      pass(enc, "ra_tcount", pl.tcount, G["tcount_" + src], Math.ceil(nT / 64));
      pass(enc, "ra_tscan", pl.tscan, G["tscan_" + src], 1);
      pass(enc, "ra_tfill", pl.tfill, G["tfill_" + src], Math.ceil(nT / 64));
      pass(enc, "ra_cross", pl.cross, G["cross_" + src], gx, gy);
    },
    encodePointLists(enc) {
      const nb = Math.ceil(box.cells / 1024);
      pass(enc, "ra_p1", pl.p1, G.p1, nb); pass(enc, "ra_p2", pl.p2, G.p2, 1); pass(enc, "ra_p3", pl.p3, G.p3, nb);
      enc.clearBuffer(B.pcur);
      pass(enc, "ra_pfill", pl.pfill, G.pfill, gx, gy);
    },
    encodeBuried(enc, src) { enc.clearBuffer(B.bst); pass(enc, "ra_buried", pl.buried, G["buried_" + src], Math.ceil(nS / 64)); },
  };
  return api;
}
