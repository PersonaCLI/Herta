// VD2 (unit VD, part 3, 2026-12-13, the orchestrator's own): A COPY of tb_tie/rule_perf.mjs (sha256 cb980940213ea98d0e25025b72bd7d454bb1099b9c43f697880371f4099bb10f),
// VD2 made by workflow/l7b3_vd2_make_rule.py. Changed (every changed or added line carries VD2): the seven shader modules are compiled
// VD2 together and the thirteen compute pipelines are asked for together with createComputePipelineAsync and awaited together, where the
// VD2 accepted rule asks for them one after another with the synchronous call; time marks in globalThis.__vdRuleMarks; the fallback import
// VD2 made absolute. No WGSL, label, entry point, constant, buffer or bind group changed. Chosen by --param rulemod=vd_stage/vd_rule_async.mjs.
export const VD_RULE_ASYNC = "vd-rule-async-1";   // VD2
// JOB L3e2b, unit TB: A COPY of ta_tie/rule_ta.mjs (sha256 4d6f0a41..., tb_tie/copies.json), its code UNCHANGED (only RULE_VERSION's
// text and these lines). TA's rule was written for TAIL_RIBBON2_PLAN's unit TA and stopped before its gates; TB adopts it on FC's
// page (skin -> FC's hold -> this rule) at the NEW placement: T = tb_tie/prep/tgeom.json (81,110 triangles whose three vertices are
// rig2 label 0; 325 open components, no inside: unsigned), its data tb_tie/prep (build_tdata.mjs, a copy). THE LEVEL: TA's rule uses one
// level m = 2 mm for every segment it can move. At the new placement 354 points, 1,637 segments and 975 interior places rest nearer
// than 2 mm (closest 1.333 / 1.188 / 1.192 mm, gates/rest_near.json), and every one of them lies at most 121.3 mm along its fibre:
// FC's hold gives E = 0 exactly to every point up to 160 mm (a segment's delta is 0 while its midpoint is at most 160 mm), so a
// segment whose both ends are there is never moved and the rule never visits it; every segment the rule can visit rests at least
// 2 mm from T, so its level is m = 2 mm exactly as the plan's min(rest distance, 2 mm) gives. The loader (tb_part.mjs loadTData)
// checks this on every start and refuses otherwise. Below is TA's header as it was (its numbers are the OLD placement's).
// JOB L3d2, unit TA: A CHANGED COPY of hb_cost/rule_hb.mjs (sha256 8e562bd3..., ta_tie/copies.json). Everything of HB's
// arrangement of HA's rule below is kept as it was, text and order (level, point, point guard, sweeps, ha_check, ha_mid);
// with useT = 0 the output is HB's bit for bit. ADDED, after HA's addition and before d' is written (cs_dout):
//
// THE BOW IS A SOLID FOR THE HAIR (TA). T = the tie's stiff part (ta_tie/prep/tgeom.json: 81,589 triangles whose three
//   vertices are stiff or frozen; 324 open components, no inside: T is used as an UNSIGNED surface). Step 2 found every
//   hair point at rest at least 2.478 mm from T, every rest segment 2.418 mm and every rest interior place 2.431 mm
//   (prep/tdata.json, exact float64), so every level against T is m = 2 mm and nothing at rest is held.
//   THE CONDITION of a drawn segment b -> b+1 at lambdas (x, y) (positions drawnAt, exactly as d' draws them):
//       D_T(segment) >= m - TOLT         (TOLT = 1 um)
//   D_T is the exact distance from the whole straight segment to T's triangles (0 if it passes through one). It holds
//   every point, every interior place and every place between them at least m from T's surface, so it implies "every
//   drawn point keeps its level and so do the K = 3 interior places", and a segment that keeps it cannot pass through a
//   triangle of T: a thin lobe between two places is seen because the whole segment is measured, not its places.
//   How D_T is found (deterministic, float32 relative to T's origin O, a multiple of 1/1024 m so p - O is exact):
//     (1) the segment's box at least m from T's box: passes;
//     (2) THE FIELD (prep/tfield.u16, um, h = 0.5 mm, CAP 6 mm): ns = ceil(len / 1 mm) samples (at most 64), lower bound
//         LB = min_k (interp(sample_k) - E) - (len / ns) / 2, E = (sqrt3 / 2) h = 0.433 mm the interpolation's bound for
//         a 1-Lipschitz function (build_tdata.mjs); LB >= m: passes; outside the field's box the distance is >= 6 mm;
//     (3) else exactly: the query cells (2 mm, each listing every triangle within 3 mm of it) the segment passes, the
//         segment-triangle distance to each (Moller-Trumbore for a crossing, else the endpoints against the triangle and
//         the segment against its three edges), capped at 3 mm.
//   WHERE IT IS ASKED: cs_tcheck (per moved segment, after HA's pass, at the final lambdas) does (1) and (2) and lists the
//   segments they cannot clear; cs_texact (one listed segment per 32-lane workgroup, the lanes sharing each cell's
//   triangles, a min reduction) does (3) and flags the fibre of a segment that fails. NOTHING ELSE CHANGES: a fibre no
//   segment of which fails keeps every lambda HB's rule gave it, and d' is cs_dout's same expression, so a frame in
//   which T flags no fibre is HB's frame bit for bit (TA5).
//   cs_tfix (one flagged fibre per 32-lane workgroup) lowers lambdas only, in HA's form, rounds of: root to tip, then
//   tip to root, every segment: first HA's places against S u B (HA's fixSeg, its text, without the memo), then T's
//   condition: if it fails at (l_b, l_b+1): lo = min, hi = max;
//         if lo < hi and it passes at (lo, lo): the larger lambda is lowered toward lo by bisection (NBIS = 24, the
//           passing side kept);
//         else both are lowered together to L = the segment's own first hit with one common lambda t in [0, lo]: the
//           segment at t is (rest_b + t d_b, rest_b+1 + t d_b+1); every point of it moves at most V = max(|d_b|,
//           |d_b+1|) per unit of t, so D_T falls at most V dt: steps dt = max(g, gMinT) / V from a lower bound g of
//           D_T - m (the field's while it clears, else the exact value), gMinT = 0.25 mm; a step that ends below the
//           level is bisected (24 steps, the clear side kept, exact). Over every step D_T >= m - gMinT > 0: the
//           segment never passes through T on its way from rest to L.
//     then HA's sweeps; rounds until one changes nothing, at most RMAX_T = 16; THE FALLBACK (still changing): one common
//     lambda for the fibre, L = the smallest of its lambdas, of every moved place's first hit against S u B (HA's) and
//     of every moved segment's first hit against T, each taken with the L found so far as the end of its march; every
//     point takes L.
//   Only lowers (every write is a min with the current value, or a bisection value below it); deterministic (one fibre
//   per workgroup, a fixed order, lanes share only reductions that do not depend on order: min); at rest no segment is
//   moved and nothing is visited. The field, the solids S and B, their brick lists and the guard are not touched.
//
// JOB L3c4, unit HB: A CHANGED COPY of ha_mid/rule_ha.mjs (sha256 772aefb2..., hb_cost/copies.json). THE SAME RULE, ITS WORK
// ARRANGED DIFFERENTLY; every value it writes is the value HA's rule writes (each change below only moves where or whether a
// pure function is evaluated; HB1 and the equivalence runs compare every drawn position with HA's bit for bit):
//  HB-1 the crossing guard of a POINT runs in its own pass (cs_pguard) over the static list of guarded points (guard >= 0 or
//       <= -10: 61,619 of 2,321,713, spread over half the warps of the point pass): cs_point leaves l and the flags in lam
//       and pflag for a guarded point and cs_pguard applies EB's guard text to them unchanged. Its inputs (rest, d, guard, l)
//       and its code are the same, so its outputs are the same; the warps of cs_point no longer wait on a guarded lane.
//  HB-2 a place's test is MEMOISED: placePass(b, k, li, lj) is a pure function of the place and the two lambdas within a
//       frame (rest, d, the place's level and guard, the field and B's triangles are fixed in the frame), so its result is
//       kept per place with the exact bits of li and lj, and a later call with the same bits takes the kept result. cs_hcheck
//       now tests all K places of every moved segment (it stopped at the first failing one) and writes them; cs_ha looks a
//       place up before testing it and keeps every new result. Every segment cs_ha visits was written by cs_hcheck in the
//       same frame (the same two conditions skip a segment in both), so nothing from an earlier frame is ever read.
//  HB-4 cs_ha runs over the LIST of flagged fibres, one fibre per 32-lane workgroup (lane 0 works): cs_hcheck appends a
//       fibre to the list when it first flags it (its order depends on the GPU's scheduling, but each fibre's work reads
//       and writes only its own fibre's lambdas and places, so the values written do not depend on that order); HA ran
//       64 consecutive fibres per workgroup, and the flagged ones lie side by side, so a warp ran several fibres' different
//       paths one after the other. The unflagged fibres' only work in HA was statistics (hstat) and d' (HB-3).
//  HB-5 cs_pguard: GPW guarded points per 32-lane workgroup (a pipeline constant; 32 = every lane), for the same reason.
//  HB-6 THE GUARD'S QUERIES BY A WHOLE WORKGROUP. A point's or a place's guard asks three questions of B's triangles: the
//       first crossing of a segment (firstCross), the number of crossings (countCross) and the exact distance (exactDB).
//       One invocation answered them triangle after triangle (up to ~1,000 triangles per exactDB, 24 times in a bisection),
//       and the slowest guarded point or flagged fibre set the time of its whole pass. In cs_pguard_co (one guarded point
//       per 32-lane workgroup) and cs_ha_co (one flagged fibre per workgroup) every lane runs the same control flow on the
//       same values and the lanes share each query's triangles; the answer is a reduction that does not depend on the
//       order: the smallest crossing parameter (min), the number of crossings (an integer sum), the smallest squared
//       distance (min, then the same sqrt). Each triangle's test is the same arithmetic as before, and the brick walk, its
//       stopping rule, the bisections and the march are unchanged, so every value is the one HA's rule computes. Values a
//       lane reads from a buffer the pass writes (lam, pmemo, the fibre list) are read by lane 0 and given to all lanes
//       (workgroupUniformLoad); only lane 0 writes.
//  HB-3 d' is written by its own pass (cs_dout, per point, the same expression), which frees cs_ha's storage binding for the
//       memo (16 per stage at most).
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
export const RULE_VERSION = "tb-rule-1 = ta-rule-1 (hb-rule-2 + the tie's stiff part T as an unsigned solid after HA's addition: check, exact, fix)";
export const RMAX_T = 16, NEEDS_TDATA = true;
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

