/**
 * The Settings rows' IPC (2026-09-11, the post-0.1.5 refactor pass): every
 * `settings:*` handler the desktop's session service registers — Dream,
 * the coprocessor's effort and contract, the DeepSeek model rows and key,
 * the UI and interaction languages, close-to-tray, automatic updates, the
 * appearance, the PDF-picture switch, the real-time voice with its engine,
 * the MiniMax keys and clone, the model download. They were a 370-line
 * block inside the service's 1 200-line handler closure; the service still
 * registers them at construction (synchronously, before any bootstrap —
 * the renderer's first invokes must never find "No handler registered"),
 * and hands them the live voice state it owns through `VoiceSettingsState`
 * (getters and setters over the service's own variables, so the flags the
 * synthesizer reads at every stream's start stay the service's).
 *
 * The rows that only store a value answer one keyed pair since 2026-11-23
 * (owner, from the review of 2026-11-10): `settings:get` / `settings:set`
 * over `settingRows`, a table keyed like `SETTING_KEYS`, where each row had
 * a channel pair, a preload line, a bridge pair and a demo stub of its own.
 * The keys, the voice engine and the model download keep their channels.
 */
import type { SessionHost } from "@herta/app-server";
import {
  checkModel,
  cleanKey,
  isSendableKey,
  validateDeepSeekKey,
  validateProviderKey,
} from "@herta/providers";
import {
  catalogModel,
  listedModel,
  PROVIDERS,
  type ProviderId,
  providerOf,
  typedModelId,
  typedModelLabel,
  typedModelRoles,
} from "@herta/providers/catalog";
import { findBash } from "@herta/tools";
import { app, type ipcMain } from "electron";
import { CMD } from "../preload/channels.js";
import type {
  AttentionSettings,
  InteractionLanguageChoice,
  KeyRefusal,
  MiniMaxRefusalState,
  ModelCheckResult,
  ModelConfig,
  ModelRoleId,
  RealtimeVoiceState,
  SettingReads,
} from "../renderer/ipc/bridge-types.js";
import { isSettingKey, type SettingKey } from "../shared/setting-keys.js";
import type { VoiceEngine } from "./app-global-settings.js";
import {
  composerPredictionsEnabled,
  defaultCloseToTray,
  type GlobalSettings,
  type Locale,
  osLocale,
  pdfPictureTranscriptsEnabled,
  readGlobalSettings,
  resolveInitialLocale,
  type ThemePref,
  updateGlobalSettings,
} from "./app-global-settings.js";
import {
  type AppSettings,
  chosenDreamModel,
  chosenModel,
  DEFAULT_ACTOR_MODEL,
  DEFAULT_BACKEND_MODEL,
  DEFAULT_PREDICTION_MODEL,
  dreamCheaper,
  dreamEnabled,
  dreamStoodDown,
  effectiveModels,
  isBackendThinking,
  type KeyedProviders,
  readAppSettings,
  typedModelsOf,
  updateAppSettings,
} from "./app-settings.js";

const isProviderId = (v: string): v is ProviderId =>
  (PROVIDERS as readonly string[]).includes(v);

import { installMode } from "./install-mode.js";
import {
  clearDeepSeekKey,
  clearMiniMaxKey,
  clearMiniMaxPlanKey,
  clearSecret,
  getDeepSeekKeyStatus,
  getMiniMaxKeyStatus,
  getMiniMaxPlanKeyStatus,
  getSecretStatus,
  readDeepSeekKeyPlain,
  readMiniMaxKeyPlain,
  setDeepSeekKey,
  setMiniMaxKey,
  setMiniMaxPlanKey,
  setSecret,
} from "./key-store.js";
import {
  isOtherProvider,
  keyedBy,
  liveProviderKeys,
  modelCatalogFor,
  type OtherProvider,
  type ProviderKeys,
} from "./provider-keys.js";
import {
  MINIMAX_CONTROL_TIMEOUT_MS,
  MiniMaxError,
  probeHost,
} from "./tts/minimax-api.js";
import type { MiniMaxVoiceService } from "./tts/minimax-voice.js";
import type { TtsSynthesizer } from "./tts/synthesizer.js";
import { TTS_ARCHIVE_BYTES, TTS_BUNDLE_BYTES } from "./tts/tts-release.js";
import type { VoiceModelService } from "./tts/voice-model.js";

