import { fireEvent, render, screen } from "@testing-library/react";
import { strToU8, zipSync } from "fflate";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../../i18n/LocaleProvider.js";
import { SheetView } from "./SheetView.js";
import { SheetReading } from "./xlsx.js";

/** The sheet on screen, read a turn at a time while it is there (ADR 0054
 *  amendment 2026-12-29). */

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const row = (r: number, text: string): string =>
  `<row r="${r}"><c r="A${r}" t="str"><v>${text}</v></c></row>`;

function workbook(
  sheets: Readonly<Record<string, string | Uint8Array>>,
): Uint8Array {
  const names = Object.keys(sheets);
  return zipSync({
    "xl/workbook.xml": strToU8(
      `<workbook xmlns:r="${R}"><sheets>${names
        .map(
          (n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="r${i + 1}"/>`,
        )
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships>${names
        .map(
          (_, i) =>
            `<Relationship Id="r${i + 1}" Type="${R}/worksheet" Target="s${i + 1}.xml"/>`,
        )
        .join("")}</Relationships>`,
    ),
    ...Object.fromEntries(
      Object.values(sheets).map((rows, i) => [
        `xl/s${i + 1}.xml`,
        typeof rows === "string"
          ? strToU8(`<worksheet><sheetData>${rows}</sheetData></worksheet>`)
          : rows,
      ]),
    ),
  });
}

/** Text that packs into many pieces, so a turn does not reach its end. */
const long = (rows: number): string =>
  Array.from({ length: rows }, (_, r) =>
    row(r + 1, `row ${(r * 2_654_435_761) % 4_294_967_291}`),
  ).join("");

const view = (bytes: Uint8Array): JSX.Element => (
  <LocaleProvider locale="en" onLocaleChange={() => {}}>
    <SheetView bytes={bytes} />
  </LocaleProvider>
);

const tab = (name: string): HTMLElement => screen.getByRole("tab", { name });

describe("SheetView", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("draws the first sheet at once, and reads another only when its tab is opened", () => {
    const read = vi.spyOn(SheetReading.prototype, "read");
    render(view(workbook({ One: row(1, "first"), Two: row(1, "second") })));
    expect(screen.getByText("first")).toBeInTheDocument();
    expect(screen.queryByText("Rendering…")).toBeNull();
    expect(new Set(read.mock.contexts).size).toBe(1);
    fireEvent.click(tab("Two"));
    expect(screen.getByText("second")).toBeInTheDocument();
    expect(tab("Two")).toHaveAttribute("aria-selected", "true");
    expect(new Set(read.mock.contexts).size).toBe(2);
    // Back again: the same reading, which has nothing left to do.
    fireEvent.click(tab("One"));
    expect(screen.getByText("first")).toBeInTheDocument();
    expect(new Set(read.mock.contexts).size).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  /** One batch a turn, however fast the machine is. */
  const slowly = () => {
    const read = SheetReading.prototype.read;
    return vi
      .spyOn(SheetReading.prototype, "read")
      .mockImplementation(function (this: SheetReading) {
        return read.call(this, 0);
      });
  };
  const nextTurn = (): void => {
    act(() => {
      vi.advanceTimersToNextTimer();
    });
  };
  const allTurns = (): void => {
    act(() => {
      vi.runAllTimers();
    });
  };

  it("a long sheet shows its first rows, goes on between the window's own turns, and says where it stopped", () => {
    slowly();
    render(view(workbook({ One: long(10_100) })));
    expect(screen.getByText("Rendering…")).toBeInTheDocument();
    for (let i = 0; i < 5 && screen.queryByText("row 0") === null; i += 1)
      nextTurn();
    expect(screen.getByText("row 0")).toBeInTheDocument();
    expect(screen.queryByText(/^Showing the first/)).toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    allTurns();
    expect(
      screen.getByText("Showing the first 10000 rows"),
    ).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a tab that is left stops its reading and goes on from there; a closed panel stops it", () => {
    const read = slowly();
    const ui = render(
      view(workbook({ One: long(10_100), Two: row(1, "second") })),
    );
    nextTurn();
    const one = read.mock.contexts[0];
    const turnsOfOne = (): number =>
      read.mock.contexts.filter((c) => c === one).length;
    const left = turnsOfOne();
    fireEvent.click(tab("Two"));
    allTurns();
    expect(screen.getByText("second")).toBeInTheDocument();
    expect(turnsOfOne()).toBe(left);
    fireEvent.click(tab("One"));
    allTurns();
    expect(
      screen.getByText("Showing the first 10000 rows"),
    ).toBeInTheDocument();
    expect(new Set(read.mock.contexts).size).toBe(2);
    ui.unmount();

    const closed = render(view(workbook({ One: long(10_100) })));
    expect(vi.getTimerCount()).toBe(1);
    closed.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a sheet that cannot be read says so under its tab, and the others still open", () => {
    const bytes = workbook({ Bad: long(200), Good: row(1, "fine") });
    // The first sheet's packed bytes, broken where they stand.
    const name = strToU8("xl/s1.xml");
    const at = bytes.findIndex((_, i) =>
      name.every((b, k) => bytes[i + k] === b),
    );
    bytes.fill(0xff, at + name.length, at + name.length + 40);
    render(view(bytes));
    expect(screen.getByText(/^Could not render this file/)).toBeVisible();
    fireEvent.click(tab("Good"));
    expect(screen.getByText("fine")).toBeInTheDocument();
  });

  it("an empty sheet, and a workbook of none, say so", () => {
    const ui = render(view(workbook({ One: "", Two: row(1, "x") })));
    expect(screen.getByText("Empty sheet")).toBeInTheDocument();
    expect(tab("Two")).toBeInTheDocument();
    ui.unmount();
    render(view(workbook({})));
    expect(screen.getByText("Empty sheet")).toBeInTheDocument();
  });
});
