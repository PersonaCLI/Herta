// Lean forms of the "planes" family: the room planes, the colour table, the sun visibility bake and the clock's
// shadow bake. Every recipe is EXACT: build() returns the original file byte for byte (sha256 equal).
// Pure module: no import, no I/O. Runs unchanged in Node 22, a page and a worker. Assumes a little-endian
// platform for typed arrays (every target of the scene is; checked at build time).
// Part formats: see NOTES.md (and pack_planes.py's docstring).

const D = "her_3d/tail_live/vf_pack/lean/planes/parts/";

function littleEndian() {
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error("planes recipes: big-endian platform");
}

// A copy of the part whose buffer starts at the part's first byte (4-aligned views), never touching the input.
function aligned(u8) {
  if (u8.byteOffset % 4 === 0) return u8;
  return u8.slice();
}

// The common prefix: u32 headLen, head bytes, zero pad to 4. Returns { head, at } (at = payload offset).
function prefix(p) {
  const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
  const headLen = dv.getUint32(0, true);
  const head = p.subarray(4, 4 + headLen);
  const at = (4 + headLen + 3) & ~3;
  return { head, at, dv };
}

// PAL payload at `at`: u32 n, u32 K, K u32 table, n u16 index. Writes n u32 into out32.
function decodePal(p, at, dv, out32) {
  const n = dv.getUint32(at, true), K = dv.getUint32(at + 4, true);
  if (n !== out32.length) throw new Error("planes PAL: count " + n + " != " + out32.length);
  const tab = new Uint32Array(p.buffer, p.byteOffset + at + 8, K);
  const io = p.byteOffset + at + 8 + 4 * K;
  const idx = io % 2 === 0 ? new Uint16Array(p.buffer, io, n) : new Uint16Array(p.slice(at + 8 + 4 * K, at + 8 + 4 * K + 2 * n).buffer);
  for (let i = 0; i < n; i++) {
    const k = idx[i];
    if (k >= K) throw new Error("planes PAL: index out of table");
    out32[i] = tab[k];
  }
  return at + 8 + 4 * K + 2 * n;
}

// CM payload at `at`: u32 n, u32 K, K u32 constants, K masks of ceil(n/8) bytes, pad to 4, u32 rest values.
function decodeCm(p, at, dv, out32) {
  const n = dv.getUint32(at, true), K = dv.getUint32(at + 4, true);
  if (n !== out32.length) throw new Error("planes CM: count " + n + " != " + out32.length);
  const consts = new Uint32Array(K);
  for (let k = 0; k < K; k++) consts[k] = dv.getUint32(at + 8 + 4 * k, true);
  const mb = (n + 7) >> 3, m0 = at + 8 + 4 * K;
  let ro = (m0 + K * mb + 3) & ~3;
  const restCount = (p.byteLength - ro) >> 2;
  const rest = new Uint32Array(p.buffer, p.byteOffset + ro, restCount);
  let r = 0;
  for (let i = 0; i < n; i++) {
    const byte = i >> 3, bit = 1 << (i & 7);
    let v = 0, hit = false;
    for (let k = 0; k < K; k++) {
      if (p[m0 + k * mb + byte] & bit) { v = consts[k]; hit = true; break; }
    }
    if (!hit) v = rest[r++];
    out32[i] = v;
  }
  if (r !== restCount) throw new Error("planes CM: " + (restCount - r) + " values left over");
  return p.byteLength;
}

// An .npy file: head copied, payload of u32 values decoded by `dec` straight into the output.
function npyBuild(part, bytes, dec) {
  return async (get) => {
    littleEndian();
    const p = aligned(await get(part));
    const { head, at, dv } = prefix(p);
    if (head.length % 4 !== 0) throw new Error("planes: head length not a multiple of 4");
    const out = new Uint8Array(bytes);
    out.set(head, 0);
    dec(p, at, dv, new Uint32Array(out.buffer, head.length, (bytes - head.length) >> 2));
    return out;
  };
}

