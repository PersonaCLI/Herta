/**
 * The user-only replay 板砖 receives as task context (ADR 0025 slice 2,
 * ADR 0033/0038 for attachments): the newest message kept whole, older
 * ones under a message and char cap. Split out of backend-bridge.ts on
 * 2026-09-11 (the post-0.1.5 refactor pass); bodies moved unchanged.
 */
import {
  type DocumentFormat,
  iconvNameOf,
  type TerminalRecord,
} from "@herta/core";
import type { PromptLang } from "./prompt-lang.js";

/** Caps for the user-message replay (ADR 0025 slice 2). Before these, the
 *  backend received EVERY user block in the session — the one unbounded
 *  context-growth vector on the input side (workingHistory and
 *  recentDialogue were already tightly capped). The newest message is the
 *  task and is always kept whole regardless of the char cap. */
const USER_HISTORY_MAX_MESSAGES = 24;
const USER_HISTORY_MAX_CHARS = 16_000;

export interface ExtractedUserMessages {
  readonly messages: ReadonlyArray<{ text: string }>;
  /** How many older user messages the caps elided (0 = complete replay). */
  readonly omitted: number;
}

/** A document's format, as 板砖 is told it. */
const FORMAT_NAMES: Readonly<
  Record<PromptLang, Readonly<Record<DocumentFormat, string>>>
> = {
  zh: {
    pdf: "PDF",
    docx: "Word 文档",
    xlsx: "Excel 表格",
    pptx: "PPT 演示文稿",
  },
  en: {
    pdf: "PDF",
    docx: "Word document",
    xlsx: "Excel workbook",
    pptx: "PowerPoint presentation",
  },
};

/**
 * Harness-authored line telling 板砖 that a document arrived and where it is
 * (ADR 0033). Localized like the rest of the backend's own prose (ADR 0016);
 * the filename and path are data and stay verbatim in both.
 *
 * Its shape follows what is on disk, because that is what 板砖 can act on: a
 * readable file it should open, a stored file no excerpt was taken from that
 * it can still search (binary / oversized), a document of which only the
 * original is there, and a file that never landed at all.
 *
 * A document (ADR 0038) is named as such, with its page or sheet count, and
 * the line says the path holds EXTRACTED TEXT — otherwise a `.pdf.txt` path
 * beside a `report.pdf` name reads as a puzzle. It names the original beside
 * it (amendment 2026-12-29): a document nothing could be read from used to be
 * called "not stored", so 板砖 told its owner to send again a file that was
 * there, and a request to change the file itself had nothing to work on. The
 * shapes without a text carry the specific reason (scanned, encrypted, over
 * the page cap) so 板砖 can say what to do rather than diagnosing a read
 * failure.
 */
