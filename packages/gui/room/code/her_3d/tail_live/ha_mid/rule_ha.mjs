// JOB L3c4, unit HA: A CHANGED COPY of eb_motion/chain/rule_gpu.mjs (sha256 ef30ba6d..., ha_mid/copies.json). Everything
// of EB's rule below is kept as it was (the level pass, the point pass with the crossing guard, the sweeps; with K = 0 the
// output is EB's bit for bit). ADDED, after EB's lambdas (per point, the guard, the sweeps):
//
// THE FIBRE BETWEEN ITS POINTS (HA). A drawn segment b -> b+1 has interior places u (K = 1: u = 1/2; K = 3: u = 1/4,
//   1/2, 3/4). With the segment's two lambdas the place is at
//       P(l_b, l_b+1) = (1 - u)(rest_b + l_b d_b) + u (rest_b+1 + l_b+1 d_b+1)          (l >= 1 means d itself, as d')
//   its rest place is rp = (1 - u) rest_b + u rest_b+1 and its level plev = min(s_U(rp), m) (a setup pass, once, as a
//   point's level). A place PASSES at (l_b, l_b+1) when
//       (a) s_U(P) - plev >= 0 in the field (skipped, as passing, when |P - rp| sqrt3 <= s_U(rp) - plev and the place is
//           not guarded: the field cannot fall below its level that close), and
//       (b) THE CROSSING GUARD'S QUESTION, asked of the place as of a point (ha_mid/prep/guard_pl.f32, made exactly as
//           guard_pt.f32 from B's exact distance at the rest place): a place resting outside B within 2.5 mm must not
//           cross B's triangles on the straight segment rp -> P; a place resting inside B within 4.5 mm must end out of
//           B (an odd number of crossings on rp -> P) or no deeper than at rest (exact distance to B's triangles).
//   Per fibre, one thread, root to tip, every segment whose ends are not both at rest, every place of it:
//       if the place fails at (l_b, l_b+1): lo = min, hi = max of the two;
//         if lo < hi and the place passes at (lo, lo): the larger lambda is lowered toward lo by bisection (nbis = 24
//           steps, the passing side kept) - "lower the larger toward the smaller, only as far as needed";
//         else both are lowered together to L = the place's own first hit on its own straight path rp + t dp,
//           dp = (1 - u) d_b + u d_b+1, t in [0, lo] (the point's march: steps max(g, gMin) / (sqrt3 x 1.0001 |dp|),
//           24 bisections, the clear side), then the point's crossing guard on that path: l_b = min(l_b, L),
//           l_b+1 = min(l_b+1, L). With l_b = l_b+1 = L the place lies on its own straight path from rp, cleared to L.
//       then EB's two sweeps (variant 1: l_b+1 <= l_b + delta and back, delta = c restLen / max(|d_b|, |d_b+1|)), and
//       a round goes root to tip, then tip to root, then the sweeps; rounds repeat until one changes nothing; at most
//       RMAX = 16 rounds. A place counts as failing only when its field margin is below -1 um (TOL), and the inside guard
//       allows 1 um over the rest depth: a value a bisection or its own path left must not fail again on rounding.
//   With l_b = l_b+1 the place is evaluated on its own straight path as placeFirst forms it, rp + l dp (the drawn place
//   differs from it by float rounding only): a value the place's own march cleared then passes again, so the rounds end
//   (before this, a coarse brick of the field made such values fail again by rounding and 1 to 4 fibres a frame ran into
//   the bound).
//   THE FALLBACK when the bound is hit (the fibre still changing after RMAX rounds): one common lambda for the whole
//       fibre, L = the smallest of its lambdas and of every moved place's first hit on its own path (each taken with the
//       L found so far as the end of its march); every point takes L. Every place then lies on its own straight path,
//       cleared to L, and the sweeps hold (all lambdas equal).
//   Only lowers: every write is a min with the current value, or a bisection value below it. Deterministic: one thread
//   per fibre, a fixed order, no atomics on lambdas (the counters in hstat are statistics only). At rest every d is 0,
//   no segment is visited, and d' = 0 as before.
//
// (EB's header follows unchanged.)
// JOB L3c2, unit EB: THE CONTACT RULE ON THE GPU, with her body and clothes in the solid. Own code: variant G of
// tail_contact/ca_limit/limit.mjs (limitFrame "G", firstHit, levels) rebuilt as compute passes, float32; the solid's
// field is the sparse field of build_field.mjs (per node f16 x 4: chair, W, B).
//
//   s_U(p) = min(chair(p), W(p), B(p))        (W left out when useW = 0: EB10)
//   level  = min(s_U(rest), m), m = 2 mm      (a setup pass, once)
//   (i)  per point: lambda = firstHit of s_U - level on the straight path rest -> rest + d (CA's sphere tracing: steps
//        max(g, gMin) / (sqrt 3 x 1.0001 x |d|), then 24 bisections, the clear side kept); lambda = 1 when the path
//        never comes below the level
//   (ii) per point: the whole path is marched; every stretch below the level is an interval [a, b] (a on the clear
//        side), caused by S when s_S = min(chair, W) is below the level at its first sample, else by B.
//        lambda0 = the entry of the first S interval (1 if none); if the end (t = 1) lies below the level in an
//        interval caused by B, lambda0 = min(lambda0, that interval's entry) ("held only if its skinned position is
//        inside B, at the last free place on its path"); B intervals before lambda0 are kept (at most KI = 4; with
//        more, lambda0 = the first interval's entry, as (i)) as places the point may not be put
//   then per fibre (both): variant G's two sweeps, root to tip and tip to root: lambda[b + 1] <= lambda[b] + delta,
//        lambda[b] <= lambda[b + 1] + delta, delta = c restLen / max(|d_b|, |d_b+1|), c = 0.2. In (ii) a lambda
//        lowered into a kept interval goes on down to that interval's entry, and the two sweeps repeat until nothing
//        changes (at most 8 rounds; then every point of the fibre takes min(lambda, its first entry) and the two
//        sweeps of (i) run once more).
//   THE CROSSING GUARD (added after the first sweep's exact check, both variants): the field cannot tell the sides of an
//        unsigned layer of her mesh (a sheet, or an inner layer no air reaches) apart, so a point resting within ~0.5 mm
//        of one could pass through it unseen. For every point that rests outside B within 2.5 mm of it, the straight
//        path rest -> rest + lambda d is tested against B's own triangles (listed per field brick, prep_blists.py); at
//        a crossing the point is held at the largest t before it whose exact distance to B is at least its level in B
//        (bisection). Still on its own straight path, before its own first crossing; nothing averaged, no normal used.
//        A point resting INSIDE B within 4.5 mm of its surface ends either out of B (an odd number of crossings on its
//        path) or no deeper than at rest; else it is held at the largest t (bisection) where one of the two holds.
//   d' = d where lambda >= 1 (the same float32 values), else lambda d. Every point stays on its own straight path
//   from rest; nothing is averaged; no normal is used; at rest d = 0 and d' = 0.
export const RULE_VERSION = "ha-rule-2-mid (eb-rule-2-guard + HA; one call site per test, a check pass)";
export const RMAX = 16, NBIS = 24;
export const KI = 4;