export interface SettingsHooks {
  /** Settles once main has recovered the PATH a terminal would have (the
   *  login shell's on macOS / Linux, the registry's on Windows). The window
   *  no longer waits for it (review 2026-11-10: up to 3 s on macOS/Linux);
   *  whatever reads PATH waits here instead: the session bootstrap, before
   *  any shell or probe is started, and the bash check below. Absent in
   *  tests: nothing to wait for. */
  readonly pathReady?: Promise<unknown>;
  /** Fired after Settings → Language persists a new locale. Lets main-side
   *  surfaces that render OUTSIDE the renderer (the tray hover tooltip —
   *  drawn by the OS, so no React re-render reaches it) re-resolve their
   *  strings immediately instead of showing the old language until restart. */
  readonly onLocaleChanged?: () => void;
  /** Fired after Settings → Window persists the close-to-tray flag. The
   *  window close handler lives in main's index.ts — this hook updates its
   *  cached flag so the change applies to the very next close click. */
  readonly onCloseToTrayChanged?: (enabled: boolean) => void;
  /** Fired after Settings → Window persists an attention setting (ADR 0072
   *  §1), with both values as they now stand — the watcher reads them at
   *  every event, so the change applies to the next one. */
  readonly onAttentionChanged?: (prefs: AttentionSettings) => void;
  /** Fired after Settings → Update persists the automatic-update toggle.
   *  The update service lives in main's index.ts — this hook live-applies
   *  it (cancelling or restarting the check cycle). */
  readonly onAutoUpdateChanged?: (enabled: boolean) => void;
  /** Fired after Settings → Window persists the appearance preference
   *  (night mode). index.ts retints the NATIVE window backgroundColor —
   *  the surface that shows for a beat on cold launch and during resizes,
   *  which the renderer's CSS can't cover. */
  readonly onThemeChanged?: (theme: ThemePref) => void;
}

/** The live voice state the session service owns and the Voice rows read
 *  and write (ADR 0042 / 0061 / 0062). `engine` and `realtimeEnabled` are
 *  the flags the synthesizer reads at every speech stream's start — set here,
 *  applied to the very next reply. */
export interface VoiceSettingsState {
  readonly synthesizer: TtsSynthesizer | null;
  readonly voiceModel: VoiceModelService | null;
  readonly minimaxVoice: MiniMaxVoiceService | null;
  engine: VoiceEngine;
  realtimeEnabled: boolean;
  /** Without the terminal effect, on either engine. */
  cleanVoice: boolean;
  /** The English in a Chinese reply read aloud, on the cloud voice. */
  spokenEnglish: boolean;
  /** The cloud voice's network path (Chromium's fetch, then Node's). */
  readonly minimaxFetch: Parameters<typeof probeHost>[0];
  /** Either MiniMax key is enough to try for a voice (ADR 0062 §1.8). */
  readonly anyMiniMaxKey: () => boolean;
  /** The speech synthesizer's standing refusal, blamed on the key that
   *  spoke (ADR 0062 §5). */
  readonly minimaxRefusal: () => MiniMaxRefusalState | null;
  /** End the speech in flight — the toggle turned off mid-reply (ADR 0042
   *  §7c): the local worker stops, the cloud requests abort; each unit
   *  answers null and types unvoiced. */
  readonly stopSpeech: () => void;
}

/** A key as it was typed or pasted, without what nobody sees in it. */
const typedKey = (raw: unknown): string =>
  typeof raw === "string" ? cleanKey(raw) : "";

/** A key that was not stored. `malformed` is known without a call: checked
 *  against its provider such a key cannot even be sent, which read as "could
 *  not verify", was saved, and failed every message after it (ADR 0088
 *  amendment 2026-12-28). */
interface KeyRefused {
  readonly ok: false;
  readonly reason: KeyRefusal;
}
const REJECTED: KeyRefused = { ok: false, reason: "rejected" };
const MALFORMED: KeyRefused = { ok: false, reason: "malformed" };

export interface SettingsIpcDeps {
  /** The service's owned-channel registrar (dispose removes exactly these). */
  readonly handle: typeof ipcMain.handle;
  readonly hooks: SettingsHooks;
  /** The session host, null before bootstrap — read per call. */
  readonly host: () => SessionHost | null;
  /** The workspace whose `.herta/settings.json` the per-workspace rows
   *  read and write (the service's `appWorkspaceRoot`). */
  readonly workspaceRoot: () => string;
  readonly voice: VoiceSettingsState;
  /** The Dream flag the RUNNING host was built with; undefined before
   *  bootstrap. Optional for tests. */
  readonly dreamRunning?: () => boolean | undefined;
  /** The other providers' keys the app runs with (ADR 0088): the store's,
   *  and the env's over them in an unpackaged run. Test seam; absent =
   *  `liveProviderKeys`. */
  readonly providerKeys?: () => ProviderKeys;
  /** How a provider's key is checked before it is stored. Test seam; absent
   *  = `validateProviderKey`, a free model-list call. */
  readonly validateKey?: typeof validateProviderKey;
  /** How a typed model is checked (ADR 0088 amendment 2026-12-04). Test
   *  seam; absent = `checkModel`, one short call on the provider's key. */
  readonly checkModel?: typeof checkModel;
  /** The system's dialog for the voice model's file (ADR 0061 amendment
   *  2026-12-31); null when it was closed. Optional for tests. */
  readonly pickVoiceModel?: () => Promise<string | null>;
  /** DeepSeek's key for that check. Test seam; absent = the store's. */
  readonly deepseekKey?: () => string;
  /** DeepSeek's dev base URL for that check. Test seam; absent =
   *  `HERTA_DEEPSEEK_BASE_URL` in an unpackaged run, never in an installed
   *  one. */
  readonly deepseekBaseUrl?: () => string | undefined;
}

/** Settings → 模型 as main reads it: each role's pick as it runs — a
 *  model whose provider has no key, or a typed model no longer kept, reads
 *  as the default (`chosenModel`) — and what each role may offer. */
