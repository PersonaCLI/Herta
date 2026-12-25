import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { renderAsync } from "docx-preview";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../../i18n/LocaleProvider.js";
import { readSheet } from "../../../test-utils/style-sheet.js";
import type { ViewerAnchor } from "../file-viewer-context.js";
import { DocxView } from "./DocxView.js";
import { adoptEmbeddedFonts } from "./docx-fonts.js";

/** Inside the root the document's page is drawn in. */
const pageOf = (container: Element): ShadowRoot | null =>
  container.querySelector(".file-viewer__sealed > div")?.shadowRoot ?? null;

/** A Word quote's label reopens the document at its paragraph (ADR 0078
 *  amendment 2026-10-29). */

const FIXTURE = readFileSync(join(__dirname, "__fixtures__", "fixture.docx"));

/** A wait over one real docx render: FileViewerPanel.piece.test.tsx's. */
const RENDER_WAIT = { timeout: 5_000 };

function view(
  bytes: Uint8Array,
  anchor: ViewerAnchor | undefined,
): JSX.Element {
  return (
    <LocaleProvider locale="en" onLocaleChange={() => {}}>
      <DocxView bytes={bytes} anchor={anchor} />
    </LocaleProvider>
  );
}

describe("DocxView — a quote's anchor", () => {
  const scrolled: Element[] = [];
  const real = Element.prototype.scrollIntoView;
  afterEach(() => {
    Element.prototype.scrollIntoView = real;
    scrolled.length = 0;
  });

  it("lands on the page the label's read draws, and a render with nothing new keeps the reader's place", async () => {
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    const first = new Uint8Array(FIXTURE);
    const anchor: ViewerAnchor = { from: 2, to: 3, unit: "para" };
    const ui = render(view(first, anchor));
    // A real docx-preview render stands between each read and its scroll:
    // past the default 1 s wait in a loaded suite (2026-11-03).
    await waitFor(() => expect(scrolled).toHaveLength(1), RENDER_WAIT);
    // The label clicked again. The panel takes the new target at once and
    // reads the file anew: the anchor arrives while the old page is up, the
    // bytes after it, and docx-preview draws the page anew. Scrolled once
    // per anchor, the scroll stayed with the old page and the document
    // opened at the top (seen in the dev app, 2026-10-29).
    const again: ViewerAnchor = { ...anchor };
    ui.rerender(view(first, again));
    const reread = new Uint8Array(FIXTURE);
    ui.rerender(view(reread, again));
    await waitFor(() => {
      const last = scrolled[scrolled.length - 1];
      expect(last?.isConnected).toBe(true);
      expect(last?.textContent).toBe("Plain, bold and italic.");
    }, RENDER_WAIT);
    // The same read and anchor rendered again: the reader stays put.
    const count = scrolled.length;
    ui.rerender(view(reread, again));
    await new Promise((r) => setTimeout(r, 200));
    expect(scrolled).toHaveLength(count);
    // Two waits of up to RENDER_WAIT each: more than the default 5 s.
  }, 15_000);
});

/** A Word package can embed a whole HTML document (an `altChunk` part).
 *  docx-preview draws one as an `<iframe srcdoc>` unless told not to, and
 *  a script that frame names by a `file:` URL runs there, with `parent` the
 *  app's own window (ADR 0054 amendment 2026-11-10). */
