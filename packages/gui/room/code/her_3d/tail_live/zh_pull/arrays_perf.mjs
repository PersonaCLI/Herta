// zh_arrays.mjs (ZH step 4, own code): the frame's arrays fast. For a displacement of the grid's nodes it gives what
// zf_pose/zf_pipe.frameArrays gives, the same bits: X and N (Float64Array nV x 3, the zone's vertices in A1, ze_draw.Scene's V order),
// knit_s and knit_p (Float32Array nV). Plain JavaScript, no dependency, no Node-only call.
//
// Written from ZF's rules (zf_bind.mjs's header, ya_bind.py's binding, zb_prep.b2_fields' look B2), not from the orchestrator's
// trial code; the arithmetic of every value that is kept is ZF's, operation for operation, so that the bits are the same:
//   - per node: the closest rotation R of the map of the node's rest frame (wale tangent, course tangent, their normal; central
//     differences on the grid) to its displaced frame, and the larger singular value st of the tangent-plane map;
//   - per zone vertex: its displacement = the bilinear blend (vW over the cell's corners vNodes) of the nodes' displacements in model
//     coordinates (disp @ Minv^T); a vertex whose blend is exactly zero keeps the rig's bits; a moved one's float32 model position is
//     the rig's plus the blend, its normal the rig's turned by the blend of the corners' rotations;
//   - look B2: per node fp = S(1.15, 1.55, st), fs = S(1.05, 1.50, st); fp filtered [1 2 1]/4 twice along courses and twice along
//     wales, fs once each way (a missing neighbour 0), pinned nodes 0; per zone vertex knit_s = the blend of fs, knit_p = 0.15 x the
//     blend of fp x (1 - S(0, 10 mm, max(lift, 0))), lift = the moved vertex's distance from the collider at the pose minus its rest
//     position's, over the collider's triangles within WIN lattice steps of its cell, rounded to float32 (0 for a vertex not moved).
// WHERE THE TIME WENT, AND WHAT IS DONE INSTEAD (LEGWEAR_PLAN "Result of ZF and ZG": ZF's 97 ms are 94 ms of lift):
//   (1) the lift is taken only where it can change knit_p: a moved vertex whose blended fp is not zero (knit_p = 0.15 x 0 x (...) is
//       a zero whatever the lift; for a vertex not moved the lift is 0 by the rule);
//   (2) the rest distance of a vertex is the same at every frame of a pose: kept per zone slot, found the first time it is needed;
//   (3) the moved distance is a minimum over the window's triangles: the triangles are visited from the vertex's own cell outward, and
//       one is skipped when the distance from the point to the triangle's bounding box (a lower bound of the distance to the triangle)
//       is more than the best distance found so far plus 1e-9 m (a computed distance is within about 1e-16 m of the true one, so a
//       skipped triangle cannot have given a smaller computed value: the minimum is the same number);
//   (4) a node's R and st depend only on the displacement of itself and its four grid neighbours: where all five are zero they are
//       the rest's bits (the same inputs give the same outputs), kept once per pose; only the nodes near something moved are solved;
//   (5) the rest picture's X and N (the zero frame) are kept once per pose; a vertex not moved takes them; nothing is allocated per
//       vertex.
// What is made once: the window's triangle list of every lattice cell (static). Once per pose: the triangles' boxes, the rest X, N,
// R, st. Per frame: the rest.
//
//   const A = makeArrays(S, P);       // S: static (zf_posedata.bindingInputs' S), P: the pose's { pos0V, nrm0V, X0, CX }
//   const a = A.frame(disp);          // { X, N, ks, kp, zero, moved (count), lifts (count) }; disp: Float32Array or Float64Array n x 3
const f32 = Math.fround;
const CAP = 0.15, S_LO = 1.05, S_HI = 1.50, P_LO = 1.15, P_HI = 1.55, LIFT_FADE = 0.010;
const SKIP_EPS = 1e-9;

function smooth(a, b, x) {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3.0 - 2.0 * t);
}

// ---------------------------------------------------------------- per node: R (row-major 3 x 3) and st, ZF's arithmetic
function det3(a, o) {
  return a[o] * (a[o + 4] * a[o + 8] - a[o + 5] * a[o + 7]) - a[o + 1] * (a[o + 3] * a[o + 8] - a[o + 5] * a[o + 6]) + a[o + 2] * (a[o + 3] * a[o + 7] - a[o + 4] * a[o + 6]);
}

