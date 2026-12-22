// VW (2026-12-22): the still picture's edge pixels under moving hair. Own code; part of the new ponytail (tail=hairs).
// A pixel on the edge of a near thing (her cape) holds a share s of what lies behind it (her collar): the still picture has them mixed.
// Hair that passes between the two is hidden at that pixel by the near thing, so the share behind it kept its old colour: a light dotted
// line along the edge. Here that share takes what is seen beside the edge now: the hair there, if it lies between, and the light there.
// The list (tools/edges.py): x, y, the clean place behind, s, the near thing's distance, the five lights of the picture without the tail there, and for each light its own share against s, in the picture with the tail and in the one without.
// With nothing moved every change is exactly 0 and the pixel is left as it is.
import { WGSL_VIEW_TRANSFORM, GROUPS } from "/live/gpu/frame_pass.mjs";
// a data file of this folder, by the page's own reader (the app serves code by address and data only through it), as an ArrayBuffer of its own
export const readData = async (name) => { const b = await window.runner.read("/live/vw_hairs/" + name); return b instanceof ArrayBuffer ? b : b.byteOffset || b.byteLength !== b.buffer.byteLength ? b.slice().buffer : b.buffer; };
// The tail's shadow on the still scene, for the sun, the sky, the lamp, the screen and the ceiling: a share f of the light never leaves, and the rest goes with t to a power,
// t being the old model's own answer (T = 0.85 + 0.15 t). Fitted to the renderer's two pictures, with the tail and without it, beside the tail (tools/still.py):
// the old model was off there by 0.23 to 0.56 of the light, this one by 0.13 to 0.21.
export const SHADOW = { floor: [0.22, 0.22, 0.45, 0.42, 0.43], power: [4.25, 6, 4.5, 5.5, 8.5], cap: 2500 };   // cap: the densest the hair counts (1/m)
const CELL = 8, REC = 21, SIDE = 320, TOP = 384;   // px of a cell of the hair's distance; u32 a record; how far the cells reach past the region left and right, and above it (px): hair is thrown and held out there too

const WHERE = /* wgsl */ `
struct U { eye: vec4f, right: vec4f, up: vec4f, fwd: vec4f, reg: vec4f, n: vec4u, }   // w: metres a unit, focal, cx, cy; reg: x0 y0 -, n: strands, points, cells x y
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> X: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> cell: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read> front: array<f32>;   // the still picture's farthest distance in each cell of 8 px
@group(0) @binding(4) var<storage, read_write> view: array<atomic<u32>>;   // the hair in front of it
fn ix(s: u32, j: u32) -> u32 { return (s >> 6u) * 64u * u.n.y + j * 64u + (s & 63u); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) {
  let s = g.x; let j = g.y; if (s >= u.n.x || j + 1u >= u.n.y) { return; }
  let a = X[ix(s, j)].xyz; let b = X[ix(s, j + 1u)].xyz;
  for (var k = 0u; k < 2u; k++) {
    let v = mix(a, b, 0.25 + 0.5 * f32(k)) - u.eye.xyz; let z = dot(v, u.fwd.xyz); if (!(z > 0.1)) { continue; }
    let p = (vec2f(dot(v, u.right.xyz), -dot(v, u.up.xyz)) * (u.right.w / z) + vec2f(u.up.w, u.fwd.w) - u.reg.xy) / ${CELL}.0;
    if (any(p < vec2f(0.0)) || any(p >= vec2f(u.n.zw))) { continue; }
    let c = 2u * (u32(p.x) + u.n.z * u32(p.y)); atomicAdd(&cell[c], 1u); atomicAdd(&cell[c + 1u], u32(z * u.eye.w * 512.0));
    let q = vec2u(p * ${CELL}.0 + u.reg.xy) / 8u; if (z < front[min(q.x, 255u) + 256u * min(q.y, 143u)] + 0.01) { atomicAdd(&view[c / 2u], 1u); }
  }
}`;

