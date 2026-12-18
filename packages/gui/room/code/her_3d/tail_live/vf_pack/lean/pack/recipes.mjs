// Lean forms of the saved rest picture (vd_stage/pack/rtx): the five still_full_<g>.npy and kept.npy, rebuilt EXACTLY (sha256 equal)
// from the room planes (fa_frame/groups_full), the hair layers' A1 kit, the props boxes' ramp and plate (sa_room/layers/<box>) and
// small patch parts. Pure: no import, no I/O; get(engineRelativePath) -> Promise<Uint8Array> supplies every input.
// Part formats: see NOTES.md (all little endian). Made by pack_pack.py; proved by prove_pack.mjs.

const TL = "her_3d/tail_live";
const PARTS = TL + "/vf_pack/lean/pack/parts";
const PACK = TL + "/vd_stage/pack/rtx";
const META = PARTS + "/meta.bin";
const LAYOUT = TL + "/hair_layers/Layout.json";
const A1 = TL + "/hair_layers/A1.f32";
const GROUPS = ["sun", "sky", "lamp", "screen", "ceiling"];
const BOXES = ["static_194_317", "armillary", "static_808_853", "static_1225_613", "shelf", "static_1368_895", "static_1428_899", "desk+lamp"];
const W = 2048, H = 1152;
const CROP = [779, 389, 1243, 1144];   // vd_rest.mjs / ve_core.mjs CROP: the kept region
const KW = CROP[2] - CROP[0], KH = CROP[3] - CROP[1];
const HDR = 128;   // both .npy headers are 128 bytes (meta.bin carries them)
const STILL_BYTES = HDR + W * H * 16, KEPT_BYTES = HDR + 5 * KH * KW * 16;
const ONE = 0x3f800000;   // the bits of 1.0f

function fail(m) { throw new Error("lean pack: " + m); }

// a typed view of n elements at byte off of u8; copied when not aligned (never writes into u8)
function view(T, u8, off, n) {
  const need = off + n * T.BYTES_PER_ELEMENT;
  if (need > u8.byteLength) fail("short input (" + u8.byteLength + " < " + need + ")");
  const abs = u8.byteOffset + off;
  if (abs % T.BYTES_PER_ELEMENT === 0) return new T(u8.buffer, abs, n);
  return new T(u8.slice(off, need).buffer);
}

// the data offset of a .npy (version 1 or 2), checking the data length
function npyOff(u8, bytesExpected, what) {
  if (u8[0] !== 0x93 || u8[1] !== 0x4e || u8[2] !== 0x55) fail(what + " is not .npy");
  const dv = new DataView(u8.buffer, u8.byteOffset, 12);
  const off = u8[6] === 1 ? 10 + dv.getUint16(8, true) : 12 + dv.getUint32(8, true);
  if (u8.byteLength - off !== bytesExpected) fail(what + ": " + (u8.byteLength - off) + " data bytes, expected " + bytesExpected);
  return off;
}

// f16 bits -> f32 (exact), as a table of 65536
function f16Table() {
  const t = new Float32Array(65536), b = new Uint32Array(t.buffer);
  for (let h = 0; h < 65536; h++) {
    const s = h >>> 15, e = (h >>> 10) & 31, m = h & 1023;
    if (e === 0) t[h] = (s ? -1 : 1) * m * 5.9604644775390625e-8;   // 2^-24; signed zero kept
    else if (e === 31) b[h] = (s << 31) | 0x7f800000 | (m << 13);
    else b[h] = (s << 31) | ((e + 112) << 23) | (m << 13);
  }
  return t;
}

function parseMeta(u8) {
  if (u8.byteLength < 2 * HDR + 4) fail("meta.bin short");
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getInt32(2 * HDR, true);
  if (n !== BOXES.length || u8.byteLength !== 2 * HDR + 4 + 16 * n) fail("meta.bin box count");
  const rects = [];
  for (let k = 0; k < n; k++) { const o = 2 * HDR + 4 + 16 * k; rects.push([dv.getInt32(o, true), dv.getInt32(o + 4, true), dv.getInt32(o + 8, true), dv.getInt32(o + 12, true)]); }
  return { still: u8.subarray(0, HDR), kept: u8.subarray(HDR, 2 * HDR), rects };
}

