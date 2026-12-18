// ZG (own code): the WGSL of zg_draw_gpu.mjs, METHOD (tail_live/ze_draw/METHOD.md, ze_draw.py) as compute passes. One shader module
// per pipeline (COMMON + its part); every pipeline reads the uniform block at group 0 and its own buffers at group 1.
// Coordinates: "q" = sample units of the box at 4x, q = SS * (frame px - box x0), so that sample (i, j) has its centre at
// (i + 0.5, j + 0.5). The CPU reference's rules are kept as ze_draw.py writes them: inclusive edges (all three barycentrics >= 0,
// either winding), the nearest face, the lowest face index on a tie of depth, perspective-correct barycentrics, the hide test, the
// rest place snapped by safe_of, bilinear base over pixel centres, the three terms, the pixel filter (zero beyond the box), the
// coverage weight (box 7 px, zero beyond the box, / 49, x 4, clipped), the combine (1 - w)(base - F(rest)) + F(pulled).
export const COMMON = /* wgsl */ `
struct U {
  W4: u32, H4: u32, w: u32, h: u32,
  nF: u32, nV: u32, mode: u32, restMode: u32,
  dX: u32, dY: u32, dW: u32, wBoxR: u32,
  a_graze: f32, a_up: f32, b_sheen: f32, b_skin: f32,
  skin: vec4f,
  hideEps: f32, wGain: f32, wBoxInv: f32, pad0: f32,
  taps0: vec4f,
  taps1: vec4f,
};
@group(0) @binding(0) var<uniform> u: U;

fn tap(t: u32) -> f32 {
  if (t < 4u) { return u.taps0[t]; }
  return u.taps1[t - 4u];
}
`;

// ---------------------------------------------------------------- the raster: clearKeys, then raster mode 0 (depth), mode 1 (face)
// depthKey[s] = max over covering faces of ~bits(z) (the smallest z: z > 0, so its bits order as the floats do);
// faceKey[s] = max of nF - f over the faces with that depth (the lowest face index on a tie); 0 = not covered.
// vtx: per vertex 3 x vec4: (qx, qy, z, ks), (ex, ey, ez, kp), (nx, ny, nz, 0); the pulled drawing's nV vertices, then the rest's.
export const RASTER = /* wgsl */ `
@group(1) @binding(0) var<storage, read_write> depthKey: array<atomic<u32>>;
@group(1) @binding(1) var<storage, read_write> faceKey: array<atomic<u32>>;
@group(1) @binding(2) var<storage, read> faces: array<u32>;
@group(1) @binding(3) var<storage, read> vtx: array<vec4f>;

@compute @workgroup_size(256)
fn clearKeys(@builtin(global_invocation_id) gid: vec3u) {
  let s = gid.x;
  if (s >= u.W4 * u.H4) { return; }
  atomicStore(&depthKey[s], 0u);
  atomicStore(&faceKey[s], 0u);
}

@compute @workgroup_size(64)
fn raster(@builtin(global_invocation_id) gid: vec3u) {
  let f = gid.x;
  if (f >= u.nF) { return; }
  let ia = faces[3u * f]; let ib = faces[3u * f + 1u]; let ic = faces[3u * f + 2u];
  let A = vtx[3u * ia]; let B = vtx[3u * ib]; let C = vtx[3u * ic];
  if (!(A.z > 0.0 && B.z > 0.0 && C.z > 0.0)) { return; }
  let i0 = max(ceil(min(min(A.x, B.x), C.x) - 0.5), 0.0);
  let i1 = min(floor(max(max(A.x, B.x), C.x) - 0.5), f32(u.W4) - 1.0);
  let j0 = max(ceil(min(min(A.y, B.y), C.y) - 0.5), 0.0);
  let j1 = min(floor(max(max(A.y, B.y), C.y) - 0.5), f32(u.H4) - 1.0);
  if (i1 < i0 || j1 < j0) { return; }
  let d = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
  if (d == 0.0) { return; }
  let fk = u.nF - f;
  for (var jj = i32(j0); jj <= i32(j1); jj++) {
    let py = f32(jj) + 0.5;
    for (var ii = i32(i0); ii <= i32(i1); ii++) {
      let px = f32(ii) + 0.5;
      let w1 = ((px - A.x) * (C.y - A.y) - (C.x - A.x) * (py - A.y)) / d;
      let w2 = ((B.x - A.x) * (py - A.y) - (px - A.x) * (B.y - A.y)) / d;
      let w0 = 1.0 - w1 - w2;
      if (w0 >= 0.0 && w1 >= 0.0 && w2 >= 0.0) {
        let iz = w0 / A.z + w1 / B.z + w2 / C.z;
        let zz = 1.0 / iz;
        let key = ~bitcast<u32>(zz);
        let s = u32(jj) * u.W4 + u32(ii);
        if (u.mode == 0u) {
          atomicMax(&depthKey[s], key);
        } else if (atomicLoad(&depthKey[s]) == key) {
          atomicMax(&faceKey[s], fk);
        }
      }
    }
  }
}
`;

