// combined1/run: the parts of the combined set-up that need no file access, so the same code runs under Node (the
// harness, the runners) and inside the viewer's worker (a browser module worker). lib.mjs and drest.mjs read the files
// and call these.
export const P_BASE = { hairRadius: 0.0017, turnMax: 179 };
export const P_SWITCHES = { restoreMode: "yield", turnRate: 6, entrySide: true, yieldOnPinch: true, pushVelCap: 0 };
export const P_SLEEP = { snapEps: 1e-4, snapVel: 1e-3 };
export const P_COMBINED = { ...P_BASE, ...P_SWITCHES, ...P_SLEEP };
// the Stage 1 base (adopted 2026-11-24): + the smoothed bending-rate damping, on solver/hair_bd.mjs
export const P_DAMP = { bsOn: true, bsBeta: 1.2 };
export const P_STAGE1 = { ...P_COMBINED, ...P_DAMP };

// strand.json + its rest positions -> the `data` object the Stage 1 solvers take, and the simulation's own finger
export function buildSet(js, rest, opts = {}) {
  const { G, P } = js;
  const count = Int32Array.from(js.count), held = Int32Array.from(js.held);
  const materialCm = new Float32Array(G * P);
  for (let g = 0; g < G; g++) for (let j = 0; j < P; j++) materialCm[g * P + j] = js.materialCm[g][j];
  const active = new Uint8Array(G * P);
  for (let g = 0; g < G; g++) for (let j = 0; j < count[g]; j++) active[g * P + j] = 1;
  const restLength = new Float32Array(G * (P - 1));
  for (let g = 0; g < G; g++) for (let j = 0; j < P - 1; j++) {
    const i = (g * P + j) * 3;
    restLength[g * (P - 1) + j] = Math.hypot(rest[i + 3] - rest[i], rest[i + 4] - rest[i + 1], rest[i + 5] - rest[i + 2]);
  }
  const cam = js.camera;
  const capsules = opts.lid === false ? js.capsules : [...js.capsules, ...js.lidCapsules];
  const data = {
    mode: "full", G, P, drawnP: P, units: "m", rest, held, count, active, restLength, materialCm,
    drawn: new Uint8Array(G * P).fill(1), capsules, planes: [],
    camera: { width: cam.width, height: cam.height, M: Float64Array.from(cam.worldToClip), eye: cam.eye, forward: cam.forward, right: cam.right, up: cam.up },
    jitterSeed: js.jitterSeed,
  };
  // the simulation's own finger: 240 Hz poses {a: knuckle, b: tip} in the world, one capsule
  const fr = js.finger240.frames, rate = js.finger240.rate, r = js.finger240.r;
  const cap = { a0: [0, 0, 0], b0: [0, 0, 0], a1: [0, 0, 0], b1: [0, 0, 0], r };
  const list = [cap], none = [];
  const poseAt = (t, out) => {
    const u = t * rate, i = Math.floor(u + 1e-9), w = u - i;
    const p0 = fr[i], p1 = fr[Math.min(i + 1, fr.length - 1)];
    if (!p0) return false;
    for (let d = 0; d < 3; d++) {
      out.a[d] = w < 1e-6 || !p1 ? p0.a[d] : p0.a[d] * (1 - w) + p1.a[d] * w;
      out.b[d] = w < 1e-6 || !p1 ? p0.b[d] : p0.b[d] * (1 - w) + p1.b[d] * w;
    }
    return true;
  };
  const q0 = { a: [0, 0, 0], b: [0, 0, 0] }, q1 = { a: [0, 0, 0], b: [0, 0, 0] };
  const finger = (t0, t1) => {
    if (!poseAt(t1, q1)) return none;
    if (!poseAt(t0, q0)) { q0.a = q1.a.slice(); q0.b = q1.b.slice(); }
    for (let d = 0; d < 3; d++) { cap.a0[d] = q0.a[d]; cap.b0[d] = q0.b[d]; cap.a1[d] = q1.a[d]; cap.b1[d] = q1.b[d]; }
    return list;
  };
  let lastPose = -1;
  fr.forEach((p, i) => { if (p) lastPose = i; });
  return { js, data, finger, fingerEndS: lastPose / rate };
}

