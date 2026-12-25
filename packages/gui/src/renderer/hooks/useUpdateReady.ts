import { useEffect, useState } from "react";
import { useHertaBridge } from "../context/HertaBridgeContext.js";

/**
 * True while a downloaded update waits for an exit. The Settings row and the
 * Update section carry a dot then (ADR 0092): an update installs only when
 * the app exits, and nothing outside Settings → Update used to say that one
 * was waiting. Never true on a bridge without updates (the website's demo).
 */
export function useUpdateReady(): boolean {
  const { bridge } = useHertaBridge();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    let told = false;
    // The state as it is now (the window can load, or reload, after the
    // download ended), then every change. A change that lands before the
    // answer is the newer of the two.
    bridge.getUpdateState?.().then(
      (s) => {
        if (alive && !told) setReady(s.phase === "ready");
      },
      // Asked before main has its updater: the first change says it.
      () => undefined,
    );
    const off = bridge.onUpdate?.((s) => {
      told = true;
      setReady(s.phase === "ready");
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [bridge]);
  return ready;
}
