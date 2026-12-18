// The room's doors inside the app (ADR 0090, amendment 2026-12-14: the frame).
//
// The engine's host script (vc_window/host/room_host.mjs) was built in a
// window of its own, where a preload gave it three doors: `viBridge` (its
// settings and the port to the data worker), `vcHost` (the study's
// recorder) and `vjRoom` (messages to and from its host). In the app the
// room is a frame with no preload, so this module gives it the same three
// doors over the one channel a frame has: messages with the page that
// frames it.
//
// - The framer is the interface, and nothing else: the room's content
//   policy lets no other page frame it. A message is taken only from the
//   parent window, at the parent's origin; one is sent only to that origin.
// - The data worker's port comes from the parent once, and is handed to the
//   engine's reader exactly as the preload handed it: posted to this
//   window, at its own origin.
// - A ping is answered here, in the message handler, never from a frame of
//   the room's drawing. The answer says whether the engine's host script
//   has taken its door yet (`up`).
// - Every key pressed in the room is told to the interface by its name and
//   modifiers. The room has no text field; the interface decides which
//   keys are its own.
// - Whether the pointer is near the top edge is told too (amendment
//   2026-12-18, 4): the interface cannot see the pointer over the frame,
//   and shows the window's own buttons while it is there. Told on change
//   only, never per move.
// - A press in the room is told as well (build step 7): main counts the
//   minutes without one before the touchable scene is let go, and builds
//   it again at the next. Told at most once a second, and never where it
//   was: no position leaves the room.
// - Nothing is written, recorded or reported: those doors of the study
//   answer and do nothing.
// - The engine's settings are answered only once the frame has a size.

export const DOOR_VERSION = 3;
const TAG = "herta-room";
/** The band along the top edge that shows the window's buttons, in CSS px:
 *  near inside it, no longer near below the second line (so a pointer
 *  resting on the line does not flicker them). */
export const EDGE_NEAR_PX = 56;
export const EDGE_AWAY_PX = 72;
/** A press is told at most this often, in ms. */
export const PRESS_EVERY_MS = 1000;

