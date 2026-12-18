// VJ (unit VJ, 2026-12-16; APP_PAGE_PLAN.md decision 9): THE LEG'S SWING BY ITSELF. Own code, every line VJ. A pure module (no DOM, no
// clock of its own, no randomness but its seeded generator): WHEN the touchable scene asks the feed for a swing. WHAT a swing is stays the
// feed's: the page gives the feed a key "S" event at that tick, through the feed's own key path, so the feed's rule (the leg still, the
// stocking not held) decides whether it swings.
//   const G = createSwingGen(seed)            ONE per page life (the generator is seeded once): G.next() -> a wait in ms, uniform in
//                                             [WAIT_MIN_MS, WAIT_MAX_MS] (mulberry32 on the seed; the n-th wait depends only on seed and n)
//   const S = createSwingSchedule(G, opts)    ONE per touchable session (the first wait of a session is FIRST_MS)
//   S.tick(ms, pointer)   -> true when this tick is the one that gives the feed its "S"; ms = the live module's clock (strictly
//                            increasing), pointer = { down: bool, lastUpMs: number|null } after this tick's events, read by the page
//                            from the feed's events. Rule (all of it): a swing is asked at the first tick where
//                              - swing is on (S.on), still mode is off (S.still false),
//                              - no pointer is down,
//                              - ms - quietFrom >= wait, where quietFrom = the latest of the session's frame 0, the last pointer-up and
//                                the last swing asked, and wait = FIRST_MS for the session's first swing, then G.next() for each next.
//   S.on / S.still        switches (the page's swing and still messages)
//   S.asked               [{ ms, n }] the swings asked in this session (at most 64 kept; S.nAsked counts all)
// Nothing here knows frames: under fixed ticks the frames the schedule names are the first ticks whose ms passes the due time.
export const VJ_SWING_VERSION = "vj-swing-1";   // VJ
export const FIRST_MS = 90000, WAIT_MIN_MS = 240000, WAIT_MAX_MS = 600000;   // VJ: the orchestrator's numbers (decision 9), to be tuned with the owner
export const DEFAULT_SEED = 20261216;   // VJ: the fixed default (swingseed=)
export const GRACE_MS = 1500;   // app (2026-12-18): with restart off, a swing waits this long after the pointer is let go

export function createSwingGen(seed = DEFAULT_SEED, { minMs = WAIT_MIN_MS, maxMs = WAIT_MAX_MS } = {}) {   // VJ: mulberry32, 32-bit state, seeded once   // app (2026-12-18): the waits' bounds may be given (swingmin=, swingmax=)
  let a = (Number(seed) >>> 0) || 1;   // VJ
  let n = 0;   // VJ
  const u = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };   // VJ
  return { seed: Number(seed) >>> 0, next() { n++; return minMs + u() * (maxMs - minMs); }, get drawn() { return n; } };   // VJ
}

// app (2026-12-18, the owner: "yes, change it"): restart = false means a pointer-up no longer starts the wait again (the wait counts from
// the session's frame 0 and from the last swing asked); a swing is then only held back while a pointer is down and for graceMs after it
// is let go. restart = true (the default) is VJ's rule, unchanged.
export function createSwingSchedule(G, { firstMs = FIRST_MS, on = true, still = false, restart = true, graceMs = GRACE_MS } = {}) {   // VJ
  const S = { on, still, asked: [], nAsked: 0, quietFrom: null, wait: firstMs, n: 0 };   // VJ: n = swings asked in this session
  S.tick = (ms, pointer) => {   // VJ
    if (S.quietFrom === null) S.quietFrom = ms;   // VJ: the session's frame 0
    if (restart && pointer && pointer.lastUpMs !== null && pointer.lastUpMs !== undefined && pointer.lastUpMs > S.quietFrom) S.quietFrom = pointer.lastUpMs;   // VJ
    if (pointer && pointer.down) return false;   // VJ: never while a pointer is down
    if (!S.on || S.still) return false;   // VJ: never in still mode, never when switched off
    if (!restart && pointer && pointer.lastUpMs !== null && pointer.lastUpMs !== undefined && ms - pointer.lastUpMs < graceMs) return false;   // app: not in the moment after the pointer is let go
    if (ms - S.quietFrom < S.wait) return false;   // VJ
    S.n++; S.nAsked++; S.quietFrom = ms; S.wait = G.next();   // VJ: the next wait drawn now (the n-th draw of the page life's generator)
    S.asked.push({ ms, n: S.nAsked }); if (S.asked.length > 64) S.asked.splice(0, S.asked.length - 64);   // VJ: bounded
    return true;   // VJ
  };   // VJ
  return S;   // VJ
}

// VJ: the frames a schedule names for a list of tick times and pointer events (Node tests, and the gate's expected frames): events are
// { ms, type: "down" | "up" | "cancel" | "leave" | ... } in time order; an event counts at the first tick whose ms >= its ms.
export function plannedFrames(ticks, events, { seed = DEFAULT_SEED, firstMs = FIRST_MS, sessions = 1, gen = null } = {}) {   // VJ
  const G = gen || createSwingGen(seed);   // VJ
  const out = [];   // VJ
  for (let s = 0; s < sessions; s++) {   // VJ
    const S = createSwingSchedule(G, { firstMs });   // VJ
    const P = { down: false, lastUpMs: null };   // VJ
    let k = 0;   // VJ
    const frames = [];   // VJ
    for (let p = 0; p < ticks.length; p++) {   // VJ
      const ms = ticks[p];   // VJ
      while (k < events.length && events[k].ms <= ms) { const e = events[k++]; if (e.type === "down") P.down = true; else if (e.type === "up" || e.type === "cancel" || e.type === "leave") { if (P.down) P.lastUpMs = e.ms; P.down = false; } }   // VJ
      if (S.tick(ms, P)) frames.push(p);   // VJ
    }   // VJ
    out.push(frames);   // VJ
  }   // VJ
  return sessions === 1 ? out[0] : out;   // VJ
}
