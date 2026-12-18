// VD (unit VD, stage 2, 2026-12-13): MEASUREMENT ONLY. Counts the GPU buffers and textures a page creates on one device, by label, by
// wrapping that device instance's createBuffer / createTexture (the wrapped call returns the very object the device returns: no value,
// usage, size or order changes). Own code, every line VD. Used by vd_rest.mjs (always, during its build) and by vd_page.mjs for the
// control (stage=all) only with --param gpucount=1 (M1 runs; never in a gate run).
//   const c = countGpu(device)   ... the page creates its objects ...   c.stop()
//   c.bytes   { total, buffers, textures, byLabel: { label: bytes }, unknownFormats: [..], n }
//   c.objects the created objects (vd_rest.mjs destroys them at destroy())
export const VD_GPUCOUNT_VERSION = "vd-gpucount-1";   // VD
const BPT = {   // VD: bytes per texel of the formats these pages use (a format not listed is counted 0 and named in unknownFormats)
  "rgba32float": 16, "rgba32uint": 16, "rgba32sint": 16, "rg32float": 8, "rg32uint": 8, "rg32sint": 8, "rgba16float": 8, "rgba16uint": 8, "rgba16sint": 8,
  "r32float": 4, "r32uint": 4, "r32sint": 4, "rg16float": 4, "rg16uint": 4, "rgba8unorm": 4, "rgba8unorm-srgb": 4, "bgra8unorm": 4, "bgra8unorm-srgb": 4,
  "rgba8uint": 4, "rgba8sint": 4, "rgba8snorm": 4, "rgb10a2unorm": 4, "rg11b10ufloat": 4, "depth32float": 4, "depth24plus": 4, "depth24plus-stencil8": 4,
  "r16float": 2, "r16uint": 2, "rg8unorm": 2, "r8unorm": 1, "r8uint": 1, "stencil8": 1,
};   // VD
function texBytes(d) {   // VD
  const s = d.size, w = Array.isArray(s) ? s[0] : s.width, h = Array.isArray(s) ? (s[1] ?? 1) : (s.height ?? 1), z = Array.isArray(s) ? (s[2] ?? 1) : (s.depthOrArrayLayers ?? 1);   // VD
  const b = BPT[d.format];   // VD
  if (b === undefined) return null;   // VD
  let tot = 0, mw = w, mh = h, mz = z;   // VD
  for (let m = 0; m < (d.mipLevelCount || 1); m++) { tot += mw * mh * mz * b; mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1); if (d.dimension === "3d") mz = Math.max(1, mz >> 1); }   // VD
  return tot * (d.sampleCount || 1);   // VD
}   // VD
export function countGpu(device, { keep = true, timeline = false } = {}) {   // VD: keep=false holds no reference (the control: its transient buffers stay collectable)
  const oB = device.createBuffer, oT = device.createTexture;   // VD
  const c = { bytes: { total: 0, buffers: 0, textures: 0, byLabel: {}, unknownFormats: [], n: 0 }, objects: [], on: true, timeline: timeline ? [] : null };   // VD: timeline: [t, total created so far] per creation
  const add = (label, n, kind) => { const k = label || "(no label)"; c.bytes.byLabel[k] = (c.bytes.byLabel[k] || 0) + n; c.bytes.total += n; c.bytes[kind] += n; c.bytes.n++; if (c.timeline) c.timeline.push([performance.now(), c.bytes.total]); };   // VD
  device.createBuffer = function (d) { const o = oB.call(device, d); if (c.on) { add(d.label, d.size, "buffers"); if (keep) c.objects.push(o); } return o; };   // VD
  device.createTexture = function (d) { const o = oT.call(device, d); if (c.on) { const n = texBytes(d); if (n === null) c.bytes.unknownFormats.push(d.format); add(d.label, n || 0, "textures"); if (keep) c.objects.push(o); } return o; };   // VD
  c.stop = () => { if (!c.on) return; c.on = false; delete device.createBuffer; delete device.createTexture; if (device.createBuffer !== oB) { device.createBuffer = oB; device.createTexture = oT; } };   // VD: the instance's own properties removed (the prototype's methods again)
  c.at = (t) => { let v = 0; for (const [a, b] of c.timeline || []) { if (a <= t) v = b; else break; } return v; };   // VD: bytes created up to page time t
  return c;   // VD
}   // VD
