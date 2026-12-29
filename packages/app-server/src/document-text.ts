import { extname } from "node:path";
import {
  type DocumentFormat,
  type PageMarkerLang,
  pageMarkerLine,
} from "@herta/core";
import { strFromU8 } from "fflate";
import {
  cleanOutlineTitle,
  type ExtractedDocument,
  MAX_OUTLINE_DEPTH,
  MAX_OUTLINE_ENTRIES,
  type OutlineEntry,
} from "./extracted-document.js";
import { extractDeckText } from "./office/deck-text.js";
import { extractWorkbookText } from "./office/sheet-text.js";
import { extractWordText } from "./office/word-text.js";
import { PartTooLargeError } from "./office/zip.js";
import {
  type BaselinedLine,
  collectPagePictures,
  MAX_PICTURE_DECODE_PIXELS,
  type PdfPicture,
  pictureScanOpen,
  slotPictures,
  startPictureScan,
} from "./pdf-pictures.js";

/**
 * Text extraction for the document formats people actually hand over (ADR
 * 0038): PDF, and Office's Word, Excel and PowerPoint. All of them fell
 * through `looksBinary` before this — stored, cited, and unreadable by every
 * tool that would be pointed at them. The ingest calls `sniffDocumentFormat`
 * first and, for a recognized format, stores the EXTRACTED TEXT as the
 * attachment (ADR 0038 §1); nothing downstream learns a new file type.
 *
 * Boundaries this module keeps on purpose:
 * - It never touches the record. It returns text or a reason; `attachments.ts`
 *   turns either into a block that says what happened (ADR 0033 §5).
 * - pdfjs is loaded lazily and only here (§3): the GUI main bundle keeps it as
 *   its own chunk, and app startup never parses 3 MB of PDF engine.
 * - The Office readers are our own (`office/`), over fflate: a ZIP of XML asks
 *   for a walk and not for a library with ten transitive packages.
 */

/** Where the ingest should send a file, decided by extension AND magic bytes.
 *  `none` means "not ours — take the ordinary text path"; `unsupported` means
 *  a document format we recognize and cannot decode, which deserves a better
 *  answer than `非文本文件`; `encrypted` is an Office file under a password,
 *  which its owner can take off. */
export type DocumentSniff =
  | { readonly kind: DocumentFormat }
  | { readonly kind: "encrypted"; readonly format: DocumentFormat }
  | { readonly kind: "unsupported" }
  | { readonly kind: "none" };

/**
 * Page ceiling, a PDF's and a deck's (ADR 0038 §4). Refused WHOLE above it,
 * on ADR 0033's own no-silent-prefix rule; the number is a time bound (≈10–15
 * s at the measured ~10–20 ms a PDF page), and a book-length PDF is the edge,
 * not the use.
 */
export const MAX_PDF_PAGES = 1000;

/** The Office formats read here, by extension: the plain file, the one with
 *  macros, the template, and the deck that opens as a show. */
const OFFICE_FORMATS: Readonly<Record<string, DocumentFormat>> = {
  ".docx": "docx",
  ".docm": "docx",
  ".dotx": "docx",
  ".dotm": "docx",
  ".xlsx": "xlsx",
  ".xlsm": "xlsx",
  ".xltx": "xlsx",
  ".xltm": "xlsx",
  ".pptx": "pptx",
  ".pptm": "pptx",
  ".potx": "pptx",
  ".potm": "pptx",
  ".ppsx": "pptx",
  ".ppsm": "pptx",
};

/** What came before each of them. The extension outlived the format: a
 *  system's 「导出 Excel」 is as often a new file, or a page of HTML, under the
 *  old name. */
const LEGACY_OFFICE_FORMATS: Readonly<Record<string, DocumentFormat>> = {
  ".doc": "docx",
  ".xls": "xlsx",
  ".ppt": "pptx",
};

/** Documents of other programs, and Excel's binary workbook: recognized, so
 *  that they get `暂不支持` and not `非文本文件`, which is true and useless. */
const UNSUPPORTED_DOCUMENT_EXTS: ReadonlySet<string> = new Set([
  ".xlsb",
  ".odt",
  ".ods",
  ".odp",
  ".wps",
  ".et",
  ".dps",
]);

