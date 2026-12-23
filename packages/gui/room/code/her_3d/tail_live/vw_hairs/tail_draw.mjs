// VW (2026-12-23): her moving hair drawn tile by tile instead of triangle by triangle (tail=hairs). The same hairs in the same order with the same cover and colours as ea_strands
// (strands_ordered.mjs), so the same picture; but every tile of 8 x 8 pixels begins with its nearest hair and stops when nothing more can be seen through it. The triangles laid every hair
// down from the farthest on, seven to fifteen times what can be seen, into two targets of 16 bytes a pixel.
//   vw_far     the farthest and the nearest place of the scene in every tile: hair behind the farthest is left out
//   vw_rank    the place of every run of four pieces (a piece: from one point of a hair to the next) in the drawing order, to be found by its hair
//   vw_count   how many pieces lie in every tile, by layers of the drawing order
//   vw_lists   a place for every tile's pieces (more than the list has room for: every tile gives up its farthest); the tiles that have any, or had in the last picture (those are emptied)
//   vw_fill    the pieces put into their places, each with the pixels it touches
//   vw_tiles   every tile by itself: of its next nearest pieces those that touch a pixel through which something can still be seen, put in order, laid down 64 at a time
// The threads of a group read what lies side by side in memory: on an integrated card every other way costs several times as much. Only pictures with the thinned order (makeBundles) come
// here; the rest picture's own passes keep the triangles.
export const TILE = { layers: 64, cap: 192, part: 64, take: 128, eps: 1 / 1024, room: 5.5e6 };

const FAR = (nx) => /* wgsl */ `
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var<storage, read_write> span: array<vec2f>;
var<workgroup> less: atomic<u32>; var<workgroup> most: atomic<u32>;
@compute @workgroup_size(8, 8) fn main(@builtin(workgroup_id) w: vec3u, @builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32) {
  let d = bitcast<u32>(textureLoad(depth, vec2i(g.xy), 0));
  atomicMax(&less, ~d); atomicMax(&most, d);
  workgroupBarrier();
  if (li == 0u) { span[w.y * ${nx}u + w.x] = vec2f(bitcast<f32>(~atomicLoad(&less)), bitcast<f32>(atomicLoad(&most))); }
}`;

const RANK = /* wgsl */ `
@group(0) @binding(0) var<storage, read> off: array<u32>;
@group(0) @binding(1) var<storage, read> order: array<u32>;
@group(0) @binding(2) var<storage, read> n: array<u32>;   // bundle_prefix's draw arguments: [1] how many runs
@group(0) @binding(3) var<storage, read_write> rank: array<u32>;    // hair * 16 + run: its place in the order + 1; 0: left out
@group(0) @binding(4) var<storage, read_write> point: array<u32>;   // a place in the order: the run's first point
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x; if (i >= n[1]) { return; }
  let code = order[i]; let f = code & 65535u; let k = (code >> 16u) & 63u;
  rank[f * 16u + (k >> 2u)] = i + 1u; point[i] = off[f] + k;
}`;

