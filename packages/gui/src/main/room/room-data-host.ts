/**
 * Main's side of the room's data worker (ADR 0090 §5, as amended
 * 2026-12-14): start it, hand the page a port to it, and learn of its
 * death. Main never reads a byte of the room's data and relays none.
 *
 * Electron's `utilityProcess` and `MessageChannelMain` come in as
 * arguments, so this is tested under Node with stand-ins.
 */

/** What this uses of a forked utility process. */
export interface RoomDataChild {
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  postMessage(message: unknown, transfer?: unknown[]): void;
  kill(): boolean;
}

export interface RoomDataHostOptions<Port> {
  /** The data worker's bundled module (`room-data-worker?modulePath`). */
  readonly modulePath: string;
  /** The folder that holds `manifest.json`. */
  readonly roomDir: string;
  /** The folder the data lies under, beside the app's archive. */
  readonly dataRoot: string;
  /** The name the page knows the data folder by. Never a real folder. */
  readonly pageEngine: string;
  readonly fork: (
    modulePath: string,
    options: {
      serviceName: string;
      stdio: "ignore";
      env: Record<string, string>;
    },
  ) => RoomDataChild;
  /** A new channel: one end for the page, one for the data worker. */
  readonly makeChannel: () => { port1: Port; port2: Port };
  /** Called once when the data worker dies without being stopped. */
  readonly onGone: (code: number) => void;
  /** This process's environment; one name of it is passed on (Windows). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly initTimeoutMs?: number;
}

export interface RoomDataHost<Port> {
  /** Resolves when the data worker is ready to take a port. */
  readonly ready: Promise<void>;
  /**
   * A port for a page that has just loaded. The ports of the page before
   * it are closed by the data worker. Throws when the worker is not up.
   */
  portForPage(): Port;
  readonly alive: boolean;
  /** Stop the data worker. `onGone` is not called. */
  stop(): void;
}

export const ROOM_DATA_INIT_TIMEOUT_MS = 15_000;

/**
 * The data worker's environment: nothing of this process's but the one
 * name Windows needs to start a process at all. No key, no token and no
 * path of the app reaches it; it is told its folders in its first message.
 */
export function roomDataEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  return root !== undefined ? { SystemRoot: root } : {};
}

export function startRoomDataHost<Port>(
  opts: RoomDataHostOptions<Port>,
): RoomDataHost<Port> {
  let state: "starting" | "up" | "gone" | "stopped" = "starting";
  let gen = 0;
  let settle: { ok: () => void; no: (err: Error) => void } | null = null;
  const child = opts.fork(opts.modulePath, {
    serviceName: "herta-room-data",
    stdio: "ignore",
    env: roomDataEnv(opts.env ?? {}),
  });

  const fail = (err: Error): void => {
    settle?.no(err);
    settle = null;
  };
  const ready = new Promise<void>((ok, no) => {
    settle = { ok, no };
  });
  // A start that fails is the caller's to handle through `ready`; it must
  // not also be an unhandled rejection where nobody awaits it yet.
  ready.catch(() => undefined);

  const deadline = setTimeout(() => {
    if (state !== "starting") return;
    state = "stopped";
    child.kill();
    fail(new Error("the room's data worker did not start in time"));
  }, opts.initTimeoutMs ?? ROOM_DATA_INIT_TIMEOUT_MS);

  child.on("message", (raw) => {
    const m = (raw ?? {}) as Record<string, unknown>;
    if (state !== "starting") return;
    if (m.kind === "ready") {
      child.postMessage({
        kind: "init",
        roomDir: opts.roomDir,
        dataRoot: opts.dataRoot,
        pageEngine: opts.pageEngine,
      });
    } else if (m.kind === "init-ok") {
      clearTimeout(deadline);
      state = "up";
      settle?.ok();
      settle = null;
    } else if (m.kind === "init-error") {
      clearTimeout(deadline);
      state = "stopped";
      child.kill();
      fail(new Error(`the room's data worker: ${String(m.error)}`));
    }
  });

  child.on("exit", (code) => {
    clearTimeout(deadline);
    const was = state;
    state = was === "stopped" ? "stopped" : "gone";
    if (was === "starting") {
      fail(new Error(`the room's data worker exited at its start (${code})`));
    } else if (was === "up") {
      opts.onGone(code);
    }
  });

  return {
    ready,
    portForPage() {
      if (state !== "up") {
        throw new Error("the room's data worker is not running");
      }
      const { port1, port2 } = opts.makeChannel();
      gen += 1;
      child.postMessage({ kind: "port", gen }, [port2]);
      return port1;
    },
    get alive() {
      return state === "up";
    },
    stop() {
      if (state === "stopped" || state === "gone") return;
      clearTimeout(deadline);
      const was = state;
      state = "stopped";
      child.kill();
      if (was === "starting") {
        fail(new Error("the room's data worker was stopped"));
      }
    },
  };
}
