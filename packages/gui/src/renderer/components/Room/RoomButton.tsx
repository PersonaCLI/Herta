import { useApprovalPending } from "../../hooks/useApprovalPending.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { runShortcut } from "../../lib/shortcut-registry.js";
import { Tooltip } from "../Tooltip/Tooltip.js";
import { RoomIcon } from "../TopBar/icons.js";
import { cx } from "../ui/cx.js";
import { IconButton } from "../ui/index.js";
import { ROOM_WAITING } from "./room-machine.js";
import { roomOffered, useRoomOffer } from "./room-offer.js";
import { useRoomPhase } from "./room-store.js";

/** The room is offered here: the top bar keeps its spacer for the button. */
export function useRoomButtonShown(): boolean {
  return roomOffered(useRoomOffer());
}

/**
 * The room's button (ADR 0090 §6), last in the top bar's right group. From
 * the click until the move starts it shows that the room is opening (the
 * owner's answer, amendment 2026-12-18, 4): the icon pulses softly, or,
 * with reduced motion, the button stays pressed. Disabled while an approval
 * waits: the room never opens over one.
 */
export function RoomButton(): JSX.Element | null {
  const t = useT();
  const offer = useRoomOffer();
  const phase = useRoomPhase();
  const gatePending = useApprovalPending();
  const reduced = useReducedMotion();
  if (!roomOffered(offer)) return null;
  const opening = ROOM_WAITING.has(phase);
  return (
    <Tooltip
      label={
        gatePending
          ? t("topbar.resolveApprovalFirst")
          : t("shortcut.toggleRoom")
      }
      {...(opening ? { sub: t("room.opening") } : {})}
      keys="toggleRoom"
      align="end"
    >
      <IconButton
        className={cx(
          "sidebar-header-icon room-button",
          opening && "is-opening",
          opening && reduced && "is-active",
        )}
        on={opening && reduced}
        label={t("shortcut.toggleRoom")}
        aria-busy={opening}
        disabled={gatePending}
        onClick={() => runShortcut("toggleRoom")}
      >
        <RoomIcon />
      </IconButton>
    </Tooltip>
  );
}
