import { useEffect } from "react";
import type {
  BackupReason,
  BackupState,
} from "../../../shared/backup-state.js";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { MessageKey } from "../../i18n/keys.js";
import { type TFn, useLocale, useT } from "../../i18n/LocaleProvider.js";
import type { Locale } from "../../ipc/bridge-types.js";
import { Button } from "../ui/index.js";
import { SettingRow } from "./SettingRow.js";
import { useRememberedSetting } from "./settings-snapshot.js";

const IDLE_STATE: BackupState = { phase: "idle" };

const SAVE_FAILED: Readonly<Partial<Record<BackupReason, MessageKey>>> = {
  busy: "backup.fail.busy",
  disk_full: "backup.fail.saveFull",
  unwritable: "backup.fail.unwritable",
};
const RESTORE_FAILED: Readonly<Partial<Record<BackupReason, MessageKey>>> = {
  cancelled: "backup.fail.cancelled",
  disk_full: "backup.fail.restoreFull",
  unreadable: "backup.fail.unreadable",
  not_a_backup: "backup.fail.notABackup",
  damaged: "backup.fail.damaged",
  newer_version: "backup.fail.newer",
};

/** `1.4 GB`: what a file manager says of the file. */
export function fileSize(bytes: number): string {
  const units = ["KB", "MB", "GB", "TB"] as const;
  let n = bytes / 1024;
  let unit: (typeof units)[number] = "KB";
  for (const next of units.slice(1)) {
    if (n < 1000) break;
    n /= 1024;
    unit = next;
  }
  return `${n.toFixed(n < 10 ? 1 : 0)} ${unit}`;
}

/** The sentences under the rows: how the job goes, or how it ended. */
function report(state: BackupState, t: TFn): readonly string[] {
  switch (state.phase) {
    case "saving":
      return [t("backup.saving")];
    case "reading":
      return [t("backup.reading")];
    case "restoring":
      return [t("backup.restoring")];
    case "saved":
      return [
        t("backup.saved", {
          sessions: state.sessions,
          size: fileSize(state.bytes),
        }),
        ...(state.leftOut > 0
          ? [t("backup.leftOut", { n: state.leftOut })]
          : []),
      ];
    case "restored":
      return [
        t("backup.restored", { added: state.added }),
        ...(state.present > 0
          ? [t("backup.present", { n: state.present })]
          : []),
        ...(state.missing > 0
          ? [t("backup.missing", { n: state.missing })]
          : []),
        ...(state.dreams === "kept" ? [t("backup.dreamsKept")] : []),
        ...(state.dreams === "busy" ? [t("backup.dreamsBusy")] : []),
        ...(state.settings ? [t("backup.settings")] : []),
      ];
    case "failed": {
      const why =
        state.of === "save"
          ? (SAVE_FAILED[state.reason] ?? "backup.fail.save")
          : (RESTORE_FAILED[state.reason] ?? "backup.fail.restore");
      return [
        t(why),
        ...(state.added > 0 ? [t("backup.partly", { n: state.added })] : []),
      ];
    }
    default:
      return [];
  }
}

const dateOf = (iso: string, locale: Locale): string =>
  new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(iso));

/**
 * Settings → 备份 (ADR 0097): the user's data into one file, and back. Main
 * does the work and says where it stands, so the pane can be left and the
 * window reloaded while it runs; the system's own dialogs name the file.
 *
 * A chosen backup is not restored before the user has seen its day and what
 * it holds. The bridge surface is OPTIONAL: the website demo and test fakes
 * omit it.
 */
export function BackupSettings(): JSX.Element {
  const t = useT();
  const { locale } = useLocale();
  const { bridge } = useHertaBridge();
  const [state, setState] = useRememberedSetting(
    bridge,
    "backup.state",
    IDLE_STATE,
  );
  useEffect(() => {
    // The answer is where it stood when it was asked: an event that came
    // meanwhile is newer.
    let wanted = true;
    const unsub = bridge.onBackup?.((s) => {
      wanted = false;
      setState(s);
    });
    void bridge.backupState?.().then(
      (s) => {
        if (wanted) setState(s);
      },
      () => undefined,
    );
    return () => {
      wanted = false;
      unsub?.();
    };
  }, [bridge, setState]);

  const intro = (
    <>
      <p className="settings-intro">{t("backup.intro")}</p>
      <p className="settings-intro">{t("backup.limits")}</p>
    </>
  );
  const step = bridge.backup;
  if (step === undefined) {
    return (
      <>
        {intro}
        <p className="settings-note">{t("backup.unsupported")}</p>
      </>
    );
  }

  const running = state.phase === "saving" || state.phase === "restoring";
  const busy = running || state.phase === "reading";
  const percent = running ? Math.floor(state.progress * 100) : null;
  const lines = report(state, t);
  const cancel = (
    <Button className="settings-btn" onClick={() => void step("cancel")}>
      {t("backup.cancel")}
    </Button>
  );
  return (
    <>
      {intro}
      <SettingRow
        title={t("backup.save")}
        description={t("backup.saveDesc")}
        control={
          state.phase === "saving" ? (
            cancel
          ) : (
            <Button
              className="settings-btn"
              disabled={busy}
              onClick={() => void step("save")}
            >
              {t("backup.saveButton")}
            </Button>
          )
        }
      />
      <SettingRow
        title={t("backup.restore")}
        description={t("backup.restoreDesc")}
        control={
          state.phase === "restoring" ? (
            cancel
          ) : (
            <Button
              className="settings-btn"
              disabled={busy}
              onClick={() => void step("choose")}
            >
              {t("backup.restoreButton")}
            </Button>
          )
        }
      />
      {state.phase === "chosen" && (
        <SettingRow
          title={t("backup.chosen", { date: dateOf(state.createdAt, locale) })}
          description={t("backup.chosenDesc", {
            sessions: state.sessions,
            present: state.present,
          })}
          control={
            <div className="settings-row-actions">
              {cancel}
              <Button
                variant="primary"
                className="settings-btn"
                onClick={() => void step("restore")}
              >
                {t("backup.confirm")}
              </Button>
            </div>
          }
        />
      )}
      {percent !== null && (
        <div
          className="settings-progress is-apart"
          role="progressbar"
          aria-label={lines[0]}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span
            className="settings-progress__fill"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      <p
        className={`settings-note${state.phase === "failed" ? " is-error" : ""}`}
        role="status"
        data-testid="backup-status"
      >
        {lines.join(locale === "zh" ? "" : " ")}
        {/* The bar says it to a screen reader. */}
        {percent !== null && <span aria-hidden="true"> {percent}%</span>}
      </p>
    </>
  );
}
