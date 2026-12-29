import { describe, expect, it } from "vitest";
import { makeWord, wp } from "../testing/office-fixtures.js";
import { formatListNumber } from "./word-numbering.js";
import { symbolText } from "./word-symbol.js";
import { extractWordText, textOfWordprocessingXml } from "./word-text.js";

/** One level of a list definition. */
const lvl = (at: number, text: string, format = "decimal", more = ""): string =>
  `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
const definition = (id: number, levels: string, more = ""): string =>
  `<w:abstractNum w:abstractNumId="${id}">${more}${levels}</w:abstractNum>`;
const list = (id: number, of: number, more = ""): string =>
  `<w:num w:numId="${id}"><w:abstractNumId w:val="${of}"/>${more}</w:num>`;
/** A paragraph's own list properties. */
const num = (id: number, at = 0): string =>
  `<w:numPr><w:ilvl w:val="${at}"/><w:numId w:val="${id}"/></w:numPr>`;

const cell = (content: string, properties = ""): string =>
  `<w:tc><w:tcPr>${properties}</w:tcPr>${content}</w:tc>`;
const row = (cells: readonly string[], properties = ""): string =>
  `<w:tr>${properties}${cells.join("")}</w:tr>`;
const table = (rows: readonly string[]): string =>
  `<w:tbl><w:tblPr/>${rows.join("")}</w:tbl>`;

function linesOf(parts: Parameters<typeof makeWord>[0]): readonly string[] {
  const r = extractWordText(makeWord(parts), { lang: "zh" });
  if (!r.ok) throw new Error(r.reason);
  return r.text.split("\n");
}

describe("the walk", () => {
  it("emits tabs for w:tab, newlines for w:br and w:cr, a hyphen for w:noBreakHyphen", () => {
    const xml =
      "<w:p><w:r><w:t>a</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>b</w:t><w:br/><w:t>c</w:t><w:cr/><w:t>d</w:t></w:r></w:p>" +
      "<w:p><w:r><w:t>non</w:t><w:noBreakHyphen/><w:t>breaking</w:t></w:r></w:p>";
    expect(textOfWordprocessingXml(xml)).toBe("a\tb\nc\nd\nnon-breaking");
  });

  it("a tab STOP in a paragraph's properties is not a tab in its text", () => {
    expect(
      textOfWordprocessingXml(
        wp("text", '<w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs>'),
      ),
    ).toBe("text");
  });

  it("ignores field codes, tracked deletions and every element without text", () => {
    const xml =
      "<w:p><w:r><w:instrText>PAGE</w:instrText></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del>" +
      "<w:moveFrom><w:r><w:t>moved</w:t></w:r></w:moveFrom><w:r><w:t>kept</w:t></w:r></w:p>";
    expect(textOfWordprocessingXml(xml)).toBe("kept");
  });

  it("a paragraph whose end a tracked change took away runs on into the next one", () => {
    const run = (s: string): string => `<w:r><w:t>${s}</w:t></w:r>`;
    const endGone = '<w:rPr><w:del w:id="1" w:author="a"/></w:rPr>';
    const joined = (inner: string): string =>
      `<w:p><w:pPr>${endGone}</w:pPr>${inner}</w:p>`;
    expect(
      textOfWordprocessingXml(
        joined(run("甲方应")) + joined("") + wp("按时付款") + wp("其他"),
      ).split("\n"),
    ).toEqual(["甲方应按时付款", "其他"]);
    // With no paragraph after it: a table, the end of a cell, of the text.
    const box = table([row([cell(joined(run("a"))), cell(joined(run("b")))])]);
    expect(
      textOfWordprocessingXml(
        joined(run("前")) + box + joined("") + box + joined(run("后")),
      ).split("\n"),
    ).toEqual(["前", "a\tb", "a\tb", "后"]);
  });

  it("a character of a symbol font is the one it is drawn like, and never left out unsaid", () => {
    const sym = (font: string, char: string): string =>
      `<w:sym w:font="${font}" w:char="${char}"/>`;
    const xml = `<w:p><w:r><w:t>5</w:t>${sym("Symbol", "F0B1")}<w:t>0.1　同意</w:t>${sym("Wingdings 2", "0052")}<w:t>不同意</w:t>${sym("Wingdings", "F0A8")}</w:r></w:p>`;
    expect(textOfWordprocessingXml(xml)).toBe("5±0.1　同意☑不同意□");
    for (const [char, drawn] of [
      ["F061", "α"],
      ["F06D", "μ"],
      ["F070", "π"],
      ["F057", "Ω"],
      ["F07E", "∼"],
      ["F0A3", "≤"],
      ["F0B0", "°"],
      ["F0B4", "×"],
      ["F0BC", "…"],
      ["F0C5", "⊕"],
      ["F0D6", "√"],
      ["F0E5", "∑"],
      ["F0FF", "\ufffd"],
    ] as const) {
      expect(symbolText("Symbol", char)).toBe(drawn);
    }
    expect(symbolText("Wingdings", "F04A")).toBe("\ufffd");
    expect(symbolText("Webdings", "F061")).toBe("\ufffd");
    expect(symbolText("MS Gothic", "2611")).toBe("☑");
    expect(symbolText("Symbol", "no number")).toBe("");
  });

  it("two hundred thousand paragraphs in one box are read like any other", () => {
    const many = "<w:p><w:r><w:t>x</w:t></w:r></w:p>".repeat(200_000);
    for (const xml of [
      `<w:p><w:r><w:txbxContent>${many}</w:txbxContent></w:r></w:p>`,
      table([row([cell(many)])]),
    ]) {
      expect(textOfWordprocessingXml(xml)).toMatch(/x\nx$/);
    }
  });

  it("decodes numeric references and refuses out-of-range code points", () => {
    const xml =
      "<w:p><w:r><w:t>&#x4E2D;&#25991;&amp;lt;&#x110000;</w:t></w:r></w:p>";
    expect(textOfWordprocessingXml(xml)).toBe("中文&lt;");
  });

  it("a self-closing w:t emits nothing and does not swallow what follows", () => {
    const xml = "<w:p><w:r><w:t/></w:r><w:r><w:t>after</w:t></w:r></w:p>";
    expect(textOfWordprocessingXml(xml)).toBe("after");
  });

  it("the reading over a character is left out, and the character is kept", () => {
    const xml =
      "<w:p><w:r><w:ruby><w:rt><w:r><w:t>hàn</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>漢</w:t></w:r></w:rubyBase></w:ruby></w:r><w:r><w:t>字</w:t></w:r></w:p>";
    expect(textOfWordprocessingXml(xml)).toBe("漢字");
  });

  it("a text box is read once, after the paragraph it is anchored in, whatever copy of it the file also carries", () => {
    const box = (text: string): string =>
      `<w:txbxContent>${wp(text)}</w:txbxContent>`;
    const xml =
      `<w:p><w:r><w:t>before</w:t></w:r><mc:AlternateContent><mc:Choice Requires="wps">${box("in the box")}</mc:Choice>` +
      `<mc:Fallback>${box("in the box")}</mc:Fallback></mc:AlternateContent><w:r><w:t> after</w:t></w:r></w:p>${wp("next")}`;
    expect(textOfWordprocessingXml(xml).split("\n")).toEqual([
      "before after",
      "in the box",
      "next",
    ]);
  });

  it("a picture leaves its mark where it stood", () => {
    const xml =
      "<w:p><w:r><w:t>见图：</w:t></w:r><w:r><w:drawing><pic:pic/></w:drawing></w:r></w:p>";
    expect(textOfWordprocessingXml(xml)).toBe("见图：（图）");
    expect(textOfWordprocessingXml(xml, { lang: "en" })).toBe("见图：(figure)");
  });

  it("an equation keeps what is raised, lowered and divided", () => {
    const run = (s: string): string => `<m:r><m:t>${s}</m:t></m:r>`;
    const e = (s: string): string => `<m:e>${s}</m:e>`;
    const xml = `<w:p><m:oMath>${run("x=")}<m:f><m:num>${run("−b±")}<m:rad>${e(
      `<m:sSup>${e(run("b"))}<m:sup>${run("2")}</m:sup></m:sSup>${run("−4ac")}`,
    )}</m:rad></m:num><m:den>${run("2a")}</m:den></m:f></m:oMath></w:p>`;
    expect(textOfWordprocessingXml(xml)).toBe("x=(−b±√(b^2−4ac))/(2a)");
    const sum = `<m:oMath><m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${run("i=1")}</m:sub><m:sup>${run("n")}</m:sup>${e(run("i"))}</m:nary></m:oMath>`;
    // Two in one paragraph, among its words.
    expect(
      textOfWordprocessingXml(
        `<w:p><w:r><w:t>设 </w:t></w:r>${sum}<w:r><w:t> 与 </w:t></w:r>${sum}<w:r><w:t>。</w:t></w:r></w:p>`,
      ),
    ).toBe("设 ∑_(i=1)^ni 与 ∑_(i=1)^ni。");
  });
});

describe("tables: a row is a line", () => {
  it("cells are parted by tabs, and the paragraphs of a cell by a space", () => {
    const body =
      table([
        row([cell(wp("型号")), cell(wp("单价")), cell(wp("数量"))]),
        row([cell(wp("A1") + wp("（含税）")), cell(wp("120")), cell("<w:p/>")]),
      ]) + wp("按附注执行");
    expect(linesOf({ body })).toEqual([
      "型号\t单价\t数量",
      "A1 （含税）\t120",
      "按附注执行",
    ]);
  });

  it("a merged cell takes the columns it covers, so the ones after it stay in theirs", () => {
    const body = table([
      row([cell(wp("合计"), '<w:gridSpan w:val="2"/>'), cell(wp("4200"))]),
      row([cell(wp("甲"), '<w:vMerge w:val="restart"/>'), cell(wp("1"))]),
      row([cell("<w:p/>", "<w:vMerge/>"), cell(wp("2"))]),
      row(
        [cell(wp("b")), cell(wp("c"))],
        '<w:trPr><w:gridBefore w:val="1"/></w:trPr>',
      ),
    ]);
    expect(linesOf({ body })).toEqual([
      "合计\t\t4200",
      "甲\t1",
      "\t2",
      "\tb\tc",
    ]);
  });

  it("a row of one cell is a box round some text: its paragraphs stay lines", () => {
    const body = table([row([cell(wp("第一段") + wp("第二段"))])]);
    expect(linesOf({ body })).toEqual(["第一段", "第二段"]);
  });

  it("a row a tracked change took away is not there, and its paragraphs are not counted", () => {
    const gone = row(
      [cell(wp("旧", num(1))), cell(wp("9"))],
      '<w:trPr><w:del w:id="1" w:author="a"/></w:trPr>',
    );
    const body = table([
      row([cell(wp("甲", num(1))), cell(wp("1"))]),
      gone,
      row([cell(wp("乙", num(1))), cell(wp("2"))]),
    ]);
    const numbering = definition(0, lvl(0, "%1.")) + list(1, 0);
    expect(linesOf({ body, numbering })).toEqual(["1. 甲\t1", "2. 乙\t2"]);
  });

  it("a table inside a cell belongs to that cell", () => {
    const inner = table([row([cell(wp("x")), cell(wp("y"))])]);
    const body = table([row([cell(wp("说明") + inner), cell(wp("z"))])]);
    expect(linesOf({ body })).toEqual(["说明 x y\tz"]);
  });
});

describe("the numbers Word draws", () => {
  const contract = definition(
    0,
    lvl(0, "第%1条", "chineseCountingThousand") +
      lvl(1, "%1.%2", "decimal", "<w:isLgl/>") +
      lvl(2, "（%3）", "decimal"),
  );

  it("a contract's clauses, its sub-clauses starting over under each", () => {
    const body =
      wp("总则", num(1)) +
      wp("定义", num(1, 1)) +
      wp("甲方", num(1, 2)) +
      wp("乙方", num(1, 2)) +
      wp("范围", num(1, 1)) +
      wp("正文，没有编号") +
      wp("付款", num(1)) +
      wp("期限", num(1, 1));
    expect(linesOf({ body, numbering: contract + list(1, 0) })).toEqual([
      "第一条 总则",
      "1.1 定义",
      "（1）甲方",
      "（2）乙方",
      "1.2 范围",
      "正文，没有编号",
      "第二条 付款",
      "2.1 期限",
    ]);
  });

  it("a clause deleted or moved away under tracked changes takes no number: the ones after it keep theirs", () => {
    const away = (kind: "del" | "moveFrom", text: string): string =>
      `<w:p><w:pPr>${num(1)}<w:rPr><w:${kind} w:id="1" w:author="a"/></w:rPr></w:pPr>` +
      `<w:${kind} w:id="2" w:author="a"><w:r><w:t>${text}</w:t></w:r></w:${kind}></w:p>`;
    const body =
      wp("总则", num(1)) +
      away("del", "删去的一条") +
      wp("付款", num(1)) +
      away("moveFrom", "争议") +
      wp("违约", num(1)) +
      `<w:p><w:pPr>${num(1)}<w:rPr><w:moveTo w:id="3" w:author="a"/></w:rPr></w:pPr><w:moveTo w:id="4" w:author="a"><w:r><w:t>争议</w:t></w:r></w:moveTo></w:p>`;
    expect(linesOf({ body, numbering: contract + list(1, 0) })).toEqual([
      "第一条 总则",
      "第二条 付款",
      "第三条 违约",
      "第四条 争议",
    ]);
  });

  it("a format of the file's own gives its zeros, past the copy for an older Word", () => {
    const numbering =
      definition(
        0,
        `<w:lvl w:ilvl="0"><w:start w:val="9"/><mc:AlternateContent><mc:Choice Requires="w14"><w:numFmt w:val="custom" w:format="001, 002, 003, ..."/></mc:Choice><mc:Fallback><w:numFmt w:val="decimal"/></mc:Fallback></mc:AlternateContent><w:lvlText w:val="A%1"/></w:lvl>`,
      ) + list(1, 0);
    const body = wp("a", num(1)) + wp("b", num(1));
    expect(linesOf({ body, numbering })).toEqual(["A009 a", "A010 b"]);
  });

  it("a style's list numbers the paragraphs in that style, and list 0 takes one out of it", () => {
    const styles =
      `<w:style w:type="paragraph" w:styleId="a1"><w:name w:val="条款"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>` +
      `<w:style w:type="paragraph" w:styleId="a2"><w:name w:val="条款二"/><w:basedOn w:val="a1"/></w:style>`;
    const body =
      wp("甲", '<w:pStyle w:val="a1"/>') +
      wp("乙", '<w:pStyle w:val="a2"/>') +
      wp(
        "丙",
        '<w:pStyle w:val="a1"/><w:numPr><w:numId w:val="0"/></w:numPr>',
      ) +
      wp("丁", '<w:pStyle w:val="a1"/>');
    expect(linesOf({ body, styles, numbering: contract + list(1, 0) })).toEqual(
      ["第一条 甲", "第二条 乙", "丙", "第三条 丁"],
    );
  });

  it("numbered headings: the level is the one the list ties to the style, and the outline carries the number", () => {
    const numbering =
      definition(
        3,
        `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="1"/><w:lvlText w:val="%1"/></w:lvl>` +
          `<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="2"/><w:lvlText w:val="%1.%2"/></w:lvl>`,
      ) + list(5, 3);
    const heading = (id: string, name: string): string =>
      `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:pPr><w:numPr><w:numId w:val="5"/></w:numPr></w:pPr></w:style>`;
    const r = extractWordText(
      makeWord({
        body:
          wp("概述", '<w:pStyle w:val="1"/>') +
          wp("背景", '<w:pStyle w:val="2"/>') +
          wp("正文") +
          wp("方案", '<w:pStyle w:val="1"/>'),
        numbering,
        styles: heading("1", "heading 1") + heading("2", "heading 2"),
      }),
      { lang: "zh" },
    );
    expect(r).toEqual({
      ok: true,
      text: "1 概述\n1.1 背景\n正文\n2 方案",
      outline: [
        { level: 1, title: "1 概述", line: 1 },
        { level: 2, title: "1.1 背景", line: 2 },
        { level: 1, title: "2 方案", line: 4 },
      ],
    });
  });

  it("two lists on one definition count on from each other, unless the second starts over", () => {
    const body =
      wp("a", num(1)) + wp("b", num(2)) + wp("c", num(3)) + wp("d", num(3));
    const numbering =
      definition(0, lvl(0, "%1.")) +
      list(1, 0) +
      list(2, 0) +
      list(
        3,
        0,
        '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>',
      );
    expect(linesOf({ body, numbering })).toEqual([
      "1. a",
      "2. b",
      "1. c",
      "2. d",
    ]);
  });

  it("a bullet of a symbol font reads as a bullet, and an unnumbered level as nothing", () => {
    const body = wp("点", num(1)) + wp("无", num(1, 1));
    const numbering =
      definition(0, lvl(0, "\uf0b7", "bullet") + lvl(1, "", "none")) +
      list(1, 0);
    expect(linesOf({ body, numbering })).toEqual(["• 点", "无"]);
  });

  it("a definition that only names a numbering style is the one that is that style", () => {
    const numbering =
      definition(0, "", '<w:numStyleLink w:val="s"/>') +
      definition(1, lvl(0, "%1)"), '<w:styleLink w:val="s"/>') +
      list(1, 0);
    expect(linesOf({ body: wp("a", num(1)), numbering })).toEqual(["1) a"]);
  });

  it.each([
    [1, "chineseCounting", "一"],
    [10, "chineseCountingThousand", "十"],
    [11, "chineseCountingThousand", "十一"],
    [20, "chineseCountingThousand", "二十"],
    [105, "chineseCountingThousand", "一百零五"],
    [110, "chineseCountingThousand", "一百一十"],
    [1010, "chineseCountingThousand", "一千零一十"],
    [2, "chineseLegalSimplified", "贰"],
    [3, "ideographTraditional", "丙"],
    [12, "ideographZodiac", "亥"],
    [4, "lowerRoman", "iv"],
    [1994, "upperRoman", "MCMXCIV"],
    [27, "lowerLetter", "aa"],
    [28, "upperLetter", "BB"],
    [5, "decimalZero", "05"],
    [3, "decimalEnclosedCircle", "③"],
    [21, "decimalEnclosedCircleChinese", "㉑"],
    [7, "somethingNew", "7"],
    [12, "0001, 0002, 0003, ...", "0012"],
    [3, "а, б, в, ...", "3"],
  ] as const)("%i in %s is %s", (n, format, drawn) => {
    expect(formatListNumber(n, format)).toBe(drawn);
  });
});

describe("notes", () => {
  const ref = (kind: string, id: number): string =>
    `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`;
  const note = (kind: string, id: number, text: string, more = ""): string =>
    `<w:${kind} w:id="${id}"${more}><w:p><w:r><w:${kind}Ref/></w:r><w:r><w:t xml:space="preserve"> ${text}</w:t></w:r></w:p></w:${kind}>`;

  it("each is marked where it stands and written out at the end, numbered in the order of the text", () => {
    const body =
      `<w:p><w:r><w:t>甲方付款</w:t></w:r>${ref("footnote", 5)}<w:r><w:t>后生效。</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>另见</w:t></w:r>${ref("endnote", 2)}${ref("footnote", 3)}</w:p>`;
    const footnotes =
      note("footnote", -1, "", ' w:type="separator"') +
      note("footnote", 3, "第二个") +
      note("footnote", 5, "以银行到账日为准");
    const endnotes = note("endnote", 2, "参考文献");
    expect(linesOf({ body, footnotes, endnotes })).toEqual([
      "甲方付款[脚注1]后生效。",
      "另见[尾注1][脚注2]",
      "",
      "── 脚注 ──",
      "[脚注1] 以银行到账日为准",
      "[脚注2] 第二个",
      "",
      "── 尾注 ──",
      "[尾注1] 参考文献",
    ]);
  });

  it("a note with a mark of its own keeps it and is not counted, as on the page", () => {
    const own = (id: number, mark: string): string =>
      `<w:r><w:footnoteReference w:customMarkFollows="1" w:id="${id}"/>${mark}</w:r>`;
    const body = `<w:p><w:r><w:t>单位</w:t></w:r>${own(1, "<w:t>*</w:t>")}${ref("footnote", 2)}${own(3, '<w:sym w:font="Symbol" w:char="F0A8"/>')}${own(4, "")}${ref("footnote", 5)}<w:r><w:t>。</w:t></w:r></w:p>`;
    const footnotes = [1, 2, 3, 4, 5]
      .map((id) => note("footnote", id, `注${id}`))
      .join("");
    expect(linesOf({ body, footnotes })).toEqual([
      "单位[脚注*][脚注1][脚注♦][脚注*][脚注2]。",
      "",
      "── 脚注 ──",
      "[脚注*] 注1",
      "[脚注1] 注2",
      "[脚注♦] 注3",
      "[脚注*] 注4",
      "[脚注2] 注5",
    ]);
  });

  it("a document without notes says nothing about them", () => {
    expect(linesOf({ body: wp("a"), footnotes: "" })).toEqual(["a"]);
  });
});

describe("the package", () => {
  it("pictures alone are no text: a scan pasted into Word is empty", () => {
    const picture = "<w:p><w:r><w:drawing><pic:pic/></w:drawing></w:r></w:p>";
    for (const lang of ["zh", "en"] as const) {
      const read = (body: string): unknown =>
        extractWordText(makeWord({ body }), { lang });
      expect(read(picture.repeat(3))).toEqual({ ok: false, reason: "empty" });
      expect(read(picture + wp("第一页"))).toMatchObject({ ok: true });
    }
  });

  it("the body is found by its relationship where Word on the web puts it", () => {
    expect(linesOf({ body: wp("云端"), main: "word/document2.xml" })).toEqual([
      "云端",
    ]);
  });
});
