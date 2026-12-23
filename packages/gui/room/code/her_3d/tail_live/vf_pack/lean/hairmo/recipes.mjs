// recipes.mjs (family "hairmo": the length along each hair). PURE: no import, no I/O.
// The recipe rebuilds the file the engine asks for, with its original length, from its lean part (parts/, written by pack_hairmo.py)
// and from two other shipped files ("uses").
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

const META = {"her_3d/tail_live/fb_hold/set/arc_mm.npy":{"bytes":9286980,"sha256":"083398e7dcd57817a4c690ab3eb67c30f4f13ca7b04e8166e4e1a7e236bc9e31","builtSha256":"083398e7dcd57817a4c690ab3eb67c30f4f13ca7b04e8166e4e1a7e236bc9e31"}};

function rec(path, kind, parts, uses, why, build) {
  const m = META[path];
  return { kind, bytes: m.bytes, sha256: m.sha256, builtSha256: m.builtSha256, parts, uses, why, build };
}
const TL = "her_3d/tail_live/";
export const RECIPES = {};
const add = (r, path) => { RECIPES[path] = r; };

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

