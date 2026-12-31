import { NETDISK_URL } from "../../../shared/links.js";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useT } from "../../i18n/LocaleProvider.js";

/** The owner's netdisk, at the end of a sentence that says GitHub could not
 *  be reached: the installer and the voice model's file lie there too.
 *  Nothing where the host opens no page outside. */
export function NetdiskLink(): JSX.Element | null {
  const t = useT();
  const { bridge } = useHertaBridge();
  if (bridge.openExternal === undefined) return null;
  return (
    <>
      {" "}
      <button
        type="button"
        className="settings-note-action"
        onClick={() => void bridge.openExternal?.(NETDISK_URL)}
      >
        {t("update.netdisk")}
      </button>
    </>
  );
}
