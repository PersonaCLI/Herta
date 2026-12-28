import { afterEach, describe, expect, it } from "vitest";
import { setConsoleLegacyEncodingForTest } from "./console-decode.js";
import { decodeFileText, looksBinary, notUtf8Note } from "./text-sniff.js";

const b64 = (s: string): Buffer => Buffer.from(s, "base64");
/** Real files, each written in its own encoding. */
const GBK = b64(
  "tdrI/by+tsjP+srbu+PX3ArQzbrFLLWlvNsssbjXogpBMSwxMjAs0tG3orv1Cg==",
);
const GBK_ONE_WORD = b64("W2FwcF0KbmFtZT3K/b7dCnBhdGg9QzpcZGF0YQo=");
const BIG5 = b64(
  "ssSkVKl1q9e+ULDit0rBYAqrrLi5LLPmu/kss8a1+QpBMSwxMjAspHelWLNmCg==",
);
const SHIFT_JIS = b64(
  "keaOT45slLyK+oLMlISP44LcgsaC3wqMXpTULJJQib8slPWNbApBMSwxMjAslK2Rl43Pgt0K",
);
const EUC_KR = b64(
  "M7rQseIgxse4xSC/5L7gCrjwtagstNywoSy68bDtCkExLDEyMCy56LzbIL/Pt+EK",
);
const CYRILLIC = b64(
  "0eLu5OrgIO/w7uTg5iDn4CDy8OXy6Okg6uLg8PLg6wpBMSwxMjAs7vLv8ODi6+Xt7go=",
);
const FRENCH = b64(
  "UulzdW3pIGRlcyB2ZW50ZXMKbW9k6GxlLHByaXgKQTEsMTIwLGV4cOlkaekg4CBPcmzpYW5zCg==",
);
const GERMAN = b64(
  "U3RyYd9lLCBHcvbfZSwgRnXfZ+RuZ2Vy/GJlcmfkbmdlIGb8ciBkaWUgTfxsbGFiZnVocgo=",
);

/** The same words of one meeting, as a Taiwanese machine writes them and as
 *  a Chinese one does. */
const TRADITIONAL =
  "會議於上午九點開始，由王經理主持。首先通報了上月的銷售情況：我們這個地區完成計劃的百分之九十二，南部略有下降。隨後討論了新產品的上線時間，大家認為測試還不夠充分。\n";
const TRADITIONAL_BIG5 = b64(
  "t3zEs6nzpFekyKRFwkm2falsoUGl0aT9uGeyeqVEq/mhQ626pf2zcbP4pEakV6Trqrq+ULDisaGqcKFHp9qtzLNvrdOmYbDPp7mmqK1wubqquqbKpMCkp6RFpFGkR6FBq26zobKkprOkVa2woUPASKvhsFG916RGt3Oyo6t+qrqkV711rsm2oaFBpGquYbt7rLC0+rjVwdmko7D3pVKkwKFDCg==",
);
const TRADITIONAL_GBK = b64(
  "lf7XaOy2yc/O577F/GPpX8q8o6zTyc31vZvA7db3s9aho8rXz8jNqIjzwcvJz9TCtcTkTsrbx+mbcqO6ztKCg99AgoC12IVezeqzydOLhJ21xLDZt9bWrr7Fyq62/qOsxM+yv8LU09DPwr21oaPrU+Hh05HVk8HL0MKuYca3tcTJz76AlXLpZ6OstPO80tVKnumcedSH34Cyu4nys+S31qGjCg==",
);
/** 朱镕基, whose second character has a low second half in GBK. */
const RARE_NAME = b64("1uzpRrv5Cg==");
/** 備註,已發貨 in Big5: too little to show what it is. */
const BIG5_SHORT = b64("s8a1+Sykd7Vvs2YK");
/** An English text from Word: the only bytes above ASCII are apostrophes. */
const APOSTROPHES = Buffer.from(
  "It\x92s fine, don\x92t ask. ".repeat(12),
  "latin1",
);

const TABLE = "第三季度销售汇总\n型号,单价,备注\nA1,120,已发货\n";
const utf16le = (text: string): Buffer =>
  Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