const BIN = (nx, ny, begin, emit, end) => /* wgsl */ `
struct E { w: u32, a: u32, b: u32, }   // a piece in a tile: its place in the order << 10, how near it comes << 4, some of the tile's scene may come before it << 3, a piece of the same hair before it << 2, level of thinning; the pixels it touches
@group(0) @binding(0) var<uniform> du: vec4f;   // width, height, near
@group(0) @binding(1) var<storage, read> proj: array<vec4f>;
@group(0) @binding(2) var<storage, read> off: array<u32>;
@group(0) @binding(3) var<storage, read> rank: array<u32>;
@group(0) @binding(4) var<storage, read> n: array<u32>;
@group(0) @binding(5) var<storage, read> span: array<vec2f>;
@group(0) @binding(6) var<storage, read_write> at: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> list: array<E>;
@group(0) @binding(8) var<uniform> fu: vec4u;   // layers, room in the list, 64, runs
@group(0) @binding(9) var<storage, read> order: array<u32>;
@group(0) @binding(10) var<storage, read_write> top: array<atomic<u32>, 8>;
var<workgroup> sum: atomic<u32>;
fn bin(g: vec3u) -> u32 {
  var m = 0u; ${begin}
  let o0 = off[f]; let k0 = o0 + r; let k1 = min(k0 + 4u, off[f + 1u] - 1u); let layer = i * fu.x / n[1];
  var a = proj[k0];
  for (var k = k0; k < k1; k++) {
    let b = proj[k + 1u]; let z = min(a.z, b.z); let word = ((i * 4u + k - k0) << 10u) | select(0u, 4u, k > o0) | level;
    if (z > du.z * 1.01 && all(abs(vec4f(a.xy, b.xy)) < vec4f(1e6))) {
      // the tiles whose pixel centres come within one pixel of the piece
      let t0 = vec2i(max(ceil((min(a.xy, b.xy) - 8.5) / 8.0), vec2f(0.0)));
      let t1 = vec2i(max(min(floor((max(a.xy, b.xy) + 0.5) / 8.0), vec2f(${nx - 1}.0, ${ny - 1}.0)), vec2f(-1.0)));
      let d = b.xy - a.xy; let reach = 4.5 * (abs(d.x) + abs(d.y)) + 0.01; let zn = du.z / z; let inv = select(1.0 / d.y, 1e6, abs(d.y) < 1e-6); let h = abs(1.001 * inv); let zb = du.z / max(a.z, b.z);
      for (var y = t0.y; y <= t1.y; y++) {
        for (var x = t0.x; x <= t1.x; x++) {
          let c = vec2f(vec2i(x, y)) * 8.0 + 4.0 - a.xy; let t = u32(y) * ${nx}u + u32(x);
          if (abs(d.x * c.y - d.y * c.x) <= reach && zn > span[t].x) { m++; ${emit} }
        }
      }
    }
    a = b;
  }
  return m;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32) { let m = bin(g); ${end} }`;
// counting goes from hair to hair (their points are read side by side), filling in the drawing order (a tile's pieces are written side by side)
const BY_HAIR = "if (g.x >= fu.w) { return m; } let c = rank[g.x]; if (c == 0u) { return m; } let i = c - 1u; let f = g.x >> 4u; let r = (g.x & 15u) * 4u; let level = 0u;";
const BY_ORDER = "let i = g.x; if (i >= n[1]) { return m; } let c = order[i]; let f = c & 65535u; let r = (c >> 16u) & 63u; let level = (c >> 22u) & 3u;";
const COUNT = "atomicAdd(&at[t * fu.x + layer], 1u);", SUM = "if (m > 0u) { atomicAdd(&sum, m); } workgroupBarrier(); if (li == 0u) { atomicAdd(&top[4], atomicLoad(&sum)); }";
const FILL = `
            let s = atomicAdd(&at[t * fu.x + layer], 1u);
            if (s < fu.y) {
              // the pixels within one of the piece, row by row; their centres lie at 0 to 7
              let o = a.xy - vec2f(vec2i(x, y)) * 8.0 - 0.5; let c0 = (vec4f(0.0, 1.0, 2.0, 3.0) - o.y) * inv; let c1 = c0 + 4.0 * inv;
              let a0 = max(c0 - h, vec4f(0.0)); let b0 = min(c0 + h, vec4f(1.0)); let a1 = max(c1 - h, vec4f(0.0)); let b1 = min(c1 + h, vec4f(1.0));
              let x0 = o.x + a0 * d.x; let y0 = o.x + b0 * d.x; let x1 = o.x + a1 * d.x; let y1 = o.x + b1 * d.x;
              let l0 = max(ceil(min(x0, y0) - 1.001), vec4f(0.0)); let h0 = min(floor(max(x0, y0) + 1.001), vec4f(7.0)); let l1 = max(ceil(min(x1, y1) - 1.001), vec4f(0.0)); let h1 = min(floor(max(x1, y1) + 1.001), vec4f(7.0));
              let m0 = select(vec4u(0u), (vec4u(2u) << vec4u(max(h0, vec4f(0.0)))) - (vec4u(1u) << vec4u(min(l0, vec4f(8.0)))), (a0 <= b0) & (l0 <= h0));
              let m1 = select(vec4u(0u), (vec4u(2u) << vec4u(max(h1, vec4f(0.0)))) - (vec4u(1u) << vec4u(min(l1, vec4f(8.0)))), (a1 <= b1) & (l1 <= h1));
              let sp = span[t]; let step = u32(clamp((zn - sp.x) / max(sp.y - sp.x, 1e-12) * 64.0 + 0.01, 0.0, 63.0));
              list[s] = E(word | select(0u, 8u, zb <= sp.y) | (step << 4u), m0.x | (m0.y << 8u) | (m0.z << 16u) | (m0.w << 24u), m1.x | (m1.y << 8u) | (m1.z << 16u) | (m1.w << 24u));
            }`;

