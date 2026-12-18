// Family "leg": exact lean forms of the leg swing bake's pixel indices and of three hair point arrays.
// PURE module: no import, no I/O, no clock, no randomness. Runs unchanged in Node 22, a page and a worker.
// Every recipe here is kind "exact": build() returns the original file byte for byte (sha256 equal).
// Part forms are described in NOTES.md (same folder) and by pack_leg.py, which writes them.

const DIR = "her_3d/tail_live/vf_pack/lean/leg/parts/";
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function fail(path, msg) {
  throw new Error("lean/leg " + path + ": " + msg);
}

// Byte-swap 32-bit words in place (only on a big-endian platform, so the bytes are little-endian as on disk).
function toLittle(u8, start, words) {
  if (LE) return;
  for (let i = 0, p = start; i < words; i++, p += 4) {
    const a = u8[p], b = u8[p + 1];
    u8[p] = u8[p + 3]; u8[p + 1] = u8[p + 2]; u8[p + 2] = b; u8[p + 3] = a;
  }
}

// ---- idx.u32 of the leg bake.
// Part leg_idx_runs.bin: u32 LE header [magic 0x4C454731, P, total, count[P], runs[P]], then per pose, per run,
// LEB128 varints (gap, len): start = previousRunEnd + 1 + gap (previousRunEnd = -1 at a pose's start), the run
// writes start, start+1, ..., start+len-1. Poses follow in file order (index.json tags sorted by offset).
async function buildIdx(get, path, bytes) {
  const src = await get(DIR + "leg_idx_runs.bin");
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  if (dv.getUint32(0, true) !== 0x4c454731) fail(path, "bad magic");
  const P = dv.getUint32(4, true), total = dv.getUint32(8, true);
  if (total * 4 !== bytes) fail(path, "total " + total + " does not give " + bytes + " bytes");
  const out = new Uint8Array(bytes);
  const w = new Uint32Array(out.buffer, 0, total);
  let p = 12 + 8 * P, o = 0;
  for (let k = 0; k < P; k++) {
    const n = dv.getUint32(12 + 4 * k, true), runs = dv.getUint32(12 + 4 * (P + k), true);
    const end = o + n;
    let cur = -1;
    for (let r = 0; r < runs; r++) {
      let b = src[p++], gap = b & 127, s = 128;
      while (b & 128) { b = src[p++]; gap += (b & 127) * s; s *= 128; }
      b = src[p++]; let len = b & 127; s = 128;
      while (b & 128) { b = src[p++]; len += (b & 127) * s; s *= 128; }
      let v = cur + 1 + gap;
      if (o + len > end) fail(path, "pose " + k + " overruns its count");
      for (let j = 0; j < len; j++) w[o++] = v++;
      cur = v - 1;
    }
    if (o !== end) fail(path, "pose " + k + " has " + (o - end + n) + " entries, expected " + n);
  }
  if (p !== src.length) fail(path, "part has " + (src.length - p) + " trailing bytes");
  toLittle(out, 0, total);
  return out;
}

// ---- d2v: a file of u32 words (f32 bit patterns) in rows of ncol columns, after an optional raw header.
// Part: u32 LE [magic 0x56324431, rows, ncol, headerBytes], the header bytes, then one zigzag LEB128 varint per word
// in file order: the second difference of the word's integer value along its column (rows before the first are 0).
// Rebuild per column: d1 += unzigzag(z); word += d1. All values stay below 2^35, exact in doubles.
async function buildD2v(get, part, path, bytes) {
  const src = await get(DIR + part);
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  if (dv.getUint32(0, true) !== 0x56324431) fail(path, "bad magic");
  const rows = dv.getUint32(4, true), ncol = dv.getUint32(8, true), hb = dv.getUint32(12, true);
  const words = rows * ncol;
  if (hb + 4 * words !== bytes) fail(path, "part gives " + (hb + 4 * words) + " bytes, expected " + bytes);
  if (hb % 4 !== 0) fail(path, "header length not a multiple of 4");
  const out = new Uint8Array(bytes);
  out.set(src.subarray(16, 16 + hb), 0);
  const w = new Uint32Array(out.buffer, hb, words);
  const d1 = new Float64Array(ncol), wv = new Float64Array(ncol);
  let p = 16 + hb, i = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < ncol; c++) {
      let b = src[p++], z = b & 127, s = 128;
      while (b & 128) { b = src[p++]; z += (b & 127) * s; s *= 128; }
      const d = (z % 2 === 0) ? z / 2 : -(z + 1) / 2;
      const a = d1[c] + d;
      d1[c] = a;
      const v = wv[c] + a;
      wv[c] = v;
      w[i++] = v;
    }
  }
  if (p !== src.length) fail(path, "part has " + (src.length - p) + " trailing bytes");
  toLittle(out, hb, words);
  return out;
}

