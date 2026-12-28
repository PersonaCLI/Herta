import { useEffect, useRef, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useSessionSelector } from "../../hooks/useSessionSelector.js";
import { useT } from "../../i18n/LocaleProvider.js";
import type { KeyRefusal } from "../../ipc/bridge-types.js";
import { OVERLAY_Z } from "../../lib/overlay-stack.js";
import { submitMessage } from "../../lib/submit-message.js";
import { Button, Dialog, Field } from "../ui/index.js";

/**
 * No-key onboarding card. Appears the first time the user sends a message with
 * no DeepSeek key set (the backend returned `needsKey`, which opened it via the
 * store). Collecting a key applies it live and re-sends the held message — no
 * restart. Cancelling restores the message to the composer so it's never lost.
 *
 * Escape, 以后再说 and a press outside cancel — but a press outside leaves
 * the card alone once a key is typed in it, so a stray click beside the card
 * does not throw a half-pasted key away (the owner's choice, 2026-12-05,
 * ADR 0089 slice 6). The shell (`Dialog`) owns
 * the rest: the focus in the key field on open and back after, Tab kept in
 * the card, the exit, and only the dialog on top answering.
 */
export function KeyPrompt(): JSX.Element | null {
  const t = useT();
  const { bridge, sessionStore } = useHertaBridge();
  const needsKeyText = useSessionSelector((s) => s.needsKeyText);
  // Pictures held with the message (ADR 0048 §4): the key check refused
  // before their staged copies were consumed, so the re-send carries them
  // and a cancel returns them to the composer strip.
  const needsKeyImages = useSessionSelector((s) => s.needsKeyImages);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState<KeyRefusal | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const open = needsKeyText !== null;

  // Each opening starts clean, set while rendering so its FIRST frame is
  // clean and the key field it focuses is not still disabled. Not on the
  // close: the card leaves with what it showed, rather than blanking as it
  // fades.
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setDraft("");
      setSaving(false);
      setFailed(false);
      setRefused(null);
    }
  }

  // One number per opening of the card: a verification answers into the
  // opening that asked, never a later one. The answer used to set
  // rejected/failed unconditionally — after "Not now" the next prompt opened
  // with a stale error over an empty field (UX review 2026-09-22, item 16).
  const openingSeq = useRef(0);

  // Both edges: a close makes the answer out stale, and so does a reopen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `open` is the trigger, not an input
  useEffect(() => {
    openingSeq.current += 1;
  }, [open]);

  function cancel(): void {
    // Read BOTH before clearKeyPrompt: the emit guard drops the images the
    // moment their carrier (needsKeyText) clears.
    const text = needsKeyText;
    const staged = needsKeyImages ?? undefined;
    sessionStore.clearKeyPrompt();
    if (text !== null) sessionStore.requestComposerDraft(text, null, staged);
  }

  function save(): void {
    const key = draft.trim();
    if (key.length === 0 || saving) return;
    const text = needsKeyText;
    const staged = needsKeyImages ?? undefined;
    const opening = openingSeq.current;
    setSaving(true);
    setFailed(false);
    setRefused(null);
    void bridge
      .setDeepSeekKey(key)
      .then((r) => {
        // The card closed (or closed and reopened) while the call was out:
        // the key was still saved, but nothing here is this answer's to set.
        if (openingSeq.current !== opening) return;
        setSaving(false);
        if (!r.ok) {
          // The key was turned down — keep the card open so the user can fix
          // it; the held message stays put for the next attempt.
          setRefused(r.reason);
          return;
        }
        // If the user cancelled (or a different prompt opened) DURING the
        // validation call, don't re-send: the key was still saved, but the
        // message is no longer ours to send. Compare against the live store, not
        // the render-time closure.
        if (sessionStore.getSnapshot().needsKeyText !== text) return;
        sessionStore.clearKeyPrompt();
        // Re-send the held message — the live key now lets the turn run.
        // The pictures ride it again: their staged ids are still valid.
        if (text !== null) submitMessage(bridge, sessionStore, text, staged);
      })
      .catch(() => {
        if (openingSeq.current !== opening) return;
        setFailed(true);
        setSaving(false);
      });
  }

  return (
    <Dialog
      id="key-prompt"
      z={OVERLAY_Z.keyPrompt}
      open={open}
      onDismiss={cancel}
      label={t("keyprompt.title")}
      className="keyprompt-card"
      scrimClassName="settings-backdrop"
      initialFocus={inputRef}
      dismissOnOutside={() => draft.trim().length === 0}
    >
      <h2 className="keyprompt-title">{t("keyprompt.title")}</h2>
      <p className="keyprompt-body">{t("keyprompt.body")}</p>
      {/* The card asks for a key without ever saying where one comes from
          (audit BL19). Plain text, not a link: the renderer opens no
          external URLs by design, and a dead-looking anchor is worse than
          a domain the user can type. */}
      <p className="keyprompt-where">{t("keyprompt.where")}</p>
      <Field
        ref={inputRef}
        type="password"
        className="settings-key-input"
        placeholder="sk-…"
        aria-label={t("deepseek.keyAria")}
        autoComplete="off"
        spellCheck={false}
        value={draft}
        disabled={saving}
        onChange={(e) => {
          setDraft(e.target.value);
          setRefused(null);
        }}
        onKeyDown={(e) => {
          // An IME's Enter confirms its candidate; it does not save
          // (ADR 0082 §11).
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
      />
      {refused !== null && (
        <p className="settings-note is-error">
          {t(refused === "malformed" ? "keys.malformed" : "deepseek.rejected")}
        </p>
      )}
      {failed && <p className="settings-note">{t("keyprompt.saveFail")}</p>}
      <div className="keyprompt-actions">
        <Button className="keyprompt-cancel" onClick={cancel}>
          {t("keyprompt.notNow")}
        </Button>
        <Button
          variant="primary"
          className="settings-key-save"
          disabled={draft.trim().length === 0 || saving}
          onClick={save}
        >
          {saving ? t("deepseek.verifying") : t("keyprompt.saveSend")}
        </Button>
      </div>
    </Dialog>
  );
}
