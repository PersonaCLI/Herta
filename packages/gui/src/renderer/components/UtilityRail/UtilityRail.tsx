import { useEffect, useRef, useState } from "react";
import { useChildrenGlide } from "../../hooks/useChildrenGlide.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { CARD_SLIDE_MS } from "./card-motion.js";
import { DeviceCard } from "./DeviceCard.js";
import { RepoCard } from "./RepoCard.js";
import { useRailCardHidden } from "./rail-cards.js";
import { TraceCard } from "./TraceCard.js";

/** The device card through a hide and a return (owner 2026-12-04): it
 *  slides out, and unmounts only after the slide — so its scene stops
 *  drawing then — and on return mounts sliding in. A first mount (the rail
 *  arriving) does not slide: the rail brings it. */
function useDevicePresence(hidden: boolean): {
  readonly mounted: boolean;
  readonly hiding: boolean;
  readonly returning: boolean;
} {
  const [mounted, setMounted] = useState(!hidden);
  const [returning, setReturning] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    if (!hidden) {
      setReturning(true);
      setMounted(true);
      return undefined;
    }
    const t = window.setTimeout(() => setMounted(false), CARD_SLIDE_MS);
    return () => window.clearTimeout(t);
  }, [hidden]);
  return { mounted, hiding: hidden, returning };
}

export function UtilityRail(): JSX.Element {
  // A card the Trailblazer hid from its ⋯ menu slides out and is then not
  // rendered at all, so its work stops with it (rail-cards.ts); its icon
  // stands in the top bar until a click brings it back, sliding in. The
  // cards around it glide into place, and the rail keeps its space.
  const deviceHidden = useRailCardHidden("device");
  const repoHidden = useRailCardHidden("repo");
  const device = useDevicePresence(deviceHidden);
  const railRef = useRef<HTMLElement>(null);
  useChildrenGlide(railRef, useReducedMotion());
  return (
    <aside ref={railRef} className="utility-rail" data-testid="utility-rail">
      {device.mounted && (
        <DeviceCard hiding={device.hiding} returning={device.returning} />
      )}
      {/* The workspace's repository, under the device (ADR 0058) — present
          whenever the workspace is a repository and not hidden; it slides
          out and unmounts itself when hidden. */}
      <RepoCard hidden={repoHidden} />
      {/* What 板砖 is doing, in phases, with the live pane under the step in
          flight (ADR 0073) — present while a dispatch works, and for a beat
          after it settles. Never hidden: it is the run in flight. */}
      <TraceCard />
    </aside>
  );
}
