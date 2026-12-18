// JOB L4a, unit WA (own): THE TIMES AS DATA -> the fifteen weights. Reads wa_weights/tod.json (the plan's table, nothing else decides a
// weight, ruling 1). Arithmetic in float64 (the page writes the result into float32 uniforms); the gate tool wa_tod.py does the same.
//   rowAt(tod, minutes)          the table interpolated linearly in time (wraps at 24:00): { sun[3], sky[3], eOn, eOff }
//   lampDefault(tod, minutes)    on from 16:00 to 23:30 (the plan's "lamp's default"), off otherwise
//   weights15(row, lam)          [sun*e, sky*e, lam*e x3, e x3 (screen), sky*e (ceiling)], e = (1 - lam) eOff + lam eOn
//                                (lam = 1: e = eOn exactly; lam = 0: e = eOff exactly)
//   presetWeights(tod, name)     a named time: its time and lamp
//   lerp15(a, b, s)              (1 - s) a + s b per number (s = 1 gives b exactly, s = 0 gives a exactly)
export const WA_TOD_VERSION = "l4a-wa-tod-1";
export const toMin = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + (m || 0); };

export function rowAt(tod, minutes) {
  const R = tod.rows.map((r) => ({ t: toMin(r.t), sun: r.sun, sky: r.sky, eOn: r.exposure_on, eOff: r.exposure_off }));
  const t = ((minutes % 1440) + 1440) % 1440;
  for (let i = 0; i < R.length; i++) {
    const a = R[i], b = i + 1 < R.length ? R[i + 1] : { ...R[0], t: R[0].t + 1440 };
    if (t >= a.t && t < b.t) {
      const s = (t - a.t) / (b.t - a.t);
      const L = (x, y) => (s === 0 ? x : x + s * (y - x));
      return { t, sun: [0, 1, 2].map((c) => L(a.sun[c], b.sun[c])), sky: [0, 1, 2].map((c) => L(a.sky[c], b.sky[c])), eOn: L(a.eOn, b.eOn), eOff: L(a.eOff, b.eOff), from: a.t, to: b.t, s };
    }
  }
  throw new Error("WA: time outside the table " + minutes);
}

export function lampDefault(tod, minutes) {
  const [a, b] = tod.lamp_default_on.map(toMin);
  const t = ((minutes % 1440) + 1440) % 1440;
  return t >= a && t < b;
}

export function weights15(row, lam) {
  const e = lam === 1 ? row.eOn : lam === 0 ? row.eOff : (1 - lam) * row.eOff + lam * row.eOn;
  return [...row.sun.map((x) => x * e), ...row.sky.map((x) => x * e), lam * e, lam * e, lam * e, e, e, e, ...row.sky.map((x) => x * e)];
}

export function presetWeights(tod, name) {
  const p = tod.presets[name];
  if (!p) throw new Error("WA: no preset " + name);
  const row = rowAt(tod, toMin(p.t));
  const lam = p.lamp === "on" ? 1 : p.lamp === "off" ? 0 : (lampDefault(tod, toMin(p.t)) ? 1 : 0);
  return { name, t: p.t, lamp: lam, row, w: weights15(row, lam) };
}

export const lerp15 = (a, b, s) => a.map((x, i) => (s === 0 ? x : s === 1 ? b[i] : (1 - s) * x + s * b[i]));
