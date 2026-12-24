// VY (2026-12-23): the graphics programs of her stocking. net.mjs calls them; every length is in the net's own millimetres.
//   STEP    the fabric: a net of rows along her leg and points round it, many small steps one after the other, each on three nets at once
//   LIGHT   the light of the moment: the table of what a ball of the knit shows the camera at each place, and the still picture's part
//   SHAPE   the drawn surface: the net at twice its points, how far it is stretched and lifted, how much of its light a fold takes
//   DRAW    that surface in the table's colours; LAY, what it changes in the still picture; OVER, that change laid over the picture shown

export const WGSL_STEP = /* wgsl */ `
struct U {
  n: vec4u,                 // rows, points round
  a: vec4f,                 // a small step (s), what is left of a speed after it, stiffness of a thread pressed together, seconds in which cloth nobody holds comes to slip on the leg
  w: vec4f,                 // along the leg: where the easy stretch ends, how fast it stiffens then; round the leg: the same two
  s: vec4f,                 // two layers: closest, the grid's cell, nearer than this at rest = neighbours, moved less than this = not asked
  lo: vec4f, dim: vec4f,    // the legs' field: corner and 1 / voxel, voxels
  o1: vec4f, o2: vec4f,     // the two places the fingers took, at rest; friction of a resting point, of a sliding one
  v: vec4f,                 // how much of its own step a point goes, how much of the coarser nets'; nearer the leg than this it lies on it (mm); the least stiffness in any direction, of all
  x: vec4f,                 // how much longer a thread may be at the end of a step than at its start (mm); how hard two layers push each other apart (N/m)
}
struct K {                  // one small step
  c1: vec4f, q1: vec4f,     // the first finger: place and the spring of one held point (N/m); turn
  c2: vec4f, q2: vec4f,     // the second: place and the pull one held point can take (mN); turn
  m: vec4f,                 // what is left of the friction, the way home (share of a step), how far a hand may be ahead (mm), the way home of the hold before this one
  g: vec4f,                 // 0 nobody holds it, 1 held, 2 letting go; 1 = the first step of a hold; the way home at its fastest (share of a step)
  d: vec4f,                 // how far the hand has moved since the step before (mm); how many points it took (0 once it has let go)
  n: vec4u,                 // the step's number
}
struct S {                  // a point at rest
  x0: vec4f,                // place, how high it may rise under what covers it
  ea: vec4f, eb: vec4f,     // threads to the next row and the next point (length, stiffness), and across the two diagonals
  nb: vec4f,                // bending along, round; mass; 1 = on the stocking, 2 = held still
}
const NONE = 0xffffffffu; const HASH = 65535u; const LW = 10u; const LAST = 65536u;   // LAST: behind the grid, the number of the last step in which a finger held a point; then three times four: how far the held points are behind their fingers, added up, and how many
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<uniform> k: K;
@group(0) @binding(2) var<storage, read> st: array<S>;
@group(0) @binding(3) var<storage, read> grip: array<u32>;
@group(0) @binding(4) var<storage, read_write> pos: array<vec4f>;   // place; 0 free, 0.5 sliding on the leg, 1 at rest on it, 2 held, 3 out of the fingers (free until the hold ends, without friction)
@group(0) @binding(5) var<storage, read> ya: array<vec4f>;          // where each point goes with the speed it has left: read, written
@group(0) @binding(6) var<storage, read_write> yb: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> ghost: array<vec4f>; // what keeps the rest shape at rest; the field there
@group(0) @binding(8) var sdf: texture_3d<f32>;
@group(0) @binding(9) var smp: sampler;
@group(0) @binding(10) var<storage, read_write> cells: array<atomic<u32>>;
@group(0) @binding(11) var<storage, read_write> links: array<u32>;

fn cellOf(p: vec3f) -> vec3i { return vec3i(floor(p / u.s.y)); }
fn hash(c: vec3i) -> u32 { return (bitcast<u32>(c.x * 73856093) ^ bitcast<u32>(c.y * 19349663) ^ bitcast<u32>(c.z * 83492791)) & HASH; }
fn id(r: i32, c: i32) -> u32 { return u32(r) * u.n.y + u32((c + i32(u.n.y)) % i32(u.n.y)); }
// a knit's pull at a stretch e: easy up to ek, then ever stiffer; pressed together it gives way
fn pull(e: f32, ek: f32, h: f32) -> vec2f {
  if (e < 0.0) { return vec2f(u.a.z * e, u.a.z); }
  if (e < ek) { return vec2f(e, 1.0); }
  let q = e - ek; return vec2f(e + h * q * q, 1.0 + 2.0 * h * q);
}
struct F { f: vec3f, k: f32 }
fn bend(r: i32, c: i32, i: u32, p: vec3f) -> F {
  let ia = id(r - 1, c); let ib = id(r + 1, c); let ic = id(r, c - 1); let ie = id(r, c + 1);
  let a = pos[ia].xyz; let b = pos[ib].xyz; let a2 = pos[id(r - 2, c)].xyz; let b2 = pos[id(r + 2, c)].xyz;
  let d = pos[ic].xyz; let e = pos[ie].xyz; let d2 = pos[id(r, c - 2)].xyz; let e2 = pos[id(r, c + 2)].xyz;
  let w0 = st[i].nb.xy; let wa = st[ia].nb.x; let wb = st[ib].nb.x; let wd = st[ic].nb.y; let we = st[ie].nb.y;
  let f = -(wa * (a2 - 2.0 * a + p) - 2.0 * w0.x * (a - 2.0 * p + b) + wb * (p - 2.0 * b + b2))
          - (wd * (d2 - 2.0 * d + p) - 2.0 * w0.y * (d - 2.0 * p + e) + we * (p - 2.0 * e + e2));
  return F(f, 4.0 * (wa + wb + wd + we) + 8.0 * (w0.x + w0.y));
}
fn field(p: vec3f) -> vec4f { return textureSampleLevel(sdf, smp, ((p - u.lo.xyz) * u.lo.w + 0.5) / u.dim.xyz, 0.0); }
fn turned(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

// once: the pull of the net on itself in its rest shape, which is taken off from then on (all of it but what presses it on the leg)
@compute @workgroup_size(64) fn rest(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= u.n.x * u.n.y) { return; }
  let fl = u32(st[i].nb.w); let p = ya[i].xyz; let s = field(p); ghost[i] = vec4f(0.0, 0.0, 0.0, s.w);
  if ((fl & 1u) == 0u || (fl & 2u) != 0u) { return; }
  let r = i32(i / u.n.y); let c = i32(i % u.n.y); let n = normalize(s.xyz); ties(r, c, i, p, n); let b = bend(r, c, i, p); let out_ = dot(Fo, n);
  ghost[i] = vec4f(b.f + (Fo - n * out_) + n * max(out_, 0.0), s.w);
}
// which points are near each other now and were not at rest: a grid by hashed cells, then up to 9 for each point, the nearest first kept, written
// in the points' own order: the grid fills in whatever order the chip works, and the same pull shall be the same cloth every time
@compute @workgroup_size(64) fn clear(@builtin(global_invocation_id) gid: vec3u) { if (gid.x <= HASH) { atomicStore(&cells[gid.x], NONE); } }
@compute @workgroup_size(64) fn insert(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= u.n.x * u.n.y) { return; }
  links[i * LW] = NONE; if ((u32(st[i].nb.w) & 1u) == 0u) { return; }
  links[i * LW] = atomicExchange(&cells[hash(cellOf(ya[i].xyz))], i);
}
@compute @workgroup_size(64) fn find(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= u.n.x * u.n.y) { return; }
  var n = 0u; var who: array<u32, 9>; let p = ya[i].xyz; let p0 = st[i].x0.xyz; let fl = u32(st[i].nb.w);
  if (fl == 1u && distance(p, p0) > u.s.w) {
    let c = cellOf(p); var near: array<f32, 9>;
    for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
      let cc = c + vec3i(x, y, z); var j = atomicLoad(&cells[hash(cc)]); var g = 0u;
      while (j != NONE && g < 256u) { g++; let q = ya[j].xyz;
        if (j != i && all(cellOf(q) == cc)) { let d = distance(p, q);
          if (d < u.s.y && distance(p0, st[j].x0.xyz) > u.s.z) {
            if (n < 9u) { who[n] = j; near[n] = d; n++; }
            else { var w = 0u; for (var m = 1u; m < 9u; m++) { if (near[m] > near[w]) { w = m; } } if (d < near[w]) { near[w] = d; who[w] = j; } } } }
        j = links[j * LW]; }
    } } }
  }
  for (var m = 1u; m < n; m++) { let v = who[m]; var q = m; while (q > 0u && who[q - 1u] > v) { who[q] = who[q - 1u]; q--; } who[q] = v; }
  for (var m = 0u; m < n; m++) { links[i * LW + 1u + m] = who[m]; }
  if (n < 9u) { links[i * LW + 1u + n] = NONE; }
}
// ---- a small step in four parts, on three nets at once: this one, every fourth point of it, every fourth of those. A pull at one place moves the whole
// leg's cloth in the same step, so threads may be as stiff as thick tights are. Each net's step is held to the sum of its row's weights, and the three shares add
// up to 3 of the 3.76 that a cloth with this much speed left can take. Two things can exceed that sum: a thread that a snatch stiffens by more than the step looks
// ahead (u.x.x), and, on the coarser nets, a thread between cloth that may move in different ways (lifted, sliding, at rest). Worked out in full for six shapes, the shares came to 2.2 at most.
struct M { a: vec3f, b: vec3f }                       // a symmetric matrix: xx yy zz | xy xz yz
struct W {
  r: vec4f,                                           // the pull left over; 0 it stays where it is, 1 it goes, 2 it goes along the leg
  d: vec4f,                                           // its own step; what it is next where it lies on the leg: 0.5 sliding, 1 at rest
  a: vec4f, b: vec4f, c: vec4f, e: vec4f, f: vec4f,   // stiffness of the threads along (6), round (6), towards what does not come along (6); of the bending along and round (2)
}
@group(0) @binding(12) var<storage, read_write> work: array<W>;   // the net, then the two coarser ones
fn mm(n: vec3f, t: f32, g: f32) -> M { let q = t - g; return M(vec3f(g) + q * n * n, q * vec3f(n.x * n.y, n.x * n.z, n.y * n.z)); }
fn solve(m: M, r: vec3f) -> vec3f {
  let A = m.a.y * m.a.z - m.b.z * m.b.z; let B = m.b.y * m.b.z - m.b.x * m.a.z; let C = m.b.x * m.b.z - m.b.y * m.a.y;
  let D = m.a.x * m.a.z - m.b.y * m.b.y; let E = m.b.x * m.b.y - m.a.x * m.b.z; let G = m.a.x * m.a.y - m.b.x * m.b.x; let det = m.a.x * A + m.b.x * B + m.b.y * C;
  return vec3f(A * r.x + B * r.y + C * r.z, B * r.x + D * r.y + E * r.z, C * r.x + E * r.y + G * r.z) / max(det, 1e-20);
}
fn plus(m: M, e: f32) -> M { return M(m.a + vec3f(e), m.b); }
fn more(m: M, s: f32, q: M) -> M { return M(m.a + s * q.a, m.b + s * q.b); }
fn sum3(m: M) -> f32 { return m.a.x + m.a.y + m.a.z; }
var<private> Fo: vec3f; var<private> No: vec3f; var<private> Dn: M; var<private> Al: M; var<private> Ro: M; var<private> To: M; var<private> own: f32; var<private> rim: bool;
// how a point comes along with a coarser net: 0 freely (held ones too), 0.5 along the leg only, 1 not at all
fn way(j: u32) -> f32 { let w = pos[j].w; return select(select(w, 0.0, w >= 2.0), 1.0, (u32(st[j].nb.w) & 2u) != 0u); }
fn tie(p: vec3f, j: u32, L: f32, K: f32, kind: u32) {
  if (K <= 0.0) { return; }
  let o = way(j); if (o != own) { rim = true; }
  let d = pos[j].xyz - p; let l = max(length(d), 1e-4); let e = l / L - 1.0; let e1 = e + u.x.x / L; var t = vec2f(e, 1.0); var s = 1.0;
  if (kind == 0u) { t = pull(e, u.w.x, u.w.y); s = pull(max(e1, 0.0), u.w.x, u.w.y).y; } else if (kind == 1u) { t = pull(e, u.w.z, u.w.w); s = pull(max(e1, 0.0), u.w.z, u.w.w).y; } else if (e < 0.0) { t = vec2f(u.a.z * e, u.a.z); }
  let n = d / l; Fo += n * (K * t.x); let m = mm(n, K * s / L, max(K * t.x / l, 0.0)); Dn = more(Dn, 2.0, m);
  if (o == 1.0) { To = more(To, 1.0, m); return; }
  if (kind == 0u) { Al = more(Al, 0.5, m); } else if (kind == 1u) { Ro = more(Ro, 0.5, m); } else { Al = more(Al, 1.0, m); Ro = more(Ro, 1.0, m); }
  if (o != own) { let q = dot(No * No, m.a) + 2.0 * dot(No.xxy * No.yzz, m.b); To = more(To, q, mm(No, 1.0, 0.0)); }
}
// all eight threads of a point; n: the leg's way out there
fn ties(r: i32, c: i32, i: u32, p: vec3f, n: vec3f) {
  let Z = M(vec3f(0.0), vec3f(0.0)); Fo = vec3f(0.0); No = n; Dn = Z; Al = Z; Ro = Z; To = Z; own = way(i); rim = false; let a = st[i].ea; let b = st[i].eb;
  tie(p, id(r + 1, c), a.x, a.y, 0u); tie(p, id(r, c + 1), a.z, a.w, 1u); tie(p, id(r + 1, c + 1), b.x, b.y, 2u); tie(p, id(r + 1, c - 1), b.z, b.w, 2u);
  let j = id(r - 1, c); tie(p, j, st[j].ea.x, st[j].ea.y, 0u); let m = id(r - 1, c - 1); tie(p, m, st[m].eb.x, st[m].eb.y, 2u);
  let q = id(r - 1, c + 1); tie(p, q, st[q].eb.z, st[q].eb.w, 2u); let l = id(r, c - 1); tie(p, l, st[l].ea.z, st[l].ea.w, 1u);
}
struct H { held: bool, first: bool, xf: vec3f, xt: vec3f, hk: f32, home: f32, mu: vec2f, sum: vec3u }
fn hand(i: u32, w: f32) -> H {
  var o: H; let x0 = st[i].x0.xyz; o.sum = LAST + 1u + 4u * ((vec3u(0u, 1u, 2u) + k.n.x) % 3u); let finger = select(0u, grip[i], k.g.x > 0.0); o.first = k.g.y > 0.5; o.held = finger > 0u && (o.first || w < 2.5);
  if (o.held) { if (finger == 1u) { o.xf = k.c1.xyz + turned(k.q1, x0 - u.o1.xyz); } else { o.xf = k.c2.xyz + turned(k.q2, x0 - u.o2.xyz); }
    if (!o.first) { let n = f32(max(atomicLoad(&cells[o.sum.z + 3u]), 1u)); let d = vec3f(bitcast<vec3i>(vec3u(atomicLoad(&cells[o.sum.z]), atomicLoad(&cells[o.sum.z + 1u]), atomicLoad(&cells[o.sum.z + 2u])))) / (1024.0 * n) + k.d.xyz; o.xt = o.xf - d * max(0.0, 1.0 - k.c2.w / max(k.c1.w * max(length(d), 1e-3), 1e-6));
      o.hk = k.c1.w * clamp(k.d.w / n, 1.0, 2.0); } }
  let idle = select(f32(k.n.x - atomicLoad(&cells[LAST])), 0.0, k.g.y > 0.5); let free = idle > 1.5; let t = idle * u.a.x;
  o.home = max(k.m.y, k.m.w * smoothstep(30.0, 60.0, min(distance(x0, u.o1.xyz), distance(x0, u.o2.xyz)))); if (free) { o.home = max(o.home, k.g.z * smoothstep(0.04, 0.39, t)); }
  o.mu = vec2f(u.o1.w, u.o2.w) * min(k.m.x, select(1.0, exp(-t / u.a.w), free)); return o;
}
// FORCE: what pulls on each point, less what the leg and its friction take, and how stiff it is held
@compute @workgroup_size(64) fn force(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= u.n.x * u.n.y) { return; } let fl = u32(st[i].nb.w); let O = vec4f(0.0);
  if ((fl & 1u) == 0u || (fl & 2u) != 0u) { work[i] = W(O, O, O, O, O, O, O); return; }
  let r = i32(i / u.n.y); let c = i32(i % u.n.y); let y = pos[i].xyz; let h = hand(i, pos[i].w); let s = field(y); let n = normalize(s.xyz);
  ties(r, c, i, y, n);
  let be = bend(r, c, i, y); if (way(id(r, c + 2)) != own || way(id(r, c - 2)) != own || (r + 2 < i32(u.n.x) && way(id(r + 2, c)) != own) || (r > 1 && way(id(r - 2, c)) != own)) { rim = true; }
  // another layer nearer than the cloth is thick pushes it away; on the way home layers let each other through: a bit that has turned over on itself would stay so
  let apart = u.x.y * (1.0 - min(h.home / k.g.z, 1.0));
  if (apart > 0.0) { for (var g = 1u; g < LW; g++) { let o = links[i * LW + g]; if (o == NONE) { break; } let e = y - pos[o].xyz; let w = max(length(e), 1e-4); if (w < u.s.x) { Fo += e * (apart * (u.s.x - w) / w); let p = mm(e / w, apart, 0.0); Dn = more(Dn, 2.0, p); To = more(To, 2.0, p); } } }
  let gh = ghost[i]; var R = Fo + be.f - gh.xyz + h.hk * (h.xt - y); var may = 1.0; var next = 0.5;
  if (own > 0.0 && h.hk == 0.0) { let press = -dot(R, n); let rt = R + n * press; let lt = length(rt);   // it lies on the leg
    if (own == 1.0) { may = 0.0; next = select(0.5, 1.0, press > 0.0 && lt <= h.mu.x * press); R = vec3f(0.0); }
    else { may = 2.0; if (press > 0.0) { if (lt <= h.mu.y * press) { next = 1.0; R = vec3f(0.0); } else { R = rt * (1.0 - h.mu.y * press / lt); } } } }
  var on = R; if (own == 0.0 && s.w - gh.w < u.v.z) { on += n * max(-dot(R, n), 0.0); }   // held on the leg: what presses it there the leg takes, the coarser nets hear of the rest only
  let mh = st[i].nb.z / (u.a.x * u.a.x); let D = plus(Dn, u.v.w * sum3(Dn) + mh + be.k + h.hk);
  Al = plus(Al, u.v.w * sum3(Al)); Ro = plus(Ro, u.v.w * sum3(Ro)); To = plus(To, h.hk + mh + select(0.0, be.k, rim));
  work[i] = W(vec4f(on, may), vec4f(solve(D, R), next), vec4f(Al.a, Al.b.x), vec4f(Al.b.yz, Ro.a.xy), vec4f(Ro.a.z, Ro.b), vec4f(To.a, To.b.x), vec4f(To.b.yz, st[i].nb.xy));
}
// UP: the same pull seen by every fourth point, each standing for those round it, and the step it would take. A thread sees only the difference between
// its two ends, a 4th (16th) of the coarser net's step: share is that, times what its ends' coarser points add up to
fn gather(o: u32, src: u32, nr: i32, nc: i32, fr: i32, fc: i32, i: u32, share: f32, fold: f32) {
  let R = i32(i) / nc; let C = i32(i) % nc; var r = vec3f(0.0); var D = M(vec3f(0.0), vec3f(0.0)); var A = D; var B = D; var T = D; var be = 0.0; var fa = 0.0; var fb = 0.0;
  for (var x = -4; x <= 4; x++) { let a = 4 * R + x; if (a < 0 || a >= fr) { continue; } let wa = 1.0 - 0.25 * f32(abs(x));
    for (var z = -4; z <= 4; z++) { let wb = 1.0 - 0.25 * f32(abs(z)); let w = wa * wb; if (wa + wb == 0.0) { continue; } let q = src + u32(a * fc + (4 * C + z + fc) % fc);
      let mv = work[q].r; if (mv.w == 0.0) { continue; } let q1 = work[q].a; let q2 = work[q].b; let q3 = work[q].c; let q4 = work[q].e; let q5 = work[q].f;
      let qa = M(q1.xyz, vec3f(q1.w, q2.xy)); let qb = M(vec3f(q2.zw, q3.x), q3.yzw); let qt = M(q4.xyz, vec3f(q4.w, q5.xy));
      r += w * mv.xyz; A = more(A, w, qa); B = more(B, w, qb); T = more(T, w, qt); D = more(more(D, wb * share, qa), wa * share, qb);
      if (x == 0) { be += 0.5 * wb * q5.z; fa += wb * q5.z; } else if (abs(x) == 4) { be += 0.25 * wb * q5.z; }
      if (z == 0) { be += 0.5 * wa * q5.w; fb += wa * q5.w; } else if (abs(z) == 4) { be += 0.25 * wa * q5.w; } } }
  D = more(D, 1.0, T); let tr = sum3(D); var d = vec3f(0.0); if (tr > 0.0) { d = solve(plus(D, 1e-3 * tr + fold * be), r); }
  work[o + i] = W(vec4f(r, select(0.0, 1.0, tr > 0.0)), vec4f(d, 0.0), vec4f(A.a, A.b.x), vec4f(A.b.yz, B.a.xy), vec4f(B.a.z, B.b), vec4f(T.a, T.b.x), vec4f(T.b.yz, fa, fb));
}
@compute @workgroup_size(64) fn up1(@builtin(global_invocation_id) g: vec3u) { let nr = (u.n.x + 3u) / 4u; let nc = u.n.y / 4u; if (g.x < nr * nc) { gather(u.n.x * u.n.y, 0u, i32(nr), i32(nc), i32(u.n.x), i32(u.n.y), g.x, 1.0 / 8.0, 1.0); } }
@compute @workgroup_size(64) fn up2(@builtin(global_invocation_id) g: vec3u) { let r1 = (u.n.x + 3u) / 4u; let c1 = u.n.y / 4u; let nr = (r1 + 3u) / 4u; let nc = c1 / 4u; if (g.x < nr * nc) { let o = u.n.x * u.n.y; gather(o + r1 * c1, o, i32(nr), i32(nc), i32(r1), i32(c1), g.x, 1.0 / 128.0, 1.0 / 16.0); } }
fn down(o: u32, nr: i32, nc: i32, x: vec2f) -> vec3f { let a = i32(floor(x.x)); let b = i32(floor(x.y)); let f = x - vec2f(f32(a), f32(b)); let a1 = min(a + 1, nr - 1);
  return mix(mix(work[o + u32(a * nc + b % nc)].d.xyz, work[o + u32(a * nc + (b + 1) % nc)].d.xyz, f.y), mix(work[o + u32(a1 * nc + b % nc)].d.xyz, work[o + u32(a1 * nc + (b + 1) % nc)].d.xyz, f.y), f.x); }
// MOVE: a point goes its own step and those of the coarser nets, then the leg stops it
@compute @workgroup_size(64) fn step(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x; if (i >= u.n.x * u.n.y) { return; }
  let fl = u32(st[i].nb.w); let P0 = pos[i]; let x0 = st[i].x0; let h = hand(i, P0.w);
  if (i == 0u) { for (var m = 0u; m < 4u; m++) { atomicStore(&cells[h.sum.y + m], 0u); } }
  if ((fl & 1u) == 0u || (fl & 2u) != 0u) { yb[i] = vec4f(x0.xyz, 0.0); return; }
  if (h.held) { atomicMax(&cells[LAST], k.n.x); } let r = i / u.n.y; let c = i % u.n.y; let y = ya[i].xyz; let gh = ghost[i]; let go = work[i].r.w; let mine = work[i].d;
  let o1 = u.n.x * u.n.y; let r1 = (u.n.x + 3u) / 4u; let c1 = u.n.y / 4u; let o2 = o1 + r1 * c1; let at = vec2f(f32(r), f32(c)); var x = y; let still = go == 0.0;
  if (!still) { var d = down(o1, i32(r1), i32(c1), at / 4.0) + down(o2, i32((r1 + 3u) / 4u), i32(c1 / 4u), at / 16.0); if (go == 2.0) { let n = normalize(field(y).xyz); d -= n * dot(n, d); } x += u.v.x * mine.xyz + u.v.y * d; }
  let s = field(x); let d = s.w - gh.w; let n = normalize(s.xyz); var touch = 0.0;
  if (d < u.v.z) { touch = select(0.5, mine.w, go != 1.0); } if (d < 0.0) { x -= n * d; } else if (d > x0.w && h.hk == 0.0) { x -= n * (d - x0.w); }
  if (h.hk == 0.0) { x += (x0.xyz - x) * h.home; }
  let v = (x - P0.xyz) * select(u.a.y, 0.0, still);
  if (h.held && (h.first || distance(h.xt, x) <= k.m.z)) { touch = 2.0;
    let gap = vec3i(round((h.xf - x) * 1024.0)); for (var m = 0u; m < 3u; m++) { atomicAdd(&cells[h.sum.x + m], bitcast<u32>(gap[m])); } atomicAdd(&cells[h.sum.x + 3u], 1u); }
  else if (grip[i] > 0u && k.g.x > 0.0) { touch = 3.0; }
  pos[i] = vec4f(x, touch); yb[i] = vec4f(x + v, 0.0);
}`;

