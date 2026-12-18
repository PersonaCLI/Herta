// Stage 2 round 2a, part H: .npy read (format 1.0 / 2.0 / 3.0) and write (1.0), little-endian, C order only.
// Pure JS (no DOM, no node APIs): the page and node tools share it.
//
//   parseNpy(Uint8Array) -> { dtype, shape, data }    dtype: float32 | float16 | uint8 | float64 | int32 | uint32
//                                                     float16 data is a Uint16Array of the raw IEEE half bits
//   buildNpy({ dtype, shape, data }) -> Uint8Array    the header is padded so the data starts on a 64-byte boundary
//   npyBytes(npyObj) -> Uint8Array view of the data bytes only (what the runner hashes as "data sha256")
const DESCR = {
  "<f4": { dtype: "float32", bytes: 4, Arr: Float32Array },
  "<f2": { dtype: "float16", bytes: 2, Arr: Uint16Array },
  "|u1": { dtype: "uint8", bytes: 1, Arr: Uint8Array },
  "<u1": { dtype: "uint8", bytes: 1, Arr: Uint8Array },
  "<f8": { dtype: "float64", bytes: 8, Arr: Float64Array },
  "<i4": { dtype: "int32", bytes: 4, Arr: Int32Array },
  "<u4": { dtype: "uint32", bytes: 4, Arr: Uint32Array },
};
const BY_DTYPE = {
  float32: { descr: "<f4", Arr: Float32Array, bytes: 4 },
  float16: { descr: "<f2", Arr: Uint16Array, bytes: 2 },
  uint8: { descr: "|u1", Arr: Uint8Array, bytes: 1 },
  float64: { descr: "<f8", Arr: Float64Array, bytes: 8 },
  int32: { descr: "<i4", Arr: Int32Array, bytes: 4 },
  uint32: { descr: "<u4", Arr: Uint32Array, bytes: 4 },
};

export function parseNpy(u8) {
  if (!(u8 instanceof Uint8Array)) u8 = new Uint8Array(u8);
  const magic = String.fromCharCode(u8[1], u8[2], u8[3], u8[4], u8[5]);
  if (u8[0] !== 0x93 || magic !== "NUMPY") throw new Error("not an .npy file (bad magic)");
  const major = u8[6];
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let hlen;
  let off;
  if (major === 1) {
    hlen = dv.getUint16(8, true);
    off = 10;
  } else if (major === 2 || major === 3) {
    hlen = dv.getUint32(8, true);
    off = 12;
  } else throw new Error(`unsupported .npy version ${major}`);
  let header = "";
  for (let i = off; i < off + hlen; i++) header += String.fromCharCode(u8[i]);
  const mD = /'descr':\s*'([^']+)'/.exec(header);
  const mF = /'fortran_order':\s*(True|False)/.exec(header);
  const mS = /'shape':\s*\(([^)]*)\)/.exec(header);
  if (!mD || !mF || !mS) throw new Error(`cannot parse .npy header: ${header}`);
  const d = DESCR[mD[1]];
  if (!d) throw new Error(`unsupported .npy dtype ${mD[1]} (float32, float16, uint8, float64, int32, uint32 only)`);
  if (mF[1] === "True") throw new Error(".npy in Fortran order is not supported (save with np.ascontiguousarray)");
  const shape = mS[1]
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length)
    .map((s) => Number(s));
  const n = shape.reduce((a, b) => a * b, 1);
  const start = off + hlen;
  if (u8.byteLength < start + n * d.bytes) throw new Error(`.npy truncated: need ${start + n * d.bytes} bytes, have ${u8.byteLength}`);
  const copy = u8.slice(start, start + n * d.bytes); // own, aligned buffer
  return { dtype: d.dtype, shape, data: new d.Arr(copy.buffer, 0, n) };
}

export function buildNpy({ dtype, shape, data }) {
  const d = BY_DTYPE[dtype];
  if (!d) throw new Error(`buildNpy: unsupported dtype ${dtype}`);
  const n = shape.reduce((a, b) => a * b, 1);
  if (data.length !== n) throw new Error(`buildNpy: data length ${data.length} != prod(shape) ${n}`);
  const shapeStr = shape.length === 1 ? `(${shape[0]},)` : `(${shape.join(", ")})`;
  let header = `{'descr': '${d.descr}', 'fortran_order': False, 'shape': ${shapeStr}, }`;
  const total = 10 + header.length + 1;
  const pad = (64 - (total % 64)) % 64;
  header = header + " ".repeat(pad) + "\n";
  const out = new Uint8Array(10 + header.length + n * d.bytes);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0], 0);
  out[8] = header.length & 0xff;
  out[9] = (header.length >> 8) & 0xff;
  for (let i = 0; i < header.length; i++) out[10 + i] = header.charCodeAt(i);
  out.set(new Uint8Array(data.buffer, data.byteOffset, n * d.bytes), 10 + header.length);
  return out;
}

export function npyBytes({ data }) {
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

// (h, w) or (h, w, c) -> { h, w, c }; c in 1..4
export function imageDims(shape) {
  if (shape.length === 2) return { h: shape[0], w: shape[1], c: 1 };
  if (shape.length === 3 && shape[2] >= 1 && shape[2] <= 4) return { h: shape[0], w: shape[1], c: shape[2] };
  throw new Error(`image arrays are (h, w) or (h, w, c) with c in 1..4; got (${shape.join(", ")})`);
}