export const WGSL_FIELD = /* wgsl */ `
struct FU { lo: vec4f, n: vec4u, nb: vec4u, h: f32, m: f32, gMin: f32, useW: f32, c: f32, variant: f32, nPoints: f32, nFibres: f32, tSel: f32, pad0: f32, pad1: f32, pad2: f32, }
@group(0) @binding(0) var<uniform> fu: FU;
@group(0) @binding(1) var<storage, read> ftable: array<u32>;
@group(0) @binding(2) var<storage, read> fcoarse: array<vec2u>;
@group(0) @binding(3) var<storage, read> fnodes: array<vec2u>;
fn h4(v: vec2u) -> vec4f { return vec4f(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn nodeV(i: u32, j: u32, k: u32) -> vec4f {
  let b = ((i >> 2u) * fu.nb.y + (j >> 2u)) * fu.nb.z + (k >> 2u);
  let s = ftable[b] & 0x7fffffffu;
  return h4(fnodes[s * 64u + ((i & 3u) * 4u + (j & 3u)) * 4u + (k & 3u)]);
}
// (chair, W, B, 0) at p
fn fieldAt(p: vec3f) -> vec4f {
  let nm = vec3f(f32(fu.n.x - 1u), f32(fu.n.y - 1u), f32(fu.n.z - 1u));
  let g = clamp((p - fu.lo.xyz) / fu.h, vec3f(0.0), nm);
  let c = min(vec3u(floor(g)), vec3u(fu.n.x - 2u, fu.n.y - 2u, fu.n.z - 2u));
  let f = g - vec3f(c);
  let b = ((c.x >> 2u) * fu.nb.y + (c.y >> 2u)) * fu.nb.z + (c.z >> 2u);
  let t = ftable[b];
  if ((t & 0x80000000u) == 0u) { return h4(fcoarse[b]); }
  let v000 = nodeV(c.x, c.y, c.z); let v001 = nodeV(c.x, c.y, c.z + 1u);
  let v010 = nodeV(c.x, c.y + 1u, c.z); let v011 = nodeV(c.x, c.y + 1u, c.z + 1u);
  let v100 = nodeV(c.x + 1u, c.y, c.z); let v101 = nodeV(c.x + 1u, c.y, c.z + 1u);
  let v110 = nodeV(c.x + 1u, c.y + 1u, c.z); let v111 = nodeV(c.x + 1u, c.y + 1u, c.z + 1u);
  let c00 = v000 + f.z * (v001 - v000); let c01 = v010 + f.z * (v011 - v010);
  let c10 = v100 + f.z * (v101 - v100); let c11 = v110 + f.z * (v111 - v110);
  let c0 = c00 + f.y * (c01 - c00); let c1 = c10 + f.y * (c11 - c10);
  return c0 + f.x * (c1 - c0);
}
fn sS(v: vec4f) -> f32 { return select(v.x, min(v.x, v.y), fu.useW > 0.5); }
fn sU(v: vec4f) -> f32 { return min(sS(v), v.z); }
`;

const WGSL_LEVEL = WGSL_FIELD + /* wgsl */ `
@group(0) @binding(4) var<storage, read> rest: array<f32>;
@group(0) @binding(5) var<storage, read_write> lev: array<f32>;
@compute @workgroup_size(256) fn cs_level(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= u32(fu.nPoints)) { return; }
  let r = vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]);
  lev[b] = min(sU(fieldAt(r)), fu.m);
}`;

