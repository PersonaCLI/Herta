import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TerminalRecord, TerminalRecordBlock } from "@herta/core";
import { afterEach, describe, expect, it } from "vitest";
import { attachmentDirFor, type ImageCaptioner } from "./attachments.js";
import { SessionAttachments } from "./session-attachments.js";
import { makePdf } from "./testing/document-fixtures.js";
import { makePng } from "./testing/image-fixtures.js";
import { removeTmpDir } from "./testing/tmp-workspace.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await removeTmpDir(d);
});

/** A one-page handout with one picture under (a). */
function handout(shade: number): Buffer {
  return makePdf([["Question 1.", "(a)", "(b)"]], {
    lineGap: 60,
    pictures: [
      [
        {
          at: [72, 610, 120, 40],
          width: 12,
          height: 10,
          kind: "rgb",
          data: new Uint8Array(12 * 10 * 3).fill(shade),
        },
      ],
    ],
  });
}

describe("SessionAttachments — progress while a batch is read (2026-10-01)", () => {
  it("reports each file in order: its pages, its transcripts as each finishes, then done — and a throwing listener costs nothing", async () => {
    const ws = mkdtempSync(join(tmpdir(), "herta-attach-progress-"));
    const src = mkdtempSync(join(tmpdir(), "herta-attach-progress-src-"));
    dirs.push(ws, src);
    const record: TerminalRecordBlock[] = [];
    const attachments = new SessionAttachments({
      sessionId: "s1",
      lang: "zh",
      wsHolder: { current: ws },
      captionImage: async () => "\\mathbf{w}",
      turnInFlight: () => false,
      driver: {
        getRecord: () => record as TerminalRecord,
        appendSystemBlock: (b: TerminalRecordBlock) => {
          record.push(b);
        },
        replaceBlockAt: (i: number, b: TerminalRecordBlock) => {
          record[i] = b;
        },
      } as never,
      onAppended: () => {},
      onReplaced: () => {},
    });
    writeFileSync(join(src, "handout.pdf"), handout(30));
    writeFileSync(join(src, "notes.md"), "# notes\n");
    const seen: string[] = [];
    const r = await attachments.attachFiles(
      [join(src, "handout.pdf"), join(src, "notes.md")],
      (p) => {
        seen.push(`${p.index}:${p.stage}:${p.done}/${p.total}`);
        throw new Error("a broken listener");
      },
    );
    expect(r.ok).toBe(true);
    expect(record).toHaveLength(2);
    expect(seen).toEqual([
      "0:pages:0/0", // the file is being read now
      "0:pages:0/1", // the PDF opened: one page
      "0:pages:1/1",
      "0:transcripts:0/1",
      "0:transcripts:1/1",
      "0:done:0/0",
      "1:pages:0/0", // the second file's turn
      "1:done:0/0",
    ]);
  });
});

describe("SessionAttachments — the PDF-picture switch (2026-10-01)", () => {
  it("reads the user's switch at EACH attach: off sends nothing to the instrument, on transcribes", async () => {
    const ws = mkdtempSync(join(tmpdir(), "herta-attach-switch-"));
    const src = mkdtempSync(join(tmpdir(), "herta-attach-switch-src-"));
    dirs.push(ws, src);
    const calls: unknown[] = [];
    const caption: ImageCaptioner = async (req) => {
      calls.push(req);
      return "\\mathbf{w}";
    };
    let enabled = false;
    const record: TerminalRecordBlock[] = [];
    const attachments = new SessionAttachments({
      sessionId: "s1",
      lang: "zh",
      wsHolder: { current: ws },
      captionImage: caption,
      transcribePdfPictures: () => enabled,
      turnInFlight: () => false,
      driver: {
        getRecord: () => record as TerminalRecord,
        appendSystemBlock: (b: TerminalRecordBlock) => {
          record.push(b);
        },
        replaceBlockAt: (i: number, b: TerminalRecordBlock) => {
          record[i] = b;
        },
      } as never,
      onAppended: () => {},
      onReplaced: () => {},
    });
    const storedText = (rel: string): string =>
      readFileSync(join(ws, ...rel.split("/")), "utf8");

    writeFileSync(join(src, "off.pdf"), handout(10));
    const off = await attachments.attachFiles([join(src, "off.pdf")]);
    if (!off.ok) throw new Error(off.reason);
    expect(calls).toHaveLength(0);
    expect(storedText(off.files[0]?.path ?? "")).toContain(
      "（未转写，可用 view_image 查看原图）",
    );

    enabled = true; // the switch flipped in Settings — no new session needed
    writeFileSync(join(src, "on.pdf"), handout(20));
    const on = await attachments.attachFiles([join(src, "on.pdf")]);
    if (!on.ok) throw new Error(on.reason);
    expect(calls).toHaveLength(1);
    expect(storedText(on.files[0]?.path ?? "")).toContain(
      "自动转写：\\mathbf{w}",
    );
  });
});

