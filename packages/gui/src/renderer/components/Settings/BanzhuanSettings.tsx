import { useEffect, useRef, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useDemoDeviceCycle } from "../../hooks/useDemoDeviceCycle.js";
import type { BanzhuanDeviceState } from "../../hooks/useDeviceState.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useLocale, useT } from "../../i18n/LocaleProvider.js";
import type { BackendThinking } from "../../ipc/bridge-types.js";
import { BanzhuanDemoCard } from "../UtilityRail/BanzhuanDemoCard.js";
import { Button, Toggle } from "../ui/index.js";
import { Select } from "./Select.js";
import { SettingRow } from "./SettingRow.js";
import { useRememberedSetting } from "./settings-snapshot.js";

type DemoState =
  | "idle"
  | "delegated"
  | "waitingApproval"
  | "succeeded"
  | "failed";

interface StateMeta {
  readonly stateKey: MessageKey;
  readonly legendKey: MessageKey;
  /** The state's colour (a `--device-*` token): the legend's swatch, and
   *  what the ring in the drawing takes while the demo shows this state.
   *  Decorative. */
  readonly dot: string;
}

const STATE_META: Record<DemoState, StateMeta> = {
  idle: {
    stateKey: "device.state.idle",
    legendKey: "banzhuan.legend.idle",
    dot: "var(--device-idle)",
  },
  delegated: {
    stateKey: "device.state.working",
    legendKey: "banzhuan.legend.delegated",
    dot: "var(--device-working)",
  },
  waitingApproval: {
    stateKey: "device.state.awaitingApproval",
    legendKey: "banzhuan.legend.waitingApproval",
    dot: "var(--device-waiting)",
  },
  succeeded: {
    stateKey: "device.state.done",
    legendKey: "banzhuan.legend.succeeded",
    dot: "var(--device-done)",
  },
  failed: {
    stateKey: "device.state.error",
    legendKey: "banzhuan.legend.failed",
    dot: "var(--device-error)",
  },
};

const LEGEND_ORDER: readonly DemoState[] = [
  "idle",
  "delegated",
  "waitingApproval",
  "succeeded",
  "failed",
];

/** Look up a state's display meta, falling back to idle (the cycle only emits
 *  the five demo states, but `state` is the wider device-state union). */
function metaFor(state: BanzhuanDeviceState): StateMeta {
  return STATE_META[state as DemoState] ?? STATE_META.idle;
}

/**
 * The 差分协处理器 settings section: a short explainer of the silent coding
 * backend, the backend thinking-effort Select (low/high/max,
 * restart-to-apply), then a read-only device card that auto-cycles through
 * its lifecycle (pause on hover) with a synced caption, plus a static
 * 5-state legend. The visual is the pane's own line drawing of the device
 * (`BanzhuanDemoCard`, ADR 0057 §2.4 as amended 2026-11-13); its ring takes
 * the colour of the legend's swatch. Per-workspace permission choices
 * (automatic review) do NOT live in this pane: they're managed in the device
 * card's ⋯ menu next to the workspace they bind to (owner 2026-08-04, for
 * the command rules that were removed on 2026-10-10).
 *
 * Layout rules (owner feedback 2026-08-03, "re-design — it changed the
 * panel height"): the pane must stay inside `.settings-content`'s stable
 * min-height floor so switching sections never resizes the card, and the
 * effort Select sits ABOVE the demo card — its popover menu is an in-flow
 * absolute box (no portal), so near the pane's bottom edge it clipped
 * against the card; up here it opens downward into the demo's space.
 * There is deliberately NO dynamic restart note: the row description
 * already says "下次启动生效", and an appearing note re-flowed the pane.
 *
 * NOTE on "low": per the DeepSeek doc (2026-09-10) both `deepseek-flash`
 * and `deepseek-v4-pro` honour the low tier (the 2026-07-31 doc had Pro
 * mapping a sent "low" to "high" server-side; owner decision 2026-08-03 was
 * to persist and send the choice as-is regardless). The UI deliberately
 * says nothing about server-side handling of the tiers.
 */
/** The page partition's data, cleared (ADR 0083 §8). It signs the
 *  Trailblazer and 板砖 out of every page, so a first press arms it and a
 *  second one, within a few seconds, clears. */
const LABEL = {
  idle: "banzhuan.browserData.clear",
  armed: "banzhuan.browserData.confirm",
  done: "banzhuan.browserData.done",
  failed: "banzhuan.browserData.failed",
} as const satisfies Record<string, MessageKey>;

