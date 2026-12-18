// Stage 2 round 2a, part H: one uniform block per pass, laid out so that ONE ArrayBuffer serves both backends.
// A schema is a list of [name, type]; types: f32 i32 u32 vec2f vec2i vec2u vec4f vec4i vec4u, and arrays of vec4
// written "vec4f[N]" / "vec4i[N]" / "vec4u[N]" (a list of N*4 scalars packs into them in order; read element i as
// u.name[i / 4][i % 4]). No vec3 and no scalar arrays: with these types WGSL's uniform layout and GLSL ES 3.0's
// std140 agree byte for byte (WebGL2 checks the offsets the driver reports against these at link time).
// Shaders read every member as u.<name> on both backends (WGSL: var<uniform> u: U; GLSL: uniform U {...} u;).
const T = {
  f32: { size: 4, align: 4, wgsl: "f32", glsl: "float", kind: "f", n: 1 },
  i32: { size: 4, align: 4, wgsl: "i32", glsl: "int", kind: "i", n: 1 },
  u32: { size: 4, align: 4, wgsl: "u32", glsl: "uint", kind: "u", n: 1 },
  vec2f: { size: 8, align: 8, wgsl: "vec2f", glsl: "vec2", kind: "f", n: 2 },
  vec2i: { size: 8, align: 8, wgsl: "vec2i", glsl: "ivec2", kind: "i", n: 2 },
  vec2u: { size: 8, align: 8, wgsl: "vec2u", glsl: "uvec2", kind: "u", n: 2 },
  vec4f: { size: 16, align: 16, wgsl: "vec4f", glsl: "vec4", kind: "f", n: 4 },
  vec4i: { size: 16, align: 16, wgsl: "vec4i", glsl: "ivec4", kind: "i", n: 4 },
  vec4u: { size: 16, align: 16, wgsl: "vec4u", glsl: "uvec4", kind: "u", n: 4 },
};

export function layoutUniforms(schema = []) {
  const fields = [];
  let off = 0;
  for (const [name, type] of schema) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`bad uniform name ${name}`);
    const m = /^(vec4[fiu])\[(\d+)\]$/.exec(type);
    if (m) {
      const base = T[m[1]];
      const count = Number(m[2]);
      if (!(count >= 1 && count <= 1024)) throw new Error(`uniform array ${name}: bad length ${count}`);
      off = Math.ceil(off / 16) * 16;
      fields.push({ name, type, base, count, offset: off, size: 16 * count, wgsl: `array<${base.wgsl}, ${count}>`, glsl: `${base.glsl} ${name}[${count}]` });
      off += 16 * count;
      continue;
    }
    const t = T[type];
    if (!t) throw new Error(`unsupported uniform type ${type} for ${name}`);
    off = Math.ceil(off / t.align) * t.align;
    fields.push({ name, type, base: t, count: 0, offset: off, size: t.size, wgsl: t.wgsl, glsl: `${t.glsl} ${name}` });
    off += t.size;
  }
  const size = Math.max(16, Math.ceil(off / 16) * 16);
  const wgslDecl =
    "struct U {\n" + (fields.length ? fields.map((f) => `  ${f.name}: ${f.wgsl},`).join("\n") : "  _unused: vec4f,") + "\n};\n";
  const glslDecl = fields.length ? "layout(std140) uniform U {\n" + fields.map((f) => `  ${f.glsl};`).join("\n") + "\n} u;\n" : "";
  return { fields, size, wgslDecl, glslDecl, empty: fields.length === 0 };
}

export function packUniforms(layout, values = {}) {
  const buf = new ArrayBuffer(layout.size);
  const dv = new DataView(buf);
  for (const f of layout.fields) {
    const v = values[f.name];
    if (v === undefined) continue; // zeros
    const kind = f.base.kind;
    const put = (o, x) => {
      if (kind === "f") dv.setFloat32(o, x, true);
      else if (kind === "i") dv.setInt32(o, x, true);
      else dv.setUint32(o, x, true);
    };
    if (f.count) {
      const flat = Array.from(v);
      if (flat.length > f.count * 4) throw new Error(`uniform ${f.name}: ${flat.length} values > ${f.count * 4}`);
      flat.forEach((x, i) => put(f.offset + 4 * i, x));
    } else if (f.base.n === 1) {
      put(f.offset, Number(v));
    } else {
      const flat = Array.from(v);
      if (flat.length !== f.base.n) throw new Error(`uniform ${f.name}: needs ${f.base.n} values, got ${flat.length}`);
      flat.forEach((x, i) => put(f.offset + 4 * i, x));
    }
  }
  return buf;
}
