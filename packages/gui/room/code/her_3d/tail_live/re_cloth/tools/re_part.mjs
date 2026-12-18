// RE COPY of rd_cloth/tools/rd_part.mjs (re_cloth/copies.json): re_cloth prep path; RE changes marked RE.
// JOB L3f, unit RD: the measuring kernels that are RD's own (own code). Nothing here writes a buffer of the page or of the cloth:
// they read the drawn fibres (restBuf + dispBuf, after the contact rule) and the cloth's soft positions (cloth.B.sx); the speed
// keeps its own copy of last frame's displacement (B.dlast).
//
// THE TIE IN ROOM COORDINATES (cs_tiepos): tpos[g] = co32[g] + (sx[i] - xr[i]) for every soft vertex g = soft_idx[i]; every other
//   vertex of the tie is co32 (written once). Asleep the cloth writes sx = xr exactly (the flag), so tpos = co32 bit for bit;
//   spos[i] = tpos[soft_idx[i]] (the soft vertices alone, read back for the exact tests). Counted per frame: frozen soft vertices
//   (mode 1, u < 0: above the pin rows) whose sx differs from xr in any bit (must be 0), and tie vertices outside the soft list
//   whose tpos differs from co32 (must be 0; nothing writes them).
//
// THE CROSSING COUNT FOR A MOVING CLOTH (C, every frame, drops no segment): the 14,570 triangles of the tie that are not T
//   (tb_tie/prep/soft_index.npy order: TB's soft parts), their vertices taken from tpos (src "cloth") or from TB's own crossing
//   grid's float32 table of the soft parts at rest (tb_tie/prep/xtri.f32, src "still"), all RELATIVE TO O = TB's crossing grid
//   origin (5.7392578125, 2.8984375, 1.0380859375: short mantissas, so p - O is exact in float32 for every p near the tie).
//   Every frame: each triangle's box (padded 50 um) is binned into a fixed grid of 4 mm cells (88 x 100 x 101 cells, lower corner
//   O + (-0.120, -0.104, -0.120) m: the soft parts at rest grown by at least 120 mm); a triangle whose box leaves the grid is
//   COUNTED (outside), never silently dropped; the lists are counted, scanned and filled every frame (capacity overflow counted).
//   Every drawn segment (b -> b + 1 inside a fibre) is clipped to the box of the cells that hold a triangle this frame and walked
//   cell by cell (Amanatides-Woo, as TB's tcount walk); every listed triangle is tested (Moller-Trumbore, closed: u, v >= 0,
//   u + v <= 1, 0 <= s <= 1, the same arithmetic as TB's); a hit counts in the cell whose stretch of the segment holds it (each
//   pair once). Counted: pairs per side and per place on the ribbon (bin 0 = the frozen rows above the pin and the bow seam,
//   1..22 = strip cell rows 0..21, 23 = charms and caps), segments with a hit per side, walks that ran out (cap 4096 cells).
//   WHY NOTHING IS DROPPED: a crossing point lies on a triangle, so inside the triangle's padded box, so inside a cell that lists
//   the triangle and inside the clip box; the walk visits every cell the segment passes inside the clip box (no cap was reached:
//   counted); outside, overflow and cap are counted per frame and gated at 0. Checked: (i) on TB's still triangles this walk and
//   TB's own (tb_part.mjs cs_xcount over TB's grid of the tie at rest) count the same pairs on every frame; (ii) the CPU's float64
//   count of the dumped segments (rd_cpu.mjs, its own grid) at the frames chosen before any result (plan/cpu_frames.json).
// THE DUMP for the CPU: every segment whose box meets either side's box of cells this frame (a crossing segment must), as
//   (b, a - O, e - O) float32 bits, and the 14,570 x 9 triangle coordinates (relative to O) of the frame.
// THE HAIR'S SPEED WHERE THE RIBBONS HANG: every drawn point within 10 mm of a soft VERTEX (the soft surface sampled at its
//   vertices, by a 5 mm grid of them; a point of the surface between vertices may be nearer than its vertices), its move since
//   the frame before (|d - d_last|, d_last = RD's copy of last frame's displacement): a histogram (0.01 mm bins to 100 mm)
//   and the largest.
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";

