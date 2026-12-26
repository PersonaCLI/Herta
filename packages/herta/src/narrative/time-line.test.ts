import type {
  TerminalRecord,
  TerminalRecordBlock,
  UserWhen,
} from "@herta/core";
import { describe, expect, it } from "vitest";
import { predictionPrompt } from "./next-message-prediction.js";
import { serializeTerminalRecord } from "./serialize.js";
import {
  buildSupervisorPrompt,
  buildTriggerRecheckPrompt,
} from "./supervisor.js";
import {
  lastSaidIn,
  renderWhen,
  TIME_LINE_AFTER_MS,
  whenOf,
  withoutTimeLines,
} from "./time-line.js";

const HOUR = 3_600_000;
const said = (text: string, when?: UserWhen): TerminalRecordBlock => ({
  kind: "user",
  text,
  ...(when !== undefined ? { when } : {}),
});
/** A local clock time on this machine, whatever its zone. */
const at = (day: number, hour: number, minute = 0): Date =>
  new Date(2026, 11, day, hour, minute, 33);

describe("whenOf (ADR 0095)", () => {
  it("is due on the session's first message, on a new day's first, and three hours after the last line — and not between", () => {
    const first = whenOf([], at(26, 14, 5), undefined);
    expect(first?.local).toMatch(/^2026-12-26T14:05:33[+-]\d{2}:\d{2}$/);
    expect(first?.quietMinutes).toBeUndefined();
    const record = [said("你好", first)];
    const soon = at(26, 14, 40);
    expect(whenOf(record, soon, soon.getTime() - 60_000)).toBeUndefined();
    const later = at(26, 17, 6);
    // Talk went on all the while: a new line, and no silence to tell of.
    expect(whenOf(record, later, later.getTime() - 60_000)).toEqual({
      local: expect.stringMatching(/^2026-12-26T17:06:33/),
    });
    const night = [said("晚安", whenOf([], at(26, 23, 58), undefined))];
    const past = at(27, 0, 1);
    expect(whenOf(night, past, past.getTime() - 60_000)?.local).toMatch(
      /^2026-12-27T00:01:33/,
    );
  });

  it("tells how long it was quiet from three hours on, by who last spoke", () => {
    const record = [said("你好", whenOf([], at(26, 9), undefined))];
    const back = at(29, 9, 40);
    expect(whenOf(record, back, at(26, 9, 10).getTime())).toEqual({
      local: expect.stringMatching(/^2026-12-29T09:40:33/),
      quietMinutes: 3 * 24 * 60 + 30,
    });
    const justUnder = at(26, 12, 9);
    expect(
      whenOf(record, justUnder, justUnder.getTime() - TIME_LINE_AFTER_MS + 1),
    ).toEqual({ local: expect.stringMatching(/^2026-12-26T12:09:33/) });
    // A clock set back makes no silence.
    expect(whenOf(record, at(26, 9, 1), at(26, 20).getTime())).toBeUndefined();
  });

  it("lastSaidIn reads the last word of either from the times on disk, past the harness's own rows and a block without a time", () => {
    const record: TerminalRecord = [
      { ...said("一"), at: "2026-12-26T06:00:00.000Z" },
      {
        kind: "herta",
        surface: "speech",
        text: "嗯。",
        at: "2026-12-26T06:01:00.000Z",
      },
      {
        kind: "system",
        label: "系统",
        body: "工作目录已更改",
        at: "2026-12-28T06:00:00.000Z",
      },
      said("二"),
    ] as TerminalRecord;
    expect(lastSaidIn(record)).toBe(Date.parse("2026-12-26T06:01:00.000Z"));
    expect(lastSaidIn([said("只有这句")])).toBeUndefined();
  });
});