// ---------------------------------------------------------------- the light of the moment
export const WGSL_LIGHT = (kpat) => /* wgsl */ `
struct L { c: array<vec4f, 5>, box: vec4i }     // the five lights' weights; the picture's part
const KP = ${kpat}u;
@group(0) @binding(0) var<uniform> l: L;
@group(0) @binding(1) var<storage, read> coef: array<vec2u>;       // place, look, light, pattern: rgb as halves
@group(0) @binding(2) var<storage, read> pat: array<f32>;          // light, pattern, ring, spoke
@group(0) @binding(3) var tab: texture_storage_2d_array<rgba16float, write>;
// a table's leaf: 18 places round by 23 along, each 10 rings of facing by 21 spokes; five looks of five heights. Every light has patterns of its own; one that is out is passed over
@compute @workgroup_size(21, 10) fn table(@builtin(global_invocation_id) g: vec3u) {
  let place = ((g.z % 5u) * 23u + g.y / 10u) * 18u + g.x / 21u; let o = (place * 5u + g.z / 5u) * 5u * KP; let f = (g.y % 10u) * 21u + g.x % 21u;
  var s = vec3f(0.0);
  for (var q = 0u; q < 5u; q++) { let w = l.c[q].xyz; if (all(w == vec3f(0.0))) { continue; }
    var t = vec3f(0.0); for (var k = 0u; k < KP; k++) { let h = coef[o + q * KP + k]; t += vec3f(unpack2x16float(h.x), unpack2x16float(h.y).x) * pat[(q * KP + k) * 210u + f]; } s += w * t; }
  textureStore(tab, g.xy, g.z, vec4f(max(s, vec3f(0.0)), 1.0));
}`;

