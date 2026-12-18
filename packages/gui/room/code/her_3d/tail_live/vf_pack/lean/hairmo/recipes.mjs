// recipes.mjs (family "hairmo": the hair motion data and the hair worker's files). PURE: no import, no I/O.
// Each recipe rebuilds the file the engine asks for, with its original length, from this family's lean parts
// (parts/, written by pack_hairmo.py) and, for two recipes, from other shipped files ("uses").
// build(get): get(engineRelativePath) -> Promise<Uint8Array>; the arrays get() returns are only read, never written.
// Part forms are in NOTES.md. All multi-byte numbers are little-endian.

const PARTS = "her_3d/tail_live/vf_pack/lean/hairmo/parts/";
const FIBRE_OFF = "her_3d/tail_live/db_tail/prep/fibre_off.npy";
const REST_POS = "her_3d/tail_live/db_tail/prep/rest_pos.npy";

function needLE() {
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error("hairmo recipes: a little-endian platform is required");
}
function u32At(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
function u16At(b, o) { return b[o] | (b[o + 1] << 8); }
// a typed-array view of b[o, o + n * size) when aligned, else a copy (b is never written)
function viewOf(Ctor, b, o, n) {
  const at = b.byteOffset + o;
  if (at % Ctor.BYTES_PER_ELEMENT === 0) return new Ctor(b.buffer, at, n);
  const c = new Uint8Array(n * Ctor.BYTES_PER_ELEMENT);
  c.set(b.subarray(o, o + c.length));
  return new Ctor(c.buffer, 0, n);
}
function fail(path, msg) { throw new Error("hairmo recipe " + path + ": " + msg); }

// sparse32: u32 nWords, u32 fillWord, u32 K, u32 idx[K], u32 word[K]
function buildSparse32(path, bytes, p) {
  needLE();
  const n = u32At(p, 0), fill = u32At(p, 4), K = u32At(p, 8);
  if (n * 4 !== bytes || p.length !== 12 + 8 * K) fail(path, "part size");
  const idx = viewOf(Uint32Array, p, 12, K), w = viewOf(Uint32Array, p, 12 + 4 * K, K);
  const out = new Uint8Array(bytes), o32 = new Uint32Array(out.buffer);
  o32.fill(fill);
  for (let k = 0; k < K; k++) { const i = idx[k]; if (i >= n) fail(path, "index"); o32[i] = w[k]; }
  return out;
}

// npy (version 1 or 2) -> { off: byte offset of the data, header: text }
function npyHead(path, b) {
  if (b[0] !== 0x93 || b[1] !== 0x4e || b[2] !== 0x55 || b[3] !== 0x4d || b[4] !== 0x50 || b[5] !== 0x59) fail(path, "not npy");
  const v = b[6];
  const hl = v === 1 ? u16At(b, 8) : u32At(b, 8);
  const off = v === 1 ? 10 + hl : 12 + hl;
  return { off, header: new TextDecoder().decode(b.subarray(v === 1 ? 10 : 12, off)) };
}
async function fibreOff(get, path) {
  const b = await get(FIBRE_OFF);
  const h = npyHead(path, b);
  if (!/'descr': '<i4'/.test(h.header) || !/'fortran_order': False/.test(h.header)) fail(path, "fibre_off.npy is not <i4, C order");
  const n = (b.length - h.off) / 4;
  if (!Number.isInteger(n) || n < 2) fail(path, "fibre_off size");
  return viewOf(Int32Array, b, h.off, n);
}

const META = {"her_3d/tail_live/tb_tie/prep/tlev.f32":{"bytes":46434260,"sha256":"7da1a2e1d65a2252046c8a8cfe27f5003813f97c622e8f86f8fbe2b08dc57cca","builtSha256":"7da1a2e1d65a2252046c8a8cfe27f5003813f97c622e8f86f8fbe2b08dc57cca"},"her_3d/tail_live/ha_mid/prep/guard_pl.f32":{"bytes":27860556,"sha256":"e8273da20de783b1e41d4fb635b427372fb3ec45e1af43804a16d11fd0ee9e07","builtSha256":"e8273da20de783b1e41d4fb635b427372fb3ec45e1af43804a16d11fd0ee9e07"},"her_3d/tail_live/eb_motion/prep/guard_pt.f32":{"bytes":9286852,"sha256":"192efc307524746869bdd19e9fa05c18a81686b7eec14752a6241e9a897669b3","builtSha256":"192efc307524746869bdd19e9fa05c18a81686b7eec14752a6241e9a897669b3"},"her_3d/tail_live/fb_hold/set/arc_mm.npy":{"bytes":9286980,"sha256":"083398e7dcd57817a4c690ab3eb67c30f4f13ca7b04e8166e4e1a7e236bc9e31","builtSha256":"083398e7dcd57817a4c690ab3eb67c30f4f13ca7b04e8166e4e1a7e236bc9e31"},"her_3d/tail_live/eb_motion/prep/skin_pt_fib.bin":{"bytes":9286852,"sha256":"7a95804fb131a5a5277962e285532a18128873cc65fd43aeb672f6dc4a1477a7","builtSha256":"7a95804fb131a5a5277962e285532a18128873cc65fd43aeb672f6dc4a1477a7"},"her_3d/tail_live/eb_motion/prep/skin_fib_i32.bin":{"bytes":2640000,"sha256":"10c276c943d2d3d1150e5c7c2f91a76d69ee566858ff8f1c9a0dce58841e334c","builtSha256":"10c276c943d2d3d1150e5c7c2f91a76d69ee566858ff8f1c9a0dce58841e334c"},"her_3d/tail_live/eb_motion/prep/blist_off.u32":{"bytes":12730564,"sha256":"49d07b38fe91feb96e394af7d0d694e35ec12b78ded8116b503aecf026136385","builtSha256":"49d07b38fe91feb96e394af7d0d694e35ec12b78ded8116b503aecf026136385"},"stage2/geom/tables/d198/k10/skin.bin":{"bytes":4470792,"sha256":"47539be3f502313cf9c502ef6b96f4394db5c15ee6dbf474f5d6f629093c4f14","builtSha256":"6ef023b497b19c8b2080cf7d78d969f0d6799fc47c46ef7844447ef685d526d4"},"stage2/geom/tables/d198/k5/skin.bin":{"bytes":5034984,"sha256":"92960d72291ce04d22aaa1314b25fa47ba28d4810fc4415ef5c52a79075cc1a8","builtSha256":"d7b4d7e333a7bad5e871857c9d349fc5cf57af1ae18f53c9a1501ad0bb405900"},"stage2/geom/static/dtrue_c5.f32":{"bytes":14814360,"sha256":"3d05f4bba5315fb0a4d6ec3d6dbb2f0d62b6c0b61b4d03e3cc8e236d3cbdfd34","builtSha256":"ce22972a136fd8b0397cbf53a934b803b058b4f46c104f4f8a444db3cc85af1d"},"stage2/geom/static/fol_bp.f32":{"bytes":93696,"sha256":"2bd02300a22cd35cc9cbb4271d927e8b4c87ee1b04d41c7f9ca7602158a34597","builtSha256":"0fb8ba87bc67ea60eb85ab3aa783f456a6093adf402ca1a5ba52354d3a1af2b0"},"stage2/geom/static/fol_nb.i32":{"bytes":755424,"sha256":"dea500a53890cd3f1b8098e6fa08be3dbaa3bf47fdb9bd8fa0bb3e09f96b37a3","builtSha256":"020aae73f1f3872619636faa69c29c189b0e89cc4c78e1c14bdc3e89e71a44fb"},"stage2/geom/static/fol_nt.f32":{"bytes":755424,"sha256":"fa4e42781e7c5a3e954eec967050a763ca4184d15cf4d7c9a613d7cd8203cfd7","builtSha256":"020aae73f1f3872619636faa69c29c189b0e89cc4c78e1c14bdc3e89e71a44fb"},"stage2/geom/static/fol_srow.i32":{"bytes":732,"sha256":"cdd086c2d24507defaffd6dd5105fad7e96cd154258ec6380f02767c9ef04c02","builtSha256":"37e58b86de0358dccb1639f19b89157fbff05b9828a9ccd1c28c79db69b89772"},"stage2/geom/static/fol_w.f32":{"bytes":93696,"sha256":"1f6be1a9b135568f8085a43b2ebc952c74f31d69bf5512cd0a4d030831bc59c5","builtSha256":"0fb8ba87bc67ea60eb85ab3aa783f456a6093adf402ca1a5ba52354d3a1af2b0"},"stage2/geom/static/sx_bind.f32":{"bytes":184832,"sha256":"1a9120bb23d25e5f4268fa0343a6127c35f5e29f1569c3d3ceecd7ef8af26aee","builtSha256":"b0a064a05bea7c3740466d0f1e78c5233e1041b71ab2dd3715969473224e87c8"},"stage2/geom/static/sx_dom4.i32":{"bytes":1444,"sha256":"e4c042e82223be4ced230a8c4b25b9dd2869570387b5fc5ca98c22a09d971e01","builtSha256":"90ebb694c6e15523caa8196f148f47d1c9c477a48c49d638354530e0c2b811ba"},"stage2/geom/static/sx_dom6.i32":{"bytes":1444,"sha256":"bd11807714a1334786725d0113d003fade0a4ba2c92113f7de3853904eed860b","builtSha256":"90ebb694c6e15523caa8196f148f47d1c9c477a48c49d638354530e0c2b811ba"},"stage2/geom/static/sx_ids.i32":{"bytes":1444,"sha256":"87103dfc3270d4a6d908fba9663c7a5263a96ea3f6ba4e7e400fa4a48f5cbf41","builtSha256":"90ebb694c6e15523caa8196f148f47d1c9c477a48c49d638354530e0c2b811ba"},"stage2/geom/static/sx_lock.i32":{"bytes":1444,"sha256":"9ae7995048af95836117fffbcec29a858c7b57d6154c753a48676e855954b51f","builtSha256":"90ebb694c6e15523caa8196f148f47d1c9c477a48c49d638354530e0c2b811ba"},"stage2/geom/static/sx_near4.i32":{"bytes":5776,"sha256":"f285fc493a5be4d24140e5bbc703ecb9710a78716570ebc18028efb682cf34e7","builtSha256":"f440d6087e5a50c4aef861dbe0f0dd7752e43e8d6fb7b0a6393f704d359bba12"},"stage2/geom/static/sx_near6.i32":{"bytes":8664,"sha256":"10d6e47fa87e55f6effdd9d1f3a907aaff17c40dc2d45605c4f28b3e1b03b2f2","builtSha256":"f4bd02594372d0dd1c870df95e7367a161dbbe5bcd0feb025ca856910013152c"},"stage2/geom/static/sx_rest.f32":{"bytes":554496,"sha256":"096b4a84e494cdf9a476152bb1d2001e7a7f27b352ca1a126b3558c411ea995f","builtSha256":"69aa97c0cf08e6ea45913b4d6e1209f5ca7ffb6ae3977746bfc7d37fce882846"},"stage2/geom/static/sx_tail.f32":{"bytes":184832,"sha256":"831172925ea7c0213beef084d85591c9169769d6027f3e6e23cc2bfd79c91459","builtSha256":"b0a064a05bea7c3740466d0f1e78c5233e1041b71ab2dd3715969473224e87c8"},"stage2/geom/static/sx_w4.f64":{"bytes":11552,"sha256":"2ed80ea1735f33022aaed71e0c2243c245b1d13ad3a8e51ca8095fe7810f378b","builtSha256":"e517f1e05f7607354559e1a27013b4467c304368a0bf1ae96b89b3d329e2177f"},"stage2/geom/static/sx_w6.f64":{"bytes":17328,"sha256":"8f7459cf7197c19a186f5356792943f2ef0cb0bdd6170f1606eba425981dffe6","builtSha256":"a08af69dc074a200f405a92cbfd2cfc6f4e56fb11ad198b95f61ba00b16d4a29"}};

function rec(path, kind, parts, uses, why, build) {
  const m = META[path];
  return { kind, bytes: m.bytes, sha256: m.sha256, builtSha256: m.builtSha256, parts, uses, why, build };
}
function sparseRecipe(path, part, why) {
  return rec(path, "exact", [PARTS + part], [], why, async (get) => buildSparse32(path, META[path].bytes, await get(PARTS + part)));
}
function zeroRecipe(path) {
  return rec(path, "unread-zero", [], [],
    "a stage2/geom/static array that loadStatic (sim_core_fb.mjs:51-60) loads but nothing reads (rows.mjs reads only ST.meta, ST.prox_c5, ST.lock_of, ST.lock_w): every byte is unread, so all zero",
    async () => new Uint8Array(META[path].bytes));
}
function rangesRecipe(path, part, why) {
  return rec(path, "unread-zero", [PARTS + part], [], why, async (get) => {
    const p = await get(PARTS + part), bytes = META[path].bytes;
    const n = u32At(p, 0);
    const out = new Uint8Array(bytes);
    let d = 4 + 8 * n;
    for (let r = 0; r < n; r++) {
      const o = u32At(p, 4 + 8 * r), l = u32At(p, 8 + 8 * r);
      if (o + l > bytes || d + l > p.length) fail(path, "range");
      out.set(p.subarray(d, d + l), o);
      d += l;
    }
    if (d !== p.length) fail(path, "part size");
    return out;
  });
}

const TL = "her_3d/tail_live/";
const S2S = "stage2/geom/static/";
export const RECIPES = {};
const add = (r, path) => { RECIPES[path] = r; };

add(sparseRecipe(TL + "tb_tie/prep/tlev.f32", "tlev.sp32",
  "f32 words: 3,197 of 11,608,565 differ from m = 0.002 (0x3b03126f); stored as the fill word plus the exceptions (index, word)"), TL + "tb_tie/prep/tlev.f32");
add(sparseRecipe(TL + "ha_mid/prep/guard_pl.f32", "guard_pl.sp32",
  "f32 words: every place but 170,756 is -1.0 (0xbf800000); stored as the fill word plus the exceptions (index, word)"), TL + "ha_mid/prep/guard_pl.f32");
add(sparseRecipe(TL + "eb_motion/prep/guard_pt.f32", "guard_pt.sp32",
  "f32 words: every point but 61,619 is -1.0 (0xbf800000); stored as the fill word plus the exceptions (index, word)"), TL + "eb_motion/prep/guard_pt.f32");

// blist_off.u32: u32 nEntries, u32 K, u32 brick[K] (increasing), u16 count[K], zero pad to 4; off[0] = 0, off[i+1] = off[i] + count(i)
{
  const path = TL + "eb_motion/prep/blist_off.u32", part = "blist_off.cnt";
  add(rec(path, "exact", [PARTS + part], [],
    "a prefix sum from 0 of per-brick counts; only 50,181 of 3,182,640 counts are non-zero (max 812), stored as (brick u32, count u16)",
    async (get) => {
      needLE();
      const p = await get(PARTS + part), bytes = META[path].bytes;
      const n = u32At(p, 0), K = u32At(p, 4);
      if (n * 4 !== bytes || p.length !== 8 + 4 * K + 2 * K + ((4 - ((8 + 6 * K) % 4)) % 4)) fail(path, "part size");
      const brick = viewOf(Uint32Array, p, 8, K), cnt = viewOf(Uint16Array, p, 8 + 4 * K, K);
      const out = new Uint8Array(bytes), o32 = new Uint32Array(out.buffer);
      let acc = 0, j = 0;
      o32[0] = 0;
      for (let i = 0; i < n - 1; i++) {
        if (j < K && brick[j] === i) { acc += cnt[j]; j++; }
        o32[i + 1] = acc;
      }
      if (j !== K) fail(path, "brick ids");
      return out;
    }), path);
}

// skin_fib_i32.bin: rows of 16 int32; part = u16 [rows x 13] (columns 13..15 are zero, columns 0..12 lie in 0..799)
{
  const path = TL + "eb_motion/prep/skin_fib_i32.bin", part = "skin_fib_i32.u16x13";
  add(rec(path, "exact", [PARTS + part], [],
    "41,250 rows of 16 int32: columns 13-15 are all zero and columns 0-12 lie in 0..799, so the 13 columns are stored as u16",
    async (get) => {
      needLE();
      const p = await get(PARTS + part), bytes = META[path].bytes;
      const rows = bytes / 64;
      if (!Number.isInteger(rows) || p.length !== rows * 26) fail(path, "part size");
      const u = viewOf(Uint16Array, p, 0, rows * 13);
      const out = new Uint8Array(bytes), o = new Int32Array(out.buffer);
      for (let r = 0, a = 0, b = 0; r < rows; r++, a += 16, b += 13) for (let c = 0; c < 13; c++) o[a + c] = u[b + c];
      return out;
    }), path);
}

// skin_pt_fib.bin: u32 per point = its fibre's index (point i in [fo[f], fo[f+1]) -> f), from fibre_off.npy
{
  const path = TL + "eb_motion/prep/skin_pt_fib.bin";
  add(rec(path, "exact", [], [FIBRE_OFF],
    "the fibre index of every point, made from fibre_off.npy (a shipped file): nothing stored",
    async (get) => {
      needLE();
      const fo = await fibreOff(get, path), bytes = META[path].bytes, F = fo.length - 1;
      if (fo[0] !== 0 || fo[F] * 4 !== bytes) fail(path, "fibre_off does not cover the points");
      const out = new Uint8Array(bytes), o = new Uint32Array(out.buffer);
      for (let f = 0; f < F; f++) { const e = fo[f + 1]; if (e < fo[f]) fail(path, "fibre_off order"); for (let i = fo[f]; i < e; i++) o[i] = f; }
      return out;
    }), path);
}

// arc_mm.npy: the stored npy header + f32 arc length (mm) along each fibre of rest_pos.npy, in the order numpy made it:
// one float64 running sum over ALL points (a fibre's first point adds 0), minus the sum at the fibre's first point, x 1000, to f32
{
  const path = TL + "fb_hold/set/arc_mm.npy", part = "arc_mm.hdr";
  add(rec(path, "exact", [PARTS + part], [REST_POS, FIBRE_OFF],
    "f32 of the float64 cumulative rest-polyline length (mm) from rest_pos.npy and fibre_off.npy (shipped files), summed in numpy's order; only the 128-byte npy header is stored",
    async (get) => {
      needLE();
      const hdr = await get(PARTS + part), bytes = META[path].bytes;
      const fo = await fibreOff(get, path), F = fo.length - 1;
      const rb = await get(REST_POS), rh = npyHead(path, rb);
      if (!/'descr': '<f4'/.test(rh.header) || !/'fortran_order': False/.test(rh.header)) fail(path, "rest_pos.npy is not <f4, C order");
      const N = (rb.length - rh.off) / 12;
      if (!Number.isInteger(N) || fo[0] !== 0 || fo[F] !== N || hdr.length + 4 * N !== bytes) fail(path, "sizes");
      const out = new Uint8Array(bytes);
      out.set(hdr, 0);
      if (hdr.length % 4 !== 0) fail(path, "header length");
      const a = new Float32Array(out.buffer, hdr.length, N);
      const CH = 65536;   // points per chunk (a misaligned rest_pos is copied a chunk at a time)
      let cum = 0, base = 0, px = 0, py = 0, pz = 0, f = 0, nextStart = fo[0];
      for (let c0 = 0; c0 < N; c0 += CH) {
        const n = Math.min(CH, N - c0);
        const r = viewOf(Float32Array, rb, rh.off + c0 * 12, n * 3);
        for (let k = 0; k < n; k++) {
          const i = c0 + k, x = r[3 * k], y = r[3 * k + 1], z = r[3 * k + 2];
          let start = false;
          while (f <= F && nextStart === i) { start = true; f++; nextStart = f <= F ? fo[f] : -1; }
          if (start) { base = cum; } else {
            const dx = x - px, dy = y - py, dz = z - pz;
            cum += Math.sqrt((dx * dx + dy * dy) + dz * dz);
          }
          a[i] = Math.fround((cum - base) * 1000);
          px = x; py = y; pz = z;
        }
      }
      return out;
    }), path);
}

add(rangesRecipe("stage2/geom/tables/d198/k10/skin.bin", "k10_skin.rng",
  "keeps the 24 arrays rows.mjs and sim_core_fb.mjs read (vSrc, vW, simRest, cand, candD, leanCV, leanSV, a1*, leanC, leanS, candOracle8/16, imgS*, imgD*, rowId); the 43 arrays only viewed by loadTables are zero"),
  "stage2/geom/tables/d198/k10/skin.bin");
add(rangesRecipe("stage2/geom/tables/d198/k5/skin.bin", "k5_skin.rng",
  "keeps the 5 arrays rows.mjs:95 reads (a1Start, a1Idx, a1W, leanC, leanS); the other 62 arrays only viewed by loadTables are zero"),
  "stage2/geom/tables/d198/k5/skin.bin");

for (const n of ["dtrue_c5.f32", "fol_bp.f32", "fol_nb.i32", "fol_nt.f32", "fol_srow.i32", "fol_w.f32", "sx_bind.f32", "sx_dom4.i32",
  "sx_dom6.i32", "sx_ids.i32", "sx_lock.i32", "sx_near4.i32", "sx_near6.i32", "sx_rest.f32", "sx_tail.f32", "sx_w4.f64", "sx_w6.f64"]) {
  add(zeroRecipe(S2S + n), S2S + n);
}
