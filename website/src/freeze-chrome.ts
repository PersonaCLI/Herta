/**
 * Demo-freeze for renderer chrome (user decision 2026-07-06): visitors get
 * hover feedback but NO response from controls that would derail the scripted
 * demo — the search + new-session topbar icons, the room's button and the
 * Settings button. The sidebar toggle (first topbar icon) stays live.
 *
 * The rail cards' ⋯ menus are live since 0.2.0: in the demo each holds what
 * the card is and one row, "hide card" (the bridge wires no workspace
 * actions), and a hidden card's icon in the top bar brings it back.
 *
 * Works WITHOUT renderer modifications: React 18 delegates events at #root,
 * so a capture-phase listener on `document` runs first; stopPropagation there
 * means React's onClick never fires. Keyboard activation (Enter/Space on a
 * focused button) dispatches a real `click` too, so it is caught as well.
 * The demo bridge stays the authority regardless — createSession is
 * idempotent and deleteSession/openSession reject what the UI shouldn't
 * reach — this layer just keeps the chrome from *appearing* broken.
 */
const FROZEN_SELECTORS = [
  ".sidebar-settings",
  // The room's button (ADR 0090): the site draws no room, so the button
  // answers hover with its name and opens nothing.
  ".room-button",
  // Flow's 查看原文 (ADR 0084): the demo issue's sources are made up, so the
  // button answers hover but opens nothing. 引用到对话 (is-primary) stays live.
  ".flow-open-acts button:not(.is-primary)",
];

export function freezeDemoChrome(): void {
  document.addEventListener(
    "click",
    (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      for (const sel of FROZEN_SELECTORS) {
        if (target.closest(sel) !== null) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
      }
      // Topbar icons by position (aria-labels are localized): 0 = sidebar
      // toggle (allowed), 1 = search, 2 = new session (both frozen).
      const icon = target.closest(".topbar .sidebar-header-icon");
      // Flow's radio (ADR 0084) sits past the frozen two and stays live: its
      // panel and the staged issue are the point. So does a hidden rail
      // card's icon, which only brings its card back.
      if (
        icon !== null &&
        !icon.classList.contains("flow-button") &&
        !icon.classList.contains("rail-card-icon")
      ) {
        const all = Array.from(
          document.querySelectorAll(".topbar .sidebar-header-icon"),
        );
        if (all.indexOf(icon) > 0) {
          e.stopPropagation();
          e.preventDefault();
        }
      }
    },
    { capture: true },
  );
}
