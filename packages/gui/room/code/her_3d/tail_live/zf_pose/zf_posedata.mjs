// ZF (own code): the pose data's views, plain JavaScript (no dependency, no Node-only call). A page fetches pose/index.json,
// pose/static.bin once and pose/<pose>.bin for the pose the leg has, and makes typed-array views here (no copy).
//   const st = arraysFrom(staticBuffer, index.static.arrays); const ps = arraysFrom(poseBuffer, index.poses[name].arrays);
//   const { S, P } = bindingInputs(st, index.static.scalars, ps);   // for zf_bind.makeBinding(S, P)
const TYPES = { f64: Float64Array, f32: Float32Array, i32: Int32Array, u8: Uint8Array, u16: Uint16Array };

export function arraysFrom(buffer, list, byteOffset = 0) {
  const out = {};
  for (const a of list) {
    const n = a.shape.reduce((x, y) => x * y, 1);
    out[a.name] = new TYPES[a.dtype](buffer, byteOffset + a.offset, n);
  }
  return out;
}

export function bindingInputs(st, scalars, ps) {
  const S = { V: st.V, Fl: st.Fl, slot: st.slot, vNodes: st.vNodes, vW: st.vW, vRc: st.vRc, nb: st.nb, pinned: st.pinned, M: st.M, Q: st.Q,
    Minv: st.Minv, colTris: st.colTris, colTriRc: st.colTriRc, NT: scalars.NT, WIN: scalars.WIN };
  const P = { pos0V: ps.pos0V, nrm0V: ps.nrm0V, X0: ps.X0, CX: ps.CX };
  return { S, P };
}