// ---------------------------------------------------------------- per sample: the drawing's value (15 channels) and its flags
// sstat[s] = (safe_of[s], the base pixel of outside_of[s], bits of the hide depth (+inf where none or the zone's own fabric), covR[s])
// vOut[s * 16 + k], k < 15: the value; vOut[s * 16 + 15]: bits  1 = covered-and-unhidden in one drawing only (xo),
// 2 = a value whose bits differ from the rest drawing's (pulled drawing only), 4 = covered and unhidden.
export const SAMPLES = /* wgsl */ `
@group(1) @binding(0) var<storage, read> fkey: array<u32>;
@group(1) @binding(1) var<storage, read> faces: array<u32>;
@group(1) @binding(2) var<storage, read> vtx: array<vec4f>;
@group(1) @binding(3) var<storage, read> sstat: array<vec4u>;
@group(1) @binding(4) var<storage, read> base: array<f32>;
@group(1) @binding(5) var<storage, read> vRin: array<f32>;
@group(1) @binding(6) var<storage, read_write> vOut: array<f32>;

fn ownPixel(s: u32) -> u32 {
  return ((s / u.W4) / 4u) * u.w + (s % u.W4) / 4u;
}

@compute @workgroup_size(256)
fn samples(@builtin(global_invocation_id) gid: vec3u) {
  let s = gid.x;
  if (s >= u.W4 * u.H4) { return; }
  let st = sstat[s];
  let fk = fkey[s];
  var covd = false;
  var v: array<f32, 15>;
  var src = st.y;
  if (fk != 0u) {
    let f = u.nF - fk;
    let ia = faces[3u * f]; let ib = faces[3u * f + 1u]; let ic = faces[3u * f + 2u];
    let A = vtx[3u * ia]; let B = vtx[3u * ib]; let C = vtx[3u * ic];
    let px = f32(s % u.W4) + 0.5;
    let py = f32(s / u.W4) + 0.5;
    let d = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
    let w1 = ((px - A.x) * (C.y - A.y) - (C.x - A.x) * (py - A.y)) / d;
    let w2 = ((B.x - A.x) * (py - A.y) - (px - A.x) * (B.y - A.y)) / d;
    let w0 = 1.0 - w1 - w2;
    let iz = w0 / A.z + w1 / B.z + w2 / C.z;
    let z = 1.0 / iz;
    let bp = vec3f(w0 / A.z, w1 / B.z, w2 / C.z) / iz;
    let hd = bitcast<f32>(st.z);
    if (hd < z - u.hideEps) {
      src = ownPixel(s);
    } else {
      covd = true;
      // the rest place of the point drawn: its barycentrics on the rest triangle, projected; exactly the depth-weighted mean of the
      // rest vertices' sample coordinates (the projection is a ratio of linear functions)
      let ra = 3u * (u.nV + ia); let rb = 3u * (u.nV + ib); let rc = 3u * (u.nV + ic);
      let RA = vtx[ra]; let RB = vtx[rb]; let RC = vtx[rc];
      let ga = bp.x * RA.z; let gb = bp.y * RB.z; let gc = bp.z * RC.z;
      let den = ga + gb + gc;
      var uq = (ga * RA.x + gb * RB.x + gc * RC.x) / den;
      var vq = (ga * RA.y + gb * RB.y + gc * RC.y) / den;
      let iu = clamp(i32(floor(uq)), 0, i32(u.W4) - 1);
      let iv = clamp(i32(floor(vq)), 0, i32(u.H4) - 1);
      let q = u32(iv) * u.W4 + u32(iu);
      let sq = sstat[q].x;
      if (sq != q) {
        uq = f32(sq % u.W4) + 0.5;
        vq = f32(sq / u.W4) + 0.5;
      }
      let fx = clamp(uq * 0.25 - 0.5, 0.0, f32(u.w) - 1.0);
      let fy = clamp(vq * 0.25 - 0.5, 0.0, f32(u.h) - 1.0);
      let ix = min(u32(floor(fx)), u.w - 2u);
      let iy = min(u32(floor(fy)), u.h - 2u);
      let tx = fx - f32(ix);
      let ty = fy - f32(iy);
      let p00 = (iy * u.w + ix) * 15u; let p01 = p00 + 15u;
      let p10 = ((iy + 1u) * u.w + ix) * 15u; let p11 = p10 + 15u;
      let EA = vtx[3u * ia + 1u]; let EB = vtx[3u * ib + 1u]; let EC = vtx[3u * ic + 1u];
      let NA = vtx[3u * ia + 2u]; let NB = vtx[3u * ib + 2u]; let NC = vtx[3u * ic + 2u];
      let REA = vtx[ra + 1u]; let REB = vtx[rb + 1u]; let REC = vtx[rc + 1u];
      let RNA = vtx[ra + 2u]; let RNB = vtx[rb + 2u]; let RNC = vtx[rc + 2u];
      let n = normalize(bp.x * NA.xyz + bp.y * NB.xyz + bp.z * NC.xyz);
      let n0 = normalize(bp.x * RNA.xyz + bp.y * RNB.xyz + bp.z * RNC.xyz);
      let vd = -normalize(bp.x * EA.xyz + bp.y * EB.xyz + bp.z * EC.xyz);
      let vd0 = -normalize(bp.x * REA.xyz + bp.y * REB.xyz + bp.z * REC.xyz);
      let dg = (1.0 - abs(dot(n, vd))) - (1.0 - abs(dot(n0, vd0)));
      let dz = n.z - n0.z;
      let ks = bp.x * A.w + bp.y * B.w + bp.z * C.w;
      let kp = bp.x * EA.w + bp.y * EB.w + bp.z * EC.w;
      let sh = exp(u.a_graze * dg + u.a_up * dz) * (1.0 + u.b_sheen * ks);
      let und = vec3f(1.0) + kp * (u.b_skin * u.skin.xyz - vec3f(1.0));
      for (var k = 0u; k < 15u; k++) {
        let c = (base[p00 + k] * (1.0 - tx) + base[p01 + k] * tx) * (1.0 - ty) + (base[p10 + k] * (1.0 - tx) + base[p11 + k] * tx) * ty;
        v[k] = c * sh * und[k % 3u];
      }
    }
  }
  if (!covd) {
    for (var k = 0u; k < 15u; k++) { v[k] = base[src * 15u + k]; }
  }
  let o = s * 16u;
  var changed = 0u;
  if (u.restMode == 0u) {
    for (var k = 0u; k < 15u; k++) {
      if (bitcast<u32>(v[k]) != bitcast<u32>(vRin[o + k])) { changed = 2u; }
    }
  }
  for (var k = 0u; k < 15u; k++) { vOut[o + k] = v[k]; }
  let xo = select(0u, 1u, covd != (st.w != 0u));
  vOut[o + 15u] = bitcast<f32>(xo | changed | select(0u, 4u, covd));
}
`;

