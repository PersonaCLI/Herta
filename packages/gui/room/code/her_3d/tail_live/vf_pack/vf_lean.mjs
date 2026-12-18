// vf_lean.mjs (unit VG, 2026-12-14): files stored lean, handed over whole.
//
// A trimmed data file is kept on disk as "parts" and built again, with its old length and layout, when the engine asks for it. The
// engine's modules, shaders and checks do not change: whoever hands files to the engine (the study's window program, a Node tool, the
// app's host later) asks this reader instead of the disk.
//
// A recipe (see lean/<family>/recipes.mjs) is { kind, bytes, sha256, builtSha256, parts, uses, why, build(get) }:
//   kind "exact"       : the built bytes are the original file's (builtSha256 === sha256);
//   kind "unread-zero" : the built file has the original's length and equals it at every byte a shipped reader can read; the bytes no
//                        reader can read are zero.
// build(get) may ask only for its own parts and "uses" files; a "uses" file that is itself a recipe is built first, and must be an
// exact one (a file with zeroed bytes is never fed into another build).
//
// No import, no node: module, no DOM: this file runs in Node, in a page and in a worker.
//
// vf-lean-2 (after the review of 2026-12-14): names are looked up as own names only; a used recipe must be exact; every build in
// flight is shared by its askers, held or not, and sweep() never lets go of one that has not finished; a hold asked for while a
// build runs is kept; a built file that is a view into a larger buffer is copied, so what is handed over owns its buffer; with the
// hash check on, a build that wrote into a file it only uses is refused.

