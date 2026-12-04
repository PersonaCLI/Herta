import { useEffect, useRef, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import type {
  ModelCatalog,
  ModelConfig,
  ModelOption,
  ModelRoleId,
  ProviderId,
} from "../../ipc/bridge-types.js";
import { ModelPicker } from "./ModelPicker.js";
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

const ROLE_KEYS = {
  herta: { label: "models.herta", desc: "models.hertaDesc" },
  prediction: { label: "models.prediction", desc: "models.predictionDesc" },
  banzhuan: { label: "models.banzhuan", desc: "models.banzhuanDesc" },
  dream: { label: "models.dream", desc: "models.dreamDesc" },
} as const satisfies Record<string, Record<string, MessageKey>>;

/**
 * Settings → 模型 (ADR 0081, ADR 0088 §21): one row per role — 大黑塔,
 * 输入预测, 板砖, 入梦 — each with a two-level picker (`ModelPicker`,
 * amended 2026-12-04): the providers, then a provider's models beside it,
 * the pick's avatar on the trigger. A model whose provider has no key is
 * listed and not pickable, with a word saying it needs one (Settings → API
 * 密钥). Herta's list has no Sonnet (item 12), the prediction's has it
 * (step 5), 入梦's has no Claude (amendment item 23). Under a keyed
 * provider, 其他… checks a model the app does not list yet and picks it;
 * main keeps it for every role its family may serve (no Sonnet for Herta,
 * of Claude only Opus or Fable for her, no Claude for 入梦). The effort
 * stays on the 差分协处理器 pane.
 * Live: main hands a pick to the running host — Herta's next turn, the next
 * prediction, 板砖's next delegation, the next dream pass — and refuses one
 * it cannot run; the row then snaps back. A bridge whose catalog has no rows
 * for a role shows no row for it. One row a role, not a provider row and a
 * model row (owner 2026-12-03: the eight rows read as redundant and grew the
 * card past its floor).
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
  // The setting as last set: a check's new catalog and the pick written
  // right after it must not undo each other through a stale closure.
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const setModelsNow = (next: ModelConfig): void => {
    modelsRef.current = next;
    setModels(next);
  };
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
    const prev = modelsRef.current;
    writeSeqRef.current += 1;
    const seq = writeSeqRef.current;
    touchedRef.current = true;
    setModelsNow({ ...prev, ...next });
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
        setModelsNow(prev);
        setFailed(true);
      });
  };

  const picksOf = (m: ModelConfig): Picks => ({
    actor: m.actor,
    ...(m.prediction !== undefined ? { prediction: m.prediction } : {}),
    backend: m.backend,
    ...(m.dream !== undefined ? { dream: m.dream } : {}),
  });
  /** Main's answer to a check or a removal carries the catalog as it now
   *  stands, and each role's pick as it now runs: a removed model a role
   *  had picked reads as its default. */
  const takeConfig = (next: ModelConfig): void => {
    touchedRef.current = true;
    setModelsNow({ ...modelsRef.current, ...next });
  };
  const checkModel = bridge.checkModel;
  const forgetModel = bridge.forgetModel;
  /** A role's row: its name, what it is for, and its model picker. */
  const roleRow = (
    role: ModelRoleId,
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
    const set = (id: string): void => {
      const picks = picksOf(modelsRef.current);
      write(
        role === "herta"
          ? { ...picks, actor: id }
          : role === "prediction"
            ? { ...picks, prediction: id }
            : role === "dream"
              ? { ...picks, dream: id }
              : { ...picks, backend: id },
      );
    };
    const k = ROLE_KEYS[role];
    const label = t(k.label);
    const prefixes = catalog.prefixes;
    return (
      <SettingRow
        title={label}
        description={t(k.desc)}
        control={
          <ModelPicker
            value={current}
            options={options}
            keyed={keyed}
            ariaLabel={t("models.aria", { role: label })}
            roleLabel={label}
            onPick={set}
            {...(prefixes !== undefined && checkModel !== undefined
              ? {
                  other: {
                    prefixes,
                    check: async (provider: ProviderId, name: string) => {
                      const r = await checkModel(role, provider, name);
                      if (r.config !== undefined) takeConfig(r.config);
                      return r;
                    },
                    ...(forgetModel !== undefined
                      ? {
                          forget: (id: string) => {
                            void forgetModel(id).then(takeConfig, () =>
                              setFailed(true),
                            );
                          },
                        }
                      : {}),
                  },
                }
              : {})}
          />
        }
      />
    );
  };

  return (
    <>
      <p className="settings-intro">{t("models.intro")}</p>
      {/* In the pane itself, not a scrolling `.settings-rows` list: the
          list's box cut the menu off under its last row (checked in the
          app, 2026-12-02). The menus float at the body: 板砖's eleven
          models ran past the card's own edge (checked 2026-12-03). */}
      {supported && (
        <div className="settings-models">
          {roleRow("herta", catalog.herta)}
          {catalog.prediction !== undefined &&
            roleRow("prediction", catalog.prediction)}
          {roleRow("banzhuan", catalog.banzhuan)}
          {catalog.dream !== undefined && roleRow("dream", catalog.dream)}
        </div>
      )}
      {failed && <p className="settings-note">{t("common.couldntSave")}</p>}
      {!failed && loadFailed && (
        <p className="settings-note">{t("settings.loadFailed")}</p>
      )}
    </>
  );
}