const GROUPS = {
  ceiling: "7b2f8a6ca840a1c29d85babf9095dd595c99787c97583f42fb77e37bb612d37c",
  lamp: "50f1567a38ae2362254a397c7083deb78f382ee6fa21d0bb67459ca7bb9af52f",
  screen: "f84bd1e2233b549c50d327e85460d3d89fbab71cfe0cd043de7308be1d265ebc",
  sky: "10a7d34cc10a8399edd9f9d30f25936a1e92a51332ac9cd075c6106f7efae378",
  sun: "85cdef83e6bde30dc5ecf13163402536b75fcd65a13a16123d9bf3fe60180625",
};

export const RECIPES = {};

for (const [g, sha] of Object.entries(GROUPS)) {
  const part = D + "full_" + g + ".pal";
  RECIPES["her_3d/tail_live/fa_frame/groups_full/" + g + ".npy"] = {
    kind: "exact",
    bytes: 28311680,
    sha256: sha,
    builtSha256: sha,
    parts: [part],
    uses: [],
    why: "the plane holds only about 6,000 distinct float32 bit patterns, so each value is stored as a u16 index into a table of those patterns (exact)",
    build: npyBuild(part, 28311680, decodePal),
  };
}

RECIPES["her_3d/tail_live/da_frame/view/lut_N129.npy"] = {
  kind: "exact",
  bytes: 25760396,
  sha256: "697be58426e9966604978aec66c8402a28ecb4bc4cf6f0fa121c88665af0a46c",
  builtSha256: "697be58426e9966604978aec66c8402a28ecb4bc4cf6f0fa121c88665af0a46c",
  parts: [D + "lut_N129.cm"],
  uses: [],
  why: "1,628,805 entries are exactly the clamp value 1.0000174 and 321,359 exactly 0: two bit masks stand for them, the rest are stored as they are (exact)",
  build: npyBuild(D + "lut_N129.cm", 25760396, decodeCm),
};

RECIPES["her_3d/tail_live/ga_bake/bake/sun_vis.npy"] = {
  kind: "exact",
  bytes: 1659992,
  sha256: "04f69923f0654b352b1da0e5fed6924760e3e25e805e7b13ceafdae4d6b49af2",
  builtSha256: "04f69923f0654b352b1da0e5fed6924760e3e25e805e7b13ceafdae4d6b49af2",
  parts: [D + "sun_vis.cm"],
  uses: [],
  why: "346,833 of 414,966 values are exactly 0: a bit mask stands for them, the 68,133 others are stored in order (exact)",
  build: npyBuild(D + "sun_vis.cm", 1659992, decodeCm),
};

RECIPES["her_3d/tail_live/wd_shadow/bake/val.f32"] = {
  kind: "exact",
  bytes: 43741696,
  sha256: "b66e5cc06d6a9e8a928a3999dfb150f4aed6bb8322c1cb3cfc3a202451d16c78",
  builtSha256: "b66e5cc06d6a9e8a928a3999dfb150f4aed6bb8322c1cb3cfc3a202451d16c78",
  parts: [D + "clock_val_c0_14.raw", D + "clock_val_c15.cm"],
  uses: [],
  why: "column 15 of the 16 floats per entry is exactly 0 in 602,808 of 683,464 entries: it is stored as a bit mask plus its other values; columns 0..14 as they are (exact)",
  build: async (get) => {
    littleEndian();
    const a = aligned(await get(D + "clock_val_c0_14.raw"));
    const pa = prefix(a);
    const rows = pa.dv.getUint32(pa.at, true);
    if (pa.head.length !== 0 || rows * 64 !== 43741696) throw new Error("planes clock: rows " + rows);
    const src = new Uint32Array(a.buffer, a.byteOffset + pa.at + 4, rows * 15);
    const c = aligned(await get(D + "clock_val_c15.cm"));
    const pc = prefix(c);
    const col = new Uint32Array(rows);
    decodeCm(c, pc.at, pc.dv, col);
    const out = new Uint8Array(rows * 64);
    const o = new Uint32Array(out.buffer);
    for (let r = 0, s = 0, d = 0; r < rows; r++) {
      for (let k = 0; k < 15; k++) o[d + k] = src[s + k];
      o[d + 15] = col[r];
      s += 15; d += 16;
    }
    return out;
  },
};
