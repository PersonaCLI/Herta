// Lean forms of the "lists" family (guard lists, tie data, fibre radius). PURE module: no import, no I/O.
// Every recipe here is EXACT: build() returns the original file's bytes. Part formats: NOTES.md. All integers little-endian.
// LEB128 varint = 7 bits a byte, low group first, high bit set = another byte follows. zigzag: z = (d << 1) ^ (d >> 31).

const P = "her_3d/tail_live/vf_pack/lean/lists/parts/";
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
function needLE() { if (!LE) throw new Error("lists recipes: typed-array views assume a little-endian platform"); }
function u32(a, p) { return (a[p] | (a[p + 1] << 8) | (a[p + 2] << 16) | (a[p + 3] << 24)) >>> 0; }

// decodes n varints from a starting at byte p into out (Uint32Array, values < 2^32); returns the byte after the last
function varints(a, p, n, out) {
  for (let i = 0; i < n; i++) {
    let b = a[p++], v = b & 127;
    if (b & 128) {
      b = a[p++]; v |= (b & 127) << 7;
      if (b & 128) {
        b = a[p++]; v |= (b & 127) << 14;
        if (b & 128) {
          b = a[p++]; v |= (b & 127) << 21;
          if (b & 128) { b = a[p++]; v = v + (b & 127) * 268435456; }
        }
      }
    }
    out[i] = v;
  }
  return p;
}

// zigzag-of-wrapped-32-bit-delta chain, in place over z (Uint32Array), starting from prev = 0 with the given stride
function unzigzagChain(z, stride) {
  for (let c = 0; c < stride; c++) {
    let prev = 0;
    for (let i = c; i < z.length; i += stride) { const v = z[i]; prev = (prev + ((v >>> 1) ^ -(v & 1))) >>> 0; z[i] = prev; }
  }
}

