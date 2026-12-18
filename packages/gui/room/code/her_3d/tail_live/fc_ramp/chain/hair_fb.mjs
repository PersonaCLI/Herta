import * as DET from "./detmath.mjs";
// JOB L3e, unit FB: A CHANGED COPY of combined1/solver/hair_bd.mjs (sha256 5d8fc8ec..., fb_hold/copies.json; detmath.mjs is
// copied beside it unchanged). ONE change, where the finger may act (TAIL_BOW_PLAN.md FB step 4), marked "FB":
//   data.touchFrom (optional, Int32Array G): the first point of strand g the pointer may push. In the pointer's
//   collision pass (collidePointer) the points below it are not tested, and the pointer's edge pass (collideEdges) skips
//   every edge with an end below it. Nothing else: the reach (which guides the pointer is near, rLo / rHi, the wake of a
//   resting guide), the sub-step count, the sweeps, the static colliders, the projection, the joint limit and the pins
//   are the original's, so where the finger never comes within contact of a point below touchFrom every number is the
//   original's bit for bit. With touchFrom absent, or touchFrom[g] <= held[g], the code is the original's.
//   Counters (read only, no effect on any number): st.touchCut = points below touchFrom inside the reach (a wide test:
//   r + half a step's sweep + hairRadius + 2 mm + half the guide's longest segment); st.touchBlocked = points (or edges)
//   below touchFrom inside the finger's contact distance, which the original would have pushed and this one does not
//   (the rule acting); st.touchPushed = pointer pushes of a point below touchFrom (0 by construction).
// FB ROUND 2 (repair, fb_hold/r2/decision.json): data.sFrom (optional, Int32Array G): the root zone's arc s is measured from
//   point sFrom[g] - 1 instead of the last held point. FB passes a2's held, so the 4x stiffer root zone stays at the tie and
//   every free joint below the raised hold keeps a2's bending weight wJ (and bsW) bit for bit: "everything below the held
//   part is unchanged" (TAIL_BOW_PLAN.md FB step 3). Round 1's copy (s from the raised hold) is kept in fb_hold/r1/chain.
// solver_impl (Stage 1, hidden-length round): a direct, implicit per-strand solve of the FULL-LENGTH guides.
//
// Started from round 1's solver B (solver_b/implicit.mjs, sha1 675bb375: banded-Cholesky Projective-Dynamics bending,
// inverse statics, mass-weighted fast projection, pointer sweep with pinned re-solve, cohesion, sleep). Copied and
// reworked; solver_b/ is untouched. What changed and why is in the numbered notes below; the parts carried over keep
// solver B's comments. Ideas also credited: solver_coh (fix round) for yield/break of the coupling and for keeping the
// coupling inside the exact rest; solver_grid (fix round) for snapping in BOTH sleep modes so sleep is bit-identical.
//
// Each guide is a chain of count[g] points (the drawn 32 + 1..24 hidden ones, the same mass per metre); its first
// held[g] points are kinematic (the tie). Padding points count[g]..P-1 are never touched. Per step of h = 1/120 s:
//
//   1. Backward Euler with a CONSTANT per-guide matrix
//        A = M (1/h^2 + alpha/h) + K_bend + K_tension
//      K_bend = sum_k w_k B_k^T B_k, B_k x = x_{k-1} - 2 x_k + x_{k+1} (pentadiagonal), K_tension = sum_j kT_j D_j^T D_j,
//      D_j x = x_{j+1} - x_j, kT_j = T_j / L_j (the rest tension's geometric stiffness). NEW (vs solver B): the tension
//      is IMPLICIT. Solver B applied the rest tension T_j as an explicit follower force T_j n_j; at the top of a 0.9 m
//      chain T/L is ~1.5 x M/h^2, beyond what an explicit transverse term tolerates. Here the force T_j n_j is split
//      into kT_j e_j (implicit, in the matrix: it gives exactly the transverse stiffness T/L of a string) and
//      T_j n_j - kT_j e_j (explicit, from the iterate; zero transversally, it only cancels the spring's pull along the
//      edge, where the length projection rules anyway). At the iterate the sum is T_j n_j exactly, so the rest is
//      unchanged. The bending targets are solver B's: the joint's rest curvature (with the inverse-statics pre-stress)
//      rotated into the current frame of its parent edge, a Bishop frame transported from the fixed tie edge.
//   2. Inverse statics (solver B): the rest tension T_j = W_j . e_j (W_j = the weight below edge j) and a bending
//      pre-stress (solved tip to root) balance gravity at every free rest point, so the rest pose is an exact fixed
//      point while gravity stays in the dynamics (g = 9.81, never scaled). The pre-stress is a change of the natural
//      CURVATURE, never a pull toward rest positions. With a single strand's stiffness (the simulation's kBend /
//      density = 1.55e-3 m^3/s^2) the render's reshaped rest needs natural-curvature changes per joint of median 40 /
//      p90 103 / max 260 deg (drawn joints; the root joints median ~90, max 429): a strand pre-curled like a spring
//      that tension holds straight, which curls into folds whenever its tension drops in a swing (measured: 150-170 deg
//      folds at the knot). bendEI is therefore the stiffness of the BUNDLE a guide stands for (its fibres bound by
//      friction and cohesion: partial composite action), 0.008 = 5.2x the single strand: the pre-stress is then
//      median 7 / p90 19 / max 44 deg (drawn), 2 / 10 / 31 (hidden). rootBoost 3 over 4 cm is the simulation's own
//      stiffer root zone (80x over 6 cm), milder.
//   3. Contacts. The pointer capsule is swept in collision sub-steps of at most r/2 (points and edges, Coulomb friction
//      relative to its motion) and the points it holds are pinned for a re-solve through the same matrix (solver B).
//      The pointer meets a guide at r + hairRadius (3 mm: the bundle's own radius). Static colliders: points AND
//      segments are pushed out (NEW: segment vs capsule, incl. spheres: the bow), frictionless in position.
//   4. Inextensibility: mass-weighted fast projection (Newton, tridiagonal per guide), NEW: always to a tight tolerance
//      (fpTol 1e-6; solver B stopped at 5e-4, which left a dead zone in which a strand had no length stiffness at all),
//      alternating with static push-outs until a push-out after a projection finds nothing (the pointer pushes only in
//      the early rounds: in a pinch the hair stays inside the finger, which is not drawn). A gross failure of the
//      projection (an edge collapsed by a fast pointer at the knot) puts the guide back where it began the step
//      (stats.fpRestores); solver B's rebuild from the tie threw tails along noisy directions and is gone.
//   4b. The joint-angle limit (the tip treatment, solver_grid's idea): a joint turning more than max(38 deg, rest +
//      15 deg), at most 42, has its child edge turned back to the limit (before the projection, and once more after the
//      contacts). The free end is now the hidden tip, which whipped into 100-170 deg folds without it.
//   5. v = (x - x_n) / h, clamped to vmax, quadratic drag (0); a non-finite guide is put back where it was.
//      Damping, all of it: linear drag alpha = 1.8 /s (the simulation's air drag 1.0 /s plus the share of its chair
//      and hair-hair friction that stopped its swing by 4.5 s, lumped as a linear rate so nothing holds the hair off
//      rest); the integrator's own ~0.15 /s (free swing with alpha 0); hair-hair coupling (6) on relative motion only.
//   6. Hair-hair coupling (NEW form): after every guide has stepped, rest neighbours on different guides at the same
//      height in the lock exchange velocity: dv = couple * w(d) * (relative velocity minus a dead zone of coupleV0).
//      Momentum conserving per pair, purely dissipative (it only removes relative velocity: hair-hair friction), zero at
//      rest, fading with the pair's separation to coupleRmax (the finger parts the lock into legs; a pair that comes
//      back within range couples again). The dead zone makes it EXACTLY zero for slow relative motion, so a resting
//      guide is never nudged by a slowly settling neighbour (what keeps sleep bit-identical).
//   7. Snap and sleep: a guide whose every free point is within snapEps of rest and slower than snapVel is put exactly
//      on rest with zero velocity and held there until something touches it (the pointer's reach, a coupling above its
//      dead zone). This runs whether sleep is on or off (part of the dynamics; 1e-6 m = 0.001 px; the rest is a fixed
//      point to ~2e-12 m anyway); sleep only skips the computation that would return exactly that state: the motion is
//      bit-identical with sleep on and off (checked: idle, offline_flick, fan, press_hold, jab).
//   Kept in the file but OFF (each measured and rejected): position links between neighbours (link > 0: a rubber
//   sheet, coherence 0.05-0.14x, and mirrored arrangements that never return), Gauss-Seidel warm start of the
//   projection (fpGs: settles into folds), path sampling against the colliders (ccdStep: strands tore), the move
//   clamp (moveClamp: tears chains), solver B's walk from the tie (pinchWalk: folds at the knot), chairDamp.
//
// Interface (Stage 1): createSolver(data, params) -> {name, x, xPrev, step(dt, capsules), reset(), stats()}.
// No allocation inside step(). Imports nothing.

export const DEFAULTS = {
  gravity: 9.81,
  bendEI: 0.008, // bending stiffness per unit linear density (m^3/s^2) of the bundle a guide stands for: ~5x the
  //              simulation's single strand (kBend 2.08e-5 / density 0.01344 = 1.55e-3); see the notes
  rootBoost: 3.0, // bending stiffer near the tie: EI * (1 + rootBoost * exp(-s / rootLen)), s = arc from the last held point
  rootLen: 0.04, // m (the simulation's own root zone: 80x over 6 cm)
  alpha: 1.8, // linear drag (1/s): dv/dt = -alpha v (the simulation's air drag 1.0 plus the friction that stopped its swing)
  beta: 0, // bending strain-rate damping (s): (1 + beta/h) K_bend
  drag: 0, // quadratic drag (1/m): v <- v / (1 + drag |v| h)
  tensionImplicit: 1, // share of the rest tension's geometric stiffness put in the matrix (1 = all; 0 = solver B)
  iterations: 1, // local/global iterations per step
  fpTol: 1e-6, // relative stretch below which the length projection stops
  fpMax: 12,
  fpGs: 1e9, // relative stretch above which Gauss-Seidel sweeps run before Newton (off: from far away they settle into folds)
  newtonDamp: 1e9, // Newton steps are scaled by newtonDamp / residual above it (off by default)
  fpFtl: 0.01, // residual after Newton and the sweeps above which the chain is rebuilt from the tie (solver B's last
  //              resort; it folds strands, so only for gross failures)
  sweepBoth: false, // after every pointer collision sub-step: a forward and a backward length sweep over the guide
  contactSolve: true, // re-solve with the pointer's contact points pinned
  maxPins: 2,
  muPointer: 0.5, // Coulomb friction against the pointer capsule
  margin: 0.0002, // push-out distance beyond a static collider's surface (m); rest points are >= 0.5 mm away
  hairRadius: 0.003, // m: the pointer meets a guide at r + hairRadius (a guide is the centreline of a bundle)
  segMargin: 0.0002, // the same for segments (each segment's own rest clearance caps it)
  segStatic: true, // segment vs static capsule push-out
  segCap: 3, // a segment push moves an end by at most segCap x the depth per pass
  chairDamp: 0, // viscous tangential damping at static contacts (1/s): chair / back friction without memory
  contactMass: 2, // points in contact weigh this much more in the length projection
  contactRounds: 4, // length projection / static push-out rounds while contacts persist
  extraTol: 0.005, // stretch left after them that triggers extra rounds
  extraRounds: 8,
  lengthWin: 0.008, // stretch still left after those: the lengths win
  staticInSweep: true, // push out of the static colliders after every pointer collision sub-step
  pinchTol: 0.004, // stretch left after the rounds that triggers the collision-aware walk from the tie (pinchWalk on)
  pinchWalk: false, // solver B's walk from the tie; off: it folded strands at the knot
  contactMassPointer: 1, // points the pointer holds weigh this much more in the length projection
  vmax: 8, // velocity clamp (m/s)
  moveClamp: false, // a point moves at most vmax / 120 s per step (off: clamping after the projection tears chains)
  ccdStep: 0, // m: a point moving farther in a step has its path sampled against the static colliders (0 = off: the
  //                 contact rounds could not reconcile the stopped points, strands tore; kept for the record)
  jitter: 0.1, // per-guide stiffness and mass jitter (+-)
  turnLimit: true, // the joint-angle limit (the tip treatment)
  turnMin: 38, // deg
  turnMargin: 15, // deg above the joint's rest turn
  turnMax: 42, // deg
  turnStep: 1e9, // m: the limit moves a point at most this far per step (off: 2 mm and 6 mm traded thrown tails for
  //                 more folds, quick suite 72 and 75 of 97 against 78)
  // hair-hair coupling (velocity level)
  couple: 20, // rate (1/s) at which neighbours' relative velocity is removed (hair-hair friction)
  coupleR0: 0.012, // m: rest distance within which points of different guides are neighbours
  coupleRmax: 0.03, // m: the coupling fades to zero at this current distance
  coupleK: 3, // neighbours per point
  coupleMatCm: 3, // |material coordinate difference| allowed for a pair (cm): the same height in the lock
  coupleV0: 0.002, // m/s: dead zone of the relative speed (exactly no coupling below it)
  coupleEvery: 2, // run the coupling every n-th step (with n times the strength)
  coupleHidden: true, // hidden points take part
  // position links (cohesion with yield / break / re-form, and volume)
  link: 0, // stiffness per pass toward the rest distance (0 = off)
  linkCompress: 0, // extra stiffness against compression below linkMin x the rest distance (volume)
  linkMin: 0.5,
  linkR0: 0.015, // m: rest distance within which points of different guides are linked
  linkK: 3, // links per point (nearest)
  linkMatCm: 2, // |material coordinate difference| allowed (cm)
  linkYield: 0.002, // m beyond the rest distance: full strength up to here
  linkBreak: 0.008, // m: the link breaks here
  linkReform: 0.002, // m: a broken link re-forms when back within this of its rest distance
  linkDead: 2e-6, // m: dead zone (exactly no correction inside it)
  linkPasses: 1,
  linkHidden: true,
  sleep: true,
  snapEps: 1e-6, // m
  snapVel: 1e-5, // m/s
  gridCell: 0.012, // static-collider broadphase cell (m)
  staticPad: 0.004, // m: per-point clearance bookkeeping cap
  warmup: true,
  profile: false, // per-phase timing in stats().profile (adds timer calls)
  // ---- audit1/contact variants (all off = the base, bit for bit) ----
  trace: null, // {g, fn(tag, g, Y, Xn, contact, b, n, st)}: stage hook for one guide (diagnosis)
  restoreMode: "freeze", // what a gross projection failure does. "freeze" = the base (the guide back at its step
  //                        start, zero velocity). "relax" = the unconstrained solve is kept, lengths by plain sweeps,
  //                        statics pushed out (the strand keeps moving, never frozen). "yield" = first the contact
  //                        phase again WITHOUT the pointer (the finger yields to this guide for the step), then relax.
  //                        "backtrack" = (yield, then) the contact phase again from HALF, then a QUARTER of the solve's
  //                        displacement, then relax
  yieldOnPinch: false, // a pinch the rounds cannot resolve (the base lets the lengths win): the contact phase is redone
  //                      without the pointer first
  ptrPushCap: 0, // m per step (0 = off): the pointer moves a hair point at most this far per step (a soft finger: hair
  //                it cannot move fast enough passes through it)
  staticPins: 0, // (0 = off) up to this many points per guide that a static collider pushed out this step enter the
  //                re-solve as constraints along their contact normal (the strand is solved again with those points
  //                kept on their contact planes: the contact force acts in the dynamics, not only as a correction)
  staticPinZone: 0, // only the first n free points of a guide are eligible (0 = all): the root at the bow
  limit2: true, // the joint limit's second pass, after the contacts
  turnRate: 0, // deg per step (0 = off): a joint over its limit is turned back by at most this much per step
  entrySide: false, // a point deep inside a capsule is pushed out on the side it came from (not through the axis)
  finalPush: 0, // final static push-out passes after everything (no projection after them)
  limitSkipContact: false, // the joint limit leaves points alone that rest on a static collider (the limit must not
  //                          lever a root point into the bow)
  limitMaxMove: 0, // m: the joint limit is skipped for a guide when it would move a point farther than this in one
  //                  step (0 = off): a 170 deg fold is opened by the dynamics over a few steps, not thrown open
  contactMassStatic: 0, // > 0: replaces contactMass for points on a static collider in the length projection
  tangentProj: false, // length projection: a point on a static collider takes only the part of a correction that
  //                     does not move it INTO the collider (the rest goes to its neighbour)
  pushVelCap: -1, // m/s (< 0 = off): a point's velocity ALONG its accumulated static push-out direction is limited to
  //                 this (0 = inelastic: a push-out moves the point but does not throw it)
  noLengthsWin: false, // a pinch that leaves the lengths off after the extra rounds: the static colliders win (the
  //                      strand is left slightly stretched this step) instead of the lengths
  // ---- combined1/damping: variable bending strain-rate damping (off = impl_v2s, step for step) ----
  bdOn: false, // joint k's damping beta * w_k is scaled by s_k in [0, 1], taken from the guide's state at the step start;
  //              the guide's matrix is assembled and factored again every step (it is no longer constant)
  bdDev0: 0, // deg: s = 1 while the joint's bending deviates from its rest shape by less than this ...
  bdDev1: 0, // deg: ... fading (smoothstep) to 0 at this deviation (<= 0: no deviation fade)
  bdDevMode: 0, // 0: |second difference now - the rest one carried in the parent frame| / segment length (a vector
  //               measure: a bend sideways counts in full); 1: |turn angle - rest turn angle| (the contact gate's measure)
  bdDevPad: 0, // joints: a joint takes the smallest deviation fade within this many joints either side (a fold takes
  //              the damping off its neighbours too, so it can spread out and straighten as an undamped strand does)
  bdDevFar0: 0, // deg: the fade's two angles along the length (from bdDevCm1 of material on); bdDev0 / bdDev1 hold up
  bdDevFar1: 0, // to bdDevCm0 (the hinge), blended in between (<= 0: bdDev0 / bdDev1 everywhere)
  bdDevCm0: 12, // cm of material
  bdDevCm1: 24, // cm of material
  bdRate0: 0, // rad/s per joint (0 = off): s falls with the joint's bending RATE r at the step start
  bdRatePow: 1, // 1: s = 1 / sqrt(1 + (r/r0)^2), the damping moment saturates at beta w r0 (a regularised friction);
  //               2: s = 1 / (1 + (r/r0)^2), the moment peaks at r0 and falls to nothing
  bdPtr: 0, // 0 off; 1: joints inside the pointer's reach (+- bdPtrPad points) are undamped this step; 2: the whole
  //           guide is undamped while the pointer reaches it
  bdPtrPad: 2, // points (bdPtr 1)
  bdPtrRec: 0, // s: after the pointer leaves the guide (bdPtr 2) or the joint (bdPtr 1) the damping comes back
  //              linearly over this time (0: at the next step)
  bdMat0: 0, // cm of material from the tie: damping only between bdMat0 and bdMat1 ...
  bdMat1: 0, // ... (<= 0: no window)
  bdMatFade: 2, // cm: the window's edges fade over this length
  bdMin: 0, // floor of s (a share of the damping that is always on)
  // ---- combined1/damping, second form: damping of the SMOOTHED bending rate (off = impl_v2s, step for step) ----
  bsOn: false, // a strain-rate damping of the bending seen at DOUBLE spacing, (x[k-2] - 2 x[k] + x[k+2]) / 4 = the mean
  //              (1 2 1)/4 of three neighbouring joints' second differences: a bend spread over joints is damped as
  //              beta damps it, a zig-zag (neighbouring joints turning opposite ways) not at all. It is applied to the
  //              velocities at the start of each step, (M + h bsBeta K_s) v = M v, by its own constant banded factor
  //              (even and odd points decouple); the main matrix is untouched (with beta 0: impl_v2s's own)
  bsBeta: 0, // s
  bsPtr: 0, // 1: a guide the pointer reaches this step is not filtered
  bsMat0: 0, // cm of material: the damping only between bsMat0 and bsMat1 (<= 0: everywhere), edges fading over
  bsMat1: 0, //                 bsMatFade cm
  bsMatFade: 2,
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// static capsule broadphase (solver B's): per cell the capsules whose surface + pad can reach it, and clear[c] = a
// lower bound of the distance from any point of cell c to every capsule surface (capped at 5 cm)
function buildGrid(capsules, cell, pad) {
  const n = capsules.length;
  const cap = new Float64Array(Math.max(1, n) * 8); // ax ay az ux uy uz r invuu
  if (!n) return { n: 0, cap, lo: [0, 0, 0], nx: 0, ny: 0, nz: 0, cell, off: new Int32Array(1), idx: new Int32Array(0), clear: new Float32Array(1) };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const c = capsules[i];
    const ux = c.b[0] - c.a[0], uy = c.b[1] - c.a[1], uz = c.b[2] - c.a[2];
    const uu = ux * ux + uy * uy + uz * uz;
    cap.set([c.a[0], c.a[1], c.a[2], ux, uy, uz, c.r, uu > 1e-18 ? 1 / uu : 0], i * 8);
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], c.a[k] - c.r, c.b[k] - c.r);
      hi[k] = Math.max(hi[k], c.a[k] + c.r, c.b[k] + c.r);
    }
  }
  const CAP = 0.05;
  for (let k = 0; k < 3; k++) { lo[k] -= cell + CAP; hi[k] += cell + CAP; }
  const nn = [0, 0, 0];
  for (let k = 0; k < 3; k++) nn[k] = Math.max(1, Math.ceil((hi[k] - lo[k]) / cell));
  const [nx, ny, nz] = nn;
  const lists = Array.from({ length: nx * ny * nz }, () => []);
  const halfDiag = 0.5 * Math.sqrt(3) * cell;
  for (let i = 0; i < n; i++) {
    const c = capsules[i];
    const r = c.r + pad;
    const i0 = [], i1 = [];
    for (let k = 0; k < 3; k++) {
      i0[k] = Math.max(0, Math.floor((Math.min(c.a[k], c.b[k]) - r - halfDiag - lo[k]) / cell));
      i1[k] = Math.min(nn[k] - 1, Math.floor((Math.max(c.a[k], c.b[k]) + r + halfDiag - lo[k]) / cell));
    }
    const o = i * 8;
    for (let z = i0[2]; z <= i1[2]; z++) for (let y = i0[1]; y <= i1[1]; y++) for (let x = i0[0]; x <= i1[0]; x++) {
      const px = lo[0] + (x + 0.5) * cell, py = lo[1] + (y + 0.5) * cell, pz = lo[2] + (z + 0.5) * cell;
      const wx = px - cap[o], wy = py - cap[o + 1], wz = pz - cap[o + 2];
      let t = (wx * cap[o + 3] + wy * cap[o + 4] + wz * cap[o + 5]) * cap[o + 7];
      t = Math.max(0, Math.min(1, t));
      const dx = wx - t * cap[o + 3], dy = wy - t * cap[o + 4], dz = wz - t * cap[o + 5];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d - r > halfDiag) continue;
      lists[(z * ny + y) * nx + x].push(i);
    }
  }
  const off = new Int32Array(lists.length + 1);
  for (let i = 0; i < lists.length; i++) off[i + 1] = off[i] + lists[i].length;
  const idx = new Int32Array(off[lists.length]);
  for (let i = 0; i < lists.length; i++) idx.set(lists[i], off[i]);
  const clear = new Float32Array(nx * ny * nz).fill(CAP);
  for (let i = 0; i < n; i++) {
    const c = capsules[i], o = i * 8;
    const i0 = [], i1 = [];
    for (let k = 0; k < 3; k++) {
      i0[k] = Math.max(0, Math.floor((Math.min(c.a[k], c.b[k]) - c.r - CAP - halfDiag - lo[k]) / cell));
      i1[k] = Math.min(nn[k] - 1, Math.floor((Math.max(c.a[k], c.b[k]) + c.r + CAP + halfDiag - lo[k]) / cell));
    }
    for (let z = i0[2]; z <= i1[2]; z++) for (let y = i0[1]; y <= i1[1]; y++) for (let x = i0[0]; x <= i1[0]; x++) {
      const px = lo[0] + (x + 0.5) * cell, py = lo[1] + (y + 0.5) * cell, pz = lo[2] + (z + 0.5) * cell;
      const wx = px - cap[o], wy = py - cap[o + 1], wz = pz - cap[o + 2];
      let t = (wx * cap[o + 3] + wy * cap[o + 4] + wz * cap[o + 5]) * cap[o + 7];
      t = Math.max(0, Math.min(1, t));
      const dx = wx - t * cap[o + 3], dy = wy - t * cap[o + 4], dz = wz - t * cap[o + 5];
      const b = Math.sqrt(dx * dx + dy * dy + dz * dz) - c.r - halfDiag;
      const k = (z * ny + y) * nx + x;
      if (b < clear[k]) clear[k] = b;
    }
  }
  return { n, cap, lo, nx, ny, nz, cell, off, idx, clear };
}