async function buildStill(g, get) {
  if (GROUPS.indexOf(g) < 0) fail("group " + g);
  const meta = parseMeta(await get(META));
  const layout = JSON.parse(new TextDecoder().decode(await get(LAYOUT)));
  const [X, Y, w, h] = layout.boxXYWH;
  const pass = layout.passes.find((p) => p.name === "full." + g);
  if (!pass || pass.channels !== 3 || pass.bytes !== w * h * 12 || layout.room[0] !== W || layout.room[1] !== H) fail("Layout.json pass full." + g);
  const out = new Uint8Array(STILL_BYTES);
  out.set(meta.still, 0);
  const o32 = new Uint32Array(out.buffer, HDR, W * H * 4), of = new Float32Array(out.buffer, HDR, W * H * 4);
  // 1. the room plane: rgb, alpha 0
  {
    const gu = await get(TL + "/fa_frame/groups_full/" + g + ".npy");
    const s = view(Uint32Array, gu, npyOff(gu, W * H * 12, g + ".npy"), W * H * 3);
    for (let i = 0, j = 0, n = W * H * 4; i < n; i += 4, j += 3) { o32[i] = s[j]; o32[i + 1] = s[j + 1]; o32[i + 2] = s[j + 2]; }
  }
  // 2. the hair layers' A1 "full.<g>" over the hair box (hair_layers/apply.mjs)
  {
    const a = view(Uint32Array, await get(A1), pass.byteOffset, w * h * 3);
    for (let y = 0; y < h; y++) {
      let i = ((Y + y) * W + X) * 4, j = y * w * 3;
      for (let x = 0; x < w; x++, i += 4, j += 3) { o32[i] = a[j]; o32[i + 1] = a[j + 1]; o32[i + 2] = a[j + 2]; }
    }
  }
  // 3. the props boxes: Fn = Fo*(1-ramp) + P*ramp in f32, unfused (sd_props_gpu.mjs cs_resolve with C = P), alpha 1
  const F16 = f16Table();
  for (let k = 0; k < BOXES.length; k++) {
    const [x0, y0, x1, y1] = meta.rects[k], bw = x1 - x0, bh = y1 - y0;
    const ru = await get(TL + "/sa_room/layers/" + BOXES[k] + "/ramp.npy");
    const r16 = view(Uint16Array, ru, npyOff(ru, bw * bh * 2, BOXES[k] + " ramp"), bw * bh);
    const pu = await get(TL + "/sa_room/layers/" + BOXES[k] + "/plate_" + g + ".npy");
    const p16 = view(Uint16Array, pu, npyOff(pu, bw * bh * 6, BOXES[k] + " plate_" + g), bw * bh * 3);
    for (let y = 0; y < bh; y++) {
      let i = ((y0 + y) * W + x0) * 4, j = y * bw;
      for (let x = 0; x < bw; x++, i += 4, j++) {
        const r = F16[r16[j]], om = Math.fround(1 - r), q = 3 * j;
        of[i] = Math.fround(of[i] * om) + Math.fround(F16[p16[q]] * r);
        of[i + 1] = Math.fround(of[i + 1] * om) + Math.fround(F16[p16[q + 1]] * r);
        of[i + 2] = Math.fround(of[i + 2] * om) + Math.fround(F16[p16[q + 2]] * r);
        o32[i + 3] = ONE;
      }
    }
  }
  // 4. the patch: whole rgba pixels where the GPU's props pass is not reproduced (moving rectangles)
  {
    const pu = await get(PARTS + "/still_patch_" + g + ".bin");
    const n = new DataView(pu.buffer, pu.byteOffset, 4).getUint32(0, true);
    if (pu.byteLength !== 4 + n * 20) fail("still_patch_" + g + ".bin length");
    const idx = view(Uint32Array, pu, 4, n), val = view(Uint32Array, pu, 4 + 4 * n, 4 * n);
    for (let k = 0; k < n; k++) { const i = 4 * idx[k], v = 4 * k; o32[i] = val[v]; o32[i + 1] = val[v + 1]; o32[i + 2] = val[v + 2]; o32[i + 3] = val[v + 3]; }
  }
  return out;
}

