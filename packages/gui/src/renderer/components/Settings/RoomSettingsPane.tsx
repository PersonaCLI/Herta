import { useEffect, useState } from "react";
import {
  ROOM_STANDBY_MINUTES,
  type RoomDecisionView,
  type RoomFormName,
  type RoomSettings,
  type RoomStandbyMinutes,
} from "../../../shared/room.js";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { MessageKey } from "../../i18n/keys.js";
import { type TFn, useT } from "../../i18n/LocaleProvider.js";
import {
  refreshRoomDecision,
  setRoomSettings,
  useRoomOffer,
} from "../Room/room-offer.js";
import { Toggle } from "../ui/index.js";
import { Select } from "./Select.js";
import { SettingRow } from "./SettingRow.js";

const FORM_KEY: Readonly<Record<RoomFormName, MessageKey>> = {
  live: "room.form.live",
  rest: "room.form.rest",
  flat: "room.form.flat",
};

/** Main's reasons (`room-form.ts`, `RoomFormReason`), each with its words.
 *  A reason this table does not know is never shown raw. */
const WHY_KEY: Readonly<Record<string, MessageKey>> = {
  platform: "room.why.platform",
  choice: "room.why.choice",
  failed: "room.why.failed",
  data: "room.why.data",
  no_adapter: "room.why.no_adapter",
  software_adapter: "room.why.software_adapter",
  features: "room.why.features",
  limits: "room.why.limits",
  memory: "room.why.memory",
  free_memory: "room.why.free_memory",
};

const isForm = (v: unknown): v is RoomFormName =>
  v === "live" || v === "rest" || v === "flat";

/** The line saying which form this PC draws and why not a higher one. */
export function roomDecisionLines(
  t: TFn,
  settings: RoomSettings | null,
  decision: RoomDecisionView | null,
): string[] {
  if (settings?.on === false) return [t("room.settings.off")];
  if (decision === null) return [t("room.settings.checking")];
  const lines = [
    decision.form !== null
      ? t("room.settings.draws", { form: t(FORM_KEY[decision.form]) })
      : t("room.settings.drawsNone"),
  ];
  for (const p of decision.passed) {
    if (!isForm(p.form)) continue;
    lines.push(
      t("room.settings.passed", {
        form: t(FORM_KEY[p.form]),
        why: t(WHY_KEY[p.why] ?? "room.why.other"),
      }),
    );
  }
  return lines;
}

/**
 * Settings → 离屏 (ADR 0090 §11; amendment 2026-12-18, 4): the room on or
 * off, its highest form, which form this PC draws and why, and standby
 * with its wait (§7). A change applies at once: main reads the settings at
 * every decision and at every look of standby's watch.
 */
export function RoomSettingsPane(): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  const offer = useRoomOffer();
  const [failed, setFailed] = useState(false);
  // The memory that is free changes while the app runs.
  useEffect(() => {
    void refreshRoomDecision(bridge);
  }, [bridge]);
  const settings = offer.settings;
  const save = (next: RoomSettings): void => {
    setFailed(false);
    void setRoomSettings(bridge, next).then((ok) => setFailed(!ok));
  };
  const ready = offer.available && settings !== null;
  return (
    <>
      <p className="settings-intro">{t("room.settings.intro")}</p>
      <div className="settings-rows">
        <SettingRow
          title={t("room.settings.enable")}
          description={t("room.settings.enableDesc")}
          control={
            <Toggle
              checked={settings?.on === true}
              ariaLabel={t("room.settings.enable")}
              disabled={!ready}
              onChange={(on) => settings !== null && save({ ...settings, on })}
            />
          }
        />
        <SettingRow
          title={t("room.settings.form")}
          description={t("room.settings.formDesc")}
          control={
            <Select<RoomFormName>
              value={settings?.form ?? "live"}
              ariaLabel={t("room.settings.form")}
              options={[
                { value: "live", label: t("room.form.live") },
                { value: "rest", label: t("room.form.rest") },
                { value: "flat", label: t("room.form.flat") },
              ]}
              onChange={(form) => {
                if (ready && settings !== null) save({ ...settings, form });
              }}
            />
          }
        />
        <SettingRow
          title={t("room.settings.standby")}
          description={t("room.settings.standbyDesc")}
          control={
            <Toggle
              checked={settings?.on === true && settings.standby}
              ariaLabel={t("room.settings.standby")}
              disabled={!ready || settings?.on !== true}
              onChange={(standby) =>
                settings !== null && save({ ...settings, standby })
              }
            />
          }
        />
        <SettingRow
          title={t("room.settings.standbyAfter")}
          description={t("room.settings.standbyAfterDesc")}
          control={
            <Select<string>
              value={String(settings?.standbyMinutes ?? 10)}
              ariaLabel={t("room.settings.standbyAfter")}
              options={ROOM_STANDBY_MINUTES.map((n) => ({
                value: String(n),
                label: t("room.settings.minutes", { n }),
              }))}
              onChange={(value) => {
                const n = Number(value) as RoomStandbyMinutes;
                if (
                  ready &&
                  settings !== null &&
                  ROOM_STANDBY_MINUTES.includes(n)
                )
                  save({ ...settings, standbyMinutes: n });
              }}
            />
          }
        />
        <div className="settings-row">
          <div className="settings-row-text">
            {(offer.available
              ? roomDecisionLines(t, settings, offer.decision)
              : [t("room.settings.drawsNone")]
            ).map((line) => (
              <p key={line} className="settings-row-desc">
                {line}
              </p>
            ))}
          </div>
        </div>
      </div>
      {failed ? (
        <p className="settings-note">{t("common.couldntSave")}</p>
      ) : (
        offer.loadFailed && (
          <p className="settings-note">{t("settings.loadFailed")}</p>
        )
      )}
    </>
  );
}
