// WE (2026-12-30): SHE BREATHES (ADR 0090, amendment of 2026-12-30). The picture the room holds of her does not change; where the present pass puts it on
// the canvas, her box is drawn a second time with each pixel taken from a little beside itself: her shoulders rise by up to 2 px of the 2048 picture
// (about 5 mm), her back widens, her head follows by seven tenths, her ponytail sways by less than a pixel. Nothing moves at the chair's edge, at her
// knee, or outside her: a pixel moves only when it is hers (field.mjs) or when she comes over it, so the desk behind her stands still right up to her;
// where she leaves a place, what lies just below it is seen twice, two pixels at most. Where nothing moves the pass's own pixels stay, bit for bit. Nothing before the canvas sees any of it: no kept picture, no hash, no press.
// The pixels are resampled with a Lanczos filter of three, once, with the canvas's own area average in the same step: fine hair keeps its sharpness
// while it moves by parts of a pixel (measured: 0.992 of the ideal shift's or more; a bilinear one breathes in sharpness too).
// The breath is a function of the time alone (seconds since 1970), so the rest view and the touchable scene, each in a page of its own, breathe as one.
import { FIELD } from "./field.mjs";
export const BREATH_VERSION = "we-breath-1";

const S = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const own = (n, k) => { const s = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return 2 * (s - Math.floor(s)) - 1; };   // -1 .. 1, a breath's own
export const PERIOD = 4.4;   // seconds: in 1.7, out 2.3, a rest of 0.4; no breath quite the last one's
export function breathAt(t) {
  const n = Math.floor(t / PERIOD), u = t - PERIOD * n, top = 1.7 + 0.12 * own(n, 1), end = 4 + 0.2 * own(n, 2);
  return { lift: (0.9 + 0.1 * own(n, 3)) * (u < top ? S(0, top, u) : 1 - S(top, end, u)), sway: 0.68 * Math.sin((2 * Math.PI * t) / 8.8) + 0.22 * Math.sin((2 * Math.PI * t) / 14.3) };
}

