import { useEffect, useSyncExternalStore } from "react";
import {
  normalizeRoomSettings,
  ROOM_SETTINGS_DEFAULT,
  type RoomAdapterWire,
  type RoomDecisionView,
  type RoomSettings,
} from "../../../shared/room.js";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { HertaBridge } from "../../ipc/bridge-types.js";
import { afterLaunch } from "../../lib/launch-gate.js";

/**
 * Whether the room is offered (ADR 0090 §2, §11): the Trailblazer's
 * settings and main's decision, kept here for the top bar's button, the
 * room's layer and Settings → 离屏. Main reads the settings at every
 * decision, so a change asks for the decision again and the button comes or
 * goes without a restart. It is asked again too when a visit has ended,
 * since a form that failed is not offered again in the run, and when
 * Settings → 离屏 opens, since the memory that is free has changed.
 *
 * Before the first decision the interface reports the adapter WebGPU gives
 * this page, which the form rule needs: an adapter is asked for, never a
 * device.
 */

export interface RoomOffer {
  /** The bridge has a room at all (`roomDecision`). */
  readonly available: boolean;
  /** null until read. */
  readonly settings: RoomSettings | null;
  /** null until read. */
  readonly decision: RoomDecisionView | null;
  readonly loadFailed: boolean;
}

interface GpuAdapterLike {
  readonly isFallbackAdapter?: boolean;
  readonly info?: {
    readonly isFallbackAdapter?: boolean;
    readonly vendor?: string;
  };
  readonly features: Iterable<string>;
  readonly limits: object;
}
export interface GpuLike {
  requestAdapter(opts?: {
    powerPreference?: "low-power" | "high-performance";
  }): Promise<GpuAdapterLike | null>;
}

/** The adapter this page is given, as main's form rule reads it. */
export async function probeRoomAdapter(
  gpu: GpuLike | undefined,
): Promise<RoomAdapterWire | null> {
  if (gpu === undefined) return null;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: "low-power" });
    if (adapter === null) return null;
    const limits: Record<string, number> = {};
    // The limits are the interface's attributes: a `for…in` reads them.
    for (const name in adapter.limits) {
      const v = (adapter.limits as Record<string, unknown>)[name];
      if (typeof v === "number" && Number.isFinite(v)) limits[name] = v;
    }
    return {
      isFallback:
        adapter.isFallbackAdapter === true ||
        adapter.info?.isFallbackAdapter === true,
      features: [...adapter.features].filter((f) => typeof f === "string"),
      limits,
      vendor: adapter.info?.vendor ?? "",
    };
  } catch {
    return null;
  }
}

interface OfferStore {
  value: RoomOffer;
  started: boolean;
  readonly listeners: Set<() => void>;
}

const stores = new WeakMap<HertaBridge, OfferStore>();

function storeFor(bridge: HertaBridge): OfferStore {
  let s = stores.get(bridge);
  if (s === undefined) {
    s = {
      value: {
        available: bridge.roomDecision !== undefined,
        settings: null,
        decision: null,
        loadFailed: false,
      },
      started: false,
      listeners: new Set(),
    };
    stores.set(bridge, s);
  }
  return s;
}

function update(s: OfferStore, next: Partial<RoomOffer>): void {
  s.value = { ...s.value, ...next };
  for (const l of s.listeners) l();
}

async function readDecision(bridge: HertaBridge, s: OfferStore): Promise<void> {
  if (bridge.roomDecision === undefined) return;
  try {
    const d = await bridge.roomDecision();
    update(s, {
      decision: {
        form: d?.form ?? null,
        passed: Array.isArray(d?.passed) ? d.passed : [],
      },
    });
  } catch {
    update(s, { decision: { form: null, passed: [] } });
  }
}

function realGpu(): GpuLike | undefined {
  if (typeof navigator === "undefined") return undefined;
  return (navigator as Navigator & { gpu?: GpuLike }).gpu;
}

/** Read the settings, report the adapter, then ask for the decision: once
 *  per bridge, after the opening (the adapter is a GPU-process round trip
 *  the opening's frames should not share). */
function load(
  bridge: HertaBridge,
  s: OfferStore,
  gpu: () => GpuLike | undefined,
): void {
  if (s.started || bridge.roomDecision === undefined) return;
  s.started = true;
  afterLaunch("opening", () => {
    void (async () => {
      try {
        const stored =
          bridge.roomSettings !== undefined
            ? await bridge.roomSettings()
            : ROOM_SETTINGS_DEFAULT;
        update(s, { settings: normalizeRoomSettings(stored) });
      } catch {
        update(s, { settings: ROOM_SETTINGS_DEFAULT, loadFailed: true });
      }
      bridge.roomAdapter?.(await probeRoomAdapter(gpu()));
      await readDecision(bridge, s);
    })();
  });
}

/**
 * Change the settings: shown at once, stored by main, then the decision is
 * read again. A failed write puts the old settings back and answers false.
 */
export async function setRoomSettings(
  bridge: HertaBridge,
  next: RoomSettings,
): Promise<boolean> {
  const s = storeFor(bridge);
  const before = s.value.settings;
  update(s, { settings: next });
  if (bridge.roomSetSettings === undefined) return true;
  try {
    const saved = await bridge.roomSetSettings(next);
    update(s, { settings: normalizeRoomSettings(saved) });
    await readDecision(bridge, s);
    return true;
  } catch {
    update(s, { settings: before });
    return false;
  }
}

/**
 * Ask main for its decision again, and resolve to the offer as it then
 * stands. Nothing is asked before the first decision: main has no word of
 * the adapter until then.
 */
export async function refreshRoomDecision(
  bridge: HertaBridge,
): Promise<RoomOffer> {
  const s = storeFor(bridge);
  if (s.value.decision !== null) await readDecision(bridge, s);
  return s.value;
}

/** The room's offer for this bridge, loaded on first use. */
export function useRoomOffer(
  gpu: () => GpuLike | undefined = realGpu,
): RoomOffer {
  const { bridge } = useHertaBridge();
  const s = storeFor(bridge);
  useEffect(() => {
    load(bridge, s, gpu);
  }, [bridge, s, gpu]);
  return useSyncExternalStore(
    (l) => {
      s.listeners.add(l);
      return () => s.listeners.delete(l);
    },
    () => s.value,
  );
}

/** The room is offered now: the bridge has it, the setting is on, and
 *  main's decision names a form. */
export function roomOffered(offer: RoomOffer): boolean {
  return (
    offer.available &&
    offer.settings?.on === true &&
    offer.decision !== null &&
    offer.decision.form !== null
  );
}