async function buildKept(get) {
  const meta = parseMeta(await get(META));
  const out = new Uint8Array(KEPT_BYTES);
  out.set(meta.kept, 0);
  const o32 = new Uint32Array(out.buffer, HDR, 5 * KH * KW * 4);
  const L = KH * KW * 4;
  // rgb: each rebuilt still over CROP
  for (let g = 0; g < 5; g++) {
    const su = await get(PACK + "/still_full_" + GROUPS[g] + ".npy");
    const s = view(Uint32Array, su, npyOff(su, W * H * 16, "still_full_" + GROUPS[g]), W * H * 4);
    for (let y = 0; y < KH; y++) {
      let i = g * L + y * KW * 4, j = ((CROP[1] + y) * W + CROP[0]) * 4;
      for (let x = 0; x < KW; x++, i += 4, j += 4) { o32[i] = s[j]; o32[i + 1] = s[j + 1]; o32[i + 2] = s[j + 2]; }
    }
  }
  // alpha: one dense plane over its bbox, the same in all five layers, 0 elsewhere
  {
    const au = await get(PARTS + "/kept_alpha.bin");
    const bb = view(Int32Array, au, 0, 4), [ax0, ay0, ax1, ay1] = [bb[0], bb[1], bb[2], bb[3]], aw = ax1 - ax0;
    if (au.byteLength !== 16 + aw * (ay1 - ay0) * 4 || ax0 < 0 || ay0 < 0 || ax1 > KW || ay1 > KH) fail("kept_alpha.bin");
    const a = view(Uint32Array, au, 16, aw * (ay1 - ay0));
    for (let g = 0; g < 5; g++) for (let y = ay0; y < ay1; y++) {
      let i = g * L + (y * KW + ax0) * 4 + 3, j = (y - ay0) * aw;
      for (let x = 0; x < aw; x++, i += 4, j++) o32[i] = a[j];
    }
  }
  // the patch: whole pixels (five layers' rgba) where kept is not the stills
  {
    const pu = await get(PARTS + "/kept_patch.bin");
    const n = new DataView(pu.buffer, pu.byteOffset, 4).getUint32(0, true);
    if (pu.byteLength !== 4 + n * 84) fail("kept_patch.bin length");
    const idx = view(Uint32Array, pu, 4, n), val = view(Uint32Array, pu, 4 + 4 * n, 20 * n);
    for (let k = 0; k < n; k++) for (let g = 0; g < 5; g++) {
      const i = g * L + 4 * idx[k], v = 20 * k + 4 * g;
      o32[i] = val[v]; o32[i + 1] = val[v + 1]; o32[i + 2] = val[v + 2]; o32[i + 3] = val[v + 3];
    }
  }
  return out;
}

const SHA = {
  sun: "e57908a6ae797197c4f216da018b1048e2020c2825f8263652e997dd72872cb4",
  sky: "600327ac751f66941b0eb6d69d1dc3b87f39ff25fe825b1d7645dc440033341c",
  lamp: "767a0710f944e58cd37121cbfb7d539d82022f24a3f680fa77ba815e31d3d6ba",
  screen: "2f5c8425438dd3d80eeb68f7016aee7a601a0048d2b55f37456afcedc097ab0c",
  ceiling: "df8c00a31b0f78c1f62b2ca6859fa4da8ff68636d5e55b27d254394aa36a89b5",
};
const KEPT_SHA = "e74010290e1bc7eea959af54938a6a023f6109c399059da9adf4a9904aaf3a14";

function stillRecipe(g) {
  return {
    kind: "exact",
    bytes: STILL_BYTES,
    sha256: SHA[g],
    builtSha256: SHA[g],
    parts: [META, PARTS + "/still_patch_" + g + ".bin"],
    uses: [TL + "/fa_frame/groups_full/" + g + ".npy", A1, LAYOUT]
      .concat(BOXES.map((b) => TL + "/sa_room/layers/" + b + "/ramp.npy"))
      .concat(BOXES.map((b) => TL + "/sa_room/layers/" + b + "/plate_" + g + ".npy")),
    why: "rgb is groups_full, then A1 full." + g + " in the hair box, then each props box's Fo*(1-ramp)+plate*ramp (f32); alpha is 0 outside the boxes and 1 inside; only the 13,539 moving-rectangle pixels are stored",
    build: (get) => buildStill(g, get),
  };
}

export const RECIPES = {
  [PACK + "/still_full_sun.npy"]: stillRecipe("sun"),
  [PACK + "/still_full_sky.npy"]: stillRecipe("sky"),
  [PACK + "/still_full_lamp.npy"]: stillRecipe("lamp"),
  [PACK + "/still_full_screen.npy"]: stillRecipe("screen"),
  [PACK + "/still_full_ceiling.npy"]: stillRecipe("ceiling"),
  [PACK + "/kept.npy"]: {
    kind: "exact",
    bytes: KEPT_BYTES,
    sha256: KEPT_SHA,
    builtSha256: KEPT_SHA,
    parts: [META, PARTS + "/kept_alpha.bin", PARTS + "/kept_patch.bin"],
    uses: GROUPS.map((g) => PACK + "/still_full_" + g + ".npy"),   // the five stills ARE trimmed here: get() must return their rebuilt bytes
    why: "kept's rgb is the five stills over CROP; its alpha (same in all layers) is stored once over its bbox; only the 885 pixels that differ are stored",
    build: (get) => buildKept(get),
  },
};
