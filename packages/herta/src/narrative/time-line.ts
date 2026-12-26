import type { TerminalRecord, UserWhen } from "@herta/core";
import type { PromptLang } from "./prompt-lang.js";

/**
 * The line of time in her view (ADR 0095).
 *
 * Nothing Herta read said what day it was, or that the Trailblazer had been
 * away since Friday: the times the chat shows them never reached her. Above
 * a message where time has moved, her record now has one line of its own
 * prose, as its pages tell the hour of a scene:
 *
 *   通信窗口安静了三天。开拓者那边是 2026 年 12 月 29 日，周二，上午九点多。
 *
 * It tells the time where the Trailblazer is (their machine's clock). Her
 * station runs on 系统时, which the opening scenes name as they like, so the
 * two never contradict each other. The hour is a rough one on purpose: the
 * line stays above that message while the talk goes on.
 *
 * What it says is decided once, when the message is made, and kept on the
 * message (`UserBlock.when`). Worked out afresh on every call it would
 * change what she has already read, and the prompt cache with it.
 */

/** Silence this long is worth a line, and a line this old a new one. */
export const TIME_LINE_AFTER_MS = 3 * 3_600_000;

/**
 * The time a message made at `now` carries, or undefined where her record
 * needs no new line: one stands above the session's first message, the first
 * of a new day, and one that comes three hours or more after the last line
 * or the last word. `lastSaidMs`: when either of them last spoke, where that
 * is known.
 */
export function whenOf(
  record: TerminalRecord,
  now: Date,
  lastSaidMs: number | undefined,
): UserWhen | undefined {
  const local = localIso(now);
  const quietMs = lastSaidMs === undefined ? 0 : now.getTime() - lastSaidMs;
  const quiet = quietMs >= TIME_LINE_AFTER_MS;
  const last = lastWhen(record);
  const due =
    last === undefined ||
    quiet ||
    last.local.slice(0, 10) !== local.slice(0, 10) ||
    now.getTime() - Date.parse(last.local) >= TIME_LINE_AFTER_MS;
  if (!due) return undefined;
  return quiet
    ? { local, quietMinutes: Math.floor(quietMs / 60_000) }
    : { local };
}

function lastWhen(record: TerminalRecord): UserWhen | undefined {
  for (let i = record.length - 1; i >= 0; i--) {
    const b = record[i];
    if (b?.kind === "user" && b.when !== undefined && partsOf(b.when) !== null)
      return b.when;
  }
  return undefined;
}

/**
 * `record` without its lines of time, for a reader that was tuned on the
 * record without them and needs none: the mood router, the check that a
 * dispatch is live, the composer's prediction. Herta, her supervisor (who
 * checks what she says against the record) and her recap read them.
 */
export function withoutTimeLines(record: TerminalRecord): TerminalRecord {
  if (!record.some((b) => b.kind === "user" && b.when !== undefined))
    return record;
  return record.map((b) => {
    if (b.kind !== "user" || b.when === undefined) return b;
    const { when: _when, ...rest } = b;
    return rest;
  });
}

/** When either of them last spoke, by the times the record's blocks carry:
 *  a block read back from disk has one. What the harness wrote between them
 *  (a run's rows, a note about the workspace) is not talk. */
export function lastSaidIn(record: TerminalRecord): number | undefined {
  for (let i = record.length - 1; i >= 0; i--) {
    const b = record[i];
    if (b === undefined || b.kind === "system" || b.at === undefined) continue;
    const ms = Date.parse(b.at);
    if (Number.isFinite(ms)) return ms;
  }
  return undefined;
}

/** `d` on this machine's clock, with its offset: `2026-12-26T14:05:33+08:00`. */
function localIso(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  const offset = -d.getTimezoneOffset();
  const abs = Math.abs(offset);
  return `${String(d.getFullYear()).padStart(4, "0")}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${offset < 0 ? "-" : "+"}${p(Math.floor(abs / 60))}:${p(abs % 60)}`;
}

interface Parts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  /** 0 Sunday … 6 Saturday. */
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
}

/** The stored time's own parts — never this process's zone, which may have
 *  moved since. Null for one a damaged line garbled: it says nothing. */
function partsOf(when: UserWhen | null): Parts | null {
  const m =
    typeof when?.local === "string"
      ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):\d{2}[+-]\d{2}:\d{2}$/.exec(
          when.local,
        )
      : null;
  if (m === null || !Number.isFinite(Date.parse(m[0]))) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, weekday, hour, minute };
}