const PDF_MAGIC = "%PDF-";
/** The PDF spec allows the header anywhere in the first 1024 bytes; pdfjs
 *  tolerates leading junk up to that, so the sniff matches it. */
const PDF_MAGIC_WINDOW = 1024;
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;
/** OLE compound file: Office's format before the ZIP one, and the container a
 *  password puts a new file in. Either way not a zip we can read. */
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
/** The stream that holds a new file under a password; the container spells
 *  its streams' names in UTF-16. */
const ENCRYPTED_STREAM = Buffer.from("EncryptedPackage", "utf16le");

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  if (bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i += 1) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  const window = bytes.subarray(0, Math.min(bytes.length, PDF_MAGIC_WINDOW));
  // latin1 so every byte maps to one char and indexOf is a byte search.
  return strFromU8(window, true).includes(PDF_MAGIC);
}

/**
 * Extension AND magic (ADR 0038 §2). Extension alone would send a renamed
 * binary into a parser; magic alone would treat every zip as Word. A `.pdf`
 * without the header, or an Office name over bytes that are neither zip nor
 * OLE, falls to `none` — the text path then does what it always did with
 * those bytes, and reads the HTML or the CSV that such a name often covers.
 */
export function sniffDocumentFormat(
  displayName: string,
  bytes: Uint8Array,
): DocumentSniff {
  const ext = extname(displayName).toLowerCase();
  if (ext === ".pdf") {
    return hasPdfHeader(bytes) ? { kind: "pdf" } : { kind: "none" };
  }
  const format = OFFICE_FORMATS[ext] ?? LEGACY_OFFICE_FORMATS[ext];
  if (format !== undefined) {
    if (startsWith(bytes, ZIP_MAGIC)) return { kind: format };
    if (!startsWith(bytes, OLE_MAGIC)) return { kind: "none" };
    const held = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return held.includes(ENCRYPTED_STREAM)
      ? { kind: "encrypted", format }
      : { kind: "unsupported" };
  }
  if (UNSUPPORTED_DOCUMENT_EXTS.has(ext)) return { kind: "unsupported" };
  return { kind: "none" };
}

export interface ExtractOptions {
  readonly maxPages?: number;
  /** Language of the lines the harness puts into the text: a page's marker, a
   *  sheet's (the session's interaction language, ADR 0016). Default zh. */
  readonly lang?: PageMarkerLang;
  /** PDF only: also collect the pictures the pages draw (see
   *  `pdf-pictures.ts`) and mark each one's place in the text. Off by default
   *  — a caller that asks must also put something where each token stands. */
  readonly pictures?: boolean;
  /** Called with 0 once a PDF or a deck is open and with each page number as
   *  that page is done — the pending row's progress (2026-10-01). A workbook
   *  has no pages: it calls with a total of 0, to say it is at work. Display
   *  only; whatever it throws is swallowed. */
  readonly onPage?: (done: number, total: number) => void;
  /** Stops waiting for the document (`workerDocumentExtractor`): the answer
   *  is a failure at once. The in-process reader reads on. */
  readonly signal?: AbortSignal;
}

export async function extractDocumentText(
  format: DocumentFormat,
  bytes: Uint8Array,
  opts: ExtractOptions = {},
): Promise<ExtractedDocument> {
  if (format === "pdf") return extractPdfText(bytes, opts);
  const lang = opts.lang ?? "zh";
  // Display only, so a listener that throws costs nothing here.
  const onPage = (done: number, total: number): void => {
    try {
      opts.onPage?.(done, total);
    } catch {
      // A display hook failing is not an extraction failing.
    }
  };
  try {
    switch (format) {
      case "docx":
        return extractWordText(bytes, { lang });
      case "xlsx":
        return extractWorkbookText(bytes, { lang, onStep: () => onPage(0, 0) });
      case "pptx":
        return extractDeckText(bytes, {
          lang,
          maxPages: opts.maxPages ?? MAX_PDF_PAGES,
          onPage,
        });
    }
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof PartTooLargeError ? "too_large" : "parse_error",
    };
  }
}

// ───── PDF ─────

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfjsPromise: Promise<PdfJs> | undefined;

