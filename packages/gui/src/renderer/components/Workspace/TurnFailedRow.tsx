import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { PROVIDER_NAME } from "../../i18n/provider-name.js";
import type { ProviderId } from "../../ipc/bridge-types.js";

/**
 * A failed turn's message, by what went wrong: the `providerCode` of
 * app-server's `failed` event. Each names the fix, which is the point of
 * having them: once every failure read as a lost connection, a spent balance
 * included (user 2026-07-12), and then every one named DeepSeek, so a refused
 * Claude key sent the user to replace the wrong one (2026-12-16). A 400 or
 * 422 stays generic, unless it says the model does not exist: the request was
 * malformed, which is our bug.
 */
const MESSAGE: Readonly<Record<string, MessageKey>> = {
  "no-key": "workspace.turnFailedNoKey",
  "key-rejected": "workspace.turnFailedKeyRejected",
  "key-unusable": "workspace.turnFailedKeyUnusable",
  "no-balance": "workspace.turnFailedNoBalance",
  "limit-reached": "workspace.turnFailedLimitReached",
  "rate-limited": "workspace.turnFailedRateLimited",
  "no-access": "workspace.turnFailedNoAccess",
  "model-unavailable": "workspace.turnFailedModelUnavailable",
  busy: "workspace.turnFailedBusy",
  "server-error": "workspace.turnFailedServerError",
  // The same request over the same untrusted proxy fails identically every
  // time; a machine setting has to change (audit S3).
  "network-tls": "workspace.turnFailedTls",
};

/** The ones that are about the request, whoever's API it went to, or about
 *  this computer. */
const UNNAMED: Readonly<Record<string, MessageKey>> = {
  // The disk is full, or the folder refuses the write: the same message meets
  // the same disk, so this never asks for it again.
  "record-unsaved": "workspace.turnFailedUnsaved",
  // Never sent: the message with its conversation is more than the model's
  // window holds, and resending the same one changes nothing (review
  // 2026-11-10, second pass).
  "prompt-too-large": "workspace.turnFailedTooLarge",
  // The provider declined it (ADR 0088 §18). Refusals in a row are what gets
  // an account suspended, so this never asks for the same message again.
  // Once the conversation has gone to DeepSeek, sending again is right.
  refusal: "workspace.turnFailedRefused",
  "stood-down": "workspace.turnFailedStoodDown",
};

/** Exported for unit tests. */
export function turnFailedMessageKey(
  providerCode: string | null,
  provider: ProviderId | null,
): MessageKey {
  const code = providerCode ?? "";
  return (
    UNNAMED[code] ??
    // Every provider call says whose it was; a message with a hole in it is
    // still worse than the generic one.
    (provider !== null ? MESSAGE[code] : undefined) ??
    "workspace.turnFailed"
  );
}

export interface TurnFailedRowProps {
  /** What went wrong; null for a failure nobody could name. */
  readonly providerCode?: string | null;
  /** Whose API the turn failed on. */
  readonly provider?: ProviderId | null;
}

// Inline notice for a turn that FAILED for a non-interrupt reason (provider /
// network error) without committing a reply (slice 4). Before this, the
// half-typed sentence simply vanished, leaving the user wondering what
// happened. Same status-row shell as RecapCompactRow, but static (no
// shimmer — nothing is in progress) and muted. Cleared by the store when
// the next turn starts.
export function TurnFailedRow(props: TurnFailedRowProps): JSX.Element {
  const t = useT();
  const provider = props.provider ?? null;
  return (
    <div
      className="status-row is-shown is-failed"
      data-testid="turn-failed-row"
    >
      <div className="status-core">
        <span className="transfer-text">
          {t(
            turnFailedMessageKey(props.providerCode ?? null, provider),
            provider !== null ? { provider: t(PROVIDER_NAME[provider]) } : {},
          )}
        </span>
      </div>
    </div>
  );
}
