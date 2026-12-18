// SB (job L7c): small float64 helpers and camera A1, for the motion module. Own code; no dependency, no Node-only call,
// no typed-array trick (plain arrays of numbers), a fixed order of every sum. Loads in Node and in a page.
//
// Units: room metres, radians, seconds; pixels are frame pixels of camera A1 (2048 x 1152, row 0 at the TOP, pixel
// centres at i + 0.5).
// Camera: the formulas of tail_live/gpu/camera.mjs cameraA1 (checked against it by tools/sb_cam_check.mjs):
//   f = normalize(target - eye), r = normalize(f x up), u = r x f, fx = lens / sensor_w * W;
//   d = (p - eye).f, x_px = W/2 + fx (p - eye).r / d, y_px = H/2 - fx (p - eye).u / d.
// Math functions used anywhere in the module: Math.sqrt, Math.sin, Math.cos, Math.tanh, Math.abs, Math.min, Math.max,
// Math.floor (nothing else; no Math.hypot, no Math.atan2, no Math.exp, no Math.pow).
export const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scl3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len3 = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const norm3 = (a) => { const l = len3(a); return [a[0] / l, a[1] / l, a[2] / l]; };

// 3 x 3 rotation (row-major nested) about a unit axis, right-handed: the same formula as spec/pose.mjs rot()
export function rot3(axis, a) {
  const x = axis[0], y = axis[1], z = axis[2];
  const c = Math.cos(a), s = Math.sin(a), C = 1.0 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
}
export function mul33(A, B) {
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let s = 0.0; for (let k = 0; k < 3; k++) s += A[i][k] * B[k][j]; R[i][j] = s; }
  return R;
}
export const mv3 = (A, v) => [A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2], A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2], A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2]];
export const mtv3 = (A, v) => [A[0][0] * v[0] + A[1][0] * v[1] + A[2][0] * v[2], A[0][1] * v[0] + A[1][1] * v[1] + A[2][1] * v[2], A[0][2] * v[0] + A[1][2] * v[1] + A[2][2] * v[2]];
export const transpose3 = (A) => [[A[0][0], A[1][0], A[2][0]], [A[0][1], A[1][1], A[2][1]], [A[0][2], A[1][2], A[2][2]]];

// 4 x 4 helpers with exactly spec/pose.mjs's arithmetic (so that the drawing matrices equal pose.mjs's bit for bit)
export function rot4(axis, a) {
  const x = axis[0], y = axis[1], z = axis[2];
  const c = Math.cos(a), s = Math.sin(a);
  const C = 1.0 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s, 0.0],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s, 0.0],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C, 0.0],
    [0.0, 0.0, 0.0, 1.0],
  ];
}
export function tr4(v) {
  return [[1.0, 0.0, 0.0, v[0]], [0.0, 1.0, 0.0, v[1]], [0.0, 0.0, 1.0, v[2]], [0.0, 0.0, 0.0, 1.0]];
}
export function mul44(A, B) {
  const R = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0.0; for (let k = 0; k < 4; k++) s += A[i][k] * B[k][j]; R[i][j] = s; }
  return R;
}

// camera A1 from the description's camera block (spec.camera)
export function makeCamera(cam) {
  const W = cam.resolution[0], H = cam.resolution[1];
  const eye = cam.eye.slice();
  const f = norm3(sub3(cam.target, eye));
  const up = cam.up || [0, 0, 1];
  const r = norm3(cross3(f, up));
  const u = cross3(r, f);
  const fx = (cam.lens_mm / cam.sensor_width_mm) * W;
  return { W, H, eye, f, r, u, fx };
}
// world point -> [x_px, y_px, d] (d = depth along the forward)
export function project(C, p) {
  const v0 = p[0] - C.eye[0], v1 = p[1] - C.eye[1], v2 = p[2] - C.eye[2];
  const d = v0 * C.f[0] + v1 * C.f[1] + v2 * C.f[2];
  const xr = v0 * C.r[0] + v1 * C.r[1] + v2 * C.r[2];
  const yu = v0 * C.u[0] + v1 * C.u[1] + v2 * C.u[2];
  return [C.W / 2 + C.fx * xr / d, C.H / 2 - C.fx * yu / d, d];
}
// d(x_px, y_px)/d(p) applied to a world displacement dp at p
export function projectDeriv(C, p, dp) {
  const v0 = p[0] - C.eye[0], v1 = p[1] - C.eye[1], v2 = p[2] - C.eye[2];
  const d = v0 * C.f[0] + v1 * C.f[1] + v2 * C.f[2];
  const xr = v0 * C.r[0] + v1 * C.r[1] + v2 * C.r[2];
  const yu = v0 * C.u[0] + v1 * C.u[1] + v2 * C.u[2];
  const dd = dp[0] * C.f[0] + dp[1] * C.f[1] + dp[2] * C.f[2];
  const dxr = dp[0] * C.r[0] + dp[1] * C.r[1] + dp[2] * C.r[2];
  const dyu = dp[0] * C.u[0] + dp[1] * C.u[1] + dp[2] * C.u[2];
  return [C.fx * (dxr * d - xr * dd) / (d * d), -C.fx * (dyu * d - yu * dd) / (d * d)];
}
// the ray through a frame pixel position (not normalised): eye + s * dir; dir.f = 1, so s is the depth d
export function rayDir(C, x, y) {
  const a = (x - C.W / 2) / C.fx, b = -(y - C.H / 2) / C.fx;
  return [C.f[0] + a * C.r[0] + b * C.u[0], C.f[1] + a * C.r[1] + b * C.u[1], C.f[2] + a * C.r[2] + b * C.u[2]];
}
