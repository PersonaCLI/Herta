// zd_pointer.mjs: ZD COPY of za_knit/za_pointer.mjs (sha256 96298db5362907be..., zd_knit/copies.json), LEGWEAR_PLAN ZD step 3. Added:
//  * patchMove(D, n): the patch's move X from the pointer's drag D (picture's plane, metres) and the grip point's outward unit normal n
//    at the pose: Dn = D.n, Dt = D - Dn n, LIFT = 1.5; if Dn >= LIFT |Dt| then X = D (the very same numbers); otherwise
//    X = Dt + LIFT |Dt| n, scaled to D's length if it is longer. Lifted off the leg at least 1.5 times as far as slid over it, never
//    into the leg, never longer than the drag (ruling 34).
//  * the driver takes the grip points' normals (option normalOf(node) -> [3], unit or not: made unit length here) and hands the solver
//    X (at(f).X); D stays in at(f).D, and the leash and the letting go are measured on D as before. Without normalOf, X = D (ZA's).
// Nothing else changed. ZA's header follows.
// za_pointer.mjs: the pointer for the live legwear layer (LEGWEAR_PLAN.md, unit ZA, step 8). Own code. Pure functions, no dependency;
// used by Node here and by the page later. Coordinates: A1 metres (the scene's, Z up); frame pixels of the 2048 x 1152 frame, x right,   // VK: a tool's name taken out (VK6)
// y down, pixel centres at i + 0.5 (as ya_zone/tools/ya_common.project and zone.json).
//
// THE CAMERA (an object): { eye: [3], R: [[3],[3],[3]] (rows of the 3 x 3 matrix whose COLUMNS are the camera's x (right), y (up),
// z (back) in A1, as yb_prep / za_prep write it into prep_<pose>.json "camera" from xa_rig's pa_hook_report.json), f (pixels), W, H }.
// cameraFromA1Json(CAMERA_A1.json) builds the same object the way gpu/camera.mjs (the page's) builds its view: f = normalize(target -
// eye), r = normalize(f x up), u = r x f, fx = lens / sensor_w * W. The two agree to the eye's 4 decimals (ZA6 reports both).
//
// THE DRAG (decision 4, exactly as YB's cases turn pixels into metres): the pointer's displacement since the grip, (dx, dy) frame
// pixels, is a vector in the picture's plane at the grip point's depth z (along the camera's forward): metres per pixel = z / f;
// D = camX (dx z / f) + camY (-dy z / f) (image y runs down, camera y up).
//
// A TRACK is a list of pointer samples, one a frame: { x, y, down } (x, y float64 frame pixels, never rounded; down true or false).
// Sample 0 is the frame the pointer goes down (the grip is taken, nothing is stepped); sample f (f >= 1) is the pointer during frame
// f's step. After the track's last sample the pointer is up.

export const POINTER = {
  PICK_PX: 6,        // pick: the nearest grip point within 6 frame px of the pointer (plan step 8)
  LEASH: 0.030,      // m: the grip lets go when the drag, at the grip point, is longer than 30 mm (decision 4, YB's)
};

export function camColumns(cam) {
  const R = cam.R;
  return { X: [R[0][0], R[1][0], R[2][0]], Y: [R[0][1], R[1][1], R[2][1]], Z: [R[0][2], R[1][2], R[2][2]] };
}

// an A1 point -> [x, y, z]: frame pixel (x right, y down) and depth along the camera's forward (m)
export function project(cam, X) {
  const c = camColumns(cam);
  const d = [X[0] - cam.eye[0], X[1] - cam.eye[1], X[2] - cam.eye[2]];
  const cx = d[0] * c.X[0] + d[1] * c.X[1] + d[2] * c.X[2];
  const cy = d[0] * c.Y[0] + d[1] * c.Y[1] + d[2] * c.Y[2];
  const z = -(d[0] * c.Z[0] + d[1] * c.Z[1] + d[2] * c.Z[2]);
  return [cam.W / 2 + cam.f * cx / z, cam.H / 2 - cam.f * cy / z, z];
}

// the page's construction of the same camera from CAMERA_A1.json (gpu/camera.mjs's rule)
export function cameraFromA1Json(j) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const f = nrm(sub(j.target, j.eye));
  const r = nrm(crs(f, j.up || [0, 0, 1]));
  const u = crs(r, f);
  const [W, H] = j.resolution;
  // columns: x = r, y = u, z = -f
  return { eye: j.eye.slice(), R: [[r[0], u[0], -f[0]], [r[1], u[1], -f[1]], [r[2], u[2], -f[2]]], f: (j.lens_mm / j.sensor_width_mm) * W, W, H };
}

// the grip points' pixels at a pose: X0 = the grid's nodes at the pose (Float64Array, n x 3), nodes = the grip points' node ids
export function gripPixels(cam, X0, nodes) {
  return nodes.map((k) => {
    const p = project(cam, [X0[3 * k], X0[3 * k + 1], X0[3 * k + 2]]);
    return { node: k, x: p[0], y: p[1], z: p[2] };
  });
}

