import { openWorkbook, type SheetRef } from "@herta/app-server/spreadsheet";
import { useLayoutEffect, useMemo, useState } from "react";
import { useT } from "../../../i18n/LocaleProvider.js";
import { GridView } from "./GridView.js";
import { SheetReading, type SheetState } from "./xlsx.js";

/** One turn at the window's thread, half a frame. */
const TURN_MS = 8;
/** A long sheet is drawn again this often while it is read: a drawing costs a
 *  screenful of cells, so not at every turn. */
const REDRAW_MS = 500;

/**
 * A workbook in the panel (ADR 0054 §4): the grid, and the sheet tabs along
 * the bottom the way the spreadsheet itself shows them. Only the sheet on
 * screen is read, a few milliseconds at a time, so neither a large workbook
 * nor a long sheet holds the window (amendment 2026-12-29).
 *
 * Opening throws for a package that is not a workbook, which the error
 * boundary above turns into the honest notice; a sheet that cannot be read
 * says so under its own tab.
 */
export function SheetView({
  bytes,
}: {
  readonly bytes: Uint8Array;
}): JSX.Element {
  const t = useT();
  const { book, readings } = useMemo(() => {
    const opened = openWorkbook(bytes);
    if (opened === null) throw new Error("not a workbook");
    return { book: opened, readings: new Map<SheetRef, SheetReading>() };
  }, [bytes]);
  const [active, setActive] = useState(0);
  const sheet = book.sheets[active] ?? book.sheets[0];
  let reading: SheetReading | null = null;
  if (sheet !== undefined) {
    reading = readings.get(sheet) ?? new SheetReading(book, sheet);
    readings.set(sheet, reading);
  }
  const state = useReading(reading);
  const tabs =
    book.sheets.length > 1 ? (
      <div className="file-viewer__sheet-tabs" role="tablist">
        {book.sheets.map((s, i) => (
          // Sheet names are unique within a workbook (the format forbids
          // duplicates), so the name is the identity.
          <button
            key={s.name}
            type="button"
            role="tab"
            aria-selected={i === active}
            className={`file-viewer__sheet-tab${i === active ? " is-active" : ""}`}
            onClick={() => setActive(i)}
          >
            {s.name}
          </button>
        ))}
      </div>
    ) : undefined;
  if (sheet !== undefined && state !== null && "grid" in state) {
    if (state.grid.rowCount > 0)
      return <GridView key={sheet.part} data={state.grid} footer={tabs} />;
  }
  const notice =
    sheet === undefined || state?.kind === "read"
      ? "viewer.emptySheet"
      : state?.kind === "too_large"
        ? "viewer.tooLarge"
        : state?.kind === "failed"
          ? "viewer.renderFailed"
          : "viewer.rendering";
  return (
    <div className="file-viewer__body">
      <div className="file-viewer__scroll">
        <p className="file-viewer__notice">{t(notice)}</p>
      </div>
      {tabs}
    </div>
  );
}

/** What has been read of the sheet on screen, reading on while it is there.
 *  Null before its first turn, which comes before anything is painted: a
 *  small sheet never shows that it was waited for. */
function useReading(reading: SheetReading | null): SheetState | null {
  const [seen, setSeen] = useState<{
    readonly of: SheetReading;
    readonly state: SheetState;
  } | null>(null);
  useLayoutEffect(() => {
    if (reading === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drawnAt = Number.NEGATIVE_INFINITY;
    const turn = (): void => {
      const state = reading.read(TURN_MS);
      const now = performance.now();
      if (state.kind !== "reading") {
        setSeen({ of: reading, state });
        return;
      }
      if (state.grid.rowCount > 0 && now - drawnAt >= REDRAW_MS) {
        drawnAt = now;
        setSeen({ of: reading, state });
      }
      timer = setTimeout(turn, 0);
    };
    turn();
    return () => clearTimeout(timer);
  }, [reading]);
  return seen !== null && seen.of === reading ? seen.state : null;
}