describe("SessionAttachments — a removal whose record write fails (review 2026-12-09)", () => {
  it("throws, and the blocks marked before it still reach the renderer", async () => {
    const ws = mkdtempSync(join(tmpdir(), "herta-attach-remove-"));
    dirs.push(ws);
    const path = `${attachmentDirFor("s1")}/notes.md`;
    const doc = (): TerminalRecordBlock => ({
      kind: "system",
      label: "系统",
      body: "附件 notes.md",
      digest: {
        kind: "attachment",
        name: "notes.md",
        path,
        lines: 1,
        chars: 8,
      },
    });
    const record: TerminalRecordBlock[] = [doc(), doc()];
    let writes = 0;
    let resynced = 0;
    const attachments = new SessionAttachments({
      sessionId: "s1",
      lang: "zh",
      wsHolder: { current: ws },
      captionImage: null,
      turnInFlight: () => false,
      driver: {
        getRecord: () => record as TerminalRecord,
        appendSystemBlock: () => {},
        replaceBlockAt: (i: number, b: TerminalRecordBlock) => {
          writes += 1;
          if (writes === 2) throw new Error("EPERM: operation not permitted");
          record[i] = b;
        },
      } as never,
      onAppended: () => {},
      onReplaced: () => {
        resynced += 1;
      },
    });
    await expect(attachments.removeAttachment(path)).rejects.toThrow("EPERM");
    expect(resynced).toBe(1);
    expect(record[0]?.kind === "system" && record[0].body).toContain("已移除");
    expect(record[1]?.kind === "system" && record[1].body).toBe(
      "附件 notes.md",
    );
  });
});

describe("SessionAttachments — what the composer is handed (ADR 0048 amendment 2026-12-29)", () => {
  function setup() {
    const ws = mkdtempSync(join(tmpdir(), "herta-stage-"));
    const src = mkdtempSync(join(tmpdir(), "herta-stage-src-"));
    dirs.push(ws, src);
    const attachments = new SessionAttachments({
      sessionId: "s1",
      lang: "zh",
      wsHolder: { current: ws },
      captionImage: null,
      turnInFlight: () => false,
      driver: {} as never,
      onAppended: () => {},
      onReplaced: () => {},
    });
    const file = (name: string, content: string | Buffer) => {
      writeFileSync(join(src, name), content);
      return { path: join(src, name) };
    };
    const files = (n: number, ext: string, content: string | Buffer) =>
      Array.from({ length: n }, (_, i) => file(`f${i}.${ext}`, content));
    const stored = join(ws, ".herta", "attachments", "s1");
    return { attachments, file, files, stored };
  }

  it("counts pictures alone against the five, and keeps the documents' own ten", async () => {
    const { attachments, file, files, stored } = setup();
    const docs = files(6, "md", "# notes\n");
    // Six documents were refused as more than five pictures.
    const six = await attachments.stageImages(docs);
    expect(six).toEqual({
      ok: true,
      staged: [],
      rejected: docs.map((_, i) => ({ name: `f${i}.md`, reason: "not_image" })),
    });
    expect(existsSync(stored)).toBe(false);

    const png = file("shot.png", makePng(4, 4));
    const mixed = await attachments.stageImages([...docs, png]);
    if (!mixed.ok) throw new Error(mixed.reason);
    expect(mixed.staged.map((s) => s.name)).toEqual(["shot.png"]);
    expect(mixed.rejected).toHaveLength(6);

    // Eleven would be refused by the attach that follows: the picture beside
    // them is not left waiting.
    const eleven = await attachments.stageImages([
      ...files(11, "txt", "x\n"),
      file("other.png", makePng(5, 4)),
    ]);
    expect(eleven).toEqual({ ok: false, reason: "too_many" });
    expect(attachments.stagedImageList).toHaveLength(1);

    // Four more fit beside the one that waits; five do not.
    const pics = files(5, "png", makePng(6, 4));
    expect(await attachments.stageImages([...docs, ...pics])).toEqual({
      ok: false,
      reason: "too_many_images",
    });
    expect((await attachments.stageImages(pics.slice(1))).ok).toBe(true);
    expect(readdirSync(stored)).toHaveLength(5);
  });

  it("tells a document over 64 MB from a picture over it, reading neither whole", async () => {
    const { attachments, file, stored } = setup();
    const over = 64 * 1024 * 1024 + 1;
    const doc = file("scan.pdf", "%PDF-1.7\n");
    const picture = file("wall.png", makePng(4, 4));
    truncateSync(doc.path, over);
    truncateSync(picture.path, over);
    const r = await attachments.stageImages([doc, picture]);
    // The document goes on to the attach, whose row says it was too large.
    expect(r).toEqual({
      ok: true,
      staged: [],
      rejected: [
        { name: "scan.pdf", reason: "not_image" },
        { name: "wall.png", reason: "too_large" },
      ],
    });
    expect(existsSync(stored)).toBe(false);
  });

  it("does not open a file named like a credential, and says so of one it cannot read", async () => {
    const { attachments, file } = setup();
    const r = await attachments.stageImages([
      file("id_rsa", makePng(4, 4)),
      { path: join(tmpdir(), "herta-not-there.png") },
    ]);
    expect(r).toMatchObject({
      ok: true,
      rejected: [
        { name: "id_rsa", reason: "denied" },
        { name: "herta-not-there.png", reason: "read_error" },
      ],
    });
  });
});