const EDGE = (W, H, nx, ny) => /* wgsl */ `
struct CU { w: vec4f, w4: vec4f, vt: vec4f, m: vec4f, reg: vec4i, sk: vec4f, sk4: vec4f, o01: vec4f, o23: vec4f, o4: vec4f, c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, }   // the compose pass' own
@group(0) @binding(0) var<uniform> cu: CU;
@group(0) @binding(1) var lut: texture_3d<f32>;
@group(0) @binding(2) var f_sun: texture_2d<f32>;
@group(0) @binding(3) var f_sky: texture_2d<f32>;
@group(0) @binding(4) var f_lamp: texture_2d<f32>;
@group(0) @binding(5) var f_screen: texture_2d<f32>;
@group(0) @binding(6) var f_ceiling: texture_2d<f32>;
@group(0) @binding(7) var lin: texture_2d<f32>;
@group(0) @binding(8) var accA: texture_2d<f32>;
@group(0) @binding(9) var accU: texture_2d<f32>;
@group(0) @binding(10) var reg: texture_2d_array<f32>;
@group(0) @binding(11) var tn: texture_2d_array<f32>;
@group(0) @binding(12) var ribM: texture_2d_array<f32>;
@group(0) @binding(13) var<storage, read> edge: array<u32>;
@group(0) @binding(14) var<storage, read> cell: array<u32>;
${WGSL_VIEW_TRANSFORM}
const SHA = array<f32, 5>(SHADOW_FLOOR);
const SHK = array<f32, 5>(SHADOW_POWER);
fn shl(T: f32, g: u32) -> f32 { return SHA[g] + (1.0 - SHA[g]) * pow(clamp((T - 0.85) / 0.15, 1e-4, 1.0), SHK[g]); }
struct VO { @builtin(position) p: vec4f, @location(0) @interpolate(flat) i: u32, }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let e = edge[${REC}u * i]; let q = vec2f(f32(e & 0xffffu), f32(e >> 16u)) + vec2f(cu.reg.xy) + vec2f(0.5);
  return VO(vec4f(q.x / ${W}.0 * 2.0 - 1.0, 1.0 - q.y / ${H}.0 * 2.0, 0.0, 1.0), i);
}
fn ramp(c: f32) -> f32 { return clamp((c - 0.005) / 0.005, 0.0, 1.0); }
fn stored(r: vec2i, T: f32) -> f32 {   // how much of the stored look of the hair at rest still holds at this pixel (the compose's own weight)
  let L = textureLoad(reg, r, 0, 0); if (L.y <= 0.005) { return 0.0; }
  let un = textureLoad(accU, r + cu.reg.xy, 0).x; let cov = 1.0 - T;
  return clamp(min(select(un / L.x, 1.0, un == L.x), select(ramp(cov) / ramp(L.y), 1.0, cov == L.y)), 0.0, 1.0);
}
@fragment fn fs(v: VO) -> @location(0) vec4f {
  let k0 = ${REC}u * v.i; let e = edge[k0]; let f = edge[k0 + 1u]; let zq = bitcast<f32>(edge[k0 + 2u]);
  let r = vec2i(vec2u(e & 0xffffu, e >> 16u)); let b = r + vec2i(vec2u(f & 15u, (f >> 4u) & 15u)) - vec2i(8); let s = f32(f >> 16u) / 65535.0;
  let Aq = textureLoad(accA, r + cu.reg.xy, 0); let Ab = textureLoad(accA, b + cu.reg.xy, 0);
  let ribbon = max(textureLoad(ribM, r, 0, 0).w, textureLoad(ribM, b, 0, 0).w);
  let k = (1.0 - stored(r, Aq.w)) * (1.0 - stored(b, Ab.w)) * (1.0 - clamp(ribbon, 0.0, 1.0)); if (!(k > 0.0)) { discard; }
  // what the share behind holds in the still layer of this pixel
  var wg = array<vec3f, 5>(cu.c0.xyz, cu.c1.xyz, cu.c2.xyz, cu.c3.xyz, cu.c4.xyz); var base = vec3f(0.0); var held = vec3f(0.0); var own = array<u32, 3>(edge[k0 + 3u], edge[k0 + 19u], edge[k0 + 20u]);
  let bare = textureLoad(reg, r, 0, 0).w > 0.5 && textureLoad(reg, r, 0, 0).y > 0.005; let bq = b + cu.reg.xy;
  let t0 = textureLoad(tn, r, 0, 0); let t1 = textureLoad(tn, r, 1, 0); var now = array<f32, 5>(t0.x, t0.y, t0.z, t0.w, t1.x);
  let r0 = textureLoad(reg, r, 5, 0); let r1 = textureLoad(reg, r, 6, 0); var rest = array<f32, 5>(r0.x, r0.y, r0.z, r0.w, r1.x);
  var full = array<vec3f, 5>(textureLoad(f_sun, bq, 0).xyz, textureLoad(f_sky, bq, 0).xyz, textureLoad(f_lamp, bq, 0).xyz, textureLoad(f_screen, bq, 0).xyz, textureLoad(f_ceiling, bq, 0).xyz);
  for (var g = 0u; g < 5u; g++) {   // as the compose pass makes the still layer (its "VW" lines), with the colours behind and this pixel's own light
    let o = k0 + 4u + 3u * g; let B = vec3f(bitcast<f32>(edge[o]), bitcast<f32>(edge[o + 1u]), bitcast<f32>(edge[o + 2u])); let a = shl(now[g], g); let c = shl(rest[g], g); var v = full[g];
    let q = g + 5u; let sF = f32((own[g >> 2u] >> (8u * (g & 3u))) & 255u) / 64.0; let sB = f32((own[q >> 2u] >> (8u * (q & 3u))) & 255u) / 64.0; var h = v * sF;
    if (bare) { v = B * a; h = v * sB; } else if (now[g] != rest[g]) { if (a < c) { v = v * (a / c); h = h * (a / c); } else { let m = (a - c) / max(1.0 - c, 0.05); v = mix(v, B, m); h = mix(h, B * sB, m); } }
    base = base + v * wg[g]; held = held + h * wg[g];
  }
  // hair that lies between: farther than the near thing, and seen beside the edge but not on it
  var n = 0.0; var z = 0.0; let c = (b + vec2i(${SIDE}, ${TOP})) / ${CELL}; let nx = ${nx}; let ny = ${ny};
  for (var y = max(c.y - 1, 0); y <= min(c.y + 1, ny - 1); y++) { for (var x = max(c.x - 1, 0); x <= min(c.x + 1, nx - 1); x++) { let i = 2 * (x + nx * y); let m = f32(cell[i]); n += m; z += f32(cell[i + 1]) / 512.0; } }
  let between = select(0.0, smoothstep(-0.003, 0.009, z / max(n, 1.0) - zq), n > 0.0);
  let x = between * clamp((Aq.w - Ab.w) / max(Aq.w, 0.02), 0.0, 1.0);
  var d = x * (Ab.xyz / max(1.0 - Ab.w, 0.02) - held);
  if (Ab.w > 0.05) { d += (1.0 - x) * ((textureLoad(lin, b + cu.reg.xy, 0).xyz - Ab.xyz) / Ab.w - base); }   // the light on what lies behind
  if (all(abs(d) < vec3f(1e-6))) { discard; }
  let l = textureLoad(lin, r + cu.reg.xy, 0).xyz + k * s * Aq.w * d;
  return vec4f(code8(view_transform(max(l, vec3f(0.0)), cu.vt)), 1.0);
}`;

