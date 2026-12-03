import { useEffect, useRef, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import type {
  ModelCatalog,
  ModelConfig,
  ModelOption,
  ProviderId,
} from "../../ipc/bridge-types.js";
import { Select } from "./Select.js";
import { SettingRow } from "./SettingRow.js";
import { useRememberedSetting } from "./settings-snapshot.js";

/** What a bridge from before ADR 0088 offers: the two DeepSeek models, for
 *  both roles. Main's catalog replaces it on the first read. */
const DEEPSEEK_ONLY: ModelCatalog = {
  herta: [
    {
      id: "deepseek-v4-pro",
      provider: "deepseek",
      label: "DeepSeek Pro",
      preferred: true,
    },
    {
      id: "deepseek-flash",
      provider: "deepseek",
      label: "DeepSeek Flash",
      preferred: false,
    },
  ],
  prediction: [
    {
      id: "deepseek-v4-pro",
      provider: "deepseek",
      label: "DeepSeek Pro",
      preferred: true,
    },
    {
      id: "deepseek-flash",
      provider: "deepseek",
      label: "DeepSeek Flash",
      preferred: false,
    },
  ],
  dream: [
    {
      id: "deepseek-v4-pro",
      provider: "deepseek",
      label: "DeepSeek Pro",
      preferred: true,
    },
  ],
  banzhuan: [
    {
      id: "deepseek-v4-pro",
      provider: "deepseek",
      label: "DeepSeek Pro",
      preferred: false,
    },
    {
      id: "deepseek-flash",
      provider: "deepseek",
      label: "DeepSeek Flash",
      preferred: true,
    },
  ],
  keyed: ["deepseek"],
};

/** The real handler's defaults (actor Pro, owner 2026-08-17; the
 *  prediction Pro, ADR 0088 §17; 板砖 the flash, ADR 0048 §5a/§5b), so the
 *  rows never flash a wrong pick while the read is in flight. Keep in
 *  lockstep with main's `DEFAULT_*_MODEL`. */
const DEFAULT_MODELS: ModelConfig = {
  actor: "deepseek-v4-pro",
  prediction: "deepseek-v4-pro",
  backend: "deepseek-flash",
  dream: "deepseek-v4-pro",
};

const PROVIDER_ORDER: readonly ProviderId[] = [
  "deepseek",
  "anthropic",
  "openai",
  "gemini",
];

const PROVIDER_NAME: Record<ProviderId, MessageKey> = {
  deepseek: "keys.provider.deepseek",
  anthropic: "keys.provider.anthropic",
  openai: "keys.provider.openai",
  gemini: "keys.provider.gemini",
};

const ROLE_KEYS = {
  herta: {
    label: "models.herta",
    provider: "models.actorProvider",
    providerDesc: "models.actorProviderDesc",
    model: "models.actor",
    modelDesc: "models.actorDesc",
  },
  prediction: {
    label: "models.prediction",
    provider: "models.predictionProvider",
    providerDesc: "models.predictionProviderDesc",
    model: "models.predictionModel",
    modelDesc: "models.predictionModelDesc",
  },
  banzhuan: {
    label: "models.banzhuan",
    provider: "models.provider",
    providerDesc: "models.providerDesc",
    model: "models.backend",
    modelDesc: "models.backendDesc",
  },
  dream: {
    label: "models.dream",
    provider: "models.dreamProvider",
    providerDesc: "models.dreamProviderDesc",
    model: "models.dreamModel",
    modelDesc: "models.dreamModelDesc",
  },
} as const satisfies Record<string, Record<string, MessageKey>>;

function providerOfModel(
  options: readonly ModelOption[],
  id: string,
): ProviderId {
  return options.find((o) => o.id === id)?.provider ?? "deepseek";
}

/**
 * Settings → 模型 (ADR 0081, ADR 0088 §21): one group of rows per role.
 * 大黑塔, 输入预测 and 板砖 each pick a provider, then one of its models
 * (Herta's list has no Sonnet, item 12; the prediction's has it, step 5).
 * A provider without a key is listed and not pickable, with a word saying
 * it needs one (Settings → API 密钥). The effort stays on the 差分协处理器
 * pane. Live: main hands a pick to the running host — Herta's next turn,
 * the next prediction, 板砖's next delegation, the next dream pass — and
 * refuses one it cannot run; the row then snaps back. 入梦's list is the
 * dream role's (ADR 0088 amendment item 23: no Claude). A bridge whose
 * catalog has no rows for a role shows no group for it.
 */
export function ModelSettings(): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  const supported = bridge.settingKeys.includes("model");
  const [models, setModels] = useRememberedSetting(
    bridge,
    "models.config",
    DEFAULT_MODELS,
  );
  const [failed, setFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  // Once the user picks, the in-flight read must not clobber the pick.
  const touchedRef = useRef(false);
  // Latest-wins: only the newest failed write may snap back.
  const writeSeqRef = useRef(0);

  useEffect(() => {
    if (!bridge.settingKeys.includes("model")) return;
    let alive = true;
    bridge.getSetting("model").then(
      (c) => {
        if (alive && !touchedRef.current) setModels(c);
      },
      () => {
        if (alive) setLoadFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [bridge, setModels]);

  const catalog = models.catalog ?? DEEPSEEK_ONLY;
  const keyed = new Set(catalog.keyed);

  type Picks = {
    actor: string;
    prediction?: string;
    backend: string;
    dream?: string;
  };
  const write = (next: Picks): void => {
    const prev = models;
    writeSeqRef.current += 1;
    const seq = writeSeqRef.current;
    touchedRef.current = true;
    setModels({ ...models, ...next });
    setFailed(false);
    void bridge
      .setSetting("model", {
        actor: next.actor,
        ...(next.prediction !== undefined
          ? { prediction: next.prediction }
          : {}),
        backend: next.backend,
        ...(next.dream !== undefined ? { dream: next.dream } : {}),
      })
      .catch(() => {
        if (seq !== writeSeqRef.current) return;
        setModels(prev);
        setFailed(true);
      });
  };

  /** A role's two rows: its provider, then a model of that provider. A
   *  provider pick takes the provider's preferred model for the role. */
  const picks: Picks = {
    actor: models.actor,
    ...(models.prediction !== undefined
      ? { prediction: models.prediction }
      : {}),
    backend: models.backend,
    ...(models.dream !== undefined ? { dream: models.dream } : {}),
  };
  const roleRows = (
    role: "herta" | "prediction" | "banzhuan" | "dream",
    options: readonly ModelOption[],
  ): JSX.Element => {
    const current =
      role === "herta"
        ? models.actor
        : role === "prediction"
          ? (models.prediction ?? DEFAULT_MODELS.prediction ?? "")
          : role === "dream"
            ? (models.dream ?? DEFAULT_MODELS.dream ?? "")
            : models.backend;
    const provider = providerOfModel(options, current);
    const providers = PROVIDER_ORDER.filter((p) =>
      options.some((m) => m.provider === p),
    );
    const set = (id: string): void =>
      write(
        role === "herta"
          ? { ...picks, actor: id }
          : role === "prediction"
            ? { ...picks, prediction: id }
            : role === "dream"
              ? { ...picks, dream: id }
              : { ...picks, backend: id },
      );
    const onProvider = (p: ProviderId): void => {
      const ofIt = options.filter((m) => m.provider === p);
      const pick = ofIt.find((m) => m.preferred) ?? ofIt[0];
      if (pick !== undefined) set(pick.id);
    };
    const k = ROLE_KEYS[role];
    return (
      <>
        <p className="settings-rows-label">{t(k.label)}</p>
        <SettingRow
          title={t(k.provider)}
          description={t(k.providerDesc)}
          control={
            <Select<ProviderId>
              value={provider}
              ariaLabel={t(k.provider)}
              options={providers.map((p) => ({
                value: p,
                label: t(PROVIDER_NAME[p]),
                ...(keyed.has(p)
                  ? {}
                  : { disabled: true, hint: t("models.needsKey") }),
              }))}
              onChange={onProvider}
            />
          }
        />
        <SettingRow
          title={t(k.model)}
          description={t(k.modelDesc)}
          control={
            <Select<string>
              value={current}
              ariaLabel={t(k.model)}
              options={options
                .filter((m) => m.provider === provider)
                .map((m) => ({ value: m.id, label: m.label }))}
              onChange={set}
            />
          }
        />
      </>
    );
  };

  return (
    <>
      <p className="settings-intro">{t("models.intro")}</p>
      {/* In the pane itself, not a scrolling `.settings-rows` list: the
          list's box cut the provider menu off under its last row (checked
          in the app, 2026-12-02). */}
      {supported && (
        <>
          {roleRows("herta", catalog.herta)}
          {catalog.prediction !== undefined &&
            roleRows("prediction", catalog.prediction)}
          {roleRows("banzhuan", catalog.banzhuan)}
          {catalog.dream !== undefined && roleRows("dream", catalog.dream)}
        </>
      )}
      {failed && <p className="settings-note">{t("common.couldntSave")}</p>}
      {!failed && loadFailed && (
        <p className="settings-note">{t("settings.loadFailed")}</p>
      )}
    </>
  );
}
