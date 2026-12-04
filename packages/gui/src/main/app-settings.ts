import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "@herta/core";
import {
  DEFAULT_DREAM_MODEL as CATALOG_DREAM_MODEL,
  DEFAULT_PREDICTION_MODEL as CATALOG_PREDICTION_MODEL,
  type ModelRole,
  normalizeModel,
  type ProviderId,
  providerOf,
  type TypedModel,
  typedModels,
} from "@herta/providers/catalog";

/**
 * User app settings, persisted to `<workspaceRoot>/.herta/settings.json`
 * (workspace-scoped, gitignored). Extensible — future sections add keys. Read
 * at app-server bootstrap (`buildConfig`); changes apply on the next launch.
 */
/** Backend (差分协处理器) reasoning effort tiers, as accepted by the DeepSeek
 *  API since its 2026-07-31 update. NOTE: deepseek-v4-pro maps a sent "low"
 *  to "high" server-side until its announced early-August-2026 update — we
 *  store and send the user's choice as-is so it starts meaning "low" the day
 *  DeepSeek ships that, with no change here. */
export type BackendThinking = "low" | "high" | "max";

const BACKEND_THINKING_VALUES: readonly string[] = ["low", "high", "max"];

/** Narrow an untrusted (hand-editable settings.json) value to a valid tier. */
export function isBackendThinking(v: unknown): v is BackendThinking {
  return typeof v === "string" && BACKEND_THINKING_VALUES.includes(v);
}

/** The dream pass stood down from a provider (ADR 0088 amendment item 28):
 *  it runs on DeepSeek Pro until the owner picks a dream model again. */
export interface DreamStoodDown {
  readonly model: string;
  readonly provider: string;
  readonly failure: "refusal" | "suspended";
  readonly at: string;
}

export interface AppSettings {
  readonly dream?: {
    readonly enabled?: boolean;
    /** "Dream for less" (ADR 0088 amendment item 30). Off unless chosen. */
    readonly cheaper?: boolean;
    readonly stoodDown?: DreamStoodDown;
  };
  readonly backend?: {
    readonly thinking?: BackendThinking;
    // A file written before ADR 0086 may still carry `contract` here (the
    // retired tool-set choice). Nothing reads it.
  };
  /** Per-stage model choice (Settings → 模型). `actor` drives the narrative
   *  actor (speech / thought / beats, completion mode); `prediction` the
   *  composer's prediction (ADR 0088 §17); `backend` drives 板砖 (chat +
   *  tools). Absent = the built-in default. Live since ADR 0081.
   *  Readers go through the catalog's `normalizeModel` (ADR 0088 §3): the
   *  file may carry a retired name (`deepseek-v4-flash-vision-exp`, a
   *  `claude-opus-5`), which reads as its successor, or anything a hand put
   *  there, which reads as the default. */
  readonly models?: {
    readonly actor?: string;
    readonly prediction?: string;
    readonly backend?: string;
    /** The dream pass (ADR 0088 amendment item 23). */
    readonly dream?: string;
    /** Models the owner named under a provider's 其他… and the app checked
     *  (ADR 0088 amendment 2026-12-04), for every role their family may
     *  serve. Read through `typedModelsOf`: a pick of a name not here is
     *  not run. `checkedAt` is when the check passed. */
    readonly typed?: readonly (TypedModel & { readonly checkedAt?: string })[];
  };
}

/** The checked typed models a settings file holds, as the catalog reads
 *  them (`typedModels`: valid names, none the table lists, each once). */
export function typedModelsOf(settings: AppSettings): readonly TypedModel[] {
  return typedModels(settings.models?.typed);
}

/** The built-in models (2026-08-17): Herta on Pro (the V4 flash was
 *  voice-flat and fabricated on first pass, per the actor lab), 板砖 on the
 *  flash, which reads images (ADR 0048 §5a/§5b). */