describe("DocxView — an embedded HTML part", () => {
  function withEmbeddedHtml(): Uint8Array {
    const parts = unzipSync(new Uint8Array(FIXTURE));
    const rels = parts["word/_rels/document.xml.rels"];
    const doc = parts["word/document.xml"];
    if (rels === undefined || doc === undefined)
      throw new Error("the fixture has no document part");
    parts["word/embedded.html"] = strToU8(
      "<html><body><script>parent.reached = true</script>embedded</body></html>",
    );
    parts["word/_rels/document.xml.rels"] = strToU8(
      strFromU8(rels).replace(
        "</Relationships>",
        '<Relationship Id="rIdAlt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="embedded.html"/></Relationships>',
      ),
    );
    const body = strFromU8(doc);
    expect(body).toContain("<w:sectPr>");
    parts["word/document.xml"] = strToU8(
      body.replace("<w:sectPr>", '<w:altChunk r:id="rIdAlt"/><w:sectPr>'),
    );
    return zipSync(parts);
  }

  it("is not drawn: the page has no frame", async () => {
    const ui = render(view(withEmbeddedHtml(), undefined));
    await waitFor(
      () =>
        expect(pageOf(ui.container)?.textContent).toContain(
          "Plain, bold and italic.",
        ),
      RENDER_WAIT,
    );
    expect(pageOf(ui.container)?.querySelector("iframe")).toBeNull();
  }, 10_000);
});

/** docx-preview puts a file's own words into its style sheet unescaped, so a
 *  crafted file closes the rule and goes on with rules of its own. In 0.2.0
 *  those reached the whole app: a document hid the approval card's command
 *  and its danger label (review 2026-12-24). */