// pick(x, y, pixels[, test]): the grip point whose pixel is nearest the pointer, if within PICK_PX; otherwise null. Ties: the first in
// the list. test (optional, the page's): test(x, y, node) -> true if the fabric at that grip point is not hidden by something in front
// of it (the chair's edge, a hand, the skirt); a grip point it rejects is not picked. This module does no occlusion test itself.
export function pick(x, y, pixels, test = null, maxPx = POINTER.PICK_PX) {
  let best = null, bd = Infinity;
  for (const g of pixels) {
    const d = Math.hypot(g.x - x, g.y - y);
    if (d <= maxPx && d < bd && (!test || test(x, y, g.node))) { bd = d; best = g; }
  }
  return best;
}

// the drag in metres (A1), the pointer (dx, dy) frame pixels from where it went down, at depth z (m)
export function dragMetres(cam, z, dx, dy) {
  const c = camColumns(cam);
  const sx = dx * z / cam.f, sy = -dy * z / cam.f;
  return [c.X[0] * sx + c.Y[0] * sy, c.X[1] * sx + c.Y[1] * sy, c.X[2] * sx + c.Y[2] * sy];
}

// ---------------------------------------------------------------------------------------------------- ZD: the patch's move
export const LIFT = 1.5;

// patchMove(D, n) -> X (a new array). D: the drag (metres, A1); n: the grip point's outward normal (made unit length here).
export function patchMove(D, n, lift = LIFT) {
  const nl = Math.hypot(n[0], n[1], n[2]);
  const nx = n[0] / nl, ny = n[1] / nl, nz = n[2] / nl;
  const Dn = D[0] * nx + D[1] * ny + D[2] * nz;
  const tx = D[0] - Dn * nx, ty = D[1] - Dn * ny, tz = D[2] - Dn * nz;
  const tl = Math.hypot(tx, ty, tz);
  if (Dn >= lift * tl) return [D[0], D[1], D[2]];
  const L = lift * tl;
  let X = [tx + L * nx, ty + L * ny, tz + L * nz];
  const xl = Math.hypot(X[0], X[1], X[2]), dl = Math.hypot(D[0], D[1], D[2]);
  if (xl > dl) { const s = dl / xl; X = [X[0] * s, X[1] * s, X[2] * s]; }
  return X;
}

// ---------------------------------------------------------------------------------------------------- tracks
// a track from legs: start pixel (x0, y0); legs = [{ to: [dx, dy] (px from the start), frames }, { hold: frames }, ...]; then up.
// Within a leg the pointer moves linearly (YB's ramp: at frame k of an N-frame leg, the fraction k / N) from where the last leg ended.
export function makeTrack(x0, y0, legs) {
  const s = [{ x: x0, y: y0, down: true }];
  let ox = 0, oy = 0;
  for (const L of legs) {
    if (L.hold !== undefined) {
      for (let k = 1; k <= L.hold; k++) s.push({ x: x0 + ox, y: y0 + oy, down: true });
      continue;
    }
    const [tx, ty] = L.to;
    for (let k = 1; k <= L.frames; k++) {
      const a = k / L.frames;
      s.push({ x: x0 + (ox + (tx - ox) * a), y: y0 + (oy + (ty - oy) * a), down: true });
    }
    ox = tx; oy = ty;
  }
  s.push({ x: x0 + ox, y: y0 + oy, down: false });
  return s;
}

// ---------------------------------------------------------------------------------------------------- the driver
// A track turned into grip, drag and release, frame by frame. pixels: the grip points' pixels at the pose (gripPixels). Returns
// { picked (the grip point or null), at(f) -> { grip: bool, D: [3] | null, pointer_px: [dx, dy], drag_m, release: bool } }.
// The grip is let go at the first sample that is up or whose drag is longer than the leash (that frame steps free, as YB's).
export function driver(cam, track, pixels, { test = null, leash = POINTER.LEASH, normalOf = null } = {}) {
  const s0 = track[0];
  const picked = s0 && s0.down ? pick(s0.x, s0.y, pixels, test) : null;
  let held = picked !== null;
  const n = picked && normalOf ? normalOf(picked.node) : null;   // ZD: the grip point's outward normal at the pose
  return {
    picked,
    normal: n,
    at(f) {
      if (!held) return { grip: false, D: null, X: null, pointer_px: [0, 0], drag_m: 0, release: false };
      const s = f < track.length ? track[f] : { x: s0.x, y: s0.y, down: false };
      const dx = s.x - s0.x, dy = s.y - s0.y;
      const D = dragMetres(cam, picked.z, dx, dy);
      const L = Math.hypot(D[0], D[1], D[2]);
      if (!s.down || L > leash) { held = false; return { grip: false, D: null, X: null, pointer_px: [0, 0], drag_m: L, release: true }; }
      const X = n ? patchMove(D, n) : D;   // ZD: the solver is handed X, not D; the leash is measured on D
      return { grip: true, D, X, pointer_px: [dx, dy], drag_m: L, release: false };
    },
  };
}
