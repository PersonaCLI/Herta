import type { ipcMain } from "electron";
import { CMD } from "../../preload/channels.js";
import {
  type RoomAdapterWire,
  type RoomDecisionView,
  type RoomEventWire,
  type RoomPageReportWire,
  type RoomSettings,
  readRoomInterfaceFacts,
} from "../../shared/room.js";
import type { RoomAdapterReport } from "./room-form.js";
import type { RoomHost, RoomHostEvent, RoomPageReport } from "./room-host.js";
import type { RoomSettingsStore } from "./room-settings.js";

/**
 * The room's calls from the interface (ADR 0090 §5). Every argument is
 * read as untrusted and cut to size before the host sees it, and a call is
 * taken only from the window's own page: the room's frame is in the same
 * window, and although it has no preload, the rule is checked here too.
 */

/** The wire's event is the host's, shape for shape. */
const _wire = (e: RoomHostEvent): RoomEventWire => e;
void _wire;

const MAX_FEATURES = 64;
const MAX_LIMITS = 96;
const MAX_NAME = 64;

const short = (v: unknown, max: number): string | undefined =>
  typeof v === "string" ? v.slice(0, max) : undefined;

/** An adapter report, or null for none or for one that is not a report. */
export function parseAdapterReport(v: unknown): RoomAdapterReport | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Partial<Record<keyof RoomAdapterWire, unknown>>;
  if (typeof r.isFallback !== "boolean") return null;
  if (!Array.isArray(r.features)) return null;
  if (typeof r.limits !== "object" || r.limits === null) return null;
  const features: string[] = [];
  for (const f of r.features.slice(0, MAX_FEATURES)) {
    if (typeof f === "string" && f.length <= MAX_NAME) features.push(f);
  }
  const limits: Record<string, number> = {};
  let n = 0;
  for (const [name, value] of Object.entries(r.limits)) {
    if (n >= MAX_LIMITS) break;
    if (name.length > MAX_NAME || name === "__proto__") continue;
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    limits[name] = value;
    n += 1;
  }
  return {
    isFallback: r.isFallback,
    features,
    limits,
    vendor: (short(r.vendor, MAX_NAME) ?? "").toLowerCase(),
  };
}

/** A page report cut down to the words the host reads. */
export function parsePageReport(v: unknown): RoomPageReport {
  if (typeof v !== "object" || v === null) return {};
  const m = v as RoomPageReportWire;
  return {
    kind: short(m.kind, MAX_NAME),
    what: short(m.what, MAX_NAME),
    why: short(m.why, 400),
    state: short(m.state, MAX_NAME),
    from: short(m.from, MAX_NAME),
  };
}

/**
 * How many approvals wait, read from what the session sends the interface:
 * an overlay event, or a session's reset. null: this message says nothing
 * of it. `current` answers when events were dropped.
 */
export function approvalsWaiting(
  channel: "overlay" | "reset",
  payload: unknown,
  current: () => boolean,
): number | null {
  if (typeof payload !== "object" || payload === null) return null;
  if (channel === "reset") {
    const o = (payload as { overlay?: unknown }).overlay;
    return o === null || o === undefined ? 0 : 1;
  }
  const kind = (payload as { kind?: unknown }).kind;
  if (kind === "pending") return 1;
  if (kind === "resolved") return 0;
  if (kind === "dropped") return current() ? 1 : 0;
  return null;
}

export interface RoomIpcDeps {
  /**
   * The host, once the manifest is read; null when this build carries no
   * room. A call that arrives first waits for it, so none is lost.
   */
  readonly host: Promise<RoomHost | null>;
  /** True when the call came from the window's own page, not a frame in it. */
  readonly fromApp: (event: unknown) => boolean;
  /** The room's settings (ADR 0090 §11), read and written like Flow's. */
  readonly settings: Pick<RoomSettingsStore, "get" | "set">;
}

export function registerRoomIpc(
  handle: typeof ipcMain.handle,
  deps: RoomIpcDeps,
): void {
  const { fromApp } = deps;
  /** The host for a call from the window's own page; null for any other. */
  const hostFor = async (e: unknown): Promise<RoomHost | null> =>
    fromApp(e) ? deps.host : null;
  handle(CMD.roomAdapter, async (e, report: unknown) => {
    (await hostFor(e))?.adapter(parseAdapterReport(report));
  });
  handle(CMD.roomDecision, async (e): Promise<RoomDecisionView> => {
    const host = await hostFor(e);
    if (host === null) return { form: null, passed: [] };
    const d = await host.decision();
    return { form: d.form, passed: d.passed.map((p) => ({ ...p })) };
  });
  handle(CMD.roomEnter, async (e, by: unknown): Promise<boolean> => {
    // By hand only: standby is main's own entry, on main's own facts
    // (`room-standby-watch.ts`). The interface cannot ask for it.
    if (by !== "hand") return false;
    return (await (await hostFor(e))?.enter("hand")) ?? false;
  });
  handle(CMD.roomFacts, async (e, facts: unknown) => {
    (await hostFor(e))?.facts(readRoomInterfaceFacts(facts));
  });
  // A press carries nothing: main only starts its clock again.
  handle(CMD.roomPress, async (e) => {
    (await hostFor(e))?.press();
  });
  handle(CMD.roomDoorHello, async (e): Promise<boolean> => {
    return (await (await hostFor(e))?.doorHello()) ?? false;
  });
  handle(CMD.roomReport, async (e, m: unknown) => {
    (await hostFor(e))?.report(parsePageReport(m));
  });
  handle(CMD.roomAskLeave, async (e) => {
    (await hostFor(e))?.askLeave();
  });
  handle(CMD.roomLeft, async (e) => {
    (await hostFor(e))?.left();
  });
  handle(CMD.roomDead, async (e) => {
    (await hostFor(e))?.dead();
  });
  // The settings are the app's, not the room's: they answer in a build
  // that carries no room too, but only to the window's own page.
  handle(
    CMD.roomSettings,
    async (e): Promise<RoomSettings | null> =>
      fromApp(e) ? deps.settings.get() : null,
  );
  handle(
    CMD.roomSetSettings,
    async (e, next: unknown): Promise<RoomSettings | null> =>
      fromApp(e) ? deps.settings.set(next) : null,
  );
}