function makeNodeSolver() {
  const t0 = new Float64Array(6), t1 = new Float64Array(6), A0 = new Float64Array(9), A1 = new Float64Array(9), A0i = new Float64Array(9);
  const Fm = new Float64Array(9), FtF = new Float64Array(9), ev = new Float64Array(3), EV = new Float64Array(9);
  const tang = (X, nb, i, out) => {
    for (let t = 0; t < 2; t++) {
      const p = nb[4 * i + 2 * t], q = nb[4 * i + 2 * t + 1];
      const ip = p >= 0 ? p : i, iq = q >= 0 ? q : i;
      out[3 * t] = X[3 * iq] - X[3 * ip]; out[3 * t + 1] = X[3 * iq + 1] - X[3 * ip + 1]; out[3 * t + 2] = X[3 * iq + 2] - X[3 * ip + 2];
    }
  };
  const frame = (t, A, nOut) => {
    const sx = t[0], sy = t[1], sz = t[2], tx = t[3], ty = t[4], tz = t[5];
    let nx = ty * sz - tz * sy, ny = tz * sx - tx * sz, nz = tx * sy - ty * sx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    nx /= l; ny /= l; nz /= l;
    A[0] = sx; A[1] = tx; A[2] = nx; A[3] = sy; A[4] = ty; A[5] = ny; A[6] = sz; A[7] = tz; A[8] = nz;
    if (nOut) { nOut[0] = nx; nOut[1] = ny; nOut[2] = nz; }
  };
  const N0 = new Float64Array(3);
  const eig = () => {
    // Float64 scalar Jacobi. Keep all three ordered rotations and the original convergence test.
    let a00=FtF[0], a01=FtF[1], a02=FtF[2];
    let v00=1.0, v01=0.0, v02=0.0;
    let a10=FtF[3], a11=FtF[4], a12=FtF[5];
    let v10=0.0, v11=1.0, v12=0.0;
    let a20=FtF[6], a21=FtF[7], a22=FtF[8];
    let v20=0.0, v21=0.0, v22=1.0;
    for(let sweep=0;sweep<50;sweep++) {
      if(a01*a01+a02*a02+a12*a12 < 1e-300) break;
      if (a01 !== 0) {
        const theta = (a11 - a00) / (2 * a01);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        let x,y;
        x=a00; y=a01; a00=c*x-s*y; a01=s*x+c*y;
        x=a10; y=a11; a10=c*x-s*y; a11=s*x+c*y;
        x=a20; y=a21; a20=c*x-s*y; a21=s*x+c*y;
        x=a00; y=a10; a00=c*x-s*y; a10=s*x+c*y;
        x=a01; y=a11; a01=c*x-s*y; a11=s*x+c*y;
        x=a02; y=a12; a02=c*x-s*y; a12=s*x+c*y;
        x=v00; y=v01; v00=c*x-s*y; v01=s*x+c*y;
        x=v10; y=v11; v10=c*x-s*y; v11=s*x+c*y;
        x=v20; y=v21; v20=c*x-s*y; v21=s*x+c*y;
      }
      if (a02 !== 0) {
        const theta = (a22 - a00) / (2 * a02);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        let x,y;
        x=a00; y=a02; a00=c*x-s*y; a02=s*x+c*y;
        x=a10; y=a12; a10=c*x-s*y; a12=s*x+c*y;
        x=a20; y=a22; a20=c*x-s*y; a22=s*x+c*y;
        x=a00; y=a20; a00=c*x-s*y; a20=s*x+c*y;
        x=a01; y=a21; a01=c*x-s*y; a21=s*x+c*y;
        x=a02; y=a22; a02=c*x-s*y; a22=s*x+c*y;
        x=v00; y=v02; v00=c*x-s*y; v02=s*x+c*y;
        x=v10; y=v12; v10=c*x-s*y; v12=s*x+c*y;
        x=v20; y=v22; v20=c*x-s*y; v22=s*x+c*y;
      }
      if (a12 !== 0) {
        const theta = (a22 - a11) / (2 * a12);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        let x,y;
        x=a01; y=a02; a01=c*x-s*y; a02=s*x+c*y;
        x=a11; y=a12; a11=c*x-s*y; a12=s*x+c*y;
        x=a21; y=a22; a21=c*x-s*y; a22=s*x+c*y;
        x=a10; y=a20; a10=c*x-s*y; a20=s*x+c*y;
        x=a11; y=a21; a11=c*x-s*y; a21=s*x+c*y;
        x=a12; y=a22; a12=c*x-s*y; a22=s*x+c*y;
        x=v01; y=v02; v01=c*x-s*y; v02=s*x+c*y;
        x=v11; y=v12; v11=c*x-s*y; v12=s*x+c*y;
        x=v21; y=v22; v21=c*x-s*y; v22=s*x+c*y;
      }
    }
    ev[0]=a00; ev[1]=a11; ev[2]=a22;
    EV[0]=v00; EV[1]=v01; EV[2]=v02;
    EV[3]=v10; EV[4]=v11; EV[5]=v12;
    EV[6]=v20; EV[7]=v21; EV[8]=v22;
  };
  // node i: R into R[9 i ..], st into st[i]
  return function solve(X0, X1, nb, i, R, st) {
    tang(X0, nb, i, t0);
    tang(X1, nb, i, t1);
    frame(t0, A0, N0);
    frame(t1, A1, null);
    {   // inv3(A0) (ZF's cofactor order), Fm = A1 A0^-1
      const d = det3(A0, 0);
      A0i[0] = (A0[4] * A0[8] - A0[5] * A0[7]) / d; A0i[1] = (A0[2] * A0[7] - A0[1] * A0[8]) / d; A0i[2] = (A0[1] * A0[5] - A0[2] * A0[4]) / d;
      A0i[3] = (A0[5] * A0[6] - A0[3] * A0[8]) / d; A0i[4] = (A0[0] * A0[8] - A0[2] * A0[6]) / d; A0i[5] = (A0[2] * A0[3] - A0[0] * A0[5]) / d;
      A0i[6] = (A0[3] * A0[7] - A0[4] * A0[6]) / d; A0i[7] = (A0[1] * A0[6] - A0[0] * A0[7]) / d; A0i[8] = (A0[0] * A0[4] - A0[1] * A0[3]) / d;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) Fm[3 * r + c] = A1[3 * r] * A0i[c] + A1[3 * r + 1] * A0i[3 + c] + A1[3 * r + 2] * A0i[6 + c];
    }
    {   // the closest rotation of Fm (singular values in descending order; the last axis signed by det Fm)
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) FtF[3 * r + c] = Fm[r] * Fm[c] + Fm[3 + r] * Fm[3 + c] + Fm[6 + r] * Fm[6 + c];
      eig();
      let left=0, mid=1, right=2;
    if(ev[mid]>ev[left]){left=1;mid=0;}
    if(ev[right]>ev[mid]){right=mid;mid=2;}
    if(ev[mid]>ev[left]){const v=left;left=mid;mid=v;}
      const sd = det3(Fm, 0) < 0 ? -1 : 1;
      const o = 9 * i;
      for (let q = 0; q < 9; q++) R[o + q] = 0;
      for (let r = 0; r < 3; r++) {
        const k = r===0 ? left : r===1 ? mid : right;
        const s = Math.sqrt(Math.max(ev[k], 0));
        const vx = EV[k], vy = EV[3 + k], vz = EV[6 + k];
        let ux = Fm[0] * vx + Fm[1] * vy + Fm[2] * vz, uy = Fm[3] * vx + Fm[4] * vy + Fm[5] * vz, uz = Fm[6] * vx + Fm[7] * vy + Fm[8] * vz;
        ux /= s; uy /= s; uz /= s;
        const d = r === 2 ? sd : 1;
        R[o] += d * ux * vx; R[o + 1] += d * ux * vy; R[o + 2] += d * ux * vz;
        R[o + 3] += d * uy * vx; R[o + 4] += d * uy * vy; R[o + 5] += d * uy * vz;
        R[o + 6] += d * uz * vx; R[o + 7] += d * uz * vy; R[o + 8] += d * uz * vz;
      }
    }
    {   // the tangent-plane map's larger singular value
      const la = Math.sqrt(t0[0] * t0[0] + t0[1] * t0[1] + t0[2] * t0[2]);
      const ax = t0[0] / la, ay = t0[1] / la, az = t0[2] / la;
      const bx = N0[1] * az - N0[2] * ay, by = N0[2] * ax - N0[0] * az, bz = N0[0] * ay - N0[1] * ax;
      const e00 = t0[0] * ax + t0[1] * ay + t0[2] * az, e01 = t0[3] * ax + t0[4] * ay + t0[5] * az;
      const e10 = t0[0] * bx + t0[1] * by + t0[2] * bz, e11 = t0[3] * bx + t0[4] * by + t0[5] * bz;
      const de = e00 * e11 - e01 * e10;
      const i00 = e11 / de, i01 = -e01 / de, i10 = -e10 / de, i11 = e00 / de;
      let g00 = 0, g01 = 0, g11 = 0;
      for (let k = 0; k < 3; k++) {
        const c0 = t1[k] * i00 + t1[3 + k] * i10, c1 = t1[k] * i01 + t1[3 + k] * i11;
        g00 += c0 * c0; g01 += c0 * c1; g11 += c1 * c1;
      }
      const m = 0.5 * (g00 + g11), q = Math.sqrt(0.25 * (g00 - g11) * (g00 - g11) + g01 * g01);
      st[i] = Math.sqrt(m + q);
    }
  };
}