export function modelConfigOf(
  s: AppSettings,
  keyed: KeyedProviders,
): ModelConfig {
  const typed = typedModelsOf(s);
  return {
    actor:
      chosenModel(s.models?.actor, "herta", keyed, typed) ??
      DEFAULT_ACTOR_MODEL,
    prediction:
      chosenModel(s.models?.prediction, "prediction", keyed, typed) ??
      DEFAULT_PREDICTION_MODEL,
    backend:
      chosenModel(s.models?.backend, "banzhuan", keyed, typed) ??
      DEFAULT_BACKEND_MODEL,
    dream: chosenDreamModel(s, keyed),
    catalog: modelCatalogFor(keyed, typed),
  };
}

const MODEL_ROLES: readonly string[] = [
  "herta",
  "prediction",
  "banzhuan",
  "dream",
];
const isModelRole = (v: unknown): v is ModelRoleId =>
  typeof v === "string" && MODEL_ROLES.includes(v);

/** The running app's models after a change to the file: what a running
 *  host takes at its next turn, prediction, delegation or dream pass. */
function applyModels(
  deps: SettingsIpcDeps,
  next: AppSettings,
  keyed: KeyedProviders,
): void {
  const live = effectiveModels(next, process.env, keyed);
  deps.host()?.setModels({
    actorModel: live.actorModel,
    backendModel: live.backendModel,
    predictionModel: live.predictionModel,
    dreamModel: live.dreamModel,
  });
}

/**
 * Settings → 模型 → a provider's 其他… (ADR 0088 amendment 2026-12-04).
 * The name is read as that provider's id (`typedModelId`). A name the
 * table lists is its row, with no call. Otherwise a family that may not
 * serve the role is refused before anything is spent (no Sonnet and, of
 * Claude, only Opus or Fable for Herta; no Claude for the dream pass), and
 * the rest is checked with one short call on the provider's key. A model
 * that passes is kept for every role its family may serve; the pick is the
 * renderer's write after it. A DeepSeek name its completion mode turned
 * away is kept for 板砖, and the answer says why Herta or the prediction
 * cannot take it.
 */
export async function checkTypedModel(
  deps: SettingsIpcDeps,
  role: ModelRoleId,
  provider: ProviderId,
  name: string,
): Promise<ModelCheckResult> {
  const named = typedModelId(provider, name);
  if (!named.ok) return { ok: false, reason: named.reason };
  const keys = providerKeysOf(deps);
  const keyed = keyedBy(keys);
  const listed = listedModel(named.id);
  if (listed !== undefined) {
    const row = catalogModel(listed);
    if (row === undefined || !row.roles.includes(role)) {
      return { ok: false, reason: "not_for_role", id: listed };
    }
    if (!keyed(row.provider))
      return { ok: false, reason: "no_key", id: listed };
    return {
      ok: true,
      id: listed,
      label: row.label,
      config: modelConfigOf(await readAppSettings(deps.workspaceRoot()), keyed),
    };
  }
  const id = named.id;
  if (!typedModelRoles({ id, completion: true }).includes(role)) {
    return { ok: false, reason: "not_for_role", id };
  }
  if (!keyed(provider)) return { ok: false, reason: "no_key", id };
  const key =
    provider === "deepseek"
      ? (deps.deepseekKey?.() ?? readDeepSeekKeyPlain() ?? "")
      : (keys[provider] ?? "");
  // The dev base URL only in an unpackaged run, as everywhere else.
  const devBase =
    provider !== "deepseek"
      ? undefined
      : deps.deepseekBaseUrl !== undefined
        ? deps.deepseekBaseUrl()
        : installMode().installed
          ? undefined
          : process.env.HERTA_DEEPSEEK_BASE_URL;
  const check = await (deps.checkModel ?? checkModel)({
    model: id,
    key,
    ...(devBase !== undefined && devBase !== ""
      ? { deepseekBaseUrl: devBase }
      : {}),
  });
  if (!check.ok) {
    return {
      ok: false,
      reason: check.reason,
      id,
      ...(check.status !== undefined ? { status: check.status } : {}),
    };
  }
  const entry = {
    id,
    ...(check.completion === true ? { completion: true } : {}),
    checkedAt: new Date().toISOString(),
  };
  const next = await updateAppSettings(
    deps.workspaceRoot(),
    (s): AppSettings => ({
      ...s,
      models: {
        ...s.models,
        typed: [...(s.models?.typed ?? []).filter((m) => m?.id !== id), entry],
      },
    }),
  );
  // A role whose file already named it runs it from now on.
  applyModels(deps, next, keyed);
  const config = modelConfigOf(next, keyed);
  if (
    provider === "deepseek" &&
    check.completion !== true &&
    (role === "herta" || role === "prediction")
  ) {
    return { ok: false, reason: "no_completion", id, config };
  }
  return { ok: true, id, label: typedModelLabel(id), config };
}

/** Take a typed model out of the file. A role that had it picked reads
 *  its default from now on; the file keeps the pick, as it does a model
 *  whose key went away. */
