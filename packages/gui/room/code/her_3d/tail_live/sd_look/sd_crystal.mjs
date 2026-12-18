// JOB L7c, unit SD (own): THE CRYSTALS' BODIES. No dependency: loads in Node and in the page.
// A crystal part of the description (sa_room/spec/props.json: shelf.crystal, desk.crystal, armillary.core, lamp.drop) is a convex
// body of 12 vertices and 20 flat faces. buildPlanes(part) gives its 20 planes in the BODY's frame (room metres): [nx, ny, nz, c] with
// n the outward unit normal and n.x = c on the plane; made from the description's own vertices and triangles (outward by the
// centroid), merged where two triangles share a plane (none do: 20 distinct planes, checked).
// trace(...) is the drawing's way through a body, in plain JavaScript, the same steps as the WGSL in sd_props_gpu.mjs:
//   entry at the facet hit (normal N facing the eye, V towards the eye): reflection Fr(cos) E(R); the rest refracts to
//   T = refract(-V, N, 1/ior); inside, the ray goes to the NEAREST plane it meets going outwards (smallest t > 0 over the planes with
//   n.d > 0); there it leaves by refraction with the share 1 - F(cos_i, ior -> 1) and the rest reflects inside, or reflects whole
//   where it cannot leave (total internal reflection); at most NB such meetings (the bounces); what is still inside after the last is
//   reported (left) and dropped.
// Fresnel: FRESNEL = "exact" (the unpolarised dielectric Fresnel equations) or "schlick" (Schlick's form with F0 = ((n-1)/(n+1))^2,
//   taken at the cosine on the side of the lower index). TINT = "full" (the base colour at each crossing of the surface: in and out,
//   so a straight pass is base^2) or "sqrt" (its square root at each: a straight pass is base). Both are standard forms; the choice
//   between them is a run parameter of the page (sdfres, sdtint) and the nearer to the rendered truth is taken (SD11).   // VK: a tool's name taken out (VK6)
export const SD_CRYSTAL_VERSION = "l7c-sd-crystal-1";
export const NBOUNCE = 16;

export function buildPlanes(part) {
  const V = part.mesh.verts, T = part.mesh.tris;
  const cen = [0, 0, 0];
  for (const v of V) for (let k = 0; k < 3; k++) cen[k] += v[k] / V.length;
  const planes = [];
  for (const [a, b, c] of T) {
    const A = V[a], B = V[b], Cc = V[c];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [Cc[0] - A[0], Cc[1] - A[1], Cc[2] - A[2]];
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    n = n.map((x) => x / l);
    let cc = n[0] * A[0] + n[1] * A[1] + n[2] * A[2];
    if (cc - (n[0] * cen[0] + n[1] * cen[1] + n[2] * cen[2]) < 0) { n = n.map((x) => -x); cc = -cc; }
    if (!planes.some((p) => Math.abs(p[0] - n[0]) < 1e-9 && Math.abs(p[1] - n[1]) < 1e-9 && Math.abs(p[2] - n[2]) < 1e-9 && Math.abs(p[3] - cc) < 1e-12)) planes.push([n[0], n[1], n[2], cc]);
  }
  return planes;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function fresnel(cosi, eta, form) {   // eta = n_transmitted / n_incident; cosi >= 0
  const s2 = (1 - cosi * cosi) / (eta * eta);
  if (s2 >= 1) return 1;
  const cost = Math.sqrt(1 - s2);
  if (form === "schlick") {
    const F0 = ((eta - 1) / (eta + 1)) ** 2;
    const c = eta < 1 ? cost : cosi;
    return F0 + (1 - F0) * (1 - c) ** 5;
  }
  const rs = (cosi - eta * cost) / (cosi + eta * cost), rp = (eta * cosi - cost) / (eta * cosi + cost);
  return 0.5 * (rs * rs + rp * rp);
}
// refract unit d through a surface with unit normal n facing against d (dot(n, d) < 0), ratio r = n_incident / n_transmitted
export function refract(d, n, r) {
  const c = -dot(n, d), k = 1 - r * r * (1 - c * c);
  if (k < 0) return null;
  const s = r * c - Math.sqrt(k);
  return [r * d[0] + s * n[0], r * d[1] + s * n[1], r * d[2] + s * n[2]];
}

// p, d in the body's frame (p on the entry facet, d the refracted direction, unit). Returns the leaving rays [{dir (body frame),
// weight}] and what is left inside after NB meetings. form: { fres, nb }
export function traceInside(planes, p, d, ior, { fres = "exact", nb = NBOUNCE } = {}) {
  const out = [];
  let w = 1, P = p.slice(), D = d.slice();
  const path = [];
  for (let k = 0; k < nb; k++) {
    let tb = Infinity, jb = -1;
    for (let j = 0; j < planes.length; j++) {
      const pl = planes[j], dn = pl[0] * D[0] + pl[1] * D[1] + pl[2] * D[2];
      if (dn <= 1e-12) continue;
      const t = (pl[3] - (pl[0] * P[0] + pl[1] * P[1] + pl[2] * P[2])) / dn;
      if (t > 1e-9 && t < tb) { tb = t; jb = j; }
      else if (t <= 1e-9 && t < tb && tb === Infinity) { /* behind or on: skip */ }
    }
    if (jb < 0) break;
    const n = planes[jb].slice(0, 3);
    P = [P[0] + tb * D[0], P[1] + tb * D[1], P[2] + tb * D[2]];
    path.push({ plane: jb, t: tb });
    const cosi = dot(n, D);
    const F = fresnel(cosi, 1 / ior, fres);
    if (F < 1) {
      const Tdir = refract(D, [-n[0], -n[1], -n[2]], ior);
      out.push({ dir: Tdir, weight: w * (1 - F), plane: jb });
    }
    w *= F;
    D = [D[0] - 2 * cosi * n[0], D[1] - 2 * cosi * n[1], D[2] - 2 * cosi * n[2]];
  }
  return { out, left: w, path };
}