describe("renderWhen", () => {
  const zh = (local: string, quietMinutes?: number) =>
    renderWhen(
      { local, ...(quietMinutes !== undefined ? { quietMinutes } : {}) },
      "zh",
    );
  const en = (local: string, quietMinutes?: number) =>
    renderWhen(
      { local, ...(quietMinutes !== undefined ? { quietMinutes } : {}) },
      "en",
    );

  it("tells the date, the weekday and roughly the hour where the Trailblazer is, in the session's language", () => {
    expect(zh("2026-12-26T14:05:33+08:00")).toBe(
      "开拓者那边是 2026 年 12 月 26 日，周六，下午两点多。",
    );
    expect(en("2026-12-26T14:05:33+08:00")).toBe(
      "On the Trailblazer's end it is Saturday, December 26, 2026, past two in the afternoon.",
    );
    const hours: Array<[string, string, string]> = [
      ["00:30", "凌晨零点多", "past midnight"],
      ["03:00", "凌晨三点", "three in the morning"],
      ["06:20", "清晨六点多", "past six in the morning"],
      ["11:59", "上午十一点多", "past eleven in the morning"],
      ["12:00", "中午十二点", "noon"],
      ["18:10", "晚上六点多", "past six in the evening"],
      ["22:04", "晚上十点", "ten at night"],
      ["23:50", "深夜十一点多", "past eleven at night"],
    ];
    for (const [t, zhHour, enHour] of hours) {
      expect(zh(`2027-01-01T${t}:00+08:00`)).toBe(
        `开拓者那边是 2027 年 1 月 1 日，周五，${zhHour}。`,
      );
      expect(en(`2027-01-01T${t}:00+08:00`)).toBe(
        `On the Trailblazer's end it is Friday, January 1, 2027, ${enHour}.`,
      );
    }
  });

  it("tells the silence before it in its largest unit", () => {
    const spans: Array<[number, string, string]> = [
      [3 * 60, "三个小时", "three hours"],
      [5 * 60 + 40, "五个多小时", "over five hours"],
      [24 * 60, "一天", "a day"],
      [2 * 24 * 60 + 11 * 60, "两天多", "over two days"],
      [12 * 24 * 60, "十二天", "twelve days"],
      [22 * 24 * 60, "二十二天", "22 days"],
      [30 * 24 * 60, "一个月", "a month"],
      [70 * 24 * 60, "两个多月", "over two months"],
      [365 * 24 * 60, "一年", "a year"],
      [800 * 24 * 60, "两年多", "over two years"],
    ];
    for (const [minutes, zhSpan, enSpan] of spans) {
      expect(zh("2026-12-29T09:40:00+08:00", minutes)).toBe(
        `通信窗口安静了${zhSpan}。开拓者那边是 2026 年 12 月 29 日，周二，上午九点多。`,
      );
      expect(en("2026-12-29T09:40:00+08:00", minutes)).toBe(
        `The comms window sat quiet for ${enSpan}. On the Trailblazer's end it is Tuesday, December 29, 2026, past nine in the morning.`,
      );
    }
  });

  it("reads the time as it was stored, whatever zone the machine is in now, and says nothing of one it cannot read", () => {
    expect(zh("2026-12-26T23:30:00-05:00")).toContain(
      "12 月 26 日，周六，深夜",
    );
    for (const bad of ["", "昨天", "2026-13-40T99:99:99+08:00"]) {
      expect(zh(bad)).toBe("");
    }
    expect(renderWhen({} as UserWhen, "zh")).toBe("");
    expect(renderWhen(null as unknown as UserWhen, "zh")).toBe("");
  });
});

describe("the line in her record", () => {
  it("stands above the message it belongs to, outside its fence; a message without one reads as before", () => {
    const record: TerminalRecord = [
      said("早。", { local: "2026-12-26T09:40:00+08:00" }),
      { kind: "herta", surface: "speech", text: "说事。" },
      said("没事。"),
    ];
    expect(serializeTerminalRecord(record)).toBe(
      [
        "开拓者那边是 2026 年 12 月 26 日，周六，上午九点多。",
        "（开拓者 说）\n早。\n（/开拓者 说）",
        "（我 说）\n说事。\n（/我 说）",
        "（开拓者 说）\n没事。\n（/开拓者 说）",
      ].join("\n\n"),
    );
    expect(
      serializeTerminalRecord(record, { lang: "en" }).split("\n\n")[0],
    ).toBe(
      "On the Trailblazer's end it is Saturday, December 26, 2026, past nine in the morning.",
    );
  });

  it("her supervisor reads it; the dispatch check and the prediction, tuned without it, do not", () => {
    const record: TerminalRecord = [
      said("我回来了。", {
        local: "2026-12-29T09:40:00+08:00",
        quietMinutes: 4400,
      }),
      { kind: "herta", surface: "speech", text: "三天。算你守时。" },
      said("没事就来看看。"),
    ];
    const line = {
      recentRecord: record,
      currentState: "默认" as const,
      currentTurnThought: "",
      candidateSpeech: "看完了？",
    };
    expect(buildSupervisorPrompt(line).prompt).toContain("安静了三天");
    expect(buildTriggerRecheckPrompt(line).prompt).not.toContain("安静了");
    expect(predictionPrompt(record, "zh")?.text).not.toContain("安静了");
    const bare = withoutTimeLines(record);
    expect(serializeTerminalRecord(bare)).toBe(
      serializeTerminalRecord([said("我回来了。"), ...record.slice(1)]),
    );
    // Nothing to take out: the record itself, not a copy.
    expect(withoutTimeLines(bare)).toBe(bare);
  });

  it("a day of talk leaves every earlier byte as it was (ADR 0068)", () => {
    let record: TerminalRecord = [];
    let now = at(26, 9).getTime();
    let last: number | undefined;
    let before = "";
    for (let i = 0; i < 40; i++) {
      const when = whenOf(record, new Date(now), last);
      record = [
        ...record,
        said(`第 ${i} 句`, when),
        { kind: "herta", surface: "speech", text: `答 ${i}` },
      ];
      last = now + 20_000;
      now += (i % 7 === 6 ? 4 : 0.4) * HOUR;
      const text = serializeTerminalRecord(record);
      expect(text.startsWith(before)).toBe(true);
      before = text;
    }
    // Days pass; the lines are few.
    const lines = before.split("\n").filter((l) => l.includes("开拓者那边是"));
    expect(lines.length).toBeGreaterThan(4);
    expect(lines.length).toBeLessThan(15);
  });
});