// ---------------------------------------------------------------- the distance of a point to a triangle (ya_bind's region order)
function ptTri(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  const va = d3 * d6 - d5 * d4, vb = d5 * d2 - d1 * d6, vc = d1 * d4 - d3 * d2;
  let qx, qy, qz;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; }
  else if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; }
  else if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; }
  else if (vc <= 0 && d1 >= 0 && d3 <= 0) { const t = d1 / (d1 - d3); qx = ax + abx * t; qy = ay + aby * t; qz = az + abz * t; }
  else if (vb <= 0 && d2 >= 0 && d6 <= 0) { const t = d2 / (d2 - d6); qx = ax + acx * t; qy = ay + acy * t; qz = az + acz * t; }
  else if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const t = (d4 - d3) / ((d4 - d3) + (d5 - d6)); qx = bx + (cx - bx) * t; qy = by + (cy - by) * t; qz = bz + (cz - bz) * t;
  } else {
    let den = va + vb + vc;
    if (Math.abs(den) < 1e-30) den = 1e-30;
    const v = vb / den, w = vc / den;
    qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
  }
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// ---------------------------------------------------------------- static: each lattice cell's window, nearest cells first
const staticCache = new WeakMap();
function staticOf(S) {
  let s = staticCache.get(S);
  if (s) return s;
  const NT = S.NT, WIN = S.WIN, nZ = S.vNodes.length / 4, nT = S.colTris.length / 3, n = S.nb.length / 4;
  let rmin = Infinity, rmax = -Infinity;
  for (let t = 0; t < nT; t++) { const r = S.colTriRc[2 * t]; if (r < rmin) rmin = r; if (r > rmax) rmax = r; }
  const nRows = rmax - rmin + 1;
  // the triangles of each cell
  const cnt = new Int32Array(nRows * NT + 1);
  for (let t = 0; t < nT; t++) cnt[(S.colTriRc[2 * t] - rmin) * NT + S.colTriRc[2 * t + 1] + 1]++;
  for (let c = 0; c < nRows * NT; c++) cnt[c + 1] += cnt[c];
  const cellTri = new Int32Array(nT), fill = cnt.slice(0, nRows * NT);
  for (let t = 0; t < nT; t++) cellTri[fill[(S.colTriRc[2 * t] - rmin) * NT + S.colTriRc[2 * t + 1]]++] = t;
  // a window per distinct cell of the zone's slots
  const cellOfSlot = new Int32Array(nZ);
  const winIdx = new Map();
  const starts = [0], tris = [];
  for (let j = 0; j < nZ; j++) {
    const r0 = S.vRc[2 * j], c0 = S.vRc[2 * j + 1], key = r0 * NT + c0;
    let w = winIdx.get(key);
    if (w === undefined) {
      const cols = [];
      for (let dc = -WIN; dc <= WIN; dc++) { const c = (((c0 + dc) % NT) + NT) % NT; if (!cols.includes(c)) cols.push(c); }
      const cells = [];
      for (let r = Math.max(rmin, r0 - WIN); r <= Math.min(rmax, r0 + WIN); r++) {
        for (const c of cols) {
          let dcc = Math.abs(c - c0); if (NT - dcc < dcc) dcc = NT - dcc;
          cells.push([Math.max(Math.abs(r - r0), dcc), r, c]);
        }
      }
      cells.sort((A, B) => A[0] - B[0] || A[1] - B[1] || A[2] - B[2]);
      for (const [, r, c] of cells) { const b = (r - rmin) * NT + c; for (let z = cnt[b]; z < cnt[b + 1]; z++) tris.push(cellTri[z]); }
      w = starts.length - 1;
      starts.push(tris.length);
      winIdx.set(key, w);
    }
    cellOfSlot[j] = w;
  }
  // per node, the nodes whose R / st it can change (itself and the nodes that take it as a grid neighbour)
  const nbOf = Array.from({ length: n }, (_, i) => [i]);
  for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) { const k = S.nb[4 * i + c]; if (k >= 0 && !nbOf[k].includes(i)) nbOf[k].push(i); }
  const revStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) revStart[i + 1] = revStart[i] + nbOf[i].length;
  const rev = new Int32Array(revStart[n]);
  for (let i = 0; i < n; i++) rev.set(nbOf[i], revStart[i]);
  s = { winStart: Int32Array.from(starts), winTri: Int32Array.from(tris), cellOfSlot, windows: starts.length - 1, revStart, rev,
    bytes: 4 * (starts.length + tris.length + nZ + n + 1 + rev.length) };
  staticCache.set(S, s);
  return s;
}