const TYPES = { float32: Float32Array, float64: Float64Array, int32: Int32Array, uint8: Uint8Array, int64: BigInt64Array };
// skin.json + skin.bin (an ArrayBuffer) -> the skin's tables (as audit2/skin/skin.mjs loadTables)
export function tablesFrom(meta, ab) {
  const T = { meta };
  for (const [k, d] of Object.entries(meta.arrays)) T[k] = new TYPES[d.dtype](ab, d.offset, d.length);
  return T;
}

function segSeg(p0x, p0y, p0z, ex, ey, ez, q0x, q0y, q0z, ux, uy, uz, out) {
  const rx = p0x - q0x, ry = p0y - q0y, rz = p0z - q0z;
  const a = ex * ex + ey * ey + ez * ez, e = ux * ux + uy * uy + uz * uz, f = ux * rx + uy * ry + uz * rz;
  let s = 0, t = 0;
  if (a <= 1e-18 && e <= 1e-18) { s = 0; t = 0; } else if (a <= 1e-18) { t = Math.min(1, Math.max(0, f / e)); } else {
    const c = ex * rx + ey * ry + ez * rz;
    if (e <= 1e-18) { s = Math.min(1, Math.max(0, -c / a)); } else {
      const b = ex * ux + ey * uy + ez * uz, den = a * e - b * b;
      s = den > 1e-18 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const dx = rx + s * ex - t * ux, dy = ry + s * ey - t * uy, dz = rz + s * ez - t * uz;
  out[0] = dx * dx + dy * dy + dz * dz; out[1] = s;
  return out;
}

// the pointer on the drawn hair (see drest.mjs for the description); foot = guide_foot.json's footCm
export function createDrestCore(d256, S, solver, foot) {
  const { js, data } = S;
  const K = data.G, SP = data.P, PD = d256.drawnP, PG = d256.P, GG = d256.G;
  const sr = data.rest, mat = data.materialCm, cnt = data.count;
  // a strand's rest point at m cm of material from the tie -> [chain index, t]
  const at = (k, m, o) => {
    const n = cnt[k];
    let i = 0;
    while (i < n - 2 && mat[k * SP + i + 1] <= m) i++;
    const a = mat[k * SP + i], b = mat[k * SP + i + 1];
    o[0] = k * SP + i; o[1] = Math.max(0, Math.min(1, (m - a) / (b - a || 1)));
    return o;
  };
  const tmp = [0, 0];
  // ---- images ----
  const imgK = [], imgG = [];
  const has = new Uint8Array(K);
  for (let g = 0; g < GG; g++) { imgK.push(js.guideDriver[g]); imgG.push(g); has[js.guideDriver[g]] = 1; }
  // strands without a guide: the nearest strand (mean rest distance at 12 material stations, 6..60 cm) that has one
  const station = (k, out) => { for (let s = 0; s < 12; s++) { at(k, 6 + s * (54 / 11), tmp); const i = tmp[0] * 3, t = tmp[1]; for (let d = 0; d < 3; d++) out[s * 3 + d] = sr[i + d] * (1 - t) + sr[i + 3 + d] * t; } return out; };
  const st = Array.from({ length: K }, (_, k) => station(k, new Float64Array(36)));
  let borrowed = 0, borrowMax = 0;
  const firstImg = new Int32Array(K).fill(-1);
  for (let i = 0; i < imgK.length; i++) if (firstImg[imgK[i]] < 0) firstImg[imgK[i]] = i;
  const borrowFrom = new Int32Array(K).fill(-1);
  for (let k = 0; k < K; k++) {
    if (has[k]) continue;
    let best = -1, bd = Infinity;
    for (let k2 = 0; k2 < K; k2++) {
      if (!has[k2]) continue;
      let d = 0;
      for (let s = 0; s < 12; s++) d += Math.hypot(st[k][s * 3] - st[k2][s * 3], st[k][s * 3 + 1] - st[k2][s * 3 + 1], st[k][s * 3 + 2] - st[k2][s * 3 + 2]);
      if (d < bd) { bd = d; best = k2; }
    }
    borrowFrom[k] = best; borrowed++;
    if (bd / 12 > borrowMax) borrowMax = bd / 12;
    imgK.push(k); imgG.push(imgG[firstImg[best]]);
  }
  const NI = imgK.length;
  const mapI = new Int32Array(NI * PD), mapT = new Float32Array(NI * PD), offs = new Float64Array(NI * PD * 3), img = new Float64Array(NI * PD * 3);
  for (let i = 0; i < NI; i++) {
    const k = imgK[i], g = imgG[i], src = borrowFrom[k] >= 0 ? borrowFrom[k] : k;   // the strand the offsets are measured from
    for (let j = 0; j < PD; j++) {
      const m = d256.materialCm[g * PG + j] + foot[g];
      at(src, m, tmp);
      const si = tmp[0] * 3, stt = tmp[1], q = (g * PG + j) * 3, o = (i * PD + j) * 3;
      for (let d = 0; d < 3; d++) offs[o + d] = d256.rest[q + d] - (sr[si + d] * (1 - stt) + sr[si + 3 + d] * stt);
      at(k, m, tmp);
      mapI[i * PD + j] = tmp[0]; mapT[i * PD + j] = tmp[1];
    }
  }
  const x = solver.x, s0 = solver.capShift0, s1 = solver.capShift1;
  const bestI = new Int32Array(K).fill(-1), prevI = new Int32Array(K), bestD = new Float64Array(K), ss2 = [0, 0];
  let lastActive = false, on = false;
  function images() {
    for (let i = 0; i < NI; i++) for (let j = 0; j < PD; j++) {
      const p = i * PD + j, o = p * 3, c = mapI[p] * 3, t = mapT[p];
      img[o] = x[c] * (1 - t) + x[c + 3] * t + offs[o];
      img[o + 1] = x[c + 1] * (1 - t) + x[c + 4] * t + offs[o + 1];
      img[o + 2] = x[c + 2] * (1 - t) + x[c + 5] * t + offs[o + 2];
    }
  }
  function before(c) {
    if (!c) { if (on) { solver.setShift(false); on = false; } lastActive = false; return; }
    if (!on) { solver.setShift(true); on = true; }
    images();
    const ax = c.a1[0], ay = c.a1[1], az = c.a1[2], ux = c.b1[0] - ax, uy = c.b1[1] - ay, uz = c.b1[2] - az;
    const uu = ux * ux + uy * uy + uz * uz, iu = uu > 1e-18 ? 1 / uu : 0;
    bestD.fill(Infinity);
    prevI.set(bestI);
    for (let i = 0; i < NI; i++) {
      const base = i * PD * 3;
      let bj = 0, bd = Infinity;
      for (let j = 0; j < PD; j++) {
        const o = base + j * 3;
        const wx = img[o] - ax, wy = img[o + 1] - ay, wz = img[o + 2] - az;
        let t = (wx * ux + wy * uy + wz * uz) * iu;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const dx = wx - t * ux, dy = wy - t * uy, dz = wz - t * uz, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bd) { bd = d2; bj = j; }
      }
      const k = imgK[i];
      if (bd >= bestD[k] * 4 + 1e-4) continue;   // far from this strand's best so far: the refinement cannot win
      let rj = bj, rs = 0, rd = bd;
      for (let j = Math.max(0, bj - 1); j <= Math.min(PD - 2, bj); j++) {
        const o = base + j * 3;
        segSeg(img[o], img[o + 1], img[o + 2], img[o + 3] - img[o], img[o + 4] - img[o + 1], img[o + 5] - img[o + 2], ax, ay, az, ux, uy, uz, ss2);
        if (ss2[0] <= rd) { rd = ss2[0]; rj = j; rs = ss2[1]; }
      }
      if (rd < bestD[k]) {
        bestD[k] = rd; bestI[k] = i;
        const o = base + rj * 3, o1 = rs > 0 ? o + 3 : o;
        for (let d = 0; d < 3; d++) s1[k * 3 + d] = offs[o + d] + rs * (offs[o1 + d] - offs[o + d]);
      }
    }
    for (let k = 0; k < K; k++) if (!lastActive || prevI[k] !== bestI[k]) { s0[k * 3] = s1[k * 3]; s0[k * 3 + 1] = s1[k * 3 + 1]; s0[k * 3 + 2] = s1[k * 3 + 2]; }
    lastActive = true;
  }
  return {
    before,
    after() { if (on && lastActive) s0.set(s1); },
    reset() { bestI.fill(-1); lastActive = false; if (on) { solver.setShift(false); on = false; } },
    get on() { return on; },
    images() { images(); return img; },
    info: { images: NI, strands: K, strandsBorrowing: borrowed, borrowMeanRestDistMmMax: +(borrowMax * 1e3).toFixed(1) },
    imgK, imgG, PD,
  };
}
