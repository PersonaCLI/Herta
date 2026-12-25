import { describe, expect, it } from "vitest";
import { readsAlike, withPlainLocale } from "./shell-locale.js";

describe("the locale a shell reads its lines by (2026-12-24)", () => {
  it("UTF-8 and letters of one byte cut a line where the harness does", () => {
    for (const locale of [
      "",
      "C",
      "POSIX",
      "C.UTF-8",
      "UTF-8",
      "en_US.utf8",
      "zh_CN.UTF-8",
      "sr_RS.UTF-8@latin",
    ])
      expect(readsAlike(locale), locale).toBe(true);
    for (const locale of [
      "ja_JP.SJIS",
      "zh_CN.GBK",
      "zh_TW.BIG5",
      "zh_CN",
      "$LANG",
      "x.UTF-8.SJIS",
    ])
      expect(readsAlike(locale), locale).toBe(false);
  });

  it("the shell starts with one of these, and with nothing else changed", () => {
    const env = { PATH: "/bin", LANG: "zh_CN.GBK", LC_ALL: "ja_JP.SJIS" };
    const { LANG, LC_ALL, ...rest } = withPlainLocale(env);
    expect(rest).toEqual({ PATH: "/bin" });
    expect(readsAlike(LANG ?? "x") && LANG !== "").toBe(true);
    expect(LC_ALL).toBe(LANG);
    const plain = { LANG: "de_DE.UTF-8", LC_MESSAGES: "zh_CN.GBK" };
    expect(withPlainLocale(plain)).toEqual(plain);
  });
});
