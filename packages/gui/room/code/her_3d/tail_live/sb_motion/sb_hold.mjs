// SB (job L7c), step 6: THE HOLD's asked rates (the trial's derivHeld, gimbal_try.mjs T4, rebuilt here; own code).
// While a pointer holds a part, the joints from the fixed frame down to that part's body are asked for the rates
//   ws = GAIN * A^T (A A^T + LAMBDA^2 I)^-1 e          (damped least squares on the screen error e, px)
// where A (2 x k) is d(screen point)/d(held joints) in px per rad and e = where the pointer wants the point minus where
// it is (px). LAMBDA = 6 px per rad, GAIN = 30 per s; the asked rates' length is limited to WMAX = 12 rad/s; the held
// joints' rates are brought to the asked ones at TRACK = 60 per s (their acceleration is TRACK (ws - w)).
// No dependency; plain float64 arithmetic in a fixed order; loads in Node and in a page.
export const HOLD = { LAMBDA2: 36, GAIN: 30, WMAX: 12, TRACK: 60 };

// cols: k columns, each [dx, dy] (px per rad); e: [ex, ey] (px). Returns { ws: [k], asked: |ws| after the limit, raw: before }
export function dlsRates(cols, e) {
  const k = cols.length;
  let b00 = HOLD.LAMBDA2, b01 = 0, b11 = HOLD.LAMBDA2;
  for (let j = 0; j < k; j++) {
    const c = cols[j];
    b00 += c[0] * c[0]; b01 += c[0] * c[1]; b11 += c[1] * c[1];
  }
  const det = b00 * b11 - b01 * b01;
  const u0 = (b11 * e[0] - b01 * e[1]) / det, u1 = (b00 * e[1] - b01 * e[0]) / det;
  const ws = [];
  let n2 = 0;
  for (let j = 0; j < k; j++) {
    const w = HOLD.GAIN * (cols[j][0] * u0 + cols[j][1] * u1);
    ws.push(w);
    n2 += w * w;
  }
  const raw = Math.sqrt(n2);
  let asked = raw;
  if (raw > HOLD.WMAX) {
    const f = HOLD.WMAX / raw;
    let m2 = 0;
    for (let j = 0; j < k; j++) { ws[j] = ws[j] * f; m2 += ws[j] * ws[j]; }
    asked = Math.sqrt(m2);
  }
  return { ws, asked, raw };
}

// the smaller and larger singular values of A (2 x k), px per rad (a ring edge-on to the camera makes the smaller one 0)
export function singular2(cols) {
  let a = 0, b = 0, c = 0;
  for (let j = 0; j < cols.length; j++) { a += cols[j][0] * cols[j][0]; b += cols[j][0] * cols[j][1]; c += cols[j][1] * cols[j][1]; }
  const m = (a + c) / 2, d = Math.sqrt(((a - c) / 2) * ((a - c) / 2) + b * b);
  const lo = m - d;
  return [Math.sqrt(lo > 0 ? lo : 0), Math.sqrt(m + d)];
}
