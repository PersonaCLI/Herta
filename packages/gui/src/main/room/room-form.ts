/**
 * Which form of the room a PC draws (ADR 0090 §2): picture only, the rest
 * view, or the touchable scene.
 *
 * Main decides, at every entry and whenever the interface asks, from two
 * sources: what the app's own page reports of the adapter it was given, and
 * what main knows (the memory, the system). The rule is a table in harness
 * code. It is pure, so it is tested under plain Node; nothing here touches
 * Electron.
 *
 * A form is never raised by a page's word alone: the page reports what its
 * adapter offers, and this table says what that is enough for.
 */

/** Picture only, the rest view, the touchable scene. */
export type RoomForm = "flat" | "rest" | "live";

/** Lowest first: a form that fails puts the room on the one before it. */
export const ROOM_FORMS: readonly RoomForm[] = ["flat", "rest", "live"];

/** What a GPU form asks of its device (the room's own `limits.json`). */
export interface RoomFormNeeds {
  /** Features the form cannot run without. */
  readonly features: readonly string[];
  /** Limits the form needs above WebGPU's defaults. */
  readonly limits: Readonly<Record<string, number>>;
}

/** What the room's page reports of the adapter it was given. */
export interface RoomAdapterReport {
  /** A software adapter. */
  readonly isFallback: boolean;
  readonly features: readonly string[];
  readonly limits: Readonly<Record<string, number>>;
  /** WebGPU's name for the adapter's maker (`nvidia`), "" for none. */
  readonly vendor: string;
}

export interface RoomFormFacts {
  /** `process.platform`. */
  readonly platform: string;
  /** `os.totalmem()`. */
  readonly totalMemoryBytes: number;
  /** `os.freemem()`, read now: on Windows the memory that is available,
   *  what the system would give back at once counted in. */
  readonly freeMemoryBytes: number;
  /** null: the page found no adapter, or its device failed. */
  readonly adapter: RoomAdapterReport | null;
  readonly needs: {
    readonly rest: RoomFormNeeds;
    readonly live: RoomFormNeeds;
  };
  /** The forms whose data files all matched the manifest. */
  readonly data: Readonly<Record<RoomForm, boolean>>;
  /** Settings: the highest form the Trailblazer allows, "off" for none.
   *  A lower form can be chosen; a higher one than the rule allows cannot. */
  readonly choice: RoomForm | "off";
  /** Forms that failed in this run of the app (a lost device, a GPU
   *  process that died, memory past the line). */
  readonly failed: readonly RoomForm[];
}

export type RoomFormReason =
  | "platform"
  | "choice"
  | "failed"
  | "data"
  | "no_adapter"
  | "software_adapter"
  | "features"
  | "limits"
  | "memory"
  | "free_memory";

export interface RoomFormDecision {
  /** null: the room is not offered on this PC in this run. */
  readonly form: RoomForm | null;
  /** Why each form above the chosen one was passed over, highest first. */
  readonly passed: readonly {
    readonly form: RoomForm;
    readonly why: RoomFormReason;
  }[];
}

/**
 * The touchable scene's memory line. The ADR says "16 GB of memory or more".
 * A PC sold with 16 GB reports less than 16 GiB (firmware and an integrated
 * GPU keep a share), so the line sits one GiB under it (amendment
 * 2026-12-18, question 26).
 */
export const LIVE_MIN_MEMORY_BYTES = 15 * 1024 ** 3;

/**
 * What must be free before the touchable scene is built, so that building it
 * does not push the PC's other programs out of memory. With the scene the
 * app took 1.4 GiB more at its peak on an RTX 5070 Laptop, whose memory is
 * its own, and 4.2 GiB more on a Radeon 780M, which draws from the PC's
 * (2026-12-25 and 2026-12-30); each line leaves about 1 GiB beside that.
 *
 * WebGPU names an adapter's maker and not whether it is integrated. On the
 * PCs this app is built for, an NVIDIA adapter is a card with memory of its
 * own, and its name is the only one read that way. Every other is taken for
 * an integrated one: a card of AMD's or Intel's is then asked for more than
 * it needs, and shows the rest view where less is free.
 */
export const LIVE_FREE_MEMORY_OWN_BYTES = 2.5 * 1024 ** 3;
export const LIVE_FREE_MEMORY_SHARED_BYTES = 5 * 1024 ** 3;

