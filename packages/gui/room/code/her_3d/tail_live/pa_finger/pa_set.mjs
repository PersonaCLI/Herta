// JOB L7a, unit PA: the core module handed to the UNCHANGED fc_ramp/chain/sim_core_fb.mjs in place of
// combined1/run/core.mjs. Own code (the idea is the orchestrator's trial, core_wrap.mjs; nothing is imported from it).
// sim_core_fb.mjs uses exactly two things of its core module: buildSet(js, rest, opts) and P_STAGE1. This module gives
// both from the real core.mjs (handed in by _configure, so the same file works in Node and in a page's Worker, whatever
// URL the real core has there), and replaces ONE thing: the set's `finger` (the recorded 240 Hz stroke) by the hook given
// to _configure. Everything else buildSet returns (data: rest, held, count, capsules + lidCapsules, ...) is core.mjs's own.
// pa_core.mjs is the only caller; a hook is consumed by the next buildSet, so cores are created one at a time.
let base = null, pending = null, last = null;
export let P_STAGE1 = undefined;   // a live binding: set by _configure before sim_core_fb.mjs reads it

export function _configure(coreModule, hook) {
  base = coreModule;
  P_STAGE1 = coreModule.P_STAGE1;
  pending = hook;
}

export function buildSet(js, rest, opts) {
  if (!base || !pending) throw new Error("pa_set: _configure(core, hook) first");
  const hook = pending;
  pending = null;
  const S = base.buildSet(js, rest, opts);
  S.recordedFinger = S.finger;   // kept, unused by the core
  S.finger = (t0, t1) => hook(t0, t1);
  last = S;
  return S;
}

export function _lastSet() { return last; }