export const WGSL_STILL = /* wgsl */ `
struct L { c: array<vec4f, 5>, box: vec4i }
@group(0) @binding(0) var<uniform> l: L;
@group(0) @binding(1) var<storage, read> at: array<vec2u>;   // of each pixel: the nearest one beside the leg, the nearest good one on it
@group(0) @binding(2) var<storage, read> px: array<vec2f>;   // what is in front lets this much through; how far what is there may be (m); less than nothing: a pixel shared with it, its distance
@group(0) @binding(3) var f0: texture_2d<f32>;
@group(0) @binding(4) var f1: texture_2d<f32>;
@group(0) @binding(5) var f2: texture_2d<f32>;
@group(0) @binding(6) var f3: texture_2d<f32>;
@group(0) @binding(7) var f4: texture_2d<f32>;
@group(0) @binding(8) var still: texture_storage_2d<rgba32float, write>;
@group(0) @binding(9) var beside: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let w = u32(l.box.z); if (g.x >= w || g.y >= u32(l.box.w)) { return; } let i = g.y * w + g.x; let b = at[i].x;
  var s: array<vec3f, 2>; var q = array<vec2i, 2>(l.box.xy + vec2i(g.xy), l.box.xy + vec2i(i32(b % w), i32(b / w)));
  for (var m = 0; m < 2; m++) { s[m] = textureLoad(f0, q[m], 0).xyz * l.c[0].xyz + textureLoad(f1, q[m], 0).xyz * l.c[1].xyz + textureLoad(f2, q[m], 0).xyz * l.c[2].xyz + textureLoad(f3, q[m], 0).xyz * l.c[3].xyz + textureLoad(f4, q[m], 0).xyz * l.c[4].xyz; }
  textureStore(still, g.xy, vec4f(s[0], px[i].x)); textureStore(beside, g.xy, vec4f(s[1], px[i].y));
}`;

