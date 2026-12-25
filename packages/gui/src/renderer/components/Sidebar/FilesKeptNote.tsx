import { useSyncExternalStore } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { binKey } from "../../lib/recycle-bin.js";
import { Button } from "../ui/index.js";

/**
 * A session was deleted and its files could not go to the recycle bin (ADR
 * 0091): a document in the folder is open, or the bin is switched off. They
 * stay where they are, nothing is deleted for good, and with the card gone
 * this is the only thing that still leads to them. It stands at the foot of
 * the list until dismissed; with several, one at a time.
 */
export function FilesKeptNote(): JSX.Element | null {
  const t = useT();
  const { bridge, sessionListStore } = useHertaBridge();
  const kept = useSyncExternalStore(
    sessionListStore.subscribe,
    sessionListStore.getFilesKeptSnapshot,
  );
  const id = kept[0];
  if (id === undefined) return null;
  return (
    <div className="sidebar-note" role="alert" data-testid="files-kept">
      <p className="sidebar-note__text">
        {t("session.filesKept", { bin: t(binKey(bridge.platform)) })}
      </p>
      <span className="sidebar-note__actions">
        {bridge.openSessionFolder !== undefined && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void bridge.openSessionFolder?.(id)}
          >
            {t("session.openFolder")}
          </Button>
        )}
        <Button
          size="sm"
          variant="quiet"
          onClick={() => sessionListStore.dismissFilesKept(id)}
        >
          {t("session.filesKeptDismiss")}
        </Button>
      </span>
    </div>
  );
}
