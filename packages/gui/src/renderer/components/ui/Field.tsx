import { forwardRef, type InputHTMLAttributes } from "react";
import { cx } from "./cx.js";

export interface FieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  /** 32 px (the default) or a compact 28 px line. */
  readonly size?: "sm" | "md";
}

/** A line to type in (ADR 0089, slice 5): a key, a search, an address. */
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { size = "md", className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cx("field", size === "sm" && "field--sm", className)}
      {...rest}
    />
  );
});