// ---------------------------------------------------------------- per pose
export function makeArrays(S, P) {
  const t0 = typeof performance !== "undefined" ? performance.now() : 0;
  const nV = S.V.length, n = S.nb.length / 4, nZ = S.vNodes.length / 4, nT = S.colTris.length / 3;
  const M = S.M, Q = S.Q, Mi = S.Minv, T = S.colTris, CX = P.CX, slot = S.slot, vW = S.vW, vN = S.vNodes, nb = S.nb;
  const st0 = staticOf(S);
  // the rest picture (the zero frame): rig's float32 positions and normals to A1
  const Xr = new Float64Array(3 * nV), Nr = new Float64Array(3 * nV);
  for (let v = 0; v < nV; v++) {
    const px = P.pos0V[3 * v], py = P.pos0V[3 * v + 1], pz = P.pos0V[3 * v + 2];
    Xr[3 * v] = px * M[0] + py * M[1] + pz * M[2] + M[3];
    Xr[3 * v + 1] = px * M[4] + py * M[5] + pz * M[6] + M[7];
    Xr[3 * v + 2] = px * M[8] + py * M[9] + pz * M[10] + M[11];
    const mx = P.nrm0V[3 * v], my = P.nrm0V[3 * v + 1], mz = P.nrm0V[3 * v + 2];
    const x = mx * Q[0] + my * Q[1] + mz * Q[2], y = mx * Q[3] + my * Q[4] + mz * Q[5], z = mx * Q[6] + my * Q[7] + mz * Q[8];
    const l = Math.sqrt(x * x + y * y + z * z);
    Nr[3 * v] = x / l; Nr[3 * v + 1] = y / l; Nr[3 * v + 2] = z / l;
  }
  // the rest R and st of every node (X1 = X0)
  const solve = makeNodeSolver();
  const Rrest = new Float64Array(9 * n), stRest = new Float64Array(n);
  for (let i = 0; i < n; i++) solve(P.X0, P.X0, nb, i, Rrest, stRest);
  const R = Float64Array.from(Rrest), st = Float64Array.from(stRest);
  // the triangles' boxes at the pose
  const box = new Float64Array(6 * nT);
  for (let t = 0; t < nT; t++) {
    const ia = 3 * T[3 * t], ib = 3 * T[3 * t + 1], ic = 3 * T[3 * t + 2];
    for (let d = 0; d < 3; d++) {
      const a = CX[ia + d], b = CX[ib + d], c = CX[ic + d];
      box[6 * t + d] = Math.min(a, b, c); box[6 * t + 3 + d] = Math.max(a, b, c);
    }
  }
  const dRest = new Float64Array(nZ).fill(NaN);
  const winStart = st0.winStart, winTri = st0.winTri, cellOfSlot = st0.cellOfSlot, revStart = st0.revStart, rev = st0.rev;
  const wordCount=(nT+31)>>>5;
  const allowed=new Uint32Array(wordCount*(winStart.length-1));
  for(let w=0;w+1<winStart.length;w++) {
    for(let k=winStart[w];k<winStart[w+1];k++){
      const t=winTri[k];
      allowed[w*wordCount+(t>>>5)] |= 1<<(t&31);
    }
  }
  const boxes=new Float64Array(nT*12), escape=new Int32Array(2*nT);
  const start=new Int32Array(2*nT), stop=new Int32Array(2*nT);
  const order=Int32Array.from({length:nT},(_,i)=>i);
  let nodesCount=0;
  function buildNode(lo,hi){
    const id=nodesCount++, i=6*id;
    let ax=Infinity,ay=Infinity,az=Infinity,bx=-Infinity,by=-Infinity,bz=-Infinity;
    for(let k=lo;k<hi;k++){
      const o=6*order[k];
      ax=Math.min(ax,box[o]); ay=Math.min(ay,box[o+1]); az=Math.min(az,box[o+2]);
      bx=Math.max(bx,box[o+3]); by=Math.max(by,box[o+4]); bz=Math.max(bz,box[o+5]);
    }
    boxes[i]=ax; boxes[i+1]=ay; boxes[i+2]=az;
    boxes[i+3]=bx; boxes[i+4]=by; boxes[i+5]=bz;
    if(hi-lo<=5){ start[id]=lo; stop[id]=hi; }
    else {
      const d=bx-ax>by-ay ? bx-ax>bz-az?0:2 : by-ay>bz-az?1:2;
      const mid=(lo+hi)>>>1;
      order.subarray(lo,hi).sort((a,b)=>(box[6*a+d]+box[6*a+d+3])-(box[6*b+d]+box[6*b+d+3]));
      buildNode(lo,mid);buildNode(mid,hi);
    }
    escape[id]=nodesCount;
  }
  if(nT)buildNode(0,nT);
  const seed=new Int32Array(nZ).fill(-1);
  const center=new Float64Array(nZ*4);
  function triD(t,px,py,pz){
      const ia = 3 * T[3 * t], ib = 3 * T[3 * t + 1], ic = 3 * T[3 * t + 2];
      const a = ptTri(px, py, pz, CX[ia], CX[ia + 1], CX[ia + 2], CX[ib], CX[ib + 1], CX[ib + 2], CX[ic], CX[ic + 1], CX[ic + 2]);
      stats.ptTri++;
      return a;
  }
  // Only the lift mask uses thresholds. The rest distance still requires the exact minimum.
  function minDist(j,px,py,pz,restD=-Infinity) {
    const w=cellOfSlot[j],mask=w*wordCount;
    if(winStart[w]===winStart[w+1])return Infinity;
    // Any valid triangle supplies an upper bound. A previous closest triangle
    // tends to be tight, but never overrides the exact search inside that bound.
    let hit=seed[j]<0?winTri[winStart[w]]:seed[j];
    const q=4*j;
    const ax=px-center[q], ay=py-center[q+1], az=pz-center[q+2];
    if (ax*ax+ay*ay+az*az < center[q+3]) return triD(hit,px,py,pz);
    let lower2=Infinity, other=Infinity;
    let best=triD(hit,px,py,pz);
    if (Number.isNaN(best)) best=Infinity;
    // Any admissible triangle at or below rest forces the same saturated value.
    // Outside the fade band the mask is exactly zero even after float32 conversion.
    // An early exit must never replace the previous exact-distance witness.
    const cap=Number.isFinite(restD)?restD+LIFT_FADE+1e-7:Infinity;
    if (best<=restD && Number.isFinite(best)) return best;
    let limit=Math.min(best,cap)+SKIP_EPS, lim2=limit*limit;
    for(let i=0;i<nodesCount;){
      const b=6*i;
      const dx=Math.max(boxes[b]-px,px-boxes[b+3],0);
      const dy=Math.max(boxes[b+1]-py,py-boxes[b+4],0);
      const dz=Math.max(boxes[b+2]-pz,pz-boxes[b+5],0);
      const r2=dx*dx+dy*dy+dz*dz;
      if(r2>lim2) { lower2=Math.min(r2,lower2); i=escape[i]; continue; }
      for(let k=start[i];k<stop[i];k++){
        const t=order[k];
        if(t===hit || !(allowed[mask+(t>>>5)] & (1<<(t&31)))) continue;
        const j=6*t;
        const x=Math.max(box[j]-px,px-box[j+3],0);
        const y=Math.max(box[j+1]-py,py-box[j+4],0);
        const z=Math.max(box[j+2]-pz,pz-box[j+5],0);
        const s2=x*x+y*y+z*z;
        if(s2>lim2) { lower2=Math.min(s2,lower2); continue; }
        const a=triD(t,px,py,pz);
        if(a<best) {
          if(a<=restD) return a;
          other=Math.min(other,best); best=a; hit=t; limit=Math.min(best,cap)+SKIP_EPS; lim2=limit*limit;
        }
        else if(a<other) other=a;
      }
      i++;
    }
    if(best>cap) return best;
    const margin=Math.max(0,(Math.min(other,Math.sqrt(lower2))-best)*0.5-Math.max(1e-8,SKIP_EPS));
    center[q]=px; center[q+1]=py; center[q+2]=pz; center[q+3]=margin*margin;
    seed[j]=hit;
    return best;
  }
  // per-frame work arrays
  const dm = new Float64Array(3 * n), X1 = new Float64Array(3 * n), movedN = new Uint8Array(n), touched = new Uint8Array(n);
  const tList = new Int32Array(n);
  let fp = new Float64Array(n), fs = new Float64Array(n), ta = new Float64Array(n), tb = new Float64Array(n);
  const stats = { frames: 0, zeroFrames: 0, ptTri: 0, lifts: 0, touchedNodes: 0, movedVerts: 0 };

  function pass(f, a, o) {   // (f[prev] + 2 f + f[next]) * 0.25 along nb's pair a (0: wales' pair, 2: courses' pair), a missing one 0
    for (let i = 0; i < n; i++) {
      const p = nb[4 * i + a], q = nb[4 * i + a + 1];
      const fpv = p >= 0 ? f[p] : 0.0, fnv = q >= 0 ? f[q] : 0.0;
      o[i] = (fpv + 2.0 * f[i] + fnv) * 0.25;
    }
  }

  function frame(disp) {
    const X = new Float64Array(3 * nV), N = new Float64Array(3 * nV), ks = new Float32Array(nV), kp = new Float32Array(nV);
    stats.frames++;
    let any = false;
    if (disp) {
      for (let i = 0; i < n; i++) {
        const m = disp[3 * i] !== 0 || disp[3 * i + 1] !== 0 || disp[3 * i + 2] !== 0;
        movedN[i] = m ? 1 : 0;
        if (m) any = true;
      }
    }
    if (!any) { X.set(Xr); N.set(Nr); stats.zeroFrames++; return { X, N, ks, kp, zero: true, moved: 0, lifts: 0 }; }
    for (let i = 0; i < n; i++) {
      const x = disp[3 * i], y = disp[3 * i + 1], z = disp[3 * i + 2];
      dm[3 * i] = x * Mi[0] + y * Mi[1] + z * Mi[2];
      dm[3 * i + 1] = x * Mi[3] + y * Mi[4] + z * Mi[5];
      dm[3 * i + 2] = x * Mi[6] + y * Mi[7] + z * Mi[8];
    }
    for (let q = 0; q < 3 * n; q++) X1[q] = P.X0[q] + disp[q];
    // the nodes whose R / st can differ from the rest's: solved; the others keep the rest's bits
    let nt = 0;
    for (let i = 0; i < n; i++) {
      if (!movedN[i]) continue;
      for (let z = revStart[i]; z < revStart[i + 1]; z++) { const k = rev[z]; if (!touched[k]) { touched[k] = 1; tList[nt++] = k; } }
    }
    for (let z = 0; z < nt; z++) solve(P.X0, X1, nb, tList[z], R, st);
    stats.touchedNodes += nt;
    // look B2's node fields
    for (let i = 0; i < n; i++) { fp[i] = smooth(P_LO, P_HI, st[i]); fs[i] = smooth(S_LO, S_HI, st[i]); }
    pass(fp, 2, ta); pass(ta, 2, tb); pass(tb, 0, ta); pass(ta, 0, tb);
    const FP = tb;
    pass(fs, 2, ta); pass(ta, 0, fs);   // fs <- the courses' pass then the wales' pass (ta is free again: FP is tb)
    const FS = fs;
    for (let i = 0; i < n; i++) if (S.pinned[i]) { FP[i] = 0.0; FS[i] = 0.0; }
    // the vertices
    let movedV = 0, lifts = 0;
    for (let v = 0; v < nV; v++) {
      const j = slot[v];
      if (j < 0) {
        X[3 * v] = Xr[3 * v]; X[3 * v + 1] = Xr[3 * v + 1]; X[3 * v + 2] = Xr[3 * v + 2];
        N[3 * v] = Nr[3 * v]; N[3 * v + 1] = Nr[3 * v + 1]; N[3 * v + 2] = Nr[3 * v + 2];
        continue;
      }
      let dx = 0, dy = 0, dz = 0, s = 0, p = 0;
      for (let c = 0; c < 4; c++) {
        const w = vW[4 * j + c], k = vN[4 * j + c];
        dx += w * dm[3 * k]; dy += w * dm[3 * k + 1]; dz += w * dm[3 * k + 2];
        s += w * FS[k]; p += w * FP[k];
      }
      ks[v] = s;
      if (dx === 0 && dy === 0 && dz === 0) {
        X[3 * v] = Xr[3 * v]; X[3 * v + 1] = Xr[3 * v + 1]; X[3 * v + 2] = Xr[3 * v + 2];
        N[3 * v] = Nr[3 * v]; N[3 * v + 1] = Nr[3 * v + 1]; N[3 * v + 2] = Nr[3 * v + 2];
        kp[v] = CAP * p * (1.0 - smooth(0.0, LIFT_FADE, 0.0));
        continue;
      }
      movedV++;
      const p0x = P.pos0V[3 * v], p0y = P.pos0V[3 * v + 1], p0z = P.pos0V[3 * v + 2];
      const px = f32(p0x + dx), py = f32(p0y + dy), pz = f32(p0z + dz);
      const mx = P.nrm0V[3 * v], my = P.nrm0V[3 * v + 1], mz = P.nrm0V[3 * v + 2];
      const ax = mx * Q[0] + my * Q[1] + mz * Q[2], ay = mx * Q[3] + my * Q[4] + mz * Q[5], az = mx * Q[6] + my * Q[7] + mz * Q[8];
      let rx = 0, ry = 0, rz = 0;
      for (let c = 0; c < 4; c++) {
        const w = vW[4 * j + c], o = 9 * vN[4 * j + c];
        rx += w * (R[o] * ax + R[o + 1] * ay + R[o + 2] * az);
        ry += w * (R[o + 3] * ax + R[o + 4] * ay + R[o + 5] * az);
        rz += w * (R[o + 6] * ax + R[o + 7] * ay + R[o + 8] * az);
      }
      const l = Math.sqrt(rx * rx + ry * ry + rz * rz);
      rx /= l; ry /= l; rz /= l;
      const nx = f32(rx * Q[0] + ry * Q[3] + rz * Q[6]), ny = f32(rx * Q[1] + ry * Q[4] + rz * Q[7]), nz = f32(rx * Q[2] + ry * Q[5] + rz * Q[8]);
      const Xx = px * M[0] + py * M[1] + pz * M[2] + M[3], Xy = px * M[4] + py * M[5] + pz * M[6] + M[7], Xz = px * M[8] + py * M[9] + pz * M[10] + M[11];
      X[3 * v] = Xx; X[3 * v + 1] = Xy; X[3 * v + 2] = Xz;
      const gx = nx * Q[0] + ny * Q[1] + nz * Q[2], gy = nx * Q[3] + ny * Q[4] + nz * Q[5], gz = nx * Q[6] + ny * Q[7] + nz * Q[8];
      const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
      N[3 * v] = gx / gl; N[3 * v + 1] = gy / gl; N[3 * v + 2] = gz / gl;
      let lift = 0;
      if (p !== 0) {
        let dr = dRest[j];
        if (dr !== dr) {
          const rx0 = p0x * M[0] + p0y * M[1] + p0z * M[2] + M[3], ry0 = p0x * M[4] + p0y * M[5] + p0z * M[6] + M[7], rz0 = p0x * M[8] + p0y * M[9] + p0z * M[10] + M[11];
          dr = dRest[j] = minDist(j, rx0, ry0, rz0);
        }
        lift = f32(minDist(j, Xx, Xy, Xz, dr) - dr);
        lifts++;
      }
      kp[v] = CAP * p * (1.0 - smooth(0.0, LIFT_FADE, Math.max(lift, 0.0)));
    }
    // the solved nodes back to the rest's bits for the next frame
    for (let z = 0; z < nt; z++) {
      const k = tList[z];
      touched[k] = 0;
      st[k] = stRest[k];
      for (let q = 0; q < 9; q++) R[9 * k + q] = Rrest[9 * k + q];
    }
    stats.lifts += lifts;
    stats.movedVerts += movedV;
    return { X, N, ks, kp, zero: false, moved: movedV, lifts, touched: nt };
  }

  const msMake = typeof performance !== "undefined" ? performance.now() - t0 : 0;
  return { frame, stats, info: { msMake, windows: st0.windows, windowTris: st0.winTri.length, staticBytes: st0.bytes,
    poseBytes: 8 * (Xr.length + Nr.length + 2 * Rrest.length + 2 * stRest.length + box.length + dRest.length) } };
}
