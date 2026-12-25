import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listProcesses, processTree } from "../process-reap.js";
import { removeTmpDir } from "../testing/tmp-workspace.js";
import { findBash } from "./find-bash.js";
import { PersistentShell } from "./persistent-shell.js";
import { makeMsysPaths, pathsFromProbe, shellPathsFor } from "./shell-paths.js";

// Real bash processes: comfortably over the 5 s default under suite load; the
// hook budget covers removeTmpDir's patient teardown on Windows. A test that
// starts more than one shell, or reads the process table, says its own.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** The process-table query's budget: on Windows a PowerShell start and a WMI
 *  read, past its own 20 s default in a loaded suite (2026-11-03). */
const QUERY_MS = 60_000;

const BASH = findBash();
const d = describe.skipIf(BASH === null);

let ws: string;
let shell: PersistentShell;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(join(tmpdir(), "psh-")));
  shell = new PersistentShell({ bashPath: BASH as string, workspaceRoot: ws });
});
afterEach(async () => {
  await shell.kill();
  await removeTmpDir(ws);
});

d("PersistentShell (real bash)", () => {
  it.skipIf(process.platform !== "win32")(
    "says its own Windows pid — the shell under the launcher, above what it runs (ADR 0071 §1.6)",
    async () => {
      const said: number[] = [];
      const own = new PersistentShell({
        bashPath: BASH as string,
        workspaceRoot: ws,
        onShellPid: (pid) => said.push(pid),
      });
      try {
        const r = await own.run(
          "sleep 30 >/dev/null 2>&1 & cat /proc/$!/winpid",
          { timeoutMs: 10_000 },
        );
        // The protocol line never reaches a command's output.
        expect(r.output).not.toContain("__HERTA_PD_");
        const sleeper = Number(r.output.trim());
        expect(said).toHaveLength(1);
        const rows = await listProcesses({ timeoutMs: QUERY_MS });
        const shellRow = rows.find((row) => row.pid === said[0]);
        expect(shellRow).toBeDefined();
        // Windows' parent ids do not lead from the shell to the command
        // (Cygwin's fork/exec); MSYS's process group does.
        expect(said[0]).not.toBe(sleeper);
        expect(
          processTree(rows, {
            pid: said[0] as number,
            startedAt: shellRow?.startedAt as number,
          }),
        ).toContain(said[0]);
      } finally {
        await own.kill();
      }
    },
    QUERY_MS + 30_000,
  );

  it.skipIf(process.platform !== "win32")(
    "kill() ends a job the shell backgrounded, on Windows too (2026-09-28)",
    async () => {
      // `taskkill /T` from the launcher never reached it: the job's Windows
      // parent is a forked bash that exited on exec. A dev server started
      // with `&` outlived every brief.
      const r = await shell.run(
        "sleep 45 >/dev/null 2>&1 & cat /proc/$!/winpid",
        { timeoutMs: 10_000 },
      );
      const job = Number(r.output.trim());
      const alive = (pid: number): boolean => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      expect(alive(job)).toBe(true);
      try {
        await shell.kill();
        const until = Date.now() + 5_000;
        while (alive(job) && Date.now() < until) {
          await new Promise((res) => setTimeout(res, 100));
        }
        expect(alive(job)).toBe(false);
      } finally {
        if (alive(job)) process.kill(job);
      }
    },
  );

  it.skipIf(process.platform !== "win32")(
    "kill() also ends what a shell that exited on its own left in its group",
    async () => {
      // `nohup`: a plain `&` job dies with the shell's exit; this one usually
      // does not, and then only the group still leads to it. Under a loaded
      // suite it sometimes goes down with the shell's launcher anyway — then
      // there is nothing left to end, and the test still holds kill() to
      // leaving nothing running and forgetting the group.
      const r = await shell.run(
        "nohup sleep 45 >/dev/null 2>&1 & cat /proc/$!/winpid",
        { timeoutMs: 10_000 },
      );
      const job = Number(r.output.trim());
      const exited = await shell.run("exit 1", { timeoutMs: 10_000 });
      expect(exited.shellExited).toBe(true);
      const alive = (pid: number): boolean => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      try {
        // The exited shell's group is remembered whether or not the job
        // outlived it: only kill() can read MSYS to find out.
        expect(shell.isRunning()).toBe(true);
        await shell.kill();
        const until = Date.now() + 5_000;
        while (alive(job) && Date.now() < until) {
          await new Promise((res) => setTimeout(res, 100));
        }
        expect(alive(job)).toBe(false);
        expect(shell.isRunning()).toBe(false);
      } finally {
        if (alive(job)) process.kill(job);
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "a job backgrounded before the shell EXITED is still counted and killed at brief end (2026-09-23)",
    async () => {
      // The dev-server shape: background it, then a later call ends the
      // shell (`set -e` + a failure, or a plain `exit`).
      const r = await shell.run("sleep 60 >/dev/null 2>&1 & echo $!", {
        timeoutMs: 10_000,
      });
      const jobPid = Number(r.output.trim());
      expect(jobPid).toBeGreaterThan(0);
      const exited = await shell.run("exit 1", { timeoutMs: 10_000 });
      expect(exited.shellExited).toBe(true);
      const alive = (pid: number): boolean => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      expect(alive(jobPid)).toBe(true);
      // The shell is gone, but what it started is not: the BackgroundHost
      // must still see this entry as running, or stopAll skips it.
      expect(shell.isRunning()).toBe(true);
      await shell.kill();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(alive(jobPid)).toBe(false);
      expect(shell.isRunning()).toBe(false);
    },
  );

  it.skipIf(process.platform === "win32")(
    "a shell that exits with nothing behind it, or that kill() ended, leaves no group id to reuse (review 2026-09-23)",
    async () => {
      const exited = await shell.run("exit 1", { timeoutMs: 10_000 });
      expect(exited.shellExited).toBe(true);
      // Nothing was backgrounded: the empty group is not remembered, so no
      // stale id sits there for a later, unrelated group to take over.
      expect(shell.isRunning()).toBe(false);
      await shell.run("true", { timeoutMs: 10_000 });
      expect(shell.isRunning()).toBe(true);
      await shell.kill();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(shell.isRunning()).toBe(false);
    },
  );

  it("runs a command, merges stderr in order, reports the exit code", async () => {
    // Natural output — the command's own trailing newline is kept. `(exit 3)`
    // in a subshell: a top-level `exit` really exits the shell (bash
    // semantics; the tool reports "[shell exited]" and respawns next call).
    const r = await shell.run("echo out; echo err 1>&2; (exit 3)", {
      timeoutMs: 10_000,
    });
    expect(r.output).toBe("out\nerr\n");
    expect(r.exitCode).toBe(3);
    expect(r.timedOut).toBe(false);
    expect(r.freshShell).toBe(true);
    expect(r.cwdReset).toBe(false);
  });

  it("reports the exit status of every stage of the last pipeline: a failure upstream of a pipe is not lost (real run 2026-11-12)", async () => {
    const piped = await shell.run("(exit 3) | cat | cat", {
      timeoutMs: 10_000,
    });
    // The line's exit code is its last stage's, as bash has it.
    expect(piped.exitCode).toBe(0);
    expect(piped.pipeStatus).toEqual([3, 0, 0]);
    // A single command is a pipeline of one.
    const single = await shell.run("(exit 4)", { timeoutMs: 10_000 });
    expect(single.exitCode).toBe(4);
    expect(single.pipeStatus).toEqual([4]);
    // The LAST pipeline: a command after the pipe replaces its statuses.
    const after = await shell.run("(exit 5) | cat; echo done", {
      timeoutMs: 10_000,
    });
    expect(after.output.trim()).toBe("done");
    expect(after.pipeStatus).toEqual([0]);
    // Neither protocol variable reaches a command's output.
    expect(piped.output).toBe("");
  });

  it("the stage statuses survive what a command leaves behind: its own IFS, `set -u`, `set -x`", async () => {
    const ifs = await shell.run("IFS=:; (exit 2) | cat", { timeoutMs: 10_000 });
    expect(ifs.pipeStatus).toEqual([2, 0]);
    const strict = await shell.run("set -u; set -x; (exit 6) | cat", {
      timeoutMs: 10_000,
    });
    expect(strict.exitCode).toBe(0);
    expect(strict.pipeStatus).toEqual([6, 0]);
    // The trailer's own lines are not traced into the output.
    expect(strict.output).not.toContain("__herta");
    // And the next call starts untraced, with the cwd it had.
    const next = await shell.run("echo ok", { timeoutMs: 10_000 });
    expect(next.output.trim()).toBe("ok");
    expect(next.pipeStatus).toEqual([0]);
  });

  it("keeps cwd, variables and functions across calls (the trained shape's persistence)", async () => {
    writeFileSync(join(ws, "a.txt"), "A\n");
    await shell.run(
      "mkdir sub && cd sub && export FOO=bar && f() { echo fn:$1; }",
      { timeoutMs: 10_000 },
    );
    const r = await shell.run("pwd; echo $FOO; f x; ls ../a.txt", {
      timeoutMs: 10_000,
    });
    expect(r.freshShell).toBe(false);
    expect(r.output.trimEnd().split("\n")).toEqual([
      expect.stringMatching(/\/sub$/),
      "bar",
      "fn:x",
      "../a.txt",
    ]);
    expect(r.cwd).toBe(join(ws, "sub"));
    expect(shell.cwd).toBe(join(ws, "sub"));
  });

  it("a stdin-reading command cannot eat the next command (stdin is /dev/null)", async () => {
    const r = await shell.run("cat", { timeoutMs: 10_000 });
    expect(r.exitCode).toBe(0);
    expect(r.output).toBe("");
    const r2 = await shell.run("echo still-alive", { timeoutMs: 10_000 });
    expect(r2.output).toBe("still-alive\n");
    expect(r2.freshShell).toBe(false);
  });

  it("heredocs work inside the wrapper (they read the script, not stdin)", async () => {
    const r = await shell.run(
      "cat > h.txt <<'EOF'\nline1\nline2\nEOF\ncat h.txt",
      { timeoutMs: 10_000 },
    );
    expect(r.exitCode).toBe(0);
    expect(r.output).toBe("line1\nline2\n");
  });

  it("a `set -e` in one call does not make the next call's first failure kill the shell", async () => {
    await shell.run("set -e; export A=1", { timeoutMs: 10_000 });
    const r = await shell.run("false; echo A=$A", { timeoutMs: 10_000 });
    expect(r.exitCode).toBe(0);
    expect(r.output).toBe("A=1\n");
    expect(r.freshShell).toBe(false);
  });

  it("`set -x` and `set -v` do not hide a call's end, and neither outlives its call (review 2026-11-10)", async () => {
    // Either one echoed the wrapper's marker line, the marker without its
    // exit code, and the call waited out its timeout and lost the shell.
    const x = await shell.run("set -x; echo hi; false", {
      timeoutMs: 10_000,
    });
    expect(x.timedOut).toBe(false);
    expect(x.exitCode).toBe(1);
    expect(x.output).toBe("+ echo hi\nhi\n+ false\n");
    const afterX = await shell.run("echo again", { timeoutMs: 10_000 });
    expect(afterX.output).toBe("again\n");
    expect(afterX.freshShell).toBe(false);

    const v = await shell.run("set -v; echo hi; (exit 4)", {
      timeoutMs: 10_000,
    });
    expect(v.timedOut).toBe(false);
    expect(v.exitCode).toBe(4);
    expect(v.output).toBe("hi\n");
    const afterV = await shell.run("echo again", { timeoutMs: 10_000 });
    expect(afterV.output).toBe("again\n");
    expect(afterV.freshShell).toBe(false);
  });

  it("a line that fails to expand is reported as failed, and leaves the shell as it was (2026-12-24)", async () => {
    // bash drops the group with all that stands behind it on its line, and
    // the marker told the LAST call's status: 0 for a line that ran nothing.
    await shell.run("true", { timeoutMs: 10_000 });
    for (const line of [
      "echo $((1/0)); echo after",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: bash's own ${…}
      "echo ${a!b}",
      "readonly R=1; R=2",
      "set -v; set -x; echo $((1/0))",
    ]) {
      const r = await shell.run(line, { timeoutMs: 10_000 });
      expect(r.timedOut, line).toBe(false);
      expect(r.exitCode, line).toBe(1);
      expect(r.output, line).not.toContain("after\n");
      expect(r.output.toLowerCase(), line).not.toContain("herta_");
      const next = await shell.run("echo again", { timeoutMs: 10_000 });
      expect(next.output, line).toBe("again\n");
      expect(next.exitCode, line).toBe(0);
      expect(next.freshShell, line).toBe(false);
    }
  });

  it("`set -k`, history expansion and `IFS` last for their own call (2026-12-24)", async () => {
    // Each changes how a later line is cut into words, or puts another line
    // in its place, after that line was read without it.
    const after = async (setting: string, line: string) => {
      await shell.run(setting, { timeoutMs: 10_000 });
      const r = await shell.run(line, { timeoutMs: 10_000 });
      expect(r.freshShell, setting).toBe(false);
      return r.output;
    };
    expect(await after("set -k", "printf '%s\\n' A=1")).toBe("A=1\n");
    expect(await after("IFS=,", "v='a b,c'; printf '[%s]' $v; echo")).toBe(
      "[a][b,c]\n",
    );
    expect(
      await after("set -o history; set -H; echo x", "echo a!echo !!"),
    ).toBe("a!echo !!\n");
    // One nobody can set again breaks nothing.
    expect(await after("readonly IFS", "echo ok")).toBe("ok\n");
  });

  it("a line is cut as the harness reads it, whatever the user's locale (2026-12-24)", async () => {
    // In Shift-JIS the second byte of this letter and the backslash behind it
    // are one letter, and the line is two commands.
    const line = "echo \u0103\\; echo two";
    for (const name of ["LC_ALL", "LC_CTYPE", "LANG"]) vi.stubEnv(name, "");
    vi.stubEnv("LANG", "ja_JP.SJIS");
    try {
      const r = await shell.run(line, { timeoutMs: 10_000 });
      expect(r.output).toBe("\u0103; echo two\n");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("a last line ending in a backslash ends the call instead of swallowing the wrapper (review 2026-11-10)", async () => {
    // The continuation took the group's closing line as its own: the group
    // never closed, the call waited out its timeout and lost the shell.
    const r = await shell.run("echo a \\", { timeoutMs: 10_000 });
    expect(r.timedOut).toBe(false);
    expect(r.exitCode).toBe(0);
    expect(r.output).toBe("a\n");
    const again = await shell.run("echo again", { timeoutMs: 10_000 });
    expect(again.output).toBe("again\n");
    expect(again.freshShell).toBe(false);
    // An escaped backslash is not a continuation, and reads as before.
    const escaped = await shell.run("echo 'b\\'", { timeoutMs: 10_000 });
    expect(escaped.output).toBe("b\\\n");
  });

  it("a call ends at its marker's line, not at the marker's first appearance — a trap that keeps tracing on cannot hold it open", async () => {
    // The trap turns tracing back on before every command, the wrapper's
    // own included: its marker line is traced, marker and all, first.
    const r = await shell.run("trap 'set -x' DEBUG; echo hi", {
      timeoutMs: 10_000,
    });
    expect(r.timedOut).toBe(false);
    expect(r.exitCode).toBe(0);
    expect(r.output).toContain("hi\n");
    const off = await shell.run("trap - DEBUG", { timeoutMs: 10_000 });
    expect(off.timedOut).toBe(false);
    expect(off.freshShell).toBe(false);
    const clean = await shell.run("echo again", { timeoutMs: 10_000 });
    expect(clean.output).toBe("again\n");
  });

  it("puts the shell back into the workspace when a command leaves it, and says so", async () => {
    const r = await shell.run("cd .. && pwd", { timeoutMs: 10_000 });
    expect(r.cwdReset).toBe(true);
    expect(r.cwd).toBe(ws);
    const r2 = await shell.run("pwd", { timeoutMs: 10_000 });
    expect(
      shellPathsFor(BASH).toNative(r2.output.trim()) ?? r2.output.trim(),
    ).toBe(ws);
  });

  it("takes it back too from behind a link, where the folder's name still looks like the workspace's own (2026-12-24)", async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "psh-out-")));
    try {
      symlinkSync(outside, join(ws, "lnk"), "junction");
      const r = await shell.run("cd lnk && echo x > here.txt", {
        timeoutMs: 10_000,
      });
      expect(r.cwdReset).toBe(true);
      expect(r.cwd).toBe(ws);
      expect(existsSync(join(outside, "here.txt"))).toBe(true);
      const again = await shell.run("echo x > here.txt; cd sub", {
        timeoutMs: 10_000,
      });
      expect(again.exitCode).not.toBe(0);
      expect(again.cwdReset).toBe(false);
      expect(existsSync(join(ws, "here.txt"))).toBe(true);
    } finally {
      await removeTmpDir(outside);
    }
  });

  it("times out a hung command, kills the tree, and the next call gets a fresh shell", async () => {
    await shell.run("export KEEP=1", { timeoutMs: 10_000 });
    const r = await shell.run("echo before; sleep 30; echo after", {
      timeoutMs: 800,
    });
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBeNull();
    expect(r.output).toContain("before");
    expect(shell.isRunning()).toBe(false);
    const r2 = await shell.run("echo KEEP=$KEEP", { timeoutMs: 10_000 });
    expect(r2.freshShell).toBe(true);
    expect(r2.output).toBe("KEEP=\n");
    expect(shell.spawns).toBe(2);
  });

  it("after a timeout, an exit or a kill, cwd says where the next command will run — the workspace, not a `cd` the lost shell took with it (release review 2026-10-22)", async () => {
    mkdirSync(join(ws, "sub"));
    await shell.run("cd sub", { timeoutMs: 10_000 });
    expect(shell.cwd).toBe(join(ws, "sub"));
    const r = await shell.run("sleep 30", { timeoutMs: 800 });
    expect(r.timedOut).toBe(true);
    expect(shell.cwd).toBe(ws);
    // The shell's own exit, and a kill, the same.
    await shell.run("cd sub", { timeoutMs: 10_000 });
    expect(shell.cwd).toBe(join(ws, "sub"));
    await shell.run("exit 3", { timeoutMs: 10_000 });
    expect(shell.cwd).toBe(ws);
    await shell.run("cd sub", { timeoutMs: 10_000 });
    await shell.kill();
    expect(shell.cwd).toBe(ws);
    // And it is where the next command does run.
    const next = await shell.run("pwd", { timeoutMs: 10_000 });
    expect(
      shellPathsFor(BASH as string).toNative(next.output.trim()) ??
        next.output.trim(),
    ).toBe(ws);
    // Four shells started and three ended: 14 s alone, past 30 s in a loaded
    // suite (2026-11-03).
  }, 90_000);

  it("bounds a chatty command: keeps the tail, counts the total", async () => {
    const small = new PersistentShell({
      bashPath: BASH as string,
      workspaceRoot: ws,
      maxOutputBytes: 2_000,
    });
    try {
      const r = await small.run(
        "for i in $(seq 1 2000); do echo line-$i-xxxxxxxxxxxxxxxxxxxx; done",
        {
          timeoutMs: 20_000,
        },
      );
      expect(r.capped).toBe(true);
      expect(r.outputBytes).toBeGreaterThan(50_000);
      expect(r.output.length).toBeLessThan(2_400);
      expect(r.output).toContain("line-2000-");
      expect(r.output.startsWith("[earlier output dropped")).toBe(true);
    } finally {
      await small.kill();
    }
  });

  it("the pump looks only at the newest window, and the totals stay EXACT — several cuts, a marker behind megabytes, then an ordinary command (perf audit 2026-09-20)", async () => {
    // The pump used to search the whole buffer on every chunk (a flatten — a
    // copy — of everything received so far). It now tests the newest window
    // and trims in amortized steps; nothing about the RESULT may move.
    // 40 000 lines × 32 bytes (31 characters + the newline) = 1 280 000 bytes
    // through a 50 000-byte cap: many amortized cuts, the marker arriving
    // long after the first chunk.
    const small = new PersistentShell({
      bashPath: BASH as string,
      workspaceRoot: ws,
      maxOutputBytes: 50_000,
    });
    try {
      const r = await small.run(
        "for i in $(seq -w 1 40000); do echo line-$i-xxxxxxxxxxxxxxxxxxxx; done",
        { timeoutMs: 60_000 },
      );
      expect(r.exitCode).toBe(0);
      expect(r.capped).toBe(true);
      // Exact accounting: every byte is either kept or counted as dropped.
      expect(r.outputBytes).toBe(40_000 * 32);
      expect(r.output.startsWith("[earlier output dropped")).toBe(true);
      expect(
        r.output.trimEnd().endsWith("line-40000-xxxxxxxxxxxxxxxxxxxx"),
      ).toBe(true);
      const body = r.output.slice(r.output.indexOf("\n") + 1);
      expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(50_000);
      // The lines that survived are the LAST ones, contiguous and in order.
      const kept = body.split("\n").filter((l) => /^line-\d{5}-x+$/.test(l));
      expect(kept.length).toBeGreaterThan(1_500);
      const first = Number(kept[0]?.slice(5, 10));
      kept.forEach((l, i) => {
        expect(Number(l.slice(5, 10))).toBe(first + i);
      });
      // The shell is still in step: the next command's output is its own.
      const next = await small.run("echo after", { timeoutMs: 10_000 });
      expect(next.output).toBe("after\n");
      expect(next.capped).toBe(false);
    } finally {
      await small.kill();
    }
  }, 90_000);

  it("a setting the line leaves on, and a word that fails, end the line and not the shell (2026-12-24)", async () => {
    const failed = await shell.run("set -u; echo $((1/0))", {
      timeoutMs: 10_000,
    });
    expect(failed.exitCode).toBe(1);
    const next = await shell.run('echo "still $nobody here"', {
      timeoutMs: 10_000,
    });
    expect(next).toMatchObject({ exitCode: 0, freshShell: false });
    expect(next.output).toContain("still  here");
  });

  it("registers under its fixed id and kill() is idempotent", async () => {
    expect(shell.id).toBe("shell");
    await shell.run("true", { timeoutMs: 10_000 });
    expect(shell.isRunning()).toBe(true);
    await shell.kill();
    await shell.kill();
    expect(shell.isRunning()).toBe(false);
  });

  it("knows how the shell spells the workspace", async () => {
    await shell.run("true", { timeoutMs: 10_000 });
    const spelled = shell.workspaceShellPath;
    const r = await shell.run("pwd", { timeoutMs: 10_000 });
    expect(r.output.trim()).toBe(spelled);
  });
});

// win32-only: makeMsysPaths builds on node:path `resolve`, whose drive-letter
// semantics exist only there — on the Linux CI runner `resolve("E:\\repo")`
// is a RELATIVE join against cwd and the expectations are meaningless
// (scheduled CI 2026-08-18: 1 failed with `/home/runner/…/E:\repo\src`).
// The mapping itself is unreachable off-Windows: shellPathsFor returns the
// identity mapping on POSIX.
describe.skipIf(process.platform !== "win32")(
  "shell paths (MSYS mapping, pure)",
  () => {
    const p = makeMsysPaths("C:\\Users\\u\\AppData\\Local\\Temp");
    it("maps drive, cygdrive, /tmp and native forms; rejects relative and MSYS-internal roots", () => {
      expect(p.toNative("/e/repo/src")).toBe("E:\\repo\\src");
      expect(p.toNative("/cygdrive/c/x")).toBe("C:\\x");
      expect(p.toNative("/tmp/lab/ws")).toBe(
        "C:\\Users\\u\\AppData\\Local\\Temp\\lab\\ws",
      );
      expect(p.toNative("E:/repo/a.ts")).toBe("E:\\repo\\a.ts");
      expect(p.toNative("src/a.ts")).toBeNull();
      expect(p.toNative("/usr/bin")).toBeNull();
      // Every one of these opened the same file in Git Bash 5.3 (2026-12-24).
      for (const spelled of [
        "/./e/repo",
        "///e/repo",
        "/x/../e/repo",
        "/proc/cygdrive/e/repo",
        "//?/E:/repo",
        "//./E:/repo",
        "\\\\?\\E:\\repo",
        "//localhost/e$/repo",
        "//127.0.0.1/e$/repo",
        "//?/UNC/localhost/e$/repo",
      ])
        expect(p.toNative(spelled), spelled).toBe("E:\\repo");
      expect(p.toNative("//elsewhere/e$/repo")).not.toBe("E:\\repo");
      expect(p.toShell("E:\\repo\\src")).toBe("/e/repo/src");
      expect(p.toShell("C:\\Users\\u\\AppData\\Local\\Temp\\lab")).toBe(
        "/tmp/lab",
      );
    });

    it("learns from one probe where /tmp lies, and whether `.?` can be `..` (2026-12-25)", () => {
      const at = "C:\\Users\\u\\AppData\\Local\\Temp";
      for (const [version, skips] of [
        ["5.3.9(1)-release", true],
        ["5.2.0(1)-release", true],
        ["5.1.16(1)-release", false],
        ["4.4.23(1)-release", false],
        ["10.0.1(1)-release", true],
        ["", false],
      ] as const) {
        const paths = pathsFromProbe(`${at}\r\n${version}\n`);
        expect(paths.toNative("/tmp/x"), version).toBe(`${at}\\x`);
        expect(paths.skipsDots, version).toBe(skips);
      }
      // A probe that failed: nothing is known, and the careful reading holds.
      const none = pathsFromProbe("");
      expect(none.toNative("/tmp/x")).toBeNull();
      expect(none.skipsDots).toBe(false);
    });
  },
);

d("PersistentShell — a native program's code page (review 2026-11-10)", () => {
  it("a line that is not UTF-8 is read in the machine's code page, and a UTF-8 line as UTF-8", async () => {
    const own = new PersistentShell({
      bashPath: BASH as string,
      workspaceRoot: ws,
      legacyEncoding: "gb18030",
    });
    try {
      // 「中文」 as code page 936 writes it, then a UTF-8 line, then text
      // with no line break before the call ends.
      const r = await own.run(
        "printf '\\xd6\\xd0\\xce\\xc4\\n'; printf '你好\\n'; printf 'tail'",
        { timeoutMs: 10_000 },
      );
      expect(r.timedOut).toBe(false);
      expect(r.exitCode).toBe(0);
      expect(r.output).toBe("中文\n你好\ntail");
      // The shell is the same one, and its next call ends as usual.
      const again = await own.run("echo again", { timeoutMs: 10_000 });
      expect(again.output).toBe("again\n");
      expect(again.freshShell).toBe(false);
    } finally {
      await own.kill();
    }
  });

  it("with no code page known the same bytes read as they did", async () => {
    const r = await shell.run("printf '\\xd6\\xd0\\xce\\xc4\\n'", {
      timeoutMs: 10_000,
    });
    expect(r.timedOut).toBe(false);
    expect(r.output).toContain("�");
  });
});
