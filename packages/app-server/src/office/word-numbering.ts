import { walkXml, xmlAttr } from "./xml.js";

/**
 * The numbers Word draws in front of a paragraph (ADR 0038 amendment
 * 2026-12-29). A file holds none of them: a paragraph names a list and a
 * level, and Word counts as it lays the page out. A contract read without
 * them has no 第三条 to be asked about.
 *
 * The rules are ECMA-376 §17.9: a list instance (`w:num`) points at a shared
 * definition (`w:abstractNum`), the count belongs to the definition, an
 * instance may start a level over, and a level starts over once a higher one
 * moves on.
 */

interface Level {
  start: number;
  format: string;
  /** `第%1条`, `%1.%2`: each `%n` is level n's number. */
  text: string;
  /** Every number in the label in plain digits (`w:isLgl`). */
  legal: boolean;
  suffix: string;
  /** Start over only below this level (1-based); 0 for never. */
  restart?: number;
  /** The paragraph style tied to the level. */
  style?: string;
}

interface Definition {
  readonly levels: Map<number, Level>;
  /** The name of a numbering style this definition is, or stands for. */
  styleLink?: string;
  numStyleLink?: string;
}

interface Instance {
  definition: string;
  readonly starts: Map<number, number>;
  readonly levels: Map<number, Level>;
}

const LEVELS = 9;

export class WordNumbering {
  private readonly definitions = new Map<string, Definition>();
  private readonly instances = new Map<string, Instance>();
  /** Per definition, each level's last number; none before its first use. */
  private readonly counts = new Map<string, (number | undefined)[]>();
  private readonly startedOver = new Set<string>();

  constructor(xml: string) {
    let definition: Definition | null = null;
    let instance: Instance | null = null;
    let override: number | null = null;
    let level: Level | null = null;
    let fallback = 0;
    walkXml(xml, {
      open: (tag, attrs) => {
        if (tag === "mc:Fallback") fallback += 1;
        if (fallback > 0) return;
        const val = xmlAttr(attrs, "w:val");
        switch (tag) {
          case "w:abstractNum":
            definition = { levels: new Map() };
            this.definitions.set(
              xmlAttr(attrs, "w:abstractNumId") ?? "",
              definition,
            );
            break;
          case "w:num":
            instance = {
              definition: "",
              starts: new Map(),
              levels: new Map(),
            };
            this.instances.set(xmlAttr(attrs, "w:numId") ?? "", instance);
            break;
          case "w:abstractNumId":
            if (instance !== null) instance.definition = val ?? "";
            break;
          case "w:lvlOverride":
            override = Number(xmlAttr(attrs, "w:ilvl"));
            break;
          case "w:startOverride":
            if (instance !== null && override !== null)
              instance.starts.set(override, Number(val ?? 0) || 0);
            break;
          case "w:styleLink":
            if (definition !== null) definition.styleLink = val;
            break;
          case "w:numStyleLink":
            if (definition !== null) definition.numStyleLink = val;
            break;
          case "w:lvl": {
            // The standard's own defaults for what a level leaves unsaid.
            level = {
              start: 0,
              format: "decimal",
              text: "",
              legal: false,
              suffix: "tab",
            };
            const at = Number(xmlAttr(attrs, "w:ilvl"));
            (instance ?? definition)?.levels.set(at, level);
            break;
          }
          case "w:start":
            if (level !== null) level.start = Number(val ?? 0) || 0;
            break;
          case "w:numFmt":
            // A format of the file's own is an example: `001, 002, 003, ...`.
            if (level !== null)
              level.format =
                (val === "custom" ? xmlAttr(attrs, "w:format") : val) ??
                "decimal";
            break;
          case "w:lvlText":
            if (level !== null) level.text = val ?? "";
            break;
          case "w:isLgl":
            if (level !== null) level.legal = val !== "0" && val !== "false";
            break;
          case "w:suff":
            if (level !== null) level.suffix = val ?? "tab";
            break;
          case "w:lvlRestart":
            if (level !== null) level.restart = Number(val);
            break;
          case "w:pStyle":
            if (level !== null) level.style = val;
            break;
        }
      },
      close: (tag) => {
        if (tag === "mc:Fallback") fallback -= 1;
        else if (tag === "w:abstractNum") definition = null;
        else if (tag === "w:num") instance = null;
        else if (tag === "w:lvlOverride") override = null;
        else if (tag === "w:lvl") level = null;
      },
      text() {},
    });
  }

  /** A definition that only names a numbering style is the one that is that
   *  style. */
  private definitionOf(id: string): { id: string; def: Definition } | null {
    const def = this.definitions.get(id);
    if (def === undefined) return null;
    if (def.numStyleLink !== undefined && def.levels.size === 0) {
      for (const [other, linked] of this.definitions) {
        if (linked.styleLink === def.numStyleLink)
          return { id: other, def: linked };
      }
    }
    return { id, def };
  }

  /** The level a paragraph style is tied to in a list. */
  levelOfStyle(list: string, style: string): number | undefined {
    const instance = this.instances.get(list);
    const found = instance && this.definitionOf(instance.definition);
    if (!found) return undefined;
    for (const [at, level] of found.def.levels) {
      if (level.style === style) return at;
    }
    return undefined;
  }