const utf16be = (text: string): Buffer =>
  Buffer.concat([
    Buffer.from([0xfe, 0xff]),
    Buffer.from(text, "utf16le").swap16(),
  ]);

/** The code page of the machine the file is read on. */
const on = (label: string | null): void =>
  setConsoleLegacyEncodingForTest(label);
afterEach(() => setConsoleLegacyEncodingForTest(undefined));

describe("decodeFileText — a file is read as what it is written in (ADR 0033 amendment 2026-12-28)", () => {
  it("a GBK file reads on every machine a Chinese reader may have: a Chinese Windows, an English or a Japanese one, one set to UTF-8, a Mac", () => {
    for (const machine of ["gb18030", "windows-1252", "shift_jis", null]) {
      on(machine);
      expect(decodeFileText(GBK), String(machine)).toEqual({
        text: TABLE,
        encoding: "GBK",
        lossy: false,
      });
      // One word of it in an English file is enough.
      expect(decodeFileText(GBK_ONE_WORD)?.text, String(machine)).toBe(
        "[app]\nname=数据\npath=C:\\data\n",
      );
    }
    // Where the machine has a page of its own for a language, a whole table
    // is enough and a word is not.
    for (const machine of ["big5", "windows-1251"]) {
      on(machine);
      expect(decodeFileText(GBK)?.text, machine).toBe(TABLE);
      expect(decodeFileText(GBK_ONE_WORD)?.encoding, machine).not.toBe("GBK");
    }
  });

  it("UTF-16 is text by its mark, whichever byte comes first, on any machine", () => {
    on("windows-1252");
    for (const bytes of [utf16le(TABLE), utf16be(TABLE)]) {
      expect(looksBinary(bytes)).toBe(false);
      expect(decodeFileText(bytes)).toEqual({
        text: TABLE,
        encoding: "UTF-16",
        lossy: false,
      });
    }
    // A log still being written: the last character is half there.
    const cutShort = utf16le(TABLE);
    expect(
      decodeFileText(cutShort.subarray(0, cutShort.length - 1))?.text,
    ).toBe(`${TABLE.slice(0, -1)}\uFFFD`);
  });

  it("a binary is still a binary, also one that opens like UTF-16", () => {
    expect(decodeFileText(Buffer.from([0x41, 0x00, 0x42]))).toBeNull();
    // UTF-32's mark is UTF-16's and a NUL character.
    expect(
      decodeFileText(Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0, 0])),
    ).toBeNull();
    expect(
      decodeFileText(Buffer.from([0xff, 0xfe, 0x01, 0x02, 0x00, 0x00, 0x03])),
    ).toBeNull();
  });

  it("UTF-8 is UTF-8, with or without its mark, and says nothing about itself", () => {
    on("gb18030");
    for (const mark of ["", "\uFEFF"]) {
      expect(decodeFileText(Buffer.from(mark + TABLE, "utf8"))).toEqual({
        text: TABLE,
        encoding: null,
        lossy: false,
      });
    }
  });

  it("a machine's own older files read there", () => {
    on("big5");
    expect(decodeFileText(BIG5)).toMatchObject({ encoding: "Big5" });
    expect(decodeFileText(BIG5)?.text).toContain("第三季度銷售彙總");
    on("shift_jis");
    expect(decodeFileText(SHIFT_JIS)).toMatchObject({ encoding: "Shift_JIS" });
    expect(decodeFileText(SHIFT_JIS)?.text).toContain("売上まとめ");
    on("euc-kr");
    // Korean has GBK's form: its own machine's page is asked first.
    expect(decodeFileText(EUC_KR)).toMatchObject({ encoding: "EUC-KR" });
    expect(decodeFileText(EUC_KR)?.text).toContain("판매");
    on("windows-1251");
    expect(decodeFileText(CYRILLIC)).toMatchObject({
      encoding: "Windows-1251",
    });
    on("windows-1252");
    expect(decodeFileText(FRENCH)).toMatchObject({ encoding: "Windows-1252" });
    expect(decodeFileText(FRENCH)?.text).toContain("expédié à Orléans");
    expect(decodeFileText(GERMAN)?.text).toContain("Straße, Größe");
  });

  it("a Traditional Chinese or a Japanese file shows what it is where the machine's page would take it for its own: a Chinese Windows most of all", () => {
    for (const machine of ["gb18030", "windows-1252", null]) {
      on(machine);
      for (const bytes of [BIG5, TRADITIONAL_BIG5]) {
        expect(decodeFileText(bytes), String(machine)).toMatchObject({
          encoding: "Big5",
          lossy: false,
        });
      }
      expect(decodeFileText(BIG5)?.text).toContain("第三季度銷售彙總");
      expect(decodeFileText(TRADITIONAL_BIG5)?.text).toBe(TRADITIONAL);
      expect(decodeFileText(SHIFT_JIS), String(machine)).toMatchObject({
        encoding: "Shift_JIS",
        lossy: false,
      });
      expect(decodeFileText(SHIFT_JIS)?.text).toContain("売上まとめ");
    }
  });

  it("on a Chinese machine, what GBK added to GB 2312 is still GBK: a text in traditional characters, a rare name alone", () => {
    on("gb18030");
    expect(decodeFileText(TRADITIONAL_GBK)).toEqual({
      text: TRADITIONAL,
      encoding: "GBK",
      lossy: false,
    });
    expect(decodeFileText(RARE_NAME)?.text).toBe("朱镕基\n");
  });

  it("curly apostrophes are not kana: an English text from Word stays one", () => {
    on("windows-1252");
    expect(decodeFileText(APOSTROPHES)).toMatchObject({
      encoding: "Windows-1252",
    });
    expect(decodeFileText(APOSTROPHES)?.text).toContain("It’s fine, don’t");
  });

  it("what nothing reads says so, and is never given a name: another language's file on this machine, and a Western one where GBK would take it", () => {
    on("windows-1252");
    for (const bytes of [BIG5_SHORT, CYRILLIC]) {
      const file = decodeFileText(bytes);
      expect(file).toMatchObject({ encoding: null, lossy: true });
      expect(file?.text).toContain("\uFFFD");
    }
    // `ße` and `ög` are characters in GBK too: "Stra遝" is worse than a gap.
    on(null);
    expect(decodeFileText(GERMAN)).toMatchObject({
      encoding: null,
      lossy: true,
    });
  });

  it("a UTF-8 file with damage in it stays UTF-8: the rest of it reads", () => {
    const whole = Buffer.from(`${TABLE}“ok”\n`, "utf8");
    // A log cut in the middle of its first character.
    const damaged = whole.subarray(1);
    for (const machine of ["gb18030", "windows-1252", null]) {
      on(machine);
      const file = decodeFileText(damaged);
      expect(file).toMatchObject({ encoding: null, lossy: true });
      expect(file?.text).toContain("季度销售汇总");
    }
  });

  it("a file's first bytes read as the file does, up to a character cut in two", () => {
    on("gb18030");
    const utf8 = Buffer.from(TABLE, "utf8");
    // Cut whole, these bytes are not UTF-8, and GBK would have taken them.
    expect(decodeFileText(utf8.subarray(0, 5), { cut: true })).toEqual({
      text: "第",
      encoding: null,
      lossy: false,
    });
    on(null);
    expect(decodeFileText(GBK.subarray(0, 9), { cut: true })).toEqual({
      text: "第三季度",
      encoding: "GBK",
      lossy: false,
    });
    expect(
      decodeFileText(utf16le(TABLE).subarray(0, 7), { cut: true })?.text,
    ).toBe("第三");
  });
});

describe("notUtf8Note — what the model is told of one it was shown", () => {
  it("names the encoding and the command that converts it; a UTF-8 file has no note", () => {
    const file = (encoding: string | null, lossy = false) =>
      notUtf8Note({ text: "", encoding, lossy });
    expect(file(null)).toBe("");
    // GB18030 takes every GBK file, and the rarer characters `-f GBK` stops at.
    expect(file("GBK")).toContain("iconv -f GB18030 -t UTF-8");
    expect(file("UTF-16")).toContain("iconv -f UTF-16 -t UTF-8");
    expect(file(null, true)).toContain("not valid UTF-8");
    for (const note of [file("GBK"), file(null, true)])
      expect(note).toContain("cannot be edited");
  });
});