export async function forgetTypedModel(
  deps: SettingsIpcDeps,
  id: string,
): Promise<ModelConfig> {
  const keyed = keyedBy(providerKeysOf(deps));
  const next = await updateAppSettings(
    deps.workspaceRoot(),
    (s): AppSettings => ({
      ...s,
      models: {
        ...s.models,
        typed: (s.models?.typed ?? []).filter((m) => m?.id !== id),
      },
    }),
  );
  applyModels(deps, next, keyed);
  return modelConfigOf(next, keyed);
}

/** The attention settings as they stand: absent = on (ADR 0072 §1). */
export function attentionSettingsOf(s: GlobalSettings): AttentionSettings {
  return {
    notifications: s.notifications ?? true,
    keepAwake: s.keepAwake ?? true,
  };
}

/** The other providers' keys the running app has (ADR 0088). */
function providerKeysOf(deps: SettingsIpcDeps): ProviderKeys {
  return (
    deps.providerKeys?.() ??
    liveProviderKeys(installMode().installed, process.env)
  );
}

/** One Settings row in main: how its value is read, and how a value the
 *  renderer sent is checked and persisted. `set` takes the value unchecked:
 *  each row validates its own, as each channel's handler did. */
interface SettingRow<K extends SettingKey> {
  readonly get: () => Promise<SettingReads[K]>;
  readonly set: (value: unknown) => Promise<void>;
}

type SettingRows = { readonly [K in SettingKey]: SettingRow<K> };

/** The table behind `settings:get` / `settings:set` (owner 2026-11-23),
 *  keyed like `SETTING_KEYS`: the mapped type makes a key without a row a
 *  build error. Exported for the tests. */