  /** The label of the next paragraph at a level of a list, with what parts
   *  it from the text; "" where the list or the level draws none. */
  next(list: string, at: number): string {
    const instance = this.instances.get(list);
    const found = instance && this.definitionOf(instance.definition);
    if (instance === undefined || !found) return "";
    const levelAt = (i: number): Level | undefined =>
      instance.levels.get(i) ?? found.def.levels.get(i);
    const level = levelAt(at);
    if (level === undefined) return "";
    let counts = this.counts.get(found.id);
    if (counts === undefined) {
      counts = [];
      this.counts.set(found.id, counts);
    }
    const startOf = (i: number): number =>
      instance.starts.get(i) ?? levelAt(i)?.start ?? 1;
    const over = `${list}/${at}`;
    if (instance.starts.has(at) && !this.startedOver.has(over)) {
      this.startedOver.add(over);
      counts[at] = undefined;
    }
    const last = counts[at];
    counts[at] = last === undefined ? startOf(at) : last + 1;
    for (let below = at + 1; below < LEVELS; below += 1) {
      const restart = levelAt(below)?.restart;
      if (restart !== undefined && at + 1 > restart) continue;
      counts[below] = undefined;
    }
    if (level.format === "bullet") return bulletOf(level);
    const values = counts;
    const label = level.text.replace(/%([1-9])/g, (_, digit: string) => {
      const i = Number(digit) - 1;
      const shown = levelAt(i);
      const format =
        level.legal && shown?.format !== "none"
          ? "decimal"
          : (shown?.format ?? "decimal");
      return formatListNumber(values[i] ?? startOf(i), format);
    });
    return label.length === 0 ? "" : label + gapAfter(label, level.suffix);
  }
}

/** A list's bullet is often a character of a symbol font, which means
 *  nothing anywhere else. */
function bulletOf(level: Level): string {
  const mark = /^[\ue000-\uf8ff\s]*$/.test(level.text) ? "•" : level.text;
  return mark + gapAfter(mark, level.suffix);
}

function gapAfter(label: string, suffix: string): string {
  if (suffix === "nothing") return "";
  // Full-width punctuation brings its own space.
  return /[、。．，：；）】》」』]$/.test(label) ? "" : " ";
}

const DIGITS = "〇一二三四五六七八九";
const LEGAL_DIGITS = "零壹贰叁肆伍陆柒捌玖";
const LEGAL_DIGITS_TRADITIONAL = "零壹貳參肆伍陸柒捌玖";
const STEMS = "甲乙丙丁戊己庚辛壬癸";
const BRANCHES = "子丑寅卯辰巳午未申酉戌亥";

/** 21 → 二十一, 105 → 一百零五. */
function countIn(n: number, digits: string, units: string): string {
  if (n <= 0 || n >= 10_000) return String(n);
  let out = "";
  let gap = false;
  for (let place = 3; place >= 0; place -= 1) {
    const d = Math.floor(n / 10 ** place) % 10;
    if (d === 0) {
      gap = out.length > 0;
      continue;
    }
    if (gap) out += "零";
    gap = false;
    out += digits[d] + (place === 0 ? "" : (units[place - 1] ?? ""));
  }
  return out;
}

function roman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const table: readonly [number, string][] = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let left = n;
  let out = "";
  for (const [value, letters] of table) {
    while (left >= value) {
      out += letters;
      left -= value;
    }
  }
  return out;
}

/** 1 → A, 27 → AA, 28 → BB: Word repeats the letter. */
function letter(n: number): string {
  if (n <= 0 || n > 26 * 30) return String(n);
  return String.fromCharCode(65 + ((n - 1) % 26)).repeat(
    Math.floor((n - 1) / 26) + 1,
  );
}

function circled(n: number): string {
  if (n >= 1 && n <= 20) return String.fromCodePoint(0x2460 + n - 1);
  if (n >= 21 && n <= 35) return String.fromCodePoint(0x3251 + n - 21);
  if (n >= 36 && n <= 50) return String.fromCodePoint(0x32b1 + n - 36);
  return String(n);
}

function oneOf(n: number, names: string): string {
  return names[n - 1] ?? String(n);
}

/** A number the way a list draws it (`w:numFmt`), or in the width of the
 *  zeros of a format given as an example. Any other is drawn in plain
 *  digits. */
export function formatListNumber(n: number, format: string): string {
  switch (format) {
    case "none":
      return "";
    case "decimalZero":
      return String(n).padStart(2, "0");
    case "upperRoman":
      return roman(n);
    case "lowerRoman":
      return roman(n).toLowerCase();
    case "upperLetter":
      return letter(n);
    case "lowerLetter":
      return letter(n).toLowerCase();
    case "chineseCounting":
    case "chineseCountingThousand":
    case "taiwaneseCounting":
    case "taiwaneseCountingThousand":
    case "japaneseCounting":
      // 十一, never 一十一.
      return countIn(n, DIGITS, "十百千").replace(/^一十/, "十");
    case "ideographDigital":
    case "japaneseDigitalTenThousand":
    case "taiwaneseDigital":
      return String(n).replace(/\d/g, (d) => DIGITS[Number(d)] ?? d);
    case "chineseLegalSimplified":
      return countIn(n, LEGAL_DIGITS, "拾佰仟");
    case "ideographLegalTraditional":
      return countIn(n, LEGAL_DIGITS_TRADITIONAL, "拾佰仟");
    case "ideographTraditional":
      return oneOf(n, STEMS);
    case "ideographZodiac":
      return oneOf(n, BRANCHES);
    case "decimalEnclosedCircle":
    case "decimalEnclosedCircleChinese":
      return circled(n);
    case "decimalEnclosedParen":
      return `(${n})`;
    case "decimalEnclosedFullstop":
      return `${n}.`;
    case "decimalFullWidth":
    case "decimalFullWidth2":
      return String(n).replace(/\d/g, (d) =>
        String.fromCharCode(0xff10 + Number(d)),
      );
    default:
      return String(n).padStart(/^0+\d/.exec(format)?.[0].length ?? 0, "0");
  }
}
