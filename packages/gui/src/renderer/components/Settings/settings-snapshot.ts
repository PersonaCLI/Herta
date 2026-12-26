import { useCallback, useState } from "react";
import type { BackupState } from "../../../shared/backup-state.js";
import type { FlowSettingsView } from "../../../shared/flow.js";
import type { SettingKey } from "../../../shared/setting-keys.js";
import type {
  AttentionSettings,
  BackendThinking,
  DeepSeekKeyStatus,
  HertaBridge,
  InteractionLanguageChoice,
  MiniMaxRefusalState,
  MiniMaxVoiceState,
  ModelConfig,
  RealtimeVoiceState,
  SettingReads,
  UpdateState,
  VoiceEngine,
  VoiceModelState,
} from "../../ipc/bridge-types.js";

/**
 * The last-known value of every read a Settings pane makes (owner
 * 2026-09-18: "some sections' status are loaded when clicked into that
 * section, which will cause the UX flash").
 *
 * A pane mounts when its nav item is clicked, and every pane used to start
 * from a default and correct itself when its read landed a few frames later:
 * 检查中… → 已连接 plus a delete link, the local-model row → the two MiniMax
 * key rows, — → v0.1.5. With a default that matches the stored value nothing
 * showed; with one that does not, every switch into the pane popped.
 *
 * So the pane's FIRST frame renders what was last known. `SettingsModal`
 * primes this store at app start and again on every open — long before a
 * click can reach a second section — and each pane writes its own state
 * through it, so a change made in a pane is what that pane shows when the
 * user comes back. The pane still reads on mount; that read now confirms
 * rather than reveals, and only a value that really changed in between
 * (a download finishing while another section was up) moves anything.
 *
 * Keyed by the bridge object: one store per app, and a fresh one per test.
 */
export interface SettingsSnapshot {
  "language.interaction": InteractionLanguageChoice;
  "window.closeToTray": boolean;
  "window.attention": AttentionSettings;
  "window.predictions": boolean;
  "update.version": string | null;
  "update.state": UpdateState;
  "update.auto": boolean;
  "backup.state": BackupState;
  "voice.realtime": RealtimeVoiceState | null;
  "voice.model": VoiceModelState | null;
  "voice.engine": VoiceEngine;
  "voice.minimaxKey": DeepSeekKeyStatus | null;
  "voice.minimaxPlanKey": DeepSeekKeyStatus | null;
  "voice.clone": MiniMaxVoiceState | null;
  "voice.refusal": MiniMaxRefusalState | null;
  "voice.clean": boolean;
  "voice.english": boolean;
  /** A MiniMax key saved while the platform could not check it (未核对).
   *  Only the save's answer says so — main keeps no such flag, so no read
   *  primes these; the pane's own write is what a remount shows (UX review
   *  2026-09-22, item 25: it read 已连接 after the pane was reopened). */
  "voice.minimaxKeyUnverified": boolean;
  "voice.minimaxPlanKeyUnverified": boolean;
  "dream.enabled": boolean;
  "deepseek.keyStatus": DeepSeekKeyStatus | null;
  /** Settings → API 密钥: Claude's, GPT's and Gemini's masked statuses
   *  (ADR 0088 §20). */
  "keys.anthropic": DeepSeekKeyStatus | null;
  "keys.openai": DeepSeekKeyStatus | null;
  "keys.gemini": DeepSeekKeyStatus | null;
  /** Settings → 模型, with main's catalog. */
  "models.config": ModelConfig;
  "banzhuan.thinking": BackendThinking;
  "banzhuan.bashFound": boolean | undefined;
  "banzhuan.pdfPictureTranscripts": boolean;
  /** Settings → 信息流: the switch and the picked keywords, and the day's
   *  refreshes left. Its pane read both on mount, and every chip and the
   *  switch played off → on as the read landed (owner 2026-10-31). */
  "flow.settings": FlowSettingsView | null;
  "flow.refreshesLeft": number | null;
}

type Key = keyof SettingsSnapshot;

interface Store {
  readonly values: Map<Key, unknown>;
  /** Bumped on every write — a prime that started before a pane's write
   *  must not put the older value back over it. */
  readonly versions: Map<Key, number>;
}

const stores = new WeakMap<object, Store>();

function storeFor(bridge: object): Store {
  let s = stores.get(bridge);
  if (s === undefined) {
    s = { values: new Map(), versions: new Map() };
    stores.set(bridge, s);
  }
  return s;
}