describe("DocxView — a document's own styles stay with it", () => {
  const W =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const REL =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const escaped = (s: string): string =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

  /** The fixture with its numbering, its styles or its fonts replaced. */
  function crafted(put: {
    numbering?: string;
    styles?: string;
    body?: string;
    font?: { name: string; bytes: Uint8Array<ArrayBuffer> };
  }): Uint8Array {
    const parts = unzipSync(new Uint8Array(FIXTURE));
    const rels: string[] = [];
    if (put.numbering !== undefined)
      parts["word/numbering.xml"] = strToU8(
        `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="${escaped(put.numbering)}"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
      );
    if (put.styles !== undefined)
      parts["word/styles.xml"] = strToU8(
        `<w:styles ${W}><w:style w:type="paragraph" w:styleId="${escaped(put.styles)}"><w:name w:val="n"/><w:rPr><w:b/></w:rPr></w:style></w:styles>`,
      );
    if (put.font !== undefined) {
      parts["word/fontTable.xml"] = strToU8(
        `<w:fonts ${W} xmlns:r="${REL}"><w:font w:name="${put.font.name}"><w:embedRegular r:id="rF" w:fontKey="{00000000-0000-0000-0000-000000000000}"/></w:font></w:fonts>`,
      );
      parts["word/_rels/fontTable.xml.rels"] = strToU8(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rF" Type="${REL}/font" Target="fonts/font1.odttf"/></Relationships>`,
      );
      parts["word/fonts/font1.odttf"] = put.font.bytes;
      const had = strFromU8(
        parts["word/_rels/document.xml.rels"] as Uint8Array,
      );
      if (!had.includes("/fontTable"))
        rels.push(
          `<Relationship Id="rIdFonts" Type="${REL}/fontTable" Target="fontTable.xml"/>`,
        );
    }
    const relsPart = "word/_rels/document.xml.rels";
    parts[relsPart] = strToU8(
      strFromU8(parts[relsPart] as Uint8Array).replace(
        "</Relationships>",
        `${rels.join("")}</Relationships>`,
      ),
    );
    if (put.body !== undefined)
      parts["word/document.xml"] = strToU8(
        strFromU8(parts["word/document.xml"] as Uint8Array).replace(
          "<w:body>",
          `<w:body>${put.body}`,
        ),
      );
    return zipSync(parts);
  }
  const drawn = async (bytes: Uint8Array): Promise<ShadowRoot> => {
    const ui = render(
      <>
        <p className="approval-panel__command">rm -rf build</p>
        {view(bytes, undefined)}
      </>,
    );
    await waitFor(
      () =>
        expect(
          pageOf(ui.container)?.querySelector("section.docx"),
        ).toBeTruthy(),
      RENDER_WAIT,
    );
    return pageOf(ui.container) as ShadowRoot;
  };

  it("a list's number format and a style's name reach the document alone", async () => {
    const root = await drawn(
      crafted({
        numbering:
          '"} .approval-panel__command{visibility:hidden} p:before{content:"',
        styles: "x{}[class~=approval-panel__command]{display:none}y",
        body: '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>hello</w:t></w:r></w:p>',
      }),
    );
    const own = [...root.querySelectorAll("style")]
      .map((s) => s.textContent)
      .join("\n");
    // The rules are there, in the document's own root…
    expect(own).toContain(".approval-panel__command{visibility:hidden}");
    expect(own).toContain("[class~=approval-panel__command]{display:none}");
    // …and nothing of docx-preview's is in the app's page.
    for (const sheet of document.querySelectorAll("style, link"))
      expect(sheet.textContent).not.toContain("approval-panel__command");
    const card = document.querySelector(".approval-panel__command") as Element;
    expect(getComputedStyle(card).visibility).toBe("visible");
    expect(getComputedStyle(card).display).toBe("block");
  }, 10_000);

  it("the page stands in the box that keeps what it draws", async () => {
    const root = await drawn(new Uint8Array(FIXTURE));
    // Containment on the host itself would not do: the document's
    // `:host { contain: none !important }` wins over it (measured on
    // Chromium 156).
    expect(root.host.className).toBe("");
    expect(root.host.parentElement?.className).toBe("file-viewer__sealed");
    const rule = /\.file-viewer__sealed\s*\{[^}]*\}/.exec(
      readSheet("surfaces/viewer.css"),
    )?.[0];
    expect(rule).toMatch(/contain:\s*paint;/);
  }, 10_000);

  it("a link in it does nothing", async () => {
    const root = await drawn(
      crafted({
        body: '<w:p><w:hyperlink w:anchor="there"><w:r><w:t>go</w:t></w:r></w:hyperlink></w:p>',
      }),
    );
    const link = root.querySelector("a") as HTMLAnchorElement;
    expect(link.textContent).toBe("go");
    for (const type of ["click", "auxclick"])
      expect(
        link.dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true }),
        ),
        type,
      ).toBe(false);
  }, 10_000);

  it("an embedded font is the document's under a name of ours, and goes with it", async () => {
    // docx-preview's own output, but outside the root: in one, jsdom reads no
    // style sheet.
    const styles = document.createElement("div");
    const body = document.createElement("div");
    document.body.append(styles, body);
    await renderAsync(
      crafted({
        font: { name: "Segoe UI", bytes: new Uint8Array(64) },
        body: '<w:p><w:r><w:rPr><w:rFonts w:ascii="Segoe UI" w:eastAsia="SimSun"/></w:rPr><w:t>in its font</w:t></w:r></w:p>',
      }),
      body,
      styles,
      { ignoreFonts: false, useBase64URL: true },
    );
    const held = new Set<{ family: string; src: string }>();
    vi.stubGlobal(
      "FontFace",
      class {
        constructor(
          readonly family: string,
          readonly src: string,
        ) {}
      },
    );
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        add: (f: { family: string; src: string }) => held.add(f),
        delete: (f: { family: string; src: string }) => held.delete(f),
      },
    });
    try {
      const run = [...body.querySelectorAll<HTMLElement>("span")].find(
        (s) => s.textContent === "in its font",
      );
      const asked = run?.style.fontFamily;
      expect(asked).toMatch(/^['"]?Segoe UI['"]?, ?SimSun$/);
      const takeBack = adoptEmbeddedFonts(styles, body);
      const [face, ...more] = [...held];
      expect(more).toEqual([]);
      expect(face?.family).toMatch(/^docx-embedded-\d+$/);
      expect(face?.src).toMatch(/^url\(["']?data:/);
      expect(run?.style.fontFamily.replace(/['"]/g, "")).toBe(
        `${face?.family}, Segoe UI, SimSun`,
      );
      takeBack();
      expect(held.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(document, "fonts");
      styles.remove();
      body.remove();
    }
  }, 10_000);
});