// ---------------------------------------------------------------- the drawn surface
const VIEW = /* wgsl */ `
struct U {
  eye: vec4f, f: vec4f, r: vec4f, u: vec4f,      // the camera, f.w: pixels to one of depth
  lo: vec4f, dim: vec4f,                         // the legs' field
  right: vec4f, up: vec4f,                       // the axes the balls were read by
  box: vec4f,                                    // the picture's part
  n: vec4u,                                      // the finer mesh (rows, points), the net (rows, points)
  q: vec4f,                                      // the side the fabric's outside is on, lifted cloth's shade, skin at the most, samples a pixel's side
  h0: vec4f, h1: vec4f,                          // the balls' five heights; h1.y: their first row
  ring: array<vec4f, 3>,
  m: vec4f,                                      // w: 0 the change is laid, 1 the rest is noted
  s: vec4f,                                      // how much of the net's move is drawn, how much of the still picture's own light is carried
}
struct V { p: vec4f, n: vec4f, c: vec4f, e: vec4f, g: vec4f }   // place, stretch | facing, lift | row, point; the leg's nearest | its place in the picture, that light's share, moved | what lifted cloth leaves of the light
`;
export const WGSL_SHAPE = VIEW + /* wgsl */ `
struct F { s: vec4f, m: vec4f, x: vec4f }        // at rest: place, field | the surface's measure, the carried light's share | its place in the picture
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> x0: array<vec4f>;
@group(0) @binding(3) var<storage, read> rest: array<F>;
@group(0) @binding(4) var<storage, read_write> fine: array<V>;
@group(0) @binding(5) var sdf: texture_3d<f32>;
@group(0) @binding(6) var smp: sampler;
@group(0) @binding(7) var place: texture_3d<u32>;
struct Up { n: atomic<u32>, at: array<u32> }
@group(0) @binding(8) var<storage, read_write> cn: array<vec4f>;    // every second point: place, how far it is lifted (0 to 1) | facing times area, there or not
@group(0) @binding(9) var<storage, read_write> ao: array<f32>;      // the light lifted cloth takes there
@group(0) @binding(10) var<storage, read_write> lifted: Up;         // which of them are lifted
fn X(r: i32, c: i32) -> vec3f { let nr = i32(u.n.z); let nt = i32(u.n.w); return x0[clamp(r, 0, nr - 1) * nt + (c + 2 * nt) % nt].xyz; }
fn P(r: i32, c: i32) -> vec3f { let nr = i32(u.n.z); let nt = i32(u.n.w); let i = clamp(r, 0, nr - 1) * nt + (c + nt) % nt; return mix(x0[i].xyz, pos[i].xyz, u.s.x); }
fn field(x: vec3f) -> f32 { return textureSampleLevel(sdf, smp, ((x - u.lo.xyz) * u.lo.w + 0.5) / u.dim.xyz, 0.0).w; }
const W0 = array<vec4f, 2>(vec4f(0, 1, 0, 0), vec4f(-0.0625, 0.5625, 0.5625, -0.0625)); const W1 = array<vec4f, 2>(vec4f(-0.5, 0, 0.5, 0), vec4f(0, -1, 1, 0));
fn nearest(s: vec3f) -> vec2f {   // the place of the leg a point lies over now: row, point
  let v = clamp(vec3i(round((s - u.lo.xyz) * u.lo.w)), vec3i(0), vec3i(u.dim.xyz) - 1); let q = textureLoad(place, v, 0).xy; var R = f32(q.x); var C = f32(q.y);
  for (var k = 0; k < 4; k++) { let i = clamp(i32(round(R)), 1, i32(u.n.z) - 2); let j = i32(round(C)); let a = 0.5 * (X(i + 1, j) - X(i - 1, j)); let b = 0.5 * (X(i, j + 1) - X(i, j - 1)); let e = s - X(i, j);
    let A = dot(a, a); let B = dot(a, b); let D = dot(b, b); let p = dot(a, e); let o = dot(b, e); let t = max(A * D - B * B, 1e-6); R = f32(i) + clamp((D * p - B * o) / t, -0.7, 0.7); C = f32(j) + clamp((A * o - B * p) / t, -0.7, 0.7); }
  return vec2f(R, C);
}
@compute @workgroup_size(64) fn coarse(@builtin(global_invocation_id) g: vec3u) {
  let nc = u.n.w / 2u; let nr = (u.n.z + 1u) / 2u; let i = g.x; if (i >= nr * nc) { return; } let r = i32(i / nc) * 2; let c = i32(i % nc) * 2; let p = P(r, c); let on = select(0.0, 1.0, x0[u32(r) * u.n.w + u32(c)].w > 0.5);
  let n = cross(0.5 * (P(min(r + 1, i32(u.n.z) - 1), c) - P(max(r - 1, 0), c)), 0.5 * (P(r, c + 1) - P(r, c - 1))) * u.q.x * 4.0;
  var up = 0.0; if (u.s.x > 0.0 && on > 0.5) { let t = clamp((field(p) - rest[u32(2 * r) * u.n.y + u32(2 * c)].s.w - 0.5) / 2.5, 0.0, 1.0); up = t * t * (3.0 - 2.0 * t); }
  cn[2u * i] = vec4f(p, up); cn[2u * i + 1u] = vec4f(n * on, on); if (up > 0.0) { lifted.at[atomicAdd(&lifted.n, 1u)] = i; }
}
// how much of the light a point gets the lifted cloth takes: each of its points is a disc of the four it stands for. Light evenly from all sides; the leg itself was there when the
// balls were lit. Summed in whole numbers: the list comes in any order, the picture must not. What is left is exp(-sum): layers behind each other each take their share of the rest
@compute @workgroup_size(64) fn shade(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x; if (i >= (u.n.w / 2u) * ((u.n.z + 1u) / 2u)) { return; } var o = 0u; let s = cn[2u * i].xyz; let m = cn[2u * i + 1u]; let n = atomicLoad(&lifted.n);
  if (m.w > 0.5) { let f = normalize(m.xyz);
    for (var k = 0u; k < n; k++) { let j = lifted.at[k]; let q = cn[2u * j]; let d = q.xyz - s; let r2 = dot(d, d); let ci = dot(d, f);
      if (r2 > 9.0 && ci > 0.0) { let e = cn[2u * j + 1u].xyz; o += u32(q.w * abs(dot(d, e)) * ci / (r2 * (3.14159 * r2 + length(e))) * 1048576.0 + 0.5); } } }
  ao[i] = f32(o) / 1048576.0;
}
fn soft(f: f32) -> vec4f { let g = 1.0 - f; return vec4f(g * g * g, 3.0 * f * f * f - 6.0 * f * f + 4.0, 3.0 * g * g * g - 6.0 * g * g + 4.0, f * f * f) / 6.0; }
@compute @workgroup_size(64) fn mesh(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x; if (i >= u.n.x * u.n.y) { return; } let a = i32(i / u.n.y); let b = i32(i % u.n.y); let r = a / 2; let c = b / 2; let ha = a & 1; let hb = b & 1; let S = rest[i];
  var w0 = W0; var w1 = W1; let wa = w0[ha]; let wb = w0[hb]; let da = w1[ha]; let db = w1[hb]; var s = vec3f(0); var dr = vec3f(0); var dc = vec3f(0);
  for (var x = 0; x < 4; x++) { var q = vec3f(0); var t = vec3f(0); for (var y = 0; y < 4; y++) { let p = P(r + x - 1, c + y - 1 + i32(u.n.w)); q += wb[y] * p; t += db[y] * p; } s += wa[x] * q; dr += da[x] * q; dc += wa[x] * t; }
  let n = normalize(cross(dr, dc) * u.q.x + vec3f(0, 0, 1e-12)); let A1 = dot(dr, dr); let B1 = dot(dr, dc); let C1 = dot(dc, dc); let D = max(S.m.x * S.m.z - S.m.y * S.m.y, 1e-9);
  let t = (S.m.z * A1 - 2.0 * S.m.y * B1 + S.m.x * C1) / D; let dt = (A1 * C1 - B1 * B1) / D; let st = sqrt(max(t / 2.0 + sqrt(max(t * t / 4.0 - dt, 0.0)), 0.0));
  let mv = distance(s, S.s.xyz); let lift = field(s) - S.s.w; let R = f32(a) * 0.5; let C = f32(b) * 0.5; var pl = vec2f(R, C);
  if (mv > 0.3) { pl = nearest(s); pl.y = C + (pl.y - C - f32(u.n.w) * round((pl.y - C) / f32(u.n.w))); }
  let nc = i32(u.n.w / 2u); let nr = i32((u.n.z + 1u) / 2u); let y = clamp(R * 0.5, 0.0, f32(nr) - 1.001); let z = C * 0.5; let yi = i32(y); let zi = i32(floor(z)); let by = soft(y - f32(yi)); let bz = soft(z - f32(zi)); var o = 0.0;
  for (var k = 0; k < 16; k++) { o += ao[clamp(yi + (k & 3) - 1, 0, nr - 1) * nc + (zi + (k >> 2) - 1 + nc) % nc] * by[k & 3] * bz[k >> 2]; }
  let tm = clamp((mv - 0.05) / 0.5, 0.0, 1.0);
  fine[i] = V(vec4f(s, st), vec4f(n, lift), vec4f(R, C, pl), vec4f(S.x.xy, S.m.w, tm * tm * (3.0 - 2.0 * tm)), vec4f(exp(-u.q.y * o), 0, 0, 0));
}`;