/** Whether the touchable scene may be built with what is free now. */
export function liveFitsFreeMemory(
  adapter: RoomAdapterReport | null,
  freeBytes: number,
): boolean {
  const need =
    adapter?.vendor === "nvidia"
      ? LIVE_FREE_MEMORY_OWN_BYTES
      : LIVE_FREE_MEMORY_SHARED_BYTES;
  return freeBytes >= need;
}

/**
 * The highest form each system may be offered. The GPU forms are offered on
 * Windows first, where they were measured. macOS and Linux get the picture
 * only after one look on each, which has not happened: until then the room
 * is not offered there (amendment 2026-12-18, question 27).
 */
const PLATFORM_CEILING: Readonly<Record<string, RoomForm>> = {
  win32: "live",
};

function rank(form: RoomForm): number {
  return ROOM_FORMS.indexOf(form);
}

function adapterRefusal(
  adapter: RoomAdapterReport | null,
  needs: RoomFormNeeds,
): RoomFormReason | null {
  if (adapter === null) return "no_adapter";
  if (adapter.isFallback) return "software_adapter";
  for (const feature of needs.features) {
    if (!adapter.features.includes(feature)) return "features";
  }
  for (const [name, need] of Object.entries(needs.limits)) {
    const has = adapter.limits[name];
    // A limit the adapter does not report is a limit it does not meet.
    if (typeof has !== "number" || !(has >= need)) return "limits";
  }
  return null;
}

function refusal(form: RoomForm, f: RoomFormFacts): RoomFormReason | null {
  const ceiling = PLATFORM_CEILING[f.platform];
  if (ceiling === undefined || rank(form) > rank(ceiling)) return "platform";
  if (f.choice === "off" || rank(form) > rank(f.choice)) return "choice";
  // A failed form is not tried again in this run, and neither is a form
  // above it: the touchable scene stands on the rest view's device.
  if (f.failed.some((failed) => rank(form) >= rank(failed))) return "failed";
  // Many files serve all three forms, and a GPU form that fails falls to
  // the picture: without the picture's own files the room is not offered.
  if (!f.data.flat || !f.data[form]) return "data";
  if (form === "flat") return null;
  const rest = adapterRefusal(f.adapter, f.needs.rest);
  if (rest !== null) return rest;
  if (form === "rest") return null;
  if (!f.data.rest) return "data";
  const live = adapterRefusal(f.adapter, f.needs.live);
  if (live !== null) return live;
  // WebGPU does not say whether an adapter is integrated or how much memory
  // it has, so the machine's memory is the only test.
  if (!(f.totalMemoryBytes >= LIVE_MIN_MEMORY_BYTES)) return "memory";
  if (!liveFitsFreeMemory(f.adapter, f.freeMemoryBytes)) return "free_memory";
  return null;
}

/** The highest form this PC may draw now, and why the higher ones are not. */
export function decideRoomForm(f: RoomFormFacts): RoomFormDecision {
  const passed: { form: RoomForm; why: RoomFormReason }[] = [];
  for (const form of [...ROOM_FORMS].reverse()) {
    const why = refusal(form, f);
    if (why === null) return { form, passed };
    passed.push({ form, why });
  }
  return { form: null, passed };
}

/** The form a failure of `form` leaves, for the rest of this run. */
export function formBelow(form: RoomForm): RoomForm | null {
  const at = rank(form);
  return at > 0 ? (ROOM_FORMS[at - 1] ?? null) : null;
}

function parseNeeds(v: unknown): RoomFormNeeds | null {
  if (typeof v !== "object" || v === null) return null;
  const f = v as { features?: unknown; limits?: unknown };
  if (!Array.isArray(f.features)) return null;
  if (typeof f.limits !== "object" || f.limits === null) return null;
  const features = f.features.filter((x): x is string => typeof x === "string");
  if (features.length !== f.features.length) return null;
  const limits: Record<string, number> = {};
  for (const [name, value] of Object.entries(f.limits)) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    limits[name] = value;
  }
  return { features, limits };
}

/**
 * The engine's own list of what each GPU form asks of a device
 * (`vk_ready/limits.json`, written in the study from measured runs), read
 * as the rule's needs. null when the file is not that list: the rule then
 * has nothing to check an adapter against, and no GPU form is offered.
 */
export function parseRoomNeeds(json: unknown): RoomFormFacts["needs"] | null {
  if (typeof json !== "object" || json === null) return null;
  const forms = (json as { forms?: unknown }).forms;
  if (typeof forms !== "object" || forms === null) return null;
  const { rest, live } = forms as { rest?: unknown; live?: unknown };
  const r = parseNeeds(rest);
  const l = parseNeeds(live);
  return r === null || l === null ? null : { rest: r, live: l };
}