function ClearBrowserData(props: {
  readonly clear: () => Promise<boolean>;
}): JSX.Element {
  const t = useT();
  const [state, setState] = useState<
    "idle" | "armed" | "busy" | "done" | "failed"
  >("idle");
  const button = useRef<HTMLButtonElement>(null);
  // While it clears, the confirm it was given stays on the button.
  const shown = state === "busy" ? "armed" : state;
  useEffect(() => {
    if (state !== "armed" && state !== "done" && state !== "failed") return;
    const timer = window.setTimeout(() => setState("idle"), 4000);
    return () => window.clearTimeout(timer);
  }, [state]);
  // Armed, a press anywhere else takes it back at once (owner 2026-10-24:
  // it waited out the timer).
  useEffect(() => {
    if (state !== "armed") return;
    const away = (e: PointerEvent): void => {
      if (!(e.target instanceof Node && button.current?.contains(e.target)))
        setState("idle");
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [state]);
  return (
    <Button
      ref={button}
      variant={state === "armed" ? "danger" : "secondary"}
      className="settings-btn"
      disabled={state === "busy"}
      onBlur={() => {
        if (state === "armed") setState("idle");
      }}
      onClick={() => {
        // Cleared is an answer, not a new start (owner 2026-10-24: a press
        // on 已清除 armed it again).
        if (state === "done") return;
        if (state !== "armed") {
          setState("armed");
          return;
        }
        setState("busy");
        void props.clear().then(
          (ok) => setState(ok ? "done" : "failed"),
          () => setState("failed"),
        );
      }}
    >
      {/* Every label in one cell, the others hidden: the button keeps the
          widest one's width, so the row's text beside it does not re-wrap
          as the label changes (owner 2026-10-24). */}
      <span className="settings-btn__stack">
        {(["idle", "armed", "done", "failed"] as const).map((k) => (
          <span
            key={k}
            className={k === shown ? undefined : "is-off"}
            aria-hidden={k === shown ? undefined : true}
          >
            {t(LABEL[k])}
          </span>
        ))}
      </span>
    </Button>
  );
}

export function BanzhuanSettings(): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  const { locale } = useLocale();
  const [paused, setPaused] = useState(false);
  const state = useDemoDeviceCycle(paused);
  const meta = metaFor(state);

  // Thinking-effort row. A host may not have the setting (fakes / the
  // website demo leave it out of `settingKeys`); the row hides with it,
  // mirroring LanguageSettings' handling of the interaction language.
  const thinkingSupported = bridge.settingKeys.includes("backend");
  // The last-known tier on the first frame (settings-snapshot.ts); "high" —
  // the real handler's default — only when nothing has been read yet.
  const [thinking, setThinking] = useRememberedSetting(
    bridge,
    "banzhuan.thinking",
    "high",
  );
  const [failed, setFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  // Once the user picks, the in-flight async load must not clobber the pick.
  const touchedRef = useRef(false);
  // Latest-wins guard: two overlapping failed writes must not snap back to a
  // stale value — only the newest write may revert.
  const writeSeqRef = useRef(0);

  // Whether 板砖 can run here at all (ADR 0086): it needs a bash, and where
  // there is none the pane says so, with what to install. The tool-set
  // choice that used to sit here is gone with the standard set. The
  // last-known value is on the first frame (settings-snapshot.ts).
  const [bashFound, setBashFound] = useRememberedSetting(
    bridge,
    "banzhuan.bashFound",
    undefined,
  );

  useEffect(() => {
    if (!bridge.settingKeys.includes("backend")) return;
    let alive = true;
    bridge.getSetting("backend").then(
      (c) => {
        if (!alive) return;
        if (!touchedRef.current) setThinking(c.thinking);
        setBashFound(c.bashFound);
      },
      () => {
        if (alive) setLoadFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [bridge, setThinking, setBashFound]);

  // There is no 3D device row (owner 2026-10-01, ADR 0057 §2.7 amended):
  // the rail card draws the lit device wherever the GPU allows and the flat
  // art everywhere else, with nothing to choose. The demo card below is a
  // line drawing (ADR 0057 §2.4 as amended 2026-11-13): no image and no GPU
  // context, so the one scene per app stays the rail's.

  // PDF picture transcription (2026-10-01). Live (main applies it to the next
  // attach), per user, default on; the first frame shows the last-known value
  // (settings-snapshot.ts). Optimistic + latest-wins like the rows above;
  // hides when the host has no such setting (fakes / the website demo).
  const pdfSupported = bridge.settingKeys.includes("pdfPictureTranscripts");
  const [pdfPictures, setPdfPictures] = useRememberedSetting(
    bridge,
    "banzhuan.pdfPictureTranscripts",
    true,
  );
  const [pdfFailed, setPdfFailed] = useState(false);
  const pdfTouchedRef = useRef(false);
  const pdfSeqRef = useRef(0);
  useEffect(() => {
    if (!bridge.settingKeys.includes("pdfPictureTranscripts")) return;
    let alive = true;
    bridge.getSetting("pdfPictureTranscripts").then(
      (v) => {
        if (alive && !pdfTouchedRef.current) setPdfPictures(v);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [bridge, setPdfPictures]);
  const onPdfPictures = (next: boolean): void => {
    const prev = pdfPictures;
    pdfSeqRef.current += 1;
    const seq = pdfSeqRef.current;
    pdfTouchedRef.current = true;
    setPdfPictures(next);
    setPdfFailed(false);
    void bridge.setSetting("pdfPictureTranscripts", next).catch(() => {
      if (seq !== pdfSeqRef.current) return;
      setPdfPictures(prev);
      setPdfFailed(true);
    });
  };

  const onThinking = (next: BackendThinking): void => {
    // Optimistic: show the pick now, persist async. On a failed write, snap
    // back so the row never claims a state that didn't reach disk.
    const prev = thinking;
    writeSeqRef.current += 1;
    const seq = writeSeqRef.current;
    touchedRef.current = true;
    setThinking(next);
    setFailed(false);
    void bridge.setSetting("backend", { thinking: next }).catch(() => {
      // Both inside the latest-wins guard (audit BL14). The snap-back was
      // guarded and the error note was not, so a stale write's failure
      // painted an error over a NEWER pick that had succeeded — the row read
      // "couldn't save" while showing a value that was on disk.
      if (seq !== writeSeqRef.current) return;
      setThinking(prev);
      setFailed(true);
    });
  };

  // Split the intro around the literal @板砖 token to preserve <code> styling.
  // This is Settings CHROME — the surrounding prose is `t()` (UI locale), so the
  // trigger label follows the UI locale too, not the active session's language:
  // an all-English panel must not show a lone CJK @板砖 (and this pane can be
  // open with no active session). @Brick / @板砖 are display-only; the wire token
  // is unchanged, and @brick is accepted case-insensitively in EN sessions.
  const introParts = t("banzhuan.intro").split("@板砖");
  const trigger = locale === "en" ? "@Brick" : "@板砖";

  return (
    <>
      <p className="settings-intro">
        {introParts[0]}
        <code>{trigger}</code>
        {introParts[1] ?? ""}
      </p>

      {/* The option rows scroll inside a fixed-height pane (owner
          2026-09-06): a third row had made this section taller than the
          card's floor and the card grew on every switch into it. */}
      <div className="settings-rows">
        {thinkingSupported && (
          <SettingRow
            title={t("banzhuan.thinking")}
            description={t("banzhuan.thinkingDesc")}
            control={
              <Select<BackendThinking>
                value={thinking}
                ariaLabel={t("banzhuan.thinking")}
                options={[
                  { value: "low", label: t("banzhuan.thinking.low") },
                  { value: "high", label: t("banzhuan.thinking.high") },
                  { value: "max", label: t("banzhuan.thinking.max") },
                ]}
                onChange={onThinking}
              />
            }
          />
        )}
        {thinkingSupported && bashFound === false && (
          <SettingRow
            title={t("banzhuan.noBash")}
            description={t("banzhuan.noBashDesc")}
            control={null}
          />
        )}
        {pdfSupported && (
          <SettingRow
            title={t("banzhuan.pdfPictures")}
            description={t("banzhuan.pdfPicturesDesc")}
            control={
              <Toggle
                checked={pdfPictures}
                ariaLabel={t("banzhuan.pdfPictures")}
                onChange={onPdfPictures}
              />
            }
          />
        )}
        {/* The page tab's own data (ADR 0083 §8). */}
        {bridge.pageClearData !== undefined && (
          <SettingRow
            title={t("banzhuan.browserData")}
            description={t("banzhuan.browserDataDesc")}
            control={<ClearBrowserData clear={bridge.pageClearData} />}
          />
        )}
      </div>
      {((thinkingSupported && failed) || pdfFailed) && (
        <p className="settings-note">{t("common.couldntSave")}</p>
      )}
      {thinkingSupported && !failed && !pdfFailed && loadFailed && (
        <p className="settings-note">{t("settings.loadFailed")}</p>
      )}

      <div className="settings-bz-demo">
        <BanzhuanDemoCard
          state={state}
          led={meta.dot}
          onHoverChange={setPaused}
        />
        <div className="settings-bz-caption">
          <span className="settings-bz-caption-name">{t(meta.stateKey)}</span>
          <span className="settings-bz-caption-meaning">
            {t(meta.legendKey)}
          </span>
        </div>
      </div>

      <div className="settings-bz-legend">
        {LEGEND_ORDER.map((key) => {
          const m = metaFor(key);
          return (
            <div className="settings-bz-legend-item" key={key}>
              <span
                className="settings-bz-dot"
                style={{ background: m.dot }}
                aria-hidden="true"
              />
              <span>{t(m.stateKey)}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}