// per point: lambda (and, in (ii), the kept intervals). flags: 1 own hit (U), 2 the end below its level in B,
// 4 the path dips below its level in B while its end is free, 8 the end below in S, 16 march cap reached,
// 32 (ii) more than KI intervals (fell back to (i)), 64 (ii) S met inside a stretch below the level that B began,
// 128 the crossing guard held the point
const WGSL_POINT = WGSL_FIELD + /* wgsl */ `
@group(0) @binding(4) var<storage, read> rest: array<f32>;
@group(0) @binding(5) var<storage, read> lev: array<f32>;
@group(0) @binding(6) var<storage, read> dU: array<f32>;
@group(0) @binding(7) var<storage, read_write> lam: array<f32>;
@group(0) @binding(8) var<storage, read_write> ints: array<vec4f>;      // per point KI / 2 x (a0, b0, a1, b1)
@group(0) @binding(9) var<storage, read_write> pflag: array<u32>;
@group(0) @binding(10) var<storage, read> boff: array<u32>;
@group(0) @binding(11) var<storage, read> bidx: array<u32>;
@group(0) @binding(12) var<storage, read> btri: array<f32>;
@group(0) @binding(13) var<storage, read> guard: array<f32>;
const SQ3 = 1.7320508;
const BIG = 2.0;
fn brickId(c: vec3i) -> i32 {
  if (any(c < vec3i(0)) || c.x >= i32(fu.nb.x) || c.y >= i32(fu.nb.y) || c.z >= i32(fu.nb.z)) { return -1; }
  return (c.x * i32(fu.nb.y) + c.y) * i32(fu.nb.z) + c.z;
}
fn triV(t: u32, k: u32) -> vec3f { let o = t * 9u + k * 3u; return vec3f(btri[o], btri[o + 1u], btri[o + 2u]); }
// the segment q0 + t dv, t in (0, tmax], against B's triangles: the first t, or BIG (positions relative to the field's lo)
fn firstCross(q0: vec3f, dv: vec3f, tmax: f32) -> f32 {
  let BS = 4.0 * fu.h;
  var cur = vec3i(floor(q0 / BS));
  let stp = vec3i(sign(dv));
  let ad = max(abs(dv), vec3f(1e-30));
  let tDelta = BS / ad;
  var tNext = vec3f(0.0);
  for (var a = 0; a < 3; a++) {
    let edge = (f32(cur[a]) + select(0.0, 1.0, dv[a] > 0.0)) * BS;
    tNext[a] = select(BIG, (edge - q0[a]) / dv[a], abs(dv[a]) > 1e-30);
  }
  var best = BIG;
  for (var it = 0; it < 1024; it++) {
    let bid = brickId(cur);
    if (bid >= 0) {
      for (var k = boff[bid]; k < boff[bid + 1]; k++) {
        let t = bidx[k];
        let A = triV(t, 0u); let e1 = triV(t, 1u) - A; let e2 = triV(t, 2u) - A;
        let pv = cross(dv, e2); let det = dot(e1, pv);
        if (abs(det) < 1e-30) { continue; }
        let inv = 1.0 / det; let tv = q0 - A;
        let u = dot(tv, pv) * inv; if (u < 0.0 || u > 1.0) { continue; }
        let qv = cross(tv, e1); let v = dot(dv, qv) * inv; if (v < 0.0 || u + v > 1.0) { continue; }
        let tt = dot(e2, qv) * inv;
        if (tt > 0.0 && tt <= tmax && tt < best) { best = tt; }
      }
    }
    let tExit = min(tNext.x, min(tNext.y, tNext.z));
    if (best <= tExit || tExit > tmax) { break; }
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { cur.x += stp.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { cur.y += stp.y; tNext.y += tDelta.y; }
    else { cur.z += stp.z; tNext.z += tDelta.z; }
  }
  return best;
}
// how many of B's triangles the segment q0 + t dv, t in (0, tmax], passes through
fn countCross(q0: vec3f, dv: vec3f, tmax: f32) -> u32 {
  let BS = 4.0 * fu.h;
  var cur = vec3i(floor(q0 / BS));
  let stp = vec3i(sign(dv));
  let ad = max(abs(dv), vec3f(1e-30));
  let tDelta = BS / ad;
  var tNext = vec3f(0.0);
  var tPrevB = 0.0;
  for (var a = 0; a < 3; a++) {
    let edge = (f32(cur[a]) + select(0.0, 1.0, dv[a] > 0.0)) * BS;
    tNext[a] = select(BIG, (edge - q0[a]) / dv[a], abs(dv[a]) > 1e-30);
  }
  var n = 0u;
  for (var it = 0; it < 1024; it++) {
    let tExit = min(tNext.x, min(tNext.y, tNext.z));
    let bid = brickId(cur);
    if (bid >= 0) {
      for (var k = boff[bid]; k < boff[bid + 1]; k++) {
        let t = bidx[k];
        let A = triV(t, 0u); let e1 = triV(t, 1u) - A; let e2 = triV(t, 2u) - A;
        let pv = cross(dv, e2); let det = dot(e1, pv);
        if (abs(det) < 1e-30) { continue; }
        let inv = 1.0 / det; let tv = q0 - A;
        let u = dot(tv, pv) * inv; if (u < 0.0 || u > 1.0) { continue; }
        let qv = cross(tv, e1); let v = dot(dv, qv) * inv; if (v < 0.0 || u + v > 1.0) { continue; }
        let tt = dot(e2, qv) * inv;
        // counted once: in the brick whose stretch of the segment holds it
        if (tt > 0.0 && tt <= tmax && tt >= tPrevB && tt < tExit) { n++; }
      }
    }
    if (tExit > tmax) { break; }
    tPrevB = tExit;
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { cur.x += stp.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { cur.y += stp.y; tNext.y += tDelta.y; }
    else { cur.z += stp.z; tNext.z += tDelta.z; }
  }
  return n;
}
fn closestD2(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> f32 {
  let ab = b - a; let ac = c - a; let ap = p - a;
  let d1 = dot(ab, ap); let d2 = dot(ac, ap);
  if (d1 <= 0.0 && d2 <= 0.0) { return dot(ap, ap); }
  let bp = p - b; let d3 = dot(ab, bp); let d4 = dot(ac, bp);
  if (d3 >= 0.0 && d4 <= d3) { return dot(bp, bp); }
  let vc = d1 * d4 - d3 * d2;
  if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) { let q = a + (d1 / (d1 - d3)) * ab; return dot(p - q, p - q); }
  let cp = p - c; let d5 = dot(ab, cp); let d6 = dot(ac, cp);
  if (d6 >= 0.0 && d5 <= d6) { return dot(cp, cp); }
  let vb = d5 * d2 - d1 * d6;
  if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) { let q = a + (d2 / (d2 - d6)) * ac; return dot(p - q, p - q); }
  let va = d3 * d6 - d5 * d4;
  if (va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0) { let q = b + ((d4 - d3) / ((d4 - d3) + (d5 - d6))) * (c - b); return dot(p - q, p - q); }
  let den = 1.0 / (va + vb + vc);
  let q = a + ab * (vb * den) + ac * (vc * den);
  return dot(p - q, p - q);
}
// the exact distance to B's triangles from q (relative to lo), exact up to one brick (5 mm); 1.0 beyond
fn exactDB(q: vec3f) -> f32 {
  let BS = 4.0 * fu.h;
  let c0 = vec3i(floor(q / BS));
  var best = 1.0;
  for (var i = -1; i <= 1; i++) { for (var j = -1; j <= 1; j++) { for (var k = -1; k <= 1; k++) {
    let bid = brickId(c0 + vec3i(i, j, k));
    if (bid < 0) { continue; }
    for (var e = boff[bid]; e < boff[bid + 1]; e++) {
      let t = bidx[e];
      best = min(best, closestD2(q, triV(t, 0u), triV(t, 1u), triV(t, 2u)));
    }
  } } }
  return sqrt(best);
}
const MAXIT = 6000u;
@compute @workgroup_size(128) fn cs_point(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= u32(fu.nPoints)) { return; }
  let d = vec3f(dU[3u * b], dU[3u * b + 1u], dU[3u * b + 2u]);
  for (var q = 0u; q < ${KI / 2}u; q++) { ints[b * ${KI / 2}u + q] = vec4f(2.0); }
  if (d.x == 0.0 && d.y == 0.0 && d.z == 0.0) { lam[b] = 1.0; pflag[b] = 0u; return; }
  let r = vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]);
  let level = lev[b];
  let len = length(d);
  let vr = fieldAt(r);
  let g0 = sU(vr) - level;
  let clear = g0 - SQ3 * len >= 0.0;
  let k = 1.0 / (SQ3 * 1.0001 * len);
  var flags = 0u;
  // the march over [0, 1]; below-level stretches recorded (all of them in (ii); the first one in (i))
  var t = 0.0;
  var g = max(g0, 0.0);
  var gs = max(sS(vr) - level, 0.0);
  var below = false;
  var nI = 0u;
  var ia = array<f32, ${KI + 1}>(); var ib = array<f32, ${KI + 1}>(); var iS = array<bool, ${KI + 1}>();
  var first = 1.0;
  var firstSet = false;
  var tS = 1.0;
  var endB = false;
  var endS = false;
  var it = 0u;
  var tPrev = 0.0;
  loop {
    if (clear) { break; }
    it++;
    if (it > MAXIT) { flags |= 16u; break; }
    let step = max(min(abs(g), abs(gs)), fu.gMin) * k;
    tPrev = t;
    t = min(t + step, 1.0);
    let v = fieldAt(r + t * d);
    let gn = sU(v) - level;
    gs = sS(v) - level;
    if (below && gs < 0.0 && tS >= 1.0) { tS = ia[min(nI - 1u, ${KI}u)]; flags |= 64u; break; }   // S inside a stretch that B began: held at the stretch's entry
    if (!below && gn < 0.0) {
      // entry between tPrev (clear) and t: bisect, keep the clear side
      var a = tPrev; var bb = t;
      for (var s = 0; s < 24; s++) { let mm = 0.5 * (a + bb); if (sU(fieldAt(r + mm * d)) - level >= 0.0) { a = mm; } else { bb = mm; } }
      let vb = fieldAt(r + bb * d);
      let isS = sS(vb) - level < 0.0;
      if (!firstSet) { first = a; firstSet = true; }
      if (isS && tS >= 1.0) { tS = a; }
      if (nI < ${KI + 1}u) { ia[nI] = a; ib[nI] = 1.0; iS[nI] = isS; }
      nI++;
      below = true;
      if (fu.variant < 1.5) { break; }
      if (tS < 1.0) { break; }          // (ii): past an S hit nothing further matters
    } else if (below && gn >= 0.0) {
      // exit between tPrev (below) and t (clear): bisect, keep the clear side
      var a = tPrev; var bb = t;
      for (var s = 0; s < 24; s++) { let mm = 0.5 * (a + bb); if (sU(fieldAt(r + mm * d)) - level >= 0.0) { bb = mm; } else { a = mm; } }
      if (nI - 1u < ${KI + 1}u) { ib[nI - 1u] = bb; }
      below = false;
    }
    g = gn;
    if (t >= 1.0) {
      if (below) { endB = sU(v) - level < 0.0 && !(sS(v) - level < 0.0); endS = sS(v) - level < 0.0; }
      break;
    }
  }
  if (firstSet) { flags |= 1u; }
  if (endB) { flags |= 2u; }
  if (endS) { flags |= 8u; }
  var l = 1.0;
  if (fu.variant < 1.5) {
    if (firstSet) { l = first; }
    if ((flags & 16u) != 0u) { l = min(l, tPrev); }
  } else {
    l = tS;
    if (below && nI >= 1u && nI - 1u < ${KI + 1}u && !iS[nI - 1u]) { l = min(l, ia[nI - 1u]); }
    if ((flags & 16u) != 0u) { l = min(l, first); l = min(l, tPrev); }
    // the B intervals before l (the path crosses her and comes out free)
    var kept = 0u;
    var anyB = false;
    for (var q = 0u; q < min(nI, ${KI + 1}u); q++) {
      if (!iS[q] && ia[q] < l) {
        anyB = true;
        if (kept < ${KI}u) {
          let w = b * ${KI / 2}u + kept / 2u;
          var cur = ints[w];
          if ((kept & 1u) == 0u) { cur.x = ia[q]; cur.y = min(ib[q], l); } else { cur.z = ia[q]; cur.w = min(ib[q], l); }
          ints[w] = cur;
        }
        kept++;
      }
    }
    if (anyB) { flags |= 4u; }
    if (kept > ${KI}u || nI > ${KI + 1}u) { flags |= 32u; l = min(l, first); for (var q = 0u; q < ${KI / 2}u; q++) { ints[b * ${KI / 2}u + q] = vec4f(2.0); } }
  }
  // THE CROSSING GUARD (points that rest outside B within 2.5 mm of it, guard[b] = their exact rest distance): the
  // straight path rest -> rest + l d is tested against B's own triangles; at a crossing t_c, the point is held at the
  // largest t in [0, t_c) found by bisection whose exact distance to B is at least min(rest distance, m)
  let gd = guard[b];
  if (gd >= 0.0 && l > 0.0) {
    let q0 = r - fu.lo.xyz;
    let tc = firstCross(q0, d, l);
    if (tc < BIG) {
      let lv = min(gd, fu.m);
      var a = 0.0; var bb = tc;
      for (var s = 0; s < 24; s++) { let mm = 0.5 * (a + bb); if (exactDB(q0 + mm * d) >= lv) { a = mm; } else { bb = mm; } }
      l = min(l, a);
      flags |= 128u;
    }
  } else if (gd <= -10.0 && l > 0.0) {
    // a point resting inside B within 4.5 mm of its surface: at its end it is either out of B (an odd number of
    // crossings) or no deeper than at rest; else it is held at the largest t found by bisection where that holds
    let q0 = r - fu.lo.xyz;
    let dr = -gd - 10.0;
    let okEnd = (countCross(q0, d, l) % 2u) == 1u || exactDB(q0 + l * d) <= dr;
    if (!okEnd) {
      var a = 0.0; var bb = l;
      for (var s = 0; s < 24; s++) {
        let mm = 0.5 * (a + bb);
        if ((countCross(q0, d, mm) % 2u) == 1u || exactDB(q0 + mm * d) <= dr) { a = mm; } else { bb = mm; }
      }
      l = a;
      flags |= 128u;
    }
  }
  lam[b] = l;
  pflag[b] = flags;
}`;