const WGSL = /* wgsl */ `
struct U { size: vec4u, box: vec4f, by: vec4f, }   // size: the picture's W H, the canvas's W H; box: her box's first pixel; by: her rise and her widening (px), how much of the ponytail goes along, its sway (px)
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var img: texture_2d<f32>;
@group(0) @binding(2) var her: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
fn herAt(q: vec2f) -> vec2f {   // is the picture's pixel q hers: her body, what hangs from her head (between the mattes' pixels)
  let n = vec2i(textureDimensions(her)) - 1; let g = q - u.box.xy; let i = floor(g); let t = g - i; let a = vec2i(i); let o = vec2i(0);
  return mix(mix(textureLoad(her, clamp(a, o, n), 0), textureLoad(her, clamp(a + vec2i(1, 0), o, n), 0), t.x),
             mix(textureLoad(her, clamp(a + vec2i(0, 1), o, n), 0), textureLoad(her, clamp(a + vec2i(1, 1), o, n), 0), t.x), t.y).xy;
}
fn moved(q: vec2f) -> vec2f {   // how far the picture has moved at its pixel q
  let still = (1.0 - smoothstep(770.0, 893.0, q.y)) * (1.0 - smoothstep(1140.0, 1195.0, q.x) * smoothstep(770.0, 800.0, q.y));   // the chair before her; her knee and the end of her arm
  let head = 0.7 + 0.3 * smoothstep(620.0, 700.0, q.y); let back = smoothstep(660.0, 720.0, q.y) * clamp((q.x - 1068.0) / 114.0, -1.0, 1.0);
  let b = vec2f(u.by.y * back, -u.by.x * head) * still; let s = vec2f(u.by.w * smoothstep(560.0, 760.0, q.y) * (1.0 - smoothstep(820.0, 900.0, q.y)), 0.0);
  let here = herAt(q); let there = herAt(q - b); let sway = max(here.y, herAt(q - b - s).y);   // hers, or she comes over it
  let body = max(here.x, there.x); return b * mix(body, max(body, max(here.y, there.y)), u.by.z) + s * sway;
}
fn lan(x: f32) -> f32 {
  let a = abs(x); if (a < 1e-4) { return 1.0; } if (a >= 3.0) { return 0.0; }
  let p = 3.14159265 * a; return 3.0 * sin(p) * sin(p / 3.0) / (p * p);
}
struct Taps { first: i32, w: array<f32, 7>, }
fn taps(o: u32, W: u32, C: u32, s: f32) -> Taps {   // the canvas pixel o covers [o W / C, (o + 1) W / C) of the picture: at most two of its pixels, each taken s px back
  let w0 = f32(C - (o * W) % C) / f32(W); let c = f32((o * W) / C) - s; let j = floor(c); let f = c - j;
  var l: array<f32, 6>; var sum = 0.0;
  for (var n = 0; n < 6; n++) { l[n] = lan(f + 2.0 - f32(n)); sum += l[n]; }
  var t: Taps; t.first = i32(j) - 2;
  for (var n = 0; n < 7; n++) { var v = 0.0; if (n < 6) { v = w0 * l[n]; } if (n > 0) { v += (1.0 - w0) * l[n - 1]; } t.w[n] = v / sum; }
  return t;
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let o = vec2u(pos.xy); let d = moved((vec2f(o) + 0.5) * vec2f(u.size.xy) / vec2f(u.size.zw) - 0.5);
  if (abs(d.x) + abs(d.y) < 0.004) { discard; }
  var x = taps(o.x, u.size.x, u.size.z, d.x); var y = taps(o.y, u.size.y, u.size.w, d.y); let last = vec2i(u.size.xy) - 1; var sum = vec3f(0.0);
  for (var j = 0; j < 7; j++) {
    var row = vec3f(0.0);
    for (var i = 0; i < 7; i++) { row += x.w[i] * textureLoad(img, clamp(vec2i(x.first + i, y.first + j), vec2i(0), last), 0).xyz; }
    sum += y.w[j] * row;
  }
  return vec4f(clamp(sum, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

export async function createBreath(device, { format, width, height, srcW, srcH, errors }) {
  if (srcW * 15 > width * 16 || srcH * 15 > height * 16) throw new Error("WE: a canvas pixel covers more than two of the picture's");
  const F = FIELD, packed = Uint8Array.from(atob(F.data), (c) => c.charCodeAt(0)), px = F.nx * F.ny;
  const flat = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()), bytes = new Uint8Array(2 * px);
  if (flat.length !== 2 * px) throw new Error("WE: the mattes' size"); for (let i = 0; i < px; i++) { bytes[2 * i] = flat[i]; bytes[2 * i + 1] = flat[px + i]; }
  const module = device.createShaderModule({ code: WGSL, label: "we_breath" });
  for (const m of (await module.getCompilationInfo()).messages) if (m.type === "error") errors.push({ source: "compilation", pass: "we_breath", message: m.message, line: m.lineNum });
  const seen = { visibility: GPUShaderStage.FRAGMENT }, tex = { sampleType: "unfilterable-float", viewDimension: "2d" };
  const bgl = device.createBindGroupLayout({ label: "we_breath", entries: [{ binding: 0, ...seen, buffer: { type: "uniform" } }, { binding: 1, ...seen, texture: tex }, { binding: 2, ...seen, texture: tex }] });
  const pipeline = await device.createRenderPipelineAsync({ label: "we_breath", layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }), vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format }] }, primitive: { topology: "triangle-list" } });
  const her = device.createTexture({ size: [F.nx, F.ny], format: "rg8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "we_breath-her" });
  device.queue.writeTexture({ texture: her }, bytes, { bytesPerRow: F.nx * 2 }, [F.nx, F.ny]);
  const ubuf = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "we_breath-u" }), U = new Float32Array(12);
  new Uint32Array(U.buffer, 0, 4).set([srcW, srcH, width, height]); U.set([F.x, F.y], 4);
  const x0 = Math.floor((F.x * width) / srcW), y0 = Math.floor((F.y * height) / srcH), x1 = Math.ceil(((F.x + F.nx) * width) / srcW), y1 = Math.ceil(((F.y + F.ny) * height) / srcH);
  let bound = null, bind = null, was = null, all = 1, tail = 1, drawn = [0, 0, 0, 0], next = drawn;   // px, but the third: how much of the ponytail goes along, 0 .. 1
  return {
    // the breath at t (seconds since 1970) for the next picture; home: the ponytail hangs in its place (else its own part goes quietly away, and comes back quietly).
    // true when it has moved by a sixteenth of a pixel since the last picture: worth another one
    step(t, home = true) {
      const dt = was === null ? 0 : Math.min(0.1, Math.max(0, t - was)); was = t;
      all = Math.min(1, all + dt / 2.5); tail = home ? Math.min(1, tail + dt / 2.5) : Math.max(0, tail - dt / 0.3);
      const b = breathAt(t), k = S(0, 1, all), kt = S(0, 1, tail);
      next = [2 * b.lift * k, 0.84 * b.lift * k, kt, b.sway * k * kt];
      return next.some((v, i) => Math.abs(v - drawn[i]) >= 1 / 16);
    },
    hold() { next = [0, 0, 0, 0]; all = 0; },   // the still mode's picture: no breath; the first one after it comes quietly
    draw(rp, img) {   // in the present pass, after its own triangle
      drawn = next; if (!next[0] && !next[3]) return;
      if (bound !== img) { bind = device.createBindGroup({ label: "we_breath", layout: bgl, entries: [{ binding: 0, resource: { buffer: ubuf } }, { binding: 1, resource: img.createView() }, { binding: 2, resource: her.createView() }] }); bound = img; }
      U.set(next, 8); device.queue.writeBuffer(ubuf, 0, U);
      rp.setPipeline(pipeline); rp.setBindGroup(0, bind); rp.setScissorRect(x0, y0, x1 - x0, y1 - y0); rp.draw(3);
    },
    beat(home = true) { return this.step((performance.timeOrigin + performance.now()) / 1000, home); },   // the page's clock: the same in both pages
    get by() { return next.slice(); },
  };
}