export const DEFAULT_ACTOR_MODEL = "deepseek-v4-pro";
export const DEFAULT_BACKEND_MODEL = "deepseek-flash";
/** The composer's prediction (ADR 0088 §17): DeepSeek Pro, the model it was
 *  built and checked on (ADR 0076). Before its own choice it ran on Herta's
 *  model while she was on DeepSeek; it no longer follows her. */
export const DEFAULT_PREDICTION_MODEL = CATALOG_PREDICTION_MODEL.deepseek;
/** The dream pass (ADR 0088 amendment item 23): DeepSeek Pro, as it always
 *  ran. */
export const DEFAULT_DREAM_MODEL =
  CATALOG_DREAM_MODEL.deepseek ?? DEFAULT_ACTOR_MODEL;

/** Which providers the app holds a key for. DeepSeek counts as keyed always:
 *  its key is required, and the app asks for it before anything runs. */
export type KeyedProviders = (provider: ProviderId) => boolean;

const ONLY_DEEPSEEK: KeyedProviders = (p) => p === "deepseek";

/** A persisted model as a role reads it (ADR 0088): the catalog's name for
 *  it, or a checked typed model whose family may serve the role (`typed`,
 *  amendment 2026-12-04), and only while its provider has a key — a key
 *  cleared in Settings sends the role back to its default until the key is
 *  there again, and the file keeps the choice. */
export function chosenModel(
  value: unknown,
  role: ModelRole,
  keyed: KeyedProviders,
  typed: readonly TypedModel[] = [],
): string | undefined {
  const model = normalizeModel(value, role, typed);
  return model !== undefined && keyed(providerOf(model)) ? model : undefined;
}

/**
 * The dream pass's model as the app runs it: the choice while its provider
 * has a key, DeepSeek Pro otherwise — and Pro while the pass stands down
 * from that very model after a refusal (item 28), until the owner picks
 * again. No env override: the pass runs while the owner is away, on their
 * key, and the lab drives it directly.
 */
export function chosenDreamModel(
  settings: AppSettings,
  keyed: KeyedProviders = ONLY_DEEPSEEK,
): string {
  const chosen =
    chosenModel(
      settings.models?.dream,
      "dream",
      keyed,
      typedModelsOf(settings),
    ) ?? DEFAULT_DREAM_MODEL;
  return settings.dream?.stoodDown?.model === chosen
    ? DEFAULT_DREAM_MODEL
    : chosen;
}

/** The stand-down still in force, if any: one recorded for the model the
 *  owner still has chosen. */
export function dreamStoodDown(
  settings: AppSettings,
  keyed: KeyedProviders = ONLY_DEEPSEEK,
): DreamStoodDown | undefined {
  const stood = settings.dream?.stoodDown;
  if (stood === undefined) return undefined;
  const chosen = chosenModel(
    settings.models?.dream,
    "dream",
    keyed,
    typedModelsOf(settings),
  );
  return chosen === stood.model ? stood : undefined;
}

/**
 * The models and 板砖's effort the app runs with (ADR 0081): an env override
 * (the dev/lab knob) over Settings over the built-in default. One resolver
 * for the bootstrap and the live apply, so a change in Settings and a fresh
 * start can never disagree.
 */
export function effectiveModels(
  settings: AppSettings,
  env: NodeJS.ProcessEnv = process.env,
  keyed: KeyedProviders = ONLY_DEEPSEEK,
): {
  readonly actorModel: string;
  readonly backendModel: string;
  readonly predictionModel: string;
  readonly dreamModel: string;
  readonly thinking: BackendThinking;
} {
  const thinking = settings.backend?.thinking;
  const typed = typedModelsOf(settings);
  return {
    actorModel:
      env.HERTA_ACTOR_MODEL ??
      chosenModel(settings.models?.actor, "herta", keyed, typed) ??
      DEFAULT_ACTOR_MODEL,
    backendModel:
      env.HERTA_BACKEND_MODEL ??
      chosenModel(settings.models?.backend, "banzhuan", keyed, typed) ??
      DEFAULT_BACKEND_MODEL,
    // No env override: the prediction has no lab knob, and an override
    // would pass by the catalog's word on which models may run it.
    predictionModel:
      chosenModel(settings.models?.prediction, "prediction", keyed, typed) ??
      DEFAULT_PREDICTION_MODEL,
    dreamModel: chosenDreamModel(settings, keyed),
    thinking: isBackendThinking(thinking) ? thinking : "high",
  };
}