// ---------------------------------------------------------------- the rest coverage as bits (pose set only; 32 samples a word)
export const PACKCOV = /* wgsl */ `
@group(1) @binding(0) var<storage, read> vSrc: array<f32>;
@group(1) @binding(1) var<storage, read_write> covBits: array<u32>;

@compute @workgroup_size(256)
fn packCov(@builtin(global_invocation_id) gid: vec3u) {
  let wi = gid.x;
  let n = u.W4 * u.H4;
  if (wi * 32u >= n) { return; }
  var b = 0u;
  for (var k = 0u; k < 32u; k++) {
    let s = wi * 32u + k;
    if (s < n) {
      if ((bitcast<u32>(vSrc[s * 16u + 15u]) & 4u) != 0u) { b = b | (1u << k); }
    }
  }
  covBits[wi] = b;
}
`;

// ---------------------------------------------------------------- the pixel filter (ze_draw.to_pixels), rows then columns
// hbuf[(r * w + i) * 17 + k], padded sample rows r = 0 .. H4 + 1 (sample row r - 1; rows 0 and H4 + 1 are zero): k < 15 the
// values, 15 xo, 16 "changed" (1 if any of the six samples changed); pbuf[p * 17 + k] the same per pixel after the columns.
export const HFILTER = /* wgsl */ `
@group(1) @binding(0) var<storage, read> vSrc: array<f32>;
@group(1) @binding(1) var<storage, read_write> hbuf: array<f32>;

@compute @workgroup_size(256)
fn hfilter(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= (u.H4 + 2u) * u.w) { return; }
  let r = id / u.w;
  let i = id % u.w;
  var acc: array<f32, 16>;
  for (var k = 0u; k < 16u; k++) { acc[k] = 0.0; }
  var ch = 0.0;
  if (r >= 1u && r <= u.H4) {
    let sr = r - 1u;
    for (var t = 0u; t < 6u; t++) {
      let col = i32(4u * i + t) - 1;
      if (col >= 0 && col < i32(u.W4)) {
        let s = sr * u.W4 + u32(col);
        let tw = tap(t);
        for (var k = 0u; k < 15u; k++) { acc[k] = acc[k] + tw * vSrc[s * 16u + k]; }
        let fl = bitcast<u32>(vSrc[s * 16u + 15u]);
        acc[15] = acc[15] + tw * f32(fl & 1u);
        if ((fl & 2u) != 0u) { ch = 1.0; }
      }
    }
  }
  let o = id * 17u;
  for (var k = 0u; k < 16u; k++) { hbuf[o + k] = acc[k]; }
  hbuf[o + 16u] = ch;
}
`;