export const RECIPES = {
  "her_3d/tail_live/db_tail/prep/radius.npy": {
    kind: "exact",
    bytes: 9286980,
    sha256: "4909e41690be9701f0c2a0664f0cec8d3fa8ec115f927f1f46d2f7c7b07987dc",
    builtSha256: "4909e41690be9701f0c2a0664f0cec8d3fa8ec115f927f1f46d2f7c7b07987dc",
    parts: [P + "radius.bin"],
    uses: [],
    why: "each fibre is one constant radius then a short tapered tail: stored are the npy header, the fibre lengths, the tail lengths and the tail values only",
    build: async (get) => {
      needLE();
      const a = await get(P + "radius.bin");
      const N = u32(a, 0), F = u32(a, 4), C = u32(a, 8), hl = u32(a, 12), nT = u32(a, 16);
      const out = new Uint8Array(hl + 4 * N);
      out.set(a.subarray(20, 20 + hl), 0);
      const r = new Uint32Array(out.buffer, hl, N);   // hl = 128
      r.fill(C);
      const pl = 20 + hl, pt = pl + F;
      let tv = pt + F; tv += (4 - ((hl + 2 * F) % 4)) % 4;
      let end = 0;
      for (let f = 0; f < F; f++) {
        end += a[pl + f];
        const t = a[pt + f];
        for (let i = end - t; i < end; i++) { r[i] = (a[tv] | (a[tv + 1] << 8) | (a[tv + 2] << 16) | (a[tv + 3] << 24)) >>> 0; tv += 4; }
      }
      if (end !== N || tv !== a.length || a.length - 4 * nT !== pt + F + ((4 - ((hl + 2 * F) % 4)) % 4)) throw new Error("lists: radius part size");
      return out;
    },
  },

  "her_3d/tail_live/tb_tie/prep/tfield.u16": {
    kind: "exact",
    bytes: 50462862,
    sha256: "b9dd01c472ce6e03397a4495a69429a9fd8cbeb504fcafccae72c302edb22234",
    builtSha256: "b9dd01c472ce6e03397a4495a69429a9fd8cbeb504fcafccae72c302edb22234",
    parts: [P + "tfield.bin"],
    uses: [],
    why: "78% of the nodes hold the cap 6000: stored are the run lengths of cap / not cap and the other values at 13 bits each",
    build: async (get) => {
      needLE();
      const a = await get(P + "tfield.bin");
      const n = u32(a, 0), nR = u32(a, 4), cap = u32(a, 12), firstCap = u32(a, 16), rB = u32(a, 20);
      const runs = new Uint32Array(nR);
      if (varints(a, 24, nR, runs) !== 24 + rB) throw new Error("lists: tfield runs");
      const vb = 24 + rB + ((4 - (rB % 4)) % 4);
      const out = new Uint8Array(2 * n);
      const f = new Uint16Array(out.buffer);
      let pos = 0, q = 0, isCap = firstCap !== 0;
      for (let k = 0; k < nR; k++) {
        const e = pos + runs[k] + 1;
        if (isCap) f.fill(cap, pos, e);
        else for (let i = pos; i < e; i++) { const B = vb + (q >>> 3); f[i] = ((a[B] | (a[B + 1] << 8) | (a[B + 2] << 16)) >>> (q & 7)) & 0x1fff; q += 13; }
        pos = e; isCap = !isCap;
      }
      if (pos !== n || q !== u32(a, 8) * 13) throw new Error("lists: tfield size");
      return out;
    },
  },

  "her_3d/tail_live/tb_tie/prep/tq_off.u32": {
    kind: "exact",
    bytes: 1593244,
    sha256: "0a64109d8601eb918af3b7625df586d75d065fa98d96e50ee388a443874d88c1",
    builtSha256: "0a64109d8601eb918af3b7625df586d75d065fa98d96e50ee388a443874d88c1",
    parts: [P + "tq_cnt.bin"],
    uses: [],
    why: "a prefix sum from 0 of per-cell counts (largest 663): stored are the counts as u16",
    build: async (get) => {
      needLE();
      const c = await get(P + "tq_cnt.bin");
      const n = u32(c, 0);
      const out = new Uint8Array(4 * n);
      const o = new Uint32Array(out.buffer);
      let s = 0, p = 4;
      o[0] = 0;
      for (let i = 1; i < n; i++) { s += c[p] | (c[p + 1] << 8); p += 2; o[i] = s; }
      return out;
    },
  },

  "her_3d/tail_live/tb_tie/prep/tq_idx.u32": {
    kind: "exact",
    bytes: 32709760,
    sha256: "9965d42513e88048e328c641be26c310a6e7986432c9028783696cb3d26b52a6",
    builtSha256: "9965d42513e88048e328c641be26c310a6e7986432c9028783696cb3d26b52a6",
    parts: [P + "tq_cnt.bin", P + "tq_idx.bin"],
    uses: [],
    why: "indices strictly ascending within each cell: stored are the first index of a cell and then each gap minus 1, varint; cells from the shared counts part",
    build: async (get) => {
      needLE();
      const c = await get(P + "tq_cnt.bin"), a = await get(P + "tq_idx.bin");
      const nC = u32(c, 0) - 1, n = u32(a, 0), qB = u32(a, 4);
      const out = new Uint8Array(4 * n);
      const o = new Uint32Array(out.buffer);
      if (varints(a, 8, n, o) !== 8 + qB || qB + 8 !== a.length) throw new Error("lists: tq_idx stream");
      let i = 0, p = 4;
      for (let k = 0; k < nC; k++) {
        const e = i + (c[p] | (c[p + 1] << 8)); p += 2;
        if (e > i) { let v = o[i++]; while (i < e) { v += o[i] + 1; o[i++] = v; } }
      }
      if (i !== n) throw new Error("lists: tq_idx cells");
      return out;
    },
  },

  "her_3d/tail_live/eb_motion/prep/blist_idx.u32": {
    kind: "exact",
    bytes: 17200340,
    sha256: "f708399b10e4f3fa955af583cf0c1538d030ff78a9ed4692dfdde4fe001e4a62",
    builtSha256: "f708399b10e4f3fa955af583cf0c1538d030ff78a9ed4692dfdde4fe001e4a62",
    parts: [P + "blist_idx.bin"],
    uses: [],
    why: "each entry as the zigzag of its wrapped 32-bit difference to the previous entry, varint (order kept exactly)",
    build: async (get) => {
      needLE();
      const a = await get(P + "blist_idx.bin");
      const n = u32(a, 0), bB = u32(a, 4);
      const out = new Uint8Array(4 * n);
      const o = new Uint32Array(out.buffer);
      if (varints(a, 8, n, o) !== 8 + bB || bB + 8 !== a.length) throw new Error("lists: blist_idx stream");
      unzigzagChain(o, 1);
      return out;
    },
  },

  "her_3d/tail_live/eb_motion/prep/blist_tris.f32": {
    kind: "exact",
    bytes: 107090856,
    sha256: "578c44e72a456f6cfe7242f467e524fac16f4a4d4b5b03659b09791df09e443f",
    builtSha256: "578c44e72a456f6cfe7242f467e524fac16f4a4d4b5b03659b09791df09e443f",
    parts: [P + "tris.bin"],
    uses: [],
    why: "an indexed form: the bitwise-unique vertices (first-occurrence order, bit-pattern deltas, varint) and one varint code per corner (0 = next new vertex)",
    build: async (get) => {
      needLE();
      const a = await get(P + "tris.bin");
      const V = u32(a, 0), nU = u32(a, 4), vB = u32(a, 8), cB = u32(a, 12);
      const uv = new Uint32Array(3 * nU);
      if (varints(a, 16, 3 * nU, uv) !== 16 + vB) throw new Error("lists: tris vertices");
      unzigzagChain(uv, 3);
      const out = new Uint8Array(12 * V);
      const o = new Uint32Array(out.buffer);
      let p = 16 + vB, nNew = 0;
      for (let s = 0, w = 0; s < V; s++, w += 3) {
        let b = a[p++], v = b & 127;
        if (b & 128) {
          b = a[p++]; v |= (b & 127) << 7;
          if (b & 128) { b = a[p++]; v |= (b & 127) << 14; if (b & 128) { b = a[p++]; v |= (b & 127) << 21; } }
        }
        const id = v === 0 ? nNew++ : nNew - v;
        const r = 3 * id;
        o[w] = uv[r]; o[w + 1] = uv[r + 1]; o[w + 2] = uv[r + 2];
      }
      if (p !== 16 + vB + cB || p !== a.length || nNew !== nU) throw new Error("lists: tris codes");
      return out;
    },
  },
};