export function settingRows(deps: SettingsIpcDeps): SettingRows {
  const { hooks, voice, workspaceRoot } = deps;
  const userData = (): string => app.getPath("userData");
  const liveKeyed = (): KeyedProviders => keyedBy(providerKeysOf(deps));
  return {
    // Settings → Dream. Restart-to-apply: read/write the persisted flag; the
    // running app-server is untouched (it reads config.dream at next
    // bootstrap). The answer carries what the running app has too
    // (`running`): the pane's "restart to apply" note compares against it,
    // not against the file it read on mount — a pane reopened after a change
    // showed ON with no note while the running app still had the old value
    // (dream review 2026-09-22, finding 20).
    dream: {
      get: async () => {
        const s = await readAppSettings(workspaceRoot());
        const running = deps.dreamRunning?.();
        const keyed = liveKeyed();
        // Whose quota the next pass uses (ADR 0088 amendment item 23), and a
        // stand-down still in force (item 28).
        const stood = dreamStoodDown(s, keyed);
        return {
          enabled: dreamEnabled(s),
          ...(running !== undefined ? { running } : {}),
          cheaper: dreamCheaper(s),
          provider: providerOf(chosenDreamModel(s, keyed)),
          ...(stood !== undefined && isProviderId(stood.provider)
            ? {
                stoodDown: { provider: stood.provider, failure: stood.failure },
              }
            : {}),
        };
      },
      set: async (value) => {
        // Each field as it comes: the enable switch applies at the next
        // start, "dream for less" from the next pass (ADR 0088 amendment
        // item 30), so the pane writes them one at a time.
        const cfg = value as { enabled?: unknown; cheaper?: unknown };
        const enabled =
          typeof cfg.enabled === "boolean" ? cfg.enabled : undefined;
        const cheaper =
          typeof cfg.cheaper === "boolean" ? cfg.cheaper : undefined;
        if (enabled === undefined && cheaper === undefined) return;
        await updateAppSettings(workspaceRoot(), (s) => ({
          ...s,
          dream: {
            ...s.dream,
            ...(enabled !== undefined ? { enabled } : {}),
            ...(cheaper !== undefined ? { cheaper } : {}),
          },
        }));
        if (cheaper !== undefined) deps.host()?.setDreamCheaper?.(cheaper);
      },
    },
    // Settings → Coprocessor: backend reasoning effort. It applies from
    // 板砖's next dispatch (ADR 0081).
    backend: {
      get: async () => {
        const s = await readAppSettings(workspaceRoot());
        const v = s.backend?.thinking;
        // `findBash` reads PATH: on Windows it finds bash beside the git
        // there.
        await hooks.pathReady;
        return {
          thinking: isBackendThinking(v) ? v : "high",
          // Whether 板砖 can run here at all (ADR 0086): it needs a bash,
          // and the pane says so when there is none.
          bashFound: findBash() !== null,
        };
      },
      set: async (value) => {
        const cfg = value as { thinking?: unknown } | null | undefined;
        // Validate like theme/locale: an off-enum value would fail the
        // read-side shape check downstream — refuse it instead of
        // persisting.
        const thinking = isBackendThinking(cfg?.thinking)
          ? cfg.thinking
          : undefined;
        if (thinking === undefined) return;
        const next = await updateAppSettings(
          workspaceRoot(),
          (s): AppSettings => ({
            ...s,
            backend: { ...s.backend, thinking },
          }),
        );
        deps.host()?.setModels({ thinking: effectiveModels(next).thinking });
      },
    },
    // Settings → 模型: per-stage model (2026-08-17; the catalog's since ADR
    // 0088). An env override, if set, still wins at the next bootstrap — it
    // is the dev/lab knob. A model whose provider has no key reads as the
    // default here as at the bootstrap (`chosenModel`), so the pane shows
    // what runs; the file keeps the choice.
    model: {
      get: async () =>
        modelConfigOf(await readAppSettings(workspaceRoot()), liveKeyed()),
      set: async (value) => {
        const cfg = value as
          | {
              actor?: unknown;
              prediction?: unknown;
              backend?: unknown;
              dream?: unknown;
            }
          | null
          | undefined;
        const keyed = liveKeyed();
        // A current catalog name the role takes, or a checked typed model
        // its family may serve, on a provider with a key — anything else
        // is refused, and the pane snaps back. A write from a pane without
        // the prediction's rows leaves its choice as it is.
        const typed = typedModelsOf(await readAppSettings(workspaceRoot()));
        const actor = chosenModel(cfg?.actor, "herta", keyed, typed);
        const backend = chosenModel(cfg?.backend, "banzhuan", keyed, typed);
        const prediction =
          cfg?.prediction === undefined
            ? undefined
            : chosenModel(cfg.prediction, "prediction", keyed, typed);
        const dream =
          cfg?.dream === undefined
            ? undefined
            : chosenModel(cfg.dream, "dream", keyed, typed);
        if (
          actor === undefined ||
          backend === undefined ||
          actor !== cfg?.actor ||
          backend !== cfg?.backend ||
          (cfg?.prediction !== undefined && prediction !== cfg.prediction) ||
          (cfg?.dream !== undefined && dream !== cfg.dream)
        ) {
          throw new Error("not a model this app can run here");
        }
        const next = await updateAppSettings(
          workspaceRoot(),
          (s): AppSettings => ({
            ...s,
            models: {
              ...s.models,
              actor,
              backend,
              ...(prediction !== undefined ? { prediction } : {}),
              ...(dream !== undefined ? { dream } : {}),
            },
            // A dream pick is the owner picking again (item 28): a
            // stand-down recorded before it is over.
            ...(dream !== undefined && s.dream?.stoodDown !== undefined
              ? { dream: { ...s.dream, stoodDown: undefined } }
              : {}),
          }),
        );
        // Live (ADR 0081): Herta's next turn, the next prediction and
        // 板砖's next dispatch use them. An env override still wins, as at a
        // fresh start.
        applyModels(deps, next, keyed);
      },
    },
    // Settings → Language. App-global (per-user) preference; the renderer
    // applies it live, so this is just persistence. The read resolves a
    // stored choice, else maps the OS locale.
    locale: {
      get: async () => {
        const s = await readGlobalSettings(userData());
        return resolveInitialLocale(s, osLocale(process.platform, app));
      },
      set: async (value) => {
        // Validate like theme: an off-enum value would fail the read-side
        // shape check and silently reset EVERY preference to default.
        if (value !== "zh" && value !== "en") return;
        const locale: Locale = value;
        await updateGlobalSettings(userData(), (s) => ({ ...s, locale }));
        // AFTER the write settles: the hook re-reads the persisted settings,
        // so firing early would re-render the tray tooltip from the OLD
        // file.
        hooks.onLocaleChanged?.();
      },
    },
    // Settings → Language: interaction language (slice 4). Reads the STORED
    // choice ("follow" when absent = follow the UI locale); "follow" DELETES
    // the stored field. Applies to NEW sessions (per-session static prefix +
    // prompt cache) — session activation resolves it fresh.
    interactionLanguage: {
      get: async () => {
        const s = await readGlobalSettings(userData());
        return s.interactionLanguage ?? "follow";
      },
      set: async (value) => {
        // Validate like theme: an off-enum value would fail the read-side
        // shape check and silently reset EVERY preference to default.
        if (value !== "zh" && value !== "en" && value !== "follow") return;
        const choice: InteractionLanguageChoice = value;
        await updateGlobalSettings(userData(), (s) => {
          if (choice === "follow") {
            const { interactionLanguage: _drop, ...rest } = s;
            return rest;
          }
          return { ...s, interactionLanguage: choice };
        });
      },
    },
    // Settings → Window. Close-to-tray is app-global (per-user) and applies
    // LIVE: the hook updates main's cached close-handler flag immediately.
    closeToTray: {
      get: async () => {
        const s = await readGlobalSettings(userData());
        return s.closeToTray ?? defaultCloseToTray(process.platform);
      },
      set: async (value) => {
        const enabled = value === true;
        await updateGlobalSettings(userData(), (s) => ({
          ...s,
          closeToTray: enabled,
        }));
        hooks.onCloseToTrayChanged?.(enabled);
      },
    },
    // Settings → Window: attention (ADR 0072 §1). Both default on; a write
    // carries either or both, and anything but a boolean is ignored.
    attention: {
      get: async () =>
        attentionSettingsOf(await readGlobalSettings(userData())),
      set: async (value) => {
        const prefs = value as
          | { notifications?: unknown; keepAwake?: unknown }
          | null
          | undefined;
        const notifications =
          typeof prefs?.notifications === "boolean"
            ? prefs.notifications
            : undefined;
        const keepAwake =
          typeof prefs?.keepAwake === "boolean" ? prefs.keepAwake : undefined;
        if (notifications === undefined && keepAwake === undefined) return;
        const dir = userData();
        await updateGlobalSettings(dir, (s) => ({
          ...s,
          ...(notifications !== undefined ? { notifications } : {}),
          ...(keepAwake !== undefined ? { keepAwake } : {}),
        }));
        hooks.onAttentionChanged?.(
          attentionSettingsOf(await readGlobalSettings(dir)),
        );
      },
    },
    // Settings → Update: automatic checks/downloads. App-global and applied
    // LIVE via the hook (the update service cancels or restarts its cycle).
    autoUpdate: {
      get: async () => {
        const s = await readGlobalSettings(userData());
        return s.autoUpdate ?? true;
      },
      set: async (value) => {
        const enabled = value === true;
        await updateGlobalSettings(userData(), (s) => ({
          ...s,
          autoUpdate: enabled,
        }));
        hooks.onAutoUpdateChanged?.(enabled);
      },
    },
    // Settings → Appearance (night-mode slice 2). The renderer's theme
    // controller applies it live; main just persists (validated on read).
    // Default "system" (user 2026-07-14): a first launch follows the OS
    // appearance; light/dark stay explicit overrides.
    theme: {
      get: async () => {
        const s = await readGlobalSettings(userData());
        return s.theme ?? "system";
      },
      set: async (value) => {
        if (value !== "light" && value !== "dark" && value !== "system") {
          return;
        }
        const theme: ThemePref = value;
        await updateGlobalSettings(userData(), (s) => ({ ...s, theme }));
        hooks.onThemeChanged?.(theme);
      },
    },
    // Settings → 差分协处理器 → PDF picture transcription (2026-10-01). Per
    // user and LIVE: persisted here, mirrored to the running host, which
    // every session reads at its next attach. Anything but a boolean is
    // ignored.
    pdfPictureTranscripts: {
      get: async () =>
        pdfPictureTranscriptsEnabled(await readGlobalSettings(userData())),
      set: async (value) => {
        if (typeof value !== "boolean") return;
        await updateGlobalSettings(userData(), (s) => ({
          ...s,
          pdfPictureTranscripts: value,
        }));
        deps.host()?.setPdfPictureTranscription(value);
      },
    },
    // Settings → 窗口 → composer predictions (2026-10-10). Per user and LIVE:
    // persisted here, mirrored to the running host, which reads it at every
    // finished turn. Anything but a boolean is ignored.
    composerPredictions: {
      get: async () =>
        composerPredictionsEnabled(await readGlobalSettings(userData())),
      set: async (value) => {
        if (typeof value !== "boolean") return;
        await updateGlobalSettings(userData(), (s) => ({
          ...s,
          composerPredictions: value,
        }));
        deps.host()?.setComposerPredictions(value);
      },
    },
    // Settings → Voice: Herta's real-time synthesized voice (ADR 0042).
    // App-global and applied LIVE — the synthesizer reads the cached flag at
    // every speech stream's start. The read reports the ASSET facts
    // alongside the toggle so the row can explain a silent install rather
    // than claim the voice is on when nothing can speak.
    realtimeVoice: {
      get: async (): Promise<RealtimeVoiceState> => {
        const s = await readGlobalSettings(userData());
        const enabled = s.realtimeVoice ?? true;
        voice.realtimeEnabled = enabled;
        const st = voice.synthesizer?.status();
        return {
          enabled,
          bundle: st?.bundle ?? false,
          runtime: st?.runtime ?? false,
          failed: st?.failed ?? false,
          model: (await voice.voiceModel?.state()) ?? {
            phase: "absent",
            receivedBytes: 0,
            totalBytes: TTS_ARCHIVE_BYTES,
            unpackedBytes: TTS_BUNDLE_BYTES,
          },
          engine: voice.engine,
          minimax: {
            key: await getMiniMaxKeyStatus(),
            planKey: await getMiniMaxPlanKeyStatus(),
            voice: voice.minimaxVoice?.state() ?? { phase: "absent" },
            refusal: voice.minimaxRefusal(),
          },
        };
      },
      set: async (value) => {
        const next = value === true;
        voice.realtimeEnabled = next;
        // Off mid-reply: the renderer fades what is on air; this ends what
        // is still being made, so the rest of the reply types unvoiced
        // instead of resuming one sentence later (ADR 0042 §7c).
        if (!next) voice.stopSpeech();
        await updateGlobalSettings(userData(), (s) => ({
          ...s,
          realtimeVoice: next,
        }));
      },
    },
    // Settings → Voice: her voice without the terminal effect, and the
    // English in a Chinese reply read aloud (ADR 0042 amendment 2026-12-25).
    // Per user and LIVE, both off unless stored as on. Anything but a
    // boolean is ignored.
    cleanVoice: {
      get: async () =>
        (await readGlobalSettings(userData())).cleanVoice === true,
      set: async (value) => {
        if (typeof value !== "boolean") return;
        await updateGlobalSettings(userData(), (s) => ({
          ...s,
          cleanVoice: value,
        }));
        voice.cleanVoice = value;
      },
    },
    spokenEnglish: {
      get: async () =>
        (await readGlobalSettings(userData())).spokenEnglish === true,
      set: async (value) => {
        if (typeof value !== "boolean") return;
        await updateGlobalSettings(userData(), (s) => ({
          ...s,
          spokenEnglish: value,
        }));
        voice.spokenEnglish = value;
      },
    },
  };
}