/**
 * Lazy, once. The worker handler is imported STATICALLY (a literal specifier
 * rollup can bundle) and registered on `globalThis.pdfjsWorker`, which pdfjs's
 * Node "fake worker" consults before it would `import()` a variable
 * `workerSrc` — the path a bundler cannot follow (ADR 0038 §3). Registering it
 * ourselves rather than relying on the worker module's own top-level side
 * effect keeps this deterministic under any tree-shaking setting.
 */
async function loadPdfJs(): Promise<PdfJs> {
  if (pdfjsPromise === undefined) {
    pdfjsPromise = (async () => {
      installRenderingGlobalStubs();
      const [worker, lib] = await withoutCanvasWarning(() =>
        Promise.all([
          import("pdfjs-dist/legacy/build/pdf.worker.mjs"),
          import("pdfjs-dist/legacy/build/pdf.mjs"),
        ]),
      );
      (
        globalThis as { pdfjsWorker?: { WorkerMessageHandler: unknown } }
      ).pdfjsWorker = { WorkerMessageHandler: worker.WorkerMessageHandler };
      return lib;
    })();
    // A failed load must not be cached as the answer for the rest of the
    // process — the next attach retries the import.
    pdfjsPromise.catch(() => {
      pdfjsPromise = undefined;
    });
  }
  return pdfjsPromise;
}

/**
 * pdfjs 6's display build evaluates `new DOMMatrix()` at MODULE SCOPE (a
 * rendering constant), so importing it under Node throws `ReferenceError`
 * unless something has defined the global; and it warns at import when
 * `Path2D` is missing. pdfjs would polyfill both from its optional native
 * `@napi-rs/canvas` — which is exactly the dependency ADR 0038 §3 excludes,
 * because the packaged app ships no node_modules and could never have loaded
 * it: with canvas present in dev only, PDF attach would have worked on every
 * developer machine and thrown in every installed copy.
 *
 * Text extraction never touches a matrix or a path; `getTextContent` runs in
 * the worker half. So the stubs are deliberately inert: they exist to let the
 * module evaluate. If a rendering path is ever added here, this is the first
 * thing to replace — a method call on either will throw, be caught, and
 * surface as `parse_error`, not as wrong output. Installed only when absent,
 * so a real DOM (a jsdom test, a renderer) is never shadowed.
 */
/**
 * pdfjs also `require`s `@napi-rs/canvas` at MODULE SCOPE under Node and
 * `console.warn`s when it is absent — synchronously, during evaluation, so
 * `setVerbosityLevel` (which lives inside the module) cannot run first. The
 * absence is the packaged app's designed state (§3 above), so the line is
 * noise that reads as an error in the launch log (owner 2026-09-03, a second
 * machine). For the span of the import only, that one known line is dropped;
 * every other warning still reaches the console, and the original `warn` is
 * restored whether the import resolves or throws.
 */
const CANVAS_WARNING =
  /Cannot (load "@napi-rs\/canvas" package|polyfill `(DOMMatrix|Path2D)`)/;

async function withoutCanvasWarning<T>(load: () => Promise<T>): Promise<T> {
  const original = console.warn;
  console.warn = (...args: unknown[]): void => {
    if (typeof args[0] === "string" && CANVAS_WARNING.test(args[0])) return;
    original.apply(console, args);
  };
  try {
    return await load();
  } finally {
    console.warn = original;
  }
}

function installRenderingGlobalStubs(): void {
  const g = globalThis as { DOMMatrix?: unknown; Path2D?: unknown };
  // A bare class: JS constructors accept (and ignore) any arguments, so the
  // init value every pdfjs call site passes is simply dropped.
  if (g.DOMMatrix === undefined) g.DOMMatrix = class DOMMatrixStub {};
  if (g.Path2D === undefined) g.Path2D = class Path2DStub {};
}

