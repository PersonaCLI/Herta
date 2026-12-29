import { randomBytes } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  hasPart,
  openZip,
  PartTooLargeError,
  partPieces,
  partText,
  partTextPieces,
} from "./zip.js";

const MB = 1024 * 1024;

describe("openZip", () => {
  it("finds a part whatever the case of its name, and says when there is none", () => {
    const zip = openZip(zipSync({ "Word/Document.xml": strToU8("<a/>") }));
    expect(hasPart(zip, "word/document.xml")).toBe(true);
    expect(partText(zip, "WORD/document.xml", MB)).toBe("<a/>");
    expect(partText(zip, "word/styles.xml", MB)).toBeNull();
  });

  it("reads a stored part as well as a deflated one", () => {
    const text = "表格".repeat(100_000);
    for (const level of [0, 6] as const) {
      const zip = openZip(zipSync({ "a.xml": strToU8(text) }, { level }));
      expect(partText(zip, "a.xml", MB)).toBe(text);
    }
  });

  it("reads an archive behind a comment, and one inside a larger buffer", () => {
    const bytes = zipSync({ "a.xml": strToU8("x") }, { comment: "made by" });
    const held = new Uint8Array(bytes.length + 20).fill(7);
    held.set(bytes, 10);
    const view = held.subarray(10, 10 + bytes.length);
    expect(partText(openZip(view), "a.xml", MB)).toBe("x");
  });

  it("throws for bytes that are not a whole ZIP", () => {
    const bytes = zipSync({ "a.xml": strToU8("x".repeat(5000)) });
    expect(() => openZip(new Uint8Array(0))).toThrow();
    expect(() => openZip(bytes.subarray(0, bytes.length - 30))).toThrow();
  });
});

describe("a part, a piece at a time", () => {
  it("comes in many pieces, so a reader may stop early, and no character is cut in two", () => {
    // Text that does not compress, so the part spans many pieces.
    const text = Array.from({ length: 40_000 }, () =>
      String.fromCodePoint(0x4e00 + (randomBytes(2).readUInt16LE() % 20_000)),
    ).join("");
    const zip = openZip(zipSync({ "a.xml": strToU8(text) }));
    const pieces = [...partTextPieces(zip, "a.xml", MB)];
    expect(pieces.length).toBeGreaterThan(3);
    expect(pieces.join("")).toBe(text);
  });

  it("stops at the bound by what comes out, whatever size the archive claims", () => {
    const bytes = zipSync({ "a.xml": new Uint8Array(4 * MB) });
    // The directory's own claim: 10 bytes.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    for (let i = 0; i < bytes.length - 4; i += 1) {
      if (view.getUint32(i, true) === 0x02014b50) {
        view.setUint32(i + 24, 10, true);
        break;
      }
    }
    const read = (): number => {
      let n = 0;
      for (const p of partPieces(openZip(bytes), "a.xml", MB)) n += p.length;
      return n;
    };
    expect(read).toThrow(PartTooLargeError);
  });

  it("a UTF-16 part is read by its byte-order mark", () => {
    const xml = "<a>表</a>";
    const utf16 = Buffer.from(`\ufeff${xml}`, "utf16le");
    const zip = openZip(zipSync({ "a.xml": new Uint8Array(utf16) }));
    expect(partText(zip, "a.xml", MB)).toBe(xml);
  });

  it("a damaged part throws", () => {
    const bytes = zipSync({ "a.xml": strToU8("x".repeat(5000)) });
    bytes[0] = 0;
    expect(() => partText(openZip(bytes), "a.xml", MB)).toThrow();
  });
});
