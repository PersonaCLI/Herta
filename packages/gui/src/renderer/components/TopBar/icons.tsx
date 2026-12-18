/**
 * Inline outline icons for the TopBar controls.
 *
 * Rendered inline (NOT via `<img>`) so CSS can drive `stroke-width` and
 * `color` on hover / focus / active — a raster PNG or an SVG loaded through
 * `<img>` is opaque to CSS and can't be re-stroked. See
 * `.sidebar-header-icon-svg` in `surfaces/sidebar.css` for the rest→hover
 * transition (light grey → deepened dark, 1.5 → 2 stroke).
 *
 * Paths are the Heroicons-style outline glyphs from
 * `reference_UX_design/icons/*_outline.svg`. Stroke width is intentionally
 * NOT set as an attribute here — CSS owns it so hover can change it.
 */

import type { CSSProperties } from "react";
import type { DeviceLed } from "../UtilityRail/device-state.js";

function IconSvg(props: {
  readonly dataIcon: string;
  readonly children: JSX.Element;
}): JSX.Element {
  return (
    <svg
      className="sidebar-header-icon-svg"
      data-icon={props.dataIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {props.children}
    </svg>
  );
}

export function PanelToggleIcon(): JSX.Element {
  return (
    <IconSvg dataIcon="panel-toggle">
      <path d="M9 4.5v15m-4.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125Z" />
    </IconSvg>
  );
}

export function SearchIcon(): JSX.Element {
  return (
    <IconSvg dataIcon="search">
      <path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
    </IconSvg>
  );
}

/** The browser's page tab (ADR 0083 §2): a globe. */
export function GlobeIcon(): JSX.Element {
  return (
    <IconSvg dataIcon="globe">
      <path d="M12 21a9.004 9.004 0 0 0 8.716-6.747M12 21a9.004 9.004 0 0 1-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 0 1 7.843 4.582M12 3a8.997 8.997 0 0 0-7.843 4.582m15.686 0A11.953 11.953 0 0 1 12 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0 1 21 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0 1 12 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 0 1 3 12c0-1.605.42-3.113 1.157-4.418" />
    </IconSvg>
  );
}

/** The device card, hidden (owner 2026-12-04): the device's block and its
 *  ring. With `led`, the ring is the device's lamp — filled with the card's
 *  LED colour and breathing at its rate (device-state.ts), so the state the
 *  card would show stays in sight while the card is hidden. */
export function DeviceIcon(props: { readonly led?: DeviceLed }): JSX.Element {
  const led = props.led;
  return (
    <IconSvg dataIcon="device">
      <g>
        <rect x="7" y="3.5" width="10" height="17" rx="2.25" />
        <circle
          cx="12"
          cy="8.5"
          r={led !== undefined ? 2.6 : 1.75}
          className={led !== undefined ? "device-led" : undefined}
          style={
            led !== undefined
              ? ({
                  "--led": led.color,
                  "--led-period": `${led.periodS}s`,
                  "--led-dim": String(led.dim),
                } as CSSProperties)
              : undefined
          }
        />
      </g>
    </IconSvg>
  );
}

/** The repository card, hidden (owner 2026-12-04): a branch. */
export function RepoIcon(): JSX.Element {
  return (
    <IconSvg dataIcon="repo">
      <g>
        <circle cx="7" cy="5.5" r="2" />
        <circle cx="7" cy="18.5" r="2" />
        <circle cx="17" cy="8.5" r="2" />
        <path d="M7 7.5v9M17 10.5c0 3.5-3 4.5-10 5" />
      </g>
    </IconSvg>
  );
}

/** The room's drawing, on a 24 by 24 grid: the monitor's outline, open at
 *  its top right corner; its stand; the arrow that leaves through the
 *  corner. One list, so the top bar's button and the Settings entry draw
 *  the same thing (owner 2026-12-19: Settings still drew the monitor
 *  without its arrow). */
export const ROOM_ICON_PATHS: readonly string[] = [
  "M12.5 4.5H5.25A1.75 1.75 0 0 0 3.5 6.25v8A1.75 1.75 0 0 0 5.25 16h13.5a1.75 1.75 0 0 0 1.75-1.75V12.5",
  "M12 16v3.5M8 19.5h8",
  "M13 10.5 20.5 3M15.5 3h5v5",
];

/** The room, 离屏 (ADR 0090 §6): a small desktop monitor on its stand, and
 *  an arrow that leaves the screen through its top right corner, where the
 *  monitor's outline is open (owner 2026-12-18). */
export function RoomIcon(): JSX.Element {
  return (
    <IconSvg dataIcon="room">
      <g>
        {ROOM_ICON_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </IconSvg>
  );
}

export function NewSessionIcon(): JSX.Element {
  return (
    <IconSvg dataIcon="new-session">
      <path d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
    </IconSvg>
  );
}

/**
 * Flow's button (ADR 0084): a radio sending. Its own svg rather than
 * `IconSvg`, because its two waves are separate paths. While an issue is
 * being gathered they pulse outward in turn (owner 2026-10-31: "dynamic,
 * since it is like a radio"); once it is ready they light up outward once
 * and hold still, so motion means "still gathering" and nothing else (owner
 * 2026-10-31: the same animation for both hid when the issue was ready). At
 * rest it takes the shared grey → dark, 1.5 → 2 stroke on hover, as every
 * icon here does.
 */
export type FlowRadioState = "rest" | "gathering" | "ready";

export function FlowRadioIcon(props: {
  readonly state: FlowRadioState;
}): JSX.Element {
  return (
    <svg
      className={`sidebar-header-icon-svg flow-radio${props.state === "rest" ? "" : ` is-${props.state}`}`}
      data-icon="flow"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle
        className="flow-radio-core"
        cx="12"
        cy="12"
        r="1.6"
        fill="currentColor"
      />
      <path
        className="flow-radio-wave flow-radio-wave--near"
        d="M8.2 15.8a5.4 5.4 0 0 1 0-7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6"
      />
      <path
        className="flow-radio-wave flow-radio-wave--far"
        d="M5.4 18.6a9.4 9.4 0 0 1 0-13.2M18.6 5.4a9.4 9.4 0 0 1 0 13.2"
      />
    </svg>
  );
}