export const VFILTER = /* wgsl */ `
@group(1) @binding(0) var<storage, read> hbuf: array<f32>;
@group(1) @binding(1) var<storage, read_write> pbuf: array<f32>;

@compute @workgroup_size(64)
fn vfilter(@builtin(global_invocation_id) gid: vec3u) {
  let p = gid.x;
  if (p >= u.w * u.h) { return; }
  let j = p / u.w;
  let i = p % u.w;
  var acc: array<f32, 16>;
  for (var k = 0u; k < 16u; k++) { acc[k] = 0.0; }
  var ch = 0.0;
  for (var t = 0u; t < 6u; t++) {
    let o = ((4u * j + t) * u.w + i) * 17u;
    let tw = tap(t);
    for (var k = 0u; k < 16u; k++) { acc[k] = acc[k] + tw * hbuf[o + k]; }
    ch = max(ch, hbuf[o + 16u]);
  }
  for (var k = 0u; k < 16u; k++) { pbuf[p * 17u + k] = acc[k]; }
  pbuf[p * 17u + 16u] = ch;
}
`;

// ---------------------------------------------------------------- the residual of the rest drawing (pose set): base - F(rest)
export const RESID = /* wgsl */ `
@group(1) @binding(0) var<storage, read> pbuf: array<f32>;
@group(1) @binding(1) var<storage, read> base: array<f32>;
@group(1) @binding(2) var<storage, read_write> resBuf: array<f32>;

@compute @workgroup_size(64)
fn resid(@builtin(global_invocation_id) gid: vec3u) {
  let p = gid.x;
  if (p >= u.w * u.h) { return; }
  for (var k = 0u; k < 15u; k++) { resBuf[p * 15u + k] = base[p * 15u + k] - pbuf[p * 17u + k]; }
}
`;

// ---------------------------------------------------------------- the restore of the last frame's pixels, the weight and the combine
// dest: the caller's five groups over its region (the box at dX, dY in it; dW its width in px), 15 floats a pixel, row-major.
// mask[p] = 1 where the last frame wrote; counts[0] pixels written, counts[1] pixels restored (this frame).
export const COMBINE = /* wgsl */ `
@group(1) @binding(0) var<storage, read> pb: array<f32>;
@group(1) @binding(1) var<storage, read> res: array<f32>;
@group(1) @binding(2) var<storage, read> base: array<f32>;
@group(1) @binding(3) var<storage, read_write> dest: array<f32>;
@group(1) @binding(4) var<storage, read_write> mask: array<u32>;
@group(1) @binding(5) var<storage, read_write> counts: array<atomic<u32>>;

fn destIndex(p: u32) -> u32 {
  return ((u.dY + p / u.w) * u.dW + (u.dX + p % u.w)) * 15u;
}

@compute @workgroup_size(64)
fn restore(@builtin(global_invocation_id) gid: vec3u) {
  let p = gid.x;
  if (p >= u.w * u.h) { return; }
  if (mask[p] == 0u) { return; }
  let o = destIndex(p);
  for (var k = 0u; k < 15u; k++) { dest[o + k] = base[p * 15u + k]; }
  mask[p] = 0u;
  atomicAdd(&counts[1], 1u);
}

@compute @workgroup_size(64)
fn combine(@builtin(global_invocation_id) gid: vec3u) {
  let p = gid.x;
  if (p >= u.w * u.h) { return; }
  let j = i32(p / u.w);
  let i = i32(p % u.w);
  let R = i32(u.wBoxR);
  var sum = 0.0;
  for (var dy = -R; dy <= R; dy++) {
    let y = j + dy;
    if (y < 0 || y >= i32(u.h)) { continue; }
    for (var dx = -R; dx <= R; dx++) {
      let x = i + dx;
      if (x < 0 || x >= i32(u.w)) { continue; }
      sum = sum + pb[(u32(y) * u.w + u32(x)) * 17u + 15u];
    }
  }
  let wt = clamp(u.wGain * (sum * u.wBoxInv), 0.0, 1.0);
  let ch = pb[p * 17u + 16u];
  if (!(ch > 0.0 || wt > 0.0)) { return; }
  let o = destIndex(p);
  for (var k = 0u; k < 15u; k++) {
    let b = base[p * 15u + k];
    let dd = (1.0 - wt) * res[p * 15u + k] + pb[p * 17u + k] - b;
    dest[o + k] = b + dd;
  }
  mask[p] = 1u;
  atomicAdd(&counts[0], 1u);
}
`;
