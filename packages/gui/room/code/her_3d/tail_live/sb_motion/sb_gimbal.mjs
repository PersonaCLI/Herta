// SB (job L7c), steps 2, 3 and 6 for a ring instrument: the gimbal's exact equations, pin friction and the hold.
// Own code (after the plan's text and the trial's gimbal_try.mjs, not copied). No dependency outside this folder, no
// Node-only call; plain float64 arithmetic in a fixed order; loads in Node and in a page.
//
// Joints (spec/props.json): q1 turns ring 1 about the y axis of F0; q2 turns ring 2 about the z axis of F1 = F0 RY(q1);
// q3 turns the crystal about the y axis of F2 = F1 RZ(q2); F3 = F2 RY(q3). Every joint's origin is F0's origin (the
// instrument's centre c), which is fixed, so each body turns about that fixed point and its kinetic energy is
// 1/2 w^T J w with J its inertia about c (sb_bodies.mjs).
//
// THE KINETIC ENERGY, from the bodies' full inertia tensors (derived here, not the trial's form):
//   ring 1's angular velocity in F1:   (0, q1', 0)                        -> 1/2 I1 q1'^2, I1 = ring 1's J_yy
//   ring 2's in F2:                    G2 q',  G2 = [[s,0,0],[c,0,0],[0,1,0]]  (s, c = sin q2, cos q2)
//   the crystal's in F2:               G3 q',  G3 = [[s,0,0],[c,0,1],[0,1,0]]
//   T = 1/2 q'^T M q',  M(q2, q3) = I1 e1 e1^T + G2^T J G2 + G3^T K2 G3,  K2 = RY(q3) K RY(q3)^T
// with J ring 2's full tensor in F2 and K the crystal's full tensor in F3. With J and K diagonal and K symmetric about
// the spindle (K_xx = K_zz = It, K_yy = Ia) this is the plan's form exactly:
//   M11 = I1 + (J_xx + It) s^2 + (J_yy + Ia) c^2, M13 = Ia c, M33 = Ia, M22 = J_zz + It, M12 = M23 = 0
// (J_xx = ring 2 about its own axis, J_yy = about the diameter along the spindle, J_zz = along the pins 1-2).
// The description's crystal is NOT exactly symmetric about its spindle (its K_xx - K_zz is 2.5e-6 of K_xx and K_xz
// 3.4e-7 of it: the modelling tool's icosphere table), so this M keeps the full K and depends on q3 at that level: reported in   // VK: a tool's name taken out (VK6)
// checks/sb1.json; q1 stays exactly cyclic, q3 to that level.
// EQUATIONS: d/dt(M q') - dT/dq = tau  ->  M q'' = tau - Mdot q' + dT/dq,  Mdot = dM/dq2 q2' + dM/dq3 q3',
//   dT/dq = (0, 1/2 q'^T dM/dq2 q', 1/2 q'^T dM/dq3 q').
// RK4 with a step h (the module: four steps of 1/240 s a frame).
//
// PIN FRICTION (step 3): tau_j = -(I_j / TAU_j) w_j - I_j D tanh(w_j / 0.02), I_j = M_jj at the rest pose (the
// description's rest angles), TAU = 5, 5, 8 s, D = 0.015 rad/s^2. tanh(0) = 0: a joint at rest stays at rest.
// THE HOLD (step 6, sb_hold.mjs): the held body's joints (1, 1-2 or 1-3) follow by damped least squares; the joints
// further in answer by the exact equations given the held joints' accelerations.
import { rot3, mul33, mv3, mtv3, transpose3, cross3, sub3, add3, project, projectDeriv } from "./sb_math.mjs";
import { dlsRates, HOLD } from "./sb_hold.mjs";

export const GIMBAL_FRICTION = { TAU: [5, 5, 8], D: 0.015, W0: 0.02 };

function m33(A, B) { return mul33(A, B); }
function tp(A) { return transpose3(A); }
function addM(A, B) { return [[A[0][0] + B[0][0], A[0][1] + B[0][1], A[0][2] + B[0][2]], [A[1][0] + B[1][0], A[1][1] + B[1][1], A[1][2] + B[1][2]], [A[2][0] + B[2][0], A[2][1] + B[2][1], A[2][2] + B[2][2]]]; }

