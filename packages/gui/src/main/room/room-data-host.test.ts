import { describe, expect, it, vi } from "vitest";
import {
  type RoomDataChild,
  roomDataEnv,
  startRoomDataHost,
} from "./room-data-host.js";

interface FakeChild extends RoomDataChild {
  say(message: unknown): void;
  exit(code: number): void;
  posted: { message: unknown; transfer: unknown[] | undefined }[];
  killed: number;
}

function fakeChild(): FakeChild {
  const messages: ((m: unknown) => void)[] = [];
  const exits: ((code: number) => void)[] = [];
  const child: FakeChild = {
    posted: [],
    killed: 0,
    on(event: string, listener: never) {
      if (event === "message") messages.push(listener);
      else exits.push(listener);
      return child;
    },
    postMessage(message, transfer) {
      child.posted.push({ message, transfer });
    },
    kill() {
      child.killed += 1;
      return true;
    },
    say(message) {
      for (const l of messages) l(message);
    },
    exit(code) {
      for (const l of exits) l(code);
    },
  };
  return child;
}

function start(over: { initTimeoutMs?: number } = {}) {
  const child = fakeChild();
  const forked: unknown[] = [];
  const gone: number[] = [];
  let channels = 0;
  const host = startRoomDataHost<string>({
    modulePath: "/app/out/main/room-data-worker.js",
    roomDir: "/app/room",
    dataRoot: "/app-data/room",
    pageEngine: "X:/room",
    fork: (modulePath, options) => {
      forked.push({ modulePath, options });
      return child;
    },
    makeChannel: () => {
      channels += 1;
      return { port1: `page-${channels}`, port2: `worker-${channels}` };
    },
    onGone: (code) => gone.push(code),
    env: { SystemRoot: "C:\\Windows", DEEPSEEK_API_KEY: "secret", PATH: "x" },
    ...over,
  });
  return { child, host, forked, gone };
}

describe("roomDataEnv", () => {
  it("passes on the one name Windows needs and nothing else", () => {
    expect(
      roomDataEnv({ SystemRoot: "C:\\Windows", HOME: "/h", API_KEY: "k" }),
    ).toEqual({ SystemRoot: "C:\\Windows" });
    expect(roomDataEnv({ SYSTEMROOT: "C:\\Windows" })).toEqual({
      SystemRoot: "C:\\Windows",
    });
    expect(roomDataEnv({ HOME: "/h", PATH: "/bin" })).toEqual({});
  });
});

describe("startRoomDataHost", () => {
  it("forks with no output and a bare environment, then tells the worker its folders", async () => {
    const { child, host, forked } = start();
    expect(forked).toEqual([
      {
        modulePath: "/app/out/main/room-data-worker.js",
        options: {
          serviceName: "herta-room-data",
          stdio: "ignore",
          env: { SystemRoot: "C:\\Windows" },
        },
      },
    ]);
    expect(host.alive).toBe(false);
    child.say({ kind: "ready" });
    expect(child.posted).toEqual([
      {
        message: {
          kind: "init",
          roomDir: "/app/room",
          dataRoot: "/app-data/room",
          pageEngine: "X:/room",
        },
        transfer: undefined,
      },
    ]);
    child.say({ kind: "init-ok" });
    await host.ready;
    expect(host.alive).toBe(true);
  });

  it("hands each page a port of its own, the other end to the worker", async () => {
    const { child, host } = start();
    expect(() => host.portForPage()).toThrow(/not running/);
    child.say({ kind: "ready" });
    child.say({ kind: "init-ok" });
    await host.ready;
    expect(host.portForPage()).toBe("page-1");
    expect(host.portForPage()).toBe("page-2");
    expect(child.posted.slice(1)).toEqual([
      { message: { kind: "port", gen: 1 }, transfer: ["worker-1"] },
      { message: { kind: "port", gen: 2 }, transfer: ["worker-2"] },
    ]);
  });

  it("tells of the worker's death once, and hands no port after it", async () => {
    const { child, host, gone } = start();
    child.say({ kind: "ready" });
    child.say({ kind: "init-ok" });
    await host.ready;
    child.exit(9);
    expect(gone).toEqual([9]);
    expect(host.alive).toBe(false);
    expect(() => host.portForPage()).toThrow(/not running/);
  });

  it("a stop is not a death", async () => {
    const { child, host, gone } = start();
    child.say({ kind: "ready" });
    child.say({ kind: "init-ok" });
    await host.ready;
    host.stop();
    host.stop();
    expect(child.killed).toBe(1);
    child.exit(0);
    expect(gone).toEqual([]);
  });

  it("fails its start on the worker's own error, and stops it", async () => {
    const { child, host, gone } = start();
    child.say({ kind: "ready" });
    child.say({ kind: "init-error", error: "no manifest" });
    await expect(host.ready).rejects.toThrow(/no manifest/);
    expect(child.killed).toBe(1);
    child.exit(1);
    expect(gone).toEqual([]);
  });

  it("fails its start when the worker exits first", async () => {
    const { child, host, gone } = start();
    child.exit(3);
    await expect(host.ready).rejects.toThrow(/exited at its start \(3\)/);
    expect(gone).toEqual([]);
  });

  it("fails its start, and stops the worker, when it does not answer in time", async () => {
    vi.useFakeTimers();
    try {
      const { child, host } = start({ initTimeoutMs: 1000 });
      child.say({ kind: "ready" });
      vi.advanceTimersByTime(1001);
      await expect(host.ready).rejects.toThrow(/did not start in time/);
      expect(child.killed).toBe(1);
      // A late answer changes nothing.
      child.say({ kind: "init-ok" });
      expect(host.alive).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a stop during the start fails the start", async () => {
    const { host } = start();
    host.stop();
    await expect(host.ready).rejects.toThrow(/was stopped/);
  });
});