export const WGSL_DRAW = VIEW + /* wgsl */ `
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> fine: array<V>;
@group(0) @binding(2) var tab: texture_2d_array<f32>;
@group(0) @binding(3) var alb: texture_2d<f32>;
@group(0) @binding(4) var beside: texture_2d<f32>;
@group(0) @binding(5) var carried: texture_2d<f32>;
@group(0) @binding(6) var smp: sampler;
@group(0) @binding(7) var rep: sampler;
struct O { @builtin(position) x: vec4f, @location(0) @interpolate(perspective, centroid) p: vec4f, @location(1) @interpolate(perspective, centroid) n: vec4f, @location(2) @interpolate(perspective, centroid) c: vec4f, @location(3) @interpolate(perspective, centroid) e: vec4f, @location(4) @interpolate(perspective, centroid) g: f32 }   // read where the pixel is covered: at its middle, beside a triangle seen edge-on, they run off to anything
@vertex fn vs(@builtin(vertex_index) i: u32) -> O {
  let v = fine[i]; let d = v.p.xyz - u.eye.xyz; let z = dot(d, u.f.xyz); let q = vec2f(1024.0 + u.f.w * dot(d, u.r.xyz) / z, 576.0 - u.f.w * dot(d, u.u.xyz) / z) - u.box.xy; let k = vec2f(q.x / u.box.z * 2.0 - 1.0, 1.0 - q.y / u.box.w * 2.0);
  let w = z * 1e-3; return O(vec4f(k * w, (w - 2.0) / 3.0 * w, w), v.p, v.n, v.c, v.e, v.g.x);
}
struct C2 { @location(0) a: vec4f, @location(1) b: vec4f }
fn grey(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn sm(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
@fragment fn fs(i: O) -> C2 {
  let px = vec2i(i.x.xy / u.q.w); let d = i.p.xyz - u.eye.xyz; let z = dot(d, u.f.xyz) * 1e-3; let far = textureLoad(beside, px, 0).w; if (far > 0.0 && z > far + 0.0015) { discard; }
  // where it faces, as the balls were read: a ring by how squarely, a spoke by which way
  let V_ = -normalize(d); var N = normalize(i.n.xyz); if (dot(N, V_) < 0.0) { N = -N; }
  let e1 = normalize(u.right.xyz - V_ * dot(V_, u.right.xyz)); let e2 = cross(V_, e1); let nv = clamp(dot(N, V_), u.ring[0].x, u.ring[2].y); var az = atan2(dot(N, e2), dot(N, e1)) * 3.1830989; az = select(az, az + 20.0, az < 0.0); az = min(az, 20.0);
  var rg = 0.0; for (var k = 0u; k < 9u; k++) { let a = u.ring[k / 4u][k % 4u]; let b = u.ring[(k + 1u) / 4u][(k + 1u) % 4u]; if (nv >= a) { rg = f32(k) + clamp((nv - a) / (b - a), 0.0, 1.0); } }
  let hh = max(i.n.w, 0.0) + 1.0; let H = array<f32, 5>(u.h0.x, u.h0.y, u.h0.z, u.h0.w, u.h1.x); var h = 0.0; for (var k = 0; k < 4; k++) { if (hh >= H[k]) { h = f32(k) + clamp((hh - H[k]) / (H[k + 1] - H[k]), 0.0, 1.0); } } h = clamp(h, 0.0, 3.999);
  let r = clamp((i.c.z - u.h1.y) / 8.0, 0.0, 21.999); var c = i.c.w / 8.0; c = c - 18.0 * floor(c / 18.0); let h0 = floor(h); let r0 = floor(r); let c0 = floor(c); var T: array<vec3f, 5>;
  for (var k = 0; k < 8; k++) { let a = f32(k & 1); let b = f32((k >> 1) & 1); let e = f32(k >> 2); let w = select(1.0 - h + h0, h - h0, a > 0.5) * select(1.0 - r + r0, r - r0, b > 0.5) * select(1.0 - c + c0, c - c0, e > 0.5); if (w <= 0.0) { continue; }
    let cc = (c0 + e) % 18.0; let uv = vec2f((cc * 21.0 + 0.5 + az) / 378.0, ((r0 + b) * 10.0 + 0.5 + rg) / 230.0); let l = i32(h0 + a); for (var q = 0; q < 5; q++) { T[q] += w * textureSampleLevel(tab, smp, uv, q * 5 + l, 0.0).xyz; } }
  // the knit at rest and stretched, each by its own colour there, and the skin that shines through where it is stretched and lies close
  let al = textureSampleLevel(alb, rep, vec2f((i.c.y + 0.5) / f32(u.n.w), (i.c.x + 0.5) / f32(u.n.z)), 0.0).xyz / vec3f(0.038, 0.026, 0.030); let ks = sm(1.05, 1.50, i.p.w); let kp = u.q.z * sm(1.15, 1.55, i.p.w) * (1.0 - sm(0.0, 10.0, max(i.n.w, 0.0)));
  let k0 = T[1] + (T[0] - T[1]) * al; let k1 = T[3] + (T[2] - T[3]) * al; let lit = mix(mix(k0, k1, ks), T[4], kp) * i.g;
  // the light of its own goes along with the cloth, and is less where the cloth now lies in less light: taken off whole it left black where it had been bright at rest
  let ow = textureSampleLevel(carried, smp, i.e.xy / u.box.zw, 0.0); let col = lit + ow.xyz * i.e.z * u.s.y * min(1.0, grey(lit) / max(ow.w, 1e-5));
  return C2(vec4f(max(col, vec3f(0)), 1.0), vec4f(i.e.w, select(0.0, i.e.w, z < abs(far) - 0.0005), 0, 0));
}`;