import { VF } from "../../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const H3 = VF.h3;
const TB = H3 + "/tail_live/tb_tie/prep";
const RDP = H3 + "/tail_live/re_cloth/prep";
export const O = [5.7392578125, 2.8984375, 1.0380859375];
export const GRID = { cell: 0.004, L: [-0.120, -0.104, -0.120], n: [88, 100, 101] };
export const SGRID = { cell: 0.005, L: [-0.120, -0.104, -0.120], n: [70, 80, 81] };
export const NBIN = 24;
export const NHB = 10000;   // speed histogram bins of 0.01 mm
export const ST = { outside: 0, listOver: 1, walkCap: 2, walked: 3, pairs: 4, segs0: 5, segs1: 6, segsAny: 7, dyn: 8, box0: 14, box1: 20, dumped: 26, hits: 27, pairs0: 28, pairs1: 29, frozenMoved: 30, stiffMoved: 31, sOutside: 32, sNear: 33, sMax: 34, sListOver: 35 };

const STRUCT = /* wgsl */ `
struct MU { O: vec4f, L: vec4f, n: vec4u, misc: vec4u, misc2: vec4u, f: vec4f, SL: vec4f, sn: vec4u, }
// misc: nTri, nPts, dump, dcap   misc2: hitDump, hcap, nSoft, nTie   f: cell, pad, scell, 0   sn: snx, sny, snz, scells
@group(0) @binding(0) var<uniform> mu: MU;
fn okeyU(f: f32) -> u32 { let u = bitcast<u32>(f); return select(u | 0x80000000u, ~u, (u & 0x80000000u) != 0u); }
`;

const WGSL_TIE = STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> sx: array<vec4f>;
@group(0) @binding(2) var<storage, read> bindv: array<f32>;
@group(0) @binding(3) var<storage, read> sidx: array<u32>;
@group(0) @binding(4) var<storage, read> co32: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> tpos: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> spos: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> mst: array<atomic<u32>, 64>;
@group(0) @binding(8) var<storage, read> isSoft: array<u32>;
@compute @workgroup_size(128) fn cs_tiepos(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= mu.misc2.z) { return; }
  let b = 16u * i;
  let xr = vec3f(bindv[b + 8u], bindv[b + 9u], bindv[b + 10u]);
  let s = sx[i].xyz;
  let g = sidx[i];
  let p = co32[g].xyz + (s - xr);
  tpos[g] = vec4f(p, 0.0);
  spos[i] = vec4f(p, 0.0);
  if (bindv[b + 1u] < 1.5 && bindv[b + 2u] < 0.0) {
    if (bitcast<u32>(s.x) != bitcast<u32>(xr.x) || bitcast<u32>(s.y) != bitcast<u32>(xr.y) || bitcast<u32>(s.z) != bitcast<u32>(xr.z)) { atomicAdd(&mst[30], 1u); }
  }
}
@compute @workgroup_size(128) fn cs_stiffchk(@builtin(global_invocation_id) gid: vec3u) {
  let g = gid.x;
  if (g >= mu.misc2.w) { return; }
  if (isSoft[g] != 0u) { return; }
  let a = tpos[g]; let c = co32[g];
  if (bitcast<u32>(a.x) != bitcast<u32>(c.x) || bitcast<u32>(a.y) != bitcast<u32>(c.y) || bitcast<u32>(a.z) != bitcast<u32>(c.z)) { atomicAdd(&mst[31], 1u); }
}`;

const WGSL_TRV = STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> tpos: array<vec4f>;
@group(0) @binding(2) var<storage, read> stv: array<u32>;
@group(0) @binding(3) var<storage, read_write> trv: array<f32>;
@compute @workgroup_size(128) fn cs_trv(@builtin(global_invocation_id) gid: vec3u) {
  let t = gid.x;
  if (t >= mu.misc.x) { return; }
  for (var k = 0u; k < 3u; k++) {
    let p = tpos[stv[3u * t + k]].xyz - mu.O.xyz;
    trv[9u * t + 3u * k] = p.x; trv[9u * t + 3u * k + 1u] = p.y; trv[9u * t + 3u * k + 2u] = p.z;
  }
}`;

