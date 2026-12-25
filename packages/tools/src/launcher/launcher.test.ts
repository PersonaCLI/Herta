import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { type LaunchEntry, ServerHostError } from "@herta/core";
import { afterEach, describe, expect, it } from "vitest";
import { entryUrl, readLaunchFile } from "./launch-file.js";
import { type HeldPort, Launcher, portAnswers } from "./launcher.js";

/** The launcher (ADR 0083 §5), against real processes on loopback. */

const dirs: string[] = [];
const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  // A killed server lets go of its directory a moment later on Windows.
  for (const d of dirs.splice(0)) {
    rmSync(d, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 100,
    });
  }
});

function workspace(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "herta-launcher-")));
  dirs.push(d);
  return d;
}

/** A port nothing listens on, found by binding and letting go. */
async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/** A dev server: prints, waits `delayMs`, then serves on its port — or
 *  exits with `exit` instead. */
function plantServer(
  ws: string,
  opts: { delayMs?: number; exit?: number } = {},
): void {
  writeFileSync(
    join(ws, "server.mjs"),
    [
      'import { createServer } from "node:http";',
      "const port = Number(process.argv[2]);",
      'console.log("starting on " + port);',
      'console.log("token=ghp_1234567890abcdefghijklmnopqrstuvwxyz0");',
      opts.exit !== undefined
        ? `console.error("boom: missing config"); process.exit(${opts.exit});`
        : `setTimeout(() => createServer((q, s) => s.end("ok")).listen(port, () => console.log("ready")), ${opts.delayMs ?? 0});`,
      "",
    ].join("\n"),
  );
}

const entryFor = (ws: string, port: number, name = "web"): LaunchEntry => ({
  name,
  command: process.execPath,
  args: ["server.mjs", String(port)],
  port,
  cwd: ws,
  url: `http://localhost:${port}/`,
  workspace: ws,
});