export const VF_LEAN_VERSION = "vf-lean-2";

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// recipes : { "<engine-relative path>": recipe }   (only the recipes that are switched on)
// raw     : async (engineRelativePath) => Uint8Array   a file as it is stored
// opt.sha256 : async (Uint8Array) => hex string. When given, every built file is checked against its recipe's builtSha256, and
//              every recipe-built file a build used is checked again afterwards (a build must not write into it).
// opt.note   : (event) => void.  { ev: "raw", path, bytes, for } for a stored file read on a recipe's behalf,
//                                { ev: "built", path, bytes, ms, kind } for a file built.
// opt.now    : () => milliseconds, for the "built" note (default: performance.now when there is one).
export function makeLean(recipesIn, raw, opt = {}) {
  const recipes = Object.create(null);   // no inherited names: "toString" is not a recipe
  for (const p of Object.keys(recipesIn)) recipes[p] = recipesIn[p];
  const paths = Object.keys(recipes);
  const is = (p) => own(recipes, p);
  for (const p of paths) {
    const r = recipes[p];
    if (!r || typeof r.build !== "function") throw new Error(`vf_lean: ${p}: no build()`);
    if (r.kind !== "exact" && r.kind !== "unread-zero") throw new Error(`vf_lean: ${p}: kind ${r.kind}`);
    if (!Number.isInteger(r.bytes) || r.bytes <= 0) throw new Error(`vf_lean: ${p}: bytes ${r.bytes}`);
    if (!Array.isArray(r.parts) || !Array.isArray(r.uses)) throw new Error(`vf_lean: ${p}: parts / uses must be lists`);
    if (r.kind === "exact" && r.builtSha256 !== r.sha256) throw new Error(`vf_lean: ${p}: an exact recipe whose built hash is not the original's`);
    for (const q of r.parts) if (is(q)) throw new Error(`vf_lean: ${p}: its part ${q} is itself a recipe`);
  }
  // A file other recipes use is built once and held, so its users share it, until drop() or until sweep() finds nobody asked for
  // it for a while (it is built again if asked for later). Only an exact file may be used.
  const shared = new Set();
  for (const p of paths) for (const u of recipes[p].uses) if (is(u)) {
    if (recipes[u].kind !== "exact") throw new Error(`vf_lean: ${p}: it uses ${u}, a file built with its unread bytes zeroed (only an exact file may be used)`);
    shared.add(u);
  }
  // No recipe may need itself, directly or through others.
  const state = new Map();
  const walk = (p, trail) => {
    if (state.get(p) === 2) return;
    if (state.get(p) === 1) throw new Error(`vf_lean: recipes need each other: ${[...trail, p].join(" -> ")}`);
    state.set(p, 1);
    for (const u of recipes[p].uses) if (is(u)) walk(u, [...trail, p]);
    state.set(p, 2);
  };
  for (const p of paths) walk(p, []);

  const now = opt.now || (typeof performance !== "undefined" && performance.now ? () => performance.now() : () => 0);
  const note = opt.note || null;
  const held = new Map();     // path -> { pr: Promise<Uint8Array>, last: when it was last asked for, done: its build has finished }
  const running = new Map();  // path -> Promise<Uint8Array>, for EVERY build in flight (its askers share it)
  const counts = { built: 0, builtBytes: 0, rawReads: 0, rawBytes: 0, ms: 0 };

  async function buildOne(p) {
    const r = recipes[p];
    const allowed = new Set([...r.parts, ...r.uses]);
    const t0 = now();
    const used = [];   // the recipe-built files this build was given
    const get = async (q) => {
      if (!allowed.has(q)) throw new Error(`vf_lean: ${p}: build asked for ${q}, which is neither a part nor a "uses" file of it`);
      if (is(q)) { const u = await read(q); used.push([q, u]); return u; }
      const b = await raw(q);
      if (!(b instanceof Uint8Array)) throw new Error(`vf_lean: ${p}: the reader gave no Uint8Array for ${q}`);
      counts.rawReads++; counts.rawBytes += b.byteLength;
      if (note) note({ ev: "raw", path: q, bytes: b.byteLength, for: p });
      return b;
    };
    let out = await r.build(get);
    if (!(out instanceof Uint8Array)) throw new Error(`vf_lean: ${p}: build gave no Uint8Array`);
    if (out.byteLength !== r.bytes) throw new Error(`vf_lean: ${p}: built ${out.byteLength} bytes, the file has ${r.bytes}`);
    if (out.byteOffset !== 0 || out.byteLength !== out.buffer.byteLength) out = new Uint8Array(out);   // a copy: what is handed over owns its buffer
    if (opt.sha256) {
      const h = await opt.sha256(out);
      if (h !== r.builtSha256) throw new Error(`vf_lean: ${p}: built file's sha256 ${h} is not ${r.builtSha256}`);
      for (const [q, u] of used) if ((await opt.sha256(u)) !== recipes[q].builtSha256) throw new Error(`vf_lean: ${p}: its build wrote into ${q}, a file it only uses`);
    }
    const ms = now() - t0;
    counts.built++; counts.builtBytes += out.byteLength; counts.ms += ms;
    if (note) note({ ev: "built", path: p, bytes: out.byteLength, ms, kind: r.kind });
    return out;
  }

  function hold_(p, pr) {
    const e = { pr, last: now(), done: false };
    held.set(p, e);
    pr.then(() => { e.done = true; e.last = now(); }, () => { if (held.get(p) === e) held.delete(p); });
  }

  // The file at an engine-relative path: built if a recipe is switched on for it, as stored otherwise.
  // The array returned for a held file is the held one: do not write into it.
  // hold = true (a caller that will come back for more of the same file, e.g. byte ranges of it): the built file is held like a
  // shared one, until drop() or sweep().
  function read(p, hold = false) {
    if (!is(p)) return raw(p);
    const h = held.get(p); if (h) { h.last = now(); return h.pr; }
    const keep = hold || shared.has(p);
    const g = running.get(p); if (g) { if (keep) hold_(p, g); return g; }
    const pr = buildOne(p);
    running.set(p, pr);
    const done = () => { if (running.get(p) === pr) running.delete(p); };
    pr.then(done, done);
    if (keep) hold_(p, pr);
    return pr;
  }

  return {
    has: is,
    read,
    drop: () => { held.clear(); },          // let go of the held files (a build still in flight is still shared by its askers)
    sweep: (idleMs) => { const t = now(); let n = 0; for (const [p, e] of held) if (e.done && t - e.last >= idleMs) { held.delete(p); n++; } return n; },   // ... of the finished ones nobody asked for in idleMs
    heldPaths: () => [...held.keys()],
    paths: () => paths.slice(),
    counts: () => ({ ...counts }),
  };
}

// The recipes that are switched on: index = { families: { "<key>": ["<path>", ...] } }, modules = { "<key>": { RECIPES } }.
// A path the index names that its family's module does not hold is an error; a recipe the index does not name stays off.
export function pickRecipes(index, modules) {
  const out = Object.create(null);
  const fams = index.families || {};
  for (const key of Object.keys(fams)) {
    const mod = own(modules, key) ? modules[key] : null;
    if (!mod || !mod.RECIPES) throw new Error(`vf_lean: no recipes module for family ${key}`);
    for (const p of fams[key]) {
      const r = own(mod.RECIPES, p) ? mod.RECIPES[p] : null;
      if (!r) throw new Error(`vf_lean: family ${key} has no recipe for ${p}`);
      if (own(out, p)) throw new Error(`vf_lean: two recipes for ${p}`);
      out[p] = r;
    }
  }
  return out;
}
