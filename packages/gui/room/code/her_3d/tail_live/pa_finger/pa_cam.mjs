// JOB L7a, unit PA, step 1: camera A1 in the hair solver's frame. Own code. No import, no Node-only call: the same file
// loads in Node and in a page's module Worker.
//
// UNITS. The hair's solver works in the hair's stored frame ("old", tail frame): a point p of that frame is in the room at
// A1 at  M p + t  (M, t = ../tail_frame.json T_new_from_old: a turn about the vertical and one scale, 1.116). Lengths in the
// solver's frame are the room's divided by tail_frame.json "scale". A PIXEL is a frame pixel of A1: 2048 x 1152, origin at
// the top left, pixel (i, j) covering [i, i + 1) x [j, j + 1), its centre at (i + 0.5, j + 0.5) (gpu/camera.mjs).
//
// The room camera is built exactly as gpu/camera.mjs cameraA1 builds it from ../CAMERA_A1.json: f = normalize(target - eye),
// r = normalize(f x up), u = r x f, focal fx = lens / sensor_width x W (= fy). A room point P projects to
//   x = W/2 + fx (r . (P - eye)) / (f . (P - eye)),  y = H/2 - fx (u . (P - eye)) / (f . (P - eye)).
// With P = M p + t and eyeS = M^-1 (eye - t):  P - eye = M (p - eyeS), so  r . (P - eye) = (M^T r) . (p - eyeS)  and the
// same camera in the solver's frame has the projection rows
//   pr = M^T r / s,  pu = M^T u / s,  pf = M^T f / s     (s = tail_frame.json "scale"),
//   x = W/2 + fx (pr . q) / (pf . q),  y = H/2 - fx (pu . q) / (pf . q),  view depth = pf . q,   q = p - eyeS.
// The view depth is the room's view depth divided by s (the plan's "view depths are the room's divided by the scale");
// the focal length in pixels is unchanged. Because M is a turn and ONE scale only to about 1e-9 (tail_frame.json
// orthonormal_error 2.8e-9; its entries are float32 numbers), pr, pu, pf are orthogonal only to about 1e-9. So the ray's
// axes the earlier engine's pointer reads (data.camera: eye, forward, right, up, focal, width, height; a ray point is
// eye + z (forward + sx right + sy up), sx = (px - W/2) / focal, sy = -(py - H/2) / focal) are the DUAL basis of the
// projection rows: [right up forward] = [pr; pu; pf]^-1. Then a ray point at view depth z projects back to its pixel and
// has view depth z exactly (to rounding), whatever the 1e-9 skew; forward, right and up are unit and orthogonal to 1e-9.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

// inverse of a 3 x 3 (rows), float64, by the adjugate
function inv3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}
const mulv = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
const transpose = (m) => [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]];

// camJson = ../CAMERA_A1.json, tf = ../tail_frame.json  ->  data.camera in the solver's frame
export function cameraA1Solver(camJson, tf) {
  const [W, H] = camJson.resolution;
  if (camJson.sensor_fit !== "horizontal") throw new Error("pa_cam: sensor_fit " + camJson.sensor_fit);
  const eye = camJson.eye;
  const f = norm(sub(camJson.target, eye));
  const r = norm(cross(f, camJson.up || [0, 0, 1]));
  const u = cross(r, f);
  const fx = (camJson.lens_mm / camJson.sensor_width_mm) * W;
  const T = tf.T_new_from_old;
  const M = [[T[0][0], T[0][1], T[0][2]], [T[1][0], T[1][1], T[1][2]], [T[2][0], T[2][1], T[2][2]]];
  const t = [T[0][3], T[1][3], T[2][3]];
  const s = tf.scale;
  const Mi = inv3(M);
  const eyeS = mulv(Mi, sub(eye, t));
  const MT = transpose(M);
  const pr = mulv(MT, r).map((v) => v / s), pu = mulv(MT, u).map((v) => v / s), pf = mulv(MT, f).map((v) => v / s);
  const D = inv3([pr, pu, pf]);   // columns: right, up, forward
  const right = [D[0][0], D[1][0], D[2][0]], up = [D[0][1], D[1][1], D[2][1]], forward = [D[0][2], D[1][2], D[2][2]];
  return {
    what: "camera A1 in the hair solver's frame (pa_finger/pa_cam.mjs); lengths and view depths in the solver's units (room / scale); pixels = A1 frame pixels",
    width: W, height: H, focal: fx, eye: eyeS, forward, right, up, pr, pu, pf, scale: s,
    room: { eye: eye.slice(), forward: f, right: r, up: u, focal: fx, M, t },
  };
}

// a point of the solver's frame -> [x px, y px, view depth (solver units)]
export function projectS(cam, p, out = [0, 0, 0]) {
  const qx = p[0] - cam.eye[0], qy = p[1] - cam.eye[1], qz = p[2] - cam.eye[2];
  const d = cam.pf[0] * qx + cam.pf[1] * qy + cam.pf[2] * qz;
  const a = cam.pr[0] * qx + cam.pr[1] * qy + cam.pr[2] * qz;
  const b = cam.pu[0] * qx + cam.pu[1] * qy + cam.pu[2] * qz;
  out[0] = cam.width / 2 + (cam.focal * a) / d;
  out[1] = cam.height / 2 - (cam.focal * b) / d;
  out[2] = d;
  return out;
}

// the solver-frame point on the ray through pixel (px, py) at view depth z (the pointer's own rayPoint, the same formula)
export function rayPointS(cam, px, py, z, out = [0, 0, 0]) {
  const sx = (px - cam.width / 2) / cam.focal;
  const sy = -(py - cam.height / 2) / cam.focal;
  for (let k = 0; k < 3; k++) out[k] = cam.eye[k] + z * (cam.forward[k] + sx * cam.right[k] + sy * cam.up[k]);
  return out;
}

// the solver's frame <-> the room at A1 (tail_frame.json, float64)
export function toRoom(tf, p, out = [0, 0, 0]) {
  const T = tf.T_new_from_old;
  for (let k = 0; k < 3; k++) out[k] = T[k][0] * p[0] + T[k][1] * p[1] + T[k][2] * p[2] + T[k][3];
  return out;
}
export function toSolver(cam, P, out = [0, 0, 0]) {
  // the exact inverse of toRoom (M^-1 (P - t)), not tail_frame.json's rounded T_old_from_new
  const M = cam.room.M, t = cam.room.t;
  const Mi = inv3(M);
  const v = [P[0] - t[0], P[1] - t[1], P[2] - t[2]];
  for (let k = 0; k < 3; k++) out[k] = Mi[k][0] * v[0] + Mi[k][1] * v[1] + Mi[k][2] * v[2];
  return out;
}