export const WGSL_LAY = VIEW + /* wgsl */ `
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var ca: texture_2d<f32>;                    // the drawing: colour times cover, cover
@group(0) @binding(2) var cb: texture_2d<f32>;                    // how much of it has moved; how much of that has come before what stands in front of the leg there
@group(0) @binding(3) var still: texture_2d<f32>;
@group(0) @binding(4) var beside: texture_2d<f32>;
@group(0) @binding(5) var<storage, read_write> r0: array<vec4f>;  // the drawing at rest over what is beside the leg, its cover
@group(0) @binding(6) var<storage, read_write> xp: array<vec4f>;  // what the still picture changes by; 1 where it does
@group(0) @binding(7) var<storage, read> at: array<vec2u>;
@group(0) @binding(8) var own: texture_storage_2d<rgba16float, write>;
struct D { c: vec4f, t: vec2f }
fn grey(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn drawn(p: vec2i) -> D {
  let s = i32(u.q.w); var C = vec4f(0); var t = vec2f(0); for (var y = 0; y < s; y++) { for (var x = 0; x < s; x++) { C += textureLoad(ca, p * s + vec2i(x, y), 0); t += textureLoad(cb, p * s + vec2i(x, y), 0).xy; } }
  let k = 1.0 / f32(s * s); return D(C * k, t * k);
}
@compute @workgroup_size(8, 8) fn lay(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= u32(u.box.z) || g.y >= u32(u.box.w)) { return; } let p = vec2i(g.xy); let d = drawn(p); let i = g.y * u32(u.box.z) + g.x; let T = textureLoad(still, p, 0); let a = d.c.w; let o = (1.0 - a) * textureLoad(beside, p, 0).xyz + d.c.xyz;
  if (u.m.w > 0.5) { r0[i] = vec4f(o, a); return; }
  let R = r0[i]; let ar = R.w; var m = select(0.0, d.t.x / max(a, 1e-6), a > 0.0); if (a > ar) { m = max(m, clamp((a - ar) / max(1.0 - ar, 1e-3), 0.0, 1.0)); } let own = clamp((T.w - 0.9) / 0.09, 0.0, 1.0); m *= own;
  let F = T.xyz - T.w * mix(R.xyz, T.xyz, own);   // the part of the still picture that belongs to what stands in front there; cloth that has come before it covers that too. It may be less than nothing where what is beside the leg is not as bright as the pixel chosen for it: held at nothing it left one dark pixel at the boot's rim
  let x = ((o - R.xyz) + (R.xyz - T.xyz) * m) * T.w + d.t.y * ((1.0 - T.w) * d.c.xyz / max(a, 1e-6) - F);
  xp[i] = vec4f(x, select(0.0, 1.0, max(a, ar) > 0.0 && any(abs(x) > vec3f(1e-7))));
}
// the still picture has light of its own that the table does not know: what is left between the two at the nearest good pixel, held within a third
@compute @workgroup_size(8, 8) fn left(@builtin(global_invocation_id) g: vec3u) {
  let w = u32(u.box.z); if (g.x >= w || g.y >= u32(u.box.w)) { return; } let j = at[g.y * w + g.x].y; let p = vec2i(i32(j % w), i32(j / w)); let L = drawn(p).c.xyz; let k = 0.35 * max(L, vec3f(0.004));
  textureStore(own, g.xy, vec4f(clamp(textureLoad(still, p, 0).xyz - L, -k, k), grey(L)));
}`;

