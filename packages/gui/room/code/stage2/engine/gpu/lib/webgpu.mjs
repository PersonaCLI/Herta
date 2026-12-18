// Stage 2 round 2a, part H: the WebGPU side of the thin backend layer (see backend.mjs for the shared API).
import { FORMATS, fmt, formatFor, padTo4, dropChannels, FAMILY_ARR, FAMILY_DTYPE, DTYPE_FAMILY } from "./formats.mjs";
import { imageDims } from "./npy.mjs";
import { layoutUniforms, packUniforms } from "./uniforms.mjs";
import { vkDeviceRequest } from "/live/vk_ready/vk_gpu.mjs";   // VK: the device request by form (VK3)

export const WGSL_VS = /* wgsl */ `
@vertex fn vs_fullscreen(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let x = f32((vi << 1u) & 2u) * 2.0 - 1.0;
  let y = f32(vi & 2u) * 2.0 - 1.0;
  return vec4f(x, y, 0.0, 1.0);
}
`;

const OPTIONAL_FEATURES = ["timestamp-query", "float32-filterable", "float32-blendable", "shader-f16", "rg11b10ufloat-renderable", "bgra8unorm-storage"];
const RAISED_LIMITS = ["maxBufferSize", "maxStorageBufferBindingSize", "maxColorAttachmentBytesPerSample", "maxColorAttachments", "maxTextureDimension2D", "maxComputeWorkgroupStorageSize", "maxStorageBuffersPerShaderStage"];
const TS_PAIRS = 256;

