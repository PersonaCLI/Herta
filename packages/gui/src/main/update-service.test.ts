import type { AppUpdater } from "electron-updater";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdateState } from "../renderer/ipc/bridge-types.js";
import { createUpdateService, isUnreachable } from "./update-service.js";

/** Minimal fake AppUpdater: captures handlers, lets tests fire events. */
function mkUpdater(opts: { checkRejects?: Error } = {}): {
  updater: AppUpdater;
  fire: (event: string, payload?: unknown) => void;
  quitAndInstall: ReturnType<typeof vi.fn>;
  checkForUpdates: ReturnType<typeof vi.fn>;
} {
  const handlers = new Map<string, (p: unknown) => void>();
  const quitAndInstall = vi.fn();
  const checkForUpdates = vi.fn(async () => {
    if (opts.checkRejects !== undefined) throw opts.checkRejects;
    return null;
  });
  const updater = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    setFeedURL: vi.fn(),
    on: (event: string, cb: (p: unknown) => void) => {
      handlers.set(event, cb);
    },
    removeAllListeners: vi.fn(),
    checkForUpdates,
    quitAndInstall,
  } as unknown as AppUpdater;
  return {
    updater,
    fire: (event, payload) => handlers.get(event)?.(payload),
    quitAndInstall,
    checkForUpdates,
  };
}