const WGSL_GRID = STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> trv: array<f32>;
@group(0) @binding(2) var<storage, read> tbin: array<u32>;
@group(0) @binding(3) var<storage, read_write> gcnt: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> goff: array<u32>;
@group(0) @binding(5) var<storage, read_write> glist: array<u32>;
@group(0) @binding(6) var<storage, read_write> mst: array<atomic<u32>, 64>;
fn V(t: u32, k: u32) -> vec3f { let o = 9u * t + 3u * k; return vec3f(trv[o], trv[o + 1u], trv[o + 2u]); }
fn triBox(t: u32, flag: bool) -> array<vec3i, 2> {
  let a = V(t, 0u); let b = V(t, 1u); let c = V(t, 2u);
  let lo = min(a, min(b, c)) - vec3f(5e-5); let hi = max(a, max(b, c)) + vec3f(5e-5);
  let nn = vec3i(i32(mu.n.x), i32(mu.n.y), i32(mu.n.z));
  let l0 = vec3i(floor((lo - mu.L.xyz) / mu.f.x)); let h0 = vec3i(floor((hi - mu.L.xyz) / mu.f.x));
  if (flag && (any(l0 < vec3i(0)) || any(h0 >= nn))) { atomicAdd(&mst[0], 1u); }
  return array<vec3i, 2>(clamp(l0, vec3i(0), nn - vec3i(1)), clamp(h0, vec3i(0), nn - vec3i(1)));
}
fn cid(c: vec3i) -> u32 { return (u32(c.x) * mu.n.y + u32(c.y)) * mu.n.z + u32(c.z); }
@compute @workgroup_size(64) fn cs_gcount(@builtin(global_invocation_id) gid: vec3u) {
  let t = gid.x; if (t >= mu.misc.x) { return; }
  let r = triBox(t, true);
  for (var i = r[0].x; i <= r[1].x; i++) { for (var j = r[0].y; j <= r[1].y; j++) { for (var k = r[0].z; k <= r[1].z; k++) { atomicAdd(&gcnt[cid(vec3i(i, j, k))], 1u); } } }
  // the box of cells that hold a triangle (stored as 65535 - min and max + 1, so a cleared 0 means none), all and per side
  let side = tbin[t] / 32u;
  for (var q = 0; q < 3; q++) {
    atomicMax(&mst[8u + u32(q)], 65535u - u32(r[0][q])); atomicMax(&mst[11u + u32(q)], u32(r[1][q]) + 1u);
    atomicMax(&mst[14u + 6u * side + u32(q)], 65535u - u32(r[0][q])); atomicMax(&mst[17u + 6u * side + u32(q)], u32(r[1][q]) + 1u);
  }
}
var<workgroup> WS: array<u32, 256>;
@compute @workgroup_size(256) fn cs_gscan(@builtin(local_invocation_index) li: u32) {
  let n = mu.n.w; let per = (n + 255u) / 256u;
  let a = li * per; let b = min(n, a + per);
  var s = 0u; for (var i = a; i < b; i++) { s += atomicLoad(&gcnt[i]); }
  WS[li] = s; workgroupBarrier();
  if (li == 0u) { var acc = 0u; for (var i = 0u; i < 256u; i++) { let v = WS[i]; WS[i] = acc; acc += v; } goff[n] = acc; }
  workgroupBarrier();
  var acc = WS[li];
  for (var i = a; i < b; i++) { goff[i] = acc; acc += atomicLoad(&gcnt[i]); atomicStore(&gcnt[i], 0u); }
}
@compute @workgroup_size(64) fn cs_gfill(@builtin(global_invocation_id) gid: vec3u) {
  let t = gid.x; if (t >= mu.misc.x) { return; }
  let r = triBox(t, false);
  for (var i = r[0].x; i <= r[1].x; i++) { for (var j = r[0].y; j <= r[1].y; j++) { for (var k = r[0].z; k <= r[1].z; k++) {
    let c = cid(vec3i(i, j, k)); let slot = goff[c] + atomicAdd(&gcnt[c], 1u);
    if (slot < arrayLength(&glist)) { glist[slot] = t; } else { atomicAdd(&mst[1], 1u); } } } }
}`;

const WGSL_CROSS = STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> restLen: array<f32>;
@group(0) @binding(4) var<storage, read> trv: array<f32>;
@group(0) @binding(5) var<storage, read> tbin: array<u32>;
@group(0) @binding(6) var<storage, read> goff: array<u32>;
@group(0) @binding(7) var<storage, read> glist: array<u32>;
@group(0) @binding(8) var<storage, read_write> mst: array<atomic<u32>, 64>;
@group(0) @binding(9) var<storage, read_write> hist: array<atomic<u32>, 64>;
@group(0) @binding(10) var<storage, read_write> hitb: array<f32>;
@group(0) @binding(11) var<storage, read_write> dumpb: array<u32>;
fn V(t: u32, k: u32) -> vec3f { let o = 9u * t + 3u * k; return vec3f(trv[o], trv[o + 1u], trv[o + 2u]); }
fn Q(b: u32) -> vec3f { return vec3f(rest[3u * b] + disp[3u * b], rest[3u * b + 1u] + disp[3u * b + 1u], rest[3u * b + 2u] + disp[3u * b + 2u]) - mu.O.xyz; }
fn cellBox(base: u32) -> array<vec3f, 2> {
  let lo = vec3f(f32(65535u - atomicLoad(&mst[base])), f32(65535u - atomicLoad(&mst[base + 1u])), f32(65535u - atomicLoad(&mst[base + 2u])));
  let hi = vec3f(f32(atomicLoad(&mst[base + 3u])), f32(atomicLoad(&mst[base + 4u])), f32(atomicLoad(&mst[base + 5u])));
  return array<vec3f, 2>(mu.L.xyz + lo * mu.f.x, mu.L.xyz + hi * mu.f.x);
}
fn meets(qa: vec3f, qb: vec3f, bx: array<vec3f, 2>) -> bool {
  return all(max(qa, qb) >= bx[0]) && all(min(qa, qb) <= bx[1]);
}
@compute @workgroup_size(128) fn cs_mcross(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x + gid.y * 65535u * 128u;
  if (b >= mu.misc.y) { return; }
  if (restLen[b] <= 0.0) { return; }
  if (atomicLoad(&mst[11]) == 0u) { return; }   // no triangle binned
  let qa = Q(b); let qb = Q(b + 1u);
  if (mu.misc.z == 1u) {
    // the CPU's dump: every segment that meets either side's box of cells
    let b0 = cellBox(14u); let b1 = cellBox(20u);
    if ((atomicLoad(&mst[17]) > 0u && meets(qa, qb, b0)) || (atomicLoad(&mst[23]) > 0u && meets(qa, qb, b1))) {
      let k = atomicAdd(&mst[26], 1u);
      if (k < mu.misc.w) { let o = 7u * k; dumpb[o] = b; dumpb[o + 1u] = bitcast<u32>(qa.x); dumpb[o + 2u] = bitcast<u32>(qa.y); dumpb[o + 3u] = bitcast<u32>(qa.z); dumpb[o + 4u] = bitcast<u32>(qb.x); dumpb[o + 5u] = bitcast<u32>(qb.y); dumpb[o + 6u] = bitcast<u32>(qb.z); }
    }
  }
  let bx = cellBox(8u);
  let dv = qb - qa;
  var t0 = 0.0; var t1 = 1.0;
  for (var q = 0; q < 3; q++) {
    if (abs(dv[q]) < 1e-30) { if (qa[q] < bx[0][q] || qa[q] > bx[1][q]) { t1 = -1.0; } }
    else { let ta = (bx[0][q] - qa[q]) / dv[q]; let tb = (bx[1][q] - qa[q]) / dv[q]; t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb)); }
  }
  if (t0 > t1) { return; }
  atomicAdd(&mst[3], 1u);
  let nn = vec3i(i32(mu.n.x), i32(mu.n.y), i32(mu.n.z));
  let rel = qa - mu.L.xyz;
  var cur = clamp(vec3i(floor((rel + t0 * dv) / mu.f.x)), vec3i(0), nn - vec3i(1));
  let stp = vec3i(sign(dv));
  let ad = max(abs(dv), vec3f(1e-30));
  let tDelta = mu.f.x / ad;
  var tNext = vec3f(0.0);
  for (var q = 0; q < 3; q++) {
    let edge = (f32(cur[q]) + select(0.0, 1.0, dv[q] > 0.0)) * mu.f.x;
    tNext[q] = select(1e30, (edge - rel[q]) / dv[q], abs(dv[q]) > 1e-30);
  }
  var tPrevB = -1e30;
  var n0 = 0u; var n1 = 0u;
  var done = false;
  for (var it = 0u; it < 4096u; it++) {
    let tExit = min(tNext.x, min(tNext.y, tNext.z));
    let last = tExit > t1;
    let tHi = select(tExit, 1e30, last);
    let c = (u32(cur.x) * mu.n.y + u32(cur.y)) * mu.n.z + u32(cur.z);
    for (var k = goff[c]; k < goff[c + 1u]; k++) {
      let t = glist[k];
      let A = V(t, 0u); let e1 = V(t, 1u) - A; let e2 = V(t, 2u) - A;
      let pv = cross(dv, e2); let det = dot(e1, pv);
      if (abs(det) < 1e-30) { continue; }
      let inv = 1.0 / det; let tv = qa - A;
      let u = dot(tv, pv) * inv; if (u < 0.0 || u > 1.0) { continue; }
      let qv = cross(tv, e1); let v = dot(dv, qv) * inv; if (v < 0.0 || u + v > 1.0) { continue; }
      let tt = dot(e2, qv) * inv;
      if (tt < 0.0 || tt > 1.0 || tt < tPrevB || tt >= tHi) { continue; }
      let tb = tbin[t]; let side = tb / 32u;
      atomicAdd(&hist[tb], 1u);
      if (side == 0u) { n0++; } else { n1++; }
      if (mu.misc2.x == 1u) {
        let h = atomicAdd(&mst[27], 1u);
        if (h < mu.misc2.y) { let p = qa + tt * dv; let o = 6u * h; hitb[o] = bitcast<f32>(b); hitb[o + 1u] = bitcast<f32>(t); hitb[o + 2u] = p.x; hitb[o + 3u] = p.y; hitb[o + 4u] = p.z; hitb[o + 5u] = tt; }
      }
    }
    if (last) { done = true; break; }
    tPrevB = tExit;
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { cur.x += stp.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { cur.y += stp.y; tNext.y += tDelta.y; }
    else { cur.z += stp.z; tNext.z += tDelta.z; }
    if (any(cur < vec3i(0)) || any(cur >= nn)) { done = true; break; }
  }
  if (!done) { atomicAdd(&mst[2], 1u); }
  if (n0 + n1 > 0u) { atomicAdd(&mst[4], n0 + n1); atomicAdd(&mst[7], 1u); }
  if (n0 > 0u) { atomicAdd(&mst[28], n0); atomicAdd(&mst[5], 1u); }
  if (n1 > 0u) { atomicAdd(&mst[29], n1); atomicAdd(&mst[6], 1u); }
}`;