export function createGimbal(spec, thing, inertias, cam) {
  const bodyName = (s) => `${thing}.${s}`;
  const fixed = spec.bodies.find((b) => b.name === bodyName("fixed"));
  const r1 = inertias.find((b) => b.name === bodyName("ring1"));
  const r2 = inertias.find((b) => b.name === bodyName("ring2"));
  const cr = inertias.find((b) => b.name === bodyName("crystal"));
  const joints = ["ring1", "ring2", "crystal"].map((n) => spec.bodies.find((b) => b.name === bodyName(n)).joint);
  // the structure this code is written for (asserted, not assumed)
  const want = [[0, 1, 0], [0, 0, 1], [0, 1, 0]];
  for (let j = 0; j < 3; j++) {
    const J = joints[j];
    if (J.index !== j || J.origin[0] !== 0 || J.origin[1] !== 0 || J.origin[2] !== 0 || J.axis[0] !== want[j][0] || J.axis[1] !== want[j][1] || J.axis[2] !== want[j][2]) throw new Error(`sb_gimbal: ${thing} joint ${j} is not the gimbal's`);
  }
  const W = fixed.world;
  const R0 = [[W[0][0], W[0][1], W[0][2]], [W[1][0], W[1][1], W[1][2]], [W[2][0], W[2][1], W[2][2]]];
  const c = [W[0][3], W[1][3], W[2][3]];
  const I1 = r1.J[1][1];
  const J = r2.J, K = cr.J;
  const rest = joints.map((jt) => (jt.rest_deg * Math.PI) / 180);

  function RY(a) { const s = Math.sin(a), k = Math.cos(a); return [[k, 0, s], [0, 1, 0], [-s, 0, k]]; }
  function dRY(a) { const s = Math.sin(a), k = Math.cos(a); return [[-s, 0, k], [0, 0, 0], [-k, 0, -s]]; }

  // M(q2, q3) and its derivatives
  function massMatrix(q2, q3) {
    const s = Math.sin(q2), k = Math.cos(q2);
    const G2 = [[s, 0, 0], [k, 0, 0], [0, 1, 0]];
    const G3 = [[s, 0, 0], [k, 0, 1], [0, 1, 0]];
    const dG = [[k, 0, 0], [-s, 0, 0], [0, 0, 0]];
    const Ry = RY(q3), dRy = dRY(q3);
    const K2 = m33(m33(Ry, K), tp(Ry));
    const dK2 = addM(m33(m33(dRy, K), tp(Ry)), m33(m33(Ry, K), tp(dRy)));
    const A2 = m33(tp(G2), m33(J, G2));
    const A3 = m33(tp(G3), m33(K2, G3));
    const M = addM(A2, A3);
    M[0][0] += I1;
    const d2a = m33(tp(dG), m33(J, G2)), d2b = m33(tp(dG), m33(K2, G3));
    const dM2 = addM(addM(d2a, tp(d2a)), addM(d2b, tp(d2b)));
    const dM3 = m33(tp(G3), m33(dK2, G3));
    return { M, dM2, dM3 };
  }
  const Mrest = massMatrix(rest[1], rest[2]).M;
  const Ij = [Mrest[0][0], Mrest[1][1], Mrest[2][2]];

  function friction(w) {
    const F = GIMBAL_FRICTION;
    return [0, 1, 2].map((j) => -(Ij[j] / F.TAU[j]) * w[j] - Ij[j] * F.D * Math.tanh(w[j] / F.W0));
  }
  function energy(y) {
    const { M } = massMatrix(y[1], y[2]);
    const w = [y[3], y[4], y[5]];
    const Mw = mv3(M, w);
    return 0.5 * (w[0] * Mw[0] + w[1] * Mw[1] + w[2] * Mw[2]);
  }
  // the two conserved (generalised) momenta of this M: (M q')_1 exactly, (M q')_3 to the crystal's asymmetry
  function momenta(y) {
    const { M } = massMatrix(y[1], y[2]);
    const w = [y[3], y[4], y[5]];
    const Mw = mv3(M, w);
    return [Mw[0], Mw[2]];
  }
  // right-hand side b = tau - Mdot q' + dT/dq, and M
  function rhs(y, tau) {
    const { M, dM2, dM3 } = massMatrix(y[1], y[2]);
    const w = [y[3], y[4], y[5]];
    const a2 = mv3(dM2, w), a3 = mv3(dM3, w);
    const T2 = 0.5 * (w[0] * a2[0] + w[1] * a2[1] + w[2] * a2[2]);
    const T3 = 0.5 * (w[0] * a3[0] + w[1] * a3[1] + w[2] * a3[2]);
    const b = [
      tau[0] - (a2[0] * w[1] + a3[0] * w[2]),
      tau[1] - (a2[1] * w[1] + a3[1] * w[2]) + T2,
      tau[2] - (a2[2] * w[1] + a3[2] * w[2]) + T3,
    ];
    return { M, b };
  }
  function solve3(M, b) {
    const a = M[0][0], bb = M[0][1], cc = M[0][2], d = M[1][0], e = M[1][1], f = M[1][2], g = M[2][0], h = M[2][1], i = M[2][2];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + bb * B + cc * C;
    const x0 = (b[0] * A + bb * (-(b[1] * i - f * b[2])) + cc * (b[1] * h - e * b[2])) / det;
    const x1 = (a * (b[1] * i - f * b[2]) - b[0] * (d * i - f * g) + cc * (d * b[2] - b[1] * g)) / det;
    const x2 = (a * (e * b[2] - b[1] * h) - bb * (d * b[2] - b[1] * g) + b[0] * (d * h - e * g)) / det;
    return [x0, x1, x2];
  }
  // free motion: q'' with torques tau
  function derivFree(y, fr) {
    const w = [y[3], y[4], y[5]];
    const tau = fr ? friction(w) : [0, 0, 0];
    const { M, b } = rhs(y, tau);
    const a = solve3(M, b);
    return [y[3], y[4], y[5], a[0], a[1], a[2]];
  }

  // kinematics of the held point: world position and the joints' world axes
  function held(q, k, pb) {
    const R1 = m33(R0, RY(q[0]));
    const ax = [mv3(R0, [0, 1, 0]), mv3(R1, [0, 0, 1])];
    let Rb = R1;
    if (k >= 2) {
      const s = Math.sin(q[1]), co = Math.cos(q[1]);
      const R2 = m33(R1, [[co, -s, 0], [s, co, 0], [0, 0, 1]]);
      ax.push(mv3(R2, [0, 1, 0]));
      Rb = R2;
      if (k >= 3) Rb = m33(R2, RY(q[2]));
    }
    const X = add3(c, mv3(Rb, pb));
    return { X, ax, Rb };
  }
  function screenPoint(q, k, pb) { const p = project(cam, held(q, k, pb).X); return [p[0], p[1]]; }
  function bodyPoint(q, k, Xworld) { const { Rb } = held(q, k, [0, 0, 0]); return mtv3(Rb, sub3(Xworld, c)); }

  // the held motion: joints 0..k-1 follow; diag collects the asked rates' largest length and the last singular values
  function derivHeld(y, t, hold, diag) {
    const q = [y[0], y[1], y[2]], w = [y[3], y[4], y[5]];
    const k = hold.k;
    const { X, ax } = held(q, k, hold.pb);
    const g = project(cam, X);
    const m = hold.target(t);
    const e = [m[0] - g[0], m[1] - g[1]];
    const cols = [];
    for (let j = 0; j < k; j++) cols.push(projectDeriv(cam, X, cross3(ax[j], sub3(X, c))));
    const r = dlsRates(cols, e);
    if (diag && r.asked > diag.askedMax) diag.askedMax = r.asked;
    const acc = [0, 0, 0];
    for (let j = 0; j < k; j++) acc[j] = HOLD.TRACK * (r.ws[j] - w[j]);
    if (k < 3) {
      const tau = friction(w);
      const { M, b } = rhs(y, tau);
      if (k === 1) {
        // [M11 M12; M21 M22] (joints 2, 3) a = b - M(:,0) a0
        const r1 = b[1] - M[1][0] * acc[0], r2 = b[2] - M[2][0] * acc[0];
        const det = M[1][1] * M[2][2] - M[1][2] * M[2][1];
        acc[1] = (M[2][2] * r1 - M[1][2] * r2) / det;
        acc[2] = (M[1][1] * r2 - M[2][1] * r1) / det;
      } else {
        acc[2] = (b[2] - M[2][0] * acc[0] - M[2][1] * acc[1]) / M[2][2];
      }
    }
    return [w[0], w[1], w[2], acc[0], acc[1], acc[2]];
  }

  function rk4(y, t, h, f) {
    const k1 = f(y, t);
    const y2 = y.map((v, i) => v + (h / 2) * k1[i]);
    const k2 = f(y2, t + h / 2);
    const y3 = y.map((v, i) => v + (h / 2) * k2[i]);
    const k3 = f(y3, t + h / 2);
    const y4 = y.map((v, i) => v + h * k3[i]);
    const k4 = f(y4, t + h);
    return y.map((v, i) => v + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
  }
  // one step: hold = null (free) or { k, pb, target(t) -> [x, y] }; fr = friction on/off
  function step(y, t, h, { hold = null, fr = true, diag = null } = {}) {
    if (hold) return rk4(y, t, h, (yy, tt) => derivHeld(yy, tt, hold, diag));
    return rk4(y, t, h, (yy) => derivFree(yy, fr));
  }

  return { thing, c, R0, I1, J, K, Ij, rest, massMatrix, energy, momenta, friction, derivFree, derivHeld, step, held, screenPoint, bodyPoint };
}