// ---------------------------------------------------------------- over the picture shown: the leg's own rule for a change of the still scene (pb_leg_gpu.mjs), under the live hair and the ribbons
export const WGSL_OVER = (COV_LO, view) => /* wgsl */ `
struct B { c: array<vec4f, 5>, vt: vec4f, reg: vec4i, box: vec4i, at: vec4i, fl: vec4u }   // weights; the view's range; the hair's region; the drawn part; where linH begins; ribbons, stored differences, kept groups
@group(0) @binding(0) var<uniform> b: B;
@group(0) @binding(1) var<storage, read> xp: array<vec4f>;
@group(0) @binding(2) var lut: texture_3d<f32>;
@group(0) @binding(3) var linT: texture_2d<f32>;
@group(0) @binding(4) var reg: texture_2d_array<f32>;
@group(0) @binding(5) var accU: texture_2d<f32>;
@group(0) @binding(6) var ribM: texture_2d_array<f32>;
@group(0) @binding(7) var linH: texture_2d<f32>;
@group(0) @binding(8) var kept: texture_2d_array<f32>;
@group(0) @binding(9) var f0: texture_2d<f32>;
@group(0) @binding(10) var f1: texture_2d<f32>;
@group(0) @binding(11) var f2: texture_2d<f32>;
@group(0) @binding(12) var f3: texture_2d<f32>;
@group(0) @binding(13) var f4: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0); }
${view}
fn ramp(c: f32) -> f32 { return clamp((c - ${COV_LO}) / ${COV_LO}, 0.0, 1.0); }
fn change(q: vec2i) -> vec4f { return xp[u32((q.y - b.box.y) * b.box.z + q.x - b.box.x)]; }
fn inHair(q: vec2i) -> bool { return q.x >= b.reg.x && q.y >= b.reg.y && q.x < b.reg.z && q.y < b.reg.w; }
@fragment fn live(@builtin(position) v: vec4f) -> @location(0) vec4f {
  let q = vec2i(v.xy); let x = change(q); if (x.w == 0.0) { discard; }
  let L = textureLoad(linT, q, 0); var k = 1.0;
  if (inHair(q)) {
    let r = q - b.reg.xy; let cov = L.w; let L0 = textureLoad(reg, r, 0, 0); var a = 0.0; var inR = false; var wrx = 1.0;
    if (b.fl.x == 1u) { let wv = textureLoad(ribM, r, 1, 0); inR = wv.y > 0.5; wrx = wv.x; a = textureLoad(ribM, r, 0, 0).w; }
    var w = 0.0;
    if (b.fl.y == 1u && L0.y > ${COV_LO}) {
      let un = textureLoad(accU, q, 0).x; let wu = select(un / L0.x, 1.0, un == L0.x); let wc = select(ramp(cov) / ramp(L0.y), 1.0, cov == L0.y);
      w = clamp(min(wu, wc), 0.0, 1.0); if (inR) { w = min(w, wrx); }
    } else if (b.fl.y == 1u && inR) { w = wrx; }
    k = (1.0 - cov) * (1.0 - a) + w * (1.0 - (1.0 - L0.y) * (1.0 - a));
  }
  return vec4f(code8(view_transform(L.xyz + k * x.xyz, b.vt)), 1.0);
}
@fragment fn held(@builtin(position) v: vec4f) -> @location(0) vec4f {
  let q = vec2i(v.xy); let x = change(q); if (x.w == 0.0) { discard; }
  var L: vec3f;
  if (b.fl.z == 0u) { L = textureLoad(linH, q - b.at.xy, 0).xyz; }
  else if (inHair(q)) { let r = q - b.reg.xy; L = textureLoad(kept, r, 0, 0).xyz * b.c[0].xyz + textureLoad(kept, r, 1, 0).xyz * b.c[1].xyz + textureLoad(kept, r, 2, 0).xyz * b.c[2].xyz + textureLoad(kept, r, 3, 0).xyz * b.c[3].xyz + textureLoad(kept, r, 4, 0).xyz * b.c[4].xyz; }
  else { L = textureLoad(f0, q, 0).xyz * b.c[0].xyz + textureLoad(f1, q, 0).xyz * b.c[1].xyz + textureLoad(f2, q, 0).xyz * b.c[2].xyz + textureLoad(f3, q, 0).xyz * b.c[3].xyz + textureLoad(f4, q, 0).xyz * b.c[4].xyz; }
  return vec4f(code8(view_transform(L + x.xyz, b.vt)), 1.0);
}`;
