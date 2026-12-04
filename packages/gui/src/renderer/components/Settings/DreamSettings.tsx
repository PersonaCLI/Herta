import { useEffect, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import type { DreamConfig, ProviderId } from "../../ipc/bridge-types.js";
import { Toggle } from "../ui/index.js";
import { SettingRow } from "./SettingRow.js";
import { useRememberedSetting } from "./settings-snapshot.js";

/**
 * The Dream settings section — a single "Enable Dream" toggle. Reads the
 * persisted flag via IPC on mount; a change writes it and applies on the next
 * app restart (restart-to-apply), so a "Restart to apply." note appears once the
 * user has changed it. See SPEC 2026-06-23 dream-settings.
 */
const PROVIDER_NAME: Record<ProviderId, MessageKey> = {
  deepseek: "keys.provider.deepseek",
  anthropic: "keys.provider.anthropic",
  openai: "keys.provider.openai",
  gemini: "keys.provider.gemini",
};

/** What "dream for less" does on each provider (ADR 0088 amendment item
 *  30). Claude has no dream role. */
const CHEAPER_DESC: Record<ProviderId, MessageKey> = {
  deepseek: "dream.cheaperDescDeepseek",
  anthropic: "dream.cheaperDescDeepseek",
  openai: "dream.cheaperDescOpenai",
  gemini: "dream.cheaperDescGemini",
};

export function DreamSettings(): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  // Whose quota the next pass uses, and a stand-down in force (ADR 0088
  // amendment items 23, 28): main says both on a read.
  const [provider, setProvider] = useState<ProviderId>("deepseek");
  // Economy mode, once "Dream for less" (item 30): null until main says, so a bridge from
  // before it shows no row.
  const [cheaper, setCheaper] = useState<boolean | null>(null);
  const [cheaperFailed, setCheaperFailed] = useState(false);
  const [stoodDown, setStoodDown] = useState<DreamConfig["stoodDown"]>();
  // The last-known value on the first frame (settings-snapshot.ts); OFF —
  // Dream is opt-in (2026-09-21) — only when nothing has been read yet.
  const [enabled, setEnabled] = useRememberedSetting(
    bridge,
    "dream.enabled",
    false,
  );
  // What the RUNNING app is using. The restart note shows only when the
  // toggle now DIFFERS from it, so toggling back to it hides the note again.
  // Main says it (`running`); the saved value on this pane's mount stood in
  // for it before, and a pane reopened after a change showed ON with no note
  // while the running app still had the old value (dream review
  // 2026-09-22, finding 20). A bridge that does not say keeps that stand-in.
  const [initial, setInitial] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  // A rejected config read previously died silently: the toggle showed the
  // optimistic default with `initial` never set, so the restart note could
  // never appear and the user had no idea the pane wasn't showing disk state.
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    bridge.getSetting("dream").then(
      (c) => {
        if (alive) {
          setEnabled(c.enabled);
          setInitial(c.running ?? c.enabled);
          setProvider(c.provider ?? "deepseek");
          setStoodDown(c.stoodDown);
          setCheaper(c.cheaper ?? null);
        }
      },
      () => {
        if (alive) setLoadFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [bridge, setEnabled]);

  const onChange = (next: boolean): void => {
    // Optimistic: flip now, persist async. If the write fails, snap back so the
    // toggle never claims a state that didn't reach disk.
    setEnabled(next);
    setFailed(false);
    void bridge.setSetting("dream", { enabled: next }).catch(() => {
      setEnabled(!next);
      setFailed(true);
    });
  };

  const changed = initial !== null && enabled !== initial;

  const onCheaper = (next: boolean): void => {
    setCheaper(next);
    setCheaperFailed(false);
    void bridge.setSetting("dream", { cheaper: next }).catch(() => {
      setCheaper(!next);
      setCheaperFailed(true);
    });
  };

  return (
    <>
      <p className="settings-intro">{t("dream.intro")}</p>
      <SettingRow
        title={t("dream.enable")}
        description={t("dream.enableDesc", {
          provider: t(PROVIDER_NAME[provider]),
        })}
        control={
          <Toggle
            checked={enabled}
            ariaLabel={t("dream.enable")}
            onChange={onChange}
          />
        }
      />
      {cheaper !== null && (
        <SettingRow
          title={t("dream.cheaper")}
          description={t(CHEAPER_DESC[provider], {
            provider: t(PROVIDER_NAME[provider]),
          })}
          control={
            <Toggle
              checked={cheaper}
              ariaLabel={t("dream.cheaper")}
              onChange={onCheaper}
            />
          }
        />
      )}
      {cheaperFailed && (
        <p className="settings-note">{t("common.couldntSave")}</p>
      )}
      {stoodDown !== undefined && (
        <p className="settings-note">
          {t(
            stoodDown.failure === "refusal"
              ? "dream.stoodDownRefusal"
              : "dream.stoodDownSuspended",
            { provider: t(PROVIDER_NAME[stoodDown.provider]) },
          )}
        </p>
      )}
      {failed ? (
        <p className="settings-note">{t("common.couldntSave")}</p>
      ) : loadFailed ? (
        <p className="settings-note">{t("settings.loadFailed")}</p>
      ) : (
        changed && <p className="settings-note">{t("common.restartToApply")}</p>
      )}
    </>
  );
}