// ---- HB-6: the guard's queries answered by a 32-lane workgroup (every lane calls them with the same values)
const WGS = 32u;
var<workgroup> coF: array<f32, 32>;
var<workgroup> coU: array<u32, 32>;
fn coMin(v: f32, lid: u32) -> f32 {
  coF[lid] = v;
  workgroupBarrier();
  for (var s = 16u; s > 0u; s = s >> 1u) {
    if (lid < s) { coF[lid] = min(coF[lid], coF[lid + s]); }
    workgroupBarrier();
  }
  let r = workgroupUniformLoad(&coF[0]);
  workgroupBarrier();
  return r;
}
fn coSum(v: u32, lid: u32) -> u32 {
  coU[lid] = v;
  workgroupBarrier();
  for (var s = 16u; s > 0u; s = s >> 1u) {
    if (lid < s) { coU[lid] = coU[lid] + coU[lid + s]; }
    workgroupBarrier();
  }
  let r = workgroupUniformLoad(&coU[0]);
  workgroupBarrier();
  return r;
}
// firstCross, the lanes sharing each brick's triangles: the brick's smallest qualifying t (min), then the same stop rule
fn coFirstCross(q0: vec3f, dv: vec3f, tmax: f32, lid: u32) -> f32 {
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
    var lb = BIG;
    if (bid >= 0) {
      for (var k = boff[bid] + lid; k < boff[bid + 1]; k += WGS) {
        let t = bidx[k];
        let A = triV(t, 0u); let e1 = triV(t, 1u) - A; let e2 = triV(t, 2u) - A;
        let pv = cross(dv, e2); let det = dot(e1, pv);
        if (abs(det) < 1e-30) { continue; }
        let inv = 1.0 / det; let tv = q0 - A;
        let u = dot(tv, pv) * inv; if (u < 0.0 || u > 1.0) { continue; }
        let qv = cross(tv, e1); let v = dot(dv, qv) * inv; if (v < 0.0 || u + v > 1.0) { continue; }
        let tt = dot(e2, qv) * inv;
        if (tt > 0.0 && tt <= tmax && tt < lb) { lb = tt; }
      }
    }
    best = min(best, coMin(lb, lid));
    let tExit = min(tNext.x, min(tNext.y, tNext.z));
    if (best <= tExit || tExit > tmax) { break; }
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { cur.x += stp.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { cur.y += stp.y; tNext.y += tDelta.y; }
    else { cur.z += stp.z; tNext.z += tDelta.z; }
  }
  return best;
}
// countCross, the lanes sharing each brick's triangles; the counts summed once at the end
fn coCountCross(q0: vec3f, dv: vec3f, tmax: f32, lid: u32) -> u32 {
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
      for (var k = boff[bid] + lid; k < boff[bid + 1]; k += WGS) {
        let t = bidx[k];
        let A = triV(t, 0u); let e1 = triV(t, 1u) - A; let e2 = triV(t, 2u) - A;
        let pv = cross(dv, e2); let det = dot(e1, pv);
        if (abs(det) < 1e-30) { continue; }
        let inv = 1.0 / det; let tv = q0 - A;
        let u = dot(tv, pv) * inv; if (u < 0.0 || u > 1.0) { continue; }
        let qv = cross(tv, e1); let v = dot(dv, qv) * inv; if (v < 0.0 || u + v > 1.0) { continue; }
        let tt = dot(e2, qv) * inv;
        if (tt > 0.0 && tt <= tmax && tt >= tPrevB && tt < tExit) { n++; }
      }
    }
    if (tExit > tmax) { break; }
    tPrevB = tExit;
    if (tNext.x <= tNext.y && tNext.x <= tNext.z) { cur.x += stp.x; tNext.x += tDelta.x; }
    else if (tNext.y <= tNext.z) { cur.y += stp.y; tNext.y += tDelta.y; }
    else { cur.z += stp.z; tNext.z += tDelta.z; }
  }
  return coSum(n, lid);
}
// exactDB: the smallest squared distance over the same 27 bricks (min), then the same sqrt
fn coExactDB(q: vec3f, lid: u32) -> f32 {
  let BS = 4.0 * fu.h;
  let c0 = vec3i(floor(q / BS));
  var best = 1.0;
  for (var i = -1; i <= 1; i++) { for (var j = -1; j <= 1; j++) { for (var k = -1; k <= 1; k++) {
    let bid = brickId(c0 + vec3i(i, j, k));
    if (bid < 0) { continue; }
    for (var e = boff[bid] + lid; e < boff[bid + 1]; e += WGS) {
      let t = bidx[e];
      best = min(best, closestD2(q, triV(t, 0u), triV(t, 1u), triV(t, 2u)));
    }
  } } }
  return sqrt(coMin(best, lid));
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
  // HB-1: a guarded point's guard runs in cs_pguard on these values
  lam[b] = l;
  pflag[b] = flags;
}
@group(0) @binding(14) var<storage, read> glist: array<u32>;
override GPW: u32 = 32u;
@compute @workgroup_size(32) fn cs_pguard(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lidx: u32) {
  let gi = wid.x * GPW + lidx;
  if (lidx >= GPW || gi >= arrayLength(&glist)) { return; }
  let b = glist[gi];
  let d = vec3f(dU[3u * b], dU[3u * b + 1u], dU[3u * b + 2u]);
  if (d.x == 0.0 && d.y == 0.0 && d.z == 0.0) { return; }
  let r = vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]);
  var l = lam[b];
  var flags = pflag[b];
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
}
var<workgroup> coPL: vec2u;
@compute @workgroup_size(32) fn cs_pguard_co(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lid: u32) {
  let b = glist[wid.x];
  let d = vec3f(dU[3u * b], dU[3u * b + 1u], dU[3u * b + 2u]);
  if (d.x == 0.0 && d.y == 0.0 && d.z == 0.0) { return; }
  let r = vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]);
  if (lid == 0u) { coPL = vec2u(bitcast<u32>(lam[b]), pflag[b]); }
  let pl = workgroupUniformLoad(&coPL);
  var l = bitcast<f32>(pl.x);
  var flags = pl.y;
  let gd = guard[b];
  if (gd >= 0.0 && l > 0.0) {
    let q0 = r - fu.lo.xyz;
    let tc = coFirstCross(q0, d, l, lid);
    if (tc < BIG) {
      let lv = min(gd, fu.m);
      var a = 0.0; var bb = tc;
      for (var s = 0; s < 24; s++) { let mm = 0.5 * (a + bb); if (coExactDB(q0 + mm * d, lid) >= lv) { a = mm; } else { bb = mm; } }
      l = min(l, a);
      flags |= 128u;
    }
  } else if (gd <= -10.0 && l > 0.0) {
    let q0 = r - fu.lo.xyz;
    let dr = -gd - 10.0;
    let okEnd = (coCountCross(q0, d, l, lid) % 2u) == 1u || coExactDB(q0 + l * d, lid) <= dr;
    if (!okEnd) {
      var a = 0.0; var bb = l;
      for (var s = 0; s < 24; s++) {
        let mm = 0.5 * (a + bb);
        if ((coCountCross(q0, d, mm, lid) % 2u) == 1u || coExactDB(q0 + mm * d, lid) <= dr) { a = mm; } else { bb = mm; }
      }
      l = a;
      flags |= 128u;
    }
  }
  if (lid == 0u) { lam[b] = l; pflag[b] = flags; }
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
const haSource = (local) => WGSL_FIELD + /* wgsl */ `
struct HU { nFibres: u32, K: u32, rmax: u32, nbis: u32, c: f32, p0: f32, p1: f32, p2: f32, }
@group(1) @binding(0) var<uniform> hu: HU;
@group(1) @binding(1) var<storage, read> off: array<u32>;
@group(1) @binding(2) var<storage, read> restLen: array<f32>;
@group(1) @binding(3) var<storage, read> rest: array<f32>;
@group(1) @binding(4) var<storage, read> dU: array<f32>;
@group(1) @binding(5) var<storage, read_write> lam: array<f32>;
@group(1) @binding(6) var<storage, read> plevg: array<vec2f>;      // per place (level, s_U(rest place) - level)
@group(1) @binding(7) var<storage, read_write> flist: array<atomic<u32>>;   // HB-4: [0..2] indirect args (count, 1, 1), [4 + i] the flagged fibres
@group(1) @binding(8) var<storage, read> pguard: array<f32>;
@group(1) @binding(9) var<storage, read> boff: array<u32>;
@group(1) @binding(10) var<storage, read> bidx: array<u32>;
@group(1) @binding(11) var<storage, read> btri: array<f32>;
@group(1) @binding(12) var<storage, read_write> pmemo: array<u32>;          // HB-2: per place (bits of li, bits of lj, pass)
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
// HB-2: the memoised test (the exact bits of li and lj are the key)
fn placePassM(b: u32, k: u32, li: f32, lj: f32) -> bool {
  let m = 3u * (3u * b + k);
  let bi = bitcast<u32>(li); let bj = bitcast<u32>(lj);
  if (pmemo[m] == bi && pmemo[m + 1u] == bj) { return pmemo[m + 2u] != 0u; }
  let ok = placePass(b, k, li, lj);
  pmemo[m] = bi; pmemo[m + 1u] = bj; pmemo[m + 2u] = select(0u, 1u, ok);
  return ok;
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
      let ok = placePassM(b, k, x, y);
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
fn placeClear(b: u32, k: u32, li: f32, lj: f32) -> bool {
  let i = 3u * b + k;
  let rp = restPlace(b, k);
  // with one common lambda the place is taken on its own straight path, exactly as placeFirst forms it (the drawn place
  // differs from it by rounding only; a coarse brick of the field must not make a cleared value fail again)
  var P = placeAt(b, k, li, lj);
  if (li == lj) { let u = uOf(k); P = rp + li * ((1.0 - u) * D3(b) + u * D3(b + 1u)); }
  let dp = P - rp;
  let L = length(dp);
  if (L == 0.0) { return true; }
  let lg = plevg[i];
  if (lg.y - SQ3 * L >= 0.0) { return true; }
  if (sU(fieldAt(P)) - lg.x < -TOL) { return false; }
  return true;
}
@compute @workgroup_size(128) fn cs_hcheck(@builtin(global_invocation_id) gid: vec3u) {
  let n = arrayLength(&pfib);
  if (gid.x >= n || hu.K == 0u) { return; }
  let i = gid.x + gid.y * n;
  let b = select(select(i, i >> 1u, hu.K == 2u), i / 3u, hu.K == 3u);
  let k = placeK(i - b * hu.K);
  if (guarded(pguard[3u*b+k])) { return; }
  if (restLen[b] <= 0.0) { return; }
  if (isZero(D3(b)) && isZero(D3(b + 1u))) { return; }
  let li = min(lam[b], 1.0);
  let lj = min(lam[b + 1u], 1.0);
  let ok = placeClear(b, k, li, lj);
  pmemo[3u * b + k] = select(0u, 1u, ok);
  let any = !ok;
  if (any) {
    let fi = pfib[b];
    let old = atomicOr(&fneed[fi], 1u);
    if (old == 0u) { let c = atomicAdd(&flist[0], 1u); atomicStore(&flist[4u + c], fi); }   // HB-4
  }
}
// HB-4: one flagged fibre per workgroup (a flagged fibre has a moved point and K > 0: cs_hcheck flags only such)
@compute @workgroup_size(128) fn cs_hguard(@builtin(global_invocation_id) gid: vec3u) {
  // Here the pfib slot holds compact (sample, fibre) pairs.
  if (gid.x >= arrayLength(&pfib) / 2u) { return; }
  let i = pfib[2u * gid.x];
  let b = i / 3u;
  let k = i % 3u;
  if (hu.K == 0u || (hu.K == 1u && k != 1u) || (hu.K == 2u && k >= 2u)) { return; }
  if (restLen[b] <= 0.0) { return; }
  if (isZero(D3(b)) && isZero(D3(b + 1u))) { return; }
  let li = min(lam[b], 1.0);
  let lj = min(lam[b + 1u], 1.0);
  let ok = placePass(b, k, li, lj);
  pmemo[3u * b + k] = select(0u, 1u, ok);
  let any = !ok;
  if (any) {
    let fi = pfib[2u * gid.x + 1u];
    let old = atomicOr(&fneed[fi], 1u);
    if (old == 0u) { let c = atomicAdd(&flist[0], 1u); atomicStore(&flist[4u + c], fi); }   // HB-4
  }
}
// HB-4: one flagged fibre per workgroup (a flagged fibre has a moved point and K > 0: cs_hcheck flags only such)
@compute @workgroup_size(32) fn cs_ha_list(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lidx: u32) {
  if (lidx != 0u) { return; }
  let f = atomicLoad(&flist[4u + wid.x]);
  let b0 = off[f]; let b1 = off[f + 1u];
  {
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
  }
}
// ---- HB-6: the fibre pass with the guard's queries answered by the workgroup (HA's fixSeg / placePass / placeFirst /
// hsweeps text, its reads of lam and pmemo through lane 0, its writes by lane 0)
var<workgroup> coL: f32;
// Only fibres placed on the repair queue need full keys. Each fibre owns
// one workgroup. b % 64 is collision free across its consecutive segments.
var<workgroup> localMemo: array<vec4u, 192>;
var<workgroup> localL: array<f32, 65>;
var<workgroup> dirty: array<u32, 64>;
${local ? `
fn lamU(b: u32, lid: u32) -> f32 {
  return workgroupUniformLoad(&localL[b % 65u]);
}
fn lamW(b: u32, v: f32, lid: u32) {
  if (lid == 0u) {
    localL[b % 65u] = v;
    // An endpoint update invalidates both incident segments. The mod-64 wrap
    // at a tip can cause a harmless extra test, never a missed test.
    dirty[b & 63u] = 1u;
    dirty[(b + 63u) & 63u] = 1u;
  }
}
` : `
fn lamU(b: u32, lid: u32) -> f32 {
  if (lid == 0u) { coL = lam[b]; }
  let v = workgroupUniformLoad(&coL);
  workgroupBarrier();
  return v;
}
fn lamW(b: u32, v: f32, lid: u32) { if (lid == 0u) { lam[b] = v; } }
`}
fn placePassC(b: u32, k: u32, li: f32, lj: f32, lid: u32) -> bool {
  let i = 3u * b + k;
  let rp = restPlace(b, k);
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
    if (coFirstCross(rp - fu.lo.xyz, dp, 1.0, lid) < BIG) { return false; }
  } else if (gd <= -10.0) {
    let q0 = rp - fu.lo.xyz;
    let dr = -gd - 10.0;
    if (!((coCountCross(q0, dp, 1.0, lid) % 2u) == 1u || coExactDB(P - fu.lo.xyz, lid) <= dr + TOL)) { return false; }
  }
  return true;
}
fn placePassMC(b: u32, k: u32, li: f32, lj: f32, lid: u32) -> bool {
  let m = 3u * (b & 63u) + k;
  let bi = bitcast<u32>(li); let bj = bitcast<u32>(lj);
  let mv = workgroupUniformLoad(&localMemo[m]);
  if (mv.x == bi && mv.y == bj) { return mv.z != 0u; }
  let ok = placePassC(b, k, li, lj, lid);
  if (lid == 0u) { localMemo[m] = vec4u(bi, bj, select(0u,1u,ok), 0u); }
  return ok;
}
fn placeFirstC(b: u32, k: u32, lmax: f32, lid: u32) -> f32 {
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
      if (it > 6000u) { l = tPrev; if (lid == 0u) { atomicAdd(&hstat[15], 1u); } break; }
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
    let tc = coFirstCross(q0, d, l, lid);
    if (tc < BIG) {
      let lv = min(gd, fu.m);
      var a = 0.0; var bb = tc;
      for (var s = 0; s < 24; s++) { let mm = 0.5 * (a + bb); if (coExactDB(q0 + mm * d, lid) >= lv) { a = mm; } else { bb = mm; } }
      l = min(l, a);
    }
  } else if (gd <= -10.0 && l > 0.0) {
    let q0 = r - fu.lo.xyz;
    let dr = -gd - 10.0;
    let okEnd = (coCountCross(q0, d, l, lid) % 2u) == 1u || coExactDB(q0 + l * d, lid) <= dr;
    if (!okEnd) {
      var a = 0.0; var bb = l;
      for (var s = 0; s < 24; s++) {
        let mm = 0.5 * (a + bb);
        if ((coCountCross(q0, d, mm, lid) % 2u) == 1u || coExactDB(q0 + mm * d, lid) <= dr) { a = mm; } else { bb = mm; }
      }
      l = a;
    }
  }
  return l;
}
fn hsweepsC(b0: u32, b1: u32, lid: u32) -> bool {
  var changed = false;
  for (var b = b0; b + 1u < b1; b++) {
    let mm = max(dmh(b), dmh(b + 1u));
    if (mm == 0.0) { continue; }
    let delta = hu.c * restLen[b] / mm;
    let cap = lamU(b, lid) + delta;
    if (lamU(b + 1u, lid) > cap) { lamW(b + 1u, cap, lid); changed = true; }
  }
  for (var q = b0; q + 1u < b1; q++) {
    let b = b1 - 2u - (q - b0);
    let mm = max(dmh(b), dmh(b + 1u));
    if (mm == 0.0) { continue; }
    let delta = hu.c * restLen[b] / mm;
    let cap = lamU(b + 1u, lid) + delta;
    if (lamU(b, lid) > cap) { lamW(b, cap, lid); changed = true; }
  }
  return changed;
}
fn fixSegC(b: u32, mode: u32, Lp: ptr<function, f32>, lid: u32) -> u32 {
  if (restLen[b] <= 0.0) { return 0u; }
  if (isZero(D3(b)) && isZero(D3(b + 1u))) { return 0u; }
  var n = 0u;
  for (var q = 0u; q < hu.K; q++) {
    let k = placeK(q);
    let li = min(lamU(b, lid), 1.0);
    let lj = min(lamU(b + 1u, lid), 1.0);
    let lo = min(li, lj);
    let hi = max(li, lj);
    var stage = select(0u, 3u, mode == 1u);
    var a = lo; var bb = hi; var s = 0u;
    loop {
      if (stage == 3u) {
        let L = placeFirstC(b, k, select(lo, *Lp, mode == 1u), lid);
        if (mode == 1u) { *Lp = min(*Lp, L); } else { lamW(b, min(lamU(b, lid), L), lid); lamW(b + 1u, min(lamU(b + 1u, lid), L), lid); }
        break;
      }
      var x = li; var y = lj; var mm = 0.0;
      if (stage == 1u) { x = lo; y = lo; }
      if (stage == 2u) { mm = 0.5 * (a + bb); if (lj > li) { y = mm; } else { x = mm; } }
      let ok = placePassMC(b, k, x, y, lid);
      if (stage == 0u) {
        if (ok) { break; }
        n++;
        stage = select(3u, 1u, hi > lo);
      } else if (stage == 1u) {
        stage = select(3u, 2u, ok);
      } else {
        if (ok) { a = mm; } else { bb = mm; }
        s++;
        if (s >= hu.nbis) { if (lj > li) { lamW(b + 1u, min(lamU(b + 1u, lid), a), lid); } else { lamW(b, min(lamU(b, lid), a), lid); } break; }
      }
    }
  }
  return n;
}
var<workgroup> coFi: u32;
@compute @workgroup_size(32) fn cs_ha_co(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lid: u32) {
  if (lid == 0u) { coFi = atomicLoad(&flist[4u + wid.x]); }
  let f = workgroupUniformLoad(&coFi);
  let b0 = off[f]; let b1 = off[f + 1u];
  var rounds = 0u;
  var fails = 0u;
  var mode = 0u;
  var L = 1.0;
  let nseg = b1 - b0 - 1u;
  for (var b = b0 + lid; b < b1; b += 32u) { localL[b % 65u] = lam[b]; }
  for (var r = lid; r < nseg; r += 32u) {
    let b = b0 + r;
    var missed = 0u;
    let bi = bitcast<u32>(min(lam[b],1.0));
    let bj = bitcast<u32>(min(lam[b+1u],1.0));
    for (var q = 0u; q < hu.K; q++) {
      let k = placeK(q);
      let passed = pmemo[3u*b+k];
      missed |= select(0u, 1u, passed == 0u);
      localMemo[3u * (b & 63u) + k] = vec4u(bi, bj, passed, 0u);
    }
    dirty[b & 63u] = missed;
  }
  storageBarrier();
  workgroupBarrier();
  loop {
    var ch = false;
    if (mode == 1u) { for (var b = b0; b < b1; b++) { L = min(L, lamU(b, lid)); } }
    let steps = select(2u * nseg, nseg, mode == 1u);
    for (var st = 0u; st < steps; st++) {
      var b = b0 + st;
      if (st >= nseg) { b = b1 - 2u - (st - nseg); }
      // An unchanged segment that passed all samples cannot affect a normal
      // sweep. Never skip the final fallback sweep, which also updates L.
      let need = workgroupUniformLoad(&dirty[b & 63u]);
      if (mode == 0u && need == 0u) { continue; }
      let n = fixSegC(b, mode, &L, lid);
      if (n == 0u && lid == 0u) { dirty[b & 63u] = 0u; }
      if (n > 0u) { ch = true; fails += n; }
    }
    if (mode == 1u) {
      for (var b = b0; b < b1; b++) { lamW(b, min(lamU(b, lid), L), lid); }
      if (lid == 0u) { atomicAdd(&hstat[2], 1u); }
      break;
    }
    if (hsweepsC(b0, b1, lid)) { ch = true; }
    rounds++;
    if (!ch) { break; }
    if (rounds >= hu.rmax) { mode = 1u; }
  }
  workgroupBarrier();
  for (var b = b0 + lid; b < b1; b += 32u) { lam[b] = localL[b % 65u]; }
  if (lid == 0u) {
    if (fails > 0u) { atomicAdd(&hstat[0], 1u); atomicAdd(&hstat[3], fails); }
    atomicMax(&hstat[1], rounds);
    if (rounds > 1u) { atomicAdd(&hstat[4], 1u); }
    atomicAdd(&hstat[5 + min(rounds, 9u)], 1u);
  }
}`;
// ---------------- TA: the tie's stiff part T (header above). HA's text (bindings, helpers, the guard's co-queries) is reused;
// fixSegU is HA's fixSegC with placePassC for placePassMC (no memo: the same values, one storage binding fewer).
const WGSL_HA = haSource(false);
const FIXU = WGSL_HA.slice(WGSL_HA.indexOf("fn fixSegC("), WGSL_HA.indexOf("var<workgroup> coFi")).replaceAll("fixSegC", "fixSegU").replaceAll("placePassMC(", "placePassC(");
const WGSL_T = WGSL_HA + FIXU + /* wgsl */ `
struct TU { O: vec4f, tlo: vec4f, thi: vec4f, n: vec4u, qn: vec4u, h: f32, E: f32, cap: f32, qc: f32, m: f32, tol: f32, gMinT: f32, ss: f32, rq: f32, nPts: u32, nFib: u32, oOff: u32, oIdx: u32, oTri: u32, rmax: u32, nbisT: u32, }
@group(2) @binding(0) var<uniform> tu: TU;
@group(2) @binding(1) var<storage, read> tdat: array<u32>;                 // [field u16 pairs][tq_off][tq_idx][ttri f32 bits]
@group(2) @binding(2) var<storage, read_write> tctl: array<atomic<u32>>;   // [0..15] counters, [16 + f] need, [16 + F + i] fibre list, [16 + 2F + i] segment list
// counters: 0 segments listed for the exact test, 1 fibres flagged, 2 exact tests made, 3 segment tests failed in tfix,
// 4 largest number of rounds, 5 fallbacks, 6 march caps, 7 DDA caps, 8 list overflow, 9 fibres with more than one round
const BIGT = 1e30;
fn tNode(i: u32, j: u32, k: u32) -> f32 { let x = (i * tu.n.y + j) * tu.n.z + k; let w = tdat[x >> 1u]; return f32((w >> ((x & 1u) * 16u)) & 0xffffu); }
// a lower bound of the distance to T at q (relative to O): interp - E inside the field's box, CAP outside
fn tField(q: vec3f) -> f32 {
  let g = q / tu.h;
  let nm = vec3f(f32(tu.n.x - 1u), f32(tu.n.y - 1u), f32(tu.n.z - 1u));
  if (any(g < vec3f(0.0)) || any(g > nm)) { return tu.cap; }
  let c = min(vec3u(floor(g)), vec3u(tu.n.x - 2u, tu.n.y - 2u, tu.n.z - 2u));
  let f = g - vec3f(c);
  let c00 = tNode(c.x, c.y, c.z) + f.z * (tNode(c.x, c.y, c.z + 1u) - tNode(c.x, c.y, c.z));
  let c01 = tNode(c.x, c.y + 1u, c.z) + f.z * (tNode(c.x, c.y + 1u, c.z + 1u) - tNode(c.x, c.y + 1u, c.z));
  let c10 = tNode(c.x + 1u, c.y, c.z) + f.z * (tNode(c.x + 1u, c.y, c.z + 1u) - tNode(c.x + 1u, c.y, c.z));
  let c11 = tNode(c.x + 1u, c.y + 1u, c.z) + f.z * (tNode(c.x + 1u, c.y + 1u, c.z + 1u) - tNode(c.x + 1u, c.y + 1u, c.z));
  let c0 = c00 + f.y * (c01 - c00); let c1 = c10 + f.y * (c11 - c10);
  return (c0 + f.x * (c1 - c0)) * 1e-6 - tu.E;
}
// the distance between the segment's box and T's box (a lower bound of the segment's distance to T)
fn tBoxDist(qa: vec3f, qb: vec3f) -> f32 {
  let gap = max(vec3f(0.0), max(min(qa, qb) - tu.thi.xyz, tu.tlo.xyz - max(qa, qb)));
  return length(gap);
}
// the field's lower bound of the segment's distance: samples at most 1 mm apart (at most 65), min - half the spacing - 2 um
fn tSegLB(qa: vec3f, qb: vec3f) -> f32 {
  let L = length(qb - qa);
  let ns = clamp(u32(ceil(L / tu.ss)), 1u, 64u);
  var lb = tu.cap;
  for (var k = 0u; k <= ns; k++) { lb = min(lb, tField(qa + (f32(k) / f32(ns)) * (qb - qa))); }
  return lb - 0.5 * L / f32(ns) - 2e-6;
}
fn coSegLB(qa: vec3f, qb: vec3f, lid: u32) -> f32 {
  let L = length(qb - qa);
  let ns = clamp(u32(ceil(L / tu.ss)), 1u, 64u);
  var lb = tu.cap;
  for (var k = lid; k <= ns; k += 32u) { lb = min(lb, tField(qa + (f32(k) / f32(ns)) * (qb - qa))); }
  return coMin(lb, lid) - 0.5 * L / f32(ns) - 2e-6;
}
fn tTri(t: u32, k: u32) -> vec3f { let o = tu.oTri + t * 9u + k * 3u; return vec3f(bitcast<f32>(tdat[o]), bitcast<f32>(tdat[o + 1u]), bitcast<f32>(tdat[o + 2u])); }
fn tSegSegD2(p1: vec3f, q1: vec3f, p2: vec3f, q2: vec3f) -> f32 {
  let d1 = q1 - p1; let d2 = q2 - p2; let r = p1 - p2;
  let a = dot(d1, d1); let e = dot(d2, d2); let f = dot(d2, r);
  var s = 0.0; var t = 0.0;
  if (a <= 1e-30 && e <= 1e-30) { return dot(r, r); }
  if (a <= 1e-30) { t = clamp(f / e, 0.0, 1.0); }
  else {
    let c = dot(d1, r);
    if (e <= 1e-30) { s = clamp(-c / a, 0.0, 1.0); }
    else {
      let bb = dot(d1, d2); let den = a * e - bb * bb;
      if (den != 0.0) { s = clamp((bb * f - c * e) / den, 0.0, 1.0); }
      t = (bb * s + f) / e;
      if (t < 0.0) { t = 0.0; s = clamp(-c / a, 0.0, 1.0); } else if (t > 1.0) { t = 1.0; s = clamp((bb - c) / a, 0.0, 1.0); }
    }
  }
  let w = (p1 + d1 * s) - (p2 + d2 * t);
  return dot(w, w);
}
// squared distance from the segment a -> b to T's triangle t (0 when the segment passes through it)
fn tSegTriD2(a: vec3f, b: vec3f, t: u32) -> f32 {
  let A = tTri(t, 0u); let B = tTri(t, 1u); let C = tTri(t, 2u);
  let e1 = B - A; let e2 = C - A; let dv = b - a;
  let pv = cross(dv, e2); let det = dot(e1, pv);
  if (abs(det) > 1e-30) {
    let inv = 1.0 / det; let tv = a - A;
    let u = dot(tv, pv) * inv; let qv = cross(tv, e1); let v = dot(dv, qv) * inv; let s = dot(e2, qv) * inv;
    if (u >= 0.0 && v >= 0.0 && u + v <= 1.0 && s >= 0.0 && s <= 1.0) { return 0.0; }
  }
  var d = min(closestD2(a, A, B, C), closestD2(b, A, B, C));
  d = min(d, tSegSegD2(a, b, A, B)); d = min(d, tSegSegD2(a, b, B, C)); d = min(d, tSegSegD2(a, b, C, A));
  return d;
}
// the exact distance from the segment qa -> qb to T, capped at RQ: every query cell the segment passes (clipped to the
// cells' box; beyond it T is more than 6 mm away), each cell's triangles shared by the 32 lanes, one min at the end
fn coSegD(qa: vec3f, qb: vec3f, lid: u32) -> f32 {
  let QS = tu.qc;
  let ext = vec3f(f32(tu.qn.x), f32(tu.qn.y), f32(tu.qn.z)) * QS;
  let dv = qb - qa;
  var t0 = 0.0; var t1 = 1.0;
  for (var a = 0; a < 3; a++) {
    if (abs(dv[a]) < 1e-30) { if (qa[a] < 0.0 || qa[a] > ext[a]) { t1 = -1.0; } }
    else { let ta = -qa[a] / dv[a]; let tb = (ext[a] - qa[a]) / dv[a]; t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb)); }
  }
  var best = tu.rq * tu.rq;
  if (t0 <= t1) {
    let qn = vec3i(i32(tu.qn.x), i32(tu.qn.y), i32(tu.qn.z));
    var cur = clamp(vec3i(floor((qa + t0 * dv) / QS)), vec3i(0), qn - vec3i(1));
    let stp = vec3i(sign(dv));
    let ad = max(abs(dv), vec3f(1e-30));
    let tDelta = QS / ad;
    var tNext = vec3f(0.0);
    for (var a = 0; a < 3; a++) {
      let edge = (f32(cur[a]) + select(0.0, 1.0, dv[a] > 0.0)) * QS;
      tNext[a] = select(BIGT, (edge - qa[a]) / dv[a], abs(dv[a]) > 1e-30);
    }
    for (var it = 0u; it < 4096u; it++) {
      let c = (u32(cur.x) * tu.qn.y + u32(cur.y)) * tu.qn.z + u32(cur.z);
      let k1 = tdat[tu.oOff + c + 1u];
      for (var k = tdat[tu.oOff + c] + lid; k < k1; k += 32u) { best = min(best, tSegTriD2(qa, qb, tdat[tu.oIdx + k])); }
      let tExit = min(tNext.x, min(tNext.y, tNext.z));
      if (tExit > t1) { break; }
      if (tNext.x <= tNext.y && tNext.x <= tNext.z) { cur.x += stp.x; tNext.x += tDelta.x; }
      else if (tNext.y <= tNext.z) { cur.y += stp.y; tNext.y += tDelta.y; }
      else { cur.z += stp.z; tNext.z += tDelta.z; }
      if (any(cur < vec3i(0)) || any(cur >= qn)) { break; }
      if (it == 4095u) { best = 0.0; if (lid == 0u) { atomicAdd(&tctl[7], 1u); } }
    }
  }
  return sqrt(coMin(best, lid));
}
fn tPos(b: u32, l: f32) -> vec3f { return drawnAt(b, l) - tu.O.xyz; }
// the condition's one evaluation: (lower bound of D_T - m, and whether the condition holds); the exact distance only
// when the box and the field cannot clear it (or, with wantG, cannot say that D_T - m is at least gMinT)
fn tEvalC(b: u32, x: f32, y: f32, lid: u32) -> vec2f {
  let qa = tPos(b, x); let qb = tPos(b + 1u, y);
  let gb = tBoxDist(qa, qb) - tu.m;
  var g = gb;
  if (gb < tu.gMinT) { g = max(gb, coSegLB(qa, qb, lid) - tu.m); }
  if (g >= 0.0) { return vec2f(g, 1.0); }
  let ge = coSegD(qa, qb, lid) - tu.m;
  return vec2f(max(g, ge), select(0.0, 1.0, ge >= -tu.tol));
}
// the segment's own first hit with one common lambda t in [0, lmax] (header): steps max(g, gMinT) / V from a cleared t,
// the step's end evaluated, a failing end bisected (the clear side kept). One evaluation per pass of the loop.
fn tFirstC(b: u32, lmax: f32, lid: u32) -> f32 {
  let V = max(dmh(b), dmh(b + 1u));
  if (V == 0.0 || lmax <= 0.0) { return lmax; }
  var t = 0.0; var tPrev = 0.0; var g = 0.0;
  var a = 0.0; var bb = 0.0; var s = 0u; var bis = false;
  var res = lmax;
  var it = 0u;
  loop {
    it++;
    if (it > 6000u) { res = select(tPrev, a, bis); if (lid == 0u) { atomicAdd(&tctl[6], 1u); } break; }
    var x = 0.0;
    if (bis) { x = 0.5 * (a + bb); }
    else { tPrev = t; t = min(t + max(g, tu.gMinT) / V, lmax); x = t; }
    let ev = tEvalC(b, x, x, lid);
    let ok = ev.y > 0.5;
    if (bis) {
      if (ok) { a = x; } else { bb = x; }
      s++;
      if (s >= tu.nbisT) { res = a; break; }
    } else {
      if (!ok) { bis = true; a = tPrev; bb = t; s = 0u; }
      else if (t >= lmax) { res = lmax; break; }
      else { g = ev.x; }
    }
  }
  return res;
}
// one segment against T, in HA's form, with ONE evaluation call and ONE first-hit call (stages as fixSegC's):
//   stage 0: at (l_b, l_b+1); passes -> done; stage 1: at (lo, lo) when hi > lo; passes -> stage 2, else stage 3;
//   stage 2: NBIS bisections of the larger lambda in [lo, hi], the passing side kept; stage 3: both lambdas to
//   min(l, the segment's first hit with one common lambda in [0, lo]); mode 1 (the fallback): *Lp = min(*Lp, the first
//   hit in [0, *Lp])
fn fixSegT(b: u32, mode: u32, Lp: ptr<function, f32>, lid: u32) -> u32 {
  if (restLen[b] <= 0.0) { return 0u; }
  if (isZero(D3(b)) && isZero(D3(b + 1u))) { return 0u; }
  let li = min(lamU(b, lid), 1.0);
  let lj = min(lamU(b + 1u, lid), 1.0);
  let lo = min(li, lj);
  let hi = max(li, lj);
  var stage = select(0u, 3u, mode == 1u);
  var a = lo; var bb = hi; var s = 0u;
  var n = 0u;
  loop {
    if (stage == 3u) {
      let L = tFirstC(b, select(lo, *Lp, mode == 1u), lid);
      if (mode == 1u) { *Lp = min(*Lp, L); } else { lamW(b, min(lamU(b, lid), L), lid); lamW(b + 1u, min(lamU(b + 1u, lid), L), lid); }
      break;
    }
    var x = li; var y = lj; var mm = 0.0;
    if (stage == 1u) { x = lo; y = lo; }
    if (stage == 2u) { mm = 0.5 * (a + bb); if (lj > li) { y = mm; } else { x = mm; } }
    let ok = tEvalC(b, x, y, lid).y > 0.5;
    if (stage == 0u) {
      if (ok) { break; }
      n = 1u;
      stage = select(3u, 1u, hi > lo);
    } else if (stage == 1u) {
      stage = select(3u, 2u, ok);
    } else {
      if (ok) { a = mm; } else { bb = mm; }
      s++;
      if (s >= tu.nbisT) { if (lj > li) { lamW(b + 1u, min(lamU(b + 1u, lid), a), lid); } else { lamW(b, min(lamU(b, lid), a), lid); } break; }
    }
  }
  return n;
}
// per moved segment at the final lambdas: the box and the field; what they cannot clear is listed
@compute @workgroup_size(128) fn cs_tcheck(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= tu.nPts) { return; }
  if (restLen[b] <= 0.0) { return; }
  if (isZero(D3(b)) && isZero(D3(b + 1u))) { return; }
  let qa = tPos(b, min(lam[b], 1.0)); let qb = tPos(b + 1u, min(lam[b + 1u], 1.0));
  if (tBoxDist(qa, qb) >= tu.m) { return; }
  if (tSegLB(qa, qb) >= tu.m) { return; }
  let s = atomicAdd(&tctl[0], 1u);
  if (s < tu.nPts) { atomicStore(&tctl[16u + 2u * tu.nFib + s], b); } else { atomicAdd(&tctl[8], 1u); }
}
var<workgroup> tcN: u32;
var<workgroup> tcB: u32;
// the listed segments, exactly, one per workgroup; a failing segment flags its fibre (each fibre listed once)
@compute @workgroup_size(32) fn cs_texact(@builtin(workgroup_id) wid: vec3u, @builtin(num_workgroups) nwg: vec3u, @builtin(local_invocation_index) lid: u32) {
  if (lid == 0u) { tcN = min(atomicLoad(&tctl[0]), tu.nPts); }
  let nS = workgroupUniformLoad(&tcN);
  for (var si = wid.x; si < nS; si += nwg.x) {
    if (lid == 0u) { tcB = atomicLoad(&tctl[16u + 2u * tu.nFib + si]); }
    let b = workgroupUniformLoad(&tcB);
    let li = min(lamU(b, lid), 1.0);
    let lj = min(lamU(b + 1u, lid), 1.0);
    let ge = coSegD(tPos(b, li), tPos(b + 1u, lj), lid) - tu.m;
    if (lid == 0u) {
      atomicAdd(&tctl[2], 1u);
      if (ge < -tu.tol) { let fi = pfib[b]; let old = atomicOr(&tctl[16u + fi], 1u); if (old == 0u) { let c = atomicAdd(&tctl[1], 1u); atomicStore(&tctl[16u + tu.nFib + c], fi); } }
    }
  }
}
// the flagged fibres, one per workgroup: rounds of HA's places and T's condition, both ways, then HA's sweeps
@compute @workgroup_size(32) fn cs_tfix(@builtin(workgroup_id) wid: vec3u, @builtin(num_workgroups) nwg: vec3u, @builtin(local_invocation_index) lid: u32) {
  if (lid == 0u) { tcN = min(atomicLoad(&tctl[1]), tu.nFib); }
  let nF = workgroupUniformLoad(&tcN);
  for (var fi = wid.x; fi < nF; fi += nwg.x) {
    if (lid == 0u) { tcB = atomicLoad(&tctl[16u + tu.nFib + fi]); }
    let f = workgroupUniformLoad(&tcB);
    let b0 = off[f]; let b1 = off[f + 1u];
    var rounds = 0u;
    var fails = 0u;
    var mode = 0u;
    var L = 1.0;
    let nseg = b1 - b0 - 1u;
    loop {
      var ch = false;
      if (mode == 1u) { for (var b = b0; b < b1; b++) { L = min(L, lamU(b, lid)); } }
      let steps = select(2u * nseg, nseg, mode == 1u);
      for (var st = 0u; st < steps; st++) {
        var b = b0 + st;
        if (st >= nseg) { b = b1 - 2u - (st - nseg); }
        if (fixSegU(b, mode, &L, lid) > 0u) { ch = true; }
        let nt = fixSegT(b, mode, &L, lid);
        if (nt > 0u) { ch = true; fails += nt; }
      }
      if (mode == 1u) {
        for (var b = b0; b < b1; b++) { lamW(b, min(lamU(b, lid), L), lid); }
        if (lid == 0u) { atomicAdd(&tctl[5], 1u); }
        break;
      }
      if (hsweepsC(b0, b1, lid)) { ch = true; }
      rounds++;
      if (!ch) { break; }
      if (rounds >= tu.rmax) { mode = 1u; }
    }
    if (lid == 0u) {
      atomicAdd(&tctl[3], fails);
      atomicMax(&tctl[4], rounds);
      if (rounds > 1u) { atomicAdd(&tctl[9], 1u); }
    }
  }
}`;

