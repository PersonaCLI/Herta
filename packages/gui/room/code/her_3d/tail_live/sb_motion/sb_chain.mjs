// SB (job L7c), step 7: the lamp's pull chain and its switch. Own code; no dependency outside this folder, no Node-only
// call; plain arrays of float64 in a fixed order; loads in Node and in a page.
//
// Units: room metres, kilograms, seconds, newtons; z up.
// THE CHAIN: 22 particles: the 21 beads (spec.chain.bead_rest) and the drop (its centre of mass, which lies on the last
// link's line below the drop's attachment: the description's drop body has its -z down the last link, so the drop and
// its cap hang as a rigid extension of the last link). Links (stiff, equal to their length):
//   eye -> bead 0: link_first + p (p = the plunger's travel: a pull draws p of cord out of the eye),
//   bead k -> bead k+1: link, bead 20 -> the drop's centre: link_last + dc (dc = the attachment to the drop body's
//   centre of mass, from sb_bodies.mjs).
// Masses from sb_bodies.mjs (each bead's body, the drop body with its cap).
// METHOD: stiff links imposed exactly by the constrained implicit midpoint rule, four sub-steps of 1/240 s a frame
// (substep() below says how). Tried first and replaced (tools/sb_chain_try.mjs, logs/chain_try_gauss_seidel.log and
// logs/chain_try_pbd_direct.log): position-based steps with Gauss-Seidel sweeps left links 9 % long (the drop is 45
// times a bead); with a direct solve of the links the links held but the energy rose on many frames.
// A held particle is kinematic and moves at most VMAX_HELD m/s.
// THE SWITCH (in sb_props.mjs, read from p after every sub-step): a click when p passes 9 mm while armed; armed again
// only once p has come back above 3 mm (p < 3 mm).
// THE LAMP'S SHAPES (from the description's room parts "Lamp stem", "Lamp knop", "Lamp shade", "Lamp shade rim" and
// the new socket; extents read from their meshes, tools/sb_bodies_try.mjs): the stem a cylinder of radius 0.008 from
// z 0.80 to 1.21; the socket a cylinder of radius 0.011 from z 1.133 to 1.153; the knop (an ellipsoid of radii 0.018,
// 0.018, 0.0144 at z 0.97) kept out as the cylinder that holds it (radius 0.018, z 0.9556 to 0.9844: conservative);
// the shade with its rim a solid frustum from z 1.197 (radius 0.108) to z 1.32 (radius 0.060). Each particle is a
// sphere (a bead: radius 0.0017); the drop is kept out as three spheres of radius 0.006 on its axis.
// ENERGY (J, relative to the rest hang): energy() below. The plunger is weightless (its gravity is in its preload).
import { sub3, add3, scl3, dot3, len3 } from "./sb_math.mjs";

export const CHAIN = {
  G: 9.81, TAU_AIR: 0.8, KAPPA: 1e10, NEWTON_ITERS: 40,
  F0: 0.5, K: 50, MP: 0.02, CP: 2.0, PMAX: 0.012,
  CLICK_AT: 0.009, REARM_AT: 0.003,
  VMAX_HELD: 1.5,
  AXIS: [7.14, 1.67],
  STEM: { r: 0.008, z0: 0.80, z1: 1.21 }, SOCKET: { r: 0.011, z0: 1.133, z1: 1.153 },
  KNOP: { r: 0.018, z0: 0.9556, z1: 0.9844 },
  SHADE: { z0: 1.197, r0: 0.108, z1: 1.32, r1: 0.060 },
  DROP_R: 0.006, DROP_SPHERES: [0.012, 0.0216, 0.0282],
};

