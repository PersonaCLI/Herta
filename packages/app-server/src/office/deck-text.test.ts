import { describe, expect, it } from "vitest";
import { makeDeck, makePackage, shape } from "../testing/office-fixtures.js";
import { extractDeckText } from "./deck-text.js";

type Slides = Parameters<typeof makeDeck>[0];

function read(slides: Slides, lang: "zh" | "en" = "zh", maxPages = 1000) {
  return extractDeckText(makeDeck(slides), { lang, maxPages });
}

function textOf(slides: Slides, lang: "zh" | "en" = "zh"): string {
  const r = read(slides, lang);
  if (!r.ok) throw new Error(r.reason);
  return r.text;
}

describe("a deck as text", () => {
  it("slides in the order of the show, each under a page's line, titles as the outline, notes under their name", () => {
    const r = read([
      {
        shapes:
          shape(["年度计划"], "ctrTitle") +
          shape(["黑塔", "2027 年"], "subTitle"),
        notes: shape(["先讲背景", "再讲预算"], "body") + shape(["1"], "sldNum"),
      },
      { shapes: shape(["预算"], "title") + shape(["共 120 万"], "") },
    ]);
    expect(r).toEqual({
      ok: true,
      text: [
        "── 第 1 页 ──",
        "年度计划",
        "黑塔",
        "2027 年",
        "备注：先讲背景",
        "再讲预算",
        "",
        "── 第 2 页 ──",
        "预算",
        "共 120 万",
      ].join("\n"),
      pages: 2,
      outline: [
        { level: 1, title: "年度计划", page: 1, line: 1 },
        { level: 1, title: "预算", page: 2, line: 8 },
      ],
    });
  });

  it("a table in the title's place does not make a title of the shape after it", () => {
    const table =
      '<p:graphicFrame><p:nvGraphicFramePr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvGraphicFramePr><a:tbl><a:tr><a:tc><a:p><a:r><a:t>表</a:t></a:r></a:p></a:tc></a:tr></a:tbl></p:graphicFrame>';
    const r = read([
      {
        shapes: shape(["标题"], "title") + table + shape(["随手写的"]),
      },
    ]);
    expect(r).toMatchObject({ outline: [{ title: "标题" }] });
  });

  it("a break an older PowerPoint wrote as `_x000B_` is a break", () => {
    const r = read([{ shapes: shape(["第一行_x000B_第二行"], "title") }]);
    expect(r).toMatchObject({
      text: "── 第 1 页 ──\n第一行\n第二行",
      outline: [{ title: "第一行 第二行" }],
    });
  });

  it("the slide's number, date, footer and header say nothing about it", () => {
    const text = textOf([
      {
        shapes:
          shape(["内容"]) +
          shape(["7"], "sldNum") +
          shape(["2026-12-29"], "dt") +
          shape(["机密"], "ftr") +
          shape(["页眉"], "hdr"),
      },
    ]);
    expect(text).toBe("── 第 1 页 ──\n内容");
  });

  it("a table's row is one line, and a bullet under a bullet is indented", () => {
    const tc = (s: string): string =>
      `<a:tc><a:txBody><a:p><a:r><a:t>${s}</a:t></a:r></a:p></a:txBody></a:tc>`;
    const table = `<p:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tr>${tc("项目")}${tc("金额")}</a:tr><a:tr>${tc("设备")}${tc("80")}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const nested =
      '<p:sp><p:txBody><a:p><a:r><a:t>一级</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>二级</a:t></a:r></a:p></p:txBody></p:sp>';
    expect(
      textOf([{ shapes: nested + table }])
        .split("\n")
        .slice(1),
    ).toEqual(["一级", "  二级", "项目\t金额", "设备\t80"]);
  });

  it("the text of a SmartArt graphic is read from its own part", () => {
    const point = (s: string): string =>
      `<dgm:pt modelId="1"><dgm:t><a:bodyPr/><a:p><a:r><a:t>${s}</a:t></a:r></a:p></dgm:t></dgm:pt>`;
    const shapes =
      '<p:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="d" r:dm="rId9" r:lo="rId3"/></a:graphicData></a:graphic></p:graphicFrame>';
    expect(
      textOf([{ shapes, diagram: point("采集") + point("分析") }]).split("\n"),
    ).toEqual(["── 第 1 页 ──", "采集", "分析"]);
  });

  it("says what the slide shows and the text does not, and which slides are hidden", () => {
    const pic = "<p:pic><p:nvPicPr/></p:pic>";
    const chart =
      '<p:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>';
    const slides = [
      { hidden: true, shapes: shape(["数据"]) + pic + pic + chart },
    ];
    expect(textOf(slides).split("\n")).toEqual([
      "── 第 1 页 ──",
      "（隐藏的幻灯片）",
      "数据",
      "（本页另有 2 张图片、1 个图表，未读取）",
    ]);
    expect(textOf(slides, "en").split("\n")).toEqual([
      "── page 1 ──",
      "(a hidden slide)",
      "数据",
      "(not read on this page: 2 pictures, 1 chart)",
    ]);
  });

  it("a deck of pictures has no text, and says how many slides it has", () => {
    expect(read([{ shapes: "<p:pic/>" }, { shapes: "" }])).toEqual({
      ok: false,
      reason: "empty",
      pages: 2,
    });
  });

  it("over the page cap is refused whole with the count", () => {
    const slides = Array.from({ length: 3 }, () => ({ shapes: shape(["x"]) }));
    expect(read(slides, "zh", 2)).toEqual({
      ok: false,
      reason: "too_many_pages",
      pages: 3,
    });
  });

  it("a package that is no deck is unsupported", () => {
    expect(
      extractDeckText(makePackage({ "xl/workbook.xml": "<x/>" }), {
        lang: "zh",
        maxPages: 10,
      }),
    ).toEqual({ ok: false, reason: "unsupported" });
  });
});
