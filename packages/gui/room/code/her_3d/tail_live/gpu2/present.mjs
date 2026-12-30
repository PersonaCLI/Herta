// JOB L3c, unit DA: THE PRESENT PASS (own code, after the pattern of Stage 2's fast/frame/present.mjs: the same area
// average and the same exact integer rounding, but this frame's channel order R, G, B; Stage 2's colour path is not used).
// The measured picture is the 2048 x 1152 8-bit target; this pass scales it into a <canvas> of at most 1920 x 1080 by an
// area average of the 8-bit codes:
//   canvas px (ox, oy) covers [ox W, (ox + 1) W) x [oy H, (oy + 1) H) in units of 1/CW, 1/CH; source px (kx, ky) covers
//   [kx CW, (kx + 1) CW) x [ky CH, (ky + 1) CH); acc = sum code x overlap_x x overlap_y (integers);
//   out = floor((2 acc + W H) / (2 W H)), written as out / 255.
// For 2048 x 1152 -> 1920 x 1080 every canvas px reads at most 2 x 2 source px; 32-bit unsigned arithmetic is exact.
import { createBreath } from "../we_breath/breath.mjs";   // WE: breath: true draws her box a second time in the same pass (we_breath/breath.mjs)
export const PRESENT_VERSION = "l3c-present-1";

const WGSL = /* wgsl */ `
struct PU { src: vec4u, }
@group(0) @binding(0) var<uniform> pu: PU;
@group(0) @binding(1) var img: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
  let y = f32(i & 2u) * 2.0 - 1.0;
  return vec4f(x, y, 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let W = pu.src.x; let H = pu.src.y; let CW = pu.src.z; let CH = pu.src.w;
  let o = vec2u(pos.xy);
  let ax0 = o.x * W; let ax1 = ax0 + W; let ay0 = o.y * H; let ay1 = ay0 + H;
  var acc = vec3u(0u);
  for (var ky = ay0 / CH; ky <= (ay1 - 1u) / CH; ky = ky + 1u) {
    let wy = min(ay1, (ky + 1u) * CH) - max(ay0, ky * CH);
    for (var kx = ax0 / CW; kx <= (ax1 - 1u) / CW; kx = kx + 1u) {
      let wx = min(ax1, (kx + 1u) * CW) - max(ax0, kx * CW);
      let c = vec3u(round(textureLoad(img, vec2u(kx, ky), 0).xyz * 255.0));
      acc = acc + c * (wx * wy);
    }
  }
  let D = W * H;
  let q = (2u * acc + vec3u(D)) / (2u * D);
  return vec4f(vec3f(q) / 255.0, 1.0);
}
`;

export async function createPresenter(device, { width = 1920, height = 1080, srcW = 2048, srcH = 1152, errors = [], breath = false } = {}) {
  if (width > 1920 || height > 1080) throw new Error(`present: ${width} x ${height} is over 1920 x 1080`);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.style.cssText = "display:block;width:480px;height:270px;";
  document.body.appendChild(canvas);
  const cx = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  cx.configure({ device, format, alphaMode: "opaque", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  device.pushErrorScope("validation");
  const module = device.createShaderModule({ code: WGSL, label: "da_present" });
  const ci = await module.getCompilationInfo();
  for (const m of ci.messages) if (m.type === "error") errors.push({ source: "compilation", pass: "da_present", message: m.message, line: m.lineNum });
  const bgl = device.createBindGroupLayout({
    label: "da_present-bgl",
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float", viewDimension: "2d" } },
    ],
  });
  const pipeline = await device.createRenderPipelineAsync({   // VK: async (VK1)
    label: "da_present",
    layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
    vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint: "fs", targets: [{ format }] },
    primitive: { topology: "triangle-list" },
  });
  const ubuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "da_present-u" });
  device.queue.writeBuffer(ubuf, 0, new Uint32Array([srcW, srcH, width, height]));
  const BR = breath ? await createBreath(device, { format, width, height, srcW, srcH, errors }) : null;   // WE
  const e = await device.popErrorScope();
  if (e) errors.push({ source: "popErrorScope:validation", pass: "da_present", message: String(e.message) });
  let bound = null;
  let bind = null;
  function encode(enc, img) {
    if (bound !== img) {
      bind = device.createBindGroup({ label: "da_present-bg", layout: bgl, entries: [{ binding: 0, resource: { buffer: ubuf } }, { binding: 1, resource: img.createView() }] });
      bound = img;
    }
    const tex = cx.getCurrentTexture();
    const rp = enc.beginRenderPass({ label: "da_present", colorAttachments: [{ view: tex.createView(), loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" }] });
    rp.setPipeline(pipeline);
    rp.setBindGroup(0, bind);
    rp.draw(3);
    if (BR) BR.draw(rp, img);   // WE
    rp.end();
    return tex;
  }
  // present, and copy what the canvas holds into a buffer; after submit, await read() -> Uint8Array (CH x CW x 3, R G B)
  function encodeWithCheck(enc, img) {
    const tex = encode(enc, img);
    const bpr = Math.ceil((width * 4) / 256) * 256;
    const buf = device.createBuffer({ size: bpr * height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "da_present-check" });
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr, rowsPerImage: height }, [width, height]);
    return async () => {
      await buf.mapAsync(GPUMapMode.READ);
      const src = new Uint8Array(buf.getMappedRange());
      const out = new Uint8Array(width * height * 3);
      const bgra = format === "bgra8unorm";
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const s = y * bpr + 4 * x;
          const d = 3 * (y * width + x);
          out[d] = bgra ? src[s + 2] : src[s];
          out[d + 1] = src[s + 1];
          out[d + 2] = bgra ? src[s] : src[s + 2];
        }
      }
      buf.unmap();
      buf.destroy();
      return out;
    };
  }
  return { canvas, format, width, height, encode, encodeWithCheck, bytes: width * height * 4, breath: BR };   // WE: breath
}