describe("Launcher", () => {
  it("starts an entry, waits until its port answers, logs it redacted, stops it", async () => {
    const ws = workspace();
    plantServer(ws, { delayMs: 400 });
    const port = await freePort();
    const spawned: number[] = [];
    const exited: number[] = [];
    const launcher = new Launcher({
      onSpawn: (s) => spawned.push(s.pid),
      onExit: (pid) => exited.push(pid),
    });
    const started = await launcher.start(entryFor(ws, port), {
      by: "banzhuan",
    });
    expect(started.already).toBe(false);
    expect(started.status.state).toBe("ready");
    expect(started.status.logPath).toMatch(
      /^\.herta\/logs\/servers\/web-\d{8}T\d{6}\.log$/u,
    );
    expect(await portAnswers(port)).toBe(true);
    expect(spawned).toHaveLength(1);

    const read = launcher.logs("web", 0);
    expect(read?.text).toContain("starting on");
    expect(read?.text).not.toContain("ghp_1234567890");
    const again = launcher.logs("web", read?.nextByte ?? 0);
    expect(again?.text).toBe("");

    const stopped = await launcher.stop("web");
    expect(stopped?.state).toBe("stopped");
    expect(exited).toEqual(spawned);
    expect(await portAnswers(port)).toBe(false);
    const log = readFileSync(join(ws, started.status.logPath), "utf8");
    expect(log).toContain("command: ");
    expect(log).toContain("starting on");
    expect(log).not.toContain("ghp_1234567890");
  }, 30_000);

  it("two starts of one entry at once spawn one server, and stopAll ends it (review 2026-10-30, T3)", async () => {
    const ws = workspace();
    plantServer(ws, { delayMs: 300 });
    const port = await freePort();
    const spawned: number[] = [];
    const exited: number[] = [];
    const launcher = new Launcher({
      onSpawn: (s) => spawned.push(s.pid),
      onExit: (pid) => exited.push(pid),
    });
    const [a, b] = await Promise.all([
      launcher.start(entryFor(ws, port), { by: "banzhuan" }),
      launcher.start(entryFor(ws, port), { by: "trailblazer" }),
    ]);
    expect(spawned).toHaveLength(1);
    expect([a.already, b.already].sort()).toEqual([false, true]);
    await launcher.stopAll();
    expect(exited).toEqual(spawned);
    expect(await portAnswers(port)).toBe(false);
    // A line of output is one line of the log, not one and a blank.
    const log = readFileSync(join(ws, a.status.logPath), "utf8");
    expect(log).toMatch(/starting on \d+\n\[REDACTED|starting on \d+\ntoken=/u);
    expect(log).not.toMatch(/starting on \d+\n\n/u);
  }, 30_000);

  it("a step's Stop ends its wait on a start it joined; the start goes on (review 2026-11-05, M4)", async () => {
    const ws = workspace();
    plantServer(ws, { delayMs: 1_500 });
    const port = await freePort();
    const launcher = new Launcher();
    const first = launcher.start(entryFor(ws, port), { by: "trailblazer" });
    const stop = new AbortController();
    const joined = launcher.start(entryFor(ws, port), {
      by: "banzhuan",
      signal: stop.signal,
    });
    const refused = expect(joined).rejects.toMatchObject({ code: "aborted" });
    const pressed = performance.now();
    stop.abort();
    await refused;
    expect(performance.now() - pressed).toBeLessThan(500);
    expect((await first).already).toBe(false);
    expect(await portAnswers(port)).toBe(true);
    await launcher.stopAll();
  }, 30_000);

  it("a start during a stop waits for it and starts the server again", async () => {
    const ws = workspace();
    plantServer(ws);
    const port = await freePort();
    const spawned: number[] = [];
    const launcher = new Launcher({ onSpawn: (s) => spawned.push(s.pid) });
    await launcher.start(entryFor(ws, port), { by: "trailblazer" });
    const stopped = launcher.stop("web");
    const again = await launcher.start(entryFor(ws, port), { by: "banzhuan" });
    await stopped;
    expect(again.already).toBe(false);
    expect(spawned).toHaveLength(2);
    expect(await portAnswers(port)).toBe(true);
    await launcher.stopAll();
  }, 30_000);

  it("stopAll before the spawn stops that start too", async () => {
    const ws = workspace();
    plantServer(ws);
    const port = await freePort();
    let answer: (v: boolean) => void = () => undefined;
    const launcher = new Launcher({
      probe: () =>
        new Promise<boolean>((r) => {
          answer = r;
        }),
    });
    const start = launcher.start(entryFor(ws, port), { by: "banzhuan" });
    const refused = expect(start).rejects.toMatchObject({ code: "aborted" });
    await launcher.stopAll();
    answer(false);
    await refused;
    expect(launcher.list()).toEqual([]);
    expect(await portAnswers(port)).toBe(false);
  }, 30_000);

  it("a port that already answers starts nothing", async () => {
    const ws = workspace();
    plantServer(ws);
    const port = await freePort();
    const busy = (await import("node:http")).createServer((_q, s) =>
      s.end("x"),
    );
    await new Promise<void>((r) => busy.listen(port, () => r()));
    servers.push(busy as unknown as Server);
    let spawned = 0;
    const launcher = new Launcher({ onSpawn: () => (spawned += 1) });
    const started = await launcher.start(entryFor(ws, port), {
      by: "banzhuan",
    });
    expect(started.already).toBe(true);
    // Nobody here started it: it may not be this project's app.
    expect(started.from).toBe("outside");
    expect(spawned).toBe(0);
    expect(launcher.list()).toEqual([]);
  });

  describe("a port one of the app's own servers has (review 2026-12-24)", () => {
    /** A launcher whose every port answers, and what it spawned. */
    const beside = (held: HeldPort | null, answers = true) => {
      const spawned: string[] = [];
      return {
        spawned,
        launcher: new Launcher({
          elsewhere: () => held,
          probe: async () => answers,
          onSpawn: (s) => spawned.push(s.name),
        }),
      };
    };

    it("another project's server is not this entry's: nothing starts, and the holder is named", async () => {
      const mine = entryFor(workspace(), 5173);
      const theirs = entryFor(workspace(), 5173, "shop");
      const { launcher, spawned } = beside({ entry: theirs, state: "ready" });
      const err = await launcher
        .start(mine, { by: "banzhuan" })
        .catch((e: unknown) => e as ServerHostError);
      const folder = basename(theirs.cwd);
      expect(err).toMatchObject({
        code: "port_held",
        holder: { name: "shop", port: 5173, folder, own: false },
      });
      expect((err as ServerHostError).message).toContain(
        "another session's dev server shop",
      );
      expect(spawned).toEqual([]);
    });

    it("one still starting has the port too; one that ended does not", async () => {
      const ws = workspace();
      const theirs = entryFor(workspace(), 5173);
      await expect(
        beside({ entry: theirs, state: "starting" }, false).launcher.start(
          entryFor(ws, 5173),
          { by: "banzhuan" },
        ),
      ).rejects.toMatchObject({ code: "port_held" });
      plantServer(ws);
      const port = await freePort();
      const launcher = new Launcher({
        elsewhere: () => ({ entry: entryFor(ws, port, "x"), state: "exited" }),
      });
      const started = await launcher.start(entryFor(ws, port), {
        by: "banzhuan",
      });
      expect(started.already).toBe(false);
      expect(launcher.holding(port)?.state).toBe("ready");
      // This session's own, under another entry's name.
      await expect(
        launcher.start(
          { ...entryFor(ws, port, "docs"), args: ["docs.mjs"] },
          { by: "banzhuan" },
        ),
      ).rejects.toMatchObject({
        code: "port_held",
        holder: { name: "web", own: true },
      });
      await launcher.stopAll();
      expect(launcher.holding(port)).toBeNull();
    }, 30_000);

    it("two starts on a free port at one moment: the second to look is refused", async () => {
      const port = await freePort();
      const [a, b] = [workspace(), workspace()];
      plantServer(a, { delayMs: 200 });
      plantServer(b, { delayMs: 200 });
      const one: Launcher = new Launcher({ elsewhere: (p) => two.holding(p) });
      const two: Launcher = new Launcher({ elsewhere: (p) => one.holding(p) });
      const starts = await Promise.allSettled([
        one.start(entryFor(a, port), { by: "banzhuan" }),
        two.start(entryFor(b, port, "shop"), { by: "trailblazer" }),
      ]);
      expect(starts.map((s) => s.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      const refused = starts.find((s) => s.status === "rejected");
      expect(refused?.reason).toMatchObject({ code: "port_held" });
      await Promise.all([one.stopAll(), two.stopAll()]);
      expect([one.holding(port), two.holding(port)]).toEqual([null, null]);
    }, 30_000);

    it("this session's own under another name is told by its own, with its log", async () => {
      const ws = workspace();
      plantServer(ws);
      const port = await freePort();
      const launcher = new Launcher();
      const web = await launcher.start(entryFor(ws, port), { by: "banzhuan" });
      const again = await launcher.start(
        {
          ...entryFor(ws, port, "admin"),
          url: `http://localhost:${port}/admin`,
        },
        { by: "banzhuan" },
      );
      expect(again).toMatchObject({
        already: true,
        from: "session",
        status: {
          name: "web",
          logPath: web.status.logPath,
          url: `http://localhost:${port}/admin`,
        },
      });
      await launcher.stopAll();
    }, 30_000);

    it("the same command in the same folder is this project's, whichever session started it", async () => {
      const ws = workspace();
      const { launcher, spawned } = beside({
        entry: entryFor(ws, 5173, "app"),
        state: "ready",
      });
      expect(
        await launcher.start(entryFor(ws, 5173), { by: "banzhuan" }),
      ).toMatchObject({ already: true, from: "project" });
      expect(spawned).toEqual([]);
    });
  });

  it("one that exits before its port answers fails with the end of its log", async () => {
    const ws = workspace();
    plantServer(ws, { exit: 3 });
    const launcher = new Launcher();
    const err = await launcher
      .start(entryFor(ws, await freePort()), { by: "banzhuan" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServerHostError);
    expect((err as ServerHostError).code).toBe("exited");
    expect((err as ServerHostError).tail).toContain("boom: missing config");
    expect(launcher.status("web")?.state).toBe("exited");
  }, 30_000);

  it("one that never answers is stopped at the bound", async () => {
    const ws = workspace();
    plantServer(ws, { delayMs: 60_000 });
    const launcher = new Launcher({ readyTimeoutMs: 800 });
    const err = await launcher
      .start(entryFor(ws, await freePort()), { by: "banzhuan" })
      .catch((e: unknown) => e);
    expect((err as ServerHostError).code).toBe("timeout");
    expect(launcher.status("web")?.state).toBe("stopped");
  }, 30_000);

  it("a program that is not there fails to spawn", async () => {
    const ws = workspace();
    const port = await freePort();
    const launcher = new Launcher();
    const err = await launcher
      .start(
        { ...entryFor(ws, port), command: "herta-no-such-program-xyz" },
        { by: "trailblazer" },
      )
      .catch((e: unknown) => e);
    expect((err as ServerHostError).code).toBe("spawn_failed");
    // The port is free for the next.
    expect(launcher.holding(port)).toBeNull();
  });
});

describe("herta.launch.json", () => {
  it("reads entries: argv, port, cwd inside the workspace, the page's address", async () => {
    const ws = workspace();
    mkdirSync(join(ws, "apps", "web"), { recursive: true });
    writeFileSync(
      join(ws, "herta.launch.json"),
      JSON.stringify({
        version: 1,
        servers: [
          {
            name: "web",
            command: "npm",
            args: ["run", "dev"],
            port: 5173,
            cwd: "apps/web",
          },
          {
            name: "api",
            command: "node",
            args: ["api.mjs"],
            port: 3000,
            url: "/health",
          },
        ],
      }),
    );
    const file = await readLaunchFile(ws);
    expect(file.ok).toBe(true);
    if (!file.ok) return;
    expect(file.entries.map((e) => [e.name, e.url])).toEqual([
      ["web", "http://localhost:5173/"],
      ["api", "http://localhost:3000/health"],
    ]);
    expect(file.entries[0]?.cwd.endsWith(join("apps", "web"))).toBe(true);
  });

  it("refuses a missing file, a cwd outside, a public url, a duplicate name", async () => {
    const ws = workspace();
    expect(await readLaunchFile(ws)).toMatchObject({
      ok: false,
      code: "no_launch_file",
    });
    const bad = async (servers: unknown[]) => {
      writeFileSync(
        join(ws, "herta.launch.json"),
        JSON.stringify({ version: 1, servers }),
      );
      return readLaunchFile(ws);
    };
    const one = { name: "web", command: "npm", port: 5173 };
    expect(await bad([{ ...one, cwd: "../elsewhere" }])).toMatchObject({
      code: "bad_launch_file",
    });
    expect(await bad([{ ...one, url: "https://example.com/" }])).toMatchObject({
      code: "bad_launch_file",
    });
    expect(await bad([one, one])).toMatchObject({ code: "bad_launch_file" });
    expect(await bad([{ ...one, shell: "npm run dev" }])).toMatchObject({
      code: "bad_launch_file",
    });
    writeFileSync(join(ws, "herta.launch.json"), "{ not json");
    expect(await readLaunchFile(ws)).toMatchObject({ code: "bad_launch_file" });
  });

  it("a url is a path or an address on this machine", () => {
    expect(entryUrl(5173, undefined)).toBe("http://localhost:5173/");
    expect(entryUrl(5173, "/login")).toBe("http://localhost:5173/login");
    expect(entryUrl(5173, "http://127.0.0.1:5173/app")).toBe(
      "http://127.0.0.1:5173/app",
    );
    expect(entryUrl(5173, "http://example.com/")).toBeNull();
  });
});

describe.skipIf(process.platform === "win32")(
  "Launcher — a command that backgrounds its server (Mac findings 2026-10-24, item 9)",
  () => {
    const shEntry = (ws: string, port: number, line: string): LaunchEntry => ({
      ...entryFor(ws, port),
      command: "sh",
      args: ["-c", line],
    });

    it("exits before its port answers: what it left is ended, not left holding the port", async () => {
      const ws = workspace();
      plantServer(ws, { delayMs: 400 });
      const port = await freePort();
      const launcher = new Launcher();
      const err = await launcher
        .start(
          shEntry(
            ws,
            port,
            `"${process.execPath}" server.mjs ${port} > /dev/null 2>&1 &`,
          ),
          { by: "banzhuan" },
        )
        .catch((e: unknown) => e);
      expect((err as ServerHostError).code).toBe("exited");
      await new Promise((r) => setTimeout(r, 900));
      expect(await portAnswers(port)).toBe(false);
    }, 30_000);

    it("answered, then its command exited: stop still ends the server", async () => {
      const ws = workspace();
      plantServer(ws);
      const port = await freePort();
      const launcher = new Launcher();
      await launcher.start(
        shEntry(
          ws,
          port,
          `"${process.execPath}" server.mjs ${port} > /dev/null 2>&1 & sleep 1`,
        ),
        { by: "banzhuan" },
      );
      expect(await portAnswers(port)).toBe(true);
      await new Promise((r) => setTimeout(r, 1_500));
      expect(launcher.status("web")?.state).toBe("exited");
      expect(await portAnswers(port)).toBe(true);
      await launcher.stopAll();
      await new Promise((r) => setTimeout(r, 200));
      expect(await portAnswers(port)).toBe(false);
    }, 30_000);
  },
);
