// zh_knit.mjs: ZH COPY of zd_knit/zd_knit.mjs (sha256 in zh_pull/copies.json), LEGWEAR_PLAN ZH step 2: the two Node imports and loadPrep / writeRun removed, the pointer imported from ../zd_knit/zd_pointer.mjs; nothing else changed.
// zd_knit.mjs: ZD COPY of za_knit/za_knit.mjs (sha256 32b3de0ac7a47d3c..., zd_knit/copies.json), LEGWEAR_PLAN ZD step 4. The fabric's
// constants, the patch (18 mm, held fully within 9 mm), the contact, the release and the two speed-ups are ZA's, unchanged. Added:
//  * TETHERS to the pinned border (the idea of long-range attachments: T.-Y. Kim, N. Chentanez, M. Mueller-Fischer, "Long Range
//    Attachments - A Method to Simulate Inextensible Clothing in Computer Games", SCA 2012; written from the idea, no code copied): a
//    node may not be further from a pinned node than 1.5 times the shortest path over the fabric between them at rest (the table:
//    tools/zd_tether.py -> tethers.json, given as opts.tethers {i, p, r}). tetherPass() puts a node beyond a tether back on its
//    sphere: after every limit pass inside the constraint passes, and once after the final limit passes, before the end-of-sub-step
//    contact. A node at its rest bits (u exactly 0) or of weight 0 is skipped; a node a tether moves is marked as moved (act = 1), so
//    the skip of what is at rest stays exact. this.tethHits counts the corrections.
//  * runTrack() hands the solver the patch's move X (zd_pointer.patchMove through the driver, n = the grip point's N0 at the pose made
//    unit length), not the drag D; the leash and the letting go are measured on D. Each row carries the tether corrections of its
//    frame and the move's lift (X.n) and slide (|X - (X.n) n|) in mm. With no tethers given and no normals the module steps as ZA's.
// Nothing else changed. ZA's header follows.
// za_knit.mjs: the live legwear layer's cloth solver (LEGWEAR_PLAN.md, unit ZA). One module, no dependency, deterministic.
// ZA COPY of yb_knit/yb_knit.mjs (sha256 6e1d4bbaa0f4ea5d..., za_knit/copies.json). The fabric's constants are YB's, unchanged
// (K_WALE, K_COURSE, K_SHEAR, K_BEND, LIMIT, K_LIMIT, JAM, MU_S, MU_K, CONTACT_MARGIN, SUB, ITERS, LIMIT_FINAL); what ZA adds:
//  * the grip is a PATCH (ZA step 4, rulings 15 and 23): gripPatch() holds the nodes within GRIP_R = 18 mm of the grip point at rest
//    (A1 rest, the grid's rest_A1: the same set at every pose), each toward its own rest position at the pose moved by the drag, with
//    weight 1 within GRIP_FULL = 9 mm and smoothstep((GRIP_R - r) / (GRIP_R - GRIP_FULL)) between (0 at GRIP_R, not held). The
//    weight enters as YB's: a held node is a compliant constraint |x - target| with stiffness K_GRIP x weight (compliance
//    1 / (K_GRIP w h^2)), so it follows softly. No lift (ruling 26). The leash and the letting go are YB's.
//  * (a) the contact inside the constraint passes has no search: each node's contact plane (the collider's closest point q and its
//    interpolated normal n, found once per sub-step the first time the node needs it, with the offset o that makes (x - q).n + o
//    equal the node's exact signed distance where the plane was found) stands for the collider in the passes. The contact at the end
//    of every sub-step (with friction, and the second push) is YB's exact search, unchanged: it alone decides where a node ends.
//  * (b) only what is disturbed is solved: a node is ACTIVE in a sub-step if its displacement or its displacement at the sub-step's
//    start is not exactly zero, or once a constraint has moved it. A constraint whose two nodes are inactive is skipped (its C, its
//    damping term and its multiplier are exactly zero, so YB's code would change nothing: the result is the same bits), and so is the
//    in-pass contact of an inactive node. A limit or jam test first compares squared lengths (no square root unless the edge is
//    outside [JAM, LIMIT] of its rest), which can differ from YB's only for an edge within one rounding step of a bound.
//  * the release (ZA step 7): TAU_KV and DAMP are the two damping constants; their values here are ZA's tuned ones (see K).
//  * runTrack(): the solver driven by a pointer track (za_pointer.mjs's driver).
// YB's header follows.
// yb_knit.mjs: the legwear pilot's cloth solver (LEGWEAR_PLAN.md, unit YB). One module, no dependency, deterministic.
//
// Own code, written from the published method: position-based dynamics with compliant constraints (XPBD: M. Macklin, M. Mueller,
// N. Chentanez, "XPBD: Position-Based Simulation of Compliant Constrained Dynamics", MIG 2016), stepped as "small steps" (M. Macklin
// et al., "Small Steps in Physics Simulation", SCA 2019: many sub-steps, one constraint pass each, multipliers reset every sub-step),
// with position-level contact friction as in M. Macklin et al., "Unified Particle Physics for Real-Time Applications" (2014). No library,
// no code copied, nothing downloaded.
//
// Each constraint C(x) = 0 (or C(x) >= 0) is solved for its multiplier: dlambda = -C / (sum_i w_i |grad_i C|^2 + alpha / h^2), with
// w_i = 1 / m_i and alpha = 1 / k the compliance (k in N/m), so the stiffness does not depend on the step.
//
// State: the displacement u of every node from its rest at the pose (A1 metres, float64), so that a node with u === 0 is at its rest
// bits; positions are X0 + u, and edge vectors are (X0_j - X0_i) + (u_j - u_i), so that with u = 0 every constraint reads exactly its
// rest value and nothing moves (YB1).
//
// Inputs: work/prep_<pose>.bin + .json (tools/yb_prep.py). Outputs per frame: the grid displacement (float32, nodes x 3), the stretch
// per cell (float32, the larger principal stretch of the cell against its rest), awake or asleep.
import { driver, gripPixels } from "../zd_knit/zd_pointer.mjs";   // ZD

// ------------------------------------------------------------------------------------------------ constants (and why)
export const K = {
  FPS: 60,              // the page's frame rate; a case's times are frames at 60 a second (LEGWEAR_PLAN step 3)
  SUB: 4,               // sub-steps a frame (h = 1/240 s): a drag moves the grip about 1 mm a frame, a quarter of that a sub-step
  ITERS: 10,            // constraint passes a sub-step, multipliers accumulated (XPBD), so the knit's steady state honours its
                        //   stiffnesses; with one pass a sub-step and the multipliers reset (Small Steps) every constraint of this
                        //   stiff, nearly massless knit acts as a projection and their ratios are lost (seen in a first run)
  K_WALE: 200,          // N/m, an edge along the leg (a wale). A thick knit's initial tensile stiffness is of the order of 100 to 300 N
                        //   per metre of width; an edge of length L stands for a strip about L wide, so k ~ E * width / L ~ E
  K_COURSE: 120,        // N/m, an edge round the leg (a course): "round the leg gives a little more than along it" (plan step 2)
  K_SHEAR: 20,          // N/m, both diagonals of each cell: a knit shears far more easily than it stretches
  K_BEND: 10,           // N/m, a distance two cells apart along a course or a wale: resists the fold's curvature, so folds are broad
                        //   (a fold narrower than about two cells, 12 mm, would need these to shorten by more than the stretch allows)
  LIMIT: 1.5,           // beyond this stretch an edge (course, wale, diagonal) stiffens sharply, so the fabric never reads as rubber
  K_LIMIT: 1e6,         // N/m, the limit's stiffness: 5000 times the wale's; solved last in every pass, so that the limit wins
                        //   over the grip (the grip then lags the pointer instead of the knit over-stretching)
  LIMIT_FINAL: 4,       // passes of the limit alone at the end of every sub-step, before the contact
  CONTACT_IN_PASS: 1,   // the contact (positions) inside every constraint pass as well as at the end with friction
  JAM: 0.7,             // the other side of the limit: a knit's yarns jam, so an edge (course, wale, diagonal) does not shorten below
                        //   0.7 of its rest (a diagonal at 0.7 is a shear of about 31 degrees, near a knit's jamming angle); the knit
                        //   then folds out of its surface instead (a first run, dragged along the leg, crushed wales to 0.13)
  TAU_KV: 0.03,         // ZA step 7: 0.06 -> 0.03 s (tried on W1-W4: 0.06/20 took 17 to 42 frames from release to within 1 mm, 0.03/20
                        //   7 to 10, 0.015/20 5 to 8 with 12 to 16 mm a frame, 0.01/30 3 to 4 with 15 to 20 mm a frame (a snap), DAMP 40 slowed
                        //   it to 14 to 50; dev/k/, logs dev_*). YB's words follow:
                        // s: the knit's own (viscous) recovery time, k * TAU_KV its damping (Kelvin-Voigt), applied to the stretch,
                        //   shear and bending constraints with XPBD's constraint damping (the XPBD paper, its damping term:
                        //   gamma = alpha * beta / h = TAU_KV / h). A thick knit with its own tiny mass would spring back inside one
                        //   frame (27 mm in one frame in a first run without it: a pop); with it the release decays over a few frames
  K_GRIP: 100,          // N/m at the grip's centre, times its falloff: the gripped nodes follow the target softly (a finger's hold)
  GRIP_R: 0.018,        // ZA: m, the patch: the nodes within 18 mm of the grip point at rest are held (ZA step 4, ruling 23; YB: 8 mm)
  GRIP_FULL: 0.009,     // ZA: m, held fully (weight 1) within 9 mm: the grip node and its eight neighbours (the grid is 6 mm)
  PLANE_CONTACT: 1,     // ZA (a): the in-pass contact against each node's plane found once a sub-step (0: YB's search in every pass)
  PLANE_REUSE: 1,       // ZA (a): the plane of a node is the one its exact end-of-sub-step search found (no search of its own)
  ACTIVE_EPS: 0,        // ZA (b), thresholded: m a sub-step; 0 = off (only exact rest bits are skipped); see frozenWeights()
  ACTIVE_RINGS: 2,      // ZA (b), thresholded: hops over the constraints by which the disturbed set is grown
  ACTIVE_SKIP: 1,       // ZA (b): constraints and contacts of nodes that are exactly at rest skipped (0: every constraint every pass)
  LEASH: 0.030,         // m: the grip lets go when the pointer is more than 30 mm (17 px) from where it gripped (decision 4)
  LIFT_K: 0.35,         // the optional lift along the outward normal: 0.35 times the drag's length (plan step 2)
  LIFT_MAX: 0.010,      // m, at most 10 mm
  CONTACT_MARGIN: 0.00019, // m: a node stays at least its rest clearance less 0.19 mm outside the collider: the plan's step 2 asks
                        //   for 0.2 mm; round 1 used exactly 0.2 mm and the nodes then sat 0.3 um past it once stored as float32
                        //   (YB repair, round 2): 10 um of room for the rounding, stricter than the plan, never looser
  MU_S: 0.6,            // static friction, knit on the leg (an estimate for a knit on skin: 0.4 to 0.8)
  MU_K: 0.4,            // kinetic friction
  DAMP: 20,             // 1/s: the velocity decays as exp(-DAMP t), a time constant of 50 ms (3 frames): the knit settles in
                        //   a few frames, as a tight stocking does, with no ringing
  SETTLE_MM: 0.05,      // after a release: every node moved less than 0.05 mm a frame ...
  SETTLE_FRAMES: 10,    // ... for 10 frames, then the remaining displacement is faded to exactly zero
  FADE_STEP_MM: 0.19,   // the fade's largest step a frame (under the plan's 0.2 mm, with room for rounding)
  MAX_FRAMES: 300,      // a case runs until asleep, at most 300 frames
  SEARCH: 1,            // collider lookup: the cell the node's (s, t) falls in and this many cells round it
};

