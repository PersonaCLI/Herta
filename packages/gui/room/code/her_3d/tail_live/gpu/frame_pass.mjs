// JOB L3c, unit DA, step 2: THE FRAME PASS (own code). One render pass over 2048 x 1152:
//   lin = w0 sun + w1 sky + w2 lamp + w3 screen + w4 ceiling      (float32, in this order, as the stored frame's sum)
//   out = the view transform's 3D table at lin (da_frame/view.json: log2 shaper over [LO, HI], N^3 nodes, tetrahedral
//         interpolation), then the 8-bit code q = floor(clamp(out, 0, 1) * 255 + 0.5) (the renderer's rounding when it   // VK: a tool's name taken out (VK6)
//         saves an 8-bit PNG), written as q / 255 into an rgba8unorm target (an exact code).
// The five groups are rgba32float 2D textures (the stored float32 RGB padded to four channels; float32 needs no
// filtering here: every texel is read at its own pixel with textureLoad). The table is an rgba32float 3D texture
// (x = r node, y = g node, z = b node), also read with textureLoad (eight loads, no filtering).
// All 1 = the frame; lamp 0 = lamp off. DB composes its strands into the same linear sum before the table (it can
// call wgslViewTransform itself).
export const FRAME_PASS_VERSION = "l3c-frame-pass-1";
export const GROUPS = ["sun", "sky", "lamp", "screen", "ceiling"];

// WGSL: the shaper + tetrahedral table lookup; `lut` is a texture_3d<f32>, vt = (LO, HI, N, 0)
export const WGSL_VIEW_TRANSFORM = /* wgsl */ `
fn vt_node(i: vec3i) -> vec3f { return textureLoad(lut, i, 0).xyz; }
fn view_transform(lin: vec3f, vt: vec4f) -> vec3f {
  let lo = vt.x;
  let hi = vt.y;
  let n = i32(vt.z);
  let lg = clamp(log2(max(lin, vec3f(exp2(lo)))), vec3f(lo), vec3f(hi));
  let p = (lg - vec3f(lo)) / (hi - lo) * f32(n - 1);
  let i0 = clamp(vec3i(floor(p)), vec3i(0), vec3i(n - 2));
  let f = p - vec3f(i0);
  let c000 = vt_node(i0);
  let c111 = vt_node(i0 + vec3i(1, 1, 1));
  var o: vec3f;
  if (f.x >= f.y) {
    if (f.y >= f.z) {
      let a = vt_node(i0 + vec3i(1, 0, 0)); let b = vt_node(i0 + vec3i(1, 1, 0));
      o = c000 + f.x * (a - c000) + f.y * (b - a) + f.z * (c111 - b);
    } else if (f.x >= f.z) {
      let a = vt_node(i0 + vec3i(1, 0, 0)); let b = vt_node(i0 + vec3i(1, 0, 1));
      o = c000 + f.x * (a - c000) + f.z * (b - a) + f.y * (c111 - b);
    } else {
      let a = vt_node(i0 + vec3i(0, 0, 1)); let b = vt_node(i0 + vec3i(1, 0, 1));
      o = c000 + f.z * (a - c000) + f.x * (b - a) + f.y * (c111 - b);
    }
  } else {
    if (f.z > f.y) {
      let a = vt_node(i0 + vec3i(0, 0, 1)); let b = vt_node(i0 + vec3i(0, 1, 1));
      o = c000 + f.z * (a - c000) + f.y * (b - a) + f.x * (c111 - b);
    } else if (f.z > f.x) {
      let a = vt_node(i0 + vec3i(0, 1, 0)); let b = vt_node(i0 + vec3i(0, 1, 1));
      o = c000 + f.y * (a - c000) + f.z * (b - a) + f.x * (c111 - b);
    } else {
      let a = vt_node(i0 + vec3i(0, 1, 0)); let b = vt_node(i0 + vec3i(1, 1, 0));
      o = c000 + f.y * (a - c000) + f.x * (b - a) + f.z * (c111 - b);
    }
  }
  return o;
}
fn code8(o: vec3f) -> vec3f { return floor(clamp(o, vec3f(0.0), vec3f(1.0)) * 255.0 + vec3f(0.5)) / 255.0; }
`;