export function attachmentTaskLine(
  d: {
    name: string;
    path: string;
    source?: string;
    unreadable?: string;
    format?: DocumentFormat;
    encoding?: string;
    lossy?: true;
    pages?: number;
    sheets?: number;
    pageMarker?: string;
    outline?: { path: string; entries: number };
  },
  lang: PromptLang,
): string {
  const en = lang === "en";
  const countNote =
    d.pages !== undefined
      ? en
        ? `, ${d.pages} pages`
        : `，${d.pages} 页`
      : d.sheets !== undefined
        ? en
          ? `, ${d.sheets} ${d.sheets === 1 ? "sheet" : "sheets"}`
          : `，${d.sheets} 个工作表`
        : "";
  // "(PDF, 12 pages)" / "（PDF，12 页）" — empty for a plain text file.
  const docNote =
    d.format !== undefined
      ? en
        ? ` (${FORMAT_NAMES.en[d.format]}${countNote})`
        : `（${FORMAT_NAMES.zh[d.format]}${countNote}）`
      : "";
  if (d.unreadable === "removed") {
    // Withdrawn on purpose. 板砖 must neither look for the file nor treat its
    // absence as a fault — and must not act on a document the user took back.
    return en
      ? `[attachment] The Trailblazer provided a file (${d.name}) and then WITHDREW it. It is gone from disk — do not look for it, and do not act on its contents.`
      : `〔附件〕开拓者曾提供文件（${d.name}），随后又撤回了它。文件已从磁盘删除——不要去找它，也不要再依据它的内容行事。`;
  }
  if (d.unreadable === "denied") {
    // Refused, not broken — 板砖 must not diagnose a "read failure" on a file
    // the harness rejected on purpose, and must not go looking for it.
    return en
      ? `[attachment] The Trailblazer tried to provide a file (${d.name}) but the harness refused it: credential-shaped files are never ingested. It is NOT on disk — do not look for it.`
      : `〔附件〕开拓者尝试提供文件（${d.name}），但框架拒收了它——密钥/凭据形状的文件一律不收。文件不在磁盘上——不要去找它。`;
  }
  // A stored path is WORKSPACE-RELATIVE, and the line says so: in the
  // large-document lab (2026-08-23) the actor re-spelled the citation as
  // `~/.herta/attachments/…` in her dispatch and the backend spent four
  // commands (one a `find /`) on a home directory that holds no such thing.
  const placed = (path: string): string =>
    en
      ? `${path} (relative to the workspace root)`
      : `${path}（相对工作区根目录）`;
  if (d.path.length === 0) {
    const document = d.format !== undefined || d.source !== undefined;
    const why = documentFailureReason(d, en);
    if (d.source !== undefined) {
      // No password, no text: a program would fail the same way.
      const next =
        d.unreadable === "encrypted"
          ? en
            ? "It cannot be read without its password: if the task needs what is in it, ask the Trailblazer for a copy without one."
            : "没有密码读不出内容：任务需要它的内容时，请开拓者提供未加密的版本。"
          : en
            ? "If the task needs what is in it, convert or read it with a program this machine has; if there is none, say so."
            : "任务需要它的内容时，用本机已有的程序转换或读取它；没有这样的程序就如实说明。";
      return en
        ? `[attachment] The Trailblazer provided a document: ${d.name}${docNote}. There is no text of it: ${why}. The file itself is at ${placed(d.source)}. ${next}`
        : `〔附件〕开拓者提供了文档：${d.name}${docNote}。框架没有取得正文：${why}。文件本身存于 ${placed(d.source)}。${next}`;
    }
    if (document) {
      // A document that never made it to disk, with the reason the user can
      // act on. `read_error` here is a parse failure, not an I/O one.
      return en
        ? `[attachment] The Trailblazer tried to provide a document (${d.name}${docNote}) but ${why}. Nothing was stored — do not look for it.`
        : `〔附件〕开拓者尝试提供文档（${d.name}${docNote}），但${why}。未存盘——不要去找它。`;
    }
    if (d.unreadable === "too_large") {
      return en
        ? `[attachment] The Trailblazer tried to provide a file (${d.name}), but it is over the 64 MB an attachment may have and was not kept. It is NOT on disk — do not look for it. If the task needs it, ask the Trailblazer to put it in the workspace themselves.`
        : `〔附件〕开拓者尝试提供文件（${d.name}），但它超过附件 64 MB 的上限，没有保存。文件不在磁盘上——不要去找它。任务需要它时，请开拓者自行放进工作区。`;
    }
    return en
      ? `[attachment] The Trailblazer tried to provide a file (${d.name}) but it could not be read. It is NOT on disk — do not look for it.`
      : `〔附件〕开拓者尝试提供文件（${d.name}），但读取失败，文件不在磁盘上——不要去找它。`;
  }
  const where = placed(d.path);
  if (d.format !== undefined) {
    // Stored as extracted text. Say so, and say what "took no excerpt" means
    // for a document — over the char cap, still readable/searchable in full,
    // and long enough that locating first beats reading from the top.
    const noHead =
      d.unreadable !== undefined
        ? en
          ? " The harness took no head excerpt from it (the text is long); the full text is on disk — search for headings or keywords to locate what the task needs, then read that range. If the task needs the WHOLE document (a summary, an index, what it covers), call digest_document on the path once instead of reading it end to end."
          : "框架未取其开头（正文过长）；全文在磁盘上——先按标题或关键词检索定位，再分段读取需要的范围。若任务需要整份文档的内容（总结、索引、它讲了什么），对该路径调用一次 digest_document，不要从头读到尾。"
        : en
          ? " Read it with your file tools if the task needs it; for the whole document's content at once (a summary, an index), call digest_document on the path."
          : "任务需要时用文件工具自行读取；若需要整份文档的内容（总结、索引），对该路径调用 digest_document。";
    // The original, where it was kept. Everything under `.herta` is refused
    // to a write, so a change to it is a change to a copy; and the guard
    // counts a `cp`'s source as written (ADR 0064), so the line names the
    // way of making one that is not refused.
    const original =
      d.source !== undefined
        ? en
          ? ` The document itself is at ${d.source}, for what the text does not have (formulas, layout, charts, pictures); to change it, first make a copy in the workspace with \`cat <original> > <copy>\` (\`cp\` out of \`.herta\` is refused).`
          : `文档本身在 ${d.source}，用于文本里没有的内容（公式、版式、图表、图片）；要修改它，先用 \`cat 原件 > 副本\` 在工作区做一份副本（从 \`.herta\` 里 \`cp\` 会被拒绝）。`
        : "";
    // The navigation aids (2026-08-23): the exact marker shape the FILE
    // carries (from the digest, not the session language), and the outline
    // sidecar with its column legend. Both absent for records from before
    // they existed, so an old citation still reads as it did.
    const markerNote =
      d.pageMarker === undefined
        ? ""
        : d.format === "xlsx"
          ? en
            ? ` Each sheet begins with a line of the form \`${d.pageMarker}\`; every line under it is one row, from row 1 on, with a tab between two cells. Blank rows are kept, so a row's number is found by counting lines from there; a long run of them is a single line that names the rows it stands for, and the count goes on from those.`
            : ` 每个工作表以「${d.pageMarker}」一行起始，其下每行是表中的一行，从第 1 行起，单元格以制表符分隔。空行保留，从起始行往下数即得行号；连续很多行为空时只写成一行，注明是第几行到第几行，之后接着往下数。`
          : en
            ? ` Each page of the text begins with a line of the form \`${d.pageMarker}\`, so \`grep -n\` for that prefix is a page→line map and a cite of that line is a page cite.`
            : ` 正文每页以「${d.pageMarker}」一行起始：按该前缀 \`grep -n\` 即得页码→行号表，引用该行即引用页码。`;
    const outlineNote =
      d.outline === undefined
        ? ""
        : d.format === "xlsx"
          ? en
            ? ` The list of its sheets, one per line as \`name (L<line>)\`, is at ${d.outline.path}; read it first to jump to the sheet the task needs.`
            : ` 工作表清单（每行形如「名称 (L行)」）存于 ${d.outline.path}——先读清单，再跳到任务需要的工作表。`
          : en
            ? ` Its outline (${d.outline.entries} entries — the document's own bookmarks/headings, one per line as \`title (p.<page> · L<line>)\`, nested by indent) is at ${d.outline.path}; read it first to jump to the part the task needs.`
            : ` 文档自带目录（${d.outline.entries} 条，来自书签/标题样式，每行形如「标题 (p.页 · L行)」，缩进表层级）存于 ${d.outline.path}——先读目录，再跳到任务需要的部分。`;
    const only =
      d.source !== undefined
        ? en
          ? "."
          : "。"
        : en
          ? ` — that path IS the document, as plain text; there is no separate ${d.format} file.`
          : `——该路径就是这份文档的文本版，没有另外的 ${d.format === "docx" ? "docx" : FORMAT_NAMES.zh[d.format]} 文件。`;
    return en
      ? `[attachment] The Trailblazer provided a document: ${d.name}${docNote}. The harness extracted its text to ${where}${only}${noHead}${original}${markerNote}${outlineNote}`
      : `〔附件〕开拓者提供了文档：${d.name}${docNote}。框架已将其正文提取为纯文本，存于 ${where}${only}${noHead}${original}${markerNote}${outlineNote}`;
  }
  // The stored copy is as it came, so a plain `grep` or `cat` of it finds
  // none of its Chinese (ADR 0033 amendment 2026-12-28).
  const encodingNote =
    d.lossy === true
      ? en
        ? " It is not valid UTF-8, and some of its text could not be read."
        : "该文件不是有效的 UTF-8，部分文字无法识别。"
      : d.encoding !== undefined
        ? en
          ? ` It is ${d.encoding}, not UTF-8: str_replace_editor's view shows it decoded, and in bash it has to be converted first (\`iconv -f ${iconvNameOf(d.encoding)} -t UTF-8\`).`
          : `该文件为 ${d.encoding} 编码，不是 UTF-8：str_replace_editor 的 view 会解码后显示；在 bash 中须先转换再检索（\`iconv -f ${iconvNameOf(d.encoding)} -t UTF-8\`）。`
        : "";
  if (d.unreadable !== undefined) {
    return en
      ? `[attachment] The Trailblazer provided a file: ${d.name} — at ${where}. The harness took no excerpt from it (${d.unreadable}); it is on disk and you may still search it.${encodingNote}`
      : `〔附件〕开拓者提供了文件：${d.name}，位于 ${where}。框架未从中取正文（${d.unreadable}）；文件在磁盘上，仍可检索。${encodingNote}`;
  }
  return en
    ? `[attachment] The Trailblazer provided a file: ${d.name} — at ${where}. Read it with your file tools if the task needs it.${encodingNote}`
    : `〔附件〕开拓者提供了文件：${d.name}，位于 ${where}。任务需要时用文件工具自行读取。${encodingNote}`;
}