const WGSL_SPEED = STRUCT + /* wgsl */ `
@group(0) @binding(1) var<storage, read> spos: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> scnt: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> soff: array<u32>;
@group(0) @binding(4) var<storage, read_write> slist: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> mst: array<atomic<u32>, 64>;
@group(0) @binding(6) var<storage, read> rest: array<f32>;
@group(0) @binding(7) var<storage, read> disp: array<f32>;
@group(0) @binding(8) var<storage, read> dprev: array<f32>;
@group(0) @binding(9) var<storage, read_write> shist: array<atomic<u32>>;
fn scell(q: vec3f) -> i32 {
  let g = vec3i(floor((q - mu.SL.xyz) / mu.f.z));
  if (any(g < vec3i(0)) || g.x >= i32(mu.sn.x) || g.y >= i32(mu.sn.y) || g.z >= i32(mu.sn.z)) { return -1; }
  return i32((u32(g.x) * mu.sn.y + u32(g.y)) * mu.sn.z + u32(g.z));
}
@compute @workgroup_size(128) fn cs_scount(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= mu.misc2.z) { return; }
  let c = scell(spos[i].xyz - mu.O.xyz);
  if (c < 0) { atomicAdd(&mst[32], 1u); return; }
  atomicAdd(&scnt[u32(c)], 1u);
}
var<workgroup> WS: array<u32, 256>;
@compute @workgroup_size(256) fn cs_sscan(@builtin(local_invocation_index) li: u32) {
  let n = mu.sn.w; let per = (n + 255u) / 256u;
  let a = li * per; let b = min(n, a + per);
  var s = 0u; for (var i = a; i < b; i++) { s += atomicLoad(&scnt[i]); }
  WS[li] = s; workgroupBarrier();
  if (li == 0u) { var acc = 0u; for (var i = 0u; i < 256u; i++) { let v = WS[i]; WS[i] = acc; acc += v; } soff[n] = acc; }
  workgroupBarrier();
  var acc = WS[li];
  for (var i = a; i < b; i++) { soff[i] = acc; acc += atomicLoad(&scnt[i]); atomicStore(&scnt[i], 0u); }
}
@compute @workgroup_size(128) fn cs_sfill(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= mu.misc2.z) { return; }
  let q = spos[i].xyz - mu.O.xyz;
  let c = scell(q);
  if (c < 0) { return; }
  let slot = soff[u32(c)] + atomicAdd(&scnt[u32(c)], 1u);
  if (slot < arrayLength(&slist)) { slist[slot] = vec4f(q, 0.0); } else { atomicAdd(&mst[35], 1u); }
}
@compute @workgroup_size(128) fn cs_speed(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x + gid.y * 65535u * 128u;
  if (b >= mu.misc.y + 1u) { return; }
  let p = vec3f(rest[3u * b] + disp[3u * b], rest[3u * b + 1u] + disp[3u * b + 1u], rest[3u * b + 2u] + disp[3u * b + 2u]);
  let q = p - mu.O.xyz;
  let g = vec3i(floor((q - mu.SL.xyz) / mu.f.z));
  let sn = vec3i(i32(mu.sn.x), i32(mu.sn.y), i32(mu.sn.z));
  if (any(g < vec3i(-2)) || any(g >= sn + vec3i(2))) { return; }
  var near = false;
  for (var i = max(g.x - 2, 0); i <= min(g.x + 2, sn.x - 1) && !near; i++) {
    for (var j = max(g.y - 2, 0); j <= min(g.y + 2, sn.y - 1) && !near; j++) {
      for (var k = max(g.z - 2, 0); k <= min(g.z + 2, sn.z - 1) && !near; k++) {
        let c = (u32(i) * mu.sn.y + u32(j)) * mu.sn.z + u32(k);
        for (var s = soff[c]; s < soff[c + 1u]; s++) { let d = slist[s].xyz - q; if (dot(d, d) <= 1e-4) { near = true; break; } }
      }
    }
  }
  if (!near) { return; }
  let pp = vec3f(rest[3u * b] + dprev[3u * b], rest[3u * b + 1u] + dprev[3u * b + 1u], rest[3u * b + 2u] + dprev[3u * b + 2u]);
  let mv = length(p - pp);
  atomicAdd(&mst[33], 1u);
  atomicMax(&mst[34], bitcast<u32>(mv));
  atomicAdd(&shist[min(u32(mv * 1e5), ${NHB - 1}u)], 1u);
}`;