const WGSL = /* wgsl */ `
struct FU { w: vec4f, w4: vec4f, vt: vec4f, }   // w = (sun, sky, lamp, screen), w4.x = ceiling; vt = (LO, HI, N, 0)
@group(0) @binding(0) var<uniform> fu: FU;
@group(0) @binding(1) var lut: texture_3d<f32>;
@group(0) @binding(2) var g_sun: texture_2d<f32>;
@group(0) @binding(3) var g_sky: texture_2d<f32>;
@group(0) @binding(4) var g_lamp: texture_2d<f32>;
@group(0) @binding(5) var g_screen: texture_2d<f32>;
@group(0) @binding(6) var g_ceiling: texture_2d<f32>;
${WGSL_VIEW_TRANSFORM}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
  let y = f32(i & 2u) * 2.0 - 1.0;
  return vec4f(x, y, 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let q = vec2i(pos.xy);
  var lin = textureLoad(g_sun, q, 0).xyz * fu.w.x;
  lin = lin + textureLoad(g_sky, q, 0).xyz * fu.w.y;
  lin = lin + textureLoad(g_lamp, q, 0).xyz * fu.w.z;
  lin = lin + textureLoad(g_screen, q, 0).xyz * fu.w.w;
  lin = lin + textureLoad(g_ceiling, q, 0).xyz * fu.w4.x;
  return vec4f(code8(view_transform(lin, fu.vt)), 1.0);
}
`;

// lutNpy: { shape [N, N, N, 3] (axes b, g, r), data Float32Array } -> rgba32float 3D texture
export function createLutTexture(device, lutNpy) {
  const N = lutNpy.shape[0];
  if (lutNpy.dtype !== "float32" || lutNpy.shape.join(",") !== `${N},${N},${N},3`) throw new Error(`table: expected float32 (N, N, N, 3), got ${lutNpy.dtype} ${lutNpy.shape}`);
  const n = N * N * N;
  const rgba = new Float32Array(n * 4);
  const s = lutNpy.data;
  for (let i = 0; i < n; i++) {
    rgba[4 * i] = s[3 * i];
    rgba[4 * i + 1] = s[3 * i + 1];
    rgba[4 * i + 2] = s[3 * i + 2];
    rgba[4 * i + 3] = 1;
  }
  const tex = device.createTexture({ size: [N, N, N], dimension: "3d", format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: `view-lut-${N}` });
  device.queue.writeTexture({ texture: tex }, rgba, { bytesPerRow: N * 16, rowsPerImage: N }, [N, N, N]);
  return { tex, N, bytes: n * 16 };
}

export async function createFramePass(device, { lut, lo, hi, errors = [] }) {
  device.pushErrorScope("validation");
  const module = device.createShaderModule({ code: WGSL, label: "da_frame" });
  const ci = await module.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: "da_frame", message: m.message, line: m.lineNum });
  const tex2 = { sampleType: "unfilterable-float", viewDimension: "2d" };
  const bgl = device.createBindGroupLayout({
    label: "da_frame-bgl",
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float", viewDimension: "3d" } },
      ...GROUPS.map((_, i) => ({ binding: 2 + i, visibility: GPUShaderStage.FRAGMENT, texture: tex2 })),
    ],
  });
  const pipeline = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "da_frame",
    layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
    vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint: "fs", targets: [{ format: "rgba8unorm" }] },
    primitive: { topology: "triangle-list" },
  });
  const ubuf = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "da_frame-u" });
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope:validation", pass: "da_frame", message: String(e.message) });
  const lutView = lut.tex.createView({ dimension: "3d" });
  let bind = null;
  let bound = null;
  return {
    errors,
    code: WGSL,
    // writes the weights (call outside an open pass); w = [sun, sky, lamp, screen, ceiling]
    setWeights(w) {
      device.queue.writeBuffer(ubuf, 0, new Float32Array([w[0], w[1], w[2], w[3], w[4], 0, 0, 0, lo, hi, lut.N, 0]));
    },
    // groups: { sun: GPUTexture, ... }; out: GPUTexture rgba8unorm 2048 x 1152
    encode(enc, groups, out, label = "da_frame") {
      if (bound !== groups) {
        bind = device.createBindGroup({
          label: "da_frame-bg",
          layout: bgl,
          entries: [{ binding: 0, resource: { buffer: ubuf } }, { binding: 1, resource: lutView }, ...GROUPS.map((g, i) => ({ binding: 2 + i, resource: groups[g].createView() }))],
        });
        bound = groups;
      }
      const rp = enc.beginRenderPass({ label, colorAttachments: [{ view: out.createView(), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" }] });
      rp.setPipeline(pipeline);
      rp.setBindGroup(0, bind);
      rp.draw(3);
      rp.end();
    },
  };
}
