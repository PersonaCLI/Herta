// recipes.mjs: rebuilds the hair motion field files (her_3d/tail_live/eb_motion/prep/field_*) from their lean parts.
// PURE: no import, no I/O. get(engineRelativePath) -> Promise<Uint8Array>; arrays from get() are never modified.
// Part forms: see NOTES.md (written by pack_field.py). Assumes a little-endian platform, as the engine's own
// typed-array views of these files already do (eb_live.mjs:40).
//
// Grid constants: equal to her_3d/tail_live/eb_motion/prep/field.json ("nb"); field.json still ships. The nodes themselves are unpacked on the
// graphics card (vd_stage/field_codec.mjs), from the same parts.
const NB0 = 120, NB1 = 149, NB2 = 178;
const NB = NB0 * NB1 * NB2;            // 3,182,640 bricks
const NBYTES_BITS = NB >>> 3;          // 397,830 bytes per bit plane
const DIR = "her_3d/tail_live/vf_pack/lean/field/parts/";
const P_BITS = DIR + "brick_bits.bin";

// a part in "constant plus exceptions" form:
// [u32 count][u32 exceptions][u16 constant][u16 0][bits: ceil(count/8) bytes, LSB-first, 1 = exception; 0-padded to even]
// [u16 exception values, in order]
function sparse(part) {
  const c = part.slice();                                  // own, aligned copy (get()'s array may sit at any offset)
  const dv = new DataView(c.buffer, 0, 12);
  const count = dv.getUint32(0, true), nExc = dv.getUint32(4, true), konst = dv.getUint16(8, true);
  const bitsLen = (count + 7) >>> 3;
  const valsOff = 12 + bitsLen + (bitsLen & 1);
  if (c.length !== valsOff + 2 * nExc) throw new Error("field recipe: sparse part length " + c.length + " != " + (valsOff + 2 * nExc));
  return { count, nExc, konst, bits: new Uint8Array(c.buffer, 12, bitsLen), vals: new Uint16Array(c.buffer, valsOff, nExc) };
}

function planes(bb) {
  if (bb.length !== 2 * NBYTES_BITS) throw new Error("field recipe: brick_bits.bin length " + bb.length);
  return { st: bb.subarray(0, NBYTES_BITS), co: bb.subarray(NBYTES_BITS, 2 * NBYTES_BITS) };
}

async function buildTable(get) {
  const { st } = planes(await get(P_BITS));
  const out = new Uint8Array(NB * 4), t = new Int32Array(out.buffer);
  let s = 0;
  for (let b = 0; b < NB; b++) t[b] = (st[b >>> 3] >>> (b & 7)) & 1 ? s++ : -1;
  return out;
}

async function buildCore(get) {
  const { co } = planes(await get(P_BITS));
  const out = new Uint8Array(NB);
  for (let b = 0; b < NB; b++) out[b] = (co[b >>> 3] >>> (b & 7)) & 1;
  return out;
}

async function buildCoarse(get) {
  const { co } = planes(await get(P_BITS));
  const S = [0, 1, 2].map(() => null);
  for (let ch = 0; ch < 3; ch++) S[ch] = sparse(await get(DIR + "coarse_c" + ch + ".bin"));
  const b0 = S[0].bits, b1 = S[1].bits, b2 = S[2].bits, v0 = S[0].vals, v1 = S[1].vals, v2 = S[2].vals;
  const k0 = S[0].konst, k1 = S[1].konst, k2 = S[2].konst;
  const out = new Uint8Array(NB * 8), o = new Uint16Array(out.buffer);
  let r = 0, e0 = 0, e1 = 0, e2 = 0;
  for (let b = 0; b < NB; b++) {
    if ((co[b >>> 3] >>> (b & 7)) & 1) continue;          // core brick: fieldAt never reads fcoarse[b]; left 0
    const B = r >>> 3, m = 1 << (r & 7), q = b * 4;
    o[q] = b0[B] & m ? v0[e0++] : k0;
    o[q + 1] = b1[B] & m ? v1[e1++] : k1;
    o[q + 2] = b2[B] & m ? v2[e2++] : k2;                 // q + 3 (channel 3) is 0 in every row of the original
    r++;
  }
  if (r !== S[0].count || r !== S[1].count || r !== S[2].count || e0 !== S[0].nExc || e1 !== S[1].nExc || e2 !== S[2].nExc)
    throw new Error("field recipe: coarse parts do not match the core bits");
  return out;
}

const PB = "her_3d/tail_live/eb_motion/prep/";
export const RECIPES = {
  [PB + "field_table.i32"]: {
    kind: "exact",
    bytes: 12730560,
    sha256: "1ebccc56960039166a7ff89eb31ddd118e738d405de2f4400fc27b12cfa29158",
    builtSha256: "1ebccc56960039166a7ff89eb31ddd118e738d405de2f4400fc27b12cfa29158",
    parts: [P_BITS],
    uses: [],
    why: "the table is -1 on unstored bricks and a running count over stored bricks in brick order: rebuilt from the stored bit plane",
    build: buildTable,
  },
  [PB + "field_core.u8"]: {
    kind: "exact",
    bytes: 3182640,
    sha256: "7d28380ab75e9d9b02ec4af33b765f77d7f1a59480172f48d8eef045a147e240",
    builtSha256: "7d28380ab75e9d9b02ec4af33b765f77d7f1a59480172f48d8eef045a147e240",
    parts: [P_BITS],
    uses: [],
    why: "core holds only 0/1: rebuilt from the core bit plane",
    build: buildCore,
  },
  [PB + "field_coarse.u16"]: {
    kind: "unread-zero",
    bytes: 25461120,
    sha256: "b931e316c5d18cd777242c5fe26a3870b2054f11dd5652d9dd214119ea861c55",
    builtSha256: "69247dc77c1de5b731ecece15354aa1b5ba9ff3221409042722eb7018b1f5c65",
    parts: [P_BITS, DIR + "coarse_c0.bin", DIR + "coarse_c1.bin", DIR + "coarse_c2.bin"],
    uses: [],
    why: "channel 3 is 0 in every row (rebuilt as 0, exact); rows of core bricks are left 0: fieldAt reads fcoarse[b] only when b's core bit is 0",
    build: buildCoarse,
  },
};