async function readBin(path, T) { const b = (await window.runner.read(path)).slice(); return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT); }

export async function createRD(device, { cloth, restBuf, dispBuf, restLenBuf, nPoints, errors, dcap = 1 << 21, hcap = 1 << 18 }) {
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 16) * 16), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const mkE = (size, label) => device.createBuffer({ size: Math.max(16, Math.ceil(size / 16) * 16), usage: SB, label });
  const meta = JSON.parse(new TextDecoder().decode(await window.runner.read(RDP + "/count.json")));
  const co32 = await readBin(RDP + "/tie_co32.f32", Float32Array);   // nTie x 4 (w = 0)
  const stv = await readBin(RDP + "/cnt_tris.u32", Uint32Array);      // nTri x 3 global vertex ids (TB's soft order)
  const tbin = await readBin(RDP + "/cnt_bin.u32", Uint32Array);      // side * 32 + bin
  const isSoft = await readBin(RDP + "/tie_issoft.u32", Uint32Array);
  const xtri = await readBin(TB + "/xtri.f32", Float32Array);         // TB's crossing table: T then the soft parts, relative to O
  const tg = JSON.parse(new TextDecoder().decode(await window.runner.read(TB + "/tdata.json")));
  const nTieT = tg.cross.nT, nTri = tg.cross.nS;
  if (nTri !== stv.length / 3 || nTri !== meta.nTri) throw new Error("RD: soft triangle count");
  if (tg.cross.O.some((v, i) => v !== O[i])) throw new Error("RD: O is not TB's crossing origin");
  const xsoft = xtri.slice(nTieT * 9, (nTieT + nTri) * 9);
  const nTie = co32.length / 4, nS = cloth.meta.nSoft;
  const softIdx = cloth.T.soft_idx;
  const gcells = GRID.n[0] * GRID.n[1] * GRID.n[2], scells = SGRID.n[0] * SGRID.n[1] * SGRID.n[2];
  const B = {
    co32: mk(co32, "rd-co32"), tpos: mk(co32, "rd-tpos"), spos: mkE(nS * 16, "rd-spos"), sidx: mk(softIdx, "rd-sidx"), isSoft: mk(isSoft, "rd-issoft"),
    stv: mk(stv, "rd-stv"), tbin: mk(tbin, "rd-tbin"), trvC: mkE(nTri * 36, "rd-trv-cloth"), trvS: mk(xsoft, "rd-trv-still"),
    gcnt: mkE(gcells * 4, "rd-gcnt"), goff: mkE((gcells + 1) * 4, "rd-goff"), glist: mkE(nTri * 64 * 4, "rd-glist"),
    mst: mkE(256, "rd-mst"), hist: mkE(256, "rd-hist"), hitb: mkE(hcap * 24, "rd-hits"), dump: mkE(dcap * 28, "rd-dump"),
    scnt: mkE(scells * 4, "rd-scnt"), soff: mkE((scells + 1) * 4, "rd-soff"), slist: mkE(nS * 16, "rd-slist"), shist: mkE(NHB * 4, "rd-shist"),
    dlast: mkE(nPoints * 12, "rd-dlast"),   // the drawn displacement of the frame before (RD's own copy, for the speed)
  };
  const bytes = Object.values(B).reduce((a, b) => a + b.size, 0);
  const uBuf = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "rd-mu" });
  let st = { dump: 0, hitDump: 0 };
  const writeU = () => {
    const a = new ArrayBuffer(128), f = new Float32Array(a), u = new Uint32Array(a);
    f.set([...O, 0], 0); f.set([...GRID.L, 0], 4); u.set([...GRID.n, gcells], 8);
    u.set([nTri, nPoints - 1, st.dump, dcap], 12); u.set([st.hitDump, hcap, nS, nTie], 16);
    f.set([GRID.cell, 0, SGRID.cell, 0], 20); f.set([...SGRID.L, 0], 24); u.set([...SGRID.n, scells], 28);
    device.queue.writeBuffer(uBuf, 0, a);
  };
  writeU();
  device.pushErrorScope("validation");
  const mod = async (code, label) => { const m = device.createShaderModule({ code, label }); const ci = await m.getCompilationInfo(); for (const x of ci.messages) if (x.type === "error") errors.push({ source: "compilation", pass: label, message: x.message, line: x.lineNum }); return m; };
  const mT = await mod(WGSL_TIE, "rd_tie"), mV = await mod(WGSL_TRV, "rd_trv"), mG = await mod(WGSL_GRID, "rd_grid"), mC = await mod(WGSL_CROSS, "rd_cross"), mS = await mod(WGSL_SPEED, "rd_speed");
  const P = (m, e) => device.createComputePipelineAsync({   /* VK: async (VK1) */ layout: "auto", compute: { module: m, entryPoint: e } });
  const pl = { tie: await P(mT, "cs_tiepos"), stiff: await P(mT, "cs_stiffchk"), trv: await P(mV, "cs_trv"), gcount: await P(mG, "cs_gcount"), gscan: await P(mG, "cs_gscan"), gfill: await P(mG, "cs_gfill"), cross: await P(mC, "cs_mcross"),   // VK: async (VK1)
    scount: await P(mS, "cs_scount"), sscan: await P(mS, "cs_sscan"), sfill: await P(mS, "cs_sfill"), speed: await P(mS, "cs_speed") };   // VK: async (VK1)
  const bg = (p, pairs) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: pairs.map(([i, b]) => ({ binding: i, resource: { buffer: b } })) });
  const G = {
    tie: bg(pl.tie, [[0, uBuf], [1, cloth.B.sx], [2, cloth.B.bind], [3, B.sidx], [4, B.co32], [5, B.tpos], [6, B.spos], [7, B.mst]]),
    stiff: bg(pl.stiff, [[0, uBuf], [4, B.co32], [5, B.tpos], [7, B.mst], [8, B.isSoft]]),
    trv: bg(pl.trv, [[0, uBuf], [1, B.tpos], [2, B.stv], [3, B.trvC]]),
    scount: bg(pl.scount, [[0, uBuf], [1, B.spos], [2, B.scnt], [5, B.mst]]), sscan: bg(pl.sscan, [[0, uBuf], [2, B.scnt], [3, B.soff]]),
    sfill: bg(pl.sfill, [[0, uBuf], [1, B.spos], [2, B.scnt], [3, B.soff], [4, B.slist], [5, B.mst]]),
    speed: bg(pl.speed, [[0, uBuf], [3, B.soff], [4, B.slist], [5, B.mst], [6, restBuf], [7, dispBuf], [8, B.dlast], [9, B.shist]]),
  };
  for (const [src, trv] of [["cloth", B.trvC], ["still", B.trvS]]) {
    G["gcount_" + src] = bg(pl.gcount, [[0, uBuf], [1, trv], [2, B.tbin], [3, B.gcnt], [6, B.mst]]);
    G["gscan_" + src] = bg(pl.gscan, [[0, uBuf], [3, B.gcnt], [4, B.goff]]);
    G["gfill_" + src] = bg(pl.gfill, [[0, uBuf], [1, trv], [3, B.gcnt], [4, B.goff], [5, B.glist], [6, B.mst]]);
    G["cross_" + src] = bg(pl.cross, [[0, uBuf], [1, restBuf], [2, dispBuf], [3, restLenBuf], [4, trv], [5, B.tbin], [6, B.goff], [7, B.glist], [8, B.mst], [9, B.hist], [10, B.hitb], [11, B.dump]]);
  }
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope", pass: "rd_part", message: String(e.message) });
  const wgS = Math.ceil(nPoints / 128), sx = Math.min(wgS, 65535), sy = Math.ceil(wgS / 65535);
  const pass = (enc, label, p, g, x, y = 1) => { const cp = enc.beginComputePass({ label }); cp.setPipeline(p); cp.setBindGroup(0, g); cp.dispatchWorkgroups(x, y); cp.end(); };
  return {
    B, bytes, nTri, nTie, meta, uBuf, tbinHost: tbin,
    set(o) { st = { ...st, ...o }; writeU(); },
    // the tie in room coordinates (after the cloth's bind) and the frozen / stiff checks; clears the counters of the frame
    encodeTie(enc) { enc.clearBuffer(B.mst); pass(enc, "rd_tiepos", pl.tie, G.tie, Math.ceil(nS / 128)); pass(enc, "rd_stiffchk", pl.stiff, G.stiff, Math.ceil(nTie / 128)); },
    // C for src "cloth" (tpos) or "still" (TB's table); clears the count's own counters (mst 0..29) and the histogram
    encodeCount(enc, src) {
      // FIX (found by the CPU check): the cells' counts are cleared first. Without it, the fill's cursors (gcnt = the counts after the
      // fill) were added to the next count, every cell got twice its slots, the second half held stale triangle ids of the count
      // before, and a stale id that was also rightly listed in the cell was tested twice: an OVER-count of pairs (never a drop),
      // GPU 3 against CPU 2 on 7 of 686 checked frames (gates/cross60_bug1.json, gates/cpu_diag2.json).
      enc.clearBuffer(B.gcnt);
      enc.clearBuffer(B.hist); enc.clearBuffer(B.mst, 0, 120);
      if (src === "cloth") pass(enc, "rd_trv", pl.trv, G.trv, Math.ceil(nTri / 128));
      pass(enc, "rd_gcount", pl.gcount, G["gcount_" + src], Math.ceil(nTri / 64));
      pass(enc, "rd_gscan", pl.gscan, G["gscan_" + src], 1);
      pass(enc, "rd_gfill", pl.gfill, G["gfill_" + src], Math.ceil(nTri / 64));
      pass(enc, "rd_cross", pl.cross, G["cross_" + src], sx, sy);
    },
    // the hair's move near the soft vertices of this frame (after encodeTie); then dlast <- this frame's displacement
    encodeSpeed(enc) {
      enc.clearBuffer(B.shist); enc.clearBuffer(B.scnt);
      pass(enc, "rd_scount", pl.scount, G.scount, Math.ceil(nS / 128)); pass(enc, "rd_sscan", pl.sscan, G.sscan, 1);
      pass(enc, "rd_sfill", pl.sfill, G.sfill, Math.ceil(nS / 128)); pass(enc, "rd_speed", pl.speed, G.speed, sx, sy);
      enc.copyBufferToBuffer(dispBuf, 0, B.dlast, 0, nPoints * 12);
    },
    resetLast(enc) { enc.clearBuffer(B.dlast); },
  };
}

// the counters of one count, from a read-back of mst (64 u32) and hist (64 u32)
export function countRow(m, h) {
  const box = (b) => (m[b + 3] ? { lo: [65535 - m[b], 65535 - m[b + 1], 65535 - m[b + 2]], hi: [m[b + 3], m[b + 4], m[b + 5]] } : null);
  return { pairs: m[4], pairsSide: [m[28], m[29]], segsSide: [m[5], m[6]], segs: m[7], outside: m[0], listOver: m[1], walkCap: m[2], walked: m[3],
    dumped: m[26], hits: m[27], bins: [Array.from(h.subarray(0, NBIN)), Array.from(h.subarray(32, 32 + NBIN))], dyn: box(8) };
}
