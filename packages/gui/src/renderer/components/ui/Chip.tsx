import type { ButtonHTMLAttributes, HTMLAttributes } from "react";
import { cx } from "./cx.js";

/** A short word on a soft ground (ADR 0089, slice 5): a language, a state,
 *  a tag. `mark` is royal; the status tones are the quiet set. */
export type ChipTone = "neutral" | "mark" | "ok" | "warn" | "danger";

const toneClass = (tone: ChipTone): string | false =>
  tone !== "neutral" && `chip--${tone}`;

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  readonly tone?: ChipTone;
}

export function Chip({
  tone = "neutral",
  className,
  ...rest
}: ChipProps): JSX.Element {
  return <span className={cx("chip", toneClass(tone), className)} {...rest} />;
}

export interface ChipButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly tone?: ChipTone;
}

/** A chip that acts: a topic to pick, an undo on a finished card. */
export function ChipButton({
  tone = "neutral",
  className,
  type = "button",
  ...rest
}: ChipButtonProps): JSX.Element {
  return (
    <button
      type={type}
      className={cx("chip", toneClass(tone), className)}
      {...rest}
    />
  );
}
