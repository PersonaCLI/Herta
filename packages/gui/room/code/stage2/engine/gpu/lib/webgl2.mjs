// Stage 2 round 2a, part H: the WebGL2 side of the thin backend layer (see backend.mjs for the shared API).
// Float targets need EXT_color_buffer_float (required: creation fails without it). DITHER is off, pack/unpack
// alignment 1, every texture NEAREST + CLAMP_TO_EDGE (read with texelFetch only).
import { FORMATS, fmt, formatFor, padTo4, dropChannels, FAMILY_ARR, FAMILY_DTYPE, DTYPE_FAMILY } from "./formats.mjs";
import { imageDims } from "./npy.mjs";
import { layoutUniforms, packUniforms } from "./uniforms.mjs";
import { f32HalvesToBits } from "./f16.mjs";

export const GLSL_VS = `#version 300 es
void main() {
  float x = float((gl_VertexID << 1) & 2) * 2.0 - 1.0;
  float y = float(gl_VertexID & 2) * 2.0 - 1.0;
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;
const GLSL_PRELUDE = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n";
const ERR_NAMES = { 0x0500: "INVALID_ENUM", 0x0501: "INVALID_VALUE", 0x0502: "INVALID_OPERATION", 0x0505: "OUT_OF_MEMORY", 0x0506: "INVALID_FRAMEBUFFER_OPERATION", 0x9242: "CONTEXT_LOST_WEBGL" };

export async function createWebGL2(opts = {}) {
  const t0 = performance.now();
  const errors = [];
  const warnings = [];
  const lossEvents = [];
  const validate = opts.validate !== false;
  const powerPreference = opts.gpu === "high" ? "high-performance" : "low-power";
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  let lostResolve;
  let lostSeen = new Promise((r) => (lostResolve = r));
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lossEvents.push({ source: "webglcontextlost", statusMessage: e.statusMessage || "", t_ms: performance.now() });
    lostResolve(e);
  });
  canvas.addEventListener("webglcontextrestored", () => lossEvents.push({ source: "webglcontextrestored", t_ms: performance.now() }));
  canvas.addEventListener("webglcontextcreationerror", (e) => errors.push({ source: "webglcontextcreationerror", message: e.statusMessage || "" }));
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference,
    failIfMajorPerformanceCaveat: false,
  });
  if (!gl) throw new Error("webgl2 context unavailable");
  const supported = gl.getSupportedExtensions() || [];
  const ext = {
    cbf: gl.getExtension("EXT_color_buffer_float"),
    fblend: gl.getExtension("EXT_float_blend"),
    flinear: gl.getExtension("OES_texture_float_linear"),
    timer: gl.getExtension("EXT_disjoint_timer_query_webgl2"),
    lose: gl.getExtension("WEBGL_lose_context"),
    dbg: gl.getExtension("WEBGL_debug_renderer_info"),
  };
  if (!ext.cbf) throw new Error("EXT_color_buffer_float missing: float render targets are not available");
  gl.disable(gl.DITHER);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.CULL_FACE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
  const vao = gl.createVertexArray();
  const fbo = gl.createFramebuffer();
  const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  const hpi = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_INT);
  const info = {
    api: "webgl2",
    requested: powerPreference,
    vendor: ext.dbg ? gl.getParameter(ext.dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: ext.dbg ? gl.getParameter(ext.dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    version: gl.getParameter(gl.VERSION),
    glsl: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxDrawBuffers: gl.getParameter(gl.MAX_DRAW_BUFFERS),
    maxUniformBlockSize: gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE),
    fragmentHighFloat: hp ? { rangeMin: hp.rangeMin, rangeMax: hp.rangeMax, precision: hp.precision } : null,
    fragmentHighInt: hpi ? { rangeMin: hpi.rangeMin, rangeMax: hpi.rangeMax, precision: hpi.precision } : null,
    extensions: supported,
    enabled: Object.fromEntries(Object.entries(ext).map(([k, v]) => [k, !!v])),
  };
  const caps = {
    timestamps: ext.timer ? "EXT_disjoint_timer_query_webgl2 (TIME_ELAPSED_EXT per pass)" : "none (EXT_disjoint_timer_query_webgl2 not offered)",
    timerQuery: !!ext.timer,
    colorBufferFloat: true,
    floatBlend: !!ext.fblend,
    floatLinear: !!ext.flinear,
    loseContext: !!ext.lose,
    fp16Target: "RGBA16F via EXT_color_buffer_float",
  };

  function drain(where) {
    const got = [];
    for (let i = 0; i < 16; i++) {
      const e = gl.getError();
      if (e === gl.NO_ERROR) break;
      got.push({ source: "gl.getError", where, code: `0x${e.toString(16)}`, name: ERR_NAMES[e] || "?" });
      if (e === gl.CONTEXT_LOST_WEBGL) break;
    }
    errors.push(...got);
    return got;
  }

  function createTexture({ width, height, format = "rgba32float", label = "" }) {
    const f = fmt(format);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl[f.gl[0]], width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (validate) drain(`createTexture:${label}`);
    return { kind: "tex", w: width, h: height, format, family: f.family, channels: f.channels, logicalChannels: f.channels, npyShape: null, label, gl: t };
  }

  function upload(tex, data) {
    const f = fmt(tex.format);
    const want = tex.w * tex.h * f.channels;
    if (data.length !== want) throw new Error(`upload ${tex.label}: ${data.length} values, texture needs ${want}`);
    gl.bindTexture(gl.TEXTURE_2D, tex.gl);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, tex.w, tex.h, gl[f.gl[1]], gl[f.gl[2]], data);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (validate) drain(`upload:${tex.label}`);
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.gl, 0);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (st !== gl.FRAMEBUFFER_COMPLETE) errors.push({ source: "checkFramebufferStatus", where: `readTexture:${tex.label}`, code: `0x${st.toString(16)}` });
    const n = tex.w * tex.h;
    let all;
    let k = 4;
    if (f.family === "u8") {
      all = new Uint8Array(n * 4);
      gl.readPixels(0, 0, tex.w, tex.h, gl.RGBA, gl.UNSIGNED_BYTE, all);
    } else {
      const fl = new Float32Array(n * 4);
      gl.readPixels(0, 0, tex.w, tex.h, gl.RGBA, gl.FLOAT, fl);
      if (f.family === "f32") all = fl;
      else {
        const conv = f32HalvesToBits(fl);
        if (conv.inexact) errors.push({ source: "readback", where: `readTexture:${tex.label}`, message: `${conv.inexact} values of a half texture were not halves` });
        all = conv.bits;
      }
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (validate) drain(`readTexture:${tex.label}`);
    const Arr = FAMILY_ARR[f.family];
    const c = channels || tex.logicalChannels;
    const data = dropChannels(all, k, c, Arr);
    const shape = tex.npyShape && c === tex.logicalChannels ? tex.npyShape.slice() : c === 1 ? [tex.h, tex.w] : [tex.h, tex.w, c];
    return { dtype: FAMILY_DTYPE[f.family], shape, data };
  }

  function compile(type, src, pass, stage) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    const ok = gl.getShaderParameter(s, gl.COMPILE_STATUS);
    const log = gl.getShaderInfoLog(s) || "";
    if (!ok) return { s, ok, err: { source: "glsl-compile", pass, stage, message: log.trim() } };
    if (log.trim()) warnings.push({ source: "glsl-compile-log", pass, stage, message: log.trim() });
    return { s, ok };
  }

  // spec: { glsl, inputs: [names], outputs: [formats], uniforms: schema, raw: false }
  // The generated prelude is "#version 300 es" + highp precision + the std140 block "uniform U {...} u;" + one
  // "uniform highp sampler2D <name>;" per input. The user code declares "layout(location = i) out vec4 ...;" and main().
  async function createPass(name, spec) {
    const layout = layoutUniforms(spec.uniforms || []);
    const inputs = spec.inputs || [];
    const outputs = (spec.outputs || ["rgba32float"]).map((o) => (typeof o === "string" ? { format: o } : o));
    const fsSrc = spec.raw ? spec.glsl : GLSL_PRELUDE + layout.glslDecl + inputs.map((n) => `uniform highp sampler2D ${n};\n`).join("") + spec.glsl;
    const passErrors = [];
    const vs = compile(gl.VERTEX_SHADER, spec.rawVs || GLSL_VS, name, "vertex");
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc, name, "fragment");
    for (const c of [vs, fs]) if (!c.ok) passErrors.push(c.err);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs.s);
    gl.attachShader(prog, fs.s);
    gl.linkProgram(prog);
    const linked = gl.getProgramParameter(prog, gl.LINK_STATUS);
    const plog = (gl.getProgramInfoLog(prog) || "").trim();
    if (!linked) passErrors.push({ source: "glsl-link", pass: name, message: plog });
    else if (plog) warnings.push({ source: "glsl-link-log", pass: name, message: plog });
    const samplerLocs = {};
    let blockIndex = gl.INVALID_INDEX;
    if (linked) {
      for (const n of inputs) samplerLocs[n] = gl.getUniformLocation(prog, n);
      blockIndex = layout.empty ? gl.INVALID_INDEX : gl.getUniformBlockIndex(prog, "U");
      if (blockIndex !== gl.INVALID_INDEX) {
        gl.uniformBlockBinding(prog, blockIndex, 0);
        // the driver's std140 offsets must equal ours
        const nu = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
        const idx = [...Array(nu).keys()];
        if (nu) {
          const blocks = gl.getActiveUniforms(prog, idx, gl.UNIFORM_BLOCK_INDEX);
          const offs = gl.getActiveUniforms(prog, idx, gl.UNIFORM_OFFSET);
          for (const i of idx) {
            if (blocks[i] !== blockIndex) continue;
            const nm = gl.getActiveUniform(prog, i).name.replace(/^U\./, "").replace(/\[0\]$/, "");
            const fld = layout.fields.find((f) => f.name === nm);
            if (!fld) warnings.push({ source: "ubo-layout", pass: name, message: `driver reports member ${nm} not in the schema` });
            else if (fld.offset !== offs[i]) passErrors.push({ source: "ubo-layout", pass: name, message: `member ${nm}: driver offset ${offs[i]} != schema offset ${fld.offset}` });
          }
        }
        const sz = gl.getActiveUniformBlockParameter(prog, blockIndex, gl.UNIFORM_BLOCK_DATA_SIZE);
        if (sz > layout.size) passErrors.push({ source: "ubo-layout", pass: name, message: `driver block size ${sz} > schema size ${layout.size}` });
      }
    }
    const ubo = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
    gl.bufferData(gl.UNIFORM_BUFFER, layout.size, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    passErrors.push(...drain(`createPass:${name}`));
    errors.push(...passErrors.filter((e) => e.source !== "gl.getError"));
    return { name, backend: "webgl2", ok: passErrors.length === 0 && linked, errors: passErrors, layout, inputs, outputs, code: fsSrc, gl: { prog, ubo, samplerLocs, blockIndex } };
  }

  const pendingQueries = [];
  const BF = { zero: "ZERO", one: "ONE", src: "SRC_COLOR", "one-minus-src": "ONE_MINUS_SRC_COLOR", "src-alpha": "SRC_ALPHA", "one-minus-src-alpha": "ONE_MINUS_SRC_ALPHA", dst: "DST_COLOR", "one-minus-dst": "ONE_MINUS_DST_COLOR", "dst-alpha": "DST_ALPHA", "one-minus-dst-alpha": "ONE_MINUS_DST_ALPHA" };
  const BO = { add: "FUNC_ADD", subtract: "FUNC_SUBTRACT", "reverse-subtract": "FUNC_REVERSE_SUBTRACT", min: "MIN", max: "MAX" };
  function applyBlend(b) {
    if (!b) {
      gl.disable(gl.BLEND);
      return;
    }
    const c = b.color || {};
    const a = b.alpha || {};
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(gl[BO[c.operation || "add"]], gl[BO[a.operation || "add"]]);
    gl.blendFuncSeparate(gl[BF[c.srcFactor || "one"]], gl[BF[c.dstFactor || "zero"]], gl[BF[a.srcFactor || "one"]], gl[BF[a.dstFactor || "zero"]]);
  }

  // run: { inputs: {name: tex}, outputs: [tex] | tex, uniforms: {...}, timer: "label", clear: [r,g,b,a], load: false }
  // (load: true keeps the targets' contents, for blending; otherwise they are cleared to `clear` or 0 first)
  async function runPass(pass, run = {}) {
    const outs = Array.isArray(run.outputs) ? run.outputs : [run.outputs];
    if (!outs[0]) throw new Error(`runPass ${pass.name}: no output texture`);
    for (const n of pass.inputs) if (!run.inputs || !run.inputs[n]) throw new Error(`runPass ${pass.name}: input ${n} missing`);
    const w = outs[0].w;
    const h = outs[0].h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    outs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.gl, 0));
    gl.drawBuffers(outs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    if (validate) {
      const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (st !== gl.FRAMEBUFFER_COMPLETE) errors.push({ source: "checkFramebufferStatus", where: `runPass:${pass.name}`, code: `0x${st.toString(16)}` });
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(pass.gl.prog);
    pass.inputs.forEach((n, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, run.inputs[n].gl);
      if (pass.gl.samplerLocs[n]) gl.uniform1i(pass.gl.samplerLocs[n], i);
    });
    gl.bindBuffer(gl.UNIFORM_BUFFER, pass.gl.ubo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, new Uint8Array(packUniforms(pass.layout, run.uniforms)));
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, pass.gl.ubo);
    gl.bindVertexArray(vao);
    if (!run.load) {
      gl.disable(gl.BLEND);
      const cv = run.clear || [0, 0, 0, 0];
      outs.forEach((_, i) => gl.clearBufferfv(gl.COLOR, i, cv)); // every supported format is float or unorm
    }
    applyBlend(pass.outputs[0] && pass.outputs[0].blend);
    let q = null;
    if (run.timer && ext.timer) {
      q = gl.createQuery();
      gl.beginQuery(ext.timer.TIME_ELAPSED_EXT, q);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (q) {
      gl.endQuery(ext.timer.TIME_ELAPSED_EXT);
      pendingQueries.push({ q, label: run.timer });
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    pass.inputs.forEach((_, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, null);
    });
    outs.forEach((_, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, null, 0));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (validate) return drain(`runPass:${pass.name}`);
    return [];
  }

  async function readTimings(timeoutMs = 3000) {
    const out = [];
    const end = performance.now() + timeoutMs;
    gl.flush();
    for (const p of pendingQueries) {
      while (!gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE) && performance.now() < end) await new Promise((r) => setTimeout(r, 5));
      const avail = gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE);
      const disjoint = !!gl.getParameter(ext.timer.GPU_DISJOINT_EXT);
      out.push({ label: p.label, ns: avail ? gl.getQueryParameter(p.q, gl.QUERY_RESULT) : null, available: !!avail, disjoint });
      gl.deleteQuery(p.q);
    }
    pendingQueries.length = 0;
    return out;
  }

  async function finish() {
    gl.finish();
  }

  async function forceLoss(timeoutMs = 5000) {
    if (!ext.lose) return null;
    ext.lose.loseContext();
    const e = await Promise.race([lostSeen, new Promise((r) => setTimeout(() => r(null), timeoutMs))]);
    return e ? { reason: "webglcontextlost", statusMessage: e.statusMessage || "" } : null;
  }

  function summary() {
    const i2 = { ...info };
    delete i2.extensions;
    return { kind: "webgl2", info: i2, extensions: info.extensions, caps, errors: errors.slice(), warnings: warnings.slice(), lossEvents: lossEvents.slice(), createMs: +(performance.now() - t0).toFixed(1) };
  }

  return {
    kind: "webgl2",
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
    destroyTexture: (t) => gl.deleteTexture(t.gl),
    raw: { gl, canvas, ext },
    formats: FORMATS,
  };
}
