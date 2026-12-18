import { EventDispatcher } from "three/webgpu";

/**
 * Listeners a scene leaves on objects that outlive it.
 *
 * three (r185) has module-level resources that every renderer draws with:
 * the one geometry of its full-screen passes, the empty textures of its
 * texture nodes, the lookup texture of its lighting model, and others, some
 * of them private to three. A renderer adds a `dispose` listener to every
 * resource it draws and takes it away only when that resource, or for a
 * render object its material, is disposed. Nobody disposes the shared ones,
 * and neither the passes' `dispose()` nor the renderer's removes the
 * listeners. So every disposed renderer stayed reachable from them, with its
 * GPU device and whatever its closures hold: about 9 MB of buffers, 2.5 MB
 * of heap and one device for every scene built (found 2026-12-18 in a heap
 * snapshot, when the room began unmounting the card's scene at every visit,
 * ADR 0090 §3).
 *
 * `watchDisposeListeners()` opens a watch: every `dispose` listener added to
 * a three object from then on is noted, weakly. The function it returns
 * closes the watch and removes those that are still registered. It is
 * called last, after the scene has disposed its own resources and its
 * renderer: what is still registered then is either on a shared object,
 * which is the leak, or on an object of the scene that is garbage anyway.
 *
 * Two scenes can be alive at once for a moment (a build that was abandoned
 * runs to its next checkpoint). A listener added while several watches are
 * open is removed when the last of them closes, so one scene's end never
 * takes a listener from a scene that still draws.
 *
 * The notes are taken by wrapping `EventDispatcher.prototype
 * .addEventListener` once; with no watch open the wrapper only calls
 * three's own method.
 */

type Listener = (event: never) => void;

interface Dispatcher {
  addEventListener(type: string, listener: Listener): void;
  hasEventListener(type: string, listener: Listener): boolean;
  removeEventListener(type: string, listener: Listener): void;
}

interface Entry {
  readonly target: WeakRef<Dispatcher>;
  readonly listener: WeakRef<Listener>;
  /** The watches open when it was added that have not closed yet. */
  owners: number;
}

interface Watch {
  entries: Entry[];
  compactAt: number;
}

/** A watch's list is cleared of dead notes when it reaches this length. */
const COMPACT_AT = 2048;

const open = new Set<Watch>();
let installed = false;

function registered(entry: Entry): boolean {
  const target = entry.target.deref();
  const listener = entry.listener.deref();
  return (
    target !== undefined &&
    listener !== undefined &&
    target.hasEventListener("dispose", listener)
  );
}

function note(target: Dispatcher, listener: Listener): void {
  const entry: Entry = {
    target: new WeakRef(target),
    listener: new WeakRef(listener),
    owners: open.size,
  };
  for (const watch of open) {
    if (watch.entries.length >= watch.compactAt) {
      watch.entries = watch.entries.filter(registered);
      watch.compactAt = Math.max(COMPACT_AT, watch.entries.length * 2);
    }
    watch.entries.push(entry);
  }
}

function install(): void {
  if (installed) return;
  installed = true;
  const proto = EventDispatcher.prototype as unknown as Dispatcher;
  const add = proto.addEventListener;
  proto.addEventListener = function (
    this: Dispatcher,
    type: string,
    listener: Listener,
  ): void {
    add.call(this, type, listener);
    if (type === "dispose" && open.size > 0) note(this, listener);
  };
}

export function watchDisposeListeners(): () => void {
  install();
  const watch: Watch = { entries: [], compactAt: COMPACT_AT };
  open.add(watch);
  return () => {
    if (!open.delete(watch)) return;
    for (const entry of watch.entries) {
      entry.owners -= 1;
      if (entry.owners > 0) continue;
      const target = entry.target.deref();
      const listener = entry.listener.deref();
      if (target !== undefined && listener !== undefined) {
        target.removeEventListener("dispose", listener);
      }
    }
    watch.entries = [];
  };
}