// rest-neighbour pairs between free points of different guides at the same height in the lock (each pair once)
function buildPairs(rest, G, P, cnt, held, drawnP, mat, R0, K, matTol, hidden) {
  const pts = [];
  for (let g = 0; g < G; g++) for (let i = held[g]; i < cnt[g]; i++) if (hidden || i < drawnP) pts.push(g * P + i);
  const key = (x, y, z) => `${Math.floor(x / R0)},${Math.floor(y / R0)},${Math.floor(z / R0)}`;
  const cells = new Map();
  for (const p of pts) {
    const k = key(rest[3 * p], rest[3 * p + 1], rest[3 * p + 2]);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(p);
  }
  const seen = new Set();
  const out = [];
  for (const p of pts) {
    const gx = Math.floor(rest[3 * p] / R0), gy = Math.floor(rest[3 * p + 1] / R0), gz = Math.floor(rest[3 * p + 2] / R0);
    const cand = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const l = cells.get(`${gx + a},${gy + b},${gz + c}`);
      if (!l) continue;
      for (const q of l) {
        if (Math.floor(q / P) === Math.floor(p / P)) continue;
        if (mat && Math.abs(mat[q] - mat[p]) > matTol) continue;
        const dx = rest[3 * q] - rest[3 * p], dy = rest[3 * q + 1] - rest[3 * p + 1], dz = rest[3 * q + 2] - rest[3 * p + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < R0) cand.push([d, q]);
      }
    }
    cand.sort((u, v) => u[0] - v[0] || u[1] - v[1]);
    for (let k = 0; k < Math.min(K, cand.length); k++) {
      const q = cand[k][1];
      const s = p < q ? `${p}:${q}` : `${q}:${p}`;
      if (seen.has(s)) continue;
      seen.add(s);
      out.push(p, q);
    }
  }
  return Int32Array.from(out);
}

