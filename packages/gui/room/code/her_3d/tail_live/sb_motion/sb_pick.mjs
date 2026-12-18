// SB (job L7c), step 5: what a pointer-down takes. Own code; no dependency outside this folder, no Node-only call.
//
// A pointer-down at a frame pixel position (x, y) (frame pixels of A1, row 0 at the top; a position, not a pixel
// index: the pixel (i, j) has its centre at (i + 0.5, j + 0.5)) takes the MOVING PART whose drawn surface is nearest
// that position on screen, if it is within 8 px; a tie goes to the part nearer the camera (smaller view depth d).
// Fixed parts are not in the scene: they never block. Nothing within 8 px takes nothing.
// "Drawn surface" = the part's triangles (spec mesh 'tris', or its faces fanned) projected by camera A1. The screen
// distance of a triangle to the position is 0 inside it, else the distance to its nearest edge. THE POINT TAKEN:
// inside, the surface point the ray meets (perspective-correct barycentric); outside, the point of the triangle's
// nearest edge whose projection is nearest the position (perspective-correct along the edge). Its world place is
// returned; the hold keeps it in the body's own frame.
// Triangles are put into a grid of CELL px cells by their screen box grown by RADIUS, in the description's order;
// a query reads the one cell holding the position. Everything in a fixed order; ties are broken by the part's index
// in the description, then the triangle's index, so the answer never depends on the order of a sort.
import { project, mul44 } from "./sb_math.mjs";

export const PICK = { RADIUS: 8, CELL: 16 };

export function pickParts(spec) {
  const out = [];
  for (let pi = 0; pi < spec.parts.length; pi++) {
    const p = spec.parts[pi];
    if (!p.moving) continue;
    let tris = p.mesh.tris;
    if (!tris) {
      tris = [];
      for (const f of p.mesh.faces) for (let k = 1; k + 1 < f.length; k++) tris.push([f[0], f[k], f[k + 1]]);
    }
    const body = spec.bodies.find((b) => b.name === p.body);
    out.push({ index: pi, name: p.name, body: p.body, thing: p.thing, verts: p.mesh.verts, tris, bodyKind: body.kind });
  }
  return out;
}

// mats: { bodyName: 4x4 world matrix } for every moving body
export function buildPickScene(parts, mats, cam) {
  const W = cam.W, H = cam.H, C = PICK.CELL, R = PICK.RADIUS;
  const nx = Math.floor(W / C) + 1, ny = Math.floor(H / C) + 1;
  const cells = new Map();
  const P = [];
  for (let k = 0; k < parts.length; k++) {
    const part = parts[k], M = mats[part.body];
    const wv = [], sv = [];
    for (let i = 0; i < part.verts.length; i++) {
      const v = part.verts[i];
      const X = [M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2] + M[0][3], M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2] + M[1][3], M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2] + M[2][3]];
      wv.push(X);
      sv.push(project(cam, X));
    }
    P.push({ part, wv, sv });
    for (let t = 0; t < part.tris.length; t++) {
      const tr = part.tris[t];
      const a = sv[tr[0]], b = sv[tr[1]], c = sv[tr[2]];
      if (!(a[2] > 0 && b[2] > 0 && c[2] > 0)) continue;
      const x0 = Math.min(a[0], b[0], c[0]) - R, x1 = Math.max(a[0], b[0], c[0]) + R;
      const y0 = Math.min(a[1], b[1], c[1]) - R, y1 = Math.max(a[1], b[1], c[1]) + R;
      const cx0 = Math.max(0, Math.floor(x0 / C)), cx1 = Math.min(nx - 1, Math.floor(x1 / C));
      const cy0 = Math.max(0, Math.floor(y0 / C)), cy1 = Math.min(ny - 1, Math.floor(y1 / C));
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        const key = cy * nx + cx;
        let l = cells.get(key);
        if (!l) { l = []; cells.set(key, l); }
        l.push(k, t);
      }
    }
  }
  return { P, cells, nx, cam };
}

function edgeNearest(px, py, a, b) {
  const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
  let s = l2 > 0 ? ((px - a[0]) * ex + (py - a[1]) * ey) / l2 : 0;
  if (s < 0) s = 0; else if (s > 1) s = 1;
  const qx = a[0] + s * ex - px, qy = a[1] + s * ey - py;
  return [Math.sqrt(qx * qx + qy * qy), s];
}

// -> null or { part, body, thing, partIndex, dist (px), depth (m), X: world point taken }
export function pickAt(scene, x, y) {
  const C = PICK.CELL;
  if (x < 0 || y < 0) return null;
  const l = scene.cells.get(Math.floor(y / C) * scene.nx + Math.floor(x / C));
  if (!l) return null;
  let best = null;
  for (let q = 0; q < l.length; q += 2) {
    const k = l[q], t = l[q + 1];
    const { part, wv, sv } = scene.P[k];
    const tr = part.tris[t];
    const A = sv[tr[0]], B = sv[tr[1]], Cc = sv[tr[2]];
    // inside?
    const d0 = (B[0] - A[0]) * (y - A[1]) - (B[1] - A[1]) * (x - A[0]);
    const d1 = (Cc[0] - B[0]) * (y - B[1]) - (Cc[1] - B[1]) * (x - B[0]);
    const d2 = (A[0] - Cc[0]) * (y - Cc[1]) - (A[1] - Cc[1]) * (x - Cc[0]);
    const area = (B[0] - A[0]) * (Cc[1] - A[1]) - (B[1] - A[1]) * (Cc[0] - A[0]);
    let dist, X, depth;
    if (area !== 0 && ((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0))) {
      const l0 = d1 / area, l1 = d2 / area, l2 = d0 / area; // weights of A, B, C
      const ia = l0 / A[2], ib = l1 / B[2], ic = l2 / Cc[2], s = ia + ib + ic;
      const pa = wv[tr[0]], pb = wv[tr[1]], pc = wv[tr[2]];
      X = [(ia * pa[0] + ib * pb[0] + ic * pc[0]) / s, (ia * pa[1] + ib * pb[1] + ic * pc[1]) / s, (ia * pa[2] + ib * pb[2] + ic * pc[2]) / s];
      dist = 0; depth = 1 / s;
    } else {
      const e = [[0, 1], [1, 2], [2, 0]];
      dist = Infinity;
      let bi = 0, bs = 0;
      for (let k2 = 0; k2 < 3; k2++) {
        const r = edgeNearest(x, y, sv[tr[e[k2][0]]], sv[tr[e[k2][1]]]);
        if (r[0] < dist) { dist = r[0]; bi = k2; bs = r[1]; }
      }
      if (dist > PICK.RADIUS) continue;
      const ia = tr[e[bi][0]], ib = tr[e[bi][1]];
      const wa = (1 - bs) / sv[ia][2], wb = bs / sv[ib][2], s = wa + wb;
      X = [(wa * wv[ia][0] + wb * wv[ib][0]) / s, (wa * wv[ia][1] + wb * wv[ib][1]) / s, (wa * wv[ia][2] + wb * wv[ib][2]) / s];
      depth = 1 / s;
    }
    if (dist > PICK.RADIUS) continue;
    if (best === null || dist < best.dist || (dist === best.dist && depth < best.depth)) {
      best = { part: part.name, body: part.body, thing: part.thing, partIndex: part.index, dist, depth, X };
    }
  }
  return best;
}