export const RECIPES = {
  "her_3d/tail_live/xg_swing/bake/idx.u32": {
    kind: "exact",
    bytes: 33461164,
    sha256: "af207060f13574f4cc4df524f087cff2ead14efa63372887dcf74b1c9095ad91",
    builtSha256: "af207060f13574f4cc4df524f087cff2ead14efa63372887dcf74b1c9095ad91",
    parts: [DIR + "leg_idx_runs.bin"],
    uses: [],
    why: "each pose's ascending pixel indices stored as runs of consecutive indices (varint gap + length): 704,503 runs for 8,365,291 entries; rebuild is exact",
    build: (get) => buildIdx(get, "her_3d/tail_live/xg_swing/bake/idx.u32", 33461164),
  },
  "her_3d/tail_live/eb_motion/prep/skin_pt_rest.bin": {
    kind: "exact",
    bytes: 27860556,
    sha256: "50dc4acbeabd6cf0a5069f42578f1c46d3db6ff4525374cf3abc6286385aed50",
    builtSha256: "50dc4acbeabd6cf0a5069f42578f1c46d3db6ff4525374cf3abc6286385aed50",
    parts: [DIR + "skin_pt_rest.d2v"],
    uses: [],
    why: "f32 x 3 per point stored as zigzag varints of the second integer difference of each column's bit pattern (points run along fibres, so the steps are smooth); exact",
    build: (get) => buildD2v(get, "skin_pt_rest.d2v", "her_3d/tail_live/eb_motion/prep/skin_pt_rest.bin", 27860556),
  },
  "her_3d/tail_live/eb_motion/prep/skin_pt_tau.bin": {
    kind: "exact",
    bytes: 9286852,
    sha256: "2ae877b961830801809134de633a6a5c5900029106666667dee40fc7ddd82b7a",
    builtSha256: "2ae877b961830801809134de633a6a5c5900029106666667dee40fc7ddd82b7a",
    parts: [DIR + "skin_pt_tau.d2v"],
    uses: [],
    why: "f32 per point stored as zigzag varints of the second integer difference of its bit pattern along the point order; exact (negative taus included)",
    build: (get) => buildD2v(get, "skin_pt_tau.d2v", "her_3d/tail_live/eb_motion/prep/skin_pt_tau.bin", 9286852),
  },
  "her_3d/tail_live/db_tail/prep/rest_pos.npy": {
    kind: "exact",
    bytes: 27860684,
    sha256: "ecf776ce01843bd1817a1320a4f59c7931e75ed31a3bf3a401582c846758122d",
    builtSha256: "ecf776ce01843bd1817a1320a4f59c7931e75ed31a3bf3a401582c846758122d",
    parts: [DIR + "rest_pos.d2v"],
    uses: [],
    why: "the 128-byte npy header kept as is; the <f4 (N,3) body stored as zigzag varints of the second integer difference of each column's bit pattern; exact",
    build: (get) => buildD2v(get, "rest_pos.d2v", "her_3d/tail_live/db_tail/prep/rest_pos.npy", 27860684),
  },
};
