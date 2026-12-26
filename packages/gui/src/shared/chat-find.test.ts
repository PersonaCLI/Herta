import type { TerminalRecord } from "@herta/core";
import { describe, expect, it } from "vitest";
import {
  FIND_LIST_MAX,
  findInRecord,
  findPattern,
  keptMatch,
  NOTHING_FOUND,
} from "./chat-find.js";

const user = (text: string, at?: string) => ({
  kind: "user" as const,
  text,
  ...(at !== undefined ? { at } : {}),
});
const says = (text: string) => ({
  kind: "herta" as const,
  surface: "speech" as const,
  text,
});

describe("findInRecord (ADR 0096)", () => {
  const record = [
    user("部署脚本在哪", "2026-12-01T02:00:00.000Z"),
    { kind: "herta", surface: "thought", text: "又是部署。" },
    says("在 scripts 里。部署之前先跑测试。"),
    { kind: "system", label: "差分协处理器", body: "↳ 部署完成" },
    says("好了。"),
    user("那就部署吧"),
  ] as unknown as TerminalRecord;

  it("answers every message that holds the words, newest first, with a line of each — what was said, never her thought or 板砖's rows", () => {
    const found = findInRecord(record, " 部署 ", "zh");
    expect(found.indices).toEqual([5, 2, 0]);
    expect(found.rows).toEqual([
      {
        index: 5,
        who: "trailblazer",
        before: "那就",
        hit: "部署",
        after: "吧",
      },
      {
        index: 2,
        who: "herta",
        before: "在 scripts 里。",
        hit: "部署",
        after: "之前先跑测试。",
      },
      {
        index: 0,
        who: "trailblazer",
        at: "2026-12-01T02:00:00.000Z",
        before: "",
        hit: "部署",
        after: "脚本在哪",
      },
    ]);
  });

  it("ignores case, takes any run of blanks for another, and reads a query's signs as themselves", () => {
    const r = [
      user("Read THE\n  Fine manual"),
      user("a.b(c)[d]{e}|f/g\\h*i+j?k^l$"),
      user("axb"),
    ] as TerminalRecord;
    expect(findInRecord(r, "the fine", "zh").indices).toEqual([0]);
    expect(findInRecord(r, "the fine", "zh").rows[0]?.hit).toBe("THE Fine");
    expect(findInRecord(r, "a.b", "zh").indices).toEqual([1]);
    expect(findInRecord(r, "(c)[d]{e}|f/g\\h*i+j?k^l$", "zh").indices).toEqual([
      1,
    ]);
    // A Persian keyboard's joiner, which nobody sees, in the words or not.
    const fa = [user("می\u200cخواهم")] as TerminalRecord;
    expect(findInRecord(fa, "می\u200cخواهم", "zh").indices).toEqual([0]);
    expect(findInRecord(fa, "میخواهم", "zh").indices).toEqual([0]);
    expect(findInRecord(r, "\u200b", "zh")).toBe(NOTHING_FOUND);
    expect(findInRecord(r, "  ", "zh")).toBe(NOTHING_FOUND);
    expect(findInRecord(r, "``", "zh")).toBe(NOTHING_FOUND);
  });

  it("searches what the chat shows: 板砖 by the session's name for him or the other, an inline span without its backticks", () => {
    const r = [
      says("`npm test` 跑过了，@板砖 去改。"),
      user("the brick wall"),
    ] as TerminalRecord;
    expect(findInRecord(r, "Brick", "en").rows.map((x) => x.hit)).toEqual([
      "brick",
      "Brick",
    ]);
    expect(findInRecord(r, "@板砖", "en").rows[0]?.hit).toBe("@Brick");
    expect(findInRecord(r, "板砖", "zh").rows[0]?.hit).toBe("板砖");
    // The sidebar finds a Chinese session by the English name; so does this.
    expect(findInRecord(r, "brick", "zh").indices).toEqual([1, 0]);
    expect(findInRecord(r, "test 跑过了", "zh").indices).toEqual([0]);
  });

  it("lists the latest and counts every one; a long message is cut round the words, never inside a character", () => {
    const many = Array.from({ length: FIND_LIST_MAX + 40 }, (_, i) =>
      user(`第 ${i} 次`),
    ) as TerminalRecord;
    const found = findInRecord(many, "次", "zh");
    expect(found.indices).toHaveLength(FIND_LIST_MAX + 40);
    expect(found.rows).toHaveLength(FIND_LIST_MAX);
    expect(found.rows[0]?.index).toBe(FIND_LIST_MAX + 39);
    const long = [
      user(`${"🌌".repeat(300)}目标${"🌠".repeat(300)}`),
    ] as TerminalRecord;
    const row = findInRecord(long, "目标", "zh").rows[0];
    expect(row?.before).toBe(`…${"🌌".repeat(9)}`);
    expect(row?.after).toBe(`${"🌠".repeat(60)}…`);
  });

  it("keeps as much before the words as fits, a Chinese character counting twice, and reads past a block without text", () => {
    const r = [
      user("一二三四五六七八九十目标"),
      user("abcdefghijklmnopqrstuvwxyz目标"),
      user("短句目标"),
      { kind: "user" },
    ] as unknown as TerminalRecord;
    expect(findInRecord(r, "目标", "zh").rows.map((x) => x.before)).toEqual([
      "短句",
      "…ijklmnopqrstuvwxyz",
      "…二三四五六七八九十",
    ]);
  });

  it("the reader stays at their match while it matches, then at the nearest older one", () => {
    expect(keptMatch([9, 6, 2], 6)).toBe(6);
    expect(keptMatch([9, 6, 2], 7)).toBe(6);
    expect(keptMatch([9, 6, 2], 1)).toBe(9);
    expect(keptMatch([9, 6, 2], null)).toBe(9);
    expect(keptMatch([], 6)).toBeNull();
  });

  it("a pattern is one query, in both of its forms", () => {
    expect(findPattern("", "zh")).toBeNull();
    expect("改 @板砖 吧".match(findPattern("@brick", "zh") as RegExp)).toEqual([
      "@板砖",
    ]);
  });
});