async function extractPdfText(
  bytes: Uint8Array,
  opts: ExtractOptions,
): Promise<ExtractedDocument> {
  const maxPages = opts.maxPages ?? MAX_PDF_PAGES;
  const lang = opts.lang ?? "zh";
  // The engine load sits INSIDE the try: the ingest's contract is never to
  // throw (a throw is a file that vanished without a trace), so a failed
  // import must come back as a stated failure like any other.
  let task: ReturnType<PdfJs["getDocument"]> | undefined;
  try {
    const pdfjs = await loadPdfJs();
    // Own copy: pdfjs may transfer/detach the buffer it is handed, and the
    // caller still needs the original bytes for the content hash.
    const data = new Uint8Array(bytes);
    task = pdfjs.getDocument({
      data,
      // Text only. No font faces and no system font lookup — what a renderer
      // wants and an extractor does not.
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
      // The picture search's decode ceiling (2026-10-01): an image above it is
      // dropped from the operator list before pdfjs decodes it — the one
      // lever that spares the main process a scan's page images. Only the
      // operator list reads this; text extraction never decodes an image.
      ...(opts.pictures === true
        ? { maxImageSize: MAX_PICTURE_DECODE_PIXELS }
        : {}),
    });
    const doc = await task.promise;
    const pages = doc.numPages;
    if (pages > maxPages) return { ok: false, reason: "too_many_pages", pages };
    // Every page opens with its marker line (2026-08-23); pages are separated
    // by a blank line as before, so paragraph spacing reads the same and the
    // marker sits in its own visual gap. `pageLine[p]` is the marker's
    // 1-based line — the bookmark outline below cites it.
    const out: string[] = [];
    const pageLine: number[] = [];
    let nextLine = 1;
    let body = 0;
    const pictures: PdfPicture[] = [];
    const scan = opts.pictures === true ? startPictureScan() : undefined;
    // The pending row's progress (2026-10-01): display only, so a listener
    // that throws costs nothing here.
    const onPage = (done: number): void => {
      try {
        opts.onPage?.(done, pages);
      } catch {
        // A display hook failing is not an extraction failing.
      }
    };
    onPage(0);
    for (let p = 1; p <= pages; p += 1) {
      // Back to the event loop between pages. pdfjs runs here on its
      // in-process "fake worker", whose message port dispatches through
      // `Promise.then` alone (LoopbackPort, pdfjs 6.2) — so every `await`
      // below yields a MICROtask and the whole document parsed as one
      // uninterrupted turn of the loop. In the desktop app that loop is the
      // main thread: a few hundred pages froze the window, its drag region
      // and every IPC for the length of the parse (perf audit 2026-09-20).
      if (p > 1) await new Promise<void>((next) => setImmediate(next));
      const page = await doc.getPage(p);
      try {
        const content = await page.getTextContent();
        const lines = textLinesOf(content.items);
        let pageText = lines.map((l) => l.text).join("\n");
        body += pageText.trim().length;
        // Pictures are searched for only once the document has shown text:
        // a scan (pictures and no text layer at all) stays `empty` below, and
        // decoding its page images first would only delay that answer.
        if (scan !== undefined && body > 0 && pictureScanOpen(scan, p)) {
          const found = await collectPagePictures(page, pdfjs, scan, {
            page: p,
            pageHasText: pageText.trim().length > 0,
          });
          if (found.length > 0) {
            const numbered = found.map((picture, k) => ({
              id: pictures.length + k + 1,
              page: p,
              index: k + 1,
              png: picture.png,
              bottom: picture.bottom,
            }));
            for (const { id, page: onPage, index, png } of numbered) {
              pictures.push({ id, page: onPage, index, png });
            }
            pageText = slotPictures(lines, numbered).join("\n");
          }
        }
        pageLine[p] = nextLine;
        const chunk = `${pageMarkerLine(p, lang)}\n${pageText}`;
        out.push(chunk);
        // The chunk's own lines plus the blank separator before the next.
        nextLine += chunk.split("\n").length + 1;
      } finally {
        page.cleanup();
      }
      onPage(p);
    }
    // "Empty" is judged on the document's OWN text: a scan carries no text
    // and the markers alone must not turn it into a stored file of headings
    // over nothing (ADR 0038 §4's scanned-PDF rule). Pictures do not lift it
    // (2026-09-30): reading whole scanned pages is OCR, a feature of its own.
    if (body === 0) return { ok: false, reason: "empty", pages };
    const text = out.join("\n\n");
    const outline = await pdfOutline(doc, pageLine);
    return {
      ok: true,
      text,
      pages,
      ...(outline.length > 0 ? { outline } : {}),
      ...(pictures.length > 0 ? { pictures } : {}),
    };
  } catch (err) {
    // pdfjs raises a distinct exception for a password-protected file; the
    // rest (InvalidPDF, malformed xref, truncated stream) is "could not parse".
    if (isNamedError(err, "PasswordException")) {
      return { ok: false, reason: "encrypted" };
    }
    return { ok: false, reason: "parse_error" };
  } finally {
    // Frees the fake worker's document state; without it each attach leaks
    // the parsed object graph for the process lifetime.
    if (task !== undefined) await task.destroy().catch(() => undefined);
  }
}