export function createChain(spec, inertias, { plunger = true, shapes = true } = {}) {
  const ch = spec.chain;
  const n = ch.beads + 1; // particles: beads + the drop
  const bead = inertias.find((b) => b.name === "lamp.bead00");
  const drop = inertias.find((b) => b.name === "lamp.drop");
  const dc = -drop.com[2]; // the drop body's centre lies dc below its attachment, on its -z axis
  if (Math.abs(drop.com[0]) > 1e-12 || Math.abs(drop.com[1]) > 1e-12) throw new Error("sb_chain: drop centre off its axis");
  const mass = [], w = [], L = [];
  for (let i = 0; i < ch.beads; i++) { mass.push(inertias.find((b) => b.name === `lamp.bead${String(i).padStart(2, "0")}`).mass); }
  mass.push(drop.mass);
  for (let i = 0; i < n; i++) w.push(1 / mass[i]);
  L.push(ch.link_first);
  for (let i = 1; i < ch.beads; i++) L.push(ch.link);
  L.push(ch.link_last + dc);
  const eye = ch.eye.slice();
  const rad = [];
  for (let i = 0; i < ch.beads; i++) rad.push(ch.bead_r);
  rad.push(CHAIN.DROP_R);
  // rest places
  const xr = [];
  for (let i = 0; i < ch.beads; i++) xr.push(ch.bead_rest[i].slice());
  const att = [ch.drop_rest[0][3], ch.drop_rest[1][3], ch.drop_rest[2][3]];
  xr.push([att[0], att[1], att[2] - dc]);
  let peRest = 0;
  for (let i = 0; i < n; i++) peRest += mass[i] * CHAIN.G * xr[i][2];

  const S = { x: xr.map((p) => p.slice()), xo: xr.map((p) => p.slice()), v: xr.map(() => [0, 0, 0]), p: 0, po: 0, vp: 0 };
  // reach of particle j from the eye (the links above it straight, the plunger at its stop)
  const reach = [];
  { let s = (plunger ? CHAIN.PMAX : 0); for (let i = 0; i < n; i++) { s += L[i]; reach.push(s); } }

  // push a sphere (centre c, radius r) out of the shapes; returns the push vector and the clearance before it
  function cylPush(c, r, cyl) {
    const dx = c[0] - CHAIN.AXIS[0], dy = c[1] - CHAIN.AXIS[1];
    const rho = Math.sqrt(dx * dx + dy * dy);
    const R = cyl.r + r, z0 = cyl.z0 - r, z1 = cyl.z1 + r;
    // clearance (signed, conservative box-like distance in the r-z half plane)
    const outR = rho - R, outD = z0 - c[2], outU = c[2] - z1;
    const clear = Math.max(outR, outD, outU);
    if (clear >= 0) return { push: null, clear };
    // the smallest way out
    const pr = R - rho, pd = c[2] - z0, pu = z1 - c[2];
    if (pr <= pd && pr <= pu) {
      if (rho > 1e-12) return { push: [dx / rho * pr, dy / rho * pr, 0], clear };
      return { push: [pr, 0, 0], clear };
    }
    if (pd <= pu) return { push: [0, 0, -pd], clear };
    return { push: [0, 0, pu], clear };
  }
  function shadePush(c, r) {
    const Sh = CHAIN.SHADE;
    const dx = c[0] - CHAIN.AXIS[0], dy = c[1] - CHAIN.AXIS[1];
    const rho = Math.sqrt(dx * dx + dy * dy);
    const zc = c[2] < Sh.z0 ? Sh.z0 : c[2] > Sh.z1 ? Sh.z1 : c[2];
    const Rz = Sh.r0 + (Sh.r1 - Sh.r0) * (zc - Sh.z0) / (Sh.z1 - Sh.z0);
    const outR = rho - (Rz + r), outD = (Sh.z0 - r) - c[2], outU = c[2] - (Sh.z1 + r);
    const clear = Math.max(outR, outD, outU);
    if (clear >= 0) return { push: null, clear };
    const pr = Rz + r - rho, pd = c[2] - (Sh.z0 - r);
    if (pr <= pd) return { push: rho > 1e-12 ? [dx / rho * pr, dy / rho * pr, 0] : [pr, 0, 0], clear };
    return { push: [0, 0, -pd], clear };
  }
  const SHAPES = [["stem", (c, r) => cylPush(c, r, CHAIN.STEM)], ["socket", (c, r) => cylPush(c, r, CHAIN.SOCKET)], ["knop", (c, r) => cylPush(c, r, CHAIN.KNOP)], ["shade", shadePush]];
  // the test spheres of particle i (a bead: itself; the drop: three spheres on the last link's line below its attachment)
  function spheres(x, i) {
    if (i < n - 1) return [[x[i], rad[i]]];
    const a = x[n - 2], b = x[n - 1];
    const d = sub3(b, a), l = len3(d), u = scl3(d, 1 / l);
    const at = add3(a, scl3(u, ch.link_last));
    return CHAIN.DROP_SPHERES.map((s) => [add3(at, scl3(u, s)), CHAIN.DROP_R]);
  }
  // push particle i out (one pass over its spheres and the shapes); returns true if it moved
  function pushOut(x, i) {
    let moved = false;
    for (let si = 0; si < SHAPES.length; si++) {
      const sp = spheres(x, i);
      for (let k = 0; k < sp.length; k++) {
        const r = SHAPES[si][1](sp[k][0], sp[k][1]);
        if (r.push) { x[i] = add3(x[i], r.push); moved = true; }
      }
    }
    return moved;
  }
  // the least clearance of every particle to every shape (m; negative = inside), and which
  function clearance(x) {
    let best = Infinity, which = null;
    for (let i = 0; i < n; i++) {
      const sp = spheres(x, i);
      for (let si = 0; si < SHAPES.length; si++) for (let k = 0; k < sp.length; k++) {
        const r = SHAPES[si][1](sp[k][0], sp[k][1]);
        if (r.clear < best) { best = r.clear; which = `${i < n - 1 ? "bead " + i : "drop"} / ${SHAPES[si][0]}`; }
      }
    }
    return { clear: best, which };
  }
  // clamp a held particle's target: within its reach of the eye; and it does not pass into a shape: the target is
  // swept from the particle's present place in steps of at most SWEEP and stops at the last place clear of every
  // shape (a hand cannot pull a bead through the stem or round it). A target equal to the present place is returned
  // unchanged, bit for bit.
  const SWEEP = 0.0005;
  function inside(x, j) {
    const sp = spheres(x, j);
    for (let si = 0; si < SHAPES.length; si++) for (let k = 0; k < sp.length; k++) if (SHAPES[si][1](sp[k][0], sp[k][1]).clear < 0) return true;
    return false;
  }
  function clampTarget(j, T) {
    let t = T.slice();
    const d = sub3(t, eye), l = len3(d);
    const rj = reach[j] * (1 - 1e-9);
    if (l > rj) t = add3(eye, scl3(d, rj / l));
    if (shapes) {
      const from = S.x[j];
      const m = sub3(t, from), ml = len3(m);
      if (ml === 0) return from.slice();
      const steps = Math.floor(ml / SWEEP) + 1;
      const tmp = S.x.map((p) => p);
      let last = from.slice();
      for (let s = 1; s <= steps; s++) {
        const q = s === steps ? t : add3(from, scl3(m, s / steps));
        tmp[j] = q;
        if (inside(tmp, j)) return last;
        last = q;
      }
    }
    return t;
  }
  // THE LINKS, all at once: Newton steps on the constraints C_k = |x_k - x_(k-1)| - L_k (x_(-1) = the eye,
  // L_0 = link_first + p). Each step solves (J W J^T) dl = -C, which for a chain is tridiagonal (Thomas algorithm, in
  // order), then x += W J^T dl and p += -wp dl_0. The plunger takes part while it is off its stops; a step that would
  // take it past a stop puts it on the stop and holds it there for the rest of the sub-step (wp = 0).
  const NEWTON = 8, NEWTON_AFTER_PUSH = 4;
  const st = { free: true };
  function newton(x, wv, iters) {
    const wpAll = plunger ? 1 / CHAIN.MP : 0;
    for (let it = 0; it < iters; it++) {
      const nk = [], C = [];
      for (let k = 0; k < n; k++) {
        const a = k === 0 ? eye : x[k - 1];
        const d = sub3(x[k], a), l = len3(d);
        nk.push(l > 1e-15 ? scl3(d, 1 / l) : [0, 0, -1]);
        C.push(l - (k === 0 ? L[0] + S.p : L[k]));
      }
      const wp = st.free ? wpAll : 0;
      const dg = [], of = [], rhs = [];
      for (let k = 0; k < n; k++) {
        dg.push((k === 0 ? wp : wv(k - 1)) + wv(k));
        of.push(k + 1 < n ? -wv(k) * dot3(nk[k], nk[k + 1]) : 0);
        rhs.push(-C[k]);
      }
      // a row whose particles cannot move (both ends held or fixed) is left out
      for (let k = 0; k < n; k++) if (!(dg[k] > 1e-30)) { dg[k] = 1; rhs[k] = 0; if (k > 0) of[k - 1] = 0; of[k] = 0; }
      // Thomas: forward sweep then back substitution
      const cp = [], dp = [];
      for (let k = 0; k < n; k++) {
        const lo = k > 0 ? of[k - 1] : 0;
        const den = dg[k] - (k > 0 ? lo * cp[k - 1] : 0);
        cp.push(k + 1 < n ? of[k] / den : 0);
        dp.push((rhs[k] - (k > 0 ? lo * dp[k - 1] : 0)) / den);
      }
      const dl = new Array(n);
      for (let k = n - 1; k >= 0; k--) dl[k] = dp[k] - (k + 1 < n ? cp[k] * dl[k + 1] : 0);
      for (let k = 0; k < n; k++) {
        const wk = wv(k);
        if (wk === 0) continue;
        const nx = k + 1 < n ? dl[k + 1] : 0;
        x[k] = [x[k][0] + wk * (nk[k][0] * dl[k] - (k + 1 < n ? nk[k + 1][0] * nx : 0)),
          x[k][1] + wk * (nk[k][1] * dl[k] - (k + 1 < n ? nk[k + 1][1] * nx : 0)),
          x[k][2] + wk * (nk[k][2] * dl[k] - (k + 1 < n ? nk[k + 1][2] * nx : 0))];
      }
      if (wp !== 0) {
        S.p = S.p - wp * dl[0];
        if (S.p < 0) { S.p = 0; st.free = false; }
        if (S.p > CHAIN.PMAX) { S.p = CHAIN.PMAX; st.free = false; }
      }
    }
  }
  // THE SUB-STEP: the constrained implicit midpoint rule (energy-exact for this system: the kinetic energy and the
  // spring are quadratic, gravity is linear and the links are imposed as g_k = |x_k - x_(k-1)|^2 - L_k^2 = 0 with their
  // gradient at the midpoint, so without drag E(end) = E(start) exactly, and the drag, a force -m v_mid / TAU_AIR on
  // each particle and -CP vp_mid on the plunger, takes h m |v_mid|^2 / TAU_AIR away). Unknowns: the end places x1, the
  // multipliers lam (one a link) and the plunger's end travel p1. Equations, per free particle i:
  //   Phi_i = x1_i - xt_i - (h b / 2) w_i f_i = 0,  xt_i = x0_i + (h/2) (v0_i (1 + a) + b g),
  //   f_i = -2 lam_i D_i + 2 lam_(i+1) D_(i+1),  D_k = xm_k - xm_(k-1)  (xm = (x0 + x1) / 2, xm_(-1) = the eye),
  //   a = (1 - h/(2 TAU)) / (1 + h/(2 TAU)),  b = h / (1 + h/(2 TAU))   (so that v1 = a v0 + b (g + w f), x1 = x0 + h (v0 + v1)/2);
  // per link: r_k = |x1_k - x1_(k-1)|^2 - L_k^2 = 0 (L_0 = link_first + p1); the plunger:
  //   Phi_p = p1 (1 + kap) - P0 - (h bp / MP) lam_0 (link_first + pm) = 0  (the same rule with the force
  //   -(F0 + K pm) - CP vp_mid + 2 lam_0 (link_first + pm), pm = (p0 + p1) / 2).
  // FULL NEWTON steps (CH_NEWTON, warm-started from the last sub-step's lam): d(Phi)/d(x1) is a scalar tridiagonal
  // matrix T times the 3 x 3 identity (T_ii = 1 + (h b/2) w_i (lam_i + lam_(i+1)), T_i,i-1 = -(h b/2) w_i lam_i,
  // T_i,i+1 = -(h b/2) w_i lam_(i+1)); the multipliers' step comes from the dense Schur system (C T^-1 B) dlam =
  // r - C T^-1 Phi (22 x 22, Gaussian elimination with partial pivoting, in order), then dx1 = -T^-1 (Phi + B dlam).
  // (A step that kept D fixed within the Newton step diverged: for a bead (h b / 2) w lam is about 0.9.)
  // THE LINKS' COMPLIANCE: r_k = g_k(x1) - lam_k / KAPPA = 0, i.e. each link is a very stiff spring of energy
  // 1/2 KAPPA g_k^2 imposed implicitly at the end of the step (lam = KAPPA g(x1)), which only takes energy away
  // (the step loses KAPPA/2 (g1 - g0)^2). Without it a bead held at the end of its reach (the links above it straight
  // between two fixed points) made the system singular and Newton diverged (tools/sb_chain_debug.mjs). KAPPA = 1e10
  // stretches a link of 4.4 mm by about 3e-4 of its length under 1 N.
  // v1 = 2 (x1 - x0) / h - v0. A held particle is kinematic (inverse mass 0, x1 its target; its end velocity
  // (x1 - x0) / h). The plunger's stops: a solve that takes p past 0 or PMAX is made again with p held on the stop
  // (its rate 0). Then, only if a particle is inside a shape: it is pushed out, its velocity into the shape removed,
  // and the links projected again by position.
  const CH_NEWTON = CHAIN.NEWTON_ITERS;
  const stats = { calls: 0, iters: 0, unconverged: 0 };
  const lamPrev = new Array(n).fill(0);
  function thomas3(td, tl, tu, rhs) {
    // T y = rhs for 3 columns at once (rhs: n x [3]); in order
    const cp = new Array(n), dp = new Array(n), y = new Array(n);
    for (let k = 0; k < n; k++) {
      const den = td[k] - (k > 0 ? tl[k] * cp[k - 1] : 0);
      cp[k] = k + 1 < n ? tu[k] / den : 0;
      const pr = k > 0 ? dp[k - 1] : [0, 0, 0];
      const lk = k > 0 ? tl[k] : 0;
      dp[k] = [(rhs[k][0] - lk * pr[0]) / den, (rhs[k][1] - lk * pr[1]) / den, (rhs[k][2] - lk * pr[2]) / den];
    }
    for (let k = n - 1; k >= 0; k--) {
      const nx = k + 1 < n ? y[k + 1] : [0, 0, 0];
      y[k] = [dp[k][0] - cp[k] * nx[0], dp[k][1] - cp[k] * nx[1], dp[k][2] - cp[k] * nx[2]];
    }
    return y;
  }
  function denseSolve(A, rhs) {
    const m = rhs.length;
    const M = A.map((r) => r.slice()), x = rhs.slice();
    for (let c = 0; c < m; c++) {
      let piv = c, best = Math.abs(M[c][c]);
      for (let r = c + 1; r < m; r++) { const v = Math.abs(M[r][c]); if (v > best) { best = v; piv = r; } }
      if (piv !== c) { const t = M[c]; M[c] = M[piv]; M[piv] = t; const u = x[c]; x[c] = x[piv]; x[piv] = u; }
      const d = M[c][c];
      if (!(Math.abs(d) > 1e-300)) { M[c][c] = 1; x[c] = 0; continue; }
      for (let r = c + 1; r < m; r++) {
        const f = M[r][c] / d;
        if (f === 0) continue;
        for (let k = c; k < m; k++) M[r][k] -= f * M[c][k];
        x[r] -= f * x[c];
      }
    }
    const out = new Array(m);
    for (let r = m - 1; r >= 0; r--) {
      let s = x[r];
      for (let k = r + 1; k < m; k++) s -= M[r][k] * out[k];
      out[r] = s / M[r][r];
    }
    return out;
  }
  function solveMid(h, held, x0, v0, p0, vp0, pLock) {
    const tc = 1 / CHAIN.TAU_AIR;
    const a = (1 - h * tc / 2) / (1 + h * tc / 2), b = h / (1 + h * tc / 2);
    const cpm = CHAIN.CP / CHAIN.MP;
    const ap = (1 - h * cpm / 2) / (1 + h * cpm / 2), bp = h / (1 + h * cpm / 2);
    const kap = h * bp * CHAIN.K / (4 * CHAIN.MP);
    const P0 = p0 + (h / 2) * (vp0 * (1 + ap) + bp * (-(CHAIN.F0 + CHAIN.K * p0 / 2)) / CHAIN.MP);
    const isHeld = (i) => held !== null && held.j === i;
    const wv = (i) => (isHeld(i) ? 0 : w[i]);
    const hb2 = (h * b) / 2;
    const lam = lamPrev.slice();
    const xt = new Array(n), x1 = new Array(n);
    for (let i = 0; i < n; i++) {
      if (isHeld(i)) { xt[i] = held.x1.slice(); x1[i] = held.x1.slice(); continue; }
      xt[i] = [x0[i][0] + (h / 2) * (v0[i][0] * (1 + a)), x0[i][1] + (h / 2) * (v0[i][1] * (1 + a)), x0[i][2] + (h / 2) * (v0[i][2] * (1 + a) - b * CHAIN.G)];
      x1[i] = xt[i].slice();
    }
    let p1 = pLock === null ? p0 : pLock;
    for (let it = 0; it < CH_NEWTON; it++) {
      const D = new Array(n), E = new Array(n), r = new Array(n);
      for (let k = 0; k < n; k++) {
        const am = k === 0 ? eye : [(x0[k - 1][0] + x1[k - 1][0]) / 2, (x0[k - 1][1] + x1[k - 1][1]) / 2, (x0[k - 1][2] + x1[k - 1][2]) / 2];
        D[k] = sub3([(x0[k][0] + x1[k][0]) / 2, (x0[k][1] + x1[k][1]) / 2, (x0[k][2] + x1[k][2]) / 2], am);
        E[k] = sub3(x1[k], k === 0 ? eye : x1[k - 1]);
        const Lk = k === 0 ? L[0] + p1 : L[k];
        r[k] = dot3(E[k], E[k]) - Lk * Lk - lam[k] / CHAIN.KAPPA;
      }
      const Phi = new Array(n), td = new Array(n), tl = new Array(n), tu = new Array(n);
      for (let i = 0; i < n; i++) {
        const wi = wv(i), lnext = i + 1 < n ? lam[i + 1] : 0;
        const f = [-2 * lam[i] * D[i][0], -2 * lam[i] * D[i][1], -2 * lam[i] * D[i][2]];
        if (i + 1 < n) { f[0] += 2 * lnext * D[i + 1][0]; f[1] += 2 * lnext * D[i + 1][1]; f[2] += 2 * lnext * D[i + 1][2]; }
        Phi[i] = [x1[i][0] - xt[i][0] - hb2 * wi * f[0], x1[i][1] - xt[i][1] - hb2 * wi * f[1], x1[i][2] - xt[i][2] - hb2 * wi * f[2]];
        td[i] = 1 + hb2 * wi * (lam[i] + lnext);
        tl[i] = -hb2 * wi * lam[i];
        tu[i] = -hb2 * wi * lnext;
      }
      // the plunger
      const pFree = pLock === null;
      const Lm = L[0] + (p0 + p1) / 2;
      let Phip = 0, Tpp = 1, Bp0 = 0, C0p = 0;
      if (pFree) {
        Phip = p1 * (1 + kap) - P0 - (h * bp / CHAIN.MP) * lam[0] * Lm;
        Tpp = 1 + kap - (h * bp / CHAIN.MP) * lam[0] / 2;
        Bp0 = -(h * bp / CHAIN.MP) * Lm;
        C0p = -2 * (L[0] + p1);
      }
      // converged: every link's residual under 1e-12 of its length squared, every particle's under 1e-13 m
      {
        let done = it > 0 && Math.abs(Phip) < 1e-13;
        for (let k = 0; k < n && done; k++) {
          const Lk = k === 0 ? L[0] + p1 : L[k];
          if (!(Math.abs(r[k]) < 1e-12 * Lk * Lk)) done = false;
          else if (!(Math.abs(Phi[k][0]) < 1e-13 && Math.abs(Phi[k][1]) < 1e-13 && Math.abs(Phi[k][2]) < 1e-13)) done = false;
        }
        if (done) { stats.iters += it; stats.calls += 1; break; }
        if (it === CH_NEWTON - 1) { stats.unconverged += 1; stats.calls += 1; stats.iters += it + 1; }
      }
      // Y = T^-1 B (one 3-vector column a multiplier), z = T^-1 Phi
      const z = thomas3(td, tl, tu, Phi);
      const Y = new Array(n);
      for (let l = 0; l < n; l++) {
        const col = new Array(n);
        for (let i = 0; i < n; i++) col[i] = [0, 0, 0];
        const wl = wv(l);
        col[l] = [h * b * wl * D[l][0], h * b * wl * D[l][1], h * b * wl * D[l][2]];
        if (l > 0) { const wm = wv(l - 1); col[l - 1] = [-h * b * wm * D[l][0], -h * b * wm * D[l][1], -h * b * wm * D[l][2]]; }
        Y[l] = thomas3(td, tl, tu, col);
      }
      const Sm = new Array(n), rhs = new Array(n);
      for (let k = 0; k < n; k++) {
        const row = new Array(n);
        for (let l = 0; l < n; l++) {
          const yk = Y[l][k], ym = k > 0 ? Y[l][k - 1] : [0, 0, 0];
          row[l] = 2 * (E[k][0] * (yk[0] - ym[0]) + E[k][1] * (yk[1] - ym[1]) + E[k][2] * (yk[2] - ym[2]));
        }
        Sm[k] = row;
        const zk = z[k], zm = k > 0 ? z[k - 1] : [0, 0, 0];
        rhs[k] = r[k] - 2 * (E[k][0] * (zk[0] - zm[0]) + E[k][1] * (zk[1] - zm[1]) + E[k][2] * (zk[2] - zm[2]));
      }
      for (let k = 0; k < n; k++) Sm[k][k] += 1 / CHAIN.KAPPA;
      if (pFree) { Sm[0][0] += C0p * Bp0 / Tpp; rhs[0] -= C0p * Phip / Tpp; }
      const dl = denseSolve(Sm, rhs);
      for (let i = 0; i < n; i++) {
        if (isHeld(i)) continue;
        let s0 = z[i][0], s1 = z[i][1], s2 = z[i][2];
        for (let l = 0; l < n; l++) { const y = Y[l][i]; s0 += y[0] * dl[l]; s1 += y[1] * dl[l]; s2 += y[2] * dl[l]; }
        x1[i] = [x1[i][0] - s0, x1[i][1] - s1, x1[i][2] - s2];
      }
      for (let k = 0; k < n; k++) lam[k] = lam[k] + dl[k];
      if (pFree) p1 = p1 + (-Phip - Bp0 * dl[0]) / Tpp;
    }
    const v1 = new Array(n);
    for (let i = 0; i < n; i++) {
      if (isHeld(i)) v1[i] = [(x1[i][0] - x0[i][0]) / h, (x1[i][1] - x0[i][1]) / h, (x1[i][2] - x0[i][2]) / h];
      else v1[i] = [2 * (x1[i][0] - x0[i][0]) / h - v0[i][0], 2 * (x1[i][1] - x0[i][1]) / h - v0[i][1], 2 * (x1[i][2] - x0[i][2]) / h - v0[i][2]];
    }
    const vp1 = pLock === null ? 2 * (p1 - p0) / h - vp0 : 0;
    // converged? every value a number and every link within about 1 % of its length (squared form within 0.02)
    let ok = Number.isFinite(p1);
    for (let k = 0; k < n && ok; k++) {
      const e = sub3(x1[k], k === 0 ? eye : x1[k - 1]), Lk = k === 0 ? L[0] + p1 : L[k];
      const r = (dot3(e, e) - Lk * Lk) / (Lk * Lk);
      if (!(Math.abs(r) < 0.02)) ok = false;
    }
    return { x1, v1, p1, vp1, lam, ok };
  }
  // one sub-step of h; held = null or { j, target: [x,y,z] (already clamped) }
  function substep(h, held) {
    const x0 = S.x.map((p) => p.slice()), v0 = S.v.map((p) => p.slice());
    const Estart = held ? 0 : energy();
    for (let i = 0; i < n; i++) S.xo[i] = x0[i];
    S.po = S.p;
    let hd = null;
    if (held) {
      const T = held.target, cur = x0[held.j];
      const d = sub3(T, cur), l = len3(d), lim = CHAIN.VMAX_HELD * h;
      hd = { j: held.j, x1: l > lim ? add3(cur, scl3(d, lim / l)) : T.slice() };
    }
    let R = solveMid(h, hd, x0, v0, S.p, S.vp, plunger ? null : 0);
    // the plunger's stops: a free solve that takes p past a stop, or that gives no number (the plunger's own row
    // loses its diagonal when a pull holds the cord hard: 1 + kap - (h bp / MP) lam_0 / 2 goes through 0), is made
    // again with p held on a stop: the stop it passed, or (no number) the stop nearer its present travel.
    if (plunger && !(Number.isFinite(R.p1) && R.p1 >= 0 && R.p1 <= CHAIN.PMAX)) {
      const lock = Number.isFinite(R.p1) ? (R.p1 < 0 ? 0 : CHAIN.PMAX) : (S.p > CHAIN.PMAX / 2 ? CHAIN.PMAX : 0);
      R = solveMid(h, hd, x0, v0, S.p, S.vp, lock);
    }
    if (R.ok) {
      for (let k = 0; k < n; k++) lamPrev[k] = R.lam[k];
      S.x = R.x1.map((p) => p.slice());
      S.v = R.v1.map((p) => p.slice());
      S.p = R.p1; S.vp = R.vp1;
    } else {
      // THE FALL-BACK (a solve that gives no number or leaves a link more than about 1 % off: a violent sub-step, e.g.
      // the plunger slamming on its stop with the cord moving): a position step, x = x0 + h v0 - h^2 g z, the links
      // projected by position (newton() above, the plunger free between its stops), v = (x - x0) / h; and then, if the
      // energy() came out above the sub-step's starting energy, every velocity (and the plunger's) is scaled down so
      // that it does not (to 0 if even that is not enough). Counted in diag.fallback.
      const E0 = energy();
      const wvf = (i) => (hd && hd.j === i ? 0 : w[i]);
      for (let i = 0; i < n; i++) {
        if (hd && hd.j === i) { S.x[i] = hd.x1.slice(); continue; }
        S.x[i] = [x0[i][0] + h * v0[i][0], x0[i][1] + h * v0[i][1], x0[i][2] + h * v0[i][2] - h * h * CHAIN.G];
      }
      if (plunger) { let pp = S.p + h * S.vp; pp = pp < 0 ? 0 : pp > CHAIN.PMAX ? CHAIN.PMAX : pp; S.p = pp; }
      st.free = plunger;
      newton(S.x, wvf, NEWTON);
      for (let i = 0; i < n; i++) S.v[i] = [(S.x[i][0] - x0[i][0]) / h, (S.x[i][1] - x0[i][1]) / h, (S.x[i][2] - x0[i][2]) / h];
      S.vp = plunger ? (S.p - S.po) / h : 0;
      for (let k = 0; k < n; k++) lamPrev[k] = 0;
      const E1 = energy();
      if (E1 > E0) {
        let ke = 0.5 * CHAIN.MP * S.vp * S.vp;
        for (let i = 0; i < n; i++) ke += 0.5 * mass[i] * dot3(S.v[i], S.v[i]);
        const room = E0 - (E1 - ke);
        const s = room > 0 && ke > 0 ? Math.sqrt(room / ke) : 0;
        for (let i = 0; i < n; i++) S.v[i] = scl3(S.v[i], s);
        S.vp = S.vp * s;
      }
      diag.fallback++;
    }
    if (shapes) {
      let any = false;
      for (let i = 0; i < n; i++) {
        if (hd && hd.j === i) continue;
        const before = S.x[i];
        if (pushOut(S.x, i)) {
          any = true;
          const d = sub3(S.x[i], before), l = len3(d);
          const nn = scl3(d, 1 / l), vn = dot3(S.v[i], nn);
          if (vn < 0) S.v[i] = sub3(S.v[i], scl3(nn, vn));
        }
      }
      if (any) {
        const wv = (i) => (hd && hd.j === i ? 0 : w[i]);
        st.free = false;
        newton(S.x, wv, NEWTON_AFTER_PUSH);
        diag.contactSteps++;
      }
    }
    // THE FAIL-SAFE: a sub-step that leaves a value that is not a number, or a link more than 5 % from its length,
    // is undone: the chain goes back to the sub-step's start, at rest (velocities 0), and it is counted (diag.failsafe).
    let ok = Number.isFinite(S.p) && Number.isFinite(S.vp);
    for (let k = 0; k < n && ok; k++) {
      const e = sub3(S.x[k], k === 0 ? eye : S.x[k - 1]), Lk = k === 0 ? L[0] + S.p : L[k];
      const r = len3(e) / Lk;
      if (!(r > 0.95 && r < 1.05) || !Number.isFinite(S.v[k][0] + S.v[k][1] + S.v[k][2])) { ok = false; diag.lastFail = { k, r, p: S.p, po: S.po, vpLast: S.vp }; }
    }
    if (!ok) {
      S.x = x0.map((p) => p.slice());
      for (let i = 0; i < n; i++) S.v[i] = [0, 0, 0];
      S.p = S.po; S.vp = 0;
      for (let k = 0; k < n; k++) lamPrev[k] = 0;
      diag.failsafe++;
    }
    // THE ENERGY GUARD (only while no particle is held: a hand may do work): the stops and the lamp's shapes are
    // inelastic, so a sub-step must not end with more energy() than it began with. If it does (a stop's lock or a
    // push out of a shape moved the cord against the spring or gravity), every velocity and the plunger's are scaled
    // down so that it does not; if the places alone hold more energy than the start, the sub-step is undone (back to
    // its start with every velocity 0; counted in diag.guardExcess). Counted in diag.guard.
    if (!hd) {
      const E1 = energy();
      if (E1 > Estart) {
        let ke = 0.5 * CHAIN.MP * S.vp * S.vp;
        for (let i = 0; i < n; i++) ke += 0.5 * mass[i] * dot3(S.v[i], S.v[i]);
        const room = Estart - (E1 - ke);
        const s = room > 0 && ke > 0 ? Math.sqrt(room / ke) : 0;
        for (let i = 0; i < n; i++) S.v[i] = scl3(S.v[i], s);
        S.vp = S.vp * s;
        diag.guard++;
        if (!(room > 0)) {
          // the places alone hold more: the sub-step is undone (back to its start, at rest: energy() then is the start's
          // less its kinetic energy)
          S.x = x0.map((p) => p.slice());
          for (let i = 0; i < n; i++) S.v[i] = [0, 0, 0];
          S.p = S.po; S.vp = 0;
          for (let k = 0; k < n; k++) lamPrev[k] = 0;
          diag.guardExcess++;
        }
      }
    }
  }
  const diag = { failsafe: 0, contactSteps: 0, fallback: 0, guard: 0, guardExcess: 0 };
  // the thing's energy (J), relative to the rest hang: sum 1/2 m |v|^2 + m g (z - z_rest) + 1/2 MP vp^2 + F0 p + 1/2 K p^2
  // (the quantity the midpoint rule keeps exactly when there is no drag, no stop and no shape)
  function energy() {
    let E = 0;
    for (let i = 0; i < n; i++) E += 0.5 * mass[i] * dot3(S.v[i], S.v[i]) + mass[i] * CHAIN.G * S.x[i][2];
    E -= peRest;
    for (let k = 0; k < n; k++) {
      const e = sub3(S.x[k], k === 0 ? eye : S.x[k - 1]), Lk = k === 0 ? L[0] + S.p : L[k];
      const g = dot3(e, e) - Lk * Lk;
      E += 0.5 * CHAIN.KAPPA * g * g;
    }
    if (plunger) E += 0.5 * CHAIN.MP * S.vp * S.vp + CHAIN.F0 * S.p + 0.5 * CHAIN.K * S.p * S.p;
    return E;
  }
  function links() {
    const out = [len3(sub3(S.x[0], eye)) / (L[0] + S.p)];
    for (let i = 1; i < n; i++) out.push(len3(sub3(S.x[i], S.x[i - 1])) / L[i]);
    return out;
  }
  // the drop body's world matrix: origin at its attachment, -z down the last link (the least turn from world -z)
  function dropMatrix() {
    const a = S.x[n - 2], b = S.x[n - 1];
    const dd = sub3(b, a), l = len3(dd), u = scl3(dd, 1 / l);
    const at = add3(a, scl3(u, ch.link_last));
    const vx = u[1], vy = -u[0], c = -u[2];
    let R;
    if (c > -1 + 1e-12) {
      const k = 1 / (1 + c);
      R = [
        [1 - k * vy * vy, k * vx * vy, vy],
        [k * vx * vy, 1 - k * vx * vx, -vx],
        [-vy, vx, 1 - k * (vx * vx + vy * vy)],
      ];
    } else R = [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
    return [[R[0][0], R[0][1], R[0][2], at[0]], [R[1][0], R[1][1], R[1][2], at[1]], [R[2][0], R[2][1], R[2][2], at[2]], [0, 0, 0, 1]];
  }
  function zeroVelocities() { for (let i = 0; i < n; i++) S.v[i] = [0, 0, 0]; S.vp = 0; }
  return { S, n, mass, L, dc, eye, reach, rad, diag, stats, lamPrev, st, solveMid, substep, energy, links, clearance, clampTarget, dropMatrix, zeroVelocities, rest: xr };
}