// per fibre: the sweeps; then d'
const WGSL_SWEEP = /* wgsl */ `
struct SwU { nFibres: u32, variant: u32, pad0: u32, pad1: u32, c: f32, p0: f32, p1: f32, p2: f32, }
@group(0) @binding(0) var<uniform> wu: SwU;
@group(0) @binding(1) var<storage, read> off: array<u32>;
@group(0) @binding(2) var<storage, read> restLen: array<f32>;      // per point b: |rest[b + 1] - rest[b]| (the fibre's last point: 0)
@group(0) @binding(3) var<storage, read> dU: array<f32>;
@group(0) @binding(4) var<storage, read_write> lam: array<f32>;
@group(0) @binding(5) var<storage, read> ints: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> dOut: array<f32>;
@group(0) @binding(7) var<storage, read_write> fstat: array<atomic<u32>, 8>;   // 0 fibres held, 1 fibres that needed > 1 round, 2 fibres that fell back
fn dm(b: u32) -> f32 { return length(vec3f(dU[3u * b], dU[3u * b + 1u], dU[3u * b + 2u])); }
fn snap(b: u32, l: f32) -> f32 {
  var x = l;
  for (var q = 0u; q < ${KI / 2}u; q++) {
    let v = ints[b * ${KI / 2}u + q];
    if (x > v.x && x < v.y) { x = v.x; }
    if (x > v.z && x < v.w) { x = v.z; }
  }
  return x;
}
fn firstEntry(b: u32) -> f32 {
  var x = 1.0;
  for (var q = 0u; q < ${KI / 2}u; q++) { let v = ints[b * ${KI / 2}u + q]; x = min(x, min(v.x, v.z)); }
  return x;
}
fn sweeps(b0: u32, b1: u32, useSnap: bool) -> bool {
  var changed = false;
  for (var b = b0; b + 1u < b1; b++) {
    let mm = max(dm(b), dm(b + 1u));
    if (mm == 0.0) { continue; }
    let delta = wu.c * restLen[b] / mm;
    let cap = lam[b] + delta;
    if (lam[b + 1u] > cap) { var x = cap; if (useSnap) { x = snap(b + 1u, x); } lam[b + 1u] = x; changed = true; }
  }
  for (var q = b0; q + 1u < b1; q++) {
    let b = b1 - 2u - (q - b0);
    let mm = max(dm(b), dm(b + 1u));
    if (mm == 0.0) { continue; }
    let delta = wu.c * restLen[b] / mm;
    let cap = lam[b + 1u] + delta;
    if (lam[b] > cap) { var x = cap; if (useSnap) { x = snap(b, x); } lam[b] = x; changed = true; }
  }
  return changed;
}
@compute @workgroup_size(64) fn cs_sweep(@builtin(global_invocation_id) gid: vec3u) {
  let f = gid.x;
  if (f >= wu.nFibres) { return; }
  let b0 = off[f]; let b1 = off[f + 1u];
  var any = false;
  for (var b = b0; b < b1; b++) { if (lam[b] < 1.0) { any = true; break; } }
  if (any) {
    atomicAdd(&fstat[0], 1u);
    if (wu.variant == 1u) {
      _ = sweeps(b0, b1, false);
    } else {
      var rounds = 0u;
      loop {
        let ch = sweeps(b0, b1, true);
        rounds++;
        if (!ch || rounds >= 8u) { break; }
      }
      if (rounds > 1u) { atomicAdd(&fstat[1], 1u); }
      if (rounds >= 8u && sweeps(b0, b1, true)) {
        atomicAdd(&fstat[2], 1u);
        for (var b = b0; b < b1; b++) { lam[b] = min(lam[b], firstEntry(b)); }
        _ = sweeps(b0, b1, false);
      }
    }
  }
  if (wu.pad0 == 0u) {   // HA: with K > 0 the output is written by cs_ha after the addition (pad0 = 1)
  for (var b = b0; b < b1; b++) {
    let l = lam[b];
    if (l >= 1.0) { dOut[3u * b] = dU[3u * b]; dOut[3u * b + 1u] = dU[3u * b + 1u]; dOut[3u * b + 2u] = dU[3u * b + 2u]; }
    else { dOut[3u * b] = l * dU[3u * b]; dOut[3u * b + 1u] = l * dU[3u * b + 1u]; dOut[3u * b + 2u] = l * dU[3u * b + 2u]; }
  }
  }
}`;

