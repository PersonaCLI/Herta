// JOB L3c, unit DA, step 3: camera A1's view and projection matrices for the GPU (own code).
//
// From her_3d/CAMERA_A1.json (the camera the passes were rendered with; PA1 checked the scene's camera object against   // VK: a tool's name taken out (VK6)
// the matrix built from eye and target to 1e-5): eye, target, up (0, 0, 1), lens 35 mm, sensor 36 mm wide, sensor fit
// horizontal, 2048 x 1152, no shift. Built as views/preview.py builds the scene's camera:   // VK: a tool's name taken out (VK6)
//   f = normalize(target - eye), r = normalize(f x up), u = r x f; the camera looks along -Z, +Y up.
//
// THE DEPTH CONVENTION (the one DB uses): reversed Z with an infinite far plane, WebGPU clip space (z in [0, 1]):
//   view  V: world -> camera, rows r, u, -f (translation -R eye);  d = -z_cam = the depth along the camera's forward
//   proj  P: clip = (sx x_cam, sy y_cam, near, -z_cam), sx = 2 fx / W, sy = 2 fy / H, fx = fy = lens / sensor_w * W
//         so ndc_z = near / d (1 at the near plane, -> 0 far away), near = 0.05 m (the scene camera's clip_start in preview.py).   // VK: a tool's name taken out (VK6)
//   A depth texture holds ndc_z (depth32float), cleared to 0, compared with "greater" (nearer = larger).
//   Framebuffer pixel (as WebGPU rasterises it, row 0 at the top): x_px = (ndc_x + 1) W / 2, y_px = (1 - ndc_y) H / 2;
//   pixel (i, j) has its centre at (i + 0.5, j + 0.5). The stored passes use the same rows (row 0 = the picture's top).
// Matrices are column-major (WGSL mat4x4f, m[col * 4 + row]); built in float64 and handed to the GPU as float32.
export const CAMERA_VERSION = "l3c-camera-1";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

// rows (row-major 4 x 4 nested arrays) -> column-major Float64Array(16)
function colMajor(rows) {
  const m = new Float64Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m[c * 4 + r] = rows[r][c];
  return m;
}

export function cameraA1(cam, { near = 0.05 } = {}) {
  const [W, H] = cam.resolution;
  const eye = cam.eye;
  const f = norm(sub(cam.target, eye));
  const up = cam.up || [0, 0, 1];
  const r = norm(cross(f, up));
  const u = cross(r, f);
  if (cam.sensor_fit !== "horizontal") throw new Error(`camera: sensor_fit ${cam.sensor_fit} not handled`);
  const fx = (cam.lens_mm / cam.sensor_width_mm) * W;
  const fy = fx;
  const viewRows = [
    [r[0], r[1], r[2], -dot(r, eye)],
    [u[0], u[1], u[2], -dot(u, eye)],
    [-f[0], -f[1], -f[2], dot(f, eye)],
    [0, 0, 0, 1],
  ];
  const sx = (2 * fx) / W;
  const sy = (2 * fy) / H;
  const projRows = [
    [sx, 0, 0, 0],
    [0, sy, 0, 0],
    [0, 0, 0, near],
    [0, 0, -1, 0],
  ];
  return {
    version: CAMERA_VERSION,
    W,
    H,
    near,
    fx,
    fy,
    eye,
    forward: f,
    right: r,
    up: u,
    viewRows,
    projRows,
    view: colMajor(viewRows),
    proj: colMajor(projRows),
    depth: "reversed Z, infinite far: ndc_z = near / d, d = depth along the forward; depth32float cleared to 0, compare greater",
    pixel: "x_px = (ndc_x + 1) W / 2, y_px = (1 - ndc_y) H / 2; pixel (i, j) centre at (i + 0.5, j + 0.5); row 0 at the top",
  };
}

// WGSL: the camera uniform and the projection of a world point to (x_px, y_px, ndc_z, d)
export const WGSL_CAMERA = /* wgsl */ `
struct Camera { view: mat4x4f, proj: mat4x4f, vp: vec4f, }   // vp = (W, H, near, 0)
fn cam_project(c: Camera, p: vec3f) -> vec4f {
  let q = c.view * vec4f(p, 1.0);
  let k = c.proj * q;
  let ndc = k.xyz / k.w;
  return vec4f((ndc.x + 1.0) * 0.5 * c.vp.x, (1.0 - ndc.y) * 0.5 * c.vp.y, ndc.z, -q.z);
}
`;

// the uniform's bytes: view (64), proj (64), vp (16) = 144 bytes, float32
export function cameraUniform(c) {
  const a = new Float32Array(36);
  a.set(c.view, 0);
  a.set(c.proj, 16);
  a.set([c.W, c.H, c.near, 0], 32);
  return a;
}