describe("createUpdateService", () => {
  beforeEach(() => vi.useRealTimers());

  it("maps updater events to renderer states (available → downloading → ready)", () => {
    const { updater, fire } = mkUpdater();
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => states.push(s),
    });
    svc.start();
    fire("checking-for-update");
    fire("update-available", { version: "0.2.0" });
    fire("download-progress", { percent: 41.7 });
    fire("update-downloaded", { version: "0.2.0" });
    expect(states.map((s) => s.phase)).toEqual([
      "checking",
      "available",
      "downloading",
      "ready",
    ]);
    expect(states[1]?.version).toBe("0.2.0");
    expect(states[2]?.progress).toBe(42);
    expect(svc.current().phase).toBe("ready");
    svc.dispose();
  });

  it("marks the quit as real BEFORE quitAndInstall hands over, and only when it does (macOS closes windows first, 2026-09-23)", () => {
    const { updater, fire, quitAndInstall } = mkUpdater();
    const order: string[] = [];
    quitAndInstall.mockImplementation(() => order.push("quitAndInstall"));
    const beforeQuitAndInstall = vi.fn(() => order.push("beforeQuit"));
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: () => undefined,
      beforeQuitAndInstall,
    });
    svc.start();
    // Not ready: nothing hands over, so the quit must NOT be marked — a
    // stuck flag would make the next × close for real instead of hiding.
    svc.restartAndInstall();
    expect(beforeQuitAndInstall).not.toHaveBeenCalled();
    fire("update-downloaded", { version: "0.2.0" });
    svc.restartAndInstall();
    expect(order).toEqual(["beforeQuit", "quitAndInstall"]);
    svc.dispose();
  });

  it("an install that cannot update itself (Linux outside an AppImage) never checks and says so (2026-09-23)", async () => {
    const { updater, checkForUpdates } = mkUpdater();
    const sent: unknown[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => sent.push(s),
      unsupported: true,
    });
    expect(svc.current()).toEqual({ phase: "idle", unsupported: true });
    svc.start();
    await svc.checkNow();
    expect(checkForUpdates).not.toHaveBeenCalled();
    expect(svc.current()).toEqual({ phase: "idle", unsupported: true });
    svc.dispose();
  });

  it("restartAndInstall fires quitAndInstall ONLY from ready", () => {
    const { updater, fire, quitAndInstall } = mkUpdater();
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: () => undefined,
    });
    svc.start();
    svc.restartAndInstall();
    expect(quitAndInstall).not.toHaveBeenCalled();
    fire("update-downloaded", { version: "0.2.0" });
    svc.restartAndInstall();
    expect(quitAndInstall).toHaveBeenCalledTimes(1);
    svc.dispose();
  });

  it("an AUTOMATIC check failure stays silent (idle), a MANUAL one surfaces error", async () => {
    // The feed is a private repo until launch (404s) and users go offline —
    // automatic checks must never nag. Only the Settings button reports.
    const { updater, fire } = mkUpdater();
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => states.push(s),
    });
    svc.start();
    // Automatic path: the updater emits "error".
    fire("error", new Error("HttpError: 404"));
    expect(states[states.length - 1]?.phase).toBe("idle");
    // Manual path: the same error surfaces.
    const manual = svc.checkNow();
    fire("error", new Error("HttpError: 404"));
    await manual;
    expect(states[states.length - 1]?.phase).toBe("error");
    expect(states[states.length - 1]?.message).toContain("404");
    svc.dispose();
  });

  it("a manual check that fails DURING the download still surfaces the error (audit finding 8)", async () => {
    // Pre-fix `manualCheck` reset when checkForUpdates() resolved (metadata
    // fetched) — before the autoDownload it kicked off finished. A download
    // error then took the silent branch and the user who had just watched
    // "available v0.2.0 → downloading 30%" was told 已是最新 (idle).
    const { updater, fire } = mkUpdater();
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => states.push(s),
    });
    svc.start();
    const manual = svc.checkNow();
    fire("checking-for-update");
    fire("update-available", { version: "0.2.0" });
    await manual; // metadata promise settles — the download is still running
    fire("download-progress", { percent: 30 });
    fire("error", new Error("net::ERR_CONNECTION_RESET"));
    expect(states[states.length - 1]?.phase).toBe("error");
    expect(states[states.length - 1]?.message).toContain("CONNECTION_RESET");
    // A connection that dropped is a NETWORK failure — the pane points at
    // the VPN and the netdisk.
    expect(states[states.length - 1]?.network).toBe(true);
    svc.dispose();
  });

  // Owner 2026-09-09, behind a wall: "正在检查…" then "尚未检查更新" was all
  // the pane ever said. Two things were wrong: an automatic check that
  // could not REACH the feed took the silent branch, and even a manual one
  // was overwritten — checkForUpdates rejects after emitting "error", the
  // event's terminal set had cleared the latch, and the catch wrote idle.
  it("a feed that cannot be reached is reported on the AUTOMATIC path too, flagged network", () => {
    const { updater, fire } = mkUpdater();
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => states.push(s),
    });
    svc.start();
    fire("checking-for-update");
    fire("error", new Error("net::ERR_CONNECTION_CLOSED"));
    expect(states[states.length - 1]).toEqual({
      phase: "error",
      message: "net::ERR_CONNECTION_CLOSED",
      network: true,
    });
    // An answer the feed gave (404) on the automatic path stays silent.
    fire("error", new Error("HttpError: 404"));
    expect(states[states.length - 1]?.phase).toBe("idle");
    svc.dispose();
  });

  it("the rejection that follows an 'error' event does not overwrite the report with idle", async () => {
    const { updater, fire } = mkUpdater({
      checkRejects: new Error("HttpError: 404"),
    });
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => states.push(s),
    });
    svc.start();
    const manual = svc.checkNow();
    fire("error", new Error("HttpError: 404"));
    await manual;
    expect(states.map((s) => s.phase)).toEqual(["error"]);
    svc.dispose();
  });

  it("isUnreachable tells a feed that is not there from an answer it gave", () => {
    for (const m of [
      "net::ERR_CONNECTION_CLOSED",
      "net::ERR_INTERNET_DISCONNECTED",
      "connect ECONNRESET 20.205.243.166:443",
      "getaddrinfo ENOTFOUND github.com",
      "TLS handshake failed",
      "request timed out",
    ]) {
      expect(isUnreachable(m)).toBe(true);
    }
    for (const m of [
      "HttpError: 404",
      "Cannot find latest.yml in the latest release artifacts",
      "sha512 checksum mismatch",
    ]) {
      expect(isUnreachable(m)).toBe(false);
    }
  });

  it("the manual latch clears at a terminal phase — a later AUTO error is silent again", async () => {
    const { updater, fire } = mkUpdater();
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => states.push(s),
    });
    svc.start();
    // Manual flow runs to completion (ready) — the latch must clear there.
    const manual = svc.checkNow();
    fire("update-available", { version: "0.2.0" });
    await manual;
    fire("update-downloaded", { version: "0.2.0" });
    expect(states[states.length - 1]?.phase).toBe("ready");
    // A later automatic failure stays silent (the private-feed 404 case):
    // had the latch stayed, it would be reported as an error. The update
    // stays ready (ADR 0092; it used to be lost here).
    const sent = states.length;
    fire("checking-for-update");
    fire("error", new Error("HttpError: 404"));
    expect(states.length).toBe(sent);
    expect(svc.current()).toEqual({ phase: "ready", version: "0.2.0" });
    svc.dispose();
  });

  it("a rejecting checkForUpdates follows the same manual/auto policy", async () => {
    const { updater } = mkUpdater({ checkRejects: new Error("offline") });
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: (s) => states.push(s),
    });
    svc.start();
    await svc.checkNow();
    expect(states[states.length - 1]?.phase).toBe("error");
    expect(states[states.length - 1]?.message).toBe("offline");
    svc.dispose();
  });

  it("dev build without the dry-run feed: no wiring, manual check reports unsupported", async () => {
    const { updater, checkForUpdates } = mkUpdater();
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater,
      isPackaged: false,
      send: (s) => states.push(s),
    });
    svc.start();
    await svc.checkNow();
    expect(checkForUpdates).not.toHaveBeenCalled();
    expect(states[states.length - 1]?.phase).toBe("error");
    svc.dispose();
  });

  it("the dry-run feed override re-enables checks in dev via a generic provider", () => {
    const { updater } = mkUpdater();
    const svc = createUpdateService({
      updater,
      isPackaged: false,
      feedUrlOverride: "http://localhost:8099/updates",
      send: () => undefined,
    });
    svc.start();
    expect(
      (updater as unknown as { setFeedURL: ReturnType<typeof vi.fn> })
        .setFeedURL,
    ).toHaveBeenCalledWith({
      provider: "generic",
      url: "http://localhost:8099/updates",
    });
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    svc.dispose();
  });
});