/** Why a document (ADR 0038) gave no text, in words 板砖 can relay. */
function documentFailureReason(
  d: { unreadable?: string; format?: DocumentFormat; pages?: number },
  en: boolean,
): string {
  switch (d.unreadable) {
    case "empty":
      if (d.format === "pdf") {
        return en
          ? "no text could be extracted (it is probably a scanned or image-only file)"
          : "未提取到文本（很可能是扫描件或纯图片）";
      }
      return en
        ? "no text could be extracted (it is blank, or holds pictures only)"
        : "未提取到文本（内容为空，或只有图片）";
    case "encrypted":
      return en
        ? "it is password-protected and could not be opened"
        : "文档已加密，无法打开";
    case "unsupported":
      return en
        ? "its format is not one the harness reads"
        : "框架不支持读取这种格式";
    case "too_large":
      if (d.pages === undefined) {
        return en
          ? "it holds more text than the limit and was refused whole"
          : "内容超过上限，整份未提取";
      }
      return en
        ? "it exceeds the page limit and was refused whole"
        : "页数超过上限，整份未提取";
    default:
      return en ? "it could not be parsed" : "解析失败";
  }
}

/**
 * Build the backend's task context from the record.
 *
 * Named for user MESSAGES but no longer only that: attachment blocks are
 * folded in as harness-authored citation lines (ADR 0033). They have to be.
 * The backend receives task evidence exclusively through this function, and an
 * attachment is a `system` block — so filtering on `kind === "user"` alone
 * meant Herta could see a document her coprocessor had no way to find. That is
 * the failure mode this feature would otherwise ship with, silently: everything
 * looks right until 板砖 is asked to use the file.
 *
 * The head excerpt is deliberately NOT replayed. 板砖 has the path and four
 * tools that read; pre-feeding it content would pay for the same bytes twice
 * and cap what it can see at the head.
 *
 * The frame calls the newest message the task, so what was said during a run
 * since the message that opened the turn goes ahead of that message. It stays
 * in the replay as the Trailblazer's words, and a second dispatch in the turn
 * does not take an aside to Herta, or a steer the last run already took, for
 * its task (review 2026-11-05).
 */