/** Put the three doors on `win`. Returns what a test wants to look at. */
export function installDoor(win) {
  const parent = win.parent;
  const origins = win.location.ancestorOrigins;
  const app = origins && origins.length > 0 ? origins[0] : null;
  const framed = parent !== win && typeof app === "string" && app !== "null";

  let nextId = 0;
  const waiting = new Map();
  let onRoom = null;
  const early = [];
  let dataPort = null;
  let portGiven = false;
  let wantPort = null;

  const post = (m) => {
    if (framed) parent.postMessage({ kind: TAG, ...m }, app);
  };
  const ask = (what) =>
    new Promise((ok, no) => {
      if (!framed) {
        no(new Error("the room is not framed by the app"));
        return;
      }
      const id = ++nextId;
      waiting.set(id, ok);
      post({ t: "ask", id, what });
    });

  const givePort = () => {
    if (dataPort === null || wantPort === null || portGiven) return;
    portGiven = true;
    win.postMessage({ kind: "vi-port" }, win.location.origin, [dataPort]);
    // The answer the study's main gave: the engine's reader reads `ok`, and
    // takes anything else as "no port" before the port's message arrives.
    wantPort({ ok: true });
  };

  win.addEventListener("message", (e) => {
    if (!framed || e.source !== parent || e.origin !== app) return;
    const m = e.data;
    if (!m || m.kind !== TAG) return;
    if (m.t === "port") {
      if (dataPort === null && e.ports && e.ports[0]) {
        dataPort = e.ports[0];
        givePort();
      }
    } else if (m.t === "answer") {
      const w = waiting.get(m.id);
      if (w) {
        waiting.delete(m.id);
        w(m.v);
      }
    } else if (m.t === "ping") {
      post({ t: "pong", n: m.n, up: onRoom !== null });
    } else if (m.t === "msg" && m.m) {
      if (onRoom) onRoom(m.m);
      else if (early.length < 100) early.push(m.m);
    }
  });

  win.addEventListener(
    "keydown",
    (e) => {
      post({
        t: "key",
        key: String(e.key).slice(0, 24),
        code: String(e.code).slice(0, 24),
        ctrl: e.ctrlKey === true,
        alt: e.altKey === true,
        shift: e.shiftKey === true,
        meta: e.metaKey === true,
        repeat: e.repeat === true,
      });
    },
    true,
  );

  // The top edge. A pointer that leaves the frame through the top goes to
  // the app's strip or the window's buttons, which keep them shown: then
  // nothing is said. Leaving by any other side, it is away.
  let near = false;
  const edge = (now) => {
    if (now === near) return;
    near = now;
    post({ t: "edge", near: now });
  };
  // A press, or a pointer held down and moved: the room is being touched.
  // Timed by the event's own stamp, so nothing here reads a clock.
  let pressedAt = null;
  const press = (e) => {
    const t = Number(e.timeStamp);
    const timed = Number.isFinite(t);
    if (
      timed &&
      pressedAt !== null &&
      t >= pressedAt &&
      t - pressedAt < PRESS_EVERY_MS
    )
      return;
    pressedAt = timed ? t : null;
    post({ t: "press" });
  };
  win.addEventListener("pointerdown", press, true);

  win.addEventListener(
    "pointermove",
    (e) => {
      if (e.buttons > 0) press(e);
      if (!near && e.clientY < EDGE_NEAR_PX) edge(true);
      else if (near && e.clientY > EDGE_AWAY_PX) edge(false);
    },
    true,
  );
  win.addEventListener(
    "pointerout",
    (e) => {
      if (e.relatedTarget !== null && e.relatedTarget !== undefined) return;
      if (e.clientY < EDGE_NEAR_PX) return;
      edge(false);
    },
    true,
  );
  win.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType !== "touch" || !(e.clientY < EDGE_NEAR_PX)) return;
      near = true;
      post({ t: "edge", near: true, tap: true });
    },
    true,
  );

  // A frame has no size until the page that frames it has laid it out, and
  // from another process that does not happen at once. The engine's host
  // script reads the window's size right after its settings and stops,
  // without a word, if it is zero: a second entry was quick enough to get
  // there first (found by the proof in the app, 2026-12-18). So the
  // settings are not answered before the frame has a size.
  const sized = () =>
    new Promise((ok) => {
      const has = () => win.innerWidth > 0 && win.innerHeight > 0;
      if (has()) {
        ok();
        return;
      }
      const look = () => {
        if (!has()) return;
        win.removeEventListener("resize", look);
        clearInterval(timer);
        ok();
      };
      win.addEventListener("resize", look);
      const timer = setInterval(look, 50);
    });

  let config = null;
  let host = null;
  const nothing = () => Promise.resolve(false);

  win.viBridge = Object.freeze({
    config: () => {
      if (config === null) config = ask("config");
      return config;
    },
    write: () => Promise.resolve({ path: null, bytes: 0, dropped: true }),
    log: nothing,
    report: nothing,
    wantPort: () =>
      new Promise((ok) => {
        wantPort = ok;
        givePort();
      }),
  });
  win.vcHost = Object.freeze({
    settings: () => {
      if (host === null) {
        host = Promise.all([ask("host"), sized()]).then(([v]) => v);
      }
      return host;
    },
    rec: nothing,
    counts: nothing,
    log: nothing,
    onStats: () => {},
  });
  win.vjRoom = Object.freeze({
    send: (m) => {
      post({ t: "room", m });
      return Promise.resolve(true);
    },
    onMessage: (cb) => {
      onRoom = cb;
      while (early.length > 0) cb(early.shift());
    },
    testRead: () => Promise.reject(new Error("no test file in the app")),
    capture: () => Promise.reject(new Error("no capture in the app")),
  });

  post({ t: "hello", door: DOOR_VERSION });
  return { framed, app };
}

if (typeof window !== "undefined" && window.viBridge === undefined) {
  installDoor(window);
}