describe("a downloaded update stays ready until it installs (ADR 0092, review 2026-12-24)", () => {
  function readyService(extra: { beforeQuitAndInstall?: () => void } = {}) {
    const u = mkUpdater();
    const states: UpdateState[] = [];
    const svc = createUpdateService({
      updater: u.updater,
      isPackaged: true,
      send: (s) => states.push(s),
      ...extra,
    });
    svc.start();
    u.fire("update-available", { version: "0.2.1" });
    u.fire("update-downloaded", { version: "0.2.1" });
    states.length = 0;
    return { ...u, svc, states };
  }

  it("an offline check says nothing and takes nothing away", async () => {
    const { svc, states, fire, checkForUpdates, quitAndInstall } =
      readyService();
    // Both ways a failure arrives: the event, then the rejection.
    checkForUpdates.mockImplementationOnce(async () => {
      fire("checking-for-update");
      fire("error", new Error("net::ERR_INTERNET_DISCONNECTED"));
      throw new Error("net::ERR_INTERNET_DISCONNECTED");
    });
    await svc.checkNow();
    expect(states).toEqual([]);
    expect(svc.current()).toEqual({ phase: "ready", version: "0.2.1" });
    svc.restartAndInstall();
    expect(quitAndInstall).toHaveBeenCalledTimes(1);
    svc.dispose();
  });

  it("the four-hourly check that finds the same version keeps it ready all along", () => {
    const { svc, states, fire } = readyService();
    fire("checking-for-update");
    fire("update-available", { version: "0.2.1" });
    fire("update-downloaded", { version: "0.2.1" });
    expect(states.map((s) => s.phase)).toEqual(["ready"]);
    svc.dispose();
  });

  it("a newer version ends it as its download starts: electron-updater has deleted the older installer by then", () => {
    const { svc, states, fire, quitAndInstall } = readyService();
    fire("checking-for-update");
    expect(svc.current().phase).toBe("ready");
    fire("update-available", { version: "0.2.2" });
    fire("download-progress", { percent: 40 });
    expect(states).toEqual([
      { phase: "available", version: "0.2.2" },
      { phase: "downloading", version: "0.2.2", progress: 40 },
    ]);
    // Handed over now, the app would close and nothing would be installed.
    svc.restartAndInstall();
    expect(quitAndInstall).not.toHaveBeenCalled();
    fire("update-downloaded", { version: "0.2.2" });
    expect(svc.current()).toEqual({ phase: "ready", version: "0.2.2" });
    svc.restartAndInstall();
    expect(quitAndInstall).toHaveBeenCalledTimes(1);
    svc.dispose();
  });

  it("a newer version whose download fails leaves nothing to install", () => {
    const { svc, fire, quitAndInstall } = readyService();
    fire("update-available", { version: "0.2.2" });
    fire("download-progress", { percent: 40 });
    fire("error", new Error("net::ERR_CONNECTION_RESET"));
    expect(svc.current()).toMatchObject({ phase: "error", network: true });
    svc.restartAndInstall();
    expect(quitAndInstall).not.toHaveBeenCalled();
    svc.dispose();
  });

  it("the same version fetched again, and that fails: its file is gone, and it is said", () => {
    const { svc, fire, quitAndInstall } = readyService();
    fire("checking-for-update");
    fire("update-available", { version: "0.2.1" });
    fire("error", new Error("net::ERR_CONNECTION_RESET"));
    expect(svc.current()).toMatchObject({ phase: "error", network: true });
    svc.restartAndInstall();
    expect(quitAndInstall).not.toHaveBeenCalled();
    svc.dispose();
  });

  it("a Mac's own updater refuses the file after it was announced: no button is left that does nothing", () => {
    const { svc, states, fire, quitAndInstall } = readyService();
    fire("error", new Error("Code signature did not pass validation"));
    expect(states).toEqual([{ phase: "idle" }]);
    svc.restartAndInstall();
    expect(quitAndInstall).not.toHaveBeenCalled();
    svc.dispose();
  });

  it("a Mac's own updater refuses it after the restart was asked for: it is said, and the next one can be tried", () => {
    const { svc, states, fire, quitAndInstall } = readyService();
    svc.restartAndInstall();
    fire("error", new Error("Code signature did not pass validation"));
    expect(states).toEqual([
      { phase: "error", message: "Code signature did not pass validation" },
    ]);
    fire("update-downloaded", { version: "0.2.1" });
    svc.restartAndInstall();
    expect(quitAndInstall).toHaveBeenCalledTimes(2);
    svc.dispose();
  });

  it("a feed that no longer offers it changes nothing: it still installs on exit", () => {
    const { svc, states, fire } = readyService();
    fire("checking-for-update");
    fire("update-not-available");
    expect(states).toEqual([]);
    expect(svc.current().phase).toBe("ready");
    svc.dispose();
  });

  it("hands over once: a second press while the app is closing starts no second installer", () => {
    const { svc, quitAndInstall } = readyService();
    svc.restartAndInstall();
    svc.restartAndInstall();
    expect(quitAndInstall).toHaveBeenCalledTimes(1);
    svc.dispose();
  });

  it("an installer that would not start is reported, and is no longer offered", () => {
    const { svc, states, fire, quitAndInstall } = readyService();
    quitAndInstall.mockImplementation(() =>
      fire("error", new Error("No update filepath provided")),
    );
    svc.restartAndInstall();
    expect(states).toEqual([
      { phase: "error", message: "No update filepath provided" },
    ]);
    // The next check brings it back, and then it can be tried again.
    fire("update-downloaded", { version: "0.2.1" });
    quitAndInstall.mockReset();
    svc.restartAndInstall();
    expect(quitAndInstall).toHaveBeenCalledTimes(1);
    svc.dispose();
  });
});