export async function createWebGPU(opts = {}) {
  const t0 = performance.now();
  if (!navigator.gpu) throw new Error("navigator.gpu missing (WebGPU not available)");
  const powerPreference = opts.gpu === "high" ? "high-performance" : "low-power";
  const adapter = await navigator.gpu.requestAdapter({ powerPreference });
  if (!adapter) throw new Error(`requestAdapter(${powerPreference}) returned null`);
  const ai = adapter.info || {};
  const offered = [...adapter.features].sort();
  const REQ = await vkDeviceRequest(adapter, opts, OPTIONAL_FEATURES, RAISED_LIMITS);   // VK: was every optional feature and seven limits at the adapter's maximum, for every device
  const enable = REQ.requiredFeatures, requiredLimits = REQ.requiredLimits;   // VK
  const device = await adapter.requestDevice({ requiredFeatures: enable, requiredLimits, label: "s2-gpu-runner" });
  try { device.__vkForm = REQ.form; } catch {}   // VK: for the recorder's usage measure

  const errors = [];
  const warnings = [];
  const lossEvents = [];
  const validate = opts.validate !== false;
  device.addEventListener("uncapturederror", (e) => {
    errors.push({ source: "uncapturederror", type: e.error?.constructor?.name, message: String(e.error?.message) });
  });
  let lostResolve;
  const lostSeen = new Promise((r) => (lostResolve = r));
  device.lost.then((info) => {
    lossEvents.push({ source: "device.lost", reason: info.reason, message: info.message, t_ms: performance.now() });
    lostResolve(info);
  });

  const adapterInfo = {};
  for (const k of ["vendor", "architecture", "device", "description", "subgroupMinSize", "subgroupMaxSize", "isFallbackAdapter", "driver", "backend", "type", "d3dShaderModel", "vkDriverVersion", "powerPreference"]) {
    try {
      if (ai[k] !== undefined) adapterInfo[k] = ai[k];
    } catch {}
  }
  const info = {
    api: "webgpu",
    requested: powerPreference,
    ...adapterInfo,
    featuresOffered: offered,
    featuresEnabled: enable,
    limits: Object.fromEntries(RAISED_LIMITS.map((k) => [k, device.limits[k]])),
    vkRequest: { how: REQ.how, form: REQ.form, requiredFeatures: enable, requiredLimits },   // VK
    wgslLanguageFeatures: navigator.gpu.wgslLanguageFeatures ? [...navigator.gpu.wgslLanguageFeatures].sort() : null,
  };
  const hasTs = enable.includes("timestamp-query");
  const caps = {
    timestamps: hasTs ? "timestamp-query (render pass timestampWrites)" : "none (timestamp-query not offered)",
    timestampQuery: hasTs,
    float32Filterable: enable.includes("float32-filterable"),
    float32Blendable: enable.includes("float32-blendable"),
    fp16Target: "rgba16float (core, renderable and blendable)",
  };

  let qs = null;
  let qResolve = null;
  let tsUsed = 0;
  const tsLabels = [];
  if (hasTs) {
    qs = device.createQuerySet({ type: "timestamp", count: 2 * TS_PAIRS, label: "runner-ts" });
    qResolve = device.createBuffer({ size: 16 * TS_PAIRS, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  }

  function pushScopes() {
    device.pushErrorScope("validation");
    device.pushErrorScope("out-of-memory");
    device.pushErrorScope("internal");
  }
  async function popScopes(where) {
    const got = [];
    for (const kind of ["internal", "out-of-memory", "validation"]) {
      const e = await device.popErrorScope();
      if (e) got.push({ source: `popErrorScope:${kind}`, where, type: e.constructor?.name, message: String(e.message) });
    }
    errors.push(...got);
    return got;
  }

  function createTexture({ width, height, format = "rgba32float", label = "", storage = false }) {
    const f = fmt(format);
    let usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
    if (storage) usage |= GPUTextureUsage.STORAGE_BINDING;
    const gpu = device.createTexture({ size: [width, height], format, usage, label });
    return { kind: "tex", w: width, h: height, format, family: f.family, channels: f.channels, logicalChannels: f.channels, npyShape: null, label, gpu };
  }

  function upload(tex, data) {
    const f = fmt(tex.format);
    const want = tex.w * tex.h * f.channels;
    if (data.length !== want) throw new Error(`upload ${tex.label}: ${data.length} values, texture needs ${want}`);
    device.queue.writeTexture({ texture: tex.gpu }, data, { bytesPerRow: tex.w * f.bpt, rowsPerImage: tex.h }, [tex.w, tex.h]);
  }

  function textureFromNpy(npy, { label = "", format } = {}) {
    const { h, w, c } = imageDims(npy.shape);
    const family = DTYPE_FAMILY[npy.dtype];
    if (!family) throw new Error(`textureFromNpy: dtype ${npy.dtype} not supported (float32, float16, uint8)`);
    const name = format || formatFor(family, c);
    const tex = createTexture({ width: w, height: h, format: name, label });
    tex.logicalChannels = c;
    tex.npyShape = npy.shape.slice();
    upload(tex, padTo4(npy.data, c, FAMILY_ARR[family]));
    return tex;
  }

  async function readTexture(tex, { channels } = {}) {
    const f = fmt(tex.format);
    const tight = tex.w * f.bpt;
    const bytesPerRow = Math.ceil(tight / 256) * 256;
    const buf = device.createBuffer({ size: bytesPerRow * tex.h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "readback" });
    if (validate) pushScopes();
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex.gpu }, { buffer: buf, bytesPerRow, rowsPerImage: tex.h }, [tex.w, tex.h]);
    device.queue.submit([enc.finish()]);
    if (validate) await popScopes(`readTexture:${tex.label}`);
    await buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buf.getMappedRange());
    const out = new Uint8Array(tight * tex.h);
    for (let y = 0; y < tex.h; y++) out.set(src.subarray(y * bytesPerRow, y * bytesPerRow + tight), y * tight);
    buf.unmap();
    buf.destroy();
    const Arr = FAMILY_ARR[f.family];
    const all = new Arr(out.buffer);
    const c = channels || tex.logicalChannels;
    const data = dropChannels(all, f.channels, c, Arr);
    const shape = tex.npyShape && c === tex.logicalChannels ? tex.npyShape.slice() : c === 1 ? [tex.h, tex.w] : [tex.h, tex.w, c];
    return { dtype: FAMILY_DTYPE[f.family], shape, data };
  }

  // spec: { wgsl, inputs: [names], outputs: [formats], uniforms: schema, raw: false, blend: null }
  // The generated header declares struct U + "@group(0) @binding(0) var<uniform> u: U;" and one
  // "@group(0) @binding(i+1) var <name>: texture_2d<f32>;" per input; the user code defines
  // "@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f" (or an output struct for several targets).
  // With raw: true the user's code is used as it stands (it must still define vs_fullscreen-compatible "fs").
  async function createPass(name, spec) {
    const layout = layoutUniforms(spec.uniforms || []);
    const inputs = spec.inputs || [];
    const outputs = (spec.outputs || ["rgba32float"]).map((o) => (typeof o === "string" ? { format: o } : o));
    const header =
      layout.wgslDecl +
      "@group(0) @binding(0) var<uniform> u: U;\n" +
      inputs.map((n, i) => `@group(0) @binding(${i + 1}) var ${n}: texture_2d<f32>;\n`).join("");
    const code = spec.raw ? spec.wgsl : header + WGSL_VS + spec.wgsl;
    const passErrors = [];
    pushScopes();
    const module = device.createShaderModule({ code, label: name });
    const ci = await module.getCompilationInfo();
    for (const m of ci.messages) {
      const rec = { source: "compilation", pass: name, type: m.type, message: m.message, line: m.lineNum, col: m.linePos };
      if (m.type === "error") {
        errors.push(rec);
        passErrors.push(rec);
      } else warnings.push(rec);
    }
    const bgl = device.createBindGroupLayout({
      label: `${name}-bgl`,
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
        ...inputs.map((_, i) => ({ binding: i + 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float", viewDimension: "2d" } })),
      ],
    });
    const pipeline = await device.createRenderPipelineAsync({   // VK: async (VK1)
      label: name,
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      vertex: { module, entryPoint: "vs_fullscreen" },
      fragment: { module, entryPoint: "fs", targets: outputs.map((o) => ({ format: o.format, blend: o.blend || undefined })) },
      primitive: { topology: "triangle-list" },
    });
    passErrors.push(...(await popScopes(`createPass:${name}`)));
    const ubuf = device.createBuffer({ size: layout.size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: `${name}-u` });
    return { name, backend: "webgpu", ok: passErrors.length === 0, errors: passErrors, layout, inputs, outputs, code, gpu: { module, bgl, pipeline, ubuf } };
  }

  // run: { inputs: {name: tex}, outputs: [tex] | tex, uniforms: {...}, timer: "label", clear: [r,g,b,a], load: false }
  // (load: true keeps the targets' contents, for blending; otherwise they are cleared to `clear` or 0)
  async function runPass(pass, run = {}) {
    const outs = Array.isArray(run.outputs) ? run.outputs : [run.outputs];
    if (!outs[0]) throw new Error(`runPass ${pass.name}: no output texture`);
    for (const n of pass.inputs) if (!run.inputs || !run.inputs[n]) throw new Error(`runPass ${pass.name}: input ${n} missing`);
    if (validate) pushScopes();
    device.queue.writeBuffer(pass.gpu.ubuf, 0, packUniforms(pass.layout, run.uniforms));
    const bind = device.createBindGroup({
      layout: pass.gpu.bgl,
      entries: [{ binding: 0, resource: { buffer: pass.gpu.ubuf } }, ...pass.inputs.map((n, i) => ({ binding: i + 1, resource: run.inputs[n].gpu.createView() }))],
    });
    const enc = device.createCommandEncoder({ label: pass.name });
    let slot = -1;
    if (run.timer && hasTs) {
      if (tsUsed < TS_PAIRS) {
        slot = tsUsed++;
        tsLabels.push(run.timer);
      } else warnings.push({ source: "timestamps", message: `more than ${TS_PAIRS} timed passes before readTimings(); ${run.timer} not timed` });
    }
    const rp = enc.beginRenderPass({
      label: pass.name,
      colorAttachments: outs.map((t) => ({ view: t.gpu.createView(), loadOp: run.load ? "load" : "clear", clearValue: run.clear || [0, 0, 0, 0], storeOp: "store" })),
      timestampWrites: slot >= 0 ? { querySet: qs, beginningOfPassWriteIndex: 2 * slot, endOfPassWriteIndex: 2 * slot + 1 } : undefined,
    });
    rp.setPipeline(pass.gpu.pipeline);
    rp.setBindGroup(0, bind);
    rp.draw(3);
    rp.end();
    device.queue.submit([enc.finish()]);
    if (validate) return popScopes(`runPass:${pass.name}`);
    return [];
  }

  async function readTimings() {
    if (!hasTs || tsUsed === 0) return [];
    const n = tsUsed;
    const rb = device.createBuffer({ size: 16 * n, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.resolveQuerySet(qs, 0, 2 * n, qResolve, 0);
    enc.copyBufferToBuffer(qResolve, 0, rb, 0, 16 * n);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const t = new BigInt64Array(rb.getMappedRange());
    const out = [];
    for (let i = 0; i < n; i++) out.push({ label: tsLabels[i], ns: Number(t[2 * i + 1] - t[2 * i]) });
    rb.unmap();
    rb.destroy();
    tsUsed = 0;
    tsLabels.length = 0;
    return out;
  }

  async function finish() {
    await device.queue.onSubmittedWorkDone();
  }

  async function forceLoss(timeoutMs = 5000) {
    device.destroy();
    const info = await Promise.race([lostSeen, new Promise((r) => setTimeout(() => r(null), timeoutMs))]);
    return info ? { reason: info.reason, message: info.message } : null;
  }

  function summary() {
    return { kind: "webgpu", info, caps, errors: errors.slice(), warnings: warnings.slice(), lossEvents: lossEvents.slice(), createMs: +(performance.now() - t0).toFixed(1) };
  }

  return {
    kind: "webgpu",
    info,
    caps,
    errors,
    warnings,
    lossEvents,
    validate,
    createTexture,
    upload,
    textureFromNpy,
    readTexture,
    createPass,
    runPass,
    readTimings,
    finish,
    forceLoss,
    summary,
    destroyTexture: (t) => t.gpu.destroy(),
    raw: { adapter, device },
    formats: FORMATS,
  };
}