// HB-3: d' (cs_ha wrote it for every point after its fibre's loop; the same expression, per point)
const WGSL_DOUT = /* wgsl */ `
@group(0) @binding(0) var<storage, read> lam: array<f32>;
@group(0) @binding(1) var<storage, read> dU: array<f32>;
@group(0) @binding(2) var<storage, read_write> dOut: array<f32>;
@compute @workgroup_size(256) fn cs_dout(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= arrayLength(&lam)) { return; }
  let l = lam[b];
  if (l >= 1.0) { dOut[3u * b] = dU[3u * b]; dOut[3u * b + 1u] = dU[3u * b + 1u]; dOut[3u * b + 2u] = dU[3u * b + 2u]; }
  else { dOut[3u * b] = l * dU[3u * b]; dOut[3u * b + 1u] = l * dU[3u * b + 1u]; dOut[3u * b + 2u] = l * dU[3u * b + 2u]; }
}`;

export async function createRuleGPU(device, { gpw = 32, coop = true, field, restBuf, dUBuf, dOutBuf, offBuf, restLen, nPoints, nFibres, errors = [], m = 0.002, gMin = 2.5e-4, c = 0.2, placeGuard = null, K = 0, offBufData = null, tdata = null, useT = 1, nwgE = 1024, nwgF = 1024, pause = null }) {   // HA: placeGuard (N x 3, guard_pl.f32), K; TA: tdata (ta_test.mjs loadTData), useT
  { (globalThis.__vdRuleMarks ||= []).push({ name: "rule: start", t: performance.now() }); }   // VD2
  if (!coop || !placeGuard || !offBufData || offBufData.some((v,i) => i && v - offBufData[i-1] - 1 > 64)) {
    const reference = await import("/live/tb_tie/rule_tb.mjs");   // VD2: absolute (the copy lives in vd_stage)
    return reference.createRuleGPU(device, arguments[1]);
  }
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
    pmemo: device.createBuffer({ size: nPoints * 12, usage: SB, label: "hb-pmemo" }),   // HB-2
    flist: device.createBuffer({ size: 16 + nFibres * 4, usage: SB, label: "hb-flist" }),   // HB-4
    fargs: device.createBuffer({ size: 16, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label: "hb-fargs" }),   // HB-4: the indirect args (a copy of flist[0..3])
    flistInit: mk(new Uint32Array([0, 1, 1, 0]), "hb-flist-init"),
    glist: (() => { const g = field.blist.guard, a = []; for (let b = 0; b < nPoints; b++) if (g[b] >= 0 || g[b] <= -10) a.push(b); return mk(new Uint32Array(a), "hb-glist"); })(),   // HB-1
  };
  if (!placeGuard) throw new Error("HA: placeGuard (guard_pl.f32) is required");
  if (!offBufData) throw new Error("HA: offBufData (the fibre offsets) is required");
  const fieldBytes = tab.byteLength + field.coarse.byteLength + field.nodes.byteLength;
  const guardBytes = field.blist.off.byteLength + field.blist.idx.byteLength + field.blist.tris.byteLength + field.blist.guard.byteLength;
  const bytes = fieldBytes + guardBytes + nPoints * (4 + 4 + (KI / 2) * 16 + 4 + 4) + 32;
  // Guard type is fixed by rest geometry. Group both signs to reduce divergence.
  const front = [], back = [];
  for (let f=0; f<nFibres; f++) {
    for (let i=offBufData[f]*3; i<offBufData[f+1]*3; i++) {
      const g=placeGuard[i];
      if (g >= 0) front.push(i, f);
      else if (g <= -10) back.push(i, f);
    }
  }
  const nGuardPlaces=(front.length + back.length) / 2;
  F.guardPlaces = mk(new Uint32Array(nGuardPlaces ? front.concat(back) : [0,0]), "ha-guard-places");
  const haBytes = F.guardPlaces.size + nPoints * 24 + nPoints * 12 + nPoints * 4 + nFibres * 4 + 64 + 32 + nPoints * 12;   // HB: + the place memo
  const nGuarded = F.glist.size / 4;    // HA: plevg, pguard, pfib, fneed, hstat, its uniform (lamEB, a measuring copy, not counted)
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
  // VD2: the accepted rule (tb_tie/rule_perf.mjs) compiles its modules and asks for its thirteen pipelines one after another with the
  // VD2 synchronous call; here the seven modules are compiled together and the thirteen pipelines asked for together with the async call
  // VD2 and awaited together. Same WGSL, labels, entry points and constants; the bind groups below are made as before.
  { (globalThis.__vdRuleMarks ||= []).push({ name: "rule: before the modules", t: performance.now() }); }   // VD2
  if (pause) await pause("rule shader modules");   // app step 7: the host may hold the build here (the way back is playing)
  const [mL, mP, mS, mD, mPL, mH, mT] = await Promise.all([comp(WGSL_LEVEL, "eb_level"), comp(WGSL_POINT, "eb_point"), comp(WGSL_SWEEP, "eb_sweep"), comp(WGSL_DOUT, "hb_dout"), comp(WGSL_PLEV, "ha_plev"), comp(haSource(true), "ha_mid"), comp(WGSL_T, "ta_t")]);   // VD2
  { (globalThis.__vdRuleMarks ||= []).push({ name: "rule: 7 modules compiled", t: performance.now() }); }   // VD2
  const vdTimes = {};   // VD2: each pipeline's own time from the ask to its promise
  const cpa = (label, module, entryPoint, constants) => { const t0 = performance.now(); return device.createComputePipelineAsync({ label, layout: "auto", compute: constants ? { module, entryPoint, constants } : { module, entryPoint } }).then((p) => { vdTimes[label] = +(performance.now() - t0).toFixed(1); return p; }); };   // VD2
  if (pause) await pause("rule pipelines");   // app step 7: and here, before the thirteen pipelines are asked for together (the build's longest step for the GPU process)
  const [pL, pP, pPG, pPGC, pD, pS, pHG, pHC, pPL, pH, pTC, pTE, pTF] = await Promise.all([   // VD2
    cpa("eb_level", mL, "cs_level"), cpa("eb_point", mP, "cs_point"), cpa("hb_pguard", mP, "cs_pguard", { GPW: gpw }), cpa("hb_pguard_co", mP, "cs_pguard_co"),   // VD2: HB-1, HB-5, HB-6
    cpa("hb_dout", mD, "cs_dout"), cpa("eb_sweep", mS, "cs_sweep"),   // VD2: HB-3
    cpa("ha_guard", mH, "cs_hguard"), cpa("ha_check", mH, "cs_hcheck"), cpa("ha_plev", mPL, "cs_plev"), cpa("ha_mid", mH, coop ? "cs_ha_co" : "cs_ha_list"),   // VD2: HB-4, HB-6
    cpa("ta_tcheck", mT, "cs_tcheck"), cpa("ta_texact", mT, "cs_texact"), cpa("ta_tfix", mT, "cs_tfix")]);   // VD2
  { (globalThis.__vdRuleMarks ||= []).push({ name: "rule: 13 pipelines made | " + Object.entries(vdTimes).map(([k, v]) => k + " " + v).join(", "), t: performance.now() }); }   // VD2: each pipeline's ms from the ask to its promise, in the name (the page keeps a mark's name and time only)
  const bg = (p, list) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: list.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const gL = bg(pL, [uBuf, F.table, F.coarse, F.nodes, restBuf, F.lev]);
  const bgN0 = (p, pairs) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: pairs.map(([i, b]) => ({ binding: i, resource: { buffer: b } })) });
  const gP = bgN0(pP, [[0, uBuf], [1, F.table], [2, F.coarse], [3, F.nodes], [4, restBuf], [5, F.lev], [6, dUBuf], [7, F.lam], [8, F.ints], [9, F.pflag]]);
  const gPG = bgN0(pPG, [[0, uBuf], [4, restBuf], [6, dUBuf], [7, F.lam], [9, F.pflag], [10, F.boff], [11, F.bidx], [12, F.btri], [13, F.guard], [14, F.glist]]);
  const gD = bgN0(pD, [[0, F.lam], [1, dUBuf], [2, dOutBuf]]);
  const gPGC = bgN0(pPGC, [[0, uBuf], [4, restBuf], [6, dUBuf], [7, F.lam], [9, F.pflag], [10, F.boff], [11, F.bidx], [12, F.btri], [13, F.guard], [14, F.glist]]);
  const gS = bg(pS, [wBuf, offBuf, F.restLen, dUBuf, F.lam, F.ints, dOutBuf, F.fstat]);
  // HA
  const bg1 = (p, list) => device.createBindGroup({ layout: p.getBindGroupLayout(1), entries: list.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const gPL0 = bg(pPL, [uBuf, F.table, F.coarse, F.nodes]), gPL1 = bg1(pPL, [restBuf, F.restLen, F.plevg]);
  const gH0 = bg(pH, [uBuf, F.table, F.coarse, F.nodes]);
  const bgN = (p, g, pairs) => device.createBindGroup({ layout: p.getBindGroupLayout(g), entries: pairs.map(([i, b]) => ({ binding: i, resource: { buffer: b } })) });
  const gH1 = bgN(pH, 1, [[0, hBuf], [1, offBuf], [2, F.restLen], [3, restBuf], [4, dUBuf], [5, F.lam], [6, F.plevg], [8, F.pguard], [9, F.boff], [10, F.bidx], [7, F.flist], [11, F.btri], [12, F.pmemo], [13, F.hstat]]);
  const gHC0 = bg(pHC, [uBuf, F.table, F.coarse, F.nodes]);
  const gHC1 = bgN(pHC, 1, [[0, hBuf], [2, F.restLen], [3, restBuf], [4, dUBuf], [5, F.lam], [6, F.plevg], [8, F.pguard], [7, F.flist], [12, F.pmemo], [14, F.fneed], [15, F.pfib]]);
  const gHG0 = bg(pHG, [uBuf, F.table, F.coarse, F.nodes]);
  const gHG1 = bgN(pHG, 1, [[0, hBuf], [2, F.restLen], [3, restBuf], [4, dUBuf], [5, F.lam], [6, F.plevg], [8, F.pguard], [7, F.flist], [9, F.boff], [10, F.bidx], [11, F.btri], [12, F.pmemo], [14, F.fneed], [15, F.guardPlaces]]);
  // TA: T's buffers, its passes and their bind groups
  if (!tdata) throw new Error("TA: tdata (ta_tie/prep, loadTData) is required");
  if (K <= 0) throw new Error("TA: T is asked after HA's addition (K > 0)");
  const TM = tdata.meta;
  const tWords = tdata.tdat.length;
  const oOff = tdata.oOff, oIdx = tdata.oIdx, oTri = tdata.oTri;
  F.tdat = mk(tdata.tdat, "ta-tdat");
  const tctlWords = 16 + 2 * nFibres + nPoints;
  F.tctl = device.createBuffer({ size: tctlWords * 4, usage: SB, label: "ta-tctl" });
  F.lamPre = device.createBuffer({ size: nPoints * 4, usage: SB, label: "ta-lamPre" });   // a measuring copy (keepPre), not used by the rule
  const tBuf = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "ta-tu" });
  const tParams = { m: tdata.m, tol: 1e-6, gMinT: 2.5e-4, ss: 0.001, nbisT: NBIS, rmax: RMAX_T };
  {
    const a = new ArrayBuffer(144), f = new Float32Array(a), u = new Uint32Array(a);
    f.set([0, 0, 0, 0], 0); f.set([TM.O[0], TM.O[1], TM.O[2], 0], 0);
    f.set([tdata.tlo[0], tdata.tlo[1], tdata.tlo[2], 0], 4);
    f.set([tdata.thi[0], tdata.thi[1], tdata.thi[2], 0], 8);
    u.set([TM.n[0], TM.n[1], TM.n[2], 0], 12);
    u.set([TM.query.n[0], TM.query.n[1], TM.query.n[2], 0], 16);
    f.set([TM.h, TM.E, TM.CAP, TM.query.cell, tParams.m, tParams.tol, tParams.gMinT, tParams.ss, TM.query.grow], 20);
    u.set([nPoints, nFibres, oOff, oIdx, oTri, tParams.rmax, tParams.nbisT], 29);
    device.queue.writeBuffer(tBuf, 0, a);
  }
  const gT2 = (p) => bgN(p, 2, [[0, tBuf], [1, F.tdat], [2, F.tctl]]);
  const gTC1 = bgN(pTC, 1, [[2, F.restLen], [3, restBuf], [4, dUBuf], [5, F.lam]]), gTC2 = gT2(pTC);
  const gTE1 = bgN(pTE, 1, [[3, restBuf], [4, dUBuf], [5, F.lam], [15, F.pfib]]), gTE2 = gT2(pTE);
  const gTF0 = bg(pTF, [uBuf, F.table, F.coarse, F.nodes]);
  const gTF1 = bgN(pTF, 1, [[0, hBuf], [1, offBuf], [2, F.restLen], [3, restBuf], [4, dUBuf], [5, F.lam], [6, F.plevg], [8, F.pguard], [9, F.boff], [10, F.bidx], [11, F.btri], [13, F.hstat]]), gTF2 = gT2(pTF);
  const gE0 = (p) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [] });
  const gTC0 = gE0(pTC), gTE0 = gE0(pTE);
  const tBytes = tWords * 4 + tctlWords * 4 + 144;
  state.useT = useT;
  const e = await device.popErrorScope();
  { (globalThis.__vdRuleMarks ||= []).push({ name: "rule: popErrorScope returned", t: performance.now() }); }   // VD2
  if (e) errors.push({ source: "popErrorScope", pass: "eb_rule_create", message: String(e.message) });
  return {
    tParams, tBytes, tctlWords,
    encodeT(enc, { keepPre = false } = {}) {   // TA: after HA's pass, before d'
      if (keepPre) enc.copyBufferToBuffer(F.lam, 0, F.lamPre, 0, nPoints * 4);
      if (!state.useT) return;
      enc.clearBuffer(F.tctl, 0, (16 + nFibres) * 4);
      { const cp = enc.beginComputePass({ label: "ta_tcheck" }); cp.setPipeline(pTC); cp.setBindGroup(0, gTC0); cp.setBindGroup(1, gTC1); cp.setBindGroup(2, gTC2); cp.dispatchWorkgroups(Math.ceil(nPoints / 128)); cp.end(); }
      { const cp = enc.beginComputePass({ label: "ta_texact" }); cp.setPipeline(pTE); cp.setBindGroup(0, gTE0); cp.setBindGroup(1, gTE1); cp.setBindGroup(2, gTE2); cp.dispatchWorkgroups(nwgE); cp.end(); }
      { const cp = enc.beginComputePass({ label: "ta_tfix" }); cp.setPipeline(pTF); cp.setBindGroup(0, gTF0); cp.setBindGroup(1, gTF1); cp.setBindGroup(2, gTF2); cp.dispatchWorkgroups(nwgF); cp.end(); }
    },
    F, uBuf, bytes, fieldBytes, guardBytes, haBytes, WGSL_FIELD, nGuarded,
    set(opts) { state = { ...state, ...opts }; writeU(); },
    get state() { return state; },
    encodeLevel(enc) {
      { const cp = enc.beginComputePass({ label: "eb_level" }); cp.setPipeline(pL); cp.setBindGroup(0, gL); cp.dispatchWorkgroups(Math.ceil(nPoints / 256)); cp.end(); }
      { const cp = enc.beginComputePass({ label: "ha_plev" }); cp.setPipeline(pPL); cp.setBindGroup(0, gPL0); cp.setBindGroup(1, gPL1); cp.dispatchWorkgroups(Math.ceil(nPoints / 256)); cp.end(); }
    },
    encodePoint(enc) {
      { const cp = enc.beginComputePass({ label: "eb_rule_point" }); cp.setPipeline(pP); cp.setBindGroup(0, gP); cp.dispatchWorkgroups(Math.ceil(nPoints / 128)); cp.end(); }
      if (coop) { const cp = enc.beginComputePass({ label: "hb_rule_pguard" }); cp.setPipeline(pPGC); cp.setBindGroup(0, gPGC); cp.dispatchWorkgroups(nGuarded); cp.end(); }   // HB-6
      else { const cp = enc.beginComputePass({ label: "hb_rule_pguard" }); cp.setPipeline(pPG); cp.setBindGroup(0, gPG); cp.dispatchWorkgroups(Math.ceil(nGuarded / gpw)); cp.end(); }   // HB-1, HB-5
    },
    // HA: with K > 0 the addition follows the sweeps; keepEB copies EB's lambdas first (for the 'only lowered' check)
    encodeSweep(enc, { keepEB = false, keepPre = false } = {}) {
      { const cp = enc.beginComputePass({ label: "eb_rule_sweep" }); cp.setPipeline(pS); cp.setBindGroup(0, gS); cp.dispatchWorkgroups(Math.ceil(nFibres / 64)); cp.end(); }
      if (keepEB) enc.copyBufferToBuffer(F.lam, 0, F.lamEB, 0, nPoints * 4);
      if (state.K > 0) {
        enc.clearBuffer(F.fneed);
        enc.copyBufferToBuffer(F.flistInit, 0, F.flist, 0, 16);   // HB-4: count 0, y = z = 1
        { const cp = enc.beginComputePass({ label: "ha_check" }); cp.setPipeline(pHC); cp.setBindGroup(0, gHC0); cp.setBindGroup(1, gHC1); cp.dispatchWorkgroups(Math.ceil(nPoints / 128), state.K); cp.end(); }
        if (nGuardPlaces) {
          const cp = enc.beginComputePass({ label: "ha_guard" });
          cp.setPipeline(pHG); cp.setBindGroup(0, gHG0); cp.setBindGroup(1, gHG1);
          cp.dispatchWorkgroups(Math.ceil(nGuardPlaces / 128)); cp.end();
        }
        enc.copyBufferToBuffer(F.flist, 0, F.fargs, 0, 16);   // HB-4
        { const cp = enc.beginComputePass({ label: "ha_mid" }); cp.setPipeline(pH); cp.setBindGroup(0, gH0); cp.setBindGroup(1, gH1); cp.dispatchWorkgroupsIndirect(F.fargs, 0); cp.end(); }   // HB-4
        this.encodeT(enc, { keepPre });   // TA
        { const cp = enc.beginComputePass({ label: "hb_dout" }); cp.setPipeline(pD); cp.setBindGroup(0, gD); cp.dispatchWorkgroups(Math.ceil(nPoints / 256)); cp.end(); }   // HB-3
      }
    },
    clearHaStats() { device.queue.writeBuffer(F.hstat, 0, new Uint32Array(16)); },
    // TA: the counters (tctl[0..15]) of the frame just encoded are read by the caller (F.tctl)
    clearStats() { device.queue.writeBuffer(F.fstat, 0, new Uint32Array(8)); },
  };
}
