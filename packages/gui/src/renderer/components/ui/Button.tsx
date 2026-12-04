import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cx } from "./cx.js";

/**
 * The app's buttons (ADR 0089, slice 5): one look each, in
 * `styles/components.css`. A surface's `className` places the button and
 * names it for its tests; it never restyles it.
 */

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "quiet"
  | "link"
  | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary: the one thing a place is for (charcoal). secondary: a raised
   *  button with a hairline. quiet: grey words, a wash under the pointer.
   *  link: royal words. danger: what cannot be taken back. */
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly pill?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "secondary",
      size = "md",
      pill = false,
      className,
      type = "button",
      ...rest
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cx(
          "btn",
          `btn--${variant}`,
          size !== "md" && `btn--${size}`,
          pill && "btn--pill",
          className,
        )}
        {...rest}
      />
    );
  },
);

export type IconButtonSize = "xs" | "sm" | "md" | "lg";

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  /** What the button does, read out in place of the glyph. */
  readonly label: string;
  /** 20, 24, 28 (the default) or 32 px square. */
  readonly size?: IconButtonSize;
  readonly round?: boolean;
  /** White over a picture (the lightbox). */
  readonly onMedia?: boolean;
  /** A toggle's pressed state, or a tool that is on. */
  readonly on?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      label,
      size = "md",
      round = false,
      onMedia = false,
      on = false,
      className,
      type = "button",
      ...rest
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        className={cx(
          "icon-btn",
          size !== "md" && `icon-btn--${size}`,
          round && "icon-btn--round",
          onMedia && "icon-btn--on-media",
          on && "is-on",
          className,
        )}
        {...rest}
      />
    );
  },
);