/**
 * Whether Dream's automatic pass is on. OPT-IN (owner 2026-09-21): it runs
 * while the user is away, on their API key, so a file that never recorded a
 * choice means OFF — the default used to be on, and someone who had never
 * opened Settings → 入梦 found tokens spent on days they had not chatted.
 * One resolver for the two readers (the bootstrap and the Settings pane), so
 * the pane can never show a default the app is not running with.
 */
export function dreamEnabled(settings: AppSettings): boolean {
  return settings.dream?.enabled ?? false;
}

/** Whether the dream pass runs on its provider's cheaper tier (ADR 0088
 *  amendment item 30). Off unless the owner chose it. */
export function dreamCheaper(settings: AppSettings): boolean {
  return settings.dream?.cheaper === true;
}

function settingsPath(workspaceRoot: string): string {
  return join(workspaceRoot, ".herta", "settings.json");
}

/**
 * Read the settings file. Best-effort: a missing / unreadable / corrupt /
 * non-object file resolves to `{}` so every setting falls back to its default.
 */
export async function readAppSettings(
  workspaceRoot: string,
): Promise<AppSettings> {
  try {
    const raw = await readFile(settingsPath(workspaceRoot), "utf-8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    // A malformed nested section (e.g. a hand-edited `"dream": 5`) → fall back
    // to defaults rather than hand back a shape that violates AppSettings.
    const { dream, backend, models } = parsed as {
      dream?: unknown;
      backend?: unknown;
      models?: unknown;
    };
    if (dream !== undefined && (typeof dream !== "object" || dream === null)) {
      return {};
    }
    if (
      backend !== undefined &&
      (typeof backend !== "object" || backend === null)
    ) {
      return {};
    }
    if (
      models !== undefined &&
      (typeof models !== "object" || models === null)
    ) {
      return {};
    }
    return parsed as AppSettings;
  } catch {
    return {};
  }
}

/** Write the settings file, creating `.herta/` if needed. Temp + rename so a
 *  crash mid-write can't tear the file into "all defaults" (audit 2026-07-13
 *  T3.9, same fix as app-global-settings). */
const updates = new Map<string, Promise<unknown>>();

/**
 * Read, change and write a workspace's settings as one step, queued per
 * file. Two Settings saves in flight each read the file before the other
 * wrote it, and the later write dropped the earlier's change: a model pick
 * and then an effort pick left the running app on the new model and the
 * next launch on the old one (release review 2026-10-22). Resolves to what
 * was written.
 */
export function updateAppSettings(
  workspaceRoot: string,
  change: (current: AppSettings) => AppSettings,
): Promise<AppSettings> {
  const key = settingsPath(workspaceRoot);
  const run = (updates.get(key) ?? Promise.resolve()).then(async () => {
    const next = change(await readAppSettings(workspaceRoot));
    await writeAppSettings(workspaceRoot, next);
    return next;
  });
  const tail = run.catch(() => undefined);
  updates.set(key, tail);
  void tail.then(() => {
    if (updates.get(key) === tail) updates.delete(key);
  });
  return run;
}

export async function writeAppSettings(
  workspaceRoot: string,
  settings: AppSettings,
): Promise<void> {
  const path = settingsPath(workspaceRoot);
  await mkdir(dirname(path), { recursive: true });
  // Atomic, unique temp (audit BL7). A FIXED `.tmp` path with no
  // serialization meant two concurrent writes — two Settings panes, or a
  // fast toggle — interleaved on the same file: writer A's rename could
  // publish writer B's half-written bytes. That race is what made the
  // Settings error-note bug (BL14) reachable at all.
  await writeFileAtomic(path, `${JSON.stringify(settings, null, 2)}\n`);
}
