import { EventDispatcher } from "three";
import { texture } from "three/tsl";
import {
  QuadMesh,
  EventDispatcher as WebGPUEventDispatcher,
} from "three/webgpu";
import { describe, expect, it } from "vitest";
import { watchDisposeListeners } from "./shared-listeners.js";

type Events = { dispose: object; other: object };
const listener = (): (() => void) => () => undefined;

describe("watchDisposeListeners", () => {
  it("removes the dispose listeners added while it was open and no others", () => {
    const target = new EventDispatcher<Events>();
    const earlier = listener();
    const during = listener();
    const another = listener();
    const unrelated = listener();
    const after = listener();
    target.addEventListener("dispose", earlier);
    const close = watchDisposeListeners();
    target.addEventListener("dispose", during);
    target.addEventListener("dispose", another);
    target.addEventListener("other", unrelated);
    close();
    target.addEventListener("dispose", after);
    expect(target.hasEventListener("dispose", earlier)).toBe(true);
    expect(target.hasEventListener("dispose", during)).toBe(false);
    expect(target.hasEventListener("dispose", another)).toBe(false);
    expect(target.hasEventListener("other", unrelated)).toBe(true);
    expect(target.hasEventListener("dispose", after)).toBe(true);
  });

  it("may be closed twice, and leaves a listener its owner already removed", () => {
    const target = new EventDispatcher<Events>();
    const gone = listener();
    const close = watchDisposeListeners();
    target.addEventListener("dispose", gone);
    target.removeEventListener("dispose", gone);
    close();
    close();
    const later = listener();
    target.addEventListener("dispose", later);
    close();
    expect(target.hasEventListener("dispose", later)).toBe(true);
  });

  it("keeps a listener added under two watches until the last one closes", () => {
    const shared = new EventDispatcher<Events>();
    const first = listener();
    const both = listener();
    const second = listener();
    const closeFirst = watchDisposeListeners();
    shared.addEventListener("dispose", first);
    const closeSecond = watchDisposeListeners();
    shared.addEventListener("dispose", both);
    closeFirst();
    shared.addEventListener("dispose", second);
    expect(shared.hasEventListener("dispose", first)).toBe(false);
    expect(shared.hasEventListener("dispose", both)).toBe(true);
    expect(shared.hasEventListener("dispose", second)).toBe(true);
    closeSecond();
    expect(shared.hasEventListener("dispose", both)).toBe(false);
    expect(shared.hasEventListener("dispose", second)).toBe(false);
  });

  it("goes on noting past the length at which it clears dead notes", () => {
    const target = new EventDispatcher<Events>();
    const close = watchDisposeListeners();
    const kept: (() => void)[] = [];
    for (let i = 0; i < 5000; i += 1) {
      const one = listener();
      target.addEventListener("dispose", one);
      if (i % 100 === 0) kept.push(one);
      else target.removeEventListener("dispose", one);
    }
    close();
    expect(kept.some((one) => target.hasEventListener("dispose", one))).toBe(
      false,
    );
  });

  // The facts of three this stands on. A three upgrade that changes one
  // must fail here, not leak a renderer per scene again.
  it("three's two entries share one EventDispatcher", () => {
    expect(WebGPUEventDispatcher).toBe(EventDispatcher);
  });

  it("three's shared resources take their listeners through it", () => {
    const quad = new QuadMesh().geometry;
    const empty = texture().value;
    const onQuad = listener();
    const onEmpty = listener();
    const close = watchDisposeListeners();
    quad.addEventListener("dispose", onQuad);
    empty.addEventListener("dispose", onEmpty);
    expect(quad.hasEventListener("dispose", onQuad)).toBe(true);
    close();
    expect(quad.hasEventListener("dispose", onQuad)).toBe(false);
    expect(empty.hasEventListener("dispose", onEmpty)).toBe(false);
  });
});