const NONE = "0xc0000000u";   // where a layer has no place in the list
const LISTS = (nx) => /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> at: array<u32>;
@group(0) @binding(1) var<storage, read_write> had: array<u32>;
@group(0) @binding(2) var<storage, read_write> top: array<atomic<u32>, 8>;   // tiles, 1, 1, pieces with a place, pieces counted
@group(0) @binding(3) var<storage, read_write> tiles: array<vec2u>;
@group(0) @binding(4) var<uniform> fu: vec4u;
var<workgroup> n: array<u32, 64>; var<workgroup> sum: atomic<u32>; var<workgroup> kept: atomic<u32>; var<workgroup> all: vec3u; var<workgroup> put: vec2u;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) li: u32) {
  let t = w.y * ${nx}u + w.x; let b = t * 64u + li; let c = at[b]; n[li] = c;
  if (c > 0u) { atomicAdd(&sum, c); }
  workgroupBarrier();
  if (li == 0u) { all = vec3u(atomicLoad(&sum), had[t], atomicLoad(&top[4])); }
  let s = workgroupUniformLoad(&all);
  if (s.x == 0u && s.y == 0u) { return; }
  var q = 0u; for (var l = li; l < 64u; l++) { q += n[l]; }   // this layer and the nearer ones
  // no room for all the hair (never seen): every tile gives up its farthest layers, but never its nearest one nor its nearest 256 pieces
  let may = select(s.x, max(u32(0.9 * f32(s.x) * f32(fu.y) / f32(s.z)), min(s.x, 256u)), s.z > fu.y); let keep = q <= may || q == c;
  if (keep) { atomicMax(&kept, q); }
  workgroupBarrier();
  if (li == 0u) { had[t] = min(s.x, 1u); let k = atomicLoad(&kept); let s0 = atomicAdd(&top[3], k); tiles[atomicAdd(&top[0], 1u)] = vec2u(t, s0); put = vec2u(s0, s0 + k); }
  let p = workgroupUniformLoad(&put);
  at[b] = select(${NONE}, p.y - q, keep);
}`;

const TILES = (nx, format, tau) => /* wgsl */ `
struct LU { reg: vec4i, on: vec4f, }
struct E { w: u32, a: u32, b: u32, }
struct Go { lo: u32, hi: u32, low: u32, top: u32, }    // to be read: the list from lo to hi, of it the keys from low to top
struct Got { n: u32, more: u32, end: u32, }           // how many are taken; read on before laying down; nothing is left to read
@group(0) @binding(0) var<uniform> du: vec4f;
@group(0) @binding(1) var<storage, read> proj: array<vec4f>;
@group(0) @binding(2) var<storage, read> col: array<vec4f>;
@group(0) @binding(4) var<storage, read> point: array<u32>;
@group(0) @binding(5) var<storage, read> trav: array<f32>;
@group(0) @binding(6) var ribM: texture_2d_array<f32>;
@group(0) @binding(7) var ribZ: texture_2d<f32>;
@group(0) @binding(8) var<uniform> lu: LU;
@group(0) @binding(9) var<storage, read> ends: array<u32>;    // where every layer's pieces end, tile by tile
@group(0) @binding(10) var<storage, read> tiles: array<vec2u>;
@group(0) @binding(11) var<storage, read> list: array<E>;     // the pieces, as vw_fill put them down
@group(0) @binding(12) var<storage, read> nrun: array<u32>;
@group(0) @binding(13) var depth: texture_depth_2d;
@group(0) @binding(14) var outA: texture_storage_2d<rgba32float, write>;
@group(0) @binding(15) var outU: texture_storage_2d<${format}, write>;
@group(0) @binding(16) var<uniform> fu: vec4u;
@group(0) @binding(17) var<storage, read> span: array<vec2f>;
const CAP = ${TILE.cap}u; const ALL = 0xffffffffu; const TAU = ${tau};
var<workgroup> first: array<u32, 65>;   // where every layer begins in the list
var<workgroup> word: array<u32, ${TILE.cap + 4}>;   // the pieces taken, and the pixels they touch
var<workgroup> mask: array<vec2u, ${TILE.cap}>;
var<workgroup> near: array<u32, ${TILE.cap}>;   // which of them, nearest first
var<workgroup> P: array<vec4f, 128>;    // the 64 laid down now: both ends of each: x, y, width, how far it went
var<workgroup> Q: array<vec4f, 128>;    // their colours; .w: 1 / its way in x, in y
var<workgroup> Z: array<vec4f, 64>;     // its depth at its beginning, the depth's slope in x and y; half its length
var<workgroup> V: array<u32, 64>;       // its first point, some of the scene may come before it << 24, a piece of the same hair before it << 25, level of thinning << 26
var<workgroup> M: array<u32, 128>;      // the pixels it touches: rows 0 to 3, then rows 4 to 7
var<workgroup> S: array<u32, 64>;       // the scene's depth, one of 64 steps
var<workgroup> D: array<vec2u, 64>;     // for each step: the pixels where a piece that near may be seen
var<workgroup> free: array<atomic<u32>, 2>;   // the pixels through which something can still be seen
var<workgroup> many: atomic<u32>;
var<workgroup> told: u32;
var<workgroup> go: Go;
var<workgroup> got: Got;
// this pixel: its colour, how much of it is unmoved hair and how much lies behind the ribbons, what it lets through
var<private> C = vec3f(0.0); var<private> U = vec2f(0.0); var<private> T = 1.0;
// the hair being laid down: cover, colour, unmoved; its word, its depth here
var<private> cv = 0.0; var<private> rgb = vec3f(0.0); var<private> gw = 0.0; var<private> hair = 0u; var<private> hz = 0.0;
// the ribbons at this pixel: how much they cover, how near they are, their shade on hair that is not in front of them
var<private> aR = 0.0; var<private> zr = 0.0; var<private> sh = 1.0;