describe("createUpdateService — automatic-cycle toggle (2026-07-12)", () => {
  it("autoEnabled: false starts with NO launch/interval checks; manual checkNow still works", async () => {
    vi.useFakeTimers();
    const { updater, checkForUpdates } = mkUpdater();
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      autoEnabled: false,
      send: () => {},
    });
    svc.start();
    await vi.advanceTimersByTimeAsync(5 * 60 * 60 * 1000); // past launch + interval
    expect(checkForUpdates).not.toHaveBeenCalled();
    await svc.checkNow(); // user-initiated = consent, works regardless
    expect(checkForUpdates).toHaveBeenCalledTimes(1);
    svc.dispose();
    vi.useRealTimers();
  });

  it("setAutoEnabled(false) mid-run cancels the cycle; (true) checks once and resumes it", async () => {
    vi.useFakeTimers();
    const { updater, checkForUpdates } = mkUpdater();
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      send: () => {},
    });
    svc.start();
    await vi.advanceTimersByTimeAsync(16_000); // launch check fires
    expect(checkForUpdates).toHaveBeenCalledTimes(1);
    svc.setAutoEnabled(false);
    await vi.advanceTimersByTimeAsync(9 * 60 * 60 * 1000);
    expect(checkForUpdates).toHaveBeenCalledTimes(1); // cycle cancelled
    svc.setAutoEnabled(true);
    expect(checkForUpdates).toHaveBeenCalledTimes(2); // immediate re-enable check
    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000 + 1000);
    expect(checkForUpdates).toHaveBeenCalledTimes(3); // interval resumed
    svc.dispose();
    vi.useRealTimers();
  });

  it("setAutoEnabled before start() is only a value change (start applies it)", async () => {
    vi.useFakeTimers();
    const { updater, checkForUpdates } = mkUpdater();
    const svc = createUpdateService({
      updater,
      isPackaged: true,
      autoEnabled: false,
      send: () => {},
    });
    svc.setAutoEnabled(true); // before start: no timers yet, no check
    expect(checkForUpdates).not.toHaveBeenCalled();
    svc.start();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(checkForUpdates).toHaveBeenCalledTimes(1); // start honored the value
    svc.dispose();
    vi.useRealTimers();
  });
});