type PdfDocument = Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>;

/**
 * The PDF's own bookmark tree, flattened to OutlineEntry[] with each node
 * resolved to the page it points at and that page's marker line.
 *
 * Resolution follows the spec's two dest shapes: a NAMED destination (string
 * → `getDestination`) or an explicit array whose first element is a page
 * reference (→ `getPageIndex`) or, in some producers' files, a bare page
 * index. A node whose dest cannot be resolved keeps its title with no page —
 * the heading still exists, and a reader can grep it — and any pdfjs error
 * in the walk yields the entries gathered so far rather than failing the
 * extraction: the text is the attachment, the outline is a convenience.
 */
async function pdfOutline(
  doc: PdfDocument,
  pageLine: readonly number[],
): Promise<OutlineEntry[]> {
  const entries: OutlineEntry[] = [];
  try {
    const tree = await doc.getOutline();
    if (tree === null || tree === undefined) return entries;
    type Node = { title?: unknown; dest?: unknown; items?: unknown };
    const visit = async (nodes: unknown, level: number): Promise<void> => {
      if (!Array.isArray(nodes) || level > MAX_OUTLINE_DEPTH) return;
      for (const raw of nodes) {
        if (entries.length >= MAX_OUTLINE_ENTRIES) return;
        const node = raw as Node;
        const title = cleanOutlineTitle(node.title);
        if (title.length === 0) continue;
        const page = await pageOfDest(doc, node.dest);
        const line = page !== undefined ? pageLine[page] : undefined;
        entries.push({
          level,
          title,
          ...(page !== undefined ? { page } : {}),
          // A bookmark without a resolvable page still names a heading; cite
          // the document's first line so the entry stays well-formed.
          line: line ?? 1,
        });
        await visit(node.items, level + 1);
      }
    };
    await visit(tree, 1);
  } catch {
    // Outline is best-effort by contract (see above).
  }
  return entries;
}

async function pageOfDest(
  doc: PdfDocument,
  dest: unknown,
): Promise<number | undefined> {
  try {
    const explicit =
      typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return undefined;
    const first: unknown = explicit[0];
    if (typeof first === "number" && Number.isInteger(first) && first >= 0) {
      return first + 1;
    }
    if (typeof first === "object" && first !== null) {
      const index = await doc.getPageIndex(
        first as { num: number; gen: number },
      );
      return Number.isInteger(index) && index >= 0 ? index + 1 : undefined;
    }
  } catch {
    // Unresolvable dest — see pdfOutline.
  }
  return undefined;
}

/** pdfjs hands back a flat item list per page; `hasEOL` marks where the
 *  layout engine saw a line end, and it emits explicit whitespace items for
 *  gaps, so joining `str`s and breaking on `hasEOL` reproduces reading order
 *  well enough for a text file. Each line also keeps the baseline of its first
 *  visible item (the y of the item's transform) — what places a picture
 *  between lines (`slotPictures`); a whitespace-only line has none. */
function textLinesOf(items: ReadonlyArray<unknown>): BaselinedLine[] {
  const lines: BaselinedLine[] = [];
  let line = "";
  let baseline: number | undefined;
  for (const item of items) {
    // The list mixes TextItem with marked-content markers (no `str`).
    if (typeof item !== "object" || item === null || !("str" in item)) continue;
    const { str, hasEOL, transform } = item as {
      str: unknown;
      hasEOL?: unknown;
      transform?: unknown;
    };
    if (typeof str !== "string") continue;
    if (
      baseline === undefined &&
      str.trim() !== "" &&
      Array.isArray(transform)
    ) {
      const y: unknown = transform[5];
      if (typeof y === "number") baseline = y;
    }
    line += str;
    if (hasEOL === true) {
      lines.push({ text: line, baseline });
      line = "";
      baseline = undefined;
    }
  }
  if (line.length > 0) lines.push({ text: line, baseline });
  return lines;
}

function isNamedError(err: unknown, name: string): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name?: unknown }).name === name
  );
}