// ------------------------------------------------------------------------------------------------ input

// ------------------------------------------------------------------------------------------------ geometry helpers
// closest point on triangle (a, b, c) to p, by Voronoi regions; returns barycentric (wa, wb, wc) into out
function closestBary(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, out) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = 1; out[1] = 0; out[2] = 0; return; }
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = 0; out[1] = 1; out[2] = 0; return; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); out[0] = 1 - v; out[1] = v; out[2] = 0; return; }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = 0; out[1] = 0; out[2] = 1; return; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); out[0] = 1 - w; out[1] = 0; out[2] = w; return; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); out[0] = 0; out[1] = 1 - w; out[2] = w; return;
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den, w = vc * den;
  out[0] = 1 - v - w; out[1] = v; out[2] = w;
}

// ------------------------------------------------------------------------------------------------ the solver
// A constraint may only move past operations that touch neither endpoint.
// Compute a level from both endpoints, then stably group independent operations.
// The original constraint number indexes lambda. No sum is reordered at any node.
function scheduleSolver(fixed,n) {
  const {ci,c}=fixed, count=ci.length/3
  const next=new Uint32Array(n*3), levels=new Uint32Array(count)
  let depth=0
  for(let p=0;p<count;p++){
    const i=ci[p*3],j=ci[p*3+1]
    const level=Math.max(next[i],next[j])
    levels[p]=level
    depth=Math.max(depth,level+1)
    next[i]=next[j]=level+1
  }
  const start=new Uint32Array(depth+1)
  for(let p=0;p<count;p++)start[levels[p]+1]++
  for(let i=1;i<=depth;i++)start[i]+=start[i-1]
  const ids=new Int32Array(ci.length), rows=new Float64Array(c.length)
  for(let p=0;p<count;p++){
    const slot=start[levels[p]]++
    for(let a=0;a<3;a++)ids[slot*3+a]=ci[p*3+a]
    for(let a=0;a<8;a++)rows[slot*8+a]=c[p*8+a]
  }
  fixed.ci=ids;fixed.c=rows
  fixed.sweeps=depth
}

// Optional ordered Float64 solver. Generated by variants/solver-f64.mjs.
// Exactly two exports, no imported functions and one private WebAssembly memory.
// SHA256 e8579b6f97abb3d42a765e587c1e5136cb3bbe97ac1c3f5cc6bb5c9f42e9b171. The JS implementation below is also the fallback.
let fixedModule;
function enableOrderedKernel(kn) {
  if (typeof WebAssembly === "undefined" || fixedModule === null) return;
  if (!fixedModule) {
    const binary = new Uint8Array([
    0,97,115,109,1,0,0,0,1,19,2,96,7,127,127,127,127,127,127,124,0,96,4,127,127,127,127,1,127,2,10,1,
    1,109,3,109,101,109,2,0,1,3,3,2,0,1,7,16,2,4,115,116,101,112,0,0,5,108,105,109,105,116,0,1,
    10,154,7,2,249,3,2,8,127,20,124,2,64,3,64,32,1,32,2,79,13,1,2,64,32,1,40,2,0,33,7,32,
    1,40,2,4,33,8,32,0,32,7,65,3,116,106,33,9,32,0,32,8,65,3,116,106,33,10,32,9,43,3,0,33,
    15,32,10,43,3,0,33,18,32,3,43,3,0,32,18,32,15,161,160,33,21,32,9,43,3,8,33,16,32,10,43,3,
    8,33,19,32,3,43,3,8,32,19,32,16,161,160,33,22,32,9,43,3,16,33,17,32,10,43,3,16,33,20,32,3,
    43,3,16,32,20,32,17,161,160,33,23,32,21,32,21,162,32,22,32,22,162,160,32,23,32,23,162,160,33,24,32,24,
    159,33,25,32,25,68,0,0,0,0,0,0,0,0,97,13,0,32,21,32,25,163,33,26,32,22,32,25,163,33,27,32,
    23,32,25,163,33,28,32,25,32,3,43,3,24,161,33,32,32,4,32,7,65,3,116,106,33,11,32,4,32,8,65,3,
    116,106,33,12,32,26,32,18,32,12,43,3,0,161,32,15,32,11,43,3,0,161,161,162,32,27,32,19,32,12,43,3,
    8,161,32,16,32,11,43,3,8,161,161,162,160,32,28,32,20,32,12,43,3,16,161,32,17,32,11,43,3,16,161,161,
    162,160,33,33,32,1,40,2,8,33,13,32,5,32,13,65,3,116,106,33,14,32,14,43,3,0,33,34,32,32,68,0,
    0,0,0,0,0,0,0,97,32,33,68,0,0,0,0,0,0,0,0,97,113,32,34,68,0,0,0,0,0,0,0,0,
    97,113,13,0,32,32,154,32,3,43,3,32,32,34,162,161,32,6,32,33,162,161,32,3,43,3,56,163,33,29,32,14,
    32,34,32,29,160,57,3,0,32,3,43,3,40,32,29,162,33,30,32,3,43,3,48,32,29,162,33,31,32,9,32,15,
    32,30,32,26,162,161,57,3,0,32,10,32,18,32,31,32,26,162,160,57,3,0,32,9,32,16,32,30,32,27,162,161,
    57,3,8,32,10,32,19,32,31,32,27,162,160,57,3,8,32,9,32,17,32,30,32,28,162,161,57,3,16,32,10,32,
    20,32,31,32,28,162,160,57,3,16,11,32,1,65,12,106,33,1,32,3,65,192,0,106,33,3,12,0,11,11,11,156,
    3,2,5,127,18,124,2,64,3,64,32,1,32,2,79,13,1,2,64,32,1,40,2,0,33,4,32,1,40,2,4,33,
    5,32,0,32,4,65,3,116,106,33,6,32,0,32,5,65,3,116,106,33,7,32,6,43,3,0,33,9,32,7,43,3,
    0,33,12,32,3,43,3,0,32,12,32,9,161,160,33,15,32,6,43,3,8,33,10,32,7,43,3,8,33,13,32,3,
    43,3,8,32,13,32,10,161,160,33,16,32,6,43,3,16,33,11,32,7,43,3,16,33,14,32,3,43,3,16,32,14,
    32,11,161,160,33,17,32,15,32,15,162,32,16,32,16,162,160,32,17,32,17,162,160,33,18,32,18,32,3,43,3,24,
    101,32,18,32,3,43,3,32,102,113,13,0,32,18,159,33,19,32,19,32,3,43,3,40,100,4,124,32,19,32,3,43,
    3,40,161,5,32,19,32,3,43,3,48,99,4,124,32,19,32,3,43,3,48,161,5,68,0,0,0,0,0,0,0,0,
    11,11,33,26,32,26,68,0,0,0,0,0,0,0,0,97,13,0,32,19,68,0,0,0,0,0,0,0,0,97,13,0,
    32,26,154,32,3,43,3,72,163,33,23,32,15,32,19,163,33,20,32,16,32,19,163,33,21,32,17,32,19,163,33,22,
    32,3,43,3,56,32,23,162,33,24,32,3,43,3,64,32,23,162,33,25,32,6,32,9,32,24,32,20,162,161,57,3,
    0,32,7,32,12,32,25,32,20,162,160,57,3,0,32,6,32,10,32,24,32,21,162,161,57,3,8,32,7,32,13,32,
    25,32,21,162,160,57,3,8,32,6,32,11,32,24,32,22,162,161,57,3,16,32,7,32,14,32,25,32,22,162,160,57,
    3,16,65,1,33,8,11,32,1,65,12,106,33,1,32,3,65,208,0,106,33,3,12,0,11,11,32,8,11
    ]);
    try { fixedModule = new WebAssembly.Module(binary); }
    catch { fixedModule=null; return; }  // Some page security policies disable compilation.
  }
  const fixed=kn.fixed;
  const limits=new Float64Array(fixed.l.length*2);
  for(let p=0,k=0;p<fixed.li.length;p+=3,k+=10) {
    const c=fixed.li[p+2],wi=kn.w[kn.ci[2*c]],wj=kn.w[kn.ci[2*c+1]],L=kn.cf[6*c+3];
    for(let j=0;j<5;j++)limits[k+j]=fixed.l[k/2+j];
    limits[k+5]=kn.k.LIMIT*L; limits[k+6]=kn.k.JAM*L;
    limits[k+7]=wi; limits[k+8]=wj; limits[k+9]=wi+wj+kn.cf[6*c+5];
  }
  const fields=[kn.u, kn.uStart, kn.lam, fixed.c, fixed.ci, fixed.li, limits];
  const stride=a=>Math.ceil(a.byteLength/8)*8;
  const size=fields.reduce((n,a)=>n+stride(a),0);
  if (!size || size>0x7fffffff) return;
  let mem;
  try { mem=new WebAssembly.Memory({initial:Math.ceil(size/65536)}); }
  catch(e){ if(e instanceof RangeError)return; throw e; }
  const kernel=new WebAssembly.Instance(fixedModule,{m:{mem}}).exports;
  let at=0;
  const place=x=>{
    const y=new x.constructor(mem.buffer,at,x.length);
    y.set(x); at+=stride(x); return y;
  };
  // State stays in place across iterations. Only separately allocated drawing arrays
  // are ever transferred to the main thread. Each fabric instance has its own memory.
  [kn.u,kn.uStart,kn.lam,fixed.c,fixed.ci,fixed.li,fixed.limits]=fields.map(place);
  fixed.kernel=kernel;
}

