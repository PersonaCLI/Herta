// Stage 2 round 2a, part H: the thin backend layer over WebGPU and WebGL2 that 2b and round 3 build on.
//
//   const be = await createBackend("webgpu" | "webgl2", { gpu: "low" | "high", validate: true })
//
// Same API on both backends:
//   be.kind, be.info (adapter / renderer, features or extensions, limits), be.caps (timestamps, fp16 target, ...)
//   be.createTexture({ width, height, format, label })      formats: r|rg|rgba x 32float|16float|8unorm (formats.mjs)
//   be.upload(tex, typedArray)                              tight rows, the format's channel count; f16 = Uint16Array bits
//   be.textureFromNpy(npy, { label, format })               npy float32 / float16 / uint8, (h,w) or (h,w,c), c = 1..4
//   await be.readTexture(tex, { channels })                 -> { dtype, shape, data } exact bytes (npy-ready)
//   await be.createPass(name, { wgsl, glsl, inputs, outputs, uniforms, raw })   -> pass (pass.ok, pass.errors)
//   await be.runPass(pass, { inputs: { name: tex }, outputs: [tex], uniforms: {...}, timer: "label", clear })
//   await be.readTimings()                                  -> [{ label, ns }] of the passes run with a timer label
//   await be.finish()                                       GPU idle (WebGPU onSubmittedWorkDone / gl.finish)
//   await be.forceLoss()                                    device.destroy() / WEBGL_lose_context; resolves on the event
//   be.errors / be.warnings / be.lossEvents                 everything captured (see below); be.summary() for reports
//   be.raw                                                  { adapter, device } or { gl, canvas, ext } for custom pipelines
//
// Coordinates: pixel (x, y) is texel (x, y) of every texture, y = the npy row index, on both backends; WGSL reads
// vec2i(pos.xy) from @builtin(position), GLSL ivec2(gl_FragCoord.xy). Nothing is flipped anywhere.
// Shader conventions: one fullscreen triangle per pass (vertex shader provided: WGSL "vs_fullscreen"); the fragment
// entry is "fs" (WGSL) / main (GLSL); inputs are texture_2d<f32> / highp sampler2D read with textureLoad / texelFetch at
// mip 0; the uniform block is u.<name> on both (uniforms.mjs).
// Errors captured: WebGPU uncapturederror + push/popErrorScope (validation, out-of-memory, internal) around every
// pass creation, run and readback + getCompilationInfo errors (warnings kept apart); WebGL2 gl.getError after every
// call that can fail, shader compile and program link logs, framebuffer status, the driver's std140 offsets.
// Loss: device.lost / webglcontextlost (+ restored) go to be.lossEvents.
// validate: false skips the per-pass scopes and getError calls (for timing runs); uncapturederror stays on.
import { createWebGPU } from "./webgpu.mjs";
import { createWebGL2 } from "./webgl2.mjs";

export async function createBackend(kind, opts = {}) {
  if (kind === "webgpu") return createWebGPU(opts);
  if (kind === "webgl2") return createWebGL2(opts);
  throw new Error(`unknown backend ${kind} (webgpu | webgl2)`);
}

export function errorCount(be) {
  return be.errors.length;
}