// the list and the two passes, asked for early (the page's own preparation goes on beside the compiler)
const WARM = new WeakMap(), cells = ([x0, y0, x1, y1]) => [Math.ceil((x1 - x0 + 2 * SIDE) / CELL), Math.ceil((y1 - y0 + TOP) / CELL)];
export function warmMend(device, W, H, region) {
  const key = [W, H, ...region].join(), had = WARM.get(device); if (had && had.key === key) return had.all;
  const make = async (code, label) => { const m = device.createShaderModule({ code, label }); for (const g of (await m.getCompilationInfo()).messages) if (g.type === "error") throw new Error(`VW: ${label} line ${g.lineNum}: ${g.message}`); return m; }, list = (q) => q.map((e) => e.toFixed(4)).join(", ");
  const where = make(WHERE, "vw_where").then((module) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "main" }, label: "vw_where" }));
  const edge = make(EDGE(W, H, ...cells(region)).replace("SHADOW_FLOOR", list(SHADOW.floor)).replace("SHADOW_POWER", list(SHADOW.power)), "vw_edge").then((module) => device.createRenderPipelineAsync({ layout: "auto", vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format: "rgba8unorm" }] }, primitive: { topology: "point-list" }, label: "vw_edge" }));
  const all = Promise.all([readData("edges.bin"), where, edge]); all.catch(() => {}); WARM.set(device, { key, all }); return all;
}
export async function createMend(device, { R, still, cam, B, NL, P, SC, org, front }) {
  const v = R.vw, [x0, y0] = R.region, [nx, ny] = cells(R.region), [rec, pw, pe] = await warmMend(device, v.W, v.H, R.region), n = rec.byteLength / (4 * REC);
  if (n !== Math.floor(n) || !n) throw new Error("VW: edges.bin");
  const S0 = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, edge = device.createBuffer({ size: rec.byteLength, usage: S0, label: "vw-edge" }), cell = device.createBuffer({ size: nx * ny * 8, usage: S0, label: "vw-cell" }), view = device.createBuffer({ size: nx * ny * 4, usage: S0 | GPUBufferUsage.COPY_SRC, label: "vw-view" }), far = device.createBuffer({ size: front.byteLength, usage: S0, label: "vw-front" }), u = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(edge, 0, rec); device.queue.writeBuffer(far, 0, front);
  const a = new ArrayBuffer(96), f = new Float32Array(a); f.set([...cam.eye.map((e, d) => e - org[d]), SC, ...cam.right, cam.focal, ...cam.up, cam.width / 2, ...cam.forward, cam.height / 2, x0 - SIDE, y0 - TOP, 0, 0]); new Uint32Array(a).set([NL, P, nx, ny], 20); device.queue.writeBuffer(u, 0, a);
  const T = R.T, d2 = { dimension: "2d-array" }, gw = device.createBindGroup({ layout: pw.getBindGroupLayout(0), entries: [u, B.X, cell, far, view].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const views = [v.lut.createView({ dimension: "3d" }), ...GROUPS.map((g) => still.full[g].createView()), T.lin.createView(), T.accA.createView(), T.accU.createView(), T.reg.createView(d2), T.tn.createView(d2), v.rib.createView(d2)];
  const ge = device.createBindGroup({ layout: pe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: v.cu } }, ...views.map((r, i) => ({ binding: 1 + i, resource: r })), { binding: 13, resource: { buffer: edge } }, { binding: 14, resource: { buffer: cell } }] });
  const out = T.out8.createView();
  // where hair can be taken now: the leading hairs in view in each cell, read back a few frames late (the pointer's hand asks)
  const rb = device.createBuffer({ size: nx * ny * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "vw-cell-rb" }); let busy = false, since = 0, seen = null;
  return {
    n, bytes: rec.byteLength + nx * ny * 12 + front.byteLength,
    encode(enc) {
      enc.clearBuffer(cell); enc.clearBuffer(view); const cp = enc.beginComputePass({ label: "vw_where" }); cp.setPipeline(pw); cp.setBindGroup(0, gw); cp.dispatchWorkgroups(NL / 64, P); cp.end();
      if (!busy && ++since >= 4) { busy = true; since = 0; enc.copyBufferToBuffer(view, 0, rb, 0, nx * ny * 4); Promise.resolve().then(() => rb.mapAsync(GPUMapMode.READ)).then(() => { seen = new Uint32Array(rb.getMappedRange().slice(0)); rb.unmap(); busy = false; }, () => {}); }
      const rp = enc.beginRenderPass({ label: "vw_edge", colorAttachments: [{ view: out, loadOp: "load", storeOp: "store" }] }); rp.setPipeline(pe); rp.setBindGroup(0, ge); rp.draw(n); rp.end();
    },
    // is there hair at this pixel of the picture (null: not known)
    at(x, y) {
      if (!seen) return null; const cx = Math.floor((x - x0 + SIDE) / CELL), cy = Math.floor((y - y0 + TOP) / CELL); let n = 0;
      for (let b = Math.max(0, cy - 1); b <= Math.min(ny - 1, cy + 1); b++) for (let a = Math.max(0, cx - 1); a <= Math.min(nx - 1, cx + 1); a++) n += seen[a + nx * b];
      return n * 10304 >= 6 * NL;
    },
    destroy() { for (const b of [edge, cell, view, far, u, rb]) b.destroy(); },
  };
}