// the depth along a piece, as its quad had it: (at its first point, slope in x, slope in y); .w: half its length
fn plane(A: vec4f, B: vec4f) -> vec4f {
  let d = B.xy - A.xy; let n = length(d); let dir = select(vec2f(1.0, 0.0), d / max(n, 1e-12), n > 1e-6); let E = abs(dir.x) + abs(dir.y) + 0.02;
  let z = du.z / A.z; let g = (du.z / B.z - z) / (n + 2.0 * E);
  return vec4f(z + g * E, dir * g, 0.5 * n);
}
// the hair laid down so far goes behind what is there (strandWgsl, fs, and its blending, from the front)
fn lay() {
  if (cv <= 0.0) { return; }
  var a = min(cv, 1.0); let lv = hair >> 26u;
  if (lv >= 1u) { a = a * (2.0 - a); }
  if (lv >= 2u) { a = a * (2.0 - a); }
  if (lv >= 3u) { a = a * (2.0 - a); }
  var cm = sh; var bh = 0.0;
  if (zr > 0.0) { if (hz < zr) { cm = (1.0 - aR) * sh; bh = 1.0; } else { cm = 1.0; } }
  let k = T * a; C += k * cm / cv * rgb; U += k * vec2f(gw / cv, bh); T *= 1.0 - a; cv = 0.0; rgb = vec3f(0.0); gw = 0.0;
}

