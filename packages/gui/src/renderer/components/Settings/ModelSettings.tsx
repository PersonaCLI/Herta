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
import { PROVIDER_AVATARS } from "../../lib/provider-avatar.js";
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

const ROLE_KEYS = {
  herta: { label: "models.herta", desc: "models.hertaDesc" },
  prediction: { label: "models.prediction", desc: "models.predictionDesc" },
  banzhuan: { label: "models.banzhuan", desc: "models.banzhuanDesc" },
  dream: { label: "models.dream", desc: "models.dreamDesc" },
} as const satisfies Record<string, Record<string, MessageKey>>;

/**
 * Settings → 模型 (ADR 0081, ADR 0088 §21): one row per role — 大黑塔,
 * 输入预测, 板砖, 入梦 — and one menu of the role's models, provider by
 * provider with a hairline between them (each label names its provider:
 * "Claude Opus 5.5"), each with its provider's avatar, the pick's on the
 * trigger (amended 2026-12-03). A model whose provider has no key is listed and not
 * pickable, with a word saying it needs one (Settings → API 密钥). Herta's
 * list has no Sonnet (item 12), the prediction's has it (step 5), 入梦's has
 * no Claude (amendment item 23). The effort stays on the 差分协处理器 pane.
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

  const picks: Picks = {
    actor: models.actor,
    ...(models.prediction !== undefined
      ? { prediction: models.prediction }
      : {}),
    backend: models.backend,
    ...(models.dream !== undefined ? { dream: models.dream } : {}),
  };
  /** A role's row: its name, what it is for, and its one model menu. */
  const roleRow = (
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
    const ordered = PROVIDER_ORDER.flatMap((p) =>
      options.filter((m) => m.provider === p),
    );
    const k = ROLE_KEYS[role];
    const label = t(k.label);
    return (
      <SettingRow
        title={label}
        description={t(k.desc)}
        control={
          <Select<string>
            floating
            value={current}
            ariaLabel={t("models.aria", { role: label })}
            options={ordered.map((m, i) => ({
              value: m.id,
              label: m.label,
              icon: PROVIDER_AVATARS[m.provider],
              ...(i > 0 && ordered[i - 1]?.provider !== m.provider
                ? { startsGroup: true }
                : {}),
              ...(keyed.has(m.provider)
                ? {}
                : { disabled: true, hint: t("models.needsKey") }),
            }))}
            onChange={set}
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
