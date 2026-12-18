// SB (job L7c), step 1: every moving body's mass, centre and inertia, from the description's own meshes.
// Own code. No dependency, no Node-only call: SC's page imports it through sb_props.mjs.
//
// Units: room metres, kilograms, kg m^2. Every quantity is in the BODY's own frame (the frame its mesh vertices are in,
// spec/props.json); the inertia J is about the body frame's ORIGIN (every joint of the four things has its origin at
// the body frame's origin, so J is the inertia about the fixed point the body turns about).
//
// Method: each part's mesh is a closed, outward-wound polyhedron (spec: "faces wind outward"); each face is fanned
// into triangles (v0, vi, vi+1) as the spec's 'tris' are, and each triangle with the origin makes a signed tetrahedron.
// For a tetrahedron (0, a, b, c): V = det[a b c] / 6, the first moment V (a + b + c) / 4, and the second moment
//   S_ij = integral x_i x_j dV = V / 20 * (sum_p p_i p_j + s_i s_j),   s = a + b + c   (the origin adds nothing).
// A part's mass is its density times its volume; parts are summed per body as solids, each by itself (where a boss
// overlaps a ring, both are counted: the description holds them as separate solids). J = trace(S) I - S, times density.
// The order of every sum is fixed: parts in the description's order, faces in order, fan triangles in order.
export const DENSITY = { brass: 8500, bronze: 8800, silver: 10500, steel: 7850, amethyst: 2650, quartz: 2650 };

export function partMoments(part) {
  const v = part.mesh.verts, F = part.mesh.faces;
  let V = 0, m0 = 0, m1 = 0, m2 = 0;
  let sxx = 0, syy = 0, szz = 0, sxy = 0, sxz = 0, syz = 0;
  for (let f = 0; f < F.length; f++) {
    const face = F[f];
    const a = v[face[0]];
    for (let k = 1; k + 1 < face.length; k++) {
      const b = v[face[k]], c = v[face[k + 1]];
      const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
      const tv = det / 6;
      const s0 = a[0] + b[0] + c[0], s1 = a[1] + b[1] + c[1], s2 = a[2] + b[2] + c[2];
      V += tv;
      m0 += tv * s0 / 4; m1 += tv * s1 / 4; m2 += tv * s2 / 4;
      const k20 = tv / 20;
      sxx += k20 * (a[0] * a[0] + b[0] * b[0] + c[0] * c[0] + s0 * s0);
      syy += k20 * (a[1] * a[1] + b[1] * b[1] + c[1] * c[1] + s1 * s1);
      szz += k20 * (a[2] * a[2] + b[2] * b[2] + c[2] * c[2] + s2 * s2);
      sxy += k20 * (a[0] * a[1] + b[0] * b[1] + c[0] * c[1] + s0 * s1);
      sxz += k20 * (a[0] * a[2] + b[0] * b[2] + c[0] * c[2] + s0 * s2);
      syz += k20 * (a[1] * a[2] + b[1] * b[2] + c[1] * c[2] + s1 * s2);
    }
  }
  return { V, m: [m0, m1, m2], S: [sxx, syy, szz, sxy, sxz, syz] };
}

// per moving body: { name, thing, mass, com: [3], J: [[3],[3],[3]] (about the origin, body frame), parts: [...] }
export function bodyInertias(spec) {
  const out = [];
  for (let bi = 0; bi < spec.bodies.length; bi++) {
    const b = spec.bodies[bi];
    if (!b.moves) continue;
    let M = 0, c0 = 0, c1 = 0, c2 = 0;
    let sxx = 0, syy = 0, szz = 0, sxy = 0, sxz = 0, syz = 0;
    const parts = [];
    for (let pi = 0; pi < spec.parts.length; pi++) {
      const p = spec.parts[pi];
      if (p.body !== b.name) continue;
      const rho = DENSITY[p.material];
      if (rho === undefined) throw new Error(`sb_bodies: no density for ${p.name} (${p.material})`);
      const q = partMoments(p);
      const m = rho * q.V;
      M += m;
      c0 += rho * q.m[0]; c1 += rho * q.m[1]; c2 += rho * q.m[2];
      sxx += rho * q.S[0]; syy += rho * q.S[1]; szz += rho * q.S[2];
      sxy += rho * q.S[3]; sxz += rho * q.S[4]; syz += rho * q.S[5];
      parts.push({ name: p.name, material: p.material, density: rho, volume: q.V, mass: m });
    }
    const tr = sxx + syy + szz;
    const J = [
      [tr - sxx, -sxy, -sxz],
      [-sxy, tr - syy, -syz],
      [-sxz, -syz, tr - szz],
    ];
    out.push({ name: b.name, thing: b.thing, kind: b.kind, mass: M, com: [c0 / M, c1 / M, c2 / M], J, parts });
  }
  return out;
}
