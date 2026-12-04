import {
  SHORTCUTS,
  type ShortcutDef,
  type ShortcutGroup,
} from "../../../shared/shortcuts.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { OVERLAY_Z } from "../../lib/overlay-stack.js";
import { KeyCaps } from "../common/KeyCaps.js";
import { Dialog } from "../ui/index.js";

/** The columns, as the owner adopted them (ADR 0082 §7). */
const COLUMNS: readonly (readonly ShortcutGroup[])[] = [
  ["sessions", "window"],
  ["composer", "approval"],
];

function Group(props: { readonly group: ShortcutGroup }): JSX.Element {
  const t = useT();
  const rows: readonly ShortcutDef[] = SHORTCUTS.filter(
    (s) => s.group === props.group,
  );
  return (
    <section className="shortcuts-group">
      <h3 className="shortcuts-group__label">
        {t(`shortcut.group.${props.group}` as MessageKey)}
      </h3>
      {rows.map((s) => (
        <div key={s.id} className="shortcuts-row">
          <span>{t(`shortcut.${s.id}` as MessageKey)}</span>
          <KeyCaps keys={s.keys} />
        </div>
      ))}
    </section>
  );
}

/**
 * The keyboard cheat sheet (ADR 0082 §7): every key the app answers, from
 * the one table. A modal card over Settings and the lightbox; Escape, Ctrl+/
 * (the dispatcher's toggle) or a click outside closes it. The shell
 * (`Dialog`) keeps the focus on the card — nothing in it takes the focus —
 * and gives it back where it was, and plays the exit.
 */
export function ShortcutsSheet(props: {
  readonly open: boolean;
  readonly onClose: () => void;
}): JSX.Element | null {
  const t = useT();
  return (
    <Dialog
      id="shortcuts"
      z={OVERLAY_Z.shortcuts}
      open={props.open}
      onDismiss={props.onClose}
      labelledBy="shortcuts-title"
      className="shortcuts-card"
      scrimClassName="shortcuts-backdrop"
      testId="shortcuts-sheet"
    >
      <div className="shortcuts-card__head">
        <h2 id="shortcuts-title" className="shortcuts-card__title">
          {t("shortcut.title")}
        </h2>
        <span className="shortcuts-card__hint">
          {t("shortcut.hint")}
          <KeyCaps id="showShortcuts" />
        </span>
      </div>
      <div className="shortcuts-card__cols">
        {COLUMNS.map((groups) => (
          <div key={groups.join("-")}>
            {groups.map((g) => (
              <Group key={g} group={g} />
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  );
}
