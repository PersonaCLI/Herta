// VX (2026-12-23): the still shapes' field on the GPU: the signed distances (chair, W, B) to the chair, her body and the bow, baked on a
// grid of bricks of 4 x 4 x 4 nodes (eb_motion/prep). The cloth (vd_cloth_async.mjs) and the new ponytail (vw_hairs/, vw_level and vw_land) read
// it. Its text and its numbers are the ones the contact rule of 0.2.0's ponytail had (vd_rule_async.mjs), whose own tables and passes are gone.
import { stageBuffer } from "/live/vd_stage/scene_codec.mjs";
export const WGSL_FIELD = /* wgsl */ `
struct FU { lo: vec4f, n: vec4u, nb: vec4u, h: f32, m: f32, gMin: f32, useW: f32, c: f32, variant: f32, nPoints: f32, nFibres: f32, tSel: f32, pad0: f32, pad1: f32, pad2: f32, }
@group(0) @binding(0) var<uniform> fu: FU;
@group(0) @binding(1) var<storage, read> ftable: array<u32>;
@group(0) @binding(2) var<storage, read> fcoarse: array<vec2u>;
@group(0) @binding(3) var<storage, read> fnodes: array<vec2u>;
fn h4(v: vec2u) -> vec4f { return vec4f(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn nodeV(i: u32, j: u32, k: u32) -> vec4f {
  let b = ((i >> 2u) * fu.nb.y + (j >> 2u)) * fu.nb.z + (k >> 2u);
  let s = ftable[b] & 0x7fffffffu;
  return h4(fnodes[s * 64u + ((i & 3u) * 4u + (j & 3u)) * 4u + (k & 3u)]);
}
// (chair, W, B, 0) at p
fn fieldAt(p: vec3f) -> vec4f {
  let nm = vec3f(f32(fu.n.x - 1u), f32(fu.n.y - 1u), f32(fu.n.z - 1u));
  let g = clamp((p - fu.lo.xyz) / fu.h, vec3f(0.0), nm);
  let c = min(vec3u(floor(g)), vec3u(fu.n.x - 2u, fu.n.y - 2u, fu.n.z - 2u));
  let f = g - vec3f(c);
  let b = ((c.x >> 2u) * fu.nb.y + (c.y >> 2u)) * fu.nb.z + (c.z >> 2u);
  let t = ftable[b];
  if ((t & 0x80000000u) == 0u) { return h4(fcoarse[b]); }
  let v000 = nodeV(c.x, c.y, c.z); let v001 = nodeV(c.x, c.y, c.z + 1u);
  let v010 = nodeV(c.x, c.y + 1u, c.z); let v011 = nodeV(c.x, c.y + 1u, c.z + 1u);
  let v100 = nodeV(c.x + 1u, c.y, c.z); let v101 = nodeV(c.x + 1u, c.y, c.z + 1u);
  let v110 = nodeV(c.x + 1u, c.y + 1u, c.z); let v111 = nodeV(c.x + 1u, c.y + 1u, c.z + 1u);
  let c00 = v000 + f.z * (v001 - v000); let c01 = v010 + f.z * (v011 - v010);
  let c10 = v100 + f.z * (v101 - v100); let c11 = v110 + f.z * (v111 - v110);
  let c0 = c00 + f.y * (c01 - c00); let c1 = c10 + f.y * (c11 - c10);
  return c0 + f.x * (c1 - c0);
}
fn sS(v: vec4f) -> f32 { return select(v.x, min(v.x, v.y), fu.useW > 0.5); }
fn sU(v: vec4f) -> f32 { return min(sS(v), v.z); }
`;

// field: {meta, table, core, coarse} as entry_decode.mjs hands them over; nodes: the GPU buffer field_codec.mjs made
export async function createField(device, { field, nodes, nPoints, nFibres, pause = null }) {
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  // written 8 MB at a time, the thread given back after 8 ms
  let since = performance.now();
  const checkpoint = async () => {
    if (performance.now() - since < 8) return;
    if (pause) await pause("contact upload");
    await (globalThis.scheduler?.yield?.() ?? new Promise((ok) => setTimeout(ok, 0)));
    since = performance.now();
  };
  const ordinary = async (data, label) => {
    const size = data.byteLength, chunk = 8 * 1024 * 1024;
    if (size % 4) throw Error("Unaligned " + label);
    const b = device.createBuffer({ size: Math.max(16, size), usage: SB, label });
    for (let i = 0; i < size; i += chunk) { await checkpoint(); device.queue.writeBuffer(b, i, data.buffer, data.byteOffset + i, Math.min(size - i, chunk)); }
    return b;
  };
  const upload = stageBuffer(device, SB, 4, ordinary, pause);
  // the table with the core flag in bit 31; bricks that are not stored 0x7fffffff
  const tab = new Uint32Array(field.table.length);
  for (let i = 0; i < tab.length; i++) tab[i] = (field.table[i] < 0 ? 0x7fffffff : field.table[i]) | (field.core[i] ? 0x80000000 : 0);
  const F = { table: await upload(tab, "eb-ftable"), coarse: await upload(field.coarse, "eb-fcoarse"), nodes };
  const meta = field.meta, uBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "eb-fu" });
  const a = new ArrayBuffer(96), f = new Float32Array(a), u = new Uint32Array(a);
  f.set([meta.lo[0], meta.lo[1], meta.lo[2], 0], 0);
  u.set([meta.n[0], meta.n[1], meta.n[2], 0], 4);
  u.set([meta.nb[0], meta.nb[1], meta.nb[2], 27], 8);
  f.set([meta.h, 0.002, 2.5e-4, 1, 0.2, 1, nPoints, nFibres, 0.0005, 0, 0, 0], 12);   // h, m, gMin, useW, c, variant, nPoints, nFibres, tSel
  device.queue.writeBuffer(uBuf, 0, a);
  return { F, uBuf, WGSL_FIELD, bytes: tab.byteLength + field.coarse.byteLength + nodes.size };
}