// HA: the places' levels (once)
const WGSL_PLEV = WGSL_FIELD + /* wgsl */ `
@group(1) @binding(0) var<storage, read> rest: array<f32>;
@group(1) @binding(1) var<storage, read> restLen: array<f32>;
@group(1) @binding(2) var<storage, read_write> plevg: array<vec2f>;
fn R3(b: u32) -> vec3f { return vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); }
@compute @workgroup_size(256) fn cs_plev(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= u32(fu.nPoints)) { return; }
  for (var k = 0u; k < 3u; k++) {
    let i = 3u * b + k;
    if (restLen[b] <= 0.0) { plevg[i] = vec2f(0.0); continue; }
    let u = 0.25 * f32(k + 1u);
    let rp = (1.0 - u) * R3(b) + u * R3(b + 1u);
    let s = sU(fieldAt(rp));
    let lv = min(s, fu.m);
    plevg[i] = vec2f(lv, s - lv);
  }
}`;

// HA: the addition (per fibre); the guard's helpers are EB's own text (taken from WGSL_POINT below)
const BFUN = WGSL_POINT.slice(WGSL_POINT.indexOf("const SQ3"), WGSL_POINT.indexOf("const MAXIT"));
const WGSL_HA = WGSL_FIELD + /* wgsl */ `
struct HU { nFibres: u32, K: u32, rmax: u32, nbis: u32, c: f32, p0: f32, p1: f32, p2: f32, }
@group(1) @binding(0) var<uniform> hu: HU;
@group(1) @binding(1) var<storage, read> off: array<u32>;
@group(1) @binding(2) var<storage, read> restLen: array<f32>;
@group(1) @binding(3) var<storage, read> rest: array<f32>;
@group(1) @binding(4) var<storage, read> dU: array<f32>;
@group(1) @binding(5) var<storage, read_write> lam: array<f32>;
@group(1) @binding(6) var<storage, read> plevg: array<vec2f>;      // per place (level, s_U(rest place) - level)
@group(1) @binding(8) var<storage, read> pguard: array<f32>;
@group(1) @binding(9) var<storage, read> boff: array<u32>;
@group(1) @binding(10) var<storage, read> bidx: array<u32>;
@group(1) @binding(11) var<storage, read> btri: array<f32>;
@group(1) @binding(12) var<storage, read_write> dOut: array<f32>;
@group(1) @binding(13) var<storage, read_write> hstat: array<atomic<u32>, 16>;
@group(1) @binding(14) var<storage, read_write> fneed: array<atomic<u32>>;   // per fibre: a place fails at EB's lambdas
@group(1) @binding(15) var<storage, read> pfib: array<u32>;                  // per point: its fibre
` + BFUN + /* wgsl */ `
fn D3(b: u32) -> vec3f { return vec3f(dU[3u * b], dU[3u * b + 1u], dU[3u * b + 2u]); }
fn R3(b: u32) -> vec3f { return vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); }
fn isZero(v: vec3f) -> bool { return v.x == 0.0 && v.y == 0.0 && v.z == 0.0; }
fn uOf(k: u32) -> f32 { return 0.25 * f32(k + 1u); }
fn restPlace(b: u32, k: u32) -> vec3f { let u = uOf(k); return (1.0 - u) * R3(b) + u * R3(b + 1u); }
fn drawnAt(b: u32, l: f32) -> vec3f { let d = D3(b); if (l >= 1.0) { return R3(b) + d; } return R3(b) + l * d; }
fn placeAt(b: u32, k: u32, li: f32, lj: f32) -> vec3f { let u = uOf(k); return (1.0 - u) * drawnAt(b, li) + u * drawnAt(b + 1u, lj); }
const TOL = 1e-6;   // 1 um: a place re-tested at the value a bisection or its own path left it at must not fail on rounding
fn guarded(gd: f32) -> bool { return gd >= 0.0 || gd <= -10.0; }
fn placePass(b: u32, k: u32, li: f32, lj: f32) -> bool {
  let i = 3u * b + k;
  let rp = restPlace(b, k);
  // with one common lambda the place is taken on its own straight path, exactly as placeFirst forms it (the drawn place
  // differs from it by rounding only; a coarse brick of the field must not make a cleared value fail again)
  var P = placeAt(b, k, li, lj);
  if (li == lj) { let u = uOf(k); P = rp + li * ((1.0 - u) * D3(b) + u * D3(b + 1u)); }
  let dp = P - rp;
  let L = length(dp);
  if (L == 0.0) { return true; }
  let gd = pguard[i];
  let lg = plevg[i];
  if (!guarded(gd) && lg.y - SQ3 * L >= 0.0) { return true; }
  if (sU(fieldAt(P)) - lg.x < -TOL) { return false; }
  if (gd >= 0.0) {
    if (firstCross(rp - fu.lo.xyz, dp, 1.0) < BIG) { return false; }
  } else if (gd <= -10.0) {
    let q0 = rp - fu.lo.xyz;
    let dr = -gd - 10.0;
    if (!((countCross(q0, dp, 1.0) % 2u) == 1u || exactDB(P - fu.lo.xyz) <= dr + TOL)) { return false; }
  }
  return true;
}
// the place's own first hit on its own straight path rp + t dp, t in [0, lmax], then the point's guard on that path
fn placeFirst(b: u32, k: u32, lmax: f32) -> f32 {
  let i = 3u * b + k;
  let u = uOf(k);
  let r = restPlace(b, k);
  let d = (1.0 - u) * D3(b) + u * D3(b + 1u);
  let len = length(d);
  if (len == 0.0 || lmax <= 0.0) { return lmax; }
  let level = plevg[i].x;
  let kk = 1.0 / (SQ3 * 1.0001 * len);
  var g = max(sU(fieldAt(r)) - level, 0.0);
  var l = lmax;
  if (g - SQ3 * len * lmax < 0.0) {
    var t = 0.0;
    var tPrev = 0.0;
    var it = 0u;
    loop {
      it++;
      if (it > 6000u) { l = tPrev; atomicAdd(&hstat[15], 1u); break; }
      let step = max(abs(g), fu.gMin) * kk;
      tPrev = t;
      t = min(t + step, lmax);
      let gn = sU(fieldAt(r + t * d)) - level;
      if (gn < 0.0) {
        var a = tPrev; var bb = t;
        for (var s = 0; s < 24; s++) { let mm = 0.5 * (a + bb); if (sU(fieldAt(r + mm * d)) - level >= 0.0) { a = mm; } else { bb = mm; } }
        l = a;
        break;
      }
      g = gn;
      if (t >= lmax) { break; }
    }
  }
  let gd = pguard[i];
  if (gd >= 0.0 && l > 0.0) {
    let q0 = r - fu.lo.xyz;
    let tc = firstCross(q0, d, l);
    if (tc < BIG) {
      let lv = min(gd, fu.m);
      var a = 0.0; var bb = tc;
      for (var s = 0; s < 24; s++) { let mm = 0.5 * (a + bb); if (exactDB(q0 + mm * d) >= lv) { a = mm; } else { bb = mm; } }
      l = min(l, a);
    }
  } else if (gd <= -10.0 && l > 0.0) {
    let q0 = r - fu.lo.xyz;
    let dr = -gd - 10.0;
    let okEnd = (countCross(q0, d, l) % 2u) == 1u || exactDB(q0 + l * d) <= dr;
    if (!okEnd) {
      var a = 0.0; var bb = l;
      for (var s = 0; s < 24; s++) {
        let mm = 0.5 * (a + bb);
        if ((countCross(q0, d, mm) % 2u) == 1u || exactDB(q0 + mm * d) <= dr) { a = mm; } else { bb = mm; }
      }
      l = a;
    }
  }
  return l;
}
fn dmh(b: u32) -> f32 { return length(D3(b)); }
fn hsweeps(b0: u32, b1: u32) -> bool {
  var changed = false;
  for (var b = b0; b + 1u < b1; b++) {
    let mm = max(dmh(b), dmh(b + 1u));
    if (mm == 0.0) { continue; }
    let delta = hu.c * restLen[b] / mm;
    let cap = lam[b] + delta;
    if (lam[b + 1u] > cap) { lam[b + 1u] = cap; changed = true; }
  }
  for (var q = b0; q + 1u < b1; q++) {
    let b = b1 - 2u - (q - b0);
    let mm = max(dmh(b), dmh(b + 1u));
    if (mm == 0.0) { continue; }
    let delta = hu.c * restLen[b] / mm;
    let cap = lam[b + 1u] + delta;
    if (lam[b] > cap) { lam[b] = cap; changed = true; }
  }
  return changed;
}
fn placeK(q: u32) -> u32 { return select(q, 1u, hu.K == 1u); }
// one segment. mode 0: every place of it that fails is made to pass by lowering (returns the number of places that
// failed). mode 1 (the fallback): *Lp = min(*Lp, each moved place's own first hit with *Lp as the end of its march).
// Written with ONE call of placePass and ONE of placeFirst (the shader compilers inline every call; the 780M's ran out
// of memory on the version with eight); the tests and values are the same, in the same order:
//   stage 0: the place at (l_b, l_b+1); passes -> next place
//   stage 1: at (lo, lo) when hi > lo; passes -> stage 2, else stage 3
//   stage 2: NBIS bisections of the larger lambda in [lo, hi], the passing side kept
//   stage 3: both lambdas to min(l, the place's first hit on its own path, t in [0, lo])
fn fixSeg(b: u32, mode: u32, Lp: ptr<function, f32>) -> u32 {
  if (restLen[b] <= 0.0) { return 0u; }
  if (isZero(D3(b)) && isZero(D3(b + 1u))) { return 0u; }
  var n = 0u;
  for (var q = 0u; q < hu.K; q++) {
    let k = placeK(q);
    let li = min(lam[b], 1.0);
    let lj = min(lam[b + 1u], 1.0);
    let lo = min(li, lj);
    let hi = max(li, lj);
    var stage = select(0u, 3u, mode == 1u);
    var a = lo; var bb = hi; var s = 0u;
    loop {
      if (stage == 3u) {
        let L = placeFirst(b, k, select(lo, *Lp, mode == 1u));
        if (mode == 1u) { *Lp = min(*Lp, L); } else { lam[b] = min(lam[b], L); lam[b + 1u] = min(lam[b + 1u], L); }
        break;
      }
      var x = li; var y = lj; var mm = 0.0;
      if (stage == 1u) { x = lo; y = lo; }
      if (stage == 2u) { mm = 0.5 * (a + bb); if (lj > li) { y = mm; } else { x = mm; } }
      let ok = placePass(b, k, x, y);
      if (stage == 0u) {
        if (ok) { break; }
        n++;
        stage = select(3u, 1u, hi > lo);
      } else if (stage == 1u) {
        stage = select(3u, 2u, ok);
      } else {
        if (ok) { a = mm; } else { bb = mm; }
        s++;
        if (s >= hu.nbis) { if (lj > li) { lam[b + 1u] = min(lam[b + 1u], a); } else { lam[b] = min(lam[b], a); } break; }
      }
    }
  }
  return n;
}
// the check (per point b = segment b -> b+1): does any place fail at EB's lambdas? A fibre with none is left as EB made
// it (cs_ha's first round would change nothing: no place fails and EB's two sweeps already hold every bound)
@compute @workgroup_size(128) fn cs_hcheck(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= arrayLength(&pfib) || hu.K == 0u) { return; }
  if (restLen[b] <= 0.0) { return; }
  if (isZero(D3(b)) && isZero(D3(b + 1u))) { return; }
  let li = min(lam[b], 1.0);
  let lj = min(lam[b + 1u], 1.0);
  for (var q = 0u; q < hu.K; q++) {
    if (!placePass(b, placeK(q), li, lj)) { atomicOr(&fneed[pfib[b]], 1u); return; }
  }
}
@compute @workgroup_size(64) fn cs_ha(@builtin(global_invocation_id) gid: vec3u) {
  let f = gid.x;
  if (f >= hu.nFibres) { return; }
  let b0 = off[f]; let b1 = off[f + 1u];
  var moved = false;
  for (var b = b0; b < b1; b++) { if (!isZero(D3(b))) { moved = true; break; } }
  if (moved && hu.K > 0u && atomicLoad(&fneed[f]) != 0u) {
    var rounds = 0u;
    var fails = 0u;
    var mode = 0u;
    var L = 1.0;
    let nseg = b1 - b0 - 1u;
    loop {
      var ch = false;
      // mode 0: forward (root to tip), then backward (tip to root), so that a lowering travels both ways in a round;
      // mode 1 (the bound was hit): the fallback, root to tip, once
      if (mode == 1u) { for (var b = b0; b < b1; b++) { L = min(L, lam[b]); } }
      let steps = select(2u * nseg, nseg, mode == 1u);
      for (var st = 0u; st < steps; st++) {
        var b = b0 + st;
        if (st >= nseg) { b = b1 - 2u - (st - nseg); }
        let n = fixSeg(b, mode, &L);
        if (n > 0u) { ch = true; fails += n; }
      }
      if (mode == 1u) {
        for (var b = b0; b < b1; b++) { lam[b] = min(lam[b], L); }
        atomicAdd(&hstat[2], 1u);
        break;
      }
      if (hsweeps(b0, b1)) { ch = true; }
      rounds++;
      if (!ch) { break; }
      if (rounds >= hu.rmax) { mode = 1u; }
    }
    if (fails > 0u) { atomicAdd(&hstat[0], 1u); atomicAdd(&hstat[3], fails); }
    atomicMax(&hstat[1], rounds);
    if (rounds > 1u) { atomicAdd(&hstat[4], 1u); }
    atomicAdd(&hstat[5 + min(rounds, 9u)], 1u);
  } else if (moved && hu.K > 0u) {
    // not flagged: as one round that changed nothing (statistics only)
    atomicMax(&hstat[1], 1u);
    atomicAdd(&hstat[6], 1u);
  }
  for (var b = b0; b < b1; b++) {
    let l = lam[b];
    if (l >= 1.0) { dOut[3u * b] = dU[3u * b]; dOut[3u * b + 1u] = dU[3u * b + 1u]; dOut[3u * b + 2u] = dU[3u * b + 2u]; }
    else { dOut[3u * b] = l * dU[3u * b]; dOut[3u * b + 1u] = l * dU[3u * b + 1u]; dOut[3u * b + 2u] = l * dU[3u * b + 2u]; }
  }
}`;

