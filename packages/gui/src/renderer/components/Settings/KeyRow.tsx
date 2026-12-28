import { type ReactNode, useState } from "react";
import { useT } from "../../i18n/LocaleProvider.js";
import type {
  DeepSeekKeyStatus,
  KeyRefusal,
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
  /** The field, Save and delete held still from outside: DeepSeek's while a
   *  turn is in flight (changing the key mid-turn would 401 it). */
  readonly locked?: boolean;
  /** The status could not be read: said in place of 检查中…. */
  readonly statusFailed?: boolean;
  /** Notes of the caller's own, after the row's: DeepSeek's 请先结束当前回合
   *  and its unverified save. */
  readonly notes?: ReactNode;
}

/**
 * One key as one card row: its name and the masked status with the delete
 * on one line, the description, the field and Save across the row, and the
 * notes a save can leave. The keys pane's four keys — DeepSeek's among them
 * since ADR 0089 slice 6 (owner 2026-12-04: one width and one size for all
 * four) — and the voice pane's two MiniMax keys (ADR 0062 §1.8) are each
 * one of these.
 */
export function KeyRow(p: KeyRowProps): JSX.Element {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState<KeyRefusal | null>(null);
  const busy = saving || deleting || p.locked === true;
  const status = p.status;

  const onSave = (): void => {
    const key = draft.trim();
    if (p.save === undefined || key.length === 0 || busy) return;
    setSaving(true);
    setFailed(false);
    setRefused(null);
    p.onUnverified(false);
    void p
      .save(key)
      .then((r) => {
        if (!r.ok) {
          setRefused(r.reason);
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
    if (p.clear === undefined || busy) return;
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
  // form hanging under it read as two things). The status and the delete
  // stand at the end of the name's line, so the field and Save run the
  // row's width whatever the status says — one width in every row and
  // every state (owner 2026-12-04). A note a save leaves stays inside the
  // row, so the card group never breaks. The row is a `.settings-row`
  // itself so it fuses with its neighbours.
  const state =
    status === null ? (
      <span className="settings-key-state is-muted">
        {p.statusFailed === true
          ? t("deepseek.statusFailed")
          : t("deepseek.checking")}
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
        <div className="settings-key-head">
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
          <div className="settings-key-control">
            {state}
            {status?.set && (
              <Button
                variant="danger"
                size="sm"
                className="settings-key-delete"
                disabled={busy}
                onClick={onDelete}
              >
                {deleting ? t("deepseek.deleting") : t("voice.keyDelete")}
              </Button>
            )}
          </div>
        </div>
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
              setRefused(null);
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
        {refused !== null && (
          <p className="settings-note is-error is-inline">
            {refused === "malformed" ? t("keys.malformed") : p.rejectedNote}
          </p>
        )}
        {failed && (
          <p className="settings-note is-inline">{t("common.couldntSave")}</p>
        )}
        {status?.set && !status.encrypted && (
          <p className="settings-note is-inline">{t("deepseek.unencrypted")}</p>
        )}
        {p.notes}
      </div>
    </div>
  );
}
