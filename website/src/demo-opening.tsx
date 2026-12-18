/**
 * The site's stand-in for the opening (owner 2026-12-19: the site transfers
 * as little as it can). The web shows no ASCII opening (owner 2026-07-06),
 * but until now the app's own overlay still ran unseen: it fetched one of
 * the opening's segments (190 to 370 KB after gzip, the largest file of a
 * visit) and kept the workbench hidden until the unseen play reached its
 * fade. This one draws nothing, fetches nothing and reports the opening
 * over at once. It never closes the launch gate, which is open by default,
 * so nothing waits on it.
 * Aliased over `Opening/OpeningAscii.js` in vite.config.ts.
 */
import { useEffect, useRef } from "react";

export interface OpeningAsciiProps {
  readonly onDone: () => void;
  readonly onFadeStart?: () => void;
}

export function OpeningAscii(props: OpeningAsciiProps): null {
  const said = useRef(false);
  useEffect(() => {
    if (said.current) return;
    said.current = true;
    props.onFadeStart?.();
    props.onDone();
  });
  return null;
}
