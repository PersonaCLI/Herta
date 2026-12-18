// Stage 2 round 2a, part H: the texture formats the runner supports, named as WebGPU names them, with their WebGL2
// equivalents. Every one is sampled with textureLoad / texelFetch only (explicit addressing, no filtering), is a render
// target on both backends (WebGL2 needs EXT_color_buffer_float for the float ones), and reads back exactly.
//
//   family f32 : float32 per channel (npy float32)
//   family f16 : IEEE half per channel (npy float16; JS side a Uint16Array of the bits)
//   family u8  : unorm8 per channel (npy uint8; the shader sees v / 255)
// Three-channel arrays are uploaded into the four-channel format (the fourth channel 0) and read back as three.
export const FORMATS = {
  r32float: { family: "f32", channels: 1, bpt: 4, gl: ["R32F", "RED", "FLOAT"] },
  rg32float: { family: "f32", channels: 2, bpt: 8, gl: ["RG32F", "RG", "FLOAT"] },
  rgba32float: { family: "f32", channels: 4, bpt: 16, gl: ["RGBA32F", "RGBA", "FLOAT"] },
  r16float: { family: "f16", channels: 1, bpt: 2, gl: ["R16F", "RED", "HALF_FLOAT"] },
  rg16float: { family: "f16", channels: 2, bpt: 4, gl: ["RG16F", "RG", "HALF_FLOAT"] },
  rgba16float: { family: "f16", channels: 4, bpt: 8, gl: ["RGBA16F", "RGBA", "HALF_FLOAT"] },
  r8unorm: { family: "u8", channels: 1, bpt: 1, gl: ["R8", "RED", "UNSIGNED_BYTE"] },
  rg8unorm: { family: "u8", channels: 2, bpt: 2, gl: ["RG8", "RG", "UNSIGNED_BYTE"] },
  rgba8unorm: { family: "u8", channels: 4, bpt: 4, gl: ["RGBA8", "RGBA", "UNSIGNED_BYTE"] },
};

export const FAMILY_DTYPE = { f32: "float32", f16: "float16", u8: "uint8" };
export const DTYPE_FAMILY = { float32: "f32", float16: "f16", uint8: "u8" };
export const FAMILY_ARR = { f32: Float32Array, f16: Uint16Array, u8: Uint8Array };

export function formatFor(family, channels) {
  const c = channels === 3 ? 4 : channels;
  const name = { f32: ["r32float", "rg32float", null, "rgba32float"], f16: ["r16float", "rg16float", null, "rgba16float"], u8: ["r8unorm", "rg8unorm", null, "rgba8unorm"] }[family]?.[c - 1];
  if (!name) throw new Error(`no format for family ${family} with ${channels} channels`);
  return name;
}

export function fmt(name) {
  const f = FORMATS[name];
  if (!f) throw new Error(`unsupported format ${name} (supported: ${Object.keys(FORMATS).join(", ")})`);
  return f;
}

// Pad (h*w*c) to (h*w*4) with zeros when c == 3; otherwise return the array unchanged.
export function padTo4(data, c, Arr) {
  if (c !== 3) return data;
  const n = data.length / 3;
  const out = new Arr(n * 4);
  for (let i = 0; i < n; i++) {
    out[4 * i] = data[3 * i];
    out[4 * i + 1] = data[3 * i + 1];
    out[4 * i + 2] = data[3 * i + 2];
  }
  return out;
}

// Keep the first c of k channels per texel.
export function dropChannels(data, k, c, Arr) {
  if (k === c) return data;
  const n = data.length / k;
  const out = new Arr(n * c);
  for (let i = 0; i < n; i++) for (let j = 0; j < c; j++) out[c * i + j] = data[k * i + j];
  return out;
}