export async function createRuleGPU(device, { field, restBuf, dUBuf, dOutBuf, offBuf, restLen, nPoints, nFibres, errors = [], m = 0.002, gMin = 2.5e-4, c = 0.2, placeGuard = null, K = 0, offBufData = null }) {   // HA: placeGuard (N x 3, guard_pl.f32), K
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  // the table with the core flag in bit 31; non-stored bricks 0x7fffffff
  const tab = new Uint32Array(field.table.length);
  for (let i = 0; i < tab.length; i++) tab[i] = (field.table[i] < 0 ? 0x7fffffff : field.table[i]) | (field.core[i] ? 0x80000000 : 0);
  const F = {
    table: mk(tab, "eb-ftable"), coarse: mk(field.coarse, "eb-fcoarse"), nodes: mk(field.nodes, "eb-fnodes"),
    lev: device.createBuffer({ size: nPoints * 4, usage: SB, label: "eb-lev" }),
    lam: device.createBuffer({ size: nPoints * 4, usage: SB, label: "eb-lam" }),
    ints: device.createBuffer({ size: nPoints * (KI / 2) * 16, usage: SB, label: "eb-ints" }),
    pflag: device.createBuffer({ size: nPoints * 4, usage: SB, label: "eb-pflag" }),
    restLen: mk(restLen, "eb-restlen"),
    fstat: device.createBuffer({ size: 32, usage: SB, label: "eb-fstat" }),
    boff: mk(field.blist.off, "eb-boff"), bidx: mk(field.blist.idx, "eb-bidx"), btri: mk(field.blist.tris, "eb-btri"), guard: mk(field.blist.guard, "eb-guard"),
    // HA
    plevg: device.createBuffer({ size: nPoints * 24, usage: SB, label: "ha-plevg" }),
    fneed: device.createBuffer({ size: Math.max(16, nFibres * 4), usage: SB, label: "ha-fneed" }),
    pfib: (() => { const a = new Uint32Array(nPoints); const o = offBufData; for (let f = 0; f < nFibres; f++) for (let b = o[f]; b < o[f + 1]; b++) a[b] = f; return mk(a, "ha-pfib"); })(),
    pguard: placeGuard ? mk(placeGuard, "ha-pguard") : device.createBuffer({ size: nPoints * 12, usage: SB, label: "ha-pguard0" }),
    hstat: device.createBuffer({ size: 64, usage: SB, label: "ha-hstat" }),
    lamEB: device.createBuffer({ size: nPoints * 4, usage: SB, label: "ha-lamEB" }),
  };
  if (!placeGuard) throw new Error("HA: placeGuard (guard_pl.f32) is required");
  if (!offBufData) throw new Error("HA: offBufData (the fibre offsets) is required");
  const fieldBytes = tab.byteLength + field.coarse.byteLength + field.nodes.byteLength;
  const guardBytes = field.blist.off.byteLength + field.blist.idx.byteLength + field.blist.tris.byteLength + field.blist.guard.byteLength;
  const bytes = fieldBytes + guardBytes + nPoints * (4 + 4 + (KI / 2) * 16 + 4 + 4) + 32;
  const haBytes = nPoints * 24 + nPoints * 12 + nPoints * 4 + nFibres * 4 + 64 + 32;    // HA: plevg, pguard, pfib, fneed, hstat, its uniform (lamEB, a measuring copy, not counted)
  const uBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "eb-fu" });
  const wBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "eb-wu" });
  const meta = field.meta;
  let state = { variant: 1, useW: 1, K };
  const hBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ha-hu" });
  function writeU() {
    const a = new ArrayBuffer(96), f = new Float32Array(a), u = new Uint32Array(a);
    f.set([meta.lo[0], meta.lo[1], meta.lo[2], 0], 0);
    u.set([meta.n[0], meta.n[1], meta.n[2], 0], 4);
    u.set([meta.nb[0], meta.nb[1], meta.nb[2], 0], 8);
    f.set([meta.h, m, gMin, state.useW, c, state.variant, nPoints, nFibres, 0.0005, 0, 0, 0], 12);
    device.queue.writeBuffer(uBuf, 0, a);
    const w = new ArrayBuffer(32);
    new Uint32Array(w, 0, 4).set([nFibres, state.variant, state.K > 0 ? 1 : 0, 0]);   // HA: pad0 = 1 -> cs_sweep leaves d' to cs_ha
    new Float32Array(w, 16, 4).set([c, 0, 0, 0]);
    device.queue.writeBuffer(wBuf, 0, w);
    if (state.K > 0 && state.variant !== 1) throw new Error("HA: the addition is built on variant (i) only");
    const h = new ArrayBuffer(32);
    new Uint32Array(h, 0, 4).set([nFibres, state.K, RMAX, NBIS]);
    new Float32Array(h, 16, 4).set([c, 0, 0, 0]);
    device.queue.writeBuffer(hBuf, 0, h);
  }
  writeU();
  device.pushErrorScope("validation");
  const comp = async (code, label) => { const mod = device.createShaderModule({ code, label }); const ci = await mod.getCompilationInfo(); for (const x of ci.messages) if (x.type === "error") errors.push({ source: "compilation", pass: label, message: x.message, line: x.lineNum }); return mod; };
  const mL = await comp(WGSL_LEVEL, "eb_level"), mP = await comp(WGSL_POINT, "eb_point"), mS = await comp(WGSL_SWEEP, "eb_sweep");
  const pL = await device.createComputePipelineAsync({ label: "eb_level", layout: "auto", compute: { module: mL, entryPoint: "cs_level" } });   // VK: async (VK1)
  const pP = await device.createComputePipelineAsync({ label: "eb_point", layout: "auto", compute: { module: mP, entryPoint: "cs_point" } });   // VK: async (VK1)
  const pS = await device.createComputePipelineAsync({ label: "eb_sweep", layout: "auto", compute: { module: mS, entryPoint: "cs_sweep" } });   // VK: async (VK1)
  const bg = (p, list) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: list.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const gL = bg(pL, [uBuf, F.table, F.coarse, F.nodes, restBuf, F.lev]);
  const gP = bg(pP, [uBuf, F.table, F.coarse, F.nodes, restBuf, F.lev, dUBuf, F.lam, F.ints, F.pflag, F.boff, F.bidx, F.btri, F.guard]);
  const gS = bg(pS, [wBuf, offBuf, F.restLen, dUBuf, F.lam, F.ints, dOutBuf, F.fstat]);
  // HA
  const mPL = await comp(WGSL_PLEV, "ha_plev"), mH = await comp(WGSL_HA, "ha_mid");
  const pHC = await device.createComputePipelineAsync({ label: "ha_check", layout: "auto", compute: { module: mH, entryPoint: "cs_hcheck" } });   // VK: async (VK1)
  const pPL = await device.createComputePipelineAsync({ label: "ha_plev", layout: "auto", compute: { module: mPL, entryPoint: "cs_plev" } });   // VK: async (VK1)
  const pH = await device.createComputePipelineAsync({ label: "ha_mid", layout: "auto", compute: { module: mH, entryPoint: "cs_ha" } });   // VK: async (VK1)
  const bg1 = (p, list) => device.createBindGroup({ layout: p.getBindGroupLayout(1), entries: list.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const gPL0 = bg(pPL, [uBuf, F.table, F.coarse, F.nodes]), gPL1 = bg1(pPL, [restBuf, F.restLen, F.plevg]);
  const gH0 = bg(pH, [uBuf, F.table, F.coarse, F.nodes]);
  const bgN = (p, g, pairs) => device.createBindGroup({ layout: p.getBindGroupLayout(g), entries: pairs.map(([i, b]) => ({ binding: i, resource: { buffer: b } })) });
  const gH1 = bgN(pH, 1, [[0, hBuf], [1, offBuf], [2, F.restLen], [3, restBuf], [4, dUBuf], [5, F.lam], [6, F.plevg], [8, F.pguard], [9, F.boff], [10, F.bidx], [11, F.btri], [12, dOutBuf], [13, F.hstat], [14, F.fneed]]);
  const gHC0 = bg(pHC, [uBuf, F.table, F.coarse, F.nodes]);
  const gHC1 = bgN(pHC, 1, [[0, hBuf], [2, F.restLen], [3, restBuf], [4, dUBuf], [5, F.lam], [6, F.plevg], [8, F.pguard], [9, F.boff], [10, F.bidx], [11, F.btri], [14, F.fneed], [15, F.pfib]]);
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope", pass: "eb_rule_create", message: String(e.message) });
  return {
    F, uBuf, bytes, fieldBytes, guardBytes, haBytes, WGSL_FIELD,
    set(opts) { state = { ...state, ...opts }; writeU(); },
    get state() { return state; },
    encodeLevel(enc) {
      { const cp = enc.beginComputePass({ label: "eb_level" }); cp.setPipeline(pL); cp.setBindGroup(0, gL); cp.dispatchWorkgroups(Math.ceil(nPoints / 256)); cp.end(); }
      { const cp = enc.beginComputePass({ label: "ha_plev" }); cp.setPipeline(pPL); cp.setBindGroup(0, gPL0); cp.setBindGroup(1, gPL1); cp.dispatchWorkgroups(Math.ceil(nPoints / 256)); cp.end(); }
    },
    encodePoint(enc) { const cp = enc.beginComputePass({ label: "eb_rule_point" }); cp.setPipeline(pP); cp.setBindGroup(0, gP); cp.dispatchWorkgroups(Math.ceil(nPoints / 128)); cp.end(); },
    // HA: with K > 0 the addition follows the sweeps; keepEB copies EB's lambdas first (for the 'only lowered' check)
    encodeSweep(enc, { keepEB = false } = {}) {
      { const cp = enc.beginComputePass({ label: "eb_rule_sweep" }); cp.setPipeline(pS); cp.setBindGroup(0, gS); cp.dispatchWorkgroups(Math.ceil(nFibres / 64)); cp.end(); }
      if (keepEB) enc.copyBufferToBuffer(F.lam, 0, F.lamEB, 0, nPoints * 4);
      if (state.K > 0) {
        enc.clearBuffer(F.fneed);
        { const cp = enc.beginComputePass({ label: "ha_check" }); cp.setPipeline(pHC); cp.setBindGroup(0, gHC0); cp.setBindGroup(1, gHC1); cp.dispatchWorkgroups(Math.ceil(nPoints / 128)); cp.end(); }
        { const cp = enc.beginComputePass({ label: "ha_mid" }); cp.setPipeline(pH); cp.setBindGroup(0, gH0); cp.setBindGroup(1, gH1); cp.dispatchWorkgroups(Math.ceil(nFibres / 64)); cp.end(); }
      }
    },
    clearHaStats() { device.queue.writeBuffer(F.hstat, 0, new Uint32Array(16)); },
    clearStats() { device.queue.writeBuffer(F.fstat, 0, new Uint32Array(8)); },
  };
}
