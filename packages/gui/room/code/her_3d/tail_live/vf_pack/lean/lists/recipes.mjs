// Lean form of the "lists" family (the fibre radius). PURE module: no import, no I/O.
// The recipe is EXACT: build() returns the original file's bytes. Part format: NOTES.md. All integers little-endian.

const P = "her_3d/tail_live/vf_pack/lean/lists/parts/";
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
function needLE() { if (!LE) throw new Error("lists recipes: typed-array views assume a little-endian platform"); }
function u32(a, p) { return (a[p] | (a[p + 1] << 8) | (a[p + 2] << 16) | (a[p + 3] << 24)) >>> 0; }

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

};
