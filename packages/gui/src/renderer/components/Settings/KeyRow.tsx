import { type ReactNode, useState } from "react";
import { useT } from "../../i18n/LocaleProvider.js";
import type {
  DeepSeekKeyStatus,
  SetKeyResult,
} from "../../ipc/bridge-types.js";
import { Button, Field } from "../ui/index.js";

export interface KeyRowProps {
  readonly title: string;
  /** A round picture before the title: the provider's avatar on the keys
   *  pane (ADR 0088 item 21, amended 2026-12-03). Decorative. */
  readonly avatar?: string;
  /** Rendered after the title — the help "?" for the row that needs it. */
  readonly help?: ReactNode;
  readonly description: ReactNode;
  readonly placeholder: string;
  readonly ariaLabel: string;
  /** Masked status, null until the first read lands. */
  readonly status: DeepSeekKeyStatus | null;
  /** What the status reads when the provider has since refused the stored
   *  key (the voice: 密钥无效, or out of balance, ADR 0062 §5). Absent = it
   *  has not. */
  readonly refusal?: string;
  /** Saved while the provider could not check it, and nothing has proven
   *  it since: it reads 未核对. */
  readonly unchecked: boolean;
  /** The note a key the provider turned down leaves under the field. */
  readonly rejectedNote: string;
  readonly save: ((key: string) => Promise<SetKeyResult>) | undefined;
  readonly clear:
    | (() => Promise<{ readonly status: DeepSeekKeyStatus }>)
    | undefined;
  readonly onStatus: (status: DeepSeekKeyStatus) => void;
  readonly onUnverified: (unverified: boolean) => void;
}

/**
 * One optional key as one card row: the masked status, the form under the
 * description, the delete link, and the notes a save can leave. The voice
 * pane's two MiniMax keys (ADR 0062 §1.8) and the keys pane's Claude, GPT
 * and Gemini keys (ADR 0088 §20) are each one of these.
 */
export function KeyRow(p: KeyRowProps): JSX.Element {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rejected, setRejected] = useState(false);
  const busy = saving || deleting;
  const status = p.status;

  const onSave = (): void => {
    const key = draft.trim();
    if (p.save === undefined || key.length === 0 || saving) return;
    setSaving(true);
    setFailed(false);
    setRejected(false);
    p.onUnverified(false);
    void p
      .save(key)
      .then((r) => {
        if (!r.ok) {
          setRejected(true);
          return;
        }
        p.onStatus(r.status);
        setDraft("");
        p.onUnverified(r.unverified);
      })
      .catch(() => setFailed(true))
      .finally(() => setSaving(false));
  };

  const onDelete = (): void => {
    if (p.clear === undefined || deleting) return;
    setDeleting(true);
    setFailed(false);
    void p
      .clear()
      .then((r) => {
        p.onStatus(r.status);
        p.onUnverified(false);
      })
      .catch(() => setFailed(true))
      .finally(() => setDeleting(false));
  };

  // One card row like every other setting (owner 2026-09-08: a card with a
  // form hanging under it read as two things). The field lives INSIDE the
  // row, under the description; the masked status and the delete link sit
  // in the control column; a note a save leaves stays inside the row too,
  // so the card group never breaks. The row is a `.settings-row` itself so
  // it fuses with its neighbours.
  const state =
    status === null ? (
      <span className="settings-key-state is-muted">
        {t("deepseek.checking")}
      </span>
    ) : status.set && p.refusal !== undefined ? (
      <span className="settings-key-state is-rejected">
        {p.refusal} · …{status.hint}
      </span>
    ) : status.set && p.unchecked ? (
      <span className="settings-key-state is-muted">
        {t("voice.minimaxKeyUnchecked")} · …{status.hint}
      </span>
    ) : status.set ? (
      <span className="settings-key-state is-connected">
        <span className="settings-key-dot" aria-hidden="true" />
        {t("deepseek.connected")} · …{status.hint}
      </span>
    ) : (
      <span className="settings-key-state is-muted">{t("deepseek.noKey")}</span>
    );

  return (
    <div className="settings-row settings-row--key">
      <div className="settings-row-text">
        <p
          className={`settings-row-title${
            p.avatar !== undefined ? " has-avatar" : ""
          }`}
        >
          {p.avatar !== undefined && (
            <img
              className="settings-row-avatar"
              src={p.avatar}
              alt=""
              draggable={false}
            />
          )}
          {p.title}
          {p.help}
        </p>
        <p className="settings-row-desc">{p.description}</p>
        <div className="settings-key-inline">
          <Field
            type="password"
            size="sm"
            className="settings-key-input"
            placeholder={status?.set ? t("deepseek.replaceKey") : p.placeholder}
            aria-label={p.ariaLabel}
            autoComplete="off"
            spellCheck={false}
            value={draft}
            disabled={busy}
            onChange={(e) => {
              setDraft(e.target.value);
              setRejected(false);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                onSave();
              }
            }}
          />
          <Button
            variant="primary"
            size="sm"
            className="settings-key-save"
            disabled={draft.trim().length === 0 || busy}
            onClick={onSave}
          >
            {saving ? t("deepseek.verifying") : t("deepseek.save")}
          </Button>
        </div>
        {rejected && (
          <p className="settings-note is-error is-inline">{p.rejectedNote}</p>
        )}
        {failed && (
          <p className="settings-note is-inline">{t("common.couldntSave")}</p>
        )}
        {status?.set && !status.encrypted && (
          <p className="settings-note is-inline">{t("deepseek.unencrypted")}</p>
        )}
      </div>
      <div className="settings-row-control settings-key-control">
        {state}
        {status?.set && (
          <Button
            variant="danger"
            size="sm"
            className="settings-key-delete is-inline"
            disabled={busy}
            onClick={onDelete}
          >
            {deleting ? t("deepseek.deleting") : t("voice.keyDelete")}
          </Button>
        )}
      </div>
    </div>
  );
}