/** The last-known value, or `undefined` when nothing has been read yet. */
export function peekSetting<K extends Key>(
  bridge: object,
  key: K,
): SettingsSnapshot[K] | undefined {
  const s = stores.get(bridge);
  if (s === undefined || !s.values.has(key)) return undefined;
  return s.values.get(key) as SettingsSnapshot[K];
}

export function rememberSetting<K extends Key>(
  bridge: object,
  key: K,
  value: SettingsSnapshot[K],
): void {
  const s = storeFor(bridge);
  s.values.set(key, value);
  s.versions.set(key, (s.versions.get(key) ?? 0) + 1);
}

/**
 * `useState` whose first value is the last-known one and whose setter
 * writes through to the store. `fallback` is what the pane showed before
 * this store existed — the real handler's default — and still shows when
 * nothing has been read yet (the read failed, or the pane mounted before
 * the first prime landed).
 */
export function useRememberedSetting<K extends Key>(
  bridge: object,
  key: K,
  fallback: SettingsSnapshot[K],
): readonly [SettingsSnapshot[K], (next: SettingsSnapshot[K]) => void] {
  const [value, setValue] = useState<SettingsSnapshot[K]>(() => {
    const s = stores.get(bridge);
    return s?.values.has(key)
      ? (s.values.get(key) as SettingsSnapshot[K])
      : fallback;
  });
  const set = useCallback(
    (next: SettingsSnapshot[K]): void => {
      rememberSetting(bridge, key, next);
      setValue(next);
    },
    [bridge, key],
  );
  return [value, set] as const;
}

/**
 * Read everything the panes read and keep it. Every read is optional on the
 * bridge or in its `settingKeys` (the website demo and test fakes omit
 * most) and every failure is
 * silent — the pane's own read on mount is what reports a load failure.
 * A key a pane wrote after this prime began keeps the pane's value.
 */
export function primeSettings(bridge: HertaBridge): void {
  const s = storeFor(bridge);
  const started = new Map(s.versions);
  const keep = <K extends Key>(key: K, value: SettingsSnapshot[K]): void => {
    if ((s.versions.get(key) ?? 0) !== (started.get(key) ?? 0)) return;
    s.values.set(key, value);
  };
  const quiet = (): void => undefined;

  // A setting is read only where the host has it (`settingKeys`).
  const read = <K extends SettingKey>(
    key: K,
    then: (value: SettingReads[K]) => void,
  ): void => {
    if (!bridge.settingKeys.includes(key)) return;
    void bridge.getSetting(key).then(then, quiet);
  };

  read("interactionLanguage", (v) => keep("language.interaction", v));
  read("closeToTray", (v) => keep("window.closeToTray", v));
  read("attention", (v) => keep("window.attention", v));
  void bridge.getAppVersion?.().then((v) => keep("update.version", v), quiet);
  void bridge.getUpdateState?.().then((v) => keep("update.state", v), quiet);
  read("autoUpdate", (v) => keep("update.auto", v));
  void bridge.backupState?.().then((v) => keep("backup.state", v), quiet);
  read("realtimeVoice", (v) => {
    keep("voice.realtime", v);
    keep("voice.model", v.model);
    keep("voice.engine", v.engine);
    keep("voice.minimaxKey", v.minimax.key);
    keep("voice.minimaxPlanKey", v.minimax.planKey);
    keep("voice.clone", v.minimax.voice);
    keep("voice.refusal", v.minimax.refusal);
  });
  read("cleanVoice", (v) => keep("voice.clean", v));
  read("spokenEnglish", (v) => keep("voice.english", v));
  read("dream", (c) => keep("dream.enabled", c.enabled));
  void bridge
    .getDeepSeekKeyStatus?.()
    .then((v) => keep("deepseek.keyStatus", v), quiet);
  for (const provider of ["anthropic", "openai", "gemini"] as const) {
    void bridge
      .getProviderKeyStatus?.(provider)
      .then((v) => keep(`keys.${provider}`, v), quiet);
  }
  read("model", (v) => keep("models.config", v));
  read("backend", (c) => {
    keep("banzhuan.thinking", c.thinking);
    keep("banzhuan.bashFound", c.bashFound);
  });
  read("pdfPictureTranscripts", (v) =>
    keep("banzhuan.pdfPictureTranscripts", v),
  );
  void bridge.flowSettings?.().then((v) => keep("flow.settings", v), quiet);
  void bridge
    .flowState?.()
    .then((v) => keep("flow.refreshesLeft", v.refreshesLeft), quiet);
}