@compute @workgroup_size(8, 8) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_id) lid: vec3u, @builtin(local_invocation_index) li: u32) {
  let t = tiles[w.x]; let corner = vec2i(vec2u(t.x % ${nx}u, t.x / ${nx}u) * 8u); let q = corner + vec2i(lid.xy); let p = vec2f(q) + 0.5;
  let zs = textureLoad(depth, q, 0); let sp = span[t.x];
  S[li] = u32(clamp((zs - sp.x) / max(sp.y - sp.x, 1e-12) * 64.0, 0.0, 63.0));
  if (li < 2u) { atomicStore(&free[li], ALL); }
  let end = ends[t.x * 64u + li]; first[li + 1u] = select(end, t.y, end >= ${NONE}); if (li == 0u) { first[0] = t.y; }
  let r = q - lu.reg.xy;
  if (lu.on.x > 0.5 && all(r >= vec2i(0)) && all(r < lu.reg.zw)) {
    aR = clamp(textureLoad(ribM, r, 0, 0).w, 0.0, 1.0);
    if (aR > 0.0) { for (var k = 0u; k < 9u; k++) { zr = max(zr, textureLoad(ribZ, clamp(r + vec2i(vec2u(k % 3u, k / 3u)) - 1, vec2i(0), lu.reg.zw - 1), 0).x); } }
    let s = r + vec2i(lu.on.zw);
    if (lu.on.y > 0.0 && all(s >= vec2i(0)) && all(s < lu.reg.zw)) { let b = textureLoad(ribM, s, 2, 0).x; if (b > 0.0) { sh = clamp(1.0 - lu.on.y * b, 0.0, 1.0); } }
  }
  workgroupBarrier();
  { // the pixels whose scene is no nearer than step li
    var m = vec2u(0u);
    for (var i = 0u; i < fu.z; i += 8u) {
      let a = vec4u(S[i], S[i + 1u], S[i + 2u], S[i + 3u]) <= vec4u(li); let b = vec4u(S[i + 4u], S[i + 5u], S[i + 6u], S[i + 7u]) <= vec4u(li);
      let c = dot(select(vec4u(0u), vec4u(1u, 2u, 4u, 8u), a), vec4u(1u)) | dot(select(vec4u(0u), vec4u(16u, 32u, 64u, 128u), b), vec4u(1u));
      if (i < 32u) { m.x |= c << i; } else { m.y |= c << (i - 32u); }
    }
    D[li] = m;
  }
  var open = true; var next = ALL;   // next: the point at which the hair being laid down goes on
  let half = 64u * (li >> 5u); let bit = li & 31u;
  // what is still to be read, known to the first of the 64 only: the list from first[0] to hi, layers 0 to l - 1; of layer l - 1 only the keys under top
  let total = nrun[1]; let last = ends[t.x * 64u + 63u]; var l = 64u; var hi = select(last, t.y, last >= ${NONE}); var low = 0u; var top = ALL; var take = ${TILE.take}u; var n = 0u; var ll = 0u; var lo = 0u; var least = 0u;
  let any = hi != t.y;
  workgroupBarrier();
  loop {
    if (!any) { break; }
    // the next pieces that can be seen: whole layers, from the nearest on
    n = 0u;
    loop {
      if (li == 0u) {
        if (top == ALL) {
          loop { if (first[l - 1u] < hi) { break; } l--; }   // no empty layers in front
          lo = hi; ll = l;
          loop {
            if (ll == 0u) { break; }
            let s = first[ll - 1u];
            if (lo < hi && hi - s > take) { break; }
            ll--; lo = s;
            if (hi - lo >= take) { break; }
          }
        } else { ll = l - 1u; lo = first[ll]; }
        least = ((l - 1u) * total + 63u) / 64u * 4u;
        atomicStore(&many, n); go = Go(lo, hi, low, top);
      }
      let g = workgroupUniformLoad(&go);
      let f0 = atomicLoad(&free[0]); let f1 = atomicLoad(&free[1]);
      for (var j = g.lo + li; j < g.hi; j += 256u) {
        // four at once: the wait for the memory is the same
        let e0 = list[j]; let e1 = list[j + 64u]; let e2 = list[j + 128u]; let e3 = list[j + 192u];
        let d0 = D[(e0.w >> 4u) & 63u]; let d1 = D[(e1.w >> 4u) & 63u]; let d2 = D[(e2.w >> 4u) & 63u]; let d3 = D[(e3.w >> 4u) & 63u];
        let ma = vec4u(e0.a & d0.x, e1.a & d1.x, e2.a & d2.x, e3.a & d3.x) & vec4u(f0); let mb = vec4u(e0.b & d0.y, e1.b & d1.y, e2.b & d2.y, e3.b & d3.y) & vec4u(f1);
        let hit = ((ma | mb) != vec4u(0u)) & (vec4u(j, j + 64u, j + 128u, j + 192u) < vec4u(g.hi));
        for (var i = 0u; i < 4u; i++) {
          if (!hit[i]) { continue; }
          let v = select(select(e0.w, e1.w, i == 1u), select(e2.w, e3.w, i == 3u), i >= 2u);
          if (g.top != ALL) { let key = v >> 10u; if (key < g.low || key >= g.top) { continue; } }
          let s = atomicAdd(&many, 1u);
          if (s < CAP) { word[s] = v; mask[s] = vec2u(ma[i], mb[i]); }
        }
      }
      workgroupBarrier();
      if (li == 0u) {
        let m = atomicLoad(&many); var more = 1u;
        if (m > CAP) {   // too many: those from before first; or half as many; or, of one layer, the nearer half of its keys
          if (n > 0u) { more = 0u; } else if (top == ALL && ll + 1u < l) { take = (hi - lo) / 2u; } else {
            if (top == ALL) { top = (l * total + 63u) / 64u * 4u; low = least; }
            low = (low + top) / 2u;
          }
        } else {
          if (m - n < 32u) { take = min(take * 2u, 8192u); }
          n = m;
          if (top != ALL && low > least) { top = low; low = least; } else { hi = lo; l = ll; top = ALL; low = 0u; }
          if (n >= ${TILE.part}u || hi == first[0]) { more = 0u; }
        }
        got = Got(n, more, select(0u, 1u, hi == first[0]));
      }
      if (workgroupUniformLoad(&got).more == 0u) { break; }
    }
    let had = workgroupUniformLoad(&got); let n = had.n;
    // in order: every piece's place is the number of pieces nearer than it
    if (li < 4u) { word[n + li] = 0u; }
    workgroupBarrier();
    for (var j = li; j < n; j += 64u) {
      let k = word[j]; var a = 0u;
      for (var i = 0u; i < n; i += 4u) { a += select(0u, 1u, word[i] > k) + select(0u, 1u, word[i + 1u] > k) + select(0u, 1u, word[i + 2u] > k) + select(0u, 1u, word[i + 3u] > k); }
      near[a] = j;
    }
    workgroupBarrier();
    var done = false;
    for (var b = 0u; b < n; b += 64u) {
      if (b + li < n) {
        let i = near[b + li]; let v = word[i]; let k = point[v >> 12u] + ((v >> 10u) & 3u); let A = proj[k]; let B = proj[k + 1u]; let o = li * 2u; let e = B.xy - A.xy; let inv = select(1.0 / e, vec2f(1e12), abs(e) < vec2f(1e-12));
        P[o] = vec4f(A.xy, A.w, trav[k]); P[o + 1u] = vec4f(B.xy, B.w, trav[k + 1u]); Q[o] = vec4f(col[k].xyz, inv.x); Q[o + 1u] = vec4f(col[k + 1u].xyz, inv.y);
        Z[li] = plane(A, B); V[li] = k | (((v >> 3u) & 1u) << 24u) | (((v >> 2u) & 1u) << 25u) | ((v & 3u) << 26u); M[li] = mask[i].x; M[64u + li] = mask[i].y;
      } else { M[li] = 0u; M[64u + li] = 0u; }
      workgroupBarrier();
      if (open) {
        // which of the 64 touch this pixel
        var m0 = 0u; var m1 = 0u;
        for (var j = 0u; j < fu.z; j += 8u) {
          let o = half + j; let c = ((M[o] >> bit) & 1u) | (((M[o + 1u] >> bit) & 1u) << 1u) | (((M[o + 2u] >> bit) & 1u) << 2u) | (((M[o + 3u] >> bit) & 1u) << 3u)
            | (((M[o + 4u] >> bit) & 1u) << 4u) | (((M[o + 5u] >> bit) & 1u) << 5u) | (((M[o + 6u] >> bit) & 1u) << 6u) | (((M[o + 7u] >> bit) & 1u) << 7u);
          if (j < 32u) { m0 |= c << j; } else { m1 |= c << (j - 32u); }
        }
        loop {
          var j = 0u;
          if (m0 != 0u) { j = firstTrailingBit(m0); m0 &= m0 - 1u; } else if (m1 != 0u) { j = 32u + firstTrailingBit(m1); m1 &= m1 - 1u; } else { break; }
          let A = P[2u * j]; let B = P[2u * j + 1u]; let ca = Q[2u * j]; let cb = Q[2u * j + 1u]; let z = Z[j]; let v = V[j]; let u = A.xy - p; let e = B.xy - A.xy;
          let deep = (v & 0x01000000u) != 0u; var d = 0.0;
          if (deep || zr > 0.0) { d = z.x - u.x * z.y - u.y * z.z; if (deep && d <= zs) { continue; } }
          // the pieces of one hair come one after the other: its cover in the pixel is their sum; another hair: what was laid before goes in
          let k = v & 0x00ffffffu;
          if (k != next) {
            lay();
            if (T < ${TILE.eps}) { let g = 1.0 / (1.0 - T); C *= g; U *= g; T = 0.0; open = false; atomicAnd(&free[li >> 5u], ~(1u << bit)); break; }   // the little that is left: more of the same
            hair = v;
          }
          hz = d; next = select(ALL, k - 1u, (v & 0x02000000u) != 0u);
          // a tent one pixel wide over the piece: cut where it bends, two places in each part
          let inv = vec2f(ca.w, cb.w); let c = -u * inv; let h = abs(inv); let ta = max(max(c.x - h.x, c.y - h.y), 0.0); let tb = min(min(c.x + h.x, c.y + h.y), 1.0);
          if (tb <= ta) { continue; }
          let c1 = clamp(c.x, ta, tb); let c2 = clamp(c.y, ta, tb); let s1 = min(c1, c2); let s2 = max(c1, c2);
          let hh = vec3f(s1 - ta, s2 - s1, tb - s2); let mid = 0.5 * vec3f(ta + s1, s1 + s2, s2 + tb); let g = 0.28867513459481288 * hh; let xa = mid - g; let xb = mid + g; let wd = B.z - A.z;
          let fa = hh * (A.z + xa * wd) * max(vec3f(0.0), 1.0 - abs(u.x + xa * e.x)) * max(vec3f(0.0), 1.0 - abs(u.y + xa * e.y));
          let fb = hh * (A.z + xb * wd) * max(vec3f(0.0), 1.0 - abs(u.x + xb * e.x)) * max(vec3f(0.0), 1.0 - abs(u.y + xb * e.y));
          let f = z.w * dot(fa + fb, vec3f(1.0)); let fx = z.w * (dot(fa, xa) + dot(fb, xb));
          cv += f; rgb += f * ca.xyz + fx * (cb.xyz - ca.xyz);
          if (min(A.w, B.w) < TAU) { let tw = B.w - A.w; gw += z.w * (dot(fa, clamp(1.0 - (A.w + xa * tw) / TAU, vec3f(0.0), vec3f(1.0))) + dot(fb, clamp(1.0 - (A.w + xb * tw) / TAU, vec3f(0.0), vec3f(1.0)))); }
        }
      }
      workgroupBarrier();
      if (li == 0u) { told = atomicLoad(&free[0]) | atomicLoad(&free[1]); }
      if (workgroupUniformLoad(&told) == 0u) { done = true; break; }
    }
    if (done || had.end != 0u) { break; }
  }
  if (open) { lay(); }
  textureStore(outA, q, vec4f(C, T)); textureStore(outU, q, vec4f(U, 0.0, 0.0));
}`;

// du, lu: strandWgsl's own uniforms; args: makeBundles' draw arguments; tau: strandWgsl's TAU. Throws where a card refuses a shader: the caller keeps the triangles then
export async function createTileDraw(device, { W, H, tau, du, lu, proj, col, off, order, args, trav, ribM, ribZ, depth1, accA, accU }) {
  const nx = Math.ceil(W / 8), ny = Math.ceil(H / 8), nt = nx * ny, runs = (Math.floor(off.size / 4) - 1) * 16, S = GPUBufferUsage.STORAGE, bufs = [];
  const buf = (label, words, usage = 0) => { const b = device.createBuffer({ label: "vw-" + label, size: words * 4, usage: S | usage }); bufs.push(b); return b; };
  const B = { span: buf("span", nt * 2), rank: buf("rank", runs, GPUBufferUsage.COPY_DST), point: buf("point", runs), at: buf("layers", nt * TILE.layers, GPUBufferUsage.COPY_DST), had: buf("had", nt, GPUBufferUsage.COPY_DST),
    top: buf("top", 8, GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC), tiles: buf("tiles", nt * 2), list: buf("list", TILE.room * 3) };
  const fu = device.createBuffer({ label: "vw-fu", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), zero = device.createBuffer({ label: "vw-top0", size: 32, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(fu, 0, new Uint32Array([TILE.layers, TILE.room, 64, runs])); device.queue.writeBuffer(zero, 0, new Uint32Array([0, 1, 1, 0, 0, 0, 0, 0]));
  const b = (x) => ({ buffer: x }), v = (x, d) => x.createView(d);
  const make = async (label, code, res) => {
    const module = device.createShaderModule({ code, label }), ci = await module.getCompilationInfo();
    if (ci.messages.some((m) => m.type === "error")) throw new Error(label + ": " + ci.messages.map((m) => m.lineNum + ": " + m.message).join(" | "));
    const pipe = await device.createComputePipelineAsync({ label, layout: "auto", compute: { module, entryPoint: "main" } });
    device.pushErrorScope("validation"); const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: Object.entries(res).map(([k, r]) => ({ binding: Number(k), resource: r })) }), bad = await device.popErrorScope();
    if (bad) throw new Error(label + ": " + bad.message);
    return (enc, ...how) => { const cp = enc.beginComputePass({ label }); cp.setPipeline(pipe); cp.setBindGroup(0, bg); if (typeof how[0] === "number") cp.dispatchWorkgroups(...how); else cp.dispatchWorkgroupsIndirect(how[0], 0); cp.end(); };
  };
  const bin = { 0: b(du), 1: b(proj), 2: b(off), 4: b(args), 5: b(B.span), 6: b(B.at), 8: b(fu) };
  const [far, rank, count, lists, fill, tiles] = await Promise.all([
    make("vw_far", FAR(nx), { 0: v(depth1), 1: b(B.span) }),
    make("vw_rank", RANK, { 0: b(off), 1: b(order), 2: b(args), 3: b(B.rank), 4: b(B.point) }),
    make("vw_count", BIN(nx, ny, BY_HAIR, COUNT, SUM), { ...bin, 3: b(B.rank), 10: b(B.top) }),
    make("vw_lists", LISTS(nx), { 0: b(B.at), 1: b(B.had), 2: b(B.top), 3: b(B.tiles), 4: b(fu) }),
    make("vw_fill", BIN(nx, ny, BY_ORDER, FILL, ""), { ...bin, 7: b(B.list), 9: b(order) }),
    make("vw_tiles", TILES(nx, accU.format, tau.toFixed(8)), { 0: b(du), 1: b(proj), 2: b(col), 4: b(B.point), 5: b(trav), 6: v(ribM, { dimension: "2d-array" }), 7: v(ribZ), 8: b(lu), 9: b(B.at), 10: b(B.tiles), 11: b(B.list), 12: b(args), 13: v(depth1), 14: v(accA), 15: v(accU), 16: b(fu), 17: b(B.span) }),
  ]).catch((e) => { for (const x of bufs) x.destroy(); throw e; });
  let mine = false;   // do the two targets hold what this drawing left there?
  return {
    B, bytes: bufs.reduce((n, x) => n + x.size, 0),
    other() { mine = false; },
    encode(enc) {
      if (!mine) {
        enc.beginRenderPass({ label: "vw_empty", colorAttachments: [{ view: v(accA), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" }, { view: v(accU), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }] }).end();
        enc.clearBuffer(B.had); mine = true;
      }
      enc.clearBuffer(B.at); enc.clearBuffer(B.rank); enc.copyBufferToBuffer(zero, 0, B.top, 0, 32);
      const G = Math.ceil(runs / 64);
      far(enc, nx, ny); rank(enc, G); count(enc, G); lists(enc, nx, ny); fill(enc, G); tiles(enc, B.top);
    },
  };
}
