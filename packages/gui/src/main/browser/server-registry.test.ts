import type { ServerStatus } from "@herta/core";
import { describe, expect, it, vi } from "vitest";

/**
 * The window's dev servers as the window closes (Mac check, 2026-10-24): a
 * server's exit, reported as `dispose` stopped it, reached the destroyed
 * window and threw in main. The launcher is faked to the options the
 * registry hands it.
 */
interface FakeLauncher {
  readonly opts: {
    readonly onExit?: (pid: number) => void;
    readonly onChange?: (status: ServerStatus) => void;
    readonly elsewhere?: (port: number) => unknown;
  };
  stopped: boolean;
  held: { readonly port: number } | null;
}

const h = vi.hoisted(() => ({ launchers: [] as FakeLauncher[] }));

vi.mock("@herta/tools", () => ({
  Launcher: class {
    stopped = false;
    held: FakeLauncher["held"] = null;
    holding(port: number): unknown {
      return this.held?.port === port ? this.held : null;
    }
    constructor(readonly opts: FakeLauncher["opts"]) {
      h.launchers.push(this);
    }
    async stopAll(): Promise<void> {
      this.stopped = true;
    }
  },
}));

const { ServerRegistry } = await import("./server-registry.js");

const status = (state: ServerStatus["state"]): ServerStatus => ({
  name: "web",
  state,
  port: 5180,
  url: "http://localhost:5180/",
  command: "npm run dev",
  by: "trailblazer",
  logPath: ".herta/logs/servers/web.log",
});

describe("the window's dev servers as it closes (ADR 0083 §5)", () => {
  it("reports to no one once disposed; the journal still hears the exit", async () => {
    const changed = vi.fn();
    const ready = vi.fn();
    const exited = vi.fn(async () => undefined);
    const registry = new ServerRegistry({ changed, ready });
    registry.attachJournal({ spawned: async () => undefined, exited });
    registry.forSession("s1");
    const launcher = h.launchers[0];
    launcher?.opts.onChange?.(status("ready"));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledWith("s1", "http://localhost:5180/");

    await registry.dispose();
    expect(launcher?.stopped).toBe(true);
    launcher?.opts.onChange?.(status("stopped"));
    launcher?.opts.onExit?.(4242);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(exited).toHaveBeenCalledWith(4242);
  });
});

describe("two sessions, one port (review 2026-12-24)", () => {
  it("a launcher learns what the others run on a port, never what it runs itself", async () => {
    const registry = new ServerRegistry();
    registry.forSession("a");
    const a = h.launchers.at(-1);
    registry.forSession("b");
    const b = h.launchers.at(-1);
    if (a === undefined || b === undefined) throw new Error("no launchers");
    a.held = { port: 5173 };
    expect(b.opts.elsewhere?.(5173)).toBe(a.held);
    expect(b.opts.elsewhere?.(3000)).toBeNull();
    expect(a.opts.elsewhere?.(5173)).toBeNull();
    // A deleted session's launcher is out of it.
    await registry.closeSession("a");
    expect(b.opts.elsewhere?.(5173)).toBeNull();
  });
});

describe("a session is deleted (ADR 0091)", () => {
  it("resolves only once its servers have stopped: they hold the folder that goes next", async () => {
    const registry = new ServerRegistry();
    registry.forSession("s9");
    const launcher = h.launchers.at(-1) as FakeLauncher & {
      stopAll(): Promise<void>;
    };
    let stop: () => void = () => undefined;
    launcher.stopAll = () =>
      new Promise((r) => {
        stop = () => {
          launcher.stopped = true;
          r();
        };
      });
    let closed = false;
    const closing = registry.closeSession("s9").then(() => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);
    stop();
    await closing;
    expect(launcher.stopped).toBe(true);
    // A session with no servers has nothing to wait for.
    await registry.closeSession("other");
  });
});
