import { describe, expect, it } from "vitest";
import {
  gridXml,
  makePackage,
  makeWorkbook,
} from "../testing/office-fixtures.js";
import { extractWorkbookText } from "./sheet-text.js";

type Book = Parameters<typeof makeWorkbook>[0];

function textOf(book: Book, lang: "zh" | "en" = "zh"): string {
  const r = extractWorkbookText(makeWorkbook(book), { lang });
  if (!r.ok) throw new Error(r.reason);
  return r.text;
}

describe("a workbook as text", () => {
  it("each sheet under a line that names it, a row a line, a tab between two cells", () => {
    const r = extractWorkbookText(
      makeWorkbook({
        sheets: [
          {
            name: "报价",
            xml: gridXml([
              ["型号", "单价", "数量"],
              ["A1", 120, 35],
            ]),
          },
          { name: "Draft", state: "hidden", xml: gridXml([["旧价", 99.5]]) },
        ],
      }),
      { lang: "zh" },
    );
    expect(r).toEqual({
      ok: true,
      text: [
        "── 工作表 1：报价 ──",
        "型号\t单价\t数量",
        "A1\t120\t35",
        "",
        "── 工作表 2：Draft（隐藏） ──",
        "旧价\t99.5",
      ].join("\n"),
      sheets: 2,
      outline: [
        { level: 1, title: "报价", line: 1 },
        { level: 1, title: "Draft", line: 5 },
      ],
    });
  });

  it("the harness's own lines are in the session's language", () => {
    expect(
      textOf(
        {
          sheets: [{ name: "A", state: "veryHidden", xml: gridXml([["x"]]) }],
        },
        "en",
      ),
    ).toBe("── sheet 1: A (hidden) ──\nx");
  });

  it("the list of sheets is one line a sheet, and stops where any outline does", () => {
    const sheets = Array.from({ length: 401 }, (_, i) => ({
      name: `第 ${i + 1}\n张`,
      xml: gridXml([[i]]),
    }));
    const r = extractWorkbookText(makeWorkbook({ sheets }), { lang: "zh" });
    const outline = r.ok ? (r.outline ?? []) : [];
    expect(outline).toHaveLength(400);
    expect(outline[0]?.title).toBe("第 1 张");
  });

  it("one sheet has no list of sheets", () => {
    const r = extractWorkbookText(
      makeWorkbook({ sheets: [{ name: "A", xml: gridXml([["x"]]) }] }),
      { lang: "zh" },
    );
    expect(r.ok && "outline" in r).toBe(false);
  });

  it("the k-th line under a sheet's name is its row k; a long run of blank rows is one line that says so", () => {
    const at = (r: number, text: string): string =>
      `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>${text}</t></is></c></row>`;
    const text = textOf({
      sheets: [
        {
          name: "A",
          xml: `<sheetData>${at(1, "一")}${at(4, "四")}${at(5, "五")}${at(500, "尾")}</sheetData>`,
        },
      ],
    });
    expect(text.split("\n")).toEqual([
      "── 工作表 1：A ──",
      "一",
      "",
      "",
      "四",
      "五",
      "（第 6–499 行为空）",
      "尾",
    ]);
  });

  it("empty cells keep the columns before the last one filled; a break or a tab in a cell stays inside it", () => {
    const xml =
      '<sheetData><row r="1"><c r="B1" t="inlineStr"><is><t>地址：\n一楼\t东</t></is></c><c r="D1"><v>7</v></c><c r="F1" s="1"/></row></sheetData>';
    expect(textOf({ sheets: [{ name: "A", xml }] }).split("\n")[1]).toBe(
      "\t地址： 一楼 东\t\t7",
    );
  });

  it("a formula its writer never worked out is written as the formula", () => {
    const xml =
      '<sheetData><row r="1"><c r="A1"><f>SUM(B1:B9)</f></c><c r="B1"><f>1+1</f><v>2</v></c></row></sheetData>';
    expect(textOf({ sheets: [{ name: "A", xml }] }).split("\n")[1]).toBe(
      "=SUM(B1:B9)\t2",
    );
  });

  it("a workbook with nothing in it is empty, and says how many sheets it has", () => {
    expect(
      extractWorkbookText(
        makeWorkbook({
          sheets: [
            { name: "A", xml: "<sheetData/>" },
            { name: "B", xml: gridXml([[""], [" "]]) },
          ],
        }),
        { lang: "zh" },
      ),
    ).toEqual({ ok: false, reason: "empty", sheets: 2 });
  });

  it("more text than the bound is refused whole, never cut", () => {
    const bytes = makeWorkbook({
      sheets: [
        { name: "A", xml: gridXml(Array.from({ length: 50 }, () => ["格子"])) },
      ],
    });
    expect(extractWorkbookText(bytes, { lang: "zh", maxChars: 100 })).toEqual({
      ok: false,
      reason: "too_large",
      sheets: 1,
    });
    expect(extractWorkbookText(bytes, { lang: "zh", maxChars: 1000 }).ok).toBe(
      true,
    );
  });

  it("whoever waits hears that it is at work", () => {
    let steps = 0;
    extractWorkbookText(
      makeWorkbook({ sheets: [{ name: "A", xml: gridXml([["x"]]) }] }),
      {
        lang: "zh",
        onStep: () => {
          steps += 1;
        },
      },
    );
    expect(steps).toBeGreaterThan(0);
  });

  it("a package that is no workbook is unsupported", () => {
    expect(
      extractWorkbookText(makePackage({ "word/document.xml": "<x/>" }), {
        lang: "zh",
      }),
    ).toEqual({ ok: false, reason: "unsupported" });
  });
});