export function extractUserMessages(
  record: TerminalRecord,
  lang: PromptLang = "zh",
): ExtractedUserMessages {
  const all: { text: string }[] = [];
  const duringRun: { text: string }[] = [];
  let opener = 0;
  for (const block of record) {
    // A 继续 block is the harness's own turn (ADR 0071 §1.4), not a task
    // the user set: it would enter every later dispatch as the user's
    // words (review 2026-09-30).
    if (block.kind === "user" && block.resume === true) continue;
    if (block.kind === "user") {
      if (block.duringRun === true || block.steer === true) {
        duringRun.push({ text: block.text });
        continue;
      }
      // An earlier turn's: they stay where they fell.
      all.push(...duringRun);
      duringRun.length = 0;
      opener = all.length;
      all.push({ text: block.text });
    } else if (block.kind === "system" && block.digest?.kind === "attachment") {
      // An attachment that could not be read is still worth naming: the task
      // may well BE "why can't you read this?", and silence would leave 板砖
      // inventing an answer about a file it was never told about.
      (duringRun.length > 0 ? duringRun : all).push({
        text: attachmentTaskLine(block.digest, lang),
      });
    }
  }
  all.splice(opener, 0, ...duringRun);
  // Keep from the newest backwards until either cap trips. The newest
  // message always survives whole — it IS the task.
  const kept: { text: string }[] = [];
  let chars = 0;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const m = all[i];
    if (m === undefined) continue;
    if (kept.length > 0) {
      if (kept.length >= USER_HISTORY_MAX_MESSAGES) break;
      if (chars + m.text.length > USER_HISTORY_MAX_CHARS) break;
    }
    kept.push(m);
    chars += m.text.length;
  }
  kept.reverse();
  return { messages: kept, omitted: all.length - kept.length };
}