export function createSolver(data, params = {}) {
  const prm = Object.assign({}, DEFAULTS, params);
  const G = data.G, P = data.P, N = G * P;
  const drawnP = data.drawnP || P;
  const cnt = new Int32Array(G);
  for (let g = 0; g < G; g++) cnt[g] = data.count ? data.count[g] : P;
  const held = Int32Array.from(data.held);
  // FB: the first point of each strand the pointer may push (at least held[g])
  const TFROM = new Int32Array(G);
  for (let g = 0; g < G; g++) TFROM[g] = data.touchFrom && data.touchFrom[g] > held[g] ? data.touchFrom[g] : held[g];
  // FB round 2: the point the root zone's arc s is measured from (rootBoost: EI (1 + rootBoost exp(-s / rootLen))). data.sFrom
  // = a2's held, so the free joints below a raised hold keep a2's bending weights (and the smoothed-rate damping's, wJ / 16)
  // exactly; absent, or not in 1..held[g], it is held[g] (the original's).
  const SFROM = new Int32Array(G);
  for (let g = 0; g < G; g++) SFROM[g] = data.sFrom && data.sFrom[g] >= 1 && data.sFrom[g] < held[g] ? data.sFrom[g] : held[g];
  const rest = Float64Array.from(data.rest);
  const mat = data.materialCm || null;
  const gz = -prm.gravity;
  const ITER = Math.max(1, prm.iterations | 0);
  const FPTOL = prm.fpTol, FPMAX = Math.max(1, prm.fpMax | 0), FP_HARD = 1e-3, PINCH_TOL = prm.pinchTol, WALK_IT = 24, PINCH_WALK = !!prm.pinchWalk;
  const STATIC_IN_SWEEP = !!prm.staticInSweep, SEG_STATIC = !!prm.segStatic, SEG_CAP = prm.segCap;
  const DRAG = prm.drag, CREPS = Math.max(1, prm.contactRounds | 0);
  const ALPHA = prm.alpha, BETA = prm.beta, MARGIN = prm.margin, VMAX = prm.vmax, HAIR_R = prm.hairRadius;
  const MU_P = prm.muPointer, CMASS = 1 / prm.contactMass, CMASS_P = 1 / prm.contactMassPointer, CHAIR = prm.chairDamp;
  const PINS = prm.contactSolve ? Math.max(0, prm.maxPins | 0) : 0;
  const PROF = !!prm.profile, SWEEP_BOTH = !!prm.sweepBoth, TURN_LIMIT = !!prm.turnLimit, TURN_STEP = prm.turnStep, CCD_STEP = prm.ccdStep, MOVE_CLAMP = !!prm.moveClamp;
  const FP_GS = prm.fpGs, FP_FTL = prm.fpFtl, NEWTON_DAMP = prm.newtonDamp;
  const EXTRA_TOL = prm.extraTol, EXTRA_ROUNDS = prm.extraRounds | 0, LEN_WIN = prm.lengthWin;
  const FPLOG = !!prm.fpLog;
  const DBG_G = prm.dbgGuide ?? -1, DBG_J = prm.dbgPoint ?? 1, dbgLog = [];
  const TRACE = prm.trace || null;
  const R_BACK = prm.restoreMode === "backtrack", R_YIELD = prm.restoreMode === "yield" || R_BACK, R_RELAX = prm.restoreMode === "relax" || R_YIELD;
  const YIELD_PINCH = !!prm.yieldOnPinch, PTR_CAP = prm.ptrPushCap, LIMIT2 = prm.limit2 !== false;
  const TURN_RATE = prm.turnRate > 0 ? (prm.turnRate * Math.PI) / 180 : 0;
  const ppush = new Float64Array(N); // (audit) per point: how far the pointer has moved it this step
  const SPINS = Math.max(0, prm.staticPins | 0), SZONE = Math.max(0, prm.staticPinZone | 0);
  let pinched = false;
  const ENTRY_SIDE = !!prm.entrySide, FINAL_PUSH = prm.finalPush | 0;
  const LIMIT_SKIP_CONTACT = !!prm.limitSkipContact, LIMIT_MAX_MOVE = prm.limitMaxMove;
  const CMASS_S = prm.contactMassStatic > 0 ? 1 / prm.contactMassStatic : 0;
  const TANGENT = !!prm.tangentProj, PUSH_VCAP = prm.pushVelCap, PUSH_ACC = prm.pushVelCap >= 0, NO_LEN_WIN = !!prm.noLengthsWin;
  // (combined1/damping)
  const BD = !!prm.bdOn && prm.beta > 0;
  const BD_DEV = BD && prm.bdDev1 > 0, BD_D0 = (prm.bdDev0 * Math.PI) / 180, BD_D1 = (prm.bdDev1 * Math.PI) / 180, BD_DMODE = prm.bdDevMode | 0;
  const BD_DC0 = DET.cos(BD_D0), BD_DC1 = DET.cos(BD_D1), BD_IDW = BD_D1 > BD_D0 ? 1 / (BD_D1 - BD_D0) : 0;
  const BD_RATE = BD && prm.bdRate0 > 0, BD_IR2 = prm.bdRate0 > 0 ? 1 / (prm.bdRate0 * prm.bdRate0) : 0, BD_RPOW = prm.bdRatePow | 0;
  const BD_PTR = BD ? prm.bdPtr | 0 : 0, BD_PAD = prm.bdPtrPad | 0, BD_REC = prm.bdPtrRec, BD_MIN = prm.bdMin, BD_DPAD = prm.bdDevPad | 0;
  let bdStep = 0;
  const BS = !!prm.bsOn && prm.bsBeta > 0, BS_BETA = prm.bsBeta, BS_PTR = prm.bsPtr | 0;
  let fpFailed = false; // set by sweepLengths when the projection failed grossly (this guide, this step)
  const fpLog = [], fpEntry = [];
  const fpHist = new Float64Array(64);

  // ---- per point / edge / joint arrays (indexed g*P + j) ----
  const L0 = new Float64Array(N), iL0 = new Float64Array(N);
  const mass = new Float64Array(N), invM = new Float64Array(N);
  const wJ = new Float64Array(N); // bending weight of joint k (stencil k-1, k, k+1)
  const cJ = new Float64Array(N * 3); // w_k * (joint k's target in its parent edge's frame)
  const Tn = new Float64Array(N); // rest tension of edge j
  const kT = new Float64Array(N); // implicit tension stiffness of edge j (T_j / L_j, >= 0)
  const restCos = new Float64Array(N);
  const turnCos = new Float64Array(N), turnSin = new Float64Array(N); // the joint-angle limit
  const t0 = new Float64Array(G * 3), u0 = new Float64Array(G * 3);
  const cst = new Float64Array(N * 3); // -K_fh x_h : the held points' share of K, constant
  const K0 = new Float64Array(N), K1 = new Float64Array(N), K2 = new Float64Array(N); // K_ff bands (i,i), (i,i-1), (i,i-2)
  const Kb0 = new Float64Array(N), Kb1 = new Float64Array(N), Kb2 = new Float64Array(N); // bending part alone (beta)
  // (combined1/damping) per joint: the rest second difference in the parent edge's frame, 1 / segment length, the
  // rest turn's sine, the material window's share; per guide: the step the pointer last reached it; scratch c_k
  const rJ = new Float64Array(BD ? N * 3 : 0), ilJ = new Float64Array(BD ? N : 0), rSin = new Float64Array(BD ? N : 0);
  const bdMatS = new Float64Array(BD ? N : 0), bdLast = new Int32Array(BD ? G : 0), bdC = new Float64Array(P + 3), bdF = new Float64Array(P + 3);
  const bdCp = new Float64Array(BD ? N : 0).fill(NaN); // per joint: the c_k the guide's factor in place was made from
  const bdD0 = new Float64Array(BD_DEV ? N : 0), bdD1 = new Float64Array(BD_DEV ? N : 0), bdIw = new Float64Array(BD_DEV ? N : 0), bdDc0 = new Float64Array(BD_DEV ? N : 0), bdDc1 = new Float64Array(BD_DEV ? N : 0); // per joint: the deviation fade's angles
  const bdJLast = new Int32Array(BD && (prm.bdPtr | 0) === 1 && prm.bdPtrRec > 0 ? N : 0); // per joint: the step the pointer last reached it
  // the smoothed-rate damping: its joint weights, the factor of M + h bsBeta K_s (bands at point distance 2 and 4), scratch
  const bsW = new Float64Array(BS ? N : 0), S0 = new Float64Array(BS ? N : 0), S1 = new Float64Array(BS ? N : 0), S2 = new Float64Array(BS ? N : 0);
  const bsA0 = new Float64Array(P + 5), bsA1 = new Float64Array(P + 5), bsA2 = new Float64Array(P + 5), bsY = new Float64Array(P + 5);
  const C0 = new Float64Array(N), C1 = new Float64Array(N), C2 = new Float64Array(N); // Cholesky of A
  const jitS = new Float64Array(G), jitM = new Float64Array(G);
  const sMat = new Float64Array(N); // arc length from the last held point (m)
  const rnd = mulberry32((data.jitterSeed ?? 1) >>> 0);
  {
    const GO = data.jitterOf ? data.jitterTotal : G;
    const js = new Float64Array(GO), jm = new Float64Array(GO);
    for (let g = 0; g < GO; g++) {
      js[g] = 1 + prm.jitter * (2 * rnd() - 1);
      jm[g] = 1 + prm.jitter * (2 * rnd() - 1);
    }
    for (let g = 0; g < G; g++) { const o = data.jitterOf ? data.jitterOf[g] : g; jitS[g] = js[o]; jitM[g] = jm[o]; }
  }
  const cam = data.camera;
  const ref = cam && cam.right ? cam.right : [1, 0, 0];

  const tauX = new Float64Array(P), tauY = new Float64Array(P), tauZ = new Float64Array(P);
  const fbX = new Float64Array(P), fbY = new Float64Array(P), fbZ = new Float64Array(P);
  const ex = new Float64Array(P), ey = new Float64Array(P), ez = new Float64Array(P);
  let maxPreTurn = 0;
  const preTurn = new Float64Array(N); // per joint: the natural-curvature change the inverse statics needed (rad) // the largest natural-curvature change the inverse statics needed (rad, for the report)

  for (let g = 0; g < G; g++) {
    const h = held[g], b = g * P, n = cnt[g];
    for (let j = 0; j < n - 1; j++) {
      const i = (b + j) * 3;
      const dx = rest[i + 3] - rest[i], dy = rest[i + 4] - rest[i + 1], dz = rest[i + 5] - rest[i + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      L0[b + j] = l;
      iL0[b + j] = 1 / l;
      ex[j] = dx / l; ey[j] = dy / l; ez[j] = dz / l;
    }
    for (let j = SFROM[g]; j < n; j++) sMat[b + j] = sMat[b + j - 1] + L0[b + j - 1];   // FB round 2: from a2's last held point (was j = h)
    for (let j = 0; j < n; j++) {
      const la = j > 0 ? L0[b + j - 1] : 0, lb = j < n - 1 ? L0[b + j] : 0;
      const m = jitM[g] * 0.5 * (la + lb);
      mass[b + j] = m;
      invM[b + j] = j >= h ? 1 / m : 0;
    }
    for (let k = h - 1; k <= n - 2; k++) {
      const lj = 0.5 * (L0[b + k - 1] + L0[b + k]);
      const s = sMat[b + k];
      wJ[b + k] = (jitS[g] * prm.bendEI * (1 + prm.rootBoost * DET.exp(-s / prm.rootLen))) / (lj * lj * lj);
      restCos[b + k] = ex[k - 1] * ex[k] + ey[k - 1] * ey[k] + ez[k - 1] * ez[k];
      const rt = (DET.acos(Math.max(-1, Math.min(1, restCos[b + k]))) * 180) / Math.PI;
      const lim = (Math.min(prm.turnMax, Math.max(prm.turnMin, rt + prm.turnMargin)) * Math.PI) / 180;
      turnCos[b + k] = DET.cos(lim); turnSin[b + k] = DET.sin(lim);
    }
    // rest tension: the weight below each edge along the edge
    let Wz = 0;
    for (let j = n - 2; j >= h - 1; j--) {
      Wz += mass[b + j + 1] * gz;
      Tn[b + j] = Wz * ez[j];
      kT[b + j] = (prm.tensionImplicit * Math.max(0, Tn[b + j])) / L0[b + j];
    }
    // K bands (free x free) and the held coupling: bending stencils and tension springs
    const addK = (ia, ic, v, bend) => {
      if (ia < h) return;
      if (ic < h) {
        const q = (b + ic) * 3;
        cst[(b + ia) * 3] -= v * rest[q];
        cst[(b + ia) * 3 + 1] -= v * rest[q + 1];
        cst[(b + ia) * 3 + 2] -= v * rest[q + 2];
      } else if (ic === ia) { K0[b + ia] += v; if (bend) Kb0[b + ia] += v; }
      else if (ia - ic === 1) { K1[b + ia] += v; if (bend) Kb1[b + ia] += v; }
      else if (ia - ic === 2) { K2[b + ia] += v; if (bend) Kb2[b + ia] += v; }
    };
    for (let k = h - 1; k <= n - 2; k++) {
      const w = wJ[b + k];
      const stn = [k - 1, k, k + 1], be = [1, -2, 1];
      for (let a = 0; a < 3; a++) for (let c = 0; c < 3; c++) addK(stn[a], stn[c], w * be[a] * be[c], true);
    }
    for (let j = h - 1; j <= n - 2; j++) {
      const k = kT[b + j];
      if (!(k > 0)) continue;
      addK(j, j, k, false); addK(j + 1, j + 1, k, false); addK(j, j + 1, -k, false); addK(j + 1, j, -k, false);
    }
    // inverse statics: the residual of gravity + rest tension at each free point, carried by a bending pre-stress
    for (let i = h; i < n; i++) {
      let fx = 0, fy = 0, fz = mass[b + i] * gz;
      if (i <= n - 2) { const T = Tn[b + i]; fx += T * ex[i]; fy += T * ey[i]; fz += T * ez[i]; }
      { const T = Tn[b + i - 1]; fx -= T * ex[i - 1]; fy -= T * ey[i - 1]; fz -= T * ez[i - 1]; }
      fbX[i] = -fx; fbY[i] = -fy; fbZ[i] = -fz;
    }
    tauX.fill(0); tauY.fill(0); tauZ.fill(0);
    const tA = (k, arr) => (k >= h - 1 && k <= n - 2 ? arr[k] : 0);
    for (let i = n - 1; i >= h; i--) {
      tauX[i - 1] = -fbX[i] + 2 * tA(i, tauX) - tA(i + 1, tauX);
      tauY[i - 1] = -fbY[i] + 2 * tA(i, tauY) - tA(i + 1, tauY);
      tauZ[i - 1] = -fbZ[i] + 2 * tA(i, tauZ) - tA(i + 1, tauZ);
    }
    // rest frames along the chain and the targets in the parent frame
    let tx = ex[h - 2], ty = ey[h - 2], tz = ez[h - 2];
    let dref = ref[0] * tx + ref[1] * ty + ref[2] * tz;
    let ux = ref[0] - dref * tx, uy = ref[1] - dref * ty, uz = ref[2] - dref * tz;
    let un = Math.sqrt(ux * ux + uy * uy + uz * uz);
    if (un < 1e-6) { dref = tz; ux = -dref * tx; uy = -dref * ty; uz = 1 - dref * tz; un = Math.sqrt(ux * ux + uy * uy + uz * uz); }
    ux /= un; uy /= un; uz /= un;
    t0[g * 3] = tx; t0[g * 3 + 1] = ty; t0[g * 3 + 2] = tz;
    u0[g * 3] = ux; u0[g * 3 + 1] = uy; u0[g * 3 + 2] = uz;
    for (let k = h - 1; k <= n - 2; k++) {
      const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
      const ia = (b + k - 1) * 3, ib = (b + k) * 3, ic = (b + k + 1) * 3;
      const w = wJ[b + k];
      const px = rest[ia] - 2 * rest[ib] + rest[ic] - tauX[k] / w;
      const py = rest[ia + 1] - 2 * rest[ib + 1] + rest[ic + 1] - tauY[k] / w;
      const pz = rest[ia + 2] - 2 * rest[ib + 2] + rest[ic + 2] - tauZ[k] / w;
      const lj = 0.5 * (L0[b + k - 1] + L0[b + k]);
      const pre = Math.sqrt(tauX[k] * tauX[k] + tauY[k] * tauY[k] + tauZ[k] * tauZ[k]) / w / lj;
      preTurn[b + k] = pre;
      if (pre > maxPreTurn) maxPreTurn = pre;
      cJ[(b + k) * 3] = w * (px * tx + py * ty + pz * tz);
      cJ[(b + k) * 3 + 1] = w * (px * ux + py * uy + pz * uz);
      cJ[(b + k) * 3 + 2] = w * (px * wx + py * wy + pz * wz);
      if (BS) {
        let ms = 1;
        if (prm.bsMat1 > 0) {
          const m = mat ? mat[b + k] : sMat[b + k] * 100, fd = prm.bsMatFade > 0 ? prm.bsMatFade : 1e-9;
          const u = Math.min((m - prm.bsMat0) / fd + 1, (prm.bsMat1 - m) / fd + 1);
          ms = u >= 1 ? 1 : u <= 0 ? 0 : u * u * (3 - 2 * u);
        }
        bsW[b + k] = (ms * w) / 16;
      }
      if (BD) {
        const sx = rest[ia] - 2 * rest[ib] + rest[ic], sy = rest[ia + 1] - 2 * rest[ib + 1] + rest[ic + 1], sz = rest[ia + 2] - 2 * rest[ib + 2] + rest[ic + 2];
        rJ[(b + k) * 3] = sx * tx + sy * ty + sz * tz;
        rJ[(b + k) * 3 + 1] = sx * ux + sy * uy + sz * uz;
        rJ[(b + k) * 3 + 2] = sx * wx + sy * wy + sz * wz;
        ilJ[b + k] = 1 / lj;
        rSin[b + k] = Math.sqrt(Math.max(0, 1 - restCos[b + k] * restCos[b + k]));
        let ms = 1;
        if (prm.bdMat1 > 0) {
          const m = mat ? mat[b + k] : sMat[b + k] * 100, fd = prm.bdMatFade > 0 ? prm.bdMatFade : 1e-9;
          const u = Math.min((m - prm.bdMat0) / fd + 1, (prm.bdMat1 - m) / fd + 1);
          ms = u >= 1 ? 1 : u <= 0 ? 0 : u * u * (3 - 2 * u);
        }
        bdMatS[b + k] = ms;
        if (BD_DEV) {
          // the deviation fade's two angles at this joint: (bdDev0, bdDev1) up to bdDevCm0 of material, (bdDevFar0,
          // bdDevFar1) from bdDevCm1 on, blended in between; the same everywhere when bdDevFar1 <= 0
          let d0 = BD_D0, d1 = BD_D1;
          if (prm.bdDevFar1 > 0) {
            const m = mat ? mat[b + k] : sMat[b + k] * 100;
            let u = (m - prm.bdDevCm0) / Math.max(1e-9, prm.bdDevCm1 - prm.bdDevCm0);
            u = u < 0 ? 0 : u > 1 ? 1 : u;
            d0 = BD_D0 + u * ((prm.bdDevFar0 * Math.PI) / 180 - BD_D0);
            d1 = BD_D1 + u * ((prm.bdDevFar1 * Math.PI) / 180 - BD_D1);
          }
          bdD0[b + k] = d0; bdD1[b + k] = d1; bdIw[b + k] = d1 > d0 ? 1 / (d1 - d0) : 0;
          bdDc0[b + k] = DET.cos(d0); bdDc1[b + k] = DET.cos(d1);
        }
      }
      const nx = ex[k], ny = ey[k], nz = ez[k];
      const dd = tx * nx + ty * ny + tz * nz;
      const f = (nx * ux + ny * uy + nz * uz) / (1 + dd);
      ux -= f * (tx + nx); uy -= f * (ty + ny); uz -= f * (tz + nz);
      tx = nx; ty = ny; tz = nz;
    }
  }

  // ---- banded Cholesky of A(h) ----
  let factoredDt = -1;
  function factor(dt) {
    factoredDt = dt;
    if (BD) bdCp.fill(NaN);
    if (BS) bsFactor(dt);
    const mk = 1 / (dt * dt) + ALPHA / dt;
    const kb = BETA / dt;
    for (let g = 0; g < G; g++) {
      const h = held[g], b = g * P, n = cnt[g];
      for (let i = h; i < n; i++) {
        const q = b + i;
        const a0 = mass[q] * mk + K0[q] + kb * Kb0[q];
        const a1 = i - 1 >= h ? K1[q] + kb * Kb1[q] : 0;
        const a2 = i - 2 >= h ? K2[q] + kb * Kb2[q] : 0;
        let l2 = 0, l1 = 0;
        if (i - 2 >= h) l2 = a2 * C0[q - 2];
        if (i - 1 >= h) l1 = (a1 - l2 * (i - 2 >= h ? C1[q - 1] : 0)) * C0[q - 1];
        const d = a0 - l1 * l1 - l2 * l2;
        if (!(d > 0)) throw new Error(`solver_impl: matrix not positive definite (guide ${g}, point ${i})`);
        C0[q] = 1 / Math.sqrt(d);
        C1[q] = l1;
        C2[q] = l2;
      }
    }
  }

  // ---- static colliders ----
  const PADL = prm.staticPad;
  const grid = buildGrid(data.capsules || [], prm.gridCell, MARGIN + PADL);
  const GC = grid.cap, GOFF = grid.off, GIDX = grid.idx, GNX = grid.nx, GNY = grid.ny, GNZ = grid.nz;
  const GLX = grid.lo[0], GLY = grid.lo[1], GLZ = grid.lo[2], GINV = 1 / grid.cell, GN = grid.n, GCLR = grid.clear;
  // the segment grid: capsules within half the longest segment (+ margin) of a cell
  let maxHalf = 0;
  for (let g = 0; g < G; g++) for (let j = held[g] - 1; j < cnt[g] - 1; j++) maxHalf = Math.max(maxHalf, 0.5 * L0[g * P + j]);
  const sgrid = buildGrid(data.capsules || [], prm.gridCell, maxHalf + prm.segMargin + 1e-4);
  const SOFF = sgrid.off, SIDX = sgrid.idx, SGC = sgrid.cap;
  // per segment: its own rest clearance caps the segment margin (a few drawn segments clear by only 0.27 mm); a segment
  // already inside at rest (held ones at the knot) is skipped
  const segMarg = new Float64Array(N);
  function segCapsDist(ax0, ay0, az0, bx0, by0, bz0, o, C) {
    // distance between segment (a0, b0) and capsule axis o (in array C), minus the capsule radius; and s on the segment
    const ux = C[o + 3], uy = C[o + 4], uz = C[o + 5], uu = ux * ux + uy * uy + uz * uz;
    const exx = bx0 - ax0, eyy = by0 - ay0, ezz = bz0 - az0;
    const rx = ax0 - C[o], ry = ay0 - C[o + 1], rz = az0 - C[o + 2];
    const ee = exx * exx + eyy * eyy + ezz * ezz, eu = exx * ux + eyy * uy + ezz * uz;
    const er = exx * rx + eyy * ry + ezz * rz, ur = ux * rx + uy * ry + uz * rz;
    const den = ee * uu - eu * eu;
    let s = den > 1e-18 ? (eu * ur - uu * er) / den : 0;
    if (s < 0) s = 0; else if (s > 1) s = 1;
    let t = uu > 1e-18 ? (eu * s + ur) / uu : 0;
    if (uu <= 1e-18) { t = 0; s = ee > 1e-18 ? -er / ee : 0; } // a sphere: the centre's projection on the segment
    else if (t < 0) { t = 0; s = ee > 1e-18 ? -er / ee : 0; } else if (t > 1) { t = 1; s = ee > 1e-18 ? (eu - er) / ee : 0; }
    if (s < 0) s = 0; else if (s > 1) s = 1;
    const dx = rx + s * exx - t * ux, dy = ry + s * eyy - t * uy, dz = rz + s * ezz - t * uz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - C[o + 6];
  }
  let segRestMin = Infinity;
  for (let g = 0; g < G; g++) {
    const h = held[g], b = g * P;
    for (let j = h - 1; j < cnt[g] - 1; j++) {
      const q = (b + j) * 3;
      let clr = Infinity;
      for (let c = 0; c < GN; c++) {
        const d = segCapsDist(rest[q], rest[q + 1], rest[q + 2], rest[q + 3], rest[q + 4], rest[q + 5], c * 8, GC);
        if (d < clr) clr = d;
      }
      if (clr < segRestMin) segRestMin = clr;
      segMarg[b + j] = clr <= 1e-6 ? -1 : Math.min(prm.segMargin, clr - 1e-6);
    }
  }

  const pClear = new Float64Array(N);
  const segClr = new Float64Array(N); // per segment: radius around its ends' step-start positions free of static surfaces
  const SEG_PAD = maxHalf + prm.segMargin + 1e-4;
  const gSpeed = new Float64Array(G);
  const gStill = new Uint8Array(G);
  const nowMs = performance.now.bind(performance);

  // ---- hair-hair coupling pairs ----
  const pairs = prm.couple > 0 ? buildPairs(rest, G, P, cnt, held, drawnP, mat, prm.coupleR0, prm.coupleK, prm.coupleMatCm, prm.coupleHidden) : new Int32Array(0);
  const nPairs = pairs.length >> 1;
  const pairG = new Int32Array(pairs.length);
  const pairI3 = new Int32Array(pairs.length);
  for (let k = 0; k < pairs.length; k++) { pairG[k] = (pairs[k] / P) | 0; pairI3[k] = pairs[k] * 3; }
  const pairS = new Float64Array(nPairs);
  {
    const deg = new Int32Array(N);
    for (let k = 0; k < pairs.length; k++) deg[pairs[k]]++;
    for (let p = 0; p < nPairs; p++) pairS[p] = 1 / Math.max(deg[pairs[2 * p]], deg[pairs[2 * p + 1]]);
  }
  const dV = new Float64Array(nPairs ? N * 3 : 0);
  // position links (cohesion / volume) between rest neighbours at the same height: Gauss-Seidel on Y between phase 1
  // and phase 3; pulled back to the rest distance (never to rest positions), full up to linkYield beyond it, fading to
  // zero at linkBreak where the link BREAKS (the finger parts the lock); a broken link re-forms within linkReform of its
  // rest distance; in compression it pushes apart (the strands' volume: a finger piles the hair it pushes)
  const links = prm.link > 0 ? buildPairs(rest, G, P, cnt, held, drawnP, mat, prm.linkR0, prm.linkK, prm.linkMatCm, prm.linkHidden) : new Int32Array(0);
  const nLinks = links.length >> 1;
  const LI = new Int32Array(links.length), LG = new Int32Array(links.length);
  const LD0 = new Float64Array(nLinks), LD2 = new Float64Array(nLinks), LIW = new Float64Array(nLinks * 2);
  const LBR = new Uint8Array(nLinks);
  for (let k = 0; k < nLinks; k++) {
    const a = links[2 * k], c = links[2 * k + 1];
    LI[2 * k] = a * 3; LI[2 * k + 1] = c * 3; LG[2 * k] = (a / P) | 0; LG[2 * k + 1] = (c / P) | 0;
    const dx = rest[c * 3] - rest[a * 3], dy = rest[c * 3 + 1] - rest[a * 3 + 1], dz = rest[c * 3 + 2] - rest[a * 3 + 2];
    LD2[k] = dx * dx + dy * dy + dz * dz;
    LD0[k] = Math.sqrt(LD2[k]);
    const wa = invM[a], wc = invM[c];
    LIW[2 * k] = wa / (wa + wc); LIW[2 * k + 1] = wc / (wa + wc);
  }
  const LINK_PASSES = Math.max(1, prm.linkPasses | 0);
  let linksBroken = 0;
  function linkPass() {
    const k0 = prm.link, kc = prm.linkCompress, y = prm.linkYield, brk = prm.linkBreak, ref = prm.linkReform, dead = prm.linkDead;
    const iy = 1 / (brk - y), lmin = prm.linkMin;
    let nb = 0;
    for (let q = 0; q < nLinks; q++) {
      const ga = LG[2 * q], gc = LG[2 * q + 1];
      const ra = resting[ga], rc = resting[gc];
      if (ra && rc) continue;
      const a = LI[2 * q], c = LI[2 * q + 1];
      const dx = Y[c] - Y[a], dy = Y[c + 1] - Y[a + 1], dz = Y[c + 2] - Y[a + 2];
      const d0 = LD0[q];
      const e = (0.5 * (dx * dx + dy * dy + dz * dz - LD2[q])) / d0; // ~ d - d0, zero exactly at rest
      if (LBR[q]) {
        if (e > ref || e < -ref) { nb++; continue; }
        LBR[q] = 0;
      }
      let f;
      if (e > 0) {
        if (e <= dead) continue;
        if (e >= brk) { LBR[q] = 1; nb++; continue; }
        f = (e <= y ? k0 : k0 * (brk - e) * iy) * (e - dead);
      } else {
        if (-e <= dead) continue;
        const em = -e - (1 - lmin) * d0; // compression beyond the free range
        f = -k0 * (-e - dead) - (kc > 0 && em > 0 ? kc * em : 0);
      }
      const c0 = f / d0; // correction along the pair, both ends by their inverse-mass share
      const wa = LIW[2 * q] * c0, wc = LIW[2 * q + 1] * c0;
      Y[a] += wa * dx; Y[a + 1] += wa * dy; Y[a + 2] += wa * dz;
      Y[c] -= wc * dx; Y[c + 1] -= wc * dy; Y[c + 2] -= wc * dz;
      if (ra) resting[ga] = 0;
      if (rc) resting[gc] = 0;
    }
    linksBroken = nb;
  }
  const woke = new Uint8Array(G);
  const touched = new Uint8Array(G);
  const COUPLE_EVERY = Math.max(1, prm.coupleEvery | 0);
  let coupleStep = 0;

  // ---- state ----
  const X = new Float64Array(N * 3), V = new Float64Array(N * 3), Xn = new Float64Array(N * 3), Y = new Float64Array(N * 3);
  const base = new Float64Array(P * 3);
  const pk = new Float64Array((P + 1) * 3);
  const tn = new Float64Array((P + 1) * 3);
  const fy = new Float64Array(P * 3);
  const Z = new Float64Array(N * 3); // the unconstrained solution of phase 1 (the pinned re-solve starts from it)
  const MAXPIN = Math.max(1, PINS + Math.max(0, prm.staticPins | 0));
  const pinI = new Int32Array(MAXPIN), pinT = new Float64Array(MAXPIN * 3), zc = new Float64Array(MAXPIN * P);
  const MAXK = 3 * MAXPIN;
  const Sm = new Float64Array(MAXK * MAXK), lamP = new Float64Array(MAXPIN * 3), lamK = new Float64Array(MAXK);
  const conA = new Int32Array(MAXK), conD = new Float64Array(MAXK * 3);
  const cN = new Float64Array(N * 3);
  const lam = new Float64Array(P), dg = new Float64Array(P), od = new Float64Array(P), cc = new Float64Array(P);
  const nE = new Float64Array(P * 3);
  const wFP = new Float64Array(P);
  const mvStep = new Float64Array(P); // per point of the guide being stepped: its move this step
  const spush = new Float64Array(N * 3); // (audit) per point: the step's static push-outs summed
  const contact = new Uint8Array(N);
  const resting = new Uint8Array(G); // snapped onto the rest pose and held there exactly until disturbed (both sleep modes)
  const nearA = new Uint8Array(G), nsA = new Int32Array(G);
  const wasAwake = new Uint8Array(G);
  const SLEEP = !!prm.sleep, SNAP_X = prm.snapEps, SNAP_V = prm.snapVel;
  const x = new Float32Array(N * 3);
  const xPrev = new Float32Array(N * 3);
  const MAXC = 4;
  const capA0 = new Float64Array(MAXC * 3), capB0 = new Float64Array(MAXC * 3), capA1 = new Float64Array(MAXC * 3), capB1 = new Float64Array(MAXC * 3);
  const rLo = new Int32Array(G), rHi = new Int32Array(G);
  const halfSeg = new Float64Array(G);
  for (let g = 0; g < G; g++) { let m = 0; for (let j = held[g] - 1; j < cnt[g] - 1; j++) m = Math.max(m, L0[g * P + j]); halfSeg[g] = 0.5 * m; }
  const capR = new Float64Array(MAXC), capNs = new Int32Array(MAXC), capMid = new Float64Array(MAXC * 6), capReach = new Float64Array(MAXC);
  let nCaps = 0;
  // AUDIT2/pointer: per-strand capsule shift (m). Strand g meets the capsule at (capsule - shift): shift0 at the step's
  // start, shift1 at its end. SHIFT false = the original solver.
  const capShift0 = new Float64Array(G * 3), capShift1 = new Float64Array(G * 3), capMove = new Float64Array(MAXC);
  let SHIFT = false;
  const NPH = 8;
  const prof = new Float64Array(NPH); // solve, pointer, static, pins, project, velocity, couple, other
  const st = {
    msLastStep: 0, iterations: 0, sweepsMax: 1, asleep: 0, fpSweeps: 0, fpFtl: 0, pinchWalks: 0, nanResets: 0,
    contacts: 0, pins: 0, segContacts: 0, fpResidual: 0, extraRounds: 0, lengthsWon: 0, gsSweeps: 0, turnLimited: 0, fpRestores: 0, ccdStops: 0, moveClamped: 0, fpItersMax: 0, coupled: 0, steps: 0,
    fingerYield: 0, relaxed: 0, pushCapped: 0, limitSkipped: 0,
    profile: null,
  };

  function reset() {
    if (factoredDt < 0) factor(1 / 120);
    X.set(rest); Xn.set(rest); Y.set(rest);
    V.fill(0);
    for (let i = 0; i < N * 3; i++) { x[i] = rest[i]; xPrev[i] = rest[i]; }
    gSpeed.fill(0); gStill.fill(0); pClear.fill(0); segClr.fill(0);
    resting.fill(0); wasAwake.fill(0);
    if (nLinks) LBR.fill(0);
    coupleStep = 0;
    if (BD) { bdLast.fill(-1000000000); bdJLast.fill(-1000000000); bdStep = 0; }
    st.nanResets = 0; st.steps = 0;
    prof.fill(0);
  }

  // push point q out of one capsule (segment a + t u, radius r); friction relative to the surface displacement.
  // Returns -1 on contact, otherwise the point's clearance to the margin-grown surface, capped at PADL
  const ccClr = new Float64Array(1); // audit: the clearance of a miss
  const plOut = new Float64Array(1); // audit: projectLengths' residual
  const PC = new Float64Array(16); // audit: the pointer capsule of the current collision sub-step: a, u, r, 1/uu, da, db, uu, R
  function collideCapsule(q, C, o, fr) {
    const ax = C[o], ay = C[o + 1], az = C[o + 2], ux = C[o + 3], uy = C[o + 4], uz = C[o + 5], r = C[o + 6], invuu = C[o + 7];
    const px = Y[q], py = Y[q + 1], pz = Y[q + 2];
    const wx = px - ax, wy = py - ay, wz = pz - az;
    let t = (wx * ux + wy * uy + wz * uz) * invuu;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const dx = wx - t * ux, dy = wy - t * uy, dz = wz - t * uz;
    const R = r + MARGIN;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= R * R) {
      const RP = R + PADL;
      ccClr[0] = d2 >= RP * RP ? PADL : Math.sqrt(d2) - R;
      return 0;
    }
    const d = Math.sqrt(d2);
    let nx, ny, nz;
    if (d > 1e-9) { const id = 1 / d; nx = dx * id; ny = dy * id; nz = dz * id; }
    else {
      const bx = Xn[q] - px, by = Xn[q + 1] - py, bz = Xn[q + 2] - pz;
      const bl = Math.sqrt(bx * bx + by * by + bz * bz);
      if (bl > 1e-12) { nx = bx / bl; ny = by / bl; nz = bz / bl; } else { nx = 0; ny = 0; nz = 1; }
    }
    let depth = R - d;
    if (ENTRY_SIDE && !fr && depth > 0.25 * R) {
      // deep inside a static capsule: where was the point at the step start, seen from the axis? If it was outside
      // on the other side of the axis, the nearest-surface push would carry it THROUGH the collider
      const ox = Xn[q] - ax, oy = Xn[q + 1] - ay, oz = Xn[q + 2] - az;
      let t0 = (ox * ux + oy * uy + oz * uz) * invuu;
      if (t0 < 0) t0 = 0; else if (t0 > 1) t0 = 1;
      const ex0 = ox - t0 * ux, ey0 = oy - t0 * uy, ez0 = oz - t0 * uz;
      const e2 = ex0 * ex0 + ey0 * ey0 + ez0 * ez0;
      if (e2 >= r * r && ex0 * nx + ey0 * ny + ez0 * nz < 0) {
        const ie = 1 / Math.sqrt(e2);
        nx = ex0 * ie; ny = ey0 * ie; nz = ez0 * ie;
        // out along the entry direction: from the axis point to the surface on the entry side
        const along = dx * nx + dy * ny + dz * nz; // < 0: the point is past the axis
        depth = R - along;
        st.entrySides = (st.entrySides || 0) + 1;
      }
    }
    cN[q] = nx; cN[q + 1] = ny; cN[q + 2] = nz;
    let qx = px + nx * depth, qy = py + ny * depth, qz = pz + nz * depth;
    if (fr) {
      const dax = C[o + 8], day = C[o + 9], daz = C[o + 10], dbx = C[o + 11], dby = C[o + 12], dbz = C[o + 13], mu = MU_P;
      const sx = (1 - t) * dax + t * dbx, sy = (1 - t) * day + t * dby, sz = (1 - t) * daz + t * dbz;
      let rx = qx - Xn[q] - sx, ry = qy - Xn[q + 1] - sy, rz = qz - Xn[q + 2] - sz;
      const rn = rx * nx + ry * ny + rz * nz;
      rx -= rn * nx; ry -= rn * ny; rz -= rn * nz;
      const rt = Math.sqrt(rx * rx + ry * ry + rz * rz);
      if (rt > 1e-12) {
        const lim = mu * depth;
        const f = rt <= lim ? 1 : lim / rt;
        qx -= rx * f; qy -= ry * f; qz -= rz * f;
      }
    }
    if (PUSH_ACC && !fr) { spush[q] += qx - px; spush[q + 1] += qy - py; spush[q + 2] += qz - pz; }
    if (PTR_CAP > 0 && fr) {
      // (audit) a soft finger: the pointer has a budget per point per step; beyond it the point stays inside the finger
      const pi = (q / 3) | 0;
      const mvx = qx - px, mvy = qy - py, mvz = qz - pz;
      const mv = Math.sqrt(mvx * mvx + mvy * mvy + mvz * mvz);
      const left = PTR_CAP - ppush[pi];
      if (left <= 0) return -1;
      if (mv > left) { const f = left / mv; qx = px + mvx * f; qy = py + mvy * f; qz = pz + mvz * f; ppush[pi] = PTR_CAP; st.ptrCapped = (st.ptrCapped || 0) + 1; }
      else ppush[pi] += mv;
    }
    Y[q] = qx; Y[q + 1] = qy; Y[q + 2] = qz;
    return -1;
  }

  // 1 when (x, y, z) lies inside any static collider (no push)
  function insideAny(x, y, z) {
    const fx = (x - GLX) * GINV, fy2 = (y - GLY) * GINV, fz = (z - GLZ) * GINV;
    const ix = fx | 0, iy = fy2 | 0, iz = fz | 0;
    if (!(fx >= 0 && fy2 >= 0 && fz >= 0 && ix < GNX && iy < GNY && iz < GNZ)) return 0;
    const c = (iz * GNY + iy) * GNX + ix;
    if (GCLR[c] > 0) return 0;
    for (let s = GOFF[c], e = GOFF[c + 1]; s < e; s++) {
      const o = GIDX[s] * 8;
      const wx = x - GC[o], wy = y - GC[o + 1], wz = z - GC[o + 2];
      let t = (wx * GC[o + 3] + wy * GC[o + 4] + wz * GC[o + 5]) * GC[o + 7];
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const dx = wx - t * GC[o + 3], dy = wy - t * GC[o + 4], dz = wz - t * GC[o + 5];
      const r = GC[o + 6];
      if (dx * dx + dy * dy + dz * dz < r * r) return 1;
    }
    return 0;
  }

  // the solve's free-flight motion of a fast point is checked along its path (sampled every CCD_STEP) and stopped at
  // the last sample outside every collider, so a thrown tail cannot pass through a chair column; once per step,
  // before the contacts (the length projections that follow repair the strand)
  function ccdGuide(g) {
    const h = held[g], b = g * P, n = cnt[g];
    for (let i = h; i < n; i++) {
      const q = (b + i) * 3;
      const mx = Y[q] - Xn[q], my = Y[q + 1] - Xn[q + 1], mz = Y[q + 2] - Xn[q + 2];
      const m2 = mx * mx + my * my + mz * mz;
      if (m2 <= CCD_STEP * CCD_STEP) continue;
      if (insideAny(Xn[q], Xn[q + 1], Xn[q + 2])) continue;
      const ms = Math.ceil(Math.sqrt(m2) / CCD_STEP);
      for (let k = 1; k <= ms; k++) {
        const f = k / ms;
        if (insideAny(Xn[q] + f * mx, Xn[q + 1] + f * my, Xn[q + 2] + f * mz)) {
          // entered (or passed through): stopped at the last sample outside; a push-out from deep inside a chair column
          // would throw it to the far side
          const f0 = (k - 1) / ms;
          Y[q] = Xn[q] + f0 * mx; Y[q + 1] = Xn[q + 1] + f0 * my; Y[q + 2] = Xn[q + 2] + f0 * mz;
          st.ccdStops++;
          break;
        }
      }
    }
  }

  // static push-out of guide g's free points (solver B's clearance bookkeeping: a point that moved less than its
  // guaranteed clearance since the step start is skipped), then of its segments (NEW)
  function collideStatic(g) {
    const h = held[g], b = g * P, n = cnt[g];
    let hits = 0;
    if (!GN) return 0;
    for (let i = h; i < n; i++) {
      const q = (b + i) * 3, pi = b + i;
      let clr = PADL;
      const y0 = Y[q], y1 = Y[q + 1], y2 = Y[q + 2];
      const mx = y0 - Xn[q], my = y1 - Xn[q + 1], mz = y2 - Xn[q + 2];
      const pc = pClear[pi];
      if (pc > 0 && mx * mx + my * my + mz * mz < pc * pc) continue; // moved less than its measured clearance
      const fx = (y0 - GLX) * GINV, fy2 = (y1 - GLY) * GINV, fz = (y2 - GLZ) * GINV;
      const ix = fx | 0, iy = fy2 | 0, iz = fz | 0;
      if (fx >= 0 && fy2 >= 0 && fz >= 0 && ix < GNX && iy < GNY && iz < GNZ) {
        const c = (iz * GNY + iy) * GNX + ix;
        const gc = GCLR[c];
        if (gc > MARGIN) { // the whole cell is clear of every collider by more than the margin: its clearance is kept
          pClear[pi] = gc - MARGIN - Math.sqrt(mx * mx + my * my + mz * mz);
          continue;
        }
        for (let s = GOFF[c], e = GOFF[c + 1]; s < e; s++) {
          const o = GIDX[s] * 8;
          const ux = GC[o + 3], uy = GC[o + 4], uz = GC[o + 5];
          const wx = Y[q] - GC[o], wy = Y[q + 1] - GC[o + 1], wz = Y[q + 2] - GC[o + 2];
          let t = (wx * ux + wy * uy + wz * uz) * GC[o + 7];
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const dx = wx - t * ux, dy = wy - t * uy, dz = wz - t * uz;
          const R = GC[o + 6] + MARGIN;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= R * R) {
            const RP = R + PADL;
            if (d2 < RP * RP) { const cl = Math.sqrt(d2) - R; if (cl < clr) clr = cl; }
            continue;
          }
          collideCapsule(q, GC, o, 0);
          if (!contact[pi]) contact[pi] = 1;
          hits++; clr = 0;
        }
      }
      const nx2 = Y[q] - Xn[q], ny2 = Y[q + 1] - Xn[q + 1], nz2 = Y[q + 2] - Xn[q + 2];
      pClear[pi] = clr - Math.sqrt(nx2 * nx2 + ny2 * ny2 + nz2 * nz2);
    }
    if (SEG_STATIC) hits += collideStaticSeg(g);
    return hits;
  }

  // segments against the static capsules (see the notes at the top of patch_fast.mjs)
  function collideStaticSeg(g) {
    const h = held[g], b = g * P, n = cnt[g];
    let hits = 0;
    for (let j = h - 1; j < n - 1; j++) {
      const sm = segMarg[b + j];
      if (sm < 0) continue;
      const q0 = (b + j) * 3, q1 = q0 + 3;
      // moved less (both ends) than its clearance measured at its last test: still clear
      const ax0 = Y[q0] - Xn[q0], ay0 = Y[q0 + 1] - Xn[q0 + 1], az0 = Y[q0 + 2] - Xn[q0 + 2];
      const ax1 = Y[q1] - Xn[q1], ay1 = Y[q1 + 1] - Xn[q1 + 1], az1 = Y[q1 + 2] - Xn[q1 + 2];
      const ma2 = ax0 * ax0 + ay0 * ay0 + az0 * az0, mb2 = ax1 * ax1 + ay1 * ay1 + az1 * az1;
      const sc0 = segClr[b + j];
      if (sc0 > 0 && ma2 < sc0 * sc0 && mb2 < sc0 * sc0) continue;
      const mx = 0.5 * (Y[q0] + Y[q1]), my = 0.5 * (Y[q0 + 1] + Y[q1 + 1]), mz = 0.5 * (Y[q0 + 2] + Y[q1 + 2]);
      const fx = (mx - GLX) * GINV, fy2 = (my - GLY) * GINV, fz = (mz - GLZ) * GINV;
      const ix = fx | 0, iy = fy2 | 0, iz = fz | 0;
      if (!(fx >= 0 && fy2 >= 0 && fz >= 0 && ix < GNX && iy < GNY && iz < GNZ)) continue;
      const c = (iz * GNY + iy) * GNX + ix;
      const half = 0.5 * L0[b + j] * 1.01 + sm;
      const gc = GCLR[c];
      const eLen = Math.sqrt((Y[q1] - Y[q0]) * (Y[q1] - Y[q0]) + (Y[q1 + 1] - Y[q0 + 1]) * (Y[q1 + 1] - Y[q0 + 1]) + (Y[q1 + 2] - Y[q0 + 2]) * (Y[q1 + 2] - Y[q0 + 2]));
      const hl = 0.5 * eLen + 1e-9; // half the segment as it is now
      if (gc > half) { const hb = hl + sm > half ? hl + sm : half; segClr[b + j] = gc - hb - Math.sqrt(ma2 > mb2 ? ma2 : mb2); continue; }
      let clrS = SEG_PAD - 0.5 * L0[b + j] - sm, hitS = false; // unlisted capsules are at least this far
      let pushed = false; // a push moves the ends: the midpoint bound is stale, so no culling after it
      for (let s = SOFF[c], e = SOFF[c + 1]; s < e; s++) {
        const o = SIDX[s] * 8;
        const ux = SGC[o + 3], uy = SGC[o + 4], uz = SGC[o + 5];
        const R = SGC[o + 6] + sm;
        if (!pushed) {
          // lower bound of this capsule's clearance: |midpoint - axis| - half - R
          const wx = mx - SGC[o], wy = my - SGC[o + 1], wz = mz - SGC[o + 2];
          let t = (wx * ux + wy * uy + wz * uz) * SGC[o + 7];
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const ex2 = wx - t * ux, ey2 = wy - t * uy, ez2 = wz - t * uz;
          const lim = clrS + hl + R;
          if (ex2 * ex2 + ey2 * ey2 + ez2 * ez2 >= lim * lim) continue;
        }
        const px = Y[q0], py = Y[q0 + 1], pz = Y[q0 + 2];
        const exx = Y[q1] - px, eyy = Y[q1 + 1] - py, ezz = Y[q1 + 2] - pz;
        const uu = ux * ux + uy * uy + uz * uz;
        const rx = px - SGC[o], ry = py - SGC[o + 1], rz = pz - SGC[o + 2];
        const ee = exx * exx + eyy * eyy + ezz * ezz, eu = exx * ux + eyy * uy + ezz * uz;
        const er = exx * rx + eyy * ry + ezz * rz, ur = ux * rx + uy * ry + uz * rz;
        const den = ee * uu - eu * eu;
        let sp = den > 1e-18 ? (eu * ur - uu * er) / den : 0;
        if (sp < 0) sp = 0; else if (sp > 1) sp = 1;
        let t = uu > 1e-18 ? (eu * sp + ur) / uu : 0;
        if (uu <= 1e-18) { t = 0; sp = ee > 1e-18 ? -er / ee : 0; } // a sphere (the bow): the centre's projection
        else if (t < 0) { t = 0; sp = ee > 1e-18 ? -er / ee : 0; } else if (t > 1) { t = 1; sp = ee > 1e-18 ? (eu - er) / ee : 0; }
        if (sp < 0) sp = 0; else if (sp > 1) sp = 1;
        const dx = rx + sp * exx - t * ux, dy = ry + sp * eyy - t * uy, dz = rz + sp * ezz - t * uz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= R * R) { const cl = Math.sqrt(d2) - R; if (cl < clrS) clrS = cl; continue; }
        hitS = true;
        if (sp < 0.02 || sp > 0.98 || d2 < 1e-18) continue;
        const d = Math.sqrt(d2), depth = R - d;
        const nx = dx / d, ny = dy / d, nz = dz / d;
        const w0 = invM[b + j] * (1 - sp), w1 = invM[b + j + 1] * sp;
        const ww = w0 * (1 - sp) + w1 * sp;
        if (ww <= 0) continue;
        let k0 = (depth * w0) / ww, k1 = (depth * w1) / ww;
        if (k1 > SEG_CAP * depth) k1 = SEG_CAP * depth;
        if (k0 > SEG_CAP * depth) k0 = SEG_CAP * depth;
        Y[q0] += nx * k0; Y[q0 + 1] += ny * k0; Y[q0 + 2] += nz * k0;
        Y[q1] += nx * k1; Y[q1 + 1] += ny * k1; Y[q1 + 2] += nz * k1;
        pushed = true;
        if (PUSH_ACC) { spush[q0] += nx * k0; spush[q0 + 1] += ny * k0; spush[q0 + 2] += nz * k0; spush[q1] += nx * k1; spush[q1 + 1] += ny * k1; spush[q1 + 2] += nz * k1; }
        if (j >= h) { contact[b + j] = contact[b + j] || 1; pClear[b + j] = 0; cN[q0] = nx; cN[q0 + 1] = ny; cN[q0 + 2] = nz; }
        contact[b + j + 1] = contact[b + j + 1] || 1; pClear[b + j + 1] = 0; cN[q1] = nx; cN[q1 + 1] = ny; cN[q1 + 2] = nz;
        hits++;
        st.segContacts++;
      }
      segClr[b + j] = hitS ? 0 : clrS - Math.sqrt(ma2 > mb2 ? ma2 : mb2);
    }
    return hits;
  }

  // the pointer capsule(s) swept from fraction f0 to f1 of the step in nc collision sub-steps (each <= r/2)
  function collidePointer(g, f0, f1, nc) {
    let hits = 0;
    for (let c = 0; c < nCaps; c++) {
      const o = c * 3, g3 = g * 3;
      const h0x = SHIFT ? capShift0[g3] : 0, h0y = SHIFT ? capShift0[g3 + 1] : 0, h0z = SHIFT ? capShift0[g3 + 2] : 0;
      const hdx = SHIFT ? capShift1[g3] - h0x : 0, hdy = SHIFT ? capShift1[g3 + 1] - h0y : 0, hdz = SHIFT ? capShift1[g3 + 2] - h0z : 0;
      const sax = capA0[o] + f0 * (capA1[o] - capA0[o]) - (h0x + f0 * hdx), say = capA0[o + 1] + f0 * (capA1[o + 1] - capA0[o + 1]) - (h0y + f0 * hdy), saz = capA0[o + 2] + f0 * (capA1[o + 2] - capA0[o + 2]) - (h0z + f0 * hdz);
      const sbx = capB0[o] + f0 * (capB1[o] - capB0[o]) - (h0x + f0 * hdx), sby = capB0[o + 1] + f0 * (capB1[o + 1] - capB0[o + 1]) - (h0y + f0 * hdy), sbz = capB0[o + 2] + f0 * (capB1[o + 2] - capB0[o + 2]) - (h0z + f0 * hdz);
      for (let s = 1; s <= nc; s++) {
        const f = f0 + ((f1 - f0) * s) / nc;
        const ax = capA0[o] + f * (capA1[o] - capA0[o]) - (h0x + f * hdx), ay = capA0[o + 1] + f * (capA1[o + 1] - capA0[o + 1]) - (h0y + f * hdy), az = capA0[o + 2] + f * (capA1[o + 2] - capA0[o + 2]) - (h0z + f * hdz);
        const bx = capB0[o] + f * (capB1[o] - capB0[o]) - (h0x + f * hdx), by = capB0[o + 1] + f * (capB1[o + 1] - capB0[o + 1]) - (h0y + f * hdy), bz = capB0[o + 2] + f * (capB1[o + 2] - capB0[o + 2]) - (h0z + f * hdz);
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const uu = ux * ux + uy * uy + uz * uz;
        const invuu = uu > 1e-18 ? 1 / uu : 0;
        let sh = 0;
        const b = g * P, lo = rLo[g], hi = rHi[g];
        PC[0] = ax; PC[1] = ay; PC[2] = az; PC[3] = ux; PC[4] = uy; PC[5] = uz; PC[6] = capR[c] + HAIR_R - MARGIN; PC[7] = invuu;
        PC[8] = ax - sax; PC[9] = ay - say; PC[10] = az - saz; PC[11] = bx - sbx; PC[12] = by - sby; PC[13] = bz - sbz; PC[14] = uu; PC[15] = capR[c] + HAIR_R;
        // FB: the points below touchFrom are not tested (and so never pushed); count, without moving anything, those the
        // finger would have pushed (inside r + hairRadius of the capsule's axis, collideCapsule's own test)
        const i0 = lo > TFROM[g] ? lo : TFROM[g];
        for (let i = lo; i < i0 && i <= hi; i++) {
          const q = (b + i) * 3, wx = Y[q] - ax, wy = Y[q + 1] - ay, wz = Y[q + 2] - az;
          let t = (wx * ux + wy * uy + wz * uz) * invuu; if (t < 0) t = 0; else if (t > 1) t = 1;
          const dx = wx - t * ux, dy = wy - t * uy, dz = wz - t * uz, R = PC[6] + MARGIN;
          if (dx * dx + dy * dy + dz * dz < R * R) st.touchBlocked = (st.touchBlocked || 0) + 1;
        }
        for (let i = i0; i <= hi; i++) {   // FB: was i = lo
          if (collideCapsule((b + i) * 3, PC, 0, 1) < 0) {
            contact[b + i] = 2;
            if (i < TFROM[g]) st.touchPushed = (st.touchPushed || 0) + 1;   // FB: a count only (never: i >= touchFrom)
            sh++;
          }
        }
        sh += collideEdges(g);
        if (sh) { if (STATIC_IN_SWEEP) collideStatic(g); if (s < nc) lengthSweep(g); }
        hits += sh;
      }
    }
    return hits;
  }

  function lengthSweep(g) {
    const h = held[g], b = g * P, n = cnt[g], je = SWEEP_BOTH ? n - 2 : rHi[g] < n - 1 ? rHi[g] : n - 2;
    for (let j = h - 1; j <= je; j++) {
      const q = (b + j) * 3;
      const dx = Y[q + 3] - Y[q], dy = Y[q + 4] - Y[q + 1], dz = Y[q + 5] - Y[q + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const w0 = invM[b + j], w1 = invM[b + j + 1], ws = w0 + w1;
      if (ws <= 0 || l < 1e-12) continue;
      const c = (l - L0[b + j]) / (l * ws);
      Y[q] += w0 * c * dx; Y[q + 1] += w0 * c * dy; Y[q + 2] += w0 * c * dz;
      Y[q + 3] -= w1 * c * dx; Y[q + 4] -= w1 * c * dy; Y[q + 5] -= w1 * c * dz;
    }
    if (!SWEEP_BOTH) return;
    for (let j = n - 2; j >= h - 1; j--) {
      const q = (b + j) * 3;
      const dx = Y[q + 3] - Y[q], dy = Y[q + 4] - Y[q + 1], dz = Y[q + 5] - Y[q + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const c0 = contact[b + j], c1 = contact[b + j + 1];
      const w0 = invM[b + j] * (c0 === 2 ? CMASS_P : 1), w1 = invM[b + j + 1] * (c1 === 2 ? CMASS_P : 1), ws = w0 + w1;
      if (ws <= 0 || l < 1e-12) continue;
      const c = (l - L0[b + j]) / (l * ws);
      Y[q] += w0 * c * dx; Y[q + 1] += w0 * c * dy; Y[q + 2] += w0 * c * dz;
      Y[q + 3] -= w1 * c * dx; Y[q + 4] -= w1 * c * dy; Y[q + 5] -= w1 * c * dz;
    }
  }

  // free edges against the pointer capsule axis (solver B)
  function collideEdges(g) {
    const ax = PC[0], ay = PC[1], az = PC[2], ux = PC[3], uy = PC[4], uz = PC[5], uu = PC[14], R = PC[15];
    const h = held[g], b = g * P, n = cnt[g];
    let hits = 0;
    const R2 = R * R;
    const jlo = TFROM[g] > h ? TFROM[g] : h - 1;   // FB: no edge with an end below touchFrom (was h - 1)
    const j0 = rLo[g] - 1 > jlo ? rLo[g] - 1 : jlo, j1 = rHi[g] < n - 1 ? rHi[g] : n - 2;
    // FB: a count only: the edges left out that the finger's axis passes within R of (the original bound was h - 1)
    for (let j = rLo[g] - 1 > h - 1 ? rLo[g] - 1 : h - 1; j < j0 && j <= j1; j++) {
      const q0 = (b + j) * 3, q1 = q0 + 3;
      for (let k = 0; k <= 8; k++) {
        const s = k / 8, px = Y[q0] + s * (Y[q1] - Y[q0]) - ax, py = Y[q0 + 1] + s * (Y[q1 + 1] - Y[q0 + 1]) - ay, pz = Y[q0 + 2] + s * (Y[q1 + 2] - Y[q0 + 2]) - az;
        let t = uu > 1e-18 ? (px * ux + py * uy + pz * uz) / uu : 0; if (t < 0) t = 0; else if (t > 1) t = 1;
        const dx = px - t * ux, dy = py - t * uy, dz = pz - t * uz;
        if (dx * dx + dy * dy + dz * dz < R2) { st.touchBlocked = (st.touchBlocked || 0) + 1; break; }
      }
    }
    for (let j = j0; j <= j1; j++) {
      const q0 = (b + j) * 3, q1 = q0 + 3;
      const px = Y[q0], py = Y[q0 + 1], pz = Y[q0 + 2];
      const exx = Y[q1] - px, eyy = Y[q1 + 1] - py, ezz = Y[q1 + 2] - pz;
      const rx = px - ax, ry = py - ay, rz = pz - az;
      const ee = exx * exx + eyy * eyy + ezz * ezz, eu = exx * ux + eyy * uy + ezz * uz;
      const er = exx * rx + eyy * ry + ezz * rz, ur = ux * rx + uy * ry + uz * rz;
      const den = ee * uu - eu * eu;
      let s = den > 1e-18 ? (eu * ur - uu * er) / den : 0;
      if (s < 0) s = 0; else if (s > 1) s = 1;
      let t = uu > 1e-18 ? (eu * s + ur) / uu : 0;
      if (uu <= 1e-18) { t = 0; s = ee > 1e-18 ? -er / ee : 0; }
      else if (t < 0) { t = 0; s = ee > 1e-18 ? -er / ee : 0; } else if (t > 1) { t = 1; s = ee > 1e-18 ? (eu - er) / ee : 0; }
      if (s < 0) s = 0; else if (s > 1) s = 1;
      if (s < 0.02 || s > 0.98) continue;
      const dx = rx + s * exx - t * ux, dy = ry + s * eyy - t * uy, dz = rz + s * ezz - t * uz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= R2 || d2 < 1e-18) continue;
      const d = Math.sqrt(d2), depth = R - d;
      const nx = dx / d, ny = dy / d, nz = dz / d;
      const w0 = invM[b + j] * (1 - s), w1 = invM[b + j + 1] * s;
      const ww = w0 * (1 - s) + w1 * s;
      if (ww <= 0) continue;
      const k0 = (depth * w0) / ww, k1 = (depth * w1) / ww;
      Y[q0] += nx * k0; Y[q0 + 1] += ny * k0; Y[q0 + 2] += nz * k0;
      Y[q1] += nx * k1; Y[q1 + 1] += ny * k1; Y[q1 + 2] += nz * k1;
      if (j >= h) contact[b + j] = 2;
      contact[b + j + 1] = 2;
      if (j < TFROM[g] && j >= h) st.touchPushed = (st.touchPushed || 0) + 1;   // FB: a count only (never: j >= jlo)
      hits++;
    }
    return hits;
  }

  // mass-weighted projection onto the rest edge lengths: Newton on C_j = (|e_j|^2 - L_j^2) / (2 L_j), tridiagonal
  // the joint-angle limit (the tip treatment; solver_grid's idea): a bundle of fibres cannot fold back on itself, its
  // bending stiffens sharply past a limit. Root to tip, a joint turning more than its limit (max(turnMin, rest turn +
  // turnMargin), at most turnMax) has its child edge turned back to the limit about the joint (the edge keeps its
  // length; the next joint sees the moved point). Points the pointer holds are left alone. Never toward rest positions.
  function limitTurns(g) {
    const h = held[g], b = g * P, n = cnt[g];
    let moved = 0;
    for (let k = h - 1; k <= n - 2; k++) {
      if (contact[b + k + 1] === 2 || contact[b + k] === 2) continue;
      if (LIMIT_SKIP_CONTACT && (contact[b + k + 1] === 1 || contact[b + k] === 1)) { st.limitSkipped++; continue; }
      const q = (b + k) * 3;
      const ax = Y[q] - Y[q - 3], ay = Y[q + 1] - Y[q - 2], az = Y[q + 2] - Y[q - 1];
      const cx = Y[q + 3] - Y[q], cy = Y[q + 4] - Y[q + 1], cz = Y[q + 5] - Y[q + 2];
      const aa = ax * ax + ay * ay + az * az, c2 = cx * cx + cy * cy + cz * cz, ac = ax * cx + ay * cy + az * cz;
      const lc = turnCos[b + k];
      // (audit1/outside's fix) limits above 90 deg are handled too: cos(turn) >= cos(limit)
      if (lc > 0 ? (ac > 0 && ac * ac >= lc * lc * aa * c2) : (ac >= 0 || ac * ac <= lc * lc * aa * c2)) continue;
      const ia = 1 / Math.sqrt(aa), lcn = Math.sqrt(c2);
      const tx = ax * ia, ty = ay * ia, tz = az * ia;
      const ct = (cx * tx + cy * ty + cz * tz);
      let px = cx - ct * tx, py = cy - ct * ty, pz = cz - ct * tz;
      let pl = Math.sqrt(px * px + py * py + pz * pz);
      if (pl < 1e-9 * lcn) {
        // folded straight back: turn it toward where it was at the step start
        const ox = Xn[q + 3] - Xn[q], oy = Xn[q + 4] - Xn[q + 1], oz = Xn[q + 5] - Xn[q + 2];
        const ot = ox * tx + oy * ty + oz * tz;
        px = ox - ot * tx; py = oy - ot * ty; pz = oz - ot * tz;
        pl = Math.sqrt(px * px + py * py + pz * pz);
        if (pl < 1e-12) continue;
      }
      let s0 = turnSin[b + k] * lcn / pl, c0 = lc * lcn;
      if (TURN_RATE > 0) {
        // (audit) at most TURN_RATE back toward the limit per step
        const cosNow = ac / Math.sqrt(aa * c2);
        const now = DET.acos(cosNow > 1 ? 1 : cosNow < -1 ? -1 : cosNow);
        const lim = DET.acos(lc);
        const tgt = now - TURN_RATE > lim ? now - TURN_RATE : lim;
        s0 = DET.sin(tgt) * lcn / pl; c0 = DET.cos(tgt) * lcn;
      }
      let nx = Y[q] + c0 * tx + s0 * px, ny = Y[q + 1] + c0 * ty + s0 * py, nz = Y[q + 2] + c0 * tz + s0 * pz;
      // at most turnStep per point per step: a coiled tail opens over a few steps instead of being thrown open at once
      const dx = nx - Y[q + 3], dy = ny - Y[q + 4], dz = nz - Y[q + 5], d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > TURN_STEP * TURN_STEP) { const f = TURN_STEP / Math.sqrt(d2); nx = Y[q + 3] + dx * f; ny = Y[q + 4] + dy * f; nz = Y[q + 5] + dz * f; }
      Y[q + 3] = nx; Y[q + 4] = ny; Y[q + 5] = nz;
      moved++;
    }
    if (moved) st.turnLimited += moved;
    return moved;
  }

  function projectLengths(g) {
    const h = held[g], b = g * P, n = cnt[g];
    for (let i = h - 1; i < n; i++) { const c = contact[b + i]; wFP[i] = invM[b + i] * (c === 2 ? CMASS_P : c ? (CMASS_S > 0 ? CMASS_S : CMASS) : 1); }
    // edge vectors over rest length, constraint values C_j = (|e|^2 - L^2) / (2 L), the largest |relative stretch|
    let resid = 0;
    {
      let ax = Y[(b + h - 1) * 3], ay = Y[(b + h - 1) * 3 + 1], az = Y[(b + h - 1) * 3 + 2];
      for (let j = h - 1; j < n - 1; j++) {
        const q = (b + j) * 3;
        const bx = Y[q + 3], by = Y[q + 4], bz = Y[q + 5];
        const il = iL0[b + j];
        const dx = (bx - ax) * il, dy = (by - ay) * il, dz = (bz - az) * il;
        ax = bx; ay = by; az = bz;
        nE[j * 3] = dx; nE[j * 3 + 1] = dy; nE[j * 3 + 2] = dz;
        const sv = 0.5 * (dx * dx + dy * dy + dz * dz - 1);
        cc[j] = sv * L0[b + j];
        const a = sv < 0 ? -sv : sv;
        if (a > resid) resid = a;
      }
    }
    const entry = FPLOG ? { g, resid, Y: Array.from(Y.subarray(b * 3, (b + n) * 3)), Xn: Array.from(Xn.subarray(b * 3, (b + n) * 3)), Z: Array.from(Z.subarray(b * 3, (b + n) * 3)), c: Array.from(contact.subarray(b, b + n)), w: Array.from(wFP.subarray(0, n)) } : null;
    // far from the lengths (a fast pointer push, a pinch): Newton's basin is small, so alternating mass-weighted
    // Gauss-Seidel sweeps (each shrinks every error) bring the chain close first
    if (resid > FP_GS) {
      for (let sw = 0; sw < 12 && resid > FP_GS; sw++) {
        const fwd = (sw & 1) === 0;
        resid = 0;
        for (let k = 0; k < n - h; k++) {
          const j = fwd ? h - 1 + k : n - 2 - k;
          const q = (b + j) * 3;
          const dx = Y[q + 3] - Y[q], dy = Y[q + 4] - Y[q + 1], dz = Y[q + 5] - Y[q + 2];
          const l = Math.sqrt(dx * dx + dy * dy + dz * dz), L = L0[b + j];
          const e = (l - L) / L;
          if (e > resid) resid = e; else if (-e > resid) resid = -e;
          const w0 = wFP[j], w1 = wFP[j + 1], ws = w0 + w1;
          if (ws <= 0 || l < 1e-12) continue;
          const c = (l - L) / (l * ws);
          Y[q] += w0 * c * dx; Y[q + 1] += w0 * c * dy; Y[q + 2] += w0 * c * dz;
          Y[q + 3] -= w1 * c * dx; Y[q + 4] -= w1 * c * dy; Y[q + 5] -= w1 * c * dz;
        }
        st.gsSweeps++;
      }
      resid = 0;
      let ax = Y[(b + h - 1) * 3], ay = Y[(b + h - 1) * 3 + 1], az = Y[(b + h - 1) * 3 + 2];
      for (let j = h - 1; j < n - 1; j++) {
        const q = (b + j) * 3;
        const bx = Y[q + 3], by = Y[q + 4], bz = Y[q + 5];
        const il = iL0[b + j];
        const dx = (bx - ax) * il, dy = (by - ay) * il, dz = (bz - az) * il;
        ax = bx; ay = by; az = bz;
        nE[j * 3] = dx; nE[j * 3 + 1] = dy; nE[j * 3 + 2] = dz;
        const sv = 0.5 * (dx * dx + dy * dy + dz * dz - 1);
        cc[j] = sv * L0[b + j];
        const a = sv < 0 ? -sv : sv;
        if (a > resid) resid = a;
      }
    }
    let it = 0;
    while (resid >= FPTOL && it < FPMAX) {
      if (FPLOG) fpHist[it] = resid;
      let pv = (wFP[h - 1] + wFP[h]) * (nE[(h - 1) * 3] * nE[(h - 1) * 3] + nE[(h - 1) * 3 + 1] * nE[(h - 1) * 3 + 1] + nE[(h - 1) * 3 + 2] * nE[(h - 1) * 3 + 2]);
      let ip = 1 / pv, cprev = cc[h - 1];
      dg[h - 1] = ip;
      for (let j = h - 1; j < n - 2; j++) {
        const k3 = j * 3;
        const o = -wFP[j + 1] * (nE[k3] * nE[k3 + 3] + nE[k3 + 1] * nE[k3 + 4] + nE[k3 + 2] * nE[k3 + 5]);
        od[j] = o;
        const m = o * ip;
        pv = (wFP[j + 1] + wFP[j + 2]) * (nE[k3 + 3] * nE[k3 + 3] + nE[k3 + 4] * nE[k3 + 4] + nE[k3 + 5] * nE[k3 + 5]) - m * o;
        ip = 1 / pv;
        dg[j + 1] = ip;
        cprev = cc[j + 1] - m * cprev;
        cc[j + 1] = cprev;
      }
      let lnext = cc[n - 2] * dg[n - 2];
      lam[n - 2] = lnext;
      for (let j = n - 3; j >= h - 1; j--) { lnext = (cc[j] - od[j] * lnext) * dg[j]; lam[j] = lnext; }
      // the update (damped while far from the lengths: the linearisation overshoots there); once edge j has been
      // applied, edge j-1's ends are final: its new values are taken in the same pass
      const damp = resid > NEWTON_DAMP ? NEWTON_DAMP / resid : 1;
      resid = 0;
      for (let j = h - 1; j < n - 1; j++) {
        const q = (b + j) * 3, l = lam[j] * damp;
        const nx = nE[j * 3] * l, ny = nE[j * 3 + 1] * l, nz = nE[j * 3 + 2] * l;
        const w0 = wFP[j], w1 = wFP[j + 1];
        Y[q] += w0 * nx; Y[q + 1] += w0 * ny; Y[q + 2] += w0 * nz;
        Y[q + 3] -= w1 * nx; Y[q + 4] -= w1 * ny; Y[q + 5] -= w1 * nz;
        if (j > h - 1) {
          const k = j - 1, qk = q - 3, il = iL0[b + k];
          const dx = (Y[qk + 3] - Y[qk]) * il, dy = (Y[qk + 4] - Y[qk + 1]) * il, dz = (Y[qk + 5] - Y[qk + 2]) * il;
          nE[k * 3] = dx; nE[k * 3 + 1] = dy; nE[k * 3 + 2] = dz;
          const sv = 0.5 * (dx * dx + dy * dy + dz * dz - 1);
          cc[k] = sv * L0[b + k];
          const a = sv < 0 ? -sv : sv;
          if (a > resid) resid = a;
        }
      }
      {
        const k = n - 2, qk = (b + k) * 3, il = iL0[b + k];
        const dx = (Y[qk + 3] - Y[qk]) * il, dy = (Y[qk + 4] - Y[qk + 1]) * il, dz = (Y[qk + 5] - Y[qk + 2]) * il;
        nE[k * 3] = dx; nE[k * 3 + 1] = dy; nE[k * 3 + 2] = dz;
        const sv = 0.5 * (dx * dx + dy * dy + dz * dz - 1);
        cc[k] = sv * L0[b + k];
        const a = sv < 0 ? -sv : sv;
        if (a > resid) resid = a;
      }
      it++;
    }
    if (it > st.fpItersMax) st.fpItersMax = it;
    if (FPLOG && resid >= FP_HARD && fpLog.length < 200) fpLog.push({ g, resid, it, hist: Array.from(fpHist.subarray(0, it)) });
    if (FPLOG && resid >= FP_HARD && fpEntry.length < 5) fpEntry.push(entry);
    if (resid >= FP_HARD) resid = sweepLengths(g);
    plOut[0] = resid;
    return 0;
  }

  function maxStretch(g) {
    const h = held[g], b = g * P, n = cnt[g];
    let m = 0;
    for (let j = h - 1; j < n - 1; j++) {
      const q = (b + j) * 3, il = iL0[b + j];
      const dx = (Y[q + 3] - Y[q]) * il, dy = (Y[q + 4] - Y[q + 1]) * il, dz = (Y[q + 5] - Y[q + 2]) * il;
      let s = 0.5 * (dx * dx + dy * dy + dz * dz - 1);
      if (s < 0) s = -s;
      if (s > m) m = s;
    }
    return m;
  }

  function pushPointStatic(pi) {
    const q = pi * 3;
    let moved = 0;
    if (GN) {
      const fx = (Y[q] - GLX) * GINV, fy2 = (Y[q + 1] - GLY) * GINV, fz = (Y[q + 2] - GLZ) * GINV;
      const ix = fx | 0, iy = fy2 | 0, iz = fz | 0;
      if (fx >= 0 && fy2 >= 0 && fz >= 0 && ix < GNX && iy < GNY && iz < GNZ) {
        const c = (iz * GNY + iy) * GNX + ix;
        for (let s = GOFF[c], e = GOFF[c + 1]; s < e; s++) {
          const o = GIDX[s] * 8;
          if (collideCapsule(q, GC, o, 0) < 0) moved = 1;
        }
      }
    }
    if (moved) { pClear[pi] = 0; if (!contact[pi]) contact[pi] = 1; }
    return moved;
  }

  // collision-aware follow-the-leader from the tie, the last resort for a pinch (solver B)
  function pinchWalk(g) {
    const h = held[g], b = g * P, n = cnt[g];
    for (let j = h; j < n; j++) {
      const q = (b + j) * 3, L = L0[b + j - 1];
      for (let k = 0; k <= WALK_IT; k++) {
        const dx = Y[q] - Y[q - 3], dy = Y[q + 1] - Y[q - 2], dz = Y[q + 2] - Y[q - 1];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (l > 1e-12) { const f = L / l; Y[q] = Y[q - 3] + dx * f; Y[q + 1] = Y[q - 2] + dy * f; Y[q + 2] = Y[q - 1] + dz * f; }
        if (k === WALK_IT || !pushPointStatic(b + j)) break;
      }
    }
  }

  function sweepLengths(g) {
    const h = held[g], b = g * P, n = cnt[g];
    let resid = 0;
    for (let sw = 0; sw < 16; sw++) {
      resid = 0;
      const fwd = (sw & 1) === 0;
      for (let k = 0; k < n - h; k++) {
        const j = fwd ? h - 1 + k : n - 2 - k;
        const q = (b + j) * 3;
        const dx = Y[q + 3] - Y[q], dy = Y[q + 4] - Y[q + 1], dz = Y[q + 5] - Y[q + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const L = L0[b + j];
        const e = (l - L) / L;
        if (e > resid) resid = e; else if (-e > resid) resid = -e;
        const w0 = wFP[j], w1 = wFP[j + 1], ws = w0 + w1;
        if (ws <= 0 || l < 1e-12) continue;
        const c = (l - L) / (l * ws);
        Y[q] += w0 * c * dx; Y[q + 1] += w0 * c * dy; Y[q + 2] += w0 * c * dz;
        Y[q + 3] -= w1 * c * dx; Y[q + 4] -= w1 * c * dy; Y[q + 5] -= w1 * c * dz;
      }
      if (resid < FPTOL) break;
    }
    st.fpSweeps++;
    if (resid >= FP_FTL) {
      // a gross failure (an edge collapsed by a fast pointer at the knot, its direction is noise): the guide is put back
      // where it started the step (lengths and contacts consistent; zero velocity this step). Solver B rebuilt the
      // chain from the tie here, which threw the tail along a noisy direction (1.2 m in one step in a knot scrub)
      for (let i = h; i < n; i++) { const q = (b + i) * 3; Y[q] = Xn[q]; Y[q + 1] = Xn[q + 1]; Y[q + 2] = Xn[q + 2]; }
      st.fpRestores++;
      fpFailed = true;
      resid = 0;
    }
    return resid;
  }

  // the pointer's contact points pinned where the collision pass put them, the strand solved again from the
  // unconstrained solution Z (capacitance method, solver B)
  function pinnedResolve(g) {
    const h = held[g], b = g * P, n = cnt[g], zb = b * 3;
    let m = 0, nk = 0;
    for (let i = h; i < n && m < PINS; i++) {
      if (contact[b + i] !== 2) continue;
      const q = (b + i) * 3;
      pinI[m] = i;
      pinT[m * 3] = Y[q]; pinT[m * 3 + 1] = Y[q + 1]; pinT[m * 3 + 2] = Y[q + 2];
      for (let d = 0; d < 3; d++) {
        conA[nk] = m;
        conD[nk * 3] = d === 0 ? 1 : 0; conD[nk * 3 + 1] = d === 1 ? 1 : 0; conD[nk * 3 + 2] = d === 2 ? 1 : 0;
        nk++;
      }
      m++;
    }
    if (SPINS > 0) {
      // (audit) static contacts: one constraint each, along the contact normal, only where the unconstrained solve lies
      // behind the contact plane
      const iEnd = SZONE > 0 && h + SZONE < n ? h + SZONE : n;
      for (let i = h, sn = 0; i < iEnd && sn < SPINS; i++) {
        if (contact[b + i] !== 1) continue;
        const q = (b + i) * 3;
        const nx = cN[q], ny = cN[q + 1], nz = cN[q + 2];
        const gap = nx * (Z[q] - Y[q]) + ny * (Z[q + 1] - Y[q + 1]) + nz * (Z[q + 2] - Y[q + 2]);
        if (!(gap < 0)) continue;
        pinI[m] = i;
        pinT[m * 3] = Y[q]; pinT[m * 3 + 1] = Y[q + 1]; pinT[m * 3 + 2] = Y[q + 2];
        conA[nk] = m; conD[nk * 3] = nx; conD[nk * 3 + 1] = ny; conD[nk * 3 + 2] = nz;
        nk++; m++; sn++;
        st.staticPinned = (st.staticPinned || 0) + 1;
      }
    }
    if (!m) return 0;
    for (let a = 0; a < m; a++) {
      const c = pinI[a], zo = a * P;
      for (let i = h; i < c; i++) zc[zo + i] = 0;
      let y2 = 0, y1 = C0[b + c];
      zc[zo + c] = y1;
      for (let i = c + 1; i < n; i++) {
        const q = b + i;
        const y = -(C1[q] * y1 + (i - 2 >= c ? C2[q] * y2 : 0)) * C0[q];
        zc[zo + i] = y;
        y2 = y1; y1 = y;
      }
      for (let i = n - 1; i >= h; i--) {
        const q = b + i;
        let s = zc[zo + i];
        if (i + 1 < n) s -= C1[q + 1] * zc[zo + i + 1];
        if (i + 2 < n) s -= C2[q + 2] * zc[zo + i + 2];
        zc[zo + i] = s * C0[q];
      }
    }
    for (let k = 0; k < nk; k++) {
      const ak = conA[k], ck = pinI[ak], k3 = k * 3;
      for (let l = 0; l <= k; l++) {
        const l3 = l * 3;
        const dd = conD[k3] * conD[l3] + conD[k3 + 1] * conD[l3 + 1] + conD[k3 + 2] * conD[l3 + 2];
        Sm[k * MAXK + l] = dd * zc[conA[l] * P + ck];
      }
      const r = ck * 3, a3 = ak * 3;
      lamK[k] = conD[k3] * (pinT[a3] - Z[zb + r]) + conD[k3 + 1] * (pinT[a3 + 1] - Z[zb + r + 1]) + conD[k3 + 2] * (pinT[a3 + 2] - Z[zb + r + 2]);
    }
    for (let a = 0; a < nk; a++) {
      let d = Sm[a * MAXK + a];
      for (let k = 0; k < a; k++) d -= Sm[a * MAXK + k] * Sm[a * MAXK + k];
      d = Math.sqrt(d > 1e-30 ? d : 1e-30);
      Sm[a * MAXK + a] = d;
      for (let c = a + 1; c < nk; c++) {
        let s = Sm[c * MAXK + a];
        for (let k = 0; k < a; k++) s -= Sm[c * MAXK + k] * Sm[a * MAXK + k];
        Sm[c * MAXK + a] = s / d;
      }
    }
    for (let a = 0; a < nk; a++) {
      let s = lamK[a];
      for (let k = 0; k < a; k++) s -= Sm[a * MAXK + k] * lamK[k];
      lamK[a] = s / Sm[a * MAXK + a];
    }
    for (let a = nk - 1; a >= 0; a--) {
      let s = lamK[a];
      for (let k = a + 1; k < nk; k++) s -= Sm[k * MAXK + a] * lamK[k];
      lamK[a] = s / Sm[a * MAXK + a];
    }
    for (let a = 0; a < m; a++) { lamP[a * 3] = 0; lamP[a * 3 + 1] = 0; lamP[a * 3 + 2] = 0; }
    for (let k = 0; k < nk; k++) {
      const a3 = conA[k] * 3, l = lamK[k];
      lamP[a3] += l * conD[k * 3]; lamP[a3 + 1] += l * conD[k * 3 + 1]; lamP[a3 + 2] += l * conD[k * 3 + 2];
    }
    for (let i = h; i < n; i++) {
      const r = i * 3, q = (b + i) * 3;
      let px = Z[zb + r], py = Z[zb + r + 1], pz = Z[zb + r + 2];
      for (let a = 0; a < m; a++) {
        const z = zc[a * P + i];
        px += z * lamP[a * 3]; py += z * lamP[a * 3 + 1]; pz += z * lamP[a * 3 + 2];
      }
      Y[q] = px; Y[q + 1] = py; Y[q + 2] = pz;
    }
    return m;
  }

  // (combined1/damping) damping of the smoothed bending rate. K_s = sum_k (w_k / 16) d_k d_k^T with d_k = (1, -2, 1) on
  // points (k-2, k, k+2): for a bend spread over joints d_k x / 4 is the joint's second difference, so the term is
  // beta's; for a zig-zag d_k x = 0. Points of equal parity only are coupled, at distances 2 and 4: one banded
  // Cholesky of M + h bsBeta K_s per guide (the recurrence of factor() with every offset doubled), made once per dt.
  function bsFactor(dt) {
    const c0 = dt * BS_BETA;
    for (let g = 0; g < G; g++) {
      const h = held[g], b = g * P, n = cnt[g];
      for (let i = h; i < n; i++) { bsA0[i] = mass[b + i]; bsA1[i] = 0; bsA2[i] = 0; }
      for (let k = h - 1; k <= n - 3; k++) {
        const c = c0 * bsW[b + k];
        if (!(c > 0)) continue;
        const fa = k - 2 >= h, fb = k >= h; // point k+2 is always free
        if (fa) bsA0[k - 2] += c;
        if (fb) bsA0[k] += 4 * c;
        bsA0[k + 2] += c;
        if (fa && fb) bsA1[k] -= 2 * c;
        if (fb) bsA1[k + 2] -= 2 * c;
        if (fa) bsA2[k + 2] += c;
      }
      for (let i = h; i < n; i++) {
        const q = b + i;
        const a0 = bsA0[i], a1 = i - 2 >= h ? bsA1[i] : 0, a2 = i - 4 >= h ? bsA2[i] : 0;
        let l2 = 0, l1 = 0;
        if (i - 4 >= h) l2 = a2 * S0[q - 4];
        if (i - 2 >= h) l1 = (a1 - l2 * (i - 4 >= h ? S1[q - 2] : 0)) * S0[q - 2];
        const d = a0 - l1 * l1 - l2 * l2;
        S0[q] = 1 / Math.sqrt(d);
        S1[q] = l1;
        S2[q] = l2;
      }
    }
  }
  // (M + h bsBeta K_s) v = M v for guide g's velocities, in place (an implicit step of the damping alone: it removes
  // energy from the smooth bending rate and never adds any)
  function bsFilter(g) {
    const h = held[g], b = g * P, n = cnt[g];
    for (let d = 0; d < 3; d++) {
      for (let i = h; i < n; i++) {
        const q = b + i;
        let s = mass[q] * V[q * 3 + d];
        if (i - 2 >= h) s -= S1[q] * bsY[i - 2];
        if (i - 4 >= h) s -= S2[q] * bsY[i - 4];
        bsY[i] = s * S0[q];
      }
      for (let i = n - 1; i >= h; i--) {
        const q = b + i;
        let s = bsY[i];
        if (i + 2 < n) s -= S1[q + 2] * bsY[i + 2];
        if (i + 4 < n) s -= S2[q + 4] * bsY[i + 4];
        s *= S0[q];
        bsY[i] = s;
        V[q * 3 + d] = s;
      }
    }
  }

  // (combined1/damping) variable bending damping. Joint k's strain-rate damping beta * w_k is scaled by s_k in [0, 1],
  // taken from the guide's state at the step start (positions X, velocities V): a product of
  //   the material window (constant), the pointer gate, the deviation fade and the rate fade.
  // The guide's matrix A = M (1/h^2 + alpha/h) + K + sum_k c_k B_k^T B_k with c_k = s_k beta w_k / h is assembled and
  // factored here (banded Cholesky, the same recurrence as factor()), and the damping's share of the right-hand side,
  // sum_k c_k B_k^T B_k x_n over the free points, is added to base. c_k >= 0, so A stays positive definite and the
  // term only ever removes energy; the coefficient lags the state by one step, the force itself is implicit.
  function bdFactor(g, hs, mk) {
    const h = held[g], b = g * P, n = cnt[g];
    const bh = BETA / hs;
    let gate = 1;
    if (BD_PTR === 2) {
      const since = (bdStep - bdLast[g]) * hs;
      gate = since <= 0 ? 0 : BD_REC > 0 && since < BD_REC ? since / BD_REC : 1;
    }
    const loc = BD_PTR === 1 && nearA[g] === 1, plo = rLo[g] - 1 - BD_PAD, phi = rHi[g] + BD_PAD;
    if (BD_DEV) {
      // first pass: every joint's deviation fade f_k (1 = full damping, 0 = none)
      const tb = g * 3;
      let tx = t0[tb], ty = t0[tb + 1], tz = t0[tb + 2], ux = u0[tb], uy = u0[tb + 1], uz = u0[tb + 2];
      for (let k = h - 1; k <= n - 2; k++) {
        const q = (b + k) * 3;
        const ax = X[q] - X[q - 3], ay = X[q + 1] - X[q - 2], az = X[q + 2] - X[q - 1];
        const cx = X[q + 3] - X[q], cy = X[q + 4] - X[q + 1], cz = X[q + 5] - X[q + 2];
        let fd = 1;
        if (BD_DMODE === 0) {
          // the second difference now minus the rest one carried in the parent edge's transported frame
          const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
          const r0 = rJ[q], r1 = rJ[q + 1], r2 = rJ[q + 2];
          const dx = cx - ax - (r0 * tx + r1 * ux + r2 * wx), dy = cy - ay - (r0 * ty + r1 * uy + r2 * wy), dz = cz - az - (r0 * tz + r1 * uz + r2 * wz);
          const dev = Math.sqrt(dx * dx + dy * dy + dz * dz) * ilJ[b + k];
          const il = 1 / Math.sqrt(cx * cx + cy * cy + cz * cz);
          const nx = cx * il, ny = cy * il, nz = cz * il;
          let dd = 1 + tx * nx + ty * ny + tz * nz;
          if (dd < 1e-6) dd = 1e-6;
          const f = (nx * ux + ny * uy + nz * uz) / dd;
          ux -= f * (tx + nx); uy -= f * (ty + ny); uz -= f * (tz + nz);
          tx = nx; ty = ny; tz = nz;
          const d0 = bdD0[b + k];
          if (dev > d0) { if (dev >= bdD1[b + k]) fd = 0; else { const u = 1 - (dev - d0) * bdIw[b + k]; fd = u * u * (3 - 2 * u); } }
        } else {
          // |turn - rest turn| from the cosines (no inverse cosine outside the fade band)
          let ct = (ax * cx + ay * cy + az * cz) / Math.sqrt((ax * ax + ay * ay + az * az) * (cx * cx + cy * cy + cz * cz));
          if (ct > 1) ct = 1; else if (ct < -1) ct = -1;
          const cd = ct * restCos[b + k] + Math.sqrt(1 - ct * ct) * rSin[b + k];
          if (cd < bdDc0[b + k]) { if (cd <= bdDc1[b + k]) fd = 0; else { const u = 1 - (DET.acos(cd) - bdD0[b + k]) * bdIw[b + k]; fd = u * u * (3 - 2 * u); } }
        }
        bdF[k] = fd;
      }
    }
    let same = true;
    for (let k = h - 1; k <= n - 2; k++) {
      const q = (b + k) * 3;
      let s = gate * bdMatS[b + k];
      if (BD_PTR === 1) {
        if (loc && k >= plo && k <= phi) { s = 0; if (BD_REC > 0) bdJLast[b + k] = bdStep; }
        else if (BD_REC > 0) { const since = (bdStep - bdJLast[b + k]) * hs; if (since < BD_REC) s *= since / BD_REC; }
      }
      if (BD_DEV && s > 0) {
        // the joint's own fade, or the smallest within bdDevPad joints: a fold takes the damping off its neighbours too
        let fd = bdF[k];
        if (BD_DPAD > 0) {
          const j0 = k - BD_DPAD < h - 1 ? h - 1 : k - BD_DPAD, j1 = k + BD_DPAD > n - 2 ? n - 2 : k + BD_DPAD;
          for (let j = j0; j <= j1; j++) if (bdF[j] < fd) fd = bdF[j];
        }
        s *= fd;
      }
      if (BD_RATE && s > 0) {
        const vx = V[q - 3] - 2 * V[q] + V[q + 3], vy = V[q - 2] - 2 * V[q + 1] + V[q + 4], vz = V[q - 1] - 2 * V[q + 2] + V[q + 5];
        const il = ilJ[b + k];
        const q2 = (vx * vx + vy * vy + vz * vz) * il * il * BD_IR2;
        s *= BD_RPOW === 2 ? 1 / (1 + q2) : 1 / Math.sqrt(1 + q2);
      }
      if (s < BD_MIN) s = BD_MIN;
      const c = s * bh * wJ[b + k];
      bdC[k] = c;
      if (c !== bdCp[b + k]) { same = false; bdCp[b + k] = c; }
      if (c > 0) {
        // c_k (B_k x_n over the free points) into the right-hand side of the stencil's free points
        const r = k * 3;
        let dx = X[q + 3], dy = X[q + 4], dz = X[q + 5];
        if (k >= h) { dx -= 2 * X[q]; dy -= 2 * X[q + 1]; dz -= 2 * X[q + 2]; }
        if (k - 1 >= h) { dx += X[q - 3]; dy += X[q - 2]; dz += X[q - 1]; }
        dx *= c; dy *= c; dz *= c;
        if (k - 1 >= h) { base[r - 3] += dx; base[r - 2] += dy; base[r - 1] += dz; }
        if (k >= h) { base[r] -= 2 * dx; base[r + 1] -= 2 * dy; base[r + 2] -= 2 * dz; }
        base[r + 3] += dx; base[r + 4] += dy; base[r + 5] += dz;
      }
    }
    bdC[n - 1] = 0; bdC[n] = 0;
    // the guide's c_k are the very ones its factor in place was made from (a guide at full damping, an undamped one, a
    // constant material window): the factor is kept. It is a function of the c_k alone, so skipping the recomputation
    // changes nothing, bit for bit
    if (same) return;
    for (let i = h; i < n; i++) {
      const q = b + i;
      const cm = bdC[i - 1], c0 = bdC[i], cp = bdC[i + 1];
      const a0 = mass[q] * mk + K0[q] + cm + 4 * c0 + cp;
      const a1 = i - 1 >= h ? K1[q] - 2 * (cm + c0) : 0;
      const a2 = i - 2 >= h ? K2[q] + cm : 0;
      let l2 = 0, l1 = 0;
      if (i - 2 >= h) l2 = a2 * C0[q - 2];
      if (i - 1 >= h) l1 = (a1 - l2 * (i - 2 >= h ? C1[q - 1] : 0)) * C0[q - 1];
      const d = a0 - l1 * l1 - l2 * l2;
      C0[q] = 1 / Math.sqrt(d);
      C1[q] = l1;
      C2[q] = l2;
    }
  }

  // phase 1 of guide g's step: momentum prediction and the implicit solve (bending + tension + gravity + air drag) -> Y
  function phase1(g, hs) {
    const h = held[g], b = g * P, n = cnt[g];
    let tp = PROF ? nowMs() : 0;
    const ih2 = 1 / (hs * hs), ah = ALPHA / hs, bh = BETA / hs;
    if (BS && !(BS_PTR === 1 && nearA[g] === 1)) bsFilter(g);
    for (let i = h; i < n; i++) {
      const q = (b + i) * 3, r = i * 3;
      const m = mass[b + i];
      const x0 = X[q], y0 = X[q + 1], z0 = X[q + 2];
      Xn[q] = x0; Xn[q + 1] = y0; Xn[q + 2] = z0;
      const px = x0 + hs * V[q], py = y0 + hs * V[q + 1], pz = z0 + hs * V[q + 2];
      Y[q] = px; Y[q + 1] = py; Y[q + 2] = pz;
      base[r] = m * (px * ih2 + x0 * ah) + cst[q];
      base[r + 1] = m * (py * ih2 + y0 * ah) + cst[q + 1];
      base[r + 2] = m * (pz * ih2 + z0 * ah + gz) + cst[q + 2];
      contact[b + i] = 0;
    }
    if (BD) bdFactor(g, hs, ih2 + ah);
    else if (bh !== 0) {
      for (let i = h; i < n; i++) {
        const q = b + i, r = i * 3, qq = q * 3;
        let kx = Kb0[q] * X[qq], ky = Kb0[q] * X[qq + 1], kz = Kb0[q] * X[qq + 2];
        if (i - 1 >= h) { const k = Kb1[q]; kx += k * X[qq - 3]; ky += k * X[qq - 2]; kz += k * X[qq - 1]; }
        if (i - 2 >= h) { const k = Kb2[q]; kx += k * X[qq - 6]; ky += k * X[qq - 5]; kz += k * X[qq - 4]; }
        if (i + 1 < n) { const k = Kb1[q + 1]; kx += k * X[qq + 3]; ky += k * X[qq + 4]; kz += k * X[qq + 5]; }
        if (i + 2 < n) { const k = Kb2[q + 2]; kx += k * X[qq + 6]; ky += k * X[qq + 7]; kz += k * X[qq + 8]; }
        base[r] += bh * kx; base[r + 1] += bh * ky; base[r + 2] += bh * kz;
      }
    }
    const tb = g * 3;
    const t0x = t0[tb], t0y = t0[tb + 1], t0z = t0[tb + 2], u0x = u0[tb], u0y = u0[tb + 1], u0z = u0[tb + 2];
    for (let it = 0; it < ITER; it++) {
      // local step: joint targets in the transported frames, and the explicit part of the tension
      let tx = t0x, ty = t0y, tz = t0z, ux = u0x, uy = u0y, uz = u0z;
      let ax = Y[(b + h - 1) * 3], ay = Y[(b + h - 1) * 3 + 1], az = Y[(b + h - 1) * 3 + 2];
      for (let k = h - 1; k <= n - 2; k++) {
        const ci = (b + k) * 3, r = k * 3;
        const bx = Y[ci + 3], by = Y[ci + 4], bz = Y[ci + 5];
        const exr = bx - ax, eyr = by - ay, ezr = bz - az;
        ax = bx; ay = by; az = bz;
        const il = 1 / Math.sqrt(exr * exr + eyr * eyr + ezr * ezr);
        const nx = exr * il, ny = eyr * il, nz = ezr * il;
        let dd = 1 + tx * nx + ty * ny + tz * nz;
        if (dd < 1e-6) dd = 1e-6;
        const idd = 1 / dd;
        const T = Tn[b + k], kt = kT[b + k];
        tn[r] = T * nx - kt * exr; tn[r + 1] = T * ny - kt * eyr; tn[r + 2] = T * nz - kt * ezr;
        const cx = cJ[ci], cy = cJ[ci + 1], cz = cJ[ci + 2];
        const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
        pk[r] = cx * tx + cy * ux + cz * wx;
        pk[r + 1] = cx * ty + cy * uy + cz * wy;
        pk[r + 2] = cx * tz + cy * uz + cz * wz;
        const f = (nx * ux + ny * uy + nz * uz) * idd;
        ux -= f * (tx + nx); uy -= f * (ty + ny); uz -= f * (tz + nz);
        tx = nx; ty = ny; tz = nz;
      }
      // zero beyond the last joint / edge (point n-1 has no joint n-1 and no edge n-1)
      { const r = (n - 1) * 3; pk[r] = 0; pk[r + 1] = 0; pk[r + 2] = 0; tn[r] = 0; tn[r + 1] = 0; tn[r + 2] = 0; pk[r + 3] = 0; pk[r + 4] = 0; pk[r + 5] = 0; }
      // global step: banded forward substitution fused with the rhs, then the back substitution into Y
      const r0 = (h - 1) * 3;
      let pmx = pk[r0 - 3 >= 0 ? r0 - 3 : r0] * 0, pmy = 0, pmz = 0;
      // p_{i-1} for i = h is p_{h-1} (joint h-1 exists); p_{i-2} terms never reach the rhs (stencil k-1..k+1)
      pmx = pk[r0]; pmy = pk[r0 + 1]; pmz = pk[r0 + 2];
      let pcx = pk[r0 + 3], pcy = pk[r0 + 4], pcz = pk[r0 + 5];
      let tmx = tn[r0], tmy = tn[r0 + 1], tmz = tn[r0 + 2];
      let f1x = 0, f1y = 0, f1z = 0, f2x = 0, f2y = 0, f2z = 0;
      for (let i = h; i < n; i++) {
        const q = b + i, r = i * 3;
        const pnx = pk[r + 3], pny = pk[r + 4], pnz = pk[r + 5];
        const tcx = tn[r], tcy = tn[r + 1], tcz = tn[r + 2];
        const l1 = C1[q], l2 = C2[q], id = C0[q];
        const sx = (base[r] + pmx - 2 * pcx + pnx + tcx - tmx - l1 * f1x - l2 * f2x) * id;
        const sy = (base[r + 1] + pmy - 2 * pcy + pny + tcy - tmy - l1 * f1y - l2 * f2y) * id;
        const sz = (base[r + 2] + pmz - 2 * pcz + pnz + tcz - tmz - l1 * f1z - l2 * f2z) * id;
        fy[r] = sx; fy[r + 1] = sy; fy[r + 2] = sz;
        f2x = f1x; f2y = f1y; f2z = f1z; f1x = sx; f1y = sy; f1z = sz;
        pmx = pcx; pmy = pcy; pmz = pcz; pcx = pnx; pcy = pny; pcz = pnz;
        tmx = tcx; tmy = tcy; tmz = tcz;
      }
      let x1x = 0, x1y = 0, x1z = 0, x2x = 0, x2y = 0, x2z = 0, l1n = 0, l2n = 0, l2nn = 0;
      for (let i = n - 1; i >= h; i--) {
        const q = b + i, r = i * 3, y = (b + i) * 3;
        const id = C0[q];
        const sx = (fy[r] - l1n * x1x - l2nn * x2x) * id;
        const sy = (fy[r + 1] - l1n * x1y - l2nn * x2y) * id;
        const sz = (fy[r + 2] - l1n * x1z - l2nn * x2z) * id;
        Y[y] = sx; Y[y + 1] = sy; Y[y + 2] = sz;
        x2x = x1x; x2y = x1y; x2z = x1z; x1x = sx; x1y = sy; x1z = sz;
        l2nn = l2n; l1n = C1[q]; l2n = C2[q];
      }
    }
    if (PINS) for (let q = (b + h) * 3, e = (b + n) * 3; q < e; q++) Z[q] = Y[q];
    if (PROF) { const t = nowMs(); prof[0] += t - tp; }
  }

  // phase 3 of guide g's step (after the links): contacts, inextensibility, velocities; the pointer (when on) is swept
  // in nc collision sub-steps
  function snapDbg(g, tag) { const b = g * P; const q = (b + DBG_J) * 3, q0 = (b + DBG_J - 1) * 3; dbgLog.push(tag + " mv " + (Math.hypot(Y[q] - Xn[q], Y[q + 1] - Xn[q + 1], Y[q + 2] - Xn[q + 2]) * 1000).toFixed(1) + " len " + (Math.hypot(Y[q] - Y[q0], Y[q + 1] - Y[q0 + 1], Y[q + 2] - Y[q0 + 2]) / L0[b + DBG_J - 1]).toFixed(3) + " stretch " + maxStretch(g).toFixed(4)); }
  function phase3(g, hs, pointerOn, nc) {
    const h = held[g], b = g * P, n = cnt[g];
    let tp = PROF ? nowMs() : 0;
    let hits = 0, phits = 0, res = 0;
    const dbg = g === DBG_G;
    if (dbg) snapDbg(g, "solve");
    if (TRACE && g === TRACE.g) TRACE.fn("solve", g, Y, Xn, contact, b, n, st);
    if (CCD_STEP > 0) ccdGuide(g);
    if (dbg) snapDbg(g, "ccd");
    fpFailed = false; pinched = false;
    let redo = 0;
    if (PTR_CAP > 0) for (let i = h; i < n; i++) ppush[b + i] = 0;
    // (audit) the contact phase may be redone: redo 1 = without the pointer (the finger yields), 2 / 3 = from half / a
    // quarter of the solve's displacement (no pointer), 4 = relaxed
    for (;;) {
    hits = 0; phits = 0;
    if (redo === 4) {
      // relaxed: the unconstrained solve, plain length sweeps (no Newton, no joint limit), static push-outs; whatever
      // stretch is left is left: the strand keeps its momentum and is never frozen
      for (let i = h; i < n; i++) { const q = (b + i) * 3; Y[q] = Z[q]; Y[q + 1] = Z[q + 1]; Y[q + 2] = Z[q + 2]; contact[b + i] = 0; pClear[b + i] = 0; }
      for (let j = h - 1; j < n - 1; j++) segClr[b + j] = 0;
      for (let i = h - 1; i < n; i++) wFP[i] = invM[b + i];
      for (let r2 = 0; r2 < 4; r2++) {
        for (let sw = 0; sw < 8; sw++) {
          const fwd = (sw & 1) === 0;
          for (let k = 0; k < n - h; k++) {
            const j = fwd ? h - 1 + k : n - 2 - k;
            const q = (b + j) * 3;
            const dx = Y[q + 3] - Y[q], dy = Y[q + 4] - Y[q + 1], dz = Y[q + 5] - Y[q + 2];
            const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const w0 = wFP[j], w1 = wFP[j + 1], ws = w0 + w1;
            if (ws <= 0 || l < 1e-12) continue;
            const c = (l - L0[b + j]) / (l * ws);
            Y[q] += w0 * c * dx; Y[q + 1] += w0 * c * dy; Y[q + 2] += w0 * c * dz;
            Y[q + 3] -= w1 * c * dx; Y[q + 4] -= w1 * c * dy; Y[q + 5] -= w1 * c * dz;
          }
        }
        if (!collideStatic(g)) break;
      }
      // exact lengths, root to tip: each point at its rest distance from its parent along the direction the sweeps
      // left (after the sweeps the chain is close, so this moves points little; it cannot fail)
      for (let j = h; j < n; j++) {
        const q = (b + j) * 3, L = L0[b + j - 1];
        let dx = Y[q] - Y[q - 3], dy = Y[q + 1] - Y[q - 2], dz = Y[q + 2] - Y[q - 1];
        let l = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (l < 1e-9) { dx = Xn[q] - Xn[q - 3]; dy = Xn[q + 1] - Xn[q - 2]; dz = Xn[q + 2] - Xn[q - 1]; l = Math.sqrt(dx * dx + dy * dy + dz * dz); }
        const f = L / l;
        Y[q] = Y[q - 3] + dx * f; Y[q + 1] = Y[q - 2] + dy * f; Y[q + 2] = Y[q - 1] + dz * f;
      }
      st.relaxed++;
      res = maxStretch(g);
      break;
    }
    if (redo >= 1) {
      const sc = redo === 2 ? 0.5 : redo === 3 ? 0.25 : 1;
      for (let i = h; i < n; i++) {
        const q = (b + i) * 3;
        Y[q] = Xn[q] + sc * (Z[q] - Xn[q]); Y[q + 1] = Xn[q + 1] + sc * (Z[q + 1] - Xn[q + 1]); Y[q + 2] = Xn[q + 2] + sc * (Z[q + 2] - Xn[q + 2]);
        contact[b + i] = 0; pClear[b + i] = 0;
      }
      for (let j = h - 1; j < n - 1; j++) segClr[b + j] = 0;
      if (redo === 1) st.fingerYield++; else st.backtracks = (st.backtracks || 0) + 1;
    }
    if (pointerOn && redo === 0) { phits = collidePointer(g, 0, 1, nc); hits += phits; }
    if (dbg) snapDbg(g, "pointer");
    if (TRACE && g === TRACE.g) TRACE.fn("pointer", g, Y, Xn, contact, b, n, st);
    if (PROF) { const t = nowMs(); prof[1] += t - tp; tp = t; }
    const shits = collideStatic(g);
    hits += shits;
    if (dbg) snapDbg(g, "static");
    if (TRACE && g === TRACE.g) TRACE.fn("static", g, Y, Xn, contact, b, n, st);
    if (PROF) { const t = nowMs(); prof[2] += t - tp; tp = t; }
    if ((phits && PINS) || (SPINS > 0 && PINS && shits)) {
      st.pins += pinnedResolve(g);
      if (phits) collidePointer(g, 0, 1, 1);
      collideStatic(g);
    }
    if (hits) st.contacts += hits;
    if (PROF) { const t = nowMs(); prof[3] += t - tp; tp = t; }
    if (dbg) snapDbg(g, "pins");
    if (TRACE && g === TRACE.g) TRACE.fn("pins", g, Y, Xn, contact, b, n, st);
    if (TURN_LIMIT) limitTurns(g);
    if (dbg) snapDbg(g, "limit");
    if (TRACE && g === TRACE.g) TRACE.fn("limit", g, Y, Xn, contact, b, n, st);
    res = (projectLengths(g), plOut[0]);
    if (dbg) snapDbg(g, "project");
    if (TRACE && g === TRACE.g) TRACE.fn("project", g, Y, Xn, contact, b, n, st);
    // contacts and lengths alternate until a push-out finds nothing after a projection (the projection may have moved
    // points into a collider: the check is cheap where the grid's cell clearance rules contact out). Within a round
    // the pointer pushes first (early rounds only: the last ones settle lengths against the static colliders, so a
    // pinch between the finger and her back leaves the hair slightly inside the finger, which is not drawn, instead
    // of stretched) and the static colliders last: they win
    {
      let rep = 0;
      for (; rep < CREPS; rep++) {
        let more = phits && rep < CREPS - 2 ? collidePointer(g, 1, 1, 1) : 0;
        more += collideStatic(g);
        if (!more) break;
        res = (projectLengths(g), plOut[0]);
      }
      if (rep === CREPS) {
        collideStatic(g);
        // a tight spot (the root among the bow's bore spheres, a strand squeezed against the chair): more rounds,
        // static colliders only; if a pinch still leaves the lengths off, the lengths win (the penetration that leaves
        // is the pinch's own depth)
        if (maxStretch(g) > EXTRA_TOL) {
          st.extraRounds++;
          for (let r2 = 0; r2 < EXTRA_ROUNDS; r2++) {
            res = (projectLengths(g), plOut[0]);
            if (!collideStatic(g)) break;
          }
          if (maxStretch(g) > LEN_WIN) {
            if (YIELD_PINCH && pointerOn && redo === 0 && PINS) pinched = true;
            else if (NO_LEN_WIN) st.staticsWon = (st.staticsWon || 0) + 1; else { res = (projectLengths(g), plOut[0]); st.lengthsWon++; }
          }
        }
      }
      if (PINCH_WALK && maxStretch(g) > PINCH_TOL) { pinchWalk(g); st.pinchWalks++; }
    }
    // the joint limit once more after the contacts (they may have bent a joint past it); the lengths follow, then
    // the static colliders win
    if (dbg) snapDbg(g, "rounds");
    if (TRACE && g === TRACE.g) TRACE.fn("rounds", g, Y, Xn, contact, b, n, st);
    if (!pinched && TURN_LIMIT && LIMIT2 && limitTurns(g)) { res = (projectLengths(g), plOut[0]); if (collideStatic(g)) res = (projectLengths(g), plOut[0]); }
    if (dbg) snapDbg(g, "limit2");
    if (TRACE && g === TRACE.g) TRACE.fn("limit2", g, Y, Xn, contact, b, n, st);
    if (PINS && redo < 4 && ((fpFailed && R_RELAX) || pinched)) {
      // (audit) the projection failed grossly somewhere above (the guide was put back to its step start), or a pinch
      // against the pointer could not be resolved: the next rung of the ladder
      const wasPinched = pinched, wasPinch = pinched && !fpFailed;
      fpFailed = false; pinched = false;
      if (redo === 0 && pointerOn && (R_YIELD || wasPinch)) redo = 1;
      else if (!R_RELAX) { if (wasPinched) { res = (projectLengths(g), plOut[0]); st.lengthsWon++; } break; } // as the base
      else if (R_BACK && redo < 3) redo = redo < 2 ? 2 : 3;
      else redo = 4;
      continue;
    }
    break;
    } // for (;;)
    if (FINAL_PUSH > 0) {
      // (audit) a last push-out of points and segments; nothing moves them back in afterwards
      for (let p2 = 0; p2 < FINAL_PUSH; p2++) { for (let i = h; i < n; i++) pClear[b + i] = 0; for (let j = h - 1; j < n - 1; j++) segClr[b + j] = 0; if (!collideStatic(g)) break; }
    }
    if (dbg) snapDbg(g, "final");
    if (TRACE && g === TRACE.g) TRACE.fn("final", g, Y, Xn, contact, b, n, st);
    if (res > st.fpResidual) st.fpResidual = res;
    if (PROF) { const t = nowMs(); prof[4] += t - tp; tp = t; }
    // velocities: clamp, drag, chair damping at static contacts, NaN guard; speed, clearance, the snap test
    const ih = 1 / hs, dh = DRAG * hs, ch = 1 / (1 + CHAIR * hs);
    let sum = 0, sp2 = 0, still = true;
    for (let i = h; i < n; i++) {
      const q = (b + i) * 3;
      let ddx = Y[q] - Xn[q], ddy = Y[q + 1] - Xn[q + 1], ddz = Y[q + 2] - Xn[q + 2];
      const m = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
      pClear[b + i] -= m;
      mvStep[i] = m;
      if (PUSH_ACC) {
        // (audit) the step's static push-outs summed: along that direction the point leaves at most at PUSH_VCAP
        const sx = spush[q], sy = spush[q + 1], sz = spush[q + 2];
        const s2 = sx * sx + sy * sy + sz * sz;
        if (s2 > 1e-16) {
          const is = 1 / Math.sqrt(s2);
          const vn = (ddx * sx + ddy * sy + ddz * sz) * is - PUSH_VCAP * hs;
          if (vn > 0) { ddx -= vn * sx * is; ddy -= vn * sy * is; ddz -= vn * sz * is; st.pushCapped++; }
        }
        spush[q] = 0; spush[q + 1] = 0; spush[q + 2] = 0;
      }
      let sp = m * ih, f = 1;
      if (sp > VMAX) {
        f = VMAX / sp; sp = VMAX;
        if (MOVE_CLAMP) { Y[q] = Xn[q] + ddx * f; Y[q + 1] = Xn[q + 1] + ddy * f; Y[q + 2] = Xn[q + 2] + ddz * f; st.moveClamped++; }
      }
      if (dh > 0) { const fd = 1 / (1 + dh * sp); f *= fd; sp *= fd; }
      let vx = ddx * ih * f, vy = ddy * ih * f, vz = ddz * ih * f;
      if (CHAIR > 0 && contact[b + i] === 1) {
        // tangential part damped (viscous friction against the chair / her back); the normal part is kept
        const nx = cN[q], ny = cN[q + 1], nz = cN[q + 2];
        const vn = vx * nx + vy * ny + vz * nz;
        const tx2 = vx - vn * nx, ty2 = vy - vn * ny, tz2 = vz - vn * nz;
        vx = vn * nx + tx2 * ch; vy = vn * ny + ty2 * ch; vz = vn * nz + tz2 * ch;
      }
      const s2 = vx * vx + vy * vy + vz * vz;
      if (s2 > sp2) sp2 = s2;
      V[q] = vx; V[q + 1] = vy; V[q + 2] = vz;
      const yx = Y[q], yy = Y[q + 1], yz = Y[q + 2];
      X[q] = yx; X[q + 1] = yy; X[q + 2] = yz;
      sum += yx + yy + yz + vx + vy + vz;
      if (still) {
        const rx = yx - rest[q], ry = yy - rest[q + 1], rz = yz - rest[q + 2];
        if (rx > SNAP_X || rx < -SNAP_X || ry > SNAP_X || ry < -SNAP_X || rz > SNAP_X || rz < -SNAP_X ||
            vx > SNAP_V || vx < -SNAP_V || vy > SNAP_V || vy < -SNAP_V || vz > SNAP_V || vz < -SNAP_V) still = false;
      }
    }
    gSpeed[g] = Math.sqrt(sp2);
    gStill[g] = still ? 1 : 0;
    for (let j = h - 1, mprev = 0; j < n - 1; j++) {
      const mnext = mvStep[j + 1];
      segClr[b + j] -= mprev > mnext ? mprev : mnext;
      mprev = mnext;
    }
    if (!(sum - sum === 0)) {
      for (let i = h; i < n; i++) {
        const q = (b + i) * 3;
        X[q] = Xn[q]; X[q + 1] = Xn[q + 1]; X[q + 2] = Xn[q + 2];
        Y[q] = Xn[q]; Y[q + 1] = Xn[q + 1]; Y[q + 2] = Xn[q + 2];
        V[q] = 0; V[q + 1] = 0; V[q + 2] = 0;
        pClear[b + i] = 0;
        segClr[b + i] = 0;
      }
      gStill[g] = 0;
      st.nanResets++;
    }
    if (PROF) { const t = nowMs(); prof[5] += t - tp; }
  }

  // a guide on its rest pose within snapEps and slower than snapVel is put exactly on rest (in both sleep modes)
  function snap(g) {
    const h = held[g], b = g * P, n = cnt[g];
    for (let i = h; i < n; i++) {
      const q = (b + i) * 3;
      X[q] = rest[q]; X[q + 1] = rest[q + 1]; X[q + 2] = rest[q + 2];
      Y[q] = rest[q]; Y[q + 1] = rest[q + 1]; Y[q + 2] = rest[q + 2];
      V[q] = 0; V[q + 1] = 0; V[q + 2] = 0;
    }
    gSpeed[g] = 0;
    for (let i = h; i < n; i++) pClear[b + i] -= 2 * SNAP_X;
    for (let j = h - 1; j < n - 1; j++) segClr[b + j] -= 2 * SNAP_X;
    resting[g] = 1;
  }

  // hair-hair coupling over the rest-neighbour pairs (Jacobi, momentum conserving per pair). A pair whose relative
  // speed is inside the dead zone does nothing (exactly), so a guide at rest is only ever moved by a neighbour that
  // moves faster than coupleV0 relative to it; a sleeping guide in such a pair is woken (with sleep off it sits at rest
  // and takes the same velocity change).
  function couple(dt) {
    const kc = Math.min(1, prm.couple * dt);
    const irm2 = 1 / (prm.coupleRmax * prm.coupleRmax), v0 = prm.coupleV0, v02 = v0 * v0;
    touched.fill(0);
    woke.fill(0);
    let nc = 0;
    for (let p = 0; p < nPairs; p++) {
      const gi = pairG[2 * p], gj = pairG[2 * p + 1];
      const si = resting[gi], sj = resting[gj];
      if (si && sj) continue;
      const i = pairI3[2 * p], j = pairI3[2 * p + 1];
      const rx = V[j] - V[i], ry = V[j + 1] - V[i + 1], rz = V[j + 2] - V[i + 2];
      const r2 = rx * rx + ry * ry + rz * rz;
      if (r2 <= v02) continue;
      const dx = X[j] - X[i], dy = X[j + 1] - X[i + 1], dz = X[j + 2] - X[i + 2];
      const w = 1 - (dx * dx + dy * dy + dz * dz) * irm2;
      if (w <= 0) continue;
      const f = kc * pairS[p] * w * (1 - v0 / Math.sqrt(r2));
      const vx = rx * f, vy = ry * f, vz = rz * f;
      if (!touched[gi]) { touched[gi] = 1; const o = gi * P * 3; dV.fill(0, o, o + cnt[gi] * 3); }
      if (!touched[gj]) { touched[gj] = 1; const o = gj * P * 3; dV.fill(0, o, o + cnt[gj] * 3); }
      dV[i] += vx; dV[i + 1] += vy; dV[i + 2] += vz;
      dV[j] -= vx; dV[j + 1] -= vy; dV[j + 2] -= vz;
      if (si) woke[gi] = 1;
      if (sj) woke[gj] = 1;
      nc++;
    }
    for (let g = 0; g < G; g++) {
      if (!touched[g]) continue;
      if (resting[g]) { if (!woke[g]) continue; resting[g] = 0; }
      const h = held[g], b = g * P;
      for (let q = (b + h) * 3, e = (b + cnt[g]) * 3; q < e; q++) V[q] += dV[q];
    }
    st.coupled = nc;
  }

  function step(dt, capsules) {
    const t0ms = nowMs();
    if (dt !== factoredDt) factor(dt);
    xPrev.set(x);
    if (BD) bdStep++;
    nCaps = 0;
    let nsAll = 1;
    if (capsules && capsules.length) {
      for (let c = 0; c < capsules.length && nCaps < MAXC; c++) {
        const k = capsules[c], o = nCaps * 3;
        for (let d = 0; d < 3; d++) { capA0[o + d] = k.a0[d]; capB0[o + d] = k.b0[d]; capA1[o + d] = k.a1[d]; capB1[o + d] = k.b1[d]; }
        const r = k.r;
        capR[nCaps] = r;
        const ax = k.a1[0] - k.a0[0], ay = k.a1[1] - k.a0[1], az = k.a1[2] - k.a0[2];
        const bx = k.b1[0] - k.b0[0], by = k.b1[1] - k.b0[1], bz = k.b1[2] - k.b0[2];
        const ma = Math.sqrt(ax * ax + ay * ay + az * az), mb = Math.sqrt(bx * bx + by * by + bz * bz);
        let ns = Math.ceil(Math.max(ma, mb) / (0.5 * r));
        if (ns < 1) ns = 1; if (ns > 64) ns = 64;
        capNs[nCaps] = ns;
        capMove[nCaps] = Math.max(ma, mb);
        if (ns > nsAll) nsAll = ns;
        const cb = nCaps * 6;
        for (let d = 0; d < 3; d++) {
          capMid[cb + d] = 0.5 * (k.a0[d] + k.a1[d]);
          capMid[cb + 3 + d] = 0.5 * (k.b0[d] + k.b1[d]) - capMid[cb + d];
        }
        capReach[nCaps] = r + 0.5 * Math.max(ma, mb) + HAIR_R + 0.002;
        nCaps++;
      }
    }
    let nSleep = 0;
    st.contacts = 0; st.pins = 0; st.fpResidual = 0; st.segContacts = 0; st.fpItersMax = 0;
    // which guides the pointer can reach this step (and how far along them); a resting guide in reach wakes
    for (let g = 0; g < G; g++) {
      let ns = 1, near = false;
      const h = held[g], b = g * P, n = cnt[g];
      if (nCaps) {
        const grow = gSpeed[g] * dt;
        for (let c = 0; c < nCaps; c++) {
          const cb = c * 6;
          const g3 = g * 3;
          const ax = capMid[cb] - (SHIFT ? 0.5 * (capShift0[g3] + capShift1[g3]) : 0), ay = capMid[cb + 1] - (SHIFT ? 0.5 * (capShift0[g3 + 1] + capShift1[g3 + 1]) : 0), az = capMid[cb + 2] - (SHIFT ? 0.5 * (capShift0[g3 + 2] + capShift1[g3 + 2]) : 0);
          const ux = capMid[cb + 3], uy = capMid[cb + 4], uz = capMid[cb + 5];
          const uu = ux * ux + uy * uy + uz * uz, iu = uu > 1e-18 ? 1 / uu : 0;
          let shMove = 0;
          if (SHIFT) { const qx = capShift1[g3] - capShift0[g3], qy = capShift1[g3 + 1] - capShift0[g3 + 1], qz = capShift1[g3 + 2] - capShift0[g3 + 2]; shMove = Math.sqrt(qx * qx + qy * qy + qz * qz); }
          const R = capReach[c] + 0.5 * shMove + grow + halfSeg[g], R2 = R * R;
          let lo = P, hi = -1;
          for (let i = h; i < n; i++) {
            if (i < TFROM[g]) {   // FB: a count only: the reach includes a point below touchFrom (nothing else changes here)
              const q = (b + i) * 3, wx = X[q] - ax, wy = X[q + 1] - ay, wz = X[q + 2] - az;
              let t = (wx * ux + wy * uy + wz * uz) * iu; if (t < 0) t = 0; else if (t > 1) t = 1;
              const dx = wx - t * ux, dy = wy - t * uy, dz = wz - t * uz;
              if (dx * dx + dy * dy + dz * dz < R2) st.touchCut = (st.touchCut || 0) + 1;
            }
            const q = (b + i) * 3;
            const wx = X[q] - ax, wy = X[q + 1] - ay, wz = X[q + 2] - az;
            let t = (wx * ux + wy * uy + wz * uz) * iu;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            const dx = wx - t * ux, dy = wy - t * uy, dz = wz - t * uz;
            if (dx * dx + dy * dy + dz * dz < R2) { if (i < lo) lo = i; hi = i; }
          }
          if (hi >= 0) {
            if (!near) { rLo[g] = lo; rHi[g] = hi; } else { if (lo < rLo[g]) rLo[g] = lo; if (hi > rHi[g]) rHi[g] = hi; }
            near = true;
            let nsc = capNs[c];
            if (SHIFT && shMove > 0) { nsc = Math.ceil((capMove[c] + shMove) / (0.5 * capR[c])); if (nsc < 1) nsc = 1; if (nsc > 64) nsc = 64; }
            if (nsc > ns) ns = nsc;
          }
        }
        if (near) { if (rLo[g] > h) rLo[g]--; if (rHi[g] < n - 1) rHi[g]++; }
      }
      nearA[g] = near ? 1 : 0; nsA[g] = ns;
      if (BD_PTR === 2 && near) bdLast[g] = bdStep;
      if (near) resting[g] = 0;
    }
    // phase 1: every moving guide's implicit solve. A resting guide's solve would return its rest pose (to ~1e-12 m):
    // with sleep on it is skipped, with sleep off it is run and the snap puts it back exactly (the same state)
    for (let g = 0; g < G; g++) {
      if (resting[g]) {
        if (SLEEP) continue;
        phase1(g, dt);
        const b = g * P;
        for (let q = (b + held[g]) * 3, e = (b + cnt[g]) * 3; q < e; q++) { Y[q] = rest[q]; Z[q] = rest[q]; }
        continue;
      }
      phase1(g, dt);
    }
    // phase 2: the links (between guides) on the predicted positions; a resting guide a link moves is woken
    if (nLinks) {
      const tl = PROF ? nowMs() : 0;
      for (let p = 0; p < LINK_PASSES; p++) linkPass();
      if (PROF) prof[7] += nowMs() - tl;
    }
    // phase 3: contacts, lengths, velocities; the snap
    for (let g = 0; g < G; g++) {
      if (resting[g]) {
        nSleep++;
        if (SLEEP) continue;
        // sleep off: the resting guide's contacts / lengths / velocities are computed from its exact rest pose
        phase3(g, dt, false, 1);
        snap(g);
        continue;
      }
      phase3(g, dt, nearA[g] === 1, nsA[g]);
      if (gStill[g]) snap(g);
    }
    let tp = PROF ? nowMs() : 0;
    if (nPairs && ++coupleStep >= COUPLE_EVERY) { coupleStep = 0; couple(dt * COUPLE_EVERY); }
    if (PROF) { const t = nowMs(); prof[6] += t - tp; tp = t; }
    for (let g = 0; g < G; g++) {
      if (resting[g] && !wasAwake[g]) continue;
      for (let i = g * P * 3, e = (g * P + cnt[g]) * 3; i < e; i++) x[i] = X[i];
      wasAwake[g] = resting[g] ? 0 : 1;
    }
    st.asleep = nSleep;
    st.linksBroken = linksBroken;
    st.iterations = ITER;
    st.sweepsMax = nsAll;
    st.steps++;
    st.msLastStep = nowMs() - t0ms;
  }

  factor(1 / 120);
  reset();
  if (prm.warmup) {
    // compile the hot paths before the first timed step (solver B's warm-up): idle steps with every guide awake,
    // capsules swept sideways through the tail at three heights, a press towards her back, free settling; then rest
    const fwd = cam && cam.forward ? cam.forward : [1, 0, 0], rgt = ref;
    let zlo = Infinity, zhi = -Infinity;
    for (let g = 0; g < G; g++) for (let i = held[g]; i < drawnP; i++) { const z = rest[(g * P + i) * 3 + 2]; if (z < zlo) zlo = z; if (z > zhi) zhi = z; }
    const centreAt = (z) => {
      const c = [0, 0, 0];
      let k = 0;
      for (let g = 0; g < G; g++) for (let i = held[g]; i < drawnP; i++) {
        const q = (g * P + i) * 3;
        if (Math.abs(rest[q + 2] - z) < 0.02) { c[0] += rest[q]; c[1] += rest[q + 1]; c[2] += rest[q + 2]; k++; }
      }
      return k ? c.map((v) => v / k) : [0, 0, z];
    };
    const wc = { a0: [0, 0, 0], b0: [0, 0, 0], a1: [0, 0, 0], b1: [0, 0, 0], r: 0.008 };
    const one = [wc], none = [];
    const at = (c, s, dpt, a, bb) => {
      for (let k = 0; k < 3; k++) { const p = c[k] + s * rgt[k] + dpt * fwd[k]; a[k] = p - 0.05 * fwd[k]; bb[k] = p + 0.025 * fwd[k]; }
    };
    // a small uniform kick so every guide runs awake first
    for (let g = 0; g < G; g++) for (let i = held[g]; i < cnt[g]; i++) V[(g * P + i) * 3] = 0.01;
    for (let k = 0; k < 120; k++) step(1 / 120, none);
    const passes = [[0.25, 1.5], [0.55, 3], [0.85, 4]];
    for (const [fz, v] of passes) {
      const c = centreAt(zhi - fz * (zhi - zlo));
      const nn = Math.max(2, Math.round((0.26 / v) * 120));
      for (let k = 0; k < nn; k++) {
        at(c, -0.13 + (0.26 * k) / nn, 0, wc.a0, wc.b0); at(c, -0.13 + (0.26 * (k + 1)) / nn, 0, wc.a1, wc.b1);
        step(1 / 120, one);
      }
      for (let k = 0; k < 60; k++) step(1 / 120, none);
    }
    {
      const c = centreAt(zhi - 0.6 * (zhi - zlo));
      for (let k = 0; k < 60; k++) { at(c, 0, -0.03 + (0.08 * k) / 60, wc.a0, wc.b0); at(c, 0, -0.03 + (0.08 * (k + 1)) / 60, wc.a1, wc.b1); step(1 / 120, one); }
    }
    for (let k = 0; k < 240; k++) step(1 / 120, none);
    reset();
  }

  return {
    name: `combined1 (solver_impl + fast2 + contact switches + limit fix + capsule shift; couple ${prm.couple}/s ${nPairs} pairs; links ${prm.link} x ${nLinks})`,
    x,
    xPrev,
    params: prm,
    step,
    capShift0, capShift1,
    setShift(on) { SHIFT = !!on; if (!SHIFT) { capShift0.fill(0); capShift1.fill(0); } },
    reset,
    pairs: nPairs,
    info: { maxPreTurnRad: maxPreTurn, segRestMinMm: segRestMin * 1e3, maxHalfSegMm: maxHalf * 1e3 },
    stats() {
      st.restingOf = resting;
      if (PROF) {
        st.profile = { solve: prof[0], pointer: prof[1], static: prof[2], pins: prof[3], project: prof[4], velocity: prof[5], couple: prof[6], links: prof[7] };
      }
      return st;
    },
    // debug: add a velocity to every free point (fn(g, j) -> [vx, vy, vz]); wakes every guide
    _kick(fn) {
      for (let g = 0; g < G; g++) {
        resting[g] = 0;
        for (let i = held[g]; i < cnt[g]; i++) {
          const v = fn(g, i), q = (g * P + i) * 3;
          if (!v) continue;
          V[q] += v[0]; V[q + 1] += v[1]; V[q + 2] += v[2];
        }
      }
    },
    _proj(g, Yarr, carr) {
      const b = g * P;
      for (let i = 0; i < Yarr.length; i++) Y[b * 3 + i] = Yarr[i];
      for (let i = 0; i < carr.length; i++) contact[b + i] = carr[i];
      const h0 = st.fpItersMax; st.fpItersMax = 0;
      projectLengths(g); const r = plOut[0];
      const out = { resid: r, it: st.fpItersMax, Y: Array.from(Y.subarray(b * 3, b * 3 + Yarr.length)) };
      st.fpItersMax = h0;
      return out;
    },
    _state: () => ({ preTurn, X, V, mass, L0, Tn, kT, wJ, cnt, held, rest, resting, fpLog, fpEntry, contact, LBR, dbgLog }),
    // the largest |x - rest| (m) after one step from rest with no input (before the snap): the inverse-statics check
    restResidual() {
      const save = X.slice(), saveV = V.slice();
      X.set(rest); V.fill(0);
      let worst = 0;
      for (let g = 0; g < G; g++) {
        phase1(g, 1 / 120);
        phase3(g, 1 / 120, false, 1);
        const h = held[g], b = g * P;
        for (let i = h; i < cnt[g]; i++) {
          const q = (b + i) * 3;
          const d = Math.abs(X[q] - rest[q]) + Math.abs(X[q + 1] - rest[q + 1]) + Math.abs(X[q + 2] - rest[q + 2]);
          if (d > worst) worst = d;
        }
      }
      X.set(save); V.set(saveV);
      return worst;
    },
  };
}