export class Knit {
  constructor(prep, opts = {}) {
    const { meta, A } = prep;
    this.meta = meta;
    this.A = A;
    this.k = Object.assign({}, K, opts.constants || {});
    const n = this.n = A.X0.length / 3;
    this.X0 = A.X0;
    this.N0 = A.N0;
    this.w = new Float64Array(n);
    for (let i = 0; i < n; i++) this.w[i] = A.pinned[i] ? 0 : 1 / A.mass[i];
    this.u = new Float64Array(3 * n);
    this.uStart = new Float64Array(3 * n);
    this.uFrame = new Float64Array(3 * n);
    this.v = new Float64Array(3 * n);
    this.h = 1 / (this.k.FPS * this.k.SUB);
    // distance constraints: [i, j, E0x, E0y, E0z, L0, alphaTilde, limitAlphaTilde (or -1)]
    const h2 = this.h * this.h;
    const cons = [];
    const add = (E, kk, limit) => {
      for (let e = 0; e < E.length / 2; e++) {
        const i = E[2 * e], j = E[2 * e + 1];
        const ex = this.X0[3 * j] - this.X0[3 * i], ey = this.X0[3 * j + 1] - this.X0[3 * i + 1], ez = this.X0[3 * j + 2] - this.X0[3 * i + 2];
        const L0 = Math.sqrt(ex * ex + ey * ey + ez * ez);
        cons.push([i, j, ex, ey, ez, L0, 1 / (kk * h2), limit ? 1 / (this.k.K_LIMIT * h2) : -1]);
      }
    };
    add(A.wale, this.k.K_WALE, true);
    add(A.course, this.k.K_COURSE, true);
    add(A.shear, this.k.K_SHEAR, true);
    add(A.bendw, this.k.K_BEND, false);
    add(A.bendc, this.k.K_BEND, false);
    this.nc = cons.length;
    this.ci = new Int32Array(2 * this.nc);
    this.cf = new Float64Array(6 * this.nc);
    for (let c = 0; c < this.nc; c++) {
      const r = cons[c];
      this.ci[2 * c] = r[0]; this.ci[2 * c + 1] = r[1];
      for (let q = 0; q < 6; q++) this.cf[6 * c + q] = r[2 + q];
    }
    this.gamma = this.k.TAU_KV / this.h;   // XPBD constraint damping: gamma = alpha beta / h with beta = k TAU_KV
    this.lam = new Float64Array(this.nc);
    this.lamG = new Float64Array(0);
    // ZA: squared bounds of the limit and the jam per constraint (a limited constraint only), the active flags, the contact planes
    this.hi2 = new Float64Array(this.nc);
    this.lo2 = new Float64Array(this.nc);
    for (let c = 0; c < this.nc; c++) {
      const L0c = this.cf[6 * c + 3];
      this.hi2[c] = (this.k.LIMIT * L0c) * (this.k.LIMIT * L0c);
      this.lo2[c] = (this.k.JAM * L0c) * (this.k.JAM * L0c);
    }
    this.limIdx = Int32Array.from([...Array(this.nc).keys()].filter((c) => this.cf[6 * c + 5] >= 0));   // the limited constraints, in order
    // Compact only permanently immobile pairs. Preserve the Gauss-Seidel order.
    const ci3=[], constants=[], locks=[], lockValues=[];
    for(let c=0;c<this.nc;c++){
      const i=this.ci[2*c], j=this.ci[2*c+1], wi=this.w[i], wj=this.w[j], ws=wi+wj;
      if(ws===0) continue;
      const o=6*c, cf=this.cf;
      ci3.push(i*3,j*3,c);
      constants.push(cf[o],cf[o+1],cf[o+2],cf[o+3],cf[o+4],wi,wj,(1+this.gamma)*ws+cf[o+4]);
      if(cf[o+5]>=0){
        locks.push(i*3,j*3,c);
        lockValues.push(cf[o],cf[o+1],cf[o+2],this.hi2[c],this.lo2[c]);
      }
    }
    this.fixed={ci:Int32Array.from(ci3),c:Float64Array.from(constants),li:Int32Array.from(locks),l:Float64Array.from(lockValues)};
    scheduleSolver(this.fixed,n);
    // The existing Electron scripts use JS. The local Node comparison explicitly
    // opts in to the WebAssembly kernel. Never request compilation by default.
    if (opts.useWasm === true) enableOrderedKernel(this);
    this.act = new Uint8Array(n);
    this.pq = new Float64Array(3 * n);     // the plane's point
    this.pnv = new Float64Array(3 * n);    // its normal
    this.po = new Float64Array(n);         // its offset
    this.pst = new Int32Array(n);          // the sub-step it was found in (0 = never)
    this.stamp = 0;
    this.stats = { substeps: 0, cons_done: 0, cons_skipped: 0, plane_finds: 0, exact_finds: 0 };
    // the collider, bucketed by lattice cell
    const L = meta.lattice;
    this.L = L;
    this.nrow = L.I1 - L.I0 + 1;
    this.CX = Float64Array.from(A.CX);          // may be dimpled (S8): a copy
    this.CX0 = A.CX;
    this.CN = A.CN;
    this.CT = A.CT;
    const nT = A.CT.length / 3, nB = this.nrow * L.NT;
    this.bStart = new Int32Array(nB + 1);
    for (let t = 0; t < nT; t++) this.bStart[A.CTrc[2 * t] * L.NT + A.CTrc[2 * t + 1] + 1]++;
    for (let b = 0; b < nB; b++) this.bStart[b + 1] += this.bStart[b];
    this.bTri = new Int32Array(nT);
    const fill = Int32Array.from(this.bStart.subarray(0, nB));
    for (let t = 0; t < nT; t++) this.bTri[fill[A.CTrc[2 * t] * L.NT + A.CTrc[2 * t + 1]]++] = t;
    this.fr = meta.frame;
    // Build the search bin order once. Include the extra query rows just
    // outside the lattice that can still reach its first or last row.
    const Sdist=this.k.SEARCH, edge=2*Sdist+1, stride=edge*edge;
    this.gridStride=stride;
    this.visit=new Int32Array((this.nrow+Sdist*2)*L.NT*stride);
    this.visitRank=new Int32Array(this.visit.length);
    this.visit.fill(-1);
    for(let row=-Sdist;row<this.nrow+Sdist;row++)for(let col=0;col<L.NT;col++){
      let v=((row+Sdist)*L.NT+col)*stride;
      for(let layer=0;layer<=Sdist;layer++) {
        for(let dr=-Sdist;dr<=Sdist;dr++)for(let dc=-Sdist;dc<=Sdist;dc++){
          if(Math.max(Math.abs(dr),Math.abs(dc))!==layer)continue;
          const r=row+dr;
          if(r<0||r>=this.nrow)continue;
          const key=r*L.NT+((col+dc)%L.NT+L.NT)%L.NT;
          if(this.bStart[key]===this.bStart[key+1])continue;
          this.visit[v]=key;
          this.visitRank[v++]=(dr+Sdist)*edge+dc+Sdist;
        }
      }
    }
    this.witness=new Float64Array(n*6);
    this.cellBox=new Float64Array(nB*6);
    this.updateBoxes();
    this.bary = new Float64Array(3);
    this.cq = new Float64Array(7);   // closest: d (signed), qx, qy, qz, nx, ny, nz
    // each node's rest clearance (the same function, u = 0): the contact keeps it at least this less 0.2 mm
    this.dRest = new Float64Array(n);
    this.dMin = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (this.w[i] === 0) continue;
      this.closest(this.X0[3 * i], this.X0[3 * i + 1], this.X0[3 * i + 2]);
      this.dRest[i] = this.cq[0];
      this.dMin[i] = this.cq[0] - this.k.CONTACT_MARGIN;
    }
    // cells: rest 2D frames for the stretch
    const C = A.cells, nC = C.length / 4;
    this.nCells = nC;
    this.cellA0 = new Float64Array(3 * nC);   // inverse of the rest 2x2 upper-triangular [[a, b], [0, c]]: (1/a, -b/(a c), 1/c)
    for (let c = 0; c < nC; c++) {
      const g = this.cellVecs(c, true);
      const la = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
      const ex = g[0] / la, ey = g[1] / la, ez = g[2] / la;
      const bd = g[3] * ex + g[4] * ey + g[5] * ez;
      const fx = g[3] - bd * ex, fy = g[4] - bd * ey, fz = g[5] - bd * ez;
      const lf = Math.sqrt(fx * fx + fy * fy + fz * fz);
      this.cellA0[3 * c] = 1 / la;
      this.cellA0[3 * c + 1] = -bd / (la * lf);
      this.cellA0[3 * c + 2] = 1 / lf;
    }
    this.grip = null;
    this.press = null;
    this.asleep = true;
    // ZD: the tethers to the pinned border ({i, p, r}: node, pinned node, the sphere's radius = 1.5 x the rest path), or none
    this.teth = null;
    this.tethHits = 0;
    if (opts.tethers) {
      const T = opts.tethers;
      this.teth = { n: T.i.length, i: Int32Array.from(T.i), p: Int32Array.from(T.p), r: Float64Array.from(T.r) };
      const anchors=Int32Array.from(new Set(T.p)), offset=[0], limit=[];
      const rest=this.X0;
      let margin=Infinity;
      for(let k=0;k<T.i.length;k++) {
        const i=3*T.i[k],p=3*T.p[k];
        const x=rest[i]-rest[p],y=rest[i+1]-rest[p+1],z=rest[i+2]-rest[p+2];
        margin=Math.min(margin,T.r[k]-Math.sqrt(x*x+y*y+z*z));
        if (k+1===T.i.length || T.i[k]!==T.i[k+1]) {
          offset.push(k+1);
          limit.push(Math.max(0,margin-1e-9)**2);
          margin=Infinity;
        }
      }
      const endpoints=new Set(anchors);
      this.tetherExtents={anchors,offset:Int32Array.from(offset),limit:Float64Array.from(limit), disjoint:!T.i.some(i=>endpoints.has(i))};
    }
  }

  // ZD: every tether of a node that is not at its rest bits: a node further from its pinned node than the tether's length is put back
  // on the tether's sphere (straight toward the pinned node) and marked as moved
  tetherPass(w, act) {
    const T = this.teth;
    if (!T) return;
    const {i:ti,p:tp,r:tr}=T, u=this.u, X0=this.X0;
    const E=this.tetherExtents;
    if (!E.disjoint) return this.tetherReference(w, act);
    for (let q=0;q<E.anchors.length;q++) {
      const a=3*E.anchors[q];
      if (u[a]!==0 || u[a+1]!==0 || u[a+2]!==0) return this.tetherReference(w,act);
    }
    for(let g=0;g<E.limit.length;g++) {
      const start=E.offset[g], end=E.offset[g+1], i=ti[start];
      if (w[i]===0) continue;
      let x=u[3*i], y=u[3*i+1], z=u[3*i+2];
      if (x===0 && y===0 && z===0) continue;
      // Triangle inequality. Below this radius every constraint is satisfied.
      if (x*x+y*y+z*z < E.limit[g]) continue;
      for (let t=start;t<end;t++) {
        const p=tp[t];
        const dx=X0[3*i]-X0[3*p]+x-u[3*p], dy=X0[3*i+1]-X0[3*p+1]+y-u[3*p+1];
        const dz=X0[3*i+2]-X0[3*p+2]+z-u[3*p+2];
        const d2=dx*dx+dy*dy+dz*dz, r=tr[t];
        if (d2<=r*r) continue;
        const s=1-r/Math.sqrt(d2);
        x-=s*dx; y-=s*dy; z-=s*dz;
        u[3*i]=x; u[3*i+1]=y; u[3*i+2]=z;
        act[i]=1;
        this.tethHits++;
        if (x===0 && y===0 && z===0) break;
        if (x*x+y*y+z*z < E.limit[g]) break;
      }
    }
  }
  tetherReference(w, act) {
    const T = this.teth;
    if (!T) return;
    const u = this.u, X0 = this.X0, ti = T.i, tp = T.p, tr = T.r;
    for (let t = 0; t < T.n; t++) {
      const i = ti[t];
      if (w[i] === 0) continue;
      if (u[3 * i] === 0 && u[3 * i + 1] === 0 && u[3 * i + 2] === 0) continue;
      const p = tp[t];
      const dx = X0[3 * i] - X0[3 * p] + u[3 * i] - u[3 * p], dy = X0[3 * i + 1] - X0[3 * p + 1] + u[3 * i + 1] - u[3 * p + 1];
      const dz = X0[3 * i + 2] - X0[3 * p + 2] + u[3 * i + 2] - u[3 * p + 2];
      const d2 = dx * dx + dy * dy + dz * dz, r = tr[t];
      if (d2 <= r * r) continue;
      const s = 1 - r / Math.sqrt(d2);
      u[3 * i] -= s * dx; u[3 * i + 1] -= s * dy; u[3 * i + 2] -= s * dz;
      act[i] = 1;
      this.tethHits++;
    }
  }

  cellVecs(c, rest) {
    const C = this.A.cells, X = this.X0, u = this.u;
    const q = [C[4 * c], C[4 * c + 1], C[4 * c + 2], C[4 * c + 3]];
    const P = (k, d) => X[3 * q[k] + d] + (rest ? 0 : u[3 * q[k] + d]);
    const a = [0, 1, 2].map((d) => 0.5 * ((P(1, d) - P(0, d)) + (P(2, d) - P(3, d))));
    const b = [0, 1, 2].map((d) => 0.5 * ((P(3, d) - P(0, d)) + (P(2, d) - P(1, d))));
    return [a[0], a[1], a[2], b[0], b[1], b[2]];
  }

  cellStretch(out) {
    const C = this.A.cells, u = this.u;
    for (let c = 0; c < this.nCells; c++) {
      let zero = true;
      for (let k = 0; k < 4 && zero; k++) {
        const i = C[4 * c + k];
        if (u[3 * i] !== 0 || u[3 * i + 1] !== 0 || u[3 * i + 2] !== 0) zero = false;
      }
      if (zero) { out[c] = 1; continue; }
      const g = this.cellVecs(c, false);
      const ia = this.cellA0[3 * c], ib = this.cellA0[3 * c + 1], ic = this.cellA0[3 * c + 2];
      // F = [a b] * inv([[la, bd], [0, lf]]) = [a*ia, a*ib + b*ic]
      const f1 = [g[0] * ia, g[1] * ia, g[2] * ia];
      const f2 = [g[0] * ib + g[3] * ic, g[1] * ib + g[4] * ic, g[2] * ib + g[5] * ic];
      const p = f1[0] * f1[0] + f1[1] * f1[1] + f1[2] * f1[2];
      const r = f2[0] * f2[0] + f2[1] * f2[1] + f2[2] * f2[2];
      const q = f1[0] * f2[0] + f1[1] * f2[1] + f1[2] * f2[2];
      const tr = 0.5 * (p + r), det = Math.sqrt(0.25 * (p - r) * (p - r) + q * q);
      out[c] = Math.sqrt(tr + det);
    }
  }

  // closest point of the collider to (px, py, pz): its signed distance (+ outside, along the interpolated normal) in this.cq
  updateBoxes() {
    this.witness.fill(0);
    const {CX,CT,cellBox:B,bStart,bTri}=this;
    for(let j=0;j+1<bStart.length;j++) {
      let ax=Infinity,ay=Infinity,az=Infinity,bx=-Infinity,by=-Infinity,bz=-Infinity;
      for(let z=bStart[j];z<bStart[j+1];z++)for(let m=0;m<3;m++) {
        const i=3*CT[3*bTri[z]+m];
        const x=CX[i],y=CX[i+1],z0=CX[i+2];
        ax=Math.min(ax,x); ay=Math.min(ay,y); az=Math.min(az,z0);
        bx=Math.max(bx,x); by=Math.max(by,y); bz=Math.max(bz,z0);
      }
      // Metres. Outward slack exceeds barycentric rounding on this mesh.
      const pad=1e-9, i=j*6;
      B[i]=ax-pad; B[i+1]=ay-pad; B[i+2]=az-pad;
      B[i+3]=bx+pad; B[i+4]=by+pad; B[i+5]=bz+pad;
    }
  }
  closest(px, py, pz, idx=-1) {
    const fr = this.fr, L = this.L;
    const dx = px - fr.K[0], dy = py - fr.K[1], dz = pz - fr.K[2];
    const s = dx * fr.u[0] + dy * fr.u[1] + dz * fr.u[2];
    const t = Math.atan2(dx * fr.e2[0] + dy * fr.e2[1] + dz * fr.e2[2], dx * fr.e1[0] + dy * fr.e1[1] + dz * fr.e1[2]);
    const ri = Math.floor((s - L.S0) / L.DS) - L.I0;
    let tt = (t - L.T0) % (2 * Math.PI);
    if (tt < 0) tt += 2 * Math.PI;
    const cj = Math.floor(tt / L.DT) % L.NT;
    const CX = this.CX, CN = this.CN, CT = this.CT, b = this.bary;
    let best = Infinity, bt = -1, b0 = 0, b1 = 0, b2 = 0;
    const S=this.k.SEARCH, st=this.gridStride, B=this.cellBox;
    const base=((ri+S)*L.NT+cj)*st;
    let bestRank=Infinity, runnerUp=Infinity;
    const W=this.witness, j=6*idx;
    if(idx>=0 && W[j]===base && W[j+1]>0) {
      const ux=px-W[j+2], uy=py-W[j+3], uz=pz-W[j+4];
      if(ux*ux+uy*uy+uz*uz<W[j+1]) {
        const tIdx=W[j+5]|0;
          const a = CT[3 * tIdx], bb = CT[3 * tIdx + 1], cc = CT[3 * tIdx + 2];
          closestBary(px, py, pz, CX[3 * a], CX[3 * a + 1], CX[3 * a + 2], CX[3 * bb], CX[3 * bb + 1], CX[3 * bb + 2],
            CX[3 * cc], CX[3 * cc + 1], CX[3 * cc + 2], b);
          const qx = b[0] * CX[3 * a] + b[1] * CX[3 * bb] + b[2] * CX[3 * cc];
          const qy = b[0] * CX[3 * a + 1] + b[1] * CX[3 * bb + 1] + b[2] * CX[3 * cc + 1];
          const qz = b[0] * CX[3 * a + 2] + b[1] * CX[3 * bb + 2] + b[2] * CX[3 * cc + 2];
          const ex = px - qx, ey = py - qy, ez = pz - qz;
          const d2 = ex * ex + ey * ey + ez * ez;
        best=d2; bt=tIdx; b0=b[0]; b1=b[1]; b2=b[2];
      }
    }
    if(bt<0 && ri>=-S && ri<this.nrow+S){
      for(let slot=base;slot<base+st;slot++){
        const key=this.visit[slot];
        if(key<0)break;
        const off=6*key;
        const dx=Math.max(B[off]-px,px-B[off+3],0);
        const dy=Math.max(B[off+1]-py,py-B[off+4],0);
        const dz=Math.max(B[off+2]-pz,pz-B[off+5],0);
        const bound=dx*dx+dy*dy+dz*dz;
        if(bound>best){ runnerUp=Math.min(runnerUp,bound);continue; }
        const rank=this.visitRank[slot];
        for (let z = this.bStart[key]; z < this.bStart[key + 1]; z++) {
          const tIdx = this.bTri[z];
          const a = CT[3 * tIdx], bb = CT[3 * tIdx + 1], cc = CT[3 * tIdx + 2];
          closestBary(px, py, pz, CX[3 * a], CX[3 * a + 1], CX[3 * a + 2], CX[3 * bb], CX[3 * bb + 1], CX[3 * bb + 2],
            CX[3 * cc], CX[3 * cc + 1], CX[3 * cc + 2], b);
          const qx = b[0] * CX[3 * a] + b[1] * CX[3 * bb] + b[2] * CX[3 * cc];
          const qy = b[0] * CX[3 * a + 1] + b[1] * CX[3 * bb + 1] + b[2] * CX[3 * cc + 1];
          const qz = b[0] * CX[3 * a + 2] + b[1] * CX[3 * bb + 2] + b[2] * CX[3 * cc + 2];
          const ex = px - qx, ey = py - qy, ez = pz - qz;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 < best || (d2 === best && bt >= 0 && rank < bestRank)) {
            runnerUp=Math.min(runnerUp,best);
            bestRank=rank; best=d2; bt=tIdx; b0=b[0]; b1=b[1]; b2=b[2];
          } else if(d2<runnerUp) runnerUp=d2;
        }
      }
      if(idx>=0 && bt>=0) {
        const d=Math.max(0, (Math.sqrt(runnerUp)-Math.sqrt(best))*0.5 - 1e-8);
        W[j]=base; W[j+1]=d*d; W[j+2]=px; W[j+3]=py; W[j+4]=pz; W[j+5]=bt;
      }
    }
    const cq = this.cq;
    if (bt < 0) { cq[0] = Infinity; return false; }
    const a = CT[3 * bt], bb = CT[3 * bt + 1], cc = CT[3 * bt + 2];
    const qx = b0 * CX[3 * a] + b1 * CX[3 * bb] + b2 * CX[3 * cc];
    const qy = b0 * CX[3 * a + 1] + b1 * CX[3 * bb + 1] + b2 * CX[3 * cc + 1];
    const qz = b0 * CX[3 * a + 2] + b1 * CX[3 * bb + 2] + b2 * CX[3 * cc + 2];
    let nx = b0 * CN[3 * a] + b1 * CN[3 * bb] + b2 * CN[3 * cc];
    let ny = b0 * CN[3 * a + 1] + b1 * CN[3 * bb + 1] + b2 * CN[3 * cc + 1];
    let nz = b0 * CN[3 * a + 2] + b1 * CN[3 * bb + 2] + b2 * CN[3 * cc + 2];
    const ln = Math.sqrt(nx * nx + ny * ny + nz * nz);
    nx /= ln; ny /= ln; nz /= ln;
    const d = Math.sqrt(best);
    cq[0] = ((px - qx) * nx + (py - qy) * ny + (pz - qz) * nz) >= 0 ? d : -d;
    cq[1] = qx; cq[2] = qy; cq[3] = qz; cq[4] = nx; cq[5] = ny; cq[6] = nz;
    return true;
  }

  // a case: { grip: {nodes, weights, D(frame) -> [dx,dy,dz] or null}, press: {...} }
  setGrip(grip) { this.grip = grip; if (grip) this.asleep = false; }
  setPress(press) { this.press = press; if (press) this.asleep = false; }
  wake() { this.asleep = false; }

  // ZA: the contact plane of node i in this sub-step (found the first time it is needed): its signed distance at the node's position
  planeDist(i, px, py, pz) {
    if (this.pst[i] !== this.stamp) {
      this.pst[i] = this.stamp;
      const cq = this.cq;
      if (!this.closest(px, py, pz, i)) { this.po[i] = Infinity; return Infinity; }
      this.pq[3 * i] = cq[1]; this.pq[3 * i + 1] = cq[2]; this.pq[3 * i + 2] = cq[3];
      this.pnv[3 * i] = cq[4]; this.pnv[3 * i + 1] = cq[5]; this.pnv[3 * i + 2] = cq[6];
      this.po[i] = cq[0] - ((px - cq[1]) * cq[4] + (py - cq[2]) * cq[5] + (pz - cq[3]) * cq[6]);
      this.stats.plane_finds++;
      return cq[0];
    }
    if (this.po[i] === Infinity) return Infinity;
    return (px - this.pq[3 * i]) * this.pnv[3 * i] + (py - this.pq[3 * i + 1]) * this.pnv[3 * i + 1] + (pz - this.pq[3 * i + 2]) * this.pnv[3 * i + 2] + this.po[i];
  }

  // ZA (a): the plane of the exact search just made at the end of a sub-step (this.cq) kept for the next sub-step's passes
  keepPlane(i, px, py, pz) {
    const cq = this.cq;
    this.pst[i] = this.stamp + 1;
    this.pq[3 * i] = cq[1]; this.pq[3 * i + 1] = cq[2]; this.pq[3 * i + 2] = cq[3];
    this.pnv[3 * i] = cq[4]; this.pnv[3 * i + 1] = cq[5]; this.pnv[3 * i + 2] = cq[6];
    this.po[i] = cq[0] - ((px - cq[1]) * cq[4] + (py - cq[2]) * cq[5] + (pz - cq[3]) * cq[6]);
  }

  // ZA (b), the thresholded form (ACTIVE_EPS > 0): a node is DISTURBED in this sub-step if it moved more than ACTIVE_EPS in the last
  // sub-step (h |v|) or is held; the disturbed set is grown by ACTIVE_RINGS hops over the constraints (wales, courses, diagonals,
  // two-cell bending pairs); every other node is frozen for the sub-step: it keeps its displacement and acts as pinned (weight 0).
  frozenWeights(target) {
    const n = this.n, v = this.v, h = this.h, eps = this.k.ACTIVE_EPS, w0 = this.w;
    if (!this.wl) { this.wl = new Float64Array(n); this.da = new Uint8Array(n); this.db = new Uint8Array(n); }
    let a = this.da, b = this.db;
    for (let i = 0; i < n; i++) a[i] = (w0[i] !== 0 && h * Math.hypot(v[3 * i], v[3 * i + 1], v[3 * i + 2]) > eps) ? 1 : 0;
    if (target) for (const i of target.nodes) a[i] = 1;
    const ci = this.ci;
    for (let r = 0; r < this.k.ACTIVE_RINGS; r++) {
      b.set(a);
      for (let c = 0; c < this.nc; c++) { const i = ci[2 * c], j = ci[2 * c + 1]; if (a[i] || a[j]) { b[i] = 1; b[j] = 1; } }
      const t = a; a = b; b = t;
    }
    let live = 0;
    for (let i = 0; i < n; i++) { this.wl[i] = a[i] ? w0[i] : 0; if (a[i] && w0[i] !== 0) live++; }
    this.stats.disturbed_node_substeps = (this.stats.disturbed_node_substeps || 0) + live;
    return this.wl;
  }

  fixedStep() {
    const u=this.u, us=this.uStart, lam=this.lam, gam=this.gamma;
    const {ci,c:cf,kernel}=this.fixed;
    if (kernel) {
      kernel.step(u.byteOffset,ci.byteOffset,ci.byteOffset+ci.byteLength,cf.byteOffset,us.byteOffset,lam.byteOffset,gam);
      return ci.length/3;
    }
    for(let z=0,k=0;z<ci.length;z+=3,k+=8) {
      const i=ci[z], j=ci[z+1], c=ci[z+2];
      const ix=u[i],iy=u[i+1],iz=u[i+2],jx=u[j],jy=u[j+1],jz=u[j+2];
      const ex=cf[k]+(jx-ix), ey=cf[k+1]+(jy-iy), ez=cf[k+2]+(jz-iz);
      const len=Math.sqrt(ex*ex+ey*ey+ez*ez);
      if(len===0)continue;
      const nx=ex/len, ny=ey/len, nz=ez/len;
      const C=len-cf[k+3];
      const vrel=nx*((jx-us[j])-(ix-us[i]))+ny*((jy-us[j+1])-(iy-us[i+1]))+nz*((jz-us[j+2])-(iz-us[i+2]));
      if(C===0 && vrel===0 && lam[c]===0)continue;
      const dl=(-C-cf[k+4]*lam[c]-gam*vrel)/cf[k+7];
      lam[c]+=dl;
      const a=cf[k+5]*dl,b=cf[k+6]*dl;
      u[i]=ix-a*nx;u[i+1]=iy-a*ny;u[i+2]=iz-a*nz;
      u[j]=jx+b*nx;u[j+1]=jy+b*ny;u[j+2]=jz+b*nz;
    }
    return ci.length/3;
  }
  fixedLimit() {
    const u=this.u, w=this.w, {li,l,kernel,limits}=this.fixed;
    if (kernel) return !!kernel.limit(u.byteOffset,li.byteOffset,li.byteOffset+li.byteLength,limits.byteOffset);
    let changed=false;
    for(let z=0,k=0;z<li.length;z+=3,k+=5) {
      const i=li[z],j=li[z+1];
      const ex=l[k]+(u[j]-u[i]),ey=l[k+1]+(u[j+1]-u[i+1]),ez=l[k+2]+(u[j+2]-u[i+2]);
      const l2=ex*ex+ey*ey+ez*ez;
      if(l2<=l[k+3] && l2>=l[k+4])continue;
      const c=li[z+2],L=this.cf[6*c+3],len=Math.sqrt(l2);
      const hi=this.k.LIMIT*L,lo=this.k.JAM*L;
      const over=len>hi?len-hi:len<lo?len-lo:0;
      if(over===0||len===0)continue;
      const wi=w[this.ci[2*c]],wj=w[this.ci[2*c+1]];
      const dl=-over/(wi+wj+this.cf[6*c+5]);
      const nx=ex/len,ny=ey/len,nz=ez/len;
      u[i]-=wi*dl*nx;u[i+1]-=wi*dl*ny;u[i+2]-=wi*dl*nz;
      u[j]+=wj*dl*nx;u[j+1]+=wj*dl*ny;u[j+2]+=wj*dl*nz;
      changed=true;
    }
    return changed;
  }
  substep(target) {
    const n = this.n, u = this.u, v = this.v, h = this.h;
    const w = this.k.ACTIVE_EPS > 0 ? this.frozenWeights(target) : this.w;
    const SKIP = this.k.ACTIVE_SKIP, PLANE = this.k.PLANE_CONTACT;
    this.uStart.set(u);
    for (let i = 0; i < n; i++) {
      if (w[i] === 0) { v[3 * i] = 0; v[3 * i + 1] = 0; v[3 * i + 2] = 0; continue; }   // pinned or frozen: does not move
      u[3 * i] += h * v[3 * i]; u[3 * i + 1] += h * v[3 * i + 1]; u[3 * i + 2] += h * v[3 * i + 2];
    }
    this.stamp++;
    this.stats.substeps++;
    const act = this.act, us = this.uStart;
    for (let i = 0; i < n; i++) {
      act[i] = (w[i] !== 0 && (u[3 * i] !== 0 || u[3 * i + 1] !== 0 || u[3 * i + 2] !== 0 || us[3 * i] !== 0 || us[3 * i + 1] !== 0 || us[3 * i + 2] !== 0)) ? 1 : 0;
    }
    if (SKIP && !target && this.press === null) {
      // nothing active and nothing held: every constraint, contact and the velocity update would leave the bits as they are
      let any = 0;
      for (let i = 0; i < n && !any; i++) any = act[i];
      if (!any) { v.fill(0); this.stats.idle_substeps = (this.stats.idle_substeps || 0) + 1; return; }
    }
    const ci = this.ci, cf = this.cf, gam = this.gamma, lam = this.lam, hi2 = this.hi2, lo2 = this.lo2;
    const LIMIT = this.k.LIMIT, JAM = this.k.JAM;
    let done = 0, skipped = 0;
    lam.fill(0);
    if (target) this.lamG.fill(0);
    // one limit / jam pass over the limited constraints (YB's, with the squared-length test first and the activity skip)
    const limIdx = this.limIdx;
    let fixed = SKIP && this.k.ACTIVE_EPS===0 && !this.press;
    if(fixed) for(let i=0;i<n;i++)if((w[i]!==0)!==(act[i]!==0)){fixed=false;break;}
    const limitPass = () => {
      if(fixed)return this.fixedLimit();
      let changed = false;
      for (let z = 0; z < limIdx.length; z++) {
        const c = limIdx[z];
        const lim = cf[6 * c + 5];
        const i = ci[2 * c], j = ci[2 * c + 1];
        if (SKIP && act[i] === 0 && act[j] === 0) continue;
        const wi = w[i], wj = w[j], ws = wi + wj;
        if (ws === 0) continue;
        const ex = cf[6 * c] + (u[3 * j] - u[3 * i]);
        const ey = cf[6 * c + 1] + (u[3 * j + 1] - u[3 * i + 1]);
        const ez = cf[6 * c + 2] + (u[3 * j + 2] - u[3 * i + 2]);
        const l2 = ex * ex + ey * ey + ez * ez;
        if (l2 <= hi2[c] && l2 >= lo2[c]) continue;
        const len = Math.sqrt(l2);
        const L0c = cf[6 * c + 3];
        const over = len > LIMIT * L0c ? len - LIMIT * L0c : (len < JAM * L0c ? len - JAM * L0c : 0);
        if (over === 0 || len === 0) continue;
        changed = true;
        const dl = -over / (ws + lim);
        const nx = ex / len, ny = ey / len, nz = ez / len;
        u[3 * i] -= wi * dl * nx; u[3 * i + 1] -= wi * dl * ny; u[3 * i + 2] -= wi * dl * nz;
        u[3 * j] += wj * dl * nx; u[3 * j + 1] += wj * dl * ny; u[3 * j + 2] += wj * dl * nz;
        if (wi !== 0) act[i] = 1;
        if (wj !== 0) act[j] = 1;
      }
      return changed;
    };
    for (let it = 0; it < this.k.ITERS; it++) {
      if (fixed) {
        const n=this.fixedStep();
        done+=n; skipped+=this.nc-n;
      } else for (let c = 0; c < this.nc; c++) {
        const i = ci[2 * c], j = ci[2 * c + 1];
        if (SKIP && act[i] === 0 && act[j] === 0) { skipped++; continue; }
        const wi = w[i], wj = w[j], ws = wi + wj;
        if (ws === 0) continue;
        done++;
        const ex = cf[6 * c] + (u[3 * j] - u[3 * i]);
        const ey = cf[6 * c + 1] + (u[3 * j + 1] - u[3 * i + 1]);
        const ez = cf[6 * c + 2] + (u[3 * j + 2] - u[3 * i + 2]);
        const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (len === 0) continue;
        const nx = ex / len, ny = ey / len, nz = ez / len;
        const C = len - cf[6 * c + 3];
        const vrel = nx * ((u[3 * j] - us[3 * j]) - (u[3 * i] - us[3 * i])) + ny * ((u[3 * j + 1] - us[3 * j + 1]) - (u[3 * i + 1] - us[3 * i + 1]))
          + nz * ((u[3 * j + 2] - us[3 * j + 2]) - (u[3 * i + 2] - us[3 * i + 2]));
        const aT = cf[6 * c + 4];
        if (C === 0 && vrel === 0 && lam[c] === 0) continue;
        const dl = (-C - aT * lam[c] - gam * vrel) / ((1 + gam) * ws + aT);
        lam[c] += dl;
        u[3 * i] -= wi * dl * nx; u[3 * i + 1] -= wi * dl * ny; u[3 * i + 2] -= wi * dl * nz;
        u[3 * j] += wj * dl * nx; u[3 * j + 1] += wj * dl * ny; u[3 * j + 2] += wj * dl * nz;
        if (wi !== 0) act[i] = 1;
        if (wj !== 0) act[j] = 1;
      }
      if (target) {
        const { nodes, alphaT, D } = target, lg = this.lamG;
        for (let g = 0; g < nodes.length; g++) {
          const i = nodes[g];
          if (w[i] === 0) continue;
          const ex = u[3 * i] - D[3 * g], ey = u[3 * i + 1] - D[3 * g + 1], ez = u[3 * i + 2] - D[3 * g + 2];
          const C = Math.sqrt(ex * ex + ey * ey + ez * ez);
          if (C === 0) continue;
          const dl = (-C - alphaT[g] * lg[g]) / (w[i] + alphaT[g]);
          lg[g] += dl;
          u[3 * i] += w[i] * dl * ex / C; u[3 * i + 1] += w[i] * dl * ey / C; u[3 * i + 2] += w[i] * dl * ez / C;
          act[i] = 1;
        }
      }
      limitPass();
      this.tetherPass(w, act);   // ZD: after every limit pass inside the constraint passes
      if (this.k.CONTACT_IN_PASS) {
        const X0 = this.X0, cq = this.cq;
        for (let i = 0; i < n; i++) {
          if (w[i] === 0) continue;
          if (u[3 * i] === 0 && u[3 * i + 1] === 0 && u[3 * i + 2] === 0 && this.press === null) continue;
          if (SKIP && act[i] === 0) continue;
          const px = X0[3 * i] + u[3 * i], py = X0[3 * i + 1] + u[3 * i + 1], pz = X0[3 * i + 2] + u[3 * i + 2];
          if (PLANE && this.press === null) {
            const d = this.planeDist(i, px, py, pz);
            const pen = this.dMin[i] - d;
            if (pen > 0) { u[3 * i] += pen * this.pnv[3 * i]; u[3 * i + 1] += pen * this.pnv[3 * i + 1]; u[3 * i + 2] += pen * this.pnv[3 * i + 2]; }
          } else {
            if (!this.closest(px, py, pz, i)) continue;
            this.stats.exact_finds++;
            const pen = this.dMin[i] - cq[0];
            if (pen > 0) { u[3 * i] += pen * cq[4]; u[3 * i + 1] += pen * cq[5]; u[3 * i + 2] += pen * cq[6]; }
          }
        }
      }
    }
    for (let pass = 0; pass < this.k.LIMIT_FINAL; pass++) { if (!limitPass()) break; }
    this.tetherPass(w, act);   // ZD: once after the final limit passes, before the end-of-sub-step contact
    this.stats.cons_done += done;
    this.stats.cons_skipped += skipped;
    // contact with the leg under the fabric (the collider), with friction: YB's exact search, unchanged
    const X0 = this.X0, cq = this.cq;
    for (let i = 0; i < n; i++) {
      if (w[i] === 0) continue;
      if (u[3 * i] === 0 && u[3 * i + 1] === 0 && u[3 * i + 2] === 0 && this.press === null) continue;   // at its rest bits: dRest exactly
      const px = X0[3 * i] + u[3 * i], py = X0[3 * i + 1] + u[3 * i + 1], pz = X0[3 * i + 2] + u[3 * i + 2];
      if (!this.closest(px, py, pz, i)) continue;
      this.stats.exact_finds++;
      if (PLANE && this.k.PLANE_REUSE) this.keepPlane(i, px, py, pz);
      const pen = this.dMin[i] - cq[0];
      if (pen <= 0) continue;
      const nx = cq[4], ny = cq[5], nz = cq[6];
      u[3 * i] += pen * nx; u[3 * i + 1] += pen * ny; u[3 * i + 2] += pen * nz;
      const mx = u[3 * i] - us[3 * i], my = u[3 * i + 1] - us[3 * i + 1], mz = u[3 * i + 2] - us[3 * i + 2];
      const mn = mx * nx + my * ny + mz * nz;
      const tx = mx - mn * nx, ty = my - mn * ny, tz = mz - mn * nz;
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (tl === 0) continue;
      const f = tl < this.k.MU_S * pen ? 1 : Math.min(1, this.k.MU_K * pen / tl);
      u[3 * i] -= f * tx; u[3 * i + 1] -= f * ty; u[3 * i + 2] -= f * tz;
      if (this.closest(X0[3 * i] + u[3 * i], X0[3 * i + 1] + u[3 * i + 1], X0[3 * i + 2] + u[3 * i + 2], i)) {
        this.stats.exact_finds++;
        if (PLANE && this.k.PLANE_REUSE) this.keepPlane(i, X0[3 * i] + u[3 * i], X0[3 * i + 1] + u[3 * i + 1], X0[3 * i + 2] + u[3 * i + 2]);
        const pen2 = this.dMin[i] - cq[0];
        if (pen2 > 0) { u[3 * i] += pen2 * cq[4]; u[3 * i + 1] += pen2 * cq[5]; u[3 * i + 2] += pen2 * cq[6]; }
      }
    }
    const damp = this.dampF;
    for (let q = 0; q < 3 * n; q++) v[q] = ((u[q] - us[q]) / h) * damp;
  }

  // YB's sub-step, kept unchanged for the reference check (substepYB with ACTIVE_SKIP = PLANE_CONTACT = 0 must give YB's bytes)
  substepYB(target) {
    const n = this.n, u = this.u, v = this.v, w = this.w, h = this.h;
    this.uStart.set(u);
    for (let q = 0; q < 3 * n; q++) u[q] += h * v[q];
    // ITERS Gauss-Seidel passes over the constraints, each multiplier accumulated over the passes and reset every sub-step (XPBD), so
    // that the steady state honours the compliances (k ratios) whatever the knit's tiny mass:
    //   distance (wales, courses, diagonals, bending), compliant and damped (XPBD's damping term, Kelvin-Voigt):
    //     dlambda = (-C - alphaT lambda - gamma gradC.(x - x_start)) / ((1 + gamma) sum w |gradC|^2 + alphaT)
    //   the grip (or the press's targets): C = |x - target|, compliant, undamped
    //   the stretch limit (wales, courses, diagonals): C = len - LIMIT L0 <= 0, nearly rigid, last in each pass, so it wins
    const ci = this.ci, cf = this.cf, us = this.uStart, gam = this.gamma, lam = this.lam;
    lam.fill(0);
    if (target) this.lamG.fill(0);
    for (let it = 0; it < this.k.ITERS; it++) {
      for (let c = 0; c < this.nc; c++) {
        const i = ci[2 * c], j = ci[2 * c + 1];
        const wi = w[i], wj = w[j], ws = wi + wj;
        if (ws === 0) continue;
        const ex = cf[6 * c] + (u[3 * j] - u[3 * i]);
        const ey = cf[6 * c + 1] + (u[3 * j + 1] - u[3 * i + 1]);
        const ez = cf[6 * c + 2] + (u[3 * j + 2] - u[3 * i + 2]);
        const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (len === 0) continue;
        const nx = ex / len, ny = ey / len, nz = ez / len;
        const C = len - cf[6 * c + 3];
        const vrel = nx * ((u[3 * j] - us[3 * j]) - (u[3 * i] - us[3 * i])) + ny * ((u[3 * j + 1] - us[3 * j + 1]) - (u[3 * i + 1] - us[3 * i + 1]))
          + nz * ((u[3 * j + 2] - us[3 * j + 2]) - (u[3 * i + 2] - us[3 * i + 2]));
        const aT = cf[6 * c + 4];
        if (C === 0 && vrel === 0 && lam[c] === 0) continue;
        const dl = (-C - aT * lam[c] - gam * vrel) / ((1 + gam) * ws + aT);
        lam[c] += dl;
        u[3 * i] -= wi * dl * nx; u[3 * i + 1] -= wi * dl * ny; u[3 * i + 2] -= wi * dl * nz;
        u[3 * j] += wj * dl * nx; u[3 * j + 1] += wj * dl * ny; u[3 * j + 2] += wj * dl * nz;
      }
      if (target) {
        const { nodes, alphaT, D } = target, lg = this.lamG;
        for (let g = 0; g < nodes.length; g++) {
          const i = nodes[g];
          if (w[i] === 0) continue;
          const ex = u[3 * i] - D[3 * g], ey = u[3 * i + 1] - D[3 * g + 1], ez = u[3 * i + 2] - D[3 * g + 2];
          const C = Math.sqrt(ex * ex + ey * ey + ez * ez);
          if (C === 0) continue;
          const dl = (-C - alphaT[g] * lg[g]) / (w[i] + alphaT[g]);
          lg[g] += dl;
          u[3 * i] += w[i] * dl * ex / C; u[3 * i + 1] += w[i] * dl * ey / C; u[3 * i + 2] += w[i] * dl * ez / C;
        }
      }
      for (let c = 0; c < this.nc; c++) {
        const lim = cf[6 * c + 5];
        if (lim < 0) continue;
        const i = ci[2 * c], j = ci[2 * c + 1];
        const wi = w[i], wj = w[j], ws = wi + wj;
        if (ws === 0) continue;
        const ex = cf[6 * c] + (u[3 * j] - u[3 * i]);
        const ey = cf[6 * c + 1] + (u[3 * j + 1] - u[3 * i + 1]);
        const ez = cf[6 * c + 2] + (u[3 * j + 2] - u[3 * i + 2]);
        const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
        const L0c = cf[6 * c + 3];
        const over = len > this.k.LIMIT * L0c ? len - this.k.LIMIT * L0c : (len < this.k.JAM * L0c ? len - this.k.JAM * L0c : 0);
        if (over === 0 || len === 0) continue;
        const dl = -over / (ws + lim);
        const nx = ex / len, ny = ey / len, nz = ez / len;
        u[3 * i] -= wi * dl * nx; u[3 * i + 1] -= wi * dl * ny; u[3 * i + 2] -= wi * dl * nz;
        u[3 * j] += wj * dl * nx; u[3 * j + 1] += wj * dl * ny; u[3 * j + 2] += wj * dl * nz;
      }
      // the contact inside every pass too (positions only; friction once, at the end): so that the limits and the leg settle
      // together and a knit pushed together folds outward, off the leg, instead of being crushed against it
      if (this.k.CONTACT_IN_PASS) {
        const X0 = this.X0, cq = this.cq;
        for (let i = 0; i < n; i++) {
          if (w[i] === 0) continue;
          if (u[3 * i] === 0 && u[3 * i + 1] === 0 && u[3 * i + 2] === 0 && this.press === null) continue;
          if (!this.closest(X0[3 * i] + u[3 * i], X0[3 * i + 1] + u[3 * i + 1], X0[3 * i + 2] + u[3 * i + 2], i)) continue;
          const pen = this.dMin[i] - cq[0];
          if (pen > 0) { u[3 * i] += pen * cq[4]; u[3 * i + 1] += pen * cq[5]; u[3 * i + 2] += pen * cq[6]; }
        }
      }
    }
    // the limit once more, LIMIT_FINAL passes, so that what leaves the sub-step keeps it (a single pass leaves chains of edges over it)
    for (let pass = 0; pass < this.k.LIMIT_FINAL; pass++) {
      for (let c = 0; c < this.nc; c++) {
        const lim = cf[6 * c + 5];
        if (lim < 0) continue;
        const i = ci[2 * c], j = ci[2 * c + 1];
        const wi = w[i], wj = w[j], ws = wi + wj;
        if (ws === 0) continue;
        const ex = cf[6 * c] + (u[3 * j] - u[3 * i]);
        const ey = cf[6 * c + 1] + (u[3 * j + 1] - u[3 * i + 1]);
        const ez = cf[6 * c + 2] + (u[3 * j + 2] - u[3 * i + 2]);
        const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
        const L0c = cf[6 * c + 3];
        const over = len > this.k.LIMIT * L0c ? len - this.k.LIMIT * L0c : (len < this.k.JAM * L0c ? len - this.k.JAM * L0c : 0);
        if (over === 0 || len === 0) continue;
        const dl = -over / (ws + lim);
        const nx = ex / len, ny = ey / len, nz = ez / len;
        u[3 * i] -= wi * dl * nx; u[3 * i + 1] -= wi * dl * ny; u[3 * i + 2] -= wi * dl * nz;
        u[3 * j] += wj * dl * nx; u[3 * j + 1] += wj * dl * ny; u[3 * j + 2] += wj * dl * nz;
      }
    }
    // contact with the leg under the fabric (the collider), with friction
    const X0 = this.X0, cq = this.cq;
    for (let i = 0; i < n; i++) {
      if (w[i] === 0) continue;
      if (u[3 * i] === 0 && u[3 * i + 1] === 0 && u[3 * i + 2] === 0 && this.press === null) continue;   // at its rest bits: dRest exactly
      const px = X0[3 * i] + u[3 * i], py = X0[3 * i + 1] + u[3 * i + 1], pz = X0[3 * i + 2] + u[3 * i + 2];
      if (!this.closest(px, py, pz, i)) continue;
      const pen = this.dMin[i] - cq[0];
      if (pen <= 0) continue;
      const nx = cq[4], ny = cq[5], nz = cq[6];
      u[3 * i] += pen * nx; u[3 * i + 1] += pen * ny; u[3 * i + 2] += pen * nz;
      // friction: the tangential part of this sub-step's motion is held (static) or reduced (kinetic), up to mu * penetration
      const mx = u[3 * i] - this.uStart[3 * i], my = u[3 * i + 1] - this.uStart[3 * i + 1], mz = u[3 * i + 2] - this.uStart[3 * i + 2];
      const mn = mx * nx + my * ny + mz * nz;
      const tx = mx - mn * nx, ty = my - mn * ny, tz = mz - mn * nz;
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (tl === 0) continue;
      const f = tl < this.k.MU_S * pen ? 1 : Math.min(1, this.k.MU_K * pen / tl);
      u[3 * i] -= f * tx; u[3 * i + 1] -= f * ty; u[3 * i + 2] -= f * tz;
      // once more, without friction: on the curved collider one push along the interpolated normal can fall a few micrometres short
      if (this.closest(X0[3 * i] + u[3 * i], X0[3 * i + 1] + u[3 * i + 1], X0[3 * i + 2] + u[3 * i + 2], i)) {
        const pen2 = this.dMin[i] - cq[0];
        if (pen2 > 0) { u[3 * i] += pen2 * cq[4]; u[3 * i + 1] += pen2 * cq[5]; u[3 * i + 2] += pen2 * cq[6]; }
      }
    }
    const damp = this.dampF;
    for (let q = 0; q < 3 * n; q++) v[q] = ((u[q] - this.uStart[q]) / h) * damp;
  }

  // one frame; returns the largest node movement in the frame (m)
  frame(target) {
    if (this.dampF === undefined) this.dampF = Math.exp(-this.k.DAMP * this.h);
    this.uFrame.set(this.u);
    if (this.k.YB_SUBSTEP) { for (let s = 0; s < this.k.SUB; s++) this.substepYB(target); }   // reference check only
    else { for (let s = 0; s < this.k.SUB; s++) this.substep(target); }
    let mx = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = this.u[3 * i] - this.uFrame[3 * i], dy = this.u[3 * i + 1] - this.uFrame[3 * i + 1], dz = this.u[3 * i + 2] - this.uFrame[3 * i + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > mx) mx = d;
    }
    return mx;
  }

  maxDisp() {
    let mx = 0;
    for (let i = 0; i < this.n; i++) {
      const d = Math.sqrt(this.u[3 * i] ** 2 + this.u[3 * i + 1] ** 2 + this.u[3 * i + 2] ** 2);
      if (d > mx) mx = d;
    }
    return mx;
  }

  setDimple(amount) {
    // S8: the collider's vertices within PRESS_R of the press point pushed in along their normal by depth * falloff * amount
    const p = this.press;
    for (let q = 0; q < this.CX.length; q++) this.CX[q] = this.CX0[q];
    if (!p || amount === 0) { this.updateBoxes(); return; }
    for (let k = 0; k < p.cIdx.length; k++) {
      const c = p.cIdx[k], d = p.depth * p.cFall[k] * amount;
      this.CX[3 * c] = this.CX0[3 * c] - d * this.CN[3 * c];
      this.CX[3 * c + 1] = this.CX0[3 * c + 1] - d * this.CN[3 * c + 1];
      this.CX[3 * c + 2] = this.CX0[3 * c + 2] - d * this.CN[3 * c + 2];
    }
    this.updateBoxes();
  }
}

