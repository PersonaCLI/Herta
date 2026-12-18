// SB (job L7c), step 4: the armillary's three rotors (the cage, the silver ring, the quartz core), each turning by
// itself about the one fixed polar axis (the z axis of A, spec body "armillary.fixed"). Own code; no dependency outside
// this folder, no Node-only call; float64 in a fixed order.
//
// Each rotor: I a' = tau, I = the body's inertia about the polar axis (J_zz about A's origin, sb_bodies.mjs; the
// axis passes through A's origin, the armillary's centre, so the products of inertia do not enter: a body turning
// about a fixed axis has T = 1/2 J_zz w^2). Pin friction: tau = -(I / TAU) w - I D tanh(w / 0.02), TAU = 8 s (cage),
// 6 s (silver), 10 s (core), D = 0.015 rad/s^2. With friction off the rate's derivative is exactly 0 and RK4 keeps the
// rate's bits. State per rotor: [angle, rate]; RK4 with step h. The hold: one joint (sb_hold.mjs).
import { rot3, mul33, mv3, mtv3, cross3, sub3, add3, project, projectDeriv } from "./sb_math.mjs";
import { dlsRates, HOLD } from "./sb_hold.mjs";

export const ROTOR_FRICTION = { TAU: [8, 6, 10], D: 0.015, W0: 0.02 };
export const ROTOR_NAMES = ["cage", "silver", "core"];

export function createRotors(spec, inertias, cam) {
  const fixed = spec.bodies.find((b) => b.name === "armillary.fixed");
  const W = fixed.world;
  const R0 = [[W[0][0], W[0][1], W[0][2]], [W[1][0], W[1][1], W[1][2]], [W[2][0], W[2][1], W[2][2]]];
  const c = [W[0][3], W[1][3], W[2][3]];
  const I = [], rest = [];
  for (let k = 0; k < 3; k++) {
    const b = spec.bodies.find((q) => q.name === `armillary.${ROTOR_NAMES[k]}`);
    const J = b.joint;
    if (J.index !== k || J.origin[0] !== 0 || J.origin[1] !== 0 || J.origin[2] !== 0 || J.axis[0] !== 0 || J.axis[1] !== 0 || J.axis[2] !== 1 || b.parent !== "armillary.fixed") throw new Error("sb_rotors: not a rotor about A's z");
    I.push(inertias.find((q) => q.name === b.name).J[2][2]);
    rest.push((J.rest_deg * Math.PI) / 180);
  }
  const axis = mv3(R0, [0, 0, 1]);
  function friction(k, w) { const F = ROTOR_FRICTION; return -(I[k] / F.TAU[k]) * w - I[k] * F.D * Math.tanh(w / F.W0); }
  function energy(st) { let E = 0; for (let k = 0; k < 3; k++) E += 0.5 * I[k] * st[2 * k + 1] * st[2 * k + 1]; return E; }
  function Rz(a) { const s = Math.sin(a), co = Math.cos(a); return [[co, -s, 0], [s, co, 0], [0, 0, 1]]; }
  function heldX(a, pb) { return add3(c, mv3(mul33(R0, Rz(a)), pb)); }
  function screenPoint(a, pb) { const p = project(cam, heldX(a, pb)); return [p[0], p[1]]; }
  function bodyPoint(a, Xworld) { return mtv3(mul33(R0, Rz(a)), sub3(Xworld, c)); }
  // one rotor's derivative of [a, w]
  function deriv(k, y, t, hold, fr, diag) {
    if (hold) {
      const X = heldX(y[0], hold.pb);
      const g = project(cam, X), m = hold.target(t);
      const col = projectDeriv(cam, X, cross3(axis, sub3(X, c)));
      const r = dlsRates([col], [m[0] - g[0], m[1] - g[1]]);
      if (diag && r.asked > diag.askedMax) diag.askedMax = r.asked;
      return [y[1], HOLD.TRACK * (r.ws[0] - y[1])];
    }
    return [y[1], fr ? friction(k, y[1]) / I[k] : 0];
  }
  function step1(k, y, t, h, { hold = null, fr = true, diag = null } = {}) {
    const k1 = deriv(k, y, t, hold, fr, diag);
    const y2 = [y[0] + (h / 2) * k1[0], y[1] + (h / 2) * k1[1]];
    const k2 = deriv(k, y2, t + h / 2, hold, fr, diag);
    const y3 = [y[0] + (h / 2) * k2[0], y[1] + (h / 2) * k2[1]];
    const k3 = deriv(k, y3, t + h / 2, hold, fr, diag);
    const y4 = [y[0] + h * k3[0], y[1] + h * k3[1]];
    const k4 = deriv(k, y4, t + h, hold, fr, diag);
    return [y[0] + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]), y[1] + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])];
  }
  return { c, R0, axis, I, rest, friction, energy, step1, heldX, screenPoint, bodyPoint };
}
