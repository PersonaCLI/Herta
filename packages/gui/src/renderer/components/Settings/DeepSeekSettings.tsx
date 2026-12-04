import { useEffect, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useSessionSelector } from "../../hooks/useSessionSelector.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { PROVIDER_AVATARS } from "../../lib/provider-avatar.js";
import { KeyRow } from "./KeyRow.js";
import { useRememberedSetting } from "./settings-snapshot.js";

/**
 * The DeepSeek API-key section, at the head of Settings → API 密钥 (ADR 0088
 * §20: its key is the one the app requires; the models moved to Settings →
 * 模型). Reads the masked status on mount (the raw key never leaves the main
 * process); lets the user set/replace and delete the key.
 * Live-apply — a change takes effect on the NEXT turn with no restart, so there
 * is no restart note. Save and Delete are disabled while a turn is in flight
 * (changing the key mid-turn would 401 a running request). See the
 * 2026-06-24-deepseek-key design. Since ADR 0089 slice 6 (owner 2026-12-04)
 * it is the shared key row, as the three optional keys under it are: one
 * width and one size for all four.
 */
export function DeepSeekSettings(): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  // A selector, not the whole snapshot: with the pane open during a turn,
  // `useActiveSession()` re-rendered it on every streamed token to re-derive
  // this one boolean (perf audit 2026-09-20).
  const busy = useSessionSelector((s) => s.status !== "idle");

  // The last-known masked status on the first frame (settings-snapshot.ts):
  // the pane used to paint 检查中… and then 已连接 plus the delete link, which
  // stepped everything under it down on every switch in (owner 2026-09-18).
  // null — 检查中… — only when nothing has been read yet.
  const [status, setStatus] = useRememberedSetting(
    bridge,
    "deepseek.keyStatus",
    null,
  );
  // A rejected status fetch previously left `status` null forever — the pane
  // showed "Checking…" indefinitely with no retry affordance.
  const [statusFailed, setStatusFailed] = useState(false);
  const [unverified, setUnverified] = useState(false);

  useEffect(() => {
    let alive = true;
    bridge.getDeepSeekKeyStatus().then(
      (s) => {
        if (alive) setStatus(s);
      },
      () => {
        if (alive) setStatusFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [bridge, setStatus]);

  // The host keeps its emphasized style (settings-key-host) and stays
  // verbatim in every locale, as on the other providers' rows.
  const host = "platform.deepseek.com";
  const descParts = t("keys.desc.deepseek").split(host);

  return (
    <>
      <p className="settings-intro">{t("deepseek.intro")}</p>
      <KeyRow
        title={t("keys.provider.deepseek")}
        avatar={PROVIDER_AVATARS.deepseek}
        description={
          <>
            {descParts[0]}
            <span className="settings-key-host">{host}</span>
            {descParts[1] ?? ""}
          </>
        }
        placeholder="sk-…"
        ariaLabel={t("deepseek.keyAria")}
        status={status}
        statusFailed={statusFailed}
        unchecked={false}
        rejectedNote={t("deepseek.rejected")}
        save={(key) => bridge.setDeepSeekKey(key)}
        clear={() => bridge.clearDeepSeekKey()}
        onStatus={setStatus}
        onUnverified={setUnverified}
        locked={busy}
        notes={
          <>
            {busy && (
              <p className="settings-note is-inline">{t("deepseek.busy")}</p>
            )}
            {unverified && (
              <p className="settings-note is-inline">
                {t("deepseek.unverified")}
              </p>
            )}
          </>
        }
      />
    </>
  );
}