// ------------------------------------------------------------------------------------------------ a case, frame by frame
function smooth(x) { const t = x <= 0 ? 0 : x >= 1 ? 1 : x; return t * t * (3 - 2 * t); }

export function gripSet(knit, node, radius) {
  const X0 = knit.X0, nodes = [], wts = [];
  for (let i = 0; i < knit.n; i++) {
    const dx = X0[3 * i] - X0[3 * node], dy = X0[3 * i + 1] - X0[3 * node + 1], dz = X0[3 * i + 2] - X0[3 * node + 2];
    const r = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (r <= radius) { nodes.push(i); wts.push(smooth(1 - r / radius)); }
  }
  return { nodes, wts };
}

// runCase(knit, cs) -> { disp: Float32Array[], stretch: Float32Array[], rows: [], timing: [] , collider: Float32Array[] (S8) }
export function runCase(knit, cs, { maxFrames = K.MAX_FRAMES, forceAwakeFrames = 0, clock = null } = {}) {
  const k = knit.k, meta = knit.meta, n = knit.n;
  const out = { disp: [], stretch: [], rows: [], timing: [], collider: [], constants: knit.k };
  const st = new Float32Array(knit.nCells);
  const push = (row) => {
    out.disp.push(Float32Array.from(knit.u));
    knit.cellStretch(st);
    out.stretch.push(Float32Array.from(st));
    out.rows.push(row);
    if (cs.press) out.collider.push(Float32Array.from(knit.CX));
  };
  // the grip
  let grip = null, alphaG = null, g0 = null;
  const h2 = knit.h * knit.h;
  if (cs.grip !== undefined && cs.grip !== null) {
    const G = meta.grips[cs.grip];
    const node = cs.node !== undefined ? cs.node : G.node;
    grip = gripSet(knit, node, k.GRIP_R);
    alphaG = Float64Array.from(grip.wts.map((wt) => 1 / (k.K_GRIP * wt * h2)));
    g0 = { node, depth: G.depth_m, mmpp: G.mm_per_px, N: [knit.N0[3 * node], knit.N0[3 * node + 1], knit.N0[3 * node + 2]] };
    if (cs.node !== undefined && cs.node !== G.node) {
      // a fallback node: its own depth
      const cam = meta.camera, X = [knit.X0[3 * node], knit.X0[3 * node + 1], knit.X0[3 * node + 2]];
      const d = [X[0] - cam.eye[0], X[1] - cam.eye[1], X[2] - cam.eye[2]];
      const z = -(d[0] * cam.R[0][2] + d[1] * cam.R[1][2] + d[2] * cam.R[2][2]);
      g0.depth = z; g0.mmpp = z / cam.f * 1000;
    }
  }
  const cam = meta.camera;
  const camX = [cam.R[0][0], cam.R[1][0], cam.R[2][0]], camY = [cam.R[0][1], cam.R[1][1], cam.R[2][1]];
  // the press (S8)
  if (cs.press) {
    const G = meta.grips[cs.grip];
    const node = G.node;
    const P = [knit.X0[3 * node], knit.X0[3 * node + 1], knit.X0[3 * node + 2]];
    const cIdx = [], cFall = [];
    for (let c = 0; c < knit.CX0.length / 3; c++) {
      const r = Math.hypot(knit.CX0[3 * c] - P[0], knit.CX0[3 * c + 1] - P[1], knit.CX0[3 * c + 2] - P[2]);
      if (r <= cs.press.radius) { cIdx.push(c); cFall.push(smooth(1 - r / cs.press.radius)); }
    }
    knit.press = { cIdx, cFall, depth: cs.press.depth };
    const pn = gripSet(knit, node, cs.press.radius);
    grip = { nodes: pn.nodes, wts: pn.wts };
    alphaG = Float64Array.from(pn.wts.map((wt) => 1 / (k.K_GRIP * wt * h2)));
    g0 = { node, press: true };
  }
  if (grip) knit.lamG = new Float64Array(grip.nodes.length);
  push({ f: 0, phase: "rest", awake: false, grip: false, pointer_px: [0, 0], drag_mm: 0, step_mm: 0, max_disp_mm: 0 });
  if (!grip && forceAwakeFrames === 0) return out;
  knit.wake();
  let released = !grip, releaseFrame = grip ? null : 0, calm = 0, fade = null, asleepAt = null;
  const total = forceAwakeFrames || maxFrames;
  const D = grip ? new Float64Array(3 * grip.nodes.length) : null;
  for (let f = 1; f <= total; f++) {
    let target = null, phase = "free", pointer = [0, 0], dragMM = 0, dimple = 0;
    if (cs.press) {
      const T1 = cs.drag_frames, T2 = cs.drag_frames + cs.hold_frames, TR = cs.press.recover_frames;
      dimple = f <= T1 ? f / T1 : f <= T2 ? 1 : (f <= T2 + TR ? 1 - smooth((f - T2) / TR) : 0);
      knit.setDimple(dimple);
      if (f <= T2) {
        phase = f <= T1 ? "press" : "hold";
        for (let g = 0; g < grip.nodes.length; g++) {
          const i = grip.nodes[g], dd = cs.press.depth * grip.wts[g] * (f <= T1 ? f / T1 : 1);
          D[3 * g] = -dd * knit.N0[3 * i]; D[3 * g + 1] = -dd * knit.N0[3 * i + 1]; D[3 * g + 2] = -dd * knit.N0[3 * i + 2];
        }
        target = { nodes: grip.nodes, alphaT: alphaG, D };
      } else if (!released) { released = true; releaseFrame = f; }
    } else if (grip && !released) {
      const T1 = cs.drag_frames, T2 = cs.drag_frames + cs.hold_frames;
      const a = Math.min(f / T1, 1);
      pointer = [cs.dir[0] * cs.drag_px * a, cs.dir[1] * cs.drag_px * a];
      // the pointer's drag in the picture's plane at the grip's depth (image y runs down, camera y up)
      const sx = pointer[0] * g0.mmpp / 1000, sy = -pointer[1] * g0.mmpp / 1000;
      const Dv = [camX[0] * sx + camY[0] * sy, camX[1] * sx + camY[1] * sy, camX[2] * sx + camY[2] * sy];
      dragMM = Math.hypot(Dv[0], Dv[1], Dv[2]) * 1000;
      if (f > T2 || dragMM / 1000 > k.LEASH) {
        released = true; releaseFrame = f; pointer = [0, 0];
      } else {
        phase = f <= T1 ? "drag" : "hold";
        if (cs.lift) {
          const l = Math.min(k.LIFT_K * dragMM / 1000, k.LIFT_MAX);
          let Nx = g0.N[0], Ny = g0.N[1], Nz = g0.N[2];
          if (cs.lift_square) {
            // round 2's off-gate variant S6c: the outward normal made square to the drag (its part along the drag taken out,
            // then unit length), so the target is |drag| and |lift| at a right angle; a case without lift_square is unchanged
            const dl = Math.hypot(Dv[0], Dv[1], Dv[2]);
            if (dl > 0) {
              const ux = Dv[0] / dl, uy = Dv[1] / dl, uz = Dv[2] / dl, pr = Nx * ux + Ny * uy + Nz * uz;
              Nx -= pr * ux; Ny -= pr * uy; Nz -= pr * uz;
              const ln = Math.hypot(Nx, Ny, Nz);
              Nx /= ln; Ny /= ln; Nz /= ln;
            }
          }
          Dv[0] += l * Nx; Dv[1] += l * Ny; Dv[2] += l * Nz;
        }
        for (let g = 0; g < grip.nodes.length; g++) { D[3 * g] = Dv[0]; D[3 * g + 1] = Dv[1]; D[3 * g + 2] = Dv[2]; }
        target = { nodes: grip.nodes, alphaT: alphaG, D };
      }
    }
    const t0 = clock ? clock() : 0n;
    let step = 0;
    if (fade) {
      // the fade: the remaining displacement taken to exactly zero, linearly; then asleep with every node at its rest bits
      phase = "fade";
      fade.k += 1;
      if (fade.k >= fade.N) { knit.u.fill(0); knit.v.fill(0); }
      else { const s = 1 - fade.k / fade.N; for (let q = 0; q < 3 * n; q++) knit.u[q] = fade.u0[q] * s; }
      for (let i = 0; i < n; i++) {
        const dx = knit.u[3 * i] - out.disp[out.disp.length - 1][3 * i], dy = knit.u[3 * i + 1] - out.disp[out.disp.length - 1][3 * i + 1], dz = knit.u[3 * i + 2] - out.disp[out.disp.length - 1][3 * i + 2];
        step = Math.max(step, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
      if (fade.k >= fade.N) { knit.asleep = true; asleepAt = f; phase = "asleep"; }
    } else {
      step = knit.frame(target);
      if (released && !forceAwakeFrames) {
        calm = step < k.SETTLE_MM / 1000 ? calm + 1 : 0;
        if (calm >= k.SETTLE_FRAMES && dimple === 0) {
          const m = knit.maxDisp();
          if (m === 0) { knit.u.fill(0); knit.v.fill(0); knit.asleep = true; asleepAt = f; }
          else fade = { u0: Float64Array.from(knit.u), N: Math.max(1, Math.ceil(m * 1000 / k.FADE_STEP_MM)), k: 0, left_mm: m * 1000, began: f + 1 };
        }
      }
    }
    const t1 = clock ? clock() : 0n;
    out.timing.push(Number(t1 - t0) / 1e6);
    push({ f, phase: asleepAt === f ? "asleep" : phase, awake: asleepAt !== f, grip: target !== null, pointer_px: pointer, drag_mm: dragMM,
      dimple, step_mm: step * 1000, max_disp_mm: knit.maxDisp() * 1000 });
    if (asleepAt !== null) break;
  }
  out.summary = { release_frame: releaseFrame, asleep_frame: asleepAt, fade: fade ? { began: fade.began, frames: fade.N, left_mm: fade.left_mm } : null,
    grip_nodes: grip ? grip.nodes : [], grip_weights: grip ? grip.wts : [], grip_node: g0 ? g0.node : null, mm_per_px: g0 ? g0.mmpp : null };
  return out;
}

// ------------------------------------------------------------------------------------------------ ZA: the grip as a patch
// The nodes within R of the grip node at rest (Xref: the grid's rest positions in A1, the same set at every pose), pinned ones
// included in the list but never moved by the solver (their w is 0). weight(r) = 1 for r <= full, smoothstep((R - r) / (R - full))
// for full < r < R; a node at r >= R is not held.
export function gripPatch(Xref, node, R = K.GRIP_R, full = K.GRIP_FULL) {
  const nodes = [], wts = [], dist = [];
  const n = Xref.length / 3;
  for (let i = 0; i < n; i++) {
    const r = Math.hypot(Xref[3 * i] - Xref[3 * node], Xref[3 * i + 1] - Xref[3 * node + 1], Xref[3 * i + 2] - Xref[3 * node + 2]);
    if (r >= R) continue;
    nodes.push(i); dist.push(r); wts.push(r <= full ? 1 : smooth((R - r) / (R - full)));
  }
  return { nodes, wts, dist };
}

// ------------------------------------------------------------------------------------------------ ZA: a run driven by a pointer track
// runTrack(knit, track, { gripNodes, Xref, clock, maxFrames, forceAwakeFrames }) -> the same record as runCase.
//   track: pointer samples (za_pointer.mjs), sample 0 the pointer going down; gripNodes: the grip points (node ids) the pointer may
//   take at this pose; Xref: the grid's rest (A1) for the patch. The driver (za_pointer.driver) picks the grip point nearest the
//   pointer within 6 px at the pose, turns every later sample into the drag in metres at the grip point's depth, and lets go when the
//   pointer is up or the drag passes the leash. After the release YB's settle and fade.
export function runTrack(knit, track, { gripNodes, Xref, clock = null, maxFrames = K.MAX_FRAMES, test = null, move = true } = {}) {
  const k = knit.k, n = knit.n;
  const cam = knit.meta.camera;
  const out = { disp: [], stretch: [], rows: [], timing: [], collider: [], constants: knit.k };
  const st = new Float32Array(knit.nCells);
  const push = (row) => {
    out.disp.push(Float32Array.from(knit.u));
    knit.cellStretch(st);
    out.stretch.push(Float32Array.from(st));
    out.rows.push(row);
  };
  const pix = gripPixels(cam, knit.X0, gripNodes);
  // ZD: the grip point's outward normal at the pose (the solver's input N0; patchMove makes it unit length); move = false: X = D (ZA's)
  const normalOf = move ? (node) => [knit.N0[3 * node], knit.N0[3 * node + 1], knit.N0[3 * node + 2]] : null;
  const drv = driver(cam, track, pix, { test, leash: k.LEASH, normalOf });
  let nU = null;
  if (drv.normal) { const l = Math.hypot(drv.normal[0], drv.normal[1], drv.normal[2]); nU = drv.normal.map((v) => v / l); }
  let teth0 = knit.tethHits;
  let grip = null, alphaG = null;
  const h2 = knit.h * knit.h;
  if (drv.picked) {
    grip = gripPatch(Xref, drv.picked.node, k.GRIP_R, k.GRIP_FULL);
    alphaG = Float64Array.from(grip.wts.map((wt) => 1 / (k.K_GRIP * wt * h2)));
    knit.lamG = new Float64Array(grip.nodes.length);
  }
  push({ f: 0, phase: "rest", awake: false, grip: false, pointer_px: [0, 0], drag_mm: 0, step_mm: 0, max_disp_mm: 0 });
  if (!grip) {
    out.summary = { picked: null, release_frame: null, asleep_frame: 0, fade: null, grip_nodes: [], grip_weights: [], grip_node: null };
    return out;
  }
  knit.wake();
  let released = false, releaseFrame = null, calm = 0, fade = null, asleepAt = null;
  const D = new Float64Array(3 * grip.nodes.length);
  for (let f = 1; f <= maxFrames; f++) {
    let target = null, phase = "free", pointer = [0, 0], dragMM = 0, moveRow = null;
    if (!released) {
      const a = drv.at(f);
      dragMM = a.drag_m * 1000;
      if (a.grip) {
        phase = "drag";
        pointer = a.pointer_px;
        // ZD: the patch's move X (zd_pointer.patchMove), not the drag D
        for (let g = 0; g < grip.nodes.length; g++) { D[3 * g] = a.X[0]; D[3 * g + 1] = a.X[1]; D[3 * g + 2] = a.X[2]; }
        target = { nodes: grip.nodes, alphaT: alphaG, D };
        if (nU) {
          const xn = a.X[0] * nU[0] + a.X[1] * nU[1] + a.X[2] * nU[2];
          const sl = Math.hypot(a.X[0] - xn * nU[0], a.X[1] - xn * nU[1], a.X[2] - xn * nU[2]);
          moveRow = { X_mm: a.X.map((v) => v * 1000), lift_mm: xn * 1000, slide_mm: sl * 1000 };
        }
      } else { released = true; releaseFrame = f; }
    }
    const t0 = clock ? clock() : 0n;
    let step = 0;
    if (fade) {
      phase = "fade";
      fade.k += 1;
      if (fade.k >= fade.N) { knit.u.fill(0); knit.v.fill(0); }
      else { const s = 1 - fade.k / fade.N; for (let q = 0; q < 3 * n; q++) knit.u[q] = fade.u0[q] * s; }
      const last = out.disp[out.disp.length - 1];
      for (let i = 0; i < n; i++) {
        const dx = knit.u[3 * i] - last[3 * i], dy = knit.u[3 * i + 1] - last[3 * i + 1], dz = knit.u[3 * i + 2] - last[3 * i + 2];
        step = Math.max(step, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
      if (fade.k >= fade.N) { knit.asleep = true; asleepAt = f; phase = "asleep"; }
    } else {
      step = knit.frame(target);
      if (released) {
        calm = step < k.SETTLE_MM / 1000 ? calm + 1 : 0;
        if (calm >= k.SETTLE_FRAMES) {
          const m = knit.maxDisp();
          if (m === 0) { knit.u.fill(0); knit.v.fill(0); knit.asleep = true; asleepAt = f; }
          else fade = { u0: Float64Array.from(knit.u), N: Math.max(1, Math.ceil(m * 1000 / k.FADE_STEP_MM)), k: 0, left_mm: m * 1000, began: f + 1 };
        }
      }
    }
    const t1 = clock ? clock() : 0n;
    out.timing.push(Number(t1 - t0) / 1e6);
    const tethF = knit.tethHits - teth0;
    teth0 = knit.tethHits;
    push({ f, phase: asleepAt === f ? "asleep" : phase, awake: asleepAt !== f, grip: target !== null, pointer_px: pointer, drag_mm: dragMM,
      step_mm: step * 1000, max_disp_mm: knit.maxDisp() * 1000, tether_corrections: tethF, move: moveRow });
    if (asleepAt !== null) break;
  }
  const held = grip.nodes.filter((i) => knit.w[i] !== 0);
  out.summary = { picked: { node: drv.picked.node, px: [drv.picked.x, drv.picked.y], depth_m: drv.picked.z, mm_per_px: drv.picked.z / cam.f * 1000 },
    release_frame: releaseFrame, asleep_frame: asleepAt, fade: fade ? { began: fade.began, frames: fade.N, left_mm: fade.left_mm } : null,
    grip_nodes: grip.nodes, grip_weights: grip.wts, grip_dist_mm: grip.dist.map((d) => d * 1000), held_nodes_unpinned: held,
    grip_node: drv.picked.node, mm_per_px: drv.picked.z / cam.f * 1000,
    grip_normal_unit: nU, tethers: knit.teth ? knit.teth.n : 0, tether_corrections_total: knit.tethHits };
  return out;
}

// ------------------------------------------------------------------------------------------------ writing a run