/** The line as her record tells it, or "" for a time that cannot be read. */
export function renderWhen(when: UserWhen, lang: PromptLang): string {
  const p = partsOf(when);
  if (p === null) return "";
  const quiet =
    typeof when.quietMinutes === "number" && when.quietMinutes > 0
      ? when.quietMinutes
      : 0;
  if (lang === "en") {
    const date = `${EN_DAYS[p.weekday]}, ${EN_MONTHS[p.month - 1]} ${p.day}, ${p.year}`;
    const now = `On the Trailblazer's end it is ${date}, ${enHour(p)}.`;
    return quiet > 0
      ? `The comms window sat quiet for ${enSpan(quiet)}. ${now}`
      : now;
  }
  const now = `开拓者那边是 ${p.year} 年 ${p.month} 月 ${p.day} 日，周${ZH_DAYS[p.weekday]}，${zhHour(p)}。`;
  return quiet > 0 ? `通信窗口安静了${zhSpan(quiet)}。${now}` : now;
}

const ZH_DAYS = ["日", "一", "二", "三", "四", "五", "六"] as const;
const ZH_DIGITS = "零一二三四五六七八九";

/** 0–99 in Chinese; `counted`, before a measure word, makes 2 两. */
function zhNumber(n: number, counted = false): string {
  if (n === 2 && counted) return "两";
  if (n < 10) return ZH_DIGITS.charAt(n);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${tens > 1 ? ZH_DIGITS.charAt(tens) : ""}十${ones > 0 ? ZH_DIGITS.charAt(ones) : ""}`;
}

/** 凌晨三点多, 中午十二点, 晚上八点多: the hour, and 多 once it is under way. */
function zhHour(p: Parts): string {
  const h = p.hour;
  const part =
    h < 5
      ? "凌晨"
      : h < 8
        ? "清晨"
        : h < 12
          ? "上午"
          : h === 12
            ? "中午"
            : h < 18
              ? "下午"
              : h < 23
                ? "晚上"
                : "深夜";
  return `${part}${zhNumber(h > 12 ? h - 12 : h, true)}点${p.minute >= 5 ? "多" : ""}`;
}

/** 五个小时, 三天多, 两个多月, 一年: the largest unit, 多 when well past it. */
function zhSpan(minutes: number): string {
  const { count, unit, over } = spanOf(minutes);
  const n = zhNumber(Math.min(count, 99), true);
  const more = over ? "多" : "";
  switch (unit) {
    case "hour":
      return `${n}个${more}小时`;
    case "day":
      return `${n}天${more}`;
    case "month":
      return `${n}个${more}月`;
    case "year":
      return `${n}年${more}`;
  }
}

const EN_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
const EN_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const EN_NUMBERS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
] as const;

function enHour(p: Parts): string {
  const past = p.minute >= 5;
  if (p.hour === 0) return past ? "past midnight" : "midnight";
  if (p.hour === 12) return past ? "past noon" : "noon";
  const part =
    p.hour < 12
      ? "in the morning"
      : p.hour < 18
        ? "in the afternoon"
        : p.hour < 21
          ? "in the evening"
          : "at night";
  return `${past ? "past " : ""}${EN_NUMBERS[p.hour % 12]} ${part}`;
}

/** "five hours", "over three days", "a month": the largest unit. */
function enSpan(minutes: number): string {
  const { count, unit, over } = spanOf(minutes);
  const n = count === 1 ? "a" : (EN_NUMBERS[count] ?? String(count));
  return `${over ? "over " : ""}${n} ${unit}${count === 1 ? "" : "s"}`;
}

/** Minutes in their largest unit; `over` when well past the whole count. */
function spanOf(minutes: number): {
  readonly count: number;
  readonly unit: "hour" | "day" | "month" | "year";
  readonly over: boolean;
} {
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return { count: hours, unit: "hour", over: minutes % 60 >= 30 };
  const days = Math.floor(hours / 24);
  if (days < 30) return { count: days, unit: "day", over: hours % 24 >= 6 };
  if (days < 365)
    return {
      count: Math.floor(days / 30),
      unit: "month",
      over: days % 30 >= 5,
    };
  return {
    count: Math.floor(days / 365),
    unit: "year",
    over: days % 365 >= 30,
  };
}
