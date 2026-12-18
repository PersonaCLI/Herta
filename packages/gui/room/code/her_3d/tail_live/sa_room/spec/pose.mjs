// SA (job L7c): the function from joint angles (and the chain's state) to every body's world matrix, in JavaScript.
// No dependency; loads in Node and in a page. The same as tools/sa_pose.py (they agree to 1e-12 on 1,000 seeded states:
// checks/pose_check.json).
//
// Units: room metres (world: x towards the room's far wall, y to image-left, z up); angles in RADIANS.
// Matrices: 4 x 4 row-major nested arrays m[row][col], acting on column vectors: p_world = M [p_body, 1].
//
// state = { shelf: [q1, q2, q3], desk: [q1, q2, q3], armillary: [a1, a2, a3],
//           chain: { beads: [[x, y, z] x 21] (world metres), drop: 4 x 4 world matrix of the drop body } }
// spec = JSON.parse(spec/props.json). Bodies are listed parents first:
//   "fixed": M = body.world
//   "joint": M = M_parent T(o) R(a, q) T(-o)   (o, a = body.joint.origin / .axis in the parent's frame; q = state[thing][joint.index])
//   "bead":  M = T(state.chain.beads[body.index])
//   "drop":  M = state.chain.drop
export const POSE_VERSION = "sa-pose-1";

export function rot(axis, a) {
  const x = axis[0], y = axis[1], z = axis[2];
  const c = Math.cos(a), s = Math.sin(a);
  const C = 1.0 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s, 0.0],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s, 0.0],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C, 0.0],
    [0.0, 0.0, 0.0, 1.0],
  ];
}

export function tr(v) {
  return [
    [1.0, 0.0, 0.0, v[0]],
    [0.0, 1.0, 0.0, v[1]],
    [0.0, 0.0, 1.0, v[2]],
    [0.0, 0.0, 0.0, 1.0],
  ];
}

// the same summation order as numpy's matmul for 4 x 4 float64 (k = 0..3 in order)
export function mul(A, B) {
  const R = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let s = 0.0;
      for (let k = 0; k < 4; k++) s += A[i][k] * B[k][j];
      R[i][j] = s;
    }
  }
  return R;
}

export function bodyMatrices(spec, state) {
  const out = {};
  for (const b of spec.bodies) {
    let M;
    if (b.kind === "fixed") {
      M = b.world.map((r) => r.slice());
    } else if (b.kind === "joint") {
      const j = b.joint;
      const o = j.origin;
      const q = state[b.thing][j.index];
      M = mul(out[b.parent], mul(tr(o), mul(rot(j.axis, q), tr([-o[0], -o[1], -o[2]]))));
    } else if (b.kind === "bead") {
      M = tr(state.chain.beads[b.index]);
    } else if (b.kind === "drop") {
      M = state.chain.drop.map((r) => r.slice());
    } else {
      throw new Error(`pose: unknown body kind ${b.kind}`);
    }
    out[b.name] = M;
  }
  return out;
}

// the named pose of the description as a state (radians)
export function poseState(spec, name) {
  const p = spec.poses[name];
  const d2r = (a) => (a * Math.PI) / 180;
  const st = {};
  for (const t of ["shelf", "desk", "armillary"]) st[t] = p.deg[t].map(d2r);
  st.chain = { beads: p.chain.beads, drop: p.chain.drop };
  return st;
}

// a part's vertices in world metres (Float64Array, x y z interleaved)
export function partWorld(part, M) {
  const v = part.mesh.verts;
  const out = new Float64Array(v.length * 3);
  for (let i = 0; i < v.length; i++) {
    const p = v[i];
    for (let r = 0; r < 3; r++) out[i * 3 + r] = M[r][0] * p[0] + M[r][1] * p[1] + M[r][2] * p[2] + M[r][3];
  }
  return out;
}