export function registerSettingsHandlers(deps: SettingsIpcDeps): void {
  const { handle, voice, workspaceRoot } = deps;
  const rows = settingRows(deps);
  // Every Settings row's value through one keyed pair (owner 2026-11-23).
  // A key that is not a setting is refused, as a channel nobody registered
  // was.
  handle(CMD.getSetting, async (_e, key: unknown) => {
    if (!isSettingKey(key)) throw new Error(`not a setting: ${String(key)}`);
    return rows[key].get();
  });
  handle(CMD.setSetting, async (_e, key: unknown, value: unknown) => {
    if (!isSettingKey(key)) throw new Error(`not a setting: ${String(key)}`);
    await rows[key].set(value);
  });
  // Settings → Voice → the engine and the cloud voice (ADR 0062).
  handle(CMD.setVoiceEngine, async (_e, engine: VoiceEngine) => {
    const next: VoiceEngine = engine === "minimax" ? "minimax" : "local";
    voice.engine = next;
    await updateGlobalSettings(app.getPath("userData"), (s) => ({
      ...s,
      voiceEngine: next,
    }));
    // The clone is machinery, not a step (owner 2026-09-08): choosing
    // the cloud with a key in the store makes (or adopts) it now, unasked.
    if (next === "minimax" && voice.anyMiniMaxKey()) {
      void voice.minimaxVoice?.prepare();
    }
  });
  handle(CMD.getMiniMaxKeyStatus, async () => getMiniMaxKeyStatus());
  // A key is checked against the platform before it is stored — a key
  // neither host accepts is refused, like a DeepSeek key that fails its
  // auth check. A network failure stores it unverified — and a platform
  // that never answers is one (the deadline; the save must not spin for
  // the rest of the session).
  const checkKey = async (
    key: unknown,
  ): Promise<{ trimmed: string; unverified: boolean } | KeyRefused> => {
    const trimmed = typedKey(key);
    if (!isSendableKey(trimmed)) return MALFORMED;
    try {
      await probeHost(
        voice.minimaxFetch,
        trimmed,
        undefined,
        undefined,
        MINIMAX_CONTROL_TIMEOUT_MS,
      );
      return { trimmed, unverified: false };
    } catch (err) {
      if (err instanceof MiniMaxError && err.reason === "invalid_key") {
        return REJECTED;
      }
      return { trimmed, unverified: true };
    }
  };
  handle(CMD.setMiniMaxKey, async (_e, key: unknown) => {
    const checked = await checkKey(key);
    if ("reason" in checked) return checked;
    // The same key saved again keeps the clone (a fresh one would be a
    // fresh first-use fee, ADR 0062 §1.8); a different key may be another
    // account — forget the clone the old one owned, and make or adopt one
    // now if the cloud engine is chosen.
    const unchanged = readMiniMaxKeyPlain() === checked.trimmed;
    const { encrypted } = await setMiniMaxKey(checked.trimmed);
    const svc = voice.minimaxVoice;
    if (svc !== null) {
      if (unchanged) {
        if (voice.engine === "minimax" && svc.voice() === null) {
          void svc.prepare();
        }
      } else {
        void svc.reset().then(() => {
          if (voice.engine === "minimax") return svc.prepare();
          return undefined;
        });
      }
    }
    return {
      ok: true as const,
      encrypted,
      unverified: checked.unverified,
      status: await getMiniMaxKeyStatus(),
    };
  });
  handle(CMD.clearMiniMaxKey, async () => {
    await clearMiniMaxKey();
    return { ok: true as const, status: await getMiniMaxKeyStatus() };
  });
  // The token-plan key (ADR 0062 §1.8): speaks under the plan, cannot
  // clone. Saving it does not touch the clone; with the cloud chosen and
  // no clone yet it starts a prepare, which may adopt one the account
  // already paid for.
  handle(CMD.getMiniMaxPlanKeyStatus, async () => getMiniMaxPlanKeyStatus());
  handle(CMD.setMiniMaxPlanKey, async (_e, key: unknown) => {
    const checked = await checkKey(key);
    if ("reason" in checked) return checked;
    const { encrypted } = await setMiniMaxPlanKey(checked.trimmed);
    const svc = voice.minimaxVoice;
    if (svc !== null && voice.engine === "minimax" && svc.voice() === null) {
      void svc.prepare();
    }
    return {
      ok: true as const,
      encrypted,
      unverified: checked.unverified,
      status: await getMiniMaxPlanKeyStatus(),
    };
  });
  handle(CMD.clearMiniMaxPlanKey, async () => {
    await clearMiniMaxPlanKey();
    return { ok: true as const, status: await getMiniMaxPlanKeyStatus() };
  });
  handle(CMD.prepareMiniMaxVoice, async () => {
    if (voice.minimaxVoice === null) throw new Error("cloud voice not up");
    return voice.minimaxVoice.prepare();
  });
  // Settings → Voice → the model row (ADR 0061). Download resolves with
  // the state the download ENDED in; progress rides EVT.voiceModel.
  handle(CMD.downloadVoiceModel, async () => {
    if (voice.voiceModel === null)
      throw new Error("voice model service not up");
    return voice.voiceModel.download();
  });
  // Or from a file, which the system's dialog names, never the window.
  handle(CMD.installVoiceModelFile, async () => {
    const service = voice.voiceModel;
    if (service === null) throw new Error("voice model service not up");
    const file = (await deps.pickVoiceModel?.()) ?? null;
    return file === null ? service.state() : service.install(file);
  });
  handle(CMD.cancelVoiceModelDownload, async () => {
    voice.voiceModel?.cancel();
  });
  handle(CMD.removeVoiceModel, async () => {
    if (voice.voiceModel === null)
      throw new Error("voice model service not up");
    return voice.voiceModel.remove();
  });
  // Settings → DeepSeek key. The secure store is the single source of truth;
  // `host.setDeepSeekKey` mirrors it to the running session's live key so the
  // NEXT turn uses it with no restart. Only the masked status crosses back to
  // the renderer (the raw key stays in main).
  handle(CMD.getDeepSeekKeyStatus, () => getDeepSeekKeyStatus());
  handle(CMD.setDeepSeekKey, async (_e, key: unknown) => {
    const trimmed = typedKey(key);
    if (!isSendableKey(trimmed)) return MALFORMED;
    // Validate before persisting (a cheap token-free auth check). A rejected
    // key is never stored, so "Connected" stays truthful and no doomed turn
    // ever runs. A check we couldn't complete (offline) saves anyway, flagged
    // `unverified`, rather than blocking the user.
    const verdict = await validateDeepSeekKey(trimmed);
    if (verdict === "rejected") return REJECTED;
    const { encrypted } = await setDeepSeekKey(trimmed);
    deps.host()?.setDeepSeekKey(trimmed);
    return {
      ok: true as const,
      encrypted,
      status: await getDeepSeekKeyStatus(),
      unverified: verdict === "unreachable",
    };
  });
  handle(CMD.clearDeepSeekKey, async () => {
    await clearDeepSeekKey();
    deps.host()?.setDeepSeekKey("");
    return { ok: true as const, status: await getDeepSeekKeyStatus() };
  });
  // Settings → API 密钥: Claude's, GPT's and Gemini's keys (ADR 0088 §20),
  // the same contract as DeepSeek's above — checked before it is stored, the
  // raw key never crossing back. A change reaches the running app at once:
  // the host's live key for 板砖's next delegation, and the models again,
  // since a role on a provider whose key went away falls back to its
  // default (and comes back with the key).
  const applyProviderKey = async (provider: OtherProvider): Promise<void> => {
    const keys = providerKeysOf(deps);
    const host = deps.host();
    if (host === null) return;
    host.setProviderKey(provider, keys[provider] ?? "");
    const live = effectiveModels(
      await readAppSettings(workspaceRoot()),
      process.env,
      keyedBy(keys),
    );
    host.setModels({
      actorModel: live.actorModel,
      backendModel: live.backendModel,
      predictionModel: live.predictionModel,
      dreamModel: live.dreamModel,
    });
  };
  const providerArg = (provider: unknown): OtherProvider => {
    if (!isOtherProvider(provider)) {
      throw new Error(`not a provider: ${String(provider)}`);
    }
    return provider;
  };
  handle(CMD.getProviderKeyStatus, async (_e, provider: unknown) =>
    getSecretStatus(providerArg(provider)),
  );
  handle(CMD.setProviderKey, async (_e, provider: unknown, key: unknown) => {
    const p = providerArg(provider);
    const trimmed = typedKey(key);
    if (!isSendableKey(trimmed)) return MALFORMED;
    const verdict = await (deps.validateKey ?? validateProviderKey)(p, trimmed);
    if (verdict === "rejected") return REJECTED;
    const { encrypted } = await setSecret(p, trimmed);
    await applyProviderKey(p);
    return {
      ok: true as const,
      encrypted,
      status: await getSecretStatus(p),
      unverified: verdict === "unreachable",
    };
  });
  handle(CMD.clearProviderKey, async (_e, provider: unknown) => {
    const p = providerArg(provider);
    await clearSecret(p);
    await applyProviderKey(p);
    return { ok: true as const, status: await getSecretStatus(p) };
  });
  // Settings → 模型 → 其他… (ADR 0088 amendment 2026-12-04): a model the
  // table does not list yet, checked before it is kept; and taken out.
  handle(
    CMD.checkModel,
    async (_e, role: unknown, provider: unknown, name: unknown) => {
      if (!isModelRole(role)) throw new Error(`not a role: ${String(role)}`);
      if (typeof provider !== "string" || !isProviderId(provider)) {
        throw new Error(`not a provider: ${String(provider)}`);
      }
      return checkTypedModel(
        deps,
        role,
        provider,
        typeof name === "string" ? name : "",
      );
    },
  );
  handle(CMD.forgetModel, async (_e, id: unknown) => {
    if (typeof id !== "string") throw new Error("not a model id");
    return forgetTypedModel(deps, id);
  });
}
