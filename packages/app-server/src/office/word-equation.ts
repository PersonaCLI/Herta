import { xmlAttr } from "./xml.js";

/**
 * A Word equation on one line (ADR 0038 amendment 2026-12-29). An equation is
 * a small tree of its own (OMML), and its characters run together say another
 * thing: `x²` is not `x2`, and a fraction is not two numbers side by side. So
 * a raised part is `^`, a lowered one `_`, a fraction `/`, a root `√`, with
 * brackets where more than one character is meant.
 *
 * Each element holds what is written in it until it closes, and is then put
 * into its form and handed to the one around it.
 */
interface Frame {
  readonly tag: string;
  text: string;
  /** How many operands (`m:e`, `m:mr`) it has had. */
  operands: number;
  /** `m:d`: its brackets and what stands between operands. `m:nary`: its
   *  sign, until it is written. */
  open: string;
  between: string;
  close: string;
}

const TRACKED: ReadonlySet<string> = new Set([
  "m:d",
  "m:nary",
  "m:rad",
  "m:m",
  "m:mr",
  "m:eqArr",
  "m:fName",
  "m:e",
  "m:num",
  "m:den",
  "m:sub",
  "m:sup",
  "m:lim",
  "m:deg",
]);

/** Brackets round anything longer than a number or one character. */
function grouped(s: string): string {
  return /^(?:[\d.]+|.)$/u.test(s) ? s : `(${s})`;
}

export class EquationText {
  /** What stands outside every element, and the whole of it at the end. */
  private written = "";
  private readonly frames: Frame[] = [];

  write(text: string): void {
    const frame = this.frames.at(-1);
    if (frame === undefined) this.written += text;
    else frame.text += text;
  }

  open(tag: string, attrs: string): void {
    const parent = this.frames.at(-1);
    if (parent !== undefined) {
      const val = xmlAttr(attrs, "m:val");
      if (parent.tag === "m:d") {
        if (tag === "m:begChr") parent.open = val ?? "";
        else if (tag === "m:endChr") parent.close = val ?? "";
        else if (tag === "m:sepChr") parent.between = val ?? "";
      } else if (parent.tag === "m:nary" && tag === "m:chr") {
        parent.open = val ?? "";
      }
    }
    if (!TRACKED.has(tag)) return;
    if (parent?.tag === "m:nary" && parent.open !== "") {
      // The sign stands before its bounds, which come first in the file.
      parent.text += parent.open;
      parent.open = "";
    }
    if (tag === "m:rad") this.write("√");
    this.frames.push({
      tag,
      text: "",
      operands: 0,
      open: tag === "m:nary" ? "∫" : "(",
      between: "|",
      close: ")",
    });
  }

  close(tag: string): void {
    const frame = this.frames.at(-1);
    if (frame === undefined || frame.tag !== tag) return;
    this.frames.pop();
    const parent = this.frames.at(-1);
    const nth = parent?.operands ?? 0;
    if (parent !== undefined && (tag === "m:e" || tag === "m:mr"))
      parent.operands += 1;
    this.write(formOf(frame, parent, nth));
  }

  /** The equation, once `m:oMath` has closed. */
  text(): string {
    return this.written + this.frames.map((f) => f.text).join("");
  }
}

function formOf(frame: Frame, parent: Frame | undefined, nth: number): string {
  const inner = frame.text;
  switch (frame.tag) {
    case "m:d":
      return frame.open + inner + frame.close;
    case "m:m":
      return `[${inner}]`;
    case "m:fName":
      return `${inner} `;
    case "m:num":
      return grouped(inner);
    case "m:den":
      return `/${grouped(inner)}`;
    case "m:sup":
      return inner === "" ? "" : `^${grouped(inner)}`;
    case "m:sub":
    case "m:lim":
      return inner === "" ? "" : `_${grouped(inner)}`;
    case "m:deg":
      return inner === "" ? "" : `[${inner}]`;
    case "m:mr":
      return nth > 0 ? `; ${inner}` : inner;
    case "m:e":
      if (parent?.tag === "m:rad") return grouped(inner);
      if (nth === 0) return inner;
      if (parent?.tag === "m:d") return parent.between + inner;
      if (parent?.tag === "m:mr") return `, ${inner}`;
      if (parent?.tag === "m:eqArr") return `; ${inner}`;
      return inner;
    default:
      return inner;
  }
}
